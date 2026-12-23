// 「适口性档案」：按食品 / 营养品 / 药品看评价分布，下面是评价一览。

import { EmptyNote } from '../components/EmptyNote';
import { CatFace } from '../components/CatFace';
import { Markup } from '../components/Markup';
import { Pager } from '../components/Pager';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { CardIcon } from './CardHeading';
import type { PalView, RatingBatch, RatingGroup, StatsActions, StockLabel } from './types';

const pagerIds = { jump: 'tierPageJumpBtn', previous: 'prevTierPageBtn', next: 'nextTierPageBtn' };

export function PalPanel({ view, actions }: { view: PalView; actions: StatsActions }) {
  const rated = view.tiers.filter(tier => tier.count > 0);
  return (
    <>
      <section className="stitch-pad pal-tray" aria-labelledby="palArchiveTitle">
        <div className="pal-archive-heading analysis-card-heading">
          <CardIcon name="smile" tone="treat" /><h2 id="palArchiveTitle" className="stats-panel-title analysis-card-title">适口性</h2>
          <span id="tierTotalEvaluatedBadge" className="analysis-card-badge">{view.total}</span>
        </div>
        <div id="palGroupSwitch" className="pal-group-switch text-tabs" role="group" aria-label="评价类别">
          {view.groups.map(group => (
            <button key={group.key} type="button" data-pal-group={group.key} aria-pressed={group.active}
              className={cx(group.active && 'active', group.empty && 'is-empty')} onClick={() => actions.selectPalGroup(group.key)}>
              {group.label + ' '}<b data-pal-group-count="">{group.count}</b>
            </button>
          ))}
        </div>
        <div id="palTierDistribution" className={cx('pal-tier-distribution', !rated.length && 'hidden-view')} role="img" aria-label={view.distributionLabel}>
          {rated.map(tier => <span key={tier.key} data-tier-segment={tier.key} style={{ flexGrow: tier.count }} />)}
        </div>
        <div id="palTierTabBar">
          <div className="pal-tier-grid">
            {view.tiers.map(tier => (
              <button key={tier.key} type="button" data-tier-tab={tier.key} aria-pressed={tier.active}
                className={cx('mood-note pal-tier-button', !tier.count && 'pal-unrated', tier.active && 'active')} onClick={() => actions.toggleTier(tier.key)}>
                <i className="magnet" aria-hidden="true" />
                <span className="pal-tier-top">
                  <span className="palatability-emoji" data-tier-emoji="" aria-hidden="true">{tier.emoji}</span><strong data-tier-count="">{tier.count}</strong>
                </span>
                <span className="pal-tier-label" data-tier-label="">{tier.label}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="ios-card stats-panel pal-review-card tape-card tape-card--green" aria-labelledby="palReviewTitle">
        <div className="pal-review-heading analysis-card-heading">
          <CardIcon name="list" tone="treat" />
          <h2 id="palReviewTitle" className="stats-panel-title analysis-card-title">
            评价一览<span id="palReviewFilter" className="pal-review-filter" data-tier={view.filter?.tier}>{view.filter && ' · ' + view.filter.label}</span>
          </h2>
          <span id="palReviewCount" className="analysis-card-badge">{view.reviewCount}</span>
        </div>
        <p className="stats-panel-description pal-review-description">按批次及口味分别统计评价</p>
        <div className={cx('pal-filter-summary', !view.filter && 'hidden-view')}>
          <span id="palFilterSummary" role="status">{view.filter?.summary}</span>{' '}
          <button id="clearPalFilterBtn" className={cx('ios-btn-text', !view.filter && 'hidden-view')} type="button" onClick={actions.clearTier}>清除筛选</button>
        </div>
        <div id="palTierCardsList" className="pal-record-list">
          {view.records.map(group => <RatingRow key={group.key} group={group} actions={actions} />)}
          {view.empty && (
            <EmptyNote variant="card" icon={view.empty.emoji ? <span className="palatability-emoji">{view.empty.emoji}</span> : <Markup html={view.empty.iconHtml} />}>
              {view.empty.message}
            </EmptyNote>
          )}
        </div>
        <Pager id="tierPaginationBar" label="适口性记录分页" ids={pagerIds} view={view.pager} onPage={actions.turnRatingPage} />
      </section>
    </>
  );
}

function RatingRow({ group, actions }: { group: RatingGroup; actions: StatsActions }) {
  const multiple = group.batches.length > 0;
  return (
    <div className="pal-record-group">
      <div className="pal-record-row">
        <span className="pal-record-thumb">
          {/* 照片由 Utils.watchPhotoViews 读出来后直接换 src；换了照片就重建元素 */}
          <img key={group.cover.photoId ?? group.cover.src} className="pal-record-cover" src={group.cover.src} data-photo-id={group.cover.photoId}
            data-photo-category={group.cover.category} alt="" />
          {group.previousEmoji && <span className="palatability-label palatability-label--prev" aria-hidden="true">{group.previousEmoji}</span>}
          <span className="palatability-label" role="img" aria-label={group.emojiLabel} title={group.emojiLabel}>{group.emoji}</span>
        </span>
        <div className="pal-record-main">
          <div className="pal-record-title" title={group.fullTitle}>{group.title}</div>
          <div className={cx('pal-record-meta', multiple && 'pal-record-meta--multi')}>
            <span>{group.brand}</span><Stock stock={group.stock} />
            {multiple ? (
              <span className="pal-record-batchtag">
                <button type="button" className={cx('pill pill--m pal-batch-toggle', group.changed ? 'pill--accent' : 'pill--neutral')}
                  data-pal-toggle={group.key} aria-expanded={group.expanded} onClick={() => actions.toggleBatches(group.key)}>
                  {group.batches.length + ' 批次'}<UiIcon name="chevron-down" size={12} />
                </button>
              </span>
            ) : group.batchLabel && <span>{group.batchLabel}</span>}
          </div>
        </div>
        <button type="button" className={cx('pal-record-restock', !group.inStock && 'is-primary')} data-tier-restock={group.restockId}
          data-tier-multi={multiple ? '1' : undefined} onClick={() => actions.restock(group.restockId, multiple)}>+ 复购</button>
      </div>
      {multiple && (
        <ul className="pal-batch-list" hidden={!group.expanded}>{group.batches.map(batch => <BatchRow key={batch.number} batch={batch} />)}</ul>
      )}
    </div>
  );
}

function BatchRow({ batch }: { batch: RatingBatch }) {
  return (
    <li className="pal-batch-row">
      <span className={cx('pal-batch-dot', batch.inStock && 'is-stock')} aria-hidden="true" />
      <span className="palatability-emoji pal-batch-emoji" role="img" aria-label={batch.emojiLabel}>{batch.emoji}</span>
      {batch.trend && <span className="pal-batch-trend" aria-label={batch.trend === 'down' ? '评价变差' : '评价变好'}>{batch.trend === 'down' ? '↓' : '↑'}</span>}
      <span className="pal-batch-main">
        <span className="pal-batch-name">{'批次 ' + batch.number}</span>
        {(batch.produced || batch.expires) && (
          <span className="pal-batch-dates">
            {batch.produced && '生产 ' + batch.produced + (batch.expires && ' · ')}
            {batch.expires && <span className={cx('pal-batch-exp', batch.expiryTone)}>{'到期 ' + batch.expires + (batch.expiryTone === 'is-expired' ? ' 已过期' : '')}</span>}
          </span>
        )}
      </span>
      <span className="pal-batch-stock"><Stock stock={batch.stock} /></span>
    </li>
  );
}

function Stock({ stock }: { stock: StockLabel }) {
  return <span className={cx('pal-record-stock', stock.empty && 'is-empty')}><CatFace kind="stock" mood={stock.mood} />{stock.text}</span>;
}
