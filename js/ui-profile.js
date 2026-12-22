/* Cat Profile, Weight History, Growth Chart and Passport Views */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var UI = MP.CatProfileUI = {};
  var Core = MP.CatProfile;
  var Utils = MP.Utils;
  var mode = 'home';
  var renderedMode = '';
  var editingCatId = '';
  var editingWeightId = '';
  var activeCatId = '';
  var range = 'all';
  var selectedProfileTheme = 'fridge';
  var themeMenuOpen = false;
  var themeChoicesOpen = false;
  var growthPassportPage = 0;
  var passportTurnState = null;
  var passportTurnSequence = 0;
  var passportStampLayouts = new Map();
  var PASSPORT_STAMPS_PER_PAGE = 5;
  var PASSPORT_STAMP_REFERENCE_AREA = 112 * 79;
  var weightInitialSnapshot = '';
  var editorDraft = null;
  var editorInitialSnapshot = null;
  var editorInitialPhotoId = '';
  var stagedPhotoId = '';
  var stagedPhotoUrl = '';
  var photoSelectionPending = false;
  var removedPhotoIds = [];
  var insuranceStaged = [];
  var editorSession = 0;
  var INSURANCE_PHOTO_LIMIT = 10;
  var photoCache = new Map();
  var photoLoads = new Set();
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
  function cats() { return MP.state.cats || []; }
  function currentCat() {
    return cats().find(function (cat) { return cat.id === activeCatId; }) || cats()[0] || null;
  }
  function theme() {
    return selectedProfileTheme;
  }
  function icon(name, size) { return Utils.uiIcon(name, size || 18); }
  var PAW_SHAPE = '<ellipse cx="6.8" cy="8" rx="2" ry="2.7" transform="rotate(-25 6.8 8)"/><ellipse cx="12" cy="5.7" rx="2" ry="2.7"/><ellipse cx="17.2" cy="8" rx="2" ry="2.7" transform="rotate(25 17.2 8)"/><path d="M12 10.5c-2.9 0-3.2 2.1-5.3 3.8-2.1 1.8-1.3 5.2 1.5 5.2 1.4 0 2.2-.6 3.8-.6s2.4.6 3.8.6c2.8 0 3.6-3.4 1.5-5.2-2.1-1.7-2.4-3.8-5.3-3.8Z"/>';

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

  var editorFields = [
    'name', 'breed', 'sex', 'coatColor', 'birthDate', 'arrivalDate', 'sterilized',
    'sterilizationDate', 'chipNumber', 'allergies', 'insuranceCompany',
    'insurancePercent', 'insuranceContractNumber', 'insuranceProduct', 'insuranceStartDate', 'insuranceEndDate', 'notes'
  ];

  function profileSnapshot(source) {
    return editorFields.map(function (field) {
      var value = source[field];
      if (field === 'sterilized') {
        return value === true || value === 'true' ? 'true' :
          value === false || value === 'false' ? 'false' : '';
      }
      return value == null ? '' : String(value);
    });
  }

  function formSnapshot(form) {
    var values = {};
    editorFields.forEach(function (field) {
      var control = form.elements.namedItem(field);
      values[field] = control ? control.value : '';
    });
    return profileSnapshot(values);
  }

  function editorHasUnsavedChanges() {
    var form = document.getElementById('catProfileForm');
    return photoSelectionPending || Boolean(stagedPhotoId) || insuranceStaged.length > 0 || removedPhotoIds.length > 0 ||
      Boolean(editorDraft && (editorDraft.photoAttachmentId || '') !== editorInitialPhotoId) ||
      Boolean(form && editorInitialSnapshot &&
        JSON.stringify(formSnapshot(form)) !== JSON.stringify(editorInitialSnapshot));
  }

  function disclosureCountText(count) { return count ? '已填 ' + count + ' 项' : '未填写'; }

  function editorDisclosureSummary(title, iconMarkup, summary, hint) {
    return '<summary class="profile-editor-disclosure-summary"><span class="profile-editor-summary-title">' +
      '<span class="fm-gic">' + iconMarkup + '</span><span class="disclosure-copy"><span>' + esc(title) + '</span>' +
      (hint ? '<small class="disclosure-hint">' + esc(hint) + '</small>' : '') + '</span></span><span class="profile-editor-summary-end">' +
      '<small class="disclosure-pill" data-profile-summary>' + esc(summary || '未填写') + '</small>' +
      '<span class="profile-editor-summary-arrow">' +
      icon('chevron-right', 18) + '</span></span></summary>';
  }

  function syncEditorDisclosureSummaries(form) {
    if (!form) return;
    [
      ['.profile-more-editor', [['chipNumber', '芯片号'], ['allergies', '过敏'], ['notes', '备注']]],
      ['.profile-insurance-editor', [
        ['insuranceCompany', '保险公司'], ['insurancePercent', '赔付比例'], ['insuranceContractNumber', '证券编号'],
        ['insuranceProduct', '产品'], ['insuranceStartDate', '开始日'], ['insuranceEndDate', '结束日']
      ]]
    ].forEach(function (group) {
      var summary = form.querySelector(group[0] + ' [data-profile-summary]');
      if (!summary) return;
      var count = group[1].filter(function (entry) {
        var field = form.elements.namedItem(entry[0]);
        return field && String(field.value).trim() !== '';
      }).length;
      summary.textContent = disclosureCountText(count);
      summary.hidden = false;
    });
  }

  function syncProfileNameControls(form) {
    if (!form) return;
    var name = form.elements.namedItem('name');
    var saveButton = form.querySelector('.profile-save-button');
    if (!name || !saveButton) return;
    saveButton.disabled = !editingCatId && !name.value.trim();
    var caption = form.querySelector('[data-profile-name-caption]');
    if (caption) caption.textContent = name.value.trim() ? name.value : '给它起个名字';
  }

  function showProfileNameError(input) {
    var error = document.getElementById('profileNameError');
    if (error) {
      error.hidden = false;
      input.setAttribute('aria-describedby', error.id);
    }
    input.setAttribute('aria-invalid', 'true');
    if (typeof input.scrollIntoView === 'function') {
      input.scrollIntoView({block: 'center', behavior: 'smooth'});
    }
    input.focus({preventScroll: true});
  }

  function profileSegment(name, label, value, options) {
    var selected = value == null ? '' : String(value);
    return '<div class="profile-field"><span id="profile-' + name + '-label">' + label + '</span>' +
      '<select class="visually-hidden" name="' + name + '" tabindex="-1" aria-hidden="true">' +
      '<option value=""' + (selected === '' ? ' selected' : '') + '>未填写</option>' +
      options.map(function (item) {
        return '<option value="' + item[0] + '"' + (selected === item[0] ? ' selected' : '') + '>' + item[1] + '</option>';
      }).join('') + '</select><div class="compact-segment" role="group" aria-labelledby="profile-' + name + '-label">' +
      options.filter(function (item) { return item[2] !== false; }).map(function (item) {
        return '<button type="button" data-action="profile-segment" data-field="' + name + '" data-value="' +
          item[0] + '" aria-pressed="' + (selected === item[0] ? 'true' : 'false') + '">' + item[1] + '</button>';
      }).join('') + '</div></div>';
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

  function insurancePhotoTiles(source) {
    var kept = (Array.isArray(source.insuranceAttachmentIds) ? source.insuranceAttachmentIds : []).filter(function (id) {
      return !removedPhotoIds.includes(id);
    });
    var tile = function (id, url, staged) {
      return '<div class="insurance-photo-tile" data-insurance-photo="' + esc(id) + '">' +
        (url ? '<img src="' + esc(url) + '" alt="保险证 / 合同照片">' : '<span class="insurance-photo-loading" aria-hidden="true"></span>') +
        '<button type="button" class="insurance-photo-remove" data-action="insurance-photo-remove" data-id="' + esc(id) +
        '" data-staged="' + (staged ? 'true' : 'false') + '" aria-label="移除这张照片">' + lineIcon('close', 12) + '</button></div>';
    };
    var tiles = kept.map(function (id) {
      if (!photoCache.has(id)) loadPhoto(id);
      return tile(id, photoCache.get(id), false);
    }).concat(insuranceStaged.map(function (entry) { return tile(entry.id, entry.url, true); }));
    var full = tiles.length >= INSURANCE_PHOTO_LIMIT;
    return '<div class="profile-field profile-field--full insurance-photos"><span>保险证 / 合同照片</span>' +
      '<div class="insurance-photo-row">' + tiles.join('') +
      (full ? '' : '<button type="button" class="insurance-photo-add" data-action="insurance-photo-select">' +
        '<span aria-hidden="true">+</span><span>添加照片</span></button>') + '</div>' +
      '<input id="insurancePhotoInput" type="file" accept="image/*" multiple class="visually-hidden" tabindex="-1" aria-hidden="true">' +
      '<small>补偿对象、年度限额、不担保信息等细节，拍照或截图保存就好。</small></div>';
  }

  function profileDateField(name, label, value, hidden, unrestricted) {
    return '<label class="profile-field profile-field--date' + (hidden ? ' hidden-view' : '') + '"' +
      (name === 'sterilizationDate' ? ' id="sterilizationDateField"' : '') + '><span>' + label +
      '</span>' + profileDateControl(name, value, false, unrestricted) + '</label>';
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

  function themeThumb(kind) {
    if (kind === 'passport') {
      return '<svg viewBox="0 0 100 58" aria-hidden="true"><rect width="100" height="58" rx="8" fill="#FFF8EA"/>' +
        '<rect x="10" y="7" width="38" height="4" rx="2" fill="#D9CBB8"/><rect x="74" y="6" width="16" height="6" rx="3" fill="#FBE3CC"/>' +
        '<path d="M10 16H90" stroke="#EBCFAE" stroke-width="1.2" stroke-dasharray="3 2.5"/>' +
        '<rect x="10" y="21" width="26" height="28" rx="3" fill="#EADBC6"/><rect x="42" y="23" width="30" height="4" rx="2" fill="#E3D3BC"/>' +
        '<rect x="42" y="31" width="44" height="4" rx="2" fill="#EFE2CF"/><rect x="42" y="39" width="36" height="4" rx="2" fill="#EFE2CF"/>' +
        '<circle cx="82" cy="45" r="7" fill="none" stroke="#6F97C2" stroke-width="1.8"/><circle cx="82" cy="45" r="3.4" fill="none" stroke="#6F97C2" stroke-width="1"/></svg>';
    }
    return '<svg viewBox="0 0 100 58" aria-hidden="true"><defs><pattern id="ptm-dots" width="8" height="8" patternUnits="userSpaceOnUse">' +
      '<circle cx="2" cy="2" r=".9" fill="#F0D6B6"/></pattern></defs><rect width="100" height="58" rx="8" fill="#FDF5EA"/>' +
      '<rect width="100" height="58" rx="8" fill="url(#ptm-dots)"/><g transform="rotate(-6 30 30)"><rect x="12" y="10" width="34" height="38" rx="3" fill="#FFFFFF"/>' +
      '<rect x="16" y="14" width="26" height="22" rx="2" fill="#F3E6D6"/></g><rect x="56" y="10" width="28" height="16" rx="2" fill="#FBF0BF" transform="rotate(3 70 18)"/>' +
      '<rect x="60" y="32" width="26" height="14" rx="2" fill="#BFD8EC" transform="rotate(-3 73 39)"/><circle cx="50" cy="12" r="5" fill="#CFC2E8"/></svg>';
  }

  function themeMenu() {
    if (!themeMenuOpen) return '';
    return '<div class="profile-menu-scrim" aria-hidden="true"></div>' +
      '<div class="profile-theme-menu" role="menu" aria-label="档案选项"><span class="ptm-arrow" aria-hidden="true"></span>' +
      '<button type="button" role="menuitem" class="ptm-edit" data-action="profile-edit">' +
      '<span class="ptm-edit-icon" aria-hidden="true">' + lineIcon('edit', 18) + '</span>' +
      '<span class="ptm-edit-text"><strong>编辑资料</strong><small>名字、生日、照片</small></span>' +
      icon('chevron-right', 16) + '</button><div class="ptm-sep" aria-hidden="true"></div>' +
      '<p class="ptm-label">页面主题</p>' +
      '<div class="profile-theme-options" role="group" aria-label="选择档案主题">' +
      [['fridge', '冰箱贴'], ['passport', '护照']].map(function (item) {
        var active = theme() === item[0];
        return '<button type="button" class="ptm-card' + (active ? ' active' : '') + '" data-action="profile-theme" data-theme="' + item[0] +
          '" aria-pressed="' + active + '"><span class="ptm-thumb">' + themeThumb(item[0]) +
          (active ? '<span class="ptm-check" aria-hidden="true">✓</span>' : '') + '</span><span class="ptm-name">' + item[1] + '</span></button>';
      }).join('') + '</div></div>';
  }

  function homeHeader(cat) {
    var age = cat.birthDate ? Core.ageAt(cat.birthDate, today()) : null;
    var ageText = age ? age.years + '岁' + age.months + '个月' : '年龄待补充';
    return '<div class="profile-home-header-wrap"><header class="profile-home-heading page-hero-header hang-tag">' +
      '<div class="profile-home-heading-title page-hero-copy"><h3 class="page-title">猫咪档案</h3>' +
      '<p class="daily-support">' + esc(cat.name) + ' · ' + ageText + '</p></div>' +
      '<span class="page-hero-cat" aria-hidden="true"><svg viewBox="0 0 100 70" xmlns="http://www.w3.org/2000/svg">' +
      '<use href="#header-cat-face"/><path d="M37 57h26v12H37z" fill="#F9E5CA" stroke="#C99569" stroke-width="1.3"/>' +
      '<path d="M42 61h16m-16 4h11" stroke="#C99569" stroke-width="1.2" stroke-linecap="round"/><use href="#header-cat-paws"/></svg></span>' +
      '<div class="profile-home-actions">' +
      '<button type="button" class="profile-menu-trigger" data-action="profile-menu" aria-label="更多选项" aria-expanded="' +
      themeMenuOpen + '">⋯</button>' +
      '</div></header>' + themeMenu() + '</div>';
  }

  function profilePhoto(cat, editing) {
    var id = editing && editorDraft ? editorDraft.photoAttachmentId : cat && cat.photoAttachmentId;
    if (editing && stagedPhotoUrl) return '<img src="' + esc(stagedPhotoUrl) + '" alt="猫咪照片">';
    if (id && photoCache.has(id)) return '<img src="' + esc(photoCache.get(id)) + '" alt="猫咪照片">';
    if (id) loadPhoto(id);
    return '<span class="profile-photo-placeholder" aria-hidden="true">' +
      '<svg viewBox="0 0 80 80"><path d="M17 33 12 14l20 9a29 29 0 0 1 16 0l20-9-5 19a27 27 0 1 1-46 0Z"/>' +
      '<circle cx="30" cy="39" r="2.5"/><circle cx="50" cy="39" r="2.5"/><path d="M37 48q3 3 6 0M21 47l10 2m-10 4 11-1m27-5-10 2m10 3-11-1"/></svg>' +
      '</span>';
  }

  function loadPhoto(id) {
    if (photoLoads.has(id)) return;
    photoLoads.add(id);
    var generation = renderGeneration;
    MP.Storage.attachments.read(id).then(function (row) {
      photoLoads.delete(id);
      var url = URL.createObjectURL(row.blob);
      var previous = photoCache.get(id);
      if (previous) URL.revokeObjectURL(previous);
      photoCache.set(id, url);
      if (generation === renderGeneration && currentCat() &&
          (currentCat().photoAttachmentId === id || (editorDraft && (editorDraft.photoAttachmentId === id ||
            (editorDraft.insuranceAttachmentIds || []).includes(id))))) render();
    }).catch(function () {
      photoLoads.delete(id);
      if (global.console && console.warn) console.warn('无法读取猫咪档案照片。');
    });
  }

  function emptyView() {
    return '<article class="profile-empty-card ios-card" data-action="profile-create" role="button" tabindex="0" ' +
      'aria-labelledby="profileEmptyTitle" aria-describedby="profileEmptyDescription">' +
      '<div class="profile-empty-stage" aria-hidden="true">' +
      '<div class="polaroid polaroid--back" aria-hidden="true"><div class="polaroid__picture"></div></div>' +
      '<span class="profile-empty-spark profile-empty-spark--star" aria-hidden="true">' +
      '<svg viewBox="0 0 24 24"><path d="m12 2 2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4Z"/></svg></span>' +
      '<span class="profile-empty-spark profile-empty-spark--paw" aria-hidden="true">' +
      lineIcon('paw', 28) + '</span><span class="profile-empty-spark profile-empty-spark--dot" aria-hidden="true"></span>' +
      '<div class="polaroid polaroid--front" aria-hidden="true"><div class="polaroid__picture">' +
      '<svg class="profile-empty-cat-outline" viewBox="0 0 80 80" aria-hidden="true">' +
      '<path d="M17 33 12 14l20 9a29 29 0 0 1 16 0l20-9-5 19a27 27 0 1 1-46 0Z"/>' +
      '<circle cx="30" cy="39" r="2.5"/><circle cx="50" cy="39" r="2.5"/><path d="M37 48q3 3 6 0"/></svg>' +
      '<span class="profile-photo-add" aria-hidden="true">＋</span></div><p>我的小猫 ♡</p></div>' +
      '</div><div class="profile-empty-copy"><h3 id="profileEmptyTitle">创建第一份猫咪档案</h3>' +
      '<p id="profileEmptyDescription">点击拍立得开始，资料可以慢慢补充</p></div></article>';
  }

  function fridgeAgeMarkup(age) {
    if (!age) return '<span class="profile-sticky-empty">未填写</span>';
    var parts = [];
    if (age.years) {
      parts.push('<span class="profile-sticky-age-group"><b>' + age.years +
        '</b><small>岁</small></span>');
    }
    if (age.months) {
      parts.push('<span class="profile-sticky-age-group"><b>' + age.months +
        '</b><small>个月</small></span>');
    }
    return parts.length ? parts.join('') :
      '<span class="profile-sticky-age-under-month">未满1个月</span>';
  }

  function displayDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    return match ? match[1] + '.' + match[2] + '.' + match[3] : value || '';
  }

  function chartDateLabel(value, includeYear) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!match) return displayDate(value);
    return includeYear ? match[1] + '.' + match[2] : match[2] + '.' + match[3];
  }

  function weightText(value) {
    return Number(value).toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function nextBirthday(cat) {
    if (!cat.birthDate) return null;
    var age = Core.ageAt(cat.birthDate, today());
    var countdown = Core.birthdayCountdown(cat.birthDate, today());
    return age && countdown ? {
      age: age.years + (countdown.days === 0 ? 0 : 1),
      date: countdown.date,
      days: countdown.days
    } : null;
  }

  function birthdayProgress(cat, birthday) {
    if (!birthday || birthday.days === 0) return 0;
    var history = Core.birthdayStamps(cat.birthDate, today());
    var previous = history.length ? history[history.length - 1].date : cat.birthDate;
    var totalDays = (Date.parse(birthday.date + 'T00:00:00Z') -
      Date.parse(previous + 'T00:00:00Z')) / 86400000;
    var elapsedDays = Core.daysSince(previous, today());
    return totalDays > 0 && elapsedDays != null
      ? Math.max(0, Math.min(100, elapsedDays / totalDays * 100)) : 0;
  }

  function dateFromOffsetMonths(offset) {
    var parts = today().split('-').map(Number);
    var year = parts[0];
    var month = parts[1] - offset;
    while (month <= 0) { year--; month += 12; }
    var day = Math.min(parts[2], new Date(year, month, 0).getDate());
    return String(year).padStart(4, '0') + '-' + String(month).padStart(2, '0') + '-' +
      String(day).padStart(2, '0');
  }

  function chartRecords(rows) {
    if (range === 'all') return rows;
    var months = {m1: 1, m3: 3, m6: 6, y1: 12}[range] || 12;
    var cutoff = dateFromOffsetMonths(months);
    return rows.filter(function (row) { return row.date >= cutoff; });
  }

  // Notebook-paper decoration shared by the redesigned passport cards: binder holes plus a margin rule.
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

  function trendArrow(direction) {
    return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (direction === 'down' ? '<path d="M12 4v15M6 13l6 6 6-6"/>' : '<path d="M12 20V5M6 11l6-6 6 6"/>') + '</svg>';
  }

  function renderChart(cat, rows, variant) {
    var selected = chartRecords(rows);
    if (!selected.length) {
      return '<div class="profile-chart-empty"><strong>' +
        (rows.length ? '所选时间范围暂无记录' : '还没有体重记录') + '</strong><small>' +
        (rows.length ? '试试其他时间范围查看记录。' :
          '每月称一次，就能看到' + esc(cat.name) + '长大。') + '</small></div>';
    }
    var single = selected.length === 1;
    var passport = variant === 'passport' || variant === 'fridge';
    var width = 720;
    var compact = variant === 'passport';
    var height = passport ? (compact ? 270 : 330) : 76;
    var left = passport ? 66 : 44, right = passport ? 66 : 44;
    var top = passport ? (compact ? 118 : 140) : 14, bottom = passport ? (compact ? 96 : 109) : 28;
    var baseY = height - 70;
    var labelY = passport ? height - 21 : height - 3;
    var values = selected.map(function (row) { return row.weightKg; });
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var dates = selected.map(function (row) { return row.date; }).sort();
    var daySpan = Core.daysSince(dates[0], dates[dates.length - 1]) || 0;
    var crossesYear = dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4);
    var points = selected.slice().reverse();
    var dayOffsets = new Map();
    var plotted = points.map(function (row) {
      var rank = dayOffsets.get(row.date) || 0;
      dayOffsets.set(row.date, rank + 1);
      var groupSize = points.filter(function (other) { return other.date === row.date; }).length;
      var offset = (rank - (groupSize - 1) / 2) * 13;
      var day = Core.daysSince(dates[0], row.date) || 0;
      var x = daySpan ? left + day / daySpan * (width - left - right) : (width + left - right) / 2;
      x = Math.max(left + 8, Math.min(width - right - 8, x + offset));
      var y = single || max === min ? (height - bottom + top) / 2 :
        top + (max - row.weightKg) / (max - min) * (height - top - bottom);
      return {row: row, x: x, y: y};
    });
    var line = plotted.map(function (point) { return point.x.toFixed(1) + ',' + point.y.toFixed(1); }).join(' ');
    var last = plotted.length - 1;
    var middle = plotted.length >= 3 ? Math.floor(last / 2) : -1;
    var pawColors = ['#F2B58C', '#EA8F55', '#D9662F'];
    var pawScales = passport ? [2.1, 2.5, 3.1] : [0.98, 1.19, 1.54];
    // 冰箱贴趋势图：只有最新点用大脚印（3.1，配气泡）；其他点的脚印缩到约 50%；横向间距小于小脚印宽度的点改画小圆点
    var fridgeChart = variant === 'fridge';
    var smallPawScale = pawScales[2] / 2;
    var smallPawWidth = 14.4 * smallPawScale; // PAW_SHAPE 实际宽约 14.4 个单位
    var dotRadius = 6.5;                      // 直径约 6pt（图宽约 340pt / 720 单位）
    var blend = function (list, t, hex) {
      var at = Math.min(list.length - 1, t * (list.length - 1));
      var i = Math.min(list.length - 2, Math.floor(at));
      var f = at - i;
      if (!hex) return list[i] + (list[i + 1] - list[i]) * f;
      var a = list[i], b = list[i + 1];
      return '#' + [1, 3, 5].map(function (p) {
        var from = parseInt(a.substr(p, 2), 16), to = parseInt(b.substr(p, 2), 16);
        return ('0' + Math.round(from + (to - from) * f).toString(16)).slice(-2);
      }).join('');
    };
    var pointsMarkup = plotted.map(function (point, index) {
      var label = point.row.date + '，' + point.row.weightKg + '千克，编辑记录';
      var t = last ? index / last : 1;
      var isLast = index === last;
      var shape;
      var valueLabel = '';
      if (passport) {
        var k = blend(pawScales, t);
        var tinyDot = false;
        if (fridgeChart) {
          k = isLast ? pawScales[2] : smallPawScale;
          tinyDot = !isLast && ((index > 0 && point.x - plotted[index - 1].x < smallPawWidth) ||
            (index < last && plotted[index + 1].x - point.x < smallPawWidth));
        }
        var fill = blend(pawColors, t, true);
        shape = tinyDot ? '<circle class="profile-chart-point-dot" style="fill:' + fill + '" r="' + dotRadius + '"/>' :
          '<g class="profile-chart-point-dot" style="fill:' + fill +
          '" transform="scale(' + k.toFixed(2) + ') translate(-12 -11.6)">' + PAW_SHAPE + '</g>';
        var tipOf = tinyDot ? -dotRadius - 8 : -(8.6 * k) - 8;
        if (isLast) {
          var bubbleText = weightText(point.row.weightKg) + ' kg';
          var bubbleWidth = Math.max(112, bubbleText.length * 17 + 44);
          var tip = tipOf;
          valueLabel = '<g class="profile-chart-bubble"><rect x="' + (-bubbleWidth / 2).toFixed(1) + '" y="' +
            (tip - 71).toFixed(1) + '" width="' + bubbleWidth + '" height="57" rx="28.5"/><path d="M-13 ' +
            (tip - 14).toFixed(1) + ' L0 ' + tip.toFixed(1) + ' L13 ' + (tip - 14).toFixed(1) + ' Z"/>' +
            '<text y="' + (tip - 33).toFixed(1) + '" text-anchor="middle">' + esc(bubbleText) + '</text></g>';
        } else if (fridgeChart ? (index === 0 && last > 0 && plotted[last].x - point.x > 90) : index === middle) {
          // 冰箱贴：数值标签只标第一个点和最新点；第一个点离气泡太近时不标
          valueLabel = '<text class="profile-chart-value" y="' + tipOf.toFixed(1) +
            '" text-anchor="middle">' + esc(weightText(point.row.weightKg)) + '</text>';
        }
      } else {
        shape = '<circle class="profile-chart-point-dot' + (isLast ? ' profile-chart-point-dot--last' : '') +
          '" r="' + (isLast ? 11 : 9) + '"/>';
      }
      if (passport) {
        // The home trend chart is read-only; records are edited from the weight history page.
        return '<g class="profile-chart-point profile-chart-point--static' + (isLast ? ' profile-chart-point--last' : '') +
          '" transform="translate(' + point.x.toFixed(1) + ' ' + point.y.toFixed(1) + ')">' + shape + valueLabel + '</g>';
      }
      return '<g class="profile-chart-point' + (isLast ? ' profile-chart-point--last' : '') +
        '" transform="translate(' + point.x.toFixed(1) + ' ' + point.y.toFixed(1) +
        ')" tabindex="0" role="button" data-action="weight-edit" data-id="' + esc(point.row.id) +
        '" aria-label="' + esc(label) + '"><title>' + esc(point.row.date + ' · ' + point.row.weightKg + 'kg') +
        '</title><circle class="profile-chart-point-hit" r="48"/>' + shape + valueLabel + '</g>';
    }).join('');
    // X 轴最多 3 个标签（起点、中间刻度、终点）。按估算宽度放在图内，彼此太近时只留一个：先放中间刻度，再放终点、起点
    var labelFont = 26; // 各主题标签字号在 viewBox 单位里的上限（20–26）
    var labelWidth = function (text) { return text.length * labelFont * 0.62; };
    var placed = [];
    [middle, last, 0].forEach(function (index) {
      if (index < 0 || !plotted[index]) return;
      var text = chartDateLabel(plotted[index].row.date, crossesYear);
      var half = labelWidth(text) / 2;
      // 大图右下角有折角装饰（冰箱贴纸 .fh-fold，约 44 个 viewBox 单位），终点标签停在它左边
      var x = Math.max(half + 4, Math.min(width - half - (passport ? 48 : 4), plotted[index].x));
      var clash = placed.some(function (other) {
        return other.text === text || Math.abs(other.x - x) < half + other.half + labelFont * 0.6;
      });
      if (!clash) placed.push({x: x, half: half, text: text});
    });
    var dateLabels = placed.sort(function (a, b) { return a.x - b.x; }).map(function (label) {
      return '<text x="' + label.x.toFixed(1) + '" y="' + labelY + '" text-anchor="middle" class="profile-chart-label">' +
        esc(label.text) + '</text>';
    }).join('');
    return (single ? '<div class="profile-chart-single">' : '') +
      '<svg class="profile-chart profile-chart--' + variant + (single ? ' profile-chart--single' : '') +
      '" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' +
      esc(cat.name + '体重趋势，共' + selected.length + '条记录') + '">' +
      (passport ? '<line class="profile-chart-base" x1="22" y1="' + baseY + '" x2="' + (width - 22) + '" y2="' + baseY + '"/>' : '') +
      (passport && plotted.length > 1 ? '<polygon class="profile-chart-fill" points="' + line + ' ' +
        plotted[last].x.toFixed(1) + ',' + baseY + ' ' + plotted[0].x.toFixed(1) + ',' + baseY + '"/>' : '') +
      (plotted.length > 1 ? '<polyline points="' + line + '" class="profile-chart-line"/>' : '') +
      pointsMarkup + dateLabels + '</svg>' +
      (single ? '<small class="profile-chart-single-note">再记录一次，就能看到体重趋势。</small></div>' : '');
  }

  function rangeFooter(linkMarkup) {
    return '<div class="cp-footer"><div class="cp-range" role="group" aria-label="趋势时间范围">' +
      [['all', '全部'], ['y1', '近 1 年'], ['m3', '3 个月']]
        .map(function (item) {
          return '<button type="button" data-action="profile-range-option" data-range="' + item[0] +
            '" aria-pressed="' + (range === item[0]) + '">' + item[1] + '</button>';
        }).join('') + '</div>' + linkMarkup + '</div>';
  }

  function renderPassportWeightSection(cat, weights, variant) {
    var fridge = variant === 'fridge';
    var delta = '';
    if (weights.length >= 2) {
      var difference = Number(weights[0].weightKg) - Number(weights[1].weightKg);
      if (Number.isFinite(difference) && difference !== 0) {
        delta = '<div class="cp-delta-row"><span class="cp-tag cp-delta">' + trendArrow(difference > 0 ? 'up' : 'down') +
          '较上次 ' + (difference > 0 ? '+' : '-') + weightText(Math.abs(difference)) + ' kg</span>' +
          (fridge ? '<span class="fh-date">' + esc(weights[0].date) + ' 最近称重</span>' : '') + '</div>';
      }
    }
    return '<section class="cp-card cp-card--' + (fridge ? 'fridge' : 'passport') + ' cp-weight" aria-label="体重趋势">' +
      (fridge ? fridgeDecor('blue') : '') +
      '<div class="cp-head"><div class="cp-title">' + (fridge ? catFaceIcon(20) : '') +
      '<h3>体重趋势</h3></div>' +
      '<button type="button" class="cp-btn" data-action="weight-add"><span aria-hidden="true">+</span> 记体重</button></div>' +
      delta + (fridge ? '<div class="fh-paper"><span class="fh-tape fh-tape--yellow fh-tape--right" aria-hidden="true"></span>' +
        '<span class="fh-fold" aria-hidden="true"></span>' + renderChart(cat, weights, variant) + '</div>' : renderChart(cat, weights, variant)) +
      (weights.length ? rangeFooter('<button type="button" class="cp-link" data-action="weight-history">体重历史 ' +
        icon('chevron-right', 16) + '</button>') : '') + '</section>';
  }

  function renderWeightSection(cat, weights, variant) {
    return renderPassportWeightSection(cat, weights, variant);
  }

  var BUNTING_COLORS = ['#F9C9A5', '#FBE08F', '#CFE0A0', '#BFD8EC', '#F0C4D0', '#FBE08F', '#F9C9A5'];
  function pawSvg(color, size, cls) {
    return '<svg' + (cls ? ' class="' + cls + '"' : '') + ' width="' + size + '" height="' + size +
      '" viewBox="-8 -9 16 16" aria-hidden="true"><g fill="' + color + '"><ellipse cx="0" cy="2" rx="5" ry="4"/>' +
      '<circle cx="-5" cy="-3" r="1.9"/><circle cx="-2" cy="-6" r="1.9"/><circle cx="2" cy="-6" r="1.9"/><circle cx="5" cy="-3" r="1.9"/></g></svg>';
  }
  function catFaceIcon(size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 32 32" aria-hidden="true">' +
      '<path d="M6 14 L7 5 L15 10 Z" fill="#F0B57A" stroke="#F0B57A" stroke-width="2" stroke-linejoin="round"/>' +
      '<path d="M26 14 L25 5 L17 10 Z" fill="#F0B57A" stroke="#F0B57A" stroke-width="2" stroke-linejoin="round"/>' +
      '<ellipse cx="16" cy="19" rx="11" ry="9.5" fill="#F7B86A"/><path d="M10.5 18 Q12 16.5 13.5 18 M18.5 18 Q20 16.5 21.5 18" ' +
      'stroke="#5A3319" stroke-width="1.5" fill="none" stroke-linecap="round"/><circle cx="9" cy="21.5" r="2" fill="#FF9DB4" opacity="0.8"/>' +
      '<circle cx="23" cy="21.5" r="2" fill="#FF9DB4" opacity="0.8"/></svg>';
  }
  function fridgeDecor(tone) {
    return '<span class="fh-tape fh-tape--' + tone + '" aria-hidden="true"></span><span class="fh-pin fh-pin--' + tone + '" aria-hidden="true"></span>';
  }

  /* 品种小彩旗（方案 B：系在体重圆章上）。这里只输出容器（拍立得的子元素，绝对定位铺满拍立得，层级在圆章下面），
     具体几何由 drawFridgeBunting 按圆章的实际位置画：左端挂钩在白边左下（离左缘 12），右端系在圆章左下 8 点钟方向（被圆章盖住一点，不画挂钩点），
     二次曲线自然下垂、左低右高；旗子沿绳子居中排列，按切线角度旋转，旗间 2.5；放不下才缩小（最小 75%）。 */
  function breedBunting(breed) {
    var text = String(breed || '').trim();
    if (!text) return '';
    return '<div class="fh-bunting" data-breed="' + esc(text) + '" aria-label="品种：' + esc(text) + '"><svg aria-hidden="true"></svg></div>';
  }

  function renderFridgeHome(cat, weights) {
    var age = cat.birthDate ? Core.ageAt(cat.birthDate, today()) : null;
    var birthday = nextBirthday(cat);
    var progress = birthdayProgress(cat, birthday);
    var gender = cat.sex === 'male' ? lineIcon('gender-male', 16) : cat.sex === 'female' ? lineIcon('gender-female', 16) : '';
    var bunting = breedBunting(cat.breed);
    var filled = Math.round(progress / 10);
    var paws = '';
    for (var i = 0; i < 10; i++) paws += pawSvg(i < filled ? '#E59AB0' : '#F3D5DC', 12, i < filled ? 'is-on' : '');
    return '<div class="profile-home profile-home--fridge">' + homeHeader(cat) +
      '<section class="profile-fridge-board"><span class="fh-heartpin" aria-hidden="true"></span><div class="profile-fridge-layout">' +
      '<div class="fh-left"><article class="profile-fridge-polaroid"><span class="fh-tape fh-tape--yellow" aria-hidden="true"></span>' +
      '<span class="fh-tape fh-tape--blue fh-tape--small" aria-hidden="true"></span><div class="profile-fridge-photo">' + profilePhoto(cat, false) +
      '</div>' + (weights[0] ? '<span class="fh-magnet-anchor"><button type="button" class="cp-magnet" data-action="weight-add" aria-label="记体重，当前 ' +
        esc(weightText(weights[0].weightKg)) + ' 千克"><b>' + esc(weightText(weights[0].weightKg)) +
        '</b><small>kg</small></button></span>' : '') + '<strong>' + pawSvg('#F2B58C', 14) + '<span class="profile-fridge-name">' + esc(cat.name) + '</span>' +
      (gender ? '<span class="profile-fridge-gender" role="img" aria-label="' +
      (cat.sex === 'male' ? '公猫' : '母猫') + '">' + gender + '</span>' : '') +
      '</strong>' + bunting +
      (cat.sterilized === true ? '<span class="fh-heart"><svg viewBox="0 0 54 46" aria-hidden="true"><path d="M27 43 C 6 29, 2 17, 9 9 C 15 3, 24 5, 27 12 C 30 5, 39 3, 45 9 C 52 17, 48 29, 27 43 Z"/><path class="fh-heart-shine" d="M12 12 C14 9 18 9 20 11"/></svg><b>已绝育</b></span>' : '') +
      '</article></div>' +
      '<div class="profile-sticky-stack">' +
      '<div class="profile-sticky profile-sticky--age">' +
      '<span class="profile-magnet profile-magnet--age" aria-hidden="true"></span>' +
      '<small class="profile-sticky-label">' + esc(cat.name) + '已经陪我们</small><strong class="profile-sticky-age-value">' +
      fridgeAgeMarkup(age) + '</strong><span class="profile-sticky-meta">出生 ' +
      esc(cat.birthDate ? displayDate(cat.birthDate) : '未填写') + '</span></div>' +
      '<div class="profile-sticky profile-sticky--birthday">' +
      '<span class="profile-sticky-calendar-top"><small>' + (birthday ? '距离 ' + birthday.age + ' 岁生日' : '下一个生日') + '</small></span>' +
      '<span class="profile-sticky-birthday-main"><strong class="profile-sticky-birthday-count">' +
      (birthday ? '<span>' + birthday.days + '</span><small>天</small>' : '未填写') +
      '</strong>' +       (birthday ? '<span class="profile-sticky-birthday-age">' + displayDate(birthday.date) + '</span>' : '') + '</span>' +
      '<span class="profile-sticky-progress" aria-hidden="true" data-progress="' + progress.toFixed(2) + '">' + paws + '</span></div></div></div></section>' +
      renderWeightSection(cat, weights, 'fridge') + renderMedicalCard(cat, 'fridge') + '</div>';
  }

  function passportStampTextureFilter(filterId) {
    return '<filter id="' + filterId + '" x="-10%" y="-10%" width="120%" height="120%" ' +
      'color-interpolation-filters="sRGB">' +
      '<feTurbulence type="fractalNoise" baseFrequency=".68" numOctaves="3" seed="24" result="grain"/>' +
      '<feColorMatrix in="grain" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -.05" result="grain-mask"/>' +
      '<feComposite in="SourceGraphic" in2="grain-mask" operator="in"/>' +
      '</filter>';
  }

  function passportSealFilterId(suffix) {
    return 'passport-seal-texture-' + renderGeneration + '-' + safeStampId(suffix || 'page');
  }

  function renderPassportPaper(content, modifier, suffix) {
    var patternId = 'passport-wave-' + renderGeneration + '-' + (suffix || 'page');
    var sealFilter = modifier === 'profile-passport-paper--identity'
      ? passportStampTextureFilter(passportSealFilterId(suffix)) : '';
    return '<div class="profile-passport-paper ' + modifier + '"><svg class="profile-passport-pattern" aria-hidden="true">' +
      '<defs><pattern id="' + patternId + '" width="36" height="12" patternUnits="userSpaceOnUse">' +
      '<path d="M0 6C6 0 12 0 18 6S30 12 36 6" ' +
      'fill="none" stroke="var(--pr)" stroke-width="1"/></pattern>' + sealFilter + '</defs>' +
      '<rect width="100%" height="100%" fill="url(#' + patternId + ')"/></svg>' + content + '</div>';
  }

  function passportField(label, value, wide) {
    return '<div class="profile-passport-field' + (wide ? ' profile-passport-field--wide' : '') +
      '"><small>' + esc(label) + '</small><strong>' + esc(value || '—') + '</strong></div>';
  }

  function passportPair(left, right) {
    return '<div class="profile-passport-row">' +
      (left || '<span class="profile-passport-empty-slot" aria-hidden="true"></span>') +
      (right || '<span class="profile-passport-empty-slot" aria-hidden="true"></span>') + '</div>';
  }

  function passportMrzDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match) return '00000000';
    var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    if (date.getFullYear() !== Number(match[1]) || date.getMonth() !== Number(match[2]) - 1 ||
        date.getDate() !== Number(match[3])) return '00000000';
    return match[1] + match[2] + match[3];
  }

  function passportMrzCode(value, fallback) {
    var code = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase().replace(/[^A-Z0-9]+/g, '<').replace(/^<+|<+$/g, '');
    return code || fallback;
  }

  function passportNamePinyin(value) {
    var name = String(value || '').trim();
    if (/^[A-Za-z][A-Za-z -]*$/.test(name)) return name.toUpperCase().replace(/\s+/g, ' ');
    return name === '阳阳' ? 'YANG YANG' : '';
  }

  function passportMrzLine(value) {
    return String(value || '').slice(0, 44).padEnd(44, '<');
  }

  function passportMrzMarkup(line) {
    return '<span class="profile-passport-mrz-line" role="img" aria-label="' + esc(line) + '">' +
      line.split('').map(function (character) {
        return '<span aria-hidden="true">' + esc(character) + '</span>';
      }).join('') + '</span>';
  }

  function renderPassportIdentityPage(cat, suffix) {
    var sex = {female: '母猫', male: '公猫'}[cat.sex];
    var pinyin = passportNamePinyin(cat.name);
    var sealFilterId = passportSealFilterId(suffix);
    var nameCode = pinyin ? pinyin.replace(/\s+/g, '<') :
      passportMrzCode(cat.name, 'CAT' + catOrdinal(cat));
    var sexCode = cat.sex === 'female' ? 'F' : cat.sex === 'male' ? 'M' : 'X';
    var birthCode = passportMrzDate(cat.birthDate).slice(2);
    var todayCode = passportMrzDate(today());
    var monthCodes = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
      'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    var issueCode = todayCode === '00000000' ? '000000' :
      todayCode.slice(6) + monthCodes[Number(todayCode.slice(4, 6)) - 1] + todayCode.slice(2, 4);
    var mrzLines = [
      passportMrzLine('P<MEOW<<' + nameCode),
      passportMrzLine('MW0001<<<1MEOW' + birthCode + '9' + sexCode + '<ISSUED' + issueCode + '<<')
    ];
    var sterilizationLabel = cat.sterilized === true ? '已绝育' :
      cat.sterilized === false ? '未绝育' : '未记录';
    var sterilizationStamp = passportStamps(cat).find(function (stamp) {
      return stamp.type === 'sterilization';
    });
    var sterilizationDate = sterilizationStamp ? displayDate(sterilizationStamp.date) : '';
    var sealHeading = cat.sterilized === true ? 'NEUTERED' :
      cat.sterilized === false ? 'NOT NEUTERED' : 'STATUS';
    var sealPathId = sealFilterId + '-label-curve';
    var body = '<div class="profile-passport-identity"><div class="profile-passport-photo-column">' +
      '<div class="profile-passport-photo"><div class="profile-passport-photo-image">' +
      profilePhoto(cat, false) + '</div></div><small class="profile-passport-photo-label">' +
      'IDENTITY PHOTO</small></div><div class="profile-passport-info">' +
      '<div class="profile-passport-name"><small>姓名 / NAME</small><div class="profile-passport-name-line">' +
      '<strong>' + esc(cat.name) + '</strong>' +
      (pinyin ? '<span>' + esc(pinyin) + '</span>' : '') + '</div></div>' +
      passportPair(passportField('性别 / SEX', sex), passportField('出生 / BORN',
        cat.birthDate ? displayDate(cat.birthDate) : '')) +
      passportPair(passportField('品种 / BREED', cat.breed), passportField('毛色 / COLOR', cat.coatColor)) +
      '</div></div><div class="profile-passport-mrz" aria-label="护照识别码">' +
      mrzLines.map(passportMrzMarkup).join('') + '</div><span class="profile-passport-stamp" ' +
      'style="--profile-passport-stamp-filter:url(#' + sealFilterId + ')" aria-label="' +
      esc(sterilizationLabel + (sterilizationDate ? ' ' + sterilizationDate : '')) + '">' +
      '<svg class="profile-passport-stamp-art" viewBox="0 0 58 58" aria-hidden="true">' +
      '<defs><path id="' + sealPathId + '" d="M7 31A22 22 0 0 1 51 31"/></defs>' +
      '<g class="profile-passport-stamp-ink" filter="url(#' + sealFilterId + ')">' +
      '<circle cx="29" cy="29" r="26"/><circle cx="29" cy="29" r="21.5"/></g>' +
      '<text class="profile-passport-stamp-arc"><textPath href="#' + sealPathId +
      '" startOffset="50%">' + esc(sealHeading) + '</textPath></text>' +
      '<text class="profile-passport-stamp-status" x="29" y="31">' +
      esc(sterilizationLabel) + '</text>' +
      (sterilizationDate ? '<text class="profile-passport-stamp-date" x="29" y="43">' +
        esc(sterilizationDate) + '</text>' : '') + '</svg></span>';
    return renderPassportPaper(body, 'profile-passport-paper--identity', suffix);
  }

  function catOrdinal(cat) {
    var cats = MP.state.cats || [];
    var index = cats.findIndex(function (item) { return item.id === cat.id; });
    return String(index < 0 ? 1 : index + 1).padStart(3, '0');
  }

  function passportStampPlacements(count, stamps, viewWidth, viewHeight) {
    var layouts = count === 1
      ? [{x: 170, y: 105, rotation: -3}]
      : count === 2
        ? [{x: 115, y: 96, rotation: -3}, {x: 225, y: 96, rotation: 4}]
        : count === 3
          ? [{x: 60, y: 92, rotation: -3}, {x: 170, y: 92, rotation: 4},
            {x: 280, y: 92, rotation: 3}]
          : count === 4
            ? [{x: 60, y: 55, rotation: -3}, {x: 280, y: 55, rotation: 4},
              {x: 60, y: 145, rotation: 3}, {x: 280, y: 145, rotation: -3}]
            : [{x: 58, y: 62, rotation: -3}, {x: 170, y: 62, rotation: 4},
                  {x: 282, y: 62, rotation: 3}, {x: 112, y: 160, rotation: -3},
                  {x: 228, y: 160, rotation: -3}];
    var typeRotations = {birth: -13, arrival: 8, sterilization: 11};
    var scaleX = (viewWidth || 340) / 340;
    var scaleY = (viewHeight || 220) / 220;
    var layoutIndexes = layouts.map(function (_, index) { return index; });
    if (count === 5 && Array.isArray(stamps)) {
      var preferredSlots = {birth: 0, arrival: 1, sterilization: 2};
      var assignedSlots = [];
      stamps.forEach(function (stamp, index) {
        var slot = stamp.type === 'birthday' && stamp.age === 1 ? 3 :
            stamp.type === 'birthday' && stamp.age === 2 ? 4 : preferredSlots[stamp.type];
        if (slot !== undefined && !assignedSlots[slot]) {
            layoutIndexes[index] = slot;
            assignedSlots[slot] = true;
        } else {
            layoutIndexes[index] = -1;
        }
      });
      var nextSlot = 0;
      layoutIndexes = layoutIndexes.map(function (slot) {
        if (slot >= 0) return slot;
        while (assignedSlots[nextSlot]) nextSlot++;
        assignedSlots[nextSlot] = true;
        return nextSlot;
      });
    }
    return layouts.slice(0, Math.max(1, Math.min(6, count))).map(function (_, index) {
      var layout = layouts[layoutIndexes[index]] || layouts[index];
      var stamp = stamps && stamps[index];
      var rotation = stamp && stamp.type === 'birthday' && stamp.age === 1 ? 9 :
        stamp && stamp.type === 'birthday' && stamp.age === 2 ? -8 :
          stamp && typeRotations[stamp.type] !== undefined ? typeRotations[stamp.type] :
            layout.rotation;
      return {
        x: layout.x * scaleX,
        y: layout.y * scaleY,
        rotation: rotation,
        scale: 1
      };
    });
  }

  function validPassportEventDate(value, referenceDate) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match || value > referenceDate) return false;
    var date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12);
    return date.getFullYear() === Number(match[1]) &&
      date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[3]);
  }

  function passportStamps(cat) {
    var referenceDate = today();
    var catId = String(cat.id || 'profile');
    var validBirthDate = validPassportEventDate(cat.birthDate, referenceDate);
    var stamps = [];
    if (validBirthDate) {
      stamps.push({
        id: 'birth:' + catId, type: 'birth', date: cat.birthDate, label: '出生纪念', order: 0
      });
      Core.birthdayStamps(cat.birthDate, referenceDate).forEach(function (stamp) {
        stamps.push({
          id: 'birthday:' + catId + ':' + stamp.age, type: 'birthday', age: stamp.age,
          date: stamp.date, label: '生日纪念', order: 6
        });
      });
    }
    if (validPassportEventDate(cat.arrivalDate, referenceDate) &&
        (!validBirthDate || cat.arrivalDate >= cat.birthDate)) {
      stamps.push({
        id: 'arrival:' + catId, type: 'arrival', date: cat.arrivalDate, label: '到家纪念', order: 1
      });
    }
    if (cat.sterilized === true && validPassportEventDate(cat.sterilizationDate, referenceDate) &&
        (!validBirthDate || cat.sterilizationDate >= cat.birthDate)) {
      stamps.push({
        id: 'sterilization:' + catId, type: 'sterilization', date: cat.sterilizationDate,
        label: '绝育纪念', order: 2
      });
    }
    stamps.sort(function (left, right) {
      return left.date.localeCompare(right.date) || left.order - right.order ||
        left.id.localeCompare(right.id);
    });
    return stamps;
  }

  function safeStampId(value) {
    return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '-');
  }

  function stampText(value, x, y, size, className, extra) {
    return '<text class="' + (className || 'passport-stamp-copy') + '" x="' + x + '" y="' + y +
      '" font-size="' + size + '" text-anchor="middle"' + (extra ? ' ' + extra : '') + '>' +
      esc(value) + '</text>';
  }

  function stampCatFace() {
    return '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">' +
      '<path d="M-16 0L-18 -17L-8 -10Q0 -13 8 -10L18 -17L16 0Q14 13 0 13Q-14 13 -16 0Z"/>' +
      '<path d="M-10 -2Q-7 2 -4 -2M4 -2Q7 2 10 -2M-3 5Q0 8 3 5M-21 3L-13 5M21 3L13 5M-21 9L-13 8M21 9L13 8"/>' +
      '</g>';
  }

  function birthdayOrdinal(age) {
    var suffix = age % 100 >= 11 && age % 100 <= 13 ? 'th' :
      age % 10 === 1 ? 'st' : age % 10 === 2 ? 'nd' : age % 10 === 3 ? 'rd' : 'th';
    return age + suffix;
  }

  function birthdayStampDrawing(event, fadeId, textureId) {
    var age = Number(event.age) || 1;
    var fadedOutline = 'url(#' + fadeId + ')';
    var texture = 'url(#' + textureId + ')';
    if (age === 1) {
      return '<g class="passport-stamp-ink" filter="' + texture + '">' +
        '<path d="M-36 15C-48 1-44-22-25-34-11-44 11-44 25-34 44-22 48 1 36 15M-32 12C-41 0-38-18-22-28-10-37 10-37 22-28 38-18 41 0 32 12" fill="none" stroke="' + fadedOutline + '" stroke-width="2.1" stroke-linecap="round"/>' +
        '<g transform="translate(0 -12) scale(.92)"><path d="M-12-22h24v8h-24zM-15-14h30v3h-30zM-8-22v-7m8 7v-7m8 7v-7m-8-1c-2-3 2-4 0-7m-8 7c-2-3 2-4 0-7m16 7c-2-3 2-4 0-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g>' +
        '<path d="M-30-2l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM30-2l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>' +
        '</g>' + stampText('1st', 0, 7, 28, 'passport-stamp-number', 'font-style="italic" filter="' + texture + '"') +
        stampText('BIRTHDAY', 0, 29, 8.5, 'passport-stamp-copy passport-stamp-copy--spaced') +
        stampText(displayDate(event.date), 0, 46, 9.5, 'passport-stamp-date');
    }
    if (age === 2) {
      return '<g class="passport-stamp-ink" filter="' + texture + '">' +
        '<path d="M-18-27l-5-9 11 4 12-8 12 8 11-4-5 9zM-16-27h32" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
        '<path d="M-49-6v-10q0-8 8-8h82q8 0 8 8v10M49 7v9q0 8-8 8h-82q-8 0-8-8V7M-49-6v-3M49 7v3" fill="none" stroke="' + fadedOutline + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M-42 0l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM42 0l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>' +
        '</g>' + stampText('HAPPY BIRTHDAY', 0, -17, 6.3, 'passport-stamp-copy passport-stamp-copy--spaced', 'letter-spacing=".3"') +
        stampText('2nd', 0, 15, 28, 'passport-stamp-number', 'font-style="italic" filter="' + texture + '"') +
        stampText(displayDate(event.date), 0, 45, 10, 'passport-stamp-date');
    }
    var cycle = (age - 3) % 6;
    var shape = [
      '<circle cx="0" cy="0" r="36" fill="none" stroke="' + fadedOutline + '" stroke-width="2"/><path transform="translate(0 -22) scale(.38)" d="m0-27 6 12 13 2-9 9 2 13-12-6-12 6 2-13-9-9 13-2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
      '<rect x="-39" y="-30" width="78" height="62" rx="4" fill="none" stroke="' + fadedOutline + '" stroke-width="2"/><path transform="translate(0 -22) scale(.42)" d="M-18-20h36v34h-36zM0-20v34m-18-22h36m-18-12c-14-14-20 1 0 12 20-11 14-26 0-12Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>',
      '<path d="M0-39c8 10 15 13 27 14-3 12-10 23-27 34-17-11-24-22-27-34 12-1 19-4 27-14Z" fill="none" stroke="' + fadedOutline + '" stroke-width="2"/><path transform="translate(0 -22) scale(.42)" d="M0-20c-4-8-14-4-12 3 1 5 12 13 12 13S11-12 12-17c2-7-8-11-12-3Z" fill="none" stroke="currentColor" stroke-width="1.7"/>',
      '<ellipse rx="40" ry="35" fill="none" stroke="' + fadedOutline + '" stroke-width="2"/><path transform="translate(0 -23) scale(.42)" d="M-8-31h16l-2 9c10 6 13 16 11 25-2 10-10 15-17 18-7-3-15-8-17-18-2-9 1-19 11-25zM0 21v11m-5 0h10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>',
      '<path d="M-40 28Q-43-24 0-35 43-24 40 28M-34 22Q-36-17 0-27 36-17 34 22" fill="none" stroke="' + fadedOutline + '" stroke-width="1.8"/><path transform="translate(0 -22) scale(.42)" d="M-21-5c0-7 10-10 14-3 4-7 14-4 14 3 0 8-14 18-14 18S-21 3-21-5Zm-15-11-2 4-5 1 4 3-1 5 4-3 4 3-1-5 4-3-5-1zM40-16l-2 4-5 1 4 3-1 5 4-3 4 3-1-5 4-3-5-1z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
      '<path d="m0-37 34 13v25Q31 24 0 38-31 24-34 1v-25Z" fill="none" stroke="' + fadedOutline + '" stroke-width="2"/><path transform="translate(0 -22) scale(.42)" d="M-16-5 0-20 16-5M-12-7v20h24V-7M-3 13V2h6v11" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>'
    ][cycle];
    var number = birthdayOrdinal(age);
    return '<g class="passport-stamp-ink" filter="' + texture + '">' + shape + '</g>' +
      stampText(number, 0, 5, 23, 'passport-stamp-number', 'font-style="italic" filter="' + texture + '"') +
      stampText('BIRTHDAY', 0, 24, 9, 'passport-stamp-copy passport-stamp-copy--spaced') +
      stampText(displayDate(event.date), 0, 40, 13, 'passport-stamp-date');
  }

  function sterilizationStampDrawing(event, instanceId) {
    var fadeId = 'neutering-fade-' + instanceId;
    var fadeMaskId = 'neutering-fade-mask-' + instanceId;
    var textureId = 'neutering-ink-texture-' + instanceId;
    var ribbonMaskId = 'neutering-ribbon-cutout-' + instanceId;
    return '<defs>' +
      '<linearGradient id="' + fadeId + '" x1="0%" y1="0%" x2="100%" y2="0%">' +
      '<stop offset="0%" stop-color="white" stop-opacity="0.62"/>' +
      '<stop offset="10%" stop-color="white" stop-opacity="1"/>' +
      '<stop offset="100%" stop-color="white" stop-opacity="1"/>' +
      '</linearGradient>' +
      '<mask id="' + fadeMaskId + '" maskUnits="objectBoundingBox" maskContentUnits="objectBoundingBox">' +
      '<rect x="0" y="0" width="1" height="1" fill="url(#' + fadeId + ')"/>' +
      '</mask>' +
      '<filter id="' + textureId + '" x="-10%" y="-10%" width="120%" height="120%">' +
      '<feTurbulence type="fractalNoise" baseFrequency="0.68" numOctaves="3" seed="24" result="noise"/>' +
      '<feColorMatrix in="noise" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.65 -0.05" result="alpha"/>' +
      '<feComposite in="SourceGraphic" in2="alpha" operator="in"/>' +
      '</filter>' +
      '<mask id="' + ribbonMaskId + '" maskUnits="userSpaceOnUse" x="-25" y="-60" width="50" height="45">' +
      '<rect x="-25" y="-60" width="50" height="45" fill="white"/>' +
      '<path d="M-13 -54V-35L-9 -32V-54Z M9 -54V-32L13 -35V-54Z" fill="black"/>' +
      '</mask></defs>' +
      '<g color="#A17A32" filter="url(#' + textureId + ')">' +
      '<g mask="url(#' + fadeMaskId + ')">' +
      '<rect x="-22" y="-65" width="44" height="8" rx="1" fill="currentColor"/>' +
      '<path d="M-19 -54H19V-35 L0 -24L-19 -35Z" fill="currentColor" mask="url(#' + ribbonMaskId + ')"/>' +
      '<circle cx="0" cy="-23" r="4" fill="none" stroke="currentColor" stroke-width="1.9"/>' +
      '<circle cx="0" cy="10" r="30" fill="none" stroke="currentColor" stroke-width="2.7"/>' +
      '<circle cx="0" cy="10" r="26" fill="none" stroke="currentColor" stroke-width="1"/>' +
      '</g>' +
      '<g transform="translate(0 4) scale(.72)" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M-16 0 L-18 -17 L-8 -10 Q0 -13 8 -10 L18 -17 L16 0 Q14 13 0 13 Q-14 13 -16 0Z"/>' +
      '<path d="M-10 -2Q-7 2 -4 -2 M4 -2Q7 2 10 -2 M-3 5Q0 8 3 5 M-21 3L-13 5 M21 3L13 5 M-21 9L-13 8 M21 9L13 8"/>' +
      '</g>' +
      '<g fill="currentColor">' +
      '<path d="M-22 3 Q-28 19 -12 27 Q-23 14 -22 3 M22 3 Q28 19 12 27 Q23 14 22 3"/>' +
      '<ellipse cx="-24" cy="9" rx="2.4" ry="4" transform="rotate(-30 -24 9)"/>' +
      '<ellipse cx="24" cy="9" rx="2.4" ry="4" transform="rotate(30 24 9)"/>' +
      '</g></g>' +
      '<g fill="currentColor" text-anchor="middle">' +
      '<text x="0" y="25" font-family="Georgia, serif" font-size="7.5" letter-spacing=".8">BRAVE KITTY</text>' +
      '<text x="0" y="53" font-family="system-ui, sans-serif" font-size="13" font-weight="650" letter-spacing="1">绝育纪念</text>' +
      '<text class="passport-stamp-date" x="0" y="66" font-family="Georgia, serif" font-size="10">' +
      esc(displayDate(event.date)) + '</text>' +
      '</g>';
  }

  function passportStampArtwork(event, fadeId, textureId, instanceId) {
    var date = displayDate(event.date);
    var texture = 'url(#' + textureId + ')';
    var outer = '<defs><linearGradient id="' + fadeId + '" x1="0%" y1="0%" x2="100%" y2="0%">' +
      '<stop offset="0%" stop-color="var(--passport-stamp-ink)" stop-opacity=".62"/>' +
      '<stop offset="10%" stop-color="var(--passport-stamp-ink)"/>' +
      '<stop offset="100%" stop-color="var(--passport-stamp-ink)"/>' +
      '</linearGradient></defs>';
    var drawing = '';
    var copy = '';
    if (event.type === 'birth') {
      drawing = '<g class="passport-stamp-ink" filter="' + texture + '">' +
        '<circle r="36" fill="none" stroke="url(#' + fadeId + ')" stroke-width="2.2"/>' +
        '<circle r="32" fill="none" stroke="currentColor" stroke-width=".9"/>' +
        '<path d="M36-20Q49-16 51-7M38-5Q51-1 52 7M36 9Q48 13 50 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
        '<path d="M-23 19A30 30 0 1 1 23 19" fill="none" stroke="currentColor" stroke-width=".9"/>' +
        '<g transform="translate(0 -3) scale(.5)">' + stampCatFace() + '</g></g>' +
        stampText('HELLO WORLD', 0, -20, 5.8, 'passport-stamp-copy', 'letter-spacing=".35"') +
        stampText('出生纪念', 0, 13, 8, 'passport-stamp-event-name') +
        stampText(date, 0, 28, 6.4, 'passport-stamp-date');
    } else if (event.type === 'arrival') {
      drawing = '<g class="passport-stamp-ink" filter="' + texture + '"><g transform="translate(0 -8)">' +
        '<path d="M-42 32V-8Q-42-42 0-42Q42-42 42-8V32H-42Z" fill="none" stroke="url(#' + fadeId + ')" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M-18 1 0-16 18 1M-14-2v12h28V-2M-4 10V5H4v5M-9 4h.2M9 4h.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>' +
        '</g></g>' + stampText('WELCOME HOME', 0, -27, 5.8, 'passport-stamp-copy', 'letter-spacing=".25"') +
        stampText('到家纪念', 0, 18, 8.5, 'passport-stamp-event-name') +
        stampText(date, 0, 37, 8.5, 'passport-stamp-date');
    } else if (event.type === 'sterilization') {
      return sterilizationStampDrawing(event, instanceId);
    } else if (event.type === 'vaccination') {
      drawing = '<g class="passport-stamp-ink" filter="' + texture + '">' +
        '<rect x="-48" y="-29" width="96" height="58" rx="3" fill="none" stroke="url(#' + fadeId + ')" stroke-width="2.2"/>' +
        '<path d="M-38-4h22m-18-6 12 12m-7-17 12 12m-13-14 5-5m-2 18-5 5m9-14-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>' +
        '<path d="M-42 18h84" fill="none" stroke="currentColor" stroke-width=".8"/>' +
        '</g>' + stampText('VACCINATED', 0, -21, 8, 'passport-stamp-copy passport-stamp-copy--spaced') +
        stampText('疫苗接种', 8, 5, 12, 'passport-stamp-event-name') +
        stampText(date, 0, 39, 13, 'passport-stamp-date');
    } else if (event.type === 'health-check') {
      drawing = '<g class="passport-stamp-ink" filter="' + texture + '">' +
        '<ellipse rx="45" ry="29" fill="none" stroke="url(#' + fadeId + ')" stroke-width="2.2"/>' +
        '<ellipse rx="40" ry="24" fill="none" stroke="currentColor" stroke-width=".9"/>' +
        '<path d="M-18-5c0-8 10-10 18-1 8-9 18-7 18 1 0 8-18 20-18 20S-18 3-18-5ZM-34 5h13l5-9 7 17 7-11h13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>' +
        '</g>' + stampText('健康体检', 0, 20, 12, 'passport-stamp-event-name') +
        stampText(date, 0, 37, 13, 'passport-stamp-date');
    } else if (event.type === 'recovery') {
      drawing = '<g class="passport-stamp-ink" filter="' + texture + '">' +
        '<path d="M-35-27Q0-40 35-27V18Q0 39-35 18Z" fill="none" stroke="url(#' + fadeId + ')" stroke-width="2"/>' +
        '<path d="M-13 0c0-7 9-9 13-2 4-7 13-5 13 2 0 7-13 15-13 15S-13 7-13 0Z" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
        '</g>' + stampText('GET WELL', 0, -17, 9, 'passport-stamp-copy passport-stamp-copy--spaced') +
        stampText('康复纪念', 0, 24, 12, 'passport-stamp-event-name') +
        stampText(date, 0, 40, 13, 'passport-stamp-date');
    } else {
      drawing = birthdayStampDrawing(event, fadeId, textureId);
    }
    return outer + drawing;
  }

  function renderGrowthStampsPage(cat, stamps, pageIndex, suffix) {
    var stampPage = Math.max(0, pageIndex - 1);
    var pageStamps = stamps.slice(
      stampPage * PASSPORT_STAMPS_PER_PAGE,
      (stampPage + 1) * PASSPORT_STAMPS_PER_PAGE
    );
    var placements = passportStampPlacements(pageStamps.length, pageStamps);
    var isLeapDayBirthday = cat.birthDate && cat.birthDate.slice(5) === '02-29';
    var filterId = 'passport-ink-texture-' + safeStampId(suffix || 'page');
    var body = '<div class="passport-stamp-heading">' +
      '<span class="growth-passport-section-label">MILESTONE COLLECTION</span>' +
      '<h3>成长印记</h3></div>' +
      (pageStamps.length ? '<svg class="passport-stamp-canvas" viewBox="0 0 340 220" role="list" ' +
        'aria-label="成长印记，第 ' + (stampPage + 1) + ' 页，共 ' + pageStamps.length + ' 枚">' +
        '<defs>' + passportStampTextureFilter(filterId) + '</defs>' +
        pageStamps.map(function (stamp, position) {
          var layout = placements[position];
          var uniqueId = safeStampId(stamp.id + '-' + suffix + '-' + position);
          var fadeId = 'passport-stamp-fade-' + uniqueId;
          var classes = 'passport-event-stamp passport-event-stamp--' + stamp.type +
            (stamp.type === 'birthday' ? ' passport-event-stamp--birthday-age-' + ((stamp.age - 1) % 6 + 1) : '');
          var aria = stamp.label + (stamp.age ? '，' + stamp.age + '岁' : '') + '，' + displayDate(stamp.date);
          return '<g class="' + classes + '" data-stamp-id="' + esc(stamp.id) +
            '" data-stamp-type="' + stamp.type + '"' + (stamp.age ? ' data-age="' + stamp.age + '"' : '') +
            '" data-layout-x="' + layout.x + '" data-layout-y="' + layout.y +
            '" data-layout-rotation="' + layout.rotation +
            '" data-layout-scale="' + layout.scale +
            '" transform="translate(' + layout.x + ' ' + layout.y + ') rotate(' + layout.rotation +
            ') scale(' + layout.scale + ')" role="listitem" aria-label="' + esc(aria) + '">' +
            '<title>' + esc(aria) + '</title>' +
            passportStampArtwork(stamp, fadeId, filterId, uniqueId) + '</g>';
        }).join('') + '</svg>' :
        '<p class="passport-empty">补充有效出生日期、到家或绝育日期后，成长印记会自动出现在这里。</p>') +
      '<p class="passport-stamp-caption">每一次成长，都值得盖上一枚印章。</p>' +
      (isLeapDayBirthday && stampPage === 0
        ? '<p class="passport-date-rule">2 月 29 日生日在非闰年按 2 月 28 日作为展示纪念日；真实出生日期不会更改。</p>' : '');
    return renderPassportPaper(body, 'profile-passport-paper--stamps', suffix);
  }

  function passportPageCount(stamps) {
    return 1 + Math.max(1, Math.ceil(stamps.length / PASSPORT_STAMPS_PER_PAGE));
  }

  function passportPageContent(cat, stamps, pageIndex, suffix) {
    return pageIndex === 0
      ? renderPassportIdentityPage(cat, suffix)
      : renderGrowthStampsPage(cat, stamps, pageIndex, suffix);
  }

  function rotatedStampBounds(box, rotation, scale) {
    var angle = rotation * Math.PI / 180;
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    var outset = 2;
    var corners = [
      [box.x - outset, box.y - outset], [box.x + box.width + outset, box.y - outset],
      [box.x + box.width + outset, box.y + box.height + outset],
      [box.x - outset, box.y + box.height + outset]
    ].map(function (point) {
      var x = point[0] * scale;
      var y = point[1] * scale;
      return {x: x * cos - y * sin, y: x * sin + y * cos};
    });
    var xs = corners.map(function (point) { return point.x; });
    var ys = corners.map(function (point) { return point.y; });
    return {
      left: Math.min.apply(Math, xs), right: Math.max.apply(Math, xs),
      top: Math.min.apply(Math, ys), bottom: Math.max.apply(Math, ys),
      points: corners
    };
  }

  function stampBoundsOverlap(left, right) {
    var polygons = [left, right];
    return !polygons.some(function (polygon, polygonIndex) {
      var other = polygons[1 - polygonIndex];
      return polygon.some(function (point, index) {
        var next = polygon[(index + 1) % polygon.length];
        var axisX = -(next.y - point.y);
        var axisY = next.x - point.x;
        var axisLength = Math.sqrt(axisX * axisX + axisY * axisY);
        if (!axisLength) return false;
        axisX /= axisLength;
        axisY /= axisLength;
        var firstProjection = polygon.map(function (vertex) {
          return vertex.x * axisX + vertex.y * axisY;
        });
        var secondProjection = other.map(function (vertex) {
          return vertex.x * axisX + vertex.y * axisY;
        });
        var firstMin = Math.min.apply(Math, firstProjection);
        var firstMax = Math.max.apply(Math, firstProjection);
        var secondMin = Math.min.apply(Math, secondProjection);
        var secondMax = Math.max.apply(Math, secondProjection);
        return firstMax <= secondMin + .5 || secondMax <= firstMin + .5;
      });
    });
  }

  function positionPassportStamps(book) {
    var svg = book.matches && book.matches('.passport-stamp-canvas')
      ? book
      : book.querySelector('.growth-passport-current .passport-stamp-canvas');
    if (!svg) return;
    var stamps = Array.prototype.slice.call(svg.querySelectorAll('.passport-event-stamp'));
    var svgRect = svg.getBoundingClientRect();
    if (!svgRect.width || !svgRect.height) return;
    var viewHeight = 220;
    var viewWidth = Math.ceil(svgRect.width / svgRect.height * viewHeight);
    svg.setAttribute('viewBox', '0 0 ' + viewWidth + ' ' + viewHeight);
    var layoutKey = JSON.stringify([
      svgRect.width.toFixed(2), svgRect.height.toFixed(2),
      stamps.map(function (stamp) {
        return [stamp.getAttribute('data-stamp-id'), stamp.getAttribute('data-stamp-type'),
          stamp.getAttribute('data-age'), stamp.textContent];
      })
    ]);
    var cachedLayout = passportStampLayouts.get(layoutKey);
    if (cachedLayout) {
      stamps.forEach(function (stamp, index) {
        Object.keys(cachedLayout[index]).forEach(function (name) {
          stamp.setAttribute(name, cachedLayout[index][name]);
        });
      });
      return;
    }
    var scalePerUnit = svgRect.height / viewHeight;
    var usableBottom = (svgRect.height - 16) / scalePerUnit;
    var stampEvents = stamps.map(function (stamp) {
      return {
        type: stamp.getAttribute('data-stamp-type'),
        age: Number(stamp.getAttribute('data-age')) || 0
      };
    });
    var placements = passportStampPlacements(stamps.length, stampEvents, viewWidth, viewHeight);
    var items = stamps.map(function (stamp, index) {
      if (typeof stamp.getBBox !== 'function') return null;
      var box = stamp.getBBox();
      var placement = placements[index];
      var type = stamp.getAttribute('data-stamp-type');
      var targetSize = type === 'sterilization' ? 1.1 :
        type === 'birthday' ? 1.05 :
          type === 'vaccination' ? .95 :
            type === 'health-check' ? .9 :
              type === 'recovery' ? .95 : 1;
      var visibleArea = (box.width + 4) * (box.height + 4);
      if (Number.isFinite(visibleArea) && visibleArea > 0) {
        placement.scale = targetSize * Math.sqrt(PASSPORT_STAMP_REFERENCE_AREA / visibleArea);
        if (stamps.length === 5 && type !== 'sterilization') placement.scale *= .9;
      }
      var bounds = rotatedStampBounds(box, placement.rotation, placement.scale);
      var date = stamp.querySelector('.passport-stamp-date');
      var dateBounds = date ? rotatedStampBounds(date.getBBox(), placement.rotation, placement.scale) : bounds;
      return {
        stamp: stamp,
        index: index,
        box: box,
        placement: placement,
        bounds: bounds,
        dateBottomOffset: dateBounds.bottom,
        area: box.width * box.height * placement.scale * placement.scale
      };
    }).filter(Boolean);
    var tallest = null;
    if (items.length === 5) {
      tallest = items.reduce(function (current, item) {
        return item.box.height / item.box.width > current.box.height / current.box.width
          ? item : current;
      }, items[0]);
    }
    var placed = [];
    var gap = 6 / scalePerUnit;
    var searchItems = items.slice().sort(function (left, right) {
      if (tallest && (left === tallest || right === tallest)) return left === tallest ? -1 : 1;
      return tallest ? left.index - right.index : right.area - left.area || left.index - right.index;
    });

    function candidatesFor(item, preferred, current) {
      var bounds = item.bounds;
      var halfWidth = (bounds.right - bounds.left) / 2;
      var halfHeight = (bounds.bottom - bounds.top) / 2;
      var centerOffsetX = (bounds.left + bounds.right) / 2;
      var centerOffsetY = (bounds.top + bounds.bottom) / 2;
      var minX = centerOffsetX - bounds.left;
      var maxX = viewWidth - bounds.right + centerOffsetX;
      var minY = centerOffsetY - bounds.top;
      var maxY = Math.min(viewHeight - bounds.bottom + centerOffsetY,
        usableBottom - item.dateBottomOffset + centerOffsetY);
      var xValues = [minX, maxX, preferred.x, viewWidth / 2];
      var yValues = [minY, maxY, preferred.y, viewHeight / 2];
      current.forEach(function (other) {
        xValues.push(other.bounds.right + gap + halfWidth - centerOffsetX);
        xValues.push(other.bounds.left - gap - halfWidth - centerOffsetX);
        yValues.push(other.bounds.bottom + gap + halfHeight - centerOffsetY);
        yValues.push(other.bounds.top - gap - halfHeight - centerOffsetY);
      });
      for (var x = minX; x <= maxX; x += 8) xValues.push(x);
      for (var y = minY; y <= maxY; y += 8) yValues.push(y);
      var candidates = [];
      xValues.forEach(function (x) {
        yValues.forEach(function (y) {
          if (x < minX - .01 || x > maxX + .01 || y < minY - .01 || y > maxY + .01) return;
          var translateX = x - centerOffsetX;
          var translateY = y - centerOffsetY;
          var polygon = bounds.points.map(function (point) {
            return {x: point.x + translateX, y: point.y + translateY};
          });
          if (current.some(function (other) {
            return stampBoundsOverlap(polygon, other.polygon);
          })) return;
          candidates.push({
            x: x,
            y: y,
            translateX: translateX,
            translateY: translateY,
            bounds: {
              left: bounds.left + translateX,
              right: bounds.right + translateX,
              top: bounds.top + translateY,
              bottom: bounds.bottom + translateY
            },
            polygon: polygon,
            score: Math.pow(x - preferred.x, 2) + Math.pow(y - preferred.y, 2)
          });
        });
      });
      candidates.sort(function (left, right) {
        return left.score - right.score || left.y - right.y || left.x - right.x;
      });
      return candidates;
    }

    function placeNext(index) {
      if (index >= searchItems.length) return true;
      var item = searchItems[index];
      var preferred = item.placement;
      var candidates = candidatesFor(item, preferred, placed);
      for (var candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
        var candidate = candidates[candidateIndex];
        placed.push({
          item: item,
          x: candidate.x,
          y: candidate.y,
          translateX: candidate.translateX,
          translateY: candidate.translateY,
          bounds: candidate.bounds,
          polygon: candidate.polygon
        });
        if (placeNext(index + 1)) return true;
        placed.pop();
      }
      return false;
    }

    if (!placeNext(0)) {
      global.console.error('Passport stamp layout could not fit without clipping or overlap.',
        items.map(function (item) { return item.stamp.getAttribute('data-stamp-id'); }));
      return;
    }
    placed.forEach(function (position) {
      var item = position.item;
      var stamp = item.stamp;
      var placement = item.placement;
      stamp.setAttribute('data-layout-x', position.x.toFixed(2));
      stamp.setAttribute('data-layout-y', position.y.toFixed(2));
      stamp.setAttribute('data-layout-rotation', String(placement.rotation));
      stamp.setAttribute('data-layout-scale', placement.scale.toFixed(3));
      stamp.setAttribute('transform', 'translate(' + position.translateX.toFixed(2) + ' ' +
        position.translateY.toFixed(2) + ') rotate(' + placement.rotation +
        ') scale(' + placement.scale + ')');
    });
    passportStampLayouts.set(layoutKey, stamps.map(function (stamp) {
      var attributes = {};
      ['transform', 'data-layout-x', 'data-layout-y', 'data-layout-rotation', 'data-layout-scale'].forEach(function (name) {
        attributes[name] = stamp.getAttribute(name);
      });
      return attributes;
    }));
    if (passportStampLayouts.size > 32) {
      passportStampLayouts.delete(passportStampLayouts.keys().next().value);
    }
  }

  function passportPagination(pageCount) {
    var dots = [];
    for (var index = 0; index < pageCount; index++) {
      var label = index === 0 ? '身份资料页' : '成长印记页 ' + index;
      dots.push('<button type="button" data-action="passport-page-dot" data-page-index="' + index +
        '" aria-label="第 ' + (index + 1) + ' 页：' + label + '"' +
        (index === growthPassportPage ? ' aria-current="page"' : '') +
        '><span aria-hidden="true"></span></button>');
    }
    return '<nav class="growth-passport-pagination" aria-label="成长护照页码">' + dots.join('') + '</nav>';
  }

  function passportBand(cat) {
    return '<header class="profile-passport-band">' +
      '<div class="profile-passport-brand"><strong>MEOW PASSPORT</strong></div>' +
      '<span data-passport-page-number>CAT · ' + catOrdinal(cat) + '</span></header>';
  }

  function passportTurnPageContent(cat, stamps, pageIndex, suffix) {
    var identityPage = pageIndex === 0;
    return '<div class="growth-passport-flip-page ' +
      (identityPage ? 'growth-passport-flip-page--identity' : 'growth-passport-flip-page--stamps') +
      '" data-page-index="' + pageIndex + '">' +
      (identityPage ? passportBand(cat) : '') +
      passportPageContent(cat, stamps, pageIndex, suffix) + '</div>';
  }

  function passportFrame(cat, stamps, pageCount) {
    return '<article class="profile-passport-document" tabindex="0" role="group" ' +
      'data-passport-page="' + growthPassportPage + '" ' +
      'aria-keyshortcuts="Enter Space" aria-label="猫咪护照，第 ' + (growthPassportPage + 1) +
      ' 页，共 ' + pageCount + ' 页。按 Enter 或空格翻页">' + passportBand(cat) +
      '<div class="growth-passport-spread">' +
      '<div class="growth-passport-current">' +
      passportPageContent(cat, stamps, growthPassportPage, 'current') + '</div>' +
      '<div class="growth-passport-underlay" aria-hidden="true" hidden></div>' +
      '<div class="growth-passport-shadow" aria-hidden="true" hidden></div>' +
      '</div><div class="growth-passport-flip-layer" aria-hidden="true" hidden></div></article>';
  }

  function renderPassportBook(cat) {
    var stamps = passportStamps(cat);
    var pageCount = passportPageCount(stamps);
    growthPassportPage = Math.max(0, Math.min(growthPassportPage, pageCount - 1));
    return '<div class="profile-passport-main"><article class="growth-passport-book" data-page="' +
      growthPassportPage + '">' + passportFrame(cat, stamps, pageCount) +
      '</article>' + passportPagination(pageCount) + '</div>';
  }

  /* 体重圆章右缘 = 右侧生日日历卡左缘 − 4：拍立得和日历卡都有微小旋转，CSS 只能给一个近似值，
     这里按两者的实际几何量一次间距，再微调 right（只在冰箱贴首页有圆章时运行；窗口变化时重算） */
  var FRIDGE_MAGNET_GAP = 4;
  function fridgeCardLeftAt(card, y) {
    var rect = card.getBoundingClientRect();
    var matrix = global.getComputedStyle(card).transform;
    var m = matrix && matrix !== 'none' ? /matrix\(([^)]+)\)/.exec(matrix) : null;
    if (!m) return rect.left;
    var parts = m[1].split(',').map(Number), cos = parts[0], sin = parts[1];
    var w = card.offsetWidth, h = card.offsetHeight;
    var cx = (rect.left + rect.right) / 2, cy = (rect.top + rect.bottom) / 2;
    var t = ((y - cy) + (w / 2) * sin) / cos;
    t = Math.max(-h / 2, Math.min(h / 2, t));
    return cx + (-w / 2) * cos - t * sin;
  }
  function syncFridgeMagnet(root) {
    var magnet = root && root.querySelector('.cp-magnet');
    var card = root && root.querySelector('.profile-sticky-stack > :last-child');
    if (!magnet || !card || !global.getComputedStyle) return;
    magnet.style.right = '';
    var rect = magnet.getBoundingClientRect();
    var cardRect = card.getBoundingClientRect();
    if (!rect.width || rect.bottom < cardRect.top || rect.top > cardRect.bottom) return;
    var gap = fridgeCardLeftAt(card, (rect.top + rect.bottom) / 2) - rect.right;
    var right = parseFloat(global.getComputedStyle(magnet).right) || 0;
    magnet.style.right = (right - (gap - FRIDGE_MAGNET_GAP)).toFixed(2) + 'px';
  }
  /* 画品种小彩旗（见 breedBunting）。坐标都是拍立得自己的版面坐标（未旋转），SVG 的 viewBox = 拍立得宽高，所以 1 单位 = 1px，并跟着拍立得一起旋转 */
  var BUNTING_COLORS_N = BUNTING_COLORS.length;
  var BUNTING = {flagW: 17, minScale: 0.75, gap: 2.5, hookX: 12, sag: 11, hookXNear: 8, tuck: 3, clearance: 4, tipGap: 8, rowPad: 6};
  function drawFridgeBunting(root) {
    var box = root && root.querySelector('.fh-bunting');
    if (!box) return;
    var pol = box.parentElement, svg = box.querySelector('svg');
    var W = pol.offsetWidth, H = pol.offsetHeight;
    var left = pol.closest('.fh-left');
    if (left) left.style.marginBottom = '';
    if (!W || !H || !svg) return;
    var chars = Array.from(box.dataset.breed || '');
    var n = chars.length;
    // 圆章（拍立得版面坐标）和绳子两端
    var magnet = pol.querySelector('.cp-magnet');
    var mc = null;
    if (magnet && magnet.offsetWidth) {
      var anchor = magnet.offsetParent;
      var r = magnet.offsetWidth / 2;
      mc = {x: anchor.offsetLeft + magnet.offsetLeft + r, y: anchor.offsetTop + magnet.offsetTop + r, r: r};
    }
    var ex, ey;
    if (mc) {
      ex = mc.x - 0.866 * (mc.r - BUNTING.tuck); ey = mc.y + 0.5 * (mc.r - BUNTING.tuck);
    } else { ex = W - BUNTING.hookX; ey = H - 14; }
    var lx = BUNTING.hookX;
    // 拍立得整体旋转了（约 −3°），版面里同一个 y 在屏幕上左端会比右端低 ≈ 弦长 × tan3°：
    // 左挂钩的 y 按「右端系点」的屏幕高度反推，这样两端在屏幕上同高
    var tilt = 0;
    var tm = global.getComputedStyle ? /matrix\(([^)]+)\)/.exec(global.getComputedStyle(pol).transform || '') : null;
    if (tm) { var tp = tm[1].split(',').map(Number); tilt = Math.atan2(tp[1], tp[0]); }
    var ly = ey + (ex - lx) * Math.tan(tilt);
    var paw = pol.querySelector(':scope > strong > svg');
    if (paw && paw.getBoundingClientRect().width) {
      var strongEl = paw.parentElement;
      var pawLeft = strongEl.offsetLeft + paw.offsetLeft;
      var pawTop = strongEl.offsetTop + paw.offsetTop;
      // 挂钩不能压到名字左边的爪印图标：会碰到就往左移到离拍立得左缘 8
      if (Math.abs(lx - (pawLeft + paw.offsetWidth / 2)) < paw.offsetWidth / 2 + 4 && ly < pawTop + paw.offsetHeight + 4) lx = BUNTING.hookXNear;
    }
    var cxc = (lx + ex) / 2, cyc = (ly + ey) / 2 + BUNTING.sag * 2; // 二次曲线控制点：弦中点往下 2 × sag，最低点下垂 sag
    var chord = ex - lx;
    var fw = BUNTING.flagW;
    var rowLen = function (w) { return n * w + (n - 1) * BUNTING.gap; };
    if (rowLen(fw) > chord - BUNTING.rowPad * 2) {
      fw = Math.max(BUNTING.flagW * BUNTING.minScale, (chord - BUNTING.rowPad * 2 - (n - 1) * BUNTING.gap) / n);
    }
    var fh = fw * 1.65;
    var curve = function (x) {
      var t = Math.max(0, Math.min(1, (x - lx) / chord));
      var y = (1 - t) * (1 - t) * ly + 2 * t * (1 - t) * cyc + t * t * ey;
      var dy = 2 * (1 - t) * (cyc - ly) + 2 * t * (ey - cyc);
      return {x: x, y: y, angle: Math.atan2(dy, chord)};
    };
    var shape = function (cx0, i) {
      var c = curve(cx0), cos = Math.cos(c.angle), sin = Math.sin(c.angle);
      var local = [[-fw / 2, 0], [fw / 2, 0], [fw / 2, fh * 0.55], [0, fh], [-fw / 2, fh * 0.55]];
      return {c: c, points: local.map(function (p) { return {x: c.x + p[0] * cos - p[1] * sin, y: c.y + p[0] * sin + p[1] * cos}; }), i: i};
    };
    var flagsAt = function (start) {
      return chars.map(function (ch, i) { return shape(start + i * (fw + BUNTING.gap) + fw / 2, i); });
    };
    var tooClose = function (flags) {
      if (!mc) return false;
      return flags.some(function (f) {
        return f.points.some(function (p) { return Math.hypot(p.x - mc.x, p.y - mc.y) - mc.r < BUNTING.clearance; });
      });
    };
    // 居中；最右边的旗子离圆章不足 4 时，旗子在绳子上整体往左挪（不缩小）
    var start = W / 2 - rowLen(fw) / 2; // 旗子行以名字（拍立得中线）为中心
    var flags = flagsAt(start);
    while (tooClose(flags) && start > lx + BUNTING.rowPad) { start -= 0.5; flags = flagsAt(start); }
    var out = '<path d="M' + lx.toFixed(1) + ' ' + ly.toFixed(1) + ' Q' + cxc.toFixed(1) + ' ' + cyc.toFixed(1) + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1) +
      '" stroke="#C99A72" stroke-width="1.4" fill="none"/><circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="2.2" fill="#C99A72"/>';
    flags.forEach(function (f) {
      out += '<g transform="translate(' + f.c.x.toFixed(1) + ' ' + f.c.y.toFixed(1) + ') rotate(' + (f.c.angle * 180 / Math.PI).toFixed(1) + ')">' +
        '<polygon points="' + (-fw / 2).toFixed(1) + ',0 ' + (fw / 2).toFixed(1) + ',0 ' + (fw / 2).toFixed(1) + ',' + (fh * 0.55).toFixed(1) + ' 0,' + fh.toFixed(1) + ' ' +
        (-fw / 2).toFixed(1) + ',' + (fh * 0.55).toFixed(1) + '" fill="' + BUNTING_COLORS[f.i % BUNTING_COLORS_N] + '"/>' +
        '<text x="0" y="' + (fh * 0.38).toFixed(1) + '" text-anchor="middle" font-size="' + (fw * 0.59).toFixed(1) + '" font-weight="800" fill="#6B3E21">' + esc(chars[f.i]) + '</text></g>';
    });
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.innerHTML = out;
    // 旗子最下面的尖角离卡片底边至少 8：不够时给左列加底部空间（不压到下一张卡）
    var board = root.querySelector('.profile-fridge-board');
    if (board && left) {
      var tip = -Infinity;
      Array.prototype.forEach.call(svg.querySelectorAll('g'), function (g) { tip = Math.max(tip, g.getBoundingClientRect().bottom); });
      var room = board.getBoundingClientRect().bottom - tip;
      if (room < BUNTING.tipGap) left.style.marginBottom = (16 + Math.ceil(BUNTING.tipGap - room)) + 'px';
    }
  }
  var fridgeMagnetBound = false;
  function bindFridgeMagnet(root) {
    if (!root || !(root.querySelector('.cp-magnet') || root.querySelector('.fh-bunting'))) return;
    syncFridgeMagnet(root); drawFridgeBunting(root);
    if (global.requestAnimationFrame) global.requestAnimationFrame(function () { syncFridgeMagnet(root); drawFridgeBunting(root); });
    if (fridgeMagnetBound || !global.addEventListener) return;
    fridgeMagnetBound = true;
    global.addEventListener('resize', function () {
      var content = document.getElementById('profileContent');
      syncFridgeMagnet(content); drawFridgeBunting(content);
    });
  }

  function syncPassportDimensions(book) {
    if (!book) return;
    var spread = book.querySelector('.growth-passport-spread');
    if (!spread) return;
    var documentNode = book.querySelector('.profile-passport-document');
    var computed = documentNode && global.getComputedStyle ? global.getComputedStyle(documentNode) : null;
    var borderTop = computed ? parseFloat(computed.borderTopWidth) || 0 : 1;
    var borderBottom = computed ? parseFloat(computed.borderBottomWidth) || 0 : 1;
    var height = Math.max(0, 250 - borderTop - borderBottom -
      (growthPassportPage === 0 ? 44 : 0));
    book.style.setProperty('--passport-sheet-height', height + 'px');
    spread.style.height = height + 'px';
    if (!spread.clientWidth) {
      return;
    }
    positionPassportStamps(book);
  }

  function updatePassportIndicators(book, pageIndex, pageCount, preserveDocumentPage) {
    book.dataset.page = pageIndex;
    var documentNode = book.querySelector('.profile-passport-document');
    if (documentNode) {
      if (!preserveDocumentPage) documentNode.setAttribute('data-passport-page', String(pageIndex));
      documentNode.setAttribute('aria-label', '猫咪护照，第 ' + (pageIndex + 1) +
        ' 页，共 ' + pageCount + ' 页。按 Enter 或空格翻页');
    }
    Array.prototype.forEach.call(book.querySelectorAll('.growth-passport-pagination button'), function (dot, index) {
      if (index === pageIndex) dot.setAttribute('aria-current', 'page');
      else dot.removeAttribute('aria-current');
    });
  }

  function updatePassportPage(preserveContent) {
    var root = document.getElementById('profileContent');
    var book = root && root.querySelector('.growth-passport-book');
    var cat = currentCat();
    if (!book || !cat) return;
    var stamps = passportStamps(cat);
    var pageCount = passportPageCount(stamps);
    growthPassportPage = Math.max(0, Math.min(growthPassportPage, pageCount - 1));
    var current = book.querySelector('.growth-passport-current');
    if (current && !preserveContent) current.innerHTML = passportPageContent(cat, stamps, growthPassportPage, 'current');
    updatePassportIndicators(book, growthPassportPage, pageCount);
    if (!preserveContent) syncPassportDimensions(book);
  }

  function copyPassportStampLayout(source, target) {
    var sourceCanvas = source.querySelector('.passport-stamp-canvas');
    var targetCanvas = target.querySelector('.passport-stamp-canvas');
    if (!sourceCanvas || !targetCanvas) return;
    targetCanvas.setAttribute('viewBox', sourceCanvas.getAttribute('viewBox'));
    var sourceStamps = sourceCanvas.querySelectorAll('.passport-event-stamp');
    var targetStamps = targetCanvas.querySelectorAll('.passport-event-stamp');
    Array.prototype.forEach.call(targetStamps, function (stamp, index) {
      var original = sourceStamps[index];
      if (!original || original.getAttribute('data-stamp-id') !== stamp.getAttribute('data-stamp-id')) return;
      ['transform', 'data-layout-x', 'data-layout-y', 'data-layout-rotation', 'data-layout-scale'].forEach(function (name) {
        stamp.setAttribute(name, original.getAttribute(name));
      });
    });
  }

  function updatePassportFlip(state, progress) {
    state.progress = Math.max(0, Math.min(1, progress));
    var angle = -180 * state.progress;
    state.sheet.style.transform = 'rotateX(' + angle.toFixed(2) + 'deg)';
  }

  function finishPassportTurn(commit, expectedState) {
    var state = passportTurnState;
    if (!state || (expectedState && state !== expectedState)) return;
    if (state.timeout) global.clearTimeout(state.timeout);
    if (state.frame && global.cancelAnimationFrame) global.cancelAnimationFrame(state.frame);
    if (state.indicatorFrame && global.cancelAnimationFrame) global.cancelAnimationFrame(state.indicatorFrame);
    if (state.transitionHandler && state.sheet) {
      state.sheet.removeEventListener('transitionend', state.transitionHandler);
    }
    if (state.sheet) state.sheet.style.transition = '';
    passportTurnState = null;
    growthPassportPage = commit ? state.to : state.from;
    var current = state.book.querySelector('.growth-passport-current');
    var underlay = state.book.querySelector('.growth-passport-underlay');
    var shadow = state.book.querySelector('.growth-passport-shadow');
    var flipLayer = state.book.querySelector('.growth-passport-flip-layer');
    if (current) {
      if (commit) current.innerHTML = passportPageContent(state.cat, state.stamps, state.to, 'current');
      current.style.visibility = '';
    }
    if (underlay) {
      underlay.hidden = true;
      underlay.innerHTML = '';
      underlay.style.top = '';
      underlay.style.height = '';
      underlay.style.bottom = '';
    }
    if (shadow) {
      shadow.classList.remove('is-active');
      shadow.hidden = true;
    }
    if (flipLayer) {
      flipLayer.hidden = true;
      flipLayer.innerHTML = '';
      flipLayer.style.height = '';
    }
    updatePassportPage(true);
    syncPassportDimensions(state.book);
    var documentNode = state.book.querySelector('.profile-passport-document');
    if (documentNode) {
      documentNode.classList.remove('is-turning', 'is-turning-to-identity');
    }
  }

  function animatePassportTurn(targetProgress, duration) {
    var state = passportTurnState;
    if (!state) return;
    var distance = Math.abs(targetProgress - state.progress);
    if (!distance) {
      finishPassportTurn(targetProgress >= 1, state);
      return;
    }
    if ((global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
        typeof global.requestAnimationFrame !== 'function') {
      updatePassportFlip(state, targetProgress);
      finishPassportTurn(targetProgress >= 1, state);
      return;
    }
    var transitionDuration = Math.max(1, duration * distance);
    state.transitionHandler = function (event) {
      if (event.target !== state.sheet || event.propertyName !== 'transform') return;
      finishPassportTurn(targetProgress >= 1, state);
    };
    state.sheet.addEventListener('transitionend', state.transitionHandler);
    state.sheet.style.transition = 'transform ' + transitionDuration +
      'ms cubic-bezier(0.22, 0.61, 0.36, 1)';
    // Commit the starting transform before scheduling the end transform.
    state.sheet.getBoundingClientRect();
    state.timeout = global.setTimeout(function () {
      finishPassportTurn(targetProgress >= 1, state);
    }, transitionDuration + 120);
    state.frame = global.requestAnimationFrame(function () {
      state.frame = 0;
      if (passportTurnState !== state) return;
      updatePassportFlip(state, targetProgress);
      if (targetProgress < 1 || !global.getComputedStyle) return;
      function syncVisiblePage() {
        state.indicatorFrame = 0;
        if (passportTurnState !== state) return;
        var transform = global.getComputedStyle(state.sheet).transform;
        var matrix = /^matrix3d\(([^)]+)\)$/.exec(transform);
        // The front face turns away when the vertical matrix component crosses zero.
        if (matrix && Number(matrix[1].split(',')[5]) <= 0) {
          updatePassportIndicators(state.book, state.to, passportPageCount(state.stamps), true);
          return;
        }
        state.indicatorFrame = global.requestAnimationFrame(syncVisiblePage);
      }
      state.indicatorFrame = global.requestAnimationFrame(syncVisiblePage);
    });
  }

  function beginPassportTurn(targetPage) {
    if (passportTurnState) return null;
    var root = document.getElementById('profileContent');
    var book = root && root.querySelector('.growth-passport-book');
    var cat = currentCat();
    if (!book || !cat || targetPage < 0) return null;
    var stamps = passportStamps(cat);
    var pageCount = passportPageCount(stamps);
    if (targetPage >= pageCount || targetPage === growthPassportPage) return null;
    var current = book.querySelector('.growth-passport-current');
    var underlay = book.querySelector('.growth-passport-underlay');
    var shadow = book.querySelector('.growth-passport-shadow');
    var layer = book.querySelector('.growth-passport-flip-layer');
    var sequence = ++passportTurnSequence;
    var sheetHeight = parseFloat(book.style.getPropertyValue('--passport-sheet-height')) || 0;
    var flipHeight = sheetHeight + (growthPassportPage === 0 ? 44 : 0);
    var documentNode = book.querySelector('.profile-passport-document');
    var frontContent = passportTurnPageContent(cat, stamps, growthPassportPage, 'turn-' + sequence + '-front');
    var backContent = passportTurnPageContent(cat, stamps, targetPage, 'turn-' + sequence + '-back');
    underlay.innerHTML = passportTurnPageContent(cat, stamps, targetPage, 'turn-' + sequence + '-underlay');
    underlay.style.top = growthPassportPage === 0 && targetPage !== 0 ? '-44px' : '0px';
    underlay.style.height = flipHeight + 'px';
    underlay.style.bottom = 'auto';
    underlay.hidden = false;
    positionPassportStamps(underlay.querySelector('.passport-stamp-canvas') || underlay);
    shadow.hidden = false;
    shadow.classList.add('is-active');
    layer.innerHTML = '<div class="growth-passport-flip-sheet">' +
      '<div class="growth-passport-flip-face growth-passport-flip-front">' + frontContent + '</div>' +
      '<div class="growth-passport-flip-face growth-passport-flip-back">' + backContent + '</div></div>';
    layer.style.height = flipHeight + 'px';
    layer.hidden = false;
    copyPassportStampLayout(current, layer.querySelector('.growth-passport-flip-front'));
    copyPassportStampLayout(underlay, layer.querySelector('.growth-passport-flip-back'));
    if (documentNode) {
      documentNode.classList.add('is-turning');
      if (targetPage === 0) documentNode.classList.add('is-turning-to-identity');
    }
    current.style.visibility = 'hidden';
    var state = {
      book: book,
      cat: cat,
      stamps: stamps,
      from: growthPassportPage,
      to: targetPage,
      sheet: layer.querySelector('.growth-passport-flip-sheet'),
      progress: 0,
      timeout: 0,
      frame: 0,
      indicatorFrame: 0,
      transitionHandler: null
    };
    passportTurnState = state;
    updatePassportFlip(state, 0);
    return state;
  }

  function turnPassportTo(targetPage) {
    if (!beginPassportTurn(targetPage)) return;
    animatePassportTurn(1, 560);
  }

  function advancePassportPage() {
    var cat = currentCat();
    if (!cat || passportTurnState) return;
    var pageCount = passportPageCount(passportStamps(cat));
    if (pageCount < 2) return;
    turnPassportTo((growthPassportPage + 1) % pageCount);
  }

  function renderPassportHome(cat, weights) {
    return '<div class="profile-home profile-home--passport">' + homeHeader(cat) +
      renderPassportBook(cat) +
      renderWeightSection(cat, weights, 'passport') + renderMedicalCard(cat, 'passport') + '</div>';
  }

  function renderHome(cat) {
    var weights = Core.sortWeights((MP.state.weightRecords || []).filter(function (row) {
      return row.catId === cat.id;
    }));
    return theme() === 'passport' ? renderPassportHome(cat, weights) : renderFridgeHome(cat, weights);
  }

  function renderEditor(cat) {
    var source = editorDraft || cat || {};
    var sterilized = source.sterilized === true;
    var sterilizedValue = source.sterilized === true ? 'true' : source.sterilized === false ? 'false' : '';
    var hasPhoto = Boolean(source.photoAttachmentId || stagedPhotoId || stagedPhotoUrl);
    var filledCount = function (values) { return values.filter(function (value) { return value != null && String(value).trim() !== ''; }).length; };
    var moreSummary = disclosureCountText(filledCount([source.chipNumber, source.allergies, source.notes]));
    var insuranceSummary = disclosureCountText(filledCount([source.insuranceCompany, source.insurancePercent, source.insuranceContractNumber,
      source.insuranceProduct, source.insuranceStartDate, source.insuranceEndDate]));
    var editorHeading = formBackRow('profile-back', '返回档案', 'profile-back') +
      formTitle('CAT PROFILE', editingCatId ? '编辑资料' : '创建猫咪档案');
    var editorContent = '<div class="profile-subpage profile-editor-page compact-editor fm-page">' +
      editorHeading + '<div class="profile-editor-card">' +
      '<form id="catProfileForm" class="profile-editor-form compact-form"><section class="profile-editor-photo-card" aria-label="猫咪照片">' +
      '<div class="profile-photo-editor"><div class="profile-photo-artwork">' +
      '<button type="button" class="profile-photo-polaroid" data-action="profile-photo-select" aria-label="' +
      (hasPhoto ? '点击更换猫咪照片' : '点击添加猫咪照片') + '"><span class="profile-photo-tape" aria-hidden="true"></span><span class="profile-photo-picture">' +
      profilePhoto(source, true) + (!hasPhoto ? '<span class="profile-photo-add-copy">点击添加照片</span>' : '') +
      '</span><span class="profile-photo-polaroid-caption"' + (!editingCatId ? ' data-profile-name-caption' : '') +
      ' aria-hidden="true">' + (!editingCatId ? esc(source.name || '给它起个名字') : '') + '</span></button>' +
      '<span class="profile-photo-paw" aria-hidden="true">' + lineIcon('paw', 16) + '</span>' +
      // No photo yet: the Polaroid and the camera badge both open the picker, no action row below.
      (hasPhoto ? '<button type="button" class="profile-photo-camera" data-action="profile-photo-options" ' +
        'aria-label="照片选项" aria-expanded="false" aria-controls="profilePhotoOptions">'
        : '<button type="button" class="profile-photo-camera" data-action="profile-photo-select" aria-label="添加照片">') +
      icon('camera', 15) + '</button></div>' +
      (hasPhoto ? '<div id="profilePhotoOptions" class="profile-photo-options profile-photo-options--with-remove" ' +
        'role="group" aria-label="照片操作" hidden>' +
        '<button type="button" data-action="profile-photo-select">' + icon('camera', 16) + '<span>更换照片</span></button>' +
        '<button type="button" data-action="profile-photo-remove">' + icon('trash-2', 16) +
        '<span>移除照片</span></button></div>' : '') +
      '<input id="catPhotoInput" type="file" accept="image/*" class="visually-hidden" ' +
      'tabindex="-1" aria-hidden="true"></div></section>' +
      '<section class="profile-editor-section profile-editor-basic-card compact-card fm-card" aria-labelledby="profileBasicTitle">' +
      '<h4 id="profileBasicTitle">' +
      '<span class="fm-gic">' + lineIcon('cat', 18) + '</span><span>基本资料</span></h4>' +
      '<div class="profile-form-grid"><label class="profile-field profile-field--name"><span>名字 <b>*</b></span><input class="ios-input" name="name" required maxlength="40" value="' +
      esc(source.name || '') + '" placeholder="例如：团子"><small id="profileNameError" class="profile-field-error" hidden>请填写猫咪名字</small></label>' +
      '<label class="profile-field"><span>罗马字</span><input class="ios-input" name="pinyin" value="' +
      esc(passportNamePinyin(source.name)) + '" placeholder="例如：TUANZI" readonly></label>' +
      '<label class="profile-field"><span>品种</span><input class="ios-input" name="breed" maxlength="60" value="' +
      esc(source.breed || '') + '"></label>' +
      '<label class="profile-field"><span>毛色</span><input class="ios-input" name="coatColor" maxlength="60" value="' + esc(source.coatColor || '') + '"></label>' +
      '<div class="profile-segment-pair">' +
      profileSegment('sex', '性别', source.sex, [['male', '公猫'], ['female', '母猫'], ['unknown', '未知', false]]) +
      profileSegment('sterilized', '绝育状态', sterilizedValue, [['false', '未绝育'], ['true', '已绝育']]) +
      '</div>' +
      profileDateField('birthDate', '出生日期', source.birthDate, false) +
      profileDateField('arrivalDate', '到家日期', source.arrivalDate, false) +
      profileDateField('sterilizationDate', '绝育日期', source.sterilizationDate,
        !sterilized) +
      '</div></section><section class="profile-editor-additional-card profile-editor-more-card compact-card fm-card" aria-label="更多资料">' +
      '<details class="profile-editor-disclosure profile-more-editor">' +
      editorDisclosureSummary('更多资料', lineIcon('paw', 18), moreSummary, '芯片号码 · 过敏与慢性病 · 备注') +
      '<div class="profile-editor-disclosure-content"><label class="profile-field profile-field--full"><span>芯片号码</span><input class="ios-input" name="chipNumber" maxlength="80" value="' +
      esc(source.chipNumber || '') + '"></label><label class="profile-field profile-field--full"><span>过敏与慢性病</span><textarea class="ios-input" name="allergies" rows="3" maxlength="500">' +
      esc(source.allergies || '') + '</textarea></label><label class="profile-field profile-field--full"><span>备注</span><textarea class="ios-input" name="notes" rows="3" maxlength="1000">' +
      esc(source.notes || '') + '</textarea></label></div></details></section>' +
      '<section class="profile-editor-additional-card profile-editor-insurance-card compact-card fm-card" aria-label="保险资料">' +
      '<details class="profile-editor-disclosure profile-insurance-editor">' +
      editorDisclosureSummary('保险资料', icon('lock', 18), insuranceSummary, '保险公司 · 赔付比例 · 证券编号 · 保险期间') +
      '<div class="profile-editor-disclosure-content">' +
      '<div class="profile-insurance-pair profile-field--full">' +
      '<label class="profile-field"><span>保险公司</span><input class="ios-input" name="insuranceCompany" maxlength="100" value="' + esc(source.insuranceCompany || '') + '"></label>' +
      '<label class="profile-field"><span>赔付比例</span><span class="stock-form-suffix"><input class="ios-input" name="insurancePercent" type="number" min="0" max="100" step="0.1" inputmode="decimal" value="' +
      esc(source.insurancePercent == null ? '' : source.insurancePercent) + '"><span aria-hidden="true">%</span></span></label></div>' +
      '<label class="profile-field profile-field--full"><span>保险产品</span><input class="ios-input" name="insuranceProduct" maxlength="120" placeholder="例如：70% 补偿计划" value="' +
      esc(source.insuranceProduct || '') + '"></label>' +
      '<label class="profile-field profile-field--full"><span>证券编号</span><input class="ios-input" name="insuranceContractNumber" maxlength="120" value="' +
      esc(source.insuranceContractNumber || '') + '"></label>' +
      profileDateField('insuranceStartDate', '保险开始日', source.insuranceStartDate, false, true) +
      profileDateField('insuranceEndDate', '保险结束日', source.insuranceEndDate, false, true) +
      insurancePhotoTiles(source) +
      '<p class="profile-field--full">实际赔付以保险合同及审核结果为准。</p></div></details></section>' +
      (editingCatId ? '<div class="profile-danger-zone"><button type="button" class="profile-delete-link" data-action="profile-delete">' +
        icon('trash-2', 17) + '<span>删除猫咪档案</span></button></div>' : '') +
      (!editingCatId ? '<p class="profile-form-hint">只有名字是必填项，其他资料可以慢慢补充。</p>' : '') +
      '<div class="profile-form-actions compact-footer fm-bar">' +
      '<button type="submit" class="ios-btn ios-btn-primary profile-save-button"' + (!editingCatId ? ' disabled' : '') +
      '>' + (editingCatId ? '保存' : '保存档案') + '</button></div></form>' +
      '</div></div>';
    return editorContent;
  }

  /* 整页表单共通：左上「‹ 返回」胶囊（唯一关闭入口）+ 吊牌卡标题（DESIGN-SYSTEM.md §21） */
  function formBackRow(action, label, extraClass) {
    return '<div class="form-page-bar"><button type="button" class="back-pill' + (extraClass ? ' ' + extraClass : '') + '" data-action="' + action +
      '" aria-label="' + esc(label || '返回') + '">' + lineIcon('chevron-left', 18) + '<span>' + esc(label || '返回') + '</span></button></div>';
  }

  var FORM_TAG_SUBTITLES = {
    '创建猫咪档案': '只有名字是必填，其他可以慢慢补充', '编辑资料': '修改后点底部按钮保存',
    '记录就医': '先填基本信息，其余按需展开', '编辑就医': '修改后点底部按钮保存', '就医详情': '这一次就诊的完整记录',
    '记录体重': '记下今天的体重', '编辑体重': '修改后点底部按钮保存'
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

  function renderWeightEditor(cat) {
    var record = (MP.state.weightRecords || []).find(function (row) { return row.id === editingWeightId; }) || {};
    var others = Core.sortWeights((MP.state.weightRecords || []).filter(function (row) {
      return row.catId === cat.id && row.id !== record.id;
    }));
    var lastLine = '';
    if (others.length) {
      var gap = others.length > 1 ? Number(others[0].weightKg) - Number(others[1].weightKg) : 0;
      lastLine = '<p class="fm-last">上次 ' + weightText(others[0].weightKg) + ' kg' +
        (gap ? '<span class="fm-chip">' + (gap > 0 ? '↑ +' : '↓ -') + weightText(Math.abs(gap)) + ' kg</span>' : '') + '</p>';
    }
    var weightTitle = record.id ? '编辑体重' : '记录体重';
    return '<div class="profile-edit-backdrop"><section class="profile-edit-sheet weight-sheet" role="dialog" aria-modal="true" aria-labelledby="weightSheetTitle">' +
      '<span class="profile-sheet-grab sheet-swipe-zone" aria-hidden="true"></span>' +
      '<div class="profile-editor-title-row compact-editor-header sheet-swipe-zone"><h3 id="weightSheetTitle">' + weightTitle + '</h3>' +
      '<button type="button" class="profile-editor-close" data-action="profile-back" aria-label="关闭' + weightTitle + '">' + lineIcon('close', 20) + '</button></div>' +
      '<div class="profile-subpage we-page fm-page">' +
      '<form id="weightRecordForm" class="fm-form"><section class="fm-card">' +
      '<p class="fm-sticky">同一天的多次测量会分别保留</p>' +
      '<div class="fm-row"><label class="profile-field fm-field"><span>测量日期 <b>*</b></span>' + profileDateControl('date', record.date || today(), true) + '</label>' +
      '<label class="profile-field fm-field"><span>体重（kg） <b>*</b></span><span class="fm-unit"><input name="weightKg" type="number" inputmode="decimal" min="0.1" max="30" step="0.01" required value="' +
      esc(record.weightKg == null ? '' : record.weightKg) + '" placeholder="例如 4.25" aria-label="体重（kg）"><span aria-hidden="true">kg</span></span></label></div>' +
      lastLine +
      '<label class="profile-field fm-field"><span>备注</span><textarea name="note" maxlength="500" placeholder="例如：饭后称的、刚洗完澡">' + esc(record.note || '') + '</textarea></label>' +
      (record.id ? '<button type="button" class="fm-delete profile-delete-link" data-action="weight-delete" data-id="' + esc(record.id) + '">删除这条记录</button>' : '') +
      '</section><div class="fm-bar"><button type="submit" class="ios-btn ios-btn-primary">保存体重</button></div></form></div></section></div>';
  }

  function relativeTime(date) {
    var days = Core.daysSince(date, today());
    if (days == null || days <= 0) return '今天';
    if (days <= 30) return days + ' 天前';
    if (days < 365) return Math.max(1, Math.floor(days / 30)) + ' 个月前';
    return Math.floor(days / 365) + ' 年前';
  }

  function renderPassportWeightHistory(cat, rows) {
    var latest = rows[0];
    var pawColorsFor = function (index) {
      var from = [0xD9, 0x66, 0x2F], to = [0xF2, 0xB5, 0x8C];
      var f = rows.length > 1 ? index / (rows.length - 1) : 0;
      return '#' + from.map(function (value, channel) {
        return ('0' + Math.round(value + (to[channel] - value) * f).toString(16)).slice(-2);
      }).join('');
    };
    var relative = latest ? relativeTime(latest.date) : '';
    var relativeValue = /^\d+/.exec(relative);
    var stat = function (tone, label, valueHtml) {
      return '<div class="wh-stat wh-stat--' + tone + '"><span>' + label + '</span><b>' + valueHtml + '</b></div>';
    };
    var summary = '<section class="wh-summary" aria-label="体重摘要">' +
      stat('now', esc(cat.name) + '现在', '<i>' + (latest ? esc(weightText(latest.weightKg)) : '—') + '</i>' + (latest ? '<small>kg</small>' : '')) +
      stat('count', '已称重', '<i>' + rows.length + '</i><small>次</small>') +
      stat('last', '最近一次', relativeValue ? '<i>' + relativeValue[0] + '</i><small>' + relative.slice(relativeValue[0].length).trim() + '</small>' :
        '<i>' + (relative || '—') + '</i>') + '</section>';
    var list = rows.map(function (row, index) {
      var first = index === rows.length - 1 && rows.length > 1 ? ' · 首次' : '';
      return '<li class="wh-item"><button type="button" data-action="weight-edit" data-id="' + esc(row.id) +
        '" aria-label="' + esc(row.date + '，' + row.weightKg + ' 千克，编辑记录') + '">' + pawDot(pawColorsFor(index)) +
        '<span class="wh-when"><b>' + esc(row.date) + '</b><small>' + relativeTime(row.date) + first + '</small></span>' +
        '<span class="wh-leader" aria-hidden="true"></span>' +
        '<span class="wh-weight' + (index === 0 ? ' is-latest' : '') + '">' + esc(weightText(row.weightKg)) +
        '<small>kg</small></span>' + icon('chevron-right', 14) + '</button></li>';
    }).join('');
    return '<div class="profile-subpage wh-page">' + subpageHeader('体重历史', 'profile-back', '返回档案',
      rows.length ? (cat.name || '猫咪') + ' · 从 ' + rows[rows.length - 1].date + ' 开始记录' : (cat.name || '猫咪') + ' · 还没有称重') +
      '<div class="wh-paper"><span class="wh-tape" aria-hidden="true"></span>' + summary +
      (rows.length ? '<p class="wh-hint">轻点一条记录，可以修改</p><ul class="wh-list">' + list + '</ul>' :
        '<p class="wh-empty">还没有体重记录</p>') +
      '<p class="wh-footnote">记录仅供参考，体重突然变化时请咨询兽医。</p></div></div>';
  }

  function renderHistory(cat) {
    var rows = Core.sortWeights((MP.state.weightRecords || []).filter(function (row) { return row.catId === cat.id; }));
    return renderPassportWeightHistory(cat, rows);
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

  function medicalRows(cat) {
    return (MP.state.medicalRecords || []).filter(function (row) { return row.catId === cat.id; })
      .slice().sort(function (a, b) {
        return String(b.visitDate || '').localeCompare(String(a.visitDate || '')) ||
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  }

  function medicalRecord(cat) {
    return medicalRows(cat).find(function (row) { return row.id === medicalId; });
  }

  function medicalReminder(row) {
    if (!row.followUpDate || row.reminderCompleted) return '';
    var days = Math.round((Date.parse(row.followUpDate + 'T00:00:00Z') -
      Date.parse(today() + 'T00:00:00Z')) / 86400000);
    if (!Number.isFinite(days) || (days >= 0 && (row.reminderDays == null || days > Number(row.reminderDays)))) return '';
    return days < 0 ? '复诊已逾期 ' + (-days) + ' 天' : days === 0 ? '今天复诊' : days + ' 天后复诊';
  }

  // 就医记录列表标签（猫咪档案卡 + 就医历史列表共用）：有未完成的复诊 →「待复诊 MM-DD」（跨年显示完整日期）；
  // 否则有康复状态（治疗中 / 观察中 / 已康复）→ 显示状态；「不适用」或没有 → 不显示。
  function medicalListTag(row) {
    if (row.followUpDate && !row.reminderCompleted) {
      var sameYear = String(row.followUpDate).slice(0, 4) === String(today()).slice(0, 4);
      return {text: '待复诊 ' + (sameYear ? String(row.followUpDate).slice(5) : row.followUpDate), tone: 'treating', pill: 'reminder'};
    }
    var status = row.recoveryStatus;
    if (!status || status === '不适用') return null;
    return {text: status, tone: recoveryTone[status] || 'none', pill: status === '已康复' ? 'paid' : 'pending'};
  }

  var recoveryTone = {'治疗中': 'treating', '观察中': 'treating', '已康复': 'done', '不适用': 'none'};

  function renderPassportMedicalCard(cat) {
    var rows = medicalRows(cat);
    var hasRows = rows.length > 0;
    var pending = rows.filter(function (row) { return row.followUpDate && !row.reminderCompleted; });
    var reminders = pending.filter(function (row) { return row.reminderDays != null && medicalReminder(row); });
    var yearCount = rows.filter(function (row) {
      return String(row.visitDate || '').slice(0, 4) === today().slice(0, 4);
    }).length;
    var treating = rows.filter(function (row) { return row.recoveryStatus === '治疗中'; }).length;
    var tab = function (value, label, tone) {
      return '<div class="cp-stat cp-stat--' + tone + (value ? '' : ' is-empty') + '"><strong' +
        (value ? '' : ' class="is-zero"') + '>' + value + '</strong><span>' + label + '</span></div>';
    };
    var tabs = '<div class="cp-stats" role="group" aria-label="就医统计">' + tab(yearCount, yearCount ? '本年<br>就诊' : '本年就诊', 'year') +
      tab(treating, '治疗中', 'treating') + tab(pending.length, '待复诊', 'followup') + '</div>';
    var last = rows[0];
    var note = '';
    if (last) {
      var tag = medicalListTag(last);
      note = '<button type="button" class="cp-note" data-action="medical-detail" data-id="' + esc(last.id) +
        '" title="' + esc(last.title + ' · ' + last.visitDate) + '"><span class="cp-note-tape" aria-hidden="true"></span>' +
        '<span class="cp-note-fold" aria-hidden="true"></span><span class="cp-note-text"><strong>' + esc(last.title) +
        '</strong><span class="cp-note-meta"><span><time datetime="' + esc(last.visitDate) + '">' + esc(last.visitDate) +
        '</time> · 最近就诊</span>' + (tag ? '<span class="cp-state cp-state--' + tag.tone + '">' +
        esc(tag.text) + '</span>' : '') + '</span></span>' + icon('chevron-right', 14) + '</button>';
    }
    return '<section class="cp-card cp-card--passport cp-medical' + (hasRows ? '' : ' cp-medical--empty') +
      '" aria-label="就医记录">' + paperHoles(6) +
      '<div class="cp-head"><h3>就医记录</h3>' +
      '<button type="button" class="cp-btn" data-action="medical-add"><span aria-hidden="true">+</span> 记就医</button></div>' +
      reminders.map(function (row) {
        return '<button type="button" class="cp-reminder" data-action="medical-detail" data-id="' +
          esc(row.id) + '">' + esc(medicalReminder(row) + ' · ' + row.title) + '</button>';
      }).join('') +
      (hasRows ? '<div class="cp-medical-row">' + note + tabs + '</div>' +
        '<div class="cp-medical-foot"><button type="button" class="cp-link" data-action="medical-history">就医历史 ' +
        icon('chevron-right', 16) + '</button></div>' :
        tabs + '<div class="cp-empty"><span>还没有就医记录</span>' +
        '<button type="button" data-action="medical-add">记录就医</button></div>') + '</section>';
  }

  function renderMedicalCard(cat, variant) {
    if (variant === 'passport') return renderPassportMedicalCard(cat);
    return renderFridgeMedicalCard(cat);
  }

  function renderFridgeMedicalCard(cat) {
    var rows = medicalRows(cat);
    var hasRows = rows.length > 0;
    var pending = rows.filter(function (row) { return row.followUpDate && !row.reminderCompleted; });
    var reminders = pending.filter(function (row) { return row.reminderDays != null && medicalReminder(row); });
    var yearCount = rows.filter(function (row) {
      return String(row.visitDate || '').slice(0, 4) === today().slice(0, 4);
    }).length;
    var treating = rows.filter(function (row) { return row.recoveryStatus === '治疗中'; }).length;
    var count = function (value, label, tone) {
      return '<div class="cp-stat cp-stat--' + tone + '"><strong' + (value ? '' : ' class="is-zero"') + '>' + value +
        '</strong><span>' + label + '</span></div>';
    };
    var last = rows[0];
    var lastTag = last ? medicalListTag(last) : null;
    return '<section class="cp-card cp-card--fridge cp-medical' + (hasRows ? '' : ' cp-medical--empty') + '" aria-label="就医记录">' +
      fridgeDecor('green') +
      '<div class="cp-head"><div class="cp-title"><svg width="22" height="17" viewBox="0 0 24 18" aria-hidden="true"><g transform="rotate(-28 12 9)">' +
      '<rect x="1" y="4" width="22" height="10" rx="5" fill="#F6D2B8" stroke="#E3A98A" stroke-width="1.2"/><rect x="8" y="4" width="8" height="10" fill="#FFF3E6"/></g></svg>' +
      '<h3>就医记录</h3></div><button type="button" class="cp-btn" data-action="medical-add"><span aria-hidden="true">+</span> 记就医</button></div>' +
      '<div class="cp-stats">' + count(yearCount, yearCount ? '本年<br>就诊' : '本年就诊', 'year') + count(treating, '治疗中', 'treating') +
      count(pending.length, '待复诊', 'followup') + '</div>' +
      (!hasRows ? '<div class="cp-empty"><span>还没有就医记录</span><button type="button" data-action="medical-add">记录就医</button></div>' : '') +
      reminders.map(function (row) {
        return '<button type="button" class="cp-reminder" data-action="medical-detail" data-id="' + esc(row.id) + '">' +
          esc(medicalReminder(row) + ' · ' + row.title) + '</button>';
      }).join('') +
      (hasRows ? '<div class="fh-note-wrap"><button type="button" class="cp-recent" data-action="medical-detail" data-id="' + esc(last.id) +
        '" aria-label="查看最近就诊：' + esc(last.title) + '" title="' + esc(last.title + ' · ' + last.visitDate) + '">' +
        '<span class="fh-tape fh-tape--yellow fh-tape--note" aria-hidden="true"></span><span class="fh-fold" aria-hidden="true"></span>' +
        '<span class="fh-note-icon" aria-hidden="true">' + pawSvg('#8FA84A', 19) + '</span>' +
        '<span class="cp-recent-text"><span class="cp-recent-title"><strong>' + esc(last.title) + '</strong></span>' +
        '<span class="cp-recent-date"><time datetime="' + esc(last.visitDate) + '">' + esc(last.visitDate) + '</time> 最近就诊' +
        (lastTag ? '<span class="cp-state cp-state--' + lastTag.tone + '">' + esc(lastTag.text) + '</span>' : '') + '</span></span>' +
        icon('chevron-right', 16) + '</button></div>' +
        '<div class="cp-medical-foot"><button type="button" class="cp-link" data-action="medical-history">就医历史 ' +
        icon('chevron-right', 16) + '</button></div>' : '') + '</section>';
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
    var rows = medicalRows(cat);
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
      var listTag = medicalListTag(row);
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
    var hospitals = Array.from(new Set(medicalRows(cat).map(function (item) { return item.hospital; }).filter(Boolean)));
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
        medicalField('notes', '备注', row.notes, {textarea: true, hint: '例如：恢复情况、医生建议'}), 'calendar',
        'recoveryStatus,followUpDate,reminderDays,reminderCompleted,notes', '康复状态 · 复诊日期 · 提醒',
        ['recoveryStatus', 'followUpDate', 'reminderCompleted', 'notes']) +
      (row.id ? '<button type="button" class="medical-delete-entry" data-action="medical-delete">' + Utils.iconTile('trash-2', 'danger') +
        '<span class="medical-delete-copy"><strong>删除这条就医记录</strong><small>照片和单据会一起删除</small></span></button>' : '') +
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
    var notes = row.notes != null && String(row.notes).trim() ? '<p class="medical-followup-notes">' + esc(row.notes) + '</p>' : '';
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
      if (section && mode === 'medical-detail' && saved && medicalId === saved.id) section.outerHTML = medicalFollowUpCard(saved);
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
    var row = medicalRows(currentCat()).find(function (entry) { return entry.id === id; });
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
    var cat = currentCat();
    if (!cat || medicalBusy) return;
    if (mode === 'medical-edit' && (action === 'medical-back-history' || action === 'medical-back-detail')) {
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
    if (action === 'medical-home') mode = 'home';
    else if (action === 'medical-history' || action === 'medical-back-history') mode = 'medical-history';
    else if (action === 'medical-back-detail') mode = 'medical-detail';
    else if (action === 'medical-add') {
      medicalId = ''; medicalDraftSource = {}; openMedicalAttachmentDraft(medicalDraftSource); mode = 'medical-edit';
    }
    else if (action === 'medical-detail') { medicalId = button.dataset.id; mode = 'medical-detail'; }
    else if (action === 'medical-edit') {
      var source = medicalRecord(cat);
      if (!source) return;
      medicalDraftSource = global.structuredClone(source);
      openMedicalAttachmentDraft(medicalDraftSource);
      medicalEditAnchor = button.dataset.anchor || '';
      mode = 'medical-edit';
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
          mode = 'medical-history';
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
    var cat = currentCat();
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
      mode = medicalId ? 'medical-detail' : 'medical-history';
      UI.render();
      MP.UI.showToast('就医记录已保存');
    });
    });
  }

  function render() {
    if (passportTurnState) finishPassportTurn(false);
    var root = document.getElementById('profileContent');
    var section = document.getElementById('viewProfile');
    if (!root || !section) return;
    renderGeneration++;
    var cat = currentCat();
    if (mode === 'medical-edit' && cat && cat.id === activeCatId && root.querySelector('#medicalForm')) return;
    revokeMedicalAttachmentUrls();
    medicalAttachmentGeneration++;
    activeCatId = cat ? cat.id : activeCatId;
    section.dataset.profileTheme = theme();
    section.dataset.hasCat = cat ? 'true' : 'false';
    section.dataset.profileMode = mode;
    // Subpages replace the whole view; start each one at the top so the app header is not left half scrolled off.
    if (renderedMode !== mode && !section.classList.contains('hidden-view') && global.scrollY > 0) global.scrollTo(0, 0);
    renderedMode = mode;
    if (!cat && mode !== 'edit') {
      root.innerHTML = emptyView();
      return;
    }
    if (mode === 'edit') {
      /* 切到后台再回来会触发整页重画；先把表单里刚填的内容存进草稿，以及保留各折叠区的展开状态 */
      var liveForm = root.querySelector('#catProfileForm');
      var openPanels = [];
      if (liveForm) {
        syncEditorDraft(liveForm);
        liveForm.querySelectorAll('details').forEach(function (d, index) { if (d.open) openPanels.push(index); });
      }
      root.innerHTML = renderEditor(cat);
      if (openPanels.length) root.querySelectorAll('#catProfileForm details').forEach(function (d, index) {
        if (openPanels.indexOf(index) >= 0) d.open = true;
      });
      var profileForm = root.querySelector('#catProfileForm');
      syncProfileNameControls(profileForm);
      syncEditorDisclosureSummaries(profileForm);
    }
    else if (mode === 'weight') {
      root.innerHTML = renderHome(cat) + renderWeightEditor(cat);
      weightInitialSnapshot = JSON.stringify(Array.from(new FormData(root.querySelector('#weightRecordForm')).entries()));
    }
    else if (mode === 'history') root.innerHTML = renderHistory(cat);
    else if (mode === 'medical-history') root.innerHTML = renderMedicalHistory(cat);
    else if (mode === 'medical-detail') root.innerHTML = renderMedicalDetail(cat);
    else if (mode === 'medical-edit') root.innerHTML = renderMedicalEditor(cat);
    else root.innerHTML = renderHome(cat);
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
    var passportBook = root.querySelector('.growth-passport-book');
    if (passportBook) syncPassportDimensions(passportBook);
    bindFridgeMagnet(root);
    mountProfileFormShell(root);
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
  }

  /* 整页表单：悬浮返回按钮（吊牌卡滚出后淡入）、页面路由（pushState / 系统返回 / 恢复滚动）、弹窗滚动分隔线；复用 modal.js 的共通实现（DESIGN-SYSTEM.md §22） */
  var profileFloatObserver = null;
  var PAGE_MODES = ['edit', 'medical-edit', 'medical-detail'];
  var popStay = null;
  function mountProfileFormShell(root) {
    if (profileFloatObserver) { profileFloatObserver.disconnect(); profileFloatObserver = null; }
    if (!MP.UI || typeof MP.UI.mountFormFloatBack !== 'function') return;
    var weightSheet = root.querySelector('.weight-sheet');
    if (weightSheet) MP.UI.bindScrollDivider(weightSheet, weightSheet.querySelector('.profile-editor-title-row'));
    if (PAGE_MODES.indexOf(mode) < 0) { MP.UI.leavePage(); return; }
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
    profileFloatObserver = MP.UI.mountFormFloatBack({
      button: float, tag: tag, anchor: back,
      onBack: function () { var current = root.querySelector('.form-page-bar [data-action]'); if (current) current.click(); }
    });
  }

  function discardStagedInsurance() {
    insuranceStaged.forEach(function (entry) {
      MP.Storage.attachments.discardStage(entry.id);
      if (entry.url) URL.revokeObjectURL(entry.url);
    });
    insuranceStaged = [];
  }

  function discardStagedPhoto() {
    editorSession++;
    discardStagedInsurance();
    if (stagedPhotoId) MP.Storage.attachments.discardStage(stagedPhotoId);
    stagedPhotoId = '';
    photoSelectionPending = false;
    if (stagedPhotoUrl) URL.revokeObjectURL(stagedPhotoUrl);
    stagedPhotoUrl = '';
  }

  function removeEditorPhoto() {
    if (!editorDraft) return;
    if (editorDraft.photoAttachmentId && !removedPhotoIds.includes(editorDraft.photoAttachmentId)) {
      removedPhotoIds.push(editorDraft.photoAttachmentId);
    }
    discardStagedPhoto();
    editorDraft.photoAttachmentId = '';
    editorDraft.attachmentIds = (editorDraft.attachmentIds || []).filter(function (id) {
      return !removedPhotoIds.includes(id);
    });
    UI.render();
  }

  function openEditor(cat) {
    discardStagedPhoto();
    removedPhotoIds = [];
    themeMenuOpen = false;
    themeChoicesOpen = false;
    editingCatId = cat ? cat.id : '';
    editorDraft = cat ? global.structuredClone(cat) : {};
    editorInitialSnapshot = profileSnapshot(cat || {});
    editorInitialPhotoId = cat && cat.photoAttachmentId || '';
    photoSelectionPending = false;
    mode = 'edit';
    render();
    /* 进入编辑 / 创建页不自动聚焦、不自动滚动到输入框（DESIGN-SYSTEM.md §21） */
  }

  function blobFromDataUrl(dataUrl) {
    var match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i.exec(dataUrl || '');
    if (!match) throw new Error('照片格式无效。');
    var bytes = global.atob(match[2]);
    var array = Uint8Array.from(bytes, function (character) { return character.charCodeAt(0); });
    return new Blob([array], {type: match[1]});
  }

  function syncEditorDraft(form) {
    if (!form || !editorDraft) return;
    var values = Object.fromEntries(new FormData(form).entries());
    values.sterilized = values.sterilized === 'true' ? true :
      values.sterilized === 'false' ? false : undefined;
    editorDraft = Object.assign({}, editorDraft, values);
  }

  function submitProfile(form) {
    var values = new FormData(form);
    var sterilizedValue = values.get('sterilized');
    var sterilized = sterilizedValue === 'true' ? true : sterilizedValue === 'false' ? false : undefined;
    var photoAttachmentId = editorDraft.photoAttachmentId || '';
    var attachmentIds = Array.isArray(editorDraft.attachmentIds) ? editorDraft.attachmentIds.slice() : [];
    if (stagedPhotoId) {
      photoAttachmentId = stagedPhotoId;
      if (!attachmentIds.includes(stagedPhotoId)) attachmentIds.push(stagedPhotoId);
    }
    var insuranceIds = (Array.isArray(editorDraft.insuranceAttachmentIds) ? editorDraft.insuranceAttachmentIds : []).filter(function (id) {
      return !removedPhotoIds.includes(id);
    });
    insuranceStaged.forEach(function (entry) {
      insuranceIds.push(entry.id);
      if (!attachmentIds.includes(entry.id)) attachmentIds.push(entry.id);
    });
    attachmentIds = attachmentIds.filter(function (id) { return !removedPhotoIds.includes(id); });
    var profile = {
      id: editingCatId || undefined,
      name: values.get('name'),
      breed: values.get('breed'),
      sex: values.get('sex'),
      coatColor: values.get('coatColor'),
      birthDate: values.get('birthDate'),
      arrivalDate: values.get('arrivalDate'),
      sterilized: sterilized,
      sterilizationDate: sterilized === true ? values.get('sterilizationDate')
        : sterilized === false ? '' : editorDraft.sterilizationDate || '',
      chipNumber: values.get('chipNumber'),
      allergies: values.get('allergies'),
      insuranceCompany: values.get('insuranceCompany'),
      insurancePercent: values.get('insurancePercent'),
      insuranceContractNumber: values.get('insuranceContractNumber'),
      insuranceProduct: values.get('insuranceProduct'),
      insuranceStartDate: values.get('insuranceStartDate'),
      insuranceEndDate: values.get('insuranceEndDate'),
      notes: values.get('notes'),
      photoAttachmentId: photoAttachmentId,
      insuranceAttachmentIds: insuranceIds,
      attachmentIds: attachmentIds
    };
    Core.saveProfile(profile, function (ok, error, saved) {
      if (!ok) {
        var mediaDraft = {
          photoAttachmentId: editorDraft.photoAttachmentId || '',
          insuranceAttachmentIds: (editorDraft.insuranceAttachmentIds || []).slice(),
          attachmentIds: (editorDraft.attachmentIds || []).slice()
        };
        editorDraft = Object.assign({}, editorDraft, profile, mediaDraft);
        discardStagedPhoto();
        UI.render();
        MP.UI.showToast(error || '档案保存失败。');
        return;
      }
      activeCatId = saved.id;
      discardStagedPhoto();
      removedPhotoIds = [];
      editorDraft = null;
      editorInitialSnapshot = null;
      editorInitialPhotoId = '';
      mode = 'home';
      UI.render();
      MP.UI.showToast('猫咪档案已保存');
    });
  }

  function changeTheme(value) {
    if (!MP.Storage.canMutate()) { MP.Storage.notifyWriteBlocked(); return; }
    if (!['fridge', 'passport'].includes(value)) return;
    if (theme() === value) {
      themeMenuOpen = false;
      themeChoicesOpen = false;
      UI.render();
      return;
    }
    var previous = MP.state.settings.profileTheme;
    var previousTheme = selectedProfileTheme;
    var previousPage = growthPassportPage;
    selectedProfileTheme = value;
    MP.state.settings.profileTheme = value;
    if (value === 'passport') growthPassportPage = 0;
    themeMenuOpen = false;
    themeChoicesOpen = false;
    MP.Storage.saveToStorage(false, function (ok) {
      if (!ok) {
        selectedProfileTheme = previousTheme;
        MP.state.settings.profileTheme = previous;
        growthPassportPage = previousPage;
        UI.render();
        MP.UI.showToast('主题未能保存，档案内容未更改。');
        return;
      }
      UI.render();
    });
  }

  UI.bindEvents = function () {
    var root = document.getElementById('profileContent');
    if (!root || root.dataset.bound) return;
    root.dataset.bound = 'true';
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
    root.addEventListener('focusin', function (event) {
      if (!event.target.matches('#medicalForm [data-medical-money]') || event.target.readOnly) return;
      var raw = String(event.target.value || '').replace(/,/g, '');
      if (raw !== event.target.value) event.target.value = raw;
    });
    root.addEventListener('focusout', function (event) {
      if (!event.target.matches('#medicalForm [data-medical-money]')) return;
      var formatted = Utils.formatCurrency(event.target.value, '', {plain: true});
      if (formatted && formatted !== event.target.value) event.target.value = formatted;
    });
    if (global.addEventListener) {
      global.addEventListener('resize', function () {
        if (passportTurnState) return;
        var book = root.querySelector('.growth-passport-book');
        if (book) syncPassportDimensions(book);
      }, {passive: true});
    }
    function closePhotoMenu() {
      var menu = root.querySelector('#profilePhotoOptions');
      var trigger = root.querySelector('[data-action="profile-photo-options"]');
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
    }
    if (MP.UI && typeof MP.UI.bindSheetSwipeClose === 'function') {
      MP.UI.bindSheetSwipeClose(root, function () {
        var sheetClose = root.querySelector('.weight-sheet .profile-editor-close');
        if (sheetClose) sheetClose.click();
      });
    }
    root.addEventListener('click', function (event) {
      if (passportTurnState) return;
      if (event.target.matches('.weight-sheet-backdrop, .profile-edit-backdrop')) {
        var sheetClose = root.querySelector('.weight-sheet .profile-editor-close');
        if (sheetClose) sheetClose.click();
        return;
      }
      var button = event.target.closest('[data-action]');
      if (!button) {
        closePhotoMenu();
        if (themeMenuOpen) {
          themeMenuOpen = false;
          themeChoicesOpen = false;
          UI.render();
          return;
        }
        var documentNode = event.target.closest('.profile-passport-document');
        var independentControl = event.target.closest(
          'button, a, input, select, textarea, summary, [data-action], [role="button"], [contenteditable="true"]');
        if (documentNode && !independentControl) advancePassportPage();
        return;
      }
      var action = button.dataset.action;
      if (action !== 'profile-photo-options') closePhotoMenu();
      if (action === 'medical-photo-view') event.preventDefault();
      if (action.indexOf('medical-') === 0) { handleMedicalAction(action, button, root); return; }
      if (action === 'profile-segment') {
        var select = root.querySelector('#catProfileForm select[name="' + button.dataset.field + '"]');
        if (select) {
          select.value = select.value === button.dataset.value ? '' : button.dataset.value;
          select.dispatchEvent(new select.ownerDocument.defaultView.Event('change', {bubbles: true}));
        }
      }
      else if (action === 'profile-create') openEditor(null);
      else if (action === 'profile-edit') openEditor(currentCat());
      else if (action === 'insurance-photo-select') {
        var insuranceInput = root.querySelector('#insurancePhotoInput');
        if (insuranceInput) insuranceInput.click();
      }
      else if (action === 'insurance-photo-remove' && editorDraft) {
        syncEditorDraft(root.querySelector('#catProfileForm'));
        var removeId = button.dataset.id;
        if (button.dataset.staged === 'true') {
          insuranceStaged = insuranceStaged.filter(function (entry) {
            if (entry.id !== removeId) return true;
            MP.Storage.attachments.discardStage(entry.id);
            if (entry.url) URL.revokeObjectURL(entry.url);
            return false;
          });
        } else if (!removedPhotoIds.includes(removeId)) {
          removedPhotoIds.push(removeId);
        }
        UI.render();
      }
      else if (action === 'profile-photo-select') {
        var photoInput = root.querySelector('#catPhotoInput');
        if (photoInput) photoInput.click();
      } else if (action === 'profile-photo-options') {
        var photoMenu = root.querySelector('#profilePhotoOptions');
        if (photoMenu) {
          photoMenu.hidden = !photoMenu.hidden;
          button.setAttribute('aria-expanded', String(!photoMenu.hidden));
          if (!photoMenu.hidden) {
            var firstPhotoAction = photoMenu.querySelector('button');
            if (firstPhotoAction) firstPhotoAction.focus();
          }
        }
      }
      else if (action === 'profile-menu') {
        themeMenuOpen = !themeMenuOpen;
        themeChoicesOpen = false;
        UI.render();
      }
      else if (action === 'profile-theme-menu') {
        themeChoicesOpen = !themeChoicesOpen;
        UI.render();
      }
      else if (action === 'profile-back') {
        var leaveEditor = function () {
          if (mode === 'edit') {
            discardStagedPhoto();
            editorInitialSnapshot = null;
            editorInitialPhotoId = '';
          }
          removedPhotoIds = [];
          editorDraft = null;
          themeMenuOpen = false;
          themeChoicesOpen = false;
          mode = 'home';
          UI.render();
        };
        var weightForm = mode === 'weight' && root.querySelector('#weightRecordForm');
        if (weightForm && JSON.stringify(Array.from(new FormData(weightForm).entries())) !== weightInitialSnapshot) {
          confirmDiscard('已填写的内容还没有保存，放弃后无法找回。', leaveEditor);
        }
        else if (mode === 'edit' && editorHasUnsavedChanges()) confirmDiscard('已填写的内容还没有保存，放弃后无法找回。', leaveEditor);
        else leaveEditor();
      } else if (action === 'profile-theme') changeTheme(button.dataset.theme);
      else if (action === 'profile-range-option') {
        range = button.dataset.range;
        UI.render();
      }
      else if (action === 'profile-photo-remove' && editorDraft) {
        syncEditorDraft(root.querySelector('#catProfileForm'));
        removeEditorPhoto();
      }
      else if (action === 'profile-delete') {
        var cat = currentCat();
        if (!cat) return;
        var count = (MP.state.weightRecords || []).filter(function (row) { return row.catId === cat.id; }).length;
        var medicalCount = (MP.state.medicalRecords || []).filter(function (row) { return row.catId === cat.id; }).length;
        var impact = count + ' 条体重记录、' + medicalCount + ' 条就医记录会一起删除。\n此操作不能撤销，建议先导出完整备份。\n已发布照片不会自动物理删除。';
        confirmDelete('删除「' + cat.name + '」的档案？', impact, function () {
          Core.deleteProfile(cat.id, function (ok, error) {
            if (!ok) { MP.UI.showToast(error); return; }
            discardStagedPhoto();
            editorDraft = null;
            editingCatId = '';
            removedPhotoIds = [];
            activeCatId = '';
            mode = 'home';
            UI.render();
            MP.UI.showToast('猫咪档案及关联体重、就医记录已删除');
          });
        });
      } else if (action === 'weight-add') {
        editingWeightId = '';
        mode = 'weight';
        UI.render();
      } else if (action === 'weight-edit') {
        editingWeightId = button.dataset.id;
        mode = 'weight';
        UI.render();
      } else if (action === 'weight-history') {
        mode = 'history';
        UI.render();
      } else if (action === 'passport-page-dot') {
        var targetPage = Number(button.dataset.pageIndex);
        turnPassportTo(targetPage);
      } else if (action === 'weight-delete') {
        var id = button.dataset.id;
        var weightRow = (MP.state.weightRecords || []).find(function (row) { return row.id === id; });
        var weightDetail = weightRow ? weightRow.date + ' · ' + weightText(weightRow.weightKg) + ' kg\n' : '';
        confirmDelete('删除这条体重记录？', weightDetail + '删除后无法恢复。', function () {
          Core.deleteWeight(id, function (ok, error) {
            if (!ok) { MP.UI.showToast(error); return; }
            mode = 'home';
            UI.render();
            MP.UI.showToast('体重记录已删除');
          });
        });
      }
    });
    root.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        var photoMenu = root.querySelector('#profilePhotoOptions');
        var editPage = root.querySelector('#catProfileForm, #medicalForm, #weightRecordForm');
        var editorCancel = editPage && !(photoMenu && !photoMenu.hidden) && root.querySelector('.form-page-bar [data-action], .weight-sheet .profile-editor-close');
        if (editorCancel) {
          event.preventDefault();
          editorCancel.click();
          return;
        }
        if (themeMenuOpen) {
          event.preventDefault();
          themeMenuOpen = false;
          themeChoicesOpen = false;
          UI.render();
          var menuTrigger = root.querySelector('[data-action="profile-menu"]');
          if (menuTrigger) menuTrigger.focus();
          return;
        }
      }
      var documentNode = event.target.closest && event.target.closest('.profile-passport-document');
      var independentControl = event.target.closest && event.target.closest(
        'button, a, input, select, textarea, summary, [data-action], [role="button"], [contenteditable="true"]');
      if (documentNode && !independentControl &&
          (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar')) {
        event.preventDefault();
        advancePassportPage();
        return;
      }
      var emptyProfileCard = event.target.closest && event.target.closest('.profile-empty-card[role="button"]');
      if (emptyProfileCard && (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar')) {
        event.preventDefault();
        emptyProfileCard.click();
        return;
      }
      if (event.target.matches('#catProfileForm [name="name"]') &&
          event.key === 'Enter' && !event.target.value.trim()) {
        event.preventDefault();
        showProfileNameError(event.target);
        return;
      }
      if (event.key !== 'Escape') return;
      var menu = root.querySelector('#profilePhotoOptions');
      if (!menu || menu.hidden) return;
      event.preventDefault();
      closePhotoMenu();
      var trigger = root.querySelector('[data-action="profile-photo-options"]');
      if (trigger) trigger.focus();
    });
    root.addEventListener('invalid', function (event) {
      if (event.target.matches('#catProfileForm [name="name"]')) {
        event.preventDefault();
        showProfileNameError(event.target);
        return;
      }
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
    root.addEventListener('toggle', function (event) {
      if (event.target.matches('#medicalForm details') && event.target.open) {
        event.target.querySelectorAll('textarea').forEach(resizeMedicalTextarea);
      }
    }, true);
    root.addEventListener('input', function (event) {
      if (event.target.form && event.target.form.id === 'catProfileForm') {
        syncEditorDisclosureSummaries(event.target.form);
      }
      if (event.target.matches('#catProfileForm [name="name"]')) {
        syncProfileNameControls(event.target.form);
        var profileNameError = root.querySelector('#profileNameError');
        if (event.target.value.trim() && profileNameError) {
          profileNameError.hidden = true;
          event.target.removeAttribute('aria-invalid');
          event.target.removeAttribute('aria-describedby');
        }
      }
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
        if (event.target.name === 'sterilizationDate') {
          var sterilizationDateField = document.getElementById('sterilizationDateField');
          var sterilizedControl = event.target.form.elements.namedItem('sterilized');
          if (sterilizationDateField && sterilizedControl) {
            sterilizationDateField.classList.toggle('hidden-view', sterilizedControl.value !== 'true');
          }
        }
      }
      if (event.target.matches('#medicalForm textarea')) resizeMedicalTextarea(event.target);
    });
    ['input', 'change'].forEach(function (type) {
      root.addEventListener(type, function (event) {
        var form = event.target.form;
        if (form && form.id === 'medicalForm') {
          syncMedicalForm(form);
          updateMedicalClaimWarning(form);
        }
      });
    });
    root.addEventListener('compositionend', function (event) {
      if (event.target.matches('[data-medical-filter="keyword"]')) updateMedicalSearch(event.target, root);
    });
    root.addEventListener('change', function (event) {
      if (event.target.form && event.target.form.id === 'catProfileForm') {
        syncEditorDisclosureSummaries(event.target.form);
      }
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
      if (event.target.matches('select[data-action="profile-range-select"]')) {
        range = event.target.value;
        UI.render();
      }
      if (event.target.matches('#catProfileForm [name="sterilized"]')) {
        var dateField = document.getElementById('sterilizationDateField');
        if (dateField) dateField.classList.toggle('hidden-view', event.target.value !== 'true');
      }
      if (event.target.matches('#catProfileForm select[name="sex"], #catProfileForm select[name="sterilized"]')) {
        event.target.parentElement.querySelectorAll('[data-action="profile-segment"]').forEach(function (button) {
          button.setAttribute('aria-pressed', String(button.dataset.value === event.target.value));
        });
      }
      if (event.target.id === 'insurancePhotoInput') {
        var files = Array.from(event.target.files || []);
        event.target.value = '';
        if (!files.length) return;
        var insuranceToken = editorSession;
        files.forEach(function (insuranceFile) {
          Utils.compressImageFile(insuranceFile, function (result) {
            if (insuranceToken !== editorSession || mode !== 'edit') return;
            if (!result) { MP.UI.showToast('照片无法读取，请选择另一张图片。'); return; }
            var insuranceBlob;
            try { insuranceBlob = blobFromDataUrl(result.dataUrl); }
            catch (error) { MP.UI.showToast(error.message); return; }
            MP.Storage.attachments.stage({
              fileName: 'cat-insurance-photo.jpg', mimeType: insuranceBlob.type, blob: insuranceBlob
            }).then(function (reference) {
              var kept = (editorDraft && editorDraft.insuranceAttachmentIds || []).filter(function (id) {
                return !removedPhotoIds.includes(id);
              }).length;
              if (mode !== 'edit' || insuranceToken !== editorSession || kept + insuranceStaged.length >= INSURANCE_PHOTO_LIMIT) {
                MP.Storage.attachments.discardStage(reference.id);
                return;
              }
              syncEditorDraft(document.getElementById('catProfileForm'));
              insuranceStaged.push({id: reference.id, url: URL.createObjectURL(insuranceBlob)});
              render();
            }).catch(function (error) {
              MP.UI.showToast('照片暂存失败：' + (error.message || '请重试。'));
            });
          });
        });
        return;
      }
      if (event.target.id === 'catPhotoInput') {
        var file = event.target.files && event.target.files[0];
        if (!file) return;
        var token = ++renderGeneration;
        photoSelectionPending = true;
        Utils.compressImageFile(file, function (result) {
          if (token !== renderGeneration) return;
          if (!result) {
            photoSelectionPending = false;
            MP.UI.showToast('照片无法读取，请选择另一张图片。');
            return;
          }
          var blob;
          try { blob = blobFromDataUrl(result.dataUrl); }
          catch (error) {
            photoSelectionPending = false;
            MP.UI.showToast(error.message);
            return;
          }
          MP.Storage.attachments.stage({
            fileName: 'cat-profile-photo.jpg', mimeType: blob.type, blob: blob
          }).then(function (reference) {
            if (mode !== 'edit' || token !== renderGeneration) {
              MP.Storage.attachments.discardStage(reference.id);
              return;
            }
            syncEditorDraft(document.getElementById('catProfileForm'));
            discardStagedPhoto();
            stagedPhotoId = reference.id;
            stagedPhotoUrl = URL.createObjectURL(blob);
            render();
          }).catch(function (error) {
            if (token === renderGeneration) {
              photoSelectionPending = false;
              MP.UI.showToast('照片暂存失败：' + (error.message || '请重试。'));
            }
          });
        });
      }
    });
    root.addEventListener('submit', function (event) {
      event.preventDefault();
      if (event.target.id === 'medicalForm') { submitMedical(event.target); return; }
      if (event.target.id === 'catProfileForm') submitProfile(event.target);
      if (event.target.id === 'weightRecordForm') {
        var form = event.target;
        var input = Object.fromEntries(new FormData(form).entries());
        input.catId = currentCat().id;
        if (editingWeightId) input.id = editingWeightId;
        input.weightKg = input.weightKg === '' ? '' : Number(input.weightKg);
        Core.saveWeight(input, function (ok, error) {
          if (!ok) { MP.UI.showToast(error); return; }
          mode = 'home';
          editingWeightId = '';
          UI.render();
          MP.UI.showToast('体重记录已保存');
        });
      }
    });
  };

  UI.render = render;
})(typeof window !== 'undefined' ? window : globalThis);
