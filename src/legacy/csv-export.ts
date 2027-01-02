// 三份 CSV：库存盘点、每日记录、库存流水。只读数据，不改也不保存；数据核对不了的时候在第一行写明。

import { rowsToCsv, type CsvCell } from '../core/csv';
import { legacyApp, type Category, type LegacyApp, type LegacyFlavor, type LegacyItem } from './globals';

type Part = 'items' | 'logs' | 'stockHistory';

function download({ Storage, UI }: LegacyApp, name: string, rows: CsvCell[][], part: Part): boolean {
  const { loading, photoReadOnly, previewSources } = Storage.readState();
  if (loading) {
    Storage.notifyWriteBlocked();
    return false;
  }
  if (photoReadOnly) {
    const source = previewSources?.[part];
    if (!previewSources || source === '无法核对') {
      UI.showToast('该分区无法核对，不能导出。');
      return false;
    }
    rows.unshift(['数据不完整，仅供预览，不是备份', '来源：' + source]);
    name = '不完整_' + name;
  }
  return Storage.triggerFileDownload(name, rowsToCsv(rows), 'text/csv;charset=utf-8');
}

const categoryOf = ({ CATEGORIES }: LegacyApp, category: Category) => CATEGORIES[category] ?? CATEGORIES.dry;
const groupOf = (app: LegacyApp, category: Category) => (app.CATEGORY_GROUPS[categoryOf(app, category).group] ?? app.CATEGORY_GROUPS.food).label;
const perFlavor = (flavors: readonly LegacyFlavor[], text: (flavor: LegacyFlavor) => string) => flavors.map(flavor => flavor.name + '：' + text(flavor)).join('；');

function itemRow(app: LegacyApp, item: LegacyItem): CsvCell[] {
  const { Domain, Utils } = app, { expDays } = Domain.evaluateItem(item), flavors = item.flavors ?? [], opened = flavors.filter(flavor => flavor.quantity > 0 && flavor.openedDate);
  const rating = app.getPalatabilityBadgeInfo(item);
  return [
    groupOf(app, item.category),
    categoryOf(app, item.category).label,
    item.brand || '',
    item.name || '',
    Utils.formatItemSpec(item),
    String(item.quantity),
    String((Number(item.quantity) || 0) > 0 ? Number(item.eatenCount) || 0 : Number(item.consumedCount) || Number(item.lastQuantity) || 1),
    item.unit || '',
    item.currency === 'JPY' ? '日元(JPY)' : '人民币(CNY)',
    item.price ? String(item.price) : '',
    item.prodDate || '',
    item.shelfLifeValue ? item.shelfLifeValue + (item.shelfLifeUnit === 'days' ? '天' : '个月') : '',
    item.expDate || '',
    expDays !== null ? String(expDays) : '',
    Domain.isStockOpened(item) ? '已开封' : '未开封',
    opened.length ? perFlavor(opened, flavor => String(flavor.openedDate)) : item.openedDate || item.archivedOpenedDate || '',
    opened.length ? perFlavor(opened.filter(flavor => Number(flavor.openRemainFraction) > 0), flavor => Utils.formatRemainFractionText(flavor.openRemainFraction, item.unit!))
      : item.openRemainFraction ? Utils.formatRemainFractionText(item.openRemainFraction, item.unit!) : '',
    flavors.length ? perFlavor(flavors, flavor => app.getPalatabilityBadgeInfo({ category: item.category, palatability: flavor.palatability })?.label ?? '未测') : rating ? rating.label : '',
    item.location || '',
    item.batchCode || '',
    item.notes || '',
    perFlavor(flavors, flavor => Utils.formatQuantity(flavor.quantity, item.unit || '件'))
  ];
}

const itemHeaders = ['属性分组', '分类', '品牌', '品名/口味', '规格', '在库数量', '累计已核销', '单位', '币种', '单价', '生产日期', '保质期', '到期日期', '剩余天数', '是否开封', '开封日期', '开封余量', '适口性/耐受度', '存放位置',
  '购入渠道', '备注', '各口味库存'];
const logHeaders = ['归属日期', '星期', '记录时段', '属性分组', '分类', '品牌', '品名/口味', '份量/用量', '下次提醒日', '备注', '实际喂食时间'];
const historyHeaders = ['变动时间', '操作类型', '分类', '品牌', '品名', '数量变化', '变动前余量', '变动后余量', '单位', '说明备注'];

function exportItems(app: LegacyApp): boolean {
  // 吃完的那部分已经算在原批次的「累计已核销」里，不重复列
  const items = app.state.items.filter(item => !(item.sourceBatchId && (Number(item.quantity) || 0) <= 0));
  return download(app, '猫咪粮仓盘点表_' + app.Utils.getTodayStr() + '.csv', [itemHeaders, ...items.map(item => itemRow(app, item))], 'items');
}

function exportLogs(app: LegacyApp): boolean {
  const { Domain, Utils } = app, mixed = mixedSources(app);
  const logs = app.state.logs.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return download(app, '猫咪每日记录_' + Utils.getTodayStr() + '.csv', [logHeaders, ...logs.map(log => {
    const product = mixed ? log : Domain.resolveLogProduct(log);
    return [
      log.date || '',
      Utils.getWeekdayName(log.date || ''),
      Utils.formatMealSlot(log.mealSlot),
      groupOf(app, log.category),
      categoryOf(app, log.category).label,
      product.brand || '',
      product.name || '',
      log.amount || '',
      log.nextDueDate || '',
      log.note || '',
      app.isFoodCategory(log.category) && !Domain.getCareType(log) ? Utils.normalizeFeedingDateTime(log.fedAt).replace('T', ' ') : ''
    ];
  })], 'logs');
}
/** 商品和记录来自不同的副本：不能拿商品去对记录里的名字。 */
const mixedSources = ({ Storage }: LegacyApp) => Boolean(Storage.readState().previewSources?.mixed);

function exportHistory(app: LegacyApp): boolean {
  const { Utils, STOCK_ACTION_META } = app;
  return download(app, '猫咪粮仓库存变动流水_' + Utils.getTodayStr() + '.csv', [historyHeaders, ...app.state.stockHistory.map(entry => [
    entry.timestamp || entry.date || '',
    (STOCK_ACTION_META[entry.action] ?? STOCK_ACTION_META.adjust)!.label,
    categoryOf(app, entry.category).label,
    entry.brand || '',
    entry.name || '',
    Utils.stockHistoryWords(entry.deltaText || ''),
    String(entry.beforeQty),
    String(entry.afterQty),
    entry.unit || '',
    Utils.formatStockHistoryNote(entry.action, entry.note)
  ])], 'stockHistory');
}

export function installCsvExport(): void {
  const app = legacyApp();
  // storage.js 比 bundle.js 晚加载，这里先建好对象，它会接着用
  app.Storage ??= {} as typeof app.Storage;
  Object.assign(app.Storage, { exportItemsCsv: () => exportItems(app), exportLogsCsv: () => exportLogs(app), exportStockHistoryCsv: () => exportHistory(app) } satisfies Partial<typeof app.Storage>);
}
