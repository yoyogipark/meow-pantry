// 喂食餐单和库存、记录的对接：读写设置、挑哪一批、一次记好一顿、算目标。不碰页面。

import { tookStock } from '../actions/logs';
import type { FoodCategory } from '../core/forecast';
import {
  awayOn, closestPlan, dailyAverage, dayEntry, foodGrams, mealOn, mealSlots, noTargets, planCategories, planOn, planTargets, putDay, readBook, recentAverage, skipsOn, suggestPlans, targetsOn, withoutSkipped,
  type FedRow, type MealPlan, type PlanBook, type PlanFood, type PlanMeal, type PlanOption, type PlanSlot, type RowSlot, type Targets
} from '../core/meal-plan';
import { mealCategory } from './daily-view';
import { deduction, isSnack, newFeedDraft, selectableBatches, settleDate, settlePortion, useFlavor, type FeedDraft } from './feed-draft';
import { isUsageUnit, parsePortion, unitGrams, usageUnitOf, withGrams } from './feed-portion';
import { addFeed, checkFeed } from './feed-save';
import { correctedAmount, isFoodLog } from './feeding-amount';
import { runningOut } from './scoop';
import type { LegacyApp, LegacyFlavor, LegacyItem, LegacyLog } from './globals';

export const slotNames: Record<RowSlot, string> = { snack: '零食', breakfast: '早餐', lunch: '午餐', afternoon: '下午餐', dinner: '晚餐', late_night: '夜宵' };
/** 每个时段从几点开始，和 Utils.getCurrentMealSlot 一致。 */
export const slotStarts: Record<PlanSlot, number> = { breakfast: 2, lunch: 11, afternoon: 14, dinner: 18, late_night: 21 };

/**
 * 刚选好、还没写进数据的餐单。数据一改就必须马上保存，否则会触发只读保护；
 * 换餐单要先换画面、稍后再存，所以先放在这里。stored 变了（恢复备份、重新读取）就作废。
 */
let waiting: { book: PlanBook; stored: unknown } | null = null;
export function bookOf(app: LegacyApp): PlanBook {
  const { state } = app;
  if (waiting && waiting.stored !== state.settings.mealPlans) waiting = null;
  const book = waiting ? structuredClone(waiting.book) : readBook(state.settings.mealPlans);
  for (const food of book.snacks) if (food.unit === 'count') renameUnit(app, food);
  return book;
}
/** 商品的单位由「块」换成粒、根以后，餐单里也跟着写。 */
function renameUnit(app: LegacyApp, food: PlanFood): void {
  const same = app.state.items.filter(item => item.category === food.category && item.brand === food.brand && item.name === food.name);
  const item = same.find(item => Number(item.quantity) > 0) ?? same[0];
  if (isUsageUnit(app, item, food.countUnit)) food.countUnit = usageUnitOf(app, item);
}
export function holdBook({ state }: LegacyApp, book: PlanBook): void { waiting = { book, stored: state.settings.mealPlans }; }
/** 有没有还没写进数据的选择。 */
export const isHolding = (app: LegacyApp) => waiting?.stored === app.state.settings.mealPlans && waiting !== null;
/** 写进数据；调用的地方接着就要保存。 */
export function keepBook(app: LegacyApp, book: PlanBook): void {
  waiting = null;
  app.state.settings.mealPlans = book;
}

// ---- 已经喂过的 ----

/** 这条喂食算哪种口粮；零食、用药等是空字符串。 */
export const staple = (app: LegacyApp, log: LegacyLog): FoodCategory | '' => {
  // 零食即使记在早上，也不算喂过早餐
  const category = isFoodLog(app, log) ? mealCategory(app, log) : '';
  return (planCategories as readonly string[]).includes(category) ? category as FoodCategory : '';
};
/** 这一天每一顿喂过的口粮，先喂的在前。零食不算。 */
export function fedOn(app: LegacyApp, date: string): Map<PlanSlot, LegacyLog[]> {
  const fed = new Map<PlanSlot, LegacyLog[]>();
  for (const log of app.state.logs) {
    const slot = app.Utils.normalizeMealSlot(log.mealSlot) as PlanSlot;
    if (log.date === date && mealSlots.includes(slot) && staple(app, log)) fed.set(slot, [log, ...fed.get(slot) ?? []]);
  }
  for (const logs of fed.values()) logs.sort(latestFirst);
  return fed;
}
const latestFirst = (a: LegacyLog, b: LegacyLog) => String(b.fedAt || '').localeCompare(String(a.fedAt || ''));

/** 喂了几次：同一时间一起记的几样算一次；同一款记了两条，就是两次。 */
export function timesFed(logs: readonly LegacyLog[]): number {
  const byTime = new Map<string, Map<string, number>>();
  for (const { fedAt, brand, name } of logs) {
    const foods = byTime.get(fedAt || '') ?? new Map<string, number>(), key = JSON.stringify([brand, name]);
    byTime.set(fedAt || '', foods.set(key, (foods.get(key) ?? 0) + 1));
  }
  return Array.from(byTime.values()).reduce((sum, foods) => sum + Math.max(...foods.values()), 0);
}

/** 这一天给过的零食，最近的在前。不管记在哪个时段；多喂的正餐不算。 */
export const snacksOn = (app: LegacyApp, date: string): LegacyLog[] => app.state.logs.filter(log => log.date === date && isFoodLog(app, log) && mealCategory(app, log) === 'treat')
  .sort(latestFirst);

/** 下一顿的时段已经开始：这一顿是补记，时间要用户确认。 */
export function isLate(app: LegacyApp, slot: RowSlot, slots: readonly PlanSlot[]): boolean {
  return slot !== 'snack' && slots.some(other => slotStarts[other] > slotStarts[slot] && hasStarted(app, other));
}
/** 离这一顿开始还有 1 小时以上：多半是点错了，记之前先确认。 */
export function isEarly(app: LegacyApp, slot: RowSlot): boolean {
  if (slot === 'snack') return false;
  const now = new Date(), hour = now.getHours();
  return slotStarts[slot] * 60 - ((hour < app.FEEDING_DAY_START_HOUR ? hour + 24 : hour) * 60 + now.getMinutes()) > 60;
}
export function hasStarted(app: LegacyApp, slot: PlanSlot): boolean {
  const hour = new Date().getHours();
  return slotStarts[slot] <= (hour < app.FEEDING_DAY_START_HOUR ? hour + 24 : hour);
}

// ---- 挑哪一批 ----

export interface StockChoice {
  id: string;
  item: LegacyItem;
  flavor: LegacyFlavor | undefined;
  opened: boolean;
  /** 开着的这件还剩多少；没填余量时是 0。 */
  left: number;
  /** 还有几天到期或过保鲜期；没填日期是 Infinity。 */
  days: number;
  /** 接下来要吃的那件过期了：照样能喂，只是提醒。 */
  expired: '' | '已过期' | '开封的已过期';
}

/** 画一次画面要反复查同样的库存：这期间只算一遍。 */
type StockGroup = FoodCategory | 'snack';
let known: Map<StockGroup, StockChoice[]> | null = null;
export function withStock<Result>(run: () => Result): Result {
  if (known) return run();
  known = new Map();
  try { return run(); } finally { known = null; }
}
/** 正餐和零食各用各的批次：零食罐、零食冻干、冻干粉末和零食只能放进「零食」。 */
const mealBatches = (app: LegacyApp, group: StockGroup) => selectableBatches(app, 'food').filter(item => {
  const snack = isSnack(item) || !app.Utils.countsAsMeal(item);
  return group === 'snack' ? snack : item.category === group && !snack;
});

/** 这一类能喂的：开封的在前，其余按期限从早到晚。过期的也能喂，只是提醒：猫粮、冻干开封的那袋过期了仍接着吃，
    湿粮每次随便挑，所以过期的排到最后。 */
export function stockChoices(app: LegacyApp, category: StockGroup): StockChoice[] {
  const choices = known?.get(category) ?? findChoices(app, category);
  known?.set(category, choices);
  return choices;
}
function findChoices(app: LegacyApp, category: StockGroup): StockChoice[] {
  const { Domain } = app;
  return mealBatches(app, category).flatMap(item => {
    const entries = Domain.stockExpiryEntries(item), flavors = item.flavors?.length ? item.flavors.filter(flavor => Number(flavor.quantity) > 0) : [undefined];
    return flavors.flatMap((flavor): StockChoice[] => {
      const mine = entries.filter(entry => !flavor || entry.flavor?.id === flavor.id);
      if (!mine.length) return [];
      const { evaluation } = mine.find(entry => entry.opened) ?? mine[0]!;
      const opened = mine.some(entry => entry.opened), days = mine.map(({ opened: open, evaluation: { expDays, openRemaining } }) =>
        Math.min(expDays ?? Infinity, (open ? openRemaining : null) ?? Infinity));
      return [{ id: item.id + (flavor ? ':' + flavor.id : ''), item, flavor, opened, left: opened ? Number((flavor ?? item).openRemainFraction) || 0 : 0, days: Math.min(...days),
        expired: evaluation.status !== 'expired' ? '' : (evaluation.expDays ?? 0) < 0 ? '已过期' : '开封的已过期' }];
    });
  }).sort((a, b) => {
    const opened = Number(b.opened) - Number(a.opened), expired = Number(!!a.expired) - Number(!!b.expired), days = a.days === b.days ? 0 : a.days - b.days;
    // 都过期时，先挑过期不久的
    return (category === 'can' ? expired || opened : opened || expired) || (a.expired && b.expired ? -days : days);
  });
}
export const sameProduct = (food: Pick<PlanFood, 'brand' | 'name'>, item: { brand: string; name: string }) => food.brand === item.brand && food.name === item.name;
/** 这样食物能喂的库存。picked 是用户指定的那批，排在最前。 */
export function choicesFor(app: LegacyApp, food: PlanFood, picked = ''): StockChoice[] {
  const all = stockChoices(app, food.snack || food.category === 'treat' ? 'snack' : food.category), chosen = all.find(choice => choice.id === picked);
  const usual = all.filter(choice => choice !== chosen && (food.name ? choice.item.category === food.category && sameProduct(food, choice.item) : food.category === 'can'));
  return chosen ? [chosen, ...usual] : usual;
}
/** 这样食物为什么没有能喂的库存。 */
export function whyMissing(app: LegacyApp, food: PlanFood): string {
  if (!food.name) return food.category === 'can' ? '没有能喂的库存了' : '还没选哪一款';
  const mine = app.state.items.filter(item => item.category === food.category && item.quantity > 0 && sameProduct(food, item));
  return !food.snack && mine.length && mine.every(isSnack) ? '这是零食，不算正餐' : '吃完了';
}
export const choiceName = ({ item, flavor }: StockChoice) => item.name + (flavor ? ' · ' + flavor.name : '');

// ---- 份量 ----

export const pieceText = ({ Utils }: LegacyApp, amount: number, unit: string) => (amount === 0.5 ? '半' : Utils.formatPortionNumber(amount)) + unit;
/** 按件喂时跟着会挑中的那批写：罐、杯、包。 */
const pieceUnitOf = (app: LegacyApp, food: PlanFood) => food.unit === 'piece' && choicesFor(app, food)[0]?.item.unit || '罐';
/** 「25克」「2勺」「半罐」。 */
export const amountText = (app: LegacyApp, food: PlanFood, pieceUnit = pieceUnitOf(app, food)) =>
  food.unit === 'piece' ? pieceText(app, food.amount, pieceUnit) : food.unit === 'count' ? pieceText(app, food.amount, food.countUnit!) : app.Utils.formatQuantity(food.amount, food.unit === 'g' ? '克' : '勺');
/** 「猫粮 25克」「湿粮 半罐」。 */
export const foodText = (app: LegacyApp, food: PlanFood, pieceUnit?: string) => `${app.CATEGORIES[food.category].label} ${amountText(app, food, pieceUnit)}`;

/** 新选的零食先放多少：按块、粒喂的放 1 块，其他照记录弹窗的默认份量。 */
export function snackFood(app: LegacyApp, item: LegacyItem): PlanFood {
  const countUnit = usageUnitOf(app, item), base = { category: item.category as PlanFood['category'], brand: item.brand, name: item.name, scoopGrams: 0, notes: [], snack: true as const };
  if (countUnit && countUnit !== item.unit && !/^(g|克|ml|毫升)$/i.test(countUnit)) return { ...base, amount: 1, unit: 'count', countUnit };
  const [, number = '', unit = ''] = /^(半|\d+(?:\.\d+)?)\s*([^\d\s（(]*)/.exec(newFeedDraft(app, { itemId: item.id, fromDaily: true }).amount) ?? [];
  const amount = number === '半' ? 0.5 : Number(number);
  return amount && unit === item.unit ? { ...base, amount, unit: 'piece' } : { ...base, amount: amount && /^(g|克)?$/i.test(unit) ? amount : 10, unit: 'g' };
}
/** 一件有多少：按克时是净含量，按块时是每件几块。不知道时是 0。 */
const sizeOf = (app: LegacyApp, food: PlanFood, item: LegacyItem) =>
  food.unit === 'piece' ? 1 : food.unit !== 'count' ? unitGrams(app, item) : isUsageUnit(app, item, food.countUnit) ? Number(item.feedUsagePerItem) || 0 : 0;

// ---- 一次记好一顿 ----

export interface MealEntry { food: PlanFood; picked: string }
export interface RecordedMeal { logs: LegacyLog[]; /** 有的份量换算不了，只记了喂食。 */ undeducted: boolean; /** 用到了过期的。 */ expired: boolean; undo(): boolean }
/** 补记过去的某一天：不写几点喂的。auto：是程序补的，不是用户自己选的。 */
export interface PastDay { date: string; auto: boolean }
/** empty：按勺喂、算着开着的那袋该空了时，finish 是真的吃完了，keep 是还有剩、先不扣。 */
export interface RecordOptions { past?: PastDay; empty?: 'finish' | 'keep' }
let pastCount = 0;

function draftFor(app: LegacyApp, slot: RowSlot, food: PlanFood, choice: StockChoice, amount: string, time: string, past?: PastDay): FeedDraft {
  const draft = newFeedDraft(app, { itemId: choice.item.id, fromDaily: true });
  if (choice.flavor) {
    draft.flavorId = choice.flavor.id;
    useFlavor(app, draft);
  }
  Object.assign(draft, { slot, slotChosen: true, lastFoodSlot: slot, amount, scoop: false, automatic: false, deduct: true, note: food.notes.join('、') });
  if (time) draft.time = time;
  if (past) Object.assign(draft, { time: '', timeDate: '', date: past.date, dateChosen: true });
  settleDate(app, draft);
  settlePortion(app, draft);
  return draft;
}

/** 这批里这次扣多少：一次最多一件，开着的不够又没有新的时先吃完它。没有能扣的就是 null。 */
function nextPortion(app: LegacyApp, slot: RowSlot, food: PlanFood, choice: StockChoice, rest: number, time: string, past?: PastDay): { draft: FeedDraft; used: number } | null {
  const { item, left } = choice, size = sizeOf(app, food, item), byPiece = food.unit === 'piece';
  const full = size ? Math.min(size, rest) : rest, remainder = left * size;
  for (const amount of remainder && remainder < full ? [full, remainder] : [full]) {
    const grams = Math.round(amount * 10) / 10, counted = Math.round(amount * 100) / 100;
    if (!byPiece && !(grams > 0)) continue;
    const draft = draftFor(app, slot, food, choice, byPiece ? withGrams(app, pieceText(app, amount, item.unit || '件'), amount, item) : food.unit === 'count' ? counted + food.countUnit! : grams + 'g', time, past);
    // 1/3 罐这类写不成小数的余量，按文字换算回来的为准
    const used = byPiece ? parsePortion(app, draft.amount, item).fraction || amount : amount;
    if (!deduction(app, draft).reason && draft.deduct) return { draft, used };
  }
  return null;
}

export const keep = ({ state }: LegacyApp) => structuredClone({ items: state.items, logs: state.logs, stockHistory: state.stockHistory });

/** 每样都从对应的库存里扣。有一样记不了，就全部不记。 */
export function recordMeal(app: LegacyApp, slot: RowSlot, entries: readonly MealEntry[], time = '', { past, empty }: RecordOptions = {}): { problem: string } | RecordedMeal {
  const { state } = app, before = keep(app), ids: string[] = [];
  const openings = new Map<string, () => boolean>();
  let undeducted = false, expired = false;
  const add = (draft: FeedDraft, scoops = 0): string => {
    const feed = checkFeed(app, draft);
    if ('message' in feed) return feed.message;
    const result = addFeed(app, draft, feed);
    if (result.problem !== undefined) return result.problem;
    if (result.blocked) return '这样食物暂时记不了，请用「＋」单独记录';
    // 餐单说好了一次记好：正好吃完一件时直接核销，不再单独问
    result.finished?.finish();
    // 编号里的时间是补记的时间，不是喂的时间：换一种编号，免得被当成几点记的
    if (past) Object.assign(result.log, { id: `log_past_${Date.now()}_${++pastCount}`, auto: past.auto });
    if (scoops) result.log.scoops = Math.round(scoops * 100) / 100;
    if (result.undoOpening) openings.set(result.log.id, result.undoOpening);
    ids.push(result.log.id);
    return '';
  };
  const addFood = ({ food, picked }: MealEntry): string => {
    let rest = food.unit === 'scoop' ? food.amount * food.scoopGrams : food.amount;
    const out = empty && runningOut(app, { food, picked });
    if (out) {
      // 整顿都算在这一袋上，不碰新的
      const { choice } = out, left = nextPortion(app, slot, food, choice, choice.left * unitGrams(app, choice.item), time, past), grams = Math.round(rest * 10) / 10 + 'g';
      expired ||= !!choice.expired;
      const draft = empty === 'finish' && left ? left.draft : draftFor(app, slot, food, choice, grams, time, past);
      if (empty === 'keep') draft.deduct = draft.open = false;
      const problem = add(draft, food.amount);
      if (!problem) state.logs.find(log => log.id === ids.at(-1))!.amount = grams;
      return problem;
    }
    for (let step = 0; rest > (food.unit === 'piece' || food.unit === 'count' ? 0.01 : 0.5) || !step; step++) {
      const choices = choicesFor(app, food, picked);
      if (!choices.length || step > 20) return `${food.name || app.CATEGORIES[food.category].label}的库存不够，请点「有变化」调整`;
      let portion: ReturnType<typeof nextPortion> = null;
      let from = choices[0]!;
      for (from of choices) if ((portion = nextPortion(app, slot, food, from, rest, time, past))) break;
      if (!portion) {
        // 没填净含量，克数换算不了：照旧只记喂食
        const [choice] = choices;
        if (step || sizeOf(app, food, choice!.item)) return `${choiceName(choice!)}的库存不够，请点「有变化」调整`;
        const draft = draftFor(app, slot, food, choice!, Math.round(rest * 10) / 10 + (food.unit === 'count' ? food.countUnit! : 'g'), time, past);
        draft.deduct = draft.open = false;
        undeducted = true;
        expired ||= !!choice!.expired;
        return add(draft);
      }
      expired ||= !!from.expired;
      const problem = add(portion.draft, food.unit === 'scoop' ? portion.used / food.scoopGrams : 0);
      if (problem) return problem;
      rest -= portion.used;
    }
    return '';
  };
  for (const entry of entries) {
    const problem = addFood(entry);
    if (!problem) continue;
    Object.assign(state, before);
    return { problem };
  }
  return {
    logs: ids.map(id => state.logs.find(log => log.id === id)!), undeducted, expired,
    undo() {
      const saved = keep(app);
      for (const id of ids.slice().reverse()) {
        const log = state.logs.find(entry => entry.id === id);
        if (!log || !(tookStock(log) ? app.Domain.revertConsumedFromLog(log) : openings.get(id)?.() ?? true)) {
          Object.assign(state, saved);
          return false;
        }
        state.logs = state.logs.filter(entry => entry.id !== id);
      }
      return true;
    }
  };
}

// ---- 目标和每天吃多少 ----

/** 一罐多重：喂过的看那一条记录，没喂的看会挑中哪一批；没有库存时取在库湿粮的平均。 */
function pieceGrams(app: LegacyApp, food: PlanFood, fed: readonly LegacyLog[] = []): number {
  const eaten = Number(fed.find(log => log.category === food.category)?.productUnitWeightGrams);
  if (eaten > 0) return eaten;
  const [choice] = choicesFor(app, food);
  if (choice && unitGrams(app, choice.item)) return unitGrams(app, choice.item);
  const weights = app.state.items.filter(item => item.category === food.category && app.Utils.countsAsMeal(item)).map(item => unitGrams(app, item)).filter(weight => weight > 0);
  return weights.length ? weights.reduce((sum, weight) => sum + weight, 0) / weights.length : 0;
}
export const targetsOfPlan = (app: LegacyApp, plan: MealPlan): Targets => planTargets(plan.meals, food => pieceGrams(app, food));

/** 今天要喂的几顿：现在这份餐单的，加上换之前已经喂过的；今天不喂的去掉，份量加到选好的那顿。 */
export function mealsToday(app: LegacyApp, book: PlanBook, today: string): PlanMeal[] {
  const fed = fedOn(app, today), plan = planOn(book, today);
  const meals = mealSlots.map(slot => fed.has(slot) ? mealOn(book, today, slot) : plan?.meals.find(meal => meal.slot === slot)).filter(meal => meal != null);
  return withoutSkipped(book, today, meals, Array.from(fed.keys()));
}
/** 今天不喂的几顿，只列现在这份餐单里有的。 */
export function skippedToday(app: LegacyApp, book: PlanBook, today: string): PlanSlot[] {
  const skips = skipsOn(book, today, Array.from(fedOn(app, today).keys())), plan = planOn(book, today);
  return mealSlots.filter(slot => skips[slot] !== undefined && plan?.meals.some(meal => meal.slot === slot));
}
/** 今天排了哪几顿，不喂的也算：用来看这一顿是不是过了时间。 */
export const slotsToday = (app: LegacyApp, book: PlanBook, today: string): PlanSlot[] => [...mealsToday(app, book, today).map(meal => meal.slot), ...skippedToday(app, book, today)];
/** 哪一顿已经多喂了，够抵不喂的这一顿（多出来的至少有一半）：出门前先多喂了的。 */
export function fedExtra(app: LegacyApp, book: PlanBook, today: string, slot: PlanSlot): PlanSlot | undefined {
  const fed = fedOn(app, today), meals = mealsToday(app, book, today), skipped = meals.find(meal => meal.slot === slot);
  const grams = (meal: PlanMeal) => meal.foods.filter(food => skipped!.foods.some(({ category }) => category === food.category)).reduce((sum, food) => sum + foodGrams(food, pieceGrams(app, food, fed.get(meal.slot))), 0);
  const need = skipped ? grams(skipped) : 0;
  if (!need) return undefined;
  return meals.filter(meal => {
    const eaten = (fed.get(meal.slot) ?? []).filter(log => skipped!.foods.some(({ category }) => category === staple(app, log))).reduce((sum, log) => sum + (app.UI.getFeedingAmount(log).grams ?? 0), 0);
    return eaten - grams(meal) >= need / 2;
  }).at(-1)?.slot;
}
/** 今天这份餐单里写明了是哪款的，连零食一起；没有餐单或出门中是 null。 */
export function foodsToday(app: LegacyApp, today: string): PlanFood[] | null {
  const book = bookOf(app), plan = planOn(book, today);
  return plan && !awayOn(book, today) ? [...plan.meals.flatMap(meal => meal.foods), ...book.snacks].filter(food => food.name) : null;
}
/** 今日餐单上的一格吃什么。 */
export const rowToday = (app: LegacyApp, book: PlanBook, today: string, slot: RowSlot): PlanFood[] | undefined =>
  slot === 'snack' ? book.snacks.length ? book.snacks : undefined : mealsToday(app, book, today).find(meal => meal.slot === slot)?.foods;
function liveTargets(app: LegacyApp, book: PlanBook, today: string): Targets {
  const fed = fedOn(app, today);
  // 临时换成了别的种类：那一顿不再算原来的目标
  const meals = mealsToday(app, book, today).filter(meal => {
    const logs = fed.get(meal.slot);
    return !logs || meal.foods.some(food => logs.some(log => log.category === food.category));
  });
  const targets = planTargets(meals, (food, slot) => pieceGrams(app, food, fed.get(slot))), current = planOn(book, today);
  // 中途换过餐单：现在这份里没有的种类，目标就等于已经喂的，没有比的意义
  for (const category of planCategories) if (!current?.meals.some(meal => meal.foods.some(food => food.category === category))) targets[category] = 0;
  return targets;
}

/** 合计和历史拿来比较的目标。没有餐单的日子用当时的每日喂食量。 */
export function dayTargets(app: LegacyApp, date: string): Partial<Record<FoodCategory, number>> {
  const book = bookOf(app), planned = targetsOn(book, date);
  if (awayOn(book, date)) return {};
  if (!planned) return app.Domain.feedGramsOn(app.state.settings, date);
  return book.enabled && date === app.Utils.getFeedingDate() ? liveTargets(app, book, date) : closestOn(app, book, date)?.targets ?? {};
}
/** 过去这一天和哪份餐单比；没有相符的是空字符串。 */
export const comparedPlan = (app: LegacyApp, date: string): string => {
  const closest = closestOn(app, bookOf(app), date);
  return closest ? closest.name || '餐单' : '';
};

/** 过去的日子按吃的来认是哪份：当天可能只是切过去看看。 */
function closestOn(app: LegacyApp, book: PlanBook, date: string): PlanOption | null {
  const eaten: Partial<Record<FoodCategory, number | null>> = {};
  for (const log of app.state.logs) {
    const category = log.date === date && staple(app, log);
    if (!category) continue;
    const { grams } = app.UI.getFeedingAmount(log), sum = eaten[category];
    eaten[category] = grams === null || sum === null ? null : (sum ?? 0) + grams;
  }
  return closestPlan(optionsOn(app, book, date), eaten);
}
function optionsOn(app: LegacyApp, book: PlanBook, date: string): PlanOption[] {
  const entry = dayEntry(book, date)!, selected = book.plans.find(plan => plan.id === entry.planId);
  if (entry.date === date && entry.options) return entry.options;
  // 当天存的目标可能漏了后来记的几顿：餐单没改过就按记录重算
  const known = book.enabled && selected && targetsOfPlan(app, selected);
  const same = known && planCategories.every(category => known[category] === entry.targets[category]);
  return [
    { name: selected?.name ?? '', targets: same ? liveTargets(app, book, date) : targetsOn(book, date)! },
    ...book.plans.filter(plan => plan !== selected).map(plan => ({ name: plan.name, targets: targetsOfPlan(app, plan) }))
  ];
}
/** 改餐单、停用餐单之前调用：把以前每一天能比的几份留下来，以后怎么改都不影响。 */
export function keepPastDays(app: LegacyApp, book: PlanBook): void {
  const today = app.Utils.getFeedingDate();
  for (const date of new Set(app.state.logs.filter(log => log.date < today && staple(app, log)).map(log => log.date))) {
    const entry = dayEntry(book, date);
    if (!entry?.planId || awayOn(book, date) || (entry.date === date && entry.options)) continue;
    const options = optionsOn(app, book, date);
    putDay(book, { ...entry.date === date ? entry : { planId: entry.planId, targets: entry.targets }, date, options });
  }
}
/** 这一天是不是按餐单比较。 */
export const plannedOn = (app: LegacyApp, date: string) => targetsOn(bookOf(app), date) !== null;
export const isAway = (app: LegacyApp, date: string) => awayOn(bookOf(app), date);

/** 今天的目标记下来，过后看历史时还能照当时的比。 */
export function rememberToday(app: LegacyApp, book: PlanBook): void {
  const today = app.Utils.getFeedingDate(), entry = dayEntry(book, today);
  if (!book.enabled || !entry) return;
  const targets = liveTargets(app, book, today);
  if (entry.date === today) entry.dayTargets = targets;
  else if (planCategories.some(category => targets[category] !== entry.targets[category])) putDay(book, { date: today, planId: entry.planId, targets: entry.targets, dayTargets: targets });
}

/** 预测库存用的每天克数。average：几份餐单，按最近实际吃的平均；guessed：没设每日量，按最近吃的估算的几类。 */
export function dailyRate(app: LegacyApp): { grams: Partial<Record<FoodCategory, number>>; planned: boolean; average: boolean; guessed: FoodCategory[] } {
  const book = bookOf(app), { eaten, unclear } = recentlyEaten(app, book);
  if (book.enabled) return { grams: dailyAverage(book.plans.map(plan => targetsOfPlan(app, plan)), eaten), planned: true, average: book.plans.length > 1, guessed: [] };
  const set = app.state.settings.dailyFeedGrams, recent = recentAverage(eaten);
  // 有份量换不成克的，算出来会偏少，天数就说长了：不估
  const guessed = planCategories.filter(category => !(Number(set[category]) > 0) && recent[category] > 0 && !unclear.has(category));
  return { grams: { ...set, ...Object.fromEntries(guessed.map(category => [category, recent[category]])) }, planned: false, average: false, guessed };
}
/** 最近 14 天每天吃了多少，今天和出门的日子不算。unclear：有份量换不成克的几类。 */
function recentlyEaten(app: LegacyApp, book: PlanBook): { eaten: Targets[]; unclear: Set<FoodCategory> } {
  const today = app.Utils.getFeedingDate(), from = app.Utils.shiftDaysFromDate(today, -14), eaten = new Map<string, Targets>(), unclear = new Set<FoodCategory>();
  for (const log of app.state.logs) {
    const category = log.date >= from && log.date < today && !awayOn(book, log.date) ? staple(app, log) : '';
    if (!category) continue;
    const day = eaten.get(log.date) ?? noTargets(), { grams } = app.UI.getFeedingAmount(log);
    if (grams === null) unclear.add(category);
    day[category] += grams ?? 0;
    eaten.set(log.date, day);
  }
  return { eaten: Array.from(eaten.values()), unclear };
}

// ---- 先填好 ----

/** 最近 7 天的记录，从新到旧；今天还没喂完，不算。 */
export function suggestion(app: LegacyApp): ReturnType<typeof suggestPlans> {
  const { Utils } = app, today = Utils.getFeedingDate(), from = Utils.shiftDaysFromDate(today, -7);
  const rows = app.state.logs.filter(log => log.date >= from && log.date < today && !isAway(app, log.date) && staple(app, log)).map((log): FedRow => {
    const amount = correctedAmount(app, log), product = app.Domain.resolveLogProduct(log, true);
    const counted = log.category === 'can' && !/(?:g|克|kg|千克)$/i.test(amount);
    const portion = counted ? parsePortion(app, amount, { unit: log.productUnit || product.unit }) : null;
    const { grams } = app.UI.getFeedingAmount(log), weight = Number(log.productUnitWeightGrams || product.unit_net_weight_g);
    // 按克记的湿粮正好是半罐、一罐时（差不到 1.5 克），也算按罐喂
    const quarters = log.category === 'can' && grams && weight > 0 ? Math.round(grams / weight * 4) / 4 : 0;
    const pieces = portion?.valid && portion.fraction ? portion.fraction : quarters && Math.abs(quarters * weight - grams!) < 1.5 ? quarters : null;
    return {
      date: log.date, slot: Utils.normalizeMealSlot(log.mealSlot), category: log.category, brand: log.brand, name: log.name,
      grams, pieces
    };
  });
  return suggestPlans(rows.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
