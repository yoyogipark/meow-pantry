/* Meow Pantry Constants & Category Taxonomy (Food vs Supplement vs Medicine) */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};

  MP.SCHEMA_VERSION = 6;
  MP.BACKUP_VERSION = 4;
  MP.BACKUP_SCHEMA_VERSION = 4;
  MP.PHOTO_REF_PREFIX = 'mp-photo:';
  MP.isPhotoId = function (id) {
    return typeof id === 'string' && /^[0-9a-z-]+:[1-9][0-9]*$/.test(id);
  };
  MP.MAX_ITEM_IMAGES = 6;
  // 「开封」动作的唯一图标（剪刀）：卡片菜单「记开封」、确认开封面板、开封记录都引用它。
  // 「冻干」分类的立方体图标表示分类，不是开封，不用这个。
  MP.ICON_OPEN = 'scissors';
  MP.FEEDING_DAY_START_HOUR = 2;
  MP.FEED_DUPLICATE_WINDOW_MINUTES = 5;
  MP.FEED_RECENT_PORTION_SAMPLE_SIZE = 10;
  MP.FEED_RECENT_PORTION_LIMIT_MULTIPLIER = 2;

  // Storage keys strictly preserved for 100% backward compatibility with existing user data
  MP.STORAGE_KEYS = {
    ITEMS: 'meow_pantry_v1_data',
    SETTINGS: 'meow_pantry_v1_settings',
    LOGS: 'meow_pantry_v1_logs',
    STOCK_HISTORY: 'meow_pantry_v1_stock_history',
    LOCAL_STATE: 'meow_pantry_local_state',
    PRE_RESTORE_SNAPSHOT: 'meow_pantry_v1_pre_restore_snapshot',
    IDB_COMMIT: 'meow_pantry_internal_commit'
  };

  MP.IDB_CONFIG = {
    NAME: 'MeowPantryLocalDB',
    VERSION: 6,
    STORE: 'kv',
    PHOTOS: 'photos',
    ATTACHMENTS: 'attachments',
    RESTORE_JOBS: 'restoreJobs',
    RESTORE_PARTS: 'restoreParts'
  };

  // Explicit `group` property cleanly separates ordinary food, supplements, and medicine!
  MP.CATEGORIES = {
    dry:    { label: '猫粮',   group: 'food', defaultUnit: '袋', defaultOpenDays: 45, defaultShelfMonths: 18 },
    can:    { label: '湿粮',   group: 'food', defaultUnit: '罐', defaultOpenDays: 3,  defaultShelfMonths: 24 },
    freeze: { label: '冻干',   group: 'food', defaultUnit: '包', defaultOpenDays: 60, defaultShelfMonths: 18 },
    treat:  { label: '零食',   group: 'food', defaultUnit: '盒', defaultOpenDays: 14, defaultShelfMonths: 18 },
    supp:   { label: '营养品', group: 'supp', defaultUnit: '瓶', defaultOpenDays: 90, defaultShelfMonths: 24 },
    med:    { label: '药品',   group: 'med',  defaultUnit: '支', defaultOpenDays: 30, defaultShelfMonths: 36 },
    supplies: { label: '日用品', group: 'supplies', defaultUnit: '袋', defaultOpenDays: 90, defaultShelfMonths: null }
  };

  MP.CATEGORY_GROUPS = {
    food: { key: 'food', label: '普通食品', cats: ['dry', 'can', 'freeze', 'treat'] },
    supp: { key: 'supp', label: '营养品',   cats: ['supp'] },
    med:  { key: 'med',  label: '药品护理', cats: ['med'] },
    supplies: { key: 'supplies', label: '日用品', cats: ['supplies'] }
  };

  MP.CURRENCIES = {
    CNY: { code: 'CNY', label: '人民币', prefix: 'CN¥', unitWord: '元', decimals: 2, step: '0.01', placeholder: '0.00' },
    JPY: { code: 'JPY', label: '日元',   prefix: 'JP¥', unitWord: '円', decimals: 0, step: '1', placeholder: '0' }
  };

  MP.FOOD_SUBTYPES = {
    can: { label: '包装类型', options: ['罐头', '餐盒', '餐包'], mustChoose: true },
    freeze: { label: '冻干类型', options: ['主食冻干', '零食冻干', '冻干粉末'] },
    dry: { label: '商品形态', options: [], optional: true, hidden: true },
    treat: { label: '商品形态', options: ['猫条', '肉干', '饼干', '洁齿', '奶制品', '其他'], optional: true },
    supp: { label: '商品形态', options: ['粉剂', '膏剂', '液体', '片剂', '胶囊'], optional: true },
    med: { label: '药品形态', options: ['片剂', '胶囊', '膏剂', '滴剂/液体'], custom: true, optional: true },
    supplies: { label: '日用品类型', options: ['猫砂', '清洁用品', '一次性用品', '配件耗材'], optional: true }
  };

  // Single source of truth for nursing projects used by the form and daily details.
  MP.NURSING_PROJECTS = {
    梳毛: { icon: 'nursing-comb', reminderDays: 3 },
    剪指甲: { icon: 'nursing-clippers', reminderDays: 14 },
    洗耳朵: { icon: 'nursing-ear', reminderDays: 14 },
    刷牙: { icon: 'nursing-toothbrush', reminderDays: 1 },
    洗澡: { icon: 'nursing-bath', reminderDays: 30 },
    其他: { icon: 'nursing-paw', reminderDays: 0 }
  };

  MP.NURSING_REMINDER_DAYS = Object.fromEntries(Object.entries(MP.NURSING_PROJECTS).map(function (entry) {
    return [entry[0], entry[1].reminderDays];
  }));

  MP.getNursingProjectIcon = function (project) {
    return (MP.NURSING_PROJECTS[project] || MP.NURSING_PROJECTS.其他).icon;
  };

  MP.FEED_PORTION_PRESETS = {
    dry: ['15g', '30g', '50g'],
    freeze: ['15g', '30g', '50g'],
    treat: ['15g', '30g', '50g'],
    can: ['0.5', '0.34', '0.25', '1']
  };
  MP.FEED_USAGE_UNITS = ['支', '粒', '个', '块', '根', '条', '勺', '片', '滴', 'g', 'ml', '份'];
  MP.ITEM_FORM_DEFAULTS = { units: ['袋', '罐', '包', '盒', '支', '粒', '片', '瓶', '杯'], netWeightUnit: '克' };
  /* 录入 / 编辑商品的选项，每个类别只列自己用得到的。
     units 可选包装单位（内包装，库存按它算）；outerUnits 组合包装的外包装；两个都是第一个为默认。
     shelfMonths 常用保质期（月）；flavors 为 false 表示没有混合口味。
     specs 常用规格：数组的单位是 specUnit（不写就是克）；湿粮按「用途」分两组；能选规格单位的按单位分组。
     specUnits 日用品的规格单位。pieces 片剂、胶囊：不填净含量，填每盒几片，pieceSpecs 是各种包装常见的数量。
     类型有自己的规则时（MP.ITEM_FORM_RULES）用类型的，没写的才用这里的。 */
  MP.SUPPLY_SPEC_UNITS = ['克', '千克', '毫升', '升', '片', '张'];
  MP.LEGACY_SUPPLY_SPEC_UNITS = ['包', '支', '瓶'];
  MP.ITEM_FORM_OPTIONS = {
    dry: { units: ['袋', '包', '桶'], outerUnits: ['箱', '盒', '袋', '桶'], shelfMonths: [12, 18, 21, 24], specs: [50, 400, 1500, 1800, 4500, 5400] },
    can: { units: ['罐', '盒', '杯', '包'], outerUnits: ['盒', '箱', '包'], shelfMonths: [18, 24, 36], specs: { main: [40, 50, 85, 100, 170], snack: [30, 50, 70, 85] } },
    freeze: { units: ['袋', '包', '罐', '瓶', '桶'], outerUnits: ['盒', '箱', '袋', '桶'], shelfMonths: [12, 18, 24], specs: [50, 100, 150, 320, 500] },
    treat: { units: ['袋', '包', '盒', '罐', '支'], outerUnits: ['盒', '袋', '桶', '箱'], shelfMonths: [12, 18, 24], specs: [15, 30, 50, 100] },
    supp: { units: ['瓶', '罐', '支', '盒', '袋', '包'], outerUnits: ['盒', '箱'], shelfMonths: [12, 18, 24, 36], specs: { '克': [10, 30, 60], '毫升': [5, 10, 30] } },
    med: { units: ['支', '瓶', '盒', '包'], outerUnits: ['盒', '箱'], shelfMonths: [18, 24, 36], flavors: false, specs: { '克': [10, 30, 60], '毫升': [5, 10, 30], '毫克': [10, 50, 100] } },
    supplies: { units: ['袋', '包', '盒', '瓶'], outerUnits: [], shelfMonths: [12, 24, 36], flavors: false, specUnits: MP.SUPPLY_SPEC_UNITS, specs: {} }
  };
  var PILL_COUNTS = { '盒': [10, 20, 30], '瓶': [30, 60, 120], '袋': [30, 60, 120] };
  MP.ITEM_FORM_RULES = {
    can: {
      '罐头': { units: ['罐'], specs: { main: [50, 85, 100, 170], snack: [70, 85] }, conversionLayout: 'none' },
      '餐盒': { units: ['杯', '盒'], specs: { main: [40, 50, 85, 100], snack: [30, 50, 70] }, conversionLayout: 'none' },
      '餐包': { units: ['包'], specs: { main: [40, 50, 85], snack: [30, 50, 70] }, conversionLayout: 'none' }
    },
    freeze: {
      '主食冻干': { units: ['袋', '包', '罐', '桶'], specs: [2, 5, 100, 150, 320, 500], conversionLayout: 'none' },
      '零食冻干': { units: ['袋', '包', '罐', '桶'], specs: [2, 5, 40, 60, 100], conversionLayout: 'inline', feedUnit: '块', feedUnits: ['块', '粒', '根', '条'] },
      '冻干粉末': { units: ['瓶', '罐', '袋', '包', '桶'], specs: [50, 100], conversionLayout: 'inline', feedUnit: '勺', help: '填写后可按勺自动扣库存' }
    },
    treat: {
      '猫条': { units: ['支'], specs: [12, 14, 15], conversionLayout: 'none', feedUnit: '支' },
      '猫条／肉泥条': { units: ['支'], specs: [12, 14, 15], conversionLayout: 'none', feedUnit: '支' },
      '肉干': { units: ['袋', '包'], specs: [30, 50, 100] },
      '饼干': { units: ['袋', '包', '盒'], specs: [30, 50, 100] },
      '洁齿': { units: ['袋', '包'], specs: [30, 50, 100] },
      '奶制品': { units: ['盒', '瓶', '罐', '包', '袋'], outerUnits: ['箱', '盒', '袋', '桶'], specs: [30, 50, 100] },
      '其他': { specs: [30, 50, 100] }
    },
    supp: {
      '粉剂': { units: ['瓶', '罐', '袋', '包'], outerUnits: ['盒', '箱', '袋'], specs: [2, 5, 30, 60, 100], conversionLayout: 'inline', feedUnit: '勺' },
      '膏剂': { units: ['支', '瓶', '罐'], specs: [50, 120], conversionLayout: 'collapsible' },
      '液体': { units: ['瓶', '支', '包'], specs: [30, 60, 100], specUnit: '毫升', conversionLayout: 'collapsible' },
      '片剂': { units: ['瓶', '盒', '袋'], pieces: '片', pieceSpecs: PILL_COUNTS, flavors: false, conversionLayout: 'none', feedUnit: '片' },
      '胶囊': { units: ['瓶', '盒', '袋'], pieces: '粒', pieceSpecs: PILL_COUNTS, flavors: false, conversionLayout: 'none', feedUnit: '粒' }
    },
    med: {
      '片剂': { units: ['盒', '瓶'], outerUnits: ['箱', '盒'], pieces: '片', pieceSpecs: PILL_COUNTS, conversionLayout: 'none', feedUnit: '片' },
      '胶囊': { units: ['盒', '瓶'], outerUnits: ['箱', '盒'], pieces: '粒', pieceSpecs: PILL_COUNTS, conversionLayout: 'none', feedUnit: '粒' },
      '膏剂': { units: ['支', '瓶'], specs: [5, 10, 15], conversionLayout: 'collapsible' },
      '滴剂/液体': { units: ['支', '瓶'], specs: [0.75, 1, 5, 10], specUnit: '毫升', conversionLayout: 'inline', feedUnit: '滴', help: '按支、按 ml 用不用填；填了可以按滴扣库存' }
    },
    supplies: {
      '猫砂': { units: ['袋', '包', '盒'], specUnits: ['千克', '克', '升'], specs: { '千克': [2.5, 5, 10], '克': [500, 1000, 2500], '升': [6, 10, 20] } },
      '清洁用品': { units: ['瓶', '包', '袋'], specUnits: ['毫升', '升', '克', '片'], specs: { '毫升': [250, 500, 1000], '升': [1, 2, 5], '克': [100, 500, 1000], '片': [40, 80, 100] } },
      '一次性用品': { units: ['包', '盒', '袋'], specUnits: ['片', '张'], specs: { '片': [20, 50, 100], '张': [20, 50, 100] } },
      '配件耗材': { units: ['盒', '包', '袋'], specUnits: ['片', '张', '克'], specs: { '片': [1, 3, 5, 10], '张': [1, 3, 5, 10], '克': [100, 200, 500] } }
    }
  };
  /* 功效图标配置：名称 / 分组 / 主色 col / 浅底 bg / 填充路径 fill / 在 fill 之上额外描边的路径 extra。
     描边路径 = fill + extra；页面（EffectBadge / EffectChip / 选择功效弹层）只引用这里，不再写死颜色和路径。 */
  MP.EFFECT_ICONS = {
    groups: ['基础', '消化', '皮毛', '脏器', '口眼', '驱虫免疫', '关节情绪'],
    defaultCommon: ['日常营养', '肠胃益生', '美毛', '排毛'],
    aliases: { '肠胃': '肠胃益生' },
    items: [
      { name: '日常营养', group: '基础', col: '#E8A25A', bg: '#FCEBD6', fill: 'M3 13h18a9 6.5 0 0 1-18 0Z', extra: 'M12 9.5s-3-1.8-3-3.8a1.6 1.6 0 0 1 3-.9 1.6 1.6 0 0 1 3 .9c0 2-3 3.8-3 3.8Z' },
      { name: '补水', group: '基础', col: '#5E93D1', bg: '#E3EEF9', fill: 'M12 3c3.6 4.6 6 7.7 6 11a6 6 0 0 1-12 0c0-3.3 2.4-6.4 6-11Z', extra: 'M9.2 14.5a2.8 2.8 0 0 0 2.3 2.6' },
      { name: '成长发育', group: '基础', col: '#6DA34D', bg: '#E6F2DA', fill: 'M12 12C12 8 9 5.5 5 5.5c0 4 3 6.5 7 6.5ZM12 10c0-3 2.5-5 6-5 0 3.5-2.5 5-6 5Z', extra: 'M12 20v-10' },
      { name: '体重管理', group: '基础', col: '#C0884E', bg: '#F5E8D8', fill: 'M5 6h14a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a1 1 0 0 1 1-1Z', extra: 'M8.5 12a3.5 3.5 0 0 1 7 0M12 12l1.6-2.2' },
      { name: '排毛', group: '消化', col: '#7C9E3F', bg: '#EAF1DA', fill: 'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0', extra: 'M7.5 10q4.5-2 9 1M6.5 13.5q5.5-1.5 11 1.5M9 17q3.5-1 7 0' },
      { name: '肠胃益生', group: '消化', col: '#D08A5A', bg: '#F9E6D9', fill: 'M9 4v4c-3 0-5 2.5-5 6s3 6 7 6 9-2 9-6-2.5-5-5.5-5c-1.5 0-2.5 1-2.5 2.5V4Z', extra: 'M9 14h.01M13 16h.01M15 13h.01' },
      { name: '美毛', group: '皮毛', col: '#D9A21E', bg: '#FBF0D3', fill: 'M12 3l2 5.5 5.5 2-5.5 2L12 18l-2-5.5-5.5-2 5.5-2Z', extra: 'M19 16l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7Z' },
      { name: '皮肤护理', group: '皮毛', col: '#E07A9A', bg: '#FBE3EA', fill: 'M12 8a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5ZM12 21a2.5 2.5 0 1 1 0-5 2.5 2.5 0 1 1 0 5ZM8 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0ZM21 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z', extra: 'M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0' },
      { name: '泌尿', group: '脏器', col: '#3FA0B5', bg: '#DDF1F5', fill: 'M12 4c3 4 5 6.6 5 9.5a5 5 0 0 1-10 0C7 10.6 9 8 12 4Z', extra: 'M9 14q1.5-1 3 0t3 0' },
      { name: '护肾', group: '脏器', col: '#B5675A', bg: '#F6E2DE', fill: 'M15 4c3 0 5 3 5 7.5S17.5 20 14 20c-2.5 0-3.5-2-3.5-3.5S12 14 12 12s-1.5-2.5-1.5-4.5C10.5 5.5 12.5 4 15 4Z', extra: 'M6 9q-2 3 0 6' },
      { name: '心脏健康', group: '脏器', col: '#D9534F', bg: '#FBE1E0', fill: 'M12 20s-8-4.6-8-10.5A4.5 4.5 0 0 1 12 6.8a4.5 4.5 0 0 1 8 2.7C20 15.4 12 20 12 20Z', extra: 'M6.5 12h2.5l1.5-2.5 2 5 1.5-2.5h3' },
      { name: '清新口气', group: '口眼', col: '#3F9E7E', bg: '#DDF2EA', fill: 'M5 19c0-8 5-13 14-14-1 9-6 14-14 14Z', extra: 'M5 19l7-7M15 15.5q2 .5 3 2M17 12.5q2.2.2 3.5 1.8' },
      { name: '洁齿', group: '口眼', col: '#2E8FBF', bg: '#DCEFF8', fill: 'M7.5 4c1.6 0 2.8.8 4.5.8S14.9 4 16.5 4C19 4 20 6 20 8.5c0 3-1.2 4.4-1.8 7.5-.5 2.5-.9 4-2 4-1.3 0-1.5-2.4-2.2-4.5-.4-1.2-1.1-1.5-2-1.5s-1.6.3-2 1.5C9.3 17.6 9.1 20 7.8 20c-1.1 0-1.5-1.5-2-4C5.2 12.9 4 11.5 4 8.5 4 6 5 4 7.5 4Z', extra: 'M8 8q1.5-1 3 0M16.5 1.5v3M15 3h3' },
      { name: '护眼泪痕', group: '口眼', col: '#5B7FC4', bg: '#E4EAF7', fill: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z', extra: 'M9.5 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0' },
      { name: '体内驱虫', group: '驱虫免疫', col: '#8A6CC9', bg: '#ECE8FA', fill: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0', extra: 'M7 14c1.5-2.5 3 .5 4.5-1.5s3-2.5 4.5-.5M5.6 5.6l12.8 12.8' },
      { name: '体外驱虫', group: '驱虫免疫', col: '#A866B8', bg: '#F4E6F7', fill: 'M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6Z', extra: 'M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0M9.5 10.2 8 9M14.5 10.2 16 9M9.5 13.8 8 15M14.5 13.8 16 15' },
      { name: '免疫力', group: '驱虫免疫', col: '#E06A3C', bg: '#FCE4D8', fill: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Z', extra: 'M12 8v8M8 12h8' },
      { name: '舒缓关节', group: '关节情绪', col: '#A57A4E', bg: '#F3E8DA', fill: 'M6.3 8.4a2.4 2.4 0 1 1 2.1-2.1l7.3 7.3a2.4 2.4 0 1 1 2.1 2.1 2.4 2.4 0 1 1-2.1 2.1l-7.3-7.3a2.4 2.4 0 1 1-2.1-2.1Z', extra: '' },
      { name: '舒缓情绪', group: '关节情绪', col: '#7A79C9', bg: '#E9E8F8', fill: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z', extra: 'M15 4h3l-3 3h3' }
    ],
    custom: {
      maxLength: 6, col: '#9A7B64', bg: '#F1EAE1',
      colors: ['#9A7B64', '#E8A25A', '#6DA34D', '#5E93D1', '#8A6CC9', '#E07A9A'],
      fill: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8Z', extra: 'M7.5 7.5h.01'
    }
  };

  MP.PALATABILITY = {
    love: { label: '超爱吃', suppLabel: '主动吃', emoji: '😍', bg: 'var(--accent-soft)', text: 'var(--accent-strong)' },
    ok:   { label: '正常吃', suppLabel: '拌粮吃', emoji: '😋', bg: 'var(--warn-soft)', text: 'var(--status-warning-text)' },
    coax: { label: '需哄吃', suppLabel: '需哄喂',   emoji: '😐', bg: 'var(--info-bg)', text: 'var(--info-text)' },
    meh:  { label: '不爱吃', suppLabel: '拒食', emoji: '😣', bg: 'var(--status-neutral-bg)', text: 'var(--text-main)' }
  };

  MP.getPalatabilityEmoji = function (key) {
    return MP.PALATABILITY[key]?.emoji || (key === 'mixed' ? '🔀' : '❔');
  };

  MP.MEDICATION_OUTCOMES = {
    '':        { label: '未记录', emoji: '➖' },
    smooth:    { label: '顺利',   emoji: '😊' },
    coaxed:    { label: '需哄喂', emoji: '🥺' },
    resisted:  { label: '抗拒',   emoji: '😣' },
    vomited:   { label: '吐了',   emoji: '🤮' }
  };

  MP.MEDICATION_PALATABILITY_OUTCOME = {
    love: 'smooth',
    ok: 'coaxed',
    coax: 'resisted',
    meh: 'vomited'
  };

  /** 用药和营养品共用同一套文字和表情。 */
  MP.getMedicationOutcomeInfo = function (value) {
    return MP.MEDICATION_OUTCOMES[Object.hasOwn(MP.MEDICATION_OUTCOMES, value) ? value : ''];
  };

  MP.STOCK_ACTION_META = {
    create:  { label: '新增入库', icon: 'package-plus', bg: 'var(--ok-soft)', text: 'var(--ok)', group: 'in' },
    restock: { label: '同款复购', icon: 'shopping-cart', bg: 'var(--ok-soft)', text: 'var(--ok)', group: 'in' },
    open:    { label: '拆封启用', icon: MP.ICON_OPEN, bg: 'var(--accent-soft)', text: 'var(--accent-strong)', group: 'consume' },
    unopen:  { label: '取消拆封', icon: 'lock', bg: 'var(--status-neutral-bg)', text: 'var(--text-muted)', group: 'adjust' },
    partial: { label: '分顿投喂', icon: 'utensils', bg: 'var(--warn-soft)', text: 'var(--status-warning-text)', group: 'consume' },
    consume: { label: '库存核销', icon: 'circle-check', bg: 'var(--ok-soft)', text: 'var(--ok)', group: 'consume' },
    discard: { label: '过期丢弃', icon: 'trash-2', bg: 'var(--danger-soft)', text: 'var(--status-danger-text)', group: 'adjust' },
    revert:  { label: '撤回退库', icon: 'refresh-cw', bg: 'var(--meal-paper-mauve)', text: 'var(--meal-ink-mauve)', group: 'adjust' },
    adjust:  { label: '手动改库存', icon: 'pencil', bg: 'var(--status-neutral-bg)', text: 'var(--text-main)', group: 'adjust' },
    delete:  { label: '删除批次', icon: 'trash-2', bg: 'var(--danger-soft)', text: 'var(--status-danger-text)', group: 'adjust' }
  };

  MP.COMMON_BRANDS = [
    '渴望 Orijen', '爱肯拿 Acana', '巅峰 ZiwiPeak', 'K9 Natural',
    '法米娜 Farmina', '百利 Instinct', '小李子 Leonardo', '鲜朗', '诚实一口', '金故',
    '红狗 RedDog', '骏宝 GimCat', '大宠爱 Revolution', '博来恩 Broadline', '海乐妙 Milprazon', '爱沃克 Advocate'
  ];

  MP.COMMON_LOCATIONS = ['真空储粮桶', '餐边柜', '储物柜', '冰箱冷藏', '零食抽屉', '医药箱'];

  MP.getCategoryGroup = function (catKey) {
    var c = MP.CATEGORIES[catKey];
    return c ? c.group : 'food';
  };

  MP.isFoodCategory = function (catKey) {
    return MP.getCategoryGroup(catKey) === 'food';
  };

  MP.getItemPalatability = function (item) {
    if (!item) return '';
    if (!item.flavors?.length) return item.palatability || '';
    var first = item.flavors[0].palatability || '';
    return item.flavors.every(function (flavor) { return (flavor.palatability || '') === first; })
      ? first : 'mixed';
  };

  MP.getPalatabilityBadgeInfo = function (item) {
    var key = MP.getItemPalatability(item);
    if (key === 'mixed') return { key: key, label: '口味分化', bg: 'var(--status-neutral-bg)', text: 'var(--status-neutral-text)' };
    if (!Object.hasOwn(MP.PALATABILITY, key)) return null;
    var p = MP.PALATABILITY[key];
    var grp = MP.getCategoryGroup(item.category);
    var medOutcome = grp === 'med' ? MP.MEDICATION_PALATABILITY_OUTCOME[key] : '';
    var medInfo = medOutcome ? MP.getMedicationOutcomeInfo(medOutcome) : null;
    var lbl = medInfo ? medInfo.label : (grp === 'supp' ? p.suppLabel : p.label);
    return {
      key: key,
      emoji: medInfo?.emoji,
      label: lbl,
      bg: p.bg,
      text: p.text
    };
  };

  MP.getItemImages = function (item) {
    if (!item) return [];
    if (Array.isArray(item.photoIds)) return item.photoIds.map(function (id) { return MP.PHOTO_REF_PREFIX + id; });
    var images = Array.isArray(item.images) ? item.images : [item.imageData || item.image];
    return images.filter(function (src) { return typeof src === 'string' && src.length > 20; });
  };

  MP.getItemCoverSrc = function (item) {
    var images = MP.getItemImages(item);
    if (images.length) return images[0];
    return MP.getDefaultCoverSrc(item);
  };

  MP.getDefaultCoverSrc = function (item) {
    var cat = (item && item.category && MP.CATEGORIES[item.category]) ? item.category : 'dry';
    var covers = MP.COVERS || {};
    return covers[cat] || covers.dry || '';
  };
})(typeof window !== 'undefined' ? window : globalThis);
