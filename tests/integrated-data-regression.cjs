const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { setup, boot, readDb, itemPhotos, keys } = require('./photo-protection.cjs');

const day = '2026-12-02';
const settings = { schemaVersion: 4, lastSavedAt: 2000, lsSlimMode: false };
const photoA = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';
const photoB = 'data:image/jpeg;base64,QkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJC';
const photoC = 'data:image/jpeg;base64,Q0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0NDQ0ND';
const plain = value => JSON.parse(JSON.stringify(value));

function historyRows(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: 'integrated-' + count + '-' + String(count - index - 1).padStart(6, '0'),
    timestamp: '2026-12-02 12:00:00',
    date: day,
    action: 'adjust',
    itemId: 'legacy-' + index,
    category: 'dry',
    brand: '',
    name: '合成历史-' + index,
    unit: '袋',
    deltaText: '数量不变',
    beforeQty: 1,
    afterQty: 1,
    note: 'isolated integrated regression',
    isSample: false
  }));
}

function save(storage) {
  return new Promise(resolve => storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome })));
}

function apply(storage, backup) {
  const parsed = storage.validateAndParseBackup(JSON.stringify(backup));
  assert.equal(parsed.ok, true, parsed.error);
  return new Promise(resolve => storage.applyBackupData(parsed, false,
    (ok, error) => resolve({ ok, error })));
}

function dataProjection(backup) {
  return plain({
    items: backup.items,
    logs: backup.logs,
    stockHistory: backup.stockHistory
  });
}

function addCurrentSchemaDefaults(original, normalized) {
  if (Array.isArray(original) && Array.isArray(normalized)) {
    return original.map((value, index) => addCurrentSchemaDefaults(value, normalized[index]));
  }
  if (!original || typeof original !== 'object' || Array.isArray(original) ||
      !normalized || typeof normalized !== 'object' || Array.isArray(normalized)) return plain(original);
  const expected = plain(original);
  for (const [key, value] of Object.entries(normalized)) {
    if (!Object.prototype.hasOwnProperty.call(original, key)) expected[key] = plain(value);
    else expected[key] = addCurrentSchemaDefaults(original[key], value);
  }
  return expected;
}

function addCurrentItemDefaults(item, domain, index) {
  return addCurrentSchemaDefaults(item, domain.sanitizeItem(plain(item), index));
}

async function readProtocol2State(window, db) {
  const authority = await import('../js/protocol2-authority.mjs');
  const priorBudget = globalThis.MeowAuthorityBudget;
  globalThis.MeowAuthorityBudget = window.MeowAuthorityBudget;
  let result;
  try {
    result = await authority.createAuthorityReader(db, {
      store: window.MeowPantry.IDB_CONFIG.STORE,
      markerKey: window.MeowPantry.STORAGE_KEYS.IDB_COMMIT,
      subtle: window.crypto.subtle
    }).read();
  } finally {
    if (priorBudget === undefined) delete globalThis.MeowAuthorityBudget;
    else globalThis.MeowAuthorityBudget = priorBudget;
  }
  assert.equal(result.status, 'complete', 'durable protocol 2 authority is readable: ' + result.message);
  return result;
}

async function waitForCommittedStorage(window, label) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const save = window.MeowPantry.Storage.getSaveState();
    if (!save.retrying && !save.protected && save.memoryRevision === save.fullRevision) return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.fail('Timed out waiting for committed storage (' + label + '): ' +
    JSON.stringify(window.MeowPantry.Storage.getSaveState()));
}

async function assertPersisted(window, env, expected) {
  const mp = window.MeowPantry;
  const authority = await readProtocol2State(window, env.db);
  const idbItems = authority.state.items;
  const idbLogs = authority.state.logs;
  const idbHistory = authority.state.stockHistory;
  const mirror = JSON.parse(env.local.get(keys.local));
  const referenceItems = plain(idbItems).map(item => {
    const row = Object.assign({}, item);
    delete row.photoIds;
    delete row.images;
    delete row.imageData;
    delete row.image;
    return row;
  });
  if (mirror.commitId === authority.authority.marker.commitId) {
    assert.deepEqual(mirror.items, referenceItems, 'current local reference items match protocol 2 projection');
    assert.deepEqual(mirror.logs, plain(idbLogs), 'current local reference records match IndexedDB');
    assert.deepEqual(mirror.stockHistory, plain(idbHistory), 'current local reference history matches IndexedDB');
  } else {
    assert.equal(mp.state.storageHealth.lsAvailable, false,
      'a stale local mirror must not be reported as current');
  }
  assert.ok(authority.authority.marker.operationalSettings.lastSavedAt);
  assert.deepEqual(plain(mp.state.items), plain(idbItems), 'in-memory items match IndexedDB');
  assert.deepEqual(plain(mp.state.logs), plain(idbLogs), 'in-memory records match IndexedDB');
  assert.deepEqual(plain(mp.state.stockHistory), plain(idbHistory),
    'in-memory complete history matches IndexedDB');
  assert.deepEqual(plain(idbHistory), expected.stockHistory, 'persisted complete history matches baseline');
  assert.deepEqual(idbItems.map(item => item.id), expected.items.map(item => item.id));
  assert.deepEqual(idbLogs.map(log => log.id), expected.logs.map(log => log.id));
  assert.deepEqual(idbHistory.map(row => row.id), expected.stockHistory.map(row => row.id));
}

async function run() {
  const inputItems = [
    { id: 'dry-main', category: 'dry', brand: '合成猫粮', name: '主粮批次', quantity: 3, unit: '袋',
      unit_net_weight_g: 1000, expDate: '2099-01-01', images: [photoA, photoB],
      vendorExtension: { untouched: ['legacy', 7] } },
    { id: 'can-mixed', category: 'can', brand: '混合口味', name: '主食罐', quantity: 2, unit: '罐',
      unit_net_weight_g: 100, expDate: '2099-01-01', images: [photoC, photoA],
      purchasePackaging: { count: 1, outerUnit: '盒', size: 2 },
      flavors: [
        { id: 'chicken', name: '鸡肉', perPack: 1, quantity: 1 },
        { id: 'fish', name: '鱼肉', perPack: 1, quantity: 1 }
      ] },
    { id: 'freeze-main', category: 'freeze', brand: '合成冻干', name: '冻干批次', quantity: 2, unit: '包',
      unit_net_weight_g: 100, expDate: '2099-01-01', images: [photoB] },
    { id: 'supp-main', category: 'supp', brand: '营养品牌', name: '营养品批次', quantity: 2, unit: '瓶',
      expDate: '2099-01-01', images: [photoA] },
    { id: 'med-main', category: 'med', brand: '护理品牌', name: '片剂批次', quantity: 2, unit: '片',
      expDate: '2099-01-01', images: [photoC] },
    { id: 'supply-main', category: 'supplies', brand: '日用品品牌', name: '猫砂批次', quantity: 2, unit: '袋',
      expDate: '', images: [photoA, photoC] },
    { id: 'expired-main', category: 'treat', brand: '过期品牌', name: '过期零食', quantity: 1, unit: '盒',
      expDate: '2020-01-01', images: [photoB, photoC] }
  ];

  const env = await setup(inputItems, 6, settings);
  env.local.clear();
  let window = await boot(env, true);
  try {
    let mp = window.MeowPantry;
    const { state, Domain: domain, Storage: storage, Stats: stats } = mp;
    state.stockHistory = historyRows(501);
    state.logs = [
      domain.sanitizeLog({ id: 'historical-feed', date: '2026-12-01', category: 'dry',
        itemId: 'dry-main', name: '主粮批次', amount: '20g', mealSlot: 'dinner' }),
      domain.sanitizeLog({ id: 'historical-care', date: '2026-12-01', category: 'med',
        name: '日常护理', mealSlot: 'care', careType: 'nursing', careProjects: ['梳毛'] })
    ];

    const dry = state.items.find(item => item.id === 'dry-main');
    assert.equal(domain.recordConsumedUnits(dry, 1, day), 1);
    const reversibleHistoryId = state.stockHistory[0].id;
    const reversibleLog = domain.appendFeedingLog({
      date: day, itemId: dry.id, category: dry.category, name: dry.name,
      amount: '1袋', deductedUnit: 1, deductedFrac: 1, consumeHistoryId: reversibleHistoryId
    });
    assert.equal(domain.revertConsumedFromLog(reversibleLog), true);
    state.logs = state.logs.filter(log => log.id !== reversibleLog.id);
    assert.equal(dry.quantity, 3, 'partial consumption is restored');

    const mixed = state.items.find(item => item.id === 'can-mixed');
    const chickenChange = domain.feedFlavor(mixed, mixed.flavors[0], 1, false, day);
    assert.equal(chickenChange.units, 1);
    domain.appendFeedingLog({
      date: day, itemId: mixed.id, category: mixed.category, name: mixed.name,
      flavorId: 'chicken', flavorName: '鸡肉', flavorChange: chickenChange,
      amount: '1罐', deductedUnit: 1, deductedFrac: 1,
      consumeHistoryId: state.stockHistory[0].id
    });
    const fishChange = domain.feedFlavor(mixed, mixed.flavors[1], 1, false, day);
    assert.equal(fishChange.units, 1);
    domain.appendFeedingLog({
      date: day, itemId: mixed.id, category: mixed.category, name: mixed.name,
      flavorId: 'fish', flavorName: '鱼肉', flavorChange: fishChange,
      amount: '1罐', deductedUnit: 1, deductedFrac: 1,
      consumeHistoryId: state.stockHistory[0].id
    });

    const medication = state.items.find(item => item.id === 'med-main');
    assert.equal(domain.recordConsumedUnits(medication, 1, day, '', null, 'single'), 1);
    domain.appendFeedingLog({
      date: day, itemId: medication.id, category: 'med', name: medication.name,
      mealSlot: 'medication', medicationUsageMode: 'single', amount: '1片',
      deductedUnit: 1, deductedFrac: 1, consumeHistoryId: state.stockHistory[0].id
    });
    domain.appendFeedingLog({
      date: day, category: 'med', name: '刷牙', mealSlot: 'care',
      careType: 'nursing', careProjects: ['刷牙'], note: '合成护理记录'
    });
    domain.appendStockHistory({
      action: 'restock', date: day, itemId: 'supply-main', category: 'supplies',
      name: '猫砂批次', unit: '袋', deltaText: '+1袋', beforeQty: 2, afterQty: 3
    });
    const expired = state.items.find(item => item.id === 'expired-main');
    assert.equal(domain.discardExpiredStock(expired, '', false, 1, day).quantity, 1);

    mp.UI.renderAll();
    const statsBefore = plain(stats.computeOverviewMetrics(state.items, state.logs));
    const supplyBefore = plain(domain.getSupplyUsageEstimates(state.items, state.stockHistory));
    assert.equal(await save(storage).then(result => result.ok), true);
    let backup = await storage.buildBackupObject();
    const baseline = dataProjection(backup);
    assert.equal(baseline.stockHistory.length, 508);
    assert.ok(baseline.items.some(item => item.id === 'empty_can-mixed'));
    assert.ok(baseline.items.some(item => item.id === 'empty_expired-main'));
    assert.deepEqual(plain(baseline.items.find(item => item.id === 'dry-main').vendorExtension),
      { untouched: ['legacy', 7] });

    const expectedPhotos = new Map(baseline.items.map(item => [item.id, item.images || []]));
    for (const [id, photos] of expectedPhotos) {
      const item = state.items.find(row => row.id === id);
      if (item) assert.deepEqual(await itemPhotos(window, item), photos, 'photo bytes/order for ' + id);
    }

    window.close();
    window = await boot(env, true);
    mp = window.MeowPantry;
    await waitForCommittedStorage(window, 'restart');
    assert.equal(mp.Storage.isPhotoReadOnly(), false);
    assert.equal(mp.state.stockHistory.length, 508);
    assert.deepEqual(plain(mp.state.items.find(item => item.id === 'dry-main').vendorExtension),
      { untouched: ['legacy', 7] });
    for (const [id, photos] of expectedPhotos) {
      const item = mp.state.items.find(row => row.id === id);
      if (item) assert.deepEqual(await itemPhotos(window, item), photos, 'reloaded photo bytes/order for ' + id);
    }
    assert.deepEqual(plain(mp.Stats.computeOverviewMetrics(mp.state.items, mp.state.logs)), statsBefore);
    assert.deepEqual(plain(mp.Domain.getSupplyUsageEstimates(mp.state.items, mp.state.stockHistory)), supplyBefore);
    await assertPersisted(window, env, baseline);

    assert.equal(await new Promise(resolve => mp.Storage.savePreRestoreSnapshot(resolve)), true);
    mp.Domain.appendStockHistory({
      action: 'adjust', date: day, itemId: 'snapshot-only', category: 'dry',
      name: '快照恢复探针', unit: '袋', deltaText: '+1袋', beforeQty: 0, afterQty: 1
    });
    assert.equal(mp.state.stockHistory.length, 509);
    assert.equal((await save(mp.Storage)).ok, true);
    assert.equal(await new Promise(resolve => mp.Storage.restorePreRestoreSnapshot(resolve)), true);
    const snapshotRestored = await mp.Storage.buildBackupObject();
    const snapshotProjection = dataProjection(snapshotRestored);
    const snapshotExpectedItems = baseline.items.map((item, index) => addCurrentItemDefaults(item, mp.Domain, index));
    assert.deepEqual(snapshotProjection.items, snapshotExpectedItems,
      'snapshot restores every original item field and current-schema defaults');
    assert.deepEqual(snapshotProjection.logs, baseline.logs, 'snapshot restores all records');
    assert.deepEqual(snapshotProjection.stockHistory, baseline.stockHistory,
      'snapshot restores complete history including every field, identity, order and relation');
    await assertPersisted(window, env, baseline);
    for (const [id, photos] of expectedPhotos) {
      const item = mp.state.items.find(row => row.id === id);
      if (item) assert.deepEqual(await itemPhotos(window, item), photos, 'snapshot photo bytes/order for ' + id);
    }

    let originalBackup = await mp.Storage.buildBackupObject();
    const originalProjection = dataProjection(originalBackup);
    for (let round = 1; round <= 3; round++) {
      const target = await setup([], 6, settings);
      target.local.clear();
      const restoredWindow = await boot(target, true);
      try {
        const restoredStorage = restoredWindow.MeowPantry.Storage;
        const result = await apply(restoredStorage, originalBackup);
        assert.equal(result.ok, true, result.error);
        const restoredBackup = await restoredStorage.buildBackupObject();
        assert.deepEqual(dataProjection(restoredBackup), originalProjection,
          'business data remains identical after backup round trip ' + round);
        for (const [id, photos] of expectedPhotos) {
          const item = restoredWindow.MeowPantry.state.items.find(row => row.id === id);
          if (item) assert.deepEqual(await itemPhotos(restoredWindow, item), photos,
            'restored photo bytes/order for ' + id + ' round ' + round);
        }
        assert.equal(restoredWindow.MeowPantry.state.stockHistory.length, 508);
        originalBackup = restoredBackup;
      } finally {
        restoredWindow.close();
        target.db.close();
      }
    }

    for (const count of [500, 1000, 5000, 10000, 20000]) {
      const history = historyRows(count);
      mp.state.stockHistory = history;
      const stringifyStart = performance.now();
      const serialized = JSON.stringify({
        items: mp.state.items, logs: mp.state.logs, stockHistory: history, settings: mp.state.settings
      });
      const stringifyMs = performance.now() - stringifyStart;
      const parseStart = performance.now();
      const parsed = JSON.parse(serialized);
      const parseMs = performance.now() - parseStart;
      assert.equal(parsed.stockHistory.length, count);

      const saveStart = performance.now();
      const saved = await save(mp.Storage);
      const saveMs = performance.now() - saveStart;
      assert.equal(saved.ok, true, 'mixed save at ' + count + ': ' + saved.outcome);
      const idbHistory = (await readProtocol2State(window, env.db)).state.stockHistory;
      assert.deepEqual(plain(idbHistory), history, 'large save preserves every history field in order');
      assert.deepEqual(idbHistory.map(row => row.id), history.map(row => row.id));

      let snapshotMetrics = '';
      if (count === 20000) {
        const snapshotStart = performance.now();
        assert.equal(await new Promise(resolve => mp.Storage.savePreRestoreSnapshot(resolve)), true);
        const snapshotMs = performance.now() - snapshotStart;
        const snapshot = JSON.parse((await readDb(env.db))[4]);
        assert.equal(snapshot.stockHistory.length, count);
        assert.deepEqual(snapshot.stockHistory, history, 'large snapshot preserves complete history');
        const snapshotBytes = Buffer.byteLength(JSON.stringify(snapshot));
        mp.state.stockHistory = mp.state.stockHistory.slice(1);
        const restoreStart = performance.now();
        assert.equal(await new Promise(resolve => mp.Storage.restorePreRestoreSnapshot(resolve)), true);
        const snapshotRestoreMs = performance.now() - restoreStart;
        assert.deepEqual(Array.from(mp.state.stockHistory, row => row.id), history.map(row => row.id));
        assert.deepEqual(plain(mp.state.stockHistory), history, 'large restore preserves complete history');
        for (const [id, photos] of expectedPhotos) {
          const item = mp.state.items.find(row => row.id === id);
          if (item) assert.deepEqual(await itemPhotos(window, item), photos,
            'large snapshot photo bytes/order for ' + id);
        }
        snapshotMetrics = ', snapshot=' + snapshotMs.toFixed(1) + 'ms/' + snapshotBytes +
          'B, restore=' + snapshotRestoreMs.toFixed(1) + 'ms';
      }

      const backupStart = performance.now();
      const measuredBackup = await mp.Storage.buildBackupObject();
      const backupMs = performance.now() - backupStart;
      const backupBytes = Buffer.byteLength(JSON.stringify(measuredBackup));
      const mirrorBytes = Buffer.byteLength(env.local.get(keys.local) || '');
      console.log('Mixed data benchmark ' + count + ': JSON=' + stringifyMs.toFixed(1) +
        '/' + parseMs.toFixed(1) + 'ms, IDB save=' + saveMs.toFixed(1) +
        'ms, backup=' + backupMs.toFixed(1) + 'ms/' + backupBytes +
        'B, local mirror=' + mirrorBytes + 'B' + snapshotMetrics);
      backup = measuredBackup;
    }
    assert.equal(backup.stockHistory.length, 20000);
    console.log('Integrated synthetic data, photo/archive round trips, and mixed-size persistence pass');
  } finally {
    window.close();
    env.db.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
