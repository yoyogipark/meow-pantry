// 开着的这件还剩多少：能不能改、怎么写、还能吃几天。不碰页面。

import { isSnack } from './feed-draft';
import { measureOf, unitGrams } from './feed-portion';
import type { LegacyApp, LegacyItem } from './globals';

/** 0 到 1 之间才算知道余量；0 是没记录，或者还是满的。 */
export const knownLeft = (item: LegacyItem): number => {
  const left = Number(item.openRemainFraction);
  return left > 0 && left < 1 ? left : 0;
};

/** 「55%」「91.2%」，整数不带小数点。 */
export const percentText = ({ Utils }: LegacyApp, fraction: number) => Utils.formatNumber(fraction * 100, 1) + '%';
export const gramsText = (app: LegacyApp, item: LegacyItem, fraction: number) => {
  const weight = unitGrams(app, item);
  return weight > 0 ? app.Utils.formatNumber(weight * fraction, weight < 20 ? 1 : 0) + 'g' : '';
};

/** 开封盒第一行：「余 55% · 825克」；罐头、猫条是一半、四分之一这类时写「余 1/2罐」。不知道余量时为空。 */
export function leftText(app: LegacyApp, item: LegacyItem): string {
  const left = knownLeft(item);
  if (!left) return '';
  const measure = measureOf(item);
  if (measure) return `余 ${app.Utils.formatNumber(measure.size * left, 1)}${measure.unit}`;
  const pieces = ['can', 'treat'].includes(item.category) ? app.Utils.formatRemainFractionText(left, item.unit || '件', true).slice(1) : '';
  return '余 ' + (pieces && !pieces.includes('%') ? pieces : [percentText(app, left), gramsText(app, item, left)].filter(Boolean).join(' · '));
}

/** 能在「还剩多少」里改：开着正好一件的口粮和营养品。混合口味在编辑页改，药品核销要选用药方式。 */
export const canChangeLeft = (app: LegacyApp, item: LegacyItem, openedPieces: number) =>
  Number(item.quantity) > 0 && Boolean(item.isOpened) && !item.flavors && openedPieces === 1 && ['food', 'supp'].includes(app.getCategoryGroup(item.category));

/** 按现在的吃法够吃几天。过期的、零食、没填净含量、不知道每天吃多少的不算，返回 null。 */
export function daysLeft(app: LegacyApp, item: LegacyItem, fraction: number, dailyGrams: number): number | null {
  const { Utils } = app, grams = unitGrams(app, item) * fraction, today = Utils.getTodayStr();
  const opened = Utils.openShelfDaysRemaining(item.openedDate, item.openDaysLimit), shelf = item.expDate ? Utils.diffDaysBetween(today, item.expDate) : null;
  if (!(grams > 0) || !(dailyGrams > 0) || isSnack(item) || !Utils.countsAsMeal(item) || (opened !== null && opened < 0) || (shelf !== null && shelf < 0)) return null;
  return grams / dailyGrams;
}
export const daysText = (days: number | null) => days === null ? '' : days < 1 ? '不到 1 天' : `约 ${Math.floor(days)} 天`;
