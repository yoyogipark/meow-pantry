// 记录弹窗共用的小部件。

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Markup } from '../components/Markup';
import type { Cover } from '../components/Photo';
import { cx } from '../cx';
import type { ChoiceRow, FeedOption, RatingChip } from './types';

export const Stroke = ({ size = 16, width = 2, className, children }: { size?: number; width?: number; className?: string; children: ReactNode }) => (
  <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
export const CalendarIcon = () => (
  <svg className="stock-date-icon" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><use href="#stock-calendar-icon" /></svg>
);

/** 下拉框。内容由表单统一读取，见 FeedForm。 */
export function Select({ id, value, options, className, hidden, disabled, required }: {
  id: string; value: string; options: FeedOption[]; className?: string; hidden?: boolean; disabled?: boolean; required?: boolean;
}) {
  return (
    <select id={id} className={className} value={value} hidden={hidden} disabled={disabled} required={required}>
      {options.map(option => <option key={option.value} value={option.value} hidden={option.hidden} disabled={option.disabled}>{option.label}</option>)}
    </select>
  );
}

/** 点开一张列表来选：选口味、选品类。真正的值在旁边藏着的下拉框里。 */
export function Choice({ id, labelledBy, placeholder, rows, value, locked, onSelect }: {
  id: string; labelledBy: string; placeholder: string; rows: ChoiceRow[]; value: string; locked?: boolean; onSelect(value: string): void;
}) {
  const picker = useRef<HTMLDetailsElement>(null), chosen = rows.find(row => row.value === value);
  const text = ({ label, badge, left }: ChoiceRow) => (
    <>
      <strong>{label}</strong>
      {badge && <span className={'feed-batch-status feed-batch-status--' + badge.tone}>{badge.label}</span>}
      {left && <span className="feed-choice-left">{left}</span>}
    </>
  );
  return (
    <details id={id} className="feed-meal-picker feed-choice" ref={picker} onKeyDown={closeOnEscape(picker)} onClick={event => { if (locked) event.preventDefault(); }}
      onToggle={() => { if (picker.current!.open) picker.current!.lastElementChild!.scrollIntoView({ block: 'nearest' }); }}>
      <summary className={cx('ios-input', !chosen && 'is-placeholder')} aria-labelledby={`${labelledBy} ${id}Text`} aria-disabled={locked} tabIndex={locked ? -1 : 0}>
        <span id={id + 'Text'} className="feed-choice-row">{chosen ? text(chosen) : placeholder}</span>
      </summary>
      <div className="feed-choice-list" role="group" aria-labelledby={labelledBy}>
        {rows.map(row => (
          <button key={row.value} type="button" data-choice={row.value} aria-pressed={row.value === value} disabled={row.disabled} onClick={event => {
            onSelect(row.value);
            picker.current!.open = false;
            if (event.detail === 0) picker.current!.querySelector('summary')!.focus();
          }}>{text(row)}{!row.left && <span className="feed-choice-left" />}<span className="feed-choice-check" aria-hidden="true">✓</span></button>
        ))}
      </div>
    </details>
  );
}

/** 小胶囊里的文字；data-label 用来预留选中加粗后的宽度。 */
export const ChipText = ({ text }: { text: string }) => <span className="care-chip-copy" data-label={text}><span>{text}</span></span>;

/** 适口性、使用情况：表情加文字，再点一次取消。 */
export function RatingChips({ id, labelledBy, attribute, chips, medication, onSelect }: {
  id: string; labelledBy: string; attribute: string; chips: RatingChip[]; medication?: boolean; onSelect(value: string): void;
}) {
  return (
    <div id={id} className="feed-outcome-choices" role="group" aria-labelledby={labelledBy}>
      {chips.map(({ value, emoji, label, active }) => (
        <button key={value} type="button" className="choice-chip" {...{ [attribute]: value }} aria-pressed={active} onClick={() => onSelect(active ? '' : value)}>
          <span className="care-chip-copy feed-rating-copy"><span className={medication ? 'medication-outcome-emoji' : 'palatability-emoji'} aria-hidden="true">{emoji}</span><span>{label}</span></span>
        </button>
      ))}
    </div>
  );
}

/** 商品照片；读不出来时换成分类图标。 */
export function BatchPhoto({ cover, iconHtml }: { cover: Cover | null; iconHtml: string }) {
  const [failed, setFailed] = useState(false), image = useRef<HTMLImageElement>(null);
  useLayoutEffect(() => { if (image.current?.complete && !image.current.naturalWidth) setFailed(true); }, []);
  const shown = cover && !failed;
  return (
    <span className="feed-batch-thumb" aria-hidden="true">
      {shown && <img src={cover.src} data-photo-id={cover.photoId} data-photo-category={cover.category} alt="" ref={image} onError={() => setFailed(true)} />}
      <span hidden={Boolean(shown)}><Markup html={iconHtml} /></span>
    </span>
  );
}

/** 展开的选择框：按 Esc 收起，焦点回到标题。 */
export function closeOnEscape(picker: RefObject<HTMLDetailsElement | null>) {
  return (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !picker.current!.open) return;
    event.stopPropagation();
    picker.current!.open = false;
    picker.current!.querySelector('summary')!.focus();
  };
}

/** 一行开关：图标、说明、右边的开关。 */
export function SwitchRow({ id, wrapId, className, hidden, icon, checked, disabled, onChange, children, instead }: {
  id: string; wrapId: string; className: string; hidden?: boolean; icon: string; checked: boolean; disabled: boolean; onChange(): void; children: ReactNode;
  /** 代替开关放在右边的；null 是右边空着。 */ instead?: ReactNode;
}) {
  return (
    <label id={wrapId} className={cx(className, hidden && 'hidden-view')} data-medication-field={id === 'feedAutoOpen' ? '' : undefined}>
      <svg className="feed-bar-icon" width="18" height="18" aria-hidden="true"><use href={'#ui-' + icon} /></svg>{children}
      <input id={id} type="checkbox" role="switch" className={cx(instead !== undefined && 'hidden-view')} checked={checked} disabled={disabled} onChange={onChange} />
      {instead}
    </label>
  );
}
