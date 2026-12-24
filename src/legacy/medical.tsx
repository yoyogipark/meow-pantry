// 就医页面的状态和操作。由 profile.tsx 使用；页面切换也由它负责。

import { noFilter, type VisitFilter } from '../core/medical';
import { pageMounter } from '../ui/mountPage';
import { FollowUpSheet } from '../ui/medical/FollowUpSheet';
import { PhotoViewer } from '../ui/medical/PhotoViewer';
import type { FollowUpSheetView, MedicalActions, MedicalScreen, Money, PhotoViewerView } from '../ui/medical/types';
import type { LegacyApp, LegacyCat, LegacyVisit, WeightAction } from './globals';
import { MedicalPhotos } from './medical-photos';
import { medicalRows } from './medical-rows';
import { buildMedicalDetail, buildMedicalEditor, buildMedicalHistory, kilograms, moneyTools, readMedicalForm } from './medical-view';

export type MedicalMode = 'medical-history' | 'medical-detail' | 'medical-edit';

interface Pages {
  currentCat(): LegacyCat | null;
  show(mode: MedicalMode): void;
  /** 只更新画面，不换页。 */
  update(): void;
  askToDiscard(options: { title: string; message: string; discard: string }, onDiscard: () => void, stay?: () => void): void;
}

export interface MedicalPages {
  screen(mode: MedicalMode, cat: LegacyCat): MedicalScreen;
  /** 整页重画时重新核对照片。 */
  refresh(): void;
  /** 离开就医页面。 */
  close(): void;
  actions: MedicalActions;
  money: Money;
  closePhoto(): void;
  closeFollowUp(): void;
  mountDialogs(): void;
}

export function createMedical(app: LegacyApp, pages: Pages): MedicalPages {
  const { Utils } = app;
  let visitId = '';
  let filter: VisitFilter = noFilter;
  let filterOpen = false;
  let photos: MedicalPhotos | null = null;
  /** 正在编辑的记录；新建时是空的。 */
  let draft: Partial<LegacyVisit> | null = null;
  let opened = 0;
  /** 正在保存或删除：其他操作先不响应。 */
  let busy = false;

  const currentVisit = () => {
    const cat = pages.currentCat();
    return cat ? medicalRows(app, cat).find(row => row.id === visitId) : undefined;
  };
  function usePhotosOf(visit: Partial<LegacyVisit>): void {
    photos?.close();
    photos = new MedicalPhotos(app, visit, pages.update);
  }
  function close(): void {
    photos?.close();
    photos = null;
    draft = null;
  }

  function openHistory(): void { close(); pages.show('medical-history'); }
  function openDetail(id: string): void {
    close();
    visitId = id;
    usePhotosOf(currentVisit() ?? {});
    pages.show('medical-detail');
  }
  function openEditor(visit: LegacyVisit | null): void {
    close();
    visitId = visit?.id ?? '';
    draft = visit ? structuredClone(visit) : {};
    opened++;
    usePhotosOf(draft);
    pages.show('medical-edit');
  }

  function refresh(): void {
    const visit = draft ? null : currentVisit();
    // 导入备份等操作可能换了照片
    if (photos && visit && JSON.stringify(visit.attachmentIds ?? []) !== JSON.stringify(photos.ids)) usePhotosOf(visit);
    else photos?.refresh();
  }

  function screen(mode: MedicalMode, cat: LegacyCat): MedicalScreen {
    if (mode === 'medical-history') return { kind: mode, history: buildMedicalHistory(app, cat, filter, filterOpen) };
    if (mode === 'medical-edit') {
      return { kind: mode, editor: { ...buildMedicalEditor(app, cat, draft!), key: opened, photos: photos!.view(), photoProgress: photos!.progress } };
    }
    const visit = currentVisit();
    return { kind: mode, detail: visit ? buildMedicalDetail(app, cat, visit, photos!.view()) : null };
  }

  /** 体重改了才问要不要同步；关掉弹窗等于保留原来的体重记录。 */
  function askAboutWeight(weight: number | null, previous: Partial<LegacyVisit>, visitDate: string, done: (action: WeightAction) => void): void {
    const before = previous.weightKg ?? null;
    if (weight === before || (weight === null && !previous.weightRecordId)) { done('keep'); return; }
    const was = before === null ? [] : [{ label: '原来的体重', value: kilograms(before) }];
    const keep = () => done('keep');
    const ask = (title: string, message: string, ok: string, action: WeightAction, keepLabel: string, facts: { label: string; value: string; accent?: boolean }[]) =>
      app.UI.openConfirm(title, message, ok, () => done(action), {
        confirmTone: action === 'delete' ? undefined : 'accent', facts, alternativeLabel: keepLabel, onAlternative: keep, onCancel: keep
      });
    if (weight === null) {
      ask('删除关联的体重记录？', '这次就医已不再填写体重。选「保留」会留下关联的体重记录。', '同时删除', 'delete', '保留', was);
      return;
    }
    const now = { label: '这次的体重', value: kilograms(weight), accent: true };
    if (previous.weightRecordId) ask('同步关联的体重记录？', '选「保留原记录」只保存就医，不改体重记录。', '同步更新', 'sync', '保留原记录', [...was, now]);
    else ask('同步到体重记录？', '之后可以在体重历史里查看。', '同步体重', 'sync', '不同步', [now, { label: '就医日期', value: visitDate }]);
  }

  /** 编辑中正在处理照片时，保存、移除和离开都要等一等。 */
  function photosPending(): boolean {
    if (photos?.pending) app.UI.showToast('附件正在处理，请稍候。');
    return Boolean(photos?.pending);
  }

  const actions: MedicalActions = {
    add: () => { if (!busy) openEditor(null); },
    openHistory: () => { if (!busy) openHistory(); },
    openDetail: id => { if (!busy) openDetail(id); },
    edit() {
      const visit = currentVisit();
      if (visit && !busy) openEditor(visit);
    },
    setFilter(change) { filter = { ...filter, ...change }; pages.update(); },
    toggleFilters(open) { filterOpen = open; pages.update(); },
    leaveEditor(changed, stay) {
      if (busy || photosPending()) { stay?.(); return; }
      const leave = () => { if (draft?.id) openDetail(draft.id); else openHistory(); };
      if (!changed && !photos!.changed) { leave(); return; }
      pages.askToDiscard({ title: '放弃修改？', message: '刚才改的内容不会保存', discard: '放弃' }, leave, stay);
    },
    save(form) {
      if (busy || photosPending()) return;
      const previous = draft!, cat = pages.currentCat()!;
      const visit = { ...previous, ...readMedicalForm(app, form), catId: cat.id };
      const problem = app.Medical.validate(visit);
      if (problem) { app.UI.showToast(problem); return; }
      askAboutWeight(visit.weightKg!, previous, visit.visitDate!, weightAction => {
        busy = true;
        app.Medical.save(visit, { weightAction, attachmentIds: photos!.ids, attachmentGroups: photos!.groups }, (ok, error, saved) => {
          busy = false;
          if (!ok) {
            app.UI.showToast((error || '就医记录保存失败。') + ' 可能是设备空间不足或存储不可用；表单和暂存照片仍保留，请检查后重试。');
            return;
          }
          photos!.keepStaged();
          openDetail(saved!.id);
          app.UI.showToast('就医记录已保存');
        });
      });
    },
    remove() {
      const visit = currentVisit();
      if (!visit || busy) return;
      const remove = (deleteWeight: boolean) => {
        busy = true;
        app.Medical.remove(visit.id, { deleteWeight }, (ok, error) => {
          busy = false;
          if (!ok) { app.UI.showToast(error || '删除失败。'); return; }
          openHistory();
          app.UI.showToast('就医记录已删除');
        });
      };
      app.UI.openConfirm('删除这条就医记录？', '照片和单据会一起删除（附件仅解除引用，不保证释放空间）。关联体重可选择同时删除或保留。建议删除前导出备份，此操作不可撤销。', '删除',
        () => askAboutWeight(null, visit, '', action => remove(action === 'delete')));
    },
    addPhotos(files, original) {
      if (busy) app.UI.showToast('就医记录正在保存，请稍候。');
      else void photos!.add(files, original);
    },
    removePhoto(id) {
      const session = photos!;
      if (busy || session.pending) return;
      app.UI.openConfirm('移除这张照片？', '点「保存就医」后才会真正移除。', '移除', () => session.remove(id), { confirmTone: 'accent' });
    },
    viewPhoto(id) {
      const images = photos!.images();
      viewer = { photos: images.map(image => image.url), index: images.findIndex(image => image.id === id) };
      showViewer();
      app.UI.showModal('medicalPhotoBackdrop', 'closeMedicalPhotoBtn');
    },
    addFollowUp() {
      const visit = currentVisit();
      if (!visit || busy) return;
      followUp = { key: ++opened, subtitle: [visit.title, visit.visitDate].filter(Boolean).join(' · '), visitDate: visit.visitDate || '', today: Utils.getLocalTodayStr() };
      showFollowUp();
      app.UI.showModal('followUpSheetBackdrop', 'followUpSheetSave');
    },
    completeFollowUp() {
      if (busy) return;
      busy = true;
      app.Medical.changeStatus(visitId, { reminderCompleted: true }, (ok, error) => {
        busy = false;
        if (!ok) app.UI.showToast(error || '状态更新失败。');
        pages.update();
      });
    }
  };

  // ---- 两个弹窗 ----
  const mountViewer = pageMounter('medicalPhotoBackdrop'), mountFollowUp = pageMounter('followUpSheetBackdrop');
  const noPhotos: PhotoViewerView = { photos: [], index: 0 };
  let viewer = noPhotos;
  let followUp: FollowUpSheetView = { key: 0, subtitle: '', visitDate: '', today: Utils.getLocalTodayStr() };

  function showViewer(): void { mountViewer(<PhotoViewer view={viewer} onStep={step} onClose={closePhoto} />); }
  function step(by: number): void {
    const index = viewer.index + by;
    if (index < 0 || index >= viewer.photos.length) return;
    viewer = { ...viewer, index };
    showViewer();
  }
  function closePhoto(): void {
    app.UI.hideModal('medicalPhotoBackdrop');
    viewer = noPhotos;
    showViewer();
  }

  function showFollowUp(): void { mountFollowUp(<FollowUpSheet key={followUp.key} view={followUp} saving={busy} onSave={saveFollowUp} onClose={closeFollowUp} />); }
  function closeFollowUp(): void { app.UI.hideModal('followUpSheetBackdrop'); }
  function saveFollowUp(followUpDate: string, remind: boolean): void {
    const visit = currentVisit();
    if (!visit || busy) return;
    busy = true;
    showFollowUp();
    app.Medical.save({ ...visit, followUpDate, reminderDays: remind ? 1 : null, reminderCompleted: false }, { weightAction: 'keep' }, (ok, error) => {
      busy = false;
      showFollowUp();
      if (!ok) { app.UI.showToast(error || '复诊未能保存。'); return; }
      closeFollowUp();
      pages.update();
      app.UI.showToast('复诊已添加');
    });
  }

  function mountDialogs(): void {
    showViewer();
    showFollowUp();
    const backdrop = document.getElementById('medicalPhotoBackdrop')!;
    backdrop.addEventListener('click', event => { if (event.target === backdrop) closePhoto(); });
    backdrop.addEventListener('keydown', event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    });
    let start: { x: number; y: number } | null = null;
    backdrop.addEventListener('touchstart', event => {
      const touch = event.touches[0];
      start = touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
    }, { passive: true });
    backdrop.addEventListener('touchend', event => {
      const touch = event.changedTouches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x, dy = touch.clientY - start.y;
      start = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
    });
    const sheet = document.getElementById('followUpSheetBackdrop')!;
    sheet.addEventListener('click', event => { if (event.target === sheet) closeFollowUp(); });
    app.UI.bindSheetSwipeClose(sheet, closeFollowUp);
  }

  return { screen, refresh, close, actions, money: moneyTools(app), closePhoto, closeFollowUp, mountDialogs };
}
