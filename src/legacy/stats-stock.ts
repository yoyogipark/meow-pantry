// 整理「消耗与到期」要显示的内容。库存和效期的规则在旧的 domain.js 里，这里只做挑选、排序和措辞。

import { leftoversInOrder } from '../core/forecast';
import type { FeedItem, MainNote, MainNoteNotice, MiniNote, StockView, TimelineProduct } from '../ui/stats/types';
import type { LegacyApp, LegacyFlavor, LegacyItem, StockEntry } from './globals';
import { dailyRate } from './meal-plan';
import { coverOf } from './pantry-cards';

export interface StockToggles { selectedEffect: string; effectListExpanded: boolean; timelineOpen: boolean; timelineExpanded: boolean; surplusExpanded: ReadonlySet<string> }
type Metrics = ReturnType<LegacyApp['Stats']['computeOverviewMetrics']>;
type Forecasts = ReturnType<LegacyApp['Forecast']['compute']>;

const mainCategories = ['dry', 'can', 'freeze'] as const;
const miniCategories = ['treat', 'supp', 'med', 'supplies'] as const;
const effectOrder = ['日常营养', '排毛', '美毛', '补水', '泌尿', '清新口气', '体内驱虫', '体外驱虫'];
const effectListPreview = 5;
/** 几天内到期或要吃完才算「需要处理」；更晚的看「未来到期」。 */
const urgentDays = 7;

/** 开封余量填了一个 0 到 1 之间的数才算知道。 */
const knownFraction = (fraction: number | undefined): fraction is number => fraction !== undefined && fraction > 0 && fraction < 1;
const quantityOf = (item: LegacyItem) => Number(item.quantity) || 0;

export function formatUnits({ Utils }: LegacyApp, totals: Record<string, number>): string {
  return Object.entries(totals).map(([unit, quantity]) => Utils.formatQuantity(quantity, unit)).join(' · ');
}

export function buildStockView(app: LegacyApp, metrics: Metrics, today: string, toggles: StockToggles): StockView {
  const { state, Utils, Forecast } = app;
  const rate = dailyRate(app), forecasts = Forecast.compute(state.items, state.stockHistory, rate.grams, today, today);
  const expired = expiredTasks(app);
  const next = feedNext(app, forecasts, today, toggles.surplusExpanded);
  const attention = expired.length + next.urgent.length + next.surplus.length;
  return {
    attentionCount: attention ? Utils.formatQuantity(attention, '项') : '',
    expired,
    feedNext: next,
    values: stockValues(app, metrics),
    mainNotes: mainCategories.map(category => mainNote(app, category, metrics, forecasts, today, rate)),
    miniNotes: miniNotes(app, metrics),
    guessed: rate.guessed.length ? {
      category: rate.guessed[0]!,
      text: (rate.guessed.length < mainCategories.length ? rate.guessed.map(category => app.CATEGORIES[category].label).join('、') : '') + '没设每日量，按最近 14 天吃的估算'
    } : null,
    effects: effects(app, toggles),
    timeline: { open: toggles.timelineOpen, ...timeline(app, today, toggles.timelineExpanded) }
  };
}

const displayName = ({ item, flavor }: { item: LegacyItem; flavor: LegacyFlavor | null }) =>
  item.name + (flavor && item.flavors!.length > 1 ? ' · ' + flavor.name : '');

function stockValues({ Utils }: LegacyApp, { groupTotals }: Metrics): StockView['values'] {
  const total = (key: 'cny' | 'jpy') => groupTotals.food[key] + groupTotals.supp[key] + groupTotals.med[key] + groupTotals.supplies[key];
  return ([['CNY', total('cny')], ['JPY', total('jpy')]] as const).filter(([, amount]) => amount > 0).map(([currency, amount]) => {
    const text = Utils.formatMoney(amount, currency);
    return { currency, amount: text.slice(0, -1), unit: text.slice(-1) };
  });
}

// ---- 需要处理 ----

function expiredTasks(app: LegacyApp): StockView['expired'] {
  const { state, Domain, Utils } = app;
  const warningDays = Number(state.settings.warnDays) || 60;
  const rows = state.items.filter(item => item.quantity > 0).flatMap((item): (StockEntry & { shared?: boolean })[] => {
    const entries = Domain.stockExpiryEntries(item);
    // 共用密封的整盒全过期时，合成一项一起丢。
    if (Domain.hasSharedSeal(item) && entries.length && entries.every(entry => entry.evaluation.status === 'expired')) {
      return [{ item, flavor: null, opened: Boolean(item.isOpened), quantity: item.quantity, evaluation: Domain.evaluateItem(item), shared: true }];
    }
    return entries;
  }).filter(entry => entry.evaluation.status === 'expired').map(entry => {
    const { expDays, openRemaining } = entry.evaluation;
    const byDate = expDays !== null && expDays <= warningDays ? expDays : null;
    const byOpening = openRemaining !== null && openRemaining <= Math.min(10, warningDays) ? openRemaining : null;
    const opening = byOpening !== null && (byDate === null || byOpening < byDate);
    const days = opening ? byOpening : byDate;
    // null 按 0 算，和原来的比较方式一致
    return { ...entry, opening, days, rank: (days ?? 0) < 0 ? 0 : opening ? 2 : 1 };
  }).sort((a, b) => a.rank - b.rank || (a.days ?? 0) - (b.days ?? 0));

  return rows.map((entry, index) => ({
    key: [entry.item.id, entry.flavor?.id ?? '', entry.opened, index].join('|'),
    itemId: entry.item.id,
    flavorId: entry.flavor?.id,
    opened: entry.opened,
    cover: coverOf(app, entry.item),
    brand: entry.item.brand,
    name: displayName(entry) + (entry.shared ? ' · 共用密封整' + entry.item.purchasePackaging!.outerUnit : ''),
    days: Utils.formatExpiryShort(entry.days, entry.opening),
    detail: Utils.formatQuantity(entry.quantity, entry.item.unit || '件') + (entry.opened ? ' · 已开封' : ' · 未开封')
  }));
}

/** 同一口味有一件开封的已经过期，要先处理它，不能接着开新的。 */
const blockedByExpiredOpen = (entry: StockEntry, entries: StockEntry[]) =>
  !entry.opened && entries.some(other => other.flavor === entry.flavor && other.opened && other.evaluation.status === 'expired');

// ---- 接下来先喂 ----

type Food = typeof mainCategories[number];
interface Portion { item: LegacyItem; flavor: LegacyFlavor | null; opened: boolean; days: number; opening: boolean; blocked: boolean; quantity: number; grams: number; leftover: number }

/** 一批里期限相同的合成一份，克数按「能吃的」算：开封件按余量，其余归没开封的。 */
function portionsOf({ Domain, Forecast }: LegacyApp, item: LegacyItem, today: string): Portion[] {
  const entries = Domain.stockExpiryEntries(item);
  const portions = new Map<string, Portion>();
  for (const entry of entries) {
    if (entry.evaluation.status === 'expired') continue;
    const { expDays, openRemaining } = entry.evaluation;
    const opening = entry.opened && openRemaining !== null && (expDays === null || openRemaining <= expDays);
    const days = (opening ? openRemaining : expDays) ?? Infinity;
    const blocked = blockedByExpiredOpen(entry, entries);
    const key = [entry.opened, days, blocked].join('|');
    const same = portions.get(key);
    if (same) same.quantity += entry.quantity;
    else portions.set(key, { item, flavor: entry.flavor, opened: entry.opened, days, opening, blocked, quantity: entry.quantity, grams: 0, leftover: 0 });
  }
  const rows = Array.from(portions.values());
  const stock = Forecast.batchStock(item, today);
  if (!stock?.grams || !rows.length) return rows;
  let sealed = stock.grams;
  for (const entry of stock.openedPackages) {
    const row = rows.find(portion => portion.opening && portion.days === entry.days) ?? rows.find(portion => portion.opened);
    if (!row) continue;
    row.grams += entry.grams;
    sealed -= entry.grams;
  }
  // 没开封的有几份时（有的口味要先处理过期件），按件数分
  const rest = rows.filter(portion => !portion.opened);
  const targets = rest.length ? rest : rows.slice(0, 1);
  const total = targets.reduce((sum, portion) => sum + portion.quantity, 0);
  for (const portion of targets) portion.grams += Math.max(0, sealed) * portion.quantity / total;
  return rows;
}

function feedNext(app: LegacyApp, forecasts: Forecasts, today: string, expanded: ReadonlySet<string>): StockView['feedNext'] {
  const { state, Utils, CATEGORIES, getCategoryGroup } = app;
  const byDays = (a: Portion, b: Portion) => (a.days === b.days ? 0 : a.days - b.days) || Number(b.opened) - Number(a.opened);
  const portionsIn = (match: (item: LegacyItem) => boolean) =>
    state.items.filter(item => quantityOf(item) > 0 && match(item)).flatMap(item => portionsOf(app, item, today)).sort(byDays);
  const horizon = Number(state.settings.warnDays) || 60;
  const grams = (value: number) => `≈${Utils.formatNumber(value, 0)}g`;
  const isUrgent = (portion: Portion) => portion.days <= urgentDays;

  const view = (portion: Portion, tone: FeedItem['tone']): FeedItem => {
    const { item, flavor, opened, days, opening, blocked, quantity } = portion;
    const fraction = (flavor ?? item).openRemainFraction;
    const known = knownFraction(fraction);
    return {
      key: [item.id, opened, days, blocked].join('|'),
      itemId: item.id,
      flavorId: flavor?.id,
      cover: coverOf(app, item),
      brand: item.brand,
      name: opened ? displayName({ item, flavor }) : item.name,
      tone,
      deadline: days === Infinity ? '未填到期日期' : Math.round(days) === 0 ? (opening ? '今天吃完' : '今天到期')
        : `${Utils.formatNumber(days)} ${opening ? '天内吃完' : '天后到期'}`,
      amount: portion.grams > 0 ? { value: (opened && !known ? '≈' : '') + Utils.formatNumber(portion.grams, 0), unit: 'g' }
        : { value: Utils.formatNumber(opened && known ? Math.max(0, quantity - 1) + fraction : quantity, 2), unit: item.unit || '件' },
      leftover: portion.leftover > 0.5 ? grams(portion.leftover) : '',
      blocked
    };
  };

  const urgent: Portion[] = portionsIn(item => getCategoryGroup(item.category) === 'supp').filter(isUrgent);
  const surplus: StockView['feedNext']['surplus'] = [];
  const rest: Portion[] = [];
  for (const category of mainCategories as readonly Food[]) {
    const portions = portionsIn(item => item.category === category && Utils.countsAsMeal(item));
    const rate = forecasts[category].dailyGrams;
    const weighed = portions.filter(portion => portion.grams > 0);
    // 期限太远的不提醒：中间喂食量会变，算出来也不准
    if (rate) leftoversInOrder(weighed, rate).forEach((left, index) => { if (weighed[index]!.days <= horizon) weighed[index]!.leftover = left; });
    const mine = portions.filter(isUrgent);
    urgent.push(...mine);
    const later = weighed.filter(portion => !isUrgent(portion));
    const last = later.map(portion => portion.leftover > 0.5).lastIndexOf(true);
    if (last >= 0) {
      const together = later.slice(0, last + 1);
      const items = together.map(portion => view(portion, 'soon'));
      surplus.push(items.length === 1 ? items[0]! : {
        key: category,
        category,
        label: CATEGORIES[category].label,
        covers: Array.from(new Set(together.map(portion => portion.item))).slice(0, 3).map(item => coverOf(app, item)),
        deadline: `${Utils.formatNumber(together.at(-1)!.days)} 天内`,
        leftover: grams(together.reduce((sum, portion) => sum + portion.leftover, 0)),
        expanded: expanded.has(category),
        items
      });
    } else if (!mine.length) {
      const first = portions.find(portion => !portion.blocked);
      if (first) rest.push(first);
    }
  }
  return { urgent: urgent.sort(byDays).map(portion => view(portion, 'urgent')), surplus, rest: rest.sort(byDays).map(portion => view(portion, 'fresh')) };
}

// ---- 粮仓储备 ----

function mainNote(app: LegacyApp, category: MainNote['category'], { catStats }: Metrics, forecasts: Forecasts, today: string, rate: ReturnType<typeof dailyRate>): MainNote {
  const { state, Domain, Utils, CATEGORIES } = app;
  const stock = catStats[category];
  const data = forecasts[category];
  const items = state.items.filter(item => item.category === category && !Utils.isSnackCan(item));
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const opened = sum(Object.values(Domain.summarizeStockQuantity(items).units).map(row => row.opened));
  const expiring = sum(Object.values(Domain.summarizeStockDetailStatuses(items)).map(row => row.expiring));
  const { tone } = Utils.formatDays(data.days);
  const resultTone = { expired: 'urgent', urgent: 'urgent', warning: 'low', fresh: 'enough', unknown: 'unknown' }[tone];

  const guessed = rate.guessed.includes(category);
  const perDay = (guessed || rate.average ? '约' : '') + Utils.formatQuantity(data.dailyGrams, '克');

  const notices: MainNoteNotice[] = [];
  if (data.days === null) {
    if (!data.dailyGrams) notices.push(rate.planned ? { kind: 'text', text: rate.average ? '最近没有吃这一类' : '餐单里没有这一类' } : { kind: 'set-daily' });
    else if (!data.samples || data.realStock) notices.push({ kind: 'text', text: '暂无可换算库存' });
  }
  if (data.samples) notices.push({ kind: 'text', text: '示例库存未计入预测' });
  if (data.missing.length) {
    const count = Utils.formatQuantity(data.missing.length, '批');
    notices.push(category === 'can'
      ? { kind: 'missing-weight', text: `有 ${count}湿粮未填净含量，未计入预测`, firstId: data.missing[0]! }
      : { kind: 'text', text: `有 ${count}规格无法折算，未计入预测` });
  }
  if (data.estimated) {
    if (category === 'can') {
      const missing = missingWetRemainder(app, today);
      if (missing) notices.push({ kind: 'remainder', itemId: missing.id });
    } else {
      notices.push({ kind: `${category}-estimate`, rate: data.days === null ? '' : perDay });
    }
  }

  return {
    category,
    label: CATEGORIES[category].label,
    iconHtml: Utils.getCategoryIcon(category, 16),
    urgent: resultTone === 'urgent',
    expiring: expiring ? Utils.formatNumber(expiring) : '',
    opened: opened ? Utils.formatNumber(opened) : '',
    days: data.days === null ? null : {
      value: Utils.formatNumber(Math.abs(Math.round(data.days))),
      text: Utils.formatDays(data.days).text,
      tone: resultTone,
      level: data.days >= 7 ? 'ok' : data.days >= 3 ? 'soon' : 'urgent'
    },
    total: data.grams > 0 ? `共 ${Utils.formatQuantity(Math.round(data.grams), '克')}${data.missing.length ? '（已换算）' : ''}`
      : data.samples && !data.realStock ? '示例库存' : data.missing.length ? '待补填' : formatUnits(app, stock.stockByUnit) || '无库存',
    usage: Utils.formatQuantity(stock.skus, '批') + (data.dailyGrams ? ` · ${perDay}/天` : ''),
    average: Object.entries(stock.durationByUnit).map(([unit, { days, quantity }]) =>
      `每${unit}约 ${Utils.formatDays(Math.max(1, Math.round(days / quantity))).text}`).join(' · '),
    notices
  };
}

/** 第一批开封了却没填余量的湿粮。 */
function missingWetRemainder({ state, Domain, Utils, Forecast }: LegacyApp, today: string): LegacyItem | undefined {
  return state.items.find(item => {
    if (item.category !== 'can' || !Utils.countsAsMeal(item) || item.isSample || !(Number(item.quantity) > 0) ||
        !Forecast.unitGrams(item) || isPast(Utils.diffDaysFromToday(item.expDate, today))) return false;
    // 没写开封日期或保鲜天数时算不出来（null），按还没过期处理
    const fresh = (openedDate: string | undefined) => !isPast(Utils.openShelfDaysRemaining(openedDate, item.openDaysLimit, today));
    const shared = Domain.hasSharedSeal(item);
    if (shared && item.isOpened && !fresh(item.openedDate)) return false;
    if (!item.flavors?.length) return Boolean(item.isOpened) && fresh(item.openedDate) && !knownFraction(item.openRemainFraction);
    const opened = item.flavors.filter(flavor => flavor.quantity > 0 && flavor.openedDate);
    if (item.isOpened && !opened.length) return true;
    return opened.some(flavor => (shared || fresh(flavor.openedDate)) && !knownFraction(flavor.openRemainFraction));
  });
}

const isPast = (days: number | null) => days !== null && days < 0;

function miniNotes(app: LegacyApp, { catStats }: Metrics): MiniNote[] {
  const { Utils, CATEGORIES } = app;
  return miniCategories.map(category => {
    const { skus, stockByUnit } = catStats[category];
    const units = Object.entries(stockByUnit);
    if (units.length > 2) units.sort(([, a], [, b]) => b - a);
    return {
      category,
      label: CATEGORIES[category].label,
      detail: category === 'treat' ? treatWeight(app) : category === 'supplies' ? supplyDetail(app, skus) : '',
      quantities: skus ? units.map(([unit, quantity]) => Utils.formatQuantity(quantity, unit)) : []
    };
  });
}

/** 开封的那几部分：有口味的按口味算，没有的整件算一份。 */
const openedParts = (item: LegacyItem) => item.flavors?.length
  ? item.flavors.filter(flavor => flavor.quantity > 0 && flavor.openedDate) : item.isOpened ? [item] : [];

function treatWeight({ state, Utils, Forecast }: LegacyApp): string {
  let grams = 0;
  let known = 0;
  let missing = 0;
  for (const item of state.items) {
    if (item.category !== 'treat' || !(item.quantity > 0)) continue;
    const weight = Forecast.unitGrams(item);
    if (!weight) { missing++; continue; }
    const used = openedParts(item).reduce((sum, part) => sum + (knownFraction(part.openRemainFraction) ? 1 - part.openRemainFraction : 0), 0);
    grams += Math.max(0, item.quantity - used) * weight;
    known++;
  }
  if (!known) return missing ? '未填克重' : '';
  return `共 ${Utils.formatQuantity(Math.round(grams), '克')}${missing ? ' · 部分未填克重' : ''}`;
}

function supplyDetail({ state, Domain, Utils }: LegacyApp, batches: number): string {
  const estimates = Domain.getSupplyUsageEstimates(state.items, state.stockHistory);
  const fastest = estimates.filter(entry => entry.remainingDays !== null && Number(entry.averageCycleDays) > 0)
    .sort((a, b) => a.remainingDays! - b.remainingDays!)[0];
  const parts: string[] = [];
  if (estimates.length) parts.push(Utils.formatQuantity(estimates.length, '种'));
  if (fastest) {
    parts.push(Utils.formatNumber(fastest.remainingDays!) + '天', Utils.formatQuantity(batches, '批'), fastest.item.name + '最先用完' +
      (estimates.some(entry => entry.quantity > 0 && entry.remainingDays === null) ? '（仅限可估算商品）' : ''));
  } else if (estimates.some(entry => entry.openedCount > 1)) parts.push('多批次同时开封，暂不估算');
  if (estimates.some(entry => entry.sampleCount > 0)) parts.push('示例库存未计入预测');
  return parts.join(' · ');
}

// ---- 功效储备 ----

function effects(app: LegacyApp, { selectedEffect, effectListExpanded }: StockToggles): StockView['effects'] {
  const { state, Stats, Utils } = app;
  const reserve = Stats.effectReserve(state.items);
  const rank = (tag: string) => { const index = effectOrder.indexOf(tag); return index < 0 ? effectOrder.length : index; };
  const products = reserve.get(selectedEffect);
  const info = products && Utils.effectInfo(selectedEffect);
  return {
    count: Utils.formatNumber(reserve.size) + ' 种 · 点徽章看商品',
    badges: Array.from(reserve)
      .sort(([a, first], [b, second]) => second.length - first.length || rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
      .map(([tag, rows]) => {
        const selected = tag === selectedEffect;
        return { tag, selected, badgeHtml: Utils.effectBadge(tag, { count: Utils.formatNumber(rows.length), selected }) };
      }),
    selected: products && info ? {
      tag: selectedEffect,
      style: { '--eff-col': info.col, '--eff-bg': info.bg },
      fill: info.fill,
      stroke: info.fill + info.extra,
      total: Utils.formatQuantity(products.length, '款'),
      expandable: products.length > effectListPreview,
      expanded: effectListExpanded,
      products: (effectListExpanded ? products : products.slice(0, effectListPreview)).map(({ item, units, unknown }) =>
        ({ itemId: item.id, brand: item.brand, name: item.name, unknown, quantity: formatUnits(app, units) }))
    } : null
  };
}

// ---- 未来到期 ----

function timeline({ state, Domain, Utils, getCategoryGroup }: LegacyApp, today: string, expanded: boolean): Omit<StockView['timeline'], 'open'> {
  const months = new Map<string, { item: LegacyItem; days: number }[]>();
  for (const item of state.items) {
    const days = Utils.diffDaysFromToday(item.expDate, today);
    if (!(quantityOf(item) > 0) || days === null || !Domain.stockExpiryEntries(item).some(entry => entry.evaluation.status !== 'expired')) continue;
    const month = item.expDate!.slice(0, 7);
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push({ item, days });
  }
  const sorted = Array.from(months).sort(([a], [b]) => a.localeCompare(b));
  const nearest = Array.from(months.values()).flat().filter(({ days }) => days >= 0)
    .reduce<{ item: LegacyItem; days: number } | null>((best, row) => best && best.days <= row.days ? best : row, null)?.item.expDate;
  return {
    nearest: nearest ? `最近 ${nearest.slice(0, 4)}年${Number(nearest.slice(5, 7))}月` : '',
    total: `共 ${Utils.formatNumber(sorted.length)} 个月`,
    expanded,
    totalText: Utils.formatQuantity(sorted.length, '条'),
    months: sorted.map(([month, rows]) => {
      const days = Math.min(...rows.map(row => row.days));
      return {
        key: month,
        title: Utils.formatMonthLabel(month),
        year: month.slice(0, 4),
        month: Utils.formatNumber(Number(month.slice(5, 7))),
        tone: days < 0 ? 'urgent' : days <= 30 ? 'low' : 'enough',
        count: Utils.formatNumber(rows.length),
        days: days < 0 ? Utils.formatExpiryShort(days, false) : Math.round(days) === 0 ? '今天' : Utils.formatNumber(days) + ' 天后',
        products: rows.map(row => row.item).sort((a, b) => a.expDate!.localeCompare(b.expDate!)).map((item): TimelineProduct => ({
          id: item.id, brand: item.brand, name: item.name, isMedicine: getCategoryGroup(item.category) === 'med',
          // 年份在左边的日历上，这里只写月日
          date: `${Number(item.expDate!.slice(5, 7))}月${Number(item.expDate!.slice(8, 10))}日`
        }))
      };
    })
  };
}
