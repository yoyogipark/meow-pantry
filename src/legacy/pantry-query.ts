// 库存页的统计、筛选和排序。

import type { CategoryChip, PantryView, StatusCard } from '../ui/pantry/types';
import type { ArchiveGroup, ItemEvaluation, LegacyApp, LegacyItem, SupplyEstimate } from './globals';

/** 到期判断比较费时，同一次显示里每件商品只算一次。 */
export class StockReader {
  private readonly evaluations = new Map<LegacyItem, ItemEvaluation>();
  private readonly counts = new Map<LegacyItem, { expiring: number; expired: number }[]>();
  private supplies: Map<string, SupplyEstimate> | null = null;
  constructor(readonly app: LegacyApp) {}

  evaluate(item: LegacyItem): ItemEvaluation {
    let known = this.evaluations.get(item);
    if (!known) this.evaluations.set(item, known = this.app.Domain.evaluateItem(item));
    return known;
  }

  /** 按单位分开的临期、过期件数；算不出来时是空的。 */
  statusCounts(item: LegacyItem) {
    let known = this.counts.get(item);
    if (!known) this.counts.set(item, known = Object.values(this.app.Domain.summarizeStockDetailStatuses([item])));
    return known;
  }

  /** 一批里只要有一件临期或过期就算。 */
  has(item: LegacyItem, status: 'expiring' | 'expired'): boolean {
    const counts = this.statusCounts(item);
    return counts.length ? counts.some(count => count[status] > 0) : this.evaluate(item).status === status;
  }

  /** 日用品按以往用量估的剩余天数。 */
  supply(item: LegacyItem): SupplyEstimate & { remainingDays: number | null } {
    const { Domain, Storage, state } = this.app;
    this.supplies ??= new Map(Storage.getPreviewSources()?.mixed ? []
      : Domain.getSupplyUsageEstimates(state.items, state.stockHistory).map(group => [group.key, group]));
    return Domain.getSupplyBatchEstimate(item, this.supplies.get(Domain.getProductGroupKey(item)));
  }
}

/** 列表里的一项：在库的一批，或同款归档合在一起。 */
export type PantryEntry = { item: LegacyItem; archive?: undefined } | { archive: ArchiveGroup; item?: undefined };

export const archivedCount = (item: LegacyItem) => Number(item.consumedCount) || Number(item.lastQuantity) || 0;

/** 一组归档共核销多少件；数量对不上时返回 null。requireUnits：不同包装混在一起也算不清。 */
export function redeemedPieces(app: LegacyApp, items: LegacyItem[], requireUnits = false): number | null {
  const { Domain, Utils } = app;
  const batches = new Map<string, { unit?: string; pieces: number }>();
  let total = 0;
  for (const item of items) {
    if (!Domain.archiveConsumedQuantity(item)) continue;
    let pieces = 0;
    if (!requireUnits) pieces = archivedCount(item);
    else {
      if (!item.unit || Domain.hasSharedSeal(item)) return null;
      if (item.purchasePackaging || Domain.isPackageUnit(item.unit)) {
        // 总数只算有记录的数量，不能像列表那样缺了就当 1 件
        const consumed = Number(item.consumedCount) || 0, last = Number(item.lastQuantity) || 0;
        pieces = consumed || last;
        if (!Number.isSafeInteger(pieces) || pieces <= 0 || (consumed && last && consumed !== last)) return null;
      }
    }
    // 旧数据里同一批可能有几份副本：一样就只算一次，不一样就算不清
    const batch = Domain.archiveQuantityGroupId(item);
    const known = batches.get(batch);
    if (known) {
      if (known.unit !== item.unit || known.pieces !== pieces) return null;
    } else {
      batches.set(batch, { unit: item.unit, pieces });
      total += pieces;
    }
  }
  if (!requireUnits) return Utils.round2(total);
  return Number.isSafeInteger(total) ? total : null;
}

export const latestFinish = (group: ArchiveGroup) =>
  group.batches.reduce((latest, item) => (item.finishedDate ?? '') > latest ? item.finishedDate! : latest, '');

// ---- 顶部的统计 ----

function pieceText(app: LegacyApp, pieces: number | null): string {
  return pieces === null ? '件数未明' : '共 ' + app.Utils.formatQuantity(pieces, '件');
}

export function buildSummary(reader: StockReader): { summary: string; expiringTitle: string; statusCards: StatusCard[] } {
  const { app } = reader;
  const { Domain, Utils, state } = app;
  const items = Domain.archiveViewItems(state.items);
  const stocked = items.filter(item => reader.evaluate(item).status !== 'empty');
  const redeemed = items.filter(item => reader.evaluate(item).status === 'empty' && item.manualFeedArchive !== true);
  const food = items.filter(item => Number(item.quantity) > 0 && app.isFoodCategory(item.category));
  const products = new Set(food.map(item => Domain.getProductGroupKey(item)));
  const brands = new Set(food.map(item => (item.brand || '').trim()).filter(Boolean));
  const units = Object.values(Domain.summarizeStockDetailStatuses(state.items));
  const sum = (status: 'expiring' | 'expired') => units.reduce((total, unit) => total + unit[status], 0);
  const warnDays = warningDays(app);
  const card = (status: StatusCard['status'], count: number, pieces: number | null): StatusCard =>
    ({ status, count: Utils.formatNumber(count), zero: count === 0, pieces: pieceText(app, pieces), selected: state.statusFilter === status });
  return {
    summary: '口粮 ' + Utils.formatQuantity(products.size, '款') + ' · ' + Utils.formatQuantity(brands.size, '个品牌'),
    expiringTitle: '包装剩 ' + Utils.formatQuantity(warnDays, '天') + '以内，或开封保鲜期剩余 ' + Utils.formatQuantity(Math.min(10, warnDays), '天') + '以内',
    statusCards: [
      card('in_stock', stocked.length, Domain.summarizeStockQuantity(state.items).pieces),
      card('expiring', stocked.filter(item => reader.has(item, 'expiring')).length, sum('expiring')),
      card('expired', stocked.filter(item => reader.has(item, 'expired')).length, sum('expired')),
      card('empty', Domain.groupEmptyItemsByProduct(redeemed).length, redeemedPieces(app, redeemed, state.statusFilter !== 'empty'))
    ]
  };
}

export const warningDays = (app: LegacyApp) => Number(app.state.settings.warnDays) || 60;

export function countExpiring(app: LegacyApp): number {
  const reader = new StockReader(app);
  return app.Domain.archiveViewItems(app.state.items).filter(item => reader.evaluate(item).status !== 'empty' && reader.has(item, 'expiring')).length;
}

// ---- 筛选 ----

function matchesStatus(reader: StockReader, item: LegacyItem): boolean {
  const { app: { Domain, state } } = reader;
  const { statusFilter, pantryHealthFilter } = state;
  if (pantryHealthFilter === 'expiring_packages') return reader.statusCounts(item).some(unit => unit.expiring > 0);
  const { status } = reader.evaluate(item);
  if (statusFilter === 'in_stock') { if (status === 'empty') return false; }
  else if (statusFilter === 'expiring' || statusFilter === 'expired') { if (!reader.has(item, statusFilter)) return false; }
  else if (statusFilter !== 'all' && status !== statusFilter) return false;
  if (pantryHealthFilter === 'opened') return Boolean(Domain.isStockOpened(item));
  if (pantryHealthFilter === 'expiring_or_opened') return reader.has(item, 'expiring') || Boolean(Domain.isStockOpened(item));
  return true;
}

export function toEntries(app: LegacyApp, items: LegacyItem[]): PantryEntry[] {
  const { Domain } = app;
  if (app.state.statusFilter === 'empty') {
    return [items.filter(item => !item.manualFeedArchive), items.filter(item => item.manualFeedArchive)]
      .flatMap(part => Domain.groupEmptyItemsByProduct(part)).map(archive => ({ archive }));
  }
  const groups = new Map(Domain.groupEmptyItemsByProduct(items.filter(item => item.quantity <= 0)).map(group => [group.groupKey, group]));
  const entries: PantryEntry[] = [];
  for (const item of items) {
    if (item.quantity > 0) { entries.push({ item }); continue; }
    const key = Domain.getProductGroupKey(item), archive = groups.get(key);
    if (archive) entries.push({ archive });
    groups.delete(key);
  }
  return entries;
}

export const categoryIds = ['dry', 'can', 'freeze', 'treat', 'supp', 'med', 'supplies'] as const;

/** resetMissing：选中的分类已经没有商品时回到「全部」。 */
export function buildCategories(reader: StockReader, resetMissing: boolean): { categories: CategoryChip[]; categoriesCollapsed: boolean } {
  const { app } = reader;
  const { Domain, Utils, state } = app;
  const matched = Domain.archiveViewItems(state.items).filter(item => matchesStatus(reader, item) && (state.statusFilter !== 'empty' || !item.manualFeedArchive));
  const counts: Record<string, number> = {};
  const entries = toEntries(app, matched);
  for (const { item, archive } of entries) {
    const category = Utils.pantryCategory(item ?? archive.latestItem);
    counts[category] = (counts[category] ?? 0) + 1;
  }
  if (resetMissing && state.catFilter !== 'all' && !counts[state.catFilter]) state.catFilter = 'all';
  const chip = (id: string, label: string, iconHtml: string, count: number): CategoryChip =>
    ({ id, label, iconHtml, count: Utils.formatNumber(count), hidden: id !== 'all' && !count && id !== state.catFilter, active: id === state.catFilter });
  const categories = [chip('all', '全部', '', entries.length),
    ...categoryIds.map(id => chip(id, app.CATEGORIES[id].label, Utils.getCategoryIcon(id, 20), counts[id] ?? 0))];
  const shown = categories.filter(category => category.id !== 'all' && !category.hidden).length;
  // 只有一类时不用选
  const categoriesCollapsed = shown === 1 && entries.length > 0 && (state.catFilter === 'all' || (counts[state.catFilter] ?? 0) > 0);
  return { categories, categoriesCollapsed };
}

export function brandNames(app: LegacyApp): string[] {
  const names = new Set(app.Domain.archiveViewItems(app.state.items).map(item => (item.brand || '').trim()).filter(Boolean));
  return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

/** 已核销、日用品和其他商品各有自己的排序方式，分开记住。 */
export function sorting(app: LegacyApp): Pick<PantryView, 'sort' | 'sortOptions'> {
  const { state } = app;
  if (state.statusFilter === 'empty') return { sort: state.archiveSortBy || 'finished_desc', sortOptions: ['finished_desc', 'brand_asc'] };
  if (state.catFilter === 'supplies') return { sort: state.supplySortBy || 'supply_days_asc', sortOptions: ['supply_days_asc', 'supply_arrival_desc'] };
  return { sort: state.sortBy, sortOptions: ['exp_asc', 'exp_desc', 'prod_desc', 'qty_desc', 'brand_asc'] };
}

function matchesFilters(reader: StockReader, item: LegacyItem): boolean {
  const { app: { Utils, state } } = reader;
  if (!matchesStatus(reader, item)) return false;
  if (state.catFilter === 'food' ? reader.evaluate(item).group !== 'food' : state.catFilter !== 'all' && Utils.pantryCategory(item) !== state.catFilter) return false;
  if (state.brandFilter !== 'all' && (item.brand || '').trim() !== state.brandFilter) return false;
  const wanted = state.searchQuery.trim().toLowerCase();
  return !wanted || [item.brand, item.name, item.subtype, Utils.isSnackCan(item) && '罐头', item.spec, Utils.formatInventoryItemSpec(item),
    // 规格显示成 6L、85g，写成 6升、85克也要能搜到
    item.unit_spec_value && item.unit_spec_value + (item.unit_spec_unit ?? ''), item.unit_net_weight_g && item.unit_net_weight_g + '克', item.location, item.batchCode, item.notes,
    ...(item.flavors ?? []).map(flavor => flavor.name)].filter(Boolean).join(' ').toLowerCase().includes(wanted);
}

const byBrand = (a: LegacyItem, b: LegacyItem) => String(a.brand || '').localeCompare(String(b.brand || ''), 'zh-CN');

/** 在库商品按选的方式排；归档的都在后面：同款还有货的在前，再按最近核销。 */
export function findEntries(reader: StockReader): { entries: PantryEntry[]; items: LegacyItem[] } {
  const { app } = reader;
  const { Domain, state } = app;
  const { sort } = sorting(app);
  const archiveMode = state.statusFilter === 'empty', supplyMode = !archiveMode && state.catFilter === 'supplies';
  const items = Domain.archiveViewItems(state.items).filter(item => matchesFilters(reader, item));
  const days = (item: LegacyItem) => reader.evaluate(item).effectiveDays;
  const orders: Record<string, (a: LegacyItem, b: LegacyItem) => number> = {
    exp_asc: (a, b) => days(a) - days(b),
    exp_desc: (a, b) => days(b) - days(a),
    prod_desc: (a, b) => String(b.prodDate || '').localeCompare(String(a.prodDate || '')),
    qty_desc: (a, b) => (Number(b.quantity) || 0) - (Number(a.quantity) || 0),
    brand_asc: byBrand
  };
  const order = orders[state.sortBy];
  if (!archiveMode && order) items.sort(order);
  const entries = toEntries(app, items);

  if (archiveMode) {
    entries.sort((a, b) => sort === 'brand_asc' ? byBrand(a.archive!.latestItem, b.archive!.latestItem) : latestFinish(b.archive!).localeCompare(latestFinish(a.archive!)));
    return { entries, items };
  }
  /** 只排在库的，归档先放到后面。 */
  const sortStocked = (compare: (a: LegacyItem, b: LegacyItem) => number) =>
    entries.sort((a, b) => a.item && b.item ? compare(a.item, b.item) : Number(!a.item) - Number(!b.item));
  if (supplyMode) {
    const left = (item: LegacyItem) => reader.supply(item).remainingDays ?? Infinity;
    sortStocked((a, b) => sort === 'supply_arrival_desc'
      ? String(reader.supply(b).latestArrivalDate).localeCompare(String(reader.supply(a).latestArrivalDate)) : left(a) - left(b));
  } else if (state.pantryDisplayMode === 'compact' && sort === 'exp_asc') {
    const groups: Record<string, number> = { expired: 0, expiring: 1, fresh: 2 };
    sortStocked((a, b) => groups[reader.evaluate(a).status]! - groups[reader.evaluate(b).status]!);
  }
  const stockedKeys = new Set(entries.some(entry => entry.archive)
    ? state.items.filter(item => Number(item.quantity) > 0).map(item => Domain.getProductGroupKey(item)) : []);
  const rank = ({ archive }: PantryEntry) => !archive ? 0 : stockedKeys.has(archive.groupKey) ? 1 : 2;
  entries.sort((a, b) => rank(a) - rank(b) || (a.archive && b.archive
    ? (sort === 'brand_asc' ? byBrand(a.archive.latestItem, b.archive.latestItem) : 0) || latestFinish(b.archive).localeCompare(latestFinish(a.archive)) : 0));
  return { entries, items };
}

/** 「当前筛选：…」；没有筛选时为空。 */
export function resultText(app: LegacyApp, entries: PantryEntry[], items: LegacyItem[]): string {
  const { Utils, state } = app;
  const filtered = state.statusFilter !== 'in_stock' || state.pantryHealthFilter || state.catFilter !== 'all' || state.brandFilter !== 'all' || state.searchQuery.trim();
  if (!filtered) return '';
  if (state.statusFilter !== 'empty') return '当前筛选结果：共 ' + Utils.formatQuantity(entries.length, state.statusFilter === 'all' ? '条商品记录' : '批商品');
  const redeemed = items.filter(item => !item.manualFeedArchive);
  const pieces = redeemedPieces(app, redeemed);
  return '当前筛选：' + toEntries(app, redeemed).length + ' 款，' + (pieces === null ? '核销件数未明' : '共 ' + Utils.formatNumber(pieces) + ' 件已核销');
}
