import { useLayoutEffect, useRef, type RefObject } from 'react';

/** 监听浏览器自己的 input / change 事件：自动填入、系统日期选择也能收到。 */
export function useFieldEvent<Type extends HTMLElement>(element: RefObject<Type | null>, types: ('input' | 'change')[], run: (field: HTMLInputElement) => void): void {
  const latest = useRef(run);
  latest.current = run;
  useLayoutEffect(() => {
    const target = element.current!, listen = (event: Event) => latest.current(event.target as HTMLInputElement);
    types.forEach(type => target.addEventListener(type, listen));
    return () => types.forEach(type => target.removeEventListener(type, listen));
  }, []);
}
