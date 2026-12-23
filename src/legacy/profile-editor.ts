// 一次编辑档案的过程：新选的照片先暂存，保存时和文字一起写入；放弃时清掉。
// 文字内容一直在表单里，这里只管照片。

import type { EditorView } from '../ui/profile/types';
import type { LegacyApp, LegacyCat } from './globals';
import type { PhotoCache } from './profile-photos';
import { profileFields } from './profile-view';

const insurancePhotoLimit = 10;
interface StagedPhoto { id: string; url: string }

function toBlob(dataUrl: string): Blob {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i.exec(dataUrl || '');
  if (!match) throw new Error('照片格式无效。');
  return new Blob([Uint8Array.from(atob(match[2]!), character => character.charCodeAt(0))], { type: match[1] });
}

export class ProfileEditor {
  private readonly source: Partial<LegacyCat>;
  /** 已保存的头像；移除后为空。 */
  private savedPhoto: string;
  private staged: StagedPhoto | null = null;
  private stagedInsurance: StagedPhoto[] = [];
  private readonly removed = new Set<string>();
  /** 正在处理头像。每选一次加一，先选的那张处理完时就知道自己已经过时。 */
  private selection = 0;
  private pending = false;
  private closed = false;

  constructor(private readonly app: LegacyApp, private readonly key: number, cat: LegacyCat | null, private readonly update: () => void) {
    this.source = cat ? structuredClone(cat) : {};
    this.savedPhoto = cat?.photoAttachmentId ?? '';
  }

  get catId(): string { return this.source.id ?? ''; }

  uses(photoId: string): boolean {
    return photoId === this.savedPhoto || this.keptInsurance().includes(photoId);
  }

  view(photos: PhotoCache): EditorView {
    const insurancePhotos = [...this.keptInsurance().map(id => ({ id, url: photos.url(id) })), ...this.stagedInsurance];
    return {
      key: this.key, creating: !this.catId, today: this.app.Utils.getLocalTodayStr(), fields: profileFields(this.source),
      hasPhoto: Boolean(this.staged || this.savedPhoto), photoUrl: this.staged?.url ?? photos.url(this.savedPhoto),
      insurancePhotos, canAddInsurancePhoto: insurancePhotos.length < insurancePhotoLimit
    };
  }

  photosChanged(): boolean {
    return this.pending || Boolean(this.staged) || this.stagedInsurance.length > 0 || this.removed.size > 0;
  }

  choosePhoto(file: File): void {
    const selection = ++this.selection;
    const current = () => !this.closed && selection === this.selection;
    this.pending = true;
    this.stage(file, 'cat-profile-photo.jpg', current).then(photo => {
      if (!current()) { if (photo) this.discard(photo); return; }
      this.pending = false;
      if (!photo) return;
      if (this.staged) this.discard(this.staged);
      this.staged = photo;
      this.update();
    });
  }

  removePhoto(): void {
    this.selection++;
    this.pending = false;
    if (this.staged) this.discard(this.staged);
    this.staged = null;
    if (this.savedPhoto) this.removed.add(this.savedPhoto);
    this.savedPhoto = '';
    this.update();
  }

  addInsurancePhotos(files: File[]): void {
    for (const file of files) {
      this.stage(file, 'cat-insurance-photo.jpg', () => !this.closed).then(photo => {
        if (!photo) return;
        if (this.closed || this.keptInsurance().length + this.stagedInsurance.length >= insurancePhotoLimit) { this.discard(photo); return; }
        this.stagedInsurance.push(photo);
        this.update();
      });
    }
  }

  removeInsurancePhoto(id: string): void {
    const staged = this.stagedInsurance.find(photo => photo.id === id);
    if (staged) {
      this.discard(staged);
      this.stagedInsurance = this.stagedInsurance.filter(photo => photo !== staged);
    } else {
      this.removed.add(id);
    }
    this.update();
  }

  /** 表单内容加上照片，就是要保存的档案。 */
  profile(form: HTMLFormElement): Omit<LegacyCat, 'id'> & { id?: string } {
    const { pinyin: _pinyin, ...values } = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const sterilized = values.sterilized === 'true' ? true : values.sterilized === 'false' ? false : undefined;
    const added = [...(this.staged ? [this.staged.id] : []), ...this.stagedInsurance.map(photo => photo.id)];
    return {
      ...values as Partial<LegacyCat>,
      id: this.catId || undefined,
      name: values.name!,
      sterilized,
      sterilizationDate: sterilized ? values.sterilizationDate : sterilized === false ? '' : this.source.sterilizationDate || '',
      photoAttachmentId: this.staged?.id ?? this.savedPhoto,
      insuranceAttachmentIds: [...this.keptInsurance(), ...this.stagedInsurance.map(photo => photo.id)],
      attachmentIds: [...new Set([...(this.source.attachmentIds ?? []), ...added])].filter(id => !this.removed.has(id))
    };
  }

  /** 保存失败：暂存的照片已经失效，要重新选。 */
  dropStaged(): void {
    this.selection++;
    this.pending = false;
    for (const photo of [this.staged, ...this.stagedInsurance]) if (photo) this.discard(photo);
    this.staged = null;
    this.stagedInsurance = [];
  }

  close(): void {
    this.closed = true;
    this.dropStaged();
  }

  private keptInsurance(): string[] {
    const saved = this.source.insuranceAttachmentIds;
    return Array.isArray(saved) ? saved.filter(id => !this.removed.has(id)) : [];
  }

  private discard(photo: StagedPhoto): void {
    this.app.Storage.attachments.discardStage(photo.id);
    URL.revokeObjectURL(photo.url);
  }

  /** 压缩并暂存一张照片。失败时提示并返回 null；已经不需要这张时不提示。 */
  private async stage(file: File, fileName: string, wanted: () => boolean): Promise<StagedPhoto | null> {
    const complain = (message: string) => { if (wanted()) this.app.UI.showToast(message); return null; };
    const result = await new Promise<{ dataUrl: string } | null>(done => this.app.Utils.compressImageFile(file, done));
    if (!wanted()) return null;
    if (!result) return complain('照片无法读取，请选择另一张图片。');
    let blob: Blob;
    try { blob = toBlob(result.dataUrl); }
    catch (error) { return complain((error as Error).message); }
    try {
      const { id } = await this.app.Storage.attachments.stage({ fileName, mimeType: blob.type, blob });
      return { id, url: URL.createObjectURL(blob) };
    } catch (error) {
      return complain('照片暂存失败：' + ((error as Error)?.message || '请重试。'));
    }
  }
}
