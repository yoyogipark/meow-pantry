// 改完离开（或按完成）才提交的数字框。提交后显示保存的值；输入无效时退回原值。

import { useLayoutEffect, useRef } from 'react';

/** 外层按位数变宽，至少留两位。 */
const fit = (field: HTMLInputElement) => field.parentElement!.style.setProperty('--digits', String(Math.max(2, field.value.length)));

export function CommitInput({ saved, onCommit, ...attributes }: {
  saved: number;
  /** 返回要显示的值。 */
  onCommit(text: string): string;
  id: string;
  'data-daily-feed': string;
  'aria-describedby': string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;

  // React 的 onChange 每输入一个字都会触发；这里要的是浏览器原生的 change（离开时才触发）。
  useLayoutEffect(() => {
    const field = input.current!;
    const changed = () => { field.value = commit.current(field.value); fit(field); }, typed = () => fit(field);
    field.addEventListener('change', changed);
    field.addEventListener('input', typed);
    return () => { field.removeEventListener('change', changed); field.removeEventListener('input', typed); };
  }, []);

  // 正在输入时不覆盖用户打的字。
  useLayoutEffect(() => {
    const field = input.current!;
    if (field !== document.activeElement && field.value !== String(saved)) field.value = String(saved);
    fit(field);
  });

  return <input {...attributes} ref={input} className="ios-input" type="text" inputMode="numeric" pattern="[0-9]+" autoComplete="off" />;
}
