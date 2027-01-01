// 整理餐单卡片和一样食物要显示的内容。

import { addUp, canSplit, dayEntry, eatenAway, mealSlots, planCategories, planOn, skipMeal, splitFoods, type MealPlan, type PlanBook, type PlanDay, type PlanFood, type PlanMeal, type PlanSlot, type RowSlot, type SkipTo } from '../core/meal-plan';
import type { Cover } from '../ui/components/Photo';
import type { FoodRowView, MealMini, SkipView, TodayPlan, TodayFood } from '../ui/meal/types';
import { newsText } from './auto-feed';
import { countPieces } from './feeding-amount';
import type { LegacyApp, LegacyItem, LegacyLog } from './globals';
import { amountText, bookOf, choiceName, choicesFor, fedExtra, fedOn, hasStarted, isLate, mealsToday, pieceText, sameProduct, skippedToday, slotNames, slotsToday, snacksOn, stockChoices, targetsOfPlan, timesFed, whyMissing, type StockChoice } from './meal-plan';
import { countsWhole, unitGrams, usageUnitOf } from './feed-portion';
import { coverOf } from './pantry-cards';

export const slotIcon = ({ Utils }: LegacyApp, slot: RowSlot) => Utils.mealSlotOptions().find(option => option.id === slot)?.icon || 'utensils';
export const foodKey = (slot: RowSlot, index: number) => slot + '|' + index;

export const foodCover = (app: LegacyApp, food: PlanFood, item?: LegacyItem) =>
  coverOf(app, item ?? app.state.items.find(entry => entry.category === food.category && sameProduct(food, entry)) ?? { category: food.category });

/** 一批库存的情况：「开封余半罐」「在库 6罐 · 2027年3月到期」。 */
export function choiceDetail(app: LegacyApp, { item, flavor, opened, left, expired }: StockChoice): string {
  const { Utils } = app, unit = item.unit || '件', quantity = Number((flavor ?? item).quantity);
  const month = /^(\d{4})-(\d{2})/.exec(item.expDate ?? '');
  const stock = opened ? left ? `开封余${pieceText(app, left, unit)}` : '已开封' : `在库 ${Utils.formatQuantity(quantity, unit)}`;
  return [expired, stock, month && `${month[1]}年${Number(month[2])}月到期`].filter(Boolean).join(' · ');
}

/** 要拿哪一袋、哪一罐；接着吃开封的那袋时不用说。 */
function stockNote(app: LegacyApp, food: PlanFood, { opened, left, days, item, expired }: StockChoice, choices: readonly StockChoice[]): string {
  if (expired) return expired;
  const wet = food.category === 'can', unit = item.unit || (wet ? '罐' : '袋');
  if (!wet) return opened || (food.snack && food.unit === 'piece') ? '' : `开新的一${unit}`;
  if (opened) return !left ? '已开封' : food.unit === 'piece' && left + 0.005 < Math.min(1, food.amount) ? `要再开一${unit}` : `开封余${pieceText(app, left, unit)}`;
  return choices.length > 1 && days < Infinity ? '最先到期' : `开新的一${unit}`;
}

/** 「12克」拆成大数字和小单位。 */
export function splitAmount(text: string): { number: string; unit: string } {
  const [, number = text, unit = ''] = /^(半|[\d.,/]+)(.*)$/.exec(text) ?? [];
  return { number, unit };
}

function todayFood(app: LegacyApp, food: PlanFood, key: string, picked = ''): TodayFood {
  const choices = choicesFor(app, food, picked), [choice] = choices, { label } = app.CATEGORIES[food.category];
  if (!choice) {
    return {
      key, cover: foodCover(app, food), name: food.name || label, product: food.name || label, flavor: null, how: '', amount: { number: '', unit: '' }, note: whyMissing(app, food), warning: 'missing',
      missing: food.category === 'can' && !food.snack ? '' : food.name ? '换一款' : '选' + label
    };
  }
  return {
    key, cover: foodCover(app, food, choice.item), name: choiceName(choice) + (food.notes.length ? ' · ' + food.notes.join('、') : ''),
    product: choice.item.name, flavor: choice.flavor ? { name: choice.flavor.name, canSwitch: choices.length > 1 } : null, how: food.notes.join(' · '), amount: splitAmount(amountText(app, food, choice.item.unit)), missing: '', warning: choice.expired && 'expired',
    note: stockNote(app, food, choice, choices)
  };
}

/** 标签上的图标：只吃一类就用那一类的，混着吃用两个圈。 */
function planIcon({ Utils }: LegacyApp, plan: MealPlan): string {
  const categories = new Set(plan.meals.flatMap(meal => meal.foods).map(food => food.category));
  return categories.size === 1 ? Utils.getCategoryIcon([...categories][0]!, 20)
    : '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="9" r="5"/><circle cx="15" cy="15" r="5"/></svg>';
}

/** 每份餐单每一顿现在会挑中的那批的照片，不重复；没拍照的用插画，不用先读。 */
function planPhotos(app: LegacyApp, plans: readonly MealPlan[], snacks: readonly PlanFood[]): Cover[] {
  const photos = new Map<string, Cover>();
  for (const food of [...plans.flatMap(plan => plan.meals).flatMap(meal => meal.foods), ...snacks]) {
    const cover = foodCover(app, food, choicesFor(app, food)[0]?.item);
    if (cover.photoId) photos.set(cover.photoId, cover);
  }
  return Array.from(photos.values()).slice(0, 12);
}

/** viewing：用户点开的那一顿。trip：「出门」按钮上的字。picks：点口味换过的，foodKey → 哪一批。 */
export function buildPlanCard(app: LegacyApp, viewing: RowSlot | '', trip: string, picks: ReadonlyMap<string, string>): TodayPlan | 'setup' | null {
  const { Utils } = app, book = bookOf(app);
  if (!book.enabled) return !book.hintClosed && planCategories.some(category => stockChoices(app, category).length) ? 'setup' : null;
  const today = Utils.getFeedingDate(), current = planOn(book, today)!, fed = fedOn(app, today), meals = mealsToday(app, book, today);
  const away = eatenAway(book, today), waiting = meals.filter(meal => !fed.has(meal.slot) && !away.includes(meal.slot));
  // 轮到的是已经到点的最后一顿；都没到点就是下一顿
  const next = waiting.filter(meal => hasStarted(app, meal.slot)).at(-1) ?? waiting[0];
  // 零食没有固定时间：不会自动轮到，点了才换到大卡上；给过了还能再给
  const snack = book.snacks.length ? { slot: 'snack' as const, foods: book.snacks } : null, given = snack ? snacksOn(app, today) : [];
  const shown = viewing === 'snack' && snack ? snack : waiting.find(meal => meal.slot === viewing) ?? next;
  // 临时加喂的、不在餐单里的那顿也列出来
  const skipped = skippedToday(app, book, today), slots = slotsToday(app, book, today);
  const rows: { slot: RowSlot; foods: PlanFood[] }[] = mealSlots.map(slot => meals.find(meal => meal.slot === slot) ?? (fed.has(slot) || skipped.includes(slot) ? { slot, foods: [] } : null)).filter(meal => meal !== null);
  if (snack) rows.push(snack);
  const foods = shown?.foods.map((food, index) => todayFood(app, food, foodKey(shown.slot, index), picks.get(foodKey(shown.slot, index))));
  if (shown === snack && foods?.length === 1 && !foods[0]!.note && given.length) foods[0]!.note = givenText(app, given);
  return {
    kind: 'today', trip, news: newsText(app, book),
    plans: book.plans.length > 1 ? book.plans.map(plan => ({ id: plan.id, name: plan.name, selected: plan === current || plan.id === current.id, iconHtml: planIcon(app, plan) })) : [],
    photos: planPhotos(app, book.plans, book.snacks),
    side: !!shown && rows.length === 2 && [...waiting, ...snack ? [snack] : []].every(meal => meal.foods.length === 1),
    others: rows.filter(meal => meal !== shown).map(({ slot, foods: [food, ...more] }): MealMini => {
      const logs = slot === 'snack' ? given.length ? given : undefined : fed.get(slot), time = logs?.map(log => Utils.normalizeFeedingDateTime(log.fedAt).slice(11)).find(Boolean);
      if (slot !== 'snack' && skipped.includes(slot)) return { slot, label: slotNames[slot], fed: false, skipped: true, late: false, usual: false, value: { number: '不喂', unit: '' } };
      if (!logs && slot !== 'snack' && away.includes(slot)) return { slot, label: slotNames[slot], fed: true, skipped: false, late: false, usual: false, value: { number: '出门', unit: '' } };
      const late = !logs && isLate(app, slot, slots);
      return {
        slot, label: slotNames[slot], fed: !!logs, skipped: false, late,
        // 罐头要选是哪一罐，不会自动补，照旧提醒
        usual: late && !!book.auto && [food, ...more].every(one => one && (one.category !== 'can' || one.name)),
        times: logs && timesFed(logs) > 1 ? timesFed(logs) : undefined,
        value: logs || !food ? { number: time || '已喂', unit: '' } : more.length ? { number: String(more.length + 1), unit: '样' } : splitAmount(amountText(app, food, choicesFor(app, food)[0]?.item.unit))
      };
    }),
    current: shown && foods ? {
      slot: shown.slot, label: slotNames[shown.slot], icon: slotIcon(app, shown.slot), foods, ready: foods.every(food => food.amount.number)
    } : null
  };
}

/** 大卡上写今天给过几次、一共多少。要短，份量到两位数也不截断。 */
function givenText(app: LegacyApp, given: readonly LegacyLog[]): string {
  const total = givenTotal(app, given), count = timesFed(given), times = app.Utils.formatQuantity(count, '次');
  return !total ? '已给 ' + times : count === 1 ? '已给 ' + total : `${times} · 共 ${total}`;
}

/** 今天给的零食一共多少；几种单位加不起来，或者有份量不清楚的，不写。 */
function givenTotal(app: LegacyApp, given: readonly LegacyLog[]): string {
  const { pieces, rest } = countPieces(app, given.slice());
  if (pieces.length === 1 && !rest.length) return pieces[0]!.number + pieces[0]!.unit;
  const grams = given.map(log => app.UI.getFeedingAmount(log).grams);
  return grams.every(amount => amount !== null) ? app.Utils.formatQuantity(grams.reduce((sum, amount) => sum + amount, 0), '克') : '';
}

// ---- 这顿今天不喂 ----

/** 今天的一条；以前没写过就照现在这份新开一条。 */
export function dayOf(app: LegacyApp, book: PlanBook, today: string): PlanDay {
  const entry = dayEntry(book, today), plan = planOn(book, today)!;
  return entry?.date === today ? entry : { date: today, planId: plan.id, targets: targetsOfPlan(app, plan) };
}
/** 份量能加到哪里。extra：已经多喂过的那顿；before、after：前面和后面最近的、还没喂的；rest：后面还没喂的几顿平均分。 */
interface SkipTargets { extra: PlanSlot | undefined; before: PlanSlot | undefined; after: PlanSlot | undefined; rest: PlanSlot[] | undefined }
function skipTargets(app: LegacyApp, book: PlanBook, today: string, slot: PlanSlot): SkipTargets {
  const fed = fedOn(app, today), away = eatenAway(book, today), at = mealSlots.indexOf(slot), meals = mealsToday(app, book, today);
  const open = meals.map(meal => meal.slot).filter(other => !fed.has(other) && !away.includes(other)), later = open.filter(other => mealSlots.indexOf(other) > at);
  const extra = fedExtra(app, book, today, slot);
  return {
    extra, before: extra ? undefined : open.filter(other => mealSlots.indexOf(other) < at).at(-1), after: later[0],
    rest: later.length > 1 && canSplit(meals.find(meal => meal.slot === slot)?.foods ?? [], later.length) ? later : undefined
  };
}
/** 先选好的：已经多喂了就不再加；后面有几顿就平均分，免得一顿太多。 */
export function usualSkip(app: LegacyApp, book: PlanBook, today: string, slot: PlanSlot): SkipTo {
  const { extra, before, after, rest } = skipTargets(app, book, today, slot);
  return extra ?? rest ?? after ?? before ?? '';
}
/** 「14g」「1罐」；几样时写「2样」。 */
const mealText = (app: LegacyApp, foods: readonly PlanFood[]): string => {
  const [food] = foods;
  if (!food || foods.length > 1) return foods.length + '样';
  const { number, unit } = splitAmount(amountText(app, food, choicesFor(app, food)[0]?.item.unit));
  return number + unit;
};
export const mealTextToday = (app: LegacyApp, book: PlanBook, today: string, slot: PlanSlot) => mealText(app, mealsToday(app, book, today).find(meal => meal.slot === slot)?.foods ?? []);
/** 「每顿多 3–4g」；一顿吃几样时不写数字。 */
function splitNote(app: LegacyApp, foods: readonly PlanFood[], count: number): string {
  if (foods.length !== 1) return '每顿多一点';
  const parts = splitFoods(foods, count), most = mealText(app, parts[0]!), least = splitAmount(mealText(app, parts.at(-1)!)).number;
  return '每顿多 ' + (splitAmount(most).number === least ? most : `${least}–${most}`);
}
export function skipView(app: LegacyApp, book: PlanBook, today: string, slot: PlanSlot, chosen: SkipTo): SkipView {
  const { extra, before, after, rest } = skipTargets(app, book, today, slot);
  const tried = (to: SkipTo) => {
    const next = structuredClone(book);
    skipMeal(next, dayOf(app, next, today), slot, to);
    return next;
  };
  const whole = (to: SkipTo) => addUp(mealsToday(app, tried(to), today)), less = whole('');
  const option = (to: SkipTo, label: string, note: string) => ({ to, label, note, selected: String(to) === String(chosen) });
  const options = [option('', '今天少吃', less.length === 1 ? '全天 ' + mealText(app, less) : less.length ? '其他几顿不变' : '今天不喂')];
  if (rest) options.unshift(option(rest, '分到后面几顿', splitNote(app, mealsToday(app, book, today).find(meal => meal.slot === slot)!.foods, rest.length)));
  for (const to of [after, before]) if (to) options.unshift(option(to, '加到' + slotNames[to], `${mealTextToday(app, book, today, to)} → ${mealTextToday(app, tried(to), today, to)}`));
  if (extra) {
    const same = whole(extra);
    options.unshift(option(extra, slotNames[extra] + '已经多喂了', same.length === 1 ? '全天还是 ' + mealText(app, same) : '其他几顿不变'));
  }
  return { heading: `这顿的 ${mealTextToday(app, book, today, slot)}怎么办`.replace('g怎', 'g 怎'), options };
}
/** 「不喂」改回来以后会怎样：哪几顿变回多少，已经喂掉的会多算多少。late：这顿的时间已经过了。 */
export function restoreText(app: LegacyApp, book: PlanBook, today: string, slot: PlanSlot, late: boolean): string {
  const next = structuredClone(book);
  skipMeal(next, dayOf(app, next, today), slot);
  const now = mealsToday(app, book, today), then = mealsToday(app, next, today), fed = fedOn(app, today);
  const changed = now.flatMap(meal => {
    const old = then.find(other => other.slot === meal.slot);
    return old && JSON.stringify(old.foods) !== JSON.stringify(meal.foods) ? [{ slot: meal.slot, from: meal.foods, to: old.foods }] : [];
  });
  const names = (list: typeof changed) => list.map(entry => slotNames[entry.slot]).join('、');
  const eaten = changed.filter(entry => fed.has(entry.slot)), open = changed.filter(entry => !fed.has(entry.slot)), parts: string[] = [];
  if (eaten.length) {
    const more = addUp(eaten.map(entry => ({ slot: entry.slot, foods: entry.from })), true), less = addUp(eaten.map(entry => ({ slot: entry.slot, foods: entry.to })), true);
    const extra = more.length === 1 && less.length === 1 ? ' ' + mealText(app, [{ ...more[0]!, amount: Math.round((more[0]!.amount - less[0]!.amount) * 100) / 100 }]) : '';
    parts.push(`${slotNames[slot]}的份量已经加到${names(eaten)}喂过了，再${late ? '记' : '喂'}会多算${extra || '一份'}`);
  }
  if (open.some(({ from, to }) => from.length > 1 || to.length > 1)) parts.push(`加到${names(open)}的那份会去掉`);
  else if (open.length === 1) parts.push(`${slotNames[open[0]!.slot]}会从 ${mealText(app, open[0]!.from)} 变回 ${mealText(app, open[0]!.to)}`);
  else if (open.length) parts.push(open.map(({ slot: other, to }, index) => `${slotNames[other]}${index ? '' : '会'}变回 ${mealText(app, to)}`).join('，'));
  if (!changed.length) {
    const less = addUp(now), whole = addUp(then);
    parts.push(less.length === 1 && whole.length === 1 ? `今天的目标会从 ${mealText(app, less)} 变回 ${mealText(app, whole)}` : '改回来以后照餐单喂');
  }
  return parts.join('；') + '。';
}

/** 正在改的一样食物；数字先按打的字存着。 */
export interface EditFood extends PlanFood { key: string; text: string; scoopText: string; picked: string }
export interface EditMeal { slot: RowSlot; foods: EditFood[] }

let lastKey = 0;
export const editFood = (food: PlanFood, picked = ''): EditFood => ({ ...food, key: 'food' + ++lastKey, text: String(food.amount), scoopText: food.scoopGrams ? String(food.scoopGrams) : '', picked });
export const editMeals = (meals: readonly PlanMeal[]): EditMeal[] => meals.map(({ slot, foods }) => ({ slot, foods: foods.map(food => editFood(food)) }));
const number = (text: string) => /^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : 0;
export function plainFood({ category, brand, name, amount, unit, text, scoopText, notes, snack, countUnit }: EditFood): PlanFood {
  return { category, brand, name, amount: unit === 'piece' ? amount : number(text), unit, scoopGrams: number(scoopText), notes, ...snack && { snack }, ...countUnit && { countUnit } };
}
/** 填得不对时说明原因。 */
export function foodProblem(app: LegacyApp, food: EditFood): string {
  const plain = plainFood(food), name = food.name || app.CATEGORIES[food.category].label;
  if (!plain.amount || plain.amount > 2000) return `请填写${name}的份量`;
  return plain.unit === 'scoop' && !plain.scoopGrams ? `请填写${name}一勺大约多少克` : '';
}

/** 每按一下加减多少，也是最少的份量。 */
const stepSize = ({ unit, category, snack, countUnit }: EditFood) => unit === 'scoop' || (unit === 'count' && !countsWhole(countUnit)) ? 0.5 : category === 'freeze' || snack ? 1 : 5;
const pieceSteps = [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6];
export function stepFood(food: EditFood, direction: 1 | -1): void {
  if (food.unit === 'piece') {
    const next = direction > 0 ? pieceSteps.find(step => step > food.amount + 0.001) : pieceSteps.filter(step => step < food.amount - 0.001).at(-1);
    if (next) food.amount = next;
    return;
  }
  const size = stepSize(food), value = number(food.text);
  const next = direction > 0 ? Math.floor(value / size + 1.0001) * size : Math.ceil(value / size - 1.0001) * size;
  if (next > 0) food.text = String(next);
}
/** 换单位时尽量换算，换不了就用常见的份量。 */
export function changeUnit(app: LegacyApp, food: EditFood, unit: PlanFood['unit']): void {
  if (unit === food.unit) return;
  if (food.snack) {
    const item = choicesFor(app, plainFood(food), food.picked)[0]?.item, perItem = Number(item?.feedUsagePerItem) || 0;
    if (unit === 'count') food.countUnit = usageUnitOf(app, item) || food.countUnit!;
    food.text = unit === 'count' ? '1' : String(Math.round((perItem ? unitGrams(app, item) / perItem : 0) * 10) / 10 || 10);
    food.unit = unit;
    food.amount = 1;
    return;
  }
  const [choice] = choicesFor(app, plainFood(food), food.picked), weight = Number(choice?.item.unit_net_weight_g) || 0, scoop = number(food.scoopText) || 12;
  const { amount } = plainFood(food), grams = food.unit === 'piece' ? amount * weight : food.unit === 'scoop' ? amount * scoop : amount;
  food.unit = unit;
  if (unit === 'piece') food.amount = weight && grams ? Math.min(6, Math.max(0.25, Math.round(grams / weight * 4) / 4)) : 1;
  else if (unit === 'scoop') {
    food.scoopText ||= '12';
    food.text = String(Math.max(0.5, Math.round(grams / scoop * 2) / 2));
  } else food.text = String(Math.round(grams) || 40);
}

/** 一样零食：总是写明哪一款；能按块、按克或按件。 */
function snackRow(app: LegacyApp, food: EditFood, once: boolean): FoodRowView {
  const [choice] = choicesFor(app, plainFood(food), food.picked), item = choice?.item, usage = usageUnitOf(app, item) || food.countUnit || '';
  const units: FoodRowView['units'] = [
    ...usage && usage !== item?.unit && !/^(g|克|ml|毫升)$/i.test(usage) || food.unit === 'count' ? [{ value: 'count' as const, label: food.countUnit || usage }] : [],
    { value: 'g', label: 'g' }, ...item?.unit || food.unit === 'piece' ? [{ value: 'piece' as const, label: item?.unit || '件' }] : []
  ];
  const kind = item?.subtype || app.CATEGORIES[food.category].label;
  return {
    key: food.key, cover: foodCover(app, food, item), name: once && choice ? choiceName(choice) : food.name, canPick: true, warning: !choice || !!choice.expired,
    detail: !choice ? whyMissing(app, plainFood(food)) + '，换一款' : choice.expired ? choice.expired + ' · 换一款' : once ? '换一款' : kind,
    amount: food.unit === 'piece' ? pieceText(app, food.amount, item?.unit || '件') : food.text, typed: food.unit !== 'piece',
    canLess: food.unit === 'piece' ? food.amount > pieceSteps[0]! : number(food.text) > stepSize(food), unit: food.unit, units, notes: null
  };
}

/** once：只改这一顿时，显示实际会喂哪一批。 */
export function foodRow(app: LegacyApp, food: EditFood, once: boolean): FoodRowView {
  if (food.snack) return snackRow(app, food, once);
  const { label } = app.CATEGORIES[food.category], wet = food.category === 'can', plain = plainFood(food), choices = choicesFor(app, plain, food.picked), [choice] = choices;
  const pieceUnit = choice?.item.unit || '罐', any = wet && !food.name;
  const others = once && (wet ? choices.length > 1 : true);
  const expired = choice?.expired && choice.expired + ' · ';
  const detail = !choice ? wet ? '没有库存了' : food.name ? whyMissing(app, plain) + '，换一款' : '选哪一款' : once && wet ? others ? expired + `换一${pieceUnit}` : choiceDetail(app, choice) : any ? `每次选哪一${pieceUnit}` : once || expired ? expired + '换一款' : label;
  return {
    key: food.key, cover: foodCover(app, food, choice?.item), name: once && choice ? choiceName(choice) : food.name || label, detail,
    canPick: once ? others || (!choice && !wet) : !wet, warning: !choice || (!!choice.expired && !any),
    amount: food.unit === 'piece' ? pieceText(app, food.amount, pieceUnit) : food.text, typed: food.unit !== 'piece',
    canLess: food.unit === 'piece' ? food.amount > pieceSteps[0]! : number(food.text) > stepSize(food), unit: food.unit,
    units: wet ? [{ value: 'piece', label: pieceUnit }, { value: 'g', label: 'g' }] : [{ value: 'g', label: 'g' }, { value: 'scoop', label: '勺' }],
    notes: food.notes
  };
}
