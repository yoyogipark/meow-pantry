// 库存操作：开封、核销、丢弃、删除。只检查和改数据，不问用户、不碰页面；弹窗和提示在 src/legacy/item-actions.ts。

import type { LegacyApp, LegacyFlavor, LegacyItem } from '../legacy/globals';

type Saved = (ok: boolean) => void;

/** 记开封并写流水，不保存。已经开封，或者要按口味开封时返回 false。 */
export function openItem({ Storage, Domain, Utils, CATEGORIES, isFoodCategory }: LegacyApp, item: LegacyItem, date: string): boolean {
  if (!Storage.canMutate() || item.isOpened || item.flavors) return false;
  const { category, brand, name } = item, unit = item.unit || '件', quantity = Number(item.quantity) || 0, supplies = category === 'supplies';
  item.isOpened = true;
  item.openedDate = date || Utils.getTodayStr();
  if (!supplies && item.openDaysLimit === undefined) item.openDaysLimit = (CATEGORIES[category] ?? CATEGORIES.dry).defaultOpenDays;
  Domain.appendStockHistory({
    date: item.openedDate, action: 'open', itemId: item.id, category, openingDate: item.openedDate, brand, name, unit, deltaText: '拆封 1' + unit, beforeQty: quantity, afterQty: quantity,
    note: supplies ? '记录日用品开始使用日期' : Number(item.openDaysLimit) > 0 ? isFoodCategory(category) ? `开启拆封保鲜倒计时（建议 ${item.openDaysLimit} 天内吃完）` : `开始计算使用期限（建议 ${item.openDaysLimit} 天内用完）` : '已记录开封日期'
  });
  return true;
}

/** 混合口味的商品：给一种口味记开封并保存。 */
export function openFlavor({ Storage, Domain }: LegacyApp, item: LegacyItem, flavor: LegacyFlavor, date: string, saved: Saved): boolean {
  if (!Storage.canMutate() || !Domain.openFlavor(item, flavor, date)) return false;
  Storage.saveToStorage(false, saved);
  return true;
}

/** 改开着的这件还剩多少（0 到 1），写流水并保存；不算喂食。返回撤销，库存又变过时撤销返回 false。 */
export function setLeft({ state, Storage, Domain, Utils }: LegacyApp, item: LegacyItem, fraction: number, saved: Saved): () => boolean {
  const { id, category, brand, name, openRemainFraction, portionRevision } = item, unit = item.unit || '件', quantity = Number(item.quantity) || 0;
  const weight = Number(item.unit_net_weight_g) || Utils.legacyUnitWeight(item.spec, item.unit) || 0, full = fraction >= 1;
  const old = Number(openRemainFraction) > 0 ? Number(openRemainFraction) : 0;
  const percent = (value: number) => Utils.formatNumber(value * 100, 1) + '%', grams = (value: number) => Utils.formatNumber(weight * value, weight < 20 ? 1 : 0) + 'g';
  // 满的一件和刚开封时一样，不写余量
  item.openRemainFraction = full ? 0 : fraction;
  const record = Domain.appendStockHistory({
    action: 'adjust', itemId: id, category, brand, name, unit, beforeQty: quantity, afterQty: quantity,
    deltaText: full ? '整' + unit : Utils.formatRemainFractionText(fraction, unit),
    note: `余量校正 ${old ? percent(old) : '未记录'} → ${percent(fraction)}` + (weight > 0 ? `（${old ? grams(old) + ' → ' : ''}${grams(fraction)}）` : '')
  });
  Storage.saveToStorage(false, saved);
  return () => {
    const current = state.items.find(entry => entry.id === id);
    if (!current || !record || current.portionRevision !== record.id) return false;
    Object.assign(current, { openRemainFraction, portionRevision });
    state.stockHistory = state.stockHistory.filter(entry => entry.id !== record.id);
    return true;
  };
}

/** 核销几件时补记的份量。fraction 是正在用的这件还剩多少，例如「1罐 + 剩余1/2罐」。 */
export function mealAmount({ Utils }: LegacyApp, item: LegacyItem, quantity: number, fraction: number): string {
  const unit = item.unit || '件';
  if (fraction >= 1 || quantity < 1) return quantity + unit;
  const remainder = Utils.formatRemainFractionText(fraction, unit).replace(/^余/, '剩余');
  const portion = Utils.computePortionGramLabel(remainder, fraction, Utils.itemPortionSpec(item));
  return quantity > 1 ? `${quantity - 1}${unit} + ${portion}` : portion;
}

/** 正在用的这件还剩多少；没开封或没记余量时算一整件。 */
export const openFraction = (item: LegacyItem) => item.isOpened && Number(item.openRemainFraction) > 0 ? Number(item.openRemainFraction) : 1;

/** meal：同时补记到每日记录的件数和归属的日期。 */
export function consume({ state, Storage, Domain, Utils }: LegacyApp, item: LegacyItem, quantity: number, usageMode: string | undefined,
  meal: { pieces: number; date: string; amountOf(pieces: number): string } | null, saved: Saved): boolean {
  const fraction = openFraction(item), { category, subtype, brand, name } = item, medicine = category === 'med';
  const pendingBefore = medicine ? (item.medicationUsageEvents ?? []).filter(event => event.pending).map(event => event.id) : undefined;
  const used = Domain.recordConsumedUnits(item, quantity, Utils.getTodayStr(), '', null, usageMode);
  if (!used) return false;
  if (meal) {
    const pieces = Math.min(used, meal.pieces);
    Domain.appendFeedingLog({
      date: meal.date, mealSlot: medicine ? 'care' : Utils.getCurrentMealSlot(), itemId: item.id, category, subtype, brand, name, amount: meal.amountOf(pieces),
      medicationUsageMode: usageMode, medicationPendingIdsBefore: pendingBefore, note: `库存核销 ${used}${item.unit || '件'}，仅补记确认喂食的份量`,
      deductedUnit: pieces, deductedFrac: fraction, consumeHistoryId: state.stockHistory[0]!.id
    });
  }
  Storage.saveToStorage(false, saved);
  return true;
}

/** 从列表里移除一批。喂食记录和归档都保留。 */
export function removeItem({ state, Domain }: LegacyApp, item: LegacyItem): void {
  const { id, isSample, category, brand, name } = item, unit = item.unit || '件', quantity = Number(item.quantity) || 0;
  // 归档不再指向这一批，免得已经吃完的记录变成孤儿
  for (const entry of state.items) if (entry.sourceBatchId === id) entry.sourceBatchId = '';
  state.items = state.items.filter(entry => entry.id !== id);
  Domain.appendStockHistory({
    action: 'delete', itemId: id, isSample, category, brand, name, unit, deltaText: quantity > 0 ? `-${quantity}${unit}` : '删除归档', beforeQty: quantity, afterQty: 0, note: '手动删除批次记录'
  });
}

/** 可以丢弃的过期库存；情况变了就返回 null。共用密封的要整盒都过期才行。 */
export function expiredStock({ Domain }: LegacyApp, item: LegacyItem, flavorId: string, opened: boolean) {
  const shared = Domain.hasSharedSeal(item), flavor = (flavorId && Domain.findFlavor(item, flavorId)) || null;
  if (flavorId && !flavor) return null; // 口味已经不在了，不能当成不分口味
  const entries = Domain.stockExpiryEntries(item), expired = entries.filter(entry => entry.evaluation.status === 'expired');
  const entry = shared ? expired[0] : expired.find(row => row.flavor === flavor && row.opened === opened);
  if (!entry || (shared && expired.length < entries.length)) return null;
  return { shared, flavor, quantity: shared ? Number(item.quantity) : entry.quantity };
}

/** 拿掉示例商品，以及它们的记录和流水。不保存；没有示例时返回 false。 */
export function dropSamples({ state, Domain }: LegacyApp): boolean {
  const samples = Domain.getSampleItemIds(state.items), own = (entry: { isSample?: boolean; itemId: string }) => !entry.isSample && !samples.has(entry.itemId);
  state.items = state.items.filter(item => !samples.has(item.id));
  state.logs = state.logs.filter(own);
  state.stockHistory = state.stockHistory.filter(own);
  return samples.size > 0;
}
export function removeSamples(app: LegacyApp, saved: Saved): void {
  dropSamples(app);
  app.Storage.saveToStorage(false, saved);
}
