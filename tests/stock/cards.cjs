// 库存测试：库存卡片、开封弹窗和到期显示。单独跑：node tests/stock/cards.cjs
const assert = require('node:assert/strict');
const { setup, json } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, toastHistory, settle, waitForToast, today, yesterday, el, batchDetail, set, make, mixed, reset,
    renderEveryTab
  } = await setup();

  const readSummary = () => (ui.switchTab('pantry'), ['InStock', 'Expiring', 'Expired', 'Empty']).map((key, index) => [
    el('count' + key).textContent,
    el('count' + (index === 0 ? 'Stock' : key) + 'Pieces').textContent,
    el('count' + key).classList.contains('is-zero')
  ]);
  const soon = make('soon', 2, '罐', { expDate: utils.shiftDaysFromToday(20) });
  const later = make('later', 3, '袋', { expDate: utils.shiftDaysFromToday(45) });
  const more = make('more', 4, '杯', { expDate: utils.shiftDaysFromToday(75) });
  const last = make('last', 5, '杯', { expDate: utils.shiftDaysFromToday(105) });
  const countedByOpenDate = make('open-soon', 2, '盒', {
    isOpened: true, openedDate: today, openDaysLimit: 10, openRemainFraction: 0.25
  });
  const overdueTwice = make('overdue', 2, '罐', {
    expDate: yesterday, isOpened: true, openedDate: utils.shiftDaysFromToday(-2), openDaysLimit: 1
  });
  const sharedStock = make('shared-stock', 3, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4, seal: 'shared' }
  });
  const weighingStock = make('weight', 200, 'g', { expDate: yesterday });
  const archive = make('archive', 0, '罐', { name: '同款', consumedCount: 4, lastQuantity: 4 });
  const otherBatch = make('other-batch', 0, '罐', { name: '同款', lastQuantity: 3 });
  const partialArchive = make('shadow', 0, '罐', { sourceBatchId: soon.id, consumedCount: 2 });
  const duplicateArchive = make('duplicate-shadow', 0, '罐', { sourceBatchId: soon.id, consumedCount: 2 });
  reset(soon, later, more, last, countedByOpenDate, overdueTwice, sharedStock, weighingStock,
    archive, otherBatch, partialArchive, duplicateArchive);
  const fixturesBeforeRender = json(state.items);
  for (const [threshold, batches, pieces] of [[30, 2, 3], [60, 3, 6], [90, 4, 10], [120, 5, 15]]) {
    el('warnDaysGroup').querySelector('[data-warn-days="' + threshold + '"]').click();
    assert.equal(state.settings.warnDays, threshold);
    assert.deepEqual(readSummary(), [
      ['8', '共 19件', false], [String(batches), '共 ' + pieces + '件', false],
      ['2', '共 2件', false], ['3', '共 9件', false]
    ]);
  }
  assert.deepEqual(json(state.items), fixturesBeforeRender);
  el('statCardExpiring').click();
  assert.equal(state.statusFilter, 'expiring');
  assert.equal(readSummary()[1][1], '共 15件');
  reset(soon, make('legacy-archive', 0, '罐'));
  assert.deepEqual(readSummary()[2], ['0', '共 0件', true]);
  assert.deepEqual(readSummary()[3], ['1', '件数未明', false]);
  reset(archive, make('conflict', 0, '罐', { sourceBatchId: archive.id, consumedCount: 5 }));
  assert.equal(readSummary()[3][1], '件数未明');
  reset(make('shared-archive', 0, '杯', {
    consumedCount: 3, purchasePackaging: { count: 1, outerUnit: '盒', size: 4, seal: 'shared' }
  }));
  assert.equal(readSummary()[3][1], '件数未明');
  reset(make('weight-archive', 0, 'g', { consumedCount: 150 }));
  assert.deepEqual(readSummary()[3], ['1', '共 0件', false]);
  reset();
  assert.deepEqual(readSummary(), Array.from({ length: 4 }, () => ['0', '共 0件', true]));
  await settle();
  console.log('Summary cards pass');

  assert.equal(el('stockDetailsBtn'), null);
  assert.equal(el('stockQuantityDetails'), null);
  storage.applyLoadedSettings({ stockDetailsExpanded: true, stockQuantityDetailsOpen: true });
  assert.equal(state.settings.stockDetailsExpanded, undefined);
  assert.equal(state.settings.stockQuantityDetailsOpen, undefined);
  const assertDetail = (unit, quantity, labels) => {
    const count = domain.summarizeStockQuantity(state.items).units[unit];
    const status = domain.summarizeStockDetailStatuses(state.items)[unit];
    assert.equal(count.sealed + count.opened, quantity);
    assert.deepEqual([
      count.opened ? '开封 ' + count.opened : '',
      status.expiring ? '临期 ' + status.expiring : '',
      status.expired ? '过期 ' + status.expired : '',
      status.unknown ? '保质期状态待确认 ' + status.unknown : ''
    ].filter(Boolean), labels);
  };
  const assertPieceTotalsMatchDetails = () => {
    const pieces = Object.values(domain.summarizeStockDetailStatuses(state.items));
    for (const [id, status] of [['countExpiringPieces', 'expiring'], ['countExpiredPieces', 'expired']]) {
      assert.equal(el(id).textContent, '共 ' + pieces.reduce((sum, row) => sum + row[status], 0) + '件');
    }
  };

  const screenshotCans = make('three-cans', 3, '罐', {
    isOpened: true, openedDate: today, openDaysLimit: 1, openRemainFraction: 0.25
  });
  const screenshotBag = make('soon-single-bag', 1, '袋', { expDate: today });
  const freshBag = make('fresh-single-bag', 1, '袋');
  reset(screenshotCans, screenshotBag, freshBag);
  assertDetail('罐', 3, ['开封 1', '临期 1']);
  assertDetail('袋', 2, ['临期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 2件', false]);
  assertPieceTotalsMatchDetails();

  const eight = make('eight', 8, '罐');
  const twoBags = make('soon-bags', 2, '袋', { expDate: today });
  reset(eight, twoBags);
  assertDetail('罐', 8, []);
  assertDetail('袋', 2, ['临期 2']);
  Object.assign(eight, { isOpened: true, openedDate: today, openDaysLimit: 11, openRemainFraction: 0.25 });
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1']);
  eight.openDaysLimit = 2;
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '临期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 3件', false]);
  assertPieceTotalsMatchDetails();
  eight.expDate = today;
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '临期 8']);
  assert.deepEqual(readSummary()[1], ['2', '共 10件', false]);
  assertPieceTotalsMatchDetails();
  eight.openedDate = utils.shiftDaysFromToday(-3);
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '临期 7', '过期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 9件', false]);
  assert.deepEqual(readSummary()[2], ['1', '共 1件', false]);
  assertPieceTotalsMatchDetails();
  eight.expDate = '2099-01-01';
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '过期 1']);
  assert.deepEqual(readSummary()[2], ['1', '共 1件', false]);
  assertPieceTotalsMatchDetails();
  eight.expDate = yesterday;
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '过期 8']);
  eight.expDate = '2099-01-01';
  eight.openedDate = '';
  ui.renderPantry();
  assertDetail('罐', 8, ['开封 1', '保质期状态待确认 1']);

  const flavors = mixed();
  Object.assign(flavors, { expDate: utils.shiftDaysFromToday(40), openDaysLimit: 3 });
  flavors.flavors[0].openedDate = utils.shiftDaysFromToday(-4);
  flavors.flavors[1].openedDate = today;
  const sharedDetail = make('shared-detail', 3, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4, seal: 'shared' },
    isOpened: true, openedDate: today, openDaysLimit: 2
  });
  const noUnit = make('legacy-no-unit', 1, null);
  reset(flavors, sharedDetail, weighingStock, noUnit);
  assertDetail('杯', 2, ['开封 2', '临期 1', '过期 1']);
  assertDetail('盒', 1, ['开封 1', '临期 1']);
  assert.deepEqual(readSummary()[1], ['2', '共 2件', false]);
  assert.deepEqual(readSummary()[2], ['2', '共 1件', false]);
  assertPieceTotalsMatchDetails();
  state.catFilter = 'med';
  state.brandFilter = '不存在的品牌';
  state.searchQuery = '不存在的商品';
  state.pantryPage = 2;
  renderEveryTab();
  console.log('Stock packaging count rules pass');

  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.searchQuery = '';
  state.pantryPage = 1;
  state.pantryDisplayMode = 'card';
  state.pantryPageSize = 20;
  const openedCardItem = make('opened-card', 3, '罐', {
    prodDate: utils.shiftDaysFromToday(-20), expDate: utils.shiftDaysFromToday(20),
    isOpened: true, openedDate: utils.shiftDaysFromToday(-3), openDaysLimit: 4,
    openRemainFraction: 0.25, eatenCount: 1, palatability: 'ok'
  });
  const unopenedCardItem = make('unopened-card', 2, '杯', { prodDate: today, openDaysLimit: 4, eatenCount: 2 });
  const defaultLimitItem = make('default-limit', 1, '罐', { isOpened: true, openedDate: today });
  const longLimitItem = make('long-limit', 1, '罐', { isOpened: true, openedDate: today, openDaysLimit: 45 });
  const twoDayItem = make('two-day-limit', 3, '罐', { isOpened: true, openedDate: today, openDaysLimit: 2, openRemainFraction: 0.75 });
  const missingLimitItem = make('missing-limit', 1, '罐', { isOpened: true, openedDate: today });
  delete missingLimitItem.openDaysLimit;
  const salmonFins = make('salmon-fins', 1, '袋', {
    brand: 'GOURMATE', name: 'King Salmon Fins', isOpened: true, openedDate: today
  });
  const partlyUsedCan = make('partly-used-can', 1, '罐', {
    isOpened: true, openedDate: today, openRemainFraction: 0.25
  });
  const multiCardItem = mixed();
  multiCardItem.openDaysLimit = 4;
  multiCardItem.flavors[0].openedDate = utils.shiftDaysFromToday(-2);
  multiCardItem.flavors[0].openRemainFraction = 0.5;
  multiCardItem.flavors[1].openedDate = utils.shiftDaysFromToday(-3);
  multiCardItem.flavors[1].openRemainFraction = 0.25;
  const sharedMixed = mixed();
  sharedMixed.id = 'shared-mixed-card';
  sharedMixed.purchasePackaging.seal = 'shared';
  sharedMixed.isOpened = true;
  sharedMixed.openedDate = today;
  sharedMixed.openDaysLimit = 4;
  sharedMixed.flavors[0].openedDate = yesterday;
  sharedMixed.flavors[0].openRemainFraction = 0.5;
  sharedMixed.flavors[1].openedDate = today;
  sharedMixed.flavors[1].openRemainFraction = 0.25;
  reset(openedCardItem, unopenedCardItem, defaultLimitItem, longLimitItem, twoDayItem, missingLimitItem, multiCardItem, sharedDetail, salmonFins, partlyUsedCan);
  const card = id => w.document.querySelector('[data-action="item-history"][data-id="' + id + '"]').closest('article');

  const confirmOpenItem = make('confirm-open', 2, '袋', { openDaysLimit: 1 });
  reset(confirmOpenItem);
  domain.appendStockHistory({ action: 'create', date: utils.shiftDaysFromToday(-3), itemId: confirmOpenItem.id,
    category: confirmOpenItem.category, brand: confirmOpenItem.brand, name: confirmOpenItem.name, unit: confirmOpenItem.unit });
  await settle();
  if (storage.isSessionProtected()) {
    const retryResult = await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })));
    assert.equal(retryResult.ok, true, 'synthetic interaction state must be fully persisted before UI actions');
  }
  assert.equal(storage.canMutate(), true, 'the following interaction suite starts from a verified persisted baseline');
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  let openCard = card(confirmOpenItem.id);
  assert.equal(openCard.querySelector('[data-action="card-menu"] use').getAttribute('href'), '#ui-more-vertical');
  openCard.querySelector('[data-action="card-menu"]').click();
  assert.deepEqual(Array.from(openCard.querySelectorAll('.card-overflow-menu .card-overflow-title'), node => node.textContent),
    ['记开封', '标记已吃完', '编辑', '删除']);
  const menuOpenRow = openCard.querySelector('.card-overflow-menu [data-action="toggle-open"]');
  assert.equal(menuOpenRow.querySelector('.card-overflow-subtitle').textContent, '从在库拆 1 ' + confirmOpenItem.unit);
  assert.deepEqual(Array.from(openCard.querySelectorAll('.card-overflow-menu .icon-tile'), tile => tile.className),
    ['icon-tile icon-tile--accent', 'icon-tile icon-tile--neutral', 'icon-tile icon-tile--neutral', 'icon-tile icon-tile--danger']);
  assert.equal(menuOpenRow.querySelector('.icon-tile use').getAttribute('href'), '#ui-' + w.MeowPantry.ICON_OPEN);
  assert.equal(w.MeowPantry.ICON_OPEN, 'scissors');
  const firstOpenButton = openCard.querySelector('[data-action="toggle-open"]');
  assert.ok(openCard.isConnected && firstOpenButton.isConnected, 'opening action must use the current rendered card');
  firstOpenButton.click();
  assert.equal(el('confirmTitle').textContent, '确认记录开封？');
  assert.match(el('confirmMessage').textContent, new RegExp(today));
  assert.equal(el('confirmOkBtn').textContent, '确认开封');
  assert.ok(el('confirmModalBackdrop').classList.contains('confirm-open-action'));
  assert.ok(el('confirmModalBackdrop').classList.contains('confirm-open-date'));
  assert.match(el('confirmModalBackdrop').querySelector('.delete-log-subtitle').textContent, new RegExp(confirmOpenItem.name));
  assert.ok(el('confirmMessage').querySelector('strong'), 'the opening date is emphasised in the message');
  assert.equal(el('confirmOpenDateWrap').querySelector('.open-date-field-label').textContent, '开封日期');
  assert.equal(el('confirmOpenDateWrap').querySelector('[data-open-date-offset="0"]').getAttribute('aria-pressed'), 'true');
  assert.ok(el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-1"]').classList.contains('choice-chip'));
  el('confirmModalBackdrop').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.equal(confirmOpenItem.isOpened, false);
  openCard = card(confirmOpenItem.id);
  openCard.querySelector('[data-action="card-menu"]').click();
  openCard.querySelector('[data-action="toggle-open"]').click();
  assert.equal(el('confirmOpenDateInput').value, today);
  assert.ok(el('confirmOpenDateWrap').querySelector('[data-open-date-offset="0"]').classList.contains('active'));
  set('confirmOpenDateInput', utils.shiftDaysFromToday(1));
  assert.match(el('confirmOpenDateWrap').querySelector('[data-open-date-error]').textContent, /不能晚于今天/);
  assert.equal(el('confirmOkBtn').disabled, true);
  el('confirmOkBtn').click();
  assert.equal(confirmOpenItem.isOpened, false);
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-7"]').click();
  assert.equal(el('confirmOpenDateWrap').querySelector('[data-open-date-error]').textContent, '');
  assert.equal(el('confirmOkBtn').disabled, false);
  el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-3"]').click();
  assert.ok(!el('confirmOpenDateWrap').querySelector('[data-open-date-warning]').classList.contains('hidden-view'));
  el('confirmOpenDateWrap').querySelector('[data-open-date-offset="-1"]').click();
  assert.equal(el('confirmOpenDateWrap').querySelector('[data-open-date-error]').textContent, '');
  assert.match(el('confirmMessage').textContent, new RegExp(yesterday));
  const openedToastStart = toastHistory.length;
  el('confirmOkBtn').click();
  assert.equal(confirmOpenItem.isOpened, true);
  assert.equal(confirmOpenItem.openedDate, yesterday);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const openedMenu = card(confirmOpenItem.id).querySelector('.card-overflow-menu');
  assert.equal(openedMenu.querySelector('[data-action="toggle-open"]'), null, 'nothing unopened: no 记开封 row');
  assert.deepEqual(Array.from(openedMenu.children, node => node.tagName === 'HR' ? 'hr' : node.dataset.action),
    ['change-left', 'edit', 'hr', 'delete'], 'no 记开封 row; 还剩多少 then 编辑, divider kept');
  assert.equal(w.document.body.textContent.includes('没有未开封的了'), false);
  assert.match(await waitForToast(openedToastStart, new RegExp(yesterday)),
    new RegExp(yesterday));

  const menuFlavorItem = mixed();
  reset(menuFlavorItem);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const multiCard = card(menuFlavorItem.id);
  multiCard.querySelector('[data-action="card-menu"]').click();
  const multiOpen = multiCard.querySelector('[data-action="toggle-open"]');
  assert.ok(multiOpen);
  multiOpen.click();
  assert.ok(!el('flavorOpenModalBackdrop').classList.contains('hidden-view'));
  const pullDown = zone => [['touchstart', 'touches', 10], ['touchend', 'changedTouches', 160]].forEach(([type, key, y]) => {
    const event = new w.Event(type, { bubbles: true });
    event[key] = [{ clientX: 50, clientY: y }];
    zone.dispatchEvent(event);
  });
  pullDown(el('flavorOpenModalTitle'));
  assert.ok(el('flavorOpenModalBackdrop').classList.contains('hidden-view'), 'Pulling the header down closes the sheet');
  ui.openConfirm('确认操作', '说明', '确定', () => {});
  pullDown(el('confirmTitle'));
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'), 'A plain confirmation can be pulled down too');
  ui.openConfirm('说明类', '说明', '确定', () => {}, { confirmTone: 'accent' });
  assert.ok(el('confirmCard').classList.contains('hidden-view'), 'a text-only confirmation has no empty card');
  assert.ok(el('confirmFacts').classList.contains('hidden-view'));
  ui.closeConfirm();
  ui.openConfirm('对比', '说明', '确定', () => {}, { confirmTone: 'accent', facts: [{ label: '你填的', value: '<i>柜</i>', note: '新' }] });
  assert.ok(!el('confirmFacts').classList.contains('hidden-view'));
  assert.equal(el('confirmFacts').textContent, '你填的<i>柜</i>新', 'facts are escaped');
  ui.closeConfirm();
  ui.openConfirm('核销', '说明', '确定', () => {}, { label: '记入每日记录', redemption: { quantity: 3, unit: '罐' } });
  assert.equal(el('confirmStockQuantityWrap').parentElement, el('confirmExtraOptionWrap').parentElement, 'quantity and checkbox share one row');
  assert.ok(!el('confirmOptionRow').classList.contains('hidden-view'));
  assert.ok(el('confirmMealQuantityWrap').classList.contains('hidden-view'));
  el('confirmStockQuantity').value = '3';
  el('confirmExtraCheckbox').checked = true;
  el('confirmExtraCheckbox').dispatchEvent(new w.Event('change', { bubbles: true }));
  assert.ok(!el('confirmMealQuantityWrap').classList.contains('hidden-view'));
  assert.equal(el('confirmMealQuantityLabel').textContent, '实际吃了几罐');
  ui.closeConfirm();
  ui.openConfirm('删除', '', '删除', () => {}, { label: '同时退回库存', deleteLog: { category: 'can', item: { category: 'can' }, cover: w.MeowPantry.getItemCoverSrc({ category: 'can' }), name: '<b>罐</b>', meta: '今天', amount: '1 罐', restore: '' } });
  assert.ok(el('deleteLogCategoryIcon').querySelector('img'), 'the record shows the product picture');
  assert.equal(el('deleteLogName').textContent, '<b>罐</b>');
  ui.closeConfirm();
  let pulledCancel = 0;
  let pulledConfirm = 0;
  ui.openConfirm('备份', '说明', '确定', () => { pulledConfirm++; }, { backupConfirm: true, onCancel: () => { pulledCancel++; } });
  pullDown(el('confirmTitle'));
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'), 'A confirmation with a grip can be pulled down');
  assert.deepEqual([pulledCancel, pulledConfirm], [1, 0], 'Pulling down cancels');
  ui.openFlavorOpenModal(menuFlavorItem);
  assert.deepEqual(Array.from(el('flavorOpenOptions').querySelectorAll('strong'), node => node.textContent), ['鸡', '鱼']);
  assert.equal(el('confirmFlavorOpenBtn').disabled, true);
  el('flavorOpenOptions').querySelector('input[value="chicken"]').click();
  assert.equal(el('confirmFlavorOpenBtn').disabled, false);
  el('flavorOpenDatePicker').querySelector('[data-open-date-offset="-3"]').click();
  el('confirmFlavorOpenBtn').click();
  assert.equal(menuFlavorItem.flavors[0].openedDate, utils.shiftDaysFromToday(-3));
  assert.equal(menuFlavorItem.flavors[1].openedDate, '');
  assert.ok(el('flavorOpenModalBackdrop').classList.contains('hidden-view'));
  await settle();
  console.log('Single and multi-flavor menu opening confirmation pass');
  reset(openedCardItem, unopenedCardItem, defaultLimitItem, longLimitItem, twoDayItem, missingLimitItem, multiCardItem, sharedDetail, sharedMixed, salmonFins, partlyUsedCan);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const progress = id => card(id).querySelector('.detail-card-open-progress');
  const checkProgress = (id, label, tone, width, limit = 4) => {
    const bar = progress(id);
    assert.equal(bar.querySelector('strong').textContent, label);
    assert.equal(bar.querySelector('.detail-card-open-progress-label > span').textContent, '共 ' + limit + '天');
    assert.ok(bar.classList.contains('detail-card-open-progress--' + tone));
    assert.equal(bar.querySelector('.progress-bar').style.width, width);
  };
  checkProgress(openedCardItem.id, '开封保鲜期剩 1 天', 'urgent', '25%');
  const flavorGroups = card(multiCardItem.id).querySelectorAll('.detail-card-open-flavor');
  assert.equal(flavorGroups.length, 2);
  assert.equal(card(multiCardItem.id).querySelectorAll('.detail-card-open-paw').length, 0,
    'the paw is drawn by the shared CSS ::after, not an extra SVG');
  const pantryCss = require('fs').readFileSync(require('path').join(__dirname, '../..', 'css', 'pantry.css'), 'utf8');
  assert.match(pantryCss, /:is\(\.detail-card-shelf, \.detail-card-open-stock\)\.is-primary \.progress-bar::after \{[^}]*-webkit-mask-image: var\(--paw-mask\)[^}]*[^-]mask-image: var\(--paw-mask\)/,
    'shelf and opened primary bars share one paw');
  assert.deepEqual(Array.from(flavorGroups, group => group.querySelector('.detail-card-open-summary').textContent),
    ['鸡 开封余 1/2杯开封日期 ' + multiCardItem.flavors[0].openedDate,
      '鱼 开封余 1/4杯开封日期 ' + multiCardItem.flavors[1].openedDate]);
  assert.deepEqual(Array.from(flavorGroups, group => group.querySelector('.detail-card-open-progress strong').textContent),
    ['开封保鲜期剩 2 天', '开封保鲜期剩 1 天']);
  assert.deepEqual(Array.from(flavorGroups, group => group.querySelector('.progress-bar').style.width), ['50%', '25%']);
  flavorGroups[1].querySelector('[data-open-progress]').click();
  assert.equal(flavorGroups[1].querySelector('.detail-card-shelf-tip').textContent, '开封保鲜期剩余 25.0%');
  assert.equal(card(multiCardItem.id).querySelector('.flavor-stock'), null);
  assert.equal(card(sharedMixed.id).querySelectorAll('.detail-card-open-progress').length, 1);
  assert.equal(card(sharedMixed.id).querySelector('.detail-card-open-flavor'), null);
  assert.equal(card(sharedMixed.id).querySelector('.detail-card-open-date').textContent, '开封日期 ' + today);
  assert.equal(card(sharedMixed.id).querySelector('.detail-card-open-progress strong').textContent, '开封保鲜期剩 4 天');
  assert.equal(card(sharedMixed.id).querySelector('.flavor-stock'), null);
  multiCardItem.flavors[0].name = '<鸡>';
  multiCardItem.flavors[0].openedDate = utils.shiftDaysFromToday(-5);
  ui.renderPantry();
  const expiredGroup = card(multiCardItem.id).querySelector('.detail-card-open-flavor');
  assert.equal(expiredGroup.querySelector('.detail-card-open-flavor-stock strong').textContent, '<鸡>');
  assert.equal(expiredGroup.querySelector('.detail-card-open-progress strong').textContent, '开封保鲜期已过 1 天');
  assert.equal(expiredGroup.querySelector('.progress-bar').style.width, '0%');
  multiCardItem.flavors[0].name = '鸡';
  multiCardItem.flavors[0].openedDate = utils.shiftDaysFromToday(-2);
  multiCardItem.flavors[0].openRemainFraction = 0;
  multiCardItem.flavors[1].quantity = 0;
  multiCardItem.openDaysLimit = null;
  ui.renderPantry();
  const unknownGroup = card(multiCardItem.id).querySelectorAll('.detail-card-open-flavor');
  assert.equal(unknownGroup.length, 1);
  assert.match(unknownGroup[0].textContent, /鸡 开封余 未记录/);
  assert.equal(unknownGroup[0].querySelector('.detail-card-open-progress'), null);
  multiCardItem.flavors[0].openRemainFraction = 0.5;
  multiCardItem.flavors[1].quantity = 1;
  multiCardItem.openDaysLimit = 4;
  ui.renderPantry();
  checkProgress(twoDayItem.id, '开封保鲜期剩 2 天', 'urgent', '100%', 2);
  assert.equal(card(twoDayItem.id).querySelector('.detail-card-open-badge'), null);
  assert.ok(card(twoDayItem.id).querySelector('.detail-card-open-stock--urgent'));
  assert.ok(progress(defaultLimitItem.id));
  checkProgress(longLimitItem.id, '开封保鲜期剩 45 天', 'fresh', '100%', 45);
  for (const entry of [unopenedCardItem, missingLimitItem]) assert.equal(progress(entry.id), null);
  assert.ok(card(missingLimitItem.id).querySelector('.detail-card-expiry-days'));
  twoDayItem.openedDate = utils.shiftDaysFromToday(-1);
  ui.renderPantry();
  checkProgress(twoDayItem.id, '开封保鲜期剩 1 天', 'urgent', '50%', 2);
  const activeCard = card(openedCardItem.id);
  const banner = activeCard.querySelector('.detail-card-open-stock');
  const summary = banner.firstElementChild;
  assert.ok(summary.matches('.detail-card-open-summary'));
  assert.equal(summary.querySelector('.detail-card-stock-text').textContent, '余 1/4罐');
  assert.doesNotMatch(summary.textContent, /已用/);
  assert.equal(activeCard.querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封 1罐');
  assert.equal(activeCard.querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 1罐');
  const detailedPalatability = activeCard.querySelector('.detail-card-tags .detail-card-palatability');
  assert.equal(detailedPalatability.getAttribute('aria-label'), '正常吃');
  assert.equal(detailedPalatability.textContent, '😋');
  const detailedTip = detailedPalatability.nextElementSibling;
  assert.equal(detailedTip.textContent, '😋 正常吃');
  assert.equal(detailedTip.hidden, true);
  detailedPalatability.click();
  assert.equal(detailedPalatability.getAttribute('aria-expanded'), 'true');
  assert.equal(detailedTip.hidden, false);
  detailedPalatability.click();
  assert.equal(detailedPalatability.getAttribute('aria-expanded'), 'false');
  assert.equal(detailedTip.hidden, true);
  detailedPalatability.click();
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(detailedTip.hidden, true);
  assert.equal(activeCard.querySelector('.detail-card-stock-tags .detail-card-palatability'), null);
  assert.deepEqual(Array.from(activeCard.querySelector('.detail-card-identity').children, node => node.className),
    ['detail-card-category', 'detail-card-brand']);
  assert.equal(summary.lastElementChild.textContent, '开封日期 ' + openedCardItem.openedDate);
  assert.equal(summary.nextElementSibling, progress(openedCardItem.id));
  assert.deepEqual(Array.from(progress(openedCardItem.id).children, child => child.className),
    ['detail-card-open-progress-label', 'progress-track', 'detail-card-shelf-tip hidden-view']);
  for (const opened of [openedCardItem, multiCardItem, sharedDetail]) {
    const actions = card(opened.id).querySelector('.detail-card-actions');
    assert.equal(actions.querySelector('.cat-stock-column--stock').getAttribute('aria-label'),
      '在库 ' + opened.quantity + opened.unit);
    assert.deepEqual(Array.from(actions.querySelectorAll('button'), button => button.dataset.action), ['item-history', 'log-feed']);
  }
  assert.equal(card(multiCardItem.id).querySelector('.detail-card-open-flavor-stock strong').textContent, '鸡');
  assert.equal(card(sharedDetail.id).querySelector('.detail-card-open-summary .detail-card-stock-text').textContent, '共用包装已开封');
  const unopenedCard = card(unopenedCardItem.id);
  assert.equal(unopenedCard.querySelector('.detail-card-open-stock'), null);
  assert.equal(unopenedCard.querySelector('.cat-stock-column--stock').getAttribute('aria-label'), '在库 2杯');
  assert.equal(unopenedCard.querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 2杯');
  assert.deepEqual(Array.from(unopenedCard.querySelectorAll('.cat-stock-label'), label => label.textContent),
    ['在库 2', '开封 0', '已用 2']);
  assert.equal(unopenedCard.querySelector('.cat-stock-label small'), null);
  assert.equal(card(multiCardItem.id).querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封 2杯');
  assert.equal(card(sharedMixed.id).querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封 1盒');
  assert.deepEqual(Array.from(card(sharedMixed.id).querySelectorAll('.cat-stock-label small'), unit => unit.textContent),
    [sharedMixed.unit, '盒', sharedMixed.unit]);
  assert.ok(unopenedCard.querySelector('.cat-stock-column--opened').classList.contains('is-zero'));
  assert.ok(Array.from(activeCard.querySelectorAll('.cat-stock-icon')).every(svg => svg.getAttribute('aria-hidden') === 'true'));
  const checkOpenedStock = (item, expected) => {
    const row = card(item.id).querySelector('.detail-card-open-summary');
    assert.equal(row.querySelector('.detail-card-stock-text').textContent, expected);
    assert.equal(row.querySelector('.detail-card-open-date').textContent, '开封日期 ' + item.openedDate);
  };
  checkOpenedStock(salmonFins, '已开封 1袋');
  checkOpenedStock(partlyUsedCan, '余 1/4罐');
  checkOpenedStock(twoDayItem, '余 3/4罐');
  salmonFins.quantity = 3;
  ui.renderPantry();
  checkOpenedStock(salmonFins, '已开封 1袋');
  assert.equal(activeCard.querySelector('[data-shelf-progress]').getAttribute('aria-label'), '保质期剩余 50.0%');
  assert.equal(unopenedCard.querySelector('[data-shelf-progress]').getAttribute('aria-label'), '保质期剩余 100.0%');
  assert.ok(card(openedCardItem.id).querySelector('.detail-card-shelf-tip').classList.contains('hidden-view'));
  card(openedCardItem.id).querySelector('[data-shelf-progress]').click();
  assert.equal(card(openedCardItem.id).querySelector('.detail-card-shelf-tip').textContent, '保质期剩余 50.0%');
  const openTrack = progress(openedCardItem.id).querySelector('[data-open-progress]');
  openTrack.click();
  const openTip = progress(openedCardItem.id).querySelector('.detail-card-shelf-tip');
  assert.equal(openTip.textContent, '开封保鲜期剩余 25.0%');
  assert.ok(!openTip.classList.contains('hidden-view'));
  assert.ok(card(openedCardItem.id).querySelector('.detail-card-shelf .detail-card-shelf-tip').classList.contains('hidden-view'));
  ui.renderPantry();
  const shelfBefore = card(openedCardItem.id).querySelector('.detail-card-shelf').outerHTML;
  for (const [elapsed, label, tone, width] of [
    [0, '开封保鲜期剩 4 天', 'warning', '100%'],
    [1, '开封保鲜期剩 3 天', 'urgent', '75%'],
    [2, '开封保鲜期剩 2 天', 'urgent', '50%'],
    [4, '开封保鲜期今天到期', 'urgent', '0%'],
    [5, '开封保鲜期已过 1 天', 'expired', '0%']
  ]) {
    openedCardItem.openedDate = utils.shiftDaysFromToday(-elapsed);
    ui.renderPantry();
    checkProgress(openedCardItem.id, label, tone, width);
    assert.equal(card(openedCardItem.id).querySelector('.detail-card-shelf').outerHTML, shelfBefore);
  }
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactOpened = w.document.querySelector('.compact-stock-card[data-id="' + openedCardItem.id + '"]');
  const compactUnopened = w.document.querySelector('.compact-stock-card[data-id="' + unopenedCardItem.id + '"]');
  assert.equal(compactOpened.querySelector('[data-action="card-menu"]'), null);
  assert.match(compactOpened.querySelector('.compact-summary-stock').textContent, /在库 3罐 · 开封 1 · 已用 1/);
  assert.equal(compactOpened.querySelector('.compact-swipe-action').textContent, '记喂食');
  assert.equal(compactOpened.querySelector('.compact-swipe-action use').getAttribute('href'), '#feed-paw');
  assert.doesNotMatch(compactOpened.textContent, /😋/);
  assert.equal(compactOpened.querySelector('.compact-summary-status').textContent, '开封过期 1 天');
  assert.equal(compactOpened.querySelector('.compact-summary-progress span').style.width, '0%', '已过期，剩余是 0');
  assert.ok(compactOpened.querySelector('.compact-summary-progress').classList.contains('is-over'));
  assert.equal(compactUnopened.querySelector('.compact-summary-progress span').style.width, '100%');
  assert.equal(w.document.querySelector('.compact-stock-card[data-id="' + multiCardItem.id + '"] .compact-summary-status').textContent, '开封剩 1 天');
  compactOpened.querySelector('.compact-row-main').click();
  assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
  assert.equal(el('pantryDetailBody').querySelector('.detail-card-palatability').getAttribute('aria-label'), '正常吃');
  assert.ok(el('pantryDetailBody').querySelector('[data-action="card-menu"]'));
  el('pantryDetailBody').querySelector('[data-action="log-feed"]').click();
  assert.ok(!el('feedModalBackdrop').classList.contains('hidden-view'));
  el('feedModalBackdrop').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
  ui.closePantryDetail();
  state.pantryDisplayMode = 'card';
  openedCardItem.openedDate = '';
  ui.renderPantry();
  assert.ok(card(openedCardItem.id).querySelector('.btn-feed').classList.contains('inventory-primary-action'));
  assert.equal(card(openedCardItem.id).querySelector('.btn-feed use').getAttribute('href'), '#feed-paw');
  assert.equal(progress(openedCardItem.id), null);
  assert.ok(card(openedCardItem.id).querySelector('.detail-card-open-summary .detail-card-stock-text'));
  assert.equal(card(openedCardItem.id).querySelector('.detail-card-open-date'), null);
  console.log('Opened card layout and progress pass');

  state.pantryDisplayMode = 'compact';
  for (const [expiry, opening, expected, tone] of [
    [-3, 1, '过期 3 天', 'danger'],
    [5, -2, '开封过期 2 天', 'danger'],
    [20, 0, '开封今天到期', 'danger'],
    [20, 7, '开封剩 7 天', 'warning'],
    [20, 8, '开封剩 8 天', 'warning'],
    [0, null, '剩 0 天', 'danger'],
    [null, 4, '开封剩 4 天', 'warning'],
    [null, null, '未填写到期日期', 'unknown']
  ]) {
    const entry = make('compact-case', 1, '罐', {
      expDate: expiry === null ? '' : utils.shiftDaysFromToday(expiry),
      isOpened: opening !== null,
      openedDate: opening === null ? '' : utils.shiftDaysFromToday(opening - 20),
      openDaysLimit: 20
    });
    reset(entry);
    const row = w.document.querySelector('.compact-stock-card');
    assert.equal(row.querySelector('.compact-summary-status').textContent, expected);
    assert.ok(row.classList.contains('compact-tone--' + tone));
  }
  for (const [id, extra, expected] of [
    ['supply-no-date', { expDate: '' }, null],
    ['supply-opening', { expDate: '', isOpened: true, openedDate: today, openDaysLimit: 20 }, '开封剩 20 天'],
    ['supply-expiry', { expDate: utils.shiftDaysFromToday(30) }, '剩 30 天']
  ]) {
    reset(make(id, 1, '瓶', { category: 'supplies', ...extra }));
    const status = el('pantryList').querySelector('.compact-summary-status');
    assert.equal(status ? status.textContent : null, expected);
  }
  for (const item of [
    make('spec-food', 1, '支', { category: 'treat', unit_net_weight_g: 14, spec: '113克' }),
    make('spec-supply', 1, '包', { category: 'supplies', unit_spec_value: 150, unit_spec_unit: '克', spec: '150g' }),
    make('spec-supplement', 1, '瓶', { category: 'supp', unit_spec_value: 100, unit_spec_unit: '毫升', spec: '100ml' })
  ]) {
    reset(item);
    const expected = utils.formatInventoryItemSpec(item);
    assert.equal(el('pantryList').querySelector('.compact-summary-spec').textContent, expected);
    const detail = batchDetail(item.id);
    assert.ok(detail.textContent.includes(expected));
    state.pantryDisplayMode = 'card';
    ui.renderPantry();
    assert.ok(el('pantryList').textContent.includes(expected));
    state.pantryDisplayMode = 'compact';
  }
  const missingDates = make('missing-dates', 1, '罐', { expDate: '', isOpened: true, openedDate: today, openDaysLimit: null });
  reset(missingDates);
  assert.ok(w.document.querySelector('.compact-summary-progress').classList.contains('is-empty'));
  missingDates.expDate = yesterday;
  ui.renderPantry();
  assert.ok(w.document.querySelector('.compact-summary-progress').classList.contains('is-empty'));
  for (const [remaining, tone] of [[15, 'fresh'], [4, 'warning'], [2, 'urgent']]) {
    const item = make('progress-comparison', 2, '罐', {
      expDate: utils.shiftDaysFromToday(200), isOpened: true,
      openedDate: utils.shiftDaysFromToday(remaining - 20), openDaysLimit: 20
    });
    reset(item);
    const row = el('pantryList').querySelector('.compact-stock-card');
    const holder = batchDetail(item.id);
    const detailed = holder.querySelector('.detail-card-open-progress');
    const compactPercent = Number.parseFloat(row.querySelector('.compact-summary-progress span').style.width);
    const detailedPercent = Number.parseFloat(detailed.querySelector('.progress-bar').style.width);
    assert.equal(compactPercent, detailedPercent, '极简和详细的进度条一样长');
    assert.ok(detailed.classList.contains('detail-card-open-progress--' + tone));
    assert.ok(row.classList.contains('compact-tone--' + (tone === 'fresh' ? 'ok' : tone === 'urgent' ? 'danger' : tone)));
  }
  for (const remaining of [-1, 0, 1, 20]) {
    const item = make('paw-boundary', 1, '罐', {
      isOpened: true, openedDate: utils.shiftDaysFromToday(remaining - 20), openDaysLimit: 20
    });
    reset(item);
    const holder = batchDetail(item.id);
    assert.equal(Number.parseFloat(holder.querySelector('[data-open-progress] .progress-bar').style.width),
      Math.max(0, remaining) / 20 * 100);
  }
  for (const [remaining, tone, expectedWidth] of [[-2, 'expired', 0], [0, 'urgent', 0], [3, 'urgent', 3], [4, 'warning', 4], [12, 'warning', 12], [14, 'warning', 14], [15, 'fresh', 15]]) {
    const item = make('packaging-progress', 1, '罐', {
      prodDate: utils.shiftDaysFromToday(remaining - 100), expDate: utils.shiftDaysFromToday(remaining),
      isOpened: true, openedDate: today, openDaysLimit: 20
    });
    reset(item);
    const row = el('pantryList').querySelector('.compact-stock-card');
    const holder = batchDetail(item.id);
    assert.equal(row.querySelector('.compact-summary-status').textContent, utils.formatExpiryShort(remaining, false));
    assert.equal(Math.round(Number.parseFloat(row.querySelector('.compact-summary-progress span').style.width)), expectedWidth);
    assert.equal(Math.round(Number.parseFloat(holder.querySelector('[data-shelf-progress] .progress-bar').style.width)), expectedWidth);
    const expiryBadge = holder.querySelector('.detail-card-expiry-days');
    assert.equal(expiryBadge.textContent, utils.formatExpiryShort(remaining, false).replace(/ /g, ''));
    assert.equal(expiryBadge.getAttribute('aria-label'), utils.formatExpiryShort(remaining, false));
    assert.ok(expiryBadge.classList.contains('detail-card-status--' + tone));
    assert.ok(row.classList.contains('compact-tone--' + (tone === 'fresh' ? 'ok' : ['urgent', 'expired'].includes(tone) ? 'danger' : tone)));
  }
  reset(make('unknown-package-duration', 1, '罐', {
    prodDate: '', expDate: utils.shiftDaysFromToday(3), isOpened: true, openedDate: today, openDaysLimit: 20
  }));
  assert.equal(el('pantryList').querySelector('.compact-summary-status').textContent, '剩 3 天');
  assert.ok(el('pantryList').querySelector('.compact-summary-progress').classList.contains('is-empty'));
  for (const category of ['dry', 'can', 'freeze', 'treat']) {
    const item = make('cover-' + category, 1, '包', { category });
    reset(item);
    const compactImg = el('pantryList').querySelector('.compact-thumb img');
    const detail = batchDetail(item.id);
    assert.equal(compactImg.getAttribute('src'), w.MeowPantry.getItemCoverSrc(item));
    assert.equal(compactImg.getAttribute('src'), detail.querySelector('.detail-card-photo img').getAttribute('src'));
  }
  const uploaded = make('cover-uploaded', 1, '包', { images: ['data:image/jpeg;base64,' + 'A'.repeat(40)] });
  reset(uploaded);
  assert.equal(el('pantryList').querySelector('.compact-thumb img').getAttribute('src'), uploaded.images[0]);
  const legacySettings = { settings: domain.createDefaultSettings() };
  storage.applyLoadedSettings({ pantryDisplayMode: 'compact', pantryPageSize: 10 }, legacySettings);
  assert.equal(legacySettings.pantryPageSize, 20);
  assert.equal(legacySettings.settings.pantryPageSize, 10);
  storage.applyLoadedSettings({ pantryDisplayMode: 'card', pantryPageSize: 50, compactPantryPageSize: 10 }, legacySettings);
  assert.equal(legacySettings.pantryPageSize, 50);
  assert.equal(legacySettings.settings.compactPantryPageSize, 10);
  const feedOutcomes = [];
  for (const entryPoint of ['swipe', 'panel']) {
    const item = make('feed-' + entryPoint, 3, '罐', { unit_net_weight_g: 100 });
    reset(item);
    const row = el('pantryList').querySelector('.compact-stock-card');
    if (entryPoint === 'swipe') {
      row.querySelector('.compact-row-main').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      row.querySelector('.compact-swipe-action').click();
    } else {
      row.querySelector('.compact-row-main').click();
      el('pantryDetailBody').querySelector('[data-action="log-feed"]').click();
      assert.ok(!el('pantryDetailBackdrop').classList.contains('hidden-view'));
    }
    set('feedAmountInput', '1罐');
    if (!el('feedDeductStock').checked) el('feedDeductStock').click();
    el('feedForm').requestSubmit();
    assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
    el('confirmOkBtn').click();
    if (!el('confirmModalBackdrop').classList.contains('hidden-view')) el('confirmOkBtn').click();
    assert.ok(el('pantryDetailBackdrop').classList.contains('hidden-view'));
    const updatedRow = el('pantryList').querySelector('.compact-stock-card');
    feedOutcomes.push({ quantity: item.quantity, used: item.eatenCount, amount: state.logs[0].amount,
      summary: updatedRow.querySelector('.compact-summary-stock').textContent });
    assert.ok(!updatedRow.classList.contains('is-open'));
  }
  assert.deepEqual(feedOutcomes[0], feedOutcomes[1]);
  assert.deepEqual(feedOutcomes[0], { quantity: 2, used: 1, amount: '1罐', summary: '在库 2罐 · 开封 0 · 已用 1' });
  const mixedRating = mixed();
  mixedRating.flavors[0].palatability = 'love';
  mixedRating.flavors[1].palatability = 'meh';
  const medicationRating = make('medication-rating', 1, '粒', { category: 'med', palatability: 'ok' });
  reset(mixedRating, medicationRating);
  for (const [id, emoji, label] of [['mix', '😍😣', '鸡：超爱吃；鱼：不爱吃'], ['medication-rating', '🥺', '需哄喂']]) {
    const row = w.document.querySelector('.compact-stock-card[data-id="' + id + '"]');
    assert.ok(!row.textContent.includes(emoji));
    const detail = batchDetail(id);
    assert.equal(detail.querySelector('.detail-card-palatability').getAttribute('aria-label'), label);
  }
  const savedSort = state.sortBy;
  const savedSize = state.pantryPageSize;
  state.sortBy = 'exp_asc';
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.pantryPageSize = 5;
  reset(
    make('group-expired', 1, '罐', { expDate: utils.shiftDaysFromToday(-1), location: '测试柜' }),
    make('group-expiring', 1, '罐', { expDate: utils.shiftDaysFromToday(2) }),
    ...Array.from({ length: 5 }, (_, i) => make('group-fresh-' + i, 1, '罐', {
      expDate: utils.shiftDaysFromToday(200 + i), ...(i === 0 ? { category: 'dry', brand: '另一品牌' } : {})
    }))
  );
  assert.equal(el('pantryList').querySelectorAll('.compact-list > :not(.compact-stock-card)').length, 0);
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.compact-stock-card'), row => row.dataset.id),
    ['group-expired', 'group-expiring', 'group-fresh-0', 'group-fresh-1', 'group-fresh-2']);
  const keyboardRow = el('pantryList').querySelector('.compact-stock-card');
  keyboardRow.querySelector('.compact-row-main').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.ok(keyboardRow.classList.contains('is-open'));
  assert.equal(keyboardRow.querySelector('.compact-swipe-action').hasAttribute('inert'), false);
  keyboardRow.querySelector('.compact-row-main').click();
  assert.ok(!keyboardRow.classList.contains('is-open'));
  assert.equal(keyboardRow.querySelector('.compact-swipe-action').hasAttribute('inert'), true);
  assert.ok(el('pantryDetailBackdrop').classList.contains('hidden-view'));
  state.pantryPage = 2;
  ui.renderPantry();
  assert.equal(el('pantryList').querySelectorAll('.compact-list > :not(.compact-stock-card)').length, 0);
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.compact-stock-card'), row => row.dataset.id),
    ['group-fresh-3', 'group-fresh-4']);
  state.pantryPage = 1;
  state.searchQuery = '测试柜';
  ui.renderPantry();
  assert.equal(el('pantryList').querySelectorAll('.compact-stock-card').length, 1);
  assert.equal(el('pantryList').querySelector('.compact-stock-card').dataset.id, 'group-expired');
  state.searchQuery = '';
  state.catFilter = 'dry';
  state.brandFilter = '另一品牌';
  ui.renderPantry();
  assert.deepEqual(Array.from(el('pantryList').querySelectorAll('.compact-stock-card'), row => row.dataset.id), ['group-fresh-0']);
  state.catFilter = 'all';
  state.brandFilter = 'all';
  state.sortBy = 'brand_asc';
  ui.renderPantry();
  assert.equal(el('pantryList').querySelectorAll('.compact-group-heading').length, 0);
  state.sortBy = savedSort;
  state.pantryPageSize = savedSize;
  console.log('Compact expiry selection and summary ratings pass');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
