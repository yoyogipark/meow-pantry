const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const script = path.join(root, 'scripts/pages-artifact.cjs');
const manifest = 'release-manifest.json';
const assetVersion = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/[?&]v=(\d+)/)?.[1];
assert.ok(assetVersion, 'Expected versioned release asset references in index.html');
const assetQuery = '?v=' + assetVersion;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-pages-test-'));
const output = path.join(temp, 'site');
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();

function run(cli, args, error) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, error ? 1 : 0, result.stderr);
  if (error) assert.match(result.stderr, error);
}

function rejectArtifact(name, mutate, error) {
  const broken = path.join(temp, name);
  fs.cpSync(output, broken, { recursive: true });
  mutate(broken);
  run(script, ['verify', broken], error);
}

function edit(file, transform) {
  fs.writeFileSync(file, transform(fs.readFileSync(file, 'utf8')));
}

function editManifest(dir, transform) {
  edit(path.join(dir, manifest), raw => JSON.stringify(transform(JSON.parse(raw))));
}

try {
  run(script, ['build', output]);
  run(script, ['verify', output]);
  const record = JSON.parse(fs.readFileSync(path.join(output, manifest), 'utf8'));
  assert.deepEqual(record.source, { kind: 'workspace', baseCommit: head });
  const requiredModules = ['js/business-root.mjs', 'js/protocol2-authority.mjs',
    'js/protocol2-reader.mjs', 'js/protocol2-writer.mjs', 'js/root-canonical.mjs',
    'js/sha256.mjs', 'js/sha256-vendor.mjs'];
  for (const [index, file] of [...requiredModules, 'js/authority-budget.js', 'js/constants.js',
    'css/tokens.css', 'manifest.json', 'icon-192.png', 'icon-512.png'].entries()) {
    rejectArtifact('missing-' + index, dir => fs.unlinkSync(path.join(dir, file)), /Missing file:/);
  }
  rejectArtifact('size', dir => fs.appendFileSync(path.join(dir, 'js/constants.js'), '\n'), /Size mismatch/);
  rejectArtifact('digest', dir => edit(path.join(dir, 'js/constants.js'), text => text.replace('MeowPantryLocalDB', 'MeowPantryLocalXX')), /Digest mismatch/);
  rejectArtifact('html-as-js', dir => fs.writeFileSync(path.join(dir, 'js/constants.js'), '<!DOCTYPE html><h1>404</h1>'), /Wrong resource type/);
  rejectArtifact('json-as-png', dir => fs.writeFileSync(path.join(dir, 'icon-192.png'), '{}'), /Wrong resource type/);
  rejectArtifact('extra', dir => fs.writeFileSync(path.join(dir, '.git'), 'unexpected'), /Unexpected release file/);
  rejectArtifact('link', dir => {
    fs.unlinkSync(path.join(dir, 'js/constants.js'));
    fs.symlinkSync(path.join(output, 'js/constants.js'), path.join(dir, 'js/constants.js'));
  }, /Symbolic link/);
  rejectArtifact('link-directory', dir => {
    fs.renameSync(path.join(dir, 'js'), path.join(dir, 'other'));
    fs.symlinkSync(path.join(dir, 'other'), path.join(dir, 'js'), 'dir');
  }, /Symbolic link/);
  rejectArtifact('identity', dir => editManifest(dir, body => ({ ...body, source: { kind: 'git-commit', commit: head } })),
    /source identity mismatch/);
  rejectArtifact('declared-type', dir => editManifest(dir, body => {
    body.files[0].contentType = 'text/html';
    return body;
  }), /manifest entries differ/);
  run(script, ['verify', output, '--commit', '0'.repeat(40)], /commit does not match/);
  assert.equal(fs.existsSync(path.join(output, 'tests')), false);
  assert.equal(fs.existsSync(path.join(output, '.github')), false);

  // Build from fixtures, so both bytes and hashes reflect the defect. These
  // cases must fail the dependency gate even without artifact tampering.
  const source = path.join(temp, 'fixture-source');
  fs.cpSync(output, source, { recursive: true });
  fs.mkdirSync(path.join(source, 'scripts'));
  for (const file of ['pages-artifact.cjs', 'pages-assets.json']) {
    fs.copyFileSync(path.join(root, 'scripts', file), path.join(source, 'scripts', file));
  }
  const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(source, '.git'), 'gitdir: ' + gitDir + '\n');
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(source, 'node_modules'), 'dir');
  const fixture = path.join(source, 'scripts/pages-artifact.cjs');
  run(fixture, ['build', path.join(temp, 'not-committed'), '--commit', head], /requires a clean checkout/);
  let attempt = 0;
  function rejectSource(name, transform, error) {
    const file = path.join(source, name);
    const original = fs.readFileSync(file);
    try {
      fs.writeFileSync(file, transform(original.toString()));
      const target = path.join(temp, 'source-invalid-' + attempt++);
      run(fixture, ['build', target], error);
      assert.equal(fs.existsSync(target), false);
    } finally {
      fs.writeFileSync(file, original);
    }
  }

  const assets = 'scripts/pages-assets.json';
  rejectSource(assets, raw => raw.replace('"index.html"', '"../index.html"'), /Unsafe release path/);
  rejectSource(assets, raw => raw.replace('"sw.js"', '"index.html"'), /Duplicate release path/);
  rejectSource(assets, raw => raw.replace('"js/root-canonical.mjs"', '"js/missing.mjs"'), /Missing file/);
  rejectSource('js/protocol2-reader.mjs', raw => raw.replace("'./root-canonical.mjs'", "'./missing.mjs'"), /Missing dependency from js\/protocol2-reader/);
  rejectSource('js/storage.js', raw => raw.replace("import('./protocol2-authority.mjs')", 'import(modulePath)'), /Undeclared computed import/);
  rejectSource('index.html', raw => raw.replace('./css/styles.css' + assetQuery, '../styles.css'), /escapes the Pages scope/);
  rejectSource('index.html', raw => raw.replace('./css/styles.css' + assetQuery, './manifest.json'), /Wrong dependency type/);
  rejectSource('manifest.json', raw => raw.replace('./icon-192.png', './missing.png'), /Missing dependency from manifest/);
  rejectSource('sw.js', raw => raw.replace("  './js/authority-budget.js',\n", ''), /Required URL missing from precache/);
  rejectSource('sw.js', raw => raw.replace("'./index.html'", "'./not-packed.html'"), /Missing dependency from sw.js/);
  rejectSource('sw.js', raw => raw.replace("'./index.html'", "'./'"), /Duplicate precache URL/);
  rejectSource('sw.js', raw => raw.replace('app.js?v=${APP_VERSION}', 'app.js?v=${OTHER}'), /Non-literal Service Worker precache/);
  rejectSource('sw.js', raw => raw.replace(/const APP_VERSION = \d+;/, 'const APP_VERSION = Date.now();'), /Expected one literal APP_VERSION/);
  rejectSource('sw.js', raw => raw.replace(/const APP_VERSION = (\d+);/, (all, value) => 'const APP_VERSION = ' + (Number(value) + 1) + ';'),
    /Required URL missing from precache/);
  rejectSource('css/styles.css', raw => raw + '\n.demo {background:url(./absent.png)}', /Missing dependency from css\/styles/);

  const budgetScript = '<script src="./js/authority-budget.js' + assetQuery + '"></script>';
  const storageScript = '<script src="./js/storage.js' + assetQuery + '"></script>';
  const changeBudget = change => raw => {
    assert.ok(raw.includes(budgetScript));
    return raw.replace(budgetScript, change(budgetScript));
  };
  const declare = attrs => changeBudget(tag => tag.replace('<script ', '<script ' + attrs + ' '));
  const html = path.join(source, 'index.html');
  const originalHtml = fs.readFileSync(html);
  try {
    edit(html, raw => declare("type=' TEXT/JAVASCRIPT ' data-release='candidate'")(raw)
      .replace(storageScript, storageScript.replace('<script ', '<script type=application/javascript '))
      .replace('<script src="./js/app.js' + assetQuery + '"',
        '<script type="" src="./js/app.js' + assetQuery + '"'));
    const positive = path.join(temp, 'explicit-classic-types');
    run(fixture, ['build', positive]);
    run(fixture, ['verify', positive]);
  } finally {
    fs.writeFileSync(html, originalHtml);
  }

  for (const type of ['text/plain', 'module', ' ', 'text/javascript; charset=utf-8']) {
    rejectSource('index.html', declare('type="' + type + '"'), /Unsupported classic script type.*authority-budget/);
  }
  for (const attr of ['async', 'defer', 'async defer', 'async="false"', 'nomodule', 'language="javascript"',
    'for="window" event="onload"', 'integrity="sha256-invalid"']) {
    rejectSource('index.html', declare(attr), /Unsupported classic script attribute.*authority-budget/);
  }
  for (const container of ['template', 'noscript', 'textarea', 'svg']) {
    rejectSource('index.html', changeBudget(tag => '<' + container + '>' + tag + '</' + container + '>'),
      /HTML classic script order or membership|Classic script must be declared directly inside the HTML body/);
  }
  rejectSource('index.html', changeBudget(tag => '<!-- ' + tag + ' -->'), /HTML classic script order or membership/);
  rejectSource('index.html', raw => raw.replace('</head>', '<meta http-equiv="Content-Security-Policy" content="script-src \'none\'"></head>'),
    /HTML Content Security Policy is unsupported/);
  rejectSource('index.html', changeBudget(() => ''), /HTML classic script order or membership/);
  rejectSource('index.html', changeBudget(tag => tag + tag), /Duplicate classic script.*authority-budget/);
  rejectSource('index.html', raw => raw.replace(budgetScript, storageScript).replace(
    storageScript + '\n  ' + storageScript, storageScript + '\n  ' + budgetScript), /HTML classic script order or membership/);

  // A self-consistent manifest cannot make an inert script executable.
  const inert = path.join(temp, 'inert-final-artifact');
  fs.cpSync(output, inert, { recursive: true });
  try {
    edit(html, declare('type="text/plain"'));
    const changed = fs.readFileSync(html);
    fs.writeFileSync(path.join(inert, 'index.html'), changed);
    editManifest(inert, body => {
      const entry = body.files.find(file => file.path === 'index.html');
      entry.size = changed.length;
      entry.sha256 = createHash('sha256').update(changed).digest('hex');
      return body;
    });
    run(fixture, ['verify', inert], /Unsupported classic script type: text\/plain.*authority-budget/);
  } finally {
    fs.writeFileSync(html, originalHtml);
  }
  console.log('Pages HTML classic script execution, ordering and inert final-artifact checks passed');
  console.log('Pages artifact build, final directory validation, source identity, dependency closure and negative cases passed');
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
