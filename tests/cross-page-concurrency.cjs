const assert = require('node:assert/strict');
const { IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, readDb, keys, itemPhotos } = require('./photo-protection.cjs');

const save = (storage, silent = false) => new Promise(resolve =>
  storage.saveToStorage(silent, (ok, outcome) => resolve({ ok, outcome })));
const snapshot = storage => new Promise(resolve => storage.savePreRestoreSnapshot(resolve));
const parse = JSON.parse;

async function waitFor(predicate, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for ' + message);
}

async function waitForWritable(window) {
  const storage = window.MeowPantry.Storage;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (storage.canMutate()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for an authoritative writable page: ' + JSON.stringify({
    health: window.MeowPantry.state.storageHealth,
    warning: window.document.getElementById('storageWriteWarning').textContent
  }));
}

async function waitForProtocol2(window) {
  const storage = window.MeowPantry.Storage;
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (storage.getVerifiedAuthority()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for verified protocol 2 authority: ' + JSON.stringify({
    health: window.MeowPantry.state.storageHealth,
    warning: window.document.getElementById('storageWriteWarning').textContent
  }));
}

async function mixedMode() {
  const env = await setup();
  env.local.delete(keys.local);
  const a = await boot(env, true);
  const first = a.MeowPantry.Storage;
  const db = await new Promise(first.openIDB);
  const initialLocal = env.local.get(keys.local);
  let mainCommitted, deliverCompletion;
  const committed = new Promise(resolve => { mainCommitted = resolve; });
  const delivery = new Promise(resolve => { deliverCompletion = resolve; });
  const transaction = db.transaction.bind(db);
  db.transaction = (names, mode) => {
    const tx = transaction(names, mode);
    if (mode === 'readwrite') {
      Object.defineProperty(tx, 'oncomplete', { set(fn) {
        tx.addEventListener('complete', () => { mainCommitted(); delivery.then(fn); });
      } });
    }
    return tx;
  };
  a.MeowPantry.state.items[0].name = '等待同步的页面';
  const firstSave = save(first);
  await committed;
  assert.equal(env.local.get(keys.local), initialLocal, 'interruption after commit leaves the prior authenticated mirror');
  const b = await boot(env, true, false, window => {
    Object.defineProperty(window.navigator, 'locks', { configurable: true, value: undefined });
  });
  await waitForWritable(b);
  assert.equal(b.MeowPantry.state.items[0].name, '等待同步的页面');
  b.MeowPantry.state.items[0].name = '无锁页面的新提交';
  b.MeowPantry.state.logs = [{ id: 'mixed-log', date: '2026-12-03', category: 'can' }];
  b.MeowPantry.state.stockHistory = [{ id: 'mixed-stock', action: 'adjust' }];
  const secondSave = await save(b.MeowPantry.Storage, true);
  assert.equal(secondSave.ok, true);
  assert.ok(['idb-full', 'idb-with-reference'].includes(secondSave.outcome));
  const secondAuthority = b.MeowPantry.Storage.getVerifiedAuthority();
  const secondMirror = env.local.get(keys.local);
  if (secondSave.outcome === 'idb-with-reference') {
    assert.equal(JSON.parse(secondMirror).commitId, secondAuthority.commitId,
      'a published reference mirror authenticates its own committed authority');
  } else {
    assert.equal(secondMirror, initialLocal, 'the no-lock commit does not publish an unauthenticated mirror');
  }
  a.MeowPantry.state.items[0].name = '提交后出现的本页草稿';
  a.dispatchEvent(new a.Event('pageshow'));
  deliverCompletion();
  const firstResult = await firstSave;
  assert.equal(firstResult.ok, true);
  assert.ok(['idb-full', 'idb-with-reference'].includes(firstResult.outcome));
  const durable = await readDb(env.db);
  assert.equal(first.isSessionProtected(), true, 'handing off a commit does not make a later draft durable');
  assert.equal(a.MeowPantry.state.items[0].name, '提交后出现的本页草稿');
  let preserved;
  first.triggerFileDownload = (_name, body) => { preserved = parse(body); return true; };
  assert.equal(await first.exportPreservedMemory(), true);
  assert.equal(preserved.items[0].name, '提交后出现的本页草稿');
  assert.deepEqual(await readDb(env.db), durable);
  for (let i = 0; i < 2; i++) {
    const restarted = await boot(env, true);
    assert.equal(restarted.MeowPantry.Storage.canMutate(), true);
    assert.equal(restarted.MeowPantry.Storage.getVerifiedAuthority().status, 'protocol2-ready');
    assert.equal(restarted.MeowPantry.Storage.getVerifiedAuthority().commitId, secondAuthority.commitId,
      'a stale mirror cannot replace the later no-lock authority');
    assert.equal(restarted.MeowPantry.state.items[0].name, '无锁页面的新提交');
    assert.equal(restarted.MeowPantry.state.logs[0].id, 'mixed-log');
    assert.equal(restarted.MeowPantry.state.stockHistory[0].id, 'mixed-stock');
    assert.equal((await itemPhotos(restarted, restarted.MeowPantry.state.items[0])).length, 1);
    assert.deepEqual(await readDb(env.db), durable);
    restarted.close();
  }
  b.close();
  a.close();
  env.db.close();
}

async function atomicRestoreAndSnapshots() {
  const env = await setup();
  env.local.delete(keys.local);
  const bootstrap = await boot(env, true);
  await waitForWritable(bootstrap);
  assert.equal((await save(bootstrap.MeowPantry.Storage)).ok, true,
    'establish the legacy commit marker before protocol 2 startup migration');
  bootstrap.close();
  const a = await boot(env, true);
  const first = a.MeowPantry.Storage;
  await waitForProtocol2(a);
  await waitForWritable(a);
  const b = await boot(env, true);
  const second = b.MeowPantry.Storage;
  await Promise.all([waitForProtocol2(a), waitForProtocol2(b)]);
  await Promise.all([waitForWritable(a), waitForWritable(b)]);
  const shown = second.captureConfirmation();
  const firstSnapshot = await snapshot(first);
  assert.equal(firstSnapshot, true, JSON.stringify({
    health: a.MeowPantry.state.storageHealth,
    warning: a.document.getElementById('storageWriteWarning').textContent,
    saveState: first.getSaveState(),
    writable: first.canMutate(),
    verified: Boolean(first.getVerifiedAuthority()),
    secondWritable: second.canMutate()
  }));
  const next = await readDb(env.db);
  assert.equal(await snapshot(second), false, 'a stale page cannot independently advance the recovery point');
  assert.equal(await new Promise(resolve => second.restorePreRestoreSnapshot(resolve, shown)), false);
  assert.deepEqual(await readDb(env.db), next);

  const exported = await first.buildBackupObject();
  exported.items[0].name = '不应落盘的导入';
  const receipt = first.validateAndParseBackup(JSON.stringify(exported));
  const mirrors = [...env.local];
  const put = IDBObjectStore.prototype.put;
  let snapshotQueued = false;
  try {
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === keys.snapshot) snapshotQueued = true;
      if (key === keys.commit) throw new Error('injected protocol 2 commit marker write error');
      return put.call(this, value, key);
    };
    assert.equal(await new Promise(resolve => first.applyBackupData(receipt, false, resolve)), false);
  } finally { IDBObjectStore.prototype.put = put; }
  assert.equal(snapshotQueued, true, 'fault happens after the replacement recovery point is queued');
  assert.deepEqual(await readDb(env.db), next);
  assert.deepEqual([...env.local], mirrors);
  assert.notEqual(a.MeowPantry.state.items[0].name, '不应落盘的导入');

  a.MeowPantry.state.items[0].name = '新提交';
  assert.equal((await save(first)).ok, true);
  b.dispatchEvent(new b.Event('pageshow'));
  await waitFor(
    () => b.MeowPantry.state.items[0].name === '新提交' || b.MeowPantry.state.storageHealth.writeConflict,
    'protocol 2 authority refresh after pageshow'
  );
  assert.equal(b.MeowPantry.state.items[0].name, '新提交',
    'a protocol 2 page reloads the newly verified authority instead of remaining on stale memory');
  assert.equal(second.isSessionProtected(), false);
  assert.equal(second.canMutate(), true);
  a.close();
  b.close();
  env.db.close();
}

async function lockDeadline() {
  const env = await setup();
  env.local.delete(keys.local);
  const window = await boot(env, true);
  const { Storage: storage, state } = window.MeowPantry;
  const durable = await readDb(env.db);
  const mirrors = [...env.local];
  let late, signal;
  Object.defineProperty(window.navigator, 'locks', { configurable: true, value: {
    request(_name, options, callback) {
      late = callback;
      signal = options.signal;
      return new Promise(() => {});
    }
  }});
  const setTimeout = window.setTimeout;
  window.setTimeout = (fn, delay) => setTimeout(fn, delay === 10000 ? 1 : delay);
  state.items[0].name = '等待锁的草稿';
  assert.deepEqual(await save(storage), { ok: false, outcome: 'blocked' });
  assert.equal(signal.aborted, true);
  await late({ mode: 'exclusive' });
  assert.deepEqual(await readDb(env.db), durable);
  assert.deepEqual([...env.local], mirrors);
  assert.equal(state.items[0].name, '等待锁的草稿');
  assert.equal(storage.isSessionProtected(), true);
  window.close();
  env.db.close();
}

async function recoveryRetryAndDownloadHandoff() {
  const env = await setup();
  env.local.delete(keys.local);
  const window = await boot(env, true);
  const { Storage: storage, state } = window.MeowPantry;
  const durable = await readDb(env.db);
  const mirrors = [...env.local];
  const locks = window.navigator.locks;
  let holding = false;
  let downloadReturned = false;
  let handoffFinished = false;
  Object.defineProperty(window.navigator, 'locks', { configurable: true, value: {
    request(name, options, run) {
      const isHandoff = downloadReturned;
      return locks.request(name, options, async lock => {
        holding = true;
        try { return await run(lock); }
        finally {
          holding = false;
          if (isHandoff) handoffFinished = true;
        }
      });
    }
  }});
  storage.triggerFileDownload = (_name, body) => {
    assert.equal(holding, false, 'download handoff is outside the writer lock');
    assert.equal(parse(body).items[0].id, state.items[0].id);
    state.settings.profileName = '导出期间修改的设置';
    downloadReturned = true;
    return true;
  };
  const [exported, exportToken] = await new Promise(resolve => storage.exportJsonBackup(
    (ok, token) => resolve([ok, token])));
  assert.equal(exported, true);
  assert.ok(exportToken);
  assert.equal(await new Promise(resolve => storage.confirmBackupExport(exportToken, resolve)), false,
    'a changed draft must reject the explicit backup metadata handoff');
  await waitFor(() => handoffFinished, 'export metadata handoff to finish');
  assert.deepEqual(await readDb(env.db), durable, 'a stale handoff cannot update backup metadata');
  assert.deepEqual([...env.local], mirrors);
  assert.equal(state.settings.profileName, '导出期间修改的设置');

  const el = id => window.document.getElementById(id);
  el('clearAllDataBtn').click();
  const originalSave = storage.saveToStorage;
  let resolveSave;
  const finished = new Promise(resolve => { resolveSave = resolve; });
  storage.saveToStorage = (silent, done, options) => originalSave(silent, (...args) => {
    done(...args);
    resolveSave(args);
  }, options);
  const add = IDBObjectStore.prototype.add;
  const put = IDBObjectStore.prototype.put;
  let recoveryPointWritten = false;
  try {
    IDBObjectStore.prototype.add = function (value, key) {
      if (recoveryPointWritten && typeof key === 'string' && key.startsWith('mp2/')) {
        throw new Error('injected clear main write failure');
      }
      return add.call(this, value, key);
    };
    IDBObjectStore.prototype.put = function (value, key) {
      if (key === keys.snapshot) recoveryPointWritten = true;
      return put.call(this, value, key);
    };
    el('confirmOkBtn').click();
    assert.equal((await finished)[0], false);
  } finally {
    IDBObjectStore.prototype.add = add;
    IDBObjectStore.prototype.put = put;
  }
  const afterClear = await readDb(env.db);
  assert.deepEqual(afterClear.slice(0, 4), durable.slice(0, 4));
  assert.equal(parse(afterClear[4]).items[0].id, parse(durable[0])[0].id,
    'the independent clear recovery point contains the pre-clear data');
  assert.equal(await new Promise(resolve => storage.retryFullSave(resolve)), false);
  assert.deepEqual(await readDb(env.db), afterClear, 'ordinary retry cannot bypass the recovery point');
  assert.equal(el('retryFullSaveBtn').hidden, true);
  window.close();
  env.db.close();
}

// http 地址没有 Web Locks：同一页连着保存，要排队写入，不能把自己误判成别的页面
async function overlappingSaves() {
  const env = await setup();
  env.local.delete(keys.local);
  const window = await boot(env, true);
  await waitForWritable(window);
  const { state, Storage: storage } = window.MeowPantry;
  Object.defineProperty(window.navigator, 'locks', { configurable: true, value: undefined });
  let alarms = 0;
  const watch = setInterval(() => { if (storage.isSessionProtected()) alarms++; }, 0);
  const saves = ['第一次', '第二次', '第三次'].map(name => {
    state.items[0].name = name;
    assert.equal(storage.canMutate(), true);
    return save(storage);
  });
  const results = await Promise.all(saves);
  clearInterval(watch);
  assert.deepEqual(results.map(result => result.ok), [true, true, true]);
  assert.equal(alarms, 0, '排队期间不报保存失败');
  assert.equal(state.storageHealth.writeConflict, false);
  assert.equal(storage.canMutate(), true);
  window.close();
  const restarted = await boot(env, true);
  assert.equal(restarted.MeowPantry.state.items[0].name, '第三次');
  restarted.close();
  env.db.close();
}

// iPhone 切到后台会中断写到一半的保存：自己再写一次，不报失败，也不丢后面排队的修改
async function interruptedSaves() {
  const env = await setup();
  env.local.delete(keys.local);
  const window = await boot(env, true);
  await waitForWritable(window);
  Object.defineProperty(window.navigator, 'locks', { configurable: true, value: undefined });
  Object.defineProperty(window.document, 'hidden', { configurable: true, writable: true, value: false });
  const { state, Storage: storage } = window.MeowPantry;
  const add = IDBObjectStore.prototype.add;
  const interrupt = times => {
    let left = times;
    IDBObjectStore.prototype.add = function (value, key) {
      if (left > 0 && typeof key === 'string' && key.startsWith('mp2/')) {
        left--;
        throw new DOMException('Attempt to see if key exists in objectstore without an in-progress transaction', 'UnknownError');
      }
      return add.call(this, value, key);
    };
    return () => left;
  };
  try {
    const remaining = interrupt(1);
    let alarms = 0;
    const watch = setInterval(() => { if (storage.isSessionProtected()) alarms++; }, 0);
    state.items[0].name = '被中断的修改';
    const first = save(storage);
    state.items[0].name = '后面排队的修改';
    const second = save(storage);
    assert.deepEqual((await Promise.all([first, second])).map(result => result.ok), [true, true]);
    clearInterval(watch);
    assert.equal(remaining(), 0, '确实中断过一次');
    assert.equal(alarms, 0, '自己重试时不报失败');

    // 一直写不进去：照旧进入保护，数据留在页面里，手动重试能存上
    interrupt(99);
    state.items[0].name = '一直写不进去的修改';
    assert.deepEqual(await save(storage), { ok: false, outcome: 'failed' });
    assert.equal(storage.isSessionProtected(), true);
    assert.equal(state.storageHealth.writeConflict, false);
    assert.match(window.document.getElementById('storageWriteWarning').textContent, /写入被系统中断/);
  } finally {
    IDBObjectStore.prototype.add = add;
  }
  assert.equal(await new Promise(resolve => storage.retryFullSave(resolve)), true);
  assert.equal(storage.isSessionProtected(), false);

  // 其实写成了、只是没收到结果：认得出来，不会误判成别的页面改过
  const db = await new Promise(storage.openIDB), transaction = db.transaction.bind(db);
  let lost = 1;
  db.transaction = (names, mode) => {
    const tx = transaction(names, mode);
    if (mode === 'readwrite' && lost) {
      lost--;
      Object.defineProperty(tx, 'oncomplete', { set() { tx.addEventListener('complete', () => tx.lostResult()); } });
      Object.defineProperty(tx, 'onabort', { set(fn) { tx.lostResult = fn; } });
      window.document.hidden = true;
      window.document.dispatchEvent(new window.Event('visibilitychange'));
      window.document.hidden = false;
      window.document.dispatchEvent(new window.Event('visibilitychange'));
    }
    return tx;
  };
  state.items[0].name = '写成了但没收到结果';
  assert.equal((await save(storage)).ok, true);
  assert.equal(lost, 0);
  assert.equal(state.storageHealth.writeConflict, false);
  state.items[0].name = '之后照常能存';
  assert.equal((await save(storage)).ok, true);
  window.close();
  const restarted = await boot(env, true);
  assert.equal(restarted.MeowPantry.state.items[0].name, '之后照常能存');
  restarted.close();
  env.db.close();
}

(async () => {
  await mixedMode();
  await overlappingSaves();
  await interruptedSaves();
  await atomicRestoreAndSnapshots();
  await lockDeadline();
  await recoveryRetryAndDownloadHandoff();
  console.log('Cross-page mirror fence, atomic restore, snapshot baseline, activation and lock deadline pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
