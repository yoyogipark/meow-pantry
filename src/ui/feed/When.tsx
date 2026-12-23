// 喂食时间、餐次，以及凌晨喂的算在哪一天。

import { useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { CalendarIcon, closeOnEscape } from './parts';
import type { FeedActions, FeedView } from './types';

export function When({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { time, meal, attribution, slot } = view, care = slot === 'care';
  const picker = useRef<HTMLDetailsElement>(null);
  return (
    <section className="feed-card feed-card--time">
      <div className="grid-safe feed-date-meal-row">
        <div id="feedActualTimeField" className={cx(care && 'hidden-view')}>
          <label htmlFor="feedActualTime">喂食时间</label>
          <div className="feed-datetime-wrap ios-input">
            <span id="feedActualTimeDisplay">{time.display}</span><CalendarIcon />
            <input id="feedActualTime" type="datetime-local" step="60" aria-describedby="feedDateHint" disabled={care} value={view.values.time} />
          </div>
        </div>
        <div>
          <span id="feedMealSlotLabel" className="feed-meal-label">{meal.label}</span>
          <input id="feedMealSlot" type="hidden" value={slot} />
          <details id="feedMealPicker" className="feed-meal-picker" ref={picker} onKeyDown={closeOnEscape(picker)}>
            <summary className="ios-input" aria-labelledby="feedMealSlotLabel feedMealSelection"><span id="feedMealSelection">{meal.icon && <UiIcon name={meal.icon} />}{meal.text}</span></summary>
            <div id="feedMealChoices" role="group" aria-labelledby="feedMealSlotLabel">
              {/* 「用药·营养·护理」从标题菜单切换，这里不显示 */}
              {meal.choices.map(choice => (
                <button key={choice.id} type="button" hidden={choice.id === 'care'} data-meal-slot={choice.id} aria-pressed={choice.active} onClick={event => {
                  actions.selectSlot(choice.id);
                  picker.current!.open = false;
                  if (event.detail === 0) picker.current!.querySelector('summary')!.focus();
                }}><UiIcon name={choice.icon} />{choice.label}</button>
              ))}
            </div>
          </details>
        </div>
      </div>
      <div id="feedAttribution" className={cx('feed-attribution', !attribution.shown && 'hidden-view', attribution.choosing && 'is-choosing')}>
        <div id="feedAttributionSummary">
          <span id="feedDateHint" aria-live="polite">{attribution.hint}</span>
          <button id="feedAttributionChange" type="button" className={cx(!attribution.canChange && 'hidden-view')} onClick={actions.chooseDate}>{'更改 '}<span aria-hidden="true">›</span></button>
        </div>
        <div id="feedAttributionChoices" className={cx(!attribution.choosing && 'hidden-view')} role="group" aria-label="归属日期">
          {attribution.choices.map(({ date, label, active }) => (
            <button key={date} type="button" data-feed-attribution={date} aria-pressed={active} onClick={() => actions.selectDate(date)}><span>{label}</span></button>
          ))}
        </div>
      </div>
    </section>
  );
}
