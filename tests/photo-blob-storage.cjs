const assert = require('node:assert/strict');
const { IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, keys, readDb } = require('./photo-protection.cjs');

const red = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1kAAAAASUVORK5CYII=';
const blue = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const saved = storage => new Promise(resolve => storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome })));
const reopen = (env, version) => new Promise((resolve, reject) => {
  const request = env.factory.open('MeowPantryLocalDB', version);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
function update(db, name, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    action(tx.objectStore(name));
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}
function get(db, name, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readonly');
    const request = key === undefined ? tx.objectStore(name).getAllKeys() : tx.objectStore(name).get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
const row = (id, data) => ({ id, category: 'can', name: id, unit: '杯', quantity: 2, ...data });
const settings = { schemaVersion: 4, lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
const snapshot = items => ({ items, settings, logs: [], stockHistory: [], savedAt: '2026-01-01', savedAtMs: 1000 });
const snapshotSave = storage => new Promise(resolve => storage.savePreRestoreSnapshot(resolve));
const undo = storage => new Promise(resolve => storage.restorePreRestoreSnapshot(resolve));
const apply = (storage, data, merge = false) => new Promise(resolve =>
  storage.applyBackupData(storage.validateAndParseBackup(JSON.stringify(data)), merge, (ok, error) => resolve({ ok, error })));
async function waitFor(check, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(check(), `Timed out waiting for ${label}`);
}

async function run() {
  const active = row('active', { images: [red, blue], imageData: blue });
  // This suite exercises successful migration. The former conflicting
  // imageData/image pair is covered by the legacy content protection suite.
  const archive = row('empty_active', { sourceBatchId: 'active', quantity: 0, imageData: blue, image: blue });
  const cleared = row('cleared', { images: [], image: red });
  const env = await setup([active, archive, cleared], 2, settings);
  env.local.set(keys.local, JSON.stringify({ ...snapshot([active, archive, cleared]), settings }));
  env.local.delete(keys.snapshot);
  await update(env.db, 'kv', store => store.put(JSON.stringify(snapshot([row('snapshot', { image: red })])), keys.snapshot));
  const beforeMigration = await readDb(env.db);

  const blocked = await boot(env, true);
  assert.equal(blocked.MeowPantry.Storage.isPhotoReadOnly(), true);
  assert.match(blocked.document.getElementById('storageWriteWarning').textContent, /关闭其他旧页面/);
  assert.deepEqual(await readDb(env.db), beforeMigration);
  env.db.close();
  env.db = await reopen(env, 6);
  assert.deepEqual(await readDb(env.db), beforeMigration, 'a late open cannot initialize a blocked page');
  assert.deepEqual(await get(env.db, 'photos'), []);
  blocked.close();

  const add = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function (...args) {
    const request = add.apply(this, args);
    if (this.name === 'photos') request.addEventListener('success', () => this.transaction.abort(), { once: true });
    return request;
  };
  try {
    const aborted = await boot(env, true);
    assert.equal(aborted.MeowPantry.Storage.isPhotoReadOnly(), true);
    assert.deepEqual(await readDb(env.db), beforeMigration);
    assert.deepEqual(await get(env.db, 'photos'), []);
    aborted.close();
  } finally { IDBObjectStore.prototype.add = add; }

  env.failReferenceLocal = true;
  const page = await boot(env, true);
  const { Storage: storage, state } = page.MeowPantry;
  await new Promise(resolve => storage.loadFromStorage(resolve, { retry: true }));
  await waitFor(() => storage.getVerifiedAuthority()?.status === 'protocol2-ready',
    'photo migration page protocol 2 authority');
  assert.equal(storage.isPhotoReadOnly(), false);
  assert.equal(storage.getSaveState().outcome, 'idb-full');
  const migrationRows = JSON.parse((await readDb(env.db))[0]);
  const [first, second] = migrationRows[0].photoIds;
  assert.deepEqual(migrationRows[1].photoIds, [second]);
  assert.deepEqual(migrationRows[2].photoIds, []);
  assert.deepEqual(JSON.parse(await get(env.db, 'kv', keys.snapshot)).items[0].photoIds, [first]);
  assert.equal((await get(env.db, 'photos')).length, 2);
  for (const [id, src] of [[first, red], [second, blue]]) {
    const blob = await storage.readPhoto(id);
    assert.deepEqual(Buffer.from(await blob.arrayBuffer()), Buffer.from(src.split(',')[1], 'base64'));
  }

  const stale = await boot(env, true);
  assert.equal(stale.MeowPantry.Storage.isPhotoReadOnly(), false, 'legacy mirror after quota failure is recognized');
  assert.deepEqual(await get(env.db, 'photos'), [first, second].sort());
  env.failReferenceLocal = false;
  const photoCalls = [];
  const originals = new Map();
  for (const method of ['get', 'getKey', 'add', 'put']) {
    originals.set(method, IDBObjectStore.prototype[method]);
    IDBObjectStore.prototype[method] = function (...args) {
      if (this.name === 'photos') photoCalls.push(method);
      return originals.get(method).apply(this, args);
    };
  }
  const priorAtob = page.atob;
  page.atob = () => { throw new Error('ordinary saves must not convert existing photos'); };
  try {
    state.items[0].quantity--;
    state.logs.push({ id: 'feeding', category: 'can', date: '2026-12-03' });
    const ordinarySave = await saved(storage);
    assert.deepEqual(ordinarySave, { ok: true, outcome: 'idb-with-reference' });
    state.settings.profileName = '猫';
    assert.equal((await saved(storage)).ok, true);
    assert.deepEqual(photoCalls, []);
  } finally {
    page.atob = priorAtob;
    for (const [method, fn] of originals) IDBObjectStore.prototype[method] = fn;
  }
  assert.equal((await saved(stale.MeowPantry.Storage)).ok, false, 'stale page cannot overwrite the newer commit');
  stale.close();

  let live = state.items.find(item => item.id === 'active');
  live.photoIds = [second, first];
  assert.equal((await saved(storage)).ok, true);
  assert.equal(await snapshotSave(storage), true);
  const compactSnapshot = JSON.parse(env.local.get(keys.snapshot));
  assert.equal(compactSnapshot.referenceOnly, true);
  assert.equal(compactSnapshot.items.every(item => !Object.hasOwn(item, 'photoIds')), true);
  live.photoIds = [first];
  assert.equal((await saved(storage)).ok, true);
  assert.deepEqual(Array.from(state.items.find(item => item.id === archive.id).photoIds), [second]);
  live.images = [red];
  delete live.photoIds;
  assert.equal((await saved(storage)).ok, true);
  assert.notEqual(live.photoIds[0], first, 'a replacement receives a new ID even for identical bytes');
  assert.deepEqual(Array.from(state.items.find(item => item.id === archive.id).photoIds), [second]);
  assert.equal(await undo(storage), true);
  live = state.items.find(item => item.id === 'active');
  assert.deepEqual(Array.from(live.photoIds), [second, first]);
  assert.deepEqual(Array.from(state.items.find(item => item.id === archive.id).photoIds), [second]);

  const complete = await storage.buildBackupObject();
  assert.equal(complete.version, 4);
  assert.equal(complete.schemaVersion, 4);
  assert.equal(complete.settings.schemaVersion, 4);
  assert.deepEqual(Array.from(complete.items.find(item => item.id === 'active').images), [blue, red]);
  assert.doesNotMatch(JSON.stringify(complete), /photoIds|savedAtMs/);

  const blank = await setup(null, 6);
  blank.local.clear();
  await update(blank.db, 'kv', store => store.clear());
  const blankPage = await boot(blank, true);
  const blankStorage = blankPage.MeowPantry.Storage;
  assert.equal((await apply(blankStorage, complete)).ok, true);
  const restored = await blankStorage.buildBackupObject();
  assert.equal(JSON.stringify(restored.items.map(item => item.images)), JSON.stringify(complete.items.map(item => item.images)));
  const legacy = [{ ...row('legacy'), imageData: red }];
  assert.equal((await apply(blankStorage, legacy, true)).ok, true);
  assert.deepEqual(Array.from((await blankStorage.buildBackupObject()).items.find(item => item.id === 'legacy').images), [red]);
  blankPage.HTMLImageElement.prototype.decode = async function () { throw new Error('invalid pixels'); };
  const untouched = await readDb(blank.db);
  assert.equal((await apply(blankStorage, [row('bad', { image: blue })])).ok, false);
  assert.deepEqual(await readDb(blank.db), untouched);
  await assert.rejects(blankStorage.buildBackupObject(), /invalid pixels/);
  blankPage.close();
  blank.db.close();

  const img = page.document.createElement('img');
  const fallback = page.MeowPantry.getDefaultCoverSrc(active);
  const originalRead = storage.readPhoto;
  const revoked = [];
  const reads = [];
  const viewTurn = () => new Promise(resolve => setImmediate(resolve));
  let finishOldImage;
  storage.readPhoto = id => {
    reads.push(id);
    return id === first
      ? new Promise(resolve => { finishOldImage = resolve; })
      : Promise.resolve({ url: 'blob:new-photo' });
  };
  page.URL.createObjectURL = value => value.url;
  page.URL.revokeObjectURL = url => revoked.push(url);
  // 同一个 <img> 换成另一张照片。
  const show = id => {
    const next = page.document.createElement('div');
    next.innerHTML = '<img ' + page.MeowPantry.Utils.photoAttributes(page.MeowPantry.PHOTO_REF_PREFIX + id, active) + '>';
    for (const { name, value } of next.firstElementChild.attributes) img.setAttribute(name, value);
  };
  show(first);
  assert.notEqual(img.getAttribute('src'), fallback, 'a photo that is still loading is not shown as the default cover');
  page.document.body.append(img);
  await viewTurn();
  show(second);
  await viewTurn();
  assert.equal(img.getAttribute('src'), 'blob:new-photo');
  finishOldImage({ url: 'blob:old-photo' });
  await viewTurn();
  assert.equal(img.getAttribute('src'), 'blob:new-photo', 'a late read cannot change a view that switched photos');
  img.remove();
  await viewTurn();
  // Redrawing a list replaces its images: photos already read are reused at once, without another read.
  const readsBefore = reads.length;
  const redraw = page.document.createElement('div');
  redraw.innerHTML = [first, second].map(id =>
    '<img ' + page.MeowPantry.Utils.photoAttributes(page.MeowPantry.PHOTO_REF_PREFIX + id, active) + '>').join('');
  const sources = () => Array.from(redraw.children, image => image.getAttribute('src'));
  assert.deepEqual(sources(), ['blob:old-photo', 'blob:new-photo']);
  page.document.body.append(redraw);
  await viewTurn();
  assert.deepEqual(sources(), ['blob:old-photo', 'blob:new-photo']);
  assert.equal(reads.length, readsBefore);
  assert.deepEqual(revoked, []);
  redraw.remove();
  await viewTurn();
  // The cache is bounded: the least recently used photos off the page are released, photos on the page are kept.
  show(first);
  page.document.body.append(img);
  const many = page.document.createElement('div');
  storage.readPhoto = id => Promise.resolve({ url: 'blob:' + id });
  many.innerHTML = Array.from({ length: 80 }, (_, index) =>
    '<img ' + page.MeowPantry.Utils.photoAttributes(page.MeowPantry.PHOTO_REF_PREFIX + 'bulk-' + index + ':1', active) + '>').join('');
  page.document.body.append(many);
  await viewTurn();
  assert.deepEqual(revoked, ['blob:new-photo']);
  assert.equal(img.getAttribute('src'), 'blob:old-photo');
  many.remove();
  // A read that fails for now keeps the loading background and is tried again; it is not shown as the default cover.
  const pageTimeout = page.setTimeout;
  const retries = [];
  page.setTimeout = (run, delay) => { retries.push({ run, delay }); return 0; };
  storage.readPhoto = () => Promise.reject(new Error('unreadable'));
  show('slow-photo:1');
  await viewTurn();
  assert.notEqual(img.getAttribute('src'), fallback);
  assert.deepEqual(retries.map(retry => retry.delay), [1000]);
  storage.readPhoto = () => Promise.resolve({ url: 'blob:slow-photo' });
  retries.pop().run();
  await viewTurn();
  assert.equal(img.getAttribute('src'), 'blob:slow-photo');
  page.setTimeout = pageTimeout;
  // Only a photo that is really damaged falls back to the default cover at once.
  storage.readPhoto = () => Promise.reject(Object.assign(new Error('missing'), { code: 'photo-damaged' }));
  show('missing-photo:1');
  await viewTurn();
  assert.equal(img.getAttribute('src'), fallback);
  img.remove();
  await viewTurn();
  page.dispatchEvent(new page.Event('pagehide'));
  assert.equal(new Set(revoked).size, 83, 'leaving the page releases every cached photo');
  storage.readPhoto = originalRead;
  delete page.URL.createObjectURL;
  delete page.URL.revokeObjectURL;

  const beforeWrite = await readDb(env.db);
  const beforeKeys = await get(env.db, 'photos');
  live.images = ['data:image/png;base64,QUJDREVGR0g='];
  delete live.photoIds;
  IDBObjectStore.prototype.add = function (...args) {
    if (this.name === 'photos') throw new Error('injected Blob write failure');
    return add.apply(this, args);
  };
  try {
    assert.equal((await saved(storage)).ok, false);
    assert.deepEqual(await readDb(env.db), beforeWrite);
    assert.deepEqual(await get(env.db, 'photos'), beforeKeys);
  } finally { IDBObjectStore.prototype.add = add; }

  const preservedBlob = await get(env.db, 'photos', first);
  await update(env.db, 'photos', store => store.delete(first));
  assert.deepEqual(await new Promise(resolve => storage.rereadAfterConfirmation(resolve)), false);
  const missing = await boot(env, true);
  assert.equal(missing.MeowPantry.Storage.isPhotoReadOnly(), true);
  assert.equal(missing.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
  assert.match(missing.document.getElementById('storageWriteWarning').textContent, /无法确认协议 2 权威数据/);
  await update(env.db, 'photos', store => store.add(preservedBlob, first));
  assert.equal(await new Promise(resolve => storage.rereadAfterConfirmation(resolve)), true);
  missing.close();

  // A stored photo that no longer decodes: data shows at once, then the background check pauses writes.
  const undecodable = await boot(env, true, false, window => {
    // jsdom pages are hidden by default, and the background check waits for a visible page.
    Object.defineProperty(window.document, 'hidden', { configurable: true, value: false });
    window.HTMLImageElement.prototype.decode = async function () { throw new Error('damaged stored pixels'); };
  });
  const undecodableStorage = undecodable.MeowPantry.Storage;
  assert.equal(undecodable.MeowPantry.state.storageHealth.authorityReadStatus, 'protocol2-ready');
  assert.ok(undecodable.MeowPantry.state.items.length > 0, 'items are available before photos are decoded');
  await waitFor(() => !undecodableStorage.canMutate(), 'read-only protection after the background photo check');
  assert.equal(undecodableStorage.isPhotoReadOnly(), true);
  assert.equal(undecodable.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
  assert.match(undecodable.document.getElementById('storageWriteWarning').textContent, /照片或就医附件已损坏/);
  assert.ok(undecodable.MeowPantry.state.items.length > 0, 'protection keeps the loaded data visible');
  undecodable.close();

  // 读取失败不等于坏了：恢复得快就什么都不提示；约 30 秒后仍读不出来才暂停保存，读得出来后可以继续。
  for (const recovers of [true, false]) {
    let failing = true, reads = 0;
    const unread = await boot(env, true, false, window => {
      Object.defineProperty(window.document, 'hidden', { configurable: true, value: false });
      const { setTimeout } = window; // 重试间隔缩到 1/100，测试不用真的等 30 秒；开始前的 1.5 秒不变
      window.setTimeout = (run, delay, ...args) => setTimeout(run, delay >= 1000 && delay !== 1500 ? delay / 100 : delay, ...args);
    }), store = unread.MeowPantry.Storage, read = store.readPhoto;
    const notice = unread.document.getElementById('photoReadNotice');
    store.readPhoto = id => {
      reads++;
      if (recovers && reads > 3) failing = false;
      return failing ? Promise.reject(new Error('照片读取失败。')) : read(id);
    };
    if (recovers) {
      await waitFor(() => !failing, 'retries until the photo can be read');
      await new Promise(resolve => setTimeout(resolve, 200));
      assert.equal(store.canMutate(), true);
      assert.ok(notice.classList.contains('hidden-view'));
    } else {
      assert.equal(store.canMutate(), true, 'saving still works while reads are retried');
      await waitFor(() => store.isPhotoPaused(), 'saving pauses when a photo stays unreadable');
      assert.equal(store.canMutate(), false);
      assert.equal(unread.MeowPantry.state.storageHealth.authorityReadStatus, 'content-unreadable');
      assert.ok(!notice.classList.contains('hidden-view'));
      assert.match(notice.textContent, /有照片暂时读不出来，已暂停保存「.+」的照片.*已有数据都还在/);
      assert.equal(store.getPreviewSources(), null, 'the loaded data was verified and is shown as usual');
      const button = unread.document.getElementById('retryPhotoReadBtn');
      button.click();
      assert.equal(button.disabled, true);
      await waitFor(() => !button.disabled, 'a failed recheck');
      assert.equal(store.isPhotoPaused(), true);
      failing = false;
      button.click();
      await waitFor(() => store.canMutate(), 'saving resumes once the photo can be read');
      assert.ok(notice.classList.contains('hidden-view'));
      assert.equal(unread.MeowPantry.state.storageHealth.authorityReadStatus, 'protocol2-ready');
      assert.equal((await saved(store)).ok, true);
    }
    assert.doesNotMatch(unread.document.getElementById('storageWriteWarning').textContent, /损坏/);
    unread.close();
  }
  page.close();
  env.db.close();
  await assert.rejects(reopen(env, 2), { name: 'VersionError' });

  const localOnly = await setup([cleared], 6, settings);
  localOnly.local.delete(keys.local);
  localOnly.local.set(keys.snapshot, JSON.stringify(snapshot([row('local-photo', { imageData: red })])));
  await update(localOnly.db, 'kv', store => store.delete(keys.snapshot));
  const localPage = await boot(localOnly, true);
  const localStorage = localPage.MeowPantry.Storage;
  assert.equal(JSON.parse(localOnly.local.get(keys.snapshot)).referenceOnly, true);
  assert.equal(await undo(localStorage), true);
  assert.deepEqual(Array.from((await localStorage.buildBackupObject()).items[0].images), [red]);
  localPage.close();
  localOnly.db.close();
  const damagedSnapshot = await setup([cleared], 6, settings);
  damagedSnapshot.local.clear();
  const rawDamagedSnapshot = JSON.stringify(snapshot([row('damaged-snapshot', { image: blue })]));
  damagedSnapshot.local.set(keys.snapshot, rawDamagedSnapshot);
  await update(damagedSnapshot.db, 'kv', store => store.delete(keys.snapshot));
  const isolated = await boot(damagedSnapshot, true, false, window => {
    window.HTMLImageElement.prototype.decode = async function () { throw new Error('invalid legacy pixels'); };
  });
  const isolatedStorage = isolated.MeowPantry.Storage;
  assert.equal(isolatedStorage.isPhotoReadOnly(), false);
  assert.match(isolated.document.getElementById('storageWriteWarning').textContent, /快照不可读取或已损坏/);
  assert.equal(await undo(isolatedStorage), false);
  assert.equal(damagedSnapshot.local.get(keys.snapshot), rawDamagedSnapshot);
  assert.equal((await saved(isolatedStorage)).ok, true);
  isolated.close();
  damagedSnapshot.db.close();

  const racing = await setup([active], 6, settings);
  racing.local.clear();
  const raced = await boot(racing, true, false, window => {
    let firstLock = true;
    Object.defineProperty(window.navigator, 'locks', { configurable: true, value: {
      async request(_name, _options, run) {
        if (firstLock) {
          firstLock = false;
          await update(racing.db, 'kv', store => {
            store.put(JSON.stringify([{ ...active, quantity: 9 }]), keys.items);
            store.put(JSON.stringify({ ...settings, lastSavedAt: 1001 }), keys.settings);
          });
        }
        return run({ mode: 'exclusive' });
      }
    }});
  });
  assert.equal(raced.MeowPantry.Storage.isPhotoReadOnly(), true);
  assert.deepEqual(await get(racing.db, 'photos'), [], 'migration cannot commit data prepared against a stale source');
  assert.equal(JSON.parse((await readDb(racing.db))[0])[0].quantity, 9);
  raced.close();
  const retried = await boot(racing, true);
  assert.equal(retried.MeowPantry.state.items[0].quantity, 9);
  assert.equal(retried.MeowPantry.Storage.isPhotoReadOnly(), false);
  retried.close();
  racing.db.close();

  console.log('Photo Blob migration, atomic writes, snapshots, mirrors, portable backups and key checks pass');
}

run().catch(error => { console.error(error); process.exit(1); });
