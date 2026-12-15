const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const sandbox = { console, Date, Map, Set, JSON, Math, isFinite, parseInt, parseFloat };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
for (const file of ['constants.js', 'utils.js', 'domain.js', 'storage.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, 'js', file), 'utf8'), sandbox);
}

const { Utils, Storage, Domain } = sandbox.MeowPantry;

assert.equal(Utils.formatQuantity(1250.7, '克'), '1,251克');
assert.equal(Utils.formatQuantity(2.5, '袋'), '2.5袋');
assert.equal(Utils.formatMoney(128.5, 'CNY'), '128.50元');
assert.equal(Utils.formatMoney(4880.2, 'JPY', '袋'), '4,880円/袋');
assert.equal(Utils.formatMoney(0, 'CNY'), '');
assert.equal(Utils.formatPercent(100), '100.0%');
assert.equal(Utils.formatListDate('2026-1-2'), '2026-01-02');
assert.equal(Utils.formatSentenceDate('2026-01-02'), '1月2日');
assert.equal(Utils.formatCnDateText('2026-01-02'), '2026年1月2日');
for (const [days, label, tone] of [
  [null, '—', 'unknown'], [-1, '1天', 'expired'], [0, '0天', 'urgent'],
  [3.2, '3天', 'urgent'], [4, '4天', 'warning'], [14, '14天', 'warning'], [15, '15天', 'fresh']
]) {
  assert.equal(Utils.formatDays(days).text, label);
  assert.equal(Utils.formatDays(days).tone, tone);
}
for (const [days, label] of [[null, '—'], [-3, '已过期 3 天'], [0, '还有 0 天到期'], [7, '还有 7 天到期']]) {
  assert.equal(Utils.formatExpiryCountdown(days), label);
}
for (const [days, packaging, opening, detail] of [
  [null, '—', '—', '—'], [-3, '过期 3 天', '开封过期 3 天', '开封保鲜期已过 3 天'],
  [0, '剩 0 天', '开封今天到期', '开封保鲜期今天到期'],
  [7, '剩 7 天', '开封剩 7 天', '开封保鲜期剩 7 天']
]) {
  assert.equal(Utils.formatExpiryShort(days, false), packaging);
  assert.equal(Utils.formatExpiryShort(days, true), opening);
  assert.equal(Utils.formatOpeningExpiry(days), detail);
}
assert.equal(Utils.formatStockHistoryNote('create', '新录入库存批次 · 到期 2027-01-02 · 入库时已开封'),
  '新录入库存批次 · 到期日期 2027-01-02 · 入库时已开封');
assert.equal(Utils.formatStockHistoryNote('adjust', '手写备注 · 到期 2027-01-02'), '手写备注 · 到期 2027-01-02');

assert.equal(Utils.normalizeDateStr('2024-2-29'), '2024-02-29');
assert.equal(Utils.normalizeDateStr('2023-02-29'), '');
assert.equal(Utils.normalizeDateStr('2026-02-31'), '');
for (const [parts, expected] of [
  [[2026, 11, 1, 0, 17], '2026-11-30'],
  [[2026, 11, 1, 2, 59], '2026-11-30'],
  [[2026, 11, 1, 3, 0], '2026-12-01'],
  [[2027, 0, 1, 0, 17], '2026-12-31'],
  [[2024, 2, 1, 2, 59], '2024-02-29']
]) {
  const date = new Date(...parts);
  assert.equal(Utils.getFeedingDate(date), expected);
  assert.equal(Utils.getFeedingDateFromTime(Utils.getNowDateTimeStr(date).replace(' ', 'T')), expected);
}
assert.equal(Utils.normalizeFeedingDateTime('2026-02-31T02:00'), '');
assert.equal(Utils.normalizeFeedingDateTime('2026-12-01T24:00'), '');
assert.equal(Utils.normalizeFeedingDateTime('2026-12-01T02:60'), '');
assert.equal(Utils.getFeedingDateFromTime('2026-12-02T02:59'), '2026-12-01');
assert.equal(Utils.getFeedingDateFromTime('2026-12-02T03:00'), '2026-12-02');
assert.equal(Utils.getFeedingDateFromTime('2027-01-01T01:03'), '2026-12-31');
assert.equal(Utils.formatFeedingDateTime('2026-12-02T01:03'), '12月2日 01:03');
assert.equal(Utils.formatFeedingDate('2026-12-31', '2027-01-01'), '2026年12月31日');
assert.equal(Utils.getMealSlotFromDateTime('2026-12-02T01:22'), 'late_night');
assert.equal(Utils.getMealSlotFromDateTime('2026-12-02T09:58'), 'breakfast');
const feedingBackup = Storage.validateAndParseBackup(JSON.stringify({
  version: 4, items: [], logs: [
    { id: 'legacy-time', date: '2026-11-30', category: 'dry', amount: '10g', historicalField: 'keep' },
    { id: 'actual-time', date: '2026-11-30', category: 'dry', amount: '20g', fedAt: '2026-12-01T00:17' }
  ]
}));
assert.equal(feedingBackup.ok, true);
assert.equal(feedingBackup.logs[0].date, '2026-11-30');
assert.equal(feedingBackup.logs[0].historicalField, 'keep');
assert.equal(Object.hasOwn(feedingBackup.logs[0], 'fedAt'), false);
assert.equal(feedingBackup.logs[1].date, '2026-11-30');
assert.equal(feedingBackup.logs[1].fedAt, '2026-12-01T00:17');
assert.equal(Utils.addShelfLife('2024-01-31', 1, 'months'), '2024-02-29');
assert.equal(Utils.addShelfLife('2023-01-31', 1, 'months'), '2023-02-28');
assert.equal(Utils.addShelfLife('2024-02-29', 12, 'months'), '2025-02-28');
assert.equal(Utils.subtractShelfLife('2024-02-29', 1, 'months'), '2024-01-29');
for (const [production, value, unit, expected] of [
  ['2026-01-01', 12, 'months', '2026-12-31'],
  ['2026-03-15', 18, 'months', '2027-09-14'],
  ['2026-11-01', 30, 'days', '2026-11-30'],
  ['2024-01-31', 1, 'months', '2024-02-28'],
  ['2023-01-31', 1, 'months', '2023-02-27'],
  ['2024-02-29', 1, 'years', '2025-02-27'],
  ['2026-12-31', 1, 'days', '2026-12-31'],
  ['2100-01-01', 1, 'years', '2100-12-31']
]) assert.equal(Utils.calculateExpiryDate(production, value, unit), expected);
assert.equal(Utils.calculateProductionDate('2026-12-31', 12, 'months'), '2026-01-01');
assert.equal(Utils.calculateProductionDate('2026-11-30', 30, 'days'), '2026-11-01');
assert.equal(Utils.calculateProductionDate('2100-12-31', 1, 'years'), '2100-01-01');
assert.equal(Utils.calculateExpiryDate('2026-01-01', 1.5, 'months'), '');
assert.equal(Domain.sanitizeItem({ prodDate: '2026-01-01', shelfLifeValue: 12, shelfLifeUnit: 'months', expDate: '2027-01-01' }).expDate, '2027-01-01');
assert.equal(Domain.evaluateItem({ quantity: 1, expDate: '2026-12-31' }, '2026-12-31').expDays, 0);
assert.notEqual(Domain.evaluateItem({ quantity: 1, expDate: '2026-12-31' }, '2026-12-31').status, 'expired');
assert.equal(Domain.evaluateItem({ quantity: 1, expDate: '2026-12-31' }, '2027-01-01').status, 'expired');
const legacyExpiry = Storage.validateAndParseBackup(JSON.stringify({ items: [
  { id: 'legacy-expiry', prodDate: '2026-01-01', shelfLifeValue: 12, shelfLifeUnit: 'months', expDate: '2027-01-01' }
] }));
assert.equal(legacyExpiry.items[0].expDate, '2027-01-01');
assert.equal(Utils.diffDaysBetween('2024-02-28', '2024-03-01'), 2);
assert.deepEqual(Array.from(Utils.parsePortionSpec('50g/罐')).slice(1), ['50', 'g', '罐']);
assert.equal(Utils.escapeHtml(`<img src=x onerror="alert('x')">`), '&lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&gt;');

assert.match(Storage.validateAndParseBackup('').error, /为空/);
assert.match(Storage.validateAndParseBackup('{broken').error, /JSON/);
assert.match(Storage.validateAndParseBackup('{}').error, /items/);
const bomBackup = Storage.validateAndParseBackup('\uFEFF  {"version":3,"items":[]}');
assert.equal(bomBackup.ok, true);
assert.equal(bomBackup.version, 3);
assert.equal(bomBackup.canRestore, false, 'parsing a partial modern backup does not authorize restoring it');
assert.equal(bomBackup.logs, undefined, 'an absent partition is not an empty array');
assert.match(bomBackup.error, /不完整/);

const mealBackup = Storage.validateAndParseBackup(JSON.stringify({
  version: 3,
  items: [],
  logs: ['🌙 晚饭', '晚饭', 'dinner', '☀ 午饭', '自定义餐次', '夜宵', 'late_night', 'snack', 'afternoon'].map((mealSlot, i) => ({
    id: 'meal-' + i, date: '2026-11-20', mealSlot
  }))
}));
assert.equal(mealBackup.ok, true);
assert.deepEqual(Array.from(mealBackup.logs, log => log.mealSlot),
  ['dinner', 'dinner', 'dinner', 'lunch', '自定义餐次', 'late_night', 'late_night', 'snack', 'afternoon']);
assert.equal(Utils.formatMealSlot('dinner'), '晚饭');
assert.deepEqual(Array.from(Utils.mealSlotOptions(), slot => slot.label),
  ['早上', '中午', '下午', '晚上', '夜宵', '零食加餐', '用药／护理']);
assert.deepEqual(Array.from(Utils.mealSlotOptions().filter(slot => ['breakfast', 'afternoon', 'dinner', 'late_night'].includes(slot.id)), slot => slot.icon),
  ['sunrise', 'cloud-sun', 'utensils', 'moon']);
assert.equal(Utils.formatMealSlotDisplay('late_night'), '夜宵');
assert.equal(Utils.formatMealSlot('afternoon'), '下午');
for (const [hour, expected] of [[0, 'late_night'], [2, 'late_night'], [3, 'breakfast'], [10, 'breakfast'],
  [11, 'lunch'], [13, 'lunch'], [14, 'afternoon'], [17, 'afternoon'], [18, 'dinner'], [20, 'dinner'], [21, 'late_night'], [23, 'late_night']]) {
  sandbox.Date = class extends Date { getHours() { return hour; } };
  assert.equal(Utils.getCurrentMealSlot(), expected);
}
sandbox.Date = Date;
for (const [time, expected] of [
  ['02:59', 'late_night'], ['03:00', 'breakfast'], ['10:59', 'breakfast'], ['11:00', 'lunch'],
  ['13:59', 'lunch'], ['14:00', 'afternoon'], ['17:59', 'afternoon'], ['18:00', 'dinner'],
  ['20:59', 'dinner'], ['21:00', 'late_night']
]) assert.equal(Utils.getMealSlotFromDateTime('2026-12-02T' + time), expected, time);
assert.equal(Domain.sanitizeLog({ date: '2026-12-02', fedAt: '2026-12-02T14:00' }).mealSlot, 'other');
assert.equal(Domain.sanitizeLog({ date: '2026-12-02', fedAt: '2026-12-02T14:00', mealSlot: 'lunch' }).mealSlot, 'lunch');
assert.equal(Utils.formatMealSlotDisplay('🌙 晚饭'), '晚上');
assert.equal(Utils.formatMealSlotDisplay('自定义餐次'), '自定义餐次');
assert.equal(Utils.formatMealSlot('自定义餐次'), '自定义餐次');

const weightBackup = Storage.validateAndParseBackup(JSON.stringify({
  version: 3,
  items: [
    { id: 'dry-weight', category: 'dry', unit: '袋', spec: '1.8kg' },
    { id: 'freeze-weight', category: 'freeze', unit: '袋', spec: '100g/袋' },
    { id: 'wet-weight', category: 'can', unit: '罐', spec: '85g' },
    { id: 'treat-weight', category: 'treat', unit: '支', spec: '独立包装', unit_net_weight_g: 15 }
  ]
}));
assert.equal(weightBackup.ok, true);
assert.deepEqual(Array.from(weightBackup.items, item => item.unit_net_weight_g), [1800, 100, null, 15]);
assert.equal(Utils.formatItemSpec(weightBackup.items[0]), '1.8kg');
assert.equal(Utils.formatItemSpec(weightBackup.items[3]), '15g · 独立包装');
assert.equal(Utils.formatPer100gPrice(36, 'CNY', 1800), '≈2.00元/100g');

for (const [item, expected] of [
  [{ category: 'supplies', unit: '支', unit_spec_value: 150, unit_spec_unit: '克', spec: '150g' }, '150g'],
  [{ category: 'supplies', unit: '包', unit_spec_value: 11, unit_spec_unit: '升', spec: '11000毫升/包' }, '11L'],
  [{ category: 'supp', unit: '瓶', unit_spec_value: 100, unit_spec_unit: '毫升', spec: '100ml' }, '100mL'],
  [{ category: 'supp', unit: '瓶', unit_spec_value: 100, unit_spec_unit: '毫升', spec: '100毫升/支' }, '100mL · 100mL/支'],
  [{ category: 'supp', unit: '瓶', unit_spec_value: 100, unit_spec_unit: '毫升', spec: '150毫升 · 无香' }, '100mL · 150mL · 无香'],
  [{ category: 'treat', unit: '支', unit_net_weight_g: 14, spec: '113克' }, '14g · 113g'],
  [{ category: 'can', unit: '罐', spec: '85克' }, '85g'],
  [{ category: 'supplies', unit: '包', unit_spec_value: 80, unit_spec_unit: '片', spec: '80片' }, '80片']
]) assert.equal(Utils.formatInventoryItemSpec(item), expected);

const supplyProduct = {
  category: 'supplies', brand: '品牌', name: '猫砂', unit: '袋',
  unit_spec_value: 6, unit_spec_unit: '升', spec: '无香'
};
const supplyKey = item => Domain.getProductGroupKey({ ...supplyProduct, ...item });
assert.equal(supplyKey({}), supplyKey({ unit_spec_value: 6000, unit_spec_unit: '毫升', spec: ' 无香 ' }));
assert.notEqual(supplyKey({}), supplyKey({ spec: '绿茶香' }));
assert.notEqual(supplyKey({}), supplyKey({ spec: '' }));
assert.notEqual(supplyKey({}), supplyKey({ unit_spec_value: 5, unit_spec_unit: '升' }));
assert.notEqual(supplyKey({}), supplyKey({ brand: '其他品牌' }));
assert.notEqual(supplyKey({}), supplyKey({ unit: '包' }));
assert.equal(supplyKey({ unit_spec_value: 1.25, unit_spec_unit: '千克' }),
  supplyKey({ unit_spec_value: 1250, unit_spec_unit: '克' }));
assert.equal(supplyKey({ unit_spec_value: null, unit_net_weight_g: 1250 }),
  supplyKey({ unit_spec_value: 1.25, unit_spec_unit: '千克' }));
assert.equal(supplyKey({ unit_spec_value: 0.000001, unit_spec_unit: '升' }),
  supplyKey({ unit_spec_value: 0.001, unit_spec_unit: '毫升' }));
assert.notEqual(supplyKey({ unit_spec_value: 80, unit_spec_unit: '片' }),
  supplyKey({ unit_spec_value: 80, unit_spec_unit: '张' }));
assert.notEqual(supplyKey({ unit_spec_value: 1, unit_spec_unit: '瓶' }),
  supplyKey({ unit_spec_value: 1, unit_spec_unit: '支' }));

const categoryIcons = ['dry', 'can', 'freeze', 'treat', 'supp', 'med', 'other'];
assert.equal(new Set(categoryIcons.map(key => Utils.getCategoryIcon(key))).size, categoryIcons.length);
for (const unknown of [undefined, '', 'wet-food', '罐头', 'constructor']) {
  assert.equal(Utils.getCategoryIcon(unknown), Utils.getCategoryIcon('other'));
}
assert.match(Utils.getCategoryIcon('dry', 20), /width="20" height="20".*stroke-width="2"/);
assert.match(Utils.getCategoryIcon('can'), /width="28" height="28"/);

const photoA = 'data:image/jpeg;base64,photo-a';
const photoB = 'data:image/jpeg;base64,photo-b';
for (const legacyField of ['imageData', 'image']) {
  const legacy = Storage.validateAndParseBackup(JSON.stringify([{ id: 'legacy-photo', [legacyField]: photoA }]));
  assert.equal(legacy.ok, true);
  assert.deepEqual(Array.from(legacy.items[0].images), [photoA]);
  assert.equal(legacy.items[0][legacyField], undefined);
}
const photoBackup = Storage.validateAndParseBackup(JSON.stringify({
  version: 4, items: [{ id: 'gallery', images: [photoB, photoA], imageData: photoA }]
}));
assert.equal(photoBackup.ok, true);
assert.deepEqual(Array.from(photoBackup.items[0].images), [photoB, photoA]);
assert.equal(sandbox.MeowPantry.getItemCoverSrc(photoBackup.items[0]), photoB);
assert.deepEqual(Array.from(Domain.sanitizeItem({ images: [], imageData: photoA }).images), []);
for (const images of [[photoA, null], [42], 'not-an-array', Array(7).fill(photoA)]) {
  const invalid = Storage.validateAndParseBackup(JSON.stringify({ items: [{ id: 'invalid-photos', images }] }));
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /照片.*最多 6 张/);
}
const sixPhotos = Array.from({ length: 6 }, (_, index) => photoA + index);
const fullGallery = Storage.validateAndParseBackup(JSON.stringify({ items: [{ id: 'six', images: sixPhotos }] }));
assert.equal(fullGallery.ok, true);
assert.deepEqual(Array.from(fullGallery.items[0].images), sixPhotos);
const archivePhoto = { imageData: photoB };
Domain.copySharedMetadataToArchive(fullGallery.items[0], archivePhoto);
assert.deepEqual(Array.from(archivePhoto.images), sixPhotos);
assert.notEqual(archivePhoto.images, fullGallery.items[0].images);
Domain.copySharedMetadataToArchive({ images: [] }, archivePhoto);
assert.deepEqual(Array.from(archivePhoto.images), sixPhotos);
assert.equal(archivePhoto.imageData, undefined);

let originalWidth = 2560;
let originalHeight = 1600;
let compressedCanvas;
let blobSize = () => 80 * 1024;
let encodes = [];
let revoked = 0;
sandbox.URL = {
  createObjectURL() { return 'blob:photo'; },
  revokeObjectURL(url) { assert.equal(url, 'blob:photo'); revoked++; }
};
sandbox.FileReader = class {
  readAsDataURL() { this.result = photoB; this.onload(); }
};
sandbox.Image = class {
  set src(value) { this.width = originalWidth; this.height = originalHeight; this.onload(); }
};
sandbox.document = {
  createElement() {
    compressedCanvas = {
      getContext: () => ({ fillRect() {}, drawImage() {} }),
      toBlob(done, type, quality) {
        assert.equal(type, 'image/jpeg');
        encodes.push([this.width, this.height, quality]);
        done(blobSize(this.width, this.height, quality));
      }
    };
    return compressedCanvas;
  }
};
blobSize = () => ({ size: 80 * 1024, type: 'image/jpeg' });
let compressedPhoto;
Utils.compressImageFile({}, result => { compressedPhoto = result; });
assert.deepEqual(encodes, [[1024, 640, 0.76]]);
assert.equal(compressedPhoto.dataUrl, photoB);
assert.equal(compressedPhoto.kb, 80);
assert.equal(revoked, 1);
originalWidth = 400;
originalHeight = 800;
encodes = [];
Utils.compressImageFile({}, () => {});
assert.deepEqual(encodes, [[400, 800, 0.76]], 'Small photos must not be upscaled');
originalWidth = 700;
originalHeight = 700;
encodes = [];
blobSize = width => ({ size: (width > 576 ? 250 : 120) * 1024, type: 'image/jpeg' });
Utils.compressImageFile({}, result => { compressedPhoto = result; });
assert.deepEqual(encodes, [
  [700, 700, 0.76], [700, 700, 0.64], [700, 700, 0.52], [576, 576, 0.76]
]);
assert.equal(compressedPhoto.kb, 120);
originalWidth = 2560;
originalHeight = 1600;
encodes = [];
blobSize = (width, height, quality) => ({ size: (width + quality * 1000) * 1024, type: 'image/jpeg' });
Utils.compressImageFile({}, result => { compressedPhoto = result; });
assert.equal(encodes.length, 9);
assert.equal(compressedPhoto.kb, 1096, 'If the target cannot be reached, keep the smallest encoded image');
encodes = [];
blobSize = () => null;
Utils.compressImageFile({}, result => assert.equal(result, null));
sandbox.document.createElement = () => ({ getContext() { throw new Error('Canvas unavailable'); } });
Utils.compressImageFile({}, result => assert.equal(result, null));
sandbox.Image = class { set src(value) { this.onerror(); } };
const revokedBeforeFailure = revoked;
Utils.compressImageFile({}, result => assert.equal(result, null));
assert.equal(revoked, revokedBeforeFailure + 1, 'Object URLs must be released when decoding fails');

console.log('Utility date, escaping, backup validation and photo migration/compression pass');
