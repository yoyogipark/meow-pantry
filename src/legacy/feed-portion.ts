// 份量文字（半罐、40g、2勺）的理解和写法。只看商品和文字，不看表单。

import type { LegacyApp, LegacyFlavor, LegacyItem } from './globals';

/** 换算份量只需要商品的这几项；历史记录里也存了一份。 */
export type PortionItem = Partial<Pick<LegacyItem, 'category' | 'subtype' | 'unit' | 'spec' | 'unit_net_weight_g' | 'feedUsageUnit' | 'feedUsagePerItem'>>;

/** finish：写的是「吃完」。fraction：占一件的多少，换算不了时为 0。 */
export interface Portion { finish?: boolean; valid?: boolean; fraction?: number }

const isKilogram = (unit: string) => /^(kg|千克)$/i.test(unit);
const isMilliliter = (unit: string) => /^(ml|毫升)$/i.test(unit);
const amountHint = /\s*[（(](?:约?\s*\d+(?:\.\d+)?\s*(?:g|克|kg|千克|ml|毫升)|1\/2)[）)]$/i;

export const unitGrams = ({ Utils }: LegacyApp, item: PortionItem | null | undefined) =>
  item ? Number(item.unit_net_weight_g) || Utils.legacyUnitWeight(item.spec, item.unit) || 0 : 0;

/** 投喂时用的单位（勺、块、滴）；没有时为空。 */
export const usageUnitOf = (app: LegacyApp, item: PortionItem | null | undefined): string =>
  item ? item.feedUsageUnit || (item.category && app.ITEM_FORM_RULES[item.category]?.[item.subtype ?? '']?.feedUnit) || '' : '';

/** 猫条按支算，可以喂半支。 */
export const countsBySticks = (item: PortionItem | null | undefined) => item?.category === 'treat' && item.unit === '支';

/** 半、1/3、2.5；认不出来就是 0。 */
function numberOf(text: string): number {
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
    return { valid: true, fraction: Number.isFinite(ratio) ? ratio : 0 };
  }
  text = text.replace(amountHint, '').trim();
  if (usageUnit && usageUnit !== item!.unit && text.endsWith(usageUnit)) {
    const used = numberOf(text.slice(0, -usageUnit.length).trim());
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
  return Utils.formatPortionNumber(fraction) + (item.unit || '件');
}

/** 手上这件（或这种口味）还剩几件，含开封的一件。 */
export const stockLeft = (stock: LegacyItem | LegacyFlavor) => stock.quantity - 1 + (Number(stock.openRemainFraction) || 1);
