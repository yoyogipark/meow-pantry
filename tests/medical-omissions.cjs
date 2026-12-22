const assert = require('node:assert/strict');
const {IDBFactory, IDBObjectStore} = require('fake-indexeddb');
const {boot} = require('./photo-protection.cjs');

const call = register => new Promise(resolve => register((...args) => resolve(args)));
const read = (db, key) => new Promise((resolve, reject) => {
  const tx = db.transaction('kv', 'readonly');
  const request = tx.objectStore('kv').get(key);
  tx.oncomplete = () => resolve(request.result);
  tx.onabort = () => reject(tx.error);
});

async function run() {
  const env = {factory: new IDBFactory(), local: new Map()};
  let window = await boot(env, true);
  let db;
  try {
    let {Storage: storage, state} = window.MeowPantry;
    db = env.db = await new Promise(resolve => storage.openIDB(resolve));
    state.cats = [{id: 'cat-omission', name: '虚构猫'}];
    state.weightRecords = [];
    const record = {
      id: 'visit-omission', catId: 'cat-omission', revision: 'original', createdAt: 1, updatedAt: 1,
      visitDate: '2025-01-02', visitType: '复诊', title: '本地记录', hospital: '', reason: '',
      examItems: '', examResults: '', diagnosis: '', treatment: '', prescriptions: '', weightKg: null,
      advice: '', totalCost: null, currency: 'JPY', expenses: [], insuranceStatus: '未申请',
      claimDate: '', paidAmount: null, claimNumber: '', followUpDate: '', recoveryStatus: '观察中',
      notes: '', attachmentIds: [], weightRecordId: '', reminderDays: null, reminderCompleted: false,
      insurancePercentSnapshot: null
    };
    state.medicalRecords = [record];
    assert.equal((await call(done => storage.saveToStorage(false, done)))[0], true);
    let download;
    storage.triggerFileDownload = (name, content) => { download = {name, content}; return true; };
    assert.equal((await call(done => storage.exportLightweightJsonBackup(done)))[0], true);
    const backup = JSON.parse(download.content);
    const missingId = storage.attachments.createId();
    backup.medicalRecords[0].title = '备份记录';
    backup.medicalRecords[0].attachmentIds = [missingId];
    backup.medicalRecords[0]._mpUnrestoredAttachments = [{id: missingId, evidence: 'f'.repeat(64)}];
    backup.omittedContent.attachments.push(missingId);
    backup.padding = 'SENSITIVE-UNRELATED-FIELD-' + 'x'.repeat(8 * 1024 * 1024);
    const validated = storage.validateAndParseBackup(JSON.stringify(backup));
    assert.equal(validated.canMerge, true);
    assert.equal(validated.medicalRecords[0]._mpUnrestoredAttachments, undefined);
    let confirmation = storage.captureConfirmation();
    let inspection = storage.inspectMedicalMerge(validated, confirmation);
    const decision = {token: inspection.token, choices: [{id: record.id, choice: 'incoming'}]};
    const before = storage.getVerifiedAuthority().commitId;
    const beforeConfirmation = storage.captureConfirmation();
    const originalAdd = IDBObjectStore.prototype.add;
    let injected = false;
    let injectedKey;
    IDBObjectStore.prototype.add = function (...args) {
      const request = originalAdd.apply(this, args);
      if (this.name === 'kv' && String(args[1]).startsWith('mp2/medical-omission/') && !injected) {
        injected = true;
        injectedKey = args[1];
        request.addEventListener('success', () => this.transaction.abort(), {once: true});
      }
      return request;
    };
    try {
      assert.equal((await call(done => storage.applyBackupData(validated, true, done, confirmation, decision)))[0], false);
    } finally { IDBObjectStore.prototype.add = originalAdd; }
    assert.equal(injected, true);
    assert.equal(storage.getVerifiedAuthority().commitId, before);
    assert.equal(storage.confirmationStillCurrent(beforeConfirmation), true);
    assert.equal(await read(db, injectedKey), undefined, 'aborted transaction cannot leave provenance behind');
    assert.equal(state.medicalRecords[0].title, '本地记录');
    confirmation = storage.captureConfirmation();
    inspection = storage.inspectMedicalMerge(validated, confirmation);
    const [merged, error] = await call(done => storage.applyBackupData(validated, true, done, confirmation,
      {token: inspection.token, choices: [{id: record.id, choice: 'incoming'}]}));
    assert.equal(merged, true, error);
    const proof = state.medicalRecords[0]._mpUnrestoredAttachments[0];
    assert.equal(proof.id, missingId);
    assert.notEqual(proof.evidence, 'f'.repeat(64));
    const storedProof = await read(db, 'mp2/medical-omission/' + proof.evidence);
    const proofText = Buffer.from(storedProof).toString('utf8');
    assert.deepEqual(JSON.parse(proofText), {
      kind: 'medical-omission-v1', recordId: record.id, attachmentId: missingId
    });
    assert.ok(storedProof.byteLength < 1024);
    assert.equal(proofText.includes('SENSITIVE-UNRELATED-FIELD'), false);
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 1);
    const cat = state.cats[0];
    const priorCat = {...cat};
    cat.attachmentIds = [missingId];
    cat.photoAttachmentId = missingId;
    const beforeShared = storage.getVerifiedAuthority().commitId;
    assert.equal((await call(done => storage.saveToStorage(false, done)))[0], false,
      'medical omission proof cannot authorize a missing nonmedical attachment');
    assert.equal(storage.getVerifiedAuthority().commitId, beforeShared);
    delete cat.attachmentIds;
    delete cat.photoAttachmentId;
    Object.assign(cat, priorCat);
    window.close();
    window = await boot(env, true);
    ({Storage: storage, state} = window.MeowPantry);
    assert.equal(storage.canMutate(), true);
    const getBeforeRace = IDBObjectStore.prototype.get;
    let evidenceRaced = false;
    IDBObjectStore.prototype.get = function (key) {
      const request = getBeforeRace.apply(this, arguments);
      if (this.name === window.MeowPantry.IDB_CONFIG.STORE && this.transaction.mode === 'readwrite' &&
          key === 'mp2/medical-omission/' + proof.evidence) {
        request.addEventListener('success', () => {
          evidenceRaced = true;
          request.result[0] ^= 1;
        }, {once: true});
      }
      return request;
    };
    const beforeRace = storage.getVerifiedAuthority().commitId;
    try {
      assert.equal((await call(done => storage.saveToStorage(false, done)))[0], false);
    } finally { IDBObjectStore.prototype.get = getBeforeRace; }
    assert.equal(evidenceRaced, true);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeRace,
      'changed evidence must abort before publishing the root');
    window.close();
    window = await boot(env, true);
    ({Storage: storage, state} = window.MeowPantry);
    assert.equal(storage.canMutate(), true);
    const getKeyBeforeRace = IDBObjectStore.prototype.getKey;
    let attachmentRaced = false;
    IDBObjectStore.prototype.getKey = function (key) {
      const request = getKeyBeforeRace.apply(this, arguments);
      if (this.name === window.MeowPantry.IDB_CONFIG.ATTACHMENTS &&
          this.transaction.mode === 'readwrite' && key === missingId) {
        request.addEventListener('success', () => {
          attachmentRaced = true;
          Object.defineProperty(request, 'result', {value: missingId});
        }, {once: true});
      }
      return request;
    };
    const beforeAttachmentRace = storage.getVerifiedAuthority().commitId;
    try {
      assert.equal((await call(done => storage.saveToStorage(false, done)))[0], false);
    } finally { IDBObjectStore.prototype.getKey = getKeyBeforeRace; }
    assert.equal(attachmentRaced, true);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeAttachmentRace,
      'an attachment appearing after preflight must abort publication');
    window.close();
    window = await boot(env, true);
    ({Storage: storage, state} = window.MeowPantry);
    assert.equal(storage.canMutate(), true);
    const forgedFull = JSON.parse(JSON.stringify(backup));
    delete forgedFull.backupType;
    delete forgedFull.backupFormatVersion;
    delete forgedFull.omittedContent;
    forgedFull.medicalRecords[0]._mpUnrestoredAttachments = [proof];
    const forgedValidated = storage.validateAndParseBackup(JSON.stringify(forgedFull));
    assert.equal(forgedValidated.medicalRecords[0]._mpUnrestoredAttachments, undefined);
    const beforeForged = storage.getVerifiedAuthority().commitId;
    assert.equal((await call(done => storage.applyBackupData(
      forgedValidated, false, done, storage.captureConfirmation())))[0], false);
    assert.equal(storage.getVerifiedAuthority().commitId, beforeForged,
      'full backups cannot reuse an internally issued missing-attachment proof');
    window.close();

    window = await boot(env, true);
    ({Storage: storage, state} = window.MeowPantry);
    assert.equal(storage.canMutate(), true, JSON.stringify(state.storageHealth));
    assert.equal(state.medicalRecords[0].attachmentIds[0], missingId);
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 1);
    const [edited, editError] = await call(done =>
      window.MeowPantry.Medical.changeStatus(record.id, {recoveryStatus: '已康复'}, done));
    assert.equal(edited, true, editError);
    assert.equal(state.medicalRecords[0]._mpUnrestoredAttachments[0].evidence, proof.evidence);
    storage.triggerFileDownload = (name, content) => { download = {name, content}; return true; };
    assert.equal((await call(done => storage.exportLightweightJsonBackup(done)))[0], true);
    const reexport = JSON.parse(download.content);
    assert.equal(reexport.medicalRecords[0]._mpUnrestoredAttachments, undefined);
    assert.ok(reexport.omittedContent.attachments.includes(missingId));
    const destination = {factory: new IDBFactory(), local: new Map()};
    let other = await boot(destination, true);
    let otherStorage = other.MeowPantry.Storage;
    destination.db = await new Promise(resolve => otherStorage.openIDB(resolve));
    try {
      const sourceOne = JSON.stringify({...reexport, padding: 'FIRST-SENSITIVE-' + 'x'.repeat(4.5 * 1024 * 1024)});
      const imported = otherStorage.validateAndParseBackup(sourceOne);
      const [reimported, reimportError] = await call(done => otherStorage.applyBackupData(
        imported, true, done, otherStorage.captureConfirmation()));
      assert.equal(reimported, true, reimportError);
      assert.equal((await otherStorage.getUnrestoredMedicalAttachments())[0].attachmentId, missingId);
      assert.equal(other.MeowPantry.state.medicalRecords[0]._mpUnrestoredAttachments[0].evidence,
        proof.evidence, 'reimport generates the same minimal reference proof');
      const anotherId = otherStorage.attachments.createId();
      const thirdId = otherStorage.attachments.createId();
      const secondBackup = JSON.parse(JSON.stringify(reexport));
      secondBackup.medicalRecords[0].id = 'visit-another-source';
      secondBackup.medicalRecords[0].attachmentIds = [anotherId, thirdId, missingId];
      secondBackup.omittedContent.attachments = [anotherId, thirdId, missingId];
      secondBackup.padding = 'OTHER-SENSITIVE-FIELD-' + 'y'.repeat(4.5 * 1024 * 1024);
      const sourceTwo = JSON.stringify(secondBackup);
      assert.ok(sourceOne.length < 8 * 1024 * 1024 && sourceTwo.length < 8 * 1024 * 1024 &&
        sourceOne.length + sourceTwo.length > 8 * 1024 * 1024);
      const second = otherStorage.validateAndParseBackup(sourceTwo);
      const [secondOk, secondError] = await call(done => otherStorage.applyBackupData(
        second, true, done, otherStorage.captureConfirmation()));
      assert.equal(secondOk, true, secondError);
      assert.equal((await otherStorage.getUnrestoredMedicalAttachments()).length, 4);
      const secondProof = other.MeowPantry.state.medicalRecords.find(row => row.id === 'visit-another-source')
        ._mpUnrestoredAttachments[0];
      const secondBytes = await read(destination.db, 'mp2/medical-omission/' + secondProof.evidence);
      assert.deepEqual(JSON.parse(Buffer.from(secondBytes).toString('utf8')), {
        kind: 'medical-omission-v1', recordId: 'visit-another-source', attachmentId: anotherId
      });
      assert.ok(secondBytes.byteLength < 1024);
      assert.equal((await call(done => otherStorage.saveToStorage(false, done)))[0], true);
      other.close();
      other = await boot(destination, true);
      otherStorage = other.MeowPantry.Storage;
      assert.equal(otherStorage.canMutate(), true);
      assert.equal((await otherStorage.getUnrestoredMedicalAttachments()).length, 4);
      assert.equal((await call(done => otherStorage.savePreRestoreSnapshot(done)))[0], true);
      assert.equal((await call(done => other.MeowPantry.Medical.remove('visit-another-source', {}, done)))[0], true);
      assert.equal((await call(done => otherStorage.restorePreRestoreSnapshot(done)))[0], true);
      assert.equal((await otherStorage.getUnrestoredMedicalAttachments()).length, 4);
      let secondRow = other.MeowPantry.state.medicalRecords.find(row => row.id === 'visit-another-source');
      secondRow._mpUnrestoredAttachments[0].evidence = secondRow._mpUnrestoredAttachments[1].evidence;
      assert.equal((await call(done => otherStorage.saveToStorage(false, done)))[0], false,
        'a proof for another attachment in the same record must be rejected');
      other.close();
      other = await boot(destination, true);
      otherStorage = other.MeowPantry.Storage;
      assert.equal(otherStorage.canMutate(), true);
      secondRow = other.MeowPantry.state.medicalRecords.find(row => row.id === 'visit-another-source');
      secondRow._mpUnrestoredAttachments[2].evidence = proof.evidence;
      assert.equal((await call(done => otherStorage.saveToStorage(false, done)))[0], false,
        'a proof from another record must be rejected');
      other.close();
      other = await boot(destination, true);
      otherStorage = other.MeowPantry.Storage;
      assert.equal(otherStorage.canMutate(), true);
      assert.equal((await otherStorage.getUnrestoredMedicalAttachments()).length, 4);
    } finally { other.close(); destination.db.close(); }
    assert.equal((await call(done => storage.savePreRestoreSnapshot(done)))[0], true);
    assert.equal((await call(done => window.MeowPantry.Medical.remove(record.id, {}, done)))[0], true);
    assert.equal((await call(done => storage.restorePreRestoreSnapshot(done)))[0], true);
    assert.equal(state.medicalRecords[0]._mpUnrestoredAttachments[0].evidence, proof.evidence);
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 1);

    const evidenceKey = 'mp2/medical-omission/' + proof.evidence;
    const evidenceBytes = await read(db, evidenceKey);
    window.close();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(new Uint8Array([1, 2, 3]), evidenceKey);
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
    window = await boot(env, true);
    assert.equal(window.MeowPantry.Storage.canMutate(), false);
    assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
    window.close();
    await new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(evidenceBytes, evidenceKey);
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
    window = await boot(env, true);
    ({Storage: storage, state} = window.MeowPantry);
    assert.equal(storage.canMutate(), true);
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 1);

    await storage.attachments.add({id: missingId, fileName: 'restored.pdf', mimeType: 'application/pdf',
      blob: new window.Blob(['abcd'], {type: 'application/pdf'})});
    assert.equal((await storage.getUnrestoredMedicalAttachments()).length, 0);
    const tx = db.transaction('attachments', 'readwrite');
    const store = tx.objectStore('attachments');
    const lookup = store.get(missingId);
    lookup.onsuccess = () => {
      const row = lookup.result;
      row.blob = new window.Blob(['wxyz'], {type: 'application/pdf'});
      store.put(row);
    };
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    await assert.rejects(storage.getUnrestoredMedicalAttachments(), error => error.code === 'digest-mismatch');
    assert.equal((await call(done => storage.saveToStorage(false, done)))[0], false,
      'corruption must not be reclassified as a declared missing attachment');
    window.close();
    // jsdom pages are hidden by default, and the background check waits for a visible page.
    window = await boot(env, true, false, page => {
      Object.defineProperty(page.document, 'hidden', { configurable: true, value: false });
    });
    // Contents are hashed after the first render; damage must still end in read-only protection.
    for (let i = 0; i < 200 && window.MeowPantry.Storage.canMutate(); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(window.MeowPantry.Storage.canMutate(), false);
    assert.equal(window.MeowPantry.state.storageHealth.authorityReadStatus, 'integrity-error');
    console.log('PASS medical omission provenance, atomic publication, restart, edits, snapshot, and corruption protection');
  } finally {
    window.close();
    if (db) db.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
