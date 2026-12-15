/* 字体规范检查（TYPOGRAPHY.md §6）：已迁移干净的样式文件里不许出现 font-size 字面值和 400–800 以外的字重 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = ['css/controls.css', 'css/pantry.css', 'css/stock-form.css', 'css/daily.css'];
const allowedWeights = new Set(['400', '500', '600', '700', '800', 'inherit', 'normal', 'bold']);
const problems = [];

for (const file of files) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
  lines.forEach((line, index) => {
    const code = line.replace(/\/\*.*?\*\//g, '');
    for (const match of code.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
      const value = match[1].trim().replace(/\s*!important$/, '');
      if (/^(inherit|initial|unset)$/.test(value) || /^var\(--(fs|pill-fs)-?[a-z-]*\)$/.test(value) || /^0(?:px)?$/.test(value)) continue;
      problems.push(file + ':' + (index + 1) + '  font-size: ' + value + '（只能用 var(--fs-*)）');
    }
    for (const match of code.matchAll(/font-weight\s*:\s*([^;}]+)/g)) {
      const value = match[1].trim().replace(/\s*!important$/, '');
      if (/^var\(--fw-[a-z]+\)$/.test(value) || allowedWeights.has(value)) continue;
      problems.push(file + ':' + (index + 1) + '  font-weight: ' + value + '（只能用 var(--fw-*)，最大 800）');
    }
  });
}

if (problems.length) {
  console.error('Typography check failed (' + problems.length + '):\n' + problems.join('\n'));
  process.exit(1);
}
console.log('Typography check passed (' + files.length + ' files)');
