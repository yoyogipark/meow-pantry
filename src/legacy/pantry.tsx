// 把粮仓库存页接到旧代码上。筛选条件仍放在 state 里，别的页面跳过来时会直接改。
// 开封、核销、删除等操作在 item-actions.ts。

import { takePage } from '../core/paging';
import { hiddenPager, type PagerView } from '../ui/components/Pager';
import { pageSizes } from '../ui/pantry/types';
import { clearPantryFilters } from './navigation';
import { turnPage } from './paging';
import { createViewPrefs } from './view-prefs';
import { runItemAction } from './item-actions';
import { BatchSheet } from '../ui/pantry/BatchSheet';
import { PantryPage } from '../ui/pantry/PantryPage';
import type { ListCard, PantryActions, PantryList, PantryTransient, PantryView } from '../ui/pantry/types';
import { pageMounter } from '../ui/mountPage';
import { legacyApp } from './globals';
import { buildArchivedCompactRow, buildRedeemedCard, buildRedeemedRow } from './pantry-archive';
import { buildCompactRow, buildDetailCard, productQuantities } from './pantry-cards';
import { brandNames, buildCategories, buildSummary, categoryIds, findEntries, latestFinish, resultText, sorting, StockReader, type PantryEntry } from './pantry-query';

const idle: PantryTransient = { menu: '', tip: '', openRow: '', swipeHint: false };
const tipDuration = 2000;

export function installPantry(): void {
  const app = legacyApp();
  const { Utils } = app;
  const mount = pageMounter('viewPantry'), mountSheet = pageMounter('pantryDetailBackdrop');
  let view: PantryView | null = null;
  let ui = idle;
  let sheetCard: ListCard | null = null;
  let tipTimer = 0;
  let hintAsked = false;
  let historyHint = false, historyHintTimer = 0;
  const viewPrefs = createViewPrefs(app);
  /** 打开弹窗前列表滚动到哪里。 */
  let listScroll = 0;

  // ---- 显示 ----

  /** 取出当前这一页。已核销只有一页时写「共 N 款 · 1 页」，不超过 5 款时整条不显示。 */
  function currentPage(entries: PantryEntry[]): { rows: PantryEntry[]; pager: PagerView } {
    const { state } = app, archive = state.statusFilter === 'empty' && entries.length > 0;
    const { rows, ...info } = takePage(entries, state.pantryPage, pageSizes.includes(Number(state.pantryPageSize)) ? Number(state.pantryPageSize) : 5);
    state.pantryPage = info.page;
    return { rows, pager: { ...info, archive, hidden: entries.length <= (archive ? 5 : 0), total: archive && info.pages === 1 ? `共 ${entries.length} 款 · 1 页` : '' } };
  }

  function buildList(reader: StockReader, page: PantryEntry[]): PantryList {
    const { state } = app, redeemedOnly = state.statusFilter === 'empty', compact = state.pantryDisplayMode === 'compact';
    if (!page.length) return { kind: 'empty' };

    if (!redeemedOnly) {
      if (compact) return { kind: 'compact', rows: page.map(({ item, archive }) => item ? buildCompactRow(reader, item) : buildArchivedCompactRow(reader, archive)) };
      const quantityOf = productQuantities(app);
      return {
        kind: 'cards', tight: state.catFilter === 'supplies', months: [],
        cards: page.map(({ item, archive }) => item ? buildDetailCard(reader, item, quantityOf) : buildRedeemedCard(reader, archive, true))
      };
    }
    // 极简按核销月份分组；详细只把手动归档的单独放在最后
    const manual = '手动归档';
    const months = new Map<string, NonNullable<PantryEntry['archive']>[]>();
    const cards: ListCard[] = [];
    for (const { archive } of page) {
      const month = archive!.batches.every(item => item.manualFeedArchive) ? manual : latestFinish(archive!).slice(0, 7);
      if (!compact && month !== manual) cards.push(buildRedeemedCard(reader, archive!));
      else months.set(month, [...months.get(month) ?? [], archive!]);
    }
    const sorted = [...months].sort(([a], [b]) => a === manual ? 1 : b === manual ? -1 : b.localeCompare(a))
      .map(([month, groups]) => ({ label: month === manual ? month : month ? Utils.formatMonthLabel(month) : '核销月份未记录', count: groups.length, groups }));
    if (compact) return { kind: 'redeemed-rows', months: sorted.map(({ groups, ...month }) => ({ ...month, rows: groups.map(group => buildRedeemedRow(app, group)) })) };
    return { kind: 'cards', tight: false, cards, months: sorted.map(({ groups, ...month }) => ({ ...month, cards: groups.map(group => buildRedeemedCard(reader, group)) })) };
  }

  function buildView(resetCategory: boolean): PantryView {
    const { state, Storage } = app;
    const reader = new StockReader(app);
    const unreadable = Storage.getPreviewSources()?.items === '无法核对';
    const { categories, categoriesCollapsed } = buildCategories(reader, resetCategory);
    const brands = brandNames(app);
    if (!brands.includes(state.brandFilter)) state.brandFilter = 'all';
    const snackCans = state.statusFilter !== 'empty' && state.items.some(item => Utils.isSnackCan(item) && Number(item.quantity) > 0);
    if (!snackCans) state.snackCanFilter = false;
    const { entries, items } = findEntries(reader);
    const { rows, pager } = unreadable ? { rows: [], pager: hiddenPager } : currentPage(entries);
    const list: PantryList = unreadable ? { kind: 'unreadable' } : buildList(reader, rows);
    const summary = buildSummary(reader);
    return {
      ...summary, ...(unreadable && { summary: '商品数据无法核对', statusCards: null }), categories, categoriesCollapsed, ...sorting(app), brands, brand: state.brandFilter,
      snackCans: { shown: state.catFilter === 'treat' && snackCans, active: state.snackCanFilter }, search: state.searchQuery, display: state.pantryDisplayMode,
      showStatusHint: !state.settings.pantryStatusHintSeen, result: unreadable ? '' : resultText(app, entries, items), list, pager, historyHint
    };
  }

  function show(): void {
    if (view) mount(<PantryPage view={view} ui={ui} actions={actions} />);
    mountSheet(<BatchSheet card={sheetCard} context={{ scope: 'sheet:', ui, actions }} onClose={closeSheet} />);
  }
  function setUi(change: Partial<PantryTransient>): void {
    ui = { ...ui, ...change };
    show();
  }

  /** 数据变了就重画；打开的菜单、提示和左滑的行都收起。 */
  function render(resetCategory = false): void {
    view = buildView(resetCategory);
    window.clearTimeout(tipTimer);
    ui = idle;
    show();
    offerSwipeHint();
  }

  /** 详细和极简各记各的每页条数。 */
  const sizeKey = () => app.state.pantryDisplayMode === 'compact' ? 'compactPantryPageSize' : 'pantryPageSize';

  /** 「出入库流水」的说明气泡：第一次打开应用时，或者长按按钮。 */
  function showHistoryHint(): void {
    const setHint = (visible: boolean) => {
      historyHint = visible;
      if (view) view = { ...view, historyHint };
      show();
    };
    setHint(true);
    window.clearTimeout(historyHintTimer);
    historyHintTimer = window.setTimeout(() => setHint(false), 2500);
  }

  function offerSwipeHint(): void {
    if (hintAsked || view?.list.kind !== 'compact' || app.Storage.isPhotoReadOnly()) return;
    hintAsked = true;
    app.Storage.recordCompactSwipeHint(recorded => {
      if (recorded && view?.list.kind === 'compact' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) setUi({ swipeHint: true });
    });
  }

  // ---- 弹窗 ----

  const sheetBackdrop = () => document.getElementById('pantryDetailBackdrop')!;
  function openSheet(card: ListCard): void {
    const open = !sheetBackdrop().classList.contains('hidden-view');
    sheetCard = card;
    setUi({ menu: '', tip: '', openRow: '' });
    // 从核销记录换到同款的批次：只换内容，列表位置和关闭后的焦点不变
    if (open) {
      sheetBackdrop().querySelector('.pantry-detail-sheet')!.scrollTop = 0;
      document.getElementById('closePantryDetailBtn')!.focus({ preventScroll: true });
      return;
    }
    listScroll = window.scrollY || 0;
    document.body.style.setProperty('--pantry-detail-scroll', -listScroll + 'px');
    document.body.classList.add('pantry-detail-open');
    app.UI.showModal('pantryDetailBackdrop', 'closePantryDetailBtn');
  }
  function closeSheet(): void {
    if (sheetBackdrop().classList.contains('hidden-view')) return;
    app.UI.hideModal('pantryDetailBackdrop');
    sheetCard = null;
    setUi({ menu: '', tip: '' });
    document.body.classList.remove('pantry-detail-open');
    document.body.style.removeProperty('--pantry-detail-scroll');
    window.scrollTo(0, listScroll);
  }
  function openBatch(itemId: string): void {
    const item = app.state.items.find(entry => entry.id === itemId && Number(entry.quantity) > 0);
    if (item) openSheet(buildDetailCard(new StockReader(app), item, productQuantities(app)));
    else app.UI.showToast('该批次已不存在，请刷新列表');
  }
  function openRedeemed(key: string): void {
    const { Domain, state } = app;
    const archived = Domain.archiveViewItems(state.items).filter(item => item.quantity <= 0 && Domain.getProductGroupKey(item) === key);
    // 「已核销」里手动归档的单独成组，其余筛选下合在一起
    const group = findEntries(new StockReader(app)).entries.find(({ archive }) => archive?.groupKey === key)?.archive ?? Domain.groupEmptyItemsByProduct(archived)[0];
    if (group) openSheet(buildRedeemedCard(new StockReader(app), group));
    else app.UI.showToast('该核销记录已不存在，请刷新列表');
  }

  // ---- 操作 ----

  /** 改筛选条件后回到第一页。 */
  function filter(change: Partial<typeof app.state>): void {
    Object.assign(app.state, change, { pantryPage: 1 });
  }

  const actions: PantryActions = {
    add: () => app.UI.openAddModal?.(),
    toggleStatus(status) {
      const { state, Storage } = app;
      const next = state.statusFilter === status ? 'all' : status; // 再点一次取消
      filter({ statusFilter: next, pantryHealthFilter: '', ...(next === 'empty' && { archiveSortBy: 'finished_desc' }) });
      if (Storage.canMutate() && !state.settings.pantryStatusHintSeen) {
        state.settings.pantryStatusHintSeen = true;
        Storage.saveToStorage(true);
      }
      app.UI.renderAll({ resetMissingCategory: true });
    },
    clearFilters() { clearPantryFilters(app); app.UI.renderAll(); },
    selectCategory(id) { filter({ catFilter: id }); app.UI.renderAll(); },
    toggleSnackCans() { filter({ snackCanFilter: !app.state.snackCanFilter }); app.UI.renderAll(); },
    search(text) { filter({ searchQuery: text }); render(); },
    selectBrand(brand) { filter({ brandFilter: brand }); render(); },
    selectSort(sort) {
      const { state } = app;
      filter(state.statusFilter === 'empty' ? { archiveSortBy: sort } : state.catFilter === 'supplies' ? { supplySortBy: sort } : { sortBy: sort });
      render();
    },
    selectDisplay(display) {
      const { state, Storage, UI } = app, savable = Storage.canMutate();
      state.pantryDisplayMode = display;
      state.pantryPageSize = viewPrefs.get(sizeKey())!;
      state.pantryPage = 1;
      if (savable) viewPrefs.set('pantryDisplayMode', display);
      render();
      UI.showToast((display === 'compact' ? '已切换为「极简清单」视图' : '已切换为「详细卡片」视图') + (savable ? '' : '（仅本次）'), '', 'bottom');
    },
    turnPage(page) { turnPage(app, 'pantryPage', page, 'pantryList', render); },
    pickPageSize(size) {
      app.state.pantryPageSize = size;
      viewPrefs.set(sizeKey(), size);
      app.state.pantryPage = 1;
      render();
    },
    openHistory() { app.UI.openStockHistoryModal?.(''); },
    showHistoryHint,
    card(action, itemId) {
      if (sheetCard && action !== 'log-feed') closeSheet();
      setUi({ menu: '', openRow: '' });
      runItemAction(app, action, itemId);
    },
    openBatch,
    openRedeemed,
    toggleMenu(key) { setUi({ menu: ui.menu === key ? '' : key }); },
    toggleTip(key) { if (ui.tip === key) setUi({ tip: '' }); else actions.showTip(key); },
    showTip(key) {
      window.clearTimeout(tipTimer);
      setUi({ tip: key, menu: '' });
      tipTimer = window.setTimeout(() => setUi({ tip: '' }), tipDuration);
    },
    openRow(key) { if (ui.openRow !== key) setUi({ openRow: key }); },
    endSwipeHint() { setUi({ swipeHint: false }); }
  };

  /** 点别处或按 Esc 收起菜单和适口性提示。 */
  function closeOnOutsideClick(event: MouseEvent): void {
    const target = event.target as Element;
    const menu = ui.menu && !target.closest('.card-overflow') ? '' : ui.menu;
    const tip = ui.tip.includes('pal:') && !target.closest('.compact-tip-wrap') ? '' : ui.tip;
    if (menu !== ui.menu || tip !== ui.tip) setUi({ menu, tip });
  }
  function closeOnEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !(ui.menu || ui.tip)) return;
    const trigger = document.querySelector<HTMLElement>('#pantryList [data-action="card-menu"][aria-expanded="true"]');
    if (trigger) event.preventDefault();
    setUi({ menu: '', tip: '' });
    trigger?.focus();
  }

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    showPantryHistoryHint: showHistoryHint,
    mountPantryView() {
      viewPrefs.connect();
      view = buildViewSkeleton(app);
      show();
      document.querySelector('#viewPantry .page-hero-card')!.after(document.getElementById('unbackedBanner')!);
      document.addEventListener('click', closeOnOutsideClick);
      document.addEventListener('keydown', closeOnEscape);
      const backdrop = sheetBackdrop();
      backdrop.addEventListener('click', event => { if (event.target === backdrop) closeSheet(); });
    },
    renderPantry: render,
    closePantryDetail: closeSheet,
    openPantryBatch: openBatch
  } satisfies Partial<typeof app.UI>);
}

/** 数据读出来之前先显示的页面：数字都是「–」。 */
function buildViewSkeleton(app: ReturnType<typeof legacyApp>): PantryView {
  const card = (status: 'in_stock' | 'expiring' | 'expired' | 'empty') => ({ status, count: '–', zero: true, pieces: '共 –件', selected: status === 'in_stock' });
  return {
    summary: '正在读取库存…', expiringTitle: '', statusCards: [card('in_stock'), card('expiring'), card('expired'), card('empty')],
    categories: [{ id: 'all', label: '全部', iconHtml: '', count: '', hidden: false, active: true },
      ...categoryIds.map(id => ({ id, label: app.CATEGORIES[id].label, iconHtml: app.Utils.getCategoryIcon(id, 20), count: '', hidden: false, active: false }))],
    categoriesCollapsed: false, snackCans: { shown: false, active: false }, search: '', brands: [], brand: 'all', sort: 'exp_asc',
    sortOptions: ['exp_asc', 'exp_desc', 'prod_desc', 'qty_desc', 'brand_asc'], display: 'card', showStatusHint: false, result: '', list: { kind: 'cards', tight: false, cards: [], months: [] },
    pager: hiddenPager, historyHint: false
  };
}
