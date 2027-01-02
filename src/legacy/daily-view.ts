// 整理每日记录首页要显示的内容：日历、快捷喂食、合计、明细。

import { parseAttributes } from '../ui/components/Markup';
import type { PlanFood, PlanSlot } from '../core/meal-plan';
import type { DailyAsk, DailyHomeView, DailyRecord, DayTotals, RecordReminder, RecordType, ReminderTone, TotalCell, WeekView } from '../ui/daily/types';
import { asksOn } from './auto-feed';
import { isSnack } from './feed-draft';
import { correctedAmount, countPieces, isFoodLog, logProduct } from './feeding-amount';
import type { FeedingAmount, LegacyApp, LegacyLog, LogProduct } from './globals';
import { bookOf, comparedPlan, dayTargets, foodsToday, isAway, pieceText, plannedOn, sameProduct, slotNames, slotStarts } from './meal-plan';
import { foodCover } from './meal-plan-view';

export const staples = ['dry', 'can', 'freeze'] as const;
export const recordTypes: Record<RecordType, string> = { food: '喂食', medication: '用药', nursing: '护理' };
/** 还有几天以内的提醒算「快到了」。 */
export const reminderWindow = 7;

// ---- 首页和历史页共用 ----

export function recordType({ Domain }: LegacyApp, log: LegacyLog): RecordType {
  const care = Domain.getCareType(log);
  if (log.careProjects?.length || log.careOther || care === 'nursing') return 'nursing';
  return care === 'medication' ? 'medication' : 'food';
}

/** 零食罐、零食冻干和冻干粉末归到「零食」合计，不计入湿粮、冻干口粮。 */
export function mealCategory({ Domain }: LegacyApp, log: LegacyLog): LegacyLog['category'] {
  const snack = !Domain.logCountsAsMeal(log) || (log.category === 'freeze' && isSnack({ category: 'freeze', subtype: Domain.resolveLogProduct(log, true).subtype || log.subtype }));
  return snack ? 'treat' : log.category;
}

export function knownBrand(product: LogProduct): string {
  const brand = String(product.brand || '').trim();
  return brand === '未命名' || brand === '未命名品牌' ? '' : brand;
}

export const nursingProjects = (log: LegacyLog, fallback = '护理') => log.careProjects?.length ? log.careProjects : [log.careOther || fallback];

const pad = (value: number) => String(value).padStart(2, '0');

/** 旧记录里写的时间，换成当天的秒数。 */
export function clockSeconds(log: LegacyLog): number | null {
  let raw = typeof log.time === 'string' ? log.time : '';
  if (!raw && typeof log.timestamp === 'string' && log.timestamp.slice(0, 10) === log.date) raw = log.timestamp.slice(11);
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(raw);
  if (!match) return null;
  const [hours, minutes, seconds] = [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
  return hours > 23 || minutes > 59 || seconds > 59 ? null : hours * 3600 + minutes * 60 + seconds;
}

/** 记录编号里带有创建时间。 */
export function createdAt(log: LegacyLog): Date | null {
  const match = /^log_(\d{13})_\d{1,4}$/.exec(typeof log.id === 'string' ? log.id : '');
  return match ? new Date(Number(match[1])) : null;
}
export const timeLabel = (date: Date) => pad(date.getHours()) + ':' + pad(date.getMinutes());

export const feedingTime = (app: LegacyApp, log: LegacyLog) => isFoodLog(app, log) ? app.Utils.normalizeFeedingDateTime(log.fedAt) : '';

export const reminderTone = (days: number): ReminderTone => days < 0 ? 'danger' : days <= reminderWindow ? 'warning' : '';
export const reminderStatus = (days: number) => days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今天' : `还有 ${days} 天`;

export function careReminder({ Utils }: LegacyApp, log: LegacyLog, type: RecordType, today: string): RecordReminder | null {
  const date = Utils.formatRelativeYearDate(log.nextDueDate, today);
  const days = Utils.diffDaysFromToday(log.nextDueDate, today);
  if (!date || days === null) return null;
  // 以前的日子只写日期：「今天」「4天后」是从现在算的，放在那天里看不懂
  if (log.date < Utils.getFeedingDate()) return { tone: '', date, suffix: '' };
  const tone = reminderTone(days);
  if (type === 'nursing') return { tone, date, suffix: days === 0 ? '今天' : days > 0 ? days + '天后' : `已逾期 ${-days} 天` };
  return { tone, date, suffix: tone ? reminderStatus(days) : (log.reminderDays ?? 0) > 0 ? log.reminderDays + '天后' : '' };
}

/** 营养品、药品和护理才有提醒。 */
export const isCareLog = ({ getCategoryGroup, Domain }: LegacyApp, log: LegacyLog) =>
  Domain.getCareType(log) === 'nursing' || ['supp', 'med'].includes(getCategoryGroup(log.category)) || log.mealSlot === 'care';

export const dateLabel = ({ Utils }: LegacyApp, date: string) => Utils.formatSentenceDate(date) + ' ' + Utils.getWeekdayName(date);

// ---- 首页 ----

const unreadable = '每日记录无法核对。';

export function buildHomeView(app: LegacyApp, logsByDate: Map<string, LegacyLog[]>, selected: string, today: string, weekEnd: string): Omit<DailyHomeView, 'mealPlan' | 'restock'> {
  const { Storage } = app;
  const preview = Storage.getPreviewSources();
  // 凌晨 2 点前，前一天还在喂，也按今天显示
  const feeding = app.Utils.getFeedingDate(), isToday = selected === today || selected === feeding;
  const beforeDawn = selected === today && feeding < today && !preview ? dawnView(app, feeding, selected) : null;
  // 只有今天放着餐单时，才把餐单里有的去掉；看以前的日子可能要补记，照样都列
  const planned = selected === feeding && !preview ? foodsToday(app, feeding) : null;
  const home = { dateLabel: dateLabel(app, selected), week: weekView(app, logsByDate, selected, today, weekEnd), isToday, beforeDawn, quickFeedTitle: !isToday ? '补记' : planned ? '临时加喂' : '快捷喂食' };
  if (preview?.logs === '无法核对') {
    return { ...home, week: { ...home.week, hidden: true }, quickFeed: [], totals: unreadable, counts: '无法核对', records: unreadable };
  }
  // 新的记录存在前面；明细按先后顺序显示
  const logs = (logsByDate.get(selected) || []).slice().reverse();
  const counts = { food: 0, medication: 0, nursing: 0 };
  for (const log of logs) counts[recordType(app, log)]++;
  return {
    ...home,
    // 凌晨喂的记到前一天，在这一页点了看不到刚记的，先收起来
    quickFeed: preview?.mixed || beforeDawn ? [] : quickFeed(app, planned ?? []),
    totals: preview?.mixed ? '数据来源不一致或无法核对，统计暂不可用。' : dayTotals(app, logs, selected, isToday),
    counts: (Object.keys(recordTypes) as RecordType[]).filter(type => counts[type])
      .map(type => `${recordTypes[type]} ${app.Utils.formatQuantity(counts[type], '次')}`).join(' · '),
    records: withAsks(app, logs, selected)
  };
}

function dawnView(app: LegacyApp, feeding: string, today: string): DailyHomeView['beforeDawn'] {
  const book = bookOf(app), shop = book.enabled && book.plans.length > 0 && !isAway(app, today), hour = app.FEEDING_DAY_START_HOUR;
  return { date: feeding, title: shop ? `凌晨 ${hour} 点开门` : `新的一天从凌晨 ${hour} 点开始`, text: `现在喂的还算 ${app.Utils.formatFeedingDate(feeding)}的`, shop };
}

function weekView(app: LegacyApp, logsByDate: Map<string, LegacyLog[]>, selected: string, today: string, end: string): WeekView {
  const { Utils } = app;
  const start = Utils.shiftDaysFromDate(end, -6);
  return {
    title: weekTitle(start, end),
    isLatest: end >= today,
    includesToday: start <= today && today <= end,
    hidden: false,
    days: Array.from({ length: 7 }, (_, index) => {
      const date = Utils.shiftDaysFromDate(start, index);
      const count = logsByDate.get(date)?.length ?? 0;
      return {
        date, weekday: Utils.getWeekdayName(date).slice(-1), day: Number(date.slice(-2)),
        label: `${dateLabel(app, date)}，${Utils.formatQuantity(count, '条记录')}`, hasRecord: count > 0, selected: date === selected
      };
    })
  };
}

function weekTitle(start: string, end: string): string {
  const [startYear, startMonth, startDay] = start.split('-').map(Number);
  const [endYear, endMonth, endDay] = end.split('-').map(Number);
  if (startYear !== endYear) return `${startYear}/${startMonth}/${startDay}–${endYear}/${endMonth}/${endDay}`;
  if (startMonth !== endMonth) return `${startYear}年 · ${startMonth}/${startDay}–${endMonth}/${endDay}`;
  return `${startYear}年${startMonth}月 · ${startDay}–${endDay}日`;
}

function quickFeed(app: LegacyApp, planned: readonly PlanFood[]): DailyHomeView['quickFeed'] {
  const { state, Domain, getCategoryGroup, isFoodCategory } = app;
  const rows = state.items.filter(item => getCategoryGroup(item.category) !== 'supplies' && !planned.some(food => food.category === item.category && sameProduct(food, item))).map(item => {
    const expired = Domain.stockExpiryEntries(item).map(entry => entry.evaluation.status === 'expired');
    // 开封且知道余量的最前，其次开封的，再次食品
    const score = (item.isOpened ? ((item.openRemainFraction ?? 0) > 0 ? 100 : 60) : 0) + (isFoodCategory(item.category) ? 20 : 0);
    return { item, score, days: Domain.evaluateItem(item).effectiveDays, usable: expired.includes(false), partlyExpired: expired.includes(true) };
  }).filter(row => row.usable).sort((a, b) => b.score - a.score || a.days - b.days);
  return rows.slice(0, 5).map(({ item, partlyExpired }) => {
    const sameName = rows.filter(row => row.item.name === item.name);
    let label = item.name;
    if (sameName.length > 1) {
      label += ` · 批次 ${sameName.findIndex(row => row.item === item) + 1}` + (item.batchCode ? ' · 购入渠道 ' + item.batchCode
        : item.expDate ? ' · 到期日期 ' + item.expDate : item.location ? ' · ' + item.location : '');
    }
    return { itemId: item.id, label: label + (partlyExpired ? ' · 含已过期开封件' : '') };
  });
}

function dayTotals(app: LegacyApp, logs: LegacyLog[], selected: string, isToday: boolean): DayTotals {
  const { Utils, UI, CATEGORIES } = app;
  const totals = { dry: 0, can: 0, freeze: 0, treat: 0 };
  const loose: LegacyLog[] = [], unknown: LegacyLog[] = [];
  for (const log of logs) {
    const category = mealCategory(app, log);
    if (!isFoodLog(app, log) || !(category in totals)) continue;
    const { grams } = UI.getFeedingAmount(log);
    if (grams === null) (category === 'treat' ? loose : unknown).push(log);
    else totals[category as keyof typeof totals] += grams;
  }
  // 零食不设目标，换不成克就直接写几粒、几根
  const { pieces, rest } = countPieces(app, loose);
  unknown.push(...rest);
  const unknownNames = [...new Set(unknown.map(log => logProduct(app, log).name).filter(Boolean))];
  const away = isAway(app, selected), targets = dayTargets(app, selected), planned = away || plannedOn(app, selected);
  const closest = planned && !away && !isToday ? comparedPlan(app, selected) : '';
  const isYesterday = !isToday && selected === Utils.shiftDaysFromDate(Utils.getTodayStr(), -1);
  return {
    title: isToday ? '今日合计' : isYesterday ? '昨日合计' : '当日合计',
    isToday,
    dateTag: isToday ? selected < Utils.getLocalTodayStr() ? `算到凌晨 ${app.FEEDING_DAY_START_HOUR} 点` : '' : Utils.formatFeedingDate(selected) + (away ? ' · 出门' : ' · 已结束'),
    cells: staples.map((category): TotalCell => {
      const eaten = totals[category];
      const target = Number(targets[category]);
      const hasTarget = target > 0;
      const over = hasTarget && eaten > target ? '超' + Utils.formatQuantity(eaten - target, '克') : '';
      const percent = Math.round(eaten / target * 100) + '%';
      return {
        category,
        label: CATEGORIES[category].label,
        iconHtml: Utils.getCategoryIcon(category, 16),
        grams: Utils.formatNumber(eaten, 0),
        isZero: !(eaten > 0),
        target: hasTarget ? '/' + Utils.formatQuantity(target, '克') : '',
        over,
        percent: hasTarget ? Math.min(100, eaten / target * 100) : 0,
        status: isToday || !hasTarget ? null : eaten <= 0 ? { key: 'none', label: '未喂', note: '—' }
          : over ? { key: 'over', label: '超量', note: over }
            : eaten >= target * 0.9 ? { key: 'ok', label: '达标', note: percent } : { key: 'low', label: '偏少', note: percent }
      };
    }),
    treats: [...totals.treat > 0 ? [{ number: Utils.formatNumber(totals.treat, 0), unit: 'g' }] : [], ...pieces],
    unknown: unknown.length ? (unknownNames.length ? unknownNames.join('、') + '的' : '') + '份量无法换算，未计入合计' : '',
    compared: away ? '出门，不比目标' : !planned ? '对比每日喂食量' : isToday ? '对比餐单' : closest ? closest === '餐单' ? '对比餐单' : `对比「${closest.replace(/餐单$/, '')}」餐单` : '没有相符的餐单',
    planned,
    noTargets: !planned && !staples.some(category => Number(targets[category]) > 0)
  };
}

/** 还没选是哪一罐的那几顿，排在各自的餐次里。 */
function withAsks(app: LegacyApp, logs: LegacyLog[], date: string): (DailyRecord | DailyAsk)[] {
  const asks = new Map(asksOn(app, date).map(ask => ['ask_' + ask.slot, ask]));
  const holders = Array.from(asks, ([id, { slot }]) => ({ id, date, mealSlot: slot, auto: false, category: 'can', brand: '', name: '', itemId: '' }) as LegacyLog);
  return sortedRecords(app, [...logs, ...holders]).flatMap((log): (DailyRecord | DailyAsk)[] => {
    const ask = asks.get(log.id);
    return ask ? [{ key: log.id, ask: ask.slot, name: slotNames[ask.slot] + '的罐头', cover: foodCover(app, ask.food, undefined) }] : dailyRecords(app, log, app.UI.getFeedingAmount(log));
  });
}

/** 按时间先后；没有时间的排后面，按餐次排。 */
export function sortedRecords(app: LegacyApp, logs: LegacyLog[]): LegacyLog[] {
  const { Utils } = app;
  const slots = Utils.mealSlotOptions().map(slot => slot.id).filter(id => id !== 'care').concat('other');
  const rank = (log: LegacyLog) => {
    const type = recordType(app, log);
    if (type !== 'food') return slots.length + (type === 'nursing' ? 1 : 0);
    const index = slots.indexOf(Utils.normalizeMealSlot(log.mealSlot));
    return index < 0 ? slots.indexOf('other') : index;
  };
  const time = (log: LegacyLog) => {
    const fed = feedingTime(app, log);
    if (fed) return fed + ':00';
    // 补上的不知道几点喂的，按那一餐开始的时间排
    if (log.auto !== undefined) return `${log.date}T${pad(slotStarts[Utils.normalizeMealSlot(log.mealSlot) as PlanSlot] ?? 23)}:00:00`;
    const created = createdAt(log);
    if (created) return `${created.getFullYear()}-${pad(created.getMonth() + 1)}-${pad(created.getDate())}T${timeLabel(created)}:${pad(created.getSeconds())}`;
    const seconds = clockSeconds(log);
    const date = Utils.normalizeDateStr(log.date);
    return seconds !== null && date ? `${date}T${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds % 3600 / 60))}:${pad(seconds % 60)}` : '';
  };
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return logs.map(log => ({ log, time: time(log), rank: rank(log) })).sort((a, b) =>
    (a.time && b.time ? compare(a.time, b.time) : a.time ? -1 : b.time ? 1 : a.rank - b.rank) ||
    compare(String(a.log.id || ''), String(b.log.id || '')) || compare(JSON.stringify(a.log), JSON.stringify(b.log))).map(row => row.log);
}

/** 一次做几项护理时，每项显示一行。 */
function dailyRecords(app: LegacyApp, log: LegacyLog, amount: FeedingAmount): DailyRecord[] {
  const { Utils, state } = app;
  const type = recordType(app, log);
  const product = logProduct(app, log);
  const brand = knownBrand(product);
  const slot = Utils.mealSlotOptions().find(option => option.id === Utils.normalizeMealSlot(log.mealSlot));
  const shownAmount = type === 'nursing' ? String(log.amount || '').trim() || '1次' : log.scoops ? pieceText(app, log.scoops, '勺') : dailyAmount(app, log, amount);
  const converted = type === 'nursing' ? amount.secondary ?? '' : showsConversion(app, log) ? amount.secondary ?? '' : '';
  const parts = /^((?:约)?(?:\d[\d,]*(?:\.\d+)?(?:\/\d+)?|半))(\s*[a-zA-Z一-鿿].*)$/.exec(shownAmount);
  const cover = type === 'nursing' ? null : coverOf(app, log);
  const record = (name: string, index: number): DailyRecord => ({
    key: [log.id, state.logs.indexOf(log), index].join('|'),
    logId: log.id,
    type,
    name,
    tooltip: [name, log.note].filter(Boolean).join(' · '),
    cover,
    nursingIconHtml: type === 'nursing' ? Utils.nursingProjectIcon(name) : '',
    outcome: type === 'medication' && log.medicationOutcome ? app.getMedicationOutcomeInfo(log.medicationOutcome) : null,
    slot: type === 'food' ? slot?.id ?? '' : type,
    slotLabel: type === 'food' ? slot?.label || '其他' : recordTypes[type],
    brand: type === 'nursing' ? '' : brand,
    reminder: type === 'nursing' || isCareLog(app, log) ? careReminder(app, log, type, Utils.getTodayStr()) : null,
    note: String(log.note ?? '').trim(),
    amount: parts ? { number: parts[1]!, unit: parts[2]!, converted } : { number: shownAmount, unit: '', converted },
    time: recordTime(app, log)
  });
  if (type !== 'nursing') return [record(product.name, 0)];
  const projects = log.careProjects?.filter(Boolean) ?? [];
  return (projects.length ? projects : [log.careOther || '护理']).map(record);
}

// 明细里零食和其他食品按原样显示份量，不换算成克
const showsConversion = (app: LegacyApp, log: LegacyLog) => !isFoodLog(app, log) || (staples as readonly string[]).includes(log.category);
const dailyAmount = (app: LegacyApp, log: LegacyLog, amount: FeedingAmount) =>
  showsConversion(app, log) || /^(约\s*)?\d+(?:\.\d+)?\s*(kg|千克|g|克)$/i.test(String(log.amount || '').trim()) ? amount.primary : correctedAmount(app, log);

function coverOf(app: LegacyApp, log: LegacyLog): DailyRecord['cover'] {
  const product = logProduct(app, log, true);
  const attributes = parseAttributes(app.Utils.photoAttributes(app.getItemCoverSrc(product), product));
  return { src: attributes.src ?? '', photoId: attributes['data-photo-id'], category: attributes['data-photo-category'] };
}

function recordTime(app: LegacyApp, log: LegacyLog): DailyRecord['time'] {
  const fed = feedingTime(app, log);
  if (fed) {
    return { label: fed.slice(11), title: '实际喂食时间：' + fed.replace('T', ' '), nextDay: fed.slice(0, 10) === app.Utils.shiftDaysFromDate(log.date, 1) };
  }
  if (log.auto) return { label: '按餐单补', title: '这一顿没有记，按餐单补上的', nextDay: false };
  const created = createdAt(log);
  if (!created) return null;
  // 喂食写明是记录的时间，不是喂的时间
  if (isFoodLog(app, log)) return { label: '记录 ' + timeLabel(created), title: '由记录 ID 推算的创建时间；实际喂食时间未知', nextDay: false };
  return careTime(app, log, created);
}

/** 护理和用药没有单独填时间，就用记录的时间：第二天凌晨 2 点前记的算当晚，再晚就是补记，不知道几点做的。 */
export function careTime({ Utils, FEEDING_DAY_START_HOUR }: LegacyApp, log: LegacyLog, created: Date): NonNullable<DailyRecord['time']> {
  const day = Utils.formatDateObj(created), date = Utils.normalizeDateStr(log.date), title = '记录时间：' + day + ' ' + timeLabel(created);
  const nextDay = day === Utils.shiftDaysFromDate(date, 1) && created.getHours() < FEEDING_DAY_START_HOUR;
  return { label: day === date || nextDay ? timeLabel(created) : '补记', title, nextDay };
}
