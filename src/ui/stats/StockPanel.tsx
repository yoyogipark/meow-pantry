// 「消耗与到期」：需要处理、接下来先喂、粮仓储备、功效储备、未来到期。
// 相邻的文字拼成一个字符串再输出：分成几段的话，浏览器会各自取整宽度，小胶囊会差半个像素。

import { Fragment, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { EmptyNote } from '../components/EmptyNote';
import { FeedButton } from '../components/FeedButton';
import { Markup } from '../components/Markup';
import { Photo, type Cover } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { useRemeasureOnResize } from '../useRemeasure';
import { CardIcon } from './CardHeading';
import { MiniQuantity } from './MiniQuantity';
import type { EffectReserve, MainNote, MainNoteNotice, MiniNote, StatsActions, StockView, Timeline, TimelineProduct } from './types';

const estimateHint = '有开封余量未填写，预测按整件估算';
const timelinePreview = 5;
const attentionPreview = 3;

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
          {' '}<small id="expiryTimelineCountBadge" className="analysis-card-meta">
            {view.timeline.nearest}<span className={cx(view.timeline.nearest && 'feeding-timeline-total')}>{(view.timeline.nearest && ' · ') + view.timeline.total}</span>
          </small>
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
      className={cx('ios-card stitch-pad feeding-attention', !risks.length && !expired.length && 'hidden-view')}>
      <div className="analysis-card-heading">
        <CardIcon name="alert" tone="danger" /><h2 id="feedingAttentionTitle" className="analysis-card-title">需要处理</h2>
        <span id="feedingAttentionCount" className="analysis-card-badge analysis-card-badge--danger">{view.attentionCount}</span>
      </div>
      {/* 两组点开做的事不同（丢弃、记喂食），所以分开放，不混在一张列表里。 */}
      <AttentionGroup id="feedingExpired" tone="expired" title="已过期" hint="点开丢弃" rows={expired.map(task => (
        <AttentionRow key={task.key} task={task} tone="expired" pill={task.days} data-discard-item={task.itemId} data-discard-opened={task.opened}
          data-discard-flavor={task.flavorId} onClick={() => actions.discardExpired(task.itemId, task.flavorId ?? '', task.opened)}>
          <span>{task.detail}</span>
        </AttentionRow>
      ))} />
      <AttentionGroup id="feedingTask" tone="eat" title="尽快吃" hint="点开记喂食" rows={risks.map(task => (
        <AttentionRow key={task.itemId} task={task} tone={task.urgent ? 'urgent' : 'soon'} pill={task.deadline} data-priority-feed={task.feedable ? task.itemId : undefined}
          data-priority-flavor={task.feedable?.flavorId} onClick={task.feedable ? () => actions.feed(task.itemId, task.feedable!.flavorId) : undefined}>
          {task.wasteGrams !== null ? <span className="attention-waste">{`预计浪费 ≈${task.wasteGrams} 克`}</span>
            : <span>{task.remainingLabel + ' '}<b>{task.remainingGrams}</b> 克 · 够吃 <b>{task.neededDays}</b> 天</span>}
          {task.estimated && <span>开封余量未填写，按整件估算</span>}
          {!task.feedable && <span>请先处理已过期开封件</span>}
        </AttentionRow>
      ))} />
    </section>
  );
}

function AttentionGroup({ id, tone, title, hint, rows }: { id: string; tone: 'expired' | 'eat'; title: string; hint: string; rows: ReactElement[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section id={id + 'Group'} aria-labelledby={id + 'Title'} className={cx('attention-group attention-group--' + tone, !rows.length && 'hidden-view')}>
      <div className="attention-head">
        <h3 id={id + 'Title'} className="attention-title">{title}</h3><b className="attention-count">{rows.length}</b>
        <span className="attention-hint">{hint}</span>
      </div>
      <div id={id + 'List'}>
        {(expanded ? rows : rows.slice(0, attentionPreview)).map((row, index) => (
          <Fragment key={row.key}>
            {index > 0 && <div className="feeding-divider" aria-hidden="true" />}
            {row}
          </Fragment>
        ))}
      </div>
      {rows.length > attentionPreview && (
        <button type="button" className="attention-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? '收起' : `展开全部（共 ${rows.length}项）`}
        </button>
      )}
    </section>
  );
}

/** 整行可点；没有 onClick 时只是一行说明。 */
function AttentionRow({ task, tone, pill, children, onClick, ...data }: {
  task: { cover: Cover; brand: string; name: string }; tone: 'expired' | 'urgent' | 'soon'; pill: string; children: ReactNode; onClick?: () => void;
  [attribute: `data-${string}`]: string | boolean | undefined;
}) {
  const className = 'attention-row attention-row--' + tone;
  const content = (
    <>
      <span className="attention-photo"><Photo cover={task.cover} /></span>
      <span className="attention-copy">
        <span className="attention-name">{task.brand && <><span>{task.brand}</span> </>}<strong>{task.name}</strong></span>
        <span className="attention-facts">
          <span className="attention-pill">{pill.split(/([\d,]+)/).map((part, index) => index % 2 ? <b key={index}>{part}</b> : part)}</span>
          {children}
        </span>
      </span>
      {onClick && <UiIcon name="chevron-right" />}
    </>
  );
  return onClick ? <button type="button" className={className} onClick={onClick} {...data}>{content}</button> : <div className={className}>{content}</div>;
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
              <span className="feeding-month-dot" aria-hidden="true" />
              <span className="feeding-month-name feeding-month-cal" title={month.title}><i><span>{month.year}</span></i><b>{month.month + '月'}</b></span>
              <TimelineProductName product={first!} count={month.count} />
              <span className="forecast-days">{month.days}</span>
              <span className="feeding-month-chevron" aria-hidden="true" />
            </>
          );
          return (
            <li key={month.key} className={'feeding-month forecast-result--' + month.tone}>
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

function TimelineProductName({ product, count }: { product: TimelineProduct; count?: string }) {
  return (
    <span className="feeding-timeline-product">
      <span className="priority-name"><span>{product.brand}</span> <strong>{product.name}</strong>{count && <> <small>{count}</small></>}</span>
      {product.isMedicine && <span className="feeding-timeline-med-tag">药品</span>}
    </span>
  );
}
