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

  // ==================== FLAVOR OPENING ====================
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
