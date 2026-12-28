// 喂养分析页要显示的内容。文字都已经格式化好，组件只管排版。

import type { PagerView } from '../components/Pager';
import type { CatMood } from '../components/CatFace';
import type { Cover } from '../components/Photo';

export type StatsTab = 'stock' | 'pal' | 'brand';
export type Currency = 'CNY' | 'JPY';

export interface StatsView {
  /** 数据来源对不上：三个子页都不显示。 */
  blocked: boolean;
  tab: StatsTab;
  stock: StockView;
  pal: PalView;
  brand: BrandView;
}

// ---- 消耗与到期 ----

export interface StockView {
  /** 要处理的有几项；没有时是空字符串，标题改成「接下来先喂」。 */
  attentionCount: string;
  expired: ExpiredTask[];
  feedNext: { urgent: FeedItem[]; surplus: (FeedItem | FeedGroup)[]; rest: FeedItem[] };
  /** 在库价值，每个币种一个。 */
  values: { currency: Currency; amount: string; unit: string }[];
  mainNotes: MainNote[];
  miniNotes: MiniNote[];
  /** 没设每日量、按最近吃的估算时写一行；category 是点「去设置」停在哪一类。 */
  guessed: { category: string; text: string } | null;
  effects: EffectReserve;
  timeline: Timeline;
}

/** 该先喂的一份：同一批里开封的和没开封的期限不同，分开算。 */
export interface FeedItem {
  key: string;
  itemId: string;
  flavorId?: string;
  cover: Cover;
  brand: string;
  name: string;
  /** urgent：7 天内；soon：这类粮预计吃不完；fresh：不急。 */
  tone: 'urgent' | 'soon' | 'fresh';
  deadline: string;
  amount: { value: string; unit: string };
  /** 到期限时还会剩多少，如「≈343 克」；吃得完是空字符串。 */
  leftover: string;
  /** 同口味有过期的开封件，要先处理它，不能记喂食。 */
  blocked: boolean;
}

/** 几批同类的粮加起来吃不完，收成一行，点开看每一批。 */
export interface FeedGroup {
  key: string;
  category: string;
  label: string;
  covers: Cover[];
  deadline: string;
  leftover: string;
  expanded: boolean;
  items: FeedItem[];
}

export interface ExpiredTask {
  key: string;
  itemId: string;
  flavorId?: string;
  opened: boolean;
  cover: Cover;
  brand: string;
  name: string;
  days: string;
  detail: string;
}

export type MainNoteNotice =
  | { kind: 'set-daily' }
  | { kind: 'text'; text: string }
  | { kind: 'missing-weight'; text: string; firstId: string }
  /** rate 是「按每天 N 克」的量；算不出天数时是空字符串。 */
  | { kind: 'freeze-estimate' | 'dry-estimate'; rate: string }
  | { kind: 'remainder'; itemId: string };

export interface MainNote {
  category: 'dry' | 'can' | 'freeze';
  label: string;
  iconHtml: string;
  urgent: boolean;
  expiring: string;
  opened: string;
  days: { value: string; text: string; tone: string; level: 'ok' | 'soon' | 'urgent' } | null;
  total: string;
  usage: string;
  average: string;
  notices: MainNoteNotice[];
}

export interface MiniNote {
  category: 'treat' | 'supp' | 'med' | 'supplies';
  label: string;
  detail: string;
  /** 各单位的数量，多于两种时从多到少；没有库存时是空数组。 */
  quantities: string[];
}

export interface EffectReserve {
  count: string;
  badges: { tag: string; badgeHtml: string; selected: boolean }[];
  selected: {
    tag: string;
    style: Record<string, string>;
    fill: string;
    stroke: string;
    total: string;
    expandable: boolean;
    expanded: boolean;
    products: { itemId: string; brand: string; name: string; unknown: boolean; quantity: string }[];
  } | null;
}

export interface TimelineProduct { id: string; brand: string; name: string; isMedicine: boolean; date: string }

export interface Timeline {
  open: boolean;
  /** 最近一个到期的月份；没有就是空字符串。 */
  nearest: string;
  total: string;
  months: { key: string; title: string; year: string; month: string; tone: string; count: string; days: string; products: TimelineProduct[] }[];
  expanded: boolean;
  totalText: string;
}

// ---- 适口性档案 ----

export type PalGroup = 'food' | 'supp' | 'med';
export type Tier = 'love' | 'ok' | 'coax' | 'meh';

export interface PalView {
  total: string;
  groups: { key: PalGroup; label: string; count: string; active: boolean; empty: boolean }[];
  tiers: { key: Tier; label: string; emoji: string; count: number; active: boolean }[];
  distributionLabel: string;
  filter: { tier: Tier; label: string; summary: string } | null;
  reviewCount: string;
  records: RatingGroup[];
  pager: PagerView;
  empty: { message: string; emoji: string; iconHtml: string } | null;
}

export interface RatingGroup {
  key: string;
  restockId: string;
  title: string;
  fullTitle: string;
  brand: string;
  cover: { src: string; photoId?: string; category?: string };
  emoji: string;
  emojiLabel: string;
  previousEmoji: string;
  stock: StockLabel;
  inStock: boolean;
  /** 只有一批时可能有的「批次 N」。 */
  batchLabel: string;
  changed: boolean;
  expanded: boolean;
  /** 多于一批时才有。 */
  batches: RatingBatch[];
}

export interface StockLabel { mood: CatMood; text: string; empty: boolean }

export interface RatingBatch {
  number: number;
  emoji: string;
  emojiLabel: string;
  trend: '' | 'up' | 'down';
  inStock: boolean;
  stock: StockLabel;
  produced: string;
  expires: string;
  expiryTone: '' | 'is-soon' | 'is-expired';
}

// ---- 品牌与偏好 ----

export type BrandScope = 'all' | 'food' | 'supp' | 'med' | 'supplies';
export type FoodKey = 'dry' | 'can' | 'freeze' | 'treat' | 'other';

export interface BrandView {
  feedCount: string;
  /** 没有喂食记录时的提示。 */
  feedEmpty: { message: string; small: boolean } | null;
  foods: FoodPreference[];
  care: CareView;
  /** 照顾小结正在看哪边。 */
  shown: 'food' | 'care';
  scopes: { key: BrandScope; label: string; count: string; active: boolean; empty: boolean }[];
  sortingByStock: boolean;
  currency: Currency;
  note: string;
  total: string;
  brands: BrandEntry[];
  brandsEmpty: string;
  /** 多于 6 个品牌时的「显示全部」按钮。 */
  showAll: { expanded: boolean; label: string } | null;
}

export interface FoodPreference {
  key: FoodKey;
  label: string;
  iconHtml: string;
  count: number;
  share: string;
  summary: string;
  summaryTitle: string;
  products: PreferenceProduct[];
}
export interface PreferenceProduct { key: string; brand: string; name: string; spec: string; count: string }

/** 近 30 天健康与护理；没有记录的是 null，名称写在 none 里。 */
export interface CareView { med: CareProducts | null; nursing: CareProjects | null; supp: CareProducts | null; none: string; /** 三样一共几次。 */ count: string }
export interface CareProducts { kind: 'med' | 'supp'; label: string; icon: string; count: string; /** 「上次 12 天前」 */ last: string; products: PreferenceProduct[] }
export interface CareProjects { count: string; projects: { name: string; iconHtml: string; count: string; last: string }[] }

export interface BrandEntry {
  name: string;
  initial: string;
  tone: number;
  medal: '' | 'gold' | 'silver' | 'bronze';
  stock: string;
  spend: string;
  /** 0–100；没有金额时是 null。 */
  percent: number | null;
  percentLabel: string;
  open: boolean;
  products: { key: string; iconHtml: string; name: string; stock: string; tone: '' | 'is-low' | 'has-stock' }[];
}

export interface StatsActions {
  turnRatingPage(page: number): void;
  selectTab(tab: StatsTab): void;
  feed(itemId: string, flavorId?: string): void;
  discardExpired(itemId: string, flavorId: string, opened: boolean): void;
  showCategory(category: string, status?: 'expiring' | 'opened'): void;
  toggleEffect(tag: string): void;
  toggleEffectList(): void;
  openProduct(itemId: string): void;
  openTimeline(open: boolean): void;
  toggleTimeline(): void;
  toggleSurplus(category: string): void;
  selectPalGroup(group: PalGroup): void;
  toggleTier(tier: Tier): void;
  clearTier(): void;
  toggleBatches(key: string): void;
  restock(itemId: string, multipleBatches: boolean): void;
  showRecent(shown: 'food' | 'care'): void;
  selectScope(scope: BrandScope): void;
  toggleSort(): void;
  selectCurrency(currency: Currency): void;
  toggleShowAll(): void;
  toggleBrand(brand: string): void;
}
