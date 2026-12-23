const assert = require('node:assert/strict');
const {IDBObjectStore} = require('fake-indexeddb');
const {URL} = require('node:url');
const {setup, boot, readDb, keys} = require('./photo-protection.cjs');

const call = (fn, ...args) => new Promise(resolve =>
  fn(...args, (ok, error, result) => resolve({ok, error, result})));

async function waitFor(test, label) {
  for (let i = 0; i < 200; i++) {
    if (test()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Timed out: ' + label);
}

async function main() {
  const env = await setup();
  const [items, settings, logs, history] = await readDb(env.db);
  env.local.delete(keys.local);
  env.local.set(keys.items, items);
  env.local.set(keys.settings, settings);
  env.local.set(keys.logs, logs);
  env.local.set(keys.history, history);
  const window = await boot(env, true);
  try {
    window.URL.createObjectURL = URL.createObjectURL;
    window.URL.revokeObjectURL = URL.revokeObjectURL;
    window.confirm = () => true;
    const mp = window.MeowPantry;
    const cat = await call(mp.CatProfile.saveProfile, {name: '虚构附件测试猫'});
    assert.equal(cat.ok, true, cat.error);
    mp.CatProfileUI.render();
    const root = window.document.querySelector('#viewProfile');
    root.querySelector('[data-action="medical-add"]').click();
    const form = root.querySelector('#medicalForm');
    assert.equal(form.querySelector('[data-medical-group="photos"] [data-medical-count]').textContent, '未填写');
    assert.ok(form.querySelector('.medical-attachment-picker [data-medical-file="photo"]'));
    assert.equal(form.querySelector('[data-medical-attachment-list]').textContent, '');
    form.querySelector('[name="visitType"]').value = '复诊';
    form.querySelector('[name="title"]').value = '虚构记录';
    const staged = [];
    const stage = mp.Storage.attachments.stage;
    mp.Storage.attachments.stage = async input => {
      const result = await stage(input);
      staged.push(result.id);
      return result;
    };
    mp.MedicalAttachments.prepare = async file => ({blob: file, fileName: file.name});
    const file = new Blob(['fictional-image'], {type: 'image/jpeg'});
    Object.defineProperty(file, 'name', {value: 'fictional.jpg'});
    const input = form.querySelector('[data-medical-file="photo"]');
    Object.defineProperty(input, 'files', {value: [file], configurable: true});
    input.dispatchEvent(new window.Event('change', {bubbles: true}));
    await waitFor(() => root.querySelector('[data-medical-attachment-progress]').textContent.includes('已暂存'), 'staging');
    assert.equal(staged.length, 1);
    await waitFor(() => root.querySelector('[data-medical-attachment-list] [data-action="medical-photo-view"]'), 'attachment thumbnail');
    assert.equal(form.querySelector('[data-medical-group="photos"] [data-medical-count]').textContent, '已填 1 项');
    assert.equal(form.querySelector('[data-medical-summary="photos"]').textContent, '1 张');
    assert.equal(root.querySelector('.medical-photo-name'), null, 'the editor grid shows no file names');
    assert.equal(form.querySelector('.medical-attachment-grid').lastElementChild, form.querySelector('.medical-attachment-picker'),
      'the dashed add tile is the last cell of the single grid');
    assert.ok(form.querySelector('[data-medical-original]'), 'keep-original checkbox stays');
    assert.ok(root.querySelector('.medical-attachment-thumbnail'));
    assert.match(root.querySelector('[data-action="medical-attachment-remove"]').getAttribute('aria-label'), /移除/);
    await assert.rejects(mp.Storage.attachments.read(staged[0]), {code: 'not-found'});

    const add = IDBObjectStore.prototype.add;
    let injected = false;
    IDBObjectStore.prototype.add = function (...args) {
      if (this.name === 'attachments' && args[0]?.id === staged[0]) {
        injected = true;
        throw new window.DOMException('Injected quota failure', 'QuotaExceededError');
      }
      return add.apply(this, args);
    };
    try {
      form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));
      const lateFile = new Blob(['late-image'], {type: 'image/jpeg'});
      Object.defineProperty(lateFile, 'name', {value: 'late.jpg'});
      Object.defineProperty(input, 'files', {value: [lateFile], configurable: true});
      input.dispatchEvent(new window.Event('change', {bubbles: true}));
      await waitFor(() => injected && !mp.Storage.canMutate(), 'injected transaction abort');
      await waitFor(() => mp.state.medicalRecords.length === 0, 'draft rollback');
      await waitFor(() => window.document.body.textContent.includes('可能是设备空间不足'), 'quota hint');
    } finally { IDBObjectStore.prototype.add = add; }
    assert.equal(staged.length, 1, 'a new selection cannot race with an in-flight save');
    assert.equal(root.querySelector('[name="title"]').value, '虚构记录');
    assert.ok(root.querySelector('[data-medical-attachment-list] [data-action="medical-photo-view"]'), 'failed save retains attachment draft');
    await assert.rejects(mp.Storage.attachments.read(staged[0]), {code: 'not-found'});
    if (!mp.Storage.canMutate()) assert.equal((await call(mp.Storage.retryFullSave)).ok, true);
    form.dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));
    await waitFor(() => mp.state.medicalRecords.length === 1 && root.querySelector('.medical-hero'), 'retry');
    assert.equal((await mp.Storage.attachments.read(staged[0])).fileName, 'fictional.jpg');
    assert.equal(mp.state.medicalRecords[0].attachmentGroups[0].kind, 'photo');
    await waitFor(() => root.querySelector('[data-action="medical-photo-view"]'), 'detail thumbnail');
    const thumb = root.querySelector('[data-action="medical-photo-view"]');
    assert.equal(root.querySelector('.medical-photo-grid a'), null, 'detail photos do not link to the original file');
    assert.equal(root.querySelector('.medical-photo-name'), null, 'detail photos show no file names');
    assert.equal(root.querySelector('[data-medical-card="photos"] .medical-card-count').textContent, '1 张');
    assert.equal(root.querySelector('[data-action="medical-add-photo"]'), null, 'adding photos happens in the editor');
    thumb.click();
    const viewer = window.document.getElementById('medicalPhotoBackdrop');
    assert.equal(viewer.classList.contains('hidden-view'), false);
    assert.equal(window.document.getElementById('medicalPhotoImage').getAttribute('src'), thumb.querySelector('img').getAttribute('src'));
    assert.equal(window.document.getElementById('medicalPhotoNext').hidden, true, 'a single photo has no paging buttons');
    window.document.getElementById('closeMedicalPhotoBtn').click();
    assert.equal(viewer.classList.contains('hidden-view'), true);

    root.querySelector('[data-action="medical-edit"]').click();
    await waitFor(() => root.querySelector('[data-action="medical-attachment-remove"]'), 'edit attachment');
    root.querySelector('[data-action="medical-attachment-remove"]').click();
    assert.equal(window.document.getElementById('confirmTitle').textContent, '移除这张照片？', 'uses the shared confirm sheet');
    window.document.getElementById('confirmCancelBtn').click();
    assert.equal(root.querySelector('[data-medical-group="photos"] [data-medical-count]').textContent, '已填 1 项', 'declining keeps the photo');
    root.querySelector('[data-action="medical-attachment-remove"]').click();
    window.document.getElementById('confirmOkBtn').click();
    assert.equal(root.querySelector('[data-medical-group="photos"] [data-medical-count]').textContent, '未填写');
    root.querySelector('[data-action="medical-back-detail"]').click();
    window.document.getElementById('confirmCancelBtn').click();
    assert.equal(mp.state.medicalRecords[0].attachmentIds.length, 1, 'discarding the draft preserves references');
    root.querySelector('[data-action="medical-edit"]').click();
    await waitFor(() => root.querySelector('[data-action="medical-attachment-remove"]'), 'edit attachment again');
    root.querySelector('[data-action="medical-attachment-remove"]').click();
    window.document.getElementById('confirmOkBtn').click();
    root.querySelector('#medicalForm').dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true}));
    await waitFor(() => mp.state.medicalRecords[0].attachmentIds.length === 0 && root.querySelector('.medical-hero'), 'unlink');
    assert.equal((await mp.Storage.attachments.read(staged[0])).fileName, 'fictional.jpg');
    console.log('Medical attachment UI staging, failed save, retry, cancellation and unlink passed');
  } finally {
    window.close();
    env.db.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
