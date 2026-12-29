/* 字体与颜色规范检查（TYPOGRAPHY.md §6、DESIGN-SYSTEM.md §2）：已迁移干净的样式文件里不许出现 font-size 字面值和 400–800 以外的字重 */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const files = ['css/controls.css', 'css/pantry.css', 'css/stock-form.css', 'css/daily.css', 'css/styles.css', 'css/profile.css', 'css/feed.css', 'css/settings.css'];
const allowedWeights = new Set(['400', '500', '600', '700', '800', 'inherit', 'normal', 'bold']);
// 历史别名：随「设置」页切换字号，值不统一，暂不改写（DESIGN-SYSTEM.md §9.6）
const legacyFontVars = /^var\(--(font-number|brand-title-size|hang-tag-(title|sub)-size)\)$/;
const legacyWeightVars = /^var\(--(weight-heading|brand-title-weight)\)$/;
const problems = [];
const baselinePath = path.join(__dirname, 'style-baseline.json');
// 只许减少的旧写法，按文件计数
const legacy = {
  colorFunctions: {label: 'rgba()/rgb()/hsl() 死色值（阴影、遮罩也要用 tokens.css 的变量）', counts: {}},
  palette: {label: 'var(--palette-*)（按色值起的名，改用语义变量，DESIGN-SYSTEM.md §2）', counts: {}},
  midFontSizes: {label: '中间字号（--fs-label、--fs-stat 等只在现有地方保留，TYPOGRAPHY.md §1）', counts: {}},
  oddSpacing: {label: '奇数或带小数的间距（改用 var(--space-*)；凑 1px 分隔线、装饰位置的在行尾写 /* space:keep */，DESIGN-SYSTEM.md §15.2）', counts: {}}
};
const count = (kind, file, amount) => { if (amount) legacy[kind].counts[file] = (legacy[kind].counts[file] || 0) + amount; };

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
    // 历史存量按文件记在 scripts/style-baseline.json，只许减少不许增加
    if (!/^\s*--[\w-]+\s*:/.test(code) && /\b(?:rgba?|hsla?)\(/i.test(code)) {
      count('colorFunctions', file, 1);
    }
    count('palette', file, (code.match(/var\(--palette-/g) || []).length);
    count('midFontSizes', file, (code.match(/var\(--fs-(?:label|label-sm|title-lg|stat|tag-title|row-title)\)/g) || []).length);
    // 间距：数值在刻度上的 gap / margin / padding 必须写 var(--space-*)（DESIGN-SYSTEM.md §15.2）；负值和刻度外的旧值不在此列
    for (const match of code.matchAll(/(?<![\w-])((?:padding|margin|gap|row-gap|column-gap)(?:-[a-z]+)*)\s*:\s*([^;{}]*)/g)) {
      const raw = match[2].match(/(?<![\w.#-])(?:2|4|6|8|10|12|14|16|20|24)px\b/);
      if (raw) problems.push(file + ':' + (index + 1) + '  ' + match[1] + ': ' + match[2].trim() + '（' + raw[0] + ' 要写 var(--space-' + parseInt(raw[0], 10) + ')）');
      // 刻度外的奇数：旧值按文件记在基线里，只许减少（±1px 是描边、对齐用的，不算）
      if (!line.includes('space:keep')) count('oddSpacing', file, (match[2].match(/(?<![\w.#-])-?(?:\d*[13579]|\d+\.\d+)px\b/g) || []).filter(value => Math.abs(parseFloat(value)) !== 1).length);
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
const current = Object.fromEntries(Object.entries(legacy).map(([kind, entry]) => [kind, entry.counts]));
if (process.argv.includes('--update-baseline')) {
  const grown = Object.entries(current).flatMap(([kind, counts]) => Object.keys(counts)
    .filter(file => baseline[kind] && counts[file] > (baseline[kind][file] || 0)).map(file => file + '  ' + legacy[kind].label));
  if (grown.length) {
    console.error('基线只许收紧，这些文件反而增加了：\n' + grown.join('\n'));
    process.exit(1);
  }
  fs.writeFileSync(baselinePath, JSON.stringify(current, null, 2) + '\n');
  console.log('Style baseline written');
  process.exit(0);
}
for (const [kind, {label, counts}] of Object.entries(legacy)) {
  for (const file of files) {
    const now = counts[file] || 0;
    const allowed = baseline[kind]?.[file] || 0;
    if (now > allowed) problems.push(file + '  新增了 ' + (now - allowed) + ' 处 ' + label + '；现 ' + now + '，基线 ' + allowed);
    else if (now < allowed) problems.push(file + '  ' + label + ' 已减少到 ' + now + '，请运行 npm run check:typography -- --update-baseline 收紧基线（原 ' + allowed + '）');
  }
}

// 规范的 § 编号被代码注释和各份文档引用：每个引用都要能找到标题或目录里的说明
{
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const pages = fs.readdirSync(path.join(root, 'docs/design')).filter(name => name.endsWith('.md')).map(name => 'docs/design/' + name);
  const main = read('DESIGN-SYSTEM.md');
  const known = new Set(['8']);
  for (const file of ['DESIGN-SYSTEM.md', ...pages]) {
    for (const match of read(file).matchAll(/^#{2,3} (\d+(?:\.\d+[a-z]?)?)/gm)) known.add(match[1]);
  }
  const check = (file, text) => {
    for (const match of text.matchAll(/§\s?(\d+(?:\.\d+[a-z]?)?)/g)) {
      if (!known.has(match[1])) problems.push(file + '  §' + match[1] + ' 在 DESIGN-SYSTEM.md 和 docs/design/ 里都找不到');
    }
  };
  const table = main.slice(main.indexOf('## 目录'), main.indexOf('## 1. '));
  for (const file of pages) if (!table.includes('](' + file + ')')) problems.push('DESIGN-SYSTEM.md  目录里没有 ' + file);
  check('DESIGN-SYSTEM.md', main.replace(table, ''));
  for (const file of pages) {
    const text = read(file);
    check(file, text);
    if (/#[0-9A-Fa-f]{6}\b/.test(text)) problems.push(file + '  写了色值，请改成变量名（色值只列在 DESIGN-SYSTEM.md 的表里）');
  }
  for (const directory of ['css', 'js', 'scripts']) {
    for (const name of fs.readdirSync(path.join(root, directory)).filter(entry => /\.(css|c?js|mjs)$/.test(entry))) {
      for (const line of read(directory + '/' + name).split('\n')) {
        if (line.includes('DESIGN-SYSTEM.md')) check(directory + '/' + name, line.slice(line.indexOf('DESIGN-SYSTEM.md')));
      }
    }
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
