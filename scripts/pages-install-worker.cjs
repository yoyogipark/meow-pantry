const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

const entry = path.join(__dirname, 'pages-artifact.cjs');
const installerRuntime = path.join(__dirname, 'release-installer.js');
const routeRuntime = path.join(__dirname, 'release-runtime.js');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function main() {
  const [operation, target, ...options] = process.argv.slice(2);
  if (!['build', 'verify'].includes(operation) || !target) {
    throw new Error('Usage: pages-install-worker.cjs build|verify OUTPUT [--commit SHA]');
  }

  const output = path.resolve(target);
  const verified = execFileSync(process.execPath, [entry, 'verify-versioned', output, ...options], { encoding: 'utf8' });
  const releaseId = verified.trim().match(/^Verified versioned release: ((?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64})$/)?.[1];
  if (!releaseId) throw new Error('Expected a verified versioned release');
  const manifest = fs.readFileSync(path.join(output, 'releases', releaseId, 'release-manifest.json'));
  const record = JSON.parse(manifest);
  const { releaseId: declaredId, packageDigest, ...identity } = record;
  // The verifier supplies the trusted ID. Also check the bytes we actually
  // embed, in case the file changed after that separate process exited.
  if (declaredId !== releaseId || packageDigest !== releaseId.slice(-64) ||
      sha(JSON.stringify(identity)) !== packageDigest ||
      !manifest.equals(Buffer.from(JSON.stringify(record, null, 2) + '\n'))) {
    throw new Error('Verified manifest changed before Worker generation');
  }
  const descriptor = {
    releaseId,
    manifestSha256: sha(manifest),
    files: record.files.map(file => file.path)
  };
  const file = path.join(output, 'install-' + releaseId + '.js');
  const pointer = Buffer.from(JSON.stringify({
    formatVersion: 1,
    releaseId,
    manifestSha256: descriptor.manifestSha256,
    worker: './install-' + releaseId + '.js'
  }, null, 2) + '\n');
  const pointerFile = path.join(output, 'release-current.json');
  const worker = Buffer.from(fs.readFileSync(installerRuntime, 'utf8') + '\n' +
    fs.readFileSync(routeRuntime, 'utf8') + '\n' + `
const descriptor = ${JSON.stringify(descriptor)};
const scope = self.registration.scope;
if (scope !== new URL('./', self.location.href).href) throw new Error('Unexpected candidate installation scope');
const activationCacheName = 'meow-pantry-release-control-v1';
const activationKey = new URL('.meow-release-activate/' +
  encodeURIComponent(scope) + '/' + descriptor.releaseId, scope).href;
const releaseInstaller = createReleaseInstaller(descriptor, {
  scope, caches: self.caches, fetch: self.fetch.bind(self), crypto: self.crypto, Response
});
const releaseRuntime = createReleaseRuntime(descriptor, {
  scope, clients: self.clients, caches: self.caches, installer: releaseInstaller,
  fetch: self.fetch.bind(self), Response
});

function validPageSource(source) {
  if (!source || source.type !== 'window') return false;
  try {
    const page = new URL(source.url);
    const appPath = new URL(scope).pathname;
    if (page.origin !== new URL(scope).origin || !page.pathname.startsWith(appPath)) return false;
    const relative = page.pathname.slice(appPath.length);
    return relative === '' || relative === 'index.html' ||
      /^releases\\/(?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}(?:\\/|\\/index\\.html)$/.test(relative);
  } catch { return false; }
}

function reply(event, result) {
  event.ports[0]?.postMessage(result);
}

self.addEventListener('install', event => {
  event.waitUntil(releaseInstaller.install().then(result => {
    console.info('Release installation complete', descriptor.releaseId, result.cacheName);
  }).catch(error => {
    console.error('Release installation failed', descriptor.releaseId, error.message);
    throw error;
  }));
});

self.addEventListener('message', event => {
  const type = event.data?.type;
  if (!['CHECK_RELEASE_PACKAGE', 'RECOVER_RELEASE_PACKAGE', 'LIST_COMPLETE_RELEASES',
    'ACTIVATE_RELEASE'].includes(type) ||
      !event.ports[0] || !validPageSource(event.source)) return;
  event.waitUntil((async () => {
    try {
      if (type === 'CHECK_RELEASE_PACKAGE') {
        reply(event, await releaseInstaller.inspect());
        return;
      }
      if (type === 'LIST_COMPLETE_RELEASES') {
        reply(event, await releaseInstaller.listCompletePackages());
        return;
      }
      if (type === 'RECOVER_RELEASE_PACKAGE') {
        const installed = await releaseInstaller.install();
        releaseRuntime.reset();
        const verified = await releaseInstaller.inspect();
        reply(event, verified.state === 'complete'
          ? { ...verified, cacheName: installed.cacheName }
          : { state: 'failed', reason: verified.reason || verified.state });
        return;
      }
      const verified = await releaseInstaller.inspect();
      if (verified.state !== 'complete') {
        reply(event, { state: 'failed', reason: verified.reason || verified.state });
        return;
      }
      const permission = {
        formatVersion: 1,
        scope,
        releaseId: descriptor.releaseId,
        manifestSha256: descriptor.manifestSha256,
        token: Array.from(self.crypto.getRandomValues(new Uint8Array(16)),
          byte => byte.toString(16).padStart(2, '0')).join('')
      };
      const cache = await self.caches.open(activationCacheName);
      await cache.put(activationKey, new Response(JSON.stringify(permission), {
        headers: { 'content-type': 'application/json' }
      }));
      await self.skipWaiting();
      reply(event, { state: 'activating', releaseId: descriptor.releaseId });
    } catch (error) {
      reply(event, { state: 'failed', reason: error.message });
    }
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    let cache;
    try { cache = await self.caches.open(activationCacheName); }
    catch (error) {
      console.error('Release activation permission unavailable', descriptor.releaseId, error.message);
      return;
    }
    const response = await cache.match(activationKey);
    if (!response) return;
    let permission;
    try { permission = await response.json(); }
    catch { permission = null; }
    const approved = permission?.formatVersion === 1 && permission.scope === scope &&
      permission.releaseId === descriptor.releaseId &&
      permission.manifestSha256 === descriptor.manifestSha256 &&
      /^[0-9a-f]{32}$/.test(permission.token || '');
    if (!approved || !await cache.delete(activationKey)) return;
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  if (!releaseRuntime.shouldHandle(event.request)) return;
  event.respondWith(releaseRuntime.route(event));
});
`);
  if (operation === 'build') {
    const temporary = fs.mkdtempSync(path.join(output, '.install-worker-'));
    try {
      const candidate = path.join(temporary, 'worker.js');
      fs.writeFileSync(candidate, worker, { flag: 'wx' });
      try { fs.linkSync(candidate, file); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    } finally {
      fs.rmSync(temporary, { recursive: true, force: true });
    }
    const pointerTemporary = path.join(output, '.release-current-' + process.pid + '-' +
      require('node:crypto').randomBytes(8).toString('hex'));
    try {
      fs.writeFileSync(pointerTemporary, pointer, { flag: 'wx', mode: 0o644 });
      fs.renameSync(pointerTemporary, pointerFile);
    } finally {
      fs.rmSync(pointerTemporary, { force: true });
    }
  }
  if (!fs.lstatSync(file).isFile() || !fs.readFileSync(file).equals(worker)) {
    throw new Error('Candidate Worker does not match the verified release');
  }
  if (!fs.lstatSync(pointerFile).isFile() || !fs.readFileSync(pointerFile).equals(pointer)) {
    throw new Error('Current release pointer does not match the verified release');
  }
  console.log(file);
}

if (require.main === module) {
  try { main(); }
  catch (error) { console.error('Pages installation Worker: ' + error.message); process.exitCode = 1; }
}
