// 翻页条的骨架。页码、按钮状态和选页浮窗仍由旧代码（Utils.paginateList、app.js 的 bindListPageButtons）
// 直接改这些元素，所以这里只画一次，之后 React 不再更新它。

import { memo } from 'react';
import { UiIcon } from './UiIcon';

export const PagerShell = memo(function PagerShell({ id, label, ids }:
  { id: string; label: string; ids: { jump: string; previous: string; next: string } }) {
  return (
    <nav id={id} className="list-pagination hidden-view" aria-label={label}>
      <span className="list-pagination-total" />
      <div className="list-pagination-jump hidden-view">
        <button id={ids.jump} type="button" className="list-pagination-trigger" aria-haspopup="dialog" aria-expanded="false">
          <span className="list-pagination-count" role="status">1 / 1</span>
        </button>
        <select className="hidden-view" aria-label="跳到第几页" />
        <div className="page-popover hidden-view" role="dialog" aria-label="选择页码" />
      </div>
      <div className="list-pagination-buttons">
        <button id={ids.previous} type="button" aria-label="上一页"><UiIcon name="chevron-left" /></button>
        <button id={ids.next} type="button" aria-label="下一页"><UiIcon name="chevron-right" /></button>
      </div>
    </nav>
  );
}, () => true);
