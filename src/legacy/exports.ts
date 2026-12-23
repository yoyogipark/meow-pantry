// 导出 CSV 和复制盘点清单。

import type { LegacyApp } from './globals';

export function exportCsv({ Storage, UI }: LegacyApp, exporter: () => unknown, message: string): void {
  if (!Storage.isPhotoReadOnly()) {
    exporter();
    UI.showToast(message);
    return;
  }
  // 数据有问题、只能读的时候
  try {
    UI.showToast(exporter() ? '已发起 CSV 导出，数据可能不完整，CSV 不是备份。' : '未能发起 CSV 导出，请重试。');
  } catch (error) {
    console.warn('无法发起 CSV 导出', error);
    UI.showToast('未能发起 CSV 导出，请重试。');
  }
}

export function copySummary(app: LegacyApp): void {
  const { state, Storage, Domain, Utils, CATEGORIES, UI } = app, preview = Storage.getPreviewSources();
  if (preview?.items === '无法核对') { UI.showToast('商品无法核对，不能复制摘要。'); return; }
  const rows = state.items.filter(item => (Number(item.quantity) || 0) > 0).map(item => ({ item, evaluation: Domain.evaluateItem(item) }))
    .sort((a, b) => a.evaluation.effectiveDays - b.evaluation.effectiveDays);
  const lines = rows.map(({ item, evaluation: { expDays } }) => {
    const countdown = expDays !== null ? Utils.formatExpiryCountdown(expDays) : '';
    return `• [${(CATEGORIES[item.category] ?? CATEGORIES.dry).label}] ${item.brand} ${item.name} × ${Utils.formatQuantity(item.quantity, item.unit!)} ｜ 到期日期 ${Utils.formatListDate(item.expDate)}` +
      (countdown && ` (${countdown})`);
  });
  const text = [
    ...preview ? ['数据不完整，仅供预览，不是备份；商品来源：' + preview.items] : [],
    `【喵喵粮仓盘点】截至 ${Utils.getTodayStr()}（共 ${Utils.formatQuantity(rows.length, '批')}在库）`, ...lines
  ].join('\n');
  const copied = () => UI.showToast('盘点清单已复制到剪贴板');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(copied, () => copyBySelection(app, text, copied));
  else copyBySelection(app, text, copied);
}

/** 浏览器不给用剪贴板时的老办法。 */
function copyBySelection({ UI }: LegacyApp, text: string, copied: () => void): void {
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.focus();
  area.select();
  try {
    document.execCommand('copy');
    copied();
  } catch {
    UI.showToast('复制失败，请使用导出功能');
  }
  area.remove();
}
