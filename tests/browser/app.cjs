'use strict';
// 「怎么操作喵喵粮仓」：选择器只写在这里。界面换实现时，按钮的位置或名字变了只改这个文件，
// flows.cjs 里的流程和期望结果不动。

const fs = require('node:fs');
const path = require('node:path');
const { poll, root } = require('./harness.cjs');

const samplePhoto = path.join(root, 'icon-192.png');

function createApp(page) {
  const app = {
    page,
    tab: name => page.tap(`[data-nav=${name}]`),
    /** 和手机上选日期一样：先发 input，再发 change。 */
    pickDate: (id, date) => page.evaluate((field, value) => {
      const input = document.getElementById(field);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
      for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
    }, id, date),
    // 整页可见文字；先等只显示几秒的「出入库流水」提示消失。
    async bodyText() {
      await page.waitGone('#pantryHistoryHint.is-visible');
      return page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    },
    toast: text => page.waitFor('#toastEl', text),
    toastGone: () => page.waitGone('#toastEl'),
    undoFromToast: () => page.tap('#toastEl button', '撤销'),
    async clearSamples() {
      await page.tap('#clearSamplesBtn');
      await page.waitGone('#clearSamplesBtn');
    },
    confirm: () => page.tap('#confirmOkBtn'),
    cancelConfirm: () => page.tap('#confirmCancelBtn'),
    waitConfirm: title => page.waitFor('#confirmTitle', title),
    confirmTitle: () => page.text('#confirmTitle'),
    reload: () => page.reload(),

    // ---- 粮仓库存 ----
    async openAddForm(category = 'dry') {
      await page.tap('#openAddModalBtn');
      await page.waitFor('#itemForm');
      if (category !== 'dry') await page.tap(`[data-form-cat=${category}]`);
    },
    async fillItem({ brand, name, subtype, grams, quantity, price, produced }) {
      if (brand !== undefined) await page.type('#fieldBrand', brand);
      if (name !== undefined) await page.type('#fieldName', name);
      if (subtype !== undefined) await page.choose('#fieldSubtype', await page.evaluate(label =>
        Array.from(document.querySelector('#fieldSubtype').options).find(option => option.text.includes(label)).value, subtype));
      if (grams !== undefined) await page.type('#fieldNetWeight', grams);
      if (quantity !== undefined) await page.type('#fieldQty', quantity);
      if (price !== undefined) await page.type('#fieldPrice', price);
      if (produced !== undefined) await page.choose('#fieldProdDate', produced);
    },
    submitItem: () => page.tap('#saveItemBtn'),
    // 每日喂食量：新用户没有，这里先设成大多数流程用的数；「第一次用」的流程不调用
    presetDaily: () => page.evaluate(() => new Promise(resolve => {
      MeowPantry.state.settings.dailyFeedGrams = { dry: 50, can: 80, freeze: 10 };
      MeowPantry.Storage.saveToStorage(true, resolve);
      MeowPantry.UI.renderAll();
    })),
    firstItemOpen: () => page.has('#firstItemBackdrop:not(.hidden-view)'),
    async saveItem() {
      const first = await page.evaluate(() => { const { items, stockHistory } = MeowPantry.state; return items.every(item => item.isSample) && stockHistory.every(entry => entry.isSample); });
      await app.submitItem();
      await page.waitGone('#itemForm');
      if (!first) return;
      await page.waitFor('#firstItemTitle');
      await page.tap('#saveFirstItemBtn', '知道了');
      await page.waitGone('#firstItemBackdrop');
    },
    async addItem({ category = 'dry', ...fields }) {
      await app.openAddForm(category);
      await app.fillItem(fields);
      await app.saveItem();
    },
    addDry: fields => app.addItem({ brand: '流程牌', name: '鸡肉猫粮', grams: '1500', quantity: '2', price: '300', produced: '2026-11-01', ...fields }),
    addCan: fields => app.addItem({ category: 'can', brand: '流程牌', name: '三文鱼罐', subtype: '罐头', grams: '85', quantity: '3', produced: '2026-10-01', ...fields }),
    closeItemForm: () => page.tap('#closeItemModalBtn'),
    itemFormOpen: () => page.has('#itemForm'),
    async packItems({ count, size }) {
      if (!(await page.evaluate(() => document.querySelector('#fieldPackagingEnabled').checked))) await page.tap('.purchase-packaging-toggle', '组合包装');
      await page.type('#fieldPackCount', count);
      await page.type('#fieldPackSize', size);
    },
    async mixFlavors(...names) {
      await page.tap('.purchase-packaging-toggle', '混合口味');
      for (const name of names) await page.tap(`[data-suggest-flavor=${name}]`);
    },
    shareFlavorsEvenly: () => page.tap('[data-flavor-distribute]'),
    flavorSummary: () => page.text('#flavorSummary'),
    itemField: id => page.evaluate(name => document.getElementById(name).value, id),
    leaveWithoutSaving: () => page.tap('#confirmCancelBtn', '放弃修改'),
    missingFields: () => page.text('#stockFormMissing'),
    async attachItemPhoto() {
      await page.upload('#fieldPhotoInput', [samplePhoto]);
      await poll(() => page.evaluate(() => document.querySelector('#formPhotoCount')?.innerText.includes('1/')), '照片加进表单');
    },
    // 一张商品卡片上的全部文字。
    cardText: name => page.evaluate(text => {
      const cards = Array.from(document.querySelectorAll('[data-action=card-menu]'))
        .map(button => button.closest('article, li') || button.parentElement.parentElement)
        .filter(card => card.checkVisibility() && card.innerText.includes(text));
      return cards.map(card => card.innerText.replace(/\s+/g, ' ').trim()).join('\n');
    }, name),
    async cardShows(name, ...expected) {
      let text = '';
      await poll(async () => {
        text = await app.cardText(name);
        return expected.every(part => text.includes(part));
      }, `「${name}」卡片显示 ${expected.join('、')}`, 5000).catch(error => {
        throw new Error(error.message + '\n实际：' + (text || '没有这张卡片'));
      });
    },
    openCardMenu: () => page.tap('[data-action=card-menu]', undefined, { index: 0 }),
    async cardMenu(action) {
      await app.openCardMenu();
      await page.tap(`[data-action=${action}]`);
    },
    statusCount: async name => Number(/\d+/.exec(await page.text({
      stock: '#statCardStock', expiring: '#statCardExpiring', expired: '#statCardExpired', redeemed: '#statCardEmpty' }[name]))[0]),
    filterStatus: name => page.tap({ stock: '#statCardStock', expiring: '#statCardExpiring',
      expired: '#statCardExpired', redeemed: '#statCardEmpty' }[name]),
    search: text => page.type('#searchInput', text),
    // 再点一次选中的「在库」，在库和归档的商品都显示
    showEverything: () => page.tap('[data-status-filter=in_stock]'),
    display: mode => page.tap(`[data-display-mode=${mode}]`),
    displayMode: () => page.evaluate(() => document.querySelector('[data-display-mode].active').dataset.displayMode),
    compactRow: name => page.text('.compact-stock-card', name),
    swipeCompactRow: name => page.swipe('.compact-row-main', -160, 0, name),
    swipeActionShown: () => page.has('.compact-stock-card.is-open .compact-swipe-action'),
    restock: () => page.tap('[data-action=restock-new]'),
    async stockHistory() {
      await page.tap('#openStockHistoryBtn');
      return page.text('#historyModalBackdrop');
    },
    filterHistory: async type => {
      await page.tap(`[data-hist-type=${type}]`);
      return page.text('#historyModalBackdrop');
    },
    closeHistory: () => page.tap('#closeHistoryModalBtn'),

    // ---- 喂食 ----
    openFeedFromCard: () => page.tap('[data-action=log-feed]'),
    async openQuickFeed() { await app.tab('daily'); await page.tap('#openQuickFeedBtn'); await page.waitFor('#feedForm'); },
    async feedKind(kind) { await page.tap('#feedTypeTrigger'); await page.tap(`[data-feed-kind=${kind}]`); },
    async pickFeedBatch(text) { await page.tap('#feedStockPickerTrigger'); await page.tap('#feedStockChoices button', text); },
    feedField: id => page.evaluate(name => document.getElementById(name).value, id),
    feedTitle: () => page.text('#feedModalTitle'),
    feedDeductText: () => page.evaluate(() => document.querySelector('#feedSplitAutoInfo').textContent),
    feedFormOpen: () => page.has('#feedForm'),
    feedUnit: unit => page.tap(`[data-feed-unit=${unit}]`),
    feedPortion: text => page.tap('[data-package-portion]', text, { exact: true }),
    feedAmount: value => page.type('#feedAmountInput', value),
    palatability: value => page.tap(`[data-feed-palatability=${value}]`),
    submitFeed: () => page.tap('#saveFeedBtn'),
    feedSaved: () => page.waitGone('#feedForm'),
    async saveFeed() {
      await app.submitFeed();
      await app.feedSaved();
    },
    swipeFeedClosed: () => page.swipe('#feedModalBackdrop .sheet-swipe-zone', 0, 260),
    dailyRow: name => page.text('.daily-record', name),
    dailyRowCount: () => page.evaluate(() => Array.from(document.querySelectorAll('.daily-record')).filter(n => n.checkVisibility()).length),
    dailyTotal: label => page.text('.daily-total-cell', label),
    openDailyMenu: () => page.tap('.daily-record-more', undefined, { index: 0 }),
    async dailyMenu(action) {
      await app.openDailyMenu();
      await page.tap(action === 'edit' ? '[data-edit-log]' : '[data-del-log]');
    },
    async openHistory(filter) {
      await app.tab('daily');
      await page.tap('#jumpToAllDatesBtn');
      if (filter) await page.tap(`[data-daily-history-filter=${filter}]`);
    },
    pickDay: date => page.tap(`[data-daily-date="${date}"]`),

    // ---- 喂食餐单 ----
    openMealPlan: () => page.tap('#dailyMealPlan :is(#setUpMealPlanBtn, #editMealPlanBtn)'),
    async saveMealPlan() {
      await page.tap('#saveMealPlanBtn');
      await page.waitGone('#mealPlanTitle');
    },
    async addMealPlan(kind) {
      await page.tap('#addMealPlanBtn');
      await page.tap(`[data-plan-kind=${kind}]`);
    },
    async addMeal(slot) {
      await page.tap('#addMealBtn');
      await page.tap(`[data-add-meal=${slot}]`);
    },
    async addPlanFood(slot, name) {
      await page.tap(`[data-add-food=${slot}]`);
      await app.pickMealOption(name);
    },
    async pickMealOption(name) {
      await page.tap('.meal-picker-option', name);
      await page.tap('#confirmMealPickerBtn');
      await page.waitGone('#mealPickerTitle');
    },
    planMeal: slot => page.text(`[data-plan-meal=${slot}]`),
    planTotal: async () => (await page.text('#mealPlanTotal')).replace(/^每天 /, ''),
    todayPlan: () => page.text('#dailyMealPlan'),
    // 大便签或小便签上的字
    todayMeal: slot => page.evaluate(name => document.querySelector(`[data-meal-row=${name}], [data-meal-card=${name}]`).innerText.replace(/\s+/g, ' ').trim(), slot),
    viewMeal: slot => page.tap(`[data-meal-row=${slot}]`),
    choosePlan: name => page.tap('#dailyMealPlan [data-meal-plan]', name, { exact: true }),
    recordMeal: slot => page.tap(`[data-meal-record=${slot}]`),
    replaceMeal: slot => page.tap(`[data-meal-replace=${slot}]`),
    mealNoteHeight: () => page.evaluate(() => document.querySelector('.meal-now').offsetHeight),
    fedMeals: () => page.evaluate(() => document.querySelectorAll('.meal-mini--fed').length),
    async adjustMeal(slot) {
      if (!await page.has(`[data-meal-card=${slot}]`)) await app.viewMeal(slot);
      await page.tap(`[data-meal-adjust=${slot}]`);
    },
    saveMealSheet: () => page.tap('#saveMealRecordBtn'),
    /** 「有变化」里点「这顿今天不喂」，选份量加到哪一顿（空的是今天少吃）。 */
    async skipMeal(slot, to) {
      await app.adjustMeal(slot);
      await page.tap('#skipMealBtn', '这顿今天不喂');
      if (to !== undefined) await page.tap(`[data-skip-to="${to}"]`);
      await app.saveMealSheet();
    },
    mealSheetOpen: () => page.has('#mealRecordTitle'),

    // ---- 喂养分析 ----
    async openStats(view) {
      await app.tab('stats');
      await page.tap(`[data-stats-subtab=${view}]`);
    },

    // ---- 猫咪档案 ----
    async createCat({ name, birthDate }) {
      await page.tap('[data-action=profile-create]');
      await page.type('[name=name]', name);
      if (birthDate) await page.choose('[name=birthDate]', birthDate);
      await page.tap('[type=submit]', '保存档案');
      await app.toast('猫咪档案已保存');
    },
    async openProfileEditor() {
      await app.tab('profile');
      await page.tap('[data-action=profile-menu]');
      await page.tap('[data-action=profile-edit]');
    },
    async passport() {
      await app.tab('profile');
      await page.tap('[data-action=profile-menu]');
      await page.tap('[data-action=profile-theme][data-theme=passport]');
      await page.waitFor('.growth-passport-book');
    },
    async addWeight(kilograms, date) {
      await page.tap('[data-action=weight-add]');
      if (date) await page.choose('[name=date]', date);
      await page.type('[name=weightKg]', kilograms);
      await page.tap('[type=submit]', '保存体重');
      await app.toast('体重记录已保存');
    },
    async catPhoto() {
      await page.upload('#catPhotoInput', [samplePhoto]);
      await page.waitFor('.profile-photo-picture img');
    },
    async insurancePhoto() {
      if (!await page.has('.insurance-photo-row')) await page.tap('.profile-insurance-editor > summary');
      const count = () => page.evaluate(() => document.querySelectorAll('.insurance-photo-tile img').length);
      const before = await count();
      await page.upload('#insurancePhotoInput', [samplePhoto]);
      await poll(async () => await count() === before + 1, '保险照片加进表单');
    },
    async saveProfile() {
      await page.tap('.profile-save-button');
      await app.toast('猫咪档案已保存');
    },
    profileMode: () => page.evaluate(() => document.querySelector('#viewProfile').dataset.profileMode),
    // 等浏览器真正返回，再等页面处理完。
    systemBack: () => page.evaluate(() => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('没有收到系统返回')), 5000);
      addEventListener('popstate', () => { clearTimeout(timer); setTimeout(resolve, 100); }, { once: true });
      history.back();
    })),
    async addMedical({ type, title, hospital, cost, followUp }) {
      await page.tap('[data-action=medical-add]', '记就医');
      await page.choose('[name=visitType]', await page.evaluate(label =>
        Array.from(document.querySelector('[name=visitType]').options).find(option => option.text.includes(label)).value, type));
      await page.type('[name=title]', title);
      await page.type('[name=hospital]', hospital);
      if (cost) await page.type('[name=totalCost]', cost);
      if (followUp) await page.choose('[name=followUpDate]', followUp);
      await page.tap('.medical-save');
      await app.toast('就医记录已保存');
    },
    async medicalPhotos(count) {
      const loaded = () => page.evaluate(() => document.querySelectorAll('#medicalForm .medical-attachment-thumbnail').length);
      const before = await loaded();
      await page.upload('[data-medical-file=photo]', Array(count).fill(samplePhoto));
      await poll(async () => await loaded() === before + count, '就医照片加进表单');
    },
    async saveMedical() {
      await page.tap('.medical-save');
      await app.toast('就医记录已保存');
    },
    async openMedical(title) {
      await app.tab('profile');
      await page.tap('[data-action=medical-history]');
      await page.tap('.medical-timeline [data-action=medical-detail]', title);
    },
    openMedicalGroups: () => page.evaluate(() => {
      document.querySelectorAll('#medicalForm details').forEach(group => { group.open = true; });
    }),
    leaveMedical: () => page.tap('[data-action=medical-back-history]'),

    // ---- 设置和备份 ----
    warnDays: days => page.tap(`[data-warn-days="${days}"]`),
    currency: code => page.tap(`[data-def-currency=${code}]`),
    async dailyFeed(field, grams) {
      await page.type({ dry: '#dailyFeedDry', can: '#dailyFeedCan', freeze: '#dailyFeedFreeze' }[field], grams);
      await page.evaluate(() => document.activeElement.blur());
      await page.settle();
    },
    settings: () => page.evaluate(() => ({
      warnDays: document.querySelector('[data-warn-days][aria-pressed=true]')?.innerText,
      currency: document.querySelector('[data-def-currency][aria-pressed=true]')?.innerText,
      dry: document.querySelector('#dailyFeedDry').value,
      can: document.querySelector('#dailyFeedCan').value,
      freeze: document.querySelector('#dailyFeedFreeze').value
    })),
    // 等文件下载完，返回本机路径。
    async downloaded(pattern) {
      const name = await poll(() => fs.readdirSync(page.downloads).find(file => pattern.test(file)), '下载 ' + pattern);
      return path.join(page.downloads, name);
    },
    async exportZip() {
      await page.tap('#settingsZipBackupBtn');
      const file = await app.downloaded(/\.zip$/);
      await app.waitConfirm('备份文件存好了吗');
      return file;
    },
    async backupZip() {
      const file = await app.exportZip();
      await app.confirm();
      return file;
    },
    warnImpact: () => page.text('#warnImpactLine'),
    async restoreZip(file, mode) {
      await page.upload('#importJsonInput', [file]);
      await page.waitFor('#confirmTitle', '导入备份恢复');
      await page.tap(`[name=confirmRestoreMode][value=${mode}]`);
      await app.confirm();
      await page.waitGone('#confirmModalBackdrop');
      await page.waitGone('#restoreProgressBackdrop');
    },
    async clearAll() {
      await page.tap('#clearAllDataBtn');
      await page.waitFor('#confirmTitle', '清空全部本地数据');
      await app.confirm();
      await app.toast('本地数据已清空');
    },
    undoOverwrite: () => page.tap('#undoOverwriteBtn')
  };
  return app;
}

module.exports = { createApp };
