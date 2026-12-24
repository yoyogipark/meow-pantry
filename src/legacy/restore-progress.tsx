// 导入、恢复和生成备份的进度弹窗：UI.showRestoreProgress / hideRestoreProgress。

import { progressPercent, progressStep, progressTitles, type Progress, type ProgressKind } from '../core/restore-progress';
import { RestoreProgressSheet } from '../ui/dialogs/RestoreProgressSheet';
import { pageMounter } from '../ui/mountPage';
import { legacyApp } from './globals';

export function installRestoreProgress(): void {
  const app = legacyApp();
  const mount = pageMounter('restoreProgressBackdrop');
  let kind: ProgressKind = 'read', percent = 0, step = '准备中…', latest: Progress | null = null, frame = 0;
  const show = () => mount(<RestoreProgressSheet view={{ title: progressTitles[kind], step, percent }} />);

  /** 进度来得很密，每帧只画最后一次。 */
  function draw(): void {
    frame = 0;
    if (!latest) return;
    percent = Math.max(percent, progressPercent(kind, latest)); // 只增不减
    step = progressStep(latest);
    show();
  }

  app.UI ??= {} as typeof app.UI;
  Object.assign(app.UI, {
    mountRestoreProgress: show,
    showRestoreProgress(next) {
      kind = next;
      percent = 0;
      step = '准备中…';
      latest = null;
      show();
      app.Storage.setRestoreProgressListener(progress => {
        latest = progress;
        frame ||= requestAnimationFrame(draw);
      });
      app.UI.showModal('restoreProgressBackdrop');
    },
    hideRestoreProgress() {
      app.Storage.setRestoreProgressListener(null);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      app.UI.hideModal('restoreProgressBackdrop');
    }
  } satisfies Partial<typeof app.UI>);
}
