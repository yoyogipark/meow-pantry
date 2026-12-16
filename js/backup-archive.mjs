import {createIncrementalSha256, digestHex, SHA256_CHUNK_BYTES} from './sha256.mjs';

const FORMAT = 'meow-pantry-backup';
// Bump when the reader's output contract changes; storage.js refuses (or re-fetches) an older cached copy.
// 2: verified files are standalone Blobs, never slices of the picked file (iOS Safari IndexedDB bug).
// 3: options.onFile receives each verified file in turn and the result keeps metadata only (no Blobs);
//    verifyBackupFile re-checks a stored copy.
export const BACKUP_ARCHIVE_REVISION = 3;
const FORMAT_VERSION = 1;
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const MAX_DIRECTORY_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10000;
const CHUNK_BYTES = SHA256_CHUNK_BYTES;

const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < CRC_TABLE.length; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  CRC_TABLE[index] = value >>> 0;
}

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

// Indexed loop: iterating a Uint8Array with for…of is several times slower in JavaScriptCore.
function crcUpdate(crc, bytes) {
  let value = crc;
  for (let index = 0, length = bytes.length; index < length; index++) {
    value = CRC_TABLE[(value ^ bytes[index]) & 0xff] ^ value >>> 8;
  }
  return value >>> 0;
}

// keep: collect the bytes that were verified so the caller can build a standalone Blob from them.
async function inspectBlob(blob, onBytes, keep = false) {
  assert(blob && typeof blob.slice === 'function' && Number.isSafeInteger(blob.size), 'Invalid backup file');
  const subtle = globalThis.crypto?.subtle;
  if (typeof subtle?.digest === 'function' && blob.size <= CHUNK_BYTES) {
    const bytes = new Uint8Array(await blob.slice(0, blob.size).arrayBuffer());
    return {
      size: blob.size,
      sha256: await digestHex(bytes, {subtle}),
      crc32: (crcUpdate(0xffffffff, bytes) ^ 0xffffffff) >>> 0,
      chunks: keep ? [bytes] : null
    };
  }
  const hash = createIncrementalSha256();
  let crc = 0xffffffff;
  const chunks = keep ? [] : null;
  for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer());
    hash.update(bytes);
    crc = crcUpdate(crc, bytes);
    if (chunks) chunks.push(bytes);
    if (onBytes) onBytes(bytes.length);
  }
  return {size: blob.size, sha256: hash.hex(), crc32: (crc ^ 0xffffffff) >>> 0, chunks};
}

function isPayloadPath(path) {
  return path === 'data/state.json' ||
    /^files\/photos\/[A-Za-z0-9_-]+\.bin$/.test(path) ||
    /^files\/attachments\/[A-Za-z0-9_-]+\.bin$/.test(path);
}

function encodePath(path) {
  assert(typeof path === 'string' && isPayloadPath(path), 'Unsupported archive path');
  return new TextEncoder().encode(path);
}

function bytesOf(value) {
  return new TextEncoder().encode(value);
}

function write16(view, offset, value) {
  view.setUint16(offset, value, true);
}

function write32(view, offset, value) {
  view.setUint32(offset, value >>> 0, true);
}

function localHeader(name, info) {
  const header = new Uint8Array(30 + name.length);
  const view = new DataView(header.buffer);
  write32(view, 0, 0x04034b50);
  write16(view, 4, 20);
  write16(view, 6, 0x0800);
  write16(view, 8, 0);
  write16(view, 10, 0);
  write16(view, 12, 0x0021);
  write32(view, 14, info.crc32);
  write32(view, 18, info.size);
  write32(view, 22, info.size);
  write16(view, 26, name.length);
  write16(view, 28, 0);
  header.set(name, 30);
  return header;
}

function centralHeader(name, info, localOffset) {
  const header = new Uint8Array(46 + name.length);
  const view = new DataView(header.buffer);
  write32(view, 0, 0x02014b50);
  write16(view, 4, 20);
  write16(view, 6, 20);
  write16(view, 8, 0x0800);
  write16(view, 10, 0);
  write16(view, 12, 0);
  write16(view, 14, 0x0021);
  write32(view, 16, info.crc32);
  write32(view, 20, info.size);
  write32(view, 24, info.size);
  write16(view, 28, name.length);
  write16(view, 30, 0);
  write16(view, 32, 0);
  write16(view, 34, 0);
  write16(view, 36, 0);
  write32(view, 38, 0);
  write32(view, 42, localOffset);
  header.set(name, 46);
  return header;
}

function endRecord(count, directoryBytes, directoryOffset) {
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  write32(view, 0, 0x06054b50);
  write16(view, 4, 0);
  write16(view, 6, 0);
  write16(view, 8, count);
  write16(view, 10, count);
  write32(view, 12, directoryBytes);
  write32(view, 16, directoryOffset);
  write16(view, 20, 0);
  return end;
}

export async function createBackupZip(payloads, {exportedAt, schemaVersion, onProgress} = {}) {
  assert(Array.isArray(payloads) && payloads.length > 0 && payloads.length < MAX_ENTRIES,
    'Invalid backup file list');
  const seen = new Set();
  const checked = [];
  // Progress: payload bytes hashed so far (every file is read once for its CRC and SHA-256).
  const report = typeof onProgress === 'function' ? onProgress : null;
  const totalBytes = payloads.reduce((sum, payload) =>
    sum + (payload && payload.blob && Number.isSafeInteger(payload.blob.size) ? payload.blob.size : 0), 0);
  let hashedBytes = 0;
  if (report) report({done: 0, total: totalBytes});
  for (const payload of payloads) {
    const path = payload && payload.path;
    assert(isPayloadPath(path) && !seen.has(path), 'Invalid or duplicate backup path');
    assert(payload.blob && typeof payload.blob.slice === 'function' &&
      Number.isSafeInteger(payload.blob.size) && payload.blob.size <= 0xffffffff, 'Invalid backup payload');
    assert(typeof payload.mimeType === 'string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(payload.mimeType),
      'Invalid backup MIME type');
    seen.add(path);
    const before = hashedBytes;
    const info = await inspectBlob(payload.blob, report && (bytes => {
      hashedBytes += bytes;
      report({done: hashedBytes, total: totalBytes});
    }));
    hashedBytes = before + payload.blob.size;
    if (report) report({done: hashedBytes, total: totalBytes});
    checked.push({...payload, info, name: encodePath(path)});
  }
  assert(seen.has('data/state.json'), 'Backup state file is missing');
  checked.sort((left, right) => left.path.localeCompare(right.path));
  const manifest = {
    format: FORMAT,
    formatVersion: FORMAT_VERSION,
    backupType: 'complete',
    schemaVersion,
    exportedAt,
    files: checked.map(({path, mimeType, info, role, id, fileName}) => ({
      path, size: info.size, sha256: info.sha256, mimeType,
      ...(role ? {role} : {}),
      ...(id ? {id} : {}),
      ...(fileName ? {fileName} : {})
    }))
  };
  const manifestBlob = new Blob([JSON.stringify(manifest)], {type: 'application/json'});
  const manifestInfo = await inspectBlob(manifestBlob);
  assert(manifestInfo.size <= MAX_MANIFEST_BYTES, 'Backup manifest exceeds the supported size limit');
  const records = [{
    path: 'manifest.json',
    blob: manifestBlob,
    name: bytesOf('manifest.json'),
    info: manifestInfo
  }, ...checked];
  assert(records.length <= 0xffff, 'Too many backup files');
  const parts = [];
  const central = [];
  let offset = 0;
  for (const record of records) {
    const header = localHeader(record.name, record.info);
    parts.push(header, record.blob);
    central.push(centralHeader(record.name, record.info, offset));
    offset += header.length + record.info.size;
    assert(offset <= 0xffffffff, 'Backup archive exceeds ZIP format limits');
  }
  const directoryOffset = offset;
  const directorySize = central.reduce((total, entry) => total + entry.length, 0);
  assert(directoryOffset + directorySize <= 0xffffffff, 'Backup archive exceeds ZIP format limits');
  parts.push(...central, endRecord(records.length, directorySize, directoryOffset));
  const blob = new Blob(parts, {type: 'application/zip'});
  assert(blob.size <= MAX_ARCHIVE_BYTES, 'Backup archive exceeds the supported size limit');
  return {blob, manifest};
}

function readName(bytes) {
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(bytes);
  } catch (error) {
    throw new TypeError('Archive path is not valid UTF-8');
  }
}

function sameBytes(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export async function readBackupZip(file, options = {}) {
  const maxBytes = options.maxArchiveBytes ?? MAX_ARCHIVE_BYTES;
  assert(file && typeof file.slice === 'function' && Number.isSafeInteger(file.size) &&
    file.size >= 22 && file.size <= maxBytes, 'Archive exceeds the supported size limit');
  const tailStart = Math.max(0, file.size - 65557);
  const tail = new Uint8Array(await file.slice(tailStart).arrayBuffer());
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let endOffset = -1;
  for (let offset = tail.length - 22; offset >= 0; offset--) {
    if (tailView.getUint32(offset, true) === 0x06054b50) {
      const commentLength = tailView.getUint16(offset + 20, true);
      if (offset + 22 + commentLength === tail.length) {
        endOffset = offset;
        break;
      }
    }
  }
  assert(endOffset >= 0, 'ZIP end record is missing or malformed');
  const disk = tailView.getUint16(endOffset + 4, true);
  const directoryDisk = tailView.getUint16(endOffset + 6, true);
  const diskCount = tailView.getUint16(endOffset + 8, true);
  const count = tailView.getUint16(endOffset + 10, true);
  const directorySize = tailView.getUint32(endOffset + 12, true);
  const directoryOffset = tailView.getUint32(endOffset + 16, true);
  const endPosition = tailStart + endOffset;
  assert(disk === 0 && directoryDisk === 0 && diskCount === count &&
    count > 0 && count <= MAX_ENTRIES && count !== 0xffff &&
    directorySize <= MAX_DIRECTORY_BYTES &&
    directoryOffset + directorySize === endPosition, 'Multi-disk, ZIP64, or oversized directory is unsupported');

  const directory = new Uint8Array(await file.slice(directoryOffset, directoryOffset + directorySize).arrayBuffer());
  const directoryView = new DataView(directory.buffer, directory.byteOffset, directory.byteLength);
  const entries = [];
  const paths = new Set();
  let cursor = 0;
  let totalSize = 0;
  for (let index = 0; index < count; index++) {
    assert(cursor + 46 <= directory.length && directoryView.getUint32(cursor, true) === 0x02014b50,
      'Malformed ZIP central directory');
    const flags = directoryView.getUint16(cursor + 8, true);
    const method = directoryView.getUint16(cursor + 10, true);
    const crc32 = directoryView.getUint32(cursor + 16, true);
    const compressedSize = directoryView.getUint32(cursor + 20, true);
    const size = directoryView.getUint32(cursor + 24, true);
    const nameLength = directoryView.getUint16(cursor + 28, true);
    const extraLength = directoryView.getUint16(cursor + 30, true);
    const commentLength = directoryView.getUint16(cursor + 32, true);
    const startDisk = directoryView.getUint16(cursor + 34, true);
    const localOffset = directoryView.getUint32(cursor + 42, true);
    const recordLength = 46 + nameLength + extraLength + commentLength;
    assert(cursor + recordLength <= directory.length, 'Truncated ZIP central directory entry');
    const nameBytes = directory.subarray(cursor + 46, cursor + 46 + nameLength);
    const path = readName(nameBytes);
    assert(isPayloadPath(path) || path === 'manifest.json', 'Unsafe or unsupported archive path');
    assert(!paths.has(path), 'Duplicate archive path');
    assert((flags & ~0x0800) === 0 && method === 0 && compressedSize === size &&
      startDisk === 0 && compressedSize !== 0xffffffff && localOffset !== 0xffffffff,
    'Unsupported compression, encryption, or ZIP64 entry');
    assert(totalSize + size <= maxBytes, 'Archive expands beyond the supported size limit');
    totalSize += size;
    paths.add(path);
    entries.push({path, nameBytes: nameBytes.slice(), flags, method, crc32, size, localOffset});
    cursor += recordLength;
  }
  assert(cursor === directory.length, 'Unexpected central directory data');

  const ranges = [];
  for (const entry of entries) {
    assert(entry.localOffset + 30 <= directoryOffset, 'ZIP local header is out of bounds');
    const rawHeader = new Uint8Array(await file.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
    const header = new DataView(rawHeader.buffer, rawHeader.byteOffset, rawHeader.byteLength);
    assert(header.getUint32(0, true) === 0x04034b50, 'ZIP local header is malformed');
    const flags = header.getUint16(6, true);
    const method = header.getUint16(8, true);
    const crc32 = header.getUint32(14, true);
    const compressedSize = header.getUint32(18, true);
    const size = header.getUint32(22, true);
    const nameLength = header.getUint16(26, true);
    const extraLength = header.getUint16(28, true);
    const nameAndExtra = new Uint8Array(await file.slice(entry.localOffset + 30,
      entry.localOffset + 30 + nameLength + extraLength).arrayBuffer());
    const localName = nameAndExtra.subarray(0, nameLength);
    const dataStart = entry.localOffset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + size;
    assert(flags === entry.flags && method === entry.method && crc32 === entry.crc32 &&
      compressedSize === entry.size && size === entry.size &&
      sameBytes(localName, entry.nameBytes) && dataEnd <= directoryOffset,
    'ZIP local and central records disagree');
    ranges.push([entry.localOffset, dataEnd]);
    entry.blob = file.slice(dataStart, dataEnd);
  }
  ranges.sort((left, right) => left[0] - right[0]);
  assert(ranges.length > 0 && ranges[0][0] === 0, 'Unexpected data before the first ZIP entry');
  for (let index = 1; index < ranges.length; index++) {
    assert(ranges[index - 1][1] === ranges[index][0], 'Overlapping or unlisted ZIP data is not allowed');
  }
  assert(ranges[ranges.length - 1][1] === directoryOffset, 'Unlisted ZIP payload data is not allowed');

  const manifestEntry = entries.find(entry => entry.path === 'manifest.json');
  assert(manifestEntry && manifestEntry.size <= MAX_MANIFEST_BYTES, 'Backup manifest is missing or too large');
  const manifestInfo = await inspectBlob(manifestEntry.blob);
  assert(manifestInfo.crc32 === manifestEntry.crc32, 'Backup manifest CRC check failed');
  const manifestText = await manifestEntry.blob.text();
  let manifest;
  try { manifest = JSON.parse(manifestText); }
  catch (error) { throw new TypeError('Backup manifest is invalid JSON'); }
  assert(manifest && manifest.format === FORMAT && manifest.formatVersion === FORMAT_VERSION &&
    manifest.backupType === 'complete' && Array.isArray(manifest.files) &&
    manifest.files.length === entries.length - 1, 'Backup format or file list is unsupported');
  const declared = new Map();
  for (const item of manifest.files) {
    assert(item && isPayloadPath(item.path) && !declared.has(item.path) &&
      Number.isSafeInteger(item.size) && item.size >= 0 &&
      /^[0-9a-f]{64}$/.test(item.sha256) &&
      typeof item.mimeType === 'string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(item.mimeType),
    'Backup file manifest entry is malformed');
    declared.set(item.path, item);
  }
  assert(declared.has('data/state.json') && declared.size === entries.length - 1,
    'Backup state or declared file is missing');
  const files = new Map();
  // onFile: hand each verified file to the caller as soon as it is checked (so only one file is held in memory)
  // and keep metadata only in the result. Without it every verified Blob is returned, as before.
  const onFile = typeof options.onFile === 'function' ? options.onFile : null;
  // Progress: payload bytes verified so far, out of every declared file's size.
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const totalPayload = entries.reduce((sum, entry) => sum + (entry.path === 'manifest.json' ? 0 : entry.size), 0);
  let verified = 0;
  let verifiedFiles = 0;
  const report = () => onProgress && onProgress({done: verified, total: totalPayload, files: verifiedFiles, fileCount: entries.length - 1});
  report();
  for (const entry of entries) {
    if (entry.path === 'manifest.json') continue;
    const item = declared.get(entry.path);
    assert(item && item.size === entry.size, 'Archive contains an undeclared or size-mismatched file');
    const before = verified;
    const info = await inspectBlob(entry.blob, onProgress && (bytes => { verified += bytes; report(); }), true);
    verified = before + entry.size;
    verifiedFiles += 1;
    report();
    assert(info.sha256 === item.sha256 && info.crc32 === entry.crc32,
      'Backup file integrity check failed: ' + entry.path);
    // Never hand out slices of the picked file: iOS Safari's IndexedDB stores a slice of a file-backed Blob as the
    // whole file (every restored photo became the entire ZIP). Rebuild each file from the bytes just verified.
    const standalone = new Blob(info.chunks, {type: item.mimeType});
    info.chunks = null;
    assert(standalone.size === entry.size, 'Backup file copy size mismatch: ' + entry.path);
    const record = {size: info.size, sha256: info.sha256, mimeType: item.mimeType, metadata: item};
    if (onFile) {
      await onFile(entry.path, {...record, blob: standalone});
      files.set(entry.path, record);
    } else files.set(entry.path, {...record, blob: standalone});
  }
  return {manifest, files, archiveBytes: file.size, payloadBytes: totalSize};
}

// Re-check a stored copy of a verified file (for example one read back from IndexedDB staging).
export async function verifyBackupFile(blob, {size, sha256} = {}) {
  assert(blob && typeof blob.slice === 'function' && blob.size === size, 'Staged backup file size mismatch');
  const info = await inspectBlob(blob);
  assert(info.size === size && info.sha256 === sha256, 'Staged backup file integrity check failed');
  return true;
}

export const backupArchiveLimits = Object.freeze({
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxDirectoryBytes: MAX_DIRECTORY_BYTES,
  maxManifestBytes: MAX_MANIFEST_BYTES,
  maxEntries: MAX_ENTRIES,
  hashChunkBytes: CHUNK_BYTES
});
