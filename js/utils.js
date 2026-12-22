/* Meow Pantry Pure Utilities: Strict Date Math (DST & Leap-Year Safe), Spec/Price Parsers, HTML Escape */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils = {};

  Utils.escapeHtml = function (str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  var categoryIconPaths = {
    dry: '<path d="M3 11h18"/><path d="M4 11c0 5 3.5 8 8 8s8-3 8-8"/><path d="M8 21h8"/>' +
      '<g stroke-width="1.6"><circle cx="6.9" cy="9" r="0.8"/><circle cx="10.3" cy="9" r="0.8"/>' +
      '<circle cx="13.7" cy="9" r="0.8"/><circle cx="17.1" cy="9" r="0.8"/><circle cx="8.6" cy="6.1" r="0.8"/>' +
      '<circle cx="12" cy="6.1" r="0.8"/><circle cx="15.4" cy="6.1" r="0.8"/></g>',
    can: '<ellipse cx="12" cy="5.5" rx="7" ry="2.5"/><path d="M5 5.5v13c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5v-13"/>' +
      '<path class="category-icon-chicken" stroke-width="1.5" d="M8.5 12.5C8.5 11.2 9.3 10.5 10.3 10.5S12 11.2 12 12.2C12 13 12.7 13.5 13.5 13.5C14.5 13.5 15.3 13 16 12C16.3 14 16 16 15 17C14 18.3 12 18.7 10.8 18C9.3 17.2 8.8 15.5 8.8 14.2C8.8 13.5 8.5 13.2 8.5 12.5Z"/><path class="category-icon-beak" stroke-width="1.5" d="m8.5 11.8-1.6.8 1.6.7"/>',
    freeze: '<path d="M10.5 7l6 3.5v7l-6 3.5-6-3.5v-7z"/><path d="M4.5 10.5l6 3.5 6-3.5"/>' +
      '<path d="M10.5 14v7"/><path d="M19.5 2v5M17 4.5h5"/><path d="M3.5 3.5v3M2 5h3"/>',
    treat: '<rect x="2.5" y="7.5" width="19" height="9" rx="1.5"/><path d="M5.5 7.5v9"/>' +
      '<path d="M8.5 12c2-2.6 5.4-2.8 7.8 0-2.4 2.8-5.8 2.6-7.8 0z"/><path d="M16.3 12l2.5-2v4z"/>',
    supp: '<rect x="9" y="3" width="6" height="3" rx="1"/><path d="M8 8a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2z"/>' +
      '<path d="M12 12v4"/><path d="M10 14h4"/>',
    med: '<g transform="translate(12 12) scale(.88) translate(-12 -12)">' +
      '<path d="M4.5 12.5l8-8a4.94 4.94 0 0 1 7 7l-8 8a4.94 4.94 0 0 1-7-7"/><path d="M8.5 8.5l7 7"/></g>',
    supplies: '<path d="m4 7 8-4 8 4-8 4z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/>',
    other: '<path d="M12 12.5c-2.5 0-5 2.2-5 4.6 0 1.6 1.3 2.4 2.7 2.4 1 0 1.5-.4 2.3-.4s1.3.4 2.3.4c1.4 0 2.7-.8 2.7-2.4 0-2.4-2.5-4.6-5-4.6z"/>' +
      '<circle cx="5.5" cy="11" r="1.5"/><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="7" r="1.5"/><circle cx="18.5" cy="11" r="1.5"/>'
  };

  Utils.getCategoryIcon = function (category, size) {
    var key = Object.hasOwn(categoryIconPaths, category) ? category : 'other';
    var pixels = size === 20 || size === 40 ? size : 28;
    return '<svg class="record-category-icon record-category-icon--' + key + '" width="' + pixels + '" height="' + pixels + '" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      categoryIconPaths[key] + '</svg>';
  };

  Utils.uiIcon = function (name, size) {
    if (!name) return '';
    var pixels = [20, 24].includes(size) ? size : 16;
    var id = name === 'paw-print' ? 'feed-paw' : 'ui-' + name;
    return '<svg class="ui-icon" width="' + pixels + '" height="' + pixels +
      '" aria-hidden="true"><use href="#' + Utils.escapeHtml(id) + '"></use></svg>';
  };

  // Rounded icon tile (DESIGN-SYSTEM.md §5.2): same block as the 基本资料 card icon, 20px icon.
  // tone: accent (theme orange), neutral (brown), danger (red).
  Utils.iconTile = function (name, tone) {
    return '<span class="icon-tile icon-tile--' + (tone || 'neutral') + '" aria-hidden="true">' + Utils.uiIcon(name, 20) + '</span>';
  };

  // Delete entry at the bottom of an edit page (DESIGN-SYSTEM.md §5.2); index.html has the same markup for the item form.
  Utils.deleteRow = function (attributes, title, note) {
    return '<button type="button" class="delete-row" ' + attributes + '>' + Utils.iconTile('trash-2', 'danger') +
      '<span class="delete-row-copy"><strong>' + title + '</strong><small>' + note + '</small></span>' +
      Utils.uiIcon('chevron-right', 16) + '</button>';
  };

  // Shared 备注 control (DESIGN-SYSTEM.md §10): dashed add row -> orange editor -> beige box. UI.bindNoteFields drives it;
  // index.html holds the same markup for the item and feeding forms.
  Utils.noteField = function (options) {
    var value = String(options.value == null ? '' : options.value);
    return '<div class="note-field ' + (value.trim() ? 'is-filled' : 'is-empty') + '" data-note-field>' +
      '<button type="button" class="note-field-add" data-note-add><span aria-hidden="true">+</span>添加备注</button>' +
      '<div class="note-field-head"><span>备注</span><button type="button" class="note-field-done" data-note-done>完成</button></div>' +
      '<div class="note-field-box"><textarea class="note-field-input" name="' + options.name + '" rows="1" aria-label="备注"' +
      (options.max ? ' maxlength="' + options.max + '"' : '') + ' placeholder="' + Utils.escapeHtml(options.placeholder) + '">' +
      Utils.escapeHtml(value) + '</textarea><span class="note-field-count" data-note-count></span>' +
      '<button type="button" class="note-field-edit" data-note-edit aria-label="编辑备注">' + Utils.uiIcon('pencil', 15) + '</button></div></div>';
  };

  // A saved note: speech-bubble icon + small grey text inside a record row; on a stock card (card = true), a dashed box with a 「备注」 label.
  Utils.noteView = function (text, card) {
    var value = String(text == null ? '' : text).trim();
    if (value && card) return '<p class="note-view note-view--card"><b class="note-view-label">备注</b><span>' + Utils.escapeHtml(value) + '</span></p>';
    return value ? '<p class="note-view">' + Utils.uiIcon('message-circle', 14) + '<span>' + Utils.escapeHtml(value) + '</span></p>' : '';
  };

  Utils.nursingProjectIcon = function (project) {
    return '<svg class="nursing-project-icon" width="18" height="18" aria-hidden="true" focusable="false"><use href="#' +
      Utils.escapeHtml(MP.getNursingProjectIcon(project)) + '"></use></svg>';
  };

  Utils.iconLabel = function (name, label, size) {
    return Utils.uiIcon(name, size) + Utils.escapeHtml(label);
  };

  // 公共空状态（DESIGN-SYSTEM.md §20.9）：固定 min-height、固定 24×24 图标区；icon 是已转义的 SVG / emoji span 的 HTML，可为空。
  // variant: 'card'（灰底圆角块）| 'small'（小号文字，用于卡片内一行提示）| ''（无底色）
  Utils.emptyNote = function (message, iconHtml, variant) {
    return '<div class="empty-note' + (variant ? ' empty-note--' + variant : '') + '">' +
      (iconHtml ? '<span class="empty-note-icon" aria-hidden="true">' + iconHtml + '</span>' : '') +
      '<span class="empty-note-text">' + Utils.escapeHtml(message) + '</span></div>';
  };

  Utils.getPalatabilityIcon = function (key, size) {
    return '<span class="palatability-emoji' + (size === 32 ? ' palatability-emoji--xl' : '') + '" aria-hidden="true">' +
      Utils.escapeHtml(MP.getPalatabilityEmoji(key)) + '</span>';
  };

  Utils.formatPalatabilityBadge = function (item, badge) {
    var icon = badge.emoji
      ? '<span class="medication-outcome-emoji" aria-hidden="true">' + Utils.escapeHtml(badge.emoji) + '</span>'
      : Utils.getPalatabilityIcon(badge.key);
    return icon + ' ' + Utils.escapeHtml(badge.label);
  };

  Utils.formatMedicationOutcome = function (value, category) {
    var info = MP.getMedicationOutcomeInfo(value || '', category);
    return '<span class="medication-outcome-emoji" aria-hidden="true">' + Utils.escapeHtml(info.emoji) + '</span>' +
      '<span>' + Utils.escapeHtml(info.label) + '</span>';
  };

  Utils.round2 = function (num) {
    var n = Number(num);
    if (!isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  };

  Utils.getTodayStr = function () {
    var now = new Date();
    var parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(now).reduce(function (result, part) {
      if (part.type !== 'literal') result[part.type] = part.value;
      return result;
    }, {});
    return parts.year + '-' + parts.month + '-' + parts.day;
  };

  Utils.getLocalTodayStr = function () {
    return Utils.formatDateObj(new Date());
  };

  Utils.getNowDateTimeStr = function (date) {
    var now = date || new Date();
    var y = now.getFullYear();
    var mo = String(now.getMonth() + 1).padStart(2, '0');
    var d = String(now.getDate()).padStart(2, '0');
    var h = String(now.getHours()).padStart(2, '0');
    var mi = String(now.getMinutes()).padStart(2, '0');
    return y + '-' + mo + '-' + d + ' ' + h + ':' + mi;
  };

  // 1 MB = 1,000,000 bytes, like the browser's download bar and the iPhone Files app, so the numbers can be compared.
  Utils.formatFileSize = function (bytes) {
    return bytes < 1000000 ? Math.max(1, Math.round(bytes / 1000)) + ' KB' : (bytes / 1000000).toFixed(1) + ' MB';
  };

  Utils.normalizeFeedingDateTime = function (value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return '';
    if (!Utils.parseLocalDate(value.slice(0, 10)) || Number(value.slice(11, 13)) > 23 ||
        Number(value.slice(14, 16)) > 59) return '';
    return value;
  };

  Utils.getFeedingDate = function (date) {
    var now = date || new Date();
    var naturalDate = Utils.formatDateObj(now);
    return now.getHours() < MP.FEEDING_DAY_START_HOUR
      ? Utils.shiftDaysFromDate(naturalDate, -1) : naturalDate;
  };

  Utils.getFeedingDateFromTime = function (value) {
    var time = Utils.normalizeFeedingDateTime(value);
    if (!time) return '';
    return Number(time.slice(11, 13)) < MP.FEEDING_DAY_START_HOUR
      ? Utils.shiftDaysFromDate(time.slice(0, 10), -1) : time.slice(0, 10);
  };

  Utils.formatFeedingDate = function (value, referenceDate) {
    var date = Utils.normalizeDateStr(value);
    if (!date) return '';
    var reference = Utils.normalizeDateStr(referenceDate) || Utils.getLocalTodayStr();
    var prefix = date.slice(0, 4) === reference.slice(0, 4) ? '' : Number(date.slice(0, 4)) + '年';
    return prefix + Number(date.slice(5, 7)) + '月' + Number(date.slice(8, 10)) + '日';
  };

  Utils.formatFeedingDateTime = function (value) {
    var time = Utils.normalizeFeedingDateTime(value);
    if (!time) return '未填写';
    return Utils.formatFeedingDate(time.slice(0, 10)) + ' ' + time.slice(11, 16);
  };

  // Strict local date parser anchored at 12:00:00 noon to avoid DST 23h/25h rounding drift
  // Also rejects impossible calendar dates like "2026-02-31" instead of rolling into March!
  Utils.parseLocalDate = function (str) {
    if (!str || typeof str !== 'string') return null;
    var clean = str.trim();
    var mMatch = clean.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (!mMatch) return null;
    var y = parseInt(mMatch[1], 10);
    var m = parseInt(mMatch[2], 10) - 1;
    var d = parseInt(mMatch[3], 10);
    if (y < 1990 || y > 2100 || m < 0 || m > 11 || d < 1 || d > 31) return null;
    var dt = new Date(y, m, d, 12, 0, 0, 0);
    if (dt.getFullYear() !== y || dt.getMonth() !== m || dt.getDate() !== d) {
      return null;
    }
    return dt;
  };

  Utils.normalizeDateStr = function (str) {
    var dt = Utils.parseLocalDate(str);
    return dt ? Utils.formatDateObj(dt) : '';
  };

  Utils.formatDateObj = function (dt) {
    if (!dt || isNaN(dt.getTime())) return '';
    var y = dt.getFullYear();
    var m = String(dt.getMonth() + 1).padStart(2, '0');
    var d = String(dt.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  };

  function shiftShelfDate(dt, num, unit) {
    if (unit === 'days') {
      dt.setDate(dt.getDate() + num);
    } else {
      var origDay = dt.getDate();
      dt.setMonth(dt.getMonth() + num);
      if (dt.getDate() !== origDay) {
        dt.setDate(0);
      }
    }
  }

  Utils.addShelfLife = function (dateStr, val, unit) {
    var dt = Utils.parseLocalDate(dateStr);
    var num = parseInt(val, 10);
    if (!dt || isNaN(num) || num <= 0) return '';
    shiftShelfDate(dt, num, unit);
    return Utils.formatDateObj(dt);
  };

  Utils.subtractShelfLife = function (expStr, val, unit) {
    var dt = Utils.parseLocalDate(expStr);
    var num = parseInt(val, 10);
    if (!dt || isNaN(num) || num <= 0) return '';
    shiftShelfDate(dt, -num, unit);
    return Utils.formatDateObj(dt);
  };

  Utils.calculateExpiryDate = function (production, value, unit) {
    var dt = Utils.parseLocalDate(production);
    var amount = Number(value);
    if (!dt || !Number.isSafeInteger(amount) || amount <= 0 || !['days', 'months', 'years'].includes(unit)) return '';
    shiftShelfDate(dt, unit === 'years' ? amount * 12 : amount, unit === 'years' ? 'months' : unit);
    dt.setDate(dt.getDate() - 1);
    return Utils.normalizeDateStr(Utils.formatDateObj(dt));
  };

  Utils.calculateProductionDate = function (expiry, value, unit) {
    var dt = Utils.parseLocalDate(expiry);
    var amount = Number(value);
    if (!dt || !Number.isSafeInteger(amount) || amount <= 0 ||
        !['days', 'months', 'years'].includes(unit)) return '';
    dt.setDate(dt.getDate() + 1);
    shiftShelfDate(dt, -(unit === 'years' ? amount * 12 : amount), unit === 'years' ? 'months' : unit);
    return Utils.normalizeDateStr(Utils.formatDateObj(dt));
  };

  Utils.diffDaysBetween = function (fromDateStr, toDateStr) {
    var dFrom = Utils.parseLocalDate(fromDateStr);
    var dTo = Utils.parseLocalDate(toDateStr);
    if (!dFrom || !dTo) return null;
    return (Date.UTC(dTo.getFullYear(), dTo.getMonth(), dTo.getDate()) -
      Date.UTC(dFrom.getFullYear(), dFrom.getMonth(), dFrom.getDate())) / 86400000;
  };

  Utils.diffDaysFromToday = function (targetDateStr, refTodayStr) {
    return Utils.diffDaysBetween(refTodayStr || Utils.getTodayStr(), targetDateStr);
  };

  Utils.openShelfEndDate = function (openedDate, limit) {
    return openedDate && limit > 0 ? Utils.addShelfLife(openedDate, limit, 'days') : '';
  };

  Utils.openShelfDaysRemaining = function (openedDate, limit, today) {
    return Utils.diffDaysFromToday(Utils.openShelfEndDate(openedDate, limit), today || Utils.getLocalTodayStr());
  };

  Utils.shiftDaysFromDate = function (baseDateStr, offsetDays) {
    var d = Utils.parseLocalDate(baseDateStr || Utils.getTodayStr());
    if (!d) return '';
    d.setDate(d.getDate() + (Number(offsetDays) || 0));
    return Utils.formatDateObj(d);
  };

  Utils.shiftDaysFromToday = function (offsetDays) {
    return Utils.shiftDaysFromDate(Utils.getTodayStr(), offsetDays);
  };

  Utils.formatCnDateText = function (dateStr) {
    if (!dateStr) return '未选择';
    var norm = Utils.normalizeDateStr(dateStr);
    if (!norm) return String(dateStr);
    var parts = norm.split('-');
    return parts[0] + '年' + parseInt(parts[1], 10) + '月' + parseInt(parts[2], 10) + '日';
  };

  Utils.calcConsumeDays = function (openStr, finishStr) {
    var diff = Utils.diffDaysBetween(openStr, finishStr);
    if (diff === null || diff < 0) return null;
    return diff === 0 ? 1 : diff;
  };

  Utils.getWeekdayName = function (dateStr) {
    var dt = Utils.parseLocalDate(dateStr);
    if (!dt) return '';
    var names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return names[dt.getDay()];
  };

  var mealSlots = [
    { id: 'breakfast', label: '早饭', display: '早上', icon: 'sunrise', legacy: ['早饭', '🌅 早饭'] },
    { id: 'lunch', label: '午饭', display: '中午', icon: 'sun', legacy: ['午饭', '☀️ 午饭'] },
    { id: 'afternoon', label: '下午', display: '下午', icon: 'cloud-sun', legacy: [] },
    { id: 'dinner', label: '晚饭', display: '晚上', icon: 'utensils', legacy: ['晚饭', '🌙 晚饭'] },
    { id: 'late_night', label: '夜宵', display: '夜宵', icon: 'moon', legacy: ['夜宵'] },
    { id: 'snack', label: '加餐/零食', display: '零食加餐', icon: 'cookie', legacy: ['加餐/零食', '🍪 加餐/零食'] },
    { id: 'care', label: '用药/护理', display: '用药／护理', icon: 'stethoscope', legacy: ['用药/护理', '🩺 用药/护理'] },
    { id: 'other', label: '其他', display: '其他', icon: '', legacy: ['其他', '投喂', '🍽️ 投喂'] }
  ];

  Utils.normalizeMealSlot = function (value) {
    var text = String(value || '').trim();
    var legacy = text.replace(/\uFE0F/g, '').replace(/\s/g, '');
    var slot = mealSlots.find(function (entry) {
      return entry.id === text || entry.legacy.some(function (alias) {
        return alias.replace(/\uFE0F/g, '').replace(/\s/g, '') === legacy;
      });
    });
    return slot ? slot.id : (text || 'other');
  };

  Utils.formatMealSlot = function (value) {
    var id = Utils.normalizeMealSlot(value);
    var slot = mealSlots.find(function (entry) { return entry.id === id; });
    return slot ? slot.label : id;
  };

  Utils.formatMealSlotDisplay = function (value) {
    var id = Utils.normalizeMealSlot(value);
    var slot = mealSlots.find(function (entry) { return entry.id === id; });
    return slot ? slot.display : id;
  };

  Utils.mealSlotOptions = function () {
    return mealSlots.filter(function (slot) { return slot.id !== 'other'; }).map(function (slot) {
      return { id: slot.id, label: slot.display, icon: slot.icon };
    });
  };

  function mealSlotFromHour(hr) {
    if (hr < 3 || hr >= 21) return 'late_night';
    if (hr < 11) return 'breakfast';
    if (hr < 14) return 'lunch';
    if (hr < 18) return 'afternoon';
    if (hr < 21) return 'dinner';
    return 'late_night';
  }

  Utils.getCurrentMealSlot = function () {
    return mealSlotFromHour(new Date().getHours());
  };

  Utils.getMealSlotFromDateTime = function (value) {
    var time = Utils.normalizeFeedingDateTime(value);
    return time ? mealSlotFromHour(Number(time.slice(11, 13))) : '';
  };

  // toLocaleString builds a new formatter on every call; lists and the stats page format hundreds of numbers.
  var decimalFormatters = new Map();
  Utils.formatDecimal = function (value, minDigits, maxDigits) {
    var key = minDigits + '/' + maxDigits;
    if (!decimalFormatters.has(key)) {
      decimalFormatters.set(key, new Intl.NumberFormat('en-US',
        { minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits }));
    }
    return decimalFormatters.get(key).format(value);
  };

  Utils.formatNumber = function (value, digits) {
    if (!Number.isFinite(value)) return '—';
    return Utils.formatDecimal(value, 0, digits === undefined ? 2 : digits);
  };

  Utils.formatQuantity = function (value, unit) {
    return Utils.formatNumber(value, /^(克|g)$/i.test(unit) ? 0 : undefined) + (unit || '');
  };

  Utils.paginateList = function (entries, state, pageKey, pager) {
    // 没有「每页」按钮的分页（适口性记录、库存流水）用固定条数，只有一页时整条不显示
    var sizeBox = pager.querySelector('.list-pagination-size');
    var size = Number(state[pageKey + 'Size']);
    if (sizeBox ? ![5, 10, 20, 50].includes(size) : !(size > 0)) size = 5;
    var totalPages = Math.max(1, Math.ceil(entries.length / size));
    var page = Math.min(totalPages, Math.max(1, state[pageKey]));
    state[pageKey] = page;
    pager.classList.toggle('hidden-view', sizeBox ? entries.length === 0 : totalPages === 1);
    var count = pager.querySelector('.list-pagination-count');
    count.textContent = page + ' / ' + totalPages;
    var jump = pager.querySelector('.list-pagination-jump');
    jump.classList.toggle('hidden-view', totalPages === 1);
    var jumpSelect = jump.querySelector('select');
    if (jumpSelect.options.length !== totalPages) {
      jumpSelect.innerHTML = Array.from({ length: totalPages }, function (_, index) {
        return '<option value="' + (index + 1) + '">' + (index + 1) + '</option>';
      }).join('');
    }
    jumpSelect.value = String(page);
    jump.querySelector('button').setAttribute('aria-label', '第 ' + page + ' 页，共 ' + totalPages + ' 页，点按选页');
    pager.querySelector('.list-pagination-buttons').classList.toggle('hidden-view', totalPages === 1);
    if (sizeBox) {
      sizeBox.querySelector('select').value = size;
      sizeBox.querySelector('b').textContent = size;
      sizeBox.querySelector('button').setAttribute('aria-label', '每页 ' + size + ' 条，点按更改');
    }
    var buttons = pager.querySelectorAll('.list-pagination-buttons button');
    buttons[0].disabled = page === 1;
    buttons[1].disabled = page === totalPages;
    return entries.slice((page - 1) * size, page * size);
  };

  Utils.formatPercent = function (value) {
    return Number.isFinite(value)
      ? Utils.formatDecimal(value, 1, 1) + '%' : '—';
  };

  /* ---------- 功效：图标信息、EffectBadge、EffectChip、自定义功效 ---------- */
  var EFFECT_CUSTOM_KEY = 'meow-pantry:effect-customs';
  function mixWithWhite(hex, ratio) {
    var n = parseInt(String(hex).slice(1), 16);
    var channels = [n >> 16 & 255, n >> 8 & 255, n & 255].map(function (value) {
      return Math.round(value * (1 - ratio) + 255 * ratio);
    });
    return '#' + channels.map(function (value) { return ('0' + value.toString(16)).slice(-2); }).join('').toUpperCase();
  }
  Utils.getCustomEffects = function () {
    var cfg = MP.EFFECT_ICONS.custom;
    try {
      var rows = JSON.parse(global.localStorage.getItem(EFFECT_CUSTOM_KEY) || '[]');
      return (Array.isArray(rows) ? rows : []).filter(function (row) {
        return row && typeof row.name === 'string' && row.name.trim() && cfg.colors.includes(row.col);
      }).map(function (row) { return { name: row.name.trim(), col: row.col }; });
    } catch (error) { return []; }
  };
  function saveCustomEffects(rows) {
    try { global.localStorage.setItem(EFFECT_CUSTOM_KEY, JSON.stringify(rows)); } catch (error) { /* 只影响颜色记忆 */ }
  }
  Utils.addCustomEffect = function (name, col) {
    var rows = Utils.getCustomEffects().filter(function (row) { return row.name !== name; });
    rows.push({ name: name, col: col });
    saveCustomEffects(rows);
  };
  Utils.removeCustomEffect = function (name) {
    saveCustomEffects(Utils.getCustomEffects().filter(function (row) { return row.name !== name; }));
  };
  Utils.isPresetEffect = function (tag) {
    var cfg = MP.EFFECT_ICONS;
    var name = cfg.aliases[tag] || tag;
    return cfg.items.some(function (item) { return item.name === name; });
  };
  Utils.effectInfo = function (tag) {
    var cfg = MP.EFFECT_ICONS;
    var name = cfg.aliases[tag] || tag;
    var preset = cfg.items.find(function (item) { return item.name === name; });
    if (preset) return { name: tag, col: preset.col, bg: preset.bg, fill: preset.fill, extra: preset.extra, preset: true, group: preset.group };
    var custom = Utils.getCustomEffects().find(function (row) { return row.name === tag; });
    var col = custom ? custom.col : cfg.custom.col;
    return {
      name: tag, col: col, bg: col === cfg.custom.col ? cfg.custom.bg : mixWithWhite(col, .86),
      fill: cfg.custom.fill, extra: cfg.custom.extra, preset: false, group: ''
    };
  };
  function effectSvg(info, className) {
    return '<svg class="' + className + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      '<path class="eb-fill" d="' + info.fill + '"/><path class="eb-stroke" d="' + info.fill + info.extra + '"/></svg>';
  }
  Utils.effectStyle = function (info) {
    return '--eff-col:' + info.col + ';--eff-bg:' + info.bg;
  };
  /* EffectBadge：options.small 为弹层里的 34px 款，count 为右下角数量角标，selected 为选中态 */
  Utils.effectBadge = function (tag, options) {
    var o = options || {};
    var info = Utils.effectInfo(tag);
    return '<span class="effect-badge' + (o.small ? ' effect-badge--sm' : '') + (o.selected ? ' is-selected' : '') +
      '" style="' + Utils.effectStyle(info) + '"><span class="eb-disc"><span class="eb-ring"></span>' + effectSvg(info, 'eb-icon') + '</span>' +
      (o.count !== undefined ? '<b class="eb-count">' + Utils.escapeHtml(String(o.count)) + '</b>' : '') +
      (o.small && o.selected ? '<i class="eb-check" aria-hidden="true"></i>' : '') + '</span>';
  };
  /* EffectChip：表单里的功效胶囊，左侧 22px 实心圆放白色图标 */
  Utils.effectChip = function (tag, extraClass) {
    var info = Utils.effectInfo(tag);
    return '<span class="effect-chip' + (extraClass ? ' ' + extraClass : '') + '" style="' + Utils.effectStyle(info) + '">' +
      '<span class="ec-dot">' + effectSvg(info, 'ec-icon') + '</span><span class="ec-name">' + Utils.escapeHtml(tag) + '</span></span>';
  };

  Utils.formatDays = function (days) {
    if (!Number.isFinite(days)) return { text: '—', tone: 'unknown' };
    var rounded = Math.round(days);
    var tone = days < 0 ? 'expired' : rounded <= 3 ? 'urgent' : rounded <= 14 ? 'warning' : 'fresh';
    return { text: Utils.formatQuantity(Math.abs(rounded), '天'), tone: tone };
  };

  /* Five expiry tiers from the design spec: fresh · soon · week (4–7) · urgent (0–3) · expired. */
  /* 派生字段 countAsMeal：湿粮 usage == 'main' 才计入口粮消耗和剩余天数；零食罐只计库存。其他分类不受影响。 */
  Utils.countsAsMeal = function (item) {
    if (!item || item.category !== 'can') return true;
    return item.usage !== 'snack';
  };

  /* 湿粮零食罐在库存里归「零食」：分类筛选、药丸计数、零食小卡都按这个归类 */
  Utils.isSnackCan = function (item) {
    return Boolean(item) && item.category === 'can' && item.usage === 'snack';
  };
  Utils.pantryCategory = function (item) {
    return Utils.isSnackCan(item) ? 'treat' : (item && item.category);
  };

  Utils.expiryTier = function (days, threshold) {
    if (!Number.isFinite(days)) return 'unknown';
    var rounded = Math.round(days);
    if (days < 0) return 'expired';
    if (rounded <= 3) return 'urgent';
    if (rounded <= 7) return 'week';
    return rounded <= (Number(threshold) || 60) ? 'soon' : 'fresh';
  };

  Utils.formatExpiryCountdown = function (days) {
    if (!Number.isFinite(days)) return '—';
    var rounded = Math.round(days);
    if (days < 0) return '已过期 ' + Utils.formatNumber(Math.abs(rounded)) + ' 天';
    return rounded === 0 ? '还有 0 天到期' : '还有 ' + Utils.formatNumber(rounded) + ' 天到期';
  };

  Utils.formatExpiryShort = function (days, opening) {
    if (!Number.isFinite(days)) return '—';
    var prefix = opening ? '开封' : '';
    var rounded = Math.round(days);
    if (days < 0) return prefix + '过期 ' + Utils.formatNumber(Math.abs(rounded)) + ' 天';
    return rounded === 0 && opening ? '开封今天到期' : prefix + '剩 ' + Utils.formatNumber(rounded) + ' 天';
  };

  Utils.formatOpeningExpiry = function (days) {
    if (!Number.isFinite(days)) return '—';
    var rounded = Math.round(days);
    if (days < 0) return '开封保鲜期已过 ' + Utils.formatNumber(Math.abs(rounded)) + ' 天';
    return rounded === 0 ? '开封保鲜期今天到期' : '开封保鲜期剩 ' + Utils.formatNumber(rounded) + ' 天';
  };

  Utils.formatStockHistoryNote = function (action, note) {
    if (typeof note !== 'string') return '';
    if ((action === 'create' || action === 'restock') &&
        /^(新录入库存批次|同款复购新建批次) · 到期 \d{4}-\d{2}-\d{2}(?= · |$)/.test(note)) {
      return note.replace(' · 到期 ', ' · 到期日期 ');
    }
    return note;
  };

  // 流水行里的说明：操作名已经写在旁边，去掉重复的开头（导出 CSV 仍用完整说明）
  var REDUNDANT_HISTORY_NOTES = ['新录入库存批次', '同款复购新建批次', '编辑批次修改库存数量', '手动删除批次记录', '已记录开封日期', '记录日用品开始使用日期'];
  Utils.shortStockHistoryNote = function (action, note) {
    var text = Utils.formatStockHistoryNote(action, note);
    if (REDUNDANT_HISTORY_NOTES.includes(text)) return '';
    return text.replace(/^(新录入库存批次|同款复购新建批次) · /, '')
      .replace(/^开启拆封保鲜倒计时（(.+)）$/, '$1')
      .replace(/^分顿投喂 (?=\S)/, '')
      .replace(/^口味：/, '');
  };

  Utils.formatListDate = function (value, fallback) {
    return Utils.normalizeDateStr(value) || (fallback || '—');
  };

  Utils.formatRelativeYearDate = function (value, today) {
    var date = Utils.parseLocalDate(value);
    if (!date) return '';
    var current = Utils.parseLocalDate(today) || new Date();
    return (date.getFullYear() === current.getFullYear() ? '' : date.getFullYear() + '年') +
      (date.getMonth() + 1) + '月' + date.getDate() + '日';
  };

  Utils.formatSentenceDate = function (value) {
    var date = Utils.parseLocalDate(value);
    return date ? (date.getMonth() + 1) + '月' + date.getDate() + '日' : '—';
  };

  Utils.formatMonthLabel = function (value) {
    var match = /^(\d{4})-(\d{2})$/.exec(value);
    return match ? match[1] + '年' + Number(match[2]) + '月' : value;
  };

  Utils.formatMoney = function (price, currency, perUnit) {
    var num = Number(price);
    if (!Number.isFinite(num) || num <= 0) return '';
    var yen = currency === 'JPY';
    var digits = yen ? 0 : 2;
    var amount = Utils.formatDecimal(num, digits, digits);
    return amount + (yen ? '円' : '元') + (perUnit ? '/' + perUnit : '');
  };

  // 金额显示（就医详情 / 编辑共用）：货币符号 + 千分位。JPY「¥7,315」，CNY「CN¥1,234.5」（小数只在有时显示，最多 2 位）。
  // 0 是有效金额（例如赔付 ¥0），空值和无效值返回空字符串。options.plain 只返回数字部分（输入框里的值）。
  var currencySymbols = { JPY: '¥', CNY: 'CN¥' };
  Utils.currencySymbol = function (currency) {
    return Object.hasOwn(currencySymbols, currency) ? currencySymbols[currency] : (currency ? String(currency) + ' ' : '');
  };
  Utils.parseAmount = function (value) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    var text = String(value).replace(/[,，\s]/g, '');
    if (!text || !/^-?\d*\.?\d+$|^-?\d+\.$/.test(text)) return null;
    var num = Number(text);
    return Number.isFinite(num) ? num : null;
  };
  Utils.formatCurrency = function (value, currency, options) {
    var num = Utils.parseAmount(value);
    if (num === null) return '';
    // 不按币种四舍五入：小数照实显示（最多 2 位），整数不带小数点
    var text = Utils.formatDecimal(Math.abs(num), 0, 2);
    if (options && options.plain) return (num < 0 ? '-' : '') + text;
    return (num < 0 ? '-' : '') + Utils.currencySymbol(currency) + text;
  };

  // 日期 + 星期：「2026-12-04 · 周五」
  Utils.formatDateWeekday = function (dateStr) {
    var weekday = Utils.getWeekdayName(dateStr);
    return weekday ? dateStr + ' · ' + weekday : String(dateStr || '');
  };

  Utils.parsePortionSpec = function (specStr) {
    return /^(\d+(?:\.\d+)?)\s*(g|克|kg|千克|ml|毫升)(?:\s*\/\s*(.+))?$/i.exec(
      String(specStr || '').trim()
    );
  };

  Utils.requiresUnitWeight = function (category) {
    return category === 'dry' || category === 'can' || category === 'freeze' || category === 'supplies';
  };

  Utils.legacyUnitWeight = function (spec, unit) {
    var match = Utils.parsePortionSpec(spec);
    if (!match || (match[3] && match[3] !== unit) || /^(ml|毫升)$/i.test(match[2])) return 0;
    return Number(match[1]) * (/^(kg|千克)$/i.test(match[2]) ? 1000 : 1);
  };

  Utils.itemPortionSpec = function (item) {
    var weight = Number(item.unit_net_weight_g);
    return Number.isFinite(weight) && weight > 0 ? weight.toFixed(10).replace(/\.?0+$/, '') + 'g' : '';
  };

  Utils.formatItemSpec = function (item) {
    var supplyValue = Number(item.unit_spec_value);
    if (supplyValue > 0 && item.unit_spec_unit && (item.category === 'supplies' ||
        (['supp', 'med'].includes(item.category) && item.unit_spec_unit === '毫升') ||
        (item.category === 'med' && item.unit_spec_unit === '毫克'))) {
      return Utils.formatNumber(supplyValue, item.unit_spec_unit === '毫克' ? 10 : undefined) + item.unit_spec_unit + (item.spec ? ' · ' + String(item.spec).trim() : '');
    }
    var weight = Number(item.unit_net_weight_g);
    var note = String(item.spec || '').trim();
    if (!(weight > 0)) return note;
    var spec = weight >= 1000
      ? Utils.formatQuantity(weight / 1000, 'kg')
      : Utils.formatNumber(weight) + 'g';
    return note && Utils.legacyUnitWeight(note, item.unit) !== weight ? spec + ' · ' + note : spec;
  };

  Utils.formatInventoryItemSpec = function (item) {
    function measure(value, unit) {
      var units = {
        '克': ['g', 1], 'g': ['g', 1], '千克': ['kg', 1000], 'kg': ['kg', 1000], '毫克': ['mg', 0.001], 'mg': ['mg', 0.001],
        '毫升': ['mL', 1], 'ml': ['mL', 1], '升': ['L', 1000], 'l': ['L', 1000],
        '片': ['片', 1], '张': ['张', 1]
      };
      var info = units[String(unit || '').toLowerCase()];
      if (!info || !(Number(value) > 0)) return null;
      return {
        text: Utils.formatNumber(Number(value), info[0] === 'mg' ? 10 : undefined) + info[0],
        dimension: info[0] === 'kg' || info[0] === 'mg' ? 'g' : info[0] === 'L' ? 'mL' : info[0],
        baseValue: Number(value) * info[1]
      };
    }

    var structured = null;
    var supplyValue = Number(item.unit_spec_value);
    if (supplyValue > 0 && item.unit_spec_unit && (item.category === 'supplies' ||
        (['supp', 'med'].includes(item.category) && item.unit_spec_unit === '毫升') ||
        (item.category === 'med' && item.unit_spec_unit === '毫克'))) {
      structured = measure(supplyValue, item.unit_spec_unit);
      if (!structured) structured = { text: Utils.formatNumber(supplyValue) + item.unit_spec_unit };
    } else {
      var weight = Number(item.unit_net_weight_g);
      if (weight > 0) structured = measure(weight >= 1000 ? weight / 1000 : weight, weight >= 1000 ? 'kg' : 'g');
    }
    var parts = String(item.spec || '').trim().split(/\s*·\s*/).filter(Boolean).map(function (part) {
      var match = /^(\d+(?:\.\d+)?)\s*(千克|kg|毫克|mg|克|g|毫升|ml|升|l|片|张)(?:\s*\/\s*(.+))?$/i.exec(part);
      var parsed = match && measure(match[1], match[2]);
      if (!parsed) return part;
      if (structured && parsed.dimension === structured.dimension &&
          Math.abs(parsed.baseValue - structured.baseValue) <= Math.max(parsed.baseValue, structured.baseValue) * 1e-12 &&
          (!match[3] || match[3].trim() === item.unit)) return '';
      return parsed.text + (match[3] ? '/' + match[3].trim() : '');
    }).filter(Boolean);
    if (structured) parts.unshift(structured.text);
    return parts.join(' · ');
  };

  Utils.formatPer100gPrice = function (price, currency, unitWeightGrams) {
    var p = Number(price);
    if (!isFinite(p) || p <= 0) return '';
    var totalGrams = Number(unitWeightGrams);
    if (!totalGrams || totalGrams <= 0) return '';
    var per100g = (p / totalGrams) * 100;
    return '≈' + Utils.formatMoney(per100g, currency, '100g');
  };

  Utils.formatRemainFractionText = function (remFrac, unitStr, display) {
    var r = Number(remFrac);
    if (!isFinite(r) || r <= 0 || r >= 1) return '';
    var u = unitStr || '罐';
    if (Math.abs(r - 0.5) <= 0.005) return '余1/2' + u;
    if (Math.abs(r - 2 / 3) <= 0.005) return '余2/3' + u;
    if (Math.abs(r - 1 / 3) <= 0.005) return '余1/3' + u;
    if (Math.abs(r - 0.75) <= 0.005) return '余3/4' + u;
    if (Math.abs(r - 0.25) <= 0.005) return '余1/4' + u;
    return '余' + (display ? Utils.formatPercent(r * 100) : (r < 0.0001 ? '不足0.01' : Utils.round2(r * 100)) + '%') + u;
  };

  // Display-only rounding: the stored fraction keeps full precision.
  var COMMON_FRACTIONS = [[1 / 4, '1/4'], [1 / 3, '1/3'], [1 / 2, '1/2'], [2 / 3, '2/3'], [3 / 4, '3/4']];
  Utils.formatPortionNumber = function (value) {
    var v = Number(value);
    if (!Number.isFinite(v) || v <= 0) return '0';
    if (v < 1) {
      var common = COMMON_FRACTIONS.find(function (entry) { return Math.abs(entry[0] - v) <= 0.005; });
      if (common) return common[1];
    }
    return Utils.formatNumber(Utils.round2(v), 2);
  };

  Utils.formatPortionGrams = function (fraction, unitGrams) {
    var grams = Number(fraction) * Number(unitGrams);
    return Number.isFinite(grams) && grams > 0 ? Math.round(grams) + 'g' : '';
  };

  // Opened + sealed balance, e.g. 余 5罐 + 2/3罐（约482g）
  Utils.formatStockBalance = function (item) {
    var unit = item.unit || '';
    var frac = Number(item.openRemainFraction);
    var qty = Number(item.quantity) || 0;
    if (!(item.isOpened && qty >= 1 && frac > 0 && frac < 1) || item.flavors) return '余' + Utils.formatQuantity(qty, unit);
    var whole = qty - 1;
    var weight = Number(item.unit_net_weight_g) || Utils.legacyUnitWeight(item.spec, unit);
    var grams = weight > 0 ? '（约' + Math.round((whole + frac) * weight) + 'g）' : '';
    return '余 ' + (whole > 0 ? Utils.formatNumber(whole) + unit + ' + ' : '') + Utils.formatPortionNumber(frac) + unit + grams;
  };

  Utils.computePortionGramLabel = function (baseLabel, frac, specStr) {
    if (!specStr || !frac || frac <= 0 || frac >= 1) return baseLabel;
    var m = String(specStr).trim().match(/^(\d+(?:\.\d+)?)\s*(g|克|ml|毫升)$/i);
    if (!m) return baseLabel;
    var totalG = parseFloat(m[1]);
    var unitG = m[2];
    if (!totalG || totalG <= 0) return baseLabel;
    var partG = Math.round(totalG * frac);
    return baseLabel + ' (约' + partG + unitG + ')';
  };

  Utils.compressImageFile = function (file, callback) {
    if (!file) { callback(null); return; }
    var imageUrl;
    try { imageUrl = URL.createObjectURL(file); } catch (error) { callback(null); return; }
    var img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(imageUrl);
      var width = img.naturalWidth || img.width;
      var height = img.naturalHeight || img.height;
      if (!(width > 0 && height > 0)) { callback(null); return; }
      var canvas = document.createElement('canvas');
      var sides = [1024, 768, 576];
      var qualities = [0.76, 0.64, 0.52];
      var targetBytes = 150 * 1024;
      var best = null;
      var previousSide = 0;
      function finish(blob) {
        var reader = new FileReader();
        reader.onload = function () {
          if (typeof reader.result !== 'string' || !reader.result) { callback(null); return; }
          callback({ dataUrl: reader.result, kb: Math.max(1, Math.round(blob.size / 1024)) });
        };
        reader.onerror = function () { callback(null); };
        try { reader.readAsDataURL(blob); } catch (error) { callback(null); }
      }
      function resize(index) {
        var side = Math.min(Math.max(width, height), sides[index]);
        if (side === previousSide) {
          if (index + 1 < sides.length) resize(index + 1);
          else finish(best);
          return;
        }
        previousSide = side;
        var scale = side / Math.max(width, height);
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        try {
          var ctx = canvas.getContext('2d');
          if (!ctx) { callback(null); return; }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          encode(index, 0);
        } catch (error) { callback(null); }
      }
      function encode(sideIndex, qualityIndex) {
        try {
          canvas.toBlob(function (blob) {
            if (!blob || !blob.size || blob.type !== 'image/jpeg') { callback(null); return; }
            if (!best || blob.size < best.size) best = blob;
            if (blob.size <= targetBytes) { finish(blob); return; }
            if (qualityIndex + 1 < qualities.length) encode(sideIndex, qualityIndex + 1);
            else if (sideIndex + 1 < sides.length) resize(sideIndex + 1);
            else finish(best);
          }, 'image/jpeg', qualities[qualityIndex]);
        } catch (error) { callback(null); }
      }
      resize(0);
    };
    img.onerror = function () { URL.revokeObjectURL(imageUrl); callback(null); };
    try { img.src = imageUrl; } catch (error) { URL.revokeObjectURL(imageUrl); callback(null); }
  };
  // 照片读出来之前显示的 1×1 透明图；底色由 css/controls.css 的「照片加载中」给。
  var PHOTO_PENDING_SRC = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  // 不在页面上的照片最多留这么多张（每张约 150KB）；页面上正在显示的不计入淘汰。
  var PHOTO_CACHE_LIMIT = 80;
  // 照片 ID 对应的内容不会变，读过一次就保留对象 URL：重画列表时直接用，不再读 IndexedDB。最久没用的排在最前。
  var photoUrls = new Map();
  var photoReads = new Map();

  function cachedPhotoUrl(id) {
    var url = photoUrls.get(id);
    if (!url) return '';
    photoUrls.delete(id);
    photoUrls.set(id, url);
    return url;
  }

  function readPhotoUrl(id) {
    var cached = cachedPhotoUrl(id);
    if (cached) return Promise.resolve(cached);
    if (photoReads.has(id)) return photoReads.get(id);
    var reading = MP.Storage.readPhoto(id).then(async function (blob) {
      var url = global.URL.createObjectURL(blob);
      try {
        var probe = new global.Image();
        probe.src = url;
        await probe.decode();
      } catch (error) {
        global.URL.revokeObjectURL(url);
        throw error;
      }
      photoUrls.set(id, url);
      return url;
    }).finally(function () { photoReads.delete(id); });
    photoReads.set(id, reading);
    return reading;
  }

  function photoSource(src, item) {
    var id = src && src.startsWith(MP.PHOTO_REF_PREFIX) ? src.slice(MP.PHOTO_REF_PREFIX.length) : '';
    if (!id) return { id: '', src: src };
    if (!MP.isPhotoId(id)) return { id: '', src: MP.getDefaultCoverSrc(item) };
    return { id: id, src: cachedPhotoUrl(id) || PHOTO_PENDING_SRC, category: (item && item.category) || '' };
  }

  Utils.photoAttributes = function (src, item) {
    var photo = photoSource(src, item);
    return 'src="' + Utils.escapeHtml(photo.src || '') + '"' +
      (photo.id ? ' data-photo-id="' + Utils.escapeHtml(photo.id) + '" data-photo-category="' +
        Utils.escapeHtml(photo.category) + '"' : '');
  };

  Utils.setPhotoSource = function (image, src, item) {
    var photo = photoSource(src, item);
    image.src = photo.src || '';
    if (photo.id) {
      image.dataset.photoCategory = photo.category;
      image.dataset.photoId = photo.id;
    } else {
      delete image.dataset.photoCategory;
      delete image.dataset.photoId;
    }
  };

  Utils.watchPhotoViews = function () {
    var selector = 'img[data-photo-id]';
    var active = new Map();
    // 提前约一屏开始读，滚到时照片已经在了。
    var visibility = typeof global.IntersectionObserver === 'function'
      ? new global.IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { if (entry.isIntersecting) load(entry.target); });
      }, { rootMargin: '600px 0px' }) : null;

    function current(image, entry) {
      return active.get(image) === entry && image.isConnected && image.dataset.photoId === entry.id;
    }

    // 只在照片确实读不出来时才显示分类插画。
    function showDefaultCover(image) {
      image.src = MP.getDefaultCoverSrc({ category: image.dataset.photoCategory });
    }

    function trimCache() {
      if (photoUrls.size <= PHOTO_CACHE_LIMIT) return;
      var shown = new Set(Array.from(active.values(), function (entry) { return entry.id; }));
      Array.from(photoUrls.keys()).forEach(function (id) {
        if (photoUrls.size <= PHOTO_CACHE_LIMIT || shown.has(id)) return;
        global.URL.revokeObjectURL(photoUrls.get(id));
        photoUrls.delete(id);
      });
    }

    function release(image) {
      if (!active.has(image)) return;
      if (visibility) visibility.unobserve(image);
      active.delete(image);
    }

    function load(image) {
      var entry = active.get(image);
      if (!entry || entry.loading || !current(image, entry)) return;
      var preview = MP.Storage.getPreviewSources();
      if (typeof global.URL.createObjectURL !== 'function' || (preview && preview.items === '本地精简副本')) {
        showDefaultCover(image);
        return;
      }
      entry.loading = true;
      readPhotoUrl(entry.id).then(function (url) {
        if (current(image, entry)) {
          image.src = url;
          if (visibility) visibility.unobserve(image);
        }
        trimCache();
      }).catch(function () {
        if (!current(image, entry)) return;
        entry.failed = true;
        showDefaultCover(image);
        MP.Storage.reportPhotoError();
      });
    }

    function observe(image) {
      var entry = active.get(image);
      if (entry && !entry.failed && current(image, entry)) return;
      release(image);
      if (!image.isConnected || !image.matches(selector)) return;
      var id = image.dataset.photoId;
      active.set(image, { id: id });
      // 已经直接用上缓存里的照片，不用再读。
      if (photoUrls.has(id) && image.getAttribute('src') === photoUrls.get(id)) return;
      if (visibility) visibility.observe(image);
      else load(image);
    }

    function walk(node, visit) {
      if (node.nodeType !== 1) return;
      if (node.matches(selector)) visit(node);
      node.querySelectorAll(selector).forEach(visit);
    }

    var observer = new global.MutationObserver(function (changes) {
      changes.forEach(function (change) {
        if (change.type === 'attributes') observe(change.target);
        else {
          change.removedNodes.forEach(function (node) { walk(node, release); });
          change.addedNodes.forEach(function (node) { walk(node, observe); });
        }
      });
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-photo-id'] });
    walk(document.body, observe);
    global.addEventListener('pagehide', function () {
      active.forEach(function (_, image) {
        release(image);
        image.src = PHOTO_PENDING_SRC;
      });
      photoUrls.forEach(function (url) { global.URL.revokeObjectURL(url); });
      photoUrls.clear();
    });
    global.addEventListener('pageshow', function () { walk(document.body, observe); });
  };

})(typeof window !== 'undefined' ? window : globalThis);
