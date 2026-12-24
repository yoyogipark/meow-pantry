// 每日记录的操作：删除和撤销。不问用户、不碰页面；弹窗和提示在 src/legacy/log-actions.ts。

import type { LegacyApp, LegacyLog } from '../legacy/globals';

/** 这条记录扣过库存或开封余量。 */
export const tookStock = (log: LegacyLog) => Boolean(log.flavorChange || log.portionChange || Number(log.deductedUnit) > 0 || Number(log.deductedFrac) > 0);

/** 删除一条记录并保存。giveBack 先把库存退回去；退不回去就不删，返回 false。 */
export function removeLog({ state, Storage }: LegacyApp, log: LegacyLog, giveBack: (() => boolean) | null, saved: (ok: boolean) => void): boolean {
  if (giveBack && !giveBack()) return false;
  state.logs = state.logs.filter(entry => entry.id !== log.id);
  Storage.saveToStorage(false, saved);
  return true;
}
