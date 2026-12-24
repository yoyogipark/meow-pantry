// 一勺多重和库存、记录的对接：算着该吃完时要不要问，吃完时倒推。不碰页面。

import { scoopOf, type PlanBook, type PlanFood } from '../core/meal-plan';
import { weighScoop, type ScoopWeight } from '../core/scoop';
import { unitGrams } from './feed-portion';
import { isFoodLog } from './feeding-amount';
import type { LegacyApp, LegacyItem, LegacyLog } from './globals';
import { bookOf, choicesFor, type MealEntry, type StockChoice } from './meal-plan';
import { knownLeft } from './stock-left';

interface PackLog { log: LegacyLog; /** 这条里有多少算在这一袋上。 */ share: number; /** 扣了这一袋的几分之几。 */ used: number }
/** 现在开着的这袋喂过的每一条。 */
function packLogs({ state }: LegacyApp, item: LegacyItem): PackLog[] {
  const opened = item.openedDate ?? '';
  return state.logs.flatMap((log): PackLog[] => {
    if (log.itemId !== item.id || log.date < opened) return [];
    const change = log.portionChange, before = change?.before as { opened?: boolean; openedDate?: string; fraction?: number } | undefined;
    if (!change) return Number(log.deductedUnit) > 0 || Number(log.deductedFrac) > 0 ? [] : [{ log, share: 1, used: 0 }];
    if (before?.opened && before.openedDate === opened) return change.units > 0 ? [] : [{ log, share: 1, used: change.fraction }];
    // 开封那天的第一条：可能先用完了旧的一袋
    const next = change.fraction - (before?.opened ? before.fraction || 1 : 0);
    return log.date === opened && next > 0 ? [{ log, share: next / change.fraction, used: next }] : [];
  });
}

export interface ScoopResult extends ScoopWeight { scoops: number; current: number }
/** 这一袋吃完了，一勺多重。more：还没记下来的几勺。算不准时是 null。 */
export function weighPack(app: LegacyApp, item: LegacyItem, more = 0): ScoopResult | null {
  const { Utils, UI, state } = app, book = bookOf(app), opened = item.openedDate ?? '', today = Utils.getFeedingDate(), current = scoopOf(book, item)?.grams ?? 0;
  const days = (Utils.diffDaysBetween(opened, today) ?? -1) + 1;
  // 出门那几天直接扣库存，没有逐顿记
  if (!current || item.flavors || !item.isOpened || days < 1 || [book.trip, ...book.trips].some(trip => trip && trip.from <= today && trip.to >= opened)) return null;
  // 以前按勺喂的只存了克数：从存勺数以后新开的一袋算起
  const first = state.logs.reduce((date, log) => log.scoops && log.date < date ? log.date : date, today);
  if (opened < first) return null;
  const logs = packLogs(app, item), used = logs.reduce((sum, log) => sum + log.used, 0) + (knownLeft(item) || 1 - (logs.some(log => log.used) ? 1 : 0));
  const corrected = state.stockHistory.some(entry => entry.itemId === item.id && entry.action === 'adjust' && (entry.date ?? '') >= opened && entry.note.startsWith('余量校正'));
  // 对不上说明有不是按记录扣的，例如录入时就已经吃了一半
  if (Math.abs(used - 1) > 0.02 && !corrected) return null;
  let scoops = more, grams = 0;
  for (const { log, share } of logs) {
    if (log.scoops) scoops += log.scoops * share;
    else grams += (UI.getFeedingAmount(log).grams ?? 0) * share;
  }
  const recorded = new Set(state.logs.filter(log => log.date >= opened && log.date <= today && !log.auto && isFoodLog(app, log)).map(log => log.date)).size;
  const result = weighScoop({ size: unitGrams(app, item), grams, scoops, current, days, recorded });
  return result && { ...result, scoops: Math.round(scoops), current };
}

export interface RunningOut { food: PlanFood; choice: StockChoice; /** 要不要问：说过「还有剩」的，再喂掉一成才问。 */ ask: boolean }
/** 按一勺多重算，喂完这顿开着的那袋就该空了。 */
export function runningOut(app: LegacyApp, { food, picked }: MealEntry): RunningOut | null {
  const [choice] = food.unit === 'scoop' ? choicesFor(app, food, picked) : [], size = choice ? unitGrams(app, choice.item) : 0;
  if (!choice || choice.flavor || !choice.opened || !choice.left || !size || food.amount * food.scoopGrams < choice.left * size - 0.05) return null;
  const { item } = choice, asked = scoopOf(bookOf(app), food)?.asked, times = asked?.item === item.id && asked.opened === item.openedDate ? asked.times : 0;
  const over = packLogs(app, item).reduce((sum, { log, used }) => sum + (log.scoops && !used ? app.UI.getFeedingAmount(log).grams ?? 0 : 0), 0);
  return { food, choice, ask: over >= times * size * 0.1 };
}
/** 用户说还有剩：记下来，不每顿都问。 */
export function keepFeeding(book: PlanBook, { food, choice: { item } }: RunningOut): void {
  const known = scoopOf(book, food);
  if (!known) return;
  const same = known.asked?.item === item.id && known.asked.opened === item.openedDate;
  known.asked = { item: item.id, opened: item.openedDate ?? '', times: (same ? known.asked!.times : 0) + 1 };
}
