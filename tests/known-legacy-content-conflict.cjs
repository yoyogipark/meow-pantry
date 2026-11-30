const assert = require('node:assert/strict');
const { setup, readDb, boot, keys, newerItem } = require('./photo-protection.cjs');

async function run() {
  const scenario = 'legacy conflict at equal timestamp';
  const env = await setup();
  try {
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(JSON.stringify({ lastSavedAt: 2000, lsSlimMode: false }), keys.settings);
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    env.local.set(keys.items, JSON.stringify([{ ...newerItem, quantity: 7 }]));
    env.local.set(keys.settings, JSON.stringify({ lastSavedAt: 3000, lsSlimMode: false }));
    env.local.set(keys.logs, '[]');
    env.local.set(keys.history, '[]');
    const beforeLocal = Array.from(env.local);
    const beforeIdb = await readDb(env.db);
    const window = await boot(env, true);
    try {
      assert.deepEqual(await readDb(env.db), beforeIdb, scenario + ': IndexedDB must not be overwritten');
      assert.deepEqual(Array.from(env.local), beforeLocal, scenario + ': local storage must not be overwritten');
      assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, scenario + ': must enter protection');
    } finally { window.close(); }
  } finally { env.db.close(); }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
