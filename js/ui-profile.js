/* 猫咪档案里的就医页面：历史、详情、编辑。首页、编辑档案和体重在 src/ui/profile/，就医换到新代码后删掉本文件。 */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var UI = MP.CatProfileUI; // js/bundle.js 先建好，页面切换和当前猫咪由它提供
  var Utils = MP.Utils;
  var renderGeneration = 0;
  var medicalId = '';
  var medicalDraftSource = null;
  var medicalInitialSnapshot = '';
  var medicalFilter = {year: '', type: '', status: '', keyword: ''};
  var medicalFiltersOpen = false;
  var medicalBusy = false;
  var medicalAttachmentDraft = null;
  var medicalAttachmentStaged = new Map();
  var medicalAttachmentUrls = [];
  var medicalAttachmentPending = false;
  var medicalAttachmentGeneration = 0;
  var medicalEditAnchor = '';

  function esc(value) { return Utils.escapeHtml(String(value == null ? '' : value)); }
  function today() { return Utils.getLocalTodayStr(); }
  function icon(name, size) { return Utils.uiIcon(name, size || 18); }

  function lineIcon(name, size) {
    var paths = {
      home: '<path d="m3 10 9-7 9 7M5 9v11h14V9M9 20v-6h6v6"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      palette: '<path d="M12 3a9 9 0 1 0 0 18h1.2a2 2 0 0 0 1.5-3.3 1.8 1.8 0 0 1 1.5-3h.8A4 4 0 0 0 21 10.6C20.3 6.2 16.5 3 12 3Z"/><circle cx="7.5" cy="11" r=".8"/><circle cx="10" cy="7.5" r=".8"/><circle cx="14.5" cy="7.5" r=".8"/>',
      'gender-male': '<path d="M16 3h5v5"/><path d="m21 3-6.75 6.75"/><circle cx="10" cy="14" r="6"/>',
      'gender-female': '<path d="M12 15v7"/><path d="M9 19h6"/><circle cx="12" cy="9" r="6"/>',
      paw: '<ellipse cx="6.8" cy="8" cy="8" rx="2" ry="2.7" transform="rotate(-25 6.8 8)"/><ellipse cx="12" cy="5.7" rx="2" ry="2.7"/><ellipse cx="17.2" cy="8" rx="2" ry="2.7" transform="rotate(25 17.2 8)"/><path d="M12 10.5c-2.9 0-3.2 2.1-5.3 3.8-2.1 1.8-1.3 5.2 1.5 5.2 1.4 0 2.2-.6 3.8-.6s2.4.6 3.8.6c2.8 0 3.6-3.4 1.5-5.2-2.1-1.7-2.4-3.8-5.3-3.8Z"/>',
      scale: '<path d="M12 3v18M5 7h14M5 7l-3 6h6L5 7Zm14 0-3 6h6l-3-6ZM8 21h8"/>',
      cake: '<path d="M4 13h16v7H4zM4 13c0-2 2-3 4-3s4 1 4 3c0-2 2-3 4-3s4 1 4 3M8 10V6m8 4V6"/><path d="M7 4h2m6 0h2M7 20v1m5-1v1m5-1v1"/>',
      star: '<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z"/>',
      heart: '<path d="M20.8 8.8c0 4.4-8.8 10-8.8 10s-8.8-5.6-8.8-10a4.6 4.6 0 0 1 8.8-1.7 4.6 4.6 0 0 1 8.8 1.7Z"/>',
      flower: '<path d="M12 12c-2-2-2-5 0-7 2 2 2 5 0 7Zm0 0c2-2 5-2 7 0-2 2-5 2-7 0Zm0 0c2 2 2 5 0 7-2-2-2-5 0-7Zm0 0c-2 2-5 2-7 0 2-2 5-2 7 0Z"/><circle cx="12" cy="12" r="1.5"/>',
      chart: '<path d="M3 20V4m0 16h18M6 15l4-4 4 3 6-7"/><circle cx="6" cy="15" r=".7"/><circle cx="10" cy="11" r=".7"/><circle cx="14" cy="14" r=".7"/><circle cx="20" cy="7" r=".7"/>',
      cat: '<path d="M12 5c.67 0 1.35.09 2 .26l6.09-3.26.74 6.42c.75 1.05 1.17 2.29 1.17 3.58a10 10 0 1 1-20 0c0-1.29.42-2.53 1.17-3.58L3.91 2 10 5.26c.65-.17 1.33-.26 2-.26Z"/><path d="M8 14v.01M16 14v.01M11 18h2"/>',
      calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
      camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z"/><circle cx="12" cy="13" r="3.5"/>',
      bandage: '<path d="m4 8 4-4a3 3 0 0 1 4.2 0l7.8 7.8a3 3 0 0 1 0 4.2l-4 4a3 3 0 0 1-4.2 0L4 12.2A3 3 0 0 1 4 8Z"/><path d="m9 9 6 6m-2-8 2 2m-8 2 2 2m4 1h.01m-4-4h.01"/>',
      'chevron-down': '<path d="m6 9 6 6 6-6"/>',
      'chevron-left': '<path d="m15 18-6-6 6-6"/>',
      'chevron-right': '<path d="m9 18 6-6-6-6"/>',
      close: '<path d="M18 6 6 18M6 6l12 12"/>',
      filter: '<path d="M3 5h18l-7 8.5V19l-4 2v-7.5L3 5Z"/>',
      info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/>',
      coin: '<circle cx="12" cy="12" r="9"/><path d="M14.8 9.3c-.5-.9-1.6-1.5-2.8-1.5-1.6 0-2.8.9-2.8 2.1 0 2.9 5.6 1.4 5.6 4.3 0 1.2-1.2 2.1-2.8 2.1-1.3 0-2.4-.6-2.9-1.5M12 6v1.8m0 8.4V18"/>',
      stethoscope: '<path d="M4 3h2M4 3v6a5 5 0 0 0 10 0V3h-2M9 14v2a5 5 0 0 0 10 0v-2"/><circle cx="19" cy="12" r="2"/>',
      edit: '<path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16l-1 4Z"/>',
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8m-8 4h8"/>',
      hospital: '<path d="M4 21V8l8-5 8 5v13"/><path d="M2 21h20M12 8v6m-3-3h6M10 21v-3.5h4V21"/>',
      selector: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
      check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
      clipboard: '<rect x="8" y="2.5" width="8" height="4" rx="1"/><path d="M16 4.5h2a2 2 0 0 1 2 2V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2h2M9 12h6m-6 4h4"/>'
    };
    return '<svg class="profile-line-icon profile-line-icon--' + name + '" width="' + (size || 18) +
      '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (paths[name] || '') + '</svg>';
  }

  function profileDateControl(name, value, required, unrestricted) {
    var date = value || '';
    return '<span class="profile-date-control ios-date-wrap' + (date ? '' : ' is-empty') + '">' +
      '<span class="ios-date-display' + (date ? '' : ' is-placeholder') + '" aria-hidden="true">' +
      esc(date || '选择日期') + '</span><svg class="profile-date-icon" width="17" height="17" fill="none" ' +
      'stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<use href="#stock-calendar-icon"></use></svg><input class="profile-native-date" name="' + esc(name) +
      '" type="date"' + (unrestricted ? '' : ' max="' + today() + '"') + (required ? ' required' : '') +
      ' value="' + esc(date) + '"></span>';
  }

  function syncProfileDateControl(input) {
    var control = input.closest('.profile-date-control');
    if (!control) return;
    var empty = !input.value;
    var display = control.querySelector('.ios-date-display');
    control.classList.toggle('is-empty', empty);
    if (display) {
      display.textContent = input.value || '选择日期';
      display.classList.toggle('is-placeholder', empty);
    }
  }

  function weightText(value) {
    return Number(value).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  // 就医历史的纸张装饰：装订孔和页边线
  function paperHoles(count) {
    var holes = '';
    for (var i = 0; i < count; i++) holes += '<span></span>';
    return '<span class="cp-holes" aria-hidden="true">' + holes + '</span><span class="cp-margin" aria-hidden="true"></span>';
  }

  function pawDot(color) {
    return '<span class="cp-paw-dot" aria-hidden="true"><svg viewBox="-8 -9 16 16"><g fill="' + color +
      '"><ellipse cx="0" cy="2" rx="5" ry="4"/><circle cx="-5" cy="-3" r="1.9"/><circle cx="-2" cy="-6" r="1.9"/>' +
      '<circle cx="2" cy="-6" r="1.9"/><circle cx="5" cy="-3" r="1.9"/></g></svg></span>';
  }

  /* 整页表单共通：左上「‹ 返回」胶囊（唯一关闭入口）+ 吊牌卡标题（DESIGN-SYSTEM.md §21） */
  function formBackRow(action, label, extraClass) {
    return '<div class="form-page-bar"><button type="button" class="back-pill' + (extraClass ? ' ' + extraClass : '') + '" data-action="' + action +
      '" aria-label="' + esc(label || '返回') + '">' + lineIcon('chevron-left', 18) + '<span>' + esc(label || '返回') + '</span></button></div>';
  }

  var FORM_TAG_SUBTITLES = {
    '记录就医': '先填基本信息，其余按需展开', '编辑就医': '修改后点底部按钮保存', '就医详情': '这一次就诊的完整记录'
  };
  function formTitle(kicker, title, subtitle, actionHtml) {
    return '<header class="page-header page-hero-card page-hero-header hang-tag form-hang-tag"><div class="page-header__copy page-hero-copy">' +
      '<h3 class="page-title" id="profileFormTitle">' + esc(title) + '</h3><p class="daily-support">' + esc(subtitle || FORM_TAG_SUBTITLES[title] || '') + '</p></div>' +
      heroCat() + (actionHtml ? '<div class="page-header__actions">' + actionHtml + '</div>' : '') + '</header>';
  }
  /* 吊牌卡右侧的小猫（整页表单和列表子页共用） */
  function heroCat() {
    return '<span class="page-hero-cat" aria-hidden="true"><svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg"><use href="#header-cat-face"/>' +
      '<path d="M37 57h26v12H37z" fill="#F9E5CA" stroke="#C99569" stroke-width="1.3"/><path d="M42 61h16m-16 4h11" stroke="#C99569" stroke-width="1.2" stroke-linecap="round"/>' +
      '<use href="#header-cat-paws"/></svg></span>';
  }

  /* 有未保存内容时先弹「放弃这次修改？」；没有 UI.openConfirm 的环境（测试桩）退回浏览器 confirm */
  function confirmDiscard(message, onDiscard, options) {
    options = options || {};
    var onStay = popStay;
    popStay = null;
    if (MP.UI && typeof MP.UI.openConfirm === 'function') {
      MP.UI.openConfirm(options.title || '放弃这次修改？', message, '继续编辑', function () { if (onStay) onStay(); }, {
        confirmTone: 'accent', unsaved: true, alternativeLabel: options.discardLabel || '放弃修改', onAlternative: onDiscard
      });
      return;
    }
    if (global.confirm(message)) onDiscard(); else if (onStay) onStay();
  }

  var medicalTypes = ['疾病就诊', '健康体检', '疫苗接种', '手术', '复诊', '其他'];
  // Records keep the original stored values; the shorter list only groups them for display, filters and the editor.
  var legacyVisitTypes = {'绝育手术': '手术', '其他手术': '手术', '牙科护理': '其他'};
  function displayVisitType(value) { return legacyVisitTypes[value] || value || ''; }
  function visitTypeOptions(selected) {
    return medicalPlaceholderOption(Boolean(selected)) + medicalTypes.map(function (label) {
      var stored = label === '手术' ? (selected === '绝育手术' ? selected : '其他手术')
        : label === '其他' && selected === '牙科护理' ? selected : label;
      return '<option value="' + esc(stored) + '"' + (selected && stored === selected ? ' selected' : '') + '>' + esc(label) + '</option>';
    }).join('');
  }
  var recoveryStatuses = ['治疗中', '观察中', '已康复', '不适用'];
  // 理赔状态（2026-12）：未申请 / 已申请 / 审核中 / 已到账 / 未通过；旧值和空值由 MP.Medical 统一换算
  var insuranceStatuses = ['未申请', '已申请', '审核中', '已到账', '未通过'];
  var legacyInsuranceStatuses = {'已赔付': '已到账', '部分赔付': '已到账', '未获赔付': '未通过', '不适用': '未申请'};
  function insuranceStatusOf(value) {
    if (MP.Medical && typeof MP.Medical.normalizeInsuranceStatus === 'function') return MP.Medical.normalizeInsuranceStatus(value);
    var text = typeof value === 'string' ? value.trim() : '';
    return legacyInsuranceStatuses[text] || text || '未申请';
  }
  // 状态胶囊配色（css/controls.css 第 19 组 .pill--*）
  var insurancePillTone = {'未申请': 'neutral', '已申请': 'accent', '审核中': 'accent', '已到账': 'ok', '未通过': 'danger'};
  var recoveryPillTone = {'治疗中': 'warn', '观察中': 'warn', '已康复': 'ok'};
  function medicalSelfPaid(row) {
    if (MP.Medical && typeof MP.Medical.selfPaid === 'function') return MP.Medical.selfPaid(row);
    var total = medicalAmount(row.totalCost);
    var paid = medicalAmount(row.paidAmount);
    return total === null || paid === null ? null : Math.max(0, Number((total - paid).toPrecision(15)));
  }
  function medicalDaysUntil(date) {
    var days = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today() + 'T00:00:00Z')) / 86400000);
    return Number.isFinite(days) ? days : null;
  }

  function medicalRecord(cat) {
    return UI.medicalRows(cat).find(function (row) { return row.id === medicalId; });
  }

  // Single-line "‹ title" bar shared by the medical history, detail and editor pages.
  /* 列表子页头部（就医历史 / 体重历史）：返回胶囊 + 吊牌卡，结构与整页表单一致（DESIGN-SYSTEM.md §23） */
  function subpageHeader(title, backAction, backLabel, subtitle) {
    return '<div class="subpage-header"><div class="form-page-bar"><button type="button" class="back-pill subpage-back" data-action="' + backAction +
      '" aria-label="' + esc(backLabel) + '">' + lineIcon('chevron-left', 18) + '<span>' + esc(backLabel) + '</span></button></div>' +
      '<header class="page-header page-hero-card page-hero-header hang-tag subpage-tag"><div class="page-header__copy page-hero-copy">' +
      '<h3 class="page-title">' + esc(title) + '</h3>' + (subtitle ? '<p class="daily-support">' + esc(subtitle) + '</p>' : '') + '</div>' +
      heroCat() + '</header></div>';
  }

  // 下拉框：「请选择」只做没选时的占位提示，不出现在选项列表里（disabled + hidden）
  function medicalPlaceholderOption(hasValue, label) {
    return '<option value="" disabled hidden' + (hasValue ? '' : ' selected') + '>' + esc(label || '请选择') + '</option>';
  }

  function medicalOptions(values, selected, placeholder) {
    var known = values.some(function (value) { return String(selected) === String(value); });
    return (placeholder ? medicalPlaceholderOption(known, placeholder) : '') +
      values.map(function (value) {
        var item = Array.isArray(value) ? value : [value, value];
        return '<option value="' + esc(item[0]) + '"' + (String(selected) === String(item[0]) ? ' selected' : '') +
          '>' + esc(item[1]) + '</option>';
      }).join('');
  }

  function medicalHeader(title, back) {
    return '<div class="profile-subpage medical-page"><button type="button" class="profile-back ios-btn-text" data-action="' +
      back + '">‹ 返回</button><h3>' + esc(title) + '</h3>';
  }

  // 金额、体重允许带千分位（输入框失焦后自动加逗号），统一由 Utils.parseAmount 解析
  function medicalAmount(value) {
    var number = Utils.parseAmount(value);
    return number !== null && number >= 0 ? number : null;
  }

  function medicalMismatch(total, expenses) {
    var amount = medicalAmount(total);
    if (amount === null || !expenses.length || expenses.some(function (item) {
      return medicalAmount(item.amount) === null;
    })) return false;
    var sum = expenses.reduce(function (result, item) { return result + medicalAmount(item.amount); }, 0);
    return Math.abs(sum - amount) > 0.000001;
  }

  function updateMedicalMismatch(form) {
    var warning = form.querySelector('#medicalExpenseWarning');
    var expenses = Array.from(form.querySelectorAll('.medical-expense')).map(function (item) {
      return {amount: item.querySelector('[name="expenseAmount"]').value};
    });
    warning.hidden = !medicalMismatch(form.elements.namedItem('totalCost').value, expenses);
  }

  function updateMedicalExpenseTotal(form, recalculate) {
    var rows = Array.from(form.querySelectorAll('.medical-expense'));
    var total = form.elements.namedItem('totalCost');
    total.readOnly = rows.length > 0;
    if (recalculate) {
      var amounts = rows.map(function (row) {
        return medicalAmount(row.querySelector('[name="expenseAmount"]').value);
      });
      total.value = amounts.length && amounts.every(function (amount) { return amount !== null; })
        ? Utils.formatCurrency(Number(amounts.reduce(function (sum, amount) { return sum + amount; }, 0).toPrecision(15)), '', {plain: true}) : '';
    }
    updateMedicalMismatch(form);
  }

  // Advisory only: saving stays allowed because an older claim date can be a typo or a pre-authorization.
  function updateMedicalClaimWarning(form) {
    var warning = form.querySelector('#medicalClaimDateWarning');
    if (!warning) return;
    var visit = String(form.elements.namedItem('visitDate').value || '');
    var claim = String(form.elements.namedItem('claimDate').value || '');
    warning.hidden = !(visit && claim && claim < visit);
  }

  function medicalFieldFilled(form, name) {
    var control = form.elements.namedItem(name);
    if (!control || control.length > 1 && !control.type) return false;
    if (control.type === 'checkbox') return control.checked;
    var value = String(control.value || '').trim();
    return Boolean(value) && !(name === 'recoveryStatus' && value === '不适用') &&
      !(name === 'insuranceStatus' && value === '未申请') && !(name === 'reminderDays' && !form.elements.namedItem('followUpDate').value);
  }

  function updateMedicalGroupCounts(form) {
    form.querySelectorAll('[data-medical-count]').forEach(function (badge) {
      var filled = badge.dataset.medicalCount.split(',').filter(function (name) {
        return medicalFieldFilled(form, name);
      }).length;
      if (badge.dataset.medicalCount.indexOf('totalCost') >= 0) filled += form.querySelectorAll('.medical-expense').length ? 1 : 0;
      badge.textContent = filled ? '已填 ' + filled + ' 项' : '未填写';
    });
    updateMedicalGroupSummaries(form);
  }

  // 收起的卡片标题下显示一行摘要（「¥7,315 · 理赔审核中」「7 张」）；没有内容时显示卡片的说明
  function updateMedicalGroupSummaries(form) {
    var value = function (name) {
      var control = form.elements.namedItem(name);
      return control && control.type !== 'checkbox' && control.value != null ? String(control.value).trim() : '';
    };
    var optionText = function (name) {
      var control = form.elements.namedItem(name);
      var option = control && control.value && control.selectedOptions && control.selectedOptions[0];
      return option ? option.textContent : '';
    };
    var currency = value('currency');
    var status = insuranceStatusOf(value('insuranceStatus'));
    var total = Utils.formatCurrency(value('totalCost'), currency);
    var recovery = value('recoveryStatus');
    var summaries = {
      basic: [value('visitDate'), optionText('visitType'), value('hospital') || value('title')],
      exam: [value('diagnosis').split('\n')[0], value('treatment').split('\n')[0], value('weightKg') ? value('weightKg') + ' kg' : ''],
      fee: [total, status !== '未申请' ? '理赔' + status : total ? '未申请理赔' : ''],
      followup: [value('followUpDate') ? '复诊 ' + value('followUpDate') : '', recovery && recovery !== '不适用' ? recovery : '']
    };
    Object.keys(summaries).forEach(function (key) {
      var target = form.querySelector('[data-medical-summary="' + key + '"]');
      if (target) target.textContent = summaries[key].filter(Boolean).join(' · ') || target.dataset.hint || '';
    });
  }

  function syncMedicalClaimFields(form) {
    var control = form.elements.namedItem('insuranceStatus');
    var status = insuranceStatusOf(control && control.value);
    form.querySelectorAll('[data-claim-field]').forEach(function (element) { element.hidden = status === '未申请'; });
    form.querySelectorAll('[data-paid-field]').forEach(function (element) { element.hidden = status !== '已到账'; });
    var hint = form.querySelector('[data-claim-hint]');
    if (hint) hint.hidden = status === '已到账';
  }

  function syncMedicalFollowUpFields(form) {
    var control = form.elements.namedItem('followUpDate');
    var hasDate = Boolean(control && control.value);
    form.querySelectorAll('[data-followup-field]').forEach(function (element) { element.hidden = !hasDate; });
    var hint = form.querySelector('[data-followup-hint]');
    if (hint) hint.hidden = hasDate;
  }

  function syncMedicalCurrency(form) {
    var control = form.elements.namedItem('currency');
    var symbol = Utils.currencySymbol(control ? control.value : '');
    form.querySelectorAll('[data-currency-symbol]').forEach(function (element) { element.textContent = symbol; });
  }

  function syncMedicalForm(form) {
    syncMedicalCurrency(form);
    syncMedicalClaimFields(form);
    syncMedicalFollowUpFields(form);
    updateMedicalGroupCounts(form);
  }

  function resizeMedicalTextarea(textarea) {
    textarea.style.height = 'auto';
    if (textarea.scrollHeight) {
      textarea.style.height = (textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight) + 'px';
    }
  }

  function updateMedicalSearch(input, root) {
    var position = input.selectionStart;
    medicalFilter.keyword = input.value;
    UI.render();
    var search = root.querySelector('[data-medical-filter="keyword"]');
    search.focus({preventScroll: true});
    if (position != null) search.setSelectionRange(position, position);
  }

  function renderMedicalHistory(cat) {
    var rows = UI.medicalRows(cat);
    var years = Array.from(new Set(rows.map(function (row) { return String(row.visitDate || '').slice(0, 4); })
      .filter(Boolean))).sort().reverse();
    var keyword = medicalFilter.keyword.trim().toLowerCase();
    var filtered = rows.filter(function (row) {
      return (!medicalFilter.year || String(row.visitDate || '').slice(0, 4) === medicalFilter.year) &&
        (!medicalFilter.type || displayVisitType(row.visitType) === medicalFilter.type) &&
        (!medicalFilter.status || row.recoveryStatus === medicalFilter.status || insuranceStatusOf(row.insuranceStatus) === medicalFilter.status) &&
        (!keyword || [row.title, row.hospital, row.reason, row.examItems, row.examResults, row.diagnosis,
          row.treatment, row.prescriptions, row.advice, row.notes].join(' ').toLowerCase().includes(keyword));
    });
    var totals = {};
    filtered.forEach(function (row) {
      var currency = row.currency || '未标明币种';
      var bucket = totals[currency] || (totals[currency] = {total: 0, totalCount: 0, unknown: 0, self: 0, selfCount: 0, excluded: 0});
      var total = medicalAmount(row.totalCost);
      var paid = medicalAmount(row.paidAmount);
      if (total !== null) { bucket.total += total; bucket.totalCount++; }
      else bucket.unknown++;
      var self = null;
      var claim = insuranceStatusOf(row.insuranceStatus);
      if (total !== null && ['未申请', '未通过'].includes(claim)) self = total;
      else if (total !== null && claim === '已到账' && paid !== null && paid <= total) self = total - paid;
      if (self === null) bucket.excluded++;
      else { bucket.self += self; bucket.selfCount++; }
    });
    function filterRow(key, title, values) {
      return '<fieldset class="medical-filter-group"><legend>' + title + '</legend><div class="medical-filter-row">' +
        [['', '全部']].concat(values.map(function (value) { return [value, value]; })).map(function (item) {
          return '<button type="button" data-action="medical-filter-choice" data-filter="' + key +
            '" data-value="' + esc(item[0]) + '" aria-pressed="' + (medicalFilter[key] === item[0]) + '">' +
            esc(item[1]) + '</button>';
        }).join('') + '</div></fieldset>';
    }
    var activeFilters = [['year', '年份'], ['type', '类型'], ['status', '状态']].filter(function (item) {
      return medicalFilter[item[0]];
    });
    var isFiltered = activeFilters.length > 0 || Boolean(keyword);
    var addButton = function () {
      return '<button type="button" class="medical-add-pill" data-action="medical-add">' + lineIcon('plus', 14) +
        '<span>记就医</span></button>';
    };
    var currencies = Object.keys(totals).sort();
    // Currencies without any amount are skipped; one dash stands in when nothing is known.
    function statValues(kind) {
      var shown = currencies.filter(function (currency) {
        return (kind === 'total' ? totals[currency].totalCount : totals[currency].selfCount) > 0;
      });
      if (!shown.length) return '<span class="medical-stat-value is-unknown" aria-label="暂无数据">—</span>';
      return shown.map(function (currency) {
        var amount = Number((kind === 'total' ? totals[currency].total : totals[currency].self).toFixed(2));
        return '<span class="medical-stat-value" data-currency="' + esc(currency) + '" aria-label="' +
          esc((kind === 'total' ? '费用 ' : '已确认自付 ') + currency + ' ' + amount) + '">' + esc(amount) +
          '<small>' + esc(currency) + '</small></span>';
      }).join('');
    }
    var unknownCount = 0;
    var pendingCount = 0;
    currencies.forEach(function (currency) {
      unknownCount += totals[currency].unknown;
      pendingCount += totals[currency].excluded - totals[currency].unknown;
    });
    var notes = [];
    if (unknownCount) notes.push(unknownCount + ' 条费用未知，未计入统计');
    if (pendingCount) notes.push(pendingCount + ' 条理赔待确认，未计入自付');
    var yearCount = rows.filter(function (row) { return String(row.visitDate || '').slice(0, 4) === today().slice(0, 4); }).length;
    var months = [];
    filtered.forEach(function (row) {
      var key = String(row.visitDate || '').slice(0, 7);
      var month = months[months.length - 1];
      if (!month || month.key !== key) months.push(month = {key: key, rows: []});
      month.rows.push(row);
    });
    var insuranceTone = {'已申请': 'pending', '审核中': 'pending', '已到账': 'paid', '未通过': 'denied'};
    var typeTone = {'疾病就诊': 'illness', '手术': 'surgery', '疫苗接种': 'vaccine', '健康体检': 'checkup', '复诊': 'followup'};
    var pawColors = ['#E8683A', '#EA8F55', '#F2B58C'];
    var rowIndex = 0;
    function medicalCard(row) {
      var position = rowIndex++;
      var amount = medicalAmount(row.totalCost);
      var listTag = UI.medicalListTag(row);
      var status = insuranceStatusOf(row.insuranceStatus);
      var meta = [row.hospital, amount !== null ? Utils.formatCurrency(amount, row.currency) : ''].filter(Boolean).join(' · ');
      var visitType = displayVisitType(row.visitType);
      return '<li class="medical-timeline-item">' + pawDot(pawColors[Math.min(position, 2)]) +
        '<button type="button" class="medical-record-card' + (position === 0 ? ' medical-record-card--note' : '') +
        '" data-action="medical-detail" data-id="' +
        esc(row.id) + '">' + (position === 0 ? '<span class="medical-note-tape" aria-hidden="true"></span>' : '') +
        '<span class="medical-record-copy"><span class="medical-record-top"><strong>' + esc(row.title) +
        '</strong><time datetime="' + esc(row.visitDate) + '">' + esc(String(row.visitDate || '').slice(5)) + '</time></span>' +
        '<span class="medical-record-pills">' + (row.visitType ? '<span class="medical-type-pill medical-type-pill--' +
          (typeTone[visitType] || 'other') + '">' + esc(visitType) + '</span>' : '') +
        (status === '未申请' ? '' : '<span class="medical-status-pill medical-status-pill--' + (insuranceTone[status] || 'none') + '">' + esc(status) + '</span>') +
        (listTag ? '<span class="medical-status-pill medical-status-pill--' + listTag.pill + '">' + esc(listTag.text) + '</span>' : '') + '</span>' +
        (meta ? '<span class="medical-record-meta">' + esc(meta) + '</span>' : '') + '</span>' +
        lineIcon('chevron-right', 16) + '</button></li>';
    }
    function monthTitle(key) {
      var match = /^(\d{4})-(\d{2})$/.exec(key);
      return match ? match[1] + '年' + Number(match[2]) + '月' : '日期未知';
    }
    return '<div class="profile-subpage medical-page medical-history">' +
      subpageHeader('就医历史', 'medical-home', '返回档案',
        (cat.name || '猫咪') + ' · ' + (rows.length ? '共 ' + rows.length + ' 条就医记录' : '还没有就医记录')) +
      '<div class="medical-search-row"><input class="ios-input" type="search" aria-label="搜索就医记录" data-medical-filter="keyword" value="' +
      esc(medicalFilter.keyword) + '" placeholder="搜索标题、医院、诊断等">' +
      '<button type="button" class="medical-filter-button" data-action="medical-filter-toggle" aria-expanded="' + medicalFiltersOpen +
      '" aria-controls="medicalFilterPanel"' + (activeFilters.length ? ' aria-label="筛选，已选 ' + activeFilters.length + ' 项"' : '') + '>' +
      lineIcon('filter', 18) + '<span>筛选</span>' +
      (activeFilters.length ? '<b class="medical-filter-badge" aria-hidden="true">' + activeFilters.length + '</b>' : '') + '</button></div>' +
      (activeFilters.length ? '<div class="medical-filter-tags">' + activeFilters.map(function (item) {
        return '<button type="button" class="medical-filter-tag" data-action="medical-filter-choice" data-filter="' + item[0] +
          '" data-value="" aria-label="移除' + item[1] + '筛选 ' + esc(medicalFilter[item[0]]) + '"><span>' +
          esc(medicalFilter[item[0]]) + '</span>' + lineIcon('close', 12) + '</button>';
      }).join('') + '</div>' : '') +
      '<div id="medicalFilterPanel" class="medical-filter-panel"' + (medicalFiltersOpen ? '' : ' hidden') + '>' +
      filterRow('year', '年份', years) + filterRow('type', '类型', medicalTypes) +
      filterRow('status', '状态', Array.from(new Set(recoveryStatuses.concat(insuranceStatuses)))) +
      '<div class="medical-filter-actions"><button type="button" data-action="medical-filter-reset">重置</button>' +
      '<button type="button" data-action="medical-filter-close">确定</button></div></div>' +
      (filtered.length ? '<section class="medical-history-stats" aria-label="就医统计"><div class="medical-stat-grid">' +
      '<div class="medical-stat"><span>本年就诊</span><span class="medical-stat-value">' + yearCount + '<small>次</small></span></div>' +
      '<div class="medical-stat medical-stat--total"><span>总费用</span>' + statValues('total') + '</div>' +
      '<div class="medical-stat medical-stat--self"><span>已确认自付</span>' + statValues('self') + '</div></div>' +
      (notes.length ? '<p class="medical-stat-note">' + lineIcon('info', 14) + '<span>' + esc(notes.join('；')) + '</span></p>' : '') +
      '</section><div class="medical-paper">' + paperHoles(10) + months.map(function (month, index) {
        return '<section class="medical-month"><div class="medical-month-head"><p><strong>' + esc(monthTitle(month.key)) +
          '</strong> · ' + (isFiltered ? '筛选结果 ' : '共 ') + month.rows.length + ' 条</p>' + (index === 0 ? addButton() : '') + '</div>' +
          '<ol class="medical-timeline">' + month.rows.map(medicalCard).join('') + '</ol></section>';
      }).join('') + '</div>' : '<div class="medical-history-empty">' + lineIcon('cat', 44) + '<p>' +
      (rows.length ? '没有符合条件的就医记录。' : '还没有就医记录') + '</p>' + addButton() + '</div>') + '</div>';
  }

  // options: type / required / hint（占位例子）/ textarea（默认单行高，输入多了自动变高）/ values|optionsHtml（下拉框，右侧上下箭头）
  //          decimal（数字键盘）/ money（失焦后加千分位）/ prefix（框内左侧货币符号）/ suffix（框内右侧单位）/ attrs（加在整个字段上）
  function medicalField(name, label, value, options) {
    options = options || {};
    var attrs = ' name="' + name + '"' + (options.required ? ' required' : '');
    var placeholder = options.hint ? ' placeholder="' + esc(options.hint) + '"' : '';
    var control;
    if (options.type === 'date') control = profileDateControl(name, value, options.required, true);
    else if (options.optionsHtml || options.values) {
      control = '<span class="medical-select"><select class="ios-input"' + attrs + '>' +
        (options.optionsHtml || medicalOptions(options.values, value, options.placeholder)) + '</select>' +
        lineIcon('selector', 16) + '</span>';
    }
    else if (options.textarea) control = '<textarea class="ios-input"' + attrs + placeholder + ' rows="1">' + esc(value) + '</textarea>';
    else {
      var affix = options.prefix != null || Boolean(options.suffix);
      var shown = value == null ? '' : options.money ? (Utils.formatCurrency(value, '', {plain: true}) || String(value)) : String(value);
      control = '<input class="' + (affix ? 'medical-affix-input' : 'ios-input') + '"' + attrs + placeholder + ' type="' + (options.decimal ? 'text' : (options.type || 'text')) + '"' +
        (options.decimal ? ' inputmode="decimal" autocomplete="off"' : '') + (options.money ? ' data-medical-money' : '') +
        (options.list ? ' list="' + options.list + '"' : '') + ' value="' + esc(shown) + '">';
      if (affix) {
        // 共通单位框 .fm-unit：符号 / 单位放在输入框里面
        control = '<span class="fm-unit medical-affix' + (options.prefix != null ? ' has-prefix' : '') + (options.suffix ? ' has-suffix' : '') + '">' +
          (options.prefix != null ? '<span class="medical-affix-text" data-currency-symbol aria-hidden="true">' + esc(options.prefix) + '</span>' : '') +
          control + (options.suffix ? '<span class="medical-affix-text" aria-hidden="true">' + esc(options.suffix) + '</span>' : '') + '</span>';
      }
    }
    return '<label class="profile-field medical-field"' + (options.attrs || '') + '><span>' + esc(label) +
      (options.required ? ' <b>*</b>' : '') + '</span>' + control +
      (options.required ? '<span class="medical-field-error" id="medical-error-' + name + '" hidden></span>' : '') + '</label>';
  }

  function medicalExpense(row, currency) {
    return '<div class="medical-expense">' + medicalField('expenseName', '费用项目', row.name, {hint: '例如：检查费'}) +
      medicalField('expenseAmount', '金额', row.amount, {decimal: true, money: true, prefix: Utils.currencySymbol(currency), hint: '0'}) +
      '<button type="button" class="medical-expense-remove" data-action="medical-expense-remove" aria-label="删除费用项目">' +
      icon('trash-2', 17) + '</button></div>';
  }

  function revokeMedicalAttachmentUrls() {
    medicalAttachmentUrls.forEach(function (url) { global.URL.revokeObjectURL(url); });
    medicalAttachmentUrls = [];
  }

  function discardMedicalAttachmentDraft() {
    medicalAttachmentGeneration++;
    medicalAttachmentStaged.forEach(function (_, id) { MP.Storage.attachments.discardStage(id); });
    medicalAttachmentStaged.clear();
    medicalAttachmentDraft = null;
    revokeMedicalAttachmentUrls();
  }

  function openMedicalAttachmentDraft(row) {
    discardMedicalAttachmentDraft();
    medicalAttachmentDraft = {
      attachmentIds: (row.attachmentIds || []).slice(),
      groups: global.structuredClone(row.attachmentGroups || []),
      initialIds: (row.attachmentIds || []).slice()
    };
  }

  // 编辑页「照片与单据」：一个上传区，所有图片同一个网格（每行 4 张、正方形、不显示文件名），最后一格是虚线「+ 添加」
  function medicalAttachmentEditorBody() {
    return '<div class="medical-attachment-grid"><div class="medical-attachment-grid-list" data-medical-attachment-list></div>' +
      '<label class="medical-attachment-picker">' + lineIcon('plus', 20) + '<span>添加</span>' +
      '<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,image/heif" ' +
      'data-medical-file="photo" aria-label="添加就医照片"></label></div>' +
      '<div class="fm-orig-row"><label class="medical-attachment-original"><input type="checkbox" data-medical-original> 保留原图 <span>（含位置信息）</span></label>' +
      '<p class="medical-attachment-hint">默认压缩 · 上限 100 MB</p></div>' +
      '<p class="medical-note" data-medical-attachment-progress role="status"></p>';
  }

  var medicalPhotoList = [];
  var medicalPhotoIndex = 0;

  function renderMedicalAttachments(root, row, editable) {
    var list = root.querySelector('[data-medical-attachment-list]');
    if (!list) return;
    revokeMedicalAttachmentUrls();
    medicalPhotoList = [];
    var generation = ++medicalAttachmentGeneration;
    var ids = editable ? medicalAttachmentDraft.attachmentIds : row.attachmentIds || [];
    var groups = editable ? medicalAttachmentDraft.groups : row.attachmentGroups || [];
    var kinds = {photo: '就诊照片', report: '检查报告', receipt: '诊疗明细及收据'};
    list.innerHTML = '';
    if (editable) {
      var photoCount = ids.length;
      root.querySelector('[data-medical-photo-count]').textContent = photoCount ? '已填 ' + photoCount + ' 项' : '未填写';
      var summary = root.querySelector('[data-medical-summary="photos"]');
      if (summary) summary.textContent = photoCount ? photoCount + ' 张' : summary.dataset.hint || '';
    }
    if (!ids.length) return;
    Promise.resolve().then(function () {
      return MP.Storage.getUnrestoredMedicalAttachments();
    }).then(function (missing) {
      if (generation !== medicalAttachmentGeneration) return;
      var missingIds = new Set(missing.filter(function (entry) { return entry.recordId === row.id; })
        .map(function (entry) { return entry.attachmentId; }));
      ids.forEach(function (id, index) {
        var group = groups.find(function (entry) { return entry.attachmentIds[0] === id; });
        var kindLabel = group ? kinds[group.kind] : '既有附件';
        renderMedicalPhotoTile(list, id, kindLabel, missingIds.has(id), generation, index, editable);
      });
    }).catch(function () {
      if (generation === medicalAttachmentGeneration) list.textContent = '附件状态无法核验，请稍后重试。';
    });
  }

  // 一格照片：正方形、正放、不显示文件名；图片单击打开大图（可左右滑动），PDF 在新窗口打开
  function renderMedicalPhotoTile(list, id, kindLabel, missing, generation, index, editable) {
    var doc = global.document;
    var tile = doc.createElement('div');
    tile.className = 'medical-photo-tile is-loading';
    var frame = doc.createElement('span');
    frame.className = 'medical-photo-thumb';
    frame.textContent = '核验中';
    tile.appendChild(frame);
    if (editable) {
      var remove = doc.createElement('button');
      remove.type = 'button';
      remove.className = 'medical-attachment-remove';
      remove.dataset.action = 'medical-attachment-remove';
      remove.dataset.id = id;
      remove.setAttribute('aria-label', '移除' + kindLabel + ' ' + (index + 1));
      remove.innerHTML = lineIcon('close', 12);
      tile.appendChild(remove);
    }
    list.appendChild(tile);
    var staged = editable && medicalAttachmentStaged.get(id);
    var read = staged ? Promise.resolve(staged) : MP.Storage.attachments.read(id);
    read.then(function (attachment) {
      if (generation !== medicalAttachmentGeneration) return;
      var name = attachment.fileName || kindLabel;
      tile.classList.remove('is-loading');
      if (!['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif',
        'application/pdf'].includes(attachment.mimeType)) {
        tile.classList.add('is-error');
        frame.textContent = '不支持的类型';
        return;
      }
      var url = global.URL.createObjectURL(attachment.blob);
      medicalAttachmentUrls.push(url);
      var control;
      if (attachment.mimeType.indexOf('image/') === 0) {
        medicalPhotoList[index] = {src: url, name: name};
        control = doc.createElement('button');
        control.type = 'button';
        control.dataset.action = 'medical-photo-view';
        control.dataset.index = String(index);
        control.dataset.src = url;
        var image = doc.createElement('img');
        image.src = url;
        image.alt = '';
        image.className = 'medical-attachment-thumbnail';
        control.appendChild(image);
      } else {
        control = doc.createElement('a');
        control.href = url;
        control.target = '_blank';
        control.rel = 'noopener noreferrer';
        control.innerHTML = lineIcon('file', 24) + '<span>PDF</span>';
      }
      control.className = 'medical-photo-thumb';
      control.setAttribute('aria-label', '查看' + kindLabel + ' ' + (index + 1));
      control.title = name;
      frame.replaceWith(control);
    }).catch(function (error) {
      if (generation !== medicalAttachmentGeneration) return;
      tile.classList.remove('is-loading');
      tile.classList.add('is-error');
      frame.textContent = error && error.code === 'not-found' && missing ? '附件未恢复' : '无法读取';
    });
  }

  // 大图查看器：按上传顺序在已载入的图片之间切换（左右滑动、方向键或两侧按钮）
  function openMedicalPhoto(index) {
    var backdrop = global.document.getElementById('medicalPhotoBackdrop');
    var entries = medicalPhotoList.map(function (entry, position) {
      return entry ? {src: entry.src, name: entry.name, position: position} : null;
    }).filter(Boolean);
    if (!backdrop || !entries.length) return;
    medicalPhotoIndex = Math.max(0, entries.findIndex(function (entry) { return entry.position === index; }));
    backdrop.medicalEntries = entries;
    showMedicalPhoto();
    MP.UI.showModal('medicalPhotoBackdrop', 'closeMedicalPhotoBtn');
  }

  function showMedicalPhoto() {
    var backdrop = global.document.getElementById('medicalPhotoBackdrop');
    var entries = backdrop && backdrop.medicalEntries || [];
    var entry = entries[medicalPhotoIndex];
    if (!entry) return;
    var image = global.document.getElementById('medicalPhotoImage');
    image.src = entry.src;
    image.alt = '就医照片 ' + (medicalPhotoIndex + 1) + ' / ' + entries.length;
    global.document.getElementById('medicalPhotoTitle').textContent = entries.length > 1
      ? '照片 ' + (medicalPhotoIndex + 1) + ' / ' + entries.length : '就医照片';
    var prev = global.document.getElementById('medicalPhotoPrev');
    var next = global.document.getElementById('medicalPhotoNext');
    if (prev) { prev.hidden = entries.length < 2; prev.disabled = medicalPhotoIndex === 0; }
    if (next) { next.hidden = entries.length < 2; next.disabled = medicalPhotoIndex >= entries.length - 1; }
  }

  UI.stepMedicalPhoto = function (delta) {
    var backdrop = global.document.getElementById('medicalPhotoBackdrop');
    var entries = backdrop && backdrop.medicalEntries || [];
    var target = medicalPhotoIndex + delta;
    if (target < 0 || target >= entries.length) return;
    medicalPhotoIndex = target;
    showMedicalPhoto();
  };

  UI.closeMedicalPhoto = function () {
    var image = global.document.getElementById('medicalPhotoImage');
    var backdrop = global.document.getElementById('medicalPhotoBackdrop');
    MP.UI.hideModal('medicalPhotoBackdrop');
    if (backdrop) backdrop.medicalEntries = [];
    if (image) image.removeAttribute('src');
  };

  async function addMedicalAttachments(root, input) {
    var files = Array.from(input.files || []);
    var kind = input.dataset.medicalFile;
    var originalInput = root.querySelector('[data-medical-original]');
    var original = originalInput.checked;
    input.value = '';
    originalInput.checked = false;
    if (!files.length || !medicalAttachmentDraft) return;
    var draft = medicalAttachmentDraft;
    var limits = {photo: 20};
    var currentCount = draft.groups.filter(function (entry) { return entry.kind === kind; }).length;
    if (!Object.hasOwn(limits, kind) || currentCount + files.length > limits[kind] ||
        draft.attachmentIds.length + files.length > 40) {
      MP.UI.showToast('附件数量超出该类别上限。');
      return;
    }
    if (files.reduce(function (sum, file) { return sum + file.size; }, 0) > MP.MedicalAttachments.maxBytes) {
      MP.UI.showToast('本次选择的附件合计不能超过 100 MB。');
      return;
    }
    medicalAttachmentPending = true;
    var beforeCount = draft.attachmentIds.length;
    var progress = root.querySelector('[data-medical-attachment-progress]');
    progress.textContent = '正在检查和暂存附件，请勿关闭页面…';
    try {
      var grouped = new Set(draft.groups.map(function (entry) { return entry.attachmentIds[0]; }));
      var total = draft.groups.reduce(function (sum, entry) { return sum + entry.byteSize; }, 0);
      for (var existingId of draft.attachmentIds) {
        if (!grouped.has(existingId)) {
          var existing = await MP.Storage.attachments.read(existingId);
          total += existing.byteSize;
        }
      }
      for (var file of files) {
        var prepared = await MP.MedicalAttachments.prepare(file, kind, original);
        if (total + prepared.blob.size > MP.MedicalAttachments.maxBytes) {
          throw new Error('就医附件合计不能超过 100 MB。');
        }
        var reference = await MP.Storage.attachments.stage({
          fileName: prepared.fileName, mimeType: prepared.blob.type, blob: prepared.blob
        });
        medicalAttachmentStaged.set(reference.id, Object.assign({}, reference, {blob: prepared.blob}));
        draft.attachmentIds.push(reference.id);
        draft.groups.push({kind: kind, attachmentIds: [reference.id], byteSize: reference.byteSize});
        total += reference.byteSize;
      }
      progress.textContent = '已暂存，保存后生效。';
    } catch (error) {
      progress.textContent = draft.attachmentIds.length > beforeCount
        ? '部分照片已暂存；请检查下方列表。' : '未暂存照片，请检查文件后重试。';
      MP.UI.showToast('附件处理失败：' + (error && error.message || '请检查文件后重试。'));
    } finally {
      medicalAttachmentPending = false;
      renderMedicalAttachments(root, medicalDraftSource || {}, true);
    }
  }

  function renderMedicalEditor(cat) {
    var row = medicalDraftSource || {};
    var currency = row.currency || (MP.state.settings || {}).defaultCurrency || 'JPY';
    if (!['JPY', 'CNY'].includes(currency)) currency = 'JPY';
    var symbol = Utils.currencySymbol(currency);
    var status = insuranceStatusOf(row.insuranceStatus);
    var hasFollowUp = Boolean(row.followUpDate);
    var hospitals = Array.from(new Set(UI.medicalRows(cat).map(function (item) { return item.hospital; }).filter(Boolean)));
    var filled = function (names) {
      return names.some(function (name) {
        var value = row[name];
        if (name === 'recoveryStatus') return Boolean(value) && value !== '不适用';
        if (name === 'insuranceStatus') return insuranceStatusOf(value) !== '未申请';
        if (name === 'reminderCompleted') return Boolean(value);
        if (name === 'expenses') return Array.isArray(value) && value.length > 0;
        if (name === 'attachmentIds') return Array.isArray(value) && value.length > 0;
        return value != null && String(value).trim() !== '';
      });
    };
    var groupIndex = 0;
    // 进入页面时展开「基本信息」和还没填的卡片；从详情页带锚点进来时展开对应卡片
    var group = function (key, title, body, iconName, countFields, hint, contentFields) {
      var first = groupIndex++ === 0;
      var open = key === 'basic' || !filled(contentFields) || medicalEditAnchor === key;
      return '<details class="medical-group profile-editor-disclosure compact-card fm-card" data-medical-group="' + key + '"' + (open ? ' open' : '') + '>' +
        (first ? '<span class="fm-tape fm-tape--apricot" aria-hidden="true"></span>' : '') +
        '<summary><span class="medical-group-title"><span class="fm-gic">' + lineIcon(iconName, 17) + '</span><span class="disclosure-copy"><span>' + esc(title) +
        '</span><small class="disclosure-hint medical-group-summary" data-medical-summary="' + key + '" data-hint="' + esc(hint) + '">' + esc(hint) +
        '</small></span></span><span class="medical-group-end">' +
        '<span class="medical-group-count disclosure-pill"' + (countFields ? ' data-medical-count="' + countFields + '"' : ' data-medical-photo-count') + '>未填写</span>' +
        '<span class="medical-group-arrow" aria-hidden="true">' + lineIcon('chevron-down', 16) + '</span></span></summary>' +
        '<div class="profile-editor-disclosure-content">' + body + '</div></details>';
    };
    var optional = function (name, label, hint) {
      return '<div class="medical-optional" data-medical-optional="' + name + '"' + (row[name] ? '' : ' hidden') + '>' +
        medicalField(name, label, row[name], {textarea: true, hint: hint}) + '</div>';
    };
    var capsule = function (name, label) {
      return '<button type="button" class="medical-capsule" data-action="medical-reveal" data-field="' + name + '"' +
        (row[name] ? ' hidden' : '') + '>＋ ' + label + '</button>';
    };
    var subtitle = row.id ? [row.visitDate, row.hospital].filter(Boolean).join(' · ') : '';
    return '<div class="profile-subpage medical-page medical-editor compact-editor fm-page">' +
      formBackRow(row.id ? 'medical-back-detail' : 'medical-back-history', '返回档案') +
      formTitle('MEDICAL RECORD', row.id ? '编辑就医' : '记录就医', subtitle || undefined) +
      '<form id="medicalForm" class="compact-form fm-form">' +
      group('basic', '基本信息', '<div class="medical-grid">' +
        medicalField('visitDate', '就诊日期', row.visitDate || today(), {type: 'date', required: true}) +
        medicalField('visitType', '就诊类型', row.visitType || '', {optionsHtml: visitTypeOptions(row.visitType || ''), required: true}) +
        '</div>' +
        medicalField('hospital', '就诊医院', row.hospital, {list: 'medicalHospitals', hint: '例如：○○动物医院'}) +
        '<datalist id="medicalHospitals">' + hospitals.map(function (name) { return '<option value="' + esc(name) + '">'; }).join('') +
        '</datalist>' + medicalField('title', '就诊原因', row.title, {required: true, hint: '例如：脚趾发红'}) +
        medicalField('reason', '详细说明', row.reason, {textarea: true, hint: '例如：左前脚第二趾，舔了两天'}) +
        (cat.allergies ? '<p class="medical-note">档案过敏与慢性病：' + esc(cat.allergies) + '</p>' : ''), 'file',
        'visitDate,visitType,hospital,title,reason', '日期 · 类型 · 医院 · 原因', ['title']) +
      group('exam', '检查与治疗', '<div class="medical-grid">' +
        medicalField('diagnosis', '诊断', row.diagnosis, {textarea: true, hint: '例如：趾间炎'}) +
        medicalField('weightKg', '体重', row.weightKg, {decimal: true, suffix: 'kg', hint: '例如：5.6'}) + '</div>' +
        medicalField('treatment', '治疗', row.treatment, {textarea: true, hint: '例如：消毒、戴伊丽莎白圈'}) +
        medicalField('prescriptions', '处方', row.prescriptions, {textarea: true, hint: '药名、用量、天数'}) +
        optional('examItems', '检查项目', '例如：皮肤镜检') + optional('examResults', '检查结果', '例如：发现球菌，细菌感染') +
        optional('advice', '医嘱', '例如：每天消毒两次') +
        '<div class="medical-capsules">' + capsule('examItems', '检查项目') +
        capsule('examResults', '检查结果') + capsule('advice', '医嘱') + '</div>', 'heart',
        'diagnosis,treatment,weightKg,prescriptions,examItems,examResults,advice', '诊断 · 治疗 · 体重 · 处方',
        ['diagnosis', 'treatment', 'weightKg', 'prescriptions', 'examItems', 'examResults', 'advice']) +
      group('fee', '费用与理赔', '<div class="medical-grid">' +
        medicalField('currency', '币种', currency, {values: ['JPY', 'CNY']}) +
        medicalField('totalCost', '总费用', row.totalCost, {decimal: true, money: true, prefix: symbol, hint: '例如：7,315'}) + '</div>' +
        '<div id="medicalExpenses">' + (row.expenses || []).map(function (item) { return medicalExpense(item, currency); }).join('') + '</div>' +
        '<p id="medicalExpenseWarning" class="medical-expense-warning" role="status" hidden>费用明细合计与总费用不一致，可核对后继续保存。</p>' +
        '<div><button type="button" class="ios-btn ios-btn-tint ios-btn-s" data-action="medical-expense-add">＋ 费用明细</button></div>' +
        '<hr class="medical-divider">' +
        '<div class="medical-grid">' +
        medicalField('insuranceStatus', '理赔状态', status, {values: insuranceStatuses}) +
        medicalField('claimDate', '申请日期', row.claimDate, {type: 'date', attrs: ' data-claim-field' + (status === '未申请' ? ' hidden' : '')}) + '</div>' +
        '<p id="medicalClaimDateWarning" class="medical-field-warning" role="status" hidden>理赔申请日期早于就诊日期，请核对（仍可保存）。</p>' +
        medicalField('claimNumber', '理赔编号', row.claimNumber, {hint: '例如：保险公司给的受理号',
          attrs: ' data-claim-field' + (status === '未申请' ? ' hidden' : '')}) +
        '<div class="medical-grid" data-paid-field' + (status === '已到账' ? '' : ' hidden') + '>' +
        medicalField('paidAmount', '赔付金额', row.paidAmount, {decimal: true, money: true, prefix: symbol, hint: '例如：5,120'}) +
        medicalField('paidDate', '到账日期', row.paidDate, {type: 'date'}) + '</div>' +
        '<p class="medical-field-hint" data-claim-hint' + (status === '已到账' ? ' hidden' : '') + '>选「已到账」后会出现赔付金额和到账日期</p>',
        'coin', 'totalCost,insuranceStatus,claimDate,claimNumber,paidAmount,paidDate', '总费用 · 费用明细 · 保险理赔',
        ['totalCost', 'expenses', 'insuranceStatus', 'claimDate', 'claimNumber', 'paidAmount', 'paidDate']) +
      group('photos', '照片与单据', medicalAttachmentEditorBody(), 'camera', '', '病历、发票、检查报告', ['attachmentIds']) +
      group('followup', '复诊与康复', '<div class="medical-grid">' +
        medicalField('recoveryStatus', '康复状态', row.recoveryStatus || '不适用', {values: recoveryStatuses}) +
        medicalField('followUpDate', '复诊日期', row.followUpDate, {type: 'date'}) + '</div>' +
        '<div class="medical-followup-extra" data-followup-field' + (hasFollowUp ? '' : ' hidden') + '><div class="medical-grid">' +
        medicalField('reminderDays', '应用内提醒', row.reminderDays == null ? '' : String(row.reminderDays), {
          values: [['', '不提醒'], ['0', '当天'], ['1', '提前 1 天'], ['3', '提前 3 天'], ['7', '提前 7 天']]}) +
        '<label class="medical-checkbox"><input type="checkbox" name="reminderCompleted"' +
        (row.reminderCompleted ? ' checked' : '') + '> 已完成复诊</label></div>' +
        '<p class="medical-reminder-note">应用内提醒仅在 App 内显示，不发送系统通知。</p></div>' +
        '<p class="medical-field-hint" data-followup-hint' + (hasFollowUp ? ' hidden' : '') + '>填了复诊日期后，可以设置提醒</p>' +
        Utils.noteField({name: 'notes', value: row.notes, placeholder: '例如：恢复情况、医生建议'}), 'calendar',
        'recoveryStatus,followUpDate,reminderDays,reminderCompleted,notes', '康复状态 · 复诊日期 · 提醒',
        ['recoveryStatus', 'followUpDate', 'reminderCompleted', 'notes']) +
      (row.id ? Utils.deleteRow('data-action="medical-delete"', '删除这条就医记录', '照片和单据会一起删除') : '') +
      '<div class="medical-save-bar compact-footer fm-bar">' +
      '<button type="submit" class="ios-btn ios-btn-primary medical-save">保存就医</button></div></form></div>';
  }

  // 理赔进度：已申请 → 审核中 → 到账（未通过时最后一步是「未通过」）
  function medicalClaimProgress(row, status) {
    var failed = status === '未通过';
    var reached = {'已申请': 0, '审核中': 1, '已到账': 3, '未通过': 2}[status];
    var steps = [['已申请', row.claimDate], ['审核中', ''], [failed ? '未通过' : '到账', status === '已到账' ? row.paidDate : '']];
    return '<ol class="medical-claim-steps' + (status === '已到账' ? ' is-success' : failed ? ' is-danger' : '') + '" aria-label="理赔进度">' +
      steps.map(function (step, index) {
        var state = index < reached ? 'done' : index === reached ? (failed ? 'failed' : 'current') : 'todo';
        var mark = state === 'done' ? lineIcon('check', 12) : state === 'current' ? '<span class="medical-step-paw"></span>' :
          state === 'failed' ? lineIcon('close', 12) : '';
        return '<li class="medical-claim-step is-' + state + '"' + (state === 'current' || state === 'failed' ? ' aria-current="step"' : '') + '>' +
          '<span class="medical-step-dot" aria-hidden="true">' + mark + '</span><span class="medical-step-label">' + esc(step[0]) + '</span>' +
          (step[1] ? '<time class="medical-step-date" datetime="' + esc(step[1]) + '">' + esc(step[1]) + '</time>' : '') + '</li>';
      }).join('') + '</ol>';
  }

  function medicalPill(text, tone, extra) {
    return '<span class="pill pill--m pill--' + tone + (extra ? ' ' + extra : '') + '">' + esc(text) + '</span>';
  }

  function medicalDetailCard(key, title, iconName, body, end) {
    return '<section class="medical-detail-group medical-detail-card fm-card" data-medical-card="' + key + '" aria-label="' + esc(title) + '">' +
      '<header class="medical-card-head"><span class="fm-gic">' + lineIcon(iconName, 17) + '</span><h4 class="medical-group-title">' +
      esc(title) + '</h4>' + (end || '') + '</header>' + body + '</section>';
  }

  // 详情页「复诊与康复」卡：没有复诊日期时折叠成一行，「+」弹出「添加复诊」底部面板；有日期时显示日历块
  function medicalFollowUpCard(row) {
    var pill = medicalPill;
    var card = medicalDetailCard;
    var recovery = row.recoveryStatus && row.recoveryStatus !== '不适用' ? row.recoveryStatus : '';
    var recoveryPill = recovery ? pill(recovery, recoveryPillTone[recovery] || 'neutral') : '';
    var notes = Utils.noteView(row.notes);
    var followUp;
    if (!row.followUpDate) {
      followUp = '<section class="medical-detail-group medical-detail-card medical-followup-compact fm-card" data-medical-card="followup" aria-label="复诊与康复">' +
        '<div class="medical-card-head"><span class="fm-gic">' + lineIcon('calendar', 17) + '</span><h4 class="medical-group-title">复诊</h4>' +
        '<span class="medical-followup-none">不需要复诊</span>' + recoveryPill +
        '<button type="button" class="medical-followup-add" data-action="medical-follow-up-add" data-id="' + esc(row.id) + '" aria-label="添加复诊">' +
        lineIcon('plus', 18) + '</button></div>' + notes + '</section>';
    } else {
      var date = row.followUpDate;
      var days = medicalDaysUntil(date);
      var done = Boolean(row.reminderCompleted);
      var headline = done ? '已复诊 ' + date.slice(5) : days === null ? '复诊' : days > 0 ? '复诊 · 还有 ' + days + ' 天' :
        days === 0 ? '复诊 · 就是今天' : '复诊 · 已逾期 ' + (-days) + ' 天';
      var reminder = row.reminderDays == null ? '不提醒' : row.reminderDays === 0 ? '当天提醒' :
        row.reminderDays === 1 ? '前一天提醒' : '提前 ' + row.reminderDays + ' 天提醒';
      followUp = card('followup', '复诊与康复', 'calendar',
        '<div class="medical-followup' + (done ? ' is-done' : !done && days !== null && days < 0 ? ' is-overdue' : '') + '">' +
        '<span class="medical-cal" aria-hidden="true"><small>' + Number(date.slice(5, 7)) + '月</small><strong>' + Number(date.slice(8, 10)) + '</strong></span>' +
        '<div class="medical-followup-copy"><strong>' + esc(headline) + '</strong><small><time datetime="' + esc(date) + '">' +
        esc(Utils.getWeekdayName(date) || date) + '</time>' + (done ? '' : ' · ' + esc(reminder)) + '</small></div>' +
        (done ? '' : '<button type="button" class="ios-btn medical-complete-btn" data-action="medical-complete" data-id="' + esc(row.id) + '">标记已复诊</button>') +
        '</div>' + notes, recoveryPill);
    }

    return followUp;
  }

  // 「添加复诊」底部面板（index.html #followUpSheetBackdrop，与「确认开封」同一种面板 .date-sheet）。
  // 保存后只替换详情页的复诊卡，不重绘整页。
  var followUpSheetId = '';
  function medicalAddDays(date, days) {
    var parsed = Date.parse(date + 'T00:00:00Z');
    return Number.isFinite(parsed) ? new Date(parsed + days * 86400000).toISOString().slice(0, 10) : '';
  }
  function followUpSheetRow() {
    return (MP.state.medicalRecords || []).find(function (entry) { return entry.id === followUpSheetId; });
  }
  function syncFollowUpSheet() {
    var doc = global.document;
    var input = doc.getElementById('followUpSheetDate');
    var row = followUpSheetRow();
    var date = Utils.normalizeDateStr(input.value);
    var error = !date ? '请选择复诊日期' : row && row.visitDate && date < row.visitDate ? '复诊日期不能早于就诊日期' : '';
    input.setAttribute('aria-invalid', String(Boolean(error)));
    doc.getElementById('followUpSheetError').textContent = error;
    doc.querySelectorAll('#followUpSheetBackdrop [data-follow-up-offset]').forEach(function (button) {
      var active = Boolean(date) && date === medicalAddDays(today(), Number(button.dataset.followUpOffset));
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    doc.getElementById('followUpSheetSave').disabled = Boolean(error) || medicalBusy;
    return {date: date, error: error};
  }
  // 删除前的确认：用 App 的确认弹窗；没有弹窗的环境退回系统确认框
  function confirmDelete(title, message, onConfirm) {
    if (MP.UI && typeof MP.UI.openConfirm === 'function') MP.UI.openConfirm(title, message, '删除', onConfirm);
    else if (global.confirm(title + '\n' + message)) onConfirm();
  }
  function bindFollowUpSheet(backdrop) {
    if (backdrop.dataset.bound) return;
    backdrop.dataset.bound = 'true';
    var input = backdrop.querySelector('#followUpSheetDate');
    input.addEventListener('change', syncFollowUpSheet);
    input.addEventListener('input', syncFollowUpSheet);
    // 整行都能打开系统日期选择（同确认开封）
    backdrop.querySelector('.open-date-field').addEventListener('click', function (event) {
      if (event.target === input || typeof input.showPicker !== 'function') return;
      try { input.showPicker(); } catch (error) { input.focus(); }
    });
    backdrop.querySelector('.open-date-presets').addEventListener('click', function (event) {
      var button = event.target.closest('[data-follow-up-offset]');
      if (!button) return;
      input.value = medicalAddDays(today(), Number(button.dataset.followUpOffset));
      syncFollowUpSheet();
    });
    backdrop.querySelector('#followUpSheetCancel').addEventListener('click', function () { UI.closeFollowUpSheet(); });
    backdrop.querySelector('#followUpSheetSave').addEventListener('click', saveFollowUpSheet);
    if (MP.UI.bindSheetSwipeClose) MP.UI.bindSheetSwipeClose(backdrop.querySelector('.modal-sheet'), function () { UI.closeFollowUpSheet(); });
    backdrop.addEventListener('click', function (event) { if (event.target === backdrop) UI.closeFollowUpSheet(); });
  }
  function openFollowUpSheet(row) {
    var doc = global.document;
    var backdrop = doc.getElementById('followUpSheetBackdrop');
    if (!row || !backdrop || !MP.UI || typeof MP.UI.showModal !== 'function') return false;
    bindFollowUpSheet(backdrop);
    followUpSheetId = row.id;
    doc.getElementById('followUpSheetSubtitle').textContent = [row.title, row.visitDate].filter(Boolean).join(' · ');
    var input = doc.getElementById('followUpSheetDate');
    input.min = row.visitDate || '';
    input.value = medicalAddDays(today(), 7);
    doc.getElementById('followUpSheetRemind').checked = true;
    syncFollowUpSheet();
    MP.UI.showModal('followUpSheetBackdrop', 'followUpSheetSave');
    return true;
  }
  UI.closeFollowUpSheet = function () {
    followUpSheetId = '';
    if (MP.UI && typeof MP.UI.hideModal === 'function') MP.UI.hideModal('followUpSheetBackdrop');
  };
  function saveFollowUpSheet() {
    var result = syncFollowUpSheet();
    var doc = global.document;
    if (result.error) { doc.getElementById('followUpSheetDate').focus(); return; }
    var row = followUpSheetRow();
    if (!row || !medicalApi('save')) return;
    var saveButton = doc.getElementById('followUpSheetSave');
    medicalBusy = true;
    saveButton.disabled = true;
    saveButton.setAttribute('aria-busy', 'true');
    MP.Medical.save(Object.assign({}, row, {
      followUpDate: result.date, reminderDays: doc.getElementById('followUpSheetRemind').checked ? 1 : null, reminderCompleted: false
    }), {weightAction: 'keep'}, function (ok, error, saved) {
      medicalBusy = false;
      saveButton.removeAttribute('aria-busy');
      if (!ok) { MP.UI.showToast(error || '复诊未能保存。'); syncFollowUpSheet(); return; }
      UI.closeFollowUpSheet();
      var root = doc.getElementById('profileContent');
      var section = root && root.querySelector('.medical-detail-page [data-medical-card="followup"]');
      if (section && UI.getMode() === 'medical-detail' && saved && medicalId === saved.id) section.outerHTML = medicalFollowUpCard(saved);
      else UI.render();
      MP.UI.showToast('复诊已添加');
    });
  }

  // 就医详情：没填的字段不显示那一行，一个字段都没有的卡片不显示；就诊日期只在头卡出现一次
  function renderMedicalDetail(cat) {
    var row = medicalRecord(cat);
    if (!row) return medicalHeader('就医详情', 'medical-back-history') + '<p>记录不存在。</p></div>';
    var has = function (value) { return value != null && String(value).trim() !== ''; };
    var currency = row.currency;
    var money = function (value) { return Utils.formatCurrency(value, currency); };
    var total = medicalAmount(row.totalCost);
    var weight = medicalAmount(row.weightKg);
    var status = insuranceStatusOf(row.insuranceStatus);
    var pill = medicalPill;
    var card = medicalDetailCard;
    var detailRow = function (label, content, strong) {
      return '<div class="medical-row"><dt>' + esc(label) + '</dt><dd' + (strong ? ' class="is-strong"' : '') + '>' + content + '</dd></div>';
    };

    // 1. 头卡：类型 + 日期星期、就诊原因、医院、详细说明、体重 / 总费用小格
    var stats = [];
    if (weight !== null) stats.push('<div class="medical-hero-stat"><span>当天体重</span><strong>' + esc(weight) + '<small>kg</small></strong></div>');
    if (total !== null) stats.push('<div class="medical-hero-stat"><span>总费用</span><strong>' + esc(money(total)) + '</strong></div>');
    var hero = '<section class="medical-hero medical-detail-summary fm-card" aria-label="就诊概要"><span class="medical-hero-tape" aria-hidden="true"></span>' +
      '<div class="medical-hero-meta">' + (row.visitType ? pill(displayVisitType(row.visitType), 'accent', 'medical-hero-type') : '') +
      (row.visitDate ? '<time class="medical-hero-date" datetime="' + esc(row.visitDate) + '">' + esc(Utils.formatDateWeekday(row.visitDate)) + '</time>' : '') + '</div>' +
      '<h3 class="medical-hero-title">' + esc(row.title || '就医记录') + '</h3>' +
      (has(row.hospital) ? '<p class="medical-hero-clinic">' + lineIcon('hospital', 16) + '<span>' + esc(row.hospital) + '</span></p>' : '') +
      (has(row.reason) ? '<p class="medical-hero-desc">' + esc(row.reason) + '</p>' : '') +
      (stats.length ? '<div class="medical-hero-stats">' + stats.join('') + '</div>' : '') + '</section>';

    // 2. 检查与治疗：诊断（加粗）→ 检查（下跟结果）→ 治疗 → 处方；医嘱放卡片底部
    var examRows = [];
    if (has(row.diagnosis)) examRows.push(detailRow('诊断', esc(row.diagnosis), true));
    if (has(row.examItems) || has(row.examResults)) {
      examRows.push(detailRow('检查', (has(row.examItems) ? '<span>' + esc(row.examItems) + '</span>' : '') +
        (has(row.examResults) ? '<span class="medical-row-sub">结果：' + esc(row.examResults) + '</span>' : '')));
    }
    if (has(row.treatment)) examRows.push(detailRow('治疗', esc(row.treatment)));
    if (has(row.prescriptions)) examRows.push(detailRow('处方', esc(row.prescriptions)));
    var advice = has(row.advice) ? '<div class="medical-advice">' + lineIcon('clipboard', 16) +
      '<p><strong>医嘱</strong><span>' + esc(row.advice) + '</span></p></div>' : '';
    var exam = examRows.length || advice ? card('exam', '检查与治疗', 'heart',
      (examRows.length ? '<dl class="medical-rows">' + examRows.join('') + '</dl>' : '') + advice) : '';

    // 3. 费用与理赔
    var expenses = (row.expenses || []).filter(function (item) { return item && (has(item.name) || item.amount != null); });
    var feeBody = '';
    if (expenses.length) {
      var sum = expenses.reduce(function (result, item) { return result + (medicalAmount(item.amount) || 0); }, 0);
      feeBody += '<ul class="medical-expense-list">' + expenses.map(function (item) {
        return '<li><span>' + esc(item.name) + '</span><span>' + esc(money(item.amount)) + '</span></li>';
      }).join('') + '</ul><div class="medical-expense-total"><span>合计</span><strong>' +
        esc(money(total !== null ? total : Number(sum.toPrecision(15)))) + '</strong></div>' +
        (medicalMismatch(row.totalCost, row.expenses || []) ? '<p class="medical-expense-warning">费用明细合计与总费用不一致。</p>' : '');
    }
    if (status === '未申请') feeBody += '<p class="medical-claim-none">未申请理赔</p>';
    else {
      var resultParts = [];
      if (status === '已到账') {
        var paid = medicalAmount(row.paidAmount);
        var self = medicalSelfPaid(row);
        if (paid !== null) resultParts.push('赔付 ' + money(paid));
        if (self !== null) resultParts.push('自付 ' + money(self));
      }
      feeBody += '<div class="medical-claim">' + medicalClaimProgress(row, status) +
        (resultParts.length || has(row.claimNumber) ? '<div class="medical-claim-result"><span>' + esc(resultParts.join(' · ')) + '</span>' +
          (has(row.claimNumber) ? '<small>理赔编号 ' + esc(row.claimNumber) + '</small>' : '') + '</div>' : '') + '</div>';
    }
    var fee = expenses.length || total !== null || status !== '未申请'
      ? card('fee', '费用与理赔', 'coin', feeBody, pill(status, insurancePillTone[status] || 'neutral', 'medical-claim-pill')) : '';

    // 4. 照片与单据：一个网格，每行 4 张，按上传顺序
    var photoCount = Array.isArray(row.attachmentIds) ? row.attachmentIds.length : 0;
    var photos = photoCount ? card('photos', '照片与单据', 'camera',
      '<div class="medical-photo-grid" data-medical-attachment-list></div>' +
      '<p class="medical-note" data-medical-attachment-status>正在核验附件状态…</p>',
      '<span class="medical-card-count">' + photoCount + ' 张</span>') : '';

    var followUp = medicalFollowUpCard(row);

    return '<div class="profile-subpage medical-page medical-detail-page fm-page">' +
      formBackRow('medical-back-history', '返回档案') +
      formTitle('MEDICAL RECORD', '就医详情', (cat.name || '猫咪') + '的就医记录',
        '<button type="button" class="ios-btn page-hero-action page-hero-action--soft medical-detail-edit" data-action="medical-edit" aria-label="编辑就医记录">' +
        lineIcon('edit', 20) + '</button>') +
      '<div class="medical-detail-stack">' + hero + exam + fee + photos + followUp + '</div></div>';
  }

  function medicalApi(method) {
    if (medicalBusy) return false;
    if (!MP.Medical || typeof MP.Medical[method] !== 'function') {
      MP.UI.showToast('就医功能暂不可用，请稍后重试。');
      return false;
    }
    return true;
  }

  /* 体重同步确认：用共通确认弹窗（UI.openConfirm）；取消按钮 = 保留原体重记录，选择结果经 done 回调 */
  function medicalWeightAction(record, previous, done) {
    var question = null;
    var was = {label: '原来的体重', value: weightText(previous.weightKg) + ' kg'};
    var now = {label: '这次的体重', value: weightText(record.weightKg) + ' kg', accent: true};
    if (record.weightKg != null) {
      question = previous.weightRecordId
        ? {title: '同步关联的体重记录？', message: '选「保留原记录」只保存就医，不改体重记录。',
          ok: '同步更新', keep: '保留原记录', yes: 'sync', facts: previous.weightKg == null ? [now] : [was, now]}
        : {title: '同步到体重记录？', message: '之后可以在体重历史里查看。',
          ok: '同步体重', keep: '不同步', yes: 'sync', facts: [now, {label: '就医日期', value: record.date}]};
    } else if (previous.weightRecordId) {
      question = {title: '删除关联的体重记录？', message: '这次就医已不再填写体重。选「保留」会留下关联的体重记录。',
        ok: '同时删除', keep: '保留', yes: 'delete', danger: true, facts: previous.weightKg == null ? [] : [was]};
    }
    /* 只有体重值改了才询问；没改体重就直接保存，不同步 */
    var before = previous.weightKg == null ? null : Number(previous.weightKg);
    var after = record.weightKg == null ? null : Number(record.weightKg);
    if (!question || before === after) { done('keep'); return; }
    var settled = false;
    function finish(value) { if (settled) return; settled = true; done(value); }
    if (MP.UI && typeof MP.UI.openConfirm === 'function') {
      MP.UI.openConfirm(question.title, question.message, question.ok, function () { finish(question.yes); }, {
        confirmTone: question.danger ? undefined : 'accent', facts: question.facts, alternativeLabel: question.keep,
        onAlternative: function () { finish('keep'); }, onCancel: function () { finish('keep'); }
      });
      return;
    }
    finish(global.confirm(question.title + ' ' + question.message) ? question.yes : 'keep');
  }

  function changeMedicalStatus(id, field, value) {
    var row = UI.medicalRows(UI.currentCat()).find(function (entry) { return entry.id === id; });
    if (!row) { UI.render(); return; }
    var method = row.weightRecordId ? 'save' : 'changeStatus';
    if (!medicalApi(method)) { UI.render(); return; }
    var patch = {};
    patch[field] = value;
    var updated = Object.assign({}, row, patch);
    var run = function (weightAction) {
      medicalBusy = true;
      var callback = function (ok, error) {
        medicalBusy = false;
        if (!ok) MP.UI.showToast(error || '状态更新失败。');
        UI.render();
      };
      if (method === 'save') MP.Medical.save(updated, {weightAction: weightAction}, callback);
      else MP.Medical.changeStatus(id, patch, callback);
    };
    if (row.weightRecordId) medicalWeightAction(updated, row, run); else run('keep');
  }

  function handleMedicalAction(action, button, root, skipGuard) {
    var cat = UI.currentCat();
    if (!cat || medicalBusy) return;
    if (UI.getMode() === 'medical-edit' && (action === 'medical-back-history' || action === 'medical-back-detail')) {
      if (medicalAttachmentPending) { MP.UI.showToast('附件正在处理，请稍候。'); return; }
      var form = root.querySelector('#medicalForm');
      var attachmentsChanged = medicalAttachmentDraft &&
        JSON.stringify(medicalAttachmentDraft.attachmentIds) !== JSON.stringify(medicalAttachmentDraft.initialIds);
      if (!skipGuard && form && (attachmentsChanged || medicalInitialSnapshot !== JSON.stringify(Array.from(new FormData(form).entries())))) {
        confirmDiscard('刚才改的内容不会保存', function () { handleMedicalAction(action, button, root, true); },
          {title: '放弃修改？', discardLabel: '放弃'});
        return;
      }
      discardMedicalAttachmentDraft();
    }
    if (action === 'medical-photo-view') {
      openMedicalPhoto(Number(button.dataset.index));
      return;
    }
    if (action === 'medical-filter-toggle') {
      medicalFiltersOpen = !medicalFiltersOpen;
      var panel = root.querySelector('#medicalFilterPanel');
      panel.hidden = !medicalFiltersOpen;
      button.setAttribute('aria-expanded', String(medicalFiltersOpen));
      return;
    } else if (action === 'medical-filter-choice') {
      medicalFilter[button.dataset.filter] = button.dataset.value;
      UI.render();
      return;
    } else if (action === 'medical-filter-reset') {
      medicalFilter.year = '';
      medicalFilter.type = '';
      medicalFilter.status = '';
      UI.render();
      return;
    } else if (action === 'medical-filter-close') {
      medicalFiltersOpen = false;
      UI.render();
      return;
    }
    if (action === 'medical-home') UI.setMode('home');
    else if (action === 'medical-history' || action === 'medical-back-history') UI.setMode('medical-history');
    else if (action === 'medical-back-detail') UI.setMode('medical-detail');
    else if (action === 'medical-add') {
      medicalId = ''; medicalDraftSource = {}; openMedicalAttachmentDraft(medicalDraftSource); UI.setMode('medical-edit');
    }
    else if (action === 'medical-detail') { medicalId = button.dataset.id; UI.setMode('medical-detail'); }
    else if (action === 'medical-edit') {
      var source = medicalRecord(cat);
      if (!source) return;
      medicalDraftSource = global.structuredClone(source);
      openMedicalAttachmentDraft(medicalDraftSource);
      medicalEditAnchor = button.dataset.anchor || '';
      UI.setMode('medical-edit');
    }
    else if (action === 'medical-attachment-remove') {
      if (medicalAttachmentPending || !medicalAttachmentDraft) return;
      var removeAttachmentId = button.dataset.id;
      var removeAttachment = function () {
        if (!medicalAttachmentDraft) return;
        var attachmentId = removeAttachmentId;
        if (medicalAttachmentStaged.has(attachmentId)) {
          MP.Storage.attachments.discardStage(attachmentId);
          medicalAttachmentStaged.delete(attachmentId);
        }
        medicalAttachmentDraft.attachmentIds = medicalAttachmentDraft.attachmentIds.filter(function (id) {
          return id !== attachmentId;
        });
        medicalAttachmentDraft.groups = medicalAttachmentDraft.groups.filter(function (entry) {
          return entry.attachmentIds[0] !== attachmentId;
        });
        renderMedicalAttachments(root, medicalDraftSource || {}, true);
      };
      if (MP.UI && typeof MP.UI.openConfirm === 'function') {
        MP.UI.openConfirm('移除这张照片？', '点「保存就医」后才会真正移除。', '移除', removeAttachment, {confirmTone: 'accent'});
      } else if (global.confirm('移除这张照片吗？保存后生效。')) removeAttachment();
      return;
    }
    else if (action === 'medical-reveal') {
      var optional = root.querySelector('[data-medical-optional="' + button.dataset.field + '"]');
      if (!optional) return;
      optional.hidden = false;
      button.hidden = true;
      var textarea = optional.querySelector('textarea');
      resizeMedicalTextarea(textarea);
      textarea.focus();
      return;
    }
    else if (action === 'medical-expense-add') {
      var expenseForm = root.querySelector('#medicalForm');
      root.querySelector('#medicalExpenses').insertAdjacentHTML('beforeend',
        medicalExpense({}, expenseForm.elements.namedItem('currency').value));
      updateMedicalExpenseTotal(expenseForm, true);
      updateMedicalGroupCounts(expenseForm);
      return;
    } else if (action === 'medical-expense-remove') {
      button.closest('.medical-expense').remove();
      updateMedicalExpenseTotal(root.querySelector('#medicalForm'), true);
      updateMedicalGroupCounts(root.querySelector('#medicalForm'));
      return;
    } else if (action === 'medical-follow-up-add') {
      // 优先弹出底部面板；没有面板的环境退回编辑页并定位到复诊卡
      if (!openFollowUpSheet(medicalRecord(cat))) {
        handleMedicalAction('medical-edit', {dataset: {anchor: 'followup'}}, root, skipGuard);
      }
      return;
    } else if (action === 'medical-complete') {
      changeMedicalStatus(button.dataset.id, 'reminderCompleted', true);
      return;
    } else if (action === 'medical-delete') {
      // 删除入口在编辑页底部（保存按钮上方），保留二次确认
      var row = medicalRecord(cat);
      if (!row || !medicalApi('remove')) return;
      var deleteMessage = '照片和单据会一起删除（附件仅解除引用，不保证释放空间）。关联体重可选择同时删除或保留。建议删除前导出备份，此操作不可撤销。';
      var proceed = function () {
        if (!row.weightRecordId) { removeRow(false); return; }
        medicalWeightAction({weightKg: null}, row, function (action) { removeRow(action === 'delete'); });
      };
      var removeRow = function (deleteWeight) {
        medicalBusy = true;
        MP.Medical.remove(row.id, {deleteWeight: deleteWeight}, function (ok, error) {
          medicalBusy = false;
          if (!ok) { MP.UI.showToast(error || '删除失败。'); return; }
          discardMedicalAttachmentDraft();
          medicalDraftSource = null;
          medicalId = '';
          UI.setMode('medical-history');
          UI.render();
          MP.UI.showToast('就医记录已删除');
        });
      };
      confirmDelete('删除这条就医记录？', deleteMessage, proceed);
      return;
    } else return;
    UI.render();
  }

  function submitMedical(form) {
    if (!medicalApi('save')) return;
    if (medicalAttachmentPending) { MP.UI.showToast('附件正在处理，请稍候。'); return; }
    var cat = UI.currentCat();
    if (!cat) return;
    var previous = medicalDraftSource || {};
    var values = new FormData(form);
    var record = Object.assign({}, previous, {catId: cat.id});
    ['visitDate', 'visitType', 'title', 'hospital', 'reason', 'examItems', 'examResults', 'diagnosis', 'treatment',
      'prescriptions', 'advice', 'currency', 'insuranceStatus', 'claimDate', 'claimNumber', 'paidDate', 'followUpDate',
      'recoveryStatus', 'notes'].forEach(function (field) { record[field] = String(values.get(field) || '').trim(); });
    var number = function (value) {
      var text = String(value == null ? '' : value).trim();
      if (!text) return null;
      var parsed = Utils.parseAmount(text);
      return parsed === null ? NaN : parsed;
    };
    ['weightKg', 'totalCost', 'paidAmount'].forEach(function (field) { record[field] = number(values.get(field)); });
    record.insuranceStatus = insuranceStatusOf(record.insuranceStatus);
    record.expenses = Array.from(form.querySelectorAll('.medical-expense')).map(function (item) {
      var name = item.querySelector('[name="expenseName"]').value.trim();
      return {name: name, amount: number(item.querySelector('[name="expenseAmount"]').value)};
    }).filter(function (item) { return item.name || item.amount != null; });
    record.reminderDays = !record.followUpDate || values.get('reminderDays') === '' ? null : Number(values.get('reminderDays'));
    record.reminderCompleted = values.has('reminderCompleted');
    record.attachmentIds = Array.isArray(previous.attachmentIds) ? previous.attachmentIds.slice() : [];
    if (!previous.id) record.insurancePercentSnapshot = cat.insurancePercent == null ? null : Number(cat.insurancePercent);
    if (typeof MP.Medical.validate === 'function') {
      var validationError = MP.Medical.validate(record);
      if (validationError) { MP.UI.showToast(validationError); return; }
    }
    medicalWeightAction(record, previous, function (weightAction) {
    medicalBusy = true;
    MP.Medical.save(record, {
      weightAction: weightAction, attachmentIds: medicalAttachmentDraft.attachmentIds,
      attachmentGroups: medicalAttachmentDraft.groups
    }, function (ok, error, saved) {
      medicalBusy = false;
      if (!ok) {
        MP.UI.showToast((error || '就医记录保存失败。') +
          ' 可能是设备空间不足或存储不可用；表单和暂存照片仍保留，请检查后重试。');
        return;
      }
      medicalAttachmentStaged.clear();
      medicalAttachmentDraft = null;
      revokeMedicalAttachmentUrls();
      medicalId = saved && saved.id || record.id || '';
      UI.setMode(medicalId ? 'medical-detail' : 'medical-history');
      UI.render();
      MP.UI.showToast('就医记录已保存');
    });
    });
  }

  /* 新代码准备好 #profileContent 后调用 */
  UI.renderMedical = function () {
    var root = document.getElementById('profileContent');
    var cat = UI.currentCat();
    var mode = UI.getMode();
    if (mode === 'medical-edit' && root.querySelector('#medicalForm')) return; // 正在填写，不重画
    UI.leaveMedical();
    if (mode === 'medical-history') root.innerHTML = renderMedicalHistory(cat);
    else if (mode === 'medical-detail') root.innerHTML = renderMedicalDetail(cat);
    else root.innerHTML = renderMedicalEditor(cat);
    if (mode === 'medical-edit') {
      var medicalForm = root.querySelector('#medicalForm');
      medicalInitialSnapshot = JSON.stringify(Array.from(new FormData(medicalForm).entries()));
      updateMedicalExpenseTotal(medicalForm, false);
      syncMedicalForm(medicalForm);
      updateMedicalClaimWarning(medicalForm);
      medicalForm.querySelectorAll('textarea').forEach(resizeMedicalTextarea);
      renderMedicalAttachments(root, medicalDraftSource || {}, true);
    }
    if (mode === 'medical-detail') renderMedicalAttachments(root, medicalRecord(cat), false);
    var attachmentStatus = root.querySelector('[data-medical-attachment-status]');
    if (attachmentStatus) {
      var generation = renderGeneration;
      var recordId = medicalId;
      if (!MP.Storage || typeof MP.Storage.getUnrestoredMedicalAttachments !== 'function') {
        attachmentStatus.textContent = '附件状态无法核验。';
      } else {
        MP.Storage.getUnrestoredMedicalAttachments().then(function (entries) {
          if (generation !== renderGeneration) return;
          var count = entries.filter(function (entry) { return entry.recordId === recordId; }).length;
          attachmentStatus.hidden = !count;
          if (count) attachmentStatus.textContent = '附件未恢复：' + count + ' 个，请从完整备份恢复。';
        }, function () {
          if (generation === renderGeneration) attachmentStatus.textContent = '附件状态无法核验。';
        });
      }
    }
    mountMedicalShell(root, mode);
    if (mode === 'medical-edit' && medicalEditAnchor) {
      var anchorTarget = root.querySelector('[data-medical-group="' + medicalEditAnchor + '"]');
      medicalEditAnchor = '';
      if (anchorTarget) {
        anchorTarget.open = true;
        if (typeof anchorTarget.scrollIntoView === 'function') {
          // 等这一轮渲染和页面切换的滚动复位结束后再滚过去；同一轮里发起的平滑滚动会被浏览器丢掉
          var reduce = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
          var scrollToAnchor = function () {
            if (anchorTarget.isConnected) anchorTarget.scrollIntoView({block: 'start', behavior: reduce ? 'auto' : 'smooth'});
          };
          if (typeof global.setTimeout === 'function') global.setTimeout(scrollToAnchor, 50); else scrollToAnchor();
        }
      }
    }
  };

  UI.leaveMedical = function () {
    renderGeneration++;
    medicalAttachmentGeneration++;
    revokeMedicalAttachmentUrls();
    if (floatObserver) { floatObserver.disconnect(); floatObserver = null; }
  };

  /* 整页表单：悬浮返回按钮（吊牌卡滚出后淡入）、页面路由（pushState / 系统返回 / 恢复滚动）、弹窗滚动分隔线；复用 modal.js 的共通实现（DESIGN-SYSTEM.md §22） */
  var floatObserver = null;
  var popStay = null;
  function mountMedicalShell(root, mode) {
    if (!MP.UI || typeof MP.UI.mountFormFloatBack !== 'function') return;
    MP.UI.syncNoteFields(root);
    if (mode === 'medical-history') { MP.UI.leavePage(); return; }
    var tag = root.querySelector('.form-hang-tag, .medical-hero');
    var back = root.querySelector('.form-page-bar [data-action]');
    if (!tag || !back) return;
    MP.UI.enterPage('profile', function (ctl) {
      popStay = ctl.stay;
      var current = root.querySelector('.form-page-bar [data-action]');
      if (current) current.click();
      popStay = null;
    });
    if (mode === 'medical-detail') return; /* 详情页只保留页内「‹ 返回档案」，不要悬浮圆形返回 */
    var float = document.createElement('button');
    float.type = 'button';
    float.className = 'form-float-back';
    float.setAttribute('aria-label', back.getAttribute('aria-label') || '返回');
    float.setAttribute('aria-hidden', 'true');
    float.tabIndex = -1;
    float.innerHTML = lineIcon('chevron-left', 20);
    root.appendChild(float);
    floatObserver = MP.UI.mountFormFloatBack({
      button: float, tag: tag, anchor: back,
      onBack: function () { var current = root.querySelector('.form-page-bar [data-action]'); if (current) current.click(); }
    });
  }

  UI.bindEvents = function () {
    var section = document.getElementById('viewProfile');
    if (section.dataset.bound) return;
    section.dataset.bound = 'true';
    /* 监听放在整个档案页上，因为 #profileContent 会随页面更换；只处理就医页面里的操作 */
    function listen(type, handler, capture) {
      section.addEventListener(type, function (event) {
        var root = section.querySelector('#profileContent');
        if (UI.getMode().indexOf('medical-') === 0 && root.contains(event.target)) handler(event, root);
      }, capture);
    }
    var photoBackdrop = document.getElementById('medicalPhotoBackdrop');
    if (photoBackdrop) {
      photoBackdrop.addEventListener('click', function (event) {
        if (event.target.closest('#medicalPhotoPrev')) { UI.stepMedicalPhoto(-1); return; }
        if (event.target.closest('#medicalPhotoNext')) { UI.stepMedicalPhoto(1); return; }
        if (event.target === photoBackdrop || event.target.closest('#closeMedicalPhotoBtn')) UI.closeMedicalPhoto();
      });
      // 左右滑动切换照片
      var swipeStart = null;
      photoBackdrop.addEventListener('touchstart', function (event) {
        var touch = event.touches && event.touches[0];
        swipeStart = touch && event.touches.length === 1 ? {x: touch.clientX, y: touch.clientY} : null;
      }, {passive: true});
      photoBackdrop.addEventListener('touchend', function (event) {
        var touch = event.changedTouches && event.changedTouches[0];
        if (!swipeStart || !touch) return;
        var dx = touch.clientX - swipeStart.x;
        var dy = touch.clientY - swipeStart.y;
        swipeStart = null;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) UI.stepMedicalPhoto(dx < 0 ? 1 : -1);
      });
      photoBackdrop.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowLeft') { event.preventDefault(); UI.stepMedicalPhoto(-1); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); UI.stepMedicalPhoto(1); }
      });
    }
    // 金额输入框：聚焦时去掉千分位方便修改，失焦后自动加千分位
    listen('focusin', function (event) {
      if (!event.target.matches('#medicalForm [data-medical-money]') || event.target.readOnly) return;
      var raw = String(event.target.value || '').replace(/,/g, '');
      if (raw !== event.target.value) event.target.value = raw;
    });
    listen('focusout', function (event) {
      if (!event.target.matches('#medicalForm [data-medical-money]')) return;
      var formatted = Utils.formatCurrency(event.target.value, '', {plain: true});
      if (formatted && formatted !== event.target.value) event.target.value = formatted;
    });
    listen('click', function (event, root) {
      var button = event.target.closest('[data-action]');
      if (!button) return;
      if (button.dataset.action === 'medical-photo-view') event.preventDefault();
      handleMedicalAction(button.dataset.action, button, root);
    });
    listen('keydown', function (event, root) {
      var back = event.key === 'Escape' && root.querySelector('#medicalForm') && root.querySelector('.form-page-bar [data-action]');
      if (!back) return;
      event.preventDefault();
      back.click();
    });
    listen('invalid', function (event) {
      if (!event.target.matches('#medicalForm [required]')) return;
      event.preventDefault();
      var group = event.target.closest('details');
      if (group) group.open = true;
      var error = event.target.closest('.medical-field').querySelector('.medical-field-error');
      error.textContent = event.target.validity.valueMissing ? '请填写' + ({
        visitDate: '就诊日期', visitType: '就诊类型', title: '标题'
      }[event.target.name] || '必填项') : event.target.validationMessage;
      error.hidden = false;
      event.target.setAttribute('aria-invalid', 'true');
      event.target.setAttribute('aria-describedby', error.id);
      var first = Array.from(event.target.form.elements).find(function (control) {
        return control.willValidate && !control.validity.valid;
      });
      if (first === event.target) {
        if (typeof event.target.scrollIntoView === 'function') event.target.scrollIntoView({block: 'center', behavior: 'smooth'});
        event.target.focus({preventScroll: true});
      }
    }, true);
    listen('toggle', function (event) {
      if (event.target.matches('#medicalForm details') && event.target.open) {
        event.target.querySelectorAll('textarea').forEach(resizeMedicalTextarea);
      }
    }, true);
    listen('input', function (event, root) {
      if (event.target.matches('[data-medical-filter="keyword"]')) {
        if (!event.isComposing) updateMedicalSearch(event.target, root);
        return;
      }
      if (event.target.matches('#medicalForm [required]') && event.target.validity.valid) {
        var error = event.target.closest('.medical-field').querySelector('.medical-field-error');
        error.hidden = true;
        event.target.removeAttribute('aria-invalid');
        event.target.removeAttribute('aria-describedby');
      }
      if (event.target.matches('#medicalForm [name="expenseAmount"]')) updateMedicalExpenseTotal(event.target.form, true);
      else if (event.target.matches('#medicalForm [name="totalCost"]')) updateMedicalMismatch(event.target.form);
      if (event.target.matches('.profile-date-control input[type="date"]')) {
        syncProfileDateControl(event.target);
      }
      if (event.target.matches('#medicalForm textarea')) resizeMedicalTextarea(event.target);
    });
    ['input', 'change'].forEach(function (type) {
      listen(type, function (event) {
        var form = event.target.form;
        if (form && form.id === 'medicalForm') {
          syncMedicalForm(form);
          updateMedicalClaimWarning(form);
        }
      });
    });
    listen('compositionend', function (event, root) {
      if (event.target.matches('[data-medical-filter="keyword"]')) updateMedicalSearch(event.target, root);
    });
    listen('change', function (event, root) {
      if (event.target.matches('#medicalForm [data-medical-file]')) {
        if (medicalBusy || medicalAttachmentPending || !MP.MedicalAttachments) {
          event.target.value = '';
          MP.UI.showToast(medicalBusy ? '就医记录正在保存，请稍候。' :
            medicalAttachmentPending ? '照片正在处理，请稍候。' : '照片功能暂不可用。');
        } else addMedicalAttachments(root, event.target);
        return;
      }
      if (event.target.matches('#medicalForm [required]') && event.target.validity.valid) {
        event.target.closest('.medical-field').querySelector('.medical-field-error').hidden = true;
        event.target.removeAttribute('aria-invalid');
        event.target.removeAttribute('aria-describedby');
      }
      if (event.target.matches('[data-medical-filter]')) {
        // Typing already re-rendered via input; a trailing change from the replaced input must not render again.
        if (medicalFilter[event.target.dataset.medicalFilter] === event.target.value) return;
        medicalFilter[event.target.dataset.medicalFilter] = event.target.value;
        UI.render();
        return;
      }
      if (event.target.matches('[data-medical-status]')) {
        changeMedicalStatus(event.target.dataset.id, event.target.dataset.medicalStatus, event.target.value);
        return;
      }
      if (event.target.matches('.profile-date-control input[type="date"]')) {
        syncProfileDateControl(event.target);
      }
    });
    listen('submit', function (event) {
      event.preventDefault();
      if (event.target.id === 'medicalForm') submitMedical(event.target);
    });
  };

  /* 从首页的就医卡进来 */
  UI.openMedical = function (action, id) {
    handleMedicalAction(action, {dataset: {id: id || ''}}, document.getElementById('profileContent'));
  };
})(typeof window !== 'undefined' ? window : globalThis);
