// 每包几粒：不知道的先不填，一包吃完后把喂过的加起来。不碰页面。

import { countsWhole, isUsageUnit, parsePortion, usageUnitOf } from './feed-portion';
import { correctedAmount, isFoodLog } from './feeding-amount';
import type { LegacyApp, LegacyItem } from './globals';
import { bookOf } from './meal-plan';

/** 按粒、块、勺喂，但没填一件有几粒：只能记录，不能扣库存。 */
export const lacksCount = (app: LegacyApp, item: LegacyItem) => {
  const unit = usageUnitOf(app, item);
  return Boolean(unit) && unit !== item.unit && !/^(g|克|kg|千克|ml|毫升)$/i.test(unit) && !(Number(item.feedUsagePerItem) > 0);
};

/** eaten：直接喂掉几粒；perItem：一件约有几粒（有几次按半包、按克喂的也算进去了）。 */
export interface CountedPack { eaten: number; perItem: number; unit: string }
/** 开着的这件吃完了，一共有几粒。算不准时是 null：录入时就开着、中间出过门、漏记超过三分之一的天数、自动补记的占三分之一以上。 */
export function countPack(app: LegacyApp, item: LegacyItem): CountedPack | null {
  const { state, Utils } = app, book = bookOf(app), opened = item.openedDate ?? '', today = Utils.getFeedingDate(), unit = usageUnitOf(app, item);
  const days = (Utils.diffDaysBetween(opened, today) ?? -1) + 1;
  if (!lacksCount(app, item) || !item.isOpened || item.flavors || days < 1) return null;
  if ([book.trip, ...book.trips].some(trip => trip && trip.from <= today && trip.to >= opened)) return null;
  if (state.stockHistory.some(entry => entry.itemId === item.id && ['create', 'restock'].includes(entry.action) && entry.openingDate === opened)) return null;
  const fed = new Set(state.logs.filter(log => log.date >= opened && log.date <= today && isFoodLog(app, log)).map(log => log.date)).size;
  if (fed * 3 < days * 2) return null;

  // 同一天先吃完旧的再开这一件：旧的那件核销以前记的不算。记录从新到旧排
  const swapped = state.stockHistory.find(entry => entry.itemId === item.id && entry.action === 'consume' && entry.date === opened);
  const before = Number(swapped?.id.split('_')[1]) || 0, loggedAt = (id: string) => Number(id.split('_')[1]) || Infinity;
  let eaten = 0, guessed = 0, other = 0;
  for (const log of state.logs) {
    if (log.itemId !== item.id || log.date < opened || Number(log.deductedUnit) > 0 || (log.date === opened && loggedAt(log.id) < before)) continue;
    const written = /^(\d+(?:\.\d+)?|半)\s*([^\d\s（(]+)/.exec(log.amount ?? ''), pieces = written && isUsageUnit(app, item, written[2]) ? written[1] === '半' ? 0.5 : Number(written[1]) : 0;
    if (pieces) {
      eaten += pieces;
      if (log.auto) guessed += pieces;
    } else other += parsePortion(app, correctedAmount(app, log), item).fraction ?? 0;
  }
  if (!(eaten > 0) || guessed * 3 > eaten || other > 0.7) return null;
  const perItem = eaten / (1 - other);
  return { eaten, perItem: countsWhole(unit) ? Math.max(1, Math.round(perItem)) : Math.round(perItem * 10) / 10, unit };
}
/** 开关上的字；上一包、这包。 */
export function countSwitch({ Utils }: LegacyApp, item: LegacyItem, { eaten, perItem, unit }: CountedPack, which: string) {
  const all = Math.abs(eaten - perItem) < 1 ? `一共喂了 ${Utils.formatNumber(eaten, 1)} ${unit}` : '按喂过的算出来';
  return { label: `每${item.unit || '件'}记成约 ${Utils.formatNumber(perItem, 1)} ${unit}`, note: `${which}${item.unit || '件'}${all}，记下后会自动扣库存` };
}
/** 记下来；返回撤销。单位一起写定，以前写死的「块」不会再变回去。 */
export function keepCount(item: LegacyItem, { perItem, unit }: CountedPack): () => void {
  const { feedUsageUnit, feedUsagePerItem } = item;
  Object.assign(item, { feedUsageUnit: unit, feedUsagePerItem: perItem });
  return () => { Object.assign(item, { feedUsageUnit, feedUsagePerItem }); };
}
