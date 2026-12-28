// 库存测试：喂养分析、分类筛选和已核销。单独跑：node tests/stock/stats.cjs
const assert = require('node:assert/strict');
const { setup, json, boot } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, settle, today, yesterday, el, set, make, reset, renderEveryTab, save, backup, restore, byId, persisted
  } = await setup();

  const weighted = make('weighted', 3, '杯', { unit_net_weight_g: 85, price: 7, currency: 'CNY' });
  const legacyWet = make('legacy-wet', 2, '罐', { price: 250, currency: 'JPY' });
  state.settings.dailyFeedGrams.can = null;
  reset(weighted, legacyWet);
  assert.equal(legacyWet.unit_net_weight_g, null);
  ui.switchTab('stats');
  const canForecastTile = el('categoryStatsGrid').querySelector('.forecast-tile--can');
  assert.equal(canForecastTile.querySelector('.forecast-category .forecast-quantity').textContent, '—');
  assert.match(el('viewSettings').textContent, /用来计算可用天数/);
  assert.doesNotMatch(el('viewSettings').textContent, /有效核销记录至少/);
  w.document.querySelector('#categoryStatsGrid [data-forecast-category="can"]').click();
  assert.equal(w.document.activeElement, el('dailyFeedCan'));
  set('dailyFeedCan', '85');
  ui.switchTab('stats');
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days').getAttribute('aria-label'), '约还能吃 3天');
  assert.match(el('forecastValues').textContent, /21\.00元/);
  assert.match(el('forecastValues').textContent, /500円/);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-empty'), null);
  assert.equal(el('feedingAttentionCount'), null);
  assert.equal(el('feedingAttentionTitle').textContent, '接下来先喂', '没有急事时标题直接写先喂哪批');
  // 零食罐：湿粮卡只算主食，零食卡合并展示，不进「接下来先喂」
  const wetDaysBefore = el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days').textContent;
  const wetTile = () => el('categoryStatsGrid').querySelector('.forecast-tile--can');
  assert.equal(wetTile().querySelector('.fnote-name').textContent.replace(/\s+/g, ''), '湿粮·主食');
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--dry .fnote-sub'), null);
  assert.deepEqual(Array.from(el('categoryStatsGrid').querySelectorAll('.forecast-notes--main > .forecast-tile'), tile => tile.className.match(/forecast-tile--(\w+)/)[1]), ['dry', 'can', 'freeze']);
  const snackBefore = el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent;
  const snackCanItem = make('snack-can', 3, '罐', { usage: 'snack', unit_net_weight_g: 70, brand: '零食罐牌', name: '零食罐甲' });
  state.items.push(snackCanItem);
  ui.renderAll();
  assert.equal(wetTile().querySelector('.forecast-days').textContent, wetDaysBefore, 'snack cans leave wet days unchanged');
  assert.equal(wetTile().querySelector('.forecast-snack-link'), null, 'wet card has no extra snack line');
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent, /3罐/);
  assert.notEqual(el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent, snackBefore);
  {
    // 小卡数量：≥3 项按数量从多到少排；超过 3 项先显示前三项 + 「+N」（宽度不够时由浏览器端 fitMiniQuantities 再收缩）
    const extras = [make('mini-a', 13, '支', { category: 'treat' }), make('mini-b', 1, '袋', { category: 'treat' }), make('mini-c', 1, '瓶', { category: 'treat' })];
    state.items.push(...extras);
    ui.renderAll();
    const qty = el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty');
    const quantities = JSON.parse(qty.dataset.quantities);
    assert.ok(quantities.length >= 4, 'treat card lists every unit');
    assert.equal(quantities[0], '13支', 'largest quantity first');
    assert.match(quantities[1], /3罐/);
    assert.equal(qty.querySelectorAll('.fnote-mini-part:not(.fnote-mini-more)').length, 3, 'top three units shown');
    assert.equal(qty.querySelector('.fnote-mini-more').textContent, '+' + (quantities.length - 3), 'rest merged into +N');
    assert.equal(qty.getAttribute('aria-label'), quantities.join('、'), 'full detail stays available to assistive tech');
    state.items = state.items.filter(item => !extras.includes(item));
    ui.renderAll();
  }
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed="snack-can"]'), null, 'snack cans stay out of the feed queue');
  state.catFilter = 'treat'; state.searchQuery = '罐头'; ui.renderAll(); ui.switchTab('pantry');
  assert.ok(el('pantryList').textContent.includes('零食罐甲'));
  assert.match(el('pantryList').textContent, /罐头/);
  state.searchQuery = ''; state.catFilter = 'all';
  state.items.splice(state.items.indexOf(snackCanItem), 1);
  ui.renderAll();
  ui.switchTab('stats');
  weighted.expDate = utils.shiftDaysFromToday(1);
  legacyWet.isOpened = true;
  legacyWet.openedDate = today;
  state.items.push(make('expired-alert', 2, '杯', { name: '小灶猫饭', expDate: utils.shiftDaysFromToday(-3) }));
  renderEveryTab();
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 2);
  assert.match(el('priorityFeedList').textContent, /legacy-wet3 天内吃完余 1 罐/, '没填克重的开封罐头也提醒');
  assert.match(el('priorityFeedList').textContent, /1 天后到期会剩 ≈170g/);
  assert.equal(el('feedingAttentionTitle').textContent, '需要处理');
  assert.equal(el('feedingExpiredList').textContent, '测试牌 小灶猫饭过期 3 天2杯 · 未开封');
  assert.equal(el('feedingAttentionCount').textContent, '3项');
  // 过期的和要尽快吃的分成两组；标题写清楚点开做什么。
  assert.equal(el('feedingExpiredGroup').querySelector('.attention-head').textContent, '已过期1点开丢弃');
  assert.equal(el('priorityFeedGroup').querySelector('.attention-head').textContent, '接下来先喂早到期的先喂');
  assert.ok(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-result--urgent'));
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed]').dataset.priorityFeed, 'weighted');
  assert.ok(el('expiryMonthTimelineList').querySelector('.feeding-month'));
  state.items = state.items.filter(item => item.id !== 'expired-alert');
  const timelinePeer = make('timeline-peer', 1, '罐', { expDate: weighted.expDate, name: '同月到期商品' });
  state.items.push(timelinePeer);
  renderEveryTab();
  const timeline = el('expiryMonthTimelineList');
  assert.match(el('expiryTimelineCountBadge').textContent, new RegExp('^最近 ' + weighted.expDate.slice(0, 4) + '年' + Number(weighted.expDate.slice(5, 7)) + '月'));
  const month = timeline.querySelector('.feeding-month details');
  assert.equal(month.open, false);
  assert.match(month.querySelector('summary').textContent, /2批共 2 批/);
  month.querySelector('summary').click();
  assert.equal(month.open, true);
  const [, dueMonth, dueDay] = weighted.expDate.split('-').map(Number);
  assert.deepEqual(Array.from(month.querySelectorAll('.feeding-month-products li'), row => row.textContent),
    ['测试牌 weighted', '测试牌 同月到期商品'].map(name => `${name}${dueMonth}月${dueDay}日`), '展开后每一批都有日期，包括第一批');
  state.items.pop();
  const beforeTimelineExamples = state.items;
  state.items = [
    make('timeline-medicine', 1, '支', { category: 'med', brand: '大宠爱', name: '外驱', expDate: utils.shiftDaysFromToday(20) }),
    make('timeline-future', 1, '杯', { expDate: utils.shiftDaysFromToday(547) }),
    make('timeline-past', 1, '杯', { expDate: utils.shiftDaysFromToday(-90) })
  ];
  renderEveryTab();
  assert.equal(el('medStockWatchBox'), null);
  assert.equal(timeline.querySelector('.feeding-month.forecast-result--low .feeding-timeline-med-tag').textContent, '药品');
  assert.match(timeline.querySelector('.feeding-month.forecast-result--low .priority-name').textContent, /大宠爱 外驱/);
  assert.match(timeline.querySelector('.feeding-month.forecast-result--enough .forecast-days').textContent, /547 天后/);
  assert.equal(timeline.querySelector('.feeding-month.forecast-result--urgent'), null);
  const snackTile = el('categoryStatsGrid').querySelector('.forecast-tile--treat');
  assert.ok(snackTile.classList.contains('note--mini'));
  assert.deepEqual(Array.from(el('categoryStatsGrid').querySelectorAll('.forecast-notes--mini > .forecast-tile'), tile => tile.className.match(/forecast-tile--(\w+)/)[1]),
    ['treat', 'supp', 'med', 'supplies']);
  state.items.push(make('timeline-supplement', 1, '瓶', { category: 'supp' }),
    make('weighted-snack', 3, '袋', { category: 'treat', unit_net_weight_g: 20, isOpened: true, openRemainFraction: 0.5 }),
    make('unweighed-snack', 2, '袋', { category: 'treat' }));
  renderEveryTab();
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--treat').title, /共 50g · 部分未填克重/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--treat .fnote-mini-qty').textContent, /5袋/);
  state.items = state.items.filter(item => item.id !== 'weighted-snack');
  renderEveryTab();
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--treat').title, '未填克重');
  state.items = beforeTimelineExamples;
  renderEveryTab();
  el('priorityFeedList').querySelector('[data-priority-feed="weighted"]').click();
  assert.equal(el('feedItemId').value, 'weighted');
  ui.closeFeedModal();
  el('settingsWeightAlert').querySelector('button').click();
  await settle();
  assert.equal(el('fieldId').value, 'legacy-wet');
  assert.equal(w.document.activeElement, el('fieldNetWeight'));
  ui.closeItemModal();
  ui.openRestockModal(weighted);
  assert.equal(el('fieldNetWeight').value, '85');
  assert.equal(el('fieldNetWeight').required, true);
  ui.closeItemModal();
  domain.recordConsumedUnits(weighted, 1, today);
  assert.equal(state.stockHistory[0].unitWeightGrams, 85);
  await settle();
  const firstWeightedSave = await new Promise(resolve =>
    storage.saveToStorage(false, (ok, outcome) => resolve({ ok, outcome })));
  const weightedSave = !firstWeightedSave.ok && storage.isSessionProtected()
    ? await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })))
    : firstWeightedSave;
  assert.equal(weightedSave.ok, true, JSON.stringify({
    firstSave: firstWeightedSave,
    retrySave: weightedSave,
    saveState: storage.getSaveState(),
    writable: storage.canMutate(),
    health: state.storageHealth,
    warning: el('storageWriteWarning').textContent,
    authority: storage.getVerifiedAuthority() && storage.getVerifiedAuthority().status
  }));
  const predictionBackup = (await backup());
  state.settings.dailyFeedGrams.can = null;
  assert.ok((await restore(predictionBackup, false)).ok);
  assert.equal(state.settings.dailyFeedGrams.can, 85);
  ui.renderSettingsView();
  assert.equal(el('dailyFeedCan').value, '85');
  await persisted(s => {
    assert.equal(s.settings.dailyFeedGrams.can, 85);
    assert.equal(s.items.find(row => row.id === 'weighted').unit_net_weight_g, 85);
    assert.equal(s.stockHistory[0].unitWeightGrams, 85);
  });
  console.log('Feeding forecast UI and backup round trip pass');

  const flavorWarnings = make('flavor-warnings', 3, '杯', {
    name: '双莓椰椰餐盒', unit_net_weight_g: 85, openDaysLimit: 5, expDate: utils.shiftDaysFromToday(30),
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'expired', name: '过期口味', perPack: 1, quantity: 1, openedDate: utils.shiftDaysFromToday(-7) },
      { id: 'blueberry', name: '蓝莓兔', perPack: 1, quantity: 1, openedDate: utils.shiftDaysFromToday(-3) },
      { id: 'fresh', name: '草莓', perPack: 1, quantity: 1 }
    ]
  });
  state.statsScopeFilter = 'all';
  state.settings.dailyFeedGrams.can = 85;
  reset(flavorWarnings,
    make('past-food', 1, '杯', { name: '小灶猫饭', expDate: utils.shiftDaysFromToday(-3) }),
    make('near-one', 1, '杯', { unit_net_weight_g: 85, expDate: utils.shiftDaysFromToday(1) }),
    make('near-five', 1, '杯', { unit_net_weight_g: 85, expDate: utils.shiftDaysFromToday(5) }));
  const alertRows = Array.from(el('priorityFeedList').querySelectorAll('.attention-row'));
  assert.equal(el('feedingAttentionCount').textContent, (alertRows.length + el('feedingExpiredList').querySelectorAll('.attention-row').length) + '项');
  assert.equal(alertRows.length, 3);
  assert.match(el('feedingExpiredList').textContent, /小灶猫饭.*过期 3 天/);
  assert.match(el('feedingExpiredList').textContent, /双莓椰椰餐盒 · 过期口味.*开封过期 2 天/);
  assert.equal(el('feedingExpiredList').querySelectorAll('.attention-row').length, 2);
  assert.match(alertRows[1].textContent, /双莓椰椰餐盒 · 蓝莓兔2 天内吃完余 ≈85g/);
  assert.doesNotMatch(el('priorityFeedList').textContent, /小灶猫饭|过期口味/);
  assert.match(el('priorityFeedList').textContent, /双莓椰椰餐盒 · 蓝莓兔/);
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 3);
  assert.doesNotMatch(el('expiryMonthTimelineList').textContent, /小灶猫饭/);
  el('priorityFeedList').querySelector('[data-priority-flavor="blueberry"]').click();
  assert.equal(el('feedFlavorSelect').value, 'blueberry');
  ui.closeFeedModal();

  state.settings.dailyFeedGrams.dry = 50;
  state.settings.dailyFeedGrams.freeze = 0;
  const grassland = make('grassland-risk', 1, '袋', {
    category: 'dry', brand: '爱肯拿 Acana', name: '草原盛宴',
    unit_net_weight_g: 1900, expDate: utils.shiftDaysFromToday(14)
  });
  const higherRisk = make('higher-risk', 1, '袋', {
    category: 'dry', brand: '另一个品牌', name: '更高风险', unit_net_weight_g: 2300,
    expDate: utils.shiftDaysFromToday(20)
  });
  const nearExact = make('near-exact', 1, '袋', {
    category: 'dry', brand: '临期品牌', name: '刚好吃完', unit_net_weight_g: 250,
    expDate: utils.shiftDaysFromToday(5), isOpened: true, openedDate: today
  });
  reset(grassland, higherRisk, nearExact,
    make('no-rate', 1, '袋', { category: 'freeze', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(1) }),
    make('no-weight', 1, '袋', { category: 'dry', expDate: utils.shiftDaysFromToday(1) }),
    make('no-rate-supp', 1, '瓶', { category: 'supp', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(1) }),
    make('expired-dry', 1, '袋', { category: 'dry', unit_net_weight_g: 100, expDate: yesterday }));
  const warnings = Array.from(el('priorityFeedList').querySelectorAll('.attention-row'));
  assert.equal(el('feedingAttentionCount').textContent, '6项');
  // 7 天内的都列（营养品、没填克重或每日量的也算），先显示 3 项。
  const rowTexts = () => Array.from(el('priorityFeedList').querySelectorAll('.attention-row'), row => row.textContent);
  assert.ok(warnings.slice(0, 3).every(row => /1 天后到期余 (1 (袋|瓶)|100g)/.test(row.textContent)), rowTexts().join());
  assert.doesNotMatch(el('priorityFeedList').textContent, /expired-dry/);
  assert.match(el('feedingExpiredList').textContent, /expired-dry/);
  const moreUrgent = el('priorityFeedGroup').querySelector('.attention-toggle');
  assert.equal(moreUrgent.textContent, '展开全部急件（共 4项）');
  moreUrgent.click(); await settle();
  assert.match(rowTexts()[3], /临期品牌 刚好吃完5 天后到期余 ≈250g记喂食/);
  moreUrgent.click(); await settle();
  // 几批加起来吃不完：早到期的先吃，5 天吃 250 克，再 9 天吃 450 克，再 6 天吃 300 克。
  const surplus = () => el('priorityFeedList').querySelector('[data-surplus="dry"]');
  assert.equal(surplus().textContent, '猫粮加起来吃不完20 天内会剩 ≈3,450g');
  assert.equal(surplus().querySelectorAll('img').length, 2);
  surplus().click();
  assert.equal(surplus().getAttribute('aria-expanded'), 'true');
  assert.equal(surplus().textContent, '猫粮加起来吃不完会剩 ≈3,450g');
  assert.deepEqual(rowTexts().slice(3), ['爱肯拿 Acana 草原盛宴14 天后到期会剩 ≈1,450g记喂食', '另一个品牌 更高风险20 天后到期会剩 ≈2,000g记喂食']);
  assert.equal(w.localStorage.getItem('mp_feed_surplus_expanded'), 'dry', '下次打开还是展开的');
  el('priorityFeedList').querySelector('[data-priority-feed="grassland-risk"]').click();
  assert.equal(el('feedItemId').value, grassland.id);
  set('feedAmountInput', '50g');
  if (el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs.length, 1);
  assert.equal(state.logs[0].itemId, grassland.id);

  const extraRisk = make('extra-risk', 1, '袋', {
    category: 'dry', brand: '额外品牌', name: '更多风险', unit_net_weight_g: 400,
    expDate: utils.shiftDaysFromToday(5)
  });
  reset(grassland, higherRisk, nearExact, extraRisk);
  surplus().click();
  assert.equal(surplus().getAttribute('aria-expanded'), 'false');
  el('priorityFeedList').querySelector('[data-priority-feed="near-exact"]').click();
  assert.equal(el('feedItemId').value, nearExact.id);
  ui.closeFeedModal();

  // 没有急事时，每类粮各写该先喂的一批；开封的按保鲜期排，不按包装上的日期。
  reset(make('sealed-first', 1, '袋', { category: 'dry', name: '早到期没开封', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(40) }),
    make('opened-first', 1, '袋', { category: 'dry', name: '开封的', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(400), isOpened: true, openedDate: today, openDaysLimit: 30, openRemainFraction: 0.5 }),
    make('only-freeze', 1, '袋', { category: 'freeze', name: '冻干', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(300) }));
  assert.equal(el('feedingAttentionCount'), null);
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 2);
  assert.match(rowTexts()[0], /开封的\d+ 天内吃完余 50g记喂食/);
  assert.match(rowTexts()[1], /冻干300 天后到期余 100g记喂食/);

  // 7 天以后才到期、又吃得完的，只在到期时间轴里提醒。
  reset(make('near-seven', 1, '袋', { category: 'dry', name: '七天', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(7) }),
    make('near-eight', 1, '袋', { category: 'dry', name: '八天', unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(8) }));
  assert.match(el('priorityFeedList').textContent, /七天7 天后到期余 100g/);
  assert.doesNotMatch(el('priorityFeedList').textContent, /八天/);
  assert.match(el('expiryMonthTimelineList').textContent, /八天/);
  assert.equal(el('feedingExpiredGroup').classList.contains('hidden-view'), true);

  const blockedRisk = make('blocked-risk', 2, '罐', {
    unit_net_weight_g: 100, expDate: utils.shiftDaysFromToday(1),
    isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2
  });
  state.settings.dailyFeedGrams.can = 50;
  reset(blockedRisk);
  assert.match(el('priorityFeedList').textContent, /请先处理已过期开封件/);
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed]'), null);
  assert.equal(el('priorityFeedList').querySelector('button'), null);
  assert.ok(el('feedingExpiredList').querySelector('[data-discard-item="blocked-risk"]'));

  const monthItems = Array.from({ length: 6 }, (_, index) => {
    const date = new w.Date();
    date.setDate(1);
    date.setMonth(date.getMonth() + index + 1);
    return make('future-month-' + index, 1, '杯', {
      expDate: date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-01'
    });
  });
  const undatedLitter = make('no-expiry-litter', 2, '袋', {
    name: '流せる木製猫砂', category: 'supplies', expDate: '', price: 50, currency: 'CNY'
  });
  const datedLitter = make('dated-litter', 1, '袋', {
    name: '流せる木製猫砂', category: 'supplies', expDate: monthItems[0].expDate, price: 25, currency: 'CNY'
  });
  state.catFilter = 'all';
  state.pantryPageSize = 50;
  reset(...monthItems, undatedLitter, datedLitter, make('no-expiry', 1, '杯', { name: '没有填写日期的商品', expDate: '' }));
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 5);
  assert.equal(el('expiryTimelineCountBadge').textContent,
    '最近 ' + monthItems[0].expDate.slice(0, 4) + '年' + Number(monthItems[0].expDate.slice(5, 7)) + '月 · 共 6 个月');
  assert.match(timeline.querySelector('[data-toggle-timeline]').textContent, /共 6条/);
  timeline.querySelector('[data-toggle-timeline]').click();
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 6);
  assert.doesNotMatch(timeline.textContent, /未标注|没有填写日期的商品/);
  const firstMonth = timeline.querySelector('.feeding-month details');
  assert.match(firstMonth.querySelector('summary').textContent, /2批共 2 批/);
  assert.match(firstMonth.textContent, /流せる木製猫砂/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies .fnote-mini-qty').textContent, /\S/);
  assert.match(el('forecastValues').textContent, /125\.00元/);
  assert.ok(el('pantryList').querySelector('[data-id="no-expiry-litter"]'));
  timeline.querySelector('[data-toggle-timeline]').click();
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 5);
  reset(undatedLitter);
  assert.equal(el('expiryTimelineCountBadge').textContent, '共 0 个月');
  assert.equal(timeline.querySelectorAll('.feeding-month').length, 0);
  state.pantryPageSize = 5;

  reset(make('cny-value', 1, '杯', { price: 5, currency: 'CNY' }),
    make('jpy-value', 1, '杯', { price: 500, currency: 'JPY' }));
  assert.equal(el('forecastValueLabel').textContent, '在库价值');
  assert.deepEqual(Array.from(el('forecastValues').querySelectorAll('strong'), amount => amount.textContent), ['5.00元', '500円']);
  reset(make('med-tile', 1, '支', { category: 'med' }),
    make('supply-tile', 1, '袋', { category: 'supplies' }));
  const medicationTile = el('categoryStatsGrid').querySelector('.forecast-tile--med');
  const everydayTile = el('categoryStatsGrid').querySelector('.forecast-tile--supplies');
  assert.equal(medicationTile.nextElementSibling, everydayTile);
  assert.equal(everydayTile.querySelector('.supply-summary-badge'), null);
  assert.equal(everydayTile.querySelector('.forecast-notices'), null);

  const noRemainder = make('no-remainder', 1, '杯', {
    name: '同名余量商品', unit_net_weight_g: 85, isOpened: true, openedDate: today
  });
  reset(noRemainder);
  const wetTotal = () => el('categoryStatsGrid').querySelector('.forecast-tile--can .fnote-total').textContent;
  assert.equal(wetTotal(), '共 ≈85g');
  noRemainder.openRemainFraction = 0.5;
  // 示例、没填净含量、过期的不算在合计里，没填余量也不影响
  state.items.unshift(
    make('sample-open', 1, '杯', { isSample: true, isOpened: true, openedDate: today, unit_net_weight_g: 85 }),
    make('expired-pack-open', 1, '杯', { isOpened: true, openedDate: today, unit_net_weight_g: 85, expDate: yesterday }),
    make('expired-open', 2, '杯', { isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2, unit_net_weight_g: 85 })
  );
  renderEveryTab();
  assert.equal(wetTotal(), '共 128g');
  console.log('Feeding analysis warnings, timeline and estimated totals pass');
  reset(make('brand-food', 2, '杯', { brand: '普通品牌' }),
    make('brand-supp', 1, '袋', { brand: '营养品牌', category: 'supp' }));
  const brandScope = key => el('brandScopeBar').querySelector('[data-brand-scope="' + key + '"]').click();
  assert.deepEqual(Array.from(el('brandScopeBar').querySelectorAll('button'), button => button.textContent.trim()),
    ['全部 2', '食品 1', '营养品 1', '药品 0', '日用品 0']);
  brandScope('all');
  assert.equal(el('brandStatsList').querySelectorAll('.brand-list-entry').length, 2);
  const brandEntry = el('brandStatsList').querySelector('.brand-list-summary');
  for (const entry of el('brandStatsList').querySelectorAll('.brand-list-summary')) {
    const avatar = entry.querySelector('svg.brand-avatar');
    assert.equal(avatar.querySelector('path').getAttribute('d'),
      'M3 15 L5 3 L14 10 H22 L31 3 L33 15 Q40 34 18 34 Q-4 34 3 15Z');
    assert.equal(avatar.children.length, 2);
    assert.equal(avatar.querySelector('text').textContent, Array.from(entry.dataset.brandToggle)[0].toUpperCase());
  }
  assert.equal(brandEntry.getAttribute('aria-expanded'), 'false');
  assert.ok(brandEntry.nextElementSibling.hasAttribute('inert'));
  brandEntry.click();
  assert.equal(brandEntry.getAttribute('aria-expanded'), 'true');
  assert.ok(!brandEntry.nextElementSibling.hasAttribute('inert'));
  brandEntry.click();
  assert.equal(brandEntry.getAttribute('aria-expanded'), 'false');
  assert.ok(el('brandShowAllBtn').classList.contains('hidden-view'));
  brandScope('supp');
  assert.equal(el('brandStatsList').querySelectorAll('.brand-list-entry').length, 1);
  assert.match(el('brandStatsList').textContent, /营养品牌/);
  brandScope('med');
  assert.equal(el('brandStatsList').textContent, '这个分类还没有品牌');
  assert.equal(el('brandScopeBar').querySelector('[data-brand-scope="med"]').getAttribute('aria-pressed'), 'true');
  reset(
    make('empty-rated', 0, '杯', { brand: '空库存品牌', name: '空库存食品', palatability: 'love' }),
    make('discard-rated', 0, '杯', { brand: '丢弃品牌', name: '丢弃食品', palatability: 'love', discardedCount: 1 }),
    make('in-stock-rated', 2, '杯', { brand: '在库品牌', name: '在库食品', palatability: 'love' })
  );
  state.statsPalGroup = 'food';
  state.statsTierTab = 'all';
  brandScope('all');
  const palRow = name => Array.from(el('palTierCardsList').querySelectorAll('.pal-record-row'))
    .find(row => row.textContent.includes(name));
  assert.match(palRow('空库存食品').textContent, /暂无库存/);
  assert.match(palRow('丢弃食品').textContent, /已核销\/断货/);
  assert.match(palRow('在库食品').textContent, /在库 2杯/);
  const brandStock = brand => el('brandStatsList').querySelector('[data-brand-toggle="' + brand + '"]')
    .nextElementSibling.querySelector('.brand-product-stock').textContent;
  assert.equal(brandStock('空库存品牌'), '暂无库存');
  assert.equal(brandStock('丢弃品牌'), '已核销');
  assert.equal(brandStock('在库品牌'), '余 2杯');
  reset(make('recent-dry', 2, '袋', { name: '猫粮甲', category: 'dry', price: 64.25, currency: 'CNY' }),
    make('recent-wet', 1, '杯', { name: '湿粮甲', price: 5754, currency: 'JPY' }));
  state.logs = ['recent-wet', 'recent-dry', 'recent-wet'].map((itemId, index) =>
    domain.sanitizeLog({ id: 'recent-' + index, date: today, itemId, category: byId(itemId).category }));
  state.logs.push(domain.sanitizeLog({ id: 'recent-care', date: today, category: 'med', name: '药品记录' }));
  state.logs.push(domain.sanitizeLog({
    id: 'recent-future', date: utils.shiftDaysFromDate(today, 1), itemId: 'recent-dry', category: 'dry'
  }), domain.sanitizeLog({
    id: 'recent-too-old', date: utils.shiftDaysFromDate(today, -30), itemId: 'recent-dry', category: 'dry'
  }));
  renderEveryTab();
  brandScope('all');
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '3');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-can .pref-pill').textContent, '2次·66.7%');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-can .pref-product').textContent, '湿粮甲');
  assert.equal(el('recent30PrefBox').querySelector('.pref-cat-can .pref-brand').textContent, '测试牌');
  const careCard = kind => el('recent30CareBox').querySelector('.pref-cat-' + kind);
  const careCounts = () => ['med', 'nursing', 'supp'].map(kind => careCard(kind)?.querySelector('.pref-pill').textContent ?? '');
  const careProjects = () => Array.from(careCard('nursing').querySelectorAll('li'), row => row.textContent);
  const careProducts = kind => Array.from(careCard(kind).querySelectorAll('.pref-row'), row => Array.from(row.querySelectorAll('.pref-brand, .pref-product, .pref-count b'), node => node.textContent).join(' '));
  assert.deepEqual(careCounts(), ['1次', '', '']);
  assert.equal(el('recent30CareBox').querySelector('.care-none').textContent, '护理、营养品暂无记录');
  const recentFoodAndMed = state.logs.slice();
  state.logs.push(domain.sanitizeLog({ id: 'recent-supp', date: today, category: 'supp', brand: '营养牌', name: '营养粉' }),
    domain.sanitizeLog({ id: 'recent-nursing', date: today, category: 'med', careType: 'nursing', careProjects: ['梳毛', '剪指甲'] }),
    domain.sanitizeLog({ id: 'old-nursing', date: utils.shiftDaysFromDate(today, -30), category: 'med', careType: 'nursing', careProjects: ['洗澡'] }));
  renderEveryTab();
  assert.deepEqual(careCounts(), ['1次', '2次', '1次']);
  assert.equal(el('recent30CareBox').querySelector('.care-none'), null);
  assert.deepEqual(careProducts('supp'), ['营养牌 营养粉 1']);
  assert.deepEqual(careProjects(), ['梳毛 1次今天', '剪指甲 1次今天']);
  // 喂食、健康与护理点文字切换，默认看喂食
  const recentShown = () => ['recent30PrefBox', 'recent30CareBox'].map(id => !el(id).classList.contains('hidden-view'));
  assert.deepEqual(recentShown(), [true, false]);
  assert.equal(el('recent30Switch').querySelector('[data-recent="care"] b').textContent, '4');
  el('recent30Switch').querySelector('[data-recent="care"]').click();
  assert.deepEqual(recentShown(), [false, true]);
  renderEveryTab();
  assert.deepEqual(recentShown(), [false, true], '重新整理数据后还停在这边');
  el('recent30Switch').querySelector('[data-recent="food"]').click();
  assert.doesNotMatch(el('recent30CareBox').textContent, /洗澡/);
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '3');
  state.logs = state.logs.filter(entry => entry.id === 'recent-nursing');
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '0');
  assert.match(el('recent30PrefBox').textContent, /暂无普通食品记录/);
  assert.deepEqual(careCounts(), ['', '2次', '']);
  state.logs = recentFoodAndMed;
  renderEveryTab();
  assert.equal(el('brandStatsList').querySelector('.brand-list-spend').textContent, '128.50元');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌购入额占比（人民币）');
  const brandCurrency = currency => el('brandCurrencyBar').querySelector('[data-brand-currency="' + currency + '"]').click();
  assert.equal(el('brandCurrencyBar').querySelector('[data-brand-currency="CNY"]').getAttribute('aria-pressed'), 'true');
  brandCurrency('JPY');
  assert.equal(el('brandStatsList').querySelector('.brand-list-spend').textContent, '5,754円');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌购入额占比（日元）');
  assert.equal(el('brandCurrencyBar').querySelector('[data-brand-currency="JPY"]').getAttribute('aria-pressed'), 'true');
  assert.doesNotMatch(el('brandStatsList').textContent, /128\.50/);
  brandCurrency('CNY');
  assert.deepEqual(Array.from(el('forecastValues').querySelectorAll('strong'), amount => amount.textContent), ['128.50元', '5,754円']);
  const rankingBrands = Array.from({ length: 7 }, (_, index) =>
    make('ranking-' + index, 1, '杯', { brand: '品牌' + index, name: '食品' + index, price: (index + 1) * 10, currency: 'CNY' }));
  rankingBrands.push(make('ranking-med', 1, '片', { brand: '品牌0', category: 'med', name: '药品', price: 20, currency: 'CNY' }),
    make('ranking-jpy', 1, '杯', { brand: '日元品牌', price: 9000.6, currency: 'JPY' }));
  reset(...rankingBrands);
  state.settings.defaultCurrency = 'CNY';
  state.brandSort = 'spend';
  brandScope('all');
  let brandButtons = Array.from(el('brandStatsList').querySelectorAll('[data-brand-toggle]'));
  assert.equal(brandButtons.length, 6);
  assert.equal(brandButtons[0].dataset.brandToggle, '品牌6');
  assert.equal(brandButtons[0].querySelector('.brand-list-spend').textContent, '70.00元');
  assert.match(brandButtons[0].querySelector('.brand-spend-track').getAttribute('aria-label'), /23\.33%/);
  assert.equal(el('brandShowAllBtn').textContent, '显示全部 7个品牌');
  brandButtons[0].click();
  brandButtons[1].click();
  assert.equal(brandButtons[0].getAttribute('aria-expanded'), 'false');
  assert.equal(brandButtons[1].getAttribute('aria-expanded'), 'true');
  assert.ok(brandButtons[1].nextElementSibling.querySelector('.brand-product-stock.is-low'));
  el('brandShowAllBtn').click();
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 7);
  assert.equal(el('brandShowAllBtn').textContent, '收起');
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="日元品牌"]'), null);
  brandCurrency('JPY');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 1);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle]').dataset.brandToggle, '日元品牌');
  assert.equal(el('brandStatsList').querySelector('.brand-list-spend').textContent, '9,001円');
  assert.match(el('brandStatsList').querySelector('.brand-spend-track').getAttribute('aria-label'), /100%/);
  assert.equal(el('brandShowAllBtn').getAttribute('aria-expanded'), 'false');
  assert.ok(el('brandShowAllBtn').classList.contains('hidden-view'));
  brandCurrency('CNY');
  el('brandSortBtn').click();
  assert.equal(el('brandSortBtn').textContent.trim(), '排序：在库款数');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌购入额占比（人民币）');
  assert.match(el('brandSortBtn').getAttribute('aria-label'), /当前按在库款数排序/);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle]').dataset.brandToggle, '品牌0');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 6);
  assert.equal(el('brandShowAllBtn').getAttribute('aria-expanded'), 'false');
  brandScope('med');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 1);
  assert.equal(el('brandCurrencyNote').textContent, '各品牌本分类购入额占全部购入额的比例（人民币）');
  brandCurrency('JPY');
  assert.equal(el('brandCurrencyNote').textContent, '各品牌本分类购入额占全部购入额的比例（日元）');
  brandCurrency('CNY');
  assert.match(el('brandStatsList').querySelector('.brand-spend-track').getAttribute('aria-label'), /6\.67%/);
  assert.ok(el('brandShowAllBtn').classList.contains('hidden-view'));
  state.settings.defaultCurrency = 'JPY';
  state.brandCurrency = '';
  state.brandSort = 'spend';
  brandScope('all');
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle]').dataset.brandToggle, '日元品牌');
  assert.match(el('brandStatsList').querySelector('.brand-spend-track').getAttribute('aria-label'), /100%/);
  state.settings.defaultCurrency = 'CNY';
  state.brandCurrency = '';
  state.brandSort = 'spend';
  reset(make('mixed-cny', 2, '袋', { category: 'dry', brand: '双币品牌', name: '同款猫粮', price: 10, currency: 'CNY' }),
    make('mixed-jpy', 3, '袋', { category: 'dry', brand: '双币品牌', name: '同款猫粮', price: 500, currency: 'JPY' }),
    make('jpy-med', 1, '片', { category: 'med', brand: '日元药品', price: 100, currency: 'JPY' }),
    make('cny-unpriced', 1, '杯', { brand: '无价格品牌', price: 0, currency: 'CNY' }),
    make('manual-only', 0, '杯', { brand: '未入库品牌', manualFeedArchive: true }));
  brandScope('all');
  assert.deepEqual(Array.from(el('brandScopeBar').querySelectorAll('button'), button => button.textContent.trim()),
    ['全部 2', '食品 2', '营养品 0', '药品 0', '日用品 0']);
  let mixedBrand = el('brandStatsList').querySelector('[data-brand-toggle="双币品牌"]');
  assert.equal(mixedBrand.querySelector('.brand-list-spend').textContent, '20.00元');
  mixedBrand.click();
  assert.match(mixedBrand.nextElementSibling.textContent, /余 2袋/);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="无价格品牌"] .brand-list-spend').textContent, '暂无金额');
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="未入库品牌"]'), null);
  brandCurrency('JPY');
  assert.deepEqual(Array.from(el('brandScopeBar').querySelectorAll('button'), button => button.textContent.trim()),
    ['全部 2', '食品 1', '营养品 0', '药品 1', '日用品 0']);
  mixedBrand = el('brandStatsList').querySelector('[data-brand-toggle="双币品牌"]');
  assert.equal(mixedBrand.querySelector('.brand-list-spend').textContent, '1,500円');
  assert.match(mixedBrand.querySelector('.brand-spend-track').getAttribute('aria-label'), /93\.75%/);
  mixedBrand.click();
  assert.match(mixedBrand.nextElementSibling.textContent, /余 3袋/);
  assert.equal(el('brandStatsList').querySelector('[data-brand-toggle="无价格品牌"]'), null);
  brandScope('med');
  assert.equal(el('brandStatsList').querySelectorAll('[data-brand-toggle]').length, 1);
  brandCurrency('CNY');
  assert.equal(el('brandStatsList').textContent, '这个分类还没有品牌');
  brandScope('all');
  state.brandCurrency = '';
  reset(make('large-brand', 1, '杯', { brand: '大品牌', price: 1000, currency: 'CNY' }),
    make('tiny-brand', 1, '杯', { brand: '小品牌', price: 0.01, currency: 'CNY' }));
  const tinyTrack = el('brandStatsList').querySelector('[data-brand-toggle="小品牌"] .brand-spend-track');
  assert.match(tinyTrack.getAttribute('aria-label'), /小于 0\.01%/);
  assert.ok(tinyTrack.querySelector('span'));
  set('priceCurrencyUnit', 'JPY');
  assert.equal(el('priceCurrencyUnit').value, 'JPY');
  assert.equal(el('fieldPrice').step, '1');
  set('priceCurrencyUnit', 'CNY');
  assert.equal(el('priceCurrencyUnit').value, 'CNY');
  assert.equal(el('fieldPrice').step, '0.01');
  assert.equal(el('fieldPrice').placeholder, '0.00');
  set('priceCurrencyUnit', 'JPY');
  assert.equal(el('fieldPrice').placeholder, '0');
  // 新增商品表单取设置里的默认币种；复购沿用原批次币种
  state.settings.defaultCurrency = 'JPY';
  ui.openAddModal();
  assert.equal(el('priceCurrencyUnit').value, 'JPY');
  assert.equal(el('fieldPrice').placeholder, '0');
  ui.closeItemModal();
  state.settings.defaultCurrency = 'CNY';
  ui.openAddModal();
  assert.equal(el('priceCurrencyUnit').value, 'CNY');
  ui.closeItemModal();
  reset();
  state.logs = [];
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '0');
  assert.match(el('recent30PrefBox').textContent, /暂无喂食记录/);
  assert.deepEqual(careCounts(), ['', '', '']);
  assert.equal(el('recent30CareBox').querySelector('.care-none').textContent, '用药、护理、营养品暂无记录');

  const longCareName = '很长的药品名称'.repeat(12);
  state.logs = [
    ...['干粮一', '干粮二', '干粮三'].map((name, index) =>
      domain.sanitizeLog({ id: 'rank-dry-' + index, date: today, category: 'dry', name, brand: '品牌' })),
    domain.sanitizeLog({ id: 'rank-freeze', date: today, category: 'freeze', name: '冻干' }),
    ...[longCareName, '药品二', '药品三'].map((name, index) =>
      domain.sanitizeLog({ id: 'care-med-' + index, date: today, category: 'med', name, brand: index === 1 ? '药品牌' : '' })),
    domain.sanitizeLog({ id: 'care-med-repeat', date: today, category: 'med', name: '药品二', brand: '药品牌' }),
    domain.sanitizeLog({ id: 'care-med-other-brand', date: today, category: 'med', name: '药品二', brand: '另一品牌' }),
    domain.sanitizeLog({ id: 'care-projects', date: today, category: 'med', careType: 'nursing', careProjects: ['梳毛', '刷牙', '剪指甲'] }),
    domain.sanitizeLog({ id: 'care-supp', date: today, category: 'supp', name: '营养品一' }),
    domain.sanitizeLog({ id: 'care-supp-repeat', date: today, category: 'supp', name: '营养品一' })
  ];
  renderEveryTab();
  const foodBox = el('recent30PrefBox');
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '4');
  assert.equal(foodBox.querySelectorAll('.pref-bar-seg').length, 2);
  assert.equal(foodBox.querySelector('.pref-cat-dry .pref-pill').textContent, '3次·75%');
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-freeze .pref-pill').textContent, '1次·25%');
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-can'), null);
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-freeze .pref-spec'), null);
  const dryGroup = foodBox.querySelector('.pref-card.pref-cat-dry');
  assert.equal(dryGroup.querySelectorAll('.pref-row').length, 3);
  assert.ok(dryGroup.querySelector('.pref-icon .record-category-icon--dry'));
  assert.equal(dryGroup.querySelector('.pref-cat-name').textContent, '猫粮');
  assert.equal(dryGroup.querySelector('.pref-summary').textContent, '0g·吃1天');
  assert.ok(foodBox.querySelector('.pref-cat-freeze .pref-icon .record-category-icon--freeze'));
  assert.equal(dryGroup.querySelector('.pref-count b').textContent, '1');
  assert.equal(dryGroup.querySelector('.pref-count small').textContent, '次');
  assert.equal(dryGroup.querySelector('.pref-name').title, '品牌 · 干粮一');
  assert.match(dryGroup.textContent, /干粮三/);
  assert.equal(dryGroup.querySelector('details'), null);
  state.logs.push(domain.sanitizeLog({ id: 'rank-treat', date: today, category: 'treat', name: '零食' }));
  renderEveryTab();
  assert.equal(el('recent30Switch').querySelector('[data-recent=\"food\"] b').textContent, '5');
  assert.equal(foodBox.querySelector('.pref-cat-treat .pref-pill').textContent, '1次·20%');
  assert.equal(foodBox.querySelector('.pref-cat-treat .pref-cat-name').textContent, '零食');
  assert.ok(foodBox.querySelector('.pref-cat-treat .pref-icon .record-category-icon--treat'));
  assert.equal(foodBox.querySelector('.pref-card.pref-cat-other'), null);
  assert.deepEqual(careCounts(), ['5次', '3次', '2次']);
  assert.deepEqual(careProducts('med'), ['药品牌 药品二 2', longCareName + ' 1', '药品三 1', '另一品牌 药品二 1'], '次数多的在前，同名不同品牌分开，长名字写全');
  assert.equal(careCard('med').querySelector('.pref-summary').textContent, '今天');
  assert.deepEqual(careProducts('supp'), ['营养品一 2']);
  assert.deepEqual(careProjects(), ['梳毛 1次今天', '刷牙 1次今天', '剪指甲 1次今天']);
  // 护理按项目算上次几天前；自己填的一次写了几样，按样分开
  const daysAgo = days => utils.shiftDaysFromDate(today, -days);
  state.logs = [
    domain.sanitizeLog({ id: 'care-a', date: daysAgo(9), category: 'med', careType: 'nursing', careProjects: ['刷牙', '剪毛、清洁眼角'] }),
    domain.sanitizeLog({ id: 'care-b', date: daysAgo(3), category: 'med', careType: 'nursing', careProjects: ['刷牙'] }),
    domain.sanitizeLog({ id: 'care-c', date: daysAgo(12), category: 'med', name: '滴剂' })
  ];
  renderEveryTab();
  assert.deepEqual(careProjects(), ['刷牙 2次3 天前', '剪毛 1次9 天前', '清洁眼角 1次9 天前']);
  assert.equal(careCard('med').querySelector('.pref-summary').textContent, '上次 12 天前');

  const nearDate = utils.shiftDaysFromToday(1);
  reset(make('near-wet-a', 2, '杯', { name: '同名湿粮', spec: '50g', expDate: nearDate }),
    make('near-wet-b', 1, '杯', { name: '同名湿粮', spec: '50g', expDate: nearDate }),
    make('near-wet-c', 1, '杯', { name: '同名湿粮', spec: '85g', expDate: nearDate }),
    make('near-med', 1, '支', { category: 'med', expDate: nearDate }),
    make('fresh-med', 1, '支', { category: 'med' }));
  ui.switchTab('stats');
  assert.equal(el('statsScopeBar'), null);
  assert.equal(el('priorityFeedList').querySelectorAll('.attention-row').length, 3, '没填克重的也提醒，药品不算');
  for (const id of ['near-wet-a', 'near-wet-b', 'near-wet-c']) {
    const item = byId(id);
    domain.appendFeedingLog({ date: today, itemId: id, category: item.category, brand: item.brand, name: item.name });
  }
  state.items = state.items.filter(item => item.id !== 'near-wet-b');
  renderEveryTab();
  assert.deepEqual(Array.from(el('recent30PrefBox').querySelectorAll('.pref-product'), node => node.textContent),
    ['同名湿粮', '同名湿粮']);
  assert.deepEqual(Array.from(el('recent30PrefBox').querySelectorAll('.pref-spec'), node => node.textContent),
    ['50g', '85g']);
  assert.match(el('recent30PrefBox').querySelector('.pref-product').closest('.pref-row').textContent, /2次/);

  const oldBundle = make('old-bundle', 3, '罐', {
    subtype: '罐头', prodDate: '2026-01-10', unit_net_weight_g: 85.5,
    price: 3.333, location: '蓝色铁皮柜', batchCode: '历史渠道与批号', palatability: 'ok',
    purchasePackaging: { count: 1, size: 4, outerUnit: '组' },
    flavors: [
      { id: 'chicken', name: '鸡', perPack: 2, quantity: 1, spec: '旧规格', openedDate: yesterday },
      { id: 'fish', name: '鱼', perPack: 2, quantity: 2 }
    ]
  });
  reset(oldBundle);
  state.catFilter = 'all';
  ui.openAddModal();
  await settle();
  assert.equal(el('stockFormMore').open, false);
  assert.equal(el('requiredProgressText').textContent, '必填 1/5');
  assert.equal(el('fieldNetWeight').placeholder, '1500');
  assert.deepEqual(Array.from(el('shelfPresetsBar').querySelectorAll('button'), button => button.dataset.presetMonths), ['12', '18', '21', '24']);
  const shelf21 = el('shelfPresetsBar').querySelector('[data-preset-months="21"]');
  shelf21.click();
  assert.equal(el('fieldShelfValue').value, '21');
  assert.equal(el('fieldShelfUnit').value, 'months');
  assert.equal(shelf21.getAttribute('aria-pressed'), 'true');
  assert.equal(el('stockDateEstimateText').textContent, '填保质期后自动推算');
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  assert.deepEqual(Array.from(el('shelfPresetsBar').querySelectorAll('button'), button => button.dataset.presetMonths), ['18', '24', '36']);
  el('stockDateMode').querySelector('[data-stock-date="expiry"]').click();
  set('fieldExpDate', '2029-05-12');
  el('shelfPresetsBar').querySelector('[data-preset-months="36"]').click();
  assert.equal(el('fieldProdDate').value, '2026-05-13');
  assert.equal(el('fieldExpDate').value, '2029-05-12');
  assert.match(el('stockDateEstimateText').textContent, /生产日期：2026-05-13/);
  el('stockDateMode').querySelector('[data-stock-date="production"]').click();
  assert.match(el('stockDateEstimateText').textContent, /到期日期：2029-05-12/);
  ui.openAddModal();
  await settle();
  assert.equal(el('fieldProdDate').value, '');
  assert.equal(el('fieldExpDate').value, '');
  assert.equal(el('palatabilityGroup').querySelector('.active'), null);
  el('saveItemBtn').click();
  assert.equal(w.document.activeElement, el('fieldBrand'));
  el('modalCatSelector').querySelector('[data-form-cat="can"]').click();
  for (const [subtype, unit] of [['餐盒', '杯'], ['罐头', '罐'], ['餐包', '包']]) {
    set('fieldSubtype', subtype);
    assert.equal(el('fieldUnit').value, unit);
  }
  assert.equal(el('fieldNetWeight').placeholder, '40 / 50');
  assert.equal(el('fieldUnit').disabled, false);
  set('fieldSubtype', '餐盒');
  assert.equal(el('fieldUnit').value, '杯');
  set('fieldSubtype', '');
  assert.equal(el('fieldUnit').value, '罐');
  assert.equal(el('fieldNetWeightLabel').textContent, '每罐净含量');
  set('fieldSubtype', '罐头');
  set('fieldBrand', oldBundle.brand);
  set('fieldName', oldBundle.name);
  assert.equal(el('fieldNetWeight').value, '85.5');
  assert.equal(el('fieldProdDate').value, '2026-01-10');
  assert.equal(el('productionDatePending').classList.contains('hidden-view'), false);
  el('fieldProdDate').click();
  assert.equal(el('productionDatePending').classList.contains('hidden-view'), true);
  el('fieldLocation').value = '蓝色铁皮柜上';
  el('fieldLocation').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('locationSuggestion').querySelector('button').click();
  assert.equal(el('fieldLocation').value, '蓝色铁皮柜');
  el('fieldPackagingEnabled').click();
  set('fieldPackCount', '2');
  set('fieldPackSize', '4');
  assert.equal(el('fieldQty').value, '8');
  assert.equal(el('fieldQty').readOnly, true);
  el('fieldPackagingEnabled').click();
  assert.equal(el('fieldQty').value, '1');
  assert.equal(el('fieldQty').readOnly, false);
  el('fieldPackagingEnabled').click();
  el('fieldMixedFlavors').click();
  assert.equal(el('flavorProgress').children.length, 1);
  el('fieldMixedFlavors').click();
  assert.equal(el('flavorRows').children.length, 0);
  el('fieldMixedFlavors').click();
  const chooseFlavor = name => el('flavorSuggestions').querySelector('[data-suggest-flavor="' + name + '"]').click();
  chooseFlavor('鸡');
  chooseFlavor('鱼');
  const flavorRows = el('flavorRows').querySelectorAll('.flavor-row');
  assert.equal(flavorRows[0].querySelector('[data-flavor-count]').value, '0');
  assert.ok(el('flavorSuggestions').querySelector('[data-suggest-flavor="鸡"]').classList.contains('hidden-view'));
  assert.equal(flavorRows[0].querySelector('[data-flavor-name-display]').textContent, '鸡');
  flavorRows[0].querySelector('[data-flavor-name-display]').click();
  assert.equal(w.document.activeElement, flavorRows[0].querySelector('[data-flavor-name]'));
  flavorRows[0].querySelector('[data-flavor-name]').blur();
  for (const row of flavorRows) row.querySelector('[data-flavor-step="1"]').click();
  assert.match(el('flavorSummary').textContent, /已分配 2\/8 罐 · 还差 6 罐/);
  assert.equal(el('saveItemBtn').textContent, '保存入库');
  el('saveItemBtn').click();
  assert.equal(state.items.length, 1);
  assert.equal(w.document.activeElement, el('flavorSummary'));
  const firstFlavorCount = flavorRows[0].querySelector('[data-flavor-count]');
  firstFlavorCount.value = '8';
  firstFlavorCount.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('flavorSummary').textContent, '已超出 1 罐');
  assert.equal(flavorRows[1].querySelector('[data-flavor-step="1"]').disabled, true);
  firstFlavorCount.value = '1';
  firstFlavorCount.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(flavorRows[1].querySelector('[data-flavor-step="1"]').disabled, false);
  assert.equal(el('flavorQuickActions').querySelector('[data-flavor-distribute="last"]'), null);
  el('flavorQuickActions').querySelector('[data-flavor-distribute="even"]').click();
  assert.equal(flavorRows[0].querySelector('[data-flavor-count]').value, '4');
  assert.equal(el('flavorSummary').dataset.allocation, 'complete');
  assert.equal(el('flavorSummary').textContent, '已分配 8/8 罐 ✓');
  set('fieldPackCount', '1');
  const distributeEven = el('flavorQuickActions').querySelector('[data-flavor-distribute="even"]');
  distributeEven.click();
  assert.equal(el('flavorSummary').textContent, '已分配 4/4 罐 ✓');
  el('addFlavorBtn').click();
  const thirdRow = el('flavorRows').lastElementChild;
  thirdRow.querySelector('[data-flavor-name]').value = '牛肉';
  thirdRow.querySelector('[data-flavor-name]').dispatchEvent(new w.Event('input', { bubbles: true }));
  distributeEven.click();
  assert.deepEqual(Array.from(el('flavorRows').querySelectorAll('[data-flavor-count]'), output => output.value), ['1', '1', '2']);
  thirdRow.querySelector('[data-remove-flavor]').click();
  set('fieldPackCount', '2');
  distributeEven.click();
  assert.equal(el('flavorSummary').textContent, '已分配 8/8 罐 ✓');
  el('fieldPrice').value = '40';
  el('fieldPrice').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(el('modalUnitPriceHint').textContent, /单罐约 ¥5\.00/);
  el('saveItemBtn').click();
  await settle();
  assert.equal(state.items[0].quantity, 8);
  assert.equal(state.items[0].price, 5);
  assert.equal(state.items[0].unit_net_weight_g, 85.5);
  ui.openEditModal(oldBundle.id);
  await settle();
  assert.equal(el('fieldQty').value, '3');
  assert.equal(el('fieldBatch').value, '历史渠道与批号');
  assert.equal(el('fieldPackOuterUnit').value, '组');
  assert.equal(el('flavorRows').querySelector('[data-flavor-spec]'), null);
  el('saveItemBtn').click();
  await settle();
  assert.equal(byId(oldBundle.id).flavors[0].spec, '旧规格');
  assert.equal(byId(oldBundle.id).price, 3.333);
  assert.equal(byId(oldBundle.id).quantity, 3);
  ui.openEditModal(oldBundle.id);
  await settle();
  const editRows = el('flavorRows').querySelectorAll('.flavor-row');
  assert.equal(editRows[0].querySelector('[data-flavor-name]').readOnly, false, '入库以后口味名还能改');
  assert.ok(editRows[0].querySelector('[data-flavor-open-panel]').classList.contains('hidden-view'));
  editRows[0].querySelector('[data-flavor-open]').click();
  assert.equal(editRows[0].querySelector('[data-flavor-open]').getAttribute('aria-expanded'), 'true');
  const openPercent = editRows[0].querySelector('[data-flavor-percent]');
  openPercent.value = '0';
  openPercent.dispatchEvent(new w.Event('input', { bubbles: true }));
  editRows[1].querySelector('[data-flavor-step="-1"]').click();
  assert.equal(byId(oldBundle.id).quantity, 3);
  assert.equal(el('saveItemBtn').textContent, '保存并记录库存调整');
  assert.equal(el('flavorReasonWrap').classList.contains('hidden-view'), false);
  el('adjustFlavorReason').value = '盘点少了';
  el('saveItemBtn').click();
  await settle();
  assert.equal(byId(oldBundle.id).quantity, 1);
  const adjustments = state.stockHistory.filter(row => row.itemId === oldBundle.id && row.action === 'adjust');
  assert.equal(adjustments.length, 2);
  assert.ok(adjustments.every(row => row.note.includes('盘点少了')));
  assert.deepEqual(Array.from(byId(oldBundle.id).flavors, row => row.perPack), [2, 2]);
  const flavorBackup = (await backup());
  assert.equal((await restore(flavorBackup, false)).ok, true);
  assert.deepEqual(Array.from(byId(oldBundle.id).flavors, row => row.quantity), [0, 1]);
  assert.equal(state.stockHistory.filter(row => row.itemId === oldBundle.id && row.action === 'adjust').length, 2);

  ui.openRestockModal(byId(oldBundle.id));
  await settle();
  assert.equal(el('palatabilityGroup').querySelector('.active'), null);
  assert.equal(el('productionDatePending').classList.contains('hidden-view'), false);
  el('fieldPackagingEnabled').click();
  assert.equal(el('fieldMixedFlavors').checked, false);
  assert.equal(el('flavorRows').children.length, 0);
  set('fieldExpDate', '2099-01-01');
  el('saveItemBtn').click();
  await settle();
  assert.equal(state.items[0].purchasePackaging, undefined);
  assert.equal(state.items[0].flavors, undefined);

  const chipsDry = make('chips-dry', 1, '袋', { category: 'dry', brand: '品牌甲' });
  const chipsNear = make('chips-near', 1, '罐', { category: 'can', brand: '品牌乙', expDate: nearDate });
  const chipsExpired = make('chips-expired', 1, '罐', { category: 'can', brand: '品牌乙', expDate: yesterday });
  const chipsArchive = make('chips-archive', 0, '袋', { category: 'treat', brand: '品牌甲', name: '归档零食', lastQuantity: 1 });
  const chipsArchiveBatch = make('chips-archive-batch', 0, '袋', { category: 'treat', brand: '品牌甲', name: '归档零食', lastQuantity: 1 });
  const chipsMedArchive = make('chips-med-archive', 0, '粒', { category: 'med', brand: '品牌乙', lastQuantity: 1 });
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.pantryHealthFilter = '';
  ui.switchTab('pantry');
  reset(chipsDry, chipsNear, chipsExpired, chipsArchive, chipsArchiveBatch, chipsMedArchive);
  const chipBar = el('categoryBar');
  const chip = key => chipBar.querySelector('[data-cat="' + key + '"]');
  const shownChips = () => Array.from(chipBar.querySelectorAll('[data-cat]:not(.hidden-view)'), node => node.dataset.cat);
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  assert.equal(chip('all').textContent.trim(), '全部 3');
  assert.equal(chip('can').textContent.trim(), '湿粮 2');
  set('brandFilterSelect', '品牌甲');
  el('searchInput').value = '不存在的名称';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  renderEveryTab();
  assert.equal(chip('all').textContent.trim(), '全部 3');
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  set('brandFilterSelect', 'all');
  el('searchInput').value = '';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  chip('dry').click();
  el('statCardExpiring').click();
  assert.equal(state.catFilter, 'all');
  assert.equal(chip('all').textContent.trim(), '全部 1');
  assert.deepEqual(shownChips(), ['all', 'can']);
  assert.ok(chipBar.classList.contains('is-collapsed'));
  assert.equal(chipBar.getAttribute('aria-hidden'), 'true');
  assert.ok(chipBar.hasAttribute('inert'));
  el('statCardExpired').click();
  assert.equal(chip('all').textContent.trim(), '全部 1');
  assert.deepEqual(shownChips(), ['all', 'can']);
  el('statCardEmpty').click();
  assert.equal(chip('all').textContent.trim(), '全部 2');
  assert.deepEqual(shownChips(), ['all', 'treat', 'med']);
  assert.ok(!chipBar.classList.contains('is-collapsed'));
  set('brandFilterSelect', '品牌甲');
  el('searchInput').value = '不存在的名称';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  renderEveryTab();
  assert.equal(chip('all').textContent.trim(), '全部 2');
  assert.deepEqual(shownChips(), ['all', 'treat', 'med']);
  set('brandFilterSelect', 'all');
  el('searchInput').value = '';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  chip('treat').click();
  el('statCardStock').click();
  assert.equal(state.catFilter, 'all');
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  chip('can').click();
  state.items = state.items.filter(entry => entry.category !== 'can');
  renderEveryTab();
  assert.equal(state.catFilter, 'can');
  assert.equal(chip('can').textContent.trim(), '湿粮 0');
  assert.equal(chip('can').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(shownChips(), ['all', 'dry', 'can']);
  assert.ok(!chipBar.classList.contains('is-collapsed'));
  assert.ok(!el('emptyStateBox').classList.contains('hidden-view'));
  chip('dry').click();
  assert.deepEqual(shownChips(), ['all', 'dry']);
  assert.ok(chipBar.classList.contains('is-collapsed'));
  state.items = [];
  state.catFilter = 'all';
  renderEveryTab();
  assert.equal(el('categoryBar'), null, '一件商品都没有时不放分类和搜索');
  assert.equal(el('resetFiltersBtn'), null);
  assert.match(el('emptyStateDesc').textContent, /录第一件/);
  console.log('Pantry category chip visibility and status transitions pass');

  const statsRenderer = w.MeowPantry.Stats.renderStatsView;
  let statsRenders = 0;
  w.MeowPantry.Stats.renderStatsView = function () {
    statsRenders += 1;
    return statsRenderer.apply(this, arguments);
  };
  try {
    ui.switchTab('pantry');
    ui.renderAll();
    ui.renderAll();
    assert.equal(statsRenders, 0, 'Hidden tabs must not render with the active tab');
    ui.switchTab('stats');
    assert.equal(statsRenders, 1, 'A stale tab renders once when shown');
    ui.switchTab('pantry');
    ui.switchTab('stats');
    assert.equal(statsRenders, 1, 'A fresh tab is not rendered again');
  } finally {
    w.MeowPantry.Stats.renderStatsView = statsRenderer;
    ui.switchTab('pantry');
  }
  console.log('Hidden tabs render lazily when shown pass');

  reset(make('filter-fresh', 5, '袋', { category: 'dry', brand: '测试长品牌', name: '鸡肉甲' }),
    make('filter-near', 2, '罐', { brand: '测试长品牌', name: '鸡肉乙', expDate: nearDate }),
    make('filter-expired', 1, '罐', { brand: '另一个品牌', name: '鸡肉丙', expDate: yesterday }),
    make('filter-archive', 0, '罐', { brand: '测试长品牌', name: '鸡肉丁', lastQuantity: 3 }));
  state.catFilter = 'all';
  state.pantryHealthFilter = '';
  state.settings.pantryStatusHintSeen = false;
  renderEveryTab();
  assert.equal(el('pantryStatusHint').classList.contains('hidden-view'), false);
  assert.equal(el('statCardStock').getAttribute('aria-pressed'), 'true');
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 0);
  assert.equal(el('brandFilterSelect').options[0].textContent, '全部品牌');
  el('statCardStock').click();
  assert.equal(state.statusFilter, 'all');
  assert.equal(w.document.querySelectorAll('.status-card.selected').length, 0);
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 1);
  assert.equal(el('pantryStatusHint').classList.contains('hidden-view'), true);
  assert.equal(el('categoryBar').querySelector('[data-cat="can"]').textContent.trim(), '湿粮 3');
  el('statCardExpiring').click();
  assert.equal(el('categoryBar').querySelector('[data-cat="can"]').textContent.trim(), '湿粮 1');
  assert.equal(el('categoryBar').querySelector('[data-cat="dry"]').textContent.trim(), '猫粮 0');
  el('statCardExpired').click();
  assert.match(el('pantryList').textContent, /鸡肉丙/);
  assert.doesNotMatch(el('pantryList').textContent, /鸡肉甲|鸡肉乙/);
  el('statCardEmpty').click();
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 1);
  el('statCardEmpty').click();
  el('categoryBar').querySelector('[data-cat="can"]').click();
  set('brandFilterSelect', '测试长品牌');
  set('sortSelect', 'qty_desc');
  assert.match(el('pantryList').firstElementChild.textContent, /鸡肉乙/);
  el('searchInput').value = '鸡肉乙';
  el('searchInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(el('pantryList').textContent, /鸡肉乙/);
  assert.doesNotMatch(el('pantryList').textContent, /鸡肉甲|鸡肉丙|鸡肉丁/);
  el('openStockHistoryBtn').click();
  assert.equal(el('historyModalBackdrop').classList.contains('hidden-view'), false);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(w.document.activeElement.id, 'closeHistoryModalBtn', 'Opening the history does not select the search box');
  ui.closeStockHistoryModal();
  el('pantryDisplayToggle').querySelector('[data-display-mode="compact"]').click();
  assert.equal(el('pantryDisplayToggle').querySelector('[data-display-mode="compact"]').getAttribute('aria-pressed'), 'true');
  set('pageSizeSelect', '10');
  el('pantryDisplayToggle').querySelector('[data-display-mode="card"]').click();
  set('pageSizeSelect', '50');
  el('pantryDisplayToggle').querySelector('[data-display-mode="compact"]').click();
  assert.equal(state.pantryPageSize, 10);
  // Display preferences are merged and saved shortly after the last switch.
  await new Promise(resolve => setTimeout(resolve, 1000));
  assert.equal(state.settings.pantryPageSize, 50);
  assert.equal(state.settings.compactPantryPageSize, 10);
  state.settings.pantryHistoryHintSeen = true;
  assert.ok(await save());
  const localSettings = json(state.settings);
  assert.equal(localSettings.pantryHistoryHintSeen, true);
  assert.equal(localSettings.pantryStatusHintSeen, true);
  const reopenedPantry = boot();
  await reopenedPantry.__appReady;
  assert.equal(reopenedPantry.MeowPantry.state.statusFilter, 'in_stock');
  assert.equal(reopenedPantry.MeowPantry.state.pantryDisplayMode, 'compact');
  assert.equal(reopenedPantry.MeowPantry.state.pantryPageSize, 10);
  assert.equal(reopenedPantry.MeowPantry.state.settings.pantryPageSize, 50);
  assert.equal(reopenedPantry.document.getElementById('pantryHistoryHint').classList.contains('is-visible'), false);
  reopenedPantry.MeowPantry.UI.switchTab('pantry');
  assert.equal(reopenedPantry.document.getElementById('pantryStatusHint').classList.contains('hidden-view'), true);
  reopenedPantry.close();
  console.log('Pantry header filters, archived results and persisted hints pass');

  const currentBatch = make('edit-opening', 2, '袋', {
    category: 'dry', spec: '1.8kg', prodDate: utils.shiftDaysFromToday(-6), isOpened: true,
    openedDate: yesterday, openDaysLimit: 3, palatability: 'love', location: '柜子'
  });
  reset(currentBatch, make('saved-location', 1, '袋', { location: '蓝色铁皮柜' }));
  ui.openEditModal(currentBatch.id);
  await settle();
  assert.equal(el('modalTitle').textContent, '编辑商品');
  assert.equal(el('fieldSpecLabel').textContent, '包装补充');
  assert.equal(el('fieldNetWeightLabel').textContent, '每袋净含量');
  assert.equal(el('fieldNetWeight').required, true);
  assert.equal(el('fieldNetWeight').value, '1800');
  el('fieldNetWeight').value = '';
  el('saveItemBtn').click();
  assert.equal(w.document.activeElement, el('fieldNetWeight'));
  el('fieldNetWeight').value = '1700';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('fieldSpec').value = '2kg';
  el('fieldSpec').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldNetWeight').value, '1700');
  assert.equal(el('fieldIsOpened').getAttribute('role'), 'switch');
  assert.equal(el('fieldIsOpened').getAttribute('aria-checked'), 'true');
  assert.equal(el('openedCheckboxTitle').textContent, '已开封 1袋');
  assert.equal(el('openingDaysLeft').textContent, utils.formatExpiryShort(domain.evaluateItem(currentBatch).openRemaining, true));
  assert.equal(el('fieldFreshUntil').value, utils.openShelfEndDate(yesterday, 3));
  assert.ok(el('openingDaysLeft').classList.contains('is-urgent'));
  assert.equal(el('palatabilityGroup').querySelector('.active').dataset.pal, 'love');
  assert.equal(el('quickLocationChips').querySelector('[data-pick-location="柜子"]').getAttribute('aria-pressed'), 'true');
  set('fieldOpenedDate', utils.shiftDaysFromToday(1));
  assert.match(el('openedDateError').textContent, /晚于今天/);
  el('saveItemBtn').click();
  assert.equal(w.document.activeElement, el('fieldOpenedDate'));
  set('fieldOpenedDate', utils.shiftDaysFromToday(-7));
  assert.equal(el('openedDateError').textContent, '');
  assert.match(el('openedDateWarning').textContent, /早于生产日期，请确认/);
  set('fieldOpenedDate', yesterday);
  el('fieldOpenLimit').value = '';
  el('fieldOpenLimit').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldFreshUntil').value, '—');
  assert.equal(el('openingDaysLeft').textContent, '');
  el('fieldIsOpened').click();
  assert.equal(el('fieldIsOpened').getAttribute('aria-checked'), 'false');
  assert.ok(el('openedExtraFields').classList.contains('hidden-view'));
  set('fieldLocation', '蓝色铁皮柜上');
  el('saveItemBtn').click();
  assert.match(el('confirmFacts').textContent, /你填的.*已有的蓝色铁皮柜/);
  assert.equal(byId(currentBatch.id).location, '柜子');
  el('confirmCancelBtn').click();
  await settle();
  assert.equal(byId(currentBatch.id).location, '蓝色铁皮柜上');
  assert.equal(w.MeowPantry.Forecast.unitGrams(byId(currentBatch.id)), 1700);
  assert.equal(byId(currentBatch.id).openedDate, '');
  assert.equal(byId(currentBatch.id).archivedOpenedDate, '');
  assert.equal(byId(currentBatch.id).openDaysLimit, null);
  ui.openEditModal(currentBatch.id);
  await settle();
  assert.equal(el('fieldOpenLimit').value, '');
  set('fieldLocation', '蓝色铁皮柜里');
  el('saveItemBtn').click();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId(currentBatch.id).location, '蓝色铁皮柜');
  ui.openEditModal(currentBatch.id);
  await settle();
  el('cloneBatchFromEditBtn').click();
  await settle();
  assert.equal(el('fieldId').value, '');
  assert.equal(el('fieldIsRestockMode').value, '1');
  assert.ok(el('batchOpeningCard').classList.contains('hidden-view'));
  assert.ok(el('cloneBatchFromEditWrap').classList.contains('hidden-view'));
  assert.ok(byId(currentBatch.id));
  ui.closeItemModal();
  console.log('Edit batch opening state, freshness and location decisions pass');

  const dryPackage = make('dry-status', 2, '袋', {
    category: 'dry', spec: '2kg', isOpened: true, openedDate: yesterday,
    expDate: utils.shiftDaysFromToday(40), openDaysLimit: 3
  });
  const freezePackage = make('freeze-status', 1, '袋', {
    category: 'freeze', spec: '100g', isOpened: true, openedDate: yesterday
  });
  reset(dryPackage, freezePackage, make('sealed-freeze', 1, '袋', { category: 'freeze', spec: '100g' }));
  state.settings.warnDays = 30;
  state.settings.dailyFeedGrams.freeze = 10;
  state.catFilter = 'all';
  state.pantryHealthFilter = '';
  state.statsScopeFilter = 'all';
  renderEveryTab();
  const statusRow = key => el('categoryStatsGrid').querySelector('.forecast-tile--' + key + ' .forecast-package-status');
  assert.equal(statusRow('dry').textContent, '临期 1 · 开封 1');
  assert.equal(statusRow('freeze').textContent, '开封 1');
  assert.equal(statusRow('can'), null);
  assert.equal(statusRow('treat'), null);
  // 开封的没填余量：克数写成大概，不另外写字；填了就没有「≈」
  const totalOf = key => el('categoryStatsGrid').querySelector('.forecast-tile--' + key + ' .fnote-total');
  assert.equal(totalOf('freeze').textContent, '共 ≈200g');
  assert.match(totalOf('freeze').title, /没填余量/);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--freeze .forecast-notices'), null);
  freezePackage.openRemainFraction = 0.5;
  renderEveryTab();
  assert.equal(totalOf('freeze').textContent, '共 150g');
  assert.equal(totalOf('freeze').title, '');
  delete freezePackage.openRemainFraction;
  renderEveryTab();
  statusRow('dry').querySelector('[data-package-status="expiring"]').click();
  assert.equal(state.activeTab, 'pantry');
  assert.equal(state.catFilter, 'dry');
  assert.equal(state.statusFilter, 'expiring');
  assert.match(el('pantryList').textContent, /dry-status/);
  statusRow('freeze').querySelector('[data-package-status="opened"]').click();
  assert.equal(state.catFilter, 'freeze');
  assert.equal(state.pantryHealthFilter, 'opened');
  assert.match(el('pantryList').textContent, /freeze-status/);
  assert.doesNotMatch(el('pantryList').textContent, /sealed-freeze/);
  freezePackage.isOpened = false;
  freezePackage.openedDate = '';
  renderEveryTab();
  assert.equal(statusRow('freeze'), null);
  console.log('Analysis package status counts and drill-down pass');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
