// 喂食餐单的画面：今日餐单卡片、餐单页、「有变化」弹窗、选择弹窗。文字都已经格式化好。

import type { PlanSlot, PlanUnit, RowSlot } from '../../core/meal-plan';
import type { Cover } from '../components/Photo';

/** 每日记录里的卡片。没设餐单时是 'setup'；不显示时是 null。 */
export type PlanCardView = 'setup' | null | TodayPlan;
export interface TodayPlan {
  /** 只有一份餐单时为空，不显示标签。 */
  plans: { id: string; name: string; selected: boolean; iconHtml: string }[];
  /** 大便签以外的几顿。 */
  others: MealMini[];
  /** 只剩一张小便签，放在大便签右边。换着看哪一顿都不变，免得高度跳。 */
  side: boolean;
  /** 各份餐单会用到的照片：先读好放在大便签底下，换的时候不用等。 */
  photos: Cover[];
  /** 大便签上的那一顿；都喂完就是 null。 */
  current: CurrentMeal | null;
}
/** 一张小便签。 */
export interface MealMini {
  slot: RowSlot;
  label: string;
  fed: boolean;
  /** 后面的那顿已经开始了，这顿还没记。 */
  late: boolean;
  /** 喂过的写几点，没喂的写份量。 */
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
  scoop: string | null;
  /** 只有冻干能选泡水。 */
  soaked: boolean | null;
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
}
export interface MealSheetView { key: number; title: string; heading: string; late: string; time: string; timeText: string; foods: FoodRowView[]; saveLabel: string; ready: boolean }
export interface PickerView { key: number; title: string; message: string; options: { id: string; cover: Cover; name: string; detail: string }[]; chosen: string; ok: string }

export interface PlanCardActions {
  setUp(): void;
  closeHint(): void;
  choosePlan(id: string): void;
  /** 点小便签：没喂的和零食换到大便签上，喂过的跳到当日明细。 */
  view(slot: RowSlot): void;
  record(slot: RowSlot): void;
  adjust(slot: RowSlot): void;
  /** 这款没有了，换一款。 */
  replace(slot: RowSlot, key: string): void;
}
export interface FoodActions {
  step(key: string, direction: 1 | -1): void;
  type(key: string, text: string): void;
  selectUnit(key: string, unit: PlanUnit): void;
  typeScoop(key: string, text: string): void;
  soak(key: string): void;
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
}
export interface MealSheetActions extends FoodActions { close(): void; save(): void; changeTime(time: string): void; addFood(): void }
export interface PickerActions { choose(id: string): void; confirm(): void; close(): void }
export interface MealShell {
  mountFloatBack(options: { button: HTMLElement; tag: HTMLElement; root: HTMLElement; onBack(): void }): { disconnect(): void } | null;
  bindScrollDivider(scroller: HTMLElement, header: HTMLElement): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}
