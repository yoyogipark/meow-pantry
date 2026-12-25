// 「数量与价格」：数量、总价、组合包装；以及投喂单位换算。

import { useLayoutEffect, useRef } from 'react';
import { UiIcon } from '../components/UiIcon';
import { StepButton } from '../components/StepButton';
import { cx } from '../cx';
import { Flavors } from './Flavors';
import { Required, Segments, Select } from './parts';
import type { StockActions, StockFormView } from './types';

/** 剩余数量被自动改掉时闪一下。 */
function useFlash(times: number) {
  const box = useRef<HTMLDivElement>(null), shown = useRef(times);
  useLayoutEffect(() => {
    const element = box.current!;
    if (shown.current === times) return;
    shown.current = times;
    element.classList.remove('is-flash');
    void element.offsetWidth; // 让动画从头开始
    element.classList.add('is-flash');
    const timer = window.setTimeout(() => element.classList.remove('is-flash'), 900);
    return () => window.clearTimeout(timer);
  }, [times]);
  return box;
}

export function Quantity({ view, actions }: { view: StockFormView; actions: StockActions }) {
  const { values, quantity, packLocked, seal, category } = view, { packaged } = values;
  const box = useFlash(quantity.flash);
  const unit = <Select id="fieldUnit" value={values.unit} choices={view.units} disabled={view.unitLocked} />;
  return (
    <>
      <div id="stockPurchasePackaging" className="purchase-packaging stock-form-card">
        <div className="stock-form-card-head"><h3 className="stock-form-section-title">数量与价格</h3></div>
        <label className={cx('purchase-packaging-toggle', category === 'supplies' && 'hidden-view')}>
          <span><UiIcon name="package" size={18} />组合包装</span>
          <input id="fieldPackagingEnabled" type="checkbox" role="switch" checked={packaged} disabled={packLocked.toggle} onChange={() => actions.change('fieldPackagingEnabled')} />
        </label>
        <div id="stockQuantityGrid" className="stock-form-grid">
          <div>
            <label htmlFor="fieldQty">
              <span id="fieldQtyLabel">{quantity.label}</span> <Required id="stockQuantityRequired" hidden={quantity.readOnly} /><span id="stockQtyFormula" className="stock-form-label-hint">{quantity.formula}</span>
            </label>
            <div className="field-box stock-form-suffix stock-form-stepper" ref={box}>
              <StepButton label="减少一件" data-qty-step="-1" disabled={!(Number(quantity.value) > 0)} onClick={() => actions.stepQuantity(-1)} />
              <input id="fieldQty" type="number" min="0" max={quantity.max} step={quantity.step} inputMode="decimal" required className="ios-input" readOnly={quantity.readOnly} value={quantity.value} />
              <span id="stockQuantityUnit" aria-hidden="true">{values.unit}</span>
              <StepButton plus label="增加一件" data-qty-step="1" onClick={() => actions.stepQuantity(1)} />
            </div>
          </div>
          <div className="stock-form-price">
            <label htmlFor="fieldPrice">总价</label>
            <div className="stock-form-price-row">
              <div className="field-box stock-form-price-input">
                <input id="fieldPrice" type="number" min="0" step={view.priceStep} inputMode="decimal" placeholder={view.pricePlaceholder} className="ios-input" aria-describedby="modalUnitPriceHint" value={values.price} />
                <Select id="priceCurrencyUnit" label="总价币种" value={values.currency} choices={[{ value: 'CNY', label: '元' }, { value: 'JPY', label: '円' }]} />
              </div>
              <p id="modalUnitPriceHint" className="stock-form-note" role="status">{view.priceHint}</p>
            </div>
          </div>
          <div id="stockInnerPackage">
            <label id="stockInnerPackageLabel" htmlFor="fieldUnit">{packaged ? '内包装' : '包装'}</label>
            {!packaged && unit}
          </div>
        </div>
        <div id="purchasePackagingFields" className={cx(!packaged && 'hidden-view')}>
          <div id="stockPackGrid" className="purchase-packaging-grid">
            <div>
              <label htmlFor="fieldPackCount">{'购买数量 · 外包装 '}<Required /></label>
              <div className="field-box stock-form-combo">
                <input id="fieldPackCount" type="number" min="1" step="1" inputMode="numeric" className="ios-input" disabled={packLocked.numbers} value={values.packCount} onBlur={actions.touchPackaging} />
                <Select id="fieldPackOuterUnit" label="外包装" value={values.packOuter} choices={view.outerUnits} disabled={packLocked.outer} />
              </div>
            </div>
            <div>
              <label htmlFor="fieldPackSize"><span id="stockPackSizeLabel">{'每' + values.packOuter + '件数'}</span>{' · 内包装 '}<Required /></label>
              <div id="stockPackSizeCombo" className="field-box stock-form-combo">
                <input id="fieldPackSize" type="number" min="1" step="1" inputMode="numeric" placeholder="件数" className="ios-input" disabled={packLocked.numbers} value={values.packSize} onBlur={actions.touchPackaging} />
                <span id="stockPackSizeUnit" aria-hidden="true">{values.unit}</span>
                {packaged && unit}
              </div>
            </div>
          </div>
        </div>
        <div id="stockPackOptions" className={cx(!packaged && 'hidden-view')}>
          <p id="purchasePackagingPreview" className="purchase-packaging-preview" role="status">{view.packNote}</p>
          <div className="stock-pack-seal-section">
            <div className="stock-pack-seal-heading">
              <span className="stock-form-pack-label">密封方式</span><p id="packSealHelp" className="purchase-packaging-note">{seal.help}</p>
            </div>
            <div>
              <Segments id="stockPackSealMode" label="密封方式" attribute="data-pack-seal" value={seal.value} disabled={seal.locked} onSelect={actions.selectSeal}
                options={[{ value: 'independent', label: '各件独立密封', id: 'packSealIndependentBtn' }, { value: 'shared', label: `整${values.packOuter}共用密封` }]} />
            </div>
            <input id="fieldPackSeal" type="hidden" value={seal.value} />
          </div>
          <Flavors view={view} actions={actions} />
        </div>
      </div>
      <p id="unitChangeHint" className={cx('stock-form-unit-change', !view.unitChange && 'hidden-view')} role="status">{view.unitChange}</p>
    </>
  );
}

/** 一件能喂几勺、几粒。 */
export function UsageConfig({ view, values }: { view: StockFormView['usageConfig']; values: StockFormView['values'] }) {
  return (
    <details id="stockUsageConfig" className={cx('stock-form-card', view.hidden && 'hidden-view', view.inline && 'stock-usage-inline')} open={view.open}>
      <summary id="stockUsageSummary" className={cx(view.inline && 'hidden-view')}><span>使用单位与换算</span><span id="stockUsageStatus" className="stock-form-more-hint">{view.status}</span></summary>
      <div className="stock-form-grid stock-form-two">
        <div id="stockUsageUnitField" className={cx(view.unitFixed && 'hidden-view')}>
          {!view.pieces && <><label htmlFor="fieldUsageUnit">投喂单位</label><Select id="fieldUsageUnit" value={values.usageUnit} choices={view.units} /></>}
        </div>
        <div>
          <label id="stockUsageAmountLabel" htmlFor="fieldUsagePerItem">{view.amountLabel}</label>
          <div className={cx(view.pieces && 'field-box stock-form-combo')}>
            <input id="fieldUsagePerItem" className="ios-input" type="number" min="0" step="any" inputMode="decimal" placeholder="选填" value={values.usageAmount} />
            {view.pieces && <Select id="fieldUsageUnit" label="按什么数" value={values.usageUnit} choices={view.units} />}
          </div>
        </div>
      </div>
      <p id="stockUsageHelp" className="stock-form-note">{view.help}</p>
    </details>
  );
}
