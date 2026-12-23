const assert = require('node:assert/strict');
const { IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, readDb, keys, itemPhotos } = require('./photo-protection.cjs');

const a = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';
const b = 'data:image/jpeg;base64,QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJC';
const c = 'data:image/jpeg;base64,Q0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0ND';
const day = '2026-01-01';
const settings = { schemaVersion: 4, lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true };
const batch = (id, quantity, extra = {}) => ({
  id, quantity, category: 'can', unit: '罐', name: '快照测试', brand: '测试品牌',
  unit_net_weight_g: 100, expDate: '2099-01-01', images: [a, b], ...extra
});
const save = storage => new Promise(resolve => storage.saveToStorage(false, resolve));
const idle = () => new Promise(resolve => setImmediate(resolve));
const authorityItems = storage => {
  const authority = storage.getVerifiedAuthority();
  assert.equal(authority.status, 'protocol2-ready');
  return JSON.parse(JSON.stringify(authority.data.items));
};
const mirrorItems = items => items.map(item => {
  const row = { ...item };
  delete row.photoIds;
  delete row.images;
  delete row.imageData;
  delete row.image;
  return row;
});
const countBlobs = db => new Promise((resolve, reject) => {
  const request = db.transaction('photos').objectStore('photos').count();
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function edit(w, id, photos, confirm, quantity, fields = {}) {
  const { Storage: storage, UI: ui, state } = w.MeowPantry;
  const el = id => w.document.getElementById(id);
  ui.openEditModal(id);
  state.formImages = photos.slice();
  ui.syncModalPhotoUI();
  for (const [field, value] of Object.entries({ ...fields, ...(quantity !== undefined && { fieldQty: String(quantity) }) })) {
    el(field).value = value;
    el(field).dispatchEvent(new w.Event('input', { bubbles: true }));
  }
  const original = storage.saveToStorage;
  let complete;
  const saved = new Promise(resolve => { complete = resolve; });
  storage.saveToStorage = (silent, callback, options) => original(silent, (ok, ...args) => {
    if (callback) callback(ok, ...args);
    complete(ok);
  }, options);
  try {
    el('itemForm').requestSubmit();
    if (confirm !== undefined) {
      assert.match(el('confirmTitle').textContent, /历史归档照片/);
      el(confirm ? 'confirmOkBtn' : 'confirmCancelBtn').click();
      if (!confirm) {
        ui.closeItemModal();
        return;
      }
    }
    const result = await Promise.race([saved, new Promise(resolve => setTimeout(() => resolve('timeout'), 800))]);
    assert.equal(result, true, el('toastEl').textContent);
  } finally { storage.saveToStorage = original; }
}

async function snapshotLifecycle() {
  const env = await setup([batch('partial', 3, { openDaysLimit: 45 }), batch('single', 1),
    batch('empty', 2, { images: [] })], 6, settings);
  env.local.clear();
  let w = await boot(env, true);
  try {
    let mp = w.MeowPantry;
    const find = id => mp.state.items.find(item => item.id === id);
    const photos = id => itemPhotos(w, find(id));
    const refs = id => mp.getItemImages(find(id));
    const consume = (id, units) => mp.Domain.recordConsumedUnits(find(id), units, day);
    const initialBlobCount = await countBlobs(env.db);
    assert.equal(consume('partial', 1), 1);
    assert.equal(consume('single', 1), 1);
    assert.equal(consume('empty', 1), 1);
    assert.equal(await save(mp.Storage), true);
    assert.equal(await countBlobs(env.db), initialBlobCount);
    assert.deepEqual(await photos('empty_partial'), [a, b]);
    assert.deepEqual(await photos('empty_single'), [a, b]);
    assert.deepEqual(Array.from(find('partial').photoIds), Array.from(find('empty_partial').photoIds));
    assert.deepEqual(await photos('empty_empty'), []);

    const [first, second] = refs('partial');
    await edit(w, 'partial', [second, first]);
    await edit(w, 'partial', []);
    await edit(w, 'partial', [second, c]);
    await edit(w, 'empty', [a]);
    assert.deepEqual(await photos('empty_partial'), [a, b]);
    assert.deepEqual(await photos('empty_empty'), []);
    assert.equal(consume('partial', 1), 1);
    assert.equal(consume('partial', 1), 1);
    const receipt = mp.state.stockHistory[0];
    const log = mp.Domain.appendFeedingLog({ date: day, itemId: 'partial', category: 'can', amount: '1罐',
      deductedUnit: 1, deductedFrac: 1, consumeHistoryId: receipt.id });
    assert.equal(await save(mp.Storage), true);
    const committedItems = authorityItems(mp.Storage);
    const mirror = JSON.parse(env.local.get(keys.local));
    assert.deepEqual(mirror.items, mirrorItems(committedItems));
    assert.equal(committedItems.filter(item => ['partial', 'empty_partial'].includes(item.id)).length, 2);
    assert.deepEqual(await photos('partial'), [b, c]);
    assert.deepEqual(await photos('empty_partial'), [a, b]);
    const projection = mp.Domain.archiveViewItems(mp.state.items);
    assert.equal(projection.some(item => item.id === 'partial'), false);
    assert.equal(projection.find(item => item.id === 'empty_partial').consumedCount, 3);
    assert.equal(mp.Stats.computeOverviewMetrics(mp.state.items, []).groupTotals.food.eatenBatches, 3);
    mp.state.statusFilter = 'empty';
    mp.UI.renderAll();
    assert.equal(w.document.querySelector('#countEmptyPieces').textContent.trim(), '共 5件');

    await edit(w, 'empty_partial', [first], false);
    assert.deepEqual(authorityItems(mp.Storage), committedItems);
    await edit(w, 'empty_partial', [first], true);
    assert.deepEqual(await photos('empty_partial'), [a]);
    assert.deepEqual(await photos('partial'), [b, c]);
    assert.equal(mp.Domain.archiveViewItems(mp.state.items).some(item => item.id === 'partial'), false);
    const payload = JSON.stringify(await mp.Storage.buildBackupObject());
    const baseline = await readDb(env.db);
    const conflicting = JSON.parse(payload);
    conflicting.items.find(item => item.id === 'empty_partial').images = [c];
    const merge = await new Promise(resolve => mp.Storage.applyBackupData(
      mp.Storage.validateAndParseBackup(JSON.stringify(conflicting)), true, (ok, error) => resolve({ ok, error })));
    assert.equal(merge.ok, false);
    assert.match(merge.error, /empty_partial/);
    assert.deepEqual(await readDb(env.db), baseline);

    const dest = await setup([], 6, settings);
    dest.local.clear();
    const imported = await boot(dest, true);
    try {
      const storage = imported.MeowPantry.Storage;
      assert.equal(await new Promise(resolve => storage.applyBackupData(storage.validateAndParseBackup(payload), false, resolve)), true);
      const restored = await storage.buildBackupObject();
      const expected = JSON.parse(payload).items.map(item => imported.MeowPantry.Domain.sanitizeItem(item));
      assert.deepEqual(JSON.parse(JSON.stringify(restored.items)), JSON.parse(JSON.stringify(expected)));
    } finally { imported.close(); dest.db.close(); }

    mp.state.stockHistory = mp.state.stockHistory.filter(entry => entry.id !== receipt.id);
    assert.equal(await save(mp.Storage), true);
    w.close();
    w = await boot(env, true);
    mp = w.MeowPantry;
    assert.equal(mp.Domain.revertConsumedFromLog(mp.state.logs.find(entry => entry.id === log.id)), true);
    mp.state.logs = mp.state.logs.filter(entry => entry.id !== log.id);
    assert.equal(await save(mp.Storage), true);
    assert.equal(find('partial').quantity, 1);
    assert.deepEqual(await photos('partial'), [b, c]);
    assert.deepEqual(await photos('empty_partial'), [a]);
    await idle();
    mp.UI.openRestockModal(find('empty_partial'));
    assert.deepEqual(Array.from(mp.state.formImages), Array.from(refs('empty_partial')));
    assert.equal(w.document.getElementById('fieldId').value, '');
  } finally { w.close(); env.db.close(); }
}

async function firstArchiveUndo() {
  const env = await setup([batch('proved', 1), batch('unknown', 1), batch('reopened', 1)], 6, settings);
  env.local.clear();
  let w = await boot(env, true);
  try {
    for (const id of ['proved', 'unknown', 'reopened']) {
      const { Domain: domain, Storage: storage, state } = w.MeowPantry;
      const item = state.items.find(row => row.id === id);
      assert.equal(domain.recordConsumedUnits(item, 1, day), 1);
      const receipt = state.stockHistory[0];
      if (id === 'unknown') state.stockHistory.shift();
      assert.equal(await save(storage), true);
      if (id === 'reopened') {
        w.close();
        w = await boot(env, true);
      }
      const current = w.MeowPantry;
      assert.equal(current.Domain.revertConsumedFromLog({ itemId: id, deductedUnit: 1, consumeHistoryId: receipt.id }), true);
      assert.equal(await save(current.Storage), true);
      const archive = current.state.items.find(row => row.id === 'empty_' + id);
      assert.equal(Boolean(archive), id !== 'proved');
      if (archive) {
        assert.deepEqual(await itemPhotos(w, archive), [a, b]);
        assert.equal(archive.consumedCount, 0);
        assert.equal(current.Domain.archiveViewItems(current.state.items).some(row => row.id === archive.id), false);
      }
      if (id === 'reopened') {
        archive.brand = '独立历史品牌';
        assert.equal(await save(current.Storage), true);
        w.close();
        w = await boot(env, true);
        const reloaded = w.MeowPantry;
        const historical = reloaded.state.items.find(row => row.id === archive.id);
        assert.deepEqual(await itemPhotos(w, historical), [a, b]);
        const displayed = reloaded.Domain.archiveViewItems(reloaded.state.items);
        assert.equal(displayed.some(row => row.id === historical.id), true);
        assert.equal(reloaded.Domain.groupEmptyItemsByProduct([historical])[0].totalConsumed, 0);
        assert.equal(reloaded.Stats.computeOverviewMetrics(reloaded.state.items, []).groupTotals.food.eatenBatches, 0);
        reloaded.state.statusFilter = 'empty';
        reloaded.UI.renderAll();
        assert.ok(Array.from(w.document.querySelectorAll('#brandFilterSelect option')).some(option => option.value === historical.brand));
      }
    }
  } finally { w.close(); env.db.close(); }
}

async function manualMixedAndDiscard() {
  const env = await setup([
    batch('manual', 2),
    batch('legacy-history', 2),
    batch('mixed', 2, { purchasePackaging: { count: 1, size: 2, outerUnit: '盒' }, flavors: [
      { id: 'chicken', name: '鸡肉', perPack: 1, quantity: 1 },
      { id: 'fish', name: '鱼肉', perPack: 1, quantity: 1 }
    ] }),
    batch('expired', 1, { expDate: '2024-01-01', brand: '定价归档', name: '过期盒', price: 27 }),
    batch('aborted', 1)
  ], 6, settings);
  env.local.clear();
  const w = await boot(env, true);
  try {
    const { Storage: storage, Domain: domain, state } = w.MeowPantry;
    const find = id => state.items.find(item => item.id === id);
    domain.appendStockHistory({ action: 'consume', itemId: 'legacy-history', beforeQty: 3, afterQty: 2, date: '2024-01-01' });
    assert.equal(domain.recordConsumedUnits(find('legacy-history'), 1, day), 1);
    assert.deepEqual(await itemPhotos(w, find('empty_legacy-history')), []);
    assert.equal(domain.recordConsumedUnits(find('manual'), 1, day), 1);
    assert.equal(await save(storage), true);
    await edit(w, 'manual', w.MeowPantry.getItemImages(find('manual')), undefined, 0, { fieldOpenedDate: day });
    assert.equal(find('manual').quantity, 0);
    assert.deepEqual(await itemPhotos(w, find('empty_manual')), [a, b]);
    assert.equal(find('empty_manual').consumedCount, 2);

    const mixed = find('mixed');
    assert.equal(domain.feedFlavor(mixed, mixed.flavors[0], 1, false, day).units, 1);
    assert.equal(domain.feedFlavor(mixed, mixed.flavors[1], 1, false, day).units, 1);
    assert.deepEqual(await itemPhotos(w, find('empty_mixed')), [a, b]);
    const discarded = domain.discardExpiredStock(find('expired'), '', false, 1, day);
    assert.equal(discarded.quantity, 1);
    assert.deepEqual(await itemPhotos(w, find('empty_expired')), [a, b]);
    assert.equal(await save(storage), true);
    const expiredProduct = w.MeowPantry.Stats.aggregateUniqueProducts(state.items).find(row => row.name === '过期盒');
    assert.deepEqual([expiredProduct.batchCount, expiredProduct.eatenQty, expiredProduct.discardedCount], [1, 1, 1]);
    w.MeowPantry.UI.renderAll();
    w.MeowPantry.UI.switchTab('stats');
    assert.equal(w.document.querySelector('[data-brand-toggle="定价归档"] .brand-list-spend').textContent, '27.00元');
    const before = await readDb(env.db);
    const mirror = env.local.get(keys.local);
    const authorityBeforeFailure = storage.getVerifiedAuthority();
    const authorityDataBeforeFailure = JSON.parse(JSON.stringify(authorityBeforeFailure.data));
    const add = IDBObjectStore.prototype.add;
    try {
      IDBObjectStore.prototype.add = function (value, key) {
        if (typeof key === 'string' && key.startsWith('mp2/')) throw new Error('injected first-final transaction failure');
        return add.call(this, value, key);
      };
      assert.equal(domain.recordConsumedUnits(find('aborted'), 1, day), 1);
      assert.equal(await save(storage), false);
    } finally { IDBObjectStore.prototype.add = add; }
    assert.deepEqual(await readDb(env.db), before);
    assert.equal(env.local.get(keys.local), mirror);
    const authorityAfterFailure = storage.getVerifiedAuthority();
    assert.deepEqual([authorityAfterFailure.commitId, authorityAfterFailure.rootId, authorityAfterFailure.rootDigest],
      [authorityBeforeFailure.commitId, authorityBeforeFailure.rootId, authorityBeforeFailure.rootDigest]);
    assert.deepEqual(JSON.parse(JSON.stringify(authorityAfterFailure.data)), authorityDataBeforeFailure);
    assert.equal(storage.isSessionProtected(), true);
  } finally { w.close(); env.db.close(); }
}

async function deleteSelectedArchive() {
  const env = await setup([batch('delete-target', 1)], 6, settings);
  env.local.clear();
  const w = await boot(env, true);
  try {
    const { Domain: domain, Storage: storage, UI: ui, state } = w.MeowPantry;
    const batch = state.items[0];
    assert.equal(domain.recordConsumedUnits(batch, 1, day), 1);
    assert.equal(await save(storage), true);
    const archived = state.items.find(row => row.id === 'empty_delete-target');
    ui.openEditModal(archived.id);
    const quantity = w.document.getElementById('fieldQty');
    assert.equal(quantity.readOnly, true);
    const beforeEdit = await readDb(env.db);
    quantity.value = '2';
    w.document.getElementById('itemForm').requestSubmit();
    assert.match(w.document.getElementById('toastEl').textContent, /复购新建批次/);
    assert.equal(archived.quantity, 0);
    assert.deepEqual(await readDb(env.db), beforeEdit);
    ui.closeItemModal();
    assert.equal(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)), true);
    state.statusFilter = 'empty';
    ui.renderAll();
    const action = w.document.querySelector('[data-action="delete"][data-id="empty_delete-target"]');
    assert.ok(action);
    action.click();
    assert.match(w.document.getElementById('confirmMessage').textContent, /原批次仍保留/);
    const originalSave = storage.saveToStorage;
    const done = new Promise(resolve => {
      storage.saveToStorage = (silent, callback, options) => originalSave(silent, (ok, ...args) => {
        if (callback) callback(ok, ...args);
        resolve(ok);
      }, options);
    });
    try {
      w.document.getElementById('confirmOkBtn').click();
      assert.equal(await done, true);
    } finally { storage.saveToStorage = originalSave; }
    const rows = authorityItems(storage);
    assert.deepEqual(rows.map(row => row.id), ['delete-target']);
    assert.deepEqual(JSON.parse(env.local.get(keys.local)).items, mirrorItems(rows));
    assert.deepEqual(await itemPhotos(w, state.items[0]), [a, b]);
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    const restoredRows = authorityItems(storage);
    assert.deepEqual(restoredRows.map(row => row.id), ['delete-target', 'empty_delete-target']);
    for (const row of state.items) assert.deepEqual(await itemPhotos(w, row), [a, b]);
  } finally { w.close(); env.db.close(); }
}

async function independentUndo() {
  const env = await setup([batch('single-undo', 1, { audit: { keep: ['原字段'] } }),
    batch('multi-undo', 2), batch('unknown-undo', 1), batch('conflict-undo', 1),
    batch('medical-undo', 1, { category: 'med', unit: '片', name: '撤销测试药品' })], 6, settings);
  env.local.clear();
  let w = await boot(env, true);
  let mp = w.MeowPantry;
  const find = id => mp.state.items.find(row => row.id === id);
  function redeem(id) {
    const item = find(id);
    assert.equal(mp.Domain.recordConsumedUnits(item, 1, day, '', null, item.category === 'med' ? 'single' : ''), 1);
    return mp.Domain.appendFeedingLog({ date: day, itemId: id, category: item.category, amount: '1' + item.unit,
      deductedUnit: 1, deductedFrac: 1, consumeHistoryId: mp.state.stockHistory[0].id });
  }
  const makeIndependent = id => edit(w, 'empty_' + id, mp.getItemImages(find('empty_' + id)),
    undefined, undefined, { fieldBrand: '独立品牌 ' + id, fieldNotes: '独立备注' });
  const plain = value => JSON.parse(JSON.stringify(value));
  try {
    const single = redeem('single-undo');
    const firstMulti = redeem('multi-undo');
    const lastMulti = redeem('multi-undo');
    const unknown = redeem('unknown-undo');
    const conflict = redeem('conflict-undo');
    const medical = redeem('medical-undo');
    assert.equal(await save(mp.Storage), true);
    for (const id of ['single-undo', 'multi-undo', 'unknown-undo', 'conflict-undo', 'medical-undo']) await makeIndependent(id);
    const distinctPhoto = mp.getItemImages(find('single-undo'))[1];
    await edit(w, 'empty_single-undo', [distinctPhoto], true);
    assert.equal(mp.Domain.canFoldStockArchive(find('empty_single-undo'), find('single-undo')), false);

    const original = plain(find('empty_single-undo'));
    assert.equal(mp.Domain.revertConsumedFromLog(single), true);
    assert.deepEqual(plain(find('empty_single-undo')), { ...original, consumedCount: 0, lastQuantity: 0 });
    assert.equal(mp.Domain.revertConsumedFromLog(single), false);
    assert.deepEqual(await itemPhotos(w, find('empty_single-undo')), [b]);
    assert.deepEqual(await itemPhotos(w, find('single-undo')), [a, b]);

    const initialMulti = plain(find('empty_multi-undo'));
    assert.equal(mp.Domain.revertConsumedFromLog(lastMulti), true);
    assert.deepEqual(plain(find('empty_multi-undo')), { ...initialMulti, consumedCount: 1, lastQuantity: 1 });
    assert.equal(mp.Domain.revertConsumedFromLog(firstMulti), true);
    assert.deepEqual(plain(find('empty_multi-undo')), { ...initialMulti, consumedCount: 0, lastQuantity: 0 });
    const historicalMedication = plain(find('empty_medical-undo'));
    assert.equal(mp.Domain.revertConsumedFromLog(medical), true);
    assert.deepEqual(plain(find('empty_medical-undo')), { ...historicalMedication, consumedCount: 0, lastQuantity: 0 });
    assert.deepEqual(plain(find('medical-undo').medicationUsageEvents), []);

    const unrelated = { ...find('empty_conflict-undo'), id: 'other-conflict-archive' };
    mp.state.items.push(unrelated);
    const ambiguous = plain([mp.state.items, mp.state.stockHistory, mp.state.logs]);
    assert.equal(mp.Domain.revertConsumedFromLog(conflict), false);
    assert.deepEqual(plain([mp.state.items, mp.state.stockHistory, mp.state.logs]), ambiguous);
    mp.state.items.pop();
    const competing = { ...conflict, id: 'competing-log' };
    mp.state.logs.push(competing);
    const contested = plain([mp.state.items, mp.state.stockHistory, mp.state.logs]);
    assert.equal(mp.Domain.revertConsumedFromLog(conflict), false);
    assert.deepEqual(plain([mp.state.items, mp.state.stockHistory, mp.state.logs]), contested);
    mp.state.logs.pop();
    mp.state.logs = mp.state.logs.filter(row => ![single.id, firstMulti.id, lastMulti.id, medical.id].includes(row.id));
    assert.equal(await save(mp.Storage), true);
    const persisted = await readDb(env.db);
    const persistedAuthority = authorityItems(mp.Storage);
    assert.deepEqual(JSON.parse(env.local.get(keys.local)).items, mirrorItems(persistedAuthority));
    const authorityBeforeFailure = mp.Storage.getVerifiedAuthority();
    const authorityDataBeforeFailure = JSON.parse(JSON.stringify(authorityBeforeFailure.data));
    const mirrorBeforeFailure = env.local.get(keys.local);
    const add = IDBObjectStore.prototype.add;
    try {
      IDBObjectStore.prototype.add = function (value, key) {
        if (typeof key === 'string' && key.startsWith('mp2/')) throw new Error('injected undo write failure');
        return add.call(this, value, key);
      };
      assert.equal(mp.Domain.revertConsumedFromLog(conflict), true);
      mp.state.logs = mp.state.logs.filter(row => row.id !== conflict.id);
      assert.equal(await save(mp.Storage), false);
      assert.equal(mp.Storage.isSessionProtected(), true);
      assert.equal(find('conflict-undo').quantity, 1);
      assert.equal(find('empty_conflict-undo').consumedCount, 0);
    } finally { IDBObjectStore.prototype.add = add; }
    assert.deepEqual(await readDb(env.db), persisted);
    assert.equal(env.local.get(keys.local), mirrorBeforeFailure);
    const authorityAfterFailure = mp.Storage.getVerifiedAuthority();
    assert.deepEqual([authorityAfterFailure.commitId, authorityAfterFailure.rootId, authorityAfterFailure.rootDigest],
      [authorityBeforeFailure.commitId, authorityBeforeFailure.rootId, authorityBeforeFailure.rootDigest]);
    assert.deepEqual(JSON.parse(JSON.stringify(authorityAfterFailure.data)), authorityDataBeforeFailure);
    for (let i = 0; i < 2; i++) {
      w.close();
      w = await boot(env, true);
      mp = w.MeowPantry;
      assert.equal(find('single-undo').quantity, 1);
      assert.equal(find('single-undo').eatenCount, 0);
      assert.equal(find('empty_single-undo').consumedCount, 0);
      assert.equal(mp.Stats.computeOverviewMetrics([find('single-undo'), find('empty_single-undo')], [])
        .groupTotals.food.eatenBatches, 0);
      assert.deepEqual(await itemPhotos(w, find('empty_single-undo')), [b]);
      mp.state.statusFilter = 'empty';
      mp.state.catFilter = 'med';
      mp.state.pantryDisplayMode = 'card';
      mp.UI.renderAll();
      const medicalCard = w.document.querySelector('[data-action="preview-img"][data-id="empty_medical-undo"]')
        .closest('article').textContent;
      assert.match(medicalCard, /已撤销核销/);
      assert.doesNotMatch(medicalCard, / 使用|用时|核销数量未记录/);
    }
    const beforeBlocked = plain([mp.state.items, mp.state.stockHistory, mp.state.logs]);
    assert.equal(mp.Domain.revertConsumedFromLog(mp.state.logs.find(row => row.id === unknown.id)), false);
    assert.deepEqual(plain([mp.state.items, mp.state.stockHistory, mp.state.logs]), beforeBlocked);
    assert.deepEqual(await readDb(env.db), persisted);
    const exported = JSON.stringify(await mp.Storage.buildBackupObject());
    const dest = await setup([], 6, settings);
    dest.local.clear();
    const imported = await boot(dest, true);
    try {
      const storage = imported.MeowPantry.Storage;
      assert.equal(await new Promise(resolve => storage.applyBackupData(storage.validateAndParseBackup(exported), false, resolve)), true);
      const expected = JSON.parse(exported).items.map(item => imported.MeowPantry.Domain.sanitizeItem(item));
      assert.deepEqual(plain((await storage.buildBackupObject()).items), plain(expected));
    } finally { imported.close(); dest.db.close(); }
  } finally { w.close(); env.db.close(); }
}

async function legacyArchiveTotals() {
  const env = await setup([batch('source', 2), batch('older', 0, { consumedCount: 4, lastQuantity: 4 }),
    batch('other', 0, { lastQuantity: 3 }), batch('old-link', 0, { consumedCount: 2, sourceBatchId: 'source' }),
    batch('old-link-copy', 0, { consumedCount: 2, sourceBatchId: 'source' })], 6, settings);
  env.local.clear();
  const w = await boot(env, true);
  try {
    const { UI: ui, Stats: stats, state } = w.MeowPantry;
    const disk = await readDb(env.db);
    for (const filter of ['in_stock', 'empty']) {
      state.statusFilter = filter;
      ui.renderAll();
      assert.equal(w.document.getElementById('countEmptyPieces').textContent.trim(), '共 9件');
    }
    assert.match(w.document.getElementById('filterResultCountText').textContent, /当前筛选：1 款，共 9 件已核销/);
    assert.equal(stats.computeOverviewMetrics(state.items, []).catStats.can.eatenByUnit['罐'], 9);
    state.items.find(row => row.id === 'old-link-copy').consumedCount = 5;
    ui.renderAll();
    assert.equal(w.document.getElementById('countEmptyPieces').textContent.trim(), '件数未明');
    assert.equal(stats.computeOverviewMetrics(state.items, []).catStats.can.eatenByUnit['罐'], 7);
    assert.deepEqual(await readDb(env.db), disk);
  } finally { w.close(); env.db.close(); }
}

snapshotLifecycle().then(firstArchiveUndo).then(manualMixedAndDiscard).then(deleteSelectedArchive)
  .then(independentUndo).then(legacyArchiveTotals)
  .then(() => console.log('Archive photo snapshots, independent projection and portable restoration pass'))
  .catch(error => { console.error(error); process.exitCode = 1; });
