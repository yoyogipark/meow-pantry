// 「粮快吃完了」要提醒哪几种。天数由 forecast.ts 算好，这里只决定提不提醒。不碰页面和存储。

import type { CategoryForecast, FoodCategory } from './forecast';

/** low：不到 7 天；out：吃完了；expired：还有货，但都过期了。 */
export type RestockState = 'low' | 'out' | 'expired';
export interface RestockNote { category: FoodCategory; state: RestockState; days: number }
/** 点过「知道了」：什么时候点的、那时最新的一条库存流水、是不是已经没有能吃的了。 */
export type RestockSeen = Partial<Record<FoodCategory, { at: string; last: string; out: boolean }>>;
export interface StockIn { id: string; category: string; action: string; timestamp?: string; beforeQty: number; afterQty: number }

const categories: readonly FoodCategory[] = ['dry', 'can', 'freeze'];

/** 设置里存的内容可能来自旧备份或别的版本，不对的当成没点过。 */
export function readSeen(value: unknown): RestockSeen {
  const seen: RestockSeen = {};
  if (!value || typeof value !== 'object') return seen;
  for (const category of categories) {
    const entry = (value as Record<string, unknown>)[category] as { at?: unknown; last?: unknown; out?: unknown } | null | undefined;
    if (entry && typeof entry.at === 'string') seen[category] = { at: entry.at, last: typeof entry.last === 'string' ? entry.last : '', out: entry.out === true };
  }
  return seen;
}

/** 入库、复购，或者手动把数量改多，都算补了货。流水新的在前，时间只到分钟，所以先认那条流水，找不到了再比时间。 */
function restockedAfter(history: readonly StockIn[], category: FoodCategory, { at, last }: { at: string; last: string }): boolean {
  const index = last ? history.findIndex(entry => entry.id === last) : -1;
  const newer = index < 0 ? history.filter(entry => (entry.timestamp ?? '') > at) : history.slice(0, index);
  return newer.some(entry => entry.category === category &&
    (entry.action === 'create' || entry.action === 'restock' || (entry.action === 'adjust' && Number(entry.afterQty) > Number(entry.beforeQty))));
}

function stateOf(data: CategoryForecast, eaten: boolean): RestockState | null {
  // 有没填净含量的，天数会算少，不提醒
  if (data.days === null || data.missing.length) return null;
  if (data.grams > 0) return data.low ? 'low' : null;
  if (!eaten) return null;
  return data.realStock ? 'expired' : 'out';
}

/** 要提醒的，最快吃完的在前。eaten：入过库、最近也吃过的种类；没吃过、早就不吃的，没有库存也不提醒。 */
export function restockNotes(forecasts: Record<FoodCategory, CategoryForecast>, eaten: ReadonlySet<string>, seen: RestockSeen, history: readonly StockIn[]): RestockNote[] {
  const notes: RestockNote[] = [];
  for (const category of categories) {
    const data = forecasts[category], state = stateOf(data, eaten.has(category)), known = seen[category];
    if (!state) continue;
    // 点过「知道了」：补货之前只在吃完时再提醒一次
    if (known && !(state !== 'low' && !known.out) && !restockedAfter(history, category, known)) continue;
    notes.push({ category, state, days: data.days! });
  }
  return notes.sort((a, b) => a.days - b.days);
}

/** 点「知道了」：把正在提醒的几种记下来，别的不变。 */
export function markSeen(seen: RestockSeen, notes: readonly RestockNote[], at: string, last: string): RestockSeen {
  return { ...seen, ...Object.fromEntries(notes.map(({ category, state }) => [category, { at, last, out: state !== 'low' }])) };
}
