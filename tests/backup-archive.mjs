import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBackupZip, readBackupZip, verifyBackupFile} from '../js/backup-archive.mjs';

const state = new Blob([JSON.stringify({items: [{id: 'item-1'}], logs: [], stockHistory: []})],
  {type: 'application/json'});
const photo = new Blob([Uint8Array.from({length: 4097}, (_, index) => index % 251)], {type: 'image/png'});
const attachment = new Blob(['private local test attachment'], {type: 'application/pdf'});
const created = await createBackupZip([
  {path: 'data/state.json', blob: state, mimeType: 'application/json'},
  {path: 'files/photos/photo_1.bin', blob: photo, mimeType: 'image/png', role: 'photo'},
  {path: 'files/attachments/attach_1.bin', blob: attachment, mimeType: 'application/pdf',
    role: 'attachment', id: 'attach_1', fileName: 'invoice.pdf'}
], {exportedAt: '2025-01-02T03:04:05.000Z', schemaVersion: 5});

const packProgress = [];
await createBackupZip([
  {path: 'data/state.json', blob: state, mimeType: 'application/json'},
  {path: 'files/photos/photo_1.bin', blob: photo, mimeType: 'image/png', role: 'photo'}
], {onProgress: progress => packProgress.push(progress)});
assert.equal(packProgress[0].done, 0);
assert.equal(packProgress.at(-1).done, state.size + photo.size, 'packing progress ends at every payload byte');
assert.ok(packProgress.every((event, index) => event.total === state.size + photo.size &&
  (index === 0 || event.done >= packProgress[index - 1].done)), 'packing progress never goes backwards');

const imported = await readBackupZip(created.blob);
for (const [path, file] of imported.files) {
  // Standalone copies typed from the manifest (iOS Safari stores a slice of a picked file as the whole file).
  assert.equal(file.blob.type, file.mimeType, 'archive blob carries its declared type: ' + path);
  assert.equal(file.blob.size, file.size);
}
const progressEvents = [];
await readBackupZip(created.blob, {onProgress: progress => progressEvents.push(progress)});
assert.ok(progressEvents.length >= 2, 'restore progress is reported while files are verified');
assert.equal(progressEvents[0].done, 0);
const lastProgress = progressEvents[progressEvents.length - 1];
assert.equal(lastProgress.done, lastProgress.total, 'progress ends at every payload byte');
assert.equal(lastProgress.files, lastProgress.fileCount);
assert.ok(progressEvents.every((event, index) => index === 0 || event.done >= progressEvents[index - 1].done), 'progress never goes backwards');
assert.equal(imported.manifest.backupType, 'complete');
assert.equal(imported.files.size, 3);
for (const [path, original] of [
  ['data/state.json', state],
  ['files/photos/photo_1.bin', photo],
  ['files/attachments/attach_1.bin', attachment]
]) {
  const result = imported.files.get(path);
  assert.ok(result);
  assert.equal(result.size, original.size);
  assert.equal(result.sha256, createHash('sha256').update(Buffer.from(await original.arrayBuffer())).digest('hex'));
  assert.deepEqual(Buffer.from(await result.blob.arrayBuffer()), Buffer.from(await original.arrayBuffer()));
}

// Streaming mode: each verified file goes to onFile, one at a time, and the result keeps metadata only.
const delivered = [];
let deliveringConcurrently = false;
let delivering = false;
const streamed = await readBackupZip(created.blob, {onFile: async (path, file) => {
  if (delivering) deliveringConcurrently = true;
  delivering = true;
  await new Promise(resolve => setTimeout(resolve, 0));
  delivered.push([path, file]);
  delivering = false;
}});
assert.equal(deliveringConcurrently, false, 'the reader waits for each onFile before verifying the next file');
assert.deepEqual(delivered.map(([path]) => path).sort(), Array.from(imported.files.keys()).sort());
for (const [path, file] of delivered) {
  assert.equal(file.blob.type, file.mimeType);
  assert.equal(file.sha256, imported.files.get(path).sha256);
  assert.equal(await verifyBackupFile(file.blob, file), true);
  const kept = streamed.files.get(path);
  assert.equal(kept.blob, undefined, 'streaming results do not keep file contents in memory');
  assert.deepEqual([kept.size, kept.sha256, kept.mimeType], [file.size, file.sha256, file.mimeType]);
}
const [, stagedPhoto] = delivered.find(([path]) => path === 'files/photos/photo_1.bin');
await assert.rejects(() => verifyBackupFile(stagedPhoto.blob.slice(0, stagedPhoto.size - 1), stagedPhoto), /size mismatch/);
const tampered = new Blob([new Uint8Array(stagedPhoto.size)], {type: stagedPhoto.mimeType});
await assert.rejects(() => verifyBackupFile(tampered, stagedPhoto), /integrity/);
await assert.rejects(() => readBackupZip(created.blob, {onFile: async () => { throw new Error('staging failed'); }}),
  /staging failed/, 'a staging failure stops the read');

await assert.rejects(() => createBackupZip([
  {path: '../escape', blob: state, mimeType: 'application/json'}
]), /path/i);
await assert.rejects(() => createBackupZip([
  {path: 'data/state.json', blob: state, mimeType: 'application/json'},
  {path: 'data/state.json', blob: state, mimeType: 'application/json'}
]), /duplicate/i);
await assert.rejects(() => createBackupZip([
  {path: 'data/state.json', blob: state, mimeType: 'application/json'},
  {path: 'files/attachments/attach_1.bin', blob: attachment, mimeType: 'application/pdf',
    role: 'attachment', id: 'attach_1', fileName: 'x'.repeat(1024 * 1024)}
]), /manifest.*size limit/i);
await assert.rejects(() => readBackupZip(created.blob.slice(0, created.blob.size - 1)), /end record/i);
await assert.rejects(() => readBackupZip(created.blob, {maxArchiveBytes: 32}), /size limit/i);

const bytes = new Uint8Array(await created.blob.arrayBuffer());
const centralSignature = [0x50, 0x4b, 0x01, 0x02];
let centralOffset = -1;
for (let index = 0; index <= bytes.length - 4; index++) {
  if (centralSignature.every((value, offset) => bytes[index + offset] === value)) {
    centralOffset = index;
    break;
  }
}
assert.ok(centralOffset >= 0);
const localSignature = [0x50, 0x4b, 0x03, 0x04];
let localOffset = -1;
for (let index = 0; index <= bytes.length - 4; index++) {
  if (localSignature.every((value, offset) => bytes[index + offset] === value)) {
    localOffset = index;
    break;
  }
}
assert.ok(localOffset >= 0);
const firstNameLength = new DataView(bytes.buffer).getUint16(localOffset + 26, true);
const firstExtraLength = new DataView(bytes.buffer).getUint16(localOffset + 28, true);
const firstSize = new DataView(bytes.buffer).getUint32(localOffset + 22, true);
const secondEntryStart = localOffset + 30 + firstNameLength + firstExtraLength + firstSize;
let payloadLocalOffset = -1;
for (let index = secondEntryStart; index <= bytes.length - 4; index++) {
  if (localSignature.every((value, offset) => bytes[index + offset] === value)) {
    payloadLocalOffset = index;
    break;
  }
}
assert.ok(payloadLocalOffset >= 0);
const compressed = bytes.slice();
new DataView(compressed.buffer).setUint16(localOffset + 8, 8, true);
new DataView(compressed.buffer).setUint16(centralOffset + 10, 8, true);
await assert.rejects(() => readBackupZip(new Blob([compressed])), /compression/i);

const corrupted = bytes.slice();
corrupted[payloadLocalOffset + 30 + 'data/state.json'.length + 1] ^= 0x01;
await assert.rejects(() => readBackupZip(new Blob([corrupted])), /integrity|malformed|disagree/i);

console.log('PASS backup archive streaming ZIP, integrity, path, size, and corruption checks');
