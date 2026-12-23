// 库存流水：全部商品的，或者一件商品的。

import { useLayoutEffect, useRef } from 'react';
import { EmptyNote } from '../components/EmptyNote';
import { Markup } from '../components/Markup';
import { Pager } from '../components/Pager';
import { Photo } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { useFieldEvent } from '../useFieldEvent';
import type { HistoryRow, HistoryView } from './types';

export interface HistoryActions {
  turnPage(page: number): void;
  search(text: string): void;
  selectType(type: string): void;
  showAll(): void;
  export(): void;
  close(): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
  bindScrollDivider(scroller: HTMLElement, header: HTMLElement): void;
}

const types = [['all', '全部'], ['in', '入库'], ['consume', '拆封消耗'], ['adjust', '调整退库']] as const;
const pagerIds = { jump: 'historyPageJumpBtn', previous: 'prevHistoryPageBtn', next: 'nextHistoryPageBtn' };

/** 说明里的日期不折行。 */
const withDates = (note: string) => note.split(/(\d{4}-\d{2}-\d{2})/).map((part, index) => index % 2 ? <span key={index} className="stock-history-date">{part}</span> : part);

function Row({ row, single }: { row: HistoryRow; single: boolean }) {
  return (
    <div className="stock-history-row">
      <span className="stock-history-action" data-action={row.action}><UiIcon name={row.icon} size={single ? 16 : 20} /></span>
      <div className="stock-history-main">
        <div className="stock-history-name">{row.title}{row.brand && <> <small>{row.brand}</small></>}</div>
        <div className="stock-history-note">{withDates(row.note)}</div>
      </div>
      <div className="stock-history-side">
        <div className={cx('stock-history-delta', row.deltaIsText && 'is-text')} data-action={row.action}>{row.delta}</div>
        <div className="stock-history-qty">{row.quantity}</div>
      </div>
    </div>
  );
}

function Product({ view }: { view: HistoryView['product'] }) {
  return (
    <div id="historyProductCard" className={cx('history-product', !view && 'hidden-view')}>
      {view && (
        <>
          <span className="history-product-photo">{view.cover ? <Photo cover={view.cover} /> : <Markup html={view.iconHtml} />}</span>
          <div className="history-product-copy"><div className="history-product-meta">{view.meta}</div><div className="history-product-name">{view.name}</div></div>
          {view.stock && <div className="history-product-stock"><strong>{view.stock.quantity}</strong><small>{view.stock.label}</small></div>}
        </>
      )}
    </div>
  );
}

function List({ list }: { list: HistoryView['list'] }) {
  if (list.kind === 'unreadable') return '库存流水无法核对。';
  if (list.kind === 'empty') {
    return <EmptyNote icon={<UiIcon name="inbox" size={20} />} variant="card">暂无匹配的库存变动流水（后续入库、拆封、分顿投喂、核销吃完或撤回退库都会自动记录在这里）</EmptyNote>;
  }
  if (list.kind === 'timeline') return <div className="stock-history-card is-timeline">{list.rows.map(row => <Row key={row.id} row={row} single />)}</div>;
  return list.days.map(({ day, label, count, rows }, index) => (
    <section key={day + index} className="stock-history-day">
      <div className="stock-history-day-head"><h3>{label}</h3><span>{count + ' 条'}</span></div>
      <div className="stock-history-card">{rows.map(row => <Row key={row.id} row={row} single={false} />)}</div>
    </section>
  ));
}

export function HistorySheet({ view, actions }: { view: HistoryView; actions: HistoryActions }) {
  const sheet = useRef<HTMLDivElement>(null), top = useRef<HTMLDivElement>(null), scroller = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  useFieldEvent(search, ['input'], field => actions.search(field.value));
  useLayoutEffect(() => {
    actions.bindSwipeClose(sheet.current!, actions.close);
    actions.bindScrollDivider(scroller.current!, top.current!);
  }, []);
  return (
    <div className="modal-sheet pantry-detail-sheet history-sheet" ref={sheet}>
      <div className="history-top" ref={top}>
        <div className="pantry-detail-grip-area sheet-swipe-zone" aria-hidden="true"><div className="pantry-detail-grip" /></div>
        <div className="pantry-detail-header sheet-swipe-zone">
          <div className="pantry-detail-title"><h2 id="historyModalTitle">{view.title}</h2><span id="historyCountBadge" className="history-count">{view.count}</span></div>
          <div className="history-head-side">
            <button id="exportStockHistoryCsvBtn" type="button" className="ios-btn ios-btn-secondary ios-btn-s" aria-label="导出库存流水 CSV" onClick={actions.export}>导出</button>
            <button id="closeHistoryModalBtn" type="button" className="sheet-close-btn" aria-label="关闭库存流水" onClick={actions.close}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </div>
        </div>
      </div>
      <div className="history-scroll" data-page-scroll="" ref={scroller}>
        <Product view={view.product} />
        <div id="historySearchField" className={cx('pantry-search-field history-search-field', view.single && 'hidden-view')}>
          <input id="historySearchInput" type="search" placeholder="搜索品牌、商品名、备注" aria-label="搜索品牌、商品名、备注" className="ios-input" value={view.search} ref={search} />
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
        </div>
        <div id="historyTypeFilterBar" className="filter-chips no-scrollbar">
          {types.map(([type, label]) => <button key={type} type="button" data-hist-type={type} className={cx('subfilter-chip', type === view.type && 'active')} onClick={() => actions.selectType(type)}>{label}</button>)}
        </div>
        <div id="stockHistoryList" className="stock-history-list"><List list={view.list} /></div>
        <button id="clearHistoryItemFilterBtn" type="button" className={cx('ios-btn-text history-all-link', !view.single && 'hidden-view')} onClick={actions.showAll}>查看全部流水</button>
        <p id="historyRetentionNotice" className={cx('history-retention', !view.notice && 'hidden-view')}>{view.notice}</p>
        <Pager id="historyPaginationBar" label="库存流水分页" ids={pagerIds} view={view.pager} onPage={actions.turnPage} />
      </div>
    </div>
  );
}
