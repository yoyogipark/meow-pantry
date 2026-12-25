// 每日记录里的「粮快吃完了」：天数和喂养分析的「粮仓储备」用同一套，提醒规则在 src/core/restock.ts。

import { markSeen, readSeen, restockNotes, type RestockNote } from '../core/restock';
import type { RestockView } from '../ui/daily/types';
import type { LegacyApp } from './globals';
import { dailyRate, staple } from './meal-plan';

/** 最近几天吃过的才算「还在吃」。 */
const recentDays = 14;

function currentNotes(app: LegacyApp): RestockNote[] {
  const { state, Utils, Forecast } = app, today = Utils.getLocalTodayStr(), from = Utils.shiftDaysFromDate(today, -recentDays);
  // 只记喂食、从没入过库的，谈不上吃完
  const stocked = new Set([...state.items, ...state.stockHistory].filter(entry => !entry.isSample).map(entry => entry.category));
  const eaten = new Set(state.logs.filter(log => log.date >= from).map(log => staple(app, log)).filter(category => category && stocked.has(category)));
  return restockNotes(Forecast.compute(state.items, state.stockHistory, dailyRate(app).grams, today, today), eaten, readSeen(state.settings.restockSeen), state.stockHistory);
}

export function buildRestock(app: LegacyApp): RestockView | null {
  const notes = currentNotes(app), { Utils, CATEGORIES } = app;
  if (!notes.length) return null;
  const label = ({ category }: RestockNote) => CATEGORIES[category].label;
  const low = notes.filter(note => note.state === 'low');
  return {
    title: low.length ? '粮快吃完了' : '粮吃完了',
    iconHtml: Utils.getCategoryIcon('dry', 20),
    gone: notes.filter(note => note.state !== 'low').map(note => label(note) + (note.state === 'out' ? '吃完了' : '只剩过期的')),
    low: low.map(note => ({ label: label(note), days: Math.round(note.days) ? Utils.formatNumber(Math.round(note.days)) : '不到 1' }))
  };
}

/** 点「知道了」；返回撤销的方法。存不了时返回 null。 */
export function hideRestock(app: LegacyApp): (() => void) | null {
  const { state, Storage, Utils } = app, notes = currentNotes(app);
  if (!Storage.canMutate() || !notes.length) return null;
  const before = readSeen(state.settings.restockSeen);
  state.settings.restockSeen = markSeen(before, notes, Utils.getNowDateTimeStr(), state.stockHistory[0]?.id ?? '');
  Storage.saveToStorage(true);
  return () => {
    if (!Storage.canMutate()) return;
    const seen = readSeen(state.settings.restockSeen);
    for (const { category } of notes) {
      delete seen[category];
      if (before[category]) seen[category] = before[category];
    }
    state.settings.restockSeen = seen;
    Storage.saveToStorage(true);
  };
}
