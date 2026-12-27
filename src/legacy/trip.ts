// 出门：算这几天按餐单要多少、家里够不够；回来时一次扣掉。不碰页面。

import { addUp, planOn, withoutSkipped, type PlanBook, type PlanFood, type PlanMeal, type Trip } from '../core/meal-plan';
import { isUsageUnit, unitGrams } from './feed-portion';
import type { LegacyApp, LegacyItem } from './globals';
import { amountText, choicesFor, fedOn, hasStarted, keep, recordMeal, type StockChoice } from './meal-plan';
import { gramsText, knownLeft, percentText } from './stock-left';

const planOf = (book: PlanBook, trip: Trip) => book.plans.find(plan => plan.id === trip.planId) ?? planOn(book, trip.from);
export const tripDays = ({ Utils }: LegacyApp, { from, to }: Pick<Trip, 'from' | 'to'>) => (Utils.diffDaysBetween(from, to) ?? 0) + 1;
export const shortDate = ({ Utils }: LegacyApp, date: string) => Utils.formatCnDateText(date).replace(/^\d+年/, '');

/** 从出发到 to，按餐单每样一共多少。left：已经记过的几顿不算；arrived：今天还没到点的也不算；whole：整趟都算。 */
export function tripFoods(app: LegacyApp, book: PlanBook, trip: Trip, to: string, count: 'left' | 'arrived' | 'whole' = 'left'): PlanFood[] {
  const plan = trip.place === 'host' ? null : planOf(book, trip), today = app.Utils.getFeedingDate(), meals: PlanMeal[] = [];
  if (!plan) return [];
  for (let date = trip.from, step = 0; date <= to && step < 400; date = app.Utils.shiftDaysFromDate(date, 1), step++) {
    const fed = fedOn(app, date);
    meals.push(...withoutSkipped(book, date, plan.meals, Array.from(fed.keys())).filter(({ slot }) => !(count !== 'whole' && fed.has(slot)) && !(count === 'arrived' && date === today && !hasStarted(app, slot))));
  }
  return addUp(meals);
}

/** 一件有多少（克、件、块）；不知道净含量时是 0。 */
const sizeOf = (app: LegacyApp, food: PlanFood, item: LegacyItem) =>
  food.unit === 'piece' ? 1 : food.unit === 'count' ? isUsageUnit(app, item, food.countUnit) ? Number(item.feedUsagePerItem) || 0 : 0 : unitGrams(app, item);
const stockOf = ({ item, flavor, left }: StockChoice) => Math.max(0, Number((flavor ?? item).quantity) - 1 + (left || 1));

export interface Supply { food: PlanFood; unit: string; /** 家里有多少；没填净含量、算不出时是 null。 */ stock: number | null; first: StockChoice | undefined }
export function supplyOf(app: LegacyApp, food: PlanFood): Supply {
  const choices = choicesFor(app, food), [first] = choices;
  const known = choices.filter(choice => sizeOf(app, food, choice.item) > 0);
  return {
    food, first, unit: food.unit === 'piece' ? first?.item.unit || '罐' : food.unit === 'count' ? food.countUnit! : 'g',
    stock: choices.length && !known.length ? null : Math.round(known.reduce((sum, choice) => sum + stockOf(choice) * sizeOf(app, food, choice.item), 0) * 100) / 100
  };
}
/** 「240g」「4罐」「1罐半」不写，统一用数字。 */
export const countText = ({ Utils }: LegacyApp, amount: number, unit: string) => Utils.formatNumber(amount, unit === 'g' ? 0 : 2) + unit;

export interface Used { food: PlanFood; amount: number }
export interface Taken { /** 每样最后动到的那批；没扣的是空。 */ items: (LegacyItem | undefined)[]; before: ReturnType<typeof keep> }

/** 按份量从库存里扣，不留喂食记录，流水写 note。有一样扣不了就全部不扣。 */
export function takeFoods(app: LegacyApp, used: readonly Used[], note: string): { problem: string } | Taken {
  const { state } = app, before = keep(app), known = new Set(state.stockHistory.map(entry => entry.id)), logs = new Set(state.logs.map(log => log.id)), ids: string[] = [];
  for (const { food, amount } of used) {
    let id = '';
    for (let rest = amount; rest > (food.unit === 'g' ? 0.5 : 0.01);) {
      const [choice] = choicesFor(app, food), size = choice ? sizeOf(app, food, choice.item) : 0;
      if (!size) break;
      const part = Math.min(rest, size * 5), result = recordMeal(app, 'breakfast', [{ food: { ...food, amount: part }, picked: '' }]);
      if ('problem' in result) {
        Object.assign(state, before);
        return result;
      }
      id = result.logs.at(-1)?.itemId ?? id;
      rest -= part;
    }
    ids.push(id);
  }
  state.logs = state.logs.filter(log => logs.has(log.id));
  for (const entry of state.stockHistory) if (!known.has(entry.id)) entry.note = note;
  return { items: ids.map(id => state.items.find(item => item.id === id)), before };
}

/** 先扣一遍看看会剩多少，再恢复原样。 */
export function previewTaken(app: LegacyApp, used: readonly Used[]): (LegacyItem | undefined)[] {
  const result = takeFoods(app, used, '');
  if ('problem' in result) return used.map(() => undefined);
  const items = structuredClone(result.items);
  Object.assign(app.state, result.before);
  return items;
}
/** 「39% · 585克」；没有开着的就写在库几件。 */
export function leftOver(app: LegacyApp, item: LegacyItem): string {
  const left = item.flavors ? 0 : knownLeft(item), quantity = Number(item.quantity) || 0;
  if (!quantity) return '刚好吃完';
  return left && item.category !== 'can' ? '大概剩 ' + [percentText(app, left), gramsText(app, item, left)].filter(Boolean).join(' · ') : '在库还有 ' + app.Utils.formatQuantity(quantity - (left ? 1 - left : 0), item.unit || '件');
}
export const foodLabel = (app: LegacyApp, food: PlanFood, foods: readonly PlanFood[]) =>
  food.name && foods.filter(other => other.category === food.category).length > 1 ? food.name : app.CATEGORIES[food.category].label;
export { amountText };
