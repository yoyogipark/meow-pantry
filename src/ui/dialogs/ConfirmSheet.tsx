// 全应用共用的确认弹窗（DESIGN-SYSTEM.md §5.0）。每次打开都是新的一张，选项回到默认。
// 选了什么由 legacy/confirm.tsx 在点「确定」时从页面上读。

import { useLayoutEffect, useRef, useState } from 'react';
import { Markup } from '../components/Markup';
import { Photo } from '../components/Photo';
import { StepButton } from '../components/StepButton';
import { cx } from '../cx';
import { usageModes } from '../usageModes';
import { useFieldEvent } from '../useFieldEvent';
import { OpenDateMessage, OpenDatePicker } from './OpenDatePicker';
import type { ConfirmView } from './types';

export interface ConfirmActions {
  changed(field: HTMLInputElement): void;
  pickDate(date: string): void;
  stepDiscard(by: number): void;
  ok(): void;
  /** 左边的按钮：取消，或者另一种选择。 */
  alternative(): void;
  close(): void;
  bindSwipeClose(sheet: HTMLElement, onClose: () => void): void;
}

const restoreModes = [
  ['merge', '智能合并', '保留本机记录，尝试去重合并；使用备份中的每日喂食量，其他设置保留本机值。遇到冲突会取消。'],
  ['replace', '全量覆盖', '替换本机库存和记录；覆盖前会保存本地快照。']
] as const;

function Compare({ view }: { view: NonNullable<ConfirmView['compare']> }) {
  return (
    <section className="merge-compare" aria-label="就医记录两版比较">
      {view.sides.map(({ value, title, content, attachments }) => (
        <label key={value} className="merge-compare-option">
          <input type="radio" name="medicalMergeChoice" value={value} disabled={!view.ready} /><strong>{' ' + title}</strong>
          <pre className="merge-compare-json">{content}</pre>
          {attachments && <pre className="merge-compare-json merge-compare-json--flush">{attachments}</pre>}
        </label>
      ))}
    </section>
  );
}

/** 用药方式。点「确定」时从藏着的下拉框读。 */
function UsageMode({ initial }: { initial: string }) {
  const [mode, setMode] = useState(initial), select = useRef<HTMLSelectElement>(null);
  const choose = (value: string) => {
    select.current!.value = value;
    setMode(value);
  };
  return (
    <div id="confirmMedicationUsageModeWrap" className={cx(!initial && 'hidden-view', 'confirm-field sheet-card-row')}>
      <span><span id="confirmUsageModeLabel">用药方式</span><small id="confirmUsageModeNote">{usageModes.find(([value]) => value === mode)?.[2]}</small></span>
      <select id="confirmMedicationUsageMode" hidden ref={select} defaultValue={initial} onChange={event => setMode(event.target.value)}>
        <option value="">请选择</option>{usageModes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <div id="confirmUsageModeChoices" className="confirm-usage-choices" role="group" aria-labelledby="confirmUsageModeLabel" tabIndex={-1}>
        {usageModes.map(([value, label]) => <button key={value} type="button" className="choice-chip" data-usage-mode={value} aria-pressed={mode === value} onClick={() => choose(value)}>{label}</button>)}
      </div>
    </div>
  );
}

export function ConfirmSheet({ view, actions }: { view: ConfirmView; actions: ConfirmActions }) {
  const { extra, meal, discard, record, quantities, openDate, facts, ok } = view;
  const sheet = useRef<HTMLDivElement>(null);
  useFieldEvent(sheet, ['input', 'change'], field => { if (!field.matches('[data-open-date-input]')) actions.changed(field); });
  useLayoutEffect(() => { actions.bindSwipeClose(sheet.current!, actions.close); }, []);
  const choosesQuantity = quantities.length > 1, row = choosesQuantity || Boolean(extra);
  return (
    <div className="modal-sheet confirm-sheet" ref={sheet}>
      <div className="sheet-grip sheet-swipe-zone" aria-hidden="true" />
      <div className="confirm-heading sheet-swipe-zone">
        <div>
          <h3 id="confirmTitle" className="confirm-sheet-title">{view.title}</h3>
          <p className="delete-log-subtitle">{view.subtitle}</p>
          <p id="confirmMessage" className="confirm-sheet-message">{openDate ? <OpenDateMessage message={openDate.message} /> : view.message}</p>
        </div>
      </div>
      {view.compare && <Compare view={view.compare} />}
      <OpenDatePicker id="confirmOpenDateWrap" inputId="confirmOpenDateInput" view={openDate} onPick={actions.pickDate} />
      <fieldset id="confirmRestoreModeWrap" className={cx('restore-mode-choices sheet-card', !view.restoreMode && 'hidden-view')} aria-label="选择恢复方式">
        {restoreModes.map(([value, title, note]) => (
          <label key={value}><input type="radio" name="confirmRestoreMode" value={value} defaultChecked={value === 'merge'} /><span><strong>{title}</strong><small>{note}</small></span></label>
        ))}
      </fieldset>
      <div id="confirmFacts" className={cx('sheet-card', !facts.length && 'hidden-view')}>
        {facts.map(({ label, value, note, accent, long }) => (
          <div key={label} className={cx('sheet-card-row confirm-fact', long && 'is-long')}><span>{label}</span><strong className={cx(accent && 'is-accent')}>{value}{note && <small>{note}</small>}</strong></div>
        ))}
      </div>
      {view.toggle && (
        <div className="sheet-card">
          <label className="date-sheet-switch"><span>{view.toggle.label}<small>{view.toggle.note}</small></span><input id="confirmToggle" type="checkbox" role="switch" defaultChecked /></label>
        </div>
      )}
      <div id="confirmCard" className={cx('sheet-card', !record && !row && !meal.shown && !view.usageMode && !discard && 'hidden-view')}>
        <div className={cx('delete-log-record sheet-card-row', !record && 'hidden-view')}>
          <span id="deleteLogCategoryIcon">{record && (record.cover ? <Photo cover={record.cover} /> : <Markup html={record.iconHtml} />)}</span>
          <div><strong id="deleteLogName">{record?.name}</strong><p id="deleteLogMeta">{record?.meta}</p></div>
          <span id="deleteLogAmount">{record && (record.amount ?? <span className="pill pill--m pill--danger">已过期</span>)}</span>
        </div>
        <div id="confirmOptionRow" className={cx('confirm-option-row sheet-card-row', !row && 'hidden-view')}>
          <label id="confirmStockQuantityWrap" className={cx(!choosesQuantity && 'hidden-view', 'confirm-field')}>
            {'数量 '}
            <select id="confirmStockQuantity" className="ios-input confirm-field-input">{quantities.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}</select>
          </label>
          <label id="confirmExtraOptionWrap" className={cx(!extra && 'hidden-view', 'confirm-extra')}>
            <input id="confirmExtraCheckbox" type="checkbox" className="confirm-extra-check" defaultChecked={extra?.checked} />
            <span className="confirm-extra-copy">
              <span id="confirmExtraLabel" className="confirm-extra-label">{extra?.label}</span>
              <span className="delete-log-revert-hint"><span id="deleteLogRestoreAmount">{extra?.restore}</span><span>只删记录，库存和余量保持不变</span></span>
            </span>
          </label>
        </div>
        <label id="confirmMealQuantityWrap" className={cx(!meal.shown && 'hidden-view', 'confirm-field sheet-card-row')}>
          <span><span id="confirmMealQuantityLabel">{meal.label}</span><small>含已开封余量</small></span>
          <input id="confirmMealQuantity" type="number" min="1" max={meal.max} step="1" inputMode="numeric" placeholder="填数量" className="ios-input confirm-field-input" value={meal.value} />
        </label>
        <UsageMode initial={view.usageMode} />
        <div id="confirmDiscardQuantityWrap" className={cx('discard-qty sheet-card-row', !discard && 'hidden-view')}>
          <div className="discard-qty-copy"><label id="confirmDiscardQuantityLabel" htmlFor="confirmDiscardQuantity">丢弃数量</label><small id="confirmDiscardMax">{discard?.most}</small></div>
          <div className="stepper" role="group" aria-label="丢弃数量">
            <StepButton label="减少数量" data-discard-step="-1" disabled={!discard?.canLess} onClick={() => actions.stepDiscard(-1)} />
            <span className="stepper-value">
              <input id="confirmDiscardQuantity" type="number" min={discard?.min} max={discard?.max} step={discard?.step} readOnly={discard?.fixed} inputMode="decimal" aria-describedby="confirmDiscardMax" value={discard?.value ?? ''} />
              <span id="confirmDiscardUnit">{discard?.unit}</span>
            </span>
            <StepButton plus label="增加数量" data-discard-step="1" disabled={!discard?.canMore} onClick={() => actions.stepDiscard(1)} />
          </div>
        </div>
      </div>
      <div className="confirm-actions confirm-actions--row">
        <button id="confirmCancelBtn" type="button" className="ios-btn ios-btn-ghost ios-btn-cancel" onClick={actions.alternative}>{view.cancel}</button>
        <button id="confirmOkBtn" type="button" className={cx('ios-btn btn-grow', ok.accent ? 'ios-btn-primary' : 'ios-btn-danger-solid')} disabled={ok.disabled} onClick={actions.ok}>{ok.label}</button>
      </div>
    </div>
  );
}
