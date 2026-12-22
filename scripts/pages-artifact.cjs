const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { JSDOM } = require('jsdom');

const project = path.resolve(__dirname, '..');
const manifestName = 'release-manifest.json';
const pagesBase = new URL('https://pages.invalid/meow-pantry/');
const types = new Map([
  ['.html', 'text/html'], ['.css', 'text/css'], ['.js', 'text/javascript'],
  ['.mjs', 'text/javascript'], ['.json', 'application/json'], ['.png', 'image/png']
]);

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function readWhitelist(root) {
  const list = JSON.parse(fs.readFileSync(path.join(root, 'scripts/pages-assets.json'), 'utf8'));
  const files = [...list.entryFiles, ...list.classicScripts, ...list.modules];
  const identities = new Set();
  for (const name of files) {
    check(typeof name === 'string' && /^(?:css\/[a-z0-9-]+\.css|js\/[a-z0-9-]+\.m?js|index\.html|sw\.js|manifest\.json|icon-(?:192|512)\.png)$/.test(name),
      'Unsafe release path: ' + name);
    check(!identities.has(name), 'Duplicate release path: ' + name);
    identities.add(name);
  }
  return { files: files.sort(), classicScripts: list.classicScripts };
}

function readRegular(root, name) {
  let current = root;
  const parts = name.split('/');
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    check(stat, 'Missing file: ' + name);
    check(!stat.isSymbolicLink(), 'Symbolic link: ' + current);
    check(index === parts.length - 1 ? stat.isFile() : stat.isDirectory(), 'Invalid file or directory: ' + current);
  }
  return fs.readFileSync(current);
}

function checkType(name, bytes) {
  const ext = path.extname(name);
  const text = ext === '.png' ? '' : bytes.toString('utf8').trimStart();
  try {
    if (ext === '.png') {
      check(bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')), 'invalid PNG signature');
    } else if (ext === '.html') {
      check(/^<!doctype html\s*>/i.test(text), 'expected an HTML document');
    } else {
      check(!text.startsWith('<'), 'HTML or XML response');
      if (ext === '.json') JSON.parse(text);
      if (ext === '.js') new vm.Script(text, { filename: name });
      if (ext === '.mjs') {
        execFileSync(process.execPath, ['--input-type=module', '--check'], { input: bytes, stdio: ['pipe', 'pipe', 'pipe'] });
      }
      if (ext === '.css') check(text.includes('{') && text.includes('}'), 'expected CSS rules');
    }
  } catch (error) {
    throw new Error('Wrong resource type for ' + name + ': ' + error.message);
  }
  return types.get(ext);
}

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function checkHtml(html, classicScripts, offline, versioned) {
  // Parse the document without executing scripts or loading subresources.
  const dom = new JSDOM(html, { includeNodeLocations: true });
  const { document } = dom.window;
  try {
    check(!document.querySelector('base'), 'HTML base override is unsupported');
    check(![...document.querySelectorAll('meta[http-equiv]')].some(meta =>
      meta.httpEquiv.toLowerCase() === 'content-security-policy'), 'HTML Content Security Policy is unsupported by the script gate');
    const body = dom.nodeLocation(document.body);
    check(document.body?.localName === 'body' && body?.startTag && body.endTag, 'Expected explicit HTML body for classic scripts');
    const scripts = [];
    for (const script of document.querySelectorAll('script')) {
      const ref = script.getAttribute('src');
      check(ref, 'Expected an external classic script');
      const location = dom.nodeLocation(script);
      check(script.namespaceURI === 'http://www.w3.org/1999/xhtml' && script.parentElement === document.body &&
        location?.startOffset >= body.startTag.endOffset && location.endTag &&
        location.endOffset <= body.endTag.startOffset, 'Classic script must be declared directly inside the HTML body: ' + ref);
      const declaredType = script.getAttribute('type') ?? '';
      const type = declaredType.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '').toLowerCase();
      check(declaredType === '' || ['text/javascript', 'application/javascript'].includes(type),
        'Unsupported classic script type: ' + declaredType + ' in ' + ref);
      // Scheduling, legacy execution gates and unverified integrity attributes
      // are outside the app's synchronous classic-script contract.
      for (const attr of script.getAttributeNames()) {
        check(['src', 'type', 'id', 'class'].includes(attr) || attr.startsWith('data-'),
          'Unsupported classic script attribute: ' + attr + ' in ' + ref);
      }
      const file = offline(ref, 'index.html', ['.js']);
      check(!scripts.includes(file), 'Duplicate classic script: ' + file);
      scripts.push(file);
    }
    check(isDeepStrictEqual(scripts, classicScripts), 'HTML classic script order or membership differs from release whitelist');

    const expected = { stylesheet: ['.css'], modulepreload: ['.mjs'], manifest: ['.json'], icon: ['.png'], 'apple-touch-icon': ['.png'] };
    for (const link of document.querySelectorAll('link[href]')) {
      const rel = link.getAttribute('rel');
      const extensions = Object.hasOwn(expected, rel) ? expected[rel] : undefined;
      if (versioned) check(extensions, 'Unsupported HTML link relation: ' + rel);
      offline(link.getAttribute('href'), 'index.html', extensions);
    }
    for (const img of document.querySelectorAll('img[src]')) {
      const ref = img.getAttribute('src');
      if (!versioned || !isInlineImage(ref, 'index.html')) offline(ref, 'index.html', ['.png']);
    }
    if (versioned) checkVersionedHtml(dom, html, offline);
  } finally {
    dom.window.close();
  }
}

function isInlineImage(ref, owner) {
  if (!/^data:/i.test(ref)) return false;
  check(/^data:image\/(?:svg\+xml|png|gif|jpeg|webp)(?:;base64)?,/i.test(ref),
    'Unsupported inline image data in ' + owner);
  return true;
}

function checkPlainSelect(dom, source, node) {
  const location = dom.nodeLocation(node);
  check(location?.startTag && location.endTag, 'Expected explicit HTML select boundaries');
  // Older parsers discard rich option markup. Inspect the original children
  // outside the select parsing context before trusting the ordinary DOM.
  const fragment = JSDOM.fragment(source.slice(location.startTag.endOffset, location.endTag.startOffset));
  for (const child of fragment.querySelectorAll('*')) {
    check((child.localName === 'option' || child.localName === 'optgroup') &&
      child.namespaceURI === node.namespaceURI, 'Unsupported HTML element inside select: ' + child.localName);
    for (const name of child.getAttributeNames()) {
      check(['value', 'label', 'disabled', 'hidden', 'selected'].includes(name) || name.startsWith('data-'),
        'Unsupported HTML option attribute: ' + name);
    }
  }
}

function checkVersionedHtml(dom, source, offline) {
  const svg = 'http://www.w3.org/2000/svg';
  const html = 'http://www.w3.org/1999/xhtml';
  const unsupportedElements = new Set(['template', 'noscript', 'picture', 'source', 'iframe', 'frame', 'object',
    'embed', 'audio', 'video', 'track', 'portal', 'fencedframe', 'bgsound', 'animate', 'animatemotion',
    'animatetransform', 'set', 'foreignobject']);
  const unsupportedAttributes = new Set(['srcset', 'imagesrcset', 'imagesizes', 'poster', 'srcdoc', 'background',
    'ping', 'manifest', 'xml:base', 'codebase', 'archive', 'classid', 'lowsrc', 'dynsrc']);
  const svgCss = /^(?:fill|stroke|filter|clip-path|mask|marker(?:-start|-mid|-end)?|cursor)$/;
  for (const node of dom.window.document.querySelectorAll('*')) {
    const tag = node.localName.toLowerCase();
    check(node.namespaceURI === html || node.namespaceURI === svg, 'Unsupported HTML element namespace: ' + tag);
    // jsdom keeps template contents in a separate fragment even when a
    // browser would activate a declarative shadow root. This app uses
    // neither templates nor alternate noscript markup in its release HTML.
    for (const name of node.getAttributeNames()) {
      check(!name.toLowerCase().startsWith('shadowroot'), 'Unsupported declarative Shadow DOM attribute: ' + name + ' on ' + tag);
    }
    check(!unsupportedElements.has(tag), 'Unsupported HTML resource element: ' + tag);
    if (tag === 'select') checkPlainSelect(dom, source, node);
    if (tag === 'meta') {
      check(!node.hasAttribute('http-equiv'), 'Unsupported HTML meta http-equiv');
      check(!node.hasAttribute('charset') || /^utf-8$/i.test(node.getAttribute('charset')), 'Unsupported HTML encoding');
    }
    for (const { name, value } of node.attributes) {
      check(!unsupportedAttributes.has(name), 'Unsupported HTML resource attribute: ' + name + ' on ' + tag);
      check(!name.startsWith('on'), 'Unsupported HTML inline event handler: ' + name + ' on ' + tag);
      if (name === 'src') {
        check(node.namespaceURI === html && (tag === 'script' || tag === 'img'), 'Unsupported HTML src on ' + tag);
      }
      if (name === 'href' || name === 'xlink:href') {
        check((node.namespaceURI === html && tag === 'link' && name === 'href') ||
          (node.namespaceURI === svg && tag === 'use' && /^#[\w.-]+$/.test(value)),
        'Unsupported HTML resource attribute: ' + name + ' on ' + tag);
      }
      if (name === 'style' || (node.namespaceURI === svg && svgCss.test(name))) {
        checkVersionedCss(value, 'index.html', offline, false);
      }
    }
    if (tag === 'style') checkVersionedCss(node.textContent, 'index.html', offline);
  }
}

// Scan the supported CSS tokens before URL resolution. Unsupported escape
// syntax is rejected rather than interpreted differently from a browser.
function checkVersionedCss(source, owner, offline, allowImport = true) {
  const tokens = /\/\*[\s\S]*?\*\/|"[^"\\\r\n\f]*"|'[^'\\\r\n\f]*'|[\\"']|\/\*|@?[-\w\u0080-\uffff]+/g;
  const trivia = /(?:[ \t\n\r\f]|\/\*[\s\S]*?\*\/)*/y;
  const quoted = /"([^"\\\n\r\f]*)"|'([^'\\\n\r\f]*)'/y;
  const url = /url\([ \t\n\r\f]*(?:"([^"\\\n\r\f]*)"|'([^'\\\n\r\f]*)'|([^ "'()\\\t\n\r\f]+))[ \t\n\r\f]*\)/iy;
  const alternateImages = new Set(['image', 'image-set', '-webkit-image-set', 'src', 'paint', 'url-prefix']);
  const atRules = new Set(['@media', '@supports', '@keyframes', '@font-face', '@layer', '@container']);
  check(!/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/.test(source), 'Unsupported CSS control character in ' + owner);

  function readUrl(at) {
    url.lastIndex = at;
    const match = url.exec(source);
    check(match && !match[3]?.includes('/*'), 'Unsupported CSS URL syntax in ' + owner);
    tokens.lastIndex = url.lastIndex;
    return match[1] ?? match[2] ?? match[3];
  }

  for (let match; (match = tokens.exec(source));) {
    const token = match[0].toLowerCase();
    check(token !== '\\' && token !== '"' && token !== "'", 'Unsupported CSS escape or string syntax in ' + owner);
    check(token !== '/*', 'Unclosed CSS comment in ' + owner);
    if (token === '@import') {
      check(allowImport, 'Unsupported CSS @import in inline declaration in ' + owner);
      trivia.lastIndex = tokens.lastIndex;
      trivia.exec(source);
      quoted.lastIndex = trivia.lastIndex;
      const ref = quoted.exec(source);
      if (ref) tokens.lastIndex = quoted.lastIndex;
      offline(ref ? ref[1] ?? ref[2] : readUrl(trivia.lastIndex), owner, ['.css']);
    } else if (token.startsWith('@')) {
      check(atRules.has(token), 'Unsupported CSS at-rule ' + token + ' in ' + owner);
    } else if (source[tokens.lastIndex] === '(') {
      check(!alternateImages.has(token), 'Unsupported CSS resource function ' + token + ' in ' + owner);
      if (token === 'url') {
        const ref = readUrl(match.index);
        if (!/^#[\w.-]+$/.test(ref) && !isInlineImage(ref, owner)) offline(ref, owner);
      }
    }
  }
}

// Covers the literal dependency forms used by this app. New computed module
// imports need an explicit release dependency declaration and a browser test.
function checkClosure(files, classicScripts, base = pagesBase, versioned = false) {
  const requiredRoutes = new Set();
  const dependencies = new Map();
  function link(ref, owner, expected, allowDirectory = false) {
    check(typeof ref === 'string' && ref && !/[\\%\s]/.test(ref) && !/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(ref),
      'Invalid resource reference in ' + owner + ': ' + ref);
    if (versioned) {
      let depth = owner.split('/').length - 1;
      check(!ref.startsWith('/'), 'Non-relative versioned reference from ' + owner + ': ' + ref);
      for (const part of ref.split(/[?#]/, 1)[0].split('/')) {
        if (part === '..') depth -= 1;
        else if (part && part !== '.') depth += 1;
        check(depth >= 0, 'Resource escapes the release directory from ' + owner + ': ' + ref);
      }
    }
    const url = new URL(ref, owner === 'index.html' ? base : new URL(owner, base));
    check(url.origin === base.origin && url.pathname.startsWith(base.pathname) && !url.username && !url.password,
      'Resource escapes the Pages scope in ' + owner + ': ' + ref);
    const name = url.pathname.slice(base.pathname.length);
    check(name || allowDirectory, 'Unexpected directory reference in ' + owner + ': ' + ref);
    const file = name || 'index.html';
    check(files.has(file), 'Missing dependency from ' + owner + ': ' + ref);
    if (expected) check(expected.includes(path.extname(file)), 'Wrong dependency type from ' + owner + ': ' + ref);
    if (versioned) {
      const edge = { from: owner, reference: ref, to: file };
      dependencies.set(JSON.stringify(edge), edge);
    }
    return file;
  }

  function offline(ref, owner, expected, allowDirectory) {
    const file = link(ref, owner, expected, allowDirectory);
    const url = new URL(ref, new URL(owner, base));
    url.hash = '';
    requiredRoutes.add(url.href);
    return file;
  }

  checkHtml(files.get('index.html').toString(), classicScripts, offline, versioned);

  const pwa = JSON.parse(files.get('manifest.json'));
  if (versioned) {
    const supported = new Set(['name', 'short_name', 'description', 'start_url', 'scope', 'display',
      'orientation', 'background_color', 'theme_color', 'icons']);
    for (const key of Object.keys(pwa)) check(supported.has(key), 'Unsupported web manifest member: ' + key);
  }
  offline(pwa.start_url, 'manifest.json', ['.html'], true);
  link(pwa.scope, 'manifest.json', ['.html'], true);
  for (const icon of pwa.icons) offline(icon.src, 'manifest.json', ['.png']);
  const worker = files.get('sw.js').toString();
  const precache = worker.match(/\bconst\s+CORE_ASSETS\s*=\s*\[([^\]]+)\]/);
  check(precache, 'Missing literal Service Worker precache list');
  // `...?v=${APP_VERSION}` is the only computed form allowed; it resolves to the single literal declared in sw.js.
  // Older releases have plain literals and no APP_VERSION; they must stay buildable for rollback.
  if (precache[1].includes('${APP_VERSION}')) {
    const appVersions = [...worker.matchAll(/\bAPP_VERSION\s*=(?!=)\s*([^;\n]*)/g)].map(match => match[1]);
    check(appVersions.length === 1 && /^[1-9]\d*$/.test(appVersions[0]), 'Expected one literal APP_VERSION in sw.js');
    precache[1] = precache[1].replace(/`([^`$'"]+\?v=)\$\{APP_VERSION\}`/g, (all, ref) => "'" + ref + appVersions[0] + "'");
  }
  const strings = /(['"])([^'"]+)\1/g;
  check(/^[\s,]*$/.test(precache[1].replace(strings, '')), 'Non-literal Service Worker precache reference');
  const routes = new Set();
  const cached = new Set();
  for (const [, , ref] of precache[1].matchAll(strings)) {
    const file = link(ref, 'sw.js', null, true);
    const url = new URL(ref, base).href.split('#')[0];
    check(!routes.has(url), 'Duplicate precache URL: ' + ref);
    routes.add(url);
    cached.add(file);
  }
  for (const name of files.keys()) {
    // This app precaches every whitelisted resource except the worker itself.
    if (name !== 'sw.js') check(cached.has(name), 'Resource missing from precache: ' + name);
    const ext = path.extname(name);
    const source = files.get(name).toString();
    if (!versioned && ext === '.mjs') {
      for (const [, , ref] of source.matchAll(/(?:\bfrom\s*|^\s*import\s*)(['"])([^'"]+)\1/gm)) {
        offline(ref, name, ['.mjs', '.js']);
      }
    }
    if (ext === '.js' || ext === '.mjs') {
      if (versioned) {
        for (const ref of moduleReferences(source, ext, name)) offline(ref, name, ['.mjs', '.js']);
      } else {
        for (const match of source.matchAll(/\bimport\s*\(([^)]*)\)/g)) {
          const literal = match[1].match(/^\s*(['"])([^'"]+)\1\s*$/);
          check(literal, 'Undeclared computed import in ' + name);
          offline(literal[2], name, ['.mjs', '.js']);
        }
      }
      for (const [, , ref] of source.matchAll(/navigator\.serviceWorker\.register\s*\(\s*(['"])([^'"]+)\1/g)) {
        link(ref, 'index.html', ['.js']);
      }
    }
    if (ext === '.css' && versioned) checkVersionedCss(source, name, offline);
    if (ext === '.css' && !versioned) {
      for (const [, quoted, single, bare] of source.matchAll(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/gi)) {
        const ref = quoted ?? single ?? bare;
        if (!ref.startsWith('data:')) offline(ref, name);
      }
      for (const [, , ref] of source.matchAll(/@import\s+(['"])([^'"]+)\1/gi)) offline(ref, name, ['.css']);
    }
  }
  for (const url of requiredRoutes) check(routes.has(url), 'Required URL missing from precache: ' + url);
  return {
    dependencies: [...dependencies.values()],
    precache: [...routes].map(url => url.slice(base.href.length))
  };
}

function moduleReferences(source, ext, name) {
  const { parse } = require('acorn');
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: ext === '.mjs' ? 'module' : 'script' });
  const refs = [];
  function visit(node) {
    if (['ImportDeclaration', 'ImportExpression', 'ExportAllDeclaration', 'ExportNamedDeclaration'].includes(node.type) && node.source) {
      check(node.source.type === 'Literal' && typeof node.source.value === 'string', 'Undeclared computed import in ' + name);
      check(/^\.{1,2}\//.test(node.source.value), 'Non-relative module reference in ' + name + ': ' + node.source.value);
      refs.push(node.source.value);
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => { if (child?.type) visit(child); });
      else if (value?.type) visit(value);
    }
  }
  visit(tree);
  return refs;
}

function readSource(root, commit, versioned) {
  const list = readWhitelist(root);
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const head = git('rev-parse', 'HEAD').toString().trim();
  if (commit) {
    check(/^[0-9a-f]{40}$/.test(commit) && commit === head, 'Build commit does not match checkout HEAD');
    check(!git('status', '--porcelain').length, 'Commit artifact requires a clean checkout');
  }
  function sourceFile(name, historicalBuilderInput = false) {
    const bytes = readRegular(root, name);
    if (commit && (!historicalBuilderInput || git('ls-tree', '--name-only', commit, '--', name).length)) {
      let original;
      try { original = git('show', commit + ':' + name); }
      catch { throw new Error('Not in release commit: ' + name); }
      check(bytes.equals(original), 'Source differs from release commit: ' + name);
    }
    return bytes;
  }
  const files = new Map(list.files.map(name => [name, sourceFile(name)]));
  const entries = [...files].map(([name, bytes]) => ({
    path: name, size: bytes.length, sha256: sha(bytes), contentType: checkType(name, bytes)
  }));
  const inputs = versioned ? {
    rulesSha256: sha(sourceFile('scripts/pages-artifact.cjs', true)),
    whitelistSha256: sha(sourceFile('scripts/pages-assets.json', true)),
    lockSha256: sha(sourceFile('package-lock.json'))
  } : undefined;
  return { files, inputs, classicScripts: list.classicScripts, manifest: {
    formatVersion: 1,
    source: commit ? { kind: 'git-commit', commit } : { kind: 'workspace', baseCommit: head },
    files: entries
  } };
}

function walk(root, directory = '') {
  return fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const name = directory ? directory + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      check(name === 'js' || name === 'css', 'Unexpected release directory: ' + name);
      return walk(root, name);
    }
    check(entry.isFile(), 'Non-regular artifact entry: ' + name);
    return name;
  });
}

function verify(output, expected, releaseBase) {
  check(fs.lstatSync(output).isDirectory(), 'Artifact root must be a regular directory');
  const manifestBytes = readRegular(output, manifestName);
  const actual = JSON.parse(manifestBytes);
  check(actual.formatVersion === expected.manifest.formatVersion &&
    isDeepStrictEqual(actual.source, expected.manifest.source), 'Artifact source identity mismatch');
  const files = new Map();
  for (const { path: name, size, sha256, contentType } of expected.manifest.files) {
    const bytes = readRegular(output, name);
    check(checkType(name, bytes) === contentType, 'Wrong content type: ' + name);
    check(bytes.length === size, 'Size mismatch: ' + name);
    check(sha(bytes) === sha256, 'Digest mismatch: ' + name);
    files.set(name, bytes);
  }
  const allowed = new Set([manifestName, ...files.keys()]);
  for (const file of walk(output)) check(allowed.has(file), 'Unexpected release file: ' + file);
  check(isDeepStrictEqual(actual, expected.manifest), 'Artifact manifest entries differ from the expected files');
  if (releaseBase) check(manifestBytes.equals(serialize(expected.manifest)), 'Non-canonical versioned manifest bytes');
  checkClosure(files, expected.classicScripts, releaseBase, Boolean(releaseBase));
}

function serialize(manifest) {
  return Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
}

function writeArtifact(output, expected) {
  for (const [name, bytes] of expected.files) {
    const target = path.join(output, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: 'wx', mode: 0o644 });
  }
  fs.writeFileSync(path.join(output, manifestName), serialize(expected.manifest), { flag: 'wx', mode: 0o644 });
}

function checkBuildLocation(output) {
  const parent = fs.realpathSync(path.dirname(output));
  const relative = path.relative(fs.realpathSync(project), path.join(parent, path.basename(output)));
  check(relative.startsWith('..' + path.sep) || path.isAbsolute(relative), 'Build output must be outside the source tree');
}

function versionedSource(expected) {
  const { source, files } = expected.manifest;
  // Runtime files are copied verbatim. The only generation step is the
  // manifest, which is derived after the identity payload is hashed.
  const roles = {
    entry: 'index.html', worker: 'sw.js', webManifest: 'manifest.json',
    classicScripts: expected.classicScripts,
    modules: files.filter(file => file.path.endsWith('.mjs')).map(file => file.path)
  };
  const candidateBase = new URL('releases/package/', pagesBase);
  const closure = checkClosure(expected.files, expected.classicScripts, candidateBase, true);
  const identity = {
    formatVersion: 2,
    source,
    build: {
      layout: 'relative-copy-v1',
      ...expected.inputs,
      moduleParserSha256: sha(fs.readFileSync(require.resolve('acorn')))
    },
    roles,
    files,
    ...closure
  };
  const packageDigest = sha(Buffer.from(JSON.stringify(identity)));
  const releaseId = (source.kind === 'workspace' ? 'workspace-' : 'git-' + source.commit + '-') + packageDigest;
  const manifest = { ...identity, releaseId, packageDigest };
  return { ...expected, manifest };
}

function candidate(operation, output, expected) {
  const { releaseId } = expected.manifest;
  const releases = path.join(output, 'releases');
  const directory = path.join(releases, releaseId);
  const releaseBase = new URL('releases/' + releaseId + '/', pagesBase);
  if (operation === 'build') {
    checkBuildLocation(output);
    try { fs.mkdirSync(output); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  check(fs.lstatSync(output).isDirectory(), 'Candidate root must be a regular directory');
  if (operation === 'build' && !fs.lstatSync(releases, { throwIfNoEntry: false })) {
    try { fs.mkdirSync(releases); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  check(fs.lstatSync(releases).isDirectory(), 'Releases root must be a regular directory');
  if (operation === 'verify') {
    verify(directory, expected, releaseBase);
    return directory;
  }

  // All builders for this store serialize promotion for the same ID. Private
  // staging and lock directories are outside the release URL namespace.
  const lock = path.join(output, '.lock-' + releaseId);
  try { fs.mkdirSync(lock); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('Release promotion is locked: ' + releaseId);
  }
  try {
    if (fs.lstatSync(directory, { throwIfNoEntry: false })) {
      try { verify(directory, expected, releaseBase); }
      catch (error) { throw new Error('Immutable release differs: ' + error.message); }
      return directory;
    }
    const staging = fs.mkdtempSync(path.join(output, '.staging-'));
    try {
      writeArtifact(staging, expected);
      verify(staging, expected, releaseBase);
      check(!fs.lstatSync(directory, { throwIfNoEntry: false }), 'Immutable release appeared during promotion: ' + releaseId);
      fs.renameSync(staging, directory);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
    return directory;
  } finally {
    fs.rmdirSync(lock);
  }
}

function main() {
  const [operation, target, ...options] = process.argv.slice(2);
  check(['build', 'verify', 'build-versioned', 'verify-versioned'].includes(operation) && target,
    'Usage: pages-artifact.cjs build|verify|build-versioned|verify-versioned OUTPUT [--commit SHA]');
  check(!options.length || (options.length === 2 && options[0] === '--commit' && options[1]), 'Invalid commit option');
  const output = path.resolve(target);
  const isVersioned = operation.endsWith('-versioned');
  const expected = readSource(project, options[1], isVersioned);
  if (isVersioned) {
    const versioned = versionedSource(expected);
    candidate(operation.split('-')[0], output, versioned);
    console.log('Verified versioned release: ' + versioned.manifest.releaseId);
    return;
  }
  if (operation === 'build') {
    checkBuildLocation(output);
    checkClosure(expected.files, expected.classicScripts);
    fs.mkdirSync(output);
    writeArtifact(output, expected);
  }
  verify(output, expected);
  console.log('Verified ' + expected.manifest.files.length + ' Pages assets and ' + manifestName +
    ' (' + expected.manifest.source.kind + '): ' + sha(readRegular(output, manifestName)));
}

if (require.main === module) {
  try { main(); }
  catch (error) { console.error('Pages artifact: ' + error.message); process.exitCode = 1; }
}
