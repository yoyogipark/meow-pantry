// 库存流水弹窗。筛选条件和页码放在 state 里。

import { takePage } from '../core/paging';
import { hiddenPager } from '../ui/components/Pager';
import { exportCsv } from './exports';
import { turnPage } from './paging';
import { pageMounter } from '../ui/mountPage';
import { HistorySheet, type HistoryActions } from '../ui/dialogs/HistorySheet';
import type { HistoryRow, HistoryView } from '../ui/dialogs/types';
import { legacyApp, type LegacyApp, type LegacyHistory } from './globals';
import { coverOf } from './pantry-cards';

/** 按实际记录的那天归类；旧记录没有时间就用日期。 */
function dayOf({ Utils }: LegacyApp, entry: LegacyHistory): string {
  const stamp = String(entry.timestamp || '').slice(0, 10);
  return Utils.normalizeDateStr(/^\d{4}-\d{2}-\d{2}$/.test(stamp) ? stamp : entry.date) || '';
}
const metaOf = (app: LegacyApp, action: string) => app.STOCK_ACTION_META[action] ?? app.STOCK_ACTION_META.adjust!;

/** day：单品流水里写在说明前面的日期；总流水传 null。 */
function buildRow(app: LegacyApp, entry: LegacyHistory, day: string | null): HistoryRow {
  const { Utils } = app, meta = metaOf(app, entry.action), single = day !== null;
  const time = /\d{2}:\d{2}/.exec(String(entry.timestamp || ''))?.[0] ?? '';
  // 「余96.84%包」写成「余 96.84%」，减号用真正的负号
  const delta = Utils.stockHistoryWords(entry.deltaText || '—').replace(/^单件剩余 /, '余').replace(/^余([\d.]+%).*$/, '余 $1').replace(/^余(?=\d)/, '余 ').replace(/^-(?=\d)/, '−').replace('恢复该口味的开封余量', '恢复余量');
  return {
    id: entry.id, action: app.STOCK_ACTION_META[entry.action] ? entry.action : 'adjust', icon: meta.icon, title: single ? meta.label : entry.name, brand: single ? '' : entry.brand || '',
    note: [single ? [day, time].filter(Boolean).join(' ') : time, single ? '' : meta.label, Utils.shortStockHistoryNote(entry.action, entry.note)].filter(Boolean).join(' · '),
    delta, deltaIsText: delta.length > 9 || !/\d/.test(delta), // 不是数量变化的说明文字用小一号
    quantity: (Number(entry.beforeQty) === Number(entry.afterQty) ? '库存 ' : Utils.formatNumber(entry.beforeQty) + ' → ') + Utils.formatQuantity(entry.afterQty, entry.unit)
  };
}

/** 单品流水顶部的商品卡；商品已删除时用流水里留下的品牌和名称。 */
function buildProduct(app: LegacyApp): HistoryView['product'] {
  const { state, Utils, Domain, CATEGORIES } = app, id = state.historyItemFilter;
  if (!id) return null;
  const item = state.items.find(entry => entry.id === id || entry.sourceBatchId === id), info = item ?? state.stockHistory.find(entry => entry.itemId === id);
  if (!info) return null;
  const same = state.historyProductFilter && state.items.filter(entry => Number(entry.quantity) > 0 && Domain.getProductGroupKey(entry) === state.historyProductFilter);
  const quantity = same ? same.reduce((sum, entry) => sum + Number(entry.quantity), 0) : Number(item?.quantity) || 0;
  const cover = item && coverOf(app, item);
  return {
    cover: cover?.src ? cover : null, iconHtml: Utils.getCategoryIcon(info.category), name: info.name,
    meta: [info.brand, (CATEGORIES[info.category] ?? CATEGORIES.dry).label].filter(Boolean).join(' · '),
    stock: item ? { quantity: Utils.formatQuantity(Utils.round2(quantity), item.unit || '件'), label: same ? '同款在库' : '本批在库' } : null
  };
}

function findEntries(app: LegacyApp): LegacyHistory[] {
  const { state, Domain, Utils } = app, { historyItemFilter: itemId, historyProductFilter: product, historyTypeFilter: type } = state;
  const query = (state.historySearchQuery || '').trim().toLowerCase();
  const productIds = product ? new Set(state.items.filter(item => Domain.getProductGroupKey(item) === product).flatMap(item => [item.id, item.sourceBatchId])) : null;
  return state.stockHistory.filter(entry => (productIds ? productIds.has(entry.itemId) : !itemId || entry.itemId === itemId) &&
    (type === 'all' || metaOf(app, entry.action).group === type) &&
    (!query || [entry.brand, entry.name, entry.note, entry.deltaText, entry.timestamp, metaOf(app, entry.action).label, Utils.stockHistoryWords(entry.note), Utils.stockHistoryWords(entry.deltaText)].join(' ').toLowerCase().includes(query)));
}

function buildHistory(app: LegacyApp): HistoryView {
  const { state, Utils } = app, single = Boolean(state.historyItemFilter);
  const base = { title: single ? '商品流水' : '库存流水', single, product: buildProduct(app), search: state.historySearchQuery || '', type: state.historyTypeFilter, pager: hiddenPager };
  if (app.Storage.getPreviewSources()?.stockHistory === '无法核对') {
    return { ...base, count: '无法核对', notice: '库存流水无法核对。', list: { kind: 'unreadable' } };
  }
  const entries = findEntries(app), count = `共 ${entries.length} 条`;
  if (!entries.length) {
    return { ...base, count, notice: '', list: { kind: 'empty', filtered: Boolean(base.search.trim()) || base.type !== 'all' } };
  }
  const { rows: page, ...info } = takePage(entries, state.historyPage, Number(state.historyPageSize)), pager = { ...info, hidden: info.pages === 1 };
  state.historyPage = info.page;
  const labelOf = (day: string) => day ? Utils.formatRelativeYearDate(day, Utils.getLocalTodayStr()) : '日期未记录';
  if (single) {
    // 同一天只在第一条写日期
    const rows = page.map((entry, index) => {
      const day = dayOf(app, entry);
      return buildRow(app, entry, index && dayOf(app, page[index - 1]!) === day ? '' : labelOf(day));
    });
    return { ...base, pager, count, notice: '', list: { kind: 'timeline', rows } };
  }
  const totals = new Map<string, number>();
  for (const entry of entries) totals.set(dayOf(app, entry), (totals.get(dayOf(app, entry)) ?? 0) + 1);
  const days: { day: string; label: string; count: number; rows: HistoryRow[] }[] = [];
  for (const entry of page) {
    const day = dayOf(app, entry);
    if (days.at(-1)?.day !== day) days.push({ day, label: [labelOf(day), Utils.getWeekdayName(day)].filter(Boolean).join(' '), count: totals.get(day)!, rows: [] });
    days.at(-1)!.rows.push(buildRow(app, entry, null));
  }
  // 说明只放在最后一页，最旧的记录下面
  return { ...base, pager, count, notice: page.at(-1) === entries.at(-1) ? '库存流水现已不设条数上限；旧版本已裁剪的历史无法自动恢复。' : '', list: { kind: 'days', days } };
}

export function installHistory(): void {
  const app = legacyApp();
  const mount = pageMounter('historyModalBackdrop');
  const show = (view: HistoryView) => mount(<HistorySheet view={view} actions={actions} />);
  const render = () => show(buildHistory(app));
  function filter(change: Partial<typeof app.state>): void {
    Object.assign(app.state, change, { historyPage: 1 });
    render();
  }
  function close(): void { app.UI.hideModal('historyModalBackdrop'); }
  const actions: HistoryActions = {
    search(text) { filter({ historySearchQuery: text }); },
    selectType(type) { filter({ historyTypeFilter: type }); },
    showAll() { filter({ historyItemFilter: '', historyProductFilter: '' }); },
    turnPage(page) { turnPage(app, 'historyPage', page, 'stockHistoryList', render); },
    export() { exportCsv(app, app.Storage.exportStockHistoryCsv, '已导出库存变动流水 CSV'); },
    close,
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose),
    bindScrollDivider: (scroller, header) => app.UI.bindScrollDivider(scroller, header)
  };

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountHistory() {
      show({ title: '库存流水', count: '共 0 条', single: false, product: null, search: '', type: 'all', notice: '', pager: hiddenPager, list: { kind: 'days', days: [] } });
      const element = document.getElementById('historyModalBackdrop')!;
      element.addEventListener('click', event => { if (event.target === element) close(); });
    },
    openStockHistoryModal(itemId, byProduct = false) {
      const { state, Domain, UI } = app;
      const mixed = Boolean(itemId && app.Storage.getPreviewSources()?.mixed);
      if (mixed) UI.showToast('数据来源不同，无法核对商品与流水的关联，显示全部流水。');
      const id = mixed ? '' : itemId, item = byProduct && id ? state.items.find(entry => entry.id === id) : undefined;
      filter({ historyItemFilter: id, historyProductFilter: item ? Domain.getProductGroupKey(item) : '', historyTypeFilter: 'all', historySearchQuery: '' });
      document.querySelector('#historyModalBackdrop [data-page-scroll]')!.scrollTop = 0;
      UI.showModal('historyModalBackdrop', 'closeHistoryModalBtn'); // 不自动选中搜索框，免得弹出键盘
    },
    renderStockHistoryModal: render,
    closeStockHistoryModal: close
  } satisfies Partial<typeof app.UI>);
}
