// 整理「护理与用药提醒」。同一件事只看最近一次记录。

import type { Reminder, RemindersView } from '../ui/daily/types';
import { clockSeconds, isCareLog, knownBrand, nursingProjects, reminderStatus, reminderTone, reminderWindow } from './daily-view';
import { logProduct } from './feeding-amount';
import type { LegacyApp, LegacyLog, LogProduct } from './globals';

interface Due { log: LegacyLog; product: LogProduct; days: number }

/** within：还有几天以内到期的。 */
export function dueReminders(app: LegacyApp, within = reminderWindow): Due[] {
  const { state, Domain, Utils, Storage, getCategoryGroup } = app;
  if (Storage.getPreviewSources()?.mixed) return [];
  const today = Utils.getTodayStr();
  const latest = new Map<string, { log: LegacyLog; product: LogProduct; time: number | null }>();
  for (const log of state.logs) {
    if (!isCareLog(app, log)) continue;
    const product = logProduct(app, log);
    const nursing = Domain.getCareType(log) === 'nursing';
    const subtype = String(log.subtype || product.subtype || '').trim();
    const kind = nursing ? '护理' : getCategoryGroup(log.category) === 'supp' ? '营养品' : /驱虫|外驱|内驱/.test(subtype) ? '驱虫' : '用药';
    const identity = nursing ? (log.careProjects || []).slice().sort() : [product.brand, product.name, log.category];
    const key = JSON.stringify([kind, ...identity].map(value => String(value || '').trim().toLowerCase()));
    const previous = latest.get(key);
    const time = clockSeconds(log);
    if (!previous || log.date > previous.log.date ||
        (log.date === previous.log.date && time !== null && previous.time !== null && time > previous.time)) latest.set(key, { log, product, time });
  }
  return Array.from(latest.values()).flatMap(({ log, product }) => {
    const days = Utils.diffDaysFromToday(log.nextDueDate, today);
    return !log.reminderDone && days !== null && days <= within ? [{ log, product, days }] : [];
  }).sort((a, b) => a.days - b.days);
}

export function buildRemindersView(app: LegacyApp, due: Due[]): RemindersView | null {
  if (!due.length) return null;
  const today = app.Utils.getTodayStr();
  const nursing = due.filter(entry => app.Domain.getCareType(entry.log) === 'nursing').length;
  const urgent = due.filter(entry => entry.days <= 0).slice(0, 2)
    .map(({ product, days }) => `${product.name} ${days < 0 ? `逾期 ${-days} 天` : '今天'}`);
  const others = due.length - urgent.length;
  const overdue = due.filter(entry => entry.days < 0).length;
  return {
    title: `${due.length} 项${nursing === due.length ? '护理' : nursing ? '待办' : '用药'}提醒`,
    overdue: overdue ? overdue + '项逾期' : '',
    summary: [...urgent, ...(others ? [`另 ${others} 项`] : [])].join(' · '),
    tone: reminderTone(due[0]!.days),
    entries: due.map(entry => reminder(app, entry, today))
  };
}

function reminder(app: LegacyApp, { log, product, days }: Due, today: string): Reminder {
  const { Utils, Domain } = app;
  const projects = Domain.getCareType(log) === 'nursing' ? nursingProjects(log, '其他') : null;
  return {
    logId: log.id,
    tone: reminderTone(days),
    state: days < 0 ? 'overdue' : days === 0 ? 'today' : 'future',
    nursingIconHtml: projects && Utils.nursingProjectIcon(projects.length === 1 ? projects[0]! : '其他'),
    brand: knownBrand(product),
    name: product.name,
    projects: projects && projects.length > 1 ? projects.map(name => ({ name, iconHtml: Utils.nursingProjectIcon(name) })) : [],
    status: reminderStatus(days),
    dates: `上次 ${shortDate(app, log.date, today)} · 计划 ${shortDate(app, log.nextDueDate, today)}`
  };
}

/** 今年的写 12/10，其他年份写 2027/1/3。 */
function shortDate({ Utils }: LegacyApp, date: string | undefined, today: string): string {
  if (!date || !Utils.normalizeDateStr(date)) return '—';
  const [year, month, day] = [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
  return (date.slice(0, 4) === today.slice(0, 4) ? '' : year + '/') + `${month}/${day}`;
}
