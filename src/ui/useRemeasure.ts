// 有些内容要按实际宽度决定怎么显示。组件用 useRemeasure 登记自己的测量函数；
// 宽度可能变化时（窗口缩放、页面从隐藏变为显示、字体载入），调用 remeasureAll 全部重量一次。

import { useLayoutEffect, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';

const measures = new Set<() => void>();

export function remeasureAll(): void {
  flushSync(() => measures.forEach(measure => measure()));
}

export function useRemeasure(measure: () => void): void {
  const latest = useRef(measure);
  latest.current = measure;
  useLayoutEffect(() => {
    const run = () => latest.current();
    measures.add(run);
    return () => { measures.delete(run); };
  }, []);
}

/** 这个元素的大小变化时重新测量。 */
export function useRemeasureOnResize(element: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(remeasureAll);
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, [element]);
}
