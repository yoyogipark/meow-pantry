const assert = require('node:assert/strict');
const { IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, readDb, keys } = require('./photo-protection.cjs');

const photo = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';
const json = value => JSON.parse(JSON.stringify(value));
const save = storage => new Promise(resolve => storage.saveToStorage(false, resolve));
const date = '2026-01-01';
const settings = { schemaVersion: 4, lastSavedAt: 2000, lsSlimMode: false, pantryHistoryHintSeen: true };
const active = { id: 'x', category: 'can', brand: 'Active', name: '批次', unit: '罐', quantity: 4 };
const archive = {
  ...active, id: 'empty_x', sourceBatchId: 'x', brand: 'Original archive', quantity: 0,
  consumedCount: 9, lastQuantity: 9, finishedDate: '2024-01-02', photosMemo: { keep: ['all'] },
  spec: '旧规格', batchCode: '归档批次', notes: '原始备注', images: [photo]
};

function getAuthority(storage) {
  const authority = storage.getVerifiedAuthority();
  assert.equal(authority.status, 'protocol2-ready');
  return authority;
}

async function independent() {
  const env = await setup([active, archive], 6, settings);
  env.local.clear();
  let w = await boot(env, true);
  try {
    const { Storage: storage, Domain: domain, state } = w.MeowPantry;
    const originalDisk = json(getAuthority(storage).data.items[1]);
    const legacyBaseline = await readDb(env.db);
    const originalMemory = json(state.items[1]);
    const originalMirror = JSON.parse(env.local.get(keys.local)).items[1];
    const item = state.items[0];
    assert.equal(domain.canFoldStockArchive(state.items[1], item), false);

    async function redeem(quantity, expected) {
      const used = domain.recordConsumedUnits(item, quantity, date);
      assert.equal(used, quantity);
      const receipt = state.stockHistory[0];
      const log = domain.appendFeedingLog({
        date, itemId: item.id, category: item.category, amount: used + item.unit,
        deductedUnit: used, deductedFrac: 1, consumeHistoryId: receipt.id
      });
      assert.equal(await save(storage), true);
      const {items, logs, stockHistory: history} = getAuthority(storage).data;
      assert.equal(items[0].quantity, expected);
      assert.deepEqual(items.find(row => row.id === archive.id), originalDisk, 'independent archive must survive on disk unchanged');
      assert.deepEqual(json(state.items.find(row => row.id === archive.id)), originalMemory);
      assert.deepEqual(JSON.parse(env.local.get(keys.local)).items.find(row => row.id === archive.id), originalMirror);
      assert.equal(logs[0].consumeHistoryId, history[0].id);
      assert.equal(logs[0].deductedUnit, quantity);
      assert.equal(history[0].beforeQty - history[0].afterQty, quantity);
      assert.deepEqual(await readDb(env.db), legacyBaseline,
        'protocol 2 writes leave the legacy fixed-key projection untouched');
      return log;
    }

    await redeem(1, 3);
    await redeem(2, 1);
    const last = await redeem(1, 0);
    assert.equal(domain.revertConsumedFromLog(last), true);
    state.logs = state.logs.filter(log => log.id !== last.id);
    assert.equal(await save(storage), true);
    const revertedAuthority = getAuthority(storage).data;
    assert.equal(revertedAuthority.items[0].quantity, 1);
    assert.deepEqual(revertedAuthority.items.find(row => row.id === archive.id), originalDisk);
    assert.equal(revertedAuthority.stockHistory[0].revertsHistoryId, last.consumeHistoryId);
    assert.equal(revertedAuthority.logs.some(log => log.id === last.id), false);

    const beforeMirror = [...env.local];
    const committedBeforeFailure = getAuthority(storage);
    const beforeAuthority = json(committedBeforeFailure.data);
    const add = IDBObjectStore.prototype.add;
    try {
      IDBObjectStore.prototype.add = function (value, key) {
        if (typeof key === 'string' && key.startsWith('mp2/')) throw new Error('injected transaction failure');
        return add.call(this, value, key);
      };
      assert.equal(domain.recordConsumedUnits(item, 1, date), 1);
      assert.equal(await save(storage), false);
    } finally { IDBObjectStore.prototype.add = add; }
    assert.deepEqual(await readDb(env.db), legacyBaseline);
    const afterFailure = getAuthority(storage);
    assert.deepEqual({
      commitId: afterFailure.commitId,
      rootId: afterFailure.rootId,
      rootDigest: afterFailure.rootDigest
    }, {
      commitId: committedBeforeFailure.commitId,
      rootId: committedBeforeFailure.rootId,
      rootDigest: committedBeforeFailure.rootDigest
    });
    assert.deepEqual(json(afterFailure.data), beforeAuthority,
      'a failed protocol 2 write preserves the previous committed business root');
    assert.deepEqual([...env.local], beforeMirror);
    assert.deepEqual(json(state.items.find(row => row.id === archive.id)), originalMemory);
    w.close();

    for (let i = 0; i < 2; i++) {
      w = await boot(env, true);
      const storage = w.MeowPantry.Storage;
      const portable = await storage.buildBackupObject();
      const exported = portable.items.find(row => row.id === archive.id);
      const { photoIds, ...metadata } = originalDisk;
      assert.deepEqual(json(exported), { ...metadata, images: [photo] });
      assert.equal(await save(storage), true);
      assert.deepEqual(getAuthority(storage).data.items.find(row => row.id === archive.id), originalDisk);
      w.close();
    }
  } finally { w.close(); env.db.close(); }
}

async function generatedAndMedication() {
  const medication = { ...active, category: 'med', unit: '片' };
  const env = await setup([medication], 6, settings);
  env.local.clear();
  const w = await boot(env, true);
  try {
    const { Storage: storage, Domain: domain, state } = w.MeowPantry;
    const item = state.items[0];
    assert.equal(domain.recordConsumedUnits(item, 1, date, '', null, 'single'), 1);
    const branch = state.items.find(row => row.id === 'empty_x');
    assert.equal(domain.canFoldStockArchive(branch, item), true);
    assert.equal(branch.consumedCount, 1);
    assert.equal(branch.medicationUsageEvents.length, 1);
    assert.equal(await save(storage), true);

    const firstReceipt = state.stockHistory[0].id;
    assert.equal(domain.recordConsumedUnits(item, 2, '2026-01-02', '', null, 'continuous'), 2);
    assert.equal(await save(storage), true);
    const generatedDisk = getAuthority(storage).data.items.find(row => row.id === 'empty_x');
    assert.equal(generatedDisk.consumedCount, 3);
    assert.equal(generatedDisk.finishedDate, '2026-01-02');
    assert.deepEqual(generatedDisk.medicationUsageEvents.map(event => event.quantity), [1, 2]);

    const secondReceipt = state.stockHistory[0].id;
    assert.equal(domain.revertConsumedFromLog({ itemId: 'x', deductedUnit: 2, consumeHistoryId: secondReceipt }), true);
    assert.equal(await save(storage), true);
    const restored = getAuthority(storage).data.items.find(row => row.id === 'empty_x');
    assert.equal(restored.consumedCount, 1);
    assert.deepEqual(restored.medicationUsageEvents.map(event => event.id), [firstReceipt]);

    // A linked archive can carry a matching receipt and still be independent.
    branch.brand = 'Independent medical record';
    branch.medicationUsageEvents[0].audit = 'original event';
    assert.equal(await save(storage), true);
    const independentDisk = json(getAuthority(storage).data.items.find(row => row.id === 'empty_x'));
    const independentMirror = json(JSON.parse(env.local.get(keys.local)).items.find(row => row.id === 'empty_x'));
    domain.updateMedicationUsageMode('x', firstReceipt, 'continuous');
    assert.equal(item.medicationUsageEvents[0].mode, 'continuous');
    assert.equal(domain.recordConsumedUnits(item, 1, '2026-01-03', '', null, 'single'), 1);
    assert.equal(await save(storage), true);
    assert.deepEqual(json(getAuthority(storage).data.items.find(row => row.id === 'empty_x')), independentDisk);
    assert.deepEqual(json(JSON.parse(env.local.get(keys.local)).items.find(row => row.id === 'empty_x')), independentMirror);
  } finally { w.close(); env.db.close(); }
}

(async () => {
  await independent();
  await generatedAndMedication();
  console.log('Independent archives, generated archives and durable redemption rollback pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
