// 记录弹窗（喂食、用药、营养品、护理）要显示的内容和能做的操作。

import type { Cover } from '../components/Photo';

export type CareType = 'medication' | 'supplement' | 'nursing';
export type FeedMode = 'food' | CareType;

/** 输入框、下拉框和开关里的内容。 */
export interface FeedValues {
  time: string;
  date: string;
  brand: string;
  name: string;
  category: string;
  manualFlavor: string;
  flavorId: string;
  amount: string;
  /** 一勺大约多少克。 */
  scoopGrams: string;
  search: string;
  note: string;
  outcome: string;
  usageMode: string;
  reminder: string;
  customDays: string;
  /** 自己填的护理项目。 */
  other: string;
  projects: string[];
  deduct: boolean;
  /** 同时记为开封。 */
  open: boolean;
  rating: string;
}

export interface FeedOption { value: string; label: string; hidden?: boolean; disabled?: boolean }
/** 展开列表里的一行。left：右边写剩多少。 */
export interface ChoiceRow { value: string; label: string; left?: string; badge?: BatchView['badges'][number] | null; disabled?: boolean }
/** 小胶囊选项。 */
export interface ChipView { value: string; label: string; active: boolean }
export interface RatingChip extends ChipView { emoji: string }

export interface BatchView {
  id: string;
  name: string;
  /** 整行的说明，也用来当下拉框的文字。 */
  label: string;
  search: string;
  cover: Cover | null;
  iconHtml: string;
  balance: string;
  badges: { label: string; tone: 'opened' | 'neutral' | 'danger' | 'warning' }[];
}

export interface PortionChip {
  key: string;
  text: string;
  portion: string;
  /** 一件的几分之几；自己写的份量没有。 */
  fraction: number | null;
  kind: 'last' | 'package' | 'other';
  hidden: boolean;
  disabled: boolean;
  active: boolean;
}

export interface FeedView {
  values: FeedValues;
  mode: FeedMode;
  care: boolean;
  careType: CareType;
  editId: string;
  itemId: string;
  slot: string;
  title: string;
  saveLabel: string;
  saving: boolean;
  typeMenu: boolean;
  /** 「正在补记 12月1日 周二」；今天的记录为空。 */
  backfill: string;

  time: { display: string; date: string; dateLabel: string };
  meal: { label: string; text: string; icon: string; choices: { id: string; label: string; icon: string; active: boolean }[] };
  attribution: { shown: boolean; hint: string; canChange: boolean; choosing: boolean; choices: { date: string; label: string; active: boolean }[] };

  nursing: { projects: { name: string; icon: string; checked: boolean }[]; hint: string; otherShown: boolean; otherLast: string };
  stock: {
    locked: boolean;
    /** 从商品卡片打开：显示这件商品，不能换。 */
    fixed: { name: string; note: string; cover: Cover | null; iconHtml: string; label: string } | null;
    pickerShown: boolean;
    selected: BatchView | null;
    placeholder: string;
    batches: BatchView[];
    /** 不在可选列表里、但记录正在用的批次。 */
    kept: { id: string; label: string } | null;
    count: string;
    manualChoices: { id: string; title: string; note: string }[];
  };
  flavor: { shown: boolean; fixed: boolean; options: FeedOption[]; /** 开着的在前，喂完的在后。 */ rows: ChoiceRow[] };
  expired: { shown: boolean; text: string; canSwap: boolean };
  manual: {
    shown: boolean; title: string; homemade: boolean; brandRequired: boolean; brandPlaceholder: string; nameLabel: string; nameRequired: boolean; namePlaceholder: string;
  };
  usageNote: string;
  amount: {
    /** 按勺填：还要写一勺多重。total 是换算出来的克数。 */
    scoop: { total: string } | null;
    label: string; required: boolean; placeholder: string; left: string; unit: { text: string; fixed: boolean }; grams: { shown: boolean; on: boolean; unit: string };
    error: string; invalid: string; warning: string; long: boolean; chips: PortionChip[]; reopen: string;
  };
  opening: { shown: boolean; off: boolean; title: string; help: string };
  deduct: {
    shown: boolean; off: boolean; message: string;
    /** 不知道一件有几粒，只记录：不显示开关；swap 是「换新包了 ›」，不能换时为空。 */
    recordOnly: { help: string; swap: string } | null;
  };

  ratings: { options: FeedOption[]; chips: RatingChip[] };
  outcomes: RatingChip[];
  reminder: {
    shown: boolean; title: string; suggestion: string; chips: ChipView[]; options: FeedOption[]; custom: boolean; date: string; min: string; max: string; preview: string; iconHtml: string;
  };
  notePlaceholder: string;
}

export interface FeedShell {
  bindScrollDivider(scroller: HTMLElement, header: HTMLElement): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
  /** 「开封」用的图标名。 */
  openIcon: string;
}

export interface FeedActions {
  input(id: string): void;
  change(id: string): void;
  /** 点了表单里的按钮，算有改动。 */
  pressed(): void;
  close(): void;
  save(): void;
  toggleTypeMenu(open: boolean): void;
  selectKind(kind: FeedMode): void;
  selectCareType(type: CareType): void;
  backToToday(): void;
  selectSlot(slot: string): void;
  chooseDate(): void;
  selectDate(date: string): void;
  selectBatch(id: string): void;
  selectFlavor(id: string): void;
  /** 没选口味就保存。 */
  flavorMissing(): void;
  selectCategory(category: string): void;
  selectUsageMode(mode: string): void;
  backToStock(): void;
  toggleProject(): void;
  /** grams 为 false 是「罐」或「勺」。 */
  selectUnit(grams: boolean): void;
  selectPortion(chip: PortionChip): void;
  recordOpening(): void;
  swapPack(): void;
  rate(value: string): void;
  selectOutcome(value: string): void;
  selectReminder(value: string): void;
  amountInvalid(input: HTMLInputElement): void;
}
