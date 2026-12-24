// 切换底部的几个页面、重画，以及从一个页面跳到另一个页面的链接。

import { removeSamples } from '../actions/stock';
import { legacyApp, type LegacyApp } from './globals';

const tabs = { pantry: ['viewPantry', 'navBtnPantry'], daily: ['viewDaily', 'navBtnDaily'], stats: ['viewStats', 'navBtnStats'], profile: ['viewProfile', 'navBtnProfile'],
  settings: ['viewSettings', 'navBtnSettings'] } as const;
type Tab = keyof typeof tabs;
const tabNames = Object.keys(tabs) as Tab[];

export function clearPantryFilters({ state }: LegacyApp): void {
  Object.assign(state, { statusFilter: 'in_stock', pantryHealthFilter: '', catFilter: 'all', snackCanFilter: false, brandFilter: 'all', searchQuery: '', pantryPage: 1 });
}

export function installNavigation(): void {
  const app = legacyApp();
  const find = (id: string) => document.getElementById(id)!;
  /** 数据变了、但还没显示的页面，等切过去时再画。 */
  const stale = new Set<Tab>();
  const renderers: Record<Tab, (resetCategory: boolean) => void> = {
    pantry: resetCategory => app.UI.renderPantry!(resetCategory),
    daily: () => app.UI.renderDailyView!(),
    stats: () => app.Stats.renderStatsView!(),
    profile: () => app.CatProfileUI.render(),
    settings: () => app.UI.renderSettingsView!()
  };
  function render(tab: Tab, resetCategory = false): void {
    stale.delete(tab);
    renderers[tab](resetCategory);
  }

  function switchTab(tab: Tab): void {
    app.state.activeTab = tab;
    for (const name of tabNames) {
      const [view, button] = tabs[name];
      find(view).classList.toggle('hidden-view', name !== tab);
      find(button).classList.toggle('active', name === tab);
    }
    // 备份提醒横幅跟着当前页面走；设置页自己有备份状态，横幅留在粮仓
    find(tabs[tab === 'settings' ? 'pantry' : tab][0]).querySelector('.page-hero-card')!.after(find('unbackedBanner'));
    if (stale.has(tab) || tab === 'settings' || tab === 'profile') render(tab);
    app.UI.remeasure!();
    window.scrollTo(0, 0);
  }

  function renderAll(options?: { resetMissingCategory?: boolean }): void {
    const resetCategory = Boolean(options?.resetMissingCategory);
    find('sampleBanner').classList.toggle('hidden-view', !app.state.items.some(item => item.isSample));
    app.UI.renderMedReminderBanner!();
    app.UI.refreshBackupReminders?.();
    for (const tab of tabNames) {
      stale.add(tab);
      // 重置分类会改 catFilter，不能等到切回粮仓时再做
      if (tab === app.state.activeTab || (tab === 'pantry' && resetCategory)) render(tab, resetCategory);
    }
  }

  /** 库存列表翻到这件商品，滚到屏幕中间。 */
  function showInPantry(id: string): void {
    const { state, UI } = app, item = state.items.find(entry => entry.id === id);
    if (!item) { UI.showToast('未找到对应的库存批次'); return; }
    clearPantryFilters(app);
    state.catFilter = 'can';
    state.searchQuery = item.name;
    renderAll();
    switchTab('pantry');
    // 详细卡片认「历史记录」按钮，极简行认整行按钮
    const button = () => Array.from(find('pantryList').querySelectorAll<HTMLElement>('[data-action="item-history"], [data-compact-detail]'))
      .find(({ dataset }) => (dataset.compactDetail || dataset.id) === id);
    while (!button() && !(find('nextPageBtn') as HTMLButtonElement).disabled) {
      state.pantryPage++;
      UI.renderPantry!();
    }
    const found = button();
    if (found) found.closest('article, .compact-stock-card')?.scrollIntoView?.({ block: 'center' });
    else UI.showToast('未找到对应的库存批次');
  }

  /** 天数预测里的链接：设置喂食量、补填净含量、看剩余的那件、去补货。 */
  function followLink({ dataset, title }: HTMLElement): void {
    const { forecastAction, forecastCategory: category = '', batchId = '' } = dataset, { UI } = app;
    if (forecastAction === 'estimate') UI.showToast(title);
    else if (forecastAction === 'settings') {
      switchTab('settings');
      // 用餐单时没有这几个输入框，停在餐单那一行
      const input = document.querySelector<HTMLElement>(`[data-daily-feed="${category}"]`) ?? document.getElementById('settingsMealPlanBtn')!;
      input.scrollIntoView?.({ block: 'center' });
      input.focus();
    } else if (forecastAction === 'weight') {
      if (!app.state.items.some(item => item.id === batchId)) return;
      switchTab('pantry');
      UI.openEditModal!(batchId, 'fieldNetWeight');
    } else if (forecastAction === 'remainder') showInPantry(batchId);
  }

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    switchTab: tab => switchTab(tab as Tab),
    renderAll,
    mountNavigation() {
      for (const tab of tabNames) find(tabs[tab][1]).addEventListener('click', () => switchTab(tab));
      document.addEventListener('click', event => {
        const link = (event.target as Element).closest<HTMLElement>('[data-forecast-action]');
        if (link) followLink(link);
      });
      find('quickBackupNowBtn').addEventListener('click', () => switchTab('settings'));
      find('dismissBackupBannerBtn').addEventListener('click', () => {
        app.UI.snoozeBackupBanner!();
        find('unbackedBanner').classList.add('hidden-view');
      });
      find('clearSamplesBtn').addEventListener('click', () => {
        removeSamples(app, ok => { if (ok) app.UI.showToast('示例体验数据已清空'); });
        renderAll();
      });
    }
  } satisfies Partial<typeof app.UI>);
}
