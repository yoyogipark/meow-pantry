// 库存测试：喂食扣库存、撤销、备份合并、开封和录入单位。单独跑：node tests/stock/feeding.cjs
const assert = require('node:assert/strict');
const { setup, pass, json } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, settle, today, yesterday, el, set, make, mixed, reset, save, backup, restore, byId, persisted, feed, undo
  } = await setup();

  let item = mixed();
  reset(item);
  assert.ok(await save());
  const older = (await backup());
  feed(item, '1杯', { flavor: 'chicken' });
  await settle();
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === 'mix').quantity, 1);
    assert.equal(s.logs.length, 1);
  });
  pass(1);

  assert.ok((await restore(older)).ok);
  assert.equal(byId('mix').quantity, 1);
  await persisted(s => assert.equal(s.items.find(row => row.id === 'mix').quantity, 1));
  pass(2);

  const after = (await backup());
  assert.ok((await restore(older)).ok);
  assert.equal(byId('mix').quantity, 1);
  assert.ok((await restore(after)).ok);
  assert.equal(state.logs.length, 1);
  assert.equal(state.stockHistory.length, after.stockHistory.length);
  pass(4);
  pass(5);

  const beforeConflict = (await backup());
  const conflict = json(after);
  conflict.items.push(make('unrelated', 1));
  conflict.logs[0].flavorChange.revision = 'different';
  const rejected = await restore(conflict);
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /取消/);
  assert.deepEqual(json(state.items), beforeConflict.items);
  await persisted(s => assert.ok(!s.items.some(row => row.id === 'unrelated')));
  const idless = await restore([{ name: '旧批次', quantity: 1 }]);
  assert.equal(idless.ok, false);
  assert.match(idless.error, /ID/);
  assert.ok((await restore([{ id: 'legacy', quantity: 1, unit: '袋' }])).ok);
  const originalOpen = storage.openIDB;
  storage.openIDB = callback => callback(null);
  assert.equal((await restore([{ id: 'not-written', quantity: 1 }])).ok, false);
  storage.openIDB = originalOpen;
  assert.equal(byId('not-written'), undefined);
  assert.equal(storage.isPhotoReadOnly(), true, 'a failed main-store read keeps protection latched');
  const beforeRetry = Object.entries(w.localStorage);
  await new Promise(resolve => storage.loadFromStorage(resolve, { retry: true }));
  assert.equal(storage.isPhotoReadOnly(), false, 'editing resumes only after a complete reread');
  assert.deepEqual(Object.entries(w.localStorage), beforeRetry, 'rereading does not automatically write back');
  pass(6);

  await undo(state.logs[0]);
  assert.equal(byId('mix').quantity, 2);
  assert.equal(state.logs.length, 0);
  await persisted(s => assert.equal(s.items.find(row => row.id === 'mix').flavors[0].quantity, 1));
  pass(3);

  let bag;
  for (const [number, amount] of [[7, '半袋'], [8, '1/2袋']]) {
    bag = make('bag', 2, '袋', { category: 'treat' });
    reset(bag);
    assert.match(feed(bag, amount), /新开封的这份扣 0\.5 袋/);
    assert.equal(bag.quantity, 2);
    assert.equal(bag.openRemainFraction, 0.5);
    assert.equal(state.logs[0].amount, amount);
    assert.equal(state.stockHistory[0].afterQty, 2);
    await settle();
    await persisted(s => assert.equal(s.items[0].openRemainFraction, 0.5));
    pass(number);
  }
  item = make('can', 1, '罐');
  reset(item);
  feed(item, '1/4罐');
  assert.equal(item.openRemainFraction, 0.75);
  pass(9);

  item = make('wet', 1, '杯', { spec: '规格备注', unit_net_weight_g: 50 });
  reset(item);
  feed(item, '46g');
  assert.equal(item.quantity, 1);
  assert.ok(Math.abs(item.openRemainFraction * 50 - 4) < 1e-10);
  await settle();
  await persisted(s => assert.ok(Math.abs(s.items[0].openRemainFraction * 50 - 4) < 1e-10));
  pass(10);
  assert.match(feed(item, '4g'), /扣4g，余4g → 0g/);
  assert.equal(item.quantity, 1);
  assert.match(el('confirmTitle').textContent, /这杯已用完，是否核销/);
  el('confirmOkBtn').click();
  assert.equal(item.quantity, 0);
  pass(11);
  // Reopen through the saved receipt, then undo the earlier partial operation in order.
  await settle();
  await new Promise(resolve => storage.loadFromStorage(resolve));
  item = byId('wet');
  await undo(state.logs[0]);
  assert.equal(item.quantity, 1);
  assert.ok(Math.abs(item.openRemainFraction * 50 - 4) < 1e-10);
  pass(16);
  await undo(state.logs[0]);
  assert.equal(item.openRemainFraction, 0);
  assert.equal(item.isOpened, false);
  assert.equal(item.openedDate, '');
  await settle();
  await persisted(s => { assert.equal(s.items[0].quantity, 1); assert.equal(s.logs.length, 0); });
  pass(15);

  item = mixed();
  reset(item);
  feed(item, '46g', { flavor: 'chicken' });
  assert.ok(Math.abs(item.flavors[0].openRemainFraction * 50 - 4) < 1e-10);
  assert.equal(item.flavors[1].openRemainFraction, 0);
  pass(12);
  assert.match(feed(item, '5g', { flavor: 'chicken' }), /没有足够的新杯/);
  assert.equal(state.logs.length, 2);
  pass(13);
  reset(bag);
  assert.match(feed(bag, '未知'), /有效的正数份量/);
  assert.equal(bag.quantity, 2);
  assert.equal(state.logs.length, 0);
  assert.match(el('feedAmountError').textContent, /有效的正数份量/);
  pass(14);

  const compatible = make('cup', 2);
  const unsupported = make('grams', 100, 'g');
  reset(bag, compatible, unsupported);
  ui.openFeedModal(bag.id, today);
  assert.equal(el('feedDeductStock').checked, true);
  el('feedDeductStock').click();
  set('feedDateInput', yesterday);
  assert.equal(el('feedDeductStock').checked, false);
  pass(17);
  set('feedDateInput', today);
  el('feedDeductStock').click();
  el('feedDeductStock').click();
  set('feedStockSelect', compatible.id);
  assert.equal(el('feedDeductStock').checked, false);
  pass(18);
  set('feedStockSelect', unsupported.id);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedDeductStock').checked, false);
  pass(19);
  feed(compatible, '1杯', { date: yesterday, deduct: false });
  assert.equal(compatible.quantity, 2);
  assert.equal(state.logs[0].deductedUnit, 0);
  assert.equal(state.stockHistory.length, 1);
  assert.equal(state.stockHistory[0].action, 'open');
  await settle();
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === 'cup').quantity, 2);
    assert.equal(s.logs[0].date, yesterday);
    assert.equal(s.stockHistory.length, 1);
  });
  pass(20);

  // 过期提醒：整批到期和只是开封的放久了分开写，单位跟商品
  const oldDate = '2020-01-01', farDate = '2099-01-01';
  for (const [extra, unit, expected] of [
    [{ expDate: oldDate }, '罐', '这批罐头已过期，不建议继续喂食'],
    [{ expDate: oldDate }, '杯', '这批湿粮已过期，不建议继续喂食'],
    [{ expDate: farDate, isOpened: true, openedDate: oldDate, openDaysLimit: 3 }, '罐', '开封的这罐已过保鲜期，不建议继续喂食'],
    [{ expDate: oldDate, isOpened: true, openedDate: oldDate, openDaysLimit: 3 }, '罐', '这批罐头已过期，不建议继续喂食'],
    [{ expDate: farDate }, '罐', null]
  ]) {
    const batch = make('expiry-text', 2, unit, extra);
    reset(batch);
    ui.openFeedModal(batch.id, today);
    assert.equal(el('feedExpiredBar').classList.contains('hidden-view'), expected === null);
    if (expected) assert.equal(el('feedExpiredText').textContent, expected);
  }

  const automaticBatch = make('auto-deduction', 2, '杯', { unit_net_weight_g: 100 });
  reset(automaticBatch);
  ui.openFeedModal(automaticBatch.id, today);
  assert.equal(el('feedDeductStock').checked, true);
  set('feedAmountInput', '25g');
  assert.equal(el('feedSplitAutoInfo').textContent, '扣25g，余200g → 175g');
  el('feedDeductStock').click();
  assert.equal(el('feedSplitAutoInfo').textContent, '仅记录喂食，库存和开封余量保持原样');
  el('feedAmountInput').dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '1/3杯');
  assert.equal(el('feedDeductStock').checked, false);
  el('feedDeductStock').click();
  set('feedAmountInput', '');
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedSplitAutoInfo').textContent, '请填写份量或选择快捷份量');
  set('feedAmountInput', '未知');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '半杯');
  assert.equal(el('feedDeductStock').checked, true);
  el('feedAutoOpen').click();
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '25g');
  assert.equal(el('feedAutoOpen').checked, true);
  assert.equal(el('feedDeductStock').checked, true);
  set('feedDateInput', yesterday);
  set('feedAmountInput', '半杯');
  assert.equal(el('feedDeductStock').checked, false);
  el('feedDeductStock').click();
  assert.equal(el('feedDeductStock').checked, true);
  set('feedAmountInput', '25g');
  assert.equal(el('feedDeductStock').checked, true);
  set('feedDateInput', today);
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(automaticBatch.openRemainFraction, 0.75);
  assert.match(el('toastEl').textContent, /已记录 auto-deduction 25g.*撤销/);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(state.logs.length, 0);
  assert.equal(automaticBatch.quantity, 2);
  assert.equal(automaticBatch.isOpened, false);
  await persisted(s => {
    assert.equal(s.logs.length, 0);
    assert.equal(s.items.find(row => row.id === automaticBatch.id).isOpened, false);
  });

  const openingMix = mixed();
  reset(openingMix);
  ui.openFeedModal(openingMix.id, yesterday);
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  set('feedFlavorSelect', 'chicken');
  const yesterdayLabel = yesterday.slice(0, 4) === today.slice(0, 4) ? yesterday.slice(5) : yesterday;
  assert.equal(el('feedAutoOpenTitle').textContent, '同时记为 ' + yesterdayLabel + ' 开封（鸡）');
  const priorYearDate = (Number(today.slice(0, 4)) - 1) + '-12-31';
  set('feedDateInput', priorYearDate);
  assert.equal(el('feedAutoOpenTitle').textContent, '同时记为 ' + priorYearDate + ' 开封（鸡）');
  set('feedDateInput', yesterday);
  assert.equal(el('feedAutoOpen').checked, true);
  set('feedAmountInput', '半杯');
  el('feedDeductStock').click();
  assert.equal(el('feedSplitAutoInfo').textContent, '扣25g，鸡余50g → 25g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(openingMix.flavors[0].openedDate, yesterday);
  assert.equal(openingMix.flavors[0].openRemainFraction, 0.5);
  assert.match(el('toastEl').textContent, /已记录.*撤销/);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(openingMix.flavors[0].openedDate, '');
  assert.equal(openingMix.flavors[0].openRemainFraction, 0);
  assert.equal(state.logs.length, 0);

  const sharedMix = mixed();
  sharedMix.purchasePackaging.seal = 'shared';
  reset(sharedMix);
  feed(sharedMix, '半杯', { flavor: 'chicken' });
  await settle();
  assert.equal(sharedMix.isOpened, true);
  assert.equal(sharedMix.openedDate, today);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(sharedMix.isOpened, false);
  assert.equal(sharedMix.openedDate, '');
  assert.equal(sharedMix.flavors[0].openRemainFraction, 0);

  const alreadyOpen = make('already-open', 2, '杯', { isOpened: true, openedDate: yesterday, openRemainFraction: 0.4 });
  reset(alreadyOpen);
  ui.openFeedModal(alreadyOpen.id, today);
  assert.ok(!el('feedReopenLink').classList.contains('hidden-view'));
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  assert.equal(el('feedReopenLink').textContent, '换新杯了？记录开封 ›');
  el('feedReopenLink').click();
  assert.match(el('toastEl').textContent, /请填写超过当前开封余量/);
  set('feedAmountInput', '半杯');
  assert.ok(!el('feedAutoOpenBox').classList.contains('hidden-view'));
  assert.equal(el('feedAutoOpenHelp').textContent, '上一杯还剩 0.4杯，将先用完再开新的');
  assert.equal(el('feedAutoOpen').disabled, false);
  assert.equal(el('feedAutoOpen').checked, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '上一杯剩 0.4杯 将用完，再开新杯扣 0.1杯');
  assert.equal(alreadyOpen.openRemainFraction, 0.4);
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(alreadyOpen.quantity, 1);
  assert.equal(alreadyOpen.openedDate, today);
  assert.ok(Math.abs(alreadyOpen.openRemainFraction - 0.9) < 1e-12);
  assert.ok(domain.validatePortionReceipt(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(alreadyOpen.quantity, 2);
  assert.equal(alreadyOpen.openedDate, yesterday);
  assert.equal(alreadyOpen.openRemainFraction, 0.4);
  const empty = make('empty-opening', 0);
  reset(empty);
  ui.openFeedModal(empty.id, today);
  assert.ok(el('feedReopenLink').classList.contains('hidden-view'));
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));

  const whole = make('whole-sealed', 3, '袋');
  reset(whole);
  ui.openFeedModal(whole.id, today);
  set('feedAmountInput', '2袋');
  el('feedAutoOpen').click();
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '将从在库扣 2 袋');
  el('feedForm').requestSubmit();
  assert.equal(whole.quantity, 3);
  assert.match(el('confirmTitle').textContent, /2袋/);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(whole.quantity, 1);
  assert.equal(whole.isOpened, false);
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.ok(domain.validatePortionReceipt(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(whole.quantity, 3);
  assert.equal(whole.isOpened, false);
  assert.equal(state.logs.length, 0);

  const wholeMix = make('whole-flavor', 4, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 },
    flavors: [{ id: 'one', name: '鸡', perPack: 3, quantity: 3 }, { id: 'two', name: '鱼', perPack: 1, quantity: 1 }]
  });
  reset(wholeMix);
  ui.openFeedModal(wholeMix.id, today);
  set('feedFlavorSelect', 'one');
  set('feedAmountInput', '2杯');
  el('feedAutoOpen').click();
  assert.equal(el('feedAutoOpen').checked, false);
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '将从【鸡】在库扣 2 杯');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(wholeMix.quantity, 2);
  assert.equal(wholeMix.flavors[0].quantity, 1);
  assert.equal(wholeMix.flavors[0].openedDate, '');
  assert.ok(domain.validateFlavorLog(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(wholeMix.quantity, 4);
  assert.equal(wholeMix.flavors[0].quantity, 3);
  assert.equal(state.logs.length, 0);
  reset(whole);
  ui.openFeedModal(whole.id, today);
  set('feedAmountInput', '4袋');
  el('feedAutoOpen').click();
  assert.match(el('feedSplitAutoInfo').textContent, /未开封库存不足/);
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  el('feedForm').requestSubmit();
  assert.equal(whole.quantity, 3);
  assert.equal(state.logs.length, 1);
  assert.equal(state.logs[0].deductedUnit, 0);
  console.log('Unified opening, whole-unit deduction and undo pass');

  for (const unit of ['罐', '盒', '包', '袋', '支', '瓶']) {
    const opened = make('unit-' + unit, 2, unit, { isOpened: true, openedDate: yesterday, openRemainFraction: 0.5 });
    reset(opened);
    ui.openFeedModal(opened.id, today);
    assert.equal(el('feedReopenLink').textContent, '换新' + unit + '了？记录开封 ›');
    assert.ok(!el('feedReopenLink').classList.contains('hidden-view'));
    assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  }
  const noLimit = make('no-open-limit', 2, '罐', { openDaysLimit: null });
  const singleDose = make('single-dose', 2, '支', { category: 'med', openDaysLimit: 30 });
  const bottledMed = make('bottled-med', 2, '瓶', { category: 'med', openDaysLimit: 30 });
  for (const candidate of [noLimit, singleDose, bottledMed]) {
    reset(candidate);
    ui.openFeedModal(candidate.id, today);
    assert.equal(el('feedAutoOpenBox').classList.contains('hidden-view'), candidate !== bottledMed);
    if (candidate === bottledMed) assert.equal(el('feedAutoOpenTitle').textContent, '同时记为今天开封');
    assert.ok(el('feedReopenLink').classList.contains('hidden-view'));
  }
  singleDose.isOpened = true;
  singleDose.openedDate = yesterday;
  singleDose.openRemainFraction = 0.5;
  reset(singleDose);
  ui.openFeedModal(singleDose.id, today);
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  assert.ok(el('feedReopenLink').classList.contains('hidden-view'));

  const weightedRollover = make('weighted-rollover', 2, '罐', {
    unit_net_weight_g: 50, isOpened: true, openedDate: yesterday, openRemainFraction: 0.5
  });
  reset(weightedRollover);
  ui.openFeedModal(weightedRollover.id, today);
  set('feedAmountInput', '50g');
  assert.equal(el('feedAutoOpenHelp').textContent, '上一罐还剩 25g，将先用完再开新的');
  assert.equal(el('feedSplitAutoInfo').textContent, '上一罐剩 25g 将用完，再开新罐扣 25g');
  el('feedDeductStock').click();
  assert.equal(el('feedAutoOpen').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  el('feedAutoOpen').click();
  el('feedDeductStock').click();
  el('feedAutoOpen').click();
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedSplitAutoInfo').textContent, /请先打开开封开关/);
  el('feedAutoOpen').click();
  el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(weightedRollover.quantity, 1);
  assert.equal(weightedRollover.openRemainFraction, 0.5);
  assert.equal(weightedRollover.openedDate, today);
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === weightedRollover.id).openRemainFraction, 0.5);
    assert.equal(s.items.find(row => row.id === weightedRollover.id).quantity, 1);
  });
  weightedRollover.portionRevision = 'changed-after-rollover';
  el('toastEl').querySelector('button').click();
  assert.match(el('toastEl').textContent, /无法安全撤销/);
  assert.equal(weightedRollover.quantity, 1);

  const rolloverMix = make('rollover-mix', 3, '杯', {
    unit_net_weight_g: 50, isOpened: true, openedDate: yesterday,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3, seal: 'shared' },
    flavors: [
      { id: 'one', name: '鸡', perPack: 2, quantity: 2, openedDate: yesterday, openRemainFraction: 0.5 },
      { id: 'two', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  reset(rolloverMix);
  ui.openFeedModal(rolloverMix.id, today);
  const flavorTexts = () => Array.from(el('feedFlavorSelect').options, option => option.textContent).slice(1);
  assert.deepEqual(flavorTexts(), ['鸡 · 余1杯 + 1/2杯', '鱼 · 余1杯'], '开着的那杯只写实际剩的，不当成一整杯');
  set('feedFlavorSelect', 'one');
  set('feedAmountInput', '75g');
  assert.equal(el('feedSplitAutoInfo').textContent, '上一杯剩 25g 将用完，再开新杯扣 50g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(rolloverMix.quantity, 1);
  assert.equal(rolloverMix.flavors[0].quantity, 0);
  assert.equal(rolloverMix.openedDate, yesterday);
  assert.equal(state.logs[0].deductedFrac, 1.5);
  assert.ok(domain.validateFlavorLog(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  const invalidRolloverBackup = (await backup());
  invalidRolloverBackup.logs[0].flavorChange.fraction = 1.2;
  assert.equal(storage.validateAndParseBackup(JSON.stringify(invalidRolloverBackup)).ok, false);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(rolloverMix.quantity, 3);
  assert.equal(rolloverMix.flavors[0].quantity, 2);
  assert.equal(rolloverMix.flavors[0].openRemainFraction, 0.5);
  assert.equal(rolloverMix.openedDate, yesterday);

  const separateMix = make('separate-rollover', 3, '杯', {
    unit_net_weight_g: 50, purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'one', name: '鸡', perPack: 2, quantity: 2, openedDate: yesterday, openRemainFraction: 0.5 },
      { id: 'two', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  reset(separateMix);
  ui.openFeedModal(separateMix.id, today);
  set('feedFlavorSelect', 'one');
  set('feedAmountInput', '50g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(separateMix.flavors[0].quantity, 1);
  assert.equal(separateMix.flavors[0].openedDate, today);
  assert.equal(separateMix.flavors[0].openRemainFraction, 0.5);
  assert.equal(separateMix.flavors[1].quantity, 1);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(separateMix.flavors[0].quantity, 2);
  assert.equal(separateMix.flavors[0].openedDate, yesterday);
  assert.equal(separateMix.flavors[0].openRemainFraction, 0.5);
  assert.equal(separateMix.flavors[1].quantity, 1);

  // 编辑时换口味：原来的退回去，从新口味里扣；删除时退的也是新口味
  const flavorState = () => json(byId('separate-rollover').flavors.map(({ quantity, openedDate, openRemainFraction }) => [quantity, openedDate || '', openRemainFraction || 0]));
  const editFlavor = async (index, flavorId, amount) => {
    ui.openEditFeedModal(state.logs[index].id);
    set('feedFlavorSelect', flavorId);
    if (amount) set('feedAmountInput', amount);
    el('feedForm').requestSubmit();
    await settle();
  };
  const beforeFeeding = flavorState();
  feed(separateMix, '25g', { flavor: 'one' });
  await settle();
  assert.deepEqual(flavorState(), [[1, '', 0], [1, '', 0]]);
  await editFlavor(0, 'two');
  assert.deepEqual(flavorState(), [beforeFeeding[0], [1, today, 0.5]]);
  assert.equal(byId('separate-rollover').quantity, 3);
  assert.deepEqual([state.logs.length, state.logs[0].flavorId, state.logs[0].flavorName, state.logs[0].deductedUnit, state.logs[0].deductedFrac], [1, 'two', '鱼', 0, 0.5]);
  assert.ok(domain.validateFlavorLog(state.logs[0]));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  // 份量一起改：按改后的扣
  await editFlavor(0, 'one', '半杯');
  assert.deepEqual(flavorState(), [[1, '', 0], [1, '', 0]]);
  await editFlavor(0, 'two', '1杯');
  assert.deepEqual(flavorState(), [beforeFeeding[0], [0, '', 0]]);
  assert.equal(byId('separate-rollover').quantity, 2);
  assert.ok(domain.revertConsumedFromLog(state.logs[0]));
  assert.deepEqual(flavorState(), beforeFeeding);
  assert.equal(byId('separate-rollover').quantity, 3);
  state.logs = [];

  // 原来那种后来又喂过：不猜，先问；取消时什么都不动，确认后只改名字
  feed(separateMix, '10g', { flavor: 'one' });
  await settle();
  feed(separateMix, '5g', { flavor: 'one' });
  await settle();
  const fedTwice = flavorState(), firstLog = json(state.logs[1]);
  await editFlavor(1, 'two');
  assert.match(el('confirmModalBackdrop').textContent, /只改口味，库存不动？.*「鸡」后来又喂过或改过/);
  assert.deepEqual([flavorState(), json(state.logs[1])], [fedTwice, firstLog]);
  el('confirmOkBtn').click();
  await settle();
  assert.deepEqual(flavorState(), fedTwice);
  assert.deepEqual([state.logs[1].flavorName, state.logs[1].deductedFrac, state.logs[1].flavorChange], ['鱼', 0, undefined]);
  assert.ok(domain.validateFlavorLog(state.logs[1]));
  // 新口味不够扣
  ui.closeFeedModal();
  state.logs = [];
  separateMix.flavors[0].openRemainFraction = 0.5;
  separateMix.flavors[0].openedDate = today;
  separateMix.flavors[1].openRemainFraction = 0.2;
  separateMix.flavors[1].openedDate = today;
  feed(separateMix, '半杯', { flavor: 'one' });
  await settle();
  const notEnough = flavorState();
  await editFlavor(0, 'two');
  assert.match(el('confirmModalBackdrop').textContent, /「鱼」剩下的不够扣这次的份量/);
  assert.deepEqual(flavorState(), notEnough);
  el('confirmCancelBtn').click();
  await settle();
  assert.equal(state.logs[0].flavorName, '鸡');
  ui.closeFeedModal();

  const shortage = make('rollover-shortage', 1, '包', {
    isOpened: true, openedDate: yesterday, openRemainFraction: 0.25
  });
  reset(shortage);
  ui.openFeedModal(shortage.id, today);
  set('feedAmountInput', '半包');
  assert.equal(el('feedAutoOpen').disabled, true);
  assert.match(el('feedAutoOpenHelp').textContent, /没有足够的新包.*补充库存/);
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedSplitAutoInfo').textContent, /没有足够的新包/);
  set('feedAmountInput', '1/4包');
  assert.equal(el('feedDeductStock').disabled, false);
  assert.equal(el('feedDeductStock').checked, true);
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'));
  set('feedAmountInput', '无法换算');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedDeductStock').checked, false);
  console.log('Opening eligibility and rollover plan pass');

  const strip = make('stick-conversion', 1, '盒', {
    category: 'treat', subtype: '猫条／肉泥条', feedUsageUnit: '支', feedUsagePerItem: 6
  });
  reset(strip);
  ui.openFeedModal(strip.id, today);
  assert.deepEqual(Array.from(el('feedPortionChips').querySelectorAll('[data-configured-portion]'), b => b.textContent),
    ['半支', '1支']);
  assert.equal(el('feedAmountInput').value, '1支');
  set('feedAmountInput', '半支');
  assert.equal(el('feedDeductStock').checked, true);
  assert.match(el('feedSplitAutoInfo').textContent, /半支（约0\.08盒）/);
  el('feedForm').requestSubmit();
  await settle();
  assert.ok(Math.abs(strip.openRemainFraction - 11 / 12) < 1e-12);
  assert.equal(state.logs[0].productFeedUsageUnit, '支');
  assert.equal(state.logs[0].productFeedUsagePerItem, 6);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(strip.quantity, 1);
  assert.equal(strip.isOpened, false);

  const stripUnknown = make('stick-unknown', 1, '盒', { category: 'treat', subtype: '猫条／肉泥条' });
  reset(stripUnknown);
  ui.openFeedModal(stripUnknown.id, today);
  assert.equal(el('feedAmountInput').value, '1支');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedSplitAutoInfo').textContent, '吃完一盒时再扣库存');
  assert.equal(el('feedAmountHint').textContent, '', '同一件事只写一次');
  el('feedForm').requestSubmit();
  assert.equal(stripUnknown.quantity, 1);
  assert.equal(state.logs[0].deductedFrac, 0);

  const sixSticks = make('six-sticks', 6, '支', {
    category: 'treat', subtype: '猫条／肉泥条',
    purchasePackaging: { count: 1, outerUnit: '盒', size: 6 }
  });
  reset(sixSticks);
  ui.openFeedModal(sixSticks.id, today);
  assert.equal(el('feedAmountInput').value, '1支');
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(sixSticks.quantity, 5);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(sixSticks.quantity, 6);

  const mixedSticks = make('mixed-sticks', 8, '支', {
    category: 'treat', unit_net_weight_g: 14, openDaysLimit: 3,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 8 },
    flavors: ['鸡肉', '鱼肉', '牛肉', '兔肉'].map((name, i) => ({
      id: 'stick-' + i, name, perPack: 2, quantity: 2
    }))
  });
  reset(mixedSticks);
  ui.openFeedModal(mixedSticks.id, today);
  assert.equal(el('feedSplitAutoInfo').textContent, '请先选择实际喂食的口味');
  set('feedFlavorSelect', 'stick-0');
  assert.equal(el('feedAmountInput').value, '1支');
  assert.equal(el('feedAmountInput').placeholder, '例如：半支、1支、2支');
  assert.equal(el('feedSplitHintTag').textContent, '剩余 1支约14g（100%）');
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedDeductStock').disabled, false);
  const stickChips = () => Array.from(el('feedPortionChips').querySelectorAll('[data-configured-portion]'));
  assert.deepEqual(stickChips().map(b => b.textContent), ['半支', '1支', '2支']);
  assert.equal(stickChips()[1].getAttribute('aria-pressed'), 'true');
  assert.equal(el('discardFlavorBtn'), null);
  assert.deepEqual(Array.from(el('feedFlavorPal').options, option => option.textContent),
    ['未评价', '😍 超爱吃', '😋 正常吃', '😐 需哄吃', '😣 不爱吃']);
  el('feedDeductStock').click();
  assert.equal(el('feedDeductStock').checked, false);
  set('feedFlavorSelect', 'stick-1');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedFlavorSelect', 'stick-0');
  el('feedDeductStock').click();
  set('feedAmountInput', '');
  el('feedForm').requestSubmit();
  assert.equal(el('feedAmountInput').getAttribute('aria-invalid'), 'true');
  assert.match(el('feedAmountError').textContent, /请填写/);
  set('feedAmountInput', '50g');
  assert.equal(el('feedAmountInput').checkValidity(), false);
  assert.match(el('feedAmountError').textContent, /超过单件容量/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 0);
  set('feedAmountInput', '7g');
  assert.equal(el('feedAmountInput').checkValidity(), true);
  assert.equal(stickChips()[0].getAttribute('aria-pressed'), 'true');
  assert.equal(el('feedDeductStock').checked, true);
  mixedSticks.unit_net_weight_g = null;
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedSplitHintTag').textContent, '剩余 1支（100%）');
  assert.equal(el('feedAmountInput').checkValidity(), true);
  assert.match(el('feedAmountHint').textContent, /无法换算库存扣减量/);
  mixedSticks.unit_net_weight_g = 14;
  stickChips()[2].click();
  assert.equal(el('feedAmountInput').value, '2支');
  assert.equal(stickChips()[2].getAttribute('aria-pressed'), 'true');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(mixedSticks.quantity, 6);
  assert.equal(mixedSticks.flavors[0].quantity, 0);
  assert.equal(mixedSticks.flavors[0].openedDate, '');
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(mixedSticks.quantity, 8);
  assert.equal(mixedSticks.flavors[0].quantity, 2);
  assert.equal(mixedSticks.flavors[0].openedDate, '');
  mixedSticks.flavors[0].openedDate = yesterday;
  mixedSticks.flavors[0].openRemainFraction = 0.5;
  ui.openFeedModal(mixedSticks.id, today);
  set('feedFlavorSelect', 'stick-0');
  assert.equal(el('feedAmountInput').value, '1/2支');
  assert.equal(el('feedSplitHintTag').textContent, '剩余 0.5支约7g（50%）');
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedFlavorSelect').selectedOptions[0].textContent, '鸡肉 · 余1.5支');
  assert.equal(stickChips()[2].disabled, true);
  set('feedAmountInput', '半支');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(mixedSticks.quantity, 7);
  assert.equal(mixedSticks.flavors[0].quantity, 1);
  ui.openFeedModal(mixedSticks.id, today);
  set('feedFlavorSelect', 'stick-0');
  assert.equal(stickChips()[2].disabled, true);
  assert.equal(el('feedSplitHintTag').textContent, '剩余 1支约14g（100%）');
  ui.openFeedModal(mixedSticks.id, yesterday);
  set('feedFlavorSelect', 'stick-0');
  assert.equal(el('feedAmountInput').value, '1支');
  assert.equal(el('feedDeductStock').checked, false);
  ui.closeFeedModal();

  const wholeSticks = make('whole-stick-serving', 3, '支', { category: 'treat', unit_net_weight_g: 14 });
  reset(wholeSticks);
  ui.openFeedModal(wholeSticks.id, today);
  set('feedAmountInput', '2支');
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(wholeSticks.quantity, 1);
  assert.equal(wholeSticks.isOpened, false);
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(wholeSticks.quantity, 3);

  // 日用品：先填的日期，不会因为再填品牌、品名或类型被清空
  for (const [mode, field, date] of [['production', 'fieldProdDate', yesterday], ['expiry', 'fieldExpDate', '2028-01-01']]) {
    reset();
    ui.openAddModal();
    el('modalCatSelector').querySelector('[data-form-cat="supplies"]').click();
    el('stockDateMode').querySelector('[data-stock-date="' + mode + '"]').click();
    set(field, date);
    set('fieldBrand', '测试牌');
    set('fieldName', '湿巾');
    set('fieldSubtype', '清洁用品');
    assert.equal(el(field).value, date);
    ui.closeItemModal();
  }

  // 没填保质期时，生产日期和到期日期可以都填
  reset();
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="supplies"]').click();
  set('fieldProdDate', yesterday);
  el('stockDateMode').querySelector('[data-stock-date="expiry"]').click();
  set('fieldExpDate', '2028-01-01');
  assert.deepEqual([el('fieldProdDate').value, el('fieldExpDate').value], [yesterday, '2028-01-01']);
  assert.match(el('stockDerivedValue').textContent, new RegExp(yesterday));
  set('fieldBrand', '测试牌');
  set('fieldName', '湿巾');
  set('fieldNetWeight', '80');
  el('itemForm').requestSubmit();
  assert.deepEqual([state.items[0].prodDate, state.items[0].expDate], [yesterday, '2028-01-01']);
  // 推算出来的日期仍然跟着保质期走
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="dry"]').click();
  set('fieldProdDate', yesterday);
  assert.ok(el('fieldExpDate').value);
  el('fieldShelfValue').value = '';
  el('fieldShelfValue').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldExpDate').value, '');
  ui.closeItemModal();

  // 按克喂完开着的半罐：85 克的一半是 42.5 克，页面写约 43g，填 43 就是喂完
  const halfCan = make('half-can', 2, '罐', { unit_net_weight_g: 85, openDaysLimit: 3, isOpened: true, openedDate: today, openRemainFraction: 0.5 });
  reset(halfCan);
  state.logs = [];
  ui.openFeedModal(halfCan.id, today);
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').click();
  assert.equal(el('feedAmountInput').value, '43');
  assert.ok(el('feedAutoOpenBox').classList.contains('hidden-view'), '不提示再开一罐');
  assert.match(el('feedSplitAutoInfo').textContent, /扣43g，余128g → 85g/);
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
  assert.equal(halfCan.quantity, 1);
  assert.equal(halfCan.isOpened, false);
  ui.openFeedModal(halfCan.id, today);
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="can"]').click();
  ui.closeFeedModal();

  // 湿粮用途开关：主食 | 零食
  reset();
  ui.openAddModal();
  const usageBar = el('stockUsageMode');
  const presetWeights = () => Array.from(el('stockWeightPresetOptions').querySelectorAll('[data-preset-weight]'), b => Number(b.dataset.presetWeight));
  el('modalCatSelector').querySelector('[data-form-cat="dry"]').click();
  assert.equal(usageBar.classList.contains('hidden-view'), true, 'usage switch is hidden outside 湿粮');
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  assert.equal(usageBar.classList.contains('hidden-view'), false, 'usage switch shows for 湿粮');
  assert.equal(usageBar.closest('.stock-form-card-head').querySelector('#stockSectionInfoTitle').textContent, '商品信息');
  assert.equal(usageBar.querySelector('[aria-pressed="true"]').dataset.stockUsage, 'main', 'defaults to 主食');
  assert.deepEqual(presetWeights(), [40, 50, 85, 100, 170]);
  set('fieldSubtype', '餐盒');
  assert.deepEqual(presetWeights(), [40, 50, 85, 100]);
  set('fieldSubtype', '餐包');
  assert.deepEqual(presetWeights(), [40, 50, 85]);
  set('fieldSubtype', '罐头');
  assert.deepEqual(presetWeights(), [50, 85, 100, 170]);
  set('fieldBrand', '测试牌');
  set('fieldName', '零食罐用途');
  set('fieldNetWeight', '70');
  usageBar.querySelector('[data-stock-usage="snack"]').click();
  assert.deepEqual(presetWeights(), [70, 85]);
  assert.equal(el('fieldBrand').value, '测试牌');
  assert.equal(el('fieldName').value, '零食罐用途');
  assert.equal(el('fieldNetWeight').value, '70', 'filled values are kept when switching usage');
  assert.equal(el('stockWeightPresetOptions').querySelector('[aria-pressed="true"]').dataset.presetWeight, '70');
  usageBar.querySelector('[data-stock-usage="main"]').click();
  assert.deepEqual(presetWeights(), [50, 85, 100, 170]);
  usageBar.querySelector('[data-stock-usage="snack"]').click();
  set('fieldUnit', '罐');
  set('fieldNetWeight', '70');
  set('fieldQty', '2');
  set('fieldProdDate', today);
  el('itemForm').requestSubmit();
  await settle();
  const snackCan = state.items.find(row => row.name === '零食罐用途');
  assert.ok(snackCan, 'the snack can is saved');
  assert.equal(snackCan.usage, 'snack');
  ui.openEditModal(snackCan.id);
  assert.equal(el('stockUsageMode').classList.contains('hidden-view'), false);
  assert.equal(el('stockUsageMode').querySelector('[aria-pressed="true"]').dataset.stockUsage, 'snack', 'usage survives reopening');
  ui.closeItemModal();
  ui.openAddModal();
  assert.equal(el('stockUsageMode').querySelector('[aria-pressed="true"]').dataset.stockUsage, 'main', 'a new item starts as 主食');
  ui.closeItemModal();
  const migratedWet = domain.sanitizeItem({ id: 'legacy-wet', category: 'can', brand: 'a', name: 'b', quantity: 1, unit: '罐' }, 0);
  assert.equal(migratedWet.usage, 'main', 'existing wet food migrates to 主食');
  assert.equal(domain.sanitizeItem({ id: 'dry-x', category: 'dry', usage: 'snack', brand: 'a', name: 'b', quantity: 1, unit: '袋' }, 0).usage, undefined);

  reset();
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="treat"]').click();
  set('fieldSubtype', '猫条');
  set('fieldBrand', '测试牌');
  set('fieldName', '无克重猫条');
  set('fieldUnit', '支');
  set('fieldQty', '2');
  set('fieldProdDate', today);
  assert.equal(el('fieldNetWeight').required, false);
  assert.equal(el('fieldNetWeight').value, '');
  el('itemForm').requestSubmit();
  await settle();
  assert.ok(state.items.some(row => row.name === '无克重猫条' && row.quantity === 2));
  assert.equal(state.items.find(row => row.name === '无克重猫条').unit_net_weight_g, null);
  ui.openFeedModal(state.items.find(row => row.name === '无克重猫条').id, today);
  assert.equal(el('feedAmountInput').value, '1支');
  ui.closeFeedModal();

  const powdered = make('powdered', 1, '瓶', { category: 'supp', subtype: '粉剂',
    feedUsageUnit: '勺', feedUsagePerItem: 30 });
  reset(powdered);
  ui.openFeedModal(powdered.id, today);
  assert.equal(el('feedAmountInput').value, '');
  assert.equal(Array.from(el('feedPortionChips').querySelectorAll('[data-package-portion]'))
    .filter(b => !b.classList.contains('hidden-view')).length, 0);
  set('feedAmountInput', '1勺');
  el('feedDeductStock').click();
  assert.equal(el('feedDeductStock').checked, true);
  el('feedForm').requestSubmit();
  await settle();
  assert.ok(Math.abs(powdered.openRemainFraction - 29 / 30) < 1e-12);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(powdered.isOpened, false);

  const flavorHistoryItem = mixed();
  reset(flavorHistoryItem);
  state.logs = [
    domain.sanitizeLog({ id: 'flavor-a', date: today, itemId: flavorHistoryItem.id, category: 'can',
      brand: flavorHistoryItem.brand, name: flavorHistoryItem.name, flavorId: 'chicken', flavorName: '鸡', amount: '半杯' }),
    domain.sanitizeLog({ id: 'flavor-b', date: yesterday, itemId: flavorHistoryItem.id, category: 'can',
      brand: flavorHistoryItem.brand, name: flavorHistoryItem.name, flavorId: 'fish', flavorName: '鱼', amount: '1杯' })
  ];
  ui.openFeedModal(flavorHistoryItem.id, today);
  assert.ok(el('chipLastPortion').classList.contains('hidden-view'));
  set('feedFlavorSelect', 'fish');
  assert.equal(el('chipLastPortion').dataset.portion, '1杯');
  set('feedFlavorSelect', 'chicken');
  assert.equal(el('chipLastPortion').dataset.portion, '半杯');

  const tube = make('single-use-tube', 1, '支', { category: 'med' });
  reset(tube);
  ui.openFeedModal(tube.id, today);
  assert.equal(el('feedAmountInput').placeholder, '例如：1/2支、1支');
  const tubeChips = () => Array.from(el('feedPortionChips').querySelectorAll('[data-portion]'))
    .filter(b => !b.classList.contains('hidden-view'));
  assert.deepEqual(tubeChips().map(b => b.textContent), ['1/2支', '1支', '2支']);
  tubeChips()[0].click();
  assert.equal(el('feedAmountInput').value, '1/2支');
  tubeChips()[2].click();
  assert.equal(el('feedAmountInput').value, '2支');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedCareDeductHelp').textContent, /库存不足/);
  ui.closeFeedModal();

  const twoDoseTube = make('two-dose-tube', 3, '支', { category: 'med' });
  reset(twoDoseTube);
  ui.openFeedModal(twoDoseTube.id, today);
  tubeChips()[2].click();
  assert.equal(el('feedDeductStock').checked, true);
  assert.equal(el('feedMedicationUsageMode').value, 'single', '没开封的整支一次用完，先选好单次');
  assert.match(el('feedUsageModeNote').textContent, /一次用完/);
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(twoDoseTube.quantity, 1);
  assert.equal(state.logs[0].deductedUnit, 2);
  assert.equal(state.logs[0].medicationUsageMode, 'single');
  assert.equal(byId('empty_' + twoDoseTube.id).medicationUsageEvents[0].quantity, 2);
  assert.equal(byId('empty_' + twoDoseTube.id).medicationUsageEvents[0].mode, 'single');
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(twoDoseTube.quantity, 3);
  assert.equal(twoDoseTube.medicationUsageEvents.length, 0);

  const wetOther = make('wet-other', 1, '罐', { subtype: '其他' });
  reset(wetOther);
  ui.openEditModal(wetOther.id);
  assert.equal(el('fieldSubtype').value, '其他');
  assert.equal(el('fieldUnit').disabled, false);
  ui.openRestockModal(wetOther);
  assert.equal(el('fieldSubtype').value, '其他');
  ui.closeItemModal();

  const customType = make('custom-kind', 2, '盒', { category: 'med' });
  reset(customType);
  ui.openEditModal(customType.id);
  set('fieldSubtype', '__custom__');
  set('fieldSubtypeCustom', '肉粒');
  set('fieldUsageUnit', '粒');
  set('fieldUsagePerItem', '20');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(customType.id).subtype, '肉粒');
  assert.equal(byId(customType.id).feedUsageUnit, '粒');
  assert.equal(byId(customType.id).feedUsagePerItem, 20);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  ui.openEditModal(customType.id);
  assert.equal(el('fieldSubtype').value, '__custom__');
  assert.equal(el('fieldSubtypeCustom').value, '肉粒');
  assert.equal(el('fieldUsagePerItem').value, '20');
  ui.openRestockModal(byId(customType.id));
  assert.equal(el('fieldSubtypeCustom').value, '肉粒');
  assert.equal(el('fieldUsagePerItem').value, '20');
  ui.closeItemModal();
  const invalidUnits = (await backup());
  invalidUnits.items[0].feedUsagePerItem = -1;
  assert.equal(storage.validateAndParseBackup(JSON.stringify(invalidUnits)).ok, false);
  console.log('Food forms, usage conversion and legacy stock pass');

  reset();
  ui.openAddModal();
  const expectedForms = {
    freeze: ['主食冻干', '零食冻干', '冻干粉末'],
    can: ['罐头', '餐盒', '餐包'],
    treat: ['猫条', '肉干', '饼干', '洁齿', '奶制品', '其他'],
    supp: ['粉剂', '膏剂', '液体', '片剂', '胶囊'],
    med: ['片剂', '胶囊', '膏剂', '滴剂/液体', '自定义…'],
    supplies: ['猫砂', '清洁用品', '一次性用品', '配件耗材']
  };
  assert.ok(el('itemSubtypeWrap').classList.contains('hidden-view'));
  for (const [category, expected] of Object.entries(expectedForms)) {
    el('modalCatSelector').querySelector('[data-form-cat="' + category + '"]').click();
    assert.deepEqual(Array.from(el('fieldSubtype').options).slice(1).map(option => option.textContent), expected);
  }
  ui.closeItemModal();
  const oldDry = make('old-dry-form', 1, '袋', { category: 'dry', subtype: '其他主食', unit_net_weight_g: 1000 });
  reset(oldDry);
  ui.openEditModal(oldDry.id);
  assert.ok(el('itemSubtypeWrap').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(oldDry.id).subtype, '其他主食');
  ui.openRestockModal(byId(oldDry.id));
  assert.equal(el('fieldSubtype').value, '其他主食');
  ui.closeItemModal();

  const pickerFirst = make('picker-first', 4, '杯', { name: '同名湿粮', unit_net_weight_g: 50, expDate: yesterday });
  const pickerRecent = make('picker-recent', 2, '杯', {
    name: '同名湿粮', unit_net_weight_g: 100, isOpened: true, openedDate: today, expDate: utils.shiftDaysFromToday(1)
  });
  const pickerArchived = make('picker-archived', 0, '杯', { name: '同名湿粮', sourceBatchId: pickerFirst.id, unit_net_weight_g: 50 });
  const pickerTreat = make('picker-treat', 8, '支', {
    category: 'treat', brand: 'Quick Cat', name: '猫条',
    purchasePackaging: { count: 1, outerUnit: '盒', size: 8 },
    flavors: [
      { id: 'picker-tuna', name: '金枪鱼', quantity: 4, perPack: 4 },
      { id: 'picker-chicken', name: '鸡肉', quantity: 4, perPack: 4 }
    ]
  });
  reset(pickerFirst, pickerRecent, pickerArchived, pickerTreat);
  state.logs = [
    { id: 'picker-old', itemId: pickerFirst.id, date: today, time: '10:00', category: 'can', amount: '半杯' },
    { id: 'picker-recent-log', itemId: pickerRecent.id, date: today, time: '14:00', category: 'can', amount: '半杯' },
    { id: 'picker-archived-log', itemId: pickerArchived.id, date: today, time: '23:20', category: 'can', amount: '半杯' }
  ];
  const realCurrentMealSlot = utils.getCurrentMealSlot;
  utils.getCurrentMealSlot = () => 'late_night';
  try {
    ui.openFeedModal('', today);
    assert.equal(el('feedItemId').value, pickerRecent.id);
    assert.equal(el('feedStockSelect').value, pickerRecent.id);
    assert.match(el('feedStockSelection').textContent, /100g\/杯 · 余2杯已开封临期/);
    assert.equal(el('feedMealSelection').textContent, '夜宵');
    assert.equal(el('feedModalTitle').textContent, '记录喂食');
    const pickerRow = id => el('feedStockResults').querySelector('[data-feed-stock-id="' + id + '"]');
    assert.equal(pickerRow(pickerRecent.id).getAttribute('aria-pressed'), 'true');
    assert.match(pickerRow(pickerRecent.id).title, /100g/);
    assert.match(pickerRow(pickerFirst.id).title, /50g/);
    assert.match(pickerRow(pickerRecent.id).textContent, /100g\/杯/, '一件多重写在余量前面');
    assert.doesNotMatch(pickerRow(pickerRecent.id).textContent, /到期/);
    assert.equal(pickerRow(pickerFirst.id).querySelector('.feed-batch-status--danger').textContent, '已过期');
    assert.deepEqual(Array.from(el('feedPortionChips').querySelectorAll('[data-package-portion]:not(.hidden-view)'),
      button => button.textContent), ['1/4杯', '1/3杯', '半杯', '1杯']);
    assert.equal(el('feedStockSearchStatus').textContent, '3 个在库批次');
    assert.equal(pickerRow(pickerArchived.id), null);
    const searchBatches = text => {
      el('feedStockSearch').value = text;
      el('feedStockSearch').dispatchEvent(new w.Event('input', { bubbles: true }));
      return Array.from(el('feedStockResults').querySelectorAll('[data-feed-stock-search]:not([hidden])'),
        button => button.dataset.feedStockId);
    };
    assert.deepEqual(searchBatches('qUiCk'), [pickerTreat.id]);
    assert.deepEqual(searchBatches('金枪鱼'), [pickerTreat.id]);
    assert.deepEqual(searchBatches('100g'), [pickerRecent.id]);
    assert.deepEqual(searchBatches('<不存在>'), []);
    assert.match(el('feedStockSearchStatus').textContent, /暂无匹配/);
    assert.ok(!el('feedStockManualChoices').querySelector('[data-feed-stock-id="__unstocked__"]').hidden);
    assert.deepEqual(searchBatches(''), [pickerFirst.id, pickerRecent.id, pickerTreat.id]);
    pickerRow(pickerTreat.id).click();
    assert.equal(el('feedMealSlot').value, 'snack');
    assert.equal(el('feedStockPicker').open, false);
    assert.equal(el('feedFlavorSelect').checkValidity(), false);
    set('feedFlavorSelect', 'picker-tuna');
    assert.equal(el('feedFlavorSelect').checkValidity(), true);
    pickerRow(pickerRecent.id).click();
    assert.equal(el('feedFlavorSelect').required, false);
    assert.equal(el('feedMealSlot').value, 'late_night');
    el('feedMealChoices').querySelector('[data-meal-slot="lunch"]').click();
    pickerRow(pickerTreat.id).click();
    assert.equal(el('feedMealSlot').value, 'lunch');
    ui.closeFeedModal();
    ui.openFeedModal(pickerArchived.id, today);
    assert.match(el('feedStockSelection').textContent, /已核销/);
    assert.equal(el('feedStockSelect').value, pickerArchived.id);
    assert.equal(pickerRow(pickerArchived.id), null);
    assert.ok(el('feedStockSelect').selectedOptions[0].hidden);
    assert.deepEqual(searchBatches('50g'), [pickerFirst.id]);
    ui.closeFeedModal();
    state.logs = [{ id: 'picker-historical', itemId: pickerArchived.id, date: yesterday, category: 'can',
      brand: pickerArchived.brand, name: '同名湿粮', mealSlot: 'dinner', amount: '半杯' }];
    ui.openEditFeedModal('picker-historical');
    assert.equal(el('feedItemId').value, pickerArchived.id);
    assert.equal(el('feedStockSelect').value, pickerArchived.id);
    assert.equal(pickerRow(pickerArchived.id), null);
    assert.equal(el('feedStockResults').querySelector('.feed-stock-archive-group'), null);
    set('feedAmountInput', '1/4杯');
    el('feedForm').requestSubmit();
    await settle();
    assert.equal(state.logs[0].itemId, pickerArchived.id);
    assert.equal(state.logs[0].amount, '1/4杯');
    ui.closeFeedModal();
    reset(pickerArchived);
    ui.openFeedModal('', today);
    assert.equal(el('feedItemId').value, '');
    assert.ok(!el('feedReturnToStock').closest('[data-feed-manual]').classList.contains('hidden-view'));
    el('feedReturnToStock').click();
    assert.equal(el('feedStockPicker').open, true, '「改选仓库商品」会展开批次列表');
    assert.equal(el('feedStockResults').querySelector('.feed-stock-archive-group'), null);
    assert.deepEqual(searchBatches('同名湿粮'), []);
    searchBatches('');
    assert.equal(el('feedStockSearchStatus').textContent, '暂无在库批次');
    ui.closeFeedModal();
  } finally {
    utils.getCurrentMealSlot = realCurrentMealSlot;
  }
  console.log('Feeding batch defaults, status, search and meal recommendations pass');

  const existingFood = make('self-feed-stock', 2);
  reset(existingFood);
  ui.openFeedModal('', today, false, false, true);
  el('feedStockChoices').querySelector('[data-feed-stock-id="__unstocked__"]').click();
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedCategorySelect').value, 'can');
  assert.equal(el('feedBrandInput').required, false);
  assert.ok(el('feedManualBrandField').classList.contains('hidden-view'));
  assert.equal(Array.from(el('feedPortionChips').querySelectorAll('[data-package-portion]'))
    .filter(button => !button.classList.contains('hidden-view')).length, 0);
  set('feedNameInput', '自制鸡肉鲜食');
  set('feedAmountInput', '40g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.items.length, 1);
  assert.equal(existingFood.quantity, 2);
  assert.equal(state.logs[0].itemId, '');
  assert.equal(state.logs[0].unstocked, true);
  assert.equal(state.logs[0].brand, '');
  assert.equal(state.logs[0].name, '自制鸡肉鲜食');
  assert.equal(state.logs[0].deductedFrac, 0);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await persisted(s => {
    assert.equal(s.logs[0].unstocked, true);
    assert.equal(s.logs[0].brand, '');
    assert.equal(s.items.length, 1);
  });
  ui.openEditFeedModal(state.logs[0].id);
  assert.equal(el('feedManualTitle').textContent, '记录自制 / 无品牌食物');
  assert.equal(el('feedBrandInput').required, false);
  set('feedAmountInput', '50g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs[0].amount, '50g');
  assert.equal(state.items.length, 1);
  console.log('Category forms and unstocked feeding pass');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
