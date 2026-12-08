const FORMAT = 'meow-pantry-backup';
const FORMAT_VERSION = 1;
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const MAX_DIRECTORY_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10000;
const CHUNK_BYTES = 1024 * 1024;

const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);
const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < CRC_TABLE.length; index++) {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  CRC_TABLE[index] = value >>> 0;
}

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function rotateRight(value, count) {
  return value >>> count | value << 32 - count;
}

class Sha256 {
  constructor() {
    this.state = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    this.buffer = new Uint8Array(64);
    this.bufferLength = 0;
    this.byteLength = 0;
  }

  update(input) {
    this.byteLength += input.length;
    let offset = 0;
    while (offset < input.length) {
      const count = Math.min(64 - this.bufferLength, input.length - offset);
      this.buffer.set(input.subarray(offset, offset + count), this.bufferLength);
      this.bufferLength += count;
      offset += count;
      if (this.bufferLength === 64) {
        this.process(this.buffer);
        this.bufferLength = 0;
      }
    }
  }

  process(block) {
    const words = new Uint32Array(64);
    const view = new DataView(block.buffer, block.byteOffset, 64);
    for (let index = 0; index < 16; index++) words[index] = view.getUint32(index * 4);
    for (let index = 16; index < 64; index++) {
      const x = words[index - 15];
      const y = words[index - 2];
      const s0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ x >>> 3;
      const s1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ y >>> 10;
      words[index] = (words[index - 16] + s0 + words[index - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = this.state;
    for (let index = 0; index < 64; index++) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = e & f ^ ~e & g;
      const t1 = (h + s1 + choice + SHA_K[index] + words[index]) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = a & b ^ a & c ^ b & c;
      const t2 = (s0 + majority) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
    this.state[4] = (this.state[4] + e) >>> 0;
    this.state[5] = (this.state[5] + f) >>> 0;
    this.state[6] = (this.state[6] + g) >>> 0;
    this.state[7] = (this.state[7] + h) >>> 0;
  }

  digest() {
    const bitLength = this.byteLength * 8;
    this.buffer[this.bufferLength++] = 0x80;
    if (this.bufferLength > 56) {
      this.buffer.fill(0, this.bufferLength);
      this.process(this.buffer);
      this.bufferLength = 0;
    }
    this.buffer.fill(0, this.bufferLength, 56);
    const view = new DataView(this.buffer.buffer);
    view.setUint32(56, Math.floor(bitLength / 0x100000000));
    view.setUint32(60, bitLength >>> 0);
    this.process(this.buffer);
    return Array.from(this.state, value => value.toString(16).padStart(8, '0')).join('');
  }
}

function crcUpdate(crc, bytes) {
  let value = crc;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff] ^ value >>> 8;
  return value >>> 0;
}

async function inspectBlob(blob) {
  assert(blob && typeof blob.slice === 'function' && Number.isSafeInteger(blob.size), 'Invalid backup file');
  const hash = new Sha256();
  let crc = 0xffffffff;
  for (let offset = 0; offset < blob.size; offset += CHUNK_BYTES) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK_BYTES).arrayBuffer());
    hash.update(bytes);
    crc = crcUpdate(crc, bytes);
  }
  return {size: blob.size, sha256: hash.digest(), crc32: (crc ^ 0xffffffff) >>> 0};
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

export async function createBackupZip(payloads, {exportedAt, schemaVersion} = {}) {
  assert(Array.isArray(payloads) && payloads.length > 0 && payloads.length < MAX_ENTRIES,
    'Invalid backup file list');
  const seen = new Set();
  const checked = [];
  for (const payload of payloads) {
    const path = payload && payload.path;
    assert(isPayloadPath(path) && !seen.has(path), 'Invalid or duplicate backup path');
    assert(payload.blob && typeof payload.blob.slice === 'function' &&
      Number.isSafeInteger(payload.blob.size) && payload.blob.size <= 0xffffffff, 'Invalid backup payload');
    assert(typeof payload.mimeType === 'string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(payload.mimeType),
      'Invalid backup MIME type');
    seen.add(path);
    const info = await inspectBlob(payload.blob);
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
  for (const entry of entries) {
    if (entry.path === 'manifest.json') continue;
    const item = declared.get(entry.path);
    assert(item && item.size === entry.size, 'Archive contains an undeclared or size-mismatched file');
    const info = await inspectBlob(entry.blob);
    assert(info.sha256 === item.sha256 && info.crc32 === entry.crc32,
      'Backup file integrity check failed: ' + entry.path);
    files.set(entry.path, {blob: entry.blob, size: info.size, sha256: info.sha256, mimeType: item.mimeType, metadata: item});
  }
  return {manifest, files, archiveBytes: file.size, payloadBytes: totalSize};
}

export const backupArchiveLimits = Object.freeze({
  maxArchiveBytes: MAX_ARCHIVE_BYTES,
  maxDirectoryBytes: MAX_DIRECTORY_BYTES,
  maxManifestBytes: MAX_MANIFEST_BYTES,
  maxEntries: MAX_ENTRIES,
  hashChunkBytes: CHUNK_BYTES
});
