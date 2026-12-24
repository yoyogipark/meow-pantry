// 列表下面的翻页条：上一页、下一页，点页码弹出数字格选页；库存页还能选每页几条。

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { PageInfo } from '../../core/paging';
import { cx } from '../cx';
import { useFieldEvent } from '../useFieldEvent';
import { useSyncState } from '../useSyncState';
import { UiIcon } from './UiIcon';

export interface PagerView extends PageInfo {
  hidden: boolean;
  /** 左边的总数；库存页只在写了内容时显示，没有这一项就不留位置。 */
  total?: string;
  /** 已核销列表的样式。 */
  archive?: boolean;
}
/** 还没有内容时。 */
export const hiddenPager: PagerView = { page: 1, pages: 1, size: 5, hidden: true };

interface Props {
  id: string;
  label: string;
  ids: { jump: string; previous: string; next: string };
  view: PagerView;
  onPage(page: number): void;
  /** 可以选每页几条时传入。 */
  sizes?: { options: number[]; pick(size: number): void };
}

export function Pager({ id, label, ids, view, onPage, sizes }: Props) {
  const { page, pages, size, total } = view, single = pages === 1;
  return (
    <nav id={id} className={cx('list-pagination', view.archive && 'is-archive', view.hidden && 'hidden-view')} aria-label={label}>
      {sizes ? (
        <Picker className="list-pagination-size" buttonId="pageSizeBtn" buttonLabel={`每页 ${size} 条，点按更改`} selectId="pageSizeSelect" selectLabel={label + '每页数量'}
          popoverClass="page-popover--size" popoverLabel="选择每页数量" values={sizes.options} value={size} onPick={sizes.pick}><span>每页</span><b id="pageSizeText">{size}</b></Picker>
      ) : total !== undefined && <span className="list-pagination-total">{total}</span>}
      <Picker className={cx('list-pagination-jump', single && 'hidden-view')} buttonId={ids.jump} buttonLabel={`第 ${page} 页，共 ${pages} 页，点按选页`} selectLabel="跳到第几页"
        popoverLabel="选择页码" values={Array.from({ length: pages }, (_, index) => index + 1)} value={page} onPick={onPage}>
        <span className="list-pagination-count" role="status">{`${page} / ${pages}`}</span>
      </Picker>
      {sizes && <span className={cx('list-pagination-total', !total && 'hidden-view')}>{total}</span>}
      <div className={cx('list-pagination-buttons', single && 'hidden-view')}>
        <button id={ids.previous} type="button" aria-label="上一页" disabled={page === 1} onClick={() => onPage(page - 1)}><UiIcon name="chevron-left" /></button>
        <button id={ids.next} type="button" aria-label="下一页" disabled={page === pages} onClick={() => onPage(page + 1)}><UiIcon name="chevron-right" /></button>
      </div>
    </nav>
  );
}

/** 超过 25 个（5 排）时数字格内部滚动，底部固定「第一页」「最后一页」。 */
const longList = 25;

interface PickerProps {
  className: string; buttonId: string; buttonLabel: string; selectId?: string; selectLabel: string; popoverClass?: string; popoverLabel: string;
  values: number[]; value: number; onPick(value: number): void; children: ReactNode;
}

/** 按钮加数字格小浮窗。选中后触发隐藏的 select 的 change：数据只读时 js/app.js 会统一拦下这个事件。 */
function Picker({ className, buttonId, buttonLabel, selectId, selectLabel, popoverClass, popoverLabel, values, value, onPick, children }: PickerProps) {
  const host = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), select = useRef<HTMLSelectElement>(null);
  const popover = useRef<HTMLDivElement>(null), grid = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useSyncState(false), [below, setBelow] = useState(false);
  const long = values.length > longList, current = useRef(value);
  current.current = value;
  useFieldEvent(select, ['change'], field => onPick(Number(field.value) || 1));

  useLayoutEffect(() => {
    if (!open) { setBelow(false); return; }
    // 上方放不下（分页条靠近屏幕或弹窗顶部）时改为向下弹出
    const sheet = host.current!.closest('[data-page-scroll]') ?? host.current!.closest('.modal-sheet');
    setBelow(popover.current!.getBoundingClientRect().top < (sheet?.getBoundingClientRect().top ?? 0));
    const chosen = grid.current!.querySelector<HTMLElement>('[aria-current]');
    if (long && chosen) grid.current!.scrollTop = chosen.offsetTop - grid.current!.offsetTop - (grid.current!.clientHeight - chosen.offsetHeight) / 2;
  }, [open]);
  useLayoutEffect(() => { if (below) popover.current!.scrollIntoView?.({ block: 'nearest' }); }, [below]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!host.current!.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation(); // 只关浮窗，不连带关掉外层弹窗
      setOpen(false);
      trigger.current!.focus({ preventScroll: true });
    };
    document.addEventListener('click', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  function pick(next: number): void {
    setOpen(false);
    trigger.current!.focus({ preventScroll: true });
    if (next === value) return;
    const field = select.current!;
    field.value = String(next);
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.value = String(current.current); // 被拦下时恢复原来的
  }
  const choice = (option: number, text: string | number = option) => (
    <button key={text} type="button" data-page-choice={option} aria-current={text === value || undefined} onClick={() => pick(option)}>{text}</button>
  );
  return (
    <div className={className} ref={host}>
      <button id={buttonId} type="button" className="list-pagination-trigger" aria-haspopup="dialog" aria-expanded={open} aria-label={buttonLabel} ref={trigger} onClick={() => setOpen(!open)}>{children}</button>
      <select id={selectId} className="hidden-view" aria-label={selectLabel} value={value} ref={select}>{values.map(option => <option key={option} value={option}>{option}</option>)}</select>
      <div className={cx('page-popover', popoverClass, long && 'is-long', values.length < 5 && 'is-few', below && 'is-below', !open && 'hidden-view')} role="dialog" aria-label={popoverLabel} ref={popover}>
        {open && <div className="page-popover-grid" ref={grid}>{values.map(option => choice(option))}</div>}
        {open && long && <div className="page-popover-ends">{choice(values[0]!, '第一页')}{choice(values.at(-1)!, '最后一页')}</div>}
      </div>
    </div>
  );
}
