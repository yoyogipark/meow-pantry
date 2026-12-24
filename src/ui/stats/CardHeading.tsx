// 分析页卡片标题左边的彩色图标块（docs/design/stats.md §19 SectionHead）。

import type { ReactNode } from 'react';

const icons = {
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5M12 16v.01" /></>,
  paw: <><circle cx="6.5" cy="11" r="1.7" /><circle cx="10" cy="6.5" r="1.7" /><circle cx="14" cy="6.5" r="1.7" /><circle cx="17.5" cy="11" r="1.7" /><path d="M12 12c-3 0-5 3-5 5 0 1.6 1.4 2.4 3 2 .8-.2 1.4-.4 2-.4s1.2.2 2 .4c1.6.4 3-.4 3-2 0-2-2-5-5-5z" /></>,
  box: <><path d="M4 8l8-4 8 4v8l-8 4-8-4z" /><path d="M4 8l8 4 8-4M12 12v8" /></>,
  star: <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M8 3v4M16 3v4M3.5 10h17" /></>,
  smile: <><circle cx="12" cy="12" r="8.5" /><path d="M8.5 14c1 1.5 2 2 3.5 2s2.5-.5 3.5-2M9 10h.01M15 10h.01" /></>,
  list: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" strokeWidth="3" /></>,
  heart: <path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 5.400-7.500 10-7.500 10z" />,
  tag: <><path d="M4 4h7l9 9-7 7-9-9z" /><circle cx="8.5" cy="8.5" r="1" /></>
} satisfies Record<string, ReactNode>;

export function CardIcon({ name, tone }: { name: keyof typeof icons; tone: 'danger' | 'dry' | 'can' | 'freeze' | 'treat' | 'supp' }) {
  return (
    <span className="analysis-card-icon" data-tone={tone} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={name === 'alert' ? 2.3 : 2.1}
        strokeLinecap="round" strokeLinejoin={name === 'alert' ? undefined : 'round'}>
        {icons[name]}
      </svg>
    </span>
  );
}
