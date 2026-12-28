// 库存测试：换算、包装单位和更正单位。单独跑：node tests/stock/units.cjs
const assert = require('node:assert/strict');
const { setup, json, pass } = require('./setup.cjs');

async function run() {
  const {
    w, domain, utils, storage, ui, state, settle, today, yesterday, el, set, make, mixed, reset, save, backup, restore, byId, persisted, feed
  } = await setup();
  let item;

  reset();
  ui.openAddModal();
  const chooseForm = (category, subtype) => {
    el('modalCatSelector').querySelector('[data-form-cat="' + category + '"]').click();
    set('fieldSubtype', subtype);
  };
  for (const [category, subtype] of [['dry', ''], ['can', '餐盒'], ['freeze', '主食冻干'], ['supplies', '猫砂']]) {
    chooseForm(category, subtype);
    assert.ok(el('stockUsageConfig').classList.contains('hidden-view'), category + ':' + subtype);
  }
  for (const [category, subtype, unit] of [
    ['freeze', '零食冻干', '块'], ['supp', '粉剂', '勺']
  ]) {
    chooseForm(category, subtype);
    assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
    assert.ok(el('stockUsageConfig').open);
    assert.ok(el('stockUsageSummary').classList.contains('hidden-view'));
    assert.ok(el('stockUsageUnitField').classList.contains('hidden-view'));
    assert.equal(el('fieldUsageUnit').value, unit);
    assert.match(el('stockUsageAmountLabel').textContent, new RegExp(unit));
    assert.equal(el('fieldUsagePerItem').required, false);
  }
  chooseForm('med', '滴剂/液体');
  assert.ok(el('stockUsageConfig').open);
  assert.equal(el('fieldUsageUnit').value, '滴');
  assert.equal(el('stockUsageAmountLabel').textContent, '每支含几滴', '写了容量，按 ml 用就不用再填换算');
  chooseForm('supp', '膏剂');
  assert.ok(!el('stockUsageConfig').open);
  assert.ok(!el('stockUsageUnitField').classList.contains('hidden-view'));
  assert.equal(el('stockUsageStatus').textContent, '未设置');
  set('fieldUsageUnit', '勺');
  el('fieldUsagePerItem').value = '12';
  el('fieldUsagePerItem').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.match(el('stockUsageStatus').textContent, /12 勺/);
  ui.closeItemModal();

  const medicineDrops = make('medicine-drops', 1, '瓶', { category: 'med', subtype: '滴剂/液体' });
  reset(medicineDrops);
  ui.openEditModal(medicineDrops.id);
  set('fieldUsageUnit', '滴');
  set('fieldUsagePerItem', '20');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(medicineDrops.id).feedUsageUnit, '滴');
  assert.equal(byId(medicineDrops.id).feedUsagePerItem, 20);
  assert.equal(ui.parseFeedPortion('5滴', byId(medicineDrops.id)).fraction, 0.25);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  ui.openFeedModal(medicineDrops.id, today);
  set('feedAmountInput', '5滴');
  set('feedMedicationUsageMode', 'continuous');
  assert.equal(el('feedDeductStock').disabled, false);
  if (!el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(byId(medicineDrops.id).openRemainFraction, 0.75);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(byId(medicineDrops.id).quantity, 1);
  assert.equal(byId(medicineDrops.id).isOpened, false);

  const freezeTreat = make('freeze-treat', 1, '包', { category: 'freeze', subtype: '零食冻干', unit_net_weight_g: 100 });
  reset(freezeTreat);
  ui.openFeedModal(freezeTreat.id, today);
  assert.equal(el('feedAmountInput').value, '1块');
  assert.equal(el('feedDeductStock').disabled, true);
  assert.equal(el('feedDeductLabel').textContent, '这次只记录，不扣库存');
  assert.equal(el('feedSplitAutoInfo').textContent, '吃完一包时再扣库存');
  assert.equal(el('feedAmountHint').textContent, '', '同一件事只写一次');
  ui.closeFeedModal();

  const oldHiddenUsage = make('hidden-usage', 1, '罐', { subtype: '罐头', feedUsageUnit: '勺', feedUsagePerItem: 4 });
  reset(oldHiddenUsage);
  ui.openEditModal(oldHiddenUsage.id);
  assert.ok(el('stockUsageConfig').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(oldHiddenUsage.id).feedUsageUnit, '勺');
  assert.equal(byId(oldHiddenUsage.id).feedUsagePerItem, 4);

  const oldUsage = make('legacy-usage', 1, '盒', {
    category: 'treat', subtype: '猫条', feedUsageUnit: '粒', feedUsagePerItem: 6
  });
  reset(oldUsage);
  ui.openEditModal(oldUsage.id);
  assert.ok(!el('stockUsageUnitField').classList.contains('hidden-view'));
  assert.match(el('stockUsageHelp').textContent, /沿用原有/);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(oldUsage.id).feedUsageUnit, '粒');
  assert.equal(byId(oldUsage.id).feedUsagePerItem, 6);
  ui.openEditModal(oldUsage.id);
  set('fieldSubtype', '肉干');
  assert.equal(el('fieldUsagePerItem').value, '');
  set('fieldSubtype', '猫条');
  assert.equal(el('fieldUsageUnit').value, '粒');
  assert.equal(el('fieldUsagePerItem').value, '6');
  ui.closeItemModal();
  console.log('Contextual usage conversion and legacy values pass');

  reset();
  ui.openAddModal();
  const visibleUnits = () => Array.from(el('fieldUnit').options, option => option.value);
  for (const [category, subtype, units, selected] of [
    ['dry', '', ['袋', '包', '桶'], '袋'],
    ['can', '罐头', ['罐'], '罐'],
    ['can', '餐盒', ['杯', '盒'], '杯'],
    ['can', '餐包', ['包'], '包'],
    ['can', '', ['罐', '盒', '杯', '包'], '罐'],
    ['treat', '猫条', ['支'], '支'],
    ['treat', '肉干', ['袋', '包'], '袋'],
    ['treat', '饼干', ['袋', '包', '盒'], '袋'],
    ['treat', '洁齿', ['袋', '包'], '袋'],
    ['treat', '奶制品', ['盒', '瓶', '罐', '包', '袋'], '盒'],
    ['treat', '其他', ['袋', '包', '盒', '罐', '支'], '袋'],
    ['treat', '', ['袋', '包', '盒', '罐', '支'], '袋'],
    ['freeze', '主食冻干', ['袋', '包', '罐', '桶'], '袋'],
    ['freeze', '零食冻干', ['袋', '包', '罐', '桶'], '袋'],
    ['freeze', '冻干粉末', ['瓶', '罐', '袋', '包', '桶'], '瓶'],
    ['supp', '粉剂', ['瓶', '罐', '袋', '包'], '瓶'],
    ['supp', '膏剂', ['支', '瓶', '罐'], '支'],
    ['supp', '液体', ['瓶', '支', '包'], '瓶'],
    ['supp', '片剂', ['瓶', '盒', '袋'], '瓶'],
    ['supp', '胶囊', ['瓶', '盒', '袋'], '瓶'],
    ['supp', '', ['瓶', '罐', '支', '盒', '袋', '包'], '瓶'],
    ['med', '片剂', ['盒', '瓶'], '盒'],
    ['med', '胶囊', ['盒', '瓶'], '盒'],
    ['med', '膏剂', ['支', '瓶'], '支'],
    ['med', '滴剂/液体', ['支', '瓶'], '支'],
    ['med', '', ['支', '瓶', '盒', '包'], '支'],
    ['supplies', '猫砂', ['袋', '包', '盒'], '袋'],
    ['supplies', '清洁用品', ['瓶', '包', '袋'], '瓶'],
    ['supplies', '一次性用品', ['包', '盒', '袋'], '包'],
    ['supplies', '配件耗材', ['盒', '包', '袋'], '盒'],
    ['supplies', '', ['袋', '包', '盒', '瓶'], '袋']
  ]) {
    chooseForm(category, subtype);
    assert.deepEqual(visibleUnits(), units, category + ':' + subtype);
    assert.equal(el('fieldUnit').value, selected);
    assert.equal(el('fieldUnit').disabled, false);
  }
  // 常用规格、保质期和外包装也只列这个类型的
  const texts = id => Array.from(el(id).querySelectorAll('button'), button => button.textContent);
  const outerUnits = () => Array.from(el('fieldPackOuterUnit').options, option => option.value);
  for (const [category, subtype, weights, months, outers] of [
    ['dry', '', ['50g', '400g', '1.5kg', '1.8kg', '4.5kg', '5.4kg'], [12, 18, 21, 24], ['箱', '盒', '袋', '桶']],
    ['can', '罐头', ['50g', '85g', '100g', '170g'], [18, 24, 36], ['盒', '箱', '包']],
    ['can', '餐包', ['40g', '50g', '85g'], [18, 24, 36], ['盒', '箱']],
    ['freeze', '主食冻干', ['2g', '5g', '100g', '150g', '320g', '500g'], [12, 18, 24], ['盒', '箱', '袋', '桶']],
    ['treat', '猫条', ['12g', '14g', '15g'], [12, 18, 24], ['盒', '袋', '桶', '箱']],
    ['supp', '膏剂', ['50g', '120g'], [12, 18, 24, 36], ['盒', '箱']],
    ['supp', '液体', ['30ml', '60ml', '100ml'], [12, 18, 24, 36], ['盒', '箱']],
    ['supp', '片剂', ['30片', '60片', '120片'], [12, 18, 24, 36], ['盒', '箱']],
    ['med', '滴剂/液体', ['0.75ml', '1ml', '5ml', '10ml'], [18, 24, 36], ['盒', '箱']],
    ['med', '胶囊', ['10粒', '20粒', '30粒'], [18, 24, 36], ['箱', '盒']],
    ['supplies', '猫砂', ['2.5kg', '5kg', '10kg'], [12, 24, 36], []],
    ['supplies', '一次性用品', ['20片', '50片', '100片'], [12, 24, 36], []]
  ]) {
    chooseForm(category, subtype);
    const name = category + ':' + subtype;
    assert.deepEqual(texts('stockWeightPresetOptions'), weights, name);
    assert.deepEqual(texts('shelfPresetsBar'), months.map(value => value + '个月'), name);
    assert.deepEqual(outerUnits(), outers, name);
    if (category === 'supplies') assert.equal(el('fieldNetWeightUnit').value, subtype === '猫砂' ? '千克' : '片', name + '：只换显示，存的单位不变');
  }
  // 已经填了规格：换类型时单位不变，不常用的也留在列表里
  chooseForm('supplies', '猫砂');
  set('fieldNetWeight', '6');
  el('fieldNetWeight').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldNetWeightUnit', '升');
  set('fieldSubtype', '一次性用品');
  assert.equal(el('fieldNetWeightUnit').value, '升');
  assert.equal(el('fieldNetWeight').value, '6');
  // 常用规格跟着单位走，点了只填数字；先填数字再选单位，数字留着
  chooseForm('supplies', '猫砂');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['6L', '10L', '20L']);
  el('stockWeightPresetOptions').querySelectorAll('button')[1].click();
  assert.deepEqual([el('fieldNetWeight').value, el('fieldNetWeightUnit').value], ['10', '升']);
  set('fieldNetWeightUnit', '千克');
  assert.equal(el('fieldNetWeight').value, '10');
  set('fieldNetWeight', '2500');
  set('fieldNetWeightUnit', '克');
  assert.equal(el('fieldNetWeight').value, '2500');
  assert.equal(el('stockWeightPresetOptions').querySelector('[aria-pressed="true"]').textContent, '2500g');
  // 选好形态的营养品、药品单位固定；没选形态的可以选，常用规格跟着变
  const pickable = () => !el('fieldNetWeightUnit').classList.contains('hidden-view');
  chooseForm('supp', '液体');
  assert.deepEqual([pickable(), el('netWeightUnit').textContent, el('fieldNetWeightUnit').value], [false, 'ml', '毫升']);
  chooseForm('supp', '粉剂');
  assert.deepEqual([pickable(), el('netWeightUnit').textContent, el('fieldNetWeightUnit').value], [false, 'g', '克']);
  chooseForm('med', '');
  assert.deepEqual([pickable(), texts('stockWeightPresetOptions')[0]], [true, '10g']);
  set('fieldNetWeightUnit', '毫克');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['10mg', '50mg', '100mg']);
  // 片剂、胶囊：填每盒几片，常见数量跟着包装变
  chooseForm('med', '片剂');
  assert.ok(el('netWeightField').classList.contains('hidden-view'));
  assert.equal(w.document.querySelector('label[for="fieldUsagePerItem"]').textContent, '每盒几片');
  assert.equal(w.document.querySelectorAll('#fieldUsagePerItem').length, 1);
  el('stockWeightPresetOptions').querySelectorAll('button')[1].click();
  assert.equal(el('fieldUsagePerItem').value, '20');
  set('fieldUnit', '瓶');
  assert.deepEqual(texts('stockWeightPresetOptions'), ['30片', '60片', '120片']);
  // 混合口味：药品、片剂没有
  const flavorsShown = () => !el('fieldMixedFlavors').closest('.stock-pack-flavor-card').parentElement.classList.contains('hidden-view');
  for (const [category, subtype, shown] of [['dry', '', true], ['supp', '粉剂', true], ['supp', '胶囊', false], ['med', '膏剂', false]]) {
    chooseForm(category, subtype);
    assert.equal(flavorsShown(), shown, category + subtype);
  }
  ui.closeItemModal();
  ui.openAddModal();
  chooseForm('treat', '猫条');
  assert.ok(el('stockUsageConfig').classList.contains('hidden-view'));
  const innerPackage = el('stockInnerPackage');
  el('fieldPackagingEnabled').click();
  assert.equal(innerPackage.parentElement.id, 'stockQuantityGrid');
  assert.doesNotMatch(el('stockPurchasePackaging').textContent, /密封/, '不再问密封方式');
  assert.equal(el('fieldUnit').value, '支');
  set('fieldPackSize', '6');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal(el('fieldQty').value, '6');
  el('fieldPackagingEnabled').click();
  chooseForm('freeze', '冻干粉末');
  assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
  assert.equal(el('stockUsageConfig').open, true);
  assert.ok(el('stockUsageConfig').classList.contains('stock-usage-inline'));
  assert.equal(el('fieldUsageUnit').value, '勺');
  assert.ok(el('stockUsageUnitField').classList.contains('hidden-view'));
  assert.equal(el('stockUsageHelp').textContent, '填写后可按勺自动扣库存');
  el('fieldPackagingEnabled').click();
  set('fieldPackOuterUnit', '袋');
  assert.equal(el('fieldUnit').value, '瓶', '内包装不冲突就不动');
  set('fieldUnit', '袋');
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['盒', '袋'], '内包装选成和外包装一样的，外包装换一个');
  set('fieldPackOuterUnit', '袋');
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['袋', '瓶'], '外包装选成和内包装一样的，内包装换一个');
  ui.closeItemModal();

  const legacyStick = make('legacy-box-stick', 1, '盒', {
    category: 'treat', subtype: '猫条', feedUsageUnit: '支', feedUsagePerItem: 6
  });
  reset(legacyStick);
  ui.openEditModal(legacyStick.id);
  assert.equal(el('fieldUnit').value, '盒');
  assert.ok(Array.from(el('fieldUnit').options).some(option => option.value === '盒' && /历史/.test(option.textContent)));
  assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
  set('fieldUsagePerItem', '8');
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(legacyStick.id).unit, '盒');
  assert.equal(byId(legacyStick.id).feedUsagePerItem, 8);
  ui.openRestockModal(byId(legacyStick.id));
  assert.equal(el('fieldUnit').value, '盒');
  assert.equal(el('fieldUsagePerItem').value, '8');
  ui.closeItemModal();
  ui.openEditModal(legacyStick.id);
  set('fieldUnit', '支');
  assert.ok(!el('stockUsageConfig').classList.contains('hidden-view'));
  assert.match(el('stockUsageHelp').textContent, /清空换算数量或改为 1/);
  ui.closeItemModal();

  reset();
  ui.openAddModal();
  chooseForm('freeze', '冻干粉末');
  set('fieldBrand', '测试牌');
  set('fieldName', '冻干粉');
  set('fieldNetWeight', '100');
  set('fieldProdDate', today);
  el('stockUsageConfig').open = true;
  set('fieldUsagePerItem', '20');
  el('itemForm').requestSubmit();
  await settle();
  const freezePowder = state.items.find(row => row.name === '冻干粉');
  assert.ok(freezePowder);
  assert.equal(freezePowder.feedUsageUnit, '勺');
  assert.equal(freezePowder.feedUsagePerItem, 20);
  assert.equal(ui.parseFeedPortion('5勺', freezePowder).fraction, 0.25);
  ui.openFeedModal(freezePowder.id, today);
  set('feedAmountInput', '5勺');
  el('feedForm').requestSubmit();
  assert.match(el('confirmFacts').textContent, /当天.*总量.*目标/);
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId(freezePowder.id).openRemainFraction, 0.75);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(byId(freezePowder.id).isOpened, false);

  const legacySpec = domain.sanitizeItem({
    id: 'legacy-spec', category: 'freeze', subtype: '冻干粉末', unit: '袋',
    brand: '测试牌', name: '旧商品', quantity: 1, spec: '100g', notes: '原备注', expDate: '2099-01-01'
  });
  assert.equal(legacySpec.notes, '原备注；包装补充：100g');
  assert.equal(legacySpec.spec, '100g');
  assert.equal(legacySpec.unit_net_weight_g, 100);
  assert.equal(domain.getProductGroupKey(legacySpec), domain.getProductGroupKey({ ...json(legacySpec), notes: '原备注' }));
  assert.equal(domain.sanitizeItem(legacySpec).notes, legacySpec.notes);
  legacySpec.notes = '用户修改后的备注';
  assert.equal(domain.sanitizeItem(legacySpec).notes, '用户修改后的备注');
  const supplySpec = make('supply-spec', 1, '袋', { category: 'supplies', spec: '无香', notes: '原备注' });
  assert.equal(supplySpec.notes, '原备注');
  reset(legacySpec, supplySpec);
  ui.openEditModal(legacySpec.id);
  assert.ok(el('stockPackagingSupplementField').classList.contains('hidden-view'));
  const effect = name => Array.from(el('stockEffectTags').querySelectorAll('.effect-chip .ec-name')).find(node => node.textContent === name);
  const createEffect = name => {
    el('effectPickerGrid').querySelector('[data-effect-new]').click();
    el('fieldEffectCustom').value = name;
    el('fieldEffectCustom').dispatchEvent(new w.Event('input', { bubbles: true }));
    el('addEffectCustomBtn').click();
  };
  el('openEffectPickerBtn').click();
  createEffect('拌粮');
  assert.ok(effect('拌粮'));
  assert.ok(el('stockEffectTagsField').classList.contains('is-open'));
  assert.equal(el('openEffectPickerBtn').getAttribute('aria-expanded'), 'true');
  assert.equal(el('effectPickerGrid').querySelectorAll('.effect-picker-cell').length > 19, true);
  assert.equal(el('effectPickerSearch'), null);
  assert.equal(el('effectPickerCommon'), null);
  el('effectPickerGrid').querySelector('[data-effect-new]').click();
  assert.ok(el('effectCreateCard').closest('.effect-create-wrap').classList.contains('is-open'));
  el('fieldEffectCustom').value = '<自定义>';
  el('fieldEffectCustom').dispatchEvent(new w.Event('input', { bubbles: true }));
  el('addEffectCustomBtn').click();
  assert.ok(effect('<自定义>'));
  assert.equal(el('effectPickerCount').textContent, '已选 2 个');
  assert.equal(el('stockEffectTags').querySelector('自定义'), null);
  el('effectPickerDoneBtn').click();
  assert.ok(!el('stockEffectTagsField').classList.contains('is-open'));
  assert.equal(el('openEffectPickerBtn').getAttribute('aria-expanded'), 'false');
  set('fieldSubtype', '零食冻干');
  assert.ok(effect('<自定义>'));
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual(json(byId(legacySpec.id).effectTags), ['拌粮', '<自定义>']);
  assert.equal(byId(legacySpec.id).notes, '用户修改后的备注');
  assert.equal(byId(legacySpec.id).spec, '100g');
  assert.deepEqual(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok, true);
  const invalidTags = (await backup());
  invalidTags.items[0].effectTags = '拌粮';
  assert.match(storage.validateAndParseBackup(JSON.stringify(invalidTags)).error, /功效标签/);
  await persisted(s => assert.deepEqual(json(s.items.find(row => row.id === legacySpec.id).effectTags), ['拌粮', '<自定义>']));
  ui.openRestockModal(byId(legacySpec.id));
  assert.ok(effect('<自定义>'));
  assert.equal(el('fieldNotes').value, '用户修改后的备注');
  ui.closeItemModal();
  ui.openEditModal(supplySpec.id);
  assert.ok(!el('stockPackagingSupplementField').classList.contains('hidden-view'));
  assert.ok(el('stockEffectTagsField').classList.contains('hidden-view'));
  assert.equal(el('fieldSpec').value, '无香');
  ui.closeItemModal();

  const unmigrated = { ...json(byId(legacySpec.id)), notes: '旧备注' };
  delete unmigrated.legacySpecInNotes;
  reset(unmigrated);
  assert.ok(await save());
  await new Promise(resolve => storage.loadFromStorage(resolve));
  await settle();
  assert.equal(byId(legacySpec.id).notes, '旧备注；包装补充：100g');
  await persisted(s => assert.equal(s.items[0].notes, '旧备注；包装补充：100g'));
  byId(legacySpec.id).notes = '';
  assert.ok(await save());
  await new Promise(resolve => storage.loadFromStorage(resolve));
  assert.equal(byId(legacySpec.id).notes, '');

  reset();
  ui.openAddModal();
  chooseForm('med', '片剂');
  el('fieldPackagingEnabled').click();
  assert.deepEqual([el('fieldPackOuterUnit').value, el('fieldUnit').value], ['箱', '盒']);
  set('fieldPackSize', '6');
  el('fieldPackSize').dispatchEvent(new w.Event('input', { bubbles: true }));
  set('fieldBrand', '测试牌');
  set('fieldName', '药片');
  set('fieldUsagePerItem', '20');
  set('fieldProdDate', today);
  assert.ok(el('stockUsageConfig').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  const tablet = state.items.find(row => row.name === '药片');
  assert.ok(tablet);
  assert.equal(tablet.unit, '盒');
  assert.deepEqual([tablet.feedUsageUnit, tablet.feedUsagePerItem, tablet.unit_net_weight_g, tablet.openDaysLimit], ['片', 20, null, null]);
  assert.equal(utils.formatInventoryItemSpec(tablet), '每盒20片');
  assert.equal(tablet.quantity, 6);
  assert.equal(tablet.purchasePackaging.size, 6);
  assert.ok(storage.validateAndParseBackup(JSON.stringify((await backup()))).ok);
  ui.openFeedModal(tablet.id, today);
  assert.equal(el('feedAmountInput').value, '1片', '默认按片，不是整盒');
  assert.deepEqual(Array.from(el('feedPortionChips').querySelectorAll('button:not(.hidden-view)'), button => button.textContent), ['半片', '1片', '2片']);
  assert.match(el('feedCareDeductHelp').textContent, /扣 1片，余 120片 → 119片/);
  assert.equal(el('feedMedicationUsageMode').value, 'continuous', '一盒分几天吃');
  if (!el('feedDeductStock').checked) el('feedDeductStock').click();
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(byId(tablet.id).quantity, 6);
  assert.equal(byId(tablet.id).openRemainFraction, 0.95);
  assert.equal(byId(tablet.id).openedDate, today, '吃了一片，开封日期留着');
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(byId(tablet.id).quantity, 6);
  assert.equal(byId(tablet.id).isOpened, false);
  console.log('Shape units, powder and historical packaging pass');

  // 营养液写了容量：按 ml 直接扣，不用另填换算
  const tonic = make('tonic', 1, '瓶', { category: 'supp', subtype: '液体', unit_net_weight_g: null, unit_spec_value: 60, unit_spec_unit: '毫升' });
  assert.equal(ui.parseFeedPortion('3ml', tonic).fraction, 0.05);
  // 以前按片入库的照旧：编辑时只能在片、粒之间改，不会变成 20 盒
  const loosePills = make('loose-pills', 20, '片', { category: 'med', subtype: '片剂', unit_net_weight_g: null });
  const sharedCans = make('shared-cans', 6, '杯', { subtype: '餐盒', purchasePackaging: { count: 1, outerUnit: '盒', size: 6, seal: 'shared' } });
  reset(tonic, loosePills, sharedCans);
  ui.openEditModal(loosePills.id);
  assert.deepEqual(visibleUnits(), ['片', '粒']);
  assert.ok(!el('netWeightField').classList.contains('hidden-view'));
  el('itemForm').requestSubmit();
  await settle();
  assert.deepEqual([byId(loosePills.id).unit, byId(loosePills.id).quantity], ['片', 20]);
  ui.openEditModal(sharedCans.id);
  el('itemForm').requestSubmit();
  await settle();
  assert.equal(byId(sharedCans.id).purchasePackaging.seal, 'shared', '以前选过共用密封的照旧');
  // 「保鲜」只用于吃的
  for (const [category, fresh] of [['dry', true], ['treat', true], ['supp', false], ['med', false]]) {
    const jar = make('wording-' + category, 2, '瓶', { category, isOpened: true, openedDate: today, openDaysLimit: 30, openRemainFraction: 0.5 });
    reset(jar);
    ui.switchTab('pantry');
    assert.match(el('pantryList').textContent, fresh ? /开封保鲜期剩 30 天/ : /开封后使用期限剩 30 天/, category);
    ui.openEditModal(jar.id);
    assert.equal(/保鲜/.test(el('itemForm').textContent), fresh, category);
    ui.closeItemModal();
    jar.isOpened = false;
    ui.openFeedModal(jar.id, today);
    assert.equal(/保鲜/.test(el('feedForm').textContent), fresh, category);
    ui.closeFeedModal();
  }
  console.log('Liquid volume, loose pills and shared seal history pass');

  const noWeight = make('no-weight', 1, '杯');
  reset(noWeight);
  ui.openFeedModal(noWeight.id, today);
  set('feedAmountInput', '25g');
  assert.equal(el('feedDeductStock').checked, false);
  assert.equal(el('feedSplitAutoInfo').textContent, '份量无法换算，不会扣减库存');
  el('feedPortionChips').querySelector('[data-frac="0.5"]').click();
  assert.equal(el('feedDeductStock').checked, true);
  el('feedDeductStock').click();
  el('feedPortionChips').querySelector('[data-frac="0.5"]').click();
  assert.equal(el('feedDeductStock').checked, false);

  const undoMix = mixed();
  undoMix.flavors[0].openedDate = yesterday;
  undoMix.flavors[0].openRemainFraction = 0.75;
  reset(undoMix);
  ui.openFeedModal(undoMix.id, today);
  set('feedFlavorSelect', 'chicken');
  set('feedAmountInput', '半杯');
  assert.equal(el('feedSplitAutoInfo').textContent, '【鸡】扣25g，余38g → 13g');
  el('feedForm').requestSubmit();
  await settle();
  assert.equal(undoMix.flavors[0].openRemainFraction, 0.25);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(undoMix.flavors[0].openRemainFraction, 0.75);
  assert.equal(state.logs.length, 0);

  const finishedBatch = make('undo-finished', 1, '杯', { isOpened: true, openedDate: yesterday, openRemainFraction: 0.5 });
  reset(finishedBatch);
  ui.openFeedModal(finishedBatch.id, today);
  set('feedAmountInput', '半杯');
  el('feedForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  assert.equal(finishedBatch.quantity, 0);
  assert.match(el('toastEl').textContent, /已记录.*撤销/);
  el('toastEl').querySelector('button').click();
  await settle();
  assert.equal(finishedBatch.quantity, 1);
  assert.equal(finishedBatch.openRemainFraction, 0.5);
  assert.equal(state.logs.length, 0);
  await persisted(s => {
    assert.equal(s.logs.length, 0);
    assert.equal(s.items.find(row => row.id === finishedBatch.id).openRemainFraction, 0.5);
  });

  const changedBatch = make('undo-conflict', 1, '杯');
  reset(changedBatch);
  feed(changedBatch, '半杯');
  await settle();
  changedBatch.portionRevision = 'newer-change';
  el('toastEl').querySelector('button').click();
  assert.match(el('toastEl').textContent, /无法安全撤销/);
  assert.equal(state.logs.length, 1);
  assert.equal(changedBatch.openRemainFraction, 0.5);
  const timedBatch = make('undo-timeout', 1, '杯');
  reset(timedBatch);
  feed(timedBatch, '半杯');
  await settle();
  await new Promise(resolve => setTimeout(resolve, 2500));
  assert.ok(!el('toastEl').classList.contains('hidden-view'));
  await new Promise(resolve => setTimeout(resolve, 2700));
  assert.ok(el('toastEl').classList.contains('hidden-view'));
  console.log('Automatic deduction, previews and safe undo pass');

  item = make('box', 2, '盒', { category: 'can', purchasePackaging: { count: 1, outerUnit: '盒', size: 4 }, unit_net_weight_g: 50, price: 3 });
  const boxArchive = make('empty_box', 0, '盒', { sourceBatchId: 'box' });
  const otherItem = make('other-unit', 1, '罐');
  reset(item, boxArchive, otherItem);
  domain.appendStockHistory({ action: 'consume', itemId: item.id, category: item.category, brand: item.brand,
    name: item.name, unit: '盒', deltaText: '-1盒', beforeQty: 3, afterQty: 2, note: '自由文字盒装备注' });
  domain.appendStockHistory({ action: 'adjust', itemId: otherItem.id, category: otherItem.category, brand: otherItem.brand,
    name: otherItem.name, unit: '罐', deltaText: '-1罐', beforeQty: 2, afterQty: 1 });
  state.logs.push(domain.sanitizeLog({ id: 'box-log', date: today, itemId: item.id, category: item.category,
    brand: item.brand, name: item.name, productUnit: '盒', amount: '半盒', note: '自由文字盒装备注' }));
  ui.openEditModal(item.id);
  assert.equal(el('fieldUnit').disabled, false);
  set('fieldUnit', '杯');
  assert.equal(el('unitChangeHint').textContent, '单位已由 盒 改为 杯：数量 2 不变，请确认每杯净含量。');
  el('itemForm').requestSubmit();
  assert.match(el('confirmMessage').textContent, /历史记录里的单位也会一起更新/);
  el('confirmOkBtn').click();
  await settle();
  await settle();
  assert.equal(byId('box').quantity, 2);
  assert.equal(byId('box').unit, '杯');
  assert.equal(byId('box').price, 3);
  assert.equal(byId('box').unit_net_weight_g, 50);
  assert.equal(byId('empty_box').unit, '杯');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box' && row.action === 'consume').unit, '杯');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box' && row.action === 'consume').deltaText, '-1杯');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box' && row.action === 'consume').note, '自由文字盒装备注');
  assert.equal(state.stockHistory.find(row => row.itemId === 'other-unit').unit, '罐');
  assert.equal(state.logs[0].productUnit, '杯');
  assert.equal(state.logs[0].amount, '半盒');
  assert.equal(ui.getFeedingAmount(state.logs[0]).primary, '半杯', '更正单位以后，以前的份量照样能换算');
  assert.equal(ui.getFeedingAmount(state.logs[0]).grams, 25);
  assert.equal(state.logs[0].note, '自由文字盒装备注');
  assert.equal(state.stockHistory[0].deltaText, '内包装单位由 盒 更正为 杯');
  pass(21);
  await settle();
  await persisted(s => { assert.equal(s.items[0].unit, '杯'); assert.equal(s.items[0].quantity, 2); });
  assert.ok(await new Promise(resolve => storage.restorePreRestoreSnapshot(resolve)));
  assert.equal(byId('box').unit, '盒');
  assert.equal(byId('empty_box').unit, '盒');
  assert.equal(state.stockHistory.find(row => row.itemId === 'box').unit, '盒');
  assert.equal(state.logs.find(row => row.id === 'box-log').productUnit, '盒');
  assert.ok(!state.stockHistory.some(row => row.deltaText === '内包装单位由 盒 更正为 杯'));
  pass(22);

  assert.equal(domain.stockUnitCorrectionError(make('fractional-unit', 0.5, '杯'), '盒'),
    '当前剩余数量不是整数，无法仅更正计数单位。');
  assert.equal(domain.stockUnitCorrectionError(make('unsupported-unit', 1, '箱'), '杯'), '该单位暂不支持更正。');
  assert.equal(domain.stockUnitCorrectionError(make('same-outer', 1, '杯', {
    purchasePackaging: { count: 1, outerUnit: '盒', size: 1 }
  }), '盒'), '内包装不能与外包装相同。');
  assert.equal(domain.rewriteStockUnitDelta('+2杯', '杯', '盒'), '+2盒');
  assert.equal(domain.rewriteStockUnitDelta('-1杯', '杯', '盒'), '-1盒');
  assert.equal(domain.rewriteStockUnitDelta('+1杯(余1/2杯)', '杯', '盒'), '+1盒(余1/2盒)');
  assert.equal(domain.rewriteStockUnitDelta('余25%杯', '杯', '盒'), '余25%盒');
  assert.equal(domain.rewriteStockUnitDelta('拆封 1杯', '杯', '盒'), '拆封 1盒');
  assert.equal(domain.rewriteStockUnitDelta('恢复整杯', '杯', '盒'), '恢复整盒');
  assert.equal(domain.rewriteStockUnitDelta('恢复整杯未拆', '杯', '盒'), '恢复整盒未拆');
  assert.equal(domain.rewriteStockUnitDelta('罐 → 杯', '杯', '盒'), '罐 → 盒');
  assert.equal(domain.rewriteStockUnitDelta('自由文字：送人1杯', '杯', '盒'), '自由文字：送人1杯');
  const archivedUnit = make('archived-unit', 0, '听', { sourceBatchId: 'parent-unit' });
  reset(archivedUnit);
  ui.openEditModal(archivedUnit.id);
  assert.equal(el('fieldUnit').value, '听');
  assert.ok(Array.from(el('fieldUnit').options).some(option => option.value === '听'));
  assert.equal(el('fieldUnit').disabled, true);
  assert.ok(el('unitChangeHint').classList.contains('hidden-view'));

  const cancelledUnit = make('cancelled-unit', 2, '杯', { unit_net_weight_g: 40 });
  reset(cancelledUnit);
  ui.openEditModal(cancelledUnit.id);
  set('fieldUnit', '盒');
  el('itemForm').requestSubmit();
  el('confirmCancelBtn').click();
  assert.equal(byId(cancelledUnit.id).unit, '杯');
  assert.equal(el('fieldUnit').value, '盒');
  assert.ok(!el('itemModalBackdrop').classList.contains('hidden-view'));
  assert.equal(state.stockHistory.length, 0);
  ui.closeItemModal();

  const unchangedFractional = make('unchanged-fractional', 0.5, '杯', { unit_net_weight_g: 40 });
  reset(unchangedFractional);
  ui.openEditModal(unchangedFractional.id);
  el('itemForm').requestSubmit();
  assert.ok(el('confirmModalBackdrop').classList.contains('hidden-view'));
  assert.equal(byId(unchangedFractional.id).unit, '杯');
  await settle();

  const rollbackItem = make('rollback-unit', 2, '杯', { unit_net_weight_g: 40, price: 5 });
  reset(rollbackItem);
  domain.appendStockHistory({ action: 'create', itemId: rollbackItem.id, category: rollbackItem.category,
    brand: rollbackItem.brand, name: rollbackItem.name, unit: '杯', deltaText: '+2杯', beforeQty: 0, afterQty: 2 });
  state.logs.push(domain.sanitizeLog({ id: 'rollback-log', date: today, itemId: rollbackItem.id,
    category: rollbackItem.category, brand: rollbackItem.brand, name: rollbackItem.name,
    productUnit: '杯', amount: '半杯', note: '保留杯字' }));
  const originalSaveToStorage = storage.saveToStorage;
  storage.saveToStorage = (_silent, done) => done(false);
  ui.openEditModal(rollbackItem.id);
  set('fieldUnit', '盒');
  el('itemForm').requestSubmit();
  el('confirmOkBtn').click();
  await settle();
  await settle();
  assert.equal(byId(rollbackItem.id).unit, '杯');
  assert.equal(state.stockHistory.length, 1);
  assert.equal(state.stockHistory[0].unit, '杯');
  assert.equal(state.logs[0].productUnit, '杯');
  assert.ok(!el('itemModalBackdrop').classList.contains('hidden-view'));
  storage.saveToStorage = originalSaveToStorage;
  ui.closeItemModal();
  const grainItem = make('grain-unit', 2, '粒', { category: 'med' });
  reset(grainItem);
  ui.openFeedModal(grainItem.id, today);
  assert.deepEqual(Array.from(w.document.querySelectorAll('#feedPortionChips [data-package-portion]'), button => button.textContent),
    ['1/4粒', '1/3粒', '半粒', '1粒']);
  ui.closeFeedModal();
  const legacyPortionItem = make('legacy-portion-unit', 2, '听');
  reset(legacyPortionItem);
  ui.openFeedModal(legacyPortionItem.id, today);
  assert.deepEqual(Array.from(w.document.querySelectorAll('#feedPortionChips [data-package-portion]'), button => button.textContent),
    ['1/4', '1/3', '1/2', '1听']);
  ui.closeFeedModal();
  console.log('Stock unit edit validation, legacy option and rollback pass');

  item = make('backup', 1, '杯', { spec: '规格备注', unit_net_weight_g: 50 });
  reset(item);
  feed(item, '46g');
  await settle();
  const partial = (await backup());
  assert.ok((await restore(partial, false)).ok);
  await persisted(s => {
    assert.equal(s.items[0].openRemainFraction, partial.items[0].openRemainFraction);
    assert.deepEqual(json(s.logs[0].portionChange), partial.logs[0].portionChange);
    assert.equal(s.stockHistory[0].id, partial.stockHistory[0].id);
  });
  pass(23);
  feed(byId('backup'), '4g');
  await settle();
  assert.equal(el('confirmTitle').textContent, '这杯已用完，是否核销？');
  el('confirmOkBtn').click();
  await settle();
  assert.equal(byId('backup').quantity, 0);
  assert.ok((await restore(partial)).ok);
  assert.equal(byId('backup').quantity, 0);
  assert.equal(state.logs.length, 2);
  await persisted(s => {
    assert.equal(s.items[0].quantity, 0);
    assert.ok(s.items[0].finishedDate);
    assert.equal(s.logs.length, 2);
  });
  pass(24);
  w.close();
}

run().catch(error => { console.error(error); process.exit(1); });
