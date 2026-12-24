// 粮仓库存页要显示的内容。文字都已经格式化好，组件只管排版。

import type { PagerView } from '../components/Pager';
import type { CatMood } from '../components/CatFace';
import type { Cover } from '../components/Photo';

export type StockStatus = 'in_stock' | 'expiring' | 'expired' | 'empty';
/** 到期档位，决定盒子的底色（css 里的 --tier-*）。 */
export type Tier = 'unknown' | 'expired' | 'urgent' | 'week' | 'soon' | 'fresh';

export interface StatusCard { status: StockStatus; count: string; zero: boolean; pieces: string; selected: boolean }
export interface CategoryChip { id: string; label: string; iconHtml: string; count: string; hidden: boolean; active: boolean }

/** 三个小猫头：在库、开封、已用。 */
export interface StockBarView {
  columns: { kind: 'stock' | 'opened' | 'used'; mood: CatMood; label: string; count: string; unit: string; spoken: string; zero: boolean }[];
}

/** ⋮ 菜单。 */
export interface CardMenuView { canOpen: boolean; openIcon: string; openTitle: string; openHint: string; /** left：打开「还剩多少？」；all：整批标记已吃完。 */ finish: 'left' | 'all' | null }

export interface RatingView { label: string; emojis: string[]; more: number; details: string[] }

/** 能点开看剩余百分比的进度条。 */
export interface ProgressView { percent: number; label: string }

export interface DatePanelView {
  tone: string;
  tier: Tier;
  opened: boolean;
  /** 先到期的是主盒，另一个变灰。 */
  primary: boolean;
  production: string;
  shelfLife: string;
  expiry: { date: string; left: string } | null;
  progress: ProgressView | null;
}

export interface OpenProgressView extends ProgressView { tone: string; tier: Tier; /** 「开封保鲜期剩 3 天」 */ text: string; total: string }
export interface OpenStockView {
  tone: string;
  tier: Tier;
  primary: boolean;
  entries: { flavor: string; stock: string; date: string; progress: OpenProgressView | null }[];
}

interface CardBase {
  id: string;
  cover: Cover;
  photoCount: number;
  name: string;
  spec: string;
  brand: string;
  categoryIconHtml: string;
  location: string;
  channel: string;
  dates: DatePanelView | null;
  stock: StockBarView;
  menu: CardMenuView;
}
export interface DetailCardView extends CardBase {
  kind: 'detail';
  category: string;
  price: string;
  lastFed: { tone: 'today' | 'recent' | 'overdue'; label: string } | null;
  ratings: RatingView | null;
  opened: OpenStockView | null;
  /** 旧函数 UI.flavorStockText 生成的 HTML。 */
  flavorStockHtml: string;
  notes: string;
  feedLabel: string;
}
export interface SupplyCardView extends CardBase {
  kind: 'supply';
  spec: string;
  price: string;
  purchased: string;
  freshness: { tone: string; limit: string; left: string } | null;
  /** 没开封时的预测，或「示例库存未计入预测」。 */
  estimate: string;
  cycle: { tone: string; opened: string; used: string; estimate: string; percent: number | null } | null;
}

export interface RedeemedBatch {
  id: string;
  number: number;
  dates: { date: string; label: string }[];
  /** 没有日期可写时的说明，例如「已撤销核销」。 */
  dateNote: string;
  duration: string;
  line: string;
  shelf: string;
  menu: CardMenuView;
}
export interface RedeemedCardView {
  kind: 'redeemed';
  key: string;
  /** 最近一批，照片、流水和复购都用它。 */
  id: string;
  categoryId: string;
  category: string;
  brand: string;
  name: string;
  spec: string;
  cover: Cover | null;
  categoryIconHtml: string;
  photoCount: number;
  ratings: RatingView | null;
  stats: { value: string; unit: string; label: string }[];
  batches: RedeemedBatch[];
  footer: { hasStock: boolean; mood: CatMood; stock: string; opened: string; nextBatchId: string };
  /** 混在在库商品里、同款又没货时照片变淡。 */
  soldOut: boolean;
}

export interface RedeemedRowView {
  key: string;
  brand: string;
  name: string;
  spec: string;
  usage: string;
  date: string;
  stock: string;
  hasStock: boolean;
  mood: CatMood;
  cover: Cover | null;
  categoryIconHtml: string;
}

/** 极简列表的一行，在库和归档共用。 */
export interface CompactRowView {
  /** 在库批次的 id；归档商品是分组的 key。 */
  key: string;
  archived: boolean;
  soldOut: boolean;
  tone: string;
  tier: Tier | null;
  brand: string;
  status: string;
  name: string;
  spec: string;
  stock: string;
  /** 已经过去的百分比；没有进度时为 null。 */
  percent: number | null;
  label: string;
  cover: Cover;
  swipe: { action: CardAction; itemId: string; icon: string; label: string };
}

export type ListCard = DetailCardView | SupplyCardView | RedeemedCardView;
export type PantryList =
  | { kind: 'unreadable' }
  | { kind: 'empty' }
  | { kind: 'cards'; tight: boolean; cards: ListCard[]; months: { label: string; count: number; cards: RedeemedCardView[] }[] }
  | { kind: 'compact'; rows: CompactRowView[] }
  | { kind: 'redeemed-rows'; months: { label: string; count: number; rows: RedeemedRowView[] }[] };

export interface PantryView {
  summary: string;
  expiringTitle: string;
  /** 商品数据读不出来时不显示状态卡。 */
  statusCards: StatusCard[] | null;
  categories: CategoryChip[];
  categoriesCollapsed: boolean;
  snackCans: { shown: boolean; active: boolean };
  search: string;
  brands: string[];
  brand: string;
  sort: string;
  sortOptions: string[];
  display: 'card' | 'compact';
  showStatusHint: boolean;
  /** 有筛选时的结果说明；没有筛选时为空。 */
  result: string;
  list: PantryList;
  pager: PagerView;
  /** 正在显示「出入库流水」的说明气泡。 */
  historyHint: boolean;
}

export const pageSizes = [5, 10, 20, 50];

export type CardAction = 'item-history' | 'archive-history' | 'preview-img' | 'log-feed' | 'restock-new' | 'edit' | 'toggle-open' | 'consume-one' | 'mark-empty' | 'change-left' | 'delete';

/** 同一时间只有一个：打开的菜单、提示和左滑的行。编号由组件自己起，只要不重复。 */
export interface PantryTransient { menu: string; tip: string; openRow: string; swipeHint: boolean }

export interface PantryActions {
  openHistory(): void;
  showHistoryHint(): void;
  turnPage(page: number): void;
  pickPageSize(size: number): void;
  add(): void;
  toggleStatus(status: StockStatus): void;
  clearFilters(): void;
  selectCategory(id: string): void;
  toggleSnackCans(): void;
  search(text: string): void;
  selectBrand(brand: string): void;
  selectSort(sort: string): void;
  selectDisplay(display: 'card' | 'compact'): void;
  /** 卡片、菜单和左滑按钮上的操作。 */
  card(action: CardAction, itemId: string): void;
  openBatch(itemId: string): void;
  openRedeemed(key: string): void;
  toggleMenu(key: string): void;
  /** 过 2 秒自动收起；再点一次也收起。 */
  toggleTip(key: string): void;
  showTip(key: string): void;
  openRow(key: string): void;
  endSwipeHint(): void;
}
