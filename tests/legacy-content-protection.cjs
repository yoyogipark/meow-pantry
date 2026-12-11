const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { setup, boot, readDb, keys, newerItem, observeWrites, itemPhotos } = require('./photo-protection.cjs');

const a = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';
const b = 'data:image/jpeg;base64,QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJC';
const raw = JSON.stringify;
const row = (id, extra) => ({ id, category: 'can', name: '罐头', quantity: 2, ...extra });
const settings = { schemaVersion: 4, lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true };
const save = s => new Promise(resolve => s.saveToStorage(true, resolve));
const apply = (s, parsed, merge = false) => new Promise(resolve => s.applyBackupData(parsed, merge, (ok, error) => resolve({ ok, error })));
const backup = (items, logs = [], stockHistory = []) => ({ version: 4, schemaVersion: 4, settings, items, logs, stockHistory });

async function waitForAuthority(storage, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (storage.getVerifiedAuthority()?.status === 'protocol2-ready') return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error(`Timed out waiting for protocol 2 authority: ${label}`);
}

function legacyComparator() {
  const context = vm.createContext({});
  for (const file of ['constants', 'utils', 'domain', 'storage']) {
    let source = fs.readFileSync('js/' + file + '.js', 'utf8');
    if (file === 'storage') source = source.replace('  function checkStoredPhotoKeys',
      '  global.compareForTest = clearContentConflict;\n  function checkStoredPhotoKeys');
    vm.runInContext(source, context);
  }
  const left = backup([row('x', { quantity: -1 })]);
  const right = backup([row('x', { quantity: 0 })]);
  assert.equal(context.compareForTest(left, right, false), 'conflict');
  left.items = right.items;
  left.stockHistory = [{ id: 'history', audit: 'A' }];
  right.stockHistory = [{ id: 'history', audit: 'B' }];
  assert.equal(context.compareForTest(left, right, false), 'conflict');
}

async function oldSplitFork() {
  const env = await setup(undefined, 6, settings);
  env.local.clear(); // Avoid the earlier combined-mirror same-revision guard.
  env.local.set(keys.items, raw([{ ...newerItem, quantity: 7 }]));
  env.local.set(keys.settings, raw({ ...settings, lastSavedAt: 3000 }));
  env.local.set(keys.logs, '[]');
  env.local.set(keys.history, '[]');
  const before = await readDb(env.db);
  const beforeLocal = [...env.local];
  const observation = observeWrites(env);
  try {
    for (let restart = 0; restart < 2; restart++) {
      const w = await boot(env, true);
      const s = w.MeowPantry.Storage;
      assert.match(w.document.getElementById('storageWriteWarning').textContent, /缺少提交标识且本地主数据内容不一致/);
      assert.equal(await save(s), false);
      assert.deepEqual(await readDb(env.db), before);
      assert.deepEqual([...env.local], beforeLocal);
      assert.deepEqual(JSON.parse(before[0])[0].images, [a]);
      w.close();
    }
    observation.check();
  } finally { observation.close(); env.db.close(); }
}

async function aliases() {
  for (const [images, alias, conflict, expected] of [
    [[a], b, true, [a]], [[a], a.replace('base64,', 'base64,\n'), false, [a]], [[], b, false, []]
  ]) {
    const env = await setup([row('i', { images, imageData: alias })], 6, settings);
    env.local.clear();
    const before = await readDb(env.db);
    for (let restart = 0; restart < 2; restart++) {
      const w = await boot(env, true);
      const { Storage: s, state } = w.MeowPantry;
      assert.equal(s.isPhotoReadOnly(), conflict);
      assert.deepEqual(await itemPhotos(w, state.items[0]), expected);
      assert.equal(await save(s), !conflict);
      if (conflict) assert.deepEqual(await readDb(env.db), before);
      else {
        const authority = s.getVerifiedAuthority();
        assert.equal(authority.status, 'protocol2-ready');
        assert.equal(authority.data.items[0].photoIds.length, expected.length);
      }
      w.close();
    }
    env.db.close();
  }
}

async function historicalArchiveConflict() {
  const red = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH1kAAAAASUVORK5CYII=';
  const blue = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const items = [
    row('active', { images: [red, blue], imageData: blue }),
    row('empty_active', { sourceBatchId: 'active', quantity: 0, imageData: blue, image: red }),
    row('cleared', { images: [], image: red })
  ];
  const env = await setup(items, 6, settings);
  env.local.clear();
  env.local.set(keys.local, raw(backup(items)));
  const before = await readDb(env.db);
  const local = [...env.local];
  const observation = observeWrites(env);
  try {
    for (let restart = 0; restart < 2; restart++) {
      const w = await boot(env, true);
      try {
        const { Storage: s, state } = w.MeowPantry;
        assert.match(w.document.getElementById('storageWriteWarning').textContent, /旧照片字段包含不同内容/);
        assert.deepEqual(await itemPhotos(w, state.items.find(item => item.id === 'empty_active')), [blue]);
        assert.equal(await save(s), false);
        assert.deepEqual(await readDb(env.db), before);
        assert.deepEqual([...env.local], local);
      } finally { w.close(); }
    }
    observation.check();
  } finally { observation.close(); env.db.close(); }
}

async function importsBody(env, w) {
  const { Storage: s, state, Domain: domain } = w.MeowPantry;
  const before = await readDb(env.db);
  const texts = [
    raw([{ category: 'can', name: '甲', quantity: 2 }, { category: 'dry', name: '乙', quantity: 1 }]),
    raw([{ name: '甲', sourceBatchId: 'old' }]),
    raw([{ name: '同一条' }, { name: '同一条' }]),
    raw([{ id: 12, name: '错误旧 ID' }]),
    raw([{ name: '隐藏关联', extension: { itemId: 'old' } }]),
    raw([{ name: '等价', quantity: 2 }, { name: '等价', quantity: '2' }]),
    raw(backup([row('x'), row('x', { quantity: 3 })])),
    raw(backup([row('x', { images: [a], image: b })])),
    raw(backup([row('x', { category: 'other-future' })]))
  ];
  const previews = texts.map(text => s.validateAndParseBackup(text));
  assert.equal(previews[0].missingIdCount, 2);
  assert.equal(previews[0].items.every(item => !Object.hasOwn(item, 'id')), true);
  assert.equal((await apply(s, previews[0], true)).ok, false);
  for (const preview of previews.slice(1)) {
    assert.equal(preview.canRestore, false);
    assert.equal((await apply(s, preview)).ok, false);
  }
  assert.deepEqual(await readDb(env.db), before);
  assert.equal((await apply(s, previews[0])).ok, true);
  const authority = s.getVerifiedAuthority();
  assert.equal(authority.status, 'protocol2-ready');
  const written = authority.data.items;
  assert.equal(new Set(written.map(item => item.id)).size, 2);
  assert.deepEqual(written.map(item => item.name), ['甲', '乙']);

  const data = backup([row('stable', { extension: { keep: true } })], [
    { id: 'orphan', itemId: 'deleted-product', date: '2024-01-01', note: 'original' }
  ]);
  assert.equal((await apply(s, s.validateAndParseBackup(raw(data)))).ok, true);
  const baseline = await readDb(env.db);
  const baselineAuthority = structuredClone(s.getVerifiedAuthority().data);
  data.logs[0].note = 'incoming mismatch';
  const conflict = await apply(s, s.validateAndParseBackup(raw(data)), true);
  assert.equal(conflict.ok, false);
  assert.match(conflict.error, /orphan/);
  assert.deepEqual(await readDb(env.db), baseline);
  assert.deepEqual(s.getVerifiedAuthority().data, baselineAuthority);
  assert.equal(state.logs[0].itemId, 'deleted-product');
  assert.equal(state.items[0].extension.keep, true);

  for (const count of [501, 800, 1051]) {
    const overflow = Array.from({ length: count }, (_, i) => ({
      id: 'h' + i, itemId: 'stable', action: 'adjust', date: '2024-01-01',
      timestamp: '2024-01-01 10:00', audit: 'tail-' + i, isSample: i === count - 1
    }));
    const incoming = s.validateAndParseBackup(raw(backup([row('stable')], [], overflow)));
    const beforeOverflow = await readDb(env.db);
    const mergeAttempt = await apply(s, incoming, true);
    assert.equal(mergeAttempt.ok, false, `merge unexpectedly accepted history count ${count}`);
    assert.deepEqual(await readDb(env.db), beforeOverflow);
    const restored = await apply(s, incoming);
    assert.equal(restored.ok, true,
      `history count ${count}; merge rejected: ${mergeAttempt.error}; restore: ${restored.error}`);
    assert.deepEqual(Array.from(state.stockHistory, entry => entry.id), overflow.map(entry => entry.id));
    const currentItem = state.items[0];
    assert.equal(domain.recordConsumedUnits(currentItem, 1, '2024-01-01'), 1);
    assert.equal(currentItem.quantity, 1);
    assert.equal(state.stockHistory.length, count + 1);
    assert.ok(overflow.every(entry => state.stockHistory.some(saved => saved.id === entry.id)));
    state.settings.profileName = '无关设置';
    assert.equal(await save(s), true);
    const identical = s.validateAndParseBackup(raw(await s.buildBackupObject()));
    assert.equal((await apply(s, identical, true)).ok, true);
    const expectedHistory = JSON.parse(JSON.stringify(state.stockHistory));
    for (let i = 0; i < 2; i++) {
      const reopened = await boot(env, true);
      try {
        await waitForAuthority(reopened.MeowPantry.Storage, `reopened history count ${count}`);
        const authority = reopened.MeowPantry.Storage.getVerifiedAuthority();
        assert.deepEqual(reopened.MeowPantry.state.stockHistory, expectedHistory);
        assert.deepEqual(authority.data.stockHistory, expectedHistory);
      } finally {
        reopened.close();
      }
    }
    await new Promise(resolve => s.loadFromStorage(resolve, { retry: true }));
    await waitForAuthority(s, `current page history count ${count}`);
    assert.deepEqual(s.getVerifiedAuthority().data.stockHistory, expectedHistory);
  }
}

async function imports() {
  const env = await setup([row('old')], 6, settings);
  env.local.clear();
  const w = await boot(env, true);
  try {
    await importsBody(env, w);
  } finally {
    w.close();
    env.db.close();
  }
}

async function preserveEditedExtensions() {
  const packaging = { count: 1, size: 3, outerUnit: '盒' };
  const active = row('active', { brand: '新批次', quantity: 3, unit: '罐', unit_net_weight_g: 100,
    expDate: '2099-01-01', purchasePackaging: { ...packaging, extra: 'keep active' } });
  const archive = row('empty_active', { brand: '原归档', quantity: 0, unit: '罐', sourceBatchId: 'active',
    purchasePackaging: { ...packaging, extra: 'keep archive' } });
  const env = await setup([active, archive], 6, { ...settings, futureSetting: { keep: true } });
  env.local.clear();
  const w = await boot(env, true);
  try {
    const { Storage: s, UI: ui } = w.MeowPantry;
    const saveOriginal = s.saveToStorage;
    let complete;
    const saved = new Promise(resolve => { complete = resolve; });
    s.saveToStorage = (silent, callback, options) => saveOriginal(silent, (ok, ...args) => {
      if (callback) callback(ok, ...args);
      complete(ok);
    }, options);
    ui.openEditModal('active');
    w.document.getElementById('fieldNotes').value = '只改备注';
    w.document.getElementById('itemForm').requestSubmit();
    assert.equal(await saved, true);
    const authority = s.getVerifiedAuthority();
    assert.equal(authority.status, 'protocol2-ready');
    const {items, settings: savedSettings} = authority.data;
    assert.equal(items[0].notes, '只改备注');
    assert.equal(items[0].purchasePackaging.extra, 'keep active');
    assert.equal(items[1].brand, '原归档');
    assert.equal(items[1].purchasePackaging.extra, 'keep archive');
    assert.deepEqual(savedSettings.futureSetting, { keep: true });
  } finally { w.close(); env.db.close(); }
}

(async () => {
  legacyComparator();
  await oldSplitFork();
  await aliases();
  await historicalArchiveConflict();
  await imports();
  await preserveEditedExtensions();
  console.log('Legacy fork, photo alias, ID, merge conflict and unbounded history pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
