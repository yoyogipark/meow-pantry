// 备份状态：该显示「已备份」「待备份」还是「该备份了」，以及首页横幅的文字。

export interface BackupStatusInput {
  /** 有保存但还没备份的次数。 */
  unsavedChangesCount: unknown;
  lastBackupDate: string;
  lastCompleteBackupAt: string;
  lastJsonExportAt: string;
  /** 数据来源无法核对，只能预览。 */
  preview: boolean;
  writable: boolean;
  /** 有就医照片还没恢复；核验中是 'checking'，核验失败是 'failed'，否则是缺少的张数。 */
  medicalPhotos: 'none' | 'checking' | 'failed' | number;
  writeWarning: string;
  now: number;
  formatNumber(value: number): string;
}

export interface BackupStatus {
  title: string;
  time: string;
  timeTitle: string;
  issue: string;
  /** 已备份且没有异常：显示绿色的「已备份」。 */
  isCurrent: boolean;
  latestLabel: string;
  needsBackup: boolean;
  isStale: boolean;
  /** 设置按钮上的小圆点。 */
  showDot: boolean;
  /** 首页横幅的文字；不用提醒时是空字符串。 */
  banner: string;
}

const pad = (value: number) => String(value).padStart(2, '0');

/** 统一显示成 2026/12/02 12:00；只有日期时不带时间，无法识别时是空字符串。 */
export function formatSnapshotTime(value: unknown): string {
  const raw = String(value || '');
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[ T](\d{2}):(\d{2}))/.exec(raw);
  if (match) {
    const [, year, month, day, hour, minute] = match;
    return `${year}/${month}/${day}` + (hour ? ` ${hour}:${minute}` : '');
  }
  return formatDateTime(new Date(raw.replace(' ', 'T')));
}

export function formatDateTime(date: Date): string {
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function bannerText(pending: number, neverBackedUp: boolean, ageDays: number | null, formatNumber: (value: number) => string): string {
  if (!(pending > 0)) return '';
  if (neverBackedUp) return pending >= 5 ? `还没有备份过，已有 ${formatNumber(pending)} 次保存` : '';
  if (ageDays !== null && ageDays > 7) return `已 ${formatNumber(ageDays)} 天没有备份`;
  if (pending >= 30) return `有 ${formatNumber(pending)} 次保存还没备份`;
  return '';
}

export function backupStatus(input: BackupStatusInput): BackupStatus {
  const { preview, writable, medicalPhotos, writeWarning, formatNumber } = input;
  const pending = Math.max(0, Math.floor(Number(input.unsavedChangesCount) || 0));
  const medicalPending = !preview && medicalPhotos !== 'none' && medicalPhotos !== 0;
  const needsBackup = !preview && (pending > 0 || medicalPending);

  const exact = [input.lastCompleteBackupAt, input.lastJsonExportAt]
    .map(value => new Date(value || NaN).getTime())
    .filter(Number.isFinite);
  const latest = exact.length ? Math.max(...exact) : null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(input.lastBackupDate) ? input.lastBackupDate : '';
  const latestLabel = latest !== null ? formatDateTime(new Date(latest)) : dateOnly.replace(/-/g, '/');
  const stamp = latest !== null ? latest : dateOnly ? new Date(dateOnly + 'T00:00:00').getTime() : NaN;
  const ageDays = Number.isFinite(stamp) ? Math.floor((input.now - stamp) / 86400000) : null;

  const issue = preview ? '数据无法完整核对，当前已启用只读保护。'
    : medicalPhotos === 'failed' ? '无法核验就医照片完整性，建议先从完整 ZIP 备份恢复。'
      : typeof medicalPhotos === 'number' && medicalPhotos > 0 ? `${medicalPhotos} 张就医照片未恢复。请导入包含照片的完整 ZIP。`
        : !writable ? '当前为只读保护，无法安全写入本机数据。'
          : medicalPhotos === 'checking' ? '正在核验就医照片；若照片缺失，请从完整 ZIP 备份恢复。'
            : writeWarning;

  const isCurrent = !needsBackup && !preview && writable && Boolean(latestLabel) && !issue;
  const neverBackedUp = !preview && !medicalPending && !latestLabel;
  const isOld = !preview && !medicalPending && pending > 0 && ageDays !== null && ageDays > 7;

  let title = preview ? '数据状态无法核对'
    : pending ? `${formatNumber(pending)} 次保存待备份`
      : medicalPending ? '就医照片待恢复' : '备份已是最新';
  let time = latestLabel ? '上次 ' + latestLabel : '尚未备份';
  if (neverBackedUp) {
    title = '还没有备份过';
    time = '请先备份一次';
  } else if (isOld) {
    title = `已 ${ageDays} 天未备份`;
    time = `${formatNumber(pending)} 次保存未备份`;
  }

  return {
    title,
    time,
    timeTitle: latestLabel ? (latest !== null ? '上次备份时间：' : '上次备份日期：') + latestLabel : '',
    issue,
    isCurrent,
    latestLabel,
    needsBackup,
    isStale: neverBackedUp || isOld,
    showDot: needsBackup || neverBackedUp,
    banner: preview || !writable ? '' : bannerText(pending, neverBackedUp, ageDays, formatNumber)
  };
}
