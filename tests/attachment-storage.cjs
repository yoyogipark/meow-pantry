const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash, webcrypto } = require('node:crypto');
const { runInNewContext } = require('node:vm');
const { IDBDatabase, IDBFactory, IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, observeWrites } = require('./photo-protection.cjs');

const dbName = 'MeowPantryLocalDB';
const v420 = '15e581c02c8456b6aca611d04c4223e2ea57e358';
const openApp = storage => new Promise(resolve => storage.openIDB(resolve));
const save = storage => new Promise(resolve => storage.saveToStorage(false, resolve));
const saveResult = storage => new Promise(resolve => storage.saveToStorage(false, (ok, outcome) => resolve([ok, outcome])));
const retrySaveResult = storage => new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve([ok, outcome])));
const snapshot = storage => new Promise(resolve => storage.savePreRestoreSnapshot(resolve));
const revert = storage => new Promise(resolve => storage.restorePreRestoreSnapshot(resolve));

function open(factory, version) {
  return new Promise((resolve, reject) => {
    const request = factory.open(dbName, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function requestValue(db, name, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, mode);
    const request = action(tx.objectStore(name));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

function checkSchema(db) {
  assert.equal(db.version, 6);
  assert.deepEqual([...db.objectStoreNames], ['attachments', 'kv', 'photos', 'restoreJobs', 'restoreParts']);
  const tx = db.transaction([...db.objectStoreNames]);
  for (const name of ['kv', 'photos']) {
    assert.equal(tx.objectStore(name).keyPath, null);
    assert.deepEqual([...tx.objectStore(name).indexNames], []);
  }
  const attachments = tx.objectStore('attachments');
  assert.equal(attachments.keyPath, 'id');
  assert.deepEqual([...attachments.indexNames], ['byDigest']);
  assert.deepEqual(Array.from(attachments.index('byDigest').keyPath), ['sha256', 'byteSize']);
  assert.equal(attachments.index('byDigest').unique, false);
  const jobs = tx.objectStore('restoreJobs');
  assert.equal(jobs.keyPath, 'jobId');
  assert.equal(jobs.index('byState').keyPath, 'state');
  assert.equal(jobs.index('byState').unique, false);
  assert.deepEqual(Array.from(tx.objectStore('restoreParts').keyPath), ['jobId', 'partNo']);
}

function installCrypto(window) {
  Object.defineProperty(window.crypto, 'subtle', { value: webcrypto.subtle, configurable: true });
}

function previousScripts() {
  const ref = process.env.TEST_V420_REF || v420;
  assert.equal(ref, v420, 'original v420 acceptance requires the exact baseline commit');
  const html = execFileSync('git', ['show', ref + ':index.html'], { encoding: 'utf8' });
  const files = Array.from(html.matchAll(/<script src="\.\/(js\/[^?]+)/g), ([, file]) => file);
  assert.ok(files.includes('js/constants.js') && files.includes('js/storage.js') && files.includes('js/app.js'));
  console.log('v3 compatibility fixture: original v420 ' + ref);
  return Object.fromEntries(files.map(file => [file,
    execFileSync('git', ['show', ref + ':' + file], { encoding: 'utf8' })]));
}

async function checkUpgrade(scripts, withoutLocks) {
  const photo = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const active = { id: 'active', category: 'can', name: '旧商品', quantity: 2, unit: '杯', images: [photo] };
  const archive = { ...active, id: 'empty_active', quantity: 0, sourceBatchId: 'active' };
  const env = await setup([active, archive], 3, { schemaVersion: 4 });
  env.local.clear();
  const disableLocks = withoutLocks ? window => {
    Object.defineProperty(window.navigator, 'locks', { value: undefined });
  } : undefined;
  env.scriptOverrides = scripts;
  const oldPage = await boot(env, true, false, disableLocks);
  const oldStorage = oldPage.MeowPantry.Storage;
  assert.equal(oldPage.MeowPantry.IDB_CONFIG.VERSION, 3);
  assert.equal(await snapshot(oldStorage), true);
  const backupText = JSON.stringify(await oldStorage.buildBackupObject());
  const getAll = (db, name) => requestValue(db, name, 'readonly', store => store.getAll());
  const before = await getAll(env.db, 'kv');
  const photoKeys = await requestValue(env.db, 'photos', 'readonly', store => store.getAllKeys());
  assert.ok(photoKeys.length > 0);
  const bytes = async db => Promise.all(photoKeys.map(async key => {
    const photoBlob = await requestValue(db, 'photos', 'readonly', store => store.get(key));
    return [photoBlob.type, Buffer.from(await photoBlob.arrayBuffer()).toString('hex')];
  }));
  const originalPhotos = await bytes(env.db);
  const localBefore = [...env.local];
  delete env.scriptOverrides;

  const blocked = await boot(env, true, false, disableLocks);
  assert.equal(blocked.MeowPantry.Storage.isPhotoReadOnly(), true);
  assert.match(blocked.document.getElementById('storageWriteWarning').textContent, /升级受阻/);
  assert.equal(oldStorage.isPhotoReadOnly(), true, 'versionchange protects the running old page');
  assert.equal(await save(oldStorage), false);
  assert.deepEqual(await getAll(env.db, 'kv'), before);
  assert.deepEqual([...env.local], localBefore);
  env.db.close();

  const upgraded = await open(env.factory, 6);
  checkSchema(upgraded);
  assert.deepEqual(await getAll(upgraded, 'kv'), before);
  assert.deepEqual(await requestValue(upgraded, 'photos', 'readonly', store => store.getAllKeys()), photoKeys);
  assert.deepEqual(await bytes(upgraded), originalPhotos);
  assert.equal(await save(blocked.MeowPantry.Storage), false, 'blocked page stays protected after late upgrade');
  await assert.rejects(open(env.factory, 3), { name: 'VersionError' });

  env.scriptOverrides = scripts;
  const spy = observeWrites(env);
  try {
    const restarted = await boot(env, true, false, disableLocks);
    try {
      const storage = restarted.MeowPantry.Storage;
      assert.equal(storage.isPhotoReadOnly(), true);
      assert.match(restarted.document.getElementById('storageWriteWarning').textContent, /存储版本较新/);
      assert.equal(await save(storage), false);
      assert.equal(await snapshot(storage), false);
      assert.equal(await revert(storage), false);
      assert.equal(await new Promise(resolve => storage.applyBackupData({}, false, resolve)), false);
      const valid = storage.validateAndParseBackup(backupText);
      assert.equal(valid.canRestore, true);
      for (const merge of [false, true]) {
        assert.equal(await new Promise(resolve => storage.applyBackupData(valid, merge, resolve)), false);
      }
      assert.equal(await new Promise(resolve => storage.exportJsonBackup(resolve)), false);
      assert.equal(storage.recordCompactSwipeHint(), false);
      spy.check();
    } finally { restarted.close(); }
  } finally {
    spy.close();
    delete env.scriptOverrides;
  }
  assert.deepEqual(await getAll(upgraded, 'kv'), before);
  assert.deepEqual([...env.local], localBefore);

  const page = await boot(env, true);
  const storage = page.MeowPantry.Storage;
  const db = await openApp(storage);
  assert.equal(storage.canMutate(), true);
  const restored = await revert(storage);
  if (!restored) {
    const warning = page.document.getElementById('storageWriteWarning').textContent;
    db.close();
    upgraded.close();
    page.close();
    blocked.close();
    oldPage.close();
    assert.fail('existing snapshot is usable after version-barrier upgrade: ' + warning);
  }
  assert.deepEqual(await bytes(upgraded), originalPhotos);
  db.close();
  upgraded.close();
  page.close();
  blocked.close();
  oldPage.close();
}

async function checkAbortedUpgrade() {
  const env = await setup(undefined, 3);
  const before = await requestValue(env.db, 'kv', 'readonly', store => store.getAll());
  env.db.close();
  const create = IDBDatabase.prototype.createObjectStore;
  IDBDatabase.prototype.createObjectStore = function (name, ...args) {
    const store = create.call(this, name, ...args);
    if (name === 'restoreParts') store.transaction.abort();
    return store;
  };
  try {
    const page = await boot(env, true);
    assert.equal(page.MeowPantry.Storage.isPhotoReadOnly(), true);
    page.close();
  } finally { IDBDatabase.prototype.createObjectStore = create; }
  const db = await open(env.factory, 3);
  assert.deepEqual([...db.objectStoreNames], ['kv', 'photos']);
  assert.deepEqual(await requestValue(db, 'kv', 'readonly', store => store.getAll()), before);
  db.close();
}

async function checkRepository() {
  const env = { factory: new IDBFactory(), local: new Map() };
  const page = await boot(env, true, false, installCrypto);
  const storage = page.MeowPantry.Storage;
  const db = await openApp(storage);
  checkSchema(db);
  assert.equal(await openApp(storage), db);
  const { attachments } = storage;
  const id = attachments.createId();
  assert.match(id, /^[a-f0-9]{32}$/);
  assert.notEqual(id, attachments.createId());
  const input = { id, fileName: '报告.pdf', mimeType: 'application/pdf', blob: new Blob(['%PDF-A'], { type: 'application/pdf' }) };
  const digest = createHash('sha256').update('%PDF-A').digest('hex');
  assert.equal(await attachments.sha256(input.blob), digest);
  for (const record of await Promise.all([attachments.add(input), attachments.add(input)])) {
    assert.equal(record.sha256, digest);
    assert.equal(record.byteSize, 6);
    assert.equal(record.createdByJobId, null);
  }
  const stored = await attachments.read(id);
  assert.equal(stored.fileName, input.fileName);
  assert.equal(await stored.blob.text(), '%PDF-A');
  const duplicate = await attachments.add({ ...input, id: undefined });
  assert.deepEqual(Array.from(await attachments.findCandidateIds(digest, 6)).sort(), [id, duplicate.id].sort());
  assert.deepEqual(Array.from(await attachments.findCandidateIds(digest, 7)), []);
  assert.deepEqual(await requestValue(db, 'restoreJobs', 'readonly', store => store.getAllKeys()), []);
  assert.deepEqual(await requestValue(db, 'restoreParts', 'readonly', store => store.getAllKeys()), []);
  const other = new Blob(['%PDF-B'], { type: input.mimeType });
  await assert.rejects(attachments.add({ ...input, blob: other }), { code: 'id-conflict' });
  await assert.rejects(attachments.add({ ...input, byteSize: 999 }), { code: 'invalid-attachment' });
  await assert.rejects(attachments.add({ ...input, sha256: '0'.repeat(64) }), { code: 'digest-mismatch' });
  assert.equal(await (await attachments.read(id)).blob.text(), '%PDF-A');

  const add = IDBObjectStore.prototype.add;
  for (const kind of ['quota-exceeded', 'transaction-failed']) {
    const failedId = attachments.createId();
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name !== 'attachments') return add.apply(this, args);
      if (kind === 'quota-exceeded') throw new DOMException('Injected quota', 'QuotaExceededError');
      const request = add.apply(this, args);
      request.addEventListener('success', () => this.transaction.abort(), { once: true });
      return request;
    };
    try {
      await assert.rejects(attachments.add({ ...input, id: failedId }), { code: kind });
    } finally { IDBObjectStore.prototype.add = add; }
    await assert.rejects(attachments.read(failedId), { code: 'not-found' });
  }

  await requestValue(db, 'attachments', 'readwrite', store => store.put({ ...stored, blob: other }));
  await assert.rejects(attachments.read(id), { code: 'digest-mismatch' });
  await requestValue(db, 'attachments', 'readwrite', store => store.put({ ...stored, byteSize: 7 }));
  await assert.rejects(attachments.read(id), { code: 'invalid-attachment' });

  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function (...args) {
    const request = get.apply(this, args);
    if (this.name === 'attachments') {
      request.addEventListener('success', () => this.transaction.abort(), { once: true });
    }
    return request;
  };
  try {
    await assert.rejects(attachments.read(duplicate.id), { code: 'transaction-failed' });
  } finally { IDBObjectStore.prototype.get = get; }
  assert.equal(await (await attachments.read(duplicate.id)).blob.text(), '%PDF-A');
  db.close();
  page.close();
}

async function checkProtocol2AtomicAttachmentCommit() {
  const env = { factory: new IDBFactory(), local: new Map() };
  const page = await boot(env, true, false, installCrypto);
  const storage = page.MeowPantry.Storage;
  const db = await openApp(storage);
  try {
  assert.equal(storage.canMutate(), true);
  assert.equal(storage.getVerifiedAuthority().status, 'protocol2-ready');
  const attachments = storage.attachments;
  const id = attachments.createId();
  const blob = new Blob(['%PDF-atomic'], { type: mimeType });
  const sha256 = createHash('sha256').update('%PDF-atomic').digest('hex');
  await attachments.stage({
    id,
    fileName: 'atomic.pdf',
    mimeType,
    byteSize: blob.size,
    sha256,
    blob
  });
  await assert.rejects(attachments.read(id), { code: 'not-found' });

  const item = page.MeowPantry.state.items[0];
  const originalReferences = item.attachmentIds;
  item.attachmentIds = [id];
  const markerKey = page.MeowPantry.STORAGE_KEYS.IDB_COMMIT;
  const beforeMarker = await requestValue(db, 'kv', 'readonly', store => store.get(markerKey));

  const add = IDBObjectStore.prototype.add;
  let attachmentTransactionStores;
  IDBObjectStore.prototype.add = function (...args) {
    const request = add.apply(this, args);
    if (this.name === 'attachments' && args[0] && args[0].id === id) {
      attachmentTransactionStores = Array.from(this.transaction.objectStoreNames).sort();
      request.addEventListener('success', () => this.transaction.abort(), { once: true });
    }
    return request;
  };
  try {
    assert.deepEqual(await saveResult(storage), [false, 'failed']);
  } finally { IDBObjectStore.prototype.add = add; }
  assert.deepEqual(attachmentTransactionStores, ['attachments', 'kv', 'photos']);
  assert.equal(await requestValue(db, 'kv', 'readonly', store => store.get(markerKey)), beforeMarker);
  await assert.rejects(attachments.read(id), { code: 'not-found' });

  const retried = await retrySaveResult(storage);
  assert.equal(retried[0], true, 'staged attachment remains available for a safe retry: ' + JSON.stringify(retried));
  const stored = await attachments.read(id);
  assert.equal(await stored.blob.text(), '%PDF-atomic');
  assert.equal(stored.sha256, sha256);

  const restarted = await boot(env, true, false, installCrypto);
  try {
    const savedItem = restarted.MeowPantry.state.items.find(row => row.id === item.id);
    assert.deepEqual(savedItem.attachmentIds, [id]);
    assert.equal(await restarted.MeowPantry.Storage.attachments.read(id).then(row => row.blob.text()), '%PDF-atomic');
    await assert.rejects(attachments.add({
      id,
      fileName: 'atomic.pdf',
      mimeType,
      byteSize: Buffer.byteLength('%PDF-other!'),
      sha256: createHash('sha256').update('%PDF-other!').digest('hex'),
      blob: new Blob(['%PDF-other!'], { type: mimeType })
    }), { code: 'id-conflict' });
  } finally { restarted.close(); }

  if (originalReferences === undefined) delete item.attachmentIds;
  else item.attachmentIds = originalReferences;
  } finally {
    db.close();
    page.close();
  }
}

const mimeType = 'application/pdf';
const pdfBlob = bytes => new Blob([bytes], { type: mimeType });
const storedAttachment = (db, id) => requestValue(db, 'attachments', 'readonly', store => store.get(id));

async function checkBlobIntegrity() {
  const env = { factory: new IDBFactory(), local: new Map() };
  const page = await boot(env, true, false, installCrypto);
  const storage = page.MeowPantry.Storage;
  const db = await openApp(storage);
  const { attachments } = storage;
  const bytes = Buffer.from('%PDF-A');
  const overridden = {
    arrayBuffer: () => pdfBlob('%PDF-B').arrayBuffer(),
    size: 99,
    type: 'image/png',
    slice: () => pdfBlob('%PDF-B')
  };
  const cases = Object.keys(overridden).map(property => [
    property, Object.defineProperty(pdfBlob(bytes), property, { value: overridden[property] }), bytes
  ]);
  const allOverrides = Object.fromEntries(Object.entries(overridden).map(([key, value]) => [key, { value }]));
  const foreign = runInNewContext(
    'new (class ForeignBlob extends Blob {})([bytes], { type: mimeType })', { Blob, bytes, mimeType });
  assert.notEqual(Object.getPrototypeOf(foreign), Blob.prototype);
  const form = new FormData();
  form.append('attachment', pdfBlob(bytes), 'original.pdf');
  const file = form.get('attachment');
  assert.equal(Object.prototype.toString.call(file), '[object File]');
  const maxFixture = Buffer.alloc(30 * 1024 * 1024, 65);
  cases.push(
    ['all overrides', Object.defineProperties(pdfBlob(bytes), allOverrides), bytes],
    ['Blob', pdfBlob(bytes), bytes],
    ['File', file, bytes],
    ['cross-context Blob', foreign, bytes],
    ['one byte', pdfBlob('A'), Buffer.from('A')],
    ['30 MiB fixture', pdfBlob(maxFixture), maxFixture]
  );

  try {
    for (const [label, blob, expected] of cases) {
      const id = attachments.createId();
      const fileName = blob === file ? file.name : 'attachment.pdf';
      const sha256 = createHash('sha256').update(expected).digest('hex');
      const input = { id, fileName, mimeType, blob };
      assert.equal(await attachments.sha256(blob), sha256, label);
      const verified = await attachments.verify({
        ...input, byteSize: expected.length, sha256, createdByJobId: null
      });
      assert.notEqual(verified.blob, blob, label);
      const added = await attachments.add(input);
      assert.notEqual(added.blob, blob, label);
      for (const row of [await storedAttachment(db, id), await attachments.read(id)]) {
        assert.equal(row.sha256, sha256, label);
        assert.equal(row.byteSize, expected.length, label);
        assert.equal(row.blob.size, expected.length, label);
        assert.equal(row.blob.type, mimeType, label);
        assert.equal(row.fileName, fileName, label);
        assert.deepEqual(Buffer.from(await row.blob.arrayBuffer()), expected, label);
      }
    }

    const fake = { ...overridden };
    const fakeWithPrototype = Object.create(Blob.prototype, allOverrides);
    for (const blob of [fake, fakeWithPrototype, pdfBlob('')]) {
      const id = attachments.createId();
      const input = { id, fileName: 'invalid.pdf', mimeType, blob };
      await assert.rejects(attachments.sha256(blob), { code: 'invalid-attachment' });
      await assert.rejects(attachments.verify(input), { code: 'invalid-attachment' });
      await assert.rejects(attachments.add(input), { code: 'invalid-attachment' });
      assert.equal(await storedAttachment(db, id), undefined);
    }

    for (const incorrect of [{ byteSize: 99 }, { mimeType: 'image/png' }]) {
      const id = attachments.createId();
      const blob = Object.defineProperties(pdfBlob(bytes), allOverrides);
      await assert.rejects(attachments.add({ id, fileName: 'invalid.pdf', mimeType, blob, ...incorrect }),
        { code: 'invalid-attachment' });
      assert.equal(await storedAttachment(db, id), undefined);
    }
  } finally { db.close(); page.close(); }
}

async function checkConcurrentConnections() {
  const env = { factory: new IDBFactory(), local: new Map() };
  const pages = [await boot(env, true, false, installCrypto), await boot(env, true, false, installCrypto)];
  const storages = pages.map(page => page.MeowPantry.Storage);
  const [firstDb, secondDb] = await Promise.all(storages.map(openApp));
  const [first, second] = storages.map(storage => storage.attachments);
  assert.notEqual(firstDb, secondDb);
  try {
    for (const secondBytes of ['%PDF-A', '%PDF-B']) {
      const id = first.createId();
      const input = { id, fileName: 'report.pdf', mimeType, blob: pdfBlob('%PDF-A') };
      const results = await Promise.allSettled([first.add(input), second.add({ ...input, blob: pdfBlob(secondBytes) })]);
      const successes = results.filter(result => result.status === 'fulfilled');
      assert.equal(successes.length, secondBytes === '%PDF-A' ? 2 : 1);
      if (successes.length === 1) {
        assert.equal(results.find(result => result.status === 'rejected').reason.code, 'id-conflict');
      }
      const winner = successes[0].value;
      const persisted = await storedAttachment(secondDb, id);
      assert.equal(persisted.sha256, winner.sha256);
      assert.equal(await persisted.blob.text(), await winner.blob.text());
      assert.equal(await (await second.read(id)).blob.text(), await winner.blob.text());
      await assert.rejects(first.add({ ...winner, fileName: 'incompatible.pdf' }), { code: 'id-conflict' });
    }
    assert.equal(await requestValue(secondDb, 'attachments', 'readonly', store => store.count()), 2);
  } finally {
    firstDb.close();
    secondDb.close();
    pages.forEach(page => page.close());
  }
}

async function checkMissingCrypto() {
  const env = { factory: new IDBFactory(), local: new Map() };
  const page = await boot(env, true, false, installCrypto);
  const storage = page.MeowPantry.Storage;
  const db = await openApp(storage);
  const { attachments } = storage;
  const input = { fileName: 'report.pdf', mimeType, blob: pdfBlob('%PDF-A') };
  try {
    const valid = await attachments.add(input);
    Object.defineProperty(page.crypto, 'subtle', { value: undefined });
    const digest = createHash('sha256').update(Buffer.from(await input.blob.arrayBuffer())).digest('hex');
    assert.equal(await attachments.sha256(input.blob), digest);
    assert.equal((await attachments.verify(valid)).sha256, digest);
    assert.equal((await attachments.read(valid.id)).sha256, digest);
    const httpAttachment = await attachments.add(input);
    assert.equal(httpAttachment.sha256, digest);
    assert.equal(await requestValue(db, 'attachments', 'readonly', store => store.count()), 2);
    Object.defineProperty(page.crypto, 'getRandomValues', { value: undefined });
    assert.throws(() => attachments.createId(), { code: 'crypto-unavailable' });
    await assert.rejects(attachments.add(input), { code: 'crypto-unavailable' });
  } finally { db.close(); page.close(); }
}

(async () => {
  const scripts = previousScripts();
  await checkUpgrade(scripts, false);
  await checkUpgrade(scripts, true);
  await checkAbortedUpgrade();
  await checkRepository();
  await checkProtocol2AtomicAttachmentCommit();
  await checkBlobIntegrity();
  await checkConcurrentConnections();
  await checkMissingCrypto();
  console.log('IndexedDB v6 upgrade, previous-version protection, native Blob integrity, immutable attachments and protocol 2 atomic commits pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
