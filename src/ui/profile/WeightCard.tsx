// 首页的体重趋势卡。

import { dotRadius, type WeightChart, type WeightRange } from '../../core/weight-chart';
import { cx } from '../cx';
import { UiIcon } from '../components/UiIcon';
import { pawShape } from './LineIcon';
import { CardPin } from './parts';
import type { ProfileActions, ProfileTheme, WeightCardView } from './types';

const n = (value: number) => value.toFixed(1);

function Chart({ chart, label, theme }: { chart: WeightChart; label: string; theme: ProfileTheme }) {
  const { points } = chart;
  const last = points[points.length - 1]!;
  const single = points.length === 1;
  const line = points.map(point => n(point.x) + ',' + n(point.y)).join(' ');
  const picture = (
    <svg className={cx('profile-chart profile-chart--' + theme, single && 'profile-chart--single')} viewBox={`0 0 ${chart.width} ${chart.height}`} role="img" aria-label={label}>
      <line className="profile-chart-base" x1="22" y1={chart.baseY} x2={chart.width - 22} y2={chart.baseY} />
      {!single && <polygon className="profile-chart-fill" points={`${line} ${n(last.x)},${chart.baseY} ${n(points[0]!.x)},${chart.baseY}`} />}
      {!single && <polyline points={line} className="profile-chart-line" />}
      {points.map((point, index) => (
        <g key={index} className={cx('profile-chart-point profile-chart-point--static', point === last && 'profile-chart-point--last')} transform={`translate(${n(point.x)} ${n(point.y)})`}>
          {point.paw ? <g className="profile-chart-point-dot" style={{ fill: point.color }} transform={`scale(${point.paw.toFixed(2)}) translate(-12 -11.6)`}>{pawShape}</g>
            : <circle className="profile-chart-point-dot" style={{ fill: point.color }} r={dotRadius} />}
          {point.bubble && (
            <g className="profile-chart-bubble">
              <rect x={n(-point.bubble.width / 2)} y={n(point.bubble.tip - 71)} width={point.bubble.width} height="57" rx="28.5" />
              <path d={`M-13 ${n(point.bubble.tip - 14)} L0 ${n(point.bubble.tip)} L13 ${n(point.bubble.tip - 14)} Z`} />
              <text y={n(point.bubble.tip - 33)} textAnchor="middle">{point.bubble.text}</text>
            </g>
          )}
          {point.value && <text className="profile-chart-value" y={n(point.value.y)} textAnchor="middle">{point.value.text}</text>}
        </g>
      ))}
      {chart.labels.map(entry => <text key={entry.text} x={n(entry.x)} y={chart.labelY} textAnchor="middle" className="profile-chart-label">{entry.text}</text>)}
    </svg>
  );
  if (!single) return picture;
  return <div className="profile-chart-single">{picture}<small className="profile-chart-single-note">再记录一次，就能看到体重趋势。</small></div>;
}

function CatFace() {
  return (
    <svg width="20" height="20" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 14 L7 5 L15 10 Z" fill="#F0B57A" stroke="#F0B57A" strokeWidth="2" strokeLinejoin="round" />
      <path d="M26 14 L25 5 L17 10 Z" fill="#F0B57A" stroke="#F0B57A" strokeWidth="2" strokeLinejoin="round" />
      <ellipse cx="16" cy="19" rx="11" ry="9.5" fill="#F7B86A" />
      <path d="M10.5 18 Q12 16.5 13.5 18 M18.5 18 Q20 16.5 21.5 18" stroke="#5A3319" strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <circle cx="9" cy="21.5" r="2" fill="#FF9DB4" opacity="0.8" /><circle cx="23" cy="21.5" r="2" fill="#FF9DB4" opacity="0.8" />
    </svg>
  );
}

const ranges: [WeightRange, string][] = [['all', '全部'], ['y1', '近 1 年'], ['m3', '3 个月']];

export function WeightCard({ view, theme, actions }: { view: WeightCardView; theme: ProfileTheme; actions: ProfileActions }) {
  const fridge = theme === 'fridge';
  const chart = view.chart ? <Chart chart={view.chart} label={view.chartLabel} theme={theme} />
    : <div className="profile-chart-empty"><strong>{view.empty.title}</strong><small>{view.empty.hint}</small></div>;
  return (
    <section className={'cp-card cp-card--' + theme + ' cp-weight'} aria-label="体重趋势">
      {fridge && <CardPin tone="blue" />}
      <div className="cp-head">
        <div className="cp-title">{fridge && <CatFace />}<h3>体重趋势</h3></div>
        <button type="button" className="cp-btn" data-action="weight-add" onClick={actions.addWeight}><span aria-hidden="true">+</span>{' 记体重'}</button>
      </div>
      {view.change && (
        <div className="cp-delta-row">
          <span className="cp-tag cp-delta">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={view.change.up ? 'M12 20V5M6 11l6-6 6 6' : 'M12 4v15M6 13l6 6 6-6'} />
            </svg>
            {view.change.text}
          </span>
          {fridge && <span className="fh-date">{view.change.date + ' 最近称重'}</span>}
        </div>
      )}
      {fridge ? (
        <div className="fh-paper"><span className="fh-tape fh-tape--yellow fh-tape--right" aria-hidden="true" /><span className="fh-fold" aria-hidden="true" />{chart}</div>
      ) : chart}
      {view.hasRecords && (
        <div className="cp-footer">
          <div className="cp-range" role="group" aria-label="趋势时间范围">
            {ranges.map(([range, label]) => (
              <button key={range} type="button" data-action="profile-range-option" data-range={range} aria-pressed={view.range === range} onClick={() => actions.setRange(range)}>{label}</button>
            ))}
          </div>
          <button type="button" className="cp-link" data-action="weight-history" onClick={actions.openWeightHistory}>{'体重历史 '}<UiIcon name="chevron-right" /></button>
        </div>
      )}
    </section>
  );
}
