// 每日记录里的「今日餐单」：小食堂的样子。遮阳篷下挂着木牌，用来切换餐单；现在这顿是大菜单卡（猫头磁铁），其他几顿是小卡（小磁铁）。
// 喂过的只写几点，吃了什么看下面的当日明细。

import { memo, useLayoutEffect, useRef } from 'react';
import { CatMagnet } from '../components/CatMagnet';
import { HeartMagnet } from '../components/HeartMagnet';
import { Markup } from '../components/Markup';
import { Photo } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { TitleIcon } from '../daily/TitleIcon';
import { AwayCard, TripIcon } from './Trip';
import type { CurrentMeal, MealMini, PlanCardActions, PlanCardView, TodayFood } from './types';

export const TodayPlanCard = memo(function TodayPlanCard({ view, actions }: { view: PlanCardView; actions: PlanCardActions }) {
  if (!view) return null;
  if (view !== 'setup' && view.kind === 'away') return <AwayCard view={view} onEdit={actions.leave} onBack={actions.comeBack} onGuide={actions.guide} />;
  if (view === 'setup') {
    return (
      <section id="dailyMealPlan" className="meal-card meal-setup" aria-label="喂食餐单">
        <span className="meal-icon"><UiIcon name="utensils" size={20} /></span>
        <div><strong className="meal-name">设置喂食餐单</strong><span className="meal-sub">写好每顿，喂完点一下就行</span></div>
        <button id="setUpMealPlanBtn" type="button" className="ios-btn ios-btn-primary ios-btn-s" onClick={actions.setUp}>去设置</button>
        <button id="closeMealPlanHintBtn" type="button" className="meal-remove" aria-label="不再显示" onClick={actions.closeHint}><Cross /></button>
      </section>
    );
  }
  return (
    <section id="dailyMealPlan" className="meal-today" aria-labelledby="dailyMealPlanTitle">
      <div className="meal-pad">
        <i className="meal-awning" aria-hidden="true" />
        {view.plans.length > 0 && (
          <div className={cx('meal-signs', view.plans.length <= 3 && 'meal-signs--few', view.plans.length === 5 && 'meal-signs--5')} role="group" aria-label="今天用哪份餐单">
            {view.plans.map(plan => (
              <button key={plan.id} type="button" className={cx('meal-sign', plan.selected && 'active')} data-meal-plan={plan.id} aria-pressed={plan.selected} onClick={() => actions.choosePlan(plan.id)}>
                <Markup html={plan.iconHtml} /><span>{plan.name}</span>
              </button>
            ))}
          </div>
        )}
        <div className="meal-today-head">
          <TitleIcon tone="plan"><UiIcon name="utensils" /></TitleIcon>
          <h3 id="dailyMealPlanTitle" className="meal-title">今日餐单</h3>
          <span className="meal-head-actions">
            <button id="leaveBtn" type="button" className="ticket-btn" aria-label={view.trip === '出门' ? '出门' : '出门，' + view.trip} onClick={actions.leave}><span className="ticket"><TripIcon name="suitcase" size={18} /><span>{view.trip}</span></span></button>
            <button id="editMealPlanBtn" type="button" className="ios-btn-text" onClick={actions.setUp}>修改 ›</button>
          </span>
        </div>
        <div className={cx('meal-notes', view.side && 'meal-notes--side', !view.current && 'meal-notes--bare')}>
          {view.current && <Current meal={view.current} actions={actions} />}
          {view.others.length > 0 && (
            <div className={cx('meal-others', view.others.length === 1 ? 'meal-others--one' : 'meal-others--' + view.others.length)}>
              {view.others.map(meal => <Mini key={meal.slot} meal={meal} onView={() => actions.view(meal.slot)} />)}
            </div>
          )}
          {view.photos.length > 0 && <div className={cx('meal-preload', !view.current && 'meal-preload--bare')} aria-hidden="true">{view.photos.map(cover => <Photo key={cover.photoId} cover={cover} instant />)}</div>}
        </div>
        {view.news && <div className="meal-news"><span>{view.news}</span><button id="seeMealNewsBtn" type="button" className="ios-btn-text" onClick={actions.seeNews}>看看 ›</button></div>}
      </div>
    </section>
  );
});

export function Cross() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>;
}

function Mini({ meal, onView }: { meal: MealMini; onView(): void }) {
  const { label, fed, skipped, late, usual, times, value } = meal;
  return (
    <button type="button" className={cx('meal-mini', (fed || skipped) && 'meal-mini--fed', skipped && 'meal-mini--skipped', late && 'meal-mini--late')} data-meal-row={meal.slot} aria-label={skipped ? `${label}，今天不喂` : `${label}，${fed ? times ? `已喂 ${times} 次，最近一次` : '已喂' : usual ? '照常' : late ? '还没记' : '还没喂'}，${value.number}${value.unit}`} onClick={onView}>
      {meal.slot === 'snack' ? <HeartMagnet /> : <i className="magnet" />}
      <span className="meal-mini-name">{label}{times && <small>×{times}</small>}{late && <span className={cx('meal-late', usual && 'meal-late--usual')}>{usual ? '照常' : '还没记'}</span>}</span>
      <span className="meal-mini-value">
        {fed && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>}
        {value.number}{value.unit && <small>{value.unit}</small>}
      </span>
    </button>
  );
}

/** 商品名放不下时加上 meal-now--long：字小一点、多一行（几样时收起照片、名字换行），名字写全。藏着的页面量不出来，等显示出来再量。 */
function useFit() {
  const ref = useRef<HTMLDivElement>(null);
  function fit(): void {
    const note = ref.current!;
    note.classList.remove('meal-now--long');
    if (note.classList.contains('meal-now--detail')) return;
    const cut = Array.from(note.querySelectorAll('.meal-product, .meal-line > span:first-child')).some(name => name.scrollHeight > name.clientHeight + 1 || name.scrollWidth > name.clientWidth + 1);
    note.classList.toggle('meal-now--long', cut);
  }
  useLayoutEffect(fit);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return ref;
}

function Current({ meal, actions }: { meal: CurrentMeal; actions: PlanCardActions }) {
  const { slot, foods } = meal, only = foods.length === 1 ? foods[0]! : null, missing = foods.find(food => food.missing);
  // 有口味或备注：商品名、口味、备注各占一行
  const detail = only && (only.flavor || only.how) ? only : null;
  const ref = useFit();
  return (
    <div ref={ref} className={cx('meal-now', !only && 'meal-now--pair', !only && foods.some(food => food.flavor) && 'meal-now--flavors', detail && 'meal-now--detail')} data-meal-card={slot}>
      <CatMagnet />
      {/* 按位置复用：换餐单或换一顿时，同一张照片不重新加载 */}
      <div className={cx('meal-photos', !only && 'meal-photos--pair')}>{foods.slice(0, 2).map((food, index) => <span key={index}><Photo cover={food.cover} instant /></span>)}</div>
      <div className="meal-now-copy">
        <div className="meal-now-head"><UiIcon name={meal.icon} size={20} /><b>{meal.label}</b>{only?.note ? <Note food={only} /> : !only && foods.some(food => food.warning === 'expired') && <span className="meal-note meal-note--expired">有已过期的</span>}</div>
        {only
          ? <>
            {only.amount.number && <div className={cx('meal-amount', only.amount.number.length > 2 && 'meal-amount--long')}>{only.amount.number}<small>{only.amount.unit}</small></div>}
            {detail
              ? <>
                <div className={cx('meal-product', detail.flavor && 'meal-product--of')} title={detail.name}>{detail.product}</div>
                <Flavor food={detail} slot={slot} actions={actions} />
                {detail.how && <div className="meal-how-text">{detail.how}</div>}
              </>
              : <>
                <div className={cx('meal-product', only.note && only.amount.number && 'meal-product--noted')} title={only.name}>{only.name}</div>
                {only.note && <Note food={only} below />}
              </>}
          </>
          : foods.map((food, index) => (
            <div key={index} className="meal-line-group">
              <div className="meal-line">
                <span title={food.name}>{food.product}{!food.flavor && food.how && <span className="meal-line-how">{food.how}</span>}</span>
                {food.warning === 'missing' ? <Note food={food} /> : <b>{food.amount.number}<small>{food.amount.unit}</small></b>}
              </div>
              {food.flavor && <div className="meal-line-sub"><Flavor food={food} slot={slot} actions={actions} />{food.how && <span>{food.how}</span>}</div>}
            </div>
          ))}
      </div>
      <div className="meal-actions">
        {missing
          ? <button type="button" className="ios-btn ios-btn-primary ios-btn-log" data-meal-replace={slot} onClick={() => actions.replace(slot, missing.key)}>{missing.missing}</button>
          : <button type="button" className="ios-btn ios-btn-primary ios-btn-log" data-meal-record={slot} disabled={!meal.ready} onClick={() => actions.record(slot)}>记{meal.label}</button>}
        <button type="button" className="ios-btn-text" data-meal-adjust={slot} onClick={() => actions.adjust(slot)}>有变化 ›</button>
      </div>
    </div>
  );
}

/** 混合口味这次喂的那种；还有别的能选时点一下换。 */
function Flavor({ food: { key, flavor }, slot, actions }: { food: TodayFood; slot: CurrentMeal['slot']; actions: PlanCardActions }) {
  if (!flavor) return null;
  return flavor.canSwitch
    ? <button type="button" className="ios-btn-text meal-flavor" data-meal-flavor={slot} aria-label={`${flavor.name}，换一种`} onClick={() => actions.switchFlavor(slot, key)}>{flavor.name} ›</button>
    : <div className="meal-flavor">{flavor.name}</div>;
}

/** below：大卡窄的时候（和小卡并排、小屏手机），说明换到商品名下面。两处只显示一处。 */
function Note({ food, below }: { food: TodayFood; below?: boolean }) {
  return <span className={cx('meal-note', below && 'meal-note--below', food.warning && 'meal-note--' + food.warning)}>{food.note}</span>;
}
