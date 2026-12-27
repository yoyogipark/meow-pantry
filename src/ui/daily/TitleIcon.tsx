// 每日记录三张卡标题前的小图标块。

import type { ReactNode } from 'react';

export function TitleIcon({ tone, children }: { tone: 'plan' | 'totals' | 'records' | 'night'; children: ReactNode }) {
  return <span className="daily-title-icon" data-tone={tone} aria-hidden="true">{children}</span>;
}
