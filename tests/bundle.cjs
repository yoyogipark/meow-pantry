// js/bundle.js 是提交进 Git 的打包产物：确认它和 src/ 一致，并且 src/core 没有依赖外层代码。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

async function run() {
  const core = path.join(root, 'src/core');
  for (const name of fs.readdirSync(core, { recursive: true, encoding: 'utf8' }).filter(file => /\.tsx?$/.test(file))) {
    const file = path.join(core, name);
    for (const [, reference] of fs.readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)) {
      const target = path.relative(core, path.resolve(path.dirname(file), reference));
      assert.ok(reference.startsWith('.') && !target.startsWith('..'), `src/core/${name} 不能引用 core 以外的代码：${reference}`);
    }
  }

  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-bundle-'));
  try {
    const { build } = await import('vite');
    await build({ root, configFile: path.join(root, 'vite.config.mjs'), logLevel: 'error', build: { outDir: output } });
    assert.deepEqual(fs.readdirSync(output), ['bundle.js'], '打包只能产出 bundle.js，其他文件不会被离线缓存收录');
    assert.ok(fs.readFileSync(path.join(output, 'bundle.js')).equals(fs.readFileSync(path.join(root, 'js/bundle.js'))),
      'js/bundle.js 不是最新的，请运行 npm run build');
  } finally {
    fs.rmSync(output, { recursive: true, force: true });
  }
  console.log('Bundle matches src/ and core stays independent');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
