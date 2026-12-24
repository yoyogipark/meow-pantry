// 已核销商品的卡片和极简行要显示的内容。

import { stockMood } from '../core/cat-mood';
import type { CompactRowView, RedeemedBatch, RedeemedCardView, RedeemedRowView } from '../ui/pantry/types';
import type { ArchiveGroup, LegacyApp, LegacyItem } from './globals';
import { buildMenu, buildRatings, categoryLabel, coverOf, openedCount, photoCount, swipeAction, swipeHint } from './pantry-cards';
import { archivedCount, latestFinish, redeemedPieces, type StockReader } from './pantry-query';

const joined = (parts: (string | false | number | null | undefined)[], separator: string) => parts.filter(Boolean).join(separator);
const monthDay = (date: string) => Number(date.split('-')[1]) + '月' + Number(date.split('-')[2]) + '日';

/** 开封、使用、核销的日期：12月3日；不是今年就带年份。 */
function eventDate(app: LegacyApp, date: string | undefined): string {
  if (!date || date.split('-').length < 3) return date || '';
  return (date.slice(0, 4) === app.Utils.getTodayStr().slice(0, 4) ? '' : date.slice(0, 4) + '年') + monthDay(date);
}

// ---- 同款还有多少 ----

function stockedBatches(app: LegacyApp, key: string): LegacyItem[] {
  return app.state.items.filter(item => Number(item.quantity) > 0 && app.Domain.getProductGroupKey(item) === key);
}

/** opened：共用密封的整盒一旦开封，盒里全部算开封。 */
function sameProduct(app: LegacyApp, key: string): { quantity: number; opened: number; unopened: number } {
  const { Domain, Utils } = app;
  let quantity = 0, opened = 0;
  for (const item of stockedBatches(app, key)) {
    quantity += Number(item.quantity);
    const { count, unit } = openedCount(app, item);
    if (Domain.hasSharedSeal(item) && count) opened += Number(item.quantity);
    else if (count && unit === (item.unit || '件')) opened += count;
  }
  quantity = Utils.round2(quantity);
  opened = Math.min(Utils.round2(opened), quantity);
  return { quantity, opened, unopened: Utils.round2(quantity - opened) };
}

/** 同款有几批时先用哪一批：没过期的、已开封的、早到期的、早入库的。 */
function nextBatch(reader: StockReader, key: string): LegacyItem | undefined {
  const { app } = reader;
  const days = (item: LegacyItem) => reader.evaluate(item).effectiveDays;
  const opened = (item: LegacyItem) => Number(Boolean(app.Domain.isStockOpened(item)));
  return stockedBatches(app, key).sort((a, b) => Number(days(a) < 0) - Number(days(b) < 0) || opened(b) - opened(a) || days(a) - days(b) ||
    String(reader.supply(a).latestArrivalDate).localeCompare(String(reader.supply(b).latestArrivalDate)))[0];
}

// ---- 一批核销记录 ----

/** 单次用药等记录；和核销数量对不上时不用。 */
function usageEvents(app: LegacyApp, item: LegacyItem, includeDiscarded: boolean) {
  const events = item.category === 'med' && Array.isArray(item.medicationUsageEvents) ? item.medicationUsageEvents.filter(event => !event.pending) : [];
  const total = app.Utils.round2(events.reduce((sum, event) => sum + event.quantity, 0));
  return total <= archivedCount(item) && (includeDiscarded || !item.discardedCount) ? events.filter(event => event.mode === 'single') : [];
}

function daysUsed(app: LegacyApp, item: LegacyItem): number | null {
  return item.discardedCount || app.Domain.isFullyRevertedStockArchive(item) ? null
    : app.Utils.calcConsumeDays(item.archivedOpenedDate || item.openedDate, item.finishedDate);
}

function buildBatch(app: LegacyApp, item: LegacyItem, number: number, unit: string, hidePrice: boolean): RedeemedBatch {
  const { Domain, UI, Utils } = app;
  const count = archivedCount(item), duration = daysUsed(app, item), events = usageEvents(app, item, true);
  const known = Utils.round2(events.reduce((sum, event) => sum + event.quantity, 0));
  const opened = item.archivedOpenedDate || item.openedDate, finished = item.finishedDate;
  const reverted = Domain.isFullyRevertedStockArchive(item);
  // 两个日期只要有一个不是今年，就都写上年份
  const withYear = [opened, finished].some(date => date && date.slice(0, 4) !== Utils.getTodayStr().slice(0, 4));
  const short = (date: string) => (withYear ? date.slice(2, 4) + '年' : '') + monthDay(date);
  const pack = item.purchasePackaging;
  const redeemed = count > 0 && '核销 ' + Utils.formatQuantity(count, unit) + (events.length && known < count
    ? '（使用 ' + Utils.formatQuantity(known, unit) + ' · 其他 ' + Utils.formatQuantity(Utils.round2(count - known), unit) + '）' : '');
  return {
    id: item.id, number, menu: buildMenu(app, item),
    dates: reverted ? [] : [...(opened ? [{ date: short(opened), label: item.category === 'med' ? '开始使用' : '开封' }] : []), ...(finished ? [{ date: short(finished), label: '核销' }] : [])],
    dateNote: reverted ? '已撤销核销' : !opened && !finished ? '核销日期未记录' : '',
    duration: duration !== null && !(events.length && known >= count) ? '用时 ' + Utils.formatQuantity(duration, '天') : '',
    line: joined([
      redeemed, ...events.slice().sort((a, b) => b.date.localeCompare(a.date)).map(event => eventDate(app, event.date) + '使用 ' + Utils.formatQuantity(event.quantity, unit)),
      item.discardedCount && '含丢弃 ' + Utils.formatQuantity(item.discardedCount, unit), pack && UI.purchasePackagingLabel(pack, item.unit).replace('，', ''),
      (pack || !hidePrice) && Utils.formatMoney(pack ? Number(item.price) * pack.size * pack.count : item.price, item.currency, pack ? '' : unit), item.batchCode
    ], ' · '),
    shelf: joined([item.prodDate && '生产日期 ' + item.prodDate, item.expDate && '到期日期 ' + item.expDate], ' · ')
  };
}

/** 平均每件用了几天；没有能算的批次时为 null。 */
function averageDays(app: LegacyApp, batches: LegacyItem[], includeDiscarded: boolean): number | null {
  let days = 0, units = 0;
  for (const item of batches) {
    const count = archivedCount(item), duration = daysUsed(app, item);
    if (duration === null || count <= 0 || (item.category === 'supplies' && count !== 1) || usageEvents(app, item, includeDiscarded).length) continue;
    days += duration;
    units += count;
  }
  return units ? Math.max(1, Math.round(days / units)) : null;
}

function buildStats(app: LegacyApp, batches: LegacyItem[], unit: string): RedeemedCardView['stats'] {
  const { Domain, Utils } = app;
  const total = redeemedPieces(app, batches), average = averageDays(app, batches, true);
  const costs = new Map<string, { price: number; units: number }>();
  for (const item of batches) {
    const count = archivedCount(item);
    if (!(Number(item.price) > 0) || count <= 0) continue;
    const currency = item.currency || 'CNY', cost = costs.get(currency) ?? { price: 0, units: 0 };
    costs.set(currency, { price: cost.price + Number(item.price) * count, units: cost.units + count });
  }
  // 几种币种都有时，按件数最多的那种算平均
  const [currency, cost] = [...costs].reduce<[string, { price: number; units: number }] | []>((best, entry) => !best[1] || entry[1].units > best[1].units ? entry : best, []);
  const stats: RedeemedCardView['stats'] = [];
  if (total !== null && total > 0 && !batches.every(item => Domain.isFullyRevertedStockArchive(item))) stats.push({ value: Utils.formatNumber(total), unit, label: '已核销' });
  if (average !== null) stats.push({ value: String(average), unit: '天', label: '均每' + unit + '用时' });
  if (currency && cost) {
    stats.push({ value: Utils.formatDecimal(Math.round(cost.price / cost.units), 0, 0), unit: (app.CURRENCIES[currency] ?? app.CURRENCIES.CNY!).unitWord, label: '平均每' + unit });
  }
  return stats;
}

const newestFirst = (group: ArchiveGroup) => group.batches.slice().sort((a, b) => String(b.finishedDate || '').localeCompare(String(a.finishedDate || '')));

/** mixed：和在库商品混排，没货的要变淡。 */
export function buildRedeemedCard(reader: StockReader, group: ArchiveGroup, mixed = false): RedeemedCardView {
  const { app } = reader;
  const { Utils } = app;
  const item = group.latestItem, unit = item.unit || '件', batches = newestFirst(group);
  const [first] = batches as [LegacyItem];
  // 每批价格都一样时，上面的平均价已经说明了，不逐条写
  const samePrice = Number(first.price) > 0 && batches.every(batch =>
    Number(batch.price) === Number(first.price) && (batch.currency || 'CNY') === (first.currency || 'CNY') && archivedCount(batch) > 0);
  const stock = sameProduct(app, group.groupKey), hasStock = stock.unopened > 0;
  return {
    kind: 'redeemed', key: group.groupKey, id: item.id, categoryId: item.category, category: (app.CATEGORIES[item.category] ?? app.CATEGORIES.dry).label, brand: item.brand || '',
    name: item.name, spec: Utils.formatInventoryItemSpec(item), cover: app.getItemCoverSrc(item) ? coverOf(app, item) : null, categoryIconHtml: Utils.getCategoryIcon(item.category),
    photoCount: photoCount(app, item), ratings: buildRatings(app, item), stats: buildStats(app, batches, unit), soldOut: mixed && !(stock.quantity > 0),
    batches: batches.map((batch, index) => buildBatch(app, batch, batches.length - index, unit, samePrice)),
    footer: {
      hasStock, mood: stockMood(stock.unopened, unit), stock: hasStock ? '同款在库 ' + Utils.formatQuantity(stock.unopened, unit) : '同款暂无在库',
      opened: stock.opened > 0 ? '另有 ' + Utils.formatNumber(stock.opened) + ' ' + unit + '开封中' : '', nextBatchId: (stock.quantity > 0 && nextBatch(reader, group.groupKey)?.id) || ''
    }
  };
}

/** 「已核销」筛选下的极简行。 */
export function buildRedeemedRow(app: LegacyApp, group: ArchiveGroup): RedeemedRowView {
  const { Domain, Utils } = app;
  const item = group.latestItem, unit = item.unit || '件', batches = newestFirst(group);
  const total = redeemedPieces(app, batches), average = averageDays(app, batches, false);
  const reverted = batches.every(batch => Domain.isFullyRevertedStockArchive(batch));
  const { unopened } = sameProduct(app, group.groupKey);
  return {
    key: group.groupKey, name: item.name, spec: Utils.formatInventoryItemSpec(item), brand: joined([item.brand, (app.CATEGORIES[item.category] ?? app.CATEGORIES.dry).label], ' · '),
    usage: joined([average !== null && '用了 ' + Utils.formatQuantity(average, '天'),
      reverted ? '已撤销核销' : total === null ? '核销件数未明' : total > 0 && '核销 ' + Utils.formatQuantity(total, unit)], ' · '),
    date: reverted ? '' : eventDate(app, batches[0]!.finishedDate), hasStock: unopened > 0, mood: stockMood(unopened, unit),
    stock: unopened > 0 ? '在库 ' + Utils.formatQuantity(unopened, unit) : '暂无在库',
    cover: app.getItemCoverSrc(item) ? coverOf(app, item) : null, categoryIconHtml: Utils.getCategoryIcon(item.category)
  };
}

/** 极简列表里和在库商品混排的归档商品。 */
export function buildArchivedCompactRow(reader: StockReader, group: ArchiveGroup): CompactRowView {
  const { app } = reader;
  const { Domain, Utils } = app;
  const item = group.latestItem, unit = item.unit || '件', spec = Utils.formatInventoryItemSpec(item);
  const total = redeemedPieces(app, group.batches), live = sameProduct(app, group.groupKey).quantity, finished = latestFinish(group);
  const special = group.batches.every(batch => batch.manualFeedArchive) ? '已归档' : group.batches.every(batch => Domain.isFullyRevertedStockArchive(batch)) ? '已撤销核销' : '';
  const status = special || (finished ? eventDate(app, finished) + '核销' : '已核销');
  const stock = joined([!special && (total === null ? '核销件数未明' : total > 0 && '核销 ' + Utils.formatQuantity(total, unit)),
    live > 0 ? '同款在库 ' + Utils.formatQuantity(live, unit) : '同款暂无在库'], ' · ');
  const brand = joined([item.brand, categoryLabel(app, item)], ' · ');
  const swipe = swipeAction(app, nextBatch(reader, group.groupKey) ?? item);
  return {
    key: group.groupKey, archived: true, soldOut: !(live > 0), tone: 'unknown', tier: null, brand, status, name: item.name, spec, stock, percent: null, swipe,
    label: '查看核销记录：' + joined([brand, item.name, spec, status, stock], '，') + swipeHint(swipe.label), cover: coverOf(app, item)
  };
}
