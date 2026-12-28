// 整理历史记录：每天吃了多少、是否达标、用药，护理排成月历。

import type { CareDay, CareMonth, HistoryBlock, HistoryDay, HistoryFilter, HistoryView, RecordType } from '../ui/daily/types';
import { careReminder, careTime, createdAt, feedingTime, isCareLog, knownBrand, mealCategory, nursingProjects, recordType, recordTypes, sortedRecords, staples, timeLabel } from './daily-view';
import { correctedAmount, countPieces, isFoodLog, logProduct } from './feeding-amount';
import type { LegacyApp, LegacyLog } from './globals';
import { dayTargets, isAway, plannedOn } from './meal-plan';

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
  const latest = latestCare(app, logsByDate);
  const byMonth = new Map<string, typeof days>();
  let shown = 0;
  for (const day of days) {
    const key = day.date.slice(0, 7);
    // 护理是一整个月的月历，不从中间断开
    if (shown >= limit && !(filter === 'nursing' && byMonth.has(key))) break;
    byMonth.set(key, [...byMonth.get(key) ?? [], day]);
    shown++;
  }
  return {
    count: filter === 'medication' ? `用药 · 共 ${days.reduce((sum, day) => sum + day.logs.length, 0)} 次`
      : `${typeName && typeName + ' · '}共 ${days.length} 天有记录`,
    filter,
    emptyTypes: (Object.keys(recordTypes) as RecordType[]).filter(type => !types.has(type)),
    months: Array.from(byMonth, ([key, month]) => ({
      key, title: Utils.formatMonthLabel(key),
      count: `${Utils.formatQuantity(days.filter(day => day.date.slice(0, 7) === key).length, '天')}有${typeName}记录`,
      days: filter === 'nursing' ? [] : month.map(({ date, logs }) => historyDay(app, date, logs, filter, today, latest)),
      care: filter === 'nursing' ? careMonth(app, key, month, today, latest) : null
    })),
    emptyText: `这段时间没有${typeName}记录`,
    hasMore: days.length > shown
  };
}

function historyDay(app: LegacyApp, date: string, dayLogs: LegacyLog[], filter: HistoryFilter, today: string, latest: Map<string, LegacyLog>): HistoryDay {
  const logs = sortedRecords(app, dayLogs), foods = logs.filter(log => isFoodLog(app, log));
  return {
    date,
    day: Number(date.slice(-2)),
    weekday: app.Utils.getWeekdayName(date),
    isToday: date === today,
    // 旧记录里有营养品记在餐次上的：算喂食，但没有食品可以合计
    foods: foods.length || filter === 'food' ? foodSummary(app, foods, date, today) : null,
    clock: filter === 'food' ? foods.map(log => clockLabel(app, log)).filter(Boolean) : [],
    medication: filter === 'all' ? careNames(app, logs, 'medication') : '',
    nursing: filter === 'all' ? careNames(app, logs, 'nursing') : '',
    blocks: filter === 'medication' ? logs.map(log => medicationBlock(app, log, latest)) : []
  };
}

/** 一条用药或护理记录里做的事：护理一次可以做几项。 */
const careKeys = (app: LegacyApp, log: LegacyLog): string[] => {
  if (recordType(app, log) === 'nursing') return nursingProjects(log);
  const product = logProduct(app, log);
  return [JSON.stringify([product.brand, product.name, log.category])];
};

/** 每种药、每项护理最近的那一条。「下次」只写在它上面：后来又做过的，以前写的下次就过时了。 */
function latestCare(app: LegacyApp, logsByDate: Map<string, LegacyLog[]>): Map<string, LegacyLog> {
  const latest = new Map<string, LegacyLog>();
  for (const [, logs] of Array.from(logsByDate).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    for (const log of sortedRecords(app, logs.filter(row => !isFoodLog(app, row)))) {
      for (const key of careKeys(app, log)) latest.set(key, log);
    }
  }
  return latest;
}

function clockLabel(app: LegacyApp, log: LegacyLog): string {
  const fed = feedingTime(app, log);
  if (fed) return (fed.slice(0, 10) === app.Utils.shiftDaysFromDate(log.date, 1) ? '次日 ' : '') + fed.slice(11, 16);
  const created = createdAt(log);
  // 按餐单补上的不知道几点喂的
  if (!created || log.auto) return '';
  if (isFoodLog(app, log)) return timeLabel(created);
  const { label, nextDay } = careTime(app, log, created);
  return (nextDay ? '次日 ' : '') + label;
}

function foodSummary(app: LegacyApp, foods: LegacyLog[], date: string, today: string): HistoryDay['foods'] {
  const names = new Map<string, { name: string; count: number; meal: boolean }>();
  for (const log of foods) {
    const key = log.itemId ? 'id:' + log.itemId : JSON.stringify([log.brand || '', log.name || '']);
    const entry = names.get(key) ?? { name: logProduct(app, log).name, count: 0, meal: mealCategory(app, log) !== 'treat' };
    entry.count++;
    names.set(key, entry);
  }
  // 正餐在前、喂得多的在前，一样多的先喂的在前
  const products = Array.from(names.values()).sort((a, b) => Number(b.meal) - Number(a.meal) || b.count - a.count);
  return {
    totals: foodTotals(app, foods),
    // 凌晨 2 点前，前一天还没喂完，先不下结论
    status: targetStatus(app, foods, date, date === app.Utils.getFeedingDate() ? date : today),
    times: app.Utils.formatQuantity(foods.length, '次'),
    names: Array.from(new Set(products.map(product => product.name))),
    kinds: products.length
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

/** 比哪一类吃得多用：湿粮大部分是水，约四克才抵一克猫粮。只用来挑，不用来算是否达标。 */
const dryWeight = (category: string, grams: number) => category === 'can' ? grams / 4 : grams;

/** 和每日目标比较。只要有一笔份量不确定就不判断；零食不算。用餐单的日子把喂过的几类加起来比，没用餐单的只看主要吃的那一类。 */
function targetStatus(app: LegacyApp, foods: LegacyLog[], date: string, today: string): { key: 'ok' | 'low' | 'over' | 'away'; label: string } | null {
  if (isAway(app, date)) return { key: 'away', label: '出门' };
  const targets: Partial<Record<string, number>> = dayTargets(app, date);
  const eaten = new Map<string, number>();
  for (const log of foods) {
    if (mealCategory(app, log) === 'treat') continue;
    const { grams, estimated } = app.UI.getFeedingAmount(log);
    if (grams === null || estimated) return null;
    eaten.set(log.category, (eaten.get(log.category) ?? 0) + grams);
  }
  const each = Array.from(eaten, ([category, grams]) => ({ category, grams, target: Math.max(0, Number(targets[category]) || 0) }));
  const judge = ({ grams, target }: { grams: number; target: number }) =>
    !(target > 0) ? null : grams > target ? { key: 'over' as const, label: '超' + app.Utils.formatQuantity(grams - target, '克') }
      : date === today ? null : grams >= target * 0.9 ? { key: 'ok' as const, label: '达标' } : { key: 'low' as const, label: '偏少' };
  if (plannedOn(app, date)) {
    return judge(each.reduce((sum, { grams, target }) => ({ grams: sum.grams + grams, target: sum.target + target }), { grams: 0, target: 0 }));
  }
  // 没用餐单的日子不知道打算怎么搭配，几类的目标不能加在一起比
  const [main] = each.sort((a, b) => dryWeight(b.category, b.grams) - dryWeight(a.category, a.grams));
  const status = main ? judge(main) : null;
  // 混着吃、主要那类没到量：可能是别的补上了，不下结论
  return each.length > 1 && status?.key === 'low' ? null : status;
}

/** 例如「梳毛 ×2 · 剪指甲」。 */
function careNames(app: LegacyApp, logs: LegacyLog[], type: 'medication' | 'nursing'): string {
  const entries = new Map<string, { name: string; count: number }>();
  for (const log of logs.filter(row => recordType(app, row) === type)) {
    for (const name of new Set(type === 'nursing' ? nursingProjects(log) : [logProduct(app, log).name])) {
      const key = type === 'nursing' ? name : log.itemId ? 'id:' + log.itemId : JSON.stringify([log.brand || '', name]);
      const entry = entries.get(key);
      if (entry) entry.count++;
      else entries.set(key, { name, count: 1 });
    }
  }
  return Array.from(entries.values(), ({ name, count }) => name + (count > 1 ? ' ×' + count : '')).join(' · ');
}

const nextDue = (app: LegacyApp, log: LegacyLog, type: RecordType, isLatest: boolean) =>
  isLatest && !log.reminderDone ? careReminder(app, log, type, app.Utils.getTodayStr()) : null;

function medicationBlock(app: LegacyApp, log: LegacyLog, latest: Map<string, LegacyLog>): HistoryBlock {
  const product = logProduct(app, log);
  return {
    name: product.name,
    outcome: log.medicationOutcome ? app.getMedicationOutcomeInfo(log.medicationOutcome) : null,
    amount: correctedAmount(app, log),
    detail: [clockLabel(app, log), knownBrand(product) || String(log.note || '').trim()].filter(Boolean).join(' · '),
    reminder: isCareLog(app, log) ? nextDue(app, log, 'medication', latest.get(careKeys(app, log)[0]!) === log) : null
  };
}

/** 护理的月历：周一开头，一格一天。 */
function careMonth(app: LegacyApp, month: string, days: { date: string; logs: LegacyLog[] }[], today: string, latest: Map<string, LegacyLog>): CareMonth {
  const { Utils } = app;
  const byDate = new Map(days.map(day => [day.date, sortedRecords(app, day.logs)]));
  const [year, number] = month.split('-').map(Number) as [number, number];
  const lead = (new Date(year, number - 1, 1).getDay() + 6) % 7, length = new Date(year, number, 0).getDate();
  const cells = Array.from({ length: Math.ceil((lead + length) / 7) * 7 }, (_, index): CareDay | null => {
    const day = index - lead + 1;
    if (day < 1 || day > length) return null;
    const date = `${month}-${String(day).padStart(2, '0')}`;
    const items = (byDate.get(date) ?? []).flatMap(log => nursingProjects(log).map(name => ({
      name, iconHtml: Utils.nursingProjectIcon(name), time: clockLabel(app, log), reminder: nextDue(app, log, 'nursing', latest.get(name) === log)
    })));
    return {
      date, day, isToday: date === today, isFuture: date > today, title: Utils.formatSentenceDate(date) + ' ' + Utils.getWeekdayName(date), items,
      // 同一项做了两次只盖一个
      stamps: Array.from(new Map(items.map(item => [item.name, item.iconHtml])), ([name, iconHtml]) => ({ name, iconHtml }))
    };
  });
  const totals = new Map<string, { name: string; iconHtml: string; count: number }>();
  for (const { name, iconHtml } of cells.flatMap(cell => cell?.items ?? [])) {
    const entry = totals.get(name) ?? { name, iconHtml, count: 0 };
    entry.count++;
    totals.set(name, entry);
  }
  return {
    weeks: Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7)),
    totals: Array.from(totals.values()).sort((a, b) => b.count - a.count).map(entry => ({ ...entry, count: Utils.formatQuantity(entry.count, '次') }))
  };
}
