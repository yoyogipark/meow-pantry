const assert = require('node:assert/strict');
const fs = require('node:fs');
const {webcrypto} = require('node:crypto');
const {setup, boot, keys, observeWrites} = require('./photo-protection.cjs');

const floorKey = 'mp2/authority-floor';
const evidenceKey = 'mp2/migration/p1-evidence';

function transact(db, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...db.objectStoreNames], mode);
    const result = run(tx);
    tx.oncomplete = () => resolve(result());
    tx.onabort = () => reject(tx.error);
  });
}

const capture = (db, local) => transact(db, 'readonly', tx => {
  const requests = [...tx.objectStoreNames].map(name => {
    const store = tx.objectStore(name);
    return [store.getAllKeys(), store.getAll()];
  });
  return () => [requests.map(([keys, rows]) => [keys.result, rows.result]), [...local]];
});

(async () => {
  const business = await import('../js/business-root.mjs');
  const writer = await import('../js/protocol2-writer.mjs');
  const canonical = await import('../js/root-canonical.mjs');
  const module = await import('../js/protocol2-authority.mjs');
  const subtle = webcrypto.subtle;
  const settings = JSON.parse('{"future":"猫🐈"}');
  const legacyData = {items: [], settings, logs: [{id: 'note', weight: -0, text: '猫'.repeat(30000)}], stockHistory: []};
  const data = {...legacyData, cats: [], weightRecords: [], medicalRecords: []};
  const root = await business.buildBusinessRoot(legacyData, {subtle});
  const entries = business.immutableEntries(root);
  const source = {
    protocolVersion: 1, commitId: 'initial-p1', parentCommitId: null, fingerprint: '1'.repeat(32),
    mirrorCommitId: null, mirrorFingerprint: null, legacyLocalFingerprint: null, legacySplitFingerprint: null
  };
  const marker = {
    protocolVersion: 2, schemaVersion: 6, commitId: 'first-p2', parentCommitId: source.commitId,
    revision: 1, rootId: root.rootId, rootDigest: root.rootId.slice(3),
    operationalSettings: {
      lastSavedAt: 1, lastBackupDate: '', lastJsonExportAt: '', unsavedChangesCount: 7,
      schemaVersion: 5, lsSlimMode: false
    },
    mirror: {expected: {commitId: 'first-p2', projectionDigest: 'a'.repeat(64)}, previousObserved: null, legacyProof: source}
  };
  const origin = {formatVersion: 1, firstCommitId: marker.commitId, sourceMarker: JSON.stringify(source),
    sourceKeyDigests: Object.fromEntries(['items', 'settings', 'logs', 'stockHistory']
      .map(key => [key, 'b'.repeat(64)]))};
  async function seal(kind, field, value) {
    const digest = await canonical.hashCanonical(kind, canonical.utf8(canonical.canonicalJSON(value)), subtle);
    return JSON.stringify({...value, [field]: digest});
  }
  const evidence = await seal('migration-evidence', 'evidenceDigest', origin);
  marker.migrationEvidenceDigest = JSON.parse(evidence).evidenceDigest;
  const sealed = await seal('marker', 'markerDigest', marker);
  const badEvidence = await seal('migration-evidence', 'evidenceDigest', {...origin, firstCommitId: 'other'});
  const otherSchema = await seal('marker', 'markerDigest', {...marker, schemaVersion: 7});
  const scenarios = [
    ['complete', 2, sealed, evidence, 'protocol2-ready'],
    ['missing floor', undefined, sealed, evidence, 'integrity-error'],
    ['string floor', '2', sealed, evidence, 'integrity-error'],
    ['object floor', {minimum: 2}, sealed, evidence, 'integrity-error'],
    ['missing marker', 2, undefined, evidence, 'integrity-error'],
    ['protocol 1', 2, JSON.stringify(source), evidence, 'integrity-error'],
    ['unknown protocol', 2, '{"protocolVersion":3}', evidence, 'integrity-error'],
    ['missing evidence', 2, sealed, undefined, 'integrity-error'],
    ['invalid evidence', 2, sealed, evidence.replace('initial-p1','replacement'), 'integrity-error'],
    ['contradiction', 2, sealed, badEvidence, 'integrity-error'],
    ['unknown schema', 2, otherSchema, evidence, 'integrity-error'],
    ['forged digest', 2, sealed.replace('unsavedChangesCount":7','unsavedChangesCount":8'), evidence, 'integrity-error'],
    ['oversized marker', 2, sealed + ' '.repeat(65536), evidence, 'budget-exceeded'],
    ['oversized evidence', 2, sealed, evidence + ' '.repeat(65536), 'budget-exceeded'],
    ['missing root', 2, sealed, evidence, 'integrity-error'],
    ['missing segment', 2, sealed, evidence, 'integrity-error'],
    ['no Web Crypto', 2, sealed, evidence, 'protocol2-ready'],
    ['detached-size budget', 2, sealed, evidence, 'budget-exceeded']
  ];
  for (const [scenario, floor, storedMarker, storedEvidence, status] of scenarios) {
    const env = await setup([], 6, {schemaVersion: 4, pantryHistoryHintSeen: true});
    await transact(env.db, 'readwrite', tx => {
      const kv = tx.objectStore('kv');
      if (floor !== undefined) kv.put(floor, floorKey);
      if (storedMarker !== undefined) kv.put(storedMarker, keys.commit);
      if (storedEvidence !== undefined) kv.put(storedEvidence, evidenceKey);
      for (const [key, bytes] of entries) {
        if ((scenario === 'missing root' && key.startsWith('root/')) ||
            (scenario === 'missing segment' && key.startsWith('segment/'))) continue;
        if (scenario === 'detached-size budget' && key.startsWith('root/')) {
          const view = new Uint8Array(new ArrayBuffer(1024 * 1024), 128, bytes.length);
          view.set(bytes);
          kv.put(view, 'mp2/' + key);
        } else kv.put(bytes, 'mp2/' + key);
      }
      return () => {};
    });
    const prior = await capture(env.db, env.local);
    let writes = observeWrites(env);
    // jsdom eval cannot import relative modules. Supply the unmodified production
    // ESM namespace from Node while exercising the actual app load and IDB paths.
    env.scriptOverrides = {'js/storage.js': fs.readFileSync('js/storage.js', 'utf8')
      .replace("import('./protocol2-authority.mjs')", 'global.loadAuthorityModule()')};
    const window = await boot(env, true, true, window => {
      window.MeowPantry.state.activeTab = 'daily';
      window.loadAuthorityModule = async () => module;
      window.structuredClone = structuredClone;
      Object.defineProperty(window.crypto, 'subtle', {value: scenario === 'no Web Crypto' ? undefined : subtle, configurable: true});
    });
    const api = window.MeowPantry.Storage;
    try {
      assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, status, scenario);
      assert.equal(api.canMutate(), status === 'protocol2-ready', scenario);
      if (status === 'protocol2-ready') {
        assert.deepEqual(api.getVerifiedAuthority().data, data);
        assert.equal(api.getVerifiedAuthority().operationalSettings.unsavedChangesCount, 7);
        api.getVerifiedAuthority().data.logs.pop();
        assert.deepEqual(api.getVerifiedAuthority().data, data);
        writes.close();
        const upgradedMarker = JSON.parse(await transact(env.db, 'readonly', tx => {
          const request = tx.objectStore('kv').get(keys.commit);
          return () => request.result;
        }));
        assert.equal(upgradedMarker.operationalSettings.schemaVersion, 6);
        assert.notEqual(upgradedMarker.rootDigest, root.rootDigest);
        for (const [key] of entries) {
          assert.ok(await transact(env.db, 'readonly', tx => {
            const request = tx.objectStore('kv').get('mp2/' + key);
            return () => request.result;
          }),
            'schema migration must retain the previous immutable root and segments');
        }
        const upgradedRootBytes = await transact(env.db, 'readonly', tx => {
          const request = tx.objectStore('kv').get('mp2/root/' + upgradedMarker.rootDigest);
          return () => request.result;
        });
        const upgradedRoot = JSON.parse(new TextDecoder().decode(upgradedRootBytes));
        assert.ok(upgradedRoot.modules.cats && upgradedRoot.modules.weightRecords);
        const changedSettings = {...data.settings, ...upgradedMarker.operationalSettings, unsavedChangesCount: 8};
        const changedMirror = writer.protocol2Mirror({...data, settings: changedSettings}, upgradedMarker.commitId);
        const changedProjectionDigest = await canonical.hashCanonical('projection',
          canonical.utf8(canonical.canonicalJSON(changedMirror)), subtle);
        const upgradedVariant = await seal('marker', 'markerDigest', {
          ...upgradedMarker,
          operationalSettings: {...upgradedMarker.operationalSettings, unsavedChangesCount: 8},
          mirror: {...upgradedMarker.mirror, expected: {
            commitId: upgradedMarker.commitId, projectionDigest: changedProjectionDigest
          }}
        });
        await transact(env.db, 'readwrite', tx => {
          tx.objectStore('kv').put(upgradedVariant, keys.commit);
          return () => {};
        });
        writes = observeWrites(env);
        const crossPage = await capture(env.db, env.local);
        api.checkExternalUpdate();
        for (let i = 0; i < 100 && api.canMutate(); i++) {
          await new Promise(resolve => setTimeout(resolve, 5));
        }
        assert.equal(api.canMutate(), false);
        assert.equal(api.getVerifiedAuthority(), null);
        assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus,
          'integrity-error');
        writes.check();
        assert.deepEqual(await capture(env.db, env.local), crossPage, scenario);
        writes.close();
        assert.equal(await new Promise(resolve => api.saveToStorage(false, resolve)), false, scenario);
        assert.deepEqual(await capture(env.db, env.local), crossPage, scenario);
      } else {
        assert.equal(await new Promise(resolve => api.saveToStorage(false, resolve)), false);
        assert.equal(api.getVerifiedAuthority(), null);
        writes.check();
        assert.deepEqual(await capture(env.db, env.local), prior, scenario);
      }
    } finally {
      writes.close();
      const connection = await new Promise(resolve => api.openIDB(resolve));
      connection.close();
      window.close();
      env.db.close();
    }
  }

  const unsafeSettings = JSON.parse('{"__proto__":{"kept":true},"future":"猫🐈"}');
  const unsafeRoot = await business.buildBusinessRoot({
    items: [], settings: unsafeSettings, logs: [], stockHistory: []
  }, {subtle});
  const unsafeMarker = await seal('marker', 'markerDigest', {
    ...marker,
    rootId: unsafeRoot.rootId,
    rootDigest: unsafeRoot.rootDigest
  });
  const unsafeEnv = await setup([], 6, {schemaVersion: 4, pantryHistoryHintSeen: true});
  await transact(unsafeEnv.db, 'readwrite', tx => {
    const kv = tx.objectStore('kv');
    kv.put(2, floorKey);
    kv.put(unsafeMarker, keys.commit);
    kv.put(evidence, evidenceKey);
    for (const [key, bytes] of business.immutableEntries(unsafeRoot)) kv.put(bytes, 'mp2/' + key);
    return () => {};
  });
  const unsafeBefore = await capture(unsafeEnv.db, unsafeEnv.local);
  const unsafeWrites = observeWrites(unsafeEnv);
  const unsafeWindow = await boot(unsafeEnv, true, true, window => {
    window.MeowPantry.state.activeTab = 'daily';
    window.loadAuthorityModule = async () => module;
    window.structuredClone = structuredClone;
    Object.defineProperty(window.crypto, 'subtle', {value: subtle, configurable: true});
  });
  try {
    assert.equal(unsafeWindow.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
    assert.equal(unsafeWindow.MeowPantry.Storage.canMutate(), false);
    assert.equal(await new Promise(resolve => unsafeWindow.MeowPantry.Storage.saveToStorage(false, resolve)), false);
    unsafeWrites.check();
    assert.deepEqual(await capture(unsafeEnv.db, unsafeEnv.local), unsafeBefore);
  } finally {
    unsafeWrites.close();
    const connection = await new Promise(resolve => unsafeWindow.MeowPantry.Storage.openIDB(resolve));
    connection.close();
    unsafeWindow.close();
    unsafeEnv.db.close();
  }
  console.log('Protocol 2 authority eligibility, authorized writes, failures, and special-key protection pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
