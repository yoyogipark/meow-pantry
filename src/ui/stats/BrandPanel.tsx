// 「品牌与偏好」：近 30 天喂食、健康与护理、品牌囤货档案。

import { useRef } from 'react';
import { EmptyNote } from '../components/EmptyNote';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import { useRemeasureOnResize } from '../useRemeasure';
import { CardIcon } from './CardHeading';
import { CareRow } from './CareRow';
import type { BrandEntry, BrandView, Currency, FoodPreference, StatsActions } from './types';

const currencies: { key: Currency; label: string }[] = [{ key: 'CNY', label: '人民币' }, { key: 'JPY', label: '日元' }];

export function BrandPanel({ view, actions }: { view: BrandView; actions: StatsActions }) {
  const care = useRef<HTMLDivElement>(null);
  useRemeasureOnResize(care);
  return (
    <>
      <div className="ios-card stats-panel stitch-pad recent-analysis-panel recent-food-panel">
        <div className="recent-analysis-heading analysis-card-heading">
          <CardIcon name="paw" tone="dry" /><h2 className="stats-panel-title analysis-card-title">近 30 天喂食</h2>
          <span id="recent30CountBadge" className="analysis-card-badge pref-count-badge">{view.feedCount}</span>
        </div>
        <div id="recent30PrefBox">
          {view.feedEmpty ? <EmptyNote variant={view.feedEmpty.small ? 'small' : undefined}>{view.feedEmpty.message}</EmptyNote> : <>
            <div className="pref-bar" aria-hidden="true">
              {view.foods.map(food => <span key={food.key} className={'pref-bar-seg pref-cat-' + food.key} style={{ flexGrow: food.count }} />)}
            </div>
            <div className="pref-cards">{view.foods.map(food => <FoodCard key={food.key} food={food} />)}</div>
          </>}
        </div>
      </div>

      <section className="ios-card stats-panel recent-analysis-panel feeding-care-panel" aria-labelledby="recentCareTitle">
        <div className="analysis-card-heading">
          <CardIcon name="heart" tone="treat" /><h2 id="recentCareTitle" className="stats-panel-title analysis-card-title">近30天健康与护理</h2>
        </div>
        <div id="recent30CareBox" className="feeding-care-summary" ref={care}>
          {view.care.map(row => <CareRow key={row.kind + JSON.stringify([row.ranked, row.items])} care={row} />)}
        </div>
      </section>

      <div className="ios-card stats-panel brand-archive-panel tape-card tape-card--green">
        <div className="analysis-card-heading">
          <CardIcon name="tag" tone="freeze" /><h2 className="stats-panel-title analysis-card-title">品牌囤货档案</h2>
          <span id="brandTotalCountBadge" className="analysis-card-badge">{view.total}</span>
        </div>
        <div className="brand-scope-wrap">
          {/* 两端的渐隐由 UI.bindScrollFade 直接加在这个元素上 */}
          <div id="brandScopeBar" className="filter-chips no-scrollbar" role="group" aria-label="品牌分类">
            {view.scopes.map(scope => (
              <button key={scope.key} type="button" data-brand-scope={scope.key} aria-pressed={scope.active}
                className={cx('subfilter-chip', scope.active && 'active', scope.empty && 'is-empty')} onClick={() => actions.selectScope(scope.key)}>
                <span>{scope.label + ' '}<small data-brand-count="">{scope.count}</small></span>
              </button>
            ))}
          </div>
        </div>
        <div className="brand-controls-row">
          <button id="brandSortBtn" type="button" className="ios-btn ios-btn-secondary ios-btn-s" onClick={actions.toggleSort}
            aria-label={view.sortingByStock ? '当前按在库款数排序，点击切换至累计购入' : '当前按累计购入排序，点击切换至在库款数'}>
            <svg className="ui-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 6h12M4 10h8M4 14h5M18 10v10m-3-3 3 3 3-3" />
            </svg>
            <span>{view.sortingByStock ? '排序：在库款数' : '排序：累计购入'}</span>
          </button>
          <div id="brandCurrencyBar" className="seg brand-currency-bar" role="group" aria-label="品牌金额币种">
            {currencies.map(({ key, label }) => (
              <button key={key} type="button" data-brand-currency={key} aria-pressed={view.currency === key} onClick={() => actions.selectCurrency(key)}>{label}</button>
            ))}
          </div>
        </div>
        <p id="brandCurrencyNote" className="brand-currency-note">{view.note}</p>
        <div id="brandStatsList" className="brand-list">
          {view.brandsEmpty ? <EmptyNote>{view.brandsEmpty}</EmptyNote>
            : view.brands.map(brand => <BrandRow key={brand.name} brand={brand} currency={view.currency} onToggle={actions.toggleBrand} />)}
        </div>
        <button id="brandShowAllBtn" type="button" className={cx('brand-show-all', !view.showAll && 'hidden-view')}
          aria-expanded={view.showAll?.expanded ?? false} aria-controls="brandStatsList" onClick={actions.toggleShowAll}>{view.showAll?.label}</button>
      </div>
    </>
  );
}

function FoodCard({ food }: { food: FoodPreference }) {
  return (
    <section className={'pref-card pref-cat-' + food.key}>
      <header className="pref-card-head">
        <span className="analysis-card-icon pref-icon" data-tone={food.key} aria-hidden="true"><Markup html={food.iconHtml} /></span>
        <span className="pref-cat-name">{food.label}</span>
        <span className="pref-pill">{food.share}</span>
        <span className="pref-summary" title={food.summaryTitle}>{food.summary}</span>
      </header>
      {food.products.map(product => [
        <div key={product.key + '-divider'} className="pref-divider" aria-hidden="true" />,
        <div key={product.key} className="pref-row">
          <span className="pref-dot" aria-hidden="true" />
          <span className="pref-name" title={[product.brand, product.name, product.spec].filter(Boolean).join(' · ')}>
            {product.brand && <span className="pref-brand">{product.brand}</span>}
            <strong className="pref-product">{product.name}</strong>
            {product.spec && <span className="pref-spec">{product.spec}</span>}
          </span>
          <span className="pref-count count-figure"><b>{product.count}</b><small>次</small></span>
        </div>
      ])}
    </section>
  );
}

function BrandRow({ brand, currency, onToggle }: { brand: BrandEntry; currency: Currency; onToggle(name: string): void }) {
  return (
    <div className="brand-list-entry">
      <button type="button" className="brand-list-summary" data-brand-toggle={brand.name} aria-expanded={brand.open} onClick={() => onToggle(brand.name)}>
        <span className="brand-avatar-wrap">
          <svg className="brand-avatar" data-tone={brand.tone} aria-hidden="true" viewBox="0 0 36 36" width="34" height="34">
            <path d="M3 15 L5 3 L14 10 H22 L31 3 L33 15 Q40 34 18 34 Q-4 34 3 15Z" fill="color-mix(in srgb, var(--brand-avatar-color) 16%, var(--card-bg))" />
            <text x="18" y="25" fontSize="15" fontWeight="600" textAnchor="middle" fill="var(--brand-avatar-color)">{brand.initial}</text>
          </svg>
          {brand.medal && (
            <svg className={'brand-medal brand-medal--' + brand.medal} width="14" height="17" viewBox="0 0 14 17" aria-hidden="true">
              <path className="brand-medal-ribbon" d="M2.5 0h3.5l1.5 6-3 .8ZM8 0h3.5L9.5 6.8 6.5 6Z" />
              <circle className="brand-medal-disc" cx="7" cy="11.2" r="4.8" strokeWidth="1.4" />
              <path className="brand-medal-star" d="M7 8.8l.75 1.5 1.65.25-1.2 1.15.3 1.65L7 12.6l-1.5.75.3-1.65-1.2-1.15 1.65-.25Z" />
            </svg>
          )}
        </span>
        <span className="brand-list-info"><span className="brand-list-name">{brand.name}</span><span className="brand-list-stock">{brand.stock}</span></span>
        <span className="brand-list-value">
          <span className="brand-list-spend" title={brand.spend}>{brand.spend}</span>
          <span className="brand-spend-track" role="img" aria-label={`占全部品牌${currency === 'JPY' ? '日元' : '人民币'}累计购入 ${brand.percentLabel}%`}>
            {brand.percent !== null && <span style={{ width: brand.percent + '%' }} />}
          </span>
        </span>
        <span className="brand-list-arrow" aria-hidden="true" />
      </button>
      <div className="brand-products-wrap" aria-hidden={!brand.open} inert={!brand.open}>
        <div>
          <ul className="brand-products">
            {brand.products.map(product => (
              <li key={product.key} className="brand-product-row">
                <Markup html={product.iconHtml} />
                <span className="brand-product-name" title={product.name}>{product.name}</span>
                <span className={cx('brand-product-stock', product.tone)}>{product.stock}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
