// 把草稿整理成表单要显示的内容。

import { expiryDaysText, fitsNumber, flavorColors, mentionsWeight, similarLocation } from '../core/stock-form';
import type { Choice, EffectsView, FlavorRowView, StockFormView } from '../ui/stock/types';
import type { LegacyApp } from './globals';
import { openingDateProblem } from './open-date';
import { buildStockBar, coverOf, productQuantities } from './pantry-cards';
import { categoryIds } from './pantry-query';
import { weightUnits } from './stock-changes';
import {
  allocatedFlavors, countedFlavor, currentItem, fixedWeightUnit, flavorAdjustments, flavorCountInvalid, formOptions, hasFlavors, isEditing, measuredByVolume, openingState, outerUnitChoices, packCanChange, piecesOf,
  pricedPieces, quantityFromPack, readPackaging, shownQuantity, unitChoices, usageRules, usedPieces, type StockDraft
} from './stock-draft';

const quickPickLimit = 12;
const nameExamples = { dry: '鸡肉无谷配方', can: '鸡肉主食罐', freeze: '冻干鸡胸肉', treat: '金枪鱼猫条', supp: '益生菌', med: '大宠爱外驱', supplies: '豆腐猫砂 / 宠物湿巾' };
const weightExamples = { dry: '1500', can: '85 / 170', freeze: '100', treat: '15', supp: '60', med: '1', supplies: '6' };
const canWeightExamples: Partial<Record<string, string>> = { 餐盒: '40 / 100', 餐包: '40 / 50' };
const ratings = ['love', 'ok', 'coax', 'meh'] as const;

const plain = (value: string): Choice => ({ value, label: value });
const unique = (values: (string | undefined)[]) => [...new Set(values.map(value => (value ?? '').trim()))].filter(Boolean);

type Parts<Key extends keyof StockFormView> = Pick<StockFormView, Key>;

function buildProduct(app: LegacyApp, draft: StockDraft): Parts<'categoryNote' | 'usage' | 'brands' | 'nameLabel' | 'namePlaceholder' | 'nameHasSpec' | 'subtype' | 'weight'> {
  const { category, subtype, weight, weightUnit } = draft;
  const { items } = app.state;
  const supplies = category === 'supplies', editing = isEditing(draft), config = app.FOOD_SUBTYPES[category];
  const { specs = [], specUnit = '克', specUnits = [], pieceSpecs = {} } = formOptions(app, draft);
  const measure = (value: string) => ({ value, label: app.Utils.unitLabel(value) });
  // 这个类型不常用、但已经选了的单位也留着
  const supplyUnits = specUnits.includes(weightUnit) || !app.SUPPLY_SPEC_UNITS.includes(weightUnit) ? specUnits : [...specUnits, weightUnit];
  const pieces = piecesOf(app, draft), fixedUnit = fixedWeightUnit(app, draft);
  // 常用规格跟着单位走：选了什么单位，就只列这个单位的
  const sizes = pieces ? pieceSpecs[draft.unit] ?? [] : formOptions(app, draft).pieces ? [] : Array.isArray(specs) ? !measuredByVolume(category) || weightUnit === specUnit ? specs : [] : specs[category === 'can' ? draft.usage : weightUnit] ?? [];
  // 日用品还没选类型时猜不出规格，先给常用单位
  const byUnit = supplies && !app.ITEM_FORM_RULES.supplies?.[subtype];
  const sizeText = (value: number) => pieces ? value + pieces : supplies ? value + app.Utils.unitLabel(weightUnit)
    : value >= 1000 ? app.Utils.formatNumber(value / 1000) + 'kg' : value + app.Utils.unitLabel(measuredByVolume(category) ? weightUnit : specUnit);
  return {
    categoryNote: '类别：' + app.CATEGORIES[category].label, usage: draft.usage,
    brands: unique(items.filter(item => !supplies || item.category === 'supplies').map(item => item.brand).concat(supplies ? [] : app.COMMON_BRANDS)).slice(0, quickPickLimit),
    nameLabel: draft.packaged && draft.mixed ? '品名 / 系列' : '品名 / 口味配方', namePlaceholder: '例如：' + nameExamples[category], nameHasSpec: mentionsWeight(draft.name),
    subtype: {
      label: config.label, customLabel: customLabel(config.label), hidden: Boolean(config.hidden), required: !config.optional && !editing,
      choices: [
        { value: '', label: editing ? '未指定' : '请选择' + config.label }, ...config.options.map(plain),
        ...config.custom ? [{ value: '__custom__', label: '自定义…' }] : [], ...draft.oldSubtype ? [{ value: draft.oldSubtype, label: draft.oldSubtype + '（历史）' }] : []
      ]
    },
    weight: {
      label: weightLabel(draft), required: weightRequired(app, draft), placeholder: (category === 'can' && canWeightExamples[subtype]) || weightExamples[category],
      units: supplies ? [...supplyUnits.map(measure), ...supplyUnits.includes(weightUnit) ? [] : [{ value: weightUnit, label: app.Utils.unitLabel(weightUnit) + '（旧单位，请选择容量单位）' }]]
        : measuredByVolume(category) ? weightUnits(category).map(measure) : null,
      fixedUnit: supplies || (measuredByVolume(category) && fixedUnit !== weightUnit) ? '' : app.Utils.unitLabel(fixedUnit || '克'), pieces: pieces && { label: `每${draft.unit}几${pieces}`, unit: pieces, value: draft.usageAmount },
      presets: {
        byUnit, label: byUnit ? '常用单位' : pieces ? '常见数量' : '常用规格',
        choices: byUnit ? specUnits.map(value => ({ ...measure(value), active: value === weightUnit })) : sizes.map(value => ({ value: String(value), label: sizeText(value), active: Number(pieces ? draft.usageAmount : weight) === value }))
      }
    }
  };
}
const weightLabel = ({ category, unit }: StockDraft) => category === 'supplies' ? '每份规格' : unit ? '每' + unit + '净含量' : '每件净含量';
export const weightRequired = (app: LegacyApp, draft: StockDraft) => !piecesOf(app, draft) && (app.Utils.requiresUnitWeight(draft.category) || (!isEditing(draft) && draft.category === 'med'));

function buildFlavors(app: LegacyApp, draft: StockDraft): StockFormView['flavors'] {
  const { flavors, unit } = draft;
  const enabled = draft.packaged && draft.mixed, editing = isEditing(draft), pack = readPackaging(app, draft);
  const colors = flavorColors(flavors.map(row => row.name.trim())), used = new Set(flavors.map(row => row.name.trim().toLowerCase()));
  const adjusted = enabled && editing && flavorAdjustments(draft).length > 0;
  let summary = '', allocation: StockFormView['flavors']['allocation'] = '', segments: StockFormView['flavors']['segments'] = null, left = 0;
  if (enabled && !editing && pack) {
    const rows = allocatedFlavors(draft, pack.count), total = pack.count * pack.size;
    const allocated = rows.reduce((sum, row) => sum + row.quantity, 0);
    left = total - allocated;
    if (flavors.some(flavorCountInvalid)) { allocation = 'incomplete'; summary = '请输入有效的整数件数。'; }
    else if (left > 0) { allocation = 'pending'; summary = `已分配 ${allocated}/${total} ${unit} · 还差 ${left} ${unit}`; }
    else if (left < 0) { allocation = 'incomplete'; summary = `已超出 ${-left} ${unit}`; }
    else if (app.Domain.validateFlavors(rows, pack, total, false)) { allocation = 'complete'; summary = `已分配 ${total}/${total} ${unit} ✓`; }
    else {
      allocation = 'incomplete';
      summary = rows.some(row => !Number.isInteger(row.perPack)) ? '各口味件数须能整除购买数量。' : '请核对口味名称，至少填写两种不同口味。';
    }
    segments = flavors.map((row, index) => ({ grow: Number(row.count), color: colors[index]! })).filter(segment => segment.grow > 0);
    if (left > 0 || !segments.length) segments.push({ grow: Math.max(left, 1), color: '' });
  }
  return {
    enabled, summary, allocation, segments, adjusted, left: Math.max(left, 0), canDistribute: Boolean(pack && [...used].some(Boolean)),
    suggestions: draft.flavorSuggestions.map(name => ({ name, used: used.has(name.toLowerCase()) })),
    rows: flavors.map((row, index): FlavorRowView => {
      const { stock } = row, counted = stock && countedFlavor(row);
      return {
        id: row.id, name: row.name, naming: row.naming, count: row.count, color: colors[index]!, rating: row.rating, canAdd: left >= 0,
        stock: stock && counted && {
          ratio: `每${draft.packOuter || '包装'} ${stock.perPack} ${unit}`, opened: '已开封' + (Number.isFinite(counted.percent) ? ` ${counted.percent}%` : ''), locked: stock.locked, canAdjustOpen: stock.canAdjustOpen, panelOpen: stock.panelOpen, percent: stock.percent,
          changed: !counted.changed ? '' : counted.whole !== stock.initialCount ? `已改 ${stock.initialCount}→${counted.whole}`
            : `已改余量 ${stock.initialPercent}%→` + (Number.isFinite(counted.percent) ? counted.percent + '%' : '待填写')
        }
      };
    })
  };
}

function buildQuantity(app: LegacyApp, draft: StockDraft): Parts<'units' | 'unitLocked' | 'quantity' | 'priceStep' | 'pricePlaceholder' | 'priceHint' | 'packLocked' |
  'outerUnits' | 'packNote' | 'flavorsShown' | 'mixedLocked' | 'unitChange' | 'usageConfig'> {
  const { Utils } = app;
  const { packaged, mixed, packOuter, unit, usageAmount, usageUnit } = draft;
  const editing = isEditing(draft), item = currentItem(app, draft), pack = readPackaging(app, draft);
  const currency = app.CURRENCIES[draft.currency]!, total = pack ? pack.count * pack.size : 0, canChange = packCanChange(app, item);
  const price = Number(draft.price), quantity = Number(shownQuantity(app, draft));
  const priced = price > 0 && unit && (pack || (quantity > 0 && !packaged));
  const unitPrice = price / pricedPieces(pack, quantity);
  let packNote = '';
  if (packaged && pack) {
    if (canChange && usedPieces(app, item) > total) packNote = `新总数少于已消耗的 ${Utils.formatNumber(usedPieces(app, item))} ${unit}，保存前会再次确认。`;
  } else if (packaged && draft.seal === 'shared' && Number(draft.packCount) > 1) packNote = '这款是整件一起密封的，每件单独录入一批，购买数量填 1。';
  else if (packaged && (draft.attempted || (draft.packTouched && draft.packSize))) packNote = '请输入有效的整包装数量，并选择内包装单位。';

  const usage = usageRules(app, draft);
  const unitChanged = item && !item.sourceBatchId && unit && unit !== item.unit;
  return {
    units: unitChoices(app, draft).choices.map(({ unit: value, old }) => ({ value, label: value + (old ? '（历史）' : '') })),
    unitLocked: Boolean(item?.sourceBatchId),
    quantity: {
      value: shownQuantity(app, draft), label: editing ? '剩余数量' : '入库数量', readOnly: Boolean(item && item.quantity <= 0) || quantityFromPack(draft) || (packaged && mixed),
      step: packaged ? '1' : '0.01', max: editing && pack ? total : undefined, formula: pack ? `${pack.count} ${packOuter} × ${pack.size}` : '', flash: draft.quantityFlash
    },
    priceStep: currency.step, pricePlaceholder: currency.placeholder,
    priceHint: !priced ? '' : `单${unit}约 ` + (draft.currency === 'JPY' ? Utils.formatMoney(unitPrice, draft.currency)
      : unitPrice.toLocaleString('en-US', { style: 'currency', currency: 'CNY', currencyDisplay: 'narrowSymbol' })),
    packLocked: { toggle: editing, outer: !packaged || Boolean(item?.sourceBatchId), numbers: !packaged || (editing && !canChange) },
    outerUnits: outerUnitChoices(app, draft).map(plain), packNote,
    flavorsShown: hasFlavors(app, draft), mixedLocked: !packaged || editing,
    unitChange: unitChanged ? `单位已由 ${item.unit} 改为 ${unit}：数量 ${Utils.formatNumber(Number(item.quantity) || 0)} 不变，请确认` +
      (item.category === 'supplies' ? '每份规格。' : `每${unit}净含量。`) : '',
    usageConfig: {
      hidden: usage.hidden, inline: usage.inline, open: draft.usageOpen, unitFixed: Boolean(usage.fixedUnit && !usage.oldUnit), pieces: usage.pieceUnits.length > 0 && !usage.oldUnit,
      units: usage.pieceUnits.length > 0 && !usage.oldUnit ? usage.pieceUnits.map(plain) : [{ value: '', label: '使用默认单位' },
        ...app.FEED_USAGE_UNITS.map(value => ({ ...plain(value), hidden: value !== usageUnit && value === (draft.weightUnit === '毫升' ? 'ml' : 'g') }))],
      status: usageUnit && Number(usageAmount) > 0 ? `每${usage.stockUnit} ${usageAmount} ${usageUnit}` : '未设置',
      amountLabel: `每${usage.stockUnit}含几` + (usageUnit || '个使用单位'),
      help: usage.oldUnit ? '沿用原有换算单位；如需更改，请确认换算数量。'
        : usage.conflicting ? '库存单位与投喂单位相同，请清空换算数量或改为 1。'
        : usage.oldStick ? `旧商品按${draft.source!.unit}入库，可核对原有换算数量。`
        : usage.help || (usageUnit && usageUnit === usage.stockUnit ? `库存单位与投喂单位相同，按 1 ${usage.stockUnit}计算，无需填写。` : app.isFoodCategory(draft.category) ? `不知道可以不填，吃完一${usage.stockUnit}后会帮你算。` : '未填写换算时仅记录，不按该单位扣库存。')
    }
  };
}

function buildDates(app: LegacyApp, draft: StockDraft): Parts<'dates' | 'opening'> {
  const { Utils } = app;
  const { category, dateMode, produced, expires, shelf, openedDate } = draft;
  const editing = isEditing(draft), supplies = category === 'supplies', byExpiry = dateMode === 'expiry', oneField = !editing || supplies;
  const source = byExpiry ? expires : produced, derived = byExpiry ? produced : expires;
  const computed = Boolean(source && Number(shelf) > 0 && fitsNumber(shelf, { min: 1, max: 3650, step: 1 }) && derived);
  const days = expires ? Utils.diffDaysBetween(Utils.getLocalTodayStr(), expires) : null;
  const daysText = days === null ? '' : expiryDaysText(days);
  const derivedDate = byExpiry ? produced : expires && produced ? expires : '';

  const { item, historical, count, shown, toggleOff, dateOff } = openingState(app, draft);
  const limit = fitsNumber(draft.openLimit, { min: 1, max: 365, step: 1 }) ? Number(draft.openLimit) : 0;
  const undated = item?.category === 'supplies' && !(limit > 0);
  const error = dateOff ? '' : openingDateProblem(app, openedDate);
  const left = count && !error ? Utils.openShelfDaysRemaining(openedDate, limit) : null;
  return {
    dates: {
      mode: dateMode, food: app.isFoodCategory(category), optional: supplies, canChooseMode: oneField, canDerive: !editing, showProduced: !oneField || !byExpiry, showExpires: !oneField || byExpiry,
      producedPending: draft.producedPending, expiresEstimated: Boolean(draft.expiresComputed && expires === draft.expiresComputed),
      expiryTier: days === null ? '' : Utils.expiryTier(days, Number(app.state.settings.warnDays) || 60), expiryDays: byExpiry || editing ? daysText : '',
      presets: app.ITEM_FORM_OPTIONS[category].shelfMonths.map(months => ({ months, active: draft.shelfUnit === 'months' && shelf === String(months) })),
      derived: {
        title: byExpiry ? '生产日期' : '到期日', days: !byExpiry && derivedDate ? daysText : '', date: derivedDate, estimated: byExpiry,
        note: byExpiry ? computed ? '推算' : derivedDate ? '' : '填保质期后推算' : derivedDate ? '' : '自动计算'
      },
      estimate: {
        text: computed ? (byExpiry ? '生产日期：' : '到期日期：') + derived : '填保质期后自动推算',
        estimated: computed && derived === (byExpiry ? draft.producedComputed : draft.expiresComputed), expired: computed && !byExpiry && expires < Utils.getLocalTodayStr()
      },
      hint: draft.dateHint
    },
    opening: {
      food: app.isFoodCategory(category), shown, historical, toggleOff, dateOff, count, error,
      title: historical ? '历史批次日期' : '已开封 ' + Utils.formatQuantity(count, (item ? item.unit : draft.unit) || '件'),
      note: historical ? '用于计算实际消耗天数' : undated ? '记录开始使用日期' : app.isFoodCategory(category) ? '单独计算开封保鲜期' : '单独计算开封后使用期限',
      showFresh: !historical && !undated, freshUntil: left === null ? '—' : Utils.openShelfEndDate(openedDate, limit),
      left: left === null ? '' : Utils.formatExpiryShort(left, true), urgent: ['expired', 'urgent'].includes(Utils.formatDays(left).tone),
      warning: !error && openedDate && Utils.normalizeDateStr(produced) && openedDate < Utils.normalizeDateStr(produced) ? '早于生产日期，请确认' : ''
    }
  };
}

export const locationsInUse = (app: LegacyApp) => app.state.items.map(item => (item.location ?? '').trim()).filter(Boolean);

function buildMore(app: LegacyApp, draft: StockDraft): Parts<'more' | 'palatability' | 'locations' | 'locationHint' | 'channels' | 'effects'> {
  const { category, palatability } = draft;
  const { items } = app.state, { Utils } = app;
  const supplies = category === 'supplies', mixed = draft.packaged && draft.mixed;
  const filled = [draft.location, draft.channel, draft.notes].filter(text => text.trim()).length + Number(Boolean(palatability)) + Number(draft.effects.length > 0);
  return {
    more: { open: draft.moreOpen, summary: filled ? `已填 ${Utils.formatNumber(filled)} 项` : '未填写' },
    palatability: {
      hidden: supplies || mixed, value: palatability,
      titleIconHtml: category === 'med' || category === 'supp' ? Utils.getCategoryIcon(category, 20) : '',
      title: category === 'med' ? '给药反应与耐受度记录' : category === 'supp' ? '营养品接受度反馈' : '猫咪适口性',
      choices: ratings.map(key => {
        const { emoji, label } = app.getPalatabilityBadgeInfo({ category, palatability: key })!;
        return { key, medication: category === 'med', emoji: emoji ?? app.getPalatabilityEmoji(key), label };
      })
    },
    locations: unique(items.filter(item => !supplies || item.category === 'supplies').map(item => item.location).concat(supplies ? [] : app.COMMON_LOCATIONS)).slice(0, quickPickLimit),
    locationHint: similarLocation(draft.location.trim(), locationsInUse(app)),
    channels: unique(items.map(item => item.batchCode)).slice(0, quickPickLimit),
    effects: buildEffects(app, draft)
  };
}

function buildEffects(app: LegacyApp, draft: StockDraft): EffectsView {
  const { Utils } = app, { effects, picker } = draft, config = app.EFFECT_ICONS;
  const everything = picker.group === '全部';
  /** 旧名字和新名字算同一个功效。 */
  const selected = (tag: string) => effects.some(effect => effect === tag || config.aliases[tag] === effect || config.aliases[effect] === tag);
  const customs = unique([...Utils.getCustomEffects().map(effect => effect.name), ...effects.filter(tag => !Utils.isPresetEffect(tag))]);
  const cell = (tag: string, custom: boolean) => ({ tag, custom, selected: selected(tag), badgeHtml: Utils.effectBadge(tag, { small: true, selected: selected(tag) }) });
  return {
    chips: effects.map(tag => ({ tag, html: Utils.effectChip(tag, 'effect-chip--compact') })), open: picker.open, creating: picker.creating, canCreate: everything,
    groups: ['全部', ...config.groups].map(name => ({ name, active: name === picker.group })),
    // 没打开过就不用准备
    cells: !picker.open ? [] : [
      ...config.items.filter(item => everything || item.group === picker.group).map(item => cell(item.name, false)), ...everything ? customs.map(tag => cell(tag, true)) : []
    ],
    colors: config.custom.colors.map(value => ({ value, active: value === picker.color }))
  };
}

/** 「药品形态」选了自定义后，右边输入框的名字。 */
const customLabel = (label: string) => label.replace(/^(药品|商品)/, '自定义');

/** 必填项里哪些还没填，按页面从上到下的顺序。 */
function buildProgress(app: LegacyApp, draft: StockDraft, flavors: StockFormView['flavors']): StockFormView['progress'] {
  const { category, subtype, produced, expires } = draft;
  const config = app.FOOD_SUBTYPES[category], editing = isEditing(draft), supplies = category === 'supplies';
  const wholeNumber = (value: string) => Number.isSafeInteger(Number(value)) && Number(value) >= 1;
  const checks: { done: unknown; label: string; target: string }[] = [
    { done: draft.brand.trim(), label: '品牌', target: 'fieldBrand' }, { done: draft.name.trim(), label: '品名', target: 'fieldName' }
  ];
  if ((!config.optional && !config.hidden) || subtype === '__custom__') {
    const custom = subtype === '__custom__';
    checks.push({ done: custom ? draft.customSubtype.trim() : subtype, label: custom ? customLabel(config.label) : config.label, target: custom ? 'fieldSubtypeCustom' : 'fieldSubtype' });
  }
  if (weightRequired(app, draft)) checks.push({ done: Number(draft.weight) > 0, label: weightLabel(draft), target: 'fieldNetWeight' });
  if (draft.packaged) {
    checks.push({ done: wholeNumber(draft.packCount), label: '购买数量', target: 'fieldPackCount' },
      { done: wholeNumber(draft.packSize), label: `每${draft.packOuter}件数`, target: 'fieldPackSize' }, { done: draft.unit, label: '内包装单位', target: 'fieldUnit' });
  } else checks.push({ done: Number(draft.quantity) > 0 && fitsNumber(draft.quantity, { min: 0, step: 0.01 }), label: '入库数量', target: 'fieldQty' });
  const dated = Boolean(expires && (!produced || expires >= produced));
  if (!supplies) checks.push({ done: dated, label: '日期', target: draft.dateMode === 'expiry' ? 'fieldExpDate' : 'fieldProdDate' });

  const missing = checks.filter(check => !check.done).map(({ label, target }) => ({ label, target }));
  const done = checks.length - missing.length;
  if (flavors.enabled && (flavors.allocation === 'pending' || flavors.allocation === 'incomplete')) {
    missing.push({ label: flavors.left ? `口味还差 ${flavors.left} ${draft.unit || '件'}` : '口味分配', target: 'flavorRows' });
  }
  return { done, total: checks.length, dateMissing: !supplies && !dated, missing: editing ? [] : missing };
}

export function buildStockForm(app: LegacyApp, draft: StockDraft): StockFormView {
  const { state, Utils } = app;
  const editing = isEditing(draft), item = currentItem(app, draft) ?? draft.source!;
  const flavors = buildFlavors(app, draft);
  const photo = (src: string) => coverOf(app, { category: draft.category, images: [src] });
  return {
    mode: draft.mode, itemId: draft.id, category: draft.category, values: draft, attempted: draft.attempted,
    heading: !editing ? { name: '', meta: '', stock: null } : {
      name: draft.source!.name || '', stock: buildStockBar(app, item, productQuantities(app)(item)),
      meta: ['编辑商品', draft.source!.brand, app.CATEGORIES[draft.source!.category].label, Utils.formatInventoryItemSpec(draft.source!)].filter(Boolean).join(' · ')
    },
    categories: categoryIds.map(id => ({ id, label: app.CATEGORIES[id].label, iconHtml: Utils.getCategoryIcon(id, 20) })),
    progress: buildProgress(app, draft, flavors),
    photos: {
      cover: coverOf(app, { category: draft.category, images: state.formImages }), list: state.formImages.map(photo), max: app.MAX_ITEM_IMAGES, pending: state.photoUploadPending
    },
    ...buildProduct(app, draft), ...buildQuantity(app, draft), flavors, ...buildDates(app, draft), ...buildMore(app, draft),
    saveLabel: flavors.adjusted ? '保存并记录库存调整' : editing ? '保存修改' : '保存入库'
  };
}
