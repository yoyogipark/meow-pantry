// 「有变化」：只改这一顿，餐单不变。

import { useLayoutEffect, useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { CalendarIcon } from '../feed/parts';
import { FoodRow } from './FoodRow';
import { Cross } from './TodayPlan';
import type { MealSheetActions, MealSheetView, MealShell } from './types';

export function MealSheet({ view, actions, shell }: { view: MealSheetView; actions: MealSheetActions; shell: MealShell }) {
  const { skip } = view;
  const sheet = useRef<HTMLFormElement>(null), header = useRef<HTMLDivElement>(null), fields = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    shell.bindScrollDivider(fields.current!, header.current!);
    shell.bindSwipeClose(sheet.current!, actions.close);
  }, []);
  return (
    <form className="modal-sheet meal-sheet" noValidate ref={sheet} onSubmit={event => {
      event.preventDefault();
      actions.save();
    }}>
      <span className="sheet-grip sheet-swipe-zone" aria-hidden="true" />
      <div className="meal-sheet-head sheet-swipe-zone" ref={header}>
        <span className="meal-sheet-icon"><svg width="22" height="22" aria-hidden="true"><use href="#feed-paw" /></svg></span>
        <h3 id="mealRecordTitle">{view.title}</h3>
        <button id="closeMealRecordBtn" type="button" aria-label="关闭" className="icon-btn sheet-close" onClick={actions.close}><Cross /></button>
      </div>
      <div className="meal-sheet-fields" ref={fields}>
        {skip && (
          <section className="meal-card">
            <div className="meal-card-head"><h4 className="meal-title">{skip.heading}</h4><span className="meal-sub">只改今天，餐单不变</span></div>
            <div className={cx('trip-places meal-skip', skip.options.length > 3 && 'meal-skip--four')} role="group" aria-label={skip.heading}>
              {skip.options.map(({ to, label, note, selected }) => <button key={String(to)} type="button" data-skip-to={String(to)} aria-pressed={selected} onClick={() => actions.chooseSkip(to)}><b>{label}</b><small>{note}</small></button>)}
            </div>
          </section>
        )}
        {!skip && view.late && <p className="meal-tip" role="status"><UiIcon name="calendar" size={20} /><span>{view.late}</span></p>}
        {!skip && <section className="meal-card">
          <label className="meal-time-label" htmlFor="mealRecordTime">喂食时间</label>
          <div className="meal-time ios-date-wrap"><span>{view.timeText}</span><CalendarIcon /><input id="mealRecordTime" type="datetime-local" step="60" value={view.time} onChange={event => actions.changeTime(event.currentTarget.value)} /></div>
        </section>}
        {!skip && <section className="meal-card">
          <div className="meal-card-head"><h4 className="meal-title">{view.heading}</h4><span className="meal-sub">只改这一次，餐单不变</span></div>
          {view.foods.map(food => <FoodRow key={food.key} food={food} actions={actions} />)}
          <button id="addMealRecordFoodBtn" type="button" className="meal-add" onClick={actions.addFood}>＋ 加一样</button>
        </section>}
        {view.canSkip && <button id="skipMealBtn" type="button" className="ios-btn-text meal-skip-link" onClick={actions.toggleSkip}>{skip ? '还是要喂 ›' : '这顿今天不喂 ›'}</button>}
      </div>
      <div className="meal-sheet-footer feed-form-footer"><button id="saveMealRecordBtn" type="submit" className="ios-btn ios-btn-primary" disabled={!view.ready}>{view.saveLabel}</button></div>
    </form>
  );
}
