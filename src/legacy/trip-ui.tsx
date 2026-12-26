// 出门：填日期、出门中的卡片、回来对余量。规则在 trip.ts。

import { mealSlots, planOn, type PlanBook, type Trip } from '../core/meal-plan';
import { BackSheet, LeaveSheet, type TripActions } from '../ui/meal/Trip';
import type { AwayCardView, BackSheetView, LeaveSheetView } from '../ui/meal/types';
import { pageMounter } from '../ui/mountPage';
import type { LegacyApp, LegacyItem } from './globals';
import { installGuide } from './guide-ui';
import { bookOf, choiceName, hasStarted, keepBook } from './meal-plan';
import { foodCover } from './meal-plan-view';
import { canChangeLeft } from './stock-left';
import { countText, foodLabel, leftOver, previewTaken, shortDate, supplyOf, takeFoods, tripDays, tripFoods, type Supply, type Used } from './trip';

const placeText = { home: '在家，有人上门喂', carry: '寄养，自己带粮', host: '寄养，吃对方的' };
const dayChoices: [number, string][] = [[2, '2天'], [3, '3天'], [4, '4天'], [7, '1周']];

interface BackFood { key: string; supply: Supply; text: string; changing: boolean; after: LegacyItem | undefined; /** 开着的一袋：对好以后用「还剩多少」改；罐头这类直接填吃了几罐。 */ opensLeft: boolean }

export function installTrip(app: LegacyApp) {
  const mount = pageMounter('tripBackdrop'), openGuide = installGuide(app);
  const { Utils } = app, today = () => Utils.getFeedingDate();
  const labelOf = (date: string) => date === today() ? '今天' : date === Utils.shiftDaysFromDate(today(), 1) ? '明天' : Utils.getWeekdayName(date);
  let key = 0, mode: '' | 'leave' | 'back' = '', draft: Trip = { from: '', to: '', place: 'home', planId: '' }, foods: BackFood[] = [], listening = false;

  // ---- 卡片 ----

  const isAwayNow = (book: PlanBook) => book.trip !== null && book.trip.from <= today();
  /** 入口按钮上的字：定好了还没出发时写还有几天。 */
  function label(book: PlanBook): string {
    const wait = book.trip ? Utils.diffDaysBetween(today(), book.trip.from) ?? 0 : 0;
    return wait > 0 ? wait === 1 ? '明天' : wait + '天后' : '出门';
  }
  function card(book: PlanBook): AwayCardView | null {
    const { trip } = book;
    if (!trip || !isAwayNow(book)) return null;
    const passed = tripDays(app, { from: trip.from, to: today() }), rest = Utils.diffDaysBetween(today(), trip.to) ?? 0, total = tripDays(app, trip);
    const plan = trip.place === 'host' ? undefined : book.plans.find(known => known.id === trip.planId) ?? planOn(book, today());
    const all = plan ? tripFoods(app, book, trip, trip.to, 'whole') : [], sum = all.map(food => ({ food, unit: supplyOf(app, food).unit }));
    const written = (amount: number, unit: string) => ({ number: countText(app, amount, ''), unit });
    return {
      kind: 'away', day: `第 ${passed} 天`, until: rest >= 0 ? shortDate(app, trip.to) + '回家' : '原定' + shortDate(app, trip.to) + '回家',
      number: rest > 0 ? String(rest) : '', word: rest > 0 ? '天后回家' : rest === 0 ? '今天回家' : '该回家了', place: placeText[trip.place],
      notes: !plan ? [{ label: '家里的库存', number: '不动', unit: '' }] : [
        { label: '按餐单', number: plan.name, unit: '' },
        ...sum.slice(0, 2).map(({ food, unit }) => ({ label: `${total} 天${sum.length > 1 ? foodLabel(app, food, all) : '一共'}约`, ...written(unit === 'g' ? Math.round(food.amount) : food.amount, unit) }))
      ]
    };
  }

  // ---- 弹窗 ----

  function dateView(date: string, min?: string) { return { value: date, text: shortDate(app, date), note: labelOf(date), ...min && { min } }; }
  function leaveView(): LeaveSheetView {
    const book = bookOf(app), days = tripDays(app, draft), all = tripFoods(app, book, draft, draft.to);
    return {
      editing: book.trip !== null, from: dateView(draft.from), to: dateView(draft.to, draft.from), place: draft.place, planId: draft.planId,
      plans: book.plans.map(({ id, name }) => ({ id, name })), days: dayChoices.map(([count, text]) => ({ days: count, label: text, selected: count === days })),
      needs: all.map(food => {
        const { stock, unit } = supplyOf(app, food), lack = stock === null ? 0 : Math.round((food.amount - stock) * 100) / 100;
        return {
          label: foodLabel(app, food, all), amount: countText(app, food.amount, unit), enough: stock === null ? null : lack <= 0,
          text: stock === null ? '没填净含量，算不出' : lack > 0 ? '还差 ' + countText(app, lack, unit) : '够，家里有 ' + countText(app, stock, unit)
        };
      })
    };
  }
  const amountOf = ({ text, supply, changing, opensLeft }: BackFood) => changing && !opensLeft ? /^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : NaN : Math.min(supply.food.amount, supply.stock ?? 0);
  const canOpenLeft = (after: LegacyItem | undefined) => Boolean(after && after.category !== 'can' && canChangeLeft(app, after, 1) && Number(after.openRemainFraction) > 0);
  /** 填得不对的先不算，免得影响别的。 */
  const used = (): Used[] => foods.map(food => {
    const amount = amountOf(food);
    return { food: food.supply.food, amount: amount <= (food.supply.stock ?? 0) + 1e-9 ? amount : 0 };
  });
  function preview(): void {
    const items = previewTaken(app, used());
    foods.forEach((food, index) => { food.after = items[index]; });
  }
  function backView(): BackSheetView {
    const trip = bookOf(app).trip!, end = endOf(trip);
    const rows = foods.map(food => {
      const { supply: { first, unit, stock, food: { amount } }, changing, opensLeft } = food, after = food.after ?? first?.item, eaten = amountOf(food), field = changing && !opensLeft;
      const error = field && !(eaten >= 0) ? '请填数字' : field && eaten > (stock ?? 0) + 1e-9 ? '没这么多，家里有 ' + countText(app, stock ?? 0, unit) : '';
      const nothing = !first ? '家里没有了，不扣库存' : stock === null ? '没填净含量，不扣库存' : '';
      return {
        key: food.key, cover: foodCover(app, food.supply.food, first?.item), name: first ? choiceName(first) : foodLabel(app, food.supply.food, foods.map(other => other.supply.food)),
        detail: nothing || (after ? leftOver(app, after) : '') + (stock !== null && amount > stock + 1e-9 && !field ? '，不够的没算' : ''), error,
        canChange: !nothing, changing, field: field ? food.text : null, unit
      };
    });
    return {
      foods: rows, ready: rows.every(row => !row.error),
      summary: [`${shortDate(app, trip.from)}–${shortDate(app, end)}`, placeText[trip.place].split('，')[1], foods.length ? '记过的几顿没重复扣' : '这几天都记过了，不用再扣'].join(' · ')
    };
  }
  const show = () => {
    if (mode === 'leave') mount(<LeaveSheet key={key} view={leaveView()} actions={actions} />);
    if (mode === 'back') mount(<BackSheet key={key} view={backView()} actions={actions} />);
  };
  function open(next: 'leave' | 'back'): void {
    key++;
    mode = next;
    const element = document.getElementById('tripBackdrop')!;
    if (!listening) element.addEventListener('click', event => { if (event.target === element) close(); });
    listening = true;
    show();
    app.UI.showModal('tripBackdrop', 'closeTripBtn');
  }
  function close(): void {
    mode = '';
    app.UI.hideModal('tripBackdrop');
  }

  /** 改餐单里存的出门，并保存。 */
  function store(change: (book: PlanBook) => void, saved: () => void): void {
    const book = bookOf(app);
    change(book);
    keepBook(app, book);
    app.Storage.saveToStorage(false, ok => { if (ok) saved(); });
    app.UI.renderAll();
  }
  /** 最晚算到原定回家那天；早回来就算到今天。 */
  const endOf = (trip: Trip) => trip.to < today() ? trip.to : today();
  const finished = (trip: Trip): Trip => {
    const slots = endOf(trip) === today() ? mealSlots.filter(slot => hasStarted(app, slot)) : [];
    return { ...trip, to: endOf(trip), ...slots.length && { slots } };
  };
  function undoToast(message: string, undo: () => boolean): void {
    app.UI.showToast(message, '', 'bottom', {
      label: '撤销',
      onClick() {
        if (!app.Storage.canMutate()) return;
        if (undo()) app.Storage.saveToStorage(false, ok => { if (ok) app.UI.showToast('已撤销', '', 'bottom'); });
        else app.UI.showToast('库存已发生其他变化，无法撤销', '', 'bottom');
        app.UI.renderAll();
      }
    });
  }
  /** 结束这次出门的撤销：餐单里的出门改回去。 */
  function reopen(trip: Trip): void {
    const book = bookOf(app);
    book.trips = book.trips.filter(known => known.from !== trip.from || known.place !== trip.place || known.to !== endOf(trip));
    book.trip = trip;
    keepBook(app, book);
  }
  const end = (trip: Trip) => (book: PlanBook) => { book.trip = null; book.trips.push(finished(trip)); };

  const actions: TripActions = {
    setDate(which, date) {
      const picked = Utils.normalizeDateStr(date), days = tripDays(app, draft);
      if (picked && which === 'from') draft = { ...draft, from: picked, to: Utils.shiftDaysFromDate(picked, days - 1) };
      if (picked && which === 'to') draft = { ...draft, to: picked < draft.from ? draft.from : picked };
      show();
    },
    setDays(days) { draft = { ...draft, to: Utils.shiftDaysFromDate(draft.from, days - 1) }; show(); },
    setPlace(place) { draft = { ...draft, place }; show(); },
    setPlan(id) { draft = { ...draft, planId: id }; show(); },
    save() {
      if (!app.Storage.canMutate()) return;
      const trip = draft, now = trip.from <= today();
      close();
      store(book => { book.trip = trip; }, () => app.UI.showToast(now ? '路上小心，早点回来' : `定好了，${shortDate(app, trip.from)}出发`, '', 'bottom'));
    },
    guide() {
      close();
      openGuide(bookOf(app));
    },
    cancelTrip() {
      const { trip } = bookOf(app);
      if (!trip || !app.Storage.canMutate()) return;
      close();
      store(book => { book.trip = null; }, () => undoToast('已取消出门', () => {
        const book = bookOf(app);
        if (book.trip || !book.enabled) return false;
        book.trip = trip;
        keepBook(app, book);
        return true;
      }));
    },
    change(id, on) {
      const food = foods.find(known => known.key === id)!;
      food.changing = on;
      if (on && !food.opensLeft) food.text = countText(app, Math.min(food.supply.food.amount, food.supply.stock ?? 0), '').replace(/,/g, '');
      preview();
      show();
    },
    type(id, text) {
      foods.find(known => known.key === id)!.text = text;
      preview();
      show();
    },
    arrive() {
      const { trip } = bookOf(app);
      if (!trip || !app.Storage.canMutate() || !backView().ready) return;
      const changing = foods.map(food => food.changing && food.opensLeft);
      const result = takeFoods(app, used(), `出门 ${shortDate(app, trip.from)}–${shortDate(app, endOf(trip))}，按餐单算的`);
      if ('problem' in result) { app.UI.showToast(result.problem); return; }
      const { before, items } = result, queue = items.filter((item, index): item is LegacyItem => Boolean(item && changing[index])).map(item => item.id);
      close();
      store(end(trip), () => {
        const { state } = app, after = JSON.stringify([state.items, state.stockHistory.length]);
        const next = () => {
          const id = queue.shift(), item = state.items.find(entry => entry.id === id);
          if (item) app.UI.openLeftSheet?.(item, next);
          else if (id) next();
        };
        if (queue.length) { next(); return; }
        undoToast(foods.some(food => food.after) ? '欢迎回家，库存已对好' : '欢迎回家', () => {
          if (JSON.stringify([state.items, state.stockHistory.length]) !== after || bookOf(app).trip) return false;
          Object.assign(state, { items: before.items, stockHistory: before.stockHistory });
          reopen(trip);
          return true;
        });
      });
    },
    close,
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  app.UI.requestCloseTrip = close;
  return {
    card, label,
    guide: () => openGuide(bookOf(app)),
    leave(): void {
      const book = bookOf(app), from = today();
      draft = book.trip ?? { from, to: Utils.shiftDaysFromDate(from, 2), place: book.trips.at(-1)?.place ?? 'home', planId: planOn(book, from)?.id ?? '' };
      open('leave');
    },
    back(): void {
      const book = bookOf(app), { trip } = book;
      if (!trip) return;
      // 当天出门当天就回来：不算出门，不扣库存，今天照常一顿一顿记
      if (trip.from === today()) {
        if (!app.Storage.canMutate()) return;
        store(book => { book.trip = null; }, () => undoToast('欢迎回家，今天照常记', () => {
          const book = bookOf(app);
          if (book.trip || !book.enabled) return false;
          book.trip = trip;
          keepBook(app, book);
          return true;
        }));
        return;
      }
      if (trip.place === 'host') {
        if (!app.Storage.canMutate()) return;
        store(end(trip), () => undoToast('欢迎回家', () => {
          if (bookOf(app).trip) return false;
          reopen(trip);
          return true;
        }));
        return;
      }
      foods = tripFoods(app, book, trip, endOf(trip), 'arrived').map((food, index) => ({ key: String(index), supply: supplyOf(app, food), text: '', changing: false, after: undefined, opensLeft: false }));
      preview();
      for (const food of foods) food.opensLeft = canOpenLeft(food.after);
      open('back');
    }
  };
}
