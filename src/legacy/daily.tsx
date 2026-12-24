// 把每日记录页接到旧代码上。旧代码照旧调用 UI.renderDailyView() 等函数，调用返回时页面已经更新。

import { askDeleteLog } from './log-actions';
import type { DailyActions, DailyHomeView, HistoryFilter } from '../ui/daily/types';
import { DailyPage } from '../ui/daily/DailyPage';
import { pageMounter } from '../ui/mountPage';
import { remeasureAll } from '../ui/useRemeasure';
import { buildHistoryView } from './daily-history';
import { buildRemindersView, dueReminders } from './daily-reminders';
import { buildHomeView } from './daily-view';
import { feedingAmount } from './feeding-amount';
import { legacyApp, type LegacyLog } from './globals';
import { installMealPlan } from './meal-plan-ui';

const historyPage = 12;

export function installDaily(): void {
  const app = legacyApp();
  const { Utils } = app;
  const mount = pageMounter('viewDaily');
  const mealPlan = installMealPlan();
  let weekEnd = Utils.getLocalTodayStr();
  let showingHistory = false;
  let historyFilter: HistoryFilter = 'all';
  let historyLimit = historyPage;
  let historyScroll = 0;
  let view: { home: DailyHomeView; history: ReturnType<typeof buildHistoryView> };
  let reminders: ReturnType<typeof buildRemindersView> = null;

  /** 餐单只管今天；凌晨 3 点前还算前一天。数据读不出来时不显示。 */
  const showsPlan = (today: string) => [today, Utils.getFeedingDate()].includes(selectedDate()) && !app.Storage.getPreviewSources();
  const selectedDate = () => app.state.selectedLogDate || Utils.getLocalTodayStr();

  function buildView(logs: LegacyLog[]) {
    const byDate = new Map<string, LegacyLog[]>();
    for (const log of logs) {
      if (!byDate.has(log.date)) byDate.set(log.date, []);
      byDate.get(log.date)!.push(log);
    }
    const today = Utils.getLocalTodayStr();
    // 只重算看得见的那个视图，另一个留着上次的内容
    if (!view || !showingHistory) syncWeek(selectedDate());
    return {
      home: view && showingHistory ? view.home : { ...buildHomeView(app, byDate, selectedDate(), today, weekEnd), mealPlan: showsPlan(today) ? mealPlan.view() : null },
      history: view && !showingHistory ? view.history : buildHistoryView(app, byDate, historyFilter, historyLimit, today)
    };
  }

  function show(): void {
    mount(<DailyPage home={view.home} history={view.history} reminders={reminders} showingHistory={showingHistory} actions={actions} />);
  }

  function render(): void {
    view = buildView(app.state.logs);
    show();
  }
  const update = () => app.UI.renderDailyView!();

  /** 提醒还会影响底部导航的小红点，所以不管在哪一页都要更新。 */
  function renderReminders(): void {
    const due = dueReminders(app);
    const nursing = due.some(entry => app.Domain.getCareType(entry.log) === 'nursing');
    document.getElementById('dailyMedReminderDot')!.classList.toggle('hidden-view', !due.length);
    document.getElementById('navBtnDaily')!.setAttribute('aria-label', due.length ? '每日记录，有' + (nursing ? '待办提醒' : '用药提醒') : '每日记录');
    reminders = buildRemindersView(app, due);
    show();
  }

  function syncWeek(date: string, reset = false): void {
    if (reset || date < Utils.shiftDaysFromDate(weekEnd, -6) || date > weekEnd) weekEnd = date;
  }

  const focusSelectedDay = () => document.querySelector<HTMLElement>('#dailyWeekDays [aria-current="date"]')?.focus();
  /** 自己选过日期后，新记录就记到那一天。 */
  const entryDate = () => app.state.dailyDateSelected ? app.state.selectedLogDate : undefined;
  function selectDate(date: string): void {
    app.state.dailyDateSelected = true;
    app.App.selectLogDate(date);
  }

  function openHistory(): void {
    showingHistory = true;
    update();
    window.scrollTo(0, historyScroll);
  }
  function closeHistory(): void {
    historyScroll = window.scrollY || 0;
    showingHistory = false;
    update();
    window.scrollTo(0, 0);
  }
  function filterHistory(filter: HistoryFilter): void {
    if (filter === historyFilter) return;
    historyFilter = filter;
    historyLimit = historyPage;
    historyScroll = 0;
    update();
    window.scrollTo(0, 0);
  }

  const actions: DailyActions = {
    plan: mealPlan.actions,
    add: () => app.UI.openFeedModal?.('', entryDate(), false, false, true),
    feed: itemId => app.UI.openFeedModal?.(itemId, entryDate(), false, false, true),
    shiftWeek(days) {
      const today = Utils.getLocalTodayStr();
      let date = selectedDate();
      if (days < 0 || weekEnd < today) {
        weekEnd = Utils.shiftDaysFromDate(weekEnd, days);
        if (weekEnd > today) weekEnd = today;
        const start = Utils.shiftDaysFromDate(weekEnd, -6);
        const shifted = Utils.shiftDaysFromDate(date, days);
        date = shifted < start ? start : shifted > weekEnd ? weekEnd : shifted;
      }
      selectDate(date);
      update();
    },
    goToday() {
      const today = Utils.getLocalTodayStr();
      selectDate(today);
      syncWeek(today, true);
      update();
      focusSelectedDay();
    },
    selectDay(date) { selectDate(date); update(); focusSelectedDay(); },
    editLog: logId => app.UI.openEditFeedModal?.(logId),
    deleteLog: logId => askDeleteLog(app, logId),
    recordReminder(logId) {
      const log = app.state.logs.find(entry => entry.id === logId);
      if (log) app.UI.openFeedFromReminder?.(log);
    },
    openHistory,
    closeHistory,
    filterHistory,
    loadMore() { historyLimit += historyPage; update(); },
    openHistoryDay(date) {
      selectDate(date);
      syncWeek(app.state.selectedLogDate);
      closeHistory();
      focusSelectedDay();
    }
  };

  // ui.js 比 bundle.js 晚加载，这里先建好对象，它会接着用。
  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    getFeedingAmount: (log: LegacyLog) => feedingAmount(app, log),
    mountDailyView() { view = buildView([]); show(); },
    renderDailyView: render,
    renderMedReminderBanner: renderReminders,
    syncDailyWeek: syncWeek,
    openDailyHistory: openHistory,
    closeDailyHistory: closeHistory,
    filterDailyHistory: filterHistory
  } satisfies Partial<typeof app.UI>);
  app.UI.remeasure = remeasureAll;
}
