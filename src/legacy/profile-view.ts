// 把档案和体重记录整理成页面要显示的内容。

import { isCalendarDate } from '../core/dates';
import { mixColors, weightChart, weightsInRange, weightText, type WeightRange } from '../core/weight-chart';
import type { PassportStamp, PassportView } from '../ui/passport/types';
import type { FridgeView, ProfileFields, WeightCardView, WeightHistoryView, WeightSheetView } from '../ui/profile/types';
import type { LegacyApp, LegacyCat, LegacyWeight } from './globals';

const signed = (difference: number, plus: string, minus: string) => (difference > 0 ? plus : minus) + weightText(Math.abs(difference)) + ' kg';
const knownSex = (cat: LegacyCat) => cat.sex === 'male' || cat.sex === 'female' ? cat.sex : '';

export function weightsOf(app: LegacyApp, cat: LegacyCat): LegacyWeight[] {
  return app.CatProfile.sortWeights((app.state.weightRecords || []).filter(row => row.catId === cat.id));
}

export function ageText(app: LegacyApp, cat: LegacyCat): string {
  const age = cat.birthDate ? app.CatProfile.ageAt(cat.birthDate, app.Utils.getLocalTodayStr()) : null;
  return age ? age.years + '岁' + age.months + '个月' : '年龄待补充';
}

export function buildFridge(app: LegacyApp, cat: LegacyCat, weights: LegacyWeight[], photoUrl: string): FridgeView {
  const { CatProfile } = app;
  const today = app.Utils.getLocalTodayStr();
  const birthDate = cat.birthDate || '';
  const age = birthDate ? CatProfile.ageAt(birthDate, today) : null;
  const next = birthDate ? CatProfile.birthdayCountdown(birthDate, today) : null;
  let progress = 0;
  if (age && next && next.days > 0) {
    const previous = CatProfile.birthdayStamps(birthDate, today).at(-1)?.date ?? birthDate;
    const total = (Date.parse(next.date + 'T00:00:00Z') - Date.parse(previous + 'T00:00:00Z')) / 86400000;
    const passed = CatProfile.daysSince(previous, today);
    if (total > 0 && passed != null) progress = Math.max(0, Math.min(100, passed / total * 100));
  }
  return {
    photoUrl, age, birthDate, name: cat.name, sex: knownSex(cat), breed: String(cat.breed || ''), sterilized: cat.sterilized === true,
    weight: weights[0] ? weightText(weights[0].weightKg) : '',
    birthday: age && next ? { age: age.years + (next.days === 0 ? 0 : 1), days: next.days, date: next.date } : null,
    birthdayProgress: progress
  };
}

export function buildWeightCard(app: LegacyApp, cat: LegacyCat, weights: LegacyWeight[], range: WeightRange, compact: boolean): WeightCardView {
  const shown = weightsInRange(weights, range, app.Utils.getLocalTodayStr());
  const [latest, previous] = weights;
  const difference = latest && previous ? Number(latest.weightKg) - Number(previous.weightKg) : 0;
  return {
    range,
    hasRecords: weights.length > 0,
    change: latest && Number.isFinite(difference) && difference !== 0
      ? { up: difference > 0, text: '较上次 ' + signed(difference, '+', '-'), date: latest.date } : null,
    chart: shown.length ? weightChart(shown, compact) : null,
    chartLabel: cat.name + '体重趋势，共' + shown.length + '条记录',
    empty: weights.length ? { title: '所选时间范围暂无记录', hint: '试试其他时间范围查看记录。' }
      : { title: '还没有体重记录', hint: '每月称一次，就能看到' + cat.name + '长大。' }
  };
}

export function buildWeightSheet(app: LegacyApp, cat: LegacyCat, id: string, key: number): WeightSheetView {
  const today = app.Utils.getLocalTodayStr();
  const record = (app.state.weightRecords || []).find(row => row.id === id);
  const [latest, previous] = weightsOf(app, cat).filter(row => row.id !== record?.id);
  const difference = latest && previous ? Number(latest.weightKg) - Number(previous.weightKg) : 0;
  return {
    key, today, id: record?.id ?? '', date: record?.date || today, weightKg: String(record?.weightKg ?? ''), note: record?.note ?? '',
    last: latest ? { weight: weightText(latest.weightKg), change: difference ? signed(difference, '↑ +', '↓ -') : '' } : null
  };
}

function timeAgo(days: number | null): { number: string; text: string } {
  if (days == null || days <= 0) return { number: '', text: '今天' };
  if (days <= 30) return { number: String(days), text: '天前' };
  if (days < 365) return { number: String(Math.floor(days / 30)), text: '个月前' };
  return { number: String(Math.floor(days / 365)), text: '年前' };
}

export function buildWeightHistory(app: LegacyApp, cat: LegacyCat): WeightHistoryView {
  const rows = weightsOf(app, cat);
  const today = app.Utils.getLocalTodayStr();
  const ago = (row: LegacyWeight) => timeAgo(app.CatProfile.daysSince(row.date, today));
  const latest = rows[0], first = rows.at(-1);
  const name = cat.name || '猫咪';
  return {
    catName: cat.name,
    subtitle: name + ' · ' + (first ? '从 ' + first.date + ' 开始记录' : '还没有称重'),
    latest: latest ? weightText(latest.weightKg) : '',
    lastTime: latest ? ago(latest) : { number: '', text: '—' },
    rows: rows.map((row, index) => {
      const { number, text } = ago(row);
      const note = String(row.note ?? '').trim();
      return {
        id: row.id, date: row.date, weight: weightText(row.weightKg), note,
        when: (number && number + ' ') + text + (row === first && rows.length > 1 ? ' · 首次' : ''),
        label: row.date + '，' + row.weightKg + ' 千克，' + (note && '备注：' + row.note + '，') + '编辑记录',
        color: mixColors(['#D9662F', '#F2B58C'], rows.length > 1 ? index / (rows.length - 1) : 0)
      };
    })
  };
}

// ---- 护照 ----

export function pinyinOf(name: string | undefined): string {
  const text = String(name || '').trim();
  if (/^[A-Za-z][A-Za-z -]*$/.test(text)) return text.toUpperCase().replace(/\s+/g, ' ');
  return text === '阳阳' ? 'YANG YANG' : '';
}

/** 只有真实发生过的事才有印章：日期有效、不晚于今天、不早于出生。 */
function stampsOf(app: LegacyApp, cat: LegacyCat, today: string): PassportStamp[] {
  const id = String(cat.id || 'profile');
  const happened = (date: string | undefined): date is string => isCalendarDate(date) && date <= today;
  const born = happened(cat.birthDate) ? cat.birthDate : '';
  const sinceBirth = (date: string | undefined): date is string => happened(date) && date >= born;
  const stamps: (PassportStamp & { order: number })[] = [];
  if (born) {
    stamps.push({ id: 'birth:' + id, type: 'birth', date: born, label: '出生纪念', order: 0 });
    for (const { age, date } of app.CatProfile.birthdayStamps(born, today)) {
      stamps.push({ id: 'birthday:' + id + ':' + age, type: 'birthday', age, date, label: '生日纪念', order: 6 });
    }
  }
  if (sinceBirth(cat.arrivalDate)) stamps.push({ id: 'arrival:' + id, type: 'arrival', date: cat.arrivalDate, label: '到家纪念', order: 1 });
  if (cat.sterilized === true && sinceBirth(cat.sterilizationDate)) {
    stamps.push({ id: 'sterilization:' + id, type: 'sterilization', date: cat.sterilizationDate, label: '绝育纪念', order: 2 });
  }
  return stamps.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.id.localeCompare(b.id));
}

export function buildPassport(app: LegacyApp, cat: LegacyCat, photoUrl: string): PassportView {
  const today = app.Utils.getLocalTodayStr();
  const index = app.state.cats.findIndex(entry => entry.id === cat.id);
  return {
    photoUrl, today, name: String(cat.name ?? ''), pinyin: pinyinOf(cat.name), ordinal: String(Math.max(0, index) + 1).padStart(3, '0'),
    sex: knownSex(cat), birthDate: cat.birthDate || '', breed: String(cat.breed || ''), coatColor: String(cat.coatColor || ''),
    sterilized: cat.sterilized, stamps: stampsOf(app, cat, today)
  };
}

export function profileFields(cat: Partial<LegacyCat>): ProfileFields {
  const text = (value: unknown) => value == null ? '' : String(value);
  return {
    name: text(cat.name), pinyin: pinyinOf(cat.name), breed: text(cat.breed), sex: text(cat.sex), coatColor: text(cat.coatColor),
    birthDate: text(cat.birthDate), arrivalDate: text(cat.arrivalDate),
    sterilized: typeof cat.sterilized === 'boolean' ? String(cat.sterilized) : '', sterilizationDate: text(cat.sterilizationDate),
    chipNumber: text(cat.chipNumber), allergies: text(cat.allergies), notes: text(cat.notes),
    insuranceCompany: text(cat.insuranceCompany), insurancePercent: text(cat.insurancePercent),
    insuranceContractNumber: text(cat.insuranceContractNumber), insuranceProduct: text(cat.insuranceProduct),
    insuranceStartDate: text(cat.insuranceStartDate), insuranceEndDate: text(cat.insuranceEndDate)
  };
}
