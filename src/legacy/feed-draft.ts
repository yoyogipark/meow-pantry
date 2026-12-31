// 正在填写的记录（喂食、用药、营养品、护理）：打开时带入什么，以及份量、开封、扣库存怎么互相影响。
// 这里只改草稿，不碰页面。

import { tookStock } from '../actions/logs';
import type { CareType, FeedMode, FeedValues } from '../ui/feed/types';
import { scoopOf } from '../core/meal-plan';
import { countsBySticks, canPortion, fractionText, inCurrentUnit, isUsageUnit, normalizeAmount, numberOf, parsePortion, pillUnit, unitGrams, usageUnitOf, withGrams, type Portion } from './feed-portion';
import type { Category, LegacyApp, LegacyFlavor, LegacyItem, LegacyLog } from './globals';
import { correctedAmount } from './feeding-amount';
import { bookOf } from './meal-plan';

/** 改成在库商品时，先收好手填的内容；改回来还在。 */
type ManualEntry = Pick<FeedValues, 'category' | 'brand' | 'name' | 'amount' | 'manualFlavor'> & { rating: string; ratingChosen: boolean };

export interface FeedDraft extends FeedValues {
  editId: string;
  itemId: string;
  /** 餐次；用药、营养品、护理都是 care。 */
  slot: string;
  slotChosen: boolean;
  /** 改成用药前的餐次，换回喂食时用。 */
  lastFoodSlot: string;
  careType: CareType;
  /** 表单现在是不是用药、营养品、护理的样子。 */
  care: boolean;
  /** 不能换商品：记录已经扣过库存，或者从商品卡片打开。 */
  locked: boolean;
  /** 从商品卡片打开：直接显示那件商品。 */
  fixedProduct: boolean;
  /** 从每日记录页打开：手填的商品会留一份归档。 */
  fromDaily: boolean;
  manual: boolean;
  /** 自制、没有品牌的食物。 */
  homemade: boolean;
  dateChosen: boolean;
  timeChosen: boolean;
  careDate: string;
  defaultDate: string;
  /** 上次的喂食时间是哪一天；时间跨天时归属日期跟着变。 */
  timeDate: string;
  choosingDate: boolean;
  reminderSourceId: string;
  reminderChosen: boolean;
  /** 列表里没有的提醒间隔。 */
  extraReminder: number;
  rating: string;
  ratingChosen: boolean;
  /** 编辑旧记录时，当时喂的口味。 */
  oldFlavor: { id: string; name: string } | null;
  /** 点的是哪个快捷份量。 */
  portionChoice: string;
  /** 份量是自动带入的，用户没改过。 */
  automatic: boolean;
  /** 猫粮、主食冻干按勺填；份量框里只写几勺，换算成克以后再用。 */
  scoop: boolean;
  /** 用药方式自己选过，不再按用量猜。 */
  usageModeChosen: boolean;
  /** 旧记录没写单位：要求写明。 */
  needsUnit: boolean;
  recorded: { unit: string; itemId: string } | null;
  countedAmount: string;
  amountError: string;
  /** 交给浏览器检查的错误：有的话不能提交。 */
  amountInvalid: string;
  amountLong: boolean;
  /** 用户自己关过扣库存。 */
  deductRefused: boolean;
  /** 上次对齐时记的是以前的日子；改回今天要重新打开扣库存。 */
  backdated: boolean;
  deductOff: boolean;
  openKey: string;
  /** 这次会用完开着的一件、再开一件新的。 */
  rollover: boolean;
  foodDeduct: boolean;
  manualEntries: Partial<Record<FeedMode, ManualEntry>>;
  careErrors: Partial<Record<CareType, string>>;
  typeMenu: boolean;
}

export const otherProject = '其他';
export const homemadeId = '__unstocked__';
const gramKey = 'mp_feed_amount_unit';

export const feedMode = (draft: FeedDraft): FeedMode => draft.slot === 'care' ? draft.careType : 'food';
export function fitsMode(app: LegacyApp, item: LegacyItem, mode: FeedMode): boolean {
  return app.getCategoryGroup(item.category) === ({ food: 'food', medication: 'med', supplement: 'supp', nursing: '' } as const)[mode];
}
/** 能选的批次：在库、类型相符；归档只在原批次不在时才算。 */
export const selectableBatches = (app: LegacyApp, mode: FeedMode) => app.state.items.filter(item => item.quantity > 0 && fitsMode(app, item, mode) &&
  !(item.sourceBatchId && app.state.items.some(batch => batch.id === item.sourceBatchId)));

export const chosenItem = (app: LegacyApp, draft: FeedDraft) => app.state.items.find(item => item.id === draft.itemId);
export const chosenFlavor = (app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined) => item && app.Domain.findFlavor(item, draft.flavorId);

// ---- 份量的单位 ----

/** 湿粮可以在「罐」和「克」之间切换。 */
export const canUseGrams = (app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): item is LegacyItem =>
  item?.category === 'can' && unitGrams(app, item) > 0 && !draft.care && !draft.editId;
export function inGrams(app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): boolean {
  if (!canUseGrams(app, draft, item)) return false;
  try { return localStorage.getItem(gramKey) === 'g'; } catch { return false; }
}
function rememberGrams(on: boolean): void {
  try { localStorage.setItem(gramKey, on ? 'g' : 'can'); } catch { /* 只影响单位记忆 */ }
}

/** 猫粮、主食冻干可以在「勺」和「克」之间切换。一勺多重和餐单用同一处。 */
export const canUseScoops = (draft: FeedDraft, item: LegacyItem | undefined): item is LegacyItem =>
  (item?.category === 'dry' || item?.category === 'freeze') && !isSnack(item) && !draft.care && !draft.editId;
export const inScoops = (draft: FeedDraft, item: LegacyItem | undefined) => draft.scoop && canUseScoops(draft, item);
/** 填了几勺；没填对是 0。 */
export const scoopCount = (draft: FeedDraft) => numberOf(draft.amount.trim().replace(/\s*勺$/, ''));
/** 按勺填的换算成克。 */
function scoopsInGrams(draft: FeedDraft): { value: string; error: string } {
  const count = scoopCount(draft), grams = Math.round(count * Number(draft.scoopGrams) * 10) / 10;
  if (!(count > 0)) return { value: '', error: draft.amount.trim() ? '请填写有效的勺数' : '请填写喂了几勺' };
  return grams > 0 ? { value: grams + 'g', error: '' } : { value: '', error: '请填写一勺大约多少克' };
}

export function defaultUnit(app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): string {
  const { recorded } = draft;
  // 编辑时沿用原来的单位：原来记「30g」，只改成「50」就是 50g。换了商品时只沿用克。
  if (recorded && (recorded.unit === 'g' || draft.itemId === recorded.itemId)) return recorded.unit;
  const category = item?.category ?? draft.category;
  if (category === 'dry') return 'g';
  if (!item) return '';
  if (category === 'can') return inGrams(app, draft, item) ? 'g' : item.unit || '';
  if (category === 'freeze') return usageUnitOf(app, item) || 'g';
  if (category === 'treat') return usageUnitOf(app, item) || item.unit || '';
  return '';
}
const normalized = (app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined) =>
  normalizeAmount(app, draft.amount, item, draft.needsUnit ? '' : defaultUnit(app, draft, item));
/** 带单位的份量；填得不对时为空。 */
export const amountInUse = (app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined) =>
  draft.care ? { value: draft.amount.trim(), error: '' } : inScoops(draft, item) ? scoopsInGrams(draft) : normalized(app, draft, item);

/** 这次份量占一件的多少。克数和「还剩约 43g」写的一样，就算正好用完开着的这件（实际剩 42.5 克）。 */
export function portionInUse(app: LegacyApp, draft: FeedDraft, item: LegacyItem, flavor: LegacyFlavor | undefined): Portion {
  const { value } = amountInUse(app, draft, item), portion = parsePortion(app, value, item);
  const left = Number((flavor ?? item).openRemainFraction) || 1;
  return canUseGrams(app, draft, item) && value === Math.round(left * unitGrams(app, item)) + 'g' ? { ...portion, fraction: left } : portion;
}

function gramsOf(app: LegacyApp, draft: FeedDraft, text: string, item: LegacyItem): string {
  const { value } = normalizeAmount(app, text, item, defaultUnit(app, draft, item));
  const portion = value ? parsePortion(app, value, item) : null;
  const grams = Math.round((portion?.valid ? portion.fraction ?? 0 : 0) * unitGrams(app, item));
  return grams > 0 ? String(grams) : '';
}
/** 按克填时只留整数，不超过库存。返回要提示的话。 */
export function limitGrams(app: LegacyApp, draft: FeedDraft, item: LegacyItem): string {
  draft.amount = draft.amount.replace(/\D/g, '');
  const stock = chosenFlavor(app, draft, item) ?? item, weight = unitGrams(app, item);
  if (!draft.amount || !(weight > 0) || !(Number(stock.quantity) >= 1)) return '';
  const total = (Number(stock.quantity) - 1 + (Number(stock.openRemainFraction) || 1)) * weight;
  // 只剩一件时按四舍五入算，和「还剩约 43g」写的一致
  const most = Number(stock.quantity) === 1 ? Math.round(total) : Math.floor(total + 1e-9);
  if (Number(draft.amount) <= most) return '';
  draft.amount = String(most);
  return `最多只能扣 ${most}g（当前总库存）`;
}

// ---- 开封和扣库存 ----

/** 记录的是不是今天的事；补记以前的不自动扣库存。 */
export function isCurrentEntry(app: LegacyApp, draft: FeedDraft): boolean {
  const { Utils } = app, care = draft.slot === 'care';
  const actual = Utils.normalizeFeedingDateTime(draft.time);
  if (!care && actual) return actual.slice(0, 10) === Utils.getLocalTodayStr();
  return draft.date === (care ? Utils.getTodayStr() : Utils.getLocalTodayStr());
}

const isOpened = (app: LegacyApp, item: LegacyItem, flavor: LegacyFlavor | undefined) =>
  flavor ? app.Domain.hasSharedSeal(item) ? Boolean(item.isOpened) : Boolean(flavor.openedDate) : Boolean(item.isOpened);

/** 「同时记为开封」这一行：什么时候出现、说什么。 */
export function openingState(app: LegacyApp, draft: FeedDraft) {
  const item = chosenItem(app, draft), flavor = item?.flavors ? chosenFlavor(app, draft, item) : undefined, stock = flavor ?? item;
  const eligible = Boolean(item && Number(item.openDaysLimit) > 0 && !(item.category === 'med' && item.unit === '支') && !draft.editId &&
    (!item.flavors || flavor) && Number(item.quantity) > 0 && Number(stock!.quantity) > 0);
  const opened = eligible && isOpened(app, item!, flavor);
  const portion = eligible ? portionInUse(app, draft, item!, flavor) : null;
  const remaining = opened ? Number(stock!.openRemainFraction) : 0;
  const needsNext = remaining > 0 && Boolean(portion?.valid) && portion!.fraction! - remaining > 1e-12;
  const problem = needsNext ? app.Domain.planFeedingPortion(item!, flavor, portion!).error ?? '' : '';
  return {
    key: eligible ? item!.id + ':' + (flavor?.id ?? '') : '', opened, needsNext, remaining, problem, flavor,
    visible: eligible && (!opened || needsNext), canRecordAgain: opened && !needsNext
  };
}
function settleOpening(app: LegacyApp, draft: FeedDraft): void {
  const { key, needsNext } = openingState(app, draft);
  if (draft.openKey !== key) {
    draft.openKey = key;
    draft.rollover = false;
    draft.open = true;
  }
  if (needsNext && !draft.rollover) draft.open = true;
  draft.rollover = needsNext;
}

/** 这次份量会怎么扣库存；不能扣时 reason 说明原因。 */
export function deduction(app: LegacyApp, draft: FeedDraft) {
  const item = chosenItem(app, draft), flavor = item?.flavors ? chosenFlavor(app, draft, item) : undefined;
  const opening = openingState(app, draft), { value: dose, error } = amountInUse(app, draft, item);
  const portion: Portion | null = item ? portionInUse(app, draft, item, flavor) : null;
  const convertible = Boolean(dose && portion && (portion.finish || (portion.valid && Number.isFinite(portion.fraction) && portion.fraction! > 0)));
  const sealedOnly = opening.visible && !draft.rollover && !draft.open;
  const plan = convertible ? app.Domain.planFeedingPortion(item!, flavor, portion!, { sealedOnly }) : null;
  const unit = item?.unit || '件';
  // 按粒、勺喂，但没填一件有几粒、几勺
  const usageUnit = usageUnitOf(app, item);
  const uncounted = Boolean(item && !convertible && usageUnit && usageUnit !== item.unit && dose.endsWith(usageUnit) && !(Number(item.feedUsagePerItem) > 0));
  let reason = '';
  if (!item) reason = draft.care ? `选择${draft.careType === 'supplement' ? '营养品' : '药品'}批次后可扣减` : '请选择库存商品';
  else if (draft.editId) reason = '';
  else if (item.flavors && !flavor) reason = '请先选择实际喂食的口味';
  else if (!draft.amount.trim()) reason = '请填写份量或选择快捷份量';
  else if (!dose) reason = error;
  else if (!convertible) reason = uncounted ? `填了每${unit}几${usageUnit}才能扣库存` : '份量无法换算，不会扣减库存';
  else reason = plan!.error || (draft.rollover && !draft.open ? '请先打开开封开关，再扣减库存。' : '');
  return { item, flavor, opening, dose, portion, convertible, sealedOnly, plan, unit, reason, uncounted };
}

/** 「换新包了」：开着的算吃完，换下一件。只剩一件、混合口味、补记以前的不行。 */
export function canSwapPack(app: LegacyApp, draft: FeedDraft): boolean {
  const item = chosenItem(app, draft);
  return Boolean(item?.isOpened && !item.flavors && Number(item.quantity) > 1 && !draft.editId && !draft.care && isCurrentEntry(app, draft));
}
/** 份量、口味、开封有变化后，重新决定要不要扣库存。amountChanged：份量变了，可以自动打开扣库存。 */
export function settlePortion(app: LegacyApp, draft: FeedDraft, amountChanged = false): void {
  const current = isCurrentEntry(app, draft), mayTurnOn = (amountChanged || draft.backdated) && !draft.care && current;
  if (!draft.care) draft.backdated = !current;
  draft.countedAmount = draft.amount;
  settleOpening(app, draft);
  const { opening, portion, item } = deduction(app, draft);
  if ((draft.deduct || mayTurnOn) && opening.visible && !opening.problem && (draft.rollover || (portion && !Number.isSafeInteger(portion.fraction)))) draft.open = true;
  const { plan, reason, convertible, flavor } = deduction(app, draft);
  draft.deductOff = !item || Boolean(draft.editId) || Boolean(reason);
  if (draft.deductOff) draft.deduct = false;
  else if (mayTurnOn && !draft.deductRefused) draft.deduct = true;
  const sticks = !draft.care && countsBySticks(item) && !draft.editId && convertible && (!item!.flavors || flavor) && Number((flavor ?? item!).quantity) > 0;
  draft.amountInvalid = draft.amountError = sticks ? plan?.error ?? '' : '';
  if (!draft.editId && !draft.usageModeChosen) draft.usageMode = suggestedUsageMode(app, draft);
}

/** 用药方式先按用量选好：没开封的整件一次用完是单次，其他都算连续。 */
function suggestedUsageMode(app: LegacyApp, draft: FeedDraft): string {
  if (feedMode(draft) !== 'medication' || !draft.amount.trim()) return '';
  const item = chosenItem(app, draft);
  if (!item) return /^\d+\s*支$/.test(draft.amount.trim()) ? 'single' : 'continuous';
  const { portion, flavor } = deduction(app, draft), whole = portion?.finish || (Number.isInteger(portion?.fraction) && portion!.fraction! >= 1);
  return whole && usesWhole(item) && !isOpened(app, item, flavor) ? 'single' : 'continuous';
}
/** 以前按片、按粒入库的，吃 1 片也是一个疗程里的一次。 */
export const usesWhole = (item: LegacyItem) => !['片', '粒', 'ml', '毫升'].includes(item.unit ?? '');

// ---- 选商品 ----

/** 正在编辑的这条扣过口味的库存。 */
export const tookFlavorStock = (app: LegacyApp, draft: FeedDraft) => app.state.logs.some(log => log.id === draft.editId && tookStock(log));
/** 编辑时能不能换口味：那批还在，而且有别的口味可以换。 */
export function canSwitchFlavor(app: LegacyApp, draft: FeedDraft): boolean {
  const flavors = chosenItem(app, draft)?.flavors, old = draft.oldFlavor?.id;
  return Boolean(old && flavors?.some(flavor => flavor.id === old) && flavors.some(flavor => flavor.id !== old && (Number(flavor.quantity) > 0 || !tookFlavorStock(app, draft))));
}

function useRating(draft: FeedDraft, item: LegacyItem | undefined, flavor: LegacyFlavor | undefined): void {
  if (!draft.ratingChosen) draft.rating = (item?.flavors ? flavor?.palatability : item?.palatability) || '';
}
/** 口味换了：带入它的适口性；猫条还会带入这种口味剩的份量。返回份量有没有变。 */
export function useFlavor(app: LegacyApp, draft: FeedDraft): boolean {
  const item = chosenItem(app, draft), flavor = chosenFlavor(app, draft, item);
  useRating(draft, item, flavor);
  const filled = Boolean(countsBySticks(item) && flavor && (!draft.amount.trim() || draft.automatic));
  if (filled) {
    draft.amount = flavor!.quantity > 0 ? fractionText(app, Number(flavor!.openRemainFraction) || 1, item!.unit!) : '';
    draft.automatic = true;
  }
  settleOpening(app, draft);
  return filled;
}

function firstPortion(app: LegacyApp, item: LegacyItem): string {
  const left = item.isOpened && Number(item.openRemainFraction) > 0 && Number(item.openRemainFraction) < 1 ? Number(item.openRemainFraction) : 0;
  if (countsBySticks(item)) return fractionText(app, left || 1, item.unit!);
  if (item.category === 'can' && left > 0) return canPortion(app, left, item);
  const last = app.Domain.getLastFedInfoForItem(item)?.amount;
  // 没写单位的旧份量不沿用
  if (last && !(app.isFoodCategory(item.category) && !normalizeAmount(app, last, item, '').value)) return inCurrentUnit(app, last, item);
  const usageUnit = usageUnitOf(app, item), weight = unitGrams(app, item);
  /** 一袋还没有这么多的，就喂一袋（开着的喂剩下的）。 */
  const gramsOrBag = (grams: number) => weight > 0 && weight < grams ? fractionText(app, left || 1, item.unit!) : grams + 'g';
  switch (item.category) {
    case 'can': return '半' + item.unit;
    case 'freeze': return isUsageUnit(app, item, '块') ? '1' + usageUnit : gramsOrBag(15);
    case 'treat': return '1' + (usageUnit || item.unit);
    case 'supp': return '';
    case 'med': return '1' + (pillUnit(app, item) || item.unit || '支');
    default: return gramsOrBag(40);
  }
}

/** 默认记到「零食」的商品。主食冻干和没填类型的冻干算正餐。 */
export const isSnack = ({ category, subtype }: { category: string; subtype?: string }) => category === 'treat' || (category === 'freeze' && ['零食冻干', '冻干粉末'].includes(subtype ?? ''));

/** 选中一批商品，带入品牌、品名和份量；传空表示不选。 */
function chooseItem(app: LegacyApp, draft: FeedDraft, itemId: string): void {
  draft.portionChoice = '';
  draft.scoop = draft.usageModeChosen = false;
  draft.automatic = Boolean(itemId);
  draft.itemId = itemId;
  const item = chosenItem(app, draft);
  if (!item) draft.itemId = '';
  draft.flavorId = '';
  draft.oldFlavor = null;
  if (item?.flavors) useFlavor(app, draft);
  else useRating(draft, item, undefined);
  if (item) {
    draft.category = item.category;
    if (!draft.editId) {
      if (item.category === 'med') draft.slot = 'care';
      else if (!draft.slotChosen && app.isFoodCategory(item.category)) {
        draft.slot = isSnack(item) ? 'snack' : app.Utils.getCurrentMealSlot();
      }
    }
    draft.brand = item.brand || '';
    draft.name = item.name || '';
    const portion = firstPortion(app, item);
    draft.amount = item.flavors ? '' : portion && inGrams(app, draft, item) ? gramsOf(app, draft, portion, item) : portion;
    if (canUseScoops(draft, item)) {
      draft.scoopGrams = String(scoopOf(bookOf(app), item)?.grams ?? '');
      // 上次按勺记的，这次也按勺
      const last = app.Domain.getLastFedInfoForItem(item)?.scoops ?? 0;
      if (last > 0 && Number.isInteger(last * 2) && draft.scoopGrams) {
        draft.scoop = true;
        if (draft.amount) draft.amount = String(last);
      }
    }
  }
  settlePortion(app, draft);
}
const categoryOf = (mode: FeedMode): Category => mode === 'supplement' ? 'supp' : mode === 'medication' ? 'med' : 'dry';
function chooseNothing(app: LegacyApp, draft: FeedDraft, mode: FeedMode): void {
  chooseItem(app, draft, '');
  draft.category = categoryOf(mode);
  draft.brand = draft.name = draft.amount = '';
}

export function changeBatch(app: LegacyApp, draft: FeedDraft, itemId: string): void {
  const mode = feedMode(draft), previous = draft.itemId;
  const item = app.state.items.find(batch => batch.id === itemId && fitsMode(app, batch, mode));
  const homemade = mode === 'food' && itemId === homemadeId;
  if (!previous && item && draft.manual) {
    const { category, brand, name, amount, manualFlavor, rating, ratingChosen } = draft;
    draft.manualEntries[mode] = { category, brand, name, amount, manualFlavor, rating, ratingChosen };
  }
  draft.manual = !item;
  if (homemade) {
    chooseNothing(app, draft, mode);
    draft.category = 'can';
    draft.deduct = false;
  } else if (!item && previous) {
    draft.deduct = false;
    chooseNothing(app, draft, mode);
    Object.assign(draft, draft.manualEntries[mode]);
  } else chooseItem(app, draft, item?.id ?? '');
  draft.homemade = homemade;
  if (item && item.id !== previous && (mode === 'medication' || mode === 'supplement') && !draft.editId) draft.deduct = true;
  settleKind(app, draft);
  if (mode === 'food') settlePortion(app, draft, true);
}
export function backToStock(app: LegacyApp, draft: FeedDraft): void {
  draft.manual = draft.homemade = draft.ratingChosen = false;
  draft.manualEntries = {};
  chooseNothing(app, draft, feedMode(draft));
  draft.manualFlavor = draft.rating = '';
  settleKind(app, draft);
}

// ---- 记录类型和日期 ----

export function setReminder(draft: FeedDraft, days: number | undefined): void {
  draft.extraReminder = days || 0;
  draft.reminder = String(days || 0);
}

/** 换了餐次、类型或商品后，整张表单对齐一次。 */
export function settleKind(app: LegacyApp, draft: FeedDraft): void {
  const mode = feedMode(draft), linked = chosenItem(app, draft);
  if (!draft.locked && draft.itemId && !(linked && fitsMode(app, linked, mode))) chooseNothing(app, draft, mode);
  const care = draft.slot === 'care';
  if (!care) draft.lastFoodSlot = draft.slot;
  else draft.homemade = false;
  if (care && !draft.care) {
    draft.foodDeduct = draft.deduct;
    draft.deduct = Boolean(draft.itemId && chosenItem(app, draft) && !draft.editId);
  } else if (!care && draft.care) {
    draft.deduct = draft.foodDeduct;
    if (draft.reminder === 'custom') setReminder(draft, 0);
  }
  draft.care = care;
  settlePortion(app, draft);
  settleDate(app, draft);
}

/** 归属日期跟着喂食时间走：凌晨 2 点前算前一天。用户自己选过就不动，除非时间换到了另一天。 */
export function settleDate(app: LegacyApp, draft: FeedDraft): void {
  const { Utils } = app, care = draft.slot === 'care';
  const day = Utils.normalizeFeedingDateTime(draft.time).slice(0, 10);
  if (!care && day && draft.timeDate && day !== draft.timeDate) {
    draft.dateChosen = false;
    draft.date = Utils.getFeedingDateFromTime(draft.time);
  }
  if (!draft.editId && !draft.dateChosen) draft.date = care ? draft.careDate : Utils.getFeedingDateFromTime(draft.time) || draft.defaultDate;
  if (day) draft.timeDate = day;
  draft.choosingDate = false;
}

/** 换餐次。返回 false 表示这条记录不能换类型。 */
export function changeSlot(app: LegacyApp, draft: FeedDraft, slot: string): boolean {
  const typeChanged = (draft.slot === 'care') !== (slot === 'care');
  if (typeChanged && draft.locked) return false;
  draft.slotChosen = true;
  if (typeChanged) draft.reminder = '0';
  draft.slot = slot;
  if (typeChanged && !chosenItem(app, draft)) draft.category = slot !== 'care' ? 'dry' : draft.careType === 'supplement' ? 'supp' : 'med';
  settleKind(app, draft);
  return true;
}

function useProjects(app: LegacyApp, draft: FeedDraft, log?: LegacyLog): void {
  const known = Object.keys(app.NURSING_PROJECTS), projects = log?.careProjects ?? [];
  draft.other = log?.careOther || projects.filter(project => !known.includes(project)).join('、');
  draft.projects = known.filter(project => project === otherProject ? draft.other : projects.includes(project));
}

/** 用药、营养品、护理之间切换：重新填。返回 false 表示这条记录不能换类型。 */
export function changeCareType(app: LegacyApp, draft: FeedDraft, type: CareType): boolean {
  if (draft.careType === type) return true;
  if (draft.locked && draft.editId) return false;
  if (draft.locked) draft.locked = draft.fixedProduct = false;
  draft.careErrors[draft.careType] = draft.amountError;
  draft.careType = type;
  draft.manualEntries = {};
  draft.reminderChosen = draft.manual = false;
  chooseItem(app, draft, '');
  draft.category = type === 'supplement' ? 'supp' : 'med';
  draft.search = draft.brand = draft.name = draft.amount = draft.manualFlavor = draft.outcome = draft.customDays = '';
  setReminder(draft, 0);
  useProjects(app, draft);
  settleKind(app, draft);
  draft.amountInvalid = draft.amountError = draft.careErrors[type] ?? '';
  return true;
}

/** 几个护理项目里最短的建议间隔；没有就是 0。 */
export function suggestedReminder(app: LegacyApp, draft: FeedDraft): number {
  if (!draft.care || draft.careType !== 'nursing') return 0;
  const days = draft.projects.map(project => app.NURSING_REMINDER_DAYS[project] ?? 0).filter(value => value > 0);
  return days.length ? Math.min(...days) : 0;
}

// ---- 份量 ----

/** 用户自己写了份量。 */
export function chooseNoPortion(draft: FeedDraft): void {
  draft.portionChoice = '';
  draft.automatic = false;
}
export function choosePortion(app: LegacyApp, draft: FeedDraft, chip: { key: string; portion: string; fraction: number | null }): string {
  const item = chosenItem(app, draft), previous = draft.amount;
  let message = '';
  draft.automatic = false;
  draft.portionChoice = chip.key;
  if (inScoops(draft, item)) draft.amount = String(numberOf(chip.portion.replace(/勺$/, '')));
  else if (item && inGrams(app, draft, item)) {
    // 「上次」是按罐记的，按每件净含量换算
    draft.amount = /^\d+g$/.test(chip.portion) ? chip.portion.slice(0, -1) : gramsOf(app, draft, chip.portion, item);
    message = limitGrams(app, draft, item);
  } else if (chip.fraction !== null && item && (draft.care || item.category === 'can')) draft.amount = withGrams(app, chip.portion, chip.fraction, item);
  else draft.amount = chip.portion;
  settlePortion(app, draft, draft.amount !== previous);
  return message;
}

/** 在「罐」和「克」之间换算份量。 */
export function switchUnit(app: LegacyApp, draft: FeedDraft, grams: boolean): string {
  const item = chosenItem(app, draft);
  if (!canUseGrams(app, draft, item) || inGrams(app, draft, item) === grams) return '';
  const { value } = normalizeAmount(app, draft.amount, item, defaultUnit(app, draft, item));
  const portion = value ? parsePortion(app, value, item) : null, fraction = portion?.valid ? portion.fraction! : 0;
  rememberGrams(grams);
  draft.portionChoice = '';
  draft.automatic = false;
  if (fraction > 0) draft.amount = grams ? String(Math.max(1, Math.round(fraction * unitGrams(app, item)))) : canPortion(app, fraction, item);
  else if (grams) draft.amount = draft.amount.replace(/\D/g, '');
  const message = grams ? limitGrams(app, draft, item) : '';
  settlePortion(app, draft, true);
  return message;
}

/** 在「勺」和「克」之间换算份量。 */
export function switchScoops(app: LegacyApp, draft: FeedDraft, on: boolean): void {
  const item = chosenItem(app, draft);
  if (!canUseScoops(draft, item) || draft.scoop === on) return;
  const { value } = amountInUse(app, draft, item), fraction = value ? parsePortion(app, value, item).fraction ?? 0 : 0;
  const grams = /^[\d.]+g$/.test(value) ? parseFloat(value) : fraction * unitGrams(app, item), size = Number(draft.scoopGrams);
  draft.scoop = on;
  draft.portionChoice = '';
  draft.automatic = false;
  // 换成勺时取最近的半勺
  if (on) draft.amount = String(grams > 0 && size > 0 ? Math.max(0.5, Math.round(grams / size * 2) / 2) : 1);
  else draft.amount = value;
  settlePortion(app, draft, true);
}

// ---- 打开 ----

function blankDraft(app: LegacyApp): FeedDraft {
  return {
    editId: '', itemId: '', slot: '', slotChosen: false, lastFoodSlot: '', careType: 'medication', care: false, locked: false, fixedProduct: false,
    fromDaily: false, manual: false, homemade: false, dateChosen: false, timeChosen: false, careDate: '', defaultDate: '', timeDate: '', choosingDate: false,
    reminderSourceId: '', reminderChosen: false, extraReminder: 0, rating: '', ratingChosen: false, oldFlavor: null, portionChoice: '', automatic: false, scoop: false, scoopGrams: '', usageModeChosen: false,
    needsUnit: false, recorded: null, countedAmount: '', amountError: '', amountInvalid: '', amountLong: false, deductRefused: false, backdated: false, deductOff: false,
    openKey: '', rollover: false, foodDeduct: false, manualEntries: {}, careErrors: {}, typeMenu: false,
    time: '', date: app.Utils.getTodayStr(), brand: '', name: '', category: 'dry', manualFlavor: '', flavorId: '', amount: '', search: '', note: '', outcome: '',
    usageMode: '', reminder: '0', customDays: '', other: '', projects: [], deduct: false, open: true
  };
}
const nowInMinutes = (app: LegacyApp) => app.Utils.getNowDateTimeStr().replace(' ', 'T');

export interface FeedStart { itemId?: string; date?: string; manual?: boolean; fixedProduct?: boolean; fromDaily?: boolean }

export function newFeedDraft(app: LegacyApp, { itemId, date, manual, fixedProduct, fromDaily }: FeedStart): FeedDraft {
  const { Utils, state, Domain } = app;
  const draft = blankDraft(app);
  draft.defaultDate = Utils.getFeedingDate();
  draft.time = nowInMinutes(app);
  draft.careDate = date || Utils.getTodayStr();
  // 补记以前的：日期用选中的那天，时间沿用现在的钟点
  draft.dateChosen = Boolean(date && date !== Utils.getLocalTodayStr() && date !== draft.defaultDate);
  if (draft.dateChosen) {
    const clock = draft.time.slice(11), early = Number(clock.slice(0, 2)) < app.FEEDING_DAY_START_HOUR;
    draft.time = (early ? Utils.shiftDaysFromDate(date!, 1) : date!) + 'T' + clock;
  }
  draft.timeDate = draft.time.slice(0, 10);
  draft.date = draft.dateChosen ? date! : Utils.getFeedingDateFromTime(draft.time);
  draft.slot = Utils.getCurrentMealSlot();
  Object.assign(draft, { fixedProduct: Boolean(fixedProduct), fromDaily: Boolean(fromDaily) });

  if (itemId) {
    const requested = state.items.find(item => item.id === itemId);
    if (requested && !app.isFoodCategory(requested.category)) draft.slot = 'care';
    if (requested?.category === 'supp') draft.careType = 'supplement';
    chooseItem(app, draft, itemId);
  } else {
    // 默认选上次喂的那批
    const batches = selectableBatches(app, 'food');
    const [last] = state.logs.filter(log => batches.some(batch => batch.id === log.itemId) && !Domain.getCareType(log))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.time || '').localeCompare(String(a.time || '')));
    const first = manual ? undefined : batches.find(batch => batch.id === last?.itemId) ?? batches[0];
    if (first) chooseItem(app, draft, first.id);
    else {
      draft.manual = true;
      draft.amount = manual ? '' : '40g';
      settlePortion(app, draft);
    }
  }
  draft.locked = Boolean(fixedProduct && draft.itemId);
  settleKind(app, draft);
  if (!draft.care) settlePortion(app, draft, true);
  return draft;
}

/** 从提醒打开：照上次的再记一次。 */
export function reminderDraft(app: LegacyApp, log: LegacyLog): FeedDraft {
  const { Utils } = app;
  const item = app.state.items.find(batch => batch.id === log.itemId), nursing = app.Domain.getCareType(log) === 'nursing';
  const draft = newFeedDraft(app, { itemId: !nursing && item ? item.id : '', date: Utils.getTodayStr(), manual: nursing || !item });
  if (nursing) {
    draft.careType = 'nursing';
    draft.reminderChosen = true;
    useProjects(app, draft, log);
  } else if (log.category === 'supp') draft.careType = 'supplement';
  draft.reminderSourceId = log.id;
  draft.category = log.category;
  draft.slot = 'care';
  if (!item) {
    draft.brand = log.brand;
    draft.name = log.name;
  }
  draft.amount = correctedAmount(app, log);
  setReminder(draft, log.reminderDays || Math.max(0, Utils.diffDaysBetween(log.date, log.nextDueDate ?? '') ?? 0));
  settleKind(app, draft);
  return draft;
}

export function editFeedDraft(app: LegacyApp, log: LegacyLog): FeedDraft {
  const { Utils, Domain } = app;
  const draft = blankDraft(app), food = app.isFoodCategory(log.category);
  const item = app.state.items.find(batch => batch.id === log.itemId);
  draft.time = Utils.normalizeFeedingDateTime(log.fedAt);
  Object.assign(draft, {
    editId: log.id, itemId: log.itemId || '', dateChosen: true, timeChosen: true, timeDate: draft.time.slice(0, 10), reminderChosen: true,
    manual: !log.itemId, homemade: log.unstocked === true && !log.itemId, manualFlavor: !log.flavorId ? log.flavorName || '' : '',
    careType: Domain.getCareType(log) === 'nursing' ? 'nursing' : log.category === 'supp' ? 'supplement' : 'medication',
    outcome: log.medicationOutcome || '', usageMode: log.medicationUsageMode || '', date: log.date || Utils.getTodayStr(),
    slot: item && !app.isFoodCategory(item.category) ? 'care' : Utils.normalizeMealSlot(log.mealSlot),
    // 扣过库存的记录始终属于原来那批
    locked: Boolean(log.deductedUnit || log.deductedFrac || log.flavorId),
    category: log.category || 'dry', brand: log.brand || '', name: log.name || '', amount: correctedAmount(app, log), note: log.note || '',
    rating: log.flavorPalatability || '', ratingChosen: true
  } satisfies Partial<FeedDraft>);
  if (log.flavorId) {
    draft.oldFlavor = { id: log.flavorId, name: log.flavorName || '' };
    draft.flavorId = log.flavorId;
  }
  useProjects(app, draft, log);
  const { value } = normalizeAmount(app, draft.amount, item, '');
  draft.needsUnit = food && !value;
  const unit = food ? value.replace(/^(?:半|[\d./]+)/, '') : '';
  // 千克不沿用：把「1kg」改成「50」多半是想写克
  if (unit && !/^(kg|千克)$/i.test(unit)) draft.recorded = { unit: /^(g|克)$/i.test(unit) ? 'g' : unit, itemId: draft.itemId };
  setReminder(draft, log.reminderDays);
  settleKind(app, draft);
  return draft;
}

/** 「回到今天」：时间和日期都换成现在的。 */
export function backToToday(app: LegacyApp, draft: FeedDraft): void {
  Object.assign(draft, { dateChosen: false, careDate: app.Utils.getTodayStr(), defaultDate: app.Utils.getFeedingDate(), time: nowInMinutes(app) });
  draft.timeDate = draft.time.slice(0, 10);
  settleKind(app, draft);
}
