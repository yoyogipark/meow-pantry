const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createPreviewServer } = require('../scripts/serve-preview.cjs');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-preview-'));
const site = path.join(base, 'site');
fs.mkdirSync(path.join(site, 'js'), { recursive: true });
fs.writeFileSync(path.join(base, 'secret.txt'), 'secret');
fs.writeFileSync(path.join(site, 'index.html'), '<!doctype html>' + '喵'.repeat(2000));
fs.writeFileSync(path.join(site, 'js', 'app.js'), 'one();');
fs.writeFileSync(path.join(site, 'icon.png'), Buffer.from([1, 2, 3]));
fs.symlinkSync(path.join(base, 'secret.txt'), path.join(site, 'link.txt'));

const server = createPreviewServer(site);
const get = (url, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  http.request({ port: server.address().port, host: '127.0.0.1', path: url, headers, method }, response => {
    const chunks = [];
    response.on('data', chunk => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
  }).on('error', reject).end();
});

server.listen(0, '127.0.0.1', async () => {
  try {
    const html = fs.readFileSync(path.join(site, 'index.html'));
    const plain = await get('/');
    assert.deepEqual(plain.body, html);
    assert.equal(plain.headers['content-encoding'], undefined);
    const zipped = await get('/', { 'accept-encoding': 'gzip, deflate' });
    assert.equal(zipped.headers['content-encoding'], 'gzip');
    assert.ok(zipped.body.length < html.length / 4);
    assert.deepEqual(zlib.gunzipSync(zipped.body), html);
    assert.equal((await get('/icon.png', { 'accept-encoding': 'gzip' })).headers['content-encoding'], undefined);

    const script = await get('/js/app.js?v=1');
    assert.match(script.headers['content-type'], /javascript/);
    assert.equal(script.headers['cache-control'], 'no-cache');
    const unchanged = await get('/js/app.js?v=1', { 'if-none-match': script.headers.etag });
    assert.equal(unchanged.status, 304);
    assert.equal(unchanged.body.length, 0);
    fs.writeFileSync(path.join(site, 'js', 'app.js'), 'two(two);');
    const updated = await get('/js/app.js?v=1', { 'if-none-match': script.headers.etag });
    assert.equal(updated.status, 200, 'a newly published file is served at once');
    assert.equal(updated.body.toString(), 'two(two);');

    for (const url of ['/missing.js', '/js', '/../secret.txt', '/%2e%2e/secret.txt', '/link.txt', '/%']) {
      const blocked = await get(url);
      assert.equal(blocked.status, 404, url);
      assert.doesNotMatch(blocked.body.toString(), /secret/);
    }
    assert.equal((await get('/', {}, 'POST')).status, 405);
    console.log('Preview server compression, revalidation and path checks pass');
  } finally {
    server.close();
    fs.rmSync(base, { recursive: true, force: true });
  }
});
