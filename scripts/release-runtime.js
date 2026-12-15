'use strict';

const ACTIVE_REQUEST_LIMIT = 2;
const QUEUED_REQUEST_LIMIT = 32;

function createReleaseRuntime(descriptor, { scope, clients, caches, installer, fetch, Response, logger = console }) {
  const appScope = new URL(scope);
  const releaseBase = new URL('releases/' + descriptor.releaseId + '/', appScope);
  const entryUrl = new URL('index.html', releaseBase);
  const controlUrl = new URL('release-current.json', appScope);
  let routesPromise;
  let activeRequests = 0;
  const waitingRequests = [];

  function fail(code, status, message = code) {
    const error = new Error(message);
    error.code = code;
    error.status = status;
    return error;
  }

  function acquire() {
    if (activeRequests < ACTIVE_REQUEST_LIMIT) {
      activeRequests++;
      return Promise.resolve(makeRelease());
    }
    if (waitingRequests.length >= QUEUED_REQUEST_LIMIT) return Promise.resolve(null);
    return new Promise(resolve => waitingRequests.push(resolve));
  }

  function makeRelease() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = waitingRequests.shift();
      if (next) next(makeRelease());
      else activeRequests--;
    };
  }

  function shouldHandle(request) {
    if (request.method !== 'GET') return false;
    try {
      const url = new URL(request.url);
      return url.origin === appScope.origin && url.pathname.startsWith(appScope.pathname);
    } catch {
      return false;
    }
  }

  async function loadRoutes() {
    let verified;
    try { verified = await installer.inspectRoutes(); }
    catch { verified = undefined; }
    if (verified?.state !== 'complete') {
      try { verified = await installer.fetchTrustedRoutes(); }
      catch { throw fail('TRUSTED_MANIFEST_UNAVAILABLE', 503); }
    }
    const completeCache = verified.state === 'complete';
    const networkManifest = verified.state === 'manifest-verified' &&
      verified.source === 'network-manifest' && verified.cacheName === null;
    if ((!completeCache && !networkManifest) || verified.scope !== scope ||
        verified.releaseId !== descriptor.releaseId ||
        verified.manifestSha256 !== descriptor.manifestSha256 ||
        (completeCache && typeof verified.cacheName !== 'string') ||
        !Array.isArray(verified.routes)) {
      throw fail('TRUSTED_PACKAGE_UNAVAILABLE', 503, verified.reason || verified.state);
    }
    const routes = new Map();
    for (const route of verified.routes) {
      const url = new URL(route.url);
      if (url.href !== route.url || url.origin !== releaseBase.origin ||
          !url.pathname.startsWith(releaseBase.pathname) || routes.has(route.url) ||
          !route.file || !Number.isSafeInteger(route.file.size) ||
          typeof route.file.sha256 !== 'string' || typeof route.file.contentType !== 'string') {
        throw fail('TRUSTED_ROUTE_INVALID', 503);
      }
      routes.set(route.url, Object.freeze({ ...route.file }));
    }
    if (!routes.size) throw fail('TRUSTED_ROUTE_INVALID', 503);
    return Object.freeze({ cacheName: completeCache ? verified.cacheName : null, routes });
  }

  async function trustedRoutes() {
    if (!routesPromise) {
      const pending = Promise.resolve().then(loadRoutes);
      routesPromise = pending;
      try { await pending; }
      catch (error) {
        if (routesPromise === pending) routesPromise = undefined;
        throw error;
      }
    }
    return routesPromise;
  }

  async function pageIdentity(event) {
    if (event.request.mode === 'navigate') {
      if (!event.resultingClientId) throw fail('CLIENT_ID_UNAVAILABLE', 403);
      // The browser creates this client only after the navigation response commits.
      let destination;
      try { destination = new URL(event.request.url); }
      catch { throw fail('CLIENT_IDENTITY_INVALID', 403); }
      if (destination.origin !== releaseBase.origin ||
          ![releaseBase.pathname, releaseBase.pathname + 'index.html'].includes(destination.pathname)) {
        throw fail('PAGE_RELEASE_MISMATCH', 403);
      }
      return;
    }

    const id = event.clientId;
    if (!id) throw fail('CLIENT_ID_UNAVAILABLE', 403);
    let client;
    try { client = await clients.get(id); }
    catch { throw fail('CLIENT_UNAVAILABLE', 403); }
    if (!client || client.type !== 'window') throw fail('CLIENT_UNAVAILABLE', 403);

    let page;
    try { page = new URL(client.url); }
    catch { throw fail('CLIENT_IDENTITY_INVALID', 403); }
    if (page.origin !== releaseBase.origin ||
        ![releaseBase.pathname, releaseBase.pathname + 'index.html'].includes(page.pathname)) {
      throw fail('PAGE_RELEASE_MISMATCH', 403);
    }
  }

  function requestIdentity(url) {
    const relative = url.pathname.slice(appScope.pathname.length);
    const versioned = relative.match(/^releases\/([^/]+)(?:\/|$)/);
    if (versioned && versioned[1] !== descriptor.releaseId) {
      throw fail('RELEASE_ID_MISMATCH', 403);
    }
  }

  function isStableEntry(event, url) {
    return event.request.mode === 'navigate' &&
      [appScope.pathname, appScope.pathname + 'index.html'].includes(url.pathname);
  }

  function startupFailure(error) {
    const code = error.code || 'RELEASE_STARTUP_FAILED';
    logger?.warn?.('Meow Pantry stable entry rejected', { releaseId: descriptor.releaseId, code });
    const body = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
      '<title>无法安全启动</title><main><h1>无法安全启动</h1>' +
      '<p>当前版本完整性无法确认。请联网后重试；本机数据未被清除。</p>' +
      '<a href="/">重新检查</a></main>';
    return new Response(body, {
      status: error.status || 503,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-meow-release-error': code
      }
    });
  }

  async function stableEntry(event, url) {
    if (!event.resultingClientId || url.search) {
      throw fail('STABLE_ENTRY_IDENTITY_INVALID', 403);
    }
    let state = await trustedRoutes();
    if (!state.cacheName) {
      await installer.install();
      routesPromise = undefined;
      state = await trustedRoutes();
    }
    if (!state.cacheName) throw fail('COMPLETE_PACKAGE_UNAVAILABLE', 503);
    const entryFile = state.routes.get(entryUrl.href);
    if (!entryFile) throw fail('ENTRY_RESOURCE_UNTRUSTED', 503);
    const cachedEntry = await caches.match(entryUrl.href, { cacheName: state.cacheName });
    if (!cachedEntry) throw fail('ENTRY_RESOURCE_MISSING', 503);
    await installer.verifyResource(cachedEntry, entryFile, entryUrl.href);
    return new Response(null, {
      status: 302,
      headers: { location: releaseBase.href, 'cache-control': 'no-store' }
    });
  }

  async function readControlDocument() {
    if (typeof fetch !== 'function') throw fail('RELEASE_CONTROL_UNAVAILABLE', 503);
    let response;
    try {
      response = await fetch(controlUrl.href, {
        cache: 'no-store',
        redirect: 'error',
        mode: 'same-origin',
        credentials: 'same-origin'
      });
    } catch { throw fail('RELEASE_CONTROL_UNAVAILABLE', 503); }
    if (!response || response.status !== 200 || response.type !== 'basic' ||
        response.redirected || response.url && response.url !== controlUrl.href ||
        !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
      throw fail('RELEASE_CONTROL_REJECTED', 502);
    }
    if (!response.body) throw fail('RELEASE_CONTROL_REJECTED', 502);
    const reader = response.body.getReader();
    const chunks = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > 4096) throw fail('RELEASE_CONTROL_TOO_LARGE', 502);
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    let pointer;
    try { pointer = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw fail('RELEASE_CONTROL_REJECTED', 502); }
    const releasePattern = /^(?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}$/;
    if (!pointer || pointer.formatVersion !== 1 || !releasePattern.test(pointer.releaseId || '') ||
        !/^[0-9a-f]{64}$/.test(pointer.manifestSha256 || '') ||
        pointer.worker !== './install-' + pointer.releaseId + '.js' ||
        Object.keys(pointer).sort().join(',') !== 'formatVersion,manifestSha256,releaseId,worker') {
      throw fail('RELEASE_CONTROL_REJECTED', 502);
    }
    return pointer;
  }

  function response(bytes, file) {
    return new Response(bytes, {
      status: 200,
      headers: {
        'content-type': file.contentType,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      }
    });
  }

  function failure(error) {
    const code = error.code || 'RELEASE_ROUTE_FAILED';
    const status = error.status || 503;
    logger?.warn?.('Meow Pantry release route rejected', { releaseId: descriptor.releaseId, code });
    return new Response('', {
      status,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-meow-release-error': code
      }
    });
  }

  async function route(event) {
    const release = await acquire();
    if (!release) return failure(fail('RUNTIME_CAPACITY_EXCEEDED', 503));
    try {
      const url = new URL(event.request.url);
      if (isStableEntry(event, url)) {
        try { return await stableEntry(event, url); }
        catch (error) { return startupFailure(error); }
      }
      await pageIdentity(event);
      requestIdentity(url);
      if (event.request.headers.has('range')) throw fail('RANGE_REQUEST_UNSUPPORTED', 416);

      if (url.href === controlUrl.href) {
        const pointer = await readControlDocument();
        return new Response(JSON.stringify(pointer), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff'
          }
        });
      }

      const state = await trustedRoutes();
      const file = state.routes.get(url.href);
      if (!file) throw fail('RESOURCE_NOT_IN_RELEASE', 404);

      let bytes;
      let cacheFailure;
      try {
        const cached = state.cacheName
          ? await caches.match(url.href, { cacheName: state.cacheName })
          : null;
        if (cached) bytes = await installer.verifyResource(cached, file, url.href);
      } catch (error) {
        cacheFailure = error;
      }
      if (!bytes) {
        try {
          bytes = await installer.fetchResource(url.href, file);
        } catch (error) {
          const unavailable = error instanceof TypeError;
          const code = cacheFailure
            ? unavailable ? 'CACHE_INVALID_NETWORK_UNAVAILABLE' : 'CACHE_INVALID_NETWORK_REJECTED'
            : unavailable ? 'NETWORK_UNAVAILABLE' : 'NETWORK_RESPONSE_REJECTED';
          throw fail(code, unavailable ? 503 : 502);
        }
      }
      return response(bytes, file);
    } catch (error) {
      return failure(error);
    } finally {
      release();
    }
  }

  return {
    shouldHandle,
    route,
    readControlDocument,
    reset() { routesPromise = undefined; }
  };
}

if (typeof module !== 'undefined') module.exports = { createReleaseRuntime };
