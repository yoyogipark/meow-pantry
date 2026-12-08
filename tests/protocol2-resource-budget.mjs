import assert from 'node:assert/strict';
import {immutableEntries} from '../js/business-root.mjs';
import {createProtocol2Reader, protocol2TrialBudget} from '../js/protocol2-reader.mjs';
import {empty, fixture, namespace, subtle, transact} from './protocol2-fixture.mjs';

const f = await fixture();
const writer = await f.open();
const root = await f.build(empty());
const rootKey = namespace.nodePrefix + 'root/' + root.rootDigest;
const marker = f.marker(root, 'fix-01');
const encoder = new TextEncoder();
const config = (adapter = f.adapter, options = {}) => createProtocol2Reader(adapter, {subtle, retries: 0, ...options});
await f.publish(root, 'fix-01');

const set = (key, value) => transact(writer, 'readwrite', store => store.put(value, key));
function inspectStored(value) {
  if (Array.isArray(value)) return value.map(inspectStored);
  if (value instanceof ArrayBuffer) return {type: 'ArrayBuffer', backing: new Uint8Array(value)};
  if (!ArrayBuffer.isView(value)) return value;
  return {type: value.constructor.name, byteOffset: value.byteOffset, byteLength: value.byteLength,
    backing: new Uint8Array(value.buffer)};
}
async function snapshot() {
  return (await f.capture()).map(([key, value]) => [key, inspectStored(value)]);
}
async function protectedResult(read, status, limit) {
  const before = await snapshot();
  const result = await read();
  assert.equal(result.status, status, result.message);
  assert.equal(result.limit, limit);
  assert.equal(Object.hasOwn(result, 'state'), false);
  assert.deepEqual(await snapshot(), before);
  return result;
}
function paddedMarker(bytes, suffix = '') {
  const bare = marker.slice(0, -1) + ',"extension":"' + suffix + '"}';
  return bare.slice(0, -2) + 'x'.repeat(bytes - encoder.encode(bare).length) + '"}';
}

const largeMarker = paddedMarker(6291672);
assert.equal(largeMarker.length, 6291672);
await set(namespace.markerKey, largeMarker);
const oversized = await protectedResult(() => config().read(), 'budget-exceeded', 'markerBytes');
assert.equal(oversized.stats.authorityParses, 0);
assert.equal(oversized.stats.readBytes, 0);
assert.equal(oversized.stats.initialAuthorityBytes, 6291680);
assert.equal(oversized.stats.authorityBytesExact, false);
await set(namespace.markerKey, '!'.repeat(64 * 1024 + 1));
assert.equal((await protectedResult(() => config().read(), 'budget-exceeded', 'markerBytes')).stats.authorityParses, 0);

for (const suffix of ['', '猫', '🐈', '\ud800', '\udc00']) {
  for (const delta of [-1, 0, 1]) {
    const size = protocol2TrialBudget.markerBytes + delta;
    const raw = paddedMarker(size, suffix);
    assert.equal(encoder.encode(raw).length, size);
    await set(namespace.markerKey, raw);
    if (delta > 0) {
      const failing = await protectedResult(() => config().read(), 'budget-exceeded', 'markerBytes');
      assert.equal(failing.stats.authorityParses, 0);
      assert.equal((await config(f.adapter, {budget: {markerBytes: size}}).read()).status, 'complete');
    } else {
      const ok = await config().read();
      assert.equal(ok.status, 'complete');
      assert.equal(ok.stats.initialAuthorityBytes, size + 8);
      assert.equal(ok.stats.finalAuthorityBytes, size + 8);
      assert.equal(ok.stats.authorityPeakBytes, (size + 8) * 2);
      assert.equal(ok.stats.authorityPeakCodeUnits, raw.length * 2);
      assert.equal(ok.stats.totalReadBytes, ok.stats.backingReadBytes + (size + 8) * 2);
      assert.equal(ok.stats.authorityBytesExact, true);
    }
  }
}
for (const [key, value, status, limit] of [
  [namespace.floorKey, '2'.repeat(17), 'budget-exceeded', 'floorBytes'],
  [namespace.floorKey, '猫'.repeat(6), 'budget-exceeded', 'floorBytes'],
  [namespace.floorKey, '2', 'integrity-error', undefined],
  [namespace.floorKey, {protocol: 2}, 'integrity-error', undefined],
  [namespace.markerKey, new Uint8Array(70000), 'budget-exceeded', 'markerBytes'],
  [namespace.markerKey, {rootId: root.rootId}, 'integrity-error', undefined]
]) {
  await set(namespace.floorKey, 2);
  await set(namespace.markerKey, marker);
  await set(key, value);
  await protectedResult(() => config().read(), status, limit);
}
await set(namespace.floorKey, 2);
await set(namespace.markerKey, marker);
assert.equal((await config(f.adapter, {budget: {floorBytes: 8}}).read()).status, 'complete');
for (const [key, values] of Object.entries({
  markerBytes: [0, -1, NaN, Infinity, 1.5, 2 ** 53, 1048577],
  floorBytes: [0, -1, NaN, Infinity, 1.5, 2 ** 53, 7, 257]
})) for (const value of values) {
  assert.throws(() => config(f.adapter, {budget: {[key]: value}}), /budget/i);
}

for (const when of ['final', 'retry', 'cancelled']) {
  await set(namespace.markerKey, marker);
  let reads = 0;
  const controller = new AbortController();
  const grown = paddedMarker(65537, '猫');
  const adapter = {...f.adapter, async readAuthority(signal) {
    reads++;
    if (reads === 2 && when === 'retry') await set(namespace.markerKey, paddedMarker(256));
    if (reads === (when === 'retry' ? 3 : 2)) await set(namespace.markerKey, grown);
    const values = await f.adapter.readAuthority(signal);
    if (reads === 2 && when === 'cancelled') controller.abort();
    return values;
  }};
  const out = await config(adapter, {retries: 1}).read({signal: controller.signal});
  assert.equal(out.status, when === 'cancelled' ? 'cancelled' : 'budget-exceeded');
  assert.equal(Object.hasOwn(out, 'state'), false);
  assert.equal(out.stats.authorityParses, 1);
  const after = await snapshot();
  assert.equal(new Map(after).get(namespace.markerKey), grown);
  assert.equal((await config().read()).status, 'budget-exceeded');
  assert.deepEqual(await snapshot(), after);
  if (when === 'retry') {
    assert.equal(out.stats.attempts, 2);
    assert.equal(out.stats.retryReadBytes, 65545);
    assert.equal(out.stats.attemptUsage[1].initialAuthorityBytes, 65545);
    assert.equal(out.stats.finalAuthorityBytes, 264);
  }
}
await set(namespace.markerKey, marker);
let churn = 0;
const churned = await config({...f.adapter, async readAuthority(signal) {
  if (++churn % 2 === 0) await set(namespace.markerKey, paddedMarker(255 + churn));
  return f.adapter.readAuthority(signal);
}}, {retries: 2}).read();
assert.equal(churned.status, 'baseline-changed');
assert.equal(churned.stats.authorityParses, 3);
assert.equal(churned.stats.attemptUsage.length, 3);
const costs = usage => usage.backingBytes + usage.initialAuthorityBytes + usage.finalAuthorityBytes;
assert.equal(churned.stats.totalReadBytes, churned.stats.attemptUsage.reduce((sum, item) => sum + costs(item), 0));
assert.equal(churned.stats.retryReadBytes, churned.stats.attemptUsage.slice(1).reduce((sum, item) => sum + costs(item), 0));
await set(namespace.markerKey, marker);

const originalRoot = new Map(await f.capture()).get(rootKey);
assert.equal(originalRoot.byteLength, 374);
function paddedView(bytes, capacity, offset = 0) {
  const view = new Uint8Array(new ArrayBuffer(capacity), offset, bytes.length);
  view.set(bytes);
  return view;
}
const disguised = paddedView(originalRoot, 8 * 1024 * 1024, 128);
await set(rootKey, disguised);
const badRoot = new Map(await f.capture()).get(rootKey);
assert.equal(badRoot.byteOffset, 128);
assert.equal(badRoot.byteLength, 374);
assert.equal(badRoot.buffer.byteLength, 8 * 1024 * 1024);
const noHash = {digest() { assert.fail('invalid backing reached hashing'); }};
const oversizedBacking = await protectedResult(() => config(f.adapter, {subtle: noHash}).read(), 'budget-exceeded', 'batchBytes');
assert.equal(oversizedBacking.stats.backingReadBytes, 8388608);
assert.equal(oversizedBacking.stats.maxBatchBackingBytes, 8388608);
assert.equal(oversizedBacking.stats.readBytes, 374);
assert.ok(oversizedBacking.stats.combinedWorkPeakBytes >= 8388608);
for (const value of [
  paddedView(originalRoot, 512), paddedView(originalRoot, 512, 1),
  new DataView(originalRoot.buffer), originalRoot.buffer, new Uint16Array(187), new Uint8Array(375)
]) {
  await set(rootKey, value);
  await protectedResult(() => config().read(), 'integrity-error');
}
await set(rootKey, originalRoot);
assert.equal((await config().read()).status, 'complete');

const storedSettings = immutableEntries(root).find(([key]) => key.startsWith('segment/'));
await set(namespace.nodePrefix + storedSettings[0], paddedView(storedSettings[1], storedSettings[1].length + 1));
await protectedResult(() => config().read(), 'integrity-error');
await set(namespace.nodePrefix + storedSettings[0], storedSettings[1]);

const business = await f.build({...empty(), settings: {memo: '猫'.repeat(100000)},
  logs: Array.from({length: 150}, (_, i) => ({id: 'log-' + i, field: i})),
  stockHistory: [{id: 'history'}], items: [{id: 'item'}]});
await f.publish(business, 'nodes', writer);
const all = immutableEntries(business);
const json = new TextDecoder();
const nodes = ['settings', 'items', 'logs', 'stockHistory'].map(module =>
  all.find(([, bytes]) => {
    try {
      const value = JSON.parse(json.decode(bytes));
      return value.module === module && (value.kind === 'leaf' || value.kind === 'large-settings');
    } catch { return false; }
  }));
nodes.push(all.find(([, bytes]) => json.decode(bytes).startsWith('{"children":')));
nodes.push(all.find(([, bytes]) => bytes.byteLength === 256 * 1024));
for (const [key, bytes] of nodes) {
  const stored = namespace.nodePrefix + key;
  await set(stored, paddedView(bytes, bytes.length + 1));
  await protectedResult(() => config().read(), 'integrity-error');
  await set(stored, bytes);
}
assert.equal((await config().read()).status, 'complete');

const leaves = all.filter(([, bytes]) => json.decode(bytes).includes('"kind":"leaf","module":"logs"'));
assert.ok(leaves.length >= 2);
const firstTwo = leaves.slice(0, 2);
const shared = new ArrayBuffer(300000);
let offset = 0;
const sharedViews = firstTwo.map(([, bytes]) => {
  const view = new Uint8Array(shared, offset, bytes.length);
  view.set(bytes);
  offset += bytes.length;
  return view;
});
await set('test/shared-backing', sharedViews);
const sharedAdapter = {...f.adapter, async readBatch(keys, signal) {
  const results = await f.adapter.readBatch(keys, signal);
  const indexes = firstTwo.map(([key]) => keys.indexOf(key));
  if (indexes.every(index => index >= 0)) {
    const views = await transact(f.db, 'readonly', store => {
      const req = store.get('test/shared-backing');
      return () => req.result;
    });
    assert.equal(views[0].buffer, views[1].buffer);
    indexes.forEach((index, i) => { results[index] = views[i]; });
  }
  return results;
}};
const sharedResult = await protectedResult(() => config(sharedAdapter).read(), 'integrity-error');
assert.ok(sharedResult.stats.maxBatchBackingBytes >= 300000 && sharedResult.stats.maxBatchBackingBytes < 512 * 1024);
for (const [key, bytes] of firstTwo) await set(namespace.nodePrefix + key, paddedView(bytes, 300000));
const accumulated = await protectedResult(() => config().read(), 'budget-exceeded', 'batchBytes');
assert.ok(accumulated.stats.maxBatchBackingBytes >= 600000);
for (const [key, bytes] of firstTwo) await set(namespace.nodePrefix + key, bytes);
assert.equal((await config().read()).status, 'complete');

await f.publish(root, 'fix-01', writer, false);
for (const releaseKind of ['ok', 'sync', 'async']) {
  for (const readKind of ['success', 'database-error', 'budget-exceeded', 'cancelled', 'replacement']) {
    const controller = new AbortController();
    let released = 0;
    let reader;
    const adapter = {...f.adapter, async acquireRootLease() {
      return {release() {
        released++;
        if (releaseKind === 'sync') throw new Error('release fault');
        if (releaseKind === 'async') return Promise.reject(new Error('release fault'));
      }};
    }, async readBatch(keys, signal) {
      if (readKind === 'database-error') throw new Error('read fault');
      if (readKind === 'cancelled') controller.abort();
      if (readKind === 'replacement') reader.invalidate();
      return f.adapter.readBatch(keys, signal);
    }};
    reader = config(adapter, {budget: readKind === 'budget-exceeded' ? {batchBytes: 1} : {}});
    const before = await snapshot();
    const out = await reader.read({signal: controller.signal});
    const expected = readKind === 'success' ? releaseKind === 'ok' ? 'complete' : 'lease-release-error'
      : readKind === 'replacement' ? 'stale' : readKind;
    assert.equal(out.status, expected);
    assert.equal(Object.hasOwn(out, 'state'), expected === 'complete');
    assert.equal(out.stats.leaseReleaseErrors.length, Number(releaseKind !== 'ok'));
    assert.equal(released, 1);
    assert.deepEqual(await snapshot(), before);
  }
}
const unavailable = await config({...f.adapter, async acquireRootLease() {
  throw new Error('lease read fault');
}}).read();
assert.equal(unavailable.status, 'lease-acquire-error');
assert.equal((await config({...f.adapter, async acquireRootLease() { return null; }}).read()).status, 'lease-invalidated');
let attempts = 0, releases = 0;
const retried = await config({...f.adapter, async acquireRootLease() {
  attempts++;
  return {release() { releases++; return Promise.reject(new Error('release fault')); }};
}, async readAuthority(signal) {
  if (attempts === 1) await set(namespace.markerKey, paddedMarker(350));
  return f.adapter.readAuthority(signal);
}}, {retries: 1}).read();
assert.equal(retried.status, 'lease-release-error');
assert.equal(attempts, 2);
assert.equal(releases, 2);
assert.equal(retried.stats.leaseReleaseErrors.length, 2);

writer.close();
f.db.close();
console.log('Authority budgets, physical batch buffers, and independent lease error classification pass');
