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
const baselinePath = path.join(__dirname, 'color-baseline.json');
const colorFunctions = {};
const colorFunctionLines = [];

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
    // 颜色函数：rgba()/rgb()/hsl() 同样不许写在组件声明里（阴影、遮罩也一样），要用 tokens.css 的变量；
    // 历史存量按文件记在 scripts/color-baseline.json，只许减少不许增加
    if (!/^\s*--[\w-]+\s*:/.test(code) && /\b(?:rgba?|hsla?)\(/i.test(code)) {
      colorFunctions[file] = (colorFunctions[file] || 0) + 1;
      colorFunctionLines.push(file + ':' + (index + 1));
    }
    // 间距：数值在刻度上的 gap / margin / padding 必须写 var(--space-*)（DESIGN-SYSTEM.md §15.2）；负值和刻度外的旧值不在此列
    for (const match of code.matchAll(/(?<![\w-])((?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)*)\s*:\s*([^;{}]*)/g)) {
      const raw = match[2].match(/(?<![\w.#-])(?:2|4|6|8|10|12|14|16|20|24)px\b/);
      if (raw) problems.push(file + ':' + (index + 1) + '  ' + match[1] + ': ' + match[2].trim() + '（' + raw[0] + ' 要写 var(--space-' + parseInt(raw[0], 10) + ')）');
    }
    // 圆角：只用 var(--radius-*) 或 calc(外框变量 - 内边距)（DESIGN-SYSTEM.md §15.5）；手绘笔触形状用行内标记 `/* radius:keep */`
    for (const match of line.includes('radius:keep') ? [] : code.matchAll(/(border(?:-[a-z]+)*-radius)\s*:\s*([^;{}]*)/g)) {
      if (/(?<![\w.#-])[\d.]+px\b/.test(match[2].replace(/calc\(var\(--[\w-]+\)\s*[-+]\s*[\d.]+px\)/g, ''))) {
        problems.push(file + ':' + (index + 1) + '  ' + match[1] + ': ' + match[2].trim() + '（圆角只能用 var(--radius-*)）');
      }
    }
    for (const match of code.matchAll(/font-weight\s*:\s*([^;}]+)/g)) {
      const value = match[1].trim().replace(/\s*!important$/, '');
      if (/^var\(--fw-[a-z]+\)$/.test(value) || legacyWeightVars.test(value) || allowedWeights.has(value)) continue;
      problems.push(file + ':' + (index + 1) + '  font-weight: ' + value + '（只能用 var(--fw-*)，最大 800）');
    }
  });
}

const baseline = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : {};
if (process.argv.includes('--update-baseline')) {
  fs.writeFileSync(baselinePath, JSON.stringify(colorFunctions, null, 2) + '\n');
  console.log('Color baseline written: ' + JSON.stringify(colorFunctions));
  process.exit(0);
}
for (const file of files) {
  const now = colorFunctions[file] || 0;
  const allowed = baseline[file] || 0;
  if (now > allowed) {
    problems.push(file + '  新增了 ' + (now - allowed) + ' 处 rgba()/rgb()/hsl() 死色值（阴影、遮罩也要用 tokens.css 的变量；现 ' + now + '，基线 ' + allowed + '）');
  } else if (now < allowed) {
    problems.push(file + '  死色值已减少到 ' + now + '，请运行 npm run check:typography -- --update-baseline 收紧基线（原 ' + allowed + '）');
  }
}

// 没人用的变量：CSS 里定义了，但 CSS 的 var() 和 JS / HTML 都没有引用（只被没人用的变量引用也算）。成套配色里暂时用不到的写进 keepVars
const keepVars = new Set(['--cat-med-bg', '--cat-supplies-bg']);
{
  const listFiles = (dir, pattern) => fs.readdirSync(path.join(root, dir), {recursive: true, encoding: 'utf8'})
    .filter(name => pattern.test(name)).map(name => fs.readFileSync(path.join(root, dir, name), 'utf8'));
  const allCss = listFiles('css', /\.css$/).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const outside = new Set((listFiles('js', /\.m?js$/).join('\n') + fs.readFileSync(path.join(root, 'index.html'), 'utf8')).match(/--[\w-]+/g) || []);
  const defined = new Set([...allCss.matchAll(/(?<![\w-])(--[\w-]+)\s*:/g)].map(match => match[1]));
  let unused = new Set();
  for (let size = -1; size !== unused.size;) {
    size = unused.size;
    const live = allCss.replace(/(?<![\w-])(--[\w-]+)\s*:[^;{}]*/g, (text, name) => unused.has(name) ? '' : text);
    const used = new Set([...live.matchAll(/var\(\s*(--[\w-]+)/g)].map(match => match[1]));
    unused = new Set([...defined].filter(name => !used.has(name) && !outside.has(name) && !keepVars.has(name)));
  }
  for (const name of unused) problems.push('css  ' + name + '（变量没人用，请删除；成套配色要保留的写进 keepVars）');
}

if (problems.length) {
  console.error('Typography check failed (' + problems.length + '):\n' + problems.join('\n'));
  process.exit(1);
}
console.log('Typography check passed (' + files.length + ' files)');
