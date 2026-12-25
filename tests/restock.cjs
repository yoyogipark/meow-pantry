// 「粮快吃完了」的提醒规则（src/core/restock.ts）：什么时候提醒、点了「知道了」以后什么时候再提醒。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const food = (days, extra) => ({ grams: (days ?? 0) * 10, missing: [], estimated: false, dailyGrams: 10, days, source: 'settings', low: days !== null && days < 7, samples: 0, realStock: days ? 1 : 0, ...extra });
const enough = food(30);

(async () => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-restock-'));
  let core;
  try {
    const { build } = await import('vite');
    await build({ root, configFile: false, logLevel: 'error', build: { outDir: output, lib: { entry: path.join(root, 'src/core/restock.ts'), formats: ['cjs'], fileName: () => 'core.cjs' } } });
    core = require(path.join(output, 'core.cjs'));
  } finally { fs.rmSync(output, { recursive: true, force: true }); }
  const { restockNotes, markSeen, readSeen } = core;
  const all = new Set(['dry', 'can', 'freeze']);
  const names = (forecasts, eaten = all, seen = {}, history = []) => restockNotes({ dry: enough, can: enough, freeze: enough, ...forecasts }, eaten, seen, history).map(note => note.category + ':' + note.state);

  assert.deepEqual(names({}), [], '够吃就不提醒');
  assert.deepEqual(names({ dry: food(7) }), [], '正好 7 天不提醒');
  assert.deepEqual(names({ dry: food(6), can: food(5), freeze: food(1) }), ['freeze:low', 'can:low', 'dry:low'], '最快吃完的在前');
  assert.deepEqual(names({ dry: food(3, { missing: ['a'] }) }), [], '有没填净含量的，天数不准，不提醒');
  assert.deepEqual(names({ dry: food(null) }), [], '没设每日喂食量');
  assert.deepEqual(names({ freeze: food(0) }), ['freeze:out']);
  assert.deepEqual(names({ freeze: food(0) }, new Set(['dry'])), [], '没吃过、早就不吃的不提醒');
  assert.deepEqual(names({ freeze: food(0, { realStock: 1 }) }), ['freeze:expired']);

  // 点了「知道了」
  const at = '2026-12-02 10:00:00', later = '2026-12-03 09:00:00';
  const seen = markSeen({}, restockNotes({ dry: enough, can: enough, freeze: food(3) }, all, {}, []), at, 'h1');
  assert.deepEqual(seen, { freeze: { at, last: 'h1', out: false } });
  assert.deepEqual(names({ freeze: food(2) }, all, seen), [], '没补货不再催');
  assert.deepEqual(names({ freeze: food(2), dry: food(6) }, all, seen), ['dry:low'], '别的粮照常提醒');
  assert.deepEqual(names({ freeze: food(0) }, all, seen), ['freeze:out'], '吃完那天再提醒一次');
  const gone = markSeen(seen, restockNotes({ dry: enough, can: enough, freeze: food(0) }, all, seen, []), later, 'h1');
  assert.deepEqual(names({ freeze: food(0) }, all, gone), [], '吃完也点过了，就不再提醒');
  const stockIn = (action, timestamp, extra) => ({ category: 'freeze', action, timestamp, beforeQty: 0, afterQty: 1, ...extra });
  for (const action of ['create', 'restock', 'adjust']) assert.deepEqual(names({ freeze: food(4) }, all, seen, [stockIn(action, later)]), ['freeze:low'], action + ' 之后又快吃完');
  assert.deepEqual(names({ freeze: food(4) }, all, seen, [stockIn('create', '2026-12-01 10:00:00')]), [], '点之前的入库不算');
  assert.deepEqual(names({ freeze: food(4) }, all, seen, [stockIn('create', later, { category: 'dry' }), stockIn('adjust', later, { beforeQty: 2 }), stockIn('consume', later)]), [], '别的粮、改少、吃掉都不算补货');

  const old = stockIn('create', at, { id: 'h1' });
  assert.deepEqual(names({ freeze: food(4) }, all, seen, [old]), [], '点的时候已经有的那条不算');
  assert.deepEqual(names({ freeze: food(4) }, all, seen, [stockIn('create', at, { id: 'h2' }), old]), ['freeze:low'], '同一分钟里补的货也算');

  for (const raw of [undefined, null, 'x', [], { dry: null, can: { at: 5 }, other: { at } }]) assert.deepEqual(readSeen(raw), {});
  assert.deepEqual(readSeen(JSON.parse(JSON.stringify(gone))), gone);
  console.log('Restock reminder rules pass');
})().catch(error => { console.error(error); process.exitCode = 1; });
