/*
Copyright (c) 2014-2026 Chen, Yi-Cyuan

MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import sha256 from './sha256-vendor.mjs';

export const sha256Implementation = 'js-sha256@1.1.0';
export const SHA256_CHUNK_BYTES = 1024 * 1024;
const encoder = new TextEncoder();

function bytesView(input) {
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new TypeError('Expected SHA-256 input bytes');
}

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function toHex(bytes) {
  return hex(new Uint8Array(bytes));
}

function yieldToEventLoop() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

export function hasSha256(subtle = globalThis.crypto?.subtle) {
  return typeof subtle?.digest === 'function' || typeof sha256?.create === 'function';
}

export async function digestBytes(input, {subtle = globalThis.crypto?.subtle} = {}) {
  const bytes = bytesView(input);
  if (typeof subtle?.digest === 'function') {
    return new Uint8Array(await subtle.digest('SHA-256', bytes));
  }
  return new Uint8Array(sha256.create().update(bytes).arrayBuffer());
}

export async function digestHex(input, options) {
  return hex(await digestBytes(input, options));
}

export function createIncrementalSha256() {
  const state = sha256.create();
  let finished = false;
  return {
    update(input) {
      if (finished) throw new Error('SHA-256 digest is already finalized');
      state.update(bytesView(input));
      return this;
    },
    hex() {
      if (finished) throw new Error('SHA-256 digest is already finalized');
      finished = true;
      return state.hex();
    }
  };
}

export async function digestBlobHex(blob, {
  subtle = globalThis.crypto?.subtle,
  chunkBytes = SHA256_CHUNK_BYTES
} = {}) {
  if (!blob || typeof blob.slice !== 'function' || !Number.isSafeInteger(blob.size) || blob.size < 0 ||
      !Number.isSafeInteger(chunkBytes) || chunkBytes < 1) {
    throw new TypeError('Invalid SHA-256 Blob input');
  }
  if (typeof subtle?.digest === 'function' && blob.size <= chunkBytes) {
    return digestHex(await blob.slice(0, blob.size).arrayBuffer(), {subtle});
  }
  const hash = createIncrementalSha256();
  for (let offset = 0; offset < blob.size; offset += chunkBytes) {
    const bytes = await blob.slice(offset, Math.min(offset + chunkBytes, blob.size)).arrayBuffer();
    hash.update(bytes);
  }
  return hash.hex();
}

export async function hashCanonical(kind, input, subtle = globalThis.crypto?.subtle, onDigestProgress) {
  if (!/^[a-z-]+$/.test(kind)) throw new TypeError('Invalid hash domain');
  const bytes = bytesView(input);
  const prefix = encoder.encode('meow-pantry/mp2/' + kind + '/v1\0');
  const totalBytes = prefix.length + bytes.length;
  if (typeof subtle?.digest === 'function') {
    const combined = new Uint8Array(totalBytes);
    combined.set(prefix);
    combined.set(bytes, prefix.length);
    onDigestProgress?.(combined.length, combined.length);
    return toHex(await subtle.digest('SHA-256', combined));
  }
  if (!hasSha256(subtle)) throw new Error('SHA-256 implementation unavailable');
  const hash = sha256.create();
  hash.update(prefix);
  onDigestProgress?.(prefix.length, 512);
  for (let offset = 0; offset < bytes.length; offset += SHA256_CHUNK_BYTES) {
    const end = Math.min(offset + SHA256_CHUNK_BYTES, bytes.length);
    hash.update(bytes.subarray(offset, end));
    onDigestProgress?.(end - offset, 512);
    if (end < bytes.length) await yieldToEventLoop();
  }
  return hash.hex();
}
