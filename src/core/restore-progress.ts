// 导入、恢复和生成备份时的进度：做到百分之几、正在做什么。

/** read 读取并校验文件，apply 写入数据，export 生成备份。 */
export type ProgressKind = 'read' | 'apply' | 'export';
export interface Progress { phase: string; done: number; total: number }

export const progressTitles: Record<ProgressKind, string> = { read: '正在读取备份', apply: '正在恢复数据', export: '正在生成备份' };

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/** 不到 100%：最后一步写完才算完成，到时弹窗直接收起。 */
export function progressPercent(kind: ProgressKind, { phase, done, total }: Progress): number {
  const ratio = total > 0 ? Math.min(1, done / total) : 0;
  if (kind === 'read') return Math.round(ratio * 95);
  if (kind === 'export') return Math.round(phase === 'export-check' ? ratio * 40 : 40 + ratio * 55);
  return Math.round(phase === 'photos' ? ratio * 85 : 92);
}

export function progressStep({ phase, done, total }: Progress): string {
  switch (phase) {
    case 'read': return `正在校验并暂存文件 ${megabytes(done)} / ${megabytes(total)} MB`;
    case 'photos': return `正在检查照片与附件 ${done} / ${total}`;
    case 'export-check': return `正在检查照片 ${done} / ${total}`;
    case 'export-pack': return `正在打包文件 ${megabytes(done)} / ${megabytes(total)} MB`;
    default: return '正在写入数据…';
  }
}
