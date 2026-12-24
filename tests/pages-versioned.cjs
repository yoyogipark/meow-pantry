const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const name = 'release-manifest.json';
const assetVersion = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/[?&]v=(\d+)/)?.[1];
assert.ok(assetVersion, 'Expected versioned release asset references in index.html');
const assetQuery = '?v=' + assetVersion;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-versioned-'));
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const historical = '15e581c02c8456b6aca611d04c4223e2ea57e358';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function invoke(source, args, options = {}) {
  const result = spawnSync(process.execPath, [path.join(source, 'scripts/pages-artifact.cjs'), ...args], {
    encoding: 'utf8', ...options
  });
  assert.ifError(result.error);
  return result;
}

function run(source, args, error) {
  const result = invoke(source, args);
  assert.equal(result.status, error ? 1 : 0, result.stderr);
  if (error) assert.match(result.stderr, error);
  return result.stdout.trim().split(' ').at(-1);
}

function readRelease(output, id) {
  return path.join(output, 'releases', id);
}

function list(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap(entry => entry.isDirectory()
      ? list(path.join(directory, entry.name))
      : [path.join(directory, entry.name)]);
}

function bytes(directory) {
  return list(directory).map(file => [path.relative(directory, file), hash(fs.readFileSync(file))]);
}

function verifyManifest(directory, id, source) {
  const { releaseId, packageDigest, ...identity } = JSON.parse(fs.readFileSync(path.join(directory, name)));
  assert.equal(releaseId, id);
  assert.equal(packageDigest, hash(JSON.stringify(identity)));
  assert.ok(id.endsWith(packageDigest));
  assert.deepEqual(identity.source, source);
  assert.equal(identity.formatVersion, 2);
  for (const row of identity.files) {
    const raw = fs.readFileSync(path.join(directory, row.path));
    assert.equal(raw.length, row.size);
    assert.equal(hash(raw), row.sha256);
  }
  return identity;
}

function fixtureSource(directory) {
  const whitelist = JSON.parse(fs.readFileSync(path.join(root, 'scripts/pages-assets.json')));
  for (const file of [...whitelist.entryFiles, ...whitelist.classicScripts, ...whitelist.modules,
    'scripts/pages-artifact.cjs', 'scripts/pages-assets.json', 'package-lock.json']) {
    fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(directory, file));
  }
  const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(directory, '.git'), 'gitdir: ' + gitDir + '\n');
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(directory, 'node_modules'), 'dir');
}

function change(file, content, action) {
  const before = fs.readFileSync(file);
  try {
    fs.writeFileSync(file, content(before.toString()));
    return action();
  } finally {
    fs.writeFileSync(file, before);
  }
}

try {
  const output = path.join(temporary, 'candidate');
  const second = path.join(temporary, 'duplicate');
  const a = run(root, ['build-versioned', output]);
  assert.match(a, /^workspace-[0-9a-f]{64}$/);
  assert.equal(run(root, ['build-versioned', output]), a);
  assert.equal(run(root, ['build-versioned', second]), a);
  const original = readRelease(output, a);
  const baseline = bytes(original);
  assert.deepEqual(bytes(readRelease(second, a)), baseline);
  const identity = verifyManifest(original, a, { kind: 'workspace', baseCommit: head });
  assert.equal(identity.files.length, 34);
  assert.equal(identity.precache.length, 35);
  assert.equal(identity.roles.classicScripts.length, 14);
  assert.ok(identity.dependencies.some(edge => edge.from === 'js/storage.js' && edge.to === 'js/protocol2-authority.mjs'));
  assert.ok(identity.dependencies.some(edge => edge.from === 'js/storage.js' && edge.to === 'js/protocol2-writer.mjs'));
  assert.ok(identity.dependencies.some(edge => edge.from === 'js/storage.js' && edge.to === 'js/sha256.mjs'));
  assert.ok(identity.dependencies.some(edge => edge.from === 'js/sha256.mjs' && edge.to === 'js/sha256-vendor.mjs'));
  assert.ok(identity.dependencies.some(edge => edge.from === 'js/protocol2-reader.mjs' && edge.to === 'js/authority-budget.js'));
  assert.ok(!fs.existsSync(path.join(output, 'index.html')));
  assert.ok(!fs.existsSync(path.join(output, 'sw.js')));

  const fixture = path.join(temporary, 'source');
  fixtureSource(fixture);
  const source = file => path.join(fixture, file);
  assert.equal(run(fixture, ['verify-versioned', output]), a);
  const build = () => run(fixture, ['build-versioned', output]);
  const b = change(source('js/covers.js'), raw => raw + '\n// B\n', () => {
    const id = build();
    assert.notEqual(id, a);
    assert.equal(run(fixture, ['verify-versioned', output]), id);
    return id;
  });
  assert.notEqual(hash(fs.readFileSync(path.join(original, 'js/covers.js'))),
    hash(fs.readFileSync(path.join(readRelease(output, b), 'js/covers.js'))));
  verifyManifest(readRelease(output, b), b, { kind: 'workspace', baseCommit: head });
  assert.equal(run(root, ['verify-versioned', output]), a);

  const configId = change(source('scripts/pages-assets.json'), raw => raw + '\n', build);
  const ruleId = change(source('scripts/pages-artifact.cjs'), raw => raw + '\n// changed rule input\n', build);
  const lockId = change(source('package-lock.json'), raw => raw + '\n', build);
  assert.equal(new Set([a, b, configId, ruleId, lockId]).size, 5);

  for (const [filename, edit, reason] of [
    ['index.html', raw => raw.replace('src="./js/authority-budget.js', 'type="text/plain" src="./js/authority-budget.js'), /Unsupported classic script type/],
    ['index.html', raw => raw.replace('./js/authority-budget.js', '../../js/authority-budget.js'), /escapes the release directory/],
    ['js/storage.js', raw => raw.replace("import('./protocol2-authority.mjs')", "import /* boundary */ ('../../" + b + "/js/protocol2-authority.mjs')"), /escapes the release directory/],
    ['js/storage.js', raw => raw + "\nimport /* boundary */ ('./' + 'protocol2-reader.mjs');", /Undeclared computed import/],
    ['js/protocol2-reader.mjs', raw => raw + "\nexport * from '../../" + b + "/js/protocol2-authority.mjs';", /escapes the release directory/],
    ['js/protocol2-reader.mjs', raw => raw + "\nimport './missing.mjs';", /Missing dependency/]
  ]) {
    change(source(filename), edit, () => run(fixture, ['build-versioned', output], reason));
  }
  assert.equal(fs.readdirSync(path.join(output, 'releases')).length, 5);

  const references = path.join(temporary, 'reference-contract');
  const image = '<img src="./icon-192.png"';
  const addImage = raw => {
    assert.ok(raw.includes('</body>'));
    return raw.replace('</body>', image + '></body>');
  };
  const across = '../' + b + '/icon-192.png';
  const cssAcross = '../../' + b + '/icon-512.png';
  const htmlSrcset = raw => addImage(raw).replace(image, image + ' srcset="' + across + '?probe=html 1x"');
  const cssEscape = raw => raw + '\nbody { background-image: u\\72l("' + cssAcross + '?probe=css"); }\n';
  const appendHtml = markup => raw => {
    assert.ok(raw.includes('</body>'));
    return raw.replace('</body>', markup + '</body>');
  };
  const shadowRoot = (attributes, contents) => appendHtml('<div><template ' + attributes + '>' + contents + '</template></div>');
  const shadowSrcset = shadowRoot('shadowrootmode="open"', '<img src="./icon-192.png" srcset="' + across + '?probe=shadow 1x">');
  const shadowModeError = /Unsupported declarative Shadow DOM attribute: shadowrootmode on template/;
  const templateError = /Unsupported HTML resource element: template/;
  const optionSrcset = '<option><img src="./icon-192.png" srcset="' + across + '?probe=select 1x">Probe</option>';
  const richSelect = appendHtml('<select style="appearance:base-select"><button><selectedcontent></selectedcontent></button>' +
    optionSrcset + '</select>');
  const richSelectError = /Unsupported HTML element inside select: button/;
  for (const [filename, edit, reason] of [
    ['index.html', shadowSrcset, shadowModeError],
    ['index.html', shadowRoot('SHADOWROOTMODE="closed"', '<img src="' + across + '">'), shadowModeError],
    ['index.html', shadowRoot('shadowrootmode=open', '<style>div{background:url(' + across + ')}</style>'), shadowModeError],
    ['index.html', shadowRoot('shadowrootmode', '<img src="./icon-192.png">'), shadowModeError],
    ['index.html', shadowRoot('shadowroot="open"', '<img src="./icon-192.png">'), /Unsupported declarative Shadow DOM attribute: shadowroot on template/],
    ['index.html', shadowRoot('shadowrootdelegatesfocus', ''), /Unsupported declarative Shadow DOM attribute: shadowrootdelegatesfocus on template/],
    ['index.html', appendHtml('<template><img src="./icon-192.png"></template>'), templateError],
    ['index.html', appendHtml('<template><template shadowrootmode="open"><img src="' + across + '"></template></template>'), templateError],
    ['index.html', appendHtml('<noscript><img src="' + across + '"></noscript>'), /Unsupported HTML resource element: noscript/],
    ['index.html', appendHtml('<math><mi>n</mi></math>'), /Unsupported HTML element namespace: math/],
    ['index.html', richSelect, richSelectError],
    ['index.html', appendHtml('<select>' + optionSrcset + '</select>'), /Unsupported HTML element inside select: img/],
    ['index.html', appendHtml('<select><option style="background:url(' + across + ')">Probe</option></select>'),
      /Unsupported HTML option attribute: style/],
    ['index.html', htmlSrcset, /Unsupported HTML resource attribute: srcset on img/],
    ['index.html', raw => addImage(raw).replace(image, image.replace('./icon-192.png', across)), /Resource escapes the release directory from index.html/],
    ['index.html', raw => raw.replace('</head>', '<link rel="preload" href="./icon-192.png" imagesrcset="' + across + '"></head>'),
      /Unsupported HTML link relation: preload/],
    ['index.html', raw => raw.replace('</head>', '<base href="../"></head>'), /HTML base override/],
    ['index.html', raw => raw.replace('</body>', '<picture><source srcset="' + across + '"></picture></body>'),
      /Unsupported HTML resource element: picture/],
    ['index.html', raw => raw.replace('</head>', '<style>body{background:url(' + across + ')}</style></head>'),
      /Resource escapes the release directory from index.html/],
    ['index.html', raw => addImage(raw).replace(image, image + ' style="background:url(' + across + ')"'),
      /Resource escapes the release directory from index.html/],
    ['index.html', raw => raw.replace('href="#header-cat-face"', 'href="' + across + '"'),
      /Unsupported HTML resource attribute: href on use/],
    ['css/styles.css', cssEscape, /Unsupported CSS escape or string syntax in css\/styles.css/],
    ['css/styles.css', raw => raw + '\nbody{background:url("' + cssAcross + '")}', /Resource escapes the release directory from css\/styles.css/],
    ['css/styles.css', raw => '@import/**/"../../' + b + '/css/tokens.css";\n' + raw,
      /Resource escapes the release directory from css\/styles.css/],
    ['css/styles.css', raw => '@import url("../../' + b + '/css/tokens.css");\n' + raw,
      /Resource escapes the release directory from css\/styles.css/],
    ['css/styles.css', raw => raw + '\nbody{background:image-set("' + cssAcross + '" 1x)}', /Unsupported CSS resource function image-set/],
    ['css/styles.css', raw => raw + '\nbody{background:url("data:text/html,invalid")}', /Unsupported inline image data/]
  ]) {
    change(source(filename), edit, () => run(fixture, ['build-versioned', references], reason));
  }
  assert.ok(!fs.existsSync(references));

  const inertMarkup = '<template shadowrootmode="open"><img src="' + across + '"></template>';
  const htmlPositive = raw => appendHtml('<!-- ' + inertMarkup + ' --><textarea>' + inertMarkup + '</textarea>' +
    '<p>&lt;template shadowrootmode="closed"&gt;</p><svg><use href="#header-cat-face"></use></svg>' +
    '<select><!-- <img src="ignored"> --><optgroup label="Options"><option>&lt;img src="text"&gt;</option></optgroup></select>')(
    addImage(raw).replace('</head>', '<style>body{background:url(./icon-512.png)}</style></head>')
      .replace(image, image.replace('./icon-192.png', './icon-192.png?closure=1') + ' style="background:URL(./icon-192.png)"'));
  const cssPositive = raw => '@import/**/"./tokens.css' + assetQuery + '";\n' + raw +
    '\n/* u\\72l("../../ignored.png") is a comment. */\n' +
    'body{background:URL(../icon-512.png);list-style:url("data:image/svg+xml,%3Csvg/%3E")}\n';
  change(source('index.html'), htmlPositive, () => change(source('css/styles.css'), cssPositive, () =>
    change(source('sw.js'), raw => raw.replace("'./icon-192.png',", "'./icon-192.png', './icon-192.png?closure=1',"), () => {
      const id = run(fixture, ['build-versioned', references]);
      assert.equal(run(fixture, ['verify-versioned', references]), id);
      const pkg = readRelease(references, id);
      const manifest = verifyManifest(pkg, id, { kind: 'workspace', baseCommit: head });
      for (const [from, reference, to] of [
        ['index.html', './icon-192.png?closure=1', 'icon-192.png'],
        ['index.html', './icon-512.png', 'icon-512.png'],
        ['css/styles.css', '../icon-512.png', 'icon-512.png'],
        ['css/styles.css', './tokens.css' + assetQuery, 'css/tokens.css']
      ]) assert.ok(manifest.dependencies.some(edge => edge.from === from && edge.reference === reference && edge.to === to));
      assert.ok(!manifest.dependencies.some(edge => edge.reference.startsWith('data:')));
      change(path.join(pkg, name), raw => {
        const record = JSON.parse(raw);
        record.dependencies = record.dependencies.slice(1);
        return JSON.stringify(record);
      }, () => run(fixture, ['verify-versioned', references], /Artifact manifest entries differ/));
    })));

  // These malformed inputs have fresh resource checksums and a
  // self-consistent manifest digest. Closure must still reject the source.
  for (const [filename, edit, reason] of [
    ['index.html', shadowSrcset, shadowModeError],
    ['index.html', richSelect, richSelectError],
    ['index.html', htmlSrcset, /Unsupported HTML resource attribute: srcset on img/],
    ['css/styles.css', cssEscape, /Unsupported CSS escape or string syntax/]
  ]) {
    change(source(filename), edit, () => {
      const record = structuredClone(identity);
      const row = record.files.find(file => file.path === filename);
      const bytes = fs.readFileSync(source(filename));
      row.size = bytes.length;
      row.sha256 = hash(bytes);
      const packageDigest = hash(JSON.stringify(record));
      const releaseId = 'workspace-' + packageDigest;
      const forged = readRelease(references, releaseId);
      fs.cpSync(original, forged, { recursive: true });
      fs.writeFileSync(path.join(forged, filename), bytes);
      fs.writeFileSync(path.join(forged, name), JSON.stringify({ ...record, releaseId, packageDigest }, null, 2) + '\n');
      verifyManifest(forged, releaseId, { kind: 'workspace', baseCommit: head });
      run(fixture, ['verify-versioned', references], reason);
    });
  }

  function reject(file, mutate, reason) {
    change(path.join(original, file), mutate, () => {
      run(root, ['verify-versioned', output], reason);
      run(root, ['build-versioned', output], /Immutable release differs/);
    });
  }
  reject(name, raw => JSON.stringify({ ...JSON.parse(raw), files: [] }), /manifest entries differ/);
  reject(name, raw => JSON.stringify({ ...JSON.parse(raw), releaseId: b }), /manifest entries differ/);
  reject(name, raw => JSON.stringify({ ...JSON.parse(raw), source: { kind: 'git-commit', commit: head } }), /source identity mismatch/);
  reject(name, raw => raw + '\n', /Non-canonical versioned manifest/);
  reject('js/constants.js', raw => raw.replace('VERSION: 6', 'VERSION: 7'), /Digest mismatch/);

  const needed = 'js/protocol2-authority.mjs';
  fs.unlinkSync(path.join(original, needed));
  run(root, ['verify-versioned', output], /Missing file: js\/protocol2-authority.mjs/);
  run(root, ['build-versioned', output], /Immutable release differs: Missing file/);
  fs.symlinkSync(path.join(readRelease(output, b), needed), path.join(original, needed));
  run(root, ['verify-versioned', output], /Symbolic link/);
  fs.unlinkSync(path.join(original, needed));
  fs.copyFileSync(path.join(root, needed), path.join(original, needed));
  fs.writeFileSync(path.join(original, 'extra.txt'), 'extra');
  run(root, ['verify-versioned', output], /Unexpected release file/);
  fs.unlinkSync(path.join(original, 'extra.txt'));
  assert.deepEqual(bytes(original), baseline);

  const interrupted = path.join(temporary, 'interrupted');
  const hook = path.join(temporary, 'interrupt.cjs');
  fs.writeFileSync(hook, "require('node:fs').renameSync = () => process.kill(process.pid, 'SIGKILL');\n");
  const killed = invoke(root, ['build-versioned', interrupted], {
    env: { ...process.env, NODE_OPTIONS: '--require ' + hook }
  });
  assert.equal(killed.signal, 'SIGKILL', killed.stderr);
  assert.ok(fs.readdirSync(interrupted).some(entry => entry.startsWith('.staging-')));
  assert.deepEqual(fs.readdirSync(path.join(interrupted, 'releases')), []);
  run(root, ['verify-versioned', interrupted], /ENOENT/);
  run(root, ['build-versioned', interrupted], /Release promotion is locked/);
  fs.rmdirSync(path.join(interrupted, '.lock-' + a));
  assert.equal(run(root, ['build-versioned', interrupted]), a);
  assert.deepEqual(bytes(readRelease(interrupted, a)), baseline);

  run(root, ['build-versioned', output, '--commit', historical], /requires a clean checkout|does not match checkout HEAD/);
  const old = path.join(temporary, 'v420');
  execFileSync('git', ['clone', '--quiet', '--shared', '--local', root, old]);
  execFileSync('git', ['checkout', '-q', '--detach', historical], { cwd: old });
  const legacyWorkflow = fs.readFileSync(path.join(old, '.github/workflows/test.yml'), 'utf8');
  const legacyAssets = legacyWorkflow.match(/assets=\(\s*([\s\S]*?)\s*\)/)[1].split(/\s+/);
  const legacyHtml = fs.readFileSync(path.join(old, 'index.html'), 'utf8');
  const classicScripts = [...legacyHtml.matchAll(/<script src="\.\/([^"?]+)/g)].map(match => match[1]);
  fs.copyFileSync(path.join(root, 'scripts/pages-artifact.cjs'), path.join(old, 'scripts/pages-artifact.cjs'));
  fs.writeFileSync(path.join(old, 'scripts/pages-assets.json'), JSON.stringify({
    entryFiles: legacyAssets.filter(file => !classicScripts.includes(file)), classicScripts, modules: []
  }));
  fs.symlinkSync(path.join(root, 'node_modules'), path.join(old, 'node_modules'), 'dir');
  fs.appendFileSync(path.join(old, '.git/info/exclude'), '\n/scripts/pages-artifact.cjs\n/scripts/pages-assets.json\n/node_modules\n');
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: old }).length, 0);
  const oldId = run(old, ['build-versioned', output, '--commit', historical]);
  assert.match(oldId, new RegExp('^git-' + historical + '-[0-9a-f]{64}$'));
  assert.equal(run(old, ['verify-versioned', output, '--commit', historical]), oldId);
  const oldPath = readRelease(output, oldId);
  const oldIdentity = verifyManifest(oldPath, oldId, { kind: 'git-commit', commit: historical });
  assert.equal(oldIdentity.files.length, 20);
  for (const file of oldIdentity.files) {
    assert.deepEqual(fs.readFileSync(path.join(oldPath, file.path)),
      execFileSync('git', ['show', historical + ':' + file.path], { cwd: old }));
  }
  const oldWorkspace = run(old, ['build-versioned', output]);
  assert.notEqual(oldWorkspace, oldId);
  run(old, ['verify-versioned', output, '--commit', '0'.repeat(40)], /does not match checkout HEAD/);
  console.log('Versioned identity, immutable promotion, release isolation and real v420 Git sources passed');
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
