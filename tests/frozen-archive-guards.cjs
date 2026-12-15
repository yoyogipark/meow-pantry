const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { parseManifest } = require('./frozen-archive.cjs');

const digest = '0'.repeat(64);
assert.throws(() => parseManifest(Buffer.from(digest + '  ./a\n' + digest + '  ./a\n')), /Duplicate/);
for (const unsafe of ['../a', 'a/../b', 'a//b', '/etc/passwd', 'a\\..\\b']) {
  assert.throws(() => parseManifest(Buffer.from(digest + '  ./' + unsafe + '\n')), /Unsafe/);
}

const original = process.env.TEST_FREEZE_ARCHIVE;
if (!original && process.argv.includes('--if-configured')) {
  console.log('Frozen archive integration cases NOT EXECUTED (set TEST_FREEZE_ARCHIVE; manifest safety cases passed)');
  process.exit(0);
}
assert.ok(original, 'Set TEST_FREEZE_ARCHIVE to the complete registered frozen archive');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-pantry-archive-tests-'));
const current = path.resolve('js/storage.js');
const source = (archive, stage = '1B-2') => path.join(archive, stage, 'source/js/storage.js');
const cleanEnv = {...process.env};
for (const key of ['TEST_FREEZE_STAGE', 'TEST_FROZEN_STORAGE', 'TEST_1B1_STORAGE']) delete cleanEnv[key];

function cli(label, candidate, stage, expected, message) {
  const env = {...cleanEnv};
  if (candidate) env.TEST_FROZEN_STORAGE = candidate;
  if (stage) env.TEST_FREEZE_STAGE = stage;
  const result = childProcess.spawnSync(process.execPath, ['tests/authoritative-storage.cjs', '--strict-freeze'], {
    env, encoding: 'utf8', timeout: 30000
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, label + '\n' + result.stdout + result.stderr);
  assert.match(result.stdout + result.stderr, message, label);
  console.log(label + ' exit ' + result.status);
}

function copyArchive(name) {
  const destination = path.join(root, name);
  fs.cpSync(original, destination, {recursive: true});
  return destination;
}

function tamper(name, relative, change, message) {
  const archive = copyArchive(name);
  change(path.join(archive, relative));
  cli(name, source(archive), '1B-2', 1, message);
}

try {
  cli('Real frozen 1B-1', source(original, '1B-1'), '1B-1', 0, /Verified frozen 1B-1 persistence parity pass/);
  cli('Real frozen 1B-2', source(original), '1B-2', 0, /Verified frozen 1B-2 persistence parity pass/);
  const lastArchive = process.env.TEST_READER_FREEZE_ARCHIVE;
  if (lastArchive) {
    assert.deepEqual(fs.readFileSync(source(original)),
      fs.readFileSync(path.join(lastArchive, 'source/js/storage.js')));
  }
  const moved = copyArchive('moved');
  assert.deepEqual(fs.readFileSync(source(original)), fs.readFileSync(source(moved)));
  cli('Complete relocated 1B-2, identical frozen bytes', source(moved), '1B-2', 0, /Verified frozen 1B-2/);

  cli('Missing path argument', undefined, undefined, 1, /requires TEST_FROZEN_STORAGE/);
  cli('Nonexistent source', path.join(root, 'absent.js'), '1B-2', 1, /ENOENT/);
  cli('Wrong stage', source(original, '1B-1'), '1B-2', 1, /archive layout/);
  cli('Unknown stage', source(original), '1B-4', 1, /Unregistered frozen stage/);
  cli('Current working file', current, '1B-2', 1, /Current storage\.js/);
  const symlink = path.join(root, 'symlink.js');
  fs.symlinkSync(current, symlink);
  cli('Current source symbolic link', symlink, '1B-2', 1, /Current storage\.js/);
  const hardlink = path.join(root, 'hardlink.js');
  fs.linkSync(current, hardlink);
  try { cli('Current source hard link', hardlink, '1B-2', 1, /Current storage\.js/); }
  finally { fs.unlinkSync(hardlink); }

  const fake = path.join(root, 'fake');
  fs.mkdirSync(path.dirname(source(fake)), {recursive: true});
  fs.copyFileSync(current, source(fake));
  cli('Only copied source', source(fake), '1B-2', 1, /ENOENT.*ARCHIVE\.sha256/);
  fs.copyFileSync(source(original), source(fake));
  fs.copyFileSync(path.join(original, 'ARCHIVE.sha256'), path.join(fake, 'ARCHIVE.sha256'));
  cli('Identical frozen source plus authentic manifest', source(fake), '1B-2', 1, /ENOENT.*fake\/1B-1/);

  const removed = file => fs.unlinkSync(file);
  const appended = file => fs.appendFileSync(file, '\nmodified\n');
  tamper('Missing patch', '1B-2/frozen.patch', removed, /ENOENT.*frozen\.patch/);
  tamper('Missing untracked file', '1B-2/untracked/tests/authoritative-storage.cjs', removed, /ENOENT.*authoritative-storage\.cjs/);
  tamper('Missing listed test log', '1B-1/records/full-1.log', removed, /ENOENT.*full-1\.log/);
  tamper('Wrong source SHA-256', '1B-2/source/js/storage.js', appended, /SHA-256 mismatch.*source\/js\/storage\.js/);
  tamper('Wrong manifest SHA-256', 'ARCHIVE.sha256', appended, /manifest SHA-256 mismatch/);
  tamper('Wrong patch SHA-256', '1B-2/frozen.patch', appended, /SHA-256 mismatch.*frozen\.patch/);
  tamper('Wrong untracked file SHA-256', '1B-2/untracked/tests/authoritative-storage.cjs', appended, /SHA-256 mismatch.*authoritative-storage\.cjs/);
  tamper('Wrong commit', '1B-2/base-commit.txt', file => fs.writeFileSync(file, '0'.repeat(40) + '\n'),
    /SHA-256 mismatch.*base-commit\.txt/);
  const artifactAlias = path.join(original, '1B-2/frozen.patch');
  tamper('Listed artifact replaced by symlink', '1B-2/frozen.patch', file => {
    fs.unlinkSync(file);
    fs.symlinkSync(artifactAlias, file);
  }, /not a regular file/);

  // Mutate only a test copy, after all manifest entries have been checked.
  // The helper loaded below must use its verified buffer snapshot for reconstruction.
  const changing = copyArchive('replaced-after-verification');
  const exec = childProcess.execFileSync;
  const helper = require.resolve('./frozen-archive.cjs');
  delete require.cache[helper];
  let mutated = false;
  childProcess.execFileSync = function (program, args, options) {
    if (program === 'git' && args[0] === 'archive') {
      mutated = true;
      fs.writeFileSync(source(changing), 'bad source');
      fs.writeFileSync(path.join(changing, '1B-2/frozen.patch'), 'bad patch');
      fs.writeFileSync(path.join(changing, '1B-2/untracked/tests/authoritative-storage.cjs'), 'bad untracked file');
    }
    return exec.call(this, program, args, options);
  };
  let snapshotReader;
  try { snapshotReader = require('./frozen-archive.cjs').frozenSource; }
  finally { childProcess.execFileSync = exec; }
  const frozen = snapshotReader({stage: '1B-2', candidate: source(changing), strict: true});
  assert.ok(mutated);
  assert.equal(frozen.source, fs.readFileSync(source(original), 'utf8'));
  console.log('Post-verification replacement cannot change the executed baseline');
} finally { fs.rmSync(root, {recursive: true, force: true}); }
