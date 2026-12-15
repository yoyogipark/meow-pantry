import assert from 'node:assert/strict';
import {createHash, webcrypto} from 'node:crypto';
import {
  createIncrementalSha256, digestBlobHex, digestBytes, digestHex, hasSha256, hashCanonical
} from '../js/sha256.mjs';
import {utf8} from '../js/root-canonical.mjs';

const expected = value => createHash('sha256').update(value).digest('hex');
const abc = new TextEncoder().encode('abc');
assert.equal(await digestHex(new Uint8Array(), {subtle: null}),
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
assert.equal(await digestHex(abc, {subtle: null}),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

const unicode = utf8('猫🐈 e\u0301');
const binaryBuffer = Uint8Array.from({length: 1031}, (_, index) => index * 37 & 0xff);
const offsetView = new Uint8Array(binaryBuffer.buffer, 9, 1001);
for (const bytes of [unicode, binaryBuffer, offsetView]) {
  assert.equal(await digestHex(bytes, {subtle: null}), expected(bytes));
  assert.equal(await digestHex(bytes, {subtle: webcrypto.subtle}), expected(bytes));
  assert.deepEqual(await digestBytes(bytes, {subtle: null}),
    new Uint8Array(await webcrypto.subtle.digest('SHA-256', bytes)));
}

const streamed = createIncrementalSha256();
for (let offset = 0; offset < binaryBuffer.length; offset += 13) {
  streamed.update(binaryBuffer.subarray(offset, offset + 13));
}
assert.equal(streamed.hex(), expected(binaryBuffer));
assert.throws(() => streamed.update(abc), /finalized/);
assert.throws(() => streamed.hex(), /finalized/);

const canonicalInput = utf8('{"cat":"猫","value":-0}');
const fallbackCanonical = await hashCanonical('leaf', canonicalInput, null);
const nativeCanonical = await hashCanonical('leaf', canonicalInput, webcrypto.subtle);
const domainExpected = createHash('sha256')
  .update('meow-pantry/mp2/leaf/v1\0')
  .update(canonicalInput)
  .digest('hex');
assert.equal(fallbackCanonical, domainExpected);
assert.equal(nativeCanonical, domainExpected);
assert.equal(await hashCanonical('leaf', canonicalInput), domainExpected);
assert.notEqual(await hashCanonical('index', canonicalInput, null), domainExpected);
assert.equal(hasSha256(null), true);

const blobBytes = Uint8Array.from({length: 4097}, (_, index) => index * 19 & 0xff);
const sourceBlob = new Blob([blobBytes], {type: 'application/octet-stream'});
const chunkSizes = [];
const observedBlob = {
  size: sourceBlob.size,
  slice(start, end) {
    const chunk = sourceBlob.slice(start, end);
    chunkSizes.push(chunk.size);
    return chunk;
  }
};
assert.equal(await digestBlobHex(observedBlob, {subtle: null, chunkBytes: 257}), expected(blobBytes));
assert.ok(chunkSizes.length > 1);
assert.ok(chunkSizes.every(size => size <= 257));
assert.equal(await digestBlobHex(new Blob([blobBytes.subarray(0, 64)]), {subtle: webcrypto.subtle}),
  expected(blobBytes.subarray(0, 64)));
await assert.rejects(digestBytes(abc, {subtle: {digest() { throw new Error('native failure'); }}}),
  /native failure/);
console.log('SHA-256 compatibility checks pass');
