// 喂食餐单的规则（src/core/meal-plan.ts、src/core/scoop.ts）：读取坏数据、每天用哪份、目标、按最近的记录先填好。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const dry = (amount, extra) => ({ category: 'dry', brand: '山野牌', name: '鸡肉粮', amount, unit: 'g', scoopGrams: 0, notes: [], ...extra });
const can = (amount, extra) => ({ category: 'can', brand: '', name: '', amount, unit: 'piece', scoopGrams: 0, notes: [], ...extra });
const plan = (id, ...meals) => ({ id, name: id, meals: meals.map(([slot, ...foods]) => ({ slot, foods })) });

async function load(name) {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-meal-plan-'));
  try {
    const { build } = await import('vite');
    await build({ root, configFile: false, logLevel: 'error', build: { outDir: output, lib: { entry: path.join(root, `src/core/${name}.ts`), formats: ['cjs'], fileName: () => 'core.cjs' } } });
    return require(path.join(output, 'core.cjs'));
  } finally { fs.rmSync(output, { recursive: true, force: true }); }
}

(async () => {
  const core = await load('meal-plan'), { weighScoop } = await load('scoop');
  const { readBook, putDay, planOn, mealOn, targetsOn, planTargets, dailyAverage, recentAverage, suggestPlans, starterPlan } = core;

  // 没有、坏掉、更新版本的数据都当作没设置，不报错
  for (const raw of [undefined, null, '', 5, [], {}, { version: 2, enabled: true, plans: [plan('a', ['breakfast', dry(25)])] }]) assert.equal(readBook(raw).enabled, false);
  const messy = readBook({
    version: 1, enabled: true, hintClosed: 'yes', days: [{ date: 'x' }, null, { date: '2026-12-02', planId: 'a', targets: { dry: -1, can: 'no' }, slots: { lunch: 'a', nope: 'a', dinner: 3 } }],
    plans: [plan('a', ['dinner', dry(25)], ['breakfast', dry(Number.NaN), dry(10, { unit: 'scoop' })], ['breakfast', dry(5)], ['nope', dry(5)]), plan('a', ['lunch', dry(1)]), plan('b'), { id: 'c', meals: 'x' }, 7]
  });
  assert.deepEqual(messy.plans.map(entry => entry.id), ['a'], '重复、空的、看不懂的餐单丢掉');
  assert.deepEqual(messy.plans[0].meals.map(meal => meal.slot), ['breakfast', 'dinner'], '按时间先后排');
  assert.equal(messy.plans[0].meals[0].foods[0].unit, 'g', '没写一勺多重时不能按勺');
  assert.deepEqual(messy.days, [{ date: '2026-12-02', planId: 'a', targets: { dry: 0, can: 0, freeze: 0 }, slots: { lunch: 'a' } }]);
  assert.equal(messy.hintClosed, false);
  assert.equal(readBook({ version: 1, enabled: true, plans: [] }).enabled, false, '没有内容就不算启用');
  assert.deepEqual(readBook(JSON.parse(JSON.stringify(messy))), messy, '存下来再读一样');

  // 怎么喂的备注：每样都能写；以前冻干的「泡水」照旧
  const notesOf = foods => readBook({ version: 1, enabled: true, plans: [plan('a', ['breakfast', ...foods])] }).plans[0].meals[0].foods.map(food => food.notes);
  const { notes: _, ...old } = dry(8);
  assert.deepEqual(notesOf([{ ...old, category: 'freeze', soaked: true }, { ...old, category: 'freeze' }, { ...old, soaked: true }]), [['泡水'], [], []]);
  assert.deepEqual(notesOf([can(1, { notes: [' 加水 ', '加水', '', 3, '拌一点点南瓜泥和鸡肉'] }), dry(8, { notes: 'x' })]), [['加水', '拌一点点南瓜泥和'], []]);
  assert.deepEqual(core.byVisit([{ slot: 'breakfast', foods: [dry(5, { notes: ['加水'] })] }, { slot: 'lunch', foods: [dry(5, { notes: ['加热', '加水'] })] }], 1)[0].foods.map(food => [food.amount, food.notes]), [[10, ['加水', '加热']]], '合到一次喂时，几顿的备注都写上');

  // 零食：每份餐单共用一份，要写明是哪款；不算进正餐目标
  const treat = (extra = {}) => ({ category: 'treat', brand: '牌', name: '猫条', amount: 1, unit: 'piece', scoopGrams: 0, notes: [], snack: true, ...extra });
  const rewarded = readBook({
    version: 1, enabled: true, plans: [plan('a', ['breakfast', dry(25)])],
    snacks: [treat(), treat({ category: 'freeze', name: '三文鱼', unit: 'count', countUnit: '块' }), treat({ name: '' }), treat({ category: 'dry' }), treat({ amount: 0 }), treat({ unit: 'count' }), null, 3]
  });
  assert.deepEqual(rewarded.snacks, [treat(), treat({ category: 'freeze', name: '三文鱼', unit: 'count', countUnit: '块' }), treat({ unit: 'g' })], '没写哪款、正餐、没有份量的丢掉；没写单位名的按克');
  assert.deepEqual(readBook(JSON.parse(JSON.stringify(rewarded))), rewarded);
  assert.deepEqual(messy.snacks, [], '以前存的餐单没有零食，照常能读');
  assert.deepEqual(planTargets([{ slot: 'breakfast', foods: [dry(25), treat({ category: 'freeze', amount: 7, unit: 'g' })] }], () => 0), { dry: 25, can: 0, freeze: 0 });

  // 出门：看不懂的丢掉；没回来时过了日期也算出门；几顿加起来按勺的换成克
  const { awayOn, eatenAway, addUp } = core;
  const trip = (from, to, extra = {}) => ({ from, to, place: 'home', planId: 'a', ...extra });
  const away = readBook({ version: 1, enabled: true, plans: [plan('a', ['breakfast', dry(25)])], trip: trip('2026-12-10', '2026-12-12'),
    trips: [trip('2026-12-01', '2026-12-03', { place: 'host', slots: ['breakfast', 'nope'] }), trip('2026-12-05', '2026-12-04'), trip('2026-12-06', '2026-12-06', { slots: ['breakfast'] }), trip('x', '2026-12-04'), trip('2026-12-01', '2026-12-02', { place: '?' }), null] });
  assert.deepEqual(away.trips, [trip('2026-12-01', '2026-12-03', { place: 'host', slots: ['breakfast'] })]);
  assert.deepEqual(readBook(JSON.parse(JSON.stringify(away))), away);
  assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-03', '2026-12-04', '2026-12-09', '2026-12-10', '2026-12-20'].map(date => awayOn(away, date)), [false, true, true, false, false, true, true]);
  assert.deepEqual([eatenAway(away, '2026-12-03'), eatenAway(away, '2026-12-02')], [['breakfast'], []]);
  assert.equal(readBook({ version: 1, enabled: false, plans: away.plans, trip: away.trip }).trip, null, '停用餐单就没有出门');
  assert.deepEqual(readBook({ version: 1, guide: { phone: '090', notes: ' 换水 ', places: false } }).guide, { notes: '换水', places: false, care: true, visits: 2 });
  const visit = (meals, count) => core.byVisit(meals.map(([slot, ...foods]) => ({ slot, foods })), count).map(({ slot, foods }) => [slot, ...foods.map(food => food.amount)]);
  const four = [['breakfast', dry(15)], ['lunch', dry(12), can(0.5)], ['dinner', dry(15)], ['late_night', dry(9)]];
  assert.deepEqual(visit(four, 2), [['breakfast', 27, 0.5], ['dinner', 24]], '上门来两次：几顿合起来');
  assert.deepEqual(visit(four, 1), [['breakfast', 51, 0.5]]);
  assert.deepEqual(visit([['dinner', dry(15)], ['late_night', dry(9)]], 2), [['breakfast', 15], ['dinner', 9]], '两顿都在晚上也分两次');
  const spoon = { ...dry(1), unit: 'scoop', scoopGrams: 12 };
  assert.deepEqual(core.byVisit([{ slot: 'breakfast', foods: [spoon] }, { slot: 'lunch', foods: [spoon] }], 1)[0].foods.map(food => [food.amount, food.unit]), [[2, 'scoop']], '按勺的仍写几勺，对方不用称');
  assert.deepEqual([visit([['dinner', dry(15)]], 2), visit([], 2)], [[['breakfast', 15]], []]);
  assert.equal(messy.guide, undefined);
  assert.deepEqual([messy.trip, messy.trips], [null, []], '以前存的餐单没有出门，照常能读');
  const scoop = { ...dry(2), unit: 'scoop', scoopGrams: 12 };
  assert.deepEqual(addUp([{ slot: 'breakfast', foods: [dry(25), scoop] }, { slot: 'dinner', foods: [dry(25), can(0.5)] }, { slot: 'late_night', foods: [can(0.5)] }])
    .map(({ category, amount, unit }) => [category, amount, unit]), [['dry', 74, 'g'], ['can', 1, 'piece']]);

  // 默认接着用昨天那份；中途换餐单时，喂过的几顿仍按原来的
  const book = readBook({ version: 1, enabled: true, plans: [plan('粮', ['breakfast', dry(25)], ['dinner', dry(25)]), plan('罐', ['breakfast', can(1)], ['dinner', can(1)])] });
  const targets = { dry: 50, can: 0, freeze: 0 }, wet = { dry: 0, can: 170, freeze: 0 };
  putDay(book, { date: '2026-12-02', planId: '粮', targets });
  putDay(book, { date: '2026-12-04', planId: '罐', targets: wet, slots: { breakfast: '粮' }, dayTargets: { dry: 25, can: 85, freeze: 0 } });
  assert.equal(planOn(book, '2026-12-03').id, '粮');
  assert.equal(planOn(book, '2026-12-05').id, '罐');
  assert.equal(planOn(book, '2026-12-01').id, '粮', '启用之前没有记录时用第一份');
  assert.equal(mealOn(book, '2026-12-04', 'breakfast').foods[0].category, 'dry');
  assert.equal(mealOn(book, '2026-12-04', 'dinner').foods[0].category, 'can');
  assert.equal(mealOn(book, '2026-12-05', 'breakfast').foods[0].category, 'can', '中途换只管当天');
  assert.equal(mealOn(book, '2026-12-05', 'lunch'), null);
  assert.equal(targetsOn(book, '2026-12-01'), null, '启用之前照旧和每日喂食量比');
  assert.deepEqual(targetsOn(book, '2026-12-03'), targets);
  assert.deepEqual(targetsOn(book, '2026-12-04'), { dry: 25, can: 85, freeze: 0 });
  assert.deepEqual(targetsOn(book, '2026-12-05'), wet, '当天的实际目标不带到第二天');
  putDay(book, { date: '2026-12-06', planId: '', targets: { dry: 0, can: 0, freeze: 0 } });
  assert.equal(targetsOn(book, '2026-12-07'), null, '停用以后恢复每日喂食量');
  assert.deepEqual(targetsOn(book, '2026-12-05'), wet, '停用不改以前的');
  putDay(book, { date: '2026-12-06', planId: '粮', targets });
  assert.equal(book.days.length, 3, '同一天只留一条');

  assert.deepEqual(planTargets(plan('x', ['breakfast', dry(2, { unit: 'scoop', scoopGrams: 12.5 }), can(0.5)], ['dinner', can(40, { unit: 'g' })]).meals, () => 85), { dry: 25, can: 82.5, freeze: 0 });

  // 过去的日子按吃的来认是哪份；切过去看看不算
  const choices = [{ name: '粮', targets }, { name: '罐', targets: wet }, { name: '混', targets: { dry: 20, can: 85, freeze: 0 } }];
  const closest = eaten => core.closestPlan(choices, eaten)?.name;
  assert.deepEqual([closest({ can: 150 }), closest({ can: null }), closest({ dry: 18, can: 85 }), closest({ dry: 48 }), closest({}), closest({ freeze: 5 })], ['罐', '罐', '混', '粮', '粮', undefined]);
  assert.equal(core.closestPlan([choices[1], { name: '罐二', targets: wet }], { can: 100 }).name, '罐', '一样像时用选中的');
  const kept = readBook({ version: 1, days: [{ date: '2026-12-04', planId: '罐', targets: wet, options: choices }] });
  assert.deepEqual(kept.days[0].options, choices, '备份里带着');
  assert.deepEqual(readBook(structuredClone(kept)), kept);

  // 照常喂不用记：过去的日子里，餐单有、却没记的几顿
  assert.deepEqual(['breakfast', 'dinner'].map(slot => core.planFor(book, '2026-12-04', slot).id), ['粮', '罐']);
  const missed = (source, date, ...slots) => core.missedMeals(source, date, slots).map(meal => meal.slot);
  assert.deepEqual(missed(book, '2026-12-03', 'dinner'), ['breakfast']);
  assert.deepEqual(core.missedMeals(book, '2026-12-04', []).map(meal => meal.foods[0].category), ['dry', 'can'], '中途换过餐单的那天，各顿按各自那份');
  assert.deepEqual(missed(book, '2026-12-01'), [], '启用餐单以前的不算');
  const stopped = readBook(structuredClone(book));
  putDay(stopped, { date: '2026-12-07', planId: '', targets });
  assert.deepEqual(missed(stopped, '2026-12-08'), [], '停用的日子不算');
  const gone = { ...readBook(structuredClone(book)), trips: [{ from: '2026-12-03', to: '2026-12-05', place: 'home', planId: '粮', slots: ['breakfast'] }] };
  assert.deepEqual([missed(gone, '2026-12-04'), missed(gone, '2026-12-05')], [[], ['dinner']], '出门的日子不算；回来那天只看回来以后的');
  const auto = { from: '2026-12-01', done: '2026-12-02', asks: [{ date: '2026-12-02', slot: 'dinner', food: can(0.5) }], news: [{ date: '2026-12-02', slots: ['lunch'], short: [], plans: ['猫粮'] }] };
  assert.deepEqual(readBook({ version: 1, auto }).auto, auto, '备份里带着');
  assert.equal(readBook({ version: 1, auto: { from: '昨天' } }).auto, undefined);

  // 这顿今天不喂：只管当天，份量加到选好的那顿
  const today = '2026-12-10', four4 = readBook({ version: 1, enabled: true, plans: [plan('四', ['breakfast', dry(7)], ['lunch', dry(7)], ['dinner', dry(7), can(1)], ['late_night', dry(7)]), plan('罐', ['breakfast', can(1)], ['lunch', can(1)])] });
  const skipDay = skips => { putDay(four4, { date: today, planId: '四', targets, ...skips && { skips } }); };
  const eats = (date = today, ...fed) => core.withoutSkipped(four4, date, planOn(four4, date).meals, fed).map(({ slot, foods }) => [slot, ...foods.map(food => food.amount)]);
  skipDay({ lunch: 'dinner' });
  assert.deepEqual(eats(), [['breakfast', 7], ['dinner', 14, 1], ['late_night', 7]]);
  assert.deepEqual(eats('2026-12-11').length, 4, '第二天自动恢复');
  assert.deepEqual(eats(today, 'lunch').map(([, amount]) => amount), [7, 7, 7, 7], '后来还是喂了，就不算不喂');
  assert.deepEqual(missed(four4, today, 'breakfast'), ['dinner', 'late_night'], '第二天不补不喂的那顿');
  assert.equal(core.missedMeals(four4, today, ['breakfast'])[0].foods[0].amount, 14, '补的时候带上加过来的份量');
  assert.deepEqual(readBook(structuredClone(four4)), four4, '备份里带着');
  skipDay({ lunch: 'dinner', dinner: 'late_night' });
  assert.deepEqual(eats(), [['breakfast', 7], ['late_night', 21, 1]], '接着往后加');
  skipDay({ lunch: '' });
  assert.deepEqual(eats(), [['breakfast', 7], ['dinner', 7, 1], ['late_night', 7]], '今天少吃一顿');
  skipDay({ breakfast: ['lunch', 'dinner'] });
  assert.deepEqual(eats(), [['lunch', 11], ['dinner', 10, 1], ['late_night', 7]], '平均分，除不尽的多给前面的');
  assert.deepEqual(eats(today, 'lunch'), [['lunch', 11], ['dinner', 10, 1], ['late_night', 7]], '喂过一顿以后，后面的不变');
  assert.deepEqual(readBook(structuredClone(four4)), four4, '分到几顿的也能存');
  skipDay({ breakfast: ['lunch', 'dinner'], dinner: ['late_night'] });
  assert.deepEqual(eats(), [['lunch', 11], ['late_night', 17, 1]], '分到的那顿也不喂了，接着往后加');
  assert.deepEqual(core.splitFoods([{ ...dry(7.5) }], 2).map(([food]) => food.amount), [4.5, 3]);
  assert.deepEqual(core.splitFoods([can(1)], 2).map(foods => foods.length), [1, 0], '罐头不拆');
  assert.deepEqual([core.canSplit([dry(7)], 3), core.canSplit([dry(2)], 3), core.canSplit([dry(7), can(1)], 2)], [true, false, false]);
  skipDay({ lunch: 'dinner', dinner: 'lunch' });
  assert.deepEqual(eats(), [['breakfast', 7], ['late_night', 7]], '互相指着也不会卡住');
  putDay(four4, { date: today, planId: '罐', targets: wet, slots: { breakfast: '四' }, skips: { lunch: 'breakfast' } });
  assert.deepEqual(core.withoutSkipped(four4, today, [mealOn(four4, today, 'breakfast')], ['breakfast']).map(meal => meal.foods.map(food => [food.category, food.amount])), [[['dry', 14]]], '喂过以后换餐单，加过来的份量仍按原来那份');
  const day = { date: today, planId: '四', targets };
  core.skipMeal(four4, day, 'lunch', 'dinner');
  assert.deepEqual(core.dayEntry(four4, today).skips, { lunch: 'dinner' });
  core.skipMeal(four4, core.dayEntry(four4, today), 'lunch');
  assert.deepEqual(core.dayEntry(four4, today), day, '恢复后不留痕迹');
  assert.equal(readBook({ version: 1, days: [{ ...day, skips: { lunch: 'lunch', snack: '', dinner: '早上', breakfast: [], late_night: ['dinner', 'late_night'] } }] }).days[0].skips, undefined);

  // 一勺多重：整袋减去按克喂的，再除以勺数；记得太少不算，差太多只提醒
  const pack = { size: 1500, grams: 0, scoops: 118, current: 12, days: 30, recorded: 30 };
  assert.deepEqual(weighScoop(pack), { grams: 12.7, far: false });
  assert.deepEqual(weighScoop({ ...pack, grams: 300, scoops: 100 }), { grams: 12, far: false });
  assert.deepEqual(weighScoop({ ...pack, scoops: 80 }), { grams: 18.8, far: true });
  assert.deepEqual([weighScoop({ ...pack, recorded: 19 }), weighScoop({ ...pack, scoops: 40, grams: 1000 }), weighScoop({ ...pack, size: 0 }), weighScoop({ ...pack, grams: 1600 })], [null, null, null, null]);
  const spoons = (grams, more) => ({ ...dry(2), unit: 'scoop', scoopGrams: grams, ...more });
  const shared = readBook({ version: 1, enabled: true, plans: [plan('x', ['breakfast', spoons(12)], ['dinner', spoons(15)]), plan('y', ['dinner', spoons(9, { name: '另一款' })])] });
  assert.deepEqual(shared.scoops.map(known => [known.name, known.grams, known.measured]), [['鸡肉粮', 12, false], ['另一款', 9, false]], '以前每顿各写各的，合成一处');
  assert.equal(shared.plans[0].meals[1].foods[0].scoopGrams, 12);
  core.setScoop(shared, dry(1), 12.7, true);
  assert.deepEqual(readBook(structuredClone(shared)), shared);
  assert.deepEqual(shared.plans.flatMap(known => known.meals).map(meal => meal.foods[0].scoopGrams), [12.7, 12.7, 9], '只改这一款');

  // 每天大约吃多少
  assert.deepEqual(dailyAverage([targets], [wet, wet, wet]), targets, '只有一份餐单就按它算');
  assert.deepEqual(dailyAverage([targets, wet], [wet, wet]), { dry: 25, can: 85, freeze: 0 }, '记录不到 3 天，取几份的平均');
  assert.deepEqual(dailyAverage([targets, wet], [targets, targets, wet, wet]), { dry: 25, can: 85, freeze: 0 });
  assert.deepEqual(dailyAverage([targets, wet], [targets, targets, targets, wet]), { dry: 37.5, can: 42.5, freeze: 0 });

  assert.deepEqual(recentAverage([targets, wet]), { dry: 0, can: 0, freeze: 0 }, '没设每日量：不到 3 天不估');
  assert.deepEqual(recentAverage([targets, targets, targets, wet]), { dry: 37.5, can: 42.5, freeze: 0 });

  // 按最近的记录先填好：每种日子一份
  const fed = (date, slot, category, grams, pieces = null, name = category) => ({ date, slot, category, brand: '牌', name, grams, pieces });
  const rows = [
    fed('2026-12-08', 'dinner', 'freeze', 15), fed('2026-12-08', 'breakfast', 'freeze', 14),
    fed('2026-12-07', 'dinner', 'can', 85, 1, '甲罐'), fed('2026-12-07', 'breakfast', 'can', 80, 1, '乙罐'),
    fed('2026-12-06', 'dinner', 'can', 43, 0.5, '丙罐'), fed('2026-12-06', 'dinner', 'can', 43, 0.5, '甲罐'), fed('2026-12-06', 'breakfast', 'can', 85, 1, '甲罐'),
    fed('2026-12-05', 'dinner', 'dry', 27, null, '新粮'), fed('2026-12-05', 'breakfast', 'dry', 24, null, '新粮'), fed('2026-12-05', 'snack', 'dry', 5),
    fed('2026-12-04', 'dinner', 'can', 85, 1), fed('2026-12-04', 'breakfast', 'dry', 25, null, '旧粮')
  ];
  const { plans, latest } = suggestPlans(rows);
  assert.deepEqual(plans.map(entry => entry.name), ['猫粮', '罐头', '冻干', '混合']);
  assert.equal(latest, 'freeze', '默认用最近一天那种');
  const [kibble, tins, , mixed] = plans;
  assert.deepEqual(kibble.meals.map(meal => [meal.slot, meal.foods[0].name, meal.foods[0].amount]), [['breakfast', '新粮', 24], ['dinner', '新粮', 27]], '零食时段不算');
  assert.deepEqual(tins.meals.map(meal => [meal.foods[0].name, meal.foods[0].amount, meal.foods[0].unit]), [['', 1, 'piece'], ['', 1, 'piece']], '湿粮不写死是哪款；一顿分两次记的加起来');
  assert.deepEqual(mixed.meals.map(meal => meal.foods[0].category), ['dry', 'can']);
  assert.deepEqual(suggestPlans([]), { plans: [], latest: '' });
  assert.deepEqual(suggestPlans([fed('2026-12-01', 'breakfast', 'dry', null)]).plans, [], '份量不明的不算');
  const often = suggestPlans([...['01', '02', '03'].map(day => fed('2026-12-' + day, 'breakfast', 'dry', 30)), fed('2026-12-03', 'lunch', 'dry', 5)]).plans[0];
  assert.deepEqual(often.meals.map(meal => meal.slot), ['breakfast'], '偶尔一次的不写进餐单');

  const starter = starterPlan('new', 'mixed', { dry: { brand: '牌', name: '粮' } }, 50);
  assert.deepEqual(starter.meals.map(meal => [meal.slot, meal.foods[0].category, meal.foods[0].name, meal.foods[0].amount]), [['breakfast', 'dry', '粮', 25], ['dinner', 'can', '', 1]]);
  assert.deepEqual(readBook({ version: 1, enabled: true, plans: [starter] }).plans, [starter]);
  console.log('Meal plan rules pass');
})().catch(error => { console.error(error); process.exit(1); });
