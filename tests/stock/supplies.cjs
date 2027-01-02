// 库存测试：日用品、示例和跨页一致。单独跑：node tests/stock/supplies.cjs
const assert = require('node:assert/strict');
const { setup } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, settle, today, yesterday, el, batchDetail, set, make, mixed, reset, renderEveryTab, save, persistFixture,
    backup, restore, byId, persisted, clearSamplesAndWait, feed, undo
  } = await setup();
  const readSummary = () => (ui.switchTab('pantry'), ['InStock', 'Expiring', 'Expired', 'Empty']).map((key, index) => [
    el('count' + key).textContent,
    el('count' + (index === 0 ? 'Stock' : key) + 'Pieces').textContent,
    el('count' + key).classList.contains('is-zero')
  ]);
  const originalDownload = storage.triggerFileDownload;

  const dryInput = el('dailyFeedDry');
  state.settings.dailyFeedGrams.dry = 50;
  ui.renderSettingsView();
  function changeDryGrams(value) {
    dryInput.value = value;
    dryInput.dispatchEvent(new w.Event('change', { bubbles: true }));
  }
  for (const invalid of ['', '-1', '1.5', '2e3']) {
    changeDryGrams(invalid);
    assert.equal(dryInput.value, '50');
    assert.equal(state.settings.dailyFeedGrams.dry, 50);
  }
  changeDryGrams('0');
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.dry, 0));
  ui.switchTab('settings');
  dryInput.focus();
  dryInput.value = '57';
  Object.defineProperty(w.navigator, 'standalone', { value: true, configurable: true });
  let downloadedSettings;
  const zipExportBeforeFeed = storage.exportZipBackup;
  storage.exportZipBackup = callback => {
    downloadedSettings = JSON.parse(JSON.stringify(state.settings));
    const confirmation = storage.captureConfirmation();
    callback(true, Object.assign({
      kind: 'complete',
      generatedAt: new Date().toISOString()
    }, confirmation));
  };
  el('settingsZipBackupBtn').click();
  await settle();
  assert.equal(downloadedSettings.dailyFeedGrams.dry, 57);
  assert.equal(dryInput.value, '57');
  assert.notEqual(w.document.activeElement, dryInput);
  el('confirmCancelBtn').click();
  storage.exportZipBackup = zipExportBeforeFeed;
  delete w.navigator.standalone;
  assert.equal(dryInput.nextElementSibling.textContent, '57');
  await persisted(s => assert.equal(s.settings.dailyFeedGrams.dry, 57));



  const rated = make('pal-rated', 2, '袋', { category: 'dry', palatability: 'love' });
  const unrated = make('pal-unrated', 1);
  const legacyMix = mixed();
  legacyMix.palatability = 'ok';
  const commonMix = domain.sanitizeItem(legacyMix);
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(commonMix).key, 'ok');
  assert.ok(!Object.hasOwn(commonMix, 'palatability'));
  legacyMix.flavors[0].palatability = 'coax';
  const ratedMix = domain.sanitizeItem(legacyMix);
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(ratedMix).label, '口味分化');
  assert.deepEqual(Array.from(ratedMix.flavors, flavor => flavor.palatability), ['coax', 'ok']);
  reset(rated, unrated, ratedMix);
  rated.notes = '备注🐱';
  const downloads = [];
  const downloadBeforeIconTest = storage.triggerFileDownload;
  storage.triggerFileDownload = (_name, content) => downloads.push(content);
  storage.exportItemsCsv();
  storage.triggerFileDownload = downloadBeforeIconTest;
  assert.match(downloads[0].split('\r\n')[0], /"生产日期","保质期","到期日期"/);
  assert.match(downloads[0], /超爱吃/);
  assert.doesNotMatch(downloads[0], /😍/);
  assert.match(downloads[0], /备注🐱/);
  assert.equal((await backup()).items.find(item => item.id === rated.id).notes, '备注🐱');
  const historyBeforeDateLabelTest = state.stockHistory;
  const historyFiltersBeforeDateLabelTest = [state.historyItemFilter, state.historyProductFilter, state.historyTypeFilter, state.historySearchQuery];
  const originalHistoryNote = '新录入库存批次 · 到期 2027-01-02';
  state.stockHistory = [domain.sanitizeStockHistoryEntry({ id: 'history-date-label', action: 'create', note: originalHistoryNote })];
  [state.historyItemFilter, state.historyProductFilter, state.historyTypeFilter, state.historySearchQuery] = ['', '', 'all', ''];
  ui.renderStockHistoryModal();
  assert.match(el('stockHistoryList').textContent, /到期日期 2027-01-02/);
  // total history: one card per day; one product: a timeline that writes each date once
  const flow = (id, timestamp, action, more) => domain.sanitizeStockHistoryEntry(Object.assign({ id, timestamp, action, itemId: 'flow-item', category: 'can', brand: '流水牌', name: '流水罐', unit: '罐', beforeQty: 6, afterQty: 6 }, more));
  state.stockHistory = [
    flow('f1', '2025-03-04 21:36', 'partial', { deltaText: '余96.84%罐', note: '分顿投喂 4g' }),
    flow('f2', '2025-03-04 08:15', 'open', { deltaText: '拆封 1罐', note: '开启拆封保鲜倒计时（建议 3 天内吃完）' }),
    flow('f3', '2025-03-01 09:00', 'adjust', { deltaText: '-2罐', note: '编辑批次修改库存数量', beforeQty: 8 }),
    flow('f4', '2025-03-01 08:00', 'create', { itemId: 'other-item', name: '<b>别的</b>', deltaText: '+1罐', note: '新录入库存批次', beforeQty: 0, afterQty: 1 })
  ];
  ui.renderStockHistoryModal();
  const flowText = selector => Array.from(el('stockHistoryList').querySelectorAll(selector), node => node.textContent);
  assert.equal(el('historyModalTitle').textContent, '库存流水');
  const flowScroller = el('stockHistoryList').closest('.history-scroll');
  ['historyProductCard', 'historySearchInput', 'historyTypeFilterBar', 'historyPaginationBar'].forEach(id => assert.ok(flowScroller.contains(el(id)), id + ' scrolls with the list'));
  assert.ok(!flowScroller.contains(el('closeHistoryModalBtn')), 'The title row stays fixed');
  assert.deepEqual(flowText('.stock-history-day-head'), ['2025-03-04 周二2 条', '2025-03-01 周六2 条']);
  assert.deepEqual(flowText('.stock-history-note'), ['21:36 · 分顿喂食 · 4g', '08:15 · 开封 · 建议 3 天内吃完', '09:00 · 手动改库存', '08:00 · 新增入库']);
  assert.deepEqual(flowText('.stock-history-delta'), ['余 96.84%', '开封 1罐', '−2罐', '+1罐']);
  assert.deepEqual(flowText('.stock-history-qty'), ['库存 6罐', '库存 6罐', '8 → 6罐', '0 → 1罐']);
  assert.equal(el('stockHistoryList').querySelector('b'), null);
  assert.equal(el('historyRetentionNotice').classList.contains('hidden-view'), false, 'The last page carries the notice');
  assert.ok(el('historyProductCard').classList.contains('hidden-view'));
  state.historyItemFilter = 'flow-item';
  ui.renderStockHistoryModal();
  assert.equal(el('historyModalTitle').textContent, '商品流水');
  assert.match(el('historyProductCard').textContent, /流水牌 · 湿粮流水罐/);
  assert.ok(el('historySearchField').classList.contains('hidden-view'));
  assert.deepEqual(flowText('.stock-history-name'), ['分顿喂食', '开封', '手动改库存']);
  assert.deepEqual(flowText('.stock-history-note'), ['2025-03-04 21:36 · 4g', '08:15 · 建议 3 天内吃完', '2025-03-01 09:00']);
  el('clearHistoryItemFilterBtn').click();
  assert.equal(el('historyModalTitle').textContent, '库存流水');
  assert.equal(flowText('.stock-history-row').length, 4);
  // 存下的还是原来的字，显示统一成「开封」；新旧两种叫法都搜得到
  assert.equal(state.stockHistory.find(entry => entry.id === 'f2').deltaText, '拆封 1罐');
  for (const word of ['开封', '拆封']) {
    state.historySearchQuery = word;
    ui.renderStockHistoryModal();
    assert.ok(flowText('.stock-history-delta').includes('开封 1罐'), word);
  }
  state.historySearchQuery = '';
  ui.renderStockHistoryModal();
  state.stockHistory = [flow('f5', '2025-03-05 10:52', 'partial', { deltaText: '单件剩余 50%', note: '口味：Chicken' })];
  ui.renderStockHistoryModal();
  assert.deepEqual(flowText('.stock-history-delta'), ['余 50%']);
  assert.deepEqual(flowText('.stock-history-note'), ['10:52 · 分顿喂食 · Chicken']);
  state.stockHistory = [domain.sanitizeStockHistoryEntry({ id: 'history-date-label', action: 'create', note: originalHistoryNote })];
  let historyCsv = '';
  storage.triggerFileDownload = (_name, content) => { historyCsv = content; };
  storage.exportStockHistoryCsv();
  storage.triggerFileDownload = downloadBeforeIconTest;
  assert.match(historyCsv, /到期日期 2027-01-02/);
  assert.equal((await backup()).stockHistory[0].note, originalHistoryNote);
  state.stockHistory = historyBeforeDateLabelTest;
  [state.historyItemFilter, state.historyProductFilter, state.historyTypeFilter, state.historySearchQuery] = historyFiltersBeforeDateLabelTest;
  await persistFixture();
  ui.openFeedModal(rated.id, today);
  assert.equal(el('feedFlavorPal').value, 'love');
  const palChoice = key => el('feedPalatabilityChoices').querySelector('[data-feed-palatability="' + key + '"]');
  assert.equal(palChoice('love').getAttribute('aria-pressed'), 'true');
  palChoice('love').click();
  assert.equal(el('feedFlavorPal').value, '');
  assert.ok(Array.from(el('feedPalatabilityChoices').children).every(button => button.getAttribute('aria-pressed') === 'false'));
  palChoice('coax').click();
  assert.equal(el('feedFlavorPal').value, 'coax');
  assert.equal(palChoice('coax').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  ui.openFeedModal(rated.id, today);
  set('feedStockSelect', unrated.id);
  assert.equal(el('feedFlavorPal').value, '');
  set('feedStockSelect', ratedMix.id);
  assert.equal(el('feedFlavorPal').value, '');
  set('feedFlavorSelect', 'chicken');
  assert.equal(el('feedFlavorPal').value, 'coax');
  set('feedFlavorSelect', 'fish');
  assert.equal(el('feedFlavorPal').value, 'ok');
  set('feedFlavorPal', 'meh');
  set('feedFlavorSelect', 'chicken');
  assert.equal(el('feedFlavorPal').value, 'meh');
  set('feedStockSelect', rated.id);
  assert.equal(el('feedFlavorPal').value, 'meh');
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].flavorPalatability, 'meh');
  assert.equal(byId(rated.id).palatability, 'love');
  ui.openFeedModal(ratedMix.id, today);
  set('feedFlavorSelect', 'chicken');
  set('feedFlavorPal', 'meh');
  set('feedAmountInput', '1' + ratedMix.unit);
  el('feedForm').requestSubmit();
  if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
  const mixLog = state.logs.find(log => log.itemId === ratedMix.id);
  assert.equal(mixLog.flavorPalatability, 'meh');
  assert.equal(mixLog.deductedUnit, 1);
  ui.openEditFeedModal(mixLog.id);
  assert.equal(palChoice('meh').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  assert.ok(!Object.hasOwn(byId(ratedMix.id), 'palatability'));
  assert.equal(byId(ratedMix.id).flavors[0].palatability, 'coax');
  ui.openFeedModal('', today, true);
  assert.equal(el('feedFlavorPal').value, '');
  assert.ok(el('feedNoteField').classList.contains('is-empty'), 'an unused note is one add row');
  el('feedAddNursingNote').click();
  assert.ok(el('feedNoteField').classList.contains('is-editing'));
  assert.equal(w.document.activeElement, el('feedNoteInput'));
  set('feedNoteInput', '喂食备注');
  el('feedNoteInput').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('feedNoteField').querySelector('[data-note-count]').textContent, '4 字');
  el('feedNoteField').querySelector('[data-note-done]').click();
  assert.ok(el('feedNoteField').classList.contains('is-filled'));
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  assert.equal(el('feedNoteInput').value, '喂食备注');
  assert.ok(!el('feedNoteField').classList.contains('is-empty'));
  ui.closeFeedModal();

  ui.openEditModal(ratedMix.id);
  const ratingPickers = w.document.querySelectorAll('#stockFlavorRatings details');
  assert.deepEqual(Array.from(ratingPickers, picker => picker.querySelector('[aria-pressed="true"]').dataset.flavorRate), ['coax', 'ok']);
  const firstRatingPicker = ratingPickers[0];
  firstRatingPicker.querySelector('summary').click();
  assert.equal(firstRatingPicker.open, true);
  firstRatingPicker.querySelector('[data-flavor-rate="ok"]').click();
  assert.equal(firstRatingPicker.open, false);
  assert.equal(firstRatingPicker.querySelector('summary .palatability-emoji').textContent, '😋');
  el('itemForm').requestSubmit();
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(byId(ratedMix.id)).key, 'ok');
  ui.openEditModal(ratedMix.id);
  assert.equal(w.document.querySelector('#stockFlavorRatings [data-flavor-rate=""]'), null, '没有「未测」');
  w.document.querySelector('#stockFlavorRatings [data-flavor-rate="ok"]').click();
  assert.equal(w.document.querySelector('#stockFlavorRatings summary').textContent, '选适口性', '再点一次取消');
  el('itemForm').requestSubmit();
  assert.equal(byId(ratedMix.id).flavors[0].palatability, '');
  assert.equal(w.MeowPantry.getPalatabilityBadgeInfo(byId(ratedMix.id)).label, '口味分化');
  assert.ok(await save());
  await persisted(s => {
    const item = s.items.find(item => item.id === ratedMix.id);
    assert.ok(!Object.hasOwn(item, 'palatability'));
    assert.deepEqual(Array.from(item.flavors, flavor => flavor.palatability), ['', 'ok']);
  });

  const supply = make('cat-litter', 2, '包', {
    category: 'supplies', brand: '喵洁', name: '豆腐猫砂', unit_net_weight_g: null,
    unit_spec_value: 6, unit_spec_unit: '升', openedDate: today, isOpened: true, price: 10, currency: 'CNY', location: '日用品柜', expDate: ''
  });
  assert.equal(supply.unit_spec_value, 6);
  assert.equal(supply.unit_spec_unit, '升');
  assert.equal(utils.formatItemSpec(supply), '6L');
  const supplyLow = make('wipes', 0.5, '包', { category: 'supplies', brand: '喵洁', name: '宠物湿巾', unit_spec_value: 80, unit_spec_unit: '片', price: 20, currency: 'JPY', prodDate: '2026-01-01', shelfLifeValue: 12, expDate: '2027-01-01' });
  const supplyNew = make('ear-cleaner', 1, '瓶', { category: 'supplies', brand: '洁耳', name: '洁耳液', unit_spec_value: 1, unit_spec_unit: '瓶', price: 5, currency: 'CNY' });
  ui.switchTab('pantry');
  reset(supply, supplyLow, supplyNew, make('daily-food', 1, '袋', { category: 'dry' }), make('supply-pair', 1, '瓶', { category: 'supp' }));
  const addSupplyArrival = (item, date, action = 'create') => domain.appendStockHistory({
    action, date, itemId: item.id, category: 'supplies', brand: item.brand, name: item.name,
    unit: item.unit, beforeQty: 0, afterQty: item.quantity, deltaText: '+' + item.quantity + item.unit
  });
  addSupplyArrival(supply, utils.shiftDaysFromToday(-10));
  addSupplyArrival(supply, today, 'restock');
  addSupplyArrival(supplyLow, utils.shiftDaysFromToday(-10));
  addSupplyArrival(supplyLow, today, 'restock');
  addSupplyArrival(supplyNew, today);
  const addSupplyCycle = (item, opened, finished) => {
    domain.appendStockHistory({ action: 'open', date: opened, itemId: item.id, category: 'supplies', brand: item.brand, name: item.name, unit: item.unit });
    domain.appendStockHistory({ action: 'consume', date: finished, itemId: item.id, category: 'supplies', brand: item.brand, name: item.name, unit: item.unit, beforeQty: 1, afterQty: 0 });
  };
  addSupplyCycle(supply, utils.shiftDaysFromToday(-10), today);
  addSupplyCycle(supplyLow, utils.shiftDaysFromToday(-10), today);
  state.statsScopeFilter = 'all';
  w.MeowPantry.Stats.renderStatsView();
  assert.equal(el('statsScopeBar'), null);
  assert.match(el('forecastValues').textContent, /25\.00元/);
  assert.match(el('forecastValues').textContent, /10円/);
  const suppliesTile = el('categoryStatsGrid').querySelector('.forecast-tile--supplies');
  const supplementTile = el('categoryStatsGrid').querySelector('.forecast-tile--supp');
  assert.match(suppliesTile.textContent, /日用品/);
  assert.match(suppliesTile.title, /宠物湿巾最先用完/);
  assert.ok(supplementTile.classList.contains('note--mini'));
  assert.doesNotMatch(el('priorityFeedList').textContent, /快用完/);
  ui.openAddModal();
  const supplyCategoryButton = el('modalCatSelector').querySelector('[data-form-cat="supplies"]');
  Object.defineProperties(el('modalCatSelector'), {
    clientWidth: { configurable: true, value: 250 },
    scrollWidth: { configurable: true, value: 420 }
  });
  Object.defineProperties(supplyCategoryButton, {
    offsetLeft: { configurable: true, value: 300 },
    offsetWidth: { configurable: true, value: 80 }
  });
  supplyCategoryButton.getBoundingClientRect = () => ({ left: 300 });
  el('modalCatSelector').getBoundingClientRect = () => ({ left: 0 });
  supplyCategoryButton.click();
  assert.equal(el('modalCatSelector').scrollLeft, 170);
  assert.equal(el('fieldNetWeightLabel').textContent, '每份规格');
  assert.ok(el('netWeightUnit').classList.contains('hidden-view'));
  assert.ok(!el('fieldNetWeightUnit').classList.contains('hidden-view'));
  assert.equal(el('fieldNetWeightUnit').value, '克');
  assert.equal(el('fieldNetWeight').parentElement, el('fieldNetWeightUnit').parentElement);
  assert.equal(el('stockWeightPresetLabel').textContent, '常用单位', '没选类型时先给单位');
  const supplyChips = () => Array.from(el('stockWeightPresetOptions').children, button => button.textContent);
  assert.deepEqual(supplyChips(), ['g', 'kg', 'ml', 'L', '片', '张']);
  el('stockWeightPresetOptions').querySelector('[data-spec-unit="升"]').click();
  assert.equal(el('fieldNetWeightUnit').value, '升');
  assert.equal(el('stockWeightPresetOptions').querySelector('[aria-pressed="true"]').textContent, 'L');
  el('stockWeightPresetOptions').querySelector('[data-spec-unit="克"]').click();
  assert.deepEqual(Array.from(el('fieldNetWeightUnit').options, option => option.value), ['克', '千克', '毫升', '升', '片', '张']);
  assert.equal(el('fieldQty').type, 'number');
  assert.equal(el('fieldQty').required, true);
  assert.equal(el('fieldQty').value, '1');
  assert.equal(el('fieldUnit').value, '袋');
  assert.deepEqual(Array.from(el('fieldUnit').options, option => option.value), ['袋', '包', '盒', '瓶']);
  assert.ok(!el('fieldQty').closest('#stockQuantityGrid > div').classList.contains('hidden-view'));
  assert.ok(el('palatabilityFieldWrap').classList.contains('hidden-view'));
  assert.ok(el('stockFlavorRatingSection').classList.contains('hidden-view'));
  assert.ok(el('fieldPackagingEnabled').closest('.purchase-packaging-toggle').classList.contains('hidden-view'));
  assert.equal(el('fieldPackagingEnabled').checked, false);
  assert.equal(el('stockFormDates').parentElement, el('stockFormMore').querySelector('.stock-form-more-body'));
  assert.ok(el('stockDateRequired').classList.contains('hidden-view'));
  assert.ok(el('stockDateHint').classList.contains('hidden-view'));
  assert.ok(!el('stockDateHeading').classList.contains('hidden-view'));
  assert.ok(!el('stockDateMode').classList.contains('hidden-view'));
  assert.ok(!el('stockProductionField').classList.contains('hidden-view'));
  assert.ok(el('stockExpiryField').classList.contains('hidden-view'));
  assert.equal(el('fieldProdDate').value, '');
  assert.equal(el('fieldExpDate').value, '');
  set('fieldProdDate', '2026-05-10');
  set('fieldExpDate', '2026-05-09');
  assert.equal(el('fieldExpDate').value, '');
  set('fieldExpDate', '2026-05-11');
  assert.equal(el('fieldExpDate').value, '2026-05-11');
  set('fieldProdDate', '');
  set('fieldExpDate', '');
  assert.equal(el('fieldShelfValue').value, '');
  assert.equal(el('fieldOpenLimit').value, '');
  assert.ok(!el('shelfPresetsBar').classList.contains('hidden-view'));
  assert.ok(Array.from(el('stockShelfPresetOptions').children).every(button => button.getAttribute('aria-pressed') === 'false'));
  assert.ok(!el('openLimitColWrap').classList.contains('hidden-view'));
  set('fieldProdDate', '2026-05-10');
  el('fieldShelfValue').value = '12';
  el('fieldShelfValue').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldExpDate').value, '2027-05-09');
  assert.match(el('stockDateEstimateText').textContent, /到期日期：2027-05-09/);
  set('fieldProdDate', '');
  set('fieldExpDate', '');
  el('fieldShelfValue').value = '';
  el('fieldShelfValue').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.ok(!el('stockPackagingSupplementField').classList.contains('hidden-view'));
  assert.equal(el('fieldSpecLabel').textContent, '款式补充');
  assert.match(el('fieldSpecHelp').textContent, /款式不同/);
  assert.equal(el('fieldNotes').placeholder, '例如：吸水性好、粉尘少、需要搭配垃圾袋');
  assert.ok(el('batchOpeningCard').classList.contains('hidden-view'));
  assert.ok(!el('itemForm').classList.contains('validation-attempted'));
  assert.deepEqual(Array.from(el('quickBrandChips').children, button => button.textContent), ['喵洁', '洁耳']);
  assert.deepEqual(Array.from(el('quickLocationChips').children, button => button.textContent), ['日用品柜']);
  set('fieldBrand', '喵洁');
  el('fieldBrand').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.deepEqual(Array.from(el('quickBrandChips').children, button => button.textContent), ['喵洁', '洁耳']);
  supply.location = '';
  el('fieldLocation').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.ok(el('quickLocationChips').parentElement.classList.contains('hidden-view'));
  supply.location = '日用品柜';
  set('fieldBrand', '');
  assert.notEqual(w.MeowPantry.COVERS.supplies, w.MeowPantry.COVERS.dry);
  const litterCover = w.MeowPantry.getItemCoverSrc({ ...supply, subtype: '猫砂', name: '木制颗粒' });
  const dentalCover = w.MeowPantry.getItemCoverSrc({ ...supply, subtype: '清洁用品', name: '宠物牙膏' });
  assert.equal(litterCover, dentalCover);
  assert.equal(dentalCover, w.MeowPantry.getItemCoverSrc({ ...supply, subtype: '', name: '垃圾袋' }));
  const uploadedSupplyImage = 'data:image/png;base64,custom-supply-photo';
  assert.equal(w.MeowPantry.getItemCoverSrc({ ...supply, name: '猫砂', images: [uploadedSupplyImage] }), uploadedSupplyImage);
  el('modalCatSelector').querySelector('[data-form-cat="dry"]').click();
  assert.equal(el('stockFormDates').nextElementSibling, el('batchOpeningCard'));
  assert.equal(el('batchOpeningCard').nextElementSibling, el('stockFormMore'));
  assert.ok(!el('stockDateRequired').classList.contains('hidden-view'));
  assert.ok(!el('fieldPackagingEnabled').closest('.purchase-packaging-toggle').classList.contains('hidden-view'));
  el('modalCatSelector').querySelector('[data-form-cat="supplies"]').click();
  el('itemForm').requestSubmit();
  assert.ok(el('itemForm').classList.contains('validation-attempted'));
  assert.ok(el('fieldBrand').classList.contains('is-invalid'));
  set('fieldBrand', '新日用品牌');
  set('fieldName', '宠物牙膏');
  el('fieldNetWeight').value = '1';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('itemForm').requestSubmit();
  const savedSupply = state.items.find(item => item.brand === '新日用品牌' && item.name === '宠物牙膏');
  assert.ok(savedSupply);
  assert.equal(savedSupply.prodDate, '');
  assert.equal(savedSupply.expDate, '');
  assert.equal(savedSupply.shelfLifeValue, '');
  state.items = state.items.filter(item => item.id !== savedSupply.id);
  ui.openEditModal(supplyNew.id);
  assert.equal(el('fieldNetWeightUnit').value, '瓶');
  assert.match(el('fieldNetWeightUnit').selectedOptions[0].textContent, /旧单位，请选择容量单位/);
  assert.match(el('toastEl').textContent, /请选择容量单位/);
  ui.closeItemModal();
  ui.openEditModal(supply.id);
  assert.ok(!el('batchOpeningCard').classList.contains('hidden-view'));
  assert.equal(el('fieldOpenedDate').value, today);
  assert.equal(el('openingSubtitle').textContent, '记录开始使用日期');
  assert.ok(el('freshUntilCol').classList.contains('hidden-view'));
  el('fieldOpenLimit').value = '8';
  el('fieldOpenLimit').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('openingSubtitle').textContent, '单独计算开封后使用期限');
  assert.doesNotMatch(el('itemForm').textContent, /保鲜/, '日用品不说保鲜');
  assert.equal(el('stockFormDates').querySelectorAll('.stock-date-star').length, 0, '日用品的日期选填，不标红星');
  assert.ok(!el('freshUntilCol').classList.contains('hidden-view'));
  set('fieldOpenedDate', utils.shiftDaysFromToday(-11));
  assert.equal(el('openedDateError').textContent, '');
  assert.equal(el('openedDateWarning').textContent, '');
  ui.closeItemModal();
  state.catFilter = 'all';
  state.pantryDisplayMode = 'card';
  renderEveryTab();
  {
    const wrapsName = id => {
      const title = w.document.querySelector(`#pantryList .detail-card-photo[data-id="${id}"]`).closest('.detail-card').querySelector('.detail-card-product-title');
      return [title.classList.contains('detail-card-product-title--full'), !!title.parentElement.querySelector('.detail-card-price')];
    };
    const shown = w.document.querySelector('#pantryList .detail-card:not(.supply-detail-card) .detail-card-photo').dataset.id;
    const priced = state.items.find(item => item.id === shown);
    const savedPrice = [priced.price, priced.purchasePackaging];
    priced.purchasePackaging = null;
    priced.price = 25; ui.renderPantry();
    assert.deepEqual(wrapsName(shown), [false, true], 'A priced card keeps the one-line product name');
    priced.price = null; ui.renderPantry();
    assert.deepEqual(wrapsName(shown), [true, false], 'A card without a price shows the full product name');
    [priced.price, priced.purchasePackaging] = savedPrice;
    const savedPlace = [priced.location, priced.batchCode];
    [priced.location, priced.batchCode] = ['置物架', '牛津'];
    ui.renderPantry();
    assert.match(w.document.querySelector(`#pantryList .detail-card-photo[data-id="${shown}"]`).closest('.detail-card')
      .querySelector('.detail-card-location').textContent, /^存放位置 置物架 购入渠道 牛津$/, 'Icons alone separate location and channel');
    [priced.location, priced.batchCode] = savedPlace;
    ui.renderPantry();
  }
  const supplyCard = w.document.querySelector('[data-id="cat-litter"][data-action="consume-one"]').closest('.detail-card');
  assert.match(supplyCard.textContent, /喵洁豆腐猫砂/);
  assert.equal(supplyCard.querySelector('.btn-feed').dataset.action, 'consume-one');
  assert.equal(supplyCard.querySelector('.btn-feed').textContent, '记用完');
  assert.ok(supplyCard.querySelector('.btn-feed').classList.contains('inventory-primary-action'));
  assert.equal(supplyCard.querySelector('.btn-feed use').getAttribute('href'), '#feed-paw');
  assert.match(supplyCard.textContent, /在库 2开封 1/);
  assert.ok(supplyCard.querySelector('.detail-card-photo img'));
  assert.match(supplyCard.querySelector('.detail-card-identity').textContent, /日用品喵洁/);
  assert.equal(supplyCard.querySelector('.detail-card-brand').getAttribute('title'), '喵洁');
  assert.equal(supplyCard.querySelector('.supply-usage-icon'), null);
  assert.equal(supplyCard.querySelector('.detail-card-shelf'), null);
  assert.equal(supplyCard.querySelector('.supply-detail-fresh'), null);
  assert.equal(supplyCard.querySelector('.detail-card-photo-fed'), null);
  assert.match(supplyCard.querySelector('.supply-current-cycle').textContent, /当前这包.*开封.*已用 0天.*预计还能用 20 天/s);
  assert.equal(supplyCard.querySelector('.supply-inventory-dates'), null);
  assert.doesNotMatch(el('dailyQuickFeedBox').textContent, /豆腐猫砂/);
  ui.openFeedModal('');
  ui.closeFeedModal();
  assert.ok(!Array.from(el('feedStockSelect').options, option => option.value).includes(supply.id));
  state.catFilter = 'supplies';
  renderEveryTab();
  assert.equal(el('sortSelect').value, 'supply_days_asc');
  assert.deepEqual(Array.from(el('sortSelect').options).filter(option => !option.hidden).map(option => option.textContent), ['最快用完', '最近入库']);
  const usageRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
  assert.equal(usageRows.length, 3);
  const litterUsage = usageRows.find(row => row.textContent.includes('豆腐猫砂'));
  const wipesUsage = usageRows.find(row => row.textContent.includes('宠物湿巾'));
  const cleanerUsage = usageRows.find(row => row.textContent.includes('洁耳液'));
  assert.match(litterUsage.textContent, /预计还能用 20 天/);
  assert.match(wipesUsage.textContent, /预计还能用 5 天/);
  assert.equal(wipesUsage.querySelectorAll('.detail-card-dates > div').length, 3);
  assert.notEqual(wipesUsage.querySelector('[data-shelf-progress] .progress-bar').style.width, '0%');
  assert.doesNotMatch(cleanerUsage.textContent, /数据不足，暂不估算/);
  assert.equal(cleanerUsage.querySelector('.detail-card-photo-fed'), null);
  assert.equal(cleanerUsage.querySelector('.supply-detail-estimate'), null);
  assert.equal(cleanerUsage.querySelectorAll('.detail-card-dates > div').length, 1);
  assert.equal(cleanerUsage.querySelector('[data-shelf-progress]'), null);
  assert.equal(cleanerUsage.querySelector('.btn-feed'), null);
  assert.ok(cleanerUsage.querySelector('[data-action="item-history"]'));
  cleanerUsage.querySelector('[data-action="card-menu"]').click();
  assert.equal(cleanerUsage.querySelector('[data-action="toggle-open"] .card-overflow-title').textContent, '开封');
  assert.match(cleanerUsage.querySelector('.cat-stock-column--stock').textContent, /^在库 1$/);
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactSupplyRows = Array.from(el('pantryList').querySelectorAll('.compact-stock-card'));
  assert.equal(compactSupplyRows.length, 3);
  assert.ok(compactSupplyRows.every(row => !row.querySelector('[data-action="card-menu"]')));
  const compactLitter = compactSupplyRows.find(row => row.dataset.id === supply.id);
  const compactCleaner = compactSupplyRows.find(row => row.dataset.id === supplyNew.id);
  assert.equal(compactLitter.querySelector('.compact-summary-brand').textContent, '喵洁 · 日用品');
  assert.match(compactLitter.querySelector('.compact-summary-title').textContent, /豆腐猫砂6L/);
  assert.match(compactLitter.querySelector('.compact-summary-stock').textContent, /在库 2包 · 开封 1/);
  assert.doesNotMatch(compactLitter.textContent, /日用品柜/);
  assert.equal(compactLitter.querySelector('.compact-swipe-action').dataset.action, 'consume-one');
  assert.equal(compactCleaner.querySelector('.compact-swipe-action').textContent, '开封');
  assert.equal(compactCleaner.querySelector('.compact-swipe-action').dataset.action, 'toggle-open');
  assert.equal(compactLitter.querySelector('.compact-summary-status'), null);
  compactCleaner.querySelector('.compact-row-main').click();
  el('pantryDetailBody').querySelector('[data-action="item-history"]').click();
  assert.equal(state.historyItemFilter, supplyNew.id);
  ui.closeStockHistoryModal();
  el('pantryDisplayToggle').querySelector('[data-display-mode="card"]').click();
  assert.ok(el('toastEl').classList.contains('toast-box--bottom'));
  const openedSupplyQty = supply.quantity;
  el('pantryList').querySelector('[data-id="cat-litter"][data-action="consume-one"]').click();
  assert.equal(el('confirmTitle').textContent, '确认库存核销？');
  assert.equal(supply.quantity, openedSupplyQty);
  el('confirmCancelBtn').click();
  assert.equal(supply.quantity, openedSupplyQty);
  let cleanerCard = Array.from(el('pantryList').querySelectorAll('.supply-detail-card')).find(row => row.textContent.includes('洁耳液'));
  cleanerCard.querySelector('[data-action="card-menu"]').click();
  cleanerCard.querySelector('[data-action="toggle-open"]').click();
  assert.equal(el('confirmTitle').textContent, '确认记录开封？');
  assert.match(el('confirmMessage').textContent, /未设置开封后使用期限，不计算到期/);
  set('confirmOpenDateInput', yesterday);
  assert.match(el('confirmMessage').textContent, /未设置开封后使用期限，不计算到期/);
  const cleanerLimit = byId(supplyNew.id).openDaysLimit;
  byId(supplyNew.id).openDaysLimit = 8;
  set('confirmOpenDateInput', yesterday);
  assert.match(el('confirmMessage').textContent, /按这个日期计算使用期限/);
  byId(supplyNew.id).openDaysLimit = cleanerLimit;
  set('confirmOpenDateInput', today);
  el('confirmOkBtn').click();
  cleanerCard = Array.from(el('pantryList').querySelectorAll('.supply-detail-card')).find(row => row.textContent.includes('洁耳液'));
  assert.match(cleanerCard.querySelector('.supply-current-cycle').textContent, /当前这瓶.*开封.*已用/);
  assert.doesNotMatch(cleanerCard.textContent, /数据不足，暂不估算/);
  assert.equal(cleanerCard.querySelector('.supply-current-cycle strong'), null);
  assert.equal(cleanerCard.querySelector('.supply-current-cycle .progress-track'), null);
  assert.ok(el('toastEl').classList.contains('toast-box--bottom'));
  domain.recordConsumedUnits(supply, 1, utils.shiftDaysFromToday(5));
  const supplyMetrics = w.MeowPantry.Stats.computeOverviewMetrics(state.items, state.logs);
  assert.equal(supplyMetrics.catStats.supplies.eatenByUnit.包, 1);
  assert.ok(supplyMetrics.catStats.supplies.durationByUnit.包.days > 0);

  const knownSupply = make('autofill-supply', 1, '包', {
    category: 'supplies', brand: '规格测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升'
  });
  state.catFilter = 'supplies';
  reset(knownSupply);
  ui.openAddModal();
  set('fieldUnit', '包');
  set('fieldBrand', '规格测试');
  set('fieldName', '猫砂');
  assert.equal(el('fieldNetWeight').value, '6');
  assert.equal(el('fieldNetWeightUnit').value, '升');
  set('fieldNetWeightUnit', '千克');
  assert.equal(el('fieldNetWeight').value, '');
  assert.equal(el('fieldNetWeightUnit').value, '千克');
  set('fieldNetWeightUnit', '升');
  assert.equal(el('fieldNetWeight').value, '6');
  el('fieldNetWeight').value = '7';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldNetWeightUnit', '千克');
  assert.equal(el('fieldNetWeight').value, '7');
  assert.equal(el('fieldNetWeightUnit').value, '千克');
  ui.closeItemModal();
  state.items.push(make('autofill-other-size', 1, '包', {
    category: 'supplies', brand: '规格测试', name: '猫砂', unit_spec_value: 8, unit_spec_unit: '升'
  }));
  ui.openAddModal();
  set('fieldUnit', '包');
  set('fieldBrand', '规格测试');
  set('fieldName', '猫砂');
  assert.equal(el('fieldNetWeight').value, '', '不同规格的同名商品不应自动选择其中一种');
  assert.equal(el('fieldNetWeight').required, true);
  el('fieldNetWeight').value = '10';
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldNetWeightUnit', '升');
  el('itemForm').requestSubmit();
  const savedDifferentSupply = state.items.find(entry => entry.name === '猫砂' && entry.unit_spec_value === 10);
  assert.ok(savedDifferentSupply);
  assert.equal(savedDifferentSupply.unit_spec_unit, '升');

  const batchA = make('supply-batch-a', 1, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    expDate: yesterday, location: '旧柜', batchCode: 'CODE-A', notes: '特殊备注', price: 10
  });
  const batchB = make('supply-batch-b', 2, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    expDate: utils.shiftDaysFromToday(200), location: '新柜', batchCode: 'CODE-B', price: 20,
    isOpened: true, openedDate: utils.shiftDaysFromToday(-2)
  });
  state.catFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  reset(batchA, batchB);
  state.statusFilter = 'expired';
  renderEveryTab();
  let batchRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
  assert.deepEqual(batchRows.map(row => row.dataset.id), ['supply-batch-a']);
  assert.match(batchRows[0].textContent, /旧柜.*CODE-A.*在库 1/);
  assert.doesNotMatch(batchRows[0].textContent, /新柜|在库 3包/);
  assert.match(el('filterResultCountText').textContent, /1批商品/);
  state.statusFilter = 'in_stock';
  for (const query of ['CODE-A', '特殊备注', '6升', '6L']) {
    state.searchQuery = query;
    renderEveryTab();
    batchRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
    assert.equal(batchRows.length, ['6升', '6L'].includes(query) ? 2 : 1);
    assert.ok(batchRows.some(row => row.dataset.id === batchA.id));
  }
  state.searchQuery = '';
  state.pantryHealthFilter = 'opened';
  renderEveryTab();
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.supply-detail-card'), row => row.dataset.id), [batchB.id]);
  state.pantryHealthFilter = '';
  state.catFilter = 'all';
  renderEveryTab();
  batchRows = Array.from(el('pantryList').querySelectorAll('.supply-detail-card'));
  assert.deepEqual(batchRows.map(row => row.dataset.id).sort(), [batchA.id, batchB.id]);
  for (const row of batchRows) {
    assert.ok(Array.from(row.querySelectorAll('[data-id]')).every(button => button.dataset.id === row.dataset.id));
  }
  batchRows.find(row => row.dataset.id === batchA.id).querySelector('[data-action="item-history"]').click();
  assert.equal(state.historyItemFilter, batchA.id);
  ui.closeStockHistoryModal();
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactBatches = Array.from(el('pantryList').querySelectorAll('.compact-stock-card'));
  assert.deepEqual(compactBatches.map(row => row.dataset.id).sort(), [batchA.id, batchB.id]);
  assert.doesNotMatch(compactBatches.find(row => row.dataset.id === batchB.id).textContent, /新柜/);
  assert.match(compactBatches.find(row => row.dataset.id === batchA.id).querySelector('.compact-summary-status').textContent, /过期/);
  let supplyCsv = '';
  storage.triggerFileDownload = (_name, content) => { supplyCsv = content; return true; };
  storage.exportItemsCsv();
  storage.triggerFileDownload = originalDownload;
  assert.match(supplyCsv, /"同款猫砂","6L","1"/);

  const bulkArchive = make('supply-bulk-archive', 0, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    consumedCount: 3, lastQuantity: 3, archivedOpenedDate: utils.shiftDaysFromToday(-20), finishedDate: today
  });
  state.catFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  reset(batchB, bulkArchive);
  state.statusFilter = 'empty';
  renderEveryTab();
  assert.doesNotMatch(el('pantryList').textContent, /均每包/);
  const archivedSupplyRow = el('pantryList').querySelector('.redeemed-batch');
  const archivedSupplyMenu = archivedSupplyRow.querySelector('.card-overflow-menu');
  const archivedSupplyTrigger = archivedSupplyRow.querySelector('[data-action="card-menu"]');
  assert.ok(archivedSupplyMenu.classList.contains('hidden-view'));
  assert.equal(archivedSupplyRow.querySelector('.redeemed-batch-edit'), null);
  assert.deepEqual(Array.from(archivedSupplyMenu.querySelectorAll('button'), button => button.textContent), ['编辑', '删除']);
  assert.equal(el('pantryList').querySelector('.redeemed-category').textContent, '日用品');
  assert.equal(el('pantryList').querySelector('.redeemed-brand').textContent, bulkArchive.brand);
  archivedSupplyTrigger.click();
  assert.equal(archivedSupplyTrigger.getAttribute('aria-expanded'), 'true');
  archivedSupplyTrigger.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok(archivedSupplyMenu.classList.contains('hidden-view'));
  assert.equal(w.document.activeElement, archivedSupplyTrigger);
  archivedSupplyTrigger.click();
  archivedSupplyMenu.querySelector('[data-action="edit"]').click();
  assert.equal(el('fieldName').value, bulkArchive.name);
  ui.closeItemModal();
  archivedSupplyTrigger.click();
  archivedSupplyMenu.querySelector('[data-action="delete"]').click();
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.ok(byId(bulkArchive.id));
  el('confirmCancelBtn').click();
  assert.ok(byId(bulkArchive.id));
  state.statusFilter = 'all';
  renderEveryTab();
  assert.ok(el('pantryList').querySelector('.archive-card'));
  assert.doesNotMatch(el('pantryList').textContent, /均每包/);

  const previousPageSize = state.pantryPageSize;
  const manySupplyBatches = Array.from({ length: 6 }, (_, index) => make('pagination-' + index, 1, '包', {
    category: 'supplies', brand: '同品牌', name: '同款猫砂', unit_spec_value: 6, unit_spec_unit: '升'
  }));
  reset(...manySupplyBatches);
  state.pantryPageSize = 5;
  state.pantryPage = 2;
  renderEveryTab();
  assert.equal(el('pantryList').querySelectorAll('.supply-detail-card').length, 1);
  assert.match(el('filterResultCountText').textContent, /6批商品/);
  assert.equal(el('pantryPaginationBar').querySelector('.list-pagination-count').textContent, '2 / 2');
  const pageJump = w.document.querySelector('#pantryPaginationBar .list-pagination-jump select');
  assert.deepEqual(Array.from(pageJump.options, option => option.value), ['1', '2']);
  assert.equal(pageJump.value, '2');
  const pagePopover = el('pageJumpBtn').parentElement.querySelector('.page-popover');
  const choices = () => Array.from(pagePopover.querySelectorAll('.page-popover-grid button'), node => node.textContent);
  el('pageJumpBtn').click();
  assert.deepEqual(choices(), ['1', '2']);
  assert.equal(pagePopover.querySelector('[aria-current]').textContent, '2');
  assert.equal(pagePopover.querySelector('.page-popover-ends'), null);
  el('searchInput').click();
  assert.ok(pagePopover.classList.contains('hidden-view'), 'Clicking outside closes the picker');
  el('pageJumpBtn').click();
  pagePopover.querySelector('[data-page-choice="1"]').click();
  assert.ok(pagePopover.classList.contains('hidden-view'));
  assert.equal(state.pantryPage, 1);
  assert.equal(w.document.querySelector('#pantryPaginationBar .list-pagination-count').textContent, '1 / 2');
  assert.equal(el('pantryList').querySelectorAll('.supply-detail-card').length, 5);
  state.pantryPageSize = 10;
  renderEveryTab();
  assert.ok(pageJump.closest('.list-pagination-jump').classList.contains('hidden-view'), 'One page needs no page picker');
  // more than 25 pages: the grid scrolls and gets first / last shortcuts
  reset(...Array.from({ length: 130 }, (_, index) => make('many-' + index, 1, '包', { category: 'supplies', name: '很多猫砂' })));
  state.pantryPageSize = 5;
  renderEveryTab();
  el('pageJumpBtn').click();
  assert.equal(choices().length, 26);
  assert.deepEqual(Array.from(pagePopover.querySelectorAll('.page-popover-ends button'), node => node.textContent), ['第一页', '最后一页']);
  pagePopover.querySelector('.page-popover-ends button:last-child').click();
  assert.equal(state.pantryPage, 26);
  el('pageSizeBtn').click();
  el('pageSizeBtn').parentElement.querySelector('[data-page-choice="50"]').click();
  assert.equal(state.pantryPageSize, 50);
  assert.equal(state.pantryPage, 1);
  assert.equal(el('pageSizeText').textContent, '50');
  state.pantryPageSize = previousPageSize;
  state.pantryPage = 1;

  const historyEvent = (action, date, order, extra = {}) => ({
    id: 'supply-event-' + order, itemId: batchA.id, category: 'supplies', action, date,
    timestamp: '2026-01-' + String(order).padStart(2, '0') + ' 12:00:00', ...extra
  });
  const open20 = utils.shiftDaysFromToday(-20);
  const open3 = utils.shiftDaysFromToday(-3);
  const usedOne = { beforeQty: 2, afterQty: 1 };
  const supplyEstimate = history => domain.getSupplyUsageEstimates([batchA, batchB], history)[0];
  const correctedHistory = [
    historyEvent('open', open20, 1),
    historyEvent('adjust', today, 2, { deltaText: '开封状态变更', note: '已开封 ' + open20 + ' → 已开封 ' + open3 }),
    historyEvent('consume', today, 3, usedOne)
  ];
  assert.equal(supplyEstimate(correctedHistory).averageCycleDays, 3);
  const reopenedHistory = [
    historyEvent('open', open20, 1),
    historyEvent('unopen', today, 2),
    historyEvent('open', today, 3, { deltaText: '开封状态变更', openingDate: open3 }),
    historyEvent('consume', today, 4, usedOne)
  ];
  assert.equal(supplyEstimate(reopenedHistory).averageCycleDays, 3);
  assert.equal(supplyEstimate([
    historyEvent('create', open20, 1),
    historyEvent('consume', today, 2, usedOne)
  ]).averageCycleDays, null);
  assert.equal(supplyEstimate([
    historyEvent('open', open20, 1),
    historyEvent('consume', today, 2, { beforeQty: 4, afterQty: 1 })
  ]).averageCycleDays, null);
  assert.equal(supplyEstimate([
    historyEvent('create', open20, 1, { note: '新录入库存批次 · 入库时已开封 ' + open3 }),
    historyEvent('consume', today, 2, usedOne)
  ]).averageCycleDays, 3);
  assert.equal(supplyEstimate(correctedHistory.concat([
    historyEvent('adjust', today, 4, { deltaText: '历史批次日期变更' })
  ])).averageCycleDays, null);
  assert.equal(supplyEstimate(correctedHistory.concat([
    historyEvent('revert', today, 4, { revertsHistoryId: 'supply-event-3' })
  ])).averageCycleDays, null);
  const structuredHistory = [
    historyEvent('open', open20, 1),
    historyEvent('adjust', today, 2, { supplyEvent: 'opening_changed', openingDate: open3, deltaText: '新文案' }),
    historyEvent('consume', today, 3, usedOne)
  ];
  assert.equal(supplyEstimate(structuredHistory).averageCycleDays, 3);
  assert.equal(supplyEstimate(structuredHistory.concat([
    historyEvent('adjust', today, 4, { supplyEvent: 'history_dates_changed', deltaText: '新文案' })
  ])).averageCycleDays, null);
  assert.equal(supplyEstimate([
    historyEvent('open', today, 1, { supplyEvent: 'opening_changed', note: '→ 已开封 ' + open3 }),
    historyEvent('consume', today, 2, usedOne)
  ]).averageCycleDays, null);
  const sameSecond = structuredHistory.map(event => ({ ...event, timestamp: '2026-01-01 12:00:00' })).reverse();
  assert.equal(supplyEstimate(sameSecond).averageCycleDays, 3);

  batchA.isOpened = true;
  batchA.openedDate = open3;
  const concurrent = supplyEstimate(correctedHistory);
  assert.equal(concurrent.openedCount, 2);
  assert.equal(concurrent.remainingDays, null);
  assert.equal(domain.getSupplyBatchEstimate(batchA, concurrent).remainingDays, 0);
  assert.equal(domain.getSupplyBatchEstimate(batchB, concurrent).remainingDays, 4);
  reset(batchA, batchB);
  state.stockHistory = correctedHistory;
  state.statsScopeFilter = 'supplies';
  renderEveryTab();
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /多批次同时开封，暂不估算/);

  batchA.openedDate = open20;
  batchB.isOpened = false;
  batchB.openedDate = '';
  reset(batchA, batchB);
  state.catFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  domain.appendStockHistory({ action: 'open', itemId: batchA.id, category: 'supplies', date: open20 });
  ui.openEditModal(batchA.id);
  set('fieldOpenedDate', open3);
  el('itemForm').requestSubmit();
  assert.equal(byId(batchA.id).openedDate, open3);
  assert.equal(state.stockHistory[0].openingDate, open3);
  assert.equal(state.stockHistory[0].supplyEvent, 'opening_changed');
  renderEveryTab();
  el('pantryList').querySelector('[data-action="consume-one"][data-id="supply-batch-a"]').click();
  el('confirmOkBtn').click();
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);
  assert.ok(await save());
  await persisted(s => {
    assert.equal(s.stockHistory.find(entry => entry.deltaText === '开封状态变更').openingDate, open3);
    assert.equal(s.stockHistory.find(entry => entry.deltaText === '开封状态变更').supplyEvent, 'opening_changed');
    assert.equal(domain.getSupplyUsageEstimates(s.items, s.stockHistory)[0].averageCycleDays, 3);
  });
  const parsedOpeningBackup = storage.validateAndParseBackup(JSON.stringify((await backup())));
  assert.ok(parsedOpeningBackup.ok);
  assert.equal(parsedOpeningBackup.stockHistory.find(entry => entry.deltaText === '开封状态变更').openingDate, open3);
  assert.equal(parsedOpeningBackup.stockHistory.find(entry => entry.deltaText === '开封状态变更').supplyEvent, 'opening_changed');
  ui.openEditModal(batchA.id);
  set('fieldOpenedDate', utils.shiftDaysFromToday(-4));
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(state.stockHistory[0].deltaText, '历史批次日期变更');
  assert.equal(state.stockHistory[0].supplyEvent, 'history_dates_changed');
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, null);
  const editedHistoryBackup = (await backup());
  editedHistoryBackup.stockHistory[0].deltaText = '历史日期已编辑';
  assert.ok((await restore(editedHistoryBackup, false)).ok);
  assert.equal(state.stockHistory[0].supplyEvent, 'history_dates_changed');
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, null);

  reset(batchB);
  state.catFilter = 'supplies';
  state.statsScopeFilter = 'supplies';
  state.pantryDisplayMode = 'card';
  domain.appendStockHistory({ action: 'open', itemId: batchB.id, category: 'supplies', date: open3,
    timestamp: '2026-01-01 12:00:00' });
  domain.appendStockHistory({ action: 'consume', itemId: batchB.id, category: 'supplies', date: today,
    timestamp: '2026-01-02 12:00:00', beforeQty: 2, afterQty: 1 });
  while (state.stockHistory.length < 499) {
    domain.appendStockHistory({ action: 'adjust', itemId: 'other', category: 'dry' });
  }
  assert.equal(state.stockHistory.length, 499);
  const historyIds = entries => Array.from(entries, entry => entry.id);
  const idsAt499 = historyIds(state.stockHistory);
  const oldestAt499 = idsAt499.at(-1);
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);
  renderEveryTab();
  assert.doesNotMatch(el('pantryList').querySelector('.supply-detail-card').textContent, /历史可能不完整/);
  assert.doesNotMatch(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /历史可能不完整/);
  ui.openStockHistoryModal('');
  state.historyPage = 9999; // 说明在最后一页
  ui.renderStockHistoryModal();
  assert.match(el('historyRetentionNotice').textContent, /不设条数上限/);
  ui.closeStockHistoryModal();
  domain.appendStockHistory({ action: 'adjust', itemId: 'other', category: 'dry' });
  assert.equal(state.stockHistory.length, 500);
  domain.appendStockHistory({ action: 'adjust', itemId: 'other', category: 'dry' });
  assert.equal(state.stockHistory.length, 501);
  assert.deepEqual(historyIds(state.stockHistory.slice(2)), idsAt499);
  assert.ok(state.stockHistory.some(entry => entry.id === oldestAt499));
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);
  renderEveryTab();
  assert.doesNotMatch(el('pantryList').querySelector('.supply-detail-card').textContent, /数据不足，暂不估算/);
  const expectedHistoryIds = historyIds(state.stockHistory);
  const unlimitedBackup = await backup();
  assert.equal(unlimitedBackup.stockHistory.length, 501);
  assert.deepEqual(historyIds(unlimitedBackup.stockHistory), expectedHistoryIds);
  assert.ok((await restore(unlimitedBackup, false)).ok);
  assert.equal(state.stockHistory.length, 501);
  assert.deepEqual(historyIds(state.stockHistory), expectedHistoryIds);
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].averageCycleDays, 3);

  renderEveryTab();
  assert.doesNotMatch(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /数据不足/);
  ui.openStockHistoryModal('');
  state.historyPage = 9999; // 说明在最后一页
  ui.renderStockHistoryModal();
  assert.match(el('historyRetentionNotice').textContent, /不设条数上限/);
  state.historySearchQuery = '不存在的记录';
  ui.renderStockHistoryModal();
  assert.match(el('stockHistoryList').textContent, /没有符合条件的流水/);
  assert.ok(el('historyRetentionNotice').classList.contains('hidden-view'), '没有结果时不显示说明');
  ui.closeStockHistoryModal();
  console.log('Supply batch filters, operations, CSV and usage estimates pass');

  const groupedLiters = make('grouped-liters', 1, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升', spec: '无香'
  });
  const groupedMilliliters = make('grouped-milliliters', 2, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6000, unit_spec_unit: '毫升', spec: '无香'
  });
  const groupedScented = make('grouped-scented', 1, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升', spec: '绿茶香'
  });
  const groupedUnspecified = make('grouped-unspecified', 1, '包', {
    category: 'supplies', brand: '分组测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升'
  });
  state.catFilter = 'supplies';
  state.statsScopeFilter = 'supplies';
  reset(groupedLiters, groupedMilliliters, groupedScented, groupedUnspecified);
  state.stockHistory = [
    { id: 'grouped-consume', itemId: groupedMilliliters.id, category: 'supplies', action: 'consume',
      date: utils.shiftDaysFromToday(-2), timestamp: '2026-01-02 12:00:00', beforeQty: 3, afterQty: 2 },
    { id: 'grouped-open', itemId: groupedMilliliters.id, category: 'supplies', action: 'open',
      date: utils.shiftDaysFromToday(-12), timestamp: '2026-01-01 12:00:00' },
    { id: 'scented-open', itemId: groupedScented.id, category: 'supplies', action: 'open',
      date: yesterday, timestamp: '2026-01-01 12:00:00' }
  ];
  const groupedEstimates = domain.getSupplyUsageEstimates(state.items, state.stockHistory);
  assert.equal(groupedEstimates.length, 3);
  assert.equal(groupedEstimates.find(entry => entry.key === domain.getProductGroupKey(groupedLiters)).remainingDays, 30);
  assert.equal(groupedEstimates.find(entry => entry.key === domain.getProductGroupKey(groupedScented)).remainingDays, null);
  renderEveryTab();
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /3种 · 30天/);
  assert.match(el('pantryList').querySelector('.supply-detail-card[data-id="grouped-liters"]').textContent, /6L.*无香/);
  assert.match(el('pantryList').querySelector('.supply-detail-card[data-id="grouped-milliliters"]').textContent, /6,000ml.*无香/);
  ui.openAddModal();
  set('fieldUnit', '包');
  set('fieldBrand', '分组测试');
  set('fieldName', '猫砂');
  set('fieldSpec', '无香');
  assert.equal(el('fieldNetWeight').value, '6');
  assert.equal(el('fieldNetWeightUnit').value, '升');
  set('fieldNetWeightUnit', '毫升');
  assert.equal(el('fieldNetWeight').value, '6000');
  ui.closeItemModal();
  ui.openStockHistoryModal(groupedLiters.id, true);
  assert.match(el('historyCountBadge').textContent, /^共 2 条$/);
  ui.closeStockHistoryModal();
  const groupingBackup = (await backup());
  assert.ok((await restore(groupingBackup, false)).ok);
  assert.equal(byId(groupedLiters.id).unit_spec_unit, '升');
  assert.equal(byId(groupedMilliliters.id).unit_spec_value, 6000);
  assert.equal(byId(groupedMilliliters.id).unit_spec_unit, '毫升');
  assert.equal(byId(groupedScented.id).spec, '绿茶香');
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory).length, 3);
  ui.openEditModal(groupedLiters.id);
  assert.equal(el('fieldSpecLabel').textContent, '款式补充');
  assert.equal(el('fieldSpec').value, '无香');
  set('fieldSpec', '绿茶香');
  el('itemForm').requestSubmit();
  assert.equal(byId(groupedLiters.id).spec, '绿茶香');
  assert.equal(domain.getProductGroupKey(byId(groupedLiters.id)), domain.getProductGroupKey(byId(groupedScented.id)));
  const groupedArchives = [groupedLiters, groupedMilliliters, groupedScented].map(entry => make('archive-' + entry.id, 0, '包', {
    ...entry, id: 'archive-' + entry.id, quantity: 0, sourceBatchId: entry.id, consumedCount: 1, lastQuantity: 1, finishedDate: today
  }));
  reset(...groupedArchives);
  state.statusFilter = 'empty';
  renderEveryTab();
  assert.equal(el('pantryList').querySelectorAll('.archive-card').length, 2);
  console.log('Supply equivalent units, variants and backup grouping pass');
  state.statsScopeFilter = 'all';
  state.catFilter = 'all';
  state.pantryDisplayMode = 'card';

  const sampleItem = make('sample-integration', 2, '罐', { isSample: true, unit_net_weight_g: 100 });
  const realItem = make('real-integration', 1, '罐', { unit_net_weight_g: 100 });
  state.statsScopeFilter = 'all';
  state.catFilter = 'all';
  reset(sampleItem, realItem);
  feed(sampleItem, '半罐');
  assert.equal(state.logs[0].isSample, true);
  assert.ok(state.stockHistory.every(entry => entry.isSample));
  state.logs.push(domain.sanitizeLog({ id: 'legacy-sample-log', itemId: sampleItem.id, date: today, amount: '1罐' }));
  state.stockHistory.push(domain.sanitizeStockHistoryEntry({ id: 'legacy-sample-history', itemId: sampleItem.id, action: 'open' }));
  await clearSamplesAndWait();
  assert.deepEqual(Array.from(state.items, entry => entry.id), [realItem.id]);
  assert.equal(state.logs.length, 0);
  assert.equal(state.stockHistory.length, 0);
  await persisted(s => { assert.equal(s.items.length, 1); assert.equal(s.logs.length, 0); });

  const sampleSupply = make('sample-supply', 5, '包', {
    category: 'supplies', brand: '日用品测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    isSample: true, isOpened: true, openedDate: utils.shiftDaysFromToday(-3)
  });
  const realSupply = make('real-supply', 2, '包', {
    category: 'supplies', brand: '日用品测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    isOpened: true, openedDate: utils.shiftDaysFromToday(-2)
  });
  const sampleSupplyArchive = make('sample-supply-archive', 0, '包', {
    category: 'supplies', brand: '日用品测试', name: '猫砂', unit_spec_value: 6, unit_spec_unit: '升',
    sourceBatchId: sampleSupply.id
  });
  const supplyHistory = (id, itemId, action, date, order, extra = {}) => domain.sanitizeStockHistoryEntry({
    id, itemId, action, category: 'supplies', date,
    timestamp: '2026-01-' + String(order).padStart(2, '0') + ' 12:00:00',
    beforeQty: 3, afterQty: action === 'consume' ? 2 : 3, ...extra
  });
  const legacySampleHistory = [
    supplyHistory('sample-create', sampleSupply.id, 'create', yesterday, 1),
    supplyHistory('sample-open', sampleSupply.id, 'open', utils.shiftDaysFromToday(-30), 1),
    supplyHistory('sample-consume', sampleSupply.id, 'consume', today, 2),
    supplyHistory('sample-shadow-open', sampleSupplyArchive.id, 'open', utils.shiftDaysFromToday(-20), 1),
    supplyHistory('sample-shadow-consume', sampleSupplyArchive.id, 'consume', today, 2)
  ];
  const realSupplyHistory = [
    supplyHistory('real-open', realSupply.id, 'open', utils.shiftDaysFromToday(-10), 1),
    supplyHistory('real-consume', realSupply.id, 'consume', utils.shiftDaysFromToday(-2), 2),
    supplyHistory('flagged-open', realSupply.id, 'open', utils.shiftDaysFromToday(-30), 3, { isSample: true }),
    supplyHistory('flagged-consume', realSupply.id, 'consume', today, 4, { isSample: true })
  ];
  const orphanHistory = supplyHistory('unrelated-orphan', 'missing-item', 'consume', today, 5);
  state.catFilter = 'supplies';
  state.statsScopeFilter = 'supplies';
  reset(sampleSupply);
  state.stockHistory = legacySampleHistory.slice(0, 3);
  renderEveryTab();
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].remainingDays, null);
  assert.match(el('pantryList').querySelector('.supply-detail-card[data-id="sample-supply"]').textContent, /示例库存未计入预测/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /示例库存未计入预测/);
  assert.doesNotMatch(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /最先用完/);

  reset(sampleSupply, sampleSupplyArchive, realSupply);
  state.stockHistory = [...legacySampleHistory, ...realSupplyHistory, orphanHistory];
  const legacySupplyBackup = (await backup());
  legacySupplyBackup.version = 2;
  for (const entry of legacySupplyBackup.stockHistory) {
    if (entry.itemId === sampleSupply.id || entry.itemId === sampleSupplyArchive.id) delete entry.isSample;
  }
  delete legacySupplyBackup.items.find(entry => entry.id === sampleSupplyArchive.id).isSample;
  const legacyArray = storage.validateAndParseBackup(JSON.stringify([sampleSupply, realSupply]));
  assert.ok(legacyArray.ok);
  assert.equal(domain.getSupplyUsageEstimates(legacyArray.items, legacyArray.stockHistory)[0].quantity, 2);
  assert.equal(domain.getSupplyUsageEstimates(legacyArray.items, legacyArray.stockHistory)[0].remainingDays, null);
  assert.ok((await restore(legacySupplyBackup, false)).ok);
  const supplyAfterRestore = domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0];
  assert.equal(supplyAfterRestore.quantity, 2);
  assert.equal(supplyAfterRestore.openedCount, 1);
  assert.equal(supplyAfterRestore.item.id, realSupply.id);
  assert.equal(supplyAfterRestore.averageCycleDays, 8);
  assert.equal(supplyAfterRestore.remainingDays, 14);
  assert.equal(domain.getSupplyBatchEstimate(byId(sampleSupply.id), supplyAfterRestore).latestArrivalDate, yesterday);
  renderEveryTab();
  const restoredSampleCard = el('pantryList').querySelector('.supply-detail-card[data-id="sample-supply"]');
  const restoredRealCard = el('pantryList').querySelector('.supply-detail-card[data-id="real-supply"]');
  assert.match(restoredSampleCard.textContent, /示例库存未计入预测/);
  assert.match(restoredRealCard.textContent, /预计还能用 14 天/);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--supplies').title, /14天.*示例库存未计入预测/);
  await persisted(s => {
    assert.equal(domain.getSupplyUsageEstimates(s.items, s.stockHistory)[0].remainingDays, 14);
    assert.ok(s.stockHistory.some(entry => entry.id === orphanHistory.id));
  });
  await clearSamplesAndWait();
  assert.deepEqual(Array.from(state.items, entry => entry.id), [realSupply.id]);
  assert.ok(state.stockHistory.some(entry => entry.id === orphanHistory.id));
  assert.ok(state.stockHistory.some(entry => entry.id === 'real-consume'));
  assert.ok(!state.stockHistory.some(entry => entry.itemId === sampleSupply.id || entry.itemId === sampleSupplyArchive.id || entry.isSample));
  assert.equal(domain.getSupplyUsageEstimates(state.items, state.stockHistory)[0].remainingDays, 14);
  await persisted(s => {
    assert.deepEqual(Array.from(s.items, entry => entry.id), [realSupply.id]);
    assert.ok(s.stockHistory.some(entry => entry.id === orphanHistory.id));
  });
  state.catFilter = 'all';
  state.statsScopeFilter = 'all';
  console.log('Sample supplies excluded from forecasts and legacy backup cleanup pass');

  reset(realItem);
  state.settings.unsavedChangesCount = 3;
  state.settings.lastBackupDate = '2020-01-01';
  assert.ok(await save());
  const countBeforeMerge = state.settings.unsavedChangesCount;
  const mergeData = (await backup());
  mergeData.items.push(make('new-import', 1));
  assert.ok((await restore(mergeData)).ok);
  assert.equal(state.settings.unsavedChangesCount, countBeforeMerge + 1);
  assert.equal(state.settings.lastBackupDate, '2020-01-01');
  await persisted(s => assert.equal(s.settings.unsavedChangesCount, countBeforeMerge + 1));
  assert.ok((await restore((await backup()))).ok);
  assert.equal(state.settings.unsavedChangesCount, countBeforeMerge + 1);

  const firstProduct = make('same-product-1', 1, '袋', { category: 'dry', name: '同款' });
  const secondProduct = make('same-product-2', 1, '袋', { category: 'dry', name: '同款' });
  reset(firstProduct, secondProduct, make('other-brand-supply', 1, '袋', { category: 'supplies', brand: '日用品品牌' }));
  assert.match(el('pantryStockSummary').textContent, /口粮 1款 · 1个品牌/);

  const staleOpen = make('stale-open', 1, '罐', {
    expDate: utils.shiftDaysFromToday(200), isOpened: true,
    openedDate: utils.shiftDaysFromToday(-10), openDaysLimit: 3
  });
  reset(staleOpen);
  assert.match(el('feedingExpiredList').textContent, /开封过期 7 天|过期 7 天/);
  el('feedingExpiredList').querySelector('[data-discard-item="stale-open"]').click();
  assert.match(el('confirmMessage').textContent, /丢弃.*不记录喂食/);
  el('confirmCancelBtn').click();
  assert.equal(staleOpen.quantity, 1);

  // The inventory overview always shows all categories, including when old state contains a scope.
  state.statsScopeFilter = 'med';
  renderEveryTab();
  assert.ok(!el('priorityFeedList').parentElement.classList.contains('hidden-view'));
  assert.ok(el('categoryStatsGrid').querySelector('.forecast-tile--can'));
  assert.match(el('feedingExpiredList').textContent, /过期 7 天/);
  assert.doesNotMatch(el('priorityFeedList').textContent, /stale-open/);
  state.statsScopeFilter = 'all';

  const sampleForecast = make('sample-forecast', 2, '罐', { isSample: true, unit_net_weight_g: 100 });
  reset(sampleForecast);
  // 只有示例：照常显示天数，设过每日量的用设的（200g ÷ 80g）
  assert.equal(state.settings.dailyFeedGrams.can, 80);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days b').textContent, '3');
  assert.doesNotMatch(el('categoryStatsGrid').textContent, /示例库存未计入预测|设置每日量/);
  assert.match(el('viewStats').querySelector('.forecast-guess').textContent, /这是示例/);
  // 录过自己的：示例不算进去
  reset(sampleForecast, make('own-treat', 1, '盒', { category: 'treat' }));
  assert.equal(el('viewStats').querySelector('.forecast-guess'), null);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--can').textContent, /示例库存未计入预测/);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-days'), null);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .forecast-quantity').textContent, '—');

  const openedMix = mixed();
  openedMix.flavors[0].openedDate = today;
  openedMix.flavors[0].openRemainFraction = 0.5;
  reset(openedMix);
  let exportedCsv = '';
  storage.triggerFileDownload = (_name, content) => { exportedCsv = content; return true; };
  storage.exportItemsCsv();
  storage.triggerFileDownload = originalDownload;
  assert.match(exportedCsv, /已开封/);
  assert.match(exportedCsv, new RegExp('鸡：' + today));
  assert.match(exportedCsv, /鸡：余1\/2杯/);

  const wholeOpened = make('whole-open-rollback', 1, '罐');
  reset(wholeOpened);
  feed(wholeOpened, '1罐');
  el('confirmOkBtn').click();
  assert.equal(wholeOpened.quantity, 0);
  undo(state.logs[0]);
  assert.equal(wholeOpened.quantity, 1);
  assert.equal(wholeOpened.isOpened, false);
  await settle();
  await persisted(s => { assert.equal(s.items[0].quantity, 1); assert.equal(s.items[0].isOpened, false); });

  reset(make('older-snapshot', 1));
  assert.ok(await new Promise(resolve => storage.savePreRestoreSnapshot(resolve)));
  const snapshotKey = w.MeowPantry.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT;
  const newer = JSON.parse(w.localStorage.getItem(snapshotKey));
  newer.savedAtMs += 1000;
  newer.items = [{ ...make('newer-snapshot', 2), images: undefined }];
  w.localStorage.setItem(snapshotKey, JSON.stringify(newer));
  assert.ok(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)));
  assert.equal(state.items[0].id, 'older-snapshot', 'a compact local copy is never a complete recovery point');

  const analysisBatch = make('analysis-batch-a', 3, '杯', {
    name: '混合餐', unit_net_weight_g: 50, expDate: utils.shiftDaysFromToday(40),
    openDaysLimit: 3, batchCode: '批号A', purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 2, quantity: 2, palatability: 'love',
        openedDate: utils.shiftDaysFromToday(-4), openRemainFraction: 0.5 },
      { id: 'rabbit', name: '蓝莓兔', perPack: 1, quantity: 1, palatability: 'meh' }
    ]
  });
  const analysisBatchB = make('analysis-batch-b', 3, '杯', {
    name: '混合餐', unit_net_weight_g: 50, expDate: utils.shiftDaysFromToday(100),
    batchCode: '批号B', purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 2, quantity: 2, palatability: 'meh' },
      { id: 'rabbit', name: '蓝莓兔', perPack: 1, quantity: 1, palatability: 'ok' }
    ]
  });
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.pantryHealthFilter = '';
  state.pantryDisplayMode = 'card';
  state.statsScopeFilter = 'all';
  state.statsTierTab = 'all';
  state.settings.warnDays = 60;
  reset(analysisBatch, analysisBatchB);
  assert.deepEqual(readSummary()[1], ['1', '共 2件', false]);
  assert.deepEqual(readSummary()[2], ['1', '共 1件', false]);
  el('statCardExpiring').click();
  assert.ok(el('pantryList').querySelector('[data-id="analysis-batch-a"]'));
  state.statusFilter = 'in_stock';
  state.searchQuery = '草莓鸡';
  ui.renderPantry();
  assert.ok(el('pantryList').querySelector('[data-id="analysis-batch-a"]'));
  state.searchQuery = '';
  renderEveryTab();
  const expiredRow = Array.from(el('feedingExpiredList').children).find(row =>
    row.textContent.includes('草莓鸡') && /过期 \d+ 天/.test(row.textContent));
  assert.match(expiredRow.textContent, /草莓鸡开封过期 \d+ 天1杯 · 已开封$/);
  // Sealed units blocked by an expired opened unit stay out of the priority list until it is discarded.
  assert.equal(el('priorityFeedList').querySelector('[data-priority-feed="analysis-batch-a"][data-priority-flavor="chicken"]'), null);
  assert.ok(el('feedingExpiredList').querySelector('[data-discard-item="analysis-batch-a"]'));
  const quickButtons = Array.from(el('dailyQuickFeedBox').querySelectorAll('[data-quick-feed-item]'));
  assert.equal(quickButtons.length, 2);
  assert.match(quickButtons.find(button => button.dataset.quickFeedItem === analysisBatch.id).textContent, /批次.*含已过期开封件/);
  assert.notEqual(quickButtons[0].textContent, quickButtons[1].textContent);
  quickButtons.find(button => button.dataset.quickFeedItem === analysisBatch.id).click();
  assert.match(el('feedFlavorSelect').options[1].textContent, /开封已过期，请先处理/);
  assert.doesNotMatch(el('feedFlavorSelect').options[2].textContent, /过期/);
  ui.closeFeedModal();

  const records = w.MeowPantry.Stats.ratingRecords(state.items);
  assert.equal(records.length, 4);
  assert.equal(el('tierTotalEvaluatedBadge').textContent, '已评 4条');
  state.statsTierTab = 'meh';
  w.MeowPantry.Stats.renderStatsView();
  assert.equal(el('palTierCardsList').children.length, 2);
  assert.match(el('palTierCardsList').textContent, /草莓鸡/);
  assert.match(el('palTierCardsList').textContent, /蓝莓兔/);
  assert.match(el('palTierCardsList').textContent, /批次 1/);
  assert.doesNotMatch(el('palTierCardsList').textContent, /批号|购入渠道|到期日期/);
  assert.equal(el('palTierCardsList').querySelectorAll('.palatability-label').length, 2);
  el('palTierTabBar').querySelector('[data-tier-tab="meh"]').click();
  assert.equal(state.statsTierTab, 'all');
  // 同名商品按批次合并：两个批次、两种口味 → 2 行，每行一个「+ 复购」，计数仍按评价条数
  assert.equal(el('palTierCardsList').children.length, 2);
  assert.equal(el('palTierCardsList').querySelectorAll('[data-tier-restock]').length, 2);
  assert.equal(el('palReviewCount').textContent, '4 条');
  assert.ok(el('palTierCardsList').querySelector('[data-pal-toggle][aria-expanded="false"]'));
  assert.match(el('palTierCardsList').textContent, /2 批次/);
  assert.equal(el('palTierCardsList').querySelectorAll('.pal-batch-row').length, 4);
  el('palTierCardsList').querySelector('[data-pal-toggle]').click();
  assert.equal(el('palTierCardsList').querySelector('[data-pal-toggle]').getAttribute('aria-expanded'), 'true');
  assert.equal(el('palTierCardsList').querySelector('.pal-batch-list').hidden, false);
  assert.match(el('palTierCardsList').querySelector('.pal-batch-dates').textContent, /^(生产 \d{4}-\d{2}-\d{2} · )?到期 \d{4}-\d{2}-\d{2}/);
  assert.ok(el('palTierCardsList').querySelector('.palatability-label--prev'));
  assert.ok(el('palTierCardsList').querySelector('.pal-batch-trend'));
  assert.ok(el('statsSubViewPal').querySelector('.filter-result').classList.contains('hidden-view'));
  state.items.push(make('rated-med', 1, '支', { category: 'med', brand: '大宠爱', name: '外驱', palatability: 'love' }));
  el('palTierTabBar').querySelector('[data-tier-tab="love"]').click();
  assert.equal(state.statsTierTab, 'love');
  el('palGroupSwitch').querySelector('[data-pal-group="med"]').click();
  assert.equal(state.statsPalGroup, 'med');
  assert.equal(state.statsTierTab, 'all');
  assert.equal(el('tierTotalEvaluatedBadge').textContent, '已评 5条');
  assert.equal(el('palGroupSwitch').querySelector('[data-pal-group="med"] [data-pal-group-count]').textContent, '1');
  assert.deepEqual(Array.from(el('palTierTabBar').querySelectorAll('[data-tier-label]'), label => label.textContent),
    ['顺利', '需哄喂', '抗拒', '吐了']);
  assert.deepEqual(Array.from(el('palTierTabBar').querySelectorAll('[data-tier-emoji]'), emoji => emoji.textContent),
    ['😊', '🥺', '😣', '🤮']);
  assert.equal(el('palTierTabBar').querySelector('[data-tier-tab="love"] [data-tier-count]').textContent, '1');
  assert.equal(el('palTierCardsList').children.length, 1);
  assert.match(el('palTierCardsList').textContent, /外驱.*大宠爱/);
  assert.equal(el('palTierCardsList').querySelector('.palatability-label').getAttribute('aria-label'), '顺利');
  assert.equal(el('palTierCardsList').querySelector('.palatability-label').textContent, '😊');
  el('palGroupSwitch').querySelector('[data-pal-group="supp"]').click();
  assert.deepEqual(Array.from(el('palTierTabBar').querySelectorAll('[data-tier-label]'), label => label.textContent),
    ['主动吃', '拌粮吃', '需哄喂', '拒食']);
  assert.match(el('palTierCardsList').textContent, /还没有营养品评价记录/);
  el('palGroupSwitch').querySelector('[data-pal-group="food"]').click();
  state.items.pop();
  const shadowRating = make('analysis-shadow', 0, '杯', {
    name: '混合餐', unit_net_weight_g: 50, sourceBatchId: analysisBatch.id,
    palatability: 'love'
  });
  assert.equal(w.MeowPantry.Stats.ratingRecords([analysisBatch, analysisBatchB, shadowRating]).length, 4);

  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactMixed = el('pantryList').querySelector('[data-id="analysis-batch-a"]');
  assert.doesNotMatch(compactMixed.textContent, /😍|😣/);
  const mixedDetail = batchDetail(analysisBatch.id);
  const mixedRatingLabel = mixedDetail.querySelector('.detail-card-palatability').getAttribute('aria-label');
  assert.match(mixedRatingLabel, /草莓鸡：超爱吃/);
  assert.match(mixedRatingLabel, /蓝莓兔：不爱吃/);
  storage.triggerFileDownload = (_name, content) => { exportedCsv = content; return true; };
  storage.exportItemsCsv();
  storage.triggerFileDownload = originalDownload;
  assert.match(exportedCsv, /"50g"/);
  assert.match(exportedCsv, /草莓鸡：超爱吃；蓝莓兔：不爱吃/);
  assert.match(exportedCsv, /草莓鸡：2杯；蓝莓兔：1杯/);

  const staleTimeline = make('timeline-stale', 1, '罐', {
    name: '过期开封', expDate: utils.shiftDaysFromToday(20),
    isOpened: true, openedDate: utils.shiftDaysFromToday(-5), openDaysLimit: 2
  });
  const freshTimeline = make('timeline-fresh', 1, '罐', {
    name: '有效库存', expDate: utils.shiftDaysFromToday(40), unit_net_weight_g: 100
  });
  reset(staleTimeline, freshTimeline);
  assert.match(el('expiryTimelineCountBadge').textContent, new RegExp('^最近 ' + freshTimeline.expDate.slice(0, 4) + '年' + Number(freshTimeline.expDate.slice(5, 7)) + '月'));
  assert.doesNotMatch(el('expiryMonthTimelineList').textContent, /过期开封/);
  const missingWeight = make('missing-weight', 1, '罐', { unit_net_weight_g: null });
  reset(missingWeight);
  assert.equal(el('categoryStatsGrid').querySelector('.forecast-tile--can .fnote-total').textContent, '待补填');
  reset(missingWeight, freshTimeline);
  assert.match(el('categoryStatsGrid').querySelector('.forecast-tile--can .fnote-total').textContent, /共 100g（已换算）/);
  state.brandScopeFilter = 'supplies';
  reset(supply, freshTimeline);
  assert.match(el('brandStatsList').textContent, /喵洁/);
  assert.doesNotMatch(el('brandStatsList').textContent, /测试牌/);
  console.log('Cross-page inventory and rating consistency pass');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
