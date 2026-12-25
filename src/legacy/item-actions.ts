// 商品上的操作：卡片、菜单、左滑按钮、编辑页和喂养分析共用。先问用户，再交给 src/actions/stock.ts 改数据。

import { consume, expiredStock, mealAmount, openFraction, openItem, removeItem } from '../actions/stock';
import { tookStock } from '../actions/logs';
import { usesWhole } from './feed-draft';
import type { CardAction } from '../ui/pantry/types';
import type { LegacyApp, LegacyItem } from './globals';

export function toastOpened({ UI, Utils }: LegacyApp, date: string, placement = ''): void {
  UI.showToast(date === Utils.getTodayStr() ? '已记录今天开封' : '已记录开封日期：' + date, '', placement);
}

/** 收起菜单、关掉弹窗由各页面自己处理。 */
export function runItemAction(app: LegacyApp, action: CardAction, id: string): void {
  const { UI } = app;
  if (action === 'item-history' || action === 'archive-history') { UI.openStockHistoryModal?.(id, action === 'archive-history'); return; }
  const item = app.state.items.find(entry => entry.id === id);
  if (!item) return;
  switch (action) {
    case 'preview-img': UI.openLightbox?.(item); break;
    case 'log-feed': UI.openFeedModal?.(id, undefined, false, true); break;
    case 'restock-new': UI.openRestockModal?.(item); break;
    case 'edit': UI.openEditModal?.(id); break;
    case 'delete': askDelete(app, item); break;
    case 'toggle-open':
      if (item.flavors) UI.openFlavorOpenModal?.(item);
      else askOpen(app, item);
      break;
    case 'change-left': UI.openLeftSheet?.(item); break;
    case 'consume-one':
    case 'mark-empty':
      if (item.flavors) {
        UI.openFeedModal?.(id);
        UI.showToast('选择口味并填写份量，保存时可同步扣减库存');
      } else askConsume(app, item, action === 'mark-empty');
  }
}

function askOpen(app: LegacyApp, item: LegacyItem): void {
  const { UI, Storage, Utils } = app;
  UI.openConfirm('确认记录开封？', '', '确认开封', (_checked, _quantity, _eaten, date) => {
    if (!app.state.items.includes(item) || !openItem(app, item, date!)) return;
    const openedDate = item.openedDate!;
    Storage.saveToStorage(false, ok => { if (ok) toastOpened(app, openedDate, item.category === 'supplies' ? 'bottom' : ''); });
    UI.renderAll();
  }, { confirmTone: 'accent', openDateItem: item, openDate: Utils.getTodayStr() });
}

/** all：标记已吃完，只能全部核销。 */
function askConsume(app: LegacyApp, item: LegacyItem, all: boolean): void {
  const { UI, Utils, Domain } = app, { category } = item, supplies = category === 'supplies', stock = Number(item.quantity) || 0;
  if (stock <= 0) return;
  if (supplies && !item.isOpened) { UI.showToast('请先记录开封日期'); return; }
  // 打开弹窗时的余量和日期，过了零点也按说明里写的那天记
  const fraction = openFraction(item), date = app.isFoodCategory(category) ? Utils.getFeedingDate() : Utils.getTodayStr();
  const amountOf = (pieces: number) => mealAmount(app, item, pieces, fraction), each = !supplies && Domain.isSingleServingUnit(item) ? amountOf(Math.min(1, stock)) : '';
  const meal = each && `勾选后会补记到 ${Utils.formatCnDateText(date).replace(/^\d+年/, '')} 的每日记录（一件记 ${each}）。`;
  UI.openConfirm('确认库存核销？', supplies ? '核销后将减少库存并更新日用品使用周期。' : '核销后将减少库存并更新归档。' + meal, '确认核销', (checked, quantity, pieces, usageMode) => {
    if (!app.state.items.includes(item) || Number(item.quantity) !== stock) { UI.showToast('库存已变化，请重新核销'); return; }
    const logMeal = checked && !supplies;
    const done = consume(app, item, quantity, usageMode, logMeal ? { pieces, date, amountOf } : null, ok => {
      if (ok) UI.showToast(logMeal ? `已核销库存并补记喂食，归属 ${date}，可在每日记录中修改日期` : '已核销库存', '', supplies ? 'bottom' : '');
    });
    if (done) UI.renderAll();
  }, {
    label: each ? '记入每日记录' : '', confirmTone: 'accent', defaultChecked: false, medicationUsageMode: category !== 'med' ? undefined : item.isOpened || !usesWhole(item) ? 'continuous' : 'single', redemption: { quantity: stock, unit: item.unit || '件', all }
  });
}

function askDelete(app: LegacyApp, item: LegacyItem): void {
  const { UI, Storage, state } = app, { id, sourceBatchId } = item;
  const message = [
    `将移除「${item.brand} ${item.name}」，删除后不可撤销。`, state.logs.some(log => log.itemId === id && tookStock(log)) && '关联的喂食记录会保留，但原扣减将无法自动退回。',
    sourceBatchId && state.items.some(entry => entry.id === sourceBatchId) && '只删除选中的历史归档，原批次仍保留。'
  ].filter(Boolean).join(' ');
  UI.openConfirm('删除这条批次记录？', message, '确认删除', () => {
    if (!app.state.items.includes(item)) return;
    removeItem(app, item);
    // 从编辑页删除时一起关掉
    const form = document.getElementById('itemModalBackdrop')!;
    if (!form.classList.contains('hidden-view') && (document.getElementById('fieldId') as HTMLInputElement).value === id) UI.closeItemModal?.();
    Storage.saveToStorage(false, ok => { if (ok) UI.showToast('批次记录已删除'); });
    UI.renderAll();
  });
}

/** 丢弃过期库存。flavorId 为空表示不分口味。 */
export function askDiscard(app: LegacyApp, id: string, flavorId: string, opened: boolean): void {
  const { UI, Storage, Domain, Utils } = app, item = app.state.items.find(entry => entry.id === id);
  if (!item) { UI.showToast('库存批次已不存在，请刷新后重试'); return; }
  const stock = expiredStock(app, item, flavorId, opened);
  if (!stock) { UI.showToast('库存或效期已变化，请刷新后重试'); return; }
  const { shared, flavor, quantity: max } = stock, unit = item.unit || '件', state = opened ? '已开封' : '未开封';
  let left = '';
  if (opened && !shared) {
    const remainder = Utils.formatRemainFractionText((flavor ?? item).openRemainFraction, unit, true);
    left = remainder ? '开封' + remainder : '开封余量未记录';
  }
  const flavorName = flavor ? ' · ' + flavor.name : '';
  let message = (item.brand ? item.brand + ' · ' : '') + item.name + flavorName + `（${state}）` + (left && '，' + left);
  if (shared) {
    const contents = item.flavors ? item.flavors.filter(row => row.quantity > 0).map(row => row.name + ' ' + Utils.formatQuantity(row.quantity, unit)).join('、') : Utils.formatQuantity(max, unit);
    message += `。共用密封包装将整${item.purchasePackaging!.outerUnit}丢弃，包含：` + contents;
  }
  const before = JSON.stringify(item);
  UI.openConfirm('丢弃过期库存？', message + '。此操作扣减库存并记录丢弃，不记录喂食，也不计入消耗预测。', '确认丢弃', (_checked, quantity) => {
    const current = app.state.items.find(entry => entry.id === id);
    const result = current && JSON.stringify(current) === before ? Domain.discardExpiredStock(current, flavorId, opened, quantity) : { error: '库存已变化，请重新选择要丢弃的库存' };
    if (result.error) UI.showToast(result.error);
    UI.renderAll();
    if (result.error) return;
    Storage.saveToStorage(false, ok => UI.showToast(ok ? '已丢弃 ' + Utils.formatQuantity(result.quantity!, unit) : '丢弃记录未能保存，请导出备份'));
  }, {
    discard: {
      quantity: max, unit, fixed: shared || opened, whole: shared || Boolean(flavor) || (Number.isInteger(max) && Boolean(item.purchasePackaging || Domain.isPackageUnit(unit))),
      card: { category: item.category, item, cover: app.getItemCoverSrc(item), name: (item.brand ? item.brand + ' ' : '') + item.name + flavorName, meta: [state, left].filter(Boolean).join(' · ') }
    }
  });
}
