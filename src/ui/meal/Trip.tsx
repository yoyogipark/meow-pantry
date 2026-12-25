// 出门：今日餐单换成的「出门中」卡片，填日期的弹窗，回来对余量的弹窗。

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { CatMagnet } from '../components/CatMagnet';
import { Photo } from '../components/Photo';
import { cx } from '../cx';
import { TitleIcon } from '../daily/TitleIcon';
import { dateEvents, useFieldEvent } from '../useFieldEvent';
import type { AwayCardView, BackSheetView, LeaveSheetView, TripPlaceName } from './types';

export interface TripActions {
  setDate(which: 'from' | 'to', date: string): void;
  setDays(days: number): void;
  setPlace(place: TripPlaceName): void;
  setPlan(id: string): void;
  save(): void;
  /** 喂养说明图。 */
  guide(): void;
  /** 不出门了。 */
  cancelTrip(): void;
  change(key: string, on: boolean): void;
  type(key: string, text: string): void;
  arrive(): void;
  close(): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}

const shapes: Record<'suitcase' | TripPlaceName, ReactNode> = {
  suitcase: <><path className="is-fill" d="M9 13h22a3 3 0 0 1 3 3v15a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V16a3 3 0 0 1 3-3z" /><path d="M15 13V9.5A2.5 2.5 0 0 1 17.5 7h5A2.5 2.5 0 0 1 25 9.5V13M13 13v21M27 13v21" /><path className="is-cat" d="m16.8 25.5.5-3 1.7 1.3h2l1.7-1.3.5 3c0 1.9-1.5 3-3.2 3s-3.2-1.1-3.2-3z" /></>,
  home: <><path className="is-body" d="M6 19 20 7l14 12v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z" /><path className="is-fill" d="M12 29h16l-2 4.5H14z" /><path className="is-face" d="m15.5 24.5.7-4.2 2.3 1.8h3l2.3-1.8.7 4.2c0 .8-.2 1.5-.5 2h-8c-.3-.5-.5-1.2-.5-2z" /></>,
  carry: <><path className="is-body" d="M7 16h26v15a3 3 0 0 1-3 3H10a3 3 0 0 1-3-3z" /><path d="M14 16v-3.5A3.5 3.5 0 0 1 17.5 9h5a3.5 3.5 0 0 1 3.5 3.5V16" /><path className="is-fill" d="M12 21h16v8H12z" /><path d="M16 21v8M20 21v8M24 21v8" /></>,
  host: <><path className="is-body" d="M5 21h30l-3.5 11a3 3 0 0 1-2.9 2H11.4a3 3 0 0 1-2.9-2z" /><path className="is-fill" d="M8 21c1-6 6-9 12-9s11 3 12 9z" /><path d="M16 27.5h8" /></>
};
export function TripIcon({ name, size }: { name: keyof typeof shapes; size: number }) {
  return <svg className="trip-icon" viewBox="0 0 40 40" width={size} height={size} aria-hidden="true" focusable="false">{shapes[name]}</svg>;
}

export function AwayCard({ view, onEdit, onBack, onGuide }: { view: AwayCardView; onEdit(): void; onBack(): void; onGuide(): void }) {
  return (
    <section id="dailyMealPlan" className="meal-today" aria-labelledby="dailyMealPlanTitle">
      <div className="meal-pad">
        <i className="meal-awning" aria-hidden="true" />
        <div className="meal-today-head">
          <TitleIcon tone="plan"><TripIcon name="suitcase" size={18} /></TitleIcon>
          <h3 id="dailyMealPlanTitle" className="meal-title">出门中</h3>
          <button id="editTripBtn" type="button" className="ios-btn-text" onClick={onEdit}>改日期 ›</button>
        </div>
        <div className="meal-notes">
          <div className="meal-now trip-now">
            <CatMagnet />
            <div className="meal-photos"><span><i className="trip-suitcase"><TripIcon name="suitcase" size={46} /></i></span></div>
            <div className="meal-now-copy">
              <div className="meal-now-head"><b>{view.day}</b><span className="meal-note">{view.until}</span></div>
              <div className={cx('meal-amount', !view.number && 'trip-word')}>{view.number}<small>{view.word}</small></div>
              <div className="meal-product">{view.place}</div>
            </div>
            <div className="meal-actions"><button id="tripBackBtn" type="button" className="ios-btn ios-btn-primary ios-btn-log" onClick={onBack}>回来了</button><button id="tripGuideBtn" type="button" className="ios-btn-text" onClick={onGuide}>喂养说明 ›</button></div>
          </div>
          {view.notes.length > 0 && (
            <div className={cx('meal-others', view.notes.length === 1 && 'meal-others--one')}>
              {view.notes.map(({ label, number, unit }, index) => (
                <div key={label} className="meal-mini" data-trip-note={index % 3}>
                  <i className="magnet" /><span className="meal-mini-name">{label}</span><span className="meal-mini-value">{number}{unit && <small>{unit}</small>}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Shell({ title, message, actions, footer, children }: { title: string; message: string; actions: TripActions; footer: ReactNode; children: ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { actions.bindSwipeClose(sheet.current!, actions.close); }, []);
  return (
    <div className="modal-sheet confirm-sheet trip-sheet" ref={sheet}>
      <div className="sheet-grip sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone"><h3 id="tripTitle" className="confirm-sheet-title">{title}</h3><p className="confirm-sheet-message">{message}</p></div>
      <div className="sheet-card">{children}</div>
      <div className="confirm-actions confirm-actions--row">{footer}</div>
    </div>
  );
}

/** 整行都能点开系统的日期选择。 */
function DateRow({ id, label, text, note, value, min, onPick }: { id: string; label: string; text: string; note: string; value: string; min?: string; onPick(date: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  useFieldEvent(input, dateEvents, field => onPick(field.value));
  return (
    <label className="trip-row">
      <span>{label}</span><b>{text}<small>{note}</small><i aria-hidden="true">›</i></b>
      <input id={id} type="date" min={min} aria-label={label} value={value} ref={input} onClick={() => { try { input.current!.showPicker(); } catch { /* 浏览器自己会打开 */ } }} />
    </label>
  );
}

const places: [TripPlaceName, string, string][] = [['home', '在家', '有人上门喂'], ['carry', '寄养', '自己带粮'], ['host', '寄养', '吃对方的']];

export function LeaveSheet({ view, actions }: { view: LeaveSheetView; actions: TripActions }) {
  const plan = useRef<HTMLSelectElement>(null);
  return (
    <Shell title={view.editing ? '改出门日期' : '要出门？'} message="这几天不用一顿一顿记，回来再对一下" actions={actions} footer={<>
      <button id="closeTripBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={view.editing ? actions.cancelTrip : actions.close}>{view.editing ? '不出门了' : '取消'}</button>
      <button id="saveTripBtn" type="button" className="ios-btn ios-btn-primary btn-grow" onClick={actions.save}>{view.editing ? '保存' : '出门'}</button>
    </>}>
      <DateRow id="tripFrom" label="出发" {...view.from} onPick={date => actions.setDate('from', date)} />
      <DateRow id="tripTo" label="回家" {...view.to} onPick={date => actions.setDate('to', date)} />
      <div className="trip-days" role="group" aria-label="出门几天">
        {view.days.map(({ days, label, selected }) => <button key={days} type="button" className={cx('choice-chip', selected && 'active')} data-trip-days={days} aria-pressed={selected} onClick={() => actions.setDays(days)}>{label}</button>)}
      </div>
      <div className="trip-places" role="group" aria-label="猫在哪里">
        {places.map(([place, name, how]) => (
          <button key={place} type="button" data-trip-place={place} aria-pressed={view.place === place} onClick={() => actions.setPlace(place)}><TripIcon name={place} size={40} /><span>{name}</span><small>{how}</small></button>
        ))}
      </div>
      {view.plans.length > 1 && view.place !== 'host' && (
        <label className="trip-row">
          <span>按哪份餐单</span><b>{view.plans.find(({ id }) => id === view.planId)?.name}<i aria-hidden="true">›</i></b>
          <select id="tripPlan" aria-label="按哪份餐单" value={view.planId} ref={plan} onChange={event => actions.setPlan(event.target.value)}>{view.plans.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select>
        </label>
      )}
      {view.editing && <button id="tripGuideRow" type="button" className="trip-row trip-row--button" onClick={actions.guide}><span>喂养说明</span><b>发给帮忙的人<i aria-hidden="true">›</i></b></button>}
      <div id="tripNeeds" className="trip-needs">
        {view.place === 'host' ? <p>吃对方的粮，家里的库存不动</p> : view.needs.map(({ label, amount, enough, text }) => (
          <p key={label}><span>{label}{view.place === 'carry' ? '带' : '大约要'} <b>{amount}</b>{view.place === 'carry' && ' 就够'}</span><span className={enough === null ? '' : enough ? 'is-enough' : 'is-short'}>{enough && '✓ '}{text}</span></p>
        ))}
      </div>
    </Shell>
  );
}

export function BackSheet({ view, actions }: { view: BackSheetView; actions: TripActions }) {
  const list = useRef<HTMLDivElement>(null);
  useFieldEvent(list, ['input'], field => { if (field.dataset.tripAmount) actions.type(field.dataset.tripAmount, field.value); });
  return (
    <Shell title="回来啦" message="看看袋子，和算的差不多就不用改" actions={actions} footer={<>
      <button id="closeTripBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.close}>还没回来</button>
      <button id="arriveBtn" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={!view.ready} onClick={actions.arrive}>对好了</button>
    </>}>
      <div ref={list}>
        {view.foods.map(food => (
          <div key={food.key} className="trip-food" data-trip-food={food.key}>
            <Photo cover={food.cover} />
            <div><strong>{food.name}</strong><p className={cx(food.error && 'is-error')}>{food.error || food.detail}</p></div>
            {food.field !== null && <span className="trip-field">吃了<input className="ios-input confirm-field-input" type="text" inputMode="decimal" autoComplete="off" maxLength={6} aria-label={food.name + '吃了多少'} data-trip-amount={food.key} value={food.field} />{food.unit}</span>}
            {food.canChange && (
              <span className="seg" role="group" aria-label={food.name}>
                <button type="button" aria-pressed={!food.changing} onClick={() => actions.change(food.key, false)}>差不多</button>
                <button type="button" aria-pressed={food.changing} onClick={() => actions.change(food.key, true)}>改一下</button>
              </span>
            )}
          </div>
        ))}
      </div>
      <p className="trip-summary">{view.summary}</p>
    </Shell>
  );
}
