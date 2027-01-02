// 库存测试：功效、丢弃、照片、保质期和份量。单独跑：node tests/stock/records.cjs
const assert = require('node:assert/strict');
const { setup, json, itemPhotos } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, toastHistory, settle, waitForToast, today, yesterday, el, set, make, mixed, reset, renderEveryTab, save,
    waitForWritable, backup, restore, byId, persisted
  } = await setup();
  const originalOpen = storage.openIDB;
  const texts = id => Array.from(el(id).querySelectorAll('button'), button => button.textContent);
  const card = id => w.document.querySelector('[data-action="item-history"][data-id="' + id + '"]').closest('article');
  const keys = w.MeowPantry.STORAGE_KEYS;
  const originalSetItem = w.Storage.prototype.setItem;
  const testPhoto = content => 'data:image/jpeg;base64,' + Buffer.from(content).toString('base64');
  const log = (id, properties) => domain.sanitizeLog({ id, date: today, ...properties });

  const effectA = make('effect-a', 3, '杯', {
    name: '混合餐', unit_net_weight_g: 50, effectTags: ['肠胃', '自定义营养'],
    isOpened: true, openedDate: today, openRemainFraction: 0.5,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 }
  });
  const effectB = make('effect-b', 2, '杯', {
    name: '混合餐', unit_net_weight_g: 50, effectTags: ['美毛']
  });
  const effectUnknown = make('effect-unknown', 1, '瓶', {
    category: 'supp', name: '营养粉', effectTags: ['肠胃'], isOpened: true, openedDate: today
  });
  reset(effectA, effectB, effectUnknown, make('effect-archived', 0, '瓶', { effectTags: ['仅归档'] }));
  ui.switchTab('stats');
  assert.equal(el('effectReserveCount').textContent, '3 种 · 点徽章看商品');
  const effectButton = name => Array.from(el('effectReserveGrid').querySelectorAll('button'))
    .find(button => button.dataset.effectReserve === name);
  assert.equal(effectButton('仅归档'), undefined);
  assert.equal(effectButton('肠胃').querySelector('.eb-count').textContent, '2');
  assert.equal(effectButton('美毛').querySelector('.eb-count').textContent, '1');
  assert.deepEqual(Array.from(el('effectReserveGrid').querySelectorAll('button'), button => button.dataset.effectReserve), ['肠胃', '美毛', '自定义营养']);
  assert.ok(el('effectReserveList').hidden);
  assert.equal(el('effectReserveHint'), null);
  assert.ok(Array.from(el('effectReserveGrid').querySelectorAll('button')).every(button => button.getAttribute('aria-pressed') === 'false'));
  effectButton('肠胃').click();
  assert.ok(!el('effectReserveList').hidden);
  assert.equal(effectButton('肠胃').getAttribute('aria-pressed'), 'true');
  assert.match(el('effectReserveList').textContent, /混合餐.*4\.5杯/);
  assert.match(el('effectReserveList').textContent, /开封余量未记录，按整件估算/);
  el('effectReserveList').querySelector('[data-effect-product="effect-a"]').click();
  assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
  assert.match(el('pantryDetailBody').textContent, /混合餐/);
  ui.closePantryDetail();
  effectButton('美毛').click();
  assert.equal(effectButton('肠胃').getAttribute('aria-pressed'), 'false');
  assert.equal(el('effectReserveList').querySelectorAll('.effect-product').length, 1);
  assert.match(el('effectReserveList').textContent, /4\.5杯/);
  assert.match(el('effectReserveList').querySelector('.effect-list-head').textContent, /美毛.*共 1款/);
  assert.equal(Array.from(el('effectReserveGrid').querySelectorAll('[aria-pressed="true"]')).length, 1);
  effectButton('美毛').click();
  assert.equal(effectButton('美毛').getAttribute('aria-pressed'), 'false');
  assert.ok(el('effectReserveList').hidden);
  effectButton('美毛').click();
  effectA.quantity = 0;
  effectB.quantity = 0;
  renderEveryTab();
  assert.equal(effectButton('美毛'), undefined);
  assert.equal(effectButton('肠胃').querySelector('.eb-count').textContent, '1');
  assert.equal(effectButton('肠胃').getAttribute('aria-pressed'), 'false');
  assert.ok(el('effectReserveList').hidden);

  reset(make('effect-colors', 1, '袋', { category: 'dry',
    effectTags: ['日常营养', '排毛', '体内驱虫', '美毛', '补水', '泌尿', '清新口气', '自定义一'] }));
  const colorTags = ['日常营养', '排毛', '体内驱虫', '美毛', '补水', '泌尿', '清新口气', '自定义一'];
  const badgeVar = (tag, name) => effectButton(tag).querySelector('.effect-badge').style.getPropertyValue(name);
  const colorsBefore = colorTags.map(tag => badgeVar(tag, '--eff-bg'));
  assert.equal(new Set(colorsBefore.slice(0, 7)).size, 7);
  const accent = badgeVar('排毛', '--eff-col');
  effectButton('排毛').click();
  assert.equal(el('effectReserveList').style.getPropertyValue('--eff-col'), accent);
  byId('effect-colors').effectTags.reverse();
  renderEveryTab();
  assert.deepEqual(colorTags.map(tag => badgeVar(tag, '--eff-bg')), colorsBefore);

  const orderedTags = ['日常营养', '排毛', '美毛', '补水', '泌尿', '清新口气', '体内驱虫', '体外驱虫', '肠胃', '自定义乙', '自定义甲'];
  reset(make('effect-order', 1, '袋', { category: 'dry', effectTags: orderedTags.slice().reverse() }));
  const renderedTags = () => Array.from(el('effectReserveGrid').querySelectorAll('button'), button => button.dataset.effectReserve);
  assert.deepEqual(renderedTags(), orderedTags);
  byId('effect-order').effectTags.reverse();
  renderEveryTab();
  assert.deepEqual(renderedTags(), orderedTags);
  for (const count of [1, 3, 5, 7]) {
    reset(...Array.from({ length: count }, (_, index) => make('effect-list-' + index, index + 1, '袋', {
      category: 'dry', name: '产品' + index, effectTags: ['日常营养']
    })));
    const list = el('effectReserveList');
    effectButton('日常营养').click();
    assert.equal(list.querySelectorAll('.effect-product').length, Math.min(count, 5));
    const all = list.querySelector('[data-effect-all]');
    assert.equal(Boolean(all), count > 5);
    if (all) {
      all.click();
      assert.equal(list.querySelectorAll('.effect-product').length, count);
      assert.match(list.querySelector('[data-effect-all]').textContent, /收起/);
      list.querySelector('[data-effect-all]').click();
      assert.equal(list.querySelectorAll('.effect-product').length, 5);
    }
    effectButton('日常营养').click();
    assert.ok(list.hidden);
  }

  const weightFeed = make('weight-feed', 1, '罐', { unit_net_weight_g: 100 });
  const weightBox = make('weight-box', 1, '杯', { unit_net_weight_g: 50 });
  const weightFreeze = make('weight-freeze', 1, '袋', {
    category: 'freeze', unit_net_weight_g: 100, feedUsageUnit: '块', feedUsagePerItem: 10
  });
  reset(weightFeed, weightBox, weightFreeze);
  const twoDaysAgo = utils.shiftDaysFromToday(-2);
  const threeDaysAgo = utils.shiftDaysFromToday(-3);
  const fourDaysAgo = utils.shiftDaysFromToday(-4);
  state.logs = [
    { id: 'dry-today', date: today, category: 'dry', name: '干粮', amount: '45克' },
    { id: 'quarter-today', date: today, category: 'can', name: '湿粮', itemId: 'weight-feed', amount: '1/4罐', productUnit: '罐', productUnitWeightGrams: 100 },
    { id: 'half-today', date: today, category: 'can', name: '湿粮', itemId: 'weight-feed', amount: '半罐', productUnit: '罐', productUnitWeightGrams: 100 },
    { id: 'dry-yesterday', date: yesterday, category: 'dry', name: '干粮', amount: '30克' },
    { id: 'finish-yesterday', date: yesterday, category: 'can', name: '湿粮', itemId: 'weight-feed', amount: '吃完', deductedUnit: 1 },
    { id: 'dry-two-days', date: twoDaysAgo, category: 'dry', name: '干粮', amount: '20克' },
    { id: 'hint-two-days', date: twoDaysAgo, category: 'can', name: '湿粮', itemId: 'weight-box', amount: '1盒 (约50g)' },
    { id: 'freeze-today', date: today, category: 'freeze', name: '冻干', itemId: 'weight-freeze', amount: '1块', productUnit: '袋', productUnitWeightGrams: 100, productFeedUsageUnit: '块', productFeedUsagePerItem: 10 },
    { id: 'freeze-two-days', date: twoDaysAgo, category: 'freeze', name: '冻干', itemId: 'weight-freeze', amount: '2块', productUnit: '袋', productUnitWeightGrams: 100, productFeedUsageUnit: '块', productFeedUsagePerItem: 10 },
    { id: 'snack-only-day', date: threeDaysAgo, category: 'treat', name: '零食', amount: '3克' },
    { id: 'freeze-unknown', date: threeDaysAgo, category: 'freeze', name: '散装冻干', amount: '2块' },
    { id: 'dry-valid-invalid-day', date: fourDaysAgo, category: 'dry', name: '干粮', amount: '40克' },
    { id: 'unknown-grams', date: fourDaysAgo, category: 'dry', name: '干粮', amount: '一把' },
    { id: 'outside-window', date: utils.shiftDaysFromToday(-30), category: 'dry', name: '干粮', amount: '100克' },
    { id: 'not-food', date: today, category: 'supp', name: '营养品', amount: '100克' }
  ].map(domain.sanitizeLog);
  assert.deepEqual(ui.getFeedingAmount(state.logs.find(log => log.id === 'finish-yesterday')).grams, 100);
  assert.deepEqual(json(ui.getFeedingAmount(state.logs.find(log => log.id === 'hint-two-days'))),
    { primary: '1盒', secondary: '约50g', grams: 50, estimated: true });
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '13');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-dry .pref-summary').textContent,
    '135g·吃4天·日均31.7g');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-can .pref-summary').textContent,
    '225g·吃3天·日均75g');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-freeze .pref-summary').textContent,
    '30g·吃3天·日均15g');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-freeze .pref-pill').textContent.slice(0, 3), '3次·');
  assert.match(el('recent30PrefBox').querySelector('.pref-card.pref-cat-freeze').textContent, /冻干.*weight-freeze/s);
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-treat .pref-summary').textContent,
    '3g·日均0.8g·按4天计');
  state.logs = state.logs.filter(log => log.category !== 'freeze');
  renderEveryTab();
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-freeze'), null);
  assert.equal(el('recent30PrefBox').querySelector('.pref-bar').children.length, 3);
  state.logs = state.logs.filter(log => log.category !== 'dry' || log.id === 'unknown-grams');
  renderEveryTab();
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-dry .pref-summary').textContent,
    '0g·吃1天');
  console.log('Effect reserve and feeding weight summaries pass');

  state.statsScopeFilter = 'all';
  state.brandScopeFilter = 'all';
  const expiredFlavor = make('discard-mixed', 4, '杯', {
    unit_net_weight_g: 50, openDaysLimit: 2,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 },
    flavors: [
      { id: 'old', name: '旧口味', perPack: 3, quantity: 3, openedDate: utils.shiftDaysFromToday(-5), openRemainFraction: 0.5 },
      { id: 'fresh', name: '新口味', perPack: 1, quantity: 1, openedDate: today, openRemainFraction: 0.5 }
    ]
  });
  reset(expiredFlavor);
  assert.match(el('dailyQuickFeedBox').textContent, /快捷喂食/);
  const forecastBeforeDiscard = w.MeowPantry.Forecast.compute(state.items, state.stockHistory, state.settings.dailyFeedGrams, today).can;
  assert.equal(el('priorityFeedList').querySelector('[data-discard-item]'), null);
  // 页面还没刷新、口味已经没了：不能当成「不分口味」继续丢弃
  const { flavors: mixedFlavors, isOpened: mixedOpened, openedDate: mixedDate } = byId('discard-mixed');
  Object.assign(byId('discard-mixed'), { flavors: null, isOpened: true, openedDate: utils.shiftDaysFromToday(-5) });
  el('feedingExpiredList').querySelector('[data-discard-item="discard-mixed"][data-discard-flavor="old"]').click();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.match(el('toastEl').textContent, /库存或效期已变化/);
  Object.assign(byId('discard-mixed'), { flavors: mixedFlavors, isOpened: mixedOpened, openedDate: mixedDate });
  el('feedingExpiredList').querySelector('[data-discard-item="discard-mixed"][data-discard-flavor="old"]').click();
  assert.match(el('confirmMessage').textContent, /旧口味.*已开封/);
  assert.equal(el('confirmDiscardQuantity').readOnly, true);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(expiredFlavor.quantity, 3);
  assert.equal(expiredFlavor.flavors[0].quantity, 2);
  assert.equal(expiredFlavor.flavors[0].openedDate, '');
  assert.equal(expiredFlavor.flavors[1].openedDate, today);
  assert.equal(expiredFlavor.flavors[1].openRemainFraction, 0.5);
  assert.equal(expiredFlavor.discardedCount, 1);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory[0].action, 'discard');
  assert.equal(state.stockHistory[0].note, '过期丢弃 · 口味：旧口味 · 已开封');
  const forecastAfterDiscard = w.MeowPantry.Forecast.compute(state.items, state.stockHistory, state.settings.dailyFeedGrams, today).can;
  assert.equal(forecastAfterDiscard.dailyGrams, forecastBeforeDiscard.dailyGrams);
  assert.equal(forecastAfterDiscard.grams, forecastBeforeDiscard.grams);
  assert.equal(byId('empty_discard-mixed').discardedCount, 1);
  await persisted(s => {
    assert.equal(s.items.find(row => row.id === 'discard-mixed').discardedCount, 1);
    assert.equal(s.stockHistory[0].action, 'discard');
    assert.equal(s.logs.length, 0);
  });
  const discardedBackup = (await backup());
  assert.equal(discardedBackup.items.find(row => row.id === 'discard-mixed').discardedCount, 1);
  assert.equal(discardedBackup.stockHistory[0].action, 'discard');
  assert.ok((await restore(discardedBackup)).ok);

  const expiredSealed = make('discard-sealed', 5, '罐', {
    expDate: yesterday, isOpened: true, openedDate: today, openRemainFraction: 0.5
  });
  reset(expiredSealed);
  const sealedButton = el('feedingExpiredList').querySelector('[data-discard-item="discard-sealed"][data-discard-opened="false"]');
  assert.ok(sealedButton);
  sealedButton.click();
  el('confirmDiscardQuantity').value = '3';
  el('confirmOkBtn').click();
  await settle();
  assert.equal(expiredSealed.quantity, 2);
  assert.equal(expiredSealed.isOpened, true);
  assert.equal(expiredSealed.openedDate, today);
  assert.equal(expiredSealed.openRemainFraction, 0.5);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory[0].action, 'discard');
  assert.equal(card(expiredSealed.id).querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 0罐');
  ui.openEditModal(expiredSealed.id);
  set('fieldNotes', '保留丢弃记录');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId('discard-sealed').discardedCount, 3);
  assert.equal(byId('empty_discard-sealed').discardedCount, 3);

  const sharedDiscard = make('discard-shared', 3, '杯', {
    isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3, seal: 'shared' },
    flavors: [
      { id: 'shared-a', name: '甲', perPack: 2, quantity: 2 },
      { id: 'shared-b', name: '乙', perPack: 1, quantity: 1 }
    ]
  });
  reset(sharedDiscard);
  assert.equal(el('feedingExpiredList').querySelectorAll('[data-discard-item="discard-shared"]').length, 1);
  el('feedingExpiredList').querySelector('[data-discard-item="discard-shared"]').click();
  assert.match(el('confirmMessage').textContent, /整盒丢弃.*甲 2杯、乙 1杯/);
  assert.equal(el('confirmDiscardQuantity').readOnly, true);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(sharedDiscard.quantity, 0);
  assert.deepEqual(Array.from(sharedDiscard.flavors, flavor => flavor.quantity), [0, 0]);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory[0].action, 'discard');
  assert.equal(w.MeowPantry.Stats.computeOverviewMetrics(state.items, state.logs).catStats.can.durationByUnit['杯'], undefined);

  const unopenedDiscard = make('discard-unopened', 1, '罐', { expDate: yesterday });
  reset(unopenedDiscard);
  assert.equal(domain.discardExpiredStock(unopenedDiscard, '', false, 1, today).quantity, 1);
  assert.equal(unopenedDiscard.openedDate, '');
  assert.equal(unopenedDiscard.archivedOpenedDate, '');

  const changedDiscard = make('discard-changed', 2, '罐', { expDate: yesterday });
  reset(changedDiscard);
  el('feedingExpiredList').querySelector('[data-discard-item="discard-changed"]').click();
  changedDiscard.quantity = 1;
  el('confirmOkBtn').click();
  assert.equal(changedDiscard.quantity, 1);
  assert.equal(state.stockHistory.length, 0);
  assert.match(el('toastEl').textContent, /库存已变化/);
  assert.ok(domain.discardExpiredStock(changedDiscard, '', false, 1, utils.shiftDaysFromToday(-10)).error);

  reset();
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="supp"]').click();
  set('fieldSubtype', '液体');
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  assert.ok(el('fieldNetWeightUnit').classList.contains('hidden-view'), '液体固定用 ml');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['30ml', '60ml', '100ml']);
  set('fieldBrand', '规格测试');
  set('fieldName', '磷虾油 15ml');
  set('fieldNetWeight', '15');
  assert.ok(!el('stockNameSpecHint').classList.contains('hidden-view'));
  assert.equal(el('requiredProgressText').textContent, '必填 3/4');
  assert.ok(!el('stockDateMissing').classList.contains('hidden-view'));
  set('fieldProdDate', today);
  assert.equal(el('requiredProgressText').textContent, '必填 4/4');
  el('itemForm').requestSubmit();
  await settle();
  const liquidItem = state.items.find(row => row.name === '磷虾油 15ml');
  assert.ok(liquidItem);
  assert.equal(liquidItem.unit_net_weight_g, null);
  assert.equal(liquidItem.unit_spec_value, 15);
  assert.equal(liquidItem.unit_spec_unit, '毫升');
  assert.match(utils.formatItemSpec(liquidItem), /15ml/);
  assert.notEqual(domain.getProductGroupKey(liquidItem), domain.getProductGroupKey({ ...liquidItem, unit_spec_value: 30 }));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await persisted(s => assert.equal(s.items.find(row => row.id === liquidItem.id).unit_spec_unit, '毫升'));
  ui.openEditModal(liquidItem.id);
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  assert.equal(el('fieldNetWeight').value, '15');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(liquidItem.id).unit_spec_value, 15);
  ui.openRestockModal(byId(liquidItem.id));
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  assert.equal(el('fieldNetWeight').value, '15');
  set('fieldNetWeightUnit', '克');
  assert.equal(el('fieldNetWeight').value, '');
  assert.deepEqual(texts('stockWeightPresetOptions'), [], '按克时不列毫升的规格');
  set('fieldNetWeightUnit', '毫升');
  el('stockWeightPresetOptions').querySelector('[data-preset-weight="30"]').click();
  assert.equal(el('fieldNetWeight').value, '30');
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  ui.closeItemModal();

  const legacyLiquid = make('legacy-liquid', 1, '瓶', { category: 'supp', subtype: '液体', unit_net_weight_g: 15 });
  reset(legacyLiquid);
  ui.openEditModal(legacyLiquid.id);
  assert.equal(el('fieldNetWeightUnit').value, '克');
  assert.equal(el('fieldNetWeight').value, '15');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(legacyLiquid.id).unit_net_weight_g, 15);
  assert.equal(byId(legacyLiquid.id).unit_spec_unit, undefined);
  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="med"]').click();
  set('fieldSubtype', '滴剂/液体');
  assert.equal(el('fieldNetWeightUnit').value, '毫升');
  set('fieldBrand', '规格测试');
  set('fieldName', '液体药');
  set('fieldNetWeight', '5');
  set('fieldProdDate', today);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(state.items.find(row => row.name === '液体药').unit_spec_unit, '毫升');

  ui.openAddModal();
  el('modalCatSelector').querySelector('[data-form-cat="med"]').click();
  assert.ok(Array.from(el('fieldNetWeightUnit').options, option => option.value).includes('毫克'));
  set('fieldNetWeightUnit', '毫克');
  set('fieldBrand', '规格测试');
  set('fieldName', '药片');
  set('fieldNetWeight', '125');
  set('fieldProdDate', today);
  el('itemForm').requestSubmit();
  await settle();
  const milligramItem = state.items.find(row => row.name === '药片');
  assert.ok(milligramItem);
  assert.equal(milligramItem.unit_net_weight_g, 0.125);
  assert.equal(milligramItem.unit_spec_value, 125);
  assert.equal(milligramItem.unit_spec_unit, '毫克');
  assert.equal(utils.formatItemSpec(milligramItem), '125mg');
  assert.equal(utils.formatInventoryItemSpec({ ...milligramItem, spec: '0.125g' }), '125mg');
  assert.equal(utils.formatInventoryItemSpec({ ...milligramItem, unit_spec_value: 0.125, unit_net_weight_g: 0.000125 }), '0.125mg');
  assert.equal(domain.getProductGroupKey(milligramItem), domain.getProductGroupKey({ ...milligramItem, unit_spec_unit: '', unit_spec_value: null }));
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await persisted(s => assert.equal(s.items.find(row => row.id === milligramItem.id).unit_spec_unit, '毫克'));
  ui.openEditModal(milligramItem.id);
  assert.equal(el('fieldNetWeightUnit').value, '毫克');
  assert.equal(el('fieldNetWeight').value, '125');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(milligramItem.id).unit_net_weight_g, 0.125);
  ui.openRestockModal(byId(milligramItem.id));
  assert.equal(el('fieldNetWeightUnit').value, '毫克');
  assert.equal(el('fieldNetWeight').value, '125');
  ui.closeItemModal();

  const imported = make('restore-imported', 1);
  reset(imported);
  set('dailyFeedDry', '57');
  set('dailyFeedFreeze', '0');
  set('dailyFeedCan', '85');
  await settle();
  const importContent = JSON.stringify((await backup()));
  const existing = make('restore-existing', 1);
  reset(existing);
  state.settings.dailyFeedGrams = { dry: 20, freeze: 10, can: 30 };
  state.settings.defaultCurrency = 'JPY';
  assert.ok(await save());
  async function chooseBackup() {
    const input = el('importJsonInput');
    let markConfirmationOpened;
    const confirmationOpened = new Promise(resolve => { markConfirmationOpened = resolve; });
    const originalOpenConfirm = ui.openConfirm;
    ui.openConfirm = function (...args) {
      const result = originalOpenConfirm.apply(this, args);
      if (String(args[0]).startsWith('导入备份恢复：')) markConfirmationOpened();
      return result;
    };
    let openTimeout;
    Object.defineProperty(input, 'files', { configurable: true, value: [new w.File([importContent], 'backup.json', { type: 'application/json' })] });
    try {
      input.dispatchEvent(new w.Event('change', { bubbles: true }));
      await Promise.race([
        confirmationOpened,
        new Promise((_, reject) => {
          openTimeout = setTimeout(() => reject(new Error('Timed out waiting for backup confirmation to open')), 5000);
        })
      ]);
    } finally {
      clearTimeout(openTimeout);
      ui.openConfirm = originalOpenConfirm;
    }
    await settle();
    await waitForWritable(storage);
    assert.ok(!el('confirmRestoreModeWrap').classList.contains('hidden-view'));
  }
  await chooseBackup();
  el('confirmCancelBtn').click();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.ok(byId('restore-existing'));
  assert.equal(byId('restore-imported'), undefined);
  await chooseBackup();
  assert.ok(w.document.querySelector('[name="confirmRestoreMode"][value="merge"]').checked);
  assert.equal(el('confirmOkBtn').disabled, false, 'backup confirmation is actionable');
  el('confirmOkBtn').click();
  const restoreDeadline = Date.now() + 5000;
  while (Date.now() < restoreDeadline && !byId('restore-imported')) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(byId('restore-existing'));
  assert.ok(byId('restore-imported'));
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 });
  assert.equal(state.settings.defaultCurrency, 'JPY');
  ui.renderSettingsView();
  assert.equal(el('dailyFeedDry').value, '57');
  assert.equal(el('dailyFeedFreeze').value, '0');
  assert.equal(el('dailyFeedCan').value, '85');
  await persisted(s => assert.deepEqual(json(s.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 }));
  const legacySettingsBackup = (await backup());
  // 合并备份：本机以前的日子保留原来的目标；本机没留过的才用备份里的
  {
    const until = utils.shiftDaysFromDate(utils.getFeedingDate(), -1), logs = state.logs;
    const incoming = JSON.parse(JSON.stringify(legacySettingsBackup));
    incoming.settings.pastFeedGrams = [{ until: '2026-01-05', grams: { dry: 33, freeze: 0, can: 0 } }];
    assert.ok((await restore(incoming)).ok);
    assert.deepEqual(json(state.settings.pastFeedGrams), incoming.settings.pastFeedGrams, '目标没变，只带入备份里的');
    state.logs = [{ id: 'past-goal-log', date: '2026-01-06', mealSlot: 'breakfast', category: 'dry', brand: '', name: '猫粮', amount: '50g', note: '' }];
    assert.ok(await save());
    incoming.settings.dailyFeedGrams = { dry: 60, freeze: 0, can: 85 };
    incoming.settings.pastFeedGrams = [{ until: '2026-01-07', grams: { dry: 1, freeze: 1, can: 1 } }];
    assert.ok((await restore(incoming)).ok);
    const kept = [{ until: '2026-01-05', grams: { dry: 33, freeze: 0, can: 0 } }, { until, grams: { dry: 57, freeze: 0, can: 85 } }];
    assert.deepEqual(json(state.settings.pastFeedGrams), kept);
    await persisted(s => assert.deepEqual(json(s.settings.pastFeedGrams), kept));
    assert.deepEqual((await backup()).settings.pastFeedGrams, kept, '备份里也有');
    delete state.settings.pastFeedGrams;
    state.settings.dailyFeedGrams = { dry: 57, freeze: 0, can: 85 };
    state.logs = logs;
    assert.ok(await save());
  }
  delete legacySettingsBackup.settings.dailyFeedGrams;
  assert.ok((await restore(legacySettingsBackup)).ok);
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 });
  legacySettingsBackup.settings.dailyFeedGrams = { can: 42 };
  const countBeforeSettingsMerge = state.settings.unsavedChangesCount;
  assert.ok((await restore(legacySettingsBackup)).ok);
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 42 });
  assert.equal(state.settings.unsavedChangesCount, countBeforeSettingsMerge + 1);
  await persisted(s => assert.deepEqual(json(s.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 42 }));
  legacySettingsBackup.items.push({ name: '缺少 ID', quantity: 1 });
  legacySettingsBackup.settings.dailyFeedGrams.can = 99;
  assert.equal((await restore(legacySettingsBackup)).ok, false);
  assert.equal(state.settings.dailyFeedGrams.can, 42);
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.can, 42));
  legacySettingsBackup.items.pop();
  storage.openIDB = callback => callback(null);
  assert.equal((await restore(legacySettingsBackup)).ok, false);
  storage.openIDB = originalOpen;
  assert.equal(state.settings.dailyFeedGrams.can, 42);
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.can, 42));
  assert.equal(storage.isPhotoReadOnly(), true);
  const beforeRestoreRetry = Object.entries(w.localStorage);
  await new Promise(resolve => storage.loadFromStorage(resolve, { retry: true }));
  assert.equal(storage.isPhotoReadOnly(), false);
  assert.deepEqual(Object.entries(w.localStorage), beforeRestoreRetry);
  reset(existing);
  assert.ok(await save());
  await chooseBackup();
  w.document.querySelector('[name="confirmRestoreMode"][value="replace"]').checked = true;
  const restoreToastIndex = toastHistory.length;
  el('confirmOkBtn').click();
  await waitForToast(restoreToastIndex, /已恢复/);
  await settle();
  assert.equal(byId('restore-existing'), undefined);
  assert.ok(byId('restore-imported'));
  assert.deepEqual(json(state.settings.dailyFeedGrams), { dry: 57, freeze: 0, can: 85 });
  ui.renderSettingsView();
  assert.equal(el('dailyFeedCan').value, '85');
  assert.ok(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)));
  assert.ok(byId('restore-existing'));
  console.log('Expired discard and explicit backup restore pass');

  const originalCompress = utils.compressImageFile;
  const firstPhoto = testPhoto('first-photo');
  const secondPhoto = testPhoto('second-photo');
  const galleryItem = make('photo-gallery', 3, '杯', { images: [firstPhoto, secondPhoto], unit_net_weight_g: 85 });
  state.catFilter = 'all';
  state.pantryDisplayMode = 'card';
  state.expiryFilter = 'all';
  reset(galleryItem);
  ui.openEditModal(galleryItem.id);
  assert.equal(el('fieldPhotoInput').multiple, true);
  assert.equal(el('formPhotoCount').textContent, '2/6');
  el('formPhotoThumbs').querySelector('[data-photo-cover="1"]').click();
  assert.deepEqual(json(state.formImages), [secondPhoto, firstPhoto]);
  assert.deepEqual(json(galleryItem.images), [firstPhoto, secondPhoto], 'Editing must not mutate saved photos');
  assert.equal(el('formPhotoPreview').src, secondPhoto);
  assert.ok(el('formPhotoThumbs').firstElementChild.classList.contains('is-cover'));
  function choosePhotos(names) {
    const input = el('fieldPhotoInput');
    Object.defineProperty(input, 'files', { configurable: true, value: names.map(name => new w.File(['photo'], name, { type: 'image/jpeg' })) });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
  }
  utils.compressImageFile = (file, callback) => callback({ dataUrl: testPhoto(file.name), kb: 10 });
  choosePhotos(['third', 'fourth', 'fifth', 'sixth']);
  assert.equal(el('formPhotoCount').textContent, '6/6');
  assert.equal(el('pickPhotoBtn').disabled, true);
  assert.deepEqual(json(state.formImages).slice(2), ['third', 'fourth', 'fifth', 'sixth'].map(testPhoto));
  choosePhotos(['seventh']);
  assert.match(el('toastEl').textContent, /最多 6 张.*本次未添加/);
  assert.equal(state.formImages.length, 6);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(galleryItem.id).photoIds.length, 6);
  assert.equal((await itemPhotos(w, byId(galleryItem.id)))[0], secondPhoto);
  assert.equal(w.document.querySelector('.detail-card-photo .item-photo-count').textContent, '6');
  const galleryBackup = (await backup());
  assert.deepEqual(galleryBackup.items.find(row => row.id === galleryItem.id).images, (await itemPhotos(w, byId(galleryItem.id))));
  assert.ok((await restore(galleryBackup, false)).ok);
  assert.equal(byId(galleryItem.id).photoIds.length, 6);
  ui.switchTab('settings');
  await persisted(async (s, reopened) => assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === galleryItem.id)),
    galleryBackup.items.find(row => row.id === galleryItem.id).images));
  assert.equal(w.document.getElementById('backupPhotoSize'), null);
  ui.switchTab('pantry');
  ui.openRestockModal(byId(galleryItem.id));
  assert.deepEqual(json(state.formImages), json(w.MeowPantry.getItemImages(byId(galleryItem.id))));
  el('formPhotoThumbs').querySelector('[data-photo-remove="0"]').click();
  assert.equal(byId(galleryItem.id).photoIds.length, 6, 'Restock photo edits must not change the original batch');
  ui.closeItemModal();

  ui.openLightbox(byId(galleryItem.id));
  assert.equal(el('lightboxGallery').querySelectorAll('img').length, 6);
  assert.equal(el('lightboxGallery').querySelector('img').dataset.photoId, byId(galleryItem.id).photoIds[0]);
  assert.equal(el('lightboxDots').children.length, 6);
  Object.defineProperty(el('lightboxGallery'), 'clientWidth', { configurable: true, value: 300 });
  el('lightboxGallery').scrollLeft = 900;
  el('lightboxGallery').dispatchEvent(new w.Event('scroll'));
  assert.equal(el('lightboxDots').children[3].getAttribute('aria-current'), 'true');
  assert.equal(el('lightboxPosition').textContent, '4 / 6');
  ui.closeLightbox();
  assert.equal(el('lightboxGallery').children.length, 0);

  ui.openEditModal(galleryItem.id);
  el('formPhotoThumbs').querySelector('[data-photo-remove="0"]').click();
  assert.equal(el('formPhotoPreview').dataset.photoId, byId(galleryItem.id).photoIds[1]);
  while (state.formImages.length) el('formPhotoThumbs').querySelector('[data-photo-remove="0"]').click();
  assert.equal(el('formPhotoPreview').src, w.MeowPantry.COVERS.can);
  assert.equal(el('formPhotoCount').textContent, '0/6');
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual((await itemPhotos(w, byId(galleryItem.id))), []);
  await persisted(async (s, reopened) => assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === galleryItem.id)), []));
  assert.equal(w.document.querySelector('.detail-card-photo .item-photo-count'), null);
  ui.openLightbox(byId(galleryItem.id));
  assert.equal(el('lightboxGallery').children.length, 1);
  assert.ok(el('lightboxDots').classList.contains('hidden-view'));
  ui.closeLightbox();

  ui.openEditModal(galleryItem.id);
  utils.compressImageFile = (file, callback) => callback(file.name === 'bad' ? null : { dataUrl: firstPhoto, kb: 1 });
  choosePhotos(['good', 'bad']);
  assert.deepEqual(json(state.formImages), [], 'A failed multi-file selection must not partially apply');
  assert.equal(state.photoUploadPending, false);
  assert.match(el('toastEl').textContent, /第 2 张.*失败.*本次未添加/);
  let finishCompression;
  utils.compressImageFile = (_, callback) => { finishCompression = callback; };
  choosePhotos(['slow']);
  assert.equal(el('saveItemBtn').disabled, true);
  ui.closeItemModal();
  ui.openAddModal();
  finishCompression({ dataUrl: firstPhoto, kb: 1 });
  assert.deepEqual(json(state.formImages), [], 'Late compression must not affect a different form session');
  assert.equal(el('saveItemBtn').disabled, false);
  ui.closeItemModal();
  utils.compressImageFile = originalCompress;

  delete byId(galleryItem.id).photoIds;
  byId(galleryItem.id).images = [firstPhoto, secondPhoto];
  await save();
  renderEveryTab();
  w.document.querySelector('[data-action="delete"][data-id="' + galleryItem.id + '"]').click();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId(galleryItem.id), undefined);
  assert.ok(!JSON.stringify((await backup()).items).includes(firstPhoto));
  await persisted(s => assert.ok(!s.items.some(row => row.id === galleryItem.id)));

  const clearedGallery = make('cleared-gallery', 1, '杯', { images: [firstPhoto] });
  const retainedGallery = make('retained-gallery', 1, '杯', { images: [secondPhoto] });
  reset(clearedGallery, retainedGallery);
  assert.ok(await save());
  const beforeUnavailableSave = w.localStorage.getItem(keys.LOCAL_STATE);
  delete clearedGallery.photoIds;
  clearedGallery.images = [];
  const failureDb = await new Promise(resolve => originalOpen(resolve));
  const originalTransaction = failureDb.transaction;
  failureDb.transaction = function (...args) {
    if (args[1] === 'readwrite') throw new w.DOMException('Simulated unavailable database', 'InvalidStateError');
    return originalTransaction.apply(this, args);
  };
  w.Storage.prototype.setItem = function (key, value) {
    if (key === keys.LOCAL_STATE && JSON.parse(value).items.some(row => row.images && row.images.length)) {
      throw new w.DOMException('Simulated quota', 'QuotaExceededError');
    }
    return originalSetItem.call(this, key, value);
  };
  try {
    const failedSave = await save();
    assert.equal(failedSave, false);
    assert.equal(w.localStorage.getItem(keys.LOCAL_STATE), beforeUnavailableSave,
      'an unavailable IndexedDB must not overwrite the complete local copy');
  } finally {
    failureDb.transaction = originalTransaction;
    w.Storage.prototype.setItem = originalSetItem;
  }
  assert.equal(await save(), false, 'restoring availability alone must not release protection');
  await new Promise(resolve => storage.rereadAfterConfirmation(resolve));
  assert.equal(storage.isPhotoReadOnly(), false);
  assert.equal(w.localStorage.getItem(keys.LOCAL_STATE), beforeUnavailableSave, 'rereading does not save pending edits');
  assert.deepEqual(await itemPhotos(w, byId(clearedGallery.id)), [firstPhoto]);
  delete byId(clearedGallery.id).photoIds;
  byId(clearedGallery.id).images = [];
  assert.equal(await save(), true, 'the photo deletion can be saved after IndexedDB is readable');
  await persisted(async (s, reopened) => {
    assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === clearedGallery.id)), [], 'Cleared photos must not return from older IDB data');
    assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === retainedGallery.id)), [secondPhoto]);
  });
  console.log('Multi-photo forms, galleries, backups, cancellation and deletion pass');

  // Isolate later tests from the preceding local copy.
  w.localStorage.removeItem(keys.LOCAL_STATE);
  await new Promise(resolve => storage.loadFromStorage(resolve));
  reset();
  state.catFilter = 'all';
  ui.openAddModal();
  set('fieldBrand', '效期测试');
  set('fieldName', '年保质期');
  set('fieldNetWeight', '1000');
  assert.equal(el('stockShelfField').querySelector('select'), null, '保质期只按月填，不用选单位');
  assert.equal(el('stockShelfField').querySelector('.stock-form-suffix > span').textContent, '个月');
  set('fieldShelfValue', '12');
  set('fieldProdDate', '2026-01-01');
  assert.equal(el('fieldExpDate').value, '2026-12-31');
  assert.ok(!el('stockDateEstimateBadge').classList.contains('hidden-view'));
  el('stockDateMode').querySelector('[data-stock-date="expiry"]').click();
  assert.ok(!el('fieldExpDateEstimate').classList.contains('hidden-view'));
  set('fieldExpDate', '2027-01-01');
  assert.ok(el('fieldExpDateEstimate').classList.contains('hidden-view'));
  el('stockDateMode').querySelector('[data-stock-date="production"]').click();
  set('fieldProdDate', '2026-01-02');
  set('fieldShelfValue', '24');
  assert.equal(el('fieldExpDate').value, '2027-01-01');
  el('itemForm').requestSubmit();
  await settle();
  const manualExpiry = state.items.find(row => row.name === '年保质期');
  assert.equal(manualExpiry.expDate, '2027-01-01');
  assert.equal(manualExpiry.shelfLifeUnit, 'months');
  assert.equal(manualExpiry.shelfLifeValue, 24);
  assert.ok(!Object.keys(manualExpiry).some(key => /expiry.*source|expDate.*source/i.test(key)));
  ui.openEditModal(manualExpiry.id);
  assert.ok(el('fieldExpDateEstimate').classList.contains('hidden-view'));
  set('fieldNotes', '不改变到期日期');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(manualExpiry.id).expDate, '2027-01-01');
  assert.ok(await save());
  await persisted(s => assert.equal(s.items.find(row => row.id === manualExpiry.id).expDate, '2027-01-01'));
  assert.equal(storage.validateAndParseBackup(JSON.stringify((await backup()))).items.find(row => row.id === manualExpiry.id).expDate, '2027-01-01');

  ui.openAddModal();
  set('fieldBrand', '效期测试');
  set('fieldName', '自动日期');
  set('fieldNetWeight', '1000');
  set('fieldShelfValue', '12');
  set('fieldProdDate', '2026-01-01');
  assert.equal(el('fieldExpDate').value, '2026-12-31');
  el('itemForm').requestSubmit();
  await settle();
  const computedExpiry = state.items.find(row => row.name === '自动日期');
  assert.equal(computedExpiry.expDate, '2026-12-31');
  ui.openEditModal(computedExpiry.id);
  assert.ok(el('fieldExpDateEstimate').classList.contains('hidden-view'));
  ui.closeItemModal();
  const legacyDate = make('legacy-date', 1, '袋', {
    category: 'dry', unit_net_weight_g: 1000, prodDate: '2026-01-01',
    shelfLifeValue: 12, shelfLifeUnit: 'months', expDate: '2027-01-01'
  });
  reset(legacyDate);
  ui.openEditModal(legacyDate.id);
  set('fieldNotes', '历史日期不变');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(legacyDate.id).expDate, '2027-01-01');
  const legacyDays = make('legacy-days', 1, '袋', { category: 'dry', unit_net_weight_g: 1000, prodDate: '2026-01-01', shelfLifeValue: 90, shelfLifeUnit: 'days', expDate: '2026-04-01' });
  reset(legacyDays);
  ui.openEditModal(legacyDays.id);
  const shelfUnit = () => el('stockShelfField').querySelector('.stock-form-suffix > span').textContent;
  assert.equal(shelfUnit(), '天', '以前按天存的照原样显示');
  set('fieldNotes', '按天的不变');
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual([byId(legacyDays.id).shelfLifeValue, byId(legacyDays.id).shelfLifeUnit, byId(legacyDays.id).expDate], [90, 'days', '2026-04-01']);
  ui.openEditModal(legacyDays.id);
  el('stockShelfPresetOptions').querySelector('[data-preset-months="12"]').click();
  assert.deepEqual([shelfUnit(), el('fieldShelfUnit').value], ['个月', 'months'], '点常用保质期就换成按月');
  ui.closeItemModal();

  const originalToday = utils.getTodayStr;
  const originalLocalToday = utils.getLocalTodayStr;
  utils.getTodayStr = () => '2026-12-30';
  utils.getLocalTodayStr = () => '2026-12-31';
  const deadlineItem = make('local-deadline', 1, '袋', {
    category: 'dry', prodDate: '2026-01-01', expDate: '2026-12-31', unit_net_weight_g: 1000
  });
  reset(deadlineItem);
  assert.equal(domain.evaluateItem(deadlineItem).expDays, 0);
  assert.equal(domain.evaluateItem(deadlineItem).status, 'expiring');
  assert.match(card(deadlineItem.id).textContent, /剩0天/);
  assert.equal(card(deadlineItem.id).querySelector('[data-shelf-progress]').getAttribute('aria-label'), '保质期剩余 0.0%');
  assert.match(el('expiryMonthTimelineList').textContent, /local-deadline/);
  assert.ok(el('feedingExpiredGroup').classList.contains('hidden-view'));
  utils.getLocalTodayStr = () => '2027-01-01';
  renderEveryTab();
  assert.equal(domain.evaluateItem(deadlineItem).status, 'expired');
  assert.match(el('feedingExpiredList').textContent, /local-deadline/);
  assert.doesNotMatch(el('expiryMonthTimelineList').textContent, /local-deadline/);
  utils.getTodayStr = originalToday;
  utils.getLocalTodayStr = originalLocalToday;
  console.log('Inclusive shelf life, manual dates and local expiry status pass');

  const unitDry = make('unit-dry', 2, '袋', { category: 'dry', unit_net_weight_g: 1000, openDaysLimit: 45 });
  const unitWet = make('unit-wet', 2, '罐', { unit_net_weight_g: 100, openDaysLimit: 3 });
  const unitFreeze = make('unit-freeze', 2, '袋', {
    category: 'freeze', subtype: '零食冻干', feedUsageUnit: '块', feedUsagePerItem: 10, unit_net_weight_g: 100
  });
  reset(unitDry, unitWet, unitFreeze);
  ui.switchTab('daily');
  el('dailyQuickFeedBox').querySelector('[data-quick-feed-item="unit-dry"]').click();
  assert.equal(el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').getAttribute('aria-pressed'), 'true', '猫粮在「勺 | g」里选着 g');
  set('feedAmountInput', '15');
  assert.equal(el('feedDeductStock').checked, true);
  assert.match(el('feedSplitAutoInfo').textContent, /扣15g/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].amount, '15g');
  assert.ok(Math.abs(unitDry.openRemainFraction - 0.985) < 1e-10);
  assert.equal(ui.getFeedingAmount(state.logs[0]).grams, 15);
  assert.match(el('dailyFeedTimeline').textContent, /15g/);
  assert.match(el('dailyTotals').textContent, /15/);
  ui.switchTab('stats');
  assert.equal(el('recent30PrefBox').querySelector('.pref-card.pref-cat-dry .pref-summary').textContent,
    '15g·吃1天·日均15g');
  ui.switchTab('daily');
  assert.ok(state.stockHistory.length > 0);
  await settle();
  el('toastEl').querySelector('button').click();
  assert.equal(state.logs.length, 0);
  assert.equal(unitDry.openRemainFraction, 0);
  assert.equal(unitDry.quantity, 2);

  ui.openFeedModal(unitDry.id, today);
  el('feedDeductStock').click();
  set('feedAmountInput', '1/2');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '1/4克');
  set('feedStockSelect', unitWet.id);
  assert.equal(el('feedAmountUnitSwitch').classList.contains('hidden-view'), false);
  assert.equal(el('feedAmountUnitSwitch').querySelector('[data-feed-unit="can"]').getAttribute('aria-pressed'), 'true');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '1/2');
  set('feedStockSelect', unitFreeze.id);
  assert.equal(el('feedAmountDefaultUnit').textContent, '默认：块');
  set('feedAmountInput', '1.5');
  assert.equal(el('feedDeductStock').checked, false);
  set('feedAmountInput', '2g');
  set('feedStockSelect', unitWet.id);
  el('feedPortionChips').querySelector('[data-frac="0.5"]').click();
  assert.equal(el('feedAmountInput').value, '半罐（约50g）');
  ui.closeFeedModal();
  // 没写单位的按默认单位记下来
  for (const [item, typed, saved] of [[unitDry, '1/2', '0.5g'], [unitDry, '1/4克', '0.25克'], [unitWet, '1/2', '1/2罐'],
    [unitWet, '半罐（约50g）', '半罐'], [unitFreeze, '1.5', '1.5块'], [unitFreeze, '2g', '2g']]) {
    ui.openFeedModal(item.id, today);
    set('feedAmountInput', typed);
    if (el('feedDeductStock').checked) el('feedDeductStock').click();
    if (el('feedAutoOpen').checked) el('feedAutoOpen').click();
    const logsBefore = state.logs;
    state.logs = [];
    el('feedForm').requestSubmit();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
    assert.equal(state.logs[0]?.amount, saved, typed);
    state.logs = logsBefore;
  }

  ui.openFeedModal('', today, true);
  set('feedStockSelect', '__unstocked__');
  set('feedNameInput', '自制鲜食');
  assert.ok(el('feedAmountDefaultUnit').classList.contains('hidden-view'));
  for (const [amount, error] of [['12', /请选择或输入喂食单位/], ['0', /大于 0/],
    ['-1克', /有效的正数份量/], ['1/0罐', /大于 0/], ['2胡椒', /有效的喂食单位/]]) {
    set('feedAmountInput', amount);
    el('feedForm').requestSubmit();
    assert.equal(state.logs.length, 0);
    assert.match(el('feedAmountError').textContent, error);
  }
  set('feedAmountInput', '');
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 0);
  assert.match(el('feedAmountError').textContent, /请填写/);
  set('feedAmountInput', '1.5罐');
  assert.match(el('feedAmountHint').textContent, /无法换算为克数/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].amount, '1.5罐');
  assert.equal(ui.getFeedingAmount(state.logs[0]).grams, null);
  await settle();

  const alternateUnitMix = mixed();
  reset(alternateUnitMix);
  ui.openFeedModal(alternateUnitMix.id, today);
  set('feedFlavorSelect', 'chicken');
  set('feedAmountInput', '2支');
  assert.equal(el('feedDeductStock').checked, false);
  assert.match(el('feedAmountHint').textContent, /无法换算为克数.*无法换算库存扣减量/);
  if (el('feedAutoOpen').checked) el('feedAutoOpen').click();
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].amount, '2支');
  assert.equal(state.logs[0].deductedFrac, 0);
  assert.equal(alternateUnitMix.quantity, 2);
  await settle();

  reset(unitDry);
  ui.openFeedModal(unitDry.id, today);
  set('feedAmountInput', '12');
  el('feedForm').requestSubmit();
  const historicalUnitless = state.logs[0];
  historicalUnitless.amount = '12';
  const remainingAfterDeduction = unitDry.openRemainFraction;
  assert.equal(ui.getFeedingAmount(historicalUnitless).grams, null);
  assert.equal(ui.getFeedingAmount({ ...historicalUnitless, amount: '1/2' }).grams, null);
  ui.openFeedModal(unitDry.id, today);
  assert.ok(el('chipLastPortion').classList.contains('hidden-view'));
  assert.equal(el('feedAmountInput').value, '40g');
  ui.openEditFeedModal(historicalUnitless.id);
  el('feedForm').requestSubmit();
  assert.match(el('feedAmountError').textContent, /请选择或输入喂食单位/);
  assert.equal(historicalUnitless.amount, '12');
  assert.equal(unitDry.openRemainFraction, remainingAfterDeduction);
  set('feedAmountInput', '12克');
  el('feedForm').requestSubmit();
  assert.equal(historicalUnitless.amount, '12克');
  assert.equal(unitDry.openRemainFraction, remainingAfterDeduction);
  assert.equal(state.logs.length, 1);
  // 编辑时只填数字，沿用原来的单位；不沿用千克。
  for (const [recorded, typed, expected, label] of [['12g', '20', '20g', 'g'], ['1袋', '2', '2袋', '袋'], ['1kg', '50', '50g', 'g']]) {
    historicalUnitless.amount = recorded;
    ui.openEditFeedModal(historicalUnitless.id);
    assert.equal(el('feedAmountDefaultUnit').textContent, '默认：' + label);
    set('feedAmountInput', typed);
    el('feedForm').requestSubmit();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
    assert.equal(historicalUnitless.amount, expected, recorded + ' → ' + typed);
  }
  // 编辑过的单位不会带到下一条新记录。
  historicalUnitless.amount = '1袋';
  ui.openEditFeedModal(historicalUnitless.id);
  ui.closeFeedModal();
  ui.openFeedModal(unitDry.id, today);
  assert.equal(el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  historicalUnitless.amount = '0';
  ui.openEditFeedModal(historicalUnitless.id);
  set('feedAmountInput', '2');
  el('feedForm').requestSubmit();
  assert.match(el('feedAmountError').textContent, /请选择或输入喂食单位/);
  assert.equal(historicalUnitless.amount, '0');
  set('feedAmountInput', '2克');
  el('feedForm').requestSubmit();
  assert.equal(historicalUnitless.amount, '2克');
  assert.equal(unitDry.openRemainFraction, remainingAfterDeduction);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  await settle();

  reset(unitWet);
  ui.openFeedModal(unitWet.id, today);
  set('feedAmountInput', '4');
  assert.equal(el('feedDeductStock').checked, false);
  assert.match(el('feedSplitAutoInfo').textContent, /超过单件容量|库存不足/);
  assert.equal(unitWet.quantity, 2);
  ui.closeFeedModal();
  await settle();
  console.log('Feeding amount units, validation, stock and historical records pass');
  await settle();
  await settle();

  const protectedFeed = make('protected-feed', 2, '袋', { name: '防误触猫粮', unit_net_weight_g: 1000 });
  reset(protectedFeed);
  state.selectedLogDate = yesterday;
  const oldMeal = log('old-meal-slot', { date: yesterday, category: 'dry', name: '旧午饭', amount: '10g',
    mealSlot: 'lunch', fedAt: yesterday + 'T15:00' });
  const oldMissingMeal = log('old-missing-slot', { date: yesterday, category: 'dry', name: '旧无餐次', amount: '10g',
    fedAt: yesterday + 'T14:00' });
  delete oldMissingMeal.mealSlot;
  const afternoonMeal = log('new-afternoon-slot', { date: yesterday, category: 'dry', name: '下午食品', amount: '10g',
    mealSlot: 'afternoon', fedAt: yesterday + 'T16:00' });
  state.logs = [oldMeal, oldMissingMeal, afternoonMeal];
  const mealsBeforeRender = JSON.stringify(state.logs);
  ui.renderDailyView();
  const mealLabels = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-slot'), node => node.textContent);
  assert.deepEqual(mealLabels, ['其他', '中午', '下午']);
  assert.equal(el('dailyFeedTimeline').querySelectorAll('.daily-record')[2].dataset.slot, 'afternoon');
  assert.match(el('dailyTotalCountBadge').textContent, /喂食 3次/);
  assert.equal(JSON.stringify(state.logs), mealsBeforeRender, 'viewing old records does not assign or migrate meal slots');
  const mealRoundTrip = storage.validateAndParseBackup(JSON.stringify((await backup())));
  assert.deepEqual(Array.from(mealRoundTrip.logs, row => row.mealSlot), ['lunch', 'other', 'afternoon']);
  const originalMealDownload = storage.triggerFileDownload;
  let mealCsv = '';
  storage.triggerFileDownload = (_name, text) => { mealCsv = text; return true; };
  try { assert.equal(storage.exportLogsCsv(), true); } finally { storage.triggerFileDownload = originalMealDownload; }
  assert.match(mealCsv, /下午/);
  assert.match(mealCsv, /午饭/);

  ui.openEditFeedModal(oldMeal.id);
  set('feedActualTime', yesterday + 'T14:00');
  assert.equal(el('feedMealSlot').value, 'lunch', 'editing an existing time does not change its meal');
  el('feedMealChoices').querySelector('[data-meal-slot="afternoon"]').click();
  assert.equal(el('feedMealSlot').value, 'afternoon', 'afternoon is selectable when editing');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs.find(row => row.id === oldMeal.id).mealSlot, 'afternoon');
  ui.closeFeedModal();

  ui.openFeedModal(protectedFeed.id, today);
  assert.deepEqual(Array.from(el('feedMealChoices').querySelectorAll('[data-meal-slot]'), node => node.dataset.mealSlot),
    ['breakfast', 'lunch', 'afternoon', 'dinner', 'late_night', 'snack', 'care']);
  for (const [time, expected] of [
    ['01:59', 'late_night'], ['02:00', 'breakfast'], ['10:59', 'breakfast'], ['11:00', 'lunch'],
    ['13:59', 'lunch'], ['14:00', 'afternoon'], ['17:59', 'afternoon'], ['18:00', 'dinner'],
    ['20:59', 'dinner'], ['21:00', 'late_night']
  ]) {
    set('feedActualTime', today + 'T' + time);
    assert.equal(el('feedMealSlot').value, expected, 'new feeding time ' + time);
  }
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  set('feedActualTime', today + 'T14:00');
  assert.equal(el('feedMealSlot').value, 'care', 'care remains selected when the time changes');
  ui.closeFeedModal();

  reset(protectedFeed);
  state.settings.dailyFeedGrams.can = 200;
  ui.openFeedModal(protectedFeed.id, today);
  set('feedActualTime', today + 'T01:22');
  assert.equal(el('feedMealSlot').value, 'late_night', '01:22 automatically selects late night');
  assert.ok(!el('feedAttribution').classList.contains('hidden-view'));
  el('feedAttributionChange').click();
  assert.ok(el('feedAttribution').classList.contains('is-choosing'));
  assert.ok(!el('feedAttributionChoices').classList.contains('hidden-view'));
  assert.ok(!el('feedAttributionSummary').classList.contains('hidden-view'));
  el('feedAttributionChoices').querySelector('[aria-pressed="true"]').click();
  assert.ok(!el('feedAttribution').classList.contains('is-choosing'));
  assert.ok(el('feedAttributionChoices').classList.contains('hidden-view'));
  el('feedMealChoices').querySelector('[data-meal-slot="snack"]').click();
  set('feedActualTime', today + 'T09:58');
  assert.equal(el('feedMealSlot').value, 'snack', 'manual meal selection survives later time changes');
  ui.closeFeedModal();
  ui.openFeedModal(protectedFeed.id, today);
  el('feedLogEditId').value = '';
  assert.equal(el('feedLogEditId').value, '');
  set('feedAmountInput', '10g');
  assert.equal(el('feedLogEditId').value, '');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 1);

  ui.openFeedModal(protectedFeed.id, today);
  set('feedAmountInput', '10g');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  el('feedForm').requestSubmit();
  assert.equal(state.logs.length, 1, 'double submit while confirming creates no duplicate');
  assert.ok(el('saveFeedBtn').disabled);
  assert.match(el('confirmFacts').textContent, /和上一条相同.*5分钟以内/);
  el('confirmCancelBtn').click();
  assert.ok(!el('saveFeedBtn').disabled);

  set('feedAmountInput', '30g');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /这次份量.*平时约/);
  el('confirmCancelBtn').click();
  state.settings.dailyFeedGrams.can = 15;
  set('feedAmountInput', '10g');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /当天.*总量.*目标/);
  el('confirmCancelBtn').click();
  set('feedActualTime', utils.shiftDaysFromDate(today, 1) + 'T12:00');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /喂食时间.*晚于现在/);
  el('confirmCancelBtn').click();
  ui.closeFeedModal();
  console.log('Feeding risk confirmation and submit lock pass');

  const openingUndo = make('opening-only-undo', 2, '袋', {
    name: '草原盛宴超长食品名称用于提示省略检查', unit_net_weight_g: 1000, openDaysLimit: 4
  });
  reset(openingUndo);
  state.settings.dailyFeedGrams.can = 200;
  ui.openFeedModal(openingUndo.id, today);
  set('feedAmountInput', '12g');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  assert.ok(el('feedAutoOpen').checked);
  el('feedForm').requestSubmit();
  await settle();
  assert.ok(openingUndo.isOpened);
  assert.equal(el('toastEl').querySelector('.toast-box__copy').textContent,
    '已记录 草原盛宴超长食品名称用于提示省略检查 12g');
  assert.equal(el('toastEl').querySelector('button').textContent, '撤销');
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(state.logs.length, 0);
  assert.equal(openingUndo.isOpened, false);
  assert.equal(openingUndo.openRemainFraction, 0);
  assert.equal(state.stockHistory.length, 0);
  assert.equal(el('toastEl').textContent, '已撤销');
  console.log('Opening-only feed undo and compact toast pass');

  // ---- 默认餐次：主食冻干是正餐 ----
  const now = utils.getCurrentMealSlot();
  assert.notEqual(now, 'snack');
  for (const [category, subtype, slot] of [
    ['freeze', '主食冻干', now], ['freeze', '', now], ['freeze', '零食冻干', 'snack'], ['freeze', '冻干粉末', 'snack'],
    ['treat', '猫条', 'snack'], ['dry', '', now], ['can', '罐头', now]
  ]) {
    const food = make('meal-slot', 2, '袋', { category, subtype, unit_net_weight_g: 100 });
    reset(food);
    ui.openFeedModal(food.id, today);
    assert.equal(el('feedMealSlot').value, slot, category + ':' + subtype);
    ui.closeFeedModal();
  }

  // ---- 组合包装内包装 / 编辑总数 ----
  reset();
  ui.openAddModal();
  await settle();
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  assert.equal(el('fieldUnit').value, '罐');
  assert.ok(![...el('fieldUnit').options].some(option => option.value === ''));
  el('fieldPackagingEnabled').click();
  assert.equal(el('fieldUnit').value, '罐');
  assert.equal(el('purchasePackagingPreview').textContent, '');
  assert.equal(el('fieldPackSize').value, '', '每盒件数不预填');
  assert.equal(el('fieldQty').value, '');
  assert.match(el('stockFormMissingList').textContent, /每盒件数/);
  assert.ok(!/组合包装/.test(el('stockFormMissingList').textContent));
  assert.equal(el('stockFormMissingList').textContent.replace(/\s/g, ''), '品牌·品名·包装类型·每罐净含量·每盒件数·日期', '和页面从上到下的顺序一样');
  const starred = id => Boolean(w.document.querySelector(`label[for="${id}"] .stock-form-required:not(.hidden-view)`));
  assert.ok(starred('fieldSubtype'), '包装类型必选，要有红色 *');
  set('fieldSubtype', '餐盒');
  assert.equal(el('fieldPackOuterUnit').value, '盒', '餐盒默认一盒几杯');
  assert.equal(el('fieldUnit').value, '杯');
  assert.equal(el('fieldNetWeight').placeholder, '40 / 100');
  set('fieldPackOuterUnit', '箱');
  assert.equal(el('purchasePackagingPreview').textContent, '', '件数还没填时先不报错');
  assert.match(el('fieldMixedFlavors').closest('label').textContent, /一箱多种口味/);
  set('fieldUnit', '盒');
  set('fieldPackOuterUnit', '盒');
  assert.equal(el('fieldUnit').value, '杯', '内包装不能和外包装相同');
  set('fieldSubtype', '餐包');
  assert.equal(el('fieldUnit').value, '包');
  assert.ok(!Array.from(el('fieldPackOuterUnit').options).some(option => option.value === '包'), '只有一种内包装时不能选同样的外包装');
  ui.closeItemModal?.();
  ui.openAddModal();
  await settle();
  el('modalCatSelector').querySelector('[data-form-cat="treat"]').click();
  set('fieldSubtype', '奶制品');
  el('fieldPackagingEnabled').click();
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['箱', '盒']);
  ui.closeItemModal?.();

  // 编辑时能改外包装：混合口味也行，数量、配比不变；归档不能改
  const boxed = (id, unit, outerUnit, extra) => make(id, 2, unit, {
    category: 'can', subtype: '餐盒', unit_net_weight_g: 40, purchasePackaging: { count: 1, outerUnit, size: 6, seal: 'independent' }, ...extra
  });
  const twoFlavors = quantity => [
    { id: 'cod', name: '鳕鱼蛋黄', perPack: 3, quantity }, { id: 'rabbit', name: '兔肉蔓越莓', perPack: 3, quantity }
  ];
  reset(boxed('outer-mixed', '杯', '箱', { flavors: twoFlavors(1) }), boxed('outer-same', '盒', '箱'), boxed('outer-back', '杯', '盒'),
    boxed('outer-archive', '杯', '箱', { quantity: 0, sourceBatchId: 'gone', finishedDate: utils.getTodayStr() }));
  for (const [id, outer, unit, inner] of [['outer-mixed', '盒', '杯'], ['outer-same', '盒', '杯'], ['outer-back', '箱', '盒', '盒']]) {
    ui.openEditModal(id);
    await settle();
    assert.equal(el('fieldPackOuterUnit').disabled, false, id);
    set('fieldPackOuterUnit', outer);
    if (inner) set('fieldUnit', inner);
    assert.equal(el('fieldUnit').value, unit, id);
    const unitChanges = byId(id).unit !== unit;
    el('saveItemBtn').click();
    if (unitChanges) el('confirmOkBtn').click();
    await settle();
    await settle();
    assert.equal(byId(id).purchasePackaging.outerUnit, outer, id);
    assert.equal(byId(id).purchasePackaging.size, 6, id);
    assert.equal(byId(id).unit, unit, id);
    assert.equal(byId(id).quantity, 2, id);
  }
  assert.deepEqual(Array.from(byId('outer-mixed').flavors, row => [row.perPack, row.quantity]), [[3, 1], [3, 1]]);
  ui.openEditModal('outer-archive');
  await settle();
  assert.equal(el('fieldPackOuterUnit').disabled, true, '归档的外包装不能改');
  ui.closeItemModal();

  const packFresh = make('pack-fresh', 8, '罐', { unit_net_weight_g: 85, purchasePackaging: { count: 1, outerUnit: '盒', size: 8, seal: 'independent' } });
  const packUsed = make('pack-used', 6, '罐', {
    unit_net_weight_g: 85,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 8, seal: 'independent' }, eatenCount: 2, consumedCount: 2
  });
  reset(packFresh, packUsed);
  ui.openEditModal(packFresh.id);
  await settle();
  assert.equal(el('fieldPackCount').disabled, false);
  assert.equal(el('fieldPackSize').disabled, false);
  set('fieldPackCount', '2');
  el('fieldPackCount').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldPackSize', '6');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldQty').value, '12');
  assert.equal(el('stockQtyFormula').textContent, '2 盒 × 6');
  set('fieldQty', '20');
  assert.equal(el('fieldQty').value, '12');
  set('fieldQty', '9');
  assert.equal(el('stockQtyFormula').textContent, '2 盒 × 6');
  set('fieldQty', '12');
  el('saveItemBtn').click();
  await settle();
  const savedFresh = state.items.find(item => item.id === 'pack-fresh');
  assert.equal(savedFresh.quantity, 12);
  assert.equal(savedFresh.purchasePackaging.count, 2);
  assert.equal(savedFresh.purchasePackaging.size, 6);

  ui.openEditModal(packUsed.id);
  await settle();
  set('fieldPackCount', '2');
  el('fieldPackCount').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldPackSize').value, '8');
  assert.equal(el('fieldQty').value, '14');
  set('fieldPackCount', '1');
  set('fieldPackSize', '1');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldQty').value, '0');
  assert.match(el('purchasePackagingPreview').textContent, /保存前会再次确认/);
  ui.closeItemModal?.();
  console.log('Combined-pack inner unit and editable totals pass');

  // ---- 记录喂食：份量显示、罐/克切换 ----
  const wet85 = make('wet-85', 6, '罐', { unit_net_weight_g: 85, openDaysLimit: 3 });
  reset(wet85);
  w.localStorage.removeItem('mp_feed_amount_unit');
  ui.openFeedModal(wet85.id, today);
  await settle();
  assert.equal(el('feedAmountUnitSwitch').classList.contains('hidden-view'), false);
  el('feedPortionChips').querySelector('[data-frac="0.34"]').click();
  assert.equal(el('feedAmountInput').value, '1/3罐（约28g）');
  assert.equal(el('feedSplitAutoInfo').textContent, '扣28g，余510g → 482g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs[0].amount, '1/3罐');
  const wetAfter = state.items.find(item => item.id === 'wet-85');
  assert.ok(Math.abs(wetAfter.openRemainFraction - 2 / 3) < 1e-9);
  ui.closeFeedModal();
  await settle();
  ui.openFeedModal(wet85.id, today, false, true);
  await settle();
  assert.match(el('feedProductCard').textContent, /85g\/罐 · 余 5罐 \+ 2\/3罐$/);
  assert.equal(el('feedSplitHintTag').textContent, '开封这罐还剩 约57g（2/3）');
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').click();
  assert.equal(w.localStorage.getItem('mp_feed_amount_unit'), 'g');
  assert.equal(el('feedAmountDefaultUnit').textContent, 'g');
  assert.deepEqual([...el('feedPortionChips').querySelectorAll('button:not(.hidden-view)')].map(b => b.textContent.trim()),
    ['上次', '20g', '30g', '50g', '整罐']);
  set('feedAmountInput', '30');
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedSplitAutoInfo').textContent, '扣30g，余482g → 452g');
  set('feedAmountInput', '9999');
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedAmountInput').value, '481');
  set('feedAmountInput', '12.5');
  el('feedAmountInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedAmountInput').value, '125');
  el('feedPortionChips').querySelector('[data-portion="30g"]').click();
  assert.equal(el('feedAmountInput').value, '30');
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="can"]').click();
  assert.equal(el('feedAmountInput').value, '0.35罐（约30g）');
  el('feedAmountUnitSwitch').querySelector('[data-feed-unit="g"]').click();
  assert.equal(el('feedAmountInput').value, '30');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs[0].amount, '30g');
  const wetFinal = state.items.find(item => item.id === 'wet-85');
  assert.ok(Math.abs((wetFinal.quantity - 1 + wetFinal.openRemainFraction) * 85 - (481 + 2 / 3 - 30)) < 1e-6);
  ui.closeFeedModal();
  w.localStorage.removeItem('mp_feed_amount_unit');

  const wetThirds = make('wet-thirds', 4, '罐', { unit_net_weight_g: 85, openDaysLimit: 3 });
  reset(wetThirds);
  for (let i = 0; i < 3; i += 1) {
    ui.openFeedModal(wetThirds.id, today);
    await settle();
    el('feedPortionChips').querySelector('[data-frac="0.34"]').click();
    el('feedForm').requestSubmit();
    await settle();
    for (let guard = 0; guard < 3 && !el('confirmModalBackdrop').classList.contains('hidden-view'); guard += 1) {
      el('confirmOkBtn').click();
      await settle();
    }
    ui.closeFeedModal();
    await settle();
  }
  const thirdsFinal = state.items.find(item => item.id === 'wet-thirds');
  assert.equal(thirdsFinal.quantity, 3);
  assert.equal(thirdsFinal.openRemainFraction, 0);
  console.log('Feeding portion display, gram unit and rounding pass');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
