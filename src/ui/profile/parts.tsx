// 档案各页共用的小部件。

import { useRef, useState, useLayoutEffect, type FormEventHandler, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { cx } from '../cx';
import { UiIcon } from '../components/UiIcon';
import { catOutline } from './catOutline';
import { LineIcon } from './LineIcon';
import type { FormShell } from './types';

/** 吊牌卡右边、拿着小本子的猫。 */
export const notebook = (
  <>
    <path d="M37 57h26v12H37z" fill="#F9E5CA" stroke="#C99569" strokeWidth="1.3" />
    <path d="M42 61h16m-16 4h11" stroke="#C99569" strokeWidth="1.2" strokeLinecap="round" />
  </>
);
export function HeroCat() {
  return (
    <span className="page-hero-cat" aria-hidden="true">
      <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg"><use href="#header-cat-face" />{notebook}<use href="#header-cat-paws" /></svg>
    </span>
  );
}

export function CatPhoto({ url }: { url: string }) {
  if (url) return <img src={url} alt="猫咪照片" />;
  return (
    <span className="profile-photo-placeholder" aria-hidden="true">
      <svg viewBox="0 0 80 80" dangerouslySetInnerHTML={{ __html: catOutline.face + catOutline.whiskers }} />
    </span>
  );
}

/** 冰箱贴卡片上的胶带和图钉。 */
export function CardPin({ tone }: { tone: 'blue' | 'green' }) {
  return (
    <>
      <span className={'fh-tape fh-tape--' + tone} aria-hidden="true" /><span className={'fh-pin fh-pin--' + tone} aria-hidden="true" />
    </>
  );
}

/** 护照卡片和就医历史的装订孔、页边线。 */
export function PaperHoles({ count }: { count: number }) {
  return (
    <>
      <span className="cp-holes" aria-hidden="true">{Array.from({ length: count }, (_, hole) => <span key={hole} />)}</span><span className="cp-margin" aria-hidden="true" />
    </>
  );
}

/** 左上角的返回，以及下面的吊牌标题。 */
export function BackPill({ label, action, className, onClick, ref }:
  { label: string; action: string; className: string; onClick(): void; ref?: RefObject<HTMLButtonElement | null> }) {
  return (
    <div className="form-page-bar">
      <button type="button" className={cx('back-pill', className)} data-action={action} aria-label={label} onClick={onClick} ref={ref}>
        <LineIcon name="chevron-left" /><span>{label}</span>
      </button>
    </div>
  );
}

/** 整页表单：返回、吊牌标题，标题滚出屏幕后显示悬浮的圆形返回（DESIGN-SYSTEM.md §21、§22）。action 是吊牌右侧的按钮。 */
export function FormPage({ title, subtitle, shell, onBack, backAction = 'profile-back', floatBack = true, action, className, children }: {
  title: string; subtitle: string; shell: FormShell; onBack(stay?: () => void): void; backAction?: string; floatBack?: boolean; action?: ReactNode; className: string; children: ReactNode;
}) {
  const back = useRef<HTMLButtonElement>(null), tag = useRef<HTMLElement>(null), float = useRef<HTMLButtonElement>(null);
  const latestBack = useRef(onBack);
  latestBack.current = onBack;
  useLayoutEffect(() => {
    shell.enterPage(stay => latestBack.current(stay));
    if (!float.current) return;
    const observer = shell.mountFloatBack({ button: float.current, tag: tag.current!, anchor: back.current!, onBack: () => latestBack.current() });
    return () => observer?.disconnect();
  }, []);
  return (
    <>
      <div className={className}>
        <BackPill label="返回档案" action={backAction} className={backAction === 'profile-back' ? 'profile-back' : ''} onClick={() => onBack()} ref={back} />
        <header className="page-header page-hero-card page-hero-header hang-tag form-hang-tag" ref={tag}>
          <div className="page-header__copy page-hero-copy">
            <h3 className="page-title" id="profileFormTitle">{title}</h3><p className="daily-support">{subtitle}</p>
          </div>
          <HeroCat />
          {action && <div className="page-header__actions">{action}</div>}
        </header>
        {children}
      </div>
      {floatBack && (
        <button type="button" className="form-float-back" aria-label="返回档案" aria-hidden="true" tabIndex={-1} ref={float}>
          <LineIcon name="chevron-left" size={20} />
        </button>
      )}
    </>
  );
}

/** 日期框：显示的是统一样式的文字，点到的是系统的日期选择。value 是当前值，只用来显示。 */
export function DateControl({ name, value, max, required, invalid, describedBy, onInvalid }: {
  name: string; value: string; max?: string; required?: boolean; invalid?: boolean; describedBy?: string; onInvalid?: FormEventHandler<HTMLInputElement>;
}) {
  const initial = useRef(value).current;
  return (
    <span className={cx('profile-date-control ios-date-wrap', !value && 'is-empty')}>
      <span className={cx('ios-date-display', !value && 'is-placeholder')} aria-hidden="true">{value || '选择日期'}</span>
      <svg className="profile-date-icon" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.75"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><use href="#stock-calendar-icon" /></svg>
      <input className="profile-native-date" name={name} type="date" max={max} required={required} defaultValue={initial}
        aria-invalid={invalid} aria-describedby={describedBy} onInvalid={onInvalid} />
    </span>
  );
}

/** 备注框（DESIGN-SYSTEM.md §10）。点开、收起和字数由 js/modal.js 的 UI.bindNoteFields 统一处理。 */
export function NoteField({ name, value, max, placeholder }: { name: string; value: string; max?: number; placeholder: string }) {
  const initial = useRef(value).current;
  return (
    <div className={'note-field ' + (initial.trim() ? 'is-filled' : 'is-empty')} data-note-field="">
      <button type="button" className="note-field-add" data-note-add=""><span aria-hidden="true">+</span>添加备注</button>
      <div className="note-field-head"><span>备注</span><button type="button" className="note-field-done" data-note-done="">完成</button></div>
      <div className="note-field-box">
        <textarea className="note-field-input" name={name} rows={1} aria-label="备注" maxLength={max} placeholder={placeholder} defaultValue={initial} />
        <span className="note-field-count" data-note-count="" />
        <button type="button" className="note-field-edit" data-note-edit="" aria-label="编辑备注"><UiIcon name="pencil" /></button>
      </div>
    </div>
  );
}

export function DeleteRow({ action, id, title, note, onClick }: { action: string; id?: string; title: string; note: string; onClick(): void }) {
  return (
    <button type="button" className="delete-row" data-action={action} data-id={id} onClick={onClick}>
      <span className="icon-tile icon-tile--danger" aria-hidden="true"><UiIcon name="trash-2" size={20} /></span>
      <span className="delete-row-copy"><strong>{title}</strong><small>{note}</small></span>
      <UiIcon name="chevron-right" />
    </button>
  );
}

const formEntries = (form: HTMLFormElement) => Array.from(new FormData(form));
/** 有没有改动只看内容；文件选择框不算。 */
const snapshot = (form: HTMLFormElement) => JSON.stringify(formEntries(form));

/**
 * 表单内容以输入框本身为准，这里只取一份用来显示（名字、日期、已填几项等）。
 * 监听浏览器自己的事件：自动填入和系统日期选择也能收到。changed() 告诉你和打开时相比有没有改动。
 */
export function useFormValues<T extends object>(form: RefObject<HTMLFormElement | null>, initial: T): { values: T; sync(): void; changed(): boolean } {
  const [values, setValues] = useState(initial);
  const opened = useRef('');
  const read = () => Object.fromEntries(formEntries(form.current!)) as T;
  const sync = () => flushSync(() => setValues(read()));
  useLayoutEffect(() => {
    const element = form.current!;
    opened.current = snapshot(element);
    setValues(read()); // 旧数据里下拉框没有的值，以实际选中的为准
    element.addEventListener('input', sync);
    element.addEventListener('change', sync);
    return () => {
      element.removeEventListener('input', sync);
      element.removeEventListener('change', sync);
    };
  }, []);
  return { values, sync, changed: () => snapshot(form.current!) !== opened.current };
}
