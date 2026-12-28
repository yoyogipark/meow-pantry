// 库存测试共用的准备：打开一个完整的 App（jsdom + 假的 IndexedDB），加上填表、喂食、撤销、重新打开这些小工具。
// 每份测试各开各的，互不影响。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { itemPhotos } = require('../photo-protection.cjs');
const installPhotoRuntime = require('../photo-runtime.cjs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const {webcrypto} = require('node:crypto');

// Default UI scenarios use a Tokyo daytime fixture. Boundary cases override the window clock below.
process.env.TZ = 'Asia/Tokyo';
const startedAt = performance.now();
const fixtureTime = Date.parse('2026-12-02T12:00:00+09:00');
const fixtureNow = () => fixtureTime + Math.floor(performance.now() - startedAt);

const root = path.resolve(__dirname, '../..');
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
  window.loadAuthorityModule = () => import('../../js/protocol2-authority.mjs');
  window.loadProtocol2Writer = async () => {
    const writer = await import('../../js/protocol2-writer.mjs');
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

async function setup() {
  const w = boot();
  await w.__appReady;
  // 新用户没有每日喂食量
  assert.deepEqual(JSON.parse(JSON.stringify(w.MeowPantry.state.settings.dailyFeedGrams)), { dry: null, freeze: null, can: null });
  const { Domain: domain, Utils: utils, Storage: storage, UI: ui, state } = w.MeowPantry;
  await waitForWritable(storage);
  // 下面的用例都按设过每日喂食量的来；存下来，重新读取后还在
  state.settings.dailyFeedGrams = { dry: 50, freeze: 10, can: 80 };
  await new Promise(resolve => storage.saveToStorage(true, resolve));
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

  return {
    w, domain, utils, storage, ui, state, toastHistory, settle, waitForToast, today, yesterday, el, takeSheet, batchDetail, set, make, mixed, reset,
    renderEveryTab, save, persistFixture, waitForWritable, backup, restore, byId, persisted, clearSamplesAndWait, feed, undo
  };
}

module.exports = {
  setup, itemPhotos, root, boot, json, pass
};
