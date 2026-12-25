// 「添加复诊」底部面板，和「确认开封」同一种面板（DESIGN-SYSTEM.md §5.1）。

import { useState, useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import type { FollowUpSheetView } from './types';

const presets: [number, string][] = [[3, '3天后'], [7, '1周后'], [14, '2周后']];
const daysAfter = (date: string, days: number) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);

export function FollowUpSheet({ view, saving, onSave, onClose }:
  { view: FollowUpSheetView; saving: boolean; onSave(date: string, remind: boolean): void; onClose(): void }) {
  const [date, setDate] = useState(daysAfter(view.today, 7));
  const [remind, setRemind] = useState(true);
  const input = useRef<HTMLInputElement>(null);
  const error = !date ? '请选择复诊日期' : date < view.visitDate ? '复诊日期不能早于就诊日期' : '';
  return (
    <div className="modal-sheet confirm-sheet">
      <div className="delete-log-handle sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone">
        <div><h3 id="followUpSheetTitle" className="confirm-sheet-title">添加复诊</h3><p id="followUpSheetSubtitle" className="delete-log-subtitle">{view.subtitle}</p></div>
      </div>
      <div className="open-date-picker">
        <div className="sheet-card">
          <label className="open-date-field"
            onClick={event => { // 整行都能打开系统日期选择
              if (event.target === input.current || !input.current!.showPicker) return;
              try { input.current!.showPicker(); } catch { input.current!.focus(); }
            }}>
            <span className="open-date-field-label">复诊日期</span>
            <input id="followUpSheetDate" type="date" aria-describedby="followUpSheetError" min={view.visitDate} value={date} aria-invalid={Boolean(error)} ref={input} onChange={event => setDate(event.target.value)} />
            <UiIcon name="chevron-right" className="open-date-field-chevron" />
          </label>
          <div className="open-date-presets" role="group" aria-label="复诊日期快捷选择">
            {presets.map(([days, label]) => {
              const active = date === daysAfter(view.today, days);
              return <button key={days} type="button" className={cx('choice-chip', active && 'active')} data-follow-up-offset={days} aria-pressed={active} onClick={() => setDate(daysAfter(view.today, days))}>{label}</button>;
            })}
          </div>
          <label className="date-sheet-switch">
            <span>前一天提醒<small>只在 App 内提醒，不发送系统通知</small></span>
            <input id="followUpSheetRemind" type="checkbox" role="switch" checked={remind} onChange={event => setRemind(event.target.checked)} />
          </label>
        </div>
        <p id="followUpSheetError" className="open-date-error" role="alert">{error}</p>
      </div>
      <div className="confirm-actions confirm-actions--row">
        <button id="followUpSheetCancel" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={onClose}>取消</button>
        <button id="followUpSheetSave" type="button" className="ios-btn ios-btn-primary btn-grow" disabled={Boolean(error) || saving} aria-busy={saving || undefined} onClick={() => onSave(date, remind)}>保存复诊</button>
      </div>
    </div>
  );
}
