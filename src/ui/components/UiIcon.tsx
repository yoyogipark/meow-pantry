// index.html 里定义好的图标（<symbol id="ui-…">）。

import { cx } from '../cx';

export function UiIcon({ name, size = 16, className }: { name: string; size?: number; className?: string }) {
  return <svg className={cx('ui-icon', className)} width={size} height={size} aria-hidden="true"><use href={'#ui-' + name} /></svg>;
}
