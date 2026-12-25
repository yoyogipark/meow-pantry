// 在库商品的卡片（详细、日用品、极简行）要显示的内容。

import { stockMood } from '../core/cat-mood';
import type { Cover } from '../ui/components/Photo';
import { parseAttributes } from '../ui/components/Markup';
import type {
  CardMenuView, CompactRowView, DatePanelView, DetailCardView, OpenProgressView, OpenStockView, RatingView, StockBarView, SupplyCardView, Tier
} from '../ui/pantry/types';
import type { LegacyApp, LegacyItem } from './globals';
import { canChangeLeft, leftText } from './stock-left';
import { warningDays, type StockReader } from './pantry-query';

/** 一张照片，或者分类的默认插画。 */
export function coverFrom(app: LegacyApp, src: string, item: Partial<LegacyItem>): Cover {
  const attributes = parseAttributes(app.Utils.photoAttributes(src, item));
  return { src: attributes.src ?? '', photoId: attributes['data-photo-id'], category: attributes['data-photo-category'] };
}
export const coverOf = (app: LegacyApp, item: Partial<LegacyItem>): Cover => coverFrom(app, app.getItemCoverSrc(item), item);
export const photoCount = (app: LegacyApp, item: LegacyItem) => app.getItemImages(item).length;
export const categoryLabel = (app: LegacyApp, item: LegacyItem) => (app.CATEGORIES[app.Utils.pantryCategory(item)] ?? app.CATEGORIES.dry).label;
const joined = (parts: (string | false | null | undefined)[], separator: string) => parts.filter(Boolean).join(separator);
const unitOf = (item: LegacyItem) => item.unit || '件';

// ---- 开封情况 ----

interface OpenStock {
  opened: boolean;
  /** 「开封余 半罐」「已开封 2罐」「共用包装已开封」 */
  text: string;
  dates: string[];
  packages: number;
  /** 能一件件数清楚时，开封了几件。 */
  countable: number;
}

/** 余量是 0 也可能只是没记录，这时只写「已开封」。 */
function openStock(app: LegacyApp, item: LegacyItem): OpenStock {
  const { Domain, Utils } = app;
  const unit = unitOf(item), quantity = Number(item.quantity);
  const opened = Boolean(Domain.isStockOpened(item)), shared = Domain.hasSharedSeal(item);
  const flavors = item.flavors?.filter(flavor => (flavor.quantity ?? 0) > 0 && flavor.openedDate);
  const packages = flavors?.length ?? (opened ? 1 : 0);
  const independent = !shared && (item.purchasePackaging || Domain.isPackageUnit(unit) || unit === '粒');
  const countable = independent && Number.isSafeInteger(quantity) && quantity >= packages ? packages : 0;
  let text = !opened ? '' : shared ? '共用包装已开封' : '已开封 ' + Utils.formatQuantity(Math.max(1, packages), unit);
  if (countable === 1) {
    const rest = Utils.formatRemainFractionText((flavors?.[0] ?? item).openRemainFraction, unit, true);
    if (rest) text = '开封余 ' + rest.slice(1);
  }
  const dates = shared || !flavors ? [item.openedDate].filter((date): date is string => Boolean(date)) : flavors.map(flavor => flavor.name + ' ' + flavor.openedDate);
  return { opened, text, dates, packages, countable };
}

/** 开封了多少；数不清时 count 是 null。共用密封的整盒按盒算。 */
export function openedCount(app: LegacyApp, item: LegacyItem): { count: number | null; unit: string } {
  const unit = unitOf(item);
  if (!app.Domain.isStockOpened(item)) return { count: 0, unit };
  if (app.Domain.hasSharedSeal(item)) {
    const outerUnit = item.purchasePackaging?.outerUnit;
    return item.isOpened && outerUnit ? { count: 1, unit: outerUnit } : { count: null, unit };
  }
  return { count: openStock(app, item).countable || null, unit };
}

// ---- 卡片底部的小猫 ----

/** productQuantity：同款所有批次一共还有多少，决定「在库」小猫的表情。 */
export function buildStockBar(app: LegacyApp, item: LegacyItem, productQuantity: number): StockBarView {
  const { Utils } = app;
  const unit = unitOf(item), opened = openedCount(app, item);
  const eaten = Number(item.eatenCount) || 0, discarded = Number(item.discardedCount) || 0;
  const column = (kind: 'stock' | 'opened' | 'used', label: string, count: number | null, countUnit: string, mood: StockBarView['columns'][number]['mood']) => ({
    kind, mood, label, count: count === null ? '—' : Utils.formatNumber(count), unit: count !== null && opened.unit !== unit ? countUnit : '', zero: count === 0,
    spoken: count === null ? label + '数量未确认' : label + ' ' + Utils.formatQuantity(count, countUnit)
  });
  return {
    columns: [
      column('stock', '在库', Number(item.quantity) || 0, unit, stockMood(productQuantity, unit)),
      column('opened', '开封', opened.count, opened.unit, 'smile'),
      column('used', '已用', discarded > eaten ? null : Utils.round2(eaten - discarded), unit, 'closed')
    ]
  };
}

/** 同款（所有批次）还有多少。 */
export function productQuantities(app: LegacyApp): (item: LegacyItem) => number {
  const totals = new Map(app.Stats.aggregateUniqueProducts(app.state.items).map(product => [product.key, product.inStockQty]));
  return item => totals.get(app.Domain.getProductGroupKey(item)) ?? 0;
}

// ---- 卡片的各部分 ----

export function buildMenu(app: LegacyApp, item: LegacyItem): CardMenuView {
  const { Domain } = app;
  const stocked = Number(item.quantity) > 0, shared = Domain.hasSharedSeal(item);
  const canOpen = stocked && (item.flavors
    ? item.flavors.some(flavor => Number(flavor.quantity) > 0 && (shared ? !item.isOpened : !flavor.openedDate))
    : !item.isOpened && (app.isFoodCategory(item.category) || item.category === 'med' || item.category === 'supplies'));
  return {
    canOpen, openIcon: app.ICON_OPEN, openTitle: item.category === 'supplies' ? '开封' : '记开封',
    openHint: '从在库拆 1 ' + (shared && item.purchasePackaging?.outerUnit || unitOf(item)),
    // 日用品有自己的「记用完」按钮
    finish: !stocked || item.category === 'supplies' ? null : canChangeLeft(app, item, openStock(app, item).countable) ? 'left' : 'all'
  };
}

export function buildRatings(app: LegacyApp, item: LegacyItem): RatingView | null {
  const entries = item.flavors
    ? item.flavors.map(flavor => ({ name: flavor.name, badge: app.getPalatabilityBadgeInfo({ category: item.category, palatability: flavor.palatability }) }))
    : [{ name: '', badge: app.getPalatabilityBadgeInfo(item) }];
  const emojis = entries.flatMap(({ badge }) => badge ? [badge.emoji || app.getPalatabilityEmoji(badge.key)] : []);
  if (!emojis.length) return null;
  return {
    emojis: emojis.slice(0, 2), more: Math.max(0, emojis.length - 2),
    label: entries.map(({ name, badge }) => (name && name + '：') + (badge?.label ?? '未测')).join('；'),
    details: entries.map(({ name, badge }) => (name && name + ' ') + (badge ? (badge.emoji || app.getPalatabilityEmoji(badge.key)) + ' ' + badge.label : '未测'))
  };
}

function tierOf(app: LegacyApp, days: number | null, opening: boolean): Tier {
  const threshold = warningDays(app);
  return app.Utils.expiryTier(days, opening ? Math.min(10, threshold) : threshold);
}

function shelfPercent(app: LegacyApp, item: LegacyItem, days: number | null): number | null {
  if (days === null || !item.prodDate || !item.expDate) return null;
  const total = app.Utils.diffDaysBetween(item.prodDate, item.expDate);
  if (total === 0) return days > 0 ? 100 : 0;
  return total !== null && total > 0 ? Math.max(0, Math.min(100, days / total * 100)) : null;
}
function openPercent(item: LegacyItem, days: number | null): number | null {
  const limit = Number(item.openDaysLimit);
  return days !== null && Number.isInteger(limit) && limit > 0 && Number.isFinite(days) ? Math.min(100, Math.max(0, days) / limit * 100) : null;
}

function buildDates(app: LegacyApp, item: LegacyItem, days: number | null, opened: boolean, primary: boolean): DatePanelView | null {
  const { Utils } = app;
  if (!item.prodDate && !item.shelfLifeValue && !item.expDate) return null;
  const percent = shelfPercent(app, item, days);
  return {
    opened, primary, tone: Utils.formatDays(days).tone, tier: tierOf(app, days, false), production: item.prodDate || '',
    shelfLife: item.shelfLifeValue ? Utils.formatQuantity(item.shelfLifeValue, item.shelfLifeUnit === 'days' ? '天' : '个月') : '',
    expiry: item.expDate ? { date: item.expDate, left: Utils.formatExpiryShort(days, false) } : null,
    progress: percent === null ? null : { percent, label: '保质期剩余 ' + Utils.formatPercent(percent) }
  };
}

/** 「开封保鲜期剩 3 天」；营养品、药品、日用品不说保鲜。 */
const openingText = (app: LegacyApp, item: LegacyItem, days: number | null) => app.isFoodCategory(item.category) ? app.Utils.formatOpeningExpiry(days) : app.Utils.formatOpeningExpiry(days).replace('开封保鲜期', '开封后使用期限');

function openProgress(app: LegacyApp, item: LegacyItem, days: number | null): OpenProgressView | null {
  const { Utils } = app;
  const percent = openPercent(item, days);
  if (percent === null) return null;
  return {
    percent, label: (app.isFoodCategory(item.category) ? '开封保鲜期剩余 ' : '开封后使用期限剩余 ') + Utils.formatPercent(percent), tone: Utils.formatDays(days).tone, tier: tierOf(app, days, true),
    text: openingText(app, item, days), total: '共 ' + Utils.formatQuantity(Number(item.openDaysLimit), '天')
  };
}

function buildOpened(app: LegacyApp, item: LegacyItem, stock: OpenStock, days: number | null, primary: boolean): OpenStockView | null {
  const { Utils } = app;
  if (!stock.opened) return null;
  const box = { primary, tone: Utils.formatDays(days).tone, tier: tierOf(app, days, true) };
  const flavors = ['can', 'treat'].includes(item.category) && !app.Domain.hasSharedSeal(item)
    ? item.flavors?.filter(flavor => Number(flavor.quantity) > 0 && flavor.openedDate) : undefined;
  if (flavors?.length) {
    return {
      ...box, entries: flavors.map(flavor => ({
        flavor: flavor.name, date: flavor.openedDate!, progress: openProgress(app, item, Utils.openShelfDaysRemaining(flavor.openedDate, item.openDaysLimit)),
        stock: '开封余 ' + (Utils.formatRemainFractionText(flavor.openRemainFraction, unitOf(item), true).slice(1) || '未记录')
      }))
    };
  }
  return { ...box, entries: [{ flavor: '', stock: stock.countable === 1 && leftText(app, item) || stock.text, date: stock.dates.join(' · '), progress: openProgress(app, item, days) }] };
}

function buildPrice(app: LegacyApp, item: LegacyItem): string {
  const { Utils } = app;
  const unit = unitOf(item), pack = item.purchasePackaging;
  const price = Utils.formatMoney(item.price, item.currency, unit);
  if (pack && price) return price + ' · ' + Utils.formatMoney(Number(item.price) * pack.size, item.currency, pack.outerUnit) + '（' + Utils.formatQuantity(pack.size, unit) + '）';
  const per100 = price && !item.flavors && app.getCategoryGroup(app.Utils.pantryCategory(item)) === 'food'
    ? Utils.formatPer100gPrice(item.price, item.currency, item.unit_net_weight_g) : '';
  return price + (per100 && '（' + per100 + '）');
}

function buildLastFed(app: LegacyApp, item: LegacyItem): DetailCardView['lastFed'] {
  const date = app.Domain.getLastFedInfoForItem(item)?.date;
  const days = date ? app.Utils.diffDaysBetween(date, app.Utils.getTodayStr()) : null;
  if (days === null || days < 0) return null;
  return {
    tone: days === 0 ? 'today' : days > 7 ? 'overdue' : 'recent',
    label: days === 0 ? '今天' : days === 1 ? '昨天' : app.Utils.formatQuantity(days, '天') + '前'
  };
}

/** 「猫粮 · 幼猫粮」里的「猫粮」不重复写两遍。 */
function subtypeOf(app: LegacyApp, item: LegacyItem): string {
  const subtype = app.Utils.isSnackCan(item) ? '罐头' : item.subtype || '', label = categoryLabel(app, item);
  return subtype.includes(label) ? subtype.split(label).join('').replace(/^[\s·・/、_-]+|[\s·・/、_-]+$/g, '') : subtype;
}

function cardBase(app: LegacyApp, item: LegacyItem, quantityOf: (item: LegacyItem) => number) {
  return {
    id: item.id, cover: coverOf(app, item), photoCount: photoCount(app, item), name: item.name, spec: app.Utils.formatInventoryItemSpec(item), brand: item.brand,
    categoryIconHtml: app.Utils.getCategoryIcon(item.category, 20), location: item.location || '', channel: item.batchCode || '',
    stock: buildStockBar(app, item, quantityOf(item))
  };
}

export function buildDetailCard(reader: StockReader, item: LegacyItem, quantityOf: (item: LegacyItem) => number): DetailCardView | SupplyCardView {
  const { app } = reader;
  if (item.category === 'supplies') return buildSupplyCard(reader, item, quantityOf);
  const { expDays, openRemaining } = reader.evaluate(item);
  const stock = openStock(app, item);
  const openFirst = stock.opened && openRemaining !== null && Number.isFinite(openRemaining) && (expDays === null || !Number.isFinite(expDays) || openRemaining <= expDays);
  const subtype = subtypeOf(app, item);
  return {
    ...cardBase(app, item, quantityOf), kind: 'detail', menu: buildMenu(app, item),
    category: categoryLabel(app, item) + (subtype && ' · ' + subtype), price: buildPrice(app, item), lastFed: buildLastFed(app, item), ratings: buildRatings(app, item),
    dates: buildDates(app, item, expDays, stock.opened, !openFirst), opened: buildOpened(app, item, stock, openRemaining, openFirst),
    flavorStockHtml: item.flavors && !['can', 'treat'].includes(item.category) ? app.UI.flavorStockText(item, false, true) : '',
    notes: String(item.notes ?? '').trim(), feedLabel: app.getCategoryGroup(app.Utils.pantryCategory(item)) === 'med' ? '记用药' : '记喂食'
  };
}

function buildSupplyCard(reader: StockReader, item: LegacyItem, quantityOf: (item: LegacyItem) => number): SupplyCardView {
  const { app } = reader;
  const { Utils } = app;
  const unit = unitOf(item), supply = reader.supply(item);
  const average = Number(supply.averageCycleDays), { remainingDays } = supply;
  const known = average > 0 && Number.isFinite(average) && remainingDays !== null;
  const opened = Boolean(item.isOpened && item.openedDate);
  const spec = Utils.formatInventoryItemSpec(item);
  const purchased = Number(item.lastQuantity) || (Number(item.quantity) || 0) + (Number(item.eatenCount) || 0);
  const daysLeft = '预计还能用 ' + Utils.formatNumber(remainingDays ?? 0) + ' 天';
  const sampleNote = item.isSample ? '示例库存未计入预测' : '';
  const used = Number(supply.currentUsedDays) || 0, ratio = average > 0 ? used / average * 100 : 0;
  const limit = Number(item.openDaysLimit);
  const freshDays = opened ? Utils.openShelfDaysRemaining(item.openedDate, limit) : null;
  return {
    ...cardBase(app, item, quantityOf), kind: 'supply', menu: buildMenu(app, item),
    spec: spec && spec + '/' + unit, price: Utils.formatMoney(item.price, item.currency, unit),
    purchased: purchased > 0 ? '购入 ' + Utils.formatNumber(purchased) + unit : '',
    dates: buildDates(app, item, reader.evaluate(item).expDays, opened, true),
    freshness: limit > 0 ? {
      tone: Utils.formatDays(freshDays).tone, limit: '开封后使用期限 ' + Utils.formatQuantity(limit, '天'), left: freshDays === null ? '' : openingText(app, item, freshDays)
    } : null,
    estimate: opened ? '' : known ? '本批剩 ' + Utils.formatNumber(supply.quantity) + ' ' + unit + ' · ' + daysLeft : sampleNote,
    cycle: opened ? {
      tone: ratio > 100 ? 'danger' : ratio >= 70 ? 'warning' : 'ok', opened: '当前这' + unit + ' · 开封 ' + item.openedDate, used: '已用 ' + Utils.formatNumber(used) + '天',
      estimate: !known ? sampleNote : ratio > 100 ? '已超过平均 ' + Utils.formatNumber(Math.max(0, used - average)) + ' 天' : daysLeft,
      percent: known ? Math.min(100, ratio) : null
    } : null
  };
}

// ---- 极简行 ----

/** 左滑露出的按钮：按类别记喂食、用药、用完或开封；没货的是「复购」。 */
export function swipeAction(app: LegacyApp, item: LegacyItem): CompactRowView['swipe'] {
  const itemId = item.id;
  if (!(Number(item.quantity) > 0)) return { action: 'restock-new', itemId, icon: 'shopping-cart', label: '复购' };
  const group = app.getCategoryGroup(app.Utils.pantryCategory(item));
  if (group === 'supplies') return item.isOpened ? { action: 'consume-one', itemId, icon: 'paw-print', label: '记用完' } : { action: 'toggle-open', itemId, icon: app.ICON_OPEN, label: '开封' };
  return { action: 'log-feed', itemId, icon: 'paw-print', label: group === 'med' ? '记用药' : '记喂食' };
}
export const swipeHint = (label: string) => '。左滑或按左方向键显示' + label;

export function buildCompactRow(reader: StockReader, item: LegacyItem): CompactRowView {
  const { app } = reader;
  const { Utils } = app;
  const unit = unitOf(item), spec = Utils.formatInventoryItemSpec(item), category = categoryLabel(app, item);
  const { expDays, openRemaining: openDays } = reader.evaluate(item);
  const opened = item.category === 'supplies' ? Boolean(item.isOpened && item.openedDate) : Boolean(app.Domain.isStockOpened(item));
  // 开封后比保质期先到期时，显示开封的
  const showOpening = openDays !== null && (expDays === null || openDays < expDays);
  const days = showOpening ? openDays : expDays;
  const status = showOpening ? (!opened ? '未开封' : Utils.formatExpiryShort(openDays, true))
    : expDays !== null ? Utils.formatExpiryShort(expDays, false) : item.category === 'supplies' && !item.expDate ? '' : '未填写到期日期';
  const used = Number(item.eatenCount) || 0;
  const stock = '在库 ' + Utils.formatQuantity(Number(item.quantity) || 0, unit) + ' · 开封 ' + Utils.formatNumber(opened ? Math.max(1, openStock(app, item).packages) : 0) +
    (used > 0 ? ' · ' + (item.discardedCount ? '核销 ' : '已用 ') + Utils.formatNumber(used) : '');
  const { tone } = Utils.formatDays(days);
  // 和详细卡片一样，条越长剩得越多
  const percent = showOpening ? openPercent(item, openDays) : shelfPercent(app, item, expDays);
  const swipe = swipeAction(app, item);
  return {
    key: item.id, archived: false, soldOut: false, status, name: item.name, spec, stock, swipe, cover: coverOf(app, item),
    tone: tone === 'unknown' ? 'unknown' : tone === 'expired' || tone === 'urgent' ? 'danger' : tone === 'warning' ? 'warning' : 'ok',
    tier: tierOf(app, days, showOpening), brand: joined([item.brand, category, Utils.isSnackCan(item) && '罐头'], ' · '), percent,
    label: '查看批次详情：' + joined([item.brand, category, item.name, spec, status, stock], '，') + swipeHint(swipe.label)
  };
}
