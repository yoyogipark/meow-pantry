// 保存一条记录：检查内容、找出要再确认的地方、扣库存和记开封。询问用户的部分在 feed-form.tsx。

import { tookStock } from '../actions/logs';
import { openItem } from '../actions/stock';
import type { FeedMode } from '../ui/feed/types';
import { setScoop, scoopOf } from '../core/meal-plan';
import type { FoodCategory } from '../core/forecast';
import { amountInUse, chosenFlavor, chosenItem, deduction, feedMode, inScoops, otherProject, portionInUse, scoopCount, type FeedDraft } from './feed-draft';
import type { FeedingChange, FeedingPlan, LegacyApp, LegacyItem, LegacyLog } from './globals';
import { amountLog } from './feed-view';
import { correctedAmount } from './feeding-amount';
import { bookOf, dayTargets, keepBook } from './meal-plan';

/** 检查通过、整理好的一条记录。 */
export interface CheckedFeed {
  mode: FeedMode;
  date: string;
  slot: string;
  fedAt: string;
  category: LegacyItem['category'];
  brand: string;
  name: string;
  amount: string;
  note: string;
  outcome: string | undefined;
  usageMode: string;
  reminderDays: number;
  nextDueDate: string;
  homemade: boolean;
  /** 从提醒打开时，沿用上次记录的形态。 */
  subtype: string | undefined;
}
/** target：定位到哪个输入框。amount：说明写在份量下面。 */
export interface FeedProblem { message: string; target?: string; amount?: boolean }

export function checkFeed(app: LegacyApp, draft: FeedDraft): FeedProblem | CheckedFeed {
  const { Utils, state } = app, { itemId, editId, reminder } = draft;
  const mode = feedMode(draft), food = mode === 'food', nursing = mode === 'nursing', careName = mode === 'supplement' ? '营养品' : '药品';
  const date = draft.date || Utils.getTodayStr(), slot = Utils.normalizeMealSlot(draft.slot), category = draft.category as CheckedFeed['category'];
  const brand = draft.brand.trim(), name = draft.name.trim(), homemade = food && draft.homemade;
  let amount = draft.amount.trim();
  const fedAt = food ? Utils.normalizeFeedingDateTime(draft.time) : '';
  if (food && draft.time && !fedAt) return { message: '请选择有效的实际喂食时间，或留空' };
  const usageMode = category === 'med' && (food || mode === 'medication') ? draft.usageMode : '';
  const reminderDays = reminder === 'custom' ? Number(draft.customDays) : parseInt(reminder, 10) || 0;
  if (reminder === 'custom' && !(Number.isInteger(reminderDays) && reminderDays >= 1 && reminderDays <= 3650)) return { message: '请输入 1 到 3650 天的提醒间隔' };
  const source = draft.reminderSourceId ? state.logs.find(log => log.id === draft.reminderSourceId && log.category === category &&
    (itemId ? itemId === log.itemId : brand === log.brand && name === log.name)) : undefined;
  const hadReminder = category === 'supp' && state.logs.some(log => log.id === editId && log.category === category && log.nextDueDate);
  const reminds = reminderDays > 0 && (category === 'med' || slot === 'care' || (category === 'supp' && source) || hadReminder);
  if (!Utils.normalizeDateStr(date)) return { message: '请选择有效的喂食日期' };
  const checked = {
    mode, date, slot, fedAt, category, brand, name, note: draft.note.trim(), outcome: food ? undefined : draft.outcome, usageMode, reminderDays,
    nextDueDate: reminds ? Utils.addShelfLife(date, reminderDays, 'days') : '', homemade, subtype: source?.subtype || undefined
  };

  if (nursing) {
    const previous = state.logs.find(log => log.id === editId);
    // 很早以前的护理记录没有项目，允许原样保存
    const oldEmpty = previous && app.Domain.getCareType(previous) === 'nursing' && !previous.careProjects?.length;
    return nursingProjects(draft).length || oldEmpty ? { ...checked, amount } : { message: '请选择至少一个护理项目' };
  }
  if ((food && !homemade && !brand) || !name || !amount) {
    return { message: !food ? `请填写${careName}名称和用量` : homemade ? '请填写食物名称和投喂份量' : '请填写品牌、品名和投喂份量' };
  }
  if (food) {
    const { value, error } = draft.needsUnit && draft.automatic ? { value: '', error: '请选择或输入投喂单位' } : amountInUse(app, { ...draft, care: false }, chosenItem(app, draft));
    if (error) return { message: error, target: 'feedAmountInput', amount: true };
    amount = value;
  }
  if (category === 'med' && !editId && !usageMode) return { message: '请选择用药方式', target: 'feedUsageModeChoices' };
  return { ...checked, amount };
}
const nursingProjects = ({ projects, other }: FeedDraft) => projects.map(project => project === otherProject ? other.trim() : project).filter(Boolean);

// ---- 再确认一次 ----

export interface FeedRisk { title: string; label: string; value: string; note: string }

/** 时间没到、刚记过一样的、比平时多很多、超过每日目标。 */
export function feedRisks(app: LegacyApp, draft: FeedDraft, feed: CheckedFeed): FeedRisk[] {
  const { Utils, Domain, state, UI } = app, { category, date, amount, fedAt, brand, name } = feed;
  const risks: FeedRisk[] = [];
  if (fedAt && fedAt > Utils.getNowDateTimeStr().replace(' ', 'T')) risks.push({ title: '喂食时间还没到', label: '喂食时间', value: fedAt.replace('T', ' '), note: '晚于现在' });
  if (draft.editId || feed.mode !== 'food') return risks;
  const isFood = (log: LegacyLog) => app.getCategoryGroup(log.category) === 'food' && !Domain.getCareType(log);
  const sameProduct = (log: LegacyLog) => isFood(log) && (draft.itemId && log.itemId ? draft.itemId === log.itemId
    : log.category === category && String(log.brand || '').trim() === brand && String(log.name || '').trim() === name);
  const gramsOf = (log: LegacyLog) => UI.getFeedingAmount(log).grams;
  const inGrams = (value: number) => Utils.formatQuantity(value, '克');

  const previous = state.logs.find(isFood), lastTime = Utils.normalizeFeedingDateTime(previous?.fedAt);
  if (previous && sameProduct(previous) && previous.amount === amount && fedAt && lastTime &&
      Math.abs(new Date(fedAt).getTime() - new Date(lastTime).getTime()) / 60000 <= app.FEED_DUPLICATE_WINDOW_MINUTES) {
    risks.push({ title: '好像已经记过了', label: '和上一条相同', value: amount, note: app.FEED_DUPLICATE_WINDOW_MINUTES + '分钟以内' });
  }
  const grams = gramsOf({ ...amountLog(app, amount, chosenItem(app, draft), category), itemId: draft.itemId, brand, name });
  if (grams === null) return risks;
  const recent = state.logs.filter(sameProduct).map(gramsOf).filter(value => value !== null).slice(0, app.FEED_RECENT_PORTION_SAMPLE_SIZE);
  const average = recent.reduce((sum, value) => sum + value, 0) / recent.length;
  if (recent.length && grams > average * app.FEED_RECENT_PORTION_LIMIT_MULTIPLIER) {
    risks.push({ title: '这次比平时多很多', label: '这次份量', value: inGrams(grams), note: '平时约 ' + inGrams(Math.round(average * 10) / 10) });
  }
  const target = Number((dayTargets(app, date) as Partial<Record<string, number>>)[category]);
  if (target > 0 && date === Utils.getFeedingDate()) {
    const total = grams + state.logs.filter(log => log.date === date && log.category === category && !Domain.getCareType(log)).reduce((sum, log) => sum + (gramsOf(log) ?? 0), 0);
    if (total > target) risks.push({ title: '会超过每日目标', label: `当天${app.CATEGORIES[category].label}总量`, value: inGrams(total), note: '目标 ' + inGrams(target) });
  }
  return risks;
}

// ---- 写入 ----

/** 返回 false：这条旧记录扣过库存，不能改成护理。 */
export function saveNursing(app: LegacyApp, draft: FeedDraft, feed: CheckedFeed): boolean {
  const previous = app.state.logs.find(log => log.id === draft.editId);
  if (previous && (previous.deductedUnit || previous.deductedFrac || previous.portionChange || previous.flavorChange)) return false;
  const log = {
    date: feed.date, mealSlot: 'care', careType: 'nursing', category: 'med' as const, careProjects: nursingProjects(draft),
    careOther: draft.projects.includes(otherProject) ? draft.other.trim() : '', itemId: '', brand: '', name: '', amount: '', note: feed.note,
    reminderDays: feed.reminderDays, nextDueDate: feed.nextDueDate
  };
  if (!previous) app.Domain.appendFeedingLog(log);
  else {
    Object.assign(previous, log, {
      medicationOutcome: undefined, subtype: undefined, flavorPalatability: undefined, unstocked: undefined, productSpec: undefined, productUnit: undefined, productUnitWeightGrams: undefined
    });
  }
  return true;
}

/** 编辑时换口味：原来扣的退回去，按现在的份量从新口味里扣。换不了时什么都不动，返回原因。 */
export function moveFlavor(app: LegacyApp, draft: FeedDraft, feed: CheckedFeed): { problem: string } | { problem?: undefined; moved: boolean } {
  const { Domain, state } = app, log = state.logs.find(entry => entry.id === draft.editId), item = chosenItem(app, draft), flavor = chosenFlavor(app, draft, item);
  if (!log?.flavorId || !item || !flavor || flavor.id === log.flavorId) return { moved: false };
  if (tookStock(log)) {
    const short = { problem: `「${flavor.name}」剩下的不够扣这次的份量` }, portion = portionInUse(app, draft, item, flavor);
    if (!portion.valid || Domain.planFeedingPortion(item, flavor, portion).error) return short;
    const before = structuredClone({ items: state.items, stockHistory: state.stockHistory });
    if (!Domain.revertConsumedFromLog({ ...log })) return { problem: `「${log.flavorName}」后来又喂过或改过` };
    const change = Domain.feedFlavor(item, flavor, portion.fraction, portion.finish, feed.date, false, false);
    if (!change) {
      Object.assign(state, before);
      return short;
    }
    Object.assign(log, { flavorChange: change, deductedUnit: change.units, deductedFrac: change.fraction, consumeHistoryId: change.units ? state.stockHistory[0]?.id : undefined });
  }
  Object.assign(log, { flavorId: flavor.id, flavorName: flavor.name });
  return { moved: true };
}
/** 只改口味的名字，库存由用户自己核对：这条记录不再和原来的扣减绑在一起，删除时也不会退错口味。 */
export function renameFlavor(app: LegacyApp, draft: FeedDraft): void {
  const log = app.state.logs.find(entry => entry.id === draft.editId), flavor = chosenFlavor(app, draft, chosenItem(app, draft));
  if (log && flavor) Object.assign(log, { flavorId: flavor.id, flavorName: flavor.name, flavorChange: undefined, deductedUnit: 0, deductedFrac: 0, consumeHistoryId: undefined });
}

/** 改旧记录：库存不动（换口味先用 moveFlavor）。返回份量是不是改了、但原来的扣减还留着。 */
export function updateFeed(app: LegacyApp, draft: FeedDraft, feed: CheckedFeed): boolean {
  const { Domain } = app;
  const log = app.state.logs.find(entry => entry.id === draft.editId);
  if (!log) return false;
  const deducted = Boolean(log.deductedUnit || log.deductedFrac), food = feed.mode === 'food';
  if (log.auto) log.auto = false;
  // 份量改过，就不再是原来那几勺
  const changed = correctedAmount(app, log) !== feed.amount;
  if (changed) delete log.scoops;
  const keepsDeduction = changed && Boolean(log.portionChange || log.flavorChange || deducted);
  log.date = feed.date;
  if (food && feed.fedAt) log.fedAt = feed.fedAt;
  else if (food) delete log.fedAt;
  log.mealSlot = feed.slot;
  log.careType = food ? undefined : 'medication';
  delete log.careProjects;
  delete log.careOther;
  if (!log.flavorId && !deducted && log.itemId !== draft.itemId) {
    // 换了一批商品：规格也换成那一批的
    log.itemId = draft.itemId;
    for (const key of ['productSpec', 'productUnit', 'productUnitWeightGrams', 'productFeedUsageUnit', 'productFeedUsagePerItem'] as const) delete log[key];
    const product = Domain.resolveLogProduct(log, true);
    Object.assign(log, { productSpec: product.spec, productUnit: product.unit, productUnitWeightGrams: product.unit_net_weight_g });
  }
  if (log.category !== feed.category) delete log.subtype;
  if (feed.homemade && !draft.itemId) log.unstocked = true;
  else delete log.unstocked;
  Object.assign(log, {
    category: feed.category, brand: feed.brand, name: feed.name, amount: feed.amount, note: feed.note, flavorPalatability: (food && draft.rating) || undefined,
    medicationOutcome: Domain.normalizeMedicationOutcome(feed.outcome), medicationUsageMode: feed.usageMode || undefined, reminderDays: feed.reminderDays, nextDueDate: feed.nextDueDate
  });
  Domain.updateMedicationUsageMode(log.itemId, log.consumeHistoryId || log.portionChange?.revision, feed.usageMode);
  return keepsDeduction;
}

/** 刚好用完一件：先保存记录，再问要不要核销。 */
export interface FinishedPack { item: LegacyItem; plan: FeedingPlan; finish(): boolean }
export type StockResult =
  | { problem: string; careOnly?: boolean }
  /** 不能保存，也不用说明。 */
  | { problem?: undefined; blocked: true }
  | { problem?: undefined; blocked?: undefined; log: LegacyLog; undoOpening: (() => boolean) | null; finished: FinishedPack | null };

/** 新记录：扣库存、记开封，再写进记录。 */
export function addFeed(app: LegacyApp, draft: FeedDraft, feed: CheckedFeed): StockResult {
  const { Domain, state } = app, { date, amount } = feed, food = feed.mode === 'food';
  let item: LegacyItem | undefined, change: FeedingChange | null = null, flavorChange: FeedingChange | null = null;
  let undoOpening: (() => boolean) | null = null, finishedPlan: FeedingPlan | null = null, beforeOpening: object | null = null;
  const flavor = chosenFlavor(app, draft, chosenItem(app, draft));

  if (draft.itemId) {
    item = chosenItem(app, draft);
    if (!item) return { problem: '库存批次已不存在，请重新选择' };
    if (item.flavors && !flavor) return { problem: '请选择实际喂食的口味' };
    const portion = portionInUse(app, draft, item, flavor), { opening, sealedOnly } = deduction(app, draft);
    if (!food && flavor && !portion.valid && !(draft.deduct && portion.finish)) return { problem: `请输入有效份量，例如「1${item.unit}」或「半${item.unit}」。` };
    const canOpen = opening.visible && !opening.problem, opens = canOpen && draft.open;
    if (draft.deduct) {
      const plan = !food && app.isFoodCategory(item.category) ? { error: '所选批次是食品。' } : Domain.planFeedingPortion(item, flavor, portion, { sealedOnly });
      if (plan.error) return { problem: plan.error, careOnly: !food };
      if (plan.rollover && canOpen && !draft.open) return { problem: '请先打开开封开关，再扣减库存' };
      if (!plan.rollover && opens && !flavor && !item.isOpened) {
        beforeOpening = { revision: item.portionRevision || '', opened: false, openedDate: '', fraction: 0 };
        openItem(app, item, date);
      } else if (!plan.rollover && opens && flavor) {
        beforeOpening = { revision: flavor.revision, openedDate: flavor.openedDate, fraction: flavor.openRemainFraction, sharedOpenedDate: item.isOpened ? item.openedDate : '' };
        if (!Domain.openFlavor(item, flavor, date)) return { problem: '无法记录开封，请先检查库存状态' };
      }
      if (flavor) {
        flavorChange = Domain.feedFlavor(item, flavor, portion.fraction, portion.finish, date, false, sealedOnly, plan);
        if (!flavorChange) return { blocked: true };
      } else if (!plan.after && !plan.rollover) finishedPlan = plan;
      else change = Domain.feedBatchPortion(item, plan, date, amount, feed.usageMode);
      const made = flavorChange ?? change;
      if (made && beforeOpening) made.before = beforeOpening;
    } else if (opens) {
      if (draft.rollover) return { problem: '请先开启库存扣减，用完旧余量后才能开新件' };
      undoOpening = openingUndo(app, item, flavor?.id);
      if (!(flavor ? Domain.openFlavor(item, flavor, date) : openItem(app, item, date))) return { problem: '无法记录开封，请先检查库存状态' };
    }
  } else if (!feed.homemade && draft.fromDaily && draft.manual) item = manualArchive(app, feed);

  const made = flavorChange ?? change;
  const log = Domain.appendFeedingLog({
    date, fedAt: feed.fedAt || undefined, mealSlot: feed.slot, itemId: item?.id ?? '', unstocked: feed.homemade, category: feed.category,
    subtype: feed.subtype || (item?.category === feed.category ? item.subtype : undefined), brand: feed.brand, name: feed.name, amount, note: feed.note,
    reminderDays: feed.reminderDays, nextDueDate: feed.nextDueDate, deductedUnit: made?.units ?? 0, deductedFrac: made?.fraction ?? 0,
    flavorId: flavor?.id, flavorName: flavor?.name ?? (!draft.itemId && draft.manual ? draft.manualFlavor.trim() : ''), flavorPalatability: food ? draft.rating : '',
    medicationOutcome: feed.outcome, medicationUsageMode: feed.usageMode, careType: food ? undefined : 'medication', flavorChange, portionChange: change,
    consumeHistoryId: made?.units ? state.stockHistory[0]?.id : undefined
  });
  if (item && inScoops(draft, item)) {
    log.scoops = scoopCount(draft);
    keepScoop(app, item, Number(draft.scoopGrams));
  }
  const finished: FinishedPack | null = finishedPlan && item ? {
    item, plan: finishedPlan,
    finish() {
      if (!state.items.includes(item!) || Number(item!.quantity) <= 0) return false;
      const done = Domain.feedBatchPortion(item!, finishedPlan!, date, amount, feed.usageMode);
      if (!done) return false;
      if (beforeOpening) done.before = beforeOpening;
      Object.assign(log, { deductedUnit: done.units, deductedFrac: done.fraction, portionChange: done, consumeHistoryId: done.units > 0 ? state.stockHistory[0]?.id : undefined });
      return true;
    }
  } : null;
  return { log, undoOpening, finished };
}

/** 一勺多重和餐单共用一处；没改就不写。 */
function keepScoop(app: LegacyApp, { category, brand = '', name = '' }: LegacyItem, grams: number): void {
  const book = bookOf(app), product = { category: category as FoodCategory, brand, name };
  if (scoopOf(book, product)?.grams === grams) return;
  setScoop(book, product, grams, false);
  keepBook(app, book);
}

/** 手填的商品留一份归档，下次能在统计里合在一起。 */
function manualArchive(app: LegacyApp, { category, name, brand }: CheckedFeed): LegacyItem {
  const { state, Domain } = app, stockBrand = brand || '未命名品牌';
  const same = state.items.filter(item => item.category === category && item.brand === stockBrand && item.name === name);
  const found = same.find(item => item.quantity > 0) ?? same[0];
  if (found) return found;
  const item = Domain.sanitizeItem({
    id: 'item_' + Date.now() + '_' + Math.floor(Math.random() * 1000000), category, brand: stockBrand, name, quantity: 0, manualFeedArchive: true, openDaysLimit: null
  });
  state.items.unshift(item);
  return item;
}

/** 只记了开封、没扣库存时，「撤销」要把开封状态退回去。 */
function openingUndo(app: LegacyApp, item: LegacyItem, flavorId: string | undefined): () => boolean {
  const { state } = app;
  const known = new Set(state.stockHistory.map(entry => entry.id)), flavor = item.flavors?.find(entry => entry.id === flavorId);
  const before = { isOpened: item.isOpened, openedDate: item.openedDate, openRemainFraction: item.openRemainFraction, portionRevision: item.portionRevision };
  const flavorBefore = flavor && { openedDate: flavor.openedDate, openRemainFraction: flavor.openRemainFraction, revision: flavor.revision };
  return () => {
    const current = state.items.find(entry => entry.id === item.id);
    if (!current) return false;
    Object.assign(current, before);
    if (flavorBefore) {
      const currentFlavor = current.flavors?.find(entry => entry.id === flavorId);
      if (!currentFlavor) return false;
      Object.assign(currentFlavor, flavorBefore);
    }
    state.stockHistory = state.stockHistory.filter(entry => known.has(entry.id) || entry.itemId !== current.id);
    return true;
  };
}
