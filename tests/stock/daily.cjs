// 库存测试：每日记录、历史、过零点和备份状态。单独跑：node tests/stock/daily.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, boot, json, root } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, toastHistory, settle, waitForToast, today, yesterday, el, set, make, reset, renderEveryTab, save, backup,
    restore, byId, persisted
  } = await setup();

  const dailyWet = make('daily-wet', 2, '罐', { name: '鸡肉湿粮', unit_net_weight_g: 85 });
  reset(dailyWet);
  state.settings.dailyFeedGrams = { dry: 30, freeze: null, can: 20 };
  const log = (id, properties) => domain.sanitizeLog({ id, date: today, ...properties });
  const nextReminderYear = Number(today.slice(0, 4)) + 1;
  state.logs = [
    log('daily-med', { category: 'med', brand: '大宠爱', name: '外驱', amount: '1 支', medicationOutcome: 'smooth', nextDueDate: nextReminderYear + '-05-19' }),
    log('daily-food-late', { category: 'dry', name: '午后猫粮', amount: '22g', mealSlot: 'lunch', time: '14:00' }),
    log('daily-food-early', { category: 'dry', name: '上午猫粮', amount: '19g', mealSlot: 'lunch', time: '09:00' }),
    log('daily-fraction', { itemId: dailyWet.id, category: 'can', mealSlot: '🍪 加餐/零食', amount: '1/4罐' }),
    log('daily-treat', { category: 'treat', name: '零食', mealSlot: '🌙 晚饭', amount: '100g' }),
    log('daily-care-yesterday', { date: yesterday, category: 'supp', name: '营养品', amount: '1支' }),
    log('daily-old', { date: '2025-01-02', category: 'dry', amount: '15克' }),
    ...Array.from({ length: 23 }, (_, index) => log('daily-history-' + index, {
      date: utils.shiftDaysFromDate(today, -index - 2), category: 'dry', amount: '10克'
    }))
  ];
  state.selectedLogDate = utils.getLocalTodayStr();
  state.dailyDateSelected = false;
  ui.switchTab('daily');
  renderEveryTab();
  assert.equal(el('dailyWeekDays').children.length, 7);
  assert.equal(el('dailyWeekDays').lastElementChild.dataset.dailyDate, today);
  assert.equal(el('dailyWeekDays').lastElementChild.getAttribute('aria-current'), 'date');
  assert.ok(el('dailyWeekDays').lastElementChild.querySelector('.has-record'));
  assert.ok(el('dailyNextWeek').disabled);
  assert.match(el('dailyDateLabel').textContent, /月.*日 周.$/);
  assert.ok(el('dailyDateLabel').closest('.hang-tag'), 'the date sits in the hanging title tag');
  assert.ok(el('openQuickFeedBtn').closest('.hang-tag'));
  assert.equal(el('openQuickFeedBtn').getAttribute('aria-label'), '记录');
  assert.equal(el('dailyMedReminders').previousElementSibling, el('unbackedBanner'));
  assert.ok(el('unbackedBanner').previousElementSibling.classList.contains('daily-calendar-card'));
  assert.equal(el('dailyMedReminders').nextElementSibling.id, 'dailyMealPlan', '餐单在提醒和快捷喂食之间');
  assert.equal(el('dailyMealPlan').nextElementSibling.id, 'dailyQuickFeedBox');
  const selectedDay = el('dailyWeekDays').querySelector('[aria-current="date"]');
  assert.equal(selectedDay.querySelector('.daily-date-background').getAttribute('viewBox'), '0 0 48 88');
  assert.equal(selectedDay.querySelector('.daily-date-background path:nth-child(2)').getAttribute('d'),
    'M7 25L6 7Q6 3 10 6L18 15Q22 13 26 15L34 6Q38 3 38 8L37 25Q43 35 35 44Q43 57 43 68Q44 82 30 82H14Q0 82 1 68Q1 57 9 44Q1 35 7 25Z');
  const unrecordedDate = utils.shiftDaysFromToday(-1);
  state.logs = state.logs.filter(log => log.date !== unrecordedDate);
  ui.renderDailyView();
  assert.equal(el('dailyWeekDays').querySelector('[data-daily-date="' + unrecordedDate + '"] .has-record'), null);
  el('dailyWeekDays').querySelector('[data-daily-date="' + unrecordedDate + '"]').click();
  assert.ok(el('dailyWeekDays').querySelector('[data-daily-date="' + today + '"] .daily-date-background rect'));
  assert.ok(el('dailyWeekDays').querySelector('[aria-current="date"] .daily-date-background path'));
  state.logs.push(log('daily-care-yesterday', { date: yesterday, category: 'supp', name: '营养品', amount: '1支' }));
  el('dailyWeekDays').querySelector('[data-daily-date="' + today + '"]').click();
  assert.equal(el('recentSevenDaysList'), null);
  assert.equal(el('dailyModeSwitch'), null);
  assert.deepEqual(Array.from(el('dailyTotals').querySelectorAll('[data-consumed-grams]'), node => node.textContent), ['41', '21', '0', '100']);
  assert.equal(el('dailyTotals').querySelector('.daily-total-values').textContent, '41g/30g');
  assert.equal(el('dailyTotals').querySelector('.daily-total-over').textContent, '超11g');
  assert.equal(el('dailyTotals').querySelector('.daily-total-track .is-over').style.width, '100%');
  state.selectedLogDate = '2025-01-02';
  state.dailyDateSelected = true;
  ui.renderDailyView();
  assert.equal(el('dailyTotals').querySelector('.daily-heading .daily-total-datetag').textContent, '2025-01-02 · 已结束',
    'a historical total shows its date tag');
  assert.equal(el('dailyTotals').querySelector('.daily-card-title').textContent, '当日合计');
  assert.deepEqual(Array.from(el('dailyTotals').querySelectorAll('.daily-total-track > span'), node => node.style.width), ['50%', '0%'],
    '过去的日子也有小猫爪，只给有目标的猫粮、湿粮');
  assert.equal(el('dailyTotals').querySelector('[data-category="freeze"] .daily-total-none').textContent, '没有目标');
  assert.match(el('dailyTotals').textContent, /15g/, 'historical totals remain visible');
  state.selectedLogDate = today;
  state.dailyDateSelected = false;
  ui.renderDailyView();
  assert.ok(el('openAddModalBtn').closest('.hidden-view'));
  assert.equal(el('dailyWeekTitle').getAttribute('aria-label'), '查看全部历史记录');
  assert.ok(el('dailyWeekTitle').querySelector('svg'));
  assert.match(el('dailyFeedTimeline').textContent, /1\/4罐约21g/);
  assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-card-title'), node => node.textContent),
    ['上午猫粮', '午后猫粮', '零食', '鸡肉湿粮', '外驱']);
  const detailRows = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record'));
  assert.ok(detailRows.every(row => row.querySelector('.daily-record-timeline').getAttribute('aria-hidden') === 'true'));
  assert.ok(detailRows.every(row => row.querySelector('.daily-record-timeline use').getAttribute('href') === '#feed-paw-solid'));
  assert.ok(detailRows.every(row => !row.querySelector('.daily-record-amount svg')));
  assert.ok(detailRows.every(row => row.querySelector('.daily-record-copy .daily-record-name') && (row.querySelector('.daily-record-copy').firstElementChild.classList.contains('daily-record-name') || row.querySelector('.daily-record-copy').firstElementChild.classList.contains('daily-record-title-line'))));
  assert.equal(detailRows[0].querySelector('.daily-record-amount strong').textContent, '19g');
  assert.equal(detailRows[0].querySelector('.daily-record-unit').textContent, 'g');
  assert.equal(detailRows[3].querySelector('.daily-record-amount strong').textContent, '1/4罐约21g');
  assert.equal(detailRows[3].querySelector('.daily-record-unit').textContent, '罐');
  assert.equal(el('copyPrevDayLogsBtn'), null);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-group'), null);
  assert.match(el('dailyFeedTimeline').querySelector('.daily-record-next').textContent, /^ · 下次 \d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(detailRows.map(row => row.querySelector('.daily-record-slot').textContent + (row.querySelector('.daily-record-brand')?.textContent ?? '')),
    ['中午', '中午', '晚上', '零食 · 测试牌', '用药 · 大宠爱']);
  assert.deepEqual(detailRows.map(row => row.dataset.slot), ['lunch', 'lunch', 'dinner', 'snack', 'medication'], '猫爪颜色跟着餐次');
  const medicationRow = el('dailyFeedTimeline').querySelector('.daily-record--medication');
  assert.equal(medicationRow.querySelector('.daily-medication-outcome').getAttribute('aria-label'), '顺利');
  assert.equal(medicationRow.querySelector('.daily-medication-outcome').textContent, '😊');
  el('dailyPrevWeek').click();
  assert.ok(!el('dailyPastWeek').classList.contains('hidden-view'));
  assert.ok(!el('dailyNextWeek').disabled);
  el('goTodayBtn').click();
  assert.equal(state.selectedLogDate, today);
  el('dailyWeekTitle').click();
  assert.ok(!el('dailyHistory').classList.contains('hidden-view'));
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 12);
  el('dailyHistoryMore').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 24);
  el('dailyHistoryMore').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 26);
  assert.ok(el('dailyHistoryMore').classList.contains('hidden-view'));
  Object.defineProperty(w, 'scrollY', { value: 240, configurable: true });
  const scrolled = [];
  w.scrollTo = (...args) => scrolled.push(args);
  el('dailyHistoryList').querySelector('[data-daily-history-date="2025-01-02"]').click();
  assert.equal(state.selectedLogDate, '2025-01-02');
  assert.match(el('dailyWeekTitle').textContent, /2024\/12\/27–2025\/1\/2/);
  el('jumpToAllDatesBtn').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 26);
  assert.deepEqual(scrolled.at(-1), [0, 240]);
  el('dailyHistoryFilters').querySelector('[data-daily-history-filter="medication"]').click();
  assert.equal(el('dailyHistoryList').querySelectorAll('[data-daily-history-date]').length, 1);
  assert.equal(el('dailyHistoryList').querySelector('.daily-history-med-name').textContent, '外驱');
  assert.equal(el('dailyHistoryCount').textContent, '用药 · 共 1 次');
  el('dailyHistoryFilters').querySelector('[data-daily-history-filter="nursing"]').click();
  assert.equal(el('dailyHistoryList').textContent, '这段时间没有护理记录');
  el('dailyHistoryFilters').querySelector('[data-daily-history-filter="all"]').click();
  el('dailyHistoryList').querySelector('[data-daily-history-date="' + yesterday + '"]').click();
  assert.match(el('dailyFeedTimeline').textContent, /营养品/);
  el('openQuickFeedBtn').click();
  assert.equal(el('feedModalTitle').textContent, '记录喂食');
  assert.equal(el('feedDateInput').value, yesterday);
  ui.closeFeedModal();
  state.settings.dailyFeedGrams = { dry: null, freeze: null, can: null };
  state.selectedLogDate = today;
  ui.renderDailyView();
  assert.match(el('dailyTotals').textContent, /设置每日喂食量，查看每日对比/);
  assert.equal(el('dailyTotals').querySelector('[data-consumed-grams]').textContent, '41',
    'totals remain available without a configured target');
  console.log('Daily week, portions, care and history navigation pass');

  reset(dailyWet);
  state.selectedLogDate = today;
  state.logs = [
    log('daily-night', { category: 'can', name: '夜宵湿粮', amount: '20g', mealSlot: 'late_night' }),
    log('daily-snack', { category: 'treat', name: '加餐零食', amount: '1支', mealSlot: 'snack' })
  ];
  ui.renderDailyView();
  assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-meta'), node => node.textContent),
    ['夜宵', '零食']);
  assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-card-title'), node => node.textContent),
    ['夜宵湿粮', '加餐零食']);
  assert.match(el('dailyTotalCountBadge').textContent, /喂食 2次/);
  assert.equal(storage.validateAndParseBackup(JSON.stringify((await backup()))).logs[0].mealSlot, 'late_night');

  reset(dailyWet);
  state.selectedLogDate = today;
  const recordedId = (hour, minute, suffix) => 'log_' +
    new Date(2025, 0, 3, hour, minute).getTime() + '_' + suffix;
  state.logs = [
    log(recordedId(18, 30, 2), { name: '记录晚饭', mealSlot: 'dinner', amount: '2份' }),
    log('legacy-lunch', { name: '旧午饭', mealSlot: 'lunch', amount: '1份' }),
    log(recordedId(9, 15, 2), { name: '同刻二', mealSlot: 'breakfast', amount: '1份' }),
    log(recordedId(7, 5, 1), { name: '早间加餐', mealSlot: 'snack', amount: '1份' }),
    log(recordedId(9, 15, 1), { name: '同刻一', mealSlot: 'breakfast', amount: '1份' }),
    log('legacy-breakfast', { name: '旧早饭', mealSlot: 'breakfast', amount: '1份' })
  ];
  const detailNames = window => Array.from(window.document.querySelectorAll('#dailyFeedTimeline .daily-card-title'),
    node => node.textContent);
  const expectedDetails = ['早间加餐', '同刻一', '同刻二', '记录晚饭', '旧早饭', '旧午饭'];
  const beforeRender = JSON.stringify(state.logs);
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), expectedDetails, 'known record times are chronological and untimed legacy entries follow');
  assert.equal(JSON.stringify(state.logs), beforeRender, 'display sorting does not modify logs');
  const recordTimeLabels = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-time'), node => node.textContent);
  assert.deepEqual(recordTimeLabels, ['记录 07:05', '记录 09:15', '记录 09:15', '记录 18:30']);
  state.logs.reverse();
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), expectedDetails, 'equal-time order does not depend on array order');
  assert.ok(await save());
  const recordBackup = (await backup());
  const reopenedRecords = boot(Object.keys(w.localStorage).map(key => [key, w.localStorage.getItem(key)]));
  await reopenedRecords.__appReady;
  reopenedRecords.MeowPantry.state.selectedLogDate = today;
  reopenedRecords.MeowPantry.UI.renderDailyView();
  assert.deepEqual(detailNames(reopenedRecords), expectedDetails, 'record-time order survives restart');
  reopenedRecords.close();
  assert.ok((await restore(recordBackup, false)).ok);
  state.selectedLogDate = today;
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), expectedDetails, 'record-time order survives backup restore');
  const editedId = recordedId(9, 15, 2);
  el('dailyFeedTimeline').querySelector('[data-edit-log="' + editedId + '"]').click();
  el('feedMealChoices').querySelector('[data-meal-slot="snack"]').click();
  set('feedDateInput', yesterday);
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(state.logs.find(row => row.id === editedId).date, yesterday, 'edited date moves the record');
  assert.equal(state.logs.find(row => row.id === editedId).mealSlot, 'snack', 'edited meal slot is retained');
  assert.deepEqual(detailNames(w), ['同刻二']);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-time').textContent, '记录 09:15');
  state.selectedLogDate = today;
  ui.renderDailyView();
  assert.deepEqual(detailNames(w), ['早间加餐', '同刻一', '记录晚饭', '旧早饭', '旧午饭']);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-next-day'), null,
    'creation date alone never produces a next-day label');
  console.log('Daily record creation labels and legacy meal ordering pass');

  {
    reset(dailyWet);
    state.selectedLogDate = '2026-11-30';
    const datedId = (day, hour, minute, suffix) => 'log_' +
      new Date(2026, 10, day, hour, minute).getTime() + '_' + suffix;
    state.logs = [
      log('mixed-next-day', { date: '2026-11-30', category: 'dry', name: '次日喂食', fedAt: '2026-12-01T00:17' }),
      log(datedId(30, 8, 0, 1), { date: '2026-11-30', category: 'med', name: '早间用药', mealSlot: 'care' }),
      log('mixed-night', { date: '2026-11-30', category: 'can', name: '晚间喂食', fedAt: '2026-11-30T21:00' }),
      log('mixed-legacy', { date: '2026-11-30', category: 'dry', name: '旧时间', time: '12:30', mealSlot: 'breakfast' }),
      log(datedId(30, 10, 0, 1), { date: '2026-11-30', category: 'treat', name: '上午加餐', mealSlot: 'snack' }),
      log('mixed-morning', { date: '2026-11-30', category: 'dry', name: '上午喂食', fedAt: '2026-11-30T09:00', mealSlot: 'dinner' }),
      log('mixed-untimed', { date: '2026-11-30', category: 'dry', name: '时间未知', mealSlot: 'breakfast' })
    ];
    const original = JSON.stringify(state.logs);
    const expected = ['早间用药', '上午喂食', '上午加餐', '旧时间', '晚间喂食', '次日喂食', '时间未知'];
    ui.renderDailyView();
    assert.deepEqual(detailNames(w), expected, 'actual, record and legacy times sort together across meals and care');
    assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-time'), node => node.textContent),
      ['08:00', '09:00', '记录 10:00', '21:00', '次日 00:17']);
    assert.equal(JSON.stringify(state.logs), original, 'chronological rendering does not modify stored data');
    state.logs.reverse();
    ui.renderDailyView();
    assert.deepEqual(detailNames(w), expected, 'chronological order is independent of stored array order');
    // 护理和用药写记录的时间：第二天凌晨 2 点前算当晚，更晚是补记；以前的日子不写从现在算的「N天后」
    const care = (id, extra) => log(id, { date: '2026-11-30', category: 'med', mealSlot: 'care', careType: 'nursing', nextDueDate: utils.shiftDaysFromToday(4), ...extra });
    const nextMonth = (hour, minute, suffix) => 'log_' + new Date(2026, 11, 1, hour, minute).getTime() + '_' + suffix;
    state.logs = [care(nextMonth(14, 3, 3), { careProjects: ['剪指甲'] }), care(nextMonth(1, 27, 2), { careProjects: ['刷牙'] }), care(datedId(30, 20, 23, 1), { careProjects: ['梳毛'] })];
    ui.renderDailyView();
    assert.deepEqual(detailNames(w), ['梳毛', '刷牙', '剪指甲']);
    assert.deepEqual(Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record-time'), node => node.textContent), ['20:23', '次日 01:27', '补记']);
    assert.match(el('dailyFeedTimeline').textContent, /下次 /);
    assert.doesNotMatch(el('dailyFeedTimeline').textContent, /天后|今天|逾期/);
    ui.renderMedReminderBanner();
    assert.equal(el('dailyMedReminders').textContent, '', '看以前的日子时不放提醒');
    state.selectedLogDate = today;
    ui.renderDailyView();
    ui.renderMedReminderBanner();
    assert.match(el('dailyMedReminders').textContent, /3 项护理提醒/);
    state.selectedLogDate = '2026-11-30';
  }

  {
    const OriginalDate = w.Date;
    let localNow = new OriginalDate(2026, 11, 1, 0, 17).getTime();
    w.Date = class extends OriginalDate {
      constructor(...args) { super(...(args.length ? args : [localNow])); }
      static now() { return localNow; }
    };
    try {
      const midnightFood = make('midnight-food', 4, '袋', {
        category: 'dry', name: '凌晨猫粮', unit_net_weight_g: 100, isOpened: true,
        openedDate: '2026-11-29', openRemainFraction: 1
      });
      reset(midnightFood);
      state.dailyDateSelected = false;
      state.selectedLogDate = '2026-12-01';
      for (const [parts, expected] of [
        [[2026, 11, 1, 0, 17], '2026-11-30'],
        [[2026, 11, 1, 1, 59], '2026-11-30'],
        [[2026, 11, 1, 2, 0], '2026-12-01'],
        [[2027, 0, 1, 0, 17], '2026-12-31']
      ]) {
        localNow = new OriginalDate(...parts).getTime();
        const previousSelection = state.selectedLogDate;
        const naturalDate = utils.formatDateObj(new OriginalDate(localNow));
        try {
          state.selectedLogDate = utils.getLocalTodayStr();
          ui.renderDailyView();
          const selected = el('dailyWeekDays').querySelector('[aria-current="date"]');
          assert.equal(selected?.dataset.dailyDate, naturalDate, 'calendar selects the natural date at the feeding-day boundary');
        } finally {
          state.selectedLogDate = previousSelection;
        }
        ui.openFeedModal(midnightFood.id);
        assert.equal(el('feedDateInput').value, expected, 'form uses device-local 02:00 boundary');
        assert.equal(el('feedActualTime').value, utils.getNowDateTimeStr().replace(' ', 'T'));
        ui.closeFeedModal();
      }
      localNow = new OriginalDate(2026, 11, 1, 0, 17).getTime();
      renderEveryTab();
      assert.equal(el('dailyQuickFeedBox').querySelector('[data-quick-feed-item]') === null, true, 'the calendar day hides quick feed until 02:00, because the entry would land on the previous day');
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      el('dailyQuickFeedBox').querySelector('[data-quick-feed-item="midnight-food"]').click();
      assert.equal(el('feedDateInput').value, '2026-11-30', 'quick feed uses the same attribution as manual entry');
      assert.equal(el('feedDateHint').textContent, '计入11月30日');
      set('feedAmountInput', '10g');
      assert.equal(el('feedDeductStock').checked, true, 'immediate after-midnight entry still deducts once');
      el('feedForm').requestSubmit();
      await settle();
      const midnightLog = state.logs[0];
      assert.equal(midnightLog.date, '2026-11-30');
      assert.equal(midnightLog.fedAt, '2026-12-01T00:17');
      assert.equal(midnightFood.openRemainFraction, 0.9);
      const nextDayLabel = el('dailyFeedTimeline').querySelector('.daily-record-next-day');
      assert.equal(nextDayLabel.textContent, '次日');
      assert.equal(el('dailyFeedTimeline').querySelector('.daily-record-time').textContent, '次日 00:17');
      const stockAfterFeed = json([state.items, state.stockHistory]);
      ui.openEditFeedModal(midnightLog.id);
      set('feedDateInput', '2026-11-29');
      set('feedActualTime', '2026-11-30T23:40');
      assert.equal(el('feedDateInput').value, '2026-11-30', 'changing the feeding date recalculates attribution');
      el('feedForm').requestSubmit();
      await settle();
      ui.openEditFeedModal(midnightLog.id);
      set('feedActualTime', '2026-12-01T00:10');
      assert.equal(el('feedDateInput').value, '2026-11-30', 'changing the feeding date applies the 02:00 boundary');
      el('feedForm').requestSubmit();
      await settle();
      assert.equal(midnightLog.date, '2026-11-30');
      assert.deepEqual(json([state.items, state.stockHistory]), stockAfterFeed,
        'date/time edits do not repeat or undo deductions');
      await persisted(s => {
        assert.equal(s.logs[0].date, '2026-11-30');
        assert.equal(s.logs[0].fedAt, '2026-12-01T00:10');
        assert.deepEqual(json([s.items, s.stockHistory]), stockAfterFeed);
      });
      const actualTimeBackup = (await backup());
      assert.ok((await restore(actualTimeBackup, false)).ok);
      assert.equal(state.logs[0].fedAt, '2026-12-01T00:10');
      assert.equal(state.logs[0].date, '2026-11-30');
      assert.ok((await restore(actualTimeBackup, true)).ok);
      assert.equal(state.logs.length, 1, 'merging actual-time backup does not duplicate feeding or deduction');
      assert.deepEqual(json([state.items, state.stockHistory]), stockAfterFeed);
      const originalDownload = storage.triggerFileDownload;
      let feedingCsv = '';
      storage.triggerFileDownload = (_name, text) => { feedingCsv = text; return true; };
      try { assert.equal(storage.exportLogsCsv(), true); } finally { storage.triggerFileDownload = originalDownload; }
      assert.match(feedingCsv, /归属日期.*实际喂食时间/);
      assert.match(feedingCsv, /2026-11-30/);
      assert.match(feedingCsv, /2026-12-01 00:10/);

      ui.openFeedModal(midnightFood.id, '2026-11-28');
      assert.equal(el('feedActualTime').value, '2026-11-29T00:17', 'historical early-morning entry uses the following natural date');
      set('feedActualTime', '2026-12-01T00:17');
      assert.equal(el('feedDateInput').value, '2026-11-30', 'changing a historical entry feeding date recalculates attribution');
      ui.closeFeedModal();
      ui.openFeedModal(midnightFood.id, utils.getLocalTodayStr());
      assert.equal(el('feedActualTime').value, '2026-12-01T00:17', 'automatically selected today uses ordinary-entry defaults');
      ui.closeFeedModal();
      ui.openFeedModal(midnightFood.id);
      set('feedDateInput', '2026-11-28');
      assert.equal(el('feedActualTime').value, '', 'changing to a historical day clears the unconfirmed default time');
      ui.closeFeedModal();
      el('dailyWeekDays').querySelector('[data-daily-date="2026-11-30"]').click();
      el('openQuickFeedBtn').click();
      assert.equal(el('feedDateInput').value, '2026-11-30', 'calendar-selected attribution wins');
      assert.equal(el('feedActualTime').value, '2026-12-01T00:17', 'the automatically selected default attribution uses ordinary-entry time');
      el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
      assert.equal(el('feedActualTime').disabled, true, 'care does not acquire feeding-time semantics');
      assert.equal(el('feedDateInput').value, '2026-11-30');
      ui.closeFeedModal();
      ui.openFeedModal('');
      el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
      assert.equal(el('feedDateInput').value, utils.getTodayStr(), 'automatic care date keeps its previous rule');
      ui.closeFeedModal();

      reset(midnightFood);
      state.settings.dailyFeedGrams = { dry: 50, can: 10, freeze: 5 };
      state.logs = [
        log('night-second', { date: '2026-11-30', category: 'dry', name: '凌晨', amount: '20g', fedAt: '2026-12-01T00:17' }),
        log('night-first', { date: '2026-11-30', category: 'dry', name: '晚间', amount: '48g', fedAt: '2026-11-30T23:20' }),
        log('night-equal-b', { date: '2026-11-30', category: 'can', name: '同刻二', amount: '12g', fedAt: '2026-12-01T00:17' }),
        log('night-equal-a', { date: '2026-11-30', category: 'freeze', name: '同刻一', amount: '2g', fedAt: '2026-12-01T00:17' })
      ];
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      const actualOrder = ['晚间', '同刻一', '同刻二', '凌晨'];
      assert.deepEqual(detailNames(w), actualOrder, 'actual date/time orders midnight after the previous evening');
      const rawLogs = JSON.stringify(state.logs);
      state.logs.reverse();
      ui.renderDailyView();
      assert.deepEqual(detailNames(w), actualOrder, 'same actual time is stable independent of array order');
      assert.ok(await save());
      const actualOrderingBackup = (await backup());
      const restarted = boot(Object.keys(w.localStorage).map(key => [key, w.localStorage.getItem(key)]));
      await restarted.__appReady;
      restarted.MeowPantry.state.selectedLogDate = '2026-11-30';
      restarted.MeowPantry.UI.renderDailyView();
      assert.deepEqual(detailNames(restarted), actualOrder, 'actual order survives restart');
      restarted.close();
      assert.ok((await restore(actualOrderingBackup, false)).ok);
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      assert.deepEqual(detailNames(w), actualOrder, 'actual order survives backup restore');
      assert.deepEqual(json(state.logs).slice().reverse(), JSON.parse(rawLogs), 'rendering does not modify actual-time data');
      const totals = Array.from(el('dailyTotals').querySelectorAll('[data-consumed-grams]'), node => node.textContent);
      assert.deepEqual(totals, ['68', '12', '2']);
      const totalsHead = () => ['.daily-card-title', '.daily-total-datetag', '.daily-total-over'].map(css => el('dailyTotals').querySelector(css)?.textContent ?? '');
      assert.deepEqual(totalsHead(), ['今日合计', '算到凌晨 2 点', '超18g'], '凌晨 2 点前，前一天还没结束');
      localNow = new OriginalDate(2026, 11, 1, 2, 0).getTime();
      ui.renderDailyView();
      assert.equal(totalsHead()[2], '', 'historical detail never compares against the current target');
      localNow = new OriginalDate(2026, 11, 1, 0, 17).getTime();
      ui.renderDailyView();
      const analysis = w.MeowPantry.Stats.computeOverviewMetrics(state.items, [
        ...state.logs,
        log('outside-window', { date: '2026-10-01', fedAt: '2026-12-01T00:17', category: 'dry', amount: '99g' })
      ]).recent30.food;
      assert.deepEqual(Array.from(analysis, row => row.id).sort(), Array.from(state.logs, row => row.id).sort(),
        'feeding analysis uses attribution date, not actual or creation date');
      ui.openEditFeedModal('night-second');
      set('feedActualTime', '2026-11-30T21:00');
      el('feedForm').requestSubmit();
      await settle();
      assert.deepEqual(detailNames(w), ['凌晨', '晚间', '同刻一', '同刻二'], 'editing actual time immediately reorders the detail');
      assert.equal(state.logs.find(row => row.id === 'night-second').date, '2026-11-30');
      ui.openDailyHistory();
      const historyDay = date => el('dailyHistoryList').querySelector('[data-daily-history-date="' + date + '"]');
      assert.equal(historyDay('2026-11-30').querySelector('.daily-history-totals').textContent,
        '猫粮 68g · 湿粮 12g · 冻干 2g');
      assert.match(historyDay('2026-11-30').querySelector('.daily-history-foods').textContent, /^4次 · /);
      assert.doesNotMatch(historyDay('2026-11-30').textContent, /条/);
      ui.closeDailyHistory();
      const movedId = state.logs[0].id;
      ui.openEditFeedModal(movedId);
      set('feedDateInput', '2026-12-01');
      el('feedForm').requestSubmit();
      await settle();
      assert.equal(state.logs.find(row => row.id === movedId).date, '2026-12-01');
      state.selectedLogDate = '2026-11-30';
      ui.renderDailyView();
      assert.equal(detailNames(w).length, 3);
      ui.openDailyHistory();
      assert.ok(historyDay('2026-12-01'));
      assert.match(historyDay('2026-11-30').querySelector('.daily-history-foods').textContent, /^3次 · /);
      ui.closeDailyHistory();
      const removed = state.logs.find(row => row.date === '2026-11-30');
      el('dailyFeedTimeline').querySelector('[data-del-log="' + removed.id + '"]').click();
      el('confirmOkBtn').click();
      await settle();
      assert.equal(state.logs.some(row => row.id === removed.id), false);
      ui.renderDailyView();
      ui.openDailyHistory();
      assert.match(historyDay('2026-11-30').querySelector('.daily-history-foods').textContent, /^2次 · /);
      ui.closeDailyHistory();
      await persisted(s => {
        assert.equal(s.logs.length, 3);
        assert.equal(s.logs.find(row => row.id === movedId).date, '2026-12-01');
        assert.equal(s.logs.some(row => row.id === removed.id), false);
      });

      state.logs = [
        log('summary-a1', { itemId: 'food-a', date: '2026-12-01', category: 'dry', name: '同名食品', amount: '20g' }),
        log('summary-a2', { itemId: 'food-a', date: '2026-12-01', category: 'dry', name: '同名食品', amount: '48g' }),
        log('summary-b', { itemId: 'food-b', date: '2026-12-01', category: 'can', name: '同名食品', amount: '12g' }),
        log('summary-c', { date: '2026-12-01', category: 'freeze', name: '冻干食品', amount: '2g' }),
        log('summary-care-1', { date: '2026-12-01', careType: 'nursing', mealSlot: 'care', category: 'med', careProjects: ['剪指甲', '梳毛'] }),
        log('summary-care-2', { date: '2026-12-01', careType: 'nursing', mealSlot: 'care', category: 'med', careProjects: ['梳毛', '刷牙'] }),
        log('summary-med-1', { date: '2026-12-01', category: 'med', name: '测试药品', amount: '1粒', note: '一次' }),
        log('summary-med-2', { date: '2026-12-01', category: 'med', name: '测试药品', amount: '2粒', note: '另一次' })
      ];
      ui.openDailyHistory();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-foods').textContent, '4次 · 同名食品、冻干食品 等3种', '同名的只写一次');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals').textContent,
        '猫粮 68g · 湿粮 12g · 冻干 2g');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-status').textContent, '超18g');
      assert.match(historyDay('2026-12-01').querySelector('.daily-history-cat[data-record-type="nursing"]').textContent, /梳毛 ×2/);
      assert.match(historyDay('2026-12-01').querySelector('.daily-history-cat[data-record-type="medication"]').textContent, /测试药品 ×2/);
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-today').textContent, '今天');
      ui.filterDailyHistory('nursing');
      assert.equal(el('dailyHistoryCount').textContent, '护理 · 共 1 天有记录');
      assert.equal(historyDay('2026-12-01'), null, '护理是月历，没有一天一行');
      const careText = css => Array.from(el('dailyHistoryList').querySelectorAll(css), node => node.textContent);
      assert.deepEqual(careText('.care-totals li'), ['梳毛2次', '剪指甲1次', '刷牙1次']);
      const careDay = () => el('dailyHistoryList').querySelector('[data-care-day="2026-12-01"]');
      assert.equal(careDay().getAttribute('aria-label'), '12月1日 周二，剪指甲、梳毛、刷牙', '同一项做了两次只盖一个图标');
      assert.equal(el('dailyHistoryList').querySelectorAll('[data-care-day]').length, 1);
      careDay().click();
      await settle();
      assert.deepEqual(careText('.care-items strong'), ['剪指甲', '梳毛', '梳毛', '刷牙'], '点一天，下面写那天的每一项');
      assert.ok(historyDay('2026-12-01'), '从这里去那一天');
      careDay().click();
      await settle();
      assert.equal(careText('.care-totals li').length, 3, '再点一次回到次数');
      ui.filterDailyHistory('medication');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-med-name').textContent, '测试药品');
      assert.equal(el('dailyHistoryCount').textContent, '用药 · 共 2 次');
      ui.filterDailyHistory('food');
      assert.equal(el('dailyHistoryCount').textContent, '喂食 · 共 1 天有记录');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-cats'), null);
      ui.filterDailyHistory('all');
      assert.equal(el('dailyHistoryCount').textContent, '共 1 天有记录');
      state.logs = state.logs.filter(row => !w.MeowPantry.isFoodCategory(row.category));
      ui.renderDailyView();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals'), null);
      assert.match(historyDay('2026-12-01').querySelector('.daily-history-cat[data-record-type="medication"]').textContent, /测试药品 ×2/);
      state.logs = [
        log('identity-a', { date: '2026-12-01', category: 'dry', brand: '品牌甲', name: '同名食品', amount: '10g' }),
        log('identity-b', { date: '2026-12-01', category: 'dry', brand: '品牌甲', name: '同名食品', amount: '10g' }),
        log('identity-c', { date: '2026-12-01', category: 'dry', brand: '品牌乙', name: '同名食品', amount: '10g' }),
        log('unknown-amount', { date: '2026-12-01', category: 'can', name: '未知份量', amount: '1份' })
      ];
      ui.renderDailyView();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-foods').textContent, '4次 · 同名食品、未知份量 等3种',
        'without a food ID, brand and name identify a food independently of portions');
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals').textContent,
        '猫粮 30g · 湿粮（部分份量无法换算）');
      state.logs = [
        log('snack-g', { date: '2026-12-01', category: 'treat', name: '猫条', amount: '15g' }),
        log('snack-a', { date: '2026-12-01', category: 'treat', name: '草粒', amount: '4粒' }),
        log('snack-b', { date: '2026-12-01', category: 'treat', name: '草粒', amount: '2粒' }),
        log('snack-c', { date: '2026-12-01', category: 'treat', name: '排毛棒', amount: '半根' })
      ];
      ui.renderDailyView();
      assert.equal(historyDay('2026-12-01').querySelector('.daily-history-totals').textContent, '零食 15g、6粒、半根',
        'snacks that cannot be weighed are counted in their own unit');
      const dailyGrams = state.settings.dailyFeedGrams;
      state.settings.dailyFeedGrams = { dry: 55, can: 100, freeze: 30 };
      const judged = (...amounts) => {
        state.logs = amounts.map(([category, amount], index) => log('judge-' + index, { date: '2026-11-29', category, name: category, amount }));
        ui.renderDailyView();
        return historyDay('2026-11-29').querySelector('.daily-history-status')?.textContent ?? '';
      };
      // 没用餐单时，主要吃的那种够了就行，顺手加一点别的不算少
      assert.equal(judged(['dry', '55g'], ['freeze', '1g']), '达标');
      assert.equal(judged(['dry', '59g'], ['freeze', '1g']), '超4g', '和只吃 59g 猫粮的那天一样');
      // 混着吃、主要那种没到量：不下结论
      assert.equal(judged(['dry', '21g'], ['freeze', '9g']), '');
      assert.equal(judged(['dry', '47g'], ['freeze', '1g']), '');
      assert.equal(judged(['dry', '28g'], ['can', '50g']), '', '猫粮、湿粮各吃一半，不写偏少');
      assert.equal(judged(['dry', '10g'], ['freeze', '30g']), '达标', '主要吃冻干的日子看冻干');
      assert.equal(judged(['dry', '55g'], ['can', '60g']), '达标', '湿粮水多，克数大也不算主要吃的');
      assert.equal(judged(['dry', '10g'], ['can', '110g']), '超10g');
      // 只吃一种：照旧
      assert.equal(judged(['dry', '40g']), '偏少');
      assert.equal(judged(['can', '95g']), '达标');
      state.settings.dailyFeedGrams = { dry: 50, can: 80, freeze: 10 };
      assert.equal(judged(['dry', '28g'], ['freeze', '15g']), '', '猫粮才吃一半多，不写超5g');
      state.settings.dailyFeedGrams = { dry: 0, can: 100, freeze: 30 };
      assert.equal(judged(['dry', '40g'], ['freeze', '1g']), '', '主要吃的没设目标就不判断');
      // 改每日喂食量：从今天起生效，以前的日子仍和当时的比
      const setDry = value => {
        ui.renderSettingsView();
        set('dailyFeedDry', value);
      };
      state.settings.dailyFeedGrams = { dry: 50, can: 80, freeze: 10 };
      state.logs = [];
      setDry('52');
      assert.equal(state.settings.pastFeedGrams, undefined, '以前没有记录，不用留');
      setDry('50');
      assert.equal(judged(['dry', '50g']), '达标');
      setDry('70');
      setDry('80');
      const yesterday = utils.shiftDaysFromDate(utils.getFeedingDate(), -1);
      assert.deepEqual(json(state.settings.pastFeedGrams), [{ until: yesterday, grams: { dry: 50, can: 80, freeze: 10 } }], '同一天改几次，只留改之前的');
      assert.equal(judged(['dry', '50g']), '达标', '改了每日量，以前的结论不变');
      assert.equal(w.MeowPantry.Domain.feedGramsOn(state.settings, yesterday).dry, 50);
      assert.equal(w.MeowPantry.Domain.feedGramsOn(state.settings, utils.getFeedingDate()).dry, 80, '今天按新的');
      // 改过几次：每一段用各自的
      state.settings.pastFeedGrams = [{ until: '2026-11-28', grams: { dry: 40 } }, { until: '坏的' }, { until: '2026-11-20', grams: { dry: 30 } }];
      assert.deepEqual(['2026-11-20', '2026-11-21', '2026-11-28', '2026-11-29'].map(date => w.MeowPantry.Domain.feedGramsOn(state.settings, date).dry), [30, 40, 40, 80]);
      delete state.settings.pastFeedGrams;
      state.settings.dailyFeedGrams = dailyGrams;
      ui.closeDailyHistory();
    } finally {
      w.Date = OriginalDate;
      state.dailyDateSelected = false;
      state.selectedLogDate = today;
      ui.syncDailyWeek(today, true);
    }
    console.log('Local feeding-day boundary, actual time, stable ordering and history summaries pass');
  }

  const medItem = make('reminder-med', 1, '支', { category: 'med', brand: '大宠爱', name: '外驱' });
  reset(medItem);
  const medLog = (id, properties) => log(id, {
    category: 'med', brand: medItem.brand, name: medItem.name, subtype: '外驱', mealSlot: 'care',
    itemId: medItem.id, amount: '1支', date: yesterday, reminderDays: 30, ...properties
  });
  const oldDue = medLog('older-reminder', { date: utils.shiftDaysFromToday(-8), nextDueDate: yesterday });
  const upcoming = medLog('upcoming-reminder', { nextDueDate: utils.shiftDaysFromToday(7) });
  const other = log('other-reminder', {
    category: 'supp', brand: '营养品牌', name: '补充剂', amount: '1支', nextDueDate: yesterday, reminderDays: 30
  });
  state.logs = [upcoming, oldDue];
  ui.switchTab('daily');
  renderEveryTab();
  assert.equal(el('dailyMedReminders').querySelectorAll('.med-reminder-card').length, 1);
  assert.ok(!el('dailyMedReminders').querySelector('details').open);
  assert.equal(el('dailyMedReminders').querySelector('summary .med-reminder-copy p').textContent, '外驱 7天后');
  assert.match(el('dailyMedReminders').textContent, /大宠爱 外驱还有 7 天/);
  assert.ok(el('dailyMedReminders').querySelector('[data-reminder-tone="warning"]'));
  assert.equal(el('pantryOverdueMedReminder'), null);
  assert.ok(!el('dailyMedReminderDot').classList.contains('hidden-view'));

  state.logs.unshift(other);
  renderEveryTab();
  assert.ok(el('dailyMedReminders').querySelector('details[data-reminder-tone="danger"]'));
  assert.match(el('dailyMedReminders').querySelector('summary').textContent, /2 项用药提醒/);
  assert.equal(el('pantryOverdueMedReminder'), null);
  el('dailyMedReminders').querySelector('summary').click();
  assert.ok(el('dailyMedReminders').querySelector('details').open);
  el('dailyMedReminders').querySelector('[data-record-reminder="upcoming-reminder"]').click();
  assert.equal(el('feedItemId').value, medItem.id);
  assert.equal(el('feedDateInput').value, today);
  assert.equal(el('feedNextReminderDays').value, '30');
  set('feedMedicationUsageMode', 'single');
  el('feedForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(state.logs[0].subtype, '外驱');
  assert.equal(state.logs[0].nextDueDate, utils.shiftDaysFromToday(30));
  assert.ok(!el('dailyMedReminders').querySelector('[data-record-reminder="upcoming-reminder"]'));
  assert.match(el('dailyFeedTimeline').textContent, /大宠爱/);
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-medication-outcome'), null, 'no recorded outcome means no emoji');
  assert.match(el('dailyFeedTimeline').textContent, /下次 /);
  el('dailyMedReminders').querySelector('[data-record-reminder="other-reminder"]').click();
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedNameInput').value, '补充剂');
  el('feedForm').dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  assert.equal(state.logs[0].category, 'supp');
  assert.equal(state.logs[0].nextDueDate, utils.shiftDaysFromToday(30));
  ui.openEditFeedModal(state.logs[0].id);
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].nextDueDate, utils.shiftDaysFromToday(30));
  assert.ok(el('dailyMedReminders').classList.contains('hidden-view'));
  assert.ok(el('dailyMedReminderDot').classList.contains('hidden-view'));
  state.logs = [medLog('latest-without-reminder', { date: today }), oldDue,
    log('legacy-completed', { category: 'med', name: '旧药品', nextDueDate: yesterday, reminderDone: true })];
  renderEveryTab();
  assert.ok(el('dailyMedReminders').classList.contains('hidden-view'));
  state.logs = [
    log('nursing-groom', { date: yesterday, mealSlot: 'care', category: 'med', careType: 'nursing',
      careProjects: ['梳毛'], nextDueDate: utils.shiftDaysFromToday(3) }),
    log('nursing-teeth', { date: yesterday, mealSlot: 'care', category: 'med', careType: 'nursing',
      careProjects: ['刷牙'], nextDueDate: utils.shiftDaysFromToday(4) })
  ];
  ui.renderMedReminderBanner();
  assert.equal(el('dailyMedReminders').querySelector('summary .med-reminder-copy strong').textContent, '2 项护理提醒');
  assert.equal(el('dailyMedReminders').querySelector('summary .med-reminder-copy p').textContent, '梳毛 3天后 · 刷牙 4天后');
  assert.deepEqual(Array.from(el('dailyMedReminders').querySelectorAll('.med-reminder-list .med-reminder-icon use'),
    use => use.getAttribute('href')), ['#nursing-comb', '#nursing-toothbrush']);
  assert.ok(!el('dailyMedReminders').querySelector('details').open);
  el('dailyMedReminders').querySelector('summary').click();
  ui.renderMedReminderBanner();
  assert.ok(el('dailyMedReminders').querySelector('details').open);
  el('dailyMedReminders').querySelector('[data-record-reminder="nursing-groom"]').click();
  assert.equal(el('feedForm').dataset.careType, 'nursing');
  assert.ok(el('feedForm').querySelector('[data-nursing-project][value="梳毛"]').checked);
  ui.closeFeedModal();
  for (const days of [31, 180, 365]) {
    state.logs = [medLog('interval-' + days, {
      date: today, nextDueDate: utils.shiftDaysFromToday(days), reminderDays: days
    })];
    ui.renderDailyView();
    assert.match(el('dailyFeedTimeline').textContent, new RegExp(days + '天后'));
  }
  state.logs = [
    medLog('overdue-med-detail', { date: today, nextDueDate: yesterday }),
    log('overdue-nursing-detail', { date: today, mealSlot: 'care', category: 'med',
      careType: 'nursing', careProjects: ['梳毛'], nextDueDate: yesterday })
  ];
  renderEveryTab();
  assert.equal(el('dailyFeedTimeline').querySelectorAll('.daily-record-next[data-reminder-tone="danger"]').length, 2);
  assert.equal((el('dailyFeedTimeline').textContent.match(/已逾期 1 天/g) || []).length, 2);
  assert.equal((el('dailyMedReminders').querySelector('.med-reminder-list').textContent.match(/已逾期 1 天/g) || []).length, 2);
  const careBatch = make('care-tablet', 1, '片', { category: 'med' });
  const medicineBadge = w.MeowPantry.getPalatabilityBadgeInfo({ category: 'med', palatability: 'love' });
  assert.equal(medicineBadge.label, '顺利');
  assert.equal(medicineBadge.emoji, '😊');
  reset(careBatch);
  ui.openFeedModal(careBatch.id, today);
  assert.match(el('feedModalTitle').textContent, /记录用药/);
  assert.equal(el('saveFeedBtn').textContent, '保存用药记录');
  assert.equal(el('feedStockLabel').textContent, '商品批次');
  set('feedStockSelect', '');
  assert.ok(el('feedDeductBox').classList.contains('hidden-view'));
  assert.ok(el('feedDeductStock').disabled);
  assert.equal(el('feedCareDeductHelp').textContent, '选择药品批次后可扣减');
  set('feedStockSelect', careBatch.id);
  assert.ok(el('feedDeductStock').checked);
  assert.equal(el('feedMedicationOutcome').value, '');
  assert.deepEqual(Array.from(el('feedMedicationOutcomeChoices').children, button => button.textContent),
    ['😊顺利', '🥺需哄喂', '😣抗拒', '🤮吐了']);
  const medicationChoice = el('feedMedicationOutcomeChoices').querySelector('[data-outcome="smooth"]');
  assert.ok(Array.from(el('feedMedicationOutcomeChoices').children).every(button => button.getAttribute('aria-pressed') === 'false'));
  medicationChoice.click();
  assert.equal(el('feedMedicationOutcome').value, 'smooth');
  medicationChoice.click();
  assert.equal(el('feedMedicationOutcome').value, '');
  const medReminders = el('feedMedicationReminderChoices');
  assert.deepEqual(Array.from(medReminders.children, button => button.textContent),
    ['不设', '30天后', '60天后', '90天后', '自定义']);
  medReminders.querySelector('[data-medication-reminder="60"]').click();
  assert.equal(el('feedNextReminderDays').value, '60');
  assert.equal(medReminders.querySelector('[data-medication-reminder="60"]').getAttribute('aria-pressed'), 'true');
  set('feedNextReminderDays', '180');
  assert.equal(medReminders.querySelector('[data-medication-reminder="180"]').getAttribute('aria-pressed'), 'true');
  assert.match(el('feedPortionChips').querySelector('[data-frac="0.5"]').textContent, /半片/);
  set('feedMedicationOutcome', 'coaxed');
  medReminders.querySelector('[data-medication-reminder="custom"]').click();
  assert.equal(el('feedNextReminderDays').value, 'custom');
  set('feedCustomReminderDays', '10');
  set('feedAmountInput', '半片');
  set('feedMedicationUsageMode', 'continuous');
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].medicationOutcome, 'coaxed');
  assert.equal(state.logs[0].deductedFrac, 0.5);
  assert.equal(state.logs[0].reminderDays, 10);
  ui.openEditFeedModal(state.logs[0].id);
  assert.equal(medReminders.querySelector('[data-medication-reminder="10"]').getAttribute('aria-pressed'), 'true');
  ui.closeFeedModal();
  ui.openFeedModal(careBatch.id, today);
  assert.match(el('chipLastPortion').textContent, /上次用量：半片/);
  const halfTablet = el('feedPortionChips').querySelector('[data-frac="0.5"]');
  halfTablet.click();
  assert.equal(halfTablet.getAttribute('aria-pressed'), 'true');
  assert.equal(halfTablet.querySelector('.care-chip-check'), null);
  assert.equal(el('chipLastPortion').getAttribute('aria-pressed'), 'false');
  set('feedAmountInput', '1片');
  set('feedMedicationUsageMode', 'single');
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedCareDeductHelp').textContent, /没有足够的新片/);
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].deductedFrac, 0);
  assert.equal(byId(careBatch.id).openRemainFraction, 0.5);

  const supplementBatch = make('care-supplement', 1, '瓶', { category: 'supp', subtype: '粉剂', feedUsageUnit: '勺', feedUsagePerItem: 20 });
  const supplementTablet = make('care-supp-tablet', 2, '片', { category: 'supp', subtype: '片剂' });
  const supplementLiquid = make('care-supp-liquid', 1, '瓶', { category: 'supp', subtype: '液体', feedUsageUnit: 'ml', feedUsagePerItem: 20 });
  const foodBatch = make('care-food', 2, '袋', { category: 'dry' });
  const archiveDose = make('care-archive', 0, '支', { category: 'med' });
  reset(supplementBatch, supplementTablet, supplementLiquid, foodBatch, archiveDose, careBatch);
  const stockOptions = () => Array.from(el('feedStockSelect').options, option => option.value);
  ui.openFeedModal(careBatch.id, today, false, true);
  assert.ok(el('feedStockSelect').disabled);
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  assert.equal(el('feedItemId').value, '');
  assert.ok(!el('feedStockSelect').disabled);
  assert.equal(el('feedCategorySelect').value, 'supp');
  ui.closeFeedModal();
  ui.openFeedModal(foodBatch.id, today);
  assert.equal(el('feedNameLabel').textContent, '商品名');
  assert.deepEqual(stockOptions(), ['', '__unstocked__', foodBatch.id]);
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  assert.equal(el('feedMealSelection').textContent, '用药');
  assert.equal(el('feedMealChoices').querySelector('[data-meal-slot="care"]').textContent, '用药·营养·护理');
  assert.equal(el('feedNameLabel').textContent, '药品名称');
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedNameInput').value, '');
  assert.deepEqual(stockOptions(), ['', careBatch.id]);
  assert.equal(el('feedStockSearchStatus').textContent, '1 个在库批次');
  assert.equal(el('feedStockResults').querySelector('.feed-stock-group-label'), null);
  assert.match(el('feedStockManualChoices').textContent, /记录未入库药品.*填写名称、用量 · 不扣库存/);
  assert.equal(el('feedStockResults').querySelector('[data-feed-stock-id="' + archiveDose.id + '"]'), null);
  set('feedNoteInput', '共同备注');
  el('feedAmountInput').dispatchEvent(new w.Event('invalid'));
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  assert.equal(el('feedDateInput').value, today);
  assert.equal(el('feedNoteInput').value, '共同备注');
  assert.equal(el('feedModalTitle').textContent, '记录营养品');
  assert.equal(el('feedMealSelection').textContent, '营养品');
  assert.equal(el('feedModalIcon').querySelector('use').getAttribute('href'), '#ui-bottle');
  assert.equal(el('saveFeedBtn').textContent, '保存营养品记录');
  assert.equal(el('feedAmountInput').placeholder, '例如：1勺、2粒');
  assert.deepEqual(stockOptions(), ['', supplementBatch.id, supplementTablet.id, supplementLiquid.id]);
  assert.equal(el('feedStockSearchStatus').textContent, '3 个在库批次');
  assert.match(el('feedStockManualChoices').textContent, /记录未入库营养品.*填写名称、用量 · 不扣库存/);
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  assert.ok(!el('feedMedicationOutcomeField').classList.contains('hidden-view'));
  assert.deepEqual(Array.from(el('feedMedicationOutcomeChoices').children, button => button.textContent),
    ['😊顺利', '🥺需哄喂', '😣抗拒', '🤮吐了']);
  const visiblePortions = () => Array.from(el('feedPortionChips').querySelectorAll('button:not(.hidden-view)'), button => button.textContent.trim());
  assert.deepEqual(visiblePortions(), ['1份', '2份']);
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="medication"]').click();
  assert.deepEqual(Array.from(el('feedMedicationOutcomeChoices').children, button => button.textContent),
    ['😊顺利', '🥺需哄喂', '😣抗拒', '🤮吐了']);
  assert.equal(el('feedAmountError').textContent, '请填写喂食份量或选择下方快捷份量');
  assert.equal(el('feedNextReminderDays').value, '0');
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  el('feedStockChoices').querySelector('[data-feed-stock-id="' + supplementBatch.id + '"]').click();
  assert.equal(el('feedItemId').value, supplementBatch.id);
  assert.equal(el('feedCategorySelect').value, 'supp');
  assert.equal(el('feedNameInput').value, supplementBatch.name);
  assert.equal(el('feedBrandInput').value, supplementBatch.brand);
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedDeductStock').disabled, true);
  assert.match(el('feedCareDeductHelp').textContent, /请填写份量/);
  assert.deepEqual(visiblePortions(), ['半勺', '1勺', '2勺']);
  el('feedStockChoices').querySelector('[data-feed-stock-id="' + supplementTablet.id + '"]').click();
  assert.deepEqual(visiblePortions(), ['1片', '2片']);
  el('feedStockChoices').querySelector('[data-feed-stock-id="' + supplementLiquid.id + '"]').click();
  assert.deepEqual(visiblePortions(), ['1ml', '2ml', '1泵']);
  assert.equal(ui.parseFeedPortion('1ml', supplementLiquid).fraction, 0.05);
  el('feedPortionChips').querySelector('[data-portion="1泵"]').click();
  assert.ok(el('feedDeductStock').disabled);
  assert.match(el('feedCareDeductHelp').textContent, /无法换算/);
  el('feedMealChoices').querySelector('[data-meal-slot="breakfast"]').click();
  assert.equal(el('feedNameLabel').textContent, '商品名');
  assert.equal(el('feedItemId').value, '');
  assert.equal(el('feedBrandInput').value, '');
  assert.equal(el('feedAmountInput').value, '');
  assert.equal(el('feedCategorySelect').value, 'dry');
  assert.deepEqual(stockOptions(), ['', '__unstocked__', foodBatch.id]);
  assert.ok(!el('feedDeductStock').checked);
  ui.closeFeedModal();

  ui.openFeedModal(supplementBatch.id, today);
  assert.equal(el('feedModalTitle').textContent, '记录营养品');
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  el('feedPortionChips').querySelector('[data-portion="1勺"]').click();
  if (!el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedMedicationOutcomeChoices').querySelector('[data-outcome="smooth"]').click();
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].category, 'supp');
  assert.equal(state.logs[0].medicationOutcome, 'smooth');
  assert.equal(state.logs[0].nextDueDate, '');
  assert.equal(state.logs[0].deductedFrac, 0.05);
  ui.renderDailyView();
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-medication-outcome').textContent, '😊');
  assert.equal(el('dailyFeedTimeline').querySelector('.daily-medication-outcome').getAttribute('aria-label'), '顺利');
  ui.openEditFeedModal(state.logs[0].id);
  assert.match(el('feedModalTitle').textContent, /编辑营养品记录/);
  assert.ok(el('medNextReminderBox').classList.contains('hidden-view'));
  ui.closeFeedModal();

  ui.openFeedModal('', today, true);
  el('feedMealChoices').querySelector('[data-meal-slot="care"]').click();
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="supplement"]').click();
  el('feedStockManualChoices').querySelector('button').click();
  assert.equal(el('feedManualTitle').textContent, '记录未入库营养品');
  set('feedNameInput', '未入库营养品');
  set('feedAmountInput', '1份');
  el('feedForm').requestSubmit();
  assert.equal(state.logs[0].category, 'supp');
  assert.equal(state.logs[0].name, '未入库营养品');
  assert.equal(state.logs[0].nextDueDate, '');
  assert.equal(state.logs[0].deductedFrac, 0);

  const legacyCare = domain.sanitizeLog({ mealSlot: 'care', date: today, note: '旧备注' });
  assert.equal(legacyCare.careType, 'nursing');
  assert.equal(legacyCare.amount, '');
  assert.equal(legacyCare.note, '旧备注');
  assert.equal(domain.sanitizeLog({ mealSlot: 'care', amount: '半支' }).careType, 'medication');
  reset(careBatch);
  ui.openFeedModal(careBatch.id, today);
  set('feedNoteInput', '状态配合');
  el('feedCareTypeGroup').querySelector('[data-feed-care-type="nursing"]').click();
  assert.equal(el('feedDateInput').value, today);
  assert.equal(el('feedNoteInput').value, '状态配合');
  assert.equal(el('feedNameInput').value, '');
  assert.equal(el('feedNameInput').required, false);
  assert.equal(el('saveFeedBtn').textContent, '保存护理记录');
  assert.match(el('feedNursingProjects').querySelector('legend').textContent, /可多选/);
  assert.ok(el('feedNursingSuggestion').classList.contains('hidden-view'));
  const project = name => Array.from(el('feedNursingProjects').querySelectorAll('input[type="checkbox"]'))
    .find(input => input.value === name);
  assert.deepEqual(Array.from(el('feedNursingProjects').querySelectorAll('.care-chip-copy use'), use => use.getAttribute('href')),
    ['#nursing-comb', '#nursing-clippers', '#nursing-ear', '#nursing-toothbrush', '#nursing-bath', '#nursing-paw']);
  assert.ok(Array.from(el('feedNursingProjects').querySelectorAll('.nursing-project-icon'))
    .every(icon => icon.getAttribute('width') === '18' && icon.getAttribute('height') === '18'));
  assert.equal(project('清理眼屎'), undefined);
  project('剪指甲').click();
  assert.equal(project('剪指甲').closest('label').querySelector('.care-chip-check'), null);
  assert.match(el('feedNursingSuggestion').textContent, /建议 14天后/);
  assert.equal(el('feedNextReminderDays').value, '14');
  assert.equal(el('feedNursingReminderChoices').querySelector('[data-nursing-reminder="14"] .care-chip-check'), null);
  assert.equal(el('feedNursingReminderChoices').querySelector('small'), null);
  project('梳毛').click();
  assert.ok(project('剪指甲').checked && project('梳毛').checked);
  assert.match(el('feedNursingSuggestion').textContent, /建议 3天后/);
  assert.equal(el('feedNextReminderDays').value, '3');
  el('feedNursingReminderChoices').querySelector('[data-nursing-reminder="7"]').click();
  project('剪指甲').click();
  assert.equal(el('feedNextReminderDays').value, '7', 'Manual reminder choice must survive changes to projects');
  assert.equal(el('feedNursingReminderChoices').querySelector('[data-nursing-reminder="7"]').getAttribute('aria-pressed'), 'true');
  project('其他').click();
  set('feedNursingOther', '擦脚');
  set('feedNextReminderDays', '3');
  el('feedForm').requestSubmit();
  const nursing = state.logs[0];
  assert.equal(nursing.careType, 'nursing');
  assert.deepEqual(Array.from(nursing.careProjects), ['梳毛', '擦脚']);
  assert.equal(nursing.nextDueDate, utils.shiftDaysFromToday(3));
  assert.equal(nursing.deductedFrac, 0);
  assert.equal(nursing.note, '状态配合');
  const nursingRows = Array.from(el('dailyFeedTimeline').querySelectorAll('.daily-record--nursing'));
  assert.deepEqual(nursingRows.map(row => row.querySelector('.daily-record-name').textContent), ['梳毛 状态配合', '擦脚 状态配合'], '短备注跟在名字后面');
  assert.deepEqual(nursingRows.map(row => row.querySelector('.daily-record-amount strong').textContent), ['1次', '1次']);
  assert.ok(nursingRows.every(row => /^\d{2}:\d{2}$/.test(row.querySelector('.daily-record-time').textContent)));
  assert.ok(nursingRows.every(row => !row.querySelector('.daily-record-amount svg') &&
    row.querySelector('.daily-record-timeline use').getAttribute('href') === '#feed-paw-solid'));
  assert.ok(nursingRows.every(row => row.querySelector('.daily-record-slot').textContent === '护理' && !row.querySelector('.daily-record-brand')));
  assert.ok(nursingRows.every(row => row.querySelector('.daily-record-more use').getAttribute('href') === '#ui-more-vertical'));
  nursingRows[0].querySelector('.daily-record-more').click();
  assert.ok(nursingRows[0].querySelector('.daily-record-menu').open);
  assert.deepEqual(Array.from(nursingRows[0].querySelectorAll('.daily-record-menu-items button'), button => button.textContent),
    ['编辑', '删除']);
  assert.deepEqual(Array.from(nursingRows[0].querySelectorAll('.daily-record-menu-items .icon-tile use'), use => use.getAttribute('href')),
    ['#ui-pencil', '#ui-trash-2'], 'the record menu uses the same icon rows as the pantry card menu');
  assert.deepEqual(nursingRows.map(row => row.querySelector('.daily-record-thumb--nursing use').getAttribute('href')),
    ['#nursing-comb', '#nursing-paw']);
  ui.switchTab('stats');
  assert.deepEqual(Array.from(el('recent30CareBox').querySelectorAll('.care-projects use'),
    use => use.getAttribute('href')), ['#nursing-comb', '#nursing-paw']);
  ui.switchTab('daily');
  assert.deepEqual(Array.from(el('dailyMedReminders').querySelectorAll('.med-reminder-name .nursing-project-icon use'),
    use => use.getAttribute('href')), ['#nursing-comb', '#nursing-paw']);
  assert.equal(w.MeowPantry.Stats.computeOverviewMetrics(state.items, state.logs).recent30.nursing.length, 1);
  ui.openEditFeedModal(nursing.id);
  assert.ok(project('梳毛').checked);
  assert.ok(!el('feedNoteField').classList.contains('is-empty'));
  assert.equal(el('feedNoteInput').value, '状态配合');
  assert.equal(el('feedNursingOther').value, '擦脚');
  assert.equal(el('feedNextReminderDays').value, '3');
  ui.closeFeedModal();
  ui.openFeedModal(careBatch.id, today);
  assert.ok(el('feedNursingSuggestion').classList.contains('hidden-view'), 'Suggestion must not leak into medication mode');
  ui.closeFeedModal();

  assert.equal(utils.formatRelativeYearDate('2026-12-20', '2026-11-20'), '12月20日');
  assert.equal(utils.formatRelativeYearDate('2027-05-19', '2026-11-20'), '2027-05-19');


  ui.switchTab('pantry');
  assert.ok(el('openAddModalBtn').classList.contains('ios-btn-primary'));
  const header = w.document.querySelector('.app-header');
  assert.deepEqual(Array.from(header.children, node => node.id), ['navBtnSettings'],
    'the app header is only the settings gear; the name and logo moved out');
  assert.ok(el('navBtnSettings').querySelector('.header-settings-icon'));
  for (const id of ['viewPantry', 'viewDaily', 'viewStats', 'viewSettings']) {
    assert.ok(el(id).querySelector('.hang-tag .page-title'), id + ' carries the hanging title tag');
  }
  assert.equal(el('openAddModalBtn').closest('main').id, 'viewPantry');
  for (const tab of ['daily', 'stats', 'settings']) {
    ui.switchTab(tab);
    assert.ok(el('openAddModalBtn').closest('.hidden-view'));
  }
  assert.equal(el('openProfileEditor'), null);
  assert.equal(el('profileForm'), null);
  assert.equal(el('globalEditModeToggle'), null);
  assert.deepEqual(Array.from(el('openAddModalBtn').parentElement.children, node => node.id), ['openAddModalBtn']);
  ui.switchTab('stats');
  el('statsSubTabSwitch').querySelector('[data-stats-subtab="pal"]').click();
  assert.equal(el('statsSubTabSwitch').querySelector('[data-stats-subtab="pal"]').getAttribute('aria-pressed'), 'true');
  el('statsSubTabSwitch').querySelector('[data-stats-subtab="stock"]').click();
  assert.equal(el('statsScopeBar'), null);
  const categoryJump = el('categoryStatsGrid').querySelector('.forecast-category');
  assert.equal(categoryJump.tagName, 'BUTTON');
  categoryJump.click();
  assert.equal(state.activeTab, 'pantry');
  assert.equal(state.catFilter, categoryJump.dataset.jumpCat);
  ui.switchTab('settings');
  const backupBannerNode = el('unbackedBanner');
  const quickBackupButtonNode = el('quickBackupNowBtn');
  const assertBackupBannerPlacement = () => {
    for (const tab of ['pantry', 'daily', 'stats', 'settings']) {
      const wasHidden = backupBannerNode.classList.contains('hidden-view');
      ui.switchTab(tab);
      const host = el('view' + (tab === 'settings' ? 'Pantry' : tab[0].toUpperCase() + tab.slice(1)));
      assert.equal(backupBannerNode.previousElementSibling, host.querySelector('.page-hero-card'));
      assert.equal(el('unbackedBanner'), backupBannerNode);
      assert.equal(el('quickBackupNowBtn'), quickBackupButtonNode);
      assert.equal(w.document.querySelectorAll('#unbackedBanner').length, 1);
      assert.equal(backupBannerNode.classList.contains('hidden-view'), wasHidden);
      if (tab === 'daily') assert.equal(backupBannerNode.nextElementSibling, el('dailyMedReminders'));
      if (tab === 'stats') assert.ok(backupBannerNode.nextElementSibling.classList.contains('feeding-tabs'));
      if (tab === 'settings') assert.ok(backupBannerNode.closest('.hidden-view'));
    }
  };
  // 前面步骤触发的后台保存可能还在进行；等完整提交追上内存版本后，再直接改内存设置。
  // 否则保存完成时会把改动误判为未保存修改而进入只读保护（慢速 CI 上固定等待不可靠）。
  for (let i = 0; i < 1000; i++) {
    const saveState = storage.getSaveState();
    if (saveState.fullRevision >= saveState.memoryRevision && !saveState.retrying) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.ok(!storage.isSessionProtected(), 'background save settled without protecting the session');
  state.settings.unsavedChangesCount = 0;
  state.settings.lastBackupDate = '';
  state.settings.lastJsonExportAt = '';
  state.settings.lastCompleteBackupAt = '';
  ui.renderSettingsView();
  assert.equal(w.document.querySelector('#viewSettings .page-title').textContent, '设置');
  assert.match(w.document.querySelector('#viewSettings .settings-backup-help').textContent,
    /数据仅保存在本机，请定期备份到电脑或云盘/, 'backup guidance remains available in settings');
  assert.equal(el('settingsZipBackupBtn').classList.contains('ios-btn-primary'), true);
  assert.equal(el('settingsZipBackupBtn').querySelector('span').textContent.trim(), '立即备份');
  assert.ok(el('settingsZipBackupBtn').querySelector('[data-lucide="download"]'));
  assert.equal(el('openBackupRestoreBtn').textContent.trim(), '导入与恢复');
  assert.ok(el('openBackupRestoreBtn').querySelector('[data-lucide="upload"]'));
  assert.equal(w.document.getElementById('settingsBackupNowBtn'), null);
  assert.equal(w.document.getElementById('settingsLightBackupBtn'), null);
  assert.equal(w.document.getElementById('exportJsonBtn'), null);
  const exportButtons = [...w.document.querySelectorAll('#viewSettings .settings-export-grid > button')];
  assert.deepEqual(exportButtons.map(button => button.id), [
    'exportCsvBtn', 'exportLogsCsvBtn', 'copySummaryBtn', 'settingsOpenHistoryBtn'
  ]);
  assert.deepEqual(exportButtons.map(button => button.querySelector('span').textContent.trim()), [
    '库存盘点 .csv', '每日记录 .csv', '复制在库清单', '库存操作历史'
  ]);
  assert.equal(el('settingsOpenHistoryBtn').querySelector('.settings-chevron'), null);
  assert.ok(el('settingsOpenHistoryBtn').querySelector('[data-lucide="history"]'));
  const settingsCss = fs.readFileSync(path.join(root, 'css/styles.css'), 'utf8');
  assert.ok(el('settingsBackupTitle').querySelector('[data-lucide="shield-check"]'));
  assert.equal(el('settingsBackupTitle').textContent.trim(), '备份与恢复');
  // The rule that takes effect is in profile.css: a 32px gear with a 44px tap area.
  const profileCss = fs.readFileSync(path.join(root, 'css/profile.css'), 'utf8');
  const settingsPageCss = fs.readFileSync(path.join(root, 'css/settings.css'), 'utf8');
  assert.match(profileCss, /body \.app-header \.header-settings-btn\s*\{[^}]*width:\s*32px;[^}]*height:\s*32px;/);
  assert.match(profileCss, /body \.app-header \.header-settings-btn::before\s*\{[^}]*inset:\s*-6px/);
  const backupButtons = [...w.document.querySelectorAll('#viewSettings .settings-backup-actions > button')];
  assert.deepEqual(backupButtons.map(button => button.id), [
    'settingsZipBackupBtn', 'openBackupRestoreBtn'
  ]);
  assert.equal(backupButtons.filter(button => button.classList.contains('ios-btn-primary')).length, 1);
  assert.ok(backupButtons[1].classList.contains('ios-btn-secondary'));
  assert.match(settingsPageCss, /#viewSettings \.settings-backup-card \.settings-backup-actions > \.ios-btn\s*\{[^}]*height:\s*48px/);
  assert.match(settingsCss, /\.settings-backup-actions \.settings-backup-action-icon\s*\{[^}]*width:\s*18px;[^}]*height:\s*18px;/);
  assert.match(settingsCss,
    /#viewSettings \.settings-backup-actions > \.settings-backup-primary\s*\{[^}]*background:\s*var\(--color-primary\);[^}]*color:\s*var\(--text-on-accent\);/);
  assert.match(settingsPageCss, /#viewSettings \.settings-export-grid > \.ios-btn\s*\{[^}]*height:\s*46px/);
  assert.match(settingsCss, /\.settings-export-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.doesNotMatch(settingsCss, /settings-export-grid #settingsOpenHistoryBtn\s*\{\s*grid-column/);
  assert.equal(el('viewSettings').querySelector('.settings-backup-help').textContent.trim(),
    '数据仅保存在本机，请定期备份到电脑或云盘。');
  assert.ok(el('backupFileEstimate'));
  assert.equal(w.document.querySelectorAll('#viewSettings .settings-backup-help').length, 1);
  assert.doesNotMatch(el('viewSettings').querySelector('.settings-backup-card').textContent,
    /轻量 JSON|兼容 JSON|更多备份选项|技术明细/);
  assert.equal(el('viewSettings').querySelector('.settings-photo-backup-note'), null);
  assert.equal(w.document.getElementById('backupTechnicalDetails'), null);
  assert.equal(w.document.getElementById('backupPhotoSize'), null);
  assert.equal(w.document.getElementById('storageStatusText'), null);
  assert.ok(!el('backupNoticeDot').classList.contains('hidden-view'), 'never backed up shows the gear dot');
  assert.ok(!el('backupStatusCard').classList.contains('hidden-view'));
  assert.ok(el('backupStatusCard').classList.contains('is-warning'));
  assert.ok(el('backupStatusCard').classList.contains('is-stale'));
  assert.ok(el('backupLatestStatus').classList.contains('hidden-view'));
  assert.equal(el('backupStatusTitle').textContent, '还没有备份过');
  assert.equal(el('backupStatusTime').textContent, '请先备份一次');
  const previousSnapshotState = state.storageHealth.hasPreRestoreSnapshot;
  const previousSnapshotTime = state.storageHealth.preRestoreSnapshotTime;
  state.storageHealth.hasPreRestoreSnapshot = false;
  state.storageHealth.preRestoreSnapshotTime = '';
  ui.renderSettingsView();
  assert.ok(el('undoOverwriteWrap').classList.contains('hidden-view'));
  state.storageHealth.hasPreRestoreSnapshot = true;
  state.storageHealth.preRestoreSnapshotTime = '2024-12-10 13:33';
  ui.renderSettingsView();
  assert.ok(!el('undoOverwriteWrap').classList.contains('hidden-view'));
  assert.equal(el('undoOverwriteWrap').querySelector('.settings-snapshot-info strong').textContent, '上次操作前快照');
  assert.equal(el('undoSnapshotTimeText').textContent, '2024-12-10 13:33');
  assert.equal(el('undoOverwriteBtn').textContent.trim(), '撤销上次操作');
  // Earlier feed steps can leave a finish/redeem confirm open or still settling; clear it so this click owns the dialog.
  ui.closeConfirm();
  await settle();
  const undoClickErrors = [];
  const recordUndoClickError = event => undoClickErrors.push(String(event.error && event.error.stack || event.message));
  w.addEventListener('error', recordUndoClickError);
  el('undoOverwriteBtn').click();
  w.removeEventListener('error', recordUndoClickError);
  assert.equal(el('confirmTitle').textContent, '撤销上次操作？', 'undo click diagnostics: ' + JSON.stringify({
    errors: undoClickErrors,
    disabled: el('undoOverwriteBtn').disabled,
    canMutate: storage.canMutate(),
    confirmOpen: !el('confirmModalBackdrop').classList.contains('hidden-view')
  }));
  assert.equal(el('confirmMessage').textContent,
    '将用 2024-12-10 13:33 的快照覆盖当前数据，此时间之后新增或修改的内容会丢失。');
  assert.equal(el('confirmOkBtn').textContent, '确认撤销');
  assert.equal(el('confirmCancelBtn').textContent, '取消');
  el('confirmCancelBtn').click();
  state.storageHealth.hasPreRestoreSnapshot = previousSnapshotState;
  state.storageHealth.preRestoreSnapshotTime = previousSnapshotTime;
  ui.renderSettingsView();
  const savedEstimateState = {
    items: state.items, cats: state.cats, medicalRecords: state.medicalRecords,
    profileAvatar: state.settings.profileAvatar
  };
  const originalReadPhoto = storage.readPhoto;
  const originalReadAttachment = storage.attachments.readMeta;
  const photoReads = [];
  const attachmentReads = [];
  state.items = [
    { id: 'estimate-a', category: 'dry', name: 'Estimate photo A', quantity: 1, unit: '袋',
      expDate: '', isOpened: false, photoIds: ['fixture-photo:524288'] },
    { id: 'estimate-b', category: 'dry', name: 'Estimate photo B', quantity: 1, unit: '袋',
      expDate: '', isOpened: false, photoIds: ['fixture-photo:524288'] }
  ];
  state.cats = [{id: 'estimate-cat', attachmentIds: ['fixture-attachment-a']}];
  state.medicalRecords = [{id: 'estimate-medical', attachmentIds: [
    'fixture-attachment-a', 'fixture-attachment-b'
  ]}];
  state.settings.profileAvatar = 'data:image/jpeg;base64,QUJD';
  storage.readPhoto = async id => {
    photoReads.push(id);
    return new w.Blob([new Uint8Array(512 * 1024)], {type: 'image/jpeg'});
  };
  storage.attachments.readMeta = async id => {
    attachmentReads.push(id);
    const size = id === 'fixture-attachment-a' ? 256 * 1024 : 128 * 1024;
    return {id, byteSize: size, mimeType: 'image/jpeg', sha256: 'f'.repeat(64)};
  };
  ui.renderSettingsView();
  const estimateDeadline = Date.now() + 5000;
  while (Date.now() < estimateDeadline && el('backupFileEstimate').classList.contains('hidden-view')) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.match(el('backupFileEstimate').textContent, /^备份文件约 \d+ KB$/);
  assert.ok(Number(el('backupFileEstimate').textContent.match(/(\d+) KB$/)[1]) >= 896);
  assert.ok(Number(el('backupFileEstimate').textContent.match(/(\d+) KB$/)[1]) < 1000);
  assert.deepEqual(photoReads, ['fixture-photo:524288']);
  assert.deepEqual(attachmentReads.sort(), ['fixture-attachment-a', 'fixture-attachment-b']);
  const shownEstimate = el('backupFileEstimate').textContent;
  ui.renderSettingsView();
  ui.renderSettingsView();
  assert.equal(el('backupFileEstimate').textContent, shownEstimate);
  assert.ok(!el('backupFileEstimate').classList.contains('hidden-view'));
  assert.equal(photoReads.length, 1, 'unchanged data reuses the estimate instead of re-reading every file');
  assert.equal(attachmentReads.length, 2);
  const largePhotoReads = [];
  state.items = state.items.map(item => ({...item, photoIds: ['fixture-large-photo:2097152']}));
  storage.readPhoto = async id => {
    largePhotoReads.push(id);
    return new w.Blob([new Uint8Array(2 * 1024 * 1024)], {type: 'image/jpeg'});
  };
  ui.renderSettingsView();
  const largeEstimateDeadline = Date.now() + 5000;
  while (Date.now() < largeEstimateDeadline &&
      !/ MB$/.test(el('backupFileEstimate').textContent)) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(el('backupFileEstimate').textContent, '备份文件约 2.5 MB',
    'sizes use 1 MB = 1,000,000 bytes, like the browser download bar');
  assert.deepEqual(largePhotoReads, ['fixture-large-photo:2097152']);
  state.items = state.items.map(item => ({...item, photoIds: []}));
  state.cats = [];
  state.medicalRecords = [];
  state.settings.profileAvatar = 'data:image/jpeg;base64,' + Buffer.alloc(768 * 1024).toString('base64');
  ui.renderSettingsView();
  const avatarEstimateDeadline = Date.now() + 5000;
  while (Date.now() < avatarEstimateDeadline &&
      !/ KB$/.test(el('backupFileEstimate').textContent)) await new Promise(resolve => setTimeout(resolve, 0));
  const avatarKb = Number(el('backupFileEstimate').textContent.match(/(\d+) KB$/)[1]);
  assert.ok(avatarKb >= 768 && avatarKb < 900, 'the profile avatar is counted once in the backup estimate');
  state.items = state.items.map(item => ({...item, photoIds: ['missing-photo:64']}));
  storage.readPhoto = async () => { throw new Error('fixture photo unavailable'); };
  ui.renderSettingsView();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.ok(el('backupFileEstimate').classList.contains('hidden-view'));
  storage.readPhoto = originalReadPhoto;
  storage.attachments.readMeta = originalReadAttachment;
  state.items = savedEstimateState.items;
  state.cats = savedEstimateState.cats;
  state.medicalRecords = savedEstimateState.medicalRecords;
  state.settings.profileAvatar = savedEstimateState.profileAvatar;
  const medicalRecordsForBackupStatus = state.medicalRecords;
  state.medicalRecords = [];
  ui.renderSettingsView();
  const canMutateStorage = w.MeowPantry.Storage.canMutate;
  w.MeowPantry.Storage.canMutate = () => false;
  ui.renderSettingsView();
  assert.equal(el('backupStatusIssue').textContent, '当前为只读保护，无法安全写入本机数据。');
  assert.ok(!el('backupStatusIssue').classList.contains('hidden-view'));
  assert.ok(el('backupFileEstimate').classList.contains('hidden-view'));
  w.MeowPantry.Storage.canMutate = canMutateStorage;
  const writeWarning = el('storageWriteWarning');
  const oldWarningText = writeWarning.textContent;
  const oldWarningHidden = writeWarning.classList.contains('hidden-view');
  writeWarning.textContent = '主数据无法核对，已暂停写入以保护当前数据。';
  writeWarning.classList.remove('hidden-view');
  ui.renderSettingsView();
  assert.equal(el('backupStatusIssue').textContent, writeWarning.textContent);
  writeWarning.textContent = oldWarningText;
  writeWarning.classList.toggle('hidden-view', oldWarningHidden);
  const getPreviewSources = w.MeowPantry.Storage.getPreviewSources;
  w.MeowPantry.Storage.getPreviewSources = () => ({settings: '无法核对', mixed: false});
  ui.renderSettingsView();
  assert.match(el('backupStatusIssue').textContent, /数据无法完整核对/);
  assert.ok(el('backupFileEstimate').classList.contains('hidden-view'));
  w.MeowPantry.Storage.getPreviewSources = getPreviewSources;
  state.medicalRecords = medicalRecordsForBackupStatus;
  ui.renderSettingsView();
  assert.equal(el('viewSettings').querySelector('.settings-panel').lastElementChild, el('clearAllDataBtn'));
  const previousCompleteBackupAt = state.settings.lastCompleteBackupAt;
  const previousJsonExportAt = state.settings.lastJsonExportAt;
  state.settings.lastCompleteBackupAt = '2024-01-02T03:04:05+09:00';
  state.settings.lastJsonExportAt = '';
  ui.renderSettingsView();
  assert.ok(!el('backupLatestStatus').classList.contains('hidden-view'));
  assert.ok(el('backupStatusCard').classList.contains('hidden-view'));
  assert.equal(el('backupLatestStatusText').textContent, '已备份');
  assert.equal(el('backupLatestStatusTime').textContent, '2024-01-02 03:04');
  assert.ok(el('settingsZipBackupBtn').classList.contains('is-quiet'));
  state.settings.lastCompleteBackupAt = previousCompleteBackupAt;
  state.settings.lastJsonExportAt = previousJsonExportAt;
  state.settings.lastBackupDate = '2024-01-02';
  ui.renderSettingsView();
  assert.equal(el('backupLatestStatusTime').textContent, '2024-01-02');
  assert.ok(el('backupStatusCard').classList.contains('hidden-view'));
  state.settings.lastBackupDate = '';
  const beforeClear = state.items.length;
  el('clearAllDataBtn').click();
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(state.items.length, beforeClear);
  el('confirmCancelBtn').click();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(state.items.length, beforeClear);
  assertBackupBannerPlacement();
  state.settings.unsavedChangesCount = 101;
  ui.renderSettingsView();
  assert.equal(el('backupNoticeDot').textContent, '');
  assert.ok(!el('backupNoticeDot').classList.contains('hidden-view'));
  assert.match(el('backupNoticeDot').getAttribute('aria-label'), /本地更改/);
  assert.ok(el('backupStatusIssue').classList.contains('hidden-view'));
  assert.equal(el('backupStatusTitle').textContent, '还没有备份过', 'no backup on record outranks the pending count');
  assert.equal(el('backupStatusTime').textContent, '请先备份一次');
  assert.ok(!el('backupStatusCard').classList.contains('hidden-view'));
  assert.ok(el('backupLatestStatus').classList.contains('hidden-view'));
  assert.equal(el('unbackedBannerText').textContent, '还没有备份过，已有 101 次保存');
  assertBackupBannerPlacement();
  state.settings.lastBackupDate = '2024-01-02';
  ui.renderSettingsView();
  assert.match(el('backupStatusTitle').textContent, /^已 \d+ 天未备份$/);
  assert.equal(el('backupStatusTime').textContent, '101 次保存未备份');
  assert.ok(el('backupStatusCard').classList.contains('is-stale'));
  state.settings.lastBackupDate = '';
  el('dismissBackupBannerBtn').click();
  ui.renderSettingsView();
  assert.ok(el('unbackedBanner').classList.contains('hidden-view'));
  state.settings.unsavedChangesCount = 102;
  ui.renderSettingsView();
  assert.ok(el('unbackedBanner').classList.contains('hidden-view'), '「稍后」 keeps the banner away for 3 days, not just until the next save');
  w.localStorage.removeItem('meow-pantry:backup-banner-snooze-until');
  ui.renderSettingsView();
  assert.ok(!el('unbackedBanner').classList.contains('hidden-view'));
  assert.equal(el('backupNoticeDot').textContent, '');
  state.settings.unsavedChangesCount = 101;

  const backupFixtureSave = storage.isSessionProtected()
    ? await new Promise(resolve => storage.retryFullSave((ok, outcome) => resolve({ ok, outcome })))
    : { ok: await new Promise(resolve => storage.saveToStorage(true, resolve)) };
  assert.equal(backupFixtureSave.ok, true, JSON.stringify({
    message: 'synthetic backup-banner state must be a committed baseline',
    result: backupFixtureSave,
    saveState: storage.getSaveState(),
    writable: storage.canMutate()
  }));
  const originalZipExport = storage.exportZipBackup;
  const originalDownload = storage.triggerFileDownload;
  const backupRevision = storage.getSaveState().fullRevision;
  storage.exportZipBackup = callback => callback(false);
  const failedExportToastStart = toastHistory.length;
  el('settingsZipBackupBtn').click();
  await waitForToast(failedExportToastStart, /未能发起ZIP 完整备份导出/);
  assert.equal(state.settings.unsavedChangesCount, 101);
  storage.exportZipBackup = callback => {
    const confirmation = storage.captureConfirmation();
    callback(true, Object.assign({
      kind: 'complete',
      generatedAt: new Date().toISOString()
    }, confirmation));
  };
  el('quickBackupNowBtn').click();
  assert.equal(state.activeTab, 'settings', 'the backup banner opens the settings card');
  el('settingsZipBackupBtn').click();
  assert.ok(!el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(el('confirmTitle').textContent, '备份文件存好了吗？');
  el('confirmOkBtn').click();
  const backupDeadline = Date.now() + 5000;
  while (Date.now() < backupDeadline && (storage.getSaveState().fullRevision <= backupRevision ||
      state.settings.unsavedChangesCount !== 0)) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(storage.getSaveState().fullRevision > backupRevision && state.settings.unsavedChangesCount === 0,
    JSON.stringify({message: 'backup metadata commits before reporting it persisted',
      saveState: storage.getSaveState(), unsavedChangesCount: state.settings.unsavedChangesCount}));
  await settle();
  assert.equal(state.settings.unsavedChangesCount, 0);
  const badgeDeadline = Date.now() + 5000;
  while (Date.now() < badgeDeadline && !el('backupNoticeDot').classList.contains('hidden-view')) {
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  assert.ok(el('backupNoticeDot').classList.contains('hidden-view'));
  assert.ok(el('backupStatusCard').classList.contains('hidden-view'));
  assert.equal(el('backupLatestStatusText').textContent, '已备份');
  assert.match(el('backupLatestStatusTime').textContent, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  storage.exportZipBackup = originalZipExport;
  console.log('Header button variants and backup status pass');
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
