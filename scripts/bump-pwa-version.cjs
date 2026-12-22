// 版本号只定义在 sw.js 的 APP_VERSION。index.html 是静态文件，读不到变量，由本脚本按它同步。
//   npm run version:pwa          版本 +1；如果刚手动改过 APP_VERSION，则只同步，不再 +1
//   npm run version:pwa -- 749   改成指定版本
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const declaration = /^(const APP_VERSION = )(\d+)(;)/m;
const metaVersion = /(<meta name="application-version" content=")(\d+)(">)/;
const titleVersion = /(<title>[^<]* \u00b7 v)(\d+)(<\/title>)/;
const assetVersion = /("\.\/(?:css|js)\/[^?"\s]+\?v=)(\d+)(")/g;

function updateVersion({ worker, html }, requested) {
  for (const [source, pattern, label] of [
    [worker, declaration, 'sw.js APP_VERSION'], [html, metaVersion, 'index.html application-version'],
    [html, titleVersion, 'index.html title']
  ]) if (!pattern.test(source)) throw new Error('Version not found: ' + label);
  if (requested !== undefined && !/^[1-9]\d*$/.test(requested)) {
    throw new Error('Usage: npm run version:pwa [-- <positive integer>]');
  }
  const defined = Number(worker.match(declaration)[2]);
  const synced = Number(html.match(metaVersion)[2]) === defined;
  const version = requested !== undefined ? Number(requested) : synced ? defined + 1 : defined;
  const set = (source, pattern) => source.replace(pattern, (all, before, old, after) => before + version + after);
  return {
    version,
    worker: set(worker, declaration),
    html: [metaVersion, titleVersion, assetVersion].reduce(set, html)
  };
}

module.exports = { updateVersion };

if (require.main === module) {
  const root = path.resolve(__dirname, '..');
  const file = name => path.join(root, name);
  let result;
  try {
    result = updateVersion({
      worker: fs.readFileSync(file('sw.js'), 'utf8'), html: fs.readFileSync(file('index.html'), 'utf8')
    }, process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
  fs.writeFileSync(file('sw.js'), result.worker);
  fs.writeFileSync(file('index.html'), result.html);
  execFileSync(process.execPath, [file('tests/pwa-consistency.cjs')], { stdio: 'inherit' });
  console.log(`PWA version updated to ${result.version}`);
}
