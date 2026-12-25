// 筛选结果条：写清现在筛的是什么，右边「清除筛选」。粮仓库存和评价一览共用。

import { cx } from '../cx';

export function FilterResult({ id, textId, buttonId, text, onClear }: { id: string; textId: string; buttonId: string; /** 空的就不显示。 */ text: string; onClear(): void }) {
  return (
    <div id={id} className={cx('filter-result', !text && 'hidden-view')}>
      <span id={textId} role="status">{text}</span>
      <button id={buttonId} type="button" className="ios-btn-text" onClick={onClear}>清除筛选</button>
    </div>
  );
}
