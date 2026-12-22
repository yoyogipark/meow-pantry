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

  UI.syncAllDateDisplays = function () {
    var ids = ['fieldProdDate', 'fieldExpDate', 'fieldOpenedDate', 'fieldFinishedDate', 'feedDateInput'];
    for (var i = 0; i < ids.length; i++) {
      var inp = document.getElementById(ids[i]);
      var txt = document.getElementById(ids[i] + 'Text');
      if (inp && txt) {
        txt.textContent = (ids[i] === 'feedDateInput' && Utils.formatFeedingDate(inp.value)) || inp.value || '选择日期';
        txt.classList.toggle('is-placeholder', !inp.value);
      }
    }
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
    if (tabName === 'daily') {
      UI.syncDailyQuickFeedFade();
      UI.syncDailyRecordTimes();
    }
    if (tabName === 'stats') {
      Stats.syncCareExpandability();
      Stats.syncFeedingRankExpandability();
    }
    window.scrollTo(0, 0);
  };

  // Hidden tabs are marked stale and rendered when they are next shown.
  var staleTabs = new Set();
  var tabRenderers = {
    pantry: function (resetMissingCategory) {
      UI.renderStatusCounts();
      UI.renderCategoryPills(resetMissingCategory);
      UI.renderBrandDropdown();
      UI.renderPantryList();
    },
    daily: function () { UI.renderDailyView(); },
    stats: function () { Stats.renderStatsView(); },
    settings: function () { UI.renderSettingsView(); },
    profile: function () { if (MP.CatProfileUI) MP.CatProfileUI.render(); }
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
    UI.syncAllDateDisplays();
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
    var form = document.getElementById('feedForm');
    var collapsed = !form.dataset.feedNoteOpen && !document.getElementById('feedNoteInput').value;
    document.getElementById('feedAddNursingNote').classList.toggle('hidden-view', !collapsed);
    document.getElementById('feedAddNursingNote').setAttribute('aria-expanded', String(!collapsed));
    document.getElementById('feedNoteField').classList.toggle('hidden-view', collapsed);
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
    document.getElementById('feedNoteLabel').textContent = '备注';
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
    delete feedForm.dataset.feedNoteOpen;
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
    UI.syncAllDateDisplays();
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
    delete feedForm.dataset.feedNoteOpen;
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
    var legacyAmount = UI.normalizeFeedAmount(lg.amount, linkedBatch, lg.category, false);
    if (MP.isFoodCategory(lg.category) && !legacyAmount.value) document.getElementById('feedAmountInput').dataset.requireExplicitUnit = 'true';
    else delete document.getElementById('feedAmountInput').dataset.requireExplicitUnit;
    delete document.getElementById('feedDeductStock').dataset.userOff;
    document.getElementById('feedNoteInput').value = lg.note || '';
    delete document.getElementById('feedForm').dataset.reminderSourceId;
    setFeedReminderDays(lg.reminderDays);
    document.getElementById('feedDeductStock').checked = false;
    document.getElementById('feedDeductBox').classList.add('hidden-view');
    UI.syncMedReminderVisibility();
    UI.syncAllDateDisplays();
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
    UI.showModal('historyModalBackdrop', st.historyItemFilter ? 'closeHistoryModalBtn' : 'historySearchInput');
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

  // ==================== ITEM ADD / EDIT / RESTOCK MODAL ====================
  /* QuickPickRow：品牌、常用规格、常用保质期、存放位置、购入渠道共用的单行横滑快捷选项；一进页面就显示 */
  UI.renderQuickPickRow = function (box, values, current, attr) {
    var list = values.slice(0, 12);
    box.innerHTML = list.map(function (value) {
      return '<button type="button" class="quick-pick-chip" ' + attr + '="' + Utils.escapeHtml(value) + '" aria-pressed="' + String(value === current) + '">' + Utils.escapeHtml(value) + '</button>';
    }).join('');
    box.parentElement.classList.toggle('hidden-view', !list.length);
  };
  UI.renderQuickLocationChips = function () {
    var current = document.getElementById('fieldLocation').value.trim();
    var supplies = MP.state.formCat === 'supplies';
    var locations = MP.state.items.filter(function (item) {
      return !supplies || item.category === 'supplies';
    }).map(function (item) { return (item.location || '').trim(); });
    var chips = Array.from(new Set(locations.concat(supplies ? [] : MP.COMMON_LOCATIONS))).filter(Boolean);
    UI.renderQuickPickRow(document.getElementById('quickLocationChips'), chips, current, 'data-pick-location');
    UI.renderQuickChannelChips();
  };
  UI.renderQuickChannelChips = function () {
    var current = document.getElementById('fieldBatch').value.trim();
    var channels = Array.from(new Set(MP.state.items.map(function (item) { return (item.batchCode || '').trim(); }))).filter(Boolean);
    UI.renderQuickPickRow(document.getElementById('quickBatchChips'), channels, current, 'data-pick-channel');
  };

  UI.renderQuickBrandChips = function () {
    UI.syncLocationSuggestion();
    var current = document.getElementById('fieldBrand').value.trim();
    var existing = {};
    var merged = [];
    MP.state.items.forEach(function (it) {
      if (MP.state.formCat === 'supplies' && it.category !== 'supplies') return;
      if (it.brand && it.brand.trim() && !existing[it.brand.trim()]) {
        existing[it.brand.trim()] = true;
        merged.push(it.brand.trim());
      }
    });
    (MP.state.formCat === 'supplies' ? [] : MP.COMMON_BRANDS).forEach(function (b) {
      if (!existing[b]) {
        existing[b] = true;
        merged.push(b);
      }
    });
    UI.renderQuickPickRow(document.getElementById('quickBrandChips'), merged, current, 'data-pick-brand');
  };


  UI.scrollModalCategoryIntoView = function () {
    var strip = document.getElementById('modalCatSelector');
    var selected = document.querySelector('#modalCatSelector [data-form-cat].active');
    if (!strip || !selected) return;
    var left = selected.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft;
    var target = left + selected.offsetWidth / 2 - strip.clientWidth / 2;
    target = Math.max(0, Math.min(target, Math.max(0, strip.scrollWidth - strip.clientWidth)));
    if (typeof strip.scrollTo === 'function') strip.scrollTo({ left: target, behavior: 'auto' });
    else strip.scrollLeft = target;
    UI.syncModalCategoryFade();
  };

  UI.syncModalCategoryFade = function () {
    var strip = document.getElementById('modalCatSelector');
    strip.parentElement.classList.toggle('has-before', strip.scrollLeft > 1);
    strip.parentElement.classList.toggle('has-more', strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
  };

  UI.resetFormPhotos = function (images) {
    MP.state.photoUploadToken++;
    MP.state.photoUploadPending = false;
    MP.state.formImages = (images || []).slice();
    UI.syncModalPhotoUI();
  };

  UI.itemPhotoCountBadge = function (item) {
    var count = MP.getItemImages(item).length;
    return count > 1 ? '<span class="item-photo-count" aria-label="' + count + ' 张照片">' +
      Utils.uiIcon('camera') + '<span>' + count + '</span></span>' : '';
  };

  UI.syncModalPhotoUI = function () {
    var st = MP.state;
    var images = st.formImages;
    var disabled = st.photoUploadPending ? ' disabled' : '';
    var photoItem = { category: st.formCat, images: images };
    Utils.setPhotoSource(document.getElementById('formPhotoPreview'), MP.getItemCoverSrc(photoItem), photoItem);
    document.getElementById('formPhotoCount').textContent = images.length + '/' + MP.MAX_ITEM_IMAGES;
    document.getElementById('formPhotoThumbs').innerHTML = images.map(function (src, index) {
      return '<div class="stock-photo-thumb' + (index === 0 ? ' is-cover' : '') + '">' +
        '<button type="button" data-photo-cover="' + index + '" aria-label="' +
        (index === 0 ? '当前封面，第 1 张照片' : '将第 ' + (index + 1) + ' 张照片设为封面') +
        '" aria-pressed="' + (index === 0) + '"' + disabled + '><img ' + Utils.photoAttributes(src, photoItem) + ' alt="商品照片 ' + (index + 1) + '">' +
        (index === 0 ? '<span class="stock-photo-cover-label">封面</span>' : '') + '</button>' +
        '<button type="button" class="stock-photo-remove" data-photo-remove="' + index +
        '" aria-label="删除第 ' + (index + 1) + ' 张照片"' + disabled + '>✕</button></div>';
    }).join('');
    var pickButton = document.getElementById('pickPhotoBtn');
    var photoRow = document.querySelector('.stock-form-photo');
    var photoStrip = document.querySelector('.stock-photo-strip');
    var full = images.length >= MP.MAX_ITEM_IMAGES;
    photoRow?.classList.toggle('has-photos', images.length > 0);
    photoStrip?.classList.toggle('is-full', full);
    document.getElementById('formPhotoFull')?.classList.toggle('hidden-view', !full);
    var buttonSlot = images.length ? photoStrip : photoRow;
    if (buttonSlot && pickButton.parentElement !== buttonSlot) buttonSlot.appendChild(pickButton);
    pickButton.disabled = st.photoUploadPending || full;
    document.getElementById('saveItemBtn').disabled = st.photoUploadPending;
    document.getElementById('photoCompressHint').textContent = st.photoUploadPending ? '正在压缩照片，请稍候…' :
      images.length ? '首张为封面 · 点击缩略图可更换' : '使用默认插画';
  };

  // Distinct palatability/tolerance labels for Ordinary Food vs Supplements vs Medicine!
  var subtypeDraft = {};
  var manualItemUnit = false;
  var usageDrafts = {};
  var usageDraftKey = null;
  var itemFormSource = null;
  var packagingTouched = false;
  UI.touchPackaging = function () {
    packagingTouched = true;
    UI.syncPurchasePackaging();
  };

  function resetSubtypeForm(item, editing) {
    subtypeDraft = {};
    usageDrafts = {};
    usageDraftKey = null;
    itemFormSource = item || null;
    manualItemUnit = Boolean(item);
    packagingTouched = false;
    if (!item || !item.subtype) return;
    if (MP.FOOD_SUBTYPES[item.category]) subtypeDraft[item.category] = item.subtype;
  }

  function syncItemSubtype(catKey) {
    var config = MP.FOOD_SUBTYPES[catKey];
    var field = document.getElementById('fieldSubtype');
    var custom = document.getElementById('fieldSubtypeCustom');
    var editing = Boolean(document.getElementById('fieldId').value);
    document.getElementById('itemSubtypeWrap').classList.toggle('hidden-view', !config || Boolean(config.hidden));
    field.disabled = !config;
    field.required = Boolean(config && !config.optional && !editing);
    field.options.length = 0;
    custom.classList.add('hidden-view');
    custom.disabled = true;
    if (!config) return;
    document.getElementById('itemSubtypeLabel').textContent = config.label;
    field.add(new Option(editing ? '未指定' : '请选择' + config.label, ''));
    config.options.forEach(function (option) { field.add(new Option(option, option)); });
    if (config.custom) field.add(new Option('自定义…', '__custom__'));
    var value = subtypeDraft[catKey] ?? (!editing && !config.innerUnits && !config.optional ? config.options[0] : '');
    if (value && !config.options.includes(value)) {
      if (config.custom) {
        custom.value = value;
        value = '__custom__';
      } else field.add(new Option(value + '（历史）', value));
    }
    field.value = value;
    custom.classList.toggle('hidden-view', value !== '__custom__');
    custom.disabled = value !== '__custom__';
  }

  var formEffectTags = [];
  var effectPickerGroup = '全部';
  var effectPickerCreating = false;
  var effectPickerDraftName = '';
  var effectPickerDraftColor = '';
  UI.resetFormEffectTags = function (item) {
    formEffectTags = item && Array.isArray(item.effectTags) ? item.effectTags.slice() : [];
    document.getElementById('fieldSpec').dataset.noteMigrated = String(Boolean(item && item.legacySpecInNotes));
    effectPickerCreating = false;
    effectPickerDraftName = '';
    document.getElementById('fieldEffectCustom').value = '';
    UI.setEffectPickerOpen(false);
  };
  UI.getFormEffectTags = function () { return formEffectTags.slice(); };
  /* 表单里只占一行：已选的 EffectChip 横排，放不下的截断，右边「+」打开选择功效弹层 */
  UI.renderFormEffectTags = function () {
    var count = formEffectTags.length;
    document.getElementById('stockEffectTags').innerHTML = formEffectTags.map(function (tag) {
      return Utils.effectChip(tag, 'effect-chip--compact');
    }).join('');
    var badge = document.getElementById('stockEffectCount');
    badge.hidden = !count;
    badge.textContent = '已选 ' + Utils.formatNumber(count);
    document.getElementById('stockEffectHint').hidden = count > 0;
    UI.syncEffectFieldLayout();
    UI.syncMoreSummary();
  };
  /* 已选标签放得进第一行剩余宽度就接在「已选N」后面（单行），否则换到第二行（.is-multi） */
  UI.syncEffectFieldLayout = function () {
    var body = document.getElementById('stockEffectBody');
    var chips = Array.from(document.getElementById('stockEffectTags').children);
    if (!body.clientWidth || body.closest('.effect-field').classList.contains('is-open')) return;
    var gap = 6;
    var count = document.getElementById('stockEffectCount');
    var need = document.getElementById('stockEffectLabel').offsetWidth + (count.hidden ? 0 : gap + count.offsetWidth);
    chips.forEach(function (chip) { need += gap + chip.offsetWidth; });
    var padding = parseFloat(getComputedStyle(body).paddingRight) || 0;
    body.classList.toggle('is-multi', chips.length > 0 && need > body.clientWidth - padding);
  };
  UI.toggleFormEffectTag = function (tag) {
    var index = formEffectTags.indexOf(tag);
    if (index < 0) formEffectTags.push(tag);
    else formEffectTags.splice(index, 1);
    UI.renderFormEffectTags();
  };

  var EFFECT_CFG = function () { return MP.EFFECT_ICONS; };
  function effectPickerTags() {
    var cfg = EFFECT_CFG();
    var customs = Utils.getCustomEffects().map(function (row) { return row.name; });
    formEffectTags.forEach(function (tag) {
      if (!Utils.isPresetEffect(tag) && !customs.includes(tag)) customs.push(tag);
    });
    return { presets: cfg.items.map(function (item) { return item.name; }), customs: customs };
  }
  function effectIsSelected(tag) {
    var alias = EFFECT_CFG().aliases[tag];
    return formEffectTags.includes(tag) || Boolean(alias && formEffectTags.includes(alias)) ||
      Object.keys(EFFECT_CFG().aliases).some(function (old) { return EFFECT_CFG().aliases[old] === tag && formEffectTags.includes(old); });
  }
  UI.renderEffectPicker = function () {
    var cfg = EFFECT_CFG();
    var tags = effectPickerTags();
    document.getElementById('effectPickerCount').textContent = '已选 ' + Utils.formatNumber(formEffectTags.length) + ' 个';
    document.getElementById('effectPickerTabs').innerHTML = ['全部'].concat(cfg.groups).map(function (group) {
      return '<button type="button" class="effect-picker-tab" data-effect-group="' + group + '" aria-pressed="' + String(group === effectPickerGroup) + '">' + group + '</button>';
    }).join('');
    var presets = tags.presets.filter(function (name) {
      return effectPickerGroup === '全部' || Utils.effectInfo(name).group === effectPickerGroup;
    });
    var customs = effectPickerGroup === '全部' ? tags.customs : [];
    function cell(tag, deletable) {
      var selected = effectIsSelected(tag);
      return '<div class="effect-picker-cell"><button type="button" class="effect-badge-cell" data-effect-pick="' + Utils.escapeHtml(tag) +
        '" aria-pressed="' + String(selected) + '">' + Utils.effectBadge(tag, { small: true, selected: selected }) +
        '<span class="effect-badge-name">' + Utils.escapeHtml(tag) + '</span></button>' +
        (deletable ? '<button type="button" class="effect-cell-del" data-effect-delete="' + Utils.escapeHtml(tag) + '" aria-label="删除自定义功效 ' + Utils.escapeHtml(tag) + '">×</button>' : '') + '</div>';
    }
    var html = presets.map(function (tag) { return cell(tag, false); }).join('') +
      customs.map(function (tag) { return cell(tag, true); }).join('');
    if (effectPickerGroup === '全部') {
      html += '<div class="effect-picker-cell"><button type="button" class="effect-badge-cell" data-effect-new="1" aria-expanded="' + String(effectPickerCreating) + '" aria-controls="effectCreateCard">' +
        '<span class="effect-new-circle" aria-hidden="true">+</span><span class="effect-badge-name">新建</span></button></div>';
    }
    document.getElementById('effectPickerGrid').innerHTML = html;
    UI.renderEffectCreateCard();
  };
  UI.renderEffectCreateCard = function () {
    var card = document.getElementById('effectCreateCard');
    var wrap = card.closest('.effect-create-wrap');
    wrap.classList.toggle('is-open', effectPickerCreating);
    card.inert = !effectPickerCreating;
    document.getElementById('effectCreateColors').innerHTML = EFFECT_CFG().custom.colors.map(function (col) {
      return '<button type="button" class="effect-color-dot" data-effect-color="' + col + '" aria-pressed="' + String(col === effectPickerDraftColor) +
        '" aria-label="颜色 ' + col + '" style="--eff-col:' + col + '"></button>';
    }).join('');
  };
  UI.setEffectPickerOpen = function (open) {
    var field = document.getElementById('stockEffectTagsField');
    var panel = document.getElementById('effectPickerPanel');
    if (open) {
      effectPickerGroup = '全部';
      effectPickerDraftColor = effectPickerDraftColor || EFFECT_CFG().custom.col;
      UI.renderEffectPicker();
    } else {
      if (effectPickerCreating && effectPickerDraftName.trim()) UI.addFormEffectTag(true);
      effectPickerCreating = false;
      effectPickerDraftName = '';
      document.getElementById('fieldEffectCustom').value = '';
      UI.renderEffectCreateCard();
    }
    field.classList.toggle('is-open', open);
    panel.inert = !open;
    document.getElementById('openEffectPickerBtn').setAttribute('aria-expanded', String(open));
    if (!open) UI.syncEffectFieldLayout();
  };
  UI.closeEffectPicker = function () { UI.setEffectPickerOpen(false); };
  UI.addFormEffectTag = function (silent) {
    var cfg = EFFECT_CFG();
    var input = document.getElementById('fieldEffectCustom');
    var name = input.value.trim();
    if (!name) { if (!silent) { UI.showToast('请输入功效名称'); input.focus(); } return; }
    if (Array.from(name).length > cfg.custom.maxLength) { UI.showToast('功效名称最多 ' + cfg.custom.maxLength + ' 个字'); input.focus(); return; }
    if (!Utils.isPresetEffect(name) && !Utils.getCustomEffects().some(function (row) { return row.name === name; })) {
      Utils.addCustomEffect(name, effectPickerDraftColor || cfg.custom.col);
    }
    if (!formEffectTags.includes(name)) formEffectTags.push(name);
    effectPickerCreating = false;
    effectPickerDraftName = '';
    input.value = '';
    UI.renderFormEffectTags();
    UI.renderEffectPicker();
  };
  UI.initEffectPicker = function () {
    var field = document.getElementById('stockEffectTagsField');
    if (global.ResizeObserver) new global.ResizeObserver(function () { UI.syncEffectFieldLayout(); }).observe(document.getElementById('stockEffectBody'));
    document.getElementById('openEffectPickerBtn').addEventListener('click', function () {
      UI.setEffectPickerOpen(!field.classList.contains('is-open'));
    });
    document.getElementById('effectPickerDoneBtn').addEventListener('click', UI.closeEffectPicker);
    document.getElementById('effectPickerPanel').addEventListener('click', function (ev) {
      var pick = ev.target.closest('[data-effect-pick]');
      if (pick) { UI.toggleFormEffectTag(pick.dataset.effectPick); UI.renderEffectPicker(); return; }
      var group = ev.target.closest('[data-effect-group]');
      if (group) { effectPickerGroup = group.dataset.effectGroup; UI.renderEffectPicker(); return; }
      var del = ev.target.closest('[data-effect-delete]');
      if (del) {
        var tag = del.dataset.effectDelete;
        Utils.removeCustomEffect(tag);
        var at = formEffectTags.indexOf(tag);
        if (at >= 0) formEffectTags.splice(at, 1);
        UI.renderFormEffectTags();
        UI.renderEffectPicker();
        return;
      }
      if (ev.target.closest('[data-effect-new]')) {
        effectPickerCreating = !effectPickerCreating;
        effectPickerDraftColor = effectPickerDraftColor || EFFECT_CFG().custom.col;
        UI.renderEffectPicker();
        if (effectPickerCreating) document.getElementById('fieldEffectCustom').focus({ preventScroll: true });
        return;
      }
      var color = ev.target.closest('[data-effect-color]');
      if (color) {
        effectPickerDraftColor = color.dataset.effectColor;
        Array.from(document.querySelectorAll('#effectCreateColors [data-effect-color]')).forEach(function (dot) {
          dot.setAttribute('aria-pressed', String(dot === color));
        });
        return;
      }
      if (ev.target.closest('#addEffectCustomBtn')) UI.addFormEffectTag();
    });
    document.addEventListener('click', function (ev) {
      if (!effectPickerCreating || ev.target.closest('#effectCreateCard, [data-effect-new]')) return;
      effectPickerCreating = false;
      UI.renderEffectPicker();
    });
    document.getElementById('fieldEffectCustom').addEventListener('input', function (ev) { effectPickerDraftName = ev.target.value; });
    document.getElementById('fieldEffectCustom').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); UI.addFormEffectTag(); }
    });
  };

  UI.syncItemUsageConfig = function () {
    var category = MP.state.formCat;
    var subtype = document.getElementById('fieldSubtype').value;
    var key = category + ':' + subtype;
    var unitField = document.getElementById('fieldUsageUnit');
    var amount = document.getElementById('fieldUsagePerItem');
    var changed = usageDraftKey !== key;
    if (changed) {
      if (usageDraftKey !== null) {
        usageDrafts[usageDraftKey] = { unit: unitField.value, amount: amount.value };
        var saved = usageDrafts[key] || { unit: '', amount: '' };
        unitField.value = saved.unit;
        amount.value = saved.amount;
      }
      usageDraftKey = key;
    }

    var rule = MP.ITEM_FORM_RULES[category]?.[subtype] || {};
    var fixedUnit = rule.feedUnit || '';
    var liquid = Boolean(rule.selectLiquidUnit);
    var stockUnit = document.getElementById('fieldUnit').value || '件';
    var legacyStick = category === 'treat' && fixedUnit === '支' && itemFormSource?.unit !== '支' &&
      itemFormSource && itemFormSource.category === category && itemFormSource.subtype === subtype;
    var conflictingRatio = Boolean(amount.value && unitField.value === stockUnit && Number(amount.value) !== 1);
    var hidden = ['dry', 'can', 'supplies'].includes(category) ||
      (rule.conversionLayout === 'none' && !legacyStick && !conflictingRatio) ||
      (!subtype && !unitField.value && !amount.value);
    var legacyUnit = Boolean(unitField.value && ((fixedUnit && unitField.value !== fixedUnit) ||
      (liquid && !['滴', 'ml'].includes(unitField.value))));
    var inline = rule.conversionLayout === 'inline' || Boolean(legacyStick) || conflictingRatio;
    var details = document.getElementById('stockUsageConfig');
    if (changed) details.open = false;
    details.classList.toggle('hidden-view', hidden);
    details.classList.toggle('stock-usage-inline', inline);
    document.getElementById('stockUsageSummary').classList.toggle('hidden-view', inline);
    if (inline) details.open = true;
    if (fixedUnit && !legacyUnit) unitField.value = fixedUnit;
    Array.from(unitField.options).forEach(function (option) {
      option.hidden = Boolean(liquid && option.value && !['滴', 'ml', unitField.value].includes(option.value));
    });
    unitField.options[0].textContent = liquid ? '请选择滴或毫升' : '使用默认单位';
    unitField.dataset.syncedUnit = unitField.value;
    document.getElementById('stockUsageUnitField').classList.toggle('hidden-view', Boolean(fixedUnit && !legacyUnit));
    var usageUnit = unitField.value;
    document.getElementById('stockUsageStatus').textContent =
      usageUnit && Number(amount.value) > 0 ? '每' + stockUnit + ' ' + amount.value + ' ' + usageUnit : '未设置';
    document.getElementById('stockUsageAmountLabel').textContent =
      '每' + stockUnit + '含几' + (usageUnit || '个使用单位');
    document.getElementById('stockUsageHelp').textContent = legacyUnit
      ? '沿用原有换算单位；如需更改，请确认换算数量。'
      : conflictingRatio ? '库存单位与投喂单位相同，请清空换算数量或改为 1。'
      : legacyStick ? '旧商品按' + itemFormSource.unit + '入库，可核对原有换算数量。'
      : rule.help ? rule.help
      : usageUnit && usageUnit === stockUnit
        ? '库存单位与投喂单位相同，按 1 ' + stockUnit + '计算，无需填写。'
        : '未填写换算时仅记录，不按该单位扣库存。';
  };

  function configuredInnerUnit(category) {
    var units = MP.FOOD_SUBTYPES[category]?.innerUnits;
    var subtype = document.getElementById('fieldSubtype').value;
    return units && Object.hasOwn(units, subtype) ? units[subtype] : '';
  }

  UI.syncItemUnits = function (resetUnit) {
    var category = MP.state.formCat;
    var subtype = document.getElementById('fieldSubtype').value;
    var rule = MP.ITEM_FORM_RULES[category]?.[subtype] || {};
    var allowedUnits = rule.units || MP.ITEM_FORM_CATEGORY_UNITS[category] || MP.ITEM_FORM_DEFAULTS.units;
    var field = document.getElementById('fieldUnit');
    var current = field.value;
    var enabled = document.getElementById('fieldPackagingEnabled').checked;
    var outer = document.getElementById('fieldPackOuterUnit').value;
    var units = allowedUnits.filter(function (unit) {
      return !enabled || unit !== outer;
    });
    var editing = Boolean(document.getElementById('fieldId').value);
    var original = itemFormSource && itemFormSource.category === category &&
      (editing || subtype === itemFormSource.subtype) && current === itemFormSource.unit;
    var fallbackUnit = rule.defaultUnit || (!subtype && MP.FOOD_SUBTYPES[category]?.defaultInnerUnit) || MP.CATEGORIES[category].defaultUnit;
    var keepManual = resetUnit && manualItemUnit && !editing && Boolean(current);
    var selected = resetUnit && !keepManual ? fallbackUnit : current;
    var unchangedDuplicate = editing && itemFormSource?.purchasePackaging?.outerUnit === selected;
    var mayKeep = (editing || original) && (!enabled || selected !== outer || unchangedDuplicate);
    if (selected && !units.includes(selected) && mayKeep && !resetUnit) {
      units.push(selected);
    }
    if (!units.includes(selected)) selected = units.includes(fallbackUnit) ? fallbackUnit : (units[0] || '');
    field.replaceChildren();
    units.forEach(function (unit) {
      var historical = !allowedUnits.includes(unit) || (enabled && unit === outer);
      var option = new Option(unit + (historical ? '（历史）' : ''), unit);
      if (historical) option.dataset.historicalUnit = 'true';
      field.add(option);
    });
    field.value = selected;
    if (field.value !== current) {
      document.getElementById('fieldNetWeightLabel').textContent = category === 'supplies'
        ? '每份规格' : (field.value ? '每' + field.value + '净含量' : '每件净含量');
    }
  };

  UI.updateItemSubtype = function () {
    var catKey = MP.state.formCat;
    var field = document.getElementById('fieldSubtype');
    var custom = document.getElementById('fieldSubtypeCustom');
    custom.classList.toggle('hidden-view', field.value !== '__custom__');
    custom.disabled = field.value !== '__custom__';
    subtypeDraft[catKey] = field.value === '__custom__' ? custom.value.trim() : field.value;
    UI.syncItemUnits(!document.getElementById('fieldId').value);
    UI.syncItemUsageConfig();
    UI.renderFormEffectTags();
    UI.syncNetWeightUnitOptions();
    UI.syncNetWeight();
    renderStockWeightPresets(MP.state.formCat);
    UI.syncStockRequiredProgress();
  };

  UI.markItemUnitManual = function () {
    manualItemUnit = true;
    UI.syncUnitChangeHints();
  };

  UI.syncUnitChangeHints = function () {
    var unit = document.getElementById('fieldUnit');
    var id = document.getElementById('fieldId').value;
    var item = id && MP.state.items.find(function (entry) { return entry.id === id; });
    var changed = Boolean(item && !item.sourceBatchId && unit.value && unit.value !== item.unit);
    var hint = document.getElementById('unitChangeHint');
    hint.textContent = changed ? '单位已由 ' + item.unit + ' 改为 ' + unit.value + '：数量 ' +
      Utils.formatNumber(Number(item.quantity) || 0) + ' 不变，请确认' +
      (item.category === 'supplies' ? '每份规格。' : '每' + unit.value + '净含量。') : '';
    hint.classList.toggle('hidden-view', !hint.textContent);
  };

  function findFormProduct(predicate, useEnteredWeight) {
    var product = { category: MP.state.formCat };
    [['brand', 'fieldBrand'], ['name', 'fieldName'], ['spec', 'fieldSpec'], ['unit', 'fieldUnit']].forEach(function (pair) {
      product[pair[0]] = document.getElementById(pair[1]).value.trim();
    });
    if (!product.brand || !product.name) return null;
    var weight = useEnteredWeight ? Number(document.getElementById('fieldNetWeight').value) : 0;
    if (weight > 0 && (MP.state.formCat === 'supplies' ||
        (['supp', 'med'].includes(MP.state.formCat) && document.getElementById('fieldNetWeightUnit').value === '毫升'))) {
      product.unit_spec_value = weight;
      product.unit_spec_unit = document.getElementById('fieldNetWeightUnit').value;
    } else if (weight > 0) product.unit_net_weight_g = MP.state.formCat === 'med' &&
      document.getElementById('fieldNetWeightUnit').value === '毫克' ? weight / 1000 : weight;
    var key = Domain.getProductGroupKey(product);
    var matches = MP.state.items.filter(function (item) {
      var match = weight > 0 ? item : Object.assign({}, item, {
        unit_net_weight_g: null, unit_spec_value: null, unit_spec_unit: ''
      });
      return predicate(item) && Domain.getProductGroupKey(match) === key;
    });
    if (!weight && ['supplies', 'supp', 'med'].includes(MP.state.formCat) && matches.some(function (item) {
      return Domain.getProductGroupKey(item) !== Domain.getProductGroupKey(matches[0]);
    })) return null;
    return matches[0] || null;
  }

  function renderStockWeightPresets(category) {
    if (category === 'supplies') {
      var unitSelect = document.getElementById('fieldNetWeightUnit');
      var currentUnit = unitSelect.value;
      unitSelect.replaceChildren.apply(unitSelect, MP.SUPPLY_SPEC_UNITS.map(function (unit) {
        return new Option(unit, unit);
      }));
      unitSelect.value = MP.SUPPLY_SPEC_UNITS.includes(currentUnit) ? currentUnit : '克';
      delete unitSelect.dataset.legacyUnit;
      document.getElementById('stockWeightPresetLabel').textContent = '常用单位';
      document.getElementById('stockWeightPresets').classList.remove('hidden-view');
      document.getElementById('stockWeightPresetOptions').innerHTML = MP.SUPPLY_SPEC_UNITS.map(function (unit) {
        return '<button type="button" data-spec-unit="' + unit + '" class="quick-pick-chip">' + unit + '</button>';
      }).join('');
      return;
    }
    document.getElementById('stockWeightPresetLabel').textContent = '常用规格';
    if (['supp', 'med'].includes(category) && document.getElementById('fieldNetWeightUnit').value !== '克') {
      document.getElementById('stockWeightPresets').classList.add('hidden-view');
      document.getElementById('stockWeightPresetOptions').replaceChildren();
      return;
    }
    var weights = MP.STOCK_WEIGHT_PRESETS[category === 'can' ? 'can_' + UI.formUsage() : category] || [];
    document.getElementById('stockWeightPresets').classList.toggle('hidden-view', !weights.length);
    document.getElementById('stockWeightPresetOptions').innerHTML = weights.map(function (grams) {
      return '<button type="button" data-preset-grams="' + grams + '" class="quick-pick-chip">' +
        (grams >= 1000 ? Utils.formatNumber(grams / 1000) + '千克' : grams + '克') + '</button>';
    }).join('');
  }

  /* 湿粮用途（主食 | 零食）：只在湿粮分类显示，只换常用规格，不动已填内容、不影响必填进度 */
  UI.formUsage = function () {
    return document.getElementById('stockUsageMode').dataset.usage === 'snack' ? 'snack' : 'main';
  };

  UI.setFormUsage = function (usage) {
    var picker = document.getElementById('stockUsageMode');
    picker.dataset.usage = usage === 'snack' ? 'snack' : 'main';
    picker.querySelectorAll('button').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.stockUsage === picker.dataset.usage));
    });
  };

  UI.syncFormUsageVisibility = function () {
    var wet = MP.state.formCat === 'can';
    document.getElementById('stockUsageMode').classList.toggle('hidden-view', !wet);
    // 开关占据标题行右侧，湿粮时不再显示「类别：湿粮」文字
    document.getElementById('stockFormCategoryNote').classList.toggle('hidden-view', wet);
  };

  UI.refreshNetWeightPresets = function () {
    renderStockWeightPresets(MP.state.formCat);
    syncStockWeightPresets();
  };

  UI.syncNetWeightUnitOptions = function () {
    var category = MP.state.formCat;
    if (!['supp', 'med'].includes(category)) return;
    var select = document.getElementById('fieldNetWeightUnit');
    var previous = select.value;
    var units = category === 'med' ? ['克', '毫升', '毫克'] : ['克', '毫升'];
    var desired = select.dataset.manualSpecUnit && units.includes(previous) ? previous :
      ((category === 'supp' && document.getElementById('fieldSubtype').value === '液体') ||
       (category === 'med' && document.getElementById('fieldSubtype').value === '滴剂/液体') ? '毫升' : '克');
    if (previous && units.includes(previous) && previous !== desired &&
        document.getElementById('fieldNetWeight').value) {
      document.getElementById('fieldNetWeight').value = '';
      UI.showToast('规格单位已更改，请重新填写净含量');
    }
    select.replaceChildren.apply(select, units.map(function (unit) { return new Option(unit, unit); }));
    select.value = desired;
  };

  function setSupplySpecUnit(unit) {
    var select = document.getElementById('fieldNetWeightUnit');
    var value = unit || '克';
    var legacy = !MP.SUPPLY_SPEC_UNITS.includes(value);
    if (legacy) select.add(new Option(value + '（旧单位，请选择容量单位）', value));
    select.value = value;
    select.dataset.legacyUnit = legacy ? '1' : '';
    return legacy;
  }

  function syncStockWeightPresets() {
    var weight = Number(document.getElementById('fieldNetWeight').value);
    document.querySelectorAll('#stockWeightPresetOptions button').forEach(function (button) {
      var active = button.dataset.specUnit
        ? button.dataset.specUnit === document.getElementById('fieldNetWeightUnit').value
        : weight === Number(button.dataset.presetGrams);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  UI.syncNetWeight = function (resetValue) {
    var input = document.getElementById('fieldNetWeight');
    var category = MP.state.formCat;
    var wet = category === 'can';
    var supplies = category === 'supplies';
    var specChoice = supplies || ['supp', 'med'].includes(category);
    var id = document.getElementById('fieldId').value;
    var required = Utils.requiresUnitWeight(category) || (!id && category === 'med');
    var unit = document.getElementById('fieldUnit').value;
    document.getElementById('netWeightUnit').textContent = MP.ITEM_FORM_DEFAULTS.netWeightUnit;
    document.getElementById('itemModalBackdrop').classList.toggle('is-editing-item', Boolean(id));
    document.getElementById('fieldNetWeightLabel').textContent = supplies ? '每份规格' : (unit ? '每' + unit + '净含量' : '每件净含量');
    document.getElementById('netWeightUnit').classList.toggle('hidden-view', specChoice);
    document.getElementById('fieldNetWeightUnit').classList.toggle('hidden-view', !specChoice);
    UI.syncUnitChangeHints();
    var subtype = document.getElementById('fieldSubtype').value;
    input.required = required;
    document.getElementById('netWeightRequired').classList.toggle('hidden-view', !required);
    document.getElementById('netWeightField').classList.remove('hidden-view');
    document.getElementById('itemPackageWeight').classList.remove('hidden-view');
    input.placeholder = wet ? (subtype === '餐包' ? '40 / 50' : '85 / 170')
      : ({ dry: '1500', freeze: '100', treat: '15', supp: '60', med: '1', supplies: '6' })[category] || '';
    if (resetValue) {
      input.value = '';
      delete input.dataset.manualWeight;
      delete document.getElementById('fieldNetWeightUnit').dataset.manualSpecUnit;
    }
    if (id || input.dataset.manualWeight) return;
    var specUnit = document.getElementById('fieldNetWeightUnit');
    var match = findFormProduct(function (item) {
      return (supplies || (specChoice && specUnit.value === '毫升'))
        ? Number(item.unit_spec_value) > 0 && MP.SUPPLY_SPEC_UNITS.includes(item.unit_spec_unit) &&
          (!specUnit.dataset.manualSpecUnit || specUnit.value === item.unit_spec_unit)
        : item.unit_net_weight_g > 0;
    });
    input.value = match ? ((supplies || (specChoice && specUnit.value === '毫升')) ? match.unit_spec_value :
      (category === 'med' && specUnit.value === '毫克' ? match.unit_net_weight_g * 1000 : match.unit_net_weight_g)) : '';
    if (supplies && match && !specUnit.dataset.manualSpecUnit) specUnit.value = match.unit_spec_unit;
    if (supplies) syncStockWeightPresets();
  };

  UI.setProductionDatePending = function (pending) {
    var input = document.getElementById('fieldProdDate');
    input.closest('.ios-date-wrap').classList.toggle('stock-form-date-pending', pending);
    document.getElementById('productionDatePending').classList.toggle('hidden-view', !pending);
  };

  UI.confirmProductionDate = function () {
    document.getElementById('fieldProdDate').dataset.confirmed = '1';
    UI.setProductionDatePending(false);
  };

  UI.suggestProductionDate = function () {
    var input = document.getElementById('fieldProdDate');
    var expiry = document.getElementById('fieldExpDate');
    if (MP.state.formCat === 'supplies') {
      if (!document.getElementById('fieldId').value) {
        input.value = '';
        expiry.value = '';
      }
      UI.syncAllDateDisplays();
      return;
    }
    if (document.getElementById('fieldId').value || document.getElementById('stockDateMode').dataset.mode === 'expiry' || input.dataset.confirmed ||
        (expiry.value && expiry.value !== expiry.dataset.computed)) return;
    var match = findFormProduct(function (item) { return Boolean(item.prodDate); }, true);
    input.value = match ? match.prodDate : '';
    UI.setProductionDatePending(Boolean(input.value));
    if (input.value) UI.autoComputeExpDate();
    else if (expiry.value === expiry.dataset.computed) expiry.value = '';
    UI.renderStockDateEstimate();
    UI.syncAllDateDisplays();
  };

  UI.findSimilarLocation = function (location) {
    if (location.length < 2) return '';
    var existing = MP.state.items.map(function (item) { return (item.location || '').trim(); }).filter(Boolean);
    if (existing.includes(location)) return '';
    return existing.find(function (value) {
      var difference = Math.abs(location.length - value.length);
      return difference <= 2 && Math.min(location.length, value.length) >= 2 &&
        (value.includes(location) || location.includes(value));
    }) || '';
  };

  UI.syncLocationSuggestion = function () {
    UI.renderQuickLocationChips();
    var location = document.getElementById('fieldLocation').value.trim();
    var hint = document.getElementById('locationSuggestion');
    hint.replaceChildren();
    var similar = UI.findSimilarLocation(location);
    if (!similar) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'stock-form-link';
    button.dataset.pickLocation = similar;
    button.textContent = '使用「' + similar + '」';
    hint.append('相似位置：', button);
  };

  UI.syncModalCategoryUI = function (catKey, applyDefaults) {
    var st = MP.state;
    if (applyDefaults && st.formCat !== catKey) {
      manualItemUnit = false;
      delete document.getElementById('fieldNetWeightUnit').dataset.manualSpecUnit;
    }
    st.formCat = catKey;
    var catInfo = MP.CATEGORIES[catKey] || MP.CATEGORIES.dry;
    var supplies = catKey === 'supplies';
    var sheet = document.querySelector('.stock-form-sheet');
    if (sheet) sheet.dataset.cat = catKey;
    var titleIcon = document.getElementById('stockFormTitleIcon');
    if (titleIcon) titleIcon.innerHTML = Utils.getCategoryIcon(catKey, 20);
    var editIcon = document.getElementById('stockEditIcon');
    if (editIcon) editIcon.innerHTML = Utils.getCategoryIcon(catKey, 24);
    var categoryNote = document.getElementById('stockFormCategoryNote');
    if (categoryNote) categoryNote.textContent = '类别：' + catInfo.label;
    UI.syncFormUsageVisibility();
    var form = document.getElementById('itemForm');
    form.classList.toggle('stock-form-supplies', supplies);
    var dates = document.getElementById('stockFormDates');
    var more = document.getElementById('stockFormMore');
    var moreBody = more.querySelector('.stock-form-more-body');
    if (supplies && dates.parentElement !== moreBody) moreBody.prepend(dates);
    if (!supplies && dates.parentElement === moreBody) (document.getElementById('batchOpeningCard') || more).before(dates);
    document.getElementById('stockDateRequired').classList.toggle('hidden-view', supplies);
    document.getElementById('stockDateHint').classList.toggle('hidden-view', supplies);
    document.getElementById('stockDateHeading').classList.remove('hidden-view');
    document.getElementById('shelfPresetsBar').classList.remove('hidden-view');
    document.getElementById('openLimitColWrap').classList.remove('hidden-view');
    document.getElementById('stockPackagingSupplementField').classList.toggle('hidden-view', !supplies);
    document.getElementById('stockEffectTagsField').classList.toggle('hidden-view', supplies);
    document.getElementById('fieldSpecLabel').textContent = supplies ? '款式补充' : '包装补充';
    document.getElementById('fieldSpec').placeholder = supplies ? '如：无香 / 绿茶香' : '如：每袋独立密封';
    document.getElementById('fieldSpecHelp').textContent = supplies
      ? '款式不同请分别填写；同款请保持一致。' : '补充包装版本或密封方式。';
    document.getElementById('fieldNotes').placeholder = supplies
      ? '如：吸水性好、粉尘少、需要搭配垃圾袋'
      : '如：需兑温水骗水、换粮7日过渡用...';
    document.querySelector('#stockPurchasePackaging > .purchase-packaging-toggle').classList.toggle('hidden-view', supplies);
    if (supplies) {
      document.getElementById('fieldPackagingEnabled').checked = false;
      document.getElementById('stockFormMore').querySelector('.stock-form-more-hint').textContent = '日期 · 位置 · 渠道 · 备注';
    } else {
      document.getElementById('stockFormMore').querySelector('.stock-form-more-hint').textContent = '适口性 · 位置 · 渠道 · 备注';
    }
    var btns = document.querySelectorAll('#modalCatSelector [data-form-cat]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-form-cat') === catKey);
    }
    if (applyDefaults) {
      var unitField = document.getElementById('fieldUnit');
      if (!manualItemUnit && !MP.FOOD_SUBTYPES[catKey]?.innerUnits) unitField.value = catInfo.defaultUnit;
      var openLimit = document.getElementById('fieldOpenLimit');
      var shelfValue = document.getElementById('fieldShelfValue');
      var shelfUnit = document.getElementById('fieldShelfUnit');
      if (!openLimit.dataset.custom) openLimit.value = catKey === 'med' || supplies ? '' : String(catInfo.defaultOpenDays);
      if (!shelfValue.dataset.custom) {
        shelfValue.value = supplies ? '' : String(catInfo.defaultShelfMonths);
        shelfUnit.value = 'months';
      }
      if (supplies) {
        resetFormProductionDate('');
        document.getElementById('fieldExpDate').value = '';
        document.getElementById('fieldExpDate').dataset.lastValid = '';
      }
    }
    var nameExamples = { dry: '鸡肉无谷配方', can: '鸡肉主食罐', freeze: '冻干鸡胸肉', treat: '金枪鱼猫条', supp: '益生菌', med: '大宠爱外驱', supplies: '豆腐猫砂 / 宠物湿巾' };
    document.getElementById('fieldName').placeholder = '如：' + (nameExamples[catKey] || nameExamples.dry);
    var presetMonths = catKey === 'dry' ? [12, 18, 21, 24] : catKey === 'can' ? [18, 24, 36] : [12, 24, 36];
    document.getElementById('stockShelfPresetOptions').innerHTML = presetMonths.map(function (months) {
      return '<button type="button" data-preset-months="' + months + '" class="quick-pick-chip">' + months + '个月</button>';
    }).join('');
    UI.selectStockDateMode(document.getElementById('stockDateMode').dataset.mode || 'production');
    UI.renderStockDateEstimate();
    syncItemSubtype(catKey);
    UI.renderFormEffectTags();
    UI.syncItemUnits(Boolean(applyDefaults));
    UI.syncItemUsageConfig();
    UI.syncNetWeightUnitOptions();
    renderStockWeightPresets(catKey);
    var palatabilityField = document.getElementById('palatabilityFieldWrap');
    palatabilityField.classList.toggle('hidden-view', supplies);
    palatabilityField.toggleAttribute('hidden', supplies);
    if (supplies) document.getElementById('stockFlavorRatingSection').classList.add('hidden-view');
    UI.syncModalPhotoUI();

    var palTitle = document.getElementById('palatabilityFieldTitle');
    var bLove = document.getElementById('palBtnLove');
    var bOk = document.getElementById('palBtnOk');
    var bCoax = document.getElementById('palBtnCoax');
    var bMeh = document.getElementById('palBtnMeh');
    if (catKey === 'med') {
      if (palTitle) palTitle.innerHTML = Utils.getCategoryIcon('med', 20) + ' 给药反应与耐受度记录';
      if (bLove) bLove.innerHTML = Utils.formatMedicationOutcome('smooth');
      if (bOk) bOk.innerHTML = Utils.formatMedicationOutcome('coaxed');
      if (bCoax) bCoax.innerHTML = Utils.formatMedicationOutcome('resisted');
      if (bMeh) bMeh.innerHTML = Utils.formatMedicationOutcome('vomited');
    } else if (catKey === 'supp') {
      if (palTitle) palTitle.innerHTML = Utils.getCategoryIcon('supp', 20) + ' 营养品接受度反馈';
      if (bLove) bLove.innerHTML = Utils.getPalatabilityIcon('love') + ' 主动吃';
      if (bOk) bOk.innerHTML = Utils.getPalatabilityIcon('ok') + ' 拌粮吃';
      if (bCoax) bCoax.innerHTML = Utils.getPalatabilityIcon('coax') + ' 需哄喂';
      if (bMeh) bMeh.innerHTML = Utils.getPalatabilityIcon('meh') + ' 拒食';
    } else {
      if (palTitle) palTitle.textContent = '猫咪适口性';
      if (bLove) bLove.innerHTML = Utils.getPalatabilityIcon('love') + ' 超爱';
      if (bOk) bOk.innerHTML = Utils.getPalatabilityIcon('ok') + ' 正常';
      if (bCoax) bCoax.innerHTML = Utils.getPalatabilityIcon('coax') + ' 需哄';
      if (bMeh) bMeh.innerHTML = Utils.getPalatabilityIcon('meh') + ' 不吃';
    }
    UI.syncPurchasePackaging();
    UI.syncModalUnitPriceHint();
  };

  var flavorRatingOptions = { '': '未测', love: '超爱', ok: '正常', coax: '需哄', meh: '不吃' };

  function flavorRatingContent(key) {
    var icon = key ? Utils.getPalatabilityIcon(key)
      : Utils.getPalatabilityIcon('unrated');
    return icon + '<span>' + flavorRatingOptions[key] + '</span>';
  }

  var flavorRowSequence = 0;
  var flavorRatingFields = new WeakMap();
  var flavorColors = ['--flavor-orange', '--flavor-green', '--flavor-blue', '--flavor-purple', '--flavor-gold'];

  function flavorNamedColor(name) {
    if (/蓝莓|蓝|blue/i.test(name)) return '--flavor-blue';
    if (/紫|purple/i.test(name)) return '--flavor-purple';
    if (/草莓|红|red/i.test(name)) return '--status-danger-progress';
    if (/绿|green/i.test(name)) return '--flavor-green';
    if (/黄|金色|yellow/i.test(name)) return '--flavor-gold';
    if (/橙|orange/i.test(name)) return '--flavor-orange';
    return '';
  }

  UI.addFlavorRow = function (flavor, editing, pack, locked) {
    var entry = flavor || {};
    var opened = Boolean(entry.openedDate && entry.quantity > 0);
    var row = document.createElement('div');
    row.className = 'flavor-row';
    var id = entry.id;
    while (!id || (!entry.id && flavorRows().some(function (existing) { return existing.dataset.flavorId === id; }))) {
      id = 'flavor-' + (++flavorRowSequence);
    }
    row.dataset.flavorId = id;
    row.dataset.legacySpec = entry.spec || '';
    var initial = editing ? entry.quantity - Number(opened) : entry.perPack * pack?.count || 0;
    var percent = opened ? Utils.round2((entry.openRemainFraction || 1) * 100) : 0;
    row.dataset.initialCount = initial;
    row.dataset.initialPercent = percent;
    if (editing) {
      row.dataset.capacity = entry.perPack * pack.count;
      row.dataset.packSize = pack.size;
    }
    row.innerHTML =
      '<i class="flavor-dot" aria-hidden="true"></i>' +
      '<div class="flavor-name-field">' +
        '<input class="ios-input stock-flavor-name" data-flavor-name aria-label="口味名称" placeholder="口味名称">' +
        (editing ? '<span class="stock-flavor-name" data-flavor-name-display></span>' : '<button type="button" class="stock-flavor-name" data-flavor-name-display></button>') +
      '</div>' +
      '<div class="flavor-quantity">' + (editing ? '<span>余</span>' : '') + '<div class="flavor-stepper">' +
        '<button type="button" data-flavor-step="-1" aria-label="减少一件">−</button>' +
        '<input type="number" min="0" step="1" inputmode="numeric" data-flavor-count aria-label="口味数量">' +
        '<button type="button" data-flavor-step="1" aria-label="增加一件">+</button></div></div>' +
      (editing ? (opened && !locked ? '<button type="button" data-flavor-open aria-expanded="false">已开封</button>' : '') :
        '<button type="button" data-remove-flavor aria-label="删除口味">×</button>') +
      (editing ? '<small class="flavor-ratio">原始配比：每包装 ' + entry.perPack + '</small>' : '') +
      '<small data-flavor-changed class="hidden-view"></small>' +
      (opened && editing && !locked ? '<label data-flavor-open-panel class="hidden-view">已开封单件余量（%，填0表示移除该件）' +
        '<input class="ios-input" type="number" min="0" max="100" step="0.01" inputmode="decimal" data-flavor-percent></label>' : '');
    row.querySelector('[data-flavor-name]').value = entry.name || '';
    row.querySelector('[data-flavor-name]').readOnly = Boolean(editing);
    UI.setFlavorNameEditing(row, !entry.name && !editing);
    row.querySelector('[data-flavor-count]').value = initial;
    var ratingLabel = document.createElement('div');
    ratingLabel.className = 'flavor-rating-field';
    ratingLabel.innerHTML = '<span class="flavor-rating-caption"><i class="flavor-dot" aria-hidden="true"></i>' +
      '<span class="stock-flavor-name" data-flavor-rating-name></span></span><input type="hidden" data-flavor-pal>' +
      '<details class="flavor-rating-picker"><summary></summary><div class="flavor-rating-options" role="group" aria-label="适口性选项">' +
      Object.keys(flavorRatingOptions).map(function (key) {
        return '<button type="button" data-flavor-rate="' + key + '">' + flavorRatingContent(key) + '</button>';
      }).join('') + '</div></details>';
    var rating = ratingLabel.querySelector('[data-flavor-pal]');
    var picker = ratingLabel.querySelector('details');
    var selectRating = function (key) {
      rating.value = Object.hasOwn(flavorRatingOptions, key) ? key : '';
      var summary = picker.querySelector('summary');
      summary.innerHTML = flavorRatingContent(rating.value);
      var name = ratingLabel.querySelector('[data-flavor-rating-name]').textContent;
      if (name) summary.setAttribute('aria-label', name + '适口性：' + flavorRatingOptions[rating.value]);
      picker.querySelectorAll('button').forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.flavorRate === rating.value));
      });
    };
    picker.addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-flavor-rate]');
      if (!button) return;
      selectRating(button.dataset.flavorRate);
      picker.open = false;
      picker.querySelector('summary').focus();
    });
    picker.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !picker.open) return;
      ev.stopPropagation();
      picker.open = false;
      picker.querySelector('summary').focus();
    });
    selectRating(entry.palatability || '');
    flavorRatingFields.set(row, rating);
    document.getElementById('stockFlavorRatings').append(ratingLabel);
    var percentField = row.querySelector('[data-flavor-percent]');
    if (percentField) percentField.value = percent;
    if (locked) row.querySelectorAll('button, [data-flavor-count]').forEach(function (control) { control.disabled = true; });
    document.getElementById('flavorRows').appendChild(row);
    return row;
  };

  UI.setFlavorNameEditing = function (row, editing) {
    var input = row.querySelector('[data-flavor-name]');
    var display = row.querySelector('[data-flavor-name-display]');
    input.classList.toggle('hidden-view', !editing);
    display.classList.toggle('hidden-view', editing);
    var name = input.value.trim() || '口味名称';
    display.textContent = name;
    display.title = name;
    if (display.tagName === 'BUTTON') display.setAttribute('aria-label', '编辑口味名称 ' + name);
  };

  function flavorRows() {
    return Array.from(document.querySelectorAll('#flavorRows .flavor-row'));
  }

  UI.readFlavorRows = function (pack) {
    return flavorRows().map(function (row) {
      var quantity = Number(row.querySelector('[data-flavor-count]').value);
      return { id: row.dataset.flavorId, name: row.querySelector('[data-flavor-name]').value,
        perPack: quantity / pack.count, quantity: quantity, spec: row.dataset.legacySpec,
        palatability: flavorRatingFields.get(row).value };
    }).filter(function (row) { return row.quantity > 0; });
  };

  UI.readEditedFlavorRatings = function (flavors) {
    var ratings = new Map(flavorRows().map(function (row) {
      return [row.dataset.flavorId, flavorRatingFields.get(row).value];
    }));
    return flavors.map(function (flavor) {
      return Object.assign({}, flavor, { palatability: ratings.get(flavor.id) ?? flavor.palatability });
    });
  };

  UI.invalidFlavorCount = function () {
    return Array.from(document.querySelectorAll('#flavorRows [data-flavor-count]:enabled')).find(function (input) {
      return !input.validity.valid || !Number.isSafeInteger(Number(input.value));
    });
  };

  function flavorDraft(row) {
    var count = Number(row.querySelector('[data-flavor-count]').value);
    var field = row.querySelector('[data-flavor-percent]');
    var percent = field ? (field.value === '' || !field.validity.valid ? NaN : Number(field.value)) : Number(row.dataset.initialPercent);
    return { id: row.dataset.flavorId, whole: count, percent: percent,
      changed: count !== Number(row.dataset.initialCount) || percent !== Number(row.dataset.initialPercent) };
  }

  UI.readFlavorAdjustments = function () {
    return flavorRows().map(flavorDraft).filter(function (draft) { return draft.changed; });
  };

  UI.changeFlavorCount = function (row, amount) {
    var output = row.querySelector('[data-flavor-count]');
    var draft = flavorDraft(row);
    var max = row.dataset.capacity ? Math.min(
      Number(row.dataset.capacity) - Number(draft.percent > 0),
      Math.max(Number(row.dataset.packSize), Number(row.dataset.initialCount))
    ) : Number.MAX_SAFE_INTEGER;
    var count = Number.isSafeInteger(draft.whole) ? draft.whole : 0;
    output.value = Math.min(max, Math.max(0, count + amount));
    UI.syncFlavorForm();
  };

  UI.distributeFlavors = function () {
    var pack = UI.readPurchasePackaging();
    var counts = flavorRows().map(function (row) { return row.querySelector('[data-flavor-count]'); });
    var named = counts.filter(function (input) {
      return input.closest('.flavor-row').querySelector('[data-flavor-name]').value.trim();
    });
    if (!pack || !named.length) return;
    counts.forEach(function (input) { input.value = 0; });
    var total = pack.size * pack.count;
    var share = Math.floor(total / named.length);
    named.forEach(function (input, index) {
      input.value = share + (index === named.length - 1 ? total % named.length : 0);
    });
    UI.syncFlavorForm();
  };

  function renderFlavorSuggestions() {
    var counts = new Map();
    MP.state.items.forEach(function (item) {
      if (!item.isSample && !item.sourceBatchId) (item.flavors || []).forEach(function (flavor) {
        counts.set(flavor.name, (counts.get(flavor.name) || 0) + 1);
      });
    });
    var names = Array.from(counts.keys()).sort(function (a, b) { return counts.get(b) - counts.get(a); }).slice(0, 5);
    if (!names.length) names = ['鸡肉', '鸭肉', '牛肉', '三文鱼', '兔肉'];
    document.getElementById('flavorSuggestions').innerHTML = names.map(function (name) {
      return '<button type="button" class="pill-chip" data-suggest-flavor="' + Utils.escapeHtml(name) + '"><span>＋ ' + Utils.escapeHtml(name) + '</span></button>';
    }).join('') + '<button type="button" class="pill-chip" id="addFlavorBtn"><span>＋ 自定义口味</span></button>';
  }

  UI.syncFlavorForm = function () {
    var packaging = document.getElementById('fieldPackagingEnabled').checked;
    var editing = Boolean(document.getElementById('fieldId').value);
    var toggle = document.getElementById('fieldMixedFlavors');
    var fields = document.getElementById('flavorRows');
    if (!packaging && !editing) toggle.checked = false;
    var enabled = packaging && toggle.checked;
    if (!enabled && !editing) fields.replaceChildren();
    toggle.disabled = !packaging || editing;
    var sealMode = document.getElementById('stockPackSealMode');
    var selectedSeal = document.getElementById('fieldPackSeal').value;
    Array.from(sealMode.querySelectorAll('[data-pack-seal]')).forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.packSeal === selectedSeal));
      button.disabled = !packaging || editing;
    });
    document.getElementById('stockFormNameLabel').textContent = enabled ? '品名 / 系列' : '品名 / 口味配方';
    document.getElementById('flavorFields').classList.toggle('hidden-view', !enabled);
    document.getElementById('palatabilityGroup').parentElement.classList.toggle('hidden-view', enabled);
    document.getElementById('flavorSuggestions').classList.toggle('hidden-view', editing);
    var distributeEven = document.querySelector('[data-flavor-distribute="even"]');
    distributeEven.classList.toggle('hidden-view', editing);
    var pack = UI.readPurchasePackaging();
    var message = '';
    var allocation = '';
    var saveLabel = editing ? '保存修改' : '保存入库';
    var progress = document.getElementById('flavorProgress');
    progress.replaceChildren();
    progress.classList.toggle('hidden-view', editing || !enabled || !pack);
    var rows = flavorRows();
    var names = rows.map(function (row) { return row.querySelector('[data-flavor-name]').value.trim(); });
    var colorHints = names.map(flavorNamedColor);
    var selectedNames = new Set(names.map(function (name) { return name.toLowerCase(); }));
    distributeEven.disabled = !pack || !selectedNames.size || (selectedNames.size === 1 && selectedNames.has(''));
    document.querySelectorAll('#flavorSuggestions [data-suggest-flavor]').forEach(function (button) {
      button.classList.toggle('hidden-view', selectedNames.has(button.dataset.suggestFlavor.toLowerCase()));
    });
    var ratingGroup = document.getElementById('stockFlavorRatings');
    var ratingLabels = new Set();
    var colors = [];
    var lastColorToken = '';
    rows.forEach(function (row, i) {
      var candidates = flavorColors.slice(i % flavorColors.length).concat(flavorColors.slice(0, i % flavorColors.length));
      var token = colorHints[i] || candidates.find(function (candidate) {
        return candidate !== lastColorToken && candidate !== colorHints[i + 1];
      });
      var color = 'var(' + token + ')';
      if (colors[i - 1] === color) color = 'color-mix(in srgb, ' + color + ' 65%, var(--text-main))';
      colors.push(color);
      lastColorToken = token;
      row.style.setProperty('--flavor-color', color);
      var label = flavorRatingFields.get(row).parentElement;
      var name = names[i] || '口味 ' + (i + 1);
      label.querySelector('[data-flavor-rating-name]').textContent = name;
      var summary = label.querySelector('summary');
      summary.setAttribute('aria-label', name + '适口性：' + flavorRatingOptions[flavorRatingFields.get(row).value]);
      label.style.setProperty('--flavor-color', color);
      ratingLabels.add(label);
    });
    Array.from(ratingGroup.children).forEach(function (label) {
      if (!ratingLabels.has(label)) label.remove();
    });
    document.getElementById('stockFlavorRatingSection').classList.toggle('hidden-view', !enabled);
    var changes = editing && enabled ? UI.readFlavorAdjustments() : [];
    document.getElementById('flavorReasonWrap').classList.toggle('hidden-view', !changes.length);
    var overAllocated = false;
    if (enabled && editing) {
      message = '原始配比保留，盘点差异可按口味调整。';
      if (changes.length) saveLabel = '保存并记录库存调整';
      rows.forEach(function (row) {
        var draft = flavorDraft(row);
        var mark = row.querySelector('[data-flavor-changed]');
        mark.classList.toggle('hidden-view', !draft.changed);
        mark.textContent = draft.whole !== Number(row.dataset.initialCount)
          ? '已改 ' + row.dataset.initialCount + '→' + draft.whole
          : '已改余量 ' + row.dataset.initialPercent + '%→' + (Number.isFinite(draft.percent) ? draft.percent + '%' : '待填写');
      });
    } else if (enabled && pack) {
      var allocations = UI.readFlavorRows(pack);
      var allocated = allocations.reduce(function (sum, row) { return sum + row.quantity; }, 0);
      var total = pack.size * pack.count;
      var diff = total - allocated;
      overAllocated = diff < 0;
      var unit = document.getElementById('fieldUnit').value;
      if (UI.invalidFlavorCount()) {
        allocation = 'incomplete';
        message = '请输入有效的整数件数。';
      } else if (diff > 0) {
        allocation = 'pending';
        message = '已分配 ' + allocated + '/' + total + ' ' + unit + ' · 还差 ' + diff + ' ' + unit;
      } else if (diff < 0) {
        allocation = 'incomplete';
        message = '已超出 ' + (-diff) + ' ' + unit;
      } else if (Domain.validateFlavors(allocations, pack, total, false)) {
        allocation = 'complete';
        message = '已分配 ' + total + '/' + total + ' ' + unit + ' ✓';
      } else {
        allocation = 'incomplete';
        message = allocations.some(function (row) { return !Number.isInteger(row.perPack); })
          ? '各口味件数须能整除购买数量。' : '请核对口味名称，至少填写两种不同口味。';
      }
      // One segment per flavor, sized by its count; the unassigned rest stays grey.
      rows.forEach(function (row, i) {
        var count = Number(row.querySelector('[data-flavor-count]').value);
        if (!(count > 0)) return;
        var segment = document.createElement('span');
        segment.style.flexGrow = String(count);
        segment.style.backgroundColor = colors[i];
        progress.appendChild(segment);
      });
      if (diff > 0 || !progress.children.length) {
        var rest = document.createElement('span');
        rest.className = 'is-empty';
        rest.style.flexGrow = String(Math.max(diff, 1));
        progress.appendChild(rest);
      }
      progress.dataset.remaining = String(Math.max(diff, 0));
      progress.dataset.unit = unit;
    }
    if (!editing) rows.forEach(function (row) {
      row.querySelector('[data-flavor-step="1"]').disabled = overAllocated;
    });
    var summary = document.getElementById('flavorSummary');
    if (summary.textContent !== message) summary.textContent = message;
    summary.dataset.allocation = allocation;
    document.getElementById('saveItemBtn').textContent = saveLabel;
    if (typeof UI.syncStockRequiredProgress === 'function') UI.syncStockRequiredProgress();
  };

  UI.readPurchasePackaging = function () {
    if (!document.getElementById('fieldPackagingEnabled').checked) return null;
    return Domain.validatePackaging({
      count: document.getElementById('fieldPackCount').value,
      outerUnit: document.getElementById('fieldPackOuterUnit').value,
      size: document.getElementById('fieldPackSize').value,
      seal: document.getElementById('fieldPackSeal').value
    }, document.getElementById('fieldUnit').value);
  };

  UI.packConsumed = function (item) {
    return item ? Utils.round2((Number(item.eatenCount) || 0) + (Number(item.discardedCount) || 0)) : 0;
  };

  // Count and per-pack size stay editable on a plain combined-pack batch; flavor mixes,
  // shared seals, archives and sold-out batches keep their original allocation.
  UI.packTotalEditable = function (item) {
    return Boolean(item && item.purchasePackaging && !item.flavors && !item.sourceBatchId &&
      item.quantity > 0 && !Domain.hasSharedSeal(item));
  };

  UI.recomputePackRemaining = function () {
    var id = document.getElementById('fieldId').value;
    var item = id && MP.state.items.find(function (entry) { return entry.id === id; });
    if (!UI.packTotalEditable(item)) return;
    var pack = UI.readPurchasePackaging();
    if (!pack) return;
    var qty = document.getElementById('fieldQty');
    qty.value = String(Math.max(0, Utils.round2(pack.count * pack.size - UI.packConsumed(item))));
    UI.flashStockQuantity();
  };

  UI.flashStockQuantity = function () {
    var field = document.getElementById('fieldQty').closest('.stock-form-suffix');
    if (!field) return;
    field.classList.remove('is-flash');
    void field.offsetWidth;
    field.classList.add('is-flash');
    clearTimeout(UI.flashStockQuantity.timer);
    UI.flashStockQuantity.timer = setTimeout(function () { field.classList.remove('is-flash'); }, 900);
  };

  UI.syncPurchasePackaging = function () {
    var enabled = document.getElementById('fieldPackagingEnabled').checked;
    var editing = Boolean(document.getElementById('fieldId').value);
    UI.syncItemUnits(false);
    var pack = UI.readPurchasePackaging();
    var qty = document.getElementById('fieldQty');
    var unitField = document.getElementById('fieldUnit');
    var total = pack ? pack.count * pack.size : 0;
    document.getElementById('purchasePackagingFields').classList.toggle('hidden-view', !enabled);
    document.getElementById('stockPackOptions').classList.toggle('hidden-view', !enabled);
    document.getElementById('stockInnerPackageLabel').textContent = enabled ? '内包装' : '包装';
    var locked = false;
    var unitDisplay = document.getElementById('stockLockedUnit');
    unitDisplay.value = unitField.value || '—';
    unitDisplay.classList.toggle('hidden-view', !locked);
    unitField.classList.toggle('hidden-view', locked);
    var unitSlot = document.getElementById(enabled ? 'stockPackSizeCombo' : 'stockInnerPackage');
    if (unitSlot && unitField.parentElement !== unitSlot) unitSlot.append(unitField, unitDisplay);
    document.getElementById('stockQuantityUnit').textContent = unitField.value;
    document.getElementById('stockPackSizeUnit').textContent = unitField.value;
    document.getElementById('stockPackSizeLabel').textContent = '每' + document.getElementById('fieldPackOuterUnit').value + '件数';
    document.getElementById('fieldQtyLabel').textContent = editing ? '剩余数量' : '入库数量';
    var item = editing && MP.state.items.find(function (entry) { return entry.id === document.getElementById('fieldId').value; });
    qty.readOnly = Boolean(item && item.quantity <= 0) ||
      (enabled && (!editing || Boolean(document.getElementById('fieldMixedFlavors').checked)));
    document.getElementById('stockQuantityRequired').classList.toggle('hidden-view', qty.readOnly);
    qty.step = enabled ? '1' : '0.01';
    unitField.disabled = locked || Boolean(item && item.sourceBatchId);
    UI.syncItemUsageConfig();
    UI.syncUnitChangeHints();
    var packEditable = UI.packTotalEditable(item);
    document.getElementById('fieldPackOuterUnit').disabled = !enabled || editing;
    ['fieldPackCount', 'fieldPackSize'].forEach(function (id) {
      document.getElementById(id).disabled = !enabled || (editing && !packEditable);
    });
    if (editing && enabled && pack) {
      qty.max = String(total);
      qty.min = '0';
    } else {
      qty.removeAttribute('max');
    }
    if (qty.readOnly && !editing) {
      if (qty.dataset.manualQuantity === undefined) qty.dataset.manualQuantity = qty.value;
      qty.value = total || '';
    } else if (!editing && qty.dataset.manualQuantity !== undefined) {
      qty.value = qty.dataset.manualQuantity;
      delete qty.dataset.manualQuantity;
    }
    var preview = '';
    if (enabled) {
      var attempted = packagingTouched || document.getElementById('itemForm').classList.contains('validation-attempted');
      if (pack) {
        var shrink = packEditable ? UI.packConsumed(item) - total : 0;
        preview = shrink > 0 ? '新总数少于已消耗的 ' + Utils.formatNumber(UI.packConsumed(item)) + ' ' + unitField.value + '，保存前会再次确认。' : '';
      } else if (document.getElementById('fieldPackSeal').value === 'shared') {
        preview = '每个共用密封包装单独录入一批，购买数量填 1。';
      } else if (attempted) {
        preview = '请输入有效的整包装数量，并选择内包装单位。';
      }

    }
    document.getElementById('purchasePackagingPreview').textContent = preview;
    var outerUnit = document.getElementById('fieldPackOuterUnit').value;
    var qtyFormula = document.getElementById('stockQtyFormula');
    if (qtyFormula) qtyFormula.textContent = enabled && pack ? pack.count + ' ' + outerUnit + ' × ' + pack.size : '';
    document.getElementById('packSealHelp').textContent = document.getElementById('fieldPackSeal').value === 'shared'
      ? '整' + outerUnit + '共用一个开封保鲜期'
      : '每' + (unitField.value || '件') + '单独算开封保鲜期';
    UI.syncFlavorForm();
    UI.syncOpenedFieldsVisibility();
    UI.syncStockRequiredProgress();
  };

  function setPurchasePackagingForm(item) {
    var pack = item && item.purchasePackaging;
    var editing = Boolean(document.getElementById('fieldId').value);
    var toggle = document.getElementById('fieldPackagingEnabled');
    toggle.checked = Boolean(pack);
    toggle.disabled = editing;
    document.getElementById('fieldPackSeal').value = pack && pack.seal === 'shared' ? 'shared' : 'independent';
    document.getElementById('fieldMixedFlavors').checked = Boolean(item && item.flavors);
    document.getElementById('flavorRows').replaceChildren();
    document.getElementById('stockFlavorRatings').replaceChildren();
    var count = document.getElementById('fieldPackCount');
    var outer = document.getElementById('fieldPackOuterUnit');
    var size = document.getElementById('fieldPackSize');
    count.value = pack ? pack.count : 1;
    outer.querySelectorAll('[data-legacy-unit]').forEach(function (option) { option.remove(); });
    if (pack && !Array.from(outer.options).some(function (option) { return option.value === pack.outerUnit; })) {
      var legacy = new Option(pack.outerUnit, pack.outerUnit);
      legacy.dataset.legacyUnit = 'true';
      outer.add(legacy);
    }
    outer.value = pack ? pack.outerUnit : '盒';
    if (outer.selectedIndex < 0) outer.value = '盒';
    size.value = pack ? pack.size : 8;
    count.disabled = outer.disabled = size.disabled = editing || !pack;
    var unit = document.getElementById('fieldUnit');
    unit.querySelectorAll('[data-historical-unit]').forEach(function (option) { option.remove(); });
    if (item) {
      if (!Array.from(unit.options).some(function (option) { return option.value === item.unit; })) {
        var historicalUnit = new Option(item.unit, item.unit);
        historicalUnit.dataset.historicalUnit = 'true';
        unit.add(historicalUnit);
      }
      unit.value = item.unit;
    } else {
      var category = MP.state.formCat;
      unit.value = MP.FOOD_SUBTYPES[category]?.innerUnits
        ? (configuredInnerUnit(category) || MP.FOOD_SUBTYPES[category].defaultInnerUnit)
        : (MP.CATEGORIES[category] || MP.CATEGORIES.dry).defaultUnit;
    }
    if (item && item.flavors) item.flavors.forEach(function (flavor) {
      UI.addFlavorRow(flavor, editing, pack, Boolean(item.sourceBatchId));
    });
    document.getElementById('adjustFlavorReason').value = '';
    renderFlavorSuggestions();
    var price = item && item.price;
    var qty = document.getElementById('fieldQty');
    delete qty.dataset.manualQuantity;
    var priceInput = document.getElementById('fieldPrice');
    var basis = UI.itemPriceQuantity(pack, qty.value);
    var total = price * basis;
    priceInput.value = price ? String(Number(total.toFixed((MP.CURRENCIES[item.currency] || MP.CURRENCIES.CNY).decimals))) : '';
    priceInput.dataset.initialTotal = priceInput.value;
    priceInput.dataset.initialBasis = basis;
    UI.syncPurchasePackaging();
  }

  UI.syncModalCurrencyUI = function (curCode) {
    var cur = MP.CURRENCIES[curCode] ? curCode : 'CNY';
    var cfg = MP.CURRENCIES[cur];
    MP.state.formCurrency = cur;
    document.getElementById('priceCurrencyUnit').value = cur;
    var priceInput = document.getElementById('fieldPrice');
    priceInput.step = cfg.step;
    priceInput.placeholder = cfg.placeholder;
    UI.syncModalUnitPriceHint();
  };

  UI.itemPriceQuantity = function (pack, quantity) {
    return pack ? pack.count * pack.size : (Number(quantity) > 0 ? Number(quantity) : 1);
  };

  UI.syncModalUnitPriceHint = function () {
    UI.syncPurchasePackaging();
    syncStockWeightPresets();
    var hint = document.getElementById('modalUnitPriceHint');
    var price = Number(document.getElementById('fieldPrice').value);
    var pack = UI.readPurchasePackaging();
    var qty = Number(document.getElementById('fieldQty').value);
    if (!(price > 0) || !document.getElementById('fieldUnit').value ||
        (!pack && (!(qty > 0) || document.getElementById('fieldPackagingEnabled').checked))) {
      hint.textContent = '';
      return;
    }
    var unitPrice = price / UI.itemPriceQuantity(pack, qty);
    var currency = MP.state.formCurrency;
    var unit = document.getElementById('fieldUnit').value;
    var displayPrice = currency === 'JPY' ? Utils.formatMoney(unitPrice, currency)
      : unitPrice.toLocaleString('en-US', { style: 'currency', currency: 'CNY', currencyDisplay: 'narrowSymbol' });
    hint.textContent = '单' + unit + '约 ' + displayPrice;
  };

  UI.syncModalPalatabilityUI = function (palKey) {
    MP.state.formPal = palKey || '';
    var btns = document.querySelectorAll('#palatabilityGroup [data-pal]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-pal') === MP.state.formPal);
    }
  };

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

  UI.syncOpenedFieldsVisibility = function () {
    var id = document.getElementById('fieldId').value;
    var item = id && MP.state.items.find(function (entry) { return entry.id === id; });
    var historical = Boolean(id) && Number(document.getElementById('fieldQty').value) <= 0;
    var mixed = document.getElementById('fieldPackagingEnabled').checked &&
      document.getElementById('fieldMixedFlavors').checked;
    var toggle = document.getElementById('fieldIsOpened');
    var independentFlavors = mixed && item && item.flavors && !Domain.hasSharedSeal(item);
    var flavorDates = independentFlavors ? item.flavors.filter(function (flavor) {
      return flavor.quantity > 0 && flavor.openedDate;
    }).map(function (flavor) { return flavor.openedDate; }).sort() : [];
    var count = historical ? 0 : independentFlavors ? flavorDates.length : Number(toggle.checked && !(!id && mixed));
    var openedInput = document.getElementById('fieldOpenedDate');
    if (independentFlavors && !historical) openedInput.value = flavorDates[0] || '';
    if (historical && !document.getElementById('fieldFinishedDate').value) {
      document.getElementById('fieldFinishedDate').value = Utils.getTodayStr();
    }
    var showCard = Boolean(id) && (!mixed || historical || count > 0);
    document.getElementById('batchOpeningCard').classList.toggle('hidden-view', !showCard);
    toggle.disabled = !showCard || historical || mixed;
    toggle.classList.toggle('hidden-view', historical);
    toggle.setAttribute('aria-checked', String(count > 0));
    openedInput.disabled = !showCard || (!historical && (!count || mixed));
    document.getElementById('openedExtraFields').classList.toggle('hidden-view', !historical && !count);
    var limitInput = document.getElementById('fieldOpenLimit');
    var validLimit = limitInput.validity.valid ? Number(limitInput.value) : 0;
    document.getElementById('freshUntilCol').classList.toggle('hidden-view', historical || (item && item.category === 'supplies' && !(validLimit > 0)));
    document.getElementById('finishedDateColWrap').classList.toggle('hidden-view', !historical);
    var countUnit = item ? item.unit : document.getElementById('fieldUnit').value;
    document.getElementById('openedCheckboxTitle').textContent = historical ? '历史批次日期' : '已开封 ' + Utils.formatQuantity(count, countUnit || '件');
    document.getElementById('openingSubtitle').textContent = historical ? '用于计算实际消耗天数'
      : item && item.category === 'supplies' && !(validLimit > 0) ? '记录开始使用日期' : '单独计算开封保鲜期';

    var date = openedInput.value;
    var error = !openedInput.disabled && UI.openingDateError(date);
    openedInput.setAttribute('aria-invalid', String(Boolean(error)));
    document.getElementById('openedDateError').textContent = error || '';
    var productionDate = Utils.normalizeDateStr(document.getElementById('fieldProdDate').value);
    document.getElementById('openedDateWarning').textContent = !error && date && productionDate && date < productionDate ? '早于生产日期，请确认' : '';
    var days = count && !error ? Utils.openShelfDaysRemaining(date, validLimit) : null;
    document.getElementById('fieldFreshUntil').value = days === null ? '—' : Utils.formatCnDateText(Utils.openShelfEndDate(date, validLimit));
    var remaining = document.getElementById('openingDaysLeft');
    remaining.textContent = days === null ? '' : Utils.formatExpiryShort(days, true);
    remaining.classList.toggle('is-urgent', ['expired', 'urgent'].includes(Utils.formatDays(days).tone));
    UI.syncAllDateDisplays();
  };

  UI.syncStockRequiredProgress = function () {
    var weight = document.getElementById('fieldNetWeight');
    var qty = document.getElementById('fieldQty');
    var packaging = document.getElementById('fieldPackagingEnabled').checked;
    var checks = [
      { done: document.getElementById('fieldBrand').value.trim(), label: '品牌', target: 'fieldBrand' },
      { done: document.getElementById('fieldName').value.trim(), label: '品名', target: 'fieldName' },
    ];
    if (packaging) {
      var packCount = Number(document.getElementById('fieldPackCount').value);
      var packSize = Number(document.getElementById('fieldPackSize').value);
      var packOuter = document.getElementById('fieldPackOuterUnit').value;
      checks.push(
        { done: Number.isSafeInteger(packCount) && packCount >= 1, label: '购买数量', target: 'fieldPackCount' },
        { done: Number.isSafeInteger(packSize) && packSize >= 1, label: '每' + packOuter + '件数', target: 'fieldPackSize' },
        { done: Boolean(document.getElementById('fieldUnit').value), label: '内包装单位', target: 'fieldUnit' });
    } else {
      checks.push({ done: qty.validity.valid && Number(qty.value) > 0, label: '入库数量', target: 'fieldQty' });
    }
    var subtypeConfig = MP.FOOD_SUBTYPES[MP.state.formCat];
    var subtype = document.getElementById('fieldSubtype').value;
    if (subtypeConfig && ((!subtypeConfig.optional && !subtypeConfig.hidden) || subtype === '__custom__')) {
      checks.push({ done: subtype && (subtype !== '__custom__' || document.getElementById('fieldSubtypeCustom').value.trim()),
        label: document.getElementById('itemSubtypeLabel').textContent || '类型', target: 'fieldSubtype' });
    }
    if (weight.required) {
      checks.push({ done: weight.validity.valid && Number(weight.value) > 0,
        label: document.getElementById('fieldNetWeightLabel').textContent || '净含量', target: 'fieldNetWeight' });
    }
    if (MP.state.formCat !== 'supplies') {
      var prod = document.getElementById('fieldProdDate').value;
      var exp = document.getElementById('fieldExpDate').value;
      checks.push({ done: Boolean(exp && (!prod || exp >= prod)), label: '日期',
        target: document.getElementById('stockDateMode').dataset.mode === 'expiry' ? 'fieldExpDate' : 'fieldProdDate' });
    }
    document.getElementById('stockDateMissing').classList.toggle('hidden-view',
      MP.state.formCat === 'supplies' || checks[checks.length - 1].done);
    var completed = checks.filter(function (check) { return check.done; }).length;
    document.getElementById('requiredProgress').max = checks.length;
    document.getElementById('requiredProgress').value = completed;
    var progressText = document.getElementById('requiredProgressText');
    progressText.textContent = '必填 ' + completed + '/' + checks.length;
    progressText.classList.toggle('is-complete', completed === checks.length);
    document.getElementById('stockFormProgressTrack')?.style.setProperty('--progress', String(completed / checks.length));
    document.getElementById('stockNameSpecHint').classList.toggle('hidden-view',
      !/\d+(?:\.\d+)?\s*(?:ml|毫升|升|kg|千克|g|克)(?![a-z])/i.test(document.getElementById('fieldName').value));

    var editing = Boolean(document.getElementById('fieldId').value);
    var missing = checks.filter(function (check) { return !check.done; });
    var flavorProgress = document.getElementById('flavorProgress');
    var flavorSummary = document.getElementById('flavorSummary');
    if (packaging && document.getElementById('fieldMixedFlavors').checked &&
        ['pending', 'incomplete'].includes(flavorSummary.dataset.allocation)) {
      var remaining = Number(flavorProgress.dataset.remaining) || 0;
      missing.push({ label: remaining > 0 ? '口味还差 ' + remaining + ' ' + (flavorProgress.dataset.unit || '件') : '口味分配',
        target: 'flavorRows' });
    }
    var missingBox = document.getElementById('stockFormMissing');
    if (!missingBox) return;
    missingBox.classList.toggle('hidden-view', editing || !missing.length);
    document.getElementById('stockFormMissingCount').textContent = String(missing.length);
    document.getElementById('stockFormMissingList').textContent = missing.map(function (item) { return item.label; }).join(' · ');
    missingBox.dataset.target = missing.length ? missing[0].target : '';
    document.querySelector('#itemForm .stock-form-footer').classList.toggle('is-incomplete', !editing && missing.length > 0);
    document.querySelectorAll('#itemForm [data-note-field]').forEach(function (field) {
      if (!field.classList.contains('is-editing')) UI.syncNoteField(field, false);
    });
  };

  UI.syncNoteField = function (field, editing) {
    var input = field.querySelector('textarea');
    var value = input.value;
    field.classList.toggle('is-editing', Boolean(editing));
    field.classList.toggle('is-empty', !editing && !value.trim());
    field.classList.toggle('is-filled', !editing && Boolean(value.trim()));
    field.querySelector('[data-note-count]').textContent = value.length + '/200';
    input.style.height = 'auto';
    if (input.scrollHeight) input.style.height = input.scrollHeight + 'px';
  };

  UI.selectStockDateMode = function (mode) {
    var picker = document.getElementById('stockDateMode');
    var editing = Boolean(document.getElementById('fieldId').value);
    var singleDateField = !editing || MP.state.formCat === 'supplies';
    picker.dataset.mode = mode;
    document.getElementById('stockFormDates').dataset.mode = mode;
    document.getElementById('fieldShelfValue').placeholder = mode === 'expiry' && !editing ? '选填' : '';
    picker.classList.toggle('hidden-view', editing && MP.state.formCat !== 'supplies');
    document.getElementById('stockProductionField').classList.toggle('hidden-view', singleDateField && mode === 'expiry');
    document.getElementById('stockExpiryField').classList.toggle('hidden-view', singleDateField && mode === 'production');
    picker.querySelectorAll('button').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.stockDate === mode));
    });
    UI.renderStockDateEstimate();
  };

  function expiryDaysText(days) {
    if (days < 0) return '已过期 ' + (-days) + ' 天';
    return days === 0 ? '今天到期' : '剩 ' + days + ' 天';
  }

  function renderDerivedDateCell(byExpiry, hasDate, production, expiry) {
    var editing = Boolean(document.getElementById('fieldId').value);
    var warn = Number(MP.state.settings && MP.state.settings.warnDays) || 60;
    var expiryField = document.getElementById('stockExpiryField');
    var expiryDays = document.getElementById('stockExpiryDays');
    var derivedField = document.getElementById('stockDerivedField');
    if (!expiryDays || !derivedField) return;
    var derivedDays = document.getElementById('stockDerivedDays');
    var cell = document.getElementById('stockDerivedValue');
    var days = expiry.value ? Utils.diffDaysBetween(Utils.getLocalTodayStr(), expiry.value) : null;
    var tier = Number.isFinite(days) ? Utils.expiryTier(days, warn) : '';
    var daysText = Number.isFinite(days) ? expiryDaysText(days) : '';
    [expiryField, derivedField].forEach(function (field) {
      if (tier) field.dataset.tier = tier; else delete field.dataset.tier;
    });
    expiryDays.textContent = byExpiry || editing ? daysText : '';
    derivedField.classList.toggle('hidden-view', editing);
    document.getElementById('stockDerivedTitle').textContent = byExpiry ? '生产日期' : '到期日';
    var date = '';
    var note = byExpiry ? '填保质期后推算' : '自动计算';
    if (byExpiry && hasDate && production.value) { date = production.value; note = '推算'; }
    if (!byExpiry && expiry.value && production.value) { date = expiry.value; note = ''; }
    derivedDays.textContent = !byExpiry && date ? daysText : '';
    cell.classList.toggle('is-empty', !date);
    cell.classList.toggle('is-estimated', Boolean(date && byExpiry));
    cell.classList.toggle('is-expiry', Boolean(date && !byExpiry));
    cell.querySelector('.stock-derived-date').textContent = date || '—';
    cell.querySelector('.stock-derived-note').textContent = note;
  }

  UI.renderStockDateEstimate = function () {
    var production = document.getElementById('fieldProdDate');
    var expiry = document.getElementById('fieldExpDate');
    var byExpiry = document.getElementById('stockDateMode').dataset.mode === 'expiry';
    var estimate = document.getElementById('stockDateEstimate');
    var source = byExpiry ? expiry : production;
    var derived = byExpiry ? production : expiry;
    var shelf = document.getElementById('fieldShelfValue');
    var hasDate = Boolean(source.value && shelf.validity.valid && Number(shelf.value) > 0 && derived.value);
    var hasEstimate = Boolean(hasDate && derived.dataset.computed && derived.value === derived.dataset.computed);
    estimate.classList.toggle('hidden-view', Boolean(document.getElementById('fieldId').value));
    document.getElementById('stockDateEstimateBadge').classList.toggle('hidden-view', !hasEstimate);
    var expiryEstimated = Boolean(expiry.dataset.computed && expiry.value === expiry.dataset.computed);
    document.getElementById('fieldExpDateEstimate').classList.toggle('hidden-view', !expiryEstimated);
    document.getElementById('fieldExpDateInlineEstimate').classList.toggle('hidden-view', !expiryEstimated);
    document.getElementById('stockDateEstimateText').textContent = hasDate
      ? (byExpiry ? '生产日期：' : '到期日期：') + derived.value : '填保质期后自动推算';
    estimate.classList.toggle('is-expired', Boolean(hasDate && !byExpiry && expiry.value < Utils.getLocalTodayStr()));
    renderDerivedDateCell(byExpiry, hasDate, production, expiry);
    var unit = document.getElementById('fieldShelfUnit').value;
    var value = shelf.value;
    document.querySelectorAll('[data-preset-months]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(unit === 'months' && button.dataset.presetMonths === value));
    });
  };

  /* 新增与编辑共用：生产日期 + 保质期 → 到期日期；到期日期 + 保质期 → 生产日期（由最近改的那一端决定方向） */
  UI.autoComputeExpDate = function () {
    var production = document.getElementById('fieldProdDate');
    var expiry = document.getElementById('fieldExpDate');
    var val = document.getElementById('fieldShelfValue').value;
    var unit = document.getElementById('fieldShelfUnit').value;
    var editing = Boolean(document.getElementById('fieldId').value);
    var byExpiry = document.getElementById('stockDateMode').dataset.mode === 'expiry';
    var target = byExpiry ? production : expiry;
    if (byExpiry || !expiry.dataset.manual) {
      var computedDate = byExpiry ? Utils.calculateProductionDate(expiry.value, val, unit) : Utils.calculateExpiryDate(production.value, val, unit);
      // 编辑旧商品时，算不出来就保留原日期，不清空
      if (computedDate || !editing) {
        target.value = computedDate || '';
        target.dataset.computed = target.value;
        if (editing) {
          target.dataset.lastValid = target.value;
          if (computedDate) document.getElementById('dateCalcHint').textContent = byExpiry
            ? '已根据到期日期和保质期算出生产日期' : '已根据生产日期和保质期算出到期日期';
        }
      }
    }
    UI.renderStockDateEstimate();
    UI.syncOpenedFieldsVisibility();
    if (editing) UI.syncAllDateDisplays();
  };

  function resetFormProductionDate(value) {
    var input = document.getElementById('fieldProdDate');
    input.value = value || '';
    input.dataset.lastValid = input.value;
    delete input.dataset.confirmed;
    delete input.dataset.computed;
    delete document.getElementById('fieldExpDate').dataset.computed;
    delete document.getElementById('fieldExpDate').dataset.manual;
    delete document.getElementById('fieldShelfValue').dataset.custom;
    delete document.getElementById('fieldOpenLimit').dataset.custom;
    document.getElementById('stockFormMore').open = false;
    document.querySelectorAll('#itemForm .is-invalid').forEach(function (field) {
      field.classList.remove('is-invalid');
      field.removeAttribute('aria-invalid');
    });
    UI.selectStockDateMode('production');
    UI.setProductionDatePending(false);
  }

  function resetNewStockQuantity(value) {
    document.getElementById('fieldPackagingEnabled').checked = false;
    var qty = document.getElementById('fieldQty');
    delete qty.dataset.manualQuantity;
    qty.value = value;
  }

  function setItemFormMode(mode, item) {
    var form = document.getElementById('itemForm');
    var sheet = form.closest('.stock-form-sheet');
    if (!sheet || !document.getElementById('stockEditHead')) return;
    sheet.dataset.formMode = mode;
    var editing = mode === 'edit' && item;
    var editHead = document.getElementById('stockEditHead');
    editHead.classList.toggle('hidden-view', !editing);
    var remove = document.getElementById('deleteItemFromEditBtn');
    remove.classList.toggle('hidden-view', !editing);
    if (editing) {
      remove.dataset.id = item.id;
      var catInfo = MP.CATEGORIES[item.category] || MP.CATEGORIES.dry;
      document.getElementById('stockEditName').textContent = item.name || '';
      document.getElementById('stockEditName').title = item.name || '';
      document.getElementById('stockEditMeta').textContent =
        ['编辑商品', item.brand, catInfo.label, Utils.formatInventoryItemSpec(item)].filter(Boolean).join(' · ');
      document.getElementById('stockEditStock').innerHTML = typeof UI.itemCatStockBar === 'function' ? UI.itemCatStockBar(item) : '';
    } else {
      delete remove.dataset.id;
      document.getElementById('stockEditStock').replaceChildren();
    }
  }

  UI.openAddModal = function () {
    var st = MP.state;
    document.getElementById('fieldUsageUnit').value = '';
    document.getElementById('fieldUsagePerItem').value = '';
    document.getElementById('fieldSubtypeCustom').value = '';
    document.getElementById('stockUsageConfig').open = false;
    document.getElementById('modalTitle').textContent = '录入商品';
    UI.setFormUsage('main');
    setItemFormMode('add');
    document.getElementById('fieldId').value = '';
    document.getElementById('fieldIsRestockMode').value = '';
    document.getElementById('itemForm').classList.remove('validation-attempted');
    document.getElementById('cloneBatchFromEditWrap').classList.add('hidden-view');
    document.getElementById('fieldBrand').value = '';
    document.getElementById('fieldName').value = '';
    document.getElementById('fieldSpec').value = '';
    UI.resetFormEffectTags();
    resetNewStockQuantity('1');
    resetFormProductionDate('');
    document.getElementById('fieldShelfValue').value = '';
    document.getElementById('fieldShelfUnit').value = 'months';
    document.getElementById('fieldExpDate').value = '';
    document.getElementById('fieldExpDate').dataset.lastValid = '';
    document.getElementById('fieldIsOpened').checked = false;
    document.getElementById('fieldOpenedDate').value = '';
    document.getElementById('fieldFinishedDate').value = '';
    document.getElementById('fieldLocation').value = '';
    document.getElementById('fieldBatch').value = '';
    document.getElementById('fieldNotes').value = '';
    document.getElementById('dateCalcHint').textContent = '';

    UI.resetFormPhotos([]);
    document.getElementById('fieldPhotoInput').value = '';
    var defaultCat = MP.CATEGORIES[st.catFilter] ? st.catFilter : 'dry';
    document.getElementById('fieldUnit').disabled = false;
    resetSubtypeForm();
    UI.syncModalCategoryUI(defaultCat, true);
    if (defaultCat === 'supplies') setSupplySpecUnit('克');
    UI.syncNetWeight(true);
    setPurchasePackagingForm();
    UI.syncItemUsageConfig();
    UI.autoComputeExpDate();
    UI.syncModalCurrencyUI(MP.state.settings.defaultCurrency);
    UI.syncModalPalatabilityUI('');
    UI.syncOpenedFieldsVisibility();
    UI.renderQuickBrandChips();
    UI.syncAllDateDisplays();
    UI.resetItemFormDirty();
    UI.showModal('itemModalBackdrop', 'closeItemModalBtn');
    UI.enterPage('item', function (ctl) { UI.requestCloseItemModal(ctl.stay); });
    UI.scrollModalCategoryIntoView();
    UI.syncStockRequiredProgress();
    document.querySelector('#itemForm .stock-form-body').scrollTop = 0;
  };

  UI.openEditModal = function (id, focusId) {
    var item = MP.state.items.find(function (x) { return x.id === id; });
    if (!item) return;
    document.getElementById('fieldUsageUnit').value = item.feedUsageUnit || '';
    document.getElementById('fieldUsagePerItem').value = item.feedUsagePerItem || '';
    document.getElementById('stockUsageConfig').open = false;

    document.getElementById('modalTitle').textContent = '编辑商品';
    setItemFormMode('edit', item);
    document.getElementById('fieldId').value = item.id;
    document.getElementById('fieldIsRestockMode').value = '';
    document.getElementById('itemForm').classList.remove('validation-attempted');
    document.getElementById('cloneBatchFromEditWrap').classList.remove('hidden-view');
    document.getElementById('fieldBrand').value = item.brand || '';
    document.getElementById('fieldName').value = item.name || '';
    document.getElementById('fieldSpec').value = item.spec || '';
    UI.resetFormEffectTags(item);
    document.getElementById('fieldQty').value = String(item.quantity !== undefined ? item.quantity : 1);
    resetFormProductionDate(item.prodDate);
    document.getElementById('fieldShelfValue').value = item.shelfLifeValue ? String(item.shelfLifeValue) : '';
    document.getElementById('fieldShelfUnit').value = item.shelfLifeUnit || 'months';
    document.getElementById('fieldExpDate').value = item.expDate || '';
    document.getElementById('fieldExpDate').dataset.lastValid = document.getElementById('fieldExpDate').value;
    UI.selectStockDateMode(item.prodDate || !item.expDate ? 'production' : 'expiry');
    document.getElementById('fieldIsOpened').checked = Boolean(item.isOpened);
    document.getElementById('fieldOpenedDate').value = (item.quantity > 0 ? item.openedDate : item.archivedOpenedDate || item.openedDate) || '';
    document.getElementById('fieldFinishedDate').value = item.finishedDate || '';
    document.getElementById('fieldOpenLimit').value = item.openDaysLimit === null ? '' : String(item.openDaysLimit || 45);
    document.getElementById('fieldLocation').value = item.location || '';
    document.getElementById('fieldBatch').value = item.batchCode || '';
    document.getElementById('fieldNotes').value = item.notes || '';
    document.getElementById('dateCalcHint').textContent = '';

    UI.resetFormPhotos(MP.getItemImages(item));
    document.getElementById('fieldPhotoInput').value = '';
    resetSubtypeForm(item, Boolean(document.getElementById('fieldId').value));
    UI.setFormUsage(item.usage);
    UI.syncModalCategoryUI(item.category || 'dry', false);
    setPurchasePackagingForm(item);
    UI.syncItemUsageConfig();
    UI.syncNetWeight(true);
    var netWeightInput = document.getElementById('fieldNetWeight');
    if (item.unit_net_weight_g > 0) {
      netWeightInput.value = item.unit_net_weight_g;
    }
    if (['supp', 'med'].includes(item.category)) {
      document.getElementById('fieldNetWeightUnit').value = item.unit_spec_unit === '毫升' || (item.category === 'med' && item.unit_spec_unit === '毫克') ? item.unit_spec_unit : '克';
      netWeightInput.value = item.unit_spec_unit === '毫升' || (item.category === 'med' && item.unit_spec_unit === '毫克') ? item.unit_spec_value : (item.unit_net_weight_g || '');
      UI.refreshNetWeightPresets();
    }
    var legacySupplySpecUnit = false;
    if (item.category === 'supplies') {
      netWeightInput.value = item.unit_spec_value || '';
      legacySupplySpecUnit = setSupplySpecUnit(item.unit_spec_unit || '克');
      syncStockWeightPresets();
    }
    UI.syncModalCurrencyUI(item.currency || 'CNY');
    UI.syncModalPalatabilityUI(item.palatability || '');
    UI.syncOpenedFieldsVisibility();
    UI.renderQuickBrandChips();
    UI.syncAllDateDisplays();
    UI.renderStockDateEstimate();
    if (focusId && document.getElementById(focusId)?.closest('#stockFormMore')) {
      document.getElementById('stockFormMore').open = true;
    }
    UI.showModal('itemModalBackdrop', focusId || 'closeItemModalBtn');
    UI.scrollModalCategoryIntoView();
    UI.syncStockRequiredProgress();
    if (legacySupplySpecUnit) UI.showToast('旧规格单位不再适用，请选择容量单位');
  };

  UI.openRestockModal = function (item, options) {
    var blankDates = Boolean(options && options.blankDates);
    if (!item) return;
    document.getElementById('fieldUsageUnit').value = item.feedUsageUnit || '';
    document.getElementById('fieldUsagePerItem').value = item.feedUsagePerItem || '';
    document.getElementById('stockUsageConfig').open = false;
    document.getElementById('modalTitle').textContent = '同款复购入库（新建批次）';
    setItemFormMode('restock');
    document.getElementById('cloneBatchFromEditWrap').classList.add('hidden-view');
    document.getElementById('fieldId').value = '';
    document.getElementById('fieldIsRestockMode').value = '1';
    document.getElementById('fieldBrand').value = item.brand || '';
    document.getElementById('fieldName').value = item.name || '';
    document.getElementById('fieldSpec').value = item.spec || '';
    UI.resetFormEffectTags(item);
    var defaultNewQty = Number(item.lastQuantity) > 0 ? Number(item.lastQuantity) : (Number(item.quantity) > 0 ? Number(item.quantity) : 1);
    resetNewStockQuantity(String(defaultNewQty));

    var sVal = item.shelfLifeValue ? Number(item.shelfLifeValue) :
      (item.category === 'supplies' ? '' : ((MP.CATEGORIES[item.category] || MP.CATEGORIES.dry).defaultShelfMonths || 18));
    var sUnit = item.shelfLifeUnit || 'months';
    var carriedProdDate = blankDates ? '' : item.prodDate;
    resetFormProductionDate(carriedProdDate);
    UI.setProductionDatePending(Boolean(carriedProdDate));
    document.getElementById('fieldShelfValue').value = String(sVal);
    document.getElementById('fieldShelfUnit').value = sUnit;
    document.getElementById('fieldExpDate').value = '';
    document.getElementById('fieldExpDate').dataset.lastValid = '';
    UI.autoComputeExpDate();
    document.getElementById('dateCalcHint').textContent = carriedProdDate ? '请核对新批次的生产日期与到期日期' : '';

    document.getElementById('fieldIsOpened').checked = false;
    document.getElementById('fieldOpenedDate').value = '';
    document.getElementById('fieldFinishedDate').value = '';
    document.getElementById('fieldOpenLimit').value = item.openDaysLimit === null ? '' : String(item.openDaysLimit || (MP.CATEGORIES[item.category] || MP.CATEGORIES.dry).defaultOpenDays || 45);
    document.getElementById('fieldLocation').value = item.location || '';
    document.getElementById('fieldBatch').value = '';
    document.getElementById('fieldNotes').value = item.notes || '';

    UI.resetFormPhotos(MP.getItemImages(item));
    document.getElementById('fieldPhotoInput').value = '';
    resetSubtypeForm(item, Boolean(document.getElementById('fieldId').value));
    UI.setFormUsage(item.usage);
    UI.syncModalCategoryUI(item.category || 'dry', false);
    setPurchasePackagingForm(item);
    UI.syncItemUsageConfig();
    UI.syncNetWeight(true);
    if (item.unit_net_weight_g > 0) document.getElementById('fieldNetWeight').value = item.unit_net_weight_g;
    if (['supp', 'med'].includes(item.category)) {
      document.getElementById('fieldNetWeightUnit').value = item.unit_spec_unit === '毫升' || (item.category === 'med' && item.unit_spec_unit === '毫克') ? item.unit_spec_unit : '克';
      document.getElementById('fieldNetWeight').value = item.unit_spec_unit === '毫升' || (item.category === 'med' && item.unit_spec_unit === '毫克') ? item.unit_spec_value : (item.unit_net_weight_g || '');
      UI.refreshNetWeightPresets();
    }
    var legacyRestockSpecUnit = false;
    if (item.category === 'supplies') {
      document.getElementById('fieldNetWeight').value = item.unit_spec_value || '';
      legacyRestockSpecUnit = setSupplySpecUnit(item.unit_spec_unit || '克');
      syncStockWeightPresets();
    }
    UI.syncModalCurrencyUI(item.currency || MP.state.settings.defaultCurrency || 'CNY');
    UI.syncModalPalatabilityUI('');
    UI.syncOpenedFieldsVisibility();
    UI.renderQuickBrandChips();
    UI.syncAllDateDisplays();
    UI.resetItemFormDirty();
    UI.showModal('itemModalBackdrop', 'closeItemModalBtn');
    UI.enterPage('item', function (ctl) { UI.requestCloseItemModal(ctl.stay); });
    UI.scrollModalCategoryIntoView();
    UI.syncStockRequiredProgress();
    if (legacyRestockSpecUnit) UI.showToast('旧规格单位不再适用，请选择容量单位');
    document.querySelector('#itemForm .stock-form-body').scrollTop = 0;
    UI.showToast('已带入同款资料，请确认新批次日期与数量');
  };

  /* 未保存内容：打开时清零，用户改动表单（input / change / 点按钮）后置位；关闭 / 返回前先确认 */
  var itemFormDirty = false;
  UI.resetItemFormDirty = function () { itemFormDirty = false; UI.syncMoreSummary(); };
  UI.markItemFormDirty = function () { itemFormDirty = true; };
  UI.requestCloseItemModal = function (onStay) {
    if (!itemFormDirty) { UI.closeItemModal(); return; }
    UI.openConfirm('放弃这次修改？', '已填写的内容还没有保存，放弃后无法找回。', '继续编辑', function () { if (typeof onStay === 'function') onStay(); }, {
      confirmTone: 'accent', unsaved: true, alternativeLabel: '放弃修改', onAlternative: function () { UI.closeItemModal(); }
    });
  };
  /* 选填分区默认收起：右侧显示「未填写 / 已填 N 项」 */
  UI.syncMoreSummary = function () {
    var out = document.getElementById('stockMoreSummary');
    if (!out) return;
    var filled = 0;
    ['fieldLocation', 'fieldBatch', 'fieldNotes'].forEach(function (id) {
      var field = document.getElementById(id);
      if (field && field.value.trim()) filled++;
    });
    var pal = document.querySelector('#palatabilityGroup .active');
    if (pal && pal.dataset.pal) filled++;
    if (formEffectTags.length) filled++;
    out.textContent = filled ? '已填 ' + Utils.formatNumber(filled) + ' 项' : '未填写';
  };
  UI.closeItemModal = function () {
    var preview = document.getElementById('formPhotoPreview');
    if (preview) delete preview.dataset.photoId;
    var thumbs = document.getElementById('formPhotoThumbs');
    if (thumbs) thumbs.replaceChildren();
    UI.resetFormPhotos([]);
    UI.hideModal('itemModalBackdrop');
    UI.leavePage();
  };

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
