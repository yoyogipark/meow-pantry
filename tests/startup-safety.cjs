const assert = require('node:assert/strict');
const { setup, readDb, boot, keys, newerItem } = require('./photo-protection.cjs');

async function writeDb(env, updates) {
  await new Promise((resolve, reject) => {
    const tx = env.db.transaction('kv', 'readwrite');
    const store = tx.objectStore('kv');
    for (const [key, value] of updates) store.put(value, key);
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

async function run() {
  const failures = [];
  async function check(name, test) {
    try {
      await test();
      console.log(name + ' pass');
    } catch (error) {
      failures.push(name + ': ' + (error.stack || error.message));
    }
  }

  for (const slim of [false, true]) {
    for (const defect of ['read', 'parse']) {
      await check(`local ${slim ? 'slim' : 'full'} ${defect}`, async () => {
        const env = await setup();
        const copy = {
          items: [{ ...newerItem, quantity: 9 }], logs: [], stockHistory: [],
          settings: { lastSavedAt: 2000, lsSlimMode: slim, pantryHistoryHintSeen: true }
        };
        env.local.set(keys.local, defect === 'parse' ? JSON.stringify(copy).slice(0, -1) : JSON.stringify(copy));
        if (defect === 'read') env.failLocalReadKey = keys.local;
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        try {
          const window = await boot(env, true);
          try {
            const storage = window.MeowPantry.Storage;
            assert.equal(storage.isPhotoReadOnly(), true);
            assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
            assert.deepEqual(await readDb(env.db), beforeDb);
            assert.deepEqual(Array.from(env.local), beforeLocal);
          } finally { window.close(); }
        } finally { env.db.close(); }
      });
    }
  }

  await check('unavailable IndexedDB with full local copy', async () => {
    const env = await setup();
    try {
      const item = JSON.parse((await readDb(env.db))[0])[0];
      env.local.set(keys.local, JSON.stringify({
        items: [item], logs: [], stockHistory: [],
        settings: { lastSavedAt: 2000, lsSlimMode: false }
      }));
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      for (let restart = 0; restart < 2; restart++) {
        const window = await boot(env, false);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
          assert.equal(window.MeowPantry.state.items[0].id, item.id);
          assert.equal(await new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve)), false);
          assert.deepEqual(await readDb(env.db), beforeDb);
          assert.deepEqual(Array.from(env.local), beforeLocal);
        } finally { window.close(); }
      }
    } finally { env.db.close(); }
  });

  await check('newer readable IndexedDB partition', async () => {
    const env = await setup();
    try {
      await writeDb(env, [
        [keys.settings, JSON.stringify({ lastSavedAt: 3000, lsSlimMode: false })],
        [keys.logs, '{invalid']
      ]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(window.MeowPantry.state.items[0].quantity, 2);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('ambiguous omitted photo is not rehydrated', async () => {
    const env = await setup();
    const beforeDb = await readDb(env.db);
    const beforeLocal = Array.from(env.local);
    try {
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(Array.from(window.MeowPantry.state.items[0].images), []);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('equal timestamp complete copies with conflict', async () => {
    const env = await setup();
    try {
      const item = JSON.parse((await readDb(env.db))[0])[0];
      await writeDb(env, [[keys.settings, JSON.stringify({ lastSavedAt: 2000, lsSlimMode: false })]]);
      env.local.set(keys.local, JSON.stringify({
        items: [{ ...item, quantity: 9 }], logs: [], stockHistory: [],
        settings: { lastSavedAt: 2000, lsSlimMode: false }
      }));
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('snapshot corruption is isolated from main data', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
      await writeDb(env, [[keys.settings, JSON.stringify(settings)], [keys.snapshot, '{invalid']]);
      env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
      env.local.delete(keys.snapshot);
      const beforeDb = await readDb(env.db);
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        assert.equal(storage.isPhotoReadOnly(), false);
        assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
        assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
        assert.equal((await readDb(env.db))[4], beforeDb[4]);
        assert.equal(env.local.has(keys.snapshot), false);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('mixed preview does not show cross-source statistics', async () => {
    const env = await setup();
    try {
      await writeDb(env, [
        [keys.settings, JSON.stringify({ lastSavedAt: 3000, lsSlimMode: false })],
        [keys.logs, '{invalid']
      ]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        window.document.getElementById('navBtnStats').click();
        const value = window.document.getElementById('forecastValues');
        const hidden = element => {
          for (let node = element; node; node = node.parentElement) {
            if (node.hidden || node.classList.contains('hidden-view')) return true;
          }
          return false;
        };
        assert.ok(hidden(value) || !value.textContent.includes('在库价值'),
          'cross-source statistics must not be presented as reliable values');
        assert.match(window.document.getElementById('viewStats').textContent, /无法核对|不可用|不完整/);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('legacy slim preview does not resurrect historical photos', async () => {
    const env = await setup();
    try {
      env.local.delete(keys.local);
      env.local.set(keys.items, JSON.stringify([newerItem]));
      env.local.set(keys.settings, JSON.stringify({ lastSavedAt: 2000, lsSlimMode: true }));
      env.local.set(keys.logs, '[]');
      env.local.set(keys.history, '[]');
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(Array.from(window.MeowPantry.state.items[0].images), []);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('restore checks all main keys before writing', async () => {
    for (const key of [keys.items, keys.settings, keys.logs, keys.history]) {
      const env = await setup();
      try {
        const [rawItems] = await readDb(env.db);
        const settings = { lastSavedAt: 1000, lsSlimMode: false };
        env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
        const window = await boot(env, true);
        try {
          const storage = window.MeowPantry.Storage;
          assert.equal(storage.isPhotoReadOnly(), false);
          const backup = storage.validateAndParseBackup(JSON.stringify(storage.buildBackupObject()));
          assert.equal(backup.ok, true);
          await writeDb(env, [[key, '{invalid']]);
          const beforeDb = await readDb(env.db);
          const beforeLocal = Array.from(env.local);
          assert.equal(await new Promise(resolve => storage.applyBackupData(backup, true, resolve)), false, key);
          assert.deepEqual(await readDb(env.db), beforeDb, key);
          assert.deepEqual(Array.from(env.local), beforeLocal, key);
        } finally { window.close(); }
      } finally { env.db.close(); }
    }
  });

  await check('retry of empty readable stores does not write sample data', async () => {
    const env = await setup();
    try {
      env.local.clear();
      await writeDb(env, [[keys.items, '{invalid']]);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        await new Promise((resolve, reject) => {
          const tx = env.db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          for (const key of [keys.items, keys.settings, keys.logs, keys.history, keys.snapshot]) store.delete(key);
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        await new Promise(resolve => window.MeowPantry.Storage.loadFromStorage(resolve, { retry: true }));
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('unreadable partitions are not displayed as empty or zero', async () => {
    for (const [key, selector] of [
      [keys.items, '#pantryList'],
      [keys.logs, '#dailyFeedTimeline'],
      [keys.history, '#stockHistoryList']
    ]) {
      const env = await setup();
      try {
        env.local.clear();
        await writeDb(env, [[key, '{invalid']]);
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        const window = await boot(env, true);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
          if (key === keys.history) window.document.getElementById('openStockHistoryBtn').click();
          assert.match(window.document.querySelector(selector).textContent, /无法核对/, key);
          assert.deepEqual(await readDb(env.db), beforeDb);
          assert.deepEqual(Array.from(env.local), beforeLocal);
        } finally { window.close(); }
      } finally { env.db.close(); }
    }
  });

  await check('newer readable local partitions survive a corrupt partition', async () => {
    const env = await setup();
    try {
      env.local.set(keys.local, JSON.stringify({
        items: [{ ...newerItem, quantity: 9 }], logs: 'corrupt', stockHistory: [],
        settings: { lastSavedAt: 2000, lsSlimMode: false }
      }));
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(window.MeowPantry.state.items[0].quantity, 9);
        assert.equal(window.MeowPantry.Storage.getPreviewSources().logs, 'IndexedDB');
        assert.equal(window.MeowPantry.Storage.getPreviewSources().mixed, true);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('equal timestamp conflicting settings are protected', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      await writeDb(env, [[keys.settings, JSON.stringify({ lastSavedAt: 1000, lsSlimMode: false, warnDays: 30 })]]);
      env.local.set(keys.local, JSON.stringify({
        items: JSON.parse(rawItems), logs: [], stockHistory: [],
        settings: { lastSavedAt: 1000, lsSlimMode: false, warnDays: 60 }
      }));
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('snapshot cannot overwrite after main data becomes unreadable', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false };
      env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
      const window = await boot(env, true);
      try {
        await writeDb(env, [[keys.logs, '{invalid']]);
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        assert.equal(await new Promise(resolve => window.MeowPantry.Storage.savePreRestoreSnapshot(resolve)), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('malformed snapshot partitions are independently protected', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
      env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
      await writeDb(env, [[keys.settings, JSON.stringify(settings)],
        [keys.snapshot, JSON.stringify({ items: [], logs: 'corrupt', stockHistory: [] })]]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        assert.equal(storage.isPhotoReadOnly(), false);
        assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
        assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('write-time IndexedDB read failures do not fall back to writing', async () => {
    for (const key of [keys.items, keys.settings, keys.logs, keys.history]) {
      const env = await setup();
      try {
        const [rawItems] = await readDb(env.db);
        const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
        await writeDb(env, [[keys.settings, JSON.stringify(settings)]]);
        env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
        const window = await boot(env, true);
        try {
          const storage = window.MeowPantry.Storage;
          const db = await new Promise(resolve => storage.openIDB(resolve));
          const transaction = db.transaction.bind(db);
          db.transaction = (...args) => {
            const tx = transaction(...args);
            if (args[1] === 'readwrite') {
              const objectStore = tx.objectStore.bind(tx);
              tx.objectStore = name => {
                const store = objectStore(name);
                const get = store.get.bind(store);
                store.get = requestedKey => {
                  const request = get(requestedKey);
                  if (requestedKey === key) Object.defineProperty(request, 'result', {
                    get() { throw new Error('injected read failure'); }, set() {}
                  });
                  return request;
                };
                return store;
              };
            }
            return tx;
          };
          const beforeDb = await readDb(env.db);
          const beforeLocal = Array.from(env.local);
          assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false, key);
          assert.deepEqual(await readDb(env.db), beforeDb, key);
          assert.deepEqual(Array.from(env.local), beforeLocal, key);
        } finally { window.close(); }
      } finally { env.db.close(); }
    }
  });

  await check('modern IndexedDB missing record partitions is protected', async () => {
    const env = await setup();
    try {
      env.local.clear();
      await writeDb(env, [[keys.settings, JSON.stringify({ schemaVersion: 4, lastSavedAt: 1000 })]]);
      await new Promise((resolve, reject) => {
        const tx = env.db.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete(keys.logs);
        tx.objectStore('kv').delete(keys.history);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(await new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve)), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('equal timestamp slim copy with explicit conflict is protected', async () => {
    const env = await setup();
    try {
      env.local.set(keys.local, JSON.stringify({
        items: [{ ...newerItem, quantity: 9, images: [] }], logs: [], stockHistory: [],
        settings: { lastSavedAt: 1000, lsSlimMode: true }
      }));
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      for (let i = 0; i < 2; i++) {
        const window = await boot(env, true);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
          assert.deepEqual(await readDb(env.db), beforeDb);
          assert.deepEqual(Array.from(env.local), beforeLocal);
        } finally { window.close(); }
      }
    } finally { env.db.close(); }
  });

  await check('malformed item photo field cannot be overwritten', async () => {
    const damaged = { ...newerItem, images: 'damaged' };
    const env = await setup([damaged]);
    try {
      env.local.set(keys.local, JSON.stringify({
        items: [damaged], logs: [], stockHistory: [],
        settings: { lastSavedAt: 1000, lsSlimMode: false }
      }));
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.equal(await new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve)), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('snapshot with missing partitions cannot be restored or replaced', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
      env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
      await writeDb(env, [[keys.settings, JSON.stringify(settings)],
        [keys.snapshot, JSON.stringify({ items: [], savedAtMs: 2000 })]]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        assert.equal(storage.isPhotoReadOnly(), false);
        assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
        assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('mixed preview does not relabel old records with newer product data', async () => {
    const env = await setup([{ ...newerItem, name: '新商品' }]);
    try {
      env.local.set(keys.local, JSON.stringify({
        items: [{ ...newerItem, name: '旧商品' }],
        logs: [{ id: 'old-log', itemId: newerItem.id, date: '2020-01-01', category: 'can', name: '旧商品', amount: '1罐' }],
        stockHistory: [], settings: { lastSavedAt: 2000, lsSlimMode: false }
      }));
      await writeDb(env, [
        [keys.settings, JSON.stringify({ lastSavedAt: 3000, lsSlimMode: false })], [keys.logs, '{invalid']
      ]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.getPreviewSources().mixed, true);
        window.document.getElementById('navBtnDaily').click();
        window.document.getElementById('jumpToAllDatesBtn').click();
        assert.match(window.document.getElementById('dailyHistoryList').textContent, /旧商品/);
        assert.doesNotMatch(window.document.getElementById('dailyHistoryList').textContent, /新商品/);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('malformed main records cannot be automatically saved', async () => {
    for (const key of [keys.items, keys.logs, keys.history]) {
      const env = await setup();
      try {
        env.local.set(keys.local, JSON.stringify({
          items: [newerItem], logs: [], stockHistory: [],
          settings: { lastSavedAt: 500, lsSlimMode: false }
        }));
        await writeDb(env, [[key, '[null]']]);
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        const window = await boot(env, true);
        try {
          assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, key);
          assert.equal(await new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve)), false, key);
          assert.deepEqual(await readDb(env.db), beforeDb, key);
          assert.deepEqual(Array.from(env.local), beforeLocal, key);
        } finally { window.close(); }
      } finally { env.db.close(); }
    }
  });

  await check('unusable photo reference is preserved in read-only protection', async () => {
    const damaged = { ...newerItem, images: [null, 'broken'] };
    const env = await setup([damaged]);
    try {
      env.local.delete(keys.local);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('null IndexedDB snapshot is invalid, not absent', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
      env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
      await writeDb(env, [[keys.settings, JSON.stringify(settings)], [keys.snapshot, null]]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        assert.equal(storage.isPhotoReadOnly(), false);
        assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
        assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  await check('mixed preview does not associate products with another source history', async () => {
    const env = await setup([{ ...newerItem, name: '新商品' }]);
    try {
      env.local.set(keys.local, JSON.stringify({
        items: [{ ...newerItem, name: '旧商品' }], logs: [],
        stockHistory: [{ id: 'old-history', itemId: newerItem.id, name: '旧商品', action: 'adjust' }],
        settings: { lastSavedAt: 2000, lsSlimMode: false }
      }));
      await writeDb(env, [
        [keys.settings, JSON.stringify({ lastSavedAt: 3000, lsSlimMode: false })], [keys.history, '{invalid']
      ]);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
      const window = await boot(env, true);
      try {
        assert.equal(window.MeowPantry.Storage.getPreviewSources().mixed, true);
        window.MeowPantry.UI.openStockHistoryModal(newerItem.id, true);
        assert.doesNotMatch(window.document.getElementById('historyModalTitle').textContent, /新商品/);
        assert.match(window.document.getElementById('stockHistoryList').textContent, /旧商品/);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  if (failures.length) throw new Error(failures.join('\n\n'));
  console.log('Startup safety tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
