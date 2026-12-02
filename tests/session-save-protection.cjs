const assert = require('node:assert/strict');
const { setup, boot, readDb, keys } = require('./photo-protection.cjs');

const originalPhoto = 'data:image/jpeg;base64,QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJC';
const json = JSON.stringify;
const parse = JSON.parse;
const saved = (storage, options) => new Promise(resolve =>
  storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome }), options));
const retry = storage => new Promise(resolve =>
  storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })));
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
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
    }
    setItem(key, raw);
  };
  const db = {
    transaction(storeName, mode) {
      if (mode === 'readwrite' && idbMode === 'throw') throw new Error('Test transaction creation failure');
      const tx = env.db.transaction(storeName, mode);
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
    }
  };
  function open(callback) { callback(idbMode === 'open-fail' ? null : db); }
  storage.openIDB = open;

  function edit(name) {
    state.items[0].name = name;
    state.items[0].images = [originalPhoto];
    state.items[0].unit_net_weight_g = 40;
    state.logs = [
      domain.sanitizeLog({ id: 'food', category: 'can', date: utils.getTodayStr(), amount: '25克' }),
      domain.sanitizeLog({ id: 'care', category: 'med', date: utils.getTodayStr(), careType: 'nursing', careProjects: ['梳毛'] })
    ];
    state.stockHistory = [domain.sanitizeStockHistoryEntry({ id: 'history', action: 'adjust', note: name })];
  }

  return { env, w, storage, state, ui, el, baseline, localCalls, idbCalls, edit, open,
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
        const blocked = ['read-abort', 'open-fail'].includes(idb);
        const idbFull = idb === 'ok';
        const localFull = idbFull && local === 'ok';
        const slim = idbFull && local === 'quota-full';
        const outcome = blocked ? 'blocked' : idbFull ? (localFull ? 'dual-full' : 'idb-full') : 'failed';
        assert.deepEqual(await saved(f.storage), { ok: idbFull, outcome }, idb + '/' + local);
        const status = f.storage.getSaveState();
        assert.equal(status.outcome, outcome);
        assert.equal(status.protected, !idbFull);
        assert.equal(status.fullRevision === status.memoryRevision, idbFull);
        assert.equal(status.slimRevision === status.memoryRevision, slim);
        assert.deepEqual(f.localCalls.map(call => call.slim), !idbFull ? [] :
          local.startsWith('quota') ? [false, true] : [false]);
        const db = await readDb(f.env.db);
        if (!idbFull) assert.deepEqual(db, f.baseline.db);
        else {
          assert.equal(parse(db[0])[0].images[0], originalPhoto);
          assert.equal(parse(db[1]).lastSavedAt, status.memoryRevision);
          assert.deepEqual(parse(db[2]).map(row => row.id), ['food', 'care']);
          assert.equal(parse(db[3])[0].note, '矩阵测试');
        }
        if (localFull || slim) {
          const disk = parse(f.env.local.get(keys.local));
          assert.equal(disk.settings.lsSlimMode, slim);
          assert.equal(disk.settings.lastSavedAt, status.memoryRevision);
          assert.equal(typeof disk.commitId, 'string');
          assert.equal(disk.items[0].name, '矩阵测试');
          assert.equal(disk.items[0].images?.[0], slim ? undefined : originalPhoto);
          assert.deepEqual(disk.logs.map(row => row.id), ['food', 'care']);
          assert.equal(disk.stockHistory[0].note, '矩阵测试');
        } else assert.deepEqual([...f.env.local], f.baseline.local);
        assert.equal(f.state.items[0].images[0], originalPhoto);
        assert.equal(f.el('sessionSaveProtection').classList.contains('hidden-view'), idbFull);
        assert.ok(!['local-full', 'slim-only'].includes(outcome),
          'localStorage-only outcomes are never reported as a successful main-data commit');
        if (outcome === 'failed') assert.match(f.el('sessionSaveProtectionText').textContent, /本次保存失败/);
        if (blocked) assert.match(f.el('sessionSaveProtectionText').textContent, /安全检查未通过/);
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
    const validated = f.storage.validateAndParseBackup(json(f.storage.buildBackupObject()));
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
    assert.equal((await retry(f.storage)).outcome, 'blocked');
    assert.equal(f.storage.isPhotoReadOnly(), true);
    let downloaded;
    f.storage.triggerFileDownload = (_name, contents) => { downloaded = parse(contents); return true; };
    f.el('exportPreservedMemoryBtn').click();
    assert.equal(downloaded.items[0].images[0], originalPhoto);
    assert.equal(downloaded.logs.length, 2);
    assert.equal(downloaded.stockHistory[0].id, 'history');
    const { lastJsonExportAt, ...exportSettings } = f.state.settings;
    assert.equal(json(downloaded.settings), json(exportSettings));
    assert.equal(json([f.state.items, f.state.logs, f.state.stockHistory, f.state.settings]), before);
    assert.equal(f.storage.isSessionProtected(), true);
    assert.equal(f.storage.getSaveState().memoryRevision, status.memoryRevision);
    assert.deepEqual([f.localCalls.length, f.idbCalls.length], calls);
    assert.deepEqual([...f.env.local], local);
    assert.deepEqual(await readDb(f.env.db), db);

    for (let restart = 0; restart < 2; restart++) {
      const reloaded = await boot(f.env, true);
      assert.equal(reloaded.MeowPantry.Storage.isSessionProtected(), false);
      assert.equal(reloaded.MeowPantry.state.items[0].images[0], parse(db[0])[0].images[0]);
      const diskState = reloaded.MeowPantry.Storage.getSaveState();
      assert.equal(diskState.slimRevision, 0);
      assert.equal(diskState.fullRevision, parse(db[1]).lastSavedAt);
      assert.equal(reloaded.MeowPantry.Storage.exportPreservedMemory(), false);
      reloaded.close();
    }
    f.w.confirm = () => true;
    f.el('rereadStorageBtn').click();
    await settle();
    assert.equal(f.storage.isSessionProtected(), true, 'an unreadable reread keeps the full memory');
    assert.equal(f.state.items[0].images[0], originalPhoto);
    f.idb('abort');
    assert.equal((await retry(f.storage)).outcome, 'blocked',
      'a failed reread cannot restore write permission from stale in-memory data');
    assert.deepEqual([...f.env.local], local);
    assert.deepEqual(await readDb(f.env.db), db);
    f.idb('ok');
    f.el('rereadStorageBtn').click();
    await settle();
    assert.equal(f.storage.isSessionProtected(), false);
    assert.deepEqual(await readDb(f.env.db), db, 'a successful reread does not write memory back automatically');
    const reloaded = await boot(f.env, true);
    assert.equal(reloaded.MeowPantry.state.items[0].images[0], parse(db[0])[0].images[0]);
    reloaded.close();

    f.edit('后续修改');
    f.env.failLocalReadKey = keys.local;
    assert.equal((await saved(f.storage)).outcome, 'blocked', 'single-side success still requires the next preflight');
    assert.equal(f.storage.isSessionProtected(), true);
    assert.equal(f.state.items[0].name, '后续修改');
    delete f.env.failLocalReadKey;
    f.w.confirm = () => true;
    f.el('rereadStorageBtn').click();
    await settle();
    assert.equal(f.storage.isSessionProtected(), false);
    assert.equal(f.state.items[0].name, parse(db[0])[0].name);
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
    let heldOpen;
    f.storage.openIDB = callback => { heldOpen = callback; };
    f.edit('较早');
    const first = saved(f.storage);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof heldOpen, 'function');
    f.storage.openIDB = f.open;
    f.idb('abort');
    f.local('quota-both');
    f.edit('最新');
    assert.equal((await saved(f.storage)).outcome, 'failed');
    const newer = f.storage.getSaveState().memoryRevision;
    f.idb('ok');
    f.local('ok');
    f.open(heldOpen);
    assert.equal((await first).ok, true);
    assert.equal(f.storage.getSaveState().memoryRevision, newer);
    assert.equal(f.storage.isSessionProtected(), true);
    assert.equal(f.state.items[0].name, '最新');
    assert.equal((await retry(f.storage)).outcome, 'dual-full');
    assert.equal(parse((await readDb(f.env.db))[0])[0].name, '最新');

    const current = f.state.items[0];
    f.ui.openEditModal(current.id);
    const unit = f.el('fieldUnit');
    unit.value = '盒';
    unit.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    f.el('itemForm').requestSubmit();
    assert.match(f.el('confirmMessage').textContent, /历史记录里的单位也会一起更新/);
    const previousDb = await readDb(f.env.db);
    const previousLocal = f.env.local.get(keys.local);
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
    assert.equal(f.localCalls.filter(call => call.key === keys.local).at(-1).slim, false);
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
    assert.equal((await retry(f.storage)).outcome, 'dual-full');
    const lastComplete = f.env.local.get(keys.local);
    const dbAfterCommit = await readDb(f.env.db);
    f.edit('后续写入失败');
    f.idb('abort');
    f.local('quota-full');
    assert.equal((await saved(f.storage)).outcome, 'failed');
    assert.equal(f.env.local.get(keys.local), lastComplete);
    assert.deepEqual(await readDb(f.env.db), dbAfterCommit);
    assert.equal(f.state.items[0].name, '后续写入失败');
    assert.equal(f.state.items[0].images[0], originalPhoto);
  } finally { f.close(); }
  console.log('Local storage cannot independently commit main data');
}

async function crossRestartForkProtection() {
  const f = await fixture();
  try {
    const beforeDb = await readDb(f.env.db);
    const beforeMarker = await readCommit(f.env.db);
    const localFork = {
      items: parse(beforeDb[0]).map(item => ({ ...item, name: '来源未知的本地分叉' })),
      settings: { ...parse(beforeDb[1]), lastSavedAt: 2000, schemaVersion: 4, lsSlimMode: false },
      logs: parse(beforeDb[2]),
      stockHistory: parse(beforeDb[3])
    };
    f.env.local.set(keys.local, json(localFork));
    const beforeLocal = [...f.env.local];
    for (let restart = 0; restart < 2; restart++) {
      const window = await boot(f.env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(window.MeowPantry.Storage.isSessionProtected(), false);
        assert.equal((await saved(window.MeowPantry.Storage)).ok, false);
        assert.deepEqual(await readDb(f.env.db), beforeDb, 'the IndexedDB authority remains unchanged');
        assert.equal(await readCommit(f.env.db), beforeMarker, 'the existing marker is not advanced to bless an unknown fork');
        assert.deepEqual([...f.env.local], beforeLocal, 'the unrecognized local copy is retained byte-for-byte');
      } finally { window.close(); }
    }
  } finally { f.close(); }
  console.log('Unknown full-copy forks remain protected across restarts without rewriting either source');
}

async function committedMirrorLag() {
  const f = await fixture();
  try {
    f.edit('首个权威提交');
    assert.equal((await saved(f.storage)).outcome, 'dual-full');
    const firstMarker = parse(await readCommit(f.env.db));
    const firstLocal = parse(f.env.local.get(keys.local));
    assert.equal(firstLocal.commitId, firstMarker.commitId);
    assert.equal(firstMarker.mirrorCommitId, firstMarker.commitId);

    f.local('denied');
    f.edit('仅推进 IndexedDB');
    assert.equal((await saved(f.storage)).outcome, 'idb-full');
    const nextMarker = parse(await readCommit(f.env.db));
    assert.equal(nextMarker.parentCommitId, firstMarker.commitId);
    assert.equal(nextMarker.mirrorCommitId, firstMarker.commitId);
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
      assert.equal(protectedRestart.MeowPantry.Storage.isPhotoReadOnly(), true);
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
    assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-full' });
    const firstMarker = parse(await readCommit(f.env.db));
    const firstMirror = parse(f.env.local.get(keys.local));
    assert.equal(firstMirror.settings.lsSlimMode, true);
    assert.equal(firstMirror.items[0].images, undefined);
    assert.equal(parse((await readDb(f.env.db))[0])[0].images[0], originalPhoto);
    assert.equal(firstMirror.commitId, firstMarker.commitId);
    assert.equal(firstMarker.mirrorCommitId, firstMarker.commitId);
    assert.equal(f.state.items[0].images[0], originalPhoto, 'local compaction never mutates current memory');

    f.edit('第二次精简镜像');
    assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-full' },
      'a recognized slim mirror does not block the next save in the same page');
    const secondMarker = parse(await readCommit(f.env.db));
    const secondMirror = parse(f.env.local.get(keys.local));
    assert.equal(secondMarker.parentCommitId, firstMarker.commitId);
    assert.equal(secondMarker.mirrorCommitId, secondMarker.commitId);
    assert.equal(secondMirror.commitId, secondMarker.commitId);
    assert.equal(secondMirror.items[0].name, '第二次精简镜像');
    assert.equal(f.state.items[0].images[0], originalPhoto);
    assert.equal(parse((await readDb(f.env.db))[0])[0].images[0], originalPhoto);

    const restarted = await boot(f.env, true);
    try {
      assert.equal(restarted.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.equal(restarted.MeowPantry.state.items[0].name, '第二次精简镜像');
      assert.equal(restarted.MeowPantry.state.items[0].images.length, 1);
      assert.equal(restarted.MeowPantry.state.items[0].images[0], originalPhoto);
    } finally { restarted.close(); }
  } finally { f.close(); }
  console.log('Repeated same-session slim mirrors preserve full IndexedDB data and photos');
}

async function slimMirrorAnchorFailureProtects() {
  const f = await fixture();
  try {
    f.local('quota-full');
    f.edit('镜像标识未锚定');
    const baseOpen = f.open;
    let writeTransactions = 0;
    f.storage.openIDB = callback => baseOpen(db => callback(db && {
      transaction(name, mode) {
        if (mode === 'readwrite' && ++writeTransactions === 2) {
          throw new Error('injected mirror-anchor transaction failure');
        }
        return db.transaction(name, mode);
      }
    }));
    assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-full' });
    assert.equal(writeTransactions, 2);
    const committedDb = await readDb(f.env.db);
    const committedMarker = await readCommit(f.env.db);
    const localAfterSlim = [...f.env.local];
    assert.equal(parse(f.env.local.get(keys.local)).settings.lsSlimMode, true);
    assert.notEqual(parse(f.env.local.get(keys.local)).commitId,
      parse(committedMarker).mirrorCommitId, 'the slim mirror has no durable anchor');

    f.state.items[0].name = '不可覆盖权威数据';
    const localCalls = f.localCalls.length;
    assert.deepEqual(await saved(f.storage), { ok: false, outcome: 'blocked' });
    assert.equal(f.storage.isSessionProtected(), true);
    assert.equal(f.localCalls.length, localCalls, 'no second local write is attempted');
    assert.deepEqual([...f.env.local], localAfterSlim);
    assert.deepEqual(await readDb(f.env.db), committedDb);
    assert.equal(await readCommit(f.env.db), committedMarker);

    const restarted = await boot(f.env, true);
    try {
      assert.equal(restarted.MeowPantry.Storage.isPhotoReadOnly(), true,
        'restart cannot promote the unanchored slim mirror');
      assert.deepEqual([...f.env.local], localAfterSlim);
      assert.deepEqual(await readDb(f.env.db), committedDb);
      assert.equal(await readCommit(f.env.db), committedMarker);
    } finally { restarted.close(); }
  } finally { f.close(); }
  console.log('An unanchored same-session slim mirror is protected after transaction failure');
}

async function stalePageWithoutLocks() {
  const f = await fixture();
  const secondWindow = await boot(f.env, true);
  try {
    for (const window of [f.w, secondWindow]) {
      Object.defineProperty(window.navigator, 'locks', { configurable: true, value: undefined });
    }
    const second = secondWindow.MeowPantry.Storage;
    f.edit('无锁页面的新提交');
    assert.deepEqual(await saved(f.storage), { ok: true, outcome: 'idb-full' });
    const committed = await readDb(f.env.db);
    const marker = await readCommit(f.env.db);
    const local = [...f.env.local];
    secondWindow.MeowPantry.state.items[0].name = '无锁陈旧页面';
    const result = await saved(second);
    assert.equal(result.ok, false);
    assert.equal(result.outcome, 'blocked');
    assert.equal(second.isSessionProtected(), true);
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

    const backup = f.storage.buildBackupObject();
    backup.items = [{ ...item, id: 'restored', name: '恢复批次' }];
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
    assert.equal((await saved(f.storage)).outcome, 'dual-full');
    assert.equal(f.state.storageHealth.writeConflict, false);
  } finally { f.close(); }
  console.log('Delayed unit snapshot and in-flight restore isolate subsequent user actions');
}

async function crossPageWrites() {
  for (const mode of ['locked-fallback', 'unavailable', 'rejected', 'same-revision']) {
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
      const beforeLocal = [...env.local];
      a.MeowPantry.state.items[0].name = '页面 A';
      b.MeowPantry.state.items[0].name = '页面 B';

      if (mode === 'same-revision') {
        await new Promise(resolve => {
          const tx = env.db.transaction('kv', 'readwrite');
          const items = parse(before[0]);
          items[0].name = '外部提交';
          tx.objectStore('kv').put(json(items), keys.items);
          tx.oncomplete = resolve;
        });
        assert.equal((await saved(second)).outcome, 'blocked');
        assert.equal(parse((await readDb(env.db))[0])[0].name, '外部提交');
      } else {
        let rejectedOpens = 0;
        if (mode === 'rejected') second.openIDB = callback => { rejectedOpens++; callback(env.db); };
        for (const storage of mode === 'rejected' ? [first] : [first, second]) {
          storage.openIDB = callback => callback({
            transaction(store, access) {
              if (access === 'readwrite') throw new Error('Cannot start write transaction');
              return env.db.transaction(store, access);
            }
          });
        }
        const results = await Promise.all([saved(first), saved(second)]);
        assert.deepEqual(await readDb(env.db), before);
        if (mode === 'rejected') {
          assert.equal(rejectedOpens, 0);
          assert.deepEqual(results.map(r => r.outcome), ['failed', 'blocked']);
          assert.deepEqual([...env.local], beforeLocal);
        } else {
          assert.deepEqual(results.map(r => r.outcome), ['failed', 'failed']);
          assert.deepEqual([...env.local], beforeLocal);
          assert.equal(first.isSessionProtected(), true);
          assert.equal((await retry(first)).outcome, 'failed');
          assert.deepEqual([...env.local], beforeLocal);
          first.openIDB = callback => callback(env.db);
          assert.ok(['dual-full', 'idb-full'].includes((await retry(first)).outcome));
          assert.equal(first.isSessionProtected(), false);
          assert.equal(parse((await readDb(env.db))[0])[0].name, '页面 A');
        }
      }
      assert.equal(b.MeowPantry.state.items[0].name, '页面 B');
      assert.equal(second.isSessionProtected(), true);
      if (['same-revision', 'rejected'].includes(mode)) {
        assert.equal((await retry(second)).outcome, 'blocked');
      }
      if (mode === 'rejected') {
        assert.equal(await new Promise(resolve => second.savePreRestoreSnapshot(resolve)), false);
        assert.equal(await new Promise(resolve => second.restorePreRestoreSnapshot(resolve)), false);
        assert.deepEqual(await readDb(env.db), before);
      }
      let exported;
      second.triggerFileDownload = (_name, raw) => { exported = parse(raw); return true; };
      assert.equal(second.exportPreservedMemory(), true);
      assert.equal(exported.items[0].name, '页面 B');
      assert.ok(exported.items[0].images.length);
      assert.equal(second.isSessionProtected(), true);
    } finally {
      windows.forEach(w => w.close());
      env.db.close();
    }
  }
  console.log('Cross-page lock, unavailable lock, same-revision conflict and memory preservation passed');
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
    const snapshot = storage => new Promise(resolve => storage.savePreRestoreSnapshot(resolve));
    b.MeowPantry.state.items[0].name = '旧页未保存';
    a.MeowPantry.state.items[0].name = '新页已保存';
    assert.equal((await saved(first)).outcome, 'dual-full');
    assert.equal(await snapshot(first), true);
    const disk = await readDb(env.db);
    const local = [...env.local];
    b.dispatchEvent(new b.Event('pageshow'));
    await settle();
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

async function run() {
  await matrix();
  await safetyActions();
  await reorderedAndTransactionalSaves();
  await forbidLocalOnlyCommit();
  await crossRestartForkProtection();
  await committedMirrorLag();
  await sameSessionSlimMirrorWrites();
  await slimMirrorAnchorFailureProtects();
  await stalePageWithoutLocks();
  await failedBusinessActions();
  await pendingOperations();
  await crossPageWrites();
  await externalNotificationAndSnapshot();
}

run().catch(error => { console.error(error); process.exitCode = 1; });
