// 把记录里的份量文字（30g、半罐、1/2袋（约43g））换算成克，供每日合计、历史和统计使用。只影响显示，不改记录。

import { parsePortion } from './feed-portion';
import type { FeedingAmount, LegacyApp, LegacyLog, LogProduct } from './globals';

/** 记录对应的商品。数据来源对不上时不去查库存，只用记录里存的内容。 */
export function logProduct({ Storage, Domain }: LegacyApp, log: LegacyLog, forRanking = false): LogProduct {
  if (!Storage.getPreviewSources()?.mixed) return Domain.resolveLogProduct(log, forRanking);
  if (Domain.getCareType(log) === 'nursing') return { brand: '', category: log.category, name: Domain.nursingLabel(log) };
  return {
    brand: log.brand, category: log.category, subtype: log.subtype || '',
    name: log.name + (!forRanking && log.flavorName ? ' · ' + log.flavorName : ''),
    spec: log.productSpec, unit: log.productUnit, unit_net_weight_g: log.productUnitWeightGrams
  };
}

export function isFoodLog({ Domain, getCategoryGroup }: LegacyApp, log: LegacyLog): boolean {
  return getCategoryGroup(log.category) === 'food' && !Domain.getCareType(log);
}

function parseWeight(text: string): { grams: number; estimated: boolean } | null {
  const match = /^(约\s*)?(\d+(?:\.\d+)?)\s*(kg|千克|g|克)$/i.exec(text);
  return match && { grams: Number(match[2]) * (/^(kg|千克)$/i.test(match[3]!) ? 1000 : 1), estimated: Boolean(match[1]) };
}

/** 商品的单位后来更正过（盒改成杯）：以前写的「半盒」读成「半杯」。只影响显示和换算，不改记录。 */
export function correctedAmount({ state }: LegacyApp, log: LegacyLog): string {
  const amount = String(log.amount || '').trim(), unit = log.productUnit;
  const [, count, old, rest = ''] = /^(.*?)(盒|杯|罐|袋|包|支|粒|片|瓶|桶|件|听)(\s*[（(][^（）()]*[）)])?$/.exec(amount) ?? [];
  if (!old || !unit || !log.itemId || old === unit) return amount;
  const corrected = state.stockHistory.some(entry => entry.itemId === log.itemId && entry.action === 'adjust' && String(entry.deltaText).startsWith(`内包装单位由 ${old} 更正为 `));
  return corrected ? count + unit + rest : amount;
}

export function feedingAmount(app: LegacyApp, log: LegacyLog): FeedingAmount {
  const { Utils } = app;
  const amount = correctedAmount(app, log);
  const isFood = isFoodLog(app, log);
  const weight = parseWeight(amount);
  if (weight) {
    return { primary: (weight.estimated ? '约' : '') + Utils.formatQuantity(weight.grams, '克'), grams: isFood ? weight.grams : null, estimated: weight.estimated };
  }
  if (!isFood) {
    const piece = /^(\d+(?:\.\d+)?)\s*([支包袋盒杯罐瓶粒件份])$/.exec(amount);
    return { primary: piece ? Utils.formatQuantity(Number(piece[1]), piece[2]!) : amount, grams: null };
  }
  const unknown = { primary: amount, grams: null };

  const product = logProduct(app, log, true);
  const hint = /\s*[（(]([^（）()]+)[）)]$/.exec(amount);
  const portion = hint ? amount.slice(0, hint.index).trim() : amount;
  if (/^(?:半|\d+(?:\.\d+)?|\d+\s*\/\s*\d+)$/.test(portion)) return unknown; // 没写单位，不猜
  const unit = /(支|包|袋|盒|杯|罐|瓶|粒|件|份)$/.exec(portion)?.[1];
  const parsed = parsePortion(app, portion, {
    unit: log.productUnit || product.unit || unit, feedUsageUnit: log.productFeedUsageUnit, feedUsagePerItem: log.productFeedUsagePerItem
  });
  const fraction = parsed.valid ? parsed.fraction ?? 0 : parsed.finish ? log.deductedFrac || log.deductedUnit || 0 : 0;
  const unitWeight = Number(log.productUnitWeightGrams || product.unit_net_weight_g);
  let grams = fraction > 0 && unitWeight > 0 ? fraction * unitWeight : null;
  let estimated = false;
  if (grams === null && hint) {
    const recorded = parseWeight(hint[1]!); // 商品规格不明时，用记录里括号中的克数
    if (recorded) ({ grams, estimated } = recorded);
  }
  if (grams === null) return unknown;
  const converted = '约' + Utils.formatQuantity(grams, '克');
  return log.category === 'can' && unit
    ? { primary: portion.replace(/\s+/g, ''), secondary: converted, grams, estimated }
    : { primary: converted, grams, estimated };
}

/** 换不成克的零食按原来的单位加起来：4粒、半根。连单位都看不出来的放进 rest。 */
export function countPieces(app: LegacyApp, logs: LegacyLog[]): { pieces: { number: string; unit: string }[]; rest: LegacyLog[] } {
  const sums = new Map<string, number>(), rest: LegacyLog[] = [];
  for (const log of logs) {
    const [, half, top, bottom, unit] = /^(?:(半)|(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?)\s*([^\d\s（()）]{1,4})$/.exec(correctedAmount(app, log)) ?? [];
    const count = half ? 0.5 : Number(top) / Number(bottom ?? 1);
    if (unit && count > 0 && Number.isFinite(count)) sums.set(unit, (sums.get(unit) ?? 0) + count);
    else rest.push(log);
  }
  return { pieces: Array.from(sums, ([unit, count]) => ({ number: count === 0.5 ? '半' : app.Utils.formatNumber(count, 1), unit })), rest };
}
