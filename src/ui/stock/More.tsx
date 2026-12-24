// 「更多信息」：适口性、位置、渠道、功效、备注。日用品的日期也放在这里。

import type { ReactNode } from 'react';
import { Markup } from '../components/Markup';
import { UiIcon } from '../components/UiIcon';
import { cx } from '../cx';
import { Effects } from './Effects';
import { FlavorRatings } from './Flavors';
import { QuickPicks } from './parts';
import type { StockActions, StockFormView, StockShell } from './types';

function Palatability({ view, onRate }: { view: StockFormView['palatability']; onRate(key: string): void }) {
  return (
    <div id="palatabilityFieldWrap" className={cx(view.hidden && 'hidden-view')}>
      <label id="palatabilityFieldTitle">{view.titleIconHtml && <Markup html={view.titleIconHtml} />}{(view.titleIconHtml && ' ') + view.title}</label>
      <div id="palatabilityGroup" className="grid-safe">
        <button type="button" data-pal="" className={cx('pill-chip', !view.value && 'active')} onClick={() => onRate('')}><span className="palatability-emoji" aria-hidden="true">❔</span>未测</button>
        {view.choices.map(({ key, emoji, label, medication }) => (
          <button key={key} type="button" data-pal={key} className={cx('pill-chip', view.value === key && 'active')} onClick={() => onRate(key)}>
            <span className={medication ? 'medication-outcome-emoji' : 'palatability-emoji'} aria-hidden="true">{emoji}</span>{medication ? <span>{label}</span> : ' ' + label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** 备注框（DESIGN-SYSTEM.md §10）。点开、收起和字数由 js/modal.js 的 UI.bindNoteFields 统一处理。 */
function Notes({ value, placeholder }: { value: string; placeholder: string }) {
  return (
    <div className="note-field is-empty" data-note-field="">
      <button type="button" className="note-field-add" data-note-add=""><span aria-hidden="true">+</span>添加备注</button>
      <div className="note-field-head"><span id="fieldNotesLabel">备注</span><button type="button" className="note-field-done" data-note-done="">完成</button></div>
      <div className="note-field-box">
        <textarea id="fieldNotes" rows={1} aria-labelledby="fieldNotesLabel" data-note-max="200" placeholder={placeholder} className="note-field-input" value={value} />
        <span className="note-field-count" data-note-count="" />
        <button type="button" className="note-field-edit" data-note-edit="" aria-label="编辑备注"><UiIcon name="pencil" size={15} /></button>
      </div>
    </div>
  );
}

export function More({ view, actions, shell, dates }: { view: StockFormView; actions: StockActions; shell: StockShell; dates: ReactNode }) {
  const { values } = view, supplies = view.category === 'supplies';
  return (
    <details id="stockFormMore" open={view.more.open}>
      <summary><span>更多信息</span><span id="stockMoreSummary" className="stock-form-more-hint">{view.more.summary}</span></summary>
      <div className="stock-form-more-body">
        {dates}
        <FlavorRatings view={view.flavors} onRate={actions.flavor.rate} />
        <Palatability view={view.palatability} onRate={actions.ratePalatability} />
        <div>
          <label htmlFor="fieldLocation">存放位置</label>
          <input id="fieldLocation" type="text" placeholder="如：储物柜 / 冰箱" className="ios-input" value={values.location} />
          <QuickPicks id="quickLocationChips" label="常用存放位置" attribute="location" values={view.locations} current={values.location.trim()} shell={shell} onPick={actions.pickLocation} />
          <div id="locationSuggestion" className="stock-form-note" aria-live="polite">
            {view.locationHint && <>相似位置：<button type="button" className="stock-form-link" data-pick-location={view.locationHint} onClick={() => actions.pickLocation(view.locationHint)}>{`使用「${view.locationHint}」`}</button></>}
          </div>
        </div>
        <div>
          <label htmlFor="fieldBatch">购入渠道</label>
          <input id="fieldBatch" type="text" placeholder="如：旗舰店" className="ios-input" value={values.channel} />
          <QuickPicks id="quickBatchChips" label="常用购入渠道" attribute="channel" values={view.channels} current={values.channel.trim()} shell={shell} onPick={actions.pickChannel} />
        </div>
        <Effects view={view.effects} name={values.effectName} hidden={supplies} actions={actions.effects} />
        <Notes value={values.notes} placeholder={supplies ? '如：吸水性好、粉尘少、需要搭配垃圾袋' : '如：需兑温水骗水、换粮7日过渡用...'} />
        <div id="stockPackagingSupplementField" className={cx(!supplies && 'hidden-view')}>
          <label id="fieldSpecLabel" htmlFor="fieldSpec">{supplies ? '款式补充' : '包装补充'}</label>
          <input id="fieldSpec" type="text" placeholder={supplies ? '如：无香 / 绿茶香' : '如：每袋独立密封'} className="ios-input" aria-describedby="fieldSpecHelp" value={values.spec} />
          <p id="fieldSpecHelp" className="stock-form-note">{supplies ? '款式不同请分别填写；同款请保持一致。' : '补充包装版本或密封方式。'}</p>
        </div>
      </div>
    </details>
  );
}
