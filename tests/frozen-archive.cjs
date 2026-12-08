const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');

const stages = {
  '1B-1': 'c99690276701b7aca2dbe805e66495c3ef3ee652547a5f6347c5aee21724deeb',
  '1B-2': '0781cf5a087784d29e60fe629f69adce1999297503a0e8b0959bd8d58356b2aa'
};
const archiveDigest = 'c9d66bbb5292ddcddf90f56bfd95b1bc009d06fdac756f317999245b1e8edd11';
const baseCommit = '15e581c02c8456b6aca611d04c4223e2ea57e358';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const storagePath = 'js/storage.js';

function parseManifest(bytes) {
  const entries = new Map();
  for (const line of bytes.toString('utf8').replace(/\n$/, '').split('\n')) {
    const parsed = /^([a-f0-9]{64})  \.\/(.+)$/.exec(line);
    assert.ok(parsed, 'Invalid frozen manifest line');
    const [, digest, relative] = parsed;
    assert.ok(relative.split('/').every(part => /^[a-zA-Z0-9_.-]+$/.test(part) && part !== '.' && part !== '..'),
      'Unsafe frozen manifest path: ' + relative);
    assert.ok(!entries.has(relative), 'Duplicate frozen manifest path: ' + relative);
    entries.set(relative, digest);
  }
  return entries;
}

function readRegular(root, relative) {
  const parts = relative.split('/');
  let file = root;
  for (const part of parts.slice(0, -1)) {
    file = path.join(file, part);
    assert.ok(fs.lstatSync(file).isDirectory(), 'Frozen path component is not a real directory: ' + file);
  }
  file = path.join(file, parts.at(-1));
  assert.ok(fs.lstatSync(file).isFile(), 'Frozen entry is not a regular file: ' + file);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const info = fs.fstatSync(fd);
    assert.ok(info.isFile() && info.nlink === 1, 'Frozen entry must be an unaliased regular file: ' + file);
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

function listFiles(root, relative = '') {
  return fs.readdirSync(path.join(root, relative), {withFileTypes: true}).flatMap(entry => {
    const name = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isDirectory()) return listFiles(root, name);
    assert.ok(entry.isFile(), 'Reconstruction contains a non-regular file: ' + name);
    return [name];
  });
}

function reconstruct(stage, files) {
  const get = relative => {
    const bytes = files.get(stage + '/' + relative);
    assert.ok(bytes, 'Missing required frozen material: ' + stage + '/' + relative);
    return bytes;
  };
  const commit = get('base-commit.txt').toString().trim();
  assert.equal(commit, baseCommit, 'Unregistered frozen base commit');
  const expected = parseManifest(get('reconstructed.sha256'));
  assert.equal(expected.get(storagePath), stages[stage], 'Reconstruction manifest has the wrong stage source');
  const image = execFileSync('git', ['archive', '--format=tar', commit], {maxBuffer: 32 * 1024 * 1024});
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-pantry-frozen-'));
  try {
    execFileSync('tar', ['-xf', '-'], {cwd: temp, input: image});
    const env = {...process.env, GIT_CEILING_DIRECTORIES: path.dirname(temp)};
    for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX']) delete env[key];
    const patch = get('frozen.patch');
    execFileSync('git', ['apply', '--check'], {cwd: temp, env, input: patch});
    execFileSync('git', ['apply'], {cwd: temp, env, input: patch});
    const prefix = stage + '/untracked/';
    const untracked = [...files].filter(([relative]) => relative.startsWith(prefix));
    assert.ok(untracked.length, 'No frozen untracked files registered for ' + stage);
    for (const [relative, bytes] of untracked) {
      const targetName = relative.slice(prefix.length);
      assert.ok(expected.has(targetName), 'Untracked file missing from reconstruction manifest: ' + targetName);
      const target = path.join(temp, targetName);
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.writeFileSync(target, bytes, {flag: 'wx'});
    }
    assert.deepEqual(listFiles(temp).sort(), [...expected.keys()].sort(), 'Frozen reconstruction file list mismatch');
    let source;
    for (const [relative, digest] of expected) {
      const bytes = readRegular(temp, relative);
      assert.equal(sha256(bytes), digest, 'Reconstructed file SHA-256 mismatch: ' + relative);
      if (relative === storagePath) source = bytes;
    }
    assert.deepEqual(source, get('source/js/storage.js'), 'Reconstructed source differs from the frozen archive');
    return source.toString('utf8');
  } finally { fs.rmSync(temp, {recursive: true, force: true}); }
}

function strictSource(stage, candidate) {
  const absolute = path.resolve(candidate);
  const archivePath = path.resolve(path.dirname(absolute), '../../..');
  const relative = path.relative(archivePath, absolute);
  assert.equal(relative, stage + '/source/js/storage.js', 'Expected registered frozen archive layout');
  const root = fs.realpathSync(archivePath);
  // Platform aliases for the archive directory itself (such as macOS /var)
  // are supported. Entries below that directory must not be aliases.
  assert.equal(fs.realpathSync(candidate), path.join(root, relative), 'Frozen source entry must not use symbolic links');
  const manifest = readRegular(root, 'ARCHIVE.sha256');
  assert.equal(sha256(manifest), archiveDigest, 'Frozen archive manifest SHA-256 mismatch');
  const expected = parseManifest(manifest);
  assert.equal(expected.get(relative), stages[stage], 'Frozen source is absent from the registered archive manifest');
  const verified = new Map();
  // Reconstruct from these verified bytes, never by reopening an archive file.
  for (const [name, digest] of expected) {
    const bytes = readRegular(root, name);
    assert.equal(sha256(bytes), digest, 'Frozen archive file SHA-256 mismatch: ' + name);
    verified.set(name, bytes);
  }
  return reconstruct(stage, verified);
}

function frozenSource({stage, candidate, strict}) {
  if (!candidate && !strict) return null;
  assert.ok(candidate, 'Strict comparison requires TEST_FROZEN_STORAGE');
  assert.ok(Object.hasOwn(stages, stage), 'Unregistered frozen stage: ' + stage);
  const frozen = fs.statSync(candidate);
  const working = fs.statSync(storagePath);
  assert.ok(frozen.isFile(), 'Frozen source must be a file');
  assert.ok(frozen.dev !== working.dev || frozen.ino !== working.ino, 'Current storage.js cannot serve as the freeze');
  if (strict) return {stage, source: strictSource(stage, candidate)};
  const bytes = fs.readFileSync(candidate);
  assert.equal(sha256(bytes), stages[stage], 'Frozen source SHA-256 mismatch for ' + stage);
  return {stage, source: bytes.toString('utf8')};
}

module.exports = {frozenSource, parseManifest};
