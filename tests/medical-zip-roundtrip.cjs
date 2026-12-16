const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {IDBFactory, IDBKeyRange} = require('fake-indexeddb');
const {TextDecoder, TextEncoder} = require('node:util');
const {URL} = require('node:url');
const {boot} = require('./photo-protection.cjs');

// boot() resolves when loading calls back; on a slow runner the load snapshot can still be finishing,
// which keeps writes blocked. Wait (bounded) until the window is writable before the test saves.
async function bootWritable(...args) {
  const window = await boot(...args);
  for (let i = 0; i < 500 && !window.MeowPantry.Storage.canMutate(); i++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return window;
}

const call = register => new Promise(resolve => register((...args) => resolve(args)));
const plain = value => JSON.parse(JSON.stringify(value));

async function configure(window) {
  const archive = await import('../js/backup-archive.mjs');
  window.loadBackupArchiveModule = async () => ({
    ...archive,
    readBackupZip: async (blob, options) => {
      const parsed = await archive.readBackupZip(blob, options);
      return {...parsed, files: new window.Map(parsed.files)};
    }
  });
  window.IDBKeyRange = IDBKeyRange;
  window.TextDecoder = TextDecoder;
  window.TextEncoder = TextEncoder;
  window.URL.createObjectURL = URL.createObjectURL;
  window.URL.revokeObjectURL = URL.revokeObjectURL;
}

async function chooseIncoming(window, validated) {
  const storage = window.MeowPantry.Storage;
  const confirmation = storage.captureConfirmation();
  const inspection = storage.inspectMedicalMerge(validated, confirmation);
  assert.equal(inspection.conflicts.length, 1);
  const result = new Promise(resolve => {
    window.MeowPantry.UI.openConfirm('测试 ZIP 恢复', '请选择合并', '确认', function () {
      window.MeowPantry.UI.applyBackupWithMedicalChoices(validated, true, (...values) => resolve(values), confirmation);
    });
    window.MeowPantry.UI.consumePendingConfirm();
  });
  const option = window.document.querySelector('input[name="medicalMergeChoice"][value="incoming"]');
  assert.ok(option, 'same-ID medical conflict requires a choice');
  for (let i = 0; i < 100 && option.disabled; i++) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(option.disabled, false);
  const comparison = window.document.querySelector('section[aria-label="就医记录两版比较"]');
  assert.match(comparison.textContent, /ZIP 附件清单/);
  assert.match(comparison.textContent, /目标设备编辑/);
  assert.match(comparison.textContent, /源记录/);
  option.checked = true;
  option.dispatchEvent(new window.Event('change', {bubbles: true}));
  window.MeowPantry.UI.consumePendingConfirm();
  const [ok, error] = await result;
  assert.equal(ok, true, error);
}

async function run() {
  const sourceEnv = {factory: new IDBFactory(), local: new Map()};
  const targetEnv = {factory: new IDBFactory(), local: new Map()};
  let source = await bootWritable(sourceEnv, true);
  let target;
  try {
    await configure(source);
    const sourceStorage = source.MeowPantry.Storage;
    sourceEnv.db = await new Promise(resolve => sourceStorage.openIDB(resolve));
    const state = source.MeowPantry.state;
    state.cats = [{id: 'roundtrip-cat', name: '虚构猫'}];
    state.weightRecords = [{id: 'roundtrip-weight', catId: 'roundtrip-cat', date: '2025-01-02', weightKg: 4.2}];
    const medical = {
      id: 'roundtrip-visit', catId: 'roundtrip-cat', revision: 'v1', createdAt: 1, updatedAt: 2,
      visitDate: '2025-01-02', visitType: '复诊', title: '虚构复诊', hospital: '虚构医院',
      reason: '虚构检查', examItems: '', examResults: '', diagnosis: '', treatment: '',
      prescriptions: '', weightKg: 4.2, advice: '', totalCost: null, currency: 'JPY', expenses: [],
      insuranceStatus: '未申请', claimDate: '', paidAmount: null, claimNumber: '', followUpDate: '',
      recoveryStatus: '观察中', notes: '源记录', attachmentIds: [], weightRecordId: 'roundtrip-weight',
      reminderDays: null, reminderCompleted: false, insurancePercentSnapshot: null
    };
    state.medicalRecords = [medical];
    let [ok, error] = await call(done => sourceStorage.saveToStorage(false, done));
    assert.equal(ok, true, error);
    const bytes = Buffer.from([0, 1, 2, 255, 13, 10, 128, 97]);
    const digest = createHash('sha256').update(bytes).digest('hex');
    const attachmentId = sourceStorage.attachments.createId();
    const blob = new source.Blob([bytes], {type: 'image/jpeg'});
    await sourceStorage.attachments.stage({
      id: attachmentId, fileName: 'fictional.jpg', mimeType: 'image/jpeg',
      byteSize: bytes.length, sha256: digest, blob
    });
    medical.attachmentIds = [attachmentId];
    medical.attachmentGroups = [{kind: 'photo', attachmentIds: [attachmentId], byteSize: bytes.length}];
    [ok, error] = await call(done => sourceStorage.saveToStorage(false, done));
    assert.equal(ok, true, error);
    const original = plain(medical);
    let downloaded;
    sourceStorage.triggerFileDownload = (name, data) => { downloaded = {name, data}; return true; };
    [ok, , error] = await call(done => sourceStorage.exportZipBackup(done));
    assert.equal(ok, true, error);
    const zip = downloaded.data;
    assert.equal(zip.type, 'application/zip');
    [ok, , error] = await call(done => sourceStorage.exportLightweightJsonBackup(done));
    assert.equal(ok, true, error);
    const light = downloaded.data;
    assert.ok(JSON.parse(light).omittedContent.attachments.includes(attachmentId));

    const collisionEnv = {factory: new IDBFactory(), local: new Map()};
    const collision = await bootWritable(collisionEnv, true);
    try {
      await configure(collision);
      const collisionStorage = collision.MeowPantry.Storage;
      collisionEnv.db = await new Promise(resolve => collisionStorage.openIDB(resolve));
      const other = new collision.Blob(['different bytes'], {type: 'image/jpeg'});
      await collisionStorage.attachments.add({
        id: attachmentId, fileName: 'other.jpg', mimeType: 'image/jpeg', blob: other
      });
      const archive = await collisionStorage.validateAndParseArchive(zip);
      assert.equal(archive.ok, true, archive.error);
      const [imported, importError] = await call(done =>
        collisionStorage.applyBackupData(archive, true, done, collisionStorage.captureConfirmation()));
      assert.equal(imported, true, importError);
      const importedRecord = collision.MeowPantry.state.medicalRecords[0];
      const remapped = importedRecord.attachmentIds[0];
      assert.notEqual(remapped, attachmentId);
      assert.equal(importedRecord.attachmentGroups[0].attachmentIds[0], remapped);
      assert.equal(importedRecord.attachmentGroups[0].byteSize, bytes.length);
      assert.equal((await collisionStorage.attachments.read(remapped)).sha256, digest);
      assert.equal(await (await collisionStorage.attachments.read(attachmentId)).blob.text(), 'different bytes');
    } finally {
      collision.close();
      collisionEnv.db.close();
    }

    target = await bootWritable(targetEnv, true);
    await configure(target);
    let storage = target.MeowPantry.Storage;
    targetEnv.db = await new Promise(resolve => storage.openIDB(resolve));
    const lightBackup = storage.validateAndParseBackup(light);
    [ok, error] = await call(done => storage.applyBackupData(lightBackup, true, done, storage.captureConfirmation()));
    assert.equal(ok, true, error);
    assert.deepEqual(Array.from(await storage.getUnrestoredMedicalAttachments(), row => row.attachmentId), [attachmentId]);
    target.MeowPantry.UI.renderSettingsView();
    for (let i = 0; i < 100 && !target.document.getElementById('backupStatusIssue').textContent.includes('就医照片未恢复'); i++) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    assert.match(target.document.getElementById('backupStatusIssue').textContent, /就医照片未恢复/);
    [ok, error] = await call(done => storage.exportZipBackup(done));
    assert.equal(ok, false);
    assert.match(error, /附件未恢复/);
    const unsavedBeforeConfirmation = target.MeowPantry.state.settings.unsavedChangesCount;
    const token = {...storage.captureConfirmation(), kind: 'complete', generatedAt: new Date().toISOString()};
    [ok, error] = await call(done => storage.confirmBackupExport(token, done));
    assert.equal(ok, false);
    assert.match(error, /附件未恢复/);
    assert.equal(target.MeowPantry.state.settings.unsavedChangesCount, unsavedBeforeConfirmation);

    target.MeowPantry.state.medicalRecords[0].notes = '目标设备编辑';
    [ok, error] = await call(done => storage.saveToStorage(false, done));
    assert.equal(ok, true, error);
    const beforeZip = plain(target.MeowPantry.state.medicalRecords[0]);
    const parsed = await storage.validateAndParseArchive(zip);
    assert.equal(parsed.ok, true, parsed.error);
    await chooseIncoming(target, parsed);
    assert.deepEqual(plain(target.MeowPantry.state.medicalRecords[0]), original);
    let restored = await storage.attachments.read(attachmentId);
    assert.deepEqual(Buffer.from(await restored.blob.arrayBuffer()), bytes);
    assert.equal(restored.sha256, digest);
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 0);
    target.MeowPantry.UI.renderSettingsView();
    assert.doesNotMatch(target.document.getElementById('backupStatusTitle').textContent, /附件未恢复/);

    target.close();
    target = await bootWritable(targetEnv, true);
    await configure(target);
    storage = target.MeowPantry.Storage;
    assert.equal(storage.canMutate(), true);
    assert.deepEqual(plain(target.MeowPantry.state.medicalRecords[0]), original);
    restored = await storage.attachments.read(attachmentId);
    assert.deepEqual(Buffer.from(await restored.blob.arrayBuffer()), bytes);
    assert.equal(restored.sha256, digest);
    [ok, error] = await call(done => storage.restorePreRestoreSnapshot(done));
    assert.equal(ok, true, error);
    assert.deepEqual(plain(target.MeowPantry.state.medicalRecords[0]), beforeZip);
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 0,
      'undo retains its reference but the restored attachment still exists');
    const parsedAgain = await storage.validateAndParseArchive(zip);
    assert.equal(parsedAgain.ok, true, parsedAgain.error);
    await chooseIncoming(target, parsedAgain);
    assert.deepEqual(plain(target.MeowPantry.state.medicalRecords[0]), original);
    storage.triggerFileDownload = () => true;
    let completeToken;
    [ok, completeToken, error] = await call(done => storage.exportZipBackup(done));
    assert.equal(ok, true, error);
    [ok, error] = await call(done => storage.confirmBackupExport(completeToken, done));
    assert.equal(ok, true, error);
    assert.ok(target.MeowPantry.state.settings.lastCompleteBackupAt);
    assert.equal(target.MeowPantry.state.settings.unsavedChangesCount, 0);
    target.close();
    target = await bootWritable(targetEnv, true);
    storage = target.MeowPantry.Storage;
    assert.equal(storage.canMutate(), true);
    assert.deepEqual(plain(target.MeowPantry.state.medicalRecords[0]), original);
    assert.equal((await storage.attachments.read(attachmentId)).sha256, digest);
    assert.ok(target.MeowPantry.state.settings.lastCompleteBackupAt);
    console.log('PASS medical attachment full ZIP/lightweight cross-device roundtrip');
  } finally {
    source.close();
    if (target) target.close();
    if (sourceEnv.db) sourceEnv.db.close();
    if (targetEnv.db) targetEnv.db.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
