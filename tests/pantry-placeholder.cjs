// index.html 里的占位（标题和状态卡）要和库存页组件画出来的一样，否则脚本载入后画面会跳一下。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync('index.html', 'utf8');
const { window } = new JSDOM(html, { url: 'https://test.example', runScripts: 'outside-only' });
for (const [, file] of html.matchAll(/<script src="\.\/(js\/[^?]+)/g)) {
  if (file !== 'js/app.js') window.eval(fs.readFileSync(file, 'utf8')); // app.js 会启动整个应用
}

/** 只比较画面：标签、类名、文字和图形。 */
const picture = node => [node.tagName.toLowerCase(), [...node.classList].sort().join(' '), ...['id', 'd', 'x', 'y', 'cx', 'cy', 'r', 'fill', 'stroke', 'viewBox', 'href', 'aria-label']
  .map(name => node.getAttribute(name) ?? ''), ...[...node.childNodes].map(child => child.nodeType === 3 ? child.textContent.trim() : picture(child)).filter(Boolean)];
const view = window.document.getElementById('viewPantry');
const parts = () => ['.page-hero-card', '.status-card-grid'].map(selector => picture(view.querySelector(selector)));

const placeholder = parts();
window.MeowPantry.UI.mountPantryView();
assert.ok(view.querySelector('#pantryList'), '占位被正式内容替换');
assert.deepEqual(parts(), placeholder);
console.log('Pantry placeholder matches the rendered page');
