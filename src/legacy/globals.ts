// 旧代码（js/*.js）都挂在 window.MeowPantry 上。新代码只通过这个目录接触它，
// 旧模块换完一个，就从这里删掉一段。这里只声明新代码用到的部分。

import type { FoodCategory, ForecastItem } from '../core/forecast';

interface LegacyUtils {
  diffDaysFromToday(date: string | undefined, today: string): number | null;
  openShelfDaysRemaining(openedDate: string | undefined, limit: number | undefined, today: string): number | null;
  countsAsMeal(item: ForecastItem): boolean;
  getLocalTodayStr(): string;
  formatNumber(value: number): string;
  formatQuantity(value: number, unit: string): string;
  formatFileSize(bytes: number): string;
}

export type Currency = 'CNY' | 'JPY';

export interface LegacySettings {
  warnDays: number;
  defaultCurrency: Currency;
  dailyFeedGrams: Record<FoodCategory, number>;
  lastBackupDate: string;
  lastCompleteBackupAt: string;
  lastJsonExportAt: string;
  lastLightweightBackupAt: string;
  unsavedChangesCount: number;
}

export interface LegacyState {
  items: ForecastItem[];
  logs: unknown[];
  stockHistory: unknown[];
  cats: unknown[];
  weightRecords: unknown[];
  medicalRecords: { _mpUnrestoredAttachments?: unknown }[];
  settings: LegacySettings;
  storageHealth: { hasPreRestoreSnapshot?: boolean; preRestoreSnapshotTime?: string };
  activeTab: string;
  statusFilter: string;
  pantryHealthFilter: string;
  pantryPage: number;
}

/** 打开确认弹窗时的数据版本；用户确认时数据已变化就不执行。 */
export type Confirmation = { readonly __confirmation: unique symbol };

export interface BackupToken {
  generatedAt: string;
  filename?: string;
  size?: number;
}

export interface PendingBackupExport { token: BackupToken; name: string }

type Done = (ok: boolean) => void;

export interface LegacyStorage {
  canMutate(): boolean;
  notifyWriteBlocked(): void;
  getPreviewSources(): { settings?: string; mixed?: boolean } | null;
  saveToStorage(silent?: boolean, done?: Done, options?: { requireComplete?: boolean; recoveryPoint?: unknown }): void;
  captureConfirmation(): Confirmation;
  confirmationStillCurrent(confirmation: Confirmation): boolean;
  getUnrestoredMedicalAttachments?(): Promise<unknown[]>;
  exportZipBackup(done: (handedOff: boolean, token: BackupToken | string) => void): void;
  exportItemsCsv(): unknown;
  exportLogsCsv(): unknown;
  confirmBackupExport(token: BackupToken, done: (saved: boolean, error?: string) => void): void;
  backupExportTokenCurrent(token: BackupToken): boolean;
  getPreparedRestoreJobs(): Promise<{ jobId: string; state: string }[]>;
  discardRestoreJob(jobId: string): Promise<unknown>;
  savePreRestoreSnapshot(done: (ok: boolean, snapshot?: unknown, error?: string) => void): void;
  restorePreRestoreSnapshot(done: (ok: boolean, writeFailed?: boolean) => void, confirmation: Confirmation): void;
}

export interface ConfirmOptions {
  alternativeLabel?: string;
  backupConfirm?: boolean;
  onAlternative?(): void;
  onCancel?(): void;
  facts?: { label: string; value: string; long?: boolean }[];
}

export interface LegacyUI {
  showToast(message: string, icon?: string): void;
  openConfirm(title: string, message: string, okLabel: string, onConfirm: () => void, options?: ConfirmOptions): void;
  switchTab(tab: string): void;
  renderAll(options?: { resetMissingCategory?: boolean }): void;
  openStockHistoryModal(itemId: string): void;
  showRestoreProgress(kind: 'export'): void;
  hideRestoreProgress(): void;
  isBackupBannerSnoozed(): boolean;
  countExpiringBatches(): number;
  /** 估算备份大小；算好时调用 show（可能是立即，也可能稍后，也可能不调用）。 */
  estimateBackupSize(preview: boolean, writable: boolean, show: (bytes: number) => void): void;
  logStorageDiagnostics(preview: boolean, writable: boolean): void;
  pendingBackupExport?: PendingBackupExport | null;
  // 由新代码提供
  mountSettingsView?(): void;
  renderSettingsView?(): void;
}

export interface LegacyApp {
  Utils: LegacyUtils;
  state: LegacyState;
  Storage: LegacyStorage;
  UI: LegacyUI;
  App: {
    exportCsv(exporter: () => unknown, successMessage: string): void;
    copyTextSummary(): void;
    importBackupFile(file: File, done: () => void): void;
  };
  Forecast: {
    compute(items: ForecastItem[], history: unknown[], dailyFeedGrams: object, today?: string,
      expiryToday?: string): Record<FoodCategory, { missing: (string | undefined)[] }>;
  };
}

export function legacyApp(): LegacyApp {
  return (globalThis as unknown as { MeowPantry: LegacyApp }).MeowPantry;
}
