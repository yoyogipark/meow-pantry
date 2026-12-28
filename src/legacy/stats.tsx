// 把喂养分析页接到旧代码上。旧代码照旧调用 Stats.renderStatsView()，调用返回时页面已经更新。
// 当前子页、筛选和展开状态仍放在 MeowPantry.state 里，和其他页面共用。

import { hiddenPager } from '../ui/components/Pager';
import { clearPantryFilters } from './navigation';
import { turnPage } from './paging';
import { askDiscard } from './item-actions';
import type { StatsActions, StatsView } from '../ui/stats/types';
import { pageMounter } from '../ui/mountPage';
import { StatsPage } from '../ui/stats/StatsPage';
import { remeasureAll } from '../ui/useRemeasure';
import { legacyApp } from './globals';
import { buildBrandView } from './stats-brand';
import { buildPalView } from './stats-pal';
import { buildStockView, type StockToggles } from './stats-stock';

const emptyStats = {
  stock: { attentionCount: '', expired: [], feedNext: { urgent: [], surplus: [], rest: [] }, values: [], mainNotes: [], miniNotes: [], sample: false, guessed: null,
    effects: { count: '', badges: [], selected: null }, timeline: { open: false, nearest: '', total: '', months: [], expanded: false, totalText: '' } },
  pal: { total: '', groups: [], tiers: [], distributionLabel: '', filter: null, reviewCount: '', records: [], pager: { ...hiddenPager, total: '' }, empty: null },
  brand: { feedCount: '', feedEmpty: null, foods: [], care: { med: null, nursing: null, supp: null, none: '', count: '0' }, shown: 'food', scopes: [], sortingByStock: false, currency: 'CNY', note: '', total: '',
    brands: [], brandsEmpty: '', showAll: null }
} satisfies Omit<StatsView, 'blocked' | 'tab'>;

const surplusKey = 'mp_feed_surplus_expanded';
const timelineKey = 'mp_timeline_open';
/** 展开状态只存在这台设备上，读写失败时按收起处理。 */
function recall(key: string): string {
  try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
}
function remember(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* 只影响下次是否展开 */ }
}

export function installStats(): void {
  const app = legacyApp();
  const mount = pageMounter('viewStats');
  let view: StatsView = { blocked: false, tab: 'stock', ...emptyStats };
  const toggles: StockToggles = { selectedEffect: '', effectListExpanded: false, timelineExpanded: false, timelineOpen: recall(timelineKey) === '1',
    surplusExpanded: new Set(recall(surplusKey).split(',').filter(Boolean)) };

  const show = () => mount(<StatsPage view={view} actions={actions} />);

  function render(): void {
    const { state, Storage, Stats, Utils } = app;
    if (Storage.getPreviewSources()?.mixed) {
      view = { ...view, blocked: true };
      show();
      return;
    }
    const metrics = Stats.computeOverviewMetrics(state.items, state.logs);
    if (!Stats.effectReserve(state.items).has(toggles.selectedEffect)) Object.assign(toggles, { selectedEffect: '', effectListExpanded: false });
    const today = Utils.getLocalTodayStr();
    view = {
      blocked: false,
      tab: state.statsSubTab || 'stock',
      stock: buildStockView(app, metrics, today, toggles),
      pal: buildPalView(app),
      brand: buildBrandView(app, metrics.recent30, today)
    };
    show();
  }
  // 点击后统一走 Stats.renderStatsView，和旧代码的入口相同。
  const update = () => app.Stats.renderStatsView!();

  const actions: StatsActions = {
    turnRatingPage(page) { turnPage(app, 'tierPage', page, 'palTierCardsList', update); },
    selectTab(tab) { app.state.statsSubTab = tab; update(); },
    addFirst: () => app.UI.openAddModal?.(),
    feed(itemId, flavorId) {
      app.UI.openFeedModal?.(itemId);
      if (!flavorId) return;
      const select = document.getElementById('feedFlavorSelect') as HTMLSelectElement;
      select.value = flavorId;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    discardExpired: (itemId, flavorId, opened) => askDiscard(app, itemId, flavorId, opened),
    showCategory(category, status) {
      const { state, UI, CATEGORIES } = app;
      clearPantryFilters(app);
      state.catFilter = category;
      if (status === 'expiring') {
        state.statusFilter = 'expiring';
        state.pantryHealthFilter = 'expiring_packages';
      } else if (status === 'opened') state.pantryHealthFilter = 'opened';
      UI.renderAll();
      UI.switchTab('pantry');
      UI.showToast('已筛选分类：' + CATEGORIES[category as keyof typeof CATEGORIES].label);
    },
    toggleEffect(tag) {
      Object.assign(toggles, { selectedEffect: toggles.selectedEffect === tag ? '' : tag, effectListExpanded: false });
      update();
    },
    toggleEffectList() { toggles.effectListExpanded = !toggles.effectListExpanded; update(); },
    openProduct: itemId => app.UI.openPantryBatch!(itemId),
    toggleSurplus(category) {
      const next = new Set(toggles.surplusExpanded);
      if (!next.delete(category)) next.add(category);
      toggles.surplusExpanded = next;
      remember(surplusKey, Array.from(next).join(','));
      update();
    },
    openTimeline(open) {
      if (open === toggles.timelineOpen) return;
      toggles.timelineOpen = open;
      remember(timelineKey, open ? '1' : '');
      update();
    },
    toggleTimeline() { toggles.timelineExpanded = !toggles.timelineExpanded; update(); },
    selectPalGroup(group) {
      if (group === app.state.statsPalGroup) return;
      Object.assign(app.state, { statsPalGroup: group, statsTierTab: 'all', tierPage: 1 });
      update();
    },
    toggleTier(tier) {
      Object.assign(app.state, { statsTierTab: app.state.statsTierTab === tier ? 'all' : tier, tierPage: 1 });
      update();
    },
    clearTier() {
      Object.assign(app.state, { statsTierTab: 'all', tierPage: 1 });
      update();
      // 「清除筛选」已经隐藏，把焦点放回评价按钮
      document.querySelector<HTMLElement>('#palTierTabBar [data-tier-tab]')?.focus();
    },
    toggleBatches(key) {
      const expanded = app.state.palExpandedGroups ??= new Set();
      if (!expanded.delete(key)) expanded.add(key);
      update();
    },
    restock(itemId, multipleBatches) {
      const item = app.state.items.find(entry => entry.id === itemId);
      if (item) app.UI.openRestockModal?.(item, { blankDates: multipleBatches });
    },
    showRecent(shown) { app.state.recentShown = shown; update(); },
    selectScope(scope) { Object.assign(app.state, { brandScopeFilter: scope, brandShowAll: false, brandOpen: '' }); update(); },
    toggleSort() {
      Object.assign(app.state, { brandSort: app.state.brandSort === 'spend' ? 'stock' : 'spend', brandShowAll: false, brandOpen: '' });
      update();
    },
    selectCurrency(currency) {
      if (currency === view.brand.currency) return;
      Object.assign(app.state, { brandCurrency: currency, brandShowAll: false, brandOpen: '' });
      update();
    },
    toggleShowAll() {
      app.state.brandShowAll = !app.state.brandShowAll;
      if (!app.state.brandShowAll) app.state.brandOpen = '';
      update();
    },
    toggleBrand(brand) { app.state.brandOpen = app.state.brandOpen === brand ? '' : brand; update(); }
  };

  // stats.js 和 ui.js 比 bundle.js 晚加载，这里先建好对象，它们会接着用。
  app.Stats ??= {} as typeof app.Stats;
  app.Stats.renderStatsView = render;
  app.Stats.syncCareExpandability = remeasureAll;
  app.UI ??= {} as typeof app.UI;
  app.UI.mountStatsView = () => {
    show();
    window.addEventListener('resize', remeasureAll);
    document.fonts?.addEventListener('loadingdone', remeasureAll);
  };
}
