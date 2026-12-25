// 护理项目、用药情况、下次提醒。

import { useRef } from 'react';
import { Markup } from '../components/Markup';
import { cx } from '../cx';
import { DateBox } from '../stock/parts';
import { usageModes } from '../usageModes';
import { ChipText, RatingChips, Select } from './parts';
import type { FeedActions, FeedView } from './types';

export function NursingProjects({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { nursing, mode, values } = view;
  return (
    <fieldset id="feedNursingProjects" className={cx('feed-nursing-projects', mode !== 'nursing' && 'hidden-view')}>
      <legend>{'护理项目 '}<span className="feed-nursing-multiselect">（可多选）</span></legend>
      <div className="feed-nursing-options">
        {nursing.projects.map(({ name, icon, checked }) => (
          <label key={name} className="care-chip choice-chip">
            <input type="checkbox" value={name} data-nursing-project="" checked={checked} onChange={actions.toggleProject} />
            <span className="care-chip-copy" data-label={name}><svg className="nursing-project-icon" width="18" height="18" aria-hidden="true" focusable="false"><use href={'#' + icon} /></svg><span>{name}</span></span>
          </label>
        ))}
      </div>
      <p id="feedNursingHint" className={cx('daily-support', !nursing.hint && 'hidden-view')} aria-live="polite">{nursing.hint}</p>
      <div id="feedNursingOtherField" className={cx('feed-nursing-other', !nursing.otherShown && 'hidden-view')}>
        <div className="feed-nursing-other-head">
          <label htmlFor="feedNursingOther" className="feed-nursing-other-title">{'其他项目 '}<span className="feed-required" aria-hidden="true">*</span></label>
          <span id="feedNursingOtherLast" className={cx('feed-last-note', !nursing.otherLast && 'hidden-view')}>{nursing.otherLast}</span>
        </div>
        <input id="feedNursingOther" className="ios-input" type="text" placeholder="填写护理项目，例如：剪毛、清洁眼角" required={nursing.otherShown && mode === 'nursing'} value={values.other} />
      </div>
    </fieldset>
  );
}

export function Outcome({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { mode, care, values, outcomes } = view;
  return (
    <>
      <div id="feedMedicationOutcomeField" className={cx((!care || mode === 'nursing') && 'hidden-view')}>
        <span id="feedMedicationOutcomeLabel" className="feed-meal-label">使用情况</span>
        <Select id="feedMedicationOutcome" hidden value={values.outcome} options={[{ value: '', label: '未记录' }, ...outcomes]} />
        <RatingChips id="feedMedicationOutcomeChoices" labelledBy="feedMedicationOutcomeLabel" attribute="data-outcome" chips={outcomes} medication onSelect={actions.selectOutcome} />
      </div>
      <div id="feedMedicationUsageModeWrap" className={cx(mode !== 'medication' && 'hidden-view')}>
        <span id="feedUsageModeLabel" className="feed-meal-label">用药方式</span>
        <Select id="feedMedicationUsageMode" hidden value={values.usageMode} options={[{ value: '', label: '请选择' }, ...usageModes.map(([value, label]) => ({ value, label }))]} />
        <div id="feedUsageModeChoices" className="feed-outcome-choices" role="group" aria-labelledby="feedUsageModeLabel" tabIndex={-1}>
          {usageModes.map(([value, label]) => (
            <button key={value} type="button" className="care-chip choice-chip" data-usage-mode={value} aria-pressed={values.usageMode === value} onClick={() => actions.selectUsageMode(value)}><ChipText text={label} /></button>
          ))}
        </div>
        <p id="feedUsageModeNote" className={cx('feed-amount-hint', !view.usageNote && 'hidden-view')}>{view.usageNote}</p>
      </div>
    </>
  );
}

export function Reminder({ view, actions }: { view: FeedView; actions: FeedActions }) {
  const { reminder, mode, care, values } = view, nursing = mode === 'nursing', picksDate = care && reminder.custom;
  const date = useRef<HTMLInputElement>(null);
  const select = (value: string) => {
    actions.selectReminder(value);
    if (value !== 'custom') return;
    date.current!.focus();
    try { date.current!.showPicker?.(); } catch { /* 不能自动弹出时，用户可以自己点日期框 */ }
  };
  const chips = (kind: 'nursing' | 'medication', shown: boolean) => (
    <div id={kind === 'nursing' ? 'feedNursingReminderChoices' : 'feedMedicationReminderChoices'} className={cx('feed-outcome-choices', !shown && 'hidden-view')} role="group" aria-labelledby="feedReminderTitle">
      {shown && reminder.chips.map(({ value, label, active }) => (
        <button key={value} type="button" className="care-chip choice-chip" {...{ ['data-' + kind + '-reminder']: value }} aria-pressed={active} onClick={() => select(value)}><ChipText text={label} /></button>
      ))}
    </div>
  );
  return (
    <div id="medNextReminderBox" className={cx('feed-reminder-box', !reminder.shown && 'hidden-view')}>
      <div className="feed-reminder-fields feed-reminder-fields--row">
        <label htmlFor="feedNextReminderDays" className="feed-reminder-label">
          <span data-category-icon="med"><Markup html={reminder.iconHtml} /></span> <span id="feedReminderTitle">{reminder.title}</span><span className="feed-reminder-inline-note">（低频可选）</span>
        </label>
        <small className="feed-reminder-note">低频可选</small>
        <p id="feedNursingSuggestion" className={cx(!reminder.suggestion && 'hidden-view')} aria-live="polite">{reminder.suggestion}</p>
        <Select id="feedNextReminderDays" className="ios-input ios-input--card ios-input--auto" value={values.reminder} options={reminder.options} />
        {chips('nursing', nursing)}
        {chips('medication', mode === 'medication')}
        <label id="feedCustomReminderField" className="hidden-view feed-care-field">
          <span>自定义间隔（天）</span>
          <input id="feedCustomReminderDays" className="ios-input" type="number" inputMode="numeric" min="1" max="3650" step="1" disabled={!reminder.custom} value={values.customDays} />
        </label>
        <div id="feedCustomReminderDateField" className={cx(!picksDate && 'hidden-view')}>
          <label htmlFor="feedCustomReminderDate">提醒日期</label>
          <DateBox id="feedCustomReminderDate" disabled={!picksDate} required={picksDate} min={reminder.min} max={reminder.max} value={reminder.date} input={date} />
        </div>
        <small id="feedReminderPreview" className={cx(!reminder.preview && 'hidden-view')} aria-live="polite">{reminder.preview}</small>
      </div>
    </div>
  );
}
