// 选哪一批商品：在库的、没入库的、自制的；以及混合口味里喂的是哪种。

import { memo, useCallback, useRef, type MouseEvent } from 'react';
import { Markup } from '../components/Markup';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { BatchPhoto, Choice, closeOnEscape, Select } from './parts';
import type { BatchView, FeedActions, FeedView } from './types';

function Batch({ batch }: { batch: BatchView }) {
  return (
    <>
      <BatchPhoto key={batch.id + (batch.cover?.photoId ?? batch.cover?.src)} cover={batch.cover} iconHtml={batch.iconHtml} />
      <span className="feed-batch-copy">
        <strong>{batch.name}</strong>
        <span className="feed-batch-meta">
          <span className="feed-batch-balance">{batch.balance}</span>
          {batch.badges.map(({ label, tone }) => <span key={label} className={'feed-batch-status feed-batch-status--' + tone}>{label}</span>)}
        </span>
      </span>
    </>
  );
}

/** 从商品卡片打开时固定的那件商品。 */
export function FixedProduct({ view, care }: { view: FeedView['stock']['fixed']; care: boolean }) {
  return (
    <div data-medication-field="" id="feedProductCard" className={cx(!view && 'hidden-view')}>
      {view && (
        <>
          <span className="feed-meal-label">{view.label}</span>
          <div className="feed-locked-product">
            {view.cover ? <img key={view.cover.photoId ?? view.cover.src} src={view.cover.src} data-photo-id={view.cover.photoId} data-photo-category={view.cover.category} alt="" /> : <Markup html={view.iconHtml} />}
            <div className="feed-locked-copy"><strong title={view.name}>{view.name}</strong><small>{view.note}</small></div>
            {care ? <span className="feed-product-selected">已选定</span> : <UiIcon name="lock" />}
          </div>
        </>
      )}
    </div>
  );
}

type SelectBatch = (id: string, event: MouseEvent) => void;
const pickable = (id: string, itemId: string, onSelect: SelectBatch) =>
  ({ type: 'button' as const, 'data-feed-stock-id': id, 'aria-pressed': id === itemId, onClick: (event: MouseEvent) => onSelect(id, event) });

/** 在库批次可能有几百个，内容没变就不重画。 */
const BatchList = memo(function BatchList({ batches, query, itemId, onSelect }: { batches: BatchView[]; query: string; itemId: string; onSelect: SelectBatch }) {
  if (!batches.length) return null;
  return (
    <div data-feed-stock-section="" hidden={!batches.some(batch => batch.search.includes(query))}>
      {batches.map(batch => (
        <button key={batch.id} {...pickable(batch.id, itemId, onSelect)} data-feed-stock-search={batch.search} hidden={!batch.search.includes(query)} title={batch.label}>
          <Batch batch={batch} /><span className="feed-stock-check" aria-hidden="true">✓</span>
        </button>
      ))}
    </div>
  );
});

/** 旧的下拉框藏着不显示，但选中的值、选项都在里面。 */
const StockSelect = memo(function StockSelect({ itemId, locked, batches, kept, homemade }: { itemId: string; locked: boolean; batches: BatchView[]; kept: string; homemade: string }) {
  return (
    <select id="feedStockSelect" hidden value={itemId} disabled={locked}>
      <option value="">记录未入库商品</option>{homemade && <option value={homemade}>记录自制 / 无品牌食物</option>}
      {batches.map(batch => <option key={batch.id} value={batch.id}>{batch.label}</option>)}
      {kept && <option hidden value={itemId}>{kept}</option>}
    </select>
  );
});

export function StockArea({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { stock, flavor, itemId, values } = view, { locked, selected } = stock;
  const picker = useRef<HTMLDetailsElement>(null), results = useRef<HTMLDivElement>(null);
  const query = values.search.trim().toLowerCase();
  const select = useCallback<SelectBatch>((id, event) => {
    const byKeyboard = event.detail === 0;
    actions.selectBatch(id);
    picker.current!.open = false;
    // 用键盘选的：选了商品回到标题，要手填就到第一个空
    if (byKeyboard) document.getElementById(document.querySelector<HTMLInputElement>('#feedItemId')!.value ? 'feedStockPickerTrigger' : id ? 'feedNameInput' : 'feedBrandInput')!.focus();
  }, [actions]);
  return (
    <div data-medication-field="" id="feedStockArea">
      <div id="feedStockField" className={cx(!stock.pickerShown && 'hidden-view')}>
        <span id="feedStockLabel">商品批次</span>
        <StockSelect itemId={itemId} locked={locked} batches={stock.batches} kept={stock.kept?.label ?? ''} homemade={stock.manualChoices[1]?.id ?? ''} />
        <details id="feedStockPicker" className="feed-meal-picker" ref={picker} onKeyDown={closeOnEscape(picker)} onClick={event => { if (locked) event.preventDefault(); }}
          onToggle={() => {
            // 打开时把选中的那批滚到中间
            const list = results.current!, active = list.querySelector<HTMLElement>('[aria-pressed="true"]:not([hidden])');
            if (picker.current!.open && active) list.scrollTop = Math.max(0, active.offsetTop - (list.clientHeight - active.offsetHeight) / 2);
          }}>
          <summary id="feedStockPickerTrigger" className={cx('ios-input', selected && 'has-stock-selection')} aria-labelledby="feedStockLabel feedStockSelection" aria-controls="feedStockChoices"
            aria-disabled={locked} tabIndex={locked ? -1 : 0}>
            <span id="feedStockSelection" className="feed-stock-option-text" title={selected?.label ?? stock.placeholder}>{selected ? <Batch batch={selected} /> : stock.placeholder}</span>
          </summary>
          <div id="feedStockChoices" className="feed-stock-choices" role="group" aria-labelledby="feedStockLabel">
            <input id="feedStockSearch" className="ios-input" type="search" aria-label="搜索商品批次" placeholder="搜索品牌、商品、口味或规格" autoComplete="off" value={values.search} />
            <p id="feedStockSearchStatus" className="feed-stock-search-status" role="status">{stock.count}</p>
            <div id="feedStockResults" className="feed-stock-results" tabIndex={0} role="group" aria-label="商品批次列表，可上下滚动" ref={results}>
              <BatchList batches={stock.batches} query={query} itemId={itemId} onSelect={select} />
            </div>
            <div id="feedStockManualChoices" className="feed-stock-manual-choices">
              {stock.manualChoices.map(({ id, title, note }) => (
                <button key={id} className="feed-stock-manual-option" {...pickable(id, itemId, select)}><span aria-hidden="true">＋</span><span><strong>{title}</strong><small>{note}</small></span></button>
              ))}
            </div>
          </div>
        </details>
      </div>
      <div id="feedFlavorFields" className={cx('flavor-control', !flavor.shown && 'hidden-view', flavor.shown && Boolean(values.flavorId) && 'has-selected-flavor')}>
        <div className="feed-flavor-heading"><span id="feedFlavorLabel" className="feed-meal-label">{'实际喂食口味 '}<span className="required-mark" aria-hidden="true">*</span></span></div>
        <div onInvalidCapture={event => {
          // 藏着的下拉框弹不出浏览器自己的提示：改成打开列表
          event.preventDefault();
          actions.flavorMissing();
          event.currentTarget.querySelector('details')!.open = true;
        }}><Select id="feedFlavorSelect" hidden value={values.flavorId} options={flavor.options} disabled={flavor.fixed} required={flavor.shown && !flavor.fixed} />
          <Choice id="feedFlavorPicker" labelledBy="feedFlavorLabel" placeholder="请选择口味" rows={flavor.rows} value={values.flavorId} locked={flavor.fixed} onSelect={actions.selectFlavor} />
        </div>
      </div>
    </div>
  );
}

const categories = [['dry', '猫粮'], ['can', '湿粮'], ['freeze', '冻干'], ['treat', '零食'], ['supp', '营养品'], ['med', '药品']] as const;

export function ManualProduct({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { manual, values, care } = view;
  return (
    <div data-medication-field="" data-feed-manual="" className={cx('feed-manual-product', !manual.shown && 'hidden-view')}>
      <div className="feed-manual-heading">
        <span id="feedManualTitle" className="feed-meal-label">{manual.title}</span>
        <button id="feedReturnToStock" type="button" className="ios-btn-text" onClick={() => {
          actions.backToStock();
          document.querySelector<HTMLDetailsElement>('#feedStockPicker')!.open = true;
          document.getElementById('feedStockPickerTrigger')!.focus();
        }}>改选仓库商品 ›</button>
      </div>
      <div id="feedManualBrandField" className={cx(manual.homemade && 'hidden-view')}>
        <label htmlFor="feedBrandInput">{'品牌 '}<span className="feed-food-required required-mark">*</span></label>
        <input id="feedBrandInput" type="text" required={manual.brandRequired} placeholder={manual.brandPlaceholder} className="ios-input" value={values.brand} />
      </div>
      <div>
        <label htmlFor="feedNameInput"><span id="feedNameLabel">{manual.nameLabel}</span> <span className="required-mark">*</span></label>
        <input id="feedNameInput" type="text" required={manual.nameRequired} placeholder={manual.namePlaceholder} className="ios-input" value={values.name} />
      </div>
      <div id="feedCategoryField" className={cx(care && 'hidden-view')}>
        <span id="feedCategoryLabel" className="feed-meal-label">品类</span>
        <Select id="feedCategorySelect" hidden value={values.category} options={categories.map(([value, label]) => ({ value, label, disabled: value === 'med' && manual.homemade }))} />
        <Choice id="feedCategoryPicker" labelledBy="feedCategoryLabel" placeholder="请选择" value={values.category} onSelect={actions.selectCategory}
          rows={categories.filter(([value]) => value !== 'med' || !manual.homemade).map(([value, label]) => ({ value, label }))} />
      </div>
      <div>
        <label htmlFor="feedManualFlavor">实际喂食口味</label>
        <input id="feedManualFlavor" className="ios-input" type="text" placeholder="选填，例如：鸡肉口味" value={values.manualFlavor} />
      </div>
    </div>
  );
}
