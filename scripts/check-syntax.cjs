// Syntax-checks every JavaScript source so new files do not need to be registered in package.json.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const files = ['sw.js'].concat(['js', 'scripts', 'tests', 'tests/stock', 'tests/browser'].flatMap(directory =>
  fs.readdirSync(path.join(root, directory))
    .filter(name => /\.(c|m)?js$/.test(name))
    .sort()
    .map(name => directory + '/' + name)));

const failures = files.filter(file => {
  const result = spawnSync(process.execPath, ['--check', file], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) process.stderr.write(result.stderr || result.error?.message || file + ' failed\n');
  return result.status !== 0;
});

if (failures.length) {
  console.error('Syntax check failed: ' + failures.join(', '));
  process.exit(1);
}
console.log('Syntax check passed (' + files.length + ' files)');
