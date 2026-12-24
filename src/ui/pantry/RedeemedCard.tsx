// 已核销商品的卡片（docs/design/pantry.md §6.1b）。

import { CatFace } from '../components/CatFace';
import { Markup } from '../components/Markup';
import { Photo } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { CardMenu, HistoryIcon, PhotoCount, Ratings, type CardContext } from './parts';
import type { RedeemedBatch, RedeemedCardView } from './types';

function Batch({ batch, context }: { batch: RedeemedBatch; context: CardContext }) {
  return (
    <div className="redeemed-batch">
      <div className="redeemed-batch-main">
        <span className="redeemed-batch-id pill pill--s">{'#' + batch.number}</span>
        <span className="redeemed-dates">
          {batch.dates.map(({ date, label }, index) => [
            index > 0 && <span key="arrow" className="redeemed-arrow" aria-hidden="true">→</span>,
            <span key={label} className="redeemed-when"><b>{date}</b><small>{label}</small></span>
          ])}
          {batch.dateNote && <span className="redeemed-when"><b>{batch.dateNote}</b></span>}
        </span>
        {batch.duration && <span className="redeemed-duration pill pill--m">{batch.duration}</span>}
      </div>
      {batch.line && <div className="redeemed-line">{batch.line}</div>}
      {batch.shelf && <div className="redeemed-line redeemed-shelf">{batch.shelf}</div>}
      <CardMenu id={batch.id} view={batch.menu} context={context} />
    </div>
  );
}

function Footer({ view, context: { actions } }: { view: RedeemedCardView; context: CardContext }) {
  const { footer, id } = view;
  const stock = (
    <><CatFace kind="stock" mood={footer.mood} /><span className="redeemed-stock-copy"><strong>{footer.stock}</strong>{footer.opened && <small>{footer.opened}</small>}</span></>
  );
  return (
    <div className={cx('redeemed-stock-footer', footer.hasStock ? 'has-stock' : 'is-empty')}>
      {footer.nextBatchId ? (
        <button type="button" className="redeemed-stock redeemed-stock-link" data-stock-detail={footer.nextBatchId} onClick={() => actions.openBatch(footer.nextBatchId)}>{stock}<UiIcon name="chevron-right" /></button>
      ) : <div className="redeemed-stock">{stock}</div>}
      <div className="redeemed-stock-actions">
        <button type="button" data-action="archive-history" data-id={id} className="redeemed-history-btn" aria-label="流水" title="流水" onClick={() => actions.card('archive-history', id)}><HistoryIcon /></button>
        <button type="button" data-action="restock-new" data-id={id} className={cx('redeemed-restock-btn', !footer.hasStock && 'is-primary')} onClick={() => actions.card('restock-new', id)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg><span>复购入库</span>
        </button>
      </div>
    </div>
  );
}

/** inSheet：显示在「核销记录」弹窗里。 */
export function RedeemedCard({ view, context, inSheet }: { view: RedeemedCardView; context: CardContext; inSheet?: boolean }) {
  const { batches, id } = view;
  const older = batches.slice(3);
  const batch = (entry: RedeemedBatch) => <Batch key={entry.id} batch={entry} context={context} />;
  return (
    <article className={cx('ios-card archive-card redeemed-card', view.soldOut && 'is-sold-out', inSheet && 'is-sheet')} data-cat={view.categoryId}>
      <div className="redeemed-heading">
        <button type="button" data-action="preview-img" data-id={id} className="redeemed-photo" aria-label="查看商品图片" onClick={() => context.actions.card('preview-img', id)}>
          <span className="redeemed-thumb">{view.cover ? <Photo cover={view.cover} /> : <Markup html={view.categoryIconHtml} />}<PhotoCount count={view.photoCount} /></span>
        </button>
        <div className="redeemed-copy">
          <div className="redeemed-tags">
            <span className="redeemed-category pill pill--m">{view.category}</span>{view.brand && <span className="redeemed-brand">{view.brand}</span>}
            {view.ratings && <Ratings id={id} view={view.ratings} context={context} />}
          </div>
          <h3>{view.spec ? view.name + ' ' : view.name}{view.spec && <small>{view.spec}</small>}</h3>
          {view.stats.length > 0 && (
            <div className="redeemed-stats">
              {view.stats.map(stat => <div key={stat.label} className="redeemed-stat"><span className="redeemed-stat-value"><b>{stat.value}</b><small>{stat.unit}</small></span><span className="redeemed-stat-label">{stat.label}</span></div>)}
            </div>
          )}
        </div>
      </div>
      <div className="redeemed-batches">
        {batches.slice(0, 3).map(batch)}
        {older.length > 0 && <details className="redeemed-older"><summary>{'查看更早 ' + older.length + ' 批'}</summary>{older.map(batch)}</details>}
      </div>
      <Footer view={view} context={context} />
    </article>
  );
}
