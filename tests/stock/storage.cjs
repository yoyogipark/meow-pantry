// 库存测试：保存失败、照片放不下和恢复。单独跑：node tests/stock/storage.cjs
const assert = require('node:assert/strict');
const { setup, json, itemPhotos, boot } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, today, yesterday, el, takeSheet, make, reset, save, waitForWritable, backup, restore, byId, persisted
  } = await setup();
  const originalOpen = storage.openIDB;
  const card = id => w.document.querySelector('[data-action="item-history"][data-id="' + id + '"]').closest('article');

  const packagedCardItem = make('packaged-card', 1, '杯', {
    price: 3.5,
    batchCode: '拼多多',
    purchasePackaging: { count: 1, outerUnit: '盒', size: 4 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 2, quantity: 1 },
      { id: 'rabbit', name: '蓝莓兔', perPack: 2, quantity: 0 }
    ]
  });
  reset(packagedCardItem);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const packagedCard = card(packagedCardItem.id);
  assert.match(packagedCard.textContent, /3\.50元\/杯 · 14\.00元\/盒（4杯）/);
  assert.ok(Array.from(packagedCard.querySelectorAll('.detail-card-line')).some(
    line => line.textContent === '购入渠道 拼多多'), 'The card leaves out purchase packaging');
  assert.equal(packagedCard.querySelector('.flavor-stock'), null);
  assert.equal(packagedCard.querySelector('.detail-card-open-stock'), null);
  packagedCardItem.category = 'treat';
  ui.renderPantry();
  const treatPackagedCard = card(packagedCardItem.id);
  assert.equal(treatPackagedCard.querySelector('.flavor-stock'), null);
  assert.equal(treatPackagedCard.querySelector('.detail-card-palatability'), null);

  packagedCardItem.flavors[0].palatability = 'love';
  ui.renderPantry();
  let ratingCard = card(packagedCardItem.id);
  assert.equal(ratingCard.querySelector('.detail-card-palatability').textContent, '😍');
  assert.equal(ratingCard.querySelector('.flavor-stock'), null);
  packagedCardItem.flavors[1].palatability = 'love';
  ui.renderPantry();
  ratingCard = card(packagedCardItem.id);
  assert.equal(ratingCard.querySelector('.detail-card-palatability').textContent, '😍😍');
  assert.equal(ratingCard.querySelector('.detail-card-palatability').getAttribute('aria-label'), '草莓鸡：超爱吃；蓝莓兔：超爱吃');
  packagedCardItem.flavors[1].palatability = 'meh';
  packagedCardItem.flavors.push(
    { id: 'fish', name: '鱼肉', perPack: 1, quantity: 0, palatability: 'ok' },
    { id: 'beef', name: '牛肉', perPack: 1, quantity: 0, palatability: '' }
  );
  ui.renderPantry();
  ratingCard = card(packagedCardItem.id);
  const flavorStack = ratingCard.querySelector('.detail-card-palatability');
  assert.equal(flavorStack.textContent, '😍😣+1');
  assert.equal(flavorStack.getAttribute('aria-label'), '草莓鸡：超爱吃；蓝莓兔：不爱吃；鱼肉：正常吃；牛肉：未测');
  const flavorTip = flavorStack.nextElementSibling;
  assert.deepEqual(Array.from(flavorTip.children, node => node.textContent),
    ['草莓鸡 😍 超爱吃', '蓝莓兔 😣 不爱吃', '鱼肉 😋 正常吃', '牛肉 未测']);
  ratingCard.querySelector('[data-action="card-menu"]').click();
  assert.equal(ratingCard.querySelector('[data-action="card-menu"]').getAttribute('aria-expanded'), 'true');
  flavorStack.click();
  assert.equal(flavorTip.hidden, false);
  assert.equal(ratingCard.querySelector('[data-action="card-menu"]').getAttribute('aria-expanded'), 'false');
  ratingCard.querySelector('[data-action="card-menu"]').click();
  assert.equal(flavorTip.hidden, true);
  assert.equal(ratingCard.querySelector('[data-action="card-menu"]').getAttribute('aria-expanded'), 'true');
  w.document.body.click();
  assert.equal(ratingCard.querySelector('.flavor-stock'), null);

  const treatOpened = make('treat-flavors-open', 3, '支', {
    category: 'treat', openDaysLimit: 4, purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'a', name: '鸡', perPack: 2, quantity: 2, openedDate: utils.shiftDaysFromToday(-2), openRemainFraction: 0.5 },
      { id: 'b', name: '鱼', perPack: 1, quantity: 1, openedDate: utils.shiftDaysFromToday(-3), openRemainFraction: 0.25 }
    ]
  });
  reset(treatOpened);
  const treatGroups = card(treatOpened.id).querySelectorAll('.detail-card-open-flavor');
  assert.deepEqual(Array.from(treatGroups, group => group.querySelector('.detail-card-open-flavor-stock').textContent.trim()),
    ['鸡 开封余 1/2支', '鱼 开封余 1/4支']);
  assert.deepEqual(Array.from(treatGroups, group => group.querySelector('.detail-card-open-date').textContent),
    ['开封日期 ' + utils.shiftDaysFromToday(-2), '开封日期 ' + utils.shiftDaysFromToday(-3)]);
  assert.deepEqual(Array.from(treatGroups, group => group.querySelector('.progress-bar').style.width), ['50%', '25%']);
  treatGroups[0].querySelector('[data-open-progress]').click();
  assert.equal(treatGroups[0].querySelector('.detail-card-shelf-tip').textContent, '开封保鲜期剩余 50.0%');
  assert.equal(card(treatOpened.id).querySelector('.flavor-stock'), null);
  const sharedTreat = make('treat-shared-open', 2, '支', {
    category: 'treat', isOpened: true, openedDate: yesterday, openDaysLimit: 4,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 2, seal: 'shared' },
    flavors: [
      { id: 'a', name: '鸡', perPack: 1, quantity: 1 },
      { id: 'b', name: '鱼', perPack: 1, quantity: 1 }
    ]
  });
  reset(sharedTreat);
  assert.equal(card(sharedTreat.id).querySelectorAll('.detail-card-open-progress').length, 1);
  assert.equal(card(sharedTreat.id).querySelector('.detail-card-open-flavor'), null);
  assert.match(card(sharedTreat.id).querySelector('.detail-card-open-summary').textContent, /共用包装已开封/);
  assert.equal(card(sharedTreat.id).querySelector('.flavor-stock'), null);

  const catBatchA = make('cat-a', 1, '罐', { name: '猫脸同款', eatenCount: 3, discardedCount: 1 });
  const catBatchB = make('cat-b', 1, '罐', { name: '猫脸同款' });
  const catUnknown = make('cat-unknown', 500, '克', { isOpened: true, openedDate: today });
  reset(catBatchA, catBatchB, catUnknown);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const stockFace = id => card(id).querySelector('.cat-stock-column--stock');
  assert.equal(stockFace(catBatchA.id).querySelectorAll('circle').length, 0);
  // one cat component + one in-stock mood rule: 0 sad, 1 normal, 2+ happy (weight units: happy above 0)
  const moodOf = icon => /cat-face--stock cat-face--(\w+)/.exec(icon.getAttribute('class'))[1];
  const moodFor = (quantity, unit) => {
    state.items = [make('mood', quantity, unit)];
    ui.renderPantry();
    return moodOf(stockFace('mood').querySelector('.cat-stock-icon'));
  };
  assert.deepEqual([1, 2, 12].map(count => moodFor(count, '罐')), ['normal', 'happy', 'happy']);
  assert.equal(moodFor(1, '克'), 'happy');
  state.items = [catBatchA, catBatchB, catUnknown];
  ui.renderPantry();
  assert.equal(moodOf(stockFace(catBatchA.id).querySelector('.cat-stock-icon')), 'happy');
  assert.equal(card(catBatchA.id).querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 2罐');
  assert.equal(card(catBatchB.id).querySelector('.cat-stock-column--used').getAttribute('aria-label'), '已用 0罐');
  assert.ok(card(catBatchB.id).querySelector('.cat-stock-column--used').classList.contains('is-zero'));
  assert.equal(card(catUnknown.id).querySelector('.cat-stock-column--opened').getAttribute('aria-label'), '开封数量未确认');
  assert.match(card(catUnknown.id).querySelector('.cat-stock-column--opened').textContent, /—/);
  state.items = [catBatchA, catUnknown];
  ui.renderPantry();
  assert.equal(stockFace(catBatchA.id).querySelectorAll('circle').length, 2);
  const lowMouth = stockFace(catBatchA.id).querySelector('.cat-stock-expression ellipse');
  assert.deepEqual(['cx', 'cy', 'rx', 'ry', 'stroke'].map(attribute => lowMouth.getAttribute(attribute)),
    ['16', '17.5', '1.2', '1.7', 'none']);
  assert.equal(moodOf(stockFace(catBatchA.id).querySelector('.cat-stock-icon')), 'normal');
  // the sad face: worried brows, dot eyes, a downturned mouth and one tear
  state.items = [make('sold-out', 0, '罐', { consumedCount: 1 })];
  state.statusFilter = 'empty';
  ui.renderPantry();
  const sadFace = el('pantryList').querySelector('.redeemed-stock .cat-stock-icon');
  state.statusFilter = 'in_stock';
  assert.ok(sadFace.classList.contains('cat-face--sad'));
  assert.equal(sadFace.querySelectorAll('.cat-stock-expression circle').length, 2);
  assert.ok(sadFace.querySelector('.cat-face-tear'));

  const archived = make('archive-balance', 0, '杯', { name: '同款测试', consumedCount: 2 });
  reset(archived,
    make('live-balance-a', 1, '杯', { name: archived.name, eatenCount: 2 }),
    make('live-balance-b', 1, '杯', { name: archived.name }),
    make('other-unit', 8, '罐', { name: archived.name }));
  state.statusFilter = 'empty';
  // 已核销 · 极简: each row opens the 核销记录 sheet, whose card is the detailed redeemed card
  const detailOf = row => {
    row.click();
    return takeSheet().firstElementChild;
  };
  for (const mode of ['compact', 'card']) {
    state.pantryDisplayMode = mode;
    ui.renderPantry();
    if (mode === 'compact') {
      const row = w.document.querySelector('.redeemed-row');
      assert.equal(row.tagName, 'BUTTON');
      assert.equal(row.querySelectorAll('button').length, 0);
      assert.match(row.textContent, /核销 2杯/);
      assert.equal(row.querySelector('.redeemed-row-stock').textContent, '在库 2杯');
      assert.equal(row.querySelectorAll('.cat-stock-icon').length, 1);
      assert.equal(moodOf(row.querySelector('.cat-stock-icon')), 'happy');
      const sheetCard = detailOf(row);
      assert.ok(sheetCard.classList.contains('redeemed-card') && sheetCard.classList.contains('is-sheet'));
      assert.equal(sheetCard.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 2杯');
      assert.deepEqual(Array.from(sheetCard.querySelectorAll('.redeemed-stock-footer button:not(.redeemed-stock-link)'), button => button.getAttribute('aria-label') || button.textContent), ['流水', '复购入库']);
    } else {
      const archive = w.document.querySelector('.archive-card');
      assert.equal(archive.querySelectorAll('.cat-stock-column').length, 0);
      // 汇总 C: three small figures; the first is the redeemed count
      assert.equal(archive.querySelector('.redeemed-stat').textContent, '2杯已核销');
      // footer: one happy cat + unopened same-product stock, secondary restock button
      const footer = archive.querySelector('.redeemed-stock-footer');
      assert.ok(footer.classList.contains('has-stock'));
      assert.equal(footer.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 2杯');
      assert.equal(footer.querySelector('.redeemed-stock-copy small'), null);
      assert.equal(footer.querySelectorAll('.cat-stock-icon').length, 1);
      assert.equal(moodOf(footer.querySelector('.cat-stock-icon')), 'happy');
      assert.equal(footer.querySelector('.cat-stock-icon').getAttribute('aria-hidden'), 'true');
      assert.deepEqual(Array.from(footer.querySelectorAll('button:not(.redeemed-stock-link)'), button => button.getAttribute('aria-label') || button.textContent), ['流水', '复购入库']);
      assert.ok(!footer.querySelector('.redeemed-restock-btn').classList.contains('is-primary'));
    }
  }
  state.items = [archived];
  for (const mode of ['compact', 'card']) {
    state.pantryDisplayMode = mode;
    ui.renderPantry();
    if (mode === 'compact') {
      const stock = w.document.querySelector('.redeemed-row-stock');
      assert.equal(stock.textContent, '暂无在库');
      assert.ok(stock.classList.contains('is-empty'));
      assert.equal(moodOf(stock.querySelector('.cat-stock-icon')), 'sad');
    } else {
      // no stock: grey sad cat (with a tear), no note line, restock becomes the primary button
      const footer = w.document.querySelector('.redeemed-stock-footer');
      assert.ok(footer.classList.contains('is-empty'));
      assert.equal(footer.querySelector('.redeemed-stock-copy').textContent, '同款暂无在库');
      assert.equal(moodOf(footer.querySelector('.cat-stock-icon')), 'sad');
      assert.ok(footer.querySelector('.redeemed-restock-btn').classList.contains('is-primary'));
    }
  }

  const catArchive = make('cat-archive', 0, '支', { name: '混合开封单位', consumedCount: 4, discardedCount: 2 });
  const catShared = make('cat-shared', 2, '支', { name: catArchive.name, isOpened: true, openedDate: today,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 2, seal: 'shared' } });
  const catIndependent = make('cat-independent', 1, '支', { name: catArchive.name, isOpened: true, openedDate: today });
  reset(catArchive, catShared, catIndependent);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  // card footer counts only unopened stock; opened pieces (a shared-seal box counts all of its pieces) go in the note
  const stockCopy = () => w.document.querySelector('.archive-card .redeemed-stock-copy');
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 3 支开封中');
  assert.ok(w.document.querySelector('.archive-card .redeemed-restock-btn').classList.contains('is-primary'));
  assert.equal(moodOf(w.document.querySelector('.archive-card .redeemed-stock .cat-stock-icon')), 'sad');
  state.items = [catArchive, catShared];
  ui.renderPantry();
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 2 支开封中');
  state.items = [catArchive, catIndependent];
  ui.renderPantry();
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 1 支开封中');
  state.items = [catArchive, catShared];
  state.statusFilter = 'all';
  ui.renderPantry();
  // the unfiltered list renders archives with the same card as 已核销
  assert.equal(stockCopy().querySelector('strong').textContent, '同款暂无在库');
  assert.equal(stockCopy().querySelector('small').textContent, '另有 2 支开封中');
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  let archivedRow = w.document.querySelector('.compact-stock-card.is-archived');
  assert.match(archivedRow.querySelector('.compact-summary-stock').textContent, /同款在库 2支$/);
  assert.equal(w.document.querySelector('#pantryList .archive-card'), null, 'Archived products are rows, not cards, in the compact list');
  assert.equal(archivedRow.classList.contains('is-sold-out'), false, 'The photo keeps its colour while the same product is in stock');
  state.items = [catArchive];
  ui.renderPantry();
  const archivedSwipe = () => w.document.querySelector('.compact-stock-card.is-archived .compact-swipe-action');
  assert.ok(w.document.querySelector('.compact-stock-card.is-archived').classList.contains('is-sold-out'));
  assert.equal(archivedSwipe().textContent, '复购');
  assert.deepEqual([archivedSwipe().dataset.action, archivedSwipe().dataset.id], ['restock-new', catArchive.id]);
  // several batches of the same product: not expired, then opened, then earliest expiry
  const swipeBatch = (id, extra) => Object.assign({}, catShared, { id, isOpened: false, openedDate: '', openDaysLimit: 0 }, extra);
  const inDays = days => utils.shiftDaysFromToday(days);
  const lateBatch = swipeBatch('swipe-late', { expDate: inDays(200) });
  const soonBatch = swipeBatch('swipe-soon', { expDate: inDays(100) });
  const openBatch = swipeBatch('swipe-open', { expDate: inDays(300), isOpened: true, openedDate: today });
  const expiredBatch = swipeBatch('swipe-expired', { expDate: inDays(-5), isOpened: true, openedDate: today });
  for (const [live, expected] of [[[lateBatch, soonBatch], 'swipe-soon'], [[lateBatch, soonBatch, openBatch], 'swipe-open'], [[expiredBatch, lateBatch], 'swipe-late']]) {
    state.items = [catArchive, ...live];
    ui.renderPantry();
    assert.equal(archivedSwipe().dataset.id, expected);
  }
  state.items = [catArchive, catShared];
  ui.renderPantry();
  archivedRow = w.document.querySelector('.compact-stock-card.is-archived');
  const restock = archivedRow.querySelector('.compact-swipe-action');
  assert.equal(restock.dataset.action, 'log-feed', 'With the same product in stock the swipe logs a feeding');
  assert.equal(restock.dataset.id, catShared.id);
  assert.equal(restock.hasAttribute('inert'), true);
  const archivedMain = archivedRow.querySelector('.compact-row-main');
  archivedMain.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  assert.equal(restock.hasAttribute('inert'), false);
  archivedMain.click();
  assert.equal(archivedRow.classList.contains('is-open'), false, 'Tapping an open row only closes it');
  assert.ok(w.document.getElementById('pantryDetailBackdrop').classList.contains('hidden-view'));
  archivedMain.click();
  assert.equal(w.document.getElementById('pantryDetailTitle').textContent, '核销记录');
  assert.ok(w.document.querySelector('#pantryDetailBody .redeemed-card'));
  // 同款在库 › switches the open sheet to the live batch, also from the 已核销 list
  const stockLink = () => w.document.querySelector('#pantryDetailBody .redeemed-stock-link');
  assert.equal(stockLink().dataset.stockDetail, catShared.id);
  stockLink().click();
  assert.equal(w.document.getElementById('pantryDetailTitle').textContent, '批次详情');
  assert.ok(w.document.getElementById('pantryDetailTag').classList.contains('hidden-view'));
  assert.ok(w.document.querySelector('#pantryDetailBody .detail-card [data-id="' + catShared.id + '"]'));
  w.document.getElementById('closePantryDetailBtn').click();
  assert.ok(w.document.getElementById('pantryDetailBackdrop').classList.contains('hidden-view'));
  assert.equal(w.document.body.classList.contains('pantry-detail-open'), false);
  state.statusFilter = 'empty';
  ui.renderPantry();
  w.document.querySelector('.redeemed-row').click();
  stockLink().click();
  assert.equal(w.document.getElementById('pantryDetailTitle').textContent, '批次详情');
  w.document.getElementById('closePantryDetailBtn').click();
  state.items = [catArchive];
  ui.renderPantry();
  w.document.querySelector('.redeemed-row').click();
  assert.equal(stockLink(), null, 'Sold out: plain text, nothing to open');
  w.document.getElementById('closePantryDetailBtn').click();
  state.items = [catArchive, catShared];
  state.statusFilter = 'all';
  ui.renderPantry();

  // unfiltered list: stock first, then archives still in stock, then sold out, each by latest redemption, whatever the expiry of the used-up batch
  state.items = [['old', -40, 5], ['new', -2, 300], ['mid', -10, 100]].map(([id, finished, exp]) => Object.assign({}, catArchive,
    { id: 'order-' + id, name: '归档' + id, finishedDate: inDays(finished), expDate: inDays(exp) })).concat(Object.assign({}, lateBatch, { name: '在库最后' }), Object.assign({}, lateBatch, { id: 'order-old-live', name: '归档old', expDate: inDays(400) }));
  for (const mode of ['compact', 'card']) {
    for (const sortBy of ['exp_asc', 'exp_desc', 'qty_desc']) {
      state.pantryDisplayMode = mode;
      state.sortBy = sortBy;
      ui.renderPantry();
      // old was redeemed first but still has live stock, so it comes before the sold-out ones
      const names = Array.from(w.document.querySelectorAll(mode === 'compact' ? '.compact-summary-name' : '#pantryList > article'),
        node => (node.textContent.match(/在库最后|归档(?:new|mid|old)/) || [''])[0]);
      assert.deepEqual(names.slice(0, 2).sort(), ['在库最后', '归档old'].sort(), mode + ' ' + sortBy);
      assert.deepEqual(names.slice(2), ['归档old', '归档new', '归档mid'], mode + ' ' + sortBy);
      assert.equal(w.document.querySelectorAll('#pantryList .is-sold-out').length, 2, mode + ': only products without live stock are faded');
    }
  }
  state.statusFilter = 'empty';
  ui.renderPantry();
  assert.equal(w.document.querySelectorAll('#pantryList .is-sold-out').length, 0, '已核销 keeps its photos in colour');
  state.statusFilter = 'all';
  state.sortBy = 'exp_asc';
  state.pantryDisplayMode = 'compact';

  const weightArchive = make('weight-archive', 0, '克', { name: '重量库存', consumedCount: 1 });
  const weightLive = make('weight-live', 1, '克', { name: weightArchive.name });
  const lowArchive = make('low-archive', 0, '杯', { name: '低库存', consumedCount: 1 });
  const lowLive = make('low-live', 1, '杯', { name: lowArchive.name });
  reset(weightArchive, weightLive, lowArchive, lowLive);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const lowStock = Array.from(w.document.querySelectorAll('.archive-card')).find(node => node.textContent.includes('低库存'));
  const weightStock = Array.from(w.document.querySelectorAll('.archive-card')).find(node => node.textContent.includes('重量库存'));
  assert.equal(lowStock.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 1杯');
  assert.equal(weightStock.querySelector('.redeemed-stock-copy strong').textContent, '同款在库 1g');
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const compactRow = name => Array.from(w.document.querySelectorAll('.redeemed-row')).find(node => node.textContent.includes(name));
  assert.equal(compactRow('低库存').querySelector('.redeemed-row-stock').textContent, '在库 1杯');
  assert.equal(compactRow('重量库存').querySelector('.redeemed-row-stock').textContent, '在库 1g');
  state.pantryDisplayMode = 'card';

  const archivePhotos = ['data:image/jpeg;base64,' + 'A'.repeat(40), 'data:image/jpeg;base64,' + 'B'.repeat(40)];
  const archivePriceA = make('archive-price-a', 0, '杯', {
    name: '价格归档', price: 12, consumedCount: 1, finishedDate: '2025-03-10',
    prodDate: '2024-01-01', expDate: '2027-01-01', images: archivePhotos
  });
  const archivePriceB = make('archive-price-b', 0, '杯', {
    name: '价格归档', price: 12, consumedCount: 1, finishedDate: '2025-03-11', images: archivePhotos
  });
  const laterArchive = make('archive-later', 0, '杯', {
    name: '次年归档', consumedCount: 1, finishedDate: '2026-03-10'
  });
  reset(archivePriceA, archivePriceB, laterArchive);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  let priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.ok(priceCard.querySelector('.redeemed-photo .item-photo-count'));
  // 汇总 C: the average price is the third figure, rounded, in the batch currency
  assert.deepEqual(Array.from(priceCard.querySelectorAll('.redeemed-stat'), node => node.textContent), ['2杯已核销', '12元平均每杯']);
  assert.doesNotMatch(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.deepEqual(Array.from(priceCard.querySelectorAll('.redeemed-shelf'), node => node.textContent),
    ['到期日期 2099-01-01', '生产日期 2024-01-01 · 到期日期 2027-01-01']);
  assert.ok(el('pantryPaginationBar').classList.contains('hidden-view'));
  archivePriceB.price = 15;
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /15\.00元\/杯/);
  archivePriceB.price = 12;
  archivePriceB.currency = 'JPY';
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12円\/杯/);
  archivePriceB.currency = 'CNY';
  archivePriceB.price = null;
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  archivePriceB.price = 12;
  archivePriceB.purchasePackaging = { count: 1, outerUnit: '盒', size: 3 };
  ui.renderPantry();
  priceCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('价格归档'));
  assert.match(priceCard.querySelector('.redeemed-batches').textContent, /36\.00元/);
  delete archivePriceB.purchasePackaging;
  archivePriceB.price = 15;
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  assert.equal(w.document.querySelector('.redeemed-row .item-photo-count'), null);
  assert.deepEqual(Array.from(w.document.querySelectorAll('.redeemed-month-head h3'), heading => heading.textContent),
    ['2026年3月', '2025年3月']);
  assert.deepEqual(Array.from(w.document.querySelectorAll('.redeemed-month-head > span'), node => node.textContent), ['1 款', '1 款']);
  assert.ok(Array.from(w.document.querySelectorAll('.redeemed-month')).every(month => month.querySelector('.redeemed-month-card .redeemed-row')));
  const compactPriceRow = compactRow('价格归档');
  assert.equal(compactPriceRow.querySelector('.redeemed-row-date').textContent, '2025-03-11');
  const compactPrice = detailOf(compactPriceRow);
  assert.ok(compactPrice.querySelector('.redeemed-photo .item-photo-count'));
  assert.match(compactPrice.querySelector('.redeemed-batches').textContent, /12\.00元\/杯/);
  assert.deepEqual(Array.from(compactPrice.querySelectorAll('.redeemed-shelf'), node => node.textContent),
    ['到期日期 2099-01-01', '生产日期 2024-01-01 · 到期日期 2027-01-01']);
  state.pantryPageSize = 20;
  state.items = Array.from({ length: 6 }, (_, index) =>
    make('archive-page-' + index, 0, '杯', { name: '分页商品' + index, consumedCount: 1, finishedDate: today }));
  ui.renderPantry();
  assert.ok(!el('pantryPaginationBar').classList.contains('hidden-view'));
  state.items.pop();
  ui.renderPantry();
  assert.ok(el('pantryPaginationBar').classList.contains('hidden-view'));
  state.items = [make('active-page', 1, '杯')];
  state.statusFilter = 'in_stock';
  ui.renderPantry();
  assert.ok(!el('pantryPaginationBar').classList.contains('hidden-view'));

  const medicationArchive = make('recorded-medication', 2, '片', { category: 'med', name: '记录用药' });
  reset(medicationArchive);
  domain.recordConsumedUnits(medicationArchive, 1, '2025-11-10', '', null, 'single');
  domain.recordConsumedUnits(medicationArchive, 1, '2025-12-10', '', null, 'single');
  assert.deepEqual(json(medicationArchive.medicationUsageEvents).map(event => [event.mode, event.date, event.quantity]),
    [['single', '2025-11-10', 1], ['single', '2025-12-10', 1]]);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  let redeemedMedRow = w.document.querySelector('.redeemed-row');
  assert.equal(redeemedMedRow.querySelector('.redeemed-row-date').textContent, '2025-12-10');
  assert.equal(redeemedMedRow.querySelectorAll('.redeemed-row-meta')[1].textContent, '核销 2片');
  let compactMedication = detailOf(redeemedMedRow);
  assert.match(compactMedication.querySelector('.redeemed-batches').textContent, /2025-12-10使用 1片 · 2025-11-10使用 1片/);
  assert.doesNotMatch(compactMedication.querySelector('.redeemed-batches').textContent, /用完|用时/);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const medicationCard = w.document.querySelector('.redeemed-card');
  assert.doesNotMatch(medicationCard.querySelector('.redeemed-stats').textContent, /均每/);
  // record row 1 is the same for medicine: #n · M月D日 核销 · quantity (no 用时 when every unit was a single dose)
  // row 1: #n · 开始使用日 → 核销日 (short year when not this year), no 用时 for single doses; row 2 starts with the quantity
  assert.deepEqual(Array.from(medicationCard.querySelector('.redeemed-batch-main').children, node => node.textContent), ['#1', '2025-11-10开始使用→2025-12-10核销']);
  assert.match(medicationCard.querySelector('.redeemed-line').textContent, /^核销 2片 · /);
  assert.match(medicationCard.querySelector('.redeemed-batches').textContent, /2025-12-10使用 1片 · 2025-11-10使用 1片/);
  assert.doesNotMatch(medicationCard.querySelector('.redeemed-batches').textContent, /用完|用时/);
  const savedMed = storage.validateAndParseBackup(JSON.stringify((await backup())));
  assert.ok(savedMed.ok);
  assert.deepEqual(json(savedMed.items[0].medicationUsageEvents), json(medicationArchive.medicationUsageEvents));
  const invalidMed = (await backup());
  invalidMed.items[0].medicationUsageEvents[0].mode = 'invented';
  assert.match(storage.validateAndParseBackup(JSON.stringify(invalidMed)).error, /用药核销记录/);
  const lastEvent = medicationArchive.medicationUsageEvents[1];
  assert.ok(domain.revertConsumedFromLog({ itemId: medicationArchive.id, deductedUnit: 1, consumeHistoryId: lastEvent.id }));
  assert.equal(medicationArchive.medicationUsageEvents.length, 1);
  assert.equal(byId('empty_' + medicationArchive.id).medicationUsageEvents.length, 1);

  const splitMedicine = make('split-medication', 1, '片', { category: 'med', name: '分次用药' });
  reset(splitMedicine);
  const firstUse = domain.feedBatchPortion(splitMedicine, { used: 0.5, after: 0.5 }, '2025-11-09', '半片', 'single');
  assert.equal(splitMedicine.medicationUsageEvents[0].pending, true);
  const secondUse = domain.feedBatchPortion(splitMedicine, { used: 0.5, after: 0 }, '2025-11-10', '半片', 'single');
  assert.deepEqual(json(splitMedicine.medicationUsageEvents).map(event => [event.date, event.quantity, event.pending]),
    [['2025-11-09', 0.5, false], ['2025-11-10', 0.5, false]]);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  redeemedMedRow = w.document.querySelector('.redeemed-row');
  assert.equal(redeemedMedRow.querySelector('.redeemed-row-date').textContent, '2025-11-10');
  assert.equal(redeemedMedRow.querySelectorAll('.redeemed-row-meta')[1].textContent, '核销 1片');
  compactMedication = detailOf(redeemedMedRow);
  assert.match(compactMedication.querySelector('.redeemed-batches').textContent, /2025-11-10使用 0\.5片 · 2025-11-09使用 0\.5片/);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  assert.equal(await save(), true);
  const activeDb = await new Promise(resolve => storage.openIDB(resolve));
  await persisted(s => {
    const savedMedicine = s.items.find(item => item.id === splitMedicine.id);
    assert.ok(savedMedicine, JSON.stringify({
      expected: splitMedicine.id, ids: s.items.map(item => item.id),
      health: s.storageHealth, writable: storage.canMutate()
    }));
    assert.equal(savedMedicine.medicationUsageEvents.length, 2);
  });
  domain.updateMedicationUsageMode(splitMedicine.id, firstUse.revision, 'continuous');
  assert.ok(domain.revertConsumedFromLog({
    itemId: splitMedicine.id, deductedUnit: 1, deductedFrac: 0.5,
    consumeHistoryId: secondUse.revision, portionChange: secondUse, date: '2025-11-10'
  }));
  assert.equal(splitMedicine.medicationUsageEvents.length, 1);
  assert.equal(splitMedicine.medicationUsageEvents[0].mode, 'continuous');
  assert.equal(splitMedicine.medicationUsageEvents[0].pending, true);
  assert.ok(domain.revertConsumedFromLog({
    itemId: splitMedicine.id, deductedUnit: 0, deductedFrac: 0.5,
    portionChange: firstUse, date: '2025-11-09'
  }));
  assert.equal(splitMedicine.medicationUsageEvents.length, 0);

  const partialReversal = make('partial-med-reversal', 3, '片', { category: 'med' });
  reset(partialReversal);
  domain.recordConsumedUnits(partialReversal, 2, '2025-11-10', '', null, 'single');
  const partialReceipt = partialReversal.medicationUsageEvents[0].id;
  assert.ok(domain.revertConsumedFromLog({ itemId: partialReversal.id, deductedUnit: 1, consumeHistoryId: partialReceipt }));
  assert.equal(partialReversal.medicationUsageEvents[0].quantity, 1);
  assert.equal(byId('empty_' + partialReversal.id).medicationUsageEvents[0].quantity, 1);

  const longMedicine = make('cross-year-med', 0, '瓶', {
    category: 'med', name: '跨年药品', consumedCount: 1,
    archivedOpenedDate: '2024-12-30', finishedDate: '2025-01-03',
    medicationUsageEvents: [{ id: 'cross-year-event', mode: 'continuous', openedDate: '2024-12-30', date: '2025-01-03', quantity: 1 }]
  });
  const unknownMedicine = make('unknown-med', 0, '片', {
    category: 'med', name: '旧药品', consumedCount: 1, archivedOpenedDate: '2025-01-02', finishedDate: '2025-01-03'
  });
  reset(longMedicine, unknownMedicine);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'compact';
  ui.renderPantry();
  const crossYearRow = compactRow('跨年药品');
  assert.match(crossYearRow.textContent, /用了 4天 · 核销 1瓶/);
  const crossYear = detailOf(crossYearRow);
  assert.match(crossYear.querySelector('.redeemed-batches').textContent, /2024-12-30开始使用→2025-01-03核销用时 4天/);
  assert.match(crossYear.querySelector('.redeemed-batches').textContent, /用时/);
  const unknownRow = compactRow('旧药品');
  assert.match(unknownRow.textContent, /核销 1片/);
  const unknown = detailOf(unknownRow);
  assert.match(unknown.querySelector('.redeemed-batches').textContent, today.startsWith('2025-') ? /1月2日开始使用→1月3日核销/ : /2025-01-02开始使用→2025-01-03核销/);
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const oldCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('旧药品'));
  assert.match(oldCard.querySelector('.redeemed-batches').textContent, today.startsWith('2025-')
    ? /1月2日开始使用→1月3日核销/ : /2025-01-02开始使用→2025-01-03核销/);
  assert.match(oldCard.querySelector('.redeemed-stats').textContent, /均每/);
  const continuousCard = Array.from(w.document.querySelectorAll('.redeemed-card')).find(node => node.textContent.includes('跨年药品'));
  assert.match(continuousCard.querySelector('.redeemed-batches').textContent, /2024-12-30开始使用→2025-01-03核销用时/);
  assert.match(continuousCard.querySelector('.redeemed-stats').textContent, /均每/);
  const mixedMedicine = make('mixed-mode-med', 0, '瓶', {
    category: 'med', name: '混合用药', consumedCount: 2, archivedOpenedDate: '2025-01-01', finishedDate: '2025-01-03',
    medicationUsageEvents: [
      { id: 'single-mode', mode: 'single', date: '2025-01-02', quantity: 1 },
      { id: 'continuous-mode', mode: 'continuous', openedDate: '2025-01-01', date: '2025-01-03', quantity: 1 }
    ]
  });
  reset(mixedMedicine);
  state.statusFilter = 'empty';
  state.pantryDisplayMode = 'card';
  ui.renderPantry();
  const mixedCard = w.document.querySelector('.redeemed-card');
  assert.doesNotMatch(mixedCard.querySelector('.redeemed-stats').textContent, /均每/);
  assert.match(mixedCard.querySelector('.redeemed-batches').textContent, /2025-01-01开始使用→2025-01-03核销用时.*核销 2瓶（使用 1瓶 · 其他 1瓶） · 2025-01-02使用 1瓶/);

  const archivedFlavors = make('archive-flavor-ratings', 0, '杯', {
    name: '混合口味', consumedCount: 3, finishedDate: today,
    purchasePackaging: { count: 1, outerUnit: '盒', size: 3 },
    flavors: [
      { id: 'chicken', name: '草莓鸡', perPack: 1, quantity: 0, palatability: 'love' },
      { id: 'rabbit', name: '蓝莓兔', perPack: 1, quantity: 0, palatability: 'meh' },
      { id: 'fish', name: '鱼肉', perPack: 1, quantity: 0, palatability: '' }
    ]
  });
  reset(archivedFlavors);
  for (const status of ['empty', 'all']) {
    state.statusFilter = status;
    for (const mode of ['compact', 'card']) {
      state.pantryDisplayMode = mode;
      ui.renderPantry();
      const archive = w.document.querySelector(mode === 'card' ? '.archive-card' : status === 'empty' ? '.redeemed-row' : '.compact-stock-card.is-archived');
      const rating = archive.querySelector('[data-compact-tip="palatability"]');
      if (mode === 'compact') {
        assert.equal(rating, null);
        continue;
      }
      assert.ok(archive.classList.contains('redeemed-card'), 'The unfiltered list uses the same redeemed card as 已核销');
      assert.deepEqual(Array.from(archive.querySelectorAll('.redeemed-stock-footer button:not(.redeemed-stock-link)'), button => button.getAttribute('aria-label') || button.textContent), ['流水', '复购入库']);
      assert.equal(rating.textContent, '😍😣');
      assert.equal(rating.getAttribute('aria-label'), '草莓鸡：超爱吃；蓝莓兔：不爱吃；鱼肉：未测');
      rating.click();
      assert.equal(rating.nextElementSibling.hidden, false);
      assert.deepEqual(Array.from(rating.nextElementSibling.children, node => node.textContent),
        ['草莓鸡 😍 超爱吃', '蓝莓兔 😣 不爱吃', '鱼肉 未测']);
      rating.click();
      assert.equal(rating.nextElementSibling.hidden, true);
    }
  }
  archivedFlavors.flavors[2].palatability = 'ok';
  state.statusFilter = 'empty';
  ui.renderPantry();
  assert.equal(w.document.querySelector('.archive-card [data-compact-tip="palatability"]').textContent, '😍😣+1');
  archivedFlavors.flavors.forEach(flavor => { flavor.palatability = ''; });
  ui.renderPantry();
  assert.equal(w.document.querySelector('.archive-card [data-compact-tip="palatability"]'), null);

  const keys = w.MeowPantry.STORAGE_KEYS;
  const originalSetItem = w.Storage.prototype.setItem;
  const testPhoto = content => 'data:image/jpeg;base64,' + Buffer.from(content).toString('base64');
  const quotaPhotos = Array.from({ length: 6 }, (_, index) => testPhoto('quota-test-' + index));
  reset(make('quota-test', 2, '杯', { images: quotaPhotos }));
  let restoreDbTransaction = () => {};
  w.Storage.prototype.setItem = function (key, value) {
    if (key === keys.LOCAL_STATE && JSON.parse(value).items.some(row => row.images && row.images.length)) {
      throw new w.DOMException('Simulated quota', 'QuotaExceededError');
    }
    return originalSetItem.call(this, key, value);
  };
  try {
    assert.equal(await save(), true);
    const localState = JSON.parse(w.localStorage.getItem(keys.LOCAL_STATE));
    assert.equal(localState.settings.lsSlimMode, true);
    assert.equal(localState.items[0].images, undefined);
    await persisted(async (s, reopened) => assert.deepEqual(await itemPhotos(reopened, s.items.find(row => row.id === 'quota-test')), quotaPhotos));

    const originalTransaction = activeDb.transaction;
    activeDb.transaction = function () {
      if (arguments[1] === 'readwrite') throw new w.DOMException('Simulated unavailable database', 'InvalidStateError');
      return originalTransaction.apply(this, arguments);
    };
    restoreDbTransaction = () => { activeDb.transaction = originalTransaction; };
    assert.equal(await save(), false, 'Photo-stripped fallback is not a complete save');
    assert.match(el('storageWriteWarning').textContent, /这次没有存上，之前存好的数据没受影响/);

    w.Storage.prototype.setItem = originalSetItem;
    assert.equal(await save(), false, 'A full local copy cannot be written while IndexedDB is unavailable');
    assert.match(el('storageWriteWarning').textContent, /这次没有存上，之前存好的数据没受影响/);
    const savedSnapshot = w.localStorage.getItem(keys.LOCAL_STATE);
    assert.equal((await restore([{ id: 'failed-overwrite', quantity: 1 }], false)).ok, false);
    assert.ok(byId('quota-test'));
    assert.equal(byId('failed-overwrite'), undefined);

    w.Storage.prototype.setItem = function () {
      throw new w.DOMException('Simulated unavailable storage', 'QuotaExceededError');
    };
    assert.equal(await save(), false, 'Both storage engines failed');
    assert.equal(w.localStorage.getItem(keys.LOCAL_STATE), savedSnapshot);
    assert.match(el('storageWriteWarning').textContent, /这次没有存上，之前存好的数据没受影响/);

    restoreDbTransaction();
    const beforeStorageRecovery = Object.entries(w.localStorage);
    const recovered = await new Promise(resolve => storage.retryFullSave((...args) => resolve(args)));
    assert.equal(recovered[0], true, 'explicit full-save retry commits the protected draft');
    assert.equal(storage.isPhotoReadOnly(), false, 'restored readability is fully rechecked before editing');
    assert.deepEqual(Object.entries(w.localStorage), beforeStorageRecovery);
    state.items[0].quantity = 3;
    assert.equal(await save(), true, JSON.stringify({
      message: 'IndexedDB works without LocalStorage',
      saveState: storage.getSaveState(),
      health: state.storageHealth,
      writable: storage.canMutate(),
      warning: el('storageWriteWarning').textContent
    }));
    await persisted(s => assert.equal(s.items.find(row => row.id === 'quota-test').quantity, 3));
  } finally {
    restoreDbTransaction();
    w.Storage.prototype.setItem = originalSetItem;
    storage.openIDB = originalOpen;
  }
  console.log('Storage failure and photo fallback pass');

  const stale = boot(Object.entries(w.localStorage));
  try {
    await stale.__appReady;
    await waitForWritable(stale.MeowPantry.Storage);
    byId('quota-test').quantity = 4;
    assert.equal(await save(), true);
    const staleApp = stale.MeowPantry;
    staleApp.state.items.find(row => row.id === 'quota-test').quantity = 9;
    const saveStale = () => new Promise(resolve => staleApp.Storage.saveToStorage(false, resolve));
    assert.equal(await saveStale(), false);
    assert.equal(await saveStale(), false);
    assert.equal(staleApp.Storage.canMutate(), false, 'a page with a stale commit baseline stays protected');
    await persisted(s => assert.equal(s.items.find(row => row.id === 'quota-test').quantity, 4));
  } finally {
    stale.close();
  }

  const orphaned = storage.validateAndParseBackup(JSON.stringify({
    items: [], logs: [{ id: 'orphan', itemId: 'removed-batch', date: today, amount: '1杯', deductedUnit: 1 }]
  }));
  assert.equal(orphaned.ok, true);
  assert.equal(orphaned.missingDeductionTargets, 1);
  assert.equal(orphaned.logs.length, 1);
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
