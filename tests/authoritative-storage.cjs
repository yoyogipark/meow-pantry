const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const { frozenSource } = require('./frozen-archive.cjs');
const { IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, keys } = require('./photo-protection.cjs');

const mainKeys = [keys.items, keys.settings, keys.logs, keys.history];
const photo = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const otherPhoto = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1kAAAAASUVORK5CYII=';
const item = (id, images) => ({ id, name: id, category: 'can', quantity: 2, unit: '杯', images });

function observeTransactions(fenced) {
  const transactions = new Map();
  const original = {};
  for (const method of ['get', 'getKey', 'put', 'add']) {
    original[method] = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      const { transaction: tx, name: store } = this;
      if (!transactions.has(tx)) transactions.set(tx, []);
      const key = ['get', 'getKey'].includes(method) ? args[0] : args[1];
      transactions.get(tx).push({ store, method, key });
      return original[method].apply(this, args);
    };
  }
  return {
    check({ main = false, snapshot = false, snapshotRead = snapshot, blob = false, mirrored = false }) {
      const writes = [...transactions].filter(([, operations]) =>
        operations.some(({ method }) => method === 'put' || method === 'add'));
      assert.equal(writes.length, 1, 'each action publishes in one transaction');
      const [[tx, operations]] = writes;
      assert.equal(tx.mode, 'readwrite');
      assert.deepEqual([...tx.objectStoreNames], ['kv', 'photos']);
      const firstWrite = operations.findIndex(({ method }) => ['put', 'add'].includes(method));
      const reads = operations.slice(0, firstWrite).filter(({ store, method }) => store === 'kv' && method === 'get');
      assert.deepEqual(reads.map(({ key }) => key).filter(key => key !== keys.snapshot), [...mainKeys, keys.commit],
        'the guarded transaction itself reads the complete baseline before writing');
      if (snapshotRead) {
        const txs = [...transactions];
        const writerIndex = txs.findIndex(([transaction]) => transaction === tx);
        assert.ok(reads.some(({key}) => key === keys.snapshot) ||
          txs.slice(0, writerIndex).some(([, requests]) => requests.some(({store, method, key}) =>
            store === 'kv' && method === 'get' && key === keys.snapshot)),
        'the pre-restore snapshot is verified before the guarded write transaction');
      }
      const writtenKeys = operations.filter(({ store, method }) => store === 'kv' && method === 'put').map(({ key }) => key);
      const expected = [...(main ? [...mainKeys, keys.commit] : []), ...(snapshot ? [keys.snapshot] : [])];
      assert.deepEqual(writtenKeys.sort(), expected.sort());
      assert.equal(operations.some(({ store, method }) => store === 'photos' && method === 'add'), blob);
      if (fenced) assert.ok(operations.slice(0, firstWrite).some(({ store, method, key }) =>
        store === 'kv' && method === 'getKey' && key === 'mp2/authority-floor'));
      if (mirrored) {
        const txs = [...transactions];
        const writerIndex = txs.findIndex(([transaction]) => transaction === tx);
        assert.ok(txs.slice(writerIndex + 1).some(([transaction, requests]) => transaction.mode === 'readonly' &&
                    requests[0]?.key === keys.commit && requests.every(({ method, key }) =>
            method === 'get' || (fenced && method === 'getKey' && ['mp2/authority-floor', 'mp2/migration/p1-evidence'].includes(key))) &&
          (!fenced || requests.some(({ key }) => key === 'mp2/authority-floor'))),
        'mirror fence reads the marker in a later readonly transaction');
      }
    },
    checkProtocol2Startup() {
      const writes = [...transactions].filter(([, operations]) =>
        operations.some(({method}) => method === 'put' || method === 'add'));
      assert.equal(writes.length, 2,
        'legacy photo migration and protocol 2 publication are separate atomic transactions');
      const [[legacyTx, legacyOps], [authorityTx, authorityOps]] = writes;
      assert.equal(legacyTx.mode, 'readwrite');
      assert.deepEqual([...legacyTx.objectStoreNames], ['kv', 'photos']);
      const legacyFirstWrite = legacyOps.findIndex(({method}) => ['put', 'add'].includes(method));
      assert.deepEqual(legacyOps.slice(0, legacyFirstWrite)
        .filter(({store, method}) => store === 'kv' && method === 'get').map(({key}) => key),
      [...mainKeys, keys.commit, keys.snapshot]);
      assert.deepEqual(legacyOps.filter(({store, method}) => store === 'kv' && method === 'put')
        .map(({key}) => key).sort(), [...mainKeys, keys.commit, keys.snapshot].sort());
      assert.ok(legacyOps.some(({store, method}) => store === 'photos' && method === 'add'),
        'legacy photo bytes publish with the migrated legacy source');

      assert.equal(authorityTx.mode, 'readwrite');
      assert.deepEqual([...authorityTx.objectStoreNames], ['kv']);
      const authorityFirstWrite = authorityOps.findIndex(({method}) => ['put', 'add'].includes(method));
      const authorityReads = authorityOps.slice(0, authorityFirstWrite);
      for (const key of [...mainKeys, keys.commit]) {
        assert.ok(authorityReads.some(operation => operation.store === 'kv' &&
          operation.method === 'get' && operation.key === key),
        'protocol 2 publication re-reads the complete legacy baseline: ' + key);
      }
      for (const key of ['mp2/authority-floor', 'mp2/migration/p1-evidence']) {
        assert.ok(authorityReads.some(operation => operation.store === 'kv' &&
          operation.method === 'getKey' && operation.key === key),
        'protocol 2 publication checks its one-way authority barrier: ' + key);
      }
      const authorityWrites = authorityOps.filter(({store, method}) =>
        store === 'kv' && ['put', 'add'].includes(method));
      assert.ok(authorityWrites.some(({method, key}) => method === 'put' && key === keys.commit));
      assert.ok(authorityWrites.some(({method, key}) =>
        method === 'put' && key === 'mp2/authority-floor'));
      assert.ok(authorityWrites.some(({method, key}) =>
        method === 'put' && key === 'mp2/migration/p1-evidence'));
      assert.ok(authorityWrites.some(({method, key}) =>
        method === 'add' && key.startsWith('mp2/root/')));
      assert.ok(authorityWrites.some(({method, key}) =>
        method === 'add' && key.startsWith('mp2/segment/')));
      assert.equal(authorityOps.some(({store, method}) =>
        store === 'photos' && ['put', 'add', 'delete', 'clear'].includes(method)), false);
    },
    checkProtocol2({main = false, snapshot = false, snapshotRead = snapshot, blob = false}) {
      const writes = [...transactions].filter(([, operations]) =>
        operations.some(({method}) => method === 'put' || method === 'add'));
      assert.equal(writes.length, 1, 'each protocol 2 action publishes in one transaction');
      const [[tx, operations]] = writes;
      assert.equal(tx.mode, 'readwrite');
      assert.ok(tx.objectStoreNames.contains('kv'));
      const firstWrite = operations.findIndex(({method}) => ['put', 'add'].includes(method));
      const reads = operations.slice(0, firstWrite);
      for (const [key, method] of [[keys.commit, 'get'], ['mp2/authority-floor', 'get'],
        ['mp2/migration/p1-evidence', 'get']]) {
        assert.ok(reads.some(operation => operation.store === 'kv' &&
          operation.method === method && operation.key === key),
        'protocol 2 action verifies its commit baseline before writing: ' + key);
      }
      const writesToKv = operations.filter(({store, method}) =>
        store === 'kv' && ['put', 'add'].includes(method));
      assert.ok(writesToKv.some(({method, key}) => method === 'put' && key === keys.commit),
        'protocol 2 action atomically publishes its commit marker');
      assert.equal(writesToKv.some(({method, key}) => method === 'put' && mainKeys.includes(key)), false,
        'protocol 2 action does not write through the legacy authority keys');
      if (main) {
        for (const prefix of ['mp2/root/', 'mp2/segment/']) {
          assert.ok(operations.some(({method, key}) =>
            ['get', 'add'].includes(method) && typeof key === 'string' && key.startsWith(prefix)),
          'changed business data references a new or already verified immutable ' + prefix);
        }
      }
      assert.equal(writesToKv.some(({method, key}) => method === 'put' && key === keys.snapshot), snapshot);
      assert.equal(operations.some(({store, method}) => store === 'photos' && method === 'add'), blob);
      if (snapshotRead) assert.ok([...transactions.values()].flat().some(({store, method, key}) =>
        store === 'kv' && method === 'get' && key === keys.snapshot),
      'protocol 2 snapshot baseline is read under the held write lock');
    },
    assertNoWrites() {
      assert.ok([...transactions.values()].flat().every(({ method }) => !['put', 'add'].includes(method)));
    },
    close() {
      for (const [method, implementation] of Object.entries(original)) IDBObjectStore.prototype[method] = implementation;
    }
  };
}

async function capture(db, local, storage, state, domain) {
  const requests = await new Promise((resolve, reject) => {
    const tx = db.transaction(['kv', 'photos']);
    const kv = tx.objectStore('kv');
    const photos = tx.objectStore('photos');
    const read = [kv.getAllKeys(), kv.getAll(), photos.getAllKeys(), photos.getAll()];
    tx.oncomplete = () => resolve(read.map(request => request.result));
    tx.onabort = () => reject(tx.error);
  });
  const [kvKeys, values, photoKeys, blobs] = requests;
  const storedValue = value => {
    if (typeof value === 'string') {
      try { return JSON.parse(value); } catch { return value; }
    }
    if (ArrayBuffer.isView(value)) {
      return {type: value.constructor.name,
        bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')};
    }
    if (value instanceof ArrayBuffer) {
      return {type: 'ArrayBuffer', bytes: Buffer.from(value).toString('hex')};
    }
    return value;
  };
  const captured = {
    kv: Object.fromEntries(kvKeys.map((key, index) => [key, storedValue(values[index])])),
    photoKeys,
    photos: await Promise.all(blobs.map(async blob => ({
      type: blob.type, bytes: Buffer.from(await blob.arrayBuffer()).toString('hex')
    }))),
    local: Object.fromEntries([...local].map(([key, value]) => [key, storedValue(value)]))
  };
  const authority = storage && typeof storage.getVerifiedAuthority === 'function'
    ? storage.getVerifiedAuthority() : null;
  if (authority && authority.status === 'protocol2-ready') {
    captured.authorityData = structuredClone(authority.data);
  }
  if (state) {
    captured.businessData = structuredClone({
      items: domain?.sanitizeItem ? state.items.map((row, index) => domain.sanitizeItem(row, index)) : state.items,
      settings: state.settings, logs: state.logs,
      stockHistory: state.stockHistory, cats: state.cats || [], weightRecords: state.weightRecords || []
    });
  }
  return captured;
}

function businessParityView(observed) {
  const operationalKeys = new Set([
    'commitId', 'fingerprint', 'mirrorCommitId', 'mirrorFingerprint', 'parentCommitId',
    'protocolVersion', 'savedAt', 'savedAtMs', 'lastSavedAt', 'lastBackupDate',
    'lastCompleteBackupAt', 'lastLightweightBackupAt', 'lastJsonExportAt',
    'unsavedChangesCount', 'lsSlimMode', 'schemaVersion'
  ]);
  function normalize(value) {
    if (Array.isArray(value)) return value.map(normalize);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !operationalKeys.has(key))
      .map(([key, entry]) => [key, normalize(entry)]));
  }
  return Object.fromEntries(Object.entries(observed)
    .filter(([name]) => name !== 'download')
    .map(([name, snapshot]) => {
      const business = snapshot.businessData || {
        items: snapshot.kv[keys.items],
        settings: snapshot.kv[keys.settings],
        logs: snapshot.kv[keys.logs],
        stockHistory: snapshot.kv[keys.history],
        cats: [],
        weightRecords: []
      };
      const photoHashes = new Map(snapshot.photoKeys.map((key, index) => {
        const photo = snapshot.photos[index];
        return [key, createHash('sha256').update(Buffer.from(photo.bytes, 'hex')).digest('hex')];
      }));
      const comparableBusiness = structuredClone(business);
      comparableBusiness.items = comparableBusiness.items.map(item => {
        if (Array.isArray(item.photoIds)) {
          item.photoIds = item.photoIds.map(id => photoHashes.get(id) || 'missing-photo');
        }
        return item;
      });
      return [name, {
        business: normalize(comparableBusiness),
        photos: normalize(snapshot.photos.slice().sort((left, right) =>
          left.type.localeCompare(right.type) || left.bytes.localeCompare(right.bytes)))
      }];
    }));
}

async function exercise(storageSource) {
  const env = await setup([item('original', [photo])], storageSource ? 4 : 6, { schemaVersion: 4, pantryHistoryHintSeen: true });
  env.local.clear();
  if (storageSource) {
    const archive = process.env.TEST_READER_FREEZE_ARCHIVE;
    const constants = archive
      ? fs.readFileSync(path.join(archive, 'source/js/constants.js'), 'utf8')
      : fs.readFileSync('js/constants.js', 'utf8').replace('VERSION: 6,', 'VERSION: 4,');
    assert.equal(createHash('sha256').update(constants).digest('hex'),
      '6ccbb2c2a039a8ea348a16b4484fc10c423046e1855f5ebbe763f8aa119b0c71',
      'Parity comparison must use the frozen v4 constants');
    env.scriptOverrides = { 'js/storage.js': storageSource, 'js/constants.js': constants };
  }
  let id = 0;
  const observed = {};
  let page;
  try {
    const migration = observeTransactions(!storageSource);
    try {
      page = await boot(env, true, false, window => {
        const NativeDate = window.Date;
        const fixed = Date.parse('2026-12-03T12:00:00Z');
        window.Date = class extends NativeDate {
          constructor(...args) { super(...(args.length ? args : [fixed])); }
          static now() { return fixed; }
        };
        Object.defineProperty(window.crypto, 'randomUUID', {
          value: () => '00000000-0000-4000-8000-' + String(++id).padStart(12, '0')
        });
      });
      if (!storageSource) migration.checkProtocol2Startup();
    } finally { migration.close(); }

    const { Storage: storage, state } = page.MeowPantry;
    observed.migration = await capture(env.db, env.local, page.MeowPantry.Storage, state, page.MeowPantry.Domain);
    assert.equal(observed.migration.kv[keys.commit].protocolVersion, storageSource ? 1 : 2);
    assert.equal(observed.migration.kv[keys.settings].schemaVersion, 5);
    assert.equal(observed.migration.photos.length, 1);
    if (!storageSource) {
      assert.deepEqual(observed.migration.authorityData.cats, []);
      assert.deepEqual(observed.migration.authorityData.weightRecords, []);
    }

    const save = () => new Promise(resolve => storage.saveToStorage(false, resolve));
    const observe = async (label, action, expected) => {
      const tracked = observeTransactions(!storageSource);
      try {
        assert.equal(await action(), true, label);
        if (storageSource) tracked.check(expected);
        else tracked.checkProtocol2(expected);
      } finally { tracked.close(); }
      observed[label] = await capture(env.db, env.local, storage, state, page.MeowPantry.Domain);
      if (!storageSource && expected.mirrored) {
        const mirror = observed[label].local[keys.local];
        assert.ok(mirror, 'successful protocol 2 publication maintains a local reference mirror');
        assert.equal(mirror.commitId, storage.getVerifiedAuthority().commitId,
          'local reference mirror identifies the exact committed authority');
      }
    };

    state.items.push(item('new-item', [otherPhoto]));
    await observe('save', save, { main: true, blob: true, mirrored: true });
    assert.equal(observed.save.kv[keys.commit].parentCommitId, observed.migration.kv[keys.commit].commitId);

    await observe('snapshot', () => new Promise(resolve => storage.savePreRestoreSnapshot(resolve)),
      { snapshot: true, mirrored: true });
    assert.deepEqual(observed.snapshot.kv[keys.snapshot].items,
      storageSource ? observed.save.kv[keys.items] : observed.save.authorityData.items);
    if (storageSource) assert.deepEqual(observed.snapshot.kv[keys.commit], observed.save.kv[keys.commit]);
    else assert.equal(observed.snapshot.kv[keys.commit].parentCommitId,
      observed.save.kv[keys.commit].commitId);

    const ownBackup = await storage.buildBackupObject();
    const importBackup = (backup, merge) => () => new Promise((resolve, reject) => {
      const validated = storage.validateAndParseBackup(JSON.stringify(backup));
      assert.equal(validated.canRestore, true);
      storage.applyBackupData(validated, merge, (ok, error) => error ? reject(new Error(error)) : resolve(ok));
    });
    const portable = { ...ownBackup, items: [item('imported', [photo])] };
    await observe('merge', importBackup(portable, true), storageSource
      ? {main: true, snapshot: false, blob: true, mirrored: true, snapshotRead: false}
      : {main: true, snapshot: true, blob: true, mirrored: true, snapshotRead: true});
    const mergeItems = storageSource ? observed.merge.kv[keys.items] : observed.merge.authorityData.items;
    assert.ok(mergeItems.some(row => row.id === 'original'));
    await observe('overwrite', importBackup(portable, false), { main: true, snapshot: true, blob: true, mirrored: true });
    const finalOverwriteItems = storageSource ? observed.overwrite.kv[keys.items] : observed.overwrite.authorityData.items;
    assert.ok(finalOverwriteItems.every(row => row.id === 'imported'));
    assert.deepEqual(observed.overwrite.kv[keys.snapshot].items, mergeItems);
    await observe('undo', () => new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)),
      { main: true, mirrored: true, snapshot: false, snapshotRead: true });
    assert.deepEqual(storageSource ? observed.undo.kv[keys.items] : observed.undo.authorityData.items, mergeItems);

    if (!storageSource) {
      storage.triggerFileDownload = (_name, contents) => {
        observed.download = JSON.parse(contents);
        return true;
      };
      const unsavedBeforeExport = state.settings.unsavedChangesCount;
      const [exported, exportToken] = await new Promise(resolve => storage.exportJsonBackup(
        (ok, token) => resolve([ok, token])));
      assert.equal(exported, true);
      assert.equal(observed.download.settings.unsavedChangesCount, 0);
      assert.equal(state.settings.unsavedChangesCount, unsavedBeforeExport,
        'handing off a generated backup must not clear the reminder');
      assert.equal(state.settings.lastJsonExportAt || '', '');
      await observe('backupStatus', () => new Promise(resolve =>
        storage.confirmBackupExport(exportToken, resolve)), { main: true, mirrored: true });
      assert.equal(state.settings.unsavedChangesCount, 0);
      assert.ok(state.settings.lastJsonExportAt);
    } else {
      observed.backupStatus = await capture(env.db, env.local, storage, state, page.MeowPantry.Domain);
    }

    env.failReferenceLocal = true;
    state.items[0].name = 'mirror-failure';
    await observe('mirrorFailure', save, { main: true, mirrored: false });
    assert.equal(storage.getSaveState().outcome, 'idb-full');
    assert.deepEqual(observed.mirrorFailure.local, observed.backupStatus.local);

    const originalGet = IDBObjectStore.prototype.get;
    const beforeFailure = await capture(env.db, env.local);
    const trace = observeTransactions(!storageSource);
    const observedGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const protectedBaselineKey = storageSource ? keys.items : keys.commit;
      if (this.name === 'kv' && key === protectedBaselineKey) {
        const request = observedGet.call(this, key);
        request.addEventListener('success', () => this.transaction.abort(), { once: true });
        return request;
      }
      return observedGet.call(this, key);
    };
    try {
      state.items[0].name = 'protected-unsaved';
      assert.equal(await save(), false);
      trace.assertNoWrites();
    } finally {
      IDBObjectStore.prototype.get = observedGet;
      trace.close();
      assert.equal(IDBObjectStore.prototype.get, originalGet);
    }
    assert.deepEqual(await capture(env.db, env.local), beforeFailure, 'aborted authority read cannot write via a compatibility source');
    return observed;
  } finally {
    if (page) page.close();
    env.db.close();
  }
}

(async () => {
  const frozen = frozenSource({
    stage: process.env.TEST_FREEZE_STAGE || '1B-1',
    candidate: process.env.TEST_FROZEN_STORAGE || process.env.TEST_1B1_STORAGE,
    strict: process.argv.includes('--strict-freeze')
  });
  if (!frozen) console.log('Frozen-source comparison NOT EXECUTED (use npm run test:authority:strict)');
  const actual = await exercise();
  if (frozen) {
    const original = await exercise(frozen.source);
    assert.deepEqual(businessParityView(actual), businessParityView(original),
      'Frozen ' + frozen.stage + ' and current runs persist the same business data and photo bytes');
    console.log('Verified frozen ' + frozen.stage + ' persistence parity pass');
  }
  console.log('Authoritative fixed-key transactions, snapshot recovery, backup metadata and mirror fencing pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
