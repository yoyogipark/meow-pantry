// 录入 / 编辑商品要显示的内容和能做的操作。

import type { Cover } from '../components/Photo';
import type { StockBarView } from '../pantry/types';

export type StockCategory = 'dry' | 'can' | 'freeze' | 'treat' | 'supp' | 'med' | 'supplies';
export type DateMode = 'production' | 'expiry';
export type Seal = 'independent' | 'shared';
export type StockFormMode = 'add' | 'edit' | 'restock';

/** 输入框、下拉框和开关里的内容，和页面上看到的一样，都是文字。 */
export interface StockValues {
  brand: string;
  name: string;
  spec: string;
  subtype: string;
  customSubtype: string;
  unit: string;
  weight: string;
  weightUnit: string;
  packaged: boolean;
  packCount: string;
  packOuter: string;
  packSize: string;
  mixed: boolean;
  quantity: string;
  price: string;
  currency: string;
  usageUnit: string;
  usageAmount: string;
  produced: string;
  expires: string;
  shelf: string;
  shelfUnit: string;
  openLimit: string;
  opened: boolean;
  openedDate: string;
  finishedDate: string;
  location: string;
  channel: string;
  notes: string;
  palatability: string;
  flavorReason: string;
  effectName: string;
}

export interface Choice { value: string; label: string; hidden?: boolean }

export interface FlavorRowView {
  id: string;
  name: string;
  naming: boolean;
  count: string;
  color: string;
  rating: string;
  /** 「+」能不能点。 */
  canAdd: boolean;
  /** 编辑旧商品时才有：原始配比「每箱 3 盒」、「已开封 50%」和盘点。 */
  stock: { ratio: string; opened: string; locked: boolean; canAdjustOpen: boolean; panelOpen: boolean; percent: string; changed: string } | null;
}

export interface StockFormView {
  mode: StockFormMode;
  itemId: string;
  category: StockCategory;
  values: StockValues;
  attempted: boolean;
  heading: { name: string; meta: string; stock: StockBarView | null };
  categories: { id: StockCategory; label: string; iconHtml: string }[];
  progress: { done: number; total: number; dateMissing: boolean; missing: { label: string; target: string }[] };
  photos: { cover: Cover; list: Cover[]; max: number; pending: boolean };

  // 商品信息
  categoryNote: string;
  usage: 'main' | 'snack';
  brands: string[];
  nameLabel: string;
  namePlaceholder: string;
  nameHasSpec: boolean;
  subtype: { label: string; customLabel: string; hidden: boolean; required: boolean; choices: Choice[] };
  weight: { label: string; required: boolean; placeholder: string; units: Choice[] | null; /** 不能选单位时写在框里；能选时为空。 */ fixedUnit: string;
    /** 片剂、胶囊：不填净含量，填每盒几片。 */ pieces: '' | { label: string; unit: string; value: string }; presets: { /** 选的是单位，不是数字。 */ byUnit: boolean; label: string; choices: { value: string; label: string; active: boolean }[] } };

  // 数量与价格
  units: Choice[];
  unitLocked: boolean;
  quantity: { value: string; label: string; readOnly: boolean; step: string; max?: number; formula: string; flash: number };
  priceStep: string;
  pricePlaceholder: string;
  priceHint: string;
  packLocked: { toggle: boolean; outer: boolean; numbers: boolean };
  outerUnits: Choice[];
  packNote: string;
  flavorsShown: boolean;
  mixedLocked: boolean;
  unitChange: string;
  flavors: {
    enabled: boolean;
    rows: FlavorRowView[];
    canDistribute: boolean;
    suggestions: { name: string; used: boolean }[];
    summary: string;
    allocation: '' | 'pending' | 'incomplete' | 'complete';
    /** 还差多少件没分。 */
    left: number;
    /** 每种口味一段，剩下没分的是灰色。null 表示不显示。 */
    segments: { grow: number; color: string }[] | null;
    adjusted: boolean;
  };
  usageConfig: { hidden: boolean; inline: boolean; open: boolean; units: Choice[]; unitFixed: boolean; /** 块、粒、根、条：单位接在数量后面选。 */ pieces: boolean; status: string; amountLabel: string; help: string };

  // 日期
  dates: {
    mode: DateMode;
    /** 吃的说「保鲜」；营养品、药品、日用品说「使用期限」。 */
    food: boolean;
    /** 日用品的日期放在「更多信息」里，不是必填。 */
    optional: boolean;
    canChooseMode: boolean;
    /** 新批次才显示推算出来的另一个日期。 */
    canDerive: boolean;
    showProduced: boolean;
    showExpires: boolean;
    producedPending: boolean;
    expiresEstimated: boolean;
    expiryTier: string;
    expiryDays: string;
    presets: { months: number; active: boolean }[];
    derived: { title: string; days: string; date: string; note: string; estimated: boolean };
    estimate: { text: string; estimated: boolean; expired: boolean };
    hint: string;
  };
  opening: {
    food: boolean;
    shown: boolean; historical: boolean; toggleOff: boolean; dateOff: boolean; count: number; title: string; note: string;
    freshUntil: string; showFresh: boolean; left: string; urgent: boolean; error: string; warning: string;
  };

  // 更多信息
  more: { open: boolean; summary: string };
  palatability: { hidden: boolean; titleIconHtml: string; title: string; value: string; choices: { key: string; emoji: string; label: string; medication: boolean }[] };
  locations: string[];
  locationHint: string;
  channels: string[];
  effects: EffectsView;
  saveLabel: string;
}

export interface EffectsView {
  chips: { tag: string; html: string }[];
  open: boolean;
  creating: boolean;
  groups: { name: string; active: boolean }[];
  cells: { tag: string; badgeHtml: string; selected: boolean; custom: boolean }[];
  canCreate: boolean;
  colors: { value: string; active: boolean }[];
}

export interface StockShell {
  /** 吊牌标题滚出屏幕后显示悬浮的圆形返回（DESIGN-SYSTEM.md §22）。 */
  mountFloatBack(options: { button: HTMLElement; tag: HTMLElement; root: HTMLElement; onBack(): void }): unknown;
  bindHScroll(outer: HTMLElement): void;
}

export interface StockActions {
  /** 输入框、下拉框的内容变了；id 是元素的 id。 */
  input(id: string): void;
  change(id: string): void;
  /** 点了表单里的按钮，算有改动。 */
  pressed(): void;
  back(): void;
  save(): void;
  remove(): void;
  buyAgain(): void;
  selectCategory(category: StockCategory): void;
  selectUsage(usage: 'main' | 'snack'): void;
  pickBrand(brand: string): void;
  pickLocation(location: string): void;
  pickChannel(channel: string): void;
  pickWeight(grams: string): void;
  pickWeightUnit(unit: string): void;
  stepQuantity(by: number): void;
  touchPackaging(): void;
  selectDateMode(mode: DateMode): void;
  confirmProduced(): void;
  pickShelf(months: number): void;
  produceFromExpiry(): void;
  ratePalatability(key: string): void;
  addPhotos(files: File[]): void;
  coverPhoto(index: number): void;
  removePhoto(index: number): void;
  addFlavor(name?: string): void;
  distributeFlavors(): void;
  flavor: {
    remove(id: string): void;
    edit(id: string): void;
    finishName(id: string): void;
    step(id: string, by: number): void;
    toggleOpened(id: string): void;
    rate(id: string, key: string): void;
  };
  effects: {
    open(open: boolean): void;
    toggle(tag: string): void;
    group(name: string): void;
    remove(tag: string): void;
    create(open: boolean): void;
    color(color: string): void;
    add(): void;
  };
}
