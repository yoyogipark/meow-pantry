const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');

const html = fs.readFileSync('index.html', 'utf8');
const scripts = Array.from(html.matchAll(/<script src="\.\/(js\/[^?]+)/g), ([, file]) => file);
const keys = {
  items: 'meow_pantry_v1_data',
  settings: 'meow_pantry_v1_settings',
  logs: 'meow_pantry_v1_logs',
  history: 'meow_pantry_v1_stock_history',
  local: 'meow_pantry_local_state',
  snapshot: 'meow_pantry_v1_pre_restore_snapshot'
};
const photo = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';
const item = {
  id: 'photo-test', category: 'can', brand: '测试', name: '合成商品',
  quantity: 2, unit: '杯', expDate: '2099-01-01', images: [photo]
};
const newerItem = { ...item, quantity: 1 };
delete newerItem.images;
const slim = {
  items: [newerItem], logs: [], stockHistory: [],
  settings: { lastSavedAt: 2000, lsSlimMode: true }
};

async function setup(idbItems = [item]) {
  const factory = new IDBFactory();
  const db = await new Promise((resolve, reject) => {
    const request = factory.open('MeowPantryLocalDB', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('kv');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    if (idbItems !== null) store.put(JSON.stringify(idbItems), keys.items);
    store.put(JSON.stringify({ lastSavedAt: 1000, lsSlimMode: false }), keys.settings);
    store.put('[]', keys.logs);
    store.put('[]', keys.history);
    store.put('{"items":[],"savedAt":"old"}', keys.snapshot);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  const local = new Map([
    [keys.local, JSON.stringify(slim)],
    [keys.snapshot, '{"items":[],"savedAt":"local"}']
  ]);
  return { factory, db, local };
}

function readDb(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readonly');
    const store = tx.objectStore('kv');
    const requests = [keys.items, keys.settings, keys.logs, keys.history, keys.snapshot].map(key => store.get(key));
    tx.oncomplete = () => resolve(requests.map(request => request.result));
    tx.onabort = () => reject(tx.error);
  });
}

async function boot(env, available, observeSaves = false, beforeLoad) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => console.error(error));
  const { window } = new JSDOM(html, { url: 'https://test.example', runScripts: 'outside-only', virtualConsole });
  Object.defineProperty(window, 'indexedDB', { value: available ? env.factory : undefined });
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: key => env.local.has(key) ? env.local.get(key) : null,
      setItem: (key, value) => {
        if (env.failFullLocal && key === keys.local && JSON.parse(value).settings.lsSlimMode === false) {
          throw new window.DOMException('Injected quota failure', 'QuotaExceededError');
        }
        env.local.set(key, String(value));
      },
      removeItem: key => env.local.delete(key)
    }
  });
  window.scrollTo = () => {};
  let ready;
  const loaded = new Promise(resolve => { ready = resolve; });
  for (const file of scripts) {
    if (file === 'js/app.js') {
      const load = window.MeowPantry.Storage.loadFromStorage;
      window.MeowPantry.Storage.loadFromStorage = done => {
        if (beforeLoad) beforeLoad(window);
        load(() => { done(); ready(); });
      };
      if (observeSaves) {
        const save = window.MeowPantry.Storage.saveToStorage;
        env.saves = [];
        window.MeowPantry.Storage.saveToStorage = (...args) => {
          env.saves.push(args[0]);
          return save(...args);
        };
      }
    }
    window.eval(fs.readFileSync(file, 'utf8'));
  }
  await loaded;
  await new Promise(resolve => setTimeout(resolve, 50));
  return window;
}

async function run() {
  const failures = [];
  const cases = [
    { name: 'unavailable', available: false, items: [item], photos: 0 },
    { name: 'available', available: true, items: [item], photos: 1 },
    { name: 'empty', available: true, items: null, photos: 0 },
    { name: 'missing item', available: true, items: [{ ...item, id: 'other' }], photos: 0 },
    { name: 'explicitly deleted photo', available: true, items: [item], photos: 0,
      localItems: [{ ...item, quantity: 1, images: [] }] },
    { name: 'read failure', available: true, items: [item], photos: 0, readFailure: 'throw' },
    { name: 'read transaction abort', available: true, items: [item], photos: 0, readFailure: 'abort' }
  ];
  for (const scenario of cases) {
    const env = await setup(scenario.items);
    try {
      if (scenario.localItems) env.local.set(keys.local, JSON.stringify({ ...slim, items: scenario.localItems }));
      const beforeIdb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(JSON.stringify([{ ...newerItem, images: [photo] }]), keys.items);
        tx.onabort = resolve;
        tx.oncomplete = () => reject(new Error('Expected transaction abort'));
        tx.abort();
      });
      assert.deepEqual(await readDb(env.db), beforeIdb);
      if (scenario.readFailure) {
        const open = env.factory.open.bind(env.factory);
        env.factory.open = (...args) => {
          const request = open(...args);
          request.addEventListener('success', () => {
            const transaction = request.result.transaction.bind(request.result);
            request.result.transaction = (...txArgs) => {
              if (scenario.readFailure === 'throw') throw new Error('injected read failure');
              const tx = transaction(...txArgs);
              queueMicrotask(() => tx.abort());
              return tx;
            };
          });
          return request;
        };
      }
      for (let restart = 0; restart < 2; restart++) {
        const window = await boot(env, scenario.available);
        try {
          assert.deepEqual(Array.from(env.local), beforeLocal, 'startup must not change local storage');
          assert.deepEqual(await readDb(env.db), beforeIdb, 'startup must not change IndexedDB');
          assert.equal(window.MeowPantry.state.items[0].quantity, 1);
          assert.equal(window.MeowPantry.state.items[0].images.length, scenario.photos);
          assert.match(window.document.getElementById('storageWriteWarning').textContent, /只读/);
          const warning = window.document.getElementById('storageWriteWarning');
          const canReadIdb = scenario.available && scenario.items !== null && !scenario.readFailure;
          assert.equal(warning.textContent, '照片数据可能不完整，已进入只读保护。本版本暂不支持在此状态下继续编辑，请勿清除浏览器数据。' +
            (canReadIdb ? ' 预览的照片可能是旧版本，未保存成功的新照片无法从这里找回。' : ' 暂时无法核对原有照片。'));
          assert.equal(warning.classList.contains('hidden-view'), false);
          const storage = window.MeowPantry.Storage;
          const beforeState = JSON.stringify(window.MeowPantry.state.settings);
          assert.equal(storage.recordCompactSwipeHint(), false);
          assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
          assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
          assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
          assert.equal(await new Promise(resolve => storage.applyBackupData({ items: [], logs: [], stockHistory: [] }, true, resolve)), false);
          assert.equal(await new Promise(resolve => storage.applyBackupData({ items: [], logs: [], stockHistory: [] }, false, resolve)), false);
          let downloaded = false;
          storage.triggerFileDownload = () => { downloaded = true; return true; };
          assert.equal(await new Promise(resolve => storage.exportJsonBackup(resolve)), false);
          assert.equal(downloaded, false);
          assert.equal(JSON.stringify(window.MeowPantry.state.settings), beforeState);
          const toasts = [];
          window.MeowPantry.UI.showToast = message => toasts.push(message);
          window.document.getElementById('navBtnSettings').click();
          assert.equal(window.document.getElementById('viewSettings').classList.contains('hidden-view'), false);
          window.document.getElementById('clearAllDataBtn').click();
          assert.equal(window.document.getElementById('confirmModalBackdrop').classList.contains('hidden-view'), true);
          window.document.querySelector('#warnDaysGroup [data-warn-days]').click();
          assert.ok(toasts.length >= 2 && toasts.every(message => /只读保护/.test(message)));
          assert.equal(window.MeowPantry.state.items.length, 1);
          window.document.getElementById('navBtnStats').click();
          window.document.querySelector('[data-stats-subtab="pal"]').click();
          assert.equal(window.MeowPantry.state.activeTab, 'stats');
          assert.equal(window.MeowPantry.state.statsSubTab, 'pal');
          assert.deepEqual(Array.from(env.local), beforeLocal);
          assert.deepEqual(await readDb(env.db), beforeIdb);
        } finally {
          window.close();
        }
      }
    } catch (error) {
      failures.push(`IndexedDB ${scenario.name}: ${error.message}`);
    } finally {
      env.db.close();
    }
  }
  {
    const env = await setup();
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    const results = [];
    const window = await boot(env, true, false, loadingWindow => {
      const storage = loadingWindow.MeowPantry.Storage;
      storage.savePreRestoreSnapshot(ok => results.push(['snapshot', ok]));
      storage.saveToStorage(false, ok => results.push(['save', ok]));
      storage.restorePreRestoreSnapshot(ok => results.push(['restore', ok]));
      storage.applyBackupData({ items: [], logs: [], stockHistory: [] }, true, ok => results.push(['import', ok]));
      storage.exportJsonBackup(ok => results.push(['export', ok]));
    });
    try {
      assert.deepEqual(results, [['snapshot', false], ['save', false], ['restore', false],
        ['import', false], ['export', false]], 'writes must be blocked before load completes');
      assert.deepEqual(Array.from(env.local), beforeLocal);
      assert.deepEqual(await readDb(env.db), beforeIdb);
    } finally { window.close(); env.db.close(); }
  }
  {
    const env = { factory: new IDBFactory(), local: new Map([[keys.local, JSON.stringify(slim)]]) };
    const beforeLocal = Array.from(env.local);
    assert.deepEqual(await env.factory.databases(), []);
    for (let restart = 0; restart < 2; restart++) {
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(Array.from(env.local), beforeLocal);
        const db = await new Promise((resolve, reject) => {
          const request = env.factory.open('MeowPantryLocalDB', 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        assert.deepEqual(await readDb(db), [undefined, undefined, undefined, undefined, undefined]);
        db.close();
      } finally {
        window.close();
      }
    }
  }
  {
    const oldItem = { ...newerItem, category: 'dry', unit: '袋', spec: '1kg', imageData: photo };
    const settings = { lastSavedAt: 2000, pantryHistoryHintSeen: true };
    const legacyData = { items: [oldItem], logs: [], stockHistory: [], settings };
    const control = await setup();
    control.local.set(keys.local, JSON.stringify(legacyData));
    const beforeControl = control.local.get(keys.local);
    const normal = await boot(control, false, true);
    try {
      assert.equal(normal.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.deepEqual(control.saves, [true], 'legacy migration must cause the startup write');
      assert.notEqual(control.local.get(keys.local), beforeControl);
      const migrated = JSON.parse(control.local.get(keys.local)).items[0];
      assert.equal(migrated.unit_net_weight_g, 1000);
      assert.match(migrated.notes, /包装补充：1kg/);
      assert.deepEqual(migrated.images, [photo]);
    } finally { normal.close(); control.db.close(); }
    for (const available of [false, true]) {
      const protectedEnv = await setup();
      protectedEnv.local.set(keys.local, JSON.stringify({ ...legacyData, settings: { ...settings, lsSlimMode: true } }));
      const beforeLocal = Array.from(protectedEnv.local);
      const beforeIdb = await readDb(protectedEnv.db);
      const protectedWindow = await boot(protectedEnv, available, true);
      try {
        assert.equal(protectedWindow.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(protectedEnv.saves, []);
        assert.equal(protectedWindow.MeowPantry.state.items[0].unit_net_weight_g, 1000);
        assert.deepEqual(Array.from(protectedWindow.MeowPantry.state.items[0].images), [photo]);
        assert.deepEqual(Array.from(protectedEnv.local), beforeLocal);
        assert.deepEqual(await readDb(protectedEnv.db), beforeIdb);
      } finally { protectedWindow.close(); protectedEnv.db.close(); }
    }
  }
  {
    const env = await setup([item]);
    const missing = { ...newerItem, id: 'missing-item', name: '缺少的商品' };
    env.local.set(keys.local, JSON.stringify({ ...slim, items: [newerItem, missing] }));
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    const window = await boot(env, true);
    try {
      const items = window.MeowPantry.state.items;
      assert.deepEqual(Array.from(items.find(row => row.id === item.id).images), [photo]);
      assert.deepEqual(Array.from(items.find(row => row.id === missing.id).images), []);
      assert.deepEqual(Array.from(env.local), beforeLocal);
      assert.deepEqual(await readDb(env.db), beforeIdb);
    } finally { window.close(); env.db.close(); }
  }
  {
    const env = await setup();
    env.local.set(keys.local, JSON.stringify({ ...slim, settings: { ...slim.settings, pantryDisplayMode: 'compact' } }));
    env.local.set('meow_pantry_compact_swipe_hint_seen', 'original');
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    for (let restart = 0; restart < 2; restart++) {
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.state.pantryDisplayMode, 'compact');
        assert.ok(window.document.querySelector('.compact-stock-card'));
        assert.equal(env.local.get('meow_pantry_compact_swipe_hint_seen'), 'original');
        assert.deepEqual(Array.from(env.local), beforeLocal);
        assert.deepEqual(await readDb(env.db), beforeIdb);
      } finally { window.close(); }
    }
    env.db.close();
  }
  for (const scenario of [
    { name: 'older IndexedDB', available: true, idbTime: 1000, protected: true },
    { name: 'unavailable IndexedDB', available: false, idbTime: 1000, protected: true },
    { name: 'failed IndexedDB read', available: true, idbTime: 1000, protected: true, readFailure: true },
    { name: 'empty IndexedDB', available: true, idbTime: 1000, protected: true, empty: true },
    { name: 'equal IndexedDB with newer legacy', available: true, idbTime: 2000, protected: false },
    { name: 'newer IndexedDB with newer legacy', available: true, idbTime: 2500, protected: false },
    { name: 'equal IndexedDB selected', available: true, idbTime: 2000, legacyTime: 1500, protected: false },
    { name: 'newer IndexedDB selected', available: true, idbTime: 2500, legacyTime: 1500, protected: false }
  ]) {
    const env = await setup(scenario.empty ? null : [item]);
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify({ lastSavedAt: scenario.idbTime }), keys.settings);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const legacyItem = { ...newerItem, quantity: 7 };
    env.local.set(keys.items, JSON.stringify([legacyItem]));
    env.local.set(keys.settings, JSON.stringify({ lastSavedAt: scenario.legacyTime || 3000, lsSlimMode: false }));
    env.local.set(keys.logs, '[]');
    env.local.set(keys.history, '[]');
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    if (scenario.readFailure) {
      const open = env.factory.open.bind(env.factory);
      env.factory.open = (...args) => {
        const request = open(...args);
        request.addEventListener('success', () => {
          request.result.transaction = () => { throw new Error('injected read failure'); };
        });
        return request;
      };
    }
    try {
      for (let restart = 0; restart < (scenario.protected ? 2 : 1); restart++) {
        const window = await boot(env, scenario.available);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), scenario.protected, scenario.name);
          if (scenario.protected) {
            const afterIdb = await readDb(env.db);
            const photoCount = raw => raw ? JSON.parse(raw).reduce((count, row) => count + (row.images || []).length, 0) : 0;
            assert.equal(photoCount(afterIdb[0]), photoCount(beforeIdb[0]), scenario.name + ': IndexedDB photos');
            assert.equal(photoCount(JSON.stringify(JSON.parse(env.local.get(keys.local)).items)), 0);
            assert.equal(window.MeowPantry.state.items[0].quantity, 1,
              'the selected state must come from the newer slim local-state candidate');
            assert.match(window.document.getElementById('storageWriteWarning').textContent,
              /另有时间戳较新的旧版数据，当前预览可能不完整/);
            assert.deepEqual(Array.from(env.local), beforeLocal, scenario.name + ': local storage unchanged');
            assert.deepEqual(afterIdb, beforeIdb, scenario.name + ': IndexedDB unchanged');
          } else if (scenario.legacyTime) {
            assert.equal(window.MeowPantry.state.items[0].quantity, 2, scenario.name);
            assert.deepEqual(Array.from(window.MeowPantry.state.items[0].images), [photo], scenario.name);
          }
        } finally { window.close(); }
      }
    } finally { env.db.close(); }
  }
  for (const availableOnRestart of [false, true]) {
    const env = await setup();
    const initialSettings = { lastSavedAt: 1000, pantryHistoryHintSeen: true };
    env.local.set(keys.local, JSON.stringify({ items: [item], logs: [], stockHistory: [], settings: initialSettings }));
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify(initialSettings), keys.settings);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const window = await boot(env, true);
    const beforeIdb = await readDb(env.db);
    try {
      window.MeowPantry.state.items[0].quantity = 1;
      window.MeowPantry.state.items[0].images = [photo, 'data:image/jpeg;base64,QkJCQkJCQkJCQkJC'];
      env.failFullLocal = true;
      window.MeowPantry.Storage.openIDB = callback => callback({
        transaction: (...args) => {
          const tx = env.db.transaction(...args);
          queueMicrotask(() => tx.abort());
          return tx;
        }
      });
      assert.equal(await new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve)), false);
      const saved = JSON.parse(env.local.get(keys.local));
      assert.equal(saved.settings.lsSlimMode, true);
      assert.equal(saved.items[0].quantity, 1);
      assert.equal(Object.hasOwn(saved.items[0], 'images'), false);
      assert.deepEqual(await readDb(env.db), beforeIdb, 'aborted transaction preserves old photos');
    } finally { window.close(); }
    env.failFullLocal = false;
    const beforeLocal = Array.from(env.local);
    for (let restart = 0; restart < 2; restart++) {
      const reloaded = await boot(env, availableOnRestart);
      try {
        assert.equal(reloaded.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(reloaded.MeowPantry.state.items[0].quantity, 1);
        assert.equal(reloaded.MeowPantry.state.items[0].images.length, availableOnRestart ? 1 : 0);
        assert.deepEqual(Array.from(env.local), beforeLocal);
        assert.deepEqual(await readDb(env.db), beforeIdb);
      } finally { reloaded.close(); }
    }
    env.db.close();
  }
  {
    const env = await setup();
    const now = new Date();
    const today = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    env.local.set(keys.local, JSON.stringify({
      ...slim,
      logs: [{ id: 'synthetic-log', date: today, itemId: item.id, category: 'can', name: item.name, amount: '1杯', mealSlot: 'breakfast' }]
    }));
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    const window = await boot(env, true);
    try {
      const state = window.MeowPantry.state;
      const data = () => JSON.stringify([state.items, state.logs, state.stockHistory, state.settings]);
      const beforeData = data();
      const toasts = [];
      window.MeowPantry.UI.showToast = message => toasts.push(message);
      window.document.getElementById('statCardExpiring').click();
      assert.equal(state.statusFilter, 'expiring');
      assert.equal(data(), beforeData, 'browsing a status card must not mutate persisted data or settings');
      window.document.getElementById('statCardExpiring').click();
      const containers = [
        'lightboxDots', 'categoryBar', 'pantryPaginationBar', 'statsSubTabSwitch', 'palGroupSwitch',
        'palTierTabBar', 'brandScopeBar', 'brandCurrencyBar', 'dailyWeekDays',
        'dailyHistoryFilters', 'dailyHistoryList', 'historyTypeFilterBar', 'pantryDisplayToggle'
      ];
      for (const id of containers) {
        const container = window.document.getElementById(id);
        const button = window.document.createElement('button');
        button.textContent = 'test mutation';
        button.addEventListener('click', () => { state.items[0].quantity = 99; });
        container.appendChild(button);
        const count = toasts.length;
        button.click();
        assert.equal(data(), beforeData, id + ' must not allow arbitrary descendant actions');
        assert.match(toasts[count], /只读保护/);
        button.remove();
      }
      for (const id of ['clearSamplesBtn', 'openAddModalBtn', 'clearAllDataBtn', 'exportJsonBtn']) {
        const count = toasts.length;
        window.document.getElementById(id).click();
        assert.match(toasts[count], /只读保护/, id);
        assert.equal(data(), beforeData);
      }
      for (const id of ['pageSizeSelect', 'importJsonInput', 'fieldPhotoInput', 'feedDeductStock']) {
        const count = toasts.length;
        window.document.getElementById(id).dispatchEvent(new window.Event('change', { bubbles: true, cancelable: true }));
        assert.match(toasts[count], /只读保护/, id);
        assert.equal(data(), beforeData);
      }
      for (const id of ['itemForm', 'feedForm']) {
        const count = toasts.length;
        window.document.getElementById(id).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        assert.match(toasts[count], /只读保护/, id);
        assert.equal(data(), beforeData);
      }
      window.document.querySelector('#pantryDisplayToggle [data-display-mode="compact"]').click();
      const row = window.document.querySelector('.compact-stock-card');
      const main = row.querySelector('.compact-row-main');
      const action = row.querySelector('.compact-swipe-action');
      assert.ok(action);
      main.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      assert.equal(row.classList.contains('is-open'), true);
      const count = toasts.length;
      action.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
      assert.match(toasts[count], /只读保护/);
      assert.equal(data(), beforeData);
      const pointer = (type, x) => {
        const event = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 0, button: 0 });
        Object.defineProperties(event, { isPrimary: { value: true }, pointerId: { value: 1 } });
        main.dispatchEvent(event);
      };
      pointer('pointerdown', 100);
      pointer('pointermove', 20);
      pointer('pointerup', 20);
      action.click();
      assert.equal(data(), beforeData, 'swipe actions must not change in-memory data');
      main.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      await new Promise(resolve => setTimeout(resolve, 400));
      main.click();
      const detail = window.document.getElementById('pantryDetailBody');
      const mutations = Array.from(detail.querySelectorAll('[data-action]')).filter(button =>
        !['preview-img', 'item-history', 'archive-history', 'card-menu'].includes(button.dataset.action));
      assert.ok(mutations.length, 'the detail view must contain a real mutation action');
      for (const button of mutations) {
        const toastCount = toasts.length;
        button.click();
        assert.match(toasts[toastCount], /只读保护/);
        assert.equal(data(), beforeData);
      }
      window.document.getElementById('closePantryDetailBtn').click();
      window.document.getElementById('navBtnDaily').click();
      for (const selector of ['[data-edit-log]', '[data-del-log]']) {
        const button = window.document.querySelector('#dailyFeedTimeline ' + selector);
        assert.ok(button, 'daily timeline contains ' + selector);
        const toastCount = toasts.length;
        button.click();
        assert.match(toasts[toastCount], /只读保护/);
        assert.equal(data(), beforeData);
      }
      assert.deepEqual(Array.from(env.local), beforeLocal);
      assert.deepEqual(await readDb(env.db), beforeIdb);
      assert.ok(toasts.filter(message => !/仅本次/.test(message)).every(message => /只读保护/.test(message)),
        'blocked operations must not report success');
    } finally { window.close(); env.db.close(); }
  }
  {
    const env = await setup();
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    const window = await boot(env, true);
    try {
      const storage = window.MeowPantry.Storage;
      const toasts = [];
      window.MeowPantry.UI.showToast = message => toasts.push(message);
      const checkStores = async () => {
        assert.deepEqual(Array.from(env.local), beforeLocal);
        assert.deepEqual(await readDb(env.db), beforeIdb);
      };
      window.document.querySelector('[data-display-mode="compact"]').click();
      assert.equal(window.MeowPantry.state.pantryDisplayMode, 'compact');
      assert.equal(window.MeowPantry.state.settings.pantryDisplayMode, 'card');
      assert.match(toasts.at(-1), /仅本次/);
      await checkStores();
      window.document.querySelector('[data-display-mode="card"]').click();
      assert.equal(window.MeowPantry.state.pantryDisplayMode, 'card');
      await checkStores();
      const downloads = [];
      const originalDownload = storage.triggerFileDownload;
      storage.triggerFileDownload = (name, content, mime) => { downloads.push({ name, content, mime }); return true; };
      window.document.getElementById('navBtnSettings').click();
      assert.equal(window.document.getElementById('viewSettings').classList.contains('hidden-view'), false);
      for (const id of ['exportCsvBtn', 'exportLogsCsvBtn']) {
        window.document.getElementById(id).click();
        assert.match(toasts.at(-1), /数据可能不完整.*不是备份/);
        assert.match(downloads.at(-1).name, /\.csv$/);
        assert.match(downloads.at(-1).mime, /^text\/csv/);
        await checkStores();
      }
      window.document.getElementById('settingsOpenHistoryBtn').click();
      assert.equal(window.document.getElementById('historyModalBackdrop').classList.contains('hidden-view'), false);
      window.document.getElementById('exportStockHistoryCsvBtn').click();
      assert.match(toasts.at(-1), /数据可能不完整.*不是备份/);
      assert.match(downloads.at(-1).name, /\.csv$/);
      assert.match(downloads.at(-1).mime, /^text\/csv/);
      await checkStores();
      window.document.getElementById('closeHistoryModalBtn').click();
      assert.equal(downloads.length, 3);
      assert.match(downloads[0].content, /合成商品/);
      storage.triggerFileDownload = () => false;
      window.document.getElementById('exportCsvBtn').click();
      assert.match(toasts.at(-1), /未能发起 CSV 导出/);
      await checkStores();
      storage.triggerFileDownload = originalDownload;
      window.URL.createObjectURL = () => 'blob:synthetic';
      window.URL.revokeObjectURL = () => {};
      let anchorReached = false;
      window.document.addEventListener('click', event => {
        if (event.target.matches('a[download]')) {
          anchorReached = true;
          event.preventDefault();
        }
      });
      window.document.getElementById('exportCsvBtn').click();
      assert.equal(anchorReached, true, 'the generated download anchor must not be blocked');
      assert.match(toasts.at(-1), /未能发起 CSV 导出/);
      await checkStores();
      let copied = '';
      Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: text => { copied = text; return Promise.resolve(); } } });
      window.document.getElementById('copySummaryBtn').click();
      await Promise.resolve();
      assert.match(copied, /合成商品/);
      assert.match(toasts.at(-1), /已复制/);
      await checkStores();
    } finally { window.close(); env.db.close(); }
  }
  for (const withPhoto of [false, true]) {
    const env = await setup();
    const complete = { ...slim, items: [{ ...item, images: withPhoto ? [photo] : [] }],
      settings: { ...slim.settings, lsSlimMode: false } };
    env.local.set(keys.local, JSON.stringify(complete));
    const window = await boot(env, false);
    try {
      const storage = window.MeowPantry.Storage;
      assert.equal(storage.isPhotoReadOnly(), false);
      window.MeowPantry.state.items[0].images = [];
      assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), true);
      assert.deepEqual(JSON.parse(env.local.get(keys.local)).items[0].images, []);
      assert.equal(storage.validateAndParseBackup(JSON.stringify({ items: [item] })).ok, true);
    } finally {
      window.close();
      env.db.close();
    }
    const legacy = await setup();
    legacy.local.clear();
    legacy.local.set(keys.items, JSON.stringify([{ ...item, images: [] }]));
    legacy.local.set(keys.settings, JSON.stringify({ lastSavedAt: 2000 }));
    const oldWindow = await boot(legacy, false);
    try {
      assert.equal(oldWindow.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.equal(await new Promise(resolve => oldWindow.MeowPantry.Storage.saveToStorage(false, resolve)), true);
      assert.deepEqual(JSON.parse(legacy.local.get(keys.local)).items[0].images, []);
    } finally {
      oldWindow.close();
      legacy.db.close();
    }
  }
  if (failures.length) throw new Error(failures.join('\n'));
  console.log('Photo protection restart tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
