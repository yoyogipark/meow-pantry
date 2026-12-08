import assert from 'node:assert/strict';
import {IDBObjectStore} from 'fake-indexeddb';
import {canonicalJSON, hashCanonical, utf8} from '../js/root-canonical.mjs';
import {immutableEntries, readBusinessRoot} from '../js/business-root.mjs';
import {createProtocol2Reader, protocol2ReadonlyAdapter} from '../js/protocol2-reader.mjs';
import {empty, fixture, namespace, subtle, transact} from './protocol2-fixture.mjs';

const f = await fixture();
const writer = await f.open();
const make = (adapter = f.adapter, options = {}) => createProtocol2Reader(adapter, {subtle, retries: 0, ...options});
const state = empty();
state.items = Array.from({length: 130}, (_, i) => ({id: 'i' + i, amount: -0, photo: 'photo:' + i}));
state.logs = Array.from({length: 2200}, (_, i) => ({id: 'l' + i, note: '猫\ud800', value: i / 7}));
state.stockHistory = [{id: 'large', memo: '猫'.repeat(100000)}];
state.settings = JSON.parse('{"__proto__":{"safe":true},"constructor":"preserve","unknown":{"name":"é"}}');
for (let i = 0, target = state.settings; i < 250; i++) target = target.depth = {};
const root = await f.build(state);
const next = await f.build({...state, logs: [{id: 'new'}]});
await f.publish(root, 'first');
const original = await f.capture();
const ok = await make().read();
assert.equal(ok.status, 'complete', ok.message);
assert.equal(canonicalJSON(ok.state), canonicalJSON(state));
assert.equal(Object.getPrototypeOf(ok.state.settings), null);
assert.equal(Object.is(ok.state.items[0].amount, -0), true);
const complete = await readBusinessRoot(key => f.adapter.readBatch([key], new AbortController().signal).then(v => v[0]),
  root.rootId, {subtle});
assert.deepEqual(ok.state, complete.source);
assert.ok(ok.stats.requests > ok.stats.transactions);
assert.ok(ok.stats.maxBatchBytes <= 512 * 1024);
assert.equal(ok.stats.cacheBytes, 0);
assert.deepEqual(await f.capture(), original);

const sourceBytes = immutableEntries(root).reduce((sum, [, bytes]) => sum + bytes.length, 0);
const budgets = {
  batchBytes: Math.max(...immutableEntries(root).map(([, bytes]) => bytes.length)),
  valueBytes: utf8(canonicalJSON(state.stockHistory[0])).length,
  bytes: sourceBytes,
  records: 2332
};
for (const [key, edge] of Object.entries(budgets)) {
  assert.equal((await make(f.adapter, {budget: {[key]: edge + 1}}).read()).status, 'complete', key);
  assert.equal((await make(f.adapter, {budget: {[key]: edge}}).read()).status, 'complete', key);
  const short = await make(f.adapter, {budget: {[key]: edge - 1}}).read();
  assert.equal(short.status, 'budget-exceeded', key + ': ' + short.message);
  assert.equal(short.limit, key);
  assert.equal(Object.hasOwn(short, 'state'), false);
}
for (const key of ['references', 'depth']) {
  let edge = 1;
  const max = key === 'depth' ? 12 : 128;
  while (edge <= max && (await make(f.adapter, {budget: {[key]: edge}}).read()).status !== 'complete') edge++;
  assert.ok(edge <= max);
  for (const value of [edge, edge + 1]) {
    assert.equal((await make(f.adapter, {budget: {[key]: value}}).read()).status, 'complete');
  }
  assert.equal((await make(f.adapter, {budget: {[key]: edge - 1}}).read()).limit, key);
}
for (const key of ['batchNodes', 'batchBytes', 'valueBytes', 'bytes', 'records', 'references', 'depth']) {
  for (const bad of [-1, NaN, Infinity, 1.5]) {
    assert.throws(() => make(f.adapter, {budget: {[key]: bad}}), /Invalid.*budget/);
  }
}
assert.throws(() => make(f.adapter, {budget: {typo: 1}}), /Invalid.*budget/);
let singleNodeCalls = 0;
const single = await make({...f.adapter, readBatch(keys, signal) {
  assert.equal(keys.length, 1);
  singleNodeCalls++;
  return f.adapter.readBatch(keys, signal);
}}, {budget: {batchNodes: 1}}).read();
assert.equal(single.status, 'complete');
assert.equal(singleNodeCalls, single.stats.requests - 4);
assert.deepEqual(single.state, ok.state);
assert.deepEqual(await f.capture(), original);

// Exercise actual request success followed by transaction abort, with no digest before completion.
const get = IDBObjectStore.prototype.get;
for (const domain of ['root/', 'segment/']) {
  let aborted = false;
  let digests = 0;
  IDBObjectStore.prototype.get = function (key) {
    const request = get.call(this, key);
    if (String(key).startsWith(namespace.nodePrefix + domain) && !aborted) {
      request.addEventListener('success', () => {
        assert.ok(request.result);
        if (!aborted) {
          aborted = true;
          this.transaction.abort();
        }
      });
    }
    return request;
  };
  try {
    const result = await make(f.adapter, {subtle: {digest(algorithm, bytes) {
      digests++;
      return subtle.digest(algorithm, bytes);
    }}}).read();
    assert.equal(result.status, 'database-error');
    assert.ok(aborted);
    assert.equal(digests, domain === 'root/' ? 0 : 1);
  } finally {
    IDBObjectStore.prototype.get = get;
  }
}
assert.deepEqual(await f.capture(), original);
assert.equal((await make(f.adapter, {subtle: null}).read()).status, 'crypto-unavailable');

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}
for (const point of ['before-root', 'after-root', 'before-middle', 'after-middle', 'before-final']) {
  await f.publish(root, 'first', writer, false);
  await f.publish(next, 'prepare', writer);
  await f.publish(root, 'first', writer, false);
  let reads = 0, authority = 0;
  const wrapped = {
    async readAuthority(signal) {
      if (++authority === 2 && point === 'before-final') await f.publish(next, 'next', writer, false);
      return f.adapter.readAuthority(signal);
    },
    async readBatch(keys, signal) {
      const n = ++reads;
      if ((point === 'before-root' && n === 1) || (point === 'before-middle' && n === 3)) {
        await f.publish(next, 'next', writer, false);
      }
      const result = await f.adapter.readBatch(keys, signal);
      if ((point === 'after-root' && n === 1) || (point === 'after-middle' && n === 3)) {
        await f.publish(next, 'next', writer, false);
      }
      return result;
    }
  };
  const result = await make(wrapped).read();
  assert.equal(result.status, 'baseline-changed', point);
  assert.equal(Object.hasOwn(result, 'state'), false);
}
assert.equal((await make().read()).commitId, 'next');
await f.publish(root, 'first', writer, false);
let authority = 0;
const afterFinal = await make({...f.adapter, async readAuthority(signal) {
  const values = await f.adapter.readAuthority(signal);
  if (++authority === 2) await f.publish(next, 'next', writer, false);
  return values;
}}).read();
assert.equal(afterFinal.status, 'complete');
assert.equal(afterFinal.commitId, 'first');
assert.deepEqual(afterFinal.state, ok.state);
assert.equal((await make().read()).commitId, 'next');

let changes = 0;
const racing = await make({...f.adapter, async readAuthority(signal) {
  if (++changes % 2 === 0) await f.publish(next, 'race-' + changes, writer, false);
  return f.adapter.readAuthority(signal);
}}, {retries: 2}).read();
assert.equal(racing.status, 'baseline-changed');
assert.equal(racing.stats.attempts, 3);

for (const cancel of [false, true]) {
  const blocked = deferred(), release = deferred();
  let first = true;
  const reader = make({...f.adapter, async readBatch(keys, signal) {
    const results = await f.adapter.readBatch(keys, signal);
    if (first) {
      first = false;
      blocked.resolve();
      await release.promise;
    }
    return results;
  }});
  const controller = new AbortController();
  const older = reader.read({signal: controller.signal});
  await blocked.promise;
  if (cancel) controller.abort();
  else assert.equal((await reader.read()).status, 'complete');
  release.resolve();
  const stale = await older;
  assert.equal(stale.status, cancel ? 'cancelled' : 'stale');
  assert.equal(Object.hasOwn(stale, 'state'), false);
}

async function dirty(key, value) {
  await transact(f.db, 'readwrite', store => {
    if (value === undefined) store.delete(key);
    else store.put(value, key);
  });
  const snapshot = await f.capture();
  const result = await make().read();
  assert.equal(result.status, 'integrity-error', result.message);
  assert.equal(Object.hasOwn(result, 'state'), false);
  assert.deepEqual(await f.capture(), snapshot);
}
await f.publish(root, 'first', writer, false);
const mainKey = namespace.nodePrefix + 'root/' + root.rootDigest;
const main = new Map(await f.capture()).get(mainKey);
const segment = immutableEntries(root).find(([key]) => key.startsWith('segment/'));
const segmentKey = namespace.nodePrefix + segment[0];
await dirty(segmentKey, undefined);
await transact(f.db, 'readwrite', store => store.put(segment[1], segmentKey));
await dirty(mainKey, undefined);
await dirty(mainKey, new Uint8Array(main.length));
await dirty(mainKey, new Uint8Array(512 * 1024).fill(9).subarray(0, 512 * 1024));
await transact(f.db, 'readwrite', store => store.put(main, mainKey));
await dirty(namespace.floorKey, 1);
await f.publish(root, 'first', writer, false);
await dirty(namespace.markerKey, '{"protocolVersion":1}');
await f.publish(root, 'first', writer, false);
await dirty(segmentKey, new Uint8Array(700000));
await transact(f.db, 'readwrite', store => store.put(segment[1], segmentKey));

// Authentic digests for deliberately illegal records, so structural checks run.
async function malformed(transform, {budget, expected = 'integrity-error'} = {}) {
  const all = new Map(immutableEntries(root).map(([key, bytes]) => [key, bytes]));
  const decoded = JSON.parse(new TextDecoder().decode(main));
  async function replace(ref, edit, domain = ref.kind) {
    const value = JSON.parse(new TextDecoder().decode(all.get('segment/' + ref.digest)));
    edit(value);
    const bytes = utf8(canonicalJSON(value));
    const digest = await hashCanonical(domain, bytes, subtle);
    all.set('segment/' + digest, bytes);
    return {...ref, digest, byteSize: bytes.length};
  }
  await transform(decoded, replace);
  const bytes = utf8(canonicalJSON(decoded));
  const rootDigest = await hashCanonical('root', bytes, subtle);
  all.set('root/' + rootDigest, bytes);
  await transact(f.db, 'readwrite', store => {
    for (const [key, value] of all) store.put(value, namespace.nodePrefix + key);
    store.put(f.marker({rootDigest, rootId: 'r2-' + rootDigest}, 'malformed'), namespace.markerKey);
  });
  const persisted = await f.capture();
  const result = await make(f.adapter, {budget}).read();
  assert.equal(result.status, expected, result.message);
  assert.deepEqual(await f.capture(), persisted);
}
await malformed(async (value, replace) => {
  value.modules.items.index = await replace(value.modules.items.index, node => { node.module = 'logs'; });
});
await malformed(async value => { value.modules.logs.count++; });
await malformed(async (value, replace) => {
  value.modules.stockHistory.index = await replace(value.modules.stockHistory.index, node => node.chunks.reverse());
});
await malformed(async (value, replace) => {
  value.modules.items.index = await replace(value.modules.items.index, node => { node.children[0].kind = 'settings'; });
});
await malformed(async (value, replace) => {
  value.modules.stockHistory.index = await replace(value.modules.stockHistory.index, node => { node.chunks[0].count = 1; });
});
await malformed(async (value, replace) => {
  let child = value.modules.items.index;
  for (let i = 0; i < 14; i++) {
    child = await replace(child, node => {
      for (const key of Object.keys(node)) delete node[key];
      Object.assign(node, {kind: 'index', module: 'items', children: [child]});
    });
  }
  value.modules.items.index = child;
}, {budget: {depth: 20}, expected: 'structure-limit'});

// A real SHA-256 self-reference would require a fixed point. Use a fixed digest
// only in this defence-in-depth test so traversal must encounter the active key.
const selfDigest = '7'.repeat(64);
const selfRef = {kind: 'index', digest: selfDigest, count: 1, byteSize: 0};
let selfBytes;
do {
  selfRef.byteSize = selfBytes?.length ?? 0;
  selfBytes = utf8(canonicalJSON({kind: 'index', module: 'items', children: [selfRef]}));
} while (selfBytes.length !== selfRef.byteSize);
const cyclic = JSON.parse(new TextDecoder().decode(main));
cyclic.modules.items = {count: 1, index: selfRef};
const cyclicBytes = utf8(canonicalJSON(cyclic));
const cyclicDigest = await hashCanonical('root', cyclicBytes, subtle);
await transact(f.db, 'readwrite', store => {
  store.put(cyclicBytes, namespace.nodePrefix + 'root/' + cyclicDigest);
  store.put(selfBytes, namespace.nodePrefix + 'segment/' + selfDigest);
  store.put(f.marker({rootId: 'r2-' + cyclicDigest, rootDigest: cyclicDigest}, 'cycle'), namespace.markerKey);
});
const cycleSnapshot = await f.capture();
const cycleResult = await make(f.adapter, {subtle: {digest(algorithm, bytes) {
  const domain = new TextDecoder().decode(bytes.subarray(0, bytes.indexOf(0)));
  return domain.endsWith('/index/v1') ? new Uint8Array(32).fill(0x77).buffer : subtle.digest(algorithm, bytes);
}}}).read();
assert.equal(cycleResult.status, 'integrity-error');
assert.match(cycleResult.message, /Cyclic/);
assert.deepEqual(await f.capture(), cycleSnapshot);

const noncanonical = utf8(' ' + new TextDecoder().decode(main));
const digest = await hashCanonical('root', noncanonical, subtle);
await transact(f.db, 'readwrite', store => {
  store.put(noncanonical, namespace.nodePrefix + 'root/' + digest);
  store.put(f.marker({rootId: 'r2-' + digest, rootDigest: digest}, 'noncanonical'), namespace.markerKey);
});
assert.equal((await make().read()).status, 'integrity-error');

const blank = await f.build(empty());
await f.publish(blank, 'empty');
f.db.close();
assert.equal((await make().read()).status, 'database-error');
const reopened = await f.open();
const blankResult = await make(protocol2ReadonlyAdapter(reopened, namespace)).read();
assert.equal(blankResult.status, 'complete');
assert.equal(canonicalJSON(blankResult.state), canonicalJSON(empty()));
reopened.close();
writer.close();
console.log('Bounded protocol 2 reads: durable bytes, shared validation, limits, aborts, generations and commit fences pass');

await import('./protocol2-resource-budget.mjs');
