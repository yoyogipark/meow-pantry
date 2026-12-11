const assert = require('node:assert/strict');
const { IDBObjectStore } = require('fake-indexeddb');
const { setup, boot, readDb, keys } = require('./photo-protection.cjs');

function saveProfile(CatProfile, profile) {
  return new Promise(resolve => CatProfile.saveProfile(profile,
    (ok, error, saved) => resolve({ok, error, saved})));
}

function saveWeight(CatProfile, record) {
  return new Promise(resolve => CatProfile.saveWeight(record,
    (ok, error, saved) => resolve({ok, error, saved})));
}

async function saveProfileWithOptionalFields() {
  const env = await setup();
  const [items, settings, logs, history] = await readDb(env.db);
  env.local.delete(keys.local);
  env.local.set(keys.items, items);
  env.local.set(keys.settings, settings);
  env.local.set(keys.logs, logs);
  env.local.set(keys.history, history);
  try {
    const first = await boot(env, true);
    try {
      const { Storage, state, CatProfile } = first.MeowPantry;
      assert.equal(Storage.canMutate(), true);
      const saved = await new Promise(resolve => {
        CatProfile.saveProfile({ name: '虚构测试猫', sex: '' }, (ok, error) => resolve({ ok, error }));
      });
      assert.deepEqual(saved, { ok: true, error: '' });
      assert.equal(state.cats.length, 1);
      assert.equal(state.cats[0].sex, '');
      const catId = state.cats[0].id;
      const firstPhotoBlob = new first.Blob(['first fictional profile photo'], {type: 'image/jpeg'});
      const firstPhoto = await Storage.attachments.stage({
        fileName: 'fictional-profile-photo.jpg', mimeType: firstPhotoBlob.type, blob: firstPhotoBlob
      });
      const savedPhotoProfile = await saveProfile(CatProfile, {
        ...state.cats[0], photoAttachmentId: firstPhoto.id, attachmentIds: [firstPhoto.id]
      });
      assert.equal(savedPhotoProfile.ok, true, savedPhotoProfile.error);
      assert.equal(state.cats[0].photoAttachmentId, firstPhoto.id);
      assert.equal(await (await Storage.attachments.read(firstPhoto.id)).blob.text(), 'first fictional profile photo');

      const replacementBlob = new first.Blob(['replacement fictional profile photo'], {type: 'image/jpeg'});
      const replacement = await Storage.attachments.stage({
        fileName: 'fictional-profile-photo-replacement.jpg', mimeType: replacementBlob.type, blob: replacementBlob
      });
      const replacedProfile = await saveProfile(CatProfile, {
        ...state.cats[0],
        photoAttachmentId: replacement.id,
        attachmentIds: [firstPhoto.id, replacement.id]
      });
      assert.equal(replacedProfile.ok, true, replacedProfile.error);
      assert.equal(state.cats[0].photoAttachmentId, replacement.id);
      assert.equal(await (await Storage.attachments.read(firstPhoto.id)).blob.text(), 'first fictional profile photo',
        'replacing a photo does not physically delete the published attachment');

      const additionalCat = await saveProfile(CatProfile, {name: '关联删除虚构猫'});
      assert.equal(additionalCat.ok, true, additionalCat.error);
      const relatedWeight = await saveWeight(CatProfile, {
        catId: additionalCat.saved.id, date: first.MeowPantry.Utils.getLocalTodayStr(), weightKg: 3.2
      });
      assert.equal(relatedWeight.ok, true, relatedWeight.error);
      const deletion = await new Promise(resolve => CatProfile.deleteProfile(additionalCat.saved.id,
        (ok, error) => resolve({ok, error})));
      assert.equal(deletion.ok, true, deletion.error);
      assert.equal(state.cats.some(cat => cat.id === additionalCat.saved.id), false);
      assert.equal(state.weightRecords.some(row => row.catId === additionalCat.saved.id), false,
        'profile and related weight records are removed in the same business commit');
      assert.equal(Storage.getVerifiedAuthority().data.cats.some(cat => cat.id === additionalCat.saved.id), false);
      assert.equal(Storage.getVerifiedAuthority().data.weightRecords.some(row =>
        row.catId === additionalCat.saved.id), false);

      const failedBlob = new first.Blob(['must not be partially published'], {type: 'image/jpeg'});
      const failedPhoto = await Storage.attachments.stage({
        fileName: 'fictional-profile-photo-failed.jpg', mimeType: failedBlob.type, blob: failedBlob
      });
      const beforeFailedCommit = Storage.getVerifiedAuthority().commitId;
      const originalAdd = IDBObjectStore.prototype.add;
      let injectedFailure = false;
      IDBObjectStore.prototype.add = function (...args) {
        const request = originalAdd.apply(this, args);
        if (this.name === 'attachments' && args[0] && args[0].id === failedPhoto.id) {
          injectedFailure = true;
          request.addEventListener('success', () => this.transaction.abort(), {once: true});
        }
        return request;
      };
      let failedSave;
      try {
        failedSave = await saveProfile(CatProfile, {
          name: '事务失败虚构猫',
          photoAttachmentId: failedPhoto.id,
          attachmentIds: [failedPhoto.id]
        });
      } finally {
        IDBObjectStore.prototype.add = originalAdd;
      }
      assert.equal(injectedFailure, true);
      assert.equal(failedSave.ok, false, 'attachment transaction failure rejects the profile update');
      assert.equal(state.cats.length, 1, 'failed photo publication rolls back the new profile');
      assert.equal(state.cats[0].id, catId);
      assert.equal(state.cats[0].photoAttachmentId, replacement.id);
      assert.equal(Storage.getVerifiedAuthority().commitId, beforeFailedCommit,
        'failed photo publication does not advance the authority commit');
      await assert.rejects(Storage.attachments.read(failedPhoto.id), error => error.code === 'not-found');
    } finally {
      first.close();
    }

    const reopened = await boot(env, true);
    try {
      const { Storage, state } = reopened.MeowPantry;
      assert.equal(Storage.canMutate(), true,
        'optional empty sex remains valid after restart: ' + JSON.stringify(state.storageHealth));
      assert.equal(state.storageHealth.authorityReadStatus, 'protocol2-ready');
      assert.equal(state.cats.length, 1);
      assert.equal(state.cats[0].name, '虚构测试猫');
      assert.equal(state.cats[0].sex, '');
      assert.equal(state.cats[0].photoAttachmentId != null, true);
      assert.equal(await (await Storage.attachments.read(state.cats[0].photoAttachmentId)).blob.text(),
        'replacement fictional profile photo');
    } finally {
      reopened.close();
    }
  } finally {
    env.db.close();
  }
}

saveProfileWithOptionalFields().then(() => {
  console.log('Cat profile persistence and restart authority passed.');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
