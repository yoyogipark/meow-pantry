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
  /** 核销几件；只有一种选法时不显示。 */
  quantities: { value: string; label: string }[];
  meal: { shown: boolean; label: string; value: string; max: string };
  usageMode: boolean;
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
  list: { kind: 'unreadable' } | { kind: 'empty' } | { kind: 'timeline'; rows: HistoryRow[] } | { kind: 'days'; days: { day: string; label: string; count: number; rows: HistoryRow[] }[] };
  notice: string;
  pager: PagerView;
}

export interface LightboxView { key: number; title: string; photos: Cover[]; name: string; meta: string; index: number }

export interface RestoreProgressView { title: string; step: string; percent: number }
