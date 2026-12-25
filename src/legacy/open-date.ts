// 选开封日期时的检查和说明。

import type { OpenDateView } from '../ui/dialogs/types';
import type { LegacyApp, LegacyItem } from './globals';

export function openingDateProblem(app: LegacyApp, date: string): string {
  const day = app.Utils.normalizeDateStr(date);
  if (!day) return '请选择开封日期';
  return day > app.Utils.getTodayStr() ? '开封日期不能晚于今天' : '';
}

const presets: [number, string][] = [[0, '今天'], [-1, '昨天'], [-3, '3天前'], [-7, '1周前']];

/** said：说明里写的日期；日期框被清空时保留上一个。 */
export function buildOpenDate(app: LegacyApp, item: LegacyItem | undefined, date: string, said: string): OpenDateView {
  const { Utils } = app, today = Utils.getTodayStr(), error = openingDateProblem(app, date), limit = Number(item?.openDaysLimit) || 0, food = !item || app.isFoodCategory(item.category);
  const produced = Utils.normalizeDateStr(item?.prodDate), left = limit > 0 && !error ? Utils.openShelfDaysRemaining(date, limit) : null;
  return {
    date, max: today, error,
    warning: error ? '' : [produced && date < produced && '早于生产日期，请确认', left !== null && left < 0 && `按这个日期，${food ? '开封保鲜期已过期' : '开封后使用期限已过'}`].filter(Boolean).join(' · '),
    presets: presets.map(([days, label]) => {
      const day = Utils.shiftDaysFromDate(today, days);
      return { days, label, date: day, active: day === date };
    }),
    message: said ? {
      day: said === today ? `今天（${said}）` : ` ${said} `,
      rest: !food ? limit > 0 ? '，并按这个日期计算使用期限。' : '；未设置开封后使用期限，不计算到期。' : limit > 0 ? '，并按这个日期计算保鲜倒计时。' : '；未设置开封保鲜期，不计算保鲜倒计时。'
    } : null
  };
}
