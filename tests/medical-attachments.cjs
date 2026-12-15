const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {File} = require('node:buffer');

async function main() {
  const context = {MeowPantry: {Utils: {}}, File, Uint8Array, Error};
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync('js/medical-record.js', 'utf8'), context);
  const prepare = context.MeowPantry.MedicalAttachments.prepare;
  await assert.rejects(prepare(new File(['pdf'], 'report.pdf', {type: 'application/pdf'}), 'photo', false), /请选择/);
  await assert.rejects(prepare({size: 100 * 1024 * 1024 + 1}, 'photo', false), /超过 100 MB/);
  await assert.rejects(prepare(new File(['data'], 'other.svg', {type: 'image/svg+xml'}), 'photo', false), /请选择/);
  let encodedSize;
  let revoked = 0;
  context.URL = {createObjectURL: () => 'blob:test', revokeObjectURL: () => revoked++};
  context.Image = class {
    set src(value) {
      this.naturalWidth = 4000;
      this.naturalHeight = 2000;
      queueMicrotask(() => this.onload());
    }
  };
  context.document = {createElement: () => ({
    width: 0, height: 0,
    getContext() { return {fillRect() {}, drawImage() {}}; },
    toBlob(callback) {
      encodedSize = [this.width, this.height];
      callback(new Blob(['compressed'], {type: 'image/jpeg'}));
    }
  })};
  const image = new File(['image'], 'report.png', {type: 'image/png'});
  const compressed = await prepare(image, 'photo', false);
  assert.equal(compressed.fileName, 'report.jpg');
  assert.equal(compressed.blob.type, 'image/jpeg');
  assert.deepEqual(encodedSize, [2560, 1280]);
  assert.equal((await prepare(image, 'photo', true)).blob, image, 'original is returned only when selected');
  assert.equal(revoked, 2);
  context.Image = class { set src(value) { queueMicrotask(() => this.onerror()); } };
  await assert.rejects(prepare(new File(['bad'], 'bad.heic', {type: 'image/heic'}), 'photo', false), /改用 JPEG/);
  console.log('Medical photo type, size, compression and decoding validation passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
