// 按克数预测库存能吃多久。不碰页面和存储，也不自己取今天的日期。

export type FoodCategory = 'dry' | 'freeze' | 'can';

/** 预测用到的商品字段。旧数据里数字可能是字符串，用之前都会转换。 */
export interface ForecastItem {
  id?: string;
  category?: string;
  quantity?: unknown;
  unit_net_weight_g?: unknown;
  isSample?: boolean;
  expDate?: string;
  isOpened?: boolean;
  openedDate?: string;
  openDaysLimit?: number;
  openRemainFraction?: number;
  purchasePackaging?: { seal?: string } | null;
  flavors?: ForecastFlavor[] | null;
}

export interface ForecastFlavor {
  quantity: number;
  openedDate?: string;
  openRemainFraction?: number;
}

export interface BatchStock {
  /** 还能吃的克数；没填净含量时是 null。 */
  grams: number | null;
  estimated: boolean;
  openedPackages: { grams: number; days: number }[];
}

export interface ExpiryRisk {
  daysRemaining: number;
  deadline: 'expiry' | 'opened';
  dailyGrams: number;
  remainingGrams: number;
  neededDays: number;
  leftoverGrams: number;
  atRisk: boolean;
  estimated: boolean;
}

export interface CategoryForecast {
  grams: number;
  missing: (string | undefined)[];
  estimated: boolean;
  dailyGrams: number;
  days: number | null;
  source: '' | 'settings';
  low: boolean;
  samples: number;
  realStock: number;
}

/** 日期和分类规则还在旧代码 utils.js 里，由调用方传进来。 */
export interface ForecastRules {
  /** 从 today 到 date 的天数；日期无效时是 null。 */
  daysUntil(date: string | undefined, today: string): number | null;
  openShelfDaysRemaining(openedDate: string | undefined, limit: number | undefined, today: string): number | null;
  /** 湿粮零食罐不算正餐。 */
  countsAsMeal(item: ForecastItem): boolean;
}

export const RESTOCK_DAYS = 7;
const categories: readonly FoodCategory[] = ['dry', 'freeze', 'can'];

function positive(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function isFood(category: string | undefined): category is FoodCategory {
  return (categories as readonly (string | undefined)[]).includes(category);
}

function isPast(days: number | null): boolean {
  return days !== null && days < 0;
}

export function unitGrams(item: ForecastItem): number {
  return positive(item.unit_net_weight_g);
}

export function createForecast(rules: ForecastRules) {
  function batchStock(item: ForecastItem | null | undefined, today: string): BatchStock | null {
    if (!item || item.isSample || !isFood(item.category) || !positive(item.quantity) ||
        isPast(rules.daysUntil(item.expDate, today))) return null;
    const openDays = (openedDate: string | undefined) => rules.openShelfDaysRemaining(openedDate, item.openDaysLimit, today);
    const shared = item.purchasePackaging?.seal === 'shared';
    const openingExpired = Boolean(item.isOpened) && isPast(openDays(item.openedDate));
    if (shared && openingExpired) return null;

    let alreadyUsed = 0;
    let estimated = false;
    let openedPackages: { units: number; days: number | null }[] = [];
    const accountForOpenPackage = (fraction: number | undefined, openedDate: string | undefined) => {
      const known = fraction !== undefined && fraction > 0 && fraction < 1;
      if (known) alreadyUsed += 1 - fraction;
      else estimated = true;
      openedPackages.push({ units: known ? fraction : 1, days: openDays(openedDate) });
    };
    if (item.flavors?.length) {
      for (const flavor of item.flavors) {
        if (flavor.quantity <= 0 || !flavor.openedDate) continue;
        if (!shared && isPast(openDays(flavor.openedDate))) alreadyUsed += 1;
        else accountForOpenPackage(flavor.openRemainFraction, flavor.openedDate);
      }
      if (item.isOpened && !item.flavors.some(flavor => flavor.quantity > 0 && flavor.openedDate)) estimated = true;
    } else if (openingExpired) {
      alreadyUsed += 1;
    } else if (item.isOpened) {
      accountForOpenPackage(item.openRemainFraction, item.openedDate);
    }

    const edible = positive(item.quantity) - alreadyUsed;
    if (edible <= 0) return null;
    const weight = unitGrams(item);
    if (shared && item.isOpened) {
      // 整盒共用一个封口：拆开后，剩下的每一件都从同一天开始算保鲜期。
      const days = openDays(item.openedDate);
      openedPackages = days === null ? [] : [{ units: edible, days }];
    }
    let remainingUnits = edible;
    const opened: BatchStock['openedPackages'] = [];
    for (const entry of weight ? openedPackages : []) {
      if (entry.days === null) continue;
      const units = Math.min(entry.units, remainingUnits);
      remainingUnits -= units;
      if (units * weight > 0) opened.push({ grams: units * weight, days: entry.days });
    }
    return { grams: weight ? edible * weight : null, estimated, openedPackages: opened };
  }

  function expiryRisk(item: ForecastItem | null | undefined, dailyGrams: unknown, today: string): ExpiryRisk | null {
    const stock = batchStock(item, today);
    const days = item ? rules.daysUntil(item.expDate, today) : null;
    const rate = positive(dailyGrams);
    if (!stock || !stock.grams || !rate || days === null || days < 0) return null;
    // 先吃已开封的，保鲜期早到的在前，每件都要在自己的期限内吃完；没开封的可以吃到包装上的到期日。
    let elapsed = 0;
    let leftoverGrams = 0;
    let openedGrams = 0;
    let bindingDays: number | null = null;
    for (const entry of [...stock.openedPackages].sort((a, b) => a.days - b.days)) {
      const deadline = Math.min(days, Math.max(0, entry.days));
      const waste = Math.max(0, entry.grams - rate * Math.max(0, deadline - elapsed));
      openedGrams += entry.grams;
      if (waste > 0) {
        leftoverGrams += waste;
        if (bindingDays === null && deadline < days) bindingDays = deadline;
        elapsed = Math.max(elapsed, deadline);
      } else {
        elapsed += entry.grams / rate;
      }
    }
    leftoverGrams += Math.max(0, stock.grams - openedGrams - rate * Math.max(0, days - elapsed));
    return {
      daysRemaining: bindingDays === null ? days : bindingDays,
      deadline: bindingDays === null ? 'expiry' : 'opened',
      dailyGrams: rate,
      remainingGrams: stock.grams,
      neededDays: stock.grams / rate,
      leftoverGrams,
      atRisk: leftoverGrams > 0,
      estimated: stock.estimated
    };
  }

  function compute(items: ForecastItem[], dailyFeedGrams: Partial<Record<FoodCategory, unknown>> | null | undefined,
    today: string): Record<FoodCategory, CategoryForecast> {
    const empty = (): CategoryForecast =>
      ({ grams: 0, missing: [], estimated: false, dailyGrams: 0, days: null, source: '', low: false, samples: 0, realStock: 0 });
    const result = { dry: empty(), freeze: empty(), can: empty() };
    for (const item of items) {
      if (!isFood(item.category) || !positive(item.quantity)) continue;
      if (!rules.countsAsMeal(item)) continue; // 零食罐只计入库存，不计入口粮预测
      const category = result[item.category];
      if (item.isSample) { category.samples++; continue; }
      category.realStock++;
      const stock = batchStock(item, today);
      if (!stock) continue;
      if (stock.grams === null) { category.missing.push(item.id); continue; }
      category.estimated = category.estimated || stock.estimated;
      category.grams += stock.grams;
    }
    for (const key of categories) {
      const data = result[key];
      data.dailyGrams = positive(dailyFeedGrams?.[key]);
      data.source = data.dailyGrams > 0 ? 'settings' : '';
      if (data.dailyGrams > 0 && (!data.samples || data.realStock) && (data.grams > 0 || !data.missing.length)) {
        data.days = data.grams / data.dailyGrams;
        data.low = data.days < RESTOCK_DAYS;
      }
    }
    return result;
  }

  return { batchStock, expiryRisk, compute };
}
