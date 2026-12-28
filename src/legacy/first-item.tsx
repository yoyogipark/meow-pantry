// 录好第一件自己的商品：收走示例，告诉用户什么时候到期、大约能吃几天，顺便问每日喂食量（和设置里的是同一个数）。

import { setDailyFeed } from '../actions/settings';
import type { FoodCategory } from '../core/forecast';
import { FirstItemSheet, type FirstItemActions } from '../ui/dialogs/FirstItemSheet';
import type { FirstItemView } from '../ui/dialogs/types';
import { pageMounter } from '../ui/mountPage';
import { legacyApp, type LegacyApp, type LegacyItem } from './globals';
import { bookOf } from './meal-plan';

/** 常见的每天克数，点一下就填好。 */
const usual: Record<FoodCategory, number[]> = { dry: [30, 40, 50, 60], can: [80, 100, 160, 200], freeze: [5, 10, 15, 20] };

/** 还没录过自己的商品：库存和流水里都只有示例。 */
export const isFirstItem = ({ state, Domain }: LegacyApp): boolean => {
  const samples = Domain.getSampleItemIds(state.items);
  return state.items.every(item => samples.has(item.id)) && state.stockHistory.every(entry => entry.isSample || samples.has(entry.itemId));
};

export function installFirstItem(): void {
  const app = legacyApp();
  const mount = pageMounter('firstItemBackdrop');
  let item: LegacyItem | undefined, opened = 0, cleared = false, asks = false, text = '';

  const category = () => item!.category as FoodCategory;
  const grams = () => /^\d+$/.test(text.trim()) ? Number(text) : 0;

  /** 能换算成克的口粮才说能吃几天。 */
  function isMeal(target: LegacyItem): boolean {
    return target.category in usual && app.Utils.countsAsMeal(target) && app.Forecast.unitGrams(target) > 0;
  }
  function lasts(perDay: number): string {
    const today = app.Utils.getLocalTodayStr();
    const { days } = app.Forecast.compute(app.state.items, [], { [category()]: perDay }, today, today)[category()];
    return days === null ? '' : Math.round(days) < 1 ? '不到 1 天' : Math.round(days) + ' 天';
  }

  function buildView(): FirstItemView {
    const { Utils, CATEGORIES, state } = app, target = item!, left = target.expDate ? Utils.diffDaysFromToday(target.expDate, Utils.getLocalTodayStr()) : null;
    const perDay = asks ? grams() : Number(state.settings.dailyFeedGrams[category()]) || 0;
    return {
      message: cleared ? '示例已经收走，现在都是你自己的了。' : '',
      expiry: left === null ? null : { date: target.expDate!, note: left > 0 ? `还有 ${Utils.formatNumber(left)} 天` : left === 0 ? '今天到期' : `已过期 ${Utils.formatNumber(-left)} 天` },
      daily: asks ? {
        value: text, choices: usual[category()], hint: `${CATEGORIES[category()].label}，估个数就行，以后在设置里改`, error: text.trim() && !grams() ? '请填大于 0 的整数' : ''
      } : null,
      lasts: isMeal(target) && !bookOf(app).enabled && (asks || perDay > 0) ? perDay > 0 ? lasts(perDay) : '' : null,
      ready: !asks || grams() > 0
    };
  }
  const show = () => { if (item) mount(<FirstItemSheet key={opened} view={buildView()} actions={actions} />); };

  /** 没有可说的（没填日期、也不算天数）就不打开，返回 false。 */
  function open(target: LegacyItem, samplesCleared: boolean): boolean {
    item = target;
    cleared = samplesCleared;
    text = '';
    asks = isMeal(target) && !bookOf(app).enabled && !(Number(app.state.settings.dailyFeedGrams[category()]) > 0);
    const { expiry, lasts: days } = buildView();
    if (!expiry && days === null) { item = undefined; return false; }
    opened++;
    show();
    app.UI.showModal('firstItemBackdrop', asks ? 'closeFirstItemBtn' : 'saveFirstItemBtn');
    return true;
  }
  function close(): void {
    item = undefined;
    app.UI.hideModal('firstItemBackdrop');
  }

  const actions: FirstItemActions = {
    type(value) { text = value; show(); },
    save() {
      if (!item || !buildView().ready || (asks && !app.Storage.canMutate())) return;
      if (asks) setDailyFeed(app, category(), String(grams()));
      close();
      app.UI.renderAll();
    },
    close,
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountFirstItem() {
      const element = document.getElementById('firstItemBackdrop')!;
      element.addEventListener('click', event => { if (event.target === element) close(); });
    },
    openFirstItem: open,
    closeFirstItem: close
  } satisfies Partial<typeof app.UI>);
}
