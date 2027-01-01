// 喂食餐单的三个画面：餐单页、「有变化」弹窗、选择弹窗；以及每日记录卡片上的操作。

import { dayEntry, dayKinds, inOrder, kindNames, maxNameLength, maxNotes, maxPlans, mealSlots, planCategories, planOn, putDay, scoopOf, setScoop, skipMeal, soakNote, starterPlan, usualNotes, type AskedCan, type MealPlan, type PlanFood, type PlanSlot, type RowSlot, type SkipTo } from '../core/meal-plan';
import type { FoodCategory } from '../core/forecast';
import { MealSheet } from '../ui/meal/MealSheet';
import { NoteSheet } from '../ui/meal/NoteSheet';
import { Picker } from '../ui/meal/Picker';
import { PlanPage } from '../ui/meal/PlanPage';
import type { FoodActions, MealShell, PickerView, PlanCardActions, PlanCardView, PlanPageActions, PlanPageView } from '../ui/meal/types';
import { allAsks, answerAsk, askAgain, asksOn, fillMissed } from './auto-feed';
import { installTrip } from './trip-ui';
import { pageMounter } from '../ui/mountPage';
import { legacyApp } from './globals';
import {
  bookOf, choiceName, choicesFor, fedOn, foodText, holdBook, isEarly, isHolding, isLate, keepBook, keepPastDays, recordMeal, rememberToday, rowToday, sameProduct, skippedToday, slotNames, slotsToday, snackFood, stockChoices, suggestion, targetsOfPlan, withStock, type MealEntry, type RecordedMeal
} from './meal-plan';
import {
  buildPlanCard, changeUnit, choiceDetail, dayOf, editFood, editMeals, foodCover, foodKey, foodProblem, foodRow, mealTextToday, plainFood, restoreText, skipView, slotIcon, stepFood, usualSkip, type EditFood, type EditMeal
} from './meal-plan-view';
import { knownBrand } from './daily-view';
import { coverOf } from './pantry-cards';
import { keepFeeding, runningOut, weighPack, type RunningOut } from './scoop';
import { shortDate } from './trip';

interface EditPlan { id: string; name: string; meals: EditMeal[] }
/** 已经选好的一顿；result 为空是那顿没喂罐头。 */
interface Answered { asked: AskedCan; result: RecordedMeal | null }
interface PickOption { id: string; apply(): void; /** 库存里的商品才写。 */ brand?: string; view: PickerView['options'][number] }

const wetFood: PlanFood = { category: 'can', brand: '', name: '', amount: 1, unit: 'piece', scoopGrams: 0, notes: [] };

export interface MealPlanCard { view(): PlanCardView; actions: PlanCardActions }

export function installMealPlan(): MealPlanCard {
  const app = legacyApp();
  const mountPage = pageMounter('mealPlanBackdrop'), mountSheet = pageMounter('mealRecordBackdrop'), mountPicker = pageMounter('mealPickerBackdrop');
  const today = () => app.Utils.getFeedingDate();
  const tell = (message: string) => app.UI.showToast(message);
  /** 点开看的那一顿；记完、换餐单、到了下一个时段或换了一天后，回到轮到的那顿。 */
  let viewing: RowSlot | '' = '', viewingTime = '';
  /** 点大卡上的口味换过的（foodKey → 哪一批）：只管这一次，记完、换餐单、换了一天就清掉。 */
  const picks = new Map<string, string>();
  let picksDay = '';
  const pickedOf = (slot: RowSlot, index: number) => picksDay === today() ? picks.get(foodKey(slot, index)) ?? '' : '';
  const timeNow = () => today() + app.Utils.getCurrentMealSlot();
  let key = 0;

  const shell: MealShell = {
    mountFloatBack: options => app.UI.mountFormFloatBack(options),
    bindScrollDivider: (scroller, header) => app.UI.bindScrollDivider(scroller, header),
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };
  function refreshDaily(): void { app.UI.renderAll(); }
  /** 换餐单只是选一下：先换画面，停手 1 秒后再存（保存会占住页面，别撞上点下一个标签）；离开页面时马上存。 */
  let saveTimer = 0;
  function saveSoon(): void {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveNow, 1000);
  }
  function saveNow(): void {
    if (!saveTimer) return;
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!isHolding(app)) return;
    if (!app.Storage.canMutate()) { saveSoon(); return; }
    keepBook(app, bookOf(app));
    app.Storage.saveToStorage(true);
  }

  // ---- 选一样 ----

  /** 列表里不止一个牌子时，每一项的小字前面写品牌；只有一个牌子就不写。 */
  function withBrands(options: readonly PickOption[]): PickerView['options'] {
    const mixed = new Set(options.flatMap(({ brand }) => brand ?? [])).size > 1;
    return options.map(({ brand, view }) => mixed && brand ? { ...view, detail: brand + ' · ' + view.detail } : view);
  }
  let picker: { title: string; message: string; ok: string; options: PickOption[]; chosen: string; /** 没选就关掉。 */ cancelled?(): void } = { title: '', message: '', ok: '', options: [], chosen: '' };
  function showPicker(): void {
    const { title, message, ok, options, chosen } = picker;
    mountPicker(<Picker key={key} shell={shell} view={{ key, title, message, ok, chosen, options: withBrands(options) }} actions={{
      choose(id) { picker.chosen = id; showPicker(); },
      confirm() {
        const option = picker.options.find(entry => entry.id === picker.chosen);
        closePicker();
        option?.apply();
      },
      close: cancelPicker
    }} />);
  }
  function openPicker(next: typeof picker): void {
    if (!next.options.length) { tell('没有能选的库存，请先录入商品'); return; }
    key++;
    picker = next;
    showPicker();
    app.UI.showModal('mealPickerBackdrop');
  }
  function closePicker(): void { app.UI.hideModal('mealPickerBackdrop'); }
  function cancelPicker(): void {
    closePicker();
    picker.cancelled?.();
  }

  /** 写这样食物怎么喂；别的几顿自己写过的也列出来，不用再打一遍。 */
  function openNotes(food: EditFood, slotName: string, others: readonly PlanFood[], refresh: () => void): void {
    key++;
    picker = { title: '', message: '', ok: '', options: [], chosen: '' };
    const saved = bookOf(app).plans.flatMap(entry => entry.meals).flatMap(meal => meal.foods);
    const options = Array.from(new Set([...usualNotes, ...[...others, ...saved].flatMap(other => other.notes)]));
    mountPicker(<NoteSheet key={key} shell={shell} view={{ message: `${food.name || app.CATEGORIES[food.category].label} · ${slotName}，可以选几样`, options, chosen: food.notes }} actions={{
      save(notes) {
        if (notes.length > maxNotes) { tell(`最多选 ${maxNotes} 样`); return; }
        closePicker();
        food.notes = notes;
        refresh();
      },
      close: closePicker
    }} />);
    app.UI.showModal('mealPickerBackdrop');
  }

  /** 列出这一类的每一批。 */
  function batchOptions(category: FoodCategory, apply: (id: string, food: { brand: string; name: string }) => void): PickOption[] {
    return stockChoices(app, category).map(choice => ({
      id: choice.id, brand: knownBrand(choice.item), apply: () => apply(choice.id, choice.item), view: { id: choice.id, cover: coverOf(app, choice.item), name: choiceName(choice), detail: choiceDetail(app, choice) }
    }));
  }
  /** 列出这一类的每一款，同款几批只列一次。 */
  function productOptions(category: FoodCategory, apply: (product: { brand: string; name: string }) => void): PickOption[] {
    const { label } = app.CATEGORIES[category];
    return stockChoices(app, category).filter((choice, index, all) => all.findIndex(other => sameProduct(other.item, choice.item)) === index).map(({ item }) => ({
      id: item.id, brand: knownBrand(item), apply: () => apply({ brand: item.brand, name: item.name }), view: { id: item.id, cover: coverOf(app, item), name: item.name, detail: item.subtype || (category === 'freeze' ? '冻干（没填类型）' : label) }
    }));
  }
  /** 零食：列出每一款（餐单页）或每一批（只改这一次）。 */
  function snackOptions(apply: (food: PlanFood, id: string) => void, batches: boolean): PickOption[] {
    const all = stockChoices(app, 'snack');
    return all.filter((choice, index) => batches || all.findIndex(other => sameProduct(other.item, choice.item)) === index).map(choice => ({
      id: choice.id, brand: knownBrand(choice.item), apply: () => apply(snackFood(app, choice.item), choice.id),
      view: { id: choice.id, cover: coverOf(app, choice.item), name: batches ? choiceName(choice) : choice.item.name, detail: batches ? choiceDetail(app, choice) : choice.item.subtype || app.CATEGORIES[choice.item.category].label }
    }));
  }
  /** 换一款零食，份量跟着换成新的这款常用的。 */
  function pickSnack(food: PlanFood, message: string, batches: boolean, apply: (next: PlanFood, id: string) => void): void {
    const options = snackOptions(apply, batches), current = stockChoices(app, 'snack').find(choice => sameProduct(food, choice.item));
    openPicker({ title: '换哪一款零食？', message, ok: '选这款', options, chosen: options.find(option => option.id === current?.id)?.id ?? options[0]?.id ?? '' });
  }
  /** 正在改的零食换成另一款。 */
  function changeSnack(food: EditFood, next: PlanFood, picked: string): void {
    delete food.countUnit;
    Object.assign(food, editFood(next, picked), { key: food.key });
  }
  function pickCan(title: string, chosen: string, apply: (id: string) => void): void {
    openPicker({ title, message: '开封的排最前，其余按到期日排，过期的在最后。', ok: '就吃这个', options: batchOptions('can', apply), chosen });
  }
  function pickProduct(category: FoodCategory, chosen: { brand: string; name: string }, apply: (product: { brand: string; name: string }) => void, message = ''): void {
    const options = productOptions(category, apply), current = stockChoices(app, category).find(choice => sameProduct(chosen, choice.item));
    openPicker({ title: `选哪一款${app.CATEGORIES[category].label}？`, message, ok: '选这款', options, chosen: options.find(option => option.id === current?.item.id)?.id ?? options[0]?.id ?? '' });
  }

  // ---- 改一样食物（两个画面共用） ----

  const amountOf = (category: FoodCategory): number => category === 'dry' ? 25 : 15;
  const productFood = (category: FoodCategory, product: { brand: string; name: string }): PlanFood =>
    ({ category, brand: product.brand, name: product.name, amount: amountOf(category), unit: 'g', scoopGrams: 0, notes: category === 'freeze' ? [soakNote] : [] });

  /** 餐单页上的一勺多重，每款粮一处；打开页面时从餐单读出来。 */
  let scoops = new Map<string, { text: string; measured: boolean; known: boolean }>();
  const productKey = ({ category, brand, name }: Pick<PlanFood, 'category' | 'brand' | 'name'>) => JSON.stringify([category, brand, name]);
  const scoopText = (food: EditFood) => scoops.get(productKey(food))?.text ?? (food.scoopText || '12');
  const readScoops = () => new Map(bookOf(app).scoops.map(known => [productKey(known), { text: String(known.grams), measured: known.measured, known: true }]));

  function foodActions(meals: () => EditMeal[], refresh: () => void, pick: (food: EditFood) => void): FoodActions {
    const change = (id: string, run: (food: EditFood, meal: EditMeal) => void) => {
      const meal = meals().find(entry => entry.foods.some(food => food.key === id)), food = meal?.foods.find(entry => entry.key === id);
      if (!meal || !food) return;
      run(food, meal);
      refresh();
    };
    return {
      step(id, direction) { change(id, food => stepFood(food, direction)); },
      type(id, text) { change(id, food => { food.text = text.replace(/[^\d.]/g, '').slice(0, 6); }); },
      selectUnit(id, unit) {
        change(id, food => {
          if (unit === 'scoop') food.scoopText = scoopText(food);
          changeUnit(app, food, unit);
        });
      },
      note(id) { change(id, (food, meal) => openNotes(food, slotNames[meal.slot], meals().flatMap(entry => entry.foods), refresh)); },
      pick(id) { change(id, pick); },
      remove(id) { change(id, (food, meal) => { meal.foods = meal.foods.filter(entry => entry !== food); }); }
    };
  }

  // ---- 餐单页 ----

  let snacks: EditMeal = { slot: 'snack', foods: [] };
  let auto = false, plans: EditPlan[] = [], selected = '', latest = '', suggested = false, adding = false, addingMeal = false, renaming = false, opened = '', back = '返回记录';
  const plan = () => plans.find(entry => entry.id === selected)!;
  const plainPlans = (): MealPlan[] => plans.map(({ id, name, meals }) => ({ id, name: name.trim() || '餐单', meals: meals.flatMap(({ slot, foods }) => slot === 'snack' ? [] : [{ slot, foods: foods.map(plainFood) }]) }));
  const content = () => JSON.stringify([auto, snacks.foods.map(food => [plainFood(food), food.text]), ...plans.map(entry => [entry.id, entry.name, entry.meals.map(meal => [meal.slot, meal.foods.map(food => [plainFood(food), food.text, food.scoopText])])])]);

  function totalText(): string {
    const parts = planCategories.flatMap(category => {
      const foods = plan().meals.flatMap(meal => meal.foods).filter(food => food.category === category).map(plainFood);
      if (!foods.length) return [];
      const { label } = app.CATEGORIES[category], units = new Set(foods.map(food => food.unit));
      if (units.size === 1 && !units.has('scoop')) return [foodText(app, { ...foods[0]!, amount: Math.round(foods.reduce((sum, food) => sum + food.amount, 0) * 100) / 100 })];
      return [`${label} 约${app.Utils.formatQuantity(targetsOfPlan(app, { id: '', name: '', meals: [{ slot: 'breakfast', foods }] })[category], '克')}`];
    });
    return parts.join(' · ') || '还没有内容';
  }
  /** 每一顿的同一款粮都用同一个重量。 */
  function shareScoops(): void {
    for (const food of plans.flatMap(entry => entry.meals).flatMap(meal => meal.foods)) {
      if (food.unit !== 'scoop') continue;
      const id = productKey(food);
      if (!scoops.has(id)) scoops.set(id, { text: scoopText(food), measured: false, known: false });
      food.scoopText = scoops.get(id)!.text;
    }
  }
  function scoopRows(): PlanPageView['scoops'] {
    const rows = new Map(plan().meals.flatMap(meal => meal.foods).filter(food => food.unit === 'scoop').map(food => [productKey(food), food.name || app.CATEGORIES[food.category].label]));
    return Array.from(rows, ([id, name]) => {
      const { text, measured, known } = scoops.get(id)!;
      return { key: id, name, text, note: measured ? '按上一袋算的' : known ? '吃完一袋会自动算准' : '先按这个算，吃完一袋会自动算准' };
    });
  }
  const showPage = () => { shareScoops(); withStock(drawPage); };
  function drawPage(): void {
    const current = plan(), used = new Set(current.meals.map(meal => meal.slot)), book = bookOf(app);
    mountPage(<PlanPage key={key} shell={shell} actions={pageActions} view={{
      key, backLabel: back, suggested, adding, addingMeal, renaming, name: current.name, total: totalText(), canStop: book.enabled, auto, scoops: scoopRows(),
      plans: plans.map(({ id, name }) => ({ id, name: name.trim() || '餐单', selected: id === selected })),
      addable: plans.length < maxPlans ? dayKinds.map(kind => ({ kind, name: kindNames[kind] })) : [],
      snacks: snacks.foods.map(food => foodRow(app, food, false)),
      meals: current.meals.flatMap(meal => meal.slot === 'snack' ? [] : [meal as EditMeal & { slot: typeof meal.slot }]).map(meal => ({ slot: meal.slot, label: slotNames[meal.slot], icon: slotIcon(app, meal.slot), foods: meal.foods.map(food => foodRow(app, food, false)) })),
      slots: mealSlots.filter(slot => !used.has(slot)).map(slot => ({ slot, label: slotNames[slot] }))
    }} />);
  }
  function usualProducts(): Partial<Record<FoodCategory, { brand: string; name: string }>> {
    return Object.fromEntries(planCategories.map(category => [category, stockChoices(app, category)[0]?.item] as const).filter(([, item]) => item).map(([category, item]) => [category, { brand: item!.brand, name: item!.name }]));
  }
  function openPage(backLabel = '返回记录'): void {
    if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
    const book = bookOf(app);
    let source = book.plans;
    suggested = false;
    latest = planOn({ ...book, enabled: true }, today())?.id ?? '';
    if (!source.length) {
      const guess = suggestion(app);
      suggested = guess.plans.length > 0;
      const products = usualProducts(), kind = products.dry ? 'dry' : products.can ? 'can' : products.freeze ? 'freeze' : 'dry';
      source = suggested ? guess.plans : [starterPlan(kind, kind, products, Number(app.state.settings.dailyFeedGrams?.dry) || 50)];
      latest = guess.latest || source[0]!.id;
    }
    key++;
    auto = !!book.auto;
    scoops = readScoops();
    snacks = { slot: 'snack', foods: book.snacks.map(food => editFood(food)) };
    plans = source.map(({ id, name, meals }) => ({ id, name, meals: editMeals(meals) }));
    selected = plans.some(entry => entry.id === latest) ? latest : plans[0]!.id;
    adding = addingMeal = renaming = false;
    back = backLabel;
    shareScoops();
    opened = content();
    showPage();
    app.UI.showModal('mealPlanBackdrop', 'closeMealPlanBtn');
    app.UI.enterPage('meal-plan', control => requestClosePage(control.stay));
  }
  function closePage(): void {
    app.UI.hideModal('mealPlanBackdrop');
    app.UI.leavePage();
  }
  function requestClosePage(stay?: () => void): void {
    if (content() === opened) { closePage(); return; }
    app.UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', () => stay?.(), {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: closePage
    });
  }
  /** 保存餐单设置，刷新页面。 */
  function store(done: () => void): void {
    app.Storage.saveToStorage(false, ok => { if (ok) done(); });
    refreshDaily();
  }
  function savePage(): void {
    const wrong = snacks.foods.map(food => foodProblem(app, food)).find(Boolean);
    if (wrong) { tell(wrong); return; }
    for (const entry of plans) {
      const problem = entry.meals.flatMap(meal => meal.foods).map(food => foodProblem(app, food)).find(Boolean);
      const empty = !entry.meals.some(meal => meal.foods.length);
      if (!problem && !empty) continue;
      selected = entry.id;
      showPage();
      tell(problem || `「${entry.name}」还没有写吃什么`);
      return;
    }
    const book = bookOf(app), date = today(), entry = dayEntry(book, date);
    keepPastDays(app, book);
    book.plans = plainPlans().map(({ id, name, meals }) => ({ id, name, meals: inOrder(meals.filter(meal => meal.foods.length)) }));
    book.snacks = snacks.foods.map(plainFood);
    for (const food of book.plans.flatMap(known => known.meals).flatMap(meal => meal.foods)) if (food.unit === 'scoop') setScoop(book, food, food.scoopGrams, scoops.get(productKey(food))!.measured);
    const current = book.plans.find(known => known.id === (entry?.planId || latest)) ?? book.plans[0]!;
    book.enabled = true;
    // 从今天算起，以前的日子不动
    if (!auto) delete book.auto;
    else book.auto ??= { from: date, done: app.Utils.shiftDaysFromDate(date, -1), asks: [], news: [] };
    putDay(book, { ...entry?.date === date ? entry : {}, date, planId: current.id, targets: targetsOfPlan(app, current) });
    rememberToday(app, book);
    keepBook(app, book);
    picks.clear();
    closePage();
    store(() => tell('喂食餐单已保存'));
  }
  const pageActions: PlanPageActions = {
    ...foodActions(() => [...plan().meals, snacks], showPage, food => {
      if (food.category === 'treat' || food.snack) {
        pickSnack(food, '每份餐单都换成这一款。', false, next => { changeSnack(food, next, ''); showPage(); });
        return;
      }
      pickProduct(food.category, food, product => {
        Object.assign(food, product);
        showPage();
      });
    }),
    back: () => requestClosePage(),
    save: savePage,
    selectPlan(id) { selected = id; adding = addingMeal = renaming = false; showPage(); },
    toggleAdding() { adding = !adding; showPage(); },
    addPlan(kind) {
      const known = dayKinds.find(entry => entry === kind)!, id = kind + '-' + Date.now().toString(36), names = new Set(plans.map(entry => entry.name));
      const { name, meals } = starterPlan(id, known, usualProducts(), Number(app.state.settings.dailyFeedGrams?.dry) || 50);
      const free = [name, ...[2, 3, 4, 5].map(count => name + count)].find(option => !names.has(option))!;
      plans.push({ id, name: free, meals: editMeals(meals) });
      selected = id;
      adding = addingMeal = renaming = false;
      showPage();
    },
    toggleRenaming() { renaming = !renaming; showPage(); },
    rename(name) { plan().name = name.slice(0, maxNameLength); showPage(); },
    removePlan() {
      const { id, name } = plan();
      app.UI.openConfirm(`删除「${name}」这一份？`, '保存餐单后生效，以前的喂食记录不变。', '删除', () => {
        plans = plans.filter(entry => entry.id !== id);
        selected = plans[0]!.id;
        showPage();
      });
    },
    addFood(slot) {
      if (slot === 'snack') {
        openPicker({ title: '加哪种零食？', message: '每份餐单都有，写一次就行。', ok: '加进去', chosen: '', options: snackOptions(food => { snacks.foods.push(editFood(food)); showPage(); }, false) });
        return;
      }
      const add = (food: PlanFood) => {
        plan().meals.find(meal => meal.slot === slot)?.foods.push(editFood(food));
        showPage();
      };
      const options: PickOption[] = [
        ...stockChoices(app, 'can').slice(0, 1).map(({ item }) => ({ id: 'can', apply: () => add(wetFood), view: { id: 'can', cover: coverOf(app, item), name: '湿粮', detail: `每次选哪一${item.unit || '罐'}，不写死是哪款` } })),
        ...(['dry', 'freeze'] as const).flatMap(category => productOptions(category, product => add(productFood(category, product))))
      ];
      openPicker({ title: '加哪一样？', message: '零食请加在下面的「零食」里。', ok: '加进去', options, chosen: '' });
    },
    removeMeal(slot) { plan().meals = plan().meals.filter(meal => meal.slot !== slot); showPage(); },
    toggleAddingMeal() { addingMeal = !addingMeal; showPage(); },
    addMeal(slot) {
      const [first] = plan().meals;
      plan().meals = [...plan().meals, { slot, foods: first ? first.foods.map(food => editFood(plainFood(food))) : [] }].sort((a, b) => mealSlots.findIndex(known => known === a.slot) - mealSlots.findIndex(known => known === b.slot));
      addingMeal = false;
      showPage();
    },
    setAuto(on) { auto = on; showPage(); },
    typeScoop(id, text) { scoops.set(id, { text: text.replace(/[^\d.]/g, '').slice(0, 5), measured: false, known: true }); showPage(); },
    stop() {
      app.UI.openConfirm('停用喂食餐单？', '恢复用原来的每日喂食量。写好的餐单会留着，下次还能接着用。', '停用', () => {
        const book = bookOf(app);
        book.enabled = false;
        book.trip = null;
        keepPastDays(app, book);
        putDay(book, { date: today(), planId: '', targets: { dry: 0, can: 0, freeze: 0 } });
        keepBook(app, book);
        closePage();
        store(() => tell('已停用喂食餐单'));
      }, { confirmTone: 'accent' });
    }
  };

  // ---- 记一顿 ----

  /** 上一次记好是什么时候（毫秒）。 */
  let recordedAt = -Infinity;

  /** 按勺喂、算着开着的那袋该空了：先问是不是真的吃完了，免得算到新的一袋上。 */
  function record(slot: RowSlot, entries: MealEntry[], time = '', done: () => void = () => {}): void {
    if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
    const out = entries.map(entry => runningOut(app, entry)).find(found => found?.ask);
    if (!out) { if (write(slot, entries, time, 'keep', null)) done(); return; }
    const { food, choice: { item } } = out, unit = item.unit || '袋', label = app.CATEGORIES[food.category].label;
    const answer = (empty: 'finish' | 'keep') => { if (write(slot, entries, time, empty, out)) done(); };
    app.UI.openConfirm(`这${unit}${label}吃完了吗？`, `按一勺 ${app.Utils.formatNumber(food.scoopGrams, 1)}g 算，「${item.name}」开着的这${unit}该吃完了。还有剩就接着喂，不会算到新的一${unit}上。`, '吃完了', () => answer('finish'), {
      confirmTone: 'accent', alternativeLabel: '还有剩', onAlternative: () => answer('keep')
    });
  }
  function write(slot: RowSlot, entries: MealEntry[], time: string, empty: 'finish' | 'keep', out: RunningOut | null): boolean {
    // 吃完这顿正好一袋：记之前先算一勺多重
    const weighed = out && empty === 'finish' ? weighPack(app, out.choice.item, out.food.amount) : null, before = structuredClone(bookOf(app).scoops);
    const result = recordMeal(app, slot, entries, time, { empty });
    if ('problem' in result) { tell(result.problem); return false; }
    const book = bookOf(app), changes = weighed && !weighed.far;
    if (out && empty === 'keep') keepFeeding(book, out);
    if (out && changes) setScoop(book, out.food, weighed.grams, true);
    rememberToday(app, book);
    keepBook(app, book);
    viewing = '';
    for (const pick of Array.from(picks.keys())) if (pick.startsWith(foodKey(slot, 0).slice(0, -1))) picks.delete(pick);
    recordedAt = performance.now();
    const date = result.logs[0]!.date, label = slotNames[slot];
    // 混合口味写明喂的是哪一种，选错了马上能看见
    const flavors = Array.from(new Set(result.logs.map(log => log.flavorName).filter(Boolean))).join('、'), single = entries.length === 1;
    const what = single && flavors ? ` · ${flavors}` : ` · ${app.Utils.formatQuantity(entries.length, '样')}${flavors && !result.expired ? ' · ' + flavors : ''}`;
    const scoopNote = changes && weighed.grams !== weighed.current ? `，一勺改成约 ${app.Utils.formatNumber(weighed.grams, 1)}g` : '';
    app.Storage.saveToStorage(false, ok => {
      if (!ok) return;
      app.UI.showToast(`已记录${label}${result.undeducted ? '，有的没填净含量，没扣库存' : what}${!result.expired ? '' : single && flavors ? '（已过期）' : '，有已过期的'}${scoopNote}`, '', 'bottom', {
        label: '撤销', duration: 8000,
        onClick() {
          if (!app.Storage.canMutate()) return;
          const undone = result.undo();
          if (undone && out) {
            const current = bookOf(app), old = before.find(known => productKey(known) === productKey(out.food));
            if (old) setScoop(current, old, old.grams, old.measured);
            const known = scoopOf(current, out.food);
            if (known) known.asked = old?.asked;
            keepBook(app, current);
          }
          if (undone) app.Storage.saveToStorage(false, saved => { if (saved) app.UI.showToast('已撤销', '', 'bottom'); });
          else app.UI.showToast('库存已发生其他变化，无法安全撤销；喂食记录已保留', '', 'bottom');
          refreshDaily();
        }
      });
    });
    app.App.selectLogDate(date);
    refreshDaily();
    return true;
  }

  // ---- 「有变化」 ----

  let sheet: { slot: RowSlot; meal: EditMeal; time: string; late: string; /** 今天不喂时，份量加到哪里；null 是照常记。 */ skip: SkipTo | null } | null = null, sheetOpened = '';
  const sheetContent = () => JSON.stringify([sheet?.time, sheet?.meal.foods.map(food => [plainFood(food), food.text, food.scoopText, food.picked])]);
  const showSheet = () => withStock(drawSheet);
  function drawSheet(): void {
    if (!sheet) return;
    const { slot, meal, time, late, skip } = sheet, skipping = skip !== null && slot !== 'snack', actual = app.Utils.normalizeFeedingDateTime(time);
    mountSheet(<MealSheet key={key} shell={shell} actions={sheetActions} view={{
      key, late, time, title: skipping ? slotNames[slot] + '今天不喂' : '记' + slotNames[slot], heading: slot === 'snack' ? '给什么零食' : '这顿吃什么', saveLabel: skipping ? slotNames[slot] + '不喂' : '记' + slotNames[slot], timeText: actual ? app.Utils.formatFeedingDateTime(actual) : '未填写',
      foods: meal.foods.map(food => foodRow(app, food, true)), ready: skipping || meal.foods.length > 0,
      canSkip: slot !== 'snack', skip: skipping ? skipView(app, bookOf(app), today(), slot, skip) : null
    }} />);
  }
  /** early：离这顿还早就点了「记」。 */
  function openSheet(slot: RowSlot, early = false): void {
    const foods = rowToday(app, bookOf(app), today(), slot);
    if (!foods) return;
    const late = isLate(app, slot, slotsToday(app, bookOf(app), today())) ? `${slotNames[slot]}的时间已经过了，确认一下是几点喂的` : early ? `还没到${slotNames[slot]}的时间，确认一下是几点喂的` : '';
    key++;
    scoops = readScoops();
    sheet = { slot, late, skip: null, time: app.Utils.getNowDateTimeStr().replace(' ', 'T'), meal: { slot, foods: foods.map((food, index) => editFood(food, pickedOf(slot, index))) } };
    sheetOpened = sheetContent();
    showSheet();
    app.UI.showModal('mealRecordBackdrop', 'closeMealRecordBtn');
  }
  function closeSheet(): void { app.UI.hideModal('mealRecordBackdrop'); }
  function requestCloseSheet(): void {
    if (sheetContent() === sheetOpened) { closeSheet(); return; }
    app.UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', () => {}, {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: closeSheet
    });
  }
  /** 今天这顿不喂，或者（to 不写）恢复照常喂。 */
  function putSkip(slot: PlanSlot, to?: SkipTo): void {
    const book = bookOf(app);
    skipMeal(book, dayOf(app, book, today()), slot, to);
    rememberToday(app, book);
    keepBook(app, book);
    viewing = to === undefined ? slot : '';
    viewingTime = timeNow();
  }
  function saveSkip(slot: PlanSlot, to: SkipTo): void {
    if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
    const date = today();
    putSkip(slot, to);
    closeSheet();
    const fed = fedOn(app, date), added = (typeof to === 'string' ? to ? [to] : [] : to).filter(other => !fed.has(other));
    const message = `${slotNames[slot]}今天不喂` + (added.length > 2 ? '，分到后面几顿' : added.length ? '，' + added.map(other => `${slotNames[other]}改成 ${mealTextToday(app, bookOf(app), date, other)}`).join('，') : '');
    app.Storage.saveToStorage(false, ok => {
      if (!ok) return;
      app.UI.showToast(message, '', 'bottom', {
        label: '撤销', duration: 8000,
        onClick() {
          if (!app.Storage.canMutate() || today() !== date) return;
          putSkip(slot);
          store(() => app.UI.showToast('已撤销', '', 'bottom'));
        }
      });
    });
    refreshDaily();
  }
  /** 点「不喂」的小卡：问一下再恢复；时间已经过了就是要补记，接着打开「记早餐」。 */
  function askRestore(slot: PlanSlot): void {
    const name = slotNames[slot], late = isLate(app, slot, slotsToday(app, bookOf(app), today()));
    app.UI.openConfirm(late ? `要补记${name}吗？` : `${name}照常喂吗？`, restoreText(app, bookOf(app), today(), slot, late), late ? '补记' + name : '照常喂', () => {
      if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
      putSkip(slot);
      store(() => { if (late) openSheet(slot); else tell(`${name}照常喂`); });
    }, { confirmTone: 'accent' });
  }
  function saveSheet(): void {
    if (!sheet) return;
    if (sheet.skip !== null && sheet.slot !== 'snack') { saveSkip(sheet.slot, sheet.skip); return; }
    const { slot, meal, time } = sheet, { Utils } = app, actual = Utils.normalizeFeedingDateTime(time);
    const problem = meal.foods.map(food => foodProblem(app, food) || (choicesFor(app, plainFood(food), food.picked).length ? '' : `${food.name || app.CATEGORIES[food.category].label}没有库存了，换一款或去掉它`)).find(Boolean);
    if (problem) { tell(problem); return; }
    if (!actual) { tell('请选择喂食时间'); return; }
    if (actual > Utils.getNowDateTimeStr().replace(' ', 'T')) { tell('喂食时间还没到，请改成实际喂的时间'); return; }
    if (Utils.getFeedingDateFromTime(actual) !== today()) { tell('这里只记今天的；以前的请用「＋」补记'); return; }
    record(slot, meal.foods.map(food => ({ food: plainFood(food), picked: food.picked })), actual, closeSheet);
  }
  const sheetActions = {
    ...foodActions(() => sheet ? [sheet.meal] : [], showSheet, food => {
      if (food.category === 'treat' || food.snack) {
        pickSnack(food, '只改这一次，餐单不变。', true, (next, id) => { changeSnack(food, next, id); showSheet(); });
        return;
      }
      const [current] = choicesFor(app, plainFood(food), food.picked);
      if (food.category === 'can') pickCan(`${slotNames[sheet!.slot]}吃哪一罐？`, current?.id ?? '', id => { food.picked = id; showSheet(); });
      else openPicker({ title: `选哪一款${app.CATEGORIES[food.category].label}？`, message: '只改这一次，餐单不变。', ok: '选这款', chosen: current?.id ?? '',
        options: batchOptions(food.category, (id, { brand, name }) => { Object.assign(food, { picked: id, brand, name }); showSheet(); }) });
    }),
    close: requestCloseSheet,
    save: saveSheet,
    toggleSkip() {
      if (!sheet || sheet.slot === 'snack') return;
      sheet.skip = sheet.skip === null ? usualSkip(app, bookOf(app), today(), sheet.slot) : null;
      showSheet();
    },
    chooseSkip(to: SkipTo) { if (sheet) { sheet.skip = to; showSheet(); } },
    changeTime(time: string) { if (sheet) { sheet.time = time; showSheet(); } },
    addFood() {
      const add = (food: PlanFood, picked: string) => { sheet?.meal.foods.push(editFood(food, picked)); showSheet(); };
      openPicker({ title: '加哪一样？', message: '只加这一次，餐单不变。', ok: '加进去', chosen: '', options: sheet?.slot === 'snack' ? snackOptions(add, true) : planCategories.flatMap(category =>
        batchOptions(category, (id, product) => add(category === 'can' ? wetFood : productFood(category, product), id))) });
    }
  };

  // ---- 每日记录的卡片 ----

  const trip = installTrip(app);
  /** 选那顿喂的是哪一罐，补到那一天；选完接着问下一顿，都选完或者中途关掉时一起提示。 */
  function answer(asked: AskedCan, done: Answered[] = []): void {
    if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
    const save = (picked: string) => {
      if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
      const result = answerAsk(app, asked, picked);
      if (result && 'problem' in result) { tellAnswers(done); tell(result.problem); return; }
      const all = [...done, { asked, result }], [next] = allAsks(app);
      app.Storage.saveToStorage(false, ok => { if (ok && !next) tellAnswers(all); });
      refreshDaily();
      if (next) answer(next, all);
    };
    const [current] = stockChoices(app, 'can'), rest = allAsks(app).length - 1;
    openPicker({
      title: `${shortDate(app, asked.date)}${slotNames[asked.slot]}喂的是哪一罐？`, message: '选好就补上记录、扣掉库存。' + (rest > 0 ? `后面还有 ${rest} 顿。` : ''), ok: '就是这个', chosen: current?.id ?? '',
      options: [...batchOptions('can', id => save(id)), { id: 'none', apply: () => save(''), view: { id: 'none', cover: foodCover(app, asked.food, undefined), name: '这顿没喂罐头', detail: '不记录，也不扣库存' } }],
      cancelled: () => tellAnswers(done)
    });
  }
  function tellAnswers(done: readonly Answered[]): void {
    if (!done.length) return;
    const fed = done.filter(({ result }) => result), [{ asked }] = (fed.length ? fed : done) as [Answered];
    const message = !fed.length ? (done.length > 1 ? `${done.length} 顿` : slotNames[asked.slot]) + '没喂罐头，不记录'
      : '已补上' + (fed.length > 1 ? ` ${fed.length} 顿` : slotNames[asked.slot]) + (fed.some(({ result }) => result!.undeducted) ? '，有的没填净含量，没扣库存' : '');
    app.UI.showToast(message, '', 'bottom', {
      label: '撤销',
      onClick() {
        if (!app.Storage.canMutate()) return;
        let undone = 0;
        for (const { asked: ask, result } of done.slice().reverse()) {
          if (result && !result.undo()) break;
          askAgain(app, ask);
          undone++;
        }
        const complete = undone === done.length;
        if (undone) app.Storage.saveToStorage(false, ok => { if (ok && complete) app.UI.showToast('已撤销', '', 'bottom'); });
        if (!complete) app.UI.showToast('库存已发生其他变化，无法安全撤销；喂食记录已保留', '', 'bottom');
        refreshDaily();
      }
    });
  }
  const actions: PlanCardActions = {
    leave: () => { saveNow(); trip.leave(); },
    comeBack: () => trip.back(),
    guide: () => trip.guide(),
    setUp: () => openPage(),
    seeNews() {
      const book = bookOf(app), news = book.auto?.news ?? [];
      // 有罐头要选的那天优先
      const date = (news.filter(day => asksOn(app, day.date).length).at(-1) ?? news.at(-1))?.date;
      if (!book.auto || !date) return;
      if (app.Storage.canMutate()) {
        book.auto.news = [];
        keepBook(app, book);
        app.Storage.saveToStorage(true);
      }
      app.state.dailyDateSelected = true;
      app.App.selectLogDate(date);
      app.UI.renderDailyView!();
      document.querySelector('.daily-detail-card')?.scrollIntoView?.({ block: 'center' });
    },
    answer(slot) {
      const asked = asksOn(app, app.state.selectedLogDate || today()).find(ask => ask.slot === slot);
      if (asked) answer(asked);
    },
    closeHint() {
      keepBook(app, { ...bookOf(app), hintClosed: true });
      app.Storage.saveToStorage(true);
      refreshDaily();
      tell('以后可以在设置页的「每日喂食量」下面找到');
    },
    choosePlan(id) {
      const book = bookOf(app), date = today(), before = planOn(book, date), entry = dayEntry(book, date), next = book.plans.find(known => known.id === id);
      if (!next || !before || next.id === before.id) return;
      // 已经喂过的几顿仍按原来那份算
      const kept = entry?.date === date ? entry.slots : undefined;
      const slots = Object.fromEntries(Array.from(fedOn(app, date).keys(), slot => [slot, kept?.[slot] ?? before.id]));
      const skips = entry?.date === date ? entry.skips : undefined;
      putDay(book, { date, planId: id, targets: targetsOfPlan(app, next), slots, ...skips && { skips } });
      rememberToday(app, book);
      holdBook(app, book);
      viewing = '';
      picks.clear();
      app.UI.renderDailyView!();
      saveSoon();
    },
    view(slot) {
      if (slot !== 'snack' && skippedToday(app, bookOf(app), today()).includes(slot)) { askRestore(slot); return; }
      const [log] = slot === 'snack' ? [] : fedOn(app, today()).get(slot) ?? [];
      if (!log) {
        viewing = slot;
        app.UI.renderDailyView!();
        return;
      }
      const row = Array.from(document.querySelectorAll<HTMLElement>('#dailyFeedTimeline [data-edit-log]')).find(button => button.dataset.editLog === log.id)?.closest('.daily-record');
      row?.scrollIntoView?.({ block: 'center', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    },
    record(slot) {
      // 记完后同一个位置马上变成下一顿的按钮，连点两下会多记一顿
      if (performance.now() - recordedAt < 1000) return;
      const foods = rowToday(app, bookOf(app), today(), slot);
      if (!foods) return;
      if (isLate(app, slot, slotsToday(app, bookOf(app), today()))) { openSheet(slot); return; }
      if (isEarly(app, slot)) { openSheet(slot, true); return; }
      record(slot, foods.map((food, index) => ({ food, picked: pickedOf(slot, index) })));
    },
    adjust: slot => openSheet(slot),
    switchFlavor(slot, id) {
      const index = Number(id.split('|')[1]), food = rowToday(app, bookOf(app), today(), slot)?.[index];
      if (!food) return;
      const usual = choicesFor(app, food), [current] = choicesFor(app, food, pickedOf(slot, index));
      openPicker({
        title: '这次喂哪一种？', message: '只换这一次，餐单不变。', ok: '就喂这个', chosen: current?.id ?? '',
        options: usual.map(choice => ({
          id: choice.id, brand: knownBrand(choice.item), view: { id: choice.id, cover: coverOf(app, choice.item), name: choiceName(choice), detail: choiceDetail(app, choice) },
          apply() {
            if (picksDay !== today()) picks.clear();
            picksDay = today();
            picks.set(id, choice.id);
            viewing = slot;
            app.UI.renderDailyView!();
          }
        }))
      });
    },
    replace(slot, id) {
      const index = Number(id.split('|')[1]), food = rowToday(app, bookOf(app), today(), slot)?.[index];
      if (!food) return;
      if (food.category === 'treat' || food.snack) {
        pickSnack(food, '每份餐单都换成这一款。', false, next => {
          const book = bookOf(app);
          book.snacks[index] = next;
          keepBook(app, book);
          store(() => tell('零食已换成新的这款'));
        });
        return;
      }
      // 这款吃完了：餐单里的这一款都换成新的
      pickProduct(food.category, food, product => {
        const book = bookOf(app);
        for (const entry of book.plans) for (const known of entry.meals.flatMap(one => one.foods)) {
          if (known.category === food.category && sameProduct(known, food)) Object.assign(known, product, { scoopGrams: scoopOf(book, { ...product, category: food.category })?.grams ?? known.scoopGrams });
        }
        keepBook(app, book);
        store(() => tell('餐单已换成新的这款'));
      }, '选好以后，餐单里都换成这一款。');
    }
  };

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    openMealPlan: openPage,
    requestCloseMealPlan: requestClosePage,
    requestCloseMealRecord: requestCloseSheet,
    closeMealPicker: cancelPicker,
    fillMissedMeals() {
      // 正在填东西时不动库存，关掉以后再补
      if (!app.Storage.canMutate() || app.Storage.getPreviewSources() || document.body.classList.contains('modal-open')) return;
      if (!fillMissed(app)) return;
      app.Storage.saveToStorage(true);
      refreshDaily();
    },
    closeMealPlan() {
      if (!document.getElementById('mealPlanBackdrop')!.classList.contains('hidden-view')) closePage();
      closeSheet();
      closePicker();
    },
    mountMealPlan() {
      window.addEventListener('pagehide', saveNow);
      document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
      // 一直开着时，到了下一顿也换过去
      window.setInterval(() => {
        if (!document.hidden && app.state.activeTab === 'daily' && viewingTime && viewingTime !== timeNow() && !document.body.classList.contains('modal-open')) app.UI.renderDailyView!();
      }, 60000);
      for (const [id, close] of [['mealRecordBackdrop', requestCloseSheet], ['mealPickerBackdrop', cancelPicker]] as const) {
        const element = document.getElementById(id)!;
        element.addEventListener('click', event => { if (event.target === element) close(); });
      }
    }
  } satisfies Partial<typeof app.UI>);

  return {
    actions,
    view() {
      if (viewingTime !== timeNow()) {
        viewing = '';
        viewingTime = timeNow();
      }
      const book = bookOf(app);
      return withStock(() => trip.card(book) ?? buildPlanCard(app, viewing, trip.label(book), picksDay === today() ? picks : new Map()));
    }
  };
}
