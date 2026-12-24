// 设置页「导入备份」：读文件并校验 → 说明内容、让用户选方式 → 写入。
// 校验、暂存和写入都在 js/storage.js；确认之前不会改动本机数据。

import type { CheckedBackup, LegacyApp } from './globals';

const jsonLimit = 64 * 1024 * 1024;

/** done：文件读完、弹出确认之后调用，这时可以再选同一个文件。 */
export function importBackupFile(app: LegacyApp, file: File, done: () => void): void {
  const { Storage, UI } = app;
  if (/\.zip$/i.test(file.name) || file.type === 'application/zip') { void importZip(app, file).then(done); return; }
  if (file.size > jsonLimit) {
    UI.showToast('JSON 文件超过 64 MiB 读取预算；请使用完整 ZIP 备份。');
    done();
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (Storage.canMutate()) askRestore(app, Storage.validateAndParseBackup(String(reader.result || '')), file.name);
    done();
  };
  reader.onerror = () => {
    UI.showToast('读取备份文件失败');
    done();
  };
  reader.readAsText(file, 'UTF-8');
}

/** ZIP 边读边校验，照片和附件先放进暂存。 */
async function importZip(app: LegacyApp, file: File): Promise<void> {
  const { Storage, UI } = app;
  let reading = true;
  UI.showRestoreProgress('read');
  try {
    const backup = await Storage.validateAndParseArchive(file);
    reading = false;
    UI.hideRestoreProgress();
    if (Storage.canMutate()) askRestore(app, backup, file.name);
    else if (backup.restoreJobId) Storage.discardRestoreJob(backup.restoreJobId).catch(() => {});
  } catch (error) {
    if (reading) UI.hideRestoreProgress();
    UI.showToast('ZIP 备份读取失败：' + ((error as Error | undefined)?.message || '未知错误'));
  }
}

function describe({ Utils }: LegacyApp, backup: CheckedBackup): string {
  const { items, logs, stockHistory, isLightweight, omittedContent, archiveType, archivePhotoRefs, archiveAttachments, missingDeductionTargets, detachedArchives, missingIdCount } = backup;
  const count = (rows: unknown[] | number, unit: string) => Utils.formatQuantity(typeof rows === 'number' ? rows : rows.length, unit);
  const photos = (omittedContent?.photos ?? []).reduce((sum, entry) => sum + entry.count, 0), attachments = omittedContent?.attachments?.length ?? 0;
  const message = [
    `校验通过：包含 ${count(items, '条')}批次记录、${count(logs, '条')}每日记录与 ${count(stockHistory, '条')}库存流水。`,
    isLightweight ? `这是轻量备份，照片 ${photos} 张、附件 ${attachments} 个未包含；只能智能合并，现有本地照片及附件不会因缺件而删除。`
      : archiveType === 'complete-zip' && `完整 ZIP 的全部资源哈希已验证，将暂存 ${count(archivePhotoRefs!, '张照片')} 及 ${count(archiveAttachments || 0, '个附件')}；权威数据尚未改变。`,
    missingDeductionTargets && `有 ${count(missingDeductionTargets, '条')}扣减记录在备份中缺少原批次，历史会保留，缺少原批次时无法自动退库。`,
    detachedArchives && `有 ${count(detachedArchives, '条')}归档在备份中缺少原批次。`,
    missingIdCount && `全量导入确认后将为 ${missingIdCount} 条旧商品补充唯一 ID。`,
    isLightweight && '继续前请确认本机缺少的附件内容均可从本地复用。'
  ].filter(Boolean).join(' ');
  return isLightweight ? message : message + '请选择导入方式（覆盖或合并前都会保存单一恢复前快照）：';
}

function askRestore(app: LegacyApp, backup: CheckedBackup, fileName: string): void {
  const { Storage, UI, Utils } = app, { restoreJobId } = backup, lightweight = Boolean(backup.isLightweight);
  if (!backup.ok || (!backup.canRestore && !backup.canMerge)) { UI.showToast(backup.error || '备份文件校验未通过'); return; }
  // 用户回答期间本机数据变了，写入时会拒绝
  const confirmation = Storage.captureConfirmation();
  const discardStaging = () => {
    if (restoreJobId) Storage.discardRestoreJob(restoreJobId).catch((error: Error) => UI.showToast('未能清除恢复暂存：' + error.message));
  };
  const restore = (chosenMerge: boolean) => {
    const merge = lightweight || chosenMerge, showsProgress = backup.archiveType === 'complete-zip';
    if (showsProgress) UI.showRestoreProgress('apply');
    UI.applyBackupWithMedicalChoices!(backup, merge, (ok, error) => {
      if (showsProgress) UI.hideRestoreProgress();
      if (!ok) {
        // 校验好的内容随弹窗一起丢掉，再试要重新选文件
        discardStaging();
        if (error) UI.openConfirm('无法恢复备份', error, '知道了', () => {}, { confirmTone: 'accent' });
        return;
      }
      UI.renderAll();
      UI.switchTab('pantry');
      // 已经写入，但有照片没存好
      if (error) { UI.openConfirm('有照片没有存好', error, '知道了', () => {}, { confirmTone: 'accent' }); return; }
      UI.showToast(merge ? '已智能合并备份数据' : `已恢复 ${Utils.formatQuantity(backup.items.length, '条')}记录（需要可点设置页撤回）`);
    }, confirmation);
  };
  UI.openConfirm(lightweight ? '导入轻量 JSON 智能合并' : '导入备份恢复：' + fileName, describe(app, backup), lightweight ? '确认智能合并' : '确认导入', restore, {
    ...lightweight ? { alternativeLabel: '取消' } : { restoreMode: true }, confirmTone: 'accent', onCancel: discardStaging, onAlternative: discardStaging
  });
}
