// 极简列表。每行左滑露出一个常用操作（docs/design/pantry.md §6.1c、§6.1d）。

import { memo, useLayoutEffect, useRef, type PointerEvent } from 'react';
import { CatFace } from '../components/CatFace';
import { Markup } from '../components/Markup';
import { Photo } from '../components/Photo';
import { cx } from '../cx';
import type { CompactRowView, PantryActions, RedeemedRowView } from './types';

const swipeWidth = 88;

/** hint：第一次看到时轻轻左移一下，提示可以左滑。 */
export const CompactRow = memo(function CompactRow({ row, open, hint, actions }: { row: CompactRowView; open: boolean; hint: boolean; actions: PantryActions }) {
  const card = useRef<HTMLDivElement>(null), main = useRef<HTMLButtonElement>(null), action = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ id: number; x: number; y: number; moving: boolean }>(null);
  /** 刚滑完的那一下点击不算。 */
  const swiped = useRef(false);
  const { swipe } = row;
  const toggle = (next: boolean) => {
    if (!next && document.activeElement === action.current) main.current!.focus();
    actions.openRow(next ? row.key : '');
  };

  // 没动够 8 点之前还不知道是左右滑还是上下滚
  const move = (event: PointerEvent) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!start.moving) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { drag.current = null; return; }
      if (Math.abs(dx) <= 8 || Math.abs(dx) <= Math.abs(dy) * 1.25) return;
      start.moving = true;
      if (!open) actions.openRow(''); // 收起别的行
      if (hint) actions.endSwipeHint();
      card.current!.classList.add('is-dragging');
      card.current!.setPointerCapture?.(event.pointerId);
    }
    main.current!.style.transform = `translateX(${Math.max(-swipeWidth, Math.min(0, (open ? -swipeWidth : 0) + dx))}px)`;
  };
  const finish = (event: PointerEvent) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    drag.current = null;
    if (!start.moving) return;
    const dx = event.clientX - start.x;
    card.current!.classList.remove('is-dragging');
    main.current!.style.transform = '';
    toggle(event.type === 'pointercancel' ? open : open ? dx <= swipeWidth / 3 : dx < -swipeWidth / 3);
    swiped.current = true;
    window.setTimeout(() => { swiped.current = false; }, 350);
  };
  // 拖动时的类名由上面直接加减，这里只管其余的
  const className = cx('compact-stock-card compact-tone--' + row.tone, row.archived && 'is-archived', row.soldOut && 'is-sold-out', open && 'is-open', hint && 'compact-swipe-hint');
  useLayoutEffect(() => { if (drag.current?.moving) card.current!.classList.add('is-dragging'); }, [className]);

  return (
    <div className={className} data-tier={row.tier ?? undefined} data-id={row.archived ? undefined : row.key} ref={card} onAnimationEnd={hint ? actions.endSwipeHint : undefined}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || !main.current!.contains(event.target as Node)) return;
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moving: false };
      }}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
      onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Escape'].includes(event.key)) return;
        event.preventDefault();
        toggle(event.key === 'ArrowLeft');
      }}>
      <button type="button" className="compact-swipe-action" data-action={swipe.action} data-id={swipe.itemId} tabIndex={open ? 0 : -1} aria-hidden={!open} inert={!open} ref={action} onClick={() => actions.card(swipe.action, swipe.itemId)}>
        <svg className="ui-icon" width="20" height="20" aria-hidden="true"><use href={swipe.icon === 'paw-print' ? '#feed-paw' : '#ui-' + swipe.icon} /></svg><span>{swipe.label}</span>
      </button>
      <button type="button" className="compact-row-main" data-compact-detail={row.archived ? undefined : row.key} data-redeemed-detail={row.archived ? row.key : undefined} aria-label={row.label} ref={main}
        onClick={() => {
          if (swiped.current) { swiped.current = false; return; }
          if (open) { toggle(false); return; }
          if (row.archived) actions.openRedeemed(row.key); else actions.openBatch(row.key);
        }}>
        <span className="compact-thumb"><Photo cover={row.cover} /></span>
        <span className="compact-summary">
          <span className="compact-summary-top"><span className="compact-summary-brand">{row.brand}</span>{row.status && <span className="compact-summary-status">{row.status}</span>}</span>
          <span className="compact-summary-title"><span className="compact-summary-name">{row.name}</span>{row.spec && <span className="compact-summary-spec">{row.spec}</span>}</span>
          <span className="compact-summary-stock">{row.stock}</span>
          <span className={cx('compact-summary-progress', row.percent === null && 'is-empty', row.percent === 0 && 'is-over')}>{row.percent !== null && <span style={{ width: row.percent + '%' }} />}</span>
        </span>
      </button>
    </div>
  );
});

/** 「已核销」筛选下的一行，点开是「核销记录」。 */
export function RedeemedRow({ row, onOpen }: { row: RedeemedRowView; onOpen(key: string): void }) {
  return (
    <button type="button" className="redeemed-row" data-redeemed-detail={row.key} aria-label={'查看核销记录：' + row.name} onClick={() => onOpen(row.key)}>
      <span className="redeemed-row-photo"><span className="redeemed-thumb">{row.cover ? <Photo cover={row.cover} /> : <Markup html={row.categoryIconHtml} />}</span></span>
      <span className="redeemed-row-copy">
        <span className="redeemed-row-meta">{row.brand}</span>
        <span className="redeemed-row-name"><span className="redeemed-row-title">{row.name}</span>{row.spec && <small>{row.spec}</small>}</span>
        {row.usage && <span className="redeemed-row-meta">{row.usage}</span>}
      </span>
      <span className="redeemed-row-side">
        {row.date && <span className="redeemed-row-date pill pill--m">{row.date}</span>}
        <span className={cx('redeemed-row-stock', !row.hasStock && 'is-empty')}><CatFace kind="stock" mood={row.mood} />{row.stock}</span>
      </span>
    </button>
  );
}
