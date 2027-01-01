// 喂食餐单的画面：今日餐单卡片、餐单页、「有变化」弹窗、选择弹窗。文字都已经格式化好。

import type { PlanSlot, PlanUnit, RowSlot, SkipTo } from '../../core/meal-plan';
import type { Cover } from '../components/Photo';

/** 每日记录里的卡片。没设餐单时是 'setup'；不显示时是 null。 */
export type PlanCardView = 'setup' | null | TodayPlan | AwayCardView;
export interface TodayPlan {
  kind: 'today';
  /** 「出门」按钮上的字；定好了还没出发时是「3天后」。 */
  trip: string;
  /** 只有一份餐单时为空，不显示标签。 */
  plans: { id: string; name: string; selected: boolean; iconHtml: string }[];
  /** 照常喂不用记：昨天补了什么；没有就是空的。 */
  news: string;
  /** 大卡以外的几顿。 */
  others: MealMini[];
  /** 只剩一张小卡，放在大卡右边。换着看哪一顿都不变，免得高度跳。 */
  side: boolean;
  /** 各份餐单会用到的照片：先读好放在大卡底下，换的时候不用等。 */
  photos: Cover[];
  /** 大卡上的那一顿；都喂完就是 null。 */
  current: CurrentMeal | null;
}
/** 一张小卡。 */
export interface MealMini {
  slot: RowSlot;
  label: string;
  fed: boolean;
  /** 今天不喂；点一下可以恢复。 */
  skipped: boolean;
  /** 后面的那顿已经开始了，这顿还没记。 */
  late: boolean;
  /** 打开了「照常喂不用记」：没记也会按餐单补上，不催。 */
  usual: boolean;
  /** 今天喂了几次：两次以上才有，写在名字旁边。 */
  times?: number;
  /** 喂过的写最近一次几点，没喂的写份量。 */
  value: { number: string; unit: string };
}
export interface CurrentMeal {
  slot: RowSlot;
  label: string;
  icon: string;
  foods: TodayFood[];
  ready: boolean;
}
export interface TodayFood {
  key: string;
  cover: Cover;
  name: string;
  /** 只有商品名，不带口味和备注。 */
  product: string;
  /** 混合口味这次挑中的口味，其他商品是空的。 */
  flavor: { name: string; /** 还有别的能选：点一下换。 */ canSwitch: boolean } | null;
  /** 怎么喂的备注。name 里也有，给一顿几样时用。 */
  how: string;
  /** 「开封余半罐」「开封的已过期」；没什么要提醒的就是空的，喂不了时写原因。 */
  note: string;
  amount: { number: string; unit: string };
  /** 没有能喂的库存，要换一款：按钮上的字。 */
  missing: string;
  /** missing：没有能喂的；expired：过期了，照样能记，只是提醒。 */
  warning: '' | 'missing' | 'expired';
}

/** 餐单页和「有变化」里的一样食物。 */
export interface FoodRowView {
  key: string;
  cover: Cover;
  name: string;
  detail: string;
  /** 点说明文字换一款。 */
  canPick: boolean;
  warning: boolean;
  /** 按件时显示「半罐」，不能打字。 */
  amount: string;
  typed: boolean;
  canLess: boolean;
  unit: PlanUnit;
  units: { value: PlanUnit; label: string }[];
  /** 怎么喂的备注；零食没有。 */
  notes: string[] | null;
}
export interface MealCardView { slot: PlanSlot; label: string; icon: string; foods: FoodRowView[] }

export interface PlanPageView {
  key: number;
  backLabel: string;
  suggested: boolean;
  plans: { id: string; name: string; selected: boolean }[];
  /** 还能加的几种；加满了就是空的。 */
  addable: { kind: string; name: string }[];
  adding: boolean;
  name: string;
  meals: MealCardView[];
  /** 每天给的零食，每份餐单共用。 */
  snacks: FoodRowView[];
  slots: { slot: PlanSlot; label: string }[];
  addingMeal: boolean;
  renaming: boolean;
  total: string;
  canStop: boolean;
  /** 一勺多重：这份餐单里按勺喂的，每款一行。 */
  scoops: { key: string; name: string; text: string; note: string }[];
  /** 照常喂不用记。 */
  auto: boolean;
}
export interface MealSheetView { key: number; title: string; heading: string; late: string; time: string; timeText: string; foods: FoodRowView[]; saveLabel: string; ready: boolean; /** 零食没有「这顿今天不喂」。 */ canSkip: boolean; /** 正在选不喂的那顿份量加到哪儿。 */ skip: SkipView | null }
export interface SkipView { heading: string; options: { to: SkipTo; label: string; note: string; selected: boolean }[] }
export interface PickerView { key: number; title: string; message: string; options: { id: string; cover: Cover; name: string; detail: string }[]; chosen: string; ok: string }

/** options：先列好的和以前自己写过的。 */
export interface NoteSheetView { message: string; options: string[]; chosen: string[] }

// ---- 出门 ----

export type TripPlaceName = 'home' | 'carry' | 'host';
/** 出门中：今日餐单换成这张卡片。 */
export interface AwayCardView {
  kind: 'away';
  /** 「第 2 天」 */
  day: string;
  until: string;
  /** 还有几天；今天回家或已经过了就是空的，只写 word。 */
  number: string;
  word: string;
  place: string;
  notes: { label: string; number: string; unit: string }[];
}
interface TripDateView { value: string; text: string; note: string; min?: string }
export interface LeaveSheetView {
  editing: boolean;
  from: TripDateView;
  to: TripDateView;
  days: { days: number; label: string; selected: boolean }[];
  place: TripPlaceName;
  planId: string;
  plans: { id: string; name: string }[];
  /** enough 是 null 表示算不出。 */
  needs: { label: string; amount: string; enough: boolean | null; text: string }[];
}
export interface BackSheetView {
  /** field：自己填吃了多少；null 是不用填。 */
  foods: { key: string; cover: Cover; name: string; detail: string; error: string; canChange: boolean; changing: boolean; field: string | null; unit: string }[];
  summary: string;
  ready: boolean;
}

export interface PlanCardActions {
  /** 出门：填日期，或者改日期。 */
  leave(): void;
  comeBack(): void;
  /** 喂养说明图。 */
  guide(): void;
  /** 看昨天补了什么。 */
  seeNews(): void;
  /** 正在看的那天，这一顿喂的是哪一罐。 */
  answer(slot: PlanSlot): void;
  setUp(): void;
  closeHint(): void;
  choosePlan(id: string): void;
  /** 点小卡：没喂的和零食换到大卡上，喂过的跳到当日明细，今天不喂的问要不要恢复。 */
  view(slot: RowSlot): void;
  record(slot: RowSlot): void;
  adjust(slot: RowSlot): void;
  /** 点大卡上的口味：只换这一次喂的。 */
  switchFlavor(slot: RowSlot, key: string): void;
  /** 这款没有了，换一款。 */
  replace(slot: RowSlot, key: string): void;
}
export interface FoodActions {
  step(key: string, direction: 1 | -1): void;
  type(key: string, text: string): void;
  selectUnit(key: string, unit: PlanUnit): void;
  note(key: string): void;
  pick(key: string): void;
  remove(key: string): void;
}
export interface PlanPageActions extends FoodActions {
  back(): void;
  save(): void;
  selectPlan(id: string): void;
  toggleAdding(): void;
  addPlan(kind: string): void;
  rename(name: string): void;
  toggleRenaming(): void;
  removePlan(): void;
  addFood(slot: RowSlot): void;
  removeMeal(slot: PlanSlot): void;
  toggleAddingMeal(): void;
  addMeal(slot: PlanSlot): void;
  stop(): void;
  setAuto(on: boolean): void;
  typeScoop(key: string, text: string): void;
}
export interface MealSheetActions extends FoodActions { close(): void; save(): void; changeTime(time: string): void; addFood(): void; /** 换到「今天不喂」，再点换回来。 */ toggleSkip(): void; chooseSkip(to: SkipTo): void }
export interface PickerActions { choose(id: string): void; confirm(): void; close(): void }
export interface MealShell {
  mountFloatBack(options: { button: HTMLElement; tag: HTMLElement; root: HTMLElement; onBack(): void }): { disconnect(): void } | null;
  bindScrollDivider(scroller: HTMLElement, header: HTMLElement): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}
