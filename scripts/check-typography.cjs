/* 字体与颜色规范检查（TYPOGRAPHY.md §6、DESIGN-SYSTEM.md §2）：已迁移干净的样式文件里不许出现 font-size 字面值和 400–800 以外的字重 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = ['css/controls.css', 'css/pantry.css', 'css/stock-form.css', 'css/daily.css', 'css/styles.css', 'css/profile.css'];
const allowedWeights = new Set(['400', '500', '600', '700', '800', 'inherit', 'normal', 'bold']);
// 历史别名：随「设置」页切换字号，值不统一，暂不改写（DESIGN-SYSTEM.md §9.6）
const legacyFontVars = /^var\(--(font-(page-title|section-title|number|date-number)|stock-(field|unit)-font-size|brand-title-size|hang-tag-(title|sub)-size)\)$/;
const legacyWeightVars = /^var\(--(weight-heading|brand-title-weight)\)$/;
const problems = [];

for (const file of files) {
  const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
  lines.forEach((line, index) => {
    // 行内标记 `/* fs:keep */`：SVG 用户单位文字、护照印章等装饰字号，按设计稿保留
    const keepFont = line.includes('fs:keep');
    const code = line.replace(/\/\*.*?\*\//g, '');
    for (const match of keepFont ? [] : code.matchAll(/font-size\s*:\s*([^;}]+)/g)) {
      const value = match[1].trim().replace(/\s*!important$/, '');
      if (/^(inherit|initial|unset)$/.test(value) || /^var\(--(fs|pill-fs)-?[a-z-]*\)$/.test(value) || /^0(?:px)?$/.test(value) || legacyFontVars.test(value)) continue;
      problems.push(file + ':' + (index + 1) + '  font-size: ' + value + '（只能用 var(--fs-*)）');
    }
    // 颜色：组件样式里不写 #hex，只用 tokens.css 的变量；自定义属性（--xxx: #hex）是主题变量定义，放行
    for (const match of code.matchAll(/(?:^|[;{\s])([a-z-]+)\s*:\s*([^;{}]*#[0-9a-fA-F]{3,8}\b[^;{}]*)/g)) {
      if (match[1].startsWith('--')) continue;
      problems.push(file + ':' + (index + 1) + '  ' + match[1] + ': ' + match[2].trim() + '（颜色只能用 tokens.css 的变量）');
    }
    for (const match of code.matchAll(/font-weight\s*:\s*([^;}]+)/g)) {
      const value = match[1].trim().replace(/\s*!important$/, '');
      if (/^var\(--fw-[a-z]+\)$/.test(value) || legacyWeightVars.test(value) || allowedWeights.has(value)) continue;
      problems.push(file + ':' + (index + 1) + '  font-weight: ' + value + '（只能用 var(--fw-*)，最大 800）');
    }
  });
}

if (problems.length) {
  console.error('Typography check failed (' + problems.length + '):\n' + problems.join('\n'));
  process.exit(1);
}
console.log('Typography check passed (' + files.length + ' files)');
