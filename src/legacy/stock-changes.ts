// 用户改了某一项之后，表单里其他内容怎么跟着变。这里只改草稿，不碰页面。

import { evenShares } from '../core/stock-form';
import type { DateMode } from '../ui/stock/types';
import type { Category, LegacyApp, LegacyItem } from './globals';
import {
  avoidInner, countedFlavor, currentItem, defaultOpenLimit, defaultShelf, fixedWeightUnit, flavorRow, formOptions, isEditing, measuredByVolume, packCanChange, piecesOf, quantityFromPack,
  readPackaging, settle, settleOuter, unitChoices, usageRules, usedPieces, useSubtypeOf, type FlavorRow, type StockDraft
} from './stock-draft';

type Tell = (message: string) => void;

export function stockChanges(app: LegacyApp, draft: StockDraft, tell: Tell) {
  const { Utils, Domain, state } = app;
  const editing = isEditing(draft);

  // ---- 从同款商品带入 ----

  /** 品牌、品名、规格、单位都相同的一批。byWeight 表示净含量也要相同。 */
  function sameProduct(accept: (item: LegacyItem) => boolean, byWeight = false): LegacyItem | undefined {
    const { category, weightUnit } = draft;
    const brand = draft.brand.trim(), name = draft.name.trim();
    if (!brand || !name) return undefined;
    const weight = byWeight ? Number(draft.weight) : 0;
    const product = { category, brand, name, spec: draft.spec.trim(), unit: draft.unit.trim() };
    const byVolume = category === 'supplies' || (measuredByVolume(category) && weightUnit === '毫升');
    const measure = !(weight > 0) ? {} : byVolume ? { unit_spec_value: weight, unit_spec_unit: weightUnit }
      : { unit_net_weight_g: category === 'med' && weightUnit === '毫克' ? weight / 1000 : weight };
    const key = Domain.getProductGroupKey({ ...product, ...measure });
    const matches = state.items.filter(item => accept(item) &&
      Domain.getProductGroupKey(weight > 0 ? item : { ...item, unit_net_weight_g: null, unit_spec_value: null, unit_spec_unit: '' }) === key);
    // 有几种不同规格时不猜
    if (!weight && (category === 'supplies' || measuredByVolume(category)) &&
        matches.some(item => Domain.getProductGroupKey(item) !== Domain.getProductGroupKey(matches[0]!))) return undefined;
    return matches[0];
  }

  /** 用户没自己填过净含量时，用同款商品的。 */
  function fillWeight(): void {
    fillPieces();
    if (editing || draft.weightTyped) return;
    const { category, weightUnit } = draft, supplies = category === 'supplies';
    const byVolume = supplies || (measuredByVolume(category) && weightUnit === '毫升');
    const match = sameProduct(item => byVolume
      ? Number(item.unit_spec_value) > 0 && app.SUPPLY_SPEC_UNITS.includes(item.unit_spec_unit ?? '') && (!draft.weightUnitChosen || weightUnit === item.unit_spec_unit)
      : Number(item.unit_net_weight_g) > 0);
    const weight = !match ? '' : byVolume ? match.unit_spec_value : Number(match.unit_net_weight_g) * (category === 'med' && weightUnit === '毫克' ? 1000 : 1);
    draft.weight = String(weight);
    if (supplies && match && !draft.weightUnitChosen) draft.weightUnit = match.unit_spec_unit!;
  }

  /** 片剂、胶囊：每盒几片也用同款商品的。 */
  function fillPieces(): void {
    const pieces = piecesOf(app, draft);
    if (editing || !pieces || draft.usageAmount) return;
    const match = sameProduct(item => item.feedUsageUnit === pieces && Number(item.feedUsagePerItem) > 0);
    if (match) draft.usageAmount = String(match.feedUsagePerItem);
  }

  /** 同款上一批的生产日期先填上，标「待确认」。 */
  function fillProduced(): void {
    if (editing || draft.category === 'supplies' || draft.dateMode === 'expiry' || draft.producedConfirmed || (draft.expires && draft.expires !== draft.expiresComputed)) return;
    draft.produced = sameProduct(item => Boolean(item.prodDate), true)?.prodDate ?? '';
    draft.producedPending = Boolean(draft.produced);
    if (draft.produced) computeDate();
    else if (draft.expires === draft.expiresComputed) draft.expires = '';
  }
  function fillFromSameProduct(): void {
    fillWeight();
    fillProduced();
  }

  // ---- 日期 ----

  /** 生产日期 + 保质期 → 到期日期，或者反过来；方向由最近改的那一端决定。 */
  function computeDate(): void {
    const { shelf, shelfUnit } = draft, byExpiry = draft.dateMode === 'expiry';
    if (!byExpiry && draft.expiresTyped) return;
    const date = byExpiry ? Utils.calculateProductionDate(draft.expires, shelf, shelfUnit) : Utils.calculateExpiryDate(draft.produced, shelf, shelfUnit);
    // 算不出来时只清掉以前推算的，用户填的、旧商品原有的都保留
    if (!date && (editing || (byExpiry ? draft.produced !== draft.producedComputed : draft.expires !== draft.expiresComputed))) return;
    if (byExpiry) draft.produced = draft.producedComputed = date;
    else draft.expires = draft.expiresComputed = date;
    if (!editing) return;
    draft.lastValid[byExpiry ? 'produced' : 'expires'] = date;
    // 到期日期是算出来的时候，标题旁边已经写着「推算」
    draft.dateHint = byExpiry ? '已算出生产日期' : '';
  }
  function confirmProduced(): void {
    draft.producedConfirmed = true;
    draft.producedPending = false;
  }
  /** 日用品的日期选填，顺序不对就退回原来的。 */
  function acceptOrder(changed: 'produced' | 'expires'): boolean {
    if (draft.category !== 'supplies') return true;
    if (draft.produced && draft.expires && draft.expires < draft.produced) {
      draft[changed] = draft.lastValid[changed];
      tell('到期日期不能早于生产日期');
      return false;
    }
    draft.lastValid[changed] = draft[changed];
    return true;
  }
  function changeProduced(): void {
    draft.producedComputed = undefined;
    draft.dateHint = '';
    if (!acceptOrder('produced')) return;
    if (editing) draft.expiresTyped = false;
    confirmProduced();
    draft.dateMode = 'production';
    computeDate();
  }
  function changeExpires(): void {
    draft.dateHint = '';
    if (!acceptOrder('expires')) return;
    draft.expiresComputed = undefined;
    draft.expiresTyped = Boolean(draft.expires);
    draft.dateMode = 'expiry';
    computeDate();
  }
  function changeShelf(): void {
    draft.shelfTyped = true;
    computeDate();
  }

  // ---- 分类、类型和规格 ----

  /** 营养品和药品按克、毫升或毫克填；换了单位，原来的数字就不能用了。 */
  function settleWeightUnit(): void {
    const { category } = draft;
    if (category === 'supplies') {
      const { specUnits } = formOptions(app, draft), known = app.SUPPLY_SPEC_UNITS.includes(draft.weightUnit);
      // 还没填规格时用这个类型的第一个单位，例如湿巾按「片」
      if (!known || (!editing && !draft.weight && !draft.weightUnitChosen)) draft.weightUnit = specUnits![0]!;
    }
    if (!measuredByVolume(category)) return;
    const units = weightUnits(category), previous = draft.weightUnit, known = units.includes(previous);
    draft.weightUnit = fixedWeightUnit(app, draft) || (draft.weightUnitChosen && known ? previous : '克');
    if (known && previous !== draft.weightUnit && draft.weight) {
      draft.weight = '';
      tell('规格单位已更改，请重新填写净含量');
    }
  }
  function changeSubtype(): void {
    draft.subtypes[draft.category] = draft.subtype === '__custom__' ? draft.customSubtype.trim() : draft.subtype;
    settleOuter(app, draft);
    draft.unit = unitChoices(app, draft, !editing).unit;
    settleWeightUnit();
    settle(app, draft);
    fillWeight();
  }
  /** 营养品、药品换单位后要重填；日用品常常先填数字再选单位，数字留着。 */
  function changeWeightUnit(previous: StockDraft): void {
    if (measuredByVolume(draft.category) && draft.weight && previous.weightUnit !== draft.weightUnit) {
      draft.weight = '';
      draft.weightTyped = true;
      tell('规格单位已更改，请重新填写净含量');
    }
    draft.weightUnitChosen = true;
    fillWeight();
  }

  function selectCategory(category: Category): void {
    if (!editing && category !== draft.category) draft.unitChosen = draft.weightUnitChosen = false;
    draft.category = category;
    if (category === 'supplies') draft.packaged = false;
    if (!editing) {
      if (!draft.openLimitTyped) draft.openLimit = defaultOpenLimit(app, category);
      if (!draft.shelfTyped) {
        draft.shelf = defaultShelf(app, category);
        draft.shelfUnit = 'months';
      }
      if (category === 'supplies') {
        Object.assign(draft, {
          produced: '', expires: '', producedConfirmed: false, producedPending: false, producedComputed: undefined, expiresComputed: undefined,
          expiresTyped: false, shelfTyped: false, openLimitTyped: false, moreOpen: false, dateMode: 'production', lastValid: { produced: '', expires: '' }
        } satisfies Partial<StockDraft>);
      }
    }
    useSubtypeOf(app, draft);
    settleOuter(app, draft);
    draft.unit = unitChoices(app, draft, !editing).unit;
    settle(app, draft);
    settleWeightUnit();
    fillFromSameProduct();
    if (!editing) computeDate();
    else if (!draft.opened) draft.openLimit = String(app.CATEGORIES[category].defaultOpenDays);
  }

  // ---- 数量 ----

  /** 改了购买数量或每盒件数：剩余 = 新总数 − 已经用掉的。 */
  function recountRemaining(): void {
    const item = currentItem(app, draft), pack = readPackaging(app, draft);
    if (!packCanChange(app, item) || !pack) return;
    draft.quantity = String(Math.max(0, Utils.round2(pack.count * pack.size - usedPieces(app, item))));
    draft.quantityFlash++;
  }
  function limitQuantity(): void {
    const pack = editing ? readPackaging(app, draft) : null;
    if (!pack) return;
    const total = pack.count * pack.size;
    if (Number(draft.quantity) > total) {
      draft.quantity = String(total);
      tell('剩余数量不能超过总数 ' + total);
    } else if (Number(draft.quantity) < 0) draft.quantity = '0';
  }

  const byInput: Record<string, () => void> = {
    fieldSubtypeCustom: changeSubtype,
    fieldPackCount: recountRemaining,
    fieldPackSize: recountRemaining,
    fieldNetWeight() { draft.weightTyped = true; },
    fieldOpenLimit() { draft.openLimitTyped = true; },
    fieldShelfValue: changeShelf
  };
  const byChange: Record<string, (previous: StockDraft) => void> = {
    fieldBrand: fillFromSameProduct,
    fieldName: fillFromSameProduct,
    fieldSpec: fillFromSameProduct,
    fieldSubtype() { changeSubtype(); fillProduced(); },
    fieldUnit() {
      draft.unitChosen = draft.packTouched = true;
      avoidInner(app, draft);
      settle(app, draft);
      fillFromSameProduct();
    },
    fieldPackCount() { draft.packTouched = true; },
    fieldPackSize() { draft.packTouched = true; },
    fieldPackOuterUnit() { draft.packTouched = draft.outerChosen = true; },
    fieldQty: limitQuantity,
    fieldNetWeightUnit: changeWeightUnit,
    fieldUsageUnit(previous) {
      draft.usageUnitChosen = true;
      // 块、粒、根、条只是换个叫法，数量不用重填
      if (usageRules(app, draft).pieceUnits.includes(draft.usageUnit)) return;
      if (!previous.usageUnit || previous.usageUnit === draft.usageUnit || !draft.usageAmount) return;
      draft.usageAmount = '';
      tell('投喂单位已更改，请重新填写换算数量');
    },
    fieldIsOpened() { if (draft.opened) draft.openedDate ||= Utils.getTodayStr(); },
    fieldProdDate: changeProduced,
    fieldExpDate: changeExpires
  };

  const findFlavor = (id: string) => draft.flavors.find(row => row.id === id)!;

  return {
    byInput, byChange, computeDate, fillWeight, fillFromSameProduct, confirmProduced, selectCategory,
    selectDateMode(mode: DateMode) { draft.dateMode = mode; },
    pickWeight(size: string) {
      if (piecesOf(app, draft)) { draft.usageAmount = size; return; }
      draft.weight = size;
      draft.weightTyped = true;
    },
    pickWeightUnit(unit: string) {
      const previous = { ...draft };
      draft.weightUnit = unit;
      changeWeightUnit(previous);
    },
    pickShelf(months: number) {
      draft.shelf = String(months);
      draft.shelfUnit = 'months';
      if (!editing || draft.produced) { changeShelf(); return; }
      const produced = Utils.calculateProductionDate(draft.expires, draft.shelf, 'months');
      if (!produced) return;
      draft.produced = produced;
      confirmProduced();
      draft.dateHint = '已算出生产日期';
    },
    produceFromExpiry() {
      if (!draft.expires || !draft.shelf) { tell('请先填写「到期日期」和「保质期」'); return; }
      const produced = Utils.calculateProductionDate(draft.expires, draft.shelf, draft.shelfUnit);
      if (!produced) return;
      draft.produced = produced;
      confirmProduced();
      draft.dateHint = '已算出生产日期';
      tell('已自动反推生产日期：' + produced);
    },
    stepQuantity(by: number) {
      if (quantityFromPack(draft) || (draft.packaged && draft.mixed) || Number(currentItem(app, draft)?.quantity ?? 1) <= 0) return;
      draft.quantity = String(Math.max(0, Utils.round2((Number(draft.quantity) || 0) + by)));
      limitQuantity();
    },

    addFlavor(name?: string) { draft.flavors.push(flavorRow(app, { name }, null, false, draft.flavors.map(row => row.id))); },
    removeFlavor(id: string) { draft.flavors = draft.flavors.filter(row => row.id !== id); },
    stepFlavor(id: string, by: number) {
      const row = findFlavor(id), { stock } = row, count = Number(row.count);
      const most = stock ? Math.min(stock.capacity - Number(countedFlavor(row).percent > 0), Math.max(stock.packSize, stock.initialCount)) : Number.MAX_SAFE_INTEGER;
      row.count = String(Math.min(most, Math.max(0, (Number.isSafeInteger(count) ? count : 0) + by)));
      row.garbled = false;
    },
    distributeFlavors() {
      const pack = readPackaging(app, draft), named = draft.flavors.filter(row => row.name.trim());
      if (!pack || !named.length) return;
      const shares = new Map<FlavorRow, number>(evenShares(pack.count * pack.size, named.length).map((share, index) => [named[index]!, share]));
      for (const row of draft.flavors) Object.assign(row, { count: String(shares.get(row) ?? 0), garbled: false });
    },
    updateFlavor(id: string, change: Partial<FlavorRow>) { Object.assign(findFlavor(id), change); }
  };
}

export const weightUnits = (category: Category) => category === 'med' ? ['克', '毫升', '毫克'] : ['克', '毫升'];
