// 记录弹窗共用的小部件。

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Markup } from '../components/Markup';
import type { Cover } from '../components/Photo';
import { cx } from '../cx';
import type { FeedOption, RatingChip } from './types';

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

/** 小胶囊里的文字；data-label 用来预留选中加粗后的宽度。 */
export const ChipText = ({ text }: { text: string }) => <span className="care-chip-copy" data-label={text}><span>{text}</span></span>;

/** 适口性、使用情况：表情加文字，再点一次取消。 */
export function RatingChips({ id, labelledBy, attribute, chips, medication, onSelect }: {
  id: string; labelledBy: string; attribute: string; chips: RatingChip[]; medication?: boolean; onSelect(value: string): void;
}) {
  return (
    <div id={id} className="feed-outcome-choices" role="group" aria-labelledby={labelledBy}>
      {chips.map(({ value, emoji, label, active }) => (
        <button key={value} type="button" className="care-chip" {...{ [attribute]: value }} aria-pressed={active} onClick={() => onSelect(active ? '' : value)}>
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
export function SwitchRow({ id, wrapId, className, hidden, icon, checked, disabled, onChange, children }: {
  id: string; wrapId: string; className: string; hidden?: boolean; icon: string; checked: boolean; disabled: boolean; onChange(): void; children: ReactNode;
}) {
  return (
    <label id={wrapId} className={cx(className, hidden && 'hidden-view')} data-medication-field={id === 'feedAutoOpen' ? '' : undefined}>
      <svg className="feed-bar-icon" width="18" height="18" aria-hidden="true"><use href={'#ui-' + icon} /></svg>{children}
      <input id={id} type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={onChange} />
    </label>
  );
}
