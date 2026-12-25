// 「还剩多少？」：看着袋子选大概，或者填克数、百分比；吃完了就核销。

import { useLayoutEffect, useRef } from 'react';
import { Photo } from '../components/Photo';
import { cx } from '../cx';
import { useFieldEvent } from '../useFieldEvent';
import type { LeftView } from './types';

export interface LeftActions {
  useScoop(on: boolean): void;
  /** percent 是 0 表示吃完了。 */
  choose(percent: number): void;
  type(text: string): void;
  selectUnit(unit: 'g' | '%'): void;
  finishAll(all: boolean): void;
  logMeal(on: boolean): void;
  typePieces(text: string): void;
  save(): void;
  close(): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}

export function LeftSheet({ view, actions }: { view: LeftView; actions: LeftActions }) {
  const { amount, finish } = view, sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { actions.bindSwipeClose(sheet.current!, actions.close); }, []);
  useFieldEvent(sheet, ['input'], field => {
    if (field.id === 'leftAmount') actions.type(field.value);
    if (field.id === 'leftPieces') actions.typePieces(field.value);
  });
  return (
    <div className="modal-sheet confirm-sheet left-sheet" ref={sheet}>
      <div className="delete-log-handle sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone">
        <h3 id="leftSheetTitle" className="confirm-sheet-title">还剩多少？</h3>
        <p className="confirm-sheet-message">{finish ? '核销吃完的，库存跟着减少' : '选个大概就行。只改余量，不算喂食'}</p>
      </div>
      <div className="sheet-card">
        <div className="left-product sheet-card-row">
          <Photo cover={view.cover} />
          <div><strong>{view.name}</strong><p>{view.meta}</p></div>
        </div>
        <div className="left-choices" role="group" aria-label="大概还剩多少">
          {view.choices.map(({ percent, label, selected }) => (
            <button key={percent} type="button" data-left={percent} aria-pressed={selected} onClick={() => actions.choose(percent)}>
              <Pack shape={view.shape} percent={percent} /><span>{label}</span><small>{percent}%</small>
            </button>
          ))}
        </div>
        {!finish && (
          <div className="confirm-field sheet-card-row">
            <label htmlFor="leftAmount">想更准一点<small id="leftAmountHint" className={cx(amount.error && 'is-error')}>{amount.error || amount.hint}</small></label>
            <span className="left-amount">
              <input id="leftAmount" className="ios-input confirm-field-input" type="text" inputMode="decimal" autoComplete="off" maxLength={7} aria-describedby="leftAmountHint" aria-invalid={Boolean(amount.error)} value={amount.value} />
              {amount.units ? (
                <span className="seg" role="group" aria-label="单位">
                  <button type="button" data-left-unit="g" aria-pressed={amount.unit === 'g'} onClick={() => actions.selectUnit('g')}>g</button>
                  <button type="button" data-left-unit="%" aria-pressed={amount.unit === '%'} onClick={() => actions.selectUnit('%')}>%</button>
                </span>
              ) : <span className="left-unit">%</span>}
            </span>
          </div>
        )}
        {finish?.choice && (
          <div className="confirm-field sheet-card-row">
            <span>核销几{view.unit}<small>{finish.choice.hint}</small></span>
            <span className="seg" role="group" aria-label={'核销几' + view.unit}>
              <button type="button" data-left-finish="one" aria-pressed={!finish.choice.all} onClick={() => actions.finishAll(false)}>{finish.choice.one}</button>
              <button type="button" data-left-finish="all" aria-pressed={finish.choice.all} onClick={() => actions.finishAll(true)}>{finish.choice.every}</button>
            </span>
          </div>
        )}
        {finish?.meal && (
          <label className="confirm-extra sheet-card-row">
            <input id="leftLogMeal" type="checkbox" className="confirm-extra-check" checked={finish.meal.checked} onChange={event => actions.logMeal(event.target.checked)} />
            <span className="confirm-extra-copy"><span className="confirm-extra-label">记入每日记录</span><small className="left-meal-note">{finish.meal.note}</small></span>
          </label>
        )}
        {finish?.meal?.checked && finish.meal.max > 1 && (
          <label className="confirm-field sheet-card-row">
            <span>实际吃了几{view.unit}<small>含已开封余量</small></span>
            <input id="leftPieces" type="number" min="1" max={finish.meal.max} step="1" inputMode="numeric" placeholder="填数量" className="ios-input confirm-field-input" value={finish.meal.pieces} />
          </label>
        )}
        <p id="leftSummary" className="left-summary"><span>{view.before}</span>{view.after && <span>现在 <b>{view.after}</b></span>}</p>
        {finish?.scoop && (
          <label className="date-sheet-switch left-scoop">
            <span>{finish.scoop.label}<small>{finish.scoop.note}</small></span>
            <input id="leftScoop" type="checkbox" role="switch" checked={finish.scoop.checked} onChange={event => actions.useScoop(event.target.checked)} />
          </label>
        )}
      </div>
      <div className="confirm-actions confirm-actions--row">
        <button id="closeLeftSheetBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.close}>取消</button>
        <button id="saveLeftBtn" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={!view.ready} onClick={actions.save}>{finish ? '吃完了' : '保存'}</button>
      </div>
    </div>
  );
}

const outlines = {
  bag: { body: 'M6 10h24l2 28a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z', top: 'M5.5 4.5h25V10h-25z', high: 12, low: 40 },
  can: { body: 'M5 12h26v24a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z', top: 'M4 6.5h28V12H4z', high: 14, low: 39 }
};
/** 装着不同多少粮的袋子或罐子。 */
function Pack({ shape, percent }: { shape: LeftView['shape']; percent: number }) {
  const { body, top, high, low } = outlines[shape], id = `left-pack-${shape}-${percent}`, level = low - (low - high) * percent / 100;
  return (
    <svg className="left-pack" viewBox="0 0 36 44" width="38" height="46" aria-hidden="true" focusable="false">
      <clipPath id={id}><path d={body} /></clipPath>
      <path className="left-pack-body" d={body} />
      {percent > 0 && <path className="left-pack-food" clipPath={`url(#${id})`} d={`M0 ${level}q4.5-3 9 0t9 0 9 0 9 0V44H0z`} />}
      <path className="left-pack-line" d={body} />
      <path className="left-pack-top" d={top} />
      <path className="left-pack-cat" d="m13.5 27.5.7-4 2.3 1.7h3l2.3-1.7.7 4c0 2.5-2 4-4.5 4s-4.5-1.5-4.5-4z" />
    </svg>
  );
}
