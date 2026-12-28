// Run from the repository root with: npm test
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { itemPhotos } = require('./photo-protection.cjs');
const installPhotoRuntime = require('./photo-runtime.cjs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const {webcrypto} = require('node:crypto');

// Default UI scenarios use a Tokyo daytime fixture. Boundary cases override the window clock below.
process.env.TZ = 'Asia/Tokyo';
const startedAt = performance.now();
const fixtureTime = Date.parse('2026-12-02T12:00:00+09:00');
const fixtureNow = () => fixtureTime + Math.floor(performance.now() - startedAt);

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = Array.from(html.matchAll(/<script src="\.\/(js\/[^?]+)/g), ([, file]) => file);
const db = new IDBFactory();
let writeLock = Promise.resolve();
const boot = (localEntries = []) => {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { throw error; });
  const { window } = new JSDOM(html, { url: 'https://test.example', runScripts: 'outside-only', virtualConsole });
  installPhotoRuntime(window);
  window.structuredClone = structuredClone;
  Object.defineProperty(window.crypto, 'subtle', {value: webcrypto.subtle, configurable: true});
  window.loadAuthorityModule = () => import('../js/protocol2-authority.mjs');
  window.loadProtocol2Writer = async () => {
    const writer = await import('../js/protocol2-writer.mjs');
    const adapt = publication => ({
      ...publication,
      rootEntries: publication.rootEntries.map(([key, bytes]) => [key, new window.Uint8Array(bytes)])
    });
    return {
      ...writer,
      createProtocol2Publication: (source, marker, raw) =>
        writer.createProtocol2Publication(structuredClone(source), marker, structuredClone(raw)).then(adapt),
      createProtocol2Commit: (source, previous, evidence, options) =>
        writer.createProtocol2Commit(structuredClone(source), structuredClone(previous),
          structuredClone(evidence), structuredClone(options)).then(adapt)
    };
  };
  const WindowDate = window.Date;
  window.Date = class extends WindowDate {
    constructor(...args) { super(...(args.length ? args : [fixtureNow()])); }
    static now() { return fixtureNow(); }
  };
  window.addEventListener('unhandledrejection', event => { throw event.reason; });
  // Existing storage fault fixtures exercise the branch with a granted Web Lock.
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: {
      request(_name, _options, run) {
        const result = writeLock.then(() => run({ mode: 'exclusive' }));
        writeLock = result.catch(() => {});
        return result;
      }
    }
  });
  Object.defineProperty(window, 'indexedDB', { value: db });
  window.scrollTo = () => {};
  for (const [key, value] of localEntries) window.localStorage.setItem(key, value);
  let markReady;
  window.__appReady = new Promise(resolve => { markReady = resolve; });
  const storageSource = fs.readFileSync(path.join(root, 'js/storage.js'), 'utf8')
    .replace("import('./protocol2-authority.mjs')", 'global.loadAuthorityModule()');
  for (const file of scripts) {
    if (file === 'js/app.js') {
      window.MeowPantry.state.activeTab = 'daily';
      const loadFromStorage = window.MeowPantry.Storage.loadFromStorage;
      window.MeowPantry.Storage.loadFromStorage = (done, options) => loadFromStorage(() => {
        if (typeof done === 'function') done();
        markReady();
      }, options);
    }
    window.eval(file === 'js/storage.js' ? storageSource : fs.readFileSync(path.join(root, file), 'utf8'));
  }
  return window;
};
const json = value => JSON.parse(JSON.stringify(value, (_key, row) => {
  if (!row || !Array.isArray(row.photoIds) || row.photoIds.length) return row;
  const { photoIds, ...metadata } = row;
  return { ...metadata, images: [] };
}));
const pass = number => console.log('T' + String(number).padStart(2, '0') + ' pass');

async function run() {
  const w = boot();
  await w.__appReady;
  const { Domain: domain, Utils: utils, Storage: storage, UI: ui, state } = w.MeowPantry;
  await waitForWritable(storage);
  const toastHistory = [];
  const showToast = ui.showToast;
  ui.showToast = function (message, ...args) {
    toastHistory.push(String(message));
    return showToast.call(this, message, ...args);
  };
  const pendingSaves = new Set();
  const pendingSnapshots = new Set();
  const originalSaveForSettling = storage.saveToStorage;
  const originalSnapshotForSettling = storage.savePreRestoreSnapshot;
  storage.saveToStorage = function (silent, callback, options) {
    let resolve;
    const completion = new Promise(done => { resolve = done; });
    pendingSaves.add(completion);
    const finish = (...args) => {
      try {
        if (typeof callback === 'function') callback.apply(this, args);
      } finally {
        pendingSaves.delete(completion);
        resolve(args);
      }
    };
    return originalSaveForSettling.call(this, silent, finish, options);
  };
  storage.savePreRestoreSnapshot = function (callback, options) {
    let resolve;
    const completion = new Promise(done => { resolve = done; });
    pendingSnapshots.add(completion);
    const finish = (...args) => {
      try {
        if (typeof callback === 'function') callback.apply(this, args);
      } finally {
        pendingSnapshots.delete(completion);
        resolve(args);
      }
    };
    return originalSnapshotForSettling.call(this, finish, options);
  };
  const settle = async () => {
    while (pendingSaves.size || pendingSnapshots.size) {
      const results = await Promise.all(Array.from(pendingSaves).concat(Array.from(pendingSnapshots)));
      for (const result of results) assert.equal(result[0], true,
        'the pending storage write must commit: ' + JSON.stringify(result));
    }
  };
  const waitForToast = async (startIndex, pattern) => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const message = toastHistory.slice(startIndex).find(value => pattern.test(value));
      if (message) return message;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail(`Timed out waiting for toast matching ${pattern}`);
  };
  const today = utils.getTodayStr();
  const yesterday = utils.shiftDaysFromToday(-1);
  const el = id => w.document.getElementById(id);
  /** 取出「批次详情 / 核销记录」弹窗里的卡片，再关掉弹窗。 */
  const takeSheet = () => {
    const holder = w.document.createElement('div');
    holder.innerHTML = el('pantryDetailBody').innerHTML;
    w.MeowPantry.UI.closePantryDetail();
    return holder;
  };
  const batchDetail = id => { w.MeowPantry.UI.openPantryBatch(id); return takeSheet(); };
  const set = (id, value) => {
    el(id).value = value;
    if (id === 'feedAmountInput') el(id).dispatchEvent(new w.Event('input', { bubbles: true }));
    el(id).dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  const make = (id, quantity, unit = '杯', extra = {}) => domain.sanitizeItem({
    id, quantity, unit, category: 'can', brand: '测试牌', name: id, expDate: '2099-01-01', ...extra
  });
  const mixed = () => make('mix', 2, '杯', {
    unit_net_weight_g: 50,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 2 },
    flavors: [
      { id: 'chicken', name: '鸡', perPack: 1, quantity: 1, spec: '50g' },
      { id: 'fish', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  function reset(...items) {
    state.items = items;
    state.logs = [];
    state.stockHistory = [];
    state.statusFilter = 'in_stock';
    state.searchQuery = '';
    renderEveryTab();
  }
  function renderEveryTab(options) {
    ui.renderAll(options);
    renderHiddenTabs();
  }
  // Fixtures assert across tabs; render the tabs that renderAll left stale, then restore the active tab.
  function renderHiddenTabs() {
    const active = state.activeTab;
    ['pantry', 'daily', 'stats', 'settings'].forEach(tab => ui.switchTab(tab));
    ui.switchTab(active);
  }
  const save = () => new Promise(resolve => storage.saveToStorage(false, resolve));
  const persistFixture = async () => {
    await settle();
    const result = storage.isSessionProtected()
      ? await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })))
      : { ok: await new Promise(resolve => storage.saveToStorage(true, resolve)) };
    assert.equal(result.ok, true, JSON.stringify({
      message: 'synthetic fixture must be fully committed before UI interaction',
      result,
      saveState: storage.getSaveState(),
      writable: storage.canMutate()
    }));
    assert.equal(storage.canMutate(), true);
  };
  async function waitForWritable(storageApi) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (storageApi.canMutate()) return;
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    assert.fail('Timed out waiting for authoritative storage migration: ' +
      JSON.stringify({health: w.MeowPantry.state.storageHealth,
        warning: w.document.getElementById('storageWriteWarning').textContent}));
  }
  const backup = async () => json(await storage.buildBackupObject());
  const restore = (data, merge = true) => new Promise(resolve => {
    const validated = storage.validateAndParseBackup(JSON.stringify(data));
    assert.ok(validated.ok, validated.error);
    storage.applyBackupData(validated, merge, (ok, error) => resolve({ ok, error }));
  });
  const byId = id => state.items.find(item => item.id === id);
  async function persisted(check) {
    const reopened = boot(Object.keys(w.localStorage).map(key => [key, w.localStorage.getItem(key)]));
    await reopened.__appReady;
    await waitForWritable(reopened.MeowPantry.Storage);
    await check(reopened.MeowPantry.state, reopened);
    reopened.close();
  }
  async function clearSamplesAndWait() {
    const saveToStorage = storage.saveToStorage;
    let complete;
    const saved = new Promise(resolve => { complete = resolve; });
    storage.saveToStorage = function (silent, callback, options) {
      return saveToStorage.call(this, silent, function () {
        const result = Array.from(arguments);
        if (typeof callback === 'function') callback.apply(this, arguments);
        complete(result);
      }, options);
    };
    try {
      el('clearSamplesBtn').click();
      const result = await saved;
      assert.equal(result[0], true, 'sample removal save must commit before persisted reread');
    } finally {
      storage.saveToStorage = saveToStorage;
    }
  }
  function feed(item, amount, options = {}) {
    ui.openFeedModal(item.id, options.date || today);
    if (options.flavor) set('feedFlavorSelect', options.flavor);
    set('feedAmountInput', amount);
    if (el('feedDeductStock').checked !== (options.deduct !== false)) el('feedDeductStock').click();
    let preview = el('feedSplitAutoInfo').textContent;
    el('feedForm').requestSubmit();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view') && el('confirmOkBtn').textContent === '仍然保存') {
      el('confirmOkBtn').click();
    }
    return preview;
  }
  async function undo(log) {
    state.selectedLogDate = log.date;
    ui.renderDailyView();
    const deleteButton = w.document.querySelector('[data-del-log="' + log.id + '"]');
    assert.ok(deleteButton, JSON.stringify({log, selectedLogDate: state.selectedLogDate,
      logs: state.logs, timeline: el('dailyFeedTimeline').innerHTML}));
    deleteButton.click();
    assert.ok(el('confirmModalBackdrop').classList.contains('confirm-delete-log'));
    assert.equal(el('confirmTitle').textContent, '删除这条记录？');
    assert.equal(el('confirmOkBtn').textContent, '删除');
    assert.ok(el('deleteLogAmount').textContent);
    assert.equal(el('confirmExtraCheckbox').checked, Boolean(log.itemId && (log.flavorChange || log.deductedUnit || log.deductedFrac)));
    el('confirmOkBtn').click();
    await settle();
  }

  let item = mixed();
  reset(item);
  assert.ok(await save());
  const older = (await backup());
  feed(item, '1杯', { flavor: 'chicken' });
  await settle();
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === 'mix').quantity, 1);
    assert.equal(s.logs.length, 1);
  });
  pass(1);

  assert.ok((await restore(older)).ok);
  assert.equal(byId('mix').quantity, 1);
  await persisted(s => assert.equal(s.items.find(row => row.id === 'mix').quantity, 1));
  pass(2);

  const after = (await backup());
  assert.ok((await restore(older)).ok);
  assert.equal(byId('mix').quantity, 1);
  assert.ok((await restore(after)).ok);
  assert.equal(state.logs.length, 1);
  assert.equal(state.stockHistory.length, after.stockHistory.length);
  pass(4);
  pass(5);

  const beforeConflict = (await backup());
  const conflict = json(after);
  conflict.items.push(make('unrelated', 1));
  conflict.logs[0].flavorChange.revision = 'different';
  const rejected = await restore(conflict);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /取消/);
  assert.deepEqual(json(state.items), beforeConflict.items);
  await persisted(s => assert.ok(!s.items.some(row => row.id === 'unrelated')));
  const idless = await restore([{ name: '旧批次', quantity: 1 }]);
  assert.equal(idless.ok, false);
  assert.match(idless.error, /ID/);
  assert.ok((await restore([{ id: 'legacy', quantity: 1, unit: '袋' }])).ok);
  const originalOpen = storage.openIDB;
  storage.openIDB = callback => callback(null);
  assert.equal((await restore([{ id: 'not-written', quantity: 1 }])).ok, false);
  storage.openIDB = originalOpen;
  assert.equal(byId('not-written'), undefined);
  assert.equal(storage.isPhotoReadOnly(), true, 'a failed main-store read keeps protection latched');
  const beforeRetry = Object.entries(w.localStorage);
  await new Promise(resolve => storage.loadFromStorage(resolve, { retry: true }));
  assert.equal(storage.isPhotoReadOnly(), false, 'editing resumes only after a complete reread');
  assert.deepEqual(Object.entries(w.localStorage), beforeRetry, 'rereading does not automatically write back');
  pass(6);

  await undo(state.logs[0]);
  assert.equal(byId('mix').quantity, 2);
  assert.equal(state.logs.length, 0);
  await persisted(s => assert.equal(s.items.find(row => row.id === 'mix').flavors[0].quantity, 1));
  pass(3);

  let bag;
  for (const [number, amount] of [[7, '半袋'], [8, '1/2袋']]) {
    bag = make('bag', 2, '袋', { category: 'treat' });
    reset(bag);
    assert.match(feed(bag, amount), /新开封的这份扣 0\.5 袋/);
    assert.equal(bag.quantity, 2);
    assert.equal(bag.openRemainFraction, 0.5);
    assert.equal(state.logs[0].amount, amount);
    assert.equal(state.stockHistory[0].afterQty, 2);
    await settle();
    await persisted(s => assert.equal(s.items[0].openRemainFraction, 0.5));
    pass(number);
  }
  item = make('can', 1, '罐');
  reset(item);
  feed(item, '1/4罐');
  assert.equal(item.openRemainFraction, 0.75);
  pass(9);

  item = make('wet', 1, '杯', { spec: '规格备注', unit_net_weight_g: 50 });
  reset(item);
  feed(item, '46g');
  assert.equal(item.quantity, 1);
  assert.ok(Math.abs(item.openRemainFraction * 50 - 4) < 1e-10);
  await settle();
  await persisted(s => assert.ok(Math.abs(s.items[0].openRemainFraction * 50 - 4) < 1e-10));
  pass(10);
  assert.match(feed(item, '4g'), /扣4g，余4g → 0g/);
  assert.equal(item.quantity, 1);
  assert.match(el('confirmTitle').textContent, /这杯已用完，是否核销/);
  el('confirmOkBtn').click();
  assert.equal(item.quantity, 0);
  pass(11);
  // Reopen through the saved receipt, then undo the earlier partial operation in order.
  await settle();
  await new Promise(resolve => storage.loadFromStorage(resolve));
  item = byId('wet');
  await undo(state.logs[0]);
  assert.equal(item.quantity, 1);
  assert.ok(Math.abs(item.openRemainFraction * 50 - 4) < 1e-10);
  pass(16);
  await undo(state.logs[0]);
  assert.equal(item.openRemainFraction, 0);
  assert.equal(item.isOpened, false);
  assert.equal(item.openedDate, '');
  await settle();
  await persisted(s => { assert.equal(s.items[0].quantity, 1); assert.equal(s.logs.length, 0); });
  pass(15);

  item = mixed();
  reset(item);
  feed(item, '46g', { flavor: 'chicken' });
  assert.ok(Math.abs(item.flavors[0].openRemainFraction * 50 - 4) < 1e-10);
  assert.equal(item.flavors[1].openRemainFraction, 0);
  pass(12);
  assert.match(feed(item, '5g', { flavor: 'chicken' }), /没有足够的新杯/);
  assert.equal(state.logs.length, 2);
  pass(13);
  reset(bag);
  assert.match(feed(bag, '未知'), /有效的正数份量/);
  assert.equal(bag.quantity, 2);
  assert.equal(state.logs.length, 0);
  assert.match(el('feedAmountError').textContent, /有效的正数份量/);
  pass(14);

  const compatible = make('cup', 2);
  const unsupported = make('grams', 100, 'g');
  reset(bag, compatible, unsupported);
  ui.openFeedModal(bag.id, today);
  assert.equal(el('feedDeductStock').checked, true);
  el('feedDeductStock').click();
  set('feedDateInput', yesterday);
  assert.equal(el('feedDeductStock').checked, false);
  pass(17);
  set('feedDateInput', today);
  el('feedDeductStock').click();
  el('feedDeductStock').click();
  set('feedStockSelect', compatible.id);
  assert.equal(el('feedDeductStock').checked, false);
  pass(18);
  set('feedStockSelect', unsupported.id);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedDeductStock').checked, false);
  pass(19);
  feed(compatible, '1杯', { date: yesterday, deduct: false });
  assert.equal(compatible.quantity, 2);
  assert.equal(state.logs[0].deductedUnit, 0);
  assert.equal(state.stockHistory.length, 1);
  assert.equal(state.stockHistory[0].action, 'open');
  await settle();
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === 'cup').quantity, 2);
    assert.equal(s.logs[0].date, yesterday);
    assert.equal(s.stockHistory.length, 1);
  });
  pass(20);

  const automaticBatch = make('auto-deduction', 2, '杯', { unit_net_weight_g: 100 });
  reset(automaticBatch);
  ui.openFeedModal(automaticBatch.id, today);
  assert.equal(el('feedDeductStock').checked, true);
  set('feedAmountInput', '25g');
  assert.equal(el('feedSplitAutoInfo').textContent, '开封新杯，扣25g，余200g → 175g');
  el('feedDeductStock').click();
  assert.equal(el('feedSplitAutoInfo').textContent, '仅记录喂食，库存和开封余量保持原样');
  el('feedAmountInput').dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '1/3杯');
  assert.equal(el('feedDeductStock').checked, false);
  el('feedDeductStock').click();
  set('feedAmountInput', '');
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedSplitAutoInfo').textContent, '请填写份量或选择快捷份量');
  set('feedAmountInput', '未知');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '半杯');
  assert.equal(el('feedDeductStock').checked, true);
  el('feedAutoOpen').click();
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '25g');
  assert.equal(el('feedAutoOpen').checked, true);
  assert.equal(el('feedDeductStock').checked, true);
  set('feedDateInput', yesterday);
  set('feedAmountInput', '半杯');
  assert.equal(el('feedDeductStock').checked, false);
  el('feedDeductStock').click();
  assert.equal(el('feedDeductStock').checked, true);
  set('feedAmountInput', '25g');
  assert.equal(el('feedDeductStock').checked, true);
  set('feedDateInput', today);
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(automaticBatch.openRemainFraction, 0.75);
  assert.match(el('toastEl').textContent, /已记录 auto-deduction 25g.*撤销/);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(state.logs.length, 0);
  assert.equal(automaticBatch.quantity, 2);
  assert.equal(automaticBatch.isOpened, false);
  await persisted(s => {
    assert.equal(s.logs.length, 0);
    assert.equal(s.items.find(row => row.id === automaticBatch.id).isOpened, false);
  });

  const openingMix = mixed();
  reset(openingMix);
  ui.openFeedModal(openingMix.id, yesterday);
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  set('feedFlavorSelect', 'chicken');
  const yesterdayLabel = yesterday.slice(0, 4) === today.slice(0, 4) ? yesterday.slice(5) : yesterday;
  assert.equal(el('feedAutoOpenTitle').textContent, '同时记为 ' + yesterdayLabel + ' 开封（鸡）');
  const priorYearDate = (Number(today.slice(0, 4)) - 1) + '-12-31';
  set('feedDateInput', priorYearDate);
  assert.equal(el('feedAutoOpenTitle').textContent, '同时记为 ' + priorYearDate + ' 开封（鸡）');
  set('feedDateInput', yesterday);
  assert.equal(el('feedAutoOpen').checked, true);
  set('feedAmountInput', '半杯');
  el('feedDeductStock').click();
  assert.equal(el('feedSplitAutoInfo').textContent, '开封新杯，【鸡】扣25g，余50g → 25g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(openingMix.flavors[0].openedDate, yesterday);
  assert.equal(openingMix.flavors[0].openRemainFraction, 0.5);
  assert.match(el('toastEl').textContent, /已记录.*撤销/);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(openingMix.flavors[0].openedDate, '');
  assert.equal(openingMix.flavors[0].openRemainFraction, 0);
  assert.equal(state.logs.length, 0);

  const sharedMix = mixed();
  sharedMix.purchasePackaging.seal = 'shared';
  reset(sharedMix);
  feed(sharedMix, '半杯', { flavor: 'chicken' });
  await settle();
  assert.equal(sharedMix.isOpened, true);
  assert.equal(sharedMix.openedDate, today);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(sharedMix.isOpened, false);
  assert.equal(sharedMix.openedDate, '');
  assert.equal(sharedMix.flavors[0].openRemainFraction, 0);

  const alreadyOpen = make('already-open', 2, '杯', { isOpened: true, openedDate: yesterday, openRemainFraction: 0.4 });
  reset(alreadyOpen);
  ui.openFeedModal(alreadyOpen.id, today);
  assert.ok(!el('feedReopenLink').classList.contains('hidden-view'));
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  assert.equal(el('feedReopenLink').textContent, '换新杯了？记录开封 ›');
  el('feedReopenLink').click();
  assert.match(el('toastEl').textContent, /请填写超过当前开封余量/);
  set('feedAmountInput', '半杯');
  assert.ok(!el('feedAutoOpenBox').classList.contains('hidden-view'));
  assert.equal(el('feedAutoOpenHelp').textContent, '上一杯还剩 0.4杯，将先用完再开新的');
  assert.equal(el('feedAutoOpen').disabled, false);
  assert.equal(el('feedAutoOpen').checked, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '上一杯剩 0.4杯 将用完，再开新杯扣 0.1杯');
  assert.equal(alreadyOpen.openRemainFraction, 0.4);
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(alreadyOpen.quantity, 1);
  assert.equal(alreadyOpen.openedDate, today);
  assert.ok(Math.abs(alreadyOpen.openRemainFraction - 0.9) < 1e-12);
  assert.ok(domain.validatePortionReceipt(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(alreadyOpen.quantity, 2);
  assert.equal(alreadyOpen.openedDate, yesterday);
  assert.equal(alreadyOpen.openRemainFraction, 0.4);
  const empty = make('empty-opening', 0);
  reset(empty);
  ui.openFeedModal(empty.id, today);
  assert.ok(el('feedReopenLink').classList.contains('hidden-view'));
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));

  const whole = make('whole-sealed', 3, '袋');
  reset(whole);
  ui.openFeedModal(whole.id, today);
  set('feedAmountInput', '2袋');
  el('feedAutoOpen').click();
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '将从在库扣 2 袋');
  el('feedForm').requestSubmit();
  assert.equal(whole.quantity, 3);
  assert.match(el('confirmTitle').textContent, /2袋/);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(whole.quantity, 1);
  assert.equal(whole.isOpened, false);
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.ok(domain.validatePortionReceipt(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(whole.quantity, 3);
  assert.equal(whole.isOpened, false);
  assert.equal(state.logs.length, 0);

  const wholeMix = make('whole-flavor', 4, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 },
    flavors: [{ id: 'one', name: '鸡', perPack: 3, quantity: 3 }, { id: 'two', name: '鱼', perPack: 1, quantity: 1 }]
  });
  reset(wholeMix);
  ui.openFeedModal(wholeMix.id, today);
  set('feedFlavorSelect', 'one');
  set('feedAmountInput', '2杯');
  el('feedAutoOpen').click();
  assert.equal(el('feedAutoOpen').checked, false);
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '将从【鸡】在库扣 2 杯');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(wholeMix.quantity, 2);
  assert.equal(wholeMix.flavors[0].quantity, 1);
  assert.equal(wholeMix.flavors[0].openedDate, '');
  assert.ok(domain.validateFlavorLog(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(wholeMix.quantity, 4);
  assert.equal(wholeMix.flavors[0].quantity, 3);
  assert.equal(state.logs.length, 0);
  reset(whole);
  ui.openFeedModal(whole.id, today);
  set('feedAmountInput', '4袋');
  el('feedAutoOpen').click();
  assert.match(el('feedSplitAutoInfo').textContent, /未开封库存不足/);
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  el('feedForm').requestSubmit();
  assert.equal(whole.quantity, 3);
  assert.equal(state.logs.length, 1);
  assert.equal(state.logs[0].deductedUnit, 0);
  console.log('Unified opening, whole-unit deduction and undo pass');

  for (const unit of ['罐', '盒', '包', '袋', '支', '瓶']) {
    const opened = make('unit-' + unit, 2, unit, { isOpened: true, openedDate: yesterday, openRemainFraction: 0.5 });
    reset(opened);
    ui.openFeedModal(opened.id, today);
    assert.equal(el('feedReopenLink').textContent, '换新' + unit + '了？记录开封 ›');
    assert.ok(!el('feedReopenLink').classList.contains('hidden-view'));
    assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  }
  const noLimit = make('no-open-limit', 2, '罐', { openDaysLimit: null });
  const singleDose = make('single-dose', 2, '支', { category: 'med', openDaysLimit: 30 });
  const bottledMed = make('bottled-med', 2, '瓶', { category: 'med', openDaysLimit: 30 });
  for (const candidate of [noLimit, singleDose, bottledMed]) {
    reset(candidate);
    ui.openFeedModal(candidate.id, today);
    assert.equal(el('feedAutoOpenBox').classList.contains('hidden-view'), candidate !== bottledMed);
    if (candidate === bottledMed) assert.equal(el('feedAutoOpenTitle').textContent, '同时记为今天开封');
    assert.ok(el('feedReopenLink').classList.contains('hidden-view'));
  }
  singleDose.isOpened = true;
  singleDose.openedDate = yesterday;
  singleDose.openRemainFraction = 0.5;
  reset(singleDose);
  ui.openFeedModal(singleDose.id, today);
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  assert.ok(el('feedReopenLink').classList.contains('hidden-view'));

  const weightedRollover = make('weighted-rollover', 2, '罐', {
    unit_net_weight_g: 50, isOpened: true, openedDate: yesterday, openRemainFraction: 0.5
  });
  reset(weightedRollover);
  ui.openFeedModal(weightedRollover.id, today);
  set('feedAmountInput', '50g');
  assert.equal(el('feedAutoOpenHelp').textContent, '上一罐还剩 25g，将先用完再开新的');
  assert.equal(el('feedSplitAutoInfo').textContent, '上一罐剩 25g 将用完，再开新罐扣 25g');
  el('feedDeductStock').click();
  assert.equal(el('feedAutoOpen').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  el('feedAutoOpen').click();
  el('feedDeductStock').click();
  el('feedAutoOpen').click();
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedSplitAutoInfo').textContent, /请先打开开封开关/);
  el('feedAutoOpen').click();
  el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(weightedRollover.quantity, 1);
  assert.equal(weightedRollover.openRemainFraction, 0.5);
  assert.equal(weightedRollover.openedDate, today);
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === weightedRollover.id).openRemainFraction, 0.5);
    assert.equal(s.items.find(row => row.id === weightedRollover.id).quantity, 1);
  });
  weightedRollover.portionRevision = 'changed-after-rollover';
  el('toastEl').querySelector('button').click();
  assert.match(el('toastEl').textContent, /无法安全撤销/);
  assert.equal(weightedRollover.quantity, 1);

  const rolloverMix = make('rollover-mix', 3, '杯', {
    unit_net_weight_g: 50, isOpened: true, openedDate: yesterday,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3, seal: 'shared' },
    flavors: [
      { id: 'one', name: '鸡', perPack: 2, quantity: 2, openedDate: yesterday, openRemainFraction: 0.5 },
      { id: 'two', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  reset(rolloverMix);
  ui.openFeedModal(rolloverMix.id, today);
  const flavorTexts = () => Array.from(el('feedFlavorSelect').options, option => option.textContent).slice(1);
  assert.deepEqual(flavorTexts(), ['鸡 · 余1杯 + 1/2杯', '鱼 · 余1杯'], '开着的那杯只写实际剩的，不当成一整杯');
  set('feedFlavorSelect', 'one');
  set('feedAmountInput', '75g');
  assert.equal(el('feedSplitAutoInfo').textContent, '上一杯剩 25g 将用完，再开新杯扣 50g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(rolloverMix.quantity, 1);
  assert.equal(rolloverMix.flavors[0].quantity, 0);
  assert.equal(rolloverMix.openedDate, yesterday);
  assert.equal(state.logs[0].deductedFrac, 1.5);
  assert.ok(domain.validateFlavorLog(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  const invalidRolloverBackup = (await backup());
  invalidRolloverBackup.logs[0].flavorChange.fraction = 1.2;
  assert.equal(storage.validateAndParseBackup(JSON.stringify(invalidRolloverBackup)).ok, false);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(rolloverMix.quantity, 3);
  assert.equal(rolloverMix.flavors[0].quantity, 2);
  assert.equal(rolloverMix.flavors[0].openRemainFraction, 0.5);
  assert.equal(rolloverMix.openedDate, yesterday);

  const separateMix = make('separate-rollover', 3, '杯', {
    unit_net_weight_g: 50, purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'one', name: '鸡', perPack: 2, quantity: 2, openedDate: yesterday, openRemainFraction: 0.5 },
      { id: 'two', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  reset(separateMix);
  ui.openFeedModal(separateMix.id, today);
  set('feedFlavorSelect', 'one');
  set('feedAmountInput', '50g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(separateMix.flavors[0].quantity, 1);
  assert.equal(separateMix.flavors[0].openedDate, today);
  assert.equal(separateMix.flavors[0].openRemainFraction, 0.5);
  assert.equal(separateMix.flavors[1].quantity, 1);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(separateMix.flavors[0].quantity, 2);
  assert.equal(separateMix.flavors[0].openedDate, yesterday);
  assert.equal(separateMix.flavors[0].openRemainFraction, 0.5);
  assert.equal(separateMix.flavors[1].quantity, 1);

  const shortage = make('rollover-shortage', 1, '包', {
    isOpened: true, openedDate: yesterday, openRemainFraction: 0.25
  });
  reset(shortage);
  ui.openFeedModal(shortage.id, today);
  set('feedAmountInput', '半包');
  assert.equal(el('feedAutoOpen').disabled, true);
  assert.match(el('feedAutoOpenHelp').textContent, /没有足够的新包.*补充库存/);
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedSplitAutoInfo').textContent, /没有足够的新包/);
  set('feedAmountInput', '1/4包');
  assert.equal(el('feedDeductStock').disabled, false);
  assert.equal(el('feedDeductStock').checked, true);
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  set('feedAmountInput', '无法换算');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedDeductStock').checked, false);
  console.log('Opening eligibility and rollover plan pass');

  const strip = make('stick-conversion', 1, '盒', {
    category: 'treat', subtype: '猫条／肉泥条', feedUsageUnit: '支', feedUsagePerItem: 6
  });
  reset(strip);
  ui.openFeedModal(strip.id, today);
  assert.deepEqual(Array.from(el('feedPortionChips').querySelectorAll('[data-configured-portion]'), b => b.textContent),
    ['半支', '1支']);
  assert.equal(el('feedAmountInput').value, '1支');
  set('feedAmountInput', '半支');
  assert.equal(el('feedDeductStock').checked, true);
  assert.match(el('feedSplitAutoInfo').textContent, /半支（约0\.08盒）/);
  el('feedForm').requestSubmit();
  await settle();
  assert.ok(Math.abs(strip.openRemainFraction - 11 / 12) < 1e-12);
  assert.equal(state.logs[0].productFeedUsageUnit, '支');
  assert.equal(state.logs[0].productFeedUsagePerItem, 6);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(strip.quantity, 1);
  assert.equal(strip.isOpened, false);

  const stripUnknown = make('stick-unknown', 1, '盒', { category: 'treat', subtype: '猫条／肉泥条' });
  reset(stripUnknown);
  ui.openFeedModal(stripUnknown.id, today);
  assert.equal(el('feedAmountInput').value, '1支');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '吃完一盒时再扣库存');
  assert.equal(el('feedAmountHint').textContent, '', '同一件事只写一次');
  el('feedForm').requestSubmit();
  assert.equal(stripUnknown.quantity, 1);
  assert.equal(state.logs[0].deductedFrac, 0);

  const sixSticks = make('six-sticks', 6, '支', {
    category: 'treat', subtype: '猫条／肉泥条',
    purchasePackaging: { count: 1, outerUnit: '盒', size: 6 }
  });
  reset(sixSticks);
  ui.openFeedModal(sixSticks.id, today);
  assert.equal(el('feedAmountInput').value, '1支');
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(sixSticks.quantity, 5);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(sixSticks.quantity, 6);

  const mixedSticks = make('mixed-sticks', 8, '支', {
    category: 'treat', unit_net_weight_g: 14, openDaysLimit: 3,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 8 },
    flavors: ['鸡肉', '鱼肉', '牛肉', '兔肉'].map((name, i) => ({
      id: 'stick-' + i, name, perPack: 2, quantity: 2
    }))
  });
  reset(mixedSticks);
  ui.openFeedModal(mixedSticks.id, today);
  assert.equal(el('feedSplitAutoInfo').textContent, '请先选择实际喂食的口味');
  set('feedFlavorSelect', 'stick-0');
  assert.equal(el('feedAmountInput').value, '1支');
  assert.equal(el('feedAmountInput').placeholder, '例如：半支、1支、2支');
  assert.equal(el('feedSplitHintTag').textContent, '剩余 1支约14g（100%）');
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedDeductStock').disabled, false);
  const stickChips = () => Array.from(el('feedPortionChips').querySelectorAll('[data-configured-portion]'));
  assert.deepEqual(stickChips().map(b => b.textContent), ['半支', '1支', '2支']);
  assert.equal(stickChips()[1].getAttribute('aria-pressed'), 'true');
  assert.equal(el('discardFlavorBtn'), null);
  assert.deepEqual(Array.from(el('feedFlavorPal').options, option => option.textContent),
    ['未评价', '😍 超爱吃', '😋 正常吃', '😐 需哄吃', '😣 不爱吃']);
  el('feedDeductStock').click();
  assert.equal(el('feedDeductStock').checked, false);
  set('feedFlavorSelect', 'stick-1');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedFlavorSelect', 'stick-0');
  el('feedDeductStock').click();
  set('feedAmountInput', '');
  el('feedForm').requestSubmit();
  assert.equal(el('feedAmountInput').getAttribute('aria-invalid'), 'true');
  assert.match(el('feedAmountError').textContent, /请填写/);
  set('feedAmountInput', '50g');
  assert.equal(el('feedAmountInput').checkValidity(), false);
  assert.match(el('feedAmountError').textContent, /超过单件容量/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 0);
  set('feedAmountInput', '7g');
  assert.equal(el('feedAmountInput').checkValidity(), true);
  assert.equal(stickChips()[0].getAttribute('aria-pressed'), 'true');
  assert.equal(el('feedDeductStock').checked, true);
  mixedSticks.unit_net_weight_g = null;
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedSplitHintTag').textContent, '剩余 1支（100%）');
  assert.equal(el('feedAmountInput').checkValidity(), true);
  assert.match(el('feedAmountHint').textContent, /无法换算库存扣减量/);
  mixedSticks.unit_net_weight_g = 14;
  stickChips()[2].click();
  assert.equal(el('feedAmountInput').value, '2支');
  assert.equal(stickChips()[2].getAttribute('aria-pressed'), 'true');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(mixedSticks.quantity, 6);
  assert.equal(mixedSticks.flavors[0].quantity, 0);
  assert.equal(mixedSticks.flavors[0].openedDate, '');
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(mixedSticks.quantity, 8);
  assert.equal(mixedSticks.flavors[0].quantity, 2);
  assert.equal(mixedSticks.flavors[0].openedDate, '');
  mixedSticks.flavors[0].openedDate = yesterday;
  mixedSticks.flavors[0].openRemainFraction = 0.5;
  ui.openFeedModal(mixedSticks.id, today);
  set('feedFlavorSelect', 'stick-0');
  assert.equal(el('feedAmountInput').value, '1/2支');
  assert.equal(el('feedSplitHintTag').textContent, '剩余 0.5支约7g（50%）');
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedFlavorSelect').selectedOptions[0].textContent, '鸡肉 · 余1.5支');
  assert.equal(stickChips()[2].disabled, true);
  set('feedAmountInput', '半支');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(mixedSticks.quantity, 7);
  assert.equal(mixedSticks.flavors[0].quantity, 1);
  ui.openFeedModal(mixedSticks.id, today);
  set('feedFlavorSelect', 'stick-0');
  assert.equal(stickChips()[2].disabled, true);
  assert.equal(el('feedSplitHintTag').textContent, '剩余 1支约14g（100%）');
  ui.openFeedModal(mixedSticks.id, yesterday);
  set('feedFlavorSelect', 'stick-0');
  assert.equal(el('feedAmountInput').value, '1支');
  assert.equal(el('feedDeductStock').checked, false);
  ui.closeFeedModal();

  const wholeSticks = make('whole-stick-serving', 3, '支', { category: 'treat', unit_net_weight_g: 14 });
  reset(wholeSticks);
  ui.openFeedModal(wholeSticks.id, today);
  set('feedAmountInput', '2支');
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(wholeSticks.quantity, 1);
  assert.equal(wholeSticks.isOpened, false);
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(wholeSticks.quantity, 3);

  // 日用品：先填的日期，不会因为再填品牌、品名或类型被清空
  for (const [mode, field, date] of [['production', 'fieldProdDate', yesterday], ['expiry', 'fieldExpDate', '2028-01-01']]) {
    reset();
    ui.openAddModal();
    el('modalCatSelector').querySelector('[data-form-cat="supplies"]').click();
    el('stockDateMode').querySelector('[data-stock-date="' + mode + '"]').click();
    set(field, date);
    set('fieldBrand', '测试牌');
    set('fieldName', '湿巾');
    set('fieldSubtype', '清洁用品');
    assert.equal(el(field).value, date);
    ui.closeItemModal();
  }

  // 没填保质期时，生产日期和到期日期可以都填
  reset();
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="supplies"]').click();
  set('fieldProdDate', yesterday);
  el('stockDateMode').querySelector('[data-stock-date="expiry"]').click();
  set('fieldExpDate', '2028-01-01');
  assert.deepEqual([el('fieldProdDate').value, el('fieldExpDate').value], [yesterday, '2028-01-01']);
  assert.match(el('stockDerivedValue').textContent, new RegExp(yesterday));
  set('fieldBrand', '测试牌');
  set('fieldName', '湿巾');
  set('fieldNetWeight', '80');
  el('itemForm').requestSubmit();
  assert.deepEqual([state.items[0].prodDate, state.items[0].expDate], [yesterday, '2028-01-01']);
  // 推算出来的日期仍然跟着保质期走
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="dry"]').click();
  set('fieldProdDate', yesterday);
  assert.ok(el('fieldExpDate').value);
  el('fieldShelfValue').value = '';
  el('fieldShelfValue').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldExpDate').value, '');
  ui.closeItemModal();

  // 按克喂完开着的半罐：85 克的一半是 42.5 克，页面写约 43g，填 43 就是喂完
  const halfCan = make('half-can', 2, '罐', { unit_net_weight_g: 85, openDaysLimit: 3, isOpened: true, openedDate: today, openRemainFraction: 0.5 });
  reset(halfCan);
  state.logs = [];
  ui.openFeedModal(halfCan.id, today);
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').click();
  assert.equal(el('feedAmountInput').value, '43');
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'), '不提示再开一罐');
  assert.match(el('feedSplitAutoInfo').textContent, /扣43g，余128g → 85g/);
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
  assert.equal(halfCan.quantity, 1);
  assert.equal(halfCan.isOpened, false);
  ui.openFeedModal(halfCan.id, today);
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="can"]').click();
  ui.closeFeedModal();

  // 湿粮用途开关：主食 | 零食
  reset();
  ui.openAddModal();
  const usageBar = el('stockUsageMode');
  const presetWeights = () => Array.from(el('stockWeightPresetOptions').querySelectorAll('[data-preset-weight]'), b => Number(b.dataset.presetWeight));
  el('modalCatSelector').querySelector('[data-form-cat="dry"]').click();
  assert.equal(usageBar.classList.contains('hidden-view'), true, 'usage switch is hidden outside 湿粮');
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  assert.equal(usageBar.classList.contains('hidden-view'), false, 'usage switch shows for 湿粮');
  assert.equal(usageBar.closest('.stock-form-card-head').querySelector('#stockSectionInfoTitle').textContent, '商品信息');
  assert.equal(usageBar.querySelector('[aria-pressed="true"]').dataset.stockUsage, 'main', 'defaults to 主食');
  assert.deepEqual(presetWeights(), [40, 50, 85, 100, 170]);
  set('fieldSubtype', '餐盒');
  assert.deepEqual(presetWeights(), [40, 50, 85, 100]);
  set('fieldSubtype', '餐包');
  assert.deepEqual(presetWeights(), [40, 50, 85]);
  set('fieldSubtype', '罐头');
  assert.deepEqual(presetWeights(), [50, 85, 100, 170]);
  set('fieldBrand', '测试牌');
  set('fieldName', '零食罐用途');
  set('fieldNetWeight', '70');
  usageBar.querySelector('[data-stock-usage="snack"]').click();
  assert.deepEqual(presetWeights(), [70, 85]);
  assert.equal(el('fieldBrand').value, '测试牌');
  assert.equal(el('fieldName').value, '零食罐用途');
  assert.equal(el('fieldNetWeight').value, '70', 'filled values are kept when switching usage');
  assert.equal(el('stockWeightPresetOptions').querySelector('[aria-pressed="true"]').dataset.presetWeight, '70');
  usageBar.querySelector('[data-stock-usage="main"]').click();
  assert.deepEqual(presetWeights(), [50, 85, 100, 170]);
  usageBar.querySelector('[data-stock-usage="snack"]').click();
  set('fieldUnit', '罐');
  set('fieldNetWeight', '70');
  set('fieldQty', '2');
  set('fieldProdDate', today);
  el('itemForm').requestSubmit();
  await settle();
  const snackCan = state.items.find(row => row.name === '零食罐用途');
  assert.ok(snackCan, 'the snack can is saved');
  assert.equal(snackCan.usage, 'snack');
  ui.openEditModal(snackCan.id);
  assert.equal(el('stockUsageMode').classList.contains('hidden-view'), false);
  assert.equal(el('stockUsageMode').querySelector('[aria-pressed="true"]').dataset.stockUsage, 'snack', 'usage survives reopening');
  ui.closeItemModal();
  ui.openAddModal();
  assert.equal(el('stockUsageMode').querySelector('[aria-pressed="true"]').dataset.stockUsage, 'main', 'a new item starts as 主食');
  ui.closeItemModal();
  const migratedWet = domain.sanitizeItem({ id: 'legacy-wet', category: 'can', brand: 'a', name: 'b', quantity: 1, unit: '罐' }, 0);
  assert.equal(migratedWet.usage, 'main', 'existing wet food migrates to 主食');
  assert.equal(domain.sanitizeItem({ id: 'dry-x', category: 'dry', usage: 'snack', brand: 'a', name: 'b', quantity: 1, unit: '袋' }, 0).usage, undefined);

  reset();
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="treat"]').click();
  set('fieldSubtype', '猫条');
  set('fieldBrand', '测试牌');
  set('fieldName', '无克重猫条');
  set('fieldUnit', '支');
  set('fieldQty', '2');
  set('fieldProdDate', today);
  assert.equal(el('fieldNetWeight').required, false);
  assert.equal(el('fieldNetWeight').value, '');
  el('itemForm').requestSubmit();
  await settle();
  assert.ok(state.items.some(row => row.name === '无克重猫条' && row.quantity === 2));
  assert.equal(state.items.find(row => row.name === '无克重猫条').unit_net_weight_g, null);
  ui.openFeedModal(state.items.find(row => row.name === '无克重猫条').id, today);
  assert.equal(el('feedAmountInput').value, '1支');
  ui.closeFeedModal();

  const powdered = make('powdered', 1, '瓶', { category: 'supp', subtype: '粉剂',
    feedUsageUnit: '勺', feedUsagePerItem: 30 });
  reset(powdered);
  ui.openFeedModal(powdered.id, today);
  assert.equal(el('feedAmountInput').value, '');
  assert.equal(Array.from(el('feedPortionChips').querySelectorAll('[data-package-portion]'))
    .filter(b => !b.classList.contains('hidden-view')).length, 0);
  set('feedAmountInput', '1勺');
  el('feedDeductStock').click();
  assert.equal(el('feedDeductStock').checked, true);
  el('feedForm').requestSubmit();
  await settle();
  assert.ok(Math.abs(powdered.openRemainFraction - 29 / 30) < 1e-12);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(powdered.isOpened, false);

  const flavorHistoryItem = mixed();
  reset(flavorHistoryItem);
  state.logs = [
    domain.sanitizeLog({ id: 'flavor-a', date: today, itemId: flavorHistoryItem.id, category: 'can',
      brand: flavorHistoryItem.brand, name: flavorHistoryItem.name, flavorId: 'chicken', flavorName: '鸡', amount: '半杯' }),
    domain.sanitizeLog({ id: 'flavor-b', date: yesterday, itemId: flavorHistoryItem.id, category: 'can',
      brand: flavorHistoryItem.brand, name: flavorHistoryItem.name, flavorId: 'fish', flavorName: '鱼', amount: '1杯' })
  ];
  ui.openFeedModal(flavorHistoryItem.id, today);
  assert.ok(el('chipLastPortion').classList.contains('hidden-view'));
  set('feedFlavorSelect', 'fish');
  assert.equal(el('chipLastPortion').dataset.portion, '1杯');
  set('feedFlavorSelect', 'chicken');
  assert.equal(el('chipLastPortion').dataset.portion, '半杯');

  const tube = make('single-use-tube', 1, '支', { category: 'med' });
  reset(tube);
  ui.openFeedModal(tube.id, today);
  assert.equal(el('feedAmountInput').placeholder, '例如：1/2支、1支');
  const tubeChips = () => Array.from(el('feedPortionChips').querySelectorAll('[data-portion]'))
    .filter(b => !b.classList.contains('hidden-view'));
  assert.deepEqual(tubeChips().map(b => b.textContent), ['1/2支', '1支', '2支']);
  tubeChips()[0].click();
  assert.equal(el('feedAmountInput').value, '1/2支');
  tubeChips()[2].click();
  assert.equal(el('feedAmountInput').value, '2支');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedCareDeductHelp').textContent, /库存不足/);
  ui.closeFeedModal();

  const twoDoseTube = make('two-dose-tube', 3, '支', { category: 'med' });
  reset(twoDoseTube);
  ui.openFeedModal(twoDoseTube.id, today);
  tubeChips()[2].click();
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedMedicationUsageMode').value, 'single', '没开封的整支一次用完，先选好单次');
  assert.match(el('feedUsageModeNote').textContent, /一次用完/);
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(twoDoseTube.quantity, 1);
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.equal(state.logs[0].medicationUsageMode, 'single');
  assert.equal(byId('empty_' + twoDoseTube.id).medicationUsageEvents[0].quantity, 2);
  assert.equal(byId('empty_' + twoDoseTube.id).medicationUsageEvents[0].mode, 'single');
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(twoDoseTube.quantity, 3);
  assert.equal(twoDoseTube.medicationUsageEvents.length, 0);

  const wetOther = make('wet-other', 1, '罐', { subtype: '其他' });
  reset(wetOther);
  ui.openEditModal(wetOther.id);
  assert.equal(el('fieldSubtype').value, '其他');
  assert.equal(el('fieldUnit').disabled, false);
  ui.openRestockModal(wetOther);
  assert.equal(el('fieldSubtype').value, '其他');
  ui.closeItemModal();

  const customType = make('custom-kind', 2, '盒', { category: 'med' });
  reset(customType);
  ui.openEditModal(customType.id);
  set('fieldSubtype', '__custom__');
  set('fieldSubtypeCustom', '肉粒');
  set('fieldUsageUnit', '粒');
  set('fieldUsagePerItem', '20');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(customType.id).subtype, '肉粒');
  assert.equal(byId(customType.id).feedUsageUnit, '粒');
  assert.equal(byId(customType.id).feedUsagePerItem, 20);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  ui.openEditModal(customType.id);
  assert.equal(el('fieldSubtype').value, '__custom__');
  assert.equal(el('fieldSubtypeCustom').value, '肉粒');
  assert.equal(el('fieldUsagePerItem').value, '20');
  ui.openRestockModal(byId(customType.id));
  assert.equal(el('fieldSubtypeCustom').value, '肉粒');
  assert.equal(el('fieldUsagePerItem').value, '20');
  ui.closeItemModal();
  const invalidUnits = (await backup());
  invalidUnits.items[0].feedUsagePerItem = -1;
  assert.equal(storage.validateAndParseBackup(JSON.stringify(invalidUnits)).ok, false);
  console.log('Food forms, usage conversion and legacy stock pass');

  reset();
  ui.openAddModal();
  const expectedForms = {
    freeze: ['主食冻干', '零食冻干', '冻干粉末'],
    can: ['罐头', '餐盒', '餐包'],
    treat: ['猫条', '肉干', '饼干', '洁齿', '奶制品', '其他'],
    supp: ['粉剂', '膏剂', '液体', '片剂', '胶囊'],
    med: ['片剂', '胶囊', '膏剂', '滴剂/液体', '自定义…'],
    supplies: ['猫砂', '清洁用品', '一次性用品', '配件耗材']
  };
  assert.ok(el('itemSubtypeWrap').classList.contains('hidden-view'));
  for (const [category, expected] of Object.entries(expectedForms)) {
    el('modalCatSelector').querySelector('[data-form-cat="' + category + '"]').click();
    assert.deepEqual(Array.from(el('fieldSubtype').options).slice(1).map(option => option.textContent), expected);
  }
  ui.closeItemModal();
  const oldDry = make('old-dry-form', 1, '袋', { category: 'dry', subtype: '其他主食', unit_net_weight_g: 1000 });
  reset(oldDry);
  ui.openEditModal(oldDry.id);
  assert.ok(el('itemSubtypeWrap').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(oldDry.id).subtype, '其他主食');
  ui.openRestockModal(byId(oldDry.id));
  assert.equal(el('fieldSubtype').value, '其他主食');
  ui.closeItemModal();

  const pickerFirst = make('picker-first', 4, '杯', { name: '同名湿粮', unit_net_weight_g: 50, expDate: yesterday });
  const pickerRecent = make('picker-recent', 2, '杯', {
    name: '同名湿粮', unit_net_weight_g: 100, isOpened: true, openedDate: today, expDate: utils.shiftDaysFromToday(1)
  });
  const pickerArchived = make('picker-archived', 0, '杯', { name: '同名湿粮', sourceBatchId: pickerFirst.id, unit_net_weight_g: 50 });
  const pickerTreat = make('picker-treat', 8, '支', {
    category: 'treat', brand: 'Quick Cat', name: '猫条',
    purchasePackaging: { count: 1, outerUnit: '盒', size: 8 },
    flavors: [
      { id: 'picker-tuna', name: '金枪鱼', quantity: 4, perPack: 4 },
      { id: 'picker-chicken', name: '鸡肉', quantity: 4, perPack: 4 }
    ]
  });
  reset(pickerFirst, pickerRecent, pickerArchived, pickerTreat);
  state.logs = [
    { id: 'picker-old', itemId: pickerFirst.id, date: today, time: '10:00', category: 'can', amount: '半杯' },
    { id: 'picker-recent-log', itemId: pickerRecent.id, date: today, time: '14:00', category: 'can', amount: '半杯' },
    { id: 'picker-archived-log', itemId: pickerArchived.id, date: today, time: '23:20', category: 'can', amount: '半杯' }
  ];
  const realCurrentMealSlot = utils.getCurrentMealSlot;
  utils.getCurrentMealSlot = () => 'late_night';
  try {
    ui.openFeedModal('', today);
    assert.equal(el('feedItemId').value, pickerRecent.id);
    assert.equal(el('feedStockSelect').value, pickerRecent.id);
    assert.match(el('feedStockSelection').textContent, /100g\/杯 · 余2杯已开封临期/);
    assert.equal(el('feedMealSelection').textContent, '夜宵');
    assert.equal(el('feedModalTitle').textContent, '记录喂食');
    const pickerRow = id => el('feedStockResults').querySelector('[data-feed-stock-id="' + id + '"]');
    assert.equal(pickerRow(pickerRecent.id).getAttribute('aria-pressed'), 'true');
    assert.match(pickerRow(pickerRecent.id).title, /100g/);
    assert.match(pickerRow(pickerFirst.id).title, /50g/);
    assert.match(pickerRow(pickerRecent.id).textContent, /100g\/杯/, '一件多重写在余量前面');
    assert.doesNotMatch(pickerRow(pickerRecent.id).textContent, /到期/);
    assert.equal(pickerRow(pickerFirst.id).querySelector('.feed-batch-status--danger').textContent, '已过期');
    assert.deepEqual(Array.from(el('feedPortionChips').querySelectorAll('[data-package-portion]:not(.hidden-view)'),
      button => button.textContent), ['1/4杯', '1/3杯', '半杯', '1杯']);
    assert.equal(el('feedStockSearchStatus').textContent, '3 个在库批次');
    assert.equal(pickerRow(pickerArchived.id), null);
    const searchBatches = text => {
      el('feedStockSearch').value = text;
      el('feedStockSearch').dispatchEvent(new w.Event('input', { bubbles: true }));
      return Array.from(el('feedStockResults').querySelectorAll('[data-feed-stock-search]:not([hidden])'),
        button => button.dataset.feedStockId);
    };
    assert.deepEqual(searchBatches('qUiCk'), [pickerTreat.id]);
    assert.deepEqual(searchBatches('金枪鱼'), [pickerTreat.id]);
    assert.deepEqual(searchBatches('100g'), [pickerRecent.id]);
    assert.deepEqual(searchBatches('<不存在>'), []);
    assert.match(el('feedStockSearchStatus').textContent, /暂无匹配/);
    assert.ok(!el('feedStockManualChoices').querySelector('[data-feed-stock-id="__unstocked__"]').hidden);
    assert.deepEqual(searchBatches(''), [pickerFirst.id, pickerRecent.id, pickerTreat.id]);
    pickerRow(pickerTreat.id).click();
    assert.equal(el('feedMealSlot').value, 'snack');
    assert.equal(el('feedStockPicker').open, false);
    assert.equal(el('feedFlavorSelect').checkValidity(), false);
    set('feedFlavorSelect', 'picker-tuna');
    assert.equal(el('feedFlavorSelect').checkValidity(), true);
    pickerRow(pickerRecent.id).click();
    assert.equal(el('feedFlavorSelect').required, false);
    assert.equal(el('feedMealSlot').value, 'late_night');
    el('feedMealChoices').querySelector('[data-meal-slot="lunch"]').click();
    pickerRow(pickerTreat.id).click();
    assert.equal(el('feedMealSlot').value, 'lunch');
    ui.closeFeedModal();
    ui.openFeedModal(pickerArchived.id, today);
    assert.match(el('feedStockSelection').textContent, /已核销/);
    assert.equal(el('feedStockSelect').value, pickerArchived.id);
    assert.equal(pickerRow(pickerArchived.id), null);
    assert.ok(el('feedStockSelect').selectedOptions[0].hidden);
    assert.deepEqual(searchBatches('50g'), [pickerFirst.id]);
    ui.closeFeedModal();
    state.logs = [{ id: 'picker-historical', itemId: pickerArchived.id, date: yesterday, category: 'can',
      brand: pickerArchived.brand, name: '同名湿粮', mealSlot: 'dinner', amount: '半杯' }];
    ui.openEditFeedModal('picker-historical');
    assert.equal(el('feedItemId').value, pickerArchived.id);
    assert.equal(el('feedStockSelect').value, pickerArchived.id);
    assert.equal(pickerRow(pickerArchived.id), null);
    assert.equal(el('feedStockResults').querySelector('.feed-stock-archive-group'), null);
    set('feedAmountInput', '1/4杯');
    el('feedForm').requestSubmit();
    await settle();
    assert.equal(state.logs[0].itemId, pickerArchived.id);
    assert.equal(state.logs[0].amount, '1/4杯');
    ui.closeFeedModal();
    reset(pickerArchived);
    ui.openFeedModal('', today);
    assert.equal(el('feedItemId').value, '');
    assert.ok(!el('feedReturnToStock').closest('[data-feed-manual]').classList.contains('hidden-view'));
    el('feedReturnToStock').click();
    assert.equal(el('feedStockPicker').open, true, '「改选仓库商品」会展开批次列表');
    assert.equal(el('feedStockResults').querySelector('.feed-stock-archive-group'), null);
    assert.deepEqual(searchBatches('同名湿粮'), []);
    searchBatches('');
    assert.equal(el('feedStockSearchStatus').textContent, '暂无在库批次');
    ui.closeFeedModal();
  } finally {
    utils.getCurrentMealSlot = realCurrentMealSlot;
  }
  console.log('Feeding batch defaults, status, search and meal recommendations pass');

  const existingFood = make('self-feed-stock', 2);
  reset(existingFood);
  ui.openFeedModal('', today, false, false, true);
  el('feedStockChoices').querySelector('[data-feed-stock-id="__unstocked__"]').click();
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedCategorySelect').value, 'can');
  assert.equal(el('feedBrandInput').required, false);
  assert.ok(el('feedManualBrandField').classList.contains('hidden-view'));
  assert.equal(Array.from(el('feedPortionChips').querySelectorAll('[data-package-portion]'))
    .filter(button => !button.classList.contains('hidden-view')).length, 0);
  set('feedNameInput', '自制鸡肉鲜食');
  set('feedAmountInput', '40g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.items.length, 1);
  assert.equal(existingFood.quantity, 2);
  assert.equal(state.logs[0].itemId, '');
  assert.equal(state.logs[0].unstocked, true);
  assert.equal(state.logs[0].brand, '');
  assert.equal(state.logs[0].name, '自制鸡肉鲜食');
  assert.equal(state.logs[0].deductedFrac, 0);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await persisted(s => {
    assert.equal(s.logs[0].unstocked, true);
    assert.equal(s.logs[0].brand, '');
    assert.equal(s.items.length, 1);
  });
  ui.openEditFeedModal(state.logs[0].id);
  assert.equal(el('feedManualTitle').textContent, '记录自制 / 无品牌食物');
  assert.equal(el('feedBrandInput').required, false);
  set('feedAmountInput', '50g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs[0].amount, '50g');
  assert.equal(state.items.length, 1);
  console.log('Category forms and unstocked feeding pass');

  reset();
  ui.openAddModal();
  const chooseForm = (category, subtype) => {
    el('modalCatSelector').querySelector('[data-form-cat="' + category + '"]').click();
    set('fieldSubtype', subtype);
  };
  for (const [category, subtype] of [['dry', ''], ['can', '餐盒'], ['freeze', '主食冻干'], ['supplies', '猫砂']]) {
    chooseForm(category, subtype);
    assert.ok(el('stockUsageConfig').classList.contains('hidden-view'), category + ':' + subtype);
  }
  for (const [category, subtype, unit] of [
    ['freeze', '零食冻干', '块'], ['supp', '粉剂', '勺']
  ]) {
    chooseForm(category, subtype);
    assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
    assert.ok(el('stockUsageConfig').open);
    assert.ok(el('stockUsageSummary').classList.contains('hidden-view'));
    assert.ok(el('stockUsageUnitField').classList.contains('hidden-view'));
    assert.equal(el('fieldUsageUnit').value, unit);
    assert.match(el('stockUsageAmountLabel').textContent, new RegExp(unit));
    assert.equal(el('fieldUsagePerItem').required, false);
  }
  chooseForm('med', '滴剂/液体');
  assert.ok(el('stockUsageConfig').open);
  assert.equal(el('fieldUsageUnit').value, '滴');
  assert.equal(el('stockUsageAmountLabel').textContent, '每支含几滴', '写了容量，按 ml 用就不用再填换算');
  chooseForm('supp', '膏剂');
  assert.ok(!el('stockUsageConfig').open);
  assert.ok(!el('stockUsageUnitField').classList.contains('hidden-view'));
  assert.equal(el('stockUsageStatus').textContent, '未设置');
  set('fieldUsageUnit', '勺');
  el('fieldUsagePerItem').value = '12';
  el('fieldUsagePerItem').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(el('stockUsageStatus').textContent, /12 勺/);
  ui.closeItemModal();

  const medicineDrops = make('medicine-drops', 1, '瓶', { category: 'med', subtype: '滴剂/液体' });
  reset(medicineDrops);
  ui.openEditModal(medicineDrops.id);
  set('fieldUsageUnit', '滴');
  set('fieldUsagePerItem', '20');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(medicineDrops.id).feedUsageUnit, '滴');
  assert.equal(byId(medicineDrops.id).feedUsagePerItem, 20);
  assert.equal(ui.parseFeedPortion('5滴', byId(medicineDrops.id)).fraction, 0.25);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  ui.openFeedModal(medicineDrops.id, today);
  set('feedAmountInput', '5滴');
  set('feedMedicationUsageMode', 'continuous');
  assert.equal(el('feedDeductStock').disabled, false);
  if (!el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(byId(medicineDrops.id).openRemainFraction, 0.75);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(byId(medicineDrops.id).quantity, 1);
  assert.equal(byId(medicineDrops.id).isOpened, false);

  const freezeTreat = make('freeze-treat', 1, '包', { category: 'freeze', subtype: '零食冻干', unit_net_weight_g: 100 });
  reset(freezeTreat);
  ui.openFeedModal(freezeTreat.id, today);
  assert.equal(el('feedAmountInput').value, '1块');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedDeductLabel').textContent, '这次只记录，不扣库存');
  assert.equal(el('feedSplitAutoInfo').textContent, '吃完一包时再扣库存');
  assert.equal(el('feedAmountHint').textContent, '', '同一件事只写一次');
  ui.closeFeedModal();

  const oldHiddenUsage = make('hidden-usage', 1, '罐', { subtype: '罐头', feedUsageUnit: '勺', feedUsagePerItem: 4 });
  reset(oldHiddenUsage);
  ui.openEditModal(oldHiddenUsage.id);
  assert.ok(el('stockUsageConfig').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(oldHiddenUsage.id).feedUsageUnit, '勺');
  assert.equal(byId(oldHiddenUsage.id).feedUsagePerItem, 4);

  const oldUsage = make('legacy-usage', 1, '盒', {
    category: 'treat', subtype: '猫条', feedUsageUnit: '粒', feedUsagePerItem: 6
  });
  reset(oldUsage);
  ui.openEditModal(oldUsage.id);
  assert.ok(!el('stockUsageUnitField').classList.contains('hidden-view'));
  assert.match(el('stockUsageHelp').textContent, /沿用原有/);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(oldUsage.id).feedUsageUnit, '粒');
  assert.equal(byId(oldUsage.id).feedUsagePerItem, 6);
  ui.openEditModal(oldUsage.id);
  set('fieldSubtype', '肉干');
  assert.equal(el('fieldUsagePerItem').value, '');
  set('fieldSubtype', '猫条');
  assert.equal(el('fieldUsageUnit').value, '粒');
  assert.equal(el('fieldUsagePerItem').value, '6');
  ui.closeItemModal();
  console.log('Contextual usage conversion and legacy values pass');

  reset();
  ui.openAddModal();
  const visibleUnits = () => Array.from(el('fieldUnit').options, option => option.value);
  for (const [category, subtype, units, selected] of [
    ['dry', '', ['袋', '包', '桶'], '袋'],
    ['can', '罐头', ['罐'], '罐'],
    ['can', '餐盒', ['杯', '盒'], '杯'],
    ['can', '餐包', ['包'], '包'],
    ['can', '', ['罐', '盒', '杯', '包'], '罐'],
    ['treat', '猫条', ['支'], '支'],
    ['treat', '肉干', ['袋', '包'], '袋'],
    ['treat', '饼干', ['袋', '包', '盒'], '袋'],
    ['treat', '洁齿', ['袋', '包'], '袋'],
    ['treat', '奶制品', ['盒', '瓶', '罐', '包', '袋'], '盒'],
    ['treat', '其他', ['袋', '包', '盒', '罐', '支'], '袋'],
    ['treat', '', ['袋', '包', '盒', '罐', '支'], '袋'],
    ['freeze', '主食冻干', ['袋', '包', '罐', '桶'], '袋'],
    ['freeze', '零食冻干', ['袋', '包', '罐', '桶'], '袋'],
    ['freeze', '冻干粉末', ['瓶', '罐', '袋', '包', '桶'], '瓶'],
    ['supp', '粉剂', ['瓶', '罐', '袋', '包'], '瓶'],
    ['supp', '膏剂', ['支', '瓶', '罐'], '支'],
    ['supp', '液体', ['瓶', '支', '包'], '瓶'],
    ['supp', '片剂', ['瓶', '盒', '袋'], '瓶'],
    ['supp', '胶囊', ['瓶', '盒', '袋'], '瓶'],
    ['supp', '', ['瓶', '罐', '支', '盒', '袋', '包'], '瓶'],
    ['med', '片剂', ['盒', '瓶'], '盒'],
    ['med', '胶囊', ['盒', '瓶'], '盒'],
    ['med', '膏剂', ['支', '瓶'], '支'],
    ['med', '滴剂/液体', ['支', '瓶'], '支'],
    ['med', '', ['支', '瓶', '盒', '包'], '支'],
    ['supplies', '猫砂', ['袋', '包', '盒'], '袋'],
    ['supplies', '清洁用品', ['瓶', '包', '袋'], '瓶'],
    ['supplies', '一次性用品', ['包', '盒', '袋'], '包'],
    ['supplies', '配件耗材', ['盒', '包', '袋'], '盒'],
    ['supplies', '', ['袋', '包', '盒', '瓶'], '袋']
  ]) {
    chooseForm(category, subtype);
    assert.deepEqual(visibleUnits(), units, category + ':' + subtype);
    assert.equal(el('fieldUnit').value, selected);
    assert.equal(el('fieldUnit').disabled, false);
  }
  // 常用规格、保质期和外包装也只列这个类型的
  const texts = id => Array.from(el(id).querySelectorAll('button'), button => button.textContent);
  const outerUnits = () => Array.from(el('fieldPackOuterUnit').options, option => option.value);
  for (const [category, subtype, weights, months, outers] of [
    ['dry', '', ['50g', '400g', '1.5kg', '1.8kg', '4.5kg', '5.4kg'], [12, 18, 21, 24], ['箱', '盒', '袋', '桶']],
    ['can', '罐头', ['50g', '85g', '100g', '170g'], [18, 24, 36], ['盒', '箱', '包']],
    ['can', '餐包', ['40g', '50g', '85g'], [18, 24, 36], ['盒', '箱']],
    ['freeze', '主食冻干', ['2g', '5g', '100g', '150g', '320g', '500g'], [12, 18, 24], ['盒', '箱', '袋', '桶']],
    ['treat', '猫条', ['12g', '14g', '15g'], [12, 18, 24], ['盒', '袋', '桶', '箱']],
    ['supp', '膏剂', ['50g', '120g'], [12, 18, 24, 36], ['盒', '箱']],
    ['supp', '液体', ['30ml', '60ml', '100ml'], [12, 18, 24, 36], ['盒', '箱']],
    ['supp', '片剂', ['30片', '60片', '120片'], [12, 18, 24, 36], ['盒', '箱']],
    ['med', '滴剂/液体', ['0.75ml', '1ml', '5ml', '10ml'], [18, 24, 36], ['盒', '箱']],
    ['med', '胶囊', ['10粒', '20粒', '30粒'], [18, 24, 36], ['箱', '盒']],
    ['supplies', '猫砂', ['2.5kg', '5kg', '10kg'], [12, 24, 36], []],
    ['supplies', '一次性用品', ['20片', '50片', '100片'], [12, 24, 36], []]
  ]) {
    chooseForm(category, subtype);
    const name = category + ':' + subtype;
    assert.deepEqual(texts('stockWeightPresetOptions'), weights, name);
    assert.deepEqual(texts('shelfPresetsBar'), months.map(value => value + '个月'), name);
    assert.deepEqual(outerUnits(), outers, name);
    if (category === 'supplies') assert.equal(el('fieldNetWeightUnit').value, subtype === '猫砂' ? '千克' : '片', name + '：只换显示，存的单位不变');
  }
  // 已经填了规格：换类型时单位不变，不常用的也留在列表里
  chooseForm('supplies', '猫砂');
  set('fieldNetWeight', '6');
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldNetWeightUnit', '升');
  set('fieldSubtype', '一次性用品');
  assert.equal(el('fieldNetWeightUnit').value, '升');
  assert.equal(el('fieldNetWeight').value, '6');
  // 常用规格跟着单位走，点了只填数字；先填数字再选单位，数字留着
  chooseForm('supplies', '猫砂');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['6L', '10L', '20L']);
  el('stockWeightPresetOptions').querySelectorAll('button')[1].click();
  assert.deepEqual([el('fieldNetWeight').value, el('fieldNetWeightUnit').value], ['10', '升']);
  set('fieldNetWeightUnit', '千克');
  assert.equal(el('fieldNetWeight').value, '10');
  set('fieldNetWeight', '2500');
  set('fieldNetWeightUnit', '克');
  assert.equal(el('fieldNetWeight').value, '2500');
  assert.equal(el('stockWeightPresetOptions').querySelector('[aria-pressed="true"]').textContent, '2500g');
  // 选好形态的营养品、药品单位固定；没选形态的可以选，常用规格跟着变
  const pickable = () => !el('fieldNetWeightUnit').classList.contains('hidden-view');
  chooseForm('supp', '液体');
  assert.deepEqual([pickable(), el('netWeightUnit').textContent, el('fieldNetWeightUnit').value], [false, 'ml', '毫升']);
  chooseForm('supp', '粉剂');
  assert.deepEqual([pickable(), el('netWeightUnit').textContent, el('fieldNetWeightUnit').value], [false, 'g', '克']);
  chooseForm('med', '');
  assert.deepEqual([pickable(), texts('stockWeightPresetOptions')[0]], [true, '10g']);
  set('fieldNetWeightUnit', '毫克');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['10mg', '50mg', '100mg']);
  // 片剂、胶囊：填每盒几片，常见数量跟着包装变
  chooseForm('med', '片剂');
  assert.ok(el('netWeightField').classList.contains('hidden-view'));
  assert.equal(w.document.querySelector('label[for="fieldUsagePerItem"]').textContent, '每盒几片');
  assert.equal(w.document.querySelectorAll('#fieldUsagePerItem').length, 1);
  el('stockWeightPresetOptions').querySelectorAll('button')[1].click();
  assert.equal(el('fieldUsagePerItem').value, '20');
  set('fieldUnit', '瓶');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['30片', '60片', '120片']);
  // 混合口味：药品、片剂没有
  const flavorsShown = () => !el('fieldMixedFlavors').closest('.stock-pack-flavor-card').parentElement.classList.contains('hidden-view');
  for (const [category, subtype, shown] of [['dry', '', true], ['supp', '粉剂', true], ['supp', '胶囊', false], ['med', '膏剂', false]]) {
    chooseForm(category, subtype);
    assert.equal(flavorsShown(), shown, category + subtype);
  }
  ui.closeItemModal();
  ui.openAddModal();
  chooseForm('treat', '猫条');
  assert.ok(el('stockUsageConfig').classList.contains('hidden-view'));
  const innerPackage = el('stockInnerPackage');
  el('fieldPackagingEnabled').click();
  assert.equal(innerPackage.parentElement.id, 'stockQuantityGrid');
  assert.doesNotMatch(el('stockPurchasePackaging').textContent, /密封/, '不再问密封方式');
  assert.equal(el('fieldUnit').value, '支');
  set('fieldPackSize', '6');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldQty').value, '6');
  el('fieldPackagingEnabled').click();
  chooseForm('freeze', '冻干粉末');
  assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
  assert.equal(el('stockUsageConfig').open, true);
  assert.ok(el('stockUsageConfig').classList.contains('stock-usage-inline'));
  assert.equal(el('fieldUsageUnit').value, '勺');
  assert.ok(el('stockUsageUnitField').classList.contains('hidden-view'));
  assert.equal(el('stockUsageHelp').textContent, '填写后可按勺自动扣库存');
  el('fieldPackagingEnabled').click();
  set('fieldPackOuterUnit', '袋');
  assert.equal(el('fieldUnit').value, '瓶', '内包装不冲突就不动');
  set('fieldUnit', '袋');
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['盒', '袋'], '内包装选成和外包装一样的，外包装换一个');
  set('fieldPackOuterUnit', '袋');
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['袋', '瓶'], '外包装选成和内包装一样的，内包装换一个');
  ui.closeItemModal();

  const legacyStick = make('legacy-box-stick', 1, '盒', {
    category: 'treat', subtype: '猫条', feedUsageUnit: '支', feedUsagePerItem: 6
  });
  reset(legacyStick);
  ui.openEditModal(legacyStick.id);
  assert.equal(el('fieldUnit').value, '盒');
  assert.ok(Array.from(el('fieldUnit').options).some(option => option.value === '盒' && /历史/.test(option.textContent)));
  assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
  set('fieldUsagePerItem', '8');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(legacyStick.id).unit, '盒');
  assert.equal(byId(legacyStick.id).feedUsagePerItem, 8);
  ui.openRestockModal(byId(legacyStick.id));
  assert.equal(el('fieldUnit').value, '盒');
  assert.equal(el('fieldUsagePerItem').value, '8');
  ui.closeItemModal();
  ui.openEditModal(legacyStick.id);
  set('fieldUnit', '支');
  assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
  assert.match(el('stockUsageHelp').textContent, /清空换算数量或改为 1/);
  ui.closeItemModal();

  reset();
  ui.openAddModal();
  chooseForm('freeze', '冻干粉末');
  set('fieldBrand', '测试牌');
  set('fieldName', '冻干粉');
  set('fieldNetWeight', '100');
  set('fieldProdDate', today);
  el('stockUsageConfig').open = true;
  set('fieldUsagePerItem', '20');
  el('itemForm').requestSubmit();
  await settle();
  const freezePowder = state.items.find(row => row.name === '冻干粉');
  assert.ok(freezePowder);
  assert.equal(freezePowder.feedUsageUnit, '勺');
  assert.equal(freezePowder.feedUsagePerItem, 20);
  assert.equal(ui.parseFeedPortion('5勺', freezePowder).fraction, 0.25);
  ui.openFeedModal(freezePowder.id, today);
  set('feedAmountInput', '5勺');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /当天.*总量.*目标/);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId(freezePowder.id).openRemainFraction, 0.75);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(byId(freezePowder.id).isOpened, false);

  const legacySpec = domain.sanitizeItem({
    id: 'legacy-spec', category: 'freeze', subtype: '冻干粉末', unit: '袋',
    brand: '测试牌', name: '旧商品', quantity: 1, spec: '100g', notes: '原备注', expDate: '2099-01-01'
  });
  assert.equal(legacySpec.notes, '原备注；包装补充：100g');
  assert.equal(legacySpec.spec, '100g');
  assert.equal(legacySpec.unit_net_weight_g, 100);
  assert.equal(domain.getProductGroupKey(legacySpec), domain.getProductGroupKey({ ...json(legacySpec), notes: '原备注' }));
  assert.equal(domain.sanitizeItem(legacySpec).notes, legacySpec.notes);
  legacySpec.notes = '用户修改后的备注';
  assert.equal(domain.sanitizeItem(legacySpec).notes, '用户修改后的备注');
  const supplySpec = make('supply-spec', 1, '袋', { category: 'supplies', spec: '无香', notes: '原备注' });
  assert.equal(supplySpec.notes, '原备注');
  reset(legacySpec, supplySpec);
  ui.openEditModal(legacySpec.id);
  assert.ok(el('stockPackagingSupplementField').classList.contains('hidden-view'));
  const effect = name => Array.from(el('stockEffectTags').querySelectorAll('.effect-chip .ec-name')).find(node => node.textContent === name);
  const createEffect = name => {
    el('effectPickerGrid').querySelector('[data-effect-new]').click();
    el('fieldEffectCustom').value = name;
    el('fieldEffectCustom').dispatchEvent(new w.Event('input', { bubbles: true }));
    el('addEffectCustomBtn').click();
  };
  el('openEffectPickerBtn').click();
  createEffect('拌粮');
  assert.ok(effect('拌粮'));
  assert.ok(el('stockEffectTagsField').classList.contains('is-open'));
  assert.equal(el('openEffectPickerBtn').getAttribute('aria-expanded'), 'true');
  assert.equal(el('effectPickerGrid').querySelectorAll('.effect-picker-cell').length > 19, true);
  assert.equal(el('effectPickerSearch'), null);
  assert.equal(el('effectPickerCommon'), null);
  el('effectPickerGrid').querySelector('[data-effect-new]').click();
  assert.ok(el('effectCreateCard').closest('.effect-create-wrap').classList.contains('is-open'));
  el('fieldEffectCustom').value = '<自定义>';
  el('fieldEffectCustom').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('addEffectCustomBtn').click();
  assert.ok(effect('<自定义>'));
  assert.equal(el('effectPickerCount').textContent, '已选 2 个');
  assert.equal(el('stockEffectTags').querySelector('自定义'), null);
  el('effectPickerDoneBtn').click();
  assert.ok(!el('stockEffectTagsField').classList.contains('is-open'));
  assert.equal(el('openEffectPickerBtn').getAttribute('aria-expanded'), 'false');
  set('fieldSubtype', '零食冻干');
  assert.ok(effect('<自定义>'));
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual(json(byId(legacySpec.id).effectTags), ['拌粮', '<自定义>']);
  assert.equal(byId(legacySpec.id).notes, '用户修改后的备注');
  assert.equal(byId(legacySpec.id).spec, '100g');
  assert.deepEqual(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok, true);
  const invalidTags = (await backup());
  invalidTags.items[0].effectTags = '拌粮';
  assert.match(storage.validateAndParseBackup(JSON.stringify(invalidTags)).error, /功效标签/);
  await persisted(s => assert.deepEqual(json(s.items.find(row => row.id === legacySpec.id).effectTags), ['拌粮', '<自定义>']));
  ui.openRestockModal(byId(legacySpec.id));
  assert.ok(effect('<自定义>'));
  assert.equal(el('fieldNotes').value, '用户修改后的备注');
  ui.closeItemModal();
  ui.openEditModal(supplySpec.id);
  assert.ok(!el('stockPackagingSupplementField').classList.contains('hidden-view'));
  assert.ok(el('stockEffectTagsField').classList.contains('hidden-view'));
  assert.equal(el('fieldSpec').value, '无香');
  ui.closeItemModal();
  const effectArchive = make('legacy-spec-archive', 0, '袋', { category: 'freeze', sourceBatchId: legacySpec.id });
  domain.copySharedMetadataToArchive(byId(legacySpec.id), effectArchive);
  assert.deepEqual(json(effectArchive.effectTags), ['拌粮', '<自定义>']);
  effectArchive.effectTags.push('独立数组');
  assert.equal(byId(legacySpec.id).effectTags.length, 2);

  const unmigrated = { ...json(byId(legacySpec.id)), notes: '旧备注' };
  delete unmigrated.legacySpecInNotes;
  reset(unmigrated);
  assert.ok(await save());
  await new Promise(resolve => storage.loadFromStorage(resolve));
  await settle();
  assert.equal(byId(legacySpec.id).notes, '旧备注；包装补充：100g');
  await persisted(s => assert.equal(s.items[0].notes, '旧备注；包装补充：100g'));
  byId(legacySpec.id).notes = '';
  assert.ok(await save());
  await new Promise(resolve => storage.loadFromStorage(resolve));
  assert.equal(byId(legacySpec.id).notes, '');

  reset();
  ui.openAddModal();
  chooseForm('med', '片剂');
  el('fieldPackagingEnabled').click();
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['箱', '盒']);
  set('fieldPackSize', '6');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldBrand', '测试牌');
  set('fieldName', '药片');
  set('fieldUsagePerItem', '20');
  set('fieldProdDate', today);
  assert.ok(el('stockUsageConfig').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  const tablet = state.items.find(row => row.name === '药片');
  assert.ok(tablet);
  assert.equal(tablet.unit, '盒');
  assert.deepEqual([tablet.feedUsageUnit, tablet.feedUsagePerItem, tablet.unit_net_weight_g, tablet.openDaysLimit], ['片', 20, null, null]);
  assert.equal(utils.formatInventoryItemSpec(tablet), '每盒20片');
  assert.equal(tablet.quantity, 6);
  assert.equal(tablet.purchasePackaging.size, 6);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  ui.openFeedModal(tablet.id, today);
  assert.equal(el('feedAmountInput').value, '1片', '默认按片，不是整盒');
  assert.deepEqual(Array.from(el('feedPortionChips').querySelectorAll('button:not(.hidden-view)'), button => button.textContent), ['半片', '1片', '2片']);
  assert.match(el('feedCareDeductHelp').textContent, /扣 1片，余 120片 → 119片/);
  assert.equal(el('feedMedicationUsageMode').value, 'continuous', '一盒分几天吃');
  if (!el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(byId(tablet.id).quantity, 6);
  assert.equal(byId(tablet.id).openRemainFraction, 0.95);
  assert.equal(byId(tablet.id).openedDate, today, '吃了一片，开封日期留着');
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(byId(tablet.id).quantity, 6);
  assert.equal(byId(tablet.id).isOpened, false);
  console.log('Shape units, powder and historical packaging pass');

  // 营养液写了容量：按 ml 直接扣，不用另填换算
  const tonic = make('tonic', 1, '瓶', { category: 'supp', subtype: '液体', unit_net_weight_g: null, unit_spec_value: 60, unit_spec_unit: '毫升' });
  assert.equal(ui.parseFeedPortion('3ml', tonic).fraction, 0.05);
  // 以前按片入库的照旧：编辑时只能在片、粒之间改，不会变成 20 盒
  const loosePills = make('loose-pills', 20, '片', { category: 'med', subtype: '片剂', unit_net_weight_g: null });
  const sharedCans = make('shared-cans', 6, '杯', { subtype: '餐盒', purchasePackaging: { count: 1, outerUnit: '盒', size: 6, seal: 'shared' } });
  reset(tonic, loosePills, sharedCans);
  ui.openEditModal(loosePills.id);
  assert.deepEqual(visibleUnits(), ['片', '粒']);
  assert.ok(!el('netWeightField').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual([byId(loosePills.id).unit, byId(loosePills.id).quantity], ['片', 20]);
  ui.openEditModal(sharedCans.id);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(sharedCans.id).purchasePackaging.seal, 'shared', '以前选过共用密封的照旧');
  // 「保鲜」只用于吃的
  for (const [category, fresh] of [['dry', true], ['treat', true], ['supp', false], ['med', false]]) {
    const jar = make('wording-' + category, 2, '瓶', { category, isOpened: true, openedDate: today, openDaysLimit: 30, openRemainFraction: 0.5 });
    reset(jar);
    ui.switchTab('pantry');
    assert.match(el('pantryList').textContent, fresh ? /开封保鲜期剩 30 天/ : /开封后使用期限剩 30 天/, category);
    ui.openEditModal(jar.id);
    assert.equal(/保鲜/.test(el('itemForm').textContent), fresh, category);
    ui.closeItemModal();
    jar.isOpened = false;
    ui.openFeedModal(jar.id, today);
    assert.equal(/保鲜/.test(el('feedForm').textContent), fresh, category);
    ui.closeFeedModal();
  }
  console.log('Liquid volume, loose pills and shared seal history pass');

  const noWeight = make('no-weight', 1, '杯');
  reset(noWeight);
  ui.openFeedModal(noWeight.id, today);
  set('feedAmountInput', '25g');
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedSplitAutoInfo').textContent, '份量无法换算，不会扣减库存');
  el('feedPortionChips').querySelector('[data-frac="0.5"]').click();
  assert.equal(el('feedDeductStock').checked, true);
  el('feedDeductStock').click();
  el('feedPortionChips').querySelector('[data-frac="0.5"]').click();
  assert.equal(el('feedDeductStock').checked, false);

  const undoMix = mixed();
  undoMix.flavors[0].openedDate = yesterday;
  undoMix.flavors[0].openRemainFraction = 0.75;
  reset(undoMix);
  ui.openFeedModal(undoMix.id, today);
  set('feedFlavorSelect', 'chicken');
  set('feedAmountInput', '半杯');
  assert.equal(el('feedSplitAutoInfo').textContent, '【鸡】扣25g，余38g → 13g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(undoMix.flavors[0].openRemainFraction, 0.25);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(undoMix.flavors[0].openRemainFraction, 0.75);
  assert.equal(state.logs.length, 0);

  const finishedBatch = make('undo-finished', 1, '杯', { isOpened: true, openedDate: yesterday, openRemainFraction: 0.5 });
  reset(finishedBatch);
  ui.openFeedModal(finishedBatch.id, today);
  set('feedAmountInput', '半杯');
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(finishedBatch.quantity, 0);
  assert.match(el('toastEl').textContent, /已记录.*撤销/);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(finishedBatch.quantity, 1);
  assert.equal(finishedBatch.openRemainFraction, 0.5);
  assert.equal(state.logs.length, 0);
  await persisted(s => {
    assert.equal(s.logs.length, 0);
    assert.equal(s.items.find(row => row.id === finishedBatch.id).openRemainFraction, 0.5);
  });

  const changedBatch = make('undo-conflict', 1, '杯');
  reset(changedBatch);
  feed(changedBatch, '半杯');
  await settle();
  changedBatch.portionRevision = 'newer-change';
  el('toastEl').querySelector('button').click();
  assert.match(el('toastEl').textContent, /无法安全撤销/);
  assert.equal(state.logs.length, 1);
  assert.equal(changedBatch.openRemainFraction, 0.5);
  const timedBatch = make('undo-timeout', 1, '杯');
  reset(timedBatch);
  feed(timedBatch, '半杯');
  await settle();
  await new Promise(resolve => setTimeout(resolve, 2500));
  assert.ok(!el('toastEl').classList.contains('hidden-view'));
  await new Promise(resolve => setTimeout(resolve, 2700));
  assert.ok(el('toastEl').classList.contains('hidden-view'));
  console.log('Automatic deduction, previews and safe undo pass');

  item = make('box', 2, '盒', { category: 'can', purchasePackaging: { count: 1, outerUnit: '盒', size: 4 }, unit_net_weight_g: 50, price: 3 });
  const boxArchive = make('empty_box', 0, '盒', { sourceBatchId: 'box' });
  const otherItem = make('other-unit', 1, '罐');
  reset(item, boxArchive, otherItem);
  domain.appendStockHistory({ action: 'consume', itemId: item.id, category: item.category, brand: item.brand,
    name: item.name, unit: '盒', deltaText: '-1盒', beforeQty: 3, afterQty: 2, note: '自由文字盒装备注' });
  domain.appendStockHistory({ action: 'adjust', itemId: otherItem.id, category: otherItem.category, brand: otherItem.brand,
    name: otherItem.name, unit: '罐', deltaText: '-1罐', beforeQty: 2, afterQty: 1 });
  state.logs.push(domain.sanitizeLog({ id: 'box-log', date: today, itemId: item.id, category: item.category,
    brand: item.brand, name: item.name, productUnit: '盒', amount: '半盒', note: '自由文字盒装备注' }));
  ui.openEditModal(item.id);
  assert.equal(el('fieldUnit').disabled, false);
  set('fieldUnit', '杯');
  assert.equal(el('unitChangeHint').textContent, '单位已由 盒 改为 杯：数量 2 不变，请确认每杯净含量。');
  el('itemForm').requestSubmit();
  assert.match(el('confirmMessage').textContent, /历史记录里的单位也会一起更新/);
  el('confirmOkBtn').click();
  await settle();
  await settle();
  assert.equal(byId('box').quantity, 2);
  assert.equal(byId('box').unit, '杯');
  assert.equal(byId('box').price, 3);
  assert.equal(byId('box').unit_net_weight_g, 50);
  assert.equal(byId('empty_box').unit, '杯');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box' && row.action === 'consume').unit, '杯');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box' && row.action === 'consume').deltaText, '-1杯');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box' && row.action === 'consume').note, '自由文字盒装备注');
  assert.equal(state.stockHistory.find(row => row.itemId === 'other-unit').unit, '罐');
  assert.equal(state.logs[0].productUnit, '杯');
  assert.equal(state.logs[0].amount, '半盒');
  assert.equal(ui.getFeedingAmount(state.logs[0]).primary, '半杯', '更正单位以后，以前的份量照样能换算');
  assert.equal(ui.getFeedingAmount(state.logs[0]).grams, 25);
  assert.equal(state.logs[0].note, '自由文字盒装备注');
  assert.equal(state.stockHistory[0].deltaText, '内包装单位由 盒 更正为 杯');
  pass(21);
  await settle();
  await persisted(s => { assert.equal(s.items[0].unit, '杯'); assert.equal(s.items[0].quantity, 2); });
  assert.ok(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)));
  assert.equal(byId('box').unit, '盒');
  assert.equal(byId('empty_box').unit, '盒');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box').unit, '盒');
  assert.equal(state.logs.find(row => row.id === 'box-log').productUnit, '盒');
  assert.ok(!state.stockHistory.some(row => row.deltaText === '内包装单位由 盒 更正为 杯'));
  pass(22);

  assert.equal(domain.stockUnitCorrectionError(make('fractional-unit', 0.5, '杯'), '盒'),
    '当前剩余数量不是整数，无法仅更正计数单位。');
  assert.equal(domain.stockUnitCorrectionError(make('unsupported-unit', 1, '箱'), '杯'), '该单位暂不支持更正。');
  assert.equal(domain.stockUnitCorrectionError(make('same-outer', 1, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 1 }
  }), '盒'), '内包装不能与外包装相同。');
  assert.equal(domain.rewriteStockUnitDelta('+2杯', '杯', '盒'), '+2盒');
  assert.equal(domain.rewriteStockUnitDelta('-1杯', '杯', '盒'), '-1盒');
  assert.equal(domain.rewriteStockUnitDelta('+1杯(余1/2杯)', '杯', '盒'), '+1盒(余1/2盒)');
  assert.equal(domain.rewriteStockUnitDelta('余25%杯', '杯', '盒'), '余25%盒');
  assert.equal(domain.rewriteStockUnitDelta('拆封 1杯', '杯', '盒'), '拆封 1盒');
  assert.equal(domain.rewriteStockUnitDelta('恢复整杯', '杯', '盒'), '恢复整盒');
  assert.equal(domain.rewriteStockUnitDelta('恢复整杯未拆', '杯', '盒'), '恢复整盒未拆');
  assert.equal(domain.rewriteStockUnitDelta('罐 → 杯', '杯', '盒'), '罐 → 盒');
  assert.equal(domain.rewriteStockUnitDelta('自由文字：送人1杯', '杯', '盒'), '自由文字：送人1杯');
  const archivedUnit = make('archived-unit', 0, '听', { sourceBatchId: 'parent-unit' });
  reset(archivedUnit);
  ui.openEditModal(archivedUnit.id);
  assert.equal(el('fieldUnit').value, '听');
  assert.ok(Array.from(el('fieldUnit').options).some(option => option.value === '听'));
  assert.equal(el('fieldUnit').disabled, true);
  assert.ok(el('unitChangeHint').classList.contains('hidden-view'));

  const cancelledUnit = make('cancelled-unit', 2, '杯', { unit_net_weight_g: 40 });
  reset(cancelledUnit);
  ui.openEditModal(cancelledUnit.id);
  set('fieldUnit', '盒');
  el('itemForm').requestSubmit();
  el('confirmCancelBtn').click();
  assert.equal(byId(cancelledUnit.id).unit, '杯');
  assert.equal(el('fieldUnit').value, '盒');
  assert.ok(!el('itemModalBackdrop').classList.contains('hidden-view'));
  assert.equal(state.stockHistory.length, 0);
  ui.closeItemModal();

  const unchangedFractional = make('unchanged-fractional', 0.5, '杯', { unit_net_weight_g: 40 });
  reset(unchangedFractional);
  ui.openEditModal(unchangedFractional.id);
  el('itemForm').requestSubmit();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(byId(unchangedFractional.id).unit, '杯');
  await settle();

  const rollbackItem = make('rollback-unit', 2, '杯', { unit_net_weight_g: 40, price: 5 });
  reset(rollbackItem);
  domain.appendStockHistory({ action: 'create', itemId: rollbackItem.id, category: rollbackItem.category,
    brand: rollbackItem.brand, name: rollbackItem.name, unit: '杯', deltaText: '+2杯', beforeQty: 0, afterQty: 2 });
  state.logs.push(domain.sanitizeLog({ id: 'rollback-log', date: today, itemId: rollbackItem.id,
    category: rollbackItem.category, brand: rollbackItem.brand, name: rollbackItem.name,
    productUnit: '杯', amount: '半杯', note: '保留杯字' }));
  const originalSaveToStorage = storage.saveToStorage;
  storage.saveToStorage = (_silent, done) => done(false);
  ui.openEditModal(rollbackItem.id);
  set('fieldUnit', '盒');
  el('itemForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  await settle();
  assert.equal(byId(rollbackItem.id).unit, '杯');
  assert.equal(state.stockHistory.length, 1);
  assert.equal(state.stockHistory[0].unit, '杯');
  assert.equal(state.logs[0].productUnit, '杯');
  assert.ok(!el('itemModalBackdrop').classList.contains('hidden-view'));
  storage.saveToStorage = originalSaveToStorage;
  ui.closeItemModal();
  const grainItem = make('grain-unit', 2, '粒', { category: 'med' });
  reset(grainItem);
  ui.openFeedModal(grainItem.id, today);
  assert.deepEqual(Array.from(w.document.querySelectorAll('#feedPortionChips [data-package-portion]'), button => button.textContent),
    ['1/4粒', '1/3粒', '半粒', '1粒']);
  ui.closeFeedModal();
  const legacyPortionItem = make('legacy-portion-unit', 2, '听');
  reset(legacyPortionItem);
  ui.openFeedModal(legacyPortionItem.id, today);
  assert.deepEqual(Array.from(w.document.querySelectorAll('#feedPortionChips [data-package-portion]'), button => button.textContent),
    ['1/4', '1/3', '1/2', '1听']);
  ui.closeFeedModal();
  console.log('Stock unit edit validation, legacy option and rollback pass');

  item = make('backup', 1, '杯', { spec: '规格备注', unit_net_weight_g: 50 });
  reset(item);
  feed(item, '46g');
  await settle();
  const partial = (await backup());
  assert.ok((await restore(partial, false)).ok);
  await persisted(s => {
    assert.equal(s.items[0].openRemainFraction, partial.items[0].openRemainFraction);
    assert.deepEqual(json(s.logs[0].portionChange), partial.logs[0].portionChange);
    assert.equal(s.stockHistory[0].id, partial.stockHistory[0].id);
  });
  pass(23);
  feed(byId('backup'), '4g');
  await settle();
  assert.equal(el('confirmTitle').textContent, '这杯已用完，是否核销？');
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId('backup').quantity, 0);
  assert.ok((await restore(partial)).ok);
  assert.equal(byId('backup').quantity, 0);
  assert.equal(state.logs.length, 2);
  await persisted(s => {
    assert.equal(s.items[0].quantity, 0);
    assert.ok(s.items[0].finishedDate);
    assert.equal(s.logs.length, 2);
  });
  pass(24);

  const readSummary = () => (ui.switchTab('pantry'), ['InStock', 'Expiring', 'Expired', 'Empty']).map((key, index) => [
    el('count' + key).textContent,
    el('count' + (index === 0 ? 'Stock' : key) + 'Pieces').textContent,
    el('count' + key).classList.contains('is-zero')
  ]);
  const soon = make('soon', 2, '罐', { expDate: utils.shiftDaysFromToday(20) });
  const later = make('later', 3, '袋', { expDate: utils.shiftDaysFromToday(45) });
  const more = make('more', 4, '杯', { expDate: utils.shiftDaysFromToday(75) });
  const last = make('last', 5, '杯', { expDate: utils.shiftDaysFromToday(105) });
  const countedByOpenDate = make('open-soon', 2, '盒', {
    isOpened: true, openedDate: today, openDaysLimit: 10, openRemainFraction: 0.25
  });
  const overdueTwice = make('overdue', 2, '罐', {
    expDate: yesterday, isOpened: true, openedDate: utils.shiftDaysFromToday(-2), openDaysLimit: 1
  });
  const sharedStock = make('shared-stock', 3, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4, seal: 'shared' }
  });
  const weighingStock = make('weight', 200, 'g', { expDate: yesterday });
  const archive = make('archive', 0, '罐', { name: '同款', consumedCount: 4, lastQuantity: 4 });
  const otherBatch = make('other-batch', 0, '罐', { name: '同款', lastQuantity: 3 });
  const partialArchive = make('shadow', 0, '罐', { sourceBatchId: soon.id, consumedCount: 2 });
  const duplicateArchive = make('duplicate-shadow', 0, '罐', { sourceBatchId: soon.id, consumedCount: 2 });
  reset(soon, later, more, last, countedByOpenDate, overdueTwice, sharedStock, weighingStock,
    archive, otherBatch, partialArchive, duplicateArchive);
  const fixturesBeforeRender = json(state.items);
  for (const [threshold, batches, pieces] of [[30, 2, 3], [60, 3, 6], [90, 4, 10], [120, 5, 15]]) {
    el('warnDaysGroup').querySelector('[data-warn-days="' + threshold + '"]').click();
    assert.equal(state.settings.warnDays, threshold);
    assert.deepEqual(readSummary(), [
      ['8', '共 19件', false], [String(batches), '共 ' + pieces + '件', false],
      ['2', '共 2件', false], ['3', '共 9件', false]
    ]);
  }
  assert.deepEqual(json(state.items), fixturesBeforeRender);
  el('statCardExpiring').click();
  assert.equal(state.statusFilter, 'expiring');
  assert.equal(readSummary()[1][1], '共 15件');
  reset(soon, make('legacy-archive', 0, '罐'));
  assert.deepEqual(readSummary()[2], ['0', '共 0件', true]);
  assert.deepEqual(readSummary()[3], ['1', '件数未明', false]);
  reset(archive, make('conflict', 0, '罐', { sourceBatchId: archive.id, consumedCount: 5 }));
  assert.equal(readSummary()[3][1], '件数未明');
  reset(make('shared-archive', 0, '杯', {
    consumedCount: 3, purchasePackaging: { count: 1, outerUnit: '盒', size: 4, seal: 'shared' }
  }));
  assert.equal(readSummary()[3][1], '件数未明');
  reset(make('weight-archive', 0, 'g', { consumedCount: 150 }));
  assert.deepEqual(readSummary()[3], ['1', '共 0件', false]);
  reset();
  assert.deepEqual(readSummary(), Array.from({ length: 4 }, () => ['0', '共 0件', true]));
  await settle();
  console.log('Summary cards pass');

  assert.equal(el('stockDetailsBtn'), null);
  assert.equal(el('stockQuantityDetails'), null);
  storage.applyLoadedSettings({ stockDetailsExpanded: true, stockQuantityDetailsOpen: true });
  assert.equal(state.settings.stockDetailsExpanded, undefined);
  assert.equal(state.settings.stockQuantityDetailsOpen, undefined);
  const assertDetail = (unit, quantity, labels) => {
    const count = domain.summarizeStockQuantity(state.items).units[unit];
    const status = domain.summarizeStockDetailStatuses(state.items)[unit];
    assert.equal(count.sealed + count.opened, quantity);
    assert.deepEqual([
      count.opened ? '开封 ' + count.opened : '',
      status.expiring ? '临期 ' + status.expiring : '',
      status.expired ? '过期 ' + status.expired : '',
      status.unknown ? '保质期状态待确认 ' + status.unknown : ''
    ].filter(Boolean), labels);
  };
  const assertPieceTotalsMatchDetails = () => {
    const pieces = Object.values(domain.summarizeStockDetailStatuses(state.items));
    for (const [id, status] of [['countExpiringPieces', 'expiring'], ['countExpiredPieces', 'expired']]) {
      assert.equal(el(id).textContent, '共 ' + pieces.reduce((sum, row) => sum + row[status], 0) + '件');
    }
  };

  const screenshotCans = make('three-cans', 3, '罐', {
    isOpened: true, openedDate: today, openDaysLimit: 1, openRemainFraction: 0.25
  });
  const screenshotBag = make('soon-single-bag', 1, '袋', { expDate: today });
  const freshBag = make('fresh-single-bag', 1, '袋');
  reset(screenshotCans, screenshotBag, freshBag);
  assertDetail('罐', 3, ['开封 1', '临期 1']);
  assertDetail('袋', 2, ['临期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 2件', false]);
  assertPieceTotalsMatchDetails();

  const eight = make('eight', 8, '罐');
  const twoBags = make('soon-bags', 2, '袋', { expDate: today });
  reset(eight, twoBags);
  assertDetail('罐', 8, []);
  assertDetail('袋', 2, ['临期 2']);
  Object.assign(eight, { isOpened: true, openedDate: today, openDaysLimit: 11, openRemainFraction: 0.25 });
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1']);
  eight.openDaysLimit = 2;
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '临期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 3件', false]);
  assertPieceTotalsMatchDetails();
  eight.expDate = today;
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '临期 8']);
  assert.deepEqual(readSummary()[1], ['2', '共 10件', false]);
  assertPieceTotalsMatchDetails();
  eight.openedDate = utils.shiftDaysFromToday(-3);
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '临期 7', '过期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 9件', false]);
  assert.deepEqual(readSummary()[2], ['1', '共 1件', false]);
  assertPieceTotalsMatchDetails();
  eight.expDate = '2099-01-01';
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '过期 1']);
  assert.deepEqual(readSummary()[2], ['1', '共 1件', false]);
  assertPieceTotalsMatchDetails();
  eight.expDate = yesterday;
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '过期 8']);
  eight.expDate = '2099-01-01';
  eight.openedDate = '';
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '保质期状态待确认 1']);

  const flavors = mixed();
  Object.assign(flavors, { expDate: utils.shiftDaysFromToday(40), openDaysLimit: 3 });
  flavors.flavors[0].openedDate = utils.shiftDaysFromToday(-4);
  flavors.flavors[1].openedDate = today;
  const sharedDetail = make('shared-detail', 3, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4, seal: 'shared' },
    isOpened: true, openedDate: today, openDaysLimit: 2
  });
  const noUnit = make('legacy-no-unit', 1, null);
  reset(flavors, sharedDetail, weighingStock, noUnit);
  assertDetail('杯', 2, ['开封 2', '临期 1', '过期 1']);
  assertDetail('盒', 1, ['开封 1', '临期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 2件', false]);
  assert.deepEqual(readSummary()[2], ['2', '共 1件', false]);
  assertPieceTotalsMatchDetails();
  state.catFilter = 'med';
  state.brandFilter = '不存在的品牌';
  state.searchQuery = '不存在的商品';
  state.pantryPage = 2;
  renderEveryTab();
  console.log('Stock packaging count rules pass');

  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.searchQuery = '';
  state.pantryPage = 1;
  state.pantryDisplayMode = 'card';
  state.pantryPageSize = 20;
  const openedCardItem = make('opened-card', 3, '罐', {
    prodDate: utils.shiftDaysFromToday(-20), expDate: utils.shiftDaysFromToday(20),
    isOpened: true, openedDate: utils.shiftDaysFromToday(-3), openDaysLimit: 4,
    openRemainFraction: 0.25, eatenCount: 1, palatability: 'ok'
  });
  const unopenedCardItem = make('unopened-card', 2, '杯', { prodDate: today, openDaysLimit: 4, eatenCount: 2 });
  const defaultLimitItem = make('default-limit', 1, '罐', { isOpened: true, openedDate: today });
  const longLimitItem = make('long-limit', 1, '罐', { isOpened: true, openedDate: today, openDaysLimit: 45 });
  const twoDayItem = make('two-day-limit', 3, '罐', { isOpened: true, openedDate: today, openDaysLimit: 2, openRemainFraction: 0.75 });
  const missingLimitItem = make('missing-limit', 1, '罐', { isOpened: true, openedDate: today });
  delete missingLimitItem.openDaysLimit;
  const salmonFins = make('salmon-fins', 1, '袋', {
    brand: 'GOURMATE', name: 'King Salmon Fins', isOpened: true, openedDate: today
  });
  const partlyUsedCan = make('partly-used-can', 1, '罐', {
    isOpened: true, openedDate: today, openRemainFraction: 0.25
  });
  const multiCardItem = mixed();
  multiCardItem.openDaysLimit = 4;
  multiCardItem.flavors[0].openedDate = utils.shiftDaysFromToday(-2);
  multiCardItem.flavors[0].openRemainFraction = 0.5;
  multiCardItem.flavors[1].openedDate = utils.shiftDaysFromToday(-3);
  multiCardItem.flavors[1].openRemainFraction = 0.25;
  const sharedMixed = mixed();
  sharedMixed.id = 'shared-mixed-card';
  sharedMixed.purchasePackaging.seal = 'shared';
  sharedMixed.isOpened = true;
  sharedMixed.openedDate = today;
  sharedMixed.openDaysLimit = 4;
  sharedMixed.flavors[0].openedDate = yesterday;
  sharedMixed.flavors[0].openRemainFraction = 0.5;
  sharedMixed.flavors[1].openedDate = today;
  sharedMixed.flavors[1].openRemainFraction = 0.25;
  reset(openedCardItem, unopenedCardItem, defaultLimitItem, longLimitItem, twoDayItem, missingLimitItem, multiCardItem, sharedDetail, salmonFins, partlyUsedCan);
  const card = id => w.document.querySelector('[data-action="item-history"][data-id="' + id + '"]').closest('article');

  const confirmOpenItem = make('confirm-open', 2, '袋', { openDaysLimit: 1 });
  reset(confirmOpenItem);
  domain.appendStockHistory({ action: 'create', date: utils.shiftDaysFromToday(-3), itemId: confirmOpenItem.id,
    category: confirmOpenItem.category, brand: confirmOpenItem.brand, name: confirmOpenItem.name, unit: confirmOpenItem.unit });
  await settle();
  if (storage.isSessionProtected()) {
    const retryResult = await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })));
    assert.equal(retryResult.ok, true, 'synthetic interaction state must be fully persisted before UI actions');
  }
  assert.equal(storage.canMutate(), true, 'the following interaction suite starts from a verified persisted baseline');
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  let openCard = card(confirmOpenItem.id);
  assert.equal(openCard.querySelector('[data-action="card-menu"] use').getAttribute('href'), '#ui-more-vertical');
  openCard.querySelector('[data-action="card-menu"]').click();
  assert.deepEqual(Array.from(openCard.querySelectorAll('.card-overflow-menu .card-overflow-title'), node => node.textContent),
    ['记开封', '标记已吃完', '编辑', '删除']);
  const menuOpenRow = openCard.querySelector('.card-overflow-menu [data-action="toggle-open"]');
  assert.equal(menuOpenRow.querySelector('.card-overflow-subtitle').textContent, '从在库拆 1 ' + confirmOpenItem.unit);
  assert.deepEqual(Array.from(openCard.querySelectorAll('.card-overflow-menu .icon-tile'), tile => tile.className),
    ['icon-tile icon-tile--accent', 'icon-tile icon-tile--neutral', 'icon-tile icon-tile--neutral', 'icon-tile icon-tile--danger']);
  assert.equal(menuOpenRow.querySelector('.icon-tile use').getAttribute('href'), '#ui-' + w.MeowPantry.ICON_OPEN);
  assert.equal(w.MeowPantry.ICON_OPEN, 'scissors');
  const firstOpenButton = openCard.querySelector('[data-action="toggle-open"]');
  assert.ok(openCard.isConnected && firstOpenButton.isConnected, 'opening action must use the current rendered card');
  firstOpenButton.click();
  assert.equal(el('confirmTitle').textContent, '确认记录开封？');
  assert.match(el('confirmMessage').textContent, new RegExp(today));
  assert.equal(el('confirmOkBtn').textContent, '确认开封');
  assert.ok(el('confirmModalBackdrop').classList.contains('confirm-open-action'));
  assert.ok(el('confirmModalBackdrop').classList.contains('confirm-open-date'));
  assert.match(el('confirmModalBackdrop').querySelector('.delete-log-subtitle').textContent, new RegExp(confirmOpenItem.name));
  assert.ok(el('confirmMessage').querySelector('strong'), 'the opening date is emphasised in the message');
  assert.equal(el('confirmOpenDateWrap').querySelector('.open-date-field-label').textContent, '开封日期');
  assert.equal(el('confirmOpenDateWrap').querySelector('[data-open-date-offset="0"]').getAttribute('aria-pressed'), 'true');
  assert.ok(el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-1"]').classList.contains('choice-chip'));
  el('confirmModalBackdrop').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(confirmOpenItem.isOpened, false);
  openCard = card(confirmOpenItem.id);
  openCard.querySelector('[data-action="card-menu"]').click();
  openCard.querySelector('[data-action="toggle-open"]').click();
  assert.equal(el('confirmOpenDateInput').value, today);
  assert.ok(el('confirmOpenDateWrap').querySelector('[data-open-date-offset="0"]').classList.contains('active'));
  set('confirmOpenDateInput', utils.shiftDaysFromToday(1));
  assert.match(el('confirmOpenDateWrap').querySelector('[data-open-date-error]').textContent, /不能晚于今天/);
  assert.equal(el('confirmOkBtn').disabled, true);
  el('confirmOkBtn').click();
  assert.equal(confirmOpenItem.isOpened, false);
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-7"]').click();
  assert.equal(el('confirmOpenDateWrap').querySelector('[data-open-date-error]').textContent, '');
  assert.equal(el('confirmOkBtn').disabled, false);
  el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-3"]').click();
  assert.ok(!el('confirmOpenDateWrap').querySelector('[data-open-date-warning]').classList.contains('hidden-view'));
  el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-1"]').click();
  assert.equal(el('confirmOpenDateWrap').querySelector('[data-open-date-error]').textContent, '');
  assert.match(el('confirmMessage').textContent, new RegExp(yesterday));
  const openedToastStart = toastHistory.length;
  el('confirmOkBtn').click();
  assert.equal(confirmOpenItem.isOpened, true);
  assert.equal(confirmOpenItem.openedDate, yesterday);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const openedMenu = card(confirmOpenItem.id).querySelector('.card-overflow-menu');
  assert.equal(openedMenu.querySelector('[data-action="toggle-open"]'), null, 'nothing unopened: no 记开封 row');
  assert.deepEqual(Array.from(openedMenu.children, node => node.tagName === 'HR' ? 'hr' : node.dataset.action),
    ['change-left', 'edit', 'hr', 'delete'], 'no 记开封 row; 还剩多少 then 编辑, divider kept');
  assert.equal(w.document.body.textContent.includes('没有未开封的了'), false);
  assert.match(await waitForToast(openedToastStart, new RegExp(yesterday)),
    new RegExp(yesterday));

  const menuFlavorItem = mixed();
  reset(menuFlavorItem);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const multiCard = card(menuFlavorItem.id);
  multiCard.querySelector('[data-action="card-menu"]').click();
  const multiOpen = multiCard.querySelector('[data-action="toggle-open"]');
  assert.ok(multiOpen);
  multiOpen.click();
  assert.ok(!el('flavorOpenModalBackdrop').classList.contains('hidden-view'));
  const pullDown = zone => [['touchstart', 'touches', 10], ['touchend', 'changedTouches', 160]].forEach(([type, key, y]) => {
    const event = new w.Event(type, { bubbles: true });
    event[key] = [{ clientX: 50, clientY: y }];
    zone.dispatchEvent(event);
  });
  pullDown(el('flavorOpenModalTitle'));
  assert.ok(el('flavorOpenModalBackdrop').classList.contains('hidden-view'), 'Pulling the header down closes the sheet');
  ui.openConfirm('确认操作', '说明', '确定', () => {});
  pullDown(el('confirmTitle'));
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'), 'A plain confirmation can be pulled down too');
  ui.openConfirm('说明类', '说明', '确定', () => {}, { confirmTone: 'accent' });
  assert.ok(el('confirmCard').classList.contains('hidden-view'), 'a text-only confirmation has no empty card');
  assert.ok(el('confirmFacts').classList.contains('hidden-view'));
  ui.closeConfirm();
  ui.openConfirm('对比', '说明', '确定', () => {}, { confirmTone: 'accent', facts: [{ label: '你填的', value: '<i>柜</i>', note: '新' }] });
  assert.ok(!el('confirmFacts').classList.contains('hidden-view'));
  assert.equal(el('confirmFacts').textContent, '你填的<i>柜</i>新', 'facts are escaped');
  ui.closeConfirm();
  ui.openConfirm('核销', '说明', '确定', () => {}, { label: '记入每日记录', redemption: { quantity: 3, unit: '罐' } });
  assert.equal(el('confirmStockQuantityWrap').parentElement, el('confirmExtraOptionWrap').parentElement, 'quantity and checkbox share one row');
  assert.ok(!el('confirmOptionRow').classList.contains('hidden-view'));
  assert.ok(el('confirmMealQuantityWrap').classList.contains('hidden-view'));
  el('confirmStockQuantity').value = '3';
  el('confirmExtraCheckbox').checked = true;
  el('confirmExtraCheckbox').dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.ok(!el('confirmMealQuantityWrap').classList.contains('hidden-view'));
  assert.equal(el('confirmMealQuantityLabel').textContent, '实际吃了几罐');
  ui.closeConfirm();
  ui.openConfirm('删除', '', '删除', () => {}, { label: '同时退回库存', deleteLog: { category: 'can', item: { category: 'can' }, cover: w.MeowPantry.getItemCoverSrc({ category: 'can' }), name: '<b>罐</b>', meta: '今天', amount: '1 罐', restore: '' } });
  assert.ok(el('deleteLogCategoryIcon').querySelector('img'), 'the record shows the product picture');
  assert.equal(el('deleteLogName').textContent, '<b>罐</b>');
  ui.closeConfirm();
  let pulledCancel = 0;
  let pulledConfirm = 0;
  ui.openConfirm('备份', '说明', '确定', () => { pulledConfirm++; }, { backupConfirm: true, onCancel: () => { pulledCancel++; } });
  pullDown(el('confirmTitle'));
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'), 'A confirmation with a grip can be pulled down');
  assert.deepEqual([pulledCancel, pulledConfirm], [1, 0], 'Pulling down cancels');
  ui.openFlavorOpenModal(menuFlavorItem);
  assert.deepEqual(Array.from(el('flavorOpenOptions').querySelectorAll('strong'), node => node.textContent), ['鸡', '鱼']);
  assert.equal(el('confirmFlavorOpenBtn').disabled, true);
  el('flavorOpenOptions').querySelector('input[value="chicken"]').click();
  assert.equal(el('confirmFlavorOpenBtn').disabled, false);
  el('flavorOpenDatePicker').querySelector('[data-open-date-offset="-3"]').click();
  el('confirmFlavorOpenBtn').click();
  assert.equal(menuFlavorItem.flavors[0].openedDate, utils.shiftDaysFromToday(-3));
  assert.equal(menuFlavorItem.flavors[1].openedDate, '');
  assert.ok(el('flavorOpenModalBackdrop').classList.contains('hidden-view'));
  await settle();
  console.log('Single and multi-flavor menu opening confirmation pass');
  reset(openedCardItem, unopenedCardItem, defaultLimitItem, longLimitItem, twoDayItem, missingLimitItem, multiCardItem, sharedDetail, sharedMixed, salmonFins, partlyUsedCan);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const progress = id => card(id).querySelector('.detail-card-open-progress');
  const checkProgress = (id, label, tone, width, limit = 4) => {
    const bar = progress(id);
    assert.equal(bar.querySelector('strong').textContent, label);
    assert.equal(bar.querySelector('.detail-card-open-progress-label > span').textContent, '共 ' + limit + '天');
    assert.ok(bar.classList.contains('detail-card-open-progress--' + tone));
    assert.equal(bar.querySelector('.progress-bar').style.width, width);
  };
  checkProgress(openedCardItem.id, '开封保鲜期剩 1 天', 'urgent', '25%');
  const flavorGroups = card(multiCardItem.id).querySelectorAll('.detail-card-open-flavor');
  assert.equal(flavorGroups.length, 2);
  assert.equal(card(multiCardItem.id).querySelectorAll('.detail-card-open-paw').length, 0,
    'the paw is drawn by the shared CSS ::after, not an extra SVG');
  const pantryCss = require('fs').readFileSync(require('path').join(__dirname, '..', 'css', 'pantry.css'), 'utf8');
  assert.match(pantryCss, /:is\(\.detail-card-shelf, \.detail-card-open-stock\)\.is-primary \.progress-bar::after \{[^}]*-webkit-mask-image: var\(--paw-mask\)[^}]*[^-]mask-image: var\(--paw-mask\)/,
    'shelf and opened primary bars share one paw');
  assert.deepEqual(Array.from(flavorGroups, group => group.querySelector('.detail-card-open-summary').textContent),
    ['鸡 开封余 1/2杯开封日期 ' + multiCardItem.flavors[0].openedDate,
      '鱼 开封余 1/4杯开封日期 ' + multiCardItem.flavors[1].openedDate]);
  assert.deepEqual(Array.from(flavorGroups, group => group.querySelector('.detail-card-open-progress strong').textContent),
    ['开封保鲜期剩 2 天', '开封保鲜期剩 1 天']);
  assert.deepEqual(Array.from(flavorGroups, group => group.querySelector('.progress-bar').style.width), ['50%', '25%']);
  flavorGroups[1].querySelector('[data-open-progress]').click();
  assert.equal(flavorGroups[1].querySelector('.detail-card-shelf-tip').textContent, '开封保鲜期剩余 25.0%');
  assert.equal(card(multiCardItem.id).querySelector('.flavor-stock'), null);
  assert.equal(card(sharedMixed.id).querySelectorAll('.detail-card-open-progress').length, 1);
  assert.equal(card(sharedMixed.id).querySelector('.detail-card-open-flavor'), null);
  assert.equal(card(sharedMixed.id).querySelector('.detail-card-open-date').textContent, '开封日期 ' + today);
  assert.equal(card(sharedMixed.id).querySelector('.detail-card-open-progress strong').textContent, '开封保鲜期剩 4 天');
  assert.equal(card(sharedMixed.id).querySelector('.flavor-stock'), null);
  multiCardItem.flavors[0].name = '<鸡>';
  multiCardItem.flavors[0].openedDate = utils.shiftDaysFromToday(-5);
  ui.renderPantry();
  const expiredGroup = card(multiCardItem.id).querySelector('.detail-card-open-flavor');
  assert.equal(expiredGroup.querySelector('.detail-card-open-flavor-stock strong').textContent, '<鸡>');
  assert.equal(expiredGroup.querySelector('.detail-card-open-progress strong').textContent, '开封保鲜期已过 1 天');
  assert.equal(expiredGroup.querySelector('.progress-bar').style.width, '0%');
  multiCardItem.flavors[0].name = '鸡';
  multiCardItem.flavors[0].openedDate = utils.shiftDaysFromToday(-2);
  multiCardItem.flavors[0].openRemainFraction = 0;
  multiCardItem.flavors[1].quantity = 0;
  multiCardItem.openDaysLimit = null;
  ui.renderPantry();
  const unknownGroup = card(multiCardItem.id).querySelectorAll('.detail-card-open-flavor');
  assert.equal(unknownGroup.length, 1);
  assert.match(unknownGroup[0].textContent, /鸡 开封余 未记录/);
  assert.equal(unknownGroup[0].querySelector('.detail-card-open-progress'), null);
  multiCardItem.flavors[0].openRemainFraction = 0.5;
  multiCardItem.flavors[1].quantity = 1;
  multiCardItem.openDaysLimit = 4;
  ui.renderPantry();
  checkProgress(twoDayItem.id, '开封保鲜期剩 2 天', 'urgent', '100%', 2);
  assert.equal(card(twoDayItem.id).querySelector('.detail-card-open-badge'), null);
  assert.ok(card(twoDayItem.id).querySelector('.detail-card-open-stock--urgent'));
  assert.ok(progress(defaultLimitItem.id));
  checkProgress(longLimitItem.id, '开封保鲜期剩 45 天', 'fresh', '100%', 45);
  for (const entry of [unopenedCardItem, missingLimitItem]) assert.equal(progress(entry.id), null);
  assert.ok(card(missingLimitItem.id).querySelector('.detail-card-expiry-days'));
  twoDayItem.openedDate = utils.shiftDaysFromToday(-1);
  ui.renderPantry();
  checkProgress(twoDayItem.id, '开封保鲜期剩 1 天', 'urgent', '50%', 2);
  const activeCard = card(openedCardItem.id);
  const banner = activeCard.querySelector('.detail-card-open-stock');
  const summary = banner.firstElementChild;
  assert.ok(summary.matches('.detail-card-open-summary'));
  assert.equal(summary.querySelector('.detail-card-stock-text').textContent, '余 1/4罐');
  assert.doesNotMatch(summary.textContent, /已用/);
  assert.equal(activeCard.querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封 1罐');
  assert.equal(activeCard.querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 1罐');
  const detailedPalatability = activeCard.querySelector('.detail-card-tags .detail-card-palatability');
  assert.equal(detailedPalatability.getAttribute('aria-label'), '正常吃');
  assert.equal(detailedPalatability.textContent, '😋');
  const detailedTip = detailedPalatability.nextElementSibling;
  assert.equal(detailedTip.textContent, '😋 正常吃');
  assert.equal(detailedTip.hidden, true);
  detailedPalatability.click();
  assert.equal(detailedPalatability.getAttribute('aria-expanded'), 'true');
  assert.equal(detailedTip.hidden, false);
  detailedPalatability.click();
  assert.equal(detailedPalatability.getAttribute('aria-expanded'), 'false');
  assert.equal(detailedTip.hidden, true);
  detailedPalatability.click();
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(detailedTip.hidden, true);
  assert.equal(activeCard.querySelector('.detail-card-stock-tags .detail-card-palatability'), null);
  assert.deepEqual(Array.from(activeCard.querySelector('.detail-card-identity').children, node => node.className),
    ['detail-card-category', 'detail-card-brand']);
  assert.equal(summary.lastElementChild.textContent, '开封日期 ' + openedCardItem.openedDate);
  assert.equal(summary.nextElementSibling, progress(openedCardItem.id));
  assert.deepEqual(Array.from(progress(openedCardItem.id).children, child => child.className),
    ['detail-card-open-progress-label', 'progress-track', 'detail-card-shelf-tip hidden-view']);
  for (const opened of [openedCardItem, multiCardItem, sharedDetail]) {
    const actions = card(opened.id).querySelector('.detail-card-actions');
    assert.equal(actions.querySelector('.cat-stock-column--stock').getAttribute('aria-label'),
      '在库 ' + opened.quantity + opened.unit);
    assert.deepEqual(Array.from(actions.querySelectorAll('button'), button => button.dataset.action), ['item-history', 'log-feed']);
  }
  assert.equal(card(multiCardItem.id).querySelector('.detail-card-open-flavor-stock strong').textContent, '鸡');
  assert.equal(card(sharedDetail.id).querySelector('.detail-card-open-summary .detail-card-stock-text').textContent, '共用包装已开封');
  const unopenedCard = card(unopenedCardItem.id);
  assert.equal(unopenedCard.querySelector('.detail-card-open-stock'), null);
  assert.equal(unopenedCard.querySelector('.cat-stock-column--stock').getAttribute('aria-label'), '在库 2杯');
  assert.equal(unopenedCard.querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 2杯');
  assert.deepEqual(Array.from(unopenedCard.querySelectorAll('.cat-stock-label'), label => label.textContent),
    ['在库 2', '开封 0', '已用 2']);
  assert.equal(unopenedCard.querySelector('.cat-stock-label small'), null);
  assert.equal(card(multiCardItem.id).querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封 2杯');
  assert.equal(card(sharedMixed.id).querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封 1盒');
  assert.deepEqual(Array.from(card(sharedMixed.id).querySelectorAll('.cat-stock-label small'), unit => unit.textContent),
    [sharedMixed.unit, '盒', sharedMixed.unit]);
  assert.ok(unopenedCard.querySelector('.cat-stock-column--opened').classList.contains('is-zero'));
  assert.ok(Array.from(activeCard.querySelectorAll('.cat-stock-icon')).every(svg => svg.getAttribute('aria-hidden') === 'true'));
  const checkOpenedStock = (item, expected) => {
    const row = card(item.id).querySelector('.detail-card-open-summary');
    assert.equal(row.querySelector('.detail-card-stock-text').textContent, expected);
    assert.equal(row.querySelector('.detail-card-open-date').textContent, '开封日期 ' + item.openedDate);
  };
  checkOpenedStock(salmonFins, '已开封 1袋');
  checkOpenedStock(partlyUsedCan, '余 1/4罐');
  checkOpenedStock(twoDayItem, '余 3/4罐');
  salmonFins.quantity = 3;
  ui.renderPantry();
  checkOpenedStock(salmonFins, '已开封 1袋');
  assert.equal(activeCard.querySelector('[data-shelf-progress]').getAttribute('aria-label'), '保质期剩余 50.0%');
  assert.equal(unopenedCard.querySelector('[data-shelf-progress]').getAttribute('aria-label'), '保质期剩余 100.0%');
  assert.ok(card(openedCardItem.id).querySelector('.detail-card-shelf-tip').classList.contains('hidden-view'));
  card(openedCardItem.id).querySelector('[data-shelf-progress]').click();
  assert.equal(card(openedCardItem.id).querySelector('.detail-card-shelf-tip').textContent, '保质期剩余 50.0%');
  const openTrack = progress(openedCardItem.id).querySelector('[data-open-progress]');
  openTrack.click();
  const openTip = progress(openedCardItem.id).querySelector('.detail-card-shelf-tip');
  assert.equal(openTip.textContent, '开封保鲜期剩余 25.0%');
  assert.ok(!openTip.classList.contains('hidden-view'));
  assert.ok(card(openedCardItem.id).querySelector('.detail-card-shelf .detail-card-shelf-tip').classList.contains('hidden-view'));
  ui.renderPantry();
  const shelfBefore = card(openedCardItem.id).querySelector('.detail-card-shelf').outerHTML;
  for (const [elapsed, label, tone, width] of [
    [0, '开封保鲜期剩 4 天', 'warning', '100%'],
    [1, '开封保鲜期剩 3 天', 'urgent', '75%'],
    [2, '开封保鲜期剩 2 天', 'urgent', '50%'],
    [4, '开封保鲜期今天到期', 'urgent', '0%'],
    [5, '开封保鲜期已过 1 天', 'expired', '0%']
  ]) {
    openedCardItem.openedDate = utils.shiftDaysFromToday(-elapsed);
    ui.renderPantry();
    checkProgress(openedCardItem.id, label, tone, width);
    assert.equal(card(openedCardItem.id).querySelector('.detail-card-shelf').outerHTML, shelfBefore);
  }
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactOpened = w.document.querySelector('.compact-stock-card[data-id="' + openedCardItem.id + '"]');
  const compactUnopened = w.document.querySelector('.compact-stock-card[data-id="' + unopenedCardItem.id + '"]');
  assert.equal(compactOpened.querySelector('[data-action="card-menu"]'), null);
  assert.match(compactOpened.querySelector('.compact-summary-stock').textContent, /在库 3罐 · 开封 1 · 已用 1/);
  assert.equal(compactOpened.querySelector('.compact-swipe-action').textContent, '记喂食');
  assert.equal(compactOpened.querySelector('.compact-swipe-action use').getAttribute('href'), '#feed-paw');
  assert.doesNotMatch(compactOpened.textContent, /😋/);
  assert.equal(compactOpened.querySelector('.compact-summary-status').textContent, '开封过期 1 天');
  assert.equal(compactOpened.querySelector('.compact-summary-progress span').style.width, '0%', '已过期，剩余是 0');
  assert.ok(compactOpened.querySelector('.compact-summary-progress').classList.contains('is-over'));
  assert.equal(compactUnopened.querySelector('.compact-summary-progress span').style.width, '100%');
  assert.equal(w.document.querySelector('.compact-stock-card[data-id="' + multiCardItem.id + '"] .compact-summary-status').textContent, '开封剩 1 天');
  compactOpened.querySelector('.compact-row-main').click();
  assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
  assert.equal(el('pantryDetailBody').querySelector('.detail-card-palatability').getAttribute('aria-label'), '正常吃');
  assert.ok(el('pantryDetailBody').querySelector('[data-action="card-menu"]'));
  el('pantryDetailBody').querySelector('[data-action="log-feed"]').click();
  assert.ok(!el('feedModalBackdrop').classList.contains('hidden-view'));
  el('feedModalBackdrop').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
  ui.closePantryDetail();
  state.pantryDisplayMode = 'card';
  openedCardItem.openedDate = '';
  ui.renderPantry();
  assert.ok(card(openedCardItem.id).querySelector('.btn-feed').classList.contains('inventory-primary-action'));
  assert.equal(card(openedCardItem.id).querySelector('.btn-feed use').getAttribute('href'), '#feed-paw');
  assert.equal(progress(openedCardItem.id), null);
  assert.ok(card(openedCardItem.id).querySelector('.detail-card-open-summary .detail-card-stock-text'));
  assert.equal(card(openedCardItem.id).querySelector('.detail-card-open-date'), null);
  console.log('Opened card layout and progress pass');

  state.pantryDisplayMode = 'compact';
  for (const [expiry, opening, expected, tone] of [
    [-3, 1, '过期 3 天', 'danger'],
    [5, -2, '开封过期 2 天', 'danger'],
    [20, 0, '开封今天到期', 'danger'],
    [20, 7, '开封剩 7 天', 'warning'],
    [20, 8, '开封剩 8 天', 'warning'],
    [0, null, '剩 0 天', 'danger'],
    [null, 4, '开封剩 4 天', 'warning'],
    [null, null, '未填写到期日期', 'unknown']
  ]) {
    const entry = make('compact-case', 1, '罐', {
      expDate: expiry === null ? '' : utils.shiftDaysFromToday(expiry),
      isOpened: opening !== null,
      openedDate: opening === null ? '' : utils.shiftDaysFromToday(opening - 20),
      openDaysLimit: 20
    });
    reset(entry);
    const row = w.document.querySelector('.compact-stock-card');
    assert.equal(row.querySelector('.compact-summary-status').textContent, expected);
    assert.ok(row.classList.contains('compact-tone--' + tone));
  }
  for (const [id, extra, expected] of [
    ['supply-no-date', { expDate: '' }, null],
    ['supply-opening', { expDate: '', isOpened: true, openedDate: today, openDaysLimit: 20 }, '开封剩 20 天'],
    ['supply-expiry', { expDate: utils.shiftDaysFromToday(30) }, '剩 30 天']
  ]) {
    reset(make(id, 1, '瓶', { category: 'supplies', ...extra }));
    const status = el('pantryList').querySelector('.compact-summary-status');
    assert.equal(status ? status.textContent : null, expected);
  }
  for (const item of [
    make('spec-food', 1, '支', { category: 'treat', unit_net_weight_g: 14, spec: '113克' }),
    make('spec-supply', 1, '包', { category: 'supplies', unit_spec_value: 150, unit_spec_unit: '克', spec: '150g' }),
    make('spec-supplement', 1, '瓶', { category: 'supp', unit_spec_value: 100, unit_spec_unit: '毫升', spec: '100ml' })
  ]) {
    reset(item);
    const expected = utils.formatInventoryItemSpec(item);
    assert.equal(el('pantryList').querySelector('.compact-summary-spec').textContent, expected);
    const detail = batchDetail(item.id);
    assert.ok(detail.textContent.includes(expected));
    state.pantryDisplayMode = 'card';
    ui.renderPantry();
    assert.ok(el('pantryList').textContent.includes(expected));
    state.pantryDisplayMode = 'compact';
  }
  const missingDates = make('missing-dates', 1, '罐', { expDate: '', isOpened: true, openedDate: today, openDaysLimit: null });
  reset(missingDates);
  assert.ok(w.document.querySelector('.compact-summary-progress').classList.contains('is-empty'));
  missingDates.expDate = yesterday;
  ui.renderPantry();
  assert.ok(w.document.querySelector('.compact-summary-progress').classList.contains('is-empty'));
  for (const [remaining, tone] of [[15, 'fresh'], [4, 'warning'], [2, 'urgent']]) {
    const item = make('progress-comparison', 2, '罐', {
      expDate: utils.shiftDaysFromToday(200), isOpened: true,
      openedDate: utils.shiftDaysFromToday(remaining - 20), openDaysLimit: 20
    });
    reset(item);
    const row = el('pantryList').querySelector('.compact-stock-card');
    const holder = batchDetail(item.id);
    const detailed = holder.querySelector('.detail-card-open-progress');
    const compactPercent = Number.parseFloat(row.querySelector('.compact-summary-progress span').style.width);
    const detailedPercent = Number.parseFloat(detailed.querySelector('.progress-bar').style.width);
    assert.equal(compactPercent, detailedPercent, '极简和详细的进度条一样长');
    assert.ok(detailed.classList.contains('detail-card-open-progress--' + tone));
    assert.ok(row.classList.contains('compact-tone--' + (tone === 'fresh' ? 'ok' : tone === 'urgent' ? 'danger' : tone)));
  }
  for (const remaining of [-1, 0, 1, 20]) {
    const item = make('paw-boundary', 1, '罐', {
      isOpened: true, openedDate: utils.shiftDaysFromToday(remaining - 20), openDaysLimit: 20
    });
    reset(item);
    const holder = batchDetail(item.id);
    assert.equal(Number.parseFloat(holder.querySelector('[data-open-progress] .progress-bar').style.width),
      Math.max(0, remaining) / 20 * 100);
  }
  for (const [remaining, tone, expectedWidth] of [[-2, 'expired', 0], [0, 'urgent', 0], [3, 'urgent', 3], [4, 'warning', 4], [12, 'warning', 12], [14, 'warning', 14], [15, 'fresh', 15]]) {
    const item = make('packaging-progress', 1, '罐', {
      prodDate: utils.shiftDaysFromToday(remaining - 100), expDate: utils.shiftDaysFromToday(remaining),
      isOpened: true, openedDate: today, openDaysLimit: 20
    });
    reset(item);
    const row = el('pantryList').querySelector('.compact-stock-card');
    const holder = batchDetail(item.id);
    assert.equal(row.querySelector('.compact-summary-status').textContent, utils.formatExpiryShort(remaining, false));
    assert.equal(Math.round(Number.parseFloat(row.querySelector('.compact-summary-progress span').style.width)), expectedWidth);
    assert.equal(Math.round(Number.parseFloat(holder.querySelector('[data-shelf-progress] .progress-bar').style.width)), expectedWidth);
    const expiryBadge = holder.querySelector('.detail-card-expiry-days');
    assert.equal(expiryBadge.textContent, utils.formatExpiryShort(remaining, false).replace(/ /g, ''));
    assert.equal(expiryBadge.getAttribute('aria-label'), utils.formatExpiryShort(remaining, false));
    assert.ok(expiryBadge.classList.contains('detail-card-status--' + tone));
    assert.ok(row.classList.contains('compact-tone--' + (tone === 'fresh' ? 'ok' : ['urgent', 'expired'].includes(tone) ? 'danger' : tone)));
  }
  reset(make('unknown-package-duration', 1, '罐', {
    prodDate: '', expDate: utils.shiftDaysFromToday(3), isOpened: true, openedDate: today, openDaysLimit: 20
  }));
  assert.equal(el('pantryList').querySelector('.compact-summary-status').textContent, '剩 3 天');
  assert.ok(el('pantryList').querySelector('.compact-summary-progress').classList.contains('is-empty'));
  for (const category of ['dry', 'can', 'freeze', 'treat']) {
    const item = make('cover-' + category, 1, '包', { category });
    reset(item);
    const compactImg = el('pantryList').querySelector('.compact-thumb img');
    const detail = batchDetail(item.id);
    assert.equal(compactImg.getAttribute('src'), w.MeowPantry.getItemCoverSrc(item));
    assert.equal(compactImg.getAttribute('src'), detail.querySelector('.detail-card-photo img').getAttribute('src'));
  }
  const uploaded = make('cover-uploaded', 1, '包', { images: ['data:image/jpeg;base64,' + 'A'.repeat(40)] });
  reset(uploaded);
  assert.equal(el('pantryList').querySelector('.compact-thumb img').getAttribute('src'), uploaded.images[0]);
  const legacySettings = { settings: domain.createDefaultSettings() };
  storage.applyLoadedSettings({ pantryDisplayMode: 'compact', pantryPageSize: 10 }, legacySettings);
  assert.equal(legacySettings.pantryPageSize, 20);
  assert.equal(legacySettings.settings.pantryPageSize, 10);
  storage.applyLoadedSettings({ pantryDisplayMode: 'card', pantryPageSize: 50, compactPantryPageSize: 10 }, legacySettings);
  assert.equal(legacySettings.pantryPageSize, 50);
  assert.equal(legacySettings.settings.compactPantryPageSize, 10);
  const feedOutcomes = [];
  for (const entryPoint of ['swipe', 'panel']) {
    const item = make('feed-' + entryPoint, 3, '罐', { unit_net_weight_g: 100 });
    reset(item);
    const row = el('pantryList').querySelector('.compact-stock-card');
    if (entryPoint === 'swipe') {
      row.querySelector('.compact-row-main').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      row.querySelector('.compact-swipe-action').click();
    } else {
      row.querySelector('.compact-row-main').click();
      el('pantryDetailBody').querySelector('[data-action="log-feed"]').click();
      assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
    }
    set('feedAmountInput', '1罐');
    if (!el('feedDeductStock').checked) el('feedDeductStock').click();
    el('feedForm').requestSubmit();
    assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
    el('confirmOkBtn').click();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
    assert.ok(el('pantryDetailBackdrop').classList.contains('hidden-view'));
    const updatedRow = el('pantryList').querySelector('.compact-stock-card');
    feedOutcomes.push({ quantity: item.quantity, used: item.eatenCount, amount: state.logs[0].amount,
      summary: updatedRow.querySelector('.compact-summary-stock').textContent });
    assert.ok(!updatedRow.classList.contains('is-open'));
  }
  assert.deepEqual(feedOutcomes[0], feedOutcomes[1]);
  assert.deepEqual(feedOutcomes[0], { quantity: 2, used: 1, amount: '1罐', summary: '在库 2罐 · 开封 0 · 已用 1' });
  const mixedRating = mixed();
  mixedRating.flavors[0].palatability = 'love';
  mixedRating.flavors[1].palatability = 'meh';
  const medicationRating = make('medication-rating', 1, '粒', { category: 'med', palatability: 'ok' });
  reset(mixedRating, medicationRating);
  for (const [id, emoji, label] of [['mix', '😍😣', '鸡：超爱吃；鱼：不爱吃'], ['medication-rating', '🥺', '需哄喂']]) {
    const row = w.document.querySelector('.compact-stock-card[data-id="' + id + '"]');
    assert.ok(!row.textContent.includes(emoji));
    const detail = batchDetail(id);
    assert.equal(detail.querySelector('.detail-card-palatability').getAttribute('aria-label'), label);
  }
  const savedSort = state.sortBy;
  const savedSize = state.pantryPageSize;
  state.sortBy = 'exp_asc';
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.pantryPageSize = 5;
  reset(
    make('group-expired', 1, '罐', { expDate: utils.shiftDaysFromToday(-1), location: '测试柜' }),
    make('group-expiring', 1, '罐', { expDate: utils.shiftDaysFromToday(2) }),
    ...Array.from({ length: 5 }, (_, i) => make('group-fresh-' + i, 1, '罐', {
      expDate: utils.shiftDaysFromToday(200 + i), ...(i === 0 ? { category: 'dry', brand: '另一品牌' } : {})
    }))
  );
  assert.equal(el('pantryList').querySelectorAll('.compact-list > :not(.compact-stock-card)').length, 0);
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.compact-stock-card'), row => row.dataset.id),
    ['group-expired', 'group-expiring', 'group-fresh-0', 'group-fresh-1', 'group-fresh-2']);
  const keyboardRow = el('pantryList').querySelector('.compact-stock-card');
  keyboardRow.querySelector('.compact-row-main').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.ok(keyboardRow.classList.contains('is-open'));
  assert.equal(keyboardRow.querySelector('.compact-swipe-action').hasAttribute('inert'), false);
  keyboardRow.querySelector('.compact-row-main').click();
  assert.ok(!keyboardRow.classList.contains('is-open'));
  assert.equal(keyboardRow.querySelector('.compact-swipe-action').hasAttribute('inert'), true);
  assert.ok(el('pantryDetailBackdrop').classList.contains('hidden-view'));
  state.pantryPage = 2;
  ui.renderPantry();
  assert.equal(el('pantryList').querySelectorAll('.compact-list > :not(.compact-stock-card)').length, 0);
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.compact-stock-card'), row => row.dataset.id),
    ['group-fresh-3', 'group-fresh-4']);
  state.pantryPage = 1;
  state.searchQuery = '测试柜';
  ui.renderPantry();
  assert.equal(el('pantryList').querySelectorAll('.compact-stock-card').length, 1);
  assert.equal(el('pantryList').querySelector('.compact-stock-card').dataset.id, 'group-expired');
  state.searchQuery = '';
  state.catFilter = 'dry';
  state.brandFilter = '另一品牌';
  ui.renderPantry();
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.compact-stock-card'), row => row.dataset.id), ['group-fresh-0']);
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.sortBy = 'brand_asc';
  ui.renderPantry();
  assert.equal(el('pantryList').querySelectorAll('.compact-group-heading').length, 0);
  state.sortBy = savedSort;
  state.pantryPageSize = savedSize;
  console.log('Compact expiry selection and summary ratings pass');

  const packagedCardItem = make('packaged-card', 1, '杯', {
    price: 3.5,
    batchCode: '拼多多',
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 2, quantity: 1 },
      { id: 'rabbit', name: '蓝莓兔', perPack: 2, quantity: 0 }
    ]
  });
  reset(packagedCardItem);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const packagedCard = card(packagedCardItem.id);
  assert.match(packagedCard.textContent, /3\.50元\/杯 · 14\.00元\/盒（4杯）/);
  assert.ok(Array.from(packagedCard.querySelectorAll('.detail-card-line')).some(
    line => line.textContent === '购入渠道 拼多多'), 'The card leaves out purchase packaging');
  assert.equal(packagedCard.querySelector('.flavor-stock'), null);
  assert.equal(packagedCard.querySelector('.detail-card-open-stock'), null);
  packagedCardItem.category = 'treat';
  ui.renderPantry();
  const treatPackagedCard = card(packagedCardItem.id);
  assert.equal(treatPackagedCard.querySelector('.flavor-stock'), null);
  assert.equal(treatPackagedCard.querySelector('.detail-card-palatability'), null);

  packagedCardItem.flavors[0].palatability = 'love';
  ui.renderPantry();
  let ratingCard = card(packagedCardItem.id);
  assert.equal(ratingCard.querySelector('.detail-card-palatability').textContent, '😍');
  assert.equal(ratingCard.querySelector('.flavor-stock'), null);
  packagedCardItem.flavors[1].palatability = 'love';
  ui.renderPantry();
  ratingCard = card(packagedCardItem.id);
  assert.equal(ratingCard.querySelector('.detail-card-palatability').textContent, '😍😍');
  assert.equal(ratingCard.querySelector('.detail-card-palatability').getAttribute('aria-label'), '草莓鸡：超爱吃；蓝莓兔：超爱吃');
  packagedCardItem.flavors[1].palatability = 'meh';
  packagedCardItem.flavors.push(
    { id: 'fish', name: '鱼肉', perPack: 1, quantity: 0, palatability: 'ok' },
    { id: 'beef', name: '牛肉', perPack: 1, quantity: 0, palatability: '' }
  );
  ui.renderPantry();
  ratingCard = card(packagedCardItem.id);
  const flavorStack = ratingCard.querySelector('.detail-card-palatability');
  assert.equal(flavorStack.textContent, '😍😣+1');
  assert.equal(flavorStack.getAttribute('aria-label'), '草莓鸡：超爱吃；蓝莓兔：不爱吃；鱼肉：正常吃；牛肉：未测');
  const flavorTip = flavorStack.nextElementSibling;
  assert.deepEqual(Array.from(flavorTip.children, node => node.textContent),
    ['草莓鸡 😍 超爱吃', '蓝莓兔 😣 不爱吃', '鱼肉 😋 正常吃', '牛肉 未测']);
  ratingCard.querySelector('[data-action="card-menu"]').click();
  assert.equal(ratingCard.querySelector('[data-action="card-menu"]').getAttribute('aria-expanded'), 'true');
  flavorStack.click();
  assert.equal(flavorTip.hidden, false);
  assert.equal(ratingCard.querySelector('[data-action="card-menu"]').getAttribute('aria-expanded'), 'false');
  ratingCard.querySelector('[data-action="card-menu"]').click();
  assert.equal(flavorTip.hidden, true);
  assert.equal(ratingCard.querySelector('[data-action="card-menu"]').getAttribute('aria-expanded'), 'true');
  w.document.body.click();
  assert.equal(ratingCard.querySelector('.flavor-stock'), null);

  const treatOpened = make('treat-flavors-open', 3, '支', {
    category: 'treat', openDaysLimit: 4, purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'a', name: '鸡', perPack: 2, quantity: 2, openedDate: utils.shiftDaysFromToday(-2), openRemainFraction: 0.5 },
      { id: 'b', name: '鱼', perPack: 1, quantity: 1, openedDate: utils.shiftDaysFromToday(-3), openRemainFraction: 0.25 }
    ]
  });
  reset(treatOpened);
  const treatGroups = card(treatOpened.id).querySelectorAll('.detail-card-open-flavor');
  assert.deepEqual(Array.from(treatGroups, group => group.querySelector('.detail-card-open-flavor-stock').textContent.trim()),
    ['鸡 开封余 1/2支', '鱼 开封余 1/4支']);
  assert.deepEqual(Array.from(treatGroups, group => group.querySelector('.detail-card-open-date').textContent),
    ['开封日期 ' + utils.shiftDaysFromToday(-2), '开封日期 ' + utils.shiftDaysFromToday(-3)]);
  assert.deepEqual(Array.from(treatGroups, group => group.querySelector('.progress-bar').style.width), ['50%', '25%']);
  treatGroups[0].querySelector('[data-open-progress]').click();
  assert.equal(treatGroups[0].querySelector('.detail-card-shelf-tip').textContent, '开封保鲜期剩余 50.0%');
  assert.equal(card(treatOpened.id).querySelector('.flavor-stock'), null);
  const sharedTreat = make('treat-shared-open', 2, '支', {
    category: 'treat', isOpened: true, openedDate: yesterday, openDaysLimit: 4,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 2, seal: 'shared' },
    flavors: [
      { id: 'a', name: '鸡', perPack: 1, quantity: 1 },
      { id: 'b', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  reset(sharedTreat);
  assert.equal(card(sharedTreat.id).querySelectorAll('.detail-card-open-progress').length, 1);
  assert.equal(card(sharedTreat.id).querySelector('.detail-card-open-flavor'), null);
  assert.match(card(sharedTreat.id).querySelector('.detail-card-open-summary').textContent, /共用包装已开封/);
  assert.equal(card(sharedTreat.id).querySelector('.flavor-stock'), null);

  const catBatchA = make('cat-a', 1, '罐', { name: '猫脸同款', eatenCount: 3, discardedCount: 1 });
  const catBatchB = make('cat-b', 1, '罐', { name: '猫脸同款' });
  const catUnknown = make('cat-unknown', 500, '克', { isOpened: true, openedDate: today });
  reset(catBatchA, catBatchB, catUnknown);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const stockFace = id => card(id).querySelector('.cat-stock-column--stock');
  assert.equal(stockFace(catBatchA.id).querySelectorAll('circle').length, 0);
  // one cat component + one in-stock mood rule: 0 sad, 1 normal, 2+ happy (weight units: happy above 0)
  const moodOf = icon => /cat-face--stock cat-face--(\w+)/.exec(icon.getAttribute('class'))[1];
  const moodFor = (quantity, unit) => {
    state.items = [make('mood', quantity, unit)];
    ui.renderPantry();
    return moodOf(stockFace('mood').querySelector('.cat-stock-icon'));
  };
  assert.deepEqual([1, 2, 12].map(count => moodFor(count, '罐')), ['normal', 'happy', 'happy']);
  assert.equal(moodFor(1, '克'), 'happy');
  state.items = [catBatchA, catBatchB, catUnknown];
  ui.renderPantry();
  assert.equal(moodOf(stockFace(catBatchA.id).querySelector('.cat-stock-icon')), 'happy');
  assert.equal(card(catBatchA.id).querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 2罐');
  assert.equal(card(catBatchB.id).querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 0罐');
  assert.ok(card(catBatchB.id).querySelector('.cat-stock-column--used').classList.contains('is-zero'));
  assert.equal(card(catUnknown.id).querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封数量未确认');
  assert.match(card(catUnknown.id).querySelector('.cat-stock-column--opened').textContent, /—/);
  state.items = [catBatchA, catUnknown];
  ui.renderPantry();
  assert.equal(stockFace(catBatchA.id).querySelectorAll('circle').length, 2);
  const lowMouth = stockFace(catBatchA.id).querySelector('.cat-stock-expression ellipse');
  assert.deepEqual(['cx', 'cy', 'rx', 'ry', 'stroke'].map(attribute => lowMouth.getAttribute(attribute)),
    ['16', '17.5', '1.2', '1.7', 'none']);
  assert.equal(moodOf(stockFace(catBatchA.id).querySelector('.cat-stock-icon')), 'normal');
  // the sad face: worried brows, dot eyes, a downturned mouth and one tear
  state.items = [make('sold-out', 0, '罐', { consumedCount: 1 })];
  state.statusFilter = 'empty';
  ui.renderPantry();
  const sadFace = el('pantryList').querySelector('.redeemed-stock .cat-stock-icon');
  state.statusFilter = 'in_stock';
  assert.ok(sadFace.classList.contains('cat-face--sad'));
  assert.equal(sadFace.querySelectorAll('.cat-stock-expression circle').length, 2);
  assert.ok(sadFace.querySelector('.cat-face-tear'));

  const archived = make('archive-balance', 0, '杯', { name: '同款测试', consumedCount: 2 });
  reset(archived,
    make('live-balance-a', 1, '杯', { name: archived.name, eatenCount: 2 }),
    make('live-balance-b', 1, '杯', { name: archived.name }),
    make('other-unit', 8, '罐', { name: archived.name }));
  state.statusFilter = 'empty';
  // 已核销 · 极简: each row opens the 核销记录 sheet, whose card is the detailed redeemed card
  const detailOf = row => {
    row.click();
    return takeSheet().firstElementChild;
  };
  for (const mode of ['compact', 'card']) {
    state.pantryDisplayMode = mode;
    ui.renderPantry();
    if (mode === 'compact') {
      const row = w.document.querySelector('.redeemed-row');
      assert.equal(row.tagName, 'BUTTON');
      assert.equal(row.querySelectorAll('button').length, 0);
      assert.match(row.textContent, /核销 2杯/);
      assert.equal(row.querySelector('.redeemed-row-stock').textContent, '在库 2杯');
      assert.equal(row.querySelectorAll('.cat-stock-icon').length, 1);
      assert.equal(moodOf(row.querySelector('.cat-stock-icon')), 'happy');
      const sheetCard = detailOf(row);
      assert.ok(sheetCard.classList.contains('redeemed-card') && sheetCard.classList.contains('is-sheet'));
      assert.equal(sheetCard.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 2杯');
      assert.deepEqual(Array.from(sheetCard.querySelectorAll('.redeemed-stock-footer button:not(.redeemed-stock-link)'), button => button.getAttribute('aria-label') || button.textContent), ['流水', '复购入库']);
    } else {
      const archive = w.document.querySelector('.archive-card');
      assert.equal(archive.querySelectorAll('.cat-stock-column').length, 0);
      // 汇总 C: three small figures; the first is the redeemed count
      assert.equal(archive.querySelector('.redeemed-stat').textContent, '2杯已核销');
      // footer: one happy cat + unopened same-product stock, secondary restock button
      const footer = archive.querySelector('.redeemed-stock-footer');
      assert.ok(footer.classList.contains('has-stock'));
      assert.equal(footer.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 2杯');
      assert.equal(footer.querySelector('.redeemed-stock-copy small'), null);
      assert.equal(footer.querySelectorAll('.cat-stock-icon').length, 1);
      assert.equal(moodOf(footer.querySelector('.cat-stock-icon')), 'happy');
      assert.equal(footer.querySelector('.cat-stock-icon').getAttribute('aria-hidden'), 'true');
      assert.deepEqual(Array.from(footer.querySelectorAll('button:not(.redeemed-stock-link)'), button => button.getAttribute('aria-label') || button.textContent), ['流水', '复购入库']);
      assert.ok(!footer.querySelector('.redeemed-restock-btn').classList.contains('is-primary'));
    }
  }
  state.items = [archived];
  for (const mode of ['compact', 'card']) {
    state.pantryDisplayMode = mode;
    ui.renderPantry();
    if (mode === 'compact') {
      const stock = w.document.querySelector('.redeemed-row-stock');
      assert.equal(stock.textContent, '暂无在库');
      assert.ok(stock.classList.contains('is-empty'));
      assert.equal(moodOf(stock.querySelector('.cat-stock-icon')), 'sad');
    } else {
      // no stock: grey sad cat (with a tear), no note line, restock becomes the primary button
      const footer = w.document.querySelector('.redeemed-stock-footer');
      assert.ok(footer.classList.contains('is-empty'));
      assert.equal(footer.querySelector('.redeemed-stock-copy').textContent, '同款暂无在库');
      assert.equal(moodOf(footer.querySelector('.cat-stock-icon')), 'sad');
      assert.ok(footer.querySelector('.redeemed-restock-btn').classList.contains('is-primary'));
    }
  }

  const catArchive = make('cat-archive', 0, '支', { name: '混合开封单位', consumedCount: 4, discardedCount: 2 });
  const catShared = make('cat-shared', 2, '支', { name: catArchive.name, isOpened: true, openedDate: today,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 2, seal: 'shared' } });
  const catIndependent = make('cat-independent', 1, '支', { name: catArchive.name, isOpened: true, openedDate: today });
  reset(catArchive, catShared, catIndependent);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  // card footer counts only unopened stock; opened pieces (a shared-seal box counts all of its pieces) go in the note
  const stockCopy = () => w.document.querySelector('.archive-card .redeemed-stock-copy');
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 3 支开封中');
  assert.ok(w.document.querySelector('.archive-card .redeemed-restock-btn').classList.contains('is-primary'));
  assert.equal(moodOf(w.document.querySelector('.archive-card .redeemed-stock .cat-stock-icon')), 'sad');
  state.items = [catArchive, catShared];
  ui.renderPantry();
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 2 支开封中');
  state.items = [catArchive, catIndependent];
  ui.renderPantry();
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 1 支开封中');
  state.items = [catArchive, catShared];
  state.statusFilter = 'all';
  ui.renderPantry();
  // the unfiltered list renders archives with the same card as 已核销
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 2 支开封中');
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  let archivedRow = w.document.querySelector('.compact-stock-card.is-archived');
  assert.match(archivedRow.querySelector('.compact-summary-stock').textContent, /同款在库 2支$/);
  assert.equal(w.document.querySelector('#pantryList .archive-card'), null, 'Archived products are rows, not cards, in the compact list');
  assert.equal(archivedRow.classList.contains('is-sold-out'), false, 'The photo keeps its colour while the same product is in stock');
  state.items = [catArchive];
  ui.renderPantry();
  const archivedSwipe = () => w.document.querySelector('.compact-stock-card.is-archived .compact-swipe-action');
  assert.ok(w.document.querySelector('.compact-stock-card.is-archived').classList.contains('is-sold-out'));
  assert.equal(archivedSwipe().textContent, '复购');
  assert.deepEqual([archivedSwipe().dataset.action, archivedSwipe().dataset.id], ['restock-new', catArchive.id]);
  // several batches of the same product: not expired, then opened, then earliest expiry
  const swipeBatch = (id, extra) => Object.assign({}, catShared, { id, isOpened: false, openedDate: '', openDaysLimit: 0 }, extra);
  const inDays = days => utils.shiftDaysFromToday(days);
  const lateBatch = swipeBatch('swipe-late', { expDate: inDays(200) });
  const soonBatch = swipeBatch('swipe-soon', { expDate: inDays(100) });
  const openBatch = swipeBatch('swipe-open', { expDate: inDays(300), isOpened: true, openedDate: today });
  const expiredBatch = swipeBatch('swipe-expired', { expDate: inDays(-5), isOpened: true, openedDate: today });
  for (const [live, expected] of [[[lateBatch, soonBatch], 'swipe-soon'], [[lateBatch, soonBatch, openBatch], 'swipe-open'], [[expiredBatch, lateBatch], 'swipe-late']]) {
    state.items = [catArchive, ...live];
    ui.renderPantry();
    assert.equal(archivedSwipe().dataset.id, expected);
  }
  state.items = [catArchive, catShared];
  ui.renderPantry();
  archivedRow = w.document.querySelector('.compact-stock-card.is-archived');
  const restock = archivedRow.querySelector('.compact-swipe-action');
  assert.equal(restock.dataset.action, 'log-feed', 'With the same product in stock the swipe logs a feeding');
  assert.equal(restock.dataset.id, catShared.id);
  assert.equal(restock.hasAttribute('inert'), true);
  const archivedMain = archivedRow.querySelector('.compact-row-main');
  archivedMain.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(restock.hasAttribute('inert'), false);
  archivedMain.click();
  assert.equal(archivedRow.classList.contains('is-open'), false, 'Tapping an open row only closes it');
  assert.ok(w.document.getElementById('pantryDetailBackdrop').classList.contains('hidden-view'));
  archivedMain.click();
  assert.equal(w.document.getElementById('pantryDetailTitle').textContent, '核销记录');
  assert.ok(w.document.querySelector('#pantryDetailBody .redeemed-card'));
  // 同款在库 › switches the open sheet to the live batch, also from the 已核销 list
  const stockLink = () => w.document.querySelector('#pantryDetailBody .redeemed-stock-link');
  assert.equal(stockLink().dataset.stockDetail, catShared.id);
  stockLink().click();
  assert.equal(w.document.getElementById('pantryDetailTitle').textContent, '批次详情');
  assert.ok(w.document.getElementById('pantryDetailTag').classList.contains('hidden-view'));
  assert.ok(w.document.querySelector('#pantryDetailBody .detail-card [data-id="' + catShared.id + '"]'));
  w.document.getElementById('closePantryDetailBtn').click();
  assert.ok(w.document.getElementById('pantryDetailBackdrop').classList.contains('hidden-view'));
  assert.equal(w.document.body.classList.contains('pantry-detail-open'), false);
  state.statusFilter = 'empty';
  ui.renderPantry();
  w.document.querySelector('.redeemed-row').click();
  stockLink().click();
  assert.equal(w.document.getElementById('pantryDetailTitle').textContent, '批次详情');
  w.document.getElementById('closePantryDetailBtn').click();
  state.items = [catArchive];
  ui.renderPantry();
  w.document.querySelector('.redeemed-row').click();
  assert.equal(stockLink(), null, 'Sold out: plain text, nothing to open');
  w.document.getElementById('closePantryDetailBtn').click();
  state.items = [catArchive, catShared];
  state.statusFilter = 'all';
  ui.renderPantry();

  // unfiltered list: stock first, then archives still in stock, then sold out, each by latest redemption, whatever the expiry of the used-up batch
  state.items = [['old', -40, 5], ['new', -2, 300], ['mid', -10, 100]].map(([id, finished, exp]) => Object.assign({}, catArchive,
    { id: 'order-' + id, name: '归档' + id, finishedDate: inDays(finished), expDate: inDays(exp) })).concat(Object.assign({}, lateBatch, { name: '在库最后' }), Object.assign({}, lateBatch, { id: 'order-old-live', name: '归档old', expDate: inDays(400) }));
  for (const mode of ['compact', 'card']) {
    for (const sortBy of ['exp_asc', 'exp_desc', 'qty_desc']) {
      state.pantryDisplayMode = mode;
      state.sortBy = sortBy;
      ui.renderPantry();
      // old was redeemed first but still has live stock, so it comes before the sold-out ones
      const names = Array.from(w.document.querySelectorAll(mode === 'compact' ? '.compact-summary-name' : '#pantryList > article'),
        node => (node.textContent.match(/在库最后|归档(?:new|mid|old)/) || [''])[0]);
      assert.deepEqual(names.slice(0, 2).sort(), ['在库最后', '归档old'].sort(), mode + ' ' + sortBy);
      assert.deepEqual(names.slice(2), ['归档old', '归档new', '归档mid'], mode + ' ' + sortBy);
      assert.equal(w.document.querySelectorAll('#pantryList .is-sold-out').length, 2, mode + ': only products without live stock are faded');
    }
  }
  state.statusFilter = 'empty';
  ui.renderPantry();
  assert.equal(w.document.querySelectorAll('#pantryList .is-sold-out').length, 0, '已核销 keeps its photos in colour');
  state.statusFilter = 'all';
  state.sortBy = 'exp_asc';
  state.pantryDisplayMode = 'compact';

  const weightArchive = make('weight-archive', 0, '克', { name: '重量库存', consumedCount: 1 });
  const weightLive = make('weight-live', 1, '克', { name: weightArchive.name });
  const lowArchive = make('low-archive', 0, '杯', { name: '低库存', consumedCount: 1 });
  const lowLive = make('low-live', 1, '杯', { name: lowArchive.name });
  reset(weightArchive, weightLive, lowArchive, lowLive);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const lowStock = Array.from(w.document.querySelectorAll('.archive-card')).find(node => node.textContent.includes('低库存'));
  const weightStock = Array.from(w.document.querySelectorAll('.archive-card')).find(node => node.textContent.includes('重量库存'));
  assert.equal(lowStock.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 1杯');
  assert.equal(weightStock.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 1g');
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactRow = name => Array.from(w.document.querySelectorAll('.redeemed-row')).find(node => node.textContent.includes(name));
  assert.equal(compactRow('低库存').querySelector('.redeemed-row-stock').textContent, '在库 1杯');
  assert.equal(compactRow('重量库存').querySelector('.redeemed-row-stock').textContent, '在库 1g');
  state.pantryDisplayMode = 'card';

  const archivePhotos = ['data:image/jpeg;base64,' + 'A'.repeat(40), 'data:image/jpeg;base64,' + 'B'.repeat(40)];
  const archivePriceA = make('archive-price-a', 0, '杯', {
    name: '价格归档', price: 12, consumedCount: 1, finishedDate: '2025-03-10',
    prodDate: '2024-01-01', expDate: '2027-01-01', images: archivePhotos
  });
  const archivePriceB = make('archive-price-b', 0, '杯', {
    name: '价格归档', price: 12, consumedCount: 1, finishedDate: '2025-03-11', images: archivePhotos
  });
  const laterArchive = make('archive-later', 0, '杯', {
    name: '次年归档', consumedCount: 1, finishedDate: '2026-03-10'
  });
  reset(archivePriceA, archivePriceB, laterArchive);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  let priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.ok(priceCard.querySelector('.redeemed-photo .item-photo-count'));
  // 汇总 C: the average price is the third figure, rounded, in the batch currency
  assert.deepEqual(Array.from(priceCard.querySelectorAll('.redeemed-stat'), node => node.textContent), ['2杯已核销', '12元平均每杯']);
  assert.doesNotMatch(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.deepEqual(Array.from(priceCard.querySelectorAll('.redeemed-shelf'), node => node.textContent),
    ['到期日期 2099-01-01', '生产日期 2024-01-01 · 到期日期 2027-01-01']);
  assert.ok(el('pantryPaginationBar').classList.contains('hidden-view'));
  archivePriceB.price = 15;
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /15\.00元\/杯/);
  archivePriceB.price = 12;
  archivePriceB.currency = 'JPY';
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12円\/杯/);
  archivePriceB.currency = 'CNY';
  archivePriceB.price = null;
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  archivePriceB.price = 12;
  archivePriceB.purchasePackaging = { count: 1, outerUnit: '盒', size: 3 };
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /36\.00元/);
  delete archivePriceB.purchasePackaging;
  archivePriceB.price = 15;
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  assert.equal(w.document.querySelector('.redeemed-row .item-photo-count'), null);
  assert.deepEqual(Array.from(w.document.querySelectorAll('.redeemed-month-head h3'), heading => heading.textContent),
    ['2026年3月', '2025年3月']);
  assert.deepEqual(Array.from(w.document.querySelectorAll('.redeemed-month-head > span'), node => node.textContent), ['1 款', '1 款']);
  assert.ok(Array.from(w.document.querySelectorAll('.redeemed-month')).every(month => month.querySelector('.redeemed-month-card .redeemed-row')));
  const compactPriceRow = compactRow('价格归档');
  assert.equal(compactPriceRow.querySelector('.redeemed-row-date').textContent, '2025-03-11');
  const compactPrice = detailOf(compactPriceRow);
  assert.ok(compactPrice.querySelector('.redeemed-photo .item-photo-count'));
  assert.match(compactPrice.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.deepEqual(Array.from(compactPrice.querySelectorAll('.redeemed-shelf'), node => node.textContent),
    ['到期日期 2099-01-01', '生产日期 2024-01-01 · 到期日期 2027-01-01']);
  state.pantryPageSize = 20;
  state.items = Array.from({ length: 6 }, (_, index) =>
    make('archive-page-' + index, 0, '杯', { name: '分页商品' + index, consumedCount: 1, finishedDate: today }));
  ui.renderPantry();
  assert.ok(!el('pantryPaginationBar').classList.contains('hidden-view'));
  state.items.pop();
  ui.renderPantry();
  assert.ok(el('pantryPaginationBar').classList.contains('hidden-view'));
  state.items = [make('active-page', 1, '杯')];
  state.statusFilter = 'in_stock';
  ui.renderPantry();
  assert.ok(!el('pantryPaginationBar').classList.contains('hidden-view'));

  const medicationArchive = make('recorded-medication', 2, '片', { category: 'med', name: '记录用药' });
  reset(medicationArchive);
  domain.recordConsumedUnits(medicationArchive, 1, '2025-11-10', '', null, 'single');
  domain.recordConsumedUnits(medicationArchive, 1, '2025-12-10', '', null, 'single');
  assert.deepEqual(json(medicationArchive.medicationUsageEvents).map(event => [event.mode, event.date, event.quantity]),
    [['single', '2025-11-10', 1], ['single', '2025-12-10', 1]]);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  let redeemedMedRow = w.document.querySelector('.redeemed-row');
  assert.equal(redeemedMedRow.querySelector('.redeemed-row-date').textContent, '2025-12-10');
  assert.equal(redeemedMedRow.querySelectorAll('.redeemed-row-meta')[1].textContent, '核销 2片');
  let compactMedication = detailOf(redeemedMedRow);
  assert.match(compactMedication.querySelector('.redeemed-batches').textContent, /2025-12-10使用 1片 · 2025-11-10使用 1片/);
  assert.doesNotMatch(compactMedication.querySelector('.redeemed-batches').textContent, /用完|用时/);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const medicationCard = w.document.querySelector('.redeemed-card');
  assert.doesNotMatch(medicationCard.querySelector('.redeemed-stats').textContent, /均每/);
  // record row 1 is the same for medicine: #n · M月D日 核销 · quantity (no 用时 when every unit was a single dose)
  // row 1: #n · 开始使用日 → 核销日 (short year when not this year), no 用时 for single doses; row 2 starts with the quantity
  assert.deepEqual(Array.from(medicationCard.querySelector('.redeemed-batch-main').children, node => node.textContent), ['#1', '2025-11-10开始使用→2025-12-10核销']);
  assert.match(medicationCard.querySelector('.redeemed-line').textContent, /^核销 2片 · /);
  assert.match(medicationCard.querySelector('.redeemed-batches').textContent, /2025-12-10使用 1片 · 2025-11-10使用 1片/);
  assert.doesNotMatch(medicationCard.querySelector('.redeemed-batches').textContent, /用完|用时/);
  const savedMed = storage.validateAndParseBackup(JSON.stringify((await backup())));
  assert.ok(savedMed.ok);
  assert.deepEqual(json(savedMed.items[0].medicationUsageEvents), json(medicationArchive.medicationUsageEvents));
  const invalidMed = (await backup());
  invalidMed.items[0].medicationUsageEvents[0].mode = 'invented';
  assert.match(storage.validateAndParseBackup(JSON.stringify(invalidMed)).error, /用药核销记录/);
  const lastEvent = medicationArchive.medicationUsageEvents[1];
  assert.ok(domain.revertConsumedFromLog({ itemId: medicationArchive.id, deductedUnit: 1, consumeHistoryId: lastEvent.id }));
  assert.equal(medicationArchive.medicationUsageEvents.length, 1);
  assert.equal(byId('empty_' + medicationArchive.id).medicationUsageEvents.length, 1);

  const splitMedicine = make('split-medication', 1, '片', { category: 'med', name: '分次用药' });
  reset(splitMedicine);
  const firstUse = domain.feedBatchPortion(splitMedicine, { used: 0.5, after: 0.5 }, '2025-11-09', '半片', 'single');
  assert.equal(splitMedicine.medicationUsageEvents[0].pending, true);
  const secondUse = domain.feedBatchPortion(splitMedicine, { used: 0.5, after: 0 }, '2025-11-10', '半片', 'single');
  assert.deepEqual(json(splitMedicine.medicationUsageEvents).map(event => [event.date, event.quantity, event.pending]),
    [['2025-11-09', 0.5, false], ['2025-11-10', 0.5, false]]);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  redeemedMedRow = w.document.querySelector('.redeemed-row');
  assert.equal(redeemedMedRow.querySelector('.redeemed-row-date').textContent, '2025-11-10');
  assert.equal(redeemedMedRow.querySelectorAll('.redeemed-row-meta')[1].textContent, '核销 1片');
  compactMedication = detailOf(redeemedMedRow);
  assert.match(compactMedication.querySelector('.redeemed-batches').textContent, /2025-11-10使用 0\.5片 · 2025-11-09使用 0\.5片/);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  assert.equal(await save(), true);
  const activeDb = await new Promise(resolve => storage.openIDB(resolve));
  await persisted(s => {
    const savedMedicine = s.items.find(item => item.id === splitMedicine.id);
    assert.ok(savedMedicine, JSON.stringify({
      expected: splitMedicine.id, ids: s.items.map(item => item.id),
      health: s.storageHealth, writable: storage.canMutate()
    }));
    assert.equal(savedMedicine.medicationUsageEvents.length, 2);
  });
  domain.updateMedicationUsageMode(splitMedicine.id, firstUse.revision, 'continuous');
  assert.ok(domain.revertConsumedFromLog({
    itemId: splitMedicine.id, deductedUnit: 1, deductedFrac: 0.5,
    consumeHistoryId: secondUse.revision, portionChange: secondUse, date: '2025-11-10'
  }));
  assert.equal(splitMedicine.medicationUsageEvents.length, 1);
  assert.equal(splitMedicine.medicationUsageEvents[0].mode, 'continuous');
  assert.equal(splitMedicine.medicationUsageEvents[0].pending, true);
  assert.ok(domain.revertConsumedFromLog({
    itemId: splitMedicine.id, deductedUnit: 0, deductedFrac: 0.5,
    portionChange: firstUse, date: '2025-11-09'
  }));
  assert.equal(splitMedicine.medicationUsageEvents.length, 0);

  const partialReversal = make('partial-med-reversal', 3, '片', { category: 'med' });
  reset(partialReversal);
  domain.recordConsumedUnits(partialReversal, 2, '2025-11-10', '', null, 'single');
  const partialReceipt = partialReversal.medicationUsageEvents[0].id;
  assert.ok(domain.revertConsumedFromLog({ itemId: partialReversal.id, deductedUnit: 1, consumeHistoryId: partialReceipt }));
  assert.equal(partialReversal.medicationUsageEvents[0].quantity, 1);
  assert.equal(byId('empty_' + partialReversal.id).medicationUsageEvents[0].quantity, 1);

  const longMedicine = make('cross-year-med', 0, '瓶', {
    category: 'med', name: '跨年药品', consumedCount: 1,
    archivedOpenedDate: '2024-12-30', finishedDate: '2025-01-03',
    medicationUsageEvents: [{ id: 'cross-year-event', mode: 'continuous', openedDate: '2024-12-30', date: '2025-01-03', quantity: 1 }]
  });
  const unknownMedicine = make('unknown-med', 0, '片', {
    category: 'med', name: '旧药品', consumedCount: 1, archivedOpenedDate: '2025-01-02', finishedDate: '2025-01-03'
  });
  reset(longMedicine, unknownMedicine);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const crossYearRow = compactRow('跨年药品');
  assert.match(crossYearRow.textContent, /用了 4天 · 核销 1瓶/);
  const crossYear = detailOf(crossYearRow);
  assert.match(crossYear.querySelector('.redeemed-batches').textContent, /2024-12-30开始使用→2025-01-03核销用时 4天/);
  assert.match(crossYear.querySelector('.redeemed-batches').textContent, /用时/);
  const unknownRow = compactRow('旧药品');
  assert.match(unknownRow.textContent, /核销 1片/);
  const unknown = detailOf(unknownRow);
  assert.match(unknown.querySelector('.redeemed-batches').textContent, today.startsWith('2025-') ? /1月2日开始使用→1月3日核销/ : /2025-01-02开始使用→2025-01-03核销/);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const oldCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('旧药品'));
  assert.match(oldCard.querySelector('.redeemed-batches').textContent, today.startsWith('2025-')
    ? /1月2日开始使用→1月3日核销/ : /2025-01-02开始使用→2025-01-03核销/);
  assert.match(oldCard.querySelector('.redeemed-stats').textContent, /均每/);
  const continuousCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('跨年药品'));
  assert.match(continuousCard.querySelector('.redeemed-batches').textContent, /2024-12-30开始使用→2025-01-03核销用时/);
  assert.match(continuousCard.querySelector('.redeemed-stats').textContent, /均每/);
  const mixedMedicine = make('mixed-mode-med', 0, '瓶', {
    category: 'med', name: '混合用药', consumedCount: 2, archivedOpenedDate: '2025-01-01', finishedDate: '2025-01-03',
    medicationUsageEvents: [
      { id: 'single-mode', mode: 'single', date: '2025-01-02', quantity: 1 },
      { id: 'continuous-mode', mode: 'continuous', openedDate: '2025-01-01', date: '2025-01-03', quantity: 1 }
    ]
  });
  reset(mixedMedicine);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const mixedCard = w.document.querySelector('.redeemed-card');
  assert.doesNotMatch(mixedCard.querySelector('.redeemed-stats').textContent, /均每/);
  assert.match(mixedCard.querySelector('.redeemed-batches').textContent, /2025-01-01开始使用→2025-01-03核销用时.*核销 2瓶（使用 1瓶 · 其他 1瓶） · 2025-01-02使用 1瓶/);

  const archivedFlavors = make('archive-flavor-ratings', 0, '杯', {
    name: '混合口味', consumedCount: 3, finishedDate: today,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 1, quantity: 0, palatability: 'love' },
      { id: 'rabbit', name: '蓝莓兔', perPack: 1, quantity: 0, palatability: 'meh' },
      { id: 'fish', name: '鱼肉', perPack: 1, quantity: 0, palatability: '' }
    ]
  });
  reset(archivedFlavors);
  for (const status of ['empty', 'all']) {
    state.statusFilter = status;
    for (const mode of ['compact', 'card']) {
      state.pantryDisplayMode = mode;
      ui.renderPantry();
      const archive = w.document.querySelector(mode === 'card' ? '.archive-card' : status === 'empty' ? '.redeemed-row' : '.compact-stock-card.is-archived');
      const rating = archive.querySelector('[data-compact-tip="palatability"]');
      if (mode === 'compact') {
        assert.equal(rating, null);
        continue;
      }
      assert.ok(archive.classList.contains('redeemed-card'), 'The unfiltered list uses the same redeemed card as 已核销');
      assert.deepEqual(Array.from(archive.querySelectorAll('.redeemed-stock-footer button:not(.redeemed-stock-link)'), button => button.getAttribute('aria-label') || button.textContent), ['流水', '复购入库']);
      assert.equal(rating.textContent, '😍😣');
      assert.equal(rating.getAttribute('aria-label'), '草莓鸡：超爱吃；蓝莓兔：不爱吃；鱼肉：未测');
      rating.click();
      assert.equal(rating.nextElementSibling.hidden, false);
      assert.deepEqual(Array.from(rating.nextElementSibling.children, node => node.textContent),
        ['草莓鸡 😍 超爱吃', '蓝莓兔 😣 不爱吃', '鱼肉 未测']);
      rating.click();
      assert.equal(rating.nextElementSibling.hidden, true);
    }
  }
  archivedFlavors.flavors[2].palatability = 'ok';
  state.statusFilter = 'empty';
  ui.renderPantry();
  assert.equal(w.document.querySelector('.archive-card [data-compact-tip="palatability"]').textContent, '😍😣+1');
  archivedFlavors.flavors.forEach(flavor => { flavor.palatability = ''; });
  ui.renderPantry();
  assert.equal(w.document.querySelector('.archive-card [data-compact-tip="palatability"]'), null);

  const keys = w.MeowPantry.STORAGE_KEYS;
  const originalSetItem = w.Storage.prototype.setItem;
  const testPhoto = content => 'data:image/jpeg;base64,' + Buffer.from(content).toString('base64');
  const quotaPhotos = Array.from({ length: 6 }, (_, index) => testPhoto('quota-test-' + index));
  reset(make('quota-test', 2, '杯', { images: quotaPhotos }));
  let restoreDbTransaction = () => {};
  w.Storage.prototype.setItem = function (key, value) {
    if (key === keys.LOCAL_STATE && JSON.parse(value).items.some(row => row.images && row.images.length)) {
      throw new w.DOMException('Simulated quota', 'QuotaExceededError');
    }
    return originalSetItem.call(this, key, value);
  };
  try {
    assert.equal(await save(), true);
    const localState = JSON.parse(w.localStorage.getItem(keys.LOCAL_STATE));
    assert.equal(localState.settings.lsSlimMode, true);
    assert.equal(localState.items[0].images, undefined);
    await persisted(async (s, reopened) => assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === 'quota-test')), quotaPhotos));

    const originalTransaction = activeDb.transaction;
    activeDb.transaction = function () {
      if (arguments[1] === 'readwrite') throw new w.DOMException('Simulated unavailable database', 'InvalidStateError');
      return originalTransaction.apply(this, arguments);
    };
    restoreDbTransaction = () => { activeDb.transaction = originalTransaction; };
    assert.equal(await save(), false, 'Photo-stripped fallback is not a complete save');
    assert.match(el('storageWriteWarning').textContent, /这次没有存上，之前存好的数据没受影响/);

    w.Storage.prototype.setItem = originalSetItem;
    assert.equal(await save(), false, 'A full local copy cannot be written while IndexedDB is unavailable');
    assert.match(el('storageWriteWarning').textContent, /这次没有存上，之前存好的数据没受影响/);
    const savedSnapshot = w.localStorage.getItem(keys.LOCAL_STATE);
    assert.equal((await restore([{ id: 'failed-overwrite', quantity: 1 }], false)).ok, false);
    assert.ok(byId('quota-test'));
    assert.equal(byId('failed-overwrite'), undefined);

    w.Storage.prototype.setItem = function () {
      throw new w.DOMException('Simulated unavailable storage', 'QuotaExceededError');
    };
    assert.equal(await save(), false, 'Both storage engines failed');
    assert.equal(w.localStorage.getItem(keys.LOCAL_STATE), savedSnapshot);
    assert.match(el('storageWriteWarning').textContent, /这次没有存上，之前存好的数据没受影响/);

    restoreDbTransaction();
    const beforeStorageRecovery = Object.entries(w.localStorage);
    const recovered = await new Promise(resolve => storage.retryFullSave((...args) => resolve(args)));
    assert.equal(recovered[0], true, 'explicit full-save retry commits the protected draft');
    assert.equal(storage.isPhotoReadOnly(), false, 'restored readability is fully rechecked before editing');
    assert.deepEqual(Object.entries(w.localStorage), beforeStorageRecovery);
    state.items[0].quantity = 3;
    assert.equal(await save(), true, JSON.stringify({
      message: 'IndexedDB works without LocalStorage',
      saveState: storage.getSaveState(),
      health: state.storageHealth,
      writable: storage.canMutate(),
      warning: el('storageWriteWarning').textContent
    }));
    await persisted(s => assert.equal(s.items.find(row => row.id === 'quota-test').quantity, 3));
  } finally {
    restoreDbTransaction();
    w.Storage.prototype.setItem = originalSetItem;
    storage.openIDB = originalOpen;
  }
  console.log('Storage failure and photo fallback pass');

  const stale = boot(Object.entries(w.localStorage));
  try {
    await stale.__appReady;
    await waitForWritable(stale.MeowPantry.Storage);
    byId('quota-test').quantity = 4;
    assert.equal(await save(), true);
    const staleApp = stale.MeowPantry;
    staleApp.state.items.find(row => row.id === 'quota-test').quantity = 9;
    const saveStale = () => new Promise(resolve => staleApp.Storage.saveToStorage(false, resolve));
    assert.equal(await saveStale(), false);
    assert.equal(await saveStale(), false);
    assert.equal(staleApp.Storage.canMutate(), false, 'a page with a stale commit baseline stays protected');
    await persisted(s => assert.equal(s.items.find(row => row.id === 'quota-test').quantity, 4));
  } finally {
    stale.close();
  }

  const orphaned = storage.validateAndParseBackup(JSON.stringify({
    items: [], logs: [{ id: 'orphan', itemId: 'removed-batch', date: today, amount: '1杯', deductedUnit: 1 }]
  }));
  assert.equal(orphaned.ok, true);
  assert.equal(orphaned.missingDeductionTargets, 1);
  assert.equal(orphaned.logs.length, 1);

  const weighted = make('weighted', 3, '杯', { unit_net_weight_g: 85, price: 7, currency: 'CNY' });
  const legacyWet = make('legacy-wet', 2, '罐', { price: 250, currency: 'JPY' });
  state.settings.dailyFeedGrams.can = null;
  reset(weighted, legacyWet);
  assert.equal(legacyWet.unit_net_weight_g, null);
  ui.switchTab('stats');
  const canForecastTile = el('categoryStatsGrid').querySelector('.forecast-tile--can');
  assert.equal(canForecastTile.querySelector('.forecast-category .forecast-quantity').textContent, '—');
  assert.match(el('viewSettings').textContent, /用来计算可用天数/);
  assert.doesNotMatch(el('viewSettings').textContent, /有效核销记录至少/);
  w.document.querySelector('#categoryStatsGrid [data-forecast-category="can"]').click();
  assert.equal(w.document.activeElement, el('dailyFeedCan'));
  set('dailyFeedCan', '85');
  ui.switchTab('stats');
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days').getAttribute('aria-label'), '约还能吃 3天');
  assert.match(el('forecastValues').textContent, /21\.00元/);
  assert.match(el('forecastValues').textContent, /500円/);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-empty'), null);
  assert.equal(el('feedingAttentionCount'), null);
  assert.equal(el('feedingAttentionTitle').textContent, '接下来先喂', '没有急事时标题直接写先喂哪批');
  // 零食罐：湿粮卡只算主食，零食卡合并展示，不进「接下来先喂」
  const wetDaysBefore = el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days').textContent;
  const wetTile = () => el('categoryStatsGrid').querySelector('.forecast-tile--can');
  assert.equal(wetTile().querySelector('.fnote-name').textContent.replace(/\s+/g, ''), '湿粮·主食');
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--dry .fnote-sub'), null);
  assert.deepEqual(Array.from(el('categoryStatsGrid').querySelectorAll('.forecast-notes--main > .forecast-tile'), tile => tile.className.match(/forecast-tile--(\w+)/)[1]), ['dry', 'can', 'freeze']);
  const snackBefore = el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent;
  const snackCanItem = make('snack-can', 3, '罐', { usage: 'snack', unit_net_weight_g: 70, brand: '零食罐牌', name: '零食罐甲' });
  state.items.push(snackCanItem);
  ui.renderAll();
  assert.equal(wetTile().querySelector('.forecast-days').textContent, wetDaysBefore, 'snack cans leave wet days unchanged');
  assert.equal(wetTile().querySelector('.forecast-snack-link'), null, 'wet card has no extra snack line');
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent, /3罐/);
  assert.notEqual(el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent, snackBefore);
  {
    // 小卡数量：≥3 项按数量从多到少排；超过 3 项先显示前三项 + 「+N」（宽度不够时由浏览器端 fitMiniQuantities 再收缩）
    const extras = [make('mini-a', 13, '支', { category: 'treat' }), make('mini-b', 1, '袋', { category: 'treat' }), make('mini-c', 1, '瓶', { category: 'treat' })];
    state.items.push(...extras);
    ui.renderAll();
    const qty = el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty');
    const quantities = JSON.parse(qty.dataset.quantities);
    assert.ok(quantities.length >= 4, 'treat card lists every unit');
    assert.equal(quantities[0], '13支', 'largest quantity first');
    assert.match(quantities[1], /3罐/);
    assert.equal(qty.querySelectorAll('.fnote-mini-part:not(.fnote-mini-more)').length, 3, 'top three units shown');
    assert.equal(qty.querySelector('.fnote-mini-more').textContent, '+' + (quantities.length - 3), 'rest merged into +N');
    assert.equal(qty.getAttribute('aria-label'), quantities.join('、'), 'full detail stays available to assistive tech');
    state.items = state.items.filter(item => !extras.includes(item));
    ui.renderAll();
  }
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed="snack-can"]'), null, 'snack cans stay out of the feed queue');
  state.catFilter = 'treat'; state.searchQuery = '罐头'; ui.renderAll(); ui.switchTab('pantry');
  assert.ok(el('pantryList').textContent.includes('零食罐甲'));
  assert.match(el('pantryList').textContent, /罐头/);
  state.searchQuery = ''; state.catFilter = 'all';
  state.items.splice(state.items.indexOf(snackCanItem), 1);
  ui.renderAll();
  ui.switchTab('stats');
  weighted.expDate = utils.shiftDaysFromToday(1);
  legacyWet.isOpened = true;
  legacyWet.openedDate = today;
  state.items.push(make('expired-alert', 2, '杯', { name: '小灶猫饭', expDate: utils.shiftDaysFromToday(-3) }));
  renderEveryTab();
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 2);
  assert.match(el('priorityFeedList').textContent, /legacy-wet3 天内吃完余 1 罐/, '没填克重的开封罐头也提醒');
  assert.match(el('priorityFeedList').textContent, /1 天后到期会剩 ≈170g/);
  assert.equal(el('feedingAttentionTitle').textContent, '需要处理');
  assert.equal(el('feedingExpiredList').textContent, '测试牌 小灶猫饭过期 3 天2杯 · 未开封');
  assert.equal(el('feedingAttentionCount').textContent, '3项');
  // 过期的和要尽快吃的分成两组；标题写清楚点开做什么。
  assert.equal(el('feedingExpiredGroup').querySelector('.attention-head').textContent, '已过期1点开丢弃');
  assert.equal(el('priorityFeedGroup').querySelector('.attention-head').textContent, '接下来先喂早到期的先喂');
  assert.ok(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-result--urgent'));
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed]').dataset.priorityFeed, 'weighted');
  assert.ok(el('expiryMonthTimelineList').querySelector('.feeding-month'));
  state.items = state.items.filter(item => item.id !== 'expired-alert');
  const timelinePeer = make('timeline-peer', 1, '罐', { expDate: weighted.expDate, name: '同月到期商品' });
  state.items.push(timelinePeer);
  renderEveryTab();
  const timeline = el('expiryMonthTimelineList');
  assert.match(el('expiryTimelineCountBadge').textContent, new RegExp('^最近 ' + weighted.expDate.slice(0, 4) + '年' + Number(weighted.expDate.slice(5, 7)) + '月'));
  const month = timeline.querySelector('.feeding-month details');
  assert.equal(month.open, false);
  assert.match(month.querySelector('summary').textContent, /2批共 2 批/);
  month.querySelector('summary').click();
  assert.equal(month.open, true);
  const [, dueMonth, dueDay] = weighted.expDate.split('-').map(Number);
  assert.deepEqual(Array.from(month.querySelectorAll('.feeding-month-products li'), row => row.textContent),
    ['测试牌 weighted', '测试牌 同月到期商品'].map(name => `${name}${dueMonth}月${dueDay}日`), '展开后每一批都有日期，包括第一批');
  state.items.pop();
  const beforeTimelineExamples = state.items;
  state.items = [
    make('timeline-medicine', 1, '支', { category: 'med', brand: '大宠爱', name: '外驱', expDate: utils.shiftDaysFromToday(20) }),
    make('timeline-future', 1, '杯', { expDate: utils.shiftDaysFromToday(547) }),
    make('timeline-past', 1, '杯', { expDate: utils.shiftDaysFromToday(-90) })
  ];
  renderEveryTab();
  assert.equal(el('medStockWatchBox'), null);
  assert.equal(timeline.querySelector('.feeding-month.forecast-result--low .feeding-timeline-med-tag').textContent, '药品');
  assert.match(timeline.querySelector('.feeding-month.forecast-result--low .priority-name').textContent, /大宠爱 外驱/);
  assert.match(timeline.querySelector('.feeding-month.forecast-result--enough .forecast-days').textContent, /547 天后/);
  assert.equal(timeline.querySelector('.feeding-month.forecast-result--urgent'), null);
  const snackTile = el('categoryStatsGrid').querySelector('.forecast-tile--treat');
  assert.ok(snackTile.classList.contains('note--mini'));
  assert.deepEqual(Array.from(el('categoryStatsGrid').querySelectorAll('.forecast-notes--mini > .forecast-tile'), tile => tile.className.match(/forecast-tile--(\w+)/)[1]),
    ['treat', 'supp', 'med', 'supplies']);
  state.items.push(make('timeline-supplement', 1, '瓶', { category: 'supp' }),
    make('weighted-snack', 3, '袋', { category: 'treat', unit_net_weight_g: 20, isOpened: true, openRemainFraction: 0.5 }),
    make('unweighed-snack', 2, '袋', { category: 'treat' }));
  renderEveryTab();
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--treat').title, /共 50g · 部分未填克重/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent, /5袋/);
  state.items = state.items.filter(item => item.id !== 'weighted-snack');
  renderEveryTab();
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--treat').title, '未填克重');
  state.items = beforeTimelineExamples;
  renderEveryTab();
  el('priorityFeedList').querySelector('[data-priority-feed="weighted"]').click();
  assert.equal(el('feedItemId').value, 'weighted');
  ui.closeFeedModal();
  el('settingsWeightAlert').querySelector('button').click();
  await settle();
  assert.equal(el('fieldId').value, 'legacy-wet');
  assert.equal(w.document.activeElement, el('fieldNetWeight'));
  ui.closeItemModal();
  ui.openRestockModal(weighted);
  assert.equal(el('fieldNetWeight').value, '85');
  assert.equal(el('fieldNetWeight').required, true);
  ui.closeItemModal();
  domain.recordConsumedUnits(weighted, 1, today);
  assert.equal(state.stockHistory[0].unitWeightGrams, 85);
  await settle();
  const firstWeightedSave = await new Promise(resolve =>
    storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome })));
  const weightedSave = !firstWeightedSave.ok && storage.isSessionProtected()
    ? await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })))
    : firstWeightedSave;
  assert.equal(weightedSave.ok, true, JSON.stringify({
    firstSave: firstWeightedSave,
    retrySave: weightedSave,
    saveState: storage.getSaveState(),
    writable: storage.canMutate(),
    health: state.storageHealth,
    warning: el('storageWriteWarning').textContent,
    authority: storage.getVerifiedAuthority() && storage.getVerifiedAuthority().status
  }));
  const predictionBackup = (await backup());
  state.settings.dailyFeedGrams.can = null;
  assert.ok((await restore(predictionBackup, false)).ok);
  assert.equal(state.settings.dailyFeedGrams.can, 85);
  ui.renderSettingsView();
  assert.equal(el('dailyFeedCan').value, '85');
  await persisted(s => {
    assert.equal(s.settings.dailyFeedGrams.can, 85);
    assert.equal(s.items.find(row => row.id === 'weighted').unit_net_weight_g, 85);
    assert.equal(s.stockHistory[0].unitWeightGrams, 85);
  });
  console.log('Feeding forecast UI and backup round trip pass');

  const flavorWarnings = make('flavor-warnings', 3, '杯', {
    name: '双莓椰椰餐盒', unit_net_weight_g: 85, openDaysLimit: 5, expDate: utils.shiftDaysFromToday(30),
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'expired', name: '过期口味', perPack: 1, quantity: 1, openedDate: utils.shiftDaysFromToday(-7) },
      { id: 'blueberry', name: '蓝莓兔', perPack: 1, quantity: 1, openedDate: utils.shiftDaysFromToday(-3) },
      { id: 'fresh', name: '草莓', perPack: 1, quantity: 1 }
    ]
  });
  state.statsScopeFilter = 'all';
  state.settings.dailyFeedGrams.can = 85;
  reset(flavorWarnings,
    make('past-food', 1, '杯', { name: '小灶猫饭', expDate: utils.shiftDaysFromToday(-3) }),
    make('near-one', 1, '杯', { unit_net_weight_g: 85, expDate: utils.shiftDaysFromToday(1) }),
    make('near-five', 1, '杯', { unit_net_weight_g: 85, expDate: utils.shiftDaysFromToday(5) }));
  const alertRows = Array.from(el('priorityFeedList').querySelectorAll('.attention-row'));
  assert.equal(el('feedingAttentionCount').textContent, (alertRows.length + el('feedingExpiredList').querySelectorAll('.attention-row').length) + '项');
  assert.equal(alertRows.length, 3);
  assert.match(el('feedingExpiredList').textContent, /小灶猫饭.*过期 3 天/);
  assert.match(el('feedingExpiredList').textContent, /双莓椰椰餐盒 · 过期口味.*开封过期 2 天/);
  assert.equal(el('feedingExpiredList').querySelectorAll('.attention-row').length, 2);
  assert.match(alertRows[1].textContent, /双莓椰椰餐盒 · 蓝莓兔2 天内吃完余 ≈85g/);
  assert.doesNotMatch(el('priorityFeedList').textContent, /小灶猫饭|过期口味/);
  assert.match(el('priorityFeedList').textContent, /双莓椰椰餐盒 · 蓝莓兔/);
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 3);
  assert.doesNotMatch(el('expiryMonthTimelineList').textContent, /小灶猫饭/);
  el('priorityFeedList').querySelector('[data-priority-flavor="blueberry"]').click();
  assert.equal(el('feedFlavorSelect').value, 'blueberry');
  ui.closeFeedModal();

  state.settings.dailyFeedGrams.dry = 50;
  state.settings.dailyFeedGrams.freeze = 0;
  const grassland = make('grassland-risk', 1, '袋', {
    category: 'dry', brand: '爱肯拿 Acana', name: '草原盛宴',
    unit_net_weight_g: 1900, expDate: utils.shiftDaysFromToday(14)
  });
  const higherRisk = make('higher-risk', 1, '袋', {
    category: 'dry', brand: '另一个品牌', name: '更高风险', unit_net_weight_g: 2300,
    expDate: utils.shiftDaysFromToday(20)
  });
  const nearExact = make('near-exact', 1, '袋', {
    category: 'dry', brand: '临期品牌', name: '刚好吃完', unit_net_weight_g: 250,
    expDate: utils.shiftDaysFromToday(5), isOpened: true, openedDate: today
  });
  reset(grassland, higherRisk, nearExact,
    make('no-rate', 1, '袋', { category: 'freeze', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(1) }),
    make('no-weight', 1, '袋', { category: 'dry', expDate: utils.shiftDaysFromToday(1) }),
    make('no-rate-supp', 1, '瓶', { category: 'supp', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(1) }),
    make('expired-dry', 1, '袋', { category: 'dry', unit_net_weight_g: 100, expDate: yesterday }));
  const warnings = Array.from(el('priorityFeedList').querySelectorAll('.attention-row'));
  assert.equal(el('feedingAttentionCount').textContent, '6项');
  // 7 天内的都列（营养品、没填克重或每日量的也算），先显示 3 项。
  const rowTexts = () => Array.from(el('priorityFeedList').querySelectorAll('.attention-row'), row => row.textContent);
  assert.ok(warnings.slice(0, 3).every(row => /1 天后到期余 (1 (袋|瓶)|100g)/.test(row.textContent)), rowTexts().join());
  assert.doesNotMatch(el('priorityFeedList').textContent, /expired-dry/);
  assert.match(el('feedingExpiredList').textContent, /expired-dry/);
  const moreUrgent = el('priorityFeedGroup').querySelector('.attention-toggle');
  assert.equal(moreUrgent.textContent, '展开全部急件（共 4项）');
  moreUrgent.click(); await settle();
  assert.match(rowTexts()[3], /临期品牌 刚好吃完5 天后到期余 ≈250g记喂食/);
  moreUrgent.click(); await settle();
  // 几批加起来吃不完：早到期的先吃，5 天吃 250 克，再 9 天吃 450 克，再 6 天吃 300 克。
  const surplus = () => el('priorityFeedList').querySelector('[data-surplus="dry"]');
  assert.equal(surplus().textContent, '猫粮加起来吃不完20 天内会剩 ≈3,450g');
  assert.equal(surplus().querySelectorAll('img').length, 2);
  surplus().click();
  assert.equal(surplus().getAttribute('aria-expanded'), 'true');
  assert.equal(surplus().textContent, '猫粮加起来吃不完会剩 ≈3,450g收起');
  assert.deepEqual(rowTexts().slice(3), ['爱肯拿 Acana 草原盛宴14 天后到期会剩 ≈1,450g记喂食', '另一个品牌 更高风险20 天后到期会剩 ≈2,000g记喂食']);
  assert.equal(w.localStorage.getItem('mp_feed_surplus_expanded'), 'dry', '下次打开还是展开的');
  el('priorityFeedList').querySelector('[data-priority-feed="grassland-risk"]').click();
  assert.equal(el('feedItemId').value, grassland.id);
  set('feedAmountInput', '50g');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs.length, 1);
  assert.equal(state.logs[0].itemId, grassland.id);

  const extraRisk = make('extra-risk', 1, '袋', {
    category: 'dry', brand: '额外品牌', name: '更多风险', unit_net_weight_g: 400,
    expDate: utils.shiftDaysFromToday(5)
  });
  reset(grassland, higherRisk, nearExact, extraRisk);
  surplus().click();
  assert.equal(surplus().getAttribute('aria-expanded'), 'false');
  el('priorityFeedList').querySelector('[data-priority-feed="near-exact"]').click();
  assert.equal(el('feedItemId').value, nearExact.id);
  ui.closeFeedModal();

  // 没有急事时，每类粮各写该先喂的一批；开封的按保鲜期排，不按包装上的日期。
  reset(make('sealed-first', 1, '袋', { category: 'dry', name: '早到期没开封', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(40) }),
    make('opened-first', 1, '袋', { category: 'dry', name: '开封的', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(400), isOpened: true, openedDate: today, openDaysLimit: 30, openRemainFraction: 0.5 }),
    make('only-freeze', 1, '袋', { category: 'freeze', name: '冻干', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(300) }));
  assert.equal(el('feedingAttentionCount'), null);
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 2);
  assert.match(rowTexts()[0], /开封的\d+ 天内吃完余 50g记喂食/);
  assert.match(rowTexts()[1], /冻干300 天后到期余 100g记喂食/);

  // 7 天以后才到期、又吃得完的，只在到期时间轴里提醒。
  reset(make('near-seven', 1, '袋', { category: 'dry', name: '七天', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(7) }),
    make('near-eight', 1, '袋', { category: 'dry', name: '八天', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(8) }));
  assert.match(el('priorityFeedList').textContent, /七天7 天后到期余 100g/);
  assert.doesNotMatch(el('priorityFeedList').textContent, /八天/);
  assert.match(el('expiryMonthTimelineList').textContent, /八天/);
  assert.equal(el('feedingExpiredGroup').classList.contains('hidden-view'), true);

  const blockedRisk = make('blocked-risk', 2, '罐', {
    unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(1),
    isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2
  });
  state.settings.dailyFeedGrams.can = 50;
  reset(blockedRisk);
  assert.match(el('priorityFeedList').textContent, /请先处理已过期开封件/);
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed]'), null);
  assert.equal(el('priorityFeedList').querySelector('button'), null);
  assert.ok(el('feedingExpiredList').querySelector('[data-discard-item="blocked-risk"]'));

  const monthItems = Array.from({ length: 6 }, (_, index) => {
    const date = new w.Date();
    date.setDate(1);
    date.setMonth(date.getMonth() + index + 1);
    return make('future-month-' + index, 1, '杯', {
      expDate: date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-01'
    });
  });
  const undatedLitter = make('no-expiry-litter', 2, '袋', {
    name: '流せる木製猫砂', category: 'supplies', expDate: '', price: 50, currency: 'CNY'
  });
  const datedLitter = make('dated-litter', 1, '袋', {
    name: '流せる木製猫砂', category: 'supplies', expDate: monthItems[0].expDate, price: 25, currency: 'CNY'
  });
  state.catFilter = 'all';
  state.pantryPageSize = 50;
  reset(...monthItems, undatedLitter, datedLitter, make('no-expiry', 1, '杯', { name: '没有填写日期的商品', expDate: '' }));
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 5);
  assert.equal(el('expiryTimelineCountBadge').textContent,
    '最近 ' + monthItems[0].expDate.slice(0, 4) + '年' + Number(monthItems[0].expDate.slice(5, 7)) + '月 · 共 6 个月');
  assert.match(timeline.querySelector('[data-toggle-timeline]').textContent, /共 6条/);
  timeline.querySelector('[data-toggle-timeline]').click();
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 6);
  assert.doesNotMatch(timeline.textContent, /未标注|没有填写日期的商品/);
  const firstMonth = timeline.querySelector('.feeding-month details');
  assert.match(firstMonth.querySelector('summary').textContent, /2批共 2 批/);
  assert.match(firstMonth.textContent, /流せる木製猫砂/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies .fnote-mini-qty').textContent, /\S/);
  assert.match(el('forecastValues').textContent, /125\.00元/);
  assert.ok(el('pantryList').querySelector('[data-id="no-expiry-litter"]'));
  timeline.querySelector('[data-toggle-timeline]').click();
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 5);
  reset(undatedLitter);
  assert.equal(el('expiryTimelineCountBadge').textContent, '共 0 个月');
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 0);
  state.pantryPageSize = 5;

  reset(make('cny-value', 1, '杯', { price: 5, currency: 'CNY' }),
    make('jpy-value', 1, '杯', { price: 500, currency: 'JPY' }));
  assert.equal(el('forecastValueLabel').textContent, '在库价值');
  assert.deepEqual(Array.from(el('forecastValues').querySelectorAll('strong'), amount => amount.textContent), ['5.00元', '500円']);
  reset(make('med-tile', 1, '支', { category: 'med' }),
    make('supply-tile', 1, '袋', { category: 'supplies' }));
  const medicationTile = el('categoryStatsGrid').querySelector('.forecast-tile--med');
  const everydayTile = el('categoryStatsGrid').querySelector('.forecast-tile--supplies');
  assert.equal(medicationTile.nextElementSibling, everydayTile);
  assert.equal(everydayTile.querySelector('.supply-summary-badge'), null);
  assert.equal(everydayTile.querySelector('.forecast-notices'), null);

  const noRemainder = make('no-remainder', 1, '杯', {
    name: '同名余量商品', unit_net_weight_g: 85, isOpened: true, openedDate: today
  });
  reset(noRemainder);
  let remainderLink = el('categoryStatsGrid').querySelector('[data-forecast-action="remainder"]');
  assert.equal(remainderLink.dataset.batchId, 'no-remainder');
  noRemainder.openRemainFraction = 0.5;
  renderEveryTab();
  assert.equal(el('categoryStatsGrid').querySelector('[data-forecast-action="remainder"]'), null);
  noRemainder.openRemainFraction = 0;
  state.items.unshift(
    make('sample-open', 1, '杯', { isSample: true, isOpened: true, openedDate: today, unit_net_weight_g: 85 }),
    make('unweighted-open', 1, '杯', { isOpened: true, openedDate: today }),
    make('expired-pack-open', 1, '杯', { isOpened: true, openedDate: today, unit_net_weight_g: 85, expDate: yesterday }),
    make('expired-open', 2, '杯', { isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2, unit_net_weight_g: 85 })
  );
  renderEveryTab();
  assert.equal(el('categoryStatsGrid').querySelector('[data-forecast-action="remainder"]').dataset.batchId, 'no-remainder');
  state.items = [noRemainder];
  state.items.unshift(...Array.from({ length: 8 }, (_, index) =>
    make('same-name-' + index, 1, '杯', { name: noRemainder.name, unit_net_weight_g: 85 })));
  state.pantryPageSize = 5;
  renderEveryTab();
  remainderLink = el('categoryStatsGrid').querySelector('[data-forecast-action="remainder"]');
  remainderLink.click();
  assert.equal(state.activeTab, 'pantry');
  assert.ok(el('pantryList').querySelector('[data-action="item-history"][data-id="no-remainder"]'));
  ui.switchTab('stats');
  // compact rows have no history button: the link must still land on the page with that batch
  state.pantryDisplayMode = 'compact';
  renderEveryTab();
  const toastsBefore = el('toastEl').textContent;
  el('categoryStatsGrid').querySelector('[data-forecast-action="remainder"]').click();
  assert.ok(el('pantryList').querySelector('[data-compact-detail="no-remainder"]'));
  assert.equal(el('toastEl').textContent, toastsBefore);
  state.pantryDisplayMode = 'card';
  ui.switchTab('stats');
  console.log('Feeding analysis warnings, timeline and remainder links pass');
  reset(make('brand-food', 2, '杯', { brand: '普通品牌' }),
    make('brand-supp', 1, '袋', { brand: '营养品牌', category: 'supp' }));
  const brandScope = key => el('brandScopeBar').querySelector('[data-brand-scope="' + key + '"]').click();
  assert.deepEqual(Array.from(el('brandScopeBar').querySelectorAll('button'), button => button.textContent.trim()),
    ['全部 2', '食品 1', '营养品 1', '药品 0', '日用品 0']);
  brandScope('all');
  assert.equal(el('brandStatsList').querySelectorAll('.brand-list-entry').length, 2);
  const brandEntry = el('brandStatsList').querySelector('.brand-list-summary');
  for (const entry of el('brandStatsList').querySelectorAll('.brand-list-summary')) {
    const avatar = entry.querySelector('svg.brand-avatar');
    assert.equal(avatar.querySelector('path').getAttribute('d'),
      'M3 15 L5 3 L14 10 H22 L31 3 L33 15 Q40 34 18 34 Q-4 34 3 15Z');
    assert.equal(avatar.children.length, 2);
    assert.equal(avatar.querySelector('text').textContent, Array.from(entry.dataset.brandToggle)[0].toUpperCase());
  }
  assert.equal(brandEntry.getAttribute('aria-expanded'), 'false');
  assert.ok(brandEntry.nextElementSibling.hasAttribute('inert'));
  brandEntry.click();
  assert.equal(brandEntry.getAttribute('aria-expanded'), 'true');
  assert.ok(!brandEntry.nextElementSibling.hasAttribute('inert'));
  brandEntry.click();
  assert.equal(brandEntry.getAttribute('aria-expanded'), 'false');
  assert.ok(el('brandShowAllBtn').classList.contains('hidden-view'));
  brandScope('supp');
  assert.equal(el('brandStatsList').querySelectorAll('.brand-list-entry').length, 1);
  assert.match(el('brandStatsList').textContent, /营养品牌/);
  brandScope('med');
  assert.equal(el('brandStatsList').textContent, '这个分类还没有品牌');
  assert.equal(el('brandScopeBar').querySelector('[data-brand-scope="med"]').getAttribute('aria-pressed'), 'true');
  reset(
    make('empty-rated', 0, '杯', { brand: '空库存品牌', name: '空库存食品', palatability: 'love' }),
    make('discard-rated', 0, '杯', { brand: '丢弃品牌', name: '丢弃食品', palatability: 'love', discardedCount: 1 }),
    make('in-stock-rated', 2, '杯', { brand: '在库品牌', name: '在库食品', palatability: 'love' })
  );
  state.statsPalGroup = 'food';
  state.statsTierTab = 'all';
  brandScope('all');
  const palRow = name => Array.from(el('palTierCardsList').querySelectorAll('.pal-record-row'))
    .find(row => row.textContent.includes(name));
  assert.match(palRow('空库存食品').textContent, /暂无库存/);
  assert.match(palRow('丢弃食品').textContent, /已核销\/断货/);
  assert.match(palRow('在库食品').textContent, /在库 2杯/);
  const brandStock = brand => el('brandStatsList').querySelector('[data-brand-toggle="' + brand + '"]')
    .nextElementSibling.querySelector('.brand-product-stock').textContent;
  assert.equal(brandStock('空库存品牌'), '暂无库存');
  assert.equal(brandStock('丢弃品牌'), '已核销');
  assert.equal(brandStock('在库品牌'), '余 2杯');
  reset(make('recent-dry', 2, '袋', { name: '猫粮甲', category: 'dry', price: 64.25, currency: 'CNY' }),
    make('recent-wet', 1, '杯', { name: '湿粮甲', price: 5754, currency: 'JPY' }));
  state.logs = ['recent-wet', 'recent-dry', 'recent-wet'].map((itemId, index) =>
    domain.sanitizeLog({ id: 'recent-' + index, date: today, itemId, category: byId(itemId).category }));
  state.logs.push(domain.sanitizeLog({ id: 'recent-care', date: today, category: 'med', name: '药品记录' }));
  state.logs.push(domain.sanitizeLog({
    id: 'recent-future', date: utils.shiftDaysFromDate(today, 1), itemId: 'recent-dry', category: 'dry'
  }), domain.sanitizeLog({
    id: 'recent-too-old', date: utils.shiftDaysFromDate(today, -30), itemId: 'recent-dry', category: 'dry'
  }));
  renderEveryTab();
  brandScope('all');
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '3');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-can .pref-pill').textContent, '2次·66.7%');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-can .pref-product').textContent, '湿粮甲');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-can .pref-brand').textContent, '测试牌');
  const careCard = kind => el('recent30CareBox').querySelector('.pref-cat-' + kind);
  const careCounts = () => ['med', 'nursing', 'supp'].map(kind => careCard(kind)?.querySelector('.pref-pill').textContent ?? '');
  const careProjects = () => Array.from(careCard('nursing').querySelectorAll('li'), row => row.textContent);
  const careProducts = kind => Array.from(careCard(kind).querySelectorAll('.pref-row'), row => Array.from(row.querySelectorAll('.pref-brand, .pref-product, .pref-count b'), node => node.textContent).join(' '));
  assert.deepEqual(careCounts(), ['1次', '', '']);
  assert.equal(el('recent30CareBox').querySelector('.care-none').textContent, '护理、营养品暂无记录');
  const recentFoodAndMed = state.logs.slice();
  state.logs.push(domain.sanitizeLog({ id: 'recent-supp', date: today, category: 'supp', brand: '营养牌', name: '营养粉' }),
    domain.sanitizeLog({ id: 'recent-nursing', date: today, category: 'med', careType: 'nursing', careProjects: ['梳毛', '剪指甲'] }),
    domain.sanitizeLog({ id: 'old-nursing', date: utils.shiftDaysFromDate(today, -30), category: 'med', careType: 'nursing', careProjects: ['洗澡'] }));
  renderEveryTab();
  assert.deepEqual(careCounts(), ['1次', '2次', '1次']);
  assert.equal(el('recent30CareBox').querySelector('.care-none'), null);
  assert.deepEqual(careProducts('supp'), ['营养牌 营养粉 1']);
  assert.deepEqual(careProjects(), ['梳毛 1次今天', '剪指甲 1次今天']);
  // 喂食、健康与护理点文字切换，默认看喂食
  const recentShown = () => ['recent30PrefBox', 'recent30CareBox'].map(id => !el(id).classList.contains('hidden-view'));
  assert.deepEqual(recentShown(), [true, false]);
  assert.equal(el('recent30Switch').querySelector('[data-recent="care"] b').textContent, '4');
  el('recent30Switch').querySelector('[data-recent="care"]').click();
  assert.deepEqual(recentShown(), [false, true]);
  renderEveryTab();
  assert.deepEqual(recentShown(), [false, true], '重新整理数据后还停在这边');
  el('recent30Switch').querySelector('[data-recent="food"]').click();
  assert.doesNotMatch(el('recent30CareBox').textContent, /洗澡/);
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '3');
  state.logs = state.logs.filter(entry => entry.id === 'recent-nursing');
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '0');
  assert.match(el('recent30PrefBox').textContent, /暂无普通食品记录/);
  assert.deepEqual(careCounts(), ['', '2次', '']);
  state.logs = recentFoodAndMed;
  renderEveryTab();
  assert.equal(el('brandStatsList').querySelector('.brand-list-spend').textContent, '128.50元');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌购入额占比（人民币）');
  const brandCurrency = currency => el('brandCurrencyBar').querySelector('[data-brand-currency="' + currency + '"]').click();
  assert.equal(el('brandCurrencyBar').querySelector('[data-brand-currency="CNY"]').getAttribute('aria-pressed'), 'true');
  brandCurrency('JPY');
  assert.equal(el('brandStatsList').querySelector('.brand-list-spend').textContent, '5,754円');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌购入额占比（日元）');
  assert.equal(el('brandCurrencyBar').querySelector('[data-brand-currency="JPY"]').getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(el('brandStatsList').textContent, /128\.50/);
  brandCurrency('CNY');
  assert.deepEqual(Array.from(el('forecastValues').querySelectorAll('strong'), amount => amount.textContent), ['128.50元', '5,754円']);
  const rankingBrands = Array.from({ length: 7 }, (_, index) =>
    make('ranking-' + index, 1, '杯', { brand: '品牌' + index, name: '食品' + index, price: (index + 1) * 10, currency: 'CNY' }));
  rankingBrands.push(make('ranking-med', 1, '片', { brand: '品牌0', category: 'med', name: '药品', price: 20, currency: 'CNY' }),
    make('ranking-jpy', 1, '杯', { brand: '日元品牌', price: 9000.6, currency: 'JPY' }));
  reset(...rankingBrands);
  state.settings.defaultCurrency = 'CNY';
  state.brandSort = 'spend';
  brandScope('all');
  let brandButtons = Array.from(el('brandStatsList').querySelectorAll('[data-brand-toggle]'));
  assert.equal(brandButtons.length, 6);
  assert.equal(brandButtons[0].dataset.brandToggle, '品牌6');
  assert.equal(brandButtons[0].querySelector('.brand-list-spend').textContent, '70.00元');
  assert.match(brandButtons[0].querySelector('.brand-spend-track').getAttribute('aria-label'), /23\.33%/);
  assert.equal(el('brandShowAllBtn').textContent, '显示全部 7个品牌');
  brandButtons[0].click();
  brandButtons[1].click();
  assert.equal(brandButtons[0].getAttribute('aria-expanded'), 'false');
  assert.equal(brandButtons[1].getAttribute('aria-expanded'), 'true');
  assert.ok(brandButtons[1].nextElementSibling.querySelector('.brand-product-stock.is-low'));
  el('brandShowAllBtn').click();
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 7);
  assert.equal(el('brandShowAllBtn').textContent, '收起');
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="日元品牌"]'), null);
  brandCurrency('JPY');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 1);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle]').dataset.brandToggle, '日元品牌');
  assert.equal(el('brandStatsList').querySelector('.brand-list-spend').textContent, '9,001円');
  assert.match(el('brandStatsList').querySelector('.brand-spend-track').getAttribute('aria-label'), /100%/);
  assert.equal(el('brandShowAllBtn').getAttribute('aria-expanded'), 'false');
  assert.ok(el('brandShowAllBtn').classList.contains('hidden-view'));
  brandCurrency('CNY');
  el('brandSortBtn').click();
  assert.equal(el('brandSortBtn').textContent.trim(), '排序：在库款数');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌购入额占比（人民币）');
  assert.match(el('brandSortBtn').getAttribute('aria-label'), /当前按在库款数排序/);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle]').dataset.brandToggle, '品牌0');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 6);
  assert.equal(el('brandShowAllBtn').getAttribute('aria-expanded'), 'false');
  brandScope('med');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 1);
  assert.equal(el('brandCurrencyNote').textContent, '各品牌本分类购入额占全部购入额的比例（人民币）');
  brandCurrency('JPY');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌本分类购入额占全部购入额的比例（日元）');
  brandCurrency('CNY');
  assert.match(el('brandStatsList').querySelector('.brand-spend-track').getAttribute('aria-label'), /6\.67%/);
  assert.ok(el('brandShowAllBtn').classList.contains('hidden-view'));
  state.settings.defaultCurrency = 'JPY';
  state.brandCurrency = '';
  state.brandSort = 'spend';
  brandScope('all');
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle]').dataset.brandToggle, '日元品牌');
  assert.match(el('brandStatsList').querySelector('.brand-spend-track').getAttribute('aria-label'), /100%/);
  state.settings.defaultCurrency = 'CNY';
  state.brandCurrency = '';
  state.brandSort = 'spend';
  reset(make('mixed-cny', 2, '袋', { category: 'dry', brand: '双币品牌', name: '同款猫粮', price: 10, currency: 'CNY' }),
    make('mixed-jpy', 3, '袋', { category: 'dry', brand: '双币品牌', name: '同款猫粮', price: 500, currency: 'JPY' }),
    make('jpy-med', 1, '片', { category: 'med', brand: '日元药品', price: 100, currency: 'JPY' }),
    make('cny-unpriced', 1, '杯', { brand: '无价格品牌', price: 0, currency: 'CNY' }),
    make('manual-only', 0, '杯', { brand: '未入库品牌', manualFeedArchive: true }));
  brandScope('all');
  assert.deepEqual(Array.from(el('brandScopeBar').querySelectorAll('button'), button => button.textContent.trim()),
    ['全部 2', '食品 2', '营养品 0', '药品 0', '日用品 0']);
  let mixedBrand = el('brandStatsList').querySelector('[data-brand-toggle="双币品牌"]');
  assert.equal(mixedBrand.querySelector('.brand-list-spend').textContent, '20.00元');
  mixedBrand.click();
  assert.match(mixedBrand.nextElementSibling.textContent, /余 2袋/);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="无价格品牌"] .brand-list-spend').textContent, '暂无金额');
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="未入库品牌"]'), null);
  brandCurrency('JPY');
  assert.deepEqual(Array.from(el('brandScopeBar').querySelectorAll('button'), button => button.textContent.trim()),
    ['全部 2', '食品 1', '营养品 0', '药品 1', '日用品 0']);
  mixedBrand = el('brandStatsList').querySelector('[data-brand-toggle="双币品牌"]');
  assert.equal(mixedBrand.querySelector('.brand-list-spend').textContent, '1,500円');
  assert.match(mixedBrand.querySelector('.brand-spend-track').getAttribute('aria-label'), /93\.75%/);
  mixedBrand.click();
  assert.match(mixedBrand.nextElementSibling.textContent, /余 3袋/);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="无价格品牌"]'), null);
  brandScope('med');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 1);
  brandCurrency('CNY');
  assert.equal(el('brandStatsList').textContent, '这个分类还没有品牌');
  brandScope('all');
  state.brandCurrency = '';
  reset(make('large-brand', 1, '杯', { brand: '大品牌', price: 1000, currency: 'CNY' }),
    make('tiny-brand', 1, '杯', { brand: '小品牌', price: 0.01, currency: 'CNY' }));
  const tinyTrack = el('brandStatsList').querySelector('[data-brand-toggle="小品牌"] .brand-spend-track');
  assert.match(tinyTrack.getAttribute('aria-label'), /小于 0\.01%/);
  assert.ok(tinyTrack.querySelector('span'));
  set('priceCurrencyUnit', 'JPY');
  assert.equal(el('priceCurrencyUnit').value, 'JPY');
  assert.equal(el('fieldPrice').step, '1');
  set('priceCurrencyUnit', 'CNY');
  assert.equal(el('priceCurrencyUnit').value, 'CNY');
  assert.equal(el('fieldPrice').step, '0.01');
  assert.equal(el('fieldPrice').placeholder, '0.00');
  set('priceCurrencyUnit', 'JPY');
  assert.equal(el('fieldPrice').placeholder, '0');
  // 新增商品表单取设置里的默认币种；复购沿用原批次币种
  state.settings.defaultCurrency = 'JPY';
  ui.openAddModal();
  assert.equal(el('priceCurrencyUnit').value, 'JPY');
  assert.equal(el('fieldPrice').placeholder, '0');
  ui.closeItemModal();
  state.settings.defaultCurrency = 'CNY';
  ui.openAddModal();
  assert.equal(el('priceCurrencyUnit').value, 'CNY');
  ui.closeItemModal();
  reset();
  state.logs = [];
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '0');
  assert.match(el('recent30PrefBox').textContent, /暂无喂食记录/);
  assert.deepEqual(careCounts(), ['', '', '']);
  assert.equal(el('recent30CareBox').querySelector('.care-none').textContent, '用药、护理、营养品暂无记录');

  const longCareName = '很长的药品名称'.repeat(12);
  state.logs = [
    ...['干粮一', '干粮二', '干粮三'].map((name, index) =>
      domain.sanitizeLog({ id: 'rank-dry-' + index, date: today, category: 'dry', name, brand: '品牌' })),
    domain.sanitizeLog({ id: 'rank-freeze', date: today, category: 'freeze', name: '冻干' }),
    ...[longCareName, '药品二', '药品三'].map((name, index) =>
      domain.sanitizeLog({ id: 'care-med-' + index, date: today, category: 'med', name, brand: index === 1 ? '药品牌' : '' })),
    domain.sanitizeLog({ id: 'care-med-repeat', date: today, category: 'med', name: '药品二', brand: '药品牌' }),
    domain.sanitizeLog({ id: 'care-med-other-brand', date: today, category: 'med', name: '药品二', brand: '另一品牌' }),
    domain.sanitizeLog({ id: 'care-projects', date: today, category: 'med', careType: 'nursing', careProjects: ['梳毛', '刷牙', '剪指甲'] }),
    domain.sanitizeLog({ id: 'care-supp', date: today, category: 'supp', name: '营养品一' }),
    domain.sanitizeLog({ id: 'care-supp-repeat', date: today, category: 'supp', name: '营养品一' })
  ];
  renderEveryTab();
  const foodBox = el('recent30PrefBox');
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '4');
  assert.equal(foodBox.querySelectorAll('.pref-bar-seg').length, 2);
  assert.equal(foodBox.querySelector('.pref-cat-dry .pref-pill').textContent, '3次·75%');
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-freeze .pref-pill').textContent, '1次·25%');
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-can'), null);
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-freeze .pref-spec'), null);
  const dryGroup = foodBox.querySelector('.pref-card.pref-cat-dry');
  assert.equal(dryGroup.querySelectorAll('.pref-row').length, 3);
  assert.ok(dryGroup.querySelector('.pref-icon .record-category-icon--dry'));
  assert.equal(dryGroup.querySelector('.pref-cat-name').textContent, '猫粮');
  assert.equal(dryGroup.querySelector('.pref-summary').textContent, '0g·吃1天');
  assert.ok(foodBox.querySelector('.pref-cat-freeze .pref-icon .record-category-icon--freeze'));
  assert.equal(dryGroup.querySelector('.pref-count b').textContent, '1');
  assert.equal(dryGroup.querySelector('.pref-count small').textContent, '次');
  assert.equal(dryGroup.querySelector('.pref-name').title, '品牌 · 干粮一');
  assert.match(dryGroup.textContent, /干粮三/);
  assert.equal(dryGroup.querySelector('details'), null);
  state.logs.push(domain.sanitizeLog({ id: 'rank-treat', date: today, category: 'treat', name: '零食' }));
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '5');
  assert.equal(foodBox.querySelector('.pref-cat-treat .pref-pill').textContent, '1次·20%');
  assert.equal(foodBox.querySelector('.pref-cat-treat .pref-cat-name').textContent, '零食');
  assert.ok(foodBox.querySelector('.pref-cat-treat .pref-icon .record-category-icon--treat'));
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-other'), null);
  assert.deepEqual(careCounts(), ['5次', '3次', '2次']);
  assert.deepEqual(careProducts('med'), ['药品牌 药品二 2', longCareName + ' 1', '药品三 1', '另一品牌 药品二 1'], '次数多的在前，同名不同品牌分开，长名字写全');
  assert.equal(careCard('med').querySelector('.pref-summary').textContent, '今天');
  assert.deepEqual(careProducts('supp'), ['营养品一 2']);
  assert.deepEqual(careProjects(), ['梳毛 1次今天', '刷牙 1次今天', '剪指甲 1次今天']);
  // 护理按项目算上次几天前；自己填的一次写了几样，按样分开
  const daysAgo = days => utils.shiftDaysFromDate(today, -days);
  state.logs = [
    domain.sanitizeLog({ id: 'care-a', date: daysAgo(9), category: 'med', careType: 'nursing', careProjects: ['刷牙', '剪毛、清洁眼角'] }),
    domain.sanitizeLog({ id: 'care-b', date: daysAgo(3), category: 'med', careType: 'nursing', careProjects: ['刷牙'] }),
    domain.sanitizeLog({ id: 'care-c', date: daysAgo(12), category: 'med', name: '滴剂' })
  ];
  renderEveryTab();
  assert.deepEqual(careProjects(), ['刷牙 2次3 天前', '剪毛 1次9 天前', '清洁眼角 1次9 天前']);
  assert.equal(careCard('med').querySelector('.pref-summary').textContent, '上次 12 天前');

  const nearDate = utils.shiftDaysFromToday(1);
  reset(make('near-wet-a', 2, '杯', { name: '同名湿粮', spec: '50g', expDate: nearDate }),
    make('near-wet-b', 1, '杯', { name: '同名湿粮', spec: '50g', expDate: nearDate }),
    make('near-wet-c', 1, '杯', { name: '同名湿粮', spec: '85g', expDate: nearDate }),
    make('near-med', 1, '支', { category: 'med', expDate: nearDate }),
    make('fresh-med', 1, '支', { category: 'med' }));
  ui.switchTab('stats');
  assert.equal(el('statsScopeBar'), null);
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 3, '没填克重的也提醒，药品不算');
  for (const id of ['near-wet-a', 'near-wet-b', 'near-wet-c']) {
    const item = byId(id);
    domain.appendFeedingLog({ date: today, itemId: id, category: item.category, brand: item.brand, name: item.name });
  }
  state.items = state.items.filter(item => item.id !== 'near-wet-b');
  renderEveryTab();
  assert.deepEqual(Array.from(el('recent30PrefBox').querySelectorAll('.pref-product'), node => node.textContent),
    ['同名湿粮', '同名湿粮']);
  assert.deepEqual(Array.from(el('recent30PrefBox').querySelectorAll('.pref-spec'), node => node.textContent),
    ['50g', '85g']);
  assert.match(el('recent30PrefBox').querySelector('.pref-product').closest('.pref-row').textContent, /2次/);

  const oldBundle = make('old-bundle', 3, '罐', {
    subtype: '罐头', prodDate: '2026-01-10', unit_net_weight_g: 85.5,
    price: 3.333, location: '蓝色铁皮柜', batchCode: '历史渠道与批号', palatability: 'ok',
    purchasePackaging: { count: 1, size: 4, outerUnit: '组' },
    flavors: [
      { id: 'chicken', name: '鸡', perPack: 2, quantity: 1, spec: '旧规格', openedDate: yesterday },
      { id: 'fish', name: '鱼', perPack: 2, quantity: 2 }
    ]
  });
  reset(oldBundle);
  state.catFilter = 'all';
  ui.openAddModal();
  await settle();
  assert.equal(el('stockFormMore').open, false);
  assert.equal(el('requiredProgressText').textContent, '必填 1/5');
  assert.equal(el('fieldNetWeight').placeholder, '1500');
  assert.deepEqual(Array.from(el('shelfPresetsBar').querySelectorAll('button'), button => button.dataset.presetMonths), ['12', '18', '21', '24']);
  const shelf21 = el('shelfPresetsBar').querySelector('[data-preset-months="21"]');
  shelf21.click();
  assert.equal(el('fieldShelfValue').value, '21');
  assert.equal(el('fieldShelfUnit').value, 'months');
  assert.equal(shelf21.getAttribute('aria-pressed'), 'true');
  assert.equal(el('stockDateEstimateText').textContent, '填保质期后自动推算');
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  assert.deepEqual(Array.from(el('shelfPresetsBar').querySelectorAll('button'), button => button.dataset.presetMonths), ['18', '24', '36']);
  el('stockDateMode').querySelector('[data-stock-date="expiry"]').click();
  set('fieldExpDate', '2029-05-12');
  el('shelfPresetsBar').querySelector('[data-preset-months="36"]').click();
  assert.equal(el('fieldProdDate').value, '2026-05-13');
  assert.equal(el('fieldExpDate').value, '2029-05-12');
  assert.match(el('stockDateEstimateText').textContent, /生产日期：2026-05-13/);
  el('stockDateMode').querySelector('[data-stock-date="production"]').click();
  assert.match(el('stockDateEstimateText').textContent, /到期日期：2029-05-12/);
  ui.openAddModal();
  await settle();
  assert.equal(el('fieldProdDate').value, '');
  assert.equal(el('fieldExpDate').value, '');
  assert.equal(el('palatabilityGroup').querySelector('.active'), null);
  el('saveItemBtn').click();
  assert.equal(w.document.activeElement, el('fieldBrand'));
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  for (const [subtype, unit] of [['餐盒', '杯'], ['罐头', '罐'], ['餐包', '包']]) {
    set('fieldSubtype', subtype);
    assert.equal(el('fieldUnit').value, unit);
  }
  assert.equal(el('fieldNetWeight').placeholder, '40 / 50');
  assert.equal(el('fieldUnit').disabled, false);
  set('fieldSubtype', '餐盒');
  assert.equal(el('fieldUnit').value, '杯');
  set('fieldSubtype', '');
  assert.equal(el('fieldUnit').value, '罐');
  assert.equal(el('fieldNetWeightLabel').textContent, '每罐净含量');
  set('fieldSubtype', '罐头');
  set('fieldBrand', oldBundle.brand);
  set('fieldName', oldBundle.name);
  assert.equal(el('fieldNetWeight').value, '85.5');
  assert.equal(el('fieldProdDate').value, '2026-01-10');
  assert.equal(el('productionDatePending').classList.contains('hidden-view'), false);
  el('fieldProdDate').click();
  assert.equal(el('productionDatePending').classList.contains('hidden-view'), true);
  el('fieldLocation').value = '蓝色铁皮柜上';
  el('fieldLocation').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('locationSuggestion').querySelector('button').click();
  assert.equal(el('fieldLocation').value, '蓝色铁皮柜');
  el('fieldPackagingEnabled').click();
  set('fieldPackCount', '2');
  set('fieldPackSize', '4');
  assert.equal(el('fieldQty').value, '8');
  assert.equal(el('fieldQty').readOnly, true);
  el('fieldPackagingEnabled').click();
  assert.equal(el('fieldQty').value, '1');
  assert.equal(el('fieldQty').readOnly, false);
  el('fieldPackagingEnabled').click();
  el('fieldMixedFlavors').click();
  assert.equal(el('flavorProgress').children.length, 1);
  el('fieldMixedFlavors').click();
  assert.equal(el('flavorRows').children.length, 0);
  el('fieldMixedFlavors').click();
  const chooseFlavor = name => el('flavorSuggestions').querySelector('[data-suggest-flavor="' + name + '"]').click();
  chooseFlavor('鸡');
  chooseFlavor('鱼');
  const flavorRows = el('flavorRows').querySelectorAll('.flavor-row');
  assert.equal(flavorRows[0].querySelector('[data-flavor-count]').value, '0');
  assert.ok(el('flavorSuggestions').querySelector('[data-suggest-flavor="鸡"]').classList.contains('hidden-view'));
  assert.equal(flavorRows[0].querySelector('[data-flavor-name-display]').textContent, '鸡');
  flavorRows[0].querySelector('[data-flavor-name-display]').click();
  assert.equal(w.document.activeElement, flavorRows[0].querySelector('[data-flavor-name]'));
  flavorRows[0].querySelector('[data-flavor-name]').blur();
  for (const row of flavorRows) row.querySelector('[data-flavor-step="1"]').click();
  assert.match(el('flavorSummary').textContent, /已分配 2\/8 罐 · 还差 6 罐/);
  assert.equal(el('saveItemBtn').textContent, '保存入库');
  el('saveItemBtn').click();
  assert.equal(state.items.length, 1);
  assert.equal(w.document.activeElement, el('flavorSummary'));
  const firstFlavorCount = flavorRows[0].querySelector('[data-flavor-count]');
  firstFlavorCount.value = '8';
  firstFlavorCount.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('flavorSummary').textContent, '已超出 1 罐');
  assert.equal(flavorRows[1].querySelector('[data-flavor-step="1"]').disabled, true);
  firstFlavorCount.value = '1';
  firstFlavorCount.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(flavorRows[1].querySelector('[data-flavor-step="1"]').disabled, false);
  assert.equal(el('flavorQuickActions').querySelector('[data-flavor-distribute="last"]'), null);
  el('flavorQuickActions').querySelector('[data-flavor-distribute="even"]').click();
  assert.equal(flavorRows[0].querySelector('[data-flavor-count]').value, '4');
  assert.equal(el('flavorSummary').dataset.allocation, 'complete');
  assert.equal(el('flavorSummary').textContent, '已分配 8/8 罐 ✓');
  set('fieldPackCount', '1');
  const distributeEven = el('flavorQuickActions').querySelector('[data-flavor-distribute="even"]');
  distributeEven.click();
  assert.equal(el('flavorSummary').textContent, '已分配 4/4 罐 ✓');
  el('addFlavorBtn').click();
  const thirdRow = el('flavorRows').lastElementChild;
  thirdRow.querySelector('[data-flavor-name]').value = '牛肉';
  thirdRow.querySelector('[data-flavor-name]').dispatchEvent(new w.Event('input', { bubbles: true }));
  distributeEven.click();
  assert.deepEqual(Array.from(el('flavorRows').querySelectorAll('[data-flavor-count]'), output => output.value), ['1', '1', '2']);
  thirdRow.querySelector('[data-remove-flavor]').click();
  set('fieldPackCount', '2');
  distributeEven.click();
  assert.equal(el('flavorSummary').textContent, '已分配 8/8 罐 ✓');
  el('fieldPrice').value = '40';
  el('fieldPrice').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(el('modalUnitPriceHint').textContent, /单罐约 ¥5\.00/);
  el('saveItemBtn').click();
  await settle();
  assert.equal(state.items[0].quantity, 8);
  assert.equal(state.items[0].price, 5);
  assert.equal(state.items[0].unit_net_weight_g, 85.5);
  ui.openEditModal(oldBundle.id);
  await settle();
  assert.equal(el('fieldQty').value, '3');
  assert.equal(el('fieldBatch').value, '历史渠道与批号');
  assert.equal(el('fieldPackOuterUnit').value, '组');
  assert.equal(el('flavorRows').querySelector('[data-flavor-spec]'), null);
  el('saveItemBtn').click();
  await settle();
  assert.equal(byId(oldBundle.id).flavors[0].spec, '旧规格');
  assert.equal(byId(oldBundle.id).price, 3.333);
  assert.equal(byId(oldBundle.id).quantity, 3);
  ui.openEditModal(oldBundle.id);
  await settle();
  const editRows = el('flavorRows').querySelectorAll('.flavor-row');
  assert.equal(editRows[0].querySelector('[data-flavor-name]').readOnly, false, '入库以后口味名还能改');
  assert.ok(editRows[0].querySelector('[data-flavor-open-panel]').classList.contains('hidden-view'));
  editRows[0].querySelector('[data-flavor-open]').click();
  assert.equal(editRows[0].querySelector('[data-flavor-open]').getAttribute('aria-expanded'), 'true');
  const openPercent = editRows[0].querySelector('[data-flavor-percent]');
  openPercent.value = '0';
  openPercent.dispatchEvent(new w.Event('input', { bubbles: true }));
  editRows[1].querySelector('[data-flavor-step="-1"]').click();
  assert.equal(byId(oldBundle.id).quantity, 3);
  assert.equal(el('saveItemBtn').textContent, '保存并记录库存调整');
  assert.equal(el('flavorReasonWrap').classList.contains('hidden-view'), false);
  el('adjustFlavorReason').value = '盘点少了';
  el('saveItemBtn').click();
  await settle();
  assert.equal(byId(oldBundle.id).quantity, 1);
  const adjustments = state.stockHistory.filter(row => row.itemId === oldBundle.id && row.action === 'adjust');
  assert.equal(adjustments.length, 2);
  assert.ok(adjustments.every(row => row.note.includes('盘点少了')));
  assert.deepEqual(Array.from(byId(oldBundle.id).flavors, row => row.perPack), [2, 2]);
  const flavorBackup = (await backup());
  assert.equal((await restore(flavorBackup, false)).ok, true);
  assert.deepEqual(Array.from(byId(oldBundle.id).flavors, row => row.quantity), [0, 1]);
  assert.equal(state.stockHistory.filter(row => row.itemId === oldBundle.id && row.action === 'adjust').length, 2);

  ui.openRestockModal(byId(oldBundle.id));
  await settle();
  assert.equal(el('palatabilityGroup').querySelector('.active'), null);
  assert.equal(el('productionDatePending').classList.contains('hidden-view'), false);
  el('fieldPackagingEnabled').click();
  assert.equal(el('fieldMixedFlavors').checked, false);
  assert.equal(el('flavorRows').children.length, 0);
  set('fieldExpDate', '2099-01-01');
  el('saveItemBtn').click();
  await settle();
  assert.equal(state.items[0].purchasePackaging, undefined);
  assert.equal(state.items[0].flavors, undefined);

  const chipsDry = make('chips-dry', 1, '袋', { category: 'dry', brand: '品牌甲' });
  const chipsNear = make('chips-near', 1, '罐', { category: 'can', brand: '品牌乙', expDate: nearDate });
  const chipsExpired = make('chips-expired', 1, '罐', { category: 'can', brand: '品牌乙', expDate: yesterday });
  const chipsArchive = make('chips-archive', 0, '袋', { category: 'treat', brand: '品牌甲', name: '归档零食', lastQuantity: 1 });
  const chipsArchiveBatch = make('chips-archive-batch', 0, '袋', { category: 'treat', brand: '品牌甲', name: '归档零食', lastQuantity: 1 });
  const chipsMedArchive = make('chips-med-archive', 0, '粒', { category: 'med', brand: '品牌乙', lastQuantity: 1 });
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.pantryHealthFilter = '';
  ui.switchTab('pantry');
  reset(chipsDry, chipsNear, chipsExpired, chipsArchive, chipsArchiveBatch, chipsMedArchive);
  const chipBar = el('categoryBar');
  const chip = key => chipBar.querySelector('[data-cat="' + key + '"]');
  const shownChips = () => Array.from(chipBar.querySelectorAll('[data-cat]:not(.hidden-view)'), node => node.dataset.cat);
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  assert.equal(chip('all').textContent.trim(), '全部 3');
  assert.equal(chip('can').textContent.trim(), '湿粮 2');
  set('brandFilterSelect', '品牌甲');
  el('searchInput').value = '不存在的名称';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  renderEveryTab();
  assert.equal(chip('all').textContent.trim(), '全部 3');
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  set('brandFilterSelect', 'all');
  el('searchInput').value = '';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  chip('dry').click();
  el('statCardExpiring').click();
  assert.equal(state.catFilter, 'all');
  assert.equal(chip('all').textContent.trim(), '全部 1');
  assert.deepEqual(shownChips(), ['all', 'can']);
  assert.ok(chipBar.classList.contains('is-collapsed'));
  assert.equal(chipBar.getAttribute('aria-hidden'), 'true');
  assert.ok(chipBar.hasAttribute('inert'));
  el('statCardExpired').click();
  assert.equal(chip('all').textContent.trim(), '全部 1');
  assert.deepEqual(shownChips(), ['all', 'can']);
  el('statCardEmpty').click();
  assert.equal(chip('all').textContent.trim(), '全部 2');
  assert.deepEqual(shownChips(), ['all', 'treat', 'med']);
  assert.ok(!chipBar.classList.contains('is-collapsed'));
  set('brandFilterSelect', '品牌甲');
  el('searchInput').value = '不存在的名称';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  renderEveryTab();
  assert.equal(chip('all').textContent.trim(), '全部 2');
  assert.deepEqual(shownChips(), ['all', 'treat', 'med']);
  set('brandFilterSelect', 'all');
  el('searchInput').value = '';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  chip('treat').click();
  el('statCardStock').click();
  assert.equal(state.catFilter, 'all');
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  chip('can').click();
  state.items = state.items.filter(entry => entry.category !== 'can');
  renderEveryTab();
  assert.equal(state.catFilter, 'can');
  assert.equal(chip('can').textContent.trim(), '湿粮 0');
  assert.equal(chip('can').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  assert.ok(!chipBar.classList.contains('is-collapsed'));
  assert.ok(!el('emptyStateBox').classList.contains('hidden-view'));
  chip('dry').click();
  assert.deepEqual(shownChips(), ['all', 'dry']);
  assert.ok(chipBar.classList.contains('is-collapsed'));
  state.items = [];
  state.catFilter = 'all';
  renderEveryTab();
  assert.equal(chip('all').textContent.trim(), '全部 0');
  assert.deepEqual(shownChips(), ['all']);
  assert.ok(!chipBar.classList.contains('is-collapsed'));
  console.log('Pantry category chip visibility and status transitions pass');

  const statsRenderer = w.MeowPantry.Stats.renderStatsView;
  let statsRenders = 0;
  w.MeowPantry.Stats.renderStatsView = function () {
    statsRenders += 1;
    return statsRenderer.apply(this, arguments);
  };
  try {
    ui.switchTab('pantry');
    ui.renderAll();
    ui.renderAll();
    assert.equal(statsRenders, 0, 'Hidden tabs must not render with the active tab');
    ui.switchTab('stats');
    assert.equal(statsRenders, 1, 'A stale tab renders once when shown');
    ui.switchTab('pantry');
    ui.switchTab('stats');
    assert.equal(statsRenders, 1, 'A fresh tab is not rendered again');
  } finally {
    w.MeowPantry.Stats.renderStatsView = statsRenderer;
    ui.switchTab('pantry');
  }
  console.log('Hidden tabs render lazily when shown pass');

  reset(make('filter-fresh', 5, '袋', { category: 'dry', brand: '测试长品牌', name: '鸡肉甲' }),
    make('filter-near', 2, '罐', { brand: '测试长品牌', name: '鸡肉乙', expDate: nearDate }),
    make('filter-expired', 1, '罐', { brand: '另一个品牌', name: '鸡肉丙', expDate: yesterday }),
    make('filter-archive', 0, '罐', { brand: '测试长品牌', name: '鸡肉丁', lastQuantity: 3 }));
  state.catFilter = 'all';
  state.pantryHealthFilter = '';
  state.settings.pantryStatusHintSeen = false;
  renderEveryTab();
  assert.equal(el('pantryStatusHint').classList.contains('hidden-view'), false);
  assert.equal(el('statCardStock').getAttribute('aria-pressed'), 'true');
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 0);
  assert.equal(el('brandFilterSelect').options[0].textContent, '全部品牌');
  el('statCardStock').click();
  assert.equal(state.statusFilter, 'all');
  assert.equal(w.document.querySelectorAll('.status-card.selected').length, 0);
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 1);
  assert.equal(el('pantryStatusHint').classList.contains('hidden-view'), true);
  assert.equal(el('categoryBar').querySelector('[data-cat="can"]').textContent.trim(), '湿粮 3');
  el('statCardExpiring').click();
  assert.equal(el('categoryBar').querySelector('[data-cat="can"]').textContent.trim(), '湿粮 1');
  assert.equal(el('categoryBar').querySelector('[data-cat="dry"]').textContent.trim(), '猫粮 0');
  el('statCardExpired').click();
  assert.match(el('pantryList').textContent, /鸡肉丙/);
  assert.doesNotMatch(el('pantryList').textContent, /鸡肉甲|鸡肉乙/);
  el('statCardEmpty').click();
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 1);
  el('statCardEmpty').click();
  el('categoryBar').querySelector('[data-cat="can"]').click();
  set('brandFilterSelect', '测试长品牌');
  set('sortSelect', 'qty_desc');
  assert.match(el('pantryList').firstElementChild.textContent, /鸡肉乙/);
  el('searchInput').value = '鸡肉乙';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(el('pantryList').textContent, /鸡肉乙/);
  assert.doesNotMatch(el('pantryList').textContent, /鸡肉甲|鸡肉丙|鸡肉丁/);
  el('openStockHistoryBtn').click();
  assert.equal(el('historyModalBackdrop').classList.contains('hidden-view'), false);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(w.document.activeElement.id, 'closeHistoryModalBtn', 'Opening the history does not select the search box');
  ui.closeStockHistoryModal();
  el('pantryDisplayToggle').querySelector('[data-display-mode="compact"]').click();
  assert.equal(el('pantryDisplayToggle').querySelector('[data-display-mode="compact"]').getAttribute('aria-pressed'), 'true');
  set('pageSizeSelect', '10');
  el('pantryDisplayToggle').querySelector('[data-display-mode="card"]').click();
  set('pageSizeSelect', '50');
  el('pantryDisplayToggle').querySelector('[data-display-mode="compact"]').click();
  assert.equal(state.pantryPageSize, 10);
  // Display preferences are merged and saved shortly after the last switch.
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(state.settings.pantryPageSize, 50);
  assert.equal(state.settings.compactPantryPageSize, 10);
  state.settings.pantryHistoryHintSeen = true;
  assert.ok(await save());
  const localSettings = json(state.settings);
  assert.equal(localSettings.pantryHistoryHintSeen, true);
  assert.equal(localSettings.pantryStatusHintSeen, true);
  const reopenedPantry = boot();
  await reopenedPantry.__appReady;
  assert.equal(reopenedPantry.MeowPantry.state.statusFilter, 'in_stock');
  assert.equal(reopenedPantry.MeowPantry.state.pantryDisplayMode, 'compact');
  assert.equal(reopenedPantry.MeowPantry.state.pantryPageSize, 10);
  assert.equal(reopenedPantry.MeowPantry.state.settings.pantryPageSize, 50);
  assert.equal(reopenedPantry.document.getElementById('pantryHistoryHint').classList.contains('is-visible'), false);
  reopenedPantry.MeowPantry.UI.switchTab('pantry');
  assert.equal(reopenedPantry.document.getElementById('pantryStatusHint').classList.contains('hidden-view'), true);
  reopenedPantry.close();
  console.log('Pantry header filters, archived results and persisted hints pass');

  const currentBatch = make('edit-opening', 2, '袋', {
    category: 'dry', spec: '1.8kg', prodDate: utils.shiftDaysFromToday(-6), isOpened: true,
    openedDate: yesterday, openDaysLimit: 3, palatability: 'love', location: '柜子'
  });
  reset(currentBatch, make('saved-location', 1, '袋', { location: '蓝色铁皮柜' }));
  ui.openEditModal(currentBatch.id);
  await settle();
  assert.equal(el('modalTitle').textContent, '编辑商品');
  assert.equal(el('fieldSpecLabel').textContent, '包装补充');
  assert.equal(el('fieldNetWeightLabel').textContent, '每袋净含量');
  assert.equal(el('fieldNetWeight').required, true);
  assert.equal(el('fieldNetWeight').value, '1800');
  el('fieldNetWeight').value = '';
  el('saveItemBtn').click();
  assert.equal(w.document.activeElement, el('fieldNetWeight'));
  el('fieldNetWeight').value = '1700';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('fieldSpec').value = '2kg';
  el('fieldSpec').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldNetWeight').value, '1700');
  assert.equal(el('fieldIsOpened').getAttribute('role'), 'switch');
  assert.equal(el('fieldIsOpened').getAttribute('aria-checked'), 'true');
  assert.equal(el('openedCheckboxTitle').textContent, '已开封 1袋');
  assert.equal(el('openingDaysLeft').textContent, utils.formatExpiryShort(domain.evaluateItem(currentBatch).openRemaining, true));
  assert.equal(el('fieldFreshUntil').value, utils.openShelfEndDate(yesterday, 3));
  assert.ok(el('openingDaysLeft').classList.contains('is-urgent'));
  assert.equal(el('palatabilityGroup').querySelector('.active').dataset.pal, 'love');
  assert.equal(el('quickLocationChips').querySelector('[data-pick-location="柜子"]').getAttribute('aria-pressed'), 'true');
  set('fieldOpenedDate', utils.shiftDaysFromToday(1));
  assert.match(el('openedDateError').textContent, /晚于今天/);
  el('saveItemBtn').click();
  assert.equal(w.document.activeElement, el('fieldOpenedDate'));
  set('fieldOpenedDate', utils.shiftDaysFromToday(-7));
  assert.equal(el('openedDateError').textContent, '');
  assert.match(el('openedDateWarning').textContent, /早于生产日期，请确认/);
  set('fieldOpenedDate', yesterday);
  el('fieldOpenLimit').value = '';
  el('fieldOpenLimit').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldFreshUntil').value, '—');
  assert.equal(el('openingDaysLeft').textContent, '');
  el('fieldIsOpened').click();
  assert.equal(el('fieldIsOpened').getAttribute('aria-checked'), 'false');
  assert.ok(el('openedExtraFields').classList.contains('hidden-view'));
  set('fieldLocation', '蓝色铁皮柜上');
  el('saveItemBtn').click();
  assert.match(el('confirmFacts').textContent, /你填的.*已有的蓝色铁皮柜/);
  assert.equal(byId(currentBatch.id).location, '柜子');
  el('confirmCancelBtn').click();
  await settle();
  assert.equal(byId(currentBatch.id).location, '蓝色铁皮柜上');
  assert.equal(w.MeowPantry.Forecast.unitGrams(byId(currentBatch.id)), 1700);
  assert.equal(byId(currentBatch.id).openedDate, '');
  assert.equal(byId(currentBatch.id).archivedOpenedDate, '');
  assert.equal(byId(currentBatch.id).openDaysLimit, null);
  ui.openEditModal(currentBatch.id);
  await settle();
  assert.equal(el('fieldOpenLimit').value, '');
  set('fieldLocation', '蓝色铁皮柜里');
  el('saveItemBtn').click();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId(currentBatch.id).location, '蓝色铁皮柜');
  ui.openEditModal(currentBatch.id);
  await settle();
  el('cloneBatchFromEditBtn').click();
  await settle();
  assert.equal(el('fieldId').value, '');
  assert.equal(el('fieldIsRestockMode').value, '1');
  assert.ok(el('batchOpeningCard').classList.contains('hidden-view'));
  assert.ok(el('cloneBatchFromEditWrap').classList.contains('hidden-view'));
  assert.ok(byId(currentBatch.id));
  ui.closeItemModal();
  console.log('Edit batch opening state, freshness and location decisions pass');

  const dryPackage = make('dry-status', 2, '袋', {
    category: 'dry', spec: '2kg', isOpened: true, openedDate: yesterday,
    expDate: utils.shiftDaysFromToday(40), openDaysLimit: 3
  });
  const freezePackage = make('freeze-status', 1, '袋', {
    category: 'freeze', spec: '100g', isOpened: true, openedDate: yesterday
  });
  reset(dryPackage, freezePackage, make('sealed-freeze', 1, '袋', { category: 'freeze', spec: '100g' }));
  state.settings.warnDays = 30;
  state.settings.dailyFeedGrams.freeze = 10;
  state.catFilter = 'all';
  state.pantryHealthFilter = '';
  state.statsScopeFilter = 'all';
  renderEveryTab();
  const statusRow = key => el('categoryStatsGrid').querySelector('.forecast-tile--' + key + ' .forecast-package-status');
  assert.equal(statusRow('dry').textContent, '临期 1 · 开封 1');
  assert.equal(statusRow('freeze').textContent, '开封 1');
  assert.equal(statusRow('can'), null);
  assert.equal(statusRow('treat'), null);
  const estimate = el('categoryStatsGrid').querySelector('.forecast-tile--freeze .forecast-estimate-text');
  assert.equal(estimate.textContent, '每天10g·整件估算');
  const estimateInfo = estimate.querySelector('.forecast-estimate-info');
  assert.match(estimateInfo.getAttribute('aria-label'), /开封余量未填写/);
  estimateInfo.click();
  assert.match(el('toastEl').textContent, /开封余量未填写，预测按整件估算/);
  statusRow('dry').querySelector('[data-package-status="expiring"]').click();
  assert.equal(state.activeTab, 'pantry');
  assert.equal(state.catFilter, 'dry');
  assert.equal(state.statusFilter, 'expiring');
  assert.match(el('pantryList').textContent, /dry-status/);
  statusRow('freeze').querySelector('[data-package-status="opened"]').click();
  assert.equal(state.catFilter, 'freeze');
  assert.equal(state.pantryHealthFilter, 'opened');
  assert.match(el('pantryList').textContent, /freeze-status/);
  assert.doesNotMatch(el('pantryList').textContent, /sealed-freeze/);
  freezePackage.isOpened = false;
  freezePackage.openedDate = '';
  renderEveryTab();
  assert.equal(statusRow('freeze'), null);
  console.log('Analysis package status counts and drill-down pass');

  const dailyWet = make('daily-wet', 2, '罐', { name: '鸡肉湿粮', unit_net_weight_g: 85 });
  reset(dailyWet);
  state.settings.dailyFeedGrams = { dry: 30, freeze: null, can: 20 };
  const log = (id, properties) => domain.sanitizeLog({ id, date: today, ...properties });
  const nextReminderYear = Number(today.slice(0, 4)) + 1;
  state.logs = [
    log('daily-med', { category: 'med', brand: '大宠爱', name: '外驱', amount: '1 支', medicationOutcome: 'smooth', nextDueDate: nextReminderYear + '-05-19' }),
    log('daily-food-late', { category: 'dry', name: '午后猫粮', amount: '22g', mealSlot: 'lunch', time: '14:00' }),
    log('daily-food-early', { category: 'dry', name: '上午猫粮', amount: '19g', mealSlot: 'lunch', time: '09:00' }),
    log('daily-fraction', { itemId: dailyWet.id, category: 'can', mealSlot: '🍪 加餐/零食', amount: '1/4罐' }),
    log('daily-treat', { category: 'treat', name: '零食', mealSlot: '🌙 晚饭', amount: '100g' }),
    log('daily-care-yesterday', { date: yesterday, category: 'supp', name: '营养品', amount: '1支' }),
    log('daily-old', { date: '2025-01-02', category: 'dry', amount: '15克' }),
    ...Array.from({ length: 23 }, (_, index) => log('daily-history-' + index, {
      date: utils.shiftDaysFromDate(today, -index - 2), category: 'dry', amount: '10克'
    }))
  ];
  state.selectedLogDate = utils.getLocalTodayStr();
  state.dailyDateSelected = false;
  ui.switchTab('daily');
  renderEveryTab();
  assert.equal(el('dailyWeekDays').children.length, 7);
  assert.equal(el('dailyWeekDays').lastElementChild.dataset.dailyDate, today);
  assert.equal(el('dailyWeekDays').lastElementChild.getAttribute('aria-current'), 'date');
  assert.ok(el('dailyWeekDays').lastElementChild.querySelector('.has-record'));
  assert.ok(el('dailyNextWeek').disabled);
  assert.match(el('dailyDateLabel').textContent, /月.*日 周.$/);
  assert.ok(el('dailyDateLabel').closest('.hang-tag'), 'the date sits in the hanging title tag');
  assert.ok(el('openQuickFeedBtn').closest('.hang-tag'));
  assert.equal(el('openQuickFeedBtn').getAttribute('aria-label'), '记录');
  assert.equal(el('dailyMedReminders').previousElementSibling, el('unbackedBanner'));
  assert.ok(el('unbackedBanner').previousElementSibling.classList.contains('daily-calendar-card'));
  assert.equal(el('dailyMedReminders').nextElementSibling.id, 'dailyMealPlan', '餐单在提醒和快捷投喂之间');
  assert.equal(el('dailyMealPlan').nextElementSibling.id, 'dailyQuickFeedBox');
  const selectedDay = el('dailyWeekDays').querySelector('[aria-current="date"]');
  assert.equal(selectedDay.querySelector('.daily-date-background').getAttribute('viewBox'), '0 0 48 88');
  assert.equal(selectedDay.querySelector('.daily-date-background path:nth-child(2)').getAttribute('d'),
    'M7 25L6 7Q6 3 10 6L18 15Q22 13 26 15L34 6Q38 3 38 8L37 25Q43 35 35 44Q43 57 43 68Q44 82 30 82H14Q0 82 1 68Q1 57 9 44Q1 35 7 25Z');
  const unrecordedDate = utils.shiftDaysFromToday(-1);
  state.logs = state.logs.filter(log => log.date !== unrecordedDate);
  ui.renderDailyView();
  assert.equal(el('dailyWeekDays').querySelector('[data-daily-date="' + unrecordedDate + '"] .has-record'), null);
  el('dailyWeekDays').querySelector('[data-daily-date="' + unrecordedDate + '"]').click();
  assert.ok(el('dailyWeekDays').querySelector('[data-daily-date="' + today + '"] .daily-date-background rect'));
  assert.ok(el('dailyWeekDays').querySelector('[aria-current="date"] .daily-date-background path'));
  state.logs.push(log('daily-care-yesterday', { date: yesterday, category: 'supp', name: '营养品', amount: '1支' }));
  el('dailyWeekDays').querySelector('[data-daily-date="' + today + '"]').click();
  assert.equal(el('recentSevenDaysList'), null);
  assert.equal(el('dailyModeSwitch'), null);
  assert.deepEqual(Array.from(el('dailyTotals').querySelectorAll('[data-consumed-grams]'), node => node.textContent), ['41', '21', '0', '100']);
  assert.equal(el('dailyTotals').querySelector('.daily-total-values').textContent, '41g/30g');
  assert.equal(el('dailyTotals').querySelector('.daily-total-over').textContent, '超11g');
  assert.equal(el('dailyTotals').querySelector('.daily-total-track .is-over').style.width, '100%');
  state.selectedLogDate = '2025-01-02';
  state.dailyDateSelected = true;
  ui.renderDailyView();
  assert.equal(el('dailyTotals').querySelector('.daily-heading .daily-total-datetag').textContent, '2025-01-02 · 已结束',
    'a historical total shows its date tag');
  assert.equal(el('dailyTotals').querySelector('.daily-card-title').textContent, '当日合计');
  assert.deepEqual(Array.from(el('dailyTotals').querySelectorAll('.daily-total-track > span'), node => node.style.width), ['50%', '0%'],
    '过去的日子也有小猫爪，只给有目标的猫粮、湿粮');
  assert.equal(el('dailyTotals').querySelector('[data-category="freeze"] .daily-total-none').textContent, '没有目标');
  assert.match(el('dailyTotals').textContent, /15g/, 'historical totals remain visible');
  state.selectedLogDate = today;
  state.dailyDateSelected = false;
  ui.renderDailyView();
  assert.ok(el('openAddModalBtn').closest('.hidden-view'));
  assert.equal(el('dailyWeekTitle').getAttribute('aria-label'), '查看全部历史记录');
  assert.ok(el('dailyWeekTitle').querySelector('svg'));
  assert.match(el('dailyFeedTimeline').textContent, /1\/4罐约21g/);
  assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-card-title'), node => node.textContent),
    ['上午猫粮', '午后猫粮', '零食', '鸡肉湿粮', '外驱']);
  const detailRows = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record'));
  assert.ok(detailRows.every(row => row.querySelector('.daily-record-timeline').getAttribute('aria-hidden') === 'true'));
  assert.ok(detailRows.every(row => row.querySelector('.daily-record-timeline use').getAttribute('href') === '#feed-paw-solid'));
  assert.ok(detailRows.every(row => !row.querySelector('.daily-record-amount svg')));
  assert.ok(detailRows.every(row => row.querySelector('.daily-record-copy .daily-record-name') && (row.querySelector('.daily-record-copy').firstElementChild.classList.contains('daily-record-name') || row.querySelector('.daily-record-copy').firstElementChild.classList.contains('daily-record-title-line'))));
  assert.equal(detailRows[0].querySelector('.daily-record-amount strong').textContent, '19g');
  assert.equal(detailRows[0].querySelector('.daily-record-unit').textContent, 'g');
  assert.equal(detailRows[3].querySelector('.daily-record-amount strong').textContent, '1/4罐约21g');
  assert.equal(detailRows[3].querySelector('.daily-record-unit').textContent, '罐');
  assert.equal(el('copyPrevDayLogsBtn'), null);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-group'), null);
  assert.match(el('dailyFeedTimeline').querySelector('.daily-record-next').textContent, /^ · 下次 \d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(detailRows.map(row => row.querySelector('.daily-record-slot').textContent + (row.querySelector('.daily-record-brand')?.textContent ?? '')),
    ['中午', '中午', '晚上', '零食 · 测试牌', '用药 · 大宠爱']);
  assert.deepEqual(detailRows.map(row => row.dataset.slot), ['lunch', 'lunch', 'dinner', 'snack', 'medication'], '猫爪颜色跟着餐次');
  const medicationRow = el('dailyFeedTimeline').querySelector('.daily-record--medication');
  assert.equal(medicationRow.querySelector('.daily-medication-outcome').getAttribute('aria-label'), '顺利');
  assert.equal(medicationRow.querySelector('.daily-medication-outcome').textContent, '😊');
  el('dailyPrevWeek').click();
  assert.ok(!el('dailyPastWeek').classList.contains('hidden-view'));
  assert.ok(!el('dailyNextWeek').disabled);
  el('goTodayBtn').click();
  assert.equal(state.selectedLogDate, today);
  el('dailyWeekTitle').click();
  assert.ok(!el('dailyHistory').classList.contains('hidden-view'));
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 12);
  el('dailyHistoryMore').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 24);
  el('dailyHistoryMore').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 26);
  assert.ok(el('dailyHistoryMore').classList.contains('hidden-view'));
  Object.defineProperty(w, 'scrollY', { value: 240, configurable: true });
  const scrolled = [];
  w.scrollTo = (...args) => scrolled.push(args);
  el('dailyHistoryList').querySelector('[data-daily-history-date="2025-01-02"]').click();
  assert.equal(state.selectedLogDate, '2025-01-02');
  assert.match(el('dailyWeekTitle').textContent, /2024\/12\/27–2025\/1\/2/);
  el('jumpToAllDatesBtn').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 26);
  assert.deepEqual(scrolled.at(-1), [0, 240]);
  el('dailyHistoryFilters').querySelector('[data-daily-history-filter="medication"]').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 1);
  assert.equal(el('dailyHistoryList').querySelector('.daily-history-med-name').textContent, '外驱');
  assert.equal(el('dailyHistoryCount').textContent, '用药 · 共 1 次');
  el('dailyHistoryFilters').querySelector('[data-daily-history-filter="nursing"]').click();
  assert.equal(el('dailyHistoryList').textContent, '这段时间没有护理记录');
  el('dailyHistoryFilters').querySelector('[data-daily-history-filter="all"]').click();
  el('dailyHistoryList').querySelector('[data-daily-history-date="' + yesterday + '"]').click();
  assert.match(el('dailyFeedTimeline').textContent, /营养品/);
  el('openQuickFeedBtn').click();
  assert.equal(el('feedModalTitle').textContent, '记录喂食');
  assert.equal(el('feedDateInput').value, yesterday);
  ui.closeFeedModal();
  state.settings.dailyFeedGrams = { dry: null, freeze: null, can: null };
  state.selectedLogDate = today;
  ui.renderDailyView();
  assert.match(el('dailyTotals').textContent, /设置每日喂食量，查看每日对比/);
  assert.equal(el('dailyTotals').querySelector('[data-consumed-grams]').textContent, '41',
    'totals remain available without a configured target');
  console.log('Daily week, portions, care and history navigation pass');

  reset(dailyWet);
  state.selectedLogDate = today;
  state.logs = [
    log('daily-night', { category: 'can', name: '夜宵湿粮', amount: '20g', mealSlot: 'late_night' }),
    log('daily-snack', { category: 'treat', name: '加餐零食', amount: '1支', mealSlot: 'snack' })
  ];
  ui.renderDailyView();
  assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-meta'), node => node.textContent),
    ['夜宵', '零食']);
  assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-card-title'), node => node.textContent),
    ['夜宵湿粮', '加餐零食']);
  assert.match(el('dailyTotalCountBadge').textContent, /喂食 2次/);
  assert.equal(storage.validateAndParseBackup(JSON.stringify((await backup()))).logs[0].mealSlot, 'late_night');

  reset(dailyWet);
  state.selectedLogDate = today;
  const recordedId = (hour, minute, suffix) => 'log_' +
    new Date(2025, 0, 3, hour, minute).getTime() + '_' + suffix;
  state.logs = [
    log(recordedId(18, 30, 2), { name: '记录晚饭', mealSlot: 'dinner', amount: '2份' }),
    log('legacy-lunch', { name: '旧午饭', mealSlot: 'lunch', amount: '1份' }),
    log(recordedId(9, 15, 2), { name: '同刻二', mealSlot: 'breakfast', amount: '1份' }),
    log(recordedId(7, 5, 1), { name: '早间加餐', mealSlot: 'snack', amount: '1份' }),
    log(recordedId(9, 15, 1), { name: '同刻一', mealSlot: 'breakfast', amount: '1份' }),
    log('legacy-breakfast', { name: '旧早饭', mealSlot: 'breakfast', amount: '1份' })
  ];
  const detailNames = window => Array.from(window.document.querySelectorAll('#dailyFeedTimeline .daily-card-title'),
    node => node.textContent);
  const expectedDetails = ['早间加餐', '同刻一', '同刻二', '记录晚饭', '旧早饭', '旧午饭'];
  const beforeRender = JSON.stringify(state.logs);
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), expectedDetails, 'known record times are chronological and untimed legacy entries follow');
  assert.equal(JSON.stringify(state.logs), beforeRender, 'display sorting does not modify logs');
  const recordTimeLabels = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-time'), node => node.textContent);
  assert.deepEqual(recordTimeLabels, ['记录 07:05', '记录 09:15', '记录 09:15', '记录 18:30']);
  state.logs.reverse();
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), expectedDetails, 'equal-time order does not depend on array order');
  assert.ok(await save());
  const recordBackup = (await backup());
  const reopenedRecords = boot(Object.keys(w.localStorage).map(key => [key, w.localStorage.getItem(key)]));
  await reopenedRecords.__appReady;
  reopenedRecords.MeowPantry.state.selectedLogDate = today;
  reopenedRecords.MeowPantry.UI.renderDailyView();
  assert.deepEqual(detailNames(reopenedRecords), expectedDetails, 'record-time order survives restart');
  reopenedRecords.close();
  assert.ok((await restore(recordBackup, false)).ok);
  state.selectedLogDate = today;
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), expectedDetails, 'record-time order survives backup restore');
  const editedId = recordedId(9, 15, 2);
  el('dailyFeedTimeline').querySelector('[data-edit-log="' + editedId + '"]').click();
  el('feedMealChoices').querySelector('[data-meal-slot="snack"]').click();
  set('feedDateInput', yesterday);
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs.find(row => row.id === editedId).date, yesterday, 'edited date moves the record');
  assert.equal(state.logs.find(row => row.id === editedId).mealSlot, 'snack', 'edited meal slot is retained');
  assert.deepEqual(detailNames(w), ['同刻二']);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-time').textContent, '记录 09:15');
  state.selectedLogDate = today;
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), ['早间加餐', '同刻一', '记录晚饭', '旧早饭', '旧午饭']);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-next-day'), null,
    'creation date alone never produces a next-day label');
  console.log('Daily record creation labels and legacy meal ordering pass');

  {
    reset(dailyWet);
    state.selectedLogDate = '2026-11-30';
    const datedId = (day, hour, minute, suffix) => 'log_' +
      new Date(2026, 10, day, hour, minute).getTime() + '_' + suffix;
    state.logs = [
      log('mixed-next-day', { date: '2026-11-30', category: 'dry', name: '次日喂食', fedAt: '2026-12-01T00:17' }),
      log(datedId(30, 8, 0, 1), { date: '2026-11-30', category: 'med', name: '早间用药', mealSlot: 'care' }),
      log('mixed-night', { date: '2026-11-30', category: 'can', name: '晚间喂食', fedAt: '2026-11-30T21:00' }),
      log('mixed-legacy', { date: '2026-11-30', category: 'dry', name: '旧时间', time: '12:30', mealSlot: 'breakfast' }),
      log(datedId(30, 10, 0, 1), { date: '2026-11-30', category: 'treat', name: '上午加餐', mealSlot: 'snack' }),
      log('mixed-morning', { date: '2026-11-30', category: 'dry', name: '上午喂食', fedAt: '2026-11-30T09:00', mealSlot: 'dinner' }),
      log('mixed-untimed', { date: '2026-11-30', category: 'dry', name: '时间未知', mealSlot: 'breakfast' })
    ];
    const original = JSON.stringify(state.logs);
    const expected = ['早间用药', '上午喂食', '上午加餐', '旧时间', '晚间喂食', '次日喂食', '时间未知'];
    ui.renderDailyView();
    assert.deepEqual(detailNames(w), expected, 'actual, record and legacy times sort together across meals and care');
    assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-time'), node => node.textContent),
      ['08:00', '09:00', '记录 10:00', '21:00', '次日 00:17']);
    assert.equal(JSON.stringify(state.logs), original, 'chronological rendering does not modify stored data');
    state.logs.reverse();
    ui.renderDailyView();
    assert.deepEqual(detailNames(w), expected, 'chronological order is independent of stored array order');
    // 护理和用药写记录的时间：第二天凌晨 2 点前算当晚，更晚是补记；以前的日子不写从现在算的「N天后」
    const care = (id, extra) => log(id, { date: '2026-11-30', category: 'med', mealSlot: 'care', careType: 'nursing', nextDueDate: utils.shiftDaysFromToday(4), ...extra });
    const nextMonth = (hour, minute, suffix) => 'log_' + new Date(2026, 11, 1, hour, minute).getTime() + '_' + suffix;
    state.logs = [care(nextMonth(14, 3, 3), { careProjects: ['剪指甲'] }), care(nextMonth(1, 27, 2), { careProjects: ['刷牙'] }), care(datedId(30, 20, 23, 1), { careProjects: ['梳毛'] })];
    ui.renderDailyView();
    assert.deepEqual(detailNames(w), ['梳毛', '刷牙', '剪指甲']);
    assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-time'), node => node.textContent), ['20:23', '次日 01:27', '补记']);
    assert.match(el('dailyFeedTimeline').textContent, /下次 /);
    assert.doesNotMatch(el('dailyFeedTimeline').textContent, /天后|今天|逾期/);
    ui.renderMedReminderBanner();
    assert.equal(el('dailyMedReminders').textContent, '', '看以前的日子时不放提醒');
    state.selectedLogDate = today;
    ui.renderDailyView();
    ui.renderMedReminderBanner();
    assert.match(el('dailyMedReminders').textContent, /3 项护理提醒/);
    state.selectedLogDate = '2026-11-30';
  }

  {
    const OriginalDate = w.Date;
    let localNow = new OriginalDate(2026, 11, 1, 0, 17).getTime();
    w.Date = class extends OriginalDate {
      constructor(...args) { super(...(args.length ? args : [localNow])); }
      static now() { return localNow; }
    };
    try {
      const midnightFood = make('midnight-food', 4, '袋', {
        category: 'dry', name: '凌晨猫粮', unit_net_weight_g: 100, isOpened: true,
        openedDate: '2026-11-29', openRemainFraction: 1
      });
      reset(midnightFood);
      state.dailyDateSelected = false;
      state.selectedLogDate = '2026-12-01';
      for (const [parts, expected] of [
        [[2026, 11, 1, 0, 17], '2026-11-30'],
        [[2026, 11, 1, 1, 59], '2026-11-30'],
        [[2026, 11, 1, 2, 0], '2026-12-01'],
        [[2027, 0, 1, 0, 17], '2026-12-31']
      ]) {
        localNow = new OriginalDate(...parts).getTime();
        const previousSelection = state.selectedLogDate;
        const naturalDate = utils.formatDateObj(new OriginalDate(localNow));
        try {
          state.selectedLogDate = utils.getLocalTodayStr();
          ui.renderDailyView();
          const selected = el('dailyWeekDays').querySelector('[aria-current="date"]');
          assert.equal(selected?.dataset.dailyDate, naturalDate, 'calendar selects the natural date at the feeding-day boundary');
        } finally {
          state.selectedLogDate = previousSelection;
        }
        ui.openFeedModal(midnightFood.id);
        assert.equal(el('feedDateInput').value, expected, 'form uses device-local 02:00 boundary');
        assert.equal(el('feedActualTime').value, utils.getNowDateTimeStr().replace(' ', 'T'));
        ui.closeFeedModal();
      }
      localNow = new OriginalDate(2026, 11, 1, 0, 17).getTime();
      renderEveryTab();
      assert.equal(el('dailyQuickFeedBox').querySelector('[data-quick-feed-item]') === null, true, 'the calendar day hides quick feed until 02:00, because the entry would land on the previous day');
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      el('dailyQuickFeedBox').querySelector('[data-quick-feed-item="midnight-food"]').click();
      assert.equal(el('feedDateInput').value, '2026-11-30', 'quick feed uses the same attribution as manual entry');
      assert.equal(el('feedDateHint').textContent, '计入11月30日');
      set('feedAmountInput', '10g');
      assert.equal(el('feedDeductStock').checked, true, 'immediate after-midnight entry still deducts once');
      el('feedForm').requestSubmit();
      await settle();
      const midnightLog = state.logs[0];
      assert.equal(midnightLog.date, '2026-11-30');
      assert.equal(midnightLog.fedAt, '2026-12-01T00:17');
      assert.equal(midnightFood.openRemainFraction, 0.9);
      const nextDayLabel = el('dailyFeedTimeline').querySelector('.daily-record-next-day');
      assert.equal(nextDayLabel.textContent, '次日');
      assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-time').textContent, '次日 00:17');
      const stockAfterFeed = json([state.items, state.stockHistory]);
      ui.openEditFeedModal(midnightLog.id);
      set('feedDateInput', '2026-11-29');
      set('feedActualTime', '2026-11-30T23:40');
      assert.equal(el('feedDateInput').value, '2026-11-30', 'changing the feeding date recalculates attribution');
      el('feedForm').requestSubmit();
      await settle();
      ui.openEditFeedModal(midnightLog.id);
      set('feedActualTime', '2026-12-01T00:10');
      assert.equal(el('feedDateInput').value, '2026-11-30', 'changing the feeding date applies the 02:00 boundary');
      el('feedForm').requestSubmit();
      await settle();
      assert.equal(midnightLog.date, '2026-11-30');
      assert.deepEqual(json([state.items, state.stockHistory]), stockAfterFeed,
        'date/time edits do not repeat or undo deductions');
      await persisted(s => {
        assert.equal(s.logs[0].date, '2026-11-30');
        assert.equal(s.logs[0].fedAt, '2026-12-01T00:10');
        assert.deepEqual(json([s.items, s.stockHistory]), stockAfterFeed);
      });
      const actualTimeBackup = (await backup());
      assert.ok((await restore(actualTimeBackup, false)).ok);
      assert.equal(state.logs[0].fedAt, '2026-12-01T00:10');
      assert.equal(state.logs[0].date, '2026-11-30');
      assert.ok((await restore(actualTimeBackup, true)).ok);
      assert.equal(state.logs.length, 1, 'merging actual-time backup does not duplicate feeding or deduction');
      assert.deepEqual(json([state.items, state.stockHistory]), stockAfterFeed);
      const originalDownload = storage.triggerFileDownload;
      let feedingCsv = '';
      storage.triggerFileDownload = (_name, text) => { feedingCsv = text; return true; };
      try { assert.equal(storage.exportLogsCsv(), true); } finally { storage.triggerFileDownload = originalDownload; }
      assert.match(feedingCsv, /归属日期.*实际喂食时间/);
      assert.match(feedingCsv, /2026-11-30/);
      assert.match(feedingCsv, /2026-12-01 00:10/);

      ui.openFeedModal(midnightFood.id, '2026-11-28');
      assert.equal(el('feedActualTime').value, '2026-11-29T00:17', 'historical early-morning entry uses the following natural date');
      set('feedActualTime', '2026-12-01T00:17');
      assert.equal(el('feedDateInput').value, '2026-11-30', 'changing a historical entry feeding date recalculates attribution');
      ui.closeFeedModal();
      ui.openFeedModal(midnightFood.id, utils.getLocalTodayStr());
      assert.equal(el('feedActualTime').value, '2026-12-01T00:17', 'automatically selected today uses ordinary-entry defaults');
      ui.closeFeedModal();
      ui.openFeedModal(midnightFood.id);
      set('feedDateInput', '2026-11-28');
      assert.equal(el('feedActualTime').value, '', 'changing to a historical day clears the unconfirmed default time');
      ui.closeFeedModal();
      el('dailyWeekDays').querySelector('[data-daily-date="2026-11-30"]').click();
      el('openQuickFeedBtn').click();
      assert.equal(el('feedDateInput').value, '2026-11-30', 'calendar-selected attribution wins');
      assert.equal(el('feedActualTime').value, '2026-12-01T00:17', 'the automatically selected default attribution uses ordinary-entry time');
      el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
      assert.equal(el('feedActualTime').disabled, true, 'care does not acquire feeding-time semantics');
      assert.equal(el('feedDateInput').value, '2026-11-30');
      ui.closeFeedModal();
      ui.openFeedModal('');
      el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
      assert.equal(el('feedDateInput').value, utils.getTodayStr(), 'automatic care date keeps its previous rule');
      ui.closeFeedModal();

      reset(midnightFood);
      state.settings.dailyFeedGrams = { dry: 50, can: 10, freeze: 5 };
      state.logs = [
        log('night-second', { date: '2026-11-30', category: 'dry', name: '凌晨', amount: '20g', fedAt: '2026-12-01T00:17' }),
        log('night-first', { date: '2026-11-30', category: 'dry', name: '晚间', amount: '48g', fedAt: '2026-11-30T23:20' }),
        log('night-equal-b', { date: '2026-11-30', category: 'can', name: '同刻二', amount: '12g', fedAt: '2026-12-01T00:17' }),
        log('night-equal-a', { date: '2026-11-30', category: 'freeze', name: '同刻一', amount: '2g', fedAt: '2026-12-01T00:17' })
      ];
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      const actualOrder = ['晚间', '同刻一', '同刻二', '凌晨'];
      assert.deepEqual(detailNames(w), actualOrder, 'actual date/time orders midnight after the previous evening');
      const rawLogs = JSON.stringify(state.logs);
      state.logs.reverse();
      ui.renderDailyView();
      assert.deepEqual(detailNames(w), actualOrder, 'same actual time is stable independent of array order');
      assert.ok(await save());
      const actualOrderingBackup = (await backup());
      const restarted = boot(Object.keys(w.localStorage).map(key => [key, w.localStorage.getItem(key)]));
      await restarted.__appReady;
      restarted.MeowPantry.state.selectedLogDate = '2026-11-30';
      restarted.MeowPantry.UI.renderDailyView();
      assert.deepEqual(detailNames(restarted), actualOrder, 'actual order survives restart');
      restarted.close();
      assert.ok((await restore(actualOrderingBackup, false)).ok);
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      assert.deepEqual(detailNames(w), actualOrder, 'actual order survives backup restore');
      assert.deepEqual(json(state.logs).slice().reverse(), JSON.parse(rawLogs), 'rendering does not modify actual-time data');
      const totals = Array.from(el('dailyTotals').querySelectorAll('[data-consumed-grams]'), node => node.textContent);
      assert.deepEqual(totals, ['68', '12', '2']);
      const totalsHead = () => ['.daily-card-title', '.daily-total-datetag', '.daily-total-over'].map(css => el('dailyTotals').querySelector(css)?.textContent ?? '');
      assert.deepEqual(totalsHead(), ['今日合计', '算到凌晨 2 点', '超18g'], '凌晨 2 点前，前一天还没结束');
      localNow = new OriginalDate(2026, 11, 1, 2, 0).getTime();
      ui.renderDailyView();
      assert.equal(totalsHead()[2], '', 'historical detail never compares against the current target');
      localNow = new OriginalDate(2026, 11, 1, 0, 17).getTime();
      ui.renderDailyView();
      const analysis = w.MeowPantry.Stats.computeOverviewMetrics(state.items, [
        ...state.logs,
        log('outside-window', { date: '2026-10-01', fedAt: '2026-12-01T00:17', category: 'dry', amount: '99g' })
      ]).recent30.food;
      assert.deepEqual(Array.from(analysis, row => row.id).sort(), Array.from(state.logs, row => row.id).sort(),
        'feeding analysis uses attribution date, not actual or creation date');
      ui.openEditFeedModal('night-second');
      set('feedActualTime', '2026-11-30T21:00');
      el('feedForm').requestSubmit();
      await settle();
      assert.deepEqual(detailNames(w), ['凌晨', '晚间', '同刻一', '同刻二'], 'editing actual time immediately reorders the detail');
      assert.equal(state.logs.find(row => row.id === 'night-second').date, '2026-11-30');
      ui.openDailyHistory();
      const historyDay = date => el('dailyHistoryList').querySelector('[data-daily-history-date="' + date + '"]');
      assert.equal(historyDay('2026-11-30').querySelector('.daily-history-totals').textContent,
        '猫粮 68g · 湿粮 12g · 冻干 2g');
      assert.match(historyDay('2026-11-30').querySelector('.daily-history-foods').textContent, /^4次 · /);
      assert.doesNotMatch(historyDay('2026-11-30').textContent, /条/);
      ui.closeDailyHistory();
      const movedId = state.logs[0].id;
      ui.openEditFeedModal(movedId);
      set('feedDateInput', '2026-12-01');
      el('feedForm').requestSubmit();
      await settle();
      assert.equal(state.logs.find(row => row.id === movedId).date, '2026-12-01');
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      assert.equal(detailNames(w).length, 3);
      ui.openDailyHistory();
      assert.ok(historyDay('2026-12-01'));
      assert.match(historyDay('2026-11-30').querySelector('.daily-history-foods').textContent, /^3次 · /);
      ui.closeDailyHistory();
      const removed = state.logs.find(row => row.date === '2026-11-30');
      el('dailyFeedTimeline').querySelector('[data-del-log="' + removed.id + '"]').click();
      el('confirmOkBtn').click();
      await settle();
      assert.equal(state.logs.some(row => row.id === removed.id), false);
      ui.renderDailyView();
      ui.openDailyHistory();
      assert.match(historyDay('2026-11-30').querySelector('.daily-history-foods').textContent, /^2次 · /);
      ui.closeDailyHistory();
      await persisted(s => {
        assert.equal(s.logs.length, 3);
        assert.equal(s.logs.find(row => row.id === movedId).date, '2026-12-01');
        assert.equal(s.logs.some(row => row.id === removed.id), false);
      });

      state.logs = [
        log('summary-a1', { itemId: 'food-a', date: '2026-12-01', category: 'dry', name: '同名食品', amount: '20g' }),
        log('summary-a2', { itemId: 'food-a', date: '2026-12-01', category: 'dry', name: '同名食品', amount: '48g' }),
        log('summary-b', { itemId: 'food-b', date: '2026-12-01', category: 'can', name: '同名食品', amount: '12g' }),
        log('summary-c', { date: '2026-12-01', category: 'freeze', name: '冻干食品', amount: '2g' }),
        log('summary-care-1', { date: '2026-12-01', careType: 'nursing', mealSlot: 'care', category: 'med', careProjects: ['剪指甲', '梳毛'] }),
        log('summary-care-2', { date: '2026-12-01', careType: 'nursing', mealSlot: 'care', category: 'med', careProjects: ['梳毛', '刷牙'] }),
        log('summary-med-1', { date: '2026-12-01', category: 'med', name: '测试药品', amount: '1粒', note: '一次' }),
        log('summary-med-2', { date: '2026-12-01', category: 'med', name: '测试药品', amount: '2粒', note: '另一次' })
      ];
      ui.openDailyHistory();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-foods').textContent, '4次 · 同名食品、冻干食品 等3种', '同名的只写一次');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals').textContent,
        '猫粮 68g · 湿粮 12g · 冻干 2g');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-status').textContent, '超18g');
      assert.match(historyDay('2026-12-01').querySelector('.daily-history-cat[data-record-type="nursing"]').textContent, /梳毛 ×2/);
      assert.match(historyDay('2026-12-01').querySelector('.daily-history-cat[data-record-type="medication"]').textContent, /测试药品 ×2/);
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-today').textContent, '今天');
      ui.filterDailyHistory('nursing');
      assert.equal(el('dailyHistoryCount').textContent, '护理 · 共 1 天有记录');
      assert.equal(historyDay('2026-12-01'), null, '护理是月历，没有一天一行');
      const careText = css => Array.from(el('dailyHistoryList').querySelectorAll(css), node => node.textContent);
      assert.deepEqual(careText('.care-totals li'), ['梳毛2次', '剪指甲1次', '刷牙1次']);
      const careDay = () => el('dailyHistoryList').querySelector('[data-care-day="2026-12-01"]');
      assert.equal(careDay().getAttribute('aria-label'), '12月1日 周二，剪指甲、梳毛、刷牙', '同一项做了两次只盖一个图标');
      assert.equal(el('dailyHistoryList').querySelectorAll('[data-care-day]').length, 1);
      careDay().click();
      await settle();
      assert.deepEqual(careText('.care-items strong'), ['剪指甲', '梳毛', '梳毛', '刷牙'], '点一天，下面写那天的每一项');
      assert.ok(historyDay('2026-12-01'), '从这里去那一天');
      careDay().click();
      await settle();
      assert.equal(careText('.care-totals li').length, 3, '再点一次回到次数');
      ui.filterDailyHistory('medication');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-med-name').textContent, '测试药品');
      assert.equal(el('dailyHistoryCount').textContent, '用药 · 共 2 次');
      ui.filterDailyHistory('food');
      assert.equal(el('dailyHistoryCount').textContent, '喂食 · 共 1 天有记录');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-cats'), null);
      ui.filterDailyHistory('all');
      assert.equal(el('dailyHistoryCount').textContent, '共 1 天有记录');
      state.logs = state.logs.filter(row => !w.MeowPantry.isFoodCategory(row.category));
      ui.renderDailyView();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals'), null);
      assert.match(historyDay('2026-12-01').querySelector('.daily-history-cat[data-record-type="medication"]').textContent, /测试药品 ×2/);
      state.logs = [
        log('identity-a', { date: '2026-12-01', category: 'dry', brand: '品牌甲', name: '同名食品', amount: '10g' }),
        log('identity-b', { date: '2026-12-01', category: 'dry', brand: '品牌甲', name: '同名食品', amount: '10g' }),
        log('identity-c', { date: '2026-12-01', category: 'dry', brand: '品牌乙', name: '同名食品', amount: '10g' }),
        log('unknown-amount', { date: '2026-12-01', category: 'can', name: '未知份量', amount: '1份' })
      ];
      ui.renderDailyView();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-foods').textContent, '4次 · 同名食品、未知份量 等3种',
        'without a food ID, brand and name identify a food independently of portions');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals').textContent,
        '猫粮 30g · 湿粮（部分份量无法换算）');
      state.logs = [
        log('snack-g', { date: '2026-12-01', category: 'treat', name: '猫条', amount: '15g' }),
        log('snack-a', { date: '2026-12-01', category: 'treat', name: '草粒', amount: '4粒' }),
        log('snack-b', { date: '2026-12-01', category: 'treat', name: '草粒', amount: '2粒' }),
        log('snack-c', { date: '2026-12-01', category: 'treat', name: '排毛棒', amount: '半根' })
      ];
      ui.renderDailyView();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals').textContent, '零食 15g、6粒、半根',
        'snacks that cannot be weighed are counted in their own unit');
      const dailyGrams = state.settings.dailyFeedGrams;
      state.settings.dailyFeedGrams = { dry: 55, can: 100, freeze: 30 };
      const judged = (...amounts) => {
        state.logs = amounts.map(([category, amount], index) => log('judge-' + index, { date: '2026-11-29', category, name: category, amount }));
        ui.renderDailyView();
        return historyDay('2026-11-29').querySelector('.daily-history-status')?.textContent ?? '';
      };
      // 没用餐单时，主要吃的那种够了就行，顺手加一点别的不算少
      assert.equal(judged(['dry', '55g'], ['freeze', '1g']), '达标');
      assert.equal(judged(['dry', '59g'], ['freeze', '1g']), '超4g', '和只吃 59g 猫粮的那天一样');
      // 混着吃、主要那种没到量：不下结论
      assert.equal(judged(['dry', '21g'], ['freeze', '9g']), '');
      assert.equal(judged(['dry', '47g'], ['freeze', '1g']), '');
      assert.equal(judged(['dry', '28g'], ['can', '50g']), '', '猫粮、湿粮各吃一半，不写偏少');
      assert.equal(judged(['dry', '10g'], ['freeze', '30g']), '达标', '主要吃冻干的日子看冻干');
      assert.equal(judged(['dry', '55g'], ['can', '60g']), '达标', '湿粮水多，克数大也不算主要吃的');
      assert.equal(judged(['dry', '10g'], ['can', '110g']), '超10g');
      // 只吃一种：照旧
      assert.equal(judged(['dry', '40g']), '偏少');
      assert.equal(judged(['can', '95g']), '达标');
      state.settings.dailyFeedGrams = { dry: 50, can: 80, freeze: 10 };
      assert.equal(judged(['dry', '28g'], ['freeze', '15g']), '', '猫粮才吃一半多，不写超5g');
      state.settings.dailyFeedGrams = { dry: 0, can: 100, freeze: 30 };
      assert.equal(judged(['dry', '40g'], ['freeze', '1g']), '', '主要吃的没设目标就不判断');
      // 改每日喂食量：从今天起生效，以前的日子仍和当时的比
      const setDry = value => {
        ui.renderSettingsView();
        set('dailyFeedDry', value);
      };
      state.settings.dailyFeedGrams = { dry: 50, can: 80, freeze: 10 };
      state.logs = [];
      setDry('52');
      assert.equal(state.settings.pastFeedGrams, undefined, '以前没有记录，不用留');
      setDry('50');
      assert.equal(judged(['dry', '50g']), '达标');
      setDry('70');
      setDry('80');
      const yesterday = utils.shiftDaysFromDate(utils.getFeedingDate(), -1);
      assert.deepEqual(json(state.settings.pastFeedGrams), [{ until: yesterday, grams: { dry: 50, can: 80, freeze: 10 } }], '同一天改几次，只留改之前的');
      assert.equal(judged(['dry', '50g']), '达标', '改了每日量，以前的结论不变');
      assert.equal(w.MeowPantry.Domain.feedGramsOn(state.settings, yesterday).dry, 50);
      assert.equal(w.MeowPantry.Domain.feedGramsOn(state.settings, utils.getFeedingDate()).dry, 80, '今天按新的');
      // 改过几次：每一段用各自的
      state.settings.pastFeedGrams = [{ until: '2026-11-28', grams: { dry: 40 } }, { until: '坏的' }, { until: '2026-11-20', grams: { dry: 30 } }];
      assert.deepEqual(['2026-11-20', '2026-11-21', '2026-11-28', '2026-11-29'].map(date => w.MeowPantry.Domain.feedGramsOn(state.settings, date).dry), [30, 40, 40, 80]);
      delete state.settings.pastFeedGrams;
      state.settings.dailyFeedGrams = dailyGrams;
      ui.closeDailyHistory();
    } finally {
      w.Date = OriginalDate;
      state.dailyDateSelected = false;
      state.selectedLogDate = today;
      ui.syncDailyWeek(today, true);
    }
    console.log('Local feeding-day boundary, actual time, stable ordering and history summaries pass');
  }

  const medItem = make('reminder-med', 1, '支', { category: 'med', brand: '大宠爱', name: '外驱' });
  reset(medItem);
  const medLog = (id, properties) => log(id, {
    category: 'med', brand: medItem.brand, name: medItem.name, subtype: '外驱', mealSlot: 'care',
    itemId: medItem.id, amount: '1支', date: yesterday, reminderDays: 30, ...properties
  });
  const oldDue = medLog('older-reminder', { date: utils.shiftDaysFromToday(-8), nextDueDate: yesterday });
  const upcoming = medLog('upcoming-reminder', { nextDueDate: utils.shiftDaysFromToday(7) });
  const other = log('other-reminder', {
    category: 'supp', brand: '营养品牌', name: '补充剂', amount: '1支', nextDueDate: yesterday, reminderDays: 30
  });
  state.logs = [upcoming, oldDue];
  ui.switchTab('daily');
  renderEveryTab();
  assert.equal(el('dailyMedReminders').querySelectorAll('.med-reminder-card').length, 1);
  assert.ok(!el('dailyMedReminders').querySelector('details').open);
  assert.equal(el('dailyMedReminders').querySelector('summary .med-reminder-copy p').textContent, '外驱 7天后');
  assert.match(el('dailyMedReminders').textContent, /大宠爱 外驱还有 7 天/);
  assert.ok(el('dailyMedReminders').querySelector('[data-reminder-tone="warning"]'));
  assert.equal(el('pantryOverdueMedReminder'), null);
  assert.ok(!el('dailyMedReminderDot').classList.contains('hidden-view'));

  state.logs.unshift(other);
  renderEveryTab();
  assert.ok(el('dailyMedReminders').querySelector('details[data-reminder-tone="danger"]'));
  assert.match(el('dailyMedReminders').querySelector('summary').textContent, /2 项用药提醒/);
  assert.equal(el('pantryOverdueMedReminder'), null);
  el('dailyMedReminders').querySelector('summary').click();
  assert.ok(el('dailyMedReminders').querySelector('details').open);
  el('dailyMedReminders').querySelector('[data-record-reminder="upcoming-reminder"]').click();
  assert.equal(el('feedItemId').value, medItem.id);
  assert.equal(el('feedDateInput').value, today);
  assert.equal(el('feedNextReminderDays').value, '30');
  set('feedMedicationUsageMode', 'single');
  el('feedForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(state.logs[0].subtype, '外驱');
  assert.equal(state.logs[0].nextDueDate, utils.shiftDaysFromToday(30));
  assert.ok(!el('dailyMedReminders').querySelector('[data-record-reminder="upcoming-reminder"]'));
  assert.match(el('dailyFeedTimeline').textContent, /大宠爱/);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-medication-outcome'), null, 'no recorded outcome means no emoji');
  assert.match(el('dailyFeedTimeline').textContent, /下次 /);
  el('dailyMedReminders').querySelector('[data-record-reminder="other-reminder"]').click();
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedNameInput').value, '补充剂');
  el('feedForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(state.logs[0].category, 'supp');
  assert.equal(state.logs[0].nextDueDate, utils.shiftDaysFromToday(30));
  ui.openEditFeedModal(state.logs[0].id);
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].nextDueDate, utils.shiftDaysFromToday(30));
  assert.ok(el('dailyMedReminders').classList.contains('hidden-view'));
  assert.ok(el('dailyMedReminderDot').classList.contains('hidden-view'));
  state.logs = [medLog('latest-without-reminder', { date: today }), oldDue,
    log('legacy-completed', { category: 'med', name: '旧药品', nextDueDate: yesterday, reminderDone: true })];
  renderEveryTab();
  assert.ok(el('dailyMedReminders').classList.contains('hidden-view'));
  state.logs = [
    log('nursing-groom', { date: yesterday, mealSlot: 'care', category: 'med', careType: 'nursing',
      careProjects: ['梳毛'], nextDueDate: utils.shiftDaysFromToday(3) }),
    log('nursing-teeth', { date: yesterday, mealSlot: 'care', category: 'med', careType: 'nursing',
      careProjects: ['刷牙'], nextDueDate: utils.shiftDaysFromToday(4) })
  ];
  ui.renderMedReminderBanner();
  assert.equal(el('dailyMedReminders').querySelector('summary .med-reminder-copy strong').textContent, '2 项护理提醒');
  assert.equal(el('dailyMedReminders').querySelector('summary .med-reminder-copy p').textContent, '梳毛 3天后 · 刷牙 4天后');
  assert.deepEqual(Array.from(el('dailyMedReminders').querySelectorAll('.med-reminder-list .med-reminder-icon use'),
    use => use.getAttribute('href')), ['#nursing-comb', '#nursing-toothbrush']);
  assert.ok(!el('dailyMedReminders').querySelector('details').open);
  el('dailyMedReminders').querySelector('summary').click();
  ui.renderMedReminderBanner();
  assert.ok(el('dailyMedReminders').querySelector('details').open);
  el('dailyMedReminders').querySelector('[data-record-reminder="nursing-groom"]').click();
  assert.equal(el('feedForm').dataset.careType, 'nursing');
  assert.ok(el('feedForm').querySelector('[data-nursing-project][value="梳毛"]').checked);
  ui.closeFeedModal();
  for (const days of [31, 180, 365]) {
    state.logs = [medLog('interval-' + days, {
      date: today, nextDueDate: utils.shiftDaysFromToday(days), reminderDays: days
    })];
    ui.renderDailyView();
    assert.match(el('dailyFeedTimeline').textContent, new RegExp(days + '天后'));
  }
  state.logs = [
    medLog('overdue-med-detail', { date: today, nextDueDate: yesterday }),
    log('overdue-nursing-detail', { date: today, mealSlot: 'care', category: 'med',
      careType: 'nursing', careProjects: ['梳毛'], nextDueDate: yesterday })
  ];
  renderEveryTab();
  assert.equal(el('dailyFeedTimeline').querySelectorAll('.daily-record-next[data-reminder-tone="danger"]').length, 2);
  assert.equal((el('dailyFeedTimeline').textContent.match(/已逾期 1 天/g) || []).length, 2);
  assert.equal((el('dailyMedReminders').querySelector('.med-reminder-list').textContent.match(/已逾期 1 天/g) || []).length, 2);
  const careBatch = make('care-tablet', 1, '片', { category: 'med' });
  const medicineBadge = w.MeowPantry.getPalatabilityBadgeInfo({ category: 'med', palatability: 'love' });
  assert.equal(medicineBadge.label, '顺利');
  assert.equal(medicineBadge.emoji, '😊');
  reset(careBatch);
  ui.openFeedModal(careBatch.id, today);
  assert.match(el('feedModalTitle').textContent, /记录用药/);
  assert.equal(el('saveFeedBtn').textContent, '保存用药记录');
  assert.equal(el('feedStockLabel').textContent, '商品批次');
  set('feedStockSelect', '');
  assert.ok(el('feedDeductBox').classList.contains('hidden-view'));
  assert.ok(el('feedDeductStock').disabled);
  assert.equal(el('feedCareDeductHelp').textContent, '选择药品批次后可扣减');
  set('feedStockSelect', careBatch.id);
  assert.ok(el('feedDeductStock').checked);
  assert.equal(el('feedMedicationOutcome').value, '');
  assert.deepEqual(Array.from(el('feedMedicationOutcomeChoices').children, button => button.textContent),
    ['😊顺利', '🥺需哄喂', '😣抗拒', '🤮吐了']);
  const medicationChoice = el('feedMedicationOutcomeChoices').querySelector('[data-outcome="smooth"]');
  assert.ok(Array.from(el('feedMedicationOutcomeChoices').children).every(button => button.getAttribute('aria-pressed') === 'false'));
  medicationChoice.click();
  assert.equal(el('feedMedicationOutcome').value, 'smooth');
  medicationChoice.click();
  assert.equal(el('feedMedicationOutcome').value, '');
  const medReminders = el('feedMedicationReminderChoices');
  assert.deepEqual(Array.from(medReminders.children, button => button.textContent),
    ['不设', '30天后', '60天后', '90天后', '自定义']);
  medReminders.querySelector('[data-medication-reminder="60"]').click();
  assert.equal(el('feedNextReminderDays').value, '60');
  assert.equal(medReminders.querySelector('[data-medication-reminder="60"]').getAttribute('aria-pressed'), 'true');
  set('feedNextReminderDays', '180');
  assert.equal(medReminders.querySelector('[data-medication-reminder="180"]').getAttribute('aria-pressed'), 'true');
  assert.match(el('feedPortionChips').querySelector('[data-frac="0.5"]').textContent, /半片/);
  set('feedMedicationOutcome', 'coaxed');
  medReminders.querySelector('[data-medication-reminder="custom"]').click();
  assert.equal(el('feedNextReminderDays').value, 'custom');
  set('feedCustomReminderDays', '10');
  set('feedAmountInput', '半片');
  set('feedMedicationUsageMode', 'continuous');
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].medicationOutcome, 'coaxed');
  assert.equal(state.logs[0].deductedFrac, 0.5);
  assert.equal(state.logs[0].reminderDays, 10);
  ui.openEditFeedModal(state.logs[0].id);
  assert.equal(medReminders.querySelector('[data-medication-reminder="10"]').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  ui.openFeedModal(careBatch.id, today);
  assert.match(el('chipLastPortion').textContent, /上次用量：半片/);
  const halfTablet = el('feedPortionChips').querySelector('[data-frac="0.5"]');
  halfTablet.click();
  assert.equal(halfTablet.getAttribute('aria-pressed'), 'true');
  assert.equal(halfTablet.querySelector('.care-chip-check'), null);
  assert.equal(el('chipLastPortion').getAttribute('aria-pressed'), 'false');
  set('feedAmountInput', '1片');
  set('feedMedicationUsageMode', 'single');
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedCareDeductHelp').textContent, /没有足够的新片/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].deductedFrac, 0);
  assert.equal(byId(careBatch.id).openRemainFraction, 0.5);

  const supplementBatch = make('care-supplement', 1, '瓶', { category: 'supp', subtype: '粉剂', feedUsageUnit: '勺', feedUsagePerItem: 20 });
  const supplementTablet = make('care-supp-tablet', 2, '片', { category: 'supp', subtype: '片剂' });
  const supplementLiquid = make('care-supp-liquid', 1, '瓶', { category: 'supp', subtype: '液体', feedUsageUnit: 'ml', feedUsagePerItem: 20 });
  const foodBatch = make('care-food', 2, '袋', { category: 'dry' });
  const archiveDose = make('care-archive', 0, '支', { category: 'med' });
  reset(supplementBatch, supplementTablet, supplementLiquid, foodBatch, archiveDose, careBatch);
  const stockOptions = () => Array.from(el('feedStockSelect').options, option => option.value);
  ui.openFeedModal(careBatch.id, today, false, true);
  assert.ok(el('feedStockSelect').disabled);
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  assert.equal(el('feedItemId').value, '');
  assert.ok(!el('feedStockSelect').disabled);
  assert.equal(el('feedCategorySelect').value, 'supp');
  ui.closeFeedModal();
  ui.openFeedModal(foodBatch.id, today);
  assert.equal(el('feedNameLabel').textContent, '商品名');
  assert.deepEqual(stockOptions(), ['', '__unstocked__', foodBatch.id]);
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  assert.equal(el('feedMealSelection').textContent, '用药');
  assert.equal(el('feedMealChoices').querySelector('[data-meal-slot="care"]').textContent, '用药·营养·护理');
  assert.equal(el('feedNameLabel').textContent, '药品名称');
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedNameInput').value, '');
  assert.deepEqual(stockOptions(), ['', careBatch.id]);
  assert.equal(el('feedStockSearchStatus').textContent, '1 个在库批次');
  assert.equal(el('feedStockResults').querySelector('.feed-stock-group-label'), null);
  assert.match(el('feedStockManualChoices').textContent, /记录未入库药品.*填写名称、用量 · 不扣库存/);
  assert.equal(el('feedStockResults').querySelector('[data-feed-stock-id="' + archiveDose.id + '"]'), null);
  set('feedNoteInput', '共同备注');
  el('feedAmountInput').dispatchEvent(new w.Event('invalid'));
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  assert.equal(el('feedDateInput').value, today);
  assert.equal(el('feedNoteInput').value, '共同备注');
  assert.equal(el('feedModalTitle').textContent, '记录营养品');
  assert.equal(el('feedMealSelection').textContent, '营养品');
  assert.equal(el('feedModalIcon').querySelector('use').getAttribute('href'), '#ui-bottle');
  assert.equal(el('saveFeedBtn').textContent, '保存营养品记录');
  assert.equal(el('feedAmountInput').placeholder, '例如：1勺、2粒');
  assert.deepEqual(stockOptions(), ['', supplementBatch.id, supplementTablet.id, supplementLiquid.id]);
  assert.equal(el('feedStockSearchStatus').textContent, '3 个在库批次');
  assert.match(el('feedStockManualChoices').textContent, /记录未入库营养品.*填写名称、用量 · 不扣库存/);
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  assert.ok(!el('feedMedicationOutcomeField').classList.contains('hidden-view'));
  assert.deepEqual(Array.from(el('feedMedicationOutcomeChoices').children, button => button.textContent),
    ['😊顺利', '🥺需哄喂', '😣抗拒', '🤮吐了']);
  const visiblePortions = () => Array.from(el('feedPortionChips').querySelectorAll('button:not(.hidden-view)'), button => button.textContent.trim());
  assert.deepEqual(visiblePortions(), ['1份', '2份']);
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="medication"]').click();
  assert.deepEqual(Array.from(el('feedMedicationOutcomeChoices').children, button => button.textContent),
    ['😊顺利', '🥺需哄喂', '😣抗拒', '🤮吐了']);
  assert.equal(el('feedAmountError').textContent, '请填写投喂份量或选择下方快捷份量');
  assert.equal(el('feedNextReminderDays').value, '0');
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  el('feedStockChoices').querySelector('[data-feed-stock-id="' + supplementBatch.id + '"]').click();
  assert.equal(el('feedItemId').value, supplementBatch.id);
  assert.equal(el('feedCategorySelect').value, 'supp');
  assert.equal(el('feedNameInput').value, supplementBatch.name);
  assert.equal(el('feedBrandInput').value, supplementBatch.brand);
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedCareDeductHelp').textContent, /请填写份量/);
  assert.deepEqual(visiblePortions(), ['半勺', '1勺', '2勺']);
  el('feedStockChoices').querySelector('[data-feed-stock-id="' + supplementTablet.id + '"]').click();
  assert.deepEqual(visiblePortions(), ['1片', '2片']);
  el('feedStockChoices').querySelector('[data-feed-stock-id="' + supplementLiquid.id + '"]').click();
  assert.deepEqual(visiblePortions(), ['1ml', '2ml', '1泵']);
  assert.equal(ui.parseFeedPortion('1ml', supplementLiquid).fraction, 0.05);
  el('feedPortionChips').querySelector('[data-portion="1泵"]').click();
  assert.ok(el('feedDeductStock').disabled);
  assert.match(el('feedCareDeductHelp').textContent, /无法换算/);
  el('feedMealChoices').querySelector('[data-meal-slot="breakfast"]').click();
  assert.equal(el('feedNameLabel').textContent, '商品名');
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedBrandInput').value, '');
  assert.equal(el('feedAmountInput').value, '');
  assert.equal(el('feedCategorySelect').value, 'dry');
  assert.deepEqual(stockOptions(), ['', '__unstocked__', foodBatch.id]);
  assert.ok(!el('feedDeductStock').checked);
  ui.closeFeedModal();

  ui.openFeedModal(supplementBatch.id, today);
  assert.equal(el('feedModalTitle').textContent, '记录营养品');
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  el('feedPortionChips').querySelector('[data-portion="1勺"]').click();
  if (!el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedMedicationOutcomeChoices').querySelector('[data-outcome="smooth"]').click();
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].category, 'supp');
  assert.equal(state.logs[0].medicationOutcome, 'smooth');
  assert.equal(state.logs[0].nextDueDate, '');
  assert.equal(state.logs[0].deductedFrac, 0.05);
  ui.renderDailyView();
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-medication-outcome').textContent, '😊');
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-medication-outcome').getAttribute('aria-label'), '顺利');
  ui.openEditFeedModal(state.logs[0].id);
  assert.match(el('feedModalTitle').textContent, /编辑营养品记录/);
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  ui.closeFeedModal();

  ui.openFeedModal('', today, true);
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  el('feedStockManualChoices').querySelector('button').click();
  assert.equal(el('feedManualTitle').textContent, '记录未入库营养品');
  set('feedNameInput', '未入库营养品');
  set('feedAmountInput', '1份');
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].category, 'supp');
  assert.equal(state.logs[0].name, '未入库营养品');
  assert.equal(state.logs[0].nextDueDate, '');
  assert.equal(state.logs[0].deductedFrac, 0);

  const legacyCare = domain.sanitizeLog({ mealSlot: 'care', date: today, note: '旧备注' });
  assert.equal(legacyCare.careType, 'nursing');
  assert.equal(legacyCare.amount, '');
  assert.equal(legacyCare.note, '旧备注');
  assert.equal(domain.sanitizeLog({ mealSlot: 'care', amount: '半支' }).careType, 'medication');
  reset(careBatch);
  ui.openFeedModal(careBatch.id, today);
  set('feedNoteInput', '状态配合');
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="nursing"]').click();
  assert.equal(el('feedDateInput').value, today);
  assert.equal(el('feedNoteInput').value, '状态配合');
  assert.equal(el('feedNameInput').value, '');
  assert.equal(el('feedNameInput').required, false);
  assert.equal(el('saveFeedBtn').textContent, '保存护理记录');
  assert.match(el('feedNursingProjects').querySelector('legend').textContent, /可多选/);
  assert.ok(el('feedNursingSuggestion').classList.contains('hidden-view'));
  const project = name => Array.from(el('feedNursingProjects').querySelectorAll('input[type="checkbox"]'))
    .find(input => input.value === name);
  assert.deepEqual(Array.from(el('feedNursingProjects').querySelectorAll('.care-chip-copy use'), use => use.getAttribute('href')),
    ['#nursing-comb', '#nursing-clippers', '#nursing-ear', '#nursing-toothbrush', '#nursing-bath', '#nursing-paw']);
  assert.ok(Array.from(el('feedNursingProjects').querySelectorAll('.nursing-project-icon'))
    .every(icon => icon.getAttribute('width') === '18' && icon.getAttribute('height') === '18'));
  assert.equal(project('清理眼屎'), undefined);
  project('剪指甲').click();
  assert.equal(project('剪指甲').closest('label').querySelector('.care-chip-check'), null);
  assert.match(el('feedNursingSuggestion').textContent, /建议 14天后/);
  assert.equal(el('feedNextReminderDays').value, '14');
  assert.equal(el('feedNursingReminderChoices').querySelector('[data-nursing-reminder="14"] .care-chip-check'), null);
  assert.equal(el('feedNursingReminderChoices').querySelector('small'), null);
  project('梳毛').click();
  assert.ok(project('剪指甲').checked && project('梳毛').checked);
  assert.match(el('feedNursingSuggestion').textContent, /建议 3天后/);
  assert.equal(el('feedNextReminderDays').value, '3');
  el('feedNursingReminderChoices').querySelector('[data-nursing-reminder="7"]').click();
  project('剪指甲').click();
  assert.equal(el('feedNextReminderDays').value, '7', 'Manual reminder choice must survive changes to projects');
  assert.equal(el('feedNursingReminderChoices').querySelector('[data-nursing-reminder="7"]').getAttribute('aria-pressed'), 'true');
  project('其他').click();
  set('feedNursingOther', '擦脚');
  set('feedNextReminderDays', '3');
  el('feedForm').requestSubmit();
  const nursing = state.logs[0];
  assert.equal(nursing.careType, 'nursing');
  assert.deepEqual(Array.from(nursing.careProjects), ['梳毛', '擦脚']);
  assert.equal(nursing.nextDueDate, utils.shiftDaysFromToday(3));
  assert.equal(nursing.deductedFrac, 0);
  assert.equal(nursing.note, '状态配合');
  const nursingRows = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record--nursing'));
  assert.deepEqual(nursingRows.map(row => row.querySelector('.daily-record-name').textContent), ['梳毛 状态配合', '擦脚 状态配合'], '短备注跟在名字后面');
  assert.deepEqual(nursingRows.map(row => row.querySelector('.daily-record-amount strong').textContent), ['1次', '1次']);
  assert.ok(nursingRows.every(row => /^\d{2}:\d{2}$/.test(row.querySelector('.daily-record-time').textContent)));
  assert.ok(nursingRows.every(row => !row.querySelector('.daily-record-amount svg') &&
    row.querySelector('.daily-record-timeline use').getAttribute('href') === '#feed-paw-solid'));
  assert.ok(nursingRows.every(row => row.querySelector('.daily-record-slot').textContent === '护理' && !row.querySelector('.daily-record-brand')));
  assert.ok(nursingRows.every(row => row.querySelector('.daily-record-more use').getAttribute('href') === '#ui-more-vertical'));
  nursingRows[0].querySelector('.daily-record-more').click();
  assert.ok(nursingRows[0].querySelector('.daily-record-menu').open);
  assert.deepEqual(Array.from(nursingRows[0].querySelectorAll('.daily-record-menu-items button'), button => button.textContent),
    ['编辑', '删除']);
  assert.deepEqual(Array.from(nursingRows[0].querySelectorAll('.daily-record-menu-items .icon-tile use'), use => use.getAttribute('href')),
    ['#ui-pencil', '#ui-trash-2'], 'the record menu uses the same icon rows as the pantry card menu');
  assert.deepEqual(nursingRows.map(row => row.querySelector('.daily-record-thumb--nursing use').getAttribute('href')),
    ['#nursing-comb', '#nursing-paw']);
  ui.switchTab('stats');
  assert.deepEqual(Array.from(el('recent30CareBox').querySelectorAll('.care-projects use'),
    use => use.getAttribute('href')), ['#nursing-comb', '#nursing-paw']);
  ui.switchTab('daily');
  assert.deepEqual(Array.from(el('dailyMedReminders').querySelectorAll('.med-reminder-name .nursing-project-icon use'),
    use => use.getAttribute('href')), ['#nursing-comb', '#nursing-paw']);
  assert.equal(w.MeowPantry.Stats.computeOverviewMetrics(state.items, state.logs).recent30.nursing.length, 1);
  ui.openEditFeedModal(nursing.id);
  assert.ok(project('梳毛').checked);
  assert.ok(!el('feedNoteField').classList.contains('is-empty'));
  assert.equal(el('feedNoteInput').value, '状态配合');
  assert.equal(el('feedNursingOther').value, '擦脚');
  assert.equal(el('feedNextReminderDays').value, '3');
  ui.closeFeedModal();
  ui.openFeedModal(careBatch.id, today);
  assert.ok(el('feedNursingSuggestion').classList.contains('hidden-view'), 'Suggestion must not leak into medication mode');
  ui.closeFeedModal();

  assert.equal(utils.formatRelativeYearDate('2026-12-20', '2026-11-20'), '12月20日');
  assert.equal(utils.formatRelativeYearDate('2027-05-19', '2026-11-20'), '2027-05-19');


  ui.switchTab('pantry');
  assert.ok(el('openAddModalBtn').classList.contains('ios-btn-primary'));
  const header = w.document.querySelector('.app-header');
  assert.deepEqual(Array.from(header.children, node => node.id), ['navBtnSettings'],
    'the app header is only the settings gear; the name and logo moved out');
  assert.ok(el('navBtnSettings').querySelector('.header-settings-icon'));
  for (const id of ['viewPantry', 'viewDaily', 'viewStats', 'viewSettings']) {
    assert.ok(el(id).querySelector('.hang-tag .page-title'), id + ' carries the hanging title tag');
  }
  assert.equal(el('openAddModalBtn').closest('main').id, 'viewPantry');
  for (const tab of ['daily', 'stats', 'settings']) {
    ui.switchTab(tab);
    assert.ok(el('openAddModalBtn').closest('.hidden-view'));
  }
  assert.equal(el('openProfileEditor'), null);
  assert.equal(el('profileForm'), null);
  assert.equal(el('globalEditModeToggle'), null);
  assert.deepEqual(Array.from(el('openAddModalBtn').parentElement.children, node => node.id), ['openAddModalBtn']);
  ui.switchTab('stats');
  el('statsSubTabSwitch').querySelector('[data-stats-subtab="pal"]').click();
  assert.equal(el('statsSubTabSwitch').querySelector('[data-stats-subtab="pal"]').getAttribute('aria-pressed'), 'true');
  el('statsSubTabSwitch').querySelector('[data-stats-subtab="stock"]').click();
  assert.equal(el('statsScopeBar'), null);
  const categoryJump = el('categoryStatsGrid').querySelector('.forecast-category');
  assert.equal(categoryJump.tagName, 'BUTTON');
  categoryJump.click();
  assert.equal(state.activeTab, 'pantry');
  assert.equal(state.catFilter, categoryJump.dataset.jumpCat);
  ui.switchTab('settings');
  const backupBannerNode = el('unbackedBanner');
  const quickBackupButtonNode = el('quickBackupNowBtn');
  const assertBackupBannerPlacement = () => {
    for (const tab of ['pantry', 'daily', 'stats', 'settings']) {
      const wasHidden = backupBannerNode.classList.contains('hidden-view');
      ui.switchTab(tab);
      const host = el('view' + (tab === 'settings' ? 'Pantry' : tab[0].toUpperCase() + tab.slice(1)));
      assert.equal(backupBannerNode.previousElementSibling, host.querySelector('.page-hero-card'));
      assert.equal(el('unbackedBanner'), backupBannerNode);
      assert.equal(el('quickBackupNowBtn'), quickBackupButtonNode);
      assert.equal(w.document.querySelectorAll('#unbackedBanner').length, 1);
      assert.equal(backupBannerNode.classList.contains('hidden-view'), wasHidden);
      if (tab === 'daily') assert.equal(backupBannerNode.nextElementSibling, el('dailyMedReminders'));
      if (tab === 'stats') assert.ok(backupBannerNode.nextElementSibling.classList.contains('feeding-tabs'));
      if (tab === 'settings') assert.ok(backupBannerNode.closest('.hidden-view'));
    }
  };
  // 前面步骤触发的后台保存可能还在进行；等完整提交追上内存版本后，再直接改内存设置。
  // 否则保存完成时会把改动误判为未保存修改而进入只读保护（慢速 CI 上固定等待不可靠）。
  for (let i = 0; i < 1000; i++) {
    const saveState = storage.getSaveState();
    if (saveState.fullRevision >= saveState.memoryRevision && !saveState.retrying) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(!storage.isSessionProtected(), 'background save settled without protecting the session');
  state.settings.unsavedChangesCount = 0;
  state.settings.lastBackupDate = '';
  state.settings.lastJsonExportAt = '';
  state.settings.lastCompleteBackupAt = '';
  ui.renderSettingsView();
  assert.equal(w.document.querySelector('#viewSettings .page-title').textContent, '设置');
  assert.match(w.document.querySelector('#viewSettings .settings-backup-help').textContent,
    /数据仅保存在本机，请定期备份到电脑或云盘/, 'backup guidance remains available in settings');
  assert.equal(el('settingsZipBackupBtn').classList.contains('ios-btn-primary'), true);
  assert.equal(el('settingsZipBackupBtn').querySelector('span').textContent.trim(), '立即备份');
  assert.ok(el('settingsZipBackupBtn').querySelector('[data-lucide="download"]'));
  assert.equal(el('openBackupRestoreBtn').textContent.trim(), '导入与恢复');
  assert.ok(el('openBackupRestoreBtn').querySelector('[data-lucide="upload"]'));
  assert.equal(w.document.getElementById('settingsBackupNowBtn'), null);
  assert.equal(w.document.getElementById('settingsLightBackupBtn'), null);
  assert.equal(w.document.getElementById('exportJsonBtn'), null);
  const exportButtons = [...w.document.querySelectorAll('#viewSettings .settings-export-grid > button')];
  assert.deepEqual(exportButtons.map(button => button.id), [
    'exportCsvBtn', 'exportLogsCsvBtn', 'copySummaryBtn', 'settingsOpenHistoryBtn'
  ]);
  assert.deepEqual(exportButtons.map(button => button.querySelector('span').textContent.trim()), [
    '库存盘点 .csv', '每日记录 .csv', '复制在库清单', '库存操作历史'
  ]);
  assert.equal(el('settingsOpenHistoryBtn').querySelector('.settings-chevron'), null);
  assert.ok(el('settingsOpenHistoryBtn').querySelector('[data-lucide="history"]'));
  const settingsCss = fs.readFileSync(path.join(root, 'css/styles.css'), 'utf8');
  assert.ok(el('settingsBackupTitle').querySelector('[data-lucide="shield-check"]'));
  assert.equal(el('settingsBackupTitle').textContent.trim(), '备份与恢复');
  // The rule that takes effect is in profile.css: a 32px gear with a 44px tap area.
  const profileCss = fs.readFileSync(path.join(root, 'css/profile.css'), 'utf8');
  assert.match(profileCss, /body \.app-header \.header-settings-btn\s*\{[^}]*width:\s*32px;[^}]*height:\s*32px;/);
  assert.match(profileCss, /body \.app-header \.header-settings-btn::before\s*\{[^}]*inset:\s*-6px/);
  const backupButtons = [...w.document.querySelectorAll('#viewSettings .settings-backup-actions > button')];
  assert.deepEqual(backupButtons.map(button => button.id), [
    'settingsZipBackupBtn', 'openBackupRestoreBtn'
  ]);
  assert.equal(backupButtons.filter(button => button.classList.contains('ios-btn-primary')).length, 1);
  assert.ok(backupButtons[1].classList.contains('ios-btn-secondary'));
  assert.match(profileCss, /#viewSettings \.settings-backup-card \.settings-backup-actions > \.ios-btn\s*\{[^}]*height:\s*48px/);
  assert.match(settingsCss, /\.settings-backup-actions \.settings-backup-action-icon\s*\{[^}]*width:\s*18px;[^}]*height:\s*18px;/);
  assert.match(settingsCss,
    /#viewSettings \.settings-backup-actions > \.settings-backup-primary\s*\{[^}]*background:\s*var\(--color-primary\);[^}]*color:\s*var\(--text-on-accent\);/);
  assert.match(profileCss, /#viewSettings \.settings-export-grid > \.ios-btn\s*\{[^}]*height:\s*46px/);
  assert.match(settingsCss, /\.settings-export-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.doesNotMatch(settingsCss, /settings-export-grid #settingsOpenHistoryBtn\s*\{\s*grid-column/);
  assert.equal(el('viewSettings').querySelector('.settings-backup-help').textContent.trim(),
    '数据仅保存在本机，请定期备份到电脑或云盘。');
  assert.ok(el('backupFileEstimate'));
  assert.equal(w.document.querySelectorAll('#viewSettings .settings-backup-help').length, 1);
  assert.doesNotMatch(el('viewSettings').querySelector('.settings-backup-card').textContent,
    /轻量 JSON|兼容 JSON|更多备份选项|技术明细/);
  assert.equal(el('viewSettings').querySelector('.settings-photo-backup-note'), null);
  assert.equal(w.document.getElementById('backupTechnicalDetails'), null);
  assert.equal(w.document.getElementById('backupPhotoSize'), null);
  assert.equal(w.document.getElementById('storageStatusText'), null);
  assert.ok(!el('backupNoticeDot').classList.contains('hidden-view'), 'never backed up shows the gear dot');
  assert.ok(!el('backupStatusCard').classList.contains('hidden-view'));
  assert.ok(el('backupStatusCard').classList.contains('is-warning'));
  assert.ok(el('backupStatusCard').classList.contains('is-stale'));
  assert.ok(el('backupLatestStatus').classList.contains('hidden-view'));
  assert.equal(el('backupStatusTitle').textContent, '还没有备份过');
  assert.equal(el('backupStatusTime').textContent, '请先备份一次');
  const previousSnapshotState = state.storageHealth.hasPreRestoreSnapshot;
  const previousSnapshotTime = state.storageHealth.preRestoreSnapshotTime;
  state.storageHealth.hasPreRestoreSnapshot = false;
  state.storageHealth.preRestoreSnapshotTime = '';
  ui.renderSettingsView();
  assert.ok(el('undoOverwriteWrap').classList.contains('hidden-view'));
  state.storageHealth.hasPreRestoreSnapshot = true;
  state.storageHealth.preRestoreSnapshotTime = '2024-12-10 13:33';
  ui.renderSettingsView();
  assert.ok(!el('undoOverwriteWrap').classList.contains('hidden-view'));
  assert.equal(el('undoOverwriteWrap').querySelector('.settings-snapshot-info strong').textContent, '上次操作前快照');
  assert.equal(el('undoSnapshotTimeText').textContent, '2024-12-10 13:33');
  assert.equal(el('undoOverwriteBtn').textContent.trim(), '撤销上次操作');
  // Earlier feed steps can leave a finish/redeem confirm open or still settling; clear it so this click owns the dialog.
  ui.closeConfirm();
  await settle();
  const undoClickErrors = [];
  const recordUndoClickError = event => undoClickErrors.push(String(event.error && event.error.stack || event.message));
  w.addEventListener('error', recordUndoClickError);
  el('undoOverwriteBtn').click();
  w.removeEventListener('error', recordUndoClickError);
  assert.equal(el('confirmTitle').textContent, '撤销上次操作？', 'undo click diagnostics: ' + JSON.stringify({
    errors: undoClickErrors,
    disabled: el('undoOverwriteBtn').disabled,
    canMutate: storage.canMutate(),
    confirmOpen: !el('confirmModalBackdrop').classList.contains('hidden-view')
  }));
  assert.equal(el('confirmMessage').textContent,
    '将用 2024-12-10 13:33 的快照覆盖当前数据，此时间之后新增或修改的内容会丢失。');
  assert.equal(el('confirmOkBtn').textContent, '确认撤销');
  assert.equal(el('confirmCancelBtn').textContent, '取消');
  el('confirmCancelBtn').click();
  state.storageHealth.hasPreRestoreSnapshot = previousSnapshotState;
  state.storageHealth.preRestoreSnapshotTime = previousSnapshotTime;
  ui.renderSettingsView();
  const savedEstimateState = {
    items: state.items, cats: state.cats, medicalRecords: state.medicalRecords,
    profileAvatar: state.settings.profileAvatar
  };
  const originalReadPhoto = storage.readPhoto;
  const originalReadAttachment = storage.attachments.readMeta;
  const photoReads = [];
  const attachmentReads = [];
  state.items = [
    { id: 'estimate-a', category: 'dry', name: 'Estimate photo A', quantity: 1, unit: '袋',
      expDate: '', isOpened: false, photoIds: ['fixture-photo:524288'] },
    { id: 'estimate-b', category: 'dry', name: 'Estimate photo B', quantity: 1, unit: '袋',
      expDate: '', isOpened: false, photoIds: ['fixture-photo:524288'] }
  ];
  state.cats = [{id: 'estimate-cat', attachmentIds: ['fixture-attachment-a']}];
  state.medicalRecords = [{id: 'estimate-medical', attachmentIds: [
    'fixture-attachment-a', 'fixture-attachment-b'
  ]}];
  state.settings.profileAvatar = 'data:image/jpeg;base64,QUJD';
  storage.readPhoto = async id => {
    photoReads.push(id);
    return new w.Blob([new Uint8Array(512 * 1024)], {type: 'image/jpeg'});
  };
  storage.attachments.readMeta = async id => {
    attachmentReads.push(id);
    const size = id === 'fixture-attachment-a' ? 256 * 1024 : 128 * 1024;
    return {id, byteSize: size, mimeType: 'image/jpeg', sha256: 'f'.repeat(64)};
  };
  ui.renderSettingsView();
  const estimateDeadline = Date.now() + 5000;
  while (Date.now() < estimateDeadline && el('backupFileEstimate').classList.contains('hidden-view')) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.match(el('backupFileEstimate').textContent, /^备份文件约 \d+ KB$/);
  assert.ok(Number(el('backupFileEstimate').textContent.match(/(\d+) KB$/)[1]) >= 896);
  assert.ok(Number(el('backupFileEstimate').textContent.match(/(\d+) KB$/)[1]) < 1000);
  assert.deepEqual(photoReads, ['fixture-photo:524288']);
  assert.deepEqual(attachmentReads.sort(), ['fixture-attachment-a', 'fixture-attachment-b']);
  const shownEstimate = el('backupFileEstimate').textContent;
  ui.renderSettingsView();
  ui.renderSettingsView();
  assert.equal(el('backupFileEstimate').textContent, shownEstimate);
  assert.ok(!el('backupFileEstimate').classList.contains('hidden-view'));
  assert.equal(photoReads.length, 1, 'unchanged data reuses the estimate instead of re-reading every file');
  assert.equal(attachmentReads.length, 2);
  const largePhotoReads = [];
  state.items = state.items.map(item => ({...item, photoIds: ['fixture-large-photo:2097152']}));
  storage.readPhoto = async id => {
    largePhotoReads.push(id);
    return new w.Blob([new Uint8Array(2 * 1024 * 1024)], {type: 'image/jpeg'});
  };
  ui.renderSettingsView();
  const largeEstimateDeadline = Date.now() + 5000;
  while (Date.now() < largeEstimateDeadline &&
      !/ MB$/.test(el('backupFileEstimate').textContent)) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(el('backupFileEstimate').textContent, '备份文件约 2.5 MB',
    'sizes use 1 MB = 1,000,000 bytes, like the browser download bar');
  assert.deepEqual(largePhotoReads, ['fixture-large-photo:2097152']);
  state.items = state.items.map(item => ({...item, photoIds: []}));
  state.cats = [];
  state.medicalRecords = [];
  state.settings.profileAvatar = 'data:image/jpeg;base64,' + Buffer.alloc(768 * 1024).toString('base64');
  ui.renderSettingsView();
  const avatarEstimateDeadline = Date.now() + 5000;
  while (Date.now() < avatarEstimateDeadline &&
      !/ KB$/.test(el('backupFileEstimate').textContent)) await new Promise(resolve => setTimeout(resolve, 0));
  const avatarKb = Number(el('backupFileEstimate').textContent.match(/(\d+) KB$/)[1]);
  assert.ok(avatarKb >= 768 && avatarKb < 900, 'the profile avatar is counted once in the backup estimate');
  state.items = state.items.map(item => ({...item, photoIds: ['missing-photo:64']}));
  storage.readPhoto = async () => { throw new Error('fixture photo unavailable'); };
  ui.renderSettingsView();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(el('backupFileEstimate').classList.contains('hidden-view'));
  storage.readPhoto = originalReadPhoto;
  storage.attachments.readMeta = originalReadAttachment;
  state.items = savedEstimateState.items;
  state.cats = savedEstimateState.cats;
  state.medicalRecords = savedEstimateState.medicalRecords;
  state.settings.profileAvatar = savedEstimateState.profileAvatar;
  const medicalRecordsForBackupStatus = state.medicalRecords;
  state.medicalRecords = [];
  ui.renderSettingsView();
  const canMutateStorage = w.MeowPantry.Storage.canMutate;
  w.MeowPantry.Storage.canMutate = () => false;
  ui.renderSettingsView();
  assert.equal(el('backupStatusIssue').textContent, '当前为只读保护，无法安全写入本机数据。');
  assert.ok(!el('backupStatusIssue').classList.contains('hidden-view'));
  assert.ok(el('backupFileEstimate').classList.contains('hidden-view'));
  w.MeowPantry.Storage.canMutate = canMutateStorage;
  const writeWarning = el('storageWriteWarning');
  const oldWarningText = writeWarning.textContent;
  const oldWarningHidden = writeWarning.classList.contains('hidden-view');
  writeWarning.textContent = '主数据无法核对，已暂停写入以保护当前数据。';
  writeWarning.classList.remove('hidden-view');
  ui.renderSettingsView();
  assert.equal(el('backupStatusIssue').textContent, writeWarning.textContent);
  writeWarning.textContent = oldWarningText;
  writeWarning.classList.toggle('hidden-view', oldWarningHidden);
  const getPreviewSources = w.MeowPantry.Storage.getPreviewSources;
  w.MeowPantry.Storage.getPreviewSources = () => ({settings: '无法核对', mixed: false});
  ui.renderSettingsView();
  assert.match(el('backupStatusIssue').textContent, /数据无法完整核对/);
  assert.ok(el('backupFileEstimate').classList.contains('hidden-view'));
  w.MeowPantry.Storage.getPreviewSources = getPreviewSources;
  state.medicalRecords = medicalRecordsForBackupStatus;
  ui.renderSettingsView();
  assert.equal(el('viewSettings').querySelector('.settings-panel').lastElementChild, el('clearAllDataBtn'));
  const previousCompleteBackupAt = state.settings.lastCompleteBackupAt;
  const previousJsonExportAt = state.settings.lastJsonExportAt;
  state.settings.lastCompleteBackupAt = '2024-01-02T03:04:05+09:00';
  state.settings.lastJsonExportAt = '';
  ui.renderSettingsView();
  assert.ok(!el('backupLatestStatus').classList.contains('hidden-view'));
  assert.ok(el('backupStatusCard').classList.contains('hidden-view'));
  assert.equal(el('backupLatestStatusText').textContent, '已备份');
  assert.equal(el('backupLatestStatusTime').textContent, '2024-01-02 03:04');
  assert.ok(el('settingsZipBackupBtn').classList.contains('is-quiet'));
  state.settings.lastCompleteBackupAt = previousCompleteBackupAt;
  state.settings.lastJsonExportAt = previousJsonExportAt;
  state.settings.lastBackupDate = '2024-01-02';
  ui.renderSettingsView();
  assert.equal(el('backupLatestStatusTime').textContent, '2024-01-02');
  assert.ok(el('backupStatusCard').classList.contains('hidden-view'));
  state.settings.lastBackupDate = '';
  const beforeClear = state.items.length;
  el('clearAllDataBtn').click();
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(state.items.length, beforeClear);
  el('confirmCancelBtn').click();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(state.items.length, beforeClear);
  assertBackupBannerPlacement();
  state.settings.unsavedChangesCount = 101;
  ui.renderSettingsView();
  assert.equal(el('backupNoticeDot').textContent, '');
  assert.ok(!el('backupNoticeDot').classList.contains('hidden-view'));
  assert.match(el('backupNoticeDot').getAttribute('aria-label'), /本地更改/);
  assert.ok(el('backupStatusIssue').classList.contains('hidden-view'));
  assert.equal(el('backupStatusTitle').textContent, '还没有备份过', 'no backup on record outranks the pending count');
  assert.equal(el('backupStatusTime').textContent, '请先备份一次');
  assert.ok(!el('backupStatusCard').classList.contains('hidden-view'));
  assert.ok(el('backupLatestStatus').classList.contains('hidden-view'));
  assert.equal(el('unbackedBannerText').textContent, '还没有备份过，已有 101 次保存');
  assertBackupBannerPlacement();
  state.settings.lastBackupDate = '2024-01-02';
  ui.renderSettingsView();
  assert.match(el('backupStatusTitle').textContent, /^已 \d+ 天未备份$/);
  assert.equal(el('backupStatusTime').textContent, '101 次保存未备份');
  assert.ok(el('backupStatusCard').classList.contains('is-stale'));
  state.settings.lastBackupDate = '';
  el('dismissBackupBannerBtn').click();
  ui.renderSettingsView();
  assert.ok(el('unbackedBanner').classList.contains('hidden-view'));
  state.settings.unsavedChangesCount = 102;
  ui.renderSettingsView();
  assert.ok(el('unbackedBanner').classList.contains('hidden-view'), '「稍后」 keeps the banner away for 3 days, not just until the next save');
  w.localStorage.removeItem('meow-pantry:backup-banner-snooze-until');
  ui.renderSettingsView();
  assert.ok(!el('unbackedBanner').classList.contains('hidden-view'));
  assert.equal(el('backupNoticeDot').textContent, '');
  state.settings.unsavedChangesCount = 101;

  const backupFixtureSave = storage.isSessionProtected()
    ? await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })))
    : { ok: await new Promise(resolve => storage.saveToStorage(true, resolve)) };
  assert.equal(backupFixtureSave.ok, true, JSON.stringify({
    message: 'synthetic backup-banner state must be a committed baseline',
    result: backupFixtureSave,
    saveState: storage.getSaveState(),
    writable: storage.canMutate()
  }));
  const originalZipExport = storage.exportZipBackup;
  const originalDownload = storage.triggerFileDownload;
  const backupRevision = storage.getSaveState().fullRevision;
  storage.exportZipBackup = callback => callback(false);
  const failedExportToastStart = toastHistory.length;
  el('settingsZipBackupBtn').click();
  await waitForToast(failedExportToastStart, /未能发起ZIP 完整备份导出/);
  assert.equal(state.settings.unsavedChangesCount, 101);
  storage.exportZipBackup = callback => {
    const confirmation = storage.captureConfirmation();
    callback(true, Object.assign({
      kind: 'complete',
      generatedAt: new Date().toISOString()
    }, confirmation));
  };
  el('quickBackupNowBtn').click();
  assert.equal(state.activeTab, 'settings', 'the backup banner opens the settings card');
  el('settingsZipBackupBtn').click();
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(el('confirmTitle').textContent, '备份文件存好了吗？');
  el('confirmOkBtn').click();
  const backupDeadline = Date.now() + 5000;
  while (Date.now() < backupDeadline && (storage.getSaveState().fullRevision <= backupRevision ||
      state.settings.unsavedChangesCount !== 0)) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(storage.getSaveState().fullRevision > backupRevision && state.settings.unsavedChangesCount === 0,
    JSON.stringify({message: 'backup metadata commits before reporting it persisted',
      saveState: storage.getSaveState(), unsavedChangesCount: state.settings.unsavedChangesCount}));
  await settle();
  assert.equal(state.settings.unsavedChangesCount, 0);
  const badgeDeadline = Date.now() + 5000;
  while (Date.now() < badgeDeadline && !el('backupNoticeDot').classList.contains('hidden-view')) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(el('backupNoticeDot').classList.contains('hidden-view'));
  assert.ok(el('backupStatusCard').classList.contains('hidden-view'));
  assert.equal(el('backupLatestStatusText').textContent, '已备份');
  assert.match(el('backupLatestStatusTime').textContent, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  storage.exportZipBackup = originalZipExport;
  console.log('Header button variants and backup status pass');
  const dryInput = el('dailyFeedDry');
  state.settings.dailyFeedGrams.dry = 50;
  ui.renderSettingsView();
  function changeDryGrams(value) {
    dryInput.value = value;
    dryInput.dispatchEvent(new w.Event('change', { bubbles: true }));
  }
  for (const invalid of ['', '-1', '1.5', '2e3']) {
    changeDryGrams(invalid);
    assert.equal(dryInput.value, '50');
    assert.equal(state.settings.dailyFeedGrams.dry, 50);
  }
  changeDryGrams('0');
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.dry, 0));
  ui.switchTab('settings');
  dryInput.focus();
  dryInput.value = '57';
  Object.defineProperty(w.navigator, 'standalone', { value: true, configurable: true });
  let downloadedSettings;
  const zipExportBeforeFeed = storage.exportZipBackup;
  storage.exportZipBackup = callback => {
    downloadedSettings = JSON.parse(JSON.stringify(state.settings));
    const confirmation = storage.captureConfirmation();
    callback(true, Object.assign({
      kind: 'complete',
      generatedAt: new Date().toISOString()
    }, confirmation));
  };
  el('settingsZipBackupBtn').click();
  await settle();
  assert.equal(downloadedSettings.dailyFeedGrams.dry, 57);
  assert.equal(dryInput.value, '57');
  assert.notEqual(w.document.activeElement, dryInput);
  el('confirmCancelBtn').click();
  storage.exportZipBackup = zipExportBeforeFeed;
  delete w.navigator.standalone;
  assert.equal(dryInput.nextElementSibling.textContent, '57');
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.dry, 57));



  const rated = make('pal-rated', 2, '袋', { category: 'dry', palatability: 'love' });
  const unrated = make('pal-unrated', 1);
  const legacyMix = mixed();
  legacyMix.palatability = 'ok';
  const commonMix = domain.sanitizeItem(legacyMix);
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(commonMix).key, 'ok');
  assert.ok(!Object.hasOwn(commonMix, 'palatability'));
  legacyMix.flavors[0].palatability = 'coax';
  const ratedMix = domain.sanitizeItem(legacyMix);
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(ratedMix).label, '口味分化');
  assert.deepEqual(Array.from(ratedMix.flavors, flavor => flavor.palatability), ['coax', 'ok']);
  reset(rated, unrated, ratedMix);
  rated.notes = '备注🐱';
  const downloads = [];
  const downloadBeforeIconTest = storage.triggerFileDownload;
  storage.triggerFileDownload = (_name, content) => downloads.push(content);
  storage.exportItemsCsv();
  storage.triggerFileDownload = downloadBeforeIconTest;
  assert.match(downloads[0].split('\r\n')[0], /"生产日期","保质期","到期日期"/);
  assert.match(downloads[0], /超爱吃/);
  assert.doesNotMatch(downloads[0], /😍/);
  assert.match(downloads[0], /备注🐱/);
  assert.equal((await backup()).items.find(item => item.id === rated.id).notes, '备注🐱');
  const historyBeforeDateLabelTest = state.stockHistory;
  const historyFiltersBeforeDateLabelTest = [state.historyItemFilter, state.historyProductFilter, state.historyTypeFilter, state.historySearchQuery];
  const originalHistoryNote = '新录入库存批次 · 到期 2027-01-02';
  state.stockHistory = [domain.sanitizeStockHistoryEntry({ id: 'history-date-label', action: 'create', note: originalHistoryNote })];
  [state.historyItemFilter, state.historyProductFilter, state.historyTypeFilter, state.historySearchQuery] = ['', '', 'all', ''];
  ui.renderStockHistoryModal();
  assert.match(el('stockHistoryList').textContent, /到期日期 2027-01-02/);
  // total history: one card per day; one product: a timeline that writes each date once
  const flow = (id, timestamp, action, more) => domain.sanitizeStockHistoryEntry(Object.assign({ id, timestamp, action, itemId: 'flow-item', category: 'can', brand: '流水牌', name: '流水罐', unit: '罐', beforeQty: 6, afterQty: 6 }, more));
  state.stockHistory = [
    flow('f1', '2025-03-04 21:36', 'partial', { deltaText: '余96.84%罐', note: '分顿投喂 4g' }),
    flow('f2', '2025-03-04 08:15', 'open', { deltaText: '拆封 1罐', note: '开启拆封保鲜倒计时（建议 3 天内吃完）' }),
    flow('f3', '2025-03-01 09:00', 'adjust', { deltaText: '-2罐', note: '编辑批次修改库存数量', beforeQty: 8 }),
    flow('f4', '2025-03-01 08:00', 'create', { itemId: 'other-item', name: '<b>别的</b>', deltaText: '+1罐', note: '新录入库存批次', beforeQty: 0, afterQty: 1 })
  ];
  ui.renderStockHistoryModal();
  const flowText = selector => Array.from(el('stockHistoryList').querySelectorAll(selector), node => node.textContent);
  assert.equal(el('historyModalTitle').textContent, '库存流水');
  const flowScroller = el('stockHistoryList').closest('.history-scroll');
  ['historyProductCard', 'historySearchInput', 'historyTypeFilterBar', 'historyPaginationBar'].forEach(id => assert.ok(flowScroller.contains(el(id)), id + ' scrolls with the list'));
  assert.ok(!flowScroller.contains(el('closeHistoryModalBtn')), 'The title row stays fixed');
  assert.deepEqual(flowText('.stock-history-day-head'), ['2025-03-04 周二2 条', '2025-03-01 周六2 条']);
  assert.deepEqual(flowText('.stock-history-note'), ['21:36 · 分顿投喂 · 4g', '08:15 · 拆封启用 · 建议 3 天内吃完', '09:00 · 手动改库存', '08:00 · 新增入库']);
  assert.deepEqual(flowText('.stock-history-delta'), ['余 96.84%', '拆封 1罐', '−2罐', '+1罐']);
  assert.deepEqual(flowText('.stock-history-qty'), ['库存 6罐', '库存 6罐', '8 → 6罐', '0 → 1罐']);
  assert.equal(el('stockHistoryList').querySelector('b'), null);
  assert.equal(el('historyRetentionNotice').classList.contains('hidden-view'), false, 'The last page carries the notice');
  assert.ok(el('historyProductCard').classList.contains('hidden-view'));
  state.historyItemFilter = 'flow-item';
  ui.renderStockHistoryModal();
  assert.equal(el('historyModalTitle').textContent, '商品流水');
  assert.match(el('historyProductCard').textContent, /流水牌 · 湿粮流水罐/);
  assert.ok(el('historySearchField').classList.contains('hidden-view'));
  assert.deepEqual(flowText('.stock-history-name'), ['分顿投喂', '拆封启用', '手动改库存']);
  assert.deepEqual(flowText('.stock-history-note'), ['2025-03-04 21:36 · 4g', '08:15 · 建议 3 天内吃完', '2025-03-01 09:00']);
  el('clearHistoryItemFilterBtn').click();
  assert.equal(el('historyModalTitle').textContent, '库存流水');
  assert.equal(flowText('.stock-history-row').length, 4);
  state.stockHistory = [flow('f5', '2025-03-05 10:52', 'partial', { deltaText: '单件剩余 50%', note: '口味：Chicken' })];
  ui.renderStockHistoryModal();
  assert.deepEqual(flowText('.stock-history-delta'), ['余 50%']);
  assert.deepEqual(flowText('.stock-history-note'), ['10:52 · 分顿投喂 · Chicken']);
  state.stockHistory = [domain.sanitizeStockHistoryEntry({ id: 'history-date-label', action: 'create', note: originalHistoryNote })];
  let historyCsv = '';
  storage.triggerFileDownload = (_name, content) => { historyCsv = content; };
  storage.exportStockHistoryCsv();
  storage.triggerFileDownload = downloadBeforeIconTest;
  assert.match(historyCsv, /到期日期 2027-01-02/);
  assert.equal((await backup()).stockHistory[0].note, originalHistoryNote);
  state.stockHistory = historyBeforeDateLabelTest;
  [state.historyItemFilter, state.historyProductFilter, state.historyTypeFilter, state.historySearchQuery] = historyFiltersBeforeDateLabelTest;
  await persistFixture();
  ui.openFeedModal(rated.id, today);
  assert.equal(el('feedFlavorPal').value, 'love');
  const palChoice = key => el('feedPalatabilityChoices').querySelector('[data-feed-palatability="' + key + '"]');
  assert.equal(palChoice('love').getAttribute('aria-pressed'), 'true');
  palChoice('love').click();
  assert.equal(el('feedFlavorPal').value, '');
  assert.ok(Array.from(el('feedPalatabilityChoices').children).every(button => button.getAttribute('aria-pressed') === 'false'));
  palChoice('coax').click();
  assert.equal(el('feedFlavorPal').value, 'coax');
  assert.equal(palChoice('coax').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  ui.openFeedModal(rated.id, today);
  set('feedStockSelect', unrated.id);
  assert.equal(el('feedFlavorPal').value, '');
  set('feedStockSelect', ratedMix.id);
  assert.equal(el('feedFlavorPal').value, '');
  set('feedFlavorSelect', 'chicken');
  assert.equal(el('feedFlavorPal').value, 'coax');
  set('feedFlavorSelect', 'fish');
  assert.equal(el('feedFlavorPal').value, 'ok');
  set('feedFlavorPal', 'meh');
  set('feedFlavorSelect', 'chicken');
  assert.equal(el('feedFlavorPal').value, 'meh');
  set('feedStockSelect', rated.id);
  assert.equal(el('feedFlavorPal').value, 'meh');
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].flavorPalatability, 'meh');
  assert.equal(byId(rated.id).palatability, 'love');
  ui.openFeedModal(ratedMix.id, today);
  set('feedFlavorSelect', 'chicken');
  set('feedFlavorPal', 'meh');
  set('feedAmountInput', '1' + ratedMix.unit);
  el('feedForm').requestSubmit();
  if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
  const mixLog = state.logs.find(log => log.itemId === ratedMix.id);
  assert.equal(mixLog.flavorPalatability, 'meh');
  assert.equal(mixLog.deductedUnit, 1);
  ui.openEditFeedModal(mixLog.id);
  assert.equal(palChoice('meh').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  assert.ok(!Object.hasOwn(byId(ratedMix.id), 'palatability'));
  assert.equal(byId(ratedMix.id).flavors[0].palatability, 'coax');
  ui.openFeedModal('', today, true);
  assert.equal(el('feedFlavorPal').value, '');
  assert.ok(el('feedNoteField').classList.contains('is-empty'), 'an unused note is one add row');
  el('feedAddNursingNote').click();
  assert.ok(el('feedNoteField').classList.contains('is-editing'));
  assert.equal(w.document.activeElement, el('feedNoteInput'));
  set('feedNoteInput', '喂食备注');
  el('feedNoteInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedNoteField').querySelector('[data-note-count]').textContent, '4 字');
  el('feedNoteField').querySelector('[data-note-done]').click();
  assert.ok(el('feedNoteField').classList.contains('is-filled'));
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  assert.equal(el('feedNoteInput').value, '喂食备注');
  assert.ok(!el('feedNoteField').classList.contains('is-empty'));
  ui.closeFeedModal();

  ui.openEditModal(ratedMix.id);
  const ratingPickers = w.document.querySelectorAll('#stockFlavorRatings details');
  assert.deepEqual(Array.from(ratingPickers, picker => picker.querySelector('[aria-pressed="true"]').dataset.flavorRate), ['coax', 'ok']);
  const firstRatingPicker = ratingPickers[0];
  firstRatingPicker.querySelector('summary').click();
  assert.equal(firstRatingPicker.open, true);
  firstRatingPicker.querySelector('[data-flavor-rate="ok"]').click();
  assert.equal(firstRatingPicker.open, false);
  assert.equal(firstRatingPicker.querySelector('summary .palatability-emoji').textContent, '😋');
  el('itemForm').requestSubmit();
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(byId(ratedMix.id)).key, 'ok');
  ui.openEditModal(ratedMix.id);
  assert.equal(w.document.querySelector('#stockFlavorRatings [data-flavor-rate=""]'), null, '没有「未测」');
  w.document.querySelector('#stockFlavorRatings [data-flavor-rate="ok"]').click();
  assert.equal(w.document.querySelector('#stockFlavorRatings summary').textContent, '选适口性', '再点一次取消');
  el('itemForm').requestSubmit();
  assert.equal(byId(ratedMix.id).flavors[0].palatability, '');
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(byId(ratedMix.id)).label, '口味分化');
  assert.ok(await save());
  await persisted(s => {
    const item = s.items.find(item => item.id === ratedMix.id);
    assert.ok(!Object.hasOwn(item, 'palatability'));
    assert.deepEqual(Array.from(item.flavors, flavor => flavor.palatability), ['', 'ok']);
  });

  const supply = make('cat-litter', 2, '包', {
    category: 'supplies', brand: '喵洁', name: '豆腐猫砂', unit_net_weight_g: null,
    unit_spec_value: 6, unit_spec_unit: '升', openedDate: today, isOpened: true, price: 10, currency: 'CNY', location: '日用品柜', expDate: ''
  });
  assert.equal(supply.unit_spec_value, 6);
  assert.equal(supply.unit_spec_unit, '升');
  assert.equal(utils.formatItemSpec(supply), '6L');
  const supplyLow = make('wipes', 0.5, '包', { category: 'supplies', brand: '喵洁', name: '宠物湿巾', unit_spec_value: 80, unit_spec_unit: '片', price: 20, currency: 'JPY', prodDate: '2026-01-01', shelfLifeValue: 12, expDate: '2027-01-01' });
  const supplyNew = make('ear-cleaner', 1, '瓶', { category: 'supplies', brand: '洁耳', name: '洁耳液', unit_spec_value: 1, unit_spec_unit: '瓶', price: 5, currency: 'CNY' });
  ui.switchTab('pantry');
  reset(supply, supplyLow, supplyNew, make('daily-food', 1, '袋', { category: 'dry' }), make('supply-pair', 1, '瓶', { category: 'supp' }));
  const addSupplyArrival = (item, date, action = 'create') => domain.appendStockHistory({
    action, date, itemId: item.id, category: 'supplies', brand: item.brand, name: item.name,
    unit: item.unit, beforeQty: 0, afterQty: item.quantity, deltaText: '+' + item.quantity + item.unit
  });
  addSupplyArrival(supply, utils.shiftDaysFromToday(-10));
  addSupplyArrival(supply, today, 'restock');
  addSupplyArrival(supplyLow, utils.shiftDaysFromToday(-10));
  addSupplyArrival(supplyLow, today, 'restock');
  addSupplyArrival(supplyNew, today);
  const addSupplyCycle = (item, opened, finished) => {
    domain.appendStockHistory({ action: 'open', date: opened, itemId: item.id, category: 'supplies', brand: item.brand, name: item.name, unit: item.unit });
    domain.appendStockHistory({ action: 'consume', date: finished, itemId: item.id, category: 'supplies', brand: item.brand, name: item.name, unit: item.unit, beforeQty: 1, afterQty: 0 });
  };
  addSupplyCycle(supply, utils.shiftDaysFromToday(-10), today);
  addSupplyCycle(supplyLow, utils.shiftDaysFromToday(-10), today);
  state.statsScopeFilter = 'all';
  w.MeowPantry.Stats.renderStatsView();
  assert.equal(el('statsScopeBar'), null);
  assert.match(el('forecastValues').textContent, /25\.00元/);
  assert.match(el('forecastValues').textContent, /10円/);
  const suppliesTile = el('categoryStatsGrid').querySelector('.forecast-tile--supplies');
  const supplementTile = el('categoryStatsGrid').querySelector('.forecast-tile--supp');
  assert.match(suppliesTile.textContent, /日用品/);
  assert.match(suppliesTile.title, /宠物湿巾最先用完/);
  assert.ok(supplementTile.classList.contains('note--mini'));
  assert.doesNotMatch(el('priorityFeedList').textContent, /快用完/);
  ui.openAddModal();
  const supplyCategoryButton = el('modalCatSelector').querySelector('[data-form-cat="supplies"]');
  Object.defineProperties(el('modalCatSelector'), {
    clientWidth: { configurable: true, value: 250 },
    scrollWidth: { configurable: true, value: 420 }
  });
  Object.defineProperties(supplyCategoryButton, {
    offsetLeft: { configurable: true, value: 300 },
    offsetWidth: { configurable: true, value: 80 }
  });
  supplyCategoryButton.getBoundingClientRect = () => ({ left: 300 });
  el('modalCatSelector').getBoundingClientRect = () => ({ left: 0 });
  supplyCategoryButton.click();
  assert.equal(el('modalCatSelector').scrollLeft, 170);
  assert.equal(el('fieldNetWeightLabel').textContent, '每份规格');
  assert.ok(el('netWeightUnit').classList.contains('hidden-view'));
  assert.ok(!el('fieldNetWeightUnit').classList.contains('hidden-view'));
  assert.equal(el('fieldNetWeightUnit').value, '克');
  assert.equal(el('fieldNetWeight').parentElement, el('fieldNetWeightUnit').parentElement);
  assert.equal(el('stockWeightPresetLabel').textContent, '常用单位', '没选类型时先给单位');
  const supplyChips = () => Array.from(el('stockWeightPresetOptions').children, button => button.textContent);
  assert.deepEqual(supplyChips(), ['g', 'kg', 'ml', 'L', '片', '张']);
  el('stockWeightPresetOptions').querySelector('[data-spec-unit="升"]').click();
  assert.equal(el('fieldNetWeightUnit').value, '升');
  assert.equal(el('stockWeightPresetOptions').querySelector('[aria-pressed="true"]').textContent, 'L');
  el('stockWeightPresetOptions').querySelector('[data-spec-unit="克"]').click();
  assert.deepEqual(Array.from(el('fieldNetWeightUnit').options, option => option.value), ['克', '千克', '毫升', '升', '片', '张']);
  assert.equal(el('fieldQty').type, 'number');
  assert.equal(el('fieldQty').required, true);
  assert.equal(el('fieldQty').value, '1');
  assert.equal(el('fieldUnit').value, '袋');
  assert.deepEqual(Array.from(el('fieldUnit').options, option => option.value), ['袋', '包', '盒', '瓶']);
  assert.ok(!el('fieldQty').closest('#stockQuantityGrid > div').classList.contains('hidden-view'));
  assert.ok(el('palatabilityFieldWrap').classList.contains('hidden-view'));
  assert.ok(el('stockFlavorRatingSection').classList.contains('hidden-view'));
  assert.ok(el('fieldPackagingEnabled').closest('.purchase-packaging-toggle').classList.contains('hidden-view'));
  assert.equal(el('fieldPackagingEnabled').checked, false);
  assert.equal(el('stockFormDates').parentElement, el('stockFormMore').querySelector('.stock-form-more-body'));
  assert.ok(el('stockDateRequired').classList.contains('hidden-view'));
  assert.ok(el('stockDateHint').classList.contains('hidden-view'));
  assert.ok(!el('stockDateHeading').classList.contains('hidden-view'));
  assert.ok(!el('stockDateMode').classList.contains('hidden-view'));
  assert.ok(!el('stockProductionField').classList.contains('hidden-view'));
  assert.ok(el('stockExpiryField').classList.contains('hidden-view'));
  assert.equal(el('fieldProdDate').value, '');
  assert.equal(el('fieldExpDate').value, '');
  set('fieldProdDate', '2026-05-10');
  set('fieldExpDate', '2026-05-09');
  assert.equal(el('fieldExpDate').value, '');
  set('fieldExpDate', '2026-05-11');
  assert.equal(el('fieldExpDate').value, '2026-05-11');
  set('fieldProdDate', '');
  set('fieldExpDate', '');
  assert.equal(el('fieldShelfValue').value, '');
  assert.equal(el('fieldOpenLimit').value, '');
  assert.ok(!el('shelfPresetsBar').classList.contains('hidden-view'));
  assert.ok(Array.from(el('stockShelfPresetOptions').children).every(button => button.getAttribute('aria-pressed') === 'false'));
  assert.ok(!el('openLimitColWrap').classList.contains('hidden-view'));
  set('fieldProdDate', '2026-05-10');
  el('fieldShelfValue').value = '12';
  el('fieldShelfValue').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldExpDate').value, '2027-05-09');
  assert.match(el('stockDateEstimateText').textContent, /到期日期：2027-05-09/);
  set('fieldProdDate', '');
  set('fieldExpDate', '');
  el('fieldShelfValue').value = '';
  el('fieldShelfValue').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.ok(!el('stockPackagingSupplementField').classList.contains('hidden-view'));
  assert.equal(el('fieldSpecLabel').textContent, '款式补充');
  assert.match(el('fieldSpecHelp').textContent, /款式不同/);
  assert.equal(el('fieldNotes').placeholder, '例如：吸水性好、粉尘少、需要搭配垃圾袋');
  assert.ok(el('batchOpeningCard').classList.contains('hidden-view'));
  assert.ok(!el('itemForm').classList.contains('validation-attempted'));
  assert.deepEqual(Array.from(el('quickBrandChips').children, button => button.textContent), ['喵洁', '洁耳']);
  assert.deepEqual(Array.from(el('quickLocationChips').children, button => button.textContent), ['日用品柜']);
  set('fieldBrand', '喵洁');
  el('fieldBrand').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.deepEqual(Array.from(el('quickBrandChips').children, button => button.textContent), ['喵洁', '洁耳']);
  supply.location = '';
  el('fieldLocation').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.ok(el('quickLocationChips').parentElement.classList.contains('hidden-view'));
  supply.location = '日用品柜';
  set('fieldBrand', '');
  assert.notEqual(w.MeowPantry.COVERS.supplies, w.MeowPantry.COVERS.dry);
  const litterCover = w.MeowPantry.getItemCoverSrc({ ...supply, subtype: '猫砂', name: '木制颗粒' });
  const dentalCover = w.MeowPantry.getItemCoverSrc({ ...supply, subtype: '清洁用品', name: '宠物牙膏' });
  assert.equal(litterCover, dentalCover);
  assert.equal(dentalCover, w.MeowPantry.getItemCoverSrc({ ...supply, subtype: '', name: '垃圾袋' }));
  const uploadedSupplyImage = 'data:image/png;base64,custom-supply-photo';
  assert.equal(w.MeowPantry.getItemCoverSrc({ ...supply, name: '猫砂', images: [uploadedSupplyImage] }), uploadedSupplyImage);
  el('modalCatSelector').querySelector('[data-form-cat="dry"]').click();
  assert.equal(el('stockFormDates').nextElementSibling, el('batchOpeningCard'));
  assert.equal(el('batchOpeningCard').nextElementSibling, el('stockFormMore'));
  assert.ok(!el('stockDateRequired').classList.contains('hidden-view'));
  assert.ok(!el('fieldPackagingEnabled').closest('.purchase-packaging-toggle').classList.contains('hidden-view'));
  el('modalCatSelector').querySelector('[data-form-cat="supplies"]').click();
  el('itemForm').requestSubmit();
  assert.ok(el('itemForm').classList.contains('validation-attempted'));
  assert.ok(el('fieldBrand').classList.contains('is-invalid'));
  set('fieldBrand', '新日用品牌');
  set('fieldName', '宠物牙膏');
  el('fieldNetWeight').value = '1';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('itemForm').requestSubmit();
  const savedSupply = state.items.find(item => item.brand === '新日用品牌' && item.name === '宠物牙膏');
  assert.ok(savedSupply);
  assert.equal(savedSupply.prodDate, '');
  assert.equal(savedSupply.expDate, '');
  assert.equal(savedSupply.shelfLifeValue, '');
  state.items = state.items.filter(item => item.id !== savedSupply.id);
  ui.openEditModal(supplyNew.id);
  assert.equal(el('fieldNetWeightUnit').value, '瓶');
  assert.match(el('fieldNetWeightUnit').selectedOptions[0].textContent, /旧单位，请选择容量单位/);
  assert.match(el('toastEl').textContent, /请选择容量单位/);
  ui.closeItemModal();
  ui.openEditModal(supply.id);
  assert.ok(!el('batchOpeningCard').classList.contains('hidden-view'));
  assert.equal(el('fieldOpenedDate').value, today);
  assert.equal(el('openingSubtitle').textContent, '记录开始使用日期');
  assert.ok(el('freshUntilCol').classList.contains('hidden-view'));
  el('fieldOpenLimit').value = '8';
  el('fieldOpenLimit').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('openingSubtitle').textContent, '单独计算开封后使用期限');
  assert.doesNotMatch(el('itemForm').textContent, /保鲜/, '日用品不说保鲜');
  assert.equal(el('stockFormDates').querySelectorAll('.stock-date-star').length, 0, '日用品的日期选填，不标红星');
  assert.ok(!el('freshUntilCol').classList.contains('hidden-view'));
  set('fieldOpenedDate', utils.shiftDaysFromToday(-11));
  assert.equal(el('openedDateError').textContent, '');
  assert.equal(el('openedDateWarning').textContent, '');
  ui.closeItemModal();
  state.catFilter = 'all';
  state.pantryDisplayMode = 'card';
  renderEveryTab();
  {
    const wrapsName = id => {
      const title = w.document.querySelector(`#pantryList .detail-card-photo[data-id="${id}"]`).closest('.detail-card').querySelector('.detail-card-product-title');
      return [title.classList.contains('detail-card-product-title--full'), !!title.parentElement.querySelector('.detail-card-price')];
    };
    const shown = w.document.querySelector('#pantryList .detail-card:not(.supply-detail-card) .detail-card-photo').dataset.id;
    const priced = state.items.find(item => item.id === shown);
    const savedPrice = [priced.price, priced.purchasePackaging];
    priced.purchasePackaging = null;
    priced.price = 25; ui.renderPantry();
    assert.deepEqual(wrapsName(shown), [false, true], 'A priced card keeps the one-line product name');
    priced.price = null; ui.renderPantry();
    assert.deepEqual(wrapsName(shown), [true, false], 'A card without a price shows the full product name');
    [priced.price, priced.purchasePackaging] = savedPrice;
    const savedPlace = [priced.location, priced.batchCode];
    [priced.location, priced.batchCode] = ['置物架', '牛津'];
    ui.renderPantry();
    assert.match(w.document.querySelector(`#pantryList .detail-card-photo[data-id="${shown}"]`).closest('.detail-card')
      .querySelector('.detail-card-location').textContent, /^存放位置 置物架 购入渠道 牛津$/, 'Icons alone separate location and channel');
    [priced.location, priced.batchCode] = savedPlace;
    ui.renderPantry();
  }
  const supplyCard = w.document.querySelector('[data-id="cat-litter"][data-action="consume-one"]').closest('.detail-card');
  assert.match(supplyCard.textContent, /喵洁豆腐猫砂/);
  assert.equal(supplyCard.querySelector('.btn-feed').dataset.action, 'consume-one');
  assert.equal(supplyCard.querySelector('.btn-feed').textContent, '记用完');
  assert.ok(supplyCard.querySelector('.btn-feed').classList.contains('inventory-primary-action'));
  assert.equal(supplyCard.querySelector('.btn-feed use').getAttribute('href'), '#feed-paw');
  assert.match(supplyCard.textContent, /在库 2开封 1/);
  assert.ok(supplyCard.querySelector('.detail-card-photo img'));
  assert.match(supplyCard.querySelector('.detail-card-identity').textContent, /日用品喵洁/);
  assert.equal(supplyCard.querySelector('.detail-card-brand').getAttribute('title'), '喵洁');
  assert.equal(supplyCard.querySelector('.supply-usage-icon'), null);
  assert.equal(supplyCard.querySelector('.detail-card-shelf'), null);
  assert.equal(supplyCard.querySelector('.supply-detail-fresh'), null);
  assert.equal(supplyCard.querySelector('.detail-card-photo-fed'), null);
  assert.match(supplyCard.querySelector('.supply-current-cycle').textContent, /当前这包.*开封.*已用 0天.*预计还能用 20 天/s);
  assert.equal(supplyCard.querySelector('.supply-inventory-dates'), null);
  assert.doesNotMatch(el('dailyQuickFeedBox').textContent, /豆腐猫砂/);
  ui.openFeedModal('');
  ui.closeFeedModal();
  assert.ok(!Array.from(el('feedStockSelect').options, option => option.value).includes(supply.id));
  state.catFilter = 'supplies';
  renderEveryTab();
  assert.equal(el('sortSelect').value, 'supply_days_asc');
  assert.deepEqual(Array.from(el('sortSelect').options).filter(option => !option.hidden).map(option => option.textContent), ['最快用完', '最近入库']);
  const usageRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
  assert.equal(usageRows.length, 3);
  const litterUsage = usageRows.find(row => row.textContent.includes('豆腐猫砂'));
  const wipesUsage = usageRows.find(row => row.textContent.includes('宠物湿巾'));
  const cleanerUsage = usageRows.find(row => row.textContent.includes('洁耳液'));
  assert.match(litterUsage.textContent, /预计还能用 20 天/);
  assert.match(wipesUsage.textContent, /预计还能用 5 天/);
  assert.equal(wipesUsage.querySelectorAll('.detail-card-dates > div').length, 3);
  assert.notEqual(wipesUsage.querySelector('[data-shelf-progress] .progress-bar').style.width, '0%');
  assert.doesNotMatch(cleanerUsage.textContent, /数据不足，暂不估算/);
  assert.equal(cleanerUsage.querySelector('.detail-card-photo-fed'), null);
  assert.equal(cleanerUsage.querySelector('.supply-detail-estimate'), null);
  assert.equal(cleanerUsage.querySelectorAll('.detail-card-dates > div').length, 1);
  assert.equal(cleanerUsage.querySelector('[data-shelf-progress]'), null);
  assert.equal(cleanerUsage.querySelector('.btn-feed'), null);
  assert.ok(cleanerUsage.querySelector('[data-action="item-history"]'));
  cleanerUsage.querySelector('[data-action="card-menu"]').click();
  assert.equal(cleanerUsage.querySelector('[data-action="toggle-open"] .card-overflow-title').textContent, '开封');
  assert.match(cleanerUsage.querySelector('.cat-stock-column--stock').textContent, /^在库 1$/);
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactSupplyRows = Array.from(el('pantryList').querySelectorAll('.compact-stock-card'));
  assert.equal(compactSupplyRows.length, 3);
  assert.ok(compactSupplyRows.every(row => !row.querySelector('[data-action="card-menu"]')));
  const compactLitter = compactSupplyRows.find(row => row.dataset.id === supply.id);
  const compactCleaner = compactSupplyRows.find(row => row.dataset.id === supplyNew.id);
  assert.equal(compactLitter.querySelector('.compact-summary-brand').textContent, '喵洁 · 日用品');
  assert.match(compactLitter.querySelector('.compact-summary-title').textContent, /豆腐猫砂6L/);
  assert.match(compactLitter.querySelector('.compact-summary-stock').textContent, /在库 2包 · 开封 1/);
  assert.doesNotMatch(compactLitter.textContent, /日用品柜/);
  assert.equal(compactLitter.querySelector('.compact-swipe-action').dataset.action, 'consume-one');
  assert.equal(compactCleaner.querySelector('.compact-swipe-action').textContent, '开封');
  assert.equal(compactCleaner.querySelector('.compact-swipe-action').dataset.action, 'toggle-open');
  assert.equal(compactLitter.querySelector('.compact-summary-status'), null);
  compactCleaner.querySelector('.compact-row-main').click();
  el('pantryDetailBody').querySelector('[data-action="item-history"]').click();
  assert.equal(state.historyItemFilter, supplyNew.id);
  ui.closeStockHistoryModal();
  el('pantryDisplayToggle').querySelector('[data-display-mode="card"]').click();
  assert.ok(el('toastEl').classList.contains('toast-box--bottom'));
  const openedSupplyQty = supply.quantity;
  el('pantryList').querySelector('[data-id="cat-litter"][data-action="consume-one"]').click();
  assert.equal(el('confirmTitle').textContent, '确认库存核销？');
  assert.equal(supply.quantity, openedSupplyQty);
  el('confirmCancelBtn').click();
  assert.equal(supply.quantity, openedSupplyQty);
  let cleanerCard = Array.from(el('pantryList').querySelectorAll('.supply-detail-card')).find(row => row.textContent.includes('洁耳液'));
  cleanerCard.querySelector('[data-action="card-menu"]').click();
  cleanerCard.querySelector('[data-action="toggle-open"]').click();
  assert.equal(el('confirmTitle').textContent, '确认记录开封？');
  assert.match(el('confirmMessage').textContent, /未设置开封后使用期限，不计算到期/);
  set('confirmOpenDateInput', yesterday);
  assert.match(el('confirmMessage').textContent, /未设置开封后使用期限，不计算到期/);
  const cleanerLimit = byId(supplyNew.id).openDaysLimit;
  byId(supplyNew.id).openDaysLimit = 8;
  set('confirmOpenDateInput', yesterday);
  assert.match(el('confirmMessage').textContent, /按这个日期计算使用期限/);
  byId(supplyNew.id).openDaysLimit = cleanerLimit;
  set('confirmOpenDateInput', today);
  el('confirmOkBtn').click();
  cleanerCard = Array.from(el('pantryList').querySelectorAll('.supply-detail-card')).find(row => row.textContent.includes('洁耳液'));
  assert.match(cleanerCard.querySelector('.supply-current-cycle').textContent, /当前这瓶.*开封.*已用/);
  assert.doesNotMatch(cleanerCard.textContent, /数据不足，暂不估算/);
  assert.equal(cleanerCard.querySelector('.supply-current-cycle strong'), null);
  assert.equal(cleanerCard.querySelector('.supply-current-cycle .progress-track'), null);
  assert.ok(el('toastEl').classList.contains('toast-box--bottom'));
  domain.recordConsumedUnits(supply, 1, utils.shiftDaysFromToday(5));
  const supplyMetrics = w.MeowPantry.Stats.computeOverviewMetrics(state.items, state.logs);
  assert.equal(supplyMetrics.catStats.supplies.eatenByUnit.包, 1);
  assert.ok(supplyMetrics.catStats.supplies.durationByUnit.包.days > 0);

  const knownSupply = make('autofill-supply', 1, '包', {
    category: 'supplies', brand: '规格测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升'
  });
  state.catFilter = 'supplies';
  reset(knownSupply);
  ui.openAddModal();
  set('fieldUnit', '包');
  set('fieldBrand', '规格测试');
  set('fieldName', '猫砂');
  assert.equal(el('fieldNetWeight').value, '6');
  assert.equal(el('fieldNetWeightUnit').value, '升');
  set('fieldNetWeightUnit', '千克');
  assert.equal(el('fieldNetWeight').value, '');
  assert.equal(el('fieldNetWeightUnit').value, '千克');
  set('fieldNetWeightUnit', '升');
  assert.equal(el('fieldNetWeight').value, '6');
  el('fieldNetWeight').value = '7';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldNetWeightUnit', '千克');
  assert.equal(el('fieldNetWeight').value, '7');
  assert.equal(el('fieldNetWeightUnit').value, '千克');
  ui.closeItemModal();
  state.items.push(make('autofill-other-size', 1, '包', {
    category: 'supplies', brand: '规格测试', name: '猫砂', unit_spec_value: 8, unit_spec_unit: '升'
  }));
  ui.openAddModal();
  set('fieldUnit', '包');
  set('fieldBrand', '规格测试');
  set('fieldName', '猫砂');
  assert.equal(el('fieldNetWeight').value, '', '不同规格的同名商品不应自动选择其中一种');
  assert.equal(el('fieldNetWeight').required, true);
  el('fieldNetWeight').value = '10';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldNetWeightUnit', '升');
  el('itemForm').requestSubmit();
  const savedDifferentSupply = state.items.find(entry => entry.name === '猫砂' && entry.unit_spec_value === 10);
  assert.ok(savedDifferentSupply);
  assert.equal(savedDifferentSupply.unit_spec_unit, '升');

  const batchA = make('supply-batch-a', 1, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    expDate: yesterday, location: '旧柜', batchCode: 'CODE-A', notes: '特殊备注', price: 10
  });
  const batchB = make('supply-batch-b', 2, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    expDate: utils.shiftDaysFromToday(200), location: '新柜', batchCode: 'CODE-B', price: 20,
    isOpened: true, openedDate: utils.shiftDaysFromToday(-2)
  });
  state.catFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  reset(batchA, batchB);
  state.statusFilter = 'expired';
  renderEveryTab();
  let batchRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
  assert.deepEqual(batchRows.map(row => row.dataset.id), ['supply-batch-a']);
  assert.match(batchRows[0].textContent, /旧柜.*CODE-A.*在库 1/);
  assert.doesNotMatch(batchRows[0].textContent, /新柜|在库 3包/);
  assert.match(el('filterResultCountText').textContent, /1批商品/);
  state.statusFilter = 'in_stock';
  for (const query of ['CODE-A', '特殊备注', '6升', '6L']) {
    state.searchQuery = query;
    renderEveryTab();
    batchRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
    assert.equal(batchRows.length, ['6升', '6L'].includes(query) ? 2 : 1);
    assert.ok(batchRows.some(row => row.dataset.id === batchA.id));
  }
  state.searchQuery = '';
  state.pantryHealthFilter = 'opened';
  renderEveryTab();
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.supply-detail-card'), row => row.dataset.id), [batchB.id]);
  state.pantryHealthFilter = '';
  state.catFilter = 'all';
  renderEveryTab();
  batchRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
  assert.deepEqual(batchRows.map(row => row.dataset.id).sort(), [batchA.id, batchB.id]);
  for (const row of batchRows) {
    assert.ok(Array.from(row.querySelectorAll('[data-id]')).every(button => button.dataset.id === row.dataset.id));
  }
  batchRows.find(row => row.dataset.id === batchA.id).querySelector('[data-action="item-history"]').click();
  assert.equal(state.historyItemFilter, batchA.id);
  ui.closeStockHistoryModal();
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactBatches = Array.from(el('pantryList').querySelectorAll('.compact-stock-card'));
  assert.deepEqual(compactBatches.map(row => row.dataset.id).sort(), [batchA.id, batchB.id]);
  assert.doesNotMatch(compactBatches.find(row => row.dataset.id === batchB.id).textContent, /新柜/);
  assert.match(compactBatches.find(row => row.dataset.id === batchA.id).querySelector('.compact-summary-status').textContent, /过期/);
  let supplyCsv = '';
  storage.triggerFileDownload = (_name, content) => { supplyCsv = content; return true; };
  storage.exportItemsCsv();
  storage.triggerFileDownload = originalDownload;
  assert.match(supplyCsv, /"同款猫砂","6L","1"/);

  const bulkArchive = make('supply-bulk-archive', 0, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    consumedCount: 3, lastQuantity: 3, archivedOpenedDate: utils.shiftDaysFromToday(-20), finishedDate: today
  });
  state.catFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  reset(batchB, bulkArchive);
  state.statusFilter = 'empty';
  renderEveryTab();
  assert.doesNotMatch(el('pantryList').textContent, /均每包/);
  const archivedSupplyRow = el('pantryList').querySelector('.redeemed-batch');
  const archivedSupplyMenu = archivedSupplyRow.querySelector('.card-overflow-menu');
  const archivedSupplyTrigger = archivedSupplyRow.querySelector('[data-action="card-menu"]');
  assert.ok(archivedSupplyMenu.classList.contains('hidden-view'));
  assert.equal(archivedSupplyRow.querySelector('.redeemed-batch-edit'), null);
  assert.deepEqual(Array.from(archivedSupplyMenu.querySelectorAll('button'), button => button.textContent), ['编辑', '删除']);
  assert.equal(el('pantryList').querySelector('.redeemed-category').textContent, '日用品');
  assert.equal(el('pantryList').querySelector('.redeemed-brand').textContent, bulkArchive.brand);
  archivedSupplyTrigger.click();
  assert.equal(archivedSupplyTrigger.getAttribute('aria-expanded'), 'true');
  archivedSupplyTrigger.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(archivedSupplyMenu.classList.contains('hidden-view'));
  assert.equal(w.document.activeElement, archivedSupplyTrigger);
  archivedSupplyTrigger.click();
  archivedSupplyMenu.querySelector('[data-action="edit"]').click();
  assert.equal(el('fieldName').value, bulkArchive.name);
  ui.closeItemModal();
  archivedSupplyTrigger.click();
  archivedSupplyMenu.querySelector('[data-action="delete"]').click();
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.ok(byId(bulkArchive.id));
  el('confirmCancelBtn').click();
  assert.ok(byId(bulkArchive.id));
  state.statusFilter = 'all';
  renderEveryTab();
  assert.ok(el('pantryList').querySelector('.archive-card'));
  assert.doesNotMatch(el('pantryList').textContent, /均每包/);

  const previousPageSize = state.pantryPageSize;
  const manySupplyBatches = Array.from({ length: 6 }, (_, index) => make('pagination-' + index, 1, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升'
  }));
  reset(...manySupplyBatches);
  state.pantryPageSize = 5;
  state.pantryPage = 2;
  renderEveryTab();
  assert.equal(el('pantryList').querySelectorAll('.supply-detail-card').length, 1);
  assert.match(el('filterResultCountText').textContent, /6批商品/);
  assert.equal(el('pantryPaginationBar').querySelector('.list-pagination-count').textContent, '2 / 2');
  const pageJump = w.document.querySelector('#pantryPaginationBar .list-pagination-jump select');
  assert.deepEqual(Array.from(pageJump.options, option => option.value), ['1', '2']);
  assert.equal(pageJump.value, '2');
  const pagePopover = el('pageJumpBtn').parentElement.querySelector('.page-popover');
  const choices = () => Array.from(pagePopover.querySelectorAll('.page-popover-grid button'), node => node.textContent);
  el('pageJumpBtn').click();
  assert.deepEqual(choices(), ['1', '2']);
  assert.equal(pagePopover.querySelector('[aria-current]').textContent, '2');
  assert.equal(pagePopover.querySelector('.page-popover-ends'), null);
  el('searchInput').click();
  assert.ok(pagePopover.classList.contains('hidden-view'), 'Clicking outside closes the picker');
  el('pageJumpBtn').click();
  pagePopover.querySelector('[data-page-choice="1"]').click();
  assert.ok(pagePopover.classList.contains('hidden-view'));
  assert.equal(state.pantryPage, 1);
  assert.equal(w.document.querySelector('#pantryPaginationBar .list-pagination-count').textContent, '1 / 2');
  assert.equal(el('pantryList').querySelectorAll('.supply-detail-card').length, 5);
  state.pantryPageSize = 10;
  renderEveryTab();
  assert.ok(pageJump.closest('.list-pagination-jump').classList.contains('hidden-view'), 'One page needs no page picker');
  // more than 25 pages: the grid scrolls and gets first / last shortcuts
  reset(...Array.from({ length: 130 }, (_, index) => make('many-' + index, 1, '包', { category: 'supplies', name: '很多猫砂' })));
  state.pantryPageSize = 5;
  renderEveryTab();
  el('pageJumpBtn').click();
  assert.equal(choices().length, 26);
  assert.deepEqual(Array.from(pagePopover.querySelectorAll('.page-popover-ends button'), node => node.textContent), ['第一页', '最后一页']);
  pagePopover.querySelector('.page-popover-ends button:last-child').click();
  assert.equal(state.pantryPage, 26);
  el('pageSizeBtn').click();
  el('pageSizeBtn').parentElement.querySelector('[data-page-choice="50"]').click();
  assert.equal(state.pantryPageSize, 50);
  assert.equal(state.pantryPage, 1);
  assert.equal(el('pageSizeText').textContent, '50');
  state.pantryPageSize = previousPageSize;
  state.pantryPage = 1;

  const historyEvent = (action, date, order, extra = {}) => ({
    id: 'supply-event-' + order, itemId: batchA.id, category: 'supplies', action, date,
    timestamp: '2026-01-' + String(order).padStart(2, '0') + ' 12:00:00', ...extra
  });
  const open20 = utils.shiftDaysFromToday(-20);
  const open3 = utils.shiftDaysFromToday(-3);
  const usedOne = { beforeQty: 2, afterQty: 1 };
  const supplyEstimate = history => domain.getSupplyUsageEstimates([batchA, batchB], history)[0];
  const correctedHistory = [
    historyEvent('open', open20, 1),
    historyEvent('adjust', today, 2, { deltaText: '开封状态变更', note: '已开封 ' + open20 + ' → 已开封 ' + open3 }),
    historyEvent('consume', today, 3, usedOne)
  ];
  assert.equal(supplyEstimate(correctedHistory).averageCycleDays, 3);
  const reopenedHistory = [
    historyEvent('open', open20, 1),
    historyEvent('unopen', today, 2),
    historyEvent('open', today, 3, { deltaText: '开封状态变更', openingDate: open3 }),
    historyEvent('consume', today, 4, usedOne)
  ];
  assert.equal(supplyEstimate(reopenedHistory).averageCycleDays, 3);
  assert.equal(supplyEstimate([
    historyEvent('create', open20, 1),
    historyEvent('consume', today, 2, usedOne)
  ]).averageCycleDays, null);
  assert.equal(supplyEstimate([
    historyEvent('open', open20, 1),
    historyEvent('consume', today, 2, { beforeQty: 4, afterQty: 1 })
  ]).averageCycleDays, null);
  assert.equal(supplyEstimate([
    historyEvent('create', open20, 1, { note: '新录入库存批次 · 入库时已开封 ' + open3 }),
    historyEvent('consume', today, 2, usedOne)
  ]).averageCycleDays, 3);
  assert.equal(supplyEstimate(correctedHistory.concat([
    historyEvent('adjust', today, 4, { deltaText: '历史批次日期变更' })
  ])).averageCycleDays, null);
  assert.equal(supplyEstimate(correctedHistory.concat([
    historyEvent('revert', today, 4, { revertsHistoryId: 'supply-event-3' })
  ])).averageCycleDays, null);
  const structuredHistory = [
    historyEvent('open', open20, 1),
    historyEvent('adjust', today, 2, { supplyEvent: 'opening_changed', openingDate: open3, deltaText: '新文案' }),
    historyEvent('consume', today, 3, usedOne)
  ];
  assert.equal(supplyEstimate(structuredHistory).averageCycleDays, 3);
  assert.equal(supplyEstimate(structuredHistory.concat([
    historyEvent('adjust', today, 4, { supplyEvent: 'history_dates_changed', deltaText: '新文案' })
  ])).averageCycleDays, null);
  assert.equal(supplyEstimate([
    historyEvent('open', today, 1, { supplyEvent: 'opening_changed', note: '→ 已开封 ' + open3 }),
    historyEvent('consume', today, 2, usedOne)
  ]).averageCycleDays, null);
  const sameSecond = structuredHistory.map(event => ({ ...event, timestamp: '2026-01-01 12:00:00' })).reverse();
  assert.equal(supplyEstimate(sameSecond).averageCycleDays, 3);

  batchA.isOpened = true;
  batchA.openedDate = open3;
  const concurrent = supplyEstimate(correctedHistory);
  assert.equal(concurrent.openedCount, 2);
  assert.equal(concurrent.remainingDays, null);
  assert.equal(domain.getSupplyBatchEstimate(batchA, concurrent).remainingDays, 0);
  assert.equal(domain.getSupplyBatchEstimate(batchB, concurrent).remainingDays, 4);
  reset(batchA, batchB);
  state.stockHistory = correctedHistory;
  state.statsScopeFilter = 'supplies';
  renderEveryTab();
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /多批次同时开封，暂不估算/);

  batchA.openedDate = open20;
  batchB.isOpened = false;
  batchB.openedDate = '';
  reset(batchA, batchB);
  state.catFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  domain.appendStockHistory({ action: 'open', itemId: batchA.id, category: 'supplies', date: open20 });
  ui.openEditModal(batchA.id);
  set('fieldOpenedDate', open3);
  el('itemForm').requestSubmit();
  assert.equal(byId(batchA.id).openedDate, open3);
  assert.equal(state.stockHistory[0].openingDate, open3);
  assert.equal(state.stockHistory[0].supplyEvent, 'opening_changed');
  renderEveryTab();
  el('pantryList').querySelector('[data-action="consume-one"][data-id="supply-batch-a"]').click();
  el('confirmOkBtn').click();
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);
  assert.ok(await save());
  await persisted(s => {
    assert.equal(s.stockHistory.find(entry => entry.deltaText === '开封状态变更').openingDate, open3);
    assert.equal(s.stockHistory.find(entry => entry.deltaText === '开封状态变更').supplyEvent, 'opening_changed');
    assert.equal(domain.getSupplyUsageEstimates(s.items, s.stockHistory)[0].averageCycleDays, 3);
  });
  const parsedOpeningBackup = storage.validateAndParseBackup(JSON.stringify((await backup())));
  assert.ok(parsedOpeningBackup.ok);
  assert.equal(parsedOpeningBackup.stockHistory.find(entry => entry.deltaText === '开封状态变更').openingDate, open3);
  assert.equal(parsedOpeningBackup.stockHistory.find(entry => entry.deltaText === '开封状态变更').supplyEvent, 'opening_changed');
  ui.openEditModal(batchA.id);
  set('fieldOpenedDate', utils.shiftDaysFromToday(-4));
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(state.stockHistory[0].deltaText, '历史批次日期变更');
  assert.equal(state.stockHistory[0].supplyEvent, 'history_dates_changed');
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, null);
  const editedHistoryBackup = (await backup());
  editedHistoryBackup.stockHistory[0].deltaText = '历史日期已编辑';
  assert.ok((await restore(editedHistoryBackup, false)).ok);
  assert.equal(state.stockHistory[0].supplyEvent, 'history_dates_changed');
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, null);

  reset(batchB);
  state.catFilter = 'supplies';
  state.statsScopeFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  domain.appendStockHistory({ action: 'open', itemId: batchB.id, category: 'supplies', date: open3,
    timestamp: '2026-01-01 12:00:00' });
  domain.appendStockHistory({ action: 'consume', itemId: batchB.id, category: 'supplies', date: today,
    timestamp: '2026-01-02 12:00:00', beforeQty: 2, afterQty: 1 });
  while (state.stockHistory.length < 499) {
    domain.appendStockHistory({ action: 'adjust', itemId: 'other', category: 'dry' });
  }
  assert.equal(state.stockHistory.length, 499);
  const historyIds = entries => Array.from(entries, entry => entry.id);
  const idsAt499 = historyIds(state.stockHistory);
  const oldestAt499 = idsAt499.at(-1);
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);
  renderEveryTab();
  assert.doesNotMatch(el('pantryList').querySelector('.supply-detail-card').textContent, /历史可能不完整/);
  assert.doesNotMatch(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /历史可能不完整/);
  ui.openStockHistoryModal('');
  state.historyPage = 9999; // 说明在最后一页
  ui.renderStockHistoryModal();
  assert.match(el('historyRetentionNotice').textContent, /不设条数上限/);
  ui.closeStockHistoryModal();
  domain.appendStockHistory({ action: 'adjust', itemId: 'other', category: 'dry' });
  assert.equal(state.stockHistory.length, 500);
  domain.appendStockHistory({ action: 'adjust', itemId: 'other', category: 'dry' });
  assert.equal(state.stockHistory.length, 501);
  assert.deepEqual(historyIds(state.stockHistory.slice(2)), idsAt499);
  assert.ok(state.stockHistory.some(entry => entry.id === oldestAt499));
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);
  renderEveryTab();
  assert.doesNotMatch(el('pantryList').querySelector('.supply-detail-card').textContent, /数据不足，暂不估算/);
  const expectedHistoryIds = historyIds(state.stockHistory);
  const unlimitedBackup = await backup();
  assert.equal(unlimitedBackup.stockHistory.length, 501);
  assert.deepEqual(historyIds(unlimitedBackup.stockHistory), expectedHistoryIds);
  assert.ok((await restore(unlimitedBackup, false)).ok);
  assert.equal(state.stockHistory.length, 501);
  assert.deepEqual(historyIds(state.stockHistory), expectedHistoryIds);
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);

  renderEveryTab();
  assert.doesNotMatch(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /数据不足/);
  ui.openStockHistoryModal('');
  state.historyPage = 9999; // 说明在最后一页
  ui.renderStockHistoryModal();
  assert.match(el('historyRetentionNotice').textContent, /不设条数上限/);
  state.historySearchQuery = '不存在的记录';
  ui.renderStockHistoryModal();
  assert.match(el('stockHistoryList').textContent, /暂无匹配/);
  assert.ok(el('historyRetentionNotice').classList.contains('hidden-view'), '没有结果时不显示说明');
  ui.closeStockHistoryModal();
  console.log('Supply batch filters, operations, CSV and usage estimates pass');

  const groupedLiters = make('grouped-liters', 1, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升', spec: '无香'
  });
  const groupedMilliliters = make('grouped-milliliters', 2, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6000, unit_spec_unit: '毫升', spec: '无香'
  });
  const groupedScented = make('grouped-scented', 1, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升', spec: '绿茶香'
  });
  const groupedUnspecified = make('grouped-unspecified', 1, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升'
  });
  state.catFilter = 'supplies';
  state.statsScopeFilter = 'supplies';
  reset(groupedLiters, groupedMilliliters, groupedScented, groupedUnspecified);
  state.stockHistory = [
    { id: 'grouped-consume', itemId: groupedMilliliters.id, category: 'supplies', action: 'consume',
      date: utils.shiftDaysFromToday(-2), timestamp: '2026-01-02 12:00:00', beforeQty: 3, afterQty: 2 },
    { id: 'grouped-open', itemId: groupedMilliliters.id, category: 'supplies', action: 'open',
      date: utils.shiftDaysFromToday(-12), timestamp: '2026-01-01 12:00:00' },
    { id: 'scented-open', itemId: groupedScented.id, category: 'supplies', action: 'open',
      date: yesterday, timestamp: '2026-01-01 12:00:00' }
  ];
  const groupedEstimates = domain.getSupplyUsageEstimates(state.items, state.stockHistory);
  assert.equal(groupedEstimates.length, 3);
  assert.equal(groupedEstimates.find(entry => entry.key === domain.getProductGroupKey(groupedLiters)).remainingDays, 30);
  assert.equal(groupedEstimates.find(entry => entry.key === domain.getProductGroupKey(groupedScented)).remainingDays, null);
  renderEveryTab();
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /3种 · 30天/);
  assert.match(el('pantryList').querySelector('.supply-detail-card[data-id="grouped-liters"]').textContent, /6L.*无香/);
  assert.match(el('pantryList').querySelector('.supply-detail-card[data-id="grouped-milliliters"]').textContent, /6,000ml.*无香/);
  ui.openAddModal();
  set('fieldUnit', '包');
  set('fieldBrand', '分组测试');
  set('fieldName', '猫砂');
  set('fieldSpec', '无香');
  assert.equal(el('fieldNetWeight').value, '6');
  assert.equal(el('fieldNetWeightUnit').value, '升');
  set('fieldNetWeightUnit', '毫升');
  assert.equal(el('fieldNetWeight').value, '6000');
  ui.closeItemModal();
  ui.openStockHistoryModal(groupedLiters.id, true);
  assert.match(el('historyCountBadge').textContent, /^共 2 条$/);
  ui.closeStockHistoryModal();
  const groupingBackup = (await backup());
  assert.ok((await restore(groupingBackup, false)).ok);
  assert.equal(byId(groupedLiters.id).unit_spec_unit, '升');
  assert.equal(byId(groupedMilliliters.id).unit_spec_value, 6000);
  assert.equal(byId(groupedMilliliters.id).unit_spec_unit, '毫升');
  assert.equal(byId(groupedScented.id).spec, '绿茶香');
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory).length, 3);
  ui.openEditModal(groupedLiters.id);
  assert.equal(el('fieldSpecLabel').textContent, '款式补充');
  assert.equal(el('fieldSpec').value, '无香');
  set('fieldSpec', '绿茶香');
  el('itemForm').requestSubmit();
  assert.equal(byId(groupedLiters.id).spec, '绿茶香');
  assert.equal(domain.getProductGroupKey(byId(groupedLiters.id)), domain.getProductGroupKey(byId(groupedScented.id)));
  const groupedArchives = [groupedLiters, groupedMilliliters, groupedScented].map(entry => make('archive-' + entry.id, 0, '包', {
    ...entry, id: 'archive-' + entry.id, quantity: 0, sourceBatchId: entry.id, consumedCount: 1, lastQuantity: 1, finishedDate: today
  }));
  reset(...groupedArchives);
  state.statusFilter = 'empty';
  renderEveryTab();
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 2);
  console.log('Supply equivalent units, variants and backup grouping pass');
  state.statsScopeFilter = 'all';
  state.catFilter = 'all';
  state.pantryDisplayMode = 'card';

  const sampleItem = make('sample-integration', 2, '罐', { isSample: true, unit_net_weight_g: 100 });
  const realItem = make('real-integration', 1, '罐', { unit_net_weight_g: 100 });
  state.statsScopeFilter = 'all';
  state.catFilter = 'all';
  reset(sampleItem, realItem);
  feed(sampleItem, '半罐');
  assert.equal(state.logs[0].isSample, true);
  assert.ok(state.stockHistory.every(entry => entry.isSample));
  state.logs.push(domain.sanitizeLog({ id: 'legacy-sample-log', itemId: sampleItem.id, date: today, amount: '1罐' }));
  state.stockHistory.push(domain.sanitizeStockHistoryEntry({ id: 'legacy-sample-history', itemId: sampleItem.id, action: 'open' }));
  await clearSamplesAndWait();
  assert.deepEqual(Array.from(state.items, entry => entry.id), [realItem.id]);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory.length, 0);
  await persisted(s => { assert.equal(s.items.length, 1); assert.equal(s.logs.length, 0); });

  const sampleSupply = make('sample-supply', 5, '包', {
    category: 'supplies', brand: '日用品测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    isSample: true, isOpened: true, openedDate: utils.shiftDaysFromToday(-3)
  });
  const realSupply = make('real-supply', 2, '包', {
    category: 'supplies', brand: '日用品测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    isOpened: true, openedDate: utils.shiftDaysFromToday(-2)
  });
  const sampleSupplyArchive = make('sample-supply-archive', 0, '包', {
    category: 'supplies', brand: '日用品测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    sourceBatchId: sampleSupply.id
  });
  const supplyHistory = (id, itemId, action, date, order, extra = {}) => domain.sanitizeStockHistoryEntry({
    id, itemId, action, category: 'supplies', date,
    timestamp: '2026-01-' + String(order).padStart(2, '0') + ' 12:00:00',
    beforeQty: 3, afterQty: action === 'consume' ? 2 : 3, ...extra
  });
  const legacySampleHistory = [
    supplyHistory('sample-create', sampleSupply.id, 'create', yesterday, 1),
    supplyHistory('sample-open', sampleSupply.id, 'open', utils.shiftDaysFromToday(-30), 1),
    supplyHistory('sample-consume', sampleSupply.id, 'consume', today, 2),
    supplyHistory('sample-shadow-open', sampleSupplyArchive.id, 'open', utils.shiftDaysFromToday(-20), 1),
    supplyHistory('sample-shadow-consume', sampleSupplyArchive.id, 'consume', today, 2)
  ];
  const realSupplyHistory = [
    supplyHistory('real-open', realSupply.id, 'open', utils.shiftDaysFromToday(-10), 1),
    supplyHistory('real-consume', realSupply.id, 'consume', utils.shiftDaysFromToday(-2), 2),
    supplyHistory('flagged-open', realSupply.id, 'open', utils.shiftDaysFromToday(-30), 3, { isSample: true }),
    supplyHistory('flagged-consume', realSupply.id, 'consume', today, 4, { isSample: true })
  ];
  const orphanHistory = supplyHistory('unrelated-orphan', 'missing-item', 'consume', today, 5);
  state.catFilter = 'supplies';
  state.statsScopeFilter = 'supplies';
  reset(sampleSupply);
  state.stockHistory = legacySampleHistory.slice(0, 3);
  renderEveryTab();
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].remainingDays, null);
  assert.match(el('pantryList').querySelector('.supply-detail-card[data-id="sample-supply"]').textContent, /示例库存未计入预测/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /示例库存未计入预测/);
  assert.doesNotMatch(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /最先用完/);

  reset(sampleSupply, sampleSupplyArchive, realSupply);
  state.stockHistory = [...legacySampleHistory, ...realSupplyHistory, orphanHistory];
  const legacySupplyBackup = (await backup());
  legacySupplyBackup.version = 2;
  for (const entry of legacySupplyBackup.stockHistory) {
    if (entry.itemId === sampleSupply.id || entry.itemId === sampleSupplyArchive.id) delete entry.isSample;
  }
  delete legacySupplyBackup.items.find(entry => entry.id === sampleSupplyArchive.id).isSample;
  const legacyArray = storage.validateAndParseBackup(JSON.stringify([sampleSupply, realSupply]));
  assert.ok(legacyArray.ok);
  assert.equal(domain.getSupplyUsageEstimates(legacyArray.items, legacyArray.stockHistory)[0].quantity, 2);
  assert.equal(domain.getSupplyUsageEstimates(legacyArray.items, legacyArray.stockHistory)[0].remainingDays, null);
  assert.ok((await restore(legacySupplyBackup, false)).ok);
  const supplyAfterRestore = domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0];
  assert.equal(supplyAfterRestore.quantity, 2);
  assert.equal(supplyAfterRestore.openedCount, 1);
  assert.equal(supplyAfterRestore.item.id, realSupply.id);
  assert.equal(supplyAfterRestore.averageCycleDays, 8);
  assert.equal(supplyAfterRestore.remainingDays, 14);
  assert.equal(domain.getSupplyBatchEstimate(byId(sampleSupply.id), supplyAfterRestore).latestArrivalDate, yesterday);
  renderEveryTab();
  const restoredSampleCard = el('pantryList').querySelector('.supply-detail-card[data-id="sample-supply"]');
  const restoredRealCard = el('pantryList').querySelector('.supply-detail-card[data-id="real-supply"]');
  assert.match(restoredSampleCard.textContent, /示例库存未计入预测/);
  assert.match(restoredRealCard.textContent, /预计还能用 14 天/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /14天.*示例库存未计入预测/);
  await persisted(s => {
    assert.equal(domain.getSupplyUsageEstimates(s.items, s.stockHistory)[0].remainingDays, 14);
    assert.ok(s.stockHistory.some(entry => entry.id === orphanHistory.id));
  });
  await clearSamplesAndWait();
  assert.deepEqual(Array.from(state.items, entry => entry.id), [realSupply.id]);
  assert.ok(state.stockHistory.some(entry => entry.id === orphanHistory.id));
  assert.ok(state.stockHistory.some(entry => entry.id === 'real-consume'));
  assert.ok(!state.stockHistory.some(entry => entry.itemId === sampleSupply.id || entry.itemId === sampleSupplyArchive.id || entry.isSample));
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].remainingDays, 14);
  await persisted(s => {
    assert.deepEqual(Array.from(s.items, entry => entry.id), [realSupply.id]);
    assert.ok(s.stockHistory.some(entry => entry.id === orphanHistory.id));
  });
  state.catFilter = 'all';
  state.statsScopeFilter = 'all';
  console.log('Sample supplies excluded from forecasts and legacy backup cleanup pass');

  reset(realItem);
  state.settings.unsavedChangesCount = 3;
  state.settings.lastBackupDate = '2020-01-01';
  assert.ok(await save());
  const countBeforeMerge = state.settings.unsavedChangesCount;
  const mergeData = (await backup());
  mergeData.items.push(make('new-import', 1));
  assert.ok((await restore(mergeData)).ok);
  assert.equal(state.settings.unsavedChangesCount, countBeforeMerge + 1);
  assert.equal(state.settings.lastBackupDate, '2020-01-01');
  await persisted(s => assert.equal(s.settings.unsavedChangesCount, countBeforeMerge + 1));
  assert.ok((await restore((await backup()))).ok);
  assert.equal(state.settings.unsavedChangesCount, countBeforeMerge + 1);

  const firstProduct = make('same-product-1', 1, '袋', { category: 'dry', name: '同款' });
  const secondProduct = make('same-product-2', 1, '袋', { category: 'dry', name: '同款' });
  reset(firstProduct, secondProduct, make('other-brand-supply', 1, '袋', { category: 'supplies', brand: '日用品品牌' }));
  assert.match(el('pantryStockSummary').textContent, /口粮 1款 · 1个品牌/);

  const staleOpen = make('stale-open', 1, '罐', {
    expDate: utils.shiftDaysFromToday(200), isOpened: true,
    openedDate: utils.shiftDaysFromToday(-10), openDaysLimit: 3
  });
  reset(staleOpen);
  assert.match(el('feedingExpiredList').textContent, /开封过期 7 天|过期 7 天/);
  el('feedingExpiredList').querySelector('[data-discard-item="stale-open"]').click();
  assert.match(el('confirmMessage').textContent, /丢弃.*不记录喂食/);
  el('confirmCancelBtn').click();
  assert.equal(staleOpen.quantity, 1);

  // The inventory overview always shows all categories, including when old state contains a scope.
  state.statsScopeFilter = 'med';
  renderEveryTab();
  assert.ok(!el('priorityFeedList').parentElement.classList.contains('hidden-view'));
  assert.ok(el('categoryStatsGrid').querySelector('.forecast-tile--can'));
  assert.match(el('feedingExpiredList').textContent, /过期 7 天/);
  assert.doesNotMatch(el('priorityFeedList').textContent, /stale-open/);
  state.statsScopeFilter = 'all';

  const sampleForecast = make('sample-forecast', 2, '罐', { isSample: true, unit_net_weight_g: 100 });
  reset(sampleForecast);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--can').textContent, /示例库存未计入预测/);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days'), null);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-quantity').textContent, '—');

  const openedMix = mixed();
  openedMix.flavors[0].openedDate = today;
  openedMix.flavors[0].openRemainFraction = 0.5;
  reset(openedMix);
  let exportedCsv = '';
  storage.triggerFileDownload = (_name, content) => { exportedCsv = content; return true; };
  storage.exportItemsCsv();
  storage.triggerFileDownload = originalDownload;
  assert.match(exportedCsv, /已开封/);
  assert.match(exportedCsv, new RegExp('鸡：' + today));
  assert.match(exportedCsv, /鸡：余1\/2杯/);

  const wholeOpened = make('whole-open-rollback', 1, '罐');
  reset(wholeOpened);
  feed(wholeOpened, '1罐');
  el('confirmOkBtn').click();
  assert.equal(wholeOpened.quantity, 0);
  undo(state.logs[0]);
  assert.equal(wholeOpened.quantity, 1);
  assert.equal(wholeOpened.isOpened, false);
  await settle();
  await persisted(s => { assert.equal(s.items[0].quantity, 1); assert.equal(s.items[0].isOpened, false); });

  reset(make('older-snapshot', 1));
  assert.ok(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)));
  const snapshotKey = w.MeowPantry.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT;
  const newer = JSON.parse(w.localStorage.getItem(snapshotKey));
  newer.savedAtMs += 1000;
  newer.items = [{ ...make('newer-snapshot', 2), images: undefined }];
  w.localStorage.setItem(snapshotKey, JSON.stringify(newer));
  assert.ok(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)));
  assert.equal(state.items[0].id, 'older-snapshot', 'a compact local copy is never a complete recovery point');

  const analysisBatch = make('analysis-batch-a', 3, '杯', {
    name: '混合餐', unit_net_weight_g: 50, expDate: utils.shiftDaysFromToday(40),
    openDaysLimit: 3, batchCode: '批号A', purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 2, quantity: 2, palatability: 'love',
        openedDate: utils.shiftDaysFromToday(-4), openRemainFraction: 0.5 },
      { id: 'rabbit', name: '蓝莓兔', perPack: 1, quantity: 1, palatability: 'meh' }
    ]
  });
  const analysisBatchB = make('analysis-batch-b', 3, '杯', {
    name: '混合餐', unit_net_weight_g: 50, expDate: utils.shiftDaysFromToday(100),
    batchCode: '批号B', purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 2, quantity: 2, palatability: 'meh' },
      { id: 'rabbit', name: '蓝莓兔', perPack: 1, quantity: 1, palatability: 'ok' }
    ]
  });
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.pantryHealthFilter = '';
  state.pantryDisplayMode = 'card';
  state.statsScopeFilter = 'all';
  state.statsTierTab = 'all';
  state.settings.warnDays = 60;
  reset(analysisBatch, analysisBatchB);
  assert.deepEqual(readSummary()[1], ['1', '共 2件', false]);
  assert.deepEqual(readSummary()[2], ['1', '共 1件', false]);
  el('statCardExpiring').click();
  assert.ok(el('pantryList').querySelector('[data-id="analysis-batch-a"]'));
  state.statusFilter = 'in_stock';
  state.searchQuery = '草莓鸡';
  ui.renderPantry();
  assert.ok(el('pantryList').querySelector('[data-id="analysis-batch-a"]'));
  state.searchQuery = '';
  renderEveryTab();
  const expiredRow = Array.from(el('feedingExpiredList').children).find(row =>
    row.textContent.includes('草莓鸡') && /过期 \d+ 天/.test(row.textContent));
  assert.match(expiredRow.textContent, /草莓鸡开封过期 \d+ 天1杯 · 已开封$/);
  // Sealed units blocked by an expired opened unit stay out of the priority list until it is discarded.
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed="analysis-batch-a"][data-priority-flavor="chicken"]'), null);
  assert.ok(el('feedingExpiredList').querySelector('[data-discard-item="analysis-batch-a"]'));
  const quickButtons = Array.from(el('dailyQuickFeedBox').querySelectorAll('[data-quick-feed-item]'));
  assert.equal(quickButtons.length, 2);
  assert.match(quickButtons.find(button => button.dataset.quickFeedItem === analysisBatch.id).textContent, /批次.*含已过期开封件/);
  assert.notEqual(quickButtons[0].textContent, quickButtons[1].textContent);
  quickButtons.find(button => button.dataset.quickFeedItem === analysisBatch.id).click();
  assert.match(el('feedFlavorSelect').options[1].textContent, /开封已过期，请先处理/);
  assert.doesNotMatch(el('feedFlavorSelect').options[2].textContent, /过期/);
  ui.closeFeedModal();

  const records = w.MeowPantry.Stats.ratingRecords(state.items);
  assert.equal(records.length, 4);
  assert.equal(el('tierTotalEvaluatedBadge').textContent, '已评 4条');
  state.statsTierTab = 'meh';
  w.MeowPantry.Stats.renderStatsView();
  assert.equal(el('palTierCardsList').children.length, 2);
  assert.match(el('palTierCardsList').textContent, /草莓鸡/);
  assert.match(el('palTierCardsList').textContent, /蓝莓兔/);
  assert.match(el('palTierCardsList').textContent, /批次 1/);
  assert.doesNotMatch(el('palTierCardsList').textContent, /批号|购入渠道|到期日期/);
  assert.equal(el('palTierCardsList').querySelectorAll('.palatability-label').length, 2);
  el('palTierTabBar').querySelector('[data-tier-tab="meh"]').click();
  assert.equal(state.statsTierTab, 'all');
  // 同名商品按批次合并：两个批次、两种口味 → 2 行，每行一个「+ 复购」，计数仍按评价条数
  assert.equal(el('palTierCardsList').children.length, 2);
  assert.equal(el('palTierCardsList').querySelectorAll('[data-tier-restock]').length, 2);
  assert.equal(el('palReviewCount').textContent, '4 条');
  assert.ok(el('palTierCardsList').querySelector('[data-pal-toggle][aria-expanded="false"]'));
  assert.match(el('palTierCardsList').textContent, /2 批次/);
  assert.equal(el('palTierCardsList').querySelectorAll('.pal-batch-row').length, 4);
  el('palTierCardsList').querySelector('[data-pal-toggle]').click();
  assert.equal(el('palTierCardsList').querySelector('[data-pal-toggle]').getAttribute('aria-expanded'), 'true');
  assert.equal(el('palTierCardsList').querySelector('.pal-batch-list').hidden, false);
  assert.match(el('palTierCardsList').querySelector('.pal-batch-dates').textContent, /^(生产 \d{4}-\d{2}-\d{2} · )?到期 \d{4}-\d{2}-\d{2}/);
  assert.ok(el('palTierCardsList').querySelector('.palatability-label--prev'));
  assert.ok(el('palTierCardsList').querySelector('.pal-batch-trend'));
  assert.ok(el('statsSubViewPal').querySelector('.filter-result').classList.contains('hidden-view'));
  state.items.push(make('rated-med', 1, '支', { category: 'med', brand: '大宠爱', name: '外驱', palatability: 'love' }));
  el('palTierTabBar').querySelector('[data-tier-tab="love"]').click();
  assert.equal(state.statsTierTab, 'love');
  el('palGroupSwitch').querySelector('[data-pal-group="med"]').click();
  assert.equal(state.statsPalGroup, 'med');
  assert.equal(state.statsTierTab, 'all');
  assert.equal(el('tierTotalEvaluatedBadge').textContent, '已评 5条');
  assert.equal(el('palGroupSwitch').querySelector('[data-pal-group="med"] [data-pal-group-count]').textContent, '1');
  assert.deepEqual(Array.from(el('palTierTabBar').querySelectorAll('[data-tier-label]'), label => label.textContent),
    ['顺利', '需哄喂', '抗拒', '吐了']);
  assert.deepEqual(Array.from(el('palTierTabBar').querySelectorAll('[data-tier-emoji]'), emoji => emoji.textContent),
    ['😊', '🥺', '😣', '🤮']);
  assert.equal(el('palTierTabBar').querySelector('[data-tier-tab="love"] [data-tier-count]').textContent, '1');
  assert.equal(el('palTierCardsList').children.length, 1);
  assert.match(el('palTierCardsList').textContent, /外驱.*大宠爱/);
  assert.equal(el('palTierCardsList').querySelector('.palatability-label').getAttribute('aria-label'), '顺利');
  assert.equal(el('palTierCardsList').querySelector('.palatability-label').textContent, '😊');
  el('palGroupSwitch').querySelector('[data-pal-group="supp"]').click();
  assert.deepEqual(Array.from(el('palTierTabBar').querySelectorAll('[data-tier-label]'), label => label.textContent),
    ['主动吃', '拌粮吃', '需哄喂', '拒食']);
  assert.match(el('palTierCardsList').textContent, /还没有营养品评价记录/);
  el('palGroupSwitch').querySelector('[data-pal-group="food"]').click();
  state.items.pop();
  const shadowRating = make('analysis-shadow', 0, '杯', {
    name: '混合餐', unit_net_weight_g: 50, sourceBatchId: analysisBatch.id,
    palatability: 'love'
  });
  assert.equal(w.MeowPantry.Stats.ratingRecords([analysisBatch, analysisBatchB, shadowRating]).length, 4);

  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactMixed = el('pantryList').querySelector('[data-id="analysis-batch-a"]');
  assert.doesNotMatch(compactMixed.textContent, /😍|😣/);
  const mixedDetail = batchDetail(analysisBatch.id);
  const mixedRatingLabel = mixedDetail.querySelector('.detail-card-palatability').getAttribute('aria-label');
  assert.match(mixedRatingLabel, /草莓鸡：超爱吃/);
  assert.match(mixedRatingLabel, /蓝莓兔：不爱吃/);
  storage.triggerFileDownload = (_name, content) => { exportedCsv = content; return true; };
  storage.exportItemsCsv();
  storage.triggerFileDownload = originalDownload;
  assert.match(exportedCsv, /"50g"/);
  assert.match(exportedCsv, /草莓鸡：超爱吃；蓝莓兔：不爱吃/);
  assert.match(exportedCsv, /草莓鸡：2杯；蓝莓兔：1杯/);

  const staleTimeline = make('timeline-stale', 1, '罐', {
    name: '过期开封', expDate: utils.shiftDaysFromToday(20),
    isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2
  });
  const freshTimeline = make('timeline-fresh', 1, '罐', {
    name: '有效库存', expDate: utils.shiftDaysFromToday(40), unit_net_weight_g: 100
  });
  reset(staleTimeline, freshTimeline);
  assert.match(el('expiryTimelineCountBadge').textContent, new RegExp('^最近 ' + freshTimeline.expDate.slice(0, 4) + '年' + Number(freshTimeline.expDate.slice(5, 7)) + '月'));
  assert.doesNotMatch(el('expiryMonthTimelineList').textContent, /过期开封/);
  const missingWeight = make('missing-weight', 1, '罐', { unit_net_weight_g: null });
  reset(missingWeight);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .fnote-total').textContent, '待补填');
  reset(missingWeight, freshTimeline);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--can .fnote-total').textContent, /共 100g（已换算）/);
  state.brandScopeFilter = 'supplies';
  reset(supply, freshTimeline);
  assert.match(el('brandStatsList').textContent, /喵洁/);
  assert.doesNotMatch(el('brandStatsList').textContent, /测试牌/);
  console.log('Cross-page inventory and rating consistency pass');

  const effectA = make('effect-a', 3, '杯', {
    name: '混合餐', unit_net_weight_g: 50, effectTags: ['肠胃', '自定义营养'],
    isOpened: true, openedDate: today, openRemainFraction: 0.5,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 }
  });
  const effectB = make('effect-b', 2, '杯', {
    name: '混合餐', unit_net_weight_g: 50, effectTags: ['美毛']
  });
  const effectUnknown = make('effect-unknown', 1, '瓶', {
    category: 'supp', name: '营养粉', effectTags: ['肠胃'], isOpened: true, openedDate: today
  });
  reset(effectA, effectB, effectUnknown, make('effect-archived', 0, '瓶', { effectTags: ['仅归档'] }));
  ui.switchTab('stats');
  assert.equal(el('effectReserveCount').textContent, '3 种 · 点徽章看商品');
  const effectButton = name => Array.from(el('effectReserveGrid').querySelectorAll('button'))
    .find(button => button.dataset.effectReserve === name);
  assert.equal(effectButton('仅归档'), undefined);
  assert.equal(effectButton('肠胃').querySelector('.eb-count').textContent, '2');
  assert.equal(effectButton('美毛').querySelector('.eb-count').textContent, '1');
  assert.deepEqual(Array.from(el('effectReserveGrid').querySelectorAll('button'), button => button.dataset.effectReserve), ['肠胃', '美毛', '自定义营养']);
  assert.ok(el('effectReserveList').hidden);
  assert.equal(el('effectReserveHint'), null);
  assert.ok(Array.from(el('effectReserveGrid').querySelectorAll('button')).every(button => button.getAttribute('aria-pressed') === 'false'));
  effectButton('肠胃').click();
  assert.ok(!el('effectReserveList').hidden);
  assert.equal(effectButton('肠胃').getAttribute('aria-pressed'), 'true');
  assert.match(el('effectReserveList').textContent, /混合餐.*4\.5杯/);
  assert.match(el('effectReserveList').textContent, /开封余量未记录，按整件估算/);
  el('effectReserveList').querySelector('[data-effect-product="effect-a"]').click();
  assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
  assert.match(el('pantryDetailBody').textContent, /混合餐/);
  ui.closePantryDetail();
  effectButton('美毛').click();
  assert.equal(effectButton('肠胃').getAttribute('aria-pressed'), 'false');
  assert.equal(el('effectReserveList').querySelectorAll('.effect-product').length, 1);
  assert.match(el('effectReserveList').textContent, /4\.5杯/);
  assert.match(el('effectReserveList').querySelector('.effect-list-head').textContent, /美毛.*共 1款/);
  assert.equal(Array.from(el('effectReserveGrid').querySelectorAll('[aria-pressed="true"]')).length, 1);
  effectButton('美毛').click();
  assert.equal(effectButton('美毛').getAttribute('aria-pressed'), 'false');
  assert.ok(el('effectReserveList').hidden);
  effectButton('美毛').click();
  effectA.quantity = 0;
  effectB.quantity = 0;
  renderEveryTab();
  assert.equal(effectButton('美毛'), undefined);
  assert.equal(effectButton('肠胃').querySelector('.eb-count').textContent, '1');
  assert.equal(effectButton('肠胃').getAttribute('aria-pressed'), 'false');
  assert.ok(el('effectReserveList').hidden);

  reset(make('effect-colors', 1, '袋', { category: 'dry',
    effectTags: ['日常营养', '排毛', '体内驱虫', '美毛', '补水', '泌尿', '清新口气', '自定义一'] }));
  const colorTags = ['日常营养', '排毛', '体内驱虫', '美毛', '补水', '泌尿', '清新口气', '自定义一'];
  const badgeVar = (tag, name) => effectButton(tag).querySelector('.effect-badge').style.getPropertyValue(name);
  const colorsBefore = colorTags.map(tag => badgeVar(tag, '--eff-bg'));
  assert.equal(new Set(colorsBefore.slice(0, 7)).size, 7);
  const accent = badgeVar('排毛', '--eff-col');
  effectButton('排毛').click();
  assert.equal(el('effectReserveList').style.getPropertyValue('--eff-col'), accent);
  byId('effect-colors').effectTags.reverse();
  renderEveryTab();
  assert.deepEqual(colorTags.map(tag => badgeVar(tag, '--eff-bg')), colorsBefore);

  const orderedTags = ['日常营养', '排毛', '美毛', '补水', '泌尿', '清新口气', '体内驱虫', '体外驱虫', '肠胃', '自定义乙', '自定义甲'];
  reset(make('effect-order', 1, '袋', { category: 'dry', effectTags: orderedTags.slice().reverse() }));
  const renderedTags = () => Array.from(el('effectReserveGrid').querySelectorAll('button'), button => button.dataset.effectReserve);
  assert.deepEqual(renderedTags(), orderedTags);
  byId('effect-order').effectTags.reverse();
  renderEveryTab();
  assert.deepEqual(renderedTags(), orderedTags);
  for (const count of [1, 3, 5, 7]) {
    reset(...Array.from({ length: count }, (_, index) => make('effect-list-' + index, index + 1, '袋', {
      category: 'dry', name: '产品' + index, effectTags: ['日常营养']
    })));
    const list = el('effectReserveList');
    effectButton('日常营养').click();
    assert.equal(list.querySelectorAll('.effect-product').length, Math.min(count, 5));
    const all = list.querySelector('[data-effect-all]');
    assert.equal(Boolean(all), count > 5);
    if (all) {
      all.click();
      assert.equal(list.querySelectorAll('.effect-product').length, count);
      assert.match(list.querySelector('[data-effect-all]').textContent, /收起/);
      list.querySelector('[data-effect-all]').click();
      assert.equal(list.querySelectorAll('.effect-product').length, 5);
    }
    effectButton('日常营养').click();
    assert.ok(list.hidden);
  }

  const weightFeed = make('weight-feed', 1, '罐', { unit_net_weight_g: 100 });
  const weightBox = make('weight-box', 1, '杯', { unit_net_weight_g: 50 });
  const weightFreeze = make('weight-freeze', 1, '袋', {
    category: 'freeze', unit_net_weight_g: 100, feedUsageUnit: '块', feedUsagePerItem: 10
  });
  reset(weightFeed, weightBox, weightFreeze);
  const twoDaysAgo = utils.shiftDaysFromToday(-2);
  const threeDaysAgo = utils.shiftDaysFromToday(-3);
  const fourDaysAgo = utils.shiftDaysFromToday(-4);
  state.logs = [
    { id: 'dry-today', date: today, category: 'dry', name: '干粮', amount: '45克' },
    { id: 'quarter-today', date: today, category: 'can', name: '湿粮', itemId: 'weight-feed', amount: '1/4罐', productUnit: '罐', productUnitWeightGrams: 100 },
    { id: 'half-today', date: today, category: 'can', name: '湿粮', itemId: 'weight-feed', amount: '半罐', productUnit: '罐', productUnitWeightGrams: 100 },
    { id: 'dry-yesterday', date: yesterday, category: 'dry', name: '干粮', amount: '30克' },
    { id: 'finish-yesterday', date: yesterday, category: 'can', name: '湿粮', itemId: 'weight-feed', amount: '吃完', deductedUnit: 1 },
    { id: 'dry-two-days', date: twoDaysAgo, category: 'dry', name: '干粮', amount: '20克' },
    { id: 'hint-two-days', date: twoDaysAgo, category: 'can', name: '湿粮', itemId: 'weight-box', amount: '1盒 (约50g)' },
    { id: 'freeze-today', date: today, category: 'freeze', name: '冻干', itemId: 'weight-freeze', amount: '1块', productUnit: '袋', productUnitWeightGrams: 100, productFeedUsageUnit: '块', productFeedUsagePerItem: 10 },
    { id: 'freeze-two-days', date: twoDaysAgo, category: 'freeze', name: '冻干', itemId: 'weight-freeze', amount: '2块', productUnit: '袋', productUnitWeightGrams: 100, productFeedUsageUnit: '块', productFeedUsagePerItem: 10 },
    { id: 'snack-only-day', date: threeDaysAgo, category: 'treat', name: '零食', amount: '3克' },
    { id: 'freeze-unknown', date: threeDaysAgo, category: 'freeze', name: '散装冻干', amount: '2块' },
    { id: 'dry-valid-invalid-day', date: fourDaysAgo, category: 'dry', name: '干粮', amount: '40克' },
    { id: 'unknown-grams', date: fourDaysAgo, category: 'dry', name: '干粮', amount: '一把' },
    { id: 'outside-window', date: utils.shiftDaysFromToday(-30), category: 'dry', name: '干粮', amount: '100克' },
    { id: 'not-food', date: today, category: 'supp', name: '营养品', amount: '100克' }
  ].map(domain.sanitizeLog);
  assert.deepEqual(ui.getFeedingAmount(state.logs.find(log => log.id === 'finish-yesterday')).grams, 100);
  assert.deepEqual(json(ui.getFeedingAmount(state.logs.find(log => log.id === 'hint-two-days'))),
    { primary: '1盒', secondary: '约50g', grams: 50, estimated: true });
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '13');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-dry .pref-summary').textContent,
    '135g·吃4天·日均31.7g');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-can .pref-summary').textContent,
    '225g·吃3天·日均75g');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-freeze .pref-summary').textContent,
    '30g·吃3天·日均15g');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-freeze .pref-pill').textContent.slice(0, 3), '3次·');
  assert.match(el('recent30PrefBox').querySelector('.pref-card.pref-cat-freeze').textContent, /冻干.*weight-freeze/s);
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-treat .pref-summary').textContent,
    '3g·日均0.8g·按4天计');
  state.logs = state.logs.filter(log => log.category !== 'freeze');
  renderEveryTab();
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-freeze'), null);
  assert.equal(el('recent30PrefBox').querySelector('.pref-bar').children.length, 3);
  state.logs = state.logs.filter(log => log.category !== 'dry' || log.id === 'unknown-grams');
  renderEveryTab();
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-dry .pref-summary').textContent,
    '0g·吃1天');
  console.log('Effect reserve and feeding weight summaries pass');

  state.statsScopeFilter = 'all';
  state.brandScopeFilter = 'all';
  const expiredFlavor = make('discard-mixed', 4, '杯', {
    unit_net_weight_g: 50, openDaysLimit: 2,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 },
    flavors: [
      { id: 'old', name: '旧口味', perPack: 3, quantity: 3, openedDate: utils.shiftDaysFromToday(-5), openRemainFraction: 0.5 },
      { id: 'fresh', name: '新口味', perPack: 1, quantity: 1, openedDate: today, openRemainFraction: 0.5 }
    ]
  });
  reset(expiredFlavor);
  assert.match(el('dailyQuickFeedBox').textContent, /快捷投喂/);
  const forecastBeforeDiscard = w.MeowPantry.Forecast.compute(state.items, state.stockHistory, state.settings.dailyFeedGrams, today).can;
  assert.equal(el('priorityFeedList').querySelector('[data-discard-item]'), null);
  // 页面还没刷新、口味已经没了：不能当成「不分口味」继续丢弃
  const { flavors: mixedFlavors, isOpened: mixedOpened, openedDate: mixedDate } = byId('discard-mixed');
  Object.assign(byId('discard-mixed'), { flavors: null, isOpened: true, openedDate: utils.shiftDaysFromToday(-5) });
  el('feedingExpiredList').querySelector('[data-discard-item="discard-mixed"][data-discard-flavor="old"]').click();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.match(el('toastEl').textContent, /库存或效期已变化/);
  Object.assign(byId('discard-mixed'), { flavors: mixedFlavors, isOpened: mixedOpened, openedDate: mixedDate });
  el('feedingExpiredList').querySelector('[data-discard-item="discard-mixed"][data-discard-flavor="old"]').click();
  assert.match(el('confirmMessage').textContent, /旧口味.*已开封/);
  assert.equal(el('confirmDiscardQuantity').readOnly, true);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(expiredFlavor.quantity, 3);
  assert.equal(expiredFlavor.flavors[0].quantity, 2);
  assert.equal(expiredFlavor.flavors[0].openedDate, '');
  assert.equal(expiredFlavor.flavors[1].openedDate, today);
  assert.equal(expiredFlavor.flavors[1].openRemainFraction, 0.5);
  assert.equal(expiredFlavor.discardedCount, 1);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory[0].action, 'discard');
  assert.equal(state.stockHistory[0].note, '过期丢弃 · 口味：旧口味 · 已开封');
  const forecastAfterDiscard = w.MeowPantry.Forecast.compute(state.items, state.stockHistory, state.settings.dailyFeedGrams, today).can;
  assert.equal(forecastAfterDiscard.dailyGrams, forecastBeforeDiscard.dailyGrams);
  assert.equal(forecastAfterDiscard.grams, forecastBeforeDiscard.grams);
  assert.equal(byId('empty_discard-mixed').discardedCount, 1);
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === 'discard-mixed').discardedCount, 1);
    assert.equal(s.stockHistory[0].action, 'discard');
    assert.equal(s.logs.length, 0);
  });
  const discardedBackup = (await backup());
  assert.equal(discardedBackup.items.find(row => row.id === 'discard-mixed').discardedCount, 1);
  assert.equal(discardedBackup.stockHistory[0].action, 'discard');
  assert.ok((await restore(discardedBackup)).ok);

  const expiredSealed = make('discard-sealed', 5, '罐', {
    expDate: yesterday, isOpened: true, openedDate: today, openRemainFraction: 0.5
  });
  reset(expiredSealed);
  const sealedButton = el('feedingExpiredList').querySelector('[data-discard-item="discard-sealed"][data-discard-opened="false"]');
  assert.ok(sealedButton);
  sealedButton.click();
  el('confirmDiscardQuantity').value = '3';
  el('confirmOkBtn').click();
  await settle();
  assert.equal(expiredSealed.quantity, 2);
  assert.equal(expiredSealed.isOpened, true);
  assert.equal(expiredSealed.openedDate, today);
  assert.equal(expiredSealed.openRemainFraction, 0.5);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory[0].action, 'discard');
  assert.equal(card(expiredSealed.id).querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 0罐');
  ui.openEditModal(expiredSealed.id);
  set('fieldNotes', '保留丢弃记录');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId('discard-sealed').discardedCount, 3);
  assert.equal(byId('empty_discard-sealed').discardedCount, 3);

  const sharedDiscard = make('discard-shared', 3, '杯', {
    isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3, seal: 'shared' },
    flavors: [
      { id: 'shared-a', name: '甲', perPack: 2, quantity: 2 },
      { id: 'shared-b', name: '乙', perPack: 1, quantity: 1 }
    ]
  });
  reset(sharedDiscard);
  assert.equal(el('feedingExpiredList').querySelectorAll('[data-discard-item="discard-shared"]').length, 1);
  el('feedingExpiredList').querySelector('[data-discard-item="discard-shared"]').click();
  assert.match(el('confirmMessage').textContent, /整盒丢弃.*甲 2杯、乙 1杯/);
  assert.equal(el('confirmDiscardQuantity').readOnly, true);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(sharedDiscard.quantity, 0);
  assert.deepEqual(Array.from(sharedDiscard.flavors, flavor => flavor.quantity), [0, 0]);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory[0].action, 'discard');
  assert.equal(w.MeowPantry.Stats.computeOverviewMetrics(state.items, state.logs).catStats.can.durationByUnit['杯'], undefined);

  const unopenedDiscard = make('discard-unopened', 1, '罐', { expDate: yesterday });
  reset(unopenedDiscard);
  assert.equal(domain.discardExpiredStock(unopenedDiscard, '', false, 1, today).quantity, 1);
  assert.equal(unopenedDiscard.openedDate, '');
  assert.equal(unopenedDiscard.archivedOpenedDate, '');

  const changedDiscard = make('discard-changed', 2, '罐', { expDate: yesterday });
  reset(changedDiscard);
  el('feedingExpiredList').querySelector('[data-discard-item="discard-changed"]').click();
  changedDiscard.quantity = 1;
  el('confirmOkBtn').click();
  assert.equal(changedDiscard.quantity, 1);
  assert.equal(state.stockHistory.length, 0);
  assert.match(el('toastEl').textContent, /库存已变化/);
  assert.ok(domain.discardExpiredStock(changedDiscard, '', false, 1, utils.shiftDaysFromToday(-10)).error);

  reset();
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="supp"]').click();
  set('fieldSubtype', '液体');
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  assert.ok(el('fieldNetWeightUnit').classList.contains('hidden-view'), '液体固定用 ml');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['30ml', '60ml', '100ml']);
  set('fieldBrand', '规格测试');
  set('fieldName', '磷虾油 15ml');
  set('fieldNetWeight', '15');
  assert.ok(!el('stockNameSpecHint').classList.contains('hidden-view'));
  assert.equal(el('requiredProgressText').textContent, '必填 3/4');
  assert.ok(!el('stockDateMissing').classList.contains('hidden-view'));
  set('fieldProdDate', today);
  assert.equal(el('requiredProgressText').textContent, '必填 4/4');
  el('itemForm').requestSubmit();
  await settle();
  const liquidItem = state.items.find(row => row.name === '磷虾油 15ml');
  assert.ok(liquidItem);
  assert.equal(liquidItem.unit_net_weight_g, null);
  assert.equal(liquidItem.unit_spec_value, 15);
  assert.equal(liquidItem.unit_spec_unit, '毫升');
  assert.match(utils.formatItemSpec(liquidItem), /15ml/);
  assert.notEqual(domain.getProductGroupKey(liquidItem), domain.getProductGroupKey({ ...liquidItem, unit_spec_value: 30 }));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await persisted(s => assert.equal(s.items.find(row => row.id === liquidItem.id).unit_spec_unit, '毫升'));
  ui.openEditModal(liquidItem.id);
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  assert.equal(el('fieldNetWeight').value, '15');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(liquidItem.id).unit_spec_value, 15);
  ui.openRestockModal(byId(liquidItem.id));
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  assert.equal(el('fieldNetWeight').value, '15');
  set('fieldNetWeightUnit', '克');
  assert.equal(el('fieldNetWeight').value, '');
  assert.deepEqual(texts('stockWeightPresetOptions'), [], '按克时不列毫升的规格');
  set('fieldNetWeightUnit', '毫升');
  el('stockWeightPresetOptions').querySelector('[data-preset-weight="30"]').click();
  assert.equal(el('fieldNetWeight').value, '30');
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  ui.closeItemModal();

  const legacyLiquid = make('legacy-liquid', 1, '瓶', { category: 'supp', subtype: '液体', unit_net_weight_g: 15 });
  reset(legacyLiquid);
  ui.openEditModal(legacyLiquid.id);
  assert.equal(el('fieldNetWeightUnit').value, '克');
  assert.equal(el('fieldNetWeight').value, '15');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(legacyLiquid.id).unit_net_weight_g, 15);
  assert.equal(byId(legacyLiquid.id).unit_spec_unit, undefined);
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="med"]').click();
  set('fieldSubtype', '滴剂/液体');
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  set('fieldBrand', '规格测试');
  set('fieldName', '液体药');
  set('fieldNetWeight', '5');
  set('fieldProdDate', today);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(state.items.find(row => row.name === '液体药').unit_spec_unit, '毫升');

  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="med"]').click();
  assert.ok(Array.from(el('fieldNetWeightUnit').options, option => option.value).includes('毫克'));
  set('fieldNetWeightUnit', '毫克');
  set('fieldBrand', '规格测试');
  set('fieldName', '药片');
  set('fieldNetWeight', '125');
  set('fieldProdDate', today);
  el('itemForm').requestSubmit();
  await settle();
  const milligramItem = state.items.find(row => row.name === '药片');
  assert.ok(milligramItem);
  assert.equal(milligramItem.unit_net_weight_g, 0.125);
  assert.equal(milligramItem.unit_spec_value, 125);
  assert.equal(milligramItem.unit_spec_unit, '毫克');
  assert.equal(utils.formatItemSpec(milligramItem), '125mg');
  assert.equal(utils.formatInventoryItemSpec({ ...milligramItem, spec: '0.125g' }), '125mg');
  assert.equal(utils.formatInventoryItemSpec({ ...milligramItem, unit_spec_value: 0.125, unit_net_weight_g: 0.000125 }), '0.125mg');
  assert.equal(domain.getProductGroupKey(milligramItem), domain.getProductGroupKey({ ...milligramItem, unit_spec_unit: '', unit_spec_value: null }));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await persisted(s => assert.equal(s.items.find(row => row.id === milligramItem.id).unit_spec_unit, '毫克'));
  ui.openEditModal(milligramItem.id);
  assert.equal(el('fieldNetWeightUnit').value, '毫克');
  assert.equal(el('fieldNetWeight').value, '125');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(milligramItem.id).unit_net_weight_g, 0.125);
  ui.openRestockModal(byId(milligramItem.id));
  assert.equal(el('fieldNetWeightUnit').value, '毫克');
  assert.equal(el('fieldNetWeight').value, '125');
  ui.closeItemModal();

  const imported = make('restore-imported', 1);
  reset(imported);
  set('dailyFeedDry', '57');
  set('dailyFeedFreeze', '0');
  set('dailyFeedCan', '85');
  await settle();
  const importContent = JSON.stringify((await backup()));
  const existing = make('restore-existing', 1);
  reset(existing);
  state.settings.dailyFeedGrams = { dry: 20, freeze: 10, can: 30 };
  state.settings.defaultCurrency = 'JPY';
  assert.ok(await save());
  async function chooseBackup() {
    const input = el('importJsonInput');
    let markConfirmationOpened;
    const confirmationOpened = new Promise(resolve => { markConfirmationOpened = resolve; });
    const originalOpenConfirm = ui.openConfirm;
    ui.openConfirm = function (...args) {
      const result = originalOpenConfirm.apply(this, args);
      if (String(args[0]).startsWith('导入备份恢复：')) markConfirmationOpened();
      return result;
    };
    let openTimeout;
    Object.defineProperty(input, 'files', { configurable: true, value: [new w.File([importContent], 'backup.json', { type: 'application/json' })] });
    try {
      input.dispatchEvent(new w.Event('change', { bubbles: true }));
      await Promise.race([
        confirmationOpened,
        new Promise((_, reject) => {
          openTimeout = setTimeout(() => reject(new Error('Timed out waiting for backup confirmation to open')), 5000);
        })
      ]);
    } finally {
      clearTimeout(openTimeout);
      ui.openConfirm = originalOpenConfirm;
    }
    await settle();
    await waitForWritable(storage);
    assert.ok(!el('confirmRestoreModeWrap').classList.contains('hidden-view'));
  }
  await chooseBackup();
  el('confirmCancelBtn').click();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.ok(byId('restore-existing'));
  assert.equal(byId('restore-imported'), undefined);
  await chooseBackup();
  assert.ok(w.document.querySelector('[name="confirmRestoreMode"][value="merge"]').checked);
  assert.equal(el('confirmOkBtn').disabled, false, 'backup confirmation is actionable');
  el('confirmOkBtn').click();
  const restoreDeadline = Date.now() + 5000;
  while (Date.now() < restoreDeadline && !byId('restore-imported')) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(byId('restore-existing'));
  assert.ok(byId('restore-imported'));
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 });
  assert.equal(state.settings.defaultCurrency, 'JPY');
  ui.renderSettingsView();
  assert.equal(el('dailyFeedDry').value, '57');
  assert.equal(el('dailyFeedFreeze').value, '0');
  assert.equal(el('dailyFeedCan').value, '85');
  await persisted(s => assert.deepEqual(json(s.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 }));
  const legacySettingsBackup = (await backup());
  // 合并备份：本机以前的日子保留原来的目标；本机没留过的才用备份里的
  {
    const until = utils.shiftDaysFromDate(utils.getFeedingDate(), -1), logs = state.logs;
    const incoming = JSON.parse(JSON.stringify(legacySettingsBackup));
    incoming.settings.pastFeedGrams = [{ until: '2026-01-05', grams: { dry: 33, freeze: 0, can: 0 } }];
    assert.ok((await restore(incoming)).ok);
    assert.deepEqual(json(state.settings.pastFeedGrams), incoming.settings.pastFeedGrams, '目标没变，只带入备份里的');
    state.logs = [{ id: 'past-goal-log', date: '2026-01-06', mealSlot: 'breakfast', category: 'dry', brand: '', name: '猫粮', amount: '50g', note: '' }];
    assert.ok(await save());
    incoming.settings.dailyFeedGrams = { dry: 60, freeze: 0, can: 85 };
    incoming.settings.pastFeedGrams = [{ until: '2026-01-07', grams: { dry: 1, freeze: 1, can: 1 } }];
    assert.ok((await restore(incoming)).ok);
    const kept = [{ until: '2026-01-05', grams: { dry: 33, freeze: 0, can: 0 } }, { until, grams: { dry: 57, freeze: 0, can: 85 } }];
    assert.deepEqual(json(state.settings.pastFeedGrams), kept);
    await persisted(s => assert.deepEqual(json(s.settings.pastFeedGrams), kept));
    assert.deepEqual((await backup()).settings.pastFeedGrams, kept, '备份里也有');
    delete state.settings.pastFeedGrams;
    state.settings.dailyFeedGrams = { dry: 57, freeze: 0, can: 85 };
    state.logs = logs;
    assert.ok(await save());
  }
  delete legacySettingsBackup.settings.dailyFeedGrams;
  assert.ok((await restore(legacySettingsBackup)).ok);
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 });
  legacySettingsBackup.settings.dailyFeedGrams = { can: 42 };
  const countBeforeSettingsMerge = state.settings.unsavedChangesCount;
  assert.ok((await restore(legacySettingsBackup)).ok);
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 42 });
  assert.equal(state.settings.unsavedChangesCount, countBeforeSettingsMerge + 1);
  await persisted(s => assert.deepEqual(json(s.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 42 }));
  legacySettingsBackup.items.push({ name: '缺少 ID', quantity: 1 });
  legacySettingsBackup.settings.dailyFeedGrams.can = 99;
  assert.equal((await restore(legacySettingsBackup)).ok, false);
  assert.equal(state.settings.dailyFeedGrams.can, 42);
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.can, 42));
  legacySettingsBackup.items.pop();
  storage.openIDB = callback => callback(null);
  assert.equal((await restore(legacySettingsBackup)).ok, false);
  storage.openIDB = originalOpen;
  assert.equal(state.settings.dailyFeedGrams.can, 42);
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.can, 42));
  assert.equal(storage.isPhotoReadOnly(), true);
  const beforeRestoreRetry = Object.entries(w.localStorage);
  await new Promise(resolve => storage.loadFromStorage(resolve, { retry: true }));
  assert.equal(storage.isPhotoReadOnly(), false);
  assert.deepEqual(Object.entries(w.localStorage), beforeRestoreRetry);
  reset(existing);
  assert.ok(await save());
  await chooseBackup();
  w.document.querySelector('[name="confirmRestoreMode"][value="replace"]').checked = true;
  const restoreToastIndex = toastHistory.length;
  el('confirmOkBtn').click();
  await waitForToast(restoreToastIndex, /已恢复/);
  await settle();
  assert.equal(byId('restore-existing'), undefined);
  assert.ok(byId('restore-imported'));
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 });
  ui.renderSettingsView();
  assert.equal(el('dailyFeedCan').value, '85');
  assert.ok(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)));
  assert.ok(byId('restore-existing'));
  console.log('Expired discard and explicit backup restore pass');

  const originalCompress = utils.compressImageFile;
  const firstPhoto = testPhoto('first-photo');
  const secondPhoto = testPhoto('second-photo');
  const galleryItem = make('photo-gallery', 3, '杯', { images: [firstPhoto, secondPhoto], unit_net_weight_g: 85 });
  state.catFilter = 'all';
  state.pantryDisplayMode = 'card';
  state.expiryFilter = 'all';
  reset(galleryItem);
  ui.openEditModal(galleryItem.id);
  assert.equal(el('fieldPhotoInput').multiple, true);
  assert.equal(el('formPhotoCount').textContent, '2/6');
  el('formPhotoThumbs').querySelector('[data-photo-cover="1"]').click();
  assert.deepEqual(json(state.formImages), [secondPhoto, firstPhoto]);
  assert.deepEqual(json(galleryItem.images), [firstPhoto, secondPhoto], 'Editing must not mutate saved photos');
  assert.equal(el('formPhotoPreview').src, secondPhoto);
  assert.ok(el('formPhotoThumbs').firstElementChild.classList.contains('is-cover'));
  function choosePhotos(names) {
    const input = el('fieldPhotoInput');
    Object.defineProperty(input, 'files', { configurable: true, value: names.map(name => new w.File(['photo'], name, { type: 'image/jpeg' })) });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  }
  utils.compressImageFile = (file, callback) => callback({ dataUrl: testPhoto(file.name), kb: 10 });
  choosePhotos(['third', 'fourth', 'fifth', 'sixth']);
  assert.equal(el('formPhotoCount').textContent, '6/6');
  assert.equal(el('pickPhotoBtn').disabled, true);
  assert.deepEqual(json(state.formImages).slice(2), ['third', 'fourth', 'fifth', 'sixth'].map(testPhoto));
  choosePhotos(['seventh']);
  assert.match(el('toastEl').textContent, /最多 6 张.*本次未添加/);
  assert.equal(state.formImages.length, 6);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(galleryItem.id).photoIds.length, 6);
  assert.equal((await itemPhotos(w, byId(galleryItem.id)))[0], secondPhoto);
  assert.equal(w.document.querySelector('.detail-card-photo .item-photo-count').textContent, '6');
  const galleryBackup = (await backup());
  assert.deepEqual(galleryBackup.items.find(row => row.id === galleryItem.id).images, (await itemPhotos(w, byId(galleryItem.id))));
  assert.ok((await restore(galleryBackup, false)).ok);
  assert.equal(byId(galleryItem.id).photoIds.length, 6);
  ui.switchTab('settings');
  await persisted(async (s, reopened) => assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === galleryItem.id)),
    galleryBackup.items.find(row => row.id === galleryItem.id).images));
  assert.equal(w.document.getElementById('backupPhotoSize'), null);
  ui.switchTab('pantry');
  ui.openRestockModal(byId(galleryItem.id));
  assert.deepEqual(json(state.formImages), json(w.MeowPantry.getItemImages(byId(galleryItem.id))));
  el('formPhotoThumbs').querySelector('[data-photo-remove="0"]').click();
  assert.equal(byId(galleryItem.id).photoIds.length, 6, 'Restock photo edits must not change the original batch');
  ui.closeItemModal();

  ui.openLightbox(byId(galleryItem.id));
  assert.equal(el('lightboxGallery').querySelectorAll('img').length, 6);
  assert.equal(el('lightboxGallery').querySelector('img').dataset.photoId, byId(galleryItem.id).photoIds[0]);
  assert.equal(el('lightboxDots').children.length, 6);
  Object.defineProperty(el('lightboxGallery'), 'clientWidth', { configurable: true, value: 300 });
  el('lightboxGallery').scrollLeft = 900;
  el('lightboxGallery').dispatchEvent(new w.Event('scroll'));
  assert.equal(el('lightboxDots').children[3].getAttribute('aria-current'), 'true');
  assert.equal(el('lightboxPosition').textContent, '4 / 6');
  ui.closeLightbox();
  assert.equal(el('lightboxGallery').children.length, 0);

  ui.openEditModal(galleryItem.id);
  el('formPhotoThumbs').querySelector('[data-photo-remove="0"]').click();
  assert.equal(el('formPhotoPreview').dataset.photoId, byId(galleryItem.id).photoIds[1]);
  while (state.formImages.length) el('formPhotoThumbs').querySelector('[data-photo-remove="0"]').click();
  assert.equal(el('formPhotoPreview').src, w.MeowPantry.COVERS.can);
  assert.equal(el('formPhotoCount').textContent, '0/6');
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual((await itemPhotos(w, byId(galleryItem.id))), []);
  await persisted(async (s, reopened) => assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === galleryItem.id)), []));
  assert.equal(w.document.querySelector('.detail-card-photo .item-photo-count'), null);
  ui.openLightbox(byId(galleryItem.id));
  assert.equal(el('lightboxGallery').children.length, 1);
  assert.ok(el('lightboxDots').classList.contains('hidden-view'));
  ui.closeLightbox();

  ui.openEditModal(galleryItem.id);
  utils.compressImageFile = (file, callback) => callback(file.name === 'bad' ? null : { dataUrl: firstPhoto, kb: 1 });
  choosePhotos(['good', 'bad']);
  assert.deepEqual(json(state.formImages), [], 'A failed multi-file selection must not partially apply');
  assert.equal(state.photoUploadPending, false);
  assert.match(el('toastEl').textContent, /第 2 张.*失败.*本次未添加/);
  let finishCompression;
  utils.compressImageFile = (_, callback) => { finishCompression = callback; };
  choosePhotos(['slow']);
  assert.equal(el('saveItemBtn').disabled, true);
  ui.closeItemModal();
  ui.openAddModal();
  finishCompression({ dataUrl: firstPhoto, kb: 1 });
  assert.deepEqual(json(state.formImages), [], 'Late compression must not affect a different form session');
  assert.equal(el('saveItemBtn').disabled, false);
  ui.closeItemModal();
  utils.compressImageFile = originalCompress;

  delete byId(galleryItem.id).photoIds;
  byId(galleryItem.id).images = [firstPhoto, secondPhoto];
  await save();
  renderEveryTab();
  w.document.querySelector('[data-action="delete"][data-id="' + galleryItem.id + '"]').click();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId(galleryItem.id), undefined);
  assert.ok(!JSON.stringify((await backup()).items).includes(firstPhoto));
  await persisted(s => assert.ok(!s.items.some(row => row.id === galleryItem.id)));

  const clearedGallery = make('cleared-gallery', 1, '杯', { images: [firstPhoto] });
  const retainedGallery = make('retained-gallery', 1, '杯', { images: [secondPhoto] });
  reset(clearedGallery, retainedGallery);
  assert.ok(await save());
  const beforeUnavailableSave = w.localStorage.getItem(keys.LOCAL_STATE);
  delete clearedGallery.photoIds;
  clearedGallery.images = [];
  const failureDb = await new Promise(resolve => originalOpen(resolve));
  const originalTransaction = failureDb.transaction;
  failureDb.transaction = function (...args) {
    if (args[1] === 'readwrite') throw new w.DOMException('Simulated unavailable database', 'InvalidStateError');
    return originalTransaction.apply(this, args);
  };
  w.Storage.prototype.setItem = function (key, value) {
    if (key === keys.LOCAL_STATE && JSON.parse(value).items.some(row => row.images && row.images.length)) {
      throw new w.DOMException('Simulated quota', 'QuotaExceededError');
    }
    return originalSetItem.call(this, key, value);
  };
  try {
    const failedSave = await save();
    assert.equal(failedSave, false);
    assert.equal(w.localStorage.getItem(keys.LOCAL_STATE), beforeUnavailableSave,
      'an unavailable IndexedDB must not overwrite the complete local copy');
  } finally {
    failureDb.transaction = originalTransaction;
    w.Storage.prototype.setItem = originalSetItem;
  }
  assert.equal(await save(), false, 'restoring availability alone must not release protection');
  await new Promise(resolve => storage.rereadAfterConfirmation(resolve));
  assert.equal(storage.isPhotoReadOnly(), false);
  assert.equal(w.localStorage.getItem(keys.LOCAL_STATE), beforeUnavailableSave, 'rereading does not save pending edits');
  assert.deepEqual(await itemPhotos(w, byId(clearedGallery.id)), [firstPhoto]);
  delete byId(clearedGallery.id).photoIds;
  byId(clearedGallery.id).images = [];
  assert.equal(await save(), true, 'the photo deletion can be saved after IndexedDB is readable');
  await persisted(async (s, reopened) => {
    assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === clearedGallery.id)), [], 'Cleared photos must not return from older IDB data');
    assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === retainedGallery.id)), [secondPhoto]);
  });
  console.log('Multi-photo forms, galleries, backups, cancellation and deletion pass');

  // Isolate later tests from the preceding local copy.
  w.localStorage.removeItem(keys.LOCAL_STATE);
  await new Promise(resolve => storage.loadFromStorage(resolve));
  reset();
  state.catFilter = 'all';
  ui.openAddModal();
  set('fieldBrand', '效期测试');
  set('fieldName', '年保质期');
  set('fieldNetWeight', '1000');
  assert.equal(el('stockShelfField').querySelector('select'), null, '保质期只按月填，不用选单位');
  assert.equal(el('stockShelfField').querySelector('.stock-form-suffix > span').textContent, '个月');
  set('fieldShelfValue', '12');
  set('fieldProdDate', '2026-01-01');
  assert.equal(el('fieldExpDate').value, '2026-12-31');
  assert.ok(!el('stockDateEstimateBadge').classList.contains('hidden-view'));
  el('stockDateMode').querySelector('[data-stock-date="expiry"]').click();
  assert.ok(!el('fieldExpDateEstimate').classList.contains('hidden-view'));
  set('fieldExpDate', '2027-01-01');
  assert.ok(el('fieldExpDateEstimate').classList.contains('hidden-view'));
  el('stockDateMode').querySelector('[data-stock-date="production"]').click();
  set('fieldProdDate', '2026-01-02');
  set('fieldShelfValue', '24');
  assert.equal(el('fieldExpDate').value, '2027-01-01');
  el('itemForm').requestSubmit();
  await settle();
  const manualExpiry = state.items.find(row => row.name === '年保质期');
  assert.equal(manualExpiry.expDate, '2027-01-01');
  assert.equal(manualExpiry.shelfLifeUnit, 'months');
  assert.equal(manualExpiry.shelfLifeValue, 24);
  assert.ok(!Object.keys(manualExpiry).some(key => /expiry.*source|expDate.*source/i.test(key)));
  ui.openEditModal(manualExpiry.id);
  assert.ok(el('fieldExpDateEstimate').classList.contains('hidden-view'));
  set('fieldNotes', '不改变到期日期');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(manualExpiry.id).expDate, '2027-01-01');
  assert.ok(await save());
  await persisted(s => assert.equal(s.items.find(row => row.id === manualExpiry.id).expDate, '2027-01-01'));
  assert.equal(storage.validateAndParseBackup(JSON.stringify((await backup()))).items.find(row => row.id === manualExpiry.id).expDate, '2027-01-01');

  ui.openAddModal();
  set('fieldBrand', '效期测试');
  set('fieldName', '自动日期');
  set('fieldNetWeight', '1000');
  set('fieldShelfValue', '12');
  set('fieldProdDate', '2026-01-01');
  assert.equal(el('fieldExpDate').value, '2026-12-31');
  el('itemForm').requestSubmit();
  await settle();
  const computedExpiry = state.items.find(row => row.name === '自动日期');
  assert.equal(computedExpiry.expDate, '2026-12-31');
  ui.openEditModal(computedExpiry.id);
  assert.ok(el('fieldExpDateEstimate').classList.contains('hidden-view'));
  ui.closeItemModal();
  const legacyDate = make('legacy-date', 1, '袋', {
    category: 'dry', unit_net_weight_g: 1000, prodDate: '2026-01-01',
    shelfLifeValue: 12, shelfLifeUnit: 'months', expDate: '2027-01-01'
  });
  reset(legacyDate);
  ui.openEditModal(legacyDate.id);
  set('fieldNotes', '历史日期不变');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(legacyDate.id).expDate, '2027-01-01');
  const legacyDays = make('legacy-days', 1, '袋', { category: 'dry', unit_net_weight_g: 1000, prodDate: '2026-01-01', shelfLifeValue: 90, shelfLifeUnit: 'days', expDate: '2026-04-01' });
  reset(legacyDays);
  ui.openEditModal(legacyDays.id);
  const shelfUnit = () => el('stockShelfField').querySelector('.stock-form-suffix > span').textContent;
  assert.equal(shelfUnit(), '天', '以前按天存的照原样显示');
  set('fieldNotes', '按天的不变');
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual([byId(legacyDays.id).shelfLifeValue, byId(legacyDays.id).shelfLifeUnit, byId(legacyDays.id).expDate], [90, 'days', '2026-04-01']);
  ui.openEditModal(legacyDays.id);
  el('stockShelfPresetOptions').querySelector('[data-preset-months="12"]').click();
  assert.deepEqual([shelfUnit(), el('fieldShelfUnit').value], ['个月', 'months'], '点常用保质期就换成按月');
  ui.closeItemModal();

  const originalToday = utils.getTodayStr;
  const originalLocalToday = utils.getLocalTodayStr;
  utils.getTodayStr = () => '2026-12-30';
  utils.getLocalTodayStr = () => '2026-12-31';
  const deadlineItem = make('local-deadline', 1, '袋', {
    category: 'dry', prodDate: '2026-01-01', expDate: '2026-12-31', unit_net_weight_g: 1000
  });
  reset(deadlineItem);
  assert.equal(domain.evaluateItem(deadlineItem).expDays, 0);
  assert.equal(domain.evaluateItem(deadlineItem).status, 'expiring');
  assert.match(card(deadlineItem.id).textContent, /剩0天/);
  assert.equal(card(deadlineItem.id).querySelector('[data-shelf-progress]').getAttribute('aria-label'), '保质期剩余 0.0%');
  assert.match(el('expiryMonthTimelineList').textContent, /local-deadline/);
  assert.ok(el('feedingExpiredGroup').classList.contains('hidden-view'));
  utils.getLocalTodayStr = () => '2027-01-01';
  renderEveryTab();
  assert.equal(domain.evaluateItem(deadlineItem).status, 'expired');
  assert.match(el('feedingExpiredList').textContent, /local-deadline/);
  assert.doesNotMatch(el('expiryMonthTimelineList').textContent, /local-deadline/);
  utils.getTodayStr = originalToday;
  utils.getLocalTodayStr = originalLocalToday;
  console.log('Inclusive shelf life, manual dates and local expiry status pass');

  const unitDry = make('unit-dry', 2, '袋', { category: 'dry', unit_net_weight_g: 1000, openDaysLimit: 45 });
  const unitWet = make('unit-wet', 2, '罐', { unit_net_weight_g: 100, openDaysLimit: 3 });
  const unitFreeze = make('unit-freeze', 2, '袋', {
    category: 'freeze', subtype: '零食冻干', feedUsageUnit: '块', feedUsagePerItem: 10, unit_net_weight_g: 100
  });
  reset(unitDry, unitWet, unitFreeze);
  ui.switchTab('daily');
  el('dailyQuickFeedBox').querySelector('[data-quick-feed-item="unit-dry"]').click();
  assert.equal(el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').getAttribute('aria-pressed'), 'true', '猫粮在「勺 | g」里选着 g');
  set('feedAmountInput', '15');
  assert.equal(el('feedDeductStock').checked, true);
  assert.match(el('feedSplitAutoInfo').textContent, /扣15g/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].amount, '15g');
  assert.ok(Math.abs(unitDry.openRemainFraction - 0.985) < 1e-10);
  assert.equal(ui.getFeedingAmount(state.logs[0]).grams, 15);
  assert.match(el('dailyFeedTimeline').textContent, /15g/);
  assert.match(el('dailyTotals').textContent, /15/);
  ui.switchTab('stats');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-dry .pref-summary').textContent,
    '15g·吃1天·日均15g');
  ui.switchTab('daily');
  assert.ok(state.stockHistory.length > 0);
  await settle();
  el('toastEl').querySelector('button').click();
  assert.equal(state.logs.length, 0);
  assert.equal(unitDry.openRemainFraction, 0);
  assert.equal(unitDry.quantity, 2);

  ui.openFeedModal(unitDry.id, today);
  el('feedDeductStock').click();
  set('feedAmountInput', '1/2');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '1/4克');
  set('feedStockSelect', unitWet.id);
  assert.equal(el('feedAmountUnitSwitch').classList.contains('hidden-view'), false);
  assert.equal(el('feedAmountUnitSwitch').querySelector('[data-feed-unit="can"]').getAttribute('aria-pressed'), 'true');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '1/2');
  set('feedStockSelect', unitFreeze.id);
  assert.equal(el('feedAmountDefaultUnit').textContent, '默认：块');
  set('feedAmountInput', '1.5');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '2g');
  set('feedStockSelect', unitWet.id);
  el('feedPortionChips').querySelector('[data-frac="0.5"]').click();
  assert.equal(el('feedAmountInput').value, '半罐（约50g）');
  ui.closeFeedModal();
  // 没写单位的按默认单位记下来
  for (const [item, typed, saved] of [[unitDry, '1/2', '0.5g'], [unitDry, '1/4克', '0.25克'], [unitWet, '1/2', '1/2罐'],
    [unitWet, '半罐（约50g）', '半罐'], [unitFreeze, '1.5', '1.5块'], [unitFreeze, '2g', '2g']]) {
    ui.openFeedModal(item.id, today);
    set('feedAmountInput', typed);
    if (el('feedDeductStock').checked) el('feedDeductStock').click();
    if (el('feedAutoOpen').checked) el('feedAutoOpen').click();
    const logsBefore = state.logs;
    state.logs = [];
    el('feedForm').requestSubmit();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
    assert.equal(state.logs[0]?.amount, saved, typed);
    state.logs = logsBefore;
  }

  ui.openFeedModal('', today, true);
  set('feedStockSelect', '__unstocked__');
  set('feedNameInput', '自制鲜食');
  assert.ok(el('feedAmountDefaultUnit').classList.contains('hidden-view'));
  for (const [amount, error] of [['12', /请选择或输入投喂单位/], ['0', /大于 0/],
    ['-1克', /有效的正数份量/], ['1/0罐', /大于 0/], ['2胡椒', /有效的投喂单位/]]) {
    set('feedAmountInput', amount);
    el('feedForm').requestSubmit();
    assert.equal(state.logs.length, 0);
    assert.match(el('feedAmountError').textContent, error);
  }
  set('feedAmountInput', '');
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 0);
  assert.match(el('feedAmountError').textContent, /请填写/);
  set('feedAmountInput', '1.5罐');
  assert.match(el('feedAmountHint').textContent, /无法换算为克数/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].amount, '1.5罐');
  assert.equal(ui.getFeedingAmount(state.logs[0]).grams, null);
  await settle();

  const alternateUnitMix = mixed();
  reset(alternateUnitMix);
  ui.openFeedModal(alternateUnitMix.id, today);
  set('feedFlavorSelect', 'chicken');
  set('feedAmountInput', '2支');
  assert.equal(el('feedDeductStock').checked, false);
  assert.match(el('feedAmountHint').textContent, /无法换算为克数.*无法换算库存扣减量/);
  if (el('feedAutoOpen').checked) el('feedAutoOpen').click();
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].amount, '2支');
  assert.equal(state.logs[0].deductedFrac, 0);
  assert.equal(alternateUnitMix.quantity, 2);
  await settle();

  reset(unitDry);
  ui.openFeedModal(unitDry.id, today);
  set('feedAmountInput', '12');
  el('feedForm').requestSubmit();
  const historicalUnitless = state.logs[0];
  historicalUnitless.amount = '12';
  const remainingAfterDeduction = unitDry.openRemainFraction;
  assert.equal(ui.getFeedingAmount(historicalUnitless).grams, null);
  assert.equal(ui.getFeedingAmount({ ...historicalUnitless, amount: '1/2' }).grams, null);
  ui.openFeedModal(unitDry.id, today);
  assert.ok(el('chipLastPortion').classList.contains('hidden-view'));
  assert.equal(el('feedAmountInput').value, '40g');
  ui.openEditFeedModal(historicalUnitless.id);
  el('feedForm').requestSubmit();
  assert.match(el('feedAmountError').textContent, /请选择或输入投喂单位/);
  assert.equal(historicalUnitless.amount, '12');
  assert.equal(unitDry.openRemainFraction, remainingAfterDeduction);
  set('feedAmountInput', '12克');
  el('feedForm').requestSubmit();
  assert.equal(historicalUnitless.amount, '12克');
  assert.equal(unitDry.openRemainFraction, remainingAfterDeduction);
  assert.equal(state.logs.length, 1);
  // 编辑时只填数字，沿用原来的单位；不沿用千克。
  for (const [recorded, typed, expected, label] of [['12g', '20', '20g', 'g'], ['1袋', '2', '2袋', '袋'], ['1kg', '50', '50g', 'g']]) {
    historicalUnitless.amount = recorded;
    ui.openEditFeedModal(historicalUnitless.id);
    assert.equal(el('feedAmountDefaultUnit').textContent, '默认：' + label);
    set('feedAmountInput', typed);
    el('feedForm').requestSubmit();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
    assert.equal(historicalUnitless.amount, expected, recorded + ' → ' + typed);
  }
  // 编辑过的单位不会带到下一条新记录。
  historicalUnitless.amount = '1袋';
  ui.openEditFeedModal(historicalUnitless.id);
  ui.closeFeedModal();
  ui.openFeedModal(unitDry.id, today);
  assert.equal(el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  historicalUnitless.amount = '0';
  ui.openEditFeedModal(historicalUnitless.id);
  set('feedAmountInput', '2');
  el('feedForm').requestSubmit();
  assert.match(el('feedAmountError').textContent, /请选择或输入投喂单位/);
  assert.equal(historicalUnitless.amount, '0');
  set('feedAmountInput', '2克');
  el('feedForm').requestSubmit();
  assert.equal(historicalUnitless.amount, '2克');
  assert.equal(unitDry.openRemainFraction, remainingAfterDeduction);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await settle();

  reset(unitWet);
  ui.openFeedModal(unitWet.id, today);
  set('feedAmountInput', '4');
  assert.equal(el('feedDeductStock').checked, false);
  assert.match(el('feedSplitAutoInfo').textContent, /超过单件容量|库存不足/);
  assert.equal(unitWet.quantity, 2);
  ui.closeFeedModal();
  await settle();
  console.log('Feeding amount units, validation, stock and historical records pass');
  await settle();
  await settle();

  const protectedFeed = make('protected-feed', 2, '袋', { name: '防误触猫粮', unit_net_weight_g: 1000 });
  reset(protectedFeed);
  state.selectedLogDate = yesterday;
  const oldMeal = log('old-meal-slot', { date: yesterday, category: 'dry', name: '旧午饭', amount: '10g',
    mealSlot: 'lunch', fedAt: yesterday + 'T15:00' });
  const oldMissingMeal = log('old-missing-slot', { date: yesterday, category: 'dry', name: '旧无餐次', amount: '10g',
    fedAt: yesterday + 'T14:00' });
  delete oldMissingMeal.mealSlot;
  const afternoonMeal = log('new-afternoon-slot', { date: yesterday, category: 'dry', name: '下午食品', amount: '10g',
    mealSlot: 'afternoon', fedAt: yesterday + 'T16:00' });
  state.logs = [oldMeal, oldMissingMeal, afternoonMeal];
  const mealsBeforeRender = JSON.stringify(state.logs);
  ui.renderDailyView();
  const mealLabels = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-slot'), node => node.textContent);
  assert.deepEqual(mealLabels, ['其他', '中午', '下午']);
  assert.equal(el('dailyFeedTimeline').querySelectorAll('.daily-record')[2].dataset.slot, 'afternoon');
  assert.match(el('dailyTotalCountBadge').textContent, /喂食 3次/);
  assert.equal(JSON.stringify(state.logs), mealsBeforeRender, 'viewing old records does not assign or migrate meal slots');
  const mealRoundTrip = storage.validateAndParseBackup(JSON.stringify((await backup())));
  assert.deepEqual(Array.from(mealRoundTrip.logs, row => row.mealSlot), ['lunch', 'other', 'afternoon']);
  const originalMealDownload = storage.triggerFileDownload;
  let mealCsv = '';
  storage.triggerFileDownload = (_name, text) => { mealCsv = text; return true; };
  try { assert.equal(storage.exportLogsCsv(), true); } finally { storage.triggerFileDownload = originalMealDownload; }
  assert.match(mealCsv, /下午/);
  assert.match(mealCsv, /午饭/);

  ui.openEditFeedModal(oldMeal.id);
  set('feedActualTime', yesterday + 'T14:00');
  assert.equal(el('feedMealSlot').value, 'lunch', 'editing an existing time does not change its meal');
  el('feedMealChoices').querySelector('[data-meal-slot="afternoon"]').click();
  assert.equal(el('feedMealSlot').value, 'afternoon', 'afternoon is selectable when editing');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs.find(row => row.id === oldMeal.id).mealSlot, 'afternoon');
  ui.closeFeedModal();

  ui.openFeedModal(protectedFeed.id, today);
  assert.deepEqual(Array.from(el('feedMealChoices').querySelectorAll('[data-meal-slot]'), node => node.dataset.mealSlot),
    ['breakfast', 'lunch', 'afternoon', 'dinner', 'late_night', 'snack', 'care']);
  for (const [time, expected] of [
    ['01:59', 'late_night'], ['02:00', 'breakfast'], ['10:59', 'breakfast'], ['11:00', 'lunch'],
    ['13:59', 'lunch'], ['14:00', 'afternoon'], ['17:59', 'afternoon'], ['18:00', 'dinner'],
    ['20:59', 'dinner'], ['21:00', 'late_night']
  ]) {
    set('feedActualTime', today + 'T' + time);
    assert.equal(el('feedMealSlot').value, expected, 'new feeding time ' + time);
  }
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  set('feedActualTime', today + 'T14:00');
  assert.equal(el('feedMealSlot').value, 'care', 'care remains selected when the time changes');
  ui.closeFeedModal();

  reset(protectedFeed);
  state.settings.dailyFeedGrams.can = 200;
  ui.openFeedModal(protectedFeed.id, today);
  set('feedActualTime', today + 'T01:22');
  assert.equal(el('feedMealSlot').value, 'late_night', '01:22 automatically selects late night');
  assert.ok(!el('feedAttribution').classList.contains('hidden-view'));
  el('feedAttributionChange').click();
  assert.ok(el('feedAttribution').classList.contains('is-choosing'));
  assert.ok(!el('feedAttributionChoices').classList.contains('hidden-view'));
  assert.ok(!el('feedAttributionSummary').classList.contains('hidden-view'));
  el('feedAttributionChoices').querySelector('[aria-pressed="true"]').click();
  assert.ok(!el('feedAttribution').classList.contains('is-choosing'));
  assert.ok(el('feedAttributionChoices').classList.contains('hidden-view'));
  el('feedMealChoices').querySelector('[data-meal-slot="snack"]').click();
  set('feedActualTime', today + 'T09:58');
  assert.equal(el('feedMealSlot').value, 'snack', 'manual meal selection survives later time changes');
  ui.closeFeedModal();
  ui.openFeedModal(protectedFeed.id, today);
  el('feedLogEditId').value = '';
  assert.equal(el('feedLogEditId').value, '');
  set('feedAmountInput', '10g');
  assert.equal(el('feedLogEditId').value, '');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 1);

  ui.openFeedModal(protectedFeed.id, today);
  set('feedAmountInput', '10g');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 1, 'double submit while confirming creates no duplicate');
  assert.ok(el('saveFeedBtn').disabled);
  assert.match(el('confirmFacts').textContent, /和上一条相同.*5分钟以内/);
  el('confirmCancelBtn').click();
  assert.ok(!el('saveFeedBtn').disabled);

  set('feedAmountInput', '30g');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /这次份量.*平时约/);
  el('confirmCancelBtn').click();
  state.settings.dailyFeedGrams.can = 15;
  set('feedAmountInput', '10g');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /当天.*总量.*目标/);
  el('confirmCancelBtn').click();
  set('feedActualTime', utils.shiftDaysFromDate(today, 1) + 'T12:00');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /喂食时间.*晚于现在/);
  el('confirmCancelBtn').click();
  ui.closeFeedModal();
  console.log('Feeding risk confirmation and submit lock pass');

  const openingUndo = make('opening-only-undo', 2, '袋', {
    name: '草原盛宴超长食品名称用于提示省略检查', unit_net_weight_g: 1000, openDaysLimit: 4
  });
  reset(openingUndo);
  state.settings.dailyFeedGrams.can = 200;
  ui.openFeedModal(openingUndo.id, today);
  set('feedAmountInput', '12g');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  assert.ok(el('feedAutoOpen').checked);
  el('feedForm').requestSubmit();
  await settle();
  assert.ok(openingUndo.isOpened);
  assert.equal(el('toastEl').querySelector('.toast-box__copy').textContent,
    '已记录 草原盛宴超长食品名称用于提示省略检查 12g');
  assert.equal(el('toastEl').querySelector('button').textContent, '撤销');
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(state.logs.length, 0);
  assert.equal(openingUndo.isOpened, false);
  assert.equal(openingUndo.openRemainFraction, 0);
  assert.equal(state.stockHistory.length, 0);
  assert.equal(el('toastEl').textContent, '已撤销');
  console.log('Opening-only feed undo and compact toast pass');

  // ---- 默认餐次：主食冻干是正餐 ----
  const now = utils.getCurrentMealSlot();
  assert.notEqual(now, 'snack');
  for (const [category, subtype, slot] of [
    ['freeze', '主食冻干', now], ['freeze', '', now], ['freeze', '零食冻干', 'snack'], ['freeze', '冻干粉末', 'snack'],
    ['treat', '猫条', 'snack'], ['dry', '', now], ['can', '罐头', now]
  ]) {
    const food = make('meal-slot', 2, '袋', { category, subtype, unit_net_weight_g: 100 });
    reset(food);
    ui.openFeedModal(food.id, today);
    assert.equal(el('feedMealSlot').value, slot, category + ':' + subtype);
    ui.closeFeedModal();
  }

  // ---- 组合包装内包装 / 编辑总数 ----
  reset();
  ui.openAddModal();
  await settle();
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  assert.equal(el('fieldUnit').value, '罐');
  assert.ok(![...el('fieldUnit').options].some(option => option.value === ''));
  el('fieldPackagingEnabled').click();
  assert.equal(el('fieldUnit').value, '罐');
  assert.equal(el('purchasePackagingPreview').textContent, '');
  assert.equal(el('fieldPackSize').value, '', '每盒件数不预填');
  assert.equal(el('fieldQty').value, '');
  assert.match(el('stockFormMissingList').textContent, /每盒件数/);
  assert.ok(!/组合包装/.test(el('stockFormMissingList').textContent));
  set('fieldSubtype', '餐盒');
  assert.equal(el('fieldPackOuterUnit').value, '盒', '餐盒默认一盒几杯');
  assert.equal(el('fieldUnit').value, '杯');
  assert.equal(el('fieldNetWeight').placeholder, '40 / 100');
  set('fieldPackOuterUnit', '箱');
  assert.equal(el('purchasePackagingPreview').textContent, '', '件数还没填时先不报错');
  assert.match(el('fieldMixedFlavors').closest('label').textContent, /一箱多种口味/);
  set('fieldUnit', '盒');
  set('fieldPackOuterUnit', '盒');
  assert.equal(el('fieldUnit').value, '杯', '内包装不能和外包装相同');
  set('fieldSubtype', '餐包');
  assert.equal(el('fieldUnit').value, '包');
  assert.ok(!Array.from(el('fieldPackOuterUnit').options).some(option => option.value === '包'), '只有一种内包装时不能选同样的外包装');
  ui.closeItemModal?.();
  ui.openAddModal();
  await settle();
  el('modalCatSelector').querySelector('[data-form-cat="treat"]').click();
  set('fieldSubtype', '奶制品');
  el('fieldPackagingEnabled').click();
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['箱', '盒']);
  ui.closeItemModal?.();

  // 编辑时能改外包装：混合口味也行，数量、配比不变；归档不能改
  const boxed = (id, unit, outerUnit, extra) => make(id, 2, unit, {
    category: 'can', subtype: '餐盒', unit_net_weight_g: 40, purchasePackaging: { count: 1, outerUnit, size: 6, seal: 'independent' }, ...extra
  });
  const twoFlavors = quantity => [
    { id: 'cod', name: '鳕鱼蛋黄', perPack: 3, quantity }, { id: 'rabbit', name: '兔肉蔓越莓', perPack: 3, quantity }
  ];
  reset(boxed('outer-mixed', '杯', '箱', { flavors: twoFlavors(1) }), boxed('outer-same', '盒', '箱'), boxed('outer-back', '杯', '盒'),
    boxed('outer-archive', '杯', '箱', { quantity: 0, sourceBatchId: 'gone', finishedDate: utils.getTodayStr() }));
  for (const [id, outer, unit, inner] of [['outer-mixed', '盒', '杯'], ['outer-same', '盒', '杯'], ['outer-back', '箱', '盒', '盒']]) {
    ui.openEditModal(id);
    await settle();
    assert.equal(el('fieldPackOuterUnit').disabled, false, id);
    set('fieldPackOuterUnit', outer);
    if (inner) set('fieldUnit', inner);
    assert.equal(el('fieldUnit').value, unit, id);
    const unitChanges = byId(id).unit !== unit;
    el('saveItemBtn').click();
    if (unitChanges) el('confirmOkBtn').click();
    await settle();
    await settle();
    assert.equal(byId(id).purchasePackaging.outerUnit, outer, id);
    assert.equal(byId(id).purchasePackaging.size, 6, id);
    assert.equal(byId(id).unit, unit, id);
    assert.equal(byId(id).quantity, 2, id);
  }
  assert.deepEqual(Array.from(byId('outer-mixed').flavors, row => [row.perPack, row.quantity]), [[3, 1], [3, 1]]);
  ui.openEditModal('outer-archive');
  await settle();
  assert.equal(el('fieldPackOuterUnit').disabled, true, '归档的外包装不能改');
  ui.closeItemModal();

  const packFresh = make('pack-fresh', 8, '罐', { unit_net_weight_g: 85, purchasePackaging: { count: 1, outerUnit: '盒', size: 8, seal: 'independent' } });
  const packUsed = make('pack-used', 6, '罐', {
    unit_net_weight_g: 85,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 8, seal: 'independent' }, eatenCount: 2, consumedCount: 2
  });
  reset(packFresh, packUsed);
  ui.openEditModal(packFresh.id);
  await settle();
  assert.equal(el('fieldPackCount').disabled, false);
  assert.equal(el('fieldPackSize').disabled, false);
  set('fieldPackCount', '2');
  el('fieldPackCount').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldPackSize', '6');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldQty').value, '12');
  assert.equal(el('stockQtyFormula').textContent, '2 盒 × 6');
  set('fieldQty', '20');
  assert.equal(el('fieldQty').value, '12');
  set('fieldQty', '9');
  assert.equal(el('stockQtyFormula').textContent, '2 盒 × 6');
  set('fieldQty', '12');
  el('saveItemBtn').click();
  await settle();
  const savedFresh = state.items.find(item => item.id === 'pack-fresh');
  assert.equal(savedFresh.quantity, 12);
  assert.equal(savedFresh.purchasePackaging.count, 2);
  assert.equal(savedFresh.purchasePackaging.size, 6);

  ui.openEditModal(packUsed.id);
  await settle();
  set('fieldPackCount', '2');
  el('fieldPackCount').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldPackSize').value, '8');
  assert.equal(el('fieldQty').value, '14');
  set('fieldPackCount', '1');
  set('fieldPackSize', '1');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldQty').value, '0');
  assert.match(el('purchasePackagingPreview').textContent, /保存前会再次确认/);
  ui.closeItemModal?.();
  console.log('Combined-pack inner unit and editable totals pass');

  // ---- 记录喂食：份量显示、罐/克切换 ----
  const wet85 = make('wet-85', 6, '罐', { unit_net_weight_g: 85, openDaysLimit: 3 });
  reset(wet85);
  w.localStorage.removeItem('mp_feed_amount_unit');
  ui.openFeedModal(wet85.id, today);
  await settle();
  assert.equal(el('feedAmountUnitSwitch').classList.contains('hidden-view'), false);
  el('feedPortionChips').querySelector('[data-frac="0.34"]').click();
  assert.equal(el('feedAmountInput').value, '1/3罐（约28g）');
  assert.equal(el('feedSplitAutoInfo').textContent, '开封新罐，扣28g，余510g → 482g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs[0].amount, '1/3罐');
  const wetAfter = state.items.find(item => item.id === 'wet-85');
  assert.ok(Math.abs(wetAfter.openRemainFraction - 2 / 3) < 1e-9);
  ui.closeFeedModal();
  await settle();
  ui.openFeedModal(wet85.id, today, false, true);
  await settle();
  assert.match(el('feedProductCard').textContent, /85g\/罐 · 余 5罐 \+ 2\/3罐$/);
  assert.equal(el('feedSplitHintTag').textContent, '开封这罐还剩 约57g（2/3）');
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').click();
  assert.equal(w.localStorage.getItem('mp_feed_amount_unit'), 'g');
  assert.equal(el('feedAmountDefaultUnit').textContent, 'g');
  assert.deepEqual([...el('feedPortionChips').querySelectorAll('button:not(.hidden-view)')].map(b => b.textContent.trim()),
    ['上次', '20g', '30g', '50g', '整罐']);
  set('feedAmountInput', '30');
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedSplitAutoInfo').textContent, '扣30g，余482g → 452g');
  set('feedAmountInput', '9999');
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedAmountInput').value, '481');
  set('feedAmountInput', '12.5');
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedAmountInput').value, '125');
  el('feedPortionChips').querySelector('[data-portion="30g"]').click();
  assert.equal(el('feedAmountInput').value, '30');
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="can"]').click();
  assert.equal(el('feedAmountInput').value, '0.35罐（约30g）');
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').click();
  assert.equal(el('feedAmountInput').value, '30');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs[0].amount, '30g');
  const wetFinal = state.items.find(item => item.id === 'wet-85');
  assert.ok(Math.abs((wetFinal.quantity - 1 + wetFinal.openRemainFraction) * 85 - (481 + 2 / 3 - 30)) < 1e-6);
  ui.closeFeedModal();
  w.localStorage.removeItem('mp_feed_amount_unit');

  const wetThirds = make('wet-thirds', 4, '罐', { unit_net_weight_g: 85, openDaysLimit: 3 });
  reset(wetThirds);
  for (let i = 0; i < 3; i += 1) {
    ui.openFeedModal(wetThirds.id, today);
    await settle();
    el('feedPortionChips').querySelector('[data-frac="0.34"]').click();
    el('feedForm').requestSubmit();
    await settle();
    for (let guard = 0; guard < 3 && !el('confirmModalBackdrop').classList.contains('hidden-view'); guard += 1) {
      el('confirmOkBtn').click();
      await settle();
    }
    ui.closeFeedModal();
    await settle();
  }
  const thirdsFinal = state.items.find(item => item.id === 'wet-thirds');
  assert.equal(thirdsFinal.quantity, 3);
  assert.equal(thirdsFinal.openRemainFraction, 0);
  console.log('Feeding portion display, gram unit and rounding pass');
  console.log('Stock consistency suite complete');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
