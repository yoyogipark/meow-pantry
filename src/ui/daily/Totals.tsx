// 今日合计 / 当日合计：猫粮、湿粮、冻干对比每日喂食量。data-forecast-action 的点击由 src/legacy/navigation.ts 统一处理。

import { memo } from 'react';
import { cx } from '../cx';
import type { DayTotals, TotalCell } from './types';

export const Totals = memo(function Totals({ totals }: { totals: DayTotals | string }) {
  return (
    <section id="dailyTotals" className="ios-card daily-card" aria-label="喂食合计">
      {typeof totals === 'string' ? totals : <>
        <div className="daily-heading">
          <h3 className="daily-card-title">{totals.title}</h3>
          {totals.dateTag && <span className="daily-total-datetag pill pill--m">{totals.dateTag}</span>}
          <span className="daily-support daily-total-meta">{totals.compared}</span>
        </div>
        <div className="daily-total-grid">
          {totals.cells.map(cell => totals.isToday ? <TodayCell key={cell.category} cell={cell} planned={totals.planned} /> : <PastCell key={cell.category} cell={cell} />)}
        </div>
        {totals.treatGrams && (
          <div className="daily-total-treat">
            <span className="daily-total-treat-main"><span>零食</span><strong data-consumed-grams="">{totals.treatGrams}</strong><span>克</span></span>
            <span className="daily-total-treat-note">不设目标 · 不计入达标</span>
          </div>
        )}
        {totals.unknown && <p className="daily-support">{totals.unknown}</p>}
        {totals.isToday && totals.noTargets && (
          <button type="button" className="ios-btn-text" data-forecast-action="settings" data-forecast-category="dry">设置每日喂食量，查看每日对比 ›</button>
        )}
      </>}
    </section>
  );
});

function Label({ cell, over }: { cell: TotalCell; over?: string }) {
  return (
    <span className="daily-total-label"><span className="daily-support">{cell.label}</span>{over && <span className="daily-total-over">{over}</span>}</span>
  );
}

function Value({ cell, target }: { cell: TotalCell; target: string }) {
  return <>
    <strong data-consumed-grams="">{cell.grams}</strong><span className="daily-total-unit">克</span>
    {target && <span className="daily-target">{target}</span>}
  </>;
}

function TodayCell({ cell, planned }: { cell: TotalCell; planned: boolean }) {
  if (!cell.target && !planned) {
    return (
      <button type="button" className="daily-total-unset" data-forecast-action="settings" data-forecast-category={cell.category}>
        <Label cell={cell} />
        <span className="daily-total-values"><Value cell={cell} target="未设目标" /></span>
        <span className="daily-total-track" aria-hidden="true" />
      </button>
    );
  }
  return (
    <div className={cx('daily-total-cell', cell.over && 'is-over', cell.isZero && 'is-zero')} title={cell.over || undefined}>
      <Label cell={cell} over={cell.over} />
      <div className="daily-total-values"><Value cell={cell} target={cell.target} /></div>
      <div className="daily-total-track" aria-hidden="true"><span className={cx(cell.over && 'is-over')} style={{ width: cell.percent + '%' }} /></div>
    </div>
  );
}

function PastCell({ cell }: { cell: TotalCell }) {
  return (
    <div className={cx('daily-total-cell', cell.status?.key === 'over' && 'is-over', cell.isZero && 'is-zero')}>
      <Label cell={cell} />
      <div className="daily-total-values"><Value cell={cell} target={cell.target} /></div>
      <div className="daily-total-status">
        {cell.status && <>
          <span className="daily-total-badge pill pill--m" data-status={cell.status.key}>{cell.status.label}</span>
          <span className="daily-total-note">{cell.status.note}</span>
        </>}
      </div>
    </div>
  );
}
