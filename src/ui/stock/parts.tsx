// 录入 / 编辑商品表单共用的小部件。

import { useLayoutEffect, useRef, type ReactNode, Ref } from 'react';
import { cx } from '../cx';
import { useToggledClass } from '../useToggledClass';
import type { Choice, StockShell } from './types';

export const Required = ({ id, hidden, className }: { id?: string; hidden?: boolean; className?: string }) =>
  <span id={id} className={cx('stock-form-required', className, hidden && 'hidden-view')}>*</span>;

/** 下拉框。内容由表单统一读取，见 StockForm。 */
export function Select({ id, value, choices, label, disabled, required, className }: {
  id: string; value: string; choices: Choice[]; label?: string; disabled?: boolean; required?: boolean; className?: string;
}) {
  return (
    <select id={id} className={cx('ios-input', className)} value={value} aria-label={label} disabled={disabled} required={required}>
      {choices.map(choice => <option key={choice.value} value={choice.value} hidden={choice.hidden}>{choice.label}</option>)}
    </select>
  );
}

/** 横向滑动、两边渐隐的一行（controls.css 16b）。 */
export function ScrollRow({ id, className, label, labelledBy, hidden = false, shell, children }: {
  id?: string; className: string; label?: string; labelledBy?: string; hidden?: boolean; shell: StockShell; children: ReactNode;
}) {
  const outer = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { shell.bindHScroll(outer.current!); }, []);
  useToggledClass(outer, 'hidden-view', hidden);
  return (
    <div className={className} ref={outer}>
      <div id={id} className="quick-pick-row hscroll-track" role="group" aria-label={label} aria-labelledby={labelledBy}>{children}</div>
    </div>
  );
}

/** 输入框下面的一行快捷选项（docs/design/stock-form.md §10.1）。 */
export function QuickPicks({ id, label, values, current, attribute, shell, onPick }: {
  id: string; label: string; values: string[]; current: string; attribute: 'brand' | 'location' | 'channel'; shell: StockShell; onPick(value: string): void;
}) {
  return (
    <ScrollRow id={id} className="quick-pick hscroll" label={label} hidden={!values.length} shell={shell}>
      {values.map(value => (
        <button key={value} type="button" className="choice-chip" {...{ ['data-pick-' + attribute]: value }} aria-pressed={value === current} onClick={() => onPick(value)}>{value}</button>
      ))}
    </ScrollRow>
  );
}

/** 带标签的快捷选项：常用规格、常用保质期。 */
export function LabeledPicks({ id, labelId, optionsId, label, hidden, shell, children }: {
  id: string; labelId: string; optionsId: string; label: string; hidden?: boolean; shell: StockShell; children: ReactNode;
}) {
  return (
    <div id={id} className={cx('quick-pick quick-pick--labeled', hidden && 'hidden-view')}>
      <span id={labelId} className="quick-pick-label">{label}</span>
      <ScrollRow className="hscroll" labelledBy={labelId} shell={shell}><div id={optionsId} className="quick-pick-options">{children}</div></ScrollRow>
    </div>
  );
}

/** 两三个选项的小分段：主食 / 零食、日期类型、密封方式。 */
export function Segments<Value extends string>({ id, label, attribute, data, value, options, disabled, className, onSelect }: {
  id: string; label: string; attribute: string; data?: Record<string, string>; value: Value; options: { value: Value; label: string; id?: string }[];
  disabled?: boolean; className?: string; onSelect(value: Value): void;
}) {
  return (
    <div id={id} className={cx('seg', className)} role="group" aria-label={label} {...data}>
      {options.map(option => (
        <button key={option.value} id={option.id} type="button" {...{ [attribute]: option.value }} aria-pressed={option.value === value} disabled={disabled} onClick={() => onSelect(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}

export function Icon({ size, stroke = 1.8, children }: { size: number; stroke?: number; children: ReactNode }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">{children}</svg>
  );
}

/** 日期框：显示统一样式的文字，点到的是系统的日期选择。 */
export function DateBox({ id, value, pending, badge, invalid, describedBy, disabled, required, min, max, input, onClick }: {
  id: string; value: string; pending?: boolean; badge?: ReactNode; invalid?: boolean; describedBy?: string; disabled?: boolean;
  required?: boolean; min?: string; max?: string; input?: Ref<HTMLInputElement>; onClick?(): void;
}) {
  return (
    <div className={cx('ios-date-wrap', pending && 'stock-form-date-pending')}>
      <span id={id + 'Text'} className={cx('ios-date-display', !value && 'is-placeholder')}>{value || '选择日期'}</span>
      {badge}
      <svg className="stock-date-icon" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <use href="#stock-calendar-icon" />
      </svg>
      <input id={id} type="date" value={value} aria-invalid={invalid} aria-describedby={describedBy} disabled={disabled}
        required={required} min={min} max={max} ref={input} onClick={onClick} />
    </div>
  );
}
