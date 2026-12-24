const assert = require('node:assert/strict');
const fs = require('node:fs');
const installPhotoRuntime = require('./photo-runtime.cjs');
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory, IDBObjectStore } = require('fake-indexeddb');
const {webcrypto} = require('node:crypto');

const html = fs.readFileSync('index.html', 'utf8');
const scripts = Array.from(html.matchAll(/<script src="\.\/(js\/[^?]+)/g), ([, file]) => file);
const keys = {
  items: 'meow_pantry_v1_data',
  settings: 'meow_pantry_v1_settings',
  logs: 'meow_pantry_v1_logs',
  history: 'meow_pantry_v1_stock_history',
  local: 'meow_pantry_local_state',
  snapshot: 'meow_pantry_v1_pre_restore_snapshot',
  commit: 'meow_pantry_internal_commit'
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

async function setup(idbItems = [item], version = 6, settings = {}) {
  const factory = new IDBFactory();
  const db = await new Promise((resolve, reject) => {
    const request = factory.open('MeowPantryLocalDB', version);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('kv');
      if (version >= 3) request.result.createObjectStore('photos');
      if (version >= 4) {
        request.result.createObjectStore('attachments', { keyPath: 'id' })
          .createIndex('byDigest', ['sha256', 'byteSize']);
        request.result.createObjectStore('restoreJobs', { keyPath: 'jobId' }).createIndex('byState', 'state');
        request.result.createObjectStore('restoreParts', { keyPath: ['jobId', 'partNo'] });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    if (idbItems !== null) store.put(JSON.stringify(idbItems), keys.items);
    store.put(JSON.stringify({ lastSavedAt: 1000, lsSlimMode: false, ...settings }), keys.settings);
    store.put('[]', keys.logs);
    store.put('[]', keys.history);
    store.put('{"items":[],"logs":[],"stockHistory":[],"settings":{},"savedAt":"old"}', keys.snapshot);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
  const local = new Map([
    [keys.local, JSON.stringify(slim)],
    [keys.snapshot, '{"items":[],"logs":[],"stockHistory":[],"settings":{},"savedAt":"local"}']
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

async function itemPhotos(window, row) {
  const mp = window.MeowPantry;
  return Promise.all(mp.getItemImages(row).map(async src => {
    if (!src.startsWith(mp.PHOTO_REF_PREFIX)) return src;
    const blob = await mp.Storage.readPhoto(src.slice(mp.PHOTO_REF_PREFIX.length));
    return 'data:' + blob.type + ';base64,' + Buffer.from(await blob.arrayBuffer()).toString('base64');
  }));
}

function observeWrites(env) {
  env.localWrites = [];
  const writes = [];
  const originals = new Map();
  for (const name of ['put', 'add', 'delete', 'clear']) {
    originals.set(name, IDBObjectStore.prototype[name]);
    IDBObjectStore.prototype[name] = function (...args) {
      writes.push(name);
      return originals.get(name).apply(this, args);
    };
  }
  return {
    check() {
      assert.deepEqual(writes, [], 'no IndexedDB mutation was attempted');
      assert.deepEqual(env.localWrites, [], 'no localStorage mutation was attempted');
    },
    close() {
      for (const [name, method] of originals) IDBObjectStore.prototype[name] = method;
      delete env.localWrites;
    }
  };
}

async function boot(env, available, observeSaves = false, beforeLoad) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => console.error(error));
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
  // Existing storage fault fixtures exercise the branch with a granted Web Lock.
  env.writeLock = env.writeLock || Promise.resolve();
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: {
      request(name, options, run) {
        // The shared storage lock keeps one queue; any other name (restore job ownership) gets its own.
        if (name === 'meow-pantry-storage') {
          const result = env.writeLock.then(() => run({ mode: 'exclusive' }));
          env.writeLock = result.catch(() => {});
          return result;
        }
        env.namedLocks = env.namedLocks || new Map();
        const held = env.namedLocks.get(name);
        if (held && options && options.ifAvailable) return Promise.resolve(run(null));
        const result = (held || Promise.resolve()).then(() => run({ name, mode: 'exclusive' }));
        const settled = result.catch(() => {});
        env.namedLocks.set(name, settled);
        settled.then(() => { if (env.namedLocks.get(name) === settled) env.namedLocks.delete(name); });
        return result;
      }
    }
  });
  Object.defineProperty(window, 'indexedDB', { value: available ? env.factory : undefined });
  Object.defineProperty(window, 'localStorage', {
    value: {
      getItem: key => {
        if (env.failLocalReadKey === key) throw new Error('injected local storage read failure');
        return env.local.has(key) ? env.local.get(key) : null;
      },
      get length() { return env.local.size; },
      key: index => Array.from(env.local.keys())[index] ?? null,
      setItem: (key, value) => {
        if (env.failReferenceLocal && key === keys.local &&
            [5, 6].includes(JSON.parse(value).settings.schemaVersion)) {
          throw new window.DOMException('Injected quota failure', 'QuotaExceededError');
        }
        if (env.failFullLocal && key === keys.local && JSON.parse(value).settings.lsSlimMode === false) {
          throw new window.DOMException('Injected quota failure', 'QuotaExceededError');
        }
        if (env.localWrites) env.localWrites.push(['set', key]);
        env.local.set(key, String(value));
      },
      removeItem: key => {
        if (env.localWrites) env.localWrites.push(['remove', key]);
        env.local.delete(key);
      },
      clear: () => {
        if (env.localWrites) env.localWrites.push(['clear']);
        env.local.clear();
      }
    }
  });
  window.loadSha256Module = () => import('../js/sha256.mjs');
  window.scrollTo = () => {};
  let ready, booted = false, startupSaves = new Set();
  const loaded = new Promise(resolve => { ready = resolve; });
  const storageSource = fs.readFileSync('js/storage.js', 'utf8')
    .replace("import('./protocol2-authority.mjs')", 'global.loadAuthorityModule()')
    .replace("import('./sha256.mjs')", 'global.loadSha256Module()');
  for (const file of scripts) {
    if (file === 'js/ui-settings.js' && env.scriptOverrides?.['js/storage.js']) {
      const storage = window.MeowPantry.Storage;
      if (typeof storage.getStorageUsage !== 'function') {
        storage.getStorageUsage = async () => ({
          businessBytesEstimate: 0, photoBytes: 0, attachmentBytes: 0,
          pendingCleanupBytes: 0, browserUsageEstimate: null, browserQuotaEstimate: null
        });
      }
      if (typeof storage.getPreparedRestoreJobs !== 'function') {
        storage.getPreparedRestoreJobs = async () => [];
      }
    }
    if (file === 'js/app.js') {
      const load = window.MeowPantry.Storage.loadFromStorage;
      window.MeowPantry.Storage.loadFromStorage = (done, options) => {
        if (beforeLoad) beforeLoad(window);
        load(() => { if (typeof done === 'function') done(); ready(); }, options);
      };
      // 启动时应用自己也会保存（例如记下「已经看过提示」），boot 要等它写完
      {
        const storage = window.MeowPantry.Storage, save = storage.saveToStorage;
        startupSaves = new Set();
        storage.saveToStorage = (silent, done, ...rest) => {
          if (booted) return save(silent, done, ...rest);
          const token = {};
          startupSaves.add(token);
          return save(silent, (...result) => { startupSaves.delete(token); if (typeof done === 'function') done(...result); }, ...rest);
        };
      }
      if (observeSaves) {
        const save = window.MeowPantry.Storage.saveToStorage;
        env.saves = [];
        window.MeowPantry.Storage.saveToStorage = (...args) => {
          env.saves.push(args[0]);
          return save(...args);
        };
      }
    }
    window.eval(env.scriptOverrides?.[file] ?? (file === 'js/storage.js'
      ? storageSource : fs.readFileSync(file, 'utf8')));
  }
  await loaded;
  await new Promise(resolve => setTimeout(resolve, 50));
  // The load callback can fire before the load snapshot transaction finishes; on slow runners the first
  // save then reports 'blocked'. Wait (bounded) only while loading is still in progress, so fixtures that
  // intentionally boot into a protected/read-only state are not delayed.
  // 首次初始化后协议 2 迁移在后台跑（setTimeout），迁移挂起期间写入会被拦下；同样有上限地等它结束。
  const storage = window.MeowPantry.Storage;
  for (let i = 0; i < 400 && (storage.isLoading() || storage.isMigrationPending?.() || startupSaves.size); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  booted = true;
  return window;
}

async function run() {
  {
    const env = await setup();
    env.local.delete(keys.local);
    env.local.set(keys.items, JSON.stringify([item]));
    env.local.set(keys.settings, JSON.stringify({ lastSavedAt: 1000, lsSlimMode: false }));
    env.local.set(keys.logs, '[]');
    env.local.set(keys.history, '[]');
    env.localWrites = [];
    const legacyKeys = [keys.items, keys.settings, keys.logs, keys.history];
    const before = legacyKeys.map(key => env.local.get(key));
    const checkLegacy = operation => {
      assert.deepEqual(legacyKeys.map(key => env.local.get(key)), before, operation + ': legacy keys remain unchanged');
      assert.equal(env.localWrites.some(([action, key]) => action === 'clear' || legacyKeys.includes(key)), false,
        operation + ': no legacy key writes or removals');
    };
    try {
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        checkLegacy('startup and migration');
        window.MeowPantry.state.settings.profileName = '合成设置';
        assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), true);
        checkLegacy('ordinary and settings save');
        assert.equal(storage.recordCompactSwipeHint(), true);
        checkLegacy('auxiliary setting');
        assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), true);
        checkLegacy('snapshot creation');
        assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
        checkLegacy('snapshot restoration');
        const backup = storage.validateAndParseBackup(JSON.stringify(await storage.buildBackupObject()));
        assert.equal(backup.ok, true);
        assert.equal(await new Promise(resolve => storage.applyBackupData(backup, false, resolve)), true);
        checkLegacy('full restore');
        assert.equal(await new Promise(resolve => storage.applyBackupData(backup, true, resolve)), true);
        checkLegacy('smart merge');
        const save = storage.saveToStorage;
        const saveSnapshot = storage.savePreRestoreSnapshot;
        let reportClear;
        const clearSaved = new Promise(resolve => { reportClear = resolve; });
        let reportSnapshot;
        const snapshotSaved = new Promise(resolve => { reportSnapshot = resolve; });
        storage.savePreRestoreSnapshot = function (callback, options) {
          return saveSnapshot.call(storage, (ok, snapshot, error) => {
            reportSnapshot({ ok, error });
            if (callback) callback(ok, snapshot, error);
          }, options);
        };
        storage.saveToStorage = function (silent, callback, options) {
          return save(silent, ok => {
            if (options && options.requireComplete) reportClear(ok);
            if (callback) callback(ok);
          }, options);
        };
        window.document.getElementById('clearAllDataBtn').click();
        window.document.getElementById('confirmOkBtn').click();
        assert.equal((await snapshotSaved).ok, true, 'clear confirmation saved its recovery snapshot');
        let clearWatchdog;
        const clearWatch = new Promise((resolve, reject) => {
          clearWatchdog = setTimeout(() => reject(new Error('clear operation did not report its completed save')), 10000);
        });
        const clearResult = await Promise.race([clearSaved, clearWatch]);
        clearTimeout(clearWatchdog);
        assert.equal(clearResult, true);
        storage.saveToStorage = save;
        storage.savePreRestoreSnapshot = saveSnapshot;
        assert.equal(window.MeowPantry.state.items.length, 0, 'full clear confirmation completed');
        checkLegacy('clear confirmation');
      } finally { window.close(); }
      const reopened = await boot(env, true);
      try { checkLegacy('restart after clear'); } finally { reopened.close(); }
    } finally { env.db.close(); }
  }
  {
    const photographed = { ...item, unit_net_weight_g: 100 };
    const env = await setup([photographed]);
    env.local.set(keys.local, JSON.stringify({
      items: [photographed], logs: [], stockHistory: [],
      settings: { lastSavedAt: 1000, lsSlimMode: false }
    }));
    try {
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        const connection = await new Promise(resolve => storage.openIDB(resolve));
        const beforeLocal = env.local.get(keys.local);
        const beforeDb = await readDb(env.db);
        const transaction = connection.transaction.bind(connection);
        connection.transaction = (...args) => {
          if (args[1] === 'readwrite') throw new Error('injected IndexedDB write failure');
          return transaction(...args);
        };
        let reportSave;
        const saved = new Promise(resolve => { reportSave = resolve; });
        const save = storage.saveToStorage;
        storage.saveToStorage = (silent, callback) => save(silent, ok => {
          reportSave(ok);
          if (callback) callback(ok);
        });
        const button = window.document.querySelector('[data-action="edit"][data-id="photo-test"]');
        assert.ok(button);
        button.click();
        const removePhoto = window.document.querySelector('[data-photo-remove="0"]');
        assert.ok(removePhoto);
        removePhoto.click();
        window.document.getElementById('itemForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        assert.equal(await Promise.race([saved, new Promise(resolve => setTimeout(() => resolve('timeout'), 500))]), false,
          'a failed IndexedDB commit cannot be replaced by a localStorage-only commit');
        assert.equal(env.local.get(keys.local), beforeLocal);
        assert.deepEqual(await readDb(env.db), beforeDb);
        connection.transaction = transaction;
      } finally { window.close(); }
      const reopened = await boot(env, true);
      try {
        assert.equal(reopened.MeowPantry.Storage.isPhotoReadOnly(), false);
        assert.deepEqual(await itemPhotos(reopened, reopened.MeowPantry.state.items[0]), [photo]);
      } finally { reopened.close(); }
    } finally { env.db.close(); }
  }
  const failures = [];
  for (const scenario of ['invalid IndexedDB settings', 'failed IndexedDB read']) {
    const env = await setup();
    try {
      if (scenario === 'invalid IndexedDB settings') {
        await new Promise((resolve, reject) => {
          const tx = env.db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put('{invalid', keys.settings);
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
      }
      env.local.set(keys.local, JSON.stringify({
        items: [{ ...newerItem, images: [] }], logs: [], stockHistory: [],
        settings: { lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: false }
      }));
      const beforeLocal = Array.from(env.local);
      const beforeIdb = await readDb(env.db);
      if (scenario === 'failed IndexedDB read') {
        const open = env.factory.open.bind(env.factory);
        env.factory.open = (...args) => {
          const request = open(...args);
          request.addEventListener('success', () => {
            const transaction = request.result.transaction.bind(request.result);
            request.result.transaction = (...txArgs) => {
              const tx = transaction(...txArgs);
              if (txArgs[1] === 'readonly') queueMicrotask(() => tx.abort());
              return tx;
            };
          });
          return request;
        };
      }
      const window = await boot(env, true);
      try {
        assert.deepEqual(await readDb(env.db), beforeIdb, scenario + ': IndexedDB must not be overwritten');
        assert.deepEqual(Array.from(env.local), beforeLocal, scenario + ': local storage must not be overwritten');
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, scenario + ': must enter protection');
      } finally { window.close(); }
    } catch (error) {
      failures.push(scenario + ': ' + error.message);
    } finally { env.db.close(); }
  }
  for (const key of [keys.items, keys.settings, keys.logs, keys.history]) {
    for (const defect of ['parse', 'structure', 'read', 'missing']) {
      if (key === keys.history && defect === 'missing') continue;
      const env = await setup();
      env.local.set(keys.local, JSON.stringify({
        items: [item], logs: [], stockHistory: [],
        settings: { lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: false }
      }));
      try {
        await new Promise((resolve, reject) => {
          const tx = env.db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          if (defect === 'missing') store.delete(key);
          if (defect === 'parse') store.put('{invalid', key);
          if (defect === 'structure') store.put(key === keys.settings ? '[]' : '{}', key);
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        if (defect === 'read') {
          const open = env.factory.open.bind(env.factory);
          env.factory.open = (...args) => {
            const request = open(...args);
            request.addEventListener('success', () => {
              const transaction = request.result.transaction.bind(request.result);
              request.result.transaction = (...txArgs) => {
                const tx = transaction(...txArgs);
                if (txArgs[1] === 'readonly') {
                  const objectStore = tx.objectStore.bind(tx);
                  tx.objectStore = name => {
                    const store = objectStore(name);
                    const get = store.get.bind(store);
                    store.get = requested => {
                      const result = get(requested);
                      if (requested === key) queueMicrotask(() => tx.abort());
                      return result;
                    };
                    return store;
                  };
                }
                return tx;
              };
            });
            return request;
          };
        }
        for (let restart = 0; restart < 2; restart++) {
          const window = await boot(env, true);
          try {
            assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, `${key} ${defect}: protection`);
            assert.deepEqual(await readDb(env.db), beforeDb, `${key} ${defect}: IndexedDB unchanged`);
            assert.deepEqual(Array.from(env.local), beforeLocal, `${key} ${defect}: local storage unchanged`);
            const warning = window.document.getElementById('storageWriteWarning');
            assert.equal(warning.classList.contains('hidden-view'), false);
            assert.equal(warning.textContent, '数据可能不完整，已进入只读保护。本版本暂不支持在此状态下继续编辑，请勿清除浏览器数据。 ' +
              (defect === 'read' ? '主存储读取失败，无法确认原数据。' :
                defect === 'missing' ? '主存储数据不完整，无法确认原数据。' :
                  defect === 'parse' ? '主存储数据解析失败，无法确认原数据。' : '主存储数据结构无效，无法确认原数据。'));
          } finally { window.close(); }
        }
      } catch (error) {
        failures.push(`${key} ${defect}: ${error.message}`);
      } finally { env.db.close(); }
    }
  }
  for (const key of [keys.items, keys.settings, keys.logs, keys.history]) {
    for (const defect of ['parse', 'structure']) {
      const env = await setup();
      env.local.clear();
      try {
        await new Promise((resolve, reject) => {
          const tx = env.db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          store.put(JSON.stringify([{ id: 'preview-log', date: '2025-01-01', name: '记录' }]), keys.logs);
          store.put(JSON.stringify([{ id: 'preview-history', date: '2025-01-01', name: '流水' }]), keys.history);
          store.put(defect === 'parse' ? '{invalid' : (key === keys.settings ? '[]' : '{}'), key);
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        for (let restart = 0; restart < 2; restart++) {
          const window = await boot(env, true);
          try {
            const state = window.MeowPantry.state;
            assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, `${key} ${defect}: protection`);
            assert.deepEqual(Array.from(state.items, row => row.id), key === keys.items ? [] : [item.id],
              `${key} ${defect}: readable products are available for preview`);
            assert.deepEqual(Array.from(state.logs, row => row.id), key === keys.logs ? [] : ['preview-log'],
              `${key} ${defect}: readable logs are available for preview`);
            assert.deepEqual(Array.from(state.stockHistory, row => row.id), key === keys.history ? [] : ['preview-history'],
              `${key} ${defect}: readable history is available for preview`);
            assert.equal(state.storageHealth.hasPreRestoreSnapshot, true, `${key} ${defect}: readable snapshot is available`);
            assert.deepEqual(await readDb(env.db), beforeDb, `${key} ${defect}: IndexedDB unchanged`);
            assert.deepEqual(Array.from(env.local), beforeLocal, `${key} ${defect}: local storage unchanged`);
          } finally { window.close(); }
        }
      } finally { env.db.close(); }
    }
  }
  for (const explicitEmpty of [false, true]) {
    const env = await setup();
    if (explicitEmpty) {
      env.local.set(keys.local, JSON.stringify({ ...slim, items: [{ ...newerItem, images: [] }] }));
    }
    try {
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put('{invalid', keys.logs);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      for (let restart = 0; restart < 2; restart++) {
        const window = await boot(env, true);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
          assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), [],
            'ambiguous omitted photos and explicit deletions are not replaced with old photos');
          assert.match(window.document.getElementById('storageWriteWarning').textContent,
            /预览的照片可能是旧版本，未保存成功的新照片无法从这里找回。.*主存储数据解析失败/);
          assert.deepEqual(await readDb(env.db), beforeDb);
          assert.deepEqual(Array.from(env.local), beforeLocal);
        } finally { window.close(); }
      }
    } finally { env.db.close(); }
  }
  for (const retainedKeys of [
    [keys.items, keys.settings],
    [keys.items, keys.settings, keys.logs]
  ]) {
    const env = await setup();
    env.local.clear();
    try {
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        const store = tx.objectStore('kv');
        for (const key of [keys.items, keys.settings, keys.logs, keys.history]) {
          if (!retainedKeys.includes(key)) store.delete(key);
        }
        store.put(JSON.stringify({ lastSavedAt: 1000, pantryHistoryHintSeen: true }), keys.settings);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const observer = observeWrites(env);
      try {
        for (let restart = 0; restart < 2; restart++) {
          const window = await boot(env, true);
          try {
            const storage = window.MeowPantry.Storage;
            assert.equal(storage.isPhotoReadOnly(), true, 'an unversioned partial group has no proven migration format');
            assert.equal(window.MeowPantry.state.items[0].id, item.id);
            assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), [photo]);
            assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
            assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
            assert.deepEqual(await readDb(env.db), beforeDb);
            assert.deepEqual(Array.from(env.local), beforeLocal);
            observer.check();
          } finally { window.close(); }
        }
      } finally { observer.close(); }
    } finally { env.db.close(); }
  }
  for (let missingMask = 1; missingMask < 15; missingMask++) {
    if (missingMask === 8 || missingMask === 12) continue;
    const env = await setup();
    env.local.set(keys.local, JSON.stringify({
      items: [item], logs: [], stockHistory: [],
      settings: { lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true }
    }));
    try {
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        const store = tx.objectStore('kv');
        [keys.items, keys.settings, keys.logs, keys.history].forEach((key, index) => {
          if (missingMask & (1 << index)) store.delete(key);
        });
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      for (let restart = 0; restart < 2; restart++) {
        const window = await boot(env, true);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, `partial key mask ${missingMask}`);
          assert.deepEqual(await readDb(env.db), beforeDb);
          assert.deepEqual(Array.from(env.local), beforeLocal);
        } finally { window.close(); }
      }
    } finally { env.db.close(); }
  }
  for (const source of ['local', 'indexedDB']) {
    for (const key of [keys.logs, keys.history, keys.snapshot]) {
      const env = await setup();
      env.local.clear();
      try {
        await new Promise((resolve, reject) => {
          const tx = env.db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          for (const name of [keys.items, keys.settings, keys.logs, keys.history, keys.snapshot]) store.delete(name);
          if (source === 'indexedDB') store.put(key === keys.snapshot ? '{"items":[]}' : '[]', key);
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        if (source === 'local') env.local.set(key, key === keys.snapshot ? '{"items":[]}' : '[]');
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        for (let restart = 0; restart < 2; restart++) {
          const window = await boot(env, true);
          try {
            assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, `${source} ${key}: protection`);
            assert.equal(window.MeowPantry.state.items.some(row => row.isSample), false, `${source} ${key}: no sample data`);
            if (source === 'indexedDB' && key === keys.snapshot) {
              assert.equal(window.MeowPantry.state.storageHealth.hasPreRestoreSnapshot, true,
                'the readable IndexedDB snapshot is visible in protection');
            }
            assert.deepEqual(await readDb(env.db), beforeDb);
            assert.deepEqual(Array.from(env.local), beforeLocal);
          } finally { window.close(); }
        }
      } finally { env.db.close(); }
    }
  }
  {
    const env = await setup();
    env.local.clear();
    try {
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        const store = tx.objectStore('kv');
        for (const key of [keys.items, keys.settings, keys.logs, keys.history, keys.snapshot]) store.delete(key);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), false, 'confirmed first use is not protected');
        assert.ok(window.MeowPantry.state.items.length > 0);
        assert.ok(window.MeowPantry.state.items.every(row => row.isSample));
        assert.ok(JSON.parse((await readDb(env.db))[0]).every(row => row.isSample));
        assert.ok(JSON.parse(env.local.get(keys.local)).items.every(row => row.isSample));
      } finally { window.close(); }
    } finally { env.db.close(); }
  }
  {
    const env = await setup();
    env.local.clear();
    try {
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        const store = tx.objectStore('kv');
        for (const key of [keys.items, keys.settings, keys.logs, keys.history, keys.snapshot]) store.delete(key);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const unavailable = await boot(env, false);
      try {
        assert.equal(unavailable.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(unavailable.MeowPantry.state.items.some(row => row.isSample), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { unavailable.close(); }
      const recovered = await boot(env, true);
      try {
        assert.equal(recovered.MeowPantry.Storage.isPhotoReadOnly(), false);
        assert.ok(recovered.MeowPantry.state.items.length > 0);
        assert.ok(recovered.MeowPantry.state.items.every(row => row.isSample));
        assert.ok(JSON.parse((await readDb(env.db))[0]).every(row => row.isSample));
      } finally { recovered.close(); }
    } finally { env.db.close(); }
  }
  {
    const env = await setup();
    env.local.clear();
    env.local.set(keys.snapshot, '{"items":[]}');
    const beforeDb = await readDb(env.db);
    const beforeLocal = Array.from(env.local);
    try {
      for (let restart = 0; restart < 2; restart++) {
        const window = await boot(env, false);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
          assert.equal(window.MeowPantry.state.items.some(row => row.isSample), false);
          assert.match(window.document.getElementById('storageWriteWarning').textContent, /无法打开主存储/);
          assert.deepEqual(await readDb(env.db), beforeDb);
          assert.deepEqual(Array.from(env.local), beforeLocal);
        } finally { window.close(); }
      }
    } finally { env.db.close(); }
  }
  {
    const env = await setup();
    const full = { items: [item], logs: [], stockHistory: [],
      settings: { lastSavedAt: 2000, pantryHistoryHintSeen: true, lsSlimMode: false } };
    env.local.set(keys.local, JSON.stringify(full));
    try {
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        const store = tx.objectStore('kv');
        for (const key of [keys.items, keys.settings, keys.logs, keys.history]) store.delete(key);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), false, 'empty IndexedDB with full local copy is allowed');
        assert.equal(window.MeowPantry.state.items[0].id, item.id);
        assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), [photo]);
        assert.equal(JSON.parse(env.local.get(keys.local)).settings.lsSlimMode, true);
        assert.equal(JSON.parse(env.local.get(keys.local)).items[0].photoIds.length, 1);
      } finally { window.close(); }
    } finally { env.db.close(); }
  }
  {
    const env = await setup();
    env.local.clear();
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify({ lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true }), keys.settings);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const beforeIdb = await readDb(env.db);
    const beforeLocal = Array.from(env.local);
    try {
      const first = await boot(env, false);
      let firstProtected;
      try {
        firstProtected = first.MeowPantry.Storage.isPhotoReadOnly();
        assert.deepEqual(await readDb(env.db), beforeIdb, 'unavailable IndexedDB must leave IndexedDB unchanged');
        assert.deepEqual(Array.from(env.local), beforeLocal, 'unavailable IndexedDB must not create local example data');
      } finally { first.close(); }
      const second = await boot(env, true);
      let secondProtected;
      try {
        secondProtected = second.MeowPantry.Storage.isPhotoReadOnly();
        assert.equal(second.MeowPantry.state.items[0].id, item.id);
        assert.deepEqual(await itemPhotos(second, second.MeowPantry.state.items[0]), [photo]);
      } finally { second.close(); }
      const afterIdb = await readDb(env.db);
      assert.equal(JSON.parse(afterIdb[1]).schemaVersion, 5);
      assert.equal(JSON.parse(env.local.get(keys.local)).settings.lsSlimMode, true);
      assert.equal(JSON.parse(afterIdb[0])[0].id, item.id, 'restored IndexedDB must retain the original product');
      assert.equal(JSON.parse(afterIdb[0])[0].photoIds.length, 1, 'restored IndexedDB must retain the original photo');
      assert.equal(firstProtected, true);
      assert.equal(secondProtected, false, 'a successful later read can load the intact IndexedDB data');
    } catch (error) {
      failures.push('unavailable IndexedDB followed by restart: ' + error.message);
    } finally { env.db.close(); }
  }
  {
    const remaining = { ...item, id: 'keep-test', name: '保留的商品' };
    const env = await setup([item, remaining]);
    env.local.delete(keys.local);
    env.local.set(keys.items, JSON.stringify([item, remaining]));
    env.local.set(keys.settings, JSON.stringify({ lastSavedAt: 1000, pantryHistoryHintSeen: true }));
    env.local.set(keys.logs, '[]');
    env.local.set(keys.history, '[]');
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify({ lastSavedAt: 1000, pantryHistoryHintSeen: true }), keys.settings);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const legacyBefore = env.local.get(keys.items);
    try {
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        const save = storage.saveToStorage;
        let reportDelete;
        const deleteSaved = new Promise(resolve => { reportDelete = resolve; });
        storage.saveToStorage = function (silent, callback, options) {
          return save(silent, function () {
            reportDelete(arguments[0]);
            if (callback) callback.apply(null, arguments);
          }, options);
        };
        const button = window.document.querySelector('[data-action="delete"][data-id="photo-test"]');
        assert.ok(button, 'the real delete action is available');
        button.click();
        window.document.getElementById('confirmOkBtn').click();
        assert.equal(await deleteSaved, true, 'delete confirmation waits for its completed save');
        storage.saveToStorage = save;
        assert.equal(window.MeowPantry.state.items.some(row => row.id === item.id), false);
        assert.equal(env.local.get(keys.items), legacyBefore, 'a successful delete does not rewrite legacy split keys');
        assert.equal(JSON.parse(env.local.get(keys.local)).items.some(row => row.id === item.id), false);
        const authority = storage.getVerifiedAuthority();
        assert.equal(authority.status, 'protocol2-ready');
        assert.equal(authority.data.items.some(row => row.id === item.id), false,
          'the protocol 2 authority records the completed deletion');
      } finally { window.close(); }
      const reopened = await boot(env, true);
      try {
        assert.equal(reopened.MeowPantry.Storage.isPhotoReadOnly(), false, 'a normally saved deletion must not be protected on restart');
        assert.equal(reopened.MeowPantry.state.items.some(row => row.id === item.id), false);
        assert.equal(JSON.parse(env.local.get(keys.items)).some(row => row.id === item.id), true);
      } finally { reopened.close(); }
    } finally { env.db.close(); }
  }
  const cases = [
    { name: 'unavailable', available: false, items: [item], photos: 0 },
    { name: 'available', available: true, items: [item], photos: 0 },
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
          assert.equal(window.MeowPantry.getItemImages(window.MeowPantry.state.items[0]).length, scenario.photos);
          assert.match(window.document.getElementById('storageWriteWarning').textContent, /只读/);
          const warning = window.document.getElementById('storageWriteWarning');
          const canReadIdb = scenario.available && scenario.items !== null && !scenario.readFailure;
          assert.equal(warning.textContent, '数据可能不完整，已进入只读保护。本版本暂不支持在此状态下继续编辑，请勿清除浏览器数据。' +
            (canReadIdb ? ' 预览的照片可能是旧版本，未保存成功的新照片无法从这里找回。' : ' 暂时无法核对原有照片。') +
            (scenario.readFailure ? ' 主存储读取失败，无法确认原数据。' :
              !scenario.available ? ' 无法打开主存储，无法确认是否有原数据。' :
              scenario.name === 'empty' ? ' 主存储数据不完整，无法确认原数据。' : ''));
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
          const request = env.factory.open('MeowPantryLocalDB', 6);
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
    await new Promise((resolve, reject) => {
      const tx = control.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify([oldItem]), keys.items);
      tx.objectStore('kv').put(JSON.stringify(settings), keys.settings);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const beforeControl = control.local.get(keys.local);
    const normal = await boot(control, true, true);
    try {
      assert.equal(normal.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.deepEqual(control.saves, [true], 'legacy migration must cause the startup write');
      assert.notEqual(control.local.get(keys.local), beforeControl);
      const migrated = JSON.parse(control.local.get(keys.local)).items[0];
      assert.equal(migrated.unit_net_weight_g, 1000);
      assert.match(migrated.notes, /包装补充：1kg/);
      assert.equal(normal.MeowPantry.Storage.getVerifiedAuthority().data.items[0].photoIds.length, 1,
        'the protocol 2 authority retains the migrated photo reference');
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
        assert.deepEqual(await itemPhotos(protectedWindow, protectedWindow.MeowPantry.state.items[0]), [photo]);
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
      assert.deepEqual(Array.from(items.find(row => row.id === item.id).images), []);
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
  {
    const settings = { pantryHistoryHintSeen: true };
    const env = await setup([item], 6, settings);
    const mirroredItem = { ...item };
    delete mirroredItem.images;
    env.local.set(keys.local, JSON.stringify({
      ...slim, items: [mirroredItem], settings: { ...settings, lastSavedAt: 1000, lsSlimMode: true }
    }));
    env.local.set(keys.items, JSON.stringify([newerItem]));
    env.local.set(keys.settings, JSON.stringify({ lastSavedAt: 500, lsSlimMode: false }));
    env.local.set(keys.logs, '[]');
    env.local.set(keys.history, '[]');
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    const window = await boot(env, true);
    try {
      const { Storage, state } = window.MeowPantry;
      assert.equal(Storage.isPhotoReadOnly(), false);
      assert.deepEqual(await itemPhotos(window, state.items[0]), [photo]);
      assert.equal(JSON.parse(env.local.get(keys.local)).settings.lsSlimMode, true);
      assert.equal(JSON.parse((await readDb(env.db))[1]).schemaVersion, 5);
      assert.deepEqual([...env.local].filter(([key]) => ![keys.local, keys.snapshot].includes(key)),
        beforeLocal.filter(([key]) => ![keys.local, keys.snapshot].includes(key)));
      env.failFullLocal = true;
      assert.equal(await new Promise(resolve => Storage.saveToStorage(false, resolve)), true);
    } finally { window.close(); }
    const restarted = await boot(env, true);
    try {
      assert.equal(restarted.MeowPantry.Storage.isPhotoReadOnly(), false);
      assert.deepEqual(await itemPhotos(restarted, restarted.MeowPantry.state.items[0]), [photo]);
    } finally { restarted.close(); env.db.close(); }
  }
  for (const scenario of [
    { name: 'older IndexedDB', available: true, idbTime: 1000, protected: true },
    { name: 'unavailable IndexedDB', available: false, idbTime: 1000, protected: true },
    { name: 'failed IndexedDB read', available: true, idbTime: 1000, protected: true, readFailure: true },
    { name: 'empty IndexedDB', available: true, idbTime: 1000, protected: true, empty: true },
    { name: 'equal IndexedDB with newer legacy', available: true, idbTime: 2000, protected: true },
    { name: 'newer IndexedDB with newer legacy', available: true, idbTime: 2500, protected: true },
    { name: 'equal IndexedDB selected', available: true, idbTime: 2000, legacyTime: 1500, protected: true },
    { name: 'newer IndexedDB selected', available: true, idbTime: 2500, legacyTime: 1500, protected: true }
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
            assert.equal(window.MeowPantry.state.items[0].quantity,
              scenario.idbTime > 2000 ? 2 : 1,
              'readonly preview selects the newer complete source without permitting writes');
            assert.match(window.document.getElementById('storageWriteWarning').textContent,
              scenario.idbTime === 2000
                ? /相同时间的主数据存在冲突/
                : scenario.idbTime > 2000
                  ? /缺少提交标识且本地主数据内容不一致/
                  : /另有时间戳较新的旧版数据，当前预览可能不完整/);
            if (!scenario.legacyTime && scenario.idbTime <= 2000) {
              assert.match(window.document.getElementById('storageWriteWarning').textContent,
                /另有时间戳较新的旧版数据，当前预览可能不完整/);
            }
            assert.deepEqual(Array.from(env.local), beforeLocal, scenario.name + ': local storage unchanged');
            assert.deepEqual(afterIdb, beforeIdb, scenario.name + ': IndexedDB unchanged');
          } else if (scenario.legacyTime) {
            assert.equal(window.MeowPantry.state.items[0].quantity, 2, scenario.name);
            assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), [photo], scenario.name);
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
    const beforeLocal = Array.from(env.local);
    try {
      window.MeowPantry.state.items[0].quantity = 1;
      delete window.MeowPantry.state.items[0].photoIds;
      window.MeowPantry.state.items[0].images = [photo, 'data:image/jpeg;base64,QkJCQkJCQkJCQkJC'];
      env.failFullLocal = true;
      let abortAfterRead = false;
      const connection = await new Promise(resolve => window.MeowPantry.Storage.openIDB(resolve));
      const transaction = connection.transaction.bind(connection);
      connection.transaction = (...args) => {
          const tx = transaction(...args);
          if (args[1] !== 'readwrite') return tx;
          const objectStore = tx.objectStore.bind(tx);
          tx.objectStore = name => {
            const store = objectStore(name);
            const put = store.put.bind(store);
            store.put = (...putArgs) => {
              const request = put(...putArgs);
              if (!abortAfterRead) {
                abortAfterRead = true;
                queueMicrotask(() => tx.abort());
              }
              return request;
            };
            return store;
          };
          return tx;
        };
      assert.equal(await new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve)), false);
      assert.equal(abortAfterRead, true, 'the write transaction aborts after the settings read');
      assert.deepEqual(Array.from(env.local), beforeLocal, 'an aborted IndexedDB write cannot update the local mirror');
      assert.deepEqual(await readDb(env.db), beforeIdb, 'aborted transaction preserves old photos');
    } finally { window.close(); }
    env.failFullLocal = false;
    for (let restart = 0; restart < 2; restart++) {
      const reloaded = await boot(env, availableOnRestart);
      try {
        assert.equal(reloaded.MeowPantry.Storage.isPhotoReadOnly(), !availableOnRestart);
        assert.equal(reloaded.MeowPantry.state.items[0].quantity, 2);
        assert.deepEqual(availableOnRestart ? await itemPhotos(reloaded, reloaded.MeowPantry.state.items[0]) : reloaded.MeowPantry.getItemImages(reloaded.MeowPantry.state.items[0]).length, availableOnRestart ? [photo] : 1);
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
      for (const id of ['clearSamplesBtn', 'openAddModalBtn', 'clearAllDataBtn', 'settingsZipBackupBtn']) {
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
      // 凌晨 2 点前默认停在前一天，这里要看日历上的今天
      window.MeowPantry.App.selectLogDate(today);
      window.MeowPantry.UI.renderDailyView();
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
    try {
      const beforeLocal = Array.from(env.local);
      const beforeDb = await readDb(env.db);
      for (let restart = 0; restart < 2; restart++) {
        const window = await boot(env, false);
        try {
          const storage = window.MeowPantry.Storage;
          assert.equal(storage.isPhotoReadOnly(), true);
          assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), withPhoto ? [photo] : []);
          assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
          assert.equal(storage.validateAndParseBackup(JSON.stringify({ items: [item] })).ok, true);
          assert.deepEqual(Array.from(env.local), beforeLocal);
          assert.deepEqual(await readDb(env.db), beforeDb);
        } finally { window.close(); }
      }
    } finally {
      env.db.close();
    }
    const legacy = await setup();
    legacy.local.clear();
    legacy.local.set(keys.items, JSON.stringify([{ ...item, images: [] }]));
    legacy.local.set(keys.settings, JSON.stringify({ lastSavedAt: 2000 }));
    try {
      const beforeLocal = Array.from(legacy.local);
      const beforeDb = await readDb(legacy.db);
      for (let restart = 0; restart < 2; restart++) {
        const oldWindow = await boot(legacy, false);
        try {
          assert.equal(oldWindow.MeowPantry.Storage.isPhotoReadOnly(), true);
          assert.deepEqual(await itemPhotos(oldWindow, oldWindow.MeowPantry.state.items[0]), []);
          assert.equal(await new Promise(resolve => oldWindow.MeowPantry.Storage.saveToStorage(false, resolve)), false);
          assert.deepEqual(Array.from(legacy.local), beforeLocal);
          assert.deepEqual(await readDb(legacy.db), beforeDb);
        } finally { oldWindow.close(); }
      }
    } finally {
      legacy.db.close();
    }
  }
  {
    const env = await setup();
    const complete = { items: [item], logs: [], stockHistory: [],
      settings: { lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true } };
    env.local.set(keys.local, JSON.stringify(complete));
    env.failLocalReadKey = keys.snapshot;
    const before = Array.from(env.local);
    const window = await boot(env, false);
    try {
      assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, 'unavailable IndexedDB remains protected');
      assert.equal(window.MeowPantry.state.items[0].id, item.id);
      assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), [photo]);
      assert.deepEqual(Array.from(env.local), before);
    } finally { window.close(); env.db.close(); }
  }
  {
    const env = await setup([item], 1);
    env.local.clear();
    const before = await readDb(env.db);
    const blockedWindow = await boot(env, true);
    try {
      assert.equal(blockedWindow.MeowPantry.Storage.isPhotoReadOnly(), true,
        'a blocked v1-to-v3 upgrade must stay protected');
      assert.equal(await new Promise(resolve =>
        blockedWindow.MeowPantry.Storage.saveToStorage(false, resolve)), false);
      assert.deepEqual(await readDb(env.db), before, 'a blocked upgrade cannot alter v1 main data');
      assert.deepEqual(Array.from(env.local), []);
    } finally {
      blockedWindow.close();
      env.db.close();
    }

    const upgradedDb = await new Promise((resolve, reject) => {
      const request = env.factory.open('MeowPantryLocalDB', 6);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      assert.equal(upgradedDb.version, 6);
      assert.deepEqual((await readDb(upgradedDb)).slice(0, 4), before.slice(0, 4),
        'the version gate preserves every legacy record');
    } finally { upgradedDb.close(); }

    const recovered = await boot(env, true);
    try {
      assert.equal(recovered.MeowPantry.Storage.isPhotoReadOnly(), false,
        'a fresh full read after closing the old connection restores normal access');
      assert.equal(recovered.MeowPantry.state.items[0].id, item.id);
    } finally { recovered.close(); }
  }
  if (failures.length) throw new Error(failures.join('\n'));
  console.log('Photo protection restart tests passed');
}

if (require.main === module) {
  run().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { itemPhotos, setup, readDb, boot, keys, newerItem, observeWrites };
