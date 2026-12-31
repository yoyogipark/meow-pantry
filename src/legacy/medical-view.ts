// 把就医记录整理成页面要显示的内容；提交时再把表单换回记录。

import { expensesDiffer, expenseTotal, filterVisits, visitTotals, visitTypeLabel, type Visit, type VisitFilter } from '../core/medical';
import { weightText } from '../core/weight-chart';
import type { MedicalDetailView, MedicalEditorView, MedicalFields, MedicalHistoryView, Money, PhotosView } from '../ui/medical/types';
import type { LegacyApp, LegacyCat, LegacyVisit } from './globals';
import { medicalListTag, medicalRows } from './medical-rows';

const text = (value: unknown) => value == null ? '' : String(value);
/** 只有空白的内容当作没填。 */
const filled = (value: unknown) => text(value).trim() ? text(value) : '';

export function moneyTools({ Utils }: LegacyApp): Money {
  return {
    parse: value => Utils.parseAmount(value),
    plain: value => Utils.formatCurrency(value, '', { plain: true }),
    withSymbol: (value, currency) => Utils.formatCurrency(value, currency),
    symbol: currency => Utils.currencySymbol(currency)
  };
}

function amountOf(app: LegacyApp, value: unknown): number | null {
  const amount = app.Utils.parseAmount(value);
  return amount !== null && amount >= 0 ? amount : null;
}

function toVisit(app: LegacyApp, row: LegacyVisit): Visit {
  return {
    id: row.id, title: row.title, hospital: text(row.hospital), date: text(row.visitDate), type: text(row.visitType), recovery: text(row.recoveryStatus),
    claim: app.Medical.normalizeInsuranceStatus(row.insuranceStatus), currency: row.currency || '未标明币种',
    total: amountOf(app, row.totalCost), paid: amountOf(app, row.paidAmount),
    text: [row.title, row.hospital, row.reason, row.examItems, row.examResults, row.diagnosis, row.treatment, row.prescriptions, row.advice, row.notes].join(' ')
  };
}

function monthTitle(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  return match ? match[1] + '年' + Number(match[2]) + '月' : '日期未知';
}

export function buildMedicalHistory(app: LegacyApp, cat: LegacyCat, filter: VisitFilter, filterOpen: boolean): MedicalHistoryView {
  const rows = medicalRows(app, cat);
  const visits = rows.map(row => toVisit(app, row));
  const shown = filterVisits(visits, filter);
  const thisYear = app.Utils.getLocalTodayStr().slice(0, 4);
  const months: (MedicalHistoryView['months'][number] & { month: string })[] = [];
  for (const visit of shown) {
    const month = visit.date.slice(0, 7);
    if (months.at(-1)?.month !== month) months.push({ month, title: monthTitle(month), rows: [] });
    months.at(-1)!.rows.push({
      id: visit.id, title: visit.title, date: visit.date, type: visitTypeLabel(visit.type), claim: visit.claim,
      meta: [visit.hospital, visit.total !== null && app.Utils.formatCurrency(visit.total, rows.find(row => row.id === visit.id)!.currency)].filter(Boolean).join(' · '),
      tag: medicalListTag(app, rows.find(row => row.id === visit.id)!)
    });
  }
  return {
    subtitle: (cat.name || '猫咪') + ' · ' + (rows.length ? '共 ' + rows.length + ' 条就医记录' : '还没有就医记录'),
    hasRecords: rows.length > 0, filter, filterOpen, months, totals: visitTotals(shown),
    years: [...new Set(visits.map(visit => visit.date.slice(0, 4)).filter(Boolean))].sort().reverse(),
    visitsThisYear: visits.filter(visit => visit.date.slice(0, 4) === thisYear).length
  };
}

function buildFee(app: LegacyApp, row: LegacyVisit): MedicalDetailView['fee'] {
  const money = (value: unknown) => app.Utils.formatCurrency(value, row.currency);
  const { claim, total, paid } = toVisit(app, row);
  const expenses = (row.expenses ?? []).filter(item => item && (filled(item.name) || item.amount != null));
  if (!expenses.length && total === null && claim === '未申请') return null;
  const own = app.Medical.selfPaid(row);
  const sum = expenseTotal(expenses.map(item => amountOf(app, item.amount) ?? 0));
  return {
    claim, claimDate: text(row.claimDate), paidDate: text(row.paidDate), claimNumber: filled(row.claimNumber),
    expenses: expenses.map(item => ({ name: item.name, amount: money(item.amount) })), expensesTotal: money(total ?? sum),
    differs: expensesDiffer(total, (row.expenses ?? []).map(item => amountOf(app, item.amount))),
    result: claim === '已到账' ? [paid !== null && '赔付 ' + money(paid), own !== null && '自付 ' + money(own)].filter(Boolean).join(' · ') : ''
  };
}

const reminderText = (days: number | null | undefined) =>
  days == null ? '不提醒' : days === 0 ? '当天提醒' : days === 1 ? '前一天提醒' : '提前 ' + days + ' 天提醒';

export function buildMedicalDetail(app: LegacyApp, cat: LegacyCat, row: LegacyVisit, photos: PhotosView): MedicalDetailView {
  const { Utils } = app;
  const { total } = toVisit(app, row);
  const followUpDate = text(row.followUpDate);
  const daysLeft = Math.round((Date.parse(followUpDate + 'T00:00:00Z') - Date.parse(Utils.getLocalTodayStr() + 'T00:00:00Z')) / 86400000);
  return {
    id: row.id, photos, subtitle: (cat.name || '猫咪') + '的就医记录', title: row.title || '就医记录', type: visitTypeLabel(row.visitType),
    date: text(row.visitDate), dateText: row.visitDate ? Utils.formatDateWeekday(row.visitDate) : '', hospital: filled(row.hospital), reason: filled(row.reason),
    weight: text(amountOf(app, row.weightKg)), total: total === null ? '' : Utils.formatCurrency(total, row.currency),
    diagnosis: filled(row.diagnosis), examItems: filled(row.examItems), examResults: filled(row.examResults), treatment: filled(row.treatment),
    prescriptions: filled(row.prescriptions), advice: filled(row.advice), fee: buildFee(app, row),
    followUp: {
      id: row.id, date: followUpDate, shortDate: followUpDate.slice(0, 4) === Utils.getLocalTodayStr().slice(0, 4) ? followUpDate.slice(5) : followUpDate, weekday: followUpDate && Utils.getWeekdayName(followUpDate), daysLeft: Number.isFinite(daysLeft) ? daysLeft : null,
      done: Boolean(row.reminderCompleted), reminder: reminderText(row.reminderDays), notes: text(row.notes).trim(),
      recovery: row.recoveryStatus && row.recoveryStatus !== '不适用' ? row.recoveryStatus : ''
    }
  };
}

export function buildMedicalEditor(app: LegacyApp, cat: LegacyCat, row: Partial<LegacyVisit>): Omit<MedicalEditorView, 'key' | 'photos' | 'photoProgress'> {
  const money = (value: unknown) => value == null ? '' : app.Utils.formatCurrency(value, '', { plain: true }) || String(value);
  const currency = row.currency || app.state.settings.defaultCurrency;
  const fields: MedicalFields = {
    visitDate: row.visitDate || app.Utils.getLocalTodayStr(), visitType: text(row.visitType), hospital: text(row.hospital), title: text(row.title), reason: text(row.reason),
    diagnosis: text(row.diagnosis), weightKg: text(row.weightKg), treatment: text(row.treatment), prescriptions: text(row.prescriptions),
    examItems: text(row.examItems), examResults: text(row.examResults), advice: text(row.advice),
    currency: currency === 'CNY' ? 'CNY' : 'JPY', totalCost: money(row.totalCost), insuranceStatus: app.Medical.normalizeInsuranceStatus(row.insuranceStatus),
    claimDate: text(row.claimDate), claimNumber: text(row.claimNumber), paidAmount: money(row.paidAmount), paidDate: text(row.paidDate),
    recoveryStatus: row.recoveryStatus || '不适用', followUpDate: text(row.followUpDate), reminderDays: text(row.reminderDays),
    reminderCompleted: row.reminderCompleted ? 'on' : undefined, notes: text(row.notes)
  };
  return {
    fields, creating: !row.id, subtitle: row.id ? [row.visitDate, row.hospital].filter(Boolean).join(' · ') : '', allergies: text(cat.allergies),
    expenses: (row.expenses ?? []).map(item => ({ name: text(item.name), amount: money(item.amount) })),
    hospitals: [...new Set(medicalRows(app, cat).map(visit => visit.hospital).filter((name): name is string => Boolean(name)))]
  };
}

/** 表单 → 要保存的记录。填了却不是数字的金额留成 NaN，由保存前的检查提示。 */
export function readMedicalForm(app: LegacyApp, form: HTMLFormElement): Partial<LegacyVisit> {
  const data = new FormData(form);
  const value = (name: string) => text(data.get(name)).trim();
  const number = (input: string) => input.trim() ? app.Utils.parseAmount(input) ?? NaN : null;
  const texts = Object.fromEntries(['visitDate', 'visitType', 'title', 'hospital', 'reason', 'examItems', 'examResults', 'diagnosis', 'treatment', 'prescriptions', 'advice',
    'currency', 'insuranceStatus', 'claimDate', 'claimNumber', 'paidDate', 'followUpDate', 'recoveryStatus', 'notes'].map(name => [name, value(name)]));
  const amounts = data.getAll('expenseAmount');
  return {
    ...texts, weightKg: number(value('weightKg')), totalCost: number(value('totalCost')), paidAmount: number(value('paidAmount')),
    expenses: data.getAll('expenseName').map((name, index) => ({ name: text(name).trim(), amount: number(text(amounts[index])) }))
      .filter(item => item.name || item.amount !== null),
    reminderDays: value('followUpDate') && value('reminderDays') ? Number(value('reminderDays')) : null, reminderCompleted: data.has('reminderCompleted')
  };
}

export const kilograms = (value: number) => weightText(value) + 'kg';
