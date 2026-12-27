// 整理历史记录：每天吃了多少、是否达标、用药和护理。

import type { HistoryBlock, HistoryDay, HistoryFilter, HistoryView, RecordType } from '../ui/daily/types';
import { careReminder, careTime, clockSeconds, createdAt, feedingTime, isCareLog, knownBrand, mealCategory, nursingProjects, recordType, recordTypes, staples, timeLabel } from './daily-view';
import { correctedAmount, countPieces, isFoodLog, logProduct } from './feeding-amount';
import type { LegacyApp, LegacyLog } from './globals';
import { dayTargets, isAway } from './meal-plan';

export function buildHistoryView(app: LegacyApp, logsByDate: Map<string, LegacyLog[]>, filter: HistoryFilter, limit: number, today: string): HistoryView {
  const { Utils, Storage } = app;
  if (Storage.getPreviewSources()?.logs === '无法核对') {
    return { count: '每日记录无法核对。', filter, emptyTypes: [], months: '每日记录无法核对。', emptyText: '', hasMore: false };
  }
  const all = Array.from(logsByDate).sort(([a], [b]) => a < b ? 1 : a > b ? -1 : 0);
  const types = new Set(all.flatMap(([, logs]) => logs.map(log => recordType(app, log))));
  const days = all.map(([date, logs]) => ({ date, logs: filter === 'all' ? logs : logs.filter(log => recordType(app, log) === filter) }))
    .filter(day => day.logs.length);
  const typeName = filter === 'all' ? '' : recordTypes[filter];
  const months = new Map<string, HistoryDay[]>();
  for (const { date, logs } of days.slice(0, limit)) {
    const month = date.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(historyDay(app, date, logs, filter, today));
  }
  return {
    count: filter === 'medication' ? `用药 · 共 ${days.reduce((sum, day) => sum + day.logs.length, 0)} 次`
      : `${typeName && typeName + ' · '}共 ${days.length} 天有记录`,
    filter,
    emptyTypes: (Object.keys(recordTypes) as RecordType[]).filter(type => !types.has(type)),
    months: Array.from(months, ([key, shown]) => ({
      key, title: Utils.formatMonthLabel(key), days: shown,
      count: `${Utils.formatQuantity(days.filter(day => day.date.slice(0, 7) === key).length, '天')}有${typeName}记录`
    })),
    emptyText: `这段时间没有${typeName}记录`,
    hasMore: days.length > limit
  };
}

function historyDay(app: LegacyApp, date: string, logs: LegacyLog[], filter: HistoryFilter, today: string): HistoryDay {
  const foods = (filter === 'food' ? ordered(app, logs) : logs).filter(log => isFoodLog(app, log));
  return {
    date,
    day: Number(date.slice(-2)),
    weekday: app.Utils.getWeekdayName(date),
    isToday: date === today,
    // 旧记录里有营养品记在餐次上的：算喂食，但没有食品可以合计
    foods: foods.length || filter === 'food' ? foodSummary(app, foods, date, today) : null,
    medication: filter === 'all' ? careNames(app, logs, 'medication') : '',
    nursing: filter === 'all' ? careNames(app, logs, 'nursing') : '',
    blocks: filter === 'medication' ? ordered(app, logs).map(log => medicationBlock(app, log))
      : filter === 'nursing' ? ordered(app, logs).flatMap(log => nursingBlocks(app, log)) : []
  };
}

/** 喂食在前；再按时间，没有时间的按餐次。存储里新的在前，先倒过来。 */
function ordered(app: LegacyApp, logs: LegacyLog[]): LegacyLog[] {
  const { Utils } = app;
  const slots = Utils.mealSlotOptions().map(slot => slot.id).filter(id => id !== 'care').concat('other');
  const meal = (log: LegacyLog) => { const index = slots.indexOf(Utils.normalizeMealSlot(log.mealSlot)); return index < 0 ? slots.length : index; };
  return logs.slice().reverse().sort((a, b) => {
    const care = Number(!isFoodLog(app, a)) - Number(!isFoodLog(app, b));
    if (care) return care;
    const [first, second] = [clockSeconds(a), clockSeconds(b)];
    if (first !== null && second !== null) return first - second;
    if (first !== null || second !== null) return first !== null ? -1 : 1;
    return meal(a) - meal(b);
  });
}

function clockLabel(app: LegacyApp, log: LegacyLog): string {
  const fed = feedingTime(app, log);
  if (fed) return fed.slice(11, 16);
  const created = createdAt(log);
  if (!created) return '';
  if (isFoodLog(app, log)) return timeLabel(created);
  const { label, nextDay } = careTime(app, log, created);
  return (nextDay ? '次日 ' : '') + label;
}

function foodSummary(app: LegacyApp, foods: LegacyLog[], date: string, today: string): HistoryDay['foods'] {
  const names = new Map<string, string>();
  for (const log of foods) {
    const key = log.itemId ? 'id:' + log.itemId : JSON.stringify([log.brand || '', log.name || '']);
    if (!names.has(key)) names.set(key, logProduct(app, log).name);
  }
  return {
    totals: foodTotals(app, foods),
    // 凌晨 2 点前，前一天还没喂完，先不下结论
    status: targetStatus(app, foods, date, date === app.Utils.getFeedingDate() ? date : today),
    times: app.Utils.formatQuantity(foods.length, '次'),
    firstName: names.values().next().value ?? '',
    more: names.size > 1 ? ` 等${names.size}种` : '',
    clock: foods.map(log => clockLabel(app, log)).filter(Boolean).sort().join(' · ')
  };
}

function foodTotals(app: LegacyApp, foods: LegacyLog[]): string {
  const { Utils, UI, Storage, CATEGORIES } = app;
  if (Storage.getPreviewSources()?.mixed) return '数据来源不一致，合计暂不可用';
  return [...staples, 'treat' as const].flatMap(category => {
    const logs = foods.filter(log => mealCategory(app, log) === category), amounts = logs.map(log => UI.getFeedingAmount(log));
    if (!amounts.length) return [];
    const loose = logs.filter((_, index) => amounts[index]!.grams === null);
    const { pieces, rest } = category === 'treat' ? countPieces(app, loose) : { pieces: [], rest: loose };
    const known = amounts.filter(amount => amount.grams !== null);
    const grams = known.reduce((sum, amount) => sum + amount.grams!, 0);
    const parts = [...known.length ? [(known.some(amount => amount.estimated) ? '约' : '') + Utils.formatQuantity(grams, '克')] : [], ...pieces.map(({ number, unit }) => number + unit)];
    return [CATEGORIES[category].label + (parts.length ? ' ' + parts.join('、') : '') +
      (rest.length ? '（部分份量无法换算）' : '')];
  }).join(' · ');
}

/** 和每日目标比较。只要有一笔份量不确定就不判断；零食不算，目标只加当天喂过的类别。 */
function targetStatus(app: LegacyApp, foods: LegacyLog[], date: string, today: string): { key: 'ok' | 'low' | 'over' | 'away'; label: string } | null {
  if (isAway(app, date)) return { key: 'away', label: '出门' };
  const targets = dayTargets(app, date);
  const meals = foods.filter(log => mealCategory(app, log) !== 'treat');
  let eaten = 0;
  for (const log of meals) {
    const { grams, estimated } = app.UI.getFeedingAmount(log);
    if (grams === null || estimated) return null;
    eaten += grams;
  }
  const target = Array.from(new Set(meals.map(log => log.category)))
    .reduce((sum, category) => sum + Math.max(0, Number((targets as Partial<Record<string, number>>)[category]) || 0), 0);
  if (!(target > 0)) return null;
  if (eaten > target) return { key: 'over', label: '超' + app.Utils.formatQuantity(eaten - target, '克') };
  if (date === today) return null;
  return eaten >= target * 0.9 ? { key: 'ok', label: '达标' } : { key: 'low', label: '偏少' };
}

/** 例如「梳毛 ×2 · 剪指甲」。 */
function careNames(app: LegacyApp, logs: LegacyLog[], type: 'medication' | 'nursing'): string {
  const entries = new Map<string, { name: string; count: number }>();
  for (const log of ordered(app, logs).filter(row => recordType(app, row) === type)) {
    for (const name of new Set(type === 'nursing' ? nursingProjects(log) : [logProduct(app, log).name])) {
      const key = type === 'nursing' ? name : log.itemId ? 'id:' + log.itemId : JSON.stringify([log.brand || '', name]);
      const entry = entries.get(key);
      if (entry) entry.count++;
      else entries.set(key, { name, count: 1 });
    }
  }
  return Array.from(entries.values(), ({ name, count }) => name + (count > 1 ? ' ×' + count : '')).join(' · ');
}

function medicationBlock(app: LegacyApp, log: LegacyLog): HistoryBlock {
  const product = logProduct(app, log);
  return {
    name: product.name,
    outcome: log.medicationOutcome ? app.getMedicationOutcomeInfo(log.medicationOutcome) : null,
    amount: correctedAmount(app, log),
    detail: [knownBrand(product) || String(log.note || '').trim(), clockLabel(app, log)].filter(Boolean).join(' · '),
    time: '',
    reminder: isCareLog(app, log) ? careReminder(app, log, 'medication', app.Utils.getTodayStr()) : null
  };
}

function nursingBlocks(app: LegacyApp, log: LegacyLog): HistoryBlock[] {
  return nursingProjects(log).map(name => ({
    name, outcome: null, amount: '', detail: '', time: clockLabel(app, log), reminder: careReminder(app, log, 'nursing', app.Utils.getTodayStr())
  }));
}
