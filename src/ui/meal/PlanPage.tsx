// 喂食餐单页：每份餐单里有哪几顿、每顿吃什么。整页表单（DESIGN-SYSTEM.md §21）。

import { useLayoutEffect, useRef } from 'react';
import { CatHead } from './CatHead';
import { UiIcon } from '../components/UiIcon';
import { FoodRow } from './FoodRow';
import type { MealShell, PlanPageActions, PlanPageView } from './types';

export function PlanPage({ view, actions, shell }: { view: PlanPageView; actions: PlanPageActions; shell: MealShell }) {
  const sheet = useRef<HTMLDivElement>(null), tag = useRef<HTMLElement>(null), float = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    sheet.current!.scrollTop = 0;
    const mounted = shell.mountFloatBack({ button: float.current!, tag: tag.current!, root: sheet.current!, onBack: actions.back });
    return () => mounted?.disconnect();
  }, []);
  return (
    <div className="modal-sheet meal-page" ref={sheet}>
      <button type="button" className="form-float-back" aria-label={view.backLabel} aria-hidden="true" tabIndex={-1} ref={float}><UiIcon name="chevron-left" size={20} /></button>
      <div className="form-page-bar">
        <button id="closeMealPlanBtn" type="button" className="back-pill" aria-label={view.backLabel} onClick={actions.back}><UiIcon name="chevron-left" /><span>{view.backLabel}</span></button>
      </div>
      <header className="page-hero-header hang-tag form-hang-tag" ref={tag}>
        <div className="page-hero-copy"><h2 id="mealPlanTitle" className="page-title">喂食餐单</h2><p className="daily-support">改动从下一顿开始，以前的记录不变</p></div>
        <CatHead />
      </header>
      <form className="meal-page-body" noValidate onSubmit={event => {
        event.preventDefault();
        actions.save();
      }}>
        {view.suggested && <p className="meal-tip"><UiIcon name="sparkles" size={20} /><span>已按最近 7 天的记录先填好，核对一下就能保存。</span></p>}
        <div className="meal-kinds" role="group" aria-label="餐单">
          {view.plans.map(plan => <button key={plan.id} type="button" className="choice-chip" data-plan-tab={plan.id} aria-pressed={plan.selected} onClick={() => actions.selectPlan(plan.id)}>{plan.name}</button>)}
          {view.addable.length > 0 && <button id="addMealPlanBtn" type="button" className="choice-chip choice-chip--add" aria-expanded={view.adding} onClick={actions.toggleAdding}>＋ 加一种</button>}
        </div>
        {view.adding && (
          <div className="meal-kinds meal-kinds--choices" role="group" aria-label="加哪一种">
            {view.addable.map(option => <button key={option.kind} type="button" className="choice-chip" data-plan-kind={option.kind} onClick={() => actions.addPlan(option.kind)}>{option.name}</button>)}
          </div>
        )}
        <section className="meal-card meal-plan-card" aria-labelledby="mealPlanName">
          <div className="meal-plan-head">
            {view.renaming
              ? <input id="mealPlanName" className="meal-name-input" type="text" maxLength={6} aria-label="餐单名称" autoFocus value={view.name} onChange={event => actions.rename(event.currentTarget.value)} onBlur={actions.toggleRenaming} />
              : <button id="renameMealPlanBtn" type="button" className="meal-plan-name" aria-label={'改名：' + view.name} onClick={actions.toggleRenaming}><span id="mealPlanName">{view.name}</span><UiIcon name="pencil" size={16} /></button>}
            <span id="mealPlanTotal" className="meal-sub">每天 {view.total}</span>
          </div>
          {view.meals.map(meal => (
            <div key={meal.slot} className="meal-section" data-plan-meal={meal.slot} role="group" aria-label={meal.label}>
              <div className="meal-section-head">
                <UiIcon name={meal.icon} size={20} /><h3>{meal.label}</h3>
                <button type="button" className="ios-btn-text" data-add-food={meal.slot} onClick={() => actions.addFood(meal.slot)}>＋ 加一样</button>
              </div>
              {/* 按位置复用：换一份餐单时，同一张照片不重新加载 */}
              {meal.foods.map((food, index) => <FoodRow key={index} food={food} actions={actions} />)}
              {!meal.foods.length && <button type="button" className="meal-empty" onClick={() => actions.removeMeal(meal.slot)}>还没有内容，去掉这一顿</button>}
            </div>
          ))}
          {view.slots.length > 0 && !view.addingMeal && <button id="addMealBtn" type="button" className="meal-add" onClick={actions.toggleAddingMeal}>＋ 加一顿</button>}
          {view.addingMeal && (
            <div className="meal-kinds meal-kinds--meals" role="group" aria-label="加哪一顿">
              {view.slots.map(option => <button key={option.slot} type="button" className="choice-chip" data-add-meal={option.slot} onClick={() => actions.addMeal(option.slot)}>{option.label}</button>)}
            </div>
          )}
        </section>
        {view.scoops.length > 0 && (
          <section className="meal-card meal-scoop-card" aria-labelledby="mealScoopTitle">
            <div className="meal-section-head"><UiIcon name="scoop" size={20} /><h3 id="mealScoopTitle">一勺多重</h3></div>
            {view.scoops.map(scoop => (
              <label key={scoop.key} className="meal-scoop">
                <span><b>{scoop.name}</b><small>{scoop.note}</small></span>
                <span className="meal-scoop-amount">约<input type="text" inputMode="decimal" value={scoop.text} placeholder="12" aria-label={scoop.name + '一勺多少克'} onChange={event => actions.typeScoop(scoop.key, event.currentTarget.value)} />g</span>
              </label>
            ))}
          </section>
        )}
        <section className="meal-card meal-snack-card" data-plan-meal="snack" aria-labelledby="mealSnackTitle">
          <div className="meal-section-head">
            <UiIcon name="cookie" size={20} /><h3 id="mealSnackTitle">零食 <span className="meal-sub">每份餐单都有</span></h3>
            <button type="button" className="ios-btn-text" data-add-food="snack" onClick={() => actions.addFood('snack')}>＋ 加一样</button>
          </div>
          {view.snacks.map((food, index) => <FoodRow key={index} food={food} actions={actions} />)}
          {!view.snacks.length && <p className="meal-sub">每天都给的零食写在这里，今日餐单上点一下就能记</p>}
        </section>
        <section className="meal-card meal-auto-card">
          <label className="date-sheet-switch">
            <span>照常喂不用记<small>没记的几顿，第二天按餐单补上</small></span>
            <input id="autoFeedSwitch" type="checkbox" role="switch" checked={view.auto} onChange={event => actions.setAuto(event.target.checked)} />
          </label>
        </section>
        <p className="meal-sub meal-page-note">保存后代替设置里的「每日喂食量」</p>
        {(view.plans.length > 1 || view.canStop) && (
          <div className="meal-page-links">
            {view.plans.length > 1 && <button type="button" className="ios-btn-text is-danger" data-action="remove-meal-plan" onClick={actions.removePlan}>删除「{view.name}」</button>}
            {view.canStop && <button type="button" className="ios-btn-text" data-action="stop-meal-plan" onClick={actions.stop}>停用餐单</button>}
          </div>
        )}
        <div className="meal-page-footer feed-form-footer"><button id="saveMealPlanBtn" type="submit" className="ios-btn ios-btn-primary">保存餐单</button></div>
      </form>
    </div>
  );
}
