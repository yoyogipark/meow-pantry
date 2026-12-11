const assert = require('node:assert/strict');
const fs = require('node:fs');
const {createHash, webcrypto} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const path = require('node:path');
const {isDeepStrictEqual} = require('node:util');
const {IDBFactory, IDBDatabase, IDBObjectStore} = require('fake-indexeddb');
const {setup, boot, keys, itemPhotos, observeWrites} = require('./photo-protection.cjs');
const {frozenSource, parseManifest} = require('./frozen-archive.cjs');

const name = 'MeowPantryLocalDB';
const base = '15e581c02c8456b6aca611d04c4223e2ea57e358';
const stores = ['attachments', 'kv', 'photos', 'restoreJobs', 'restoreParts'];
const photo = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const item = {id: 'barrier-item', name: '合成库存', category: 'dry', unit: '袋', quantity: 2,
  expDate: '2099-01-01', images: [photo], extension: {unknown: ['保留', 7]}};
const settings = {schemaVersion: 4, pantryHistoryHintSeen: true, bridgeExtension: {unknown: ['原文', 5]}};
const opened = (factory, version) => new Promise((resolve, reject) => {
  const request = factory.open(name, version);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const openApp = storage => new Promise(resolve => storage.openIDB(resolve));
const save = storage => new Promise(resolve => storage.saveToStorage(false, (ok, outcome) => resolve({ok, outcome})));
const snapshot = storage => new Promise(resolve => storage.savePreRestoreSnapshot(resolve));
const undo = storage => new Promise(resolve => storage.restorePreRestoreSnapshot(resolve));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function withoutPhotoFields(item) {
  const metadata = JSON.parse(JSON.stringify(item));
  for (const field of ['photoIds', 'images', 'imageData', 'image']) delete metadata[field];
  return metadata;
}
function assertMigratedLocalMirror(previousEntries, currentEntries, snapshotValue, schemaVersion) {
  const previous = new Map(previousEntries);
  const current = new Map(currentEntries);
  assert.deepEqual([...current.keys()].sort(), [...previous.keys()].sort());
  for (const [key, value] of previous) {
    if (key !== keys.snapshot) assert.equal(current.get(key), value, 'legacy local key remains unchanged: ' + key);
  }
  if (!previous.has(keys.snapshot)) {
    assert.equal(current.has(keys.snapshot), false);
    return;
  }
  const localSnapshot = JSON.parse(current.get(keys.snapshot));
  const migratedSnapshot = JSON.parse(snapshotValue);
  assert.equal(localSnapshot.referenceOnly, true);
  assert.ok(Number.isInteger(localSnapshot.settings.schemaVersion));
  assert.ok(localSnapshot.settings.schemaVersion <= schemaVersion);
  assert.equal(localSnapshot.settings.lsSlimMode, true);
  assert.equal(localSnapshot.savedAt, migratedSnapshot.savedAt);
  assert.equal(localSnapshot.savedAtMs, migratedSnapshot.savedAtMs);
  assert.deepEqual(localSnapshot.items.map(withoutPhotoFields), migratedSnapshot.items.map(withoutPhotoFields));
  assert.deepEqual(localSnapshot.cats, migratedSnapshot.cats);
  assert.deepEqual(localSnapshot.weightRecords, migratedSnapshot.weightRecords);
}
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

async function waitForProtocol2(page) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (page.MeowPantry.Storage.getVerifiedAuthority()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  const storage = page.MeowPantry.Storage;
  const diagnostic = {
    authority: storage.getVerifiedAuthority(),
    database: storage.getDatabaseOpenStatus(),
    protected: storage.isSessionProtected(),
    photoReadOnly: storage.isPhotoReadOnly(),
    saveState: storage.getSaveState(),
    health: page.MeowPantry.state.storageHealth,
    warning: page.document.getElementById('storageWriteWarning').textContent
  };
  page.close();
  assert.fail('Timed out waiting for migrated protocol 2 authority: ' + JSON.stringify(diagnostic));
}

function transaction(db, names, mode, begin) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode);
    const finish = begin(tx);
    tx.oncomplete = () => resolve(finish?.());
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}
async function serialValue(value) {
  if (value instanceof Blob) {
    const bytes = Buffer.from(await value.arrayBuffer());
    return {type: value.type, size: value.size, sha256: digest(bytes), bytes: bytes.toString('hex')};
  }
  if (ArrayBuffer.isView(value)) {
    return {type: value.constructor.name, bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('hex')};
  }
  if (value instanceof ArrayBuffer) return {type: 'ArrayBuffer', bytes: Buffer.from(value).toString('hex')};
  if (value && typeof value === 'object' && value.blob instanceof Blob) {
    return {...value, blob: await serialValue(value.blob)};
  }
  return value;
}
async function disk(db, local) {
  const names = [...db.objectStoreNames];
  const raw = await transaction(db, names, 'readonly', tx => {
    const reads = names.map(storeName => {
      const store = tx.objectStore(storeName);
      return [storeName, {
        keyPath: store.keyPath, autoIncrement: store.autoIncrement,
        indexes: [...store.indexNames].map(indexName => {
          const index = store.index(indexName);
          return [indexName, index.keyPath, index.unique, index.multiEntry];
        })
      }, store.getAllKeys(), store.getAll()];
    });
    return () => reads.map(([key, info, ids, data]) => [key, info, ids.result, data.result]);
  });
  return {
    stores: await Promise.all(raw.map(async ([key, info, ids, data]) =>
      [key, info, ids, await Promise.all(data.map(serialValue))])),
    local: [...local]
  };
}

function install(window, locks) {
  if (!locks) Object.defineProperty(window.navigator, 'locks', {value: undefined});
  Object.defineProperty(window.crypto, 'subtle', {value: webcrypto.subtle, configurable: true});
}

async function dataFixture(version = 4) {
  const env = await setup([item, {...item, id: 'empty_barrier-item', sourceBatchId: item.id, quantity: 0}],
    version, settings);
  env.local.clear();
  if (version >= 4) {
    const photoBlob = new Blob(['original-photo-blob'], {type: 'image/jpeg'});
    const blob = new Blob(['%PDF-original'], {type: 'application/pdf'});
    await transaction(env.db, stores, 'readwrite', tx => {
      const kv = tx.objectStore('kv');
      const logs = [{id: 'feeding', date: '2026-11-01', category: 'dry'}, {id: 'care', date: '2026-11-02', category: 'med', mealSlot: 'care', careType: 'nursing', careProjects: ['梳毛']}];
      kv.put(JSON.stringify(logs), keys.logs);
      kv.put(JSON.stringify(Array.from({length: 1200}, (_, i) => ({
        id: 'historical-' + i, itemId: item.id, action: 'adjust', timestamp: '2026-10-01 12:00:00',
        date: '2026-10-01', quantity: i
      }))), keys.history);
      tx.objectStore('photos').add(photoBlob, 'photo-audit');
      tx.objectStore('attachments').add({
        id: 'audit-attachment', fileName: '报告.pdf', mimeType: blob.type, byteSize: blob.size,
        sha256: digest('%PDF-original'), blob, createdByJobId: null
      });
      tx.objectStore('restoreJobs').add({jobId: 'audit-test-only', state: 'fixture'});
      tx.objectStore('restoreParts').add({jobId: 'audit-test-only', partNo: 1, value: {unknown: true}});
    });
  }
  return env;
}

async function upgrades(startVersion) {
  const env = await dataFixture(startVersion);
  const before = await disk(env.db, env.local);
  const old = env.db;
  let signalled;
  old.onversionchange = ev => { signalled = [ev.oldVersion, ev.newVersion]; };
  const originals = IDBFactory.prototype.open;
  let candidateRequests = 0;
  IDBFactory.prototype.open = function (dbName, version) {
    if (dbName === name && version === 6) candidateRequests++;
    return originals.call(this, dbName, version);
  };
  let blocked, reopened, again, raw, app;
  try {
    blocked = await boot(env, true);
    const api = blocked.MeowPantry.Storage;
    assert.deepEqual(signalled, [startVersion, 6]);
    assert.equal(api.getDatabaseOpenStatus(), 'blocked');
    assert.equal(await openApp(api), null);
    assert.equal(await openApp(api), null);
    assert.equal(candidateRequests, 1, 'no extra open while the blocked request is pending');
    assert.equal((await save(api)).ok, false);
    assert.deepEqual(await disk(old, env.local), before);
    old.close();
    raw = await opened(env.factory, 6);
    assert.equal(raw.version, 6);
    await assert.rejects(opened(env.factory, 5), {name: 'VersionError'},
      'a frozen v5 application cannot open the v6 database for writing');
    assert.equal(api.getDatabaseOpenStatus(), 'closed');
    assert.deepEqual(await disk(raw, env.local), before,
      'v' + startVersion + '-to-v6 version transaction alone preserves all bytes');
    assert.equal((await save(api)).ok, false, 'original blocked startup has no trusted writable state');
    reopened = await boot(env, true);
    app = reopened.MeowPantry.Storage;
    assert.equal(app.getDatabaseOpenStatus(), 'ready');
    assert.equal(reopened.MeowPantry.state.items[0].extension.unknown[1], 7);
    assert.equal(reopened.MeowPantry.state.settings.bridgeExtension.unknown[0], '原文');
    assert.equal(reopened.MeowPantry.state.stockHistory.length, 1200);
    assert.ok((await itemPhotos(reopened, reopened.MeowPantry.state.items[0])).length);
    assert.equal(app.canMutate(), true, reopened.document.getElementById('storageWriteWarning').textContent);
    assert.equal((await save(app)).ok, true, 'legacy data receives a complete protocol 1 commit before migration');
    reopened.close();
    reopened = await boot(env, true);
    app = reopened.MeowPantry.Storage;
    await waitForProtocol2(reopened);
    assert.equal(reopened.MeowPantry.state.items[0].extension.unknown[1], 7);
    assert.equal(reopened.MeowPantry.state.settings.bridgeExtension.unknown[0], '原文');
    assert.equal(reopened.MeowPantry.state.stockHistory.length, 1200);
    assert.ok((await itemPhotos(reopened, reopened.MeowPantry.state.items[0])).length);
    assert.equal(app.canMutate(), true, reopened.document.getElementById('storageWriteWarning').textContent);
    assert.equal(await snapshot(app), true);
    reopened.MeowPantry.state.items[0].quantity = 3;
    assert.equal((await save(app)).ok, true);
    assert.equal(await undo(app), true);
    const expectedState = structuredClone({
      items: reopened.MeowPantry.state.items,
      logs: reopened.MeowPantry.state.logs,
      stockHistory: reopened.MeowPantry.state.stockHistory,
      settings: reopened.MeowPantry.state.settings
    });
    const bridge = await disk(raw, env.local);
    const [, , ids, values] = bridge.stores.find(([key]) => key === 'kv');
    const rows = new Map(ids.map((id, index) => [id, values[index]]));
    assert.equal(JSON.parse(rows.get(keys.commit)).protocolVersion, 2);
    assert.equal(JSON.parse(rows.get(keys.settings)).schemaVersion, 5);
    assert.equal(rows.get('mp2/authority-floor'), 2);
    assert.equal([...rows.keys()].some(key => key.startsWith('mp2/root/')), true);
    assert.deepEqual(bridge.stores.filter(([key]) => ['attachments', 'restoreJobs', 'restoreParts'].includes(key)),
      before.stores.filter(([key]) => ['attachments', 'restoreJobs', 'restoreParts'].includes(key)));
    reopened.close();
    reopened = null;
    blocked.close();
    blocked = null;
    app = null;
    again = await boot(env, true);
    await waitForProtocol2(again);
    const normalize = value => Array.isArray(value) ? value.map(normalize) :
      value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort()
        .map(key => [key, normalize(value[key])])) : value;
    for (const key of Object.keys(expectedState)) {
      assert.equal(JSON.stringify(normalize(expectedState[key])),
        JSON.stringify(normalize(again.MeowPantry.state[key])), 'protocol 2 restart preserves ' + key);
    }
    assert.equal(again.MeowPantry.Storage.canMutate(), true);
    const restarted = await disk(raw, env.local);
    const changedStores = bridge.stores.filter((store, index) =>
      !isDeepStrictEqual(store, restarted.stores[index])).map(([store]) => store);
    const expectedKv = bridge.stores.find(([store]) => store === 'kv');
    const actualKv = restarted.stores.find(([store]) => store === 'kv');
    const expectedRows = new Map(expectedKv[2].map((key, index) => [key, expectedKv[3][index]]));
    const actualRows = new Map(actualKv[2].map((key, index) => [key, actualKv[3][index]]));
    const changedKeys = [...new Set([...expectedRows.keys(), ...actualRows.keys()])]
      .filter(key => !isDeepStrictEqual(expectedRows.get(key), actualRows.get(key)));
    assert.ok(isDeepStrictEqual(restarted, bridge), 'restart changed frozen v' + startVersion +
      '-to-v6 bridge bytes: ' + JSON.stringify({changedStores, changedKeys}));
  } finally {
    IDBFactory.prototype.open = originals;
    raw?.close(); again?.close(); reopened?.close(); blocked?.close(); old.close();
  }
  console.log('v' + startVersion + '-to-v6 barrier, protocol 2 migration, snapshot/undo and restart pass');
}

async function interruptedUpgrade(startVersion) {
  const env = await dataFixture(startVersion);
  const before = await disk(env.db, env.local);
  env.db.close();
  const native = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (dbName, version) {
    const request = native.call(this, dbName, version);
    if (version === 6) request.addEventListener('upgradeneeded', () => request.transaction.abort());
    return request;
  };
  let failed;
  try {
    failed = await boot(env, true);
    assert.equal(failed.MeowPantry.Storage.getDatabaseOpenStatus(), 'aborted');
    assert.equal((await save(failed.MeowPantry.Storage)).ok, false);
  } finally {
    IDBFactory.prototype.open = native;
    failed?.close();
  }
  const oldVersion = await opened(env.factory, startVersion);
  assert.deepEqual(await disk(oldVersion, env.local), before);
  oldVersion.close();

  // Close a successful upgrade connection without calling the application's
  // success handler. The next application launch must still see all old bytes.
  let reached;
  const committed = new Promise(resolve => { reached = resolve; });
  let lost;
  IDBFactory.prototype.open = function (dbName, version) {
    const request = native.call(this, dbName, version);
    if (version === 6) {
      Object.defineProperty(request, 'onsuccess', {
        configurable: true,
        get() { return () => { request.result.close(); reached(); }; },
        set() {}
      });
    }
    return request;
  };
  try {
    void boot(env, true, false, window => { lost = window; });
    await committed;
  } finally {
    IDBFactory.prototype.open = native;
    lost?.close();
  }
  const v6 = await opened(env.factory, 6);
  assert.deepEqual(await disk(v6, env.local), before);
  v6.close();
  const retry = await boot(env, true);
  assert.equal(retry.MeowPantry.Storage.canMutate(), true);
  retry.close();
  console.log('v' + startVersion + '-to-v6 abort preserves bytes; committed upgrade without callback reopens');
}

async function interruptedBridgeRead() {
  for (const phase of ['before-request', 'after-open', 'during-read']) {
    const env = await dataFixture();
    const before = await disk(env.db, env.local);
    if (phase === 'before-request') {
      env.db.close();
      const restarted = await opened(env.factory, 4);
      assert.deepEqual(await disk(restarted, env.local), before);
      restarted.close();
      continue;
    }
    env.db.close();
    let partial;
    if (phase === 'after-open') {
      const gate = deferred();
      void boot(env, true, false, window => {
        partial = window;
        const storage = window.MeowPantry.Storage;
        const open = storage.openIDB;
        storage.openIDB = () => open(connection => gate.resolve(connection));
      });
      const upgraded = await gate.promise;
      assert.equal(upgraded.version, 6);
      assert.deepEqual(await disk(upgraded, env.local), before);
      upgraded.close();
    } else {
      const native = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        const req = native.call(this, key);
        if (this.name === 'kv' && this.transaction.mode === 'readonly' && key === keys.items) {
          req.addEventListener('success', () => this.transaction.abort(), {once: true});
        }
        return req;
      };
      try {
        partial = await boot(env, true);
        const app = partial.MeowPantry.Storage;
        assert.equal(app.isPhotoReadOnly(), true);
        assert.equal((await save(app)).ok, false);
        (await openApp(app)).close();
      } finally { IDBObjectStore.prototype.get = native; }
    }
    partial.close();
    const v6 = await opened(env.factory, 6);
    assert.deepEqual(await disk(v6, env.local), before);
    v6.close();
    const page = await boot(env, true);
    assert.equal(page.MeowPantry.Storage.canMutate(), true);
    (await openApp(page.MeowPantry.Storage)).close();
    page.close();
  }
  console.log('Interruption before open, before business loading, and after a read request preserves authority');
}

async function oldTransactions() {
  for (const abort of [false, true]) {
    const env = await dataFixture();
    const db = env.db;
    let closedForUpgrade = false;
    db.onversionchange = () => {
      db.close();
      closedForUpgrade = true;
      assert.throws(() => db.transaction('kv', 'readwrite'), {name: 'InvalidStateError'});
    };
    const oldTx = db.transaction('restoreParts', 'readwrite');
    const started = new Promise(resolve => {
      const store = oldTx.objectStore('restoreParts');
      const req = store.put({jobId: 'old-transaction', partNo: 1, committed: true});
      req.onsuccess = () => {
        for (let i = 0; i < 64; i++) store.get(['old-transaction', i]);
        resolve();
        if (abort) oldTx.abort();
      };
    });
    const outcome = new Promise(resolve => {
      oldTx.onabort = () => resolve('abort');
      oldTx.oncomplete = () => resolve('complete');
    });
    await started;
    const [a, b] = await Promise.all([boot(env, true), boot(env, true)]);
    assert.equal(await outcome, abort ? 'abort' : 'complete');
    assert.equal(closedForUpgrade, true);
    const v6 = await opened(env.factory, 6);
    const result = await transaction(v6, 'restoreParts', 'readonly', tx => {
      const request = tx.objectStore('restoreParts').get(['old-transaction', 1]);
      return () => request.result;
    });
    assert.deepEqual(result, abort ? undefined : {jobId: 'old-transaction', partNo: 1, committed: true});
    assert.ok(a.MeowPantry.Storage.canMutate() || b.MeowPantry.Storage.canMutate());
    v6.close(); a.close(); b.close();
  }
  console.log('Closed old connection refuses new transactions; two upgrade callers preserve only committed old work');
}

async function invalidDatabases() {
  for (const version of [4, 5, 7]) {
    const env = {factory: new IDBFactory(), local: new Map()};
    const original = await new Promise((resolve, reject) => {
      const request = env.factory.open(name, version);
      request.onupgradeneeded = () => request.result.createObjectStore('kv');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const initial = await disk(original, env.local);
    original.close();
    const page = await boot(env, true);
    const api = page.MeowPantry.Storage;
    assert.equal(api.getDatabaseOpenStatus(), version === 7 ? 'incompatible' : 'invalid-structure');
    assert.equal((await save(api)).ok, false);
    const unchanged = await opened(env.factory, version);
    assert.deepEqual(await disk(unchanged, env.local), initial);
    unchanged.close(); page.close();
  }
  console.log('Missing legacy schema and higher unknown DB version refuse authority');
}

function verifiedArchive(directory, expected) {
  const manifest = fs.readFileSync(path.join(directory, 'ARCHIVE.sha256'));
  assert.equal(digest(manifest), expected, 'registered archive identity');
  const files = new Map();
  for (const [relative, sha] of parseManifest(manifest)) {
    const file = fs.readFileSync(path.join(directory, relative));
    assert.equal(digest(file), sha, 'registered archive file ' + relative);
    files.set(relative, file);
  }
  return files;
}

async function frozenV5Candidate() {
  const directory = process.env.TEST_4B2A_FREEZE_ARCHIVE;
  if (!directory) {
    assert.ok(!process.argv.includes('--strict'), 'Set TEST_4B2A_FREEZE_ARCHIVE for the frozen v5 barrier case');
    console.log('Frozen 4B-2A v5 candidate NOT EXECUTED (set TEST_4B2A_FREEZE_ARCHIVE)');
    return;
  }
  const files = verifiedArchive(directory,
    '67d84bb62e25b54a0c3b65b4b336ad86f86b7129f7f0acbfa27c3ae64bf4c763');
  const constants = files.get('source/js/constants.js').toString();
  const storage = files.get('source/js/storage.js').toString();
  assert.match(constants, /VERSION:\s*5\b/);
  assert.match(constants, /SCHEMA_VERSION\s*=\s*5\b/);
  const env = await dataFixture(6);
  const before = await disk(env.db, env.local);
  env.db.close();
  env.scriptOverrides = {
    'js/constants.js': constants,
    'js/storage.js': storage
  };
  const page = await boot(env, true);
  try {
    assert.equal(page.MeowPantry.IDB_CONFIG.VERSION, 5);
    assert.notEqual(page.MeowPantry.Storage.getDatabaseOpenStatus(), 'ready');
    assert.equal(page.MeowPantry.Storage.canMutate(), false);
    assert.equal((await save(page.MeowPantry.Storage)).ok, false);
    const current = await opened(env.factory, 6);
    assert.deepEqual(await disk(current, env.local), before,
      'the frozen v5 candidate cannot mutate the v6 database or its local mirror');
    current.close();
    console.log('Frozen 4B-2A v5 candidate cannot open or write the v6 database');
  } finally { page.close(); }
}

function previousVersions() {
  const oldArchive = process.env.TEST_FREEZE_ARCHIVE;
  const rootArchive = process.env.TEST_ROOT_FREEZE_ARCHIVE;
  const readerArchive = process.env.TEST_READER_FREEZE_ARCHIVE;
  if (!oldArchive || !rootArchive || !readerArchive) {
    assert.ok(!process.argv.includes('--strict'), 'Set the three frozen archive paths');
    console.log('Real old versions not exercised without registered archive paths (use strict version-barrier test)');
    return [];
  }
  const a = verifiedArchive(oldArchive, 'c9d66bbb5292ddcddf90f56bfd95b1bc009d06fdac756f317999245b1e8edd11');
  const b = verifiedArchive(rootArchive, '687e108df5bdb86368da701ec958177c62e4604417710b1c58dcc513cc911f7f');
  const c = verifiedArchive(readerArchive, '1f69b96fd96096eaab8225d75d5311bf1983ac6b5453441d01e87f2f49b083e6');
  const readBase = file => execFileSync('git', ['show', base + ':' + file]);
  const html = readBase('index.html');
  const entries = Array.from(html.toString().matchAll(/<script src="\.\/(js\/[^?]+)/g), ([, file]) => file);
  const originals = new Map(['index.html', 'sw.js', ...entries].map(file => [file, readBase(file)]));
  const v420 = {labels: ['v420'], version: 3, scripts: Object.fromEntries([...originals].map(([file, bytes]) => [file, bytes.toString()]))};

  const versions = [
    ['1B-1', a, '1B-1/'], ['1B-2', a, '1B-2/'],
    ['1B-3B/Fix01', b, ''], ['1B-3C-1/Fix01', c, '']
  ].map(([label, archive, prefix]) => {
    const verified = parseManifest(archive.get(prefix + 'reconstructed.sha256'));
    assert.equal(archive.get(prefix + 'base-commit.txt').toString().trim(), base);
    if (prefix) frozenSource({
      stage: label, candidate: path.join(oldArchive, prefix, 'source/js/storage.js'), strict: true
    });
    const bytes = new Map([...originals].map(([file, original]) => [
      file, archive.get(prefix + 'source/' + file) ||
        (file === 'js/constants.js' ? c.get('source/js/constants.js') : original)
    ]));
    for (const [file, content] of bytes) assert.equal(digest(content), verified.get(file), label + ': ' + file);
    assert.deepEqual(bytes.get('index.html'), html);
    return {labels: [label], version: 4, scripts: Object.fromEntries([...bytes].map(([file, content]) => [file, content.toString()]))};
  });
  const grouped = [];
  for (const v of [v420, ...versions]) {
    const matches = grouped.find(group => JSON.stringify(group.scripts) === JSON.stringify(v.scripts));
    if (matches) matches.labels.push(...v.labels);
    else grouped.push(v);
  }
  for (const v of grouped) console.log('Verified production asset digests:', v.labels.join(', '),
    Object.entries(v.scripts).map(([file, source]) => file + '=' + digest(source)).join(' '));
  return grouped;
}

async function writeProbe(page, backup) {
  const api = page.MeowPantry.Storage;
  assert.equal(api.isPhotoReadOnly(), true);
  const item = page.MeowPantry.state.items[0];
  if (item) item.name = 'blocked draft';
  assert.equal((await save(api)).ok, false, 'ordinary save');
  assert.equal(await new Promise(resolve => api.retryFullSave(resolve)), false, 'retry');
  assert.equal(await snapshot(api), false, 'snapshot save');
  assert.equal(await undo(api), false, 'snapshot withdrawal');
  const parsed = api.validateAndParseBackup(backup);
  assert.ok(parsed.canRestore);
  for (const merge of [false, true]) {
    assert.equal(await new Promise(resolve => api.applyBackupData(parsed, merge, resolve)), false, merge ? 'merge' : 'overwrite');
  }
  assert.equal(await new Promise(resolve => api.exportJsonBackup(resolve)), false, 'backup state');
  assert.equal(api.recordCompactSwipeHint(), false, 'local preference');
  if (api.attachments) {
    const blob = new Blob(['%PDF-blocked'], {type: 'application/pdf'});
    await assert.rejects(api.attachments.add({fileName: 'blocked.pdf', blob, mimeType: blob.type}));
  }
}

async function legacyMatrix(versions) {
  for (const legacy of versions) for (const locks of [true, false]) {
    const env = await dataFixture(legacy.version);
    env.scriptOverrides = legacy.scripts;
    const oldPage = await boot(env, true, false, window => install(window, locks));
    const old = oldPage.MeowPantry.Storage;
    assert.equal((await save(old)).ok, true);
    assert.equal(await snapshot(old), true);
    const backup = JSON.stringify(await old.buildBackupObject());
    if (legacy.version === 4) {
      const records = (await disk(env.db, env.local)).stores.find(([key]) => key === 'kv');
      const marker = JSON.parse(records[3][records[2].indexOf(keys.commit)]);
      assert.equal(marker.protocolVersion, 1);
      await transaction(env.db, 'kv', 'readwrite', tx => { tx.objectStore('kv').put('2', 'mp2/authority-floor'); });
      // The preserved, genuine protocol 1 commit marker is still visible to v4 readers.
      const reopen = await boot(env, true, false, window => install(window, locks));
      assert.equal((await save(reopen.MeowPantry.Storage)).ok, true, 'v4 counterexample: preserved protocol 1 marker');
      (await openApp(reopen.MeowPantry.Storage)).close();
      reopen.close();
    }
    const before = await disk(env.db, env.local);
    const beforeKv = before.stores.find(([key]) => key === 'kv');
    const beforeRows = new Map(beforeKv[2].map((key, index) => [key, beforeKv[3][index]]));
    env.db.close();
    delete env.scriptOverrides;
    const candidate = await boot(env, true, false, window => install(window, locks));
    const newDb = await openApp(candidate.MeowPantry.Storage);
    assert.equal(newDb.version, 6);
    const floorWasPresent = beforeRows.has('mp2/authority-floor');
    if (floorWasPresent) {
      assert.equal(candidate.MeowPantry.Storage.isPhotoReadOnly(), true,
        'legacy writes made after the protocol 2 floor must not be migrated as trusted protocol 1 data');
      assert.equal(candidate.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
    } else {
      await waitForProtocol2(candidate);
    }
    assert.equal(old.isPhotoReadOnly(), true);
    const legitimateBridge = await disk(newDb, env.local);
    const bridgeKv = legitimateBridge.stores.find(([key]) => key === 'kv');
    const bridgeRows = new Map(bridgeKv[2].map((key, index) => [key, bridgeKv[3][index]]));
    if (floorWasPresent) {
      assert.ok(isDeepStrictEqual(legitimateBridge, before),
        'the authority floor refuses migration without mutating legacy records');
    } else {
      for (const [storeName, ...snapshot] of before.stores) {
        if (storeName !== 'kv') {
          const bridged = legitimateBridge.stores.find(([key]) => key === storeName);
          assert.ok(isDeepStrictEqual(bridged.slice(1), snapshot),
            'protocol 2 migration preserves existing ' + storeName + ' records');
        }
      }
      for (const [key, value] of beforeRows) {
        if (key !== keys.commit) {
          if (key === keys.snapshot) {
            const previousSnapshot = JSON.parse(value);
            const migratedSnapshot = JSON.parse(bridgeRows.get(key));
            try {
              assert.deepEqual(migratedSnapshot.items.map(withoutPhotoFields),
                previousSnapshot.items.map(withoutPhotoFields), 'snapshot item metadata remains intact');
              assert.deepEqual(migratedSnapshot.logs, previousSnapshot.logs);
              assert.deepEqual(migratedSnapshot.stockHistory, previousSnapshot.stockHistory);
              assert.deepEqual(migratedSnapshot.settings, {
                ...previousSnapshot.settings,
                schemaVersion: candidate.MeowPantry.SCHEMA_VERSION,
                lsSlimMode: false
              });
              assert.deepEqual(migratedSnapshot.cats, previousSnapshot.cats || []);
              assert.deepEqual(migratedSnapshot.weightRecords, previousSnapshot.weightRecords || []);
              assert.equal(migratedSnapshot.savedAt, previousSnapshot.savedAt);
              assert.equal(migratedSnapshot.savedAtMs, previousSnapshot.savedAtMs);
              assert.deepEqual(await Promise.all(previousSnapshot.items.map(row => itemPhotos(candidate, row))),
                await Promise.all(migratedSnapshot.items.map(row => itemPhotos(candidate, row))),
                'snapshot photo bytes remain readable after schema migration');
            } catch (error) {
              newDb.close();
              candidate.close();
              oldPage.close();
              throw error;
            }
          } else {
            assert.ok(isDeepStrictEqual(bridgeRows.get(key), value),
              'protocol 2 migration preserves legacy key ' + key);
          }
        }
      }
      const legacyCommit = JSON.parse(beforeRows.get(keys.commit));
      const migratedCommit = JSON.parse(bridgeRows.get(keys.commit));
      assert.equal(migratedCommit.protocolVersion, 2);
      assert.equal(migratedCommit.parentCommitId, legacyCommit.commitId);
      assert.equal(bridgeRows.get('mp2/authority-floor'), 2);
      assert.ok(bridgeRows.has('mp2/migration/p1-evidence'));
      assert.ok(isDeepStrictEqual(bridgeKv[1], beforeKv[1]), 'protocol 2 migration preserves kv schema');
    }
    try {
      assertMigratedLocalMirror(before.local, legitimateBridge.local, bridgeRows.get(keys.snapshot),
        candidate.MeowPantry.SCHEMA_VERSION);
    } catch (error) {
      newDb.close();
      candidate.close();
      oldPage.close();
      throw error;
    }
    env.scriptOverrides = legacy.scripts;
    const observe = observeWrites(env);
    try {
      await writeProbe(oldPage, backup);
      await assert.rejects(opened(env.factory, legacy.version), {name: 'VersionError'});
      const restarted = await boot(env, true, false, window => install(window, locks));
      assert.match(restarted.document.getElementById('storageWriteWarning').textContent, /存储版本较新/);
      await writeProbe(restarted, backup);
      restarted.close();
      observe.check();
    } finally { observe.close(); }
    assert.deepEqual(await disk(newDb, env.local), legitimateBridge);
    // Corrupt the marker or remove every legacy source while retaining isolated protocol-floor evidence.
    for (const shape of ['full-mirror', 'legacy-split', 'protocol2', 'damaged', 'missing', 'pristine']) {
      await transaction(newDb, 'kv', 'readwrite', tx => {
        const kv = tx.objectStore('kv');
        kv.put('2', 'mp2/authority-floor');
        if (shape === 'protocol2') kv.put('{"protocolVersion":2,"commitId":"future"}', keys.commit);
        if (shape === 'damaged') kv.put('not-json', keys.commit);
        if (shape === 'missing' || shape === 'pristine') kv.delete(keys.commit);
        if (shape === 'pristine') {
          for (const key of [keys.items, keys.logs, keys.history, keys.settings, keys.snapshot]) kv.delete(key);
        }
      });
      if (shape === 'full-mirror' || shape === 'legacy-split') {
        const {items, logs, stockHistory, settings} = JSON.parse(backup);
        env.local.set(keys.local, JSON.stringify({items, logs, stockHistory,
          settings: {...settings, lsSlimMode: false}}));
        if (shape === 'legacy-split') {
          env.local.delete(keys.local);
          env.local.set(keys.items, JSON.stringify(items));
          env.local.set(keys.settings, JSON.stringify(settings));
          env.local.set(keys.logs, JSON.stringify(logs));
          env.local.set(keys.history, JSON.stringify(stockHistory));
        }
      }
      if (shape === 'pristine') env.local.clear();
      const unchanged = await disk(newDb, env.local);
      const trap = observeWrites(env);
      try {
        const restarted = await boot(env, true, false, window => install(window, locks));
        restarted.MeowPantry.Storage.checkExternalUpdate();
        await writeProbe(restarted, backup);
        restarted.close();
        trap.check();
        assert.deepEqual(await disk(newDb, env.local), unchanged);
      } finally { trap.close(); }
    }
    newDb.close(); candidate.close(); oldPage.close();
    if (legacy.version === 4) {
      const fresh = await setup(null, 4, settings);
      fresh.local.clear();
      fresh.scriptOverrides = legacy.scripts;
      await transaction(fresh.db, 'kv', 'readwrite', tx => {
        const kv = tx.objectStore('kv');
        for (const key of [keys.items, keys.logs, keys.history, keys.settings, keys.snapshot, keys.commit]) kv.delete(key);
        kv.put('2', 'mp2/authority-floor');
      });
      const page = await boot(fresh, true, false, window => install(window, locks));
      assert.equal((await save(page.MeowPantry.Storage)).ok, true, 'v4 counterexample: initializes empty legacy sources');
      const rows = (await disk(fresh.db, fresh.local)).stores.find(([key]) => key === 'kv')[2];
      assert.ok(rows.includes(keys.commit));
      (await openApp(page.MeowPantry.Storage)).close();
      page.close(); fresh.db.close();
    }
    console.log('Real legacy barrier and durable write-entrypoint matrix:', legacy.labels.join(', '),
      locks ? 'Web Locks' : 'no Web Locks');
  }
}

async function delayedOldCallback(legacy, locks) {
  const env = await dataFixture(legacy.version);
  env.scriptOverrides = legacy.scripts;
  const oldPage = await boot(env, true, false, window => install(window, locks));
  const api = oldPage.MeowPantry.Storage;
  assert.equal((await save(api)).ok, true);

  const committed = deferred();
  const resume = deferred();
  const oldDb = await openApp(api);
  const nativeTransaction = oldDb.transaction.bind(oldDb);
  oldDb.transaction = function (names, mode, options) {
    const tx = nativeTransaction(names, mode, options);
    if (mode !== 'readwrite') return tx;
    let handler;
    Object.defineProperty(tx, 'oncomplete', {
      configurable: true,
      set(fn) { handler = fn; },
      get() { return event => {
        committed.resolve();
        void resume.promise.then(() => handler.call(tx, event));
      }; }
    });
    return tx;
  };
  oldPage.MeowPantry.state.items[0].quantity = 7;
  const oldSave = save(api);
  await committed.promise;
  assert.equal((await disk(env.db, env.local)).stores.find(([key]) => key === 'kv')[2].includes(keys.commit), true);
  const oldMirror = [...env.local];
  env.db.close();
  delete env.scriptOverrides;
  const candidate = await boot(env, true, false, window => install(window, locks));
  const v6 = await openApp(candidate.MeowPantry.Storage);
  assert.equal(v6.version, 6);
  assert.equal(candidate.MeowPantry.state.items[0].quantity, 7, 'pre-upgrade legitimate commit is visible');
  assert.equal(api.isPhotoReadOnly(), true);
  assert.deepEqual([...env.local], oldMirror);
  candidate.MeowPantry.state.items[0].quantity = 9;
  // With Web Locks the old completion still owns the lock until released.
  if (!locks) assert.equal((await save(candidate.MeowPantry.Storage)).ok, true);
  const before = await disk(v6, env.local);
  resume.resolve();
  const result = await oldSave;
  assert.deepEqual(result, {ok: true, outcome: 'idb-full'}, 'callback acknowledges only an already committed old transaction');
  if (locks) {
    if (!candidate.MeowPantry.Storage.getVerifiedAuthority()) {
      assert.equal(candidate.MeowPantry.Storage.isPhotoReadOnly(), true,
        'a migration blocked by the old writer lock remains protected');
      const rereadSucceeded = await new Promise(resolve =>
        candidate.MeowPantry.Storage.rereadAfterConfirmation(resolve));
      assert.equal(rereadSucceeded, true, 'explicit reread retries the protected migration');
    }
    await waitForProtocol2(candidate);
    const afterMigration = await disk(v6, env.local);
    const beforeKv = before.stores.find(([key]) => key === 'kv');
    const afterKv = afterMigration.stores.find(([key]) => key === 'kv');
    for (const key of [keys.items, keys.logs, keys.history, keys.settings]) {
      const beforeIndex = beforeKv[2].indexOf(key);
      const afterIndex = afterKv[2].indexOf(key);
      assert.notEqual(beforeIndex, -1, 'pre-upgrade source key exists: ' + key);
      assert.notEqual(afterIndex, -1, 'legacy source key remains after migration: ' + key);
      assert.ok(isDeepStrictEqual(afterKv[3][afterIndex], beforeKv[3][beforeIndex]),
        'late legacy callback cannot change ' + key);
    }
    assertMigratedLocalMirror(before.local, afterMigration.local, afterKv[3][afterKv[2].indexOf(keys.snapshot)],
      candidate.MeowPantry.SCHEMA_VERSION);
    candidate.MeowPantry.state.items[0].quantity = 9;
    assert.equal((await save(candidate.MeowPantry.Storage)).ok, true);
  } else {
    assert.deepEqual(await disk(v6, env.local), before, 'late callback cannot change authoritative or mirror data');
  }
  v6.close(); candidate.close(); oldPage.close();
}

async function suspendedPage() {
  const env = await dataFixture();
  const old = env.db;
  const second = await opened(env.factory, 4);
  const requested = deferred();
  old.onversionchange = () => requested.resolve();
  second.onversionchange = () => second.close();
  const pending = boot(env, true);
  await requested.promise;
  const blocked = await pending;
  assert.equal(blocked.MeowPantry.Storage.getDatabaseOpenStatus(), 'blocked');
  const before = await disk(old, env.local);
  // The blocked document leaves before its suspended peer processes versionchange.
  blocked.close();
  old.close();
  const result = await opened(env.factory, 6);
  assert.deepEqual(await disk(result, env.local), before);
  const page = await boot(env, true);
  assert.equal(page.MeowPantry.Storage.canMutate(), true);
  result.close(); page.close();
}

async function preparedOldOperations(legacy, locks) {
  for (const kind of ['save', 'snapshot', 'withdraw', 'merge', 'overwrite', 'backup', 'attachment']) {
    const env = await dataFixture(legacy.version);
    env.scriptOverrides = legacy.scripts;
    const old = await boot(env, true, false, window => install(window, locks));
    const api = old.MeowPantry.Storage;
    if (kind === 'attachment' && !api.attachments) {
      (await openApp(api)).close(); old.close(); env.db.close();
      continue;
    }
    assert.equal((await save(api)).ok, true);
    assert.equal(await snapshot(api), true);
    const backup = api.validateAndParseBackup(JSON.stringify(await api.buildBackupObject()));
    assert.ok(backup.canRestore);

    const parked = deferred();
    const open = api.openIDB;
    let release;
    api.openIDB = callback => {
      api.openIDB = open;
      release = () => open(callback);
      parked.resolve();
    };
    const actions = {
      save: async () => (await save(api)).ok,
      snapshot: () => snapshot(api),
      withdraw: () => undo(api),
      merge: () => new Promise(resolve => api.applyBackupData(backup, true, resolve)),
      overwrite: () => new Promise(resolve => api.applyBackupData(backup, false, resolve)),
      backup: () => new Promise(resolve => api.exportJsonBackup(resolve)),
      attachment: () => api.attachments.add({
        fileName: 'prepared.pdf', blob: new Blob(['%PDF-prepared'], {type: 'application/pdf'}), mimeType: 'application/pdf'
      }).then(() => true, error => {
        assert.equal(error.code, 'store-unavailable');
        return false;
      })
    };
    const operation = actions[kind]();
    await Promise.race([parked.promise, operation.then(() => { throw new Error(kind + ' never reached the open boundary'); })]);
    env.db.close();
    delete env.scriptOverrides;
    const next = await boot(env, true, false, window => install(window, locks));
    const connection = await openApp(next.MeowPantry.Storage);
    const before = await disk(connection, env.local);
    assert.equal(connection.version, 6);
    assert.equal(api.isPhotoReadOnly(), true);
    const writes = observeWrites(env);
    try {
      release();
      assert.equal(await operation, false, kind + ' prepared before upgrade must fail after it');
      writes.check();
    } finally { writes.close(); }
    assert.deepEqual(await disk(connection, env.local), before);
    connection.close(); next.close(); old.close();
  }
}

async function backupHandoffBeforeBarrier(legacy, locks) {
  const env = await dataFixture(legacy.version);
  env.scriptOverrides = legacy.scripts;
  const old = await boot(env, true, false, window => install(window, locks));
  const api = old.MeowPantry.Storage;
  assert.equal((await save(api)).ok, true);
  const parked = deferred();
  const settled = deferred();
  const open = api.openIDB;
  api.triggerFileDownload = () => {
    api.openIDB = callback => {
      api.openIDB = open;
      parked.resolve(() => open(connection => {
        callback(connection);
        settled.resolve(connection);
      }));
    };
    return true; // The pre-upgrade handoff succeeded; disk save is tested independently.
  };
  const handoff = new Promise(resolve => api.exportJsonBackup(resolve));
  const release = await Promise.race([parked.promise, handoff.then(success => {
    if (!success) throw new Error('expected an old-version backup handoff');
    return parked.promise;
  })]);
  assert.equal(await handoff, true);
  env.db.close();
  delete env.scriptOverrides;
  const page = await boot(env, true, false, window => install(window, locks));
  const connection = await openApp(page.MeowPantry.Storage);
  assert.equal(connection.version, 6);
  const baseline = await disk(connection, env.local);
  const writes = observeWrites(env);
  try {
    release();
    assert.equal(await settled.promise, null);
    writes.check();
  } finally { writes.close(); }
  assert.deepEqual(await disk(connection, env.local), baseline, 'late metadata cannot clear current backup reminders');
  connection.close(); page.close(); old.close();
}

async function protectedRetry(legacy, locks) {
  const env = await dataFixture(legacy.version);
  env.scriptOverrides = legacy.scripts;
  const old = await boot(env, true, false, window => install(window, locks));
  const api = old.MeowPantry.Storage;
  assert.equal((await save(api)).ok, true);
  const native = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    const request = native.call(this, value, key);
    if (this.name === 'kv' && key === keys.items) {
      request.addEventListener('success', () => this.transaction.abort(), {once: true});
    }
    return request;
  };
  try {
    old.MeowPantry.state.items[0].quantity = 8;
    assert.equal((await save(api)).ok, false);
    assert.equal(api.isSessionProtected(), true);
  } finally { IDBObjectStore.prototype.put = native; }
  env.db.close();
  delete env.scriptOverrides;
  const page = await boot(env, true, false, window => install(window, locks));
  const v6 = await openApp(page.MeowPantry.Storage);
  const before = await disk(v6, env.local);
  assert.equal(await new Promise(resolve => api.retryFullSave(resolve)), false);
  assert.deepEqual(await disk(v6, env.local), before);
  assert.equal(page.MeowPantry.state.items[0].quantity, 2);
  v6.close(); page.close(); old.close();
}

(async () => {
  await upgrades(4);
  await upgrades(5);
  await interruptedUpgrade(4);
  await interruptedUpgrade(5);
  await interruptedBridgeRead();
  await oldTransactions();
  await invalidDatabases();
  await suspendedPage();
  await frozenV5Candidate();
  const versions = previousVersions();
  await legacyMatrix(versions);
  for (const legacy of versions) for (const locks of [true, false]) {
    await delayedOldCallback(legacy, locks);
    await preparedOldOperations(legacy, locks);
    await backupHandoffBeforeBarrier(legacy, locks);
    await protectedRetry(legacy, locks);
  }
  if (versions.length) console.log('Real legacy prepared writes and delayed callbacks cannot write past v6 with or without Web Locks');
})().catch(error => { console.error(error); process.exitCode = 1; });
