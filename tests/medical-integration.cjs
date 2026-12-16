const assert = require('node:assert/strict');
const {IDBObjectStore} = require('fake-indexeddb');
const {setup, boot, readDb, keys} = require('./photo-protection.cjs');

const call = (fn, ...args) => new Promise(resolve => fn(...args, (ok, error, result) => resolve({ok, error, result})));

async function main() {
  const env = await setup();
  const [items, settings, logs, history] = await readDb(env.db);
  env.local.delete(keys.local);
  env.local.set(keys.items, items);
  env.local.set(keys.settings, settings);
  env.local.set(keys.logs, logs);
  env.local.set(keys.history, history);
  let first;
  let second;
  try {
    first = await boot(env, true);
    const mp = first.MeowPantry;
    const makeGroups = (kind, count, size) => Array.from({length: count}, (_, i) =>
      ({kind, attachmentIds: [kind + i], byteSize: size}));
    for (const [kind, limit] of [['photo', 20], ['report', 10], ['receipt', 10]]) {
      const groups = makeGroups(kind, limit, 1);
      assert.equal(mp.Storage.validMedicalAttachmentGroups(groups, groups.map(g => g.attachmentIds[0])), true);
      const over = makeGroups(kind, limit + 1, 1);
      assert.equal(mp.Storage.validMedicalAttachmentGroups(over, over.map(g => g.attachmentIds[0])), false);
    }
    const maxBytes = [{kind: 'photo', attachmentIds: ['size-test'], byteSize: 100 * 1024 * 1024}];
    assert.equal(mp.Storage.validMedicalAttachmentGroups(maxBytes, ['size-test']), true);
    maxBytes[0].byteSize++;
    assert.equal(mp.Storage.validMedicalAttachmentGroups(maxBytes, ['size-test']), false);
    const cat = await call(mp.CatProfile.saveProfile, {name: '隔离测试猫', insurancePercent: 70});
    assert.equal(cat.ok, true, cat.error);
    const unsavedBeforeVisit = mp.state.settings.unsavedChangesCount;
    const staged = await mp.Storage.attachments.stage({
      fileName: 'fictional.pdf', mimeType: 'application/pdf',
      blob: new first.Blob(['%PDF-fictional'], {type: 'application/pdf'})
    });
    await assert.rejects(mp.Storage.attachments.read(staged.id), {code: 'not-found'});
    const visitInput = {
      catId: cat.result.id, visitDate: mp.Utils.getLocalTodayStr(), visitType: '疾病就诊',
      title: '隔离测试就医', currency: 'JPY', recoveryStatus: '治疗中', insuranceStatus: '未申请',
      hospital: '虚构动物医院', reason: '虚构症状', examItems: '虚构检查', examResults: '虚构结果',
      diagnosis: '虚构诊断', treatment: '虚构处理', prescriptions: '虚构处方', advice: '虚构建议',
      weightKg: 4.2, totalCost: 1000, expenses: [{name: '检查费', amount: 1000}],
      claimDate: mp.Utils.getLocalTodayStr(), paidAmount: 250, claimNumber: '测试理赔编号',
      followUpDate: mp.Utils.getLocalTodayStr(), reminderDays: 3, notes: '虚构备注', attachmentIds: []
    };
    const missing = await call(mp.Medical.save, visitInput, {attachmentIds: ['unstaged-id']});
    assert.equal(missing.ok, false, 'a new record cannot authorize an unstaged attachment');
    assert.equal(mp.state.medicalRecords.length, 0);
    const groups = [{kind: 'report', attachmentIds: [staged.id], byteSize: staged.byteSize}];
    const invalidSize = await call(mp.Medical.save, visitInput, {
      attachmentIds: [staged.id], attachmentGroups: [{...groups[0], byteSize: staged.byteSize + 1}]
    });
    assert.equal(invalidSize.ok, false, 'the stored byte count must match the staged bytes');
    assert.equal(mp.state.medicalRecords.length, 0);
    if (!mp.Storage.canMutate()) {
      const retried = await call(mp.Storage.retryFullSave);
      assert.equal(retried.ok, true, retried.error);
    }
    const invalidGroup = await call(mp.Medical.save, visitInput, {
      attachmentIds: [staged.id], attachmentGroups: [...groups, ...groups]
    });
    assert.equal(invalidGroup.ok, false, 'duplicate categorized references are rejected');
    const add = IDBObjectStore.prototype.add;
    let injected = false;
    IDBObjectStore.prototype.add = function (...args) {
      const request = add.apply(this, args);
      if (this.name === 'attachments' && args[0]?.id === staged.id) {
        injected = true;
        request.addEventListener('success', () => this.transaction.abort(), {once: true});
      }
      return request;
    };
    let failed;
    try {
      failed = await call(mp.Medical.save, visitInput, {weightAction: 'sync', attachmentIds: [staged.id], attachmentGroups: groups});
    } finally { IDBObjectStore.prototype.add = add; }
    assert.equal(injected, true);
    assert.equal(failed.ok, false);
    assert.equal(mp.state.medicalRecords.length, 0);
    assert.equal(mp.state.weightRecords.length, 0);
    await assert.rejects(mp.Storage.attachments.read(staged.id), {code: 'not-found'});
    if (!mp.Storage.canMutate()) {
      const retried = await call(mp.Storage.retryFullSave);
      assert.equal(retried.ok, true, retried.error);
    }
    const visit = await call(mp.Medical.save, visitInput, {weightAction: 'sync', attachmentIds: [staged.id], attachmentGroups: groups});
    assert.equal(visit.ok, true, visit.error);
    assert.ok(mp.state.settings.unsavedChangesCount > unsavedBeforeVisit, 'new visits count as unbacked-up changes');
    assert.equal(mp.Storage.getVerifiedAuthority().data.medicalRecords[0].id, visit.result.id);
    assert.equal(mp.Storage.getVerifiedAuthority().data.weightRecords[0].id, visit.result.weightRecordId);
    assert.deepEqual(Array.from(visit.result.attachmentIds), [staged.id]);
    assert.equal(await (await mp.Storage.attachments.read(staged.id)).blob.text(), '%PDF-fictional');

    const waitFor = async (check, label) => {
      const deadline = Date.now() + 10000;
      while (!check()) {
        if (Date.now() > deadline) throw new Error('Timed out waiting for ' + label);
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    };
    const beforeClear = mp.Storage.getVerifiedAuthority().commitId;
    mp.state.settings.lastCompleteBackupAt = '2026-12-01T00:00:00.000Z';
    mp.state.settings.lastBackupDate = '2026-12-01';
    mp.state.settings.defaultCurrency = 'JPY';
    const clearButton = first.document.getElementById('clearAllDataBtn');
    clearButton.click();
    assert.match(first.document.getElementById('confirmMessage').textContent, /偏好设置会保留/);
    first.document.getElementById('confirmOkBtn').click();
    assert.equal(clearButton.getAttribute('aria-busy'), 'true', 'clearing shows a busy state');
    assert.equal(clearButton.disabled, true);
    assert.equal(clearButton.querySelector('.settings-danger-copy strong').textContent, '清空中…');
    assert.ok(clearButton.querySelector('.ios-btn-spinner'));
    await waitFor(() => mp.Storage.getVerifiedAuthority().commitId !== beforeClear && mp.Storage.canMutate() &&
      !clearButton.hasAttribute('aria-busy'), 'clear all data to commit');
    assert.equal(clearButton.disabled, false);
    assert.equal(clearButton.querySelector('.settings-danger-copy strong').textContent, '清空全部数据');
    assert.equal(clearButton.querySelector('.ios-btn-spinner'), null);
    const cleared = mp.Storage.getVerifiedAuthority().data;
    assert.deepEqual([cleared.items.length, cleared.cats.length, cleared.weightRecords.length,
      cleared.medicalRecords.length], [0, 0, 0, 0], 'clearing all data also clears cat profiles');
    const clearedOps = mp.Storage.getVerifiedAuthority().operationalSettings;
    assert.deepEqual([clearedOps.lastCompleteBackupAt, clearedOps.lastBackupDate, clearedOps.unsavedChangesCount],
      ['', '', 0], 'backup records of the cleared data are reset');
    assert.equal(mp.state.settings.defaultCurrency, 'JPY', 'preferences are kept');
    const undone = await call(mp.Storage.restorePreRestoreSnapshot);
    assert.equal(undone.ok, true, 'the recovery snapshot brings the cleared profiles back');
    assert.equal(mp.state.cats[0].id, cat.result.id);
    assert.equal(mp.state.settings.lastCompleteBackupAt, '2026-12-01T00:00:00.000Z',
      'undo brings the backup records back with the data');
    assert.equal(mp.state.medicalRecords[0].id, visit.result.id);
    assert.equal(mp.state.weightRecords[0].id, visit.result.weightRecordId);
    assert.equal(await (await mp.Storage.attachments.read(staged.id)).blob.text(), '%PDF-fictional');
    first.close();
    first = null;

    second = await boot(env, true);
    const reopened = second.MeowPantry;
    assert.equal(reopened.Storage.canMutate(), true);
    assert.equal(reopened.state.medicalRecords[0].title, '隔离测试就医');
    for (const [field, expected] of Object.entries({
      hospital: '虚构动物医院', reason: '虚构症状', examItems: '虚构检查', examResults: '虚构结果',
      diagnosis: '虚构诊断', treatment: '虚构处理', prescriptions: '虚构处方', advice: '虚构建议',
      totalCost: 1000, paidAmount: 250, claimNumber: '测试理赔编号', reminderDays: 3,
      notes: '虚构备注', insurancePercentSnapshot: 70, visitType: '疾病就诊',
      recoveryStatus: '治疗中', insuranceStatus: '未申请', currency: 'JPY'
    })) assert.equal(reopened.state.medicalRecords[0][field], expected, field);
    assert.equal(reopened.state.medicalRecords[0].claimDate, reopened.Utils.getLocalTodayStr());
    assert.equal(reopened.state.medicalRecords[0].followUpDate, reopened.Utils.getLocalTodayStr());
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.state.medicalRecords[0].expenses)), [{name: '检查费', amount: 1000}]);
    assert.deepEqual(Array.from(reopened.state.medicalRecords[0].attachmentIds), [staged.id]);
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.state.medicalRecords[0].attachmentGroups)), groups);
    assert.equal(await (await reopened.Storage.attachments.read(staged.id)).blob.text(), '%PDF-fictional');
    assert.equal(reopened.state.weightRecords[0].id, reopened.state.medicalRecords[0].weightRecordId);
    const edited = await call(reopened.Medical.save, {
      ...reopened.state.medicalRecords[0], weightKg: 4.3, title: '隔离测试复查'
    }, {weightAction: 'sync'});
    assert.equal(edited.ok, true, edited.error);
    assert.ok(reopened.state.settings.unsavedChangesCount > unsavedBeforeVisit + 1,
      'editing a visit also counts as an unbacked-up change');
    assert.equal(reopened.Storage.getVerifiedAuthority().data.weightRecords[0].weightKg, 4.3);
    const unlinked = await call(reopened.Medical.save, edited.result, {attachmentIds: []});
    assert.equal(unlinked.ok, true, unlinked.error);
    assert.equal(unlinked.result.attachmentIds.length, 0);
    assert.equal(unlinked.result.attachmentGroups.length, 0);
    assert.equal(await (await reopened.Storage.attachments.read(staged.id)).blob.text(), '%PDF-fictional',
      'removing a reference does not physically delete published attachments');
    const weightDeletion = call(reopened.CatProfile.deleteWeight, unlinked.result.weightRecordId);
    assert.equal(reopened.Storage.canMutate(), false, 'linked weight deletion blocks concurrent edits until commit');
    const removedWeight = await weightDeletion;
    assert.equal(removedWeight.ok, true, removedWeight.error);
    assert.equal(reopened.Storage.getVerifiedAuthority().data.medicalRecords[0].weightRecordId, '');
    const profileDeletion = call(reopened.CatProfile.deleteProfile, cat.result.id);
    assert.equal(reopened.Storage.canMutate(), false, 'profile deletion blocks concurrent edits until commit');
    const deletion = await profileDeletion;
    assert.equal(deletion.ok, true, deletion.error);
    const authority = reopened.Storage.getVerifiedAuthority().data;
    assert.equal(authority.cats.length, 0);
    assert.equal(authority.medicalRecords.length, 0);
    assert.equal(authority.weightRecords.length, 0);
  } finally {
    first?.close();
    second?.close();
    env.db.close();
  }
}

main().then(() => console.log('Medical profile, weight and protocol 2 restart integration passed.'))
  .catch(error => { console.error(error); process.exitCode = 1; });
