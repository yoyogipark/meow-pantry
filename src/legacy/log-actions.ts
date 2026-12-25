// 删除每日记录，以及保存后提示里的「撤销」。

import { removeLog, tookStock } from '../actions/logs';
import { correctedAmount } from './feeding-amount';
import type { LegacyApp } from './globals';

export function askDeleteLog(app: LegacyApp, id: string): void {
  const { UI, Domain, Utils, state, CATEGORIES } = app, log = state.logs.find(entry => entry.id === id);
  if (!log) return;
  const product = Domain.resolveLogProduct(log), { category } = log, units = Number(log.deductedUnit) || 0;
  const canGiveBack = Boolean(log.itemId && (log.flavorChange || units > 0 || Number(log.deductedFrac) > 0));
  const unit = log.productUnit || Domain.resolveLogProduct(log, true).unit || '件';
  let restore = units > 0 ? `库存 +${Utils.formatNumber(units)} ${unit}` : '恢复开封余量';
  if (units > 0 && (log.portionChange || log.flavorChange || Number(log.deductedFrac) > 0)) restore += '，开封余量一并恢复';
  const item = state.items.find(entry => entry.id === log.itemId) ?? { category }, known = CATEGORIES[category];
  UI.openConfirm('删除这条记录？', '', '删除', giveBack => {
    const current = app.state.logs.find(entry => entry.id === id);
    if (!current) return;
    const removed = removeLog(app, current, giveBack ? () => Domain.revertConsumedFromLog(current) : null, ok => {
      if (ok) UI.showToast(giveBack ? '已删除记录并退回对应库存余量' : '已删除该条每日记录');
    });
    if (removed) UI.renderAll();
    else UI.showToast(current.flavorId ? '无法安全退回该口味库存，请先核对该口味后续流水。记录已保留。' : '无法安全退回库存，记录已保留。取消勾选退回库存后可仅删除记录。');
  }, {
    label: canGiveBack ? '同时退回库存' : '', defaultChecked: canGiveBack,
    deleteLog: {
      category, item, cover: known ? app.getItemCoverSrc(item) : '', name: [product.brand, product.name].filter(Boolean).join(' '),
      meta: [Utils.formatListDate(log.date), product.subtype || log.subtype || known?.label].filter(Boolean).join(' · '),
      amount: correctedAmount(app, log).replace(/^(\d+(?:[./]\d+)?)\s*(?=[^\d\s])/, '$1 '), restore
    }
  });
}

/** 「已记录…」提示，带撤销。undoOpening 是只记了开封时的退回方法。 */
export function showSavedToast(app: LegacyApp, id: string, undoOpening: (() => boolean) | null): void {
  const { UI, Storage, Domain } = app, find = () => app.state.logs.find(entry => entry.id === id), saved = find();
  if (!saved) return;
  const tell = (message: string) => UI.showToast(message, '', 'bottom');
  UI.showToast(`已记录 ${Domain.resolveLogProduct(saved).name || saved.name || '喂食'} ${saved.amount || ''}`, '', 'bottom', {
    label: '撤销',
    onClick() {
      if (!Storage.canMutate()) return;
      const log = find();
      if (!log) { UI.showToast('喂食记录已不存在，无法撤销'); return; }
      const removed = removeLog(app, log, tookStock(log) ? () => Domain.revertConsumedFromLog(log) : undoOpening, ok => { if (ok) tell('已撤销'); });
      if (removed) UI.renderAll();
      else tell('库存已发生其他变化，无法安全撤销；喂食记录已保留');
    }
  });
}
