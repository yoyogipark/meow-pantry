// 「消耗与到期」：需要处理、接下来先喂、粮仓储备、功效储备、未来到期。
// 相邻的文字拼成一个字符串再输出：分成几段的话，浏览器会各自取整宽度，小胶囊会差半个像素。

import { Fragment, useRef } from 'react';
import { EmptyNote } from '../components/EmptyNote';
import { FeedButton } from '../components/FeedButton';
import { Markup } from '../components/Markup';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { useRemeasureOnResize } from '../useRemeasure';
import { CardIcon } from './CardHeading';
import { MiniQuantity } from './MiniQuantity';
import type { EffectReserve, MainNote, MainNoteNotice, MiniNote, RiskTask, StatsActions, StockView, Timeline, TimelineProduct } from './types';

const estimateHint = '有开封余量未填写，预测按整件估算';
const timelinePreview = 5;

export function StockPanel({ view, actions }: { view: StockView; actions: StatsActions }) {
  const grid = useRef<HTMLDivElement>(null);
  useRemeasureOnResize(grid);
  return (
    <>
      <Attention view={view} actions={actions} />
      <section className="ios-card feeding-extra feeding-priority tape-card tape-card--green">
        <div className="feeding-section-heading analysis-card-heading">
          <CardIcon name="paw" tone="dry" /><h2 className="analysis-card-title">接下来先喂</h2><span className="analysis-card-meta">开封优先 · 早到期优先</span>
        </div>
        <div id="priorityFeedList">
          {view.priority.map((entry, index) => (
            <div key={entry.key} className={cx('priority-row', entry.opened && 'priority-row--opened', entry.atRisk && 'priority-row--risk')}>
              <span className="priority-index">{index + 1}</span>
              <div className="priority-copy">
                <div className="priority-name"><span>{entry.brand}</span> <strong>{entry.name}</strong></div>
                <div className="priority-reason">
                  {index === 0 && <span className="priority-today">今天</span>}{entry.reason + (entry.atRisk ? ' · ' : '')}
                  {entry.atRisk && <span className="priority-risk">吃不完风险</span>}
                </div>
              </div>
              <FeedButton itemId={entry.itemId} flavorId={entry.flavorId} label={'记喂食：' + entry.name} onFeed={actions.feed} />
            </div>
          ))}
          {!view.priority.length && <EmptyNote variant="small">暂无在库食品或营养品</EmptyNote>}
        </div>
      </section>

      <div className="ios-card stats-panel feeding-overview">
        <div className="reserve-heading analysis-card-heading">
          <CardIcon name="box" tone="can" /><h2 className="feeding-section-title analysis-card-title">粮仓储备</h2>
          <span id="forecastValueLabel" className="visually-hidden">在库价值</span>
          <div id="forecastValues" className="forecast-values coin-pills" role="group" aria-labelledby="forecastValueLabel">
            {view.values.map(({ currency, amount, unit }) => (
              <span key={currency} className={'coin-pill is-' + currency.toLowerCase()}>
                <span className="coin" aria-hidden="true" /><strong>{amount}<small>{unit}</small></strong>
              </span>
            ))}
            {!view.values.length && <strong className="is-empty">暂无金额</strong>}
          </div>
        </div>
        <div id="categoryStatsGrid" className="tray forecast-tray" ref={grid}>
          <div className="forecast-notes forecast-notes--main">
            {view.mainNotes.map(note => <MainNoteCard key={note.category} note={note} actions={actions} />)}
          </div>
          <div className="forecast-notes forecast-notes--mini">
            {view.miniNotes.map(note => <MiniNoteCard key={note.category} note={note} actions={actions} />)}
          </div>
        </div>
      </div>

      <section className="ios-card stats-panel effect-reserve tape-card tape-card--pink" aria-labelledby="effectReserveTitle">
        <div className="effect-reserve-heading analysis-card-heading">
          <CardIcon name="star" tone="supp" /><h2 id="effectReserveTitle" className="stats-panel-title analysis-card-title">功效储备</h2>
          <span id="effectReserveCount" className="analysis-card-meta">{view.effects.count}</span>
        </div>
        <Effects effects={view.effects} actions={actions} />
      </section>

      <details className="ios-card feeding-extra feeding-timeline">
        <summary className="analysis-card-heading">
          <CardIcon name="calendar" tone="freeze" /><span className="analysis-card-title">未来到期时间轴</span>
          {' '}<small id="expiryTimelineCountBadge" className="analysis-card-meta">{view.timeline.badge}</small>
        </summary>
        <div id="expiryMonthTimelineList"><TimelineList timeline={view.timeline} onToggle={actions.toggleTimeline} /></div>
      </details>
    </>
  );
}

function Attention({ view, actions }: { view: StockView; actions: StatsActions }) {
  const { risks, expired } = view;
  return (
    <section id="feedingAttention" aria-labelledby="feedingAttentionTitle"
      className={cx('ios-card stitch-pad feeding-attention', !risks.length && !expired.tasks.length && 'hidden-view')}>
      <div className="analysis-card-heading">
        <CardIcon name="alert" tone="danger" /><h2 id="feedingAttentionTitle" className="analysis-card-title">需要处理</h2>
        <span id="feedingAttentionCount" className="analysis-card-badge analysis-card-badge--danger">{view.attentionCount}</span>
      </div>
      <section id="feedingTasks" className={cx(!risks.length && 'hidden-view')} aria-label="吃不完风险与临期">
        <div id="feedingTaskList" className="feeding-risk-list">
          {risks.map((task, index) => (
            <Fragment key={task.itemId}>
              {index > 0 && <div className="feeding-divider" aria-hidden="true" />}
              <RiskRow task={task} actions={actions} />
            </Fragment>
          ))}
        </div>
      </section>
      <details id="feedingExpiredTasks" className={cx('feeding-expired', !expired.tasks.length && 'hidden-view')}>
        <summary>
          <span className="feeding-expired-copy">
            <strong id="feedingExpiredCount">{expired.count}</strong><small id="feedingExpiredSummary">{expired.summary}</small>
          </span>
          <span className="feeding-expired-action">
            <span className="feeding-expired-action-label--closed">展开</span>
            <span className="feeding-expired-action-label--open">收起</span>
          </span>
        </summary>
        <div id="feedingExpiredList" className="feeding-task-list">
          {expired.tasks.map((task, index) => (
            <Fragment key={task.key}>
              {index > 0 && <div className="feeding-divider feeding-divider--expired" aria-hidden="true" />}
              <button type="button" className="feeding-task-row" data-discard-item={task.itemId} data-discard-opened={task.opened}
                data-discard-flavor={task.flavorId} onClick={() => actions.discardExpired(task.itemId, task.flavorId ?? '', task.opened)}>
                <span className="feeding-task-dot" aria-hidden="true" />
                <span className="feeding-task-name" title={[task.brand, task.name].filter(Boolean).join(' ')}>
                  {task.brand && <><small>{task.brand}</small> </>}<strong>{task.name}</strong>
                </span>
                <span className="feeding-task-quantity">{task.quantity}</span>
                <span className="feeding-task-days">{task.days}</span>
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m9 18 6-6-6-6" /></svg>
              </button>
            </Fragment>
          ))}
        </div>
      </details>
    </section>
  );
}

function RiskRow({ task, actions }: { task: RiskTask; actions: StatsActions }) {
  const risky = task.wasteGrams !== null;
  return (
    <div className={'feeding-warning-row feeding-warning-row--' + (risky ? 'risk' : 'expiring')}>
      <div className="feeding-warning-heading">
        <span className="feeding-warning-name">{task.brand && <><span>{task.brand}</span> </>}<strong>{task.name}</strong></span>
        {risky && <span className="feeding-task-status feeding-task-status--risk">吃不完风险</span>}
      </div>
      <div className="feeding-risk-facts">
        <span className="feeding-risk-fact feeding-risk-fact--soon">{task.opening ? '开封剩 ' : '包装剩 '}<b>{task.days}</b> 天</span>
        <span className="feeding-risk-fact"><b>{task.dailyGrams}</b>克/天 · <b>{task.neededDays}</b> 天吃完</span>
        {risky ? <span className="feeding-risk-fact feeding-risk-fact--danger">预计浪费 <b>{'≈' + task.wasteGrams}</b> 克</span>
          : <span className="feeding-risk-fact">余 <b>{task.remainingGrams}</b> 克</span>}
      </div>
      {task.estimated && <p className="feeding-warning-note">开封余量未填写，按整件估算</p>}
      {!task.feedable && <p>请先处理已过期开封件。</p>}
      {task.feedable && !task.inPriority && (
        <div className="feeding-warning-action"><FeedButton itemId={task.itemId} flavorId={task.feedable.flavorId} onFeed={actions.feed} /></div>
      )}
    </div>
  );
}

const mainPaper = { can: 'yellow', dry: 'orange', freeze: 'blue' };
const miniPaper = { treat: 'pink', supp: 'green', med: 'lilac', supplies: 'beige' };

function MainNoteCard({ note, actions }: { note: MainNote; actions: StatsActions }) {
  const { category, days } = note;
  const statuses = ([['expiring', '临期', note.expiring], ['opened', '开封', note.opened]] as const).filter(([, , count]) => count);
  return (
    <article className={cx('note', 'note--' + mainPaper[category], 'forecast-tile forecast-tile--' + category, note.urgent && 'forecast-tile--urgent')}>
      {/* 猫头冰箱贴：颜色由 .note--* 的 --cat-head 决定 */}
      <svg className="cat-magnet" viewBox="0 0 30 24" width="26" height="21" aria-hidden="true" focusable="false">
        <path className="cat-magnet-body" d="M3 1l7 4.5h10L27 1l2 13.5c.5 5-5 8.5-14 8.5S.5 19.5 1 14.5z" />
        <ellipse className="cat-magnet-shine" cx="8" cy="9" rx="3.4" ry="2.2" transform="rotate(-28 8 9)" />
        <circle className="cat-magnet-eye" cx="10.5" cy="14" r="1.4" /><circle className="cat-magnet-eye" cx="19.5" cy="14" r="1.4" />
        <path className="cat-magnet-mouth" d="M13.4 17.4q1.6 1.5 3.2 0" />
      </svg>
      <i className="note-fold" aria-hidden="true" />
      {statuses.length > 0 && (
        <div className="forecast-package-status">
          {statuses.map(([status, label, count], index) => (
            <Fragment key={status}>
              {index > 0 && ' · '}
              <button type="button" data-jump-cat={category} data-package-status={status} onClick={() => actions.showCategory(category, status)}>{`${label} ${count}`}</button>
            </Fragment>
          ))}
        </div>
      )}
      <button type="button" className="forecast-category" data-jump-cat={category} onClick={() => actions.showCategory(category)}>
        <span className="fnote-name"><Markup html={note.iconHtml} />{note.label}{category === 'can' && <small className="fnote-sub">· 主食</small>}</span>
        <span className="fnote-days">
          {days ? (
            <span className={`forecast-days forecast-result--${days.tone} forecast-days--${days.level}`} aria-label={'约还能吃 ' + days.text}>
              <b>{days.value}</b><small>天</small>
            </span>
          ) : <strong className="forecast-quantity">—</strong>}
        </span>
        <span className="fnote-total">{note.total}</span>
        <span className="fnote-usage" title={note.average || undefined}>{note.usage}</span>
      </button>
      {note.notices.length > 0 && (
        <div className="forecast-notices">{note.notices.map((notice, index) => <Notice key={index} notice={notice} category={category} />)}</div>
      )}
    </article>
  );
}

// data-forecast-action 的点击由 src/legacy/navigation.ts 统一处理。
function Notice({ notice, category }: { notice: MainNoteNotice; category: string }) {
  switch (notice.kind) {
    case 'set-daily':
      return <button type="button" className="forecast-link" data-forecast-action="settings" data-forecast-category={category}>设置每日量，查看天数</button>;
    case 'text':
      return <div className="forecast-result">{notice.text}</div>;
    case 'missing-weight':
      return (
        <div className="forecast-missing">
          <span>{notice.text}</span><button type="button" data-forecast-action="weight" data-batch-id={notice.firstId}>去补填</button>
        </div>
      );
    case 'freeze-estimate':
      return (
        <span className="forecast-rate forecast-estimate-text">
          {notice.rate && <><span>{'每天' + notice.rate}</span><span aria-hidden="true">·</span></>}
          <span className="forecast-estimate-summary">整件估算
            <button type="button" className="forecast-estimate-info" data-forecast-action="estimate" title={estimateHint} aria-label={estimateHint}>
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                <circle cx="8" cy="8" r="6" /><path d="M8 7v4M8 4.5v.5" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        </span>
      );
    case 'dry-estimate':
      return (
        <button type="button" className="forecast-rate forecast-estimate-line" data-forecast-action="estimate" title={estimateHint} aria-description={estimateHint}>
          {(notice.rate && `按每天${notice.rate} · `) + '按整件估算'}
        </button>
      );
    case 'remainder':
      return (
        <button type="button" className="forecast-remainder-link" data-forecast-action="remainder" data-batch-id={notice.itemId}>
          有开封余量未填写，按整件估算 <span aria-hidden="true">→</span>
        </button>
      );
  }
}

function MiniNoteCard({ note, actions }: { note: MiniNote; actions: StatsActions }) {
  return (
    <button type="button" className={cx('note note--mini', 'note--' + miniPaper[note.category], 'forecast-tile forecast-tile--' + note.category)}
      data-jump-cat={note.category} title={note.detail || undefined} onClick={() => actions.showCategory(note.category)}>
      <i className="magnet" aria-hidden="true" /><i className="note-fold" aria-hidden="true" />
      <span className="fnote-mini-name">{note.label}</span>
      <MiniQuantity key={note.quantities.join('、')} quantities={note.quantities} />
    </button>
  );
}

function Effects({ effects, actions }: { effects: EffectReserve; actions: StatsActions }) {
  const { selected } = effects;
  return (
    <>
      <div id="effectReserveGrid" className="effect-badge-grid effect-reserve-grid">
        {effects.badges.map(({ tag, badgeHtml, selected: pressed }) => (
          <button key={tag} type="button" className="effect-badge-cell" data-effect-reserve={tag} aria-pressed={pressed}
            aria-controls="effectReserveList" onClick={() => actions.toggleEffect(tag)}>
            <Markup html={badgeHtml} /><span className="effect-badge-name">{tag}</span>
          </button>
        ))}
      </div>
      <div id="effectReserveList" className="effect-reserve-list" hidden={!selected} style={selected?.style}>
        {selected && <>
          <div className="effect-list-head">
            <span className="effect-list-dot" aria-hidden="true">
              <svg viewBox="0 0 24 24" focusable="false"><path className="eb-fill" d={selected.fill} /><path className="eb-stroke" d={selected.stroke} /></svg>
            </span>
            <strong>{selected.tag}</strong><span className="effect-list-total">{'· 共 ' + selected.total}</span>
            {selected.expandable && (
              <button type="button" className="effect-list-all" data-effect-all="" aria-expanded={selected.expanded} onClick={actions.toggleEffectList}>
                {selected.expanded ? '收起 ›' : '全部 ›'}
              </button>
            )}
          </div>
          {selected.products.map(product => (
            <button key={product.itemId} type="button" className="effect-product" data-effect-product={product.itemId} onClick={() => actions.openProduct(product.itemId)}>
              <span className="effect-product-name">
                {product.brand && <><span>{product.brand}</span> </>}<strong>{product.name}</strong>
                {product.unknown && <> <small>开封余量未记录，按整件估算</small></>}
              </span>
              <span className="effect-product-quantity">{product.quantity}</span>
              <UiIcon name="chevron-right" />
            </button>
          ))}
        </>}
      </div>
    </>
  );
}

function TimelineList({ timeline, onToggle }: { timeline: Timeline; onToggle(): void }) {
  const { months, expanded } = timeline;
  if (!months.length) return <EmptyNote variant="small">暂无标注到期日期的未过期批次</EmptyNote>;
  return (
    <>
      <ol className="feeding-month-track">
        {(expanded ? months : months.slice(0, timelinePreview)).map(month => {
          const [first, ...others] = month.products;
          const heading = (
            <>
              <span className="feeding-month-name feeding-month-cal" title={month.title}><i><span>{month.year}</span></i><b>{month.month + '月'}</b></span>
              <span>{month.count}</span><span className="forecast-days">{month.days}</span>
              <span className="feeding-month-chevron" aria-hidden="true" />
              <TimelineProductName product={first!} />
            </>
          );
          return (
            <li key={month.key} className={'feeding-month forecast-result--' + month.tone}>
              <span className="forecast-dot" aria-hidden="true" />
              {others.length ? (
                <details>
                  <summary>{heading}</summary>
                  <ul className="feeding-month-products">
                    {others.map(product => <li key={product.id}><TimelineProductName product={product} /><time>{product.date}</time></li>)}
                  </ul>
                </details>
              ) : <div className="feeding-month-summary">{heading}</div>}
            </li>
          );
        })}
      </ol>
      {months.length > timelinePreview && (
        <button type="button" className="feeding-timeline-toggle" data-toggle-timeline="" aria-expanded={expanded} onClick={onToggle}>
          {expanded ? '收起' : `展开全部（共 ${timeline.totalText}）`}
        </button>
      )}
    </>
  );
}

function TimelineProductName({ product }: { product: TimelineProduct }) {
  return (
    <span className="feeding-timeline-product">
      <span className="priority-name"><span>{product.brand}</span> <strong>{product.name}</strong></span>
      {product.isMedicine && <span className="feeding-timeline-med-tag">药品</span>}
    </span>
  );
}
