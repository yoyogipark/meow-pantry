import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createBackupZip, readBackupZip} from '../js/backup-archive.mjs';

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
