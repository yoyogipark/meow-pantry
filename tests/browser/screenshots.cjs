'use strict';
// 界面截图存档和对比。固定数据来自 fixtures/pantry-backup.zip，通过界面上的「导入与恢复」载入。
//   npm run shots:save                 存一份基准图到 tests/browser/baseline/（不进 Git）
//   npm run shots:compare              重新截图，和基准图逐像素比较，差异图放进临时目录
//   加 -- --dir=dist                   截其他目录里的构建结果
//   加 -- --only=粮仓                  只处理名称里包含这几个字的画面
// 字体渲染和电脑有关，基准图只能和同一台电脑上的截图比。

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, root, runParallel } = require('./harness.cjs');
const { createApp } = require('./app.cjs');

const baseline = path.join(__dirname, 'baseline');
const fixture = path.join(__dirname, 'fixtures/pantry-backup.zip');
const width = 393;
const height = 852;

// 载入数据之前的画面。
const emptyScreens = {
  '首次打开-示例数据': async () => {},
  '空-粮仓库存': app => app.clearSamples(),
  '空-每日记录': app => app.tab('daily'),
  '空-喂养分析': app => app.tab('stats'),
  '空-猫咪档案': app => app.tab('profile'),
  '空-设置': app => app.tab('settings')
};

// 每个画面都从重新打开的页面开始，互不影响；只打开，不保存。
const screens = {
  '粮仓-详细': async () => {},
  '粮仓-极简': app => app.display('compact'),
  '粮仓-极简左滑': async app => { await app.display('compact'); await app.swipeCompactRow('金枪鱼主食罐'); },
  '粮仓-临期': app => app.filterStatus('expiring'),
  '粮仓-已过期': app => app.filterStatus('expired'),
  '粮仓-已核销': app => app.filterStatus('redeemed'),
  '粮仓-搜不到': app => app.search('没有这个商品'),
  '粮仓-更多菜单': app => app.openCardMenu(),
  '粮仓-全部商品': app => app.showEverything(),
  '粮仓-日用品': app => app.page.tap('[data-cat=supplies]'),
  '粮仓-适口性提示': app => app.page.tap('[data-compact-tip]'),
  '粮仓-每页数量': app => app.page.tap('#pageSizeBtn'),
  '粮仓-批次详情': async app => { await app.display('compact'); await app.page.tap('[data-compact-detail]', '金枪鱼主食罐'); },
  '粮仓-极简全部': async app => { await app.showEverything(); await app.display('compact'); },
  '粮仓-极简已核销': async app => { await app.filterStatus('redeemed'); await app.display('compact'); },
  '粮仓-极简核销记录': async app => { await app.filterStatus('redeemed'); await app.display('compact'); await app.page.tap('[data-redeemed-detail]'); },
  '粮仓-查看照片': async app => { await app.search('北岸'); await app.page.tap('[data-action=preview-img]'); },
  '粮仓-库存流水': app => app.page.tap('#openStockHistoryBtn'),
  '粮仓-选每页条数': async app => { await app.showEverything(); await app.page.tap('#pageSizeBtn'); },
  '流水-只看入库': async app => { await app.page.tap('#openStockHistoryBtn'); await app.page.tap('[data-hist-type=in]'); },
  '流水-搜不到': async app => { await app.page.tap('#openStockHistoryBtn'); await app.page.type('#historySearchInput', '没有这个'); },
  '流水-单件商品': async app => { await app.search('金枪鱼'); await app.page.tap('[data-action=item-history]'); },
  '录入-猫粮': app => app.openAddForm(),
  '录入-湿粮': app => app.openAddForm('can'),
  '录入-药品': app => app.openAddForm('med'),
  '录入-日用品': app => app.openAddForm('supplies'),
  '录入-必填没填': async app => { await app.openAddForm(); await app.submitItem(); },
  '录入-放弃修改': async app => { await app.openAddForm(); await app.fillItem({ brand: '写了一半' }); await app.closeItemForm(); },
  '编辑-有照片': async app => { await app.search('北岸'); await app.cardMenu('edit'); },
  '录入-冻干粉末': async app => { await app.openAddForm('freeze'); await app.fillItem({ subtype: '冻干粉末' }); await app.page.tap('#fieldUsagePerItem'); },
  '录入-营养品膏剂': async app => { await app.openAddForm('supp'); await app.fillItem({ subtype: '膏剂', grams: '60' }); await app.page.tap('#stockUsageSummary'); },
  '录入-自定义药品': async app => { await app.openAddForm('med'); await app.fillItem({ subtype: '自定义' }); },
  '录入-组合包装': async app => { await app.openAddForm('can'); await app.page.tap('.purchase-packaging-toggle', '组合包装'); await app.fillItem({ price: '96' }); },
  '录入-混合口味': async app => {
    await app.openAddForm('can');
    await app.page.tap('.purchase-packaging-toggle', '组合包装');
    await app.page.type('#fieldPackSize', '8');
    await app.page.tap('.purchase-packaging-toggle', '混合口味');
    await app.page.tap('[data-suggest-flavor=鸡肉]');
    await app.page.tap('[data-suggest-flavor=三文鱼]');
    await app.page.tap('#addFlavorBtn');
    await app.page.tap('[data-flavor-distribute]');
  },
  '录入-组合包装两盒': async app => { await app.openAddForm('can'); await app.page.tap('.purchase-packaging-toggle', '组合包装'); await app.page.type('#fieldPackCount', '2'); },
  '录入-生产日期推算': async app => { await app.openAddForm(); await app.fillItem({ produced: '2026-11-01' }); await app.page.tap('[data-preset-months="12"]'); },
  '录入-湿粮餐盒组合包装': async app => { await app.openAddForm(); await app.page.tap('[data-form-cat=can]'); await app.page.choose('#fieldSubtype', '餐盒'); await app.page.tap('#fieldPackagingEnabled'); },
  '录入-冻干规格': async app => { await app.openAddForm(); await app.page.tap('[data-form-cat=freeze]'); },
  '录入-药品滴剂': async app => { await app.openAddForm(); await app.page.tap('[data-form-cat=med]'); await app.page.choose('#fieldSubtype', '滴剂/液体'); },
  '录入-到期日期推算': async app => { await app.openAddForm(); await app.page.tap('[data-stock-date=expiry]'); await app.page.choose('#fieldExpDate', '2026-12-20'); await app.page.tap('[data-preset-months="18"]'); },
  '录入-更多信息': async app => { await app.openAddForm(); await app.page.tap('#stockFormMore > summary'); await app.page.tap('[data-pal=love]'); await app.page.type('#fieldLocation', '储物柜'); },
  '录入-选功效': async app => {
    await app.openAddForm('supp');
    await app.page.tap('#stockFormMore > summary');
    await app.page.tap('#openEffectPickerBtn');
    await app.page.tap('[data-effect-pick=补水]');
    await app.page.tap('[data-effect-pick=美毛]');
    await app.page.tap('[data-effect-new]');
  },
  '录入-营养品接受度': async app => { await app.openAddForm('supp'); await app.page.tap('#stockFormMore > summary'); await app.page.tap('[data-pal=coax]'); },
  '录入-用药反应': async app => { await app.openAddForm('med'); await app.page.tap('#stockFormMore > summary'); await app.page.tap('[data-pal=meh]'); },
  '录入-日用品更多': async app => { await app.openAddForm('supplies'); await app.page.tap('#stockFormMore > summary'); await app.page.tap('#stockFormMore [data-note-add]'); await app.page.type('#fieldNotes', '粉尘少'); },
  '录入-有照片': async app => { await app.openAddForm(); await app.attachItemPhoto(); await app.toastGone(); },
  '编辑-已开封': async app => { await app.search('鸡肉全期'); await app.cardMenu('edit'); await app.page.tap('#fieldOpenLimit'); },
  '编辑-旧猫条': async app => { await app.search('吞拿鱼'); await app.cardMenu('edit'); await app.page.tap('#fieldUsagePerItem'); },
  '编辑-改单位': async app => { await app.search('吞拿鱼'); await app.cardMenu('edit'); await app.page.choose('#fieldUnit', '支'); await app.page.tap('#fieldPrice'); },
  '编辑-日用品': async app => { await app.page.tap('[data-cat=supplies]'); await app.cardMenu('edit'); await app.page.tap('#stockFormMore > summary'); },
  '编辑-最下面': async app => { await app.search('外用滴剂'); await app.cardMenu('edit'); await app.page.tap('#stockFormMore > summary'); await app.page.tap('#fieldBatch'); },
  '复购-带入资料': async app => { await app.search('金枪鱼'); await app.cardMenu('edit'); await app.page.tap('#cloneBatchFromEditBtn'); await app.toastGone(); },
  '弹窗-确认核销': async app => { await app.search('猫条'); await app.cardMenu('mark-empty'); },
  '弹窗-删除商品': async app => { await app.search('猫条'); await app.cardMenu('delete'); },
  '弹窗-核销并补记': async app => {
    // 开封的罐头用「还剩多少」，这里要没开封的；只改画面，不保存，免得影响后面的截图
    await app.page.evaluate(() => {
      Object.assign(MeowPantry.state.items.find(item => item.name === '金枪鱼主食罐'), { isOpened: false, openedDate: '', openRemainFraction: 0 });
      MeowPantry.UI.renderAll();
    });
    await app.search('金枪鱼');
    await app.cardMenu('mark-empty');
    await app.page.tap('#confirmExtraLabel');
  },
  '弹窗-还剩多少': async app => { await app.search('鸡肉全期'); await app.cardMenu('change-left'); await app.page.tap('[data-left="50"]'); },
  '弹窗-吃完了': async app => { await app.search('金枪鱼'); await app.cardMenu('change-left'); await app.page.tap('[data-left="0"]'); await app.page.tap('#leftLogMeal'); },
  '弹窗-记开封': async app => { await app.search('冻干'); await app.cardMenu('toggle-open'); await app.page.tap('[data-open-date-offset="-7"]'); },
  '弹窗-核销药品': async app => { await app.search('外用滴剂'); await app.cardMenu('mark-empty'); },
  '喂食-已开封': async app => { await app.search('金枪鱼'); await app.openFeedFromCard(); },
  '喂食-未开封': async app => { await app.search('冻干'); await app.openFeedFromCard(); },
  '喂食-超过目标': async app => { await app.search('金枪鱼'); await app.openFeedFromCard(); await app.feedPortion('1罐'); await app.submitFeed(); },
  '喂食-选批次': async app => { await app.openQuickFeed(); await app.page.tap('#feedStockPickerTrigger'); },
  '喂食-搜索批次': async app => { await app.openQuickFeed(); await app.page.tap('#feedStockPickerTrigger'); await app.page.type('#feedStockSearch', '冻干'); },
  '喂食-未入库': async app => { await app.openQuickFeed(); await app.page.tap('#feedStockPickerTrigger'); await app.page.tap('.feed-stock-manual-option', '未入库商品'); },
  '喂食-自制': async app => { await app.openQuickFeed(); await app.page.tap('#feedStockPickerTrigger'); await app.page.tap('.feed-stock-manual-option', '自制'); },
  '喂食-按克': async app => { await app.search('金枪鱼'); await app.openFeedFromCard(); await app.feedUnit('g'); },
  '喂食-不扣库存': async app => { await app.search('金枪鱼'); await app.openFeedFromCard(); await app.page.tap('#feedDeductLabel'); },
  '喂食-单位不对': async app => { await app.search('金枪鱼'); await app.openFeedFromCard(); await app.feedAmount('3瓢'); await app.submitFeed(); },
  '喂食-用完再开': async app => { await app.search('鸡肉全期'); await app.openFeedFromCard(); await app.feedAmount('1450'); },
  '喂食-选餐次': async app => { await app.openQuickFeed(); await app.page.tap('#feedMealPicker > summary'); },
  '喂食-换类型': async app => { await app.openQuickFeed(); await app.page.tap('#feedTypeTrigger'); },
  '喂食-补记': async app => { await app.tab('daily'); await app.pickDay('2026-12-01'); await app.page.tap('#openQuickFeedBtn'); },
  '喂食-凌晨': async app => { await app.openQuickFeed(); await app.page.choose('#feedActualTime', '2026-12-02T01:20'); await app.page.tap('#feedAttributionChange'); },
  '用药-选批次': async app => { await app.openQuickFeed(); await app.feedKind('medication'); await app.page.tap('#feedStockPickerTrigger'); },
  '用药-自定义提醒': async app => { await app.search('外用滴剂'); await app.openFeedFromCard(); await app.page.tap('[data-outcome=coaxed]'); await app.page.tap('[data-medication-reminder="90"]'); },
  '营养品-从库存': async app => { await app.search('益生菌'); await app.openFeedFromCard(); },
  '护理-多选': async app => { await app.openQuickFeed(); await app.feedKind('nursing'); for (const name of ['梳毛', '剪指甲', '其他']) await app.page.tap('.feed-nursing-options .care-chip', name); await app.page.type('#feedNursingOther', '擦脚'); },
  '每日-今天': app => app.tab('daily'),
  '每日-昨天': async app => { await app.tab('daily'); await app.pickDay('2026-12-01'); },
  '每日-更多菜单': async app => { await app.tab('daily'); await app.openDailyMenu(); },
  '每日-编辑记录': async app => { await app.tab('daily'); await app.dailyMenu('edit'); },
  '每日-删除记录': async app => { await app.tab('daily'); await app.dailyMenu('delete'); },
  '每日-编辑喂食': async app => { await app.tab('daily'); await app.pickDay('2026-12-01'); await app.dailyMenu('edit'); },
  '每日-提醒展开': async app => { await app.tab('daily'); await app.page.tap('.daily-care-reminder-summary'); },
  '每日-上一周': async app => { await app.tab('daily'); await app.page.tap('#dailyPrevWeek'); },
  '每日-没有记录': async app => { await app.tab('daily'); await app.page.tap('#dailyPrevWeek'); await app.page.tap('#dailyPrevWeek'); },
  '每日-全部历史': app => app.openHistory(),
  '每日-历史喂食': app => app.openHistory('food'),
  '每日-历史用药': app => app.openHistory('medication'),
  '每日-历史护理': app => app.openHistory('nursing'),
  '分析-消耗与到期': app => app.tab('stats'),
  '分析-适口性档案': app => app.openStats('pal'),
  '分析-品牌与偏好': app => app.openStats('brand'),
  '分析-展开全部': async app => {
    await app.tab('stats');
    await app.page.tap('[data-effect-reserve="肠胃"]');
    await app.page.tap('.feeding-timeline > summary');
  },
  '分析-适口性营养品': async app => { await app.openStats('pal'); await app.page.tap('[data-pal-group=supp]'); },
  '分析-适口性筛选': async app => { await app.openStats('pal'); await app.page.tap('[data-tier-tab=love]'); },
  '分析-品牌展开': async app => {
    await app.openStats('brand');
    await app.page.tap('[data-brand-toggle="小鱼罐头"]');
  },
  '分析-品牌按在库排序': async app => { await app.openStats('brand'); await app.page.tap('#brandSortBtn'); },
  '分析-品牌日元': async app => { await app.openStats('brand'); await app.page.tap('[data-brand-currency=JPY]'); },
  '分析-品牌只看药品': async app => { await app.openStats('brand'); await app.page.tap('[data-brand-scope=med]'); },
  '分析-丢弃过期': async app => {
    await app.tab('stats');
    await app.page.tap('[data-discard-item]');
  },
  '档案-首页': app => app.tab('profile'),
  '档案-编辑': app => app.openProfileEditor(),
  '档案-创建': async app => { await app.tab('settings'); await app.clearAll(); await app.tab('profile'); await app.page.tap('[data-action=profile-create]'); },
  '档案-菜单': async app => { await app.tab('profile'); await app.page.tap('[data-action=profile-menu]'); },
  '档案-近3个月': async app => { await app.tab('profile'); await app.page.tap('[data-range=m3]'); },
  '档案-编辑展开': async app => {
    await app.openProfileEditor();
    await app.page.tap('.profile-more-editor > summary');
    await app.page.tap('.profile-insurance-editor > summary');
  },
  '档案-编辑体重': async app => { await app.tab('profile'); await app.page.tap('[data-action=weight-history]'); await app.page.tap('[data-action=weight-edit]', undefined, { index: 1 }); },
  '档案-记体重': async app => { await app.tab('profile'); await app.page.tap('[data-action=weight-add]'); },
  '档案-体重历史': async app => { await app.tab('profile'); await app.page.tap('[data-action=weight-history]'); },
  '就医-历史': async app => { await app.tab('profile'); await app.page.tap('[data-action=medical-history]'); },
  '就医-详情': async app => { await app.tab('profile'); await app.page.tap('[data-action=medical-history]'); await app.page.tap('[data-action=medical-detail]', '脚趾发红'); },
  '就医-筛选': async app => { await app.tab('profile'); await app.page.tap('[data-action=medical-history]'); await app.page.tap('[data-action=medical-filter-toggle]'); await app.page.tap('[data-filter=type][data-value=疫苗接种]'); },
  '就医-编辑': async app => { await app.openMedical('脚趾发红'); await app.page.tap('[data-action=medical-edit]'); await app.openMedicalGroups(); },
  '就医-编辑理赔': async app => {
    await app.openMedical('脚趾发红');
    await app.page.tap('[data-action=medical-edit]');
    await app.openMedicalGroups();
    await app.page.choose('[name=insuranceStatus]', '已到账');
    await app.page.tap('[data-action=medical-expense-add]');
    await app.page.tap('[data-action=medical-reveal]');
  },
  '就医-新建': async app => { await app.tab('profile'); await app.page.tap('[data-action=medical-add]', '记就医'); },
  '设置-首页': app => app.tab('settings'),
  '设置-清空确认': async app => { await app.tab('settings'); await app.page.tap('#clearAllDataBtn'); },
  '设置-导入确认': async app => { await app.tab('settings'); await app.page.upload('#importJsonInput', [fixture]); await app.waitConfirm('导入备份恢复'); },
  '设置-导入进度': async app => {
    await app.tab('settings');
    await app.page.evaluate(() => {
      const { Storage, UI } = window.MeowPantry, listen = Storage.setRestoreProgressListener;
      Storage.setRestoreProgressListener = listener => { listen(listener); listener?.({ phase: 'read', done: 12_300_000, total: 22_900_000 }); };
      UI.showRestoreProgress('read');
    });
    await app.page.waitFor('#restoreProgressPercent', '51%');
  },
  // 下面几个会改动数据，放在最后（换主题也会保存一次）。
  '设置-喂食量三位数': async app => { await app.tab('settings'); for (const [id, value] of [['Dry', '120'], ['Can', '1250'], ['Freeze', '8']]) await app.page.evaluate((id, value) => { const field = document.getElementById('dailyFeed' + id); field.focus(); field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); field.blur(); }, id, value); },
  '设置-待备份': async app => { await app.tab('settings'); await app.currency('JPY'); },
  '设置-备份待确认': async app => { await app.tab('settings'); await app.exportZip(); await app.cancelConfirm(); },
  '护照-身份页': app => app.passport(),
  '护照-印章页': async app => { await app.passport(); await app.page.tap('[data-page-index="1"]'); await app.page.waitGone('.is-turning'); }
};

// 把视口拉高到装得下全部内容再截图，长页面和长表单不会被截断；底部面板保持手机高度。
async function capture(page) {
  await page.waitGone('#toastEl');
  await page.waitGone('#pantryHistoryHint.is-visible');
  // 手机没有鼠标悬停：把鼠标移到左上角空白处，避免刚点过的按钮停在悬停颜色上。
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1, button: 'none' });
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '*{caret-color:transparent!important}';
    document.head.append(style);
    document.activeElement?.blur();
    scrollTo(0, 0);
  });
  const needed = await page.evaluate(() => {
    const dialogs = Array.from(document.querySelectorAll('[role=dialog]')).filter(node => node.checkVisibility());
    const top = dialogs[dialogs.length - 1];
    if (!top) return document.documentElement.scrollHeight;
    const overflow = Math.max(0, ...Array.from(top.querySelectorAll('*'), node =>
      /auto|scroll/.test(getComputedStyle(node).overflowY) ? node.scrollHeight - node.clientHeight : 0),
    top.scrollHeight - top.clientHeight);
    return innerHeight + overflow;
  });
  const resize = value => page.send('Emulation.setDeviceMetricsOverride',
    { width, height: value, deviceScaleFactor: 2, mobile: true });
  if (needed > height) await resize(Math.min(needed, 6000));
  await page.settle();
  await new Promise(resolve => setTimeout(resolve, 350));
  const image = await page.screenshot();
  if (needed > height) await resize(height);
  return image;
}

async function captureAll(directory, only, save) {
  let count = 0;
  // 浅色、深色各分成两半同时截；第一半负责载入数据之前的画面。
  const names = Object.keys(screens).filter(name => name.includes(only));
  const half = Math.ceil(names.length / 2);
  const parts = [false, true].flatMap(dark => [
    { dark, empty: true, list: names.slice(0, half) }, { dark, empty: false, list: names.slice(half) }
  ]);
  await runParallel(parts.map(({ dark, empty, list }) => async () => {
    const theme = dark ? '深色' : '浅色';
    const { page, close } = await launch({ directory, width, height, scale: 2, dark, resetClock: true });
    const app = createApp(page);
    let cleared = false;
    const shoot = async (name, prepare, wanted) => {
      try {
        await prepare(app);
        if (!wanted) return;
        await save(`${name}-${theme}.png`, await capture(page), page);
        count++;
      } catch (error) {
        throw new Error(`「${name}」（${theme}）：${error.message}`);
      }
    };
    try {
      await page.open();
      for (const [name, prepare] of Object.entries(emptyScreens)) await shoot(name, prepare, empty && name.includes(only));
      const loadData = async () => {
        await app.tab('settings');
        await app.restoreZip(fixture, 'replace');
        // 点过一次状态卡后，提示就不再显示；先点掉，画面才不受先后顺序影响
        await app.tab('pantry');
        await app.filterStatus('expiring');
      };
      await loadData();
      for (const name of list) {
        const prepare = screens[name];
        if (cleared) { // 上一个画面清空了数据
          await app.reload();
          await loadData();
        }
        cleared = name === '档案-创建';
        await app.reload();
        await app.tab('pantry'); // 打开时会回到上次的页面
        await shoot(name, prepare, true);
        if (name === '喂食-按克') await app.feedUnit('can'); // 单位会被记住，改回去
        if (name.startsWith('粮仓-极简') || name === '粮仓-批次详情') { // 视图偏好会被记住，改回去
          await app.reload();
          if (await app.displayMode() === 'compact') { await app.display('card'); await new Promise(resolve => setTimeout(resolve, 1500)); }
        }
      }
      assert.deepEqual(page.errors, [], '页面里不能有未处理的错误');
    } finally {
      await close();
    }
  }));
  return count;
}

// 在浏览器的画布里比较，不需要额外的图片库。颜色差别很小的像素（抗锯齿）不算。
function diffInPage(before, after) {
  const load = data => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = 'data:image/png;base64,' + data;
  });
  return Promise.all([load(before), load(after)]).then(([a, b]) => {
    if (a.width !== b.width || a.height !== b.height) return { size: `${a.width}×${a.height} → ${b.width}×${b.height}` };
    const canvas = document.createElement('canvas');
    canvas.width = a.width;
    canvas.height = a.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const pixels = image => { context.drawImage(image, 0, 0); return context.getImageData(0, 0, a.width, a.height); };
    const first = pixels(a);
    const second = pixels(b);
    let changed = 0;
    for (let i = 0; i < first.data.length; i += 4) {
      const delta = Math.max(...[0, 1, 2].map(c => Math.abs(first.data[i + c] - second.data[i + c])));
      if (delta > 16) {
        changed++;
        second.data.set([255, 0, 80, 255], i);
      } else for (let c = 0; c < 3; c++) second.data[i + c] = 200 + second.data[i + c] * 0.2;
    }
    context.putImageData(second, 0, 0);
    return { changed, share: changed / (a.width * a.height), diff: changed ? canvas.toDataURL('image/png').split(',')[1] : '' };
  });
}

async function run() {
  const args = process.argv.slice(2);
  const option = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const directory = path.resolve(root, option('dir') || '.');
  const only = option('only') || '';
  if (args[0] === 'save') {
    if (!only) fs.rmSync(baseline, { recursive: true, force: true });
    fs.mkdirSync(baseline, { recursive: true });
    const count = await captureAll(directory, only, async (name, image) => fs.writeFileSync(path.join(baseline, name), image));
    console.log(`已存 ${count} 张基准图到 ${path.relative(root, baseline)}/`);
    return;
  }
  assert.equal(args[0], 'compare', '用法：screenshots.cjs save | compare');
  assert.ok(fs.existsSync(baseline), '还没有基准图，先运行 npm run shots:save');
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'meow-shots-'));
  const different = [];
  const count = await captureAll(directory, only, async (name, image, page) => {
    const file = path.join(baseline, name);
    if (!fs.existsSync(file)) { different.push(name + '：没有基准图'); return; }
    const before = fs.readFileSync(file);
    if (before.equals(image)) return;
    const result = await page.evaluate(diffInPage, before.toString('base64'), image.toString('base64'));
    if (!result.size && !result.changed) return;
    fs.writeFileSync(path.join(output, name.replace('.png', '-现在.png')), image);
    if (result.diff) fs.writeFileSync(path.join(output, name.replace('.png', '-差异.png')), Buffer.from(result.diff, 'base64'));
    different.push(`${name}：${result.size ? '大小变了 ' + result.size : `${result.changed} 个像素不同（${(result.share * 100).toFixed(3)}%）`}`);
  });
  if (!different.length) {
    fs.rmSync(output, { recursive: true });
    console.log(`${count} 张都和基准图一致`);
    return;
  }
  console.log(`${count} 张里有 ${different.length} 张不同：\n  ${different.join('\n  ')}\n现在的截图和差异图在 ${output}`);
  process.exitCode = 1;
}

run().catch(error => { console.error(error.message); process.exitCode = 1; }).then(() => process.exit());
