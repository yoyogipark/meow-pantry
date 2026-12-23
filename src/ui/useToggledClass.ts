import { useLayoutEffect, type RefObject } from 'react';

/** 外部代码（渐隐效果）也在改这个元素的类名，所以只加减自己的，不整个替换。 */
export function useToggledClass(element: RefObject<HTMLElement | null>, name: string, on: boolean): void {
  useLayoutEffect(() => { element.current!.classList.toggle(name, on); }, [on]);
}
