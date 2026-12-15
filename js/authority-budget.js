(function (global) {
  'use strict';

  // UTF-8 uses at least one byte per UTF-16 code unit. Reject strings above
  // that floor without allocating an encoded copy or scanning an arbitrary length.
  function authoritySize(value, limit) {
    if (typeof value === 'string') {
      if (value.length > limit) return {bytes: value.length, exact: false, units: value.length};
      let bytes = 0;
      for (let i = 0; i < value.length; i++) {
        const code = value.charCodeAt(i);
        const next = value.charCodeAt(i + 1);
        if (code >= 0xd800 && code <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
          bytes += 4;
          i++;
        } else bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
      }
      return {bytes, exact: true, units: value.length};
    }
    if (typeof value === 'number') return {bytes: 8, exact: true, units: 0};
    if (ArrayBuffer.isView(value)) return {bytes: value.buffer.byteLength, exact: true, units: 0};
    if (value instanceof ArrayBuffer) return {bytes: value.byteLength, exact: true, units: 0};
    return {bytes: 0, exact: value == null, units: 0};
  }

  function checkedSize(value, limit) {
    const result = this.authoritySize(value, limit);
    if (result && typeof result.then === 'function') {
      Promise.resolve(result).catch(() => {});
      throw new TypeError('Authority size must be synchronous');
    }
    const {bytes, exact, units} = result || {};
    if (!Number.isSafeInteger(bytes) || bytes < 0 || typeof exact !== 'boolean' ||
        !Number.isSafeInteger(units) || units < 0) throw new TypeError('Invalid authority size result');
    const expectedUnits = typeof value === 'string' ? value.length : 0;
    let valid = units === expectedUnits;
    if (typeof value === 'string') {
      valid = valid && (units > limit ? !exact && bytes === units :
        exact && bytes >= units && bytes <= 3 * units);
    } else {
      // Non-string representations have a known cost or an unmeasured zero
      // lower bound. The reader separately rejects unsupported authority types.
      const expected = authoritySize(value, limit);
      valid = valid && bytes === expected.bytes && exact === expected.exact;
    }
    if (!valid) throw new TypeError('Inconsistent authority size result');
    return {bytes, exact, units};
  }

  function isCompatible() {
    try {
      if (this.version !== 1 || this.markerBytes !== 64 * 1024 || this.floorBytes !== 16 ||
          typeof this.authoritySize !== 'function' || this.checkedSize !== checkedSize) return false;
      // Prove the synchronous interface is usable even before an empty-store
      // startup has a marker of its own to measure.
      const exact = checkedSize.call(this, '猫', 3);
      const lower = checkedSize.call(this, 'abc', 2);
      return exact.bytes === 3 && lower.bytes === 3;
    } catch (error) { return false; }
  }

  global.MeowAuthorityBudget = Object.freeze({
    version: 1, markerBytes: 64 * 1024, floorBytes: 16, authoritySize, checkedSize, isCompatible
  });
})(globalThis);
