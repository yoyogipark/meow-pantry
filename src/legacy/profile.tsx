// 把猫咪档案页接到旧代码上。首页、编辑、体重由新代码显示；就医页面还由 js/ui-profile.js 画在 #profileContent 里。

import { weightText, type WeightRange } from '../core/weight-chart';
import { pageMounter } from '../ui/mountPage';
import { ProfilePage } from '../ui/profile/ProfilePage';
import type { FormShell, HomeView, ProfileActions, ProfileScreen, ProfileTheme, WeightSheetView } from '../ui/profile/types';
import { legacyApp, type LegacyCat, type LegacyCatProfileUI, type ProfileMode } from './globals';
import { buildMedicalCard, medicalListTag, medicalReminder, medicalRows } from './medical-rows';
import { ProfileEditor } from './profile-editor';
import { photoCache } from './profile-photos';
import { ageText, buildFridge, buildPassport, buildWeightCard, buildWeightHistory, buildWeightSheet, weightsOf } from './profile-view';

export function installProfile(): void {
  const app = legacyApp();
  const mount = pageMounter('viewProfile');
  let mode: ProfileMode = 'home';
  let shownMode: ProfileMode | '' = '';
  let activeCatId = '';
  let theme: ProfileTheme = 'fridge'; // 每次打开应用都从冰箱贴开始
  let range: WeightRange = 'all';
  let menuOpen = false;
  let passportPage = 0;
  let editor: ProfileEditor | null = null;
  let weightSheet: WeightSheetView | null = null;
  let opened = 0;

  const currentCat = (): LegacyCat | null => {
    const cats = app.state.cats || [];
    return cats.find(cat => cat.id === activeCatId) ?? cats[0] ?? null;
  };
  const photos = photoCache(app, id => {
    if (mode === 'edit' ? editor?.uses(id) : (mode === 'home' || mode === 'weight') && currentCat()?.photoAttachmentId === id) render();
  });

  const shell: FormShell = {
    enterPage: onBack => app.UI.enterPage('profile', control => onBack(control.stay)),
    mountFloatBack: options => app.UI.mountFormFloatBack(options),
    bindScrollDivider: (scroller, header) => app.UI.bindScrollDivider(scroller, header),
    bindSwipeClose: (sheet, onClose) => app.UI.bindSheetSwipeClose(sheet, onClose)
  };

  function buildHome(cat: LegacyCat): HomeView {
    const weights = weightsOf(app, cat);
    const photoUrl = photos.url(cat.photoAttachmentId);
    const passport = theme === 'passport';
    return {
      theme, menuOpen, catId: cat.id, subtitle: cat.name + ' · ' + ageText(app, cat),
      fridge: passport ? null : buildFridge(app, cat, weights, photoUrl),
      passport: passport ? { book: buildPassport(app, cat, photoUrl), page: passportPage } : null,
      weight: buildWeightCard(app, cat, weights, range, passport),
      medical: buildMedicalCard(app, cat)
    };
  }

  function buildScreen(cat: LegacyCat | null): ProfileScreen {
    if (mode === 'edit' && editor) return { kind: 'editor', editor: editor.view(photos) };
    if (!cat) return { kind: 'empty' };
    if (mode === 'history') return { kind: 'history', history: buildWeightHistory(app, cat) };
    if (mode.startsWith('medical')) return { kind: 'medical' };
    return { kind: 'home', home: buildHome(cat), weightSheet: mode === 'weight' ? weightSheet : null };
  }

  function render(): void {
    const section = document.getElementById('viewProfile')!;
    const cat = currentCat();
    if (cat) activeCatId = cat.id;
    section.dataset.profileTheme = theme;
    section.dataset.hasCat = String(Boolean(cat));
    section.dataset.profileMode = mode;
    // 每个子页都从顶部开始
    if (shownMode !== mode && !section.classList.contains('hidden-view') && window.scrollY > 0) window.scrollTo(0, 0);
    shownMode = mode;
    const screen = buildScreen(cat);
    mount(<ProfilePage screen={screen} shell={shell} actions={actions} />);
    if (screen.kind === 'medical') { ui.renderMedical(); return; }
    ui.leaveMedical();
    app.UI.syncNoteFields(section);
    if (screen.kind !== 'editor') app.UI.leavePage();
  }

  function show(next: ProfileMode): void {
    mode = next;
    menuOpen = false;
    render();
  }

  // ---- 离开表单 ----

  function closeForm(): void {
    editor?.close();
    editor = null;
    weightSheet = null;
    show('home');
  }

  function leaveForm(changed: boolean, stay?: () => void): void {
    if (!changed && !(mode === 'edit' && editor?.photosChanged())) { closeForm(); return; }
    app.UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', () => stay?.(), {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: closeForm, onCancel: stay
    });
  }

  function openEditor(cat: LegacyCat | null): void {
    editor = new ProfileEditor(app, ++opened, cat, render);
    show('edit');
  }

  function openWeightSheet(id: string): void {
    weightSheet = buildWeightSheet(app, currentCat()!, id, ++opened);
    show('weight');
  }

  const actions: ProfileActions = {
    create: () => openEditor(null),
    edit: () => openEditor(currentCat()),
    toggleMenu(open) { menuOpen = open; render(); },
    changeTheme(value) {
      if (!app.Storage.canMutate()) { app.Storage.notifyWriteBlocked(); return; }
      menuOpen = false;
      if (theme === value) { render(); return; }
      const previous = { theme, page: passportPage, saved: app.state.settings.profileTheme };
      theme = value;
      if (value === 'passport') passportPage = 0;
      app.state.settings.profileTheme = value;
      app.Storage.saveToStorage(false, ok => {
        if (!ok) {
          theme = previous.theme;
          passportPage = previous.page;
          app.state.settings.profileTheme = previous.saved;
        }
        render();
        if (!ok) app.UI.showToast('主题未能保存，档案内容未更改。');
      });
    },
    setPassportPage(page) { passportPage = page; },
    setRange(value) { range = value; render(); },
    addWeight: () => openWeightSheet(''),
    editWeight: openWeightSheet,
    openWeightHistory: () => show('history'),
    saveWeight(form) {
      const { weightKg, ...values } = Object.fromEntries(new FormData(form)) as Record<string, string>;
      const record = { ...values, catId: currentCat()!.id, weightKg: weightKg === '' ? '' : Number(weightKg) };
      app.CatProfile.saveWeight(weightSheet?.id ? { ...record, id: weightSheet.id } : record, (ok, error) => {
        if (!ok) { app.UI.showToast(error!); return; }
        closeForm();
        app.UI.showToast('体重记录已保存');
      });
    },
    deleteWeight(id) {
      const row = app.state.weightRecords.find(record => record.id === id);
      const detail = row ? row.date + ' · ' + weightText(row.weightKg) + ' kg\n' : '';
      app.UI.openConfirm('删除这条体重记录？', detail + '删除后无法恢复。', '删除', () => app.CatProfile.deleteWeight(id, (ok, error) => {
        if (!ok) { app.UI.showToast(error!); return; }
        closeForm();
        app.UI.showToast('体重记录已删除');
      }));
    },
    leaveForm,
    goHome: () => show('home'),
    saveProfile(form) {
      const session = editor!;
      app.CatProfile.saveProfile(session.profile(form), (ok, error, saved) => {
        if (!ok) {
          session.dropStaged();
          render();
          app.UI.showToast(error || '档案保存失败。');
          return;
        }
        activeCatId = saved!.id;
        closeForm();
        app.UI.showToast('猫咪档案已保存');
      });
    },
    deleteProfile() {
      const cat = currentCat();
      if (!cat) return;
      const count = (rows: { catId: string }[]) => (rows || []).filter(row => row.catId === cat.id).length;
      app.UI.openConfirm('删除「' + cat.name + '」的档案？', count(app.state.weightRecords) + ' 条体重记录、' + count(app.state.medicalRecords) +
        ' 条就医记录会一起删除。\n此操作不能撤销，建议先导出完整备份。\n已发布照片不会自动物理删除。', '删除', () => app.CatProfile.deleteProfile(cat.id, (ok, error) => {
        if (!ok) { app.UI.showToast(error!); return; }
        activeCatId = '';
        closeForm();
        app.UI.showToast('猫咪档案及关联体重、就医记录已删除');
      }));
    },
    choosePhoto: file => editor!.choosePhoto(file),
    removePhoto: () => editor!.removePhoto(),
    addInsurancePhotos: files => editor!.addInsurancePhotos(files),
    removeInsurancePhoto: id => editor!.removeInsurancePhoto(id),
    openMedical: (action, id) => ui.openMedical(action, id)
  };

  // ui-profile.js 比 bundle.js 晚加载，会接着用这个对象，补上就医的几个函数。
  const ui = app.CatProfileUI ??= {} as LegacyCatProfileUI;
  Object.assign(ui, {
    mount() { mount(<ProfilePage screen={{ kind: 'blank' }} shell={shell} actions={actions} />); },
    render,
    getMode: () => mode,
    setMode(next: ProfileMode) { mode = next; },
    currentCat,
    medicalRows: cat => medicalRows(app, cat),
    medicalReminder: row => medicalReminder(app, row),
    medicalListTag: row => medicalListTag(app, row)
  } satisfies Partial<LegacyCatProfileUI>);
}
