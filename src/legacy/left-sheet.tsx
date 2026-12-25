// 「还剩多少？」：改开着的这件的余量，或者标记吃完。从商品卡片的 ⋮ 菜单打开。

import { consume, mealAmount, openFraction, setLeft } from '../actions/stock';
import { LeftSheet, type LeftActions } from '../ui/dialogs/LeftSheet';
import type { LeftView } from '../ui/dialogs/types';
import { pageMounter } from '../ui/mountPage';
import { unitGrams } from './feed-portion';
import { legacyApp, type LegacyItem } from './globals';
import type { FoodCategory } from '../core/forecast';
import { setScoop } from '../core/meal-plan';
import { bookOf, dailyRate, keepBook } from './meal-plan';
import { countPack, countSwitch, keepCount, type CountedPack } from './piece-count';
import { weighPack, type ScoopResult } from './scoop';
import { coverOf } from './pantry-cards';
import { daysLeft, daysText, gramsText, knownLeft, percentText } from './stock-left';

const levels: [percent: number, label: (unit: string) => string][] = [
  [75, unit => '大半' + unit], [50, () => '一半'], [25, unit => '小半' + unit], [10, () => '快没了'], [0, () => '吃完了']
];
const canUnits = ['罐', '杯', '盒', '瓶', '碗'];

export function installLeftSheet(): void {
  const app = legacyApp();
  const mount = pageMounter('leftSheetBackdrop');
  /** 关掉以后接着做的事（出门回来一样一样对）。 */
  let after: (() => void) | undefined;
  let item: LegacyItem | undefined, opened = 0, saved = '', daily = 0;
  /** 这袋吃完后，倒推出来的一勺多重。 */
  let scoop: ScoopResult | null = null, useScoop = false;
  /** 没填一包几粒的，吃完后数出来的。和一勺多重用同一个开关。 */
  let counted: CountedPack | null = null;
  let text = '', unit: 'g' | '%' = 'g', finishing = false, all = false, logMeal = false, pieces = '', mealDate = '';

  /** 原来的余量，或者选的袋子：按这个比例算，不受显示时四舍五入影响。自己打字后是 null。 */
  let exact: number | null = null;

  const weight = () => unitGrams(app, item!);
  /** 填的数是一整件的多少；没填对时是 NaN。 */
  function typed(): number {
    if (exact !== null) return exact;
    const value = /^\d+(?:\.\d+)?$/.test(text.trim()) ? Number(text) : NaN;
    return unit === 'g' ? value / weight() : value / 100;
  }
  function write(fraction: number): void {
    exact = fraction;
    text = unit === 'g' ? String(Math.round(weight() * fraction * (weight() < 20 ? 10 : 1)) / (weight() < 20 ? 10 : 1)) : String(Math.round(fraction * 1000) / 10);
  }
  const describe = (fraction: number) => [percentText(app, fraction), gramsText(app, item!, fraction), daysText(daysLeft(app, item!, fraction, daily))].filter(Boolean).join(' · ');

  function buildView(): LeftView {
    const { Utils, Domain } = app, current = item!, name = current.unit || '件', stock = Number(current.quantity), known = knownLeft(current);
    const fraction = typed(), tooMuch = fraction > 1 + 1e-9, wrong = text !== '' && !(fraction > 0);
    const full = weight() > 0 ? `一整${name}是 ${Utils.formatNumber(weight(), 1)} 克` : `一整${name}是 100%`;
    const changed = fraction > 0 && !tooMuch && Math.abs(fraction - (known || 1)) > 1e-4;
    const count = all ? stock : 1, left = stock - count, eaten = Number(pieces);
    const single = Domain.isSingleServingUnit(current), number = (grams: number) => Utils.formatNumber(grams, 1);
    return {
      cover: coverOf(app, current), name: [current.brand, current.name].filter(Boolean).join(' '), unit: name, shape: canUnits.includes(name) ? 'can' : 'bag',
      meta: [Utils.formatInventoryItemSpec(current), current.openedDate && Utils.formatCnDateText(current.openedDate).replace(/^\d+年/, '') + '开封', '在库 ' + Utils.formatQuantity(stock, name)].filter(Boolean).join(' · '),
      choices: levels.map(([percent, label]) => ({ percent, label: label(name), selected: percent ? !finishing && Math.abs(fraction * 100 - percent) < 0.05 && changed : finishing })),
      amount: { value: text, unit, units: weight() > 0, hint: weight() > 0 ? '填克数或百分比都行' : '填百分比', error: tooMuch ? '太多了，' + full : wrong ? '请填大于 0 的数' : '' },
      finish: finishing ? {
        choice: stock > 1 ? { all, one: `只这 1 ${name}`, every: `全部 ${Utils.formatQuantity(stock, name)}`, hint: `在库 ${Utils.formatQuantity(stock, name)}，开着 1${name}` } : null,
        meal: single ? { checked: logMeal, note: `补记到 ${Utils.formatCnDateText(mealDate).replace(/^\d+年/, '')}`, pieces, max: count } : null,
        scoop: scoop && count === 1 && scoop.grams !== scoop.current ? {
          checked: useScoop, label: `一勺改成约 ${number(scoop.grams)} 克`,
          note: scoop.far ? `和原来的 ${number(scoop.current)} 克差得有点多，可能有几顿没记` : `这${name}喂了 ${scoop.scoops} 勺，原来写的是 ${number(scoop.current)} 克`
        } : counted && count === 1 ? { checked: useScoop, ...countSwitch(app, current, counted, '这') } : null
      } : null,
      before: finishing ? left > 0 ? `核销后在库还有 ${Utils.formatQuantity(left, name)}，没开封` : '这一批会移到「已核销」' : '原来 ' + (known ? describe(known) : '没记余量'),
      after: !finishing && changed ? describe(fraction) : '',
      ready: finishing ? !(single && logMeal && count > 1) || (Number.isInteger(eaten) && eaten >= 1 && eaten <= count) : changed
    };
  }
  const show = () => { if (item) mount(<LeftSheet key={opened} view={buildView()} actions={actions} />); };

  function open(target: LegacyItem, next?: () => void): void {
    after = next;
    const { grams } = dailyRate(app);
    item = target;
    opened++;
    saved = JSON.stringify(target);
    daily = Number((grams as Record<string, unknown>)[target.category]) || 0;
    unit = weight() > 0 ? 'g' : '%';
    finishing = all = logMeal = false;
    pieces = '';
    scoop = weighPack(app, target);
    counted = scoop ? null : countPack(app, target);
    useScoop = scoop ? !scoop.far : counted !== null;
    // 打开弹窗时的日期，过了零点也按弹窗里写的那天记
    mealDate = app.Utils.getFeedingDate();
    write(knownLeft(target) || 1);
    show();
    app.UI.showModal('leftSheetBackdrop', 'closeLeftSheetBtn');
  }
  function close(): void {
    item = undefined;
    app.UI.hideModal('leftSheetBackdrop');
    const next = after;
    after = undefined;
    next?.();
  }

  function save(): void {
    const { UI, Storage, Utils, state } = app, target = item;
    if (!target || !Storage.canMutate() || !buildView().ready) return;
    if (!state.items.includes(target) || JSON.stringify(target) !== saved) {
      close();
      UI.showToast('库存已变化，请重新打开再改');
      return;
    }
    if (finishing) {
      // 核销后余量会清掉，先记下这件还剩多少
      const count = all ? Number(target.quantity) : 1, date = mealDate, fraction = openFraction(target);
      const meal = logMeal && app.Domain.isSingleServingUnit(target) ? { pieces: count > 1 ? Number(pieces) : 1, date, amountOf: (eaten: number) => mealAmount(app, target, eaten, fraction) } : null;
      const stored = state.settings.mealPlans, weighed = count === 1 && useScoop ? scoop : null;
      if (weighed) {
        const book = bookOf(app);
        setScoop(book, target as LegacyItem & { category: FoodCategory }, weighed.grams, true);
        keepBook(app, book);
      }
      const forget = counted && count === 1 && useScoop ? keepCount(target, counted) : null, learned = forget && counted;
      const done = consume(app, target, count, undefined, meal, ok => {
        if (ok) UI.showToast((meal ? `已核销库存并补记喂食，归属 ${date}，可在每日记录中修改日期` : '已核销 ' + Utils.formatQuantity(count, target.unit || '件')) + (weighed && weighed.grams !== weighed.current ? `，一勺改成约 ${Utils.formatNumber(weighed.grams, 1)} 克` : '')
          + (learned ? `，每${target.unit || '件'}记成约 ${Utils.formatNumber(learned.perItem, 1)} ${learned.unit}` : ''));
      });
      if (!done) {
        state.settings.mealPlans = stored;
        forget?.();
      }
      close();
      if (done) UI.renderAll();
      return;
    }
    const fraction = Math.min(1, typed()), undo = setLeft(app, target, fraction, ok => {
      if (!ok) return;
      UI.showToast(`余量已改为 ${percentText(app, fraction)}`, '', '', {
        label: '撤销',
        onClick() {
          if (!Storage.canMutate()) return;
          if (undo()) Storage.saveToStorage(false, undone => { if (undone) UI.showToast('已撤销'); });
          else UI.showToast('库存已发生其他变化，无法撤销');
          UI.renderAll();
        }
      });
    });
    close();
    UI.renderAll();
  }

  const actions: LeftActions = {
    choose(percent) {
      finishing = percent === 0;
      if (percent) write(percent / 100);
      show();
    },
    type(value) { text = value; exact = null; show(); },
    selectUnit(next) {
      if (next === unit) return;
      const fraction = typed();
      unit = next;
      if (fraction > 0) write(fraction);
      else text = '';
      show();
    },
    finishAll(on) { all = on; pieces = ''; show(); },
    useScoop(on) { useScoop = on; show(); },
    logMeal(on) { logMeal = on; pieces = ''; show(); },
    typePieces(value) { pieces = value; show(); },
    save, close,
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountLeftSheet() {
      const element = document.getElementById('leftSheetBackdrop')!;
      element.addEventListener('click', event => { if (event.target === element) close(); });
    },
    openLeftSheet: open,
    closeLeftSheet: close
  } satisfies Partial<typeof app.UI>);
}
