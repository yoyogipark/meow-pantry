const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createReleaseInstaller } = require('../scripts/release-installer');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-install-'));
const scope = 'https://installer.test/meow-pantry/';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const run = (script, ...args) => execFileSync(process.execPath, [script, ...args], {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
}).trim();
const pause = () => {
  let release;
  const waiting = new Promise(resolve => { release = resolve; });
  return { waiting, release };
};

class CacheStorage {
  constructor() {
    this.data = new Map();
    this.writes = [];
    this.deleted = [];
  }

  async keys() { return [...this.data.keys()]; }
  async delete(name) { this.deleted.push(name); return this.data.delete(name); }
  async match(url, { cacheName }) { return this.data.get(cacheName)?.get(url)?.clone(); }
  async open(name) {
    if (!this.data.has(name)) this.data.set(name, new Map());
    const entries = this.data.get(name);
    return {
      keys: async () => [...entries.keys()].map(url => ({ url })),
      match: async url => entries.get(url)?.clone(),
      put: async (url, response) => {
        this.beforeWrite?.(url);
        this.writes.push(url);
        entries.set(url, response.clone());
      }
    };
  }
}

function fixtures() {
  const store = path.join(temp, 'site');
  const id = run('scripts/pages-artifact.cjs', 'build-versioned', store).split(' ').at(-1);
  const worker = run('scripts/pages-install-worker.cjs', 'build', store);
  assert.equal(run('scripts/pages-install-worker.cjs', 'verify', store), worker);
  assert.equal(run('scripts/pages-install-worker.cjs', 'build', store), worker);
  execFileSync(process.execPath, ['--check', worker]);
  const workerSource = fs.readFileSync(worker, 'utf8');
  assert.match(workerSource, /'ACTIVATE_RELEASE'/);
  assert.match(workerSource, /'LIST_COMPLETE_RELEASES'/);
  assert.match(workerSource, /if \(!approved \|\| !await cache\.delete\(activationKey\)\) return;\s*await self\.clients\.claim\(\)/);
  assert.match(workerSource, /addEventListener\('fetch'/);
  const release = path.join(store, 'releases', id);
  const manifest = JSON.parse(fs.readFileSync(path.join(release, 'release-manifest.json')));

  function packageFrom(record, changed = new Map()) {
    const { releaseId, packageDigest, ...identity } = record;
    const digest = hash(JSON.stringify(identity));
    const packageId = 'workspace-' + digest;
    const bytes = Buffer.from(JSON.stringify({ ...identity, releaseId: packageId, packageDigest: digest }, null, 2) + '\n');
    const base = scope + 'releases/' + packageId + '/';
    const entries = new Map(record.files.map(file => [file.path,
      { body: changed.get(file.path) ?? fs.readFileSync(path.join(release, file.path)), mime: file.contentType }]));
    entries.set('release-manifest.json', { body: bytes, mime: 'application/manifest+json' });
    const descriptor = { releaseId: packageId, manifestSha256: hash(bytes), files: record.files.map(file => file.path) };
    return { base, descriptor, entries, manifest: record };
  }

  const a = packageFrom(manifest);
  assert.equal(a.descriptor.releaseId, id);
  assert.ok(workerSource.includes(a.descriptor.manifestSha256));
  const bManifest = structuredClone(manifest);
  const file = bManifest.files.find(file => file.path === 'js/covers.js');
  const bBytes = Buffer.concat([a.entries.get(file.path).body, Buffer.from('\n/* B */\n')]);
  file.size = bBytes.length;
  file.sha256 = hash(bBytes);
  const b = packageFrom(bManifest, new Map([[file.path, bBytes]]));
  fs.appendFileSync(worker, '// unexpected\n');
  assert.throws(() => run('scripts/pages-install-worker.cjs', 'build', store), /does not match the verified release/);
  return { a, b, packageFrom };
}

function setup(pkg, caches = new CacheStorage(), options = {}) {
  const requests = [];
  const localScope = options.scope || scope;
  const descriptor = options.descriptor ?? pkg.descriptor;
  const base = new URL('releases/' + descriptor.releaseId + '/', localScope).href;
  const fetch = async (url, init) => {
    requests.push(url);
    assert.ok(url.startsWith(base), url);
    assert.deepEqual(init, { cache: 'no-store', redirect: 'error', mode: 'same-origin', credentials: 'same-origin' });
    const file = new URL(url.slice(base.length), base).pathname.slice(new URL(base).pathname.length) || 'index.html';
    const entry = pkg.entries.get(file);
    const patch = await options.patch?.({ url, file, entry }) || {};
    const response = new Response(patch.body ?? entry?.body ?? '', {
      status: patch.status ?? (entry ? 200 : 404), headers: { 'content-type': patch.mime ?? entry?.mime ?? 'text/plain' }
    });
    Object.defineProperties(response, {
      url: { value: patch.finalUrl ?? url }, type: { value: patch.type ?? 'basic' },
      redirected: { value: patch.redirected ?? false }
    });
    return response;
  };
  const installer = createReleaseInstaller(descriptor, { scope: localScope, caches, fetch, crypto: webcrypto, Response });
  return { ...installer, caches, requests };
}

const marker = '/.meow-install-complete';
const missing = 'js/protocol2-reader.mjs';
const target = x => x.file === missing;
const status = awaitable => awaitable.then(result => result.state);

async function main() {
  const { a, b, packageFrom } = fixtures();
  const primary = setup(a);
  assert.equal(await status(primary.inspect()), 'not-installed');
  const installed = await primary.install();
  assert.equal(installed.reused, false);
  assert.equal(await status(primary.inspect()), 'complete');
  assert.equal(primary.requests.length, a.manifest.precache.length + 2);
  assert.equal(primary.caches.writes.length, a.manifest.precache.length + 3);
  assert.ok(primary.caches.writes.at(-1).endsWith(marker));
  assert.equal(primary.caches.data.get(installed.cacheName).size, a.manifest.precache.length + 3);

  const existing = setup(a, primary.caches, { patch() { throw new Error('No network'); } });
  assert.equal((await existing.install()).reused, true);
  assert.deepEqual(existing.requests, []);
  const different = setup(b, primary.caches);
  const bInstalled = await different.install();
  assert.notEqual(installed.cacheName, bInstalled.cacheName);
  const aCoverRoute = a.manifest.precache.find(route => route.startsWith('js/covers.js'));
  const bCoverRoute = b.manifest.precache.find(route => route.startsWith('js/covers.js'));
  assert.ok(aCoverRoute && bCoverRoute);
  assert.notDeepEqual(Buffer.from(await primary.caches.data.get(installed.cacheName).get(a.base + aCoverRoute).arrayBuffer()),
    Buffer.from(await primary.caches.data.get(bInstalled.cacheName).get(b.base + bCoverRoute).arrayBuffer()));
  const otherScope = setup(a, primary.caches, { scope: 'https://installer.test/other/' });
  assert.equal(await status(otherScope.inspect()), 'not-installed');
  assert.notEqual((await otherScope.install()).cacheName, installed.cacheName);

  const attempts = [
    [() => ({ status: 404 }), /HTTP 404/],
    [x => target(x) && { status: 500 }, /HTTP 500/],
    [x => target(x) && { status: 404 }, /HTTP 404/],
    [x => target(x) && { finalUrl: a.base + missing }, /Unexpected final response URL/],
    [x => target(x) && { redirected: true }, /Unexpected final response URL/],
    [x => target(x) && { type: 'opaque' }, /Unexpected final response URL/],
    [x => target(x) && { mime: 'text/html', body: '<html>Error</html>' }, /Unexpected response MIME/],
    [x => target(x) && { body: Buffer.alloc(x.entry.body.length - 1) }, /Response size mismatch/],
    [x => target(x) && { body: Buffer.alloc(x.entry.body.length + 1) }, /Response size exceeds/],
    [x => target(x) && { body: Buffer.alloc(x.entry.body.length) }, /Resource digest mismatch/],
    [x => { if (target(x)) throw new Error('Offline'); }, /Offline/],
    [x => x.file === 'release-manifest.json' && { body: JSON.stringify(a.manifest) }, /Trusted manifest digest mismatch/]
  ];
  for (const [patch, error] of attempts) {
    const isolated = setup(b, new CacheStorage(), { patch });
    await assert.rejects(isolated.install(), error);
    assert.equal(await status(isolated.inspect()), 'failed');
    assert.equal(await status(setup(b, isolated.caches).inspect()), 'not-installed');
    assert.equal(isolated.caches.data.size, 0);
  }
  const wrongId = setup(a, new CacheStorage(), { descriptor: { ...a.descriptor, releaseId: b.descriptor.releaseId } });
  await assert.rejects(wrongId.install(), /Invalid release identity/);
  const malformed = { ...a, entries: new Map(a.entries), descriptor: { ...a.descriptor, manifestSha256: hash('{') } };
  malformed.entries.set('release-manifest.json', { body: '{', mime: 'application/json' });
  await assert.rejects(setup(malformed).install(), SyntaxError);
  const incomplete = structuredClone(a.manifest);
  incomplete.files.pop();
  const trustedBadSet = packageFrom(incomplete);
  await assert.rejects(setup(trustedBadSet, new CacheStorage(), {
    descriptor: { ...trustedBadSet.descriptor, files: a.descriptor.files }
  }).install(), /Invalid required resource set/);
  const badDependency = structuredClone(a.manifest);
  badDependency.dependencies[0].reference = '../../another/index.html';
  await assert.rejects(setup(packageFrom(badDependency)).install(), /escaped release directory/);
  // 声明的脚本要和包里 js/ 下的 .js 文件完全对应：少一个、换成别的都不行。
  for (const change of [
    scripts => scripts.slice(1),
    scripts => [...scripts.slice(1), 'sw.js'],
    scripts => [...scripts, 'sw.js']
  ]) {
    const wrongScripts = structuredClone(a.manifest);
    wrongScripts.roles.classicScripts = change(wrongScripts.roles.classicScripts);
    await assert.rejects(setup(packageFrom(wrongScripts)).install(), /Invalid resource roles/);
  }

  for (const isAffected of [url => url.endsWith('/' + missing), url => url.endsWith(marker)]) {
    const caches = new CacheStorage();
    caches.beforeWrite = url => { if (isAffected(url)) throw new DOMException('Injected cache write', 'QuotaExceededError'); };
    const probe = setup(b, caches);
    await assert.rejects(probe.install(), /Injected cache write/);
    assert.equal(await status(probe.inspect()), 'failed');
    assert.equal(caches.data.size, 0);
    caches.beforeWrite = null;
    assert.equal(await status(probe.install()), 'complete');
  }

  const partial = new CacheStorage();
  const gate = pause();
  const started = pause();
  const first = setup(a, partial, { async patch(x) {
    if (!target(x)) return;
    started.release();
    await gate.waiting;
    throw new Error('Interrupted preparation');
  } });
  const failure = assert.rejects(first.install(), /Interrupted preparation/);
  await started.waiting;
  assert.equal(await status(first.inspect()), 'preparing');
  assert.equal(await status(setup(a, partial).inspect()), 'uncommitted');
  const competing = setup(a, partial);
  const concurrentB = setup(b, partial);
  const [good, goodB] = await Promise.all([competing.install(), concurrentB.install()]);
  gate.release();
  await failure;
  assert.equal(partial.data.size, 2);
  assert.equal((await competing.inspect()).cacheName, good.cacheName);
  assert.equal((await concurrentB.inspect()).cacheName, goodB.cacheName);
  assert.ok(!partial.deleted.includes(good.cacheName) && !partial.deleted.includes(goodB.cacheName));

  const simultaneous = new CacheStorage();
  const [same1, same2] = await Promise.all([setup(a, simultaneous).install(), setup(a, simultaneous).install()]);
  assert.notEqual(same1.cacheName, same2.cacheName);
  assert.equal(simultaneous.data.size, 2);
  for (const cache of simultaneous.data.values()) {
    assert.equal(cache.size, a.manifest.precache.length + 3);
    assert.ok([...cache.keys()].at(-1).endsWith(marker));
  }
  assert.ok((await setup(a, simultaneous).install()).reused);

  // A new installer instance must inspect storage again after a restart. It
  // must not use a remaining marker or another release to replace a lost key.
  const entries = partial.data.get(good.cacheName);
  const key = a.base + missing;
  const original = entries.get(key);
  entries.delete(key);
  assert.equal(await status(setup(a, partial).inspect()), 'failed');
  entries.set(key, new Response(Buffer.alloc(a.entries.get(missing).body.length), { headers: { 'content-type': 'text/javascript' } }));
  assert.equal(await status(setup(a, partial).inspect()), 'failed');
  const repaired = await setup(a, partial).install();
  assert.notEqual(repaired.cacheName, good.cacheName);
  assert.ok(!partial.deleted.includes(good.cacheName));
  assert.equal(await status(setup(a, partial).inspect()), 'complete');

  // A browser that stops mid-install cannot clean its private staging cache.
  const orphan = await partial.open(good.cacheName.replace(/:[0-9a-f]+$/, ':abandoned'));
  await orphan.put(key, original);
  assert.equal((await setup(a, partial).inspect()).cacheName, repaired.cacheName);
  assert.equal((await setup(a, partial).install()).reused, true);
  console.log('Release installation, cache bytes, failure isolation, repeat and concurrent preparation passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
