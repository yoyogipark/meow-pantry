// 页面顶部的吊牌卡：标题、一行说明，右边是趴着的猫（DESIGN-SYSTEM.md §13）。

import type { ReactNode } from 'react';
import { cx } from '../cx';

/** children 是猫爪子下面拿着的东西（100×70 的 SVG 内容）；action 是右边的按钮。 */
export function PageHeader({ title, subtitle, subtitleId, className, action, children }:
  { title: string; subtitle: string; subtitleId?: string; className?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <header className={cx('page-header page-hero-card page-hero-header', className, 'hang-tag')}>
      <div className="page-header__copy page-hero-copy">
        <h2 className="page-title">{title}</h2>
        <p id={subtitleId} className="daily-support">{subtitle}</p>
      </div>
      <span className="page-hero-cat" aria-hidden="true">
        <svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg">
          <use href="#header-cat-face" />
          {children}
          <use href="#header-cat-paws" />
        </svg>
      </span>
      {action && <div className="page-header__actions">{action}</div>}
    </header>
  );
}
