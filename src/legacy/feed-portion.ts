// 份量文字（半罐、40g、2勺）的理解和写法。只看商品和文字，不看表单。

import type { LegacyApp, LegacyFlavor, LegacyItem } from './globals';

/** 换算份量只需要商品的这几项；历史记录里也存了一份。 */
export type PortionItem = Partial<Pick<LegacyItem, 'category' | 'subtype' | 'name' | 'unit' | 'spec' | 'unit_net_weight_g' | 'unit_spec_value' | 'unit_spec_unit' | 'feedUsageUnit' | 'feedUsagePerItem' | 'feedUnitChosen'>>;

/** finish：写的是「吃完」。fraction：占一件的多少，换算不了时为 0。 */
export interface Portion { finish?: boolean; valid?: boolean; fraction?: number }

const isKilogram = (unit: string) => /^(kg|千克)$/i.test(unit);
const isMilliliter = (unit: string) => /^(ml|毫升)$/i.test(unit);
const amountHint = /\s*[（(](?:约?\s*\d+(?:\.\d+)?\s*(?:g|克|kg|千克|ml|毫升)|1\/2)[）)]$/i;

export const unitGrams = ({ Utils }: LegacyApp, item: PortionItem | null | undefined) =>
  item ? Number(item.unit_net_weight_g) || Utils.legacyUnitWeight(item.spec, item.unit) || 0 : 0;

/** 不按克算的一件有多少：片剂、胶囊是几片几粒，液体是几毫升。 */
export function measureOf(item: PortionItem): { size: number; unit: string } | null {
  if (item.category !== 'supp' && item.category !== 'med') return null;
  const { feedUsageUnit: unit = '', feedUsagePerItem } = item, volume = Number(item.unit_spec_value);
  if (['片', '粒'].includes(unit) && unit !== item.unit && Number(feedUsagePerItem) > 0) return { size: Number(feedUsagePerItem), unit };
  return item.unit_spec_unit === '毫升' && volume > 0 && !isMilliliter(item.unit ?? '') ? { size: volume, unit: 'ml' } : null;
}
/** 片剂、胶囊按盒、瓶入库：按片、按粒用。 */
export const pillUnit = (app: LegacyApp, item: PortionItem | null | undefined) => {
  const unit = item && usageRule(app, item)?.pieces;
  return unit && !['片', '粒'].includes(item.unit ?? '') ? unit : '';
};

const usageRule = (app: LegacyApp, item: PortionItem | null | undefined) => item?.category ? app.ITEM_FORM_RULES[item.category]?.[item.subtype ?? ''] : undefined;
/** 零食冻干按块、粒、根、条喂；其他商品是空的。 */
const pieceUnitsOf = (app: LegacyApp, item: PortionItem | null | undefined) => usageRule(app, item)?.feedUnits ?? [];
/** 按品名猜：猫草粒按粒，排毛棒按根。 */
export const guessPieceUnit = (name: string | undefined) => /粒/.test(name ?? '') ? '粒' : /棒/.test(name ?? '') ? '根' : /条/.test(name ?? '') ? '条' : '块';
/** 块、粒、根、条已经定下来了：自己选过、填过一件有几个，或者和猜的、以前写死的「块」都不一样。 */
export const pieceUnitSettled = (item: PortionItem) => Boolean(item.feedUnitChosen || Number(item.feedUsagePerItem) > 0 ||
  (item.feedUsageUnit && !['块', guessPieceUnit(item.name)].includes(item.feedUsageUnit)));

/** 投喂时用的单位（勺、块、滴）；没有时为空。 */
export function usageUnitOf(app: LegacyApp, item: PortionItem | null | undefined): string {
  if (!item) return '';
  if (pieceUnitsOf(app, item).length && !pieceUnitSettled(item)) return guessPieceUnit(item.name);
  return item.feedUsageUnit || usageRule(app, item)?.feedUnit || '';
}
/** 是不是这个商品的投喂单位。以前零食冻干都写「块」，换成粒、根以后，旧的「1块」还算 1 粒、1 根。 */
export const isUsageUnit = (app: LegacyApp, item: PortionItem | null | undefined, unit: string | undefined) => {
  const current = usageUnitOf(app, item), pieces = pieceUnitsOf(app, item);
  return Boolean(unit) && (unit === current || (pieces.includes(unit!) && pieces.includes(current)));
};
/** 沿用旧份量时，「1块」写成商品现在的单位。 */
export function inCurrentUnit(app: LegacyApp, text: string, item: PortionItem): string {
  const current = usageUnitOf(app, item), old = pieceUnitsOf(app, item).find(unit => text.endsWith(unit));
  return old && old !== current && isUsageUnit(app, item, old) ? text.slice(0, -old.length) + current : text;
}

/** 块、粒、根、条按整个喂，不出现半粒、半根；勺、猫条的支可以喂一半。 */
export const countsWhole = (usageUnit: string | undefined) => /^[块粒根条]$/.test(usageUnit ?? '');

/** 猫条按支算，可以喂半支。 */
export const countsBySticks = (item: PortionItem | null | undefined) => item?.category === 'treat' && item.unit === '支';

/** 半、1/3、2.5；认不出来就是 0。 */
export function numberOf(text: string): number {
  if (text === '半') return 0.5;
  const parts = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
  if (parts) return Number(parts[1]) / Number(parts[2]);
  return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : 0;
}

export function parsePortion(app: LegacyApp, amount: string | undefined, item: PortionItem | null | undefined): Portion {
  const { Utils } = app;
  let text = String(amount || '').trim();
  if (/^(吃完|用完)$/.test(text)) return { finish: true };
  if (item?.category === 'med' && isMilliliter(item.unit ?? '')) {
    const dose = /^(\d+(?:\.\d+)?)\s*(?:ml|毫升)$/i.exec(text);
    if (dose && Number(dose[1]) > 0) return { valid: true, fraction: Number(dose[1]) };
    text = text.replace(/(?:ml|毫升)$/i, item.unit!);
  }
  const usageUnit = usageUnitOf(app, item), perItem = Number(item?.feedUsagePerItem);

  // 按克、毫升写的：除以一件的净含量
  const mass = /^(\d+(?:\.\d+)?)\s*(g|克|kg|千克|ml|毫升)$/i.exec(text);
  if (mass && Number(mass[1]) > 0) {
    const value = Number(mass[1]), unit = mass[2]!;
    const spec = item && Utils.parsePortionSpec(Utils.itemPortionSpec(item));
    let ratio = 0;
    if (spec && (!spec[3] || spec[3] === item.unit) && isMilliliter(unit) === isMilliliter(spec[2]!)) {
      ratio = value * (isKilogram(unit) ? 1000 : 1) / (Number(spec[1]) * (isKilogram(spec[2]!) ? 1000 : 1));
    }
    if (!ratio && item && usageUnit === unit && perItem > 0) ratio = value / perItem;
    const measure = !ratio && item && isMilliliter(unit) ? measureOf(item) : null;
    if (measure?.unit === 'ml') ratio = value / measure.size;
    return { valid: true, fraction: Number.isFinite(ratio) ? ratio : 0 };
  }
  text = text.replace(amountHint, '').trim();
  const written = [usageUnit, ...pieceUnitsOf(app, item)].find(unit => unit !== item?.unit && isUsageUnit(app, item, unit) && text.endsWith(unit));
  if (written) {
    const used = numberOf(text.slice(0, -written.length).trim());
    return { valid: Number.isFinite(used) && used > 0, fraction: perItem > 0 ? used / perItem : 0 };
  }
  const unit = item?.unit, hasUnit = Boolean(unit && text.endsWith(unit));
  if (hasUnit) text = text.slice(0, -unit!.length).trim();
  if (text === '半' || /^\d+\s*\/\s*\d+$/.test(text)) {
    const fraction = numberOf(text);
    return { valid: Number.isFinite(fraction) && fraction > 0, fraction };
  }
  const fraction = hasUnit && /^\d+(?:\.\d+)?整?$/.test(text) ? Number(text.replace(/整$/, '')) : 0;
  return { valid: fraction > 0, fraction };
}

/** 整理成「数字 + 单位」。defaultUnit 是没写单位时用的；为空就要求写明。 */
export function normalizeAmount(app: LegacyApp, amount: string | undefined, item: PortionItem | null | undefined, defaultUnit: string): { value: string; error: string } {
  const text = String(amount || '').trim();
  const problem = (error: string) => ({ value: '', error });
  const match = /^(半|\d+(?:\.\d+)?(?:整)?|\d+\s*\/\s*\d+)\s*([^\d\s/（）()]*)$/.exec(text.replace(amountHint, '').trim());
  if (!match) return problem(text ? '请输入有效的正数份量及单位' : '请填写投喂份量或选择下方快捷份量');
  let written = match[1]!;
  const value = numberOf(written.replace(/整$/, ''));
  if (!Number.isFinite(value) || value <= 0) return problem('请输入大于 0 的有效份量');
  const unit = match[2] || defaultUnit;
  if (!unit) return problem('请选择或输入投喂单位');
  const known = [...app.FEED_USAGE_UNITS, ...app.ITEM_FORM_DEFAULTS.units, '件', '克', 'kg', '千克', '毫升', item?.unit, usageUnitOf(app, item)];
  if (!known.some(allowed => allowed?.toLowerCase() === unit.toLowerCase())) return problem('请输入有效的投喂单位');
  if (/^(g|克|kg|千克|ml|毫升)$/i.test(unit) && (written === '半' || written.includes('/'))) written = String(value);
  return { value: written.replace(/\s+/g, '').replace(/整$/, '') + unit, error: '' };
}

/** 「半罐」后面补上「（约43g）」；净含量不明时原样返回。 */
export function withGrams({ Utils }: LegacyApp, text: string, fraction: number, item: LegacyItem | null | undefined): string {
  const spec = item && Utils.parsePortionSpec(Utils.itemPortionSpec(item));
  if (!spec || Number(spec[1]) <= 0 || (spec[3] && spec[3] !== item.unit)) return text;
  return text + '（约' + Math.round(Number(spec[1]) * fraction) + spec[2] + '）';
}
export const canPortion = (app: LegacyApp, fraction: number, item: LegacyItem) =>
  withGrams(app, app.Utils.formatPortionNumber(fraction) + (item.unit || ''), fraction, item);

/** 剩下的比例写成「半支」「1支」。 */
export const fractionText = ({ Utils }: LegacyApp, fraction: number, unit: string) =>
  Utils.formatRemainFractionText(fraction, unit, true).replace(/^余/, '') || Utils.formatQuantity(fraction || 0, unit);

/** 开封余量的具体说法：能换成勺、克就换。 */
export function portionDetail(app: LegacyApp, item: LegacyItem, fraction: number): string {
  const { Utils } = app;
  if (countsBySticks(item)) return fractionText(app, fraction, item.unit!);
  const usageUnit = usageUnitOf(app, item);
  if (usageUnit && Number(item.feedUsagePerItem) > 0) return Utils.formatNumber(Number(item.feedUsagePerItem) * fraction, 2) + usageUnit;
  const spec = Utils.parsePortionSpec(Utils.itemPortionSpec(item));
  if (spec && Number(spec[1]) > 0 && (!spec[3] || spec[3] === item.unit)) return Utils.formatNumber(Math.round(Number(spec[1]) * fraction), 0) + spec[2];
  const measure = measureOf(item);
  if (measure) return Utils.formatNumber(measure.size * fraction, 2) + measure.unit;
  return Utils.formatPortionNumber(fraction) + (item.unit || '件');
}

/** 手上这件（或这种口味）还剩几件，含开封的一件。 */
export const stockLeft = (stock: LegacyItem | LegacyFlavor) => stock.quantity - 1 + (Number(stock.openRemainFraction) || 1);
