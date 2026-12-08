const assert = require('node:assert/strict');
const {IDBFactory, IDBKeyRange, IDBObjectStore} = require('fake-indexeddb');
const {createHash} = require('node:crypto');
const {URL} = require('node:url');
const {TextDecoder, TextEncoder} = require('node:util');
const {setup, boot} = require('./photo-protection.cjs');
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
        readBackupZip: async blob => {
          const parsed = await archive.readBackupZip(blob);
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
    backupItem.images = [photoDataUrl];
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
    const [initialSave, initialSaveError] = await runCallback(done =>
      storage.saveToStorage(false, done));
    assert.equal(initialSave, true, initialSaveError);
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
    const [zipHandedOff, zipToken, zipError] = await runCallback(done => storage.exportZipBackup(done));
    assert.equal(zipHandedOff, true, zipError);
    assert.match(download.name, /\.zip$/);
    assert.equal(download.blob.type, 'application/zip');
    const {readBackupZip} = await import('../js/backup-archive.mjs');
    const parsedZip = await readBackupZip(download.blob);
    assert.equal(parsedZip.manifest.backupType, 'complete');
    assert.ok(parsedZip.files.has('data/state.json'));
    assert.ok([...parsedZip.files.keys()].some(path => path.startsWith('files/photos/')));
    assert.ok(parsedZip.files.has('files/attachments/' + attachmentId + '.bin'));

    const beforeInvalidCommit = storage.getVerifiedAuthority().commitId;
    const rejectedArchive = await storage.validateAndParseArchive(
      download.blob.slice(0, download.blob.size - 1));
    assert.equal(rejectedArchive.ok, false);
    assert.match(rejectedArchive.error, /ZIP 备份校验失败/);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeInvalidCommit);
    assert.equal((await storage.getPreparedRestoreJobs()).length, 0,
      'invalid archives do not leave an owned restore task behind');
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
    assert.equal(validated.archiveAttachments, 1);
    assert.notEqual(storage.getVerifiedAuthority().commitId, '');
    assert.equal(storage.getVerifiedAuthority().commitId, beforeRestoreCommit,
      'staging must not publish authority data');
    const pending = await storage.getPreparedRestoreJobs();
    assert.equal(pending.length, 1);
    const stagedParts = await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll());
    assert.equal(stagedParts.length, parsedZip.files.size);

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

    const [restored, restoreError] = await runCallback(done =>
      storage.applyBackupData(validated, false, done, storage.captureConfirmation()));
    assert.equal(restored, true, restoreError);
    assert.equal(storage.getVerifiedAuthority().status, 'protocol2-ready');
    const restoredItem = window.MeowPantry.state.items.find(row => row.id === backupItem.id);
    assert.ok(restoredItem && restoredItem.photoIds.length === 1);
    const restoredPhoto = await storage.readPhoto(restoredItem.photoIds[0]);
    assert.equal(restoredPhoto.size, Buffer.from(photoDataUrl.split(',')[1], 'base64').length);
    assert.deepEqual(Array.from(restoredItem.attachmentIds), [attachmentId]);
    assert.equal(await (await storage.attachments.read(attachmentId)).blob.text(), attachmentText);
    const job = await requestValue(env.db, 'restoreJobs', 'readonly', store => store.get(validated.restoreJobId));
    assert.equal(job.state, 'committed');
    assert.equal(job.commitId, storage.getVerifiedAuthority().commitId);
    assert.equal((await requestValue(env.db, 'restoreParts', 'readonly', store => store.getAll())).length, 0,
      'publication atomically removes only the owned staged parts');

    const preservedPhotoIds = restoredItem.photoIds.slice();
    const [lightHandedOff, lightToken] = await runCallback(done =>
      storage.exportLightweightJsonBackup(done));
    assert.equal(lightHandedOff, true);
    const lightJson = JSON.parse(download.blob);
    assert.equal(lightJson.backupType, 'lightweight');
    assert.equal(lightJson.items[0].images, undefined);
    assert.equal(lightJson.items[0].photoIds, undefined);
    assert.deepEqual(lightJson.omittedContent.attachments, [attachmentId]);
    const lightweight = storage.validateAndParseBackup(JSON.stringify(lightJson));
    assert.equal(lightweight.isLightweight, true);
    assert.equal(lightweight.canRestore, false);
    assert.equal(lightweight.canMerge, true);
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

    const usage = await storage.getStorageUsage();
    assert.ok(usage.photoBytes >= restoredPhoto.size);
    assert.equal(usage.attachmentBytes, attachmentBlob.size);
    assert.equal(usage.attachmentCount, 1);
    assert.ok(usage.businessBytesEstimate > 0);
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
