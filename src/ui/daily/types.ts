// 每日记录页要显示的内容。文字都已经格式化好，组件只管排版。

import type { PlanSlot } from '../../core/meal-plan';
import type { Cover } from '../components/Photo';
import type { PlanCardActions, PlanCardView } from '../meal/types';

export type RecordType = 'food' | 'medication' | 'nursing';
export type HistoryFilter = 'all' | RecordType;
export type ReminderTone = '' | 'warning' | 'danger';

export interface DailyHomeView {
  dateLabel: string;
  week: WeekView;
  quickFeed: { itemId: string; label: string }[];
  /** 有今日餐单时是「临时加喂」，只列餐单以外的；以前的日子是「补记」。 */
  quickFeedTitle: string;
  /** 今日餐单；看以前的日子时是 null。 */
  mealPlan: PlanCardView;
  /** 粮快吃完了；够吃，或者看以前的日子时是 null。 */
  restock: RestockView | null;
  /** 字符串表示不能统计的原因。 */
  totals: DayTotals | string;
  counts: string;
  /** 字符串表示记录读不出来。 */
  records: (DailyRecord | DailyAsk)[] | string;
  isToday: boolean;
  /** 凌晨 2 点前看日历上的今天：喂食还算前一天。 */
  beforeDawn: { date: string; title: string; text: string; /** 餐单开着：画成还没开门的小食堂；没设餐单或出门中只是一张白卡。 */ shop: boolean } | null;
}

export interface RestockView {
  title: string;
  iconHtml: string;
  /** 已经没有能吃的，例如「冻干吃完了」。 */
  gone: string[];
  low: { label: string; days: string }[];
}

export interface WeekView {
  title: string;
  isLatest: boolean;
  includesToday: boolean;
  /** 每日记录读不出来时不显示日期。 */
  hidden: boolean;
  days: { date: string; weekday: string; day: number; label: string; hasRecord: boolean; selected: boolean }[];
}

export interface DayTotals {
  title: string;
  isToday: boolean;
  /** 过去的日期显示「12月1日 · 已结束」。 */
  dateTag: string;
  cells: TotalCell[];
  /** 零食：能换算的合成克，换不了的按粒、根、块写。 */
  treats: { number: string; unit: string }[];
  unknown: string;
  /** 右上角说明和什么比。 */
  compared: string;
  /** 按餐单比较：没有目标的类别不用去设置。 */
  planned: boolean;
  /** 一个目标都没设。 */
  noTargets: boolean;
}

export interface TotalCell {
  category: 'dry' | 'can' | 'freeze';
  label: string;
  iconHtml: string;
  grams: string;
  isZero: boolean;
  /** 例如「/50克」；没设目标时是空字符串。 */
  target: string;
  over: string;
  percent: number;
  /** 过去的日期才有。 */
  status: { key: 'ok' | 'low' | 'over' | 'none'; label: string; note: string } | null;
}

/** 按餐单该喂罐头、却没记：等用户选是哪一罐。 */
export interface DailyAsk { key: string; ask: PlanSlot; name: string; cover: Cover }
export interface DailyRecord {
  key: string;
  logId: string;
  type: RecordType;
  name: string;
  tooltip: string;
  cover: { src: string; photoId?: string; category?: string } | null;
  nursingIconHtml: string;
  outcome: Outcome | null;
  /** 猫爪的颜色：哪一顿，或者 medication、nursing。 */
  slot: string;
  slotLabel: string;
  brand: string;
  reminder: RecordReminder | null;
  note: string;
  amount: { number: string; unit: string; converted: string };
  time: { label: string; title: string; nextDay: boolean } | null;
}

export interface Outcome { label: string; emoji: string }
export interface RecordReminder { tone: ReminderTone; date: string; suffix: string }

export interface RemindersView {
  title: string;
  overdue: string;
  summary: string;
  tone: ReminderTone;
  entries: Reminder[];
}

export interface Reminder {
  logId: string;
  tone: ReminderTone;
  state: 'overdue' | 'today' | 'future';
  /** 药品和营养品是 null，用听诊器图标。 */
  nursingIconHtml: string | null;
  brand: string;
  name: string;
  /** 一次做几项护理时，每项带自己的图标。 */
  projects: { name: string; iconHtml: string }[];
  status: string;
  dates: string;
}

export interface HistoryView {
  count: string;
  filter: HistoryFilter;
  emptyTypes: RecordType[];
  /** 字符串表示记录读不出来。 */
  months: HistoryMonth[] | string;
  emptyText: string;
  hasMore: boolean;
}

export interface HistoryMonth {
  key: string;
  title: string;
  count: string;
  days: HistoryDay[];
  /** 只看护理时排成月历，其他是 null。 */
  care: CareMonth | null;
}

export interface HistoryDay {
  date: string;
  day: number;
  weekday: string;
  isToday: boolean;
  foods: { totals: string; status: { key: 'ok' | 'low' | 'over' | 'away'; label: string } | null; times: string; /** 正餐在前，喂得多的在前。 */ names: string[]; /** 一共几种；不同品牌的同名商品算两种，名字只写一次。 */ kinds: number } | null;
  /** 只看喂食时，每次的时间。 */
  clock: string[];
  /** 「全部」里的一行文字。 */
  medication: string;
  nursing: string;
  /** 只看用药时，每条单独显示。 */
  blocks: HistoryBlock[];
}

export interface HistoryBlock {
  name: string;
  outcome: Outcome | null;
  amount: string;
  detail: string;
  /** 只有这种药最近的那条才有。 */
  reminder: RecordReminder | null;
}

export interface CareMonth {
  weeks: (CareDay | null)[][];
  totals: { name: string; iconHtml: string; count: string }[];
}

export interface CareDay {
  date: string;
  day: number;
  /** 「12月24日 周四」 */
  title: string;
  isToday: boolean;
  isFuture: boolean;
  stamps: { name: string; iconHtml: string }[];
  items: { name: string; iconHtml: string; time: string; reminder: RecordReminder | null }[];
}

export interface DailyActions {
  plan: PlanCardActions;
  add(): void;
  feed(itemId: string): void;
  shiftWeek(days: number): void;
  goToday(): void;
  selectDay(date: string): void;
  editLog(logId: string): void;
  deleteLog(logId: string): void;
  recordReminder(logId: string): void;
  openRestock(): void;
  hideRestock(): void;
  openHistory(): void;
  closeHistory(): void;
  filterHistory(filter: HistoryFilter): void;
  loadMore(): void;
  openHistoryDay(date: string): void;
}
