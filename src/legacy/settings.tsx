// 把设置页接到旧代码上：从 MeowPantry 取数据、交给 SettingsPage 显示，并提供点击后的处理。
// 旧代码照旧调用 UI.renderSettingsView()，调用返回时页面已经更新。

import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { clearAllData, setDailyFeed, setDefaultCurrency, setWarnDays } from '../actions/settings';
import { backupStatus, formatDateTime, formatSnapshotTime, type BackupStatus, type BackupStatusInput } from '../core/backup-status';
import type { FoodCategory } from '../core/forecast';
import { SettingsPage, type SettingsActions, type SettingsView } from '../ui/settings/SettingsPage';
import { legacyApp, type BackupToken } from './globals';

const messageOf = (error: unknown) => (error instanceof Error && error.message) || '未知错误';

export function installSettings(): void {
  const app = legacyApp();
  let root: Root | null = null;
  let clearing = false;
  // 需要等待才知道的内容，拿到后重新显示。
  let medicalPhotos: BackupStatusInput['medicalPhotos'] = 'none';
  let medicalRequest = 0;
  let sizeRequest = 0;
  let backupSize = '';
  let restoreJobs = '';

  function currentBackup(): BackupStatus {
    const { state, Storage, Utils } = app;
    const { settings } = state;
    const warning = document.getElementById('storageWriteWarning');
    const hidden = !warning || warning.classList.contains('hidden-view') || warning.classList.contains('storage-write-warning--transient');
    return backupStatus({
      unsavedChangesCount: settings.unsavedChangesCount,
      lastBackupDate: settings.lastBackupDate || '',
      lastCompleteBackupAt: settings.lastCompleteBackupAt,
      lastJsonExportAt: settings.lastJsonExportAt,
      preview: Boolean(Storage.getPreviewSources()),
      writable: Storage.canMutate(),
      medicalPhotos,
      writeWarning: hidden ? '' : (warning.textContent || '').trim(),
      now: Date.now(),
      formatNumber: Utils.formatNumber
    });
  }

  function pendingExportText(): string {
    const { Storage, UI } = app;
    // 导出后数据又变了，那份文件已经对不上，不能再确认。
    if (UI.pendingBackupExport && !Storage.backupExportTokenCurrent(UI.pendingBackupExport.token)) UI.pendingBackupExport = null;
    const pending = UI.pendingBackupExport;
    if (!pending || !Storage.canMutate() || Storage.getPreviewSources()) return '';
    return `${formatDateTime(new Date(pending.token.generatedAt))} 生成的 ${pending.name}。确认文件已保存到电脑或云盘后再点确认。`;
  }

  function currentView(backup: BackupStatus): SettingsView {
    const { state, Storage, UI, Utils, Forecast } = app;
    const { settings, storageHealth } = state;
    const preview = Storage.getPreviewSources();
    const missing = preview?.mixed ? [] : Forecast.compute(state.items, [], {}, undefined, Utils.getLocalTodayStr()).can.missing;
    const expiring = UI.countExpiringBatches();
    return {
      backup,
      backupSize,
      pendingExport: pendingExportText(),
      restoreJobs,
      undoTime: storageHealth.hasPreRestoreSnapshot ? formatSnapshotTime(storageHealth.preRestoreSnapshotTime) : null,
      settingsUnknown: preview?.settings === '无法核对',
      dailyFeed: {
        dry: settings.dailyFeedGrams.dry ?? 0, can: settings.dailyFeedGrams.can ?? 0, freeze: settings.dailyFeedGrams.freeze ?? 0
      },
      missingWeight: missing.length
        ? { text: `${Utils.formatQuantity(missing.length, '批')}湿粮未填净含量，未计入预测`, firstId: missing[0] ?? '' } : null,
      warnDays: settings.warnDays,
      expiringCount: expiring > 0 ? Utils.formatNumber(expiring) : '',
      currency: settings.defaultCurrency || 'CNY',
      clearing
    };
  }

  function show(backup = currentBackup()): void {
    root ??= createRoot(document.getElementById('viewSettings')!);
    const view = currentView(backup);
    flushSync(() => root!.render(<SettingsPage view={view} actions={actions} />));
  }

  // 设置按钮上的小圆点和首页横幅还是旧页面的元素，跟着备份状态一起更新。
  function updateReminders(backup: BackupStatus): void {
    const dot = document.getElementById('backupNoticeDot');
    if (dot) {
      if (backup.showDot) {
        dot.textContent = '';
        dot.title = '有尚未备份的本地更改';
        dot.setAttribute('aria-label', dot.title);
      }
      dot.classList.toggle('hidden-view', !backup.showDot);
    }
    const banner = document.getElementById('unbackedBanner');
    const text = app.UI.isBackupBannerSnoozed() ? '' : backup.banner;
    banner?.classList.toggle('hidden-view', !text);
    const bannerText = document.getElementById('unbackedBannerText');
    if (bannerText && backup.showDot) bannerText.textContent = text;
  }

  function refresh(): void {
    const backup = currentBackup();
    show(backup);
    updateReminders(backup);
  }

  function render(): void {
    const { state, Storage, UI, Utils } = app;
    const preview = Boolean(Storage.getPreviewSources());
    const writable = Storage.canMutate();

    const request = ++medicalRequest;
    const incomplete = !preview && state.medicalRecords.some(row =>
      Array.isArray(row._mpUnrestoredAttachments) && row._mpUnrestoredAttachments.length);
    medicalPhotos = incomplete ? 'checking' : 'none';

    // 大小可能已经算过，会立即给出；否则算好后再补上。
    const size = ++sizeRequest;
    let shown = false;
    backupSize = '';
    UI.estimateBackupSize(preview, writable, bytes => {
      if (size !== sizeRequest) return;
      backupSize = '备份文件约 ' + Utils.formatFileSize(bytes);
      if (shown) refresh();
    });

    refresh();
    shown = true;

    if (incomplete && Storage.getUnrestoredMedicalAttachments) {
      const confirmation = Storage.captureConfirmation();
      const finish = (result: number | 'failed') => {
        if (request !== medicalRequest || !Storage.confirmationStillCurrent(confirmation)) return;
        medicalPhotos = result;
        refresh();
      };
      Storage.getUnrestoredMedicalAttachments().then(missing => finish(missing.length), () => finish('failed'));
    }

    const showJobs = (text: string) => {
      if (typeof document === 'undefined' || text === restoreJobs) return;
      restoreJobs = text;
      refresh();
    };
    Storage.getPreparedRestoreJobs().then(jobs => {
      const ready = jobs.filter(job => job.state === 'ready').length;
      showJobs(jobs.length ? `${jobs.length} 个未发布恢复任务仍在暂存（${ready} 个已校验、${jobs.length - ready} 个未完成）；` +
        '当前权威数据未改变，可清除暂存后重新选择备份文件。' : '');
    }, error => showJobs('恢复任务状态读取失败：' + messageOf(error)));

    UI.logStorageDiagnostics(preview, writable);
  }

  function blocked(): boolean {
    if (app.Storage.canMutate()) return false;
    app.Storage.notifyWriteBlocked();
    return true;
  }

  function commitDailyFeed(category: FoodCategory, text: string): string {
    if (!app.Storage.canMutate()) return text;
    if (setDailyFeed(app, category, text) === 'changed') app.UI.renderAll();
    return String(app.state.settings.dailyFeedGrams[category] ?? 0);
  }

  function recordBackupConfirmation(token: BackupToken, name: string): void {
    const { Storage, UI } = app;
    Storage.confirmBackupExport(token, (saved, error) => {
      if (UI.pendingBackupExport?.token === token) UI.pendingBackupExport = null;
      render();
      UI.showToast(saved ? '已记录你确认保存' + name : error || '未能记录备份确认，完整备份提醒仍保留');
    });
  }

  function askBackupSaved(token: BackupToken, name: string): void {
    const { UI, Utils } = app;
    UI.pendingBackupExport = null; // 新导出的取代之前还没确认的
    // 只在这次打开页面期间保留：数据没变时，备份卡片里可以补确认。
    const later = () => {
      UI.pendingBackupExport = { token, name };
      render();
    };
    UI.openConfirm('备份文件存好了吗？', '到浏览器的下载列表里看一眼。没找到就选「稍后确认」，之后在备份卡片里补。', '已经存好',
      () => recordBackupConfirmation(token, name), {
        alternativeLabel: '稍后确认', backupConfirm: true, onAlternative: later, onCancel: later,
        facts: token.filename ? [
          { label: '文件名', value: token.filename, long: true },
          { label: '文件大小', value: Utils.formatFileSize(token.size ?? 0) }
        ] : []
      });
  }

  const actions: SettingsActions = {
    backUp() {
      const { Storage, UI } = app;
      // 喂食量刚改完、还停在输入框里就点备份：先存下来，备份里才有新数字。
      const field = document.activeElement?.closest<HTMLInputElement>('[data-daily-feed]');
      if (field) {
        field.value = commitDailyFeed(field.dataset.dailyFeed as FoodCategory, field.value);
        const standalone = (navigator as { standalone?: boolean }).standalone ||
          window.matchMedia?.('(display-mode: standalone)').matches;
        if (standalone) field.blur();
      }
      const name = 'ZIP 完整备份';
      UI.showRestoreProgress('export');
      Storage.exportZipBackup((handedOff, token) => {
        UI.hideRestoreProgress();
        if (handedOff) askBackupSaved(token as BackupToken, name);
        else UI.showToast(typeof token === 'string' && token ? token : `未能发起${name}导出，请重试`);
      });
    },
    importFile(input) {
      const file = input.files?.[0];
      if (file) app.App.importBackupFile(file, () => { input.value = ''; });
    },
    confirmPendingExport() {
      const pending = app.UI.pendingBackupExport;
      if (pending) recordBackupConfirmation(pending.token, pending.name);
    },
    discardRestoreJobs() {
      const { Storage, UI } = app;
      Storage.getPreparedRestoreJobs().then(jobs => {
        if (!jobs.length) return;
        UI.openConfirm('清除未确认的恢复暂存？', `将删除 ${jobs.length} 个尚未发布的恢复任务及其暂存文件；当前权威业务数据不会改变。`, '清除暂存', () => {
          Promise.all(jobs.map(job => Storage.discardRestoreJob(job.jobId))).then(() => {
            render();
            UI.showToast('已清除未发布的恢复暂存');
          }).catch(error => UI.showToast('暂存清理失败：' + messageOf(error)));
        });
      }).catch(error => UI.showToast('无法读取恢复任务：' + messageOf(error)));
    },
    undoOverwrite() {
      const { Storage, UI, state } = app;
      const confirmation = Storage.captureConfirmation();
      const time = formatSnapshotTime(state.storageHealth.preRestoreSnapshotTime) || '最近一次';
      UI.openConfirm('撤销上次操作？', `将用 ${time} 的快照覆盖当前数据，此时间之后新增或修改的内容会丢失。`, '确认撤销', () => {
        Storage.restorePreRestoreSnapshot((ok, writeFailed) => {
          if (ok) {
            UI.renderAll();
            UI.showToast('已撤销上次操作并恢复快照');
          } else if (!writeFailed) UI.showToast('未找到可用的本地快照');
        }, confirmation);
      }, { alternativeLabel: '取消' });
    },
    exportItems: () => app.App.exportCsv(app.Storage.exportItemsCsv, '已导出库存盘点表 CSV'),
    exportLogs: () => app.App.exportCsv(app.Storage.exportLogsCsv, '已导出每日记录 CSV'),
    copySummary: () => app.App.copyTextSummary(),
    openHistory: () => app.UI.openStockHistoryModal(''),
    commitDailyFeed,
    selectWarnDays(days) {
      const { UI, Utils } = app;
      if (blocked()) return;
      setWarnDays(app, days, ok => { if (ok) UI.showToast('临期预警已设为 ' + Utils.formatQuantity(days, '天')); });
      UI.renderAll();
    },
    showExpiring() {
      const { state, UI } = app;
      state.statusFilter = 'expiring';
      state.pantryHealthFilter = '';
      state.pantryPage = 1;
      UI.switchTab('pantry');
      UI.renderAll({ resetMissingCategory: true });
    },
    selectCurrency(currency) {
      const { UI } = app;
      if (blocked()) return;
      setDefaultCurrency(app, currency, ok => { if (ok) UI.showToast('默认币种已设为' + (currency === 'JPY' ? '日元' : '人民币')); });
      UI.renderAll();
    },
    clearAll() {
      const { Storage, UI } = app;
      const confirmation = Storage.captureConfirmation();
      const setClearing = (busy: boolean) => { clearing = busy; show(); };
      UI.openConfirm('清空全部本地数据？', '将清空库存、每日记录、流水，以及猫咪档案、体重和就医记录；提醒天数、币种、每日喂食量等偏好设置会保留。' +
        '清空前会自动保留一份本地恢复快照，可在设置页撤销；也建议先导出完整备份。', '确认清空', () => {
        clearAllData(app, confirmation, {
          started: () => setClearing(true),
          cleared: () => UI.renderAll(),
          done(result, error) {
            if (result === 'changed-since-confirm') {
              UI.showToast('数据已变化，请重新确认清空。');
              return;
            }
            setClearing(false);
            if (result === 'snapshot-failed') {
              UI.showToast(error || '恢复快照未能保存，已取消清空。');
              return;
            }
            UI.renderAll();
            // 保存失败时，存储层会进入保护状态并显示自己的提示。
            if (result === 'saved') UI.showToast('本地数据已清空（如需找回可在设置页点撤销上次操作）');
          }
        });
      });
    }
  };

  // ui.js 比 bundle.js 晚加载，这里先建好对象，它会接着用。
  app.UI ??= {} as typeof app.UI;
  app.UI.mountSettingsView = () => show();
  app.UI.renderSettingsView = render;
}
