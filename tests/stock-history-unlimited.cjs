const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const { performance } = require('node:perf_hooks');
const installPhotoRuntime = require('./photo-runtime.cjs');

process.env.TZ = 'Asia/Tokyo';
const fixtureTime = Date.parse('2026-12-02T12:00:00+09:00');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = Array.from(html.matchAll(/<script src="\.\/(js\/[^?]+)/g), ([, file]) => file);
let writeLock = Promise.resolve();

function boot(indexedDB, localEntries = []) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { throw error; });
  const { window } = new JSDOM(html, {
    url: 'https://stock-history-unlimited.test',
    runScripts: 'outside-only',
    virtualConsole
  });
  installPhotoRuntime(window);
  const WindowDate = window.Date;
  window.Date = class extends WindowDate {
    constructor(...args) { super(...(args.length ? args : [fixtureTime])); }
    static now() { return fixtureTime; }
  };
  Object.defineProperty(window, 'indexedDB', { value: indexedDB });
  Object.defineProperty(window.navigator, 'locks', {
    configurable: true,
    value: {
      request(_name, _options, run) {
        const result = writeLock.then(() => run({ mode: 'exclusive' }));
        writeLock = result.catch(() => {});
        return result;
      }
    }
  });
  window.scrollTo = () => {};
  for (const [key, value] of localEntries) window.localStorage.setItem(key, value);

  let markReady;
  window.__appReady = new Promise(resolve => { markReady = resolve; });
  for (const file of scripts) {
    if (file === 'js/app.js') {
      const load = window.MeowPantry.Storage.loadFromStorage;
      window.MeowPantry.Storage.loadFromStorage = (done, options) => load(() => {
        done();
        markReady();
      }, options);
    }
    window.eval(fs.readFileSync(path.join(root, file), 'utf8'));
  }
  return window;
}

function save(storage) {
  return new Promise(resolve => storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome })));
}

function readStored(db, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('kv', 'readonly').objectStore('kv').get(key);
    request.onsuccess = () => resolve(JSON.parse(request.result));
    request.onerror = () => reject(request.error);
  });
}

function seededHistory(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: 'seed-' + count + '-' + String(count - index - 1).padStart(6, '0'),
    timestamp: '2026-12-02 12:00:00',
    date: '2026-12-02',
    action: 'adjust',
    itemId: '',
    category: 'dry',
    brand: '隔离测试',
    name: 'seed-' + count + '-' + String(count - index - 1).padStart(6, '0'),
    unit: '袋',
    deltaText: '数量不变',
    beforeQty: 1,
    afterQty: 1,
    note: 'isolated ledger test',
    isSample: false
  }));
}

function idsOf(history) {
  return Array.from(history, entry => entry.id);
}

async function assertAllCopies(window, expectedIds) {
  const { MeowPantry: mp } = window;
  const db = await new Promise(resolve => mp.Storage.openIDB(resolve));
  const idbHistory = await readStored(db, mp.STORAGE_KEYS.STOCK_HISTORY);
  const mirror = JSON.parse(window.localStorage.getItem(mp.STORAGE_KEYS.LOCAL_STATE));
  const backup = await mp.Storage.buildBackupObject();
  const backupIds = idsOf(backup.stockHistory);
  const mismatchAt = backupIds.findIndex((id, index) => id !== expectedIds[index]);
  assert.deepEqual(idsOf(mp.state.stockHistory), expectedIds, 'memory preserves full order');
  assert.deepEqual(idsOf(idbHistory), expectedIds, 'IndexedDB preserves full order');
  assert.deepEqual(idsOf(mirror.stockHistory), expectedIds, 'local reference preserves full order');
  assert.deepEqual(backupIds, expectedIds, 'full backup preserves full order; count=' +
    backupIds.length + '/' + expectedIds.length + ', first mismatch=' + mismatchAt +
    ', actual=' + backupIds[mismatchAt] + ', expected=' + expectedIds[mismatchAt]);
}

async function applyBackup(storage, data, merge) {
  const validated = storage.validateAndParseBackup(JSON.stringify(data));
  assert.ok(validated.ok, validated.error);
  return new Promise(resolve => storage.applyBackupData(validated, merge, (ok, error) => resolve({ ok, error })));
}

async function run() {
  const indexedDB = new IDBFactory();
  let window = boot(indexedDB);
  try {
    await window.__appReady;
    await new Promise(resolve => setTimeout(resolve, 30));
    const mp = window.MeowPantry;
    const { state, Domain, Storage } = mp;

    for (const count of [499, 500, 501, 800, 1051]) {
      state.stockHistory = seededHistory(count);
      const beforeIds = idsOf(state.stockHistory);
      assert.equal((await save(Storage)).ok, true, 'save at ' + count);

      const added = Domain.appendStockHistory({
        action: 'adjust', category: 'dry', note: 'append beyond ' + count
      });
      assert.ok(added, 'append remains enabled at ' + count);
      const expectedIds = [added.id, ...beforeIds];
      assert.equal(state.stockHistory.length, count + 1);
      assert.deepEqual(idsOf(state.stockHistory.slice(1)), beforeIds);
      assert.equal((await save(Storage)).ok, true, 'persist append beyond ' + count);
      await assertAllCopies(window, expectedIds);
    }

    const lastIds = idsOf(state.stockHistory);
    const oldestId = lastIds.at(-1);
    const localEntries = Array.from({ length: window.localStorage.length }, (_, index) => {
      const key = window.localStorage.key(index);
      return [key, window.localStorage.getItem(key)];
    });
    window.close();
    window = boot(indexedDB, localEntries);
    await window.__appReady;
    await new Promise(resolve => setTimeout(resolve, 30));
    const reloaded = window.MeowPantry;
    assert.equal(reloaded.state.stockHistory.length, 1052);
    assert.deepEqual(idsOf(reloaded.state.stockHistory), lastIds);
    assert.ok(reloaded.state.stockHistory.some(entry => entry.id === oldestId));

    reloaded.state.historyPageSize = 15;
    reloaded.state.historyPage = Math.ceil(lastIds.length / 15);
    reloaded.state.historyTypeFilter = 'all';
    reloaded.state.historyItemFilter = '';
    reloaded.state.historyProductFilter = '';
    reloaded.state.historySearchQuery = '';
    reloaded.UI.renderStockHistoryModal();
    assert.equal(window.document.getElementById('stockHistoryList').children.length, 2);
    assert.ok(window.document.getElementById('stockHistoryList').textContent.includes(oldestId));
    reloaded.state.historySearchQuery = oldestId;
    reloaded.UI.renderStockHistoryModal();
    assert.match(window.document.getElementById('historyCountBadge').textContent, /1条记录/);

    const exported = {};
    const originalDownload = reloaded.Storage.triggerFileDownload;
    reloaded.Storage.triggerFileDownload = (filename, content) => {
      exported.filename = filename;
      exported.content = content;
      return true;
    };
    try {
      reloaded.Storage.exportStockHistoryCsv();
    } finally {
      reloaded.Storage.triggerFileDownload = originalDownload;
    }
    assert.ok(exported.content);
    assert.equal((exported.content.match(/\n/g) || []).length, lastIds.length);

    const unlimitedBackup = await reloaded.Storage.buildBackupObject();
    assert.ok((await applyBackup(reloaded.Storage, unlimitedBackup, false)).ok);
    await assertAllCopies(window, lastIds);
    const snapshotKey = reloaded.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT;
    const db = await new Promise(resolve => reloaded.Storage.openIDB(resolve));
    const snapshot = await readStored(db, snapshotKey);
    assert.deepEqual(idsOf(snapshot.stockHistory), lastIds);

    const mergeIds = ['merged-unbounded-a', 'merged-unbounded-b'];
    const mergeBackup = await reloaded.Storage.buildBackupObject();
    mergeBackup.stockHistory.push(...mergeIds.map((id, index) => ({
      id, timestamp: '2026-12-04 12:00:0' + index, date: '2026-12-02',
      action: 'adjust', itemId: 'independent-merge-' + index,
      category: 'dry', brand: '合并测试', name: id, unit: '袋',
      deltaText: '+1袋', beforeQty: 0, afterQty: 1, note: 'smart merge'
    })));
    assert.ok((await applyBackup(reloaded.Storage, mergeBackup, true)).ok);
    assert.equal(reloaded.state.stockHistory.length, 1054);
    assert.ok(lastIds.every(id => reloaded.state.stockHistory.some(entry => entry.id === id)));
    assert.ok(mergeIds.every(id => reloaded.state.stockHistory.some(entry => entry.id === id)));
    await assertAllCopies(window, idsOf(reloaded.state.stockHistory));
    assert.ok(await new Promise(resolve => reloaded.Storage.restorePreRestoreSnapshot(resolve)));
    assert.deepEqual(idsOf(reloaded.state.stockHistory), lastIds);
    await assertAllCopies(window, lastIds);

    const item = reloaded.Domain.sanitizeItem({
      id: 'oldest-receipt-item', category: 'dry', brand: '撤销测试', name: '批次',
      quantity: 3, unit: '袋', expDate: '2099-01-01'
    });
    reloaded.state.items = [item];
    reloaded.state.logs = [];
    assert.equal(reloaded.Domain.recordConsumedUnits(item, 1, reloaded.Utils.getTodayStr()), 1);
    const sourceId = reloaded.state.stockHistory[0].id;
    for (let index = 0; index < 501; index++) {
      reloaded.Domain.appendStockHistory({
        action: 'adjust', itemId: 'unrelated-' + index, category: 'dry',
        timestamp: '2026-12-03 12:00:00', note: 'newer than source receipt'
      });
    }
    assert.equal(reloaded.state.stockHistory.length, 1554);
    assert.equal(reloaded.state.stockHistory.at(-1).id, lastIds.at(-1));
    const undoLog = {
      id: 'oldest-receipt-log', itemId: item.id, date: reloaded.Utils.getTodayStr(),
      amount: '1袋', deductedUnit: 1, deductedFrac: 1, consumeHistoryId: sourceId
    };
    assert.equal(reloaded.Domain.revertConsumedFromLog(undoLog), true);
    assert.equal(item.quantity, 3);
    assert.equal(reloaded.state.stockHistory[0].action, 'revert');
    assert.equal(reloaded.state.stockHistory[0].revertsHistoryId, sourceId);
    assert.ok(reloaded.state.stockHistory.some(entry => entry.id === sourceId));
    assert.ok((await save(reloaded.Storage)).ok);
    await assertAllCopies(window, idsOf(reloaded.state.stockHistory));

    for (const count of [500, 501, 1000, 5000, 10000]) {
      reloaded.state.stockHistory = seededHistory(count);
      const expectedIds = idsOf(reloaded.state.stockHistory);
      const serializeStart = performance.now();
      const payload = JSON.stringify(reloaded.state.stockHistory);
      const serializeMs = performance.now() - serializeStart;
      const parseStart = performance.now();
      const parsed = JSON.parse(payload);
      const parseMs = performance.now() - parseStart;
      assert.deepEqual(idsOf(parsed), expectedIds);

      const saveStart = performance.now();
      const result = await save(reloaded.Storage);
      const saveMs = performance.now() - saveStart;
      assert.ok(result.ok, 'persist benchmark size ' + count + ': ' + result.outcome);
      const idbReadStart = performance.now();
      const idbRows = await readStored(
        await new Promise(resolve => reloaded.Storage.openIDB(resolve)),
        reloaded.STORAGE_KEYS.STOCK_HISTORY);
      const idbReadMs = performance.now() - idbReadStart;
      assert.deepEqual(idsOf(idbRows), expectedIds);
      const readStart = performance.now();
      await assertAllCopies(window, expectedIds);
      const copyReadMs = performance.now() - readStart;

      reloaded.state.historyPageSize = 15;
      reloaded.state.historyPage = Math.ceil(count / 15);
      reloaded.state.historySearchQuery = 'seed-' + count + '-000000';
      const renderStart = performance.now();
      reloaded.UI.renderStockHistoryModal();
      const searchRenderMs = performance.now() - renderStart;
      assert.match(window.document.getElementById('historyCountBadge').textContent, /1条记录/);

      const backupStart = performance.now();
      const backupObject = await reloaded.Storage.buildBackupObject();
      const backupMs = performance.now() - backupStart;
      const backupBytes = Buffer.byteLength(JSON.stringify(backupObject), 'utf8');
      const mirrorBytes = Buffer.byteLength(window.localStorage.getItem(reloaded.STORAGE_KEYS.LOCAL_STATE) || '', 'utf8');
      console.log('Ledger benchmark ' + count + ': stringify=' + serializeMs.toFixed(1) +
        'ms, parse=' + parseMs.toFixed(1) + 'ms, IDB save=' + saveMs.toFixed(1) +
        'ms, IDB read=' + idbReadMs.toFixed(1) + 'ms, copy-check=' + copyReadMs.toFixed(1) +
        'ms, search-render=' +
        searchRenderMs.toFixed(1) + 'ms, backup=' + backupMs.toFixed(1) +
        'ms/' + backupBytes + 'B, local-mirror=' + mirrorBytes + 'B');
    }

    const snapshotBackup = await reloaded.Storage.buildBackupObject();
    assert.ok((await applyBackup(reloaded.Storage, snapshotBackup, false)).ok);
    const benchmarkSnapshot = await readStored(
      await new Promise(resolve => reloaded.Storage.openIDB(resolve)),
      reloaded.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
    assert.equal(benchmarkSnapshot.stockHistory.length, 10000);
    console.log('Ledger protection snapshot size 10000: ' +
      Buffer.byteLength(JSON.stringify(benchmarkSnapshot), 'utf8') + 'B');

    const previousMirror = JSON.parse(window.localStorage.getItem(reloaded.STORAGE_KEYS.LOCAL_STATE));
    const previousMirrorIds = idsOf(previousMirror.stockHistory);
    reloaded.state.stockHistory = seededHistory(20000);
    const largeIds = idsOf(reloaded.state.stockHistory);
    const largeSaveStart = performance.now();
    const largeSave = await save(reloaded.Storage);
    const largeSaveMs = performance.now() - largeSaveStart;
    assert.ok(largeSave.ok, 'large IndexedDB save: ' + largeSave.outcome);
    assert.deepEqual(idsOf(await readStored(
      await new Promise(resolve => reloaded.Storage.openIDB(resolve)), reloaded.STORAGE_KEYS.STOCK_HISTORY)), largeIds);
    assert.deepEqual(idsOf(reloaded.state.stockHistory), largeIds, 'large save preserves in-memory history');
    const largeMirror = JSON.parse(window.localStorage.getItem(reloaded.STORAGE_KEYS.LOCAL_STATE));
    assert.ok(largeMirror && Array.isArray(largeMirror.stockHistory), 'quota failure retains a complete reference copy');
    assert.ok(largeMirror.stockHistory.length === 20000 || largeMirror.stockHistory.length === 10000,
      'mirror is either current or the preceding complete copy');
    assert.deepEqual(idsOf(largeMirror.stockHistory),
      largeMirror.stockHistory.length === 20000 ? largeIds : previousMirrorIds,
      'mirror retains an exact complete current or previous copy');
    const largeBackup = await reloaded.Storage.buildBackupObject();
    assert.deepEqual(idsOf(largeBackup.stockHistory), largeIds);
    const largeBackupBytes = Buffer.byteLength(JSON.stringify(largeBackup), 'utf8');
    console.log('Ledger capacity benchmark 20000: save=' + largeSaveMs.toFixed(1) +
      'ms, outcome=' + largeSave.outcome + ', IDB rows=' + largeIds.length +
      ', mirror rows=' + largeMirror.stockHistory.length +
      ', mirror bytes=' + Buffer.byteLength(window.localStorage.getItem(reloaded.STORAGE_KEYS.LOCAL_STATE), 'utf8') +
      ', complete backup=' + largeBackupBytes + 'B');

    console.log('Unlimited stock-history boundaries, persistence, restore, merge, pagination, CSV and undo pass');
  } finally {
    window.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
