'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-release-chrome-'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const wait = milliseconds => delay(milliseconds);

function findChrome() {
  for (const candidate of [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ].filter(Boolean)) {
    if (fs.existsSync(candidate)) return candidate;
  }
  for (const command of ['google-chrome', 'chromium', 'chromium-browser']) {
    try { return execFileSync('/usr/bin/which', [command], { encoding: 'utf8' }).trim(); }
    catch { /* Continue to the next browser name. */ }
  }
  throw new Error('Chrome/Chromium is required for native runtime verification');
}

function cloneCandidateSource(directory) {
  execFileSync('git', ['clone', '--shared', '--no-checkout', root, directory], { stdio: 'ignore' });
  execFileSync('git', ['-C', directory, 'checkout', '--detach', 'HEAD'], { stdio: 'ignore' });
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(directory, 'node_modules'), 'dir');
  for (const name of [
    'pages-artifact.cjs', 'pages-assets.json', 'pages-install-worker.cjs',
    'release-installer.js', 'release-runtime.js'
  ]) {
    fs.copyFileSync(path.join(root, 'scripts', name), path.join(directory, 'scripts', name));
  }
}

function startServer(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(server.address().port);
    });
  });
}

function stopServer(server) {
  return new Promise(resolve => server.close(resolve));
}

async function poll(check, description, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await wait(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function pollState(read, ready, description, diagnostics = () => null, timeout = 25000) {
  const deadline = Date.now() + timeout;
  let state;
  while (Date.now() < deadline) {
    state = await read();
    if (ready(state)) return state;
    await wait(100);
  }
  throw new Error('Timed out waiting for ' + description + ': ' + JSON.stringify({
    state, diagnostics: diagnostics()
  }));
}

class Cdp {
  constructor(url) {
    this.socket = new WebSocket(url);
    this.nextId = 0;
    this.pending = new Map();
    this.listeners = new Map();
    this.socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result || {});
      } else {
        for (const handler of this.listeners.get(message.method) || []) handler(message.params || {});
      }
    });
  }

  async ready() {
    if (this.socket.readyState === WebSocket.OPEN) return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DevTools WebSocket timeout')), 10000);
      this.socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('DevTools WebSocket connection failed'));
      }, { once: true });
    });
  }

  on(method, handler) {
    const handlers = this.listeners.get(method) || [];
    handlers.push(handler);
    this.listeners.set(method, handlers);
  }

  send(method, params = {}, sessionId) {
    const id = ++this.nextId;
    const command = { id, method, params };
    if (sessionId) command.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('DevTools command timed out: ' + method));
      }, 60000);
      this.pending.set(id, { resolve, reject, timer });
      this.socket.send(JSON.stringify(command));
    });
  }

  close() {
    this.socket.close();
  }
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('DevTools HTTP ' + response.status);
  return response.json();
}

function literal(value) {
  return JSON.stringify(value);
}

function verifyCacheSnapshot(rows, manifest, baseUrl, manifestSha256, marker) {
  const entries = new Map(rows.map(([url, status, contentType, size, digest]) =>
    [url, { status, contentType, size, digest }]));
  const required = new Map();
  const base = new URL(baseUrl);
  const files = new Map(manifest.files.map(file => [file.path, file]));
  for (const reference of manifest.precache) {
    const url = new URL(reference, base).href;
    const relative = new URL(url).pathname.slice(base.pathname.length) || manifest.roles.entry;
    const file = files.get(relative);
    assert.ok(file, 'precache route must resolve to a declared file: ' + reference);
    required.set(url, file);
  }
  required.set(new URL(manifest.roles.worker, base).href, files.get(manifest.roles.worker));
  assert.equal(required.size, manifest.precache.length + 1);
  const manifestUrl = new URL('release-manifest.json', base).href;
  const markerUrl = new URL('.meow-install-complete', base).href;
  assert.equal(entries.size, manifest.precache.length + 3);
  for (const [url, file] of required) {
    const entry = entries.get(url);
    assert.ok(entry, 'native cache must include declared route ' + url);
    assert.equal(entry.status, 200);
    assert.equal(entry.contentType, file.contentType);
    assert.equal(entry.size, file.size);
    assert.equal(entry.digest, file.sha256);
  }
  const manifestEntry = entries.get(manifestUrl);
  assert.ok(manifestEntry);
  assert.equal(manifestEntry.status, 200);
  assert.equal(manifestEntry.contentType, 'application/json');
  assert.equal(manifestEntry.digest, manifestSha256);
  const markerEntry = entries.get(markerUrl);
  assert.ok(markerEntry);
  assert.equal(markerEntry.status, 200);
  assert.equal(markerEntry.contentType, 'application/json');
  assert.equal(markerEntry.digest, sha(Buffer.from(JSON.stringify(marker))));
  assert.equal(required.size + 2, entries.size);
}

async function main() {
  const siteA = path.join(temporary, 'site-a');
  const siteB = path.join(temporary, 'site-b');
  const siteC = path.join(temporary, 'site-c');
  const sourceB = path.join(temporary, 'source-b');
  const sourceC = path.join(temporary, 'source-c');
  const profile = path.join(temporary, 'chrome-profile');
  fs.mkdirSync(siteA);
  cloneCandidateSource(sourceB);

  const releaseA = execFileSync(process.execPath, ['scripts/pages-artifact.cjs', 'build-versioned', siteA], {
    cwd: root, encoding: 'utf8'
  }).trim().split(' ').at(-1);
  const workerA = execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'build', siteA], {
    cwd: root, encoding: 'utf8'
  }).trim();
  const manifestA = JSON.parse(fs.readFileSync(path.join(siteA, 'releases', releaseA, 'release-manifest.json')));
  for (const file of manifestA.files) {
    const source = path.join(siteA, 'releases', releaseA, file.path);
    const target = path.join(sourceB, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
  const coverPath = 'js/covers.js';
  const coverABytes = fs.readFileSync(path.join(siteA, 'releases', releaseA, coverPath));
  const coverBBytes = Buffer.concat([coverABytes, Buffer.from('\n/* Native Chrome release B candidate. */\n')]);
  fs.appendFileSync(path.join(sourceB, coverPath), '\n/* Native Chrome release B candidate. */\n');
  fs.mkdirSync(siteB);
  const releaseB = execFileSync(process.execPath, ['scripts/pages-artifact.cjs', 'build-versioned', siteB], {
    cwd: sourceB, encoding: 'utf8'
  }).trim().split(' ').at(-1);
  const workerB = execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'build', siteB], {
    cwd: sourceB, encoding: 'utf8'
  }).trim();
  assert.notEqual(releaseA, releaseB);
  assert.notEqual(workerA, workerB);
  assert.deepEqual(fs.readFileSync(path.join(siteB, 'releases', releaseB, coverPath)), coverBBytes);
  assert.equal(execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'verify', siteA], {
    cwd: root, encoding: 'utf8'
  }).trim(), workerA);
  assert.equal(execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'verify', siteB], {
    cwd: sourceB, encoding: 'utf8'
  }).trim(), workerB);
  const manifestB = JSON.parse(fs.readFileSync(path.join(siteB, 'releases', releaseB, 'release-manifest.json')));
  cloneCandidateSource(sourceC);
  for (const file of manifestB.files) {
    const source = path.join(siteB, 'releases', releaseB, file.path);
    const target = path.join(sourceC, file.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
  fs.appendFileSync(path.join(sourceC, 'css/tokens.css'), '\n/* Native Chrome release C candidate. */\n');
  fs.mkdirSync(siteC);
  const releaseC = execFileSync(process.execPath, ['scripts/pages-artifact.cjs', 'build-versioned', siteC], {
    cwd: sourceC, encoding: 'utf8'
  }).trim().split(' ').at(-1);
  const workerC = execFileSync(process.execPath, ['scripts/pages-install-worker.cjs', 'build', siteC], {
    cwd: sourceC, encoding: 'utf8'
  }).trim();
  const manifestC = JSON.parse(fs.readFileSync(path.join(siteC, 'releases', releaseC, 'release-manifest.json')));
  assert.notEqual(releaseB, releaseC);
  assert.notEqual(workerB, workerC);
  console.log('Chrome runtime stage: candidates verified');

  const coverA = manifestA.files.find(file => file.path === coverPath);
  const coverB = manifestB.files.find(file => file.path === coverPath);
  const routeA = '/releases/' + releaseA + '/';
  const routeB = '/releases/' + releaseB + '/';
  const routeC = '/releases/' + releaseC + '/';
  const coverReferenceA = manifestA.precache.find(reference => reference.startsWith(coverPath + '?'));
  const coverReferenceB = manifestB.precache.find(reference => reference.startsWith(coverPath + '?'));
  const appReferenceA = manifestA.precache.find(reference => reference.startsWith('js/app.js?'));
  assert.ok(coverReferenceA && coverReferenceB && appReferenceA);
  const coverQueryA = coverReferenceA.slice(coverPath.length);
  const coverRouteA = routeA + coverReferenceA;
  const faults = new Map();
  const disconnects = new Set();
  const requests = [];
  let currentRelease = releaseA;
  let networkOffline = false;
  const roots = new Map([
    [releaseA, path.join(siteA, 'releases', releaseA)],
    [releaseB, path.join(siteB, 'releases', releaseB)],
    [releaseC, path.join(siteC, 'releases', releaseC)]
  ]);
  const workerRoots = new Map([[releaseA, siteA], [releaseB, siteB], [releaseC, siteC]]);
  const server = http.createServer((request, response) => {
    const parsed = new URL(request.url, 'http://127.0.0.1');
    requests.push({ path: parsed.pathname, search: parsed.search, method: request.method });
    if (networkOffline || disconnects.has(parsed.pathname + parsed.search)) {
      request.socket.destroy();
      return;
    }
    const fault = faults.get(parsed.pathname + parsed.search);
    if (fault) {
      response.writeHead(fault.status || 200, {
        'content-type': fault.type || 'text/javascript',
        'cache-control': 'no-store'
      }).end(fault.body);
      return;
    }

    let target;
    if (parsed.pathname === '/release-current.json' && workerRoots.has(currentRelease)) {
      target = path.join(workerRoots.get(currentRelease), 'release-current.json');
    }
    const workerMatch = parsed.pathname.match(/^\/install-(workspace-[0-9a-f]{64})\.js$/);
    if (!target && workerMatch && workerRoots.has(workerMatch[1])) {
      target = path.join(workerRoots.get(workerMatch[1]), path.basename(parsed.pathname));
    } else if (!target) {
      const resourceMatch = parsed.pathname.match(/^\/releases\/(workspace-[0-9a-f]{64})\/(.*)$/);
      if (resourceMatch && roots.has(resourceMatch[1])) {
        target = path.resolve(roots.get(resourceMatch[1]), decodeURIComponent(resourceMatch[2] || 'index.html'));
        if (!target.startsWith(roots.get(resourceMatch[1]) + path.sep)) {
          response.writeHead(400).end();
          return;
        }
      }
    }
    if (!target && workerRoots.has(currentRelease)) {
      const rootAsset = parsed.pathname === '/' || parsed.pathname === '/index.html'
        ? 'index.html'
        : parsed.pathname.match(/^\/((?:css|js)\/[a-z0-9-]+\.m?js|manifest\.json|sw\.js|icon-(?:192|512)\.png)$/)?.[1];
      if (rootAsset) target = path.join(roots.get(currentRelease), rootAsset);
    }
    if (!target) {
      response.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end();
      return;
    }
    fs.readFile(target, (error, bytes) => {
      if (error) {
        response.writeHead(404, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end();
        return;
      }
      const extension = path.extname(target);
      const type = extension === '.html' ? 'text/html' :
        extension === '.css' ? 'text/css' :
          extension === '.js' || extension === '.mjs' ? 'text/javascript' :
            extension === '.json' ? 'application/json' :
              extension === '.png' ? 'image/png' : 'application/octet-stream';
      response.writeHead(200, {
        'content-type': type,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff'
      }).end(bytes);
    });
  });
  const port = await startServer(server);
  const origin = 'http://127.0.0.1:' + port;
  const baseA = origin + routeA;
  const baseB = origin + routeB;
  const chrome = spawn(findChrome(), [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    '--user-data-dir=' + profile,
    'about:blank'
  ], { stdio: 'ignore' });
  let cdp;
  try {
    const endpointFile = path.join(profile, 'DevToolsActivePort');
    await poll(async () => fs.existsSync(endpointFile) && fs.readFileSync(endpointFile, 'utf8').trim(),
      'isolated Chrome DevTools endpoint');
    const [debugPort] = fs.readFileSync(endpointFile, 'utf8').trim().split('\n');
    const version = await getJson('http://127.0.0.1:' + debugPort + '/json/version');
    cdp = new Cdp(version.webSocketDebuggerUrl);
    await cdp.ready();
    console.log('Chrome runtime stage: isolated Chrome ready');
    const target = await cdp.send('Target.createTarget', { url: 'about:blank' });
    let activeTargetId = target.targetId;
    let sessionId = (await cdp.send('Target.attachToTarget', { targetId: activeTargetId, flatten: true })).sessionId;
    const workerVersions = [];
    cdp.on('ServiceWorker.workerVersionUpdated', event => workerVersions.push(...event.versions));
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Network.enable', {}, sessionId);
    await cdp.send('ServiceWorker.enable', {}, sessionId);

    async function evaluate(expression) {
      const result = await cdp.send('Runtime.evaluate', {
        expression, awaitPromise: true, returnByValue: true, userGesture: true
      }, sessionId);
      if (result.exceptionDetails) {
        throw new Error('Browser evaluation failed: ' +
          (result.exceptionDetails.exception?.description || result.exceptionDetails.text));
      }
      return result.result?.value;
    }

    async function navigate(url) {
      const result = await cdp.send('Page.navigate', { url }, sessionId);
      if (result.errorText) throw new Error('Navigation failed: ' + result.errorText + ' (' + url + ')');
      await poll(() => evaluate('document.readyState === "complete"'), 'document load ' + url);
    }

    async function findCompleteCache(releaseId, manifestSha256) {
      return evaluate(`(async () => {
        const releaseId = ${literal(releaseId)};
        const manifestSha256 = ${literal(manifestSha256)};
        const markerUrl = new URL('.meow-install-complete', ${literal(origin + routeA)}).href
          .replace(${literal(releaseA)}, releaseId);
        const fragment = ':' + releaseId + ':' + manifestSha256 + ':attempt:';
        for (const cacheName of await caches.keys()) {
          if (!cacheName.startsWith('meow-pantry-release-v1:') || !cacheName.includes(fragment)) continue;
          const response = await caches.match(markerUrl, { cacheName });
          if (!response || response.status !== 200) continue;
          const marker = await response.json();
          if (marker.state === 'complete' && marker.scope === ${literal(origin + '/')} &&
              marker.releaseId === releaseId && marker.manifestSha256 === manifestSha256) {
            return { cacheName, marker };
          }
        }
        return null;
      })()`);
    }

    async function fetchInfo(url) {
      return evaluate(`(async () => {
        const response = await fetch(${literal(url)}, { cache: 'no-store' });
        const bytes = new Uint8Array(await response.arrayBuffer());
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
          byte => byte.toString(16).padStart(2, '0')).join('');
        return {
          status: response.status,
          error: response.headers.get('x-meow-release-error'),
          digest,
          contentType: response.headers.get('content-type'),
          length: bytes.byteLength
        };
      })()`);
    }

    async function cacheSnapshot(cacheName) {
      return evaluate(`(async () => {
        const cache = await caches.open(${literal(cacheName)});
        const keys = await cache.keys();
        const rows = [];
        for (const key of keys) {
          const response = await cache.match(key);
          const bytes = new Uint8Array(await response.arrayBuffer());
          const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
            byte => byte.toString(16).padStart(2, '0')).join('');
          rows.push([key.url, response.status, response.headers.get('content-type'), bytes.byteLength, digest]);
        }
        return rows.sort((a, b) => a[0].localeCompare(b[0]));
      })()`);
    }

    await navigate(origin + '/');
    try {
      await poll(async () => evaluate(`location.pathname === ${literal(routeA)} &&
        navigator.serviceWorker.controller?.scriptURL === ${literal(origin + '/install-' + releaseA + '.js')}`),
      'first stable-entry bootstrap and A activation');
    } catch (error) {
      console.error('Bootstrap diagnostics', await evaluate(`({
        url: location.href,
        ready: document.readyState,
        controller: navigator.serviceWorker.controller?.scriptURL || null,
        registrations: navigator.serviceWorker.getRegistrations().then(rows => rows.map(row => ({
          active: row.active?.scriptURL || null,
          installing: row.installing?.scriptURL || null,
          waiting: row.waiting?.scriptURL || null
        }))),
        startup: document.getElementById('releaseStartupMessage')?.textContent || null,
        update: document.getElementById('releaseUpdateMessage')?.textContent || null
      })`));
      console.error('Bootstrap requests', requests.slice(0, 60));
      console.error('Bootstrap Worker states', workerVersions.filter(item =>
        item.scriptURL?.includes(releaseA)));
      throw error;
    }
    console.log('Chrome runtime stage: first stable-entry bootstrap installed A and redirected to its verified package');
    const pageA = await evaluate(`(async () => ({
      url: location.href,
      controller: navigator.serviceWorker.controller?.scriptURL || null,
      registrations: await navigator.serviceWorker.getRegistrations().then(registrations =>
        registrations.map(registration => ({ scope: registration.scope, active: registration.active?.scriptURL }))
      )
    }))()`);
    assert.equal(pageA.url, baseA);
    assert.equal(pageA.controller, origin + '/install-' + releaseA + '.js', JSON.stringify(pageA));
    console.log('Chrome runtime stage: versioned page controlled by candidate A');
    await poll(() => evaluate('window.MeowPantry && window.MeowPantry.Storage.canMutate()'),
      'A application startup');
    const blobPhoto = await evaluate(`new Promise(resolve => {
      const bytes = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
        character => character.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'image/gif' }));
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve({ width: image.naturalWidth, height: image.naturalHeight }); };
      image.onerror = () => { URL.revokeObjectURL(url); resolve({ error: 'blob image failed to load' }); };
      image.src = url;
    })`);
    assert.deepEqual(blobPhoto, { width: 1, height: 1 });
    const loadedResources = await evaluate(`performance.getEntriesByType('resource').map(entry => entry.name)`);
    assert.ok(loadedResources.some(url => new URL(url).pathname.includes('/css/')),
      'A page must load its declared stylesheet through the candidate Worker');
    await navigate(origin + '/');
    const stableLanding = await evaluate(`({ url: location.href,
      controller: navigator.serviceWorker.controller?.scriptURL || null })`);
    assert.equal(new URL(stableLanding.url).pathname, routeA);
    assert.equal(stableLanding.controller, origin + '/install-' + releaseA + '.js');
    console.log('Chrome runtime stage: stable root redirected to the verified A package');

    const inventory = await evaluate(`(async () => {
      const MP = window.MeowPantry;
      const originalSave = MP.Storage.saveToStorage.bind(MP.Storage);
      let saveResult;
      MP.Storage.saveToStorage = function (silent, callback, options) {
        return originalSave(silent, function (ok, outcome, revision) {
          saveResult = { ok, outcome, revision };
          if (callback) callback(ok, outcome, revision);
        }, options);
      };
      document.getElementById('openAddModalBtn').click();
      document.querySelector('#modalCatSelector [data-form-cat="supplies"]').click();
      document.getElementById('fieldBrand').value = 'Isolated Chrome verification';
      document.getElementById('fieldName').value = 'Runtime route inventory item';
      document.getElementById('fieldNetWeight').value = '100';
      const weightUnit = document.getElementById('fieldNetWeightUnit');
      if (weightUnit.options.length) weightUnit.value = weightUnit.options[0].value;
      document.getElementById('fieldQty').value = '2';
      document.getElementById('itemForm').requestSubmit();
      const deadline = Date.now() + 20000;
      while (!saveResult && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
      if (!saveResult) throw new Error('Inventory save callback did not complete');
      if (!saveResult.ok) throw new Error('Inventory save failed: ' + JSON.stringify(saveResult));
      const authority = MP.Storage.getVerifiedAuthority();
      const items = authority?.data?.items;
      if (authority?.status !== 'protocol2-ready' || !Array.isArray(items)) {
        throw new Error('Committed protocol 2 authority is unavailable');
      }
      const item = items.find(row => row.brand === 'Isolated Chrome verification');
      if (!item || item.name !== 'Runtime route inventory item' || item.quantity !== 2) {
        throw new Error('Committed inventory differs from submitted inventory');
      }
      return { save: saveResult, persistedItems: items.length, item: { brand: item.brand, quantity: item.quantity } };
    })()`);
    assert.equal(inventory.save.ok, true);
    await navigate(baseA);
    await poll(() => evaluate('window.MeowPantry && window.MeowPantry.Storage.canMutate()'),
      'A authority reload after inventory save');
    const persistedInventory = await evaluate(`(() => {
      const MP = window.MeowPantry;
      const authority = MP.Storage.getVerifiedAuthority();
      const item = MP.state.items.find(row => row.brand === 'Isolated Chrome verification');
      return { status: authority?.status, item: item && { name: item.name, quantity: item.quantity } };
    })()`);
    assert.deepEqual(persistedInventory, {
      status: 'protocol2-ready',
      item: { name: 'Runtime route inventory item', quantity: 2 }
    });
    console.log('Chrome runtime stage: isolated IndexedDB save and reread passed');

    const moduleUrl = baseA + 'js/root-canonical.mjs';
    const moduleResult = await evaluate(`import(${literal(moduleUrl)}).then(module => ({
      version: module.canonicalVersion,
      canonical: module.canonicalJSON({ runtime: 'A', ok: true })
    }))`);
    assert.deepEqual(moduleResult, { version: 1, canonical: '{"ok":true,"runtime":"A"}' });
    const scriptA = await fetchInfo(baseA + appReferenceA);
    assert.equal(scriptA.status, 200);
    assert.equal(scriptA.digest, manifestA.files.find(file => file.path === 'js/app.js').sha256);
    const iconRoute = manifestA.precache.find(route => /^icon-192\.png(?:\?|$)/.test(route));
    assert.ok(iconRoute);
    const iconA = await fetchInfo(baseA + iconRoute);
    assert.equal(iconA.status, 200);
    assert.equal(iconA.digest, manifestA.files.find(file => file.path === 'icon-192.png').sha256);

    const manifestShaA = sha(fs.readFileSync(path.join(siteA, 'releases', releaseA, 'release-manifest.json')));
    const completeA = await findCompleteCache(releaseA, manifestShaA);
    assert.ok(completeA);
    const cacheA = completeA.cacheName;
    const snapshotA = await cacheSnapshot(cacheA);
    verifyCacheSnapshot(snapshotA, manifestA, baseA, manifestShaA, completeA.marker);

    await evaluate(`navigator.serviceWorker.register(
      ${literal(origin + '/install-' + releaseB + '.js')},
      { scope: ${literal(origin + '/')}, updateViaCache: 'none' }
    ).then(registration => { window.__rootRegistration = registration; return true; })`);
    await pollState(
      () => evaluate(`Promise.resolve(window.__rootRegistration).then(registration => ({
        active: registration?.active && { state: registration.active.state, scriptURL: registration.active.scriptURL },
        waiting: registration?.waiting && { state: registration.waiting.state, scriptURL: registration.waiting.scriptURL },
        installing: registration?.installing && { state: registration.installing.state, scriptURL: registration.installing.scriptURL }
      }))`),
      state => state?.waiting?.state === 'installed',
      'B waiting state',
      () => workerVersions.filter(item => item.scriptURL?.includes(releaseB))
    );
    console.log('Chrome runtime stage: candidate B waiting');
    const manifestShaB = sha(fs.readFileSync(path.join(siteB, 'releases', releaseB, 'release-manifest.json')));
    const completeB = await findCompleteCache(releaseB, manifestShaB);
    assert.ok(completeB);
    assert.notEqual(completeB.cacheName, cacheA);
    assert.deepEqual(await cacheSnapshot(cacheA), snapshotA, 'B install must not alter A cache bytes');
    console.log('Chrome runtime stage: A cache unchanged during B install');

    const aDuringInstall = await fetchInfo(baseA + appReferenceA);
    assert.equal(aDuringInstall.status, 200);
    assert.equal(aDuringInstall.digest, manifestA.files.find(file => file.path === 'js/app.js').sha256);
    currentRelease = releaseB;
    await evaluate('window.MeowPantry.App.checkReleaseUpdates()');
    await pollState(
      () => evaluate(`navigator.serviceWorker.getRegistration().then(registration => ({
        active: registration?.active?.scriptURL || null,
        waiting: registration?.waiting?.scriptURL || null
      }))`),
      state => state?.waiting?.includes(releaseB),
      'B waiting from the app update flow'
    );
    assert.equal(await evaluate(`!document.getElementById('releaseUpdatePanel').hidden`), true);
    await evaluate(`document.getElementById('openAddModalBtn').click();
      document.getElementById('releaseUpdateApply').click()`);
    await poll(() => evaluate(`document.getElementById('releaseUpdateMessage').textContent.includes('关闭当前编辑窗口')`),
      'draft protection before update');
    const updateBlocked = await evaluate(`navigator.serviceWorker.getRegistration().then(registration => ({
      active: registration.active.scriptURL,
      waiting: registration.waiting.scriptURL,
      modalOpen: !document.getElementById('itemModalBackdrop').classList.contains('hidden-view')
    }))`);
    assert.equal(updateBlocked.active, origin + '/install-' + releaseA + '.js');
    assert.ok(updateBlocked.waiting.includes(releaseB));
    assert.equal(updateBlocked.modalOpen, true);
    await evaluate(`document.getElementById('closeItemModalBtn').click()`);
    console.log('Chrome runtime stage: update UI preserves an open editor and leaves B waiting');
    const bRequestsBefore = requests.filter(request => request.path.startsWith(routeB)).length;
    const aToB = await fetchInfo(baseB + coverReferenceB);
    assert.equal(aToB.status, 403);
    assert.equal(aToB.error, 'RELEASE_ID_MISMATCH');
    assert.equal(requests.filter(request => request.path.startsWith(routeB)).length, bRequestsBefore);

    const coverCacheUrl = new URL(coverRouteA, origin).href;
    assert.equal(await evaluate(`caches.open(${literal(cacheA)}).then(cache => cache.delete(${literal(coverCacheUrl)}))`), true);
    const beforeFallback = requests.filter(request => request.path === new URL(coverRouteA, origin).pathname &&
      request.search === coverQueryA).length;
    const fallbackA = await fetchInfo(baseA + coverReferenceA);
    assert.equal(fallbackA.status, 200);
    assert.equal(fallbackA.digest, coverA.sha256);
    assert.equal(requests.filter(request => request.path === new URL(coverRouteA, origin).pathname &&
      request.search === coverQueryA).length, beforeFallback + 1);
    await evaluate(`caches.open(${literal(cacheA)}).then(async cache => {
      const bytes = new Uint8Array(${coverA.size}).fill(0x41);
      await cache.put(${literal(coverCacheUrl)}, new Response(bytes, {
        headers: { 'content-type': ${literal(coverA.contentType)} }
      }));
    })`);
    const tamperedCache = await fetchInfo(baseA + coverReferenceA);
    assert.equal(tamperedCache.status, 200);
    assert.equal(tamperedCache.digest, coverA.sha256, 'Equal-size substituted cache bytes must not be returned');
    console.log('Chrome runtime stage: same-release network fallback passed');

    const iconCacheUrl = new URL(baseA + iconRoute, origin).href;
    assert.equal(await evaluate(`caches.open(${literal(cacheA)}).then(cache => cache.delete(${literal(iconCacheUrl)}))`), true);
    const iconRequestUrl = new URL(baseA + iconRoute);
    const iconRequestKey = iconRequestUrl.pathname + iconRequestUrl.search;
    disconnects.add(iconRequestKey);
    const requestCountOffline = requests.filter(request => request.path + request.search === iconRequestKey).length;
    const offline = await fetchInfo(baseA + iconRoute);
    assert.equal(offline.status, 503);
    assert.equal(offline.error, 'NETWORK_UNAVAILABLE');
    assert.ok(requests.filter(request => request.path + request.search === iconRequestKey).length > requestCountOffline);
    disconnects.clear();
    console.log('Chrome runtime stage: offline fallback rejected');

    faults.set(coverRouteA, { body: Buffer.alloc(coverA.size, 0x41) });
    const invalidNetwork = await fetchInfo(baseA + coverReferenceA);
    assert.equal(invalidNetwork.status, 502);
    assert.equal(invalidNetwork.error, 'CACHE_INVALID_NETWORK_REJECTED');
    faults.delete(coverRouteA);
    console.log('Chrome runtime stage: invalid network digest rejected');

    const versionA = await poll(async () =>
      [...workerVersions].reverse().find(version => version.scriptURL?.includes(releaseA) && version.versionId),
    'A Worker CDP identity');
    await cdp.send('ServiceWorker.stopWorker', { versionId: versionA.versionId }, sessionId);
    await poll(async () => [...workerVersions].reverse().find(version =>
      version.versionId === versionA.versionId && version.runningStatus === 'stopped'), 'A Worker termination');
    const restartedA = await fetchInfo(baseA + appReferenceA);
    assert.equal(restartedA.status, 200);
    assert.equal(restartedA.digest, manifestA.files.find(file => file.path === 'js/app.js').sha256);
    assert.equal((await cacheSnapshot(cacheA)).length, manifestA.precache.length + 2,
      'Runtime network fallback must not mutate the incomplete A attempt');
    console.log('Chrome runtime stage: A Worker restart recovered routing state');

    const closedA = await cdp.send('Target.closeTarget', { targetId: activeTargetId });
    assert.equal(closedA.success, true);
    const targetB = await cdp.send('Target.createTarget', { url: 'about:blank' });
    activeTargetId = targetB.targetId;
    sessionId = (await cdp.send('Target.attachToTarget', { targetId: activeTargetId, flatten: true })).sessionId;
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('ServiceWorker.enable', {}, sessionId);
    await pollState(
      async () => [...workerVersions].reverse().find(version => version.scriptURL?.includes(releaseB)),
      version => version?.status === 'activated',
      'B natural activation',
      () => workerVersions.filter(version =>
        version.scriptURL?.includes(releaseA) || version.scriptURL?.includes(releaseB))
    );
    console.log('Chrome runtime stage: candidate B naturally activated');
    await cdp.send('Network.enable', {}, sessionId);
    await navigate(baseB);
    const pageB = await evaluate(`({
      url: location.href,
      controller: navigator.serviceWorker.controller?.scriptURL || null
    })`);
    assert.equal(pageB.url, baseB);
    assert.ok(pageB.controller?.includes(releaseB), JSON.stringify(pageB));
    await poll(() => evaluate('window.MeowPantry && window.MeowPantry.Storage.canMutate()'),
      'B application startup');
    assert.equal(await evaluate(`window.MeowPantry.state.items.some(item =>
      item.brand === 'Isolated Chrome verification' && item.quantity === 2)`), true);
    const bCover = await fetchInfo(baseB + coverReferenceB);
    assert.equal(bCover.status, 200);
    assert.equal(bCover.digest, coverB.sha256);
    assert.notEqual(bCover.digest, coverA.sha256);
    const bToA = await fetchInfo(baseA + coverReferenceA);
    assert.equal(bToA.status, 403);
    assert.equal(bToA.error, 'RELEASE_ID_MISMATCH');

    currentRelease = releaseC;
    await evaluate('window.MeowPantry.App.checkReleaseUpdates()');
    await pollState(
      () => evaluate(`navigator.serviceWorker.getRegistration().then(registration => ({
        active: registration?.active?.scriptURL || null,
        waiting: registration?.waiting?.scriptURL || null
      }))`),
      state => state?.waiting?.includes(releaseC),
      'C waiting for explicit user activation'
    );
    assert.equal(await evaluate(`!document.getElementById('releaseUpdatePanel').hidden`), true);
    await evaluate(`document.getElementById('releaseUpdateApply').click()`);
    await poll(async () => {
      try {
        return await evaluate(`location.pathname === ${literal(routeC)} &&
          navigator.serviceWorker.controller?.scriptURL === ${literal(origin + '/install-' + releaseC + '.js')}`);
      } catch { return false; }
    }, 'explicit C activation and stable-entry reload', 60000);
    await poll(() => evaluate('window.MeowPantry && window.MeowPantry.Storage.canMutate()'),
      'C application startup after explicit update');
    await poll(() => evaluate('document.querySelectorAll("#releaseHistoryList button").length === 1'),
      'compatible B package history inventory');
    assert.equal(await evaluate(`window.MeowPantry.state.items.some(item =>
      item.brand === 'Isolated Chrome verification' && item.quantity === 2)`), true,
    'User update must preserve the committed inventory');
    const historyLabels = await evaluate(`Array.from(document.querySelectorAll('#releaseHistoryList button'),
      button => button.textContent)`);
    assert.ok(historyLabels.some(label => label.includes(releaseB.slice(0, 24))));
    const activationPermissionRemains = await evaluate(`caches.match(
      new URL('.meow-release-activate/' + encodeURIComponent(${literal(origin + '/')}) +
        '/' + ${literal(releaseC)}, ${literal(origin + '/')}).href,
      { cacheName: 'meow-pantry-release-control-v1' }).then(Boolean)`);
    assert.equal(activationPermissionRemains, false, 'Activation permission must be consumed exactly once');
    console.log('Chrome runtime stage: explicit update saved and retained inventory before C activation');
    const manifestShaC = sha(fs.readFileSync(path.join(siteC, 'releases', releaseC, 'release-manifest.json')));
    const completeC = await findCompleteCache(releaseC, manifestShaC);
    assert.ok(completeC, 'C must have its own verified complete cache');
    const snapshotC = await cacheSnapshot(completeC.cacheName);
    verifyCacheSnapshot(snapshotC, manifestC, origin + routeC, manifestShaC, completeC.marker);
    assert.equal(snapshotC.length, manifestC.precache.length + 3);

    const packageRequestsBeforeOffline = requests.filter(request => request.path.startsWith('/releases/')).length;
    networkOffline = true;
    await navigate(origin + '/');
    const offlineLanding = await evaluate(`({
      url: location.href,
      controller: navigator.serviceWorker.controller?.scriptURL || null,
      ready: window.MeowPantry && window.MeowPantry.Storage.canMutate()
    })`);
    assert.equal(new URL(offlineLanding.url).pathname, routeC);
    assert.equal(offlineLanding.controller, origin + '/install-' + releaseC + '.js');
    assert.equal(offlineLanding.ready, true);
    assert.equal(requests.filter(request => request.path.startsWith('/releases/')).length,
      packageRequestsBeforeOffline, 'Versioned offline launch must not fetch package resources from the network');
    console.log('Chrome runtime stage: offline stable entry launched the complete C package');

    networkOffline = false;
    await poll(() => evaluate(`Array.from(document.querySelectorAll('#releaseHistoryList button'))
      .some(button => button.textContent.includes(${literal(releaseB.slice(0, 24))}))`),
    'compatible B history package after offline launch');
    await evaluate(`Array.from(document.querySelectorAll('#releaseHistoryList button'))
      .find(button => button.textContent.includes(${literal(releaseB.slice(0, 24))})).click()`);
    await pollState(
      () => evaluate(`navigator.serviceWorker.getRegistration().then(registration => ({
        active: registration?.active?.scriptURL || null,
        waiting: registration?.waiting?.scriptURL || null
      }))`),
      state => state?.waiting?.includes(releaseB),
      'explicit compatible history package preparation'
    );
    assert.equal(await evaluate(`document.getElementById('releaseUpdateMessage').textContent.includes('历史版本')`), true);
    await evaluate(`document.getElementById('releaseUpdateApply').click()`);
    await poll(async () => evaluate(`location.pathname === ${literal(routeB)} &&
      navigator.serviceWorker.controller?.scriptURL === ${literal(origin + '/install-' + releaseB + '.js')}`),
    'explicit historical package activation', 60000);
    await poll(() => evaluate('window.MeowPantry && window.MeowPantry.Storage.canMutate()'),
      'historical package startup');
    assert.equal(await evaluate(`window.MeowPantry.state.items.some(item =>
      item.brand === 'Isolated Chrome verification' && item.quantity === 2)`), true,
    'History rollback must preserve the committed inventory');
    console.log('Chrome runtime stage: explicit history rollback preserved inventory');

    console.log(JSON.stringify({
      browser: version.Browser,
      scope: origin + '/',
      releases: { A: releaseA, B: releaseB, C: releaseC },
      workerStates: {
        A: workerVersions.filter(item => item.scriptURL?.includes(releaseA)).map(item => item.status + '/' + item.runningStatus),
        B: workerVersions.filter(item => item.scriptURL?.includes(releaseB)).map(item => item.status + '/' + item.runningStatus),
        C: workerVersions.filter(item => item.scriptURL?.includes(releaseC)).map(item => item.status + '/' + item.runningStatus)
      },
      completeCacheEntries: snapshotA.length,
      bCacheName: completeB.cacheName,
      inventory,
      checks: [
        'native navigation client identity',
        'A/B/C release isolation and waiting lifecycle',
        'compatible complete history inventory and explicit rollback',
        'stable root and explicit update notice with open-editor guard',
        'business Blob image remains readable',
        'native Cache Storage integrity and same-release fallback',
        'offline and invalid-digest protection',
        'Worker stop/restart state recovery',
        'dynamic module, script, icon, inventory persistence and offline stable launch'
      ]
    }));
  } finally {
    cdp?.close();
    if (chrome.exitCode === null && chrome.signalCode === null) {
      chrome.kill('SIGTERM');
      await Promise.race([
        new Promise(resolve => chrome.once('exit', resolve)),
        wait(5000)
      ]);
    }
    server.closeAllConnections?.();
    await stopServer(server);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => fs.rmSync(temporary, { recursive: true, force: true }));
