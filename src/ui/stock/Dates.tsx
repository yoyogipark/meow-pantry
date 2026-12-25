// 「日期与保鲜」和编辑时的「开封信息」。

import { cx } from '../cx';
import { DateBox, Icon, LabeledPicks, Required, Segments } from './parts';
import type { StockActions, StockFormView, StockShell } from './types';

export function Dates({ view, values, actions, shell }: { view: StockFormView['dates']; values: StockFormView['values']; actions: StockActions; shell: StockShell }) {
  const { mode, optional, derived, estimate } = view, tier = view.expiryTier || undefined;
  const estimatedBadge = cx('stock-form-note', !view.expiresEstimated && 'hidden-view');
  return (
    <div id="stockFormDates" className="stock-form-dates" data-mode={mode}>
      <div className="stock-form-card-head">
        <h3 className="stock-form-section-title">{view.food ? '日期与保鲜' : '日期与期限'}</h3>
        <Segments id="stockDateMode" className={cx('seg--s', !view.canChooseMode && 'hidden-view')} label="日期类型" attribute="data-stock-date" data={{ 'data-mode': mode }} value={mode}
          options={[{ value: 'production', label: '填生产日期' }, { value: 'expiry', label: '填到期日期' }]} onSelect={actions.selectDateMode} />
      </div>
      <div id="stockDateHeading" className="stock-form-date-heading">
        <span className="stock-form-date-label">{'日期 '}<Required id="stockDateRequired" hidden={optional} /></span>
        <span id="stockDateHint" className={cx('stock-form-note', optional && 'hidden-view')}>填写到期日期，或生产日期加保质期</span>
      </div>
      <div className="stock-form-date-grid">
        <div id="stockProductionField" className={cx(!view.showProduced && 'hidden-view')}>
          <label htmlFor="fieldProdDate">{'生产日期 '}{!optional && <Required className="stock-date-star" />}<span id="productionDatePending" className={cx(!view.producedPending && 'hidden-view')}>待确认</span></label>
          <DateBox id="fieldProdDate" value={values.produced} onClick={actions.confirmProduced} />
        </div>
        <div id="stockExpiryField" className={cx(!view.showExpires && 'hidden-view')} data-tier={tier}>
          <label htmlFor="fieldExpDate">
            {'到期日期 '}{!optional && <Required className="stock-date-star" />}<span id="fieldExpDateEstimate" className={estimatedBadge}>推算</span><span id="stockExpiryDays" className="stock-form-label-hint">{view.expiryDays}</span>
          </label>
          <DateBox id="fieldExpDate" value={values.expires} badge={<span id="fieldExpDateInlineEstimate" className={estimatedBadge} aria-hidden="true">推算</span>} />
        </div>
        <div id="stockShelfField">
          <label htmlFor="fieldShelfValue">保质期</label>
          {/* 保质期都按月填；以前按天存过的照原样显示 */}
          <div className="field-box stock-form-suffix">
            <input id="fieldShelfValue" type="number" min="1" max="3650" inputMode="numeric" className="ios-input" placeholder={mode === 'expiry' && view.canDerive ? '选填' : ''} value={values.shelf} />
            <span>{values.shelfUnit === 'days' ? '天' : '个月'}</span><input id="fieldShelfUnit" type="hidden" value={values.shelfUnit} />
          </div>
        </div>
        <LabeledPicks id="shelfPresetsBar" labelId="stockShelfPresetLabel" optionsId="stockShelfPresetOptions" label="常用保质期" shell={shell}>
          {view.presets.map(({ months, active }) => (
            <button key={months} type="button" data-preset-months={months} className="choice-chip" aria-pressed={active} onClick={() => actions.pickShelf(months)}>{months + '个月'}</button>
          ))}
        </LabeledPicks>
        <div id="openLimitColWrap">
          <label htmlFor="fieldOpenLimit">{view.food ? '开封后保鲜期' : '开封后使用期限'}</label>
          <div className="field-box stock-form-suffix">
            <input id="fieldOpenLimit" type="number" min="1" max="365" inputMode="numeric" className="ios-input" value={values.openLimit} /><span aria-hidden="true">天</span>
          </div>
        </div>
        <div id="stockDerivedField" className={cx(!view.canDerive && 'hidden-view')} data-tier={tier} aria-live="polite">
          <label id="stockDerivedLabel"><span id="stockDerivedTitle">{derived.title}</span><span id="stockDerivedDays" className="stock-form-label-hint">{derived.days}</span></label>
          <div id="stockDerivedValue" className={cx('stock-derived-cell', !derived.date ? 'is-empty' : derived.estimated ? 'is-estimated' : 'is-expiry')}>
            <span className="stock-derived-date">{derived.date || '—'}</span><span className="stock-derived-note">{derived.note}</span>
          </div>
        </div>
      </div>
      <p id="stockDateEstimate" className={cx('stock-form-note', !view.canDerive && 'hidden-view', estimate.expired && 'is-expired')} role="status">
        <span id="stockDateEstimateBadge" className={cx(!estimate.estimated && 'hidden-view')}>推算</span> <span id="stockDateEstimateText">{estimate.text}</span>
      </p>
      <div className="stock-form-date-foot">
        <button id="calcProdFromExpBtn" type="button" className="stock-form-link" onClick={actions.produceFromExpiry}>根据到期日期反推生产日期</button>
        <span id="dateCalcHint" className="stock-form-note" role="status">{view.hint}</span>
      </div>
    </div>
  );
}

export function Opening({ view, values, onToggle }: { view: StockFormView['opening']; values: StockFormView['values']; onToggle(): void }) {
  const { historical } = view;
  return (
    <div id="batchOpeningCard" className={cx('stock-form-opened', !view.shown && 'hidden-view')}>
      <h3 className="stock-form-section-title">开封信息</h3>
      <div className="stock-form-opening-header">
        <Icon size={19}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.5-2M12 15v2" /></Icon>
        <div>
          <div id="openedCheckboxTitle">{view.title}</div>
          <div id="openingSubtitle" className="stock-form-note">{view.note}</div>
        </div>
        <input id="fieldIsOpened" type="checkbox" role="switch" className={cx(historical && 'hidden-view')} aria-label="已开封" aria-checked={view.count > 0} aria-controls="openedExtraFields"
          checked={values.opened} disabled={view.toggleOff} onChange={onToggle} />
      </div>
      <div id="openedExtraFields" className={cx('stock-form-grid stock-form-two', !historical && !view.count && 'hidden-view')}>
        <div>
          <label htmlFor="fieldOpenedDate">开封日期</label>
          <DateBox id="fieldOpenedDate" value={values.openedDate} invalid={Boolean(view.error)} describedBy="openedDateError" disabled={view.dateOff} />
        </div>
        <div id="freshUntilCol" className={cx(!view.showFresh && 'hidden-view')}>
          <div className="stock-form-fresh-label"><label htmlFor="fieldFreshUntil">{view.food ? '保鲜截止日期' : '使用截止日期'}</label><span id="openingDaysLeft" className={cx(view.urgent && 'is-urgent')} role="status">{view.left}</span></div>
          <input id="fieldFreshUntil" type="text" className="ios-input" readOnly value={view.freshUntil} />
        </div>
        <div id="finishedDateColWrap" className={cx(!historical && 'hidden-view')}>
          <label htmlFor="fieldFinishedDate">核销日期</label><DateBox id="fieldFinishedDate" value={values.finishedDate} />
        </div>
      </div>
      <p id="openedDateError" className="stock-form-opening-error" role="status">{view.error}</p>
      <p id="openedDateWarning" className="stock-form-opening-warning" role="status">{view.warning}</p>
    </div>
  );
}
