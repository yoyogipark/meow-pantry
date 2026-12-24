// 一条就医记录的照片：读出来显示；编辑时新加的先暂存，保存记录时一起写入，放弃就清掉。

import type { PhotosView, PhotoTile } from '../ui/medical/types';
import type { LegacyApp, LegacyAttachment, LegacyVisit, PhotoGroup } from './globals';

const kinds = { photo: '就诊照片', report: '检查报告', receipt: '诊疗明细及收据' };
const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const newPhotoLimit = 20, photoLimit = 40;

export class MedicalPhotos {
  ids: string[];
  groups: PhotoGroup[];
  progress = '';
  /** 正在处理新照片：这时不能保存、移除或离开。 */
  pending = false;
  private readonly saved: string[];
  private readonly staged = new Map<string, LegacyAttachment>();
  private readonly tiles = new Map<string, PhotoTile>();
  private check: PhotosView['check'] = 'checking';
  private missing = new Set<string>();
  private round = 0;
  private closed = false;

  constructor(private readonly app: LegacyApp, private readonly visit: Partial<LegacyVisit>, private readonly update: () => void) {
    this.saved = [...visit.attachmentIds ?? []];
    this.ids = [...this.saved];
    this.groups = structuredClone(visit.attachmentGroups ?? []);
    this.refresh();
  }

  get changed(): boolean { return JSON.stringify(this.ids) !== JSON.stringify(this.saved); }

  view(): PhotosView {
    return { count: this.ids.length, check: this.ids.length ? this.check : 0, tiles: this.check === 'checking' ? [] : this.ids.map(id => this.tile(id)) };
  }

  /** 已读好的图片地址，按顺序；大图查看器用。 */
  images(): { id: string; url: string }[] {
    return this.ids.map(id => this.tile(id)).filter(tile => tile.state === 'image');
  }

  /** 重新核对哪些照片没恢复，之前读不出来的再读一次。 */
  refresh(): void {
    if (!this.ids.length) return;
    const round = ++this.round;
    this.app.Storage.getUnrestoredMedicalAttachments().then(entries => {
      this.missing = new Set(entries.filter(entry => entry.recordId === this.visit.id).map(entry => entry.attachmentId));
      return this.missing.size;
    }, () => 'failed' as const).then(check => {
      if (this.closed || round !== this.round) return;
      this.check = check;
      for (const [id, tile] of this.tiles) if (tile.state === 'error') this.tiles.delete(id);
      if (check !== 'failed') this.load();
      this.update();
    });
  }

  async add(files: File[], original: boolean): Promise<void> {
    const { Storage, MedicalAttachments, UI } = this.app;
    if (this.pending) { UI.showToast('照片正在处理，请稍候。'); return; }
    if (this.groups.filter(group => group.kind === 'photo').length + files.length > newPhotoLimit || this.ids.length + files.length > photoLimit) {
      UI.showToast('附件数量超出该类别上限。');
      return;
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > MedicalAttachments.maxBytes) {
      UI.showToast('本次选择的附件合计不能超过 100 MB。');
      return;
    }
    this.pending = true;
    this.progress = '正在检查和暂存附件，请勿关闭页面…';
    this.update();
    const before = this.ids.length;
    try {
      let total = await this.totalBytes();
      for (const file of files) {
        const { blob, fileName } = await MedicalAttachments.prepare(file, 'photo', original);
        if (total + blob.size > MedicalAttachments.maxBytes) throw new Error('就医附件合计不能超过 100 MB。');
        const { id, byteSize } = await Storage.attachments.stage({ fileName, mimeType: blob.type, blob });
        this.staged.set(id, { blob, fileName, mimeType: blob.type, byteSize });
        this.ids.push(id);
        this.groups.push({ kind: 'photo', attachmentIds: [id], byteSize });
        total += byteSize;
      }
      this.progress = '已暂存，保存后生效。';
    } catch (error) {
      this.progress = this.ids.length > before ? '部分照片已暂存；请检查下方列表。' : '未暂存照片，请检查文件后重试。';
      UI.showToast('附件处理失败：' + ((error as Error)?.message || '请检查文件后重试。'));
    }
    this.pending = false;
    this.refresh();
    this.update();
  }

  remove(id: string): void {
    if (this.staged.delete(id)) this.app.Storage.attachments.discardStage(id);
    this.ids = this.ids.filter(other => other !== id);
    this.groups = this.groups.filter(group => group.attachmentIds[0] !== id);
    this.update();
  }

  /** 已经和记录一起保存，暂存的照片不用再清。 */
  keepStaged(): void { this.staged.clear(); }

  close(): void {
    this.closed = true;
    for (const id of this.staged.keys()) this.app.Storage.attachments.discardStage(id);
    for (const { url } of this.tiles.values()) if (url) URL.revokeObjectURL(url);
  }

  private async totalBytes(): Promise<number> {
    const grouped = new Set(this.groups.map(group => group.attachmentIds[0]));
    let total = this.groups.reduce((sum, group) => sum + group.byteSize, 0);
    for (const id of this.ids) if (!grouped.has(id)) total += (await this.app.Storage.attachments.read(id)).byteSize;
    return total;
  }

  private tile(id: string): PhotoTile {
    const group = this.groups.find(entry => entry.attachmentIds[0] === id);
    return this.tiles.get(id) ?? { id, kind: group ? kinds[group.kind] : '既有附件', state: 'loading', url: '', name: '', problem: '' };
  }

  private load(): void {
    for (const id of this.ids) {
      if (this.tiles.has(id)) continue;
      const loading = this.tile(id);
      this.tiles.set(id, loading);
      const settle = (result: Partial<PhotoTile>) => {
        if (this.closed) return;
        this.tiles.set(id, { ...loading, ...result });
        this.update();
      };
      const staged = this.staged.get(id);
      (staged ? Promise.resolve(staged) : this.app.Storage.attachments.read(id)).then(photo => {
        const state = imageTypes.includes(photo.mimeType) ? 'image' : photo.mimeType === 'application/pdf' ? 'pdf' : 'error';
        settle(state === 'error' || this.closed ? { state: 'error', problem: '不支持的类型' }
          : { state, url: URL.createObjectURL(photo.blob), name: photo.fileName || loading.kind });
      }).catch((error: { code?: string }) => {
        settle({ state: 'error', problem: error?.code === 'not-found' && this.missing.has(id) ? '附件未恢复' : '无法读取' });
      });
    }
  }
}
