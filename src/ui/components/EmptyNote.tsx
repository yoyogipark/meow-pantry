// 空状态的一句话提示（DESIGN-SYSTEM.md §20.9）。

import type { ReactNode } from 'react';
import { cx } from '../cx';

export function EmptyNote({ children, icon, variant }: { children: string; icon?: ReactNode; variant?: 'small' | 'card' }) {
  return (
    <div className={cx('empty-note', variant && 'empty-note--' + variant)}>
      {icon && <span className="empty-note-icon" aria-hidden="true">{icon}</span>}
      <span className="empty-note-text">{children}</span>
    </div>
  );
}
