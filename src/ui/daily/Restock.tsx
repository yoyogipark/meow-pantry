// 「粮快吃完了」：自己一张白卡，放在护理与用药提醒下面。点文字去看粮仓储备，点「知道了」收起。

import { Fragment, memo } from 'react';
import { Markup } from '../components/Markup';
import type { RestockView } from './types';

export const Restock = memo(function Restock({ view, onOpen, onHide }: { view: RestockView | null; onOpen(): void; onHide(): void }) {
  if (!view) return null;
  const { title, iconHtml, gone, low } = view;
  return (
    <section id="dailyRestock" className="meal-card" aria-label="补货提醒">
      <button id="openRestockBtn" type="button" onClick={onOpen}>
        <span className="meal-icon"><Markup html={iconHtml} /></span>
        <span className="restock-copy">
          <strong className="meal-name">{title}<i aria-hidden="true"> ›</i></strong>
          <span className="meal-sub">
            {gone.join(' · ')}{gone.length > 0 && low.length > 0 && ' · '}
            {low.map(({ label, days }, index) => <Fragment key={label}>{index > 0 && ' · '}<span>{!index && '约剩 '}{label} <b>{days}</b> 天</span></Fragment>)}
          </span>
        </span>
      </button>
      <button id="hideRestockBtn" type="button" className="ios-btn ios-btn-secondary" onClick={onHide}>知道了</button>
    </section>
  );
});
