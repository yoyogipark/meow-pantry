// 库存用的小猫头，全应用只有这一个：平头、尖耳朵、圆下巴、粉色腮红（DESIGN-SYSTEM.md §17）。

import type { ReactNode } from 'react';

export type CatMood = 'sad' | 'normal' | 'happy' | 'smile' | 'closed';

const smile = <path d="M8.5 13q2-3 4 0m7 0q2-3 4 0m-9.5 3q2 2 4 0" />;
const features: Record<CatMood, ReactNode> = {
  normal: <><circle cx="10.5" cy="12.5" r="1.25" fill="currentColor" /><circle cx="21.5" cy="12.5" r="1.25" fill="currentColor" /><ellipse cx="16" cy="17.5" rx="1.2" ry="1.7" fill="currentColor" stroke="none" /></>,
  happy: smile,
  smile,
  closed: <path d="M8.5 12.5q2 2 4 0m7 0q2 2 4 0m-9.5 4q2 1.5 4 0" />,
  // 眉头内侧抬高（担心，不是生气），右眼下一滴眼泪
  sad: (
    <>
      <path d="M8.6 10.4 L12 9.5 M23.4 10.4 L20 9.5" strokeWidth="1.1" />
      <circle cx="10.5" cy="12.6" r="1.25" fill="currentColor" stroke="none" /><circle cx="21.5" cy="12.6" r="1.25" fill="currentColor" stroke="none" />
      <path d="M14.1 17.8 q1.9-1.4 3.8 0" strokeWidth="1.2" />
      <path className="cat-face-tear" d="M21.6 14.4 q.95 1.5 0 2.2 q-.95-.7 0-2.2z" stroke="none" />
    </>
  )
};

/** kind 决定颜色：在库、开封、已用。 */
export function CatFace({ kind, mood }: { kind: 'stock' | 'open' | 'used'; mood: CatMood }) {
  return (
    <svg className={`cat-stock-icon cat-face--${kind} cat-face--${mood}`} aria-hidden="true" viewBox="0 0 32 24" width="32" height="24">
      <path className="cat-stock-face" d="M3 1l7 4.5h12L29 1l2 14c.5 5-5 8-15 8S.5 20 1 15z" />
      <g fill="#EBC0B3" opacity=".8"><ellipse cx="6" cy="17" rx="2.3" ry="1.1" /><ellipse cx="26" cy="17" rx="2.3" ry="1.1" /></g>
      <g className="cat-stock-expression" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">{features[mood]}</g>
    </svg>
  );
}
