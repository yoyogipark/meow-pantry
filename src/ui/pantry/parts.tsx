// 库存卡片共用的小部件。

import { useEffect, useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { CatFace } from '../components/CatFace';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import type { CardAction, CardMenuView, PantryActions, PantryTransient, ProgressView, RatingView, StockBarView } from './types';

/** 列表和弹窗里会有同一件商品，scope 让它们的菜单、提示互不影响。 */
export interface CardContext { scope: string; ui: PantryTransient; actions: PantryActions }

export function StockBar({ view }: { view: StockBarView }) {
  return (
    <div className="cat-stock-bar">
      {view.columns.map(column => (
        <span key={column.kind} className={cx('cat-stock-column cat-stock-column--' + column.kind, column.zero && 'is-zero')} role="group" aria-label={column.spoken}>
          <CatFace kind={column.kind === 'opened' ? 'open' : column.kind} mood={column.mood} />
          <span className="cat-stock-label" aria-hidden="true">{column.label + ' '}<strong>{column.count}</strong>{column.unit && <small>{column.unit}</small>}</span>
        </span>
      ))}
    </div>
  );
}

export function HistoryIcon() {
  return (
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7m2-5v5l3 2" />
    </svg>
  );
}

export function PhotoCount({ count }: { count: number }) {
  return count > 1 && <span className="item-photo-count" aria-label={count + ' 张照片'}><UiIcon name="camera" /><span>{count}</span></span>;
}

export function HistoryButton({ id, onClick }: { id: string; onClick(action: CardAction, id: string): void }) {
  return <button type="button" data-action="item-history" data-id={id} aria-label="历史记录" title="历史记录" className="detail-card-history-btn" onClick={() => onClick('item-history', id)}><HistoryIcon /></button>;
}

/** 「记喂食」「记用药」「记用完」。 */
export function FeedAction({ id, action, label, onClick }: { id: string; action: CardAction; label: string; onClick(action: CardAction, id: string): void }) {
  return (
    <button type="button" data-action={action} data-id={id} className="btn-feed inventory-primary-action" onClick={() => onClick(action, id)}>
      <svg className="btn-feed__icon" width="16" height="16" aria-hidden="true"><use href="#feed-paw" /></svg><span>{label}</span>
    </button>
  );
}

export function CardMenu({ id, view, context: { scope, ui, actions } }: { id: string; view: CardMenuView; context: CardContext }) {
  const key = scope + id, open = ui.menu === key;
  const row = (action: CardAction, tone: 'accent' | 'neutral' | 'danger', icon: string, title: string, hint?: string) => (
    <button type="button" className={'card-overflow-item card-overflow-item--' + tone} data-action={action} data-menu-action="" data-id={id} role="menuitem" onClick={() => actions.card(action, id)}>
      <span className={'icon-tile icon-tile--' + tone} aria-hidden="true"><UiIcon name={icon} size={20} /></span>
      <span className="card-overflow-copy"><span className="card-overflow-title">{title}</span>{hint && <span className="card-overflow-subtitle">{hint}</span>}</span>
    </button>
  );
  return (
    <div className="card-overflow">
      <button type="button" className="card-overflow-trigger" data-action="card-menu" data-id={id} aria-label="更多操作" aria-expanded={open} onClick={() => actions.toggleMenu(key)}><UiIcon name="more-vertical" size={20} /></button>
      <div className={cx('card-overflow-menu', !open && 'hidden-view')} role="menu">
        {view.canOpen && row('toggle-open', 'accent', view.openIcon, view.openTitle, view.openHint)}
        {view.canFinish && row('mark-empty', 'neutral', 'circle-check', '标记已吃完')}
        {row('edit', 'neutral', 'pencil', '编辑')}
        <hr />
        {row('delete', 'danger', 'trash-2', '删除')}
      </div>
    </div>
  );
}

/** 适口性表情，点开看每种口味的评价。 */
export function Ratings({ id, view, context: { scope, ui, actions } }: { id: string; view: RatingView; context: CardContext }) {
  const key = scope + 'pal:' + id, open = ui.tip === key, tipId = 'detail-pal-' + id;
  return (
    <span className="compact-tip-wrap detail-card-rating-wrap">
      <button type="button" className="detail-card-palatability" data-compact-tip="palatability" aria-label={view.label} aria-expanded={open} aria-describedby={tipId} onClick={() => actions.toggleTip(key)}>
        {view.emojis.map((emoji, index) => <span key={index} className="detail-card-rating-icon" aria-hidden="true">{emoji}</span>)}
        {view.more > 0 && <span className="detail-card-rating-more" aria-hidden="true">{'+' + view.more}</span>}
      </button>
      <span id={tipId} className="compact-tip detail-card-rating-tip" role="tooltip" hidden={!open}>{view.details.map((detail, index) => <span key={index}>{detail}</span>)}</span>
    </span>
  );
}

/** 进度条本身；点一下、右键或长按显示剩余百分比（ProgressTip）。 */
export function ProgressBar({ view, tipKey, className, kind, actions }: { view: ProgressView; tipKey: string; className: string; kind: 'shelf' | 'open'; actions: PantryActions }) {
  const press = useLongPress(() => actions.showTip(tipKey));
  return (
    <button type="button" className={className} data-shelf-progress={kind === 'shelf' ? '' : undefined} data-open-progress={kind === 'open' ? '' : undefined} aria-label={view.label}
      onClick={() => actions.showTip(tipKey)} onContextMenu={event => { event.preventDefault(); actions.showTip(tipKey); }} {...press}>
      <span className="progress-bar" style={{ width: view.percent + '%' }} aria-hidden="true" />
    </button>
  );
}
export function ProgressTip({ label, open }: { label: string; open: boolean }) {
  return <span className={cx('detail-card-shelf-tip', !open && 'hidden-view')} role="status">{open && label}</span>;
}

function useLongPress(run: () => void) {
  const timer = useRef(0);
  const cancel = () => window.clearTimeout(timer.current);
  useEffect(() => cancel, []);
  return {
    onPointerDown(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return;
      cancel();
      timer.current = window.setTimeout(run, 450);
    },
    onPointerUp: cancel, onPointerCancel: cancel, onPointerLeave: cancel
  };
}

/** 外部代码（渐隐效果）也在改这个元素的类名，所以只加减自己的，不整个替换。 */
export function useToggledClass(element: RefObject<HTMLElement | null>, name: string, on: boolean): void {
  useLayoutEffect(() => { element.current!.classList.toggle(name, on); }, [on]);
}
