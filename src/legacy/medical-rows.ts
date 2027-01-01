// 首页就医卡的内容。前三个函数旧的就医页面也在用。

import type { MedicalCardView } from '../ui/profile/types';
import type { LegacyApp, LegacyCat, LegacyVisit } from './globals';

const daysUntil = (date: string, today: string) => Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
const tones: Record<string, string> = { 治疗中: 'treating', 观察中: 'treating', 已康复: 'done' };
const awaitsFollowUp = (row: LegacyVisit) => Boolean(row.followUpDate && !row.reminderCompleted);

/** 从新到旧。 */
export function medicalRows(app: LegacyApp, cat: LegacyCat): LegacyVisit[] {
  return (app.state.medicalRecords || []).filter(row => row.catId === cat.id)
    .sort((a, b) => String(b.visitDate || '').localeCompare(String(a.visitDate || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

/** 到了提醒时间就返回「3 天后复诊」之类，否则为空。 */
export function medicalReminder(app: LegacyApp, row: LegacyVisit): string {
  if (!awaitsFollowUp(row)) return '';
  const days = daysUntil(row.followUpDate!, app.Utils.getLocalTodayStr());
  if (!Number.isFinite(days) || (days >= 0 && (row.reminderDays == null || days > Number(row.reminderDays)))) return '';
  return days < 0 ? '复诊已逾期 ' + -days + ' 天' : days === 0 ? '今天复诊' : days + ' 天后复诊';
}

/** 列表上的小标签：有没完成的复诊就显示日期（跨年带年份），过了日子写逾期几天；否则显示康复状态，「不适用」不显示。
    reminded：旁边的提醒已经写了逾期几天，标签照旧写日期。 */
export function medicalListTag(app: LegacyApp, row: LegacyVisit, reminded = false): { text: string; tone: string; pill: string } | null {
  if (awaitsFollowUp(row)) {
    const date = String(row.followUpDate), today = app.Utils.getLocalTodayStr(), days = daysUntil(date, today);
    if (days < 0 && !reminded) return { text: '复诊已逾期 ' + -days + ' 天', tone: 'overdue', pill: 'overdue' };
    const sameYear = date.slice(0, 4) === today.slice(0, 4);
    return { text: '待复诊 ' + (sameYear ? date.slice(5) : date), tone: 'treating', pill: 'reminder' };
  }
  const status = row.recoveryStatus;
  if (!status || status === '不适用') return null;
  return { text: status, tone: tones[status] ?? 'none', pill: status === '已康复' ? 'paid' : 'pending' };
}

export function buildMedicalCard(app: LegacyApp, cat: LegacyCat): MedicalCardView {
  const rows = medicalRows(app, cat);
  const pending = rows.filter(awaitsFollowUp);
  const year = app.Utils.getLocalTodayStr().slice(0, 4);
  const latest = rows[0];
  return {
    thisYear: rows.filter(row => String(row.visitDate || '').slice(0, 4) === year).length,
    treating: rows.filter(row => row.recoveryStatus === '治疗中').length,
    followUps: pending.length,
    reminders: pending.filter(row => row.reminderDays != null).map(row => ({ row, text: medicalReminder(app, row) }))
      .filter(entry => entry.text).map(({ row, text }) => ({ id: row.id, text: text + ' · ' + row.title })),
    latest: latest ? { id: latest.id, title: latest.title, date: latest.visitDate, tag: medicalListTag(app, latest, latest.reminderDays != null && !!medicalReminder(app, latest)) } : null
  };
}
