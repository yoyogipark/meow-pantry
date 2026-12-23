// 24×24 线条图标。名字沿用原来的 lucide 名称。

import type { ReactNode } from 'react';

const shapes = {
  'shield-check': <><path d="M12 3 5 6v5c0 4.5 3 8.2 7 10 4-1.8 7-5.5 7-10V6z" /><path d="m9 12 2 2 4-4" /></>,
  'circle-alert': <path d="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0zM12 8v4m0 4h.01" />,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  'circle-check': <><circle cx="12" cy="12" r="9" /><path d="m8.5 12.5 2.5 2.5 4.5-5" /></>,
  download: <path d="M12 3v12m-4-4 4 4 4-4M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" />,
  upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5" /><path d="M12 3v12" /></>,
  history: <path d="M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7m2-5v5l3 2" />,
  'file-text': <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  'file-spreadsheet': <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /><rect x="8" y="12" width="8" height="6" rx="1" /><path d="M8 15h8m-4-3v6" /></>,
  'file-utensils': <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 11v3a2 2 0 0 0 4 0v-3m-2 0v8m6-8c-1 1-2 3-2 5h2m0-5v8" />,
  'clipboard-copy': <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v3M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4m2-7h8m-3-3 3 3-3 3" /></>,
  'sliders-horizontal': <path d="M3 6h7m4 0h7M3 12h3m4 0h11M3 18h11m4 0h3M10 4v4m-4 2v4m8 2v4" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  coins: <><circle cx="9" cy="9" r="6" /><path d="M16 9a6 6 0 1 1-7 7" /></>,
  trash: <path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 11v5m4-5v5" />,
  'chevron-right': <path d="m9 6 6 6-6 6" />
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof shapes;

export function Icon({ name, className, size, strokeWidth = 1.75 }:
  { name: IconName; className?: string; size?: number; strokeWidth?: number }) {
  return (
    <svg className={className} data-lucide={name} aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="none"
      stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      {shapes[name]}
    </svg>
  );
}
