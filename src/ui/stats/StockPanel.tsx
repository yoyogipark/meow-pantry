// 「消耗与到期」：需要处理（已过期、接下来先喂）、粮仓储备、功效储备、未来到期。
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
import type { EffectReserve, ExpiredTask, FeedGroup, FeedItem, MainNote, MainNoteNotice, MiniNote, StatsActions, StockView, Timeline, TimelineProduct } from './types';

const estimateHint = '有开封余量未填写，预测按整件估算';
const timelinePreview = 5;
const attentionPreview = 3;

export function StockPanel({ view, actions }: { view: StockView; actions: StatsActions }) {
  const grid = useRef<HTMLDivElement>(null);
  useRemeasureOnResize(grid);
  return (
    <>
      <Attention view={view} actions={actions} />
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

      <details className="ios-card feeding-extra feeding-timeline" open={view.timeline.open} onToggle={event => { if (event.target === event.currentTarget) actions.openTimeline(event.currentTarget.open); }}>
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
  const { expired, feedNext } = view;
  const busy = Boolean(view.attentionCount);
  return (
    <section id="feedingAttention" aria-labelledby="feedingAttentionTitle" className="ios-card stitch-pad feeding-attention">
      <div className="analysis-card-heading">
        {busy ? <CardIcon name="alert" tone="danger" /> : <CardIcon name="paw" tone="dry" />}
        <h2 id="feedingAttentionTitle" className="analysis-card-title">{busy ? '需要处理' : '接下来先喂'}</h2>
        {busy ? <span id="feedingAttentionCount" className="analysis-card-badge analysis-card-badge--danger">{view.attentionCount}</span>
          : <span className="attention-hint">早到期的先喂</span>}
      </div>
      <ExpiredGroup tasks={expired} onDiscard={actions.discardExpired} />
      <section id="priorityFeedGroup" aria-labelledby={busy ? 'priorityFeedTitle' : 'feedingAttentionTitle'} className="attention-group attention-group--eat">
        {busy && (
          <div className="attention-head"><h3 id="priorityFeedTitle" className="attention-title">接下来先喂</h3><span className="attention-hint">早到期的先喂</span></div>
        )}
        <FeedList feedNext={feedNext} actions={actions} />
      </section>
    </section>
  );
}

function ExpiredGroup({ tasks, onDiscard }: { tasks: ExpiredTask[]; onDiscard: StatsActions['discardExpired'] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section id="feedingExpiredGroup" aria-labelledby="feedingExpiredTitle" className={cx('attention-group attention-group--expired', !tasks.length && 'hidden-view')}>
      <div className="attention-head">
        <h3 id="feedingExpiredTitle" className="attention-title">已过期</h3><b className="attention-count">{tasks.length}</b>
        <span className="attention-hint">点开丢弃</span>
      </div>
      <div id="feedingExpiredList">
        {divided((expanded ? tasks : tasks.slice(0, attentionPreview)).map(task => (
          <button key={task.key} type="button" className="attention-row attention-row--expired" data-discard-item={task.itemId} data-discard-opened={task.opened}
            data-discard-flavor={task.flavorId} onClick={() => onDiscard(task.itemId, task.flavorId ?? '', task.opened)}>
            <RowContent task={task} pill={task.days}><span>{task.detail}</span></RowContent>
            <UiIcon name="chevron-right" />
          </button>
        )))}
      </div>
      <MoreButton total={tasks.length} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
    </section>
  );
}

/** 只收起多出来的急件；每类粮该先喂的那一批始终显示。 */
function FeedList({ feedNext: { urgent, surplus, rest }, actions }: { feedNext: StockView['feedNext']; actions: StatsActions }) {
  const [expanded, setExpanded] = useState(false);
  const rows = [
    ...(expanded ? urgent : urgent.slice(0, attentionPreview)).map(item => <FeedRow key={item.key} item={item} actions={actions} />),
    ...surplus.map(entry => 'items' in entry ? <SurplusGroup key={entry.key} group={entry} actions={actions} /> : <FeedRow key={entry.key} item={entry} actions={actions} />),
    ...rest.map(item => <FeedRow key={item.key} item={item} actions={actions} />)
  ];
  return (
    <>
      <div id="priorityFeedList">
        {divided(rows)}
        {!rows.length && <EmptyNote variant="small">暂无在库主粮</EmptyNote>}
      </div>
      <MoreButton total={urgent.length} label="急件" expanded={expanded} onToggle={() => setExpanded(!expanded)} />
    </>
  );
}

function FeedRow({ item, actions, inGroup = false }: { item: FeedItem; actions: StatsActions; inGroup?: boolean }) {
  return (
    <div className={'attention-row attention-row--' + item.tone}>
      <RowContent task={item} pill={item.deadline}>
        {item.blocked ? <span>请先处理已过期开封件</span>
          : item.leftover ? <span className="attention-waste">{'会剩 ' + item.leftover}</span>
          : inGroup ? <span>吃得完</span>
          : <span>余 <b>{item.amount.value}</b>{' ' + item.amount.unit}</span>}
      </RowContent>
      {!item.blocked && <FeedButton itemId={item.itemId} flavorId={item.flavorId} label={'记喂食：' + item.name} onFeed={actions.feed} />}
    </div>
  );
}

function SurplusGroup({ group, actions }: { group: FeedGroup; actions: StatsActions }) {
  const { expanded } = group;
  const title = <strong>{group.label + '加起来吃不完'}</strong>;
  const leftover = <span className="attention-waste">{'会剩 ' + group.leftover}</span>;
  return (
    <div className={cx('attention-surplus', expanded && 'is-open')}>
      <button type="button" className={expanded ? 'attention-surplus-head' : 'attention-row attention-row--soon'} data-surplus={group.category}
        aria-expanded={expanded} onClick={() => actions.toggleSurplus(group.category)}>
        {expanded ? <>{title}{leftover}<span className="attention-fold">收起<UiIcon name="chevron-down" size={12} /></span></> : (
          <>
            <span className="attention-photo attention-photo--stack">{group.covers.map((cover, index) => <Photo key={index} cover={cover} />)}</span>
            <span className="attention-copy">
              <span className="attention-name">{title}</span>
              <span className="attention-facts"><Pill text={group.deadline} />{leftover}</span>
            </span>
            <UiIcon name="chevron-down" />
          </>
        )}
      </button>
      {expanded && divided(group.items.map(item => <FeedRow key={item.key} item={item} actions={actions} inGroup />))}
    </div>
  );
}

const divided = (rows: ReactElement[]) => rows.map((row, index) => (
  <Fragment key={row.key}>{index > 0 && <div className="feeding-divider" aria-hidden="true" />}{row}</Fragment>
));

function MoreButton({ total, label = '', expanded, onToggle }: { total: number; label?: string; expanded: boolean; onToggle(): void }) {
  if (total <= attentionPreview) return null;
  return (
    <button type="button" className="attention-toggle" aria-expanded={expanded} onClick={onToggle}>
      {expanded ? '收起' : `展开全部${label}（共 ${total}项）`}
    </button>
  );
}

const Pill = ({ text }: { text: string }) => (
  <span className="attention-pill">{text.split(/([\d,]+)/).map((part, index) => index % 2 ? <b key={index}>{part}</b> : part)}</span>
);

function RowContent({ task, pill, children }: { task: { cover: Cover; brand: string; name: string }; pill: string; children: ReactNode }) {
  return (
    <>
      <span className="attention-photo"><Photo cover={task.cover} /></span>
      <span className="attention-copy">
        <span className="attention-name">{task.brand && <><span>{task.brand}</span> </>}<strong>{task.name}</strong></span>
        <span className="attention-facts"><Pill text={pill} />{children}</span>
      </span>
    </>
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
          const several = month.products.length > 1;
          const heading = (
            <>
              <span className="feeding-month-dot" aria-hidden="true" />
              <span className="feeding-month-name feeding-month-cal" title={month.title}><i><span>{month.year}</span></i><b>{month.month + '月'}</b></span>
              <TimelineProductName product={month.products[0]!} />
              {/* 收起时写最早到期的那批和批数，展开后全部列在下面，这里只写总数（用样式切换） */}
              {several && <><span className="feeding-month-count">{month.count + '批'}</span><strong className="feeding-month-total">{`共 ${month.count} 批`}</strong></>}
              <span className="forecast-days">{month.days}</span>
              <span className="feeding-month-chevron" aria-hidden="true" />
            </>
          );
          return (
            <li key={month.key} className={'feeding-month forecast-result--' + month.tone}>
              {several ? (
                <details>
                  <summary>{heading}</summary>
                  <ul className="feeding-month-products">
                    {month.products.map(product => <li key={product.id}><TimelineProductName product={product} /><time>{product.date}</time></li>)}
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
