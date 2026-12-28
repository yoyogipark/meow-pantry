// 今日合计 / 当日合计：猫粮、湿粮、冻干对比餐单或每日喂食量，用一排小猫爪表示进度。data-forecast-action 的点击由 src/legacy/navigation.ts 统一处理。

import { Fragment, memo } from 'react';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import { TitleIcon } from './TitleIcon';
import type { DayTotals, TotalCell } from './types';

export const Totals = memo(function Totals({ totals }: { totals: DayTotals | string }) {
  return (
    <section id="dailyTotals" className="ios-card daily-card" aria-label="喂食合计">
      {typeof totals === 'string' ? totals : <>
        <div className="daily-heading">
          <TitleIcon tone="totals"><Markup html={totals.cells[0]!.iconHtml} /></TitleIcon>
          <h3 className="daily-card-title">{totals.title}</h3>
          {totals.dateTag && <span className="daily-total-datetag pill pill--m">{totals.dateTag}</span>}
          {!totals.noTargets && <span className="daily-support daily-total-meta">{totals.compared}</span>}
        </div>
        <div className="daily-total-grid">
          {totals.cells.map(cell => <Cell key={cell.category} cell={cell} unset={totals.isToday && !totals.planned && !totals.noTargets && !cell.target} compared={totals.cells.some(other => other.target)} />)}
        </div>
        {totals.treats.length > 0 && (
          <div className="daily-total-treat" title="不设目标，不计入达标">
            <span>零食</span><i className="daily-leader" aria-hidden="true" /><span>{totals.treats.map(({ number, unit }, index) => <Fragment key={unit}>{index > 0 && ' · '}<strong data-consumed-grams={unit === 'g' ? '' : undefined}>{number}</strong>{unit}</Fragment>)}</span>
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

// 一排五只小猫爪，吃了目标的几成就亮到哪里；没有目标的写一句话，三栏一样高
function Paws({ cell }: { cell: TotalCell }) {
  const over = Boolean(cell.over);
  return (
    <div className="daily-total-track" aria-hidden="true">
      <PawRow />
      <span className={cx(over && 'is-over')} style={{ width: (over ? 100 : cell.percent) + '%' }}><PawRow /></span>
    </div>
  );
}

function PawRow() {
  return (
    <svg viewBox="0 0 80 16">
      {[8, 24, 40, 56, 72].map(x => (
        <g key={x} transform={`translate(${x} 9)`}>
          <ellipse cy="2" rx="5" ry="4" /><circle cx="-5" cy="-3" r="1.9" /><circle cx="-2" cy="-6" r="1.9" /><circle cx="2" cy="-6" r="1.9" /><circle cx="5" cy="-3" r="1.9" />
        </g>
      ))}
    </svg>
  );
}

function Head({ cell }: { cell: TotalCell }) {
  return (
    <span className="daily-total-label">
      <span className="daily-support"><Markup html={cell.iconHtml} />{cell.label}</span>
      {cell.status ? <span className="daily-total-badge" data-status={cell.status.key}>{cell.status.label}</span> : cell.over && <span className="daily-total-over">{cell.over}</span>}
    </span>
  );
}

function Value({ cell }: { cell: TotalCell }) {
  return (
    <div className="daily-total-values">
      <strong data-consumed-grams="">{cell.grams}</strong><span className="daily-total-unit">g</span>
      {cell.target && <span className="daily-target">{cell.target}</span>}
    </div>
  );
}

/** compared：至少有一样有目标；一样都没有时不逐个写「没有目标」。 */
function Cell({ cell, unset, compared }: { cell: TotalCell; unset: boolean; compared: boolean }) {
  if (unset) {
    return (
      <button type="button" className={cx('daily-total-unset', cell.isZero && 'is-zero')} data-forecast-action="settings" data-forecast-category={cell.category}>
        <Head cell={cell} /><Value cell={cell} /><span className="daily-total-none">未设目标 ›</span>
      </button>
    );
  }
  return (
    <div className={cx('daily-total-cell', cell.over && 'is-over', cell.isZero && 'is-zero')} data-category={cell.category}
      title={cell.status ? [cell.status.label, cell.status.note].join(' ') : cell.over || undefined}>
      <Head cell={cell} /><Value cell={cell} />
      {cell.target ? <Paws cell={cell} /> : compared && <span className="daily-total-none">没有目标</span>}
    </div>
  );
}
