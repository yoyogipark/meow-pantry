// 喂食餐单的规则：读取、每天用哪份、当天的目标克数、按最近的记录先填好。不碰页面和存储，也不自己取今天的日期。

import type { FoodCategory } from './forecast';

export const mealSlots = ['breakfast', 'lunch', 'afternoon', 'dinner', 'late_night'] as const;
export type PlanSlot = typeof mealSlots[number];
/** 今日餐单上的一格：几顿正餐，加上零食。 */
export type RowSlot = PlanSlot | 'snack';
export const planCategories = ['dry', 'can', 'freeze'] as const satisfies readonly FoodCategory[];
/** piece：按件（罐、盒、支）。count：按喂食单位（块、粒），只有零食用。 */
export type PlanUnit = 'g' | 'scoop' | 'piece' | 'count';
export type Targets = Record<FoodCategory, number>;

export interface PlanFood {
  /** 'treat' 只出现在零食里。 */
  category: FoodCategory | 'treat';
  /** 湿粮不写死是哪款时，品牌和品名都为空。 */
  brand: string;
  name: string;
  amount: number;
  unit: PlanUnit;
  /** 一勺约多少克。 */
  scoopGrams: number;
  /** 怎么喂：泡水、加水、加冻干末……只是备注，份量仍按干重。 */
  notes: string[];
  /** 零食：不算正餐目标，只从零食库存里挑。 */
  snack?: true;
  /** 按喂食单位时，单位叫什么（块、粒）。 */
  countUnit?: string;
}
export interface PlanMeal { slot: PlanSlot; foods: PlanFood[] }
export interface MealPlan { id: string; name: string; meals: PlanMeal[] }

/** 从这一天起用哪份餐单，到下一条为止。planId 为空表示停用。 */
export interface PlanDay {
  date: string;
  planId: string;
  targets: Targets;
  /** 中途换过餐单：已经喂过的几顿按原来那份算。只管这一天。 */
  slots?: Partial<Record<PlanSlot, string>>;
  /** 这一天不喂的几顿：份量加到哪里。只管这一天。 */
  skips?: Skips;
  /** 这一天实际的目标，例如开的罐头大小不同。只管这一天。 */
  dayTargets?: Targets;
  /** 改餐单之前留下的：这一天当时能选的几份和目标，选中的在最前。以后改餐单不影响这一天。 */
  options?: PlanOption[];
}
/** 不喂的份量加到哪一顿；写几顿就是平均分，空字符串是少吃一顿。 */
export type SkipTo = PlanSlot | '' | readonly PlanSlot[];
export type Skips = Partial<Record<PlanSlot, SkipTo>>;
/** 拿来和这一天吃的比较的一份餐单。 */
export interface PlanOption { name: string; targets: Targets }
/** home：在家，有人上门喂；carry：寄养，自己带粮；host：寄养，吃对方的。 */
export const tripPlaces = ['home', 'carry', 'host'] as const;
export type TripPlace = typeof tripPlaces[number];
/** 出门的日期，头尾都算。planId 是这几天按哪份餐单。 */
/** slots：回来那天已经在外面吃过的几顿，不用再记。 */
export interface Trip { from: string; to: string; place: TripPlace; planId: string; slots?: PlanSlot[] }
/** 喂养说明图上自己填的内容，下次接着用。visits：有人上门喂时一天来几次。 */
export interface Guide { notes: string; places: boolean; care: boolean; visits: 1 | 2 }
/** 没写死是哪款的罐头：等用户选那顿喂的是哪一罐。 */
export interface AskedCan { date: string; slot: PlanSlot; food: PlanFood }
/** 补过的一天。short：库存不够、没补上的几顿；plans：按哪几份餐单补的，记名字。 */
export interface FilledDay { date: string; slots: PlanSlot[]; short: PlanSlot[]; plans: string[] }
/** 照常喂不用记。from：从哪天开始补；done：已经补到哪天；news：还没告诉用户的。 */
export interface AutoFeed { from: string; done: string; asks: AskedCan[]; news: FilledDay[] }
/** 一款粮一勺多重，每份餐单共用。measured：吃完一袋算出来的；asked：算着该吃完时，用户说过几次还有剩。 */
export interface ProductScoop { category: PlanFood['category']; brand: string; name: string; grams: number; measured: boolean; asked?: { item: string; opened: string; times: number } }
/** snacks：每天给的零食，每份餐单共用。trip：定好还没回来的；trips：以前出过的门。 */
export interface PlanBook { version: 1; enabled: boolean; hintClosed: boolean; plans: MealPlan[]; days: PlanDay[]; snacks: PlanFood[]; trip: Trip | null; trips: Trip[]; guide?: Guide; auto?: AutoFeed; scoops: ProductScoop[] }

export const maxPlans = 5;
export const maxNameLength = 6;
export const soakNote = '泡水';
/** 「怎么喂？」里先列好的几种，也可以自己写。 */
export const usualNotes: readonly string[] = [soakNote, '加水', '加热', '加冻干末', '加益生菌'];
export const maxNoteLength = 8;
export const maxNotes = 6;
const maxDays = 3000;
const maxFoods = 8;
const maxTrips = 100;

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const isSlot = (value: unknown): value is PlanSlot => (mealSlots as readonly unknown[]).includes(value);
const isCategory = (value: unknown): value is FoodCategory => (planCategories as readonly unknown[]).includes(value);
const validDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
export const noTargets = (): Targets => ({ dry: 0, can: 0, freeze: 0 });

// ---- 读取 ----

/** 以前只有冻干能选泡水，存的是 soaked。 */
function readNotes({ category, notes, soaked }: Record<string, unknown>): string[] {
  if (!Array.isArray(notes)) return category === 'freeze' && soaked === true ? [soakNote] : [];
  return Array.from(new Set(notes.map(note => text(note).slice(0, maxNoteLength)))).filter(Boolean).slice(0, maxNotes);
}
function readFood(raw: unknown): PlanFood | null {
  if (!object(raw) || !isCategory(raw.category) || !positive(raw.amount)) return null;
  const wet = raw.category === 'can', scoopGrams = positive(raw.scoopGrams);
  const unit: PlanUnit = wet ? raw.unit === 'g' ? 'g' : 'piece' : raw.unit === 'scoop' && scoopGrams ? 'scoop' : 'g';
  return { category: raw.category, brand: text(raw.brand), name: text(raw.name), amount: positive(raw.amount), unit, scoopGrams, notes: readNotes(raw) };
}
function readSnack(raw: unknown): PlanFood | null {
  if (!object(raw) || !(isCategory(raw.category) && raw.category !== 'dry' || raw.category === 'treat') || !text(raw.name) || !positive(raw.amount)) return null;
  const countUnit = text(raw.countUnit).slice(0, 4), unit: PlanUnit = raw.unit === 'piece' ? 'piece' : raw.unit === 'count' && countUnit ? 'count' : 'g';
  return { category: raw.category, brand: text(raw.brand), name: text(raw.name), amount: positive(raw.amount), unit, scoopGrams: 0, notes: [], snack: true, ...countUnit && { countUnit } };
}
function readPlan(raw: unknown): MealPlan | null {
  if (!object(raw) || !text(raw.id) || !Array.isArray(raw.meals)) return null;
  const meals: PlanMeal[] = [];
  for (const meal of raw.meals) {
    if (!object(meal) || !isSlot(meal.slot) || !Array.isArray(meal.foods) || meals.some(known => known.slot === meal.slot)) continue;
    const foods = meal.foods.map(readFood).filter(food => food !== null).slice(0, maxFoods);
    if (foods.length) meals.push({ slot: meal.slot, foods });
  }
  return meals.length ? { id: text(raw.id), name: text(raw.name).slice(0, maxNameLength) || '餐单', meals: inOrder(meals) } : null;
}
function readTargets(raw: unknown): Targets {
  const targets = noTargets();
  if (object(raw)) for (const category of planCategories) targets[category] = positive(raw[category]);
  return targets;
}
function readDay(raw: unknown): PlanDay | null {
  if (!object(raw) || !validDate(raw.date)) return null;
  const day: PlanDay = { date: raw.date, planId: text(raw.planId), targets: readTargets(raw.targets) };
  if (object(raw.slots)) day.slots = Object.fromEntries(Object.entries(raw.slots).filter(([slot, id]) => isSlot(slot) && text(id))) as PlanDay['slots'];
  if (object(raw.skips)) {
    const skips = Object.fromEntries(Object.entries(raw.skips).filter(([slot, to]) => isSlot(slot) && (to === '' || (Array.isArray(to) && to.length ? to : [to]).every(other => isSlot(other) && other !== slot)))) as Skips;
    if (Object.keys(skips).length) day.skips = skips;
  }
  if (object(raw.dayTargets)) day.dayTargets = readTargets(raw.dayTargets);
  const options = Array.isArray(raw.options) ? raw.options.filter(object).slice(0, maxPlans + 1) : [];
  if (options.length) day.options = options.map(option => ({ name: text(option.name).slice(0, maxNameLength), targets: readTargets(option.targets) }));
  return day;
}
/** 当天出门、当天就回来：不算出门。以前会记成一整天出门（带着 slots），读的时候去掉。 */
const sameDayBack = (trip: Trip) => trip.from === trip.to && Boolean(trip.slots?.length);
function readTrip(raw: unknown): Trip | null {
  if (!object(raw) || !validDate(raw.from) || !validDate(raw.to) || raw.to < raw.from || !(tripPlaces as readonly unknown[]).includes(raw.place)) return null;
  const slots = Array.isArray(raw.slots) ? raw.slots.filter(isSlot) : [];
  return { from: raw.from, to: raw.to, place: raw.place as TripPlace, planId: text(raw.planId), ...slots.length && { slots } };
}
const readSlots = (raw: unknown) => Array.isArray(raw) ? mealSlots.filter(slot => raw.includes(slot)) : [];
function readAuto(raw: unknown): AutoFeed | null {
  if (!object(raw) || !validDate(raw.from) || !validDate(raw.done)) return null;
  const list = (value: unknown) => Array.isArray(value) ? value.filter(object).slice(-40) : [];
  return {
    from: raw.from, done: raw.done,
    asks: list(raw.asks).flatMap(({ date, slot, food }) => { const known = readFood(food); return known && validDate(date) && isSlot(slot) ? [{ date, slot, food: known }] : []; }),
    news: list(raw.news).flatMap(({ date, slots, short, plans }) => validDate(date) ? [{ date, slots: readSlots(slots), short: readSlots(short), plans: (Array.isArray(plans) ? plans : []).map(name => text(name).slice(0, maxNameLength)).filter(Boolean) }] : [])
  };
}
/** 设置里存的餐单。没有、看不懂或来自更新的版本时，当作没设置。 */
export function readBook(raw: unknown): PlanBook {
  const book: PlanBook = { version: 1, enabled: false, hintClosed: false, plans: [], days: [], snacks: [], trip: null, trips: [], scoops: [] };
  if (!object(raw) || raw.version !== 1) return book;
  book.hintClosed = raw.hintClosed === true;
  for (const plan of Array.isArray(raw.plans) ? raw.plans.map(readPlan) : []) {
    if (plan && book.plans.length < maxPlans && !book.plans.some(known => known.id === plan.id)) book.plans.push(plan);
  }
  const days = new Map((Array.isArray(raw.days) ? raw.days : []).map(readDay).filter(day => day !== null).map(day => [day.date, day]));
  book.days = Array.from(days.values()).sort((a, b) => a.date < b.date ? -1 : 1);
  book.snacks = (Array.isArray(raw.snacks) ? raw.snacks : []).map(readSnack).filter(food => food !== null).slice(0, maxFoods);
  book.enabled = raw.enabled === true && book.plans.length > 0;
  book.trip = book.enabled ? readTrip(raw.trip) : null;
  if (object(raw.guide)) book.guide = { notes: text(raw.guide.notes).slice(0, 300), places: raw.guide.places !== false, care: raw.guide.care !== false, visits: raw.guide.visits === 1 ? 1 : 2 };
  for (const scoop of Array.isArray(raw.scoops) ? raw.scoops : []) {
    if (!object(scoop) || !isCategory(scoop.category) || !positive(scoop.grams)) continue;
    const { category, asked } = scoop, product = { category, brand: text(scoop.brand), name: text(scoop.name) };
    if (scoopOf(book, product)) continue;
    book.scoops.push({
      ...product, grams: positive(scoop.grams), measured: scoop.measured === true,
      ...object(asked) && positive(asked.times) && { asked: { item: text(asked.item), opened: text(asked.opened), times: positive(asked.times) } }
    });
  }
  // 以前每一顿各写各的：以先写的为准，合成一处
  for (const food of book.plans.flatMap(plan => plan.meals).flatMap(meal => meal.foods)) if (food.unit === 'scoop') setScoop(book, food, scoopOf(book, food)?.grams ?? food.scoopGrams);
  const auto = readAuto(raw.auto);
  if (auto) book.auto = auto;
  book.trips = (Array.isArray(raw.trips) ? raw.trips : []).map(readTrip).filter(trip => trip !== null).filter(trip => !sameDayBack(trip)).slice(-maxTrips);
  return book;
}

type Product = Pick<PlanFood, 'category' | 'brand' | 'name'>;
const sameProduct = (a: Product, b: { category: string; brand: string; name: string }) => a.category === b.category && a.brand === b.brand && a.name === b.name;
export const scoopOf = (book: PlanBook, product: { category: string; brand: string; name: string }): ProductScoop | undefined => book.scoops.find(known => sameProduct(known, product));
/** 改一勺多重，每份餐单里的这款都跟着变。measured 不写就保持原样。 */
export function setScoop(book: PlanBook, { category, brand, name }: Product, grams: number, measured?: boolean): void {
  const known = scoopOf(book, { category, brand, name });
  if (known) Object.assign(known, { grams, measured: measured ?? known.measured });
  else book.scoops.push({ category, brand, name, grams, measured: measured ?? false });
  for (const food of book.plans.flatMap(plan => plan.meals).flatMap(meal => meal.foods)) if (food.unit === 'scoop' && sameProduct({ category, brand, name }, food)) food.scoopGrams = grams;
}

export const inOrder = (meals: PlanMeal[]) => meals.slice().sort((a, b) => mealSlots.indexOf(a.slot) - mealSlots.indexOf(b.slot));

// ---- 每天用哪份 ----

/** 这一天生效的一条：当天的，或者之前最近的。 */
export function dayEntry(book: PlanBook, date: string): PlanDay | null {
  let found: PlanDay | null = null;
  for (const day of book.days) if (day.date <= date) found = day;
  return found;
}
/** 默认接着用昨天那份。 */
export function planOn(book: PlanBook, date: string): MealPlan | null {
  if (!book.enabled) return null;
  const id = dayEntry(book, date)?.planId;
  return book.plans.find(plan => plan.id === id) ?? book.plans[0] ?? null;
}
/** 这一天这一顿按哪份算：中途换过餐单时，喂过的几顿仍按原来那份。 */
export function planFor(book: PlanBook, date: string, slot: PlanSlot): MealPlan | null {
  const entry = dayEntry(book, date);
  const kept = entry?.date === date ? book.plans.find(known => known.id === entry.slots?.[slot]) : undefined;
  return kept ?? planOn(book, date);
}
export const mealOn = (book: PlanBook, date: string, slot: PlanSlot): PlanMeal | null => planFor(book, date, slot)?.meals.find(meal => meal.slot === slot) ?? null;
/** 这一天不喂的几顿；后来还是喂了的不算。 */
export function skipsOn(book: PlanBook, date: string, fed: readonly PlanSlot[]): Skips {
  const entry = dayEntry(book, date);
  return entry?.date !== date ? {} : Object.fromEntries(Object.entries(entry.skips ?? {}).filter(([slot]) => !fed.includes(slot as PlanSlot))) as Skips;
}
/** 平均分时最小分到多少：1 克、半勺；按罐喂的不拆。 */
const splitStep = ({ unit }: PlanFood) => unit === 'g' ? 1 : unit === 'scoop' ? 0.5 : 0;
const splitUnits = (food: PlanFood) => splitStep(food) && Math.floor(food.amount / splitStep(food) + 0.001);
/** 能不能平均分成几份：罐头不分，每份都要分得到。 */
export const canSplit = (foods: readonly PlanFood[], count: number) => foods.every(food => food.category !== 'can' && splitUnits(food) >= count);
/** 平均分成几份，除不尽的多给前面的；不能拆的整份给第一顿。 */
export function splitFoods(foods: readonly PlanFood[], count: number): PlanFood[][] {
  return Array.from({ length: count }, (_, index) => foods.flatMap(food => {
    const step = splitStep(food), units = splitUnits(food);
    if (!step || count < 2) return index ? [] : [food];
    const amount = (Math.floor(units / count) + Number(index < units % count)) * step + (index ? 0 : food.amount - units * step);
    return amount > 0 ? [{ ...food, amount: Math.round(amount * 100) / 100 }] : [];
  }));
}
/** 去掉这一天不喂的几顿，份量加到选好的那顿上。那顿后来也不喂了，就接着往后加。 */
export function withoutSkipped(book: PlanBook, date: string, meals: readonly PlanMeal[], fed: readonly PlanSlot[]): PlanMeal[] {
  const skips = skipsOn(book, date, fed), skipped = mealSlots.filter(slot => skips[slot] !== undefined);
  if (!skipped.length) return meals.slice();
  /** 从 from 分出来的份量里，最后落到 goal 这顿的。 */
  const reach = (from: PlanSlot, foods: readonly PlanFood[], goal: PlanSlot, passed: readonly PlanSlot[] = []): PlanFood[] => {
    const to = skips[from]!, seen = [...passed, from];
    const next = (typeof to === 'string' ? to ? [to] : [] : to).filter(slot => !seen.includes(slot) && (skips[slot] !== undefined || meals.some(meal => meal.slot === slot)));
    const parts = splitFoods(foods, next.length);
    return next.flatMap((slot, index) => skips[slot] !== undefined ? reach(slot, parts[index]!, goal, seen) : slot === goal ? parts[index]! : []);
  };
  return meals.filter(meal => skips[meal.slot] === undefined).map(meal => {
    // 中途换过餐单时，加进来的份量和那一顿按同一份算
    const added = skipped.flatMap(slot => reach(slot, planFor(book, date, meal.slot)?.meals.find(known => known.slot === slot)?.foods ?? [], meal.slot));
    return added.length ? { slot: meal.slot, foods: addUp([meal, { slot: meal.slot, foods: added }], true) } : meal;
  });
}
/** 这一天这一顿不喂。to 是份量加到哪里；不写就是照常喂。 */
export function skipMeal(book: PlanBook, day: PlanDay, slot: PlanSlot, to?: SkipTo): void {
  const { skips: { [slot]: _, ...others } = {}, ...rest } = day, skips: Skips = to === undefined ? others : { ...others, [slot]: to };
  putDay(book, { ...rest, ...Object.keys(skips).length && { skips } });
}
export function putDay(book: PlanBook, day: PlanDay): void {
  book.days = [...book.days.filter(known => known.date !== day.date), day].sort((a, b) => a.date < b.date ? -1 : 1).slice(-maxDays);
}

// ---- 出门 ----

/** 这一天出门了：没逐顿记不算漏喂，也不算进平均。还没回来时，过了回家日期也算。 */
export const awayOn = (book: PlanBook, date: string): boolean =>
  (book.trip !== null && date >= book.trip.from) || book.trips.some(trip => date >= trip.from && date <= trip.to);

/** 回来那天，出门时已经吃过的几顿。 */
export const eatenAway = (book: PlanBook, date: string): readonly PlanSlot[] => book.trips.filter(trip => trip.to === date).flatMap(trip => trip.slots ?? []);

const sameFood = (a: PlanFood, b: PlanFood) => a.category === b.category && a.brand === b.brand && a.name === b.name && a.unit === b.unit && (a.unit !== 'scoop' || a.scoopGrams === b.scoopGrams);
/** 过去这一天，餐单里有、却没记的几顿。停用餐单的日子和出门的日子不算；回来那天只看回来以后的。 */
export function missedMeals(book: PlanBook, date: string, fed: readonly PlanSlot[]): PlanMeal[] {
  const outside = eatenAway(book, date);
  if (!dayEntry(book, date)?.planId || awayOn(book, date) && !outside.length) return [];
  return withoutSkipped(book, date, mealSlots.flatMap(slot => mealOn(book, date, slot) ?? []), fed).filter(({ slot }) => !fed.includes(slot) && !outside.includes(slot));
}

/** 几顿加起来，每样一共多少；按勺的换成克，scoops 时仍写几勺。 */
export function addUp(meals: readonly PlanMeal[], scoops = false): PlanFood[] {
  const totals: PlanFood[] = [];
  for (const food of meals.flatMap(meal => meal.foods)) {
    const plain: PlanFood = food.unit === 'scoop' && !scoops ? { ...food, amount: food.amount * food.scoopGrams, unit: 'g' } : { ...food };
    const known = totals.find(total => sameFood(total, plain));
    if (known) known.amount = Math.round((known.amount + plain.amount) * 100) / 100;
    else totals.push(plain);
  }
  return totals;
}

/** 有人上门喂，一天来不了那么多次：把几顿合到每次来喂。来两次时，中午以前的算早上那次。 */
export function byVisit(meals: readonly PlanMeal[], visits: 1 | 2): PlanMeal[] {
  const early = meals.filter(({ slot }) => slot === 'breakfast' || slot === 'lunch'), late = meals.filter(meal => !early.includes(meal));
  const groups: [PlanSlot, readonly PlanMeal[]][] = visits === 1 ? [['breakfast', meals]] : early.length && late.length ? [['breakfast', early], ['dinner', late]]
    // 几顿都在上午或都在晚上：一顿就一次，几顿就对半分
    : [['breakfast', meals.slice(0, Math.ceil(meals.length / 2))], ['dinner', meals.slice(Math.ceil(meals.length / 2))]];
  return groups.filter(([, group]) => group.length).map(([slot, group]) => ({
    slot, foods: addUp(group, true).map(food => ({ ...food, notes: Array.from(new Set(group.flatMap(meal => meal.foods).filter(other => sameFood(other, food)).flatMap(other => other.notes))) }))
  }));
}

// ---- 目标 ----

export const foodGrams = (food: PlanFood, pieceGrams: number) =>
  food.unit === 'g' ? food.amount : food.unit === 'scoop' ? food.amount * food.scoopGrams : food.amount * pieceGrams;

/** 一天合计多少克。pieceGrams 给出一罐多重；不知道时按 0。 */
export function planTargets(meals: readonly PlanMeal[], pieceGrams: (food: PlanFood, slot: PlanSlot) => number): Targets {
  const targets = noTargets();
  for (const meal of meals) for (const food of meal.foods) if (food.category !== 'treat' && !food.snack) targets[food.category] += foodGrams(food, pieceGrams(food, meal.slot));
  for (const category of planCategories) targets[category] = Math.round(targets[category] * 10) / 10;
  return targets;
}
/** 过去某天的目标。没有餐单、已停用时是 null，照旧和每日喂食量比。 */
export function targetsOn(book: PlanBook, date: string): Targets | null {
  const entry = dayEntry(book, date);
  if (!entry?.planId) return null;
  return entry.date === date && entry.dayTargets ? entry.dayTargets : entry.targets;
}

/** 过去这一天吃的最像哪一份：每样差多少加起来最少的。一样像时用排在前面的（当天选中的）；吃的几样哪份都没有时是 null。
 *  eaten 只写吃过的种类，克数不明时是 null。 */
export function closestPlan(options: readonly PlanOption[], eaten: Partial<Record<FoodCategory, number | null>>): PlanOption | null {
  const fed = planCategories.filter(category => eaten[category] !== undefined);
  if (!fed.length) return options[0] ?? null;
  let closest: PlanOption | null = null, least = Infinity;
  for (const option of options) {
    if (!fed.some(category => option.targets[category] > 0)) continue;
    const apart = planCategories.reduce((sum, category) => {
      const target = option.targets[category], grams = eaten[category];
      if (grams === null) return sum + (target > 0 ? 0 : 1);
      const most = Math.max(target, grams ?? 0);
      return most > 0 ? sum + Math.abs(target - (grams ?? 0)) / most : sum;
    }, 0);
    if (apart < least - 1e-9) { closest = option; least = apart; }
  }
  return closest;
}

// ---- 每天大约吃多少 ----

/** 只有一份餐单就按它算；有几份时按最近实际吃的平均，记录不到 3 天就取几份餐单的平均。eaten 每天一条。 */
export const dailyAverage = (plans: readonly Targets[], eaten: readonly Targets[]): Targets =>
  averageOf(plans.length > 1 && eaten.length >= fewestDays ? eaten : plans);
/** 没设每日量时，按最近实际吃的估算；记录不到 3 天就不估，全是 0。 */
export const recentAverage = (eaten: readonly Targets[]): Targets => averageOf(eaten.length >= fewestDays ? eaten : []);
const fewestDays = 3;
function averageOf(rows: readonly Targets[]): Targets {
  const average = noTargets();
  if (rows.length) for (const category of planCategories) average[category] = Math.round(rows.reduce((sum, row) => sum + row[category], 0) / rows.length * 10) / 10;
  return average;
}

// ---- 按最近的记录先填好 ----

/** 一条喂食记录。湿粮按罐记的写 pieces，按克记的写 grams。 */
export interface FedRow { date: string; slot: string; category: string; brand: string; name: string; grams: number | null; pieces: number | null }
type DayKind = FoodCategory | 'mixed';
export const kindNames: Record<DayKind, string> = { dry: '猫粮', can: '罐头', freeze: '冻干', mixed: '混合' };
export const dayKinds = Object.keys(kindNames) as DayKind[];

function median(values: number[]): number {
  const sorted = values.slice().sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}
function groupBy<Row, Key>(rows: readonly Row[], keyOf: (row: Row) => Key): Map<Key, Row[]> {
  const groups = new Map<Key, Row[]>();
  for (const row of rows) groups.set(keyOf(row), [...groups.get(keyOf(row)) ?? [], row]);
  return groups;
}
/** 一半以上的日子都有。 */
const usual = (count: number, days: number) => count * 2 >= days;

function usualFood(category: FoodCategory, rows: FedRow[]): PlanFood | null {
  const perDay = Array.from(groupBy(rows, row => row.date).values());
  const byPiece = category === 'can' && rows.filter(row => row.pieces).length * 2 >= rows.length;
  const amounts = perDay.map(day => day.reduce((sum, row) => sum + ((byPiece ? row.pieces : row.grams) ?? 0), 0)).filter(amount => amount > 0);
  if (!amounts.length) return null;
  const amount = byPiece ? Math.max(0.25, Math.round(median(amounts) * 4) / 4) : Math.max(1, Math.round(median(amounts)));
  // 新的记录在前：次数一样时取最近的那款
  const [product] = Array.from(groupBy(rows, row => row.brand + '\n' + row.name).values()).sort((a, b) => b.length - a.length);
  const { brand, name } = category === 'can' ? { brand: '', name: '' } : product![0]!;
  return { category, brand, name, amount, unit: byPiece ? 'piece' : 'g', scoopGrams: 0, notes: [] };
}

/** 每种日子（全天猫粮、全天罐头、全天冻干、混着吃）各写一份。rows 从新到旧。latest 是最近一天属于哪一份。 */
export function suggestPlans(rows: readonly FedRow[]): { plans: MealPlan[]; latest: string } {
  const known = rows.filter((row): row is FedRow & { slot: PlanSlot; category: FoodCategory } =>
    isSlot(row.slot) && isCategory(row.category) && Boolean(row.grams || row.pieces));
  const days = Array.from(groupBy(known, row => row.date).values(), foods => {
    const categories = new Set(foods.map(row => row.category));
    return { kind: categories.size > 1 ? 'mixed' as const : foods[0]!.category, foods };
  });
  const plans: MealPlan[] = [];
  for (const kind of dayKinds) {
    const same = days.filter(day => day.kind === kind);
    if (!same.length) continue;
    const slots = Array.from(groupBy(same.flatMap(day => day.foods), row => row.slot)).map(([slot, foods]) => ({ slot, foods, days: new Set(foods.map(row => row.date)).size }));
    const meals = slots.filter(row => usual(row.days, same.length)).map(({ slot, foods, days: count }) => ({
      slot,
      foods: Array.from(groupBy(foods, row => row.category)).filter(([, list]) => usual(new Set(list.map(row => row.date)).size, count))
        .map(([category, list]) => usualFood(category, list)).filter(food => food !== null)
    })).filter(meal => meal.foods.length);
    if (meals.length) plans.push({ id: kind, name: kindNames[kind], meals: inOrder(meals) });
  }
  const latest = days[0]?.kind ?? '';
  return { plans, latest: plans.some(plan => plan.id === latest) ? latest : plans[0]?.id ?? '' };
}

/** 新加一份时先放好的内容。products 是每类现在吃的那款；没有就空着，等用户选。 */
export function starterPlan(id: string, kind: DayKind, products: Partial<Record<FoodCategory, { brand: string; name: string }>>, dryGrams: number): MealPlan {
  const food = (category: FoodCategory): PlanFood => ({
    category, ...category === 'can' ? { brand: '', name: '' } : products[category] ?? { brand: '', name: '' },
    amount: category === 'can' ? 1 : category === 'dry' ? Math.max(5, Math.round(dryGrams / 2)) : 15,
    unit: category === 'can' ? 'piece' : 'g', scoopGrams: 0, notes: category === 'freeze' ? [soakNote] : []
  });
  const [first, second]: [FoodCategory, FoodCategory] = kind === 'mixed' ? ['dry', 'can'] : [kind, kind];
  return { id, name: kindNames[kind], meals: [{ slot: 'breakfast', foods: [food(first)] }, { slot: 'dinner', foods: [food(second)] }] };
}
