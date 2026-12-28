// 创建、编辑猫咪档案的整页表单。

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../cx';
import { UiIcon } from '../components/UiIcon';
import { LineIcon } from './LineIcon';
import { CatPhoto, DateControl, DeleteRow, FormPage, NoteField, useFormValues } from './parts';
import type { EditorView, FormShell, ProfileActions, ProfileFields } from './types';

type FieldName = keyof ProfileFields;
const moreFields: FieldName[] = ['chipNumber', 'allergies', 'notes'];
const insuranceFields: FieldName[] = ['insuranceCompany', 'insurancePercent', 'insuranceContractNumber', 'insuranceProduct', 'insuranceStartDate', 'insuranceEndDate'];

function Disclosure({ title, hint, icon, filled, className, children }:
  { title: string; hint: string; icon: ReactNode; filled: number; className: string; children: ReactNode }) {
  return (
    <details className={'profile-editor-disclosure ' + className}>
      <summary className="profile-editor-disclosure-summary">
        <span className="profile-editor-summary-title">
          <span className="fm-gic">{icon}</span><span className="disclosure-copy"><span>{title}</span><small className="disclosure-hint">{hint}</small></span>
        </span>
        <span className="profile-editor-summary-end">
          <small className="disclosure-pill" data-profile-summary="">{filled ? '已填 ' + filled + ' 项' : '未填写'}</small>
          <span className="medical-group-arrow" aria-hidden="true"><UiIcon name="chevron-down" /></span>
        </span>
      </summary>
      <div className="profile-editor-disclosure-content">{children}</div>
    </details>
  );
}

/** 两个选项的分段按钮。值放在隐藏的下拉框里，和其他栏一起保存；旧数据里的其他值也留得住。
 *  原来就填了的，再点选中的那个不会变，免得误点把存过的清掉；原来没填的，点错了可以再点一次取消。 */
function Segment({ name, label, value, initial, options, legacy = [], onChange }:
  { name: FieldName; label: string; value: string; initial: string; options: [string, string][]; legacy?: [string, string][]; onChange(): void }) {
  const select = useRef<HTMLSelectElement>(null);
  return (
    <div className="profile-field">
      <span id={`profile-${name}-label`}>{label}</span>
      <select className="visually-hidden" name={name} tabIndex={-1} aria-hidden="true" defaultValue={initial} ref={select}>
        <option value="">未填写</option>
        {[...options, ...legacy].map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
      <div className="seg seg--field" role="group" aria-labelledby={`profile-${name}-label`}>
        {options.map(([id, text]) => (
          <button key={id} type="button" data-action="profile-segment" data-field={name} data-value={id} aria-pressed={value === id}
            onClick={() => { select.current!.value = value === id && !initial ? '' : id; onChange(); }}>{text}</button>
        ))}
      </div>
    </div>
  );
}

function PhotoCard({ view, caption, actions, menuOpen, setMenuOpen }:
  { view: EditorView; caption: string; actions: ProfileActions; menuOpen: boolean; setMenuOpen(open: boolean): void }) {
  const input = useRef<HTMLInputElement>(null), menu = useRef<HTMLDivElement>(null);
  const pick = () => input.current!.click();
  useLayoutEffect(() => { if (menuOpen) menu.current?.querySelector('button')!.focus(); }, [menuOpen]);
  return (
    <section className="profile-editor-photo-card" aria-label="猫咪照片">
      <div className="profile-photo-editor">
        <div className="profile-photo-artwork">
          <button type="button" className="profile-photo-polaroid" data-action="profile-photo-select" aria-label={view.hasPhoto ? '点击更换猫咪照片' : '点击添加猫咪照片'} onClick={pick}>
            <span className="profile-photo-tape" aria-hidden="true" />
            <span className="profile-photo-picture"><CatPhoto url={view.photoUrl} />{!view.hasPhoto && <span className="profile-photo-add-copy">点击添加照片</span>}</span>
            <span className="profile-photo-polaroid-caption" data-profile-name-caption={view.creating ? '' : undefined} aria-hidden="true">{caption}</span>
          </button>
          <span className="profile-photo-paw" aria-hidden="true"><LineIcon name="paw" size={16} /></span>
          {view.hasPhoto ? (
            <button type="button" className="profile-photo-camera" data-action="profile-photo-options" aria-label="照片选项" aria-expanded={menuOpen} aria-controls="profilePhotoOptions" onClick={() => setMenuOpen(!menuOpen)}><UiIcon name="camera" /></button>
          ) : (
            <button type="button" className="profile-photo-camera" data-action="profile-photo-select" aria-label="添加照片" onClick={pick}><UiIcon name="camera" /></button>
          )}
        </div>
        {view.hasPhoto && (
          <div id="profilePhotoOptions" className="profile-photo-options profile-photo-options--with-remove" role="group" aria-label="照片操作" hidden={!menuOpen} ref={menu}>
            <button type="button" data-action="profile-photo-select" onClick={pick}><UiIcon name="camera" /><span>更换照片</span></button>
            <button type="button" data-action="profile-photo-remove" onClick={actions.removePhoto}><UiIcon name="trash-2" /><span>移除照片</span></button>
          </div>
        )}
        <input id="catPhotoInput" type="file" accept="image/*" className="visually-hidden" tabIndex={-1} aria-hidden="true" ref={input}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = ''; // 清空后才能再选同一张
            if (file) actions.choosePhoto(file);
          }} />
      </div>
    </section>
  );
}

function InsurancePhotos({ view, actions }: { view: EditorView; actions: ProfileActions }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="profile-field profile-field--full insurance-photos">
      <span>保险证 / 合同照片</span>
      <div className="insurance-photo-row">
        {view.insurancePhotos.map(photo => (
          <div key={photo.id} className="insurance-photo-tile" data-insurance-photo={photo.id}>
            {photo.url ? <img src={photo.url} alt="保险证 / 合同照片" /> : <span className="insurance-photo-loading" aria-hidden="true" />}
            <button type="button" className="insurance-photo-remove" data-action="insurance-photo-remove" data-id={photo.id} aria-label="移除这张照片" onClick={() => actions.removeInsurancePhoto(photo.id)}><LineIcon name="close" size={12} /></button>
          </div>
        ))}
        {view.canAddInsurancePhoto && (
          <button type="button" className="insurance-photo-add" data-action="insurance-photo-select" onClick={() => input.current!.click()}><span aria-hidden="true">+</span><span>添加照片</span></button>
        )}
      </div>
      <input id="insurancePhotoInput" type="file" accept="image/*" multiple className="visually-hidden" tabIndex={-1} aria-hidden="true" ref={input}
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = ''; // 清空后才能再选同一张
          actions.addInsurancePhotos(files);
        }} />
      <small>补偿对象、年度限额、不担保信息等细节，拍照或截图保存就好。</small>
    </div>
  );
}

export function Editor({ view, shell, actions }: { view: EditorView; shell: FormShell; actions: ProfileActions }) {
  const form = useRef<HTMLFormElement>(null);
  const initial = useRef(view.fields).current;
  const { values, sync, changed } = useFormValues(form, initial);
  const [photoMenu, setPhotoMenu] = useState(false);
  const [nameError, setNameError] = useState(false);
  const { creating } = view;
  const hasName = values.name.trim() !== '';
  const filled = (names: FieldName[]) => names.filter(name => (values[name] ?? '').trim()).length;
  const leave = (stay?: () => void) => actions.leaveForm(changed(), stay);

  if (nameError && hasName) setNameError(false);
  const showNameError = (input: HTMLInputElement) => {
    setNameError(true);
    input.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    input.focus({ preventScroll: true });
  };
  const text = (name: FieldName, label: string, maxLength: number, full = false, placeholder?: string) => (
    <label className={cx('profile-field', full && 'profile-field--full')}><span>{label}</span><input className="ios-input" name={name} maxLength={maxLength} placeholder={placeholder} defaultValue={initial[name]} /></label>
  );
  const date = (name: FieldName, label: string, max?: string) => {
    const sterilization = name === 'sterilizationDate';
    return (
      <label id={sterilization ? 'sterilizationDateField' : undefined} className={cx('profile-field profile-field--date', sterilization && values.sterilized !== 'true' && 'hidden-view')}>
        <span>{label}</span><DateControl name={name} value={values[name]} max={max} />
      </label>
    );
  };

  return (
    <div id="profileContent"
      onClick={event => {
        const button = (event.target as Element).closest<HTMLElement>('[data-action]');
        if (button?.dataset.action !== 'profile-photo-options') setPhotoMenu(false);
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        if (!photoMenu) { leave(); return; }
        setPhotoMenu(false);
        form.current!.querySelector<HTMLElement>('.profile-photo-camera')!.focus();
      }}>
      <FormPage className="profile-subpage profile-editor-page compact-editor fm-page" title={creating ? '创建猫咪档案' : '编辑资料'}
        subtitle={creating ? '只有名字是必填，其他可以慢慢补充' : '修改后点底部按钮保存'} shell={shell} onBack={leave}>
        <div className="profile-editor-card">
          <form id="catProfileForm" className="profile-editor-form compact-form" ref={form} onSubmit={event => { event.preventDefault(); actions.saveProfile(event.currentTarget); }}>
            <PhotoCard view={view} caption={!creating ? '' : hasName ? values.name : '给它起个名字'} actions={actions} menuOpen={photoMenu} setMenuOpen={setPhotoMenu} />
            <section className="profile-editor-section profile-editor-basic-card compact-card fm-card" aria-labelledby="profileBasicTitle">
              <h4 id="profileBasicTitle"><span className="fm-gic"><LineIcon name="cat" /></span><span>基本资料</span></h4>
              <div className="profile-form-grid">
                <label className="profile-field profile-field--name">
                  <span>{'名字 '}<b>*</b></span>
                  <input className="ios-input" name="name" required maxLength={40} defaultValue={initial.name} placeholder="例如：团子"
                    aria-invalid={nameError || undefined} aria-describedby={nameError ? 'profileNameError' : undefined}
                    onInvalid={event => { event.preventDefault(); showNameError(event.currentTarget); }}
                    onKeyDown={event => {
                      if (event.key !== 'Enter' || event.currentTarget.value.trim()) return;
                      event.preventDefault();
                      showNameError(event.currentTarget);
                    }} />
                  <small id="profileNameError" className="profile-field-error" hidden={!nameError}>请填写猫咪名字</small>
                </label>
                <label className="profile-field"><span>罗马字</span><input className="ios-input" name="pinyin" defaultValue={initial.pinyin} placeholder="例如：TUANZI" readOnly /></label>
                {text('breed', '品种', 60)}
                {text('coatColor', '毛色', 60)}
                <div className="profile-segment-pair">
                  <Segment name="sex" label="性别" value={values.sex} initial={initial.sex} options={[['male', '公猫'], ['female', '母猫']]} legacy={[['unknown', '未知']]} onChange={sync} />
                  <Segment name="sterilized" label="绝育状态" value={values.sterilized} initial={initial.sterilized} options={[['false', '未绝育'], ['true', '已绝育']]} onChange={sync} />
                </div>
                {date('birthDate', '出生日期', view.today)}
                {date('arrivalDate', '到家日期', view.today)}
                {date('sterilizationDate', '绝育日期', view.today)}
              </div>
            </section>
            <section className="profile-editor-additional-card profile-editor-more-card compact-card fm-card" aria-label="更多资料">
              <Disclosure className="profile-more-editor" title="更多资料" hint="芯片号码 · 过敏与慢性病 · 备注" icon={<LineIcon name="paw" />} filled={filled(moreFields)}>
                {text('chipNumber', '芯片号码', 80, true)}
                <label className="profile-field profile-field--full"><span>过敏与慢性病</span><textarea className="ios-input" name="allergies" rows={3} maxLength={500} defaultValue={initial.allergies} /></label>
                <NoteField name="notes" value={initial.notes} max={1000} placeholder="例如：性格、喜好、要留意的事" />
              </Disclosure>
            </section>
            <section className="profile-editor-additional-card profile-editor-insurance-card compact-card fm-card" aria-label="保险资料">
              <Disclosure className="profile-insurance-editor" title="保险资料" hint="保险公司 · 赔付比例 · 证券编号 · 保险期间" icon={<UiIcon name="lock" />} filled={filled(insuranceFields)}>
                <div className="profile-insurance-pair profile-field--full">
                  {text('insuranceCompany', '保险公司', 100)}
                  <label className="profile-field">
                    <span>赔付比例</span>
                    <span className="field-box"><input className="ios-input" name="insurancePercent" type="number" min="0" max="100" step="0.1" inputMode="decimal" defaultValue={initial.insurancePercent} /><span aria-hidden="true">%</span></span>
                  </label>
                </div>
                {text('insuranceProduct', '保险产品', 120, true, '例如：70% 补偿计划')}
                {text('insuranceContractNumber', '证券编号', 120, true)}
                {date('insuranceStartDate', '保险开始日')}
                {date('insuranceEndDate', '保险结束日')}
                <InsurancePhotos view={view} actions={actions} />
                <p className="profile-field--full">实际赔付以保险合同及审核结果为准。</p>
              </Disclosure>
            </section>
            {creating ? <p className="profile-form-hint">只有名字是必填项，其他资料可以慢慢补充。</p>
              : <DeleteRow action="profile-delete" title="删除猫咪档案" note="体重和就医记录会一起删除" onClick={actions.deleteProfile} />}
            <div className="profile-form-actions compact-footer fm-bar">
              <button type="submit" className="ios-btn ios-btn-primary profile-save-button" disabled={creating && !hasName}>{creating ? '保存档案' : '保存'}</button>
            </div>
          </form>
        </div>
      </FormPage>
    </div>
  );
}
