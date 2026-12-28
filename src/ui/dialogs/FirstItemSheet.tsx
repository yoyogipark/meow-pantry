// 「第一件录好了」：到期日期、每日喂食量、大约能吃几天。只在录第一件自己的商品后出现一次。

import { useLayoutEffect, useRef } from 'react';
import { cx } from '../cx';
import { useFieldEvent } from '../useFieldEvent';
import type { FirstItemView } from './types';

export interface FirstItemActions {
  type(value: string): void;
  save(): void;
  close(): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}

export function FirstItemSheet({ view, actions }: { view: FirstItemView; actions: FirstItemActions }) {
  const { expiry, daily, lasts } = view, sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { actions.bindSwipeClose(sheet.current!, actions.close); }, []);
  useFieldEvent(sheet, ['input'], field => { if (field.id === 'firstDaily') actions.type(field.value); });
  return (
    <div className="modal-sheet confirm-sheet first-item-sheet" ref={sheet}>
      <div className="sheet-grip sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone">
        <h3 id="firstItemTitle" className="confirm-sheet-title">第一件录好了</h3>
        {view.message && <p className="confirm-sheet-message">{view.message}</p>}
      </div>
      <div className="sheet-card">
        {expiry && <div className="sheet-card-row confirm-fact"><span>到期日期</span><strong>{expiry.date}<small>{expiry.note}</small></strong></div>}
        {daily && (
          <div className="first-daily sheet-card-row">
            <div className="confirm-field">
              <label htmlFor="firstDaily">每日喂食量<small id="firstDailyHint" className={cx(daily.error && 'is-error')}>{daily.error || daily.hint}</small></label>
              <span className="left-amount">
                <input id="firstDaily" className="ios-input confirm-field-input" type="text" inputMode="numeric" autoComplete="off" maxLength={4} placeholder="克数" aria-describedby="firstDailyHint" aria-invalid={Boolean(daily.error)} value={daily.value} />
                <span className="left-unit">g</span>
              </span>
            </div>
            <div className="first-daily-choices" role="group" aria-label="常见的每日喂食量">
              {daily.choices.map(grams => <button key={grams} type="button" className="choice-chip" data-first-daily={grams} aria-pressed={daily.value === String(grams)} onClick={() => actions.type(String(grams))}>{grams}g</button>)}
            </div>
          </div>
        )}
        {lasts !== null && <div id="firstLasts" className="sheet-card-row confirm-fact"><span>大约能吃</span><strong className={cx(lasts && 'is-accent')}>{lasts || '—'}</strong></div>}
      </div>
      <div className="confirm-actions confirm-actions--row">
        {daily && <button id="closeFirstItemBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.close}>以后再说</button>}
        <button id="saveFirstItemBtn" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={!view.ready} onClick={actions.save}>{daily ? '就这样' : '知道了'}</button>
      </div>
    </div>
  );
}
