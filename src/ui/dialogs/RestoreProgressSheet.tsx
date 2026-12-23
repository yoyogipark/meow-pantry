// 导入、恢复和生成备份时的进度弹窗。不能关闭，完成后自动收起。

import { UiIcon } from '../components/UiIcon';
import type { RestoreProgressView } from './types';

export function RestoreProgressSheet({ view: { title, step, percent } }: { view: RestoreProgressView }) {
  return (
    <div className="modal-sheet restore-progress-sheet" aria-busy="true">
      <div className="restore-progress-heading">
        <span className="icon-tile icon-tile--accent" aria-hidden="true"><UiIcon name="inbox" size={20} /></span>
        <div className="restore-progress-copy"><h3 id="restoreProgressTitle">{title}</h3><p id="restoreProgressStep" role="status">{step}</p></div>
        <strong id="restoreProgressPercent" className="restore-progress-percent" aria-hidden="true">{percent + '%'}</strong>
      </div>
      <div id="restoreProgressTrack" className="progress-track restore-progress-track" role="progressbar" aria-labelledby="restoreProgressTitle" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={percent}><span id="restoreProgressBar" className="progress-bar" style={{ width: percent + '%' }} /></div>
      <p className="restore-progress-note">请保持此页面打开，不要切换 App 或锁屏。</p>
    </div>
  );
}
