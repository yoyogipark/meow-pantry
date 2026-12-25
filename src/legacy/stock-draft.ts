// 正在填写的商品：打开表单时怎样带入资料，以及内容变化后哪些要跟着改（单位、换算、口味、开封日期）。

import type { DateMode, Seal, StockFormMode, StockValues } from '../ui/stock/types';
import { guessPieceUnit, pieceUnitSettled } from './feed-portion';
import type { Category, LegacyApp, LegacyFlavor, LegacyItem } from './globals';

/** 一种口味。stock 只在编辑旧商品时有。 */
export interface FlavorRow {
  id: string;
  name: string;
  naming: boolean;
  count: string;
  /** 数量框里的字不是数字。 */
  garbled: boolean;
  rating: string;
  spec: string;
  stock: {
    perPack: number;
    capacity: number;
    packSize: number;
    initialCount: number;
    initialPercent: number;
    locked: boolean;
    /** 有开封的一件，可以改余量。 */
    canAdjustOpen: boolean;
    percent: string;
    panelOpen: boolean;
  } | null;
}

export interface EffectPicker { open: boolean; group: string; creating: boolean; color: string }

export interface StockDraft extends StockValues {
  mode: StockFormMode;
  /** 编辑的商品编号；新批次为空。 */
  id: string;
  /** 打开时带入资料的那一批。 */
  source: LegacyItem | null;
  category: Category;
  usage: 'main' | 'snack';
  /** 各分类选过的类型，切换分类再切回来还在。 */
  subtypes: Partial<Record<Category, string>>;
  /** 现在的列表里没有、旧商品用过的类型。 */
  oldSubtype: string;
  /** 用户自己选过，不再按类型自动换。 */
  unitChosen: boolean;
  weightTyped: boolean;
  weightUnitChosen: boolean;
  seal: Seal;
  /** 旧商品用过、现在不能选的外包装。 */
  oldOuter: string;
  packTouched: boolean;
  /** 外包装是用户选的，或者商品原有的。 */
  outerChosen: boolean;
  quantityFlash: number;
  /** 打开时的总价和件数：没改过就保留原来的单价，不因为四舍五入变动。 */
  opening: { total: number; pieces: number };
  usageKey: string;
  /** 块、粒、根、条自己选过，不再按品名猜。 */
  usageUnitChosen: boolean;
  usageDrafts: Record<string, { unit: string; amount: string; chosen: boolean }>;
  usageOpen: boolean;
  dateMode: DateMode;
  producedConfirmed: boolean;
  producedPending: boolean;
  /** 上一次推算出来的日期；和现在的一样就标「推算」。 */
  producedComputed?: string;
  expiresComputed?: string;
  expiresTyped: boolean;
  lastValid: { produced: string; expires: string };
  shelfTyped: boolean;
  openLimitTyped: boolean;
  dateHint: string;
  flavors: FlavorRow[];
  flavorSuggestions: string[];
  effects: string[];
  picker: EffectPicker;
  specFromNotes: boolean;
  attempted: boolean;
  moreOpen: boolean;
}

export const isEditing = (draft: StockDraft) => draft.mode === 'edit';
export const currentItem = (app: LegacyApp, draft: StockDraft) => draft.id ? app.state.items.find(item => item.id === draft.id) : undefined;
export const measuredByVolume = (category: string) => category === 'supp' || category === 'med';

/** 组合包装；关闭或填得不对时为 null。 */
export function readPackaging(app: LegacyApp, draft: StockDraft) {
  if (!draft.packaged) return null;
  return app.Domain.validatePackaging({ count: draft.packCount, outerUnit: draft.packOuter, size: draft.packSize, seal: draft.seal }, draft.unit);
}
type Packaging = ReturnType<typeof readPackaging>;

/** 总价除以多少件。 */
export const pricedPieces = (pack: Packaging | LegacyItem['purchasePackaging'], quantity: string | number) =>
  pack ? pack.count * pack.size : Number(quantity) > 0 ? Number(quantity) : 1;

/** 已经吃掉和丢掉的件数。 */
export const usedPieces = (app: LegacyApp, item: LegacyItem) => app.Utils.round2((Number(item.eatenCount) || 0) + (Number(item.discardedCount) || 0));

/** 普通的组合包装可以改购买数量；混合口味、共用密封、归档和已用完的保留原来的。 */
export const packCanChange = (app: LegacyApp, item: LegacyItem | undefined): item is LegacyItem =>
  Boolean(item?.purchasePackaging && !item.flavors && !item.sourceBatchId && item.quantity > 0 && !app.Domain.hasSharedSeal(item));

const mixing = (draft: StockDraft) => draft.packaged && draft.mixed;

/** 新批次的件数由组合包装算出，不能直接填。 */
export const quantityFromPack = (draft: StockDraft) => draft.packaged && !isEditing(draft);
export function shownQuantity(app: LegacyApp, draft: StockDraft): string {
  if (!quantityFromPack(draft)) return draft.quantity;
  const pack = readPackaging(app, draft);
  return pack ? String(pack.count * pack.size) : '';
}

// ---- 打开表单 ----

export function defaultSubtype(app: LegacyApp, category: Category): string {
  const config = app.FOOD_SUBTYPES[category];
  return config.mustChoose || config.optional ? '' : config.options[0] ?? '';
}

/** 按分类换上类型：选过的优先；旧商品的自定义类型放进输入框。 */
export function useSubtypeOf(app: LegacyApp, draft: StockDraft): void {
  const config = app.FOOD_SUBTYPES[draft.category];
  const value = draft.subtypes[draft.category] ?? (isEditing(draft) ? '' : defaultSubtype(app, draft.category));
  const known = !value || config.options.includes(value);
  draft.oldSubtype = known || config.custom ? '' : value;
  draft.subtype = known || !config.custom ? value : '__custom__';
  if (draft.subtype === '__custom__') draft.customSubtype = value;
}

const currencyOf = (app: LegacyApp, currency: string | undefined) => currency && app.CURRENCIES[currency] ? currency : 'CNY';

/** 用过最多的几种口味。 */
function suggestedFlavors(app: LegacyApp): string[] {
  const uses = new Map<string, number>();
  for (const item of app.state.items) {
    if (!item.isSample && !item.sourceBatchId) for (const { name } of item.flavors ?? []) uses.set(name, (uses.get(name) ?? 0) + 1);
  }
  const names = [...uses].sort(([, a], [, b]) => b - a).slice(0, 5).map(([name]) => name);
  return names.length ? names : ['鸡肉', '鸭肉', '牛肉', '三文鱼', '兔肉'];
}

function blankDraft(app: LegacyApp, category: Category): StockDraft {
  const defaults = app.CATEGORIES[category];
  return {
    mode: 'add', id: '', source: null, category, usage: 'main', brand: '', name: '', spec: '',
    subtype: '', customSubtype: '', subtypes: {}, oldSubtype: '',
    unit: defaults.defaultUnit, unitChosen: false,
    weight: '', weightTyped: false, weightUnit: category === 'supplies' || measuredByVolume(category) ? '克' : '', weightUnitChosen: false,
    packaged: false, packCount: '1', packOuter: '盒', packSize: '', seal: 'independent', oldOuter: '', outerChosen: false, packTouched: false, mixed: false,
    quantity: '1', quantityFlash: 0, price: '', currency: 'CNY', opening: { total: 0, pieces: 1 },
    usageUnit: '', usageAmount: '', usageUnitChosen: false, usageKey: '', usageDrafts: {}, usageOpen: false,
    dateMode: 'production', produced: '', expires: '', producedConfirmed: false, producedPending: false, expiresTyped: false,
    lastValid: { produced: '', expires: '' }, shelf: defaultShelf(app, category), shelfUnit: 'months', shelfTyped: false,
    openLimit: defaultOpenLimit(app, category), openLimitTyped: false, dateHint: '',
    opened: false, openedDate: '', finishedDate: '', flavors: [], flavorSuggestions: suggestedFlavors(app), flavorReason: '',
    location: '', channel: '', notes: '', palatability: '', effects: [], effectName: '', specFromNotes: false,
    picker: { open: false, group: '全部', creating: false, color: app.EFFECT_ICONS.custom.col }, attempted: false, moreOpen: false
  };
}
export const defaultShelf = (app: LegacyApp, category: Category) => category === 'supplies' ? '' : String(app.CATEGORIES[category].defaultShelfMonths);
export const defaultOpenLimit = (app: LegacyApp, category: Category) =>
  category === 'med' || category === 'supplies' ? '' : String(app.CATEGORIES[category].defaultOpenDays);

export function newDraft(app: LegacyApp, category: Category): StockDraft {
  const draft = blankDraft(app, category);
  draft.currency = currencyOf(app, app.state.settings.defaultCurrency);
  useSubtypeOf(app, draft);
  draft.unit = unitChoices(app, draft, true).unit;
  settle(app, draft);
  return draft;
}

/** 编辑和复购共同的部分。 */
function draftFrom(app: LegacyApp, item: LegacyItem, mode: 'edit' | 'restock'): StockDraft {
  const { category } = item, pack = item.purchasePackaging, editing = mode === 'edit';
  const inMilliliters = measuredByVolume(category) && (item.unit_spec_unit === '毫升' || (category === 'med' && item.unit_spec_unit === '毫克'));
  const draft: StockDraft = {
    ...blankDraft(app, category), mode, id: editing ? item.id : '', source: item, usage: item.usage === 'snack' ? 'snack' : 'main',
    brand: item.brand || '', name: item.name || '', spec: item.spec || '', subtypes: item.subtype ? { [category]: item.subtype } : {},
    unit: item.unit!, unitChosen: true, currency: currencyOf(app, item.currency || (editing ? '' : app.state.settings.defaultCurrency)),
    usageUnit: item.feedUsageUnit || '', usageAmount: item.feedUsagePerItem ? String(item.feedUsagePerItem) : '', usageUnitChosen: pieceUnitSettled(item),
    location: item.location || '', notes: item.notes || '', effects: [...item.effectTags ?? []], specFromNotes: Boolean(item.legacySpecInNotes)
  };
  useSubtypeOf(app, draft);
  if (category === 'supplies') {
    draft.weight = item.unit_spec_value ? String(item.unit_spec_value) : '';
    draft.weightUnit = item.unit_spec_unit || '克';
  } else {
    const weight = inMilliliters ? item.unit_spec_value : item.unit_net_weight_g;
    draft.weight = Number(weight) > 0 ? String(weight) : '';
    if (inMilliliters) draft.weightUnit = item.unit_spec_unit!;
  }
  if (pack) {
    Object.assign(draft, { packaged: true, packCount: String(pack.count), packOuter: pack.outerUnit, packSize: String(pack.size), seal: pack.seal === 'shared' ? 'shared' : 'independent' });
    draft.outerChosen = true;
    draft.oldOuter = outerUnitChoices(app, draft).includes(pack.outerUnit) ? '' : pack.outerUnit;
    draft.mixed = Boolean(item.flavors);
    draft.flavors = (item.flavors ?? []).map(flavor => flavorRow(app, flavor, item, editing));
  }
  return draft;
}

/** 价格按打开时的件数换成总价。要在数量填好之后调用。 */
function useTotalPrice(app: LegacyApp, draft: StockDraft, item: LegacyItem): void {
  const pieces = pricedPieces(item.purchasePackaging, draft.quantity);
  const { decimals } = (app.CURRENCIES[item.currency ?? ''] ?? app.CURRENCIES.CNY)!;
  draft.price = item.price ? String(Number((item.price * pieces).toFixed(decimals))) : '';
  draft.opening = { total: Number(draft.price), pieces };
}

export function editDraft(app: LegacyApp, item: LegacyItem): StockDraft {
  const draft = draftFrom(app, item, 'edit');
  const stocked = item.quantity > 0;
  Object.assign(draft, {
    quantity: String(item.quantity ?? 1), produced: item.prodDate || '', expires: item.expDate || '',
    shelf: item.shelfLifeValue ? String(item.shelfLifeValue) : '', shelfUnit: item.shelfLifeUnit || 'months',
    dateMode: item.prodDate || !item.expDate ? 'production' : 'expiry',
    openLimit: item.openDaysLimit === null ? '' : String(item.openDaysLimit || 45),
    opened: Boolean(item.isOpened), openedDate: (stocked ? item.openedDate : item.archivedOpenedDate || item.openedDate) || '',
    finishedDate: item.finishedDate || '', channel: item.batchCode || '', palatability: item.palatability || ''
  } satisfies Partial<StockDraft>);
  draft.lastValid = { produced: draft.produced, expires: draft.expires };
  useTotalPrice(app, draft, item);
  settle(app, draft);
  return draft;
}

/** 同款再买一批：带入资料，日期和数量要重新确认。blankDates 表示连生产日期也不带。 */
export function restockDraft(app: LegacyApp, item: LegacyItem, blankDates: boolean): StockDraft {
  const draft = draftFrom(app, item, 'restock');
  const { defaultShelfMonths, defaultOpenDays } = app.CATEGORIES[item.category];
  Object.assign(draft, {
    quantity: String([item.lastQuantity, item.quantity].map(Number).find(quantity => quantity > 0) ?? 1),
    shelf: item.shelfLifeValue ? String(item.shelfLifeValue) : item.category === 'supplies' ? '' : String(defaultShelfMonths || 18),
    shelfUnit: item.shelfLifeUnit || 'months', openLimit: item.openDaysLimit === null ? '' : String(item.openDaysLimit || defaultOpenDays || 45),
    produced: blankDates ? '' : item.prodDate || ''
  } satisfies Partial<StockDraft>);
  draft.producedPending = Boolean(draft.produced);
  draft.lastValid.produced = draft.produced;
  draft.dateHint = draft.produced ? '请核对新批次的生产日期与到期日期' : '';
  useTotalPrice(app, draft, item);
  settle(app, draft);
  return draft;
}

// ---- 口味 ----

let flavorNumber = 0;
export function flavorRow(app: LegacyApp, flavor: Partial<LegacyFlavor>, item: LegacyItem | null, editing: boolean, taken: string[] = []): FlavorRow {
  let id = flavor.id ?? '';
  while (!id || (!flavor.id && taken.includes(id))) id = 'flavor-' + ++flavorNumber;
  const row: FlavorRow = {
    id, name: flavor.name ?? '', naming: !flavor.name && !editing, count: '0', garbled: false, rating: flavor.palatability ?? '', spec: flavor.spec ?? '', stock: null
  };
  const pack = item?.purchasePackaging;
  if (!pack) return row;
  const perPack = Number(flavor.perPack) || 0;
  if (!editing) return { ...row, count: String(perPack * pack.count) };
  const opened = Boolean(flavor.openedDate && Number(flavor.quantity) > 0);
  const initialCount = Number(flavor.quantity) - Number(opened), initialPercent = opened ? app.Utils.round2((flavor.openRemainFraction || 1) * 100) : 0;
  const locked = Boolean(item!.sourceBatchId);
  return {
    ...row, count: String(initialCount),
    stock: {
      perPack, capacity: perPack * pack.count, packSize: pack.size, initialCount, initialPercent, locked,
      canAdjustOpen: opened && !locked, percent: String(initialPercent), panelOpen: false
    }
  };
}

/** 数量框的内容能不能用（空着算 0）。 */
export const flavorCountInvalid = (row: FlavorRow) =>
  !row.stock?.locked && (row.garbled || !Number.isSafeInteger(Number(row.count)) || Number(row.count) < 0);

/** 新批次里填了数量的口味。 */
export const allocatedFlavors = (draft: StockDraft, packs: number) => draft.flavors
  .map(({ id, name, count, spec, rating }) => ({ id, name, perPack: Number(count) / packs, quantity: Number(count), spec, palatability: rating }))
  .filter(flavor => flavor.quantity > 0);

/** 盘点后的件数和开封余量。percent 是 NaN 表示没填对。 */
export function countedFlavor({ id, count, stock }: FlavorRow) {
  const { percent, initialCount, initialPercent, canAdjustOpen } = stock!;
  const fine = percent !== '' && Number(percent) >= 0 && Number(percent) <= 100 && Math.abs(Number(percent) * 100 - Math.round(Number(percent) * 100)) < 1e-6;
  const left = canAdjustOpen ? fine ? Number(percent) : NaN : initialPercent;
  return { id, whole: Number(count), percent: left, changed: Number(count) !== initialCount || left !== initialPercent };
}
export const flavorAdjustments = (draft: StockDraft) => draft.flavors.filter(row => row.stock).map(countedFlavor).filter(counted => counted.changed);

// ---- 包装单位 ----

const ruleOf = (app: LegacyApp, { category, subtype }: StockDraft) => app.ITEM_FORM_RULES[category]?.[subtype] ?? {};

/** 这个类型的选项；类型没有单独规定的，用整个类别的。 */
export const formOptions = (app: LegacyApp, draft: StockDraft) => ({ ...app.ITEM_FORM_OPTIONS[draft.category], ...ruleOf(app, draft) });

const isPill = (unit: string | undefined) => unit === '片' || unit === '粒';
/** 片剂、胶囊按盒、瓶入库时，填每件几片、几粒；其他（包括以前直接按片入库的）是空的。 */
export const piecesOf = (app: LegacyApp, draft: StockDraft) => isPill(draft.unit) ? '' : formOptions(app, draft).pieces ?? '';
/** 有没有混合口味；以前录过的照旧显示。 */
export const hasFlavors = (app: LegacyApp, draft: StockDraft) => formOptions(app, draft).flavors !== false || Boolean(draft.source?.flavors);
/** 选好形态的营养品、药品，规格单位是固定的。 */
export const fixedWeightUnit = (app: LegacyApp, draft: StockDraft) =>
  measuredByVolume(draft.category) && app.ITEM_FORM_RULES[draft.category]?.[draft.subtype] ? formOptions(app, draft).specUnit ?? '克' : '';

/** 可选的外包装。类型只有一种内包装时，外包装不能和它相同。 */
export function outerUnitChoices(app: LegacyApp, draft: StockDraft): string[] {
  const { units, outerUnits } = formOptions(app, draft);
  const choices = outerUnits.filter(outer => units.length > 1 || outer !== units[0]);
  return draft.oldOuter ? [...choices, draft.oldOuter] : choices;
}
/** 用户没选过外包装时用第一个；和内包装相同就用下一个。 */
export function settleOuter(app: LegacyApp, draft: StockDraft): void {
  const choices = outerUnitChoices(app, draft);
  if (isEditing(draft) || !choices.length || (draft.outerChosen && choices.includes(draft.packOuter))) return;
  const { units } = formOptions(app, draft), inner = draft.unitChosen && units.includes(draft.unit) ? draft.unit : units[0];
  draft.packOuter = choices.find(outer => outer !== inner)!;
}
/** 用户把内包装选成和外包装一样的：外包装换成别的。 */
export function avoidInner(app: LegacyApp, draft: StockDraft): void {
  if (!draft.packaged || draft.unit !== draft.packOuter) return;
  const other = outerUnitChoices(app, draft).find(outer => outer !== draft.unit);
  if (other) Object.assign(draft, { packOuter: other, outerChosen: true });
}

/** 可选的包装单位，以及应该选中哪个。reset 表示类型或分类刚换过，按新的默认值选。 */
export function unitChoices(app: LegacyApp, draft: StockDraft, reset = false): { unit: string; choices: { unit: string; old: boolean }[] } {
  const { category, source, packaged, packOuter } = draft, editing = isEditing(draft);
  // 以前按片、按粒入库的，数量就是片数，不能改成盒
  const { units: allowed } = editing && isPill(source?.unit) ? { units: ['片', '粒'] } : formOptions(app, draft);
  const units = [...allowed];
  // 内包装不能和外包装相同
  const fallback = allowed.find(value => !packaged || value !== packOuter) ?? allowed[0]!;
  let unit = draft.unit;
  if (reset) {
    if (!(draft.unitChosen && !editing && unit)) unit = fallback;
  } else if (unit && !units.includes(unit)) {
    // 旧商品用的单位不在列表里也留着
    if (editing || (source?.category === category && draft.subtype === source.subtype && unit === source.unit)) units.push(unit);
  }
  const sameAsOuter = packaged && unit === packOuter && !(editing && source?.purchasePackaging?.outerUnit === unit && source.unit === unit);
  if (!units.includes(unit) || sameAsOuter) unit = fallback;
  return { unit, choices: units.map(value => ({ unit: value, old: !formOptions(app, draft).units.includes(value) })) };
}

// ---- 投喂单位换算 ----

export function usageRules(app: LegacyApp, draft: StockDraft) {
  const { category, subtype, source, usageUnit, usageAmount } = draft;
  const rule = ruleOf(app, draft);
  const fixedUnit = rule.feedUnit ?? '', pieceUnits = rule.feedUnits ?? [], stockUnit = draft.unit || '件';
  // 以前猫条按盒、包入库，要留着换算
  const oldStick = category === 'treat' && fixedUnit === '支' && source !== null && source.unit !== '支' && source.category === category && source.subtype === subtype;
  const conflicting = Boolean(usageAmount && usageUnit === stockUnit && Number(usageAmount) !== 1);
  return {
    help: rule.help ?? '', fixedUnit, pieceUnits, stockUnit, conflicting, oldStick,
    oldUnit: Boolean(usageUnit && fixedUnit && usageUnit !== fixedUnit && !pieceUnits.includes(usageUnit)),
    inline: rule.conversionLayout === 'inline' || oldStick || conflicting,
    hidden: ['dry', 'can', 'supplies'].includes(category) || (rule.conversionLayout === 'none' && !oldStick && !conflicting) || (!subtype && !usageUnit && !usageAmount)
  };
}

function settleUsage(app: LegacyApp, draft: StockDraft): void {
  // 每种类型各记一份，切换再切回来还在
  const key = draft.category + ':' + draft.subtype;
  if (draft.usageKey !== key) {
    if (draft.usageKey) {
      draft.usageDrafts[draft.usageKey] = { unit: draft.usageUnit, amount: draft.usageAmount, chosen: draft.usageUnitChosen };
      ({ unit: draft.usageUnit, amount: draft.usageAmount, chosen: draft.usageUnitChosen } = draft.usageDrafts[key] ?? { unit: '', amount: '', chosen: false });
    }
    draft.usageKey = key;
    draft.usageOpen = false;
  }
  const { fixedUnit, pieceUnits, oldUnit } = usageRules(app, draft);
  if (pieceUnits.length) {
    if (!draft.usageUnit || (!oldUnit && !draft.usageUnitChosen)) draft.usageUnit = guessPieceUnit(draft.name);
  } else if (fixedUnit && !oldUnit) draft.usageUnit = fixedUnit;
  if (usageRules(app, draft).inline) draft.usageOpen = true;
}

// ---- 开封信息 ----

export function openingState(app: LegacyApp, draft: StockDraft) {
  const item = currentItem(app, draft), editing = isEditing(draft), mixed = mixing(draft);
  /** 已经用完：显示历史日期。 */
  const historical = editing && Number(draft.quantity) <= 0;
  const flavorDates = mixed && item?.flavors && !app.Domain.hasSharedSeal(item)
    ? item.flavors.filter(flavor => flavor.quantity > 0 && flavor.openedDate).map(flavor => flavor.openedDate!).sort() : null;
  const count = historical ? 0 : flavorDates?.length ?? Number(draft.opened && (editing || !mixed));
  const shown = editing && (!mixed || historical || count > 0);
  return {
    item, historical, flavorDates, count, shown,
    toggleOff: !shown || historical || mixed, dateOff: !shown || (!historical && (!count || mixed))
  };
}

/** 每次改动后把互相牵连的内容对齐。 */
export function settle(app: LegacyApp, draft: StockDraft): void {
  const editing = isEditing(draft);
  if (!editing) {
    if (!draft.packaged || !hasFlavors(app, draft)) draft.mixed = false;
    if (!mixing(draft)) draft.flavors = [];
  }
  settleOuter(app, draft);
  draft.unit = unitChoices(app, draft).unit;
  settleUsage(app, draft);
  const { historical, flavorDates } = openingState(app, draft);
  if (historical) draft.finishedDate ||= app.Utils.getTodayStr();
  else if (flavorDates) draft.openedDate = flavorDates[0] ?? '';
}
