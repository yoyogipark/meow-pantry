// 并行跑 npm test：把 test:serial 里的 && 链拆成独立命令，限制并发数，失败时只打印失败项的输出。
// 用法：npm test [-- --jobs=N]（默认 CPU 核数的一半，最多 6）；需要按顺序跑时用 npm run test:serial。
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const scripts = require(path.join(root, 'package.json')).scripts;
const jobsArg = process.argv.find(a => a.startsWith('--jobs='));
const jobs = Math.max(1, Number(jobsArg?.slice(7)) || Math.min(6, Math.max(2, os.cpus().length >> 1)));

function expand(command) {
  return command.split('&&').map(s => s.trim()).filter(Boolean).flatMap(part => {
    const match = /^npm run ([\w:-]+)$/.exec(part);
    return match && scripts[match[1]] ? expand(scripts[match[1]]) : [part];
  });
}

// 这几个会互相干扰（实测并行时 pages-versioned 的 workspace 发布包会丢失），放进同一条串行队列
const exclusive = /pages-versioned|release-installer|release-runtime/;
const all = expand(scripts['test:serial']);
const lane = all.filter(c => exclusive.test(c));
const commands = (lane.length ? [lane.join(' && ')] : []).concat(all.filter(c => !exclusive.test(c)));
const results = [];
const started = Date.now();
let next = 0;
let running = 0;

function execute(command) {
  return new Promise(resolve => {
    const begin = Date.now();
    let output = '';
    const child = spawn(command, { cwd: root, shell: true, env: { ...process.env, FORCE_COLOR: '0' } });
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('close', code => resolve({ command, code, seconds: (Date.now() - begin) / 1000, output }));
  });
}

function launch() {
  while (running < jobs && next < commands.length) {
    running++;
    execute(commands[next++]).then(result => {
      running--;
      results.push(result);
      process.stdout.write((result.code === 0 ? 'ok    ' : 'FAIL  ') + result.seconds.toFixed(1).padStart(5) + 's  ' + result.command + '\n');
      if (next >= commands.length && running === 0) finish(); else launch();
    });
  }
}

// 并行时部分用例会因 CPU 争抢或时序偶发失败：失败项在空闲状态下单独重跑一次，
// 重跑通过会标注「重试通过」，仍失败才算真失败。
async function finish() {
  for (const [index, result] of results.entries()) {
    if (result.code === 0) continue;
    console.log('retry  ' + result.command + '（并行失败，空闲时单独重跑）');
    const again = await execute(result.command);
    console.log((again.code === 0 ? 'ok    ' : 'FAIL  ') + again.seconds.toFixed(1).padStart(5) + 's  ' + result.command + '（重试）');
    results[index] = { ...again, retried: true, firstOutput: result.output };
  }
  const failed = results.filter(r => r.code !== 0);
  const flaky = results.filter(r => r.retried && r.code === 0);
  for (const r of failed) console.error('\n===== ' + r.command + ' (exit ' + r.code + ') =====\n' + r.output);
  for (const r of flaky) console.log('\n----- 首次失败输出：' + r.command + ' -----\n' + r.firstOutput.split('\n').slice(0, 25).join('\n'));
  if (flaky.length) console.log('\n重试后通过（并行偶发，请留意）：\n  ' + flaky.map(r => r.command).join('\n  '));
  console.log('\n' + (commands.length - failed.length) + '/' + commands.length + ' passed in ' + ((Date.now() - started) / 1000).toFixed(0) + 's (jobs=' + jobs + ')');
  process.exit(failed.length ? 1 : 0);
}

launch();
