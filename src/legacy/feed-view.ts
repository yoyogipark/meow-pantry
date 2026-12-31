// 把草稿整理成记录弹窗要显示的内容。

import type { BatchView, ChipView, ChoiceRow, FeedOption, FeedView, PortionChip, RatingChip } from '../ui/feed/types';
import {
  canSwapPack, canSwitchFlavor, canUseGrams, canUseScoops, chosenItem, defaultUnit, deduction, feedMode, homemadeId, inGrams, inScoops, otherProject, selectableBatches, suggestedReminder, tookFlavorStock, type FeedDraft
} from './feed-draft';
import { countsBySticks, countsWhole, inCurrentUnit, measureOf, normalizeAmount, parsePortion, pillUnit, portionDetail, stockLeft, unitGrams, usageUnitOf, withGrams } from './feed-portion';
import type { LegacyApp, LegacyItem, LegacyLog } from './globals';
import { coverOf } from './pantry-cards';
import { usageModes } from '../ui/usageModes';

type Parts<Key extends keyof FeedView> = Pick<FeedView, Key>;
const joined = (parts: (string | undefined | false)[], separator: string) => parts.filter(Boolean).join(separator);
const plain = (value: string, label = value): FeedOption => ({ value, label });

// ---- 时间和餐次 ----

function buildWhen(app: LegacyApp, draft: FeedDraft): Parts<'time' | 'meal' | 'attribution' | 'backfill'> {
  const { Utils } = app, { slot, date, careType } = draft, care = slot === 'care';
  const actual = Utils.normalizeFeedingDateTime(draft.time), day = actual.slice(0, 10);
  const dayBefore = actual ? Utils.shiftDaysFromDate(day, -1) : '';
  const mismatched = Boolean(actual && date !== day && date !== dayBefore), early = Boolean(actual && Number(actual.slice(11, 13)) < app.FEEDING_DAY_START_HOUR);
  const untimed = Boolean(draft.editId && !actual);
  const options = Utils.mealSlotOptions(), meal = options.find(option => option.id === slot);
  const late = !draft.editId && Boolean(date) && date !== (care ? Utils.getTodayStr() : Utils.getFeedingDate());
  return {
    time: { display: actual ? Utils.formatFeedingDateTime(actual) : '未填写', date: Utils.formatFeedingDate(date) || date || '选择日期', dateLabel: care ? '日期' : '归属日期' },
    meal: {
      label: care ? '记录类型' : '餐次时段', icon: meal?.icon ?? '',
      text: care ? { supplement: '营养品', nursing: '护理', medication: '用药' }[careType] : meal?.label || (slot === 'other' ? '原餐次' : slot),
      choices: options.map(({ id, label, icon }) => ({ id, icon, label: id === 'care' ? '用药·营养·护理' : label, active: id === slot }))
    },
    attribution: {
      shown: !care && (untimed || mismatched || early || Boolean(actual && date !== day)), choosing: draft.choosingDate, canChange: !untimed && !mismatched && Boolean(actual),
      hint: mismatched ? '日期不一致，请核对' : '计入' + Utils.formatFeedingDate(date) + (untimed ? ' · 未填写喂食时间' : ''),
      choices: actual ? [dayBefore, day].map(value => ({ date: value, label: Utils.formatFeedingDate(value, day), active: value === date })) : []
    },
    backfill: late ? `正在补记 ${Utils.formatFeedingDate(date)} ${Utils.getWeekdayName(date)}` : ''
  };
}

// ---- 商品 ----

/** 「2g/袋 · 余11袋」。写了一件多重，就不再写总共多少克。 */
function balanceText(app: LegacyApp, item: LegacyItem): string {
  const measure = measureOf(item);
  // 片剂、胶囊写还剩几片，「1盒 + 0.6盒」看不出来
  if (measure && measure.unit !== 'ml' && item.quantity > 0) return `${app.Utils.formatNumber(measure.size)}${measure.unit}/${item.unit} · 余${app.Utils.formatNumber(stockLeft(item) * measure.size, 1)}${measure.unit}`;
  const { Utils } = app, each = Utils.formatItemSpec({ ...item, spec: '' }), left = item.quantity > 0 ? Utils.formatStockBalance(item) : '已核销';
  return each ? `${each}/${item.unit || '件'} · ${left.replace(/（约[^）]*）$/, '')}` : left;
}

function buildBatch(app: LegacyApp, item: LegacyItem): BatchView {
  const { Utils, Domain } = app;
  const name = joined([item.brand, item.name], ' ');
  const balance = balanceText(app, item), category = app.CATEGORIES[item.category].label;
  const badges: BatchView['badges'] = [];
  if (item.quantity > 0) {
    const opened = Domain.isStockOpened(item), { status } = Domain.evaluateItem(item);
    badges.push({ label: opened ? '已开封' : '未开封', tone: opened ? 'opened' : 'neutral' });
    if (status === 'expired') badges.push({ label: '已过期', tone: 'danger' });
    else if (status === 'expiring') badges.push({ label: '临期', tone: 'warning' });
  }
  const detail = joined([item.spec, item.batchCode, item.expDate && '到期日期 ' + Utils.formatListDate(item.expDate, ''), item.location], ' · ');
  const label = joined([name, joined([category, balance, ...badges.map(badge => badge.label)], ' · '), detail], ' · ');
  return {
    id: item.id, name, balance, badges, label, cover: cover(app, item), iconHtml: Utils.getCategoryIcon(item.category, 20),
    search: [label, item.spec, ...(item.flavors ?? []).map(flavor => flavor.name)].join(' ').toLowerCase()
  };
}
/** 可以选的批次。打开弹窗、换类型时整理一次就够。 */
export const buildBatches = (app: LegacyApp, draft: FeedDraft): BatchView[] => selectableBatches(app, feedMode(draft)).map(item => buildBatch(app, item));

/** 混合口味里喂的是哪种：剩多少、开没开封。 */
function flavorChoices(app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): Pick<FeedView['flavor'], 'options' | 'rows'> {
  const { Utils, Domain } = app, none = plain('', '请选择口味');
  if (draft.oldFlavor && !canSwitchFlavor(app, draft)) return { options: [none, plain(draft.oldFlavor.id, draft.oldFlavor.name)], rows: [{ value: draft.oldFlavor.id, label: draft.oldFlavor.name }] };
  const entries = item ? Domain.stockExpiryEntries(item) : [], unit = item?.unit ?? '';
  // 编辑时：原来那种喂完了也还能选回去；没扣过库存的，喂完了的也能选
  const free = Boolean(draft.oldFlavor) && !tookFlavorStock(app, draft);
  const flavors = (item?.flavors ?? []).map(flavor => {
    const open = entries.find(entry => entry.flavor === flavor && entry.opened), stale = (open?.evaluation.openRemaining ?? 0) < 0;
    // 开着的那件只写实际剩的，和没分口味的商品一样：「余1罐 + 1/2罐」
    const left = countsBySticks(item) && flavor.quantity > 0 ? '余' + Utils.formatQuantity(stockLeft(flavor), unit)
      : Utils.formatStockBalance({ unit, isOpened: true, quantity: flavor.quantity, openRemainFraction: flavor.openRemainFraction } as LegacyItem).replace('余 ', '余');
    return { flavor, left, stale, opened: Boolean(open), empty: !(flavor.quantity > 0) };
  });
  return {
    options: [none, ...flavors.map(({ flavor, left, stale }) => plain(flavor.id, flavor.name + ' · ' + left + (stale ? ' · 开封已过期，请先处理' : '')))],
    rows: flavors.slice().sort((a, b) => Number(a.empty) - Number(b.empty) || Number(b.opened) - Number(a.opened)).map(({ flavor, left, stale, opened, empty }): ChoiceRow => ({
      value: flavor.id, label: flavor.name, left: empty ? '喂完了' : left, disabled: empty && !free && flavor.id !== draft.oldFlavor?.id,
      badge: empty ? null : stale ? { label: '开封已过期', tone: 'danger' } : opened ? { label: '已开封', tone: 'opened' } : null
    }))
  };
}

function cover(app: LegacyApp, item: LegacyItem) {
  const found = coverOf(app, item);
  return found.src ? found : null;
}

/** 过期提醒：整批到期和只是开封的放久了分开写。 */
function expiredText(app: LegacyApp, { category, unit }: LegacyItem, food: boolean, wholeBatch: boolean): string {
  if (!food) return wholeBatch ? '这一批已过期，不建议继续使用' : '开封后使用期限已过，不建议继续使用';
  return (wholeBatch ? `这批${unit === '罐' ? '罐头' : app.CATEGORIES[category].label}已过期` : `开封的这${unit || '件'}已过保鲜期`) + '，不建议继续喂食';
}

function buildStock(app: LegacyApp, draft: FeedDraft, batches: BatchView[]): Parts<'stock' | 'flavor' | 'expired' | 'manual'> {
  const { Utils, Domain } = app, { care, careType, locked, homemade } = draft;
  const mode = feedMode(draft), item = chosenItem(app, draft), supplement = careType === 'supplement';
  const query = draft.search.trim().toLowerCase(), found = batches.filter(batch => batch.search.includes(query)).length;
  const fixed = draft.fixedProduct && item, manual = !draft.itemId && draft.manual;
  const selected = item ? buildBatch(app, item) : null;
  const food = mode === 'food', status = item && item.quantity > 0 ? Domain.evaluateItem(item) : null;
  // status.status 是 'expired' 时，整批到期和开封的放久了都有可能，要看天数
  const expired = status !== null && status.expDays !== null && status.expDays < 0, openExpired = !expired && status !== null && status.openRemaining !== null && status.openRemaining < 0;
  const hasFlavor = Boolean(draft.oldFlavor || item?.flavors);
  return {
    stock: {
      locked, pickerShown: !fixed && !manual, selected, batches,
      fixed: fixed ? {
        name: joined([item.brand, item.name], ' ') || '原记录批次', note: app.CATEGORIES[item.category].label + ' · ' + balanceText(app, item), cover: cover(app, item),
        iconHtml: Utils.getCategoryIcon(item.category), label: care ? supplement ? '营养品' : '药品' : '喂食商品'
      } : null,
      placeholder: draft.itemId && locked ? '原记录批次' : batches.length ? '请选择在库商品' : '暂无在库商品',
      kept: draft.itemId && (item || locked) && !batches.some(batch => batch.id === draft.itemId) ? { id: draft.itemId, label: selected?.label ?? '原记录批次' } : null,
      count: found ? found + ' 个在库批次' : query ? '暂无匹配的在库批次' : '暂无在库批次',
      manualChoices: [
        { id: '', title: '记录未入库' + (mode === 'medication' ? '药品' : supplement && care ? '营养品' : '商品'), note: food ? '填写品牌、品名 · 不扣库存' : '填写名称、用量 · 不扣库存' },
        ...food ? [{ id: homemadeId, title: '记录自制 / 无品牌食物', note: '只填食物名 · 不扣库存' }] : []
      ]
    },
    flavor: {
      shown: hasFlavor, fixed: Boolean(draft.oldFlavor) && !canSwitchFlavor(app, draft), ...flavorChoices(app, draft, item)
    },
    expired: { shown: expired || openExpired, text: item && (expired || openExpired) ? expiredText(app, item, food, expired) : '', canSwap: !draft.fixedProduct },
    manual: {
      shown: manual, homemade, title: homemade ? '记录自制 / 无品牌食物' : care ? supplement ? '记录未入库营养品' : '记录未入库药品' : '记录未入库商品',
      brandRequired: !care && !homemade, brandPlaceholder: care ? '例如：辉瑞 / 勃林格殷格翰' : '例如：喵梵思',
      nameLabel: care ? supplement ? '营养品名称' : '药品名称' : homemade ? '食物名称' : '商品名', nameRequired: mode !== 'nursing',
      namePlaceholder: care ? supplement ? '填写营养品名称' : '例如：大宠爱 / 福来恩 / 拜宠清' : homemade ? '例如：自制鸡肉鲜食' : '例如：小灶猫饭'
    }
  };
}

// ---- 份量 ----

const packagePortions = [['0.25', '1/4', 1 / 4], ['0.34', '1/3', 1 / 3], ['0.5', '半', 1 / 2], ['1', '1', 1]] as const;

/** 除了几分之几件，还能点哪些份量。 */
function otherPortions(app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): [portion: string, text?: string][] {
  const { care } = draft, category = item?.category ?? draft.category, unit = item?.unit ?? (care ? '支' : ''), usageUnit = usageUnitOf(app, item);
  if (care) {
    if (!item) return [['1份'], ['2份']];
    const pill = pillUnit(app, item);
    if (pill) return [...pill === '片' ? [['半片'] as [string]] : [], ['1' + pill], ['2' + pill]];
    if (category === 'med') return [['2' + unit]];
    if (category !== 'supp') return [];
    if (item.subtype === '粉剂' || usageUnit === '勺') return [['半勺'], ['1勺'], ['2勺']];
    if (item.subtype === '液体' || usageUnit === 'ml' || /^(ml|毫升)$/i.test(unit)) return [['1ml'], ['2ml'], ['1泵']];
    const pills = ['片', '粒'];
    if (['片剂', '胶囊'].includes(item.subtype ?? '') || pills.includes(unit)) {
      const dose = pills.includes(usageUnit) ? usageUnit : pills.includes(unit) ? unit : '粒';
      return [['1' + dose], ['2' + dose]];
    }
    return [['1份'], ['2份']];
  }
  if (inScoops(draft, item)) return [['半勺'], ['1勺'], ['2勺'], ['3勺']];
  if (inGrams(app, draft, item)) return [['20g'], ['30g'], ['50g'], [Math.round(unitGrams(app, item)) + 'g', '整' + unit]];
  return presets(app, draft, item).filter(preset => !packagePortions.some(([key]) => key === preset)).map((preset): [string] => [preset])
    .concat(ownUnits(draft, item) && !countsBySticks(item) && usageUnit && !['g', 'ml'].includes(usageUnit) ? countPortions(item!, usageUnit) : []);
}
/** 勺、支可以喂一半；块、粒、根、条不拆开喂，给 1 和 2，一件不够 2 个的只给 1。 */
function countPortions(item: LegacyItem, usageUnit: string): [portion: string][] {
  if (!countsWhole(usageUnit)) return [['半' + usageUnit], ['1' + usageUnit]];
  const perItem = Number(item.feedUsagePerItem);
  return perItem > 0 && perItem < 2 ? [['1' + usageUnit]] : [['1' + usageUnit], ['2' + usageUnit]];
}
/** 零食、冻干选过形态后，按自己的单位给选项。 */
const ownUnits = ({ care }: FeedDraft, item: LegacyItem | undefined) => !care && Boolean(item?.subtype) && (item!.category === 'treat' || item!.category === 'freeze');
function presets(app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): string[] {
  const category = item?.category ?? draft.category, all = app.FEED_PORTION_PRESETS, usageUnit = usageUnitOf(app, item);
  if (category === 'supp' || draft.homemade || inGrams(app, draft, item) || inScoops(draft, item)) return [];
  if (countsBySticks(item)) return ['半支', '1支', '2支'];
  // 一次最多扣一袋，比一袋还重的不给；一袋只有几克的，按半袋、1 袋喂
  const weight = unitGrams(app, item), fits = (grams: string[]) => weight ? grams.filter(text => parseFloat(text) <= weight) : grams;
  const inBags = weight > 0 && !fits(all.dry!).length ? ['0.5', '1'] : [];
  // 按克算、或没有自己单位的，仍然给克数
  if (ownUnits(draft, item) && usageUnit && usageUnit !== 'g') return inBags;
  return category === 'can' ? all.can! : inBags.length ? inBags : fits(all[category] ?? all.dry!);
}

function lastPortion(app: LegacyApp, draft: FeedDraft, item: LegacyItem | undefined): { portion: string; text: string } | null {
  const { care, editId } = draft;
  if (!item || (!care && editId) || inScoops(draft, item)) return null;
  const recorded = app.Domain.getLastFedInfoForItem(item, log => (!item.flavors || (Boolean(draft.flavorId) && log.flavorId === draft.flavorId)) &&
    (!care || (log.id !== editId && (log.category === 'med' || log.mealSlot === 'care'))))?.amount, last = recorded && inCurrentUnit(app, recorded, item);
  if (!last || (!care && !normalizeAmount(app, last, item, '').value)) return null;
  if (care) return { portion: last, text: '上次用量：' + last };
  if (item.category === 'can') return { portion: last, text: '上次' };
  const grams = unitGrams(app, item), fraction = parsePortion(app, last, item).fraction ?? 0;
  const inWeight = !countsBySticks(item) && ['dry', 'freeze', 'treat'].includes(item.category) && grams > 0 && fraction > 0;
  return { portion: last, text: '上次 ' + (inWeight ? app.Utils.formatNumber(grams * fraction, 1) + 'g' : last) };
}

function buildChips(app: LegacyApp, draft: FeedDraft): PortionChip[] {
  const { care, editId, portionChoice } = draft, { item, flavor, dose, portion, convertible } = deduction(app, draft);
  const sticks = !care && countsBySticks(item), unit = item?.unit ?? (care ? '支' : '');
  const whole = care || /^(杯|罐|包|盒|支|粒|瓶|袋)$/.test(unit), shown = care ? [] : presets(app, draft, item), last = lastPortion(app, draft, item);
  const cannotUse = (text: string) => {
    if (!sticks || editId) return false;
    const amount = parsePortion(app, text, item);
    return Boolean(item!.flavors && !flavor) || !amount.valid || !(amount.fraction! > 0) || Boolean(app.Domain.planFeedingPortion(item!, flavor, amount).error);
  };
  const chips = [
    { key: 'chipLastPortion', kind: 'last' as const, fraction: null, portion: last?.portion ?? '', text: last?.text ?? '', hidden: !last },
    ...packagePortions.map(([key, short, fraction]) => {
      const text = key === '0.5' && care && (item?.category ?? draft.category) === 'med' && unit === '支' ? '1/2支' : key === '1' || whole ? short + unit : key === '0.5' ? '1/2' : short;
      return { key: text, kind: 'package' as const, fraction, portion: text, text, hidden: care ? !item || item.category === 'supp' || Boolean(pillUnit(app, item)) || !['0.5', '1'].includes(key) : !shown.includes(key) };
    }),
    ...otherPortions(app, draft, item).map(([text, label]) => ({ key: text, kind: 'other' as const, fraction: null, portion: text, text: label ?? text, hidden: false }))
  ].map(chip => ({ ...chip, disabled: !chip.hidden && cannotUse(chip.portion), active: false }));

  // 现在的份量对应哪一个
  if (!dose || !(care || sticks || !draft.automatic)) return chips;
  const visible = chips.filter(chip => !chip.hidden), same = (a: number | undefined, b: number | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 1e-6;
  const active = visible.find(chip => portionChoice && chip.key === portionChoice) ?? visible.find(chip => {
    if (!chip.portion) return false;
    if (inScoops(draft, item)) return draft.amount.trim().replace(/勺$/, '') === (chip.portion === '半勺' ? '0.5' : chip.portion.slice(0, -1));
    if (dose.toLowerCase() === chip.portion.toLowerCase()) return true;
    if (chip.kind === 'package') {
      const written = chip.fraction === 1 / 3 ? ['0.34', '1/3'] : [String(chip.fraction)];
      if (!care && written.includes(dose)) return true;
      if (item) {
        const typed = parsePortion(app, dose, item);
        return dose === withGrams(app, chip.portion, chip.fraction!, item) || (Boolean(typed.valid) && same(typed.fraction, chip.fraction!));
      }
    }
    if (sticks && convertible) {
      const amount = parsePortion(app, chip.portion, item);
      return Boolean(amount.valid) && same(portion!.fraction, amount.fraction);
    }
    return /^\d+(?:\.\d+)?g$/i.test(chip.portion) && dose.toLowerCase().replace(/\s+/g, '').replace(/克$/, 'g') === chip.portion.toLowerCase();
  });
  if (active) active.active = true;
  return chips;
}

/** 没填一包几粒：吃完一包时才扣。开着的、后面还有新的，可以直接换。 */
function recordOnly(app: LegacyApp, draft: FeedDraft, item: LegacyItem): FeedView['deduct']['recordOnly'] {
  const unit = item.unit || '件', swap = canSwapPack(app, draft);
  return { help: swap ? `吃完这${unit}，点右边减 1 ${unit}` : `吃完一${unit}时再扣库存`, swap: swap ? `换新${unit}了 ›` : '' };
}
/** 保存后库存会怎么变，用一句话说明。新开封的不在这里重复，上面「同时记为今天开封」已经写了。 */
function deductMessage(app: LegacyApp, draft: FeedDraft): string {
  const { Utils, Domain } = app;
  const { item, flavor, opening, dose, plan, unit, reason } = deduction(app, draft);
  if (reason) return reason;
  if (!item || !draft.deduct || !plan) return '仅记录喂食，库存和开封余量保持原样';
  if (plan.rollover) return `上一${unit}剩 ${portionDetail(app, item, plan.previous!)} 将用完，再开新${unit}扣 ${portionDetail(app, item, plan.nextUsed!)}`;
  const stock = flavor ?? item, name = flavor ? `【${flavor.name}】` : '', opens = opening.visible && !opening.problem && draft.open;
  const opened = flavor ? Domain.hasSharedSeal(item) ? item.isOpened : Boolean(flavor.openedDate) : item.isOpened;
  const usageUnit = usageUnitOf(app, item), used = plan.used!, before = stockLeft(stock), grams = unitGrams(app, item);
  const usedText = usageUnit && usageUnit !== unit && dose.endsWith(usageUnit) ? `${dose}（约${Utils.formatNumber(used, 2)}${unit}）` : Utils.formatNumber(used, 2) + ' ' + unit;
  const leftText = `（余 ${Utils.formatNumber(before, 2)} ${unit} → ${Utils.formatNumber(Math.max(0, before - used), 2)} ${unit}）`;
  if (!draft.care && countsBySticks(item) && plan.sealedUnits! > 1) return `将从${name}在库扣 ${usedText}${leftText}`;
  const measure = measureOf(item);
  if (measure && !(measure.unit === 'ml' && Number.isInteger(used))) {
    const count = (value: number) => Utils.formatNumber(value * measure.size, 2) + measure.unit;
    return `扣 ${count(used)}，余 ${count(before)} → ${count(Math.max(0, before - used))}`;
  }
  // 都先取整再相减，页面上的数字才能互相对上
  const gramsUsed = grams > 0 ? Math.round(used * grams) : 0, gramsBefore = grams > 0 ? Math.round(before * grams) : 0;
  if (gramsUsed) return `扣${gramsUsed}g，${flavor?.name ?? ''}余${gramsBefore}g → ${Math.max(0, gramsBefore - gramsUsed)}g`;
  if (opens) return '将从新开封的这份扣 ' + usedText;
  return opened ? `将从${name}开封余量扣 ${usedText}${leftText}` : `将从${name}在库扣 ${usedText}`;
}

function buildAmount(app: LegacyApp, draft: FeedDraft): Parts<'amount' | 'opening' | 'deduct'> {
  const { Utils } = app, { care, careType, editId, date } = draft;
  const { item, flavor, opening, dose, portion, unit, uncounted } = deduction(app, draft);
  const sticks = !care && countsBySticks(item), grams = inGrams(app, draft, item), weight = unitGrams(app, item);
  const stock = flavor ?? item, current = item && stock!.quantity >= 1 && (!item.flavors || flavor) ? Number(stock!.openRemainFraction) || 1 : 0;
  let left = '';
  if (sticks && current > 0) left = `剩余 ${Utils.formatQuantity(current, unit)}${weight > 0 ? `约${Utils.formatNumber(weight * current, 3)}g` : ''}（${Utils.formatNumber(current * 100, 1)}%）`;
  else if (!care && current > 0 && current < 1) {
    left = `开封这${unit}还剩 ` + (weight > 0 ? `约${Math.round(weight * current)}g（${Utils.formatPortionNumber(current)}）` : Utils.formatPortionNumber(current) + unit);
  }
  const usual = care ? '' : defaultUnit(app, draft, item), switchable = canUseGrams(app, draft, item), scoopable = canUseScoops(draft, item), scoops = inScoops(draft, item);
  const warnings: string[] = [];
  // 没填每包几粒：「同步扣减库存」那里已经写了；编辑记录时没有那一块，才写在这里
  if (!care && uncounted) {
    if (editId) warnings.push(`填了每${unit}几${usageUnitOf(app, item)}才能换算成 g`);
  } else if (!care && dose) {
    const { grams: converted } = app.UI.getFeedingAmount(amountLog(app, dose, item, item?.category ?? draft.category));
    if (converted === null) warnings.push('无法换算为克数，请检查商品净含量及投喂单位设置');
    if (item && !(portion!.valid && portion!.fraction! > 0)) warnings.push('无法换算库存扣减量，请检查商品规格及投喂单位换算');
  }
  const only = !care && !editId && uncounted ? recordOnly(app, draft, item!) : null;
  const today = Utils.getTodayStr(), day = date === today ? '今天' : !Utils.normalizeDateStr(date) ? ' 所选日期 ' : ` ${date.slice(0, 4) === today.slice(0, 4) ? date.slice(5) : date} `;
  return {
    amount: {
      label: care ? '用量' : '投喂份量', required: feedMode(draft) !== 'nursing', left, error: draft.amountError, invalid: draft.amountInvalid, long: draft.amountLong,
      placeholder: scoops ? '例如：1、2、0.5' : pillUnit(app, item) ? `例如：1${pillUnit(app, item)}、2${pillUnit(app, item)}` : care ? measureOf(item ?? {})?.unit === 'ml' ? '例如：1ml、2ml' : careType === 'supplement' ? '例如：1勺、2粒' : '例如：1/2支、1支' : !item ? '例如：1/2、1/3、40g' : sticks ? '例如：半支、1支、2支' : `例如：25g、半${item.unit}、1${item.unit}`,
      scoop: scoops ? { total: dose && '共约 ' + dose } : null,
      unit: scoopable ? { text: scoops ? '勺' : '', fixed: scoops } : switchable ? { text: grams ? 'g' : '', fixed: grams } : { text: usual && '默认：' + usual, fixed: false },
      grams: scoopable ? { shown: true, on: !scoops, unit: '勺' } : { shown: switchable, on: grams, unit: (item as LegacyItem | undefined)?.unit || '罐' }, warning: warnings.join('；'), chips: buildChips(app, draft),
      reopen: opening.canRecordAgain && !only ? `换新${item?.unit || '的'}了？记录开封 ›` : ''
    },
    opening: {
      shown: opening.visible, off: Boolean(opening.problem), title: `同时记为${day}开封${flavor ? `（${flavor.name}）` : ''}`,
      help: !opening.needsNext ? care ? '这批还没开封，记录后开始计算使用期限' : '这批还没开封，记录后开始保鲜倒计时' : opening.problem || `上一${unit}还剩 ${portionDetail(app, item!, opening.remaining)}，将先用完再开新的`
    },
    deduct: { shown: Boolean(item) && !editId, off: draft.deductOff, message: deductMessage(app, draft), recordOnly: only }
  };
}
/** 只用来换算克数的一条记录。 */
export const amountLog = (app: LegacyApp, amount: string, item: LegacyItem | undefined, category: string) => ({
  amount, category, itemId: item?.id, productUnit: item?.unit, productUnitWeightGrams: item?.unit_net_weight_g, productFeedUsageUnit: usageUnitOf(app, item),
  productFeedUsagePerItem: item?.feedUsagePerItem
}) as unknown as LegacyLog;

// ---- 用药、护理和提醒 ----

function buildNursing(app: LegacyApp, draft: FeedDraft): FeedView['nursing'] {
  const { Utils, Domain, state } = app, today = Utils.getTodayStr(), other = draft.other.trim();
  const past = state.logs.filter(log => log.date <= today && Domain.getCareType(log) === 'nursing');
  const ago = (matches: (log: LegacyLog) => boolean, name = '') => {
    const last = past.filter(matches).map(log => log.date).sort().at(-1), days = last ? Utils.diffDaysBetween(last, today) : null;
    return days === null ? '' : days === 0 ? '今天已记录' : `上次 ${name && name + ' '}${days} 天前`;
  };
  return {
    projects: Object.entries(app.NURSING_PROJECTS).map(([name, { icon }]) => ({ name, icon, checked: draft.projects.includes(name) })),
    hint: draft.projects.filter(name => name !== otherProject).map(name => [name, ago(log => Boolean(log.careProjects?.includes(name)))]).filter(([, text]) => text).map(parts => parts.join(' ')).join(' · '),
    otherShown: draft.projects.includes(otherProject), otherLast: ago(log => other ? Boolean(log.careProjects?.includes(other)) || log.careOther === other : Boolean(log.careOther), other)
  };
}

function buildReminder(app: LegacyApp, draft: FeedDraft): FeedView['reminder'] {
  const { Utils } = app, { care, careType, category, date, reminder, editId } = draft;
  const nursing = care && careType === 'nursing', supplement = care && careType === 'supplement', suggestion = suggestedReminder(app, draft);
  const wasReminder = Boolean(draft.reminderSourceId) || app.state.logs.some(log => log.id === editId && log.category === category && log.nextDueDate);
  const custom = care && !supplement && reminder === 'custom', days = Number(custom ? draft.customDays : reminder);
  const due = date && days > 0 ? Utils.addShelfLife(date, days, 'days') : '';
  const day = (value: number) => ({ value: String(value), label: value + '天后', active: false });
  const chips: ChipView[] = [{ value: '0', label: '不设', active: false }, ...(nursing ? [3, 7, 14, 30] : [30, 60, 90]).map(day), { value: 'custom', label: '自定义', active: false }];
  for (const extra of [Number(reminder), nursing ? suggestion : 0]) {
    if (extra > 0 && !chips.some(chip => chip.value === String(extra))) chips.splice(1, 0, day(extra));
  }
  for (const chip of chips) chip.active = chip.value === reminder;
  // 下拉框只在给药品记成喂食时出现
  const hidden = (value: number) => value === 3 ? !nursing : value === 7 || value === 14 ? !care || (!nursing && reminder !== String(value)) : value !== 30 && (nursing || (care && value > 90 && reminder !== String(value)));
  const options: FeedOption[] = [{ value: '0', label: '不设提醒' }, ...[3, 7, 14, 30, 60, 90, 180, 365].map(value => ({ value: String(value), label: value + '天后', hidden: hidden(value) })),
    { value: 'custom', label: '自定义', hidden: !care }];
  for (const extra of [draft.extraReminder, suggestion]) {
    if (extra > 0 && !options.some(option => option.value === String(extra))) options.push({ value: String(extra), label: extra + '天后', hidden: extra !== draft.extraReminder });
  }
  return {
    shown: !supplement && (category === 'med' || care || (category === 'supp' && wasReminder)), title: care ? '下次提醒' : '下次用药/驱虫提醒', iconHtml: Utils.getCategoryIcon('med', 20),
    suggestion: nursing && suggestion ? `建议 ${suggestion}天后 · 多项按最短间隔` : '', chips, options, custom, date: custom ? due : '',
    min: date ? Utils.addShelfLife(date, 1, 'days') : '', max: date ? Utils.addShelfLife(date, 3650, 'days') : '',
    preview: care && due ? `将在 ${due} 提醒你再次${nursing ? '护理' : '用药'}` : ''
  };
}

export function buildFeedForm(app: LegacyApp, draft: FeedDraft, batches: BatchView[], saving: boolean): FeedView {
  const { care, careType, editId, rating, outcome } = draft, mode = care ? careType : 'food', editing = Boolean(editId);
  const category = chosenItem(app, draft)?.category ?? draft.category;
  const ratings = ['love', 'ok', 'coax', 'meh'].map((value): RatingChip => {
    const badge = app.getPalatabilityBadgeInfo({ category, palatability: value });
    return { value, emoji: app.getPalatabilityEmoji(value), label: badge?.label ?? '未评价', active: value === rating };
  });
  return {
    usageNote: usageModes.find(([value]) => value === draft.usageMode)?.[2] ?? '',
    values: draft, mode, care, careType, editId, itemId: draft.itemId, slot: draft.slot, saving, typeMenu: draft.typeMenu,
    title: mode === 'food' ? editing ? '编辑每日记录' : '记录喂食'
      : (editing ? '编辑' : '记录') + { nursing: '护理', supplement: '营养品', medication: '用药' }[mode] + (editing ? '记录' : ''),
    saveLabel: { food: '保存喂食记录', nursing: '保存护理记录', supplement: '保存营养品记录', medication: '保存用药记录' }[mode],
    ...buildWhen(app, draft), ...buildStock(app, draft, batches), ...buildAmount(app, draft), nursing: buildNursing(app, draft),
    ratings: { chips: ratings, options: [plain('', '未评价'), ...ratings.map(({ value, emoji, label }) => plain(value, emoji + ' ' + label))] },
    outcomes: ['smooth', 'coaxed', 'resisted', 'vomited'].map(value => {
      const { emoji, label } = app.getMedicationOutcomeInfo(value);
      return { value, emoji, label, active: value === outcome };
    }),
    reminder: buildReminder(app, draft),
    notePlaceholder: mode === 'nursing' ? '例如：状态是否配合、有无异常' : care ? '例如：有无呕吐、精神状态' : '例如：秒光盘、兑了40ml温水、便便正常'
  };
}
