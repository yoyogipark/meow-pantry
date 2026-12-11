const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { setup, readDb, boot, keys, newerItem, observeWrites } = require('./photo-protection.cjs');

function assertOriginalValues(actual, expected, label) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), label + ' remains an array');
    assert.equal(actual.length, expected.length, label + ' length');
    expected.forEach((value, index) => assertOriginalValues(actual[index], value, label + '[' + index + ']'));
  } else if (expected && typeof expected === 'object') {
    assert.ok(actual && typeof actual === 'object' && !Array.isArray(actual), label + ' remains an object');
    for (const [key, value] of Object.entries(expected)) {
      assert.ok(Object.prototype.hasOwnProperty.call(actual, key), label + '.' + key + ' remains present');
      assertOriginalValues(actual[key], value, label + '.' + key);
    }
  } else assert.deepEqual(actual, expected, label);
}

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

  await check('protocol 2 restore ignores malformed legacy fixed keys', async () => {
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
          const beforeAuthority = storage.getVerifiedAuthority();
          const backup = storage.validateAndParseBackup(JSON.stringify(await storage.buildBackupObject()));
          assert.equal(backup.ok, true);
          await writeDb(env, [[key, '{invalid']]);
          const beforeDb = await readDb(env.db);
          const splitKeys = [keys.items, keys.settings, keys.logs, keys.history];
          const beforeSplitLocal = splitKeys.map(localKey => env.local.get(localKey));
          assert.equal(await new Promise(resolve => storage.applyBackupData(backup, true, resolve)), true, key);
          assert.deepEqual((await readDb(env.db)).slice(0, 4), beforeDb.slice(0, 4), key);
          assert.equal((await readDb(env.db))[[keys.items, keys.settings, keys.logs, keys.history].indexOf(key)],
            '{invalid', key + ' remains unchanged as a legacy key');
          assert.deepEqual(splitKeys.map(localKey => env.local.get(localKey)), beforeSplitLocal,
            key + ' does not import or rewrite local legacy partitions');
          assert.equal(storage.getVerifiedAuthority().status, 'protocol2-ready');
          assertOriginalValues(storage.getVerifiedAuthority().data, beforeAuthority.data,
            key + ' preserves all prior authoritative fields');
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
          if (key === keys.logs) window.MeowPantry.UI.switchTab('daily');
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

  await check('protocol 2 snapshot uses verified authority despite malformed legacy keys', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false };
      env.local.set(keys.local, JSON.stringify({
        items: JSON.parse(rawItems), logs: [], stockHistory: [], settings
      }));
      const window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        const beforeAuthority = storage.getVerifiedAuthority();
        await writeDb(env, [[keys.logs, '{invalid']]);
        const beforeDb = await readDb(env.db);
        const splitKeys = [keys.items, keys.settings, keys.logs, keys.history];
        const beforeSplitLocal = splitKeys.map(key => env.local.get(key));
        assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), true);
        const afterDb = await readDb(env.db);
        assert.deepEqual(afterDb.slice(0, 4), beforeDb.slice(0, 4),
          'protocol 2 does not write through malformed legacy fixed keys');
        assert.equal(afterDb[2], '{invalid');
        assert.equal(storage.getVerifiedAuthority().status, 'protocol2-ready');
        assert.deepEqual(storage.getVerifiedAuthority().data, beforeAuthority.data,
          'the snapshot commit uses the verified business root');
        assert.deepEqual(splitKeys.map(key => env.local.get(key)), beforeSplitLocal,
          'legacy local split sources are retained untouched');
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
      const window = await boot(env, true);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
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

  await check('protocol 2 authority read aborts do not fall back to writing', async () => {
    for (const key of [keys.commit, 'mp2/authority-floor', 'mp2/migration/p1-evidence']) {
      const env = await setup();
      try {
        const [rawItems] = await readDb(env.db);
        const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
        await writeDb(env, [[keys.settings, JSON.stringify(settings)]]);
        env.local.set(keys.local, JSON.stringify({
          items: JSON.parse(rawItems), logs: [], stockHistory: [], settings
        }));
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
                  if (requestedKey === key) request.addEventListener('success', () => tx.abort(), { once: true });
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
      const window = await boot(env, true);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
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
      const window = await boot(env, true);
      const beforeDb = await readDb(env.db);
      const beforeLocal = Array.from(env.local);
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

  await check('modern local split groups cannot replace missing partitions with empty arrays', async () => {
    for (const schemaVersion of [3, 4]) {
      for (const missing of [[keys.items], [keys.logs], [keys.history], [keys.logs, keys.history]]) {
        const env = await setup();
        try {
          await new Promise((resolve, reject) => {
            const tx = env.db.transaction('kv', 'readwrite');
            tx.objectStore('kv').delete(keys.logs);
            tx.objectStore('kv').delete(keys.history);
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
          });
          env.local.clear();
          for (const [key, value] of [
            [keys.items, JSON.stringify([{ ...newerItem, images: [] }])],
            [keys.settings, JSON.stringify({ schemaVersion, lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true })],
            [keys.logs, '[]'], [keys.history, '[]']
          ]) if (!missing.includes(key)) env.local.set(key, value);
          const beforeDb = await readDb(env.db);
          const beforeLocal = Array.from(env.local);
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              const storage = window.MeowPantry.Storage;
              assert.equal(storage.isPhotoReadOnly(), true, `${schemaVersion}: ${missing}`);
              assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
              assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
              assert.equal(storage.recordCompactSwipeHint(), false);
              assert.deepEqual(await readDb(env.db), beforeDb);
              assert.deepEqual(Array.from(env.local), beforeLocal);
            } finally { window.close(); }
          }
        } finally { env.db.close(); }
      }
    }
  });

  await check('malformed legacy photo aliases preserve every stored source across restarts', async () => {
    for (const alias of ['imageData', 'image']) {
      for (const value of ['broken', { originalReference: 'keep-this-value' }]) {
        for (const source of ['indexedDB', 'local', 'split']) {
          const damaged = { ...newerItem, [alias]: value };
          const env = await setup(source === 'indexedDB' ? [damaged] : [{ ...newerItem, images: [] }]);
          try {
            env.local.clear();
            if (source === 'local') env.local.set(keys.local, JSON.stringify({
              items: [damaged], logs: [], stockHistory: [],
              settings: { lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true }
            }));
            if (source === 'split') {
              env.local.set(keys.items, JSON.stringify([damaged]));
              env.local.set(keys.settings, JSON.stringify({ lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true }));
              env.local.set(keys.logs, '[]');
              env.local.set(keys.history, '[]');
            }
            const beforeDb = await readDb(env.db);
            const beforeLocal = Array.from(env.local);
            for (let restart = 0; restart < 2; restart++) {
              const window = await boot(env, true);
              try {
                const storage = window.MeowPantry.Storage;
                assert.equal(storage.isPhotoReadOnly(), true, `${alias}: ${source}`);
                assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
                assert.deepEqual(await readDb(env.db), beforeDb);
                assert.deepEqual(Array.from(env.local), beforeLocal);
              } finally { window.close(); }
            }
          } finally { env.db.close(); }
        }
      }
    }
  });

  await check('one-sided same-time settings cannot be overwritten by defaults', async () => {
    for (const side of ['indexedDB', 'local']) {
      for (const extra of [{ dailyFeedGrams: { dry: 456 } }, { profileName: '保留原设置' }]) {
        const env = await setup();
        try {
          const [rawItems] = await readDb(env.db);
          const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
          await writeDb(env, [[keys.settings, JSON.stringify({ ...settings, ...(side === 'indexedDB' ? extra : {}) })]]);
          env.local.set(keys.local, JSON.stringify({
            items: JSON.parse(rawItems), logs: [], stockHistory: [],
            settings: { ...settings, ...(side === 'local' ? extra : {}) }
          }));
          const beforeDb = await readDb(env.db);
          const beforeLocal = Array.from(env.local);
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              const storage = window.MeowPantry.Storage;
              assert.equal(storage.isPhotoReadOnly(), true, side);
              assert.match(window.document.getElementById('storageWriteWarning').textContent, /相同时间的主数据存在冲突/);
              assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
              assert.deepEqual(await readDb(env.db), beforeDb);
              assert.deepEqual(Array.from(env.local), beforeLocal);
            } finally { window.close(); }
          }
        } finally { env.db.close(); }
      }
    }
  });

  await check('unproven schema 2 and incomplete unversioned groups preserve legacy photos without migration', async () => {
    for (const alias of ['imageData', 'image']) {
      for (const schemaVersion of [undefined, 2]) {
        const reference = 'legacy-photo-reference-preserved-without-guessing-its-format';
        const legacyItem = { ...newerItem, [alias]: reference };
        const settings = { lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true,
          ...(schemaVersion === undefined ? {} : { schemaVersion }) };
        const env = await setup([legacyItem]);
        try {
          await writeDb(env, [[keys.settings, JSON.stringify(settings)]]);
          await new Promise((resolve, reject) => {
            const tx = env.db.transaction('kv', 'readwrite');
            tx.objectStore('kv').delete(keys.logs);
            tx.objectStore('kv').delete(keys.history);
            tx.oncomplete = resolve;
            tx.onabort = () => reject(tx.error);
          });
          env.local.clear();
          env.local.set(keys.items, JSON.stringify([legacyItem]));
          env.local.set(keys.settings, JSON.stringify(settings));
          const beforeLegacy = Array.from(env.local);
          const beforeDb = await readDb(env.db);
          const observer = observeWrites(env);
          try {
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              const storage = window.MeowPantry.Storage;
              assert.equal(storage.isPhotoReadOnly(), true);
              assert.deepEqual(Array.from(window.MeowPantry.state.items[0].images), [reference]);
              assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
              assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
              assert.deepEqual(await readDb(env.db), beforeDb);
              assert.deepEqual(Array.from(env.local), beforeLegacy);
              for (const [key, value] of beforeLegacy) assert.equal(env.local.get(key), value);
              assert.equal(JSON.parse((await readDb(env.db))[0])[0][alias], reference);
              assert.equal(env.local.has(keys.local), false, 'no replacement copy was manufactured');
              observer.check();
            } finally { window.close(); }
          }
          } finally { observer.close(); }
        } finally { env.db.close(); }
      }
    }
  });

  await check('damaged legacy photo snapshots remain independently protected', async () => {
    for (const alias of ['imageData', 'image']) {
      for (const source of ['indexedDB', 'local']) {
        const env = await setup();
        try {
          const [rawItems] = await readDb(env.db);
          const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
          await writeDb(env, [[keys.settings, JSON.stringify(settings)]]);
          env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
          const snapshot = JSON.stringify({ items: [{ ...newerItem, [alias]: 'broken' }], logs: [], stockHistory: [], settings });
          if (source === 'indexedDB') await writeDb(env, [[keys.snapshot, snapshot]]);
          else env.local.set(keys.snapshot, snapshot);
          const window = await boot(env, true);
          const beforeDb = await readDb(env.db);
          const beforeLocal = Array.from(env.local);
          try {
            const storage = window.MeowPantry.Storage;
            assert.equal(storage.isPhotoReadOnly(), false);
            assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
            assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
            assert.deepEqual(await readDb(env.db), beforeDb);
            assert.deepEqual(Array.from(env.local), beforeLocal);
            assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), true,
              'a bad snapshot does not block a safe main-data save');
            assert.equal((await readDb(env.db))[4], beforeDb[4]);
            assert.equal(env.local.get(keys.snapshot), new Map(beforeLocal).get(keys.snapshot));
          } finally { window.close(); }
        } finally { env.db.close(); }
      }
    }
  });

  await check('protocol 2 writes ignore incomplete legacy splits and damaged photo aliases', async () => {
    for (const defect of ['missing logs', 'missing history', 'missing settings and logs', 'imageData', 'image']) {
      const env = await setup();
      try {
        const [rawItems] = await readDb(env.db);
        const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
        await writeDb(env, [[keys.settings, JSON.stringify(settings)]]);
        env.local.set(keys.local, JSON.stringify({
          items: JSON.parse(rawItems), logs: [], stockHistory: [], settings
        }));
        const window = await boot(env, true);
        try {
          const storage = window.MeowPantry.Storage;
          assert.equal(storage.isPhotoReadOnly(), false);
          const beforeAuthority = storage.getVerifiedAuthority();
          const backup = storage.validateAndParseBackup(JSON.stringify(await storage.buildBackupObject()));
          assert.equal(backup.ok, true);
          const beforeDb = await readDb(env.db);
          const legacyLocal = [keys.items, keys.settings, keys.logs, keys.history];
          if (defect === 'missing settings and logs') {
            env.local.delete(keys.settings);
            env.local.delete(keys.logs);
          } else if (defect.startsWith('missing')) env.local.delete(defect === 'missing logs' ? keys.logs : keys.history);
          else env.local.set(keys.items, JSON.stringify([{ ...newerItem, [defect]: 'broken' }]));
          const beforeLegacyLocal = legacyLocal.map(key => env.local.get(key));
          assert.equal((await new Promise(resolve => storage.saveToStorage(false, resolve))), true);
          assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), true);
          assert.equal(storage.recordCompactSwipeHint(), true);
          const mergeResult = await new Promise(resolve =>
            storage.applyBackupData(backup, true, (ok, error) => resolve({ok, error})));
          assert.equal(mergeResult.ok, true, mergeResult.error);
          assert.deepEqual((await readDb(env.db)).slice(0, 4), beforeDb.slice(0, 4),
            'protocol 2 leaves legacy fixed-key data untouched');
          assert.deepEqual(legacyLocal.map(key => env.local.get(key)), beforeLegacyLocal,
            'protocol 2 does not rewrite or import damaged local split sources');
          assert.equal(env.local.get('meow_pantry_compact_swipe_hint_seen'), '1');
          assert.equal(storage.getVerifiedAuthority().status, 'protocol2-ready');
          assertOriginalValues(storage.getVerifiedAuthority().data, beforeAuthority.data,
            'writes preserve every prior authoritative field, not damaged legacy copies');
        } finally { window.close(); }
      } finally { env.db.close(); }
    }
  });

  await check('first IndexedDB open may create only an empty store while data is uncertain', async () => {
    const env = await setup();
    env.factory = new IDBFactory();
    env.local.clear();
    env.local.set(keys.local, '{broken');
    const beforeLocal = Array.from(env.local);
    const blockedCalls = [];
    try {
      const window = await boot(env, true, false, loadingWindow => {
        const storage = loadingWindow.MeowPantry.Storage;
        assert.equal(storage.isLoading(), true);
        storage.saveToStorage(false, ok => blockedCalls.push(['save', ok]));
        storage.savePreRestoreSnapshot(ok => blockedCalls.push(['snapshot', ok]));
        storage.restorePreRestoreSnapshot(ok => blockedCalls.push(['restore snapshot', ok]));
        storage.applyBackupData({ items: [], logs: [], stockHistory: [] }, true,
          ok => blockedCalls.push(['merge', ok]));
        storage.exportJsonBackup(ok => blockedCalls.push(['JSON export', ok]));
        assert.equal(storage.recordCompactSwipeHint(), false);
      });
      let db;
      try {
        const storage = window.MeowPantry.Storage;
        assert.deepEqual(blockedCalls, [
          ['save', false], ['snapshot', false], ['restore snapshot', false], ['merge', false], ['JSON export', false]
        ]);
        assert.equal(storage.isPhotoReadOnly(), true);
        db = await new Promise(resolve => storage.openIDB(resolve));
        assert.deepEqual(Array.from(db.objectStoreNames), ['attachments', 'kv', 'photos', 'restoreJobs', 'restoreParts']);
        const storedKeys = await new Promise((resolve, reject) => {
          const tx = db.transaction('kv', 'readonly');
          const request = tx.objectStore('kv').getAllKeys();
          tx.oncomplete = () => resolve(request.result);
          tx.onabort = () => reject(tx.error);
        });
        assert.deepEqual(Array.from(storedKeys), []);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally {
        window.close();
        if (db) db.close();
      }
    } finally { env.db.close(); }
  });

  await check('split data without settings cannot imply missing partitions are empty', async () => {
    const partitions = [[keys.items, JSON.stringify([{ ...newerItem, images: [] }])],
      [keys.logs, '[]'], [keys.history, '[]']];
    for (let mask = 1; mask < 7; mask++) {
      const env = await setup();
      try {
        await new Promise((resolve, reject) => {
          const tx = env.db.transaction('kv', 'readwrite');
          tx.objectStore('kv').clear();
          tx.oncomplete = resolve;
          tx.onabort = () => reject(tx.error);
        });
        env.local.clear();
        partitions.forEach(([key, value], index) => {
          if (mask & (1 << index)) env.local.set(key, value);
        });
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        for (let restart = 0; restart < 2; restart++) {
          const window = await boot(env, true);
          try {
            const storage = window.MeowPantry.Storage;
            assert.equal(storage.isPhotoReadOnly(), true, `partition subset ${mask}`);
            assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
            assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
            assert.equal(storage.recordCompactSwipeHint(), false);
            assert.deepEqual(await readDb(env.db), beforeDb);
            assert.deepEqual(Array.from(env.local), beforeLocal);
          } finally { window.close(); }
        }
      } finally { env.db.close(); }
    }
  });

  await check('direct CSV APIs cannot export before loading completes', async () => {
    const env = await setup();
    try {
      const [rawItems] = await readDb(env.db);
      const settings = { lastSavedAt: 1000, lsSlimMode: false, pantryHistoryHintSeen: true };
      await writeDb(env, [[keys.settings, JSON.stringify(settings)]]);
      env.local.set(keys.local, JSON.stringify({ items: JSON.parse(rawItems), logs: [], stockHistory: [], settings }));
      const results = [];
      const downloads = [];
      const messages = [];
      const methods = ['exportItemsCsv', 'exportLogsCsv', 'exportStockHistoryCsv'];
      const window = await boot(env, true, false, loadingWindow => {
        const mp = loadingWindow.MeowPantry;
        mp.Storage.triggerFileDownload = (...args) => { downloads.push(args); return true; };
        const showToast = mp.UI.showToast;
        mp.UI.showToast = message => { messages.push(message); showToast(message); };
        for (const method of methods) results.push(mp.Storage[method]());
      });
      try {
        assert.deepEqual(results, [false, false, false]);
        assert.deepEqual(downloads, []);
        assert.deepEqual(messages.slice(0, 3), Array(3).fill('正在读取数据，请稍候。'));
        const storage = window.MeowPantry.Storage;
        assert.equal(storage.isLoading(), false);
        assert.equal(storage.isPhotoReadOnly(), false);
        const beforeDb = await readDb(env.db);
        const beforeLocal = Array.from(env.local);
        for (const method of methods) assert.equal(storage[method](), true);
        assert.equal(downloads.length, 3);
        assert.deepEqual(await readDb(env.db), beforeDb);
        assert.deepEqual(Array.from(env.local), beforeLocal);
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  if (failures.length) throw new Error(failures.join('\n\n'));
  if (failures.length) throw new Error(failures.join('\n\n'));
  console.log('Startup safety tests passed');
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
