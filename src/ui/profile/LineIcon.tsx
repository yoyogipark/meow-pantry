// 档案页的线条图标（24×24，线宽 1.75）。

import type { ReactNode } from 'react';

const paw = (
  <>
    <ellipse cx="6.8" cy="8" rx="2" ry="2.7" transform="rotate(-25 6.8 8)" /><ellipse cx="12" cy="5.7" rx="2" ry="2.7" />
    <ellipse cx="17.2" cy="8" rx="2" ry="2.7" transform="rotate(25 17.2 8)" />
    <path d="M12 10.5c-2.9 0-3.2 2.1-5.3 3.8-2.1 1.8-1.3 5.2 1.5 5.2 1.4 0 2.2-.6 3.8-.6s2.4.6 3.8.6c2.8 0 3.6-3.4 1.5-5.2-2.1-1.7-2.4-3.8-5.3-3.8Z" />
  </>
);
const shapes = {
  paw,
  'gender-male': <><path d="M16 3h5v5" /><path d="m21 3-6.75 6.75" /><circle cx="10" cy="14" r="6" /></>,
  'gender-female': <><path d="M12 15v7" /><path d="M9 19h6" /><circle cx="12" cy="9" r="6" /></>,
  cat: <><path d="M12 5c.67 0 1.35.09 2 .26l6.09-3.26.74 6.42c.75 1.05 1.17 2.29 1.17 3.58a10 10 0 1 1-20 0c0-1.29.42-2.53 1.17-3.58L3.91 2 10 5.26c.65-.17 1.33-.26 2-.26Z" /><path d="M8 14v.01M16 14v.01M11 18h2" /></>,
  'chevron-left': <path d="m15 18-6-6 6-6" />,
  close: <path d="M18 6 6 18M6 6l12 12" />,
  edit: <path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" />
} satisfies Record<string, ReactNode>;

export function LineIcon({ name, size = 18 }: { name: keyof typeof shapes; size?: number }) {
  return (
    <svg className={'profile-line-icon profile-line-icon--' + name} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{shapes[name]}</svg>
  );
}

/** 趋势图上的脚印。 */
export const pawShape = paw;

/** 名字旁、列表里的实心小爪印。 */
export function PawPrint({ color, size, className }: { color: string; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="-8 -9 16 16" aria-hidden="true">
      <g fill={color}>
        <ellipse cx="0" cy="2" rx="5" ry="4" /><circle cx="-5" cy="-3" r="1.9" /><circle cx="-2" cy="-6" r="1.9" />
        <circle cx="2" cy="-6" r="1.9" /><circle cx="5" cy="-3" r="1.9" />
      </g>
    </svg>
  );
}
