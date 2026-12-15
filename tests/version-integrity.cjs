const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { setup, readDb, boot, keys, newerItem, observeWrites, itemPhotos } = require('./photo-protection.cjs');

const missing = Symbol('missing schema');
const versions = [missing, 3, 4, 1, 2, 'invalid', null, '', 0, -1, 3.5,
  true, false, {}, [], '3', '4', ' 4 ', 5, 99];
const supported = version => version === missing || version === 3 || version === 4 || version === 5;
const full = (version = 4, timestamp = 1000) => ({
  items: [{ ...newerItem, images: [] }], logs: [], stockHistory: [],
  settings: { ...(version === missing ? {} : { schemaVersion: version }),
    lastSavedAt: timestamp, lsSlimMode: false, pantryHistoryHintSeen: true }
});
const names = ['items', 'settings', 'logs', 'stockHistory'];
const storedKeys = [keys.items, keys.settings, keys.logs, keys.history];
const record = value => ({ status: 'valid', value });
const absent = () => ({ status: 'absent', value: null });
const json = value => JSON.stringify(value);

async function writeDb(env, entries) {
  await new Promise((resolve, reject) => {
    const tx = env.db.transaction('kv', 'readwrite');
    for (const [key, value] of entries) {
      if (value === undefined) tx.objectStore('kv').delete(key);
      else tx.objectStore('kv').put(value, key);
    }
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

async function readKey(db, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('kv', 'readonly').objectStore('kv').get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function healthy() {
  const env = await setup();
  const data = full();
  await writeDb(env, storedKeys.map((key, index) => [key, json(data[names[index]])]));
  env.local.set(keys.local, json(data));
  return env;
}

async function unchanged(env) {
  const db = await readDb(env.db);
  const local = Array.from(env.local);
  return async () => {
    assert.deepEqual(await readDb(env.db), db);
    assert.deepEqual(Array.from(env.local), local);
  };
}

async function waitForWritableStorage(storage, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const save = storage.getSaveState();
    if (storage.getDatabaseOpenStatus() === 'ready' && storage.canMutate() &&
        !storage.isSessionProtected() && !storage.isPhotoReadOnly() &&
        !save.retrying && !save.protected && save.memoryRevision === save.fullRevision) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for writable storage (' + label + '): ' +
    JSON.stringify({database: storage.getDatabaseOpenStatus(), save: storage.getSaveState(),
      mutable: storage.canMutate(), protected: storage.isSessionProtected(),
      photoReadOnly: storage.isPhotoReadOnly()}));
}

async function blockedEntries(storage) {
  const parsed = storage.validateAndParseBackup(json({ version: 4, schemaVersion: 4, ...full() }));
  assert.equal(parsed.canRestore, true);
  assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
  assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
  assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
  assert.equal(await new Promise(resolve => storage.applyBackupData(parsed, true, resolve)), false);
  assert.equal(await new Promise(resolve => storage.applyBackupData(parsed, false, resolve)), false);
  assert.equal(await new Promise(resolve => storage.exportJsonBackup(resolve)), false);
  assert.equal(storage.recordCompactSwipeHint(), false);
}

async function run() {
  const failures = [];
  async function check(name, test) {
    try { await test(); console.log(name + ' pass'); }
    catch (error) { failures.push(name + ': ' + (error.stack || error.message)); }
  }

  await check('pure version, source and all sixteen partition combinations', () => {
    const context = vm.createContext({ console, Date, Map, Set, WeakMap });
    for (const file of ['constants', 'utils', 'domain', 'storage']) {
      vm.runInContext(fs.readFileSync(`js/${file}.js`, 'utf8'), context);
    }
    assert.equal(typeof context.MeowPantry.Storage.inspectDataSource, 'function');
    let assessments = 0;
    const inspect = (...args) => { assessments++; return context.MeowPantry.Storage.inspectDataSource(...args); };
    for (const version of versions) {
      for (let mask = 0; mask < 16; mask++) {
        const source = full(version);
        const partial = Object.fromEntries(names.filter((_, index) => mask & (1 << index))
          .map(name => [name, source[name]]));
        const records = names.map(name => Object.hasOwn(partial, name) ? record(partial[name]) : absent());
        for (const kind of ['split', 'state', 'snapshot', 'backup']) {
          const input = kind === 'split' ? records : record(partial);
          const report = inspect(kind, input);
          const expected = mask === 0 && kind === 'split' ? 'absent'
            : mask === 15 && supported(version) ? 'complete' : 'unsafe';
          assert.equal(report.status, expected, `${kind}, ${String(version)}, ${mask}`);
          assert.equal(json(source), json(full(version)), 'inspection does not rewrite the raw source');
        }
      }
      for (let index = 0; index < 4; index++) {
        for (const status of ['error', 'invalid']) {
          const records = names.map(name => record(full(version)[name]));
          records[index] = { status, value: null, problem: status === 'error' ? 'read' : 'parse' };
          assert.equal(inspect('split', records).status, 'unsafe');
        }
      }
    }
    for (const value of [undefined, NaN, Infinity, -Infinity]) {
      const source = full();
      source.settings.schemaVersion = value;
      assert.equal(inspect('state', record(source)).status, 'unsafe');
    }
    for (const name of names) {
      for (const invalid of [null, 1, 'broken', name === 'settings' ? [] : {}]) {
        assert.equal(inspect('state', record({ ...full(), [name]: invalid })).status, 'unsafe');
      }
    }
    assert.equal(inspect('backup', record([])).status, 'complete', 'only backup input accepts a legacy item array');
    assert.equal(inspect('state', record([])).status, 'unsafe');
    for (const outer of versions) {
      for (const inner of versions) {
        const data = { version: 4, ...full(inner) };
        if (outer !== missing) data.schemaVersion = outer;
        const allowed = supported(outer) && supported(inner) &&
          (outer === missing || inner === missing || outer === inner);
        assert.equal(inspect('backup', record(data)).status, allowed ? 'complete' : 'unsafe');
      }
    }
    for (const fileVersion of versions) {
      const data = full();
      if (fileVersion !== missing) data.version = fileVersion;
      const allowed = fileVersion === missing || [1, 2, 3, 4].includes(fileVersion);
      assert.equal(inspect('backup', record(data)).status, allowed ? 'complete' : 'unsafe');
    }
    for (const kind of ['snapshot', 'backup']) {
      const data = full();
      data.settings.lsSlimMode = true;
      assert.equal(inspect(kind, record(data)).status, 'unsafe', 'a photo-stripped copy is not a full restore source');
    }
    console.log(`Pure source assessments: ${assessments}`);
  });

  await check('each invalid version in every main source survives consecutive restarts without writes', async () => {
    for (const version of versions.filter(value => !supported(value))) {
      for (const source of ['idb', 'state', 'split', 'slim']) {
        const env = await healthy();
        let observer;
        try {
          const data = full(version, 2000);
          if (source === 'idb') await writeDb(env, storedKeys.map((key, index) => [key, json(data[names[index]])]));
          else if (source === 'split') {
            for (let index = 0; index < names.length; index++) env.local.set(storedKeys[index], json(data[names[index]]));
          } else env.local.set(keys.local, json(source === 'slim'
            ? { ...data, settings: { ...data.settings, lsSlimMode: true } } : data));
          const same = await unchanged(env);
          observer = observeWrites(env);
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              const storage = window.MeowPantry.Storage;
              assert.equal(storage.isPhotoReadOnly(), true, `${source}: ${json(version)}`);
              await blockedEntries(storage);
              await same();
              observer.check();
            } finally { window.close(); }
          }
        } finally { if (observer) observer.close(); env.db.close(); }
      }
    }
  });

  await check('all partial main groups preserve storage instead of completing missing partitions', async () => {
    for (const source of ['idb', 'state', 'split']) {
      for (let mask = 1; mask < 15; mask++) {
        const env = await healthy();
        let observer;
        try {
          const data = full(missing);
          if (source === 'idb') await writeDb(env, storedKeys.map((key, index) =>
            [key, mask & (1 << index) ? json(data[names[index]]) : undefined]));
          else if (source === 'state') env.local.set(keys.local, json(Object.fromEntries(
            names.filter((_, index) => mask & (1 << index)).map(name => [name, data[name]]))));
          else for (let index = 0; index < 4; index++) {
            if (mask & (1 << index)) env.local.set(storedKeys[index], json(data[names[index]]));
          }
          const same = await unchanged(env);
          observer = observeWrites(env);
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true, `${source}: ${mask}`);
              await blockedEntries(window.MeowPantry.Storage);
              await same();
              observer.check();
            } finally { window.close(); }
          }
        } finally { if (observer) observer.close(); env.db.close(); }
      }
    }
  });

  await check('snapshot versions have independent protection and cannot be restored or replaced', async () => {
    for (const source of ['idb', 'local']) {
      for (const version of versions.filter(value => !supported(value))) {
        const env = await healthy();
        let observer;
        try {
          const initialized = await boot(env, true);
          await waitForWritableStorage(initialized.MeowPantry.Storage, 'snapshot fixture initialization');
          initialized.close();
          const snapshot = json({ ...full(version), savedAt: '2026-12-01 10:00:00' });
          if (source === 'idb') await writeDb(env, [[keys.snapshot, snapshot]]);
          else env.local.set(keys.snapshot, snapshot);
          const same = await unchanged(env);
          const storedSnapshot = (await readDb(env.db))[4];
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              const storage = window.MeowPantry.Storage;
              await waitForWritableStorage(storage, 'snapshot version ' + version);
              observer = observeWrites(env);
              assert.equal(storage.isPhotoReadOnly(), false);
              assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), false);
              assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), false);
              await same();
              observer.check();
              observer.close();
              observer = null;
              if (restart === 1) {
                assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), true);
                assert.equal((await readDb(env.db))[4], storedSnapshot);
                if (source === 'local') assert.equal(env.local.get(keys.snapshot), snapshot);
              }
            } finally { window.close(); }
          }
        } finally { if (observer) observer.close(); env.db.close(); }
      }
    }
  });

  await check('backup provenance, parse permission and direct restore gates cannot be bypassed', async () => {
    const env = await healthy();
    let observer;
    try {
      let window = await boot(env, true);
      try {
        const storage = window.MeowPantry.Storage;
        const same = await unchanged(env);
        observer = observeWrites(env);
        for (const version of versions.filter(value => !supported(value))) {
          const backup = storage.validateAndParseBackup(json({ version: 4, ...full(version) }));
          assert.equal(backup.ok, true, 'JSON can be parsed without granting restore permission');
          assert.equal(backup.canRestore, false);
          for (const merge of [false, true]) {
            assert.equal(await new Promise(resolve => storage.applyBackupData(backup, merge, resolve)), false);
          }
          await same(); observer.check();
        }
        for (const data of [{ version: 3, items: [] }, { version: 99, ...full() },
          { version: 4, schemaVersion: 3, ...full(4) }]) {
          const backup = storage.validateAndParseBackup(json(data));
          assert.equal(backup.canRestore, false);
          backup.canRestore = true;
          assert.equal(await new Promise(resolve => storage.applyBackupData(backup, false, resolve)), false);
          await same(); observer.check();
        }
        assert.equal(await new Promise(resolve => storage.applyBackupData(
          { ok: true, canRestore: true, version: 4, ...full() }, true, resolve)), false);
        const valid = storage.validateAndParseBackup(json({ version: 4, ...full() }));
        valid.items[0].quantity = 987;
        assert.equal(await new Promise(resolve => storage.applyBackupData(valid, false, resolve)), false);
        await same(); observer.check();
        assert.equal(storage.validateAndParseBackup(json([])).canRestore, true);
        window.MeowPantry.state.stockHistory.push({ id: 'local-evidence', itemId: newerItem.id,
          action: 'adjust', timestamp: '2026-12-01 10:00:00' });
        const unversionedContainer = full();
        unversionedContainer.items[0].quantity = 20;
        const conservative = storage.validateAndParseBackup(json(unversionedContainer));
        assert.equal(conservative.canRestore, true);
        assert.equal(await new Promise(resolve => storage.applyBackupData(conservative, true, resolve)), false,
          'an unspecified container version keeps the existing conservative stock-merge policy');
        await same(); observer.check();
      } finally { window.close(); }
    } finally { if (observer) observer.close(); env.db.close(); }
  });

  await check('protocol 2 authority damage blocks every direct write until a complete reread', async () => {
    const damagedAuthorities = [
      ['marker', keys.commit, '{'],
      ['floor', 'mp2/authority-floor', 1],
      ['migration evidence', 'mp2/migration/p1-evidence', '{}']
    ];
    for (const [authorityPart, key, damagedValue] of damagedAuthorities) {
      for (const entry of ['save', 'hint', 'snapshot', 'restore', 'merge', 'replace', 'export']) {
        const env = await healthy();
        let observer;
        try {
          let window = await boot(env, true);
          try {
            const storage = window.MeowPantry.Storage;
            await waitForWritableStorage(storage, 'schema-damage fixture initialization');
            let downloads = 0;
            storage.triggerFileDownload = () => { downloads++; return true; };
            const parsed = storage.validateAndParseBackup(json({ version: 4, ...full() }));
            const originalAuthority = await readKey(env.db, key);
            await writeDb(env, [[key, damagedValue]]);
            await new Promise(resolve => storage.loadFromStorage(resolve, {retry: true}));
            assert.equal(storage.isPhotoReadOnly(), true, authorityPart);
            const same = await unchanged(env);
            observer = observeWrites(env);
            const ok = await new Promise(resolve => {
              if (entry === 'save') storage.saveToStorage(false, resolve);
              if (entry === 'hint') storage.recordCompactSwipeHint(resolve);
              if (entry === 'snapshot') storage.savePreRestoreSnapshot(resolve);
              if (entry === 'restore') storage.restorePreRestoreSnapshot(resolve);
              if (entry === 'export') storage.exportJsonBackup(resolve);
              if (entry === 'merge' || entry === 'replace') storage.applyBackupData(parsed, entry === 'merge', resolve);
            });
            assert.equal(ok, false, `${authorityPart}, ${entry}`);
            assert.equal(storage.isPhotoReadOnly(), true);
            assert.equal(downloads, 0);
            assert.ok(storage.getPreviewSources(), 'write-time protection also marks the in-memory preview');
            assert.doesNotThrow(() => window.MeowPantry.UI.renderAll());
            await same(); observer.check();
            observer.close(); observer = null;
            await writeDb(env, [[key, originalAuthority]]);
            const repaired = await unchanged(env);
            observer = observeWrites(env);
            assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), false);
            await repaired(); observer.check();
            observer.close(); observer = null;
            window.close();
            window = await boot(env, true);
            const recoveredStorage = window.MeowPantry.Storage;
            await waitForWritableStorage(recoveredStorage, authorityPart + ' recovery');
            assert.equal(recoveredStorage.isPhotoReadOnly(), false);
            const restored = await recoveredStorage.buildBackupObject();
            assert.deepEqual(Array.from(restored.items, item => item.id), [newerItem.id]);
            assert.deepEqual(JSON.parse(JSON.stringify(restored.logs)), []);
            assert.deepEqual(JSON.parse(JSON.stringify(restored.stockHistory)), []);
          } finally { window.close(); }
        } finally { if (observer) observer.close(); env.db.close(); }
      }
    }
  });

  await check('single and dual source anomalies cannot be hidden by timestamp preference', async () => {
    for (const time of [500, 1000, 2000]) {
      for (const damaged of ['idb', 'local', 'both']) {
        const env = await healthy();
        let observer;
        try {
          if (damaged !== 'local') await writeDb(env, [[keys.settings, json(full('4', time).settings)]]);
          if (damaged !== 'idb') env.local.set(keys.local, json(full(99, time)));
          const same = await unchanged(env);
          observer = observeWrites(env);
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
              await blockedEntries(window.MeowPantry.Storage);
              await same(); observer.check();
            } finally { window.close(); }
          }
        } finally { if (observer) observer.close(); env.db.close(); }
      }
    }
  });

  await check('damaged partitions in every main carrier preserve both stores and auxiliary keys', async () => {
    for (const source of ['idb', 'state', 'split']) {
      for (let index = 0; index < 4; index++) {
        for (const defect of ['parse', 'structure']) {
          const env = await healthy();
          let observer;
          try {
            const raw = defect === 'parse' ? '{broken' : json(index === 1 ? [] : {});
            if (source === 'idb') await writeDb(env, [[storedKeys[index], raw]]);
            else if (source === 'split') {
              for (let i = 0; i < 4; i++) env.local.set(storedKeys[i], i === index ? raw : json(full()[names[i]]));
            } else {
              const data = full();
              data[names[index]] = index === 1 ? [] : {};
              env.local.set(keys.local, defect === 'parse' ? json(data).slice(0, -1) : json(data));
            }
            const same = await unchanged(env);
            observer = observeWrites(env);
            for (let restart = 0; restart < 2; restart++) {
              const window = await boot(env, true);
              try {
                assert.equal(window.MeowPantry.Storage.isPhotoReadOnly(), true);
                await blockedEntries(window.MeowPantry.Storage);
                await same(); observer.check();
              } finally { window.close(); }
            }
          } finally { if (observer) observer.close(); env.db.close(); }
        }
      }
    }
  });

  await check('complete unversioned, schema 3 and schema 4 sources migrate legacy photos and restart safely', async () => {
    for (const version of [missing, 3, 4]) {
      for (const source of ['idb', 'state', 'split']) {
        const env = await healthy();
        try {
          const data = full(version);
          const photo = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';
          delete data.items[0].images;
          data.items[0].imageData = photo;
          data.logs = [{ id: 'legacy-record', date: '2026-11-30', category: 'can', amount: '7g', mealSlot: 'dinner' }];
          data.stockHistory = [{ id: 'legacy-stock', timestamp: '2026-11-30 12:00:00',
            action: 'create', category: 'can', beforeQty: 0, afterQty: 1 }];
          await writeDb(env, storedKeys.map((key, index) => [key, json(data[names[index]])]));
          env.local.clear();
          if (source === 'state') env.local.set(keys.local, json(data));
          if (source === 'split') {
            for (let index = 0; index < 4; index++) env.local.set(storedKeys[index], json(data[names[index]]));
          }
          const originalSplit = Array.from(env.local);
          let saved;
          for (let restart = 0; restart < 2; restart++) {
            const window = await boot(env, true);
            try {
              const storage = window.MeowPantry.Storage;
              assert.equal(storage.isPhotoReadOnly(), false);
              assert.deepEqual(await itemPhotos(window, window.MeowPantry.state.items[0]), [photo]);
              assert.equal(window.MeowPantry.state.logs[0].id, 'legacy-record');
              assert.equal(window.MeowPantry.state.stockHistory[0].id, 'legacy-stock');
              if (restart === 0) {
                assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), true);
                saved = await readDb(env.db);
                assert.equal(JSON.parse(saved[1]).schemaVersion, 5);
                assert.equal(JSON.parse(saved[0])[0].photoIds.length, 1);
                const local = JSON.parse(env.local.get(keys.local));
                const authority = storage.getVerifiedAuthority();
                assert.equal(authority.status, 'protocol2-ready');
                assert.equal(authority.data.items[0].photoIds.length, 1);
                assert.equal(local.commitId, authority.commitId);
                assert.equal(local.settings.schemaVersion, 6);
                assert.equal(local.settings.lsSlimMode, true);
                assert.equal(local.items[0].photoIds, undefined);
                assert.deepEqual(local.cats, authority.data.cats);
                assert.deepEqual(local.weightRecords, authority.data.weightRecords);
              } else assert.deepEqual(await readDb(env.db), saved);
              for (const [key, value] of originalSplit) {
                if (source === 'split') assert.equal(env.local.get(key), value, 'migration leaves legacy split keys untouched');
              }
            } finally { window.close(); }
          }
        } finally { env.db.close(); }
      }
    }
  });

  await check('asynchronous guards do not mistake this page completing its own save for a stale page', async () => {
    const env = await healthy();
    try {
      const window = await boot(env, true);
      try {
        const mp = window.MeowPantry;
        mp.state.items[0].quantity = 8;
        const saved = new Promise(resolve => mp.Storage.saveToStorage(false, resolve));
        const hinted = new Promise(resolve => mp.Storage.recordCompactSwipeHint(resolve));
        assert.equal(await saved, true);
        assert.equal(await hinted, true);
        assert.equal(mp.state.storageHealth.writeConflict, false);
        assert.equal(mp.Storage.isPhotoReadOnly(), false);
        assert.equal(mp.Storage.getVerifiedAuthority().status, 'protocol2-ready');
        assert.equal(mp.Storage.getVerifiedAuthority().data.items[0].quantity, 8);
        assert.equal(env.local.get('meow_pantry_compact_swipe_hint_seen'), '1');
      } finally { window.close(); }
    } finally { env.db.close(); }
  });

  if (failures.length) throw new Error(failures.join('\n\n'));
  console.log('Version and partition integrity matrix passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
