const assert = require('node:assert/strict');
const { setup, boot, readDb, keys, itemPhotos } = require('./photo-protection.cjs');

const originalPhoto = 'data:image/jpeg;base64,QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJC';
const json = JSON.stringify;
const parse = JSON.parse;
const saved = (storage, options) => new Promise(resolve =>
  storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome }), options));
const retry = storage => new Promise(resolve =>
  storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })));
async function waitForCondition(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(check(), message);
}

function clickAndWaitForReread(f) {
  const storage = f.storage;
  const original = storage.rereadAfterConfirmation;
  return new Promise((resolve, reject) => {
    let timer;
    const restore = () => { storage.rereadAfterConfirmation = original; };
    storage.rereadAfterConfirmation = function (done) {
      return original.call(this, function (...args) {
        clearTimeout(timer);
        restore();
        try {
          if (typeof done === 'function') done.apply(this, args);
          resolve(args);
        } catch (error) { reject(error); }
      });
    };
    timer = setTimeout(() => {
      restore();
      reject(new Error('Timed out waiting for the confirmed reread callback'));
    }, 10000);
    f.el('rereadStorageBtn').click();
  });
}
const readCommit = db => new Promise((resolve, reject) => {
  const tx = db.transaction('kv', 'readonly');
  const request = tx.objectStore('kv').get(keys.commit);
  tx.oncomplete = () => resolve(request.result);
  tx.onabort = () => reject(tx.error);
});

async function fixture() {
  const env = await setup();
  env.local.delete(keys.local);
  const w = await boot(env, true);
  const { Storage: storage, state, UI: ui, Utils: utils, Domain: domain } = w.MeowPantry;
  const el = id => w.document.getElementById(id);
  const baseline = { db: await readDb(env.db), local: [...env.local] };
  const localCalls = [];
  const idbCalls = [];
  let localMode = 'ok';
  let idbMode = 'ok';
  const setItem = w.localStorage.setItem;
  w.localStorage.setItem = (key, raw) => {
    const slim = key === keys.local && parse(raw).settings.lsSlimMode;
    localCalls.push({ key, slim });
    if (key === keys.local) {
      if (localMode === 'denied' || localMode === 'error-full' && !slim) {
        throw new w.DOMException('Test write error', 'SecurityError');
      }
      if (localMode === 'quota-both' || localMode === 'quota-full' && !slim) {
        throw new w.DOMException('Test capacity error', 'QuotaExceededError');
      }
      if (localMode === 'other') throw new Error('injected non-storage exception');
    }
    setItem(key, raw);
  };
  const originalOpen = storage.openIDB.bind(storage);
  const wrappedConnections = new WeakSet();
  function wrapConnection(connection) {
    if (wrappedConnections.has(connection)) return connection;
    wrappedConnections.add(connection);
    const transaction = connection.transaction.bind(connection);
    connection.transaction = function (storeName, mode) {
      if (mode === 'readwrite' && idbMode === 'throw') throw new Error('Test transaction creation failure');
      const tx = transaction(storeName, mode);
      if (mode !== 'readwrite') return tx;
      const fault = idbMode;
      const objectStore = tx.objectStore.bind(tx);
      tx.objectStore = name => {
        const store = objectStore(name);
        const get = store.get.bind(store);
        store.get = key => {
          const request = get(key);
          if (fault === 'read-abort' && key === keys.items) request.addEventListener('success', () => tx.abort());
          return request;
        };
        const put = store.put.bind(store);
        store.put = (raw, key) => {
          idbCalls.push(key);
          if (fault === 'put-throw' && key === keys.logs) throw new Error('Test synchronous write failure');
          const request = put(raw, key);
          if (fault === 'abort' && key === keys.logs) request.addEventListener('success', () => tx.abort());
          if (fault === 'request-error' && key === keys.settings) store.add(raw, keys.items);
          return request;
        };
        return store;
      };
      return tx;
    };
    return connection;
  }
  function open(callback) {
    if (idbMode === 'open-fail') { callback(null); return; }
    originalOpen(connection => callback(connection && wrapConnection(connection)));
  }
  storage.openIDB = open;
  const activeConnection = await new Promise(resolve => originalOpen(resolve));
  const cachedTransaction = activeConnection.transaction.bind(activeConnection);
  activeConnection.transaction = function (storeNames, mode) {
    if (mode === 'readwrite' && ['throw', 'open-fail'].includes(idbMode)) {
      throw new Error('Test cached IndexedDB transaction failure');
    }
    const tx = cachedTransaction(storeNames, mode);
    if (mode !== 'readwrite') return tx;
    const objectStore = tx.objectStore.bind(tx);
    tx.objectStore = name => {
      const store = objectStore(name);
      if (name !== 'kv') return store;
      const get = store.get.bind(store);
      store.get = key => {
        const request = get(key);
        if (idbMode === 'read-abort' && key === keys.commit) {
          request.addEventListener('success', () => tx.abort(), { once: true });
        }
        return request;
      };
      const add = store.add.bind(store);
      store.add = (raw, key) => {
        const request = add(raw, key);
        idbCalls.push(key);
        if (idbMode === 'abort' && typeof key === 'string' && key.startsWith('mp2/root/')) {
          request.addEventListener('success', () => tx.abort(), { once: true });
        }
        if (idbMode === 'request-error' && typeof key === 'string' && key.startsWith('mp2/root/')) {
          add(raw, key);
        }
        return request;
      };
      const put = store.put.bind(store);
      store.put = (raw, key) => {
        idbCalls.push(key);
        if (idbMode === 'put-throw' && key === keys.commit) {
          throw new Error('Test protocol 2 commit marker failure');
        }
        return put(raw, key);
      };
      return store;
    };
    return tx;
  };

  function edit(name) {
    state.items[0].name = name;
    delete state.items[0].photoIds;
    state.items[0].images = [originalPhoto];
    state.items[0].unit_net_weight_g = 40;
    state.logs = [
      domain.sanitizeLog({ id: 'food', category: 'can', date: utils.getTodayStr(), amount: '25克' }),
      domain.sanitizeLog({ id: 'care', category: 'med', date: utils.getTodayStr(), careType: 'nursing', careProjects: ['梳毛'] })
    ];
    state.stockHistory = [domain.sanitizeStockHistoryEntry({ id: 'history', action: 'adjust', note: name })];
  }

  return { env, dbConnection: activeConnection, w, storage, state, ui, el, baseline, localCalls, idbCalls, edit, open,
    idb(mode) { idbMode = mode; }, local(mode) { localMode = mode; },
    close() { w.close(); env.db.close(); } };
}

async function matrix() {
  let cases = 0;
  for (const idb of ['ok', 'throw', 'abort', 'request-error', 'read-abort', 'open-fail']) {
    for (const local of ['ok', 'quota-full', 'quota-both', 'denied', 'error-full']) {
      const f = await fixture();
      try {
        f.idb(idb);
        f.local(local);
        f.edit('矩阵测试');
        const idbFull = idb === 'ok';
        const slim = idbFull && !['quota-both', 'denied'].includes(local);
        const outcome = idbFull ? (slim ? 'idb-with-reference' : 'idb-full') : 'failed';
        assert.deepEqual(await saved(f.storage), { ok: idbFull, outcome }, idb + '/' + local);
        const status = f.storage.getSaveState();
        assert.equal(status.outcome, outcome);
        assert.equal(status.protected, !idbFull);
        assert.equal(status.fullRevision === status.memoryRevision, idbFull);
        assert.equal(status.slimRevision === status.memoryRevision, slim, idb + '/' + local);
        assert.deepEqual(f.localCalls.map(call => call.slim), !idbFull ? [] :
          [true]);
        const db = await readDb(f.env.db);
        if (!idbFull) assert.deepEqual(db, f.baseline.db);
        else {
          assert.deepEqual(db, f.baseline.db, 'protocol 2 leaves the legacy fixed-key projection untouched');
          const authority = f.storage.getVerifiedAuthority();
          assert.equal(authority.status, 'protocol2-ready');
          assert.equal(authority.operationalSettings.lastSavedAt, status.memoryRevision);
          assert.equal(authority.data.items[0].photoIds.length, 1);
          assert.deepEqual(authority.data.logs.map(row => row.id), ['food', 'care']);
          assert.equal(authority.data.stockHistory[0].note, '矩阵测试');
        }
        if (slim) {
          const disk = parse(f.env.local.get(keys.local));
          assert.equal(disk.settings.lsSlimMode, slim);
          assert.equal(disk.settings.lastSavedAt, status.memoryRevision);
          assert.equal(typeof disk.commitId, 'string');
          assert.equal(disk.items[0].name, '矩阵测试');
          assert.equal(disk.items[0].photoIds, undefined,
            'the compact reference mirror does not act as the photo authority');
          assert.deepEqual(disk.logs.map(row => row.id), ['food', 'care']);
          assert.equal(disk.stockHistory[0].note, '矩阵测试');
        } else assert.deepEqual([...f.env.local], f.baseline.local);
        assert.equal((await itemPhotos(f.w, f.state.items[0]))[0], originalPhoto);
        const mirrorFailed = idbFull && ['quota-both', 'denied'].includes(local);
        // 只是备用副本放不下：主数据存好了，不提示
        assert.equal(f.el('sessionSaveProtection').classList.contains('hidden-view'), idbFull && local !== 'denied');
        if (mirrorFailed) {
          const beforeDiagnosticDb = await readDb(f.env.db);
          const beforeDiagnosticLocal = [...f.env.local];
          const beforeDiagnosticWrites = f.localCalls.length;
          const diagnostic = await f.storage.getStorageDiagnostics();
          assert.equal(diagnostic.mirrorWrite.status, 'failed');
          assert.equal(diagnostic.mirrorWrite.reason,
            local === 'quota-both' ? 'quota-exceeded' : 'security-error');
          assert.ok(['valid', 'absent'].includes(diagnostic.mirror.status));
          assert.equal(diagnostic.mirror.status === 'valid'
            ? Number.isSafeInteger(diagnostic.mirror.bytes) : diagnostic.mirror.bytes === null, true);
          assert.equal(Number.isSafeInteger(diagnostic.localStorage.bytes), true);
          assert.equal(diagnostic.revisions.memory, status.memoryRevision);
          assert.equal(diagnostic.revisions.mirror, diagnostic.mirror.revision);
          assert.deepEqual(await readDb(f.env.db), beforeDiagnosticDb,
            'diagnostics do not mutate IndexedDB');
          assert.deepEqual([...f.env.local], beforeDiagnosticLocal,
            'diagnostics do not mutate localStorage');
          assert.equal(f.localCalls.length, beforeDiagnosticWrites,
            'diagnostics do not issue localStorage writes');
          if (local === 'denied') {
            f.el('inspectStorageSourcesBtn').click();
            await waitForCondition(() =>
              f.el('storageDiagnosticSummary').textContent.includes('SecurityError'),
            'the existing source inspector displays the sanitized mirror diagnosis');
            assert.equal(f.el('storageDiagnosticSummary').textContent.includes(originalPhoto), false,
              'diagnostic UI never exposes image contents');
          }
        }
        assert.ok(!['local-full', 'slim-only'].includes(outcome),
          'localStorage-only outcomes are never reported as a successful main-data commit');
        if (outcome === 'failed') assert.match(f.el('sessionSaveProtectionText').textContent, /本次保存失败/);
        cases++;
      } finally { f.close(); }
    }
  }
  console.log(`Session save fault matrix passed (${cases} combinations)`);
}

async function safetyActions() {
  const f = await fixture();
  try {
    f.edit('待保全');
    f.ui.openEditModal(f.state.items[0].id);
    const upload = f.el('fieldPhotoInput');
    Object.defineProperty(upload, 'files', { value: [new f.w.File(['test'], 'test.jpg')] });
    let completePhoto;
    f.w.MeowPantry.Utils.compressImageFile = (_file, done) => { completePhoto = done; };
    upload.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(typeof completePhoto, 'function');
    let confirmed = 0;
    f.ui.openConfirm('测试操作', '', '确认', () => { confirmed++; }, { onAlternative: () => { confirmed++; } });
    f.idb('abort');
    f.local('quota-full');
    assert.equal((await saved(f.storage)).outcome, 'failed');
    const status = f.storage.getSaveState();
    const before = json([f.state.items, f.state.logs, f.state.stockHistory, f.state.settings]);
    const local = [...f.env.local];
    const db = await readDb(f.env.db);
    const calls = [f.localCalls.length, f.idbCalls.length];
    const draft = json(f.state.formImages);
    completePhoto({ dataUrl: originalPhoto, kb: 1 });
    assert.equal(json(f.state.formImages), draft);
    assert.equal(f.state.photoUploadPending, false);
    f.ui.consumePendingConfirm();
    f.ui.chooseConfirmAlternative();
    assert.equal(confirmed, 0);
    for (const id of ['itemForm', 'feedForm']) {
      f.el(id).dispatchEvent(new f.w.Event('submit', { bubbles: true, cancelable: true }));
    }
    for (const id of ['openAddModalBtn', 'openQuickFeedBtn', 'clearAllDataBtn', 'clearSamplesBtn',
      'openBackupRestoreBtn', 'undoOverwriteBtn', 'confirmFlavorOpenBtn']) f.el(id).click();
    f.w.document.querySelector('[data-warn-days]').click();
    f.w.document.querySelector('[data-def-currency]').click();
    f.el('pageSizeSelect').dispatchEvent(new f.w.Event('change', { bubbles: true }));
    f.w.document.querySelector('[data-daily-feed]').dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(await new Promise(resolve => f.storage.saveToStorage(true, resolve)), false);
    assert.equal(await new Promise(resolve => f.storage.savePreRestoreSnapshot(resolve)), false);
    assert.equal(await new Promise(resolve => f.storage.restorePreRestoreSnapshot(resolve)), false);
    const validated = f.storage.validateAndParseBackup(json(await f.storage.buildBackupObject()));
    for (const merge of [true, false]) {
      assert.equal(await new Promise(resolve => f.storage.applyBackupData(validated, merge, resolve)), false);
    }
    await new Promise(resolve => f.storage.loadFromStorage(resolve, { retry: true }));
    f.w.confirm = message => {
      assert.match(message, /丢弃.*导出当前完整数据/);
      return false;
    };
    f.el('rereadStorageBtn').click();
    assert.equal(json([f.state.items, f.state.logs, f.state.stockHistory, f.state.settings]), before);

    f.idb('open-fail');
    assert.equal((await retry(f.storage)).outcome, 'failed');
    assert.equal(f.storage.canMutate(), false);
    assert.equal(f.storage.isSessionProtected(), true);
    let downloaded;
    f.storage.triggerFileDownload = (_name, contents) => { downloaded = parse(contents); return true; };
    assert.equal(await f.storage.exportPreservedMemory(), true);
    assert.equal(downloaded.items[0].images[0], originalPhoto);
    assert.equal(downloaded.logs.length, 2);
    assert.equal(downloaded.stockHistory[0].id, 'history');
    const { lastJsonExportAt, lsSlimMode, ...exportSettings } = f.state.settings;
    assert.equal(json(downloaded.settings), json({ ...exportSettings, schemaVersion: 4 }));
    assert.equal(json([f.state.items, f.state.logs, f.state.stockHistory, f.state.settings]), before);
    assert.equal(f.storage.isSessionProtected(), true);
    assert.equal(f.storage.getSaveState().memoryRevision, status.memoryRevision);
    assert.deepEqual([f.localCalls.length, f.idbCalls.length], calls);
    assert.deepEqual([...f.env.local], local);
    assert.deepEqual(await readDb(f.env.db), db);

    for (let restart = 0; restart < 2; restart++) {
      const reloaded = await boot(f.env, true);
      assert.equal(reloaded.MeowPantry.Storage.isSessionProtected(), false);
      assert.equal(json(reloaded.MeowPantry.state.items[0].photoIds), json(parse(db[0])[0].photoIds));
      const diskState = reloaded.MeowPantry.Storage.getSaveState();
      const authority = reloaded.MeowPantry.Storage.getVerifiedAuthority();
      assert.equal(authority.status, 'protocol2-ready');
      assert.equal(diskState.fullRevision, authority.operationalSettings.lastSavedAt);
      const mirror = parse(f.env.local.get(keys.local) || 'null');
      const currentMirror = mirror && mirror.commitId === authority.commitId && mirror.settings &&
        mirror.settings.schemaVersion === 6 && mirror.settings.lsSlimMode === true;
      assert.equal(diskState.slimRevision,
        currentMirror ? authority.operationalSettings.lastSavedAt : 0);
      assert.equal(await reloaded.MeowPantry.Storage.exportPreservedMemory(), false);
      reloaded.close();
    }
    f.w.confirm = () => true;
    const unreadableReread = await clickAndWaitForReread(f);
    assert.equal(unreadableReread[0], false);
    assert.equal(f.storage.isSessionProtected(), true, 'an unreadable reread keeps the full memory');
    assert.equal((await itemPhotos(f.w, f.state.items[0]))[0], originalPhoto);
    f.idb('abort');
    assert.equal((await retry(f.storage)).outcome, 'blocked',
      'a failed reread cannot restore write permission from stale in-memory data');
    assert.deepEqual([...f.env.local], local);
    assert.deepEqual(await readDb(f.env.db), db);
    f.idb('ok');
    const successfulReread = await clickAndWaitForReread(f);
    assert.equal(successfulReread[0], true, JSON.stringify({
      result: successfulReread,
      protected: f.storage.isSessionProtected(),
      photoReadOnly: f.storage.isPhotoReadOnly(),
      saveState: f.storage.getSaveState(),
      health: f.state.storageHealth,
      authority: f.storage.getVerifiedAuthority()
    }));
    assert.equal(f.storage.isSessionProtected(), false);
    assert.deepEqual(await readDb(f.env.db), db, 'a successful reread does not write memory back automatically');
    const reloaded = await boot(f.env, true);
    assert.equal(json(reloaded.MeowPantry.state.items[0].photoIds), json(parse(db[0])[0].photoIds));
    reloaded.close();

    f.edit('后续修改');
    f.env.failLocalReadKey = keys.local;
    const localReadFailureSave = await saved(f.storage);
    assert.deepEqual(localReadFailureSave, { ok: true, outcome: 'idb-with-reference' },
      'protocol 2 commits do not treat a localStorage read failure as loss of IndexedDB authority');
    assert.equal(f.storage.isSessionProtected(), false);
    assert.equal(f.state.items[0].name, '后续修改');
    assert.equal(f.storage.getVerifiedAuthority().data.items[0].name, '后续修改');
    delete f.env.failLocalReadKey;
    const reloadedAfterMirrorReadFailure = await boot(f.env, true);
    assert.equal(reloadedAfterMirrorReadFailure.MeowPantry.state.items[0].name, '后续修改');
    reloadedAfterMirrorReadFailure.close();
  } finally { f.close(); }
  console.log('Protected editing, zero-write export, consecutive restarts, retry and confirmed reread passed');
}

async function reorderedAndTransactionalSaves() {
  const f = await fixture();
  try {
    Object.defineProperty(f.w.navigator, 'locks', {
      configurable: true,
      value: { request: async (_name, _options, run) => run({ mode: 'exclusive' }) }
    });
    const subtle = globalThis.crypto.subtle;
    const originalDigest = subtle.digest;
    let firstDigest = true;
    let announceDigest;
    let releaseDigest;
    const firstDigestStarted = new Promise(resolve => { announceDigest = resolve; });
    const digestGate = new Promise(resolve => { releaseDigest = resolve; });
    subtle.digest = function (algorithm, data) {
      if (firstDigest) {
        firstDigest = false;
        announceDigest();
        return digestGate.then(() => originalDigest.call(this, algorithm, data));
      }
      return originalDigest.call(this, algorithm, data);
    };
    f.edit('较早');
    const first = saved(f.storage);
    await firstDigestStarted;
    f.edit('最新');
    const newerResult = await saved(f.storage);
    assert.equal(newerResult.ok, true);
    releaseDigest();
    const olderResult = await first;
    subtle.digest = originalDigest;
    assert.equal(olderResult.ok, false, 'a stale protocol 2 publication cannot replace a newer commit');
    const newer = f.storage.getSaveState().memoryRevision;
    assert.equal(f.storage.getSaveState().fullRevision, newer);
    assert.equal(f.storage.isSessionProtected(), false);
    assert.equal(f.state.items[0].name, '最新');
    assert.equal(f.storage.getVerifiedAuthority().data.items[0].name, '最新');

    const current = f.state.items[0];
    f.ui.openEditModal(current.id);
    const unit = f.el('fieldUnit');
    unit.value = '盒';
    unit.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    f.el('itemForm').requestSubmit();
    assert.match(f.el('confirmMessage').textContent, /历史记录里的单位也会一起更新/);
    const previousDb = await readDb(f.env.db);
    const previousLocal = f.env.local.get(keys.local);
    const previousCommitId = f.storage.getVerifiedAuthority().commitId;
    f.idb('put-throw');
    f.local('quota-full');
    const save = f.storage.saveToStorage;
    let completeUnitSave;
    const unitSaved = new Promise(resolve => { completeUnitSave = resolve; });
    f.storage.saveToStorage = (silent, done, options) => {
      assert.equal(options.requireComplete, true);
      save(silent, (...result) => {
        done(...result);
        completeUnitSave();
      }, options);
      assert.equal(f.storage.canMutate(), false);
      const days = f.state.settings.warnDays;
      const changeDays = f.w.document.querySelector('[data-warn-days]:not([aria-pressed="true"])');
      changeDays.click();
      assert.equal(f.state.settings.warnDays, days);
    };
    f.el('confirmOkBtn').click();
    await unitSaved;
    assert.equal(f.storage.getSaveState().outcome, 'failed');
    assert.equal(f.state.items[0].unit, current.unit);
    assert.equal(f.env.local.get(keys.local), previousLocal);
    assert.deepEqual((await readDb(f.env.db)).slice(0, 4), previousDb.slice(0, 4));
    assert.equal(f.storage.getVerifiedAuthority().commitId, previousCommitId,
      'a failed protocol 2 unit correction does not publish a new authority');
    assert.equal(f.localCalls.filter(call => call.key === keys.local).at(-1).slim, true);
    assert.match(f.el('toastEl').textContent, /恢复原状/);
  } finally { f.close(); }
  console.log('Reordered saves and complete-only unit correction rollback passed');
}

async function forbidLocalOnlyCommit() {
  const f = await fixture();
  try {
    const beforeLocal = [...f.env.local];
    const beforeDb = await readDb(f.env.db);
    f.idb('abort');
    f.edit('不得仅写本地');
    assert.deepEqual(await saved(f.storage), { ok: false, outcome: 'failed' });
    assert.deepEqual([...f.env.local], beforeLocal);
    assert.deepEqual(await readDb(f.env.db), beforeDb);
    assert.deepEqual(f.localCalls, []);
    f.idb('ok');
    assert.equal((await retry(f.storage)).outcome, 'idb-with-reference');
    const lastComplete = f.env.local.get(keys.local);
    const dbAfterCommit = await readDb(f.env.db);
    f.edit('后续写入失败');
    f.idb('abort');
    f.local('quota-full');
    assert.equal((await saved(f.storage)).outcome, 'failed');
    assert.equal(f.env.local.get(keys.local), lastComplete);
    assert.deepEqual(await readDb(f.env.db), dbAfterCommit);
    assert.equal(f.state.items[0].name, '后续写入失败');
    assert.equal((await itemPhotos(f.w, f.state.items[0]))[0], originalPhoto);
  } finally { f.close(); }
  console.log('Local storage cannot independently commit main data');
}

async function crossRestartForkProtection() {
  const f = await fixture();
  try {
    const beforeDb = await readDb(f.env.db);
    const beforeMarker = await readCommit(f.env.db);
    const authoritativeItems = f.storage.getVerifiedAuthority().data.items;
    const localFork = {
      items: parse(beforeDb[0]).map(({ photoIds, ...item }) => ({ ...item, images: [originalPhoto], name: '来源未知的本地分叉' })),
      settings: { ...parse(beforeDb[1]), lastSavedAt: 2000, schemaVersion: 4, lsSlimMode: false },
      logs: parse(beforeDb[2]),
      stockHistory: parse(beforeDb[3])
    };
    f.env.local.set(keys.local, json(localFork));
    const beforeLocal = [...f.env.local];
    for (let restart = 0; restart < 2; restart++) {
      const window = await boot(f.env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), false);
        assert.equal(window.MeowPantry.Storage.isSessionProtected(), false);
        assert.equal(window.MeowPantry.Storage.getVerifiedAuthority().status, 'protocol2-ready');
        assert.deepEqual(window.MeowPantry.Storage.getVerifiedAuthority().data.items, authoritativeItems,
          'the verified IndexedDB authority is not replaced by an unknown local fork');
        assert.deepEqual(await readDb(f.env.db), beforeDb, 'the IndexedDB authority remains unchanged');
        assert.equal(await readCommit(f.env.db), beforeMarker, 'the existing marker is not advanced to bless an unknown fork');
        assert.deepEqual([...f.env.local], beforeLocal, 'the unrecognized local copy is retained byte-for-byte');
      } finally { window.close(); }
    }
    const resumed = await boot(f.env, true);
    try {
      assert.equal((await saved(resumed.MeowPantry.Storage)).ok, true);
      const authority = resumed.MeowPantry.Storage.getVerifiedAuthority();
      assert.deepEqual(authority.data.items, authoritativeItems,
        'an explicit protocol 2 save uses verified authority data, never the unknown fork');
      assert.equal(parse(f.env.local.get(keys.local)).commitId, authority.commitId);
    } finally { resumed.close(); }
  } finally { f.close(); }
  console.log('Protocol 2 authority survives unknown local mirrors without implicit rewrites');
}

async function committedMirrorLag() {
  const f = await fixture();
  try {
    f.edit('首个权威提交');
    assert.equal((await saved(f.storage)).outcome, 'idb-with-reference');
    const firstMarker = parse(await readCommit(f.env.db));
    const firstLocal = parse(f.env.local.get(keys.local));
    assert.equal(firstLocal.commitId, firstMarker.commitId,
      'committed slim mirror must identify its authoritative commit');
    assert.equal(firstMarker.mirror.previousObserved.commitId, firstMarker.parentCommitId);

    f.local('denied');
    f.edit('仅推进 IndexedDB');
    assert.equal((await saved(f.storage)).outcome, 'idb-full');
    const nextMarker = parse(await readCommit(f.env.db));
    assert.equal(nextMarker.parentCommitId, firstMarker.commitId);
    assert.equal(nextMarker.mirror.previousObserved.commitId, firstMarker.commitId);
    assert.equal(parse(f.env.local.get(keys.local)).commitId, firstMarker.commitId);

    const restarted = await boot(f.env, true);
    try {
      assert.equal(restarted.MeowPantry.Storage.isPhotoReadOnly(), false,
        'a mirror matching the explicitly recorded prior commit is safely stale');
      assert.equal(restarted.MeowPantry.state.items[0].name, '仅推进 IndexedDB');
    } finally { restarted.close(); }

    const localFork = parse(f.env.local.get(keys.local));
    localFork.commitId = 'unrecognized-commit';
    localFork.items[0].name = '未知副本';
    f.env.local.set(keys.local, json(localFork));
    const localBytes = [...f.env.local];
    const dbBytes = await readDb(f.env.db);
    const protectedRestart = await boot(f.env, true);
    try {
      assert.equal(protectedRestart.MeowPantry.Storage.getVerifiedAuthority().status, 'protocol2-ready');
      assert.equal(protectedRestart.MeowPantry.Storage.isPhotoReadOnly(), false,
        'verified protocol 2 data remains authoritative over an unknown local mirror');
      assert.equal(protectedRestart.MeowPantry.state.items[0].name, '仅推进 IndexedDB');
      assert.deepEqual([...f.env.local], localBytes);
      assert.deepEqual(await readDb(f.env.db), dbBytes);
    } finally { protectedRestart.close(); }
  } finally { f.close(); }
  console.log('IndexedDB commit ancestry accepts a recorded stale mirror and rejects an unknown commit');
}

async function sameSessionSlimMirrorWrites() {
  const f = await fixture();
  try {
    f.local('quota-full');
    f.edit('第一次精简镜像');
    assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-with-reference' });
    const firstMarker = parse(await readCommit(f.env.db));
    const firstMirror = parse(f.env.local.get(keys.local));
    assert.equal(firstMirror.settings.lsSlimMode, true);
    assert.equal(firstMirror.items[0].images, undefined);
    assert.equal(parse((await readDb(f.env.db))[0])[0].photoIds.length, 1);
    assert.equal(firstMirror.commitId, firstMarker.commitId);
    assert.equal(firstMarker.mirror.previousObserved.commitId, firstMarker.parentCommitId);
    assert.equal((await itemPhotos(f.w, f.state.items[0]))[0], originalPhoto, 'local compaction never mutates current memory');

    f.edit('第二次精简镜像');
    assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-with-reference' },
      'a recognized slim mirror does not block the next save in the same page');
    const secondMarker = parse(await readCommit(f.env.db));
    const secondMirror = parse(f.env.local.get(keys.local));
    assert.equal(secondMarker.parentCommitId, firstMarker.commitId);
    assert.equal(secondMarker.mirror.previousObserved.commitId, firstMarker.commitId);
    assert.equal(secondMirror.commitId, secondMarker.commitId);
    assert.equal(secondMirror.items[0].name, '第二次精简镜像');
    assert.equal((await itemPhotos(f.w, f.state.items[0]))[0], originalPhoto);
    assert.equal(parse((await readDb(f.env.db))[0])[0].photoIds.length, 1);

    const restarted = await boot(f.env, true);
    try {
      assert.equal(restarted.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.equal(restarted.MeowPantry.state.items[0].name, '第二次精简镜像');
      assert.deepEqual(await itemPhotos(restarted, restarted.MeowPantry.state.items[0]), [originalPhoto]);
    } finally { restarted.close(); }
  } finally { f.close(); }
  console.log('Repeated same-session slim mirrors preserve full IndexedDB data and photos');
}

async function referenceMirrorDoesNotNeedSecondTransaction() {
  const f = await fixture();
  try {
    f.edit('写入引用副本');
    let writeTransactions = 0;
    const transaction = f.dbConnection.transaction;
    f.dbConnection.transaction = function (name, mode) {
      if (mode === 'readwrite' && ++writeTransactions === 2) {
        throw new Error('duplicate mirror anchor write');
      }
      return transaction.call(this, name, mode);
    };
    try {
      assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-with-reference' });
      assert.equal(writeTransactions, 1);
    } finally { f.dbConnection.transaction = transaction; }
    const restarted = await boot(f.env, true);
    try {
      assert.equal(restarted.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.deepEqual(await itemPhotos(restarted, restarted.MeowPantry.state.items[0]), [originalPhoto]);
    } finally { restarted.close(); }
  } finally { f.close(); }
  console.log('The reference mirror is authenticated by the main commit without a second transaction');
}

async function stalePageWithoutLocks() {
  const f = await fixture();
  const secondWindow = await boot(f.env, true);
  try {
    const currentStorage = secondWindow.MeowPantry.Storage;
    assert.equal(currentStorage.canMutate(), true);
    secondWindow.MeowPantry.state.items[0].name = '无锁页面的新提交';
    assert.deepEqual(await saved(currentStorage), { ok: true, outcome: 'idb-with-reference' });
    const committed = await readDb(f.env.db);
    const marker = await readCommit(f.env.db);
    const local = [...f.env.local];
    for (const window of [f.w, secondWindow]) {
      Object.defineProperty(window.navigator, 'locks', { configurable: true, value: undefined });
    }
    f.state.items[0].name = '无锁陈旧页面';
    const result = await saved(f.storage);
    assert.equal(result.ok, false);
    assert.equal(result.outcome, 'conflict');
    assert.equal(f.storage.isSessionProtected(), true);
    assert.deepEqual(await readDb(f.env.db), committed);
    assert.equal(await readCommit(f.env.db), marker);
    assert.deepEqual([...f.env.local], local);
  } finally {
    secondWindow.close();
    f.close();
  }
  console.log('Stale pages cannot overwrite a newer IndexedDB commit when Web Locks are unavailable');
}

async function failedBusinessActions() {
  for (const action of ['toggle-open', 'delete', 'clear']) {
    const f = await fixture();
    try {
      const initial = await readDb(f.env.db);
      f.ui.renderAll();
      if (action === 'clear') f.el('clearAllDataBtn').click();
      else {
        const card = f.w.document.querySelector('#pantryList [data-action="card-menu"]');
        card.click();
        f.w.document.querySelector('#pantryList [data-action="' + action + '"]').click();
      }
      const oldToast = f.el('toastEl').textContent;
      const save = f.storage.saveToStorage;
      let finished;
      const result = new Promise(resolve => { finished = resolve; });
      f.storage.saveToStorage = (silent, done, options) => save(silent, (...result) => {
        done(...result);
        finished(result);
      }, options);
      f.idb('abort');
      f.local('denied');
      f.el('confirmOkBtn').click();
      assert.equal(f.el('toastEl').textContent, oldToast);
      assert.equal((await result)[0], false);
      assert.equal(f.storage.isSessionProtected(), true);
      assert.equal(f.el('toastEl').textContent, oldToast);
      const disk = await readDb(f.env.db);
      assert.deepEqual(disk.slice(0, 4), initial.slice(0, 4));
      if (action === 'clear') {
        assert.notEqual(disk[4], initial[4], 'full protection snapshot succeeded independently');
        assert.equal(parse(disk[4]).items.length, 1);
      }
    } finally { f.close(); }
  }
  console.log('Opening, deletion and clear report success only after a complete main save');
}

async function otherMirrorWriteFailure() {
  const f = await fixture();
  try {
    f.local('other');
    f.edit('其他镜像写入失败');
    const result = await saved(f.storage);
    assert.equal(result.ok, true);
    assert.equal(result.outcome, 'idb-full');
    const diagnostic = await f.storage.getStorageDiagnostics();
    assert.equal(diagnostic.mirrorWrite.reason, 'other-write-error');
    assert.equal(diagnostic.mirrorWrite.exceptionName, 'Error');
    assert.equal(diagnostic.mirrorWrite.status, 'failed');
  } finally { f.close(); }
  console.log('Other mirror write exceptions retain only the sanitized error type');
}

async function protectiveMirrorSkipRace() {
  const env = await setup();
  let initialPage;
  let racePage;
  try {
    initialPage = await boot(env, true);
    const oldMirror = env.local.get(keys.local);
    assert.equal(typeof oldMirror, 'string', 'fixture contains a prior compact mirror');
    assert.equal(initialPage.MeowPantry.Storage.inspectDataSource('state', {
      status: 'valid', value: parse(oldMirror)
    }).status, 'complete', 'the racing mirror is a valid prior copy');
    initialPage.close();
    initialPage = null;

    await new Promise((resolve, reject) => {
      const storeNames = Array.from(env.db.objectStoreNames);
      const tx = env.db.transaction(storeNames, 'readwrite');
      storeNames.forEach(name => tx.objectStore(name).clear());
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    env.local.clear();

    let injected = false;
    let applicationLocalWrites = 0;
    racePage = await boot(env, true, false, window => {
      const getItem = window.localStorage.getItem.bind(window.localStorage);
      const setItem = window.localStorage.setItem.bind(window.localStorage);
      window.localStorage.getItem = key => {
        const value = getItem(key);
        if (!injected && key === keys.local && new Error().stack.includes('stillBlankLocally')) {
          injected = true;
          setItem(key, oldMirror);
        }
        return value;
      };
      window.localStorage.setItem = (key, value) => {
        applicationLocalWrites++;
        return setItem(key, value);
      };
    });

    const storage = racePage.MeowPantry.Storage;
    const diagnostic = await storage.getStorageDiagnostics();
    const committed = await readDb(env.db);
    const marker = await readCommit(env.db);
    assert.equal(injected, true, 'the test changed the mirror after the blank-store check');
    assert.equal(storage.getSaveState().outcome, 'idb-full',
      'the complete IndexedDB initialization remains a successful main-data result');
    assert.equal(diagnostic.mirrorWrite.status, 'skipped');
    assert.equal(diagnostic.mirrorWrite.reason, 'protection-skip');
    assert.equal(diagnostic.mirrorWrite.detail, 'mirror-identity-mismatch');
    assert.equal(applicationLocalWrites, 0,
      'the guarded race performs no application localStorage writes');
    assert.equal(env.local.get(keys.local), oldMirror, 'the prior mirror remains byte-for-byte unchanged');
    assert.ok(committed.slice(0, 4).every(value => value !== undefined),
      'the IndexedDB main transaction remains committed');
    assert.equal(typeof marker, 'string', 'the committed IndexedDB authority marker remains present');
  } finally {
    if (initialPage) initialPage.close();
    if (racePage) racePage.close();
    env.db.close();
  }
  console.log('A racing prior mirror is protected after IndexedDB commit without application mirror writes');
}

async function pendingOperations() {
  const f = await fixture();
  try {
    f.edit('等待快照');
    assert.equal((await saved(f.storage)).ok, true);
    const item = f.state.items[0];
    f.ui.openEditModal(item.id);
    const unit = f.el('fieldUnit');
    unit.value = '盒';
    unit.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    f.el('itemForm').requestSubmit();
    let finishSnapshot;
    f.storage.savePreRestoreSnapshot = done => { finishSnapshot = done; };
    f.el('confirmOkBtn').click();
    assert.equal(typeof finishSnapshot, 'function');
    f.ui.closeItemModal();
    f.ui.openEditModal(item.id);
    unit.value = '罐';
    unit.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    finishSnapshot(true);
    assert.equal(f.state.items[0].unit, item.unit, 'a new form may not inherit the old confirmation');
    assert.equal(parse((await readDb(f.env.db))[0])[0].unit, item.unit);
    f.ui.closeItemModal();

    const backup = await f.storage.buildBackupObject();
    backup.items = [{ ...backup.items[0], id: 'restored', name: '恢复批次' }];
    const validated = f.storage.validateAndParseBackup(json(backup));
    assert.equal(validated.canRestore, true);
    let openCalls = 0;
    let ready;
    const restoreWaiting = new Promise(resolve => { ready = resolve; });
    f.storage.openIDB = done => {
      if (++openCalls === 2) ready(done);
      else f.open(done);
    };
    const restored = new Promise(resolve => f.storage.applyBackupData(validated, true, resolve));
    const restoreOpen = await restoreWaiting;
    const days = f.state.settings.warnDays;
    f.w.document.querySelector('[data-warn-days]:not([aria-pressed="true"])').click();
    assert.equal(f.state.settings.warnDays, days);
    assert.equal((await saved(f.storage)).outcome, 'blocked');
    f.storage.openIDB = f.open;
    f.open(restoreOpen);
    assert.equal(await restored, true);
    assert.equal(f.state.items.some(row => row.id === 'restored'), true);
    assert.equal((await saved(f.storage)).outcome, 'idb-with-reference');
    assert.equal(f.state.storageHealth.writeConflict, false);
  } finally { f.close(); }
  console.log('Delayed unit snapshot and in-flight restore isolate subsequent user actions');
}

async function crossPageWrites() {
  for (const mode of ['locked-fallback', 'unavailable', 'rejected']) {
    const env = await setup();
    env.local.delete(keys.local);
    const windows = [];
    try {
      const a = await boot(env, true);
      windows.push(a);
      const b = await boot(env, true);
      windows.push(b);
      const first = a.MeowPantry.Storage;
      const second = b.MeowPantry.Storage;
      let queue = Promise.resolve();
      const sharedLocks = {
        request(name, options, run) {
          assert.equal(name, 'meow-pantry-storage');
          assert.equal(options.mode, 'exclusive');
          const operation = queue.then(() => run({ mode: 'exclusive' }));
          queue = operation.catch(() => {});
          return operation;
        }
      };
      for (const w of windows) {
        Object.defineProperty(w.navigator, 'locks', {
          value: mode === 'unavailable' ? undefined : mode === 'rejected' && w === b
            ? { request: async () => { throw new Error('Lock unavailable'); } }
            : sharedLocks
        });
      }
      const before = await readDb(env.db);
      const beforeMarker = await readCommit(env.db);
      a.MeowPantry.state.items[0].name = '页面 A';
      b.MeowPantry.state.items[0].name = '页面 B';
      let loserIndex;

      if (mode === 'rejected') {
        const rejectedWrite = await saved(second);
        assert.equal(rejectedWrite.ok, false);
        assert.equal(rejectedWrite.outcome, 'blocked');
        assert.equal(await readCommit(env.db), beforeMarker);
        assert.deepEqual(await readDb(env.db), before);
        loserIndex = 1;
      } else {
        const results = await Promise.all([saved(first), saved(second)]);
        const winnerIndex = results.findIndex(result => result.ok);
        assert.notEqual(winnerIndex, -1, `${mode}: one page must commit`);
        assert.equal(results.filter(result => result.ok).length, 1, `${mode}: only one stale-baseline write may commit`);
        assert.ok(['idb-with-reference', 'idb-full'].includes(results[winnerIndex].outcome));
        loserIndex = 1 - winnerIndex;
        assert.ok(['blocked', 'conflict'].includes(results[loserIndex].outcome));

        const winner = [first, second][winnerIndex];
        const loser = [first, second][loserIndex];
        const winnerName = winnerIndex === 0 ? '页面 A' : '页面 B';
        const loserName = loserIndex === 0 ? '页面 A' : '页面 B';
        const authority = winner.getVerifiedAuthority();
        assert.equal(authority.status, 'protocol2-ready');
        assert.equal(authority.data.items[0].name, winnerName);
        assert.notEqual(await readCommit(env.db), beforeMarker);
        assert.deepEqual(await readDb(env.db), before);
        if (mode === 'unavailable') {
          const beforeDiagnosticDb = await readDb(env.db);
          const beforeDiagnosticLocal = [...env.local];
          const diagnostic = await winner.getStorageDiagnostics();
          assert.equal(diagnostic.mirrorWrite.reason, 'web-locks-unavailable');
          assert.equal(diagnostic.mirrorWrite.status, 'skipped');
          assert.equal([a, b][winnerIndex].document.getElementById('sessionSaveProtection').classList.contains('hidden-view'), true,
            'a missing Web Locks API is logged and diagnosed but not shown as a user-facing banner');
          assert.deepEqual(await readDb(env.db), beforeDiagnosticDb,
            'unavailable-lock diagnostics do not mutate IndexedDB');
          assert.deepEqual([...env.local], beforeDiagnosticLocal,
            'unavailable-lock diagnostics do not mutate localStorage');
        }

        const committedMarker = await readCommit(env.db);
        const committedLocal = [...env.local];
        assert.equal(loser.isSessionProtected(), true);
        assert.equal([a, b][loserIndex].MeowPantry.state.items[0].name, loserName);
        const staleRetry = await retry(loser);
        assert.equal(staleRetry.ok, false);
        assert.ok(['blocked', 'conflict'].includes(staleRetry.outcome));
        assert.equal(await readCommit(env.db), committedMarker);
        assert.deepEqual([...env.local], committedLocal);
      }

      const persistedMarker = await readCommit(env.db);

      const loser = [first, second][loserIndex];
      const loserPage = [a, b][loserIndex];
      const loserName = loserIndex === 0 ? '页面 A' : '页面 B';
      assert.equal(loserPage.MeowPantry.state.items[0].name, loserName);
      assert.equal(loser.isSessionProtected(), true);
      if (mode === 'rejected') {
        assert.equal(await new Promise(resolve => second.savePreRestoreSnapshot(resolve)), false);
        assert.equal(await new Promise(resolve => second.restorePreRestoreSnapshot(resolve)), false);
        assert.equal(await readCommit(env.db), persistedMarker);
      }
      let exported;
      loser.triggerFileDownload = (_name, raw) => { exported = parse(raw); return true; };
      assert.equal(await loser.exportPreservedMemory(), true);
      assert.equal(exported.items[0].name, loserName);
      assert.ok(exported.items[0].images.length);
      assert.equal(loser.isSessionProtected(), true);
    } finally {
      windows.forEach(w => w.close());
      env.db.close();
    }
  }
  console.log('Cross-page lock, unavailable lock, rejected lock and memory preservation passed');
}

async function externalNotificationAndSnapshot() {
  const env = await setup();
  env.local.delete(keys.local);
  const windows = [];
  try {
    const a = await boot(env, true);
    windows.push(a);
    const b = await boot(env, true);
    windows.push(b);
    const first = a.MeowPantry.Storage;
    const second = b.MeowPantry.Storage;
    for (const storage of [first, second]) {
      await new Promise(resolve => storage.loadFromStorage(resolve, { retry: true }));
    }
    await waitForCondition(() => [a, b].every(w =>
      w.MeowPantry.state.storageHealth.authorityReadStatus === 'protocol2-ready' &&
      w.MeowPantry.Storage.getVerifiedAuthority()?.status === 'protocol2-ready'),
    `Timed out waiting for protocol 2 authority: ${JSON.stringify([a, b].map(w => ({
      status: w.MeowPantry.state.storageHealth.authorityReadStatus,
      authority: w.MeowPantry.Storage.getVerifiedAuthority()?.status,
      protected: w.MeowPantry.Storage.isSessionProtected(),
      mutable: w.MeowPantry.Storage.canMutate()
    })))}`);
    const snapshot = storage => new Promise(resolve => storage.savePreRestoreSnapshot(resolve));
    b.MeowPantry.state.items[0].name = '旧页未保存';
    a.MeowPantry.state.items[0].name = '新页已保存';
    const firstSave = await saved(first);
    assert.equal(firstSave.outcome, 'idb-with-reference');
    assert.equal(await snapshot(first), true);
    const disk = await readDb(env.db);
    const local = [...env.local];
    b.dispatchEvent(new b.Event('pageshow'));
    await waitForCondition(() => second.isSessionProtected(), 'Timed out waiting for cross-page save protection');
    assert.equal(second.isSessionProtected(), true);
    assert.equal(second.canMutate(), false);
    assert.equal(b.MeowPantry.state.items[0].name, '旧页未保存');
    assert.equal(await snapshot(second), false);
    assert.equal(await new Promise(resolve => second.restorePreRestoreSnapshot(resolve)), false);
    assert.deepEqual(await readDb(env.db), disk);
    assert.deepEqual([...env.local], local);
  } finally {
    windows.forEach(w => w.close());
    env.db.close();
  }
  console.log('Page activation preserves stale drafts and blocks snapshot changes');
}

async function exportAfterFailedRecheck() {
  for (const withLocks of [true, false]) {
    const env = await setup(null, 6);
    env.local.clear();
    await new Promise(resolve => {
      const tx = env.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').clear();
      tx.oncomplete = resolve;
    });
    const capture = async () => {
      const local = [...env.local];
      const tx = env.db.transaction([...env.db.objectStoreNames]);
      const reads = [...tx.objectStoreNames].map(name => {
        const store = tx.objectStore(name);
        return [name, store.getAllKeys(), store.getAll()];
      });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const stores = await Promise.all(reads.map(async ([name, keys, values]) => [
        name, keys.result, await Promise.all(values.result.map(async value => value instanceof Blob
          ? [value.type, Buffer.from(await value.arrayBuffer())] : value))
      ]));
      return [stores, local];
    };
    let channel;
    const prepare = window => {
      window.MeowPantry.state.activeTab = 'daily';
      if (!withLocks) delete window.navigator.locks;
    };
    const page = await boot(env, true, false, window => {
      prepare(window);
      window.BroadcastChannel = class {
        constructor() { channel = this; }
        postMessage() {}
      };
    });
    const {Storage: storage, state, Domain: domain} = page.MeowPantry;
    const connection = await new Promise(resolve => storage.openIDB(resolve));
    let peer, peerConnection;
    try {
      const [edited, removed] = state.items;
      edited.images = [originalPhoto];
      delete edited.photoIds;
      assert.ok((await saved(storage)).ok);
      assert.ok(edited.photoIds.length);
      peer = await boot(env, true, false, prepare);
      const remote = peer.MeowPantry.Storage;
      peerConnection = await new Promise(resolve => remote.openIDB(resolve));

      let failedSave = true, reloading = false, startedPublication = false, publishedDisk;
      const native = connection.transaction.bind(connection);
      connection.transaction = (stores, mode, ...rest) => {
        const tx = native(stores, mode, ...rest);
        if (failedSave && mode === 'readwrite') {
          const lookup = tx.objectStore.bind(tx);
          const patched = new WeakSet();
          tx.objectStore = name => {
            const store = lookup(name);
            if (name === 'kv' && !patched.has(store)) {
              patched.add(store);
              const put = store.put.bind(store);
              store.put = (value, key) => {
                const request = put(value, key);
                if (failedSave) {
                  failedSave = false;
                  request.addEventListener('success', () => tx.abort());
                }
                return request;
              };
            }
            return store;
          };
        }
        if (reloading && mode === 'readonly' && !startedPublication && stores === 'kv') {
          startedPublication = true;
          Object.defineProperty(tx, 'onabort', {set(callback) {
            tx.addEventListener('abort', async event => {
              peer.MeowPantry.state.items.find(item => item.id === edited.id).name = '另一页的合法提交';
              assert.ok((await saved(remote)).ok);
              publishedDisk = await capture();
              channel.onmessage({data: 'committed'});
              callback.call(tx, event);
            });
            queueMicrotask(() => tx.abort());
          }});
        }
        return tx;
      };

      edited.name = '草稿库存修改';
      edited.quantity = 3;
      state.items = state.items.filter(item => item.id !== removed.id);
      state.logs.push(domain.sanitizeLog({id: 'draft-log', itemId: edited.id, name: edited.name, category: edited.category}));
      state.stockHistory.push(domain.sanitizeStockHistoryEntry({id: 'draft-adjustment', itemId: edited.id,
        action: 'adjust', beforeQty: 2, afterQty: 3, category: edited.category}));
      const beforeSave = await capture();
      assert.deepEqual(await saved(storage), {ok: false, outcome: 'failed'});
      assert.deepEqual(await capture(), beforeSave);
      assert.equal(storage.isSessionProtected(), true);

      const files = [];
      page.URL.createObjectURL = blob => {
        if (!blob.type.startsWith('application/json')) return 'blob:draft-audit-photo';
        files.push({blob});
        return 'blob:draft-audit-json';
      };
      page.URL.revokeObjectURL = () => {};
      page.HTMLAnchorElement.prototype.click = function () {
        files[files.length - 1].name = this.download;
        this.removeAttribute('href');
        this.dispatchEvent(new page.Event('click'));
      };
      const exportButton = page.document.getElementById('exportPreservedMemoryBtn');
      const exportMemory = storage.exportPreservedMemory;
      async function clickExport() {
        assert.equal(exportButton.hidden, false);
        assert.equal(exportButton.disabled, false);
        const count = files.length;
        const result = await new Promise(resolve => {
          storage.exportPreservedMemory = () => exportMemory().then(ok => { resolve(ok); return ok; });
          exportButton.click();
        });
        storage.exportPreservedMemory = exportMemory;
        assert.equal(result, true);
        assert.equal(files.length, count + 1);
        const {name, blob} = files[count];
        assert.match(name, /^meow-pantry-preserved-.*\.json$/);
        return JSON.parse(await blob.text());
      }
      const settingsBefore = json(state.settings);
      const draftBefore = await clickExport();
      const row = draftBefore.items.find(item => item.id === edited.id);
      assert.equal(row.name, '草稿库存修改');
      assert.equal(row.quantity, 3);
      assert.deepEqual(row.images, [originalPhoto]);
      assert.equal(row.photoIds, undefined);
      assert.ok(!draftBefore.items.some(item => item.id === removed.id));
      assert.equal(draftBefore.logs.find(row => row.id === 'draft-log').itemId, edited.id);
      const adjustment = draftBefore.stockHistory.find(row => row.id === 'draft-adjustment');
      assert.deepEqual([adjustment.itemId, adjustment.beforeQty, adjustment.afterQty], [edited.id, 2, 3]);
      assert.equal(draftBefore.settings.lastBackupDate, state.settings.lastBackupDate);
      assert.equal(draftBefore.settings.unsavedChangesCount, state.settings.unsavedChangesCount);
      assert.equal(json(state.settings), settingsBefore);
      assert.deepEqual(await capture(), beforeSave);

      const rereadButton = page.document.getElementById('rereadStorageBtn');
      page.confirm = () => false;
      rereadButton.click();
      assert.equal(startedPublication, false);
      assert.equal(state.items[0].name, edited.name);

      reloading = true;
      const callbacks = [];
      const reread = storage.rereadAfterConfirmation;
      page.confirm = () => true;
      await new Promise(resolve => {
        storage.rereadAfterConfirmation = done => reread(ok => { callbacks.push(ok); done(ok); resolve(); });
        rereadButton.click();
      });
      storage.rereadAfterConfirmation = reread;
      assert.deepEqual(callbacks, [false]);
      assert.equal(startedPublication, true);
      assert.ok(publishedDisk);
      assert.equal(storage.isSessionProtected(), true);
      assert.equal(storage.canMutate(), false);
      assert.equal(storage.getVerifiedAuthority(), null);
      assert.equal(state.storageHealth.authorityReadStatus, 'database-error');
      assert.equal(state.items.find(item => item.id === edited.id), edited);
      assert.deepEqual(await saved(storage), {ok: false, outcome: 'blocked'});
      assert.deepEqual(await retry(storage), {ok: false, outcome: 'blocked'});
      assert.equal(await new Promise(resolve => storage.exportJsonBackup(resolve)), false);
      for (let count = 0; count < 2; count++) {
        const {exportedAt, ...after} = await clickExport();
        const {exportedAt: beforeExportedAt, ...before} = draftBefore;
        assert.ok(exportedAt && beforeExportedAt);
        assert.deepEqual(after, before);
      }
      assert.equal(json(state.settings), settingsBefore);
      assert.deepEqual(await capture(), publishedDisk);
      assert.deepEqual(callbacks, [false]);
      reloading = false;
      assert.equal(await new Promise(resolve => reread(resolve)), true);
      assert.equal(storage.isSessionProtected(), false);
      assert.equal(exportButton.hidden, true);
      assert.equal(exportButton.disabled, true);
      assert.equal(await storage.exportPreservedMemory(), false);
      assert.equal(state.items.find(item => item.id === edited.id).name, '另一页的合法提交');
      assert.deepEqual(await capture(), publishedDisk);
    } finally {
      connection.close();
      peerConnection?.close();
      page.close();
      peer?.close();
      env.db.close();
    }
  }
  console.log('Draft JSON export survives a failed authority recheck with and without Web Locks');
}

async function run() {
  await matrix();
  await safetyActions();
  await reorderedAndTransactionalSaves();
  await forbidLocalOnlyCommit();
  await crossRestartForkProtection();
  await committedMirrorLag();
  await sameSessionSlimMirrorWrites();
  await referenceMirrorDoesNotNeedSecondTransaction();
  await stalePageWithoutLocks();
  await failedBusinessActions();
  await pendingOperations();
  await crossPageWrites();
  await otherMirrorWriteFailure();
  await protectiveMirrorSkipRace();
  await externalNotificationAndSnapshot();
  await exportAfterFailedRecheck();
}

run().catch(error => { console.error(error); process.exitCode = 1; });
