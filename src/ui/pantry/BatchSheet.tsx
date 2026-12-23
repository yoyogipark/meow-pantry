// 从极简行打开的「批次详情」和「核销记录」，里面就是详细列表用的卡片。

import { useRef, type PointerEvent } from 'react';
import { cx } from '../cx';
import type { CardContext } from './parts';
import { RedeemedCard } from './RedeemedCard';
import { DetailCard, SupplyCard } from './StockCards';
import type { ListCard } from './types';

export function BatchSheet({ card, context, onClose }: { card: ListCard | null; context: CardContext; onClose(): void }) {
  const sheet = useRef<HTMLDivElement>(null);
  const redeemed = card?.kind === 'redeemed';
  const drag = useSheetDrag(sheet, onClose);
  return (
    <div className={cx('modal-sheet pantry-detail-sheet', redeemed && 'is-redeemed')} ref={sheet}>
      <div className="pantry-detail-grip-area" aria-hidden="true" {...drag}><div className="pantry-detail-grip" /></div>
      <div className="pantry-detail-header" {...drag}>
        <div className="pantry-detail-title"><h2 id="pantryDetailTitle">{redeemed ? '核销记录' : '批次详情'}</h2><span id="pantryDetailTag" className={cx('pantry-detail-tag pill pill--m', !redeemed && 'hidden-view')}>已核销</span></div>
        <button id="closePantryDetailBtn" type="button" className="sheet-close-btn" aria-label={redeemed ? '关闭核销记录' : '关闭批次详情'} onClick={onClose}>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <div id="pantryDetailBody">
        {card?.kind === 'detail' && <DetailCard view={card} context={context} />}
        {card?.kind === 'supply' && <SupplyCard view={card} context={context} />}
        {card?.kind === 'redeemed' && <RedeemedCard view={card} context={context} inSheet />}
      </div>
    </div>
  );
}

/** 按住标题往下拖，超过 80 就关闭。 */
function useSheetDrag(sheet: React.RefObject<HTMLElement | null>, onClose: () => void) {
  const drag = useRef<{ id: number; x: number; y: number; active: boolean }>(null);
  const finish = (event: PointerEvent) => {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    drag.current = null;
    sheet.current!.style.transform = '';
    if (event.type !== 'pointercancel' && start.active && event.clientY - start.y > 80) onClose();
  };
  return {
    onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return;
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false };
    },
    onPointerMove(event: PointerEvent) {
      const start = drag.current;
      if (start?.id !== event.pointerId) return;
      const dx = event.clientX - start.x, dy = event.clientY - start.y;
      if (!start.active) {
        if (dy <= 8 || dy <= Math.abs(dx)) return;
        start.active = true;
        event.currentTarget.setPointerCapture?.(event.pointerId);
      }
      sheet.current!.style.transform = `translateY(${Math.max(0, dy)}px)`;
    },
    onPointerUp: finish, onPointerCancel: finish
  };
}
