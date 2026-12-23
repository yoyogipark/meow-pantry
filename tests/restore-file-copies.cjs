// ZIP 恢复后照片和附件真的存好了吗？
// iPhone 的浏览器（WebKit）删掉暂存记录时，可能把直接用暂存内容写入的照片文件一起删掉，记录还在、内容没了。
const assert = require('node:assert/strict');
const { IDBFactory, IDBKeyRange, IDBObjectStore } = require('fake-indexeddb');
const { TextDecoder, TextEncoder } = require('node:util');
const { URL } = require('node:url');
const { boot } = require('./photo-protection.cjs');

const call = register => new Promise(resolve => register((...args) => resolve(args)));
const picture = text => 'data:image/jpeg;base64,' + Buffer.from('照片内容-' + text).toString('base64');

async function open(env) {
  // 启动后的检查只在页面看得见时进行
  const window = await boot(env, true, false, page => Object.defineProperty(page.document, 'hidden', { configurable: true, value: false }));
  const archive = await import('../js/backup-archive.mjs');
  window.loadBackupArchiveModule = async () => ({
    ...archive,
    readBackupZip: async (blob, options) => {
      const parsed = await archive.readBackupZip(blob, options);
      return { ...parsed, files: new window.Map(parsed.files) };
    }
  });
  Object.assign(window, { IDBKeyRange, TextDecoder, TextEncoder });
  window.URL.createObjectURL = URL.createObjectURL;
  window.URL.revokeObjectURL = URL.revokeObjectURL;
  for (let i = 0; i < 500 && !window.MeowPantry.Storage.canMutate(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  return window;
}

async function makeZip() {
  const window = await open({ factory: new IDBFactory(), local: new Map() });
  const { Storage, Domain, state } = window.MeowPantry;
  state.items = ['甲', '乙', '丙'].map(name => Domain.sanitizeItem({
    id: 'item-' + name, category: 'can', brand: '测试牌', name, quantity: 1, unit: '罐', images: [picture(name)]
  }));
  state.logs = [];
  state.stockHistory = [];
  state.cats = [{ id: 'cat', name: '虚构猫' }];
  const { id } = await Storage.attachments.stage({
    fileName: 'a.jpg', mimeType: 'image/jpeg', blob: new window.Blob(['附件内容'], { type: 'image/jpeg' })
  });
  state.medicalRecords = [{
    id: 'visit', catId: 'cat', revision: 'v1', createdAt: 1, updatedAt: 1, visitDate: '2026-01-02', visitType: '复诊', title: '虚构复诊', hospital: '', reason: '',
    examItems: '', examResults: '', diagnosis: '', treatment: '', prescriptions: '', weightKg: null, advice: '', totalCost: null, currency: 'JPY', expenses: [],
    insuranceStatus: '未申请', claimDate: '', paidAmount: null, claimNumber: '', followUpDate: '', recoveryStatus: '观察中', notes: '', attachmentIds: [id],
    weightRecordId: '', reminderDays: null, reminderCompleted: false, insurancePercentSnapshot: null
  }];
  assert.equal((await call(done => Storage.saveToStorage(false, done)))[0], true);
  let zip;
  Storage.triggerFileDownload = (_name, data) => { zip = data; return true; };
  const [ok, , error] = await call(done => Storage.exportZipBackup(done));
  assert.equal(ok, true, error);
  window.close();
  return zip;
}

const restore = async (window, zip, merge) => {
  const { Storage } = window.MeowPantry, backup = await Storage.validateAndParseArchive(zip);
  assert.equal(backup.ok, true, backup.error);
  return call(done => Storage.applyBackupData(backup, merge, done, Storage.captureConfirmation()));
};
const photoIdsOf = window => window.MeowPantry.state.items.flatMap(item => Array.from(item.photoIds || []));

/** 写进照片和附件仓库的内容，不能是从暂存区读出来的那一份。 */
async function neverStoresStagedContent(zip, merge) {
  const env = { factory: new IDBFactory(), local: new Map() }, window = await open(env);
  const { getAll, add } = IDBObjectStore.prototype, staged = new WeakSet();
  const direct = [];
  let stored = 0;
  IDBObjectStore.prototype.getAll = function (...args) {
    const request = getAll.apply(this, args);
    if (this.name === 'restoreParts') request.addEventListener('success', () => request.result.forEach(part => staged.add(part.blob)));
    return request;
  };
  IDBObjectStore.prototype.add = function (value, ...rest) {
    if (['photos', 'attachments'].includes(this.name)) {
      stored++;
      if (staged.has(this.name === 'photos' ? value : value.blob)) direct.push(this.name);
    }
    return add.call(this, value, ...rest);
  };
  try {
    const [ok, error] = await restore(window, zip, merge);
    assert.equal(ok, true, error);
    assert.equal(error, '');
    assert.deepEqual(direct, [], '直接用了暂存区里的内容');
    assert.equal(stored, 4, '3 张照片和 1 个附件');
    assert.equal(photoIdsOf(window).length, 3);
  } finally { Object.assign(IDBObjectStore.prototype, { getAll, add }); window.close(); }
}

/** 写入报告成功、内容却读不出来：先补写一次，仍然不行就说明。 */
async function readsBackAfterRestore(zip) {
  for (const repairable of [true, false]) {
    const window = await open({ factory: new IDBFactory(), local: new Map() });
    const { Storage } = window.MeowPantry, read = Storage.readPhoto, { put } = IDBObjectStore.prototype, repaired = new Set();
    let rewrites = 0;
    Storage.readPhoto = async id => {
      const blob = await read(id);
      return repaired.has(id) ? blob : { size: blob.size, type: blob.type, arrayBuffer: () => Promise.reject(new Error('NotFoundError')) };
    };
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === 'photos') { rewrites++; if (repairable) repaired.add(key); }
      return put.apply(this, arguments);
    };
    try {
      const [ok, message] = await restore(window, zip, false);
      assert.equal(ok, true);
      assert.equal(rewrites, 3, '读不出来的每张都补写一次');
      if (repairable) assert.equal(message, '');
      else assert.match(message, /有 3 个照片或附件没有存好。请保留备份文件/);
    } finally { IDBObjectStore.prototype.put = put; window.close(); }
  }
}

/** 打开后发现坏了：停止写入，并写明是哪几件。 */
async function namesDamagedFiles(zip) {
  const env = { factory: new IDBFactory(), local: new Map() };
  let window = await open(env);
  const [ok, error] = await restore(window, zip, false);
  assert.equal(ok, true, error);
  const broken = ['甲', '丙'].map(name => window.MeowPantry.state.items.find(item => item.name === name).photoIds[0]);
  const db = await new Promise(resolve => window.MeowPantry.Storage.openIDB(resolve));
  await new Promise((resolve, reject) => {
    const tx = db.transaction('photos', 'readwrite');
    for (const id of broken) tx.objectStore('photos').put(new window.Blob(['坏'], { type: 'image/jpeg' }), id);
    tx.oncomplete = resolve;
    tx.onabort = reject;
  });
  window.close();
  window = await open(env);
  const warning = () => window.document.getElementById('storageWriteWarning').textContent;
  for (let i = 0; i < 1000 && !warning().includes('甲'); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.match(warning(), /已损坏，已暂停写入：「测试牌 甲」的照片、「测试牌 丙」的照片。请保留原数据/);
  assert.equal(window.MeowPantry.Storage.canMutate(), false);
  assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
  window.close();
}

(async () => {
  const zip = await makeZip();
  await neverStoresStagedContent(zip, false);
  await neverStoresStagedContent(zip, true);
  await readsBackAfterRestore(zip);
  await namesDamagedFiles(zip);
  console.log('PASS restored photos and attachments are stored independently, read back and named when damaged');
  process.exit(0);
})().catch(error => { console.error(error); process.exit(1); });
