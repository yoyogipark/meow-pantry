/* Meow Pantry UI Renderer: Pantry Cards, Quick-Feed Bar, Daily Log, Modals & Stock Operation History Drawer */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var Stats = MP.Stats;
  var UI = MP.UI = MP.UI || {};

  var toastTimer = null;

  UI.showToast = function (msg, icon, placement, action) {
    var el = document.getElementById('toastEl');
    if (!el) return;
    el.innerHTML = Utils.iconLabel(icon, msg);
    el.classList.toggle('toast-box--action', Boolean(action));
    if (action) {
      var copy = document.createElement('span');
      copy.className = 'toast-box__copy';
      while (el.firstChild) copy.appendChild(el.firstChild);
      el.appendChild(copy);
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', function () {
        button.disabled = true;
        el.classList.add('hidden-view');
        clearTimeout(toastTimer);
        action.onClick();
      }, { once: true });
      el.appendChild(button);
    }
    el.classList.toggle('toast-box--bottom', placement === 'bottom');
    el.classList.remove('hidden-view');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.add('hidden-view');
    }, action ? 5000 : 2300);
  };

  UI.purchasePackagingLabel = function (pack, unit) {
    return Utils.formatQuantity(pack.count, pack.outerUnit) + '装，' + (pack.outerUnit === unit ? '内包装' : '') +
      '共' + Utils.formatQuantity(pack.count * pack.size, unit);
  };

  UI.flavorStockText = function (item, plain, remainingView) {
    if (!item.flavors) return '';
    return item.flavors.map(function (flavor) {
      var text = flavor.name + ' ' + Utils.formatQuantity(flavor.quantity, remainingView ? '' : item.unit);
      if (Number(flavor.quantity) > 0 && flavor.openedDate) {
        var rest = flavor.openRemainFraction;
        var spec = Utils.parsePortionSpec(Utils.itemPortionSpec(item));
        var left = '';
        if (rest) {
          left = spec && Number(spec[1]) > 0 && (!spec[3] || spec[3] === item.unit)
            ? '，约余' + Utils.formatQuantity(Number(spec[1]) * rest, spec[2])
            : '，余' + Utils.formatPercent(rest * 100);
        }
        text += '（1' + item.unit + '使用中' + left + '）';
      }
      if (plain) return text;
      var escaped = Utils.escapeHtml(text);
      if (remainingView && Number(flavor.quantity) <= 0) {
        escaped = '<s class="flavor-stock-finished" aria-label="' + Utils.escapeHtml(flavor.name + ' 暂无库存') + '">' + escaped + '</s>';
      }
      if (!remainingView) return escaped;
      var badge = MP.getPalatabilityBadgeInfo({ category: item.category, palatability: flavor.palatability });
      var rating = badge
        ? '<span class="flavor-stock-rating" role="img" aria-label="' + Utils.escapeHtml(badge.label) +
          '" title="' + Utils.escapeHtml(badge.label) + '">' +
          '<span aria-hidden="true">' + Utils.escapeHtml(badge.emoji || MP.getPalatabilityEmoji(badge.key)) + '</span></span>'
        : '';
      return '<span class="flavor-stock-entry">' + rating + '<span class="flavor-stock-name">' + escaped + '</span>' +
        (badge ? '' : '<span class="flavor-stock-unrated">未测</span>') + '</span>';
    }).join(remainingView && !plain ? '' : ' · ');
  };

  UI.syncFeedDateText = function () {
    var date = document.getElementById('feedDateInput').value;
    var text = document.getElementById('feedDateInputText');
    text.textContent = Utils.formatFeedingDate(date) || date || '选择日期';
    text.classList.toggle('is-placeholder', !date);
  };

  UI.syncStaticBrandIcons = function () {
    var covers = MP.COVERS || {};
    if (covers.appIcon) {
      var appleIcon = document.getElementById('appleTouchIconLink');
      if (appleIcon && !appleIcon.getAttribute('data-keep-file')) appleIcon.href = covers.appIcon;
    }
  };

  UI.switchTab = function (tabName) {
    MP.state.activeTab = tabName;
    var views = {
      pantry: document.getElementById('viewPantry'),
      daily: document.getElementById('viewDaily'),
      stats: document.getElementById('viewStats'),
      profile: document.getElementById('viewProfile'),
      settings: document.getElementById('viewSettings')
    };
    var navs = {
      pantry: document.getElementById('navBtnPantry'),
      daily: document.getElementById('navBtnDaily'),
      stats: document.getElementById('navBtnStats'),
      profile: document.getElementById('navBtnProfile'),
      settings: document.getElementById('navBtnSettings')
    };
    Object.keys(views).forEach(function (k) {
      if (views[k]) views[k].classList.toggle('hidden-view', k !== tabName);
      if (navs[k]) navs[k].classList.toggle('active', k === tabName);
    });
    var banner = document.getElementById('unbackedBanner');
    var bannerView = tabName === 'settings' ? views.pantry : views[tabName];
    var bannerAnchor = bannerView.querySelector('.page-hero-card');
    bannerAnchor.after(banner);
    if (tabRenderers[tabName] && (staleTabs.has(tabName) || tabName === 'settings' || tabName === 'profile')) {
      renderTab(tabName);
    }
    UI.remeasure();
    window.scrollTo(0, 0);
  };

  // Hidden tabs are marked stale and rendered when they are next shown.
  var staleTabs = new Set();
  var tabRenderers = {
    pantry: function (resetMissingCategory) { UI.renderPantry(resetMissingCategory); },
    daily: function () { UI.renderDailyView(); },
    stats: function () { Stats.renderStatsView(); },
    settings: function () { UI.renderSettingsView(); },
    profile: function () { MP.CatProfileUI.render(); }
  };

  function renderTab(tabName, options) {
    staleTabs.delete(tabName);
    tabRenderers[tabName](Boolean(options && options.resetMissingCategory));
  }

  UI.renderAll = function (options) {
    var active = MP.state.activeTab;
    // Category reset updates state.catFilter, so it cannot wait for the pantry tab to be shown.
    var resetCategory = Boolean(options && options.resetMissingCategory);
    UI.renderSampleBanner();
    UI.renderHeaderProfile();
    UI.renderMedReminderBanner();
    Object.keys(tabRenderers).forEach(function (tabName) {
      staleTabs.add(tabName);
      if (tabName === active || (tabName === 'pantry' && resetCategory)) renderTab(tabName, options);
    });
  };

  UI.renderSampleBanner = function () {
    var hasSamples = MP.state.items.some(function (it) { return Boolean(it.isSample); });
    var banner = document.getElementById('sampleBanner');
    if (banner) banner.classList.toggle('hidden-view', !hasSamples);
  };

  UI.renderHeaderProfile = function () {
    // The page header no longer shows the app name or logo; kept so existing callers stay valid.
  };

  // ==================== DAILY FEEDING LOG & 1-TAP QUICK FEED BAR ====================
  function feedStockMode() {
    if (document.getElementById('feedMealSlot').value !== 'care') return 'food';
    return document.getElementById('feedForm').dataset.careType || 'medication';
  }

  function isFeedStockMatch(item, mode) {
    var group = MP.getCategoryGroup(item.category);
    return mode === 'food' ? group === 'food' : mode === 'medication' ? group === 'med' : mode === 'supplement' && group === 'supp';
  }

  function clearFeedBatchFields(mode) {
    UI.applyFeedStockSelection('');
    document.getElementById('feedCategorySelect').value = mode === 'supplement' ? 'supp' : mode === 'medication' ? 'med' : 'dry';
    ['feedBrandInput', 'feedNameInput', 'feedAmountInput'].forEach(function (id) {
      document.getElementById(id).value = '';
    });
  }

  var manualFeedDrafts = Object.create(null);
  var careAmountErrors = Object.create(null);
  var manualFeedFields = ['feedCategorySelect', 'feedBrandInput', 'feedNameInput', 'feedAmountInput', 'feedFlavorPal', 'feedManualFlavor'];

  function syncFeedBatchDisplay(item) {
    var form = document.getElementById('feedForm');
    var locked = form.dataset.productEntry === 'true' && item;
    var linked = Boolean(document.getElementById('feedItemId').value);
    var manual = !linked && form.dataset.manualProduct === 'true';
    var card = document.getElementById('feedProductCard');
    var esc = Utils.escapeHtml;
    var name = item ? [item.brand, item.name].filter(Boolean).join(' ') : '原记录批次';
    var category = item && MP.CATEGORIES[item.category]?.label || '';
    document.getElementById('feedStockField').classList.toggle('hidden-view', Boolean(locked) || manual);
    card.classList.toggle('hidden-view', !locked);
    form.querySelectorAll('[data-feed-manual]').forEach(function (field) {
      field.classList.toggle('hidden-view', !manual);
    });
    if (locked) {
      var cover = MP.getItemCoverSrc(item);
      var care = form.classList.contains('feed-care-mode');
      var label = care ? (form.dataset.careType === 'supplement' ? '营养品' : '药品') : '喂食商品';
      card.innerHTML = '<span class="feed-meal-label">' + label + '</span><div class="feed-locked-product">' +
        (cover ? '<img ' + Utils.photoAttributes(cover, item) + ' alt="">' : Utils.getCategoryIcon(item.category)) +
        '<div class="feed-locked-copy"><strong title="' + esc(name) + '">' + esc(name) + '</strong><small>' +
        esc(category + ' · ' + Utils.formatStockBalance(item)) + '</small></div>' +
        (care ? '<span class="feed-product-selected">已选定</span>' : Utils.uiIcon('lock', 16)) + '</div>';
    }

  }

  UI.populateFeedStockDropdown = function (selectedItemId) {
    var select = document.getElementById('feedStockSelect');
    var mode = feedStockMode();
    var items = MP.state.items;
    var batches = items.filter(function (item) {
      return item.quantity > 0 && isFeedStockMatch(item, mode) &&
        (!item.sourceBatchId || !items.some(function (batch) { return batch.id === item.sourceBatchId; }));
    });
    var requested = items.find(function (item) { return item.id === selectedItemId; });
    var sections = [{ label: '', group: mode === 'medication' ? 'med' : mode === 'supplement' ? 'supp' : 'food' }];
    var prompt = batches.length ? '请选择在库商品' : '暂无在库商品';
    var safe = Utils.escapeHtml;
    var options = '<option value="">记录未入库商品</option>' +
      (mode === 'food' ? '<option value="__unstocked__">记录自制 / 无品牌食物</option>' : '');
    var choices = '';
    function thumbnail(item) {
      var cover = MP.getItemCoverSrc(item);
      return '<span class="feed-batch-thumb" aria-hidden="true">' +
        (cover ? '<img ' + Utils.photoAttributes(cover, item) + ' alt="">' : '') +
        '<span' + (cover ? ' hidden' : '') + '>' + Utils.getCategoryIcon(item.category, 20) + '</span></span>';
    }
    function displayName(item) { return [item.brand, item.name].filter(Boolean).join(' '); }
    function balanceLabel(item) {
      return item.quantity > 0 ? Utils.formatStockBalance(item) : '已核销';
    }
    function states(item) {
      if (item.quantity <= 0) return [];
      var opened = Domain.isStockOpened(item);
      var badges = [{ label: opened ? '已开封' : '未开封', tone: opened ? 'opened' : 'neutral' }];
      var status = Domain.evaluateItem(item).status;
      if (status === 'expired') badges.push({ label: '已过期', tone: 'danger' });
      else if (status === 'expiring') badges.push({ label: '临期', tone: 'warning' });
      return badges;
    }
    function balanceSummary(item) {
      return [MP.CATEGORIES[item.category]?.label, balanceLabel(item)].filter(Boolean).join(' · ');
    }
    function summary(item) {
      return [balanceSummary(item)].concat(states(item).map(function (badge) { return badge.label; })).join(' · ');
    }
    function copy(item) {
      return '<span class="feed-batch-copy"><strong>' + safe(displayName(item)) + '</strong>' +
        '<span class="feed-batch-meta"><span class="feed-batch-balance">' + safe(balanceSummary(item)) + '</span>' +
        states(item).map(function (badge) {
          return '<span class="feed-batch-status feed-batch-status--' + badge.tone + '">' + badge.label + '</span>';
        }).join('') + '</span></span>';
    }
    function batchDetail(item) {
      return [Utils.formatItemSpec(item), item.batchCode,
        item.expDate ? '到期日期 ' + Utils.formatListDate(item.expDate) : '',
        item.location].filter(Boolean).join(' · ');
    }
    function label(item) { return [displayName(item), summary(item), batchDetail(item)].filter(Boolean).join(' · '); }
    sections.forEach(function (section) {
      var group = batches.filter(function (item) {
        return MP.getCategoryGroup(item.category) === section.group;
      });
      if (!group.length) return;
      var optionRows = '';
      choices += '<div data-feed-stock-section>' +
        (section.label ? '<div class="feed-stock-group-label">' + safe(section.label) + '</div>' : '');
      group.forEach(function (item) {
        var id = safe(item.id);
        var text = safe(label(item));
        optionRows += '<option value="' + id + '">' + text + '</option>';
        var search = [label(item), item.spec].concat((item.flavors || []).map(function (flavor) { return flavor.name; })).join(' ');
        choices += '<button type="button" data-feed-stock-id="' + id + '" data-feed-stock-search="' + safe(search.toLowerCase()) + '"' +
          ' title="' + text + '">' + thumbnail(item) + copy(item) +
          '<span class="feed-stock-check" aria-hidden="true">✓</span></button>';
      });
      choices += '</div>';
      options += section.label ? '<optgroup label="' + safe(section.label) + '">' + optionRows + '</optgroup>' : optionRows;
    });
    // Keep an existing record's batch reference without offering archived batches as choices.
    if (selectedItemId && (requested || select.disabled) && !batches.some(function (item) { return item.id === selectedItemId; })) {
      options += '<option hidden value="' + safe(selectedItemId) + '">' + safe(requested ? label(requested) : '原记录批次') + '</option>';
    }
    select.innerHTML = options;
    select.value = selectedItemId || '';
    if (select.selectedIndex < 0) select.value = '';
    var current = items.find(function (item) { return item.id === select.value; });
    var picker = document.getElementById('feedStockPicker');
    if (select.disabled) picker.open = false;
    var trigger = document.getElementById('feedStockPickerTrigger');
    trigger.setAttribute('aria-disabled', String(select.disabled));
    trigger.tabIndex = select.disabled ? -1 : 0;
    var selection = document.getElementById('feedStockSelection');
    trigger.classList.toggle('has-stock-selection', Boolean(current));
    if (current) {
      selection.innerHTML = thumbnail(current) + copy(current);
    } else {
      selection.textContent = selectedItemId && select.disabled ? '原记录批次' : prompt;
    }
    selection.title = current ? label(current) : selection.textContent;
    var list = document.getElementById('feedStockChoices');
    document.getElementById('feedStockResults').innerHTML = choices;
    var manualLabel = mode === 'medication' ? '记录未入库药品' : mode === 'supplement' ? '记录未入库营养品' : '记录未入库商品';
    document.getElementById('feedStockManualChoices').innerHTML =
      '<button type="button" class="feed-stock-manual-option" data-feed-stock-id=""><span aria-hidden="true">＋</span>' +
        '<span><strong>' + manualLabel + '</strong><small>' + (mode === 'food' ? '填写品牌、品名 · 不扣库存' : '填写名称、用量 · 不扣库存') + '</small></span></button>' +
      (mode === 'food' ? '<button type="button" class="feed-stock-manual-option" data-feed-stock-id="__unstocked__"><span aria-hidden="true">＋</span>' +
        '<span><strong>记录自制 / 无品牌食物</strong><small>只填食物名 · 不扣库存</small></span></button>' : '');
    list.querySelectorAll('button').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.feedStockId === select.value));
    });
    UI.filterFeedStockChoices();
    picker.querySelectorAll('.feed-batch-thumb img').forEach(function (image) {
      function showFallback() {
        image.nextElementSibling.hidden = false;
        image.remove();
      }
      image.addEventListener('error', showFallback, { once: true });
      if (image.complete && !image.naturalWidth) showFallback();
    });
  };

  UI.filterFeedStockChoices = function () {
    var query = document.getElementById('feedStockSearch').value.trim().toLowerCase();
    var list = document.getElementById('feedStockResults');
    var count = 0;
    list.querySelectorAll('[data-feed-stock-search]').forEach(function (button) {
      button.hidden = !button.dataset.feedStockSearch.includes(query);
      if (!button.hidden) count++;
    });
    list.querySelectorAll('[data-feed-stock-section]').forEach(function (section) {
      section.hidden = !section.querySelector('[data-feed-stock-search]:not([hidden])');
    });
    document.getElementById('feedStockSearchStatus').textContent = count
      ? count + ' 个在库批次'
      : query ? '暂无匹配的在库批次' : '暂无在库批次';
  };

  UI.returnToFeedStock = function () {
    var form = document.getElementById('feedForm');
    form.dataset.manualProduct = 'false';
    delete form.dataset.unstocked;
    manualFeedDrafts = Object.create(null);
    clearFeedBatchFields(feedStockMode());
    ['feedManualFlavor', 'feedFlavorPal'].forEach(function (id) { document.getElementById(id).value = ''; });
    delete document.getElementById('feedFlavorPal').dataset.manual;
    UI.syncMedReminderVisibility();
    document.getElementById('feedStockPicker').open = true;
    document.getElementById('feedStockPickerTrigger').focus();
  };

  UI.applyFeedBatchChange = function (itemId) {
    var mode = feedStockMode();
    var previous = document.getElementById('feedItemId').value;
    var item = MP.state.items.find(function (batch) { return batch.id === itemId && isFeedStockMatch(batch, mode); });
    var form = document.getElementById('feedForm');
    var wasManual = form.dataset.manualProduct === 'true';
    var unstocked = mode === 'food' && itemId === '__unstocked__';
    form.dataset.manualProduct = String(!item);
    if (!previous && item && wasManual) {
      manualFeedDrafts[mode] = manualFeedFields.map(function (id) { return document.getElementById(id).value; });
      manualFeedDrafts[mode].manualRating = Boolean(document.getElementById('feedFlavorPal').dataset.manual);
    }
    if (unstocked) {
      clearFeedBatchFields(mode);
      document.getElementById('feedCategorySelect').value = 'can';
      document.getElementById('feedDeductStock').checked = false;
    } else if (!item && previous) {
      document.getElementById('feedDeductStock').checked = false;
      clearFeedBatchFields(mode);
      var draft = manualFeedDrafts[mode];
      if (draft) {
        manualFeedFields.forEach(function (id, index) { document.getElementById(id).value = draft[index]; });
        var rating = document.getElementById('feedFlavorPal');
        if (draft.manualRating) rating.dataset.manual = '1';
        else delete rating.dataset.manual;
      }
    } else UI.applyFeedStockSelection(item?.id || '');
    form.dataset.unstocked = String(unstocked);
    if (item && item.id !== previous && (mode === 'medication' || mode === 'supplement') && !document.getElementById('feedLogEditId').value) {
      document.getElementById('feedDeductStock').checked = true;
    }
    UI.syncMedReminderVisibility();
    if (mode === 'food') UI.syncFeedSplitCanUI(item, true);
  };

  UI.syncMedReminderVisibility = function () {
    var slot = document.getElementById('feedMealSlot').value;
    var mode = feedStockMode();
    var stock = document.getElementById('feedStockSelect');
    var linkedId = document.getElementById('feedItemId').value;
    var linked = MP.state.items.find(function (item) { return item.id === linkedId; });
    if (!stock.disabled && linkedId && (!linked || !isFeedStockMatch(linked, mode))) {
      clearFeedBatchFields(mode);
      linkedId = '';
    }
    UI.populateFeedStockDropdown(linkedId);
    var cat = document.getElementById('feedCategorySelect').value;
    var meal = Utils.mealSlotOptions().find(function (option) { return option.id === slot; });
    document.getElementById('feedMealSelection').innerHTML =
      Utils.iconLabel(meal?.icon, slot === 'care' ? (mode === 'supplement' ? '营养品' : mode === 'nursing' ? '护理' : '用药') :
        meal?.label || (slot === 'other' ? '原餐次' : slot));
    document.querySelectorAll('#feedMealChoices [data-meal-slot]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.mealSlot === slot));
    });
    if (slot !== 'care') document.getElementById('feedForm').dataset.lastFoodSlot = slot;
    var box = document.getElementById('medNextReminderBox');
    var fromReminder = document.getElementById('feedForm').dataset.reminderSourceId;
    var editId = document.getElementById('feedLogEditId').value;
    var editingReminder = editId && MP.state.logs.some(function (log) {
      return log.id === editId && log.category === cat && log.nextDueDate;
    });
    box.classList.toggle('hidden-view', mode === 'supplement' ||
      !(cat === 'med' || slot === 'care' || (cat === 'supp' && (fromReminder || editingReminder))));
    syncCareForm(slot === 'care', Boolean(editId));
    UI.syncNursingOther();
    UI.syncNursingProjects();
    UI.syncFeedReminderInterval();
    UI.syncFeedDate();
  };

  UI.syncFeedDate = function () {
    var form = document.getElementById('feedForm');
    var care = document.getElementById('feedMealSlot').value === 'care';
    var input = document.getElementById('feedActualTime');
    var dateInput = document.getElementById('feedDateInput');
    var editing = Boolean(document.getElementById('feedLogEditId').value);
    input.disabled = care;
    document.getElementById('feedActualTimeField').classList.toggle('hidden-view', care);
    document.getElementById('feedCareDateField').classList.toggle('hidden-view', !care);
    document.getElementById('feedDateLabel').textContent = care ? '日期' : '归属日期';
    var actual = Utils.normalizeFeedingDateTime(input.value);
    var naturalDate = actual ? actual.slice(0, 10) : '';
    var previousNaturalDate = form.dataset.lastActualDate || '';
    if (!care && actual && previousNaturalDate && naturalDate !== previousNaturalDate) {
      form.dataset.dateManual = 'false';
      dateInput.value = Utils.getFeedingDateFromTime(input.value);
    }
    if (!editing && form.dataset.dateManual !== 'true') {
      dateInput.value = care ? form.dataset.careDate :
        Utils.getFeedingDateFromTime(input.value) || form.dataset.defaultFeedingDate;
    }
    if (actual) form.dataset.lastActualDate = naturalDate;
    document.getElementById('feedActualTimeDisplay').textContent = actual ? Utils.formatFeedingDateTime(actual) : '未填写';
    var previousDate = actual ? Utils.shiftDaysFromDate(naturalDate, -1) : '';
    var inconsistent = Boolean(actual && dateInput.value !== naturalDate && dateInput.value !== previousDate);
    var early = Boolean(actual && Number(actual.slice(11, 13)) < MP.FEEDING_DAY_START_HOUR);
    var missingLegacy = editing && !actual;
    var showAttribution = !care && (missingLegacy || inconsistent || early || (actual && dateInput.value !== naturalDate));
    var attribution = document.getElementById('feedAttribution');
    attribution.classList.remove('is-choosing');
    document.getElementById('feedAttributionChoices').classList.add('hidden-view');
    attribution.classList.toggle('hidden-view', !showAttribution);
    document.getElementById('feedDateHint').textContent = inconsistent || missingLegacy
      ? (missingLegacy ? '计入' + Utils.formatFeedingDate(dateInput.value) + ' · 未填写喂食时间' : '日期不一致，请核对')
      : '计入' + Utils.formatFeedingDate(dateInput.value);
    document.getElementById('feedAttributionChange').classList.toggle('hidden-view', missingLegacy || inconsistent || !actual);
    if (actual) {
      document.getElementById('feedAttributionChoices').innerHTML = [previousDate, naturalDate].map(function (date) {
        return '<button type="button" data-feed-attribution="' + date + '" aria-pressed="' + String(dateInput.value === date) + '"><span>' +
          Utils.formatFeedingDate(date, naturalDate) + '</span></button>';
      }).join('');
    }
    UI.syncFeedDateText();
    // Back-dated entries get an explicit notice with a way back to today.
    var reference = care ? Utils.getTodayStr() : Utils.getFeedingDate();
    var backfill = !editing && Boolean(dateInput.value) && dateInput.value !== reference;
    document.getElementById('feedBackfillBar').classList.toggle('hidden-view', !backfill);
    if (backfill) {
      document.getElementById('feedBackfillText').textContent =
        '正在补记 ' + Utils.formatFeedingDate(dateInput.value) + ' ' + Utils.getWeekdayName(dateInput.value);
    }
  };

  UI.returnFeedToToday = function () {
    var form = document.getElementById('feedForm');
    form.dataset.dateManual = 'false';
    form.dataset.careDate = Utils.getTodayStr();
    form.dataset.defaultFeedingDate = Utils.getFeedingDate();
    var now = Utils.getNowDateTimeStr().replace(' ', 'T');
    document.getElementById('feedActualTime').value = now;
    form.dataset.lastActualDate = now.slice(0, 10);
    UI.syncMedReminderVisibility();
  };

  UI.isCurrentFeedEntry = function () {
    var actual = Utils.normalizeFeedingDateTime(document.getElementById('feedActualTime').value);
    if (document.getElementById('feedMealSlot').value !== 'care' && actual) {
      return actual.slice(0, 10) === Utils.getLocalTodayStr();
    }
    return document.getElementById('feedDateInput').value ===
      (document.getElementById('feedMealSlot').value === 'care' ? Utils.getTodayStr() : Utils.getLocalTodayStr());
  };

  UI.syncFeedReminderInterval = function () {
    var form = document.getElementById('feedForm');
    var select = document.getElementById('feedNextReminderDays');
    var care = form.classList.contains('feed-care-mode');
    var nursing = form.classList.contains('feed-nursing-mode');
    var custom = care && form.dataset.careType !== 'supplement' && select.value === 'custom';
    var input = document.getElementById('feedCustomReminderDays');
    input.disabled = !custom;
    document.getElementById('feedCustomReminderDateField').classList.toggle('hidden-view', !custom);
    var date = document.getElementById('feedDateInput').value;
    var days = Number(custom ? input.value : select.value);
    var due = date && days > 0 ? Utils.addShelfLife(date, days, 'days') : '';
    var dateInput = document.getElementById('feedCustomReminderDate');
    dateInput.disabled = !custom;
    dateInput.required = custom;
    dateInput.value = custom ? due : '';
    dateInput.min = date ? Utils.addShelfLife(date, 1, 'days') : '';
    dateInput.max = date ? Utils.addShelfLife(date, 3650, 'days') : '';
    var preview = document.getElementById('feedReminderPreview');
    preview.textContent = care && due ? '将在 ' + due + ' 提醒你再次' + (nursing ? '护理' : '用药') : '';
    preview.classList.toggle('hidden-view', !preview.textContent);
    if (care) renderCareReminders(select.value, nursing, Number(form.dataset.nursingSuggestion));
  };

  function careChipContent(label) {
    var text = Utils.escapeHtml(label);
    return '<span class="care-chip-copy" data-label="' + text + '"><span>' + text + '</span></span>';
  }

  function renderCareReminders(selected, nursing, suggestion) {
    var choices = document.getElementById(nursing ? 'feedNursingReminderChoices' : 'feedMedicationReminderChoices');
    var options = nursing
      ? [['0', '不设'], ['3', '3天后'], ['7', '7天后'], ['14', '14天后'], ['30', '30天后'], ['custom', '自定义']]
      : [['0', '不设'], ['30', '30天后'], ['60', '60天后'], ['90', '90天后'], ['custom', '自定义']];
    [Number(selected), nursing ? suggestion : 0].forEach(function (days) {
      if (days > 0 && !options.some(function (option) { return option[0] === String(days); })) {
        options.splice(1, 0, [String(days), days + '天后']);
      }
    });
    var signature = JSON.stringify([options, suggestion]);
    var suggestionHint = document.getElementById('feedNursingSuggestion');
    var recommended = options.find(function (option) { return Number(option[0]) === suggestion && suggestion > 0; });
    suggestionHint.textContent = nursing && recommended ? '建议 ' + recommended[1] + ' · 多项按最短间隔' : '';
    suggestionHint.classList.toggle('hidden-view', !nursing || !recommended);
    if (choices.dataset.rendered !== signature) {
      choices.dataset.rendered = signature;
      choices.innerHTML = options.map(function (option) {
        return '<button type="button" class="care-chip" data-' + (nursing ? 'nursing' : 'medication') + '-reminder="' + option[0] + '">' +
          careChipContent(option[1]) + '</button>';
      }).join('');
    }
    Array.from(choices.children).forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset[nursing ? 'nursingReminder' : 'medicationReminder'] === selected));
    });
  }

  UI.syncNursingProjects = function (applySuggestion) {
    var form = document.getElementById('feedForm');
    if (!form.classList.contains('feed-nursing-mode')) return;
    var selected = Array.from(form.querySelectorAll('[data-nursing-project]:checked'), function (input) { return input.value; });
    var periods = selected.map(function (name) { return MP.NURSING_REMINDER_DAYS[name]; }).filter(function (days) { return days > 0; });
    var suggestion = periods.length ? Math.min(...periods) : 0;
    form.dataset.nursingSuggestion = String(suggestion);
    if (applySuggestion && !form.dataset.nursingReminderManual) setFeedReminderDays(suggestion);
    var select = document.getElementById('feedNextReminderDays');
    if (suggestion && !Array.from(select.options).some(function (option) { return Number(option.value) === suggestion; })) {
      var option = new Option(suggestion + '天后', suggestion);
      option.dataset.legacyInterval = '1';
      option.hidden = true;
      select.add(option);
    }

    var hint = document.getElementById('feedNursingHint');
    var today = Utils.getTodayStr();
    var other = document.getElementById('feedNursingOther').value.trim();
    var past = MP.state.logs.filter(function (log) { return log.date <= today && Domain.getCareType(log) === 'nursing'; });
    var lastDays = function (matcher) {
      var dates = past.filter(matcher).map(function (log) { return log.date; }).sort();
      return Utils.diffDaysBetween(dates.at(-1), today);
    };
    var agoText = function (days) { return days === 0 ? '今天已记录' : '上次 ' + days + ' 天前'; };
    var summary = [];
    selected.forEach(function (project) {
      if (project === '其他') return;
      var days = lastDays(function (log) { return log.careProjects?.includes(project); });
      if (days !== null) summary.push(project + ' ' + agoText(days));
    });
    hint.textContent = summary.join(' · ');
    hint.classList.toggle('hidden-view', !summary.length);
    var otherLast = document.getElementById('feedNursingOtherLast');
    var otherDays = lastDays(function (log) {
      return other ? log.careProjects?.includes(other) || log.careOther === other : Boolean(log.careOther);
    });
    otherLast.textContent = otherDays === null ? '' : other ? agoText(otherDays).replace('上次 ', '上次 ' + other + ' ') : agoText(otherDays);
    otherLast.classList.toggle('hidden-view', !otherLast.textContent);
  };

  UI.renderNursingProjectChoices = function () {
    var box = document.querySelector('.feed-nursing-options');
    box.innerHTML = Object.keys(MP.NURSING_PROJECTS).map(function (project) {
      return '<label class="care-chip"><input type="checkbox" value="' + Utils.escapeHtml(project) +
        '" data-nursing-project><span class="care-chip-copy" data-label="' + Utils.escapeHtml(project) + '">' +
        Utils.nursingProjectIcon(project) + '<span>' + Utils.escapeHtml(project) + '</span></span></label>';
    }).join('');
  };

  UI.syncFeedNote = function () {
    var field = document.getElementById('feedNoteField');
    if (!field.classList.contains('is-editing')) UI.syncNoteField(field, false);
  };

  UI.syncFeedPalatabilityChoices = function () {
    var select = document.getElementById('feedFlavorPal');
    var choices = document.getElementById('feedPalatabilityChoices');
    var options = Array.from(select.options).filter(function (option) { return option.value; });
    var signature = JSON.stringify(options.map(function (option) { return [option.value, option.textContent]; }));
    if (choices.dataset.rendered !== signature) {
      choices.dataset.rendered = signature;
      choices.innerHTML = options.map(function (option) {
        var emoji = MP.getPalatabilityEmoji(option.value);
        var label = option.textContent.replace(emoji, '').trim();
        return '<button type="button" class="care-chip" data-feed-palatability="' + Utils.escapeHtml(option.value) + '">' +
          '<span class="care-chip-copy feed-rating-copy">' + Utils.getPalatabilityIcon(option.value) +
          '<span>' + Utils.escapeHtml(label) + '</span></span></button>';
      }).join('');
    }
    Array.from(choices.children).forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.feedPalatability === select.value));
    });
  };

  UI.syncMedicationOutcome = function () {
    var select = document.getElementById('feedMedicationOutcome');
    var choices = document.getElementById('feedMedicationOutcomeChoices');
    var category = document.getElementById('feedForm').dataset.careType === 'supplement' ? 'supp' : 'med';
    if (!choices.childElementCount || choices.dataset.outcomeCategory !== category) {
      choices.innerHTML = Array.from(select.options).filter(function (option) { return option.value; }).map(function (option) {
        return '<button type="button" class="care-chip" data-outcome="' + Utils.escapeHtml(option.value) + '">' +
          '<span class="care-chip-copy feed-rating-copy">' + Utils.formatMedicationOutcome(option.value, category) + '</span></button>';
      }).join('');
      choices.dataset.outcomeCategory = category;
    }
    Array.from(choices.children).forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.outcome === select.value));
    });
  };

  var FEED_KIND_ICONS = { food: 'feed-paw', medication: 'ui-pill', supplement: 'ui-bottle', nursing: 'ui-scissors' };
  function feedKindIcon(kind, size) {
    return '<svg class="ui-icon" width="' + size + '" height="' + size + '" aria-hidden="true"><use href="#' + FEED_KIND_ICONS[kind] + '"></use></svg>';
  }

  UI.renderFeedKindMenuIcons = function () {
    document.querySelectorAll('[data-kind-icon]').forEach(function (box) {
      box.innerHTML = feedKindIcon(box.dataset.kindIcon, 18);
    });
  };

  // The title menu replaces the old segmented control and the "record type" picker.
  UI.selectFeedKind = function (kind) {
    var form = document.getElementById('feedForm');
    var slotField = document.getElementById('feedMealSlot');
    var care = kind !== 'food';
    if ((slotField.value === 'care') !== care) {
      var choices = Array.from(document.querySelectorAll('#feedMealChoices [data-meal-slot]'));
      var wanted = care ? 'care' : form.dataset.lastFoodSlot;
      var button = choices.find(function (choice) { return choice.dataset.mealSlot === wanted; }) ||
        choices.find(function (choice) { return (choice.dataset.mealSlot === 'care') === care; });
      if (button) button.click();
    }
    if (care && slotField.value === 'care') UI.changeFeedCareType(kind);
  };

  function syncCareForm(care, editing) {
    var form = document.getElementById('feedForm');
    var nursing = care && form.dataset.careType === 'nursing';
    var supplement = care && form.dataset.careType === 'supplement';
    if (care) delete form.dataset.unstocked;
    var unstocked = !care && form.dataset.unstocked === 'true';
    document.getElementById('feedCareTypeGroup').classList.toggle('hidden-view', !care);
    document.querySelectorAll('[data-feed-care-type]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.feedCareType === (nursing ? 'nursing' : supplement ? 'supplement' : 'medication')));
    });
    form.classList.toggle('feed-nursing-mode', nursing);
    document.getElementById('feedNursingProjects').classList.toggle('hidden-view', !nursing);
    document.getElementById('feedNursingReminderChoices').classList.toggle('hidden-view', !nursing);
    document.getElementById('feedMedicationReminderChoices').classList.toggle('hidden-view', !care || nursing || supplement);
    if (!nursing) document.getElementById('feedNursingSuggestion').classList.add('hidden-view');
    UI.syncFeedNote();
    ['feedNameInput', 'feedAmountInput'].forEach(function (id) { document.getElementById(id).required = !nursing; });
    document.getElementById('feedMealSlotLabel').textContent = care ? '记录类型' : '餐次时段';
    document.getElementById('feedReminderTitle').textContent = care ? '下次提醒' : '下次用药/驱虫提醒';
    var wasCare = form.classList.contains('feed-care-mode');
    var target = MP.state.items.find(function (item) { return item.id === document.getElementById('feedItemId').value; });
    document.getElementById('feedMedicationOutcomeLabel').textContent = '使用情况';
    UI.syncMedicationOutcome();
    var amount = document.getElementById('feedAmountInput');
    var deduct = document.getElementById('feedDeductStock');
    form.classList.toggle('feed-care-mode', care);
    if (care && !wasCare) {
      amount.dataset.foodPlaceholder = amount.placeholder;
      form.dataset.foodDeduct = String(deduct.checked);
      deduct.checked = Boolean(target && !editing);
    } else if (!care && wasCare) {
      amount.placeholder = amount.dataset.foodPlaceholder || '如 1/2、1/3、40g';
      deduct.checked = form.dataset.foodDeduct === 'true';
      if (document.getElementById('feedNextReminderDays').value === 'custom') setFeedReminderDays(0);
    }
    if (care) {
      amount.placeholder = supplement ? '如 1勺、2粒' : '如 1/2支、1支';
    }
    var kind = nursing ? 'nursing' : supplement ? 'supplement' : care ? 'medication' : 'food';
    document.getElementById('feedModalTitleText').textContent = nursing ? (editing ? '编辑护理记录' : '记录护理') :
      supplement ? (editing ? '编辑营养品记录' : '记录营养品') : care ? (editing ? '编辑用药记录' : '记录用药') :
      (editing ? '编辑每日记录' : '记录喂食');
    document.getElementById('feedModalIcon').innerHTML = feedKindIcon(kind, 22);
    form.dataset.feedKind = kind;
    document.querySelectorAll('[data-feed-kind]').forEach(function (button) {
      button.setAttribute('aria-checked', String(button.dataset.feedKind === kind));
    });
    document.getElementById('feedCardTitle').textContent = nursing ? '护理项目 可多选' : '商品批次';
    document.getElementById('feedPalatabilityField').classList.toggle('hidden-view', care);
    Array.from(document.getElementById('feedFlavorPal').options).forEach(function (option) {
      var badge = MP.getPalatabilityBadgeInfo({
        category: target?.category || document.getElementById('feedCategorySelect').value,
        palatability: option.value
      });
      option.textContent = badge ? MP.getPalatabilityEmoji(option.value) + ' ' + badge.label : '未评价';
    });
    UI.syncFeedPalatabilityChoices();
    document.getElementById('feedMedicationOutcomeField').classList.toggle('hidden-view', !care || nursing);
    document.getElementById('feedMedicationUsageModeWrap').classList.toggle('hidden-view', !care || nursing || supplement);
    document.getElementById('feedManualTitle').textContent = unstocked ? '记录自制 / 无品牌食物' :
      care ? (supplement ? '记录未入库营养品' : '记录未入库药品') : '记录未入库商品';
    document.getElementById('feedManualBrandField').classList.toggle('hidden-view', unstocked);
    document.getElementById('feedCategoryField').classList.toggle('hidden-view', care);
    document.getElementById('feedCategorySelect').querySelector('[value="med"]').disabled = unstocked;
    document.getElementById('feedNameLabel').textContent = care ? (supplement ? '营养品名称' : '药品名称') : unstocked ? '食物名称' : '商品名';
    document.getElementById('feedNameInput').placeholder = supplement ? '填写营养品名称' : care ? '如：大宠爱 / 福来恩 / 拜宠清' : unstocked ? '如 自制鸡肉鲜食' : '如 小灶猫饭';
    document.getElementById('feedBrandInput').placeholder = care ? '如：辉瑞 / 勃林格殷格翰' : '如 喵梵思';
    document.getElementById('feedStockLabel').textContent = '商品批次';
    document.getElementById('saveFeedBtn').textContent = nursing ? '保存护理记录' : supplement ? '保存营养品记录' : care ? '保存用药记录' : '保存喂食记录';
    document.getElementById('feedAmountLabel').textContent = care ? '用量' : '投喂份量';
    document.getElementById('feedNoteInput').placeholder = nursing ? '如：状态是否配合、有无异常' : care ? '如：有无呕吐、精神状态' : '如：秒光盘、兑了40ml温水、便便正常';
    document.getElementById('feedBrandInput').required = !care && !unstocked;
    document.querySelectorAll('[data-care-interval]').forEach(function (option) {
      option.hidden = !care || (!nursing && option.value !== 'custom' && !option.selected);
    });
    document.querySelectorAll('[data-nursing-interval]').forEach(function (option) { option.hidden = !nursing; });
    document.querySelectorAll('[data-medication-interval]').forEach(function (option) {
      option.hidden = nursing || (care && Number(option.value) > 90 && !option.selected);
    });
    syncFeedBatchDisplay(target);
    syncPortionChips(target, care);
    syncLastPortionChip(target, care, editing);
    UI.syncFeedSplitCanUI(target);
  };

  UI.syncNursingOther = function () {
    var checked = document.querySelector('[data-nursing-project][value="其他"]').checked;
    document.getElementById('feedNursingOtherField').classList.toggle('hidden-view', !checked);
    var other = document.getElementById('feedNursingOther');
    other.required = checked && document.getElementById('feedForm').classList.contains('feed-nursing-mode');
  };

  function loadNursingFields(log) {
    var projects = log?.careProjects || [];
    var choices = Array.from(document.querySelectorAll('[data-nursing-project]'));
    var other = log?.careOther || projects.filter(function (value) {
      return !choices.some(function (choice) { return choice.value === value; });
    }).join('、');
    choices.forEach(function (choice) {
      choice.checked = choice.value === '其他' ? Boolean(other) : projects.includes(choice.value);
    });
    document.getElementById('feedNursingOther').value = other;
    UI.syncNursingOther();
  }

  UI.changeFeedCareType = function (type) {
    var form = document.getElementById('feedForm');
    if (form.dataset.careType === type) return;
    if (document.getElementById('feedStockSelect').disabled) {
      if (document.getElementById('feedLogEditId').value) {
        UI.showToast('这条记录已关联库存，无法切换类型');
        return;
      }
      document.getElementById('feedStockSelect').disabled = false;
      form.dataset.productEntry = 'false';
    }
    var error = document.getElementById('feedAmountError');
    careAmountErrors[form.dataset.careType] = error.classList.contains('hidden-view') ? '' : error.textContent;
    form.dataset.careType = type;
    manualFeedDrafts = Object.create(null);
    delete form.dataset.nursingReminderManual;
    form.dataset.manualProduct = 'false';
    document.getElementById('feedStockSelect').value = '';
    UI.applyFeedStockSelection('');
    document.getElementById('feedCategorySelect').value = type === 'supplement' ? 'supp' : 'med';
    document.getElementById('feedStockSearch').value = '';
    ['feedBrandInput', 'feedNameInput', 'feedAmountInput', 'feedManualFlavor', 'feedMedicationOutcome', 'feedCustomReminderDays'].forEach(function (id) {
      document.getElementById(id).value = '';
    });
    setFeedReminderDays(0);
    loadNursingFields();
    UI.syncMedReminderVisibility();
    var savedError = careAmountErrors[type] || '';
    document.getElementById('feedAmountInput').setCustomValidity(savedError);
    UI.showFeedAmountError(savedError);
  };

  function feedFractionLabel(fraction, unit) {
    return Utils.formatRemainFractionText(fraction, unit, true).replace(/^余/, '') ||
      Utils.formatQuantity(fraction || 0, unit);
  }

  function feedPortionDetail(item, fraction) {
    if (UI.usesStickPortions(item)) return feedFractionLabel(fraction, item.unit);
    var usageUnit = UI.feedUsageUnit(item);
    if (usageUnit && Number(item.feedUsagePerItem) > 0) {
      return Utils.formatNumber(Number(item.feedUsagePerItem) * fraction, 2) + usageUnit;
    }
    var spec = Utils.parsePortionSpec(Utils.itemPortionSpec(item));
    if (spec && Number(spec[1]) > 0 && (!spec[3] || spec[3] === item.unit)) {
      return Utils.formatNumber(Math.round(Number(spec[1]) * fraction), 0) + spec[2];
    }
    return Utils.formatPortionNumber(fraction) + (item.unit || '件');
  }

  UI.syncFeedSplitCanUI = function (target, amountChanged) {
    var editing = Boolean(document.getElementById('feedLogEditId').value);
    var deduct = document.getElementById('feedDeductStock');
    var care = document.getElementById('feedForm').classList.contains('feed-care-mode');
    var hint = document.getElementById('feedSplitHintTag');
    var info = document.getElementById('feedSplitAutoInfo');
    var flavor = target && target.flavors && UI.getFeedFlavor(target);
    var unit = target && target.unit || '件';
    var remaining = flavor ? flavor.openRemainFraction : target && !target.flavors && target.openRemainFraction;
    document.getElementById('feedDeductBox').classList.toggle('hidden-view', !target || editing);
    var weight = target ? Number(target.unit_net_weight_g) || Utils.legacyUnitWeight(target.spec, unit) : 0;
    var currentFraction = target && (flavor || target).quantity >= 1 && (!target.flavors || flavor) ? Number(remaining) || 1 : 0;
    var stickPortions = !care && UI.usesStickPortions(target);
    hint.textContent = stickPortions && currentFraction > 0
      ? '剩余 ' + Utils.formatQuantity(currentFraction, unit) +
        (weight > 0 ? '约' + Utils.formatNumber(weight * currentFraction, 3) + 'g' : '') +
        '（' + Utils.formatNumber(currentFraction * 100, 1) + '%）'
      : target && currentFraction > 0 && currentFraction < 1 && !care
      ? '开封这' + unit + '还剩 ' + (weight > 0 ? '约' + Math.round(weight * currentFraction) + 'g（' +
        Utils.formatPortionNumber(currentFraction) + '）' : Utils.formatPortionNumber(currentFraction) + unit)
      : '';
    var careHelp = document.getElementById('feedCareDeductHelp');
    careHelp.classList.toggle('hidden-view', !care);
    info.classList.toggle('hidden-view', care);
    var amount = document.getElementById('feedAmountInput');
    var rawDose = amount.value.trim();
    var normalized = care ? { value: rawDose } : UI.normalizeFeedAmount(rawDose, target,
      document.getElementById('feedCategorySelect').value, !amount.dataset.requireExplicitUnit);
    var dose = normalized.value || '';
    var defaultUnit = care ? '' : UI.defaultFeedUnit(target, document.getElementById('feedCategorySelect').value);
    var defaultLabel = document.getElementById('feedAmountDefaultUnit');
    var switchable = !care && UI.feedUnitSwitchable(target);
    var gramMode = switchable && UI.feedUnitMode(target) === 'g';
    UI.syncFeedUnitSwitch(target);
    if (switchable) {
      // 单位开关已经表明当前单位：克模式把「克」固定在输入框右侧，罐模式不再显示默认单位。
      defaultLabel.textContent = gramMode ? '克' : '';
      defaultLabel.classList.toggle('hidden-view', !gramMode);
      defaultLabel.parentElement.classList.toggle('has-default-unit', false);
    } else {
      defaultLabel.textContent = defaultUnit ? '默认：' + (defaultUnit === 'g' ? '克' : defaultUnit) : '';
      defaultLabel.classList.toggle('hidden-view', !defaultUnit);
      defaultLabel.parentElement.classList.toggle('has-default-unit', Boolean(defaultUnit));
    }
    defaultLabel.parentElement.classList.toggle('has-fixed-unit', gramMode);
    amount.inputMode = gramMode ? 'numeric' : 'text';
    var amountHint = document.getElementById('feedAmountHint');
    var warnings = [];
    if (!care && dose) {
      var log = { amount: dose, category: target?.category || document.getElementById('feedCategorySelect').value,
        itemId: target?.id, productUnit: target?.unit, productUnitWeightGrams: target?.unit_net_weight_g,
        productFeedUsageUnit: UI.feedUsageUnit(target), productFeedUsagePerItem: target?.feedUsagePerItem };
      if (UI.getFeedingAmount(log).grams === null) warnings.push('无法换算为克数，请检查商品净含量及投喂单位设置');
      var stockPortion = target && UI.parseFeedPortion(dose, target, flavor);
      if (target && (!stockPortion.valid || !(stockPortion.fraction > 0))) {
        warnings.push('无法换算库存扣减量，请检查商品规格及投喂单位换算');
      }
    }
    amountHint.textContent = warnings.join('；');
    amountHint.classList.toggle('hidden-view', !warnings.length);
    amount.dataset.lastDeductionAmount = amount.value;
    var portion = target ? UI.parseFeedPortion(dose, target, flavor) : null;
    var convertible = Boolean(dose && portion && (portion.finish ||
      (portion.valid && Number.isFinite(portion.fraction) && portion.fraction > 0)));
    UI.syncFeedAutoOpen(target);
    var openingBox = document.getElementById('feedAutoOpenBox');
    var openingToggle = document.getElementById('feedAutoOpen');
    var openingVisible = !openingBox.classList.contains('hidden-view');
    var rollover = openingBox.dataset.rollover === 'true';
    if ((deduct.checked || (amountChanged && !care && UI.isCurrentFeedEntry())) &&
        openingVisible && !openingToggle.disabled &&
        (rollover || (portion && !Number.isSafeInteger(portion.fraction)))) openingToggle.checked = true;
    var sealedOnly = openingVisible && !rollover && !openingToggle.checked;
    var plan = convertible ? Domain.planFeedingPortion(target, flavor, portion, { sealedOnly: sealedOnly }) : null;
    var pendingUnit = target && UI.feedUsageUnit(target);
    var reason = !target ? (care ? '选择' + (document.getElementById('feedForm').dataset.careType === 'supplement' ? '营养品' : '药品') + '批次后可扣减' : '请选择库存商品')
      : editing ? '' : target.flavors && !flavor ? '请先选择实际喂食的口味'
      : !rawDose ? '请填写份量或选择快捷份量'
      : !dose ? normalized.error
      : !convertible ? (pendingUnit && pendingUnit !== target.unit && dose.endsWith(pendingUnit) && !(Number(target.feedUsagePerItem) > 0)
        ? '份量无法换算，请先填写每' + unit + '的' + pendingUnit + '数；不会扣减库存'
        : '份量无法换算，不会扣减库存')
      : plan.error || (rollover && !openingToggle.checked ? '请先打开开封开关，再扣减库存。' : '');
    deduct.disabled = !target || editing || Boolean(reason);
    if (deduct.disabled) deduct.checked = false;
    else if (!care && amountChanged && !deduct.dataset.userOff && UI.isCurrentFeedEntry()) deduct.checked = true;
    var choice = amount.dataset.doseChoice;
    var chips = Array.from(document.querySelectorAll('#feedPortionChips button:not(.hidden-view)'));
    chips.forEach(function (button) {
      if (!stickPortions || editing) { button.disabled = false; return; }
      var value = UI.parseFeedPortion(button.dataset.portion, target, flavor);
      button.disabled = Boolean(target.flavors && !flavor) || !value.valid || !(value.fraction > 0) ||
        Boolean(Domain.planFeedingPortion(target, flavor, value).error);
    });
    var portionError = stickPortions && !editing && convertible && (!target.flavors || flavor) &&
      Number((flavor || target).quantity) > 0 ? plan?.error || '' : '';
    amount.setCustomValidity(portionError || '');
    UI.showFeedAmountError(portionError || '');
    var selected = dose && (care || stickPortions || !amount.dataset.automaticPortion) && (chips.find(function (button) {
      return choice && (button.id || button.dataset.portion) === choice;
    }) || chips.find(function (button) {
      if (!button.dataset.portion) return false;
      if (dose.toLowerCase() === button.dataset.portion.toLowerCase()) return true;
      if (button.hasAttribute('data-package-portion') && !care &&
          (dose === button.dataset.frac || (button.dataset.frac === '0.34' && dose === '1/3'))) return true;
      if (button.hasAttribute('data-package-portion') && target) {
        var fraction = button.dataset.frac === '0.34' ? 1 / 3 : Number(button.dataset.frac);
        return dose === UI.portionLabel(button.dataset.portion, fraction, target, flavor) ||
          (UI.parseFeedPortion(dose, target, flavor).valid && Math.abs(UI.parseFeedPortion(dose, target, flavor).fraction - fraction) < 1e-6);
      }
      if (stickPortions && convertible) {
        var chipPortion = UI.parseFeedPortion(button.dataset.portion, target, flavor);
        return chipPortion.valid && Math.abs(portion.fraction - chipPortion.fraction) < 1e-6;
      }
      return /^\d+(?:\.\d+)?g$/i.test(button.dataset.portion) &&
        dose.toLowerCase().replace(/\s+/g, '').replace(/克$/, 'g') === button.dataset.portion.toLowerCase();
    }));
    document.querySelectorAll('#feedPortionChips button').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button === selected));
    });
    var message;
    if (reason) message = reason;
    else if (!target || !deduct.checked) message = '仅记录喂食，库存和开封余量保持原样';
    else if (plan.rollover) {
      message = '上一' + unit + '剩 ' + feedPortionDetail(target, plan.previous) + ' 将用完，再开新' + unit +
        '扣 ' + feedPortionDetail(target, plan.nextUsed);
    } else {
      var opening = openingVisible && !openingToggle.disabled && openingToggle.checked;
      var opened = flavor ? (Domain.hasSharedSeal(target) ? target.isOpened : Boolean(flavor.openedDate)) : target.isOpened;
      var prefix = flavor ? '【' + flavor.name + '】' : '';
      var usedText = Utils.formatNumber(plan.used, 2) + ' ' + unit;
      var usageUnit = UI.feedUsageUnit(target);
      if (usageUnit && usageUnit !== unit && dose.endsWith(usageUnit)) {
        usedText = dose + '（约' + Utils.formatNumber(plan.used, 2) + unit + '）';
      }
      var before = (flavor || target).quantity - 1 + (Number((flavor || target).openRemainFraction) || 1);
      // 显示统一取整，余量用「取整后的前值 − 取整后的扣量」，保证页面上的数字能互相对上。
      var gramUsed = weight > 0 ? Math.round(plan.used * weight) : 0;
      var gramBefore = weight > 0 ? Math.round(before * weight) : 0;
      var gramAfter = Math.max(0, gramBefore - gramUsed);
      var remainText = '（余 ' + Utils.formatNumber(before, 2) + ' ' + unit + ' → ' +
        Utils.formatNumber(Math.max(0, before - plan.used), 2) + ' ' + unit + '）';
      message = stickPortions && plan.sealedUnits > 1 ? '将从' + prefix + '在库扣 ' + usedText + remainText
        : gramUsed ? (opening ? '开封新' + unit + '，' : '') + prefix + '扣' + gramUsed + 'g，余' + gramBefore + 'g → ' + gramAfter + 'g'
        : opening ? '将从新开封的这份扣 ' + usedText
        : opened ? '将从' + prefix + '开封余量扣 ' + usedText + remainText
        : '将从' + prefix + '在库扣 ' + usedText;
    }
    info.textContent = message;
    info.title = message;
    careHelp.textContent = message;
  };

  UI.portionLabel = function (base, fraction, item, flavor) {
    var spec = item && Utils.parsePortionSpec(Utils.itemPortionSpec(item));
    if (!spec || Number(spec[1]) <= 0 || (spec[3] && spec[3] !== item.unit)) return base;
    return base + '（约' + Math.round(Number(spec[1]) * fraction) + spec[2] + '）';
  };

  // ---- 份量单位：罐 | 克（仅湿粮等按「件」计的商品） ----
  var FEED_UNIT_KEY = 'mp_feed_amount_unit';
  UI.itemUnitGrams = function (item) {
    return item ? Number(item.unit_net_weight_g) || Utils.legacyUnitWeight(item.spec, item.unit) || 0 : 0;
  };

  UI.feedUnitSwitchable = function (item) {
    var form = document.getElementById('feedForm');
    return Boolean(item && item.category === 'can' && UI.itemUnitGrams(item) > 0 &&
      !form.classList.contains('feed-care-mode') && !document.getElementById('feedLogEditId').value);
  };

  UI.feedUnitMode = function (item) {
    if (!UI.feedUnitSwitchable(item)) return 'can';
    try { return global.localStorage.getItem(FEED_UNIT_KEY) === 'g' ? 'g' : 'can'; } catch (error) { return 'can'; }
  };

  UI.syncFeedUnitSwitch = function (item) {
    var box = document.getElementById('feedAmountUnitSwitch');
    var visible = UI.feedUnitSwitchable(item);
    box.classList.toggle('hidden-view', !visible);
    if (!visible) return;
    var mode = UI.feedUnitMode(item);
    var canButton = box.querySelector('[data-feed-unit="can"]');
    canButton.textContent = item.unit || '罐';
    box.querySelectorAll('[data-feed-unit]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.feedUnit === mode));
    });
  };

  UI.feedFractionOf = function (text, item) {
    var normalized = UI.normalizeFeedAmount(text, item, item && item.category, true);
    if (!normalized.value) return 0;
    var parsed = UI.parseFeedPortion(normalized.value, item, UI.getFeedFlavor(item));
    return parsed.valid && parsed.fraction > 0 ? parsed.fraction : 0;
  };

  UI.feedGramsText = function (text, item) {
    var fraction = UI.feedFractionOf(text, item);
    var grams = Math.round(fraction * UI.itemUnitGrams(item));
    return grams > 0 ? String(grams) : '';
  };

  UI.canPortionLabel = function (fraction, item) {
    return UI.portionLabel(Utils.formatPortionNumber(fraction) + (item.unit || ''), fraction, item);
  };

  // 克模式只允许整数克，并且不能超过当前总库存。返回被修正时的提示。
  UI.sanitizeFeedGrams = function (item) {
    var input = document.getElementById('feedAmountInput');
    var digits = input.value.replace(/\D/g, '');
    var message = '';
    if (digits !== input.value) input.value = digits;
    var stock = item && (UI.getFeedFlavor(item) || item);
    var weight = UI.itemUnitGrams(item);
    if (digits && stock && weight > 0 && Number(stock.quantity) >= 1) {
      var max = Math.floor((Number(stock.quantity) - 1 + (Number(stock.openRemainFraction) || 1)) * weight + 1e-9);
      if (Number(digits) > max) {
        input.value = String(max);
        message = '最多只能扣 ' + max + 'g（当前总库存）';
      }
    }
    return message;
  };

  UI.fitFeedAmount = function () {
    var input = document.getElementById('feedAmountInput');
    input.classList.remove('is-long');
    if (!(input.scrollWidth > input.clientWidth)) return;
    input.classList.add('is-long');
    if (input.scrollWidth > input.clientWidth) {
      input.value = input.value.replace(/\s*（约[^）]*）$/, '');
    }
  };

  UI.switchFeedUnit = function (item, mode) {
    if (!UI.feedUnitSwitchable(item) || UI.feedUnitMode(item) === mode) return false;
    var input = document.getElementById('feedAmountInput');
    var fraction = UI.feedFractionOf(input.value, item);
    try { global.localStorage.setItem(FEED_UNIT_KEY, mode); } catch (error) { /* 只影响单位记忆 */ }
    delete input.dataset.doseChoice;
    delete input.dataset.automaticPortion;
    if (fraction > 0) {
      input.value = mode === 'g' ? String(Math.max(1, Math.round(fraction * UI.itemUnitGrams(item))))
        : UI.canPortionLabel(fraction, item);
    } else if (mode === 'g') {
      input.value = input.value.replace(/\D/g, '');
    }
    syncPortionChips(item, false);
    return true;
  };

  UI.feedUsageUnit = function (item) {
    if (!item) return '';
    return item.feedUsageUnit || MP.ITEM_FORM_RULES[item.category]?.[item.subtype]?.feedUnit || '';
  };

  UI.usesStickPortions = function (item) {
    return Boolean(item && item.category === 'treat' && item.unit === '支');
  };

  UI.defaultFeedUnit = function (item, category) {
    category = item?.category || category;
    // 编辑记录时沿用原来的单位：原来记「30g」，只改成「50」就是 50g，不会变成 50 罐。换了商品时只沿用克。
    var recorded = document.getElementById('feedAmountInput').dataset;
    if (recorded.recordedUnit && (recorded.recordedUnit === 'g' || (item?.id || '') === recorded.recordedItem)) return recorded.recordedUnit;
    if (category === 'dry') return 'g';
    if (!item) return '';
    if (category === 'can') return UI.feedUnitMode(item) === 'g' ? 'g' : (item.unit || '');
    if (category === 'freeze') return UI.feedUsageUnit(item) || 'g';
    if (category === 'treat') return UI.feedUsageUnit(item) || item.unit || '';
    return '';
  };

  UI.normalizeFeedAmount = function (amount, item, category, allowDefault) {
    var text = String(amount || '').trim();
    var hint = /\s*[（(](?:约?\s*\d+(?:\.\d+)?\s*(?:g|克|kg|千克|ml|毫升)|1\/2)[）)]$/i.exec(text);
    var base = hint ? text.slice(0, hint.index).trim() : text;
    var match = /^(半|\d+(?:\.\d+)?(?:整)?|\d+\s*\/\s*\d+)\s*([^\d\s/（）()]*)$/.exec(base);
    if (!match) return { error: text ? '请输入有效的正数份量及单位' : '请填写投喂份量或选择下方快捷份量' };
    var numberText = match[1];
    var parts = /^(\d+)\s*\/\s*(\d+)$/.exec(numberText);
    var value = numberText === '半' ? 0.5 : parts ? Number(parts[1]) / Number(parts[2]) : Number(numberText.replace(/整$/, ''));
    if (!Number.isFinite(value) || value <= 0) return { error: '请输入大于 0 的有效份量' };
    var unit = match[2];
    if (!unit) {
      unit = allowDefault ? UI.defaultFeedUnit(item, category) : '';
      if (!unit) return { error: '请选择或输入投喂单位', missingUnit: true };
    }
    var units = MP.FEED_USAGE_UNITS.concat(MP.ITEM_FORM_DEFAULTS.units, ['件', '克', 'kg', '千克', '毫升']);
    if (item?.unit) units.push(item.unit);
    if (UI.feedUsageUnit(item)) units.push(UI.feedUsageUnit(item));
    if (!units.some(function (allowed) { return allowed.toLowerCase() === unit.toLowerCase(); })) {
      return { error: '请输入有效的投喂单位' };
    }
    if (/^(g|克|kg|千克|ml|毫升)$/i.test(unit) && (parts || numberText === '半')) numberText = String(value);
    return { value: numberText.replace(/\s+/g, '').replace(/整$/, '') + unit };
  };

  UI.currentFeedAmount = function (item) {
    var input = document.getElementById('feedAmountInput');
    if (document.getElementById('feedForm').classList.contains('feed-care-mode')) return input.value.trim();
    return UI.normalizeFeedAmount(input.value, item, document.getElementById('feedCategorySelect').value,
      !input.dataset.requireExplicitUnit).value || '';
  };

  UI.showFeedAmountError = function (message) {
    var input = document.getElementById('feedAmountInput');
    input.classList.toggle('is-invalid', Boolean(message));
    input.setAttribute('aria-invalid', String(Boolean(message)));
    var error = document.getElementById('feedAmountError');
    error.textContent = message;
    error.classList.toggle('hidden-view', !message);
  };

  UI.parseFeedPortion = function (amount, item, flavor) {
    var text = String(amount || '').trim();
    if (/^(吃完|用完)$/.test(text)) return { finish: true };
    if (item?.category === 'med' && /^(ml|毫升)$/i.test(item.unit)) {
      var dose = /^(\d+(?:\.\d+)?)\s*(?:ml|毫升)$/i.exec(text);
      if (dose && Number(dose[1]) > 0) return { valid: true, fraction: Number(dose[1]) };
      text = text.replace(/(?:ml|毫升)$/i, item.unit);
    }
    var mass = /^(\d+(?:\.\d+)?)\s*(g|克|kg|千克|ml|毫升)$/i.exec(text);
    if (mass && Number(mass[1]) > 0) {
      var spec = item && Utils.parsePortionSpec(Utils.itemPortionSpec(item));
      var ratio = 0;
      if (spec && (!spec[3] || spec[3] === item.unit)) {
        var actualUnit = mass[2].toLowerCase();
        var specUnit = spec[2].toLowerCase();
        var actualVolume = /^(ml|毫升)$/.test(actualUnit);
        if (actualVolume === /^(ml|毫升)$/.test(specUnit)) {
          ratio = Number(mass[1]) * (/^(kg|千克)$/.test(actualUnit) ? 1000 : 1) /
            (Number(spec[1]) * (/^(kg|千克)$/.test(specUnit) ? 1000 : 1));
        }
      }
      if (!ratio && item && UI.feedUsageUnit(item) === mass[2] && Number(item.feedUsagePerItem) > 0) {
        ratio = Number(mass[1]) / Number(item.feedUsagePerItem);
      }
      return { valid: true, fraction: Number.isFinite(ratio) ? ratio : 0 };
    }
    text = text.replace(/\s*[（(](?:约?\s*\d+(?:\.\d+)?\s*(?:g|克|kg|千克|ml|毫升)|1\/2)[）)]$/i, '').trim();
    var usageUnit = UI.feedUsageUnit(item);
    if (usageUnit && item && usageUnit !== item.unit && text.endsWith(usageUnit)) {
      var useText = text.slice(0, -usageUnit.length).trim();
      var useParts = /^(\d+)\s*\/\s*(\d+)$/.exec(useText);
      var used = useText === '半' ? 0.5 : useParts ? Number(useParts[1]) / Number(useParts[2])
        : /^\d+(?:\.\d+)?$/.test(useText) ? Number(useText) : 0;
      var ratioPerItem = Number(item.feedUsagePerItem);
      return { valid: Number.isFinite(used) && used > 0,
        fraction: ratioPerItem > 0 ? used / ratioPerItem : 0 };
    }
    var unit = item && item.unit;
    var hasUnit = Boolean(unit && text.endsWith(unit));
    if (hasUnit) text = text.slice(0, -unit.length).trim();
    if (text === '半') return { valid: true, fraction: 0.5 };
    var parts = /^(\d+)\s*\/\s*(\d+)$/.exec(text);
    var fraction = parts ? Number(parts[1]) / Number(parts[2])
      : (hasUnit && /^\d+(?:\.\d+)?整?$/.test(text) ? Number(text.replace(/整$/, '')) : 0);
    return { valid: Number.isFinite(fraction) && fraction > 0, fraction: fraction };
  };

  UI.syncPortionChips = syncPortionChips;
  function syncPortionChips(item, care) {
    var unit = item?.unit || (care ? '支' : '');
    var category = item?.category || document.getElementById('feedCategorySelect').value;
    var configured = MP.FEED_PORTION_PRESETS[category] || MP.FEED_PORTION_PRESETS.dry;
    var usageUnit = UI.feedUsageUnit(item);
    var customChoices = !care && item && (
      (category === 'treat' && Boolean(item.subtype)) ||
      (category === 'freeze' && Boolean(item.subtype)));
    // Products counted in grams, or with no counting unit set, still get the gram shortcuts.
    if (customChoices) configured = (usageUnit === 'g' || !usageUnit) ? MP.FEED_PORTION_PRESETS.dry : [];
    var stickPortions = !care && UI.usesStickPortions(item);
    if (stickPortions) configured = ['半支', '1支', '2支'];
    if (category === 'supp') configured = [];
    if (!care && document.getElementById('feedForm').dataset.unstocked === 'true') configured = [];
    var gramMode = !care && UI.feedUnitSwitchable(item) && UI.feedUnitMode(item) === 'g';
    if (gramMode) configured = [];
    var natural = care || /^(杯|罐|包|盒|支|粒|瓶|袋)$/.test(unit);
    var medStick = care && category === 'med' && unit === '支';
    var presets = { '0.5': medStick ? '1/2支' : natural ? '半' + unit : '1/2',
      '0.34': natural ? '1/3' + unit : '1/3',
      '0.25': natural ? '1/4' + unit : '1/4', '1': '1' + unit };
    document.querySelectorAll('#feedPortionChips [data-package-portion]').forEach(function (button) {
      var portion = presets[button.dataset.frac];
      button.dataset.portion = portion;
      button.classList.toggle('care-chip', care);
      if (care) button.innerHTML = careChipContent(portion);
      else button.textContent = portion;
      var hidden = care ? !item || category === 'supp' || !['0.5', '1'].includes(button.dataset.frac)
        : !configured.includes(button.dataset.frac);
      button.classList.toggle('hidden-view', hidden);
    });
    var quickChips = document.getElementById('feedPortionChips');
    var order = ['0.25', '0.34', '0.5', '1'];
    order.forEach(function (fraction) {
      quickChips.append(quickChips.querySelector('[data-frac="' + fraction + '"][data-package-portion]'));
    });
    quickChips.querySelectorAll('[data-configured-portion]').forEach(function (button) { button.remove(); });
    var careChoices = [];
    if (care && !item) careChoices = ['1份', '2份'];
    else if (care && category === 'med') careChoices = ['2' + unit];
    else if (care && category === 'supp') {
      if (item.subtype === '粉剂' || usageUnit === '勺') careChoices = ['半勺', '1勺', '2勺'];
      else if (item.subtype === '液体' || usageUnit === 'ml' || /^(ml|毫升)$/i.test(unit)) careChoices = ['1ml', '2ml', '1泵'];
      else if (['片剂', '胶囊'].includes(item.subtype) || ['片', '粒'].includes(unit)) {
        var doseUnit = ['片', '粒'].includes(usageUnit) ? usageUnit : ['片', '粒'].includes(unit) ? unit : '粒';
        careChoices = ['1' + doseUnit, '2' + doseUnit];
      } else careChoices = ['1份', '2份'];
    }
    careChoices.forEach(function (portion) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'care-chip';
      button.dataset.configuredPortion = '';
      button.dataset.carePortion = '';
      button.dataset.portion = portion;
      button.innerHTML = careChipContent(portion);
      quickChips.append(button);
    });
    if (!care) configured.filter(function (preset) { return !Object.hasOwn(presets, preset); }).forEach(function (preset) {
      var button = document.createElement('button');
      button.type = 'button';
      button.dataset.configuredPortion = '';
      button.dataset.portion = preset;
      button.textContent = preset;
      quickChips.append(button);
    });
    if (gramMode) {
      var wholeGrams = Math.round(UI.itemUnitGrams(item));
      [['20g', '20克'], ['30g', '30克'], ['50g', '50克'], [wholeGrams + 'g', '整' + unit]].forEach(function (entry) {
        var button = document.createElement('button');
        button.type = 'button';
        button.dataset.configuredPortion = '';
        button.dataset.portion = entry[0];
        button.textContent = entry[1];
        quickChips.append(button);
      });
    }
    if (!stickPortions && customChoices && usageUnit && usageUnit !== 'g' && usageUnit !== 'ml') ['半' + usageUnit, '1' + usageUnit].forEach(function (portion) {
      var button = document.createElement('button');
      button.type = 'button';
      button.dataset.configuredPortion = '';
      button.dataset.portion = portion;
      button.textContent = portion;
      quickChips.append(button);
    });
  }

  UI.getFeedFlavor = function (item) {
    return Domain.findFlavor(item, document.getElementById('feedFlavorSelect').value);
  };

  function syncFeedPalatability(item, flavor) {
    var field = document.getElementById('feedFlavorPal');
    if (!field.dataset.manual) {
      field.value = (item?.flavors ? flavor?.palatability : item?.palatability) || '';
    }
    UI.syncFeedPalatabilityChoices();
  }

  UI.syncFeedFlavor = function (item, historical) {
    var wrap = document.getElementById('feedFlavorFields');
    var select = document.getElementById('feedFlavorSelect');
    var hasFlavor = Boolean(historical && historical.flavorId || item && item.flavors);
    wrap.classList.toggle('hidden-view', !hasFlavor);
    select.disabled = Boolean(historical);
    select.required = hasFlavor && !historical;
    wrap.classList.toggle('has-selected-flavor', Boolean(historical && hasFlavor));
    select.innerHTML = '<option value="">请选择口味</option>';
    if (historical) {
      var palField = document.getElementById('feedFlavorPal');
      palField.value = historical.flavorPalatability || '';
      palField.dataset.manual = '1';
      UI.syncFeedPalatabilityChoices();
    }
    if (historical && hasFlavor) {
      select.add(new Option(historical.flavorName, historical.flavorId, true, true));
    } else if (hasFlavor) {
      item.flavors.forEach(function (f) {
        var expiredOpen = Domain.stockExpiryEntries(item).some(function (entry) {
          return entry.flavor === f && entry.opened && entry.evaluation.openRemaining !== null && entry.evaluation.openRemaining < 0;
        });
        var quantity = UI.usesStickPortions(item) && f.quantity > 0
          ? f.quantity - 1 + (Number(f.openRemainFraction) || 1) : f.quantity;
        select.add(new Option(f.name + ' · 余' + Utils.formatQuantity(quantity, item.unit) +
          (expiredOpen ? ' · 开封已过期，请先处理' : ''), f.id));
      });
      UI.updateFeedFlavor(item);
    } else if (!historical) {
      syncFeedPalatability(item, null);
    }
  };

  UI.updateFeedFlavor = function (item) {
    var flavor = UI.getFeedFlavor(item);
    syncFeedPalatability(item, flavor);
    var amount = document.getElementById('feedAmountInput');
    var defaulted = Boolean(UI.usesStickPortions(item) && flavor && (!amount.value.trim() || amount.dataset.automaticPortion));
    if (defaulted) {
      amount.value = flavor.quantity > 0 ? feedFractionLabel(Number(flavor.openRemainFraction) || 1, item.unit) : '';
      amount.dataset.automaticPortion = '1';
    }
    document.getElementById('feedFlavorFields').classList.toggle('has-selected-flavor', Boolean(flavor));
    UI.syncFeedAutoOpen(item);
    syncLastPortionChip(item, document.getElementById('feedForm').classList.contains('feed-care-mode'),
      Boolean(document.getElementById('feedLogEditId').value));
    return defaulted;
  };

  function syncLastPortionChip(item, care, editing) {
    var chip = document.getElementById('chipLastPortion');
    chip.classList.toggle('care-chip', care);
    var flavor = item && item.flavors ? UI.getFeedFlavor(item) : null;
    var last = Domain.getLastFedInfoForItem(item, function (log) {
      return (!item.flavors || (flavor && log.flavorId === flavor.id)) &&
        (!care || (log.id !== document.getElementById('feedLogEditId').value &&
          (log.category === 'med' || log.mealSlot === 'care')));
    });
    if (!care && editing) last = null;
    if (!care && last?.amount && !UI.normalizeFeedAmount(last.amount, item, item?.category, false).value) last = null;
    chip.classList.toggle('hidden-view', !last?.amount);
    if (last?.amount) {
      chip.dataset.portion = last.amount;
      var label = last.amount;
      if (!care && !UI.usesStickPortions(item) && ['dry', 'freeze', 'treat'].includes(item?.category)) {
        var weight = Number(item.unit_net_weight_g) || Utils.legacyUnitWeight(item.spec, item.unit);
        var fraction = UI.parseFeedPortion(last.amount, item).fraction;
        if (weight > 0 && fraction > 0) label = Utils.formatNumber(weight * fraction, 1) + 'g';
      }
      chip.innerHTML = care ? careChipContent('上次用量：' + last.amount) :
        Utils.iconLabel('zap', item?.category === 'can' ? '上次' : '上次 ' + label);
    }
  }

  UI.applyFeedStockSelection = function (itemId) {
    var amount = document.getElementById('feedAmountInput');
    delete amount.dataset.doseChoice;
    delete amount.dataset.automaticPortion;
    if (itemId) amount.dataset.automaticPortion = '1';
    var target = MP.state.items.find(function (it) { return it.id === itemId; }) || null;
    document.getElementById('feedItemId').value = target ? target.id : '';
    UI.syncFeedFlavor(target);
    syncPortionChips(target);
    if (target) {
      document.getElementById('feedCategorySelect').value = target.category || 'dry';
      if (!document.getElementById('feedLogEditId').value) {
        if (target.category === 'med') {
          document.getElementById('feedMealSlot').value = 'care';
        } else if (!document.getElementById('feedForm').dataset.mealSlotManual && MP.isFoodCategory(target.category)) {
          document.getElementById('feedMealSlot').value =
            target.category === 'treat' || target.category === 'freeze' ? 'snack' : Utils.getCurrentMealSlot();
        }
      }
      document.getElementById('feedBrandInput').value = target.brand || '';
      document.getElementById('feedNameInput').value = target.name || '';

      var lastFed = Domain.getLastFedInfoForItem(target);
      if (lastFed?.amount && MP.isFoodCategory(target.category) &&
          !UI.normalizeFeedAmount(lastFed.amount, target, target.category, false).value) lastFed = null;
      syncLastPortionChip(target, false, false);

      var defaultPortion = '40g';
      var curRemFrac = (target.isOpened && Number(target.openRemainFraction) > 0 && Number(target.openRemainFraction) < 1)
        ? Number(target.openRemainFraction)
        : 0;

      if (target.category === 'can') {
        if (curRemFrac > 0) {
          defaultPortion = UI.canPortionLabel(curRemFrac, target);
        } else if (lastFed && lastFed.amount) {
          defaultPortion = lastFed.amount;
        } else {
          defaultPortion = '半' + target.unit;
        }
      } else if (lastFed && lastFed.amount) {
        defaultPortion = lastFed.amount;
      } else if (target.category === 'freeze') {
        defaultPortion = target.subtype === '零食冻干' && UI.feedUsageUnit(target) === '块' ? '1块' : '15g';
      } else if (target.category === 'treat') {
        defaultPortion = '1' + (UI.feedUsageUnit(target) || target.unit);
      } else if (target.category === 'supp') {
        defaultPortion = '';
      } else if (target.category === 'med') {
        defaultPortion = '1' + (target.unit || '支');
      }
      if (UI.usesStickPortions(target)) defaultPortion = feedFractionLabel(curRemFrac || 1, target.unit);

      document.getElementById('feedAmountInput').value = defaultPortion;
      if (UI.feedUnitMode(target) === 'g' && defaultPortion) {
        document.getElementById('feedAmountInput').value = UI.feedGramsText(defaultPortion, target);
      }
      document.getElementById('feedAmountInput').placeholder = UI.usesStickPortions(target)
        ? '如 半支、1支、2支' : '如 25g、半' + target.unit + '、1' + target.unit;
      if (target.flavors) {
        document.getElementById('feedAmountInput').value = '';
      }
      UI.syncFeedSplitCanUI(target);
    } else {
      syncLastPortionChip(null, false, false);
      UI.syncFeedSplitCanUI(null);
    }
    UI.syncFeedAutoOpen(target);
  };

  UI.syncFeedAutoOpen = function (item) {
    var box = document.getElementById('feedAutoOpenBox');
    var toggle = document.getElementById('feedAutoOpen');
    var link = document.getElementById('feedReopenLink');
    var flavor = item && item.flavors ? UI.getFeedFlavor(item) : null;
    var stock = flavor || item;
    var eligible = Boolean(item && Number(item.openDaysLimit) > 0 && !(item.category === 'med' && item.unit === '支') &&
      !document.getElementById('feedLogEditId').value &&
      (!item.flavors || flavor) && Number(item.quantity) > 0 && Number(stock.quantity) > 0);
    var key = eligible ? item.id + ':' + (flavor?.id || '') : '';
    if (box.dataset.itemId !== key) {
      box.dataset.itemId = key;
      delete box.dataset.rollover;
      toggle.checked = true;
    }
    var opened = eligible && (flavor ? (Domain.hasSharedSeal(item) ? item.isOpened : Boolean(flavor.openedDate)) : item.isOpened);
    var portion = eligible ? UI.parseFeedPortion(UI.currentFeedAmount(item), item, flavor) : null;
    var remaining = opened && Number(stock.openRemainFraction);
    var needsNext = Boolean(remaining > 0 && portion?.valid && portion.fraction - remaining > 1e-12);
    if (needsNext && box.dataset.rollover !== 'true') toggle.checked = true;
    box.dataset.rollover = String(needsNext);
    var plan = needsNext ? Domain.planFeedingPortion(item, flavor, portion) : null;
    link.textContent = (item?.unit ? '换新' + item.unit + '了？记录开封' : '换新的了？记录开封') + ' ›';
    link.classList.toggle('hidden-view', !opened || needsNext);
    box.classList.toggle('hidden-view', !eligible || (opened && !needsNext));
    toggle.disabled = Boolean(plan?.error);
    document.getElementById('feedAutoOpenHelp').textContent = needsNext
      ? plan.error || '上一' + (item.unit || '件') + '还剩 ' + feedPortionDetail(item, remaining) + '，将先用完再开新的'
      : '这批还没开封，记录后开始保鲜倒计时';
    var date = document.getElementById('feedDateInput').value;
    var today = Utils.getTodayStr();
    var dateLabel = date === today ? '今天' : Utils.normalizeDateStr(date)
      ? (date.slice(0, 4) === today.slice(0, 4) ? date.slice(5) : date) : '所选日期';
    document.getElementById('feedAutoOpenTitle').textContent =
      '同时记为' + (dateLabel === '今天' ? '今天' : ' ' + dateLabel + ' ') + '开封' + (flavor ? '（' + flavor.name + '）' : '');
  };

  function selectMealSlot(value) {
    document.getElementById('feedMealSlot').value = Utils.normalizeMealSlot(value);
    document.getElementById('feedMealPicker').open = false;
    document.getElementById('feedMealChoices').innerHTML = Utils.mealSlotOptions().map(function (slot) {
      // The care slot stays as a hidden internal switch; the visible list has six meal slots only.
      return '<button type="button"' + (slot.id === 'care' ? ' hidden' : '') + ' data-meal-slot="' + Utils.escapeHtml(slot.id) + '">' +
        Utils.iconLabel(slot.icon, slot.id === 'care' ? '用药·营养·护理' : slot.label) + '</button>';
    }).join('');
  }

  UI.feedButtonContent = function (label) {
    return '<svg class="btn-feed__icon" width="16" height="16" aria-hidden="true"><use href="#feed-paw"></use></svg><span>' + Utils.escapeHtml(label || '记喂食') + '</span>';
  };

  function setFeedReminderDays(days) {
    var select = document.getElementById('feedNextReminderDays');
    select.querySelectorAll('[data-legacy-interval]').forEach(function (option) { option.remove(); });
    if (days > 0 && !Array.from(select.options).some(function (option) { return Number(option.value) === days; })) {
      var option = new Option(days + '天后', days);
      option.dataset.legacyInterval = '1';
      select.add(option);
    }
    select.value = String(days || 0);
  }

  UI.openFeedModal = function (itemId, customDate, manualEntry, productEntry, dailyEntry) {
    manualFeedDrafts = Object.create(null);
    careAmountErrors = Object.create(null);
    var feedForm = document.getElementById('feedForm');
    delete feedForm.dataset.submitting;
    delete feedForm.dataset.confirming;
    delete feedForm.dataset.riskConfirmed;
    document.getElementById('saveFeedBtn').disabled = false;
    var today = Utils.getLocalTodayStr();
    var defaultFeedingDate = Utils.getFeedingDate();
    var historical = Boolean(customDate && customDate !== today && customDate !== defaultFeedingDate);
    feedForm.dataset.dateManual = String(historical);
    feedForm.dataset.actualTimeManual = 'false';
    feedForm.dataset.careDate = customDate || Utils.getTodayStr();
    feedForm.dataset.defaultFeedingDate = defaultFeedingDate;
    var nowTime = Utils.getNowDateTimeStr().replace(' ', 'T');
    if (historical) {
      var clock = nowTime.slice(11);
      var actualDate = Number(clock.slice(0, 2)) < MP.FEEDING_DAY_START_HOUR
        ? Utils.shiftDaysFromDate(customDate, 1) : customDate;
      nowTime = actualDate + 'T' + clock;
    }
    document.getElementById('feedActualTime').value = nowTime;
    feedForm.dataset.lastActualDate = nowTime.slice(0, 10);
    delete feedForm.dataset.nursingReminderManual;
    feedForm.dataset.productEntry = String(Boolean(productEntry));
    feedForm.dataset.dailyEntry = String(Boolean(dailyEntry));
    feedForm.dataset.manualProduct = 'false';
    delete feedForm.dataset.unstocked;
    delete feedForm.dataset.mealSlotManual;
    document.getElementById('feedStockSearch').value = '';
    document.getElementById('feedManualFlavor').value = '';
    document.getElementById('feedModalTitleText').textContent = '记录喂食';
    document.getElementById('feedStockSelect').disabled = false;
    document.getElementById('feedLogEditId').value = '';
    document.getElementById('feedForm').dataset.careType = 'medication';
    loadNursingFields();
    document.getElementById('feedForm').classList.remove('feed-care-mode');
    delete document.getElementById('feedAmountInput').dataset.doseChoice;
    delete document.getElementById('feedAmountInput').dataset.automaticPortion;
    delete document.getElementById('feedAmountInput').dataset.requireExplicitUnit;
    delete document.getElementById('feedDeductStock').dataset.userOff;
    document.getElementById('feedMedicationOutcome').value = '';
    document.getElementById('feedMedicationUsageMode').value = '';
    document.getElementById('feedCustomReminderDays').value = '';
    document.getElementById('feedAmountInput').placeholder = '如 1/2、1/3、40g';
    delete document.getElementById('feedAmountInput').dataset.recordedUnit;
    delete document.getElementById('feedFlavorPal').dataset.manual;
    UI.syncFeedFlavor(null);
    syncPortionChips(null);
    var dateToUse = historical ? customDate : Utils.getFeedingDateFromTime(nowTime);
    document.getElementById('feedDateInput').value = dateToUse;
    selectMealSlot(Utils.getCurrentMealSlot());
    document.getElementById('feedDeductStock').checked = false;
    document.getElementById('feedAutoOpen').checked = true;
    document.getElementById('feedAutoOpenBox').dataset.itemId = '';
    delete document.getElementById('feedForm').dataset.reminderSourceId;
    setFeedReminderDays(0);
    document.getElementById('feedNoteInput').value = '';
    document.getElementById('feedStockPicker').open = false;

    if (itemId) {
      var requested = MP.state.items.find(function (item) { return item.id === itemId; });
      if (requested && !MP.isFoodCategory(requested.category)) selectMealSlot('care');
      if (requested && requested.category === 'supp') feedForm.dataset.careType = 'supplement';
      UI.applyFeedStockSelection(itemId);
    } else {
      var foodBatches = MP.state.items.filter(function (it) {
        return it.quantity > 0 && isFeedStockMatch(it, 'food') && (!it.sourceBatchId || !MP.state.items.some(function (batch) { return batch.id === it.sourceBatchId; }));
      });
      var lastLog = MP.state.logs.filter(function (log) {
        return foodBatches.some(function (batch) { return batch.id === log.itemId; }) && !Domain.getCareType(log);
      }).sort(function (a, b) {
        return String(b.date).localeCompare(String(a.date)) || String(b.time || '').localeCompare(String(a.time || ''));
      })[0];
      var firstActive = !manualEntry && (foodBatches.find(function (item) { return item.id === lastLog?.itemId; }) ||
        foodBatches[0]);
      if (firstActive) {
        UI.applyFeedStockSelection(firstActive.id);
      } else {
        feedForm.dataset.manualProduct = 'true';
        document.getElementById('feedItemId').value = '';
        document.getElementById('feedBrandInput').value = '';
        document.getElementById('feedNameInput').value = '';
        document.getElementById('feedAmountInput').value = manualEntry ? '' : '40g';
        if (manualEntry) document.getElementById('feedCategorySelect').value = 'dry';
        UI.syncFeedSplitCanUI(null);
      }
    }
    if (productEntry && document.getElementById('feedItemId').value) document.getElementById('feedStockSelect').disabled = true;
    UI.syncMedReminderVisibility();
    if (!feedForm.classList.contains('feed-care-mode')) {
      UI.syncFeedSplitCanUI(MP.state.items.find(function (item) { return item.id === document.getElementById('feedItemId').value; }), true);
    }
    UI.syncFeedDateText();
    document.querySelector('.feed-form-fields').scrollTop = 0;
    document.querySelector('.feed-form-sheet').scrollTop = 0;
    UI.syncFeedExpiredBar();
    UI.resetFeedFormDirty();
    UI.showModal('feedModalBackdrop', 'closeFeedModalBtn');
  };

  UI.openFeedFromReminder = function (log) {
    var item = MP.state.items.find(function (batch) { return batch.id === log.itemId; });
    var nursing = Domain.getCareType(log) === 'nursing';
    UI.openFeedModal(!nursing && item ? item.id : '', Utils.getTodayStr(), nursing || !item);
    if (nursing) {
      document.getElementById('feedForm').dataset.careType = 'nursing';
      document.getElementById('feedForm').dataset.nursingReminderManual = 'true';
      selectMealSlot('care');
      loadNursingFields(log);
    } else if (log.category === 'supp') {
      document.getElementById('feedForm').dataset.careType = 'supplement';
    }
    document.getElementById('feedForm').dataset.reminderSourceId = log.id;
    document.getElementById('feedCategorySelect').value = log.category;
    selectMealSlot('care');
    if (!item) {
      document.getElementById('feedBrandInput').value = log.brand;
      document.getElementById('feedNameInput').value = log.name;
    }
    document.getElementById('feedAmountInput').value = log.amount || '';
    setFeedReminderDays(log.reminderDays || Math.max(0, Utils.diffDaysBetween(log.date, log.nextDueDate)));
    UI.syncMedReminderVisibility();
  };

  UI.openEditFeedModal = function (logId) {
    var lg = MP.state.logs.find(function (x) { return x.id === logId; });
    if (!lg) return;
    manualFeedDrafts = Object.create(null);
    careAmountErrors = Object.create(null);
    var feedForm = document.getElementById('feedForm');
    delete feedForm.dataset.submitting;
    delete feedForm.dataset.confirming;
    delete feedForm.dataset.riskConfirmed;
    document.getElementById('saveFeedBtn').disabled = false;
    feedForm.dataset.dateManual = 'true';
    feedForm.dataset.actualTimeManual = 'true';
    document.getElementById('feedActualTime').value = Utils.normalizeFeedingDateTime(lg.fedAt);
    feedForm.dataset.lastActualDate = Utils.normalizeFeedingDateTime(lg.fedAt).slice(0, 10);
    feedForm.dataset.nursingReminderManual = 'true';
    delete feedForm.dataset.productEntry;
    delete feedForm.dataset.dailyEntry;
    feedForm.dataset.manualProduct = String(!lg.itemId);
    feedForm.dataset.unstocked = String(lg.unstocked === true && !lg.itemId);
    document.getElementById('feedManualFlavor').value = !lg.flavorId ? lg.flavorName || '' : '';
    document.getElementById('feedModalTitleText').textContent = '编辑喂食记录';
    document.getElementById('feedLogEditId').value = lg.id;
    document.getElementById('feedForm').dataset.careType = Domain.getCareType(lg) === 'nursing' ? 'nursing' :
      lg.category === 'supp' ? 'supplement' : 'medication';
    loadNursingFields(lg);
    document.getElementById('feedForm').classList.remove('feed-care-mode');
    delete document.getElementById('feedAmountInput').dataset.doseChoice;
    delete document.getElementById('feedAmountInput').dataset.automaticPortion;
    document.getElementById('feedMedicationOutcome').value = lg.medicationOutcome || '';
    document.getElementById('feedMedicationUsageMode').value = lg.medicationUsageMode || '';
    document.getElementById('feedCustomReminderDays').value = '';
    document.getElementById('feedDateInput').value = lg.date || Utils.getTodayStr();
    var linkedBatch = MP.state.items.find(function (item) { return item.id === lg.itemId; });
    selectMealSlot(linkedBatch && !MP.isFoodCategory(linkedBatch.category) ? 'care' : lg.mealSlot);
    // A deduction belongs to the original batch even when the meal details are edited.
    document.getElementById('feedStockSelect').disabled = Boolean(lg.deductedUnit || lg.deductedFrac || lg.flavorId);
    UI.syncFeedFlavor(null, lg);
    syncPortionChips(MP.state.items.find(function (item) { return item.id === lg.itemId; }));
    UI.populateFeedStockDropdown(lg.itemId || '');
    document.getElementById('feedItemId').value = lg.itemId || '';
    document.getElementById('feedCategorySelect').value = lg.category || 'dry';
    document.getElementById('feedBrandInput').value = lg.brand || '';
    document.getElementById('feedNameInput').value = lg.name || '';
    document.getElementById('feedAmountInput').value = lg.amount || '';
    delete document.getElementById('feedAmountInput').dataset.recordedUnit;
    var legacyAmount = UI.normalizeFeedAmount(lg.amount, linkedBatch, lg.category, false);
    if (MP.isFoodCategory(lg.category) && !legacyAmount.value) document.getElementById('feedAmountInput').dataset.requireExplicitUnit = 'true';
    else delete document.getElementById('feedAmountInput').dataset.requireExplicitUnit;
    var recordedUnit = MP.isFoodCategory(lg.category) && legacyAmount.value ? legacyAmount.value.replace(/^(?:半|[\d./]+)/, '') : '';
    // 千克不沿用：把「1kg」改成「50」多半是想写克
    if (recordedUnit && !/^(kg|千克)$/i.test(recordedUnit)) {
      document.getElementById('feedAmountInput').dataset.recordedUnit = /^(g|克)$/i.test(recordedUnit) ? 'g' : recordedUnit;
      document.getElementById('feedAmountInput').dataset.recordedItem = lg.itemId || '';
    }
    delete document.getElementById('feedDeductStock').dataset.userOff;
    document.getElementById('feedNoteInput').value = lg.note || '';
    delete document.getElementById('feedForm').dataset.reminderSourceId;
    setFeedReminderDays(lg.reminderDays);
    document.getElementById('feedDeductStock').checked = false;
    document.getElementById('feedDeductBox').classList.add('hidden-view');
    UI.syncMedReminderVisibility();
    UI.syncFeedDateText();
    document.querySelector('.feed-form-fields').scrollTop = 0;
    document.querySelector('.feed-form-sheet').scrollTop = 0;
    UI.syncFeedExpiredBar();
    UI.resetFeedFormDirty();
    UI.showModal('feedModalBackdrop', 'closeFeedModalBtn');
  };

  /* 快速记录弹窗：右上 ✕ / 下滑 / Esc 关闭；用户改过内容（可信事件）再关闭先确认 */
  var feedFormDirty = false;
  UI.resetFeedFormDirty = function () { feedFormDirty = false; };
  UI.markFeedFormDirty = function () { feedFormDirty = true; };
  UI.requestCloseFeedModal = function () {
    if (!feedFormDirty) { UI.closeFeedModal(); return; }
    UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', function () {}, {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: function () { UI.closeFeedModal(); }
    });
  };
  /* 所选批次过期（或开封保鲜期已过）：红色提示条 + 「换一袋 ›」 */
  UI.syncFeedExpiredBar = function () {
    var bar = document.getElementById('feedExpiredBar');
    if (!bar) return;
    var id = document.getElementById('feedItemId').value;
    var item = id ? MP.state.items.find(function (row) { return row.id === id; }) : null;
    var evaluation = item && item.quantity > 0 ? Domain.evaluateItem(item) : null;
    var expired = Boolean(evaluation && evaluation.status === 'expired');
    var openExpired = Boolean(evaluation && !expired && evaluation.openRemaining !== null && evaluation.openRemaining < 0);
    var locked = document.getElementById('feedForm').dataset.productEntry === 'true';
    bar.classList.toggle('hidden-view', !(expired || openExpired));
    document.getElementById('feedExpiredText').textContent = expired ? '这一袋已过期，不建议继续喂食' : '这一袋开封保鲜期已过，不建议继续喂食';
    document.getElementById('feedExpiredSwap').classList.toggle('hidden-view', Boolean(locked));
  };
  UI.closeFeedModal = function () {
    UI.hideModal('feedModalBackdrop');
    var menu = document.getElementById('feedTypeMenu');
    if (menu) menu.classList.add('hidden-view');
  };

  UI.openFlavorOpenModal = function (item) {
    var modal = document.getElementById('flavorOpenModalBackdrop');
    var list = document.getElementById('flavorOpenOptions');
    var shared = Domain.hasSharedSeal(item);
    var flavors = (item.flavors || []).filter(function (flavor) {
      return Number(flavor.quantity) > 0 && (shared ? !item.isOpened : !flavor.openedDate);
    });
    modal.dataset.itemId = item.id;
    list.innerHTML = flavors.map(function (flavor) {
      return '<label class="flavor-open-option"><input type="radio" name="menuOpenFlavor" value="' +
        Utils.escapeHtml(flavor.id) + '"><span><strong>' + Utils.escapeHtml(flavor.name) +
        '</strong><small>剩余 ' + Utils.escapeHtml(Utils.formatQuantity(flavor.quantity, item.unit || '件')) +
        '</small></span></label>';
    }).join('');
    UI.prepareOpenDatePicker(document.getElementById('flavorOpenDatePicker'), item, Utils.getTodayStr());
    document.getElementById('confirmFlavorOpenBtn').disabled = true;
    UI.showModal('flavorOpenModalBackdrop');
  };

  UI.closeFlavorOpenModal = function () {
    var modal = document.getElementById('flavorOpenModalBackdrop');
    modal.dataset.itemId = '';
    UI.hideModal('flavorOpenModalBackdrop');
  };

  // ==================== STOCK OPERATION HISTORY MODAL ====================
  UI.openStockHistoryModal = function (filterItemId, byProduct) {
    var st = MP.state;
    var preview = MP.Storage.getPreviewSources();
    if (filterItemId && preview && preview.mixed) {
      UI.showToast('数据来源不同，无法核对商品与流水的关联，显示全部流水。');
      filterItemId = '';
      byProduct = false;
    }
    st.historyItemFilter = filterItemId || '';
    var item = byProduct && st.items.find(function (entry) { return entry.id === filterItemId; });
    st.historyProductFilter = item ? Domain.getProductGroupKey(item) : '';
    st.historyTypeFilter = 'all';
    st.historyPage = 1;
    var searchInp = document.getElementById('historySearchInput');
    if (searchInp) searchInp.value = '';
    st.historySearchQuery = '';
    UI.renderStockHistoryModal();
    document.querySelector('#historyModalBackdrop [data-page-scroll]').scrollTop = 0;
    UI.showModal('historyModalBackdrop', 'closeHistoryModalBtn'); // 不自动选中搜索框，免得弹出键盘
  };

  UI.closeStockHistoryModal = function () {
    UI.hideModal('historyModalBackdrop');
  };

  // 单品流水顶部的商品卡；商品已删除时用流水里留下的品牌和名称
  function renderHistoryProduct(single) {
    var st = MP.state;
    var card = document.getElementById('historyProductCard');
    card.classList.toggle('hidden-view', !single);
    card.innerHTML = '';
    if (!single) return;
    var id = st.historyItemFilter;
    var item = st.items.find(function (entry) { return entry.id === id || entry.sourceBatchId === id; });
    var info = item || st.stockHistory.find(function (entry) { return entry.itemId === id; });
    if (!info) { card.classList.add('hidden-view'); return; }
    var photo = item && MP.getItemCoverSrc(item);
    var stock = '';
    if (item) {
      var quantity = st.historyProductFilter ? st.items.reduce(function (sum, entry) {
        return Number(entry.quantity) > 0 && Domain.getProductGroupKey(entry) === st.historyProductFilter ? sum + Number(entry.quantity) : sum;
      }, 0) : Number(item.quantity) || 0;
      stock = '<div class="history-product-stock"><strong>' + Utils.escapeHtml(Utils.formatQuantity(Utils.round2(quantity), item.unit || '件')) +
        '</strong><small>' + (st.historyProductFilter ? '同款在库' : '本批在库') + '</small></div>';
    }
    card.innerHTML = '<span class="history-product-photo">' +
      (photo ? '<img ' + Utils.photoAttributes(photo, item) + ' alt="">' : Utils.getCategoryIcon(info.category)) + '</span>' +
      '<div class="history-product-copy"><div class="history-product-meta">' +
      Utils.escapeHtml([info.brand, (MP.CATEGORIES[info.category] || MP.CATEGORIES.dry).label].filter(Boolean).join(' · ')) + '</div>' +
      '<div class="history-product-name">' + Utils.escapeHtml(info.name) + '</div></div>' + stock;
  }

  function historyDay(entry) {
    var stamp = String(entry.timestamp || '').slice(0, 10);
    return Utils.normalizeDateStr(/^\d{4}-\d{2}-\d{2}$/.test(stamp) ? stamp : entry.date) || '';
  }

  function historyRow(entry, single, dayLabel) {
    var action = MP.STOCK_ACTION_META[entry.action] ? entry.action : 'adjust';
    var meta = MP.STOCK_ACTION_META[action];
    var time = (String(entry.timestamp || '').match(/\d{2}:\d{2}/) || [''])[0];
    var note = [single ? [dayLabel, time].filter(Boolean).join(' ') : time, single ? '' : meta.label,
      Utils.shortStockHistoryNote(entry.action, entry.note)].filter(Boolean).join(' · ');
    // 「余96.84%包」→「余 96.84%」，减号用真正的负号；不是数量变化的说明文字用小一号
    var delta = String(entry.deltaText || '—').replace(/^单件剩余 /, '余').replace(/^余([\d.]+%).*$/, '余 $1').replace(/^余(?=\d)/, '余 ').replace(/^-(?=\d)/, '−');
    var after = Utils.formatQuantity(entry.afterQty, entry.unit);
    return '<div class="stock-history-row">' +
      '<span class="stock-history-action" data-action="' + action + '">' + Utils.uiIcon(meta.icon, single ? 16 : 20) + '</span>' +
      '<div class="stock-history-main"><div class="stock-history-name">' + (single ? meta.label
        : Utils.escapeHtml(entry.name) + (entry.brand ? ' <small>' + Utils.escapeHtml(entry.brand) + '</small>' : '')) + '</div>' +
      '<div class="stock-history-note">' + Utils.escapeHtml(note).replace(/\d{4}-\d{2}-\d{2}/g, '<span class="stock-history-date">$&</span>') + '</div></div>' +
      '<div class="stock-history-side"><div class="stock-history-delta' + (delta.length > 9 || !/\d/.test(delta) ? ' is-text' : '') + '" data-action="' + action + '">' + Utils.escapeHtml(delta) + '</div>' +
      '<div class="stock-history-qty">' + (Number(entry.beforeQty) === Number(entry.afterQty) ? '库存 ' : Utils.formatNumber(entry.beforeQty) + ' → ') + Utils.escapeHtml(after) + '</div></div></div>';
  }

  function historyDayLabel(day) { return day ? Utils.formatRelativeYearDate(day) : '日期未记录'; }

  UI.renderStockHistoryModal = function () {
    var st = MP.state;
    var single = Boolean(st.historyItemFilter);
    document.getElementById('historyModalTitle').textContent = single ? '商品流水' : '库存流水';
    document.getElementById('clearHistoryItemFilterBtn').classList.toggle('hidden-view', !single);
    document.getElementById('historySearchField').classList.toggle('hidden-view', single);
    renderHistoryProduct(single);

    var tBtns = document.querySelectorAll('#historyTypeFilterBar [data-hist-type]');
    for (var i = 0; i < tBtns.length; i++) {
      var tk = tBtns[i].getAttribute('data-hist-type');
      tBtns[i].classList.toggle('active', tk === st.historyTypeFilter);
    }

    var preview = MP.Storage.getPreviewSources();
    if (preview && preview.stockHistory === '无法核对') {
      document.getElementById('stockHistoryList').textContent = '库存流水无法核对。';
      document.getElementById('historyCountBadge').textContent = '无法核对';
      document.getElementById('historyRetentionNotice').textContent = '库存流水无法核对。';
      document.getElementById('historyPaginationBar').classList.add('hidden-view');
      return;
    }
    var q = (st.historySearchQuery || '').trim().toLowerCase();
    var productIds = st.historyProductFilter ? new Set(st.items.filter(function (item) {
      return Domain.getProductGroupKey(item) === st.historyProductFilter;
    }).flatMap(function (item) { return [item.id, item.sourceBatchId].filter(Boolean); })) : null;
    var matched = st.stockHistory.filter(function (h) {
      if (productIds ? !productIds.has(h.itemId) : st.historyItemFilter && h.itemId !== st.historyItemFilter) return false;
      if (st.historyTypeFilter !== 'all') {
        var meta = MP.STOCK_ACTION_META[h.action] || MP.STOCK_ACTION_META.adjust;
        if (meta.group !== st.historyTypeFilter) return false;
      }
      if (q) {
        var hay = [h.brand, h.name, h.note, h.deltaText, h.timestamp].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var listEl = document.getElementById('stockHistoryList');
    var pagerEl = document.getElementById('historyPaginationBar');
    document.getElementById('historyCountBadge').textContent = '共 ' + matched.length + ' 条';
    document.getElementById('historyRetentionNotice').textContent =
      '库存流水现已不设条数上限；旧版本已裁剪的历史无法自动恢复。';

    var noticeEl = document.getElementById('historyRetentionNotice');
    noticeEl.classList.add('hidden-view');
    if (matched.length === 0) {
      if (pagerEl) pagerEl.classList.add('hidden-view');
      listEl.innerHTML =
        Utils.emptyNote('暂无匹配的库存变动流水（后续入库、拆封、分顿投喂、核销吃完或撤回退库都会自动记录在这里）', Utils.uiIcon('inbox', 20), 'card');
      return;
    }

    var sliced = Utils.paginateList(matched, st, 'historyPage', pagerEl);
    // 说明只放在总流水的最后一页，最旧的记录下面
    noticeEl.classList.toggle('hidden-view', single || sliced[sliced.length - 1] !== matched[matched.length - 1]);

    if (single) {
      var previousDay = null;
      listEl.innerHTML = '<div class="stock-history-card is-timeline">' + sliced.map(function (entry) {
        var day = historyDay(entry);
        var label = day === previousDay ? '' : historyDayLabel(day); // 同一天只在第一条写日期
        previousDay = day;
        return historyRow(entry, true, label);
      }).join('') + '</div>';
      return;
    }
    var dayCounts = new Map();
    matched.forEach(function (entry) { var day = historyDay(entry); dayCounts.set(day, (dayCounts.get(day) || 0) + 1); });
    var days = [];
    sliced.forEach(function (entry) {
      var day = historyDay(entry);
      if (!days.length || days[days.length - 1].day !== day) days.push({ day: day, rows: [] });
      days[days.length - 1].rows.push(historyRow(entry, false));
    });
    listEl.innerHTML = days.map(function (group) {
      return '<section class="stock-history-day"><div class="stock-history-day-head"><h3>' +
        [historyDayLabel(group.day), Utils.getWeekdayName(group.day)].filter(Boolean).join(' ') + '</h3><span>' + dayCounts.get(group.day) + ' 条</span></div>' +
        '<div class="stock-history-card">' + group.rows.join('') + '</div></section>';
    }).join('');
  };

  // ==================== OPENING DATE PICKER ====================
  UI.openingDateError = function (date) {
    date = Utils.normalizeDateStr(date);
    if (!date) return '请选择开封日期';
    if (date > Utils.getTodayStr()) return '开封日期不能晚于今天';
    return '';
  };

  UI.syncOpenDatePicker = function (root, item) {
    var input = root.querySelector('[data-open-date-input]');
    var date = Utils.normalizeDateStr(input.value);
    input.max = Utils.getTodayStr();
    input.min = '';
    var error = UI.openingDateError(date);
    input.setAttribute('aria-invalid', String(Boolean(error)));
    root.querySelector('[data-open-date-error]').textContent = error;
    root.querySelectorAll('[data-open-date-offset]').forEach(function (button) {
      var active = date === Utils.shiftDaysFromToday(Number(button.dataset.openDateOffset));
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    var production = Utils.normalizeDateStr(item && item.prodDate);
    var earlyProduction = !error && production && date < production;
    var limit = Number(item && item.openDaysLimit) || 0;
    var expired = !error && limit > 0 && Utils.openShelfDaysRemaining(date, limit) < 0;
    var warning = root.querySelector('[data-open-date-warning]');
    warning.textContent = [earlyProduction ? '早于生产日期，请确认' : '', expired ? '按这个日期，开封保鲜期已过期' : ''].filter(Boolean).join(' · ');
    warning.classList.toggle('hidden-view', !earlyProduction && !expired);
    if (root.id === 'confirmOpenDateWrap') document.getElementById('confirmOkBtn').disabled = Boolean(error);
    var message = document.getElementById(root.dataset.messageId);
    if (message && date) {
      var when = document.createElement('strong');
      when.textContent = date === Utils.getTodayStr() ? '今天（' + Utils.formatCnDateText(date) + '）' : Utils.formatCnDateText(date);
      message.replaceChildren('将记为', when, '开封' + (limit > 0
        ? '，并按这个日期计算保鲜倒计时。' : '；未设置开封保鲜期，不计算保鲜倒计时。'));
    }
    return { date: date, error: error };
  };

  UI.prepareOpenDatePicker = function (root, item, date) {
    root.dataset.itemId = item.id;
    root.querySelector('[data-open-date-input]').value = Utils.normalizeDateStr(date) || Utils.getTodayStr();
    return UI.syncOpenDatePicker(root, item);
  };

  // ==================== PHOTO LIGHTBOX ====================
  UI.syncLightboxPosition = function (index) {
    var slides = document.getElementById('lightboxGallery').children;
    if (!slides.length) return;
    index = Math.max(0, Math.min(slides.length - 1, index));
    document.querySelectorAll('#lightboxDots button').forEach(function (button, i) {
      button.setAttribute('aria-current', i === index ? 'true' : 'false');
    });
    document.getElementById('lightboxPosition').textContent = (index + 1) + ' / ' + slides.length;
  };

  UI.openLightbox = function (item) {
    if (!item) return;
    var images = MP.getItemImages(item);
    if (!images.length) images = [MP.getItemCoverSrc(item)];
    var gallery = document.getElementById('lightboxGallery');
    document.getElementById('lightboxTitle').textContent = (item.brand || '') + ' · ' + (item.name || '');
    gallery.innerHTML = images.map(function (src, index) {
      return '<div class="lightbox-slide" role="group" aria-label="第 ' + (index + 1) + ' 张，共 ' + images.length +
        ' 张"><img ' + Utils.photoAttributes(src, item) + ' alt="' + Utils.escapeHtml(item.name || '商品') +
        '，照片 ' + (index + 1) + '"></div>';
    }).join('');
    gallery.scrollLeft = 0;
    var dots = document.getElementById('lightboxDots');
    dots.innerHTML = images.map(function (_, index) {
      return '<button type="button" data-photo-index="' + index + '" aria-label="查看第 ' + (index + 1) +
        ' 张照片" aria-current="' + (index === 0) + '"><span></span></button>';
    }).join('');
    dots.classList.toggle('hidden-view', images.length < 2);
    document.getElementById('lightboxPosition').classList.toggle('hidden-view', images.length < 2);
    UI.syncLightboxPosition(0);
    document.getElementById('lightboxMeta').textContent =
      '生产日期：' + Utils.formatListDate(item.prodDate, '未填写') + ' ｜ 到期日期：' + Utils.formatListDate(item.expDate) + (item.batchCode ? (' ｜ 购入渠道：' + item.batchCode) : '');
    UI.showModal('photoPreviewBackdrop', 'closeLightboxBtn');
  };

  UI.closeLightbox = function () {
    UI.hideModal('photoPreviewBackdrop');
    document.getElementById('lightboxGallery').replaceChildren();
    document.getElementById('lightboxDots').replaceChildren();
  };

})(typeof window !== 'undefined' ? window : globalThis);
