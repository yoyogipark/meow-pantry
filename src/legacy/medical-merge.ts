// 恢复备份时，同一条就医记录在本机和备份里内容不同：一条条问用户用哪个版本。

import { legacyApp, type Confirmation, type MedicalConflict } from './globals';

type Done = (ok: boolean, error?: string) => void;

export function installMedicalMerge(): void {
  const app = legacyApp();
  app.UI ??= {} as typeof app.UI;
  app.UI.applyBackupWithMedicalChoices = (backup: unknown, merge: boolean, done: Done | undefined, confirmation: Confirmation) => {
    const { Storage, UI } = app;
    const inspection = merge ? Storage.inspectMedicalMerge(backup, confirmation) : null;
    if (inspection?.error) { done?.(false, inspection.error); return; }
    if (!inspection?.conflicts.length) { Storage.applyBackupData(backup, merge, done, confirmation); return; }
    const { conflicts, token } = inspection, choices: { id: string; choice: string }[] = [];
    const cancel = () => done?.(false, '');
    const ask = () => {
      const conflict = conflicts[choices.length];
      if (!Storage.confirmationStillCurrent(confirmation)) { done?.(false, '本地数据已变化，请重新选择并确认备份。'); return; }
      if (!conflict) { Storage.applyBackupData(backup, true, done, confirmation, { token, choices }); return; }
      const { id, local, incoming, incomingAttachments } = conflict;
      UI.openConfirm(`就医记录冲突（${choices.length + 1}/${conflicts.length}）`, '同一记录的本地和备份内容不同。请核对两版后明确选择；取消不会更改业务数据。', '确认选择', (_checked, _quantity, _meal, choice) => {
        choices.push({ id, choice: choice! });
        ask();
      }, { confirmTone: 'accent', onCancel: cancel, onAlternative: cancel, compare: { local, incoming, incomingAttachments, localAttachments: incomingAttachments ? readAttachments(conflict) : undefined } });
    };
    ask();
  };

  const readAttachments = ({ local }: MedicalConflict) => Promise.all((local.attachmentIds ?? []).map(id => app.Storage.attachments.read(id).then(
    ({ fileName, mimeType, byteSize, sha256 }) => ({ id, fileName, mimeType, byteSize, sha256 }),
    (error: { code?: string } | undefined) => ({ id, error: error?.code === 'not-found' ? '附件缺失' : '附件损坏或无法核验' })
  )));
}
