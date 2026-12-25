// 整理「品牌与偏好」要显示的内容。

import type { BrandEntry, BrandScope, BrandView, CareSummary, FoodKey, FoodPreference } from '../ui/stats/types';
import type { Currency, LegacyApp, LegacyLog, UniqueProduct } from './globals';

type Recent = ReturnType<LegacyApp['Stats']['computeOverviewMetrics']>['recent30'];

const foodLabels: Record<FoodKey, string> = { dry: '猫粮', can: '湿粮', freeze: '冻干', treat: '零食', other: '其他' };
const foodKeys = Object.keys(foodLabels) as FoodKey[];
const scopes: { key: BrandScope; label: string }[] = [
  { key: 'all', label: '全部' }, { key: 'food', label: '食品' }, { key: 'supp', label: '营养品' }, { key: 'med', label: '药品' }, { key: 'supplies', label: '日用品' }
];
const brandPreview = 6;
const medals = ['gold', 'silver', 'bronze'] as const;

const realBrand = (brand: string | undefined) => brand && brand !== '未命名' && brand !== '未命名品牌' ? brand : '';
const sum = (values: Iterable<number>) => Array.from(values).reduce((total, value) => total + value, 0);

export function buildBrandView(app: LegacyApp, recent: Recent, today: string): BrandView {
  const { Utils } = app;
  return {
    feedCount: Utils.formatQuantity(recent.food.length, '次'),
    feedEmpty: !recent.all.length ? { message: '暂无喂食记录，去「每日记录」添加。', small: false }
      : !recent.food.length ? { message: '近 30 天暂无普通食品记录', small: true } : null,
    foods: foodPreferences(app, recent.food, today),
    care: [
      careSummary(app, recent.med, 'med', '用药', 'pill'),
      careSummary(app, recent.nursing, 'nursing', '护理', 'sparkles'),
      careSummary(app, recent.supp, 'supp', '营养品', 'bottle')
    ],
    ...brandArchive(app)
  };
}

// ---- 近 30 天喂食 ----

function foodPreferences(app: LegacyApp, logs: LegacyLog[], today: string): FoodPreference[] {
  const { Utils, Domain, UI } = app;
  const byCategory = new Map<FoodKey, { logs: LegacyLog[]; products: Map<string, { brand: string; name: string; spec: string; count: number }> }>();
  for (const log of logs) {
    const key = foodKeys.includes(log.category as FoodKey) ? log.category as FoodKey : 'other';
    if (!byCategory.has(key)) byCategory.set(key, { logs: [], products: new Map() });
    const group = byCategory.get(key)!;
    group.logs.push(log);
    const product = Domain.resolveLogProduct(log, true);
    let id = Domain.getProductGroupKey(product);
    if (product === log && log.itemId) id = JSON.stringify([id, log.itemId]); // 商品已删除：按原批次分开算
    const row = group.products.get(id);
    if (row) row.count++;
    else group.products.set(id, { brand: product.brand ?? '', name: product.name, spec: Utils.formatItemSpec(product), count: 1 });
  }
  // 零食和其他按「今天以前有喂食记录的天数」算日均
  const pastDates = new Set(logs.map(log => log.date).filter(date => date && date < today));

  return foodKeys.filter(key => byCategory.has(key)).map(key => {
    const group = byCategory.get(key)!;
    const count = group.logs.length;
    let grams = 0;
    let missing = 0;
    const dates = new Set<string>();
    const incompleteDates = new Set<string>();
    const gramsByDate = new Map<string, number>();
    for (const log of group.logs) {
      const amount = UI.getFeedingAmount(log).grams;
      if (amount === null) missing++;
      else grams += amount;
      if (!log.date) continue;
      dates.add(log.date);
      if (amount === null) incompleteDates.add(log.date);
      else gramsByDate.set(log.date, (gramsByDate.get(log.date) || 0) + amount);
    }
    const isStaple = key === 'dry' || key === 'can' || key === 'freeze';
    const days = Array.from(isStaple ? dates : pastDates).filter(date => !incompleteDates.has(date));
    const average = days.length ? Utils.formatNumber(sum(days.map(date => gramsByDate.get(date) || 0)) / days.length, 1) + 'g' : '';
    const total = Utils.formatNumber(grams, 1) + 'g';
    const percent = (count / logs.length * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
    return {
      key,
      label: foodLabels[key],
      iconHtml: Utils.getCategoryIcon(key, 20),
      count,
      share: `${Utils.formatQuantity(count, '次')}·${percent}%`,
      summary: isStaple ? `${total}·吃${Utils.formatNumber(dates.size)}天${average && '·日均' + average}`
        : `${missing === count ? '投喂量不完整' : total}·日均${average || '—'}·按${Utils.formatNumber(days.length)}天计`,
      summaryTitle: missing ? '有记录无法准确换算克数，未计入' : '近30天累计投喂量',
      products: Array.from(group.products).sort(([, a], [, b]) => b.count - a.count).map(([id, row]) =>
        ({ key: id, brand: realBrand(row.brand), name: row.name, spec: row.spec, count: Utils.formatNumber(row.count) }))
    };
  });
}

// ---- 近 30 天健康与护理 ----

function careSummary({ Domain, Utils }: LegacyApp, logs: LegacyLog[], kind: CareSummary['kind'], label: string, icon: string): CareSummary {
  // 同名的放一起；药品再按品牌分开计数。
  const byName = new Map<string, Map<string, number>>();
  for (const log of logs) {
    const product = kind === 'nursing' ? null : Domain.resolveLogProduct(log);
    const names = product ? [product.name] : log.careProjects?.length ? log.careProjects : [log.careOther || '护理'];
    const brand = kind === 'med' ? realBrand(product?.brand) || realBrand(log.brand) : '';
    for (const name of names) {
      const fullName = brand ? brand + ' ' + name : name;
      if (!byName.has(name)) byName.set(name, new Map());
      const counts = byName.get(name)!;
      counts.set(fullName, (counts.get(fullName) || 0) + 1);
    }
  }
  const details = Array.from(byName.values()).sort((a, b) => sum(b.values()) - sum(a.values())).flatMap(counts => Array.from(counts));
  const view = ([name, count]: [string, number]) => ({ name, count: Utils.formatNumber(count) });
  return {
    kind, label, icon,
    count: Utils.formatNumber(sum(details.map(([, count]) => count))),
    ranked: details.slice().sort(([, a], [, b]) => b - a).map(view),
    items: details.map(detail => ({ ...view(detail), iconHtml: kind === 'nursing' ? Utils.nursingProjectIcon(detail[0]) : '' }))
  };
}

// ---- 品牌囤货档案 ----

function brandArchive(app: LegacyApp) {
  const { state, Domain, Stats, Utils, getCategoryGroup } = app;
  const scope = state.brandScopeFilter || 'all';
  const currency: Currency = state.brandCurrency || (state.settings.defaultCurrency === 'JPY' ? 'JPY' : 'CNY');
  const currencyName = currency === 'JPY' ? '日元' : '人民币';
  const items = Domain.archiveViewItems(state.items).filter(item =>
    item.manualFeedArchive !== true && (item.currency === 'JPY' ? 'JPY' : 'CNY') === currency);
  const products = Stats.aggregateUniqueProducts(items);
  const brandCount = (key: BrandScope) => new Set(products.filter(product => key === 'all' || product.group === key).map(product => product.brand)).size;

  const brands = new Map<string, { products: UniqueProduct[]; spend: number }>();
  for (const product of products) {
    if (scope !== 'all' && product.group !== scope) continue;
    if (!brands.has(product.brand)) brands.set(product.brand, { products: [], spend: 0 });
    brands.get(product.brand)!.products.push(product);
  }
  let totalSpend = 0;
  for (const item of items) {
    const price = Number(item.price) || 0;
    if (!Domain.representsStockBatch(item) || price <= 0) continue;
    const quantity = Number(item.quantity) || 0;
    const used = Number(item.eatenCount) || (quantity <= 0 ? Number(item.consumedCount) || Number(item.lastQuantity) || 1 : 0);
    const amount = price * (quantity + used);
    totalSpend += amount;
    const brand = brands.get((item.brand || '未命名品牌').trim());
    if (brand && (scope === 'all' || getCategoryGroup(item.category) === scope)) brand.spend += amount;
  }

  const byStock = state.brandSort === 'stock';
  const sorted = Array.from(brands, ([name, brand]) => ({ name, ...brand, inStock: brand.products.filter(product => product.inStockQty > 0).length }))
    .sort((a, b) => (byStock ? b.inStock - a.inStock || b.spend - a.spend : b.spend - a.spend || b.inStock - a.inStock) ||
      a.name.localeCompare(b.name, 'zh-CN'));
  const digits = currency === 'JPY' ? 0 : 2;

  return {
    scopes: scopes.map(entry => {
      const count = brandCount(entry.key);
      return { ...entry, count: Utils.formatNumber(count), active: entry.key === scope, empty: !count };
    }),
    sortingByStock: byStock,
    currency,
    note: `${scope === 'all' ? '各品牌购入额占比' : '各品牌本分类购入额占全部购入额的比例'}（${currencyName}）`,
    total: '共 ' + Utils.formatQuantity(sorted.length, '个品牌'),
    brandsEmpty: sorted.length ? '' : products.length ? '这个分类还没有品牌' : '这个币种还没有品牌',
    showAll: sorted.length > brandPreview
      ? { expanded: Boolean(state.brandShowAll), label: state.brandShowAll ? '收起' : '显示全部 ' + Utils.formatQuantity(sorted.length, '个品牌') } : null,
    brands: (state.brandShowAll ? sorted : sorted.slice(0, brandPreview)).map((brand, index): BrandEntry => {
      const percent = totalSpend > 0 ? brand.spend / totalSpend * 100 : 0;
      return {
        name: brand.name,
        initial: Array.from(brand.name)[0]!.toUpperCase(),
        tone: brandTone(brand.name),
        medal: brand.spend > 0 ? medals[index] ?? '' : '',
        stock: `在库 ${Utils.formatQuantity(brand.inStock, '款')}`,
        spend: brand.spend > 0 ? Utils.formatDecimal(brand.spend, digits, digits) + (currency === 'JPY' ? '円' : '元') : '暂无金额',
        percent: brand.spend > 0 ? percent : null,
        percentLabel: percent > 0 && percent < 0.01 ? '小于 0.01' : Utils.formatNumber(percent, 2),
        open: state.brandOpen === brand.name,
        products: brand.products.map(product => ({
          key: product.key,
          iconHtml: Utils.getCategoryIcon(product.category, 20),
          name: product.name,
          stock: product.inStockQty > 0 ? '余 ' + Utils.formatQuantity(product.inStockQty, product.unit) : product.discardedCount ? '已核销' : '暂无库存',
          tone: product.inStockQty <= 0 ? '' : product.inStockQty <= 1 ? 'is-low' : 'has-stock'
        }))
      };
    })
  };
}

/** 品牌头像的颜色：同一个名字总是同一种。 */
function brandTone(brand: string): number {
  let hash = 0;
  for (const char of brand) hash = (Math.imul(hash, 31) + char.codePointAt(0)!) >>> 0;
  return hash % 6;
}
