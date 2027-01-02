// 确认、开封、库存流水、看照片四个弹窗要显示的内容。

import type { PagerView } from '../components/Pager';
import type { Cover } from '../components/Photo';

/** 选开封日期：日期框、快捷按钮和提示。 */
export interface OpenDateView {
  date: string;
  max: string;
  error: string;
  warning: string;
  presets: { days: number; label: string; date: string; active: boolean }[];
  /** 「将记为 **今天（…）** 开封，并按这个日期计算保鲜倒计时。」 */
  message: { day: string; rest: string } | null;
}

export interface ConfirmFact { label: string; value: string; note?: string; accent?: boolean; long?: boolean }
export interface CompareSide { value: 'local' | 'incoming'; title: string; content: string; attachments: string }

export interface ConfirmView {
  key: number;
  title: string;
  subtitle: string;
  message: string;
  facts: ConfirmFact[];
  ok: { label: string; accent: boolean; disabled: boolean };
  cancel: string;
  openDate: OpenDateView | null;
  /** 恢复备份：合并还是覆盖。 */
  restoreMode: boolean;
  /** 同一条就医记录的两个版本，二选一。 */
  compare: { ready: boolean; sides: CompareSide[] } | null;
  /** 要删除的记录、要丢弃的商品。 */
  record: { cover: Cover | null; iconHtml: string; name: string; meta: string; amount: string | null } | null;
  extra: { label: string; checked: boolean; restore: string } | null;
  toggle: { label: string; note: string } | null;
  /** 核销几件；只有一种选法时不显示。 */
  quantities: { value: string; label: string }[];
  meal: { shown: boolean; label: string; value: string; max: string };
  /** 用药方式先选哪一种；不用选时为空。 */
  usageMode: string;
  discard: { value: string; min: string; max: string; step: string; fixed: boolean; most: string; unit: string; canLess: boolean; canMore: boolean } | null;
}

export interface FlavorOpenView { key: number; options: { id: string; name: string; left: string }[]; date: OpenDateView; ready: boolean }

export interface HistoryRow {
  id: string;
  action: string;
  icon: string;
  /** 单品流水写操作名，总流水写商品名。 */
  title: string;
  brand: string;
  note: string;
  delta: string;
  deltaIsText: boolean;
  quantity: string;
}
export interface HistoryView {
  title: string;
  count: string;
  single: boolean;
  product: { cover: Cover | null; iconHtml: string; meta: string; name: string; stock: { quantity: string; label: string } | null } | null;
  search: string;
  type: string;
  list: { kind: 'unreadable' } | { kind: 'empty'; filtered: boolean } | { kind: 'timeline'; rows: HistoryRow[] } | { kind: 'days'; days: { day: string; label: string; count: number; rows: HistoryRow[] }[] };
  notice: string;
  pager: PagerView;
}

export interface LightboxView { key: number; brand: string; name: string; photos: Cover[]; dates: string[]; channel: string; index: number }

export interface RestoreProgressView { title: string; step: string; percent: number }

/** 「第一件录好了」弹窗。 */
export interface FirstItemView {
  message: string;
  expiry: { date: string; note: string } | null;
  /** 已经设过、或不算口粮时不问。 */
  daily: { value: string; choices: number[]; hint: string; error: string } | null;
  /** 「36 天」；还没填是空字符串，不适用是 null。 */
  lasts: string | null;
  ready: boolean;
}

/** 「还剩多少？」弹窗。 */
export interface LeftView {
  cover: Cover;
  name: string;
  /** 「1.5kg/袋 · 11月12日开封 · 在库 2袋」 */
  meta: string;
  unit: string;
  shape: 'bag' | 'can';
  choices: { percent: number; label: string; selected: boolean }[];
  /** units：填了净含量，才能在克和百分比之间切换。 */
  amount: { value: string; unit: 'g' | '%'; units: boolean; hint: string; error: string };
  /** 选了「吃完了」。choice：在库不止一件时，问核销几件。 */
  finish: {
    choice: { all: boolean; one: string; every: string; hint: string } | null;
    meal: { checked: boolean; note: string; pieces: string; max: number } | null;
    /** 按勺喂的：倒推出来的一勺多重，要不要改餐单。 */
    scoop: { checked: boolean; label: string; note: string } | null;
  } | null;
  before: string;
  after: string;
  ready: boolean;
}
