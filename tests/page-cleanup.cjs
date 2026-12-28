// 旧数据页的清理：不再使用的会删，正在用的、刚淘汰的、旧版本写的都不删；照片不动。
const assert = require('node:assert/strict');
const { IDBKeyRange } = require('fake-indexeddb');
const { setup, boot: bootPage, keys } = require('./photo-protection.cjs');

const boot = env => bootPage(env, true, false, window => { window.IDBKeyRange = IDBKeyRange; });

const recordKey = 'mp2/page-cleanup';
const markerKey = 'meow_pantry_internal_commit';
const minute = 60 * 1000;

const request = (db, mode, run, store = 'kv') => new Promise((resolve, reject) => {
  const tx = db.transaction(store, mode);
  const result = run(tx.objectStore(store));
  tx.oncomplete = () => resolve(result?.result);
  tx.onabort = () => reject(tx.error);
});
const pages = async db => (await request(db, 'readonly', store => store.getAllKeys())).filter(key => /^mp2\/(?:root|segment)\//.test(key));
const read = (db, key) => request(db, 'readonly', store => store.get(key));
const write = (db, key, value) => request(db, 'readwrite', store => store.put(value, key));
const save = window => new Promise(resolve => window.MeowPantry.Storage.saveToStorage(false, resolve));
const plain = value => JSON.parse(JSON.stringify(value));

async function rows(window, count) {
  const { state } = window.MeowPantry;
  for (let i = 0; i < count; i++) {
    state.logs.push({ id: 'old-' + i, date: '2026-01-01', category: 'dry', brand: '测试', name: '猫粮', itemId: '', amount: '25克', note: '记录'.repeat(30) });
  }
  assert.equal(await save(window), true);
}
async function feed(window, id) {
  window.MeowPantry.state.logs.unshift({ id, date: '2026-01-02', category: 'dry', brand: '测试', name: '猫粮', itemId: '', amount: '20克' });
  assert.equal(await save(window), true);
}
/** 把计时往前拨，等于过了这么久。 */
async function age(db, ms) {
  const record = await read(db, recordKey);
  await write(db, recordKey, { ...record, markedAt: record.markedAt - ms });
}

async function photoCleanup() {
  const day = 24 * 60 * minute;
  const env = await setup();
  env.local.delete(keys.local);
  const window = await boot(env);
  try {
    const { Storage, state } = window.MeowPantry;
    const names = ['used', 'deleted', 'snapshot', 'unsaved', 'returned'].map(name => name + '-photo:3');
    const [used, deleted, inSnapshot, unsaved, returned] = names;
    assert.equal(await save(window), true);
    await request(env.db, 'readwrite', store => { for (const id of names) store.put(new Blob(['abc'], { type: 'image/png' }), id); }, 'photos');
    const left = async () => (await request(env.db, 'readonly', store => store.getAllKeys(), 'photos')).filter(id => names.includes(id)).sort();
    const recordOf = () => read(env.db, 'mp2/photo-cleanup');
    const later = async days => {
      const { unused } = await recordOf();
      await write(env.db, 'mp2/photo-cleanup', { version: 1, unused: Object.fromEntries(Object.entries(unused).map(([id, since]) => [id, since - days * day])) });
    };
    const refer = id => { state.items[0].photoIds = [...state.items[0].photoIds || [], id]; };
    refer(used);
    assert.equal(await save(window), true);
    refer(unsaved); // 只在页面里，还没保存
    const snapshotKey = keys.snapshot, original = await read(env.db, snapshotKey);
    await write(env.db, snapshotKey, JSON.stringify({ items: [{ id: 'gone', photoIds: [inSnapshot] }] }));

    assert.equal(await Storage.sweepUnusedPhotos(), 0, '第一次只记下时间');
    const marked = Object.keys((await recordOf()).unused);
    assert.ok(marked.includes(deleted) && marked.includes(returned));
    for (const id of [used, inSnapshot, unsaved]) assert.ok(!marked.includes(id), id + ' 还在用');

    await later(29);
    assert.equal(await Storage.sweepUnusedPhotos(), 0, '29 天还留着');
    assert.deepEqual(await left(), names.slice().sort());

    refer(returned); // 又用上了：取消计时
    await later(2);
    // 别的页面刚保存过：这个页面不知道哪些还在用，不删
    const marker = await read(env.db, markerKey);
    await write(env.db, markerKey, marker.replace(/"commitId":"[^"]+"/, '"commitId":"other"'));
    assert.equal(await Storage.sweepUnusedPhotos(), 0);
    await write(env.db, markerKey, marker);
    // 快照读不懂也不删
    await write(env.db, snapshotKey, 42);
    assert.equal(await Storage.sweepUnusedPhotos(), 0);
    await write(env.db, snapshotKey, JSON.stringify({ items: [{ id: 'gone', photoIds: [inSnapshot] }] }));
    assert.deepEqual(await left(), names.slice().sort());

    assert.ok(await Storage.sweepUnusedPhotos() >= 1);
    assert.deepEqual(await left(), names.filter(id => id !== deleted).sort(), '满 30 天只删没用的那张');
    assert.equal((await recordOf()).unused[returned], undefined);

    // 快照换掉以后，从那时起再留 30 天；重新不用的也重新计时
    await write(env.db, snapshotKey, original);
    state.items[0].photoIds = state.items[0].photoIds.filter(id => id !== returned);
    assert.equal(await Storage.sweepUnusedPhotos(), 0);
    const { unused } = await recordOf();
    assert.ok([inSnapshot, returned].every(id => Date.now() - unused[id] < minute));
    // 系统时间往回调过：重新计时
    await later(-40);
    assert.equal(await Storage.sweepUnusedPhotos(), 0);
    assert.ok(Date.now() - (await recordOf()).unused[returned] < minute);
  } finally {
    window.close();
    env.db.close();
  }
  console.log('Unused product photos are kept for 30 days; anything still referenced stays');
}

(async () => {
  const env = await setup();
  env.local.delete(keys.local);
  let window = await boot(env);
  try {
    const { Storage, state } = window.MeowPantry;
    await rows(window, 1500);

    // 记一次只写最前面的几页
    const before = new Set(await pages(env.db));
    await feed(window, 'feed-1');
    const added = (await pages(env.db)).filter(key => !before.has(key));
    assert.ok(before.size > 15, '记录要多到分成很多页');
    assert.ok(added.length <= 5, '记一次喂食只写变动的页，实际写了 ' + added.length + ' 页');

    // 刚淘汰的先留着
    const grown = (await pages(env.db)).length;
    assert.equal(await Storage.sweepOldPages(), 0);
    assert.equal((await pages(env.db)).length, grown, '10 分钟内淘汰的不删');

    // 过了时间：计时以前就没用的都删；计时以后用过的留到下一轮，照片和别的键不动
    const photos = await request(env.db, 'readonly', store => store.getAllKeys(), 'photos');
    const others = async () => (await request(env.db, 'readonly', store => store.getAllKeys())).filter(key => !/^mp2\/(?:root|segment)\//.test(key));
    const otherKeys = await others();
    // 很多旧页要分批删
    await request(env.db, 'readwrite', store => { for (let i = 0; i < 1200; i++) store.put(new Uint8Array(4), 'mp2/segment/' + String(i).padStart(64, '0')); });
    await age(env.db, 11 * minute);
    const { keep } = await read(env.db, recordKey);
    assert.ok(await Storage.sweepOldPages() >= 1200);
    assert.deepEqual((await pages(env.db)).sort(), keep.map(key => 'mp2/' + key).sort());
    const { current } = await read(env.db, recordKey);
    assert.ok(current.every(key => keep.includes(key)) && current.length < keep.length);
    assert.deepEqual(await request(env.db, 'readonly', store => store.getAllKeys(), 'photos'), photos);
    assert.deepEqual(await others(), otherKeys);
    assert.equal(await Storage.sweepOldPages(), 0, '没有可删的');

    // 一直记也不会越积越多
    for (let i = 0; i < 12; i++) {
      await feed(window, 'loop-' + i);
      await age(env.db, 11 * minute);
      await Storage.sweepOldPages();
      const extra = (await pages(env.db)).length - (await read(env.db, recordKey)).current.length;
      assert.ok(extra >= 0 && extra <= 5, '只多留上一轮淘汰的几页，实际多 ' + extra);
    }

    // 旧版本的页面保存过（不记账）：它用到的页可能早就算「淘汰」了，不能删
    await feed(window, 'last');
    await age(env.db, 11 * minute);
    const record = await read(env.db, recordKey);
    await write(env.db, recordKey, { ...record, commitId: 'someone-else' });
    const count = (await pages(env.db)).length;
    assert.equal(await Storage.sweepOldPages(), 0, '记账接不上当前提交时不删');
    assert.equal((await pages(env.db)).length, count);
    await feed(window, 'after-other');
    const restarted = await read(env.db, recordKey);
    assert.ok(Date.now() - restarted.markedAt < minute, '接不上时重新计时');
    assert.equal(restarted.commitId, JSON.parse(await read(env.db, markerKey)).commitId);

    // 系统时间往回调过：重新计时，不提前删
    await age(env.db, -60 * minute);
    assert.equal(await Storage.sweepOldPages(), 0);
    assert.ok(Math.abs(Date.now() - (await read(env.db, recordKey)).markedAt) < minute);

    // 清理以后重新打开，数据一条不少
    await age(env.db, 11 * minute);
    await Storage.sweepOldPages();
    const expected = plain([state.items.map(item => item.id), state.logs]);
    window.close();
    window = await boot(env);
    assert.equal(window.MeowPantry.Storage.canMutate(), true);
    assert.deepEqual(plain([window.MeowPantry.state.items.map(item => item.id), window.MeowPantry.state.logs]), expected);
    await feed(window, 'after-reopen');
  } finally {
    window.close();
    env.db.close();
  }

  await photoCleanup();

  // 读到一半，旧页被清掉：提交已经换了就重新读；提交没换才算损坏
  const { createProtocol2Reader } = await import('../js/protocol2-reader.mjs');
  const { buildBusinessRoot, immutableEntries } = await import('../js/business-root.mjs');
  await import('../js/authority-budget.js');
  const subtle = globalThis.crypto.subtle;
  const build = async note => {
    const root = await buildBusinessRoot({ items: [], settings: {}, logs: [{ id: 'a', note }], stockHistory: [] }, { subtle });
    return { entries: new Map(immutableEntries(root)), marker: JSON.stringify({ protocolVersion: 2, commitId: note, rootId: root.rootId, rootDigest: root.rootDigest }) };
  };
  const [older, newer] = [await build('older'), await build('newer')];
  for (const moved of [true, false]) {
    let current = older;
    const reader = createProtocol2Reader({
      readAuthority: async () => [2, current.marker],
      readBatch: async keys => {
        const missing = current === older;
        if (missing && moved) current = newer;
        return keys.map(key => missing ? undefined : newer.entries.get(key));
      }
    }, { subtle });
    const result = await reader.read();
    assert.equal(result.status, moved ? 'complete' : 'integrity-error');
    if (moved) assert.equal(result.state.logs[0].note, 'newer');
  }
  console.log('Superseded pages are swept after a grace period; live pages, photos and other versions are untouched');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
