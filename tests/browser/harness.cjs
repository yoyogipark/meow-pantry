'use strict';
// 用真实 Chrome 操作页面的小工具：只看界面、只用鼠标键盘，不调用应用内部函数，
// 所以界面换成别的实现后，同一套流程测试和截图还能继续用。
// 每次运行都用全新的临时浏览器资料和随机端口，不会碰到 8000 端口的预览和平时用的数据。

const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createPreviewServer } = require('../../scripts/serve-preview.cjs');

const root = path.resolve(__dirname, '../..');
// 固定在东京时间 2026-12-02 中午，到期天数和「今天」不会随运行日期变化。
const FIXED_NOW = Date.parse('2026-12-02T12:00:00+09:00');

function findChrome() {
  for (const candidate of [
    process.env.CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium'
  ].filter(Boolean)) {
    if (fs.existsSync(candidate)) return candidate;
  }
  for (const command of ['google-chrome', 'chromium', 'chromium-browser']) {
    try { return execFileSync('/usr/bin/which', [command], { encoding: 'utf8' }).trim(); }
    catch { /* 继续找下一个 */ }
  }
  throw new Error('找不到 Chrome，可以用 CHROME_BIN 指定路径');
}

async function poll(check, description, timeout = 10000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await delay(50);
  }
  throw new Error('等待超时：' + description);
}

// 同时跑几个浏览器：最多用一半的 CPU 核，且不超过 4 个，避免互相抢资源造成误报。
async function runParallel(tasks, limit = Math.min(4, Math.max(1, os.cpus().length >> 1))) {
  const queue = tasks.slice();
  await Promise.all(Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length) await queue.shift()();
  }));
}

async function connect(url) {
  if (typeof WebSocket === 'undefined') throw new Error('浏览器测试需要 Node 22 或更新版本');
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('连不上 Chrome'));
  });
  const pending = new Map();
  const listeners = [];
  let nextId = 0;
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (!message.id) { listeners.forEach(listener => listener(message)); return; }
    const task = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) task.reject(new Error(task.method + ': ' + message.error.message));
    else task.resolve(message.result);
  };
  return {
    send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject, method });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    on(listener) { listeners.push(listener); },
    close() { socket.close(); }
  };
}

// 在页面里运行：按 CSS 选择器和可见文字找元素。多个都符合时取最后一个可见的（弹窗在页面后面）。
function pageFind({ css, text, exact, index }) {
  const visible = node => {
    if (!node.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: false })) return false;
    const box = node.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
  let nodes = Array.from(document.querySelectorAll(css)).filter(visible);
  if (text !== undefined) {
    nodes = nodes.filter(node => {
      const own = clean(node.innerText || node.textContent);
      const label = clean(node.getAttribute('aria-label'));
      return exact ? own === text || label === text : own.includes(text) || label.includes(text);
    });
    // 外层容器也包含同样的文字，只留最里面的。
    nodes = nodes.filter(node => !nodes.some(other => other !== node && node.contains(other)));
  }
  return index === undefined ? nodes[nodes.length - 1] : nodes[index];
}

const describe = target => (target.text === undefined ? '' : `「${target.text}」`) + target.css;

// Chrome 偶尔启动不了（GitHub 的机器上遇到过），换一份全新的资料再启动一次；还是不行才算失败。
async function startChrome(temporary) {
  for (let attempt = 1; ; attempt++) {
    const chrome = spawn(findChrome(), [
      '--headless=new', '--user-data-dir=' + path.join(temporary, 'profile-' + attempt), '--remote-debugging-port=0',
      '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
      '--force-color-profile=srgb', '--font-render-hinting=none', '--lang=zh-CN',
      '--disable-gpu', '--disable-partial-raster', '--disable-skia-runtime-opts', '--disable-lcd-text', // 让每次截图的抗锯齿一致
      ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    chrome.stderr.on('data', data => { stderr += data; });
    const exited = new Promise(resolve => chrome.once('exit', resolve));
    try {
      const endpoint = await poll(() => {
        if (chrome.exitCode !== null) throw new Error('Chrome 启动后马上退出了');
        return /DevTools listening on (ws:\S+)/.exec(stderr)?.[1];
      }, 'Chrome 启动', 20000);
      return { chrome, exited, endpoint };
    } catch (error) {
      chrome.kill('SIGKILL');
      await exited;
      if (attempt === 2) throw new Error(`${error.message}\n${stderr.slice(-2000)}`);
      console.error(`${error.message}，再试一次`);
    }
  }
}

async function launch({ directory = root, width = 393, height = 852, scale = 1, dark = false, resetClock = false, offlineCache = false } = {}) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-browser-'));
  const downloads = path.join(temporary, 'downloads');
  fs.mkdirSync(downloads);
  const server = createPreviewServer(directory);
  // 让某个地址返回错误状态：page.serverErrors.set('/release-current.json', 500)；'hang' 是一直不回答，'*' 是所有地址
  const serverErrors = new Map();
  const [serve] = server.listeners('request');
  server.removeAllListeners('request');
  server.on('request', (request, response) => {
    const status = serverErrors.get(request.url.split('?')[0]) ?? serverErrors.get('*');
    if (status === 'hang') return;
    if (status) response.writeHead(status).end();
    else serve(request, response);
  });
  const stopServer = async () => {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port + '/';
  let started;
  try { started = await startChrome(temporary); }
  catch (error) {
    await stopServer();
    fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    throw error;
  }
  const { chrome, exited, endpoint } = started;
  let client;

  async function close() {
    // 让 Chrome 自己退出并断开连接；直接杀掉进程的话，Node 会为没关好的连接再等 5 分钟。
    if (client) client.send('Browser.close').catch(() => {});
    else chrome.kill();
    if (await Promise.race([exited.then(() => true), delay(5000)]) !== true) {
      chrome.kill('SIGKILL');
      await exited;
    }
    if (client) client.close();
    await stopServer();
    fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  try {
    client = await connect(endpoint);
    const { targetInfos } = await client.send('Target.getTargets');
    const { sessionId } = await client.send('Target.attachToTarget',
      { targetId: targetInfos.find(info => info.type === 'page').targetId, flatten: true });
    const send = (method, params) => client.send(method, params, sessionId);
    const errors = [];
    client.on(message => {
      if (message.method === 'Runtime.exceptionThrown') {
        const detail = message.params.exceptionDetails;
        errors.push(detail.exception?.description || detail.text);
      }
    });
    await client.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('DOM.enable');
    await send('Network.enable');
    await send('Network.setBypassServiceWorker', { bypass: !offlineCache });
    await send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' });
    await send('Emulation.setLocaleOverride', { locale: 'zh-CN' });
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: true });
    await send('Emulation.setTouchEmulationEnabled', { enabled: false });
    // 时间从固定时刻开始往前走；重新打开页面也不会倒退，否则新记录会排到旧记录前面。
    // 截图用 resetClock：每次打开页面都回到固定时刻，画面上的时间不随运行快慢变化。
    const offset = FIXED_NOW - Date.now();
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
      const RealDate = Date, offset = ${resetClock ? `${FIXED_NOW} - RealDate.now()` : offset};
      window.Date = class Date extends RealDate {
        constructor(...args) { super(...(args.length ? args : [RealDate.now() + offset])); }
        static now() { return RealDate.now() + offset; }
      };
    })()` });

    const page = {
      origin, downloads, errors, send, serverErrors,
      // 离线缓存装好并接管页面（要用 offlineCache: true 启动）。
      offlineReady: () => poll(() => page.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration();
        return registration?.active?.state === 'activated' && Boolean(navigator.serviceWorker.controller);
      }), '离线缓存就绪', 20000),
      // 直接关掉服务器，之后所有网络请求都会失败。
      goOffline: stopServer,
      async evaluate(fn, ...args) {
        const expression = typeof fn === 'string' ? fn : `(${fn})(...${JSON.stringify(args)})`;
        const { result, exceptionDetails } = await send('Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true });
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
        return result.value;
      },
      async scheme(name) {
        await send('Emulation.setEmulatedMedia', { features: [
          { name: 'prefers-color-scheme', value: name },
          { name: 'prefers-reduced-motion', value: 'reduce' }
        ] });
      },
      async open(address = origin) {
        await send('Page.navigate', { url: address });
        await page.ready();
      },
      async reload() {
        await page.evaluate(() => { window.__beforeReload = true; });
        await send('Page.reload');
        await poll(() => page.evaluate(() => !window.__beforeReload).catch(() => false), '页面重新打开');
        await page.ready();
      },
      async ready() {
        await poll(() => page.evaluate(() => document.readyState === 'complete' &&
          Boolean(document.querySelector('.bottom-nav'))).catch(() => false), '页面打开');
        // 导航先画出来，数据后读完；读完之前 App 会挡住所有操作，太早点会点空。启动被拦住时不读数据，不用等。
        await poll(() => page.evaluate(() => window.MeowPantry?.Storage?.isLoading() === false ||
          Boolean(document.querySelector('#releaseStartupRetry')?.checkVisibility())).catch(() => false), '数据读完', 20000);
        await page.settle();
        // 首次打开时，顶部的存储提示显示约 4 秒后消失，整页会上移；等它消失再操作，否则可能点空。
        await page.waitGone('#storageWriteWarning');
        await page.settle();
      },
      // 等画面停下来：连续几次页面内容和位置都没变，且没有进行中的动画。
      async settle(timeout = 8000) {
        let previous = '';
        let same = 0;
        await poll(async () => {
          const current = await page.evaluate(() => {
            const moving = document.getAnimations().some(a => a.playState === 'running' &&
              Number.isFinite(a.effect?.getComputedTiming().endTime));
            return moving ? 'moving' + Math.random() : document.body.innerText.length + ':' +
              document.body.getElementsByTagName('*').length + ':' + scrollY;
          });
          same = current === previous ? same + 1 : 0;
          previous = current;
          return same >= 3;
        }, '画面稳定', timeout);
      },
      async has(css, text, exact) {
        return page.evaluate(`Boolean((${pageFind})(${JSON.stringify({ css, text, exact })}))`);
      },
      async waitFor(css, text, exact) {
        await poll(() => page.has(css, text, exact), '出现 ' + describe({ css, text }));
      },
      async waitGone(css, text, exact) {
        await poll(async () => !(await page.has(css, text, exact)), '消失 ' + describe({ css, text }));
      },
      async text(css, text) {
        await page.waitFor(css, text);
        return page.evaluate(`(${pageFind})(${JSON.stringify({ css, text })}).innerText.replace(/\\s+/g, ' ').trim()`);
      },
      // 真实鼠标点击：先滚到可见处，再确认中心点上就是这个元素（被挡住就报错）。
      async tap(css, text, options = {}) {
        const target = { css, text, ...options };
        let problem = '';
        const point = await poll(async () => {
          const found = await page.evaluate(`(() => {
            const node = (${pageFind})(${JSON.stringify(target)});
            if (!node) return { problem: '找不到' };
            if (node.disabled) return { problem: '按钮不可用' };
            const box = () => { const r = node.getClientRects()[0]; return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
            const hit = p => { const top = document.elementFromPoint(p.x, p.y); return top && (node.contains(top) ||
              top.closest('label')?.contains(node)) ? null : { problem: '被挡住：' + (top ? top.tagName + '.' + top.className + '#' + top.id : '在屏幕外') }; };
            let p = box();
            if (hit(p)) { node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); p = box(); }
            return hit(p) || p;
          })()`);
          problem = found.problem || '';
          return problem ? null : found;
        }, '可以点 ' + describe(target), options.timeout).catch(error => {
          throw new Error(error.message + (problem ? '（' + problem + '）' : ''));
        });
        const mouse = { x: point.x, y: point.y, button: 'left', clickCount: 1 };
        await send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseMoved', button: 'none' });
        await send('Input.dispatchMouseEvent', { ...mouse, type: 'mousePressed' });
        await send('Input.dispatchMouseEvent', { ...mouse, type: 'mouseReleased' });
        await page.settle();
      },
      // 点进输入框，全选后输入。
      async type(css, value) {
        await page.tap(css);
        await page.evaluate(selector => {
          const field = document.activeElement?.matches(selector) ? document.activeElement : document.querySelector(selector);
          field.focus();
          field.select();
        }, css);
        if (value === '') {
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
          await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
        } else await send('Input.insertText', { text: String(value) });
        await page.settle();
      },
      // 日期框和下拉框由系统控件填写，无头浏览器里直接给值并触发同样的事件。
      async choose(css, value) {
        await page.waitFor(css);
        const actual = await page.evaluate((selector, next) => {
          const field = document.querySelector(selector);
          const proto = field.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, next);
          field.dispatchEvent(new Event('input', { bubbles: true }));
          field.dispatchEvent(new Event('change', { bubbles: true }));
          return field.value;
        }, css, value);
        if (actual !== value) throw new Error(`${css} 不接受「${value}」`);
        await page.settle();
      },
      // 手指滑动：从元素中心出发，移动 dx / dy。
      async swipe(css, dx, dy, text) {
        const start = await poll(() => page.evaluate(`(() => {
          const node = (${pageFind})(${JSON.stringify({ css, text })});
          if (!node) return null;
          let r = node.getBoundingClientRect();
          if (r.top < 60 || r.bottom > innerHeight - 100) { node.scrollIntoView({ block: 'center', behavior: 'instant' }); r = node.getBoundingClientRect(); }
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`), '可以滑动 ' + describe({ css, text }));
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        for (let step = 1; step <= 8; step++) {
          await send('Input.dispatchTouchEvent', { type: 'touchMove',
            touchPoints: [{ x: start.x + dx * step / 8, y: start.y + dy * step / 8 }] });
          await delay(16);
        }
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await delay(400);
        await page.settle();
      },
      async key(key, windowsVirtualKeyCode) {
        for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
        await page.settle();
      },
      async upload(css, files) {
        const { root: documentNode } = await send('DOM.getDocument');
        const { nodeId } = await send('DOM.querySelector', { nodeId: documentNode.nodeId, selector: css });
        await send('DOM.setFileInputFiles', { nodeId, files });
        await page.settle();
      },
      async screenshot(fullPage = false) {
        await page.evaluate(() => document.fonts.ready.then(() => true));
        const options = { format: 'png' };
        if (fullPage) options.captureBeyondViewport = true;
        return Buffer.from((await send('Page.captureScreenshot', options)).data, 'base64');
      }
    };
    await page.scheme(dark ? 'dark' : 'light');
    return { page, close };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { FIXED_NOW, launch, poll, root, runParallel };
