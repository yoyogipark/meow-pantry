// 记录体重的弹窗。

import { useLayoutEffect, useRef } from 'react';
import { LineIcon } from './LineIcon';
import { DateControl, DeleteRow, NoteField, useFormValues } from './parts';
import type { FormShell, ProfileActions, WeightSheetView } from './types';

export function WeightSheet({ view, shell, actions }: { view: WeightSheetView; shell: FormShell; actions: ProfileActions }) {
  const backdrop = useRef<HTMLDivElement>(null), sheet = useRef<HTMLElement>(null), header = useRef<HTMLDivElement>(null), form = useRef<HTMLFormElement>(null);
  const { values, changed } = useFormValues(form, { date: view.date });
  const title = view.id ? '编辑体重' : '记录体重';
  const close = () => actions.leaveForm(changed());
  const latestClose = useRef(close);
  latestClose.current = close;
  useLayoutEffect(() => {
    shell.bindScrollDivider(sheet.current!, header.current!);
    shell.bindSwipeClose(backdrop.current!, () => latestClose.current());
  }, []);
  return (
    <div className="profile-edit-backdrop" ref={backdrop}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        close();
      }}>
      <section className="profile-edit-sheet weight-sheet" role="dialog" aria-modal="true" aria-labelledby="weightSheetTitle" ref={sheet}>
        <span className="sheet-grip sheet-swipe-zone" aria-hidden="true" />
        <div className="profile-editor-title-row compact-editor-header sheet-swipe-zone has-scroll-divider" ref={header}>
          <h3 id="weightSheetTitle">{title}</h3>
          <button type="button" className="icon-btn sheet-close" data-action="profile-back" aria-label={'关闭' + title} onClick={close}><LineIcon name="close" size={20} /></button>
        </div>
        <div className="profile-subpage we-page fm-page">
          <form id="weightRecordForm" className="fm-form" ref={form} onSubmit={event => { event.preventDefault(); actions.saveWeight(event.currentTarget); }}>
            <section className="fm-card">
              <p className="fm-sticky">同一天的多次测量会分别保留</p>
              <div className="fm-row">
                <label className="profile-field fm-field"><span>{'测量日期 '}<b>*</b></span><DateControl name="date" value={values.date} max={view.today} required /></label>
                <label className="profile-field fm-field">
                  <span>{'体重（kg） '}<b>*</b></span>
                  <span className="field-box">
                    <input className="ios-input" name="weightKg" type="number" inputMode="decimal" min="0.1" max="30" step="0.01" required defaultValue={view.weightKg} placeholder="例如：4.25" aria-label="体重（kg）" />
                    <span aria-hidden="true">kg</span>
                  </span>
                </label>
              </div>
              {view.last && <p className="fm-last">{'上次 ' + view.last.weight + 'kg'}{view.last.change && <span className="fm-chip">{view.last.change}</span>}</p>}
              <NoteField name="note" value={view.note} max={500} placeholder="例如：饭后称的、刚洗完澡" />
            </section>
            {view.id && <DeleteRow action="weight-delete" id={view.id} title="删除这条记录" note="删除后不能恢复" onClick={() => actions.deleteWeight(view.id)} />}
            <div className="fm-bar"><button type="submit" className="ios-btn ios-btn-primary">保存体重</button></div>
          </form>
        </div>
      </section>
    </div>
  );
}
