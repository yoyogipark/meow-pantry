const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { createReleaseInstaller } = require('../scripts/release-installer');
const { createReleaseRuntime } = require('../scripts/release-runtime');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-release-runtime-'));
const scope = 'https://runtime.test/meow-pantry/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const assetVersion = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/[?&]v=(\d+)/)?.[1];
assert.ok(assetVersion, 'Expected versioned release asset references in index.html');
const assetQuery = '?v=' + assetVersion;
const coversPath = 'js/covers.js';
const coversQuery = assetQuery;
const appScope = new URL(scope);
const noLog = { warn() {} };

class CacheStorage {
  constructor() {
    this.data = new Map();
    this.writes = [];
    this.matches = [];
  }

  async keys() { return [...this.data.keys()]; }

  async delete(name) { return this.data.delete(name); }

  async match(url, options = {}) {
    assert.equal(typeof options.cacheName, 'string', 'Cache Storage lookup must name an owned cache');
    this.matches.push({ url, cacheName: options.cacheName });
    return this.data.get(options.cacheName)?.get(url)?.clone();
  }

  async open(name) {
    if (!this.data.has(name)) this.data.set(name, new Map());
    const entries = this.data.get(name);
    return {
      keys: async () => [...entries.keys()].map(url => ({ url })),
      match: async url => entries.get(url)?.clone(),
      put: async (url, response) => {
        this.writes.push({ url, cacheName: name });
        entries.set(url, response.clone());
      }
    };
  }
}

function packageFrom(record, sourceEntries, changed = new Map()) {
  const identity = structuredClone(record);
  delete identity.releaseId;
  delete identity.packageDigest;
  for (const file of identity.files) {
    const bytes = changed.get(file.path) ?? sourceEntries.get(file.path).body;
    file.size = bytes.byteLength;
    file.sha256 = sha(bytes);
  }
  const packageDigest = sha(JSON.stringify(identity));
  const releaseId = 'workspace-' + packageDigest;
  const manifest = { ...identity, releaseId, packageDigest };
  const manifestBytes = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  const entries = new Map([...identity.files].map(file => [file.path, {
    body: changed.get(file.path) ?? sourceEntries.get(file.path).body,
    mime: file.contentType
  }]));
  entries.set('release-manifest.json', { body: manifestBytes, mime: 'application/manifest+json' });
  return {
    releaseId,
    base: new URL('releases/' + releaseId + '/', scope).href,
    descriptor: {
      releaseId,
      manifestSha256: sha(manifestBytes),
      files: identity.files.map(file => file.path)
    },
    entries,
    manifest
  };
}

function fixtures() {
  const site = path.join(temp, 'site');
  const id = execFileSync(process.execPath, ['scripts/pages-artifact.cjs', 'build-versioned', site], {
    cwd: root, encoding: 'utf8'
  }).trim().split(' ').at(-1);
  const worker = execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'build', site], {
    cwd: root, encoding: 'utf8'
  }).trim();
  assert.equal(execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'verify', site], {
    cwd: root, encoding: 'utf8'
  }).trim(), worker);
  execFileSync(process.execPath, ['--check', worker]);
  const record = JSON.parse(fs.readFileSync(path.join(site, 'releases', id, 'release-manifest.json')));
  const sourceEntries = new Map(record.files.map(file => [file.path, {
    body: fs.readFileSync(path.join(site, 'releases', id, file.path)),
    mime: file.contentType
  }]));
  const a = packageFrom(record, sourceEntries);
  const original = sourceEntries.get(coversPath).body;
  const b = packageFrom(record, sourceEntries, new Map([[coversPath, Buffer.concat([original, Buffer.from('\n/* B candidate */\n')])]]));
  const oldDatabaseVersion = Buffer.from(sourceEntries.get('js/constants.js').body
    .toString().replace('VERSION: 6,', 'VERSION: 5,'));
  const legacy = packageFrom(record, sourceEntries, new Map([['js/constants.js', oldDatabaseVersion]]));
  const futureProtocol = Buffer.from(sourceEntries.get('js/storage.js').body
    .toString().replace('protocolVersion: 1,', 'protocolVersion: 2,'));
  const protocolCandidate = packageFrom(record, sourceEntries, new Map([['js/storage.js', futureProtocol]]));
  assert.notEqual(a.releaseId, b.releaseId);
  assert.notEqual(a.releaseId, legacy.releaseId);
  assert.notEqual(a.releaseId, protocolCandidate.releaseId);
  assert.equal(a.releaseId, id);
  assert.match(fs.readFileSync(worker, 'utf8'), /addEventListener\('fetch'/);
  const pointer = JSON.parse(fs.readFileSync(path.join(site, 'release-current.json'), 'utf8'));
  assert.deepEqual(pointer, {
    formatVersion: 1,
    releaseId: id,
    manifestSha256: sha(fs.readFileSync(path.join(site, 'releases', id, 'release-manifest.json'))),
    worker: './install-' + id + '.js'
  });
  assert.match(fs.readFileSync(worker, 'utf8'), /'ACTIVATE_RELEASE'/);
  return { a, b, legacy, protocolCandidate };
}

function setup(pkg, caches = new CacheStorage(), options = {}) {
  const requests = [];
  const localClients = options.clients || new Map();
  const clientStore = { get: async id => localClients.get(id) || null };
  const fetch = async (url, init) => {
    requests.push(url);
    const pointerUrl = new URL('release-current.json', scope).href;
    if (url === pointerUrl) {
      assert.deepEqual(init, {
        cache: 'no-store', redirect: 'error', mode: 'same-origin', credentials: 'same-origin'
      });
      const pointer = options.pointer || {
        formatVersion: 1,
        releaseId: pkg.releaseId,
        manifestSha256: pkg.descriptor.manifestSha256,
        worker: './install-' + pkg.releaseId + '.js'
      };
      const patch = await options.controlPatch?.({ url, pointer }) || {};
      if (patch.error) throw patch.error;
      const response = new Response(JSON.stringify(pointer), {
        status: patch.status ?? options.pointerStatus ?? 200,
        headers: { 'content-type': patch.mime ?? options.pointerMime ?? 'application/json' }
      });
      Object.defineProperties(response, {
        url: { value: patch.finalUrl ?? options.pointerFinalUrl ?? url },
        type: { value: patch.type ?? options.pointerType ?? 'basic' },
        redirected: { value: patch.redirected ?? options.pointerRedirected ?? false }
      });
      return response;
    }
    assert.deepEqual(init, {
      cache: 'no-store', redirect: 'error', mode: 'same-origin', credentials: 'same-origin'
    });
    const base = new URL(pkg.base);
    assert.equal(new URL(url).origin, base.origin);
    assert.ok(new URL(url).pathname.startsWith(base.pathname));
    const relative = new URL(url).pathname.slice(base.pathname.length) || 'index.html';
    const entry = pkg.entries.get(relative);
    let patch = {};
    if (options.patch) patch = await options.patch({ url, file: relative, entry }) || {};
    if (patch.error) throw patch.error;
    const response = new Response(patch.body ?? entry?.body ?? '', {
      status: patch.status ?? (entry ? 200 : 404),
      headers: { 'content-type': patch.mime ?? entry?.mime ?? 'text/plain' }
    });
    Object.defineProperties(response, {
      url: { value: patch.finalUrl ?? url },
      type: { value: patch.type ?? 'basic' },
      redirected: { value: patch.redirected ?? false }
    });
    return response;
  };
  const installer = createReleaseInstaller(pkg.descriptor, {
    scope, caches, fetch, crypto: webcrypto, Response
  });
  let inspections = 0;
  const inspectRoutes = installer.inspectRoutes.bind(installer);
  installer.inspectRoutes = async () => {
    inspections++;
    return inspectRoutes();
  };
  const runtime = createReleaseRuntime(pkg.descriptor, {
    scope, clients: clientStore, caches, installer, fetch, Response, logger: noLog
  });
  return { installer, runtime, caches, requests, localClients, get inspections() { return inspections; } };
}

function event(clientId, url, options = {}) {
  return {
    request: {
      url,
      method: options.method || 'GET',
      mode: options.mode || 'cors',
      headers: new Headers(options.headers)
    },
    clientId,
    resultingClientId: options.resultingClientId || ''
  };
}

async function assertFailure(runtime, request, status, code) {
  const response = await runtime.route(request);
  assert.equal(response.status, status);
  assert.equal(response.headers.get('x-meow-release-error'), code);
  assert.doesNotMatch(response.headers.get('content-type'), /text\/html/i);
  assert.equal(await response.text(), '');
  return response;
}

async function main() {
  const { a, b, legacy, protocolCandidate } = fixtures();
  const caches = new CacheStorage();
  const aPage = new URL('', a.base).href;
  const bPage = new URL('', b.base).href;
  const aClient = new Map([['page-a', { type: 'window', url: aPage }]]);
  const bClient = new Map([['page-b', { type: 'window', url: bPage }]]);
  const aSetup = setup(a, caches, { clients: aClient });
  const bSetup = setup(b, caches, { clients: bClient });
  const aInstall = await aSetup.installer.install();
  const bInstall = await bSetup.installer.install();
  const legacySetup = setup(legacy, caches);
  const legacyInstall = await legacySetup.installer.install();
  const protocolSetup = setup(protocolCandidate, caches);
  const protocolInstall = await protocolSetup.installer.install();
  const historyWrites = caches.writes.length;
  const history = await aSetup.installer.listCompletePackages();
  assert.equal(history.state, 'complete');
  assert.deepEqual(history.packages.map(row => row.releaseId), [b.releaseId],
    'Only same-scope complete packages with matching database/schema versions are selectable');
  assert.equal(history.rejected, 2, 'Incompatible database and commit-protocol packages are excluded');
  assert.equal(history.packages.some(row => row.releaseId === legacyInstall.releaseId), false);
  assert.equal(history.packages.some(row => row.releaseId === protocolInstall.releaseId), false);
  assert.equal(caches.writes.length, historyWrites, 'History inspection never repairs or mutates a cache');
  const aUrl = url => new URL(url, a.base).href;
  const bUrl = url => new URL(url, b.base).href;

  const routeCacheMatchStart = caches.matches.length;
  const coldStart = performance.now();
  const aResponse = await aSetup.runtime.route(event('page-a', aUrl(coversPath + coversQuery)));
  const aWarmMs = performance.now() - coldStart;
  assert.equal(aResponse.status, 200);
  assert.equal(sha(Buffer.from(await aResponse.arrayBuffer())), a.manifest.files.find(file => file.path === coversPath).sha256);
  assert.equal(aSetup.requests.length, a.manifest.precache.length + 2, 'Cache hit must not fetch network');
  assert.equal(aSetup.inspections, 1, 'The verified route table must be built once per worker lifetime');

  const hotStart = performance.now();
  for (let index = 0; index < 10; index++) {
    const response = await aSetup.runtime.route(event('page-a', aUrl(coversPath + coversQuery)));
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  const aHotMs = performance.now() - hotStart;
  assert.equal(aSetup.inspections, 1);
  assert.ok(caches.matches.slice(routeCacheMatchStart).every(match => match.cacheName === aInstall.cacheName));

  for (const alias of ['js/authority-budget.js', 'js/authority-budget.js' + assetQuery]) {
    const response = await aSetup.runtime.route(event('page-a', aUrl(alias)));
    assert.equal(response.status, 200, alias);
    assert.equal(sha(Buffer.from(await response.arrayBuffer())),
      a.manifest.files.find(file => file.path === 'js/authority-budget.js').sha256);
  }
  await assertFailure(aSetup.runtime, event('page-a', aUrl('js/authority-budget.js?v=' + (Number(assetVersion) + 1))), 404,
    'RESOURCE_NOT_IN_RELEASE');
  await assertFailure(aSetup.runtime, event('page-a', aUrl('js/%61uthority-budget.js')), 404, 'RESOURCE_NOT_IN_RELEASE');
  await assertFailure(aSetup.runtime, event('page-a', bUrl(coversPath + coversQuery)), 403, 'RELEASE_ID_MISMATCH');
  await assertFailure(aSetup.runtime, event('unknown-page', aUrl(coversPath + coversQuery)), 403, 'CLIENT_UNAVAILABLE');
  await assertFailure(aSetup.runtime, event('', aUrl(coversPath + coversQuery)), 403, 'CLIENT_ID_UNAVAILABLE');
  await assertFailure(aSetup.runtime, event('page-a', aUrl('index.html'), {
    mode: 'navigate'
  }), 403, 'CLIENT_ID_UNAVAILABLE');
  const navigation = await aSetup.runtime.route(event('', aUrl('index.html'), {
    mode: 'navigate', resultingClientId: 'browser-created-client'
  }));
  assert.equal(navigation.status, 200, 'A versioned navigation must not wait for clients.get(resultingClientId)');
  const stable = await aSetup.runtime.route(event('', scope, {
    mode: 'navigate', resultingClientId: 'stable-entry-client'
  }));
  assert.equal(stable.status, 302);
  assert.equal(stable.headers.get('location'), a.base);
  assert.equal(stable.headers.get('cache-control'), 'no-store');
  const stableAlias = await aSetup.runtime.route(event('', new URL('index.html', scope).href, {
    mode: 'navigate', resultingClientId: 'stable-entry-client'
  }));
  assert.equal(stableAlias.status, 302);
  assert.equal(stableAlias.headers.get('location'), a.base);
  const stableQuery = await aSetup.runtime.route(event('', scope + '?unknown=1', {
    mode: 'navigate', resultingClientId: 'stable-entry-client'
  }));
  assert.equal(stableQuery.status, 403);
  assert.equal(stableQuery.headers.get('x-meow-release-error'), 'STABLE_ENTRY_IDENTITY_INVALID');
  const pointerResponse = await aSetup.runtime.route(event('page-a',
    new URL('release-current.json', scope).href));
  assert.equal(pointerResponse.status, 200);
  assert.equal(JSON.parse(await pointerResponse.text()).releaseId, a.releaseId);
  const badPointer = setup(a, new CacheStorage(), {
    clients: aClient,
    controlPatch: () => ({ status: 500 })
  });
  const rejectedPointer = await badPointer.runtime.route(event('page-a',
    new URL('release-current.json', scope).href));
  assert.equal(rejectedPointer.status, 502);
  assert.equal(rejectedPointer.headers.get('x-meow-release-error'), 'RELEASE_CONTROL_REJECTED');
  await assertFailure(aSetup.runtime, event('', aUrl(coversPath + coversQuery), {
    mode: 'navigate', resultingClientId: 'browser-created-client'
  }), 403, 'PAGE_RELEASE_MISMATCH');
  await assertFailure(aSetup.runtime, event('page-a', aUrl(coversPath + coversQuery), {
    headers: { range: 'bytes=0-10' }
  }), 416, 'RANGE_REQUEST_UNSUPPORTED');
  assert.equal(aSetup.runtime.shouldHandle({ method: 'GET', url: 'https://other.test/x' }), false);
  assert.equal(aSetup.runtime.shouldHandle({ method: 'GET', url: 'https://runtime.test/outside/x' }), false);
  assert.equal(aSetup.runtime.shouldHandle({ method: 'POST', url: aUrl(coversPath) }), false);

  const bResponse = await bSetup.runtime.route(event('page-b', bUrl(coversPath + coversQuery)));
  const bResponseHash = sha(Buffer.from(await bResponse.arrayBuffer()));
  assert.equal(bResponseHash, b.manifest.files.find(file => file.path === coversPath).sha256);
  assert.notEqual(bResponseHash, a.manifest.files.find(file => file.path === coversPath).sha256);

  const restarted = setup(a, caches, { clients: aClient });
  const restartResponse = await restarted.runtime.route(event('page-a', aUrl('js/app.js' + assetQuery)));
  assert.equal(restartResponse.status, 200);
  assert.equal(restarted.inspections, 1, 'A new runtime must recover trusted state from Cache Storage');

  const aCache = caches.data.get(aInstall.cacheName);
  const original = aCache.get(aUrl(coversPath + coversQuery));
  const expectedA = a.manifest.files.find(file => file.path === coversPath);
  const wrongBytes = Buffer.alloc(expectedA.size, 0x41);
  aCache.set(aUrl(coversPath + coversQuery), new Response(wrongBytes, {
    headers: { 'content-type': expectedA.contentType }
  }));
  aSetup.requests.length = 0;
  const recovered = await aSetup.runtime.route(event('page-a', aUrl(coversPath + coversQuery)));
  assert.equal(recovered.status, 200);
  assert.equal(sha(Buffer.from(await recovered.arrayBuffer())), expectedA.sha256);
  assert.deepEqual(aSetup.requests, [aUrl(coversPath + coversQuery)]);
  assert.notEqual(sha(Buffer.from(await aCache.get(aUrl(coversPath + coversQuery)).arrayBuffer())), expectedA.sha256,
    'A verified network response must not silently rewrite the damaged cache');

  const originalFetchResource = aSetup.installer.fetchResource.bind(aSetup.installer);
  aSetup.installer.fetchResource = async (url, file) => {
    if (url === aUrl(coversPath + coversQuery)) throw new Error('Rejected network bytes');
    return originalFetchResource(url, file);
  };
  const badCachedResponse = await aSetup.runtime.route(event('page-a', aUrl(coversPath + coversQuery)));
  assert.equal(badCachedResponse.status, 502);
  assert.equal(badCachedResponse.headers.get('x-meow-release-error'), 'CACHE_INVALID_NETWORK_REJECTED');
  assert.equal(await badCachedResponse.text(), '');

  const incompleteCaches = new CacheStorage();
  const incomplete = setup(a, incompleteCaches, { clients: aClient });
  const installed = await incomplete.installer.install();
  incompleteCaches.data.get(installed.cacheName).delete(aUrl(coversPath + coversQuery));
  incomplete.requests.length = 0;
  const incompleteResponse = await incomplete.runtime.route(event('page-a', aUrl(coversPath + coversQuery)));
  assert.equal(incompleteResponse.status, 200);
  assert.equal(sha(Buffer.from(await incompleteResponse.arrayBuffer())), expectedA.sha256);
  assert.deepEqual(incomplete.requests, [
    aUrl('release-manifest.json'),
    aUrl(coversPath + coversQuery)
  ], 'An incomplete cache must be ignored and rebuilt only from the pinned manifest plus exact route');
  assert.equal(incompleteCaches.writes.length, a.manifest.precache.length + 3,
    'Runtime fallback must not repair or mutate Cache Storage');

  const offlineOnly = setup(a, new CacheStorage(), {
    clients: aClient,
    patch: ({ file }) => file === 'release-manifest.json' ? { error: new TypeError('Offline') } : undefined
  });
  await assertFailure(offlineOnly.runtime, event('page-a', aUrl(coversPath + coversQuery)),
    503, 'TRUSTED_MANIFEST_UNAVAILABLE');
  assert.deepEqual(offlineOnly.requests, [aUrl('release-manifest.json')]);
  const offlineEntry = await offlineOnly.runtime.route(event('', scope, {
    mode: 'navigate', resultingClientId: 'offline-stable-client'
  }));
  assert.equal(offlineEntry.status, 503);
  assert.equal(offlineEntry.headers.get('x-meow-release-error'), 'TRUSTED_MANIFEST_UNAVAILABLE');
  assert.match(await offlineEntry.text(), /无法安全启动/);

  const recoverEntry = setup(a, new CacheStorage(), { clients: aClient });
  const damagedAttempt = await recoverEntry.installer.install();
  recoverEntry.caches.data.get(damagedAttempt.cacheName).delete(aUrl(coversPath + coversQuery));
  const recoveredEntry = await recoverEntry.runtime.route(event('', scope, {
    mode: 'navigate', resultingClientId: 'recovered-stable-client'
  }));
  assert.equal(recoveredEntry.status, 302);
  assert.equal(recoveredEntry.headers.get('location'), a.base,
    'Stable launch must create a new verified complete attempt rather than redirect to a partial cache');

  const invalidCases = [
    [({ file }) => file === coversPath ? { status: 404 } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { status: 500 } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file, url }) => file === coversPath ? { finalUrl: url + '&wrong=1' } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { redirected: true } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { type: 'opaque' } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { mime: 'text/html', body: '<html>bad</html>' } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { body: Buffer.alloc(expectedA.size - 1) } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { body: Buffer.alloc(expectedA.size + 1) } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { body: wrongBytes } : undefined, 502, 'NETWORK_RESPONSE_REJECTED'],
    [({ file }) => file === coversPath ? { error: new TypeError('Offline') } : undefined, 503, 'NETWORK_UNAVAILABLE']
  ];
  for (const [patch, status, code] of invalidCases) {
    const network = setup(a, new CacheStorage(), { clients: aClient, patch });
    await assertFailure(network.runtime, event('page-a', aUrl(coversPath + coversQuery)), status, code);
    assert.deepEqual(network.requests.slice(0, 2), [
      aUrl('release-manifest.json'),
      aUrl(coversPath + coversQuery)
    ]);
  }

  const markerCorruptCaches = new CacheStorage();
  const markerProbe = setup(a, markerCorruptCaches, { clients: aClient });
  const markerInstall = await markerProbe.installer.install();
  const markerUrl = aUrl('.meow-install-complete');
  markerCorruptCaches.data.get(markerInstall.cacheName).set(markerUrl, new Response('bad', {
    headers: { 'content-type': 'application/json' }
  }));
  markerProbe.requests.length = 0;
  const markerFallback = await markerProbe.runtime.route(event('page-a', aUrl(coversPath + coversQuery)));
  assert.equal(markerFallback.status, 200);
  assert.equal(markerProbe.requests[0], aUrl('release-manifest.json'));

  const attempts = new CacheStorage();
  const attemptProbe = setup(a, attempts, { clients: aClient });
  const first = await attemptProbe.installer.install();
  const originalEntries = attempts.data.get(first.cacheName);
  const prefix = first.cacheName.slice(0, first.cacheName.lastIndexOf(':') + 1);
  const badAttempt = prefix + '0'.repeat(32);
  const goodAttempt = prefix + 'f'.repeat(32);
  attempts.data.delete(first.cacheName);
  attempts.data.set(badAttempt, new Map([...originalEntries].map(([key, value]) => [key, value.clone()])));
  attempts.data.set(goodAttempt, new Map([...originalEntries].map(([key, value]) => [key, value.clone()])));
  attempts.data.get(badAttempt).set(aUrl(coversPath + coversQuery), new Response(wrongBytes, {
    headers: { 'content-type': expectedA.contentType }
  }));
  const selected = await attemptProbe.installer.inspectRoutes();
  assert.equal(selected.state, 'complete');
  assert.equal(selected.cacheName, goodAttempt, 'Attempts must be selected only after full-content revalidation');

  const concurrencyCaches = new CacheStorage();
  const concurrency = setup(a, concurrencyCaches, { clients: aClient });
  await concurrency.installer.install();
  await concurrency.runtime.route(event('page-a', aUrl('js/app.js' + assetQuery)));
  const originalVerify = concurrency.installer.verifyResource.bind(concurrency.installer);
  let active = 0;
  let peak = 0;
  let releaseGate;
  const gate = new Promise(resolve => { releaseGate = resolve; });
  let started = 0;
  let firstTwo;
  const twoStarted = new Promise(resolve => { firstTwo = resolve; });
  concurrency.installer.verifyResource = async (...args) => {
    active++;
    peak = Math.max(peak, active);
    if (++started === 2) firstTwo();
    await gate;
    try { return await originalVerify(...args); }
    finally { active--; }
  };
  const requests = Array.from({ length: 35 }, () =>
    concurrency.runtime.route(event('page-a', aUrl(coversPath + coversQuery))));
  await twoStarted;
  const saturated = await Promise.all(requests.slice(34));
  assert.equal(saturated[0].headers.get('x-meow-release-error'), 'RUNTIME_CAPACITY_EXCEEDED');
  releaseGate();
  const responses = await Promise.all(requests.slice(0, 34));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(peak, 2);

  console.log(JSON.stringify({
    candidates: { A: a.releaseId, B: b.releaseId },
    verifiedRoutesPerCandidate: a.manifest.precache.length,
    coldAFullCacheValidationMs: Number(aWarmMs.toFixed(2)),
    tenHotAResourceValidationsMs: Number(aHotMs.toFixed(2)),
    runtimeConcurrency: { activeLimit: 2, queuedLimit: 32, observedPeak: peak },
    checks: 'identity isolation, exact aliases, cache/network bytes, strict fallback, restart, attempts, bounded concurrency'
  }));
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => fs.rmSync(temp, { recursive: true, force: true }));
