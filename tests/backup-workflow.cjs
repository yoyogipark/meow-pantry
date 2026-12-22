const assert = require('node:assert/strict');
const {IDBFactory, IDBKeyRange, IDBObjectStore} = require('fake-indexeddb');
const {createHash} = require('node:crypto');
const {URL} = require('node:url');
const {TextDecoder, TextEncoder} = require('node:util');
const {boot} = require('./photo-protection.cjs');
const photoDataUrl = 'data:image/jpeg;base64,QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB';

function requestValue(db, storeName, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = action(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

function runCallback(register) {
  return new Promise((resolve, reject) => {
    try { register((...values) => resolve(values)); }
    catch (error) { reject(error); }
  });
}

async function waitForProtocolReady(storage) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const authority = storage.getVerifiedAuthority();
    if (storage.canMutate() && authority && authority.status === 'protocol2-ready') return;
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error('Timed out waiting for protocol 2 readiness');
}

async function run() {
  const env = {factory: new IDBFactory(), local: new Map()};
  const window = await boot(env, true);
  try {
    const storage = window.MeowPantry.Storage;
    env.db = await new Promise(resolve => storage.openIDB(resolve));
    await waitForProtocolReady(storage);
    window.loadBackupArchiveModule = async () => {
      const archive = await import('../js/backup-archive.mjs');
      return {
        ...archive,
        readBackupZip: async (blob, options) => {
          const parsed = await archive.readBackupZip(blob, options);
          return {...parsed, files: new window.Map(parsed.files)};
        }
      };
    };
    window.IDBKeyRange = IDBKeyRange;
    window.TextDecoder = TextDecoder;
    window.TextEncoder = TextEncoder;
    window.URL.createObjectURL = URL.createObjectURL;
    window.URL.revokeObjectURL = URL.revokeObjectURL;

    assert.equal(storage.canMutate(), true);
    window.MeowPantry.state.items = structuredClone(storage.getVerifiedAuthority().data.items);
    const backupItem = window.MeowPantry.state.items[0];
    backupItem.images = [photoDataUrl, photoDataUrl];
    delete backupItem.isSample;
    delete backupItem.photoIds;
    const attachmentId = storage.attachments.createId();
    const attachmentText = '%PDF-backup-workflow';
    const attachmentBlob = new window.Blob([attachmentText], {type: 'application/pdf'});
    await storage.attachments.stage({
      id: attachmentId,
      fileName: 'supporting-document.pdf',
      mimeType: 'application/pdf',
      byteSize: attachmentBlob.size,
      sha256: createHash('sha256').update(attachmentText).digest('hex'),
      blob: attachmentBlob
    });
    backupItem.attachmentIds = [attachmentId];
    const profileAttachmentId = storage.attachments.createId();
    const profilePhotoText = 'virtual-cat-profile-photo';
    const profilePhotoBlob = new window.Blob([profilePhotoText], {type: 'image/jpeg'});
    await storage.attachments.stage({
      id: profileAttachmentId,
      fileName: 'virtual-cat-profile.jpg',
      mimeType: 'image/jpeg',
      byteSize: profilePhotoBlob.size,
      sha256: createHash('sha256').update(profilePhotoText).digest('hex'),
      blob: profilePhotoBlob
    });
    const catId = 'virtual-cat-profile';
    window.MeowPantry.state.cats = [{
      id: catId, name: '虚构测试猫', sex: '', photoAttachmentId: profileAttachmentId,
      attachmentIds: [profileAttachmentId], revision: 'cat-revision-1'
    }];
    window.MeowPantry.state.weightRecords = [{
      id: 'virtual-weight-record', catId, date: window.MeowPantry.Utils.getLocalTodayStr(),
      weightKg: 4.25, note: '虚构测试记录', revision: 'weight-revision-1', recordedAt: 1
    }];
    const medicalRecord = {
      id: 'virtual-medical-record', catId, revision: 'medical-revision-1', createdAt: 1, updatedAt: 2,
      visitDate: '2025-01-02', visitType: '复诊', title: '虚构复诊', hospital: '虚构医院',
      reason: '测试', examItems: '检查', examResults: '正常', diagnosis: '无',
      treatment: '观察', prescriptions: '无', weightKg: 4.25, advice: '休息', totalCost: null,
      currency: 'JPY', expenses: [{name: '检查', amount: 0}], insuranceStatus: '未申请',
      claimDate: '', paidAmount: null, claimNumber: '', followUpDate: '', recoveryStatus: '观察中',
      notes: '备注', attachmentIds: [profileAttachmentId], weightRecordId: 'virtual-weight-record',
      reminderDays: 0, reminderCompleted: false, insurancePercentSnapshot: null
    };
    window.MeowPantry.state.medicalRecords = [structuredClone(medicalRecord)];
    const [initialSave, initialSaveError] = await runCallback(done =>
      storage.saveToStorage(false, done));
    assert.equal(initialSave, true, initialSaveError);
    assert.deepEqual(JSON.parse(JSON.stringify(storage.getVerifiedAuthority().data.medicalRecords)), [medicalRecord]);
    assert.deepEqual(JSON.parse(env.local.get('meow_pantry_local_state')).medicalRecords, [medicalRecord]);
    window.MeowPantry.UI.renderSettingsView();
    assert.equal(window.document.getElementById('settingsBackupNowBtn'), null,
      'compatibility JSON has no settings export entry');
    assert.equal(window.document.getElementById('settingsLightBackupBtn'), null,
      'lightweight JSON has no settings export entry');
    assert.equal(window.document.getElementById('exportJsonBtn'), null,
      'compatibility JSON has no duplicate export entry');
    let download;
    storage.triggerFileDownload = (name, blob) => {
      download = {name, blob};
      return true;
    };
    const [legacyJsonExported, legacyJsonError] = await runCallback(done =>
      storage.exportJsonBackup(done));
    assert.equal(legacyJsonExported, false);
    assert.match(legacyJsonError, /此兼容 JSON 格式不含附件文件/);
    assert.equal(download, undefined, 'legacy JSON export must not silently omit linked attachments');
    const decode = window.HTMLImageElement.prototype.decode;
    window.HTMLImageElement.prototype.decode = async function () { throw new Error('injected decode failure'); };
    let undecodableZip;
    try {
      undecodableZip = await runCallback(done => storage.exportZipBackup(done));
    } finally {
      window.HTMLImageElement.prototype.decode = decode;
    }
    assert.equal(undecodableZip[0], false, 'a ZIP whose photos cannot decode would be rejected on import');
    assert.match(undecodableZip[1], /照片无法解码/);
    assert.equal(download, undefined, 'an unrestorable ZIP must not be offered for download');
    const [zipHandedOff, zipToken, zipError] = await runCallback(done => storage.exportZipBackup(done));
    assert.equal(zipHandedOff, true, zipError);
    assert.match(download.name, /\.zip$/);
    assert.equal(download.blob.type, 'application/zip');
    const exportedZip = download.blob;
    const {createBackupZip, readBackupZip} = await import('../js/backup-archive.mjs');
    const parsedZip = await readBackupZip(download.blob);
    assert.equal(parsedZip.manifest.backupType, 'complete');
    assert.ok(parsedZip.files.has('data/state.json'));
    assert.ok([...parsedZip.files.keys()].some(path => path.startsWith('files/photos/')));
    const zipPhotoPaths = [...parsedZip.files.keys()].filter(path => path.startsWith('files/photos/photo_'));
    assert.equal(zipPhotoPaths.length, 1, 'repeated photo references are stored as one ZIP resource');
    assert.ok(parsedZip.files.has('files/attachments/' + attachmentId + '.bin'));
    assert.ok(parsedZip.files.has('files/attachments/' + profileAttachmentId + '.bin'));
    const zipState = JSON.parse(await parsedZip.files.get('data/state.json').blob.text());
    assert.equal(zipState.backupFormatVersion, 2);
    assert.equal(zipState.photoFiles.length, 2);
    assert.equal(zipState.photoFiles[0].path, zipState.photoFiles[1].path);
    assert.deepEqual(zipState.cats.map(cat => [cat.id, cat.photoAttachmentId]), [[catId, profileAttachmentId]]);
    assert.deepEqual(zipState.weightRecords.map(row => [row.id, row.catId, row.weightKg]),
      [['virtual-weight-record', catId, 4.25]]);
    assert.deepEqual(zipState.medicalRecords, [medicalRecord]);

    const beforeInvalidCommit = storage.getVerifiedAuthority().commitId;
    const rejectedArchive = await storage.validateAndParseArchive(
      download.blob.slice(0, download.blob.size - 1));
    assert.equal(rejectedArchive.ok, false);
    assert.match(rejectedArchive.error, /ZIP 备份校验失败/);
    assert.match(rejectedArchive.error, /没有下载完整/);
    assert.doesNotMatch(rejectedArchive.error, /[A-Za-z]{4,}/, 'archive reader messages are shown in Chinese');
    assert.equal(storage.getVerifiedAuthority().commitId, beforeInvalidCommit);
    assert.equal((await storage.getPreparedRestoreJobs()).length, 0,
      'invalid archives do not leave an owned restore task behind');
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll())).length, 0);

    // Restore reads photos and attachments back from staging and re-hashes them before use.
    const tamperedCheck = await storage.validateAndParseArchive(download.blob);
    assert.equal(tamperedCheck.ok, true, tamperedCheck.error);
    let tamperedParts = 0;
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction('restoreParts', 'readwrite');
      const request = tx.objectStore('restoreParts').openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const part = cursor.value;
        if (part.jobId === tamperedCheck.restoreJobId && part.path.startsWith('files/photos/')) {
          tamperedParts += 1;
          cursor.update({...part, blob: new window.Blob([new Uint8Array(part.byteSize)], {type: part.mimeType})});
        }
        cursor.continue();
      };
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    assert.ok(tamperedParts > 0);
    const beforeTamperedRestore = storage.getVerifiedAuthority().commitId;
    const [tamperedRestored, tamperedError] = await runCallback(done =>
      storage.applyBackupData(tamperedCheck, false, done, storage.captureConfirmation()));
    assert.equal(tamperedRestored, false, 'a staged copy that no longer matches its hash is never published');
    assert.match(tamperedError, /暂存的备份文件已损坏/);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeTamperedRestore);
    assert.equal(await storage.discardRestoreJob(tamperedCheck.restoreJobId), true);

    const addPart = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'restoreParts') throw new window.DOMException('Injected quota failure', 'QuotaExceededError');
      return addPart.apply(this, args);
    };
    let quotaCheck;
    try { quotaCheck = await storage.validateAndParseArchive(download.blob); }
    finally { IDBObjectStore.prototype.add = addPart; }
    assert.equal(quotaCheck.ok, false);
    assert.match(quotaCheck.error, /存储空间不足/);
    assert.equal((await storage.getPreparedRestoreJobs()).length, 0, 'a staging failure leaves no restore task');
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll())).length, 0);

    const [confirmed, confirmationError] = await runCallback(done =>
      storage.confirmBackupExport(zipToken, done));
    assert.equal(confirmed, true, confirmationError);
    assert.ok(window.MeowPantry.state.settings.lastCompleteBackupAt);
    const beforeRestoreCommit = storage.getVerifiedAuthority().commitId;
    const validated = await storage.validateAndParseArchive(download.blob);
    assert.equal(validated.ok, true, validated.error);
    assert.equal(validated.canRestore, true);
    assert.equal(validated.archiveType, 'complete-zip');
    assert.equal(validated.archiveAttachments, 2);
    assert.notEqual(storage.getVerifiedAuthority().commitId, '');
    assert.equal(storage.getVerifiedAuthority().commitId, beforeRestoreCommit,
      'staging must not publish authority data');
    const pending = await storage.getPreparedRestoreJobs();
    assert.equal(pending.length, 1);
    const stagedParts = await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll());
    assert.equal(stagedParts.length, parsedZip.files.size);
    const photoCountBeforeRestore = (await requestValue(env.db, 'photos', 'readonly', store => store.getAll())).length;

    const beforeConfirmation = storage.captureConfirmation();
    const originalAdd = IDBObjectStore.prototype.add;
    let injectedRestoreFailure = false;
    IDBObjectStore.prototype.add = function (...args) {
      const request = originalAdd.apply(this, args);
      if (this.name === 'photos' && !injectedRestoreFailure) {
        injectedRestoreFailure = true;
        request.addEventListener('success', () => this.transaction.abort(), {once: true});
      }
      return request;
    };
    try {
      const [failedRestore] = await runCallback(done =>
        storage.applyBackupData(validated, false, done, beforeConfirmation));
      assert.equal(failedRestore, false, 'a failed resource write must not publish the restore');
    } finally {
      IDBObjectStore.prototype.add = originalAdd;
    }
    assert.equal(injectedRestoreFailure, true);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeRestoreCommit);
    assert.equal((await requestValue(env.db, 'restoreJobs', 'readonly', store =>
      store.get(validated.restoreJobId))).state, 'ready');
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll())).length,
      parsedZip.files.size, 'failed restore keeps only its owned staging parts for retry');

    const photoReadCounts = new Map();
    const attachmentReadCounts = new Map();
    const readPhotoForCount = storage.readPhoto;
    const readAttachmentForCount = storage.attachments.read;
    storage.readPhoto = id => {
      photoReadCounts.set(id, (photoReadCounts.get(id) || 0) + 1);
      return readPhotoForCount(id);
    };
    storage.attachments.read = id => {
      attachmentReadCounts.set(id, (attachmentReadCounts.get(id) || 0) + 1);
      return readAttachmentForCount(id);
    };
    let restored, restoreError;
    try {
      [restored, restoreError] = await runCallback(done =>
        storage.applyBackupData(validated, false, done, storage.captureConfirmation()));
    } finally {
      storage.readPhoto = readPhotoForCount;
      storage.attachments.read = readAttachmentForCount;
    }
    // One restore checks each current photo once, and each attachment at most three times: the comparison with
    // an existing copy, the pre-restore safety check (snapshot and current data together) and the final commit check.
    assert.ok(photoReadCounts.size > 0);
    assert.ok([...photoReadCounts.values()].every(count => count === 1),
      'each photo is read once per restore: ' + JSON.stringify([...photoReadCounts]));
    assert.ok(attachmentReadCounts.size > 0);
    assert.ok([...attachmentReadCounts.values()].every(count => count <= 3),
      'attachments are not re-hashed by every step: ' + JSON.stringify([...attachmentReadCounts]));
    assert.equal(restored, true, restoreError);
    assert.equal(storage.getVerifiedAuthority().status, 'protocol2-ready');
    const restoredSettings = window.MeowPantry.state.settings;
    assert.equal(restoredSettings.lastCompleteBackupAt, new Date(zipState.exportedAt).toISOString(),
      'after a restore the last backup is the restored file itself');
    assert.equal(restoredSettings.lastJsonExportAt, '', 'the replaced data\'s export time is not kept');
    assert.equal(restoredSettings.lastBackupDate,
      window.MeowPantry.Utils.getNowDateTimeStr(new Date(zipState.exportedAt)).slice(0, 10));
    assert.equal(storage.getVerifiedAuthority().operationalSettings.lastCompleteBackupAt,
      restoredSettings.lastCompleteBackupAt, 'the restored backup time is committed, not only in memory');
    const restoredItem = window.MeowPantry.state.items.find(row => row.id === backupItem.id);
    assert.ok(restoredItem && restoredItem.photoIds.length === 2);
    assert.equal(restoredItem.photoIds[0], restoredItem.photoIds[1],
      'repeated references restore to the same photo ID');
    const restoredPhoto = await storage.readPhoto(restoredItem.photoIds[0]);
    assert.equal(restoredPhoto.size, Buffer.from(photoDataUrl.split(',')[1], 'base64').length);
    assert.deepEqual(Array.from(restoredItem.attachmentIds), [attachmentId]);
    assert.equal(await (await storage.attachments.read(attachmentId)).blob.text(), attachmentText);
    assert.equal(window.MeowPantry.state.cats[0].photoAttachmentId, profileAttachmentId);
    assert.deepEqual(JSON.parse(JSON.stringify(window.MeowPantry.state.medicalRecords)), [medicalRecord]);
    assert.deepEqual(Array.from(window.MeowPantry.state.weightRecords, row => [row.id, row.catId, row.weightKg]),
      [['virtual-weight-record', catId, 4.25]]);
    assert.equal(await (await storage.attachments.read(profileAttachmentId)).blob.text(), profilePhotoText);
    const photosAfterRestore = await requestValue(env.db, 'photos', 'readonly', store => store.getAll());
    assert.equal(photosAfterRestore.length, photoCountBeforeRestore + 1,
      'two references to one image add only one Blob to the source photo');
    const job = await requestValue(env.db, 'restoreJobs', 'readonly', store => store.get(validated.restoreJobId));
    assert.equal(job.state, 'committed');
    assert.equal(job.commitId, storage.getVerifiedAuthority().commitId);
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll())).length, 0,
      'publication atomically removes only the owned staged parts');

    const legacyState = structuredClone(zipState);
    legacyState.backupFormatVersion = 1;
    legacyState.photoFiles = legacyState.photoFiles.map((reference, index) => ({
      ...reference, path: 'files/photos/legacy_photo_' + String(index + 1).padStart(6, '0') + '.bin'
    }));
    const legacyPayloads = [{
      path: 'data/state.json',
      blob: new window.Blob([JSON.stringify(legacyState)], {type: 'application/json'}),
      mimeType: 'application/json',
      role: 'state'
    }];
    for (const [path, file] of parsedZip.files) {
      if (path === 'data/state.json' || file.metadata?.role === 'photo') continue;
      legacyPayloads.push({
        path, blob: file.blob, mimeType: file.mimeType,
        role: file.metadata?.role, id: file.metadata?.id, fileName: file.metadata?.fileName
      });
    }
    const originalPhoto = parsedZip.files.get(zipState.photoFiles[0].path);
    for (const reference of legacyState.photoFiles) {
      legacyPayloads.push({
        path: reference.path, blob: originalPhoto.blob, mimeType: originalPhoto.mimeType, role: 'photo'
      });
    }
    const legacyZip = await createBackupZip(legacyPayloads, {
      exportedAt: zipState.exportedAt, schemaVersion: zipState.schemaVersion
    });
    const photosBeforeLegacyImport = await requestValue(env.db, 'photos', 'readonly', store => store.getAll());
    const legacyValidated = await storage.validateAndParseArchive(legacyZip.blob);
    assert.equal(legacyValidated.ok, true, legacyValidated.error);
    const [legacyImported, legacyImportError] = await runCallback(done => storage.applyBackupData(
      legacyValidated, false, done, storage.captureConfirmation()));
    assert.equal(legacyImported, true, legacyImportError);
    const legacyRestoredItem = window.MeowPantry.state.items.find(row => row.id === backupItem.id);
    assert.equal(legacyRestoredItem.photoIds.length, 2);
    assert.equal(legacyRestoredItem.photoIds[0], legacyRestoredItem.photoIds[1],
      'legacy ZIPs with duplicate photo payloads import to one shared Blob');
    const photosAfterLegacyImport = await requestValue(env.db, 'photos', 'readonly', store => store.getAll());
    assert.equal(photosAfterLegacyImport.length, photosBeforeLegacyImport.length + 1,
      'legacy duplicate photo payloads are deduplicated during import');
    for (const id of legacyRestoredItem.photoIds) {
      assert.equal((await storage.readPhoto(id)).size,
        Buffer.from(photoDataUrl.split(',')[1], 'base64').length);
    }

    const preservedPhotoIds = window.MeowPantry.state.items.find(row => row.id === backupItem.id).photoIds.slice();
    const [lightHandedOff, lightToken] = await runCallback(done =>
      storage.exportLightweightJsonBackup(done));
    assert.equal(lightHandedOff, true);
    const lightJson = JSON.parse(download.blob);
    assert.equal(lightJson.backupType, 'lightweight');
    assert.equal(lightJson.items[0].images, undefined);
    assert.equal(lightJson.items[0].photoIds, undefined);
    assert.deepEqual(lightJson.omittedContent.attachments.slice().sort(), [attachmentId, profileAttachmentId].sort());
    assert.deepEqual(lightJson.cats.map(cat => [cat.id, cat.photoAttachmentId]), [[catId, profileAttachmentId]]);
    assert.deepEqual(lightJson.weightRecords.map(row => [row.id, row.catId, row.weightKg]),
      [['virtual-weight-record', catId, 4.25]]);
    assert.deepEqual(lightJson.medicalRecords, [medicalRecord]);
    const lightweight = storage.validateAndParseBackup(JSON.stringify(lightJson));
    assert.equal(lightweight.isLightweight, true);
    assert.deepEqual(Array.from(lightweight.omittedContent.photos, entry => entry.count),
      lightJson.omittedContent.photos.map(entry => entry.count),
      'the confirmation sheet can count the photos a lightweight backup leaves out');
    assert.ok(lightweight.omittedContent.photos.length > 0);
    assert.deepEqual(Array.from(lightweight.omittedContent.attachments).sort(),
      lightJson.omittedContent.attachments.slice().sort());
    assert.equal(lightweight.canRestore, false);
    assert.equal(lightweight.canMerge, true);
    const unsupportedLight = {...lightJson, backupFormatVersion: 2};
    assert.equal(storage.validateAndParseBackup(JSON.stringify(unsupportedLight)).ok, false,
      'an unknown lightweight format cannot fall back to a complete backup');
    for (const omittedContent of [
      {attachments: []},
      {attachments: [...lightJson.omittedContent.attachments, lightJson.omittedContent.attachments[0]]},
      {attachments: [...lightJson.omittedContent.attachments, 'unreferenced-id']}
    ]) {
      assert.equal(storage.validateAndParseBackup(JSON.stringify({...lightJson, omittedContent})).ok, false,
        'omitted attachment IDs must exactly match all referenced IDs');
    }
    const [overwriteAllowed, overwriteError] = await runCallback(done =>
      storage.applyBackupData(lightweight, false, done, storage.captureConfirmation()));
    assert.equal(overwriteAllowed, false);
    assert.match(overwriteError, /轻量 JSON/);
    const [merged, mergeError] = await runCallback(done =>
      storage.applyBackupData(lightweight, true, done, storage.captureConfirmation()));
    assert.equal(merged, true, mergeError);
    assert.deepEqual(window.MeowPantry.state.items.find(row => row.id === restoredItem.id).photoIds, preservedPhotoIds,
      'lightweight merge preserves existing local photos');
    assert.deepEqual(Array.from(window.MeowPantry.state.items.find(row => row.id === restoredItem.id).attachmentIds), [attachmentId],
      'lightweight merge preserves existing local attachments');
    assert.deepEqual(Array.from(window.MeowPantry.state.cats, cat => [cat.id, cat.photoAttachmentId]), [[catId, profileAttachmentId]],
      'lightweight merge preserves the cat profile photo reference');
    assert.deepEqual(Array.from(window.MeowPantry.state.weightRecords, row => row.id), ['virtual-weight-record']);

    const legacy = storage.validateAndParseBackup(JSON.stringify({
      version: 4, schemaVersion: 4, items: [], logs: [], stockHistory: [], settings: {}
    }));
    assert.equal(legacy.profileModulesPresent, false);
    assert.equal(await new Promise(resolve => storage.applyBackupData(
      legacy, true, resolve, storage.captureConfirmation())), true,
    'legacy backups without profile modules do not clear local cat data');
    assert.equal(window.MeowPantry.state.cats[0].id, catId);
    assert.equal(window.MeowPantry.state.weightRecords[0].id, 'virtual-weight-record');
    assert.equal(window.MeowPantry.state.medicalRecords[0].id, medicalRecord.id);
    const [legacyRestored, legacyError] = await runCallback(done =>
      storage.applyBackupData(legacy, false, done, storage.captureConfirmation()));
    assert.equal(legacyRestored, true, legacyError);
    assert.equal(window.MeowPantry.state.medicalRecords[0].id, medicalRecord.id,
      'overwriting with an older backup preserves the absent medical module');
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);

    for (const invalid of [
      {catId: 'missing-cat'}, {weightRecordId: 'missing-weight'},
      {visitType: 'follow_up'}, {recoveryStatus: 'recovered'}, {insuranceStatus: 'pending'},
      {currency: 'USD'}, {reminderDays: 2}, {reminderCompleted: null}, {totalCost: ''},
      {attachmentIds: ['invalid attachment id']}
    ]) {
      const bad = JSON.parse(JSON.stringify(lightJson));
      Object.assign(bad.medicalRecords[0], invalid);
      const badResult = storage.validateAndParseBackup(JSON.stringify(bad));
      assert.equal(!badResult.ok || !badResult.canMerge, true,
        'invalid medical record must not be importable: ' + JSON.stringify(invalid));
    }
    const wrongCatWeight = JSON.parse(JSON.stringify(lightJson));
    wrongCatWeight.cats.push({id: 'other-cat', name: '另一只虚构猫'});
    wrongCatWeight.weightRecords.push({id: 'other-weight', catId: 'other-cat',
      date: '2025-01-02', weightKg: 4});
    wrongCatWeight.medicalRecords[0].weightRecordId = 'other-weight';
    assert.equal(storage.validateAndParseBackup(JSON.stringify(wrongCatWeight)).canMerge, false,
      'weight references must belong to the same cat');
    const missingAttachments = JSON.parse(JSON.stringify(lightJson));
    missingAttachments.medicalRecords[0].id = 'another-medical-record';
    missingAttachments.medicalRecords[0].attachmentIds = [storage.attachments.createId()];
    assert.equal(storage.validateAndParseBackup(JSON.stringify(missingAttachments)).ok, false,
      'an undeclared missing medical attachment is rejected before planning');
    missingAttachments.omittedContent.attachments.push(missingAttachments.medicalRecords[0].attachmentIds[0]);
    missingAttachments.medicalRecords[0]._mpUnrestoredAttachments = [
      {id: missingAttachments.medicalRecords[0].attachmentIds[0], evidence: 'a'.repeat(64)}
    ];
    const missingAttachmentBackup = storage.validateAndParseBackup(JSON.stringify(missingAttachments));
    assert.equal(missingAttachmentBackup.canMerge, true);
    assert.equal(missingAttachmentBackup.medicalRecords[0]._mpUnrestoredAttachments, undefined,
      'untrusted backup flags are discarded');
    const [missingMerged, missingError] = await runCallback(done => storage.applyBackupData(
      missingAttachmentBackup, true, done, storage.captureConfirmation()));
    assert.equal(missingMerged, true, missingError);
    const missingRow = window.MeowPantry.state.medicalRecords.find(row => row.id === 'another-medical-record');
    assert.equal(missingRow.attachmentIds[0], missingAttachments.medicalRecords[0].attachmentIds[0]);
    assert.notEqual(missingRow._mpUnrestoredAttachments[0].evidence, 'a'.repeat(64));
    assert.deepEqual(Array.from(await storage.getUnrestoredMedicalAttachments(), row => row.attachmentId),
      [missingRow.attachmentIds[0]]);
    const [incompleteZip, incompleteZipError] = await runCallback(done => storage.exportZipBackup(done));
    assert.equal(incompleteZip, false);
    assert.match(incompleteZipError, /附件未恢复/);
    const confirmationToken = {...storage.captureConfirmation(), kind: 'complete', generatedAt: new Date().toISOString()};
    const [incompleteConfirmed, incompleteConfirmError] = await runCallback(done =>
      storage.confirmBackupExport(confirmationToken, done));
    assert.equal(incompleteConfirmed, false);
    assert.match(incompleteConfirmError, /附件未恢复/);
    window.MeowPantry.UI.renderSettingsView();
    for (let i = 0; i < 100 && !window.document.getElementById('backupStatusIssue').textContent.includes('张就医照片未恢复'); i++) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    assert.match(window.document.getElementById('backupStatusIssue').textContent, /就医照片未恢复/);
    missingRow.notes = '缺失附件时仍可编辑';
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    assert.equal(window.MeowPantry.state.medicalRecords.some(row => row.id === missingRow.id), false,
      'undo restores the pre-merge snapshot');
    const attachmentCommit = storage.getVerifiedAuthority().commitId;
    const corruptId = storage.attachments.createId();
    const correctBlob = new window.Blob(['abcd'], {type: 'application/pdf'});
    await storage.attachments.add({id: corruptId, fileName: 'corrupt.pdf',
      mimeType: 'application/pdf', blob: correctBlob});
    const corruptRow = await requestValue(env.db, 'attachments', 'readonly', store => store.get(corruptId));
    corruptRow.blob = new window.Blob(['wxyz'], {type: 'application/pdf'});
    await requestValue(env.db, 'attachments', 'readwrite', store => store.put(corruptRow));
    await assert.rejects(storage.attachments.read(corruptId), error => error.code === 'digest-mismatch');
    missingAttachments.omittedContent.attachments.pop();
    missingAttachments.medicalRecords[0].attachmentIds = [corruptId];
    missingAttachments.omittedContent.attachments.push(corruptId);
    const corruptBackup = storage.validateAndParseBackup(JSON.stringify(missingAttachments));
    assert.equal((await runCallback(done => storage.applyBackupData(
      corruptBackup, true, done, storage.captureConfirmation())))[0], false);
    assert.equal(storage.getVerifiedAuthority().commitId, attachmentCommit,
      'a corrupt attachment cannot be treated as an omitted attachment');
    await requestValue(env.db, 'attachments', 'readwrite', store => store.delete(corruptId));
    const beforeInvalidMedical = storage.getVerifiedAuthority().commitId;
    window.MeowPantry.state.medicalRecords[0].weightRecordId = 'missing-weight';
    const [invalidSaved] = await runCallback(done => storage.saveToStorage(false, done));
    assert.equal(invalidSaved, false);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeInvalidMedical);
    window.MeowPantry.state.medicalRecords = [structuredClone(medicalRecord)];

    const conflicting = JSON.parse(JSON.stringify(lightJson));
    conflicting.medicalRecords[0].title = '另一版本';
    const conflictBackup = storage.validateAndParseBackup(JSON.stringify(conflicting));
    const beforeConflict = storage.getVerifiedAuthority().commitId;
    const [conflictMerged, conflictError] = await runCallback(done =>
      storage.applyBackupData(conflictBackup, true, done, storage.captureConfirmation()));
    assert.equal(conflictMerged, false);
    assert.match(conflictError, /就医记录.*冲突/);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeConflict);
    assert.equal(window.MeowPantry.state.medicalRecords[0].title, medicalRecord.title);

    const choiceConfirmation = storage.captureConfirmation();
    const inspection = storage.inspectMedicalMerge(conflictBackup, choiceConfirmation);
    assert.equal(inspection.conflicts.length, 1);
    assert.equal(inspection.conflicts[0].local.title, medicalRecord.title);
    assert.equal(inspection.conflicts[0].incoming.title, '另一版本');
    const [missingChoice] = await runCallback(done => storage.applyBackupData(conflictBackup, true, done,
      choiceConfirmation, {token: inspection.token, choices: []}));
    assert.equal(missingChoice, false);
    const [forgedChoice] = await runCallback(done => storage.applyBackupData(conflictBackup, true, done,
      choiceConfirmation, {token: {}, choices: [{id: medicalRecord.id, choice: 'incoming'}]}));
    assert.equal(forgedChoice, false);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeConflict);

    const UI = window.MeowPantry.UI;
    function askThroughRestoreUI(confirmation) {
      return new Promise(resolve => {
        UI.openConfirm('测试恢复', '请选择合并', '确认', function () {
          UI.applyBackupWithMedicalChoices(conflictBackup, true, (...result) => resolve(result), confirmation);
        });
        UI.consumePendingConfirm();
      });
    }
    // Storage never opens UI, even when called from inside a confirmation callback: without explicit choices a
    // conflicting merge is refused.
    const directMerge = new Promise(resolve => {
      UI.openConfirm('测试恢复', '请选择合并', '确认', function () {
        storage.applyBackupData(conflictBackup, true, (...result) => resolve(result), storage.captureConfirmation());
      });
      UI.consumePendingConfirm();
    });
    assert.equal(window.document.querySelector('section[aria-label="就医记录两版比较"]'), null);
    assert.equal((await directMerge)[0], false);
    const cancelConfirmation = storage.captureConfirmation();
    const cancelled = askThroughRestoreUI(cancelConfirmation);
    const comparison = window.document.querySelector('section[aria-label="就医记录两版比较"]');
    assert.ok(comparison);
    assert.match(comparison.textContent, /虚构复诊/);
    assert.match(comparison.textContent, /另一版本/);
    assert.equal(window.document.getElementById('confirmOkBtn').disabled, true);
    UI.closeConfirm();
    assert.deepEqual(await cancelled, [false, '']);
    assert.equal(storage.confirmationStillCurrent(cancelConfirmation), true,
      'cancelling the conflict dialog publishes neither a commit nor a snapshot');

    const chosen = askThroughRestoreUI(storage.captureConfirmation());
    const backupOption = window.document.querySelector('input[name="medicalMergeChoice"][value="incoming"]');
    backupOption.checked = true;
    backupOption.dispatchEvent(new window.Event('change', {bubbles: true}));
    assert.equal(window.document.getElementById('confirmOkBtn').disabled, false);
    UI.consumePendingConfirm();
    const [choseBackup, choiceError] = await chosen;
    assert.equal(choseBackup, true, choiceError);
    assert.equal(window.MeowPantry.state.medicalRecords[0].title, '另一版本');
    assert.equal(window.MeowPantry.state.medicalRecords[0].weightRecordId, 'virtual-weight-record');
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    assert.equal(window.MeowPantry.state.medicalRecords[0].title, medicalRecord.title);

    const localChoiceConfirmation = storage.captureConfirmation();
    const localInspection = storage.inspectMedicalMerge(conflictBackup, localChoiceConfirmation);
    const [choseLocal, localError] = await runCallback(done => storage.applyBackupData(
      conflictBackup, true, done, localChoiceConfirmation,
      {token: localInspection.token, choices: [{id: medicalRecord.id, choice: 'local'}]}));
    assert.equal(choseLocal, true, localError);
    assert.equal(window.MeowPantry.state.medicalRecords[0].title, medicalRecord.title);

    const staleConfirmation = storage.captureConfirmation();
    const staleInspection = storage.inspectMedicalMerge(conflictBackup, staleConfirmation);
    window.MeowPantry.state.medicalRecords[0].notes = '选择后发生的本地修改';
    const [staleChoice] = await runCallback(done => storage.applyBackupData(
      conflictBackup, true, done, staleConfirmation,
      {token: staleInspection.token, choices: [{id: medicalRecord.id, choice: 'incoming'}]}));
    assert.equal(staleChoice, false);
    assert.equal(window.MeowPantry.state.medicalRecords[0].notes, '选择后发生的本地修改');
    window.MeowPantry.state.medicalRecords[0].notes = medicalRecord.notes;
    const staleDialogConfirmation = storage.captureConfirmation();
    const staleDialog = askThroughRestoreUI(staleDialogConfirmation);
    window.MeowPantry.state.medicalRecords[0].notes = '对话框打开后修改';
    const staleDialogOption = window.document.querySelector('input[name="medicalMergeChoice"][value="incoming"]');
    staleDialogOption.checked = true;
    staleDialogOption.dispatchEvent(new window.Event('change', {bubbles: true}));
    UI.consumePendingConfirm();
    const [staleDialogOk, staleDialogError] = await staleDialog;
    assert.equal(staleDialogOk, false);
    assert.match(staleDialogError, /本地数据已变化/);
    assert.equal(window.MeowPantry.state.medicalRecords[0].notes, '对话框打开后修改');
    window.MeowPantry.state.medicalRecords[0].notes = medicalRecord.notes;

    const weightBackup = JSON.parse(JSON.stringify(conflicting));
    weightBackup.weightRecords.push({id: 'backup-weight', catId, date: '2025-01-02', weightKg: 4.1});
    weightBackup.medicalRecords[0].weightRecordId = 'backup-weight';
    const weightValidated = storage.validateAndParseBackup(JSON.stringify(weightBackup));
    const weightConfirmation = storage.captureConfirmation();
    const weightInspection = storage.inspectMedicalMerge(weightValidated, weightConfirmation);
    const [weightMerged, weightError] = await runCallback(done => storage.applyBackupData(
      weightValidated, true, done, weightConfirmation,
      {token: weightInspection.token, choices: [{id: medicalRecord.id, choice: 'incoming'}]}));
    assert.equal(weightMerged, true, weightError);
    assert.equal(window.MeowPantry.state.medicalRecords[0].weightRecordId, 'backup-weight');
    assert.equal(window.MeowPantry.state.weightRecords.find(row => row.id === 'backup-weight').catId, catId);
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    assert.equal(window.MeowPantry.state.medicalRecords[0].weightRecordId, 'virtual-weight-record');

    const secondMedical = {...medicalRecord, id: 'second-medical-record', title: '第二条本地记录',
      attachmentIds: []};
    window.MeowPantry.state.medicalRecords.push(structuredClone(secondMedical));
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);
    const multiBackup = JSON.parse(JSON.stringify(conflicting));
    multiBackup.medicalRecords.push({...secondMedical, title: '第二条备份记录'});
    const multiValidated = storage.validateAndParseBackup(JSON.stringify(multiBackup));
    const multiConfirmation = storage.captureConfirmation();
    const multiInspection = storage.inspectMedicalMerge(multiValidated, multiConfirmation);
    assert.equal(multiInspection.conflicts.length, 2);
    const [duplicateChoices] = await runCallback(done => storage.applyBackupData(
      multiValidated, true, done, multiConfirmation, {token: multiInspection.token, choices: [
        {id: medicalRecord.id, choice: 'local'}, {id: medicalRecord.id, choice: 'incoming'}
      ]}));
    assert.equal(duplicateChoices, false);
    const multiResult = new Promise(resolve => {
      UI.openConfirm('测试恢复', '请选择合并', '确认', function () {
        UI.applyBackupWithMedicalChoices(multiValidated, true, (...result) => resolve(result), multiConfirmation);
      });
      UI.consumePendingConfirm();
    });
    const localOption = window.document.querySelector('input[name="medicalMergeChoice"][value="local"]');
    localOption.checked = true;
    localOption.dispatchEvent(new window.Event('change', {bubbles: true}));
    UI.consumePendingConfirm();
    assert.match(window.document.getElementById('confirmTitle').textContent, /2\/2/);
    assert.equal(window.document.getElementById('confirmOkBtn').disabled, true);
    const secondOption = window.document.querySelector('input[name="medicalMergeChoice"][value="incoming"]');
    secondOption.checked = true;
    secondOption.dispatchEvent(new window.Event('change', {bubbles: true}));
    UI.consumePendingConfirm();
    const [multiOk, multiError] = await multiResult;
    assert.equal(multiOk, true, multiError);
    assert.deepEqual(Array.from(window.MeowPantry.state.medicalRecords, row => row.title),
      [medicalRecord.title, '第二条备份记录']);
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    assert.deepEqual(Array.from(window.MeowPantry.state.medicalRecords, row => row.title),
      [medicalRecord.title, secondMedical.title]);
    window.MeowPantry.state.medicalRecords.pop();
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);

    const zipMerge = await storage.validateAndParseArchive(exportedZip);
    assert.equal(zipMerge.ok, true, zipMerge.error);
    const zipConfirmation = storage.captureConfirmation();
    const zipInspection = storage.inspectMedicalMerge(zipMerge, zipConfirmation);
    assert.equal(zipInspection.conflicts.length, 1);
    assert.equal(zipInspection.conflicts[0].incomingAttachments[0].id, profileAttachmentId);
    const zipChoice = new Promise(resolve => {
      UI.openConfirm('测试 ZIP 恢复', '请选择合并', '确认', function () {
        UI.applyBackupWithMedicalChoices(zipMerge, true, (...result) => resolve(result), zipConfirmation);
      });
      UI.consumePendingConfirm();
    });
    const zipOption = window.document.querySelector('input[name="medicalMergeChoice"][value="incoming"]');
    assert.equal(zipOption.disabled, true);
    for (let i = 0; i < 100 && zipOption.disabled; i++) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    assert.equal(zipOption.disabled, false);
    assert.match(window.document.querySelector('section[aria-label="就医记录两版比较"]').textContent,
      /ZIP 附件清单/);
    assert.match(window.document.querySelector('section[aria-label="就医记录两版比较"]').textContent,
      /本地附件核验结果/);
    zipOption.checked = true;
    zipOption.dispatchEvent(new window.Event('change', {bubbles: true}));
    UI.consumePendingConfirm();
    const [zipMerged, zipMergeError] = await zipChoice;
    assert.equal(zipMerged, true, zipMergeError);
    assert.deepEqual(Array.from(window.MeowPantry.state.medicalRecords[0].attachmentIds), [profileAttachmentId]);

    const emptyMedical = storage.validateAndParseBackup(JSON.stringify({
      version: 4, schemaVersion: 4, items: [], logs: [], stockHistory: [], settings: {},
      cats: window.MeowPantry.state.cats, weightRecords: window.MeowPantry.state.weightRecords, medicalRecords: []
    }));
    assert.equal(emptyMedical.medicalRecordsPresent, true);
    const [emptyRestored, emptyError] = await runCallback(done =>
      storage.applyBackupData(emptyMedical, false, done, storage.captureConfirmation()));
    assert.equal(emptyRestored, true, emptyError);
    assert.equal(window.MeowPantry.state.medicalRecords.length, 0);
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    assert.deepEqual(JSON.parse(JSON.stringify(window.MeowPantry.state.medicalRecords)), [medicalRecord]);

    const otherCat = storage.validateAndParseBackup(JSON.stringify({
      version: 4, schemaVersion: 4, items: [], logs: [], stockHistory: [], settings: {},
      cats: [{id: 'different-virtual-cat', name: '另一只虚构猫'}], weightRecords: []
    }));
    assert.equal(otherCat.ok, true, otherCat.error);
    const [differentCatMerged, differentCatError] = await runCallback(done =>
      storage.applyBackupData(otherCat, true, done, storage.captureConfirmation()));
    assert.equal(differentCatMerged, false);
    assert.match(differentCatError, /猫咪 ID 不同/);
    assert.deepEqual(Array.from(window.MeowPantry.state.cats, cat => cat.id), [catId]);
    const detachedProfilePhoto = storage.validateAndParseBackup(JSON.stringify({
      version: 4, schemaVersion: 4, items: [], logs: [], stockHistory: [], settings: {},
      cats: [{id: catId, name: '虚构测试猫', photoAttachmentId: profileAttachmentId, attachmentIds: []}],
      weightRecords: []
    }));
    assert.equal(detachedProfilePhoto.canRestore, false,
      'a cat photo reference must be backed by the cat attachment list');
    const [staleLightConfirmed, staleLightError] = await runCallback(done =>
      storage.confirmBackupExport(lightToken, done));
    assert.equal(staleLightConfirmed, false);
    assert.match(staleLightError, /数据已在导出后发生变化/);
    assert.equal(window.MeowPantry.state.settings.lastLightweightBackupAt, '');
    const [, freshLightToken] = await runCallback(done =>
      storage.exportLightweightJsonBackup(done));
    const [lightConfirmed, lightConfirmError] = await runCallback(done =>
      storage.confirmBackupExport(freshLightToken, done));
    assert.equal(lightConfirmed, true, lightConfirmError);
    assert.ok(window.MeowPantry.state.settings.lastLightweightBackupAt);

    const interruptedJobs = ['interrupted_restore_a', 'interrupted_restore_b'];
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction(['restoreJobs', 'restoreParts'], 'readwrite');
      interruptedJobs.forEach((jobId, index) => {
        tx.objectStore('restoreJobs').add({jobId, state: 'validating', createdAt: 'test'});
        tx.objectStore('restoreParts').add({
          jobId,
          partNo: 0,
          path: 'data/state.json',
          blob: new window.Blob(['unpublished test part']),
          byteSize: 20
        });
      });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    const interrupted = await storage.getPreparedRestoreJobs();
    assert.deepEqual(interrupted.map(job => job.jobId).sort(), interruptedJobs);
    assert.equal(interrupted.every(job => job.state === 'validating'), true);
    await storage.discardRestoreJob(interruptedJobs[0]);
    assert.equal(await requestValue(env.db, 'restoreJobs', 'readonly', store =>
      store.get(interruptedJobs[0])), undefined);
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll()))
      .every(part => part.jobId === interruptedJobs[1]), true,
    "discarding one interrupted task must not remove another task's parts");
    await storage.discardRestoreJob(interruptedJobs[1]);

    const ownedStaging = await storage.validateAndParseArchive(exportedZip);
    assert.equal(ownedStaging.ok, true, ownedStaging.error);
    await new Promise((resolve, reject) => {
      const tx = env.db.transaction(['restoreJobs', 'restoreParts'], 'readwrite');
      tx.objectStore('restoreJobs').add({jobId: 'orphan_restore', state: 'ready', createdAt: 'test'});
      tx.objectStore('restoreParts').add({
        jobId: 'orphan_restore', partNo: 0, path: 'data/state.json',
        blob: new window.Blob(['orphaned test part']), byteSize: 18
      });
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    assert.equal(await storage.sweepOrphanRestoreJobs(), 1, 'only the job with no live owner is swept');
    assert.deepEqual(Array.from(await storage.getPreparedRestoreJobs(), job => job.jobId), [ownedStaging.restoreJobId],
      "a page's own staged restore survives the sweep");
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll()))
      .some(part => part.jobId === 'orphan_restore'), false);
    assert.equal(await storage.discardRestoreJob(ownedStaging.restoreJobId), true);
    assert.equal((await storage.getPreparedRestoreJobs()).length, 0);

    // ZIP export from the Settings button: progress sheet, then "稍后确认" leaves a confirm entry in the card.
    const waitUntil = async (check, label) => {
      const deadline = Date.now() + 10000;
      while (!check()) {
        if (Date.now() > deadline) throw new Error('Timed out waiting for ' + label);
        await new Promise(resolve => setTimeout(resolve, 5));
      }
    };
    const doc = window.document;
    const exportPhases = new Set();
    const setListener = storage.setRestoreProgressListener;
    storage.setRestoreProgressListener = listener => setListener(listener && (progress => {
      exportPhases.add(progress.phase);
      listener(progress);
    }));
    window.MeowPantry.UI.switchTab('settings');
    const zipConfirmOpen = () => !doc.getElementById('confirmModalBackdrop').classList.contains('hidden-view') &&
      doc.getElementById('confirmTitle').textContent === '备份文件存好了吗？';
    try {
      doc.getElementById('settingsZipBackupBtn').click();
      assert.equal(doc.getElementById('restoreProgressTitle').textContent, '正在生成备份');
      await waitUntil(zipConfirmOpen, 'ZIP export confirmation');
    } finally {
      storage.setRestoreProgressListener = setListener;
    }
    assert.ok(exportPhases.has('export-check') && exportPhases.has('export-pack'),
      'ZIP export reports photo checks and packing');
    assert.ok(doc.getElementById('restoreProgressBackdrop').classList.contains('hidden-view'));
    assert.match(doc.getElementById('confirmFacts').textContent, /^文件名meow-pantry-complete-\d{8}-\d{6}\.zip文件大小[\d.]+ [KM]B$/,
      'the confirmation shows the full file name in local time and the size');
    const backupAtBeforeLater = window.MeowPantry.state.settings.lastCompleteBackupAt;
    doc.getElementById('confirmCancelBtn').click();
    assert.equal(window.MeowPantry.state.settings.lastCompleteBackupAt, backupAtBeforeLater);
    assert.ok(!doc.getElementById('pendingBackupNotice').classList.contains('hidden-view'),
      'choosing later keeps a confirm entry in the backup card');
    assert.match(doc.getElementById('pendingBackupText').textContent, /ZIP 完整备份/);
    doc.getElementById('confirmPendingBackupBtn').click();
    await waitUntil(() => doc.getElementById('pendingBackupNotice').classList.contains('hidden-view'),
      'late backup confirmation');
    assert.notEqual(window.MeowPantry.state.settings.lastCompleteBackupAt, backupAtBeforeLater,
      'the late confirmation records the backup');

    doc.getElementById('settingsZipBackupBtn').click();
    await waitUntil(zipConfirmOpen, 'second ZIP export confirmation');
    doc.getElementById('confirmCancelBtn').click();
    assert.ok(!doc.getElementById('pendingBackupNotice').classList.contains('hidden-view'));
    window.MeowPantry.state.settings.warnDays = window.MeowPantry.state.settings.warnDays === 30 ? 60 : 30;
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);
    window.MeowPantry.UI.renderSettingsView();
    assert.ok(doc.getElementById('pendingBackupNotice').classList.contains('hidden-view'),
      'an export taken before later changes can no longer be confirmed');
    assert.equal(window.MeowPantry.UI.pendingBackupExport, null);

    const attachmentMeta = await storage.attachments.readMeta(attachmentId);
    assert.equal(attachmentMeta.blob, undefined, 'metadata reads do not hand out the file');
    assert.equal(attachmentMeta.byteSize, attachmentBlob.size);
    await assert.rejects(storage.attachments.readMeta('missing-attachment-id'), {code: 'not-found'});

    const usage = await storage.getStorageUsage();
    assert.ok(usage.photoBytes >= restoredPhoto.size);
    assert.equal(usage.attachmentBytes, attachmentBlob.size + profilePhotoBlob.size);
    assert.equal(usage.attachmentCount, 2);
    assert.ok(usage.businessBytesEstimate > 0);

    const collisionId = storage.attachments.createId();
    const archiveAttachment = 'archive-content';
    const localAttachment = 'changed-content';
    await storage.attachments.stage({
      id: collisionId, fileName: 'medical.txt', mimeType: 'text/plain',
      blob: new window.Blob([archiveAttachment], {type: 'text/plain'})
    });
    const collisionRecord = {...secondMedical, id: 'collision-medical', attachmentIds: []};
    window.MeowPantry.state.medicalRecords.push(collisionRecord);
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);
    collisionRecord.attachmentIds = [collisionId];
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);
    assert.equal((await runCallback(done => storage.exportZipBackup(done)))[0], true);
    const collisionArchive = download.blob;
    const collisionRow = await requestValue(env.db, 'attachments', 'readonly', store => store.get(collisionId));
    collisionRow.blob = new window.Blob([localAttachment], {type: 'text/plain'});
    collisionRow.byteSize = collisionRow.blob.size;
    collisionRow.sha256 = createHash('sha256').update(localAttachment).digest('hex');
    await requestValue(env.db, 'attachments', 'readwrite', store => store.put(collisionRow));
    const collisionValidated = await storage.validateAndParseArchive(collisionArchive);
    assert.equal(collisionValidated.ok, true, collisionValidated.error);
    const collisionConfirmation = storage.captureConfirmation();
    const collisionPlan = storage.inspectMedicalMerge(collisionValidated, collisionConfirmation);
    assert.ok(collisionPlan.conflicts.some(row => row.id === collisionRecord.id));
    const [collisionMerged, collisionError] = await runCallback(done => storage.applyBackupData(
      collisionValidated, true, done, collisionConfirmation, {token: collisionPlan.token,
        choices: collisionPlan.conflicts.map(row => ({id: row.id,
          choice: row.id === collisionRecord.id ? 'incoming' : 'local'}))}));
    assert.equal(collisionMerged, true, collisionError);
    const restoredAttachmentId = window.MeowPantry.state.medicalRecords.find(row => row.id === collisionRecord.id).attachmentIds[0];
    assert.notEqual(restoredAttachmentId, collisionId);
    assert.equal(await (await storage.attachments.read(restoredAttachmentId)).blob.text(), archiveAttachment);
    assert.equal(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)), true);
    assert.equal(window.MeowPantry.state.medicalRecords.find(row => row.id === collisionRecord.id).attachmentIds[0],
      collisionId);
    assert.equal(await (await storage.attachments.read(collisionId)).blob.text(), localAttachment);
    window.MeowPantry.state.medicalRecords = window.MeowPantry.state.medicalRecords.filter(row => row.id !== collisionRecord.id);
    assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], true);

    const reopened = await boot(env, true);
    try {
      assert.equal(reopened.MeowPantry.Storage.canMutate(), true);
      assert.deepEqual(JSON.parse(JSON.stringify(reopened.MeowPantry.state.medicalRecords)), [medicalRecord],
        'medical data survives an independent authority read');
      const newStorage = reopened.MeowPantry.Storage;
      reopened.MeowPantry.state.medicalRecords[0].title = '较新的就医记录';
      const [newSaved, newSaveError] = await runCallback(done => newStorage.saveToStorage(false, done));
      assert.equal(newSaved, true, newSaveError);
      window.MeowPantry.state.medicalRecords[0].title = '旧页面内容';
      assert.equal((await runCallback(done => storage.saveToStorage(false, done)))[0], false);
      assert.equal(newStorage.getVerifiedAuthority().data.medicalRecords[0].title, '较新的就医记录',
        'a stale page cannot overwrite the medical commit');
      const beforeFailedMedical = newStorage.getVerifiedAuthority().commitId;
      reopened.MeowPantry.state.medicalRecords[0].title = '不能发布的修改';
      const originalMedicalAdd = IDBObjectStore.prototype.add;
      let injectedMedicalFailure = false;
      IDBObjectStore.prototype.add = function (...args) {
        const request = originalMedicalAdd.apply(this, args);
        if (this.name === 'kv' && String(args[1]).startsWith('mp2/segment/') && !injectedMedicalFailure) {
          injectedMedicalFailure = true;
          request.addEventListener('success', () => this.transaction.abort(), {once: true});
        }
        return request;
      };
      try {
        assert.equal((await runCallback(done => newStorage.saveToStorage(false, done)))[0], false);
      } finally {
        IDBObjectStore.prototype.add = originalMedicalAdd;
      }
      assert.equal(injectedMedicalFailure, true);
      assert.equal(newStorage.getVerifiedAuthority().commitId, beforeFailedMedical);
      const afterFailure = await boot(env, true);
      try {
        assert.equal(afterFailure.MeowPantry.state.medicalRecords[0].title, '较新的就医记录',
          'aborted publication leaves the previous medical authority intact');
      } finally {
        afterFailure.close();
      }
    } finally {
      reopened.close();
    }
    console.log('PASS ZIP backup staging, atomic restore, lightweight merge, export confirmation, and capacity accounting');
  } finally {
    window.close();
    env.db.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
