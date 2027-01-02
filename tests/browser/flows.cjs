'use strict';
// 核心流程测试：在真实 Chrome 里像用户一样点击，只检查看得见的结果和重新打开后的数据。
// 用法：npm run test:flows [-- 名称的一部分]；失败时会存下当时的画面。
// 测其他目录里的构建结果：npm run test:flows -- --dir=dist；分组跑：-- --shard=1/3

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, root, runParallel } = require('./harness.cjs');
const { createApp } = require('./app.cjs');

const flows = {
  async '第一次用：录第一件时收走示例，填了每日喂食量马上看到能吃几天，和设置里是同一个数'(app) {
    const { page } = app;
    const goals = () => page.evaluate(() => MeowPantry.state.settings.dailyFeedGrams);
    const names = () => page.evaluate(() => MeowPantry.state.items.map(item => item.name));
    assert.deepEqual(await goals(), { dry: null, can: null, freeze: null }, '不替新用户假设每天喂多少');
    await app.openAddForm();
    await app.fillItem({ brand: '流程牌', name: '第一袋', grams: '1800', produced: '2026-09-01' });
    await app.submitItem();
    await page.waitFor('#firstItemTitle', '第一件录好了');
    assert.deepEqual(await names(), ['第一袋'], '示例自动收走');
    assert.equal(await page.evaluate(() => MeowPantry.state.logs.length), 0, '示例的喂食记录也收走');
    assert.match(await page.text('#firstItemBackdrop'), /示例已经收走[\s\S]*2028-02-29[\s\S]*还有 454 天/);
    assert.equal(await page.evaluate(() => document.querySelector('#saveFirstItemBtn').disabled), true);
    await page.type('#firstDaily', '0');
    assert.equal(await page.text('#firstDailyHint'), '请填大于 0 的整数');
    await page.tap('[data-first-daily="50"]');
    assert.match(await page.text('#firstLasts'), /36 天/);
    await page.tap('#saveFirstItemBtn', '就这样');
    await page.waitGone('#firstItemBackdrop');
    await app.reload();
    assert.deepEqual(await names(), ['第一袋'], '重新打开示例也不回来');
    await app.tab('settings');
    assert.equal(await page.evaluate(() => document.querySelector('[data-daily-feed=dry]').value), '50');
    await app.tab('stats');
    assert.match(await page.text('.forecast-tile--dry'), /36\s*天/);
    assert.match((await page.text('.forecast-tile--can')).replace(/\s+/g, ' '), /— ?无库存$/, '从没录过的不写 0 天');

    // 第二件不再问
    await app.tab('pantry');
    await app.openAddForm('can');
    await app.fillItem({ brand: '流程牌', name: '第二罐', subtype: '罐头', grams: '85', produced: '2026-10-01' });
    await app.submitItem();
    await app.toast('新批次已入库');
    assert.equal(await app.firstItemOpen(), false);
  },

  async '打开时备用副本没跟上：主数据是好的就不提示，下次保存自动补上'(app) {
    const { page } = app;
    const key = () => page.evaluate(() => MeowPantry.STORAGE_KEYS.LOCAL_STATE);
    // 提示只闪几秒，从页面一打开就把出现过的都记下来
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.shownWarnings = [];
      new MutationObserver(() => { const text = document.querySelector('#storageWriteWarning')?.textContent; if (text && !shownWarnings.includes(text)) shownWarnings.push(text); })
        .observe(document, { subtree: true, childList: true, characterData: true });` });
    const warnings = () => page.evaluate(() => window.shownWarnings);
    assert.equal(await page.evaluate(() => Boolean(navigator.locks)), true, '只有能写备用副本的环境才会出现这种情况');
    await page.evaluate(name => localStorage.removeItem(name), await key());
    await app.reload();
    assert.deepEqual(await warnings(), []);
    assert.equal(await app.statusCount('stock'), 4, '数据照常');
    await app.clearSamples();
    assert.equal(await page.evaluate(name => localStorage.getItem(name) !== null, await key()), true, '保存后备用副本补上了');
    assert.deepEqual(await warnings(), []);
  },

  async '备用副本放不下：顶部不提示，只在备份卡片里写一句；数据照常保存，放得下了就恢复'(app) {
    const { page } = app;
    const help = () => page.text('.settings-backup-help');
    await page.evaluate(() => {
      window.shownWarnings = [];
      new MutationObserver(() => { for (const id of ['storageWriteWarning', 'sessionSaveProtection']) { const el = document.getElementById(id); if (!el.classList.contains('hidden-view')) shownWarnings.push(el.innerText); } })
        .observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
      const write = window.realSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === MeowPantry.STORAGE_KEYS.LOCAL_STATE) throw new DOMException('full', window.failWith || 'QuotaExceededError');
        return write.call(this, key, value);
      };
    });
    const save = note => page.evaluate(text => new Promise(done => { MeowPantry.state.logs[0].note = text; MeowPantry.Storage.saveToStorage(true, done); }), note);
    await app.tab('settings');
    assert.equal(await help(), '数据仅保存在本机，请定期备份到电脑或云盘。');
    await save('放不下时记的');
    assert.equal(await page.evaluate(() => MeowPantry.Storage.readState().mirrorWrite.reason), 'quota-exceeded');
    await app.tab('daily');
    await app.tab('settings');
    assert.equal(await help(), '备用副本放不下了，请定期备份到电脑或云盘。');
    assert.deepEqual(await page.evaluate(() => window.shownWarnings), [], '顶部一直没有提示');
    // 别的原因写不进，照旧提示；藏起来的按钮不能露出来
    await page.evaluate(() => { window.failWith = 'SecurityError'; });
    await save('被浏览器拦下时记的');
    await page.waitFor('#sessionSaveProtection', '浏览器限制写入备用副本');
    assert.equal(await page.has('#retryFullSaveBtn'), false);
    assert.equal(await page.has('#inspectStorageSourcesBtn'), true);
    // 短提示还没消失时又遇到放不下：照样会自己消失
    await page.evaluate(() => { window.failWith = ''; });
    await save('又放不下时记的');
    await page.waitGone('#sessionSaveProtection');
    await page.waitGone('#storageWriteWarning');
    // 放得下了
    await page.evaluate(() => { Storage.prototype.setItem = window.realSetItem; });
    await save('又放得下了');
    await page.waitGone('#sessionSaveProtection');
    await app.tab('daily');
    await app.tab('settings');
    assert.equal(await help(), '数据仅保存在本机，请定期备份到电脑或云盘。');
    await app.reload();
    assert.equal(await page.evaluate(() => MeowPantry.state.logs[0].note), '又放得下了');
  },

  async '第一次用：以后再说也行；不算口粮的只写到期日期；什么都没有时说怎么开始'(app) {
    const { page } = app;
    await app.clearSamples();
    assert.equal(await page.text('#emptyStateDesc'), '录第一件，就能看到能吃几天、什么时候到期');
    assert.equal(await page.has('#resetFiltersBtn'), false);
    assert.equal(await page.has('.pantry-filters'), false);
    await page.tap('#emptyAddBtn', '录第一件');
    await page.waitFor('#itemForm');
    await app.fillItem({ brand: '流程牌', name: '第一袋', grams: '1800', produced: '2026-09-01' });
    await app.submitItem();
    await page.waitFor('#firstItemTitle');
    assert.doesNotMatch(await page.text('#firstItemBackdrop'), /示例/, '早就清掉示例的不提');
    await page.tap('#closeFirstItemBtn', '以后再说');
    await page.waitGone('#firstItemBackdrop');
    await app.tab('stats');
    assert.match(await page.text('.forecast-tile--dry'), /设置每日量，查看天数/);

    await app.tab('settings');
    await app.clearAll();
    await app.tab('pantry');
    await app.openAddForm('supp');
    await app.fillItem({ brand: '流程牌', name: '营养膏', grams: '100', produced: '2026-09-01' });
    await app.submitItem();
    await page.waitFor('#firstItemTitle');
    assert.equal(await page.has('#firstDaily'), false);
    assert.equal(await page.has('#firstLasts'), false);
    await page.tap('#saveFirstItemBtn', '知道了');
    await page.waitGone('#firstItemBackdrop');
  },

  async '只有示例时，分析页也显示能吃几天，能直接去录第一件；录完就按自己的算'(app) {
    const { page } = app;
    const tile = async category => (await page.text(`.forecast-tile--${category}`)).replace(/\s+/g, ' ');
    const daily = () => page.evaluate(() => MeowPantry.state.settings.dailyFeedGrams);
    await page.evaluate(() => { MeowPantry.state.settings.dailyFeedGrams = { dry: null, can: null, freeze: null }; MeowPantry.UI.renderAll(); });
    await app.tab('stats');
    assert.match(await tile('dry'), /77 ?天.*70g\/天/);
    assert.match(await tile('can'), /12 ?天.*1,020g.*85g\/天/);
    assert.match(await tile('freeze'), /43 ?天.*640g.*15g\/天/);
    assert.doesNotMatch(await page.text('#categoryStatsGrid'), /示例库存|设置每日量/);
    assert.equal(await page.text('.forecast-guess span'), '这是示例，录入后按你家的算');
    assert.deepEqual(await daily(), { dry: null, can: null, freeze: null }, '示例用的量不写进设置');
    // 自己设过的那一类用设的
    await page.evaluate(() => { MeowPantry.state.settings.dailyFeedGrams.can = 170; MeowPantry.UI.renderAll(); });
    assert.match(await tile('can'), /6 ?天.*170g\/天/);
    await page.tap('.forecast-guess button', '录第一件');
    await page.waitFor('#itemForm');
    await app.fillItem({ brand: '流程牌', name: '第一袋', grams: '1800', produced: '2026-09-01' });
    await app.submitItem();
    await page.waitFor('#firstItemTitle', '第一件录好了');
    await page.tap('[data-first-daily="50"]');
    await page.tap('#saveFirstItemBtn');
    await page.waitGone('#firstItemBackdrop');
    await app.tab('stats');
    assert.match(await tile('dry'), /36 ?天.*50g\/天/);
    assert.equal(await page.has('.forecast-guess'), false);
  },

  async '首次打开有示例，清空后重新打开不再出现'(app) {
    assert.equal(await app.statusCount('stock'), 4);
    await app.clearSamples();
    assert.equal(await app.statusCount('stock'), 0);
    await app.reload();
    assert.equal(await app.statusCount('stock'), 0);
    assert.equal(await app.page.has('#clearSamplesBtn'), false);
  },

  async '录入：必填检查、保存、编辑、删除'(app) {
    await app.clearSamples();
    await app.openAddForm();
    await app.submitItem();
    assert.equal(await app.itemFormOpen(), true, '必填没填完时不能保存');
    const missing = await app.missingFields();
    for (const field of ['品牌', '品名', '每袋净含量', '日期']) assert.ok(missing.includes(field), '应提示缺少' + field + '：' + missing);
    await app.closeItemForm();

    await app.addDry();
    const saved = ['流程牌', '1.5kg', '150.00元/袋', '生产日期 2026-11-01', '到期日期 2028-04-30', '在库 2'];
    await app.cardShows('鸡肉猫粮', ...saved);
    await app.reload();
    await app.cardShows('鸡肉猫粮', ...saved);

    await app.cardMenu('edit');
    await app.fillItem({ quantity: '5' });
    await app.saveItem();
    await app.cardShows('鸡肉猫粮', '在库 5');
    await app.reload();
    await app.cardShows('鸡肉猫粮', '在库 5');

    await app.cardMenu('delete');
    await app.cancelConfirm();
    await app.cardShows('鸡肉猫粮', '在库 5');
    await app.cardMenu('delete');
    await app.confirm();
    assert.equal(await app.statusCount('stock'), 0);
    await app.reload();
    assert.equal(await app.statusCount('stock'), 0);
  },

  async '没保存就关闭：可以继续编辑，也可以放弃'(app) {
    await app.clearSamples();
    await app.openAddForm();
    await app.fillItem({ brand: '写了一半' });
    await app.closeItemForm();
    assert.match(await app.confirmTitle(), /放弃这次修改/);
    await app.confirm(); // 继续编辑
    assert.equal(await app.itemFormOpen(), true);
    assert.equal(await app.page.evaluate(() => document.querySelector('#fieldBrand').value), '写了一半');
    await app.closeItemForm();
    await app.cancelConfirm(); // 放弃修改
    assert.equal(await app.itemFormOpen(), false);
    assert.equal(await app.statusCount('stock'), 0);
  },

  async '喂食：开封扣余量、撤销、改份量、删除退回'(app) {
    await app.clearSamples();
    await app.addCan();
    await app.openFeedFromCard();
    await app.feedPortion('半罐');
    await app.saveFeed();
    await app.cardShows('三文鱼罐', '余 1/2罐', '在库 3', '开封 1');
    await app.undoFromToast();
    await app.toast('已撤销');
    await app.cardShows('三文鱼罐', '在库 3', '开封 0');
    await app.reload();
    await app.cardShows('三文鱼罐', '在库 3', '开封 0');

    await app.openFeedFromCard();
    await app.feedUnit('g');
    await app.feedAmount('30');
    await app.palatability('love');
    await app.saveFeed();
    await app.cardShows('三文鱼罐', '余 64.7% · 55g', '开封 1');
    await app.tab('daily');
    assert.match(await app.dailyRow('三文鱼罐'), /30 ?g/);
    assert.match(await app.dailyTotal('湿粮'), /30 ?g/);

    // 改份量只改记录，不动已经扣过的库存。
    await app.dailyMenu('edit');
    await app.feedAmount('50'); // 只填数字，沿用原来的克
    await app.saveFeed();
    assert.match(await app.dailyRow('三文鱼罐'), /50 ?g/);
    await app.tab('pantry');
    await app.cardShows('三文鱼罐', '余 64.7% · 55g');

    await app.reload();
    await app.tab('daily');
    assert.match(await app.dailyRow('三文鱼罐'), /50 ?g/);
    await app.dailyMenu('delete');
    assert.match(await app.confirmTitle(), /删除这条记录/);
    await app.confirm();
    assert.equal(await app.dailyRowCount(), 0);
    await app.tab('pantry');
    await app.cardShows('三文鱼罐', '在库 3', '开封 0');
    await app.reload();
    await app.cardShows('三文鱼罐', '在库 3', '开封 0');
  },

  async '录入：组合包装、混合口味、照片，复购，系统返回先确认'(app) {
    await app.clearSamples();
    await app.openAddForm('can');
    await app.fillItem({ brand: '流程牌', name: '什锦罐', subtype: '罐头', grams: '85', price: '96', produced: '2026-11-01' });
    await app.packItems({ count: '2', size: '6' });
    await app.mixFlavors('鸡肉', '三文鱼');
    assert.match(await app.flavorSummary(), /已分配 0\/12 罐 · 还差 12 罐/);
    await app.submitItem();
    assert.equal(await app.itemFormOpen(), true, '口味没分完时不能保存');
    await app.shareFlavorsEvenly();
    assert.match(await app.flavorSummary(), /已分配 12\/12 罐/);
    await app.attachItemPhoto();
    await app.saveItem();
    await app.cardShows('什锦罐', '8.00元/罐', '在库 12');
    await app.reload();
    await app.cardShows('什锦罐', '8.00元/罐', '在库 12');

    // 保存过之后，什么都没改就能直接离开，也能用系统返回离开
    await app.cardMenu('edit');
    assert.equal(await app.itemField('fieldQty'), '12');
    await app.systemBack();
    assert.equal(await app.itemFormOpen(), false, '没有改动时系统返回直接关闭');

    // 有改动时先问
    await app.cardMenu('edit');
    await app.fillItem({ brand: '改到一半' });
    await app.systemBack();
    assert.match(await app.confirmTitle(), /放弃这次修改/);
    await app.confirm(); // 继续编辑
    assert.equal(await app.itemField('fieldBrand'), '改到一半', '继续编辑时内容还在');
    await app.systemBack();
    await app.leaveWithoutSaving();
    assert.equal(await app.itemFormOpen(), false);
    await app.cardShows('什锦罐', '流程牌');
  },

  async '看大图：品牌单独一行，商品名写全'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan();
    await page.evaluate(() => {
      const item = MeowPantry.state.items.find(entry => entry.name === '三文鱼罐');
      Object.assign(item, { brand: "Betty's Landhausküche", name: '袋鼠肉&土豆味(含牛磺酸)主食罐头成猫配方加量装', batchCode: '拼多多' });
      MeowPantry.UI.openLightbox(item);
    });
    assert.match(await page.text('#lightboxTitle'), /^Betty's Landhausküche 袋鼠肉&土豆味\(含牛磺酸\)主食罐头成猫配方加量装$/);
    assert.match(await page.text('#lightboxMeta'), /^生产日期：.* ｜ 到期日期：.* 购入渠道：拼多多$/);
    assert.equal(await page.evaluate(() => {
      const title = document.getElementById('lightboxTitle'), close = document.getElementById('closeLightboxBtn');
      return title.scrollWidth <= title.clientWidth && title.scrollHeight <= title.clientHeight + 1 && title.getBoundingClientRect().right < close.getBoundingClientRect().left;
    }), true, '名字没有被截断，也不碰到 ×');
    await page.tap('#closeLightboxBtn');
  },

  async '还剩多少：改余量、撤销、只核销开着的一袋、一次一罐可以补记'(app) {
    const { page } = app;
    const dry = () => page.evaluate(() => { const item = MeowPantry.state.items.find(entry => entry.name === '鸡肉猫粮'); return [item.quantity, item.isOpened, item.openRemainFraction]; });
    await app.clearSamples();
    await app.addItem({ category: 'dry', brand: '测试牌', name: '鸡肉猫粮', grams: '1500', quantity: '2', produced: '2026-11-01' });
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry;
      Object.assign(state.items.find(item => item.name === '鸡肉猫粮'), { isOpened: true, openedDate: '2026-11-20', openDaysLimit: 45, openRemainFraction: 0.55 });
      state.settings.dailyFeedGrams.dry = 50;
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    await app.cardShows('鸡肉猫粮', '余 55% · 825g');
    await app.openCardMenu();
    assert.match(await page.text('.card-overflow-menu:not(.hidden-view)'), /还剩多少 改余量、吃完了/);
    await page.tap('[data-action=change-left]');
    assert.match(await page.text('.left-sheet'), /在库 2 ?袋.*原来 55% · 825g · 约 16 天/);
    assert.equal(await page.evaluate(() => document.getElementById('saveLeftBtn').disabled), true, '没改不能保存');

    // 选袋子，或者自己填克数、百分比
    await page.tap('[data-left="50"]');
    assert.equal(await page.evaluate(() => document.getElementById('leftAmount').value), '750');
    assert.match(await page.text('#leftSummary'), /现在 50% · 750g · 约 15 天/);
    await page.type('#leftAmount', '1600');
    assert.match(await page.text('#leftAmountHint'), /太多了，一整袋是 1,?500g/);
    assert.equal(await page.evaluate(() => document.getElementById('saveLeftBtn').disabled), true);
    await page.type('#leftAmount', '600');
    await page.tap('[data-left-unit="%"]');
    assert.equal(await page.evaluate(() => document.getElementById('leftAmount').value), '40');
    await page.tap('#saveLeftBtn');
    await app.toast('余量已改为 40%');
    await app.cardShows('鸡肉猫粮', '余 40% · 600g', '在库 2');
    const history = await app.stockHistory();
    assert.ok(history.includes('余量校正 55% → 40%（825g → 600g）'), history);
    await app.closeHistory();
    await app.tab('daily');
    assert.equal(await app.dailyRowCount(), 0, '不算喂食');
    await app.tab('pantry');

    // 撤销
    await app.cardMenu('change-left');
    await page.tap('[data-left="10"]');
    await page.tap('#saveLeftBtn');
    await app.toast('余量已改为 10%');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.deepEqual(await dry(), [2, true, 0.4]);

    // 吃完了：默认只核销开着的一袋
    await app.cardMenu('change-left');
    await page.tap('[data-left="0"]');
    assert.match(await page.text('.left-sheet'), /只这 1 袋 全部 2 ?袋.*核销后在库还有 1 ?袋，没开封/);
    await page.tap('#saveLeftBtn');
    await app.toast('已核销 1袋');
    await app.reload();
    assert.deepEqual((await dry()).slice(0, 2), [1, false]);
    // 没开封的还是「标记已吃完」
    await app.openCardMenu();
    assert.match(await page.text('.card-overflow-menu:not(.hidden-view)'), /标记已吃完/);
    await page.tap('.card-overflow-trigger');

    // 全部核销；罐头可以补记到每日记录
    await app.addCan();
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry;
      Object.assign(state.items.find(item => item.name === '三文鱼罐'), { isOpened: true, openedDate: '2026-12-02', openRemainFraction: 0.5 });
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    await app.search('三文鱼罐');
    await app.cardMenu('change-left');
    assert.equal(await page.evaluate(() => document.getElementById('saveLeftBtn').disabled), true, '半罐显示成 43g，没动过就不算改');
    await page.tap('[data-left="0"]');
    await page.tap('[data-left-finish=all]');
    await page.tap('#leftLogMeal');
    assert.equal(await page.evaluate(() => document.getElementById('saveLeftBtn').disabled), true, '要填实际吃了几罐');
    await page.type('#leftPieces', '1');
    await page.tap('#saveLeftBtn');
    await app.toast('已核销库存并补记喂食');
    await app.tab('daily');
    assert.match(await app.dailyRow('三文鱼罐'), /1\/2罐|43 ?g/);
    assert.equal(await page.evaluate(() => MeowPantry.state.items.find(item => item.name === '三文鱼罐' && !item.sourceBatchId).quantity), 0);
  },

  async '喂整罐、全部核销、流水、复购入库'(app) {
    await app.clearSamples();
    await app.addCan();
    await app.openFeedFromCard();
    await app.feedPortion('1罐');
    await app.submitFeed();
    assert.match(await app.confirmTitle(), /会超过每日目标/); // 85 克 > 每日 80 克
    await app.confirm();
    await app.feedSaved();
    await app.waitConfirm('已用完，是否核销');
    await app.page.settle();
    assert.equal(await app.page.has('#toastEl'), false, '提示条不盖住核销的问题');
    await app.confirm();
    await app.toast('已记录 三文鱼罐');
    await app.cardShows('三文鱼罐', '在库 2', '已用 1');

    await app.cardMenu('mark-empty');
    assert.match(await app.confirmTitle(), /确认库存核销/);
    await app.confirm();
    await app.toast('已核销库存');
    assert.equal(await app.statusCount('stock'), 0);
    assert.equal(await app.statusCount('redeemed'), 1);

    const history = await app.stockHistory();
    for (const part of ['新增入库', '库存核销', '+3罐', '−2罐']) assert.ok(history.includes(part), '流水应有「' + part + '」：' + history);
    const incoming = await app.filterHistory('in');
    assert.ok(incoming.includes('新增入库') && !incoming.includes('库存核销'), '「入库」筛选只留入库：' + incoming);
    await app.closeHistory();

    await app.reload();
    await app.filterStatus('redeemed');
    await app.cardShows('三文鱼罐', '核销', '同款暂无在库');
    await app.restock();
    await app.fillItem({ quantity: '6', produced: '2026-11-15' });
    await app.saveItem();
    assert.equal(await app.statusCount('stock'), 1);
    assert.equal(await app.statusCount('redeemed'), 1);
    await app.reload();
    await app.cardShows('三文鱼罐', '在库 6', '生产日期 2026-11-15');
  },

  async '搜索、状态筛选、极简视图和左滑'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.addCan();
    await app.addCan({ name: '旧金枪鱼罐', produced: '2024-11-01' });
    assert.equal(await app.statusCount('expired'), 1);
    await app.search('三文鱼');
    await app.cardShows('三文鱼罐', '在库 3');
    assert.equal(await app.cardText('鸡肉猫粮'), '');
    await app.search('');
    await app.cardShows('鸡肉猫粮', '在库 2');
    await app.filterStatus('expired');
    await app.cardShows('旧金枪鱼罐');
    assert.equal(await app.cardText('三文鱼罐'), '');
    await app.filterStatus('expired');

    await app.display('compact');
    await app.compactRow('鸡肉猫粮');
    await app.swipeCompactRow('鸡肉猫粮');
    assert.equal(await app.swipeActionShown(), true, '左滑露出快捷操作');
    await new Promise(resolve => setTimeout(resolve, 1500)); // 视图偏好延迟保存
    await app.reload();
    assert.equal(await app.displayMode(), 'compact');
    await app.compactRow('鸡肉猫粮');
  },

  async '喂食弹窗：下滑关闭，换一天查看记录'(app) {
    await app.clearSamples();
    await app.addCan();
    await app.openFeedFromCard();
    await app.swipeFeedClosed();
    assert.equal(await app.feedFormOpen(), false, '下滑关闭');
    await app.cardShows('三文鱼罐', '开封 0');
    await app.openFeedFromCard();
    await app.saveFeed();
    await app.tab('daily');
    assert.equal(await app.dailyRowCount(), 1);
    await app.pickDay('2026-12-01');
    assert.equal(await app.dailyRowCount(), 0);
    await app.pickDay('2026-12-02');
    assert.equal(await app.dailyRowCount(), 1);
  },

  async '每日记录：提醒、翻周、历史筛选、回到那一天'(app) {
    const { page } = app;
    await app.tab('settings');
    await app.restoreZip(path.join(__dirname, 'fixtures/pantry-backup.zip'), 'replace');
    await app.tab('daily');
    assert.equal(await app.dailyRowCount(), 4);

    // 从提醒记一次用药，提醒随之消失。
    await page.tap('.daily-care-reminder-summary');
    await page.tap('[data-record-reminder]');
    await page.tap('#feedUsageModeChoices [data-usage-mode=single]');
    await app.saveFeed();
    await app.waitConfirm('是否核销');
    await app.confirm();
    await page.waitGone('.med-reminder-group');
    assert.match(await app.dailyRow('外用滴剂'), /用药/);

    await page.tap('#dailyPrevWeek');
    assert.match(await page.text('#dailyWeekTitleText'), /11\/19–11\/25|11月 · 19–25日/);
    await page.tap('#goTodayBtn');
    assert.match(await page.text('#dailyWeekTitleText'), /11\/26–12\/2/);

    await app.openHistory('nursing');
    assert.match(await page.text('#dailyHistoryCount'), /护理 · 共 1 天有记录/);
    // 护理是月历：点有图标的一天，下面换成那天的几项，再从那里去那一天
    const careFoot = () => page.text('.care-foot');
    assert.match(await careFoot(), /梳毛 ?1次/);
    await page.tap('[data-care-day]');
    assert.match(await careFoot(), /查看这一天 › ?梳毛/);
    await page.tap('[data-care-day]');
    assert.match(await careFoot(), /1次/, '再点一次回到次数');
    await page.tap('[data-care-day]');
    await page.tap('.care-foot [data-daily-history-date]');
    assert.match(await app.dailyRow('梳毛'), /护理/);
    await app.openHistory('nursing');
    await page.tap('[data-daily-history-filter=food]');
    await page.tap('#dailyHistoryMore');
    assert.match(await page.text('#dailyHistoryEnd'), /已显示全部/);
    await page.tap('[data-daily-history-date="2026-11-20"]');
    assert.match(await page.text('#dailyDateLabel'), /11月20日/);
    assert.equal(await app.dailyRowCount(), 2);

    // 选过日期后，新记录记到那一天。
    await page.tap('[data-quick-feed-item]', '鸡肉全期猫粮');
    await app.feedAmount('5g');
    await app.saveFeed();
    assert.equal(await app.dailyRowCount(), 3);
    await app.reload();
    await app.tab('daily');
    await app.openHistory('food');
    await page.tap('#dailyHistoryMore');
    await page.tap('[data-daily-history-date="2026-11-20"]');
    assert.equal(await app.dailyRowCount(), 3);
  },

  async '记录弹窗：换类型、自制食物、用药、护理，没保存先确认'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan();
    await app.openQuickFeed();
    assert.match(await app.feedDeductText(), /扣43g，余85g → 43g|扣43g/);
    // 手填的食物不扣库存；改回库存商品要重新选
    await app.pickFeedBatch('自制');
    await page.type('#feedNameInput', '水煮鸡胸');
    await app.feedAmount('30g');
    await app.saveFeed();
    assert.match(await app.bodyText(), /水煮鸡胸/);

    await page.tap('#openQuickFeedBtn');
    await app.feedKind('medication');
    assert.match(await app.feedTitle(), /记录用药/);
    await app.pickFeedBatch('未入库药品');
    await page.type('#feedNameInput', '驱虫滴剂');
    await app.feedAmount('1支');
    await page.tap('[data-outcome=smooth]');
    await page.tap('#feedUsageModeChoices [data-usage-mode=single]');
    await page.tap('[data-medication-reminder="30"]');
    await app.saveFeed();
    assert.match(await app.bodyText(), /驱虫滴剂/);

    await page.tap('#openQuickFeedBtn');
    await app.feedKind('nursing');
    await page.tap('.feed-nursing-options .care-chip', '梳毛');
    await page.tap('#closeFeedModalBtn');
    assert.match(await app.confirmTitle(), /放弃这次修改/);
    await app.confirm(); // 继续编辑
    await app.saveFeed();
    assert.match(await app.bodyText(), /梳毛/);
    await app.reload();
    await app.tab('daily');
    const saved = await app.bodyText();
    for (const text of ['水煮鸡胸', '驱虫滴剂', '梳毛']) assert.ok(saved.includes(text), '重新打开后还有「' + text + '」');
  },

  async '猫咪档案：新建、体重、就医'(app) {
    await app.clearSamples();
    await app.tab('profile');
    await app.createCat({ name: '团子', birthDate: '2023-05-01' });
    await app.addWeight('4', '2026-11-01');
    await app.addWeight('4.2');
    await app.addMedical({ type: '疾病', title: '脚趾发红', hospital: '流程动物医院', cost: '7315', followUp: '2026-12-10' });
    await app.leaveMedical();
    await app.reload();
    await app.tab('profile');
    const text = (await app.bodyText()).replace(/\s/g, '');
    for (const part of ['团子·3岁7个月', '较上次+0.2kg', '脚趾发红', '1本年就诊', '1待复诊']) assert.ok(text.includes(part), '档案页应有「' + part + '」：' + text);
  },

  async '猫咪档案：性别和绝育存过以后，再点一次不会清掉；原来没填的点错了能取消'(app) {
    const { page } = app;
    const tap = (field, value) => page.tap(`[data-field=${field}][data-value=${value}]`);
    const chosen = () => page.evaluate(() => Array.from(document.querySelectorAll('.profile-segment-pair [aria-pressed=true]'), button => button.textContent));
    const saved = () => page.evaluate(() => { const [cat] = MeowPantry.state.cats; return [cat.sex, cat.sterilized]; });
    await app.clearSamples();
    await app.tab('profile');
    await app.createCat({ name: '团子' });
    await app.openProfileEditor();
    await tap('sterilized', 'true');
    await tap('sterilized', 'true');
    assert.deepEqual(await chosen(), [], '原来没填，点错了再点一次取消');
    await tap('sex', 'female');
    await tap('sterilized', 'true');
    await page.tap('.profile-save-button');
    await app.toast('猫咪档案已保存');
    assert.deepEqual(await saved(), ['female', true]);

    await app.openProfileEditor();
    await tap('sex', 'female');
    await tap('sterilized', 'true');
    assert.deepEqual(await chosen(), ['母猫', '已绝育'], '存过的，误点不会清掉');
    await tap('sterilized', 'false');
    assert.deepEqual(await chosen(), ['母猫', '未绝育'], '照样可以改成另一个');
    await tap('sterilized', 'false');
    assert.deepEqual(await chosen(), ['母猫', '未绝育']);
    await page.tap('.profile-save-button');
    await app.toast('猫咪档案已保存');
    assert.deepEqual(await saved(), ['female', false]);
  },

  async '猫咪档案：照片、系统返回、护照、改体重、删除'(app) {
    const { page } = app;
    const value = css => page.evaluate(selector => document.querySelector(selector).value, css);
    const homePhoto = '.profile-fridge-photo img';
    await app.clearSamples();
    await app.tab('profile');
    await app.createCat({ name: '团子', birthDate: '2023-05-01' });

    // 名字清空不能保存；选照片不影响已经填的内容；按系统返回先问，选继续编辑就都还在。
    await app.openProfileEditor();
    await page.type('[name=name]', ' ');
    await page.tap('.profile-save-button');
    await app.toast('请填写猫咪名字');
    assert.equal(await app.profileMode(), 'edit');
    await page.type('[name=name]', '小团子');
    await page.type('[name=breed]', '英短');
    await app.catPhoto();
    await app.insurancePhoto();
    assert.equal(await value('[name=breed]'), '英短');
    await app.systemBack();
    await app.waitConfirm('放弃这次修改');
    await app.confirm();
    assert.equal(await app.profileMode(), 'edit');
    assert.equal(await value('[name=breed]'), '英短');
    await app.systemBack();
    await app.waitConfirm('放弃这次修改');
    await app.cancelConfirm();
    await page.waitFor('.profile-home');
    assert.equal(await page.has(homePhoto), false, '放弃后没有照片');
    assert.match(await app.bodyText(), /团子 · 3岁7个月/);

    // 没有改动就直接返回；保存的照片重新打开后还在，移除后没有。
    await app.openProfileEditor();
    await app.systemBack();
    await page.waitFor('.profile-home');
    await app.openProfileEditor();
    await app.catPhoto();
    await app.insurancePhoto();
    await app.insurancePhoto();
    await app.saveProfile();
    await page.waitFor(homePhoto);
    await app.reload();
    await app.tab('profile');
    await page.waitFor(homePhoto);
    await app.openProfileEditor();
    await page.tap('.profile-insurance-editor > summary');
    await page.waitFor('.insurance-photo-tile img');
    await page.tap('.insurance-photo-remove');
    await page.tap('.profile-photo-camera');
    await page.tap('[data-action=profile-photo-remove]');
    await app.saveProfile();
    await page.waitGone(homePhoto);
    await app.openProfileEditor();
    await page.tap('.profile-insurance-editor > summary');
    await page.waitFor('.insurance-photo-tile img');
    assert.equal(await page.evaluate(() => document.querySelectorAll('.insurance-photo-tile').length), 1);
    await page.tap('.back-pill');
    await page.waitFor('.profile-home');

    // 体重：从历史里修改和删除，下滑关闭弹窗。
    await app.addWeight('4', '2026-11-01');
    await app.addWeight('4.2');
    await page.tap('[data-action=weight-history]');
    await page.tap('[data-action=weight-edit]', '2026-11-01');
    await page.type('[name=weightKg]', '3.9');
    await page.tap('[type=submit]', '保存体重');
    await app.toast('体重记录已保存');
    assert.match(await app.bodyText(), /较上次 \+0\.3kg/);
    await page.tap('[data-action=weight-history]');
    await page.tap('[data-action=weight-edit]', '2026-11-01');
    await page.tap('[data-action=weight-delete]');
    await app.confirm();
    await app.toast('体重记录已删除');
    await page.waitFor('.profile-chart-single-note');
    await page.tap('.cp-btn[data-action=weight-add]');
    await page.swipe('.weight-sheet .profile-editor-title-row', 0, 220);
    await page.waitGone('.weight-sheet');

    // 护照：翻到印章页，记体重再回来还在这一页；重新打开应用回到冰箱贴。
    await app.passport();
    await page.tap('.profile-passport-document');
    await page.waitFor('.growth-passport-current .passport-stamp-canvas');
    await page.waitGone('.is-turning');
    await app.addWeight('4.3');
    await page.waitFor('.growth-passport-current .passport-stamp-canvas');
    await app.reload();
    await app.tab('profile');
    await page.waitFor('.profile-home--fridge');

    await app.addMedical({ type: '疾病', title: '脚趾发红', hospital: '流程动物医院' });
    await app.systemBack();
    await page.waitGone('.medical-detail-page');
    await app.tab('profile');
    if (await app.profileMode() !== 'home') await page.tap('[data-action=medical-home]');
    await app.openProfileEditor();
    await page.tap('[data-action=profile-delete]');
    await app.confirm();
    await app.toast('猫咪档案及关联体重、就医记录已删除');
    await page.waitFor('.profile-empty-card');
  },

  async '就医：照片、理赔、同步体重、复诊、系统返回、删除'(app) {
    const { page } = app;
    const value = css => page.evaluate(selector => document.querySelector(selector).value, css);
    const count = css => page.evaluate(selector => document.querySelectorAll(selector).length, css);
    await app.clearSamples();
    await app.tab('profile');
    await app.createCat({ name: '团子' });

    // 必填没填时停在表单；明细相加得到总费用。
    await page.tap('.cp-btn[data-action=medical-add]');
    await page.tap('.medical-save');
    await page.waitFor('#medical-error-visitType', '请填写就诊类型');
    await page.waitFor('#medical-error-title', '请填写就诊原因');
    await page.choose('[name=visitType]', '疾病就诊');
    await page.waitGone('#medical-error-visitType');
    await page.type('[name=title]', '趾间炎');
    await page.type('[name=weightKg]', '4.2');
    await page.tap('[data-action=medical-reveal]', '医嘱');
    await page.type('[name=advice]', '每天消毒');
    await page.tap('[data-action=medical-expense-add]');
    await page.type('[name=expenseName]', '检查费');
    await page.type('[name=expenseAmount]', '7315.5');
    assert.equal(await value('[name=totalCost]'), '7,315.5');
    await page.choose('[name=insuranceStatus]', '审核中');
    await app.medicalPhotos(2);
    await page.tap('.medical-save');
    await app.waitConfirm('同步到体重记录');
    await app.confirm();
    await app.toast('就医记录已保存');
    for (const part of ['趾间炎', '7,315.5', '审核中', '每天消毒', '2 张', '不需要复诊']) await page.waitFor('.medical-detail-page', part);

    // 大图：切换，按 Esc 关闭。
    await page.waitFor('.medical-photo-tile:nth-child(1) img');
    await page.waitFor('.medical-photo-tile:nth-child(2) img');
    await page.tap('.medical-photo-tile:nth-child(1) [data-action=medical-photo-view]');
    await page.waitFor('#medicalPhotoTitle', '照片 1 / 2');
    await page.swipe('#medicalPhotoImage', -160, 0);
    await page.waitFor('#medicalPhotoTitle', '照片 2 / 2');
    await page.tap('#medicalPhotoPrev');
    await page.waitFor('#medicalPhotoTitle', '照片 1 / 2');
    await page.tap('#closeMedicalPhotoBtn');
    await page.waitGone('#medicalPhotoTitle');

    // 复诊：下滑关闭不保存；选 3 天后保存；标记已复诊。
    await page.tap('[data-action=medical-follow-up-add]');
    await page.swipe('#followUpSheetTitle', 0, 200);
    await page.waitGone('#followUpSheetTitle');
    await page.tap('[data-action=medical-follow-up-add]');
    await page.tap('[data-follow-up-offset="3"]');
    await page.tap('#followUpSheetSave');
    await app.toast('复诊已添加');
    await page.waitFor('[data-medical-card=followup]', '还有 3 天');
    await page.tap('[data-action=medical-complete]');
    await page.waitFor('[data-medical-card=followup]', '已复诊');

    // 编辑：移除照片后按系统返回，放弃就恢复；没改动直接返回。
    await page.tap('[data-action=medical-edit]');
    await page.waitFor('[data-medical-summary=photos]', '2 张');
    await app.openMedicalGroups();
    await page.tap('[data-action=medical-attachment-remove]');
    await app.waitConfirm('移除这张照片');
    await app.confirm();
    await page.waitGone('#medicalForm .medical-photo-tile:nth-child(2)');
    await app.systemBack();
    await app.waitConfirm('放弃修改');
    await app.confirm();
    assert.equal(await app.profileMode(), 'medical-edit');
    await app.systemBack();
    await app.waitConfirm('放弃修改');
    await app.cancelConfirm();
    await page.waitFor('.medical-detail-page', '2 张');
    await page.tap('[data-action=medical-edit]');
    await app.systemBack();
    await page.waitFor('.medical-detail-page');

    // 已到账：显示赔付和自付；重新打开应用后都还在。
    await page.tap('[data-action=medical-edit]');
    await app.openMedicalGroups();
    await page.choose('[name=insuranceStatus]', '已到账');
    await page.type('[name=paidAmount]', '5000');
    await app.saveMedical();
    await page.waitFor('.medical-claim-result', '赔付 CN¥5,000 · 自付 CN¥2,315.5');
    await app.reload();
    await app.tab('profile');
    assert.match(await app.bodyText(), /4\.2 ?kg/);
    await app.openMedical('趾间炎');
    await page.waitFor('.medical-detail-page .medical-attachment-thumbnail');
    assert.equal(await count('.medical-detail-page .medical-attachment-thumbnail'), 2);

    // 搜索和筛选，删除时把同步的体重一起删掉。
    await app.leaveMedical();
    await page.type('[data-medical-filter=keyword]', '找不到');
    await page.waitFor('.medical-history-empty', '没有符合条件');
    await page.type('[data-medical-filter=keyword]', '消毒');
    await page.tap('.medical-timeline [data-action=medical-detail]', '趾间炎');
    await page.tap('[data-action=medical-edit]');
    await page.tap('[data-action=medical-delete]');
    await app.confirm();
    await app.waitConfirm('删除关联的体重记录');
    await app.confirm();
    await app.toast('就医记录已删除');
    await page.tap('[data-action=medical-home]');
    await page.waitFor('.profile-chart-empty', '还没有体重记录');
  },

  async '设置：预警天数、币种、每日喂食量会保存并影响统计'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.tab('settings');
    await app.warnDays(90);
    await app.currency('JPY');
    await app.dailyFeed('dry', '60');
    const expected = { warnDays: '90天', currency: '日元（円）', dry: '60', can: '80', freeze: '10' };
    assert.deepEqual(await app.settings(), expected);
    await app.reload();
    await app.tab('settings');
    assert.deepEqual(await app.settings(), expected);
    await app.dailyFeed('can', '1.5');
    assert.equal((await app.settings()).can, '80', '不接受小数，退回原来的值');
    await app.tab('stats');
    assert.match(await app.bodyText(), /60 ?g\/天/);

    // 改预警天数后，「现在有 N 批临期」要马上跟着变。
    await app.tab('pantry');
    await app.addCan({ name: '快到期的罐', produced: '2025-03-12' }); // 2027-03-11 到期，还有 99 天
    await app.tab('settings');
    assert.match(await app.warnImpact(), /没有临期批次/);
    await app.warnDays(120);
    assert.match(await app.warnImpact(), /现在有 1 批临期/);
    await app.page.tap('#warnImpactLine');
    await app.cardShows('快到期的罐');

    // 导出后选「稍后确认」，备份卡片里可以补确认。
    await app.tab('settings');
    await app.exportZip();
    await app.cancelConfirm();
    await app.page.tap('#confirmPendingBackupBtn');
    await app.toast('已记录你确认保存');
    assert.match(await app.page.text('#backupLatestStatus'), /已备份/);
    await app.page.tap('#settingsOpenHistoryBtn');
    await app.page.waitFor('#historyModalBackdrop', '新增入库');
  },

  async '提示条不挡弹窗：先问核销再提示，表单里放在保存按钮上方'(app) {
    const boxes = () => app.page.evaluate(() => {
      const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; };
      return { toast: box('#toastEl'), bar: box('.stock-form-footer') };
    });
    await app.clearSamples();
    await app.addCan();
    await app.openFeedFromCard();
    await app.feedPortion('1罐');
    await app.submitFeed();
    await app.confirm(); // 超过每日目标，仍然保存
    await app.waitConfirm('已用完，是否核销');
    await app.cancelConfirm(); // 暂不
    await app.toast('已记录 三文鱼罐');
    await app.openFeedFromCard();
    assert.equal(await app.page.has('#toastEl'), false, '旧提示条不带进新弹窗');
    await app.page.tap('#closeFeedModalBtn');

    await app.cardMenu('edit');
    await app.page.tap('#cloneBatchFromEditBtn');
    await app.toast('已带入同款资料');
    const { toast, bar } = await boxes();
    assert.ok(toast.bottom <= bar.top && bar.top - toast.bottom < 24, JSON.stringify({ toast, bar }));
  },

  async '备份提醒：不进设置页也会出现，「稍后」后不再显示'(app) {
    const dot = () => app.page.has('#backupNoticeDot');
    await app.clearSamples();
    for (let count = 1; count <= 5; count++) await app.addDry({ name: '第' + count + '袋' });
    await app.page.waitFor('#unbackedBanner', '还没有备份过，已有'); // 保存后马上出现
    assert.equal(await dot(), true);
    await app.reload();
    await app.page.waitFor('#unbackedBanner', '还没有备份过，已有'); // 重新打开就有
    assert.equal(await dot(), true);
    await app.page.tap('#dismissBackupBannerBtn');
    await app.reload();
    assert.equal(await app.page.has('#unbackedBanner'), false);
    assert.equal(await dot(), true);
    await app.tab('settings');
    await app.backupZip();
    await app.toast('已记录你确认保存');
    await app.reload();
    assert.equal(await dot(), false, '备份后没有红点');
  },

  async '粮快吃完了：不到 7 天才出现，点了去看粮仓储备，知道了能撤销，吃完再提醒一次，补货后重新算'(app) {
    const { page } = app;
    const shown = () => page.has('#dailyRestock');
    const says = async text => assert.equal(await page.text('#dailyRestock .meal-sub'), text);
    await app.clearSamples();
    await app.addDry({ name: '大袋猫粮', quantity: '1' });
    await app.tab('daily');
    assert.equal(await shown(), false, '1500g 够吃 30 天');

    await app.tab('pantry');
    await app.cardMenu('delete');
    await app.confirm();
    await app.addDry({ name: '小袋猫粮', grams: '200', quantity: '1', price: '20' });
    await app.tab('daily');
    await says('约剩 猫粮 4 天');
    await page.tap('#dailyWeekDays button', undefined, { index: 0 });
    assert.equal(await shown(), false, '以前的日子不提醒');
    await page.tap('#dailyWeekDays button', undefined, { index: 6 });

    await page.tap('#openRestockBtn');
    await page.waitFor('#statsSubViewStock .feeding-overview');
    assert.match(await page.text('.forecast-tile--dry .fnote-days'), /4\s*天/, '和粮仓储备的天数一样');

    await app.tab('daily');
    await page.tap('#hideRestockBtn');
    await app.toast('已收起提醒');
    assert.equal(await shown(), false);
    await app.undoFromToast();
    await page.waitFor('#dailyRestock');
    await page.tap('#hideRestockBtn');
    await app.reload();
    await app.tab('daily');
    assert.equal(await shown(), false, '重新打开也记得');

    // 一次吃完：再提醒一次
    await app.openQuickFeed();
    await app.pickFeedBatch('小袋猫粮');
    await app.feedAmount('200');
    await app.submitFeed();
    await app.waitConfirm('会超过每日目标');
    await app.confirm();
    await app.feedSaved();
    await app.waitConfirm('这袋已用完，是否核销');
    await app.confirm();
    await page.waitFor('#dailyRestock', '粮吃完了');
    await says('猫粮吃完了');
    await page.tap('#hideRestockBtn');
    assert.equal(await shown(), false);

    await app.tab('pantry');
    await app.addDry({ name: '新买猫粮', grams: '300', quantity: '1', price: '20' });
    await app.tab('daily');
    await page.waitFor('#dailyRestock', '粮快吃完了');
    await says('约剩 猫粮 6 天');
  },

  async '没设每日量：按最近吃的估算能吃几天，设了就用设的，记录太少或份量不清楚时不估'(app) {
    const { page } = app;
    await app.tab('settings');
    await app.restoreZip(path.join(__dirname, 'fixtures/pantry-backup.zip'), 'replace');
    const goals = grams => page.evaluate(value => { MeowPantry.state.settings.dailyFeedGrams = value; MeowPantry.UI.renderAll(); }, grams);
    const tile = async category => (await page.text(`.forecast-tile--${category}`)).replace(/\s+/g, ' ');
    await app.tab('stats');
    assert.equal(await page.has('.forecast-guess'), false, '都设了就不写');
    await goals({ dry: 0, can: null, freeze: 0 });
    // 13 天的记录：猫粮共 324g，湿粮 378g，冻干 60g
    assert.match(await tile('dry'), /310 ?天.*约25g\/天/);
    assert.match(await tile('can'), /34 ?天.*约29g\/天/);
    assert.match(await tile('freeze'), /139 ?天.*约5g\/天/);
    assert.equal(await page.text('.forecast-guess span'), '没设每日量，按最近 14 天吃的估算');
    await page.tap('.forecast-guess button');
    await page.waitFor('#viewSettings [data-daily-feed="dry"]');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.dailyFeed), 'dry');

    await goals({ dry: 50, can: 80, freeze: 0 });
    await app.tab('stats');
    assert.equal(await page.text('.forecast-guess span'), '冻干没设每日量，按最近 14 天吃的估算');
    assert.match(await tile('dry'), / 50g\/天/);

    // 有一次份量换不成克：那一类不估
    await page.evaluate(() => { MeowPantry.state.logs.find(log => log.category === 'freeze').amount = '一些'; MeowPantry.UI.renderAll(); });
    assert.match(await tile('freeze'), /设置每日量，查看天数/);
    assert.equal(await page.has('.forecast-guess'), false);
    // 只有两天的记录：不估
    await goals({ dry: 0, can: 0, freeze: 0 });
    await page.evaluate(() => { const { state, UI } = MeowPantry; state.logs = state.logs.filter(log => log.date >= '2026-11-30'); UI.renderAll(); });
    assert.match(await tile('dry'), /设置每日量，查看天数/);
    assert.equal(await page.has('.forecast-guess'), false);
  },

  async '喂养分析：处理过期、记喂食、跳转、评价和品牌筛选'(app) {
    const { page } = app;
    await app.tab('settings');
    await app.restoreZip(path.join(__dirname, 'fixtures/pantry-backup.zip'), 'replace');
    await app.tab('stats');
    assert.match(await page.text('#feedingAttentionCount'), /^3项$/);

    // 丢弃过期的餐盒：库存扣掉，提醒少一项。
    await page.tap('[data-discard-item]', '鸡肉慕斯餐盒');
    await app.waitConfirm('丢弃过期库存');
    await page.tap('[data-discard-step="-1"]');
    await app.confirm();
    await app.toast('已丢弃 2盒');
    assert.match(await page.text('#feedingExpiredList'), /1盒/);

    // 从「接下来先喂」记一笔，这一行随之更新。
    await page.tap('#priorityFeedList [data-priority-feed]', undefined, { index: 0 });
    await app.feedAmount('20g');
    await app.saveFeed();
    assert.match(await page.text('#priorityFeedList .attention-row', '金枪鱼主食罐'), /余 23 ?g/);

    // 到期时间轴默认收起；展开后刷新页面还是展开的。
    const timelineOpen = () => page.evaluate(() => document.querySelector('.feeding-timeline').open);
    assert.equal(await timelineOpen(), false);
    await page.tap('.feeding-timeline > summary');
    await new Promise(resolve => setTimeout(resolve, 200));
    await app.reload();
    await app.tab('stats');
    assert.equal(await timelineOpen(), true);
    await page.tap('.feeding-timeline > summary');
    await new Promise(resolve => setTimeout(resolve, 200));
    await app.reload();
    await app.tab('stats');
    assert.equal(await timelineOpen(), false);

    // 功效徽章展开商品，再打开商品详情。
    await page.tap('[data-effect-reserve="驱虫"]');
    await page.tap('[data-effect-product]', '外用滴剂');
    await page.waitFor('#pantryDetailBackdrop', '外用滴剂');
    await page.tap('#closePantryDetailBtn');

    // 便签跳到库存页并带上筛选。
    await page.tap('.forecast-tile--treat');
    await app.cardShows('吞拿鱼猫条', '在库 4');
    assert.equal(await app.cardText('金枪鱼主食罐'), '');

    await app.openStats('pal');
    assert.equal(await page.text('#palReviewCount'), '6 条');
    await page.tap('[data-tier-tab=love]');
    assert.equal(await page.text('#palReviewCount'), '3 条');
    await page.tap('#clearPalFilterBtn');
    assert.equal(await page.text('#palReviewCount'), '6 条');
    await page.tap('[data-tier-restock]', undefined, { index: 0 });
    assert.equal(await app.itemFormOpen(), true, '「复购」打开录入表单');
    await app.closeItemForm();
    if (await page.has('#confirmModalBackdrop')) await app.cancelConfirm();

    await app.openStats('brand');
    await page.tap('[data-brand-toggle="小鱼罐头"]');
    assert.match(await page.text('.brand-list-entry', '小鱼罐头'), /金枪鱼主食罐/);
    await page.tap('[data-brand-currency=JPY]');
    assert.match(await page.text('#brandStatsList'), /这个币种还没有品牌/);
    // 子页和筛选在切换页面后保留。
    await app.tab('daily');
    await app.tab('stats');
    assert.equal(await page.has('#brandStatsList', '这个币种还没有品牌'), true);
  },

  async '断网：断网、服务器出错、网络卡住都能打开和保存；版本包仍要核验'(app) {
    const { page } = app;
    const blocked = () => page.has('#releaseStartupPanel', '无法安全启动');
    await page.offlineReady();
    await app.clearSamples();
    await app.addCan();
    await app.reload();

    // 数据都在本机：服务器出错或者网络卡住，都用本机的完整版本打开。
    page.serverErrors.set('/release-current.json', 500);
    await app.reload();
    await app.cardShows('三文鱼罐', '在库 3');
    page.serverErrors.set('*', 503);
    await app.reload();
    await app.cardShows('三文鱼罐', '在库 3');
    page.serverErrors.set('*', 'hang');
    const started = Date.now();
    await app.reload();
    await app.cardShows('三文鱼罐', '在库 3');
    assert.ok(Date.now() - started < 12000, '网络卡住时最多多等几秒，用了 ' + (Date.now() - started) + 'ms');
    assert.equal(await blocked(), false);
    page.serverErrors.clear();

    await page.goOffline();
    await app.reload();
    assert.equal(await blocked(), false, '断网时应能打开');
    await app.cardShows('三文鱼罐', '在库 3');
    await app.openFeedFromCard();
    await app.saveFeed();
    await app.reload();
    await app.cardShows('三文鱼罐', '余 1/2罐');
    await app.tab('daily');
    assert.equal(await app.dailyRowCount(), 1);

    // 页面由需要核验的版本包控制时，断网也不能绕过核验。
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      Object.defineProperty(navigator.serviceWorker, 'controller', { get: () => ({ scriptURL: location.origin + '/install-git-test.js' }) });` });
    await app.reload();
    assert.equal(await blocked(), true, '版本包控制的页面断网时要拦住');
  },

  async '餐单：设好后点一下记好一顿，扣库存、换一罐、撤销'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.addCan({ name: '先到期的罐', produced: '2026-09-01' });
    await app.addCan({ name: '晚到期的罐', produced: '2026-11-01' });
    await app.tab('daily');
    await app.openMealPlan();
    assert.match(await app.planMeal('breakfast'), /鸡肉猫粮/);
    await app.addPlanFood('dinner', '湿粮');
    assert.equal(await app.planTotal(), '猫粮 50g · 湿粮 1罐');
    await app.saveMealPlan();
    await app.toast('喂食餐单已保存');
    await app.reload();
    await app.tab('daily');
    assert.match(await app.dailyTotal('猫粮'), /0 ?g ?\/50 ?g/);
    assert.match(await app.dailyTotal('湿粮'), /0 ?g ?\/85 ?g/);

    // 早餐：一样，点一下就记好
    assert.equal(await app.fedMeals(), 0);
    await app.recordMeal('breakfast');
    await app.toast('已记录早餐');
    assert.match(await app.todayMeal('breakfast'), /^早餐 12:\d\d$/, '喂过的只写时间');
    assert.equal(await app.fedMeals(), 1);
    assert.match(await app.dailyRow('鸡肉猫粮'), /^25 ?g .*12:\d\d/);

    // 晚餐：默认开最先到期的，在「有变化」里换成另一罐
    assert.match(await app.todayMeal('dinner'), /鸡肉猫粮 .*先到期的罐 1 ?罐/);
    await app.adjustMeal('dinner');
    await app.page.tap('#mealRecordBackdrop [data-meal-pick]', '换一罐');
    await app.pickMealOption('晚到期的罐');
    await app.saveMealSheet();
    await app.toast('已记录晚餐 · 2样');
    assert.equal(await app.dailyRowCount(), 3);
    await app.tab('pantry');
    await app.search('罐');
    await app.cardShows('晚到期的罐', '在库 2');
    await app.cardShows('先到期的罐', '在库 3');
    await app.tab('daily');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.equal(await app.dailyRowCount(), 1);
    assert.match(await app.todayMeal('dinner'), /鸡肉猫粮 .*先到期的罐 1 ?罐/, '换的那罐只管那一次');
    await app.tab('pantry');
    await app.cardShows('晚到期的罐', '在库 3', '开封 0');
    await app.reload();
    await app.tab('daily');
    assert.match(await app.todayMeal('breakfast'), /^早餐 12:\d\d$/);
    assert.equal(await app.page.evaluate(() => document.querySelectorAll('.meal-mini--fed').length), 1);
  },

  async '餐单：每样都能写怎么喂，带进今日餐单和记录；杯装的写杯'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan({ name: '杯装湿粮' });
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry, food = (category, extra) => ({ category, brand: '', name: '', amount: 0.5, unit: 'piece', scoopGrams: 0, soaked: false, ...extra });
      state.items[0].unit = '杯';
      state.settings.mealPlans = { version: 1, enabled: true, days: [], plans: [{ id: 'a', name: '罐头', meals: [
        { slot: 'breakfast', foods: [food('can')] }, { slot: 'lunch', foods: [food('can')] }, { slot: 'dinner', foods: [food('can'), food('freeze', { name: '冻干', amount: 5, unit: 'g', soaked: true })] }
      ] }] };
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    await app.tab('daily');
    await app.openMealPlan();
    const notes = () => page.evaluate(() => Array.from(document.querySelectorAll('.meal-page .meal-how'), button => button.innerText.trim()));
    const open = async index => { await page.tap('.meal-page .meal-how', undefined, { index }); await page.settle(); };
    assert.deepEqual(await notes(), ['备注', '备注', '备注', '泡水'], '以前选的泡水还在');
    assert.equal(await app.planTotal(), '湿粮 1.5杯 · 冻干 5g');
    assert.match(await app.planMeal('breakfast'), /每次选哪一杯/);
    await open(1);
    await page.tap('[data-meal-how=加冻干末]');
    await page.tap('[data-meal-how=加水]');
    await page.tap('#writeMealNoteBtn');
    await page.type('#mealNoteInput', '拌南瓜泥');
    await page.tap('#addMealNoteBtn');
    await page.tap('#saveMealNoteBtn');
    await page.waitGone('#mealPickerTitle');
    assert.deepEqual(await notes(), ['备注', '加水 · 加冻干末 · 拌南瓜泥', '备注', '泡水']);
    // 自己写过的，别的几顿直接能选；取消不改
    await open(0);
    await page.tap('[data-meal-how=拌南瓜泥]');
    await page.tap('#closeMealPickerBtn');
    await page.waitGone('#mealPickerTitle');
    assert.equal((await notes())[0], '备注');
    await app.saveMealPlan();
    await app.toast('喂食餐单已保存');
    await app.reload();
    await app.tab('daily');
    assert.match(await page.text('.meal-now'), /加水 · 加冻干末 · 拌南瓜泥/);
    await app.recordMeal('lunch');
    await app.toast('已记录午餐');
    assert.deepEqual(await page.evaluate(() => MeowPantry.state.logs.map(log => [log.note, log.amount.slice(0, 2)])), [['加水、加冻干末、拌南瓜泥', '半杯']]);
    // 只改这一顿的备注，餐单不变
    await app.adjustMeal('breakfast');
    await page.tap('#mealRecordBackdrop .meal-how');
    await page.settle();
    await page.tap('[data-meal-how=加热]');
    await page.tap('#saveMealNoteBtn');
    await page.waitGone('#mealPickerTitle');
    await app.saveMealSheet();
    await app.toast('已记录早餐');
    assert.equal(await page.evaluate(() => MeowPantry.state.logs.find(log => log.mealSlot === 'breakfast').note), '加热');
    assert.deepEqual(await page.evaluate(() => MeowPantry.state.settings.mealPlans.plans[0].meals[0].foods[0].notes), []);
  },

  async '餐单：混合口味在大卡上单独一行，点一下只换这一次喂的'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan({ name: '混合口味湿粮' });
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry, food = { category: 'can', brand: '', name: '', amount: 0.5, unit: 'piece', scoopGrams: 0, notes: ['加水'] };
      Object.assign(state.items[0], { quantity: 4, purchasePackaging: { count: 1, outerUnit: '盒', size: 4 }, flavors: [{ id: 'a', name: '火鸡', perPack: 2, quantity: 2 }, { id: 'b', name: '羊肉', perPack: 2, quantity: 2 }] });
      state.settings.mealPlans = { version: 1, enabled: true, days: [], plans: [{ id: 'a', name: '罐头', meals: [{ slot: 'lunch', foods: [food] }, { slot: 'dinner', foods: [food] }] }] };
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    await app.tab('daily');
    const lines = () => page.evaluate(() => ['.meal-product', '.meal-flavor', '.meal-how-text'].map(name => document.querySelector('.meal-now ' + name).innerText.trim()));
    assert.deepEqual(await lines(), ['混合口味湿粮', '火鸡 ›', '加水']);
    // 取消不换
    await page.tap('.meal-flavor');
    await page.tap('.meal-picker-option', '羊肉');
    await page.tap('#closeMealPickerBtn');
    await page.waitGone('#mealPickerTitle');
    assert.equal((await lines())[1], '火鸡 ›');
    await page.tap('.meal-flavor');
    await app.pickMealOption('羊肉');
    assert.equal((await lines())[1], '羊肉 ›');
    // 「有变化」里也是换过的那种
    await app.adjustMeal('lunch');
    assert.match(await page.text('#mealRecordBackdrop .meal-food--edit'), /羊肉/);
    await page.tap('#closeMealRecordBtn');
    await page.waitGone('#mealRecordTitle');
    await app.recordMeal('lunch');
    await app.toast('已记录午餐 · 羊肉');
    const stock = () => page.evaluate(() => MeowPantry.state.items[0].flavors.map(flavor => [flavor.name, flavor.openRemainFraction || 0]));
    assert.deepEqual(await stock(), [['火鸡', 0], ['羊肉', 0.5]], '只扣选中的那种');
    assert.equal(await page.evaluate(() => MeowPantry.state.logs[0].flavorName), '羊肉');
    assert.deepEqual(await page.evaluate(() => MeowPantry.state.settings.mealPlans.plans[0].meals.map(meal => meal.foods[0].name)), ['', ''], '餐单不变');
  },

  async '餐单：一顿吃几样时，口味也能直接点，只换那一样'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry({ name: '鸡肉猫粮' });
    await app.addCan({ name: '混合口味湿粮' });
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry, can = state.items.find(item => item.category === 'can'), dry = state.items.find(item => item.category === 'dry');
      const foods = [
        { category: 'dry', brand: dry.brand, name: dry.name, amount: 20, unit: 'g', scoopGrams: 0, notes: ['泡水'] },
        { category: 'can', brand: '', name: '', amount: 0.5, unit: 'piece', scoopGrams: 0, notes: ['加水', '加冻干末'] }
      ];
      Object.assign(can, { quantity: 4, purchasePackaging: { count: 1, outerUnit: '盒', size: 4 }, flavors: [{ id: 'a', name: '火鸡', perPack: 2, quantity: 2 }, { id: 'b', name: '羊肉', perPack: 2, quantity: 2 }] });
      state.settings.mealPlans = { version: 1, enabled: true, days: [], plans: [{ id: 'a', name: '混合', meals: [{ slot: 'lunch', foods }, { slot: 'dinner', foods }] }] };
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    await app.tab('daily');
    const lines = () => page.evaluate(() => Array.from(document.querySelectorAll('.meal-now .meal-line-group'), row => row.textContent));
    assert.deepEqual(await lines(), ['鸡肉猫粮泡水20g', '混合口味湿粮半罐火鸡 ›加水 · 加冻干末']);
    await page.tap('.meal-flavor');
    await app.pickMealOption('羊肉');
    assert.deepEqual(await lines(), ['鸡肉猫粮泡水20g', '混合口味湿粮半罐羊肉 ›加水 · 加冻干末']);
    await app.recordMeal('lunch');
    await app.toast('已记录午餐');
    assert.deepEqual(await page.evaluate(() => MeowPantry.state.items.find(item => item.category === 'can').flavors.map(flavor => [flavor.name, flavor.openRemainFraction || 0])), [['火鸡', 0], ['羊肉', 0.5]], '只扣选中的那种');
    assert.equal(await page.evaluate(() => MeowPantry.state.logs.filter(log => log.mealSlot === 'lunch').length), 2);
  },

  async '餐单：选择弹窗里不止一个牌子时，每一项都写品牌'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan({ name: '鸡肉主食罐' });
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    await app.addMealPlan('can');
    await app.saveMealPlan();
    await app.choosePlan('罐头');
    const openCans = async () => {
      await app.adjustMeal('breakfast');
      await page.tap('#mealRecordBackdrop [data-meal-pick]');
      return page.evaluate(() => Array.from(document.querySelectorAll('.meal-picker-option .meal-sub'), detail => detail.textContent));
    };
    const closeCans = async () => {
      await page.tap('#closeMealPickerBtn');
      await page.waitGone('#mealPickerTitle');
      await page.tap('#closeMealRecordBtn');
      await page.waitGone('#mealRecordTitle');
    };
    await app.tab('pantry');
    await app.addCan({ name: '鸡肉主食罐', produced: '2026-09-01' });
    await app.tab('daily');
    const same = await openCans();
    assert.equal(same.length, 2);
    for (const detail of same) assert.match(detail, /^在库 3罐 · /, '只有一个牌子时不写');
    await closeCans();
    await app.tab('pantry');
    await app.addCan({ brand: '另一家', name: '鸡肉主食罐' });
    await app.tab('daily');
    const mixed = await openCans();
    assert.equal(mixed.length, 3);
    for (const detail of mixed) assert.match(detail, /^(流程牌|另一家) · 在库 3罐 · /);
    assert.equal(mixed.filter(detail => detail.startsWith('另一家')).length, 1);
    await closeCans();
    assert.doesNotMatch(await app.todayPlan(), /流程牌|另一家/, '大卡上不写品牌');
  },

  async '餐单：换餐单后，合计里没有的种类只写克数，不和自己比'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.addCan();
    await app.tab('daily');
    await app.openMealPlan();
    await app.addMealPlan('can');
    await app.saveMealPlan();
    await app.choosePlan('猫粮');
    await app.recordMeal('breakfast');
    await app.toast('已记录早餐');
    assert.match(await app.dailyTotal('猫粮'), /25 ?g ?\/50 ?g/);
    await app.choosePlan('罐头');
    assert.match(await app.dailyTotal('猫粮'), /^猫粮 25 ?g 没有目标$/);
    assert.equal(await app.page.evaluate(() => document.querySelector('.daily-total-cell .daily-total-track') !== null && document.querySelectorAll('.daily-total-track').length), 1, '只有湿粮有进度条');
    await app.choosePlan('猫粮');
    assert.match(await app.dailyTotal('猫粮'), /25 ?g ?\/50 ?g/, '换回来目标还在');
  },

  async '记喂食：猫粮按勺填，一勺多重记住，下次直接按勺'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.openQuickFeed();
    await app.feedUnit('can');
    await app.feedAmount('2');
    await app.submitFeed();
    assert.match(await page.text('#feedAmountError'), /一勺大约多少克/, '没填一勺多重，不能保存');
    await page.type('#feedScoopGrams', '12');
    assert.equal(await page.text('#feedScoopTotal'), '共约 24g');
    assert.match(await app.feedDeductText(), /扣24g/);
    await app.saveFeed();
    await app.toast('已记录');
    assert.match(await app.dailyRow('鸡肉猫粮'), /2 ?勺/);
    assert.match(await app.dailyTotal('猫粮'), /24 ?g/);
    await app.reload();
    await app.openQuickFeed();
    assert.deepEqual(await page.evaluate(() => ['feedAmountInput', 'feedScoopGrams'].map(id => document.getElementById(id).value)), ['2', '12']);
    await app.feedUnit('g');
    assert.equal(await app.feedField('feedAmountInput'), '24g');
  },

  async '餐单：几份换着用，只改这一顿，补记先确认时间，停用后恢复每日喂食量'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.addCan();
    await app.tab('daily');
    await app.openMealPlan();
    await app.addMeal('lunch');
    await app.addMealPlan('can');
    await app.addMealPlan('mixed');
    await app.saveMealPlan();
    assert.match(await app.todayPlan(), /猫粮 罐头 混合/);
    assert.match(await app.todayMeal('lunch'), /记午餐/, '到点的那顿在大便签上');
    assert.match(await app.todayMeal('breakfast'), /^早餐 还没记/, '过了时间还没记的贴一张小白条');
    assert.match(await app.todayMeal('dinner'), /^晚餐 25 ?g$/);
    const height = await app.mealNoteHeight();
    await app.viewMeal('dinner');
    assert.match(await app.todayMeal('dinner'), /记晚餐/, '点小便签换到大便签上');
    assert.equal(await app.mealNoteHeight(), height, '换着看哪一顿，高度不变');

    // 午餐时段已经到了：早餐要先确认时间
    await app.adjustMeal('breakfast');
    await app.page.tap('#closeMealRecordBtn');
    await app.viewMeal('lunch');
    await app.recordMeal('lunch');
    await app.toast('已记录午餐');
    assert.match(await app.dailyTotal('猫粮'), /25 ?g ?\/75 ?g/);

    // 午餐记完，大便签换成还没记的早餐；1 秒内再点不会多记一顿
    await app.recordMeal('breakfast');
    assert.equal(await app.mealSheetOpen(), false, '连点不会记到下一顿');
    await new Promise(resolve => setTimeout(resolve, 1100));
    await app.recordMeal('breakfast');
    assert.equal(await app.mealSheetOpen(), true, '过了时间才记，先确认几点喂的');
    await app.page.waitFor('#mealRecordBackdrop', '早餐的时间已经过了');
    await app.page.tap('#closeMealRecordBtn');

    // 连着点几下也不会漏，数据照常能改
    for (const name of ['罐头', '混合', '猫粮', '混合', '猫粮']) await app.page.evaluate(text => Array.from(document.querySelectorAll('[data-meal-plan]')).find(button => button.innerText === text).click(), name);
    assert.equal(await app.page.evaluate(() => document.querySelector('[data-meal-plan][aria-pressed=true]').innerText), '猫粮');

    // 晚上改吃罐头：喂过的午餐不变
    await app.choosePlan('罐头');
    assert.match(await app.todayMeal('lunch'), /^午餐 12:\d\d$/);
    assert.match(await app.dailyRow('鸡肉猫粮'), /25 ?g/);
    assert.match(await app.todayMeal('dinner'), /1 ?罐/);
    assert.match(await app.dailyTotal('猫粮'), /^猫粮 25 ?g 没有目标$/, '罐头餐单里没有猫粮，不和自己比');

    // 只改这一顿：半罐，时间改早一点
    await new Promise(resolve => setTimeout(resolve, 1800)); // 停手 1 秒后才保存
    await app.reload();
    await app.tab('daily');
    assert.match(await app.todayMeal('dinner'), /1 ?罐/, '重新打开，选的那份还在');
    await app.adjustMeal('dinner');
    await app.page.tap('#mealRecordBackdrop .stepper-btn', '减少');
    await app.page.tap('#mealRecordBackdrop .stepper-btn', '减少');
    await app.page.choose('#mealRecordTime', '2026-12-02T11:45');
    await app.saveMealSheet();
    await app.toast('已记录晚餐');
    assert.match(await app.todayMeal('dinner'), /^晚餐 11:45$/);
    assert.match(await app.dailyRow('三文鱼罐'), /^半 ?罐 .*11:45/);
    await app.openMealPlan();
    await app.page.tap('[data-plan-tab]', '罐头', { exact: true });
    assert.match(await app.planMeal('dinner'), /1罐/, '餐单不变');

    // 改名字：点铅笔才变成输入框
    await app.page.tap('#renameMealPlanBtn');
    await app.page.type('#mealPlanName', '罐罐');
    assert.equal(await app.page.evaluate(() => document.querySelector('[data-plan-tab][aria-pressed=true]').innerText), '罐罐');

    // 没保存就离开要先问
    await app.page.tap('[data-plan-meal=dinner] .meal-remove', undefined, { index: 0 });
    await app.systemBack();
    assert.match(await app.confirmTitle(), /放弃这次修改/);
    await app.cancelConfirm();
    await app.page.waitGone('#mealPlanTitle');

    // 从设置页停用
    await app.tab('settings');
    assert.match(await app.page.text('#dailyFeedSettings'), /喂食餐单 猫粮、罐头、混合 · 共 3 份/);
    await app.page.tap('#settingsMealPlanBtn');
    await app.page.tap('[data-action=stop-meal-plan]');
    await app.confirm();
    await app.toast('已停用喂食餐单');
    assert.equal((await app.settings()).dry, '50', '原来的每日喂食量还在');
    await app.tab('daily');
    assert.match(await app.dailyTotal('猫粮'), /\/50 ?g/);
    await app.openMealPlan();
    assert.equal(await app.page.evaluate(() => document.querySelectorAll('[data-plan-tab]').length), 3, '写好的餐单还留着');
  },

  async '餐单：这顿今天不喂，加到别的顿或者少吃，能撤销和恢复'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    await app.addMeal('lunch');
    await app.saveMealPlan();
    await app.adjustMeal('lunch');
    await page.tap('#skipMealBtn', '这顿今天不喂');
    const options = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-skip-to]'), button => button.innerText.replace(/\s+/g, ' ') + (button.getAttribute('aria-pressed') === 'true' ? ' ✓' : '')));
    assert.deepEqual(await options(), ['加到早餐 25g → 50g', '加到晚餐 25g → 50g ✓', '今天少吃 全天 50g']);
    await page.tap('#skipMealBtn', '还是要喂');
    assert.equal(await page.text('#saveMealRecordBtn'), '记午餐');
    await page.tap('#skipMealBtn');
    await app.saveMealSheet();
    await app.toast('午餐今天不喂，晚餐改成 50g');
    assert.equal(await app.todayMeal('lunch'), '午餐 不喂');
    assert.match(await app.todayMeal('dinner'), /50 ?g/);
    assert.match(await app.dailyTotal('猫粮'), /0 ?g ?\/75 ?g/, '加到别的顿，目标不变');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.match(await app.todayMeal('lunch'), /记午餐/);

    // 今天少吃：目标跟着少；重新打开还在；点小卡恢复
    await app.skipMeal('lunch', '');
    await app.toast('午餐今天不喂');
    assert.match(await app.dailyTotal('猫粮'), /0 ?g ?\/50 ?g/);
    await app.reload();
    await app.tab('daily');
    assert.equal(await app.todayMeal('lunch'), '午餐 不喂');
    await app.viewMeal('lunch');
    await app.waitConfirm('午餐照常喂吗？');
    await app.confirm();
    await app.toast('午餐照常喂');
    assert.match(await app.dailyTotal('猫粮'), /0 ?g ?\/75 ?g/);

    // 加到晚餐以后记晚餐：一次记 50g；喂过的那顿不能再选
    await app.skipMeal('lunch', 'dinner');
    await app.toast('晚餐改成 50g');
    await app.viewMeal('dinner');
    // 中午就点「记晚餐」：先确认
    await app.recordMeal('dinner');
    await page.waitFor('#mealRecordBackdrop', '还没到晚餐的时间');
    await app.saveMealSheet();
    await app.toast('已记录晚餐');
    assert.match(await app.dailyRow('鸡肉猫粮'), /50 ?g/);
    assert.match(await app.dailyTotal('猫粮'), /50 ?g ?\/75 ?g/);
    await app.adjustMeal('breakfast');
    await page.tap('#skipMealBtn');
    assert.deepEqual(await options(), ['今天少吃 全天 50g ✓']);
    await page.tap('#closeMealRecordBtn');
    await app.viewMeal('lunch');
    await page.waitFor('#confirmMessage', '已经加到晚餐喂过了');
    await app.cancelConfirm();
    assert.equal(await app.todayMeal('lunch'), '午餐 不喂');
  },

  async '餐单：不喂的份量分到后面几顿、已经多喂了、过了时间再补记'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    await app.addMeal('lunch');
    await app.addMeal('late_night');
    await app.saveMealPlan();
    const options = () => page.evaluate(() => Array.from(document.querySelectorAll('[data-skip-to]'), button => button.innerText.replace(/\s+/g, ' ') + (button.getAttribute('aria-pressed') === 'true' ? ' ✓' : '')));
    // 后面还有两顿：先选平均分
    await app.adjustMeal('lunch');
    await page.tap('#skipMealBtn');
    assert.deepEqual(await options(), ['加到早餐 25g → 50g', '加到晚餐 25g → 50g', '分到后面几顿 每顿多 12–13g ✓', '今天少吃 全天 75g']);
    await app.saveMealSheet();
    await app.toast('午餐今天不喂，晚餐改成 38g，夜宵改成 37g');
    assert.match(await app.dailyTotal('猫粮'), /0 ?g ?\/100 ?g/, '全天不变');
    await app.reload();
    await app.tab('daily');
    assert.match(await app.todayMeal('late_night'), /37 ?g/);
    await app.viewMeal('lunch');
    await app.waitConfirm('午餐照常喂吗？');
    assert.equal(await page.text('#confirmMessage'), '晚餐会变回 25g，夜宵变回 25g。');
    await app.confirm();
    await app.toast('午餐照常喂');

    // 早餐多喂了一份：午餐不喂时目标不变，后面也不加
    await app.adjustMeal('breakfast');
    for (let count = 0; count < 5; count++) await page.tap('#mealRecordBackdrop [aria-label^="增加"]');
    await app.saveMealSheet();
    await app.toast('已记录早餐');
    await app.adjustMeal('lunch');
    await page.tap('#skipMealBtn');
    assert.deepEqual(await options(), ['早餐已经多喂了 全天还是 100g ✓', '加到晚餐 25g → 50g', '分到后面几顿 每顿多 12–13g', '今天少吃 全天 75g']);
    await app.saveMealSheet();
    await app.toast('午餐今天不喂');
    assert.match(await app.dailyTotal('猫粮'), /50 ?g ?\/100 ?g/);
    assert.match(await app.todayMeal('dinner'), /25 ?g/);
  },

  async '餐单：不喂的那顿时间过了，点小卡补记；到了下一顿大卡换过去'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    await app.addMeal('lunch');
    await app.saveMealPlan();
    await app.skipMeal('breakfast', 'lunch');
    await app.toast('早餐今天不喂，午餐改成 50g');
    await app.viewMeal('breakfast');
    await app.waitConfirm('要补记早餐吗？');
    assert.equal(await page.text('#confirmMessage'), '午餐会从 50g 变回 25g。');
    await app.confirm();
    await page.waitFor('#mealRecordBackdrop', '早餐的时间已经过了');
    assert.equal(await page.text('#saveMealRecordBtn'), '记早餐');
    await app.saveMealSheet();
    await app.toast('已记录早餐');
    assert.match(await app.todayMeal('lunch'), /25 ?g/);

    // 点开看晚餐；时段一变，回到轮到的午餐
    await app.viewMeal('dinner');
    assert.match(await app.todayMeal('dinner'), /记晚餐/);
    await page.evaluate(() => {
      const Now = Date;
      window.Date = class extends Now { constructor(...args) { super(...(args.length ? args : [Now.now() + 2.5 * 3600000])); } static now() { return Now.now() + 2.5 * 3600000; } };
      MeowPantry.UI.renderAll();
    });
    assert.match(await app.todayMeal('lunch'), /记午餐/);
  },

  async '保存没完成：导出的是 ZIP，能导回来'(app) {
    await app.clearSamples();
    await app.addDry({ name: '保存前的猫粮' });
    // 保存途中又改了数据、没再保存：进入保护，编辑暂停
    await app.page.evaluate(() => new Promise(resolve => {
      const { state, Storage } = MeowPantry;
      Storage.saveToStorage(false, resolve);
      state.items[0].name = '还没存上的猫粮';
    }));
    await app.page.waitFor('#sessionSaveProtection', '本次保存失败');
    await app.page.tap('#exportPreservedMemoryBtn');
    const file = await app.downloaded(/preserved-.*\.zip$/);
    await app.toast('已导出当前数据');
    await app.page.tap('#retryFullSaveBtn');
    await app.toast('当前数据已完整保存');
    await app.tab('settings');
    await app.clearAll();
    await app.restoreZip(file, 'replace');
    await app.tab('pantry');
    await app.cardShows('还没存上的猫粮', '在库 2');
  },

  async '餐单：都喂完后，预读的照片不露出来'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.page.evaluate(() => new Promise(resolve => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 80;
      canvas.getContext('2d').fillRect(0, 0, 80, 80);
      const { state, Storage, UI } = MeowPantry;
      delete state.items[0].photoIds;
      state.items[0].images = [canvas.toDataURL('image/jpeg')];
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    await app.tab('daily');
    await app.openMealPlan();
    await app.saveMealPlan();
    // 照片要么被大便签整张盖住，要么看不见
    const exposed = () => app.page.evaluate(() => {
      const note = document.querySelector('.meal-now')?.getBoundingClientRect();
      return Array.from(document.querySelectorAll('.meal-preload img')).filter(image => {
        const box = image.getBoundingClientRect();
        const covered = note && box.left >= note.left && box.right <= note.right && box.top >= note.top && box.bottom <= note.bottom;
        return !covered && getComputedStyle(image.parentElement).opacity !== '0';
      }).length;
    });
    const preloaded = () => app.page.evaluate(() => document.querySelectorAll('.meal-preload img').length);
    assert.equal(await preloaded(), 1);
    assert.equal(await exposed(), 0);
    for (const slot of ['breakfast', 'dinner']) {
      await app.recordMeal(slot);
      if (slot === 'dinner') await app.saveMealSheet(); // 中午记晚餐要先确认
      await app.toast('已记录');
      if (slot === 'breakfast') await app.toastGone();
    }
    assert.equal(await app.page.has('.meal-now'), false);
    assert.equal(await preloaded(), 1);
    assert.equal(await exposed(), 0, '没有大便签盖着时看不见');
  },

  async '临时加喂：不列餐单里有的，看以前的日子和没有餐单时照样都列'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.addItem({ category: 'treat', brand: '奖励牌', name: '鱼片', grams: '30', quantity: '1', produced: '2026-11-01' });
    await app.tab('daily');
    const quick = () => page.evaluate(() => { const box = document.querySelector('#dailyQuickFeedBox'); return box.checkVisibility() ? [box.querySelector('p').textContent, ...Array.from(box.querySelectorAll('button'), button => button.textContent).sort()] : []; });
    const all = ['快捷喂食', '鱼片', '鸡肉猫粮'].sort();
    assert.deepEqual((await quick()).sort(), all, '还没设餐单');
    await app.openMealPlan();
    await app.saveMealPlan();
    assert.deepEqual(await quick(), ['临时加喂', '鱼片']);
    await app.pickDay('2026-12-01');
    assert.deepEqual((await quick()).sort(), ['补记', '鱼片', '鸡肉猫粮'].sort(), '以前的日子可能要补记');
    await app.pickDay('2026-12-02');
    await app.openMealPlan();
    await page.tap('[data-add-food=snack]');
    await app.pickMealOption('鱼片');
    await app.saveMealPlan();
    assert.deepEqual(await quick(), [], '餐单里都有，整块不显示');
  },

  async '餐单：同一顿多喂了一次，小卡写次数和最近的时间；一起记的几样算一次'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    await app.saveMealPlan();
    const give = (...logs) => page.evaluate(added => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry;
      state.logs = [...added.map(([fedAt, name], index) => ({ id: 'more-' + index, date: '2026-12-02', category: 'dry', brand: '流程牌', name, amount: '5g', mealSlot: 'breakfast', fedAt })), ...state.logs.filter(log => !log.id.startsWith('more-'))];
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }), logs);
    await give(['2026-12-02T08:10', '鸡肉猫粮'], ['2026-12-02T08:10', '牛肉猫粮']);
    assert.match(await app.todayMeal('breakfast'), /^早餐 08:10$/, '一起记的两样算一次');
    // 不管哪条先存进来，都写最近一次
    for (const times of [['08:10', '09:25'], ['09:25', '08:10']]) {
      await give(...times.map(time => ['2026-12-02T' + time, '鸡肉猫粮']));
      assert.match(await app.todayMeal('breakfast'), /^早餐 ?×2 09:25$/);
    }
    await give(['2026-12-02T09:25', '鸡肉猫粮'], ['2026-12-03T00:21', '鸡肉猫粮']);
    assert.match(await app.todayMeal('breakfast'), /^早餐 ?×2 00:21$/, '过了零点的排在后面');
    await app.openHistory('food');
    assert.equal(await page.text('.daily-history-times'), '09:25 次日 00:21', '历史里也排在最后');
    await page.tap('#dailyHistoryBack');
    // 吃的一行放得下就都写出来，放不下时能写几个写几个
    const eaten = async (...names) => {
      await give(...names.map(name => ['2026-12-02T09:25', name]));
      await app.openHistory('food');
      const text = await page.text('.daily-history-foods');
      await page.tap('#dailyHistoryBack');
      return text;
    };
    assert.equal(await eaten('鸡肉猫粮', '三文鱼罐'), '2次 · 鸡肉猫粮、三文鱼罐');
    assert.equal(await eaten('鸡肉猫粮', '三文鱼罐', 'SMOOTH PATE SELECTION · Lamb'), '3次 · 鸡肉猫粮、三文鱼罐 等3种');
    // 备注按空间放：右边放得下就跟在商品名后面，放不下整个放到下面。云端机器没有中文字体，字窄约四分之一，例子要留够余量
    const place = note => page.evaluate(text => {
      MeowPantry.state.logs[0].note = text;
      MeowPantry.UI.renderAll();
      const shown = Array.from(document.querySelectorAll('#dailyFeedTimeline .daily-record-note')).filter(label => label.offsetHeight);
      return shown.map(label => [label.textContent, Boolean(label.closest('.daily-record-name'))]);
    }, note);
    assert.deepEqual(await place('泡水'), [['泡水', true]]);
    await give(['2026-12-02T09:25', '主食慕斯罐头鸡肉口味']);
    assert.deepEqual(await place('捏碎以后加在罐头最上面再喂它'), [['捏碎以后加在罐头最上面再喂它', false]], '名字长，右边放不下');
    assert.deepEqual(await place('加水\n加热'), [['加水\n加热', false]], '自己换了行的放下面');
    await give(['2026-12-02T09:25', '小白鸡']);
    assert.deepEqual(await place('捏碎加在罐头上'), [['捏碎加在罐头上', true]], '名字短，右边放得下');
    assert.deepEqual(await place('只吃了一半，剩下的睡前再喂一点点，没吃完的收起来'), [['只吃了一半，剩下的睡前再喂一点点，没吃完的收起来', false]]);
    // 名字换行后能用上份量下面的空位，短备注跟在最后一个字后面
    await give(['2026-12-02T09:25', 'SMOOTH PATE SELECTION · Lamb']);
    await place('兑了点热水');
    assert.equal(await page.evaluate(() => {
      const line = document.querySelector('#dailyFeedTimeline .daily-record-title-line');
      return Math.round(line.getBoundingClientRect().height / parseFloat(getComputedStyle(line).lineHeight));
    }), 2, '名字和短备注一共两行');
  },

  async '餐单：零食写一次，每份都有；不算正餐，能记好几次'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.addCan();
    await app.addItem({ category: 'freeze', brand: '奖励牌', name: '三文鱼块', subtype: '零食冻干', grams: '70', quantity: '1', produced: '2026-11-01' });
    await app.page.evaluate(() => new Promise(resolve => {
      const { state, Storage } = MeowPantry;
      Object.assign(state.items.find(item => item.name === '三文鱼块'), { feedUsageUnit: '块', feedUsagePerItem: 10 });
      Storage.saveToStorage(false, resolve);
    }));
    await app.tab('daily');
    await app.openMealPlan();
    // 正餐里选不到零食，零食里选不到正餐
    await app.page.tap('[data-add-food=dinner]');
    assert.doesNotMatch(await app.page.text('.meal-picker-options'), /三文鱼块/);
    await app.page.tap('#closeMealPickerBtn');
    await app.page.tap('[data-add-food=snack]');
    assert.doesNotMatch(await app.page.text('.meal-picker-options'), /鸡肉猫粮|三文鱼罐/);
    await app.pickMealOption('三文鱼块');
    assert.match(await app.planMeal('snack'), /零食 每份餐单都有.*三文鱼块 .*零食冻干/);
    assert.equal(await app.page.evaluate(() => document.querySelector('[data-plan-meal=snack] .meal-stepper-value input').value), '1');
    assert.doesNotMatch(await app.planTotal(), /冻干/, '合计里没有零食');
    await app.addMealPlan('can');
    assert.match(await app.planMeal('snack'), /三文鱼块/, '换一份餐单，零食还在');
    await app.saveMealPlan();
    assert.match(await app.todayMeal('snack'), /^零食 1 ?块$/);
    assert.match(await app.dailyTotal('冻干'), /^冻干 0 ?g 没有目标$/, '零食不设正餐目标');

    await app.viewMeal('snack');
    assert.match(await app.todayMeal('snack'), /零食 .*1 ?块 三文鱼块 记零食/);
    await app.recordMeal('snack');
    await app.toast('已记录零食 · 1样');
    assert.match(await app.dailyRow('三文鱼块'), /^约7 ?g .*零食 \d\d:\d\d · 奖励牌/);
    assert.match(await app.dailyTotal('冻干'), /^冻干 0 ?g 没有目标$/, '零食冻干不混进冻干合计');
    assert.match(await app.page.text('#dailyTotals'), /零食 .*7 ?g/);
    assert.match(await app.todayMeal('snack'), /^零食 12:\d\d$/);
    assert.doesNotMatch(await app.todayMeal('breakfast'), /12:\d\d/, '不算喂过早餐');

    // 排法跟着张数走。不能靠 :has() 数：iPhone 换便签后会数错，5 张也分成两排
    assert.equal(await app.page.evaluate(() => {
      const row = document.querySelector('.meal-others');
      return row.classList.contains(row.children.length === 1 ? 'meal-others--one' : 'meal-others--' + row.children.length);
    }), true);
    assert.equal(await app.page.evaluate(() => [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).flatMap(rule => [rule, ...rule.cssRules || []])
      .some(rule => /\.meal-[^,]*:has\(/.test(rule.selectorText || ''))), false, '餐单样式不用 :has()');

    // 再奖励一次，撤销后只剩一次
    await app.viewMeal('snack');
    assert.match(await app.todayMeal('snack'), /已给 1块.*记零食/);
    await new Promise(resolve => setTimeout(resolve, 1100));
    await app.recordMeal('snack');
    await app.page.waitFor('.daily-detail-card', '喂食 2次');
    assert.match(await app.todayMeal('snack'), /^零食 ?×2 12:\d\d$/, '次数在名字旁边，时间还在');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.equal(await app.dailyRowCount(), 1);
    assert.equal(await app.page.evaluate(() => MeowPantry.state.items.find(item => item.name === '三文鱼块').openRemainFraction), 0.9, '10 块吃了 1 块');

    await app.choosePlan('罐头');
    assert.match(await app.todayMeal('snack'), /^零食 12:\d\d$/, '每份餐单都有');
    // 去掉以后就不显示
    await app.openMealPlan();
    await app.page.tap('[data-plan-meal=snack] .meal-remove');
    await app.saveMealPlan();
    assert.equal(await app.page.has('[data-meal-row=snack]'), false);
    assert.equal(await app.dailyRowCount(), 1, '记录还在');
  },

  async '打开 App 回到上次的页面：设置页不算'(app) {
    const { page } = app;
    const shown = () => page.evaluate(() => [MeowPantry.state.activeTab, ...['Pantry', 'Daily', 'Stats', 'Profile', 'Settings'].filter(name => !document.getElementById('view' + name).classList.contains('hidden-view') && document.getElementById('view' + name).innerText.trim())]);
    assert.deepEqual(await shown(), ['pantry', 'Pantry'], '第一次从粮仓开始');
    for (const [button, tab, view] of [['Daily', 'daily', 'Daily'], ['Stats', 'stats', 'Stats'], ['Profile', 'profile', 'Profile'], ['Settings', 'profile', 'Profile'], ['Pantry', 'pantry', 'Pantry']]) {
      await page.evaluate(name => document.getElementById('navBtn' + name).click(), button);
      await app.reload();
      await page.settle();
      assert.deepEqual(await shown(), [tab, view], button);
    }
  },

  async '喂养说明图：画出来，跟着选项变，能分享，内容下次还在'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry, dry = state.items.find(item => item.name === '鸡肉猫粮');
      dry.location = '真空储粮桶';
      state.settings.mealPlans = { version: 1, enabled: true, plans: [{ id: 'a', name: '猫粮', meals: ['breakfast', 'lunch', 'dinner'].map(slot => ({ slot, foods: [{ category: 'dry', brand: dry.brand, name: dry.name, amount: 15, unit: 'g' }] })) }],
        trip: { from: '2026-12-01', to: '2026-12-05', place: 'home', planId: 'a' } };
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    // 记下每次画了哪些字；系统分享换成假的
    await page.evaluate(() => {
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { (window.drawn ??= []).push(text); return draw.call(this, text, ...rest); };
      navigator.canShare = () => window.canShareNow !== false;
      navigator.share = async data => { window.shared = [data.files[0].name, data.files[0].type, data.files[0].size > 10000]; };
    });
    const picture = async change => {
      const old = await page.evaluate(() => { window.drawn = []; return document.getElementById('guidePicture')?.src ?? ''; });
      await change();
      for (let turn = 0; ; turn++) {
        if (await page.evaluate(before => { const image = document.getElementById('guidePicture'); return Boolean(image && image.src !== before && image.complete && image.naturalWidth === 1125); }, old)) break;
        assert.ok(turn < 100, '图片一直没画出来');
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return page.evaluate(() => window.drawn.join(' '));
    };
    await app.tab('daily');
    const first = await picture(() => page.tap('#tripGuideBtn'));
    for (const part of ['拜托你啦', '12月1日 – 5日', '每天来两次，喂这些', '早上来', '晚上来', '30', '15', '鸡肉猫粮', '在真空储粮桶']) assert.ok(first.includes(part), part + '：' + first);
    assert.ok(!first.includes('请注意'), '没填的不出现');
    const once = await picture(() => page.tap('[data-guide-visits="1"]'));
    assert.ok(once.includes('每天来一次，喂这些') && once.includes('45') && !once.includes('晚上来'), once);
    assert.ok(!(await picture(() => page.tap('[data-guide=places]'))).includes('真空储粮桶'), '关掉存放位置');
    const filled = await picture(() => (async () => { await page.tap('#guideNotesField [data-note-add]'); await page.type('#guideNotes', '水每天换'); })());
    assert.ok(filled.includes('请注意') && filled.includes('水每天换'));
    assert.equal(filled.split(' ').filter(text => text === '鸡肉猫粮').length, 1, '同一款粮只写一次');
    await page.tap('#sendGuideBtn');
    assert.deepEqual(await page.evaluate(() => window.shared), ['喂养说明.png', 'image/png', true]);
    await page.tap('#closeGuideBtn');
    await app.reload();
    await app.tab('daily');
    await page.tap('#tripGuideBtn');
    assert.deepEqual(await page.evaluate(() => [document.getElementById('guideNotes').value, document.querySelector('[data-guide=places]').checked, document.querySelector('[data-guide-visits="1"]').getAttribute('aria-pressed')]), ['水每天换', false, 'true'], '下次不用重填');
    await page.tap('#closeGuideBtn');

    // 寄养自己带粮：按每顿写，写一共多少，不写家里放哪儿
    await page.tap('#editTripBtn');
    await page.tap('[data-trip-place=carry]');
    await page.tap('#saveTripBtn');
    await app.toastGone();
    await page.evaluate(() => {
      window.drawn = [];
      const draw = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { window.drawn.push(text); return draw.call(this, text, ...rest); };
    });
    const board = await picture(() => page.tap('#tripGuideBtn'));
    for (const part of ['每天吃这些', '早餐', '午餐', '晚餐', '5 天一共约 225g']) assert.ok(board.includes(part), part + '：' + board);
    assert.ok(!board.includes('储粮桶'), board);
    assert.deepEqual(await page.evaluate(() => ['[data-guide=places]', '[data-guide-visits]'].map(css => Boolean(document.querySelector(css)))), [false, false]);
    await page.tap('#closeGuideBtn');

    // 有人上门、吃好几款：每次来喂的写在一起，名字后面就是份量
    await page.evaluate(() => new Promise(resolve => {
      const book = MeowPantry.state.settings.mealPlans;
      book.plans[0].meals[2].foods = [{ category: 'freeze', brand: '', name: '鸡肉冻干', amount: 10, unit: 'g', soaked: true }];
      book.trip.place = 'home';
      book.guide.visits = 2;
      MeowPantry.Storage.saveToStorage(false, () => { MeowPantry.UI.renderAll(); resolve(); });
    }));
    const both = await picture(() => page.tap('#tripGuideBtn'));
    assert.match(both, /早上来 .*鸡肉猫粮.* 30 .*晚上来 .*鸡肉冻干 .*加温水喂.* 10 /);
    assert.equal(both.split(' ').filter(text => ['猫粮', '冻干'].includes(text)).length, 0, '不用再写一遍是哪种：' + both);
  },

  async '照常喂不用记：第二天按餐单补上，罐头选是哪罐，删掉的不再补'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.addCan({ name: '先到期的罐', produced: '2026-09-01' });
    await app.addCan({ name: '晚到期的罐', produced: '2026-11-01' });
    await app.tab('daily');
    await app.openMealPlan();
    assert.ok(await page.evaluate(() => ['', '::after'].every(part => getComputedStyle(document.getElementById('autoFeedSwitch'), part).backgroundColor !== 'rgba(0, 0, 0, 0)')), '关着的开关也看得见');
    await page.tap('#autoFeedSwitch');
    await app.saveMealPlan();
    await app.toast('喂食餐单已保存');
    const auto = () => page.evaluate(() => MeowPantry.state.settings.mealPlans.auto);
    assert.deepEqual(await auto(), { from: '2026-12-02', done: '2026-12-01', asks: [], news: [] }, '从今天算起');
    await app.reload();
    assert.equal(await page.evaluate(() => MeowPantry.state.logs.length), 0, '以前的日子不动');

    // 当成前天就打开了：早餐自己记过，午餐猫粮、晚餐罐头没记
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage } = MeowPantry, book = state.settings.mealPlans, dry = state.items.find(item => item.category === 'dry');
      const food = { category: 'dry', brand: dry.brand, name: dry.name, amount: 25, unit: 'g', scoopGrams: 0, soaked: false };
      book.plans[0].meals = [{ slot: 'breakfast', foods: [food] }, { slot: 'lunch', foods: [food] }, { slot: 'dinner', foods: [{ category: 'can', brand: '', name: '', amount: 1, unit: 'piece', scoopGrams: 0, soaked: false }] }];
      book.days = [{ ...book.days[0], date: '2026-12-01' }];
      Object.assign(book.auto, { from: '2026-12-01', done: '2026-11-30' });
      state.logs = [{ id: 'log_1', date: '2026-12-01', fedAt: '2026-12-01T07:40', mealSlot: 'breakfast', category: 'dry', brand: dry.brand, name: dry.name, itemId: '', amount: '25g' }];
      Storage.saveToStorage(false, resolve);
    }));
    await app.reload();
    await app.tab('daily');
    const news = () => page.evaluate(() => document.querySelector('.meal-news span')?.textContent ?? '');
    assert.equal(await news(), '昨天午餐没记，已按餐单补上');
    // 有几份餐单时写明按哪份补的
    const named = await page.evaluate(() => {
      const { state, UI } = MeowPantry, [plan] = state.settings.mealPlans.plans;
      state.settings.mealPlans.plans.push({ ...plan, id: 'other', name: '罐头' });
      UI.renderDailyView();
      const said = document.querySelector('.meal-news span').textContent;
      state.settings.mealPlans.plans.pop();
      UI.renderDailyView();
      return [said, plan.name];
    });
    assert.equal(named[0], `昨天午餐没记，已按「${named[1]}」餐单补上`);
    assert.match(await app.todayMeal('breakfast'), /照常/, '今天过了时间的不催');
    await page.tap('#seeMealNewsBtn');
    const rows = () => page.evaluate(() => Array.from(document.querySelectorAll('#dailyFeedTimeline .daily-record'), row => row.innerText.replace(/\s+/g, ' ').trim()));
    const [breakfast, lunch, dinner, ...more] = await rows();
    assert.match(breakfast, /^25 ?g .*07:40/);
    assert.match(lunch, /^25 ?g .*按餐单补/);
    assert.match(dinner, /晚餐的罐头 还没选是哪一罐，没扣库存 选一罐/);
    assert.deepEqual(more, []);
    const stock = () => page.evaluate(() => MeowPantry.state.items.filter(item => item.quantity > 0).map(item => [item.name, item.quantity, Math.round((item.openRemainFraction || 0) * 100)]));
    const filled = await stock();
    assert.ok(filled.some(([name, , left]) => name === '鸡肉猫粮' && left > 0 && left < 100), '猫粮扣了：' + JSON.stringify(filled));

    // 选是哪一罐：扣那一罐，撤销后重新问
    await page.tap('[data-daily-ask=dinner]');
    await app.pickMealOption('晚到期的罐');
    await app.toast('已补上晚餐');
    assert.match((await rows())[2], /晚到期的罐/);
    assert.deepEqual((await stock()).find(([name]) => name === '晚到期的罐')[1], 2);
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.match((await rows())[2], /选一罐/);
    assert.deepEqual(await stock(), filled);
    await page.tap('[data-daily-ask=dinner]');
    await app.pickMealOption('这顿没喂罐头');
    assert.equal((await rows()).length, 2);
    await app.toastGone();

    // 删掉补的：库存退回，重新打开也不再补；看过的那行不再出现
    await page.evaluate(() => document.querySelectorAll('#dailyFeedTimeline [data-del-log]')[1].click());
    await page.tap('#confirmOkBtn');
    await app.toast('已删除记录并退回对应库存余量');
    await app.reload();
    await app.tab('daily');
    assert.equal(await news(), '');
    assert.equal(await page.evaluate(() => MeowPantry.state.logs.length), 1);
    assert.deepEqual([(await auto()).done, (await auto()).asks], ['2026-12-01', []]);

    // 几天都没选：选完一顿接着问下一顿，中途关掉就留着；一次撤销
    await page.evaluate(() => new Promise(resolve => {
      const { auto } = MeowPantry.state.settings.mealPlans, food = { category: 'can', brand: '', name: '', amount: 1, unit: 'piece', scoopGrams: 0, soaked: false };
      auto.asks = ['2026-11-29', '2026-11-30', '2026-12-01'].map(date => ({ date, slot: 'dinner', food }));
      MeowPantry.Storage.saveToStorage(false, () => { MeowPantry.App.selectLogDate('2026-12-01'); MeowPantry.UI.renderAll(); resolve(); });
    }));
    const cans = () => page.evaluate(() => MeowPantry.state.logs.filter(log => log.category === 'can').map(log => log.date + ' ' + log.name).sort());
    const title = () => page.evaluate(() => document.querySelector('#mealPickerBackdrop h3').textContent);
    const choose = async name => { await page.tap('.meal-picker-option', name); await page.tap('#confirmMealPickerBtn'); };
    const full = await stock();
    await page.tap('[data-daily-ask=dinner]');
    assert.equal(await title(), '12月1日晚餐喂的是哪一罐？');
    await choose('晚到期的罐');
    await page.waitFor('#mealPickerBackdrop h3', '11月29日晚餐喂的是哪一罐？');
    await choose('先到期的罐');
    await page.waitFor('#mealPickerBackdrop h3', '11月30日晚餐喂的是哪一罐？');
    await page.evaluate(() => MeowPantry.UI.closeMealPicker());
    await app.toast('已补上 2 顿');
    assert.deepEqual(await cans(), ['2026-11-29 先到期的罐', '2026-12-01 晚到期的罐']);
    assert.deepEqual((await auto()).asks.map(ask => ask.date), ['2026-11-30'], '没选的留着');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.deepEqual([await cans(), await stock(), (await auto()).asks.length], [[], full, 3]);
    await app.toastGone();
    await app.reload();
    await app.tab('daily');

    // 关掉以后不再补
    await app.openMealPlan();
    await page.tap('#autoFeedSwitch');
    await app.saveMealPlan();
    assert.equal(await auto(), undefined);
    assert.match(await app.todayMeal('breakfast'), /还没记/);
  },

  async '录入商品：换类别时照片和品牌的位置不跳'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.openAddForm('dry');
    const tops = [], categories = await page.evaluate(() => Array.from(document.querySelectorAll('#modalCatSelector [data-form-cat]'), button => button.dataset.formCat));
    assert.equal(categories.length, 7);
    for (const category of categories) {
      await page.tap(`#modalCatSelector [data-form-cat="${category}"]`);
      tops.push(await page.evaluate(() => ['.stock-form-photo', '#fieldBrand'].map(selector => Math.round(document.querySelector(selector).getBoundingClientRect().top - document.getElementById('modalCatSelector').getBoundingClientRect().top))));
    }
    assert.deepEqual(tops, tops.map(() => tops[0]));
  },

  async '零食冻干按粒、按根：先按品名猜，可以改；喂食、餐单和旧记录跟着变'(app) {
    const { page } = app;
    await app.clearSamples();
    const label = () => page.text('#stockUsageAmountLabel'), value = css => page.evaluate(selector => document.querySelector(selector).value, css);
    await app.openAddForm('freeze');
    await app.fillItem({ brand: '奖励牌', name: '羊奶猫草粒', subtype: '零食冻干', grams: '10', quantity: '4', produced: '2026-11-05' });
    assert.equal(await label(), '每袋含几粒');
    await page.type('#fieldName', '排毛棒');
    assert.equal(await label(), '每袋含几根', '没选过就跟着品名变');
    await page.type('#fieldUsagePerItem', '10');
    await page.choose('#fieldUsageUnit', '条');
    assert.deepEqual([await label(), await value('#fieldUsagePerItem')], ['每袋含几条', '10'], '换单位时数量还在');
    await page.type('#fieldName', '羊奶猫草粒');
    assert.equal(await label(), '每袋含几条', '自己选过就不再猜');
    await page.choose('#fieldUsageUnit', '粒');
    await app.saveItem();
    const saved = () => page.evaluate(() => { const { feedUsageUnit, feedUsagePerItem, openRemainFraction, quantity } = MeowPantry.state.items[0]; return [feedUsageUnit, feedUsagePerItem, openRemainFraction, quantity]; });
    assert.deepEqual((await saved()).slice(0, 2), ['粒', 10]);
    await app.openFeedFromCard();
    assert.equal(await value('#feedAmountInput'), '1粒');
    const chips = () => page.evaluate(() => Array.from(document.querySelectorAll('#feedPortionChips button'), chip => chip.checkVisibility() ? chip.textContent.trim() : '').filter(Boolean));
    assert.deepEqual(await chips(), ['半袋', '1袋', '1粒', '2粒'], '不给半粒');
    await page.tap('#feedPortionChips button', '2粒');
    assert.equal(await value('#feedAmountInput').then(text => text.replace(/（.*/, '')), '2粒');
    await page.tap('#feedPortionChips button', '1粒');
    await app.saveFeed();
    assert.equal((await saved())[2], 0.9);

    // 以前写死的「块」：没填过数量的按品名换，旧的「1块」沿用成「1粒」
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage } = MeowPantry;
      Object.assign(state.items[0], { feedUsageUnit: '块', feedUsagePerItem: null });
      delete state.items[0].feedUnitChosen;
      state.logs[0].amount = '1块';
      Storage.saveToStorage(false, resolve);
    }));
    await app.tab('pantry');
    await app.openFeedFromCard();
    assert.equal(await value('#feedAmountInput'), '1粒');
  },

  async '补记以前的不自动扣库存，点「回到今天」后重新勾上；自己关掉的不再勾'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry({ name: '补记猫粮' });
    const deduct = () => page.evaluate(() => document.getElementById('feedDeductStock').checked);
    const open = () => page.evaluate(() => MeowPantry.UI.openFeedModal(MeowPantry.state.items[0].id, MeowPantry.Utils.shiftDaysFromDate(MeowPantry.Utils.getFeedingDate(), -1)));
    const back = () => page.evaluate(() => Array.from(document.querySelectorAll('#feedModalBackdrop button')).find(button => button.textContent.includes('回到今天')).click());
    await open();
    assert.equal(await deduct(), false, '补记默认不扣');
    await back();
    assert.equal(await deduct(), true, '回到今天重新勾上');
    await page.evaluate(() => MeowPantry.UI.closeFeedModal());
    await page.waitGone('#feedForm');
    await open();
    await page.evaluate(() => { const box = document.getElementById('feedDeductStock'); box.click(); });
    assert.equal(await deduct(), true, '补记时可以自己打开');
    await page.evaluate(() => document.getElementById('feedDeductStock').click());
    await back();
    assert.equal(await deduct(), false, '自己关掉过就不再勾');
  },

  async '不知道一包几粒：只记录，换新包时减 1 包并数出每包几粒，下一包自动扣'(app) {
    const { page } = app;
    const chosen = fn => page.evaluate(fn);
    const today = await chosen(() => MeowPantry.Utils.getFeedingDate());
    await app.clearSamples();
    await app.addItem({ category: 'freeze', brand: '奖励牌', name: '羊奶猫草粒', subtype: '零食冻干', grams: '10', quantity: '4', produced: '2026-11-05' });
    const item = () => chosen(() => { const { quantity, isOpened, feedUsageUnit, feedUsagePerItem } = MeowPantry.state.items[0]; return [quantity, isOpened, feedUsageUnit, feedUsagePerItem]; });
    const box = () => chosen(() => ['#feedDeductLabel', '#feedSplitAutoInfo', '#feedSwapPackBtn'].map(css => document.querySelector(css)?.textContent ?? ''));
    await app.openFeedFromCard();
    assert.deepEqual(await box(), ['这次只记录，不扣库存', '吃完一袋时再扣库存', ''], '还没开封，不能换新包');
    assert.equal(await chosen(() => document.getElementById('feedDeductStock').checkVisibility()), false, '不放点不开的开关');
    await page.type('#feedAmountInput', '20');
    await app.saveFeed();
    assert.deepEqual((await item()).slice(0, 2), [4, true]);
    await app.openFeedFromCard();
    await page.type('#feedAmountInput', '26粒');
    await app.saveFeed();

    await app.openFeedFromCard();
    assert.deepEqual(await box(), ['这次只记录，不扣库存', '吃完这袋，点右边减 1 袋', '换新袋了 ›']);
    await page.type('#feedAmountInput', '5粒');
    await page.tap('#feedSwapPackBtn');
    assert.deepEqual([await page.text('#confirmTitle'), await page.text('#confirmMessage')], ['换新的一袋？', '上一袋算吃完了，在库 4袋变成 3袋']);
    assert.match(await page.text('#confirmModalBackdrop .date-sheet-switch'), /每袋记成约 46 粒.*上一袋一共喂了 46 粒/s);
    await page.tap('#confirmOkBtn');
    assert.deepEqual(await item(), [3, false, '粒', 46]);
    assert.deepEqual(await chosen(() => [document.getElementById('feedAmountInput').value, document.getElementById('feedDeductStock').checked, document.getElementById('feedAutoOpen').checked]), ['5粒', true, true], '填好的份量算在新的一袋上');
    await app.saveFeed();
    assert.deepEqual(await chosen(() => { const { quantity, isOpened, openedDate, openRemainFraction } = MeowPantry.state.items[0]; return [quantity, isOpened, openedDate, Math.round(openRemainFraction * 46)]; }), [3, true, today, 41]);

    // 同一天换的，上一袋的记录不算进来；关掉开关就只减库存
    await page.evaluate(() => new Promise(resolve => { MeowPantry.state.items[0].feedUsagePerItem = null; MeowPantry.Storage.saveToStorage(false, resolve); }));
    await app.tab('pantry');
    await app.openFeedFromCard();
    await page.tap('#feedSwapPackBtn');
    assert.match(await page.text('#confirmModalBackdrop .date-sheet-switch'), /约 5 粒/);
    await page.tap('#confirmToggle');
    await page.tap('#confirmOkBtn');
    assert.deepEqual(await item(), [2, false, '粒', null]);
  },

  async '编辑混合口味：名字可以改，以前的喂食记录跟着改；不能空着、不能同名'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan({ name: '猫咪果冻' });
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI, Domain } = MeowPantry, item = state.items[0];
      Object.assign(item, { unit: '盒', quantity: 3, isOpened: false, openedDate: '', openRemainFraction: 0, purchasePackaging: { count: 1, outerUnit: '箱', size: 6 }, flavors: [
        { id: 'cod', name: '鳕鱼蛋黄口末', perPack: 3, quantity: 2, openedDate: '2026-12-01', openRemainFraction: 0.5, palatability: 'love' }, { id: 'berry', name: '蓝莓蔓越莓口味', perPack: 3, quantity: 1 }
      ] });
      Domain.appendFeedingLog({ date: '2026-12-01', itemId: item.id, category: 'can', brand: item.brand, name: item.name, amount: '半盒', flavorId: 'cod', flavorName: '鳕鱼蛋黄口末' });
      Storage.saveToStorage(false, () => { UI.renderAll(); UI.openEditModal(item.id); resolve(); });
    }));
    const row = () => page.evaluate(() => { const element = document.querySelector('.flavor-row'); return [element.offsetHeight, element.scrollWidth <= element.clientWidth]; });
    assert.equal(await page.text('[data-flavor-id=cod] .flavor-stock-note'), '每箱 3 盒 已开封 50%');
    const before = await row();
    await page.tap('[data-flavor-id=cod] [data-flavor-name-display]');
    assert.deepEqual(await row(), before, '点开改名时高度不变');
    await page.type('[data-flavor-id=cod] [data-flavor-name]', '蓝莓蔓越莓口味');
    await page.tap('#saveItemBtn');
    await app.toast('两种口味不能同名');
    await page.type('[data-flavor-id=cod] [data-flavor-name]', '');
    await page.tap('#saveItemBtn');
    await app.toast('请填写口味名称');
    await page.type('[data-flavor-id=cod] [data-flavor-name]', '鳕鱼蛋黄口味');
    await page.tap('#saveItemBtn');
    await page.waitGone('#itemForm');
    assert.deepEqual(await page.evaluate(() => { const { items, logs } = MeowPantry.state, [cod] = items[0].flavors; return [cod.name, cod.quantity, cod.openRemainFraction, cod.palatability, logs[0].flavorName]; }),
      ['鳕鱼蛋黄口味', 2, 0.5, 'love', '鳕鱼蛋黄口味']);
  },

  async '选择 chip、筛选按钮每一处都一个样，横滑时不切边；药品自定义形态放在右边'(app) {
    const { page } = app;
    const chips = where => page.evaluate(place => {
      const shown = Array.from(document.querySelectorAll('.choice-chip')).filter(chip => chip.checkVisibility());
      const styles = new Set(shown.map(chip => {
        const { fontSize, fontWeight, backgroundColor, color, borderTopWidth, alignItems, display } = getComputedStyle(chip), on = chip.matches('[aria-pressed=true], .active, :has(> input:checked)');
        return [on, chip.classList.contains('choice-chip--add'), chip.offsetHeight, fontSize, fontWeight, backgroundColor, color, borderTopWidth, alignItems, display].join();
      }));
      const cut = shown.filter(({ parentElement: row, offsetTop, offsetHeight }) => /auto|scroll/.test(getComputedStyle(row).overflowX) && (row.clientHeight - offsetHeight < 3)).map(chip => chip.textContent);
      return { place, count: shown.length, styles: Array.from(styles), cut };
    }, where);
    const all = new Set();
    const check = async (where, least) => {
      const { count, styles, cut } = await chips(where);
      assert.ok(count >= least, where + ' 只有 ' + count + ' 个');
      assert.deepEqual(cut, [], where + '：行高不够，iPhone 会切掉底边');
      styles.forEach(style => all.add(style));
    };
    await app.clearSamples();
    await app.addDry({ name: '样式猫粮' });
    await app.addCan();
    await app.openAddForm('med');
    await page.choose('#fieldSubtype', '__custom__');
    assert.match(await app.missingFields(), /自定义形态/, '没写自定义形态时提示这一格');
    const boxes = await page.evaluate(() => ['fieldSubtype', 'fieldSubtypeCustom', 'fieldNetWeight', 'stockWeightPresets'].map(id => { const { left, top } = document.getElementById(id).getBoundingClientRect(); return [Math.round(left), Math.round(top)]; }));
    assert.ok(boxes[1][1] === boxes[0][1] && boxes[1][0] > boxes[0][0], '自定义形态和形态同一行，在右边');
    assert.ok(boxes[2][1] > boxes[0][1] && boxes[3][1] > boxes[2][1], '净含量在下一行，常用规格跟着它');
    await page.tap('#stockFormMore > summary');
    await check('录入药品', 10);
    await page.evaluate(() => MeowPantry.UI.closeItemModal());
    await page.waitGone('#itemForm');
    await app.openQuickFeed();
    await check('记喂食', 6);
    await app.feedKind('nursing');
    await page.tap('.feed-nursing-options .care-chip', '梳毛');
    await check('记护理', 10);
    assert.ok(all.size <= 3, '普通、选中、添加各只有一种样子：\n' + Array.from(all).join('\n'));
    await page.evaluate(() => MeowPantry.UI.closeFeedModal());

    // 筛选按钮：各页也是同一个样子（历史记录的用药、护理换了颜色，这里不选它们）
    const filters = new Set();
    const collect = async (where, scope) => {
      const { found, looks, cut } = await page.evaluate(css => {
        const shown = Array.from(document.querySelectorAll(css + ' .filter-chip')).filter(chip => chip.checkVisibility()), row = document.querySelector(css);
        return { found: shown.length, cut: row.clientHeight - 32 < 3, looks: shown.map(chip => {
          const { fontSize, fontWeight, backgroundColor, color, borderTopWidth, paddingLeft } = getComputedStyle(chip);
          return [chip.getAttribute('aria-pressed'), chip.offsetHeight, fontSize, fontWeight, backgroundColor, color, borderTopWidth, paddingLeft].join();
        }) };
      }, scope);
      assert.ok(found >= 2, where + ' 只有 ' + found + ' 个');
      assert.equal(cut, false, where + '：行高不够，iPhone 会切掉底边');
      looks.forEach(look => filters.add(look));
    };
    await app.tab('pantry');
    await collect('库存分类', '#categoryBar');
    await page.tap('#openStockHistoryBtn');
    await collect('库存流水', '#historyTypeFilterBar');
    await app.closeHistory();
    await app.openAddForm('dry');
    await page.tap('#stockFormMore > summary');
    await page.tap('#openEffectPickerBtn');
    await collect('功效分组', '#effectPickerTabs');
    await page.evaluate(() => MeowPantry.UI.closeItemModal());
    await page.waitGone('#itemForm');
    await app.tab('stats');
    await page.tap('#statsSubTabSwitch button', '品牌与偏好');
    await collect('品牌分类', '#brandScopeBar');
    assert.equal(filters.size, 2, '普通、选中各只有一种样子：\n' + Array.from(filters).join('\n'));
  },

  async '小包装的快捷份量：不给比一袋还重的克数，只有几克的按袋喂'(app) {
    const { page } = app;
    const chips = () => page.evaluate(() => Array.from(document.querySelectorAll('#feedPortionChips button'), chip => chip.checkVisibility() ? chip.textContent.trim() : '').filter(Boolean));
    const amount = () => page.evaluate(() => document.querySelector('#feedAmountInput').value);
    await app.clearSamples();
    await app.addItem({ category: 'freeze', brand: '流程牌', name: '小包冻干', subtype: '主食冻干', grams: '2', quantity: '11', produced: '2026-11-05' });
    await app.openFeedFromCard();
    assert.deepEqual([await amount(), await chips()], ['1袋', ['半袋', '1袋']]);
    assert.equal(await page.text('.feed-locked-copy small'), '冻干 · 2g/袋 · 余11袋');
    await page.tap('#feedPortionChips button', '半袋');
    await app.saveFeed();
    assert.deepEqual(await page.evaluate(() => { const { quantity, openRemainFraction } = MeowPantry.state.items[0]; return [quantity, openRemainFraction]; }), [11, 0.5]);
    for (const [grams, first, expected] of [[40, '15g', ['15g', '30g']], [100, '15g', ['15g', '30g', '50g']]]) {
      await page.evaluate(weight => new Promise(resolve => {
        const { state, Storage } = MeowPantry;
        Object.assign(state.items[0], { unit_net_weight_g: weight, isOpened: false, openedDate: '', openRemainFraction: 1 });
        state.logs.length = 0;
        Storage.saveToStorage(false, resolve);
      }), grams);
      await app.tab('pantry');
      await app.openFeedFromCard();
      assert.deepEqual([await amount(), await chips()], [first, expected]);
      await page.evaluate(() => MeowPantry.UI.closeFeedModal());
      await page.waitGone('#feedForm');
    }
  },

  async '编辑日期：反推生产日期只占一行，到期日期是算出来的就不另写说明'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addItem({ category: 'freeze', brand: '流程牌', name: '日期冻干', subtype: '主食冻干', grams: '2', quantity: '11', produced: '2025-09-11' });
    await page.evaluate(() => MeowPantry.UI.openEditModal(MeowPantry.state.items[0].id));
    const foot = () => page.evaluate(() => {
      const row = document.querySelector('.stock-form-date-foot'), hint = document.getElementById('dateCalcHint');
      return [hint.textContent, row.offsetHeight, row.scrollWidth <= row.clientWidth];
    });
    await page.tap('[data-preset-months="24"]');
    assert.deepEqual(await foot(), ['', 44, true]);
    await page.tap('#calcProdFromExpBtn');
    assert.deepEqual(await foot(), ['已算出生产日期', 44, true]);
  },

  async '录入更多信息：适口性不选就是没测，再点取消；功效没选时是虚线框'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.openAddForm('dry');
    await page.tap('#stockFormMore > summary');
    const chosen = () => page.evaluate(() => Array.from(document.querySelectorAll('#palatabilityGroup [aria-pressed=true]'), button => button.dataset.pal));
    assert.deepEqual([await page.evaluate(() => document.querySelectorAll('#palatabilityGroup button').length), await chosen()], [4, []]);
    await page.tap('[data-pal=ok]');
    assert.deepEqual(await chosen(), ['ok']);
    await page.tap('[data-pal=ok]');
    assert.deepEqual(await chosen(), [], '再点一次取消');
    const effects = () => page.evaluate(() => { const field = document.getElementById('stockEffectTagsField'); return [document.getElementById('stockEffectLabel').textContent, getComputedStyle(field).borderTopStyle]; });
    assert.deepEqual(await effects(), ['添加功效', 'dashed']);
    await page.tap('#openEffectPickerBtn');
    assert.deepEqual(await effects(), ['功效', 'solid']);
    await page.tap('[data-effect-pick="排毛"]');
    await page.tap('#openEffectPickerBtn');
    assert.deepEqual(await effects(), ['功效', 'solid']);
    await page.tap('#openEffectPickerBtn');
    await page.tap('[data-effect-pick="排毛"]');
    await page.tap('#openEffectPickerBtn');
    assert.deepEqual(await effects(), ['添加功效', 'dashed'], '取消到一个不剩又变回虚线');
  },

  async '凌晨 2 点前：餐单只在前一天，默认停在那天，到点自动换'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.addItem({ category: 'treat', brand: '奖励牌', name: '鱼片', grams: '30', quantity: '1', produced: '2026-11-01' });
    await app.tab('daily');
    await app.openMealPlan();
    await app.saveMealPlan();
    await app.toast('喂食餐单已保存');
    // 把钟拨到 12 月 3 日凌晨 1 点左右
    const shift = `(() => { const Before = Date; window.shiftClock = ${13 * 3600e3 - 30 * 60e3}; window.Date = class Date extends Before { constructor(...args) { super(...(args.length ? args : [Before.now() + window.shiftClock])); } static now() { return Before.now() + window.shiftClock; } }; })()`;
    const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: shift });
    try {
      await app.reload();
      await app.tab('daily');
      const look = () => page.evaluate(() => [MeowPantry.state.selectedLogDate, Boolean(document.querySelector('#dailyMealPlan')), document.querySelector('#dailyTotals .daily-card-title').textContent,
        document.querySelector('.daily-total-datetag')?.textContent ?? '', document.querySelector('.daily-dawn-copy')?.innerText.replace(/\s*\n\s*/g, '，') ?? '', Boolean(document.querySelector('[data-quick-feed-item]'))]);
      assert.deepEqual(await look(), ['2026-12-02', true, '今日合计', '算到凌晨 2 点', '', true], '还算 12 月 2 日');
      await page.tap('[data-daily-date="2026-12-03"]');
      assert.deepEqual(await look(), ['2026-12-03', false, '今日合计', '', '凌晨 2 点开门，现在喂的还算 12月2日的', false], '日历上的今天不放同一张餐单，也先收起快捷喂食');
      await page.tap('#seeFeedingDayBtn');
      assert.equal((await look())[0], '2026-12-02');
      // 到了 2 点自动换到新的一天
      await page.evaluate(() => { window.shiftClock += 2 * 3600e3; document.dispatchEvent(new Event('visibilitychange')); });
      assert.deepEqual(await look(), ['2026-12-03', true, '今日合计', '', '', true]);
      await page.tap('[data-daily-date="2026-12-02"]');
      assert.deepEqual((await look()).slice(1, 4), [false, '昨日合计', '12月2日 · 已结束']);
    } finally { await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier }); }
  },

  async '一勺多重：写一处，算着该吃完先问，吃完时倒推，能撤销'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    const card = () => page.evaluate(() => document.querySelector('.meal-scoop-card')?.innerText.replace(/\s+/g, ' ').trim() ?? '');
    const units = unit => page.evaluate(value => {
      for (let index = 0; index < document.querySelectorAll('.meal-plan-card .meal-unit select').length; index++) {
        const select = document.querySelectorAll('.meal-plan-card .meal-unit select')[index];
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, unit);
    assert.equal(await card(), '', '按克的没有这张卡片');
    await units('scoop');
    assert.match(await card(), /^一勺多重 鸡肉猫粮 先按这个算，吃完一袋会自动算准 约 ?g$/);
    assert.equal(await page.evaluate(() => document.querySelectorAll('.meal-scoop input').length), 1, '几顿只写一次');
    await units('g');
    assert.equal(await card(), '');
    await units('scoop');
    await app.saveMealPlan();
    await app.toast('喂食餐单已保存');
    const book = () => page.evaluate(() => MeowPantry.state.settings.mealPlans);
    assert.deepEqual((await book()).plans[0].meals.map(meal => [meal.foods[0].unit, meal.foods[0].scoopGrams]), [['scoop', 12], ['scoop', 12]]);

    // 开封 30 天，自己记了 59 顿、每顿 2 勺；left 是按 12 克算还剩多少
    const prepare = left => page.evaluate(rest => new Promise(resolve => {
      const { state, Storage, UI, Utils } = MeowPantry, item = state.items.find(entry => entry.category === 'dry'), opened = '2026-11-03', plans = state.settings.mealPlans;
      Object.assign(item, { quantity: 2, isOpened: true, openedDate: opened, openRemainFraction: rest });
      for (const meal of plans.plans[0].meals) Object.assign(meal.foods[0], { amount: 2, scoopGrams: 12 });
      Object.assign(plans.scoops[0], { grams: 12, measured: false, asked: undefined });
      const used = (1 - rest) / 59;
      state.logs = Array.from({ length: 59 }, (_, index) => ({
        id: 'log_scoop_' + index, date: Utils.shiftDaysFromDate(opened, Math.floor(index / 2)), mealSlot: index % 2 ? 'dinner' : 'breakfast', category: 'dry', brand: item.brand, name: item.name, itemId: item.id,
        amount: '24g', scoops: 2, deductedUnit: 0, deductedFrac: used, portionChange: { units: 0, fraction: used, revision: 'r' + index, before: { revision: '', opened: index > 0, openedDate: index ? opened : '', fraction: index ? 1 - used * index : 0 } }
      })).reverse();
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }), left);
    const stock = () => page.evaluate(() => { const item = MeowPantry.state.items.find(entry => entry.category === 'dry'); return [item.quantity, Boolean(item.isOpened), Math.round((item.openRemainFraction || 0) * 1000) / 1000]; });
    const scoop = async () => { const { scoops: [known], plans: [{ meals }] } = await book(); return [known.grams, known.measured, ...meals.map(meal => meal.foods[0].scoopGrams)]; };

    // 真的吃完了：1500 ÷ 118 ≈ 12.7
    await prepare(0.056);
    const finish = async () => {
      await page.evaluate(() => MeowPantry.UI.openLeftSheet(MeowPantry.state.items.find(entry => entry.category === 'dry')));
      await page.tap('[data-left="0"]');
      return page.evaluate(() => { const row = document.querySelector('.left-scoop'); return row && [row.innerText.replace(/\s+/g, ' ').trim(), row.querySelector('input').checked]; });
    };
    assert.deepEqual(await finish(), ['一勺改成约 12.7g 这袋喂了 118 勺，原来写的是 12g', true]);
    await page.tap('[data-left-finish=all]');
    assert.equal(await page.has('.left-scoop'), false, '一次核销好几袋时算不准');
    await page.tap('[data-left-finish=one]');
    await page.tap('#saveLeftBtn');
    await app.toast('一勺改成约 12.7g');
    assert.deepEqual([await stock(), await scoop()], [[1, false, 0], [12.7, true, 12.7, 12.7]]);
    await app.reload();
    await app.tab('daily');
    await app.openMealPlan();
    assert.match(await card(), /按上一袋算的/);
    await page.tap('#closeMealPlanBtn');

    // 记得太少、录入时就不是满的：不显示
    await prepare(0.056);
    await page.evaluate(() => { MeowPantry.state.logs.forEach((log, index) => { if (index > 20) log.auto = true; }); });
    assert.equal(await finish(), null);
    await page.evaluate(() => MeowPantry.UI.closeLeftSheet());
    await prepare(0.056);
    await page.evaluate(() => { MeowPantry.state.items.find(entry => entry.category === 'dry').openRemainFraction = 0.3; });
    assert.equal(await finish(), null);
    await page.evaluate(() => MeowPantry.UI.closeLeftSheet());

    // 按 12 克算只剩 15 克：先问；还有剩就不扣，撤销后还会再问
    await prepare(0.01);
    const slot = await page.evaluate(() => document.querySelector('[data-meal-card]').dataset.mealCard);
    const record = async () => {
      await app.viewMeal('dinner').catch(() => {});
      await page.tap('[data-meal-record]');
      if (await app.mealSheetOpen()) await app.saveMealSheet();
      await page.waitFor('#confirmTitle', '这袋猫粮吃完了吗');
    };
    assert.ok(slot);
    await record();
    await page.tap('#confirmCancelBtn');
    await app.toast('已记录');
    assert.deepEqual([await stock(), (await book()).scoops[0].asked.times], [[2, true, 0.01], 1]);
    assert.match(await app.dailyRow('鸡肉猫粮'), /2 ?勺/);
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.deepEqual([await stock(), (await book()).scoops[0].asked], [[2, true, 0.01], undefined]);
    await app.toastGone();
    await record();
    await page.tap('#confirmOkBtn');
    await app.toast('一勺改成约 12.5g');
    assert.deepEqual([await stock(), await scoop()], [[1, false, 0], [12.5, true, 12.5, 12.5]], '整顿都算在旧的一袋上');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.deepEqual([await stock(), await scoop()], [[2, true, 0.01], [12, false, 12, 12]]);
  },

  async '记录弹窗的列表：选口味看余量，喂完的不能选；品类、用药方式点一下就好'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addCan({ name: '什锦杯' });
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry, item = state.items.find(entry => entry.name === '什锦杯');
      Object.assign(item, { unit: '杯', quantity: 4, isOpened: false, openedDate: '', openRemainFraction: 0, purchasePackaging: { count: 1, outerUnit: '盒', size: 8 }, flavors: [
        { id: 'chicken', name: 'Chicken', perPack: 2, quantity: 0 }, { id: 'turkey', name: 'Turkey with Duck', perPack: 2, quantity: 1 },
        { id: 'lamb', name: 'Lamb', perPack: 2, quantity: 1, openedDate: '2026-12-02', openRemainFraction: 0.5 }, { id: 'game', name: 'Chicken & Game', perPack: 2, quantity: 2 }
      ] });
      Storage.saveToStorage(false, () => { UI.renderAll(); UI.openFeedModal(item.id); resolve(); });
    }));
    const text = css => page.evaluate(selector => Array.from(document.querySelectorAll(selector), row => [row.innerText.replace(/\s+/g, ' ').replace('✓', '').trim(), row.disabled]), css);
    const shown = () => page.evaluate(() => document.querySelector('#feedFlavorPickerText').innerText.replace(/\s+/g, ' ').trim());
    assert.equal(await shown(), '请选择口味', '不替用户选');
    // 没选就保存：打开列表，不保存
    await page.evaluate(() => document.getElementById('feedForm').requestSubmit());
    await app.toast('请选择实际喂食的口味');
    assert.equal(await page.evaluate(() => document.getElementById('feedFlavorPicker').open), true);
    assert.deepEqual(await text('#feedFlavorPicker .feed-choice-list button'), [['Lamb 已开封 余1/2杯', false], ['Turkey with Duck 余1杯', false], ['Chicken & Game 余2杯', false], ['Chicken 喂完了', true]]);
    await page.settle(); // 列表打开后还会滚动，停稳再点
    await page.tap('#feedFlavorPicker [data-choice=lamb]');
    assert.equal(await page.evaluate(() => document.getElementById('feedFlavorPicker').open), false);
    assert.equal(await shown(), 'Lamb 已开封 余1/2杯');
    await page.tap('#feedPortionChips button', '1/4杯');
    await app.saveFeed();
    assert.deepEqual(await page.evaluate(() => [MeowPantry.state.logs.length, MeowPantry.state.logs[0]?.flavorName]), [1, 'Lamb']);
    await app.toastGone();

    // 编辑时口味选错了能改，库存跟着换；只有一种能选时点不开
    const left = () => page.evaluate(() => MeowPantry.state.items.find(entry => entry.name === '什锦杯').flavors.map(({ quantity, openRemainFraction }) => [quantity, openRemainFraction || 0]));
    assert.deepEqual(await left(), [[0, 0], [1, 0], [1, 0.25], [2, 0]]);
    const edit = async () => { await page.evaluate(() => MeowPantry.UI.openEditFeedModal(MeowPantry.state.logs[0].id)); await page.settle(); };
    await edit();
    await page.tap('#feedFlavorPicker > summary');
    await page.settle();
    await page.tap('#feedFlavorPicker [data-choice=turkey]');
    await page.evaluate(() => document.getElementById('feedForm').requestSubmit());
    await app.toast('口味已改，库存也换过来了');
    assert.deepEqual(await left(), [[0, 0], [1, 0.75], [1, 0.5], [2, 0]]);
    assert.deepEqual(await page.evaluate(() => MeowPantry.state.logs.map(log => [log.flavorName, log.amount.slice(0, 4)])), [['Turkey with Duck', '1/4杯']]);
    await page.evaluate(() => { for (const flavor of MeowPantry.state.items.find(entry => entry.name === '什锦杯').flavors) if (flavor.id !== 'turkey') flavor.quantity = 0; });
    await edit();
    await page.tap('#feedFlavorPicker > summary');
    assert.equal(await page.evaluate(() => document.getElementById('feedFlavorPicker').open), false);
    await page.evaluate(() => MeowPantry.UI.closeFeedModal());
    await app.toastGone();

    // 没入库的商品：品类点开选
    await app.openQuickFeed();
    await page.tap('#feedStockPickerTrigger');
    await page.tap('.feed-stock-manual-option', '记录自制');
    await page.tap('#feedCategoryPicker > summary');
    assert.equal((await text('#feedCategoryPicker .feed-choice-list button')).some(([label]) => label === '药品'), false, '自制的没有药品');
    await page.tap('#feedCategoryPicker [data-choice=can]');
    assert.equal(await app.feedField('feedCategorySelect'), 'can');

    // 用药方式：没填用量时不选；点一下选好，再点一下不会取消
    await app.feedKind('medication');
    const mode = () => app.feedField('feedMedicationUsageMode');
    await page.tap('#feedUsageModeChoices [data-usage-mode=continuous]');
    assert.equal(await mode(), 'continuous');
    await page.tap('#feedUsageModeChoices [data-usage-mode=continuous]');
    assert.equal(await mode(), 'continuous');
    assert.match(await page.text('#feedUsageModeNote'), /分几天用/);
  },

  async '记护理：自定义的提醒日期选了就留住'(app) {
    await app.openQuickFeed();
    await app.feedKind('nursing');
    await app.page.tap('[data-nursing-reminder=custom]');
    await app.pickDate('feedCustomReminderDate', '2027-01-15');
    assert.equal(await app.page.evaluate(() => document.getElementById('feedCustomReminderDate').value), '2027-01-15');
    assert.match(await app.page.text('#feedReminderPreview'), /将在 2027-01-15 提醒/);
    assert.equal(await app.page.text('#feedCustomReminderDateText'), '2027-01-15');
  },

  async '记用药：选项都在一行，提醒日期没选时写着「选择日期」，不超出卡片'(app) {
    await app.openQuickFeed();
    await app.feedKind('medication');
    await app.page.tap('[data-medication-reminder=custom]');
    assert.equal(await app.page.text('#feedCustomReminderDateText'), '选择日期');
    const found = await app.page.evaluate(() => {
      const rows = id => new Set([...document.querySelectorAll(id + ' button')].map(button => Math.round(button.getBoundingClientRect().top))).size;
      const right = css => document.querySelector(css).getBoundingClientRect().right;
      return {
        rows: ['#feedMedicationOutcomeChoices', '#feedMedicationReminderChoices'].map(rows),
        over: right('#feedCustomReminderDateField .ios-date-wrap') - right('#medNextReminderBox'),
        inputOver: right('#feedCustomReminderDate') - right('#feedCustomReminderDateField .ios-date-wrap'),
        border: getComputedStyle(document.querySelector('[data-medication-reminder=custom]')).borderTopStyle
      };
    });
    assert.deepEqual(found.rows, [1, 1]);
    assert.ok(found.over <= 0.5 && found.inputOver <= 0.5, JSON.stringify(found));
    assert.equal(found.border, 'solid', '选中后不再是虚线');
    // 喂食、用药、营养品、护理的小标题同一种字
    const fonts = new Set();
    for (const kind of ['food', 'medication', 'supplement', 'nursing']) {
      await app.feedKind(kind);
      const seen = await app.page.evaluate(() => [...document.querySelectorAll('#feedForm :is(.feed-meal-label, .feed-card-title, #feedReminderTitle, #feedAmountLabel)')]
        .filter(label => label.offsetHeight).map(label => { const style = getComputedStyle(label); return [style.fontSize, style.fontWeight, style.color].join(' '); }));
      assert.ok(seen.length, kind);
      seen.forEach(font => fonts.add(font));
    }
    assert.equal(fonts.size, 1, [...fonts].join('；'));
  },

  async '记开封：手动选的日期不会被改回去'(app) {
    await app.clearSamples();
    await app.addDry();
    await app.cardMenu('toggle-open');
    await app.pickDate('confirmOpenDateInput', '2026-11-20');
    assert.match(await app.page.text('#confirmMessage'), /2026-11-20/);
    await app.confirm();
    await app.toast('2026-11-20');
    assert.equal(await app.page.evaluate(() => MeowPantry.state.items.find(item => item.name === '鸡肉猫粮').openedDate), '2026-11-20');
  },

  async '出门：算够不够，回来一次扣库存，能撤销，不留喂食记录'(app) {
    const { page } = app;
    const stock = () => page.evaluate(() => ['鸡肉猫粮', '三文鱼罐'].map(name => { const item = MeowPantry.state.items.find(entry => entry.name === name && !entry.sourceBatchId); return [item.quantity, Math.round((item.openRemainFraction || 0) * 1000) / 1000]; }));
    await app.clearSamples();
    await app.addDry();
    await app.addCan();
    await page.evaluate(() => new Promise(resolve => {
      const { state, Storage, UI } = MeowPantry, dry = state.items.find(item => item.name === '鸡肉猫粮');
      Object.assign(dry, { quantity: 1, unit_net_weight_g: 1000, isOpened: true, openedDate: '2026-11-20', openDaysLimit: 45, openRemainFraction: 0.5 });
      const food = (category, amount, unit, name = '', brand = '') => ({ category, brand, name, amount, unit, scoopGrams: 0, soaked: false });
      state.settings.mealPlans = { version: 1, enabled: true, plans: [{ id: 'a', name: '混合', meals: [
        { slot: 'breakfast', foods: [food('dry', 30, 'g', dry.name, dry.brand)] }, { slot: 'dinner', foods: [food('can', 1, 'piece')] }] }] };
      Storage.saveToStorage(false, () => { UI.renderAll(); resolve(); });
    }));
    const before = await stock();
    assert.deepEqual(before, [[1, 0.5], [3, 0]]);
    await app.tab('daily');

    // 5 天要 5 罐，家里只有 3 罐；吃对方的就不用算
    await page.tap('#leaveBtn');
    await app.pickDate('tripFrom', '2026-11-30');
    await app.pickDate('tripTo', '2026-12-04');
    assert.match(await page.text('#tripNeeds'), /猫粮大约要 150g ✓ 够，家里有 500g 湿粮大约要 5罐 还差 2罐/);
    await app.pickDate('tripTo', '2027-01-20');
    assert.match(await page.text('.trip-sheet'), /回家 1月20日/, '超过一周、跨年也能选');
    assert.equal(await page.evaluate(() => document.getElementById('tripTo').value), '2027-01-20');
    await app.pickDate('tripTo', '2026-12-04');
    await page.tap('[data-trip-place=host]');
    assert.match(await page.text('#tripNeeds'), /家里的库存不动/);
    await page.tap('[data-trip-place=home]');
    await page.tap('#saveTripBtn');
    await app.toast('路上小心');
    assert.match(await page.text('#dailyMealPlan'), /出门中 改日期 › 第 3 天 12月4日回家 2 ?天后回家 在家，有人上门喂 回来了/);
    assert.match(await page.text('#dailyTotals'), /出门，不比目标/);
    await app.reload();
    await app.tab('daily');
    assert.match(await page.text('#dailyMealPlan'), /出门中/, '重新打开还在出门');

    // 今天中午回来：3 顿早餐、2 顿晚餐；看预览不动库存
    await page.tap('#tripBackBtn');
    assert.match(await page.text('.trip-sheet'), /鸡肉猫粮 大概剩 41% · 410g.*三文鱼罐 在库还有 1罐/);
    assert.deepEqual(await stock(), before);
    await page.tap('#arriveBtn');
    await app.toast('欢迎回家，库存已对好');
    assert.deepEqual(await stock(), [[1, 0.41], [1, 0]]);
    assert.equal(await app.dailyRowCount(), 0, '不留喂食记录');
    assert.match(await app.todayMeal('breakfast'), /^早餐 出门$/, '已经在外面吃过的不催');
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.deepEqual(await stock(), before);
    assert.match(await page.text('#dailyMealPlan'), /出门中/);

    // 差得多：罐头直接填，开着的一袋接着用「还剩多少」改
    await page.tap('#tripBackBtn');
    await page.tap('[data-trip-food="0"] .seg button', '改一下');
    await page.tap('[data-trip-food="1"] .seg button', '改一下');
    await page.type('[data-trip-amount="1"]', '9');
    assert.match(await page.text('[data-trip-food="1"]'), /没这么多，家里有 3罐/);
    assert.equal(await page.evaluate(() => document.getElementById('arriveBtn').disabled), true);
    await page.type('[data-trip-amount="1"]', '1');
    await page.tap('#arriveBtn');
    await page.tap('[data-left="25"]');
    await page.tap('#saveLeftBtn');
    await app.toast('余量已改为 25%');
    assert.deepEqual(await stock(), [[1, 0.25], [2, 0]]);
    await app.reload();
    assert.deepEqual(await stock(), [[1, 0.25], [2, 0]]);
    await app.tab('pantry');
    const history = await app.stockHistory();
    assert.ok(history.includes('出门 11月30日–12月2日，按餐单算的'), history);
    await app.closeHistory();

    // 提前定好，再取消
    await app.tab('daily');
    await page.tap('#leaveBtn');
    await app.pickDate('tripFrom', '2026-12-05');
    await page.tap('#saveTripBtn');
    await app.toast('定好了，12月5日出发');
    assert.equal(await page.text('#leaveBtn'), '3天后');
    await page.tap('#leaveBtn');
    await page.tap('#closeTripBtn');
    await app.toast('已取消出门');
    assert.equal(await page.text('#leaveBtn'), '出门');
  },

  async '出门：当天就回来不算出门，今天的餐单和合计照常'(app) {
    const { page } = app;
    await app.clearSamples();
    await app.addDry();
    await app.tab('daily');
    await app.openMealPlan();
    await app.saveMealPlan();
    const stock = () => page.evaluate(() => MeowPantry.state.items.map(item => [item.quantity, item.openedRemaining])), unchanged = await stock();
    await page.tap('#leaveBtn');
    await page.tap('#saveTripBtn');
    await app.toast('路上小心');
    assert.match(await page.text('#dailyMealPlan'), /出门中/);
    await page.tap('#tripBackBtn');
    await app.toast('欢迎回家，今天照常记');
    assert.doesNotMatch(await page.text('#dailyTotals'), /不比目标/);
    assert.deepEqual(await stock(), unchanged);
    await app.undoFromToast();
    await app.toast('已撤销');
    assert.match(await page.text('#dailyMealPlan'), /出门中/);
    await page.tap('#tripBackBtn');
    await app.toast('欢迎回家，今天照常记');
    await app.reload();
    await app.tab('daily');
    assert.doesNotMatch(await page.text('#viewDaily'), /出门中|不比目标|✓ ?出门/);
    assert.deepEqual(await stock(), unchanged);
  },

  async '餐单：过期的只提醒，照样能记'(app) {
    await app.clearSamples();
    await app.addDry({ name: '过期猫粮', produced: '2022-01-01' });
    await app.addCan({ name: '过期的罐', produced: '2020-01-01' });
    await app.addCan({ name: '新鲜的罐' });
    await app.tab('daily');
    await app.openMealPlan();
    await app.page.tap('[data-plan-meal=breakfast] [data-meal-pick]');
    await app.pickMealOption('过期猫粮');
    assert.match(await app.planMeal('breakfast'), /过期猫粮 .*已过期 · 换一款/);
    await app.addPlanFood('dinner', '湿粮');
    await app.saveMealPlan();
    assert.match(await app.todayMeal('breakfast'), /早餐 已过期 .*过期猫粮 .*记早餐/);
    await app.recordMeal('breakfast');
    await app.toast('已记录早餐 · 1样，有已过期的');
    assert.match(await app.dailyRow('过期猫粮'), /25 ?g/);

    // 湿粮先挑没过期的，过期的排在最后，也能自己选
    assert.match(await app.todayMeal('dinner'), /新鲜的罐/);
    await app.adjustMeal('dinner');
    await app.page.tap('#mealRecordBackdrop [data-meal-pick]', '换一罐');
    assert.match(await app.page.text('.meal-picker-options'), /新鲜的罐.*过期的罐 已过期 · 在库/);
    await app.pickMealOption('过期的罐');
    await app.saveMealSheet();
    await app.toast('有已过期的');
    await app.undoFromToast();
    await app.toast('已撤销');
    await app.tab('pantry');
    await app.search('罐');
    await app.cardShows('过期的罐', '在库 3');
  },

  async '餐单：猫粮吃完换新的一款，备份里带着餐单'(app) {
    await app.clearSamples();
    await app.addDry({ grams: '20', quantity: '1' });
    await app.addDry({ name: '新猫粮' });
    await app.addItem({ category: 'freeze', brand: '流程牌', name: '主食冻干块', subtype: '主食冻干', grams: '100', quantity: '1', produced: '2026-11-01' });
    await app.addItem({ category: 'freeze', brand: '流程牌', name: '零食小鱼干', subtype: '零食冻干', grams: '40', quantity: '1', produced: '2026-11-01' });
    await app.tab('daily');
    await app.openMealPlan();
    await app.page.tap('[data-add-food=dinner]');
    assert.match(await app.page.text('.meal-picker-options'), /主食冻干块 主食冻干/);
    assert.doesNotMatch(await app.page.text('.meal-picker-options'), /流程牌/, '只有一个牌子时不写品牌');
    assert.doesNotMatch(await app.page.text('.meal-picker-options'), /零食小鱼干/, '零食不放进餐单');
    await app.page.tap('#closeMealPickerBtn');
    await app.page.tap('[data-plan-meal=breakfast] [data-meal-pick]');
    await app.pickMealOption('鸡肉猫粮');
    await app.page.type('[data-plan-meal=breakfast] .meal-stepper-value input', '20');
    await app.page.tap('[data-plan-meal=dinner] [data-meal-pick]');
    await app.pickMealOption('鸡肉猫粮');
    await app.saveMealPlan();
    await app.recordMeal('breakfast');
    await app.toast('已记录早餐');
    assert.equal(await app.page.has('#confirmTitle'), false, '正好吃完一袋时不再单独问');
    assert.match(await app.todayMeal('dinner'), /鸡肉猫粮.*吃完了.*换一款/);
    assert.equal(await app.page.has('[data-meal-record=dinner]'), false, '没有库存时先换一款');
    const height = await app.mealNoteHeight();
    await app.replaceMeal('dinner');
    await app.pickMealOption('新猫粮');
    await app.toast('餐单已换成新的这款');
    assert.match(await app.todayMeal('dinner'), /新猫粮/);
    assert.equal(await app.mealNoteHeight(), height, '缺货时和有货时一样高');

    await app.tab('settings');
    const zip = await app.backupZip();
    const saved = await app.page.text('#dailyFeedSettings');
    await app.page.tap('#settingsMealPlanBtn');
    await app.page.tap('[data-action=stop-meal-plan]');
    await app.confirm();
    await app.toast('已停用喂食餐单');
    await app.restoreZip(zip, 'replace');
    await app.tab('settings');
    assert.equal(await app.page.text('#dailyFeedSettings'), saved, '覆盖恢复后餐单回来');
    await app.reload();
    await app.tab('daily');
    assert.match(await app.todayMeal('dinner'), /新猫粮/);
  },

  async '备份：导出 ZIP、清空、撤销清空、从 ZIP 恢复'(app) {
    await app.clearSamples();
    await app.openAddForm();
    await app.fillItem({ brand: '流程牌', name: '鸡肉猫粮', grams: '1500', quantity: '2', price: '300', produced: '2026-11-01' });
    await app.attachItemPhoto();
    await app.saveItem();
    await app.addCan();
    await app.filterStatus('stock');
    await app.openFeedFromCard();
    await app.saveFeed();
    await app.tab('profile');
    await app.createCat({ name: '团子', birthDate: '2023-05-01' });
    await app.addWeight('4.2');
    await app.tab('daily');
    await app.openMealPlan();
    await app.saveMealPlan();
    await app.toast('喂食餐单已保存');
    const mealPlans = () => app.page.evaluate(() => MeowPantry.state.settings.mealPlans);
    const plans = await mealPlans();
    assert.equal(plans.enabled, true);
    // 以前的每日喂食量跟餐单一样：清空时清掉，撤销和从 ZIP 恢复时回来
    const pastGoals = () => app.page.evaluate(() => MeowPantry.state.settings.pastFeedGrams);
    const goals = [{ until: '2026-01-05', grams: { dry: 33, can: 80, freeze: 10 } }];
    await app.page.evaluate(past => new Promise(resolve => {
      MeowPantry.state.settings.pastFeedGrams = past;
      MeowPantry.Storage.saveToStorage(false, resolve);
    }), goals);

    const everything = async () => {
      await app.reload();
      const pages = {};
      for (const name of ['pantry', 'daily', 'stats', 'profile']) {
        await app.tab(name);
        pages[name] = await app.bodyText();
      }
      await app.tab('pantry');
      pages.photos = await app.page.evaluate(() => Array.from(document.querySelectorAll('[data-action=preview-img] img'))
        .filter(img => img.src.startsWith('blob:') && img.naturalWidth > 0).length);
      return pages;
    };
    // 备份前首页有备份提醒，备份后没有；先点「稍后」，下面才好比较其他内容。
    await app.tab('pantry');
    await app.page.tap('#dismissBackupBannerBtn');
    const before = await everything();
    assert.equal(before.photos, 1, '自己拍的照片应显示出来');

    await app.tab('settings');
    const zip = await app.backupZip();
    assert.ok(fs.statSync(zip).size > 1000);
    await app.clearAll();
    await app.tab('pantry');
    assert.equal(await app.statusCount('stock'), 0);
    await app.reload();
    assert.equal(await mealPlans(), undefined, '餐单也清空');
    assert.equal(await pastGoals(), undefined);

    await app.tab('settings');
    await app.undoOverwrite();
    await app.confirm();
    await app.toast('已撤销上次操作');
    assert.deepEqual(await everything(), before, '撤销清空后和清空前一样');
    assert.deepEqual(await mealPlans(), plans);
    assert.deepEqual(await pastGoals(), goals);

    await app.tab('settings');
    await app.clearAll();
    await app.restoreZip(zip, 'replace');
    await app.toast('恢复');
    assert.deepEqual(await everything(), before, '从 ZIP 恢复后和备份前一样');
    assert.deepEqual(await mealPlans(), plans);
    assert.deepEqual(await pastGoals(), goals);
  }
};

async function run() {
  const args = process.argv.slice(2);
  const directory = path.resolve(root, args.find(arg => arg.startsWith('--dir='))?.slice(6) || '.');
  const filter = args.find(arg => !arg.startsWith('--')) || '';
  // --shard=1/3：分成 3 组只跑第 1 组，GitHub 上几台机器同时跑
  const shardArg = args.find(arg => arg.startsWith('--shard='));
  const [, part, parts] = /^--shard=(\d+)\/(\d+)$/.exec(shardArg ?? '--shard=1/1') ?? [];
  assert.ok(Number(part) >= 1 && Number(part) <= Number(parts), '分组要写成 --shard=1/3');
  const names = Object.keys(flows).filter(name => name.includes(filter)).filter((_, index) => index % Number(parts) === Number(part) - 1);
  assert.ok(names.length, '没有名称包含「' + filter + '」的流程');
  const failures = [];
  await runParallel(names.map(name => async () => {
    const started = Date.now();
    const { page, close } = await launch({ directory, offlineCache: name.startsWith('断网') });
    try {
      await page.open();
      const app = createApp(page);
      if (!name.startsWith('第一次用')) await app.presetDaily();
      await flows[name](app);
      assert.deepEqual(page.errors, [], '页面里不能有未处理的错误');
      console.log(`ok    ${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s  ${name}`);
    } catch (error) {
      failures.push(name);
      const file = path.join(os.tmpdir(), 'meow-flow-failure-' + (Object.keys(flows).indexOf(name) + 1) + '.png');
      await page.screenshot().then(image => fs.writeFileSync(file, image)).catch(() => {});
      console.error(`FAIL  ${name}\n${error.message}\n页面错误：${JSON.stringify(page.errors)}\n当时的画面：${file}`);
    } finally {
      await close();
    }
  }));
  console.log(`\n${names.length - failures.length}/${names.length} 个流程通过`);
  if (failures.length) process.exitCode = 1;
}

run().catch(error => { console.error(error); process.exitCode = 1; }).then(() => process.exit());
