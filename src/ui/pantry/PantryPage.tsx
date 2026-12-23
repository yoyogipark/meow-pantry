// 粮仓库存页。

import { memo, useLayoutEffect, useRef } from 'react';
import { PageHeader } from '../components/PageHeader';
import { Markup } from '../components/Markup';
import { Pager } from '../components/Pager';
import { cx } from '../cx';
import { CompactRow, RedeemedRow } from './CompactRows';
import { useToggledClass } from '../useToggledClass';
import { HistoryIcon, type CardContext } from './parts';
import { RedeemedCard } from './RedeemedCard';
import { DetailCard, SupplyCard } from './StockCards';
import { pageSizes } from './types';
import type { ListCard, PantryActions, PantryList, PantryTransient, PantryView, StockStatus } from './types';

const statusCards: Record<StockStatus, { id: string; label: string; count: string; pieces: string; icon: React.ReactNode }> = {
  in_stock: { id: 'statCardStock', label: '在库', count: 'countInStock', pieces: 'countStockPieces', icon: <path d="M3 8h18v12H3zM3 8l3-4h12l3 4M12 4v8" /> },
  expiring: { id: 'statCardExpiring', label: '临期', count: 'countExpiring', pieces: 'countExpiringPieces', icon: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></> },
  expired: { id: 'statCardExpired', label: '已过期', count: 'countExpired', pieces: 'countExpiredPieces', icon: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5m0 4h.01" /></> },
  empty: { id: 'statCardEmpty', label: '已核销', count: 'countEmpty', pieces: 'countEmptyPieces', icon: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></> }
};
const sortLabels: Record<string, string> = {
  finished_desc: '最近核销', supply_days_asc: '最快用完', supply_arrival_desc: '最近入库', exp_asc: '最早到期优先', exp_desc: '最晚到期优先',
  prod_desc: '生产日期最新', qty_desc: '库存量最多', brand_asc: '按品牌排序'
};

const Header = memo(function Header({ summary, onAdd }: { summary: string; onAdd(): void }) {
  return (
    <PageHeader title="粮仓库存" subtitle={summary} subtitleId="pantryStockSummary" className="page-hero-header--action" action={
      <button id="openAddModalBtn" type="button" className="ios-btn ios-btn-primary page-hero-action" aria-label="记囤货" onClick={onAdd}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span>记囤货</span>
      </button>
    }>
      <rect x="18" y="56" width="66" height="13" rx="2" fill="#E9C69D" stroke="#C99569" strokeWidth="1.3" />
      <path d="M18 59H84M51 59V69" fill="none" stroke="#C99569" strokeWidth="1.3" />
      <rect x="43" y="61" width="16" height="5" rx="1.5" fill="#F9E5CA" />
    </PageHeader>
  );
});

function StatusCards({ view, actions }: { view: PantryView; actions: PantryActions }) {
  return (
    <section className={cx('status-card-grid', !view.statusCards && 'hidden-view')}>
      {view.statusCards?.map(card => {
        const { id, label, icon, count, pieces } = statusCards[card.status];
        return (
          <button key={card.status} type="button" data-status-filter={card.status} className={cx('metric-card status-card', card.selected && 'selected', card.status === 'expired' && card.zero && 'is-zero')} id={id}
            title={card.status === 'expiring' ? view.expiringTitle : undefined} aria-pressed={card.selected} onClick={() => actions.toggleStatus(card.status)}>
            <span className="status-card-label">
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">{icon}</svg><span>{label}</span>
            </span>
            <div id={count} className={cx('status-card-count', card.zero && 'is-zero')}>{card.count}</div>
            <div id={pieces} className="stock-piece-count">{card.pieces}</div>
          </button>
        );
      })}
    </section>
  );
}

const allIcon = (
  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4" y="4" width="7" height="7" rx="2" /><rect x="13" y="4" width="7" height="7" rx="2" /><rect x="4" y="13" width="7" height="7" rx="2" /><rect x="13" y="13" width="7" height="7" rx="2" />
  </svg>
);

function Categories({ view, actions }: { view: PantryView; actions: PantryActions }) {
  const bar = useRef<HTMLElement>(null), snackBar = useRef<HTMLElement>(null);
  useToggledClass(bar, 'is-collapsed', view.categoriesCollapsed);
  useToggledClass(snackBar, 'hidden-view', !view.snackCans.shown);
  return (
    <>
      <section id="categoryBar" className="filter-chips no-scrollbar" inert={view.categoriesCollapsed} aria-hidden={view.categoriesCollapsed} ref={bar}>
        {view.categories.map(category => (
          <button key={category.id} type="button" data-cat={category.id} className={cx('pill-chip', category.hidden && 'hidden-view', category.active && 'active')} onClick={() => actions.selectCategory(category.id)}>
            {category.iconHtml ? <Markup html={category.iconHtml} /> : allIcon}{' ' + category.label + ' '}<span className="pill-chip-count">{category.count}</span>
          </button>
        ))}
      </section>
      <section id="snackCanBar" className="filter-chips no-scrollbar hidden-view" ref={snackBar}>
        <button type="button" id="snackCanFilterBtn" className={cx('pill-chip', view.snackCans.active && 'active')} aria-pressed={view.snackCans.active} onClick={actions.toggleSnackCans}>只看罐头</button>
      </section>
    </>
  );
}

const displays: ['card' | 'compact', string, React.ReactNode][] = [
  ['card', '详细', <svg key="card" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="6" rx="1" /><path d="M14 6h7m-7 3h5m-5 7h7m-7 3h5" /></svg>],
  ['compact', '极简', <svg key="compact" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h16M4 12h16M4 18h16" /></svg>]
];

function Filters({ view, actions }: { view: PantryView; actions: PantryActions }) {
  const search = useRef<HTMLInputElement>(null);
  // 打字时以输入框为准；清除筛选等操作改了关键字才写回去
  useLayoutEffect(() => { if (search.current!.value !== view.search) search.current!.value = view.search; }, [view.search]);
  return (
    <section className="ios-card pantry-filters">
      <div className="pantry-search-row">
        <div className="pantry-search-field">
          <input id="searchInput" type="search" placeholder="搜索品牌、口味、位置" aria-label="搜索品牌、口味、位置" className="ios-input" ref={search} onInput={event => actions.search(event.currentTarget.value)} />
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
        </div>
        <HistoryButton hint={view.historyHint} actions={actions} />
      </div>
      <div className="pantry-controls-row">
        <select id="brandFilterSelect" aria-label="按品牌筛选" className="ios-input" value={view.brand} onChange={event => actions.selectBrand(event.target.value)}>
          <option value="all">全部品牌</option>
          {view.brands.map(brand => <option key={brand} value={brand}>{brand}</option>)}
        </select>
        <select id="sortSelect" aria-label="排序方式" className="ios-input" value={view.sort} onChange={event => actions.selectSort(event.target.value)}>
          {Object.entries(sortLabels).map(([id, label]) => <option key={id} value={id} hidden={!view.sortOptions.includes(id)}>{label}</option>)}
        </select>
        <div id="pantryDisplayToggle" role="group" aria-label="库存视图">
          {displays.map(([id, label, icon]) => <button key={id} type="button" data-display-mode={id} className={view.display === id ? 'active' : ''} aria-label={label} aria-pressed={view.display === id} onClick={() => actions.selectDisplay(id)}>{icon}</button>)}
        </div>
      </div>
      <p id="pantryStatusHint" className={cx('pantry-status-hint', !view.showStatusHint && 'hidden-view')}>同一批可同时有临期和已过期件。再点一次选中的状态卡，可取消筛选。</p>
    </section>
  );
}

function StockCard({ card, context }: { card: ListCard; context: CardContext }) {
  if (card.kind === 'detail') return <DetailCard view={card} context={context} />;
  if (card.kind === 'supply') return <SupplyCard view={card} context={context} />;
  return <RedeemedCard view={card} context={context} />;
}
const cardKey = (card: ListCard) => card.kind === 'redeemed' ? 'redeemed:' + card.key : card.id;

function ListContent({ list, ui, actions }: { list: PantryList; ui: PantryTransient; actions: PantryActions }) {
  const context: CardContext = { scope: 'list:', ui, actions };
  switch (list.kind) {
    case 'unreadable': return '商品数据无法核对。';
    case 'empty': return null;
    case 'cards': return (
      <>
        {list.cards.map(card => <StockCard key={cardKey(card)} card={card} context={context} />)}
        {list.months.map(month => (
          <section key={month.label} className="redeemed-month">
            <div className="redeemed-month-head"><h3>{month.label}</h3><span>{month.count + ' 款'}</span></div>
            {month.cards.map(card => <RedeemedCard key={card.key} view={card} context={context} />)}
          </section>
        ))}
      </>
    );
    case 'compact': return (
      <div className="compact-list">
        {list.rows.map((row, index) => <CompactRow key={(row.archived ? 'redeemed:' : '') + row.key} row={row} open={ui.openRow === row.key} hint={ui.swipeHint && index === 0} actions={actions} />)}
      </div>
    );
    case 'redeemed-rows': return list.months.map(month => (
      <section key={month.label} className="redeemed-month">
        <div className="redeemed-month-head"><h3>{month.label}</h3><span>{month.count + ' 款'}</span></div>
        <div className="redeemed-month-card">{month.rows.map(row => <RedeemedRow key={row.key} row={row} onOpen={actions.openRedeemed} />)}</div>
      </section>
    ));
  }
}

const pagerIds = { jump: 'pageJumpBtn', previous: 'prevPageBtn', next: 'nextPageBtn' };

/** 点开看流水；手指长按只显示这个图标的意思，松手后不打开。 */
function HistoryButton({ hint, actions }: { hint: boolean; actions: PantryActions }) {
  const timer = useRef(0), held = useRef(false);
  const release = () => window.clearTimeout(timer.current);
  return (
    <div className="pantry-history-trigger">
      <button id="openStockHistoryBtn" type="button" className="ios-btn ios-btn-secondary" aria-label="出入库流水"
        onPointerDown={event => {
          held.current = false;
          if (event.pointerType === 'mouse') return;
          timer.current = window.setTimeout(() => { held.current = true; actions.showHistoryHint(); }, 500);
        }}
        onPointerUp={release} onPointerCancel={release} onPointerLeave={release}
        onContextMenu={event => { if ((event.nativeEvent as PointerEvent).pointerType === 'touch' || held.current) event.preventDefault(); }}
        onClick={event => {
          if (held.current && event.detail > 0) { held.current = false; return; }
          actions.openHistory();
        }}><HistoryIcon /></button>
      <span id="pantryHistoryHint" className={cx('pantry-history-hint', hint && 'is-visible')} aria-hidden="true">出入库流水</span>
    </div>
  );
}

export function PantryPage({ view, ui, actions }: { view: PantryView; ui: PantryTransient; actions: PantryActions }) {
  const { list } = view;
  const tight = list.kind === 'compact' || list.kind === 'redeemed-rows' || (list.kind === 'cards' && list.tight);
  return (
    <>
      <Header summary={view.summary} onAdd={actions.add} />
      <StatusCards view={view} actions={actions} />
      <Categories view={view} actions={actions} />
      <Filters view={view} actions={actions} />
      <div id="activeFilterSummaryBar" className={cx('pantry-filter-result', !view.result && 'hidden-view')}>
        <span id="filterResultCountText" role="status">{view.result}</span>
        <button id="clearPantryFiltersBtn" type="button" className="ios-btn-text" onClick={actions.clearFilters}>清除筛选</button>
      </div>
      <section id="pantryList" className={cx('form-stack', tight && 'is-tight')}><ListContent list={list} ui={ui} actions={actions} /></section>
      <Pager id="pantryPaginationBar" label="库存列表分页" ids={pagerIds} view={view.pager} onPage={actions.turnPage} sizes={{ options: pageSizes, pick: actions.pickPageSize }} />
      <div id="emptyStateBox" className={cx('empty-state-actions', list.kind !== 'empty' && 'hidden-view')}>
        <p id="emptyStateDesc" className="empty-state">当前筛选下暂无记录</p>
        <div className="empty-actions">
          <button id="resetFiltersBtn" type="button" className="ios-btn-text" onClick={actions.clearFilters}>清除筛选</button>
          <button id="emptyAddBtn" type="button" className="ios-btn ios-btn-secondary empty-add-btn" onClick={actions.add}>+ 立即录入</button>
        </div>
      </div>
    </>
  );
}
