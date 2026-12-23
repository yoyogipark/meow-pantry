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
  edit: <path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z" />,
  'chevron-right': <path d="m9 18 6-6-6-6" />,
  'chevron-down': <path d="m6 9 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  filter: <path d="M3 5h18l-7 8.5V19l-4 2v-7.5L3 5Z" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5h.01" /></>,
  selector: <path d="m7 15 5 5 5-5M7 9l5-5 5 5" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  clipboard: <><rect x="8" y="2.5" width="8" height="4" rx="1" /><path d="M16 4.5h2a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2h2M9 12h6m-6 4h4" /></>,
  file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6M8 13h8m-8 4h8" /></>,
  hospital: <><path d="M4 21V8l8-5 8 5v13" /><path d="M2 21h20M12 8v6m-3-3h6M10 21v-3.5h4V21" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 10h18" /></>,
  camera: <><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" /><circle cx="12" cy="13" r="3.5" /></>,
  heart: <path d="M20.8 8.8c0 4.4-8.8 10-8.8 10s-8.8-5.6-8.8-10a4.6 4.6 0 0 1 8.8-1.7 4.6 4.6 0 0 1 8.8 1.7Z" />,
  coin: <><circle cx="12" cy="12" r="9" /><path d="M14.8 9.3c-.5-.9-1.6-1.5-2.8-1.5-1.6 0-2.8.9-2.8 2.1 0 2.9 5.6 1.4 5.6 4.3 0 1.2-1.2 2.1-2.8 2.1-1.3 0-2.4-.6-2.9-1.5M12 6v1.8m0 8.4V18" /></>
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
