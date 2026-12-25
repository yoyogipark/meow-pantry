// 保存商品：检查填写的内容、整理成一条记录、写进库存并记流水。询问用户的部分在 stock-form.tsx。

import type { LegacyApp, LegacyFlavor, LegacyItem, StockEvent } from './globals';
import {
  allocatedFlavors, currentItem, flavorAdjustments, flavorCountInvalid, measuredByVolume, openingState, packCanChange, piecesOf, pricedPieces, readPackaging,
  usageRules, usedPieces, type StockDraft
} from './stock-draft';
import { openingDateProblem } from './open-date';
import { buildStockForm, weightRequired } from './stock-view';

/** 哪一项不对：target 是元素 id 或口味编号；没有 target 就只提示。 */
/** renames：问题出在口味名称上，不是件数。 */
export interface Problem { message: string; target?: string; flavorId?: string; renames?: boolean }

/** 检查通过、可以保存的内容。 */
export interface CheckedStock {
  original: LegacyItem | undefined;
  record: LegacyItem;
  adjustments: ReturnType<typeof flavorAdjustments>;
  unitChanged: boolean;
}

/** 组合包装的新总数比已经用掉的还少：保存前要再问一次。 */
export function packShortage(app: LegacyApp, draft: StockDraft): { used: number; total: number; unit: string } | null {
  const item = currentItem(app, draft), pack = readPackaging(app, draft);
  if (!pack || !packCanChange(app, item)) return null;
  const used = usedPieces(app, item), total = pack.count * pack.size;
  return used > total ? { used, total, unit: item.unit! } : null;
}

/** 品牌、类型、净含量和组合包装。 */
export function checkProduct(app: LegacyApp, draft: StockDraft): Problem | null {
  const { category, subtype, mode } = draft;
  const config = app.FOOD_SUBTYPES[category];
  if (!draft.brand.trim()) return { target: 'fieldBrand', message: '请填写品牌' };
  if (!draft.name.trim()) return { target: 'fieldName', message: '请填写品名' };
  if (subtype === '__custom__' && !draft.customSubtype.trim()) return { target: 'fieldSubtypeCustom', message: '请填写自定义类型' };
  const unknown = mode === 'add' && !config.custom && subtype && !config.options.includes(subtype);
  if (mode !== 'edit' && ((!config.optional && !subtype) || unknown)) return { target: 'fieldSubtype', message: '请选择' + config.label };
  const usageUnit = usageUnitOf(draft);
  if (draft.usageAmount !== '' && !(usageUnit && Number(draft.usageAmount) > 0)) return { target: 'fieldUsagePerItem', message: '请选择投喂单位并填写大于 0 的换算数量' };
  if ((draft.weight || weightRequired(app, draft)) && !(Number(draft.weight) > 0)) {
    return { target: 'fieldNetWeight', message: category === 'supplies' ? '请填写大于 0 的每份规格' : '请填写大于 0 的单件净含量' };
  }
  if (category === 'supplies' && !app.SUPPLY_SPEC_UNITS.includes(draft.weightUnit)) return { target: 'fieldNetWeightUnit', message: '请选择容量单位' };
  if (draft.packaged && !readPackaging(app, draft)) {
    const bad = (value: string) => !Number.isSafeInteger(Number(value)) || Number(value) < 1;
    return {
      target: bad(draft.packCount) ? 'fieldPackCount' : bad(draft.packSize) ? 'fieldPackSize' : 'fieldPackCount',
      message: draft.seal === 'shared' && Number(draft.packCount) > 1 ? '共用密封的包装请单独录入，购买数量填 1' : '请核对购买数量、每包装件数和内包装单位'
    };
  }
  return null;
}
const usageUnitOf = (draft: StockDraft) => draft.category === 'supplies' ? '' : draft.usageUnit;

function quantityOf(app: LegacyApp, draft: StockDraft): number {
  const pack = readPackaging(app, draft);
  return pack && !draft.id ? pack.count * pack.size : Math.max(0, app.Utils.round2(Number(draft.quantity) || 0));
}

/** 数量、日期、单位、口味和开封情况。都没问题时返回整理好的记录。 */
export function checkStock(app: LegacyApp, draft: StockDraft): Problem | CheckedStock {
  const { Domain, Utils } = app;
  const { id, category, weightUnit, unit } = draft;
  const original = currentItem(app, draft), supplies = category === 'supplies';
  const produced = Utils.normalizeDateStr(draft.produced), expires = Utils.normalizeDateStr(draft.expires);
  let quantity = quantityOf(app, draft), packaging = readPackaging(app, draft);

  if (id && !original) return { message: '该批次已不存在，请刷新列表' };
  if (!id && !(quantity > 0)) return { target: 'fieldQty', message: '请填写大于 0 的入库数量' };
  if (!supplies && !produced && !expires) return { target: draft.dateMode === 'expiry' ? 'fieldExpDate' : 'fieldProdDate', message: '填写生产日期或到期日期其一' };
  if (!supplies && !expires) return id ? { target: 'fieldExpDate', message: '请填写有效的到期日期' } : { target: 'fieldShelfValue', message: '填写保质期以推算到期日期' };
  if (produced && expires && expires < produced) return { target: 'fieldExpDate', message: '到期日期不能早于生产日期' };
  if (original && original.quantity <= 0 && quantity > 0) return { message: '请使用复购新建批次，历史归档的库存数量保持为 0。' };

  const usageUnit = usageUnitOf(draft), usageAmount = draft.usageAmount === '' ? null : Number(draft.usageAmount);
  if (usageAmount !== null && usageUnit === unit && usageAmount !== 1) return { target: 'fieldUsagePerItem', message: '投喂单位与库存单位相同时，每件数量应为 1' };
  // 片剂、胶囊填的是每盒几片；换形态前填过的净含量不要
  const weight = !id && piecesOf(app, draft) ? 0 : Number(draft.weight), volume = measuredByVolume(category) && weightUnit === '毫升', milligrams = category === 'med' && weightUnit === '毫克';
  const grams = milligrams ? weight / 1000 : weight, ownUnit = supplies || volume || milligrams;
  if (usageAmount !== null && usageUnit === 'g' && !volume && weight > 0 && Math.abs(usageAmount - grams) > 1e-9) {
    return { target: 'fieldUsagePerItem', message: '克数换算须与单件净含量一致' };
  }
  const unitChanged = Boolean(original && unit !== original.unit);
  const unitProblem = unitChanged && Domain.stockUnitCorrectionError(original!, unit, packaging?.outerUnit);
  if (unitProblem) return { target: 'fieldUnit', message: unitProblem };

  // 混合口味的旧商品保留原来的件数和配比，只有外包装的叫法能改；盘点差异另外记
  let flavors = original?.flavors;
  if (original && flavors) {
    quantity = original.quantity;
    packaging = original.purchasePackaging ? { ...original.purchasePackaging, outerUnit: draft.packOuter } : null;
  }
  const mixed = Boolean(packaging && draft.mixed);
  const invalid = mixed && draft.flavors.find(flavorCountInvalid);
  if (invalid) return { flavorId: invalid.id, message: '请输入有效的整数件数' };
  if (flavors) {
    const names = draft.flavors.map(row => row.name.trim().toLowerCase());
    // 同名时指向刚改过的那一个
    const twice = names.flatMap((name, index) => names.indexOf(name) !== names.lastIndexOf(name) ? [index] : []), known = new Map(flavors.map(({ id: flavorId, name }) => [flavorId, name]));
    const blank = names.indexOf(''), same = twice.find(index => known.get(draft.flavors[index]!.id) !== draft.flavors[index]!.name.trim()) ?? twice[0] ?? -1;
    if (blank >= 0) return { flavorId: draft.flavors[blank]!.id, renames: true, message: '请填写口味名称' };
    if (same >= 0) return { flavorId: draft.flavors[same]!.id, renames: true, message: '两种口味不能同名' };
  }
  const adjustments = flavors ? flavorAdjustments(draft) : [];
  const wrong = adjustments.find(({ id: flavorId, whole, percent }) => {
    const flavor = Domain.findFlavor(original!, flavorId);
    return !flavor || original!.sourceBatchId || !Number.isSafeInteger(whole) || whole < 0 || !Number.isFinite(percent) ||
      (percent > 0 && !flavor.openedDate) || whole + Number(percent > 0) > flavor.perPack! * packaging!.count;
  });
  if (wrong) return { flavorId: wrong.id, message: '请核对口味件数和开封余量，不能超过原始配比。' };
  if (!id && mixed) {
    flavors = Domain.validateFlavors(allocatedFlavors(draft, packaging!.count), packaging!, quantity, false);
    if (!flavors) return { target: 'flavorSummary', message: buildStockForm(app, draft).flavors.summary };
  }

  const { toggleOff, dateOff } = openingState(app, draft);
  const isOpened = original?.flavors ? Boolean(original.isOpened) : quantity > 0 && !toggleOff && draft.opened;
  const openedDate = quantity > 0 && !isOpened ? '' : Utils.normalizeDateStr(draft.openedDate);
  const openingProblem = !dateOff && openingDateProblem(app, openedDate);
  if (openingProblem) return { target: 'fieldOpenedDate', message: openingProblem };
  const finished = Utils.normalizeDateStr(draft.finishedDate);
  if (quantity <= 0 && openedDate && finished && finished < openedDate) return { message: '核销日期不能早于开封日期' };

  const total = Number(draft.price) || 0, pieces = pricedPieces(packaging, quantity);
  const samePrice = original && total === draft.opening.total && pieces === draft.opening.pieces;
  if (original && flavors) flavors = editedFlavors(draft, flavors);
  const record = Domain.sanitizeItem({
    id: id || 'item_' + Date.now() + '_' + Math.floor(Math.random() * 1000), category, brand: draft.brand.trim(), name: draft.name.trim(), spec: draft.spec.trim(),
    unit_net_weight_g: supplies || volume ? null : grams, unit_spec_value: ownUnit ? weight : null, unit_spec_unit: ownUnit ? weightUnit : '',
    subtype: draft.subtype === '__custom__' ? draft.customSubtype.trim() : draft.subtype, usage: category === 'can' ? draft.usage : undefined,
    feedUsageUnit: usageUnit, feedUsagePerItem: usageAmount, feedUnitChosen: usageRules(app, draft).pieceUnits.length > 0 && draft.usageUnitChosen, legacySpecInNotes: draft.specFromNotes, effectTags: [...draft.effects],
    quantity, unit, purchasePackaging: packaging, flavors, price: samePrice ? original.price : total / pieces, currency: draft.currency,
    prodDate: produced, expDate: expires, shelfLifeValue: draft.shelf ? Number(draft.shelf) : '', shelfLifeUnit: draft.shelfUnit,
    isOpened, openedDate: flavors && original && quantity > 0 ? original.openedDate : openedDate, archivedOpenedDate: quantity <= 0 ? openedDate : '',
    finishedDate: quantity <= 0 ? finished || Utils.getTodayStr() : '', openDaysLimit: draft.openLimit === '' ? null : Number(draft.openLimit),
    palatability: flavors || supplies ? undefined : draft.palatability, location: draft.location.trim(), batchCode: draft.channel.trim(), notes: draft.notes.trim(),
    images: [...app.state.formImages], medicationUsageEvents: original && category === 'med' ? original.medicationUsageEvents : undefined, isSample: false
  });
  return { original, record, adjustments, unitChanged };
}

/** 编辑时可以改每种口味的名称和适口性。 */
function editedFlavors(draft: StockDraft, flavors: LegacyFlavor[]): LegacyFlavor[] {
  const rows = new Map(draft.flavors.map(row => [row.id, row]));
  return flavors.map(flavor => {
    const row = rows.get(flavor.id);
    return row ? { ...flavor, name: row.name.trim(), palatability: row.rating } : flavor;
  });
}
/** 口味改了名，以前的喂食记录跟着改；商品名本来就是跟着商品走的。 */
function renameInLogs(app: LegacyApp, previous: LegacyItem, record: LegacyItem): void {
  const old = new Map(previous.flavors?.map(({ id, name }) => [id, name]));
  const renamed = new Map(record.flavors?.filter(({ id, name }) => old.has(id) && old.get(id) !== name).map(({ id, name }) => [id, name]));
  if (!renamed.size) return;
  // 归档的记录挂在原来那一批上；原来那批还在的，以它的名称为准
  const source = record.sourceBatchId, batch = source && !app.state.items.some(item => item.id === source) ? source : record.id;
  for (const log of app.state.logs) {
    const name = log.itemId === batch && log.flavorId ? renamed.get(log.flavorId) : undefined;
    if (name) log.flavorName = name;
  }
}

// ---- 写入 ----

const eventOf = ({ id, category, brand, name, unit }: LegacyItem) => ({ itemId: id, category, brand, name, unit });

export function addStock(app: LegacyApp, record: LegacyItem, restock: boolean): void {
  const { state, Domain } = app;
  record.lastQuantity = record.quantity;
  state.items.unshift(record);
  Domain.appendStockHistory({
    ...eventOf(record), action: restock ? 'restock' : 'create', openingDate: record.isOpened ? record.openedDate : '',
    deltaText: '+' + record.quantity + record.unit, beforeQty: 0, afterQty: record.quantity,
    note: [restock ? '同款复购新建批次' : '新录入库存批次', record.expDate && '到期 ' + record.expDate, record.isOpened && '入库时已开封 ' + (record.openedDate || '日期未填')]
      .filter(Boolean).join(' · ')
  });
  if (state.statusFilter === 'empty') state.statusFilter = 'in_stock';
}

/** 表单里能清空的字段：清空后不从旧记录里补回来。 */
const editableFields = new Set(['photoIds', 'imageData', 'image', 'flavors', 'purchasePackaging', 'subtype', 'usage', 'unit_spec_value', 'unit_spec_unit',
  'palatability', 'medicationUsageEvents', 'portionRevision']);
function keepUnknownFields(record: object, previous: object, known: (key: string) => boolean): void {
  for (const [key, value] of Object.entries(previous)) {
    if (!known(key)) Object.defineProperty(record, key, { value, enumerable: true, writable: true, configurable: true });
  }
}

export function updateStock(app: LegacyApp, previous: LegacyItem, record: LegacyItem, adjustments: CheckedStock['adjustments'], reason: string): void {
  const { state, Domain, Utils } = app;
  const quantity = record.quantity, before = Utils.round2(Number(previous.quantity) || 0);
  const openingChanged = previous.isOpened !== record.isOpened, dateChanged = previous.openedDate !== record.openedDate;

  // 表单里没有的内容照原样保留
  keepUnknownFields(record, previous, key => Object.hasOwn(record, key) || editableFields.has(key));
  if (previous.purchasePackaging && record.purchasePackaging) {
    keepUnknownFields(record.purchasePackaging, previous.purchasePackaging, key => ['count', 'outerUnit', 'size', 'seal'].includes(key));
  }
  if (previous.eatenCount) record.eatenCount = previous.eatenCount;
  if (previous.discardedCount) record.discardedCount = previous.discardedCount;
  if (previous.openRemainFraction && record.isOpened) record.openRemainFraction = previous.openRemainFraction;
  if (before === quantity && !openingChanged && !dateChanged) record.portionRevision = previous.portionRevision;
  if (previous.consumedCount) record.consumedCount = previous.consumedCount;
  if (previous.lastQuantity) record.lastQuantity = previous.lastQuantity;
  if (previous.sourceBatchId) record.sourceBatchId = previous.sourceBatchId;
  if (!record.finishedDate && previous.finishedDate && quantity <= 0) record.finishedDate = previous.finishedDate;
  if (!record.archivedOpenedDate && previous.archivedOpenedDate && (Number(previous.eatenCount) > 0 || previous.archivedOpenedDate !== previous.openedDate)) {
    record.archivedOpenedDate = previous.archivedOpenedDate;
  }

  // 手动归零：这一批和它的第一份归档都保留
  if (before > 0 && quantity <= 0) {
    record.eatenCount = record.consumedCount = record.lastQuantity = Utils.round2((Number(previous.eatenCount) || 0) + before);
    const archive = { ...record, images: app.getItemImages(previous) };
    Domain.createStockArchive(archive, Domain.isFirstStockArchive(previous), record.finishedDate, record.archivedOpenedDate);
    record.images = [...archive.images];
    Domain.syncLinkedArchiveForActiveItem(record, previous);
  }

  const index = state.items.indexOf(previous);
  Domain.preserveArchiveIdentityOnEdit(previous, record);
  state.items[index] = record;
  if (quantity > 0) Domain.syncLinkedArchiveForActiveItem(record, previous);
  renameInLogs(app, previous, record);

  const log = (event: Partial<StockEvent>) => Domain.appendStockHistory({ ...eventOf(record), action: 'adjust', ...event } as StockEvent);
  if (before !== quantity) {
    const change = Utils.round2(quantity - before);
    log({ deltaText: (change > 0 ? '+' : '') + change + record.unit, beforeQty: before, afterQty: quantity, note: '编辑批次修改库存数量' });
  }
  if (quantity > 0 && (openingChanged || (record.isOpened && dateChanged))) {
    const describe = (item: LegacyItem) => item.isOpened ? '已开封 ' + (item.openedDate || '日期未填') : '未开封';
    log({
      action: !openingChanged ? 'adjust' : record.isOpened ? 'open' : 'unopen', openingDate: record.isOpened ? record.openedDate : '',
      supplyEvent: record.category === 'supplies' ? 'opening_changed' : undefined, beforeQty: quantity, afterQty: quantity,
      deltaText: '开封状态变更', note: describe(previous) + ' → ' + describe(record)
    });
  }
  if (record.category === 'supplies' && before <= 0 && quantity <= 0 &&
      (previous.archivedOpenedDate !== record.archivedOpenedDate || previous.finishedDate !== record.finishedDate)) {
    log({
      itemId: record.sourceBatchId || record.id, supplyEvent: 'history_dates_changed',
      deltaText: '历史批次日期变更', note: '历史批次日期已修改，原使用周期不再用于估算'
    });
  }

  // 先加后减：中途归零会把还有库存的批次误归档
  const change = ({ id, whole, percent }: CheckedStock['adjustments'][number]) => whole + Number(percent > 0) - Domain.findFlavor(record, id)!.quantity;
  for (const counted of [...adjustments].sort((a, b) => change(b) - change(a))) {
    Domain.adjustFlavorStock(record, Domain.findFlavor(record, counted.id)!, counted.whole, counted.percent, reason);
  }
}

/** 归档的照片单独确认后保存，其他内容不动。 */
export function replaceArchivePhotos(app: LegacyApp, item: LegacyItem, images: string[]): boolean {
  const index = app.state.items.indexOf(item);
  if (index < 0) return false;
  const { photoIds: _ids, imageData: _data, image: _image, ...rest } = item;
  const updated: LegacyItem = { ...rest, images };
  app.Domain.preserveArchiveIdentityOnEdit(item, updated);
  app.state.items[index] = updated;
  return true;
}
