// 选开封日期。确认开封和选口味开封共用。

import { useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { dateEvents, useFieldEvent } from '../useFieldEvent';
import type { OpenDateView } from './types';

export function OpenDatePicker({ id, inputId, view, onPick }: { id: string; inputId?: string; view: OpenDateView | null; onPick(date: string): void }) {
  const input = useRef<HTMLInputElement>(null);
  useFieldEvent(input, dateEvents, field => onPick(field.value));
  return (
    <div id={id} className={cx('open-date-picker', !view && 'hidden-view')}>
      <div className="sheet-card">
        <label className="open-date-field" onClick={event => { // 整行都能打开系统日期选择
          if (event.target === input.current || !input.current!.showPicker) return;
          try { input.current!.showPicker(); } catch { input.current!.focus(); }
        }}>
          <span className="open-date-field-label">开封日期</span>
          <input id={inputId} type="date" data-open-date-input="" max={view?.max} aria-invalid={Boolean(view?.error)} value={view?.date ?? ''} ref={input} />
          <UiIcon name="chevron-right" className="open-date-field-chevron" />
        </label>
        <div className="open-date-presets" role="group" aria-label="开封日期快捷选择">
          {view?.presets.map(({ days, label, date, active }) => (
            <button key={days} type="button" className={cx('choice-chip', active && 'active')} data-open-date-offset={days} aria-pressed={active} onClick={() => onPick(date)}>{label}</button>
          ))}
        </div>
      </div>
      <p className="open-date-error" data-open-date-error="" role="alert">{view?.error}</p>
      <p className={cx('open-date-warning', !view?.warning && 'hidden-view')} data-open-date-warning="" role="status">{view?.warning}</p>
    </div>
  );
}

export const OpenDateMessage = ({ message }: { message: OpenDateView['message'] }) => message && <>将记为<strong>{message.day}</strong>{'开封' + message.rest}</>;
