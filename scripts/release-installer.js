'use strict';

// Installation only. The registered scope is the directory containing the
// generated worker. A cache is usable only through a successful inspection.
function createReleaseInstaller(descriptor, { scope, caches, fetch, crypto, Response }) {
  const limit = { manifest: 128 * 1024, resource: 2 * 1024 * 1024, total: 16 * 1024 * 1024, routes: 128 };
  const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
    json: 'application/json', png: 'image/png' };
  const jsTypes = new Set(['text/javascript', 'application/javascript', 'text/ecmascript',
    'application/ecmascript', 'application/x-ecmascript', 'application/x-javascript',
    'text/javascript1.0', 'text/javascript1.1', 'text/javascript1.2', 'text/javascript1.3',
    'text/javascript1.4', 'text/javascript1.5', 'text/jscript', 'text/livescript',
    'text/x-ecmascript', 'text/x-javascript']);
  const hashPattern = /^[0-9a-f]{64}$/;
  const releasePattern = /^(?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}$/;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', { fatal: true });

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  check(releasePattern.test(descriptor.releaseId) && hashPattern.test(descriptor.manifestSha256), 'Invalid installation descriptor');
  const base = new URL('releases/' + descriptor.releaseId + '/', scope);
  const manifestUrl = new URL('release-manifest.json', base).href;
  const markerUrl = new URL('.meow-install-complete', base).href;
  const marker = { formatVersion: 1, state: 'complete', scope, releaseId: descriptor.releaseId,
    manifestSha256: descriptor.manifestSha256 };
  const markerBody = JSON.stringify(marker);
  let preparing = 0;
  let lastFailure;
  const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const sha = async bytes => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));

  async function cachePrefix() {
    return 'meow-pantry-release-v1:' + await sha(encoder.encode(scope)) + ':' +
      descriptor.releaseId + ':' + descriptor.manifestSha256 + ':attempt:';
  }

  function releaseUrl(ref, owner = base) {
    check(typeof ref === 'string' && !/[\\%\s\u0000-\u001f\u007f]/.test(ref) &&
      !/^(?:\/|[a-z][a-z\d+.-]*:)/i.test(ref), 'Invalid release URL reference');
    const url = new URL(ref, owner);
    check(url.origin === base.origin && url.pathname.startsWith(base.pathname), 'Resource escaped release directory');
    return url;
  }

  function mime(response, expected, url) {
    const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const valid = expected === 'text/javascript' ? jsTypes.has(type)
      : expected === 'application/json' ? [expected, 'application/manifest+json'].includes(type)
        : type === expected;
    check(valid, 'Unexpected response MIME for ' + url + ': ' + type);
  }

  function checkHeaders(response, validate) {
    try { validate(); }
    catch (error) {
      response?.body?.cancel().catch(() => {});
      throw error;
    }
  }

  async function readBytes(response, capacity, url, exact = false) {
    check(response.body, 'Missing response body for ' + url);
    const bytes = new Uint8Array(capacity);
    const reader = response.body.getReader();
    let length = 0;
    let done = false;
    try {
      while (!done) {
        const chunk = await reader.read();
        done = chunk.done;
        if (done) break;
        check(length + chunk.value.byteLength <= capacity, 'Response size exceeds limit for ' + url);
        bytes.set(chunk.value, length);
        length += chunk.value.byteLength;
      }
      check(!exact || length === capacity, 'Response size mismatch for ' + url);
      return bytes.subarray(0, length);
    } finally {
      if (!done) {
        try { await reader.cancel(); } catch { /* Preserve the original failure. */ }
      }
      reader.releaseLock();
    }
  }

  async function download(url) {
    const response = await fetch(url, { redirect: 'error', cache: 'no-store', mode: 'same-origin', credentials: 'same-origin' });
    checkHeaders(response, () => {
      check(response.status === 200, 'HTTP ' + response.status + ' for ' + url);
      check(response.type === 'basic' && !response.redirected && response.url === url, 'Unexpected final response URL or type for ' + url);
    });
    return response;
  }

  async function parseManifest(response) {
    checkHeaders(response, () => {
      check(response && response.status === 200, 'Missing cached manifest');
      mime(response, 'application/json', manifestUrl);
    });
    const bytes = await readBytes(response, limit.manifest, manifestUrl);
    check(await sha(bytes) === descriptor.manifestSha256, 'Trusted manifest digest mismatch');
    const manifest = JSON.parse(decoder.decode(bytes));
    const { releaseId, packageDigest, ...identity } = manifest;
    check(manifest.formatVersion === 2 && releaseId === descriptor.releaseId && hashPattern.test(packageDigest), 'Invalid release identity');
    check(await sha(encoder.encode(JSON.stringify(identity))) === packageDigest, 'Invalid package digest');
    const source = manifest.source;
    const workspace = source?.kind === 'workspace' && /^[0-9a-f]{40}$/.test(source.baseCommit);
    const commit = source?.kind === 'git-commit' && /^[0-9a-f]{40}$/.test(source.commit);
    check((workspace || commit) && releaseId === (workspace ? 'workspace-' : 'git-' + source.commit + '-') + packageDigest,
      'Invalid manifest source');
    const build = manifest.build;
    check(build?.layout === 'relative-copy-v1' &&
      ['rulesSha256', 'whitelistSha256', 'lockSha256', 'moduleParserSha256'].every(key => hashPattern.test(build[key])),
    'Invalid manifest build identity');

    check(Array.isArray(manifest.files) && manifest.files.length === descriptor.files.length, 'Invalid required resource set');
    const files = new Map();
    for (const file of manifest.files) {
      check(typeof file.path === 'string' &&
        /^(?:css\/[a-z0-9-]+\.css|js\/[a-z0-9-]+\.m?js|index\.html|sw\.js|manifest\.json|icon-(?:192|512)\.png)$/.test(file.path) &&
        !files.has(file.path), 'Invalid or duplicate resource path');
      check(Number.isSafeInteger(file.size) && file.size > 0 && file.size <= limit.resource &&
        hashPattern.test(file.sha256) && file.contentType === types[file.path.split('.').at(-1)], 'Invalid resource metadata: ' + file.path);
      files.set(file.path, file);
    }
    check(descriptor.files.every(path => files.has(path)), 'Invalid required resource set');
    const { roles } = manifest;
    // Every packaged js/*.js must be declared as a classic script, and nothing else.
    const scriptCount = [...files.keys()].filter(file => /^js\/.*\.js$/.test(file)).length;
    check(roles?.entry === 'index.html' && roles.worker === 'sw.js' && roles.webManifest === 'manifest.json' &&
      [roles.entry, roles.worker, roles.webManifest].every(file => files.has(file)) &&
      Array.isArray(roles.classicScripts) && roles.classicScripts.length === scriptCount &&
      new Set(roles.classicScripts).size === roles.classicScripts.length &&
      roles.classicScripts.every(file => /^js\/.*\.js$/.test(file) && files.has(file)) &&
      Array.isArray(roles.modules) && new Set(roles.modules).size === roles.modules.length &&
      roles.modules.every(file => file.endsWith('.mjs') && files.has(file)), 'Invalid resource roles');

    const resolve = url => url.pathname.slice(base.pathname.length) || roles.entry;
    check(Array.isArray(manifest.precache) && manifest.precache.length <= limit.routes, 'Invalid precache routes');
    const routes = new Map();
    for (const ref of manifest.precache) {
      const url = releaseUrl(ref);
      const file = files.get(resolve(url));
      check(file && !url.hash && url.href === base.href + ref && !routes.has(url.href), 'Invalid or duplicate precache route');
      routes.set(url.href, file);
    }
    const covered = new Set([...routes.values()].map(file => file.path));
    check([...files.keys()].every(file => file === roles.worker || covered.has(file)), 'Precache resource missing');
    // The legacy packaged Worker is a manifest file, though not one of its
    // own precache routes. Verify and store it as a resource, never execute it.
    routes.set(releaseUrl(roles.worker).href, files.get(roles.worker));
    check([...routes.values()].reduce((total, file) => total + file.size, 0) <= limit.total, 'Release exceeds total byte limit');
    check(Array.isArray(manifest.dependencies) && manifest.dependencies.length <= limit.routes * 4, 'Invalid dependency set');
    for (const edge of manifest.dependencies) {
      check(files.has(edge.from) && files.has(edge.to), 'Invalid dependency path');
      const url = releaseUrl(edge.reference, releaseUrl(edge.from));
      check(resolve(url) === edge.to, 'Dependency identity mismatch');
      url.hash = '';
      check(routes.has(url.href), 'Dependency not cached');
    }
    return { bytes, routes };
  }

  async function resourceBytes(response, file, url) {
    checkHeaders(response, () => {
      check(response && response.status === 200, 'Missing resource: ' + url);
      mime(response, file.contentType, url);
    });
    const bytes = await readBytes(response, file.size, url, true);
    check(await sha(bytes) === file.sha256, 'Resource digest mismatch: ' + url);
    return bytes;
  }

  const stored = (bytes, type) => new Response(bytes, { headers: { 'content-type': type } });

  async function verifyCache(cache, plan, complete) {
    const required = new Set([manifestUrl, ...plan.routes.keys()]);
    if (complete) required.add(markerUrl);
    const keys = await cache.keys();
    check(keys.length === required.size && keys.every(key => required.delete(key.url)) && required.size === 0,
      'Cached resource set differs from manifest');
    for (const [url, file] of plan.routes) await resourceBytes(await cache.match(url), file, url);
    await parseManifest(await cache.match(manifestUrl));
  }

  async function hasMarker(cacheName) {
    const response = await caches.match(markerUrl, { cacheName });
    if (!response) return false;
    const bytes = await readBytes(response, 2048, markerUrl);
    check(response.status === 200 && decoder.decode(bytes) === markerBody, 'Invalid completed cache marker');
    return true;
  }

  async function inspectRoutes() {
    const prefix = await cachePrefix();
    const attempts = (await caches.keys()).filter(name => name.startsWith(prefix)).sort();
    let failure;
    for (const cacheName of attempts) {
      try {
        if (!await hasMarker(cacheName)) continue;
        const cache = await caches.open(cacheName);
        const plan = await parseManifest(await cache.match(manifestUrl));
        await verifyCache(cache, plan, true);
        check(await hasMarker(cacheName), 'Completed cache disappeared during verification');
        return {
          ...marker,
          cacheName,
          routes: [...plan.routes].map(([url, file]) => ({ url, file: { ...file } }))
        };
      } catch (error) { failure = error.message; }
    }
    if (preparing) return { ...marker, state: 'preparing' };
    if (failure || lastFailure) return { ...marker, state: 'failed', reason: failure || lastFailure };
    // A cache without a marker may belong to a live task or an interrupted
    // task. Its presence says nothing about whether that owner is still live.
    return { ...marker, state: attempts.length ? 'uncommitted' : 'not-installed' };
  }

  async function inspect() {
    const { routes, ...result } = await inspectRoutes();
    return result;
  }

  async function storageCompatibility(packageInfo) {
    const constants = packageInfo.routes.find(route => route.file.path === 'js/constants.js');
    const storage = packageInfo.routes.find(route => route.file.path === 'js/storage.js');
    check(constants && storage, 'Package storage compatibility metadata is missing');
    const cache = await caches.open(packageInfo.cacheName);
    const constantsBytes = await resourceBytes(await cache.match(constants.url), constants.file, constants.url);
    const storageBytes = await resourceBytes(await cache.match(storage.url), storage.file, storage.url);
    const constantsSource = decoder.decode(constantsBytes);
    const storageSource = decoder.decode(storageBytes);
    const indexedDb = constantsSource.match(/\bVERSION:\s*(\d+)\b/);
    const schema = constantsSource.match(/\bMP\.SCHEMA_VERSION\s*=\s*(\d+)\b/);
    const protocol = storageSource.match(/function buildCommitMarker[\s\S]{0,512}?protocolVersion:\s*(\d+)/);
    check(indexedDb && schema && protocol, 'Package storage compatibility metadata is invalid');
    return {
      indexedDbVersion: Number(indexedDb[1]),
      schemaVersion: Number(schema[1]),
      commitProtocolVersion: Number(protocol[1])
    };
  }

  async function listCompletePackages() {
    const current = await inspectRoutes();
    if (current.state !== 'complete') {
      return { state: 'failed', scope, releaseId: descriptor.releaseId, reason: current.reason || current.state };
    }
    const currentCompatibility = await storageCompatibility(current);
    const scopePrefix = 'meow-pantry-release-v1:' + await sha(encoder.encode(scope)) + ':';
    const names = (await caches.keys()).filter(name => name.startsWith(scopePrefix));
    check(names.length <= 64, 'Too many release cache attempts to inventory safely');

    const pattern = /^((?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}):([0-9a-f]{64}):attempt:([0-9a-f]{32})$/;
    const groups = new Map();
    for (const name of names) {
      const match = name.slice(scopePrefix.length).match(pattern);
      if (!match) continue;
      const key = match[1] + ':' + match[2];
      if (!groups.has(key)) groups.set(key, { releaseId: match[1], manifestSha256: match[2] });
    }
    check(groups.size <= 8, 'Too many historical release identities to inventory safely');

    const packages = [];
    let rejected = 0;
    for (const candidate of groups.values()) {
      try {
        if (candidate.releaseId === descriptor.releaseId &&
            candidate.manifestSha256 === descriptor.manifestSha256) continue;
        const baseUrl = new URL('releases/' + candidate.releaseId + '/', scope);
        const manifestUrl = new URL('release-manifest.json', baseUrl).href;
        const candidateCacheName = names.find(name =>
          name.startsWith(scopePrefix + candidate.releaseId + ':' + candidate.manifestSha256 + ':attempt:'));
        const candidateCache = await caches.open(candidateCacheName);
        const manifestResponse = await candidateCache.match(manifestUrl);
        check(manifestResponse, 'Historical manifest is missing');
        const manifestBytes = await readBytes(manifestResponse, limit.manifest, manifestUrl);
        check(manifestResponse.status === 200 && await sha(manifestBytes) === candidate.manifestSha256,
          'Historical manifest identity is invalid');
        const manifest = JSON.parse(decoder.decode(manifestBytes));
        check(Array.isArray(manifest.files), 'Historical resource list is invalid');
        const candidateInstaller = createReleaseInstaller({
          ...candidate,
          files: manifest.files.map(file => file.path)
        }, { scope, caches, fetch, crypto, Response });
        const verified = await candidateInstaller.inspectRoutes();
        if (verified.state !== 'complete') throw new Error(verified.reason || verified.state);
        const compatibility = await storageCompatibility(verified);
        if (compatibility.indexedDbVersion !== currentCompatibility.indexedDbVersion ||
            compatibility.schemaVersion !== currentCompatibility.schemaVersion ||
            compatibility.commitProtocolVersion !== currentCompatibility.commitProtocolVersion) {
          rejected++;
          continue;
        }
        packages.push({
          releaseId: candidate.releaseId,
          manifestSha256: candidate.manifestSha256,
          indexedDbVersion: compatibility.indexedDbVersion,
          schemaVersion: compatibility.schemaVersion,
          commitProtocolVersion: compatibility.commitProtocolVersion
        });
      } catch {
        rejected++;
      }
    }
    packages.sort((a, b) => a.releaseId.localeCompare(b.releaseId));
    return { state: 'complete', scope, releaseId: descriptor.releaseId, packages, rejected };
  }

  async function fetchTrustedRoutes() {
    const plan = await parseManifest(await download(manifestUrl));
    return {
      ...marker,
      state: 'manifest-verified',
      source: 'network-manifest',
      cacheName: null,
      routes: [...plan.routes].map(([url, file]) => ({ url, file: { ...file } }))
    };
  }

  async function prepare() {
    const plan = await parseManifest(await download(manifestUrl));
    const cacheName = await cachePrefix() + hex(crypto.getRandomValues(new Uint8Array(16)));
    const cache = await caches.open(cacheName);
    try {
      // Single-resource concurrency. Store verified decoded bytes with a
      // canonical MIME; transport headers and Vary do not belong in the cache.
      for (const [url, file] of plan.routes) {
        const bytes = await resourceBytes(await download(url), file, url);
        await cache.put(url, stored(bytes, file.contentType));
      }
      await cache.put(manifestUrl, stored(plan.bytes, 'application/json'));
      await verifyCache(cache, plan, false);
      await cache.put(markerUrl, stored(markerBody, 'application/json'));
      return { ...marker, cacheName, reused: false };
    } catch (error) {
      // Only this attempt's cache is mutable and may be cleaned up. A killed
      // process may leave an uncommitted cache, which is never reused.
      try { await caches.delete(cacheName); }
      catch (cleanupError) {
        throw new Error(error.message + '; attempt cleanup failed: ' + cleanupError.message, { cause: error });
      }
      throw error;
    }
  }

  async function install() {
    const existing = await inspect();
    if (existing.state === 'complete') return { ...existing, reused: true };
    preparing++;
    lastFailure = undefined;
    try { return await prepare(); }
    catch (error) {
      lastFailure = error.message;
      throw error;
    } finally { preparing--; }
  }

  return {
    install,
    inspect,
    inspectRoutes,
    listCompletePackages,
    fetchTrustedRoutes,
    verifyResource: resourceBytes,
    fetchResource: async (url, file) => resourceBytes(await download(url), file, url)
  };
}

if (typeof module !== 'undefined') module.exports = { createReleaseInstaller };
