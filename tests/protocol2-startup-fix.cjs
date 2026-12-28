const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createHash, webcrypto} = require('node:crypto');
const {forceCloseDatabase} = require('fake-indexeddb');
const {setup, boot, keys} = require('./photo-protection.cjs');

const floor = 'mp2/authority-floor';
const evidenceKey = 'mp2/migration/p1-evidence';
const storageSource = fs.readFileSync('js/storage.js', 'utf8')
  .replace("import('./protocol2-authority.mjs')", 'global.loadAuthorityModule()');

function transact(db, mode, run) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction([...db.objectStoreNames], mode);
    const result = run(tx);
    tx.oncomplete = () => resolve(result());
    tx.onabort = () => reject(tx.error);
  });
}

const capture = (env) => transact(env.db, 'readonly', tx => {
  const requests = [...tx.objectStoreNames].map(name => {
    const store = tx.objectStore(name);
    return [name, store.getAllKeys(), store.getAll()];
  });
  return () => [requests.map(([name, keys, rows]) => [name, keys.result, rows.result]), [...env.local]];
});

const write = (env, run) => transact(env.db, 'readwrite', tx => {
  run(tx.objectStore('kv'));
  return () => {};
});

async function blank() {
  const env = await setup(null, 6);
  env.local.clear();
  await write(env, store => store.clear());
  return env;
}

function instrument(env, loadModule, inspect) {
  env.scriptOverrides = {'js/storage.js': storageSource};
  return window => {
    window.loadAuthorityModule = loadModule;
    window.structuredClone = structuredClone;
    Object.defineProperty(window.crypto, 'subtle', {value: webcrypto.subtle, configurable: true});
    inspect?.(window);
  };
}

async function close(env, ...windows) {
  for (const window of windows) {
    const db = await new Promise(resolve => window.MeowPantry.Storage.openIDB(resolve));
    db?.close();
    window.close();
  }
  env.db.close();
}

async function waitForWritable(window, locked) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (window.MeowPantry.Storage.canMutate()) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for authoritative storage migration: ' +
    JSON.stringify({health: window.MeowPantry.state.storageHealth,
      warning: window.document.getElementById('storageWriteWarning').textContent, locked}));
}

async function startupBudget(authority) {
  require('../js/authority-budget.js');
  const {authoritySize, markerBytes} = globalThis.MeowAuthorityBudget;
  for (const fragment of ['a', '猫', '🐈', '\ud800', '\udc00', '猫🐈\ud800']) {
    const prefix = fragment.repeat(1000);
    for (const size of [markerBytes - 1, markerBytes, markerBytes + 1]) {
      const text = prefix + 'x'.repeat(size - Buffer.byteLength(prefix));
      assert.equal(authoritySize(text, markerBytes).bytes > markerBytes, size > markerBytes);
    }
  }
  const tight = '{"protocolVersion":2,"note":"' + '猫'.repeat(30002);
  const unicode = tight + 'x'.repeat(30954 - tight.length - 2) + '"}';
  assert.equal(unicode.length, 30954);
  assert.equal(Buffer.byteLength(unicode), 90958);
  for (const raw of [unicode, '{"protocolVersion":2}'.padEnd(6291672), '{'.padEnd(65537)]) {
    const env = await blank();
    await write(env, store => store.put(raw, keys.commit));
    const before = await capture(env);
    let parses = 0;
    let hashes = 0;
    const window = await boot(env, true, true, instrument(env, async () => authority, window => {
      const parse = window.JSON.parse;
      window.JSON.parse = function (text, ...args) {
        if (text === raw) parses++;
        return parse.call(this, text, ...args);
      };
      Object.defineProperty(window.crypto, 'subtle', {value: {async digest(...args) {
        hashes++;
        return webcrypto.subtle.digest(...args);
      }}});
    }));
    try {
      const {Storage: api, state} = window.MeowPantry;
      assert.equal(state.storageHealth.authorityReadStatus, 'budget-exceeded');
      assert.equal(api.canMutate(), false);
      assert.equal(api.getVerifiedAuthority(), null);
      assert.equal(parses, 0);
      assert.equal(hashes, 0);
      assert.deepEqual(await capture(env), before);
    } finally { await close(env, window); }
  }
}

async function emptyStartup(authority) {
  for (const locked of [true, false]) {
    const env = await blank();
    let initialReads = 0;
    let release;
    const bothRead = new Promise(resolve => { release = resolve; });
    const originalOpen = env.factory.open.bind(env.factory);
    env.factory.open = (...args) => {
      const req = originalOpen(...args);
      req.addEventListener('success', () => {
        const db = req.result;
        const native = db.transaction.bind(db);
        db.transaction = (stores, mode, ...tail) => {
          const tx = native(stores, mode, ...tail);
          if (stores === 'kv' && mode === 'readonly' && initialReads < 2) {
            Object.defineProperty(tx, 'oncomplete', {set(callback) {
              tx.addEventListener('complete', event => {
                if (++initialReads === 2) release();
                bothRead.then(() => callback.call(tx, event));
              });
            }});
          }
          return tx;
        };
      });
      return req;
    };
    const start = () => boot(env, true, false, window => {
      window.loadAuthorityModule = async () => authority;
      window.structuredClone = structuredClone;
      Object.defineProperty(window.crypto, 'subtle', {value: webcrypto.subtle, configurable: true});
      window.MeowPantry.state.activeTab = 'daily'; // Keep post-start pantry hint writes outside this assertion.
      if (!locked) delete window.navigator.locks;
    });
    const windows = await Promise.all([start(), start()]);
    try {
      await Promise.all(windows.map(window => waitForWritable(window, locked)));
      assert.equal(initialReads, 2);
      const commits = windows.map(window => window.MeowPantry.state.items.filter(item => item.isSample).length);
      assert.deepEqual(commits, [4, 4]);
      const disk = await capture(env);
      const [, keyList, rows] = disk[0].find(([name]) => name === 'kv');
      const marker = JSON.parse(rows[keyList.indexOf(keys.commit)]);
      const evidence = JSON.parse(rows[keyList.indexOf(evidenceKey)]);
      assert.equal(marker.protocolVersion, 2);
      assert.equal(marker.parentCommitId, JSON.parse(evidence.sourceMarker).commitId);
      assert.equal(JSON.parse(rows[keyList.indexOf(keys.items)]).length, 4);
    } finally { await close(env, ...windows); }
  }

  for (const locked of [true, false]) {
    const env = await blank();
    const originalOpen = env.factory.open.bind(env.factory);
    let published = false;
    let publishedDisk;
    env.factory.open = (...args) => {
      const req = originalOpen(...args);
      req.addEventListener('success', () => {
        const db = req.result;
        const native = db.transaction.bind(db);
        db.transaction = (stores, mode, ...tail) => {
          const tx = native(stores, mode, ...tail);
          if (!published && stores === 'kv' && mode === 'readonly') {
            Object.defineProperty(tx, 'oncomplete', {set(callback) {
              tx.addEventListener('complete', async event => {
                published = true;
                await write(env, store => {
                  store.put(2, floor);
                  store.put('{"protocolVersion":2}', keys.commit);
                  store.put('{}', evidenceKey);
                });
                publishedDisk = await capture(env);
                callback.call(tx, event);
              });
            }});
          }
          return tx;
        };
      });
      return req;
    };
    const window = await boot(env, true, false, instrument(env, async () => authority, window => {
      if (!locked) delete window.navigator.locks;
    }));
    try {
      assert.ok(published);
      const {Storage: api, state} = window.MeowPantry;
      assert.equal(api.canMutate(), false);
      assert.equal(state.items.length, 0);
      assert.equal(api.getVerifiedAuthority(), null);
      assert.equal(await new Promise(resolve => api.saveToStorage(false, resolve)), false);
      assert.deepEqual(await capture(env), publishedDisk);
    } finally { await close(env, window); }
  }
}

async function afterInitializationCommit(authority) {
  const env = await blank();
  const originalOpen = env.factory.open.bind(env.factory);
  let publishedDisk;
  env.factory.open = (...args) => {
    const req = originalOpen(...args);
    req.addEventListener('success', () => {
      const db = req.result;
      const native = db.transaction.bind(db);
      db.transaction = (stores, mode, ...tail) => {
        const tx = native(stores, mode, ...tail);
        if (!publishedDisk && mode === 'readwrite' && Array.isArray(stores) && stores.includes('photos')) {
          Object.defineProperty(tx, 'oncomplete', {set(callback) {
            tx.addEventListener('complete', async event => {
              await write(env, store => {
                store.put(2, floor);
                store.put('{"protocolVersion":2}', keys.commit);
                store.put('{}', evidenceKey);
              });
              publishedDisk = await capture(env);
              callback.call(tx, event);
            });
          }});
        }
        return tx;
      };
    });
    return req;
  };
  const window = await boot(env, true, false, instrument(env, async () => authority));
  try {
    assert.ok(publishedDisk, 'a second connection published after the initialization write committed');
    assert.equal(window.MeowPantry.state.items.length, 0);
    assert.equal(window.MeowPantry.Storage.canMutate(), false);
    assert.deepEqual(await capture(env), publishedDisk);
  } finally { await close(env, window); }
}

async function mixedModules(authority) {
  const compatible = {authorityInterfaceVersion: 1, isVerifiedAuthority: () => true};
  const partial = {status: 'complete', isCurrent: () => true};
  const cases = [
    [async () => { throw new Error('missing dependency'); }, 'database-error'],
    [async () => ({authorityInterfaceVersion: 1}), 'module-incompatible'],
    [async () => ({...authority, authorityInterfaceVersion: 2}), 'module-incompatible'],
    [async () => ({createAuthorityReader: authority.createAuthorityReader}), 'module-incompatible'],
    [async () => ({...compatible, createAuthorityReader: () => ({read: async () => partial})}), 'module-incompatible'],
    [async () => ({...compatible, createAuthorityReader: () => ({read: async () => ({status: 'protocol2-readonly'})})}), 'module-incompatible'],
    [async () => ({...compatible, createAuthorityReader: () => ({read: async () => ({...partial, authority: {}})})}), 'module-incompatible'],
    [async () => ({...compatible, createAuthorityReader: () => ({read: async () => ({...partial, authority: {marker: {}}})})}), 'module-incompatible'],
    [async () => ({...compatible, createAuthorityReader: () => ({read: async () => { throw new Error('async read failure'); }})}), 'database-error']
  ];

  const archive = process.env.TEST_READER_FREEZE_ARCHIVE;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-reader-mix-'));
  try {
    if (archive) {
      const hash = bytes => createHash('sha256').update(bytes).digest('hex');
      const manifest = fs.readFileSync(path.join(archive, 'ARCHIVE.sha256'));
      assert.equal(hash(manifest), '1f69b96fd96096eaab8225d75d5311bf1983ac6b5453441d01e87f2f49b083e6');
      for (const name of ['protocol2-reader.mjs', 'business-root.mjs', 'root-canonical.mjs']) {
        const entry = './source/js/' + name;
        const expected = manifest.toString().split('\n').find(line => line.endsWith('  ' + entry));
        const bytes = fs.readFileSync(path.join(archive, entry));
        assert.equal(hash(bytes), expected?.slice(0, 64), name);
        fs.writeFileSync(path.join(temp, name), bytes);
      }
      fs.copyFileSync('js/protocol2-authority.mjs', path.join(temp, 'protocol2-authority.mjs'));
      const mixed = await import(pathToFileURL(path.join(temp, 'protocol2-authority.mjs')));
      cases.push([async () => mixed, 'module-incompatible']);
    } else console.log('Real frozen mixed-module check requires TEST_READER_FREEZE_ARCHIVE');

    const {buildBusinessRoot, immutableEntries} = await import('../js/business-root.mjs');
    const root = await buildBusinessRoot({items: [], settings: {}, logs: [], stockHistory: []}, {subtle: webcrypto.subtle});
    for (const [loadModule, status] of cases) {
      const env = await blank();
      await write(env, store => {
        store.put(2, floor);
        store.put(JSON.stringify({protocolVersion: 2, commitId: 'mixed', rootId: root.rootId,
          rootDigest: root.rootDigest, markerDigest: 'invalid'}), keys.commit);
        store.put('invalid-evidence', evidenceKey);
        for (const [key, bytes] of immutableEntries(root)) store.put(bytes, 'mp2/' + key);
      });
      const before = await capture(env);
      const window = await boot(env, true, false, instrument(env, loadModule));
      try {
        const {Storage: api, state} = window.MeowPantry;
        assert.equal(state.storageHealth.authorityReadStatus, status);
        assert.equal(state.items.length, 0);
        assert.equal(api.canMutate(), false);
        assert.equal(api.getVerifiedAuthority(), null);
        assert.deepEqual(await capture(env), before);
      } finally { await close(env, window); }
    }
  } finally { fs.rmSync(temp, {recursive: true, force: true}); }
}

async function rejectedOldTask(authority) {
  const env = await blank();
  await write(env, store => {
    store.put(2, floor);
    store.put('{"protocolVersion":2}', keys.commit);
    store.put('{}', evidenceKey);
  });
  const disk = await capture(env);
  let window;
  let rejectOld;
  let moduleRequested;
  const entered = new Promise(resolve => { moduleRequested = resolve; });
  let requests = 0;
  const load = async () => {
    if (requests++ > 0) return authority;
    return new Promise((resolve, reject) => {
      rejectOld = reject;
      moduleRequested();
    });
  };
  const first = boot(env, true, false, instrument(env, load, page => { window = page; }));
  await entered;
  try {
    const api = window.MeowPantry.Storage;
    await new Promise(resolve => api.loadFromStorage(resolve));
    assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
    rejectOld(new Error('The superseded module failed asynchronously'));
    await first;
    assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
    assert.equal(api.canMutate(), false);
    assert.equal(api.getVerifiedAuthority(), null);
    assert.deepEqual(await capture(env), disk);
  } finally { await close(env, window); }
}

async function dependencyAndMeasurement(authority) {
  const counter = globalThis.MeowAuthorityBudget;
  const invalid = [NaN, Infinity, -Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER + 1, '90'];
  const broken = invalid.map(bytes => () => ({bytes, units: 3, exact: true})).concat([
    () => null, () => undefined, () => ({bytes: 3, units: 3}),
    () => ({bytes: 3, units: 3, exact: false}),
    () => ({bytes: 0, units: 3, exact: true}),
    () => ({bytes: 3, units: '3', exact: true}),
    () => ({bytes: 3, units: 3, exact: 'true'}),
    () => { throw new Error('measurement failed'); },
    async () => { throw new Error('asynchronous measurement failed'); },
    async () => ({bytes: 3, units: 3, exact: true})
  ]);
  for (const authoritySize of broken) {
    assert.throws(() => counter.checkedSize.call({...counter, authoritySize}, 'abc', 3), Error);
  }
  assert.throws(() => counter.checkedSize.call({...counter,
    authoritySize: () => ({bytes: 3, units: 3, exact: true})}, 'abc', 2), /Inconsistent/);

  for (const [name, invalidate, historical] of [
    ['missing script', () => undefined, false],
    ['wrong version', budget => ({...budget, version: 2}), true],
    ['missing function', budget => ({...budget, authoritySize: undefined}), true],
    ['incompatible checked function', budget => ({...budget, checkedSize: () => ({bytes: NaN})}), false]
  ]) {
    const env = historical ? await setup() : await blank();
    const before = await capture(env);
    const window = await boot(env, true, false, page => {
      page.MeowAuthorityBudget = invalidate(page.MeowAuthorityBudget);
    });
    try {
      const {Storage: api, state} = window.MeowPantry;
      assert.equal(state.storageHealth.authorityReadStatus, 'dependency-unavailable', name);
      assert.equal(state.items.length, 0, name);
      assert.equal(api.canMutate(), false, name);
      assert.deepEqual(await capture(env), before, name);
      assert.equal(await new Promise(resolve => api.saveToStorage(false, resolve)), false);
      assert.deepEqual(await capture(env), before, name);
    } finally { await close(env, window); }
  }

  const env = await blank();
  const marker = '{"protocolVersion":2,"padding":"' + '猫'.repeat(30318) + '"}';
  assert.ok(Buffer.byteLength(marker) > 65536 && marker.length < 65536);
  await write(env, store => store.put(marker, keys.commit));
  const before = await capture(env);
  let parsed = 0;
  const page = await boot(env, true, false, window => {
    const healthy = window.MeowAuthorityBudget;
    window.MeowAuthorityBudget = {...healthy, authoritySize(value, limit) {
      return value === marker ? {bytes: NaN, exact: true, units: value.length} : healthy.authoritySize(value, limit);
    }};
    const parse = window.JSON.parse;
    window.JSON.parse = function (value, ...args) {
      if (value === marker) parsed++;
      return parse.call(this, value, ...args);
    };
  });
  try {
    assert.equal(parsed, 0);
    assert.equal(page.MeowPantry.state.storageHealth.authorityReadStatus, 'dependency-unavailable');
    assert.equal(page.MeowPantry.Storage.canMutate(), false);
    assert.deepEqual(await capture(env), before);

    await write(env, store => { store.put(2, floor); store.put('{}', evidenceKey); });
    const withAuthority = await capture(env);
    for (const authoritySize of broken) {
      globalThis.MeowAuthorityBudget = {...counter, authoritySize(value, limit) {
        return value === marker ? authoritySize() : counter.authoritySize(value, limit);
      }};
      const result = await authority.createAuthorityReader(env.db, {
        store: 'kv', markerKey: keys.commit, subtle: webcrypto.subtle
      }).read();
      assert.equal(result.status, 'dependency-unavailable');
      assert.equal(result.state, undefined);
      assert.equal(result.stats.authorityParses, 0);
      assert.equal(result.stats.digestBytes, 0);
      assert.deepEqual(await capture(env), withAuthority);
    }
  } finally {
    globalThis.MeowAuthorityBudget = counter;
    await close(env, page);
  }
}

async function finalTransactionDelivery() {
  for (const abort of [false, true]) {
    const env = await blank();
    const handoffs = [];
    let requestSucceeded = false;
    let transactionCompleted = false;
    const originalOpen = env.factory.open.bind(env.factory);
    env.factory.open = (...args) => {
      const request = originalOpen(...args);
      request.addEventListener('success', () => {
        const db = request.result;
        const transaction = db.transaction.bind(db);
        db.transaction = (stores, mode, ...tail) => {
          const tx = transaction(stores, mode, ...tail);
          if (mode !== 'readonly' || stores !== 'kv' || requestSucceeded) return tx;
          const native = tx.objectStore.bind(tx);
          const seen = new WeakSet();
          tx.objectStore = name => {
            const store = native(name);
            if (seen.has(store)) return store;
            seen.add(store);
            const getKey = store.getKey.bind(store);
            store.getKey = key => {
              const read = getKey(key);
              if (key === keys.snapshot) {
                tx.addEventListener('complete', () => { transactionCompleted = true; });
                read.addEventListener('success', () => {
                  requestSucceeded = true;
                  assert.deepEqual(handoffs, []);
                  if (abort) queueMicrotask(() => tx.abort());
                });
              }
              return read;
            };
            return store;
          };
          return tx;
        };
      });
      return request;
    };
    env.scriptOverrides = {'js/app.js': fs.readFileSync('js/app.js', 'utf8').replace(
      'Storage.loadFromStorage(function () {\n      UI.renderAll();',
      'Storage.loadFromStorage(function () {\n      global.recordStartup();\n      UI.renderAll();')};
    const window = await boot(env, true, false, page => {
      page.MeowPantry.state.activeTab = 'daily';
      page.recordStartup = () => {
        const {Storage: api, state} = page.MeowPantry;
        handoffs.push({items: state.items.length, canMutate: api.canMutate(), complete: transactionCompleted});
      };
    });
    assert.ok(requestSucceeded);
    assert.deepEqual(handoffs, [{items: abort ? 0 : 4, canMutate: false, complete: !abort}]);
    if (!abort) await waitForWritable(window, true);
    const committed = await capture(env);
    const [, names, records] = committed[0].find(([name]) => name === 'kv');
    assert.equal(JSON.parse(records[names.indexOf(keys.items)]).length, 4);
    const marker = JSON.parse(records[names.indexOf(keys.commit)]);
    if (abort) assert.equal(marker.protocolVersion, 1);
    else {
      assert.equal(marker.protocolVersion, 2);
      assert.equal(records[names.indexOf(floor)], 2);
      assert.equal(typeof records[names.indexOf(evidenceKey)], 'string');
    }
    const connection = await new Promise(resolve => window.MeowPantry.Storage.openIDB(resolve));
    connection.close();
    window.close();
    delete env.scriptOverrides;
    const restarted = await boot(env, true, false, page => { page.MeowPantry.state.activeTab = 'daily'; });
    try {
      assert.equal(restarted.MeowPantry.state.items.length, 4);
      assert.equal(restarted.MeowPantry.Storage.canMutate(), true);
      const migrated = await capture(env);
      const storedRows = snapshot => Object.fromEntries(snapshot[0].map(([name, rowKeys, values]) =>
        [name, Object.fromEntries(rowKeys.map((key, index) => [key, values[index]]))]));
      const beforeRows = storedRows(committed);
      const afterRows = storedRows(migrated);
      for (const key of [keys.items, keys.settings, keys.logs, keys.stockHistory]) {
        assert.deepEqual(afterRows.kv[key], beforeRows.kv[key], key);
      }
      assert.deepEqual(afterRows.photos, beforeRows.photos);
      assert.deepEqual(afterRows.attachments, beforeRows.attachments);
      assert.equal(JSON.parse(afterRows.kv[keys.commit]).protocolVersion, 2);
      assert.equal(afterRows.kv[floor], 2);
      assert.equal(typeof afterRows.kv[evidenceKey], 'string');
    } finally { await close(env, restarted); }
  }
}

async function startupHandoff(authority) {
  const {buildBusinessRoot, immutableEntries} = await import('../js/business-root.mjs');
  const {canonicalJSON, hashCanonical, utf8} = await import('../js/root-canonical.mjs');
  const digest = (domain, value) => hashCanonical(domain, utf8(canonicalJSON(value)), webcrypto.subtle);
  const business = {items: [], settings: {label: 'new authority'}, logs: [], stockHistory: []};
  const root = await buildBusinessRoot(business, {subtle: webcrypto.subtle});
  const firstCommitId = 'startup-handoff-protocol-2';

  for (const mode of [
    'broadcast', 'storage', 'storage-repeat', 'cooperating-lock',
    'photo-preview', 'photo-closed', 'photo-first-read-abort', 'photo-first-open-error'
  ]) {
    const photoAbort = mode.startsWith('photo-');
    const legacyWinner = ['photo-recheck-photos', 'photo-recheck-protocol1'].includes(mode);
    const failedRecheck = mode.startsWith('photo-recheck-') && !['photo-recheck-protocol1', 'photo-recheck-replaced'].includes(mode);
    const initialReadFailure = mode.startsWith('photo-first-');
    const env = await blank();
    let legacyWriter;
    if (photoAbort && mode !== 'photo-closed') {
      const initial = await boot(env, true, false, window => { window.MeowPantry.state.activeTab = 'daily'; });
      // 首次初始化后会用 setTimeout 在后台把协议 1 迁到协议 2；boot() 只固定等 50ms，慢的 CI 上迁移可能还没提交。
      // 先等它完成（canMutate 在迁移挂起期间为 false），否则 originalDisk 会拍到迁移前的盘，之后迁移提交让断言失败。
      await waitForWritable(initial);
      const initialDb = await new Promise(resolve => initial.MeowPantry.Storage.openIDB(resolve));
      if (legacyWinner) legacyWriter = initial;
      else {
        initialDb.close();
        initial.close();
      }
    }
    const originalDisk = await capture(env);
    let channel, page, writer, publishedDisk;
    let writerStarted = false;
    let readerStarts = 0;
    let injected = false;
    let requestError;
    let replacement;
    const handoffs = [];
    async function publish() {
      writerStarted = true;
      if (legacyWinner) {
        legacyWriter.MeowPantry.state.items[0].name = 'new protocol 1 authority';
        assert.equal(await new Promise(resolve => legacyWriter.MeowPantry.Storage.saveToStorage(false, resolve)), true);
        publishedDisk = await capture(env);
        return;
      }
      const before = await capture(env);
      const [, names, records] = before[0].find(([name]) => name === 'kv');
      const sourceMarker = records[names.indexOf(keys.commit)];
      const source = JSON.parse(sourceMarker);
      assert.equal(JSON.parse(records[names.indexOf(keys.items)]).length, 4,
        'the initialization write legally committed before publication');
      const evidence = {formatVersion: 1, firstCommitId, sourceMarker,
        sourceKeyDigests: Object.fromEntries(Object.keys(business).map(key => [key, 'b'.repeat(64)]))};
      evidence.evidenceDigest = await digest('migration-evidence', evidence);
      const marker = {
        protocolVersion: 2, schemaVersion: 6, commitId: firstCommitId, parentCommitId: source.commitId,
        revision: 2, rootId: root.rootId, rootDigest: root.rootDigest, migrationEvidenceDigest: evidence.evidenceDigest,
        operationalSettings: {
          lastSavedAt: 1, lastBackupDate: '', lastJsonExportAt: '', unsavedChangesCount: 1,
          schemaVersion: 5, lsSlimMode: false
        },
        mirror: {expected: {commitId: firstCommitId, projectionDigest: 'c'.repeat(64)}, previousObserved: null,
          legacyProof: {protocolVersion: 1, commitId: source.commitId, fingerprint: source.fingerprint}}
      };
      marker.markerDigest = await digest('marker', marker);
      await write(env, store => {
        store.put(2, floor);
        store.put(JSON.stringify(marker), keys.commit);
        store.put(JSON.stringify(evidence), evidenceKey);
        for (const [key, bytes] of immutableEntries(root)) store.put(bytes, 'mp2/' + key);
      });
      publishedDisk = await capture(env);
    }
    const originalOpen = env.factory.open.bind(env.factory);
    let intercepted = false;
    env.factory.open = (...args) => {
      if (mode === 'photo-first-open-error' && !injected) {
        injected = true;
        throw new Error('Injected initial open failure');
      }
      const request = originalOpen(...args);
      request.addEventListener('success', () => {
        const db = request.result;
        const native = db.transaction.bind(db);
        db.transaction = (stores, transactionMode, ...tail) => {
          const tx = native(stores, transactionMode, ...tail);
          if (transactionMode !== 'readonly') {
            if (intercepted && mode === 'photo-recheck-photos' && !injected &&
                Array.isArray(stores) && stores.includes('photos') && stores.includes('kv')) {
              injected = true;
              queueMicrotask(() => tx.abort());
              return tx;
            }
            if (!intercepted && !initialReadFailure && photoAbort && mode !== 'photo-preview' && Array.isArray(stores) &&
                stores.length === 2 && stores.includes('photos') && stores.includes('kv')) {
              intercepted = true;
              Object.defineProperty(tx, 'onabort', {set(callback) {
                tx.addEventListener('abort', async event => {
                  if (mode === 'photo-closed') {
                    forceCloseDatabase(db);
                  } else if (mode !== 'photo-preview') {
                    await publish();
                    channel.onmessage({data: 'committed'});
                    if (mode === 'photo-recheck-open') {
                      const api = page.MeowPantry.Storage;
                      const open = api.openIDB;
                      api.openIDB = done => {
                        api.openIDB = open;
                        injected = true;
                        done(null);
                      };
                    }
                  }
                  callback.call(tx, event);
                });
                queueMicrotask(() => tx.abort());
              }});
            }
            return tx;
          }
          if (!injected && stores === 'kv' && (mode === 'photo-first-read-abort' ||
              (intercepted && ['photo-recheck-abort', 'photo-recheck-request', 'photo-recheck-close', 'photo-recheck-repeat'].includes(mode)))) {
            injected = true;
            if (mode === 'photo-recheck-request') {
              const objectStore = tx.objectStore.bind(tx);
              tx.objectStore = name => {
                const store = objectStore(name);
                const get = store.get.bind(store);
                store.get = key => {
                  const request = get(key);
                  if (key === keys.commit) request.addEventListener('error', () => { requestError = request.error.name; });
                  return request;
                };
                return store;
              };
            }
            queueMicrotask(() => {
              if (mode === 'photo-recheck-close') forceCloseDatabase(db);
              if (mode === 'photo-recheck-repeat') channel.onmessage({data: 'committed'});
              // Abort before a successful request can expose the new authority.
              tx.abort();
            });
            return tx;
          }
          if (intercepted || initialReadFailure) return tx;
          if (stores !== 'kv') return tx;
          const objectStore = tx.objectStore.bind(tx);
          const seen = new WeakSet();
          tx.objectStore = name => {
            const store = objectStore(name);
            if (seen.has(store)) return store;
            seen.add(store);
            const getKey = store.getKey.bind(store);
            store.getKey = key => {
              const read = getKey(key);
              if (key === keys.snapshot && !intercepted) {
                intercepted = true;
                Object.defineProperty(tx, 'oncomplete', {set(callback) {
                  tx.addEventListener('complete', async event => {
                    if (mode === 'cooperating-lock') {
                      writer = page.navigator.locks.request('meow-pantry-storage', {mode: 'exclusive'}, publish);
                      // Drain any grant already queued by the lock harness before handoff.
                      await new Promise(resolve => setImmediate(resolve));
                    } else {
                      await publish();
                      if (mode === 'broadcast') channel.onmessage({data: 'committed'});
                      else page.dispatchEvent(new page.StorageEvent('storage', {key: keys.local}));
                    }
                    callback.call(tx, event);
                  });
                }});
              }
              return read;
            };
            return store;
          };
          return tx;
        };
      });
      return request;
    };
    const beforeLoad = instrument(env, async () => {
      readerStarts++;
      if (['storage-repeat', 'photo-repeat'].includes(mode) && readerStarts === 1) {
        page.dispatchEvent(new page.StorageEvent('storage', {key: keys.local}));
      }
      if (mode === 'photo-recheck-reader' && !injected) {
        injected = true;
        throw new Error('Injected authority reader load failure');
      }
      if (mode === 'photo-recheck-replaced' && readerStarts === 1) {
        replacement = new Promise(resolve => page.loadStartupDirectly(resolve));
      }
      return authority;
    }, window => {
      page = window;
      window.MeowPantry.state.activeTab = 'daily';
      if (mode.startsWith('storage') || ['photo-notice-no-lock', 'photo-recheck-abort'].includes(mode)) delete window.navigator.locks;
      if (mode === 'broadcast' || photoAbort) window.BroadcastChannel = class {
        constructor() { channel = this; }
        postMessage() {}
      };
      window.recordStartup = ok => {
        const {Storage: api, state} = window.MeowPantry;
        handoffs.push({ok, items: state.items.length, canMutate: api.canMutate(), writerStarted});
      };
    });
    env.scriptOverrides['js/storage.js'] = storageSource
      .replace('var callback = done;', 'var callback = done; global.startupCallback ??= callback;')
      .replace("if (typeof callback === 'function') callback(ok);",
        "if (callback === global.startupCallback) global.recordStartup(ok); if (typeof callback === 'function') callback(ok);")
      .concat('\nwindow.loadStartupDirectly = window.MeowPantry.Storage.loadFromStorage;');
    const window = await boot(env, true, false, beforeLoad);
    try {
      assert.ok(initialReadFailure ? injected : mode === 'photo-preview' ? !intercepted : intercepted, mode);
      const api = window.MeowPantry.Storage;
      async function assertUpgradedAuthority() {
        const authority = api.getVerifiedAuthority();
        assert.ok(authority);
        assert.notEqual(authority.commitId, firstCommitId,
          'schema 5 authority is upgraded with a new schema 6 commit');
        assert.equal(authority.operationalSettings.schemaVersion, 6);
        assert.equal(authority.data.settings.label, 'new authority');
        const [, names, records] = (await capture(env))[0].find(([name]) => name === 'kv');
        const marker = JSON.parse(records[names.indexOf(keys.commit)]);
        assert.equal(marker.parentCommitId, firstCommitId);
        assert.equal(marker.schemaVersion, 6);
      }
      function assertOnlySchemaUpgrade(previous, current) {
        const beforeStores = new Map(previous[0].map(([name, storeKeys, rows]) =>
          [name, new Map(storeKeys.map((key, index) => [key, rows[index]]))]));
        const afterStores = new Map(current[0].map(([name, storeKeys, rows]) =>
          [name, new Map(storeKeys.map((key, index) => [key, rows[index]]))]));
        assert.deepEqual(Array.from(afterStores.keys()).sort(), Array.from(beforeStores.keys()).sort());
        for (const [name, before] of beforeStores) {
          const after = afterStores.get(name);
          for (const [key, value] of before) {
            assert.ok(after.has(key), `${name}/${key} is retained during schema upgrade`);
            if (name !== 'kv' || key !== keys.commit) assert.deepEqual(after.get(key), value, `${name}/${key}`);
          }
          const added = Array.from(after.keys()).filter(key => !before.has(key));
          assert.ok(name === 'kv'
            ? added.every(key => typeof key === 'string' && (/^mp2\/(root|segment)\//.test(key) || key === 'mp2/page-cleanup'))
            : added.length === 0, `${name} only receives new immutable root resources`);
        }
      }
      if (mode === 'cooperating-lock') {
        assert.deepEqual(handoffs, [{ok: true, items: 4, canMutate: false, writerStarted: false}]);
        await writer;
        assert.ok(writerStarted);
        await assertUpgradedAuthority();
      } else if (mode === 'photo-preview') {
        assert.deepEqual(handoffs, [{ok: true, items: 4, canMutate: true, writerStarted: false}], mode);
        assert.ok(api.getVerifiedAuthority());
      } else if (mode === 'photo-closed' || initialReadFailure) {
        const preview = mode !== 'photo-closed';
        assert.deepEqual(handoffs, [{ok: preview, items: preview ? 4 : 0, canMutate: false, writerStarted: false}], mode);
        assert.equal(api.getVerifiedAuthority(), null);
        if (!preview) assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'database-error');
      } else if (mode === 'photo-recheck-protocol1') {
        assert.deepEqual(handoffs, [{ok: true, items: 4, canMutate: true, writerStarted: true}], mode);
        assert.equal(window.MeowPantry.state.items[0].name, 'new protocol 1 authority');
      } else if (mode === 'broadcast' || mode === 'storage') {
        assert.deepEqual(handoffs, [{ok: true, items: 0, canMutate: true, writerStarted: true}], mode);
        await assertUpgradedAuthority();
      } else {
        assert.deepEqual(handoffs, [{ok: false, items: 0, canMutate: false, writerStarted: true}], mode);
        if (['storage-repeat', 'photo-repeat'].includes(mode)) {
          assert.equal(readerStarts, 1);
          assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'baseline-changed');
          assert.equal(api.getVerifiedAuthority(), null);
        } else if (failedRecheck) {
          assert.ok(injected, mode);
          assert.equal(api.getVerifiedAuthority(), null);
          const status = mode === 'photo-recheck-close' ? 'cancelled' :
            mode === 'photo-recheck-repeat' ? 'baseline-changed' :
            mode === 'photo-recheck-reader' ? 'database-error' : 'recheck-failed';
          assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, status, mode);
          if (mode === 'photo-recheck-request') assert.equal(requestError, 'AbortError');
        } else {
          if (replacement) assert.equal(await replacement, false);
          assert.equal(api.getVerifiedAuthority()?.commitId, firstCommitId);
          assert.deepEqual(api.getVerifiedAuthority()?.data, business);
        }
      }
      if (!['photo-recheck-protocol1', 'broadcast', 'storage', 'cooperating-lock', 'photo-preview'].includes(mode)) {
        assert.equal(await new Promise(resolve => api.saveToStorage(false, resolve)), false);
      }
      const currentDisk = await capture(env);
      if (['broadcast', 'storage', 'cooperating-lock'].includes(mode)) {
        assertOnlySchemaUpgrade(publishedDisk, currentDisk);
      } else {
        assert.deepEqual(currentDisk, publishedDisk || originalDisk, mode);
      }
      if (mode === 'photo-recheck-photos') {
        assert.equal(await new Promise(resolve => window.loadStartupDirectly(resolve)), true);
        assert.equal(window.MeowPantry.state.items[0].name, 'new protocol 1 authority');
        assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, undefined);
        assert.equal(api.canMutate(), true);
        assert.equal(handoffs.length, 1);
        assert.deepEqual(await capture(env), publishedDisk);
      }
      if (failedRecheck || initialReadFailure) {
        env.factory.open = originalOpen;
        env.scriptOverrides['js/storage.js'] = storageSource;
        const restarted = await boot(env, true, false, instrument(env, async () => authority,
          page => { page.MeowPantry.state.activeTab = 'daily'; }));
        try {
          const restartedApi = restarted.MeowPantry.Storage;
          if (publishedDisk && !legacyWinner) {
            assert.deepEqual(restartedApi.getVerifiedAuthority()?.data, business, mode);
            assert.equal(restartedApi.canMutate(), false, mode);
          } else {
            assert.equal(restarted.MeowPantry.state.items.length, 4, mode);
            assert.equal(restartedApi.canMutate(), true, mode);
          }
          assert.deepEqual(await capture(env), publishedDisk || originalDisk, mode);
        } finally {
          const db = await new Promise(resolve => restarted.MeowPantry.Storage.openIDB(resolve));
          db?.close();
          restarted.close();
        }
      }
    } finally { await close(env, window, ...(legacyWriter ? [legacyWriter] : [])); }
  }
}

const watchdog = setTimeout(() => {
  console.error('Startup fixture did not settle');
  process.exit(1);
}, 20000);

(async () => {
  const authority = await import('../js/protocol2-authority.mjs');
  await startupBudget(authority);
  await emptyStartup(authority);
  await afterInitializationCommit(authority);
  await mixedModules(authority);
  await rejectedOldTask(authority);
  await dependencyAndMeasurement(authority);
  await finalTransactionDelivery();
  await startupHandoff(authority);
  clearTimeout(watchdog);
  console.log('UTF-8 startup preflight, atomic blank initialization and incompatible authority modules pass');
})().catch(error => { console.error(error); process.exit(1); });
