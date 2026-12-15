/* Meow Pantry inventory status, filters, stock details, and pantry card renderer */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var UI = MP.UI = MP.UI || {};

  function formatPieceCount(pieces) {
    return pieces === null ? '件数未明' : '共 ' + Utils.formatQuantity(pieces, '件');
  }

  // Item evaluations only depend on the item and today's date, so one render pass can reuse them.
  var renderCache = null;

  function withRenderCache(render) {
    return function () {
      if (renderCache) return render.apply(this, arguments);
      renderCache = { evaluated: new Map(), statuses: new Map() };
      try {
        return render.apply(this, arguments);
      } finally {
        renderCache = null;
      }
    };
  }

  function cached(store, item, compute) {
    if (!renderCache) return compute(item);
    var map = renderCache[store];
    if (!map.has(item)) map.set(item, compute(item));
    return map.get(item);
  }

  function evaluate(item) {
    return cached('evaluated', item, function (row) { return Domain.evaluateItem(row); });
  }

  function itemStatusCounts(item) {
    return cached('statuses', item, function (row) {
      return Object.values(Domain.summarizeStockDetailStatuses([row]));
    });
  }

  function itemHasStatus(item, status) {
    var counts = itemStatusCounts(item);
    return counts.length ? counts.some(function (count) { return count[status] > 0; })
      : evaluate(item).status === status;
  }

  function summarizeArchivedPieces(items, allUnits) {
    var batches = new Map();
    var total = 0;
    for (var item of items) {
      if (!Domain.archiveConsumedQuantity(item)) continue;
      if (!allUnits && (!item.unit || Domain.hasSharedSeal(item))) return null;
      var pieces = 0;
      if (allUnits) {
        pieces = archivedItemCount(item);
      } else if (item.purchasePackaging || Domain.isPackageUnit(item.unit)) {
        // History lists can fall back to one when the quantity is missing. Totals need a recorded value.
        var consumed = Number(item.consumedCount) || 0;
        var last = Number(item.lastQuantity) || 0;
        pieces = consumed || last;
        if (!Number.isSafeInteger(pieces) || pieces <= 0 || (consumed && last && consumed !== last)) {
          return null;
        }
      }
      // Old linked rows without the generated archive identity can be copies
      // of one batch. Keep the conservative summary when their figures disagree.
      var batchId = Domain.archiveQuantityGroupId(item);
      var previous = batches.get(batchId);
      if (previous) {
        if (previous.unit !== item.unit || previous.pieces !== pieces) return null;
      } else {
        batches.set(batchId, { unit: item.unit, pieces: pieces });
        total += pieces;
      }
    }
    return allUnits ? Utils.round2(total) : Number.isSafeInteger(total) ? total : null;
  }

  function archivedItemCount(item) {
    return Number(item.consumedCount) || Number(item.lastQuantity) || 0;
  }

  function archivePieceCount(batches) {
    return summarizeArchivedPieces(batches, true);
  }

  function latestArchiveDate(group) {
    return group.batches.reduce(function (latest, item) {
      return item.finishedDate > latest ? item.finishedDate : latest;
    }, '');
  }

  function purchasePackagingText(item) {
    var pack = item.purchasePackaging;
    return pack ? '购入 ' + Utils.escapeHtml(UI.purchasePackagingLabel(pack, item.unit)) : '';
  }

  function packagedPriceText(item, unit) {
    var pack = item.purchasePackaging;
    var price = Number(item.price);
    if (!pack || !(price > 0) || !Number.isFinite(price)) return '';
    var unitPrice = Utils.formatMoney(price, item.currency, unit);
    var packPrice = Utils.formatMoney(price * pack.size, item.currency, pack.outerUnit);
    return Utils.escapeHtml(unitPrice + ' · ' + packPrice + '（' + Utils.formatQuantity(pack.size, unit) + '）');
  }

  function openedStockCount(item) {
    var unit = item.unit || '件';
    if (!Domain.isStockOpened(item)) return { count: 0, unit: unit };
    if (Domain.hasSharedSeal(item)) {
      return item.isOpened && item.purchasePackaging.outerUnit
        ? { count: 1, unit: item.purchasePackaging.outerUnit } : { count: null, unit: unit };
    }
    var count = detailedOpenStock(item, unit).packageCount;
    return count ? { count: count, unit: unit } : { count: null, unit: unit };
  }

  UI.openedStockCount = function (item) { return openedStockCount(item); };
  UI.usedStockCount = function (item) { return usedStockCount(item); };

  function usedStockCount(item) {
    var total = Number(item.eatenCount) || 0;
    var discarded = Number(item.discardedCount) || 0;
    return discarded > total ? null : Utils.round2(total - discarded);
  }

  // In-stock mood — the only rule for every「在库」cat. Threshold kept from the pantry card: 0 sad, 1 normal, 2+ happy.
  // Weight units (克 / kg …) are never「just one left」, so any amount above 0 is happy.
  function stockMood(count, unit) {
    var n = Number(count) || 0;
    if (n <= 0) return 'sad';
    if (/^(克|千克|毫克|g|kg|mg)$/i.test(String(unit || '').trim())) return 'happy';
    return n <= 1 ? 'normal' : 'happy';
  }
  UI.stockMood = stockMood;

  // The only cat-face component (flat head, pointed ears, round chin, blush).
  // kind: 'stock' | 'open' | 'used' (colour); mood: 'sad' | 'normal' | 'happy' | 'smile' | 'closed' (features).
  var CAT_FEATURES = {
    normal: '<circle cx="10.5" cy="12.5" r="1.25" fill="currentColor"/><circle cx="21.5" cy="12.5" r="1.25" fill="currentColor"/><ellipse cx="16" cy="17.5" rx="1.2" ry="1.7" fill="currentColor" stroke="none"/>',
    happy: '<path d="M8.5 13q2-3 4 0m7 0q2-3 4 0m-9.5 3q2 2 4 0"/>',
    smile: '<path d="M8.5 13q2-3 4 0m7 0q2-3 4 0m-9.5 3q2 2 4 0"/>',
    closed: '<path d="M8.5 12.5q2 2 4 0m7 0q2 2 4 0m-9.5 4q2 1.5 4 0"/>',
    // sad: brows high at the inner end (worried, not angry), dot eyes, a downturned mouth, one light-blue tear under the right eye
    sad: '<path d="M8.6 10.4 L12 9.5 M23.4 10.4 L20 9.5" stroke-width="1.1"/>' +
      '<circle cx="10.5" cy="12.6" r="1.25" fill="currentColor" stroke="none"/><circle cx="21.5" cy="12.6" r="1.25" fill="currentColor" stroke="none"/>' +
      '<path d="M14.1 17.8 q1.9-1.4 3.8 0" stroke-width="1.2"/>' +
      '<path class="cat-face-tear" d="M21.6 14.4 q.95 1.5 0 2.2 q-.95-.7 0-2.2z" stroke="none"/>'
  };
  function catFace(kind, mood) {
    var features = CAT_FEATURES[mood] || CAT_FEATURES.happy;
    return '<svg class="cat-stock-icon cat-face--' + kind + ' cat-face--' + (mood in CAT_FEATURES ? mood : 'happy') + '" aria-hidden="true" viewBox="0 0 32 24" width="32" height="24">' +
      '<path class="cat-stock-face" d="M3 1l7 4.5h12L29 1l2 14c.5 5-5 8-15 8S.5 20 1 15z"/>' +
      '<g fill="#EBC0B3" opacity=".8"><ellipse cx="6" cy="17" rx="2.3" ry="1.1"/><ellipse cx="26" cy="17" rx="2.3" ry="1.1"/></g>' +
      '<g class="cat-stock-expression" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">' +
      features + '</g></svg>';
  }
  UI.catFace = catFace;

  function archiveLiveStock(quantity, unit) {
    var rounded = Utils.round2(quantity);
    var text = quantity > 0 ? '同款在库 ' + Utils.formatQuantity(rounded, unit) : '同款暂无在库';
    return '<span class="archive-live-stock' + (quantity <= 0 ? ' is-zero' : '') + '">' +
      catFace('stock', stockMood(quantity, unit)) + '<span>' + Utils.escapeHtml(text) + '</span></span>';
  }

  function catStockBar(quantity, unit, opened, used, productQuantity) {
    var face = stockMood(productQuantity, unit);
    var showUnits = opened.unit !== unit;
    function column(kind, label, count, countUnit, mood) {
      var formatted = count === null ? '—' : Utils.formatNumber(count);
      var spoken = count === null ? label + '数量未确认' : label + ' ' + Utils.formatQuantity(count, countUnit);
      return '<span class="cat-stock-column cat-stock-column--' + kind + (count === 0 ? ' is-zero' : '') +
        '" role="group" aria-label="' + Utils.escapeHtml(spoken) + '">' + catFace(kind === 'opened' ? 'open' : kind, mood) +
        '<span class="cat-stock-label" aria-hidden="true">' + label + ' <strong>' + Utils.escapeHtml(formatted) +
        '</strong>' + (count === null || !showUnits ? '' : '<small>' + Utils.escapeHtml(countUnit) + '</small>') + '</span></span>';
    }
    return '<div class="cat-stock-bar">' + column('stock', '在库', quantity, unit, face) +
      column('opened', '开封', opened.count, opened.unit, 'smile') +
      column('used', '已用', used, unit, 'closed') + '</div>';
  }
  // One cat-head stock bar for a single batch: the pantry card and the 编辑商品 sheet both render this.
  UI.itemCatStockBar = function (item) {
    var product = MP.Stats.aggregateUniqueProducts(MP.state.items).find(function (entry) {
      return entry.key === Domain.getProductGroupKey(item);
    });
    return catStockBar(Number(item.quantity) || 0, item.unit || '件', openedStockCount(item), usedStockCount(item),
      product ? product.inStockQty : 0);
  };

  UI.renderStatusCounts = withRenderCache(function () {
    var st = MP.state;
    var cStock = 0;
    var cExpiring = 0;
    var cExpired = 0;
    var warningDays = Number(st.settings.warnDays) || 60;
    document.getElementById('statCardExpiring').title =
      '包装剩 ' + Utils.formatQuantity(warningDays, '天') + '以内，或开封保鲜期剩余 ' + Utils.formatQuantity(Math.min(10, warningDays), '天') + '以内';
    var emptyItems = [];
    var foodProducts = new Set();
    var brands = new Set();

    Domain.archiveViewItems(st.items).forEach(function (it) {
      if (Number(it.quantity) > 0) {
        if (MP.isFoodCategory(it.category)) {
          foodProducts.add(Domain.getProductGroupKey(it));
          if (it.brand && it.brand.trim()) brands.add(it.brand.trim());
        }
      }
      var ev = evaluate(it);
      if (ev.status === 'empty') {
        if (it.manualFeedArchive !== true) emptyItems.push(it);
      } else {
        cStock += 1;
        if (itemHasStatus(it, 'expiring')) cExpiring += 1;
        if (itemHasStatus(it, 'expired')) cExpired += 1;

      }
    });
    var cEmpty = Domain.groupEmptyItemsByProduct(emptyItems).length;
    var warnImpact = document.getElementById('warnImpactLine');
    if (warnImpact) {
      document.getElementById('warnImpactText').innerHTML = cExpiring > 0
        ? '按这个设置，现在有 <b id="warnImpactCount">' + Utils.formatNumber(cExpiring) + '</b> 批临期'
        : '按这个设置，现在没有临期批次';
      warnImpact.classList.toggle('is-empty', cExpiring === 0);
      warnImpact.disabled = cExpiring === 0;
    }
    document.getElementById('pantryStockSummary').textContent =
      '口粮 ' + Utils.formatQuantity(foodProducts.size, '款') + ' · ' + Utils.formatQuantity(brands.size, '个品牌');

    [
      ['countInStock', cStock],
      ['countExpiring', cExpiring],
      ['countExpired', cExpired],
      ['countEmpty', cEmpty]
    ].forEach(function (entry) {
      var el = document.getElementById(entry[0]);
      el.textContent = Utils.formatNumber(entry[1]);
      el.classList.toggle('is-zero', entry[1] === 0);
    });
    var statuses = Domain.summarizeStockDetailStatuses(st.items);
    var expiringPieces = 0;
    var expiredPieces = 0;
    Object.values(statuses).forEach(function (status) {
      expiringPieces += status.expiring;
      expiredPieces += status.expired;
    });
    document.getElementById('countStockPieces').textContent = formatPieceCount(Domain.summarizeStockQuantity(st.items).pieces);
    document.getElementById('countExpiringPieces').textContent = formatPieceCount(expiringPieces);
    document.getElementById('countExpiredPieces').textContent = formatPieceCount(expiredPieces);
    var archiveMode = st.statusFilter === 'empty';
    document.getElementById('countEmptyPieces').textContent = formatPieceCount(
      archiveMode ? archivePieceCount(emptyItems) : summarizeArchivedPieces(emptyItems)
    );

    var cards = document.querySelectorAll('[data-status-filter]');
    for (var i = 0; i < cards.length; i++) {
      var key = cards[i].getAttribute('data-status-filter');
      cards[i].classList.toggle('selected', key === st.statusFilter);
      cards[i].setAttribute('aria-pressed', String(key === st.statusFilter));
      if (key === 'expired') cards[i].classList.toggle('is-zero', cExpired === 0);
    }

    document.getElementById('pantryStatusHint').classList.toggle('hidden-view', st.settings.pantryStatusHintSeen);
  });

  function itemMatchesStatus(it, ev) {
    var st = MP.state;
    if (st.pantryHealthFilter === 'expiring_packages') {
      return itemStatusCounts(it).some(function (unit) { return unit.expiring > 0; });
    }
    if (st.statusFilter === 'in_stock' && ev.status === 'empty') return false;
    if (st.statusFilter === 'expiring' || st.statusFilter === 'expired') {
      if (!itemHasStatus(it, st.statusFilter)) return false;
    } else if (st.statusFilter !== 'in_stock' && st.statusFilter !== 'all' && ev.status !== st.statusFilter) return false;
    if (st.pantryHealthFilter === 'opened') return Domain.isStockOpened(it);
    if (st.pantryHealthFilter === 'expiring_or_opened') return itemHasStatus(it, 'expiring') || Domain.isStockOpened(it);
    return true;
  }

  function pantryEntries(items) {
    // Keep the existing archive cards when an archived product appears alongside live batches.
    if (MP.state.statusFilter === 'empty') {
      var redeemed = items.filter(function (item) { return !item.manualFeedArchive; });
      var manual = items.filter(function (item) { return item.manualFeedArchive; });
      return Domain.groupEmptyItemsByProduct(redeemed).concat(Domain.groupEmptyItemsByProduct(manual))
        .map(function (group) { return { archive: group }; });
    }
    var archives = Domain.groupEmptyItemsByProduct(items.filter(function (item) { return item.quantity <= 0; }));
    var byKey = new Map(archives.map(function (group) { return [group.groupKey, group]; }));
    var entries = [];
    items.forEach(function (item) {
      if (item.quantity > 0) {
        entries.push({ item: item });
        return;
      }
      var key = Domain.getProductGroupKey(item);
      if (byKey.has(key)) {
        entries.push({ archive: byKey.get(key) });
        byKey.delete(key);
      }
    });
    return entries;
  }

  UI.renderCategoryPills = withRenderCache(function (resetMissingCategory) {
    var st = MP.state;
    var counts = { all: 0, dry: 0, can: 0, freeze: 0, treat: 0, supp: 0, med: 0, supplies: 0 };
    var matched = Domain.archiveViewItems(st.items).filter(function (item) { return itemMatchesStatus(item, evaluate(item)); });
    var archiveMode = st.statusFilter === 'empty';
    if (archiveMode) matched = matched.filter(function (item) { return !item.manualFeedArchive; });
    pantryEntries(matched).forEach(function (entry) {
      var item = entry.item || entry.archive.latestItem;
      counts.all += 1;
      if (counts[item.category] !== undefined) counts[item.category] += 1;
    });

    if (resetMissingCategory && st.catFilter !== 'all' && !counts[st.catFilter]) st.catFilter = 'all';
    var bar = document.getElementById('categoryBar');
    var btns = bar.querySelectorAll('[data-cat]');
    var visibleCategories = 0;
    for (var i = 0; i < btns.length; i++) {
      var cat = btns[i].getAttribute('data-cat');
      var baseLabel = cat === 'all' ? '全部' : (MP.CATEGORIES[cat]?.label || '其他');
      var icon = cat === 'all'
        ? '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></svg> '
        : Utils.getCategoryIcon(cat, 20) + ' ';
      btns[i].innerHTML = icon + Utils.escapeHtml(baseLabel) + ' <span class="pill-chip-count">' + Utils.formatNumber(counts[cat] || 0) + '</span>';
      var hidden = cat !== 'all' && !counts[cat] && cat !== st.catFilter;
      btns[i].classList.toggle('hidden-view', hidden);
      btns[i].classList.toggle('active', cat === st.catFilter);
      if (cat !== 'all' && !hidden) visibleCategories += 1;
    }
    var collapsed = visibleCategories === 1 && counts.all > 0 &&
      (st.catFilter === 'all' || counts[st.catFilter] > 0);
    bar.classList.toggle('is-collapsed', collapsed);
    bar.toggleAttribute('inert', collapsed);
    bar.setAttribute('aria-hidden', String(collapsed));
  });

  UI.renderBrandDropdown = function () {
    var st = MP.state;
    var sel = document.getElementById('brandFilterSelect');
    var brandMap = Object.create(null);
    Domain.archiveViewItems(st.items).forEach(function (it) {
      if (it.brand && it.brand.trim()) {
        var b = it.brand.trim();
        brandMap[b] = (brandMap[b] || 0) + 1;
      }
    });
    var brands = Object.keys(brandMap).sort(function (a, b) { return a.localeCompare(b, 'zh-CN'); });
    if (st.brandFilter !== 'all' && !brandMap[st.brandFilter]) {
      st.brandFilter = 'all';
    }
    var html = '<option value="all">全部品牌</option>';
    brands.forEach(function (b) {
      var selected = st.brandFilter === b ? ' selected' : '';
      html += '<option value="' + Utils.escapeHtml(b) + '"' + selected + '>' + Utils.escapeHtml(b) + '</option>';
    });
    sel.innerHTML = html;
  };

  function buildLastFedTagHtml(it) {
    var lastLog = Domain.getLastFedInfoForItem(it);
    if (!lastLog || !lastLog.date) return '';
    var dAgo = Utils.diffDaysBetween(lastLog.date, Utils.getTodayStr());
    if (dAgo === null || dAgo < 0) return '';
    var tone = dAgo === 0 ? 'today' : dAgo > 7 ? 'overdue' : 'recent';
    var label = dAgo === 0 ? '今天' : dAgo === 1 ? '昨天' : Utils.formatQuantity(dAgo, '天') + '前';
    var check = dAgo === 0
      ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>'
      : '';
    return '<span class="detail-card-photo-fed detail-card-photo-fed--' + tone + '" aria-label="上次喂食：' +
      label + '">' + check + label + '</span>';
  }

  function detailCardRatings(item) {
    var entries = item.flavors
      ? item.flavors.map(function (flavor) {
          return { name: flavor.name, badge: MP.getPalatabilityBadgeInfo({ category: item.category, palatability: flavor.palatability }) };
        })
      : (function () {
          var badge = MP.getPalatabilityBadgeInfo(item);
          return badge ? [{ name: '', badge: badge }] : [];
        })();
    var ratings = entries.filter(function (entry) { return entry.badge; });
    if (!ratings.length) return '';
    var label = entries.map(function (entry) {
      return (entry.name ? entry.name + '：' : '') + (entry.badge ? entry.badge.label : '未测');
    }).join('；');
    var icons = ratings.slice(0, 2).map(function (rating) {
      return '<span class="detail-card-rating-icon" aria-hidden="true">' +
        Utils.escapeHtml(rating.badge.emoji || MP.getPalatabilityEmoji(rating.badge.key)) + '</span>';
    }).join('');
    var extra = ratings.length > 2
      ? '<span class="detail-card-rating-more" aria-hidden="true">+' + (ratings.length - 2) + '</span>' : '';
    var details = entries.map(function (entry) {
      var badge = entry.badge;
      var text = (entry.name ? entry.name + ' ' : '') +
        (badge ? (badge.emoji || MP.getPalatabilityEmoji(badge.key)) + ' ' + badge.label : '未测');
      return '<span>' + Utils.escapeHtml(text) + '</span>';
    }).join('');
    var tipId = 'detail-pal-' + Utils.escapeHtml(item.id);
    return '<span class="compact-tip-wrap detail-card-rating-wrap">' +
      '<button type="button" class="detail-card-palatability" ' +
      'data-compact-tip="palatability" aria-label="' + Utils.escapeHtml(label) + '" aria-expanded="false" aria-describedby="' + tipId + '">' +
      icons + extra + '</button><span id="' + tipId + '" class="compact-tip detail-card-rating-tip" role="tooltip" hidden>' +
      details + '</span></span>';
  }

  // A zero fraction is also used when an opened package has no measured remainder.
  function detailedOpenStock(item, unit) {
    var quantity = Number(item.quantity);
    var opened = Domain.isStockOpened(item);
    var shared = Domain.hasSharedSeal(item);
    var openPackages = item.flavors
      ? item.flavors.filter(function (flavor) { return flavor.quantity > 0 && flavor.openedDate; })
      : (opened ? [item] : []);
    var stockText = '在库 ' + Utils.formatQuantity(quantity, unit);
    var openText = opened ? '已开封 ' + Utils.formatQuantity(Math.max(1, openPackages.length), unit) : '';
    if (shared && opened) stockText += ' · 共用包装已开封';
    if (shared && opened) openText = '共用包装已开封';
    var dates = shared || !item.flavors
      ? (item.openedDate ? [item.openedDate] : [])
      : openPackages.map(function (flavor) { return flavor.name + ' ' + flavor.openedDate; });
    var independent = !shared && (item.purchasePackaging || Domain.isPackageUnit(unit) || unit === '粒');
    var packageCount = independent && Number.isSafeInteger(quantity) && quantity >= openPackages.length ? openPackages.length : 0;
    if (packageCount) {
      var unopenedCount = quantity - openPackages.length;
      var parts = [];
      if (unopenedCount > 0) parts.push('未开封 ' + Utils.formatQuantity(unopenedCount, unit));
      var fractionText = openPackages.length === 1
        ? Utils.formatRemainFractionText(openPackages[0].openRemainFraction, unit, true) : '';
      if (fractionText) {
        parts.push('开封余 ' + fractionText.slice(1));
        openText = '开封余 ' + fractionText.slice(1);
      } else {
        parts.push('已开封 ' + Utils.formatQuantity(openPackages.length, unit));
        openText = '已开封 ' + Utils.formatQuantity(openPackages.length, unit);
      }
      stockText = parts.join(' + ');
    }
    return { opened: opened, text: stockText, openText: openText, dates: dates, openCount: openPackages.length, packageCount: packageCount };
  }

  function shelfRemainingPercentage(item, days) {
    if (days === null || !item.prodDate || !item.expDate) return null;
    var duration = Utils.diffDaysBetween(item.prodDate, item.expDate);
    if (duration === 0) return days > 0 ? 100 : 0;
    return duration > 0 ? Math.max(0, Math.min(100, days / duration * 100)) : null;
  }

  function detailedShelfProgress(percentage) {
    if (percentage === null) return '';
    var label = '保质期剩余 ' + Utils.formatPercent(percentage);
    return '<button type="button" class="progress-track detail-card-track" data-shelf-progress aria-label="' + label + '">' +
      '<span class="progress-bar" style="width:' + percentage + '%;" aria-hidden="true"></span></button>';
  }

  function renderDetailedDatePanel(item, evaluated, opened, role) {
    var hasProduction = Boolean(item.prodDate);
    var hasShelf = Boolean(item.shelfLifeValue);
    var hasExpiry = Boolean(item.expDate);
    if (!hasProduction && !hasShelf && !hasExpiry) return '';
    var columnCount = Number(hasProduction) + Number(hasShelf) + Number(hasExpiry);
    var percentage = hasProduction && hasExpiry ? shelfRemainingPercentage(item, evaluated.expDays) : null;
    var tone = Utils.formatDays(evaluated.expDays).tone;
    var cells = '';
    if (hasProduction) cells += '<div><div class="detail-card-date-label">生产日期</div><div>' + Utils.escapeHtml(item.prodDate) + '</div></div>';
    if (hasShelf) cells += '<div class="detail-card-shelf-life"><div class="detail-card-date-label">保质期</div><div>' +
      Utils.escapeHtml(Utils.formatQuantity(item.shelfLifeValue, item.shelfLifeUnit === 'days' ? '天' : '个月')) + '</div></div>';
    if (hasExpiry) {
      var daysText = Utils.formatExpiryShort(evaluated.expDays, false);
      var expiryDays = '<span class="detail-card-expiry-days detail-card-status pill pill--l detail-card-status--' + tone + '" aria-label="' +
        daysText + '">' + daysText.replace(/ /g, '') + '</span>';
      cells += '<div><div class="detail-card-date-label">到期日期</div><div class="detail-card-date-expiry">' +
        Utils.escapeHtml(item.expDate) + expiryDays + '</div></div>';
    }
    return '<div class="detail-card-shelf detail-card-track--' + tone + (opened ? ' detail-card-shelf--opened' : '') +
      (role === 'secondary' ? ' is-secondary' : ' is-primary') + '"' + tierAttr(evaluated.expDays, false) + '>' +
      '<div class="detail-card-dates detail-card-dates--' + columnCount + '">' + cells + (percentage === null ? '' : detailedShelfProgress(percentage)) + '</div>' +
      '<span class="detail-card-shelf-tip hidden-view" role="status"></span></div>';
  }

  function warnThreshold() {
    return Number(MP.state && MP.state.settings && MP.state.settings.warnDays) || 60;
  }

  function tierAttr(days, opened) {
    var threshold = warnThreshold();
    return ' data-tier="' + Utils.expiryTier(days, opened ? Math.min(10, threshold) : threshold) + '"';
  }

  function openedRemainingPercentage(item, days) {
    var limit = Number(item.openDaysLimit);
    if (!Number.isInteger(limit) || limit <= 0 || !Number.isFinite(days)) return null;
    return Math.min(100, Math.max(0, days) / limit * 100);
  }

  function detailedOpenedProgress(item, days, flavorDetail) {
    var percent = openedRemainingPercentage(item, days);
    if (percent === null) return '';
    var limit = Number(item.openDaysLimit);
    var tone = Utils.formatDays(days).tone;
    var label = Utils.formatOpeningExpiry(days).replace(/(\d[\d,]*)/, '<b>$1</b>');
    return '<div class="detail-card-open-progress detail-card-open-progress--' + tone + '"' + tierAttr(days, true) + '>' +
      '<div class="detail-card-open-progress-label"><strong>' + label + '</strong><span>共 ' + Utils.formatQuantity(limit, '天') + '</span></div>' +
      '<button type="button" class="progress-track" data-open-progress aria-label="开封保鲜期剩余 ' + Utils.formatPercent(percent) + '">' +
      '<span class="progress-bar" style="width:' + percent + '%;" aria-hidden="true"></span>' +
      (!flavorDetail && percent > 0 ? '<svg class="detail-card-open-paw" aria-hidden="true" viewBox="0 0 18 14" width="18" height="14" style="left:clamp(9px,' + percent + '%,calc(100% - 9px))">' +
        '<ellipse cx="9" cy="10.5" rx="4.3" ry="3.1"/><ellipse cx="2.3" cy="5.2" rx="1.8" ry="2.2"/>' +
        '<ellipse cx="6.4" cy="2.8" rx="1.8" ry="2.2"/><ellipse cx="11.6" cy="2.8" rx="1.8" ry="2.2"/>' +
        '<ellipse cx="15.7" cy="5.2" rx="1.8" ry="2.2"/></svg>' : '') + '</button>' +
      '<span class="detail-card-shelf-tip hidden-view" role="status"></span></div>';
  }

  function detailedFlavorOpenStock(item, unit, evaluated, role) {
    var flavors = item.flavors.filter(function (flavor) {
      return Number(flavor.quantity) > 0 && flavor.openedDate;
    });
    if (!flavors.length) return '';
    var groups = flavors.map(function (flavor) {
      var fraction = Utils.formatRemainFractionText(flavor.openRemainFraction, unit, true);
      var days = Utils.openShelfDaysRemaining(flavor.openedDate, item.openDaysLimit);
      return '<div class="detail-card-open-flavor">' +
        '<div class="detail-card-open-summary">' +
          '<div class="detail-card-open-flavor-stock"><strong>' + Utils.escapeHtml(flavor.name) +
            '</strong> <span>开封余 ' + Utils.escapeHtml(fraction ? fraction.slice(1) : '未记录') + '</span></div>' +
          '<span class="detail-card-open-date">开封日期 ' + Utils.escapeHtml(flavor.openedDate) + '</span>' +
        '</div>' + detailedOpenedProgress(item, days, true) + '</div>';
    }).join('');
    return '<div class="detail-card-open-stock detail-card-open-stock--' +
      Utils.formatDays(evaluated.openRemaining).tone + (role === 'secondary' ? ' is-secondary' : ' is-primary') + '"' +
      tierAttr(evaluated.openRemaining, true) + '>' + groups + '</div>';
  }

  function cardOverflowMenu(item, showHistory) {
    var id = Utils.escapeHtml(item.id);
    var canOpen = Number(item.quantity) > 0 && (item.flavors
      ? item.flavors.some(function (flavor) {
          return Number(flavor.quantity) > 0 && (Domain.hasSharedSeal(item) ? !item.isOpened : !flavor.openedDate);
        })
      : !item.isOpened && (MP.isFoodCategory(item.category) || item.category === 'med' || item.category === 'supplies'));
    return '<div class="card-overflow">' +
      '<button type="button" class="card-overflow-trigger" data-action="card-menu" data-id="' + id + '" aria-label="更多操作" aria-expanded="false">' + Utils.uiIcon('more-vertical', 20) + '</button>' +
      '<div class="card-overflow-menu hidden-view" role="menu">' +
        (canOpen ? '<button type="button" data-action="toggle-open" data-menu-action data-id="' + id + '" role="menuitem">' + Utils.uiIcon('lock-open') + '<span>' + (item.category === 'supplies' ? '开封' : '记开封') + '</span></button>' : '') +
        '<button type="button" data-action="edit" data-menu-action data-id="' + id + '" role="menuitem">' + Utils.uiIcon('pencil') + '<span>编辑</span></button>' +
        (showHistory ? '<button type="button" data-action="item-history" data-menu-action data-id="' + id + '" role="menuitem">' + Utils.uiIcon('refresh-cw') + '<span>历史记录</span></button>' : '') +
        '<hr><button type="button" class="card-overflow-delete" data-action="delete" data-menu-action data-id="' + id + '" role="menuitem">' + Utils.uiIcon('trash-2') + '<span>删除</span></button>' +
      '</div></div>';
  }

  function renderSupplyInventoryCard(group, historyIcon, productQuantity) {
    var item = group.item;
    var enoughData = Number.isFinite(Number(group.averageCycleDays)) && Number(group.averageCycleDays) > 0 && group.remainingDays !== null;
    var id = Utils.escapeHtml(item.id);
    var opened = Boolean(item.isOpened && item.openedDate);
    var actionContent = UI.feedButtonContent('记用完');
    var cover = MP.getItemCoverSrc(item);
    var photo = '<button type="button" data-action="preview-img" data-id="' + id + '" aria-label="查看日用品图片" class="detail-card-photo">' +
      '<img ' + Utils.photoAttributes(cover, item) + ' alt="' + Utils.escapeHtml(item.name) + '">' + UI.itemPhotoCountBadge(item) + '</button>';
    var spec = Utils.formatInventoryItemSpec(item);
    var unitPrice = Utils.formatMoney(item.price, item.currency, group.unit);
    var specPrice = [spec ? spec + '/' + group.unit : '', unitPrice].filter(Boolean).join(' · ');
    var purchased = Number(item.lastQuantity) || (Number(item.quantity) || 0) + (Number(item.eatenCount) || 0);
    var locationPurchase = [item.location ? Utils.uiIcon('map-pin', 14) + Utils.escapeHtml(item.location) : '',
      item.batchCode ? '购入渠道 ' + Utils.escapeHtml(item.batchCode) : '',
      purchased > 0 ? '购入 ' + Utils.escapeHtml(Utils.formatNumber(purchased) + group.unit) : ''].filter(Boolean).join(' · ');
    var ev = evaluate(item);
    var datePanel = renderDetailedDatePanel(item, ev, opened);
    var freshPanel = '';
    if (Number(item.openDaysLimit) > 0) {
      var freshDays = opened ? Utils.openShelfDaysRemaining(item.openedDate, Number(item.openDaysLimit)) : null;
      freshPanel = '<div class="supply-detail-fresh detail-card-open-progress--' + Utils.formatDays(freshDays).tone + '"><span>开封后保鲜期 ' + Utils.formatQuantity(item.openDaysLimit, '天') + '</span>' +
        (freshDays === null ? '' : '<strong>' + Utils.formatOpeningExpiry(freshDays) + '</strong>') + '</div>';
    }
    var estimatePanel = enoughData ? '<div class="supply-detail-estimate">本批剩 ' +
      Utils.escapeHtml(Utils.formatNumber(group.quantity) + ' ' + group.unit) + ' · 预计还能用 ' +
      Utils.formatNumber(group.remainingDays) + ' 天</div>' :
      item.isSample ? '<div class="supply-detail-estimate">示例库存未计入预测</div>' : '';
    if (opened) {
      var usedDays = Number(group.currentUsedDays) || 0;
      var average = Number(group.averageCycleDays);
      var ratio = average > 0 ? usedDays / average * 100 : 0;
      var progressTone = ratio > 100 ? 'danger' : ratio >= 70 ? 'warning' : 'ok';
      var estimateText = ratio > 100
        ? '已超过平均 ' + Utils.formatNumber(Math.max(0, usedDays - average)) + ' 天'
        : '预计还能用 ' + Utils.formatNumber(group.remainingDays) + ' 天';
      estimatePanel = '<div class="supply-current-cycle supply-current-cycle--' + progressTone + '">' +
        '<div><span>当前这' + Utils.escapeHtml(group.unit) + ' · 开封 ' + Utils.escapeHtml(item.openedDate) + '</span><span>已用 ' + Utils.formatNumber(usedDays) + '天</span></div>' +
        (enoughData ? '<strong>' + estimateText + '</strong>' : item.isSample ? '<strong>示例库存未计入预测</strong>' : '') +
        (enoughData ? '<span class="progress-track"><i class="progress-bar" style="width:' + Math.min(100, ratio) + '%"></i></span>' : '') + '</div>';
    }
    return '<article class="ios-card detail-card supply-detail-card" data-id="' + id + '">' + cardOverflowMenu(item) +
      '<div class="detail-card-top"><div class="detail-card-image-column">' + photo + '</div>' +
        '<div class="detail-card-information"><div class="supply-detail-identity">' + Utils.getCategoryIcon('supplies', 20) +
          '<span>日用品</span><i>·</i><b title="' + Utils.escapeHtml(item.brand) + '">' + Utils.escapeHtml(item.brand) + '</b></div>' +
          '<h3 class="supply-detail-name">' + Utils.escapeHtml(item.name) + '</h3>' +
          (specPrice ? '<div class="detail-card-line">' + Utils.escapeHtml(specPrice) + '</div>' : '') +
          (!opened ? estimatePanel : '') +
          (locationPurchase ? '<div class="detail-card-line supply-detail-location">' + locationPurchase + '</div>' : '') + '</div></div>' +
      datePanel + freshPanel + (opened ? estimatePanel : '') +
      '<div class="supply-inventory-footer cat-stock-footer">' +
        catStockBar(group.quantity, group.unit, openedStockCount(item), usedStockCount(item), productQuantity) +
        '<div class="detail-card-action-buttons"><button type="button" data-action="item-history" data-id="' + id + '" aria-label="历史记录" title="历史记录" class="detail-card-history-btn">' + historyIcon + '</button>' +
          (opened ? '<button type="button" data-action="consume-one" data-id="' + id + '" class="btn-feed inventory-primary-action">' + actionContent + '</button>' : '') + '</div></div></article>';
  }

  UI.renderPantryList = withRenderCache(function () {
    var currentPreview = MP.Storage.getPreviewSources();
    var missingItems = Boolean(currentPreview && currentPreview.items === '无法核对');
    document.querySelector('.status-card-grid').classList.toggle('hidden-view', missingItems);
    if (missingItems) {
      document.getElementById('pantryStockSummary').textContent = '商品数据无法核对';
      document.getElementById('pantryList').textContent = '商品数据无法核对。';
      document.getElementById('emptyStateBox').classList.add('hidden-view');
      document.getElementById('pantryPaginationBar').classList.add('hidden-view');
      return;
    }
    var historyIcon = document.querySelector('#openStockHistoryBtn svg').outerHTML;
    var st = MP.state;
    var archiveMode = st.statusFilter === 'empty';
    var sort = document.getElementById('sortSelect');
    var supplyMode = !archiveMode && st.catFilter === 'supplies';
    Array.from(sort.options).forEach(function (option) {
      option.hidden = archiveMode ? !['finished_desc', 'brand_asc'].includes(option.value)
        : supplyMode ? !['supply_days_asc', 'supply_arrival_desc'].includes(option.value)
        : ['finished_desc', 'supply_days_asc', 'supply_arrival_desc'].includes(option.value);
    });
    sort.value = archiveMode ? st.archiveSortBy || 'finished_desc' : supplyMode ? st.supplySortBy || 'supply_days_asc' : st.sortBy;
    var q = st.searchQuery.trim().toLowerCase();
    var filtered = Domain.archiveViewItems(st.items).filter(function (it) {
      var ev = evaluate(it);
      if (!itemMatchesStatus(it, ev)) return false;
      if (st.catFilter === 'food' ? ev.group !== 'food' :
        st.catFilter !== 'all' && it.category !== st.catFilter) return false;
      if (st.brandFilter !== 'all' && (it.brand || '').trim() !== st.brandFilter) return false;
      if (q) {
        var hay = [it.brand, it.name, it.spec, Utils.formatItemSpec(it), Utils.formatInventoryItemSpec(it), it.location, it.batchCode, it.notes]
          .concat((it.flavors || []).map(function (flavor) { return flavor.name; }))
          .join(' ')
          .toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    if (!archiveMode) filtered.sort(function (a, b) {
      var ea = evaluate(a);
      var eb = evaluate(b);
      if (st.sortBy === 'exp_asc') return ea.effectiveDays - eb.effectiveDays;
      if (st.sortBy === 'exp_desc') return eb.effectiveDays - ea.effectiveDays;
      if (st.sortBy === 'prod_desc') return String(b.prodDate || '').localeCompare(String(a.prodDate || ''));
      if (st.sortBy === 'qty_desc') return (Number(b.quantity) || 0) - (Number(a.quantity) || 0);
      if (st.sortBy === 'brand_asc') return String(a.brand || '').localeCompare(String(b.brand || ''), 'zh-CN');
      return 0;
    });

    var listEl = document.getElementById('pantryList');
    var emptyEl = document.getElementById('emptyStateBox');
    var pagerEl = document.getElementById('pantryPaginationBar');

    // Sync Display Mode Toggle UI
    var dBtns = document.querySelectorAll('#pantryDisplayToggle [data-display-mode]');
    for (var dIdx = 0; dIdx < dBtns.length; dIdx++) {
      var dm = dBtns[dIdx].getAttribute('data-display-mode');
      var isAct = (dm === st.pantryDisplayMode);
      dBtns[dIdx].classList.toggle('active', isAct);
      dBtns[dIdx].setAttribute('aria-pressed', String(isAct));
    }

    var entries = pantryEntries(filtered);
    var preview = MP.Storage.getPreviewSources();
    var supplyGroups = preview && preview.mixed ? [] : Domain.getSupplyUsageEstimates(st.items, st.stockHistory);
    var supplyEstimateMap = new Map(supplyGroups.map(function (group) {
      return [group.key, group];
    }));
    function supplyBatchEstimate(item) {
      return Domain.getSupplyBatchEstimate(item, supplyEstimateMap.get(Domain.getProductGroupKey(item)));
    }
    if (archiveMode) {
      entries.sort(function (a, b) {
        var left = a.archive, right = b.archive;
        if (sort.value === 'brand_asc') return left.latestItem.brand.localeCompare(right.latestItem.brand, 'zh-CN');
        return latestArchiveDate(right).localeCompare(latestArchiveDate(left));
      });
    } else if (supplyMode) {
      entries.sort(function (a, b) {
        if (!a.item || !b.item) return Number(!a.item) - Number(!b.item);
        var left = supplyBatchEstimate(a.item), right = supplyBatchEstimate(b.item);
        if (sort.value === 'supply_arrival_desc') return String(right.latestArrivalDate).localeCompare(String(left.latestArrivalDate));
        return (left.remainingDays === null ? Infinity : left.remainingDays) - (right.remainingDays === null ? Infinity : right.remainingDays);
      });
    }
    if (st.pantryDisplayMode === 'compact' && !archiveMode && !supplyMode && sort.value === 'exp_asc') {
      var groupOrder = { expired: 0, expiring: 1, fresh: 2 };
      entries.sort(function (a, b) {
        return (a.item ? groupOrder[evaluate(a.item).status] : 3) -
          (b.item ? groupOrder[evaluate(b.item).status] : 3);
      });
    }
    var hasExtraFilter = (st.statusFilter !== 'in_stock' || Boolean(st.pantryHealthFilter) || st.catFilter !== 'all' || st.brandFilter !== 'all' || Boolean(q));
    var summaryBar = document.getElementById('activeFilterSummaryBar');
    var summaryTxt = document.getElementById('filterResultCountText');
    summaryBar.classList.toggle('hidden-view', !hasExtraFilter);
    if (hasExtraFilter) {
      var displayCount = entries.length;
      var unitWord = st.statusFilter === 'empty' ? '款产品' : st.statusFilter === 'all' ? '条商品记录' : '批商品';
      var redeemed = filtered.filter(function (item) { return !item.manualFeedArchive; });
      var redeemedPieces = archiveMode ? archivePieceCount(redeemed) : 0;
      summaryTxt.textContent = archiveMode
        ? '当前筛选：' + pantryEntries(redeemed).length + ' 款，' +
          (redeemedPieces === null ? '核销件数未明' : '共 ' + Utils.formatNumber(redeemedPieces) + ' 件已核销')
        : '当前筛选结果：共 ' + Utils.formatQuantity(displayCount, unitWord);
    }

    var pagedItems = Utils.paginateList(entries, st, 'pantryPage', pagerEl);
    if (archiveMode && entries.length <= Math.min.apply(null, Array.from(pagerEl.querySelector('select').options, function (option) {
      return Number(option.value);
    }))) pagerEl.classList.add('hidden-view');
    if (filtered.length === 0) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden-view');
      return;
    }
    emptyEl.classList.add('hidden-view');

    var productTotals = new Map(MP.Stats.aggregateUniqueProducts(st.items).map(function (product) {
      return [product.key, product.inStockQty];
    }));
    var liveTotals = new Map();
    if (entries.some(function (entry) { return entry.archive; })) {
      st.items.forEach(function (item) {
        if (!(Number(item.quantity) > 0)) return;
        var key = Domain.getProductGroupKey(item);
        var totals = liveTotals.get(key) || { quantity: 0 };
        totals.quantity += Number(item.quantity);
        liveTotals.set(key, totals);
      });
    }

    function archiveCatStock(group) {
      var unit = group.latestItem.unit || '件';
      var totals = liveTotals.get(group.groupKey) || { quantity: 0 };
      return archiveLiveStock(totals.quantity, unit);
    }

    pagerEl.classList.remove('is-archive');
    pagerEl.querySelector('.list-pagination-total')?.classList.add('hidden-view');
    if (archiveMode) {
      var esc = Utils.escapeHtml;
      var redeemedGroups = new Map();
      function dateText(date, year) { return date ? (date.slice(0, 4) === year ? date.slice(5) : date) : ''; }
      function redemption(count, unit) { return count ? '核销 ' + Utils.formatQuantity(count, unit) : '核销数量未记录'; }
      function archiveThumb(item, compact) {
        var photo = MP.getItemCoverSrc(item);
        return '<span class="redeemed-thumb">' +
          (photo ? '<img ' + Utils.photoAttributes(photo, item) + ' alt="">' : Utils.getCategoryIcon(item.category)) +
          (compact ? '' : UI.itemPhotoCountBadge(item)) + '</span>';
      }
      function archiveAction(action, item, label, extra) {
        return '<button type="button" data-action="' + action + '" data-id="' + esc(item.id) + '"' + (extra || '') + '>' + label + '</button>';
      }
      function batchDuration(item) {
        return item.discardedCount || Domain.isFullyRevertedStockArchive(item) ? null :
          Utils.calcConsumeDays(item.archivedOpenedDate || item.openedDate, item.finishedDate);
      }
      function recordedEvents(item, includeDiscarded) {
        var events = item.category === 'med' && Array.isArray(item.medicationUsageEvents)
          ? item.medicationUsageEvents.filter(function (event) { return !event.pending; }) : [];
        var quantity = Utils.round2(events.reduce(function (sum, event) { return sum + event.quantity; }, 0));
        return quantity <= archivedItemCount(item) && (includeDiscarded || !item.discardedCount) ? events : [];
      }
      function allSingleUse(batches) {
        return batches.every(function (item) {
          var events = recordedEvents(item);
          return events.length > 0 && events.every(function (event) { return event.mode === 'single'; }) &&
            Utils.round2(events.reduce(function (sum, event) { return sum + event.quantity; }, 0)) === archivedItemCount(item);
        });
      }
      // Event dates (opened / used / redeemed): M月D日, with the year only when it is not this year.
      function eventDate(date) {
        var parts = String(date || '').split('-');
        if (parts.length < 3) return String(date || '');
        var md = Number(parts[1]) + '月' + Number(parts[2]) + '日';
        return parts[0] === Utils.getTodayStr().slice(0, 4) ? md : parts[0] + '年' + md;
      }
      // Footer of a redeemed card: one cat + the same product still in stock (unopened), opened ones as a note.
      // Same product still live: total, opened (a shared-seal pack counts every piece once its box is open), unopened.
      function sameProductStock(groupKey) {
        var quantity = 0, opened = 0;
        st.items.forEach(function (item) {
          if (!(Number(item.quantity) > 0) || Domain.getProductGroupKey(item) !== groupKey) return;
          quantity += Number(item.quantity);
          var open = openedStockCount(item);
          if (Domain.hasSharedSeal(item) && open.count) opened += Number(item.quantity);
          else if (open.count && open.unit === (item.unit || '件')) opened += open.count;
        });
        quantity = Utils.round2(quantity);
        opened = Math.min(Utils.round2(opened), quantity);
        return { quantity: quantity, opened: opened, unopened: Utils.round2(quantity - opened) };
      }
      function redeemedStockFooter(group, rep, unit) {
        var stock = sameProductStock(group.groupKey);
        var has = stock.unopened > 0;
        var copy = (has ? '<strong>同款在库 ' + esc(Utils.formatQuantity(stock.unopened, unit)) + '</strong>' : '<strong>同款暂无在库</strong>') +
          (stock.opened > 0 ? '<small>另有 ' + esc(Utils.formatNumber(stock.opened)) + ' ' + esc(unit) + '开封中</small>' : '');
        return '<div class="redeemed-stock-footer' + (has ? ' has-stock' : ' is-empty') + '">' +
          '<div class="redeemed-stock">' + catFace('stock', stockMood(stock.unopened, unit)) + '<div class="redeemed-stock-copy">' + copy + '</div></div>' +
          '<div class="redeemed-stock-actions">' +
          archiveAction('archive-history', rep, historyIcon, ' class="redeemed-history-btn" aria-label="流水" title="流水"') +
          archiveAction('restock-new', rep, '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>复购入库</span>',
            ' class="redeemed-restock-btn' + (has ? '' : ' is-primary') + '"') +
          '</div></div>';
      }
      function archiveBody(group, batches, total, unit, showSummaryPrice, referenceYear) {
        var days = 0, datedUnits = 0;
        var costs = new Map();
        var firstPrice = Number(batches[0].price);
        var firstCurrency = batches[0].currency || 'CNY';
        var hideBatchUnitPrices = showSummaryPrice && firstPrice > 0 && batches.every(function (item) {
          return Number(item.price) === firstPrice && (item.currency || 'CNY') === firstCurrency && archivedItemCount(item) > 0;
        });
        var rows = batches.map(function (item, index) {
          var count = archivedItemCount(item);
          var reverted = Domain.isFullyRevertedStockArchive(item);
          var duration = batchDuration(item);
          if (duration !== null && count > 0 && (item.category !== 'supplies' || count === 1) &&
              !recordedEvents(item, showSummaryPrice).some(function (event) { return event.mode === 'single'; })) {
            days += duration;
            datedUnits += count;
          }
          if (Number(item.price) > 0 && count > 0) {
            var currency = item.currency || 'CNY';
            var cost = costs.get(currency) || { price: 0, units: 0 };
            cost.price += Number(item.price) * count;
            cost.units += count;
            costs.set(currency, cost);
          }
          var events = recordedEvents(item, showSummaryPrice).filter(function (event) { return event.mode === 'single'; });
          var knownCount = Utils.round2(events.reduce(function (sum, event) { return sum + event.quantity; }, 0));
          // Row 1: #n · 开封日「开封」→ 核销日「核销」· 用时 N天
          var opening = item.archivedOpenedDate || item.openedDate;
          var finishedAt = item.finishedDate;
          var thisYear = Utils.getTodayStr().slice(0, 4);
          var shortYear = [opening, finishedAt].filter(Boolean).some(function (date) { return date.slice(0, 4) !== thisYear; });
          function pairDate(date) {
            var parts = date.split('-');
            return (shortYear ? parts[0].slice(2) + '年' : '') + Number(parts[1]) + '月' + Number(parts[2]) + '日';
          }
          function dated(date, label) { return '<span class="redeemed-when"><b>' + esc(pairDate(date)) + '</b><small>' + label + '</small></span>'; }
          var dates = reverted ? '<span class="redeemed-when"><b>已撤销核销</b></span>' :
            (opening ? dated(opening, item.category === 'med' ? '开始使用' : '开封') + (finishedAt ? '<span class="redeemed-arrow" aria-hidden="true">→</span>' : '') : '') +
            (finishedAt ? dated(finishedAt, '核销') : opening ? '' : '<span class="redeemed-when"><b>核销日期未记录</b></span>');
          var main = '<div class="redeemed-batch-main"><span class="redeemed-batch-id pill pill--s">#' + (batches.length - index) + '</span>' +
            '<span class="redeemed-dates">' + dates + '</span>' +
            (duration !== null && !(events.length && knownCount >= count) ?
              '<span class="redeemed-duration pill pill--m">用时 ' + esc(Utils.formatQuantity(duration, '天')) + '</span>' : '') + '</div>';
          // Row 2: starts with the redeemed quantity, then single-dose dates, discarded part and purchase
          var pack = item.purchasePackaging;
          var redeemedText = count > 0 ? '核销 ' + Utils.formatQuantity(count, unit) +
            (events.length && knownCount < count ? '（使用 ' + Utils.formatQuantity(knownCount, unit) + ' · 其他 ' + Utils.formatQuantity(Utils.round2(count - knownCount), unit) + '）' : '') : '';
          var line = [redeemedText].concat(events.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).map(function (event) {
            return eventDate(event.date) + '使用 ' + Utils.formatQuantity(event.quantity, unit);
          }), [
            item.discardedCount && '含丢弃 ' + Utils.formatQuantity(item.discardedCount, unit),
            pack && UI.purchasePackagingLabel(pack, item.unit).replace('，', ''),
            (pack || !hideBatchUnitPrices) && Utils.formatMoney(pack ? item.price * pack.size * pack.count : item.price, item.currency, pack ? '' : unit),
            item.batchCode
          ]).filter(Boolean).join(' · ');
          // Row 3: shelf dates, always YYYY-MM-DD
          var shelf = [item.prodDate && '生产日期 ' + item.prodDate, item.expDate && '到期日期 ' + item.expDate].filter(Boolean).join(' · ');
          return '<div class="redeemed-batch">' + main +
            (line ? '<div class="redeemed-line">' + esc(line) + '</div>' : '') +
            (shelf ? '<div class="redeemed-line redeemed-shelf">' + esc(shelf) + '</div>' : '') +
            cardOverflowMenu(item, false) + '</div>';
        });
        var fullyReverted = batches.every(Domain.isFullyRevertedStockArchive);
        var cells = [];
        if (total !== null && total > 0 && !fullyReverted) cells.push([Utils.formatNumber(total), unit, '已核销']);
        if (datedUnits) cells.push([String(Math.max(1, Math.round(days / datedUnits))), '天', '均每' + unit + '用时']);
        var mainCost = null;
        costs.forEach(function (cost, currency) { if (!mainCost || cost.units > mainCost.units) mainCost = Object.assign({ currency: currency }, cost); });
        if (mainCost) {
          cells.push([Math.round(mainCost.price / mainCost.units).toLocaleString('en-US'),
            (MP.CURRENCIES[mainCost.currency] || MP.CURRENCIES.CNY).unitWord, '平均每' + unit]);
        }
        var summary = cells.length ? '<div class="redeemed-stats">' + cells.map(function (cell) {
          return '<div class="redeemed-stat"><span class="redeemed-stat-value"><b>' + esc(cell[0]) + '</b><small>' + esc(cell[1]) +
            '</small></span><span class="redeemed-stat-label">' + esc(cell[2]) + '</span></div>';
        }).join('') + '</div>' : '';
        var folded = rows.length > 3 ? '<details class="redeemed-older"><summary>查看更早 ' + (rows.length - 3) + ' 批</summary>' +
          rows.slice(3).join('') + '</details>' : '';
        var rep = group.latestItem;
        var stock = liveTotals.get(group.groupKey)?.quantity || 0;
        return {
          avgDays: datedUnits ? Math.max(1, Math.round(days / datedUnits)) : null,
          fullyReverted: fullyReverted,
          summary: summary,
          batches: '<div class="redeemed-batches">' + rows.slice(0, 3).join('') + folded + '</div>',
          footer: '<div class="archive-footer redeemed-footer">' + archiveLiveStock(stock, unit) +
            archiveAction('archive-history', rep, historyIcon, ' aria-label="流水" title="流水"') +
            archiveAction('restock-new', rep, '复购入库') + '</div>',
          detailFooter: redeemedStockFooter(group, rep, unit)
        };
      }
      function renderRedeemed(group, compact, month) {
        var item = group.latestItem;
        var batches = group.batches.slice().sort(function (a, b) { return String(b.finishedDate || '').localeCompare(String(a.finishedDate || '')); });
        var unit = item.unit || '件';
        var total = archivePieceCount(batches);
        var referenceYear = compact && /^\d{4}-\d{2}$/.test(month) ? month.slice(0, 4) : Utils.getTodayStr().slice(0, 4);
        var content = archiveBody(group, batches, total, unit, !compact, referenceYear);
        var thumbnail = archiveThumb(item, compact);
        if (compact) {
          // 极简 C: one tappable row; tapping opens the 核销记录 sheet with the detailed card
          redeemedGroups.set(group.groupKey, group);
          var rowSpec = Utils.formatInventoryItemSpec(item);
          var usage = [content.avgDays !== null && '用了 ' + Utils.formatQuantity(content.avgDays, '天'),
            content.fullyReverted ? '已撤销核销' : total === null ? '核销件数未明' : total > 0 && '核销 ' + Utils.formatQuantity(total, unit)
          ].filter(Boolean).join(' · ');
          var live = sameProductStock(group.groupKey).unopened;
          var finished = batches[0].finishedDate;
          return '<button type="button" class="redeemed-row" data-redeemed-detail="' + esc(group.groupKey) + '" aria-label="查看核销记录：' + esc(item.name) + '">' +
            '<span class="redeemed-row-photo">' + archiveThumb(item, true) + '</span>' +
            '<span class="redeemed-row-copy">' +
              '<span class="redeemed-row-meta">' + esc([item.brand, (MP.CATEGORIES[item.category] || MP.CATEGORIES.dry).label].filter(Boolean).join(' · ')) + '</span>' +
              '<span class="redeemed-row-name"><span class="redeemed-row-title">' + esc(item.name) + '</span>' + (rowSpec ? '<small>' + esc(rowSpec) + '</small>' : '') + '</span>' +
              (usage ? '<span class="redeemed-row-meta">' + esc(usage) + '</span>' : '') +
            '</span>' +
            '<span class="redeemed-row-side">' +
              (finished && !content.fullyReverted ? '<span class="redeemed-row-date pill pill--m">' + esc(eventDate(finished)) + '</span>' : '') +
              '<span class="redeemed-row-stock' + (live > 0 ? '' : ' is-empty') + '">' + catFace('stock', stockMood(live, unit)) +
                (live > 0 ? '在库 ' + esc(Utils.formatQuantity(live, unit)) : '暂无在库') + '</span>' +
            '</span></button>';
        }
        var spec = Utils.formatInventoryItemSpec(item);
        return '<article class="ios-card archive-card redeemed-card" data-cat="' + esc(item.category) + '"><div class="redeemed-heading">' +
          archiveAction('preview-img', item, thumbnail, ' class="redeemed-photo" aria-label="查看商品图片"') +
          '<div class="redeemed-copy"><div class="redeemed-tags"><span class="redeemed-category pill pill--m">' + esc(MP.CATEGORIES[item.category].label) +
          '</span>' + (item.brand ? '<span class="redeemed-brand">' + esc(item.brand) + '</span>' : '') + detailCardRatings(item) +
          '</div><h3>' + esc(item.name) + (spec ? ' <small>' + esc(spec) + '</small>' : '') + '</h3>' +
          content.summary + '</div></div>' + content.batches + content.detailFooter + '</article>';
      }
      var compact = st.pantryDisplayMode === 'compact';
      listEl.style.gap = compact ? '8px' : '12px';
      var months = new Map();
      var cards = [];
      pagedItems.forEach(function (entry) {
        var group = entry.archive;
        var month = group.batches.every(function (item) { return item.manualFeedArchive; }) ? '手动归档' : latestArchiveDate(group).slice(0, 7);
        var card = renderRedeemed(group, compact, month);
        if (!compact && month !== '手动归档') { cards.push(card); return; }
        if (!months.has(month)) months.set(month, []);
        months.get(month).push(card);
      });
      listEl.innerHTML = cards.join('') + Array.from(months.keys()).sort(function (a, b) {
        return a === '手动归档' ? 1 : b === '手动归档' ? -1 : b.localeCompare(a);
      }).map(function (month) {
        var label = month === '手动归档' ? month : month ? Utils.formatMonthLabel(month) : '核销月份未记录';
        var items = months.get(month);
        return '<section class="redeemed-month"><div class="redeemed-month-head"><h3>' + esc(label) + '</h3><span>' + items.length + ' 款</span></div>' +
          (compact ? '<div class="redeemed-month-card">' + items.join('') + '</div>' : items.join('')) + '</section>';
      }).join('');
      var pagerTotal = pagerEl.querySelector('.list-pagination-total');
      var singlePage = entries.length <= Number(pagerEl.querySelector('select').value);
      pagerEl.classList.add('is-archive');
      pagerTotal.textContent = '共 ' + entries.length + ' 款 · 1 页';
      pagerTotal.classList.toggle('hidden-view', !singlePage);
      UI.renderRedeemedDetail = function (key) {
        var group = redeemedGroups.get(key);
        return group ? renderRedeemed(group, false, '').replace('class="ios-card archive-card redeemed-card"', 'class="ios-card archive-card redeemed-card is-sheet"') : '';
      };
      return;
    }

    function archiveFooter(group, detailed) {
      var item = group.latestItem;
      var totals = liveTotals.get(group.groupKey) || { quantity: 0 };
      return '<div class="archive-footer' + (detailed ? ' cat-stock-footer' : '') + '">' +
        (detailed ? archiveCatStock(group) + '<div class="detail-card-action-buttons">' :
          archiveLiveStock(totals.quantity, item.unit || '件')) +
        '<button type="button" data-action="item-history" data-id="' + Utils.escapeHtml(item.sourceBatchId || item.id) + '">流水</button>' +
        '<button type="button" data-action="restock-new" data-id="' + Utils.escapeHtml(item.id) + '">复购入库</button>' +
        (detailed ? '</div>' : '') + '</div>';
    }

    function archiveBadge(group) {
      return '<span class="detail-card-reminder detail-card-status archive-total">累计 ' +
        Utils.escapeHtml(Utils.formatQuantity(group.totalConsumed, group.latestItem.unit || '件')) + '</span>';
    }
    function renderCompactArchive(grp) {
      var rep = grp.latestItem;
      return (
        '<div class="ios-card archive-card" style="padding:10px 12px;">' +
          '<div data-action="edit" data-id="' + Utils.escapeHtml(rep.id) + '" style="min-width:0;flex:1;cursor:pointer;">' +
            '<div class="archive-row" style="display:flex;align-items:center;gap:5px;min-width:0;">' +
              Utils.getCategoryIcon(rep.category) +
              '<span style="font-size:11px;font-weight:700;color:var(--accent-strong);background:var(--accent-soft);padding:1px 6px;border-radius:6px;flex-shrink:0;">' + Utils.escapeHtml(rep.brand) + '</span>' +
              '<strong style="font-size:13.5px;color:var(--text-main);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + Utils.escapeHtml(rep.name) + '</strong>' +
              archiveBadge(grp) +
            '</div>' +
            '<div style="font-size:11px;color:var(--text-muted);margin-top:3px;">' +
              '共 ' + Utils.formatQuantity(grp.batches.length, '个历史批次') + (Utils.formatInventoryItemSpec(rep) ? (' · 规格 ' + Utils.escapeHtml(Utils.formatInventoryItemSpec(rep))) : '') +
            '</div>' +
          '</div>' +
          archiveFooter(grp) +
        '</div>'
      );
    }


    function renderDetailedArchive(grp) {
      var rep = grp.latestItem;
      var catInfo = MP.CATEGORIES[rep.category] || MP.CATEGORIES.dry;
      var unitStr = Utils.escapeHtml(rep.unit || '件');
      var palHtml = detailCardRatings(rep);
      var coverSrc = MP.getItemCoverSrc(rep);
      var realTag = MP.getItemImages(rep).length
        ? '<span style="position:absolute;bottom:3px;right:3px;background:var(--photo-badge-bg);color:var(--text-on-accent);font-size:11px;font-weight:700;padding:1px 5px;border-radius:6px;">实拍</span>'
        : '';
      var thumbHtml =
        '<button type="button" data-action="preview-img" data-id="' + Utils.escapeHtml(rep.id) + '" aria-label="查看口粮图片" style="position:relative;width:64px;height:64px;padding:0;border:1px solid var(--border-warm);border-radius:14px;overflow:hidden;background:var(--control-bg);flex-shrink:0;cursor:pointer;">' +
          '<img ' + Utils.photoAttributes(coverSrc, rep) + ' alt="' + Utils.escapeHtml(rep.name) + '" style="width:100%;height:100%;object-fit:cover;display:block;">' +
          realTag + UI.itemPhotoCountBadge(rep) +
        '</button>';

      var totalDaysSum = 0;
      var totalUnitsWithDays = 0;

      var batchRowsHtml = grp.batches.map(function (bItem, bIdx) {
        var bUsed = Domain.archiveConsumedQuantity(bItem);
        var packTxt = purchasePackagingText(bItem);
        var priceTxt = bItem.price ? (' · ' + Utils.formatMoney(bItem.price, bItem.currency)) : '';
        var bOpen = bItem.archivedOpenedDate || bItem.openedDate || '';
        var bFin = bItem.finishedDate || '';
        var cDays = bItem.discardedCount || !bUsed ? null : Utils.calcConsumeDays(bOpen, bFin);
        if (cDays !== null && (bItem.category !== 'supplies' || bUsed === 1)) {
          totalDaysSum += cDays;
          totalUnitsWithDays += bUsed;
        }
        var durationBadgeHtml = cDays !== null
          ? '<span style="font-size:11px;font-weight:800;color:var(--accent-strong);background:var(--accent-soft);padding:1px 7px;border-radius:6px;">' + Utils.uiIcon('timer') + '共 ' + Utils.formatQuantity(cDays, '天') + '</span>'
          : '';

        var openFinishLine = '';
        if (bItem.discardedCount && bFin) {
          openFinishLine = '<div style="margin-top:3px;font-size:11.5px;color:var(--text-muted);">核销日期 ' + Utils.escapeHtml(bFin) + ' · 含丢弃 ' + Utils.escapeHtml(Utils.formatQuantity(bItem.discardedCount, bItem.unit || '件')) + '</div>';
        } else if (bOpen && bFin) {
          openFinishLine = '<div style="margin-top:3px;font-size:11.5px;color:var(--text-main);font-weight:600;">' + Utils.uiIcon('lock-open') + '开封日期 ' + Utils.escapeHtml(bOpen) + ' → ' + Utils.uiIcon('circle-check') + '核销日期 ' + Utils.escapeHtml(bFin) + '</div>';
        } else if (bFin) {
          openFinishLine = '<div style="margin-top:3px;font-size:11.5px;color:var(--text-muted);">✓ 核销日期 ' + Utils.escapeHtml(bFin) + '</div>';
        } else if (bOpen) {
          openFinishLine = '<div style="margin-top:3px;font-size:11.5px;color:var(--text-muted);">' + Utils.uiIcon('lock-open') + '开封日期 ' + Utils.escapeHtml(bOpen) + '</div>';
        }

        return (
          '<div class="archive-batch-row" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 44px 8px 10px;border-radius:10px;background:var(--card-bg);border:1px solid var(--border-warm);">' +
            '<div style="min-width:0;flex:1;">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                '<span style="font-size:11px;font-weight:700;color:var(--text-muted);background:var(--status-neutral-bg);padding:1px 6px;border-radius:5px;">批次 #' + (grp.batches.length - bIdx) + '</span>' +
                '<strong style="font-size:12.5px;color:var(--ok);">核销 ' + Utils.escapeHtml(Utils.formatQuantity(bUsed, rep.unit || '件')) + '</strong>' +
                durationBadgeHtml +
                (packTxt ? '<span style="font-size:11px;color:var(--text-muted);">' + packTxt + '</span>' : '') +
                (priceTxt ? '<span style="font-size:11px;color:var(--text-muted);">' + Utils.escapeHtml(priceTxt) + '</span>' : '') +
              '</div>' +
              openFinishLine +
              '<div style="margin-top:2px;font-size:11px;color:var(--text-muted);">' +
                '生产日期 ' + Utils.escapeHtml(Utils.formatListDate(bItem.prodDate, '未填写')) + ' · 到期日期 ' + Utils.escapeHtml(Utils.formatListDate(bItem.expDate, '—')) +
                (bItem.batchCode ? (' · 购入渠道 ' + Utils.escapeHtml(bItem.batchCode)) : '') +
              '</div>' +
            '</div>' +
            cardOverflowMenu(bItem, false) +
          '</div>'
        );
      }).join('');

      var avgTxt = totalUnitsWithDays > 0
        ? (' · ' + Utils.uiIcon('zap') + '均每' + unitStr + ' ' + Utils.formatDays(Math.max(1, Math.round(totalDaysSum / totalUnitsWithDays))).text)
        : '';

      return (
        '<article class="ios-card archive-card" style="padding:15px;">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:11px;">' +
            thumbHtml +
            '<div style="min-width:0;flex:1;">' +
              '<div class="archive-row" style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">' +
                '<div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-bottom:4px;">' +
                  '<span style="background:var(--status-neutral-bg);color:var(--text-main);padding:2px 8px;border-radius:8px;font-size:11px;font-weight:700;">' + Utils.getCategoryIcon(rep.category, 20) + ' ' + catInfo.label + '</span>' +
                  '<span style="background:var(--brand-surface);color:var(--brand-ink);padding:2px 9px;border-radius:8px;font-size:12px;font-weight:700;">' + Utils.escapeHtml(rep.brand) + '</span>' +
                  palHtml +
                '</div>' +
                archiveBadge(grp) +
              '</div>' +
              '<h3 style="margin:0;font-size:15.5px;font-weight:800;color:var(--text-main);line-height:1.35;">' + Utils.escapeHtml(rep.name) + '</h3>' +
              '<div style="margin-top:4px;font-size:12px;color:var(--text-muted);">' +
                (Utils.formatInventoryItemSpec(rep) ? ('规格 ' + Utils.escapeHtml(Utils.formatInventoryItemSpec(rep)) + ' · ') : '') + '共归档 ' + Utils.formatQuantity(grp.batches.length, '个历史批次') + avgTxt +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div style="margin-top:11px;padding:10px;border-radius:12px;background:var(--control-bg);border:1px solid var(--status-neutral-bg);">' +
            '<div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:7px;">' + Utils.uiIcon('package') + '历史批次明细（总计 ' + grp.totalConsumed + ' ' + unitStr + '）</div>' +
            '<div style="display:flex;flex-direction:column;gap:6px;">' + batchRowsHtml + '</div>' +
          '</div>' +
          archiveFooter(grp, true) +
        '</article>'
      );
    }

    UI.renderPantryDetail = function (id) {
      var item = st.items.find(function (candidate) { return candidate.id === id && Number(candidate.quantity) > 0; });
      return item ? renderDetailedItem({ item: item }) : '';
    };

    if (st.pantryDisplayMode === 'compact') {
      listEl.style.gap = '8px';
      var compactRows = pagedItems.map(function (entry) {
        if (entry.archive) return renderCompactArchive(entry.archive);
        var it = entry.item;
        var ev = evaluate(it);
        var catInfo = MP.CATEGORIES[it.category] || MP.CATEGORIES.dry;
        var expiryDays = ev.expDays;
        var expiryLabel = expiryDays === null ? '未填写到期日期' : Utils.formatExpiryShort(expiryDays, false);
        var opened = it.category === 'supplies' ? Boolean(it.isOpened && it.openedDate) : Domain.isStockOpened(it);
        var openDays = ev.openRemaining;
        var openLabel = !opened ? '未开封' : openDays === null ? '未填写开封保鲜期'
          : Utils.formatExpiryShort(openDays, true);
        var showOpening = openDays !== null && (expiryDays === null || openDays < expiryDays);
        var statusDays = showOpening ? openDays : expiryDays;
        var statusLabel = showOpening ? openLabel : expiryLabel;
        if (it.category === 'supplies' && !it.expDate && !showOpening) statusLabel = '';
        var id = Utils.escapeHtml(it.id);
        var unit = it.unit || '件';
        var compactStock = detailedOpenStock(it, unit);
        var compactOpened = opened ? Math.max(1, compactStock.openCount) : 0;
        var compactUsed = Number(it.eatenCount) || 0;
        var stockText = '在库 ' + Utils.formatQuantity(Number(it.quantity) || 0, unit) +
          ' · 开封 ' + Utils.formatNumber(compactOpened) +
          (compactUsed > 0 ? ' · ' + (it.discardedCount ? '核销 ' : '已用 ') + Utils.formatNumber(compactUsed) : '');
        var displaySpec = Utils.formatInventoryItemSpec(it);
        var daysTone = Utils.formatDays(statusDays).tone;
        var tone = daysTone === 'unknown' ? 'unknown' : ['expired', 'urgent'].includes(daysTone) ? 'danger'
          : daysTone === 'warning' ? 'warning' : 'ok';
        var thumb = '<img ' + Utils.photoAttributes(MP.getItemCoverSrc(it), it) + ' alt="">';
        var remainingPercent = showOpening ? openedRemainingPercentage(it, openDays) : shelfRemainingPercentage(it, expiryDays);
        var percent = remainingPercent === null ? null : 100 - remainingPercent;
        var action = catInfo.group === 'supplies' ? 'consume-one' : 'log-feed';
        var actionLabel = catInfo.group === 'supplies' ? '记用完' : catInfo.group === 'med' ? '记用药' : '记喂食';
        return '<div class="compact-stock-card compact-tone--' + tone + '"' + tierAttr(statusDays, showOpening) + ' data-id="' + id + '">' +
          ((catInfo.group !== 'supplies' || opened) ? '<button type="button" class="compact-swipe-action" data-action="' + action +
            '" data-id="' + id + '" tabindex="-1" aria-hidden="true" inert>' + Utils.uiIcon('paw-print', 20) + '<span>' + actionLabel + '</span></button>' : '') +
          '<button type="button" class="compact-row-main" data-compact-detail="' + id + '" aria-label="查看批次详情：' +
            Utils.escapeHtml([it.brand, catInfo.label, it.name, displaySpec, statusLabel, stockText].filter(Boolean).join('，') +
              (catInfo.group !== 'supplies' || opened ? '。左滑或按左方向键显示' + actionLabel : '')) + '">' +
            '<span class="compact-thumb">' + thumb + '</span><span class="compact-summary">' +
              '<span class="compact-summary-top"><span class="compact-summary-brand">' + Utils.escapeHtml([it.brand, catInfo.label].filter(Boolean).join(' · ')) +
                '</span>' + (statusLabel ? '<span class="compact-summary-status">' + Utils.escapeHtml(statusLabel) + '</span>' : '') + '</span>' +
              '<span class="compact-summary-title"><span class="compact-summary-name">' + Utils.escapeHtml(it.name) + '</span>' +
                (displaySpec ? '<span class="compact-summary-spec">' + Utils.escapeHtml(displaySpec) + '</span>' : '') + '</span>' +
              '<span class="compact-summary-stock">' + Utils.escapeHtml(stockText) + '</span>' +
              '<span class="compact-summary-progress' + (percent === null ? ' is-empty' : '') + '">' +
                (percent === null ? '' : '<span style="width:' + percent + '%"></span>') + '</span></span></button></div>';
      }).join('');
      listEl.innerHTML = '<div class="compact-list">' + compactRows + '</div>';
      if (UI.maybeShowCompactSwipeHint) UI.maybeShowCompactSwipeHint();
      return;
    }

    // Detailed Product Card Mode (Enhanced with Group Styling, Per-100g Price, Last-Fed Tag & History Button)
    listEl.style.gap = supplyMode ? '8px' : '12px';
    function renderDetailedItem(entry) {
      if (entry.archive) return renderDetailedArchive(entry.archive);
      var it = entry.item;
      var productQuantity = productTotals.get(Domain.getProductGroupKey(it)) || 0;
      if (it.category === 'supplies') {
        return renderSupplyInventoryCard(supplyBatchEstimate(it), historyIcon, productQuantity);
      }
      var ev = evaluate(it);
      var catInfo = MP.CATEGORIES[it.category] || MP.CATEGORIES.dry;
      var unit = it.unit || '件';
      var stock = detailedOpenStock(it, unit);

      var subtypeLabel = it.subtype || '';
      if (subtypeLabel.includes(catInfo.label)) {
        subtypeLabel = subtypeLabel.split(catInfo.label).join('')
          .replace(/^[\s·・\/、_-]+|[\s·・\/、_-]+$/g, '');
      }

      var palHtml = detailCardRatings(it);
      var lastFedHtml = buildLastFedTagHtml(it);


      var qtyNum = Number(it.quantity) || 0;
      var unitStr = Utils.escapeHtml(unit);
      var stockHtml = '<span class="detail-card-stock-text">' + Utils.escapeHtml(stock.openText) + '</span>';
      var openedProgress = stock.opened ? detailedOpenedProgress(it, ev.openRemaining) : '';
      // Whichever shelf comes due first is the primary box; the other one turns grey.
      var openFirst = stock.opened && Number.isFinite(ev.openRemaining) &&
        (!Number.isFinite(ev.expDays) || ev.openRemaining <= ev.expDays);
      var shelfRole = openFirst ? 'secondary' : 'primary';
      var openRole = openFirst ? 'primary' : 'secondary';
      var openedBannerHtml = stock.opened
        ? '<div class="detail-card-open-stock detail-card-open-stock--' + Utils.formatDays(ev.openRemaining).tone + ' is-' + openRole + '"' + tierAttr(ev.openRemaining, true) + '>' +
          '<div class="detail-card-open-summary">' +
            '<div>' + stockHtml + '</div>' +
            (stock.dates.length ? '<span class="detail-card-open-date">开封日期 ' + Utils.escapeHtml(stock.dates.join(' · ')) + '</span>' : '') +
          '</div>' + openedProgress + '</div>'
        : '';
      if (stock.opened && ['can', 'treat'].includes(it.category) && it.flavors && !Domain.hasSharedSeal(it)) {
        openedBannerHtml = detailedFlavorOpenStock(it, unit, ev, openRole) || openedBannerHtml;
      }

      var displaySpec = Utils.formatInventoryItemSpec(it);
      var priceLine = packagedPriceText(it, unit);
      var price = Utils.formatMoney(it.price, it.currency, unit);
      if (!priceLine && price) {
        var per100 = catInfo.group === 'food' && !it.flavors ? Utils.formatPer100gPrice(it.price, it.currency, it.unit_net_weight_g) : '';
        priceLine = Utils.escapeHtml(price) + (per100 ? '（' + per100 + '）' : '');
      }
      var locationParts = [];
      if (it.location) locationParts.push(Utils.iconLabel('map-pin', it.location));
      if (it.batchCode) locationParts.push('购入渠道 ' + Utils.escapeHtml(it.batchCode));
      if (it.purchasePackaging) locationParts.push(purchasePackagingText(it));

      var datePanel = renderDetailedDatePanel(it, ev, stock.opened, shelfRole);

      var coverSrc = MP.getItemCoverSrc(it);
      var thumbHtml =
        '<button type="button" data-action="preview-img" data-id="' + Utils.escapeHtml(it.id) + '" aria-label="查看口粮图片" class="detail-card-photo">' +
          '<img ' + Utils.photoAttributes(coverSrc, it) + ' alt="' + Utils.escapeHtml(it.name) + '" style="width:100%;height:100%;object-fit:cover;display:block;">' +
          lastFedHtml + UI.itemPhotoCountBadge(it) +
        '</button>';

      var feedBtnLabel = catInfo.group === 'supplies' ? '记用完' : catInfo.group === 'med' ? '记用药' : '记喂食';
      var primaryAction = catInfo.group === 'supplies' ? 'consume-one' : 'log-feed';

      return (
        '<article class="ios-card p-4 detail-card">' + cardOverflowMenu(it) +
          '<div class="detail-card-top">' +
            '<div class="detail-card-image-column">' + thumbHtml + '</div>' +
            '<div class="detail-card-information">' +
              '<div class="detail-card-heading">' +
                '<div class="detail-card-tags">' +
                  '<span class="detail-card-identity">' +
                    '<span class="detail-card-category">' + Utils.getCategoryIcon(it.category, 20) + '<span>' + catInfo.label + (subtypeLabel ? ' · ' + Utils.escapeHtml(subtypeLabel) : '') + '</span></span>' +
                    '<span class="detail-card-brand" title="' + Utils.escapeHtml(it.brand) + '">' + Utils.escapeHtml(it.brand) + '</span>' +
                  '</span>' +
                  palHtml +
                '</div>' +
              '</div>' +
              '<h3 class="detail-card-product-title" title="' + Utils.escapeHtml([it.name, displaySpec].filter(Boolean).join(' ')) + '">' +
                '<span class="detail-card-product-name">' + Utils.escapeHtml(it.name) + '</span>' +
                (displaySpec ? '<span class="product-title-spec">' + Utils.escapeHtml(displaySpec) + '</span>' : '') + '</h3>' +
              (priceLine ? '<div class="detail-card-line detail-card-price">' + priceLine + '</div>' : '') +
              (locationParts.length ? '<div class="detail-card-line detail-card-location" title="' +
                Utils.escapeHtml([it.location, it.batchCode && '购入渠道 ' + it.batchCode, it.purchasePackaging && UI.purchasePackagingLabel(it.purchasePackaging, unit)].filter(Boolean).join(' · ')) +
                '">' + locationParts.join(' · ') + '</div>' : '') +
            '</div>' +
          '</div>' +

          datePanel +

          openedBannerHtml +
          (it.flavors && !['can', 'treat'].includes(it.category) ? '<div class="flavor-stock"><strong>剩余：</strong>' + UI.flavorStockText(it, false, true) + '</div>' : '') +
          (it.notes ? '<div class="detail-card-note">' + Utils.iconLabel('message-circle', it.notes) + '</div>' : '') +

          '<div class="detail-card-footer">' +
            '<div class="detail-card-actions cat-stock-footer">' +
              catStockBar(qtyNum, unit, openedStockCount(it), usedStockCount(it), productQuantity) +
              '<div class="detail-card-action-buttons">' +
                '<button type="button" data-action="item-history" data-id="' + Utils.escapeHtml(it.id) + '" aria-label="历史记录" title="历史记录" class="detail-card-history-btn">' + historyIcon + '</button>' +
                '<button type="button" data-action="' + primaryAction + '" data-id="' + Utils.escapeHtml(it.id) + '" class="btn-feed inventory-primary-action">' + UI.feedButtonContent(feedBtnLabel) + '</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</article>'
      );
    }
    listEl.innerHTML = pagedItems.map(renderDetailedItem).join('');
  });
})(typeof window !== 'undefined' ? window : globalThis);
