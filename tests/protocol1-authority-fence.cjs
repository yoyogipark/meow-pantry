const assert = require('node:assert/strict');
const {setup, boot, keys, observeWrites} = require('./photo-protection.cjs');

const floor = 'mp2/authority-floor';
const save = api => new Promise(resolve => api.saveToStorage(false, resolve));
const open = api => new Promise(resolve => api.openIDB(resolve));

function readwrite(db, patch) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    patch(tx.objectStore('kv'));
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

async function captured(db, local) {
  const names = [...db.objectStoreNames];
  const contents = await new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readonly');
    const results = names.map(name => {
      const store = tx.objectStore(name);
      return [name, store.getAllKeys(), store.getAll()];
    });
    tx.oncomplete = () => resolve(results.map(([name, keys, rows]) => [name, keys.result, rows.result]));
    tx.onabort = () => reject(tx.error);
  });
  async function materialize(value) {
    if (value instanceof Blob) {
      return {type: value.type, size: value.size, bytes: Buffer.from(await value.arrayBuffer()).toString('hex')};
    }
    if (value?.blob instanceof Blob) return {...value, blob: await materialize(value.blob)};
    return value;
  }
  return {contents: await Promise.all(contents.map(async ([name, keys, rows]) =>
    [name, keys, await Promise.all(rows.map(materialize))])), local: [...local]};
}

async function ready(beforeLoad) {
  const env = await setup(undefined, 6, {schemaVersion: 4, pantryHistoryHintSeen: true});
  env.local.clear();
  const window = await boot(env, true, false, beforeLoad);
  const api = window.MeowPantry.Storage;
  assert.equal(await save(api), true);
  assert.equal(await new Promise(resolve => api.savePreRestoreSnapshot(resolve)), true);
  return {env, window, api, backup: await api.buildBackupObject()};
}

async function refused(api, backup) {
  assert.equal(await save(api), false);
  assert.equal(await new Promise(resolve => api.retryFullSave(resolve)), false);
  assert.equal(await new Promise(resolve => api.savePreRestoreSnapshot(resolve)), false);
  assert.equal(await new Promise(resolve => api.restorePreRestoreSnapshot(resolve)), false);
  for (const merge of [false, true]) {
    const parsed = api.validateAndParseBackup(JSON.stringify(backup));
    assert.equal(parsed.canRestore, true);
    assert.equal(await new Promise(resolve => api.applyBackupData(parsed, merge, resolve)), false);
  }
  assert.equal(await new Promise(resolve => api.exportJsonBackup(resolve)), false);
  assert.equal(api.recordCompactSwipeHint(), false);
  assert.equal(api.canMutate(), false);
}

async function waitForAuthorityFence(api, window) {
  api.checkExternalUpdate();
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (!api.canMutate()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('The changed authority floor was not fenced after a fresh read: ' +
    JSON.stringify(window.MeowPantry.state.storageHealth));
}

async function startup() {
  const backupSeed = await ready();
  const backup = backupSeed.backup;
  backupSeed.window.close();
  backupSeed.env.db.close();
  for (const scenario of ['valid-floor', 'malformed-floor', 'undefined-floor', 'newer-marker', 'empty-with-floor', 'migration-evidence-only', 'candidate-node-only']) {
    const env = await setup(undefined, 6, {schemaVersion: 4, pantryHistoryHintSeen: true});
    env.local.clear();
    if (scenario === 'candidate-node-only') {
      await readwrite(env.db, store => store.delete(keys.snapshot));
    }
    await readwrite(env.db, store => {
      if (scenario === 'candidate-node-only') { store.put('unpublished', 'mp2/root/candidate'); return; }
      if (scenario === 'newer-marker') { store.put('{"protocolVersion":2}', keys.commit); return; }
      if (scenario === 'migration-evidence-only') {
        store.put({publication: 'fixture'}, 'mp2/migration/p1-evidence');
        store.delete(keys.commit);
        return;
      }
      store.put(scenario === 'undefined-floor' ? undefined : scenario === 'malformed-floor' ? {bad:true} : 2, floor);
      if (scenario === 'empty-with-floor') {
        for (const key of [keys.items, keys.settings, keys.logs, keys.history, keys.commit, keys.snapshot]) store.delete(key);
      }
    });
    // Test the legacy protocol 1 source directly; booting a current client first migrates it.
    const before = await captured(env.db, env.local);
    const writes = observeWrites(env);
    let restarted;
    try {
      restarted = await boot(env, true);
      const storage = restarted.MeowPantry.Storage;
      if (scenario === 'candidate-node-only') assert.equal(storage.canMutate(), true);
      else {
        assert.equal(storage.isPhotoReadOnly(), true);
        assert.equal(restarted.MeowPantry.state.items.length, 0);
        assert.equal(storage.getPreviewSources().items, '无法核对');
        await assert.rejects(async () => storage.buildBackupObject(), /只读预览/);
        await refused(storage, backup);
      }
      if (scenario === 'candidate-node-only') {
        const after = await captured(env.db, env.local);
        const beforeKv = before.contents.find(([name]) => name === 'kv');
        const afterKv = after.contents.find(([name]) => name === 'kv');
        assert.equal(afterKv[2][afterKv[1].indexOf('mp2/root/candidate')], 'unpublished');
        assert.equal(afterKv[2][afterKv[1].indexOf(floor)], 2);
        const authority = restarted.MeowPantry.Storage.getVerifiedAuthority();
        assert.ok(authority, 'unreferenced candidate nodes do not prevent migration from intact protocol 1 data');
        const oldItems = JSON.parse(beforeKv[2][beforeKv[1].indexOf(keys.items)]);
        assert.deepEqual(authority.data.items.map(({id, name}) => [id, name]),
          oldItems.map(({id, name}) => [id, name]));
        assert.deepEqual(authority.data.items.map(({id, quantity, extension}) => ({id, quantity, extension})),
          oldItems.map(({id, quantity, extension}) => ({id, quantity, extension})));
        assert.deepEqual(authority.data.logs, JSON.parse(beforeKv[2][beforeKv[1].indexOf(keys.logs)]));
        assert.deepEqual(authority.data.stockHistory,
          JSON.parse(beforeKv[2][beforeKv[1].indexOf(keys.history)]));
        assert.equal(authority.data.settings.pantryHistoryHintSeen, true);
      } else {
        writes.check();
        assert.deepEqual(await captured(env.db, env.local), before, scenario);
      }
    } finally {
      writes.close();
      if (restarted) {
        (await open(restarted.MeowPantry.Storage))?.close();
        restarted.close();
      }
      env.db.close();
    }
  }
}

async function stalePage() {
  for (const locks of [true, false]) {
    const {env, window, api, backup} = await ready(w => {
      if (!locks) Object.defineProperty(w.navigator, 'locks', {value: undefined});
    });
    const connection = await open(api);
    const physicalWrite = connection.transaction.bind(connection);
    let publish;
    connection.transaction = (names, mode, options) => {
      if (mode === 'readwrite' && !publish) {
        // Corrupt the authority floor immediately before the protocol 2 write transaction.
        publish = readwrite(env.db, store => { store.put('2', floor); });
      }
      return physicalWrite(names, mode, options);
    };
    const before = await captured(env.db, env.local);
    window.MeowPantry.state.items[0].quantity = 99;
    assert.equal(await save(api), false);
    await publish;
    const after = await captured(env.db, env.local);
    assert.deepEqual(withoutFloor(after), withoutFloor(before));
    await waitForAuthorityFence(api, window);
    const writes = observeWrites(env);
    try {
      await refused(api, backup);
      writes.check();
    } finally { writes.close(); }
    assert.deepEqual(await captured(env.db, env.local), after);
    connection.close();
    window.close();
    env.db.close();
  }
}

function withoutFloor(state) {
  const copy = structuredClone(state);
  const kv = copy.contents.find(([name]) => name === 'kv');
  const index = kv[1].indexOf(floor);
  assert.ok(index >= 0);
  kv[1].splice(index, 1);
  kv[2].splice(index, 1);
  return copy;
}

async function preparedTransactions() {
  for (const kind of ['snapshot', 'undo', 'overwrite', 'merge', 'backup-handoff']) {
    const {env, window, api, backup} = await ready();
    const connection = await open(api);
    try {
      const transaction = connection.transaction.bind(connection);
      let publish;
      const publishFloor = () => readwrite(env.db, store => { store.put('2', floor); });
      connection.transaction = (names, mode, options) => {
        if (mode === 'readwrite' && !publish) publish = publishFloor();
        return transaction(names, mode, options);
      };
      const before = await captured(env.db, env.local);
      let result;
      let exportToken;
      if (kind === 'snapshot') result = await new Promise(resolve => api.savePreRestoreSnapshot(resolve));
      else if (kind === 'undo') result = await new Promise(resolve => api.restorePreRestoreSnapshot(resolve));
      else if (kind === 'backup-handoff') {
        api.triggerFileDownload = () => { publish = publishFloor(); return true; };
        result = await new Promise(resolve => api.exportJsonBackup((ok, token) => {
          exportToken = token;
          resolve(ok);
        }));
        await env.writeLock;
      } else {
        const seed = structuredClone(backup);
        if (kind === 'merge') seed.items.push({...seed.items[0], id: 'floor-merge-candidate'});
        const parsed = api.validateAndParseBackup(JSON.stringify(seed));
        assert.ok(parsed.canRestore);
        result = await new Promise(resolve => api.applyBackupData(parsed, kind === 'merge', resolve));
      }
      assert.ok(publish, kind + ' must reach the publication boundary');
      await publish;
      if (kind === 'backup-handoff') {
        assert.ok(exportToken);
        assert.equal(await new Promise(resolve => api.confirmBackupExport(exportToken, resolve)), false,
          'the metadata confirmation must recheck the published authority floor');
      }
      assert.equal(result, kind === 'backup-handoff',
        kind + ': only a file already handed off can report success, not an old authority write');
      assert.deepEqual(withoutFloor(await captured(env.db, env.local)), withoutFloor(before), kind);
      await waitForAuthorityFence(api, window);
      assert.equal(api.canMutate(), false, kind + ': ' + JSON.stringify({
        readOnly: api.isPhotoReadOnly(),
        saveState: api.getSaveState(),
        health: window.MeowPantry.state.storageHealth,
        warning: window.document.getElementById('storageWriteWarning').textContent
      }));
      connection.close(); window.close(); env.db.close();
    } catch (error) {
      connection.close(); window.close(); env.db.close();
      throw error;
    }
  }
}

async function startupRechecksFloor() {
  const {env, window, api} = await ready();
  (await open(api)).close();
  window.close();
  const before = await captured(env.db, env.local);
  const openNative = env.factory.open.bind(env.factory);
  let publish;
  env.factory.open = (...args) => {
    const req = openNative(...args);
    req.addEventListener('success', () => {
      const db = req.result;
      const transaction = db.transaction.bind(db);
      db.transaction = (stores, mode, options) => {
        if (!publish && mode === 'readonly' && Array.isArray(stores) &&
            stores.includes('kv') && stores.includes('photos')) {
          publish = readwrite(env.db, store => { store.put('2', floor); });
        }
        return transaction(stores, mode, options);
      };
    });
    return req;
  };
  const next = await boot(env, true);
  assert.ok(publish, 'publication is queued after the first authority read');
  await publish;
  const storage = next.MeowPantry.Storage;
  assert.equal(storage.isPhotoReadOnly(), true);
  assert.equal(storage.canMutate(), false);
  assert.equal(next.MeowPantry.state.items.length, 0);
  assert.deepEqual(withoutFloor(await captured(env.db, env.local)), withoutFloor(before));
  (await open(storage)).close();
  next.close(); env.db.close();
}

async function lateMirror() {
  const {env, window, api} = await ready();
  const db = await open(api);
  try {
    const transaction = db.transaction.bind(db);
    let resumed, completed;
    const pause = new Promise(resolve => { resumed = resolve; });
    const committed = new Promise(resolve => { completed = resolve; });
    db.transaction = function (names, mode, options) {
      const tx = transaction(names, mode, options);
      if (mode !== 'readwrite') return tx;
      let handler;
      Object.defineProperty(tx, 'oncomplete', {
        set(callback) { handler = callback; },
        get() { return event => {
          completed();
          void pause.then(() => handler.call(tx, event));
        }; }
      });
      return tx;
    };
    const mirrorBefore = [...env.local];
    window.MeowPantry.state.items[0].quantity = 7;
    const pending = save(api);
    await committed;
    assert.deepEqual([...env.local], mirrorBefore);
    await readwrite(env.db, store => { store.put('2', floor); });
    const afterPublication = await captured(env.db, env.local);
    resumed();
    assert.equal(await pending, true, 'acknowledges the actual committed write before the floor changed');
    await waitForAuthorityFence(api, window);
    assert.equal(api.canMutate(), false);
    assert.equal(api.isPhotoReadOnly(), true);
    const afterCallback = await captured(env.db, env.local);
    assert.deepEqual(withoutFloor({...afterCallback, local: []}),
      withoutFloor({...afterPublication, local: []}));
    const mirror = JSON.parse(new Map(afterCallback.local).get(keys.local));
    const oldMirror = JSON.parse(new Map(mirrorBefore).get(keys.local));
    const kv = afterCallback.contents.find(([name]) => name === 'kv');
    const marker = JSON.parse(kv[2][kv[1].indexOf(keys.commit)]);
    assert.equal(mirror.commitId, marker.commitId,
      'the delayed callback mirrors only the transaction that committed before the floor changed');
    assert.notEqual(mirror.commitId, oldMirror.commitId);
    db.close(); window.close(); env.db.close();
  } catch (error) {
    db.close(); window.close(); env.db.close();
    throw error;
  }
}

(async () => {
  await startup();
  await stalePage();
  await preparedTransactions();
  await startupRechecksFloor();
  await lateMirror();
  console.log('Known authority fence blocks startup, stale transactions, old write APIs and unproven previews');
})().catch(error => { console.error(error); process.exitCode = 1; });
