// 喂养分析页。数据由 src/legacy/stats-view.ts 整理，样式沿用 css/ 里的类名和 ID（docs/design/stats.md）。

import type { ReactNode } from 'react';
import { PageHeader } from '../components/PageHeader';
import { cx } from '../cx';
import { BrandPanel } from './BrandPanel';
import { PalPanel } from './PalPanel';
import { StockPanel } from './StockPanel';
import type { StatsActions, StatsTab, StatsView } from './types';

const tabs: { key: StatsTab; label: string; icon: ReactNode }[] = [
  { key: 'stock', label: '消耗与到期', icon: <path d="M5 20V10M12 20V4M19 20v-7" /> },
  { key: 'pal', label: '适口性档案', icon: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c1 1.5 2 2 3.5 2s2.5-.5 3.5-2M9 10h.01M15 10h.01" /></> },
  { key: 'brand', label: '品牌与偏好', icon: <><path d="M4 4h7l9 9-7 7-9-9z" /><circle cx="8.5" cy="8.5" r="1" /></> }
];

export function StatsPage({ view, actions }: { view: StatsView; actions: StatsActions }) {
  const hidden = (tab: StatsTab) => cx((view.blocked || view.tab !== tab) && 'hidden-view');
  return (
    <>
      <PageHeader title="喂养分析" subtitle="消耗、到期与口味偏好">
        <rect x="18" y="54" width="66" height="15" rx="3" fill="#F9E5CA" stroke="#C99569" strokeWidth="1.3" />
        <rect x="42" y="61" width="5" height="5" rx="1" fill="#DBA16D" />
        <rect x="49" y="57" width="5" height="9" rx="1" fill="#B78053" />
        <rect x="56" y="59" width="5" height="7" rx="1" fill="#E9BBA5" />
      </PageHeader>
      <div className="feeding-tabs">
        <div id="statsSubTabSwitch" className="index-tabs" role="group" aria-label="喂养分析视图">
          {tabs.map(({ key, label, icon }) => (
            <button key={key} type="button" data-stats-subtab={key} aria-pressed={view.tab === key}
              className={cx('index-tab', view.tab === key && 'active')} onClick={() => actions.selectTab(key)}>
              <svg className="stats-tab-icon" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
                strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>
      <p id="statsPreviewUnavailable" className={cx('ios-card', !view.blocked && 'hidden-view')}>数据来源不一致或无法核对，统计和分析暂不可用。</p>
      <div id="statsSubViewStock" className={hidden('stock')}><StockPanel view={view.stock} actions={actions} /></div>
      <div id="statsSubViewPal" className={hidden('pal')}><PalPanel view={view.pal} actions={actions} /></div>
      <div id="statsSubViewBrand" className={hidden('brand')}><BrandPanel view={view.brand} actions={actions} /></div>
    </>
  );
}
