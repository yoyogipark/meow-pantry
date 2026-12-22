// 局域网预览服务：node scripts/serve-preview.cjs <发布目录> [端口，默认 8000]
// 局域网地址是 http，浏览器不启用 Service Worker 缓存，所以这里压缩文本文件，并让没变的文件只返回 304。
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');

const gzip = promisify(zlib.gzip);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png'
};

function createPreviewServer(directory) {
  const root = fs.realpathSync(directory);
  const cache = new Map();

  async function load(file) {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) throw new Error('Not a file');
    const cached = cache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
    const body = await fs.promises.readFile(file);
    const type = types[path.extname(file)] || 'application/octet-stream';
    const entry = {
      mtimeMs: stat.mtimeMs, size: stat.size, type, body,
      gzipped: /^text\/|json/.test(type) ? await gzip(body) : null,
      etag: 'W/"' + createHash('sha256').update(body).digest('hex').slice(0, 32) + '"'
    };
    cache.set(file, entry);
    return entry;
  }

  return http.createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    try {
      let name = decodeURIComponent(request.url.split('?')[0]);
      if (name.endsWith('/')) name += 'index.html';
      const file = await fs.promises.realpath(path.join(root, name));
      if (!file.startsWith(root + path.sep)) throw new Error('Outside the published directory');
      const entry = await load(file);
      const headers = { 'Content-Type': entry.type, 'Cache-Control': 'no-cache', ETag: entry.etag };
      if (entry.gzipped) headers.Vary = 'Accept-Encoding';
      if ((request.headers['if-none-match'] || '').split(/\s*,\s*/).includes(entry.etag)) {
        response.writeHead(304, headers).end();
        return;
      }
      const compressed = entry.gzipped && /\bgzip\b/.test(request.headers['accept-encoding'] || '');
      const body = compressed ? entry.gzipped : entry.body;
      if (compressed) headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = body.length;
      response.writeHead(200, headers).end(request.method === 'HEAD' ? undefined : body);
    } catch (error) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    }
  });
}

module.exports = { createPreviewServer };

if (require.main === module) {
  const [directory, port = '8000'] = process.argv.slice(2);
  if (!directory || !fs.existsSync(path.join(directory, 'index.html'))) {
    console.error('Usage: npm run serve:preview -- <published directory> [port]');
    process.exit(1);
  }
  createPreviewServer(directory).listen(Number(port), '0.0.0.0', () => {
    console.log('Preview of ' + directory + ' on port ' + port);
  });
}
