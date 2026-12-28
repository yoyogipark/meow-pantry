// 设置页的操作：检查 → 改数据 → 保存，并告诉界面结果。这里不碰页面，提示和刷新由界面处理。

import type { FoodCategory } from '../core/forecast';
import type { Confirmation, Currency, LegacyApp } from '../legacy/globals';

type Saved = (ok: boolean) => void;

export function setWarnDays({ state, Storage }: LegacyApp, days: number, saved: Saved): void {
  state.settings.warnDays = days;
  Storage.saveToStorage(false, saved);
}

export function setDefaultCurrency({ state, Storage }: LegacyApp, currency: Currency, saved: Saved): void {
  state.settings.defaultCurrency = currency;
  Storage.saveToStorage(false, saved);
}

/** 只接受不带符号和小数点的整数克数。从今天起生效，以前的日子仍和当时的目标比。 */
export function setDailyFeed({ state, Storage, Domain }: LegacyApp, category: FoodCategory, text: string): 'invalid' | 'unchanged' | 'changed' {
  const grams = Number(text);
  if (!/^[0-9]+$/.test(text) || !Number.isSafeInteger(grams)) return 'invalid';
  if (grams === state.settings.dailyFeedGrams[category]) return 'unchanged';
  const past = Domain.keepPastFeedGrams(state.settings, state.logs);
  if (past.length) state.settings.pastFeedGrams = past;
  state.settings.dailyFeedGrams[category] = grams;
  Storage.saveToStorage();
  return 'changed';
}

export type ClearResult = 'changed-since-confirm' | 'snapshot-failed' | 'saved' | 'save-failed';

/**
 * 清空业务数据，保留偏好设置。先存一份可撤销的快照，存不下就不清空。
 * cleared 在内存数据清空后立即调用，done 在保存结束后调用。
 */
export function clearAllData({ state, Storage, UI }: LegacyApp, confirmation: Confirmation,
  report: { started(): void; cleared(): void; done(result: ClearResult, error?: string): void }): void {
  if (!Storage.confirmationStillCurrent(confirmation)) {
    report.done('changed-since-confirm');
    return;
  }
  report.started();
  Storage.savePreRestoreSnapshot((ok, snapshot, error) => {
    if (!ok || !Storage.canMutate()) {
      report.done('snapshot-failed', error);
      return;
    }
    state.items = [];
    state.logs = [];
    state.stockHistory = [];
    // 猫咪档案、体重和就医也是本机数据；快照里留有一份，撤销时会恢复。
    state.cats = [];
    state.weightRecords = [];
    state.medicalRecords = [];
    // 餐单里写着商品、出门日期和给帮忙的人的留言，不是偏好设置
    delete state.settings.mealPlans;
    // 以前的每日喂食量是给以前的记录看的，记录没了就不用留
    delete state.settings.pastFeedGrams;
    // 备份记录说的是被清空的数据，一起清掉（撤销时恢复）。预警天数、币种、每日喂食量保留。
    Object.assign(state.settings, {
      lastBackupDate: '', lastCompleteBackupAt: '', lastJsonExportAt: '', lastLightweightBackupAt: '', unsavedChangesCount: 0
    });
    UI.pendingBackupExport = null;
    // 静默保存：空数据不算「待备份的改动」。
    Storage.saveToStorage(true, saved => report.done(saved ? 'saved' : 'save-failed'),
      { requireComplete: true, recoveryPoint: snapshot });
    report.cleared();
  });
}
