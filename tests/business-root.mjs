import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { canonicalJSON, decodeCanonical, hashCanonical, parseRawJSON, utf8 } from '../js/root-canonical.mjs';
import { buildBusinessRoot, immutableEntries, readBusinessRoot } from '../js/business-root.mjs';
import { openIsolatedRootStore } from '../js/isolated-root-store.mjs';
import fixtures from './photo-protection.cjs';

const { subtle } = webcrypto;
const hash = (kind, bytes) => hashCanonical(kind, bytes, subtle);
const build = (source, previous) => buildBusinessRoot(source, {subtle, previous});
const source = (logs = [], settings = {}) => ({items: [], settings, logs, stockHistory: []});
const rows = count => Array.from({length: count}, (_, id) => ({id: 'l' + id, note: '记录'.repeat(30), value: id % 100}));
const edit = (array, index, replacement) => array.map((row, i) => i === index ? replacement : row);
const bytesOf = value => utf8(canonicalJSON(value));
const canonicalEqual = (actual, expected) => assert.equal(canonicalJSON(actual), canonicalJSON(expected));
const storeMap = root => new Map(immutableEntries(root));
const memoryRead = (rootId, entries, options = {}) => readBusinessRoot(key => entries.get(key), rootId, {subtle, ...options});

async function canonicalVectors() {
  assert.equal(canonicalJSON({'10': 10, '2': 2, b: -0, a: ['é', 'e\u0301', '\ud800', '🧪', null, []]}),
    '{"10":10,"2":2,"a":["é","e\u0301","\\ud800","🧪",null,[]],"b":-0}');
  const special = parseRawJSON('{"__proto__":{"polluted":true},"prototype":null,"constructor":[],"future":true}');
  assert.equal(Object.getPrototypeOf(special), null);
  assert.equal({}.polluted, undefined);
  canonicalEqual(decodeCanonical(bytesOf(special)), special);
  assert.ok(Object.is(parseRawJSON('-0.00e35'), -0));
  assert.equal(parseRawJSON('0.10'), 0.1);
  assert.equal(parseRawJSON('5e-324'), Number.MIN_VALUE);
  assert.equal(parseRawJSON('9007199254740991'), Number.MAX_SAFE_INTEGER);
  assert.notEqual(canonicalJSON({x: null}), canonicalJSON({}));
  assert.notEqual(canonicalJSON([1, 2]), canonicalJSON([2, 1]));
  assert.notEqual(canonicalJSON(-0), canonicalJSON(0));
  const cyclic = {}; cyclic.self = cyclic;
  for (const bad of [undefined, NaN, Infinity, 9007199254740992, cyclic, Array(1), [undefined], {a: undefined},
    new Date(), new Map(), 1n, Symbol(), () => {}, {get field() { throw Error('getter executed'); }}]) {
    assert.throws(() => canonicalJSON(bad), /Unsupported|Sparse|plain/);
  }
  for (const bad of ['{"a":1,"\\u0061":2}', '{"__proto__":1,"__proto__":2}', '0.10000000000000001',
    '9007199254740991.1', '9007199254740992', '1e-9999', '1e9999', '{"a":1,}', '[01]']) {
    assert.throws(() => parseRawJSON(bad));
  }
  assert.throws(() => decodeCanonical(Uint8Array.of(0xc0, 0x80)));
  assert.throws(() => decodeCanonical(utf8('{"z":0,"a":0}')), /Noncanonical/);
  const value = bytesOf({b: 1, a: 2});
  const expected = createHash('sha256').update('meow-pantry/mp2/leaf/v1').update(Buffer.from([0])).update(value).digest('hex');
  assert.equal(await hash('leaf', value), expected);
  assert.notEqual(await hash('index', value), expected);
  assert.equal(await hashCanonical('leaf', value, null), expected);
}

async function treeOperations() {
  const blank = await build(source());
  assert.ok(blank.root.modules.items.count === 0 && blank.root.modules.items.index === null);
  canonicalEqual((await memoryRead(blank.rootId, storeMap(blank))).source, source());
  await assert.rejects(build({items: [], settings: {}, logs: []}), /four business modules/);
  const profileSource = {
    ...source(),
    cats: [{id: 'cat-1', name: '虚构猫'}],
    weightRecords: [{id: 'weight-1', catId: 'cat-1', date: '2025-01-01', weightKg: 4.2}]
  };
  const profileRoot = await build(profileSource);
  assert.deepEqual(Object.keys(profileRoot.root.modules).sort(),
    ['cats', 'items', 'logs', 'settings', 'stockHistory', 'weightRecords']);
  canonicalEqual((await memoryRead(profileRoot.rootId, storeMap(profileRoot))).source, profileSource);
  const medicalSource = {...profileSource, medicalRecords: [
    {id: 'medical-1', catId: 'cat-1', title: '虚构复诊', attachmentIds: []}
  ]};
  await assert.rejects(build(medicalSource), /Medical module support is not enabled/);
  const medicalRoot = await buildBusinessRoot(medicalSource, {subtle, previous: profileRoot, allowMedicalRecords: true});
  await assert.rejects(memoryRead(medicalRoot.rootId, storeMap(medicalRoot)), /missing module/);
  canonicalEqual((await memoryRead(medicalRoot.rootId, storeMap(medicalRoot), {allowMedicalRecords: true})).source, medicalSource);
  assert.equal(medicalRoot.root.modules.medicalRecords.count, 1);
  assert.ok(medicalRoot.stats.reused >= 3, 'existing profile and weight segments can be reused');
  const emptyMedical = {...profileSource, medicalRecords: []};
  const emptyMedicalRoot = await buildBusinessRoot(emptyMedical, {subtle, allowMedicalRecords: true});
  assert.equal(emptyMedicalRoot.root.modules.medicalRecords.count, 0);
  canonicalEqual((await memoryRead(emptyMedicalRoot.rootId, storeMap(emptyMedicalRoot), {allowMedicalRecords: true})).source, emptyMedical);
  assert.notEqual(emptyMedicalRoot.rootId, profileRoot.rootId, 'absent and empty medical modules are distinct');
  await assert.rejects(build({...source(), medicalRecords: []}), /four business modules/);
  assert.equal((await buildBusinessRoot(source(), {subtle: null})).rootId, blank.rootId);
  const initial = source(rows(2100), {currency: 'CNY', future: {b: 3, a: null}});
  const first = await build(initial);
  const again = await build({...initial, settings: {future: {a: null, b: 3}, currency: 'CNY'}});
  assert.equal(again.rootId, first.rootId);
  assert.equal(first.root.modules.logs.index.kind, 'index');
  const loaded = await memoryRead(first.rootId, storeMap(first));
  for (const update of [
    [{id: 'new-head', note: 'head'}, ...initial.logs],
    [...initial.logs, {id: 'new-tail', note: 'tail'}],
    edit(initial.logs, 1100, {id: 'l1100', note: 'local edit'}),
    initial.logs.filter((_, index) => index !== 1100),
    initial.logs.filter((_, index) => index < 64 || index >= 128)
  ]) {
    const next = await build(source(update, initial.settings), loaded);
    assert.notEqual(next.rootId, first.rootId);
    assert.ok(next.stats.reused / first.stats.records > 0.85, JSON.stringify(next.stats));
    assert.ok(next.stats.added <= 6, JSON.stringify(next.stats));
    canonicalEqual((await memoryRead(next.rootId, storeMap(next))).source, source(update, initial.settings));
  }
  const split = await build(source(rows(64)));
  assert.equal(split.root.modules.logs.index.kind, 'leaf');
  const splitRoot = await build(source([{id: 'split'}, ...rows(64)]), split);
  assert.equal(splitRoot.root.modules.logs.index.kind, 'index');
  assert.ok(splitRoot.stats.reused >= 2, 'reuse full prior leaf and settings on split');
  const reversed = source(initial.logs.slice().reverse(), {});
  const rebuilt = await build(reversed, first);
  canonicalEqual((await memoryRead(rebuilt.rootId, storeMap(rebuilt))).source, reversed);
  const large = source([{id: 'large', x: '🧪'.repeat(90000) + '\udfff'}], {avatar: '中'.repeat(110000)});
  const largeRoot = await build(large);
  assert.equal(largeRoot.root.modules.logs.index.kind, 'large-row');
  assert.equal(largeRoot.root.modules.settings.index.kind, 'large-settings');
  const fragmentSizes = immutableEntries(largeRoot).map(([, bytes]) => bytes.length).filter(length => length > 24000);
  assert.ok(fragmentSizes.length >= 4 && fragmentSizes.every(bytes => bytes <= 256 * 1024));
  canonicalEqual((await memoryRead(largeRoot.rootId, storeMap(largeRoot))).source, large);
  return {first, largeRoot};
}

async function failures({first, largeRoot}) {
  const values = storeMap(first);
  const racing = storeMap(first);
  let mutated = false;
  const readSnapshot = await memoryRead(first.rootId, racing, {
    subtle: {async digest(algorithm, input) {
      if (!mutated) {
        mutated = true;
        racing.get('root/' + first.rootDigest)[0] ^= 1;
      }
      return subtle.digest(algorithm, input);
    }}
  });
  assert.ok(mutated);
  assert.equal(readSnapshot.source.logs.length, first.root.modules.logs.count);
  const logKey = 'segment/' + first.root.modules.logs.index.digest;
  await assert.rejects(memoryRead(first.rootId, new Map()), /Missing immutable/);
  const missing = new Map(values);
  missing.delete(logKey);
  await assert.rejects(memoryRead(first.rootId, missing), /Missing immutable/);
  const wrongLength = new Map(values);
  wrongLength.set(logKey, new Uint8Array(values.get(logKey).length + 1));
  await assert.rejects(memoryRead(first.rootId, wrongLength), /length mismatch/);
  const corrupt = new Map(values);
  corrupt.set(logKey, values.get(logKey).slice());
  corrupt.get(logKey)[0] ^= 1;
  await assert.rejects(memoryRead(first.rootId, corrupt), /digest mismatch/);
  await assert.rejects(memoryRead(first.rootId, values, {limits: {depth: 0}}), /depth exceeded/);
  await assert.rejects(memoryRead(first.rootId, values, {limits: {records: 1}}), /record limit|module descriptor/);
  await assert.rejects(memoryRead(first.rootId, values, {limits: {references: 2}}), /reference limit/);
  await assert.rejects(memoryRead(first.rootId, values, {limits: {bytes: 250}}), /byte limit/);

  async function alteredRoot(root) {
    const bytes = bytesOf(root);
    const digest = await hash('root', bytes);
    values.set('root/' + digest, bytes);
    return 'r2-' + digest;
  }
  const next = structuredClone(first.root);
  delete next.modules.items;
  await assert.rejects(memoryRead(await alteredRoot(next), values), /missing module/);
  const swapped = structuredClone(first.root);
  swapped.modules.stockHistory = swapped.modules.logs;
  await assert.rejects(memoryRead(await alteredRoot(swapped), values), /module mismatch/);
  const count = structuredClone(first.root);
  count.modules.logs.index.count++;
  await assert.rejects(memoryRead(await alteredRoot(count), values), /count mismatch/);
  const wrongType = structuredClone(first.root);
  wrongType.modules.logs.index.kind = 'settings';
  await assert.rejects(memoryRead(await alteredRoot(wrongType), values), /segment type/);

  const large = storeMap(largeRoot);
  const largeKey = 'segment/' + largeRoot.root.modules.logs.index.digest;
  const largeValue = decodeCanonical(large.get(largeKey));
  const frag = largeValue.chunks.at(-1);
  large.delete('segment/' + frag.digest);
  await assert.rejects(memoryRead(largeRoot.rootId, large), /Missing immutable/);

  // Force matching hashes to exercise cycle detection independently of SHA-256's
  // practical preimage resistance. The production hashing path is unchanged.
  const hashHex = '00'.repeat(32);
  const shape = structuredClone(first.root);
  const child = {kind: 'index', digest: hashHex, count: 1, byteSize: 0};
  const self = {kind: 'index', module: 'logs', children: [child]};
  child.byteSize = bytesOf(self).length;
  child.byteSize = bytesOf(self).length;
  shape.modules.logs = {count: 1, index: child};
  const settingsRef = shape.modules.settings.index;
  const settingsBytes = values.get('segment/' + settingsRef.digest);
  settingsRef.digest = '11'.repeat(32);
  const cycle = new Map([['root/' + hashHex, bytesOf(shape)], ['segment/' + hashHex, bytesOf(self)]]);
  cycle.set('segment/' + settingsRef.digest, settingsBytes);
  await assert.rejects(memoryRead('r2-' + hashHex, cycle, {
    subtle: {digest: async (_algorithm, bytes) =>
      new Uint8Array(32).fill(new TextDecoder().decode(bytes).startsWith('meow-pantry/mp2/settings/v1') ? 17 : 0).buffer}
  }), /Cyclic immutable/);
}

function openRaw(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open('MeowPantryBusinessRootTests', 4);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function rawRequest(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', mode);
    const req = action(tx.objectStore('kv'));
    tx.oncomplete = () => resolve(req.result);
    tx.onabort = () => reject(tx.error);
  });
}

function nested(depth) {
  let value = {};
  for (let i = 0; i < depth; i++) value = {nested: value};
  return value;
}

async function storageDepthBoundaries() {
  const modules = ['settings', 'items', 'logs', 'stockHistory'];
  const indexFixture = rows(65);
  for (const module of modules) {
    for (const fragmented of [false, true]) {
      const factory = new IDBFactory();
      let store = await openIsolatedRootStore(factory);
      const db = await openRaw(factory);
      const durable = () => rawRequest(db, 'readonly', storage => storage.getAll());
      const previous = await build(source(indexFixture, {baseline: true}));
      await store.persist(previous);
      // JSON document depth starts at zero. A settings value adds one level via
      // "value", and a normal row two via "records" then its array position.
      const max = 256 - (fragmented ? 0 : module === 'settings' ? 1 : 2);
      const withDepth = (depth, updated = false) => {
        const value = nested(depth);
        if (updated) value.updated = true;
        if (fragmented) value.padding = '🧪'.repeat(70000) + '\udfff';
        const business = source(indexFixture, {baseline: true});
        if (module === 'settings') business.settings = value;
        else if (module === 'logs') business.logs = [value, ...business.logs];
        else business[module] = [value];
        return business;
      };
      try {
        for (const depth of [max - 1, max]) {
          for (const base of [undefined, previous]) {
            const business = withDepth(depth, Boolean(base));
            const root = await build(business, base);
            const segments = immutableEntries(root)
              .filter(([, bytes]) => bytes.length < 256 * 1024)
              .map(([, bytes]) => {
                try { return decodeCanonical(bytes); } catch { return undefined; }
              });
            const expectedKind = fragmented
              ? module === 'settings' ? 'large-settings' : 'large-row'
              : module === 'settings' ? 'settings' : 'leaf';
            assert.ok(segments.some(segment => segment?.module === module && segment.kind === expectedKind));
            assert.ok(await store.persist(root) > 0, 'each path must publish a new root');
            store.close();
            store = await openIsolatedRootStore(factory);
            const restored = (await store.read(root.rootId, {subtle})).source;
            canonicalEqual(restored.settings, business.settings);
            for (const field of ['items', 'logs', 'stockHistory']) {
              assert.deepEqual(restored[field].map(canonicalJSON), business[field].map(canonicalJSON));
            }
          }
        }
        const before = await durable();
        for (const base of [undefined, previous]) {
          await assert.rejects(build(withDepth(max + 1, Boolean(base)), base), /JSON depth exceeded/);
          assert.deepEqual(await durable(), before, 'rejected construction must leave all stored bytes unchanged');
        }
        canonicalEqual((await store.read(previous.rootId, {subtle})).source, source(indexFixture, {baseline: true}));
      } finally { store.close(); db.close(); }
    }
  }
}

async function rejectPersistedIllegalDepth() {
  const factory = new IDBFactory();
  const store = await openIsolatedRootStore(factory);
  const db = await openRaw(factory);
  try {
    const baseline = await build(source());
    await store.persist(baseline);
    for (const module of ['settings', 'items', 'logs', 'stockHistory']) {
      const settings = module === 'settings';
      for (const fragmented of [false, true]) {
        let kind, segment;
        if (fragmented) {
          kind = settings ? 'large-settings' : 'large-row';
          const value = utf8('{"nested":' + canonicalJSON(nested(256)) +
            ',"padding":' + JSON.stringify('🧪'.repeat(70000)) + '}');
          const chunks = [];
          const domain = 'fragment-' + module.replaceAll(/[A-Z]/g, letter => '-' + letter.toLowerCase());
          for (let i = 0; i < value.length; i += 256 * 1024) {
            const fragment = value.slice(i, i + 256 * 1024);
            const digest = await hash(domain, fragment);
            chunks.push({kind: 'fragment', digest, count: 0, byteSize: fragment.length});
            await rawRequest(db, 'readwrite', storage => storage.add(fragment, 'test-only/mp2/segment/' + digest));
          }
          segment = bytesOf({kind, module, chunks, valueSize: value.length, valueDigest: await hash('value', value)});
        } else {
          kind = settings ? 'settings' : 'leaf';
          const content = canonicalJSON(nested(settings ? 256 : 255));
          segment = utf8(settings ? '{"kind":"settings","module":"settings","value":' + content + '}' :
            '{"kind":"leaf","module":' + JSON.stringify(module) + ',"records":[' + content + ']}');
        }
        const segmentDigest = await hash(kind, segment);
        const root = structuredClone(baseline.root);
        root.modules[module] = {count: 1, index: {kind, digest: segmentDigest, count: 1, byteSize: segment.length}};
        const rootBytes = bytesOf(root);
        const rootDigest = await hash('root', rootBytes);
        await rawRequest(db, 'readwrite', storage => storage.add(segment, 'test-only/mp2/segment/' + segmentDigest));
        await rawRequest(db, 'readwrite', storage => storage.add(rootBytes, 'test-only/mp2/root/' + rootDigest));
        await assert.rejects(store.read('r2-' + rootDigest, {subtle}), /Raw JSON depth exceeded/);
      }
    }
    canonicalEqual((await store.read(baseline.rootId, {subtle})).source, source());
  } finally { store.close(); db.close(); }
}

async function persistence(first) {
  const factory = new IDBFactory();
  const a = await openIsolatedRootStore(factory);
  const b = await openIsolatedRootStore(factory);
  const db = await openRaw(factory);
  try {
    const placed = await Promise.all([a.persist(first), b.persist(first)]);
    assert.deepEqual(placed.sort((x, y) => x - y), [0, first.stats.records]);
    const [firstKey, expected] = immutableEntries(first)[0];
    const get = key => rawRequest(db, 'readonly', store => store.get('test-only/mp2/' + key));
    assert.deepEqual(await get(firstKey), expected);
    const persisted = await b.read(first.rootId, {subtle});
    assert.equal(persisted.rootId, first.rootId);
    const updated = await build(source([{id: 'new'}, ...persisted.source.logs], persisted.source.settings), persisted);
    assert.equal(await a.persist(updated), updated.stats.added);
    canonicalEqual((await b.read(updated.rootId, {subtle})).source.logs, [{id: 'new'}, ...persisted.source.logs]);

    const failing = await build(source([{id: 'fault'}], {failureProbe: true}));
    const add = IDBObjectStore.prototype.add;
    for (const quota of [false, true]) {
      let faulted = false;
      IDBObjectStore.prototype.add = function (...args) {
        if (quota && !faulted && String(args[1]).includes('test-only/mp2/')) {
          faulted = true;
          throw new DOMException('Injected quota', 'QuotaExceededError');
        }
        const request = add.apply(this, args);
        if (!quota && String(args[1]).includes('test-only/mp2/root/')) {
          request.addEventListener('success', () => this.transaction.abort(), {once: true});
        }
        return request;
      };
      try {
        await assert.rejects(a.persist(failing), quota ? {name: 'QuotaExceededError'} : /aborted/);
      } finally { IDBObjectStore.prototype.add = add; }
      for (const [key] of immutableEntries(failing)) assert.equal(await get(key), undefined);
    }
    const key = 'test-only/mp2/' + firstKey;
    await rawRequest(db, 'readwrite', store => store.put(Uint8Array.of(0), key));
    await assert.rejects(a.persist(first), /different stored bytes/);
    await assert.rejects(a.read(first.rootId, {subtle}), /digest mismatch|length mismatch/);
    assert.deepEqual(await get(firstKey), Uint8Array.of(0));
    await rawRequest(db, 'readwrite', store => store.delete(key));
    await assert.rejects(a.persist(first), /Missing immutable dependency/);
    assert.equal(await get(firstKey), undefined);
  } finally { a.close(); b.close(); db.close(); }
}

async function productionIsolation() {
  const env = await fixtures.setup(undefined, 6, {pantryHistoryHintSeen: true});
  env.local.clear();
  const page = await fixtures.boot(env, true);
  try {
    const {Storage, state} = page.MeowPantry;
    state.items[0].name = 'protocol-one';
    assert.equal(await new Promise(resolve => Storage.saveToStorage(false, resolve)), true);
    const marker = await rawRequest(env.db, 'readonly', store => store.get(fixtures.keys.commit));
    const settings = await rawRequest(env.db, 'readonly', store => store.get(fixtures.keys.settings));
    const floor = await rawRequest(env.db, 'readonly', store => store.get('mp2/authority-floor'));
    const keys = await rawRequest(env.db, 'readonly', store => store.getAllKeys());
    assert.equal(JSON.parse(marker).protocolVersion, 2);
    assert.equal(JSON.parse(marker).schemaVersion, 6);
    assert.equal(JSON.parse(settings).schemaVersion, 5);
    assert.equal(floor, 2);
    assert.ok(keys.includes(fixtures.keys.items) && keys.includes(fixtures.keys.logs));
    assert.ok(keys.some(key => String(key).includes('mp2/root/')));
    assert.ok(!((await env.factory.databases()).some(db => db.name === 'MeowPantryBusinessRootTests')));
  } finally { page.close(); env.db.close(); }
}

await canonicalVectors();
const plans = await treeOperations();
await failures(plans);
await persistence(plans.first);
await storageDepthBoundaries();
await rejectPersistedIllegalDepth();
await productionIsolation();
console.log('Canonical vectors, ordered immutable roots, storage depth boundaries, faults, concurrency and protocol 1 isolation pass');
