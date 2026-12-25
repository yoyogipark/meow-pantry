// 记录、编辑就医的整页表单（docs/design/profile.md §24）。内容以输入框为准，这里只算显示需要的部分。

import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { claimStatuses, expensesDiffer, expenseTotal, recoveryStatuses, visitTypeLabel, visitTypes, visitTypeValue } from '../../core/medical';
import { UiIcon } from '../components/UiIcon';
import { LineIcon } from '../profile/LineIcon';
import { DateControl, DeleteRow, FormPage, NoteField, useFormValues } from '../profile/parts';
import type { FormShell } from '../profile/types';
import { PhotoGrid } from './PhotoGrid';
import type { MedicalActions, MedicalEditorView, MedicalFields, Money } from './types';

type Name = keyof MedicalFields;

/** 多行文字默认一行高，按内容变高；收起的卡片里量不到，展开时再量。 */
function growTextareas(container: ParentNode): void {
  container.querySelectorAll('textarea').forEach(textarea => {
    textarea.style.height = 'auto';
    if (textarea.scrollHeight) textarea.style.height = textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight + 'px';
  });
}

/** 表单里各字段共用的内容，免得每个字段都传一遍。 */
interface FormContext { values: MedicalFields; initial: MedicalFields; money: Money; errors: Partial<Record<Name, string>>; onInvalid(event: React.FormEvent<HTMLInputElement | HTMLSelectElement>): void }
const Form = createContext<FormContext>(null!);

function Field({ name, label, required, hidden, children }: { name: Name; label: string; required?: boolean; hidden?: boolean; children: ReactNode }) {
  const { values, errors } = useContext(Form);
  const error = !values[name] && errors[name];
  return (
    <label className="profile-field medical-field" hidden={hidden}>
      <span>{required ? label + ' ' : label}{required && <b>*</b>}</span>
      {children}
      {required && <span className="medical-field-error" id={'medical-error-' + name} hidden={!error}>{error}</span>}
    </label>
  );
}

function useInputProps(name: Name, required?: boolean) {
  const { values, initial, errors, onInvalid } = useContext(Form);
  const invalid = Boolean(!values[name] && errors[name]);
  return {
    name, required, defaultValue: initial[name], onInvalid: required ? onInvalid : undefined,
    'aria-invalid': invalid || undefined, 'aria-describedby': invalid ? 'medical-error-' + name : undefined
  };
}

interface TextProps { name: Name; label: string; hint: string; required?: boolean; hidden?: boolean }
function Text({ list, ...field }: TextProps & { list?: string }) {
  return <Field {...field}><input className="ios-input" type="text" list={list} placeholder={field.hint} {...useInputProps(field.name, field.required)} /></Field>;
}
function LongText(field: TextProps) {
  return <Field {...field}><textarea className="ios-input" rows={1} placeholder={field.hint} name={field.name} defaultValue={useContext(Form).initial[field.name]} /></Field>;
}
function DateField(field: Omit<TextProps, 'hint'>) {
  const { values } = useContext(Form);
  const { onInvalid, ...props } = useInputProps(field.name, field.required);
  return <Field {...field}><DateControl name={field.name} value={values[field.name] ?? ''} required={field.required} onInvalid={onInvalid} invalid={props['aria-invalid']} describedBy={props['aria-describedby']} /></Field>;
}
function Select({ options, ...field }: Omit<TextProps, 'hint'> & { options: ReactNode }) {
  return <Field {...field}><span className="medical-select"><select className="ios-input" {...useInputProps(field.name, field.required)}>{options}</select></span></Field>;
}
const plainOptions = (values: string[]) => values.map(value => <option key={value} value={value}>{value}</option>);

/** 金额框：左边货币符号，点进去时去掉千分位，离开时加上。 */
function MoneyInput({ name, value, hint, readOnly, onInput }: { name: string; value: string; hint: string; readOnly?: boolean; onInput?(): void }) {
  const { money, values } = useContext(Form);
  return (
    <span className="field-box medical-affix has-prefix">
      <span className="medical-affix-text" data-currency-symbol="" aria-hidden="true">{money.symbol(values.currency)}</span>
      <input className="ios-input medical-affix-input" name={name} placeholder={hint} type="text" inputMode="decimal" autoComplete="off" defaultValue={value} readOnly={readOnly} onInput={onInput}
        onFocus={event => {
          const input = event.currentTarget;
          if (!input.readOnly && input.value.includes(',')) input.value = input.value.replace(/,/g, '');
        }}
        onBlur={event => {
          const formatted = money.plain(event.currentTarget.value);
          if (formatted) event.currentTarget.value = formatted;
        }} />
    </span>
  );
}

interface GroupProps { id: string; title: string; hint: string; icon: ComponentProps<typeof LineIcon>['name']; open: boolean; filled: number; summary: string[]; children: ReactNode }
function Group({ id, title, hint, icon, open, filled, summary, children }: GroupProps) {
  const initiallyOpen = useRef(open).current;
  return (
    <details className="medical-group profile-editor-disclosure compact-card fm-card" data-medical-group={id} open={initiallyOpen}
      onToggle={event => { if (event.currentTarget.open) growTextareas(event.currentTarget); }}>
      {id === 'basic' && <span className="fm-tape fm-tape--apricot" aria-hidden="true" />}
      <summary>
        <span className="medical-group-title">
          <span className="fm-gic"><LineIcon name={icon} size={17} /></span>
          <span className="disclosure-copy"><span>{title}</span><small className="disclosure-hint medical-group-summary" data-medical-summary={id}>{summary.filter(Boolean).join(' · ') || hint}</small></span>
        </span>
        <span className="medical-group-end">
          <span className="medical-group-count disclosure-pill" data-medical-count={id}>{filled ? '已填 ' + filled + ' 项' : '未填写'}</span>
          <span className="medical-group-arrow" aria-hidden="true"><LineIcon name="chevron-down" size={16} /></span>
        </span>
      </summary>
      <div className="profile-editor-disclosure-content">{children}</div>
    </details>
  );
}

/** 检查项目、检查结果、医嘱：没填时只是一个小按钮，点了才出现输入框。 */
const optionalFields: [Name, string, string][] = [
  ['examItems', '检查项目', '例如：皮肤镜检'], ['examResults', '检查结果', '例如：发现球菌，细菌感染'], ['advice', '医嘱', '例如：每天消毒两次']
];
function OptionalFields() {
  const { initial } = useContext(Form);
  const [shown, setShown] = useState(() => new Set(optionalFields.map(([name]) => name).filter(name => initial[name])));
  const container = useRef<HTMLDivElement>(null);
  const reveal = (name: Name) => {
    flushSync(() => setShown(new Set([...shown, name])));
    const textarea = container.current!.parentElement!.querySelector<HTMLTextAreaElement>(`textarea[name="${name}"]`)!;
    growTextareas(textarea.parentElement!);
    textarea.focus();
  };
  return (
    <>
      {optionalFields.map(([name, label, hint]) => <div key={name} className="medical-optional" data-medical-optional={name} hidden={!shown.has(name)}><LongText name={name} label={label} hint={hint} /></div>)}
      <div className="medical-capsules" ref={container}>
        {optionalFields.map(([name, label]) => <button key={name} type="button" className="medical-capsule" data-action="medical-reveal" data-field={name} hidden={shown.has(name)} onClick={() => reveal(name)}>{'＋ ' + label}</button>)}
      </div>
    </>
  );
}

function PhotoPicker({ view, actions }: { view: MedicalEditorView; actions: MedicalActions }) {
  const original = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="medical-attachment-grid">
        <PhotoGrid photos={view.photos} className="medical-attachment-grid-list" onView={actions.viewPhoto} onRemove={actions.removePhoto} />
        <label className="medical-attachment-picker">
          <LineIcon name="plus" size={20} /><span>添加</span>
          <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif" data-medical-file="photo" aria-label="添加就医照片"
            onChange={event => {
              const files = Array.from(event.currentTarget.files ?? []), keepOriginal = original.current!.checked;
              event.currentTarget.value = ''; // 清空后才能再选同一张
              original.current!.checked = false;
              if (files.length) actions.addPhotos(files, keepOriginal);
            }} />
        </label>
      </div>
      <div className="fm-orig-row">
        <label className="medical-attachment-original"><input type="checkbox" className="confirm-extra-check" data-medical-original="" ref={original} />{' 保留原图 '}<span>（含位置信息）</span></label>
        <p className="medical-attachment-hint">默认压缩 · 上限 100 MB</p>
      </div>
      <p className="medical-note" data-medical-attachment-progress="" role="status">{view.photoProgress}</p>
    </>
  );
}

export function MedicalEditor({ view, money, shell, actions }: { view: MedicalEditorView; money: Money; shell: FormShell; actions: MedicalActions }) {
  const form = useRef<HTMLFormElement>(null);
  const initial = useRef(view.fields).current;
  const { values, sync, changed } = useFormValues(form, initial);
  const [errors, setErrors] = useState<FormContext['errors']>({});
  const nextExpense = useRef(view.expenses.length);
  const [expenses, setExpenses] = useState(() => view.expenses.map((expense, key) => ({ ...expense, key })));
  const leave = (stay?: () => void) => actions.leaveEditor(changed(), stay);
  useLayoutEffect(() => growTextareas(form.current!), []);

  // ---- 费用明细：有明细时总费用由明细相加，不能直接改 ----
  const amounts = () => Array.from(form.current?.querySelectorAll<HTMLInputElement>('[name=expenseAmount]') ?? [], input => positive(money.parse(input.value)));
  const addUp = () => {
    const total = expenseTotal(amounts());
    form.current!.querySelector<HTMLInputElement>('[name=totalCost]')!.value = total === null ? '' : money.plain(total);
    sync();
  };
  const changeExpenses = (next: typeof expenses) => { flushSync(() => setExpenses(next)); addUp(); };

  const claim = values.insuranceStatus;
  const claimed = claim !== '未申请', paid = claim === '已到账';
  const total = money.withSymbol(values.totalCost ?? '', values.currency);
  const followUp = values.followUpDate;
  const recovering = values.recoveryStatus !== '不适用' ? values.recoveryStatus : '';
  const count = (...entries: unknown[]) => entries.filter(entry => typeof entry === 'string' ? entry.trim() : entry).length;
  const firstLine = (text: string) => (text ?? '').trim().split('\n')[0]!;
  const text = (value: string | undefined) => (value ?? '').trim();
  // 进入页面时展开「基本信息」和还没填的卡片
  const was = initial;

  const onInvalid: FormContext['onInvalid'] = event => {
    event.preventDefault();
    const control = event.currentTarget;
    const problem = control.validity.valueMissing ? '请填写' + { visitDate: '就诊日期', visitType: '就诊类型', title: '就诊原因' }[control.name as 'title'] : control.validationMessage;
    control.closest('details')!.open = true;
    flushSync(() => setErrors(current => ({ ...current, [control.name]: problem })));
    const first = Array.from(control.form!.elements as HTMLCollectionOf<HTMLInputElement>).find(element => element.willValidate && !element.validity.valid);
    if (first !== control) return;
    control.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    control.focus({ preventScroll: true });
  };

  return (
    <div id="profileContent"
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        leave();
      }}>
      <FormPage className="profile-subpage medical-page medical-editor compact-editor fm-page" title={view.creating ? '记录就医' : '编辑就医'}
        subtitle={view.subtitle || (view.creating ? '先填基本信息，其余按需展开' : '修改后点底部按钮保存')} shell={shell} backAction={view.creating ? 'medical-back-history' : 'medical-back-detail'} onBack={leave}>
        <Form value={{ values, initial, money, errors, onInvalid }}>
          <form id="medicalForm" className="compact-form fm-form" ref={form}
            onSubmit={event => { event.preventDefault(); actions.save(event.currentTarget); }}
            onInput={event => { if (event.target instanceof event.currentTarget.ownerDocument.defaultView!.HTMLTextAreaElement) growTextareas(event.target.parentElement!); }}>
            <Group id="basic" title="基本信息" hint="日期 · 类型 · 医院 · 原因" icon="file" open filled={count(values.visitDate, values.visitType, values.hospital, values.title, values.reason)}
              summary={[text(values.visitDate), visitTypeLabel(values.visitType), text(values.hospital) || text(values.title)]}>
              <div className="medical-grid">
                <DateField name="visitDate" label="就诊日期" required />
                <Select name="visitType" label="就诊类型" required options={<>
                  <option value="" disabled hidden>请选择</option>
                  {visitTypes.map(label => <option key={label} value={visitTypeValue(label, was.visitType)}>{label}</option>)}
                </>} />
              </div>
              <Text name="hospital" label="就诊医院" hint="例如：○○动物医院" list="medicalHospitals" />
              <datalist id="medicalHospitals">{view.hospitals.map(name => <option key={name} value={name} />)}</datalist>
              <Text name="title" label="就诊原因" hint="例如：脚趾发红" required />
              <LongText name="reason" label="详细说明" hint="例如：左前脚第二趾，舔了两天" />
              {view.allergies && <p className="medical-note">{'档案过敏与慢性病：' + view.allergies}</p>}
            </Group>
            <Group id="exam" title="检查与治疗" hint="诊断 · 治疗 · 体重 · 处方" icon="heart" open={!count(was.diagnosis, was.treatment, was.weightKg, was.prescriptions, was.examItems, was.examResults, was.advice)}
              filled={count(values.diagnosis, values.treatment, values.weightKg, values.prescriptions, values.examItems, values.examResults, values.advice)}
              summary={[firstLine(values.diagnosis), firstLine(values.treatment), text(values.weightKg) && text(values.weightKg) + 'kg']}>
              <div className="medical-grid">
                <LongText name="diagnosis" label="诊断" hint="例如：趾间炎" />
                <Field name="weightKg" label="体重">
                  <span className="field-box medical-affix has-suffix">
                    <input className="ios-input medical-affix-input" name="weightKg" placeholder="例如：5.6" type="text" inputMode="decimal" autoComplete="off" defaultValue={initial.weightKg} /><span className="medical-affix-text" aria-hidden="true">kg</span>
                  </span>
                </Field>
              </div>
              <LongText name="treatment" label="治疗" hint="例如：消毒、戴伊丽莎白圈" />
              <LongText name="prescriptions" label="处方" hint="药名、用量、天数" />
              <OptionalFields />
            </Group>
            <Group id="fee" title="费用与理赔" hint="总费用 · 费用明细 · 保险理赔" icon="coin"
              open={!count(was.totalCost, view.expenses.length, was.insuranceStatus !== '未申请', was.claimDate, was.claimNumber, was.paidAmount, was.paidDate)}
              filled={count(values.totalCost, claimed, values.claimDate, values.claimNumber, values.paidAmount, values.paidDate, expenses.length)}
              summary={[total, claimed ? '理赔' + claim : total && '未申请理赔']}>
              <div className="medical-grid">
                <Select name="currency" label="币种" options={plainOptions(['JPY', 'CNY'])} />
                <Field name="totalCost" label="总费用"><MoneyInput name="totalCost" value={initial.totalCost} hint="例如：7,315" readOnly={expenses.length > 0} /></Field>
              </div>
              <div id="medicalExpenses">
                {expenses.map(expense => (
                  <div key={expense.key} className="medical-expense">
                    <label className="profile-field medical-field"><span>费用项目</span><input className="ios-input" name="expenseName" placeholder="例如：检查费" type="text" defaultValue={expense.name} /></label>
                    <label className="profile-field medical-field"><span>金额</span><MoneyInput name="expenseAmount" value={expense.amount} hint="0" onInput={addUp} /></label>
                    <button type="button" className="medical-expense-remove" data-action="medical-expense-remove" aria-label="删除费用项目" onClick={() => changeExpenses(expenses.filter(other => other !== expense))}><UiIcon name="trash-2" /></button>
                  </div>
                ))}
              </div>
              <p id="medicalExpenseWarning" className="medical-expense-warning" role="status" hidden={!expensesDiffer(positive(money.parse(values.totalCost ?? '')), amounts())}>费用明细合计与总费用不一致，可核对后继续保存。</p>
              <div><button type="button" className="ios-btn ios-btn-tint ios-btn-s" data-action="medical-expense-add" onClick={() => changeExpenses([...expenses, { name: '', amount: '', key: nextExpense.current++ }])}>＋ 费用明细</button></div>
              <hr className="medical-divider" />
              <div className="medical-grid">
                <Select name="insuranceStatus" label="理赔状态" options={plainOptions(claimStatuses)} />
                <DateField name="claimDate" label="申请日期" hidden={!claimed} />
              </div>
              <p id="medicalClaimDateWarning" className="medical-field-warning" role="status" hidden={!(values.visitDate && values.claimDate && values.claimDate < values.visitDate)}>理赔申请日期早于就诊日期，请核对（仍可保存）。</p>
              <Text name="claimNumber" label="理赔编号" hint="例如：保险公司给的受理号" hidden={!claimed} />
              <div className="medical-grid" hidden={!paid}>
                <Field name="paidAmount" label="赔付金额"><MoneyInput name="paidAmount" value={initial.paidAmount} hint="例如：5,120" /></Field>
                <DateField name="paidDate" label="到账日期" />
              </div>
              <p className="medical-field-hint" data-claim-hint="" hidden={paid}>选「已到账」后会出现赔付金额和到账日期</p>
            </Group>
            <Group id="photos" title="照片与单据" hint="病历、发票、检查报告" icon="camera" open={!view.photos.count} filled={view.photos.count} summary={[view.photos.count ? view.photos.count + ' 张' : '']}>
              <PhotoPicker view={view} actions={actions} />
            </Group>
            <Group id="followup" title="复诊与康复" hint="康复状态 · 复诊日期 · 提醒" icon="calendar" open={!count(was.recoveryStatus !== '不适用', was.followUpDate, was.reminderCompleted, was.notes)}
              filled={count(recovering, followUp, followUp && values.reminderDays, values.reminderCompleted, values.notes)} summary={[followUp && '复诊 ' + followUp, recovering]}>
              <div className="medical-grid">
                <Select name="recoveryStatus" label="康复状态" options={plainOptions(recoveryStatuses)} />
                <DateField name="followUpDate" label="复诊日期" />
              </div>
              <div className="medical-followup-extra" hidden={!followUp}>
                <div className="medical-grid">
                  <Select name="reminderDays" label="应用内提醒" options={[['', '不提醒'], ['0', '当天'], ['1', '提前 1 天'], ['3', '提前 3 天'], ['7', '提前 7 天']].map(([value, label]) => <option key={value} value={value}>{label}</option>)} />
                  <label className="medical-checkbox"><input type="checkbox" role="switch" name="reminderCompleted" defaultChecked={Boolean(initial.reminderCompleted)} />{' 已完成复诊'}</label>
                </div>
                <p className="medical-reminder-note">应用内提醒仅在 App 内显示，不发送系统通知。</p>
              </div>
              <p className="medical-field-hint" data-followup-hint="" hidden={Boolean(followUp)}>填了复诊日期后，可以设置提醒</p>
              <NoteField name="notes" value={initial.notes} placeholder="例如：恢复情况、医生建议" />
            </Group>
            {!view.creating && <DeleteRow action="medical-delete" title="删除这条就医记录" note="照片和单据会一起删除" onClick={actions.remove} />}
            <div className="medical-save-bar compact-footer fm-bar"><button type="submit" className="ios-btn ios-btn-primary medical-save">保存就医</button></div>
          </form>
        </Form>
      </FormPage>
    </div>
  );
}

const positive = (value: number | null) => value !== null && value >= 0 ? value : null;
