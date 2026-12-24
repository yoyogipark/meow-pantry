// 在库商品的详细卡片：普通商品和日用品（docs/design/pantry.md §6.1）。

import { memo, type ReactNode } from 'react';
import { Markup } from '../components/Markup';
import { Photo } from '../components/Photo';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { CardMenu, FeedAction, HistoryButton, PhotoCount, ProgressBar, ProgressTip, Ratings, StockBar, type CardContext } from './parts';
import type { DatePanelView, DetailCardView, OpenProgressView, OpenStockView, SupplyCardView } from './types';

function DatePanel({ id, view, context: { scope, ui, actions } }: { id: string; view: DatePanelView; context: CardContext }) {
  const tipKey = scope + 'shelf:' + id;
  const cells = [view.production, view.shelfLife, view.expiry].filter(Boolean).length;
  return (
    <div className={cx('detail-card-shelf detail-card-track--' + view.tone, view.opened && 'detail-card-shelf--opened', view.primary ? 'is-primary' : 'is-secondary')} data-tier={view.tier}>
      <div className={'detail-card-dates detail-card-dates--' + cells}>
        {view.production && <div><div className="detail-card-date-label">生产日期</div><div>{view.production}</div></div>}
        {view.shelfLife && <div className="detail-card-shelf-life"><div className="detail-card-date-label">保质期</div><div>{view.shelfLife}</div></div>}
        {view.expiry && (
          <div>
            <div className="detail-card-date-label">到期日期</div>
            <div className="detail-card-date-expiry">{view.expiry.date}<span className={'detail-card-expiry-days detail-card-status pill pill--m detail-card-status--' + view.tone} aria-label={view.expiry.left}>{view.expiry.left.replace(/ /g, '')}</span></div>
          </div>
        )}
        {view.progress && <ProgressBar view={view.progress} tipKey={tipKey} className="progress-track detail-card-track" kind="shelf" actions={actions} />}
      </div>
      <ProgressTip label={view.progress?.label ?? ''} open={ui.tip === tipKey} />
    </div>
  );
}

function OpenProgress({ view, tipKey, context: { ui, actions } }: { view: OpenProgressView; tipKey: string; context: CardContext }) {
  const [, before, days, after] = /^(\D*)(\d[\d,]*)?(.*)$/.exec(view.text)!;
  return (
    <div className={'detail-card-open-progress detail-card-open-progress--' + view.tone} data-tier={view.tier}>
      <div className="detail-card-open-progress-label"><strong>{before}{days && <b>{days}</b>}{after}</strong><span>{view.total}</span></div>
      <ProgressBar view={view} tipKey={tipKey} className="progress-track" kind="open" actions={actions} />
      <ProgressTip label={view.label} open={ui.tip === tipKey} />
    </div>
  );
}

function OpenBox({ id, view, context }: { id: string; view: OpenStockView; context: CardContext }) {
  return (
    <div className={cx('detail-card-open-stock detail-card-open-stock--' + view.tone, view.primary ? 'is-primary' : 'is-secondary')} data-tier={view.tier}>
      {view.entries.map((entry, index) => {
        const progress = entry.progress && <OpenProgress view={entry.progress} tipKey={context.scope + 'open:' + id + ':' + index} context={context} />;
        const date = entry.date && <span className="detail-card-open-date">{'开封日期 ' + entry.date}</span>;
        if (entry.flavor) {
          return (
            <div key={index} className="detail-card-open-flavor">
              <div className="detail-card-open-summary"><div className="detail-card-open-flavor-stock"><strong>{entry.flavor}</strong>{' '}<span>{entry.stock}</span></div>{date}</div>
              {progress}
            </div>
          );
        }
        return <OneOpened key={index} stock={entry.stock} date={date}>{progress}</OneOpened>;
      })}
    </div>
  );
}
function OneOpened({ stock, date, children }: { stock: string; date: ReactNode; children: ReactNode }) {
  return <><div className="detail-card-open-summary"><div><span className="detail-card-stock-text">{stock.startsWith('余 ') ? stock.split(/(\d[\d,./]*%?)/).map((part, index) => index % 2 ? <b key={index}>{part}</b> : part) : stock}</span></div>{date}</div>{children}</>;
}

/** 存放位置和购入渠道：图标加文字，栏目名只给读屏用。 */
function Place({ icon, label, text }: { icon: string; label: string; text: string }) {
  return <span className="detail-card-meta-item"><UiIcon name={icon} /><span className="visually-hidden">{label + ' '}</span>{text}</span>;
}
function Places({ location, channel }: { location: string; channel: string }) {
  return <>{location && <Place icon="map-pin" label="存放位置" text={location} />}{location && channel && ' '}{channel && <Place icon="shopping-bag" label="购入渠道" text={channel} />}</>;
}

export const DetailCard = memo(function DetailCard({ view, context }: { view: DetailCardView; context: CardContext }) {
  const { id, actions } = { id: view.id, actions: context.actions };
  return (
    <article className="ios-card p-4 detail-card">
      <CardMenu id={id} view={view.menu} context={context} />
      <div className="detail-card-top">
        <div className="detail-card-image-column">
          <button type="button" data-action="preview-img" data-id={id} aria-label="查看口粮图片" className="detail-card-photo" onClick={() => actions.card('preview-img', id)}>
            <Photo cover={view.cover} alt={view.name} />
            {view.lastFed && (
              <span className={'detail-card-photo-fed detail-card-photo-fed--' + view.lastFed.tone} aria-label={'上次喂食：' + view.lastFed.label}>
                {view.lastFed.tone === 'today' && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>}
                {view.lastFed.label}
              </span>
            )}
            <PhotoCount count={view.photoCount} />
          </button>
        </div>
        <div className="detail-card-information">
          <div className="detail-card-heading">
            <div className="detail-card-tags">
              <span className="detail-card-identity">
                <span className="detail-card-category"><Markup html={view.categoryIconHtml} /><span>{view.category}</span></span>
                <span className="detail-card-brand" title={view.brand}>{view.brand}</span>
              </span>
              {view.ratings && <Ratings id={id} view={view.ratings} context={context} />}
            </div>
          </div>
          <h3 className={cx('detail-card-product-title', !view.price && 'detail-card-product-title--full')} title={[view.name, view.spec].filter(Boolean).join(' ')}>
            <span className="detail-card-product-name">{view.name}</span>{view.spec && <span className="product-title-spec">{view.spec}</span>}
          </h3>
          {view.price && <div className="detail-card-line detail-card-price">{view.price}</div>}
          {(view.location || view.channel) && (
            <div className="detail-card-line detail-card-location" title={[view.location, view.channel && '购入渠道 ' + view.channel].filter(Boolean).join(' · ')}><Places location={view.location} channel={view.channel} /></div>
          )}
        </div>
      </div>
      {view.dates && <DatePanel id={id} view={view.dates} context={context} />}
      {view.opened && <OpenBox id={id} view={view.opened} context={context} />}
      {view.flavorStockHtml && <div className="flavor-stock" dangerouslySetInnerHTML={{ __html: '<strong>剩余：</strong>' + view.flavorStockHtml }} />}
      {view.notes && <p className="note-view note-view--card"><b className="note-view-label">备注</b><span>{view.notes}</span></p>}
      <div className="detail-card-footer">
        <div className="detail-card-actions cat-stock-footer">
          <StockBar view={view.stock} />
          <div className="detail-card-action-buttons"><HistoryButton id={id} onClick={actions.card} /><FeedAction id={id} action="log-feed" label={view.feedLabel} onClick={actions.card} /></div>
        </div>
      </div>
    </article>
  );
}, sameCard);

export const SupplyCard = memo(function SupplyCard({ view, context }: { view: SupplyCardView; context: CardContext }) {
  const { id } = view, { actions } = context;
  const { freshness, cycle } = view;
  return (
    <article className="ios-card detail-card supply-detail-card" data-id={id}>
      <CardMenu id={id} view={view.menu} context={context} />
      <div className="detail-card-top">
        <div className="detail-card-image-column">
          <button type="button" data-action="preview-img" data-id={id} aria-label="查看日用品图片" className="detail-card-photo" onClick={() => actions.card('preview-img', id)}><Photo cover={view.cover} alt={view.name} /><PhotoCount count={view.photoCount} /></button>
        </div>
        <div className="detail-card-information">
          <div className="detail-card-identity"><span className="detail-card-category"><Markup html={view.categoryIconHtml} /><span>日用品</span></span><span className="detail-card-brand" title={view.brand}>{view.brand}</span></div>
          <h3 className="supply-detail-name">{view.name}</h3>
          {(view.spec || view.price) && <div className="detail-card-line">{view.spec}{view.spec && view.price && ' · '}{view.price && <span className="detail-card-price">{view.price}</span>}</div>}
          {view.estimate && <div className="supply-detail-estimate">{view.estimate}</div>}
          {(view.location || view.channel || view.purchased) && (
            <div className="detail-card-line supply-detail-location"><Places location={view.location} channel={view.channel} />{(view.location || view.channel) && view.purchased ? ' · ' + view.purchased : view.purchased}</div>
          )}
        </div>
      </div>
      {view.dates && <DatePanel id={id} view={view.dates} context={context} />}
      {freshness && <div className={'supply-detail-fresh detail-card-open-progress--' + freshness.tone}><span>{freshness.limit}</span>{freshness.left && <strong>{freshness.left}</strong>}</div>}
      {cycle && (
        <div className={'supply-current-cycle supply-current-cycle--' + cycle.tone}>
          <div><span>{cycle.opened}</span><span>{cycle.used}</span></div>
          {cycle.estimate && <strong>{cycle.estimate}</strong>}
          {cycle.percent !== null && <span className="progress-track"><i className="progress-bar" style={{ width: cycle.percent + '%' }} /></span>}
        </div>
      )}
      <div className="supply-inventory-footer cat-stock-footer">
        <StockBar view={view.stock} />
        <div className="detail-card-action-buttons"><HistoryButton id={id} onClick={actions.card} />{cycle && <FeedAction id={id} action="consume-one" label="记用完" onClick={actions.card} />}</div>
      </div>
    </article>
  );
}, sameCard);

/** 打开菜单或提示时，只重画自己有变化的那张卡。 */
function sameCard(before: { view: { id: string }; context: CardContext }, after: { view: { id: string }; context: CardContext }): boolean {
  if (before.view !== after.view) return false;
  const own = (key: string) => key.startsWith(after.context.scope) && key.includes(after.view.id);
  const { ui: was } = before.context, { ui: now } = after.context;
  return (was.menu === now.menu || !(own(was.menu) || own(now.menu))) && (was.tip === now.tip || !(own(was.tip) || own(now.tip)));
}
