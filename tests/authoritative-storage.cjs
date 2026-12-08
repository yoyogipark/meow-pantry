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
      assert.deepEqual(reads.map(({ key }) => key), [...mainKeys, keys.commit, ...(snapshotRead ? [keys.snapshot] : [])],
        'the guarded transaction itself reads the complete baseline before writing');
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
    assertNoWrites() {
      assert.ok([...transactions.values()].flat().every(({ method }) => !['put', 'add'].includes(method)));
    },
    close() {
      for (const [method, implementation] of Object.entries(original)) IDBObjectStore.prototype[method] = implementation;
    }
  };
}

async function capture(db, local) {
  const requests = await new Promise((resolve, reject) => {
    const tx = db.transaction(['kv', 'photos']);
    const kv = tx.objectStore('kv');
    const photos = tx.objectStore('photos');
    const read = [kv.getAllKeys(), kv.getAll(), photos.getAllKeys(), photos.getAll()];
    tx.oncomplete = () => resolve(read.map(request => request.result));
    tx.onabort = () => reject(tx.error);
  });
  const [kvKeys, values, photoKeys, blobs] = requests;
  return {
    kv: Object.fromEntries(kvKeys.map((key, index) => [key, JSON.parse(values[index])])),
    photoKeys,
    photos: await Promise.all(blobs.map(async blob => ({
      type: blob.type, bytes: Buffer.from(await blob.arrayBuffer()).toString('hex')
    }))),
    local: Object.fromEntries([...local].map(([key, value]) => [key, JSON.parse(value)]))
  };
}

function businessParityView(observed) {
  const operationalKeys = new Set([
    'commitId', 'fingerprint', 'mirrorCommitId', 'mirrorFingerprint', 'parentCommitId',
    'protocolVersion', 'savedAt', 'savedAtMs', 'lastSavedAt', 'lastBackupDate',
    'lastCompleteBackupAt', 'lastLightweightBackupAt', 'lastJsonExportAt',
    'unsavedChangesCount', 'lsSlimMode'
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
    .map(([name, value]) => {
      if (name === 'kv') {
        value = Object.fromEntries(Object.entries(value).filter(([key]) => key !== keys.commit));
      }
      return [name, normalize(value)];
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
      if (!storageSource) migration.check({ main: true, snapshot: true, blob: true, mirrored: true });
    } finally { migration.close(); }

    const { Storage: storage, state } = page.MeowPantry;
    observed.migration = await capture(env.db, env.local);
    assert.equal(observed.migration.kv[keys.commit].protocolVersion, 1);
    assert.equal(observed.migration.kv[keys.settings].schemaVersion, 5);
    assert.equal(observed.migration.photos.length, 1);

    const save = () => new Promise(resolve => storage.saveToStorage(false, resolve));
    const observe = async (label, action, expected) => {
      const tracked = observeTransactions(!storageSource);
      try {
        assert.equal(await action(), true, label);
        if (!storageSource) tracked.check(expected);
      } finally { tracked.close(); }
      observed[label] = await capture(env.db, env.local);
    };

    state.items.push(item('new-item', [otherPhoto]));
    await observe('save', save, { main: true, blob: true, mirrored: true });
    assert.equal(observed.save.kv[keys.commit].parentCommitId, observed.migration.kv[keys.commit].commitId);

    await observe('snapshot', () => new Promise(resolve => storage.savePreRestoreSnapshot(resolve)),
      { snapshot: true, mirrored: true });
    assert.deepEqual(observed.snapshot.kv[keys.snapshot].items, observed.save.kv[keys.items]);
    assert.deepEqual(observed.snapshot.kv[keys.commit], observed.save.kv[keys.commit]);

    const ownBackup = await storage.buildBackupObject();
    const importBackup = (backup, merge) => () => new Promise((resolve, reject) => {
      const validated = storage.validateAndParseBackup(JSON.stringify(backup));
      assert.equal(validated.canRestore, true);
      storage.applyBackupData(validated, merge, (ok, error) => error ? reject(new Error(error)) : resolve(ok));
    });
    const portable = { ...ownBackup, items: [item('imported', [photo])] };
    await observe('merge', importBackup(portable, true), {
      main: true, snapshot: true, blob: true, mirrored: true, snapshotRead: true
    });
    assert.ok(observed.merge.kv[keys.items].some(row => row.id === 'original'));
    await observe('overwrite', importBackup(portable, false), { main: true, snapshot: true, blob: true, mirrored: true });
    assert.ok(observed.overwrite.kv[keys.items].every(row => row.id === 'imported'));
    assert.deepEqual(observed.overwrite.kv[keys.snapshot].items, observed.merge.kv[keys.items]);
    await observe('undo', () => new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)),
      { main: true, mirrored: true, snapshot: false, snapshotRead: true });
    assert.deepEqual(observed.undo.kv[keys.items], observed.merge.kv[keys.items]);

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
      observed.backupStatus = await capture(env.db, env.local);
    }

    env.failReferenceLocal = true;
    state.items[0].name = 'mirror-failure';
    await observe('mirrorFailure', save, { main: true, mirrored: true });
    assert.equal(storage.getSaveState().outcome, 'idb-full');
    assert.deepEqual(observed.mirrorFailure.local, observed.backupStatus.local);

    const originalGet = IDBObjectStore.prototype.get;
    const beforeFailure = await capture(env.db, env.local);
    const trace = observeTransactions(!storageSource);
    const observedGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'kv' && key === keys.items) {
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
