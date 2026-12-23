// 翻页条的骨架。页码、按钮状态和选页浮窗仍由旧代码（Utils.paginateList、app.js 的 bindListPageButtons）
// 直接改这些元素，所以这里只画一次，之后 React 不再更新它。

import { memo } from 'react';
import { UiIcon } from './UiIcon';

/** pageSizes：可以选「每页几条」时传入。total 为 false 时左边不留总数的位置。 */
export const PagerShell = memo(function PagerShell({ id, label, ids, pageSizes, total = true }:
  { id: string; label: string; ids: { jump: string; previous: string; next: string }; pageSizes?: number[]; total?: boolean }) {
  return (
    <nav id={id} className="list-pagination hidden-view" aria-label={label}>
      {pageSizes ? (
        <div className="list-pagination-size">
          <button id="pageSizeBtn" type="button" className="list-pagination-trigger" aria-haspopup="dialog" aria-expanded="false"><span>每页</span><b id="pageSizeText">{pageSizes[0]}</b></button>
          <select id="pageSizeSelect" className="hidden-view" aria-label={label + '每页数量'}>{pageSizes.map(size => <option key={size} value={size}>{size}</option>)}</select>
          <div className="page-popover page-popover--size hidden-view" role="dialog" aria-label="选择每页数量" />
        </div>
      ) : total && <span className="list-pagination-total" />}
      <div className="list-pagination-jump hidden-view">
        <button id={ids.jump} type="button" className="list-pagination-trigger" aria-haspopup="dialog" aria-expanded="false">
          <span className="list-pagination-count" role="status">1 / 1</span>
        </button>
        <select className="hidden-view" aria-label="跳到第几页" />
        <div className="page-popover hidden-view" role="dialog" aria-label="选择页码" />
      </div>
      {pageSizes && <span className="list-pagination-total hidden-view" />}
      <div className="list-pagination-buttons">
        <button id={ids.previous} type="button" aria-label="上一页"><UiIcon name="chevron-left" /></button>
        <button id={ids.next} type="button" aria-label="下一页"><UiIcon name="chevron-right" /></button>
      </div>
    </nav>
  );
}, () => true);
