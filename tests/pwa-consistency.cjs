const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { updateVersion } = require('../scripts/bump-pwa-version.cjs');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const listeners = {};
const sandbox = {
  self: {
    location: new URL('https://example.test/pantry/'),
    addEventListener(type, handler) { listeners[type] = handler; }
  },
  caches: {
    match: async () => undefined,
    open: async () => ({
      put: async () => { throw new Error('Simulated cache write failure'); }
    })
  },
  fetch: async () => new Response('online'),
  Request,
  URL,
  Promise,
  Response,
  AbortController,
  setTimeout: (run, ms) => setTimeout(run, ms / 100), // 不用真的等 4 秒
  clearTimeout
};
vm.createContext(sandbox);
vm.runInContext(swSource + '\nthis.__coreAssets = CORE_ASSETS; this.__cacheName = CACHE_NAME; this.__version = APP_VERSION;', sandbox);

const coreAssets = Array.from(sandbox.__coreAssets);
const htmlAssets = Array.from(html.matchAll(/(?:src|href)="(\.\/(?:css|js)\/[^"#]+)"/g), match => match[1]);
const pageVersion = html.match(/<meta name="application-version" content="(\d+)">/);
const titleVersion = html.match(/<title>[^<]* \u00b7 v(\d+)<\/title>/);
assert.ok(pageVersion, 'HTML must identify its application version');
assert.ok(titleVersion, 'Page title must identify the loaded HTML version');
assert.equal(titleVersion[1], pageVersion[1], 'Page title and metadata versions must match');
assert.equal(Number(pageVersion[1]), sandbox.__version,
  'index.html is out of sync with APP_VERSION in sw.js; run: npm run version:pwa');
assert.doesNotMatch(swSource, /\?v=\d|'v\d/, 'sw.js must derive every version from APP_VERSION');
assert.equal(sandbox.__cacheName, `meow-pantry-pwa-v${pageVersion[1]}`,
  'Service Worker cache and page versions must match');

// The version script: +1 by default, sync only after a manual APP_VERSION edit, or an explicit version.
{
  const current = sandbox.__version;
  const versionsIn = source => new Set([...source.matchAll(/(?:\?v=|content="|\u00b7 v)(\d+)(?="|<\/title>)/g)].map(match => Number(match[1])));
  const edited = swSource.replace(/const APP_VERSION = \d+;/, `const APP_VERSION = ${current + 5};`);
  for (const [worker, requested, expected] of [
    [swSource, undefined, current + 1], [edited, undefined, current + 5], [swSource, '9001', 9001]
  ]) {
    const next = updateVersion({ worker, html }, requested);
    assert.equal(next.version, expected);
    assert.ok(next.worker.includes(`const APP_VERSION = ${expected};`));
    assert.deepEqual(versionsIn(next.html), new Set([expected]), 'every version in index.html follows APP_VERSION');
  }
  for (const invalid of ['0', '-1', 'abc', '1.5']) assert.throws(() => updateVersion({ worker: swSource, html }, invalid), /Usage/);
}

// ESM relative imports resolve without the importing script's query string. The backup archive reader is the
// exception: storage.js imports it with its revision so a stale HTTP-cached copy (LAN preview, no Service Worker)
// is never paired with a newer storage.js.
const storageSource = fs.readFileSync(path.join(root, 'js/storage.js'), 'utf8');
const archiveRevision = storageSource.match(/var BACKUP_ARCHIVE_REVISION = (\d+);/)[1];
const archiveImports = Array.from(storageSource.matchAll(/import\('\.\/backup-archive\.mjs([^']*)'\)/g), match => match[1]);
assert.deepEqual(archiveImports, ['?rev=' + archiveRevision], 'the archive import URL carries the reader revision');
const archiveSource = fs.readFileSync(path.join(root, 'js/backup-archive.mjs'), 'utf8');
assert.equal(archiveSource.match(/export const BACKUP_ARCHIVE_REVISION = (\d+);/)[1], archiveRevision,
  'storage.js and backup-archive.mjs agree on the reader revision');
const modules = ['./js/protocol2-authority.mjs', './js/backup-archive.mjs?rev=' + archiveRevision,
  './js/protocol2-reader.mjs', './js/protocol2-writer.mjs',
  './js/business-root.mjs', './js/root-canonical.mjs', './js/sha256.mjs', './js/sha256-vendor.mjs'];
assert.deepEqual(coreAssets.filter(asset => /\.mjs(?:\?|$)/.test(asset)), modules);
assert.ok(coreAssets.includes('./js/authority-budget.js'), 'ESM and classic authority budget must both be available offline');
for (const asset of coreAssets.filter(asset => /^\.\/(?:css|js)\//.test(asset) && !modules.includes(asset) && asset !== './js/authority-budget.js')) {
  assert.equal(asset.split('?')[1], `v=${pageVersion[1]}`,
    `Cached code must match the page version: ${asset}`);
}

for (const asset of coreAssets) {
  if (!asset.startsWith('./') || asset === './') continue;
  const relativePath = asset.slice(2).split('?')[0];
  assert.ok(fs.existsSync(path.join(root, relativePath)), `Cached asset does not exist: ${asset}`);
}

for (const asset of htmlAssets) {
  assert.ok(coreAssets.includes(asset), `HTML asset is missing or version-mismatched in CORE_ASSETS: ${asset}`);
}

const externalAssets = coreAssets.filter(asset => /^https?:/i.test(asset));
assert.deepEqual(externalAssets, [], 'Offline core cache must not contain external assets');
console.log(`PWA asset consistency pass (${htmlAssets.length} HTML assets, ${coreAssets.length} cached routes)`);
async function checkNetworkResponse() {
  for (const asset of ['index.html', 'icon-192.png', 'js/protocol2-authority.mjs']) {
    const request = new Request(new URL(asset, sandbox.self.location));
    let responsePromise;
    listeners.fetch({ request, respondWith(promise) { responsePromise = promise; } });
    const response = await responsePromise;
    assert.equal(response.status, 200, asset);
    assert.equal(await response.text(), 'online', asset);
  }
  console.log('Online responses survive cache write failures');

  // Only this release's own versioned code may skip the network.
  const open = sandbox.caches.open;
  sandbox.caches.open = async () => ({ match: async () => new Response('cached'), put: async () => {} });
  for (const [asset, expected] of [
    ['js/app.js?v=' + pageVersion[1], 'cached'], ['css/tokens.css?v=' + pageVersion[1], 'cached'],
    ['js/app.js?v=' + (Number(pageVersion[1]) + 1), 'online'], ['js/authority-budget.js', 'online'],
    ['js/protocol2-reader.mjs', 'online'], ['index.html', 'online']
  ]) {
    let responsePromise;
    listeners.fetch({ request: new Request(new URL(asset, sandbox.self.location)),
      respondWith(promise) { responsePromise = promise; } });
    assert.equal(await (await responsePromise).text(), expected, asset);
  }
  // 有本机副本时：服务器出错、断网、网络卡住都用副本；版本指针没有副本，回答 Offline。
  const online = sandbox.fetch;
  const hang = (request, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  const ask = async asset => {
    let responsePromise;
    listeners.fetch({ request: new Request(new URL(asset, sandbox.self.location)), respondWith(promise) { responsePromise = promise; } });
    return responsePromise;
  };
  for (const [name, fetch] of [['server error', async () => new Response('', { status: 503 })],
    ['offline', async () => { throw new Error('offline'); }], ['hanging', hang],
    ['hanging body', async (request, { signal }) => new Response(new ReadableStream({
      start(controller) { signal.addEventListener('abort', () => controller.error(new Error('aborted'))); } }))]]) {
    vm.runInContext('slowUntil = 0', sandbox);
    sandbox.fetch = fetch;
    assert.equal(await (await ask('index.html')).text(), 'cached', name);
    assert.equal(await (await ask('js/protocol2-reader.mjs')).text(), 'cached', name);
  }
  // 等不到一次以后，后面的文件不再逐个等
  let requests = 0;
  sandbox.fetch = (...args) => { requests++; return hang(...args); };
  assert.equal(await (await ask('js/protocol2-writer.mjs')).text(), 'cached');
  assert.equal(requests, 0, 'a slow network is not retried for every file');
  vm.runInContext('slowUntil = 0', sandbox);
  sandbox.caches.open = async () => ({ match: async () => undefined });
  const pointer = await ask('release-current.json');
  assert.deepEqual([pointer.status, pointer.statusText], [504, 'Offline'], 'the release check never hangs');
  sandbox.fetch = online;
  sandbox.caches.open = open;
  console.log('Slow, failing and offline networks fall back to this release cache');
  console.log('Versioned code is served from this release cache; everything else stays network-first');
}

checkNetworkResponse().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
