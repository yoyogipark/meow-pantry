export const canonicalVersion = 1;
const maxDepth = 256;
const encoder = new TextEncoder();

function numberText(value) {
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
    throw new TypeError('Unsupported canonical number');
  }
  return Object.is(value, -0) ? '-0' : JSON.stringify(value);
}

export function canonicalJSON(value) {
  const ancestors = new Set();
  function encode(node, depth) {
    if (depth > maxDepth) throw new TypeError('Canonical JSON depth exceeded');
    if (node === null || typeof node === 'boolean' || typeof node === 'string') return JSON.stringify(node);
    if (typeof node === 'number') return numberText(node);
    if (typeof node !== 'object' || ancestors.has(node)) throw new TypeError('Unsupported or cyclic canonical value');

    const isArray = Array.isArray(node);
    const prototype = Object.getPrototypeOf(node);
    if (!isArray && prototype !== Object.prototype && prototype !== null) throw new TypeError('Expected a plain JSON object');
    const keys = Reflect.ownKeys(node);
    if (isArray && keys.length !== node.length + 1) throw new TypeError('Sparse array or extra array fields');
    ancestors.add(node);
    try {
      const encodeField = key => {
        const descriptor = Object.getOwnPropertyDescriptor(node, key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, 'value')) throw new TypeError('Unsupported JSON property');
        return encode(descriptor.value, depth + 1);
      };
      if (isArray) {
        return '[' + Array.from({length: node.length}, (_, index) => encodeField(String(index))).join(',') + ']';
      }
      if (keys.some(key => typeof key !== 'string')) throw new TypeError('Symbol JSON property');
      return '{' + keys.sort().map(key => JSON.stringify(key) + ':' + encodeField(key)).join(',') + '}';
    } finally { ancestors.delete(node); }
  }
  return encode(value, 0);
}

// Compare decimal token values before binary64 rounding can collapse distinct inputs.
function decimalIdentity(token) {
  const [mantissa, exponent = '0'] = token.toLowerCase().split('e');
  const negative = mantissa[0] === '-';
  const [whole, fraction = ''] = (negative ? mantissa.slice(1) : mantissa).split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return negative ? '-0' : '0';
  const trimmed = digits.replace(/0+$/, '');
  const significantExponent = exponent.replace(/^([+-]?)0+(?=\d)/, '$1');
  if (significantExponent.replace(/^[+-]/, '').length > 12) throw new TypeError('Unsupported JSON exponent');
  const scale = Number(significantExponent) - fraction.length + digits.length - trimmed.length;
  return (negative ? '-' : '') + trimmed + 'e' + scale;
}

// This parser checks raw property names and number tokens before information is lost.
export function parseRawJSON(text) {
  if (typeof text !== 'string') throw new TypeError('Expected raw JSON text');
  const tokens = /[\x20\x09\x0a\x0d]*("(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\],:])/y;
  let offset = 0;
  function next() {
    tokens.lastIndex = offset;
    const match = tokens.exec(text);
    if (!match) throw new SyntaxError('Invalid raw JSON at offset ' + offset);
    offset = tokens.lastIndex;
    return match[1];
  }
  function parse(token, depth) {
    if (depth > maxDepth) throw new SyntaxError('Raw JSON depth exceeded');
    if (token === '[' || token === '{') {
      const array = token === '[';
      const result = array ? [] : Object.create(null);
      const end = array ? ']' : '}';
      let part = next();
      if (part === end) return result;
      for (;;) {
        if (array) result.push(parse(part, depth + 1));
        else {
          if (part[0] !== '"' || next() !== ':') throw new SyntaxError('Invalid JSON object member');
          const key = JSON.parse(part);
          if (Object.hasOwn(result, key)) throw new SyntaxError('Duplicate JSON property: ' + key);
          result[key] = parse(next(), depth + 1);
        }
        part = next();
        if (part === end) return result;
        if (part !== ',') throw new SyntaxError('Expected JSON separator');
        part = next();
      }
    }
    if (token[0] === '"') return JSON.parse(token);
    if (token === 'null') return null;
    if (token === 'true' || token === 'false') return token === 'true';
    if (!/^-?\d/.test(token)) throw new SyntaxError('Expected JSON value');
    const value = Number(token);
    if (decimalIdentity(token) !== decimalIdentity(numberText(value))) {
      throw new TypeError('JSON number cannot be converted losslessly');
    }
    return value;
  }
  const value = parse(next(), 0);
  if (/[^\x20\x09\x0a\x0d]/.test(text.slice(offset))) throw new SyntaxError('Trailing JSON content');
  return value;
}

export function utf8(text) {
  return encoder.encode(text);
}

export function sameBytes(left, right) {
  return left instanceof Uint8Array && right instanceof Uint8Array &&
    left.length === right.length && left.every((byte, index) => byte === right[index]);
}

export function decodeCanonical(bytes) {
  const text = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
  const value = parseRawJSON(text);
  if (canonicalJSON(value) !== text) throw new TypeError('Noncanonical stored JSON');
  return value;
}

export async function hashCanonical(kind, bytes, subtle = globalThis.crypto?.subtle) {
  if (!subtle || typeof subtle.digest !== 'function') throw new Error('Web Crypto SHA-256 unavailable');
  if (!/^[a-z-]+$/.test(kind)) throw new TypeError('Invalid hash domain');
  // UTF-8/ASCII prefix ends with one byte 0x00, not two visible escape characters.
  const prefix = utf8('meow-pantry/mp2/' + kind + '/v1\0');
  const input = new Uint8Array(prefix.length + bytes.length);
  input.set(prefix);
  input.set(bytes, prefix.length);
  const digest = await subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
