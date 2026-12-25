// 照常喂不用记：过去的日子里没记的几顿，按餐单补上并扣库存。每天只补一次，删掉的不会再补回来。不碰页面。

import { mealSlots, missedMeals, planFor, type AskedCan, type FilledDay, type PlanBook, type PlanSlot } from '../core/meal-plan';
import type { LegacyApp } from './globals';
import { bookOf, fedOn, keep, keepBook, recordMeal, rememberToday, slotNames, type RecordedMeal } from './meal-plan';
import { shortDate } from './trip';

/** 好几天没打开时最多补几天，免得库存一下子扣错很多。 */
const maxDays = 7;

/** 补上昨天为止没记的。改了数据就返回 true，调用的地方接着要保存。 */
export function fillMissed(app: LegacyApp): boolean {
  const { Utils, state } = app, book = bookOf(app), { auto } = book, today = Utils.getFeedingDate(), yesterday = Utils.shiftDaysFromDate(today, -1);
  if (!book.enabled || !auto || auto.done >= yesterday) return false;
  const oldest = Utils.shiftDaysFromDate(today, -maxDays), next = Utils.shiftDaysFromDate(auto.done, 1), before = keep(app);
  try {
    auto.news = [];
    auto.asks = auto.asks.filter(ask => ask.date >= oldest && isWaiting(app, ask));
    for (let date = [auto.from, oldest, next].sort().at(-1)!; date <= yesterday; date = Utils.shiftDaysFromDate(date, 1)) {
      const day: FilledDay = { date, slots: [], short: [], plans: [] };
      for (const { slot, foods } of missedMeals(book, date, Array.from(fedOn(app, date).keys()))) {
        for (const food of foods) {
          // 没写死是哪款的罐头不替用户猜
          if (food.category === 'can' && !food.name) {
            auto.asks.push({ date, slot, food });
            continue;
          }
          const { name } = planFor(book, date, slot)!;
          const list = 'problem' in recordMeal(app, slot, [{ food, picked: '' }], '', { past: { date, auto: true }, empty: 'keep' }) ? day.short : day.slots;
          if (!list.includes(slot)) list.push(slot);
          if (list === day.slots && !day.plans.includes(name)) day.plans.push(name);
        }
      }
      if (day.slots.length || day.short.length || auto.asks.some(ask => ask.date === date)) auto.news.push(day);
    }
    auto.done = yesterday;
    rememberToday(app, book);
    keepBook(app, book);
    return true;
  } catch (error) {
    // 补不了就照原样，不影响打开
    console.error('[Meow Pantry] 没记的几顿没补上', error);
    Object.assign(state, before);
    return false;
  }
}

/** 那一顿后来自己记过罐头，就不用再问。 */
const isWaiting = (app: LegacyApp, { date, slot }: AskedCan) => !fedOn(app, date).get(slot)?.some(log => log.category === 'can');
/** 这一天还没选是哪一罐的。 */
export function asksOn(app: LegacyApp, date: string): AskedCan[] {
  const book = bookOf(app);
  return book.enabled ? book.auto?.asks.filter(ask => ask.date === date && isWaiting(app, ask)) ?? [] : [];
}
/** 所有还没选的，从早到晚。 */
export function allAsks(app: LegacyApp): AskedCan[] {
  const asks = bookOf(app).auto?.asks.filter(ask => isWaiting(app, ask)) ?? [];
  return asks.sort((a, b) => a.date.localeCompare(b.date) || mealSlots.indexOf(a.slot) - mealSlots.indexOf(b.slot));
}
const sameAsk = (a: AskedCan, b: Pick<AskedCan, 'date' | 'slot'>) => a.date === b.date && a.slot === b.slot;
/** 选好是哪一罐：补上并扣库存。picked 为空表示那顿没喂。 */
export function answerAsk(app: LegacyApp, asked: AskedCan, picked: string): { problem: string } | RecordedMeal | null {
  const result = picked ? recordMeal(app, asked.slot, [{ food: asked.food, picked }], '', { past: { date: asked.date, auto: false } }) : null;
  if (result && 'problem' in result) return result;
  const book = bookOf(app);
  if (book.auto) book.auto.asks = book.auto.asks.filter(ask => !sameAsk(ask, asked));
  keepBook(app, book);
  return result;
}
/** 撤销以后重新问。 */
export function askAgain(app: LegacyApp, asked: AskedCan): void {
  const book = bookOf(app);
  if (book.auto && !book.auto.asks.some(ask => sameAsk(ask, asked))) book.auto.asks.push(asked);
  keepBook(app, book);
}

/** 今日餐单底下的一行：昨天补了什么。没有要说的就是空的。 */
export function newsText(app: LegacyApp, { auto, plans }: PlanBook): string {
  const { Utils } = app, news = auto?.news ?? [], [day] = news;
  if (!day) return '';
  // 有几份餐单时写明按哪份，补错了看得出来
  const used = new Set(news.flatMap(known => known.plans)), filledBy = `已按${plans.length > 1 && used.size === 1 ? `「${[...used][0]}」` : ''}餐单补上`;
  if (news.length > 1) {
    const filled = news.some(known => known.slots.length), short = news.some(known => known.short.length);
    return `有 ${news.length} 天没记全，` + (short ? filled ? '库存不够，只补了一部分' : '库存不够，没补上' : filled ? filledBy : '选一下是哪罐');
  }
  const label = day.date === Utils.shiftDaysFromDate(Utils.getFeedingDate(), -1) ? '昨天' : shortDate(app, day.date);
  const names = (slots: readonly PlanSlot[]) => slots.length > 3 ? ` ${slots.length} 顿` : slots.map(slot => slotNames[slot]).join('、');
  if (day.slots.length) return `${label}${names(day.slots)}没记，${filledBy}` + (day.short.length ? '，有的库存不够' : '');
  if (day.short.length) return `${label}${names(day.short)}库存不够，没补上`;
  const asks = asksOn(app, day.date);
  return asks.length ? `${label}${names(asks.map(ask => ask.slot))}没记，选一下是哪罐` : '';
}
