/* Meow Pantry Feeding Analytics Engine (Food vs Supplement vs Medicine Separation + Drill-Down Filters) */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var Stats = MP.Stats = {};
  var timelineExpanded = false;
  var selectedEffect = '';
  var careResizeObserver = null;
  var careFontsObserved = false;

  Stats.syncFeedingRankExpandability = function () {
    var box = document.getElementById('recent30PrefBox');
    if (!box) return;
    box.querySelectorAll('.feeding-rank-detail').forEach(function (row) {
      if (!row.getBoundingClientRect().width) return;
      var expandable = Array.from(row.querySelectorAll('.feeding-rank-brand, .feeding-rank-name'))
        .some(function (text) { return text.scrollWidth > text.clientWidth; });
      if (expandable === (row.tagName === 'DETAILS')) return;
      var heading = row.firstElementChild;
      var replacement = document.createElement(expandable ? 'details' : 'div');
      var replacementHeading = document.createElement(expandable ? 'summary' : 'div');
      replacement.className = row.className;
      if (!expandable) replacementHeading.className = 'feeding-rank-static';
      while (heading.firstChild) replacementHeading.appendChild(heading.firstChild);
      var full = row.querySelector('.feeding-rank-full');
      full.hidden = !expandable;
      replacement.appendChild(replacementHeading);
      replacement.appendChild(full);
      row.replaceWith(replacement);
    });
  };

  function syncRecentExpandability() {
    Stats.syncCareExpandability();
    Stats.syncFeedingRankExpandability();
  }

  Stats.syncCareExpandability = function () {
    var box = document.getElementById('recent30CareBox');
    if (!box) return;
    box.querySelectorAll('[data-care-entries]').forEach(function (row) {
      var main = row.querySelector('.feeding-care-main');
      var available = main.getBoundingClientRect().width;
      if (!available) return;
      var measure = row.querySelector('.feeding-care-measure');
      var measureText = measure.querySelector('.feeding-care-measure-text');
      var entries = Array.from(measure.querySelectorAll('[data-care-count]')).map(function (entry) {
        return { name: entry.textContent, count: entry.getAttribute('data-care-count') };
      });
      var labels = entries.map(function (entry) {
        return entry.name + (entries.length > 1 ? ' ' + entry.count : '');
      });
      function fits(text) {
        measureText.textContent = text;
        return measureText.getBoundingClientRect().width <= available;
      }
      var expandable = !fits(labels.join(' · '));
      var shown = labels.length;
      var abbreviatedFirst = false;
      if (expandable && labels.length > 1) {
        shown = 1;
        for (var i = 1; i < labels.length; i++) {
          var suffix = ' · 另' + Utils.formatQuantity(labels.length - i, '项');
          if (fits(labels.slice(0, i).join(' · ') + suffix)) shown = i;
        }
        abbreviatedFirst = !fits(labels[0] + ' · 另' + Utils.formatQuantity(labels.length - 1, '项'));
      }
      row.querySelector('.feeding-care-preview-name').textContent =
        abbreviatedFirst ? entries[0].name : labels.slice(0, shown).join(' · ');
      row.querySelector('.feeding-care-preview-rest').textContent = abbreviatedFirst ? ' ' + entries[0].count : '';
      row.querySelector('.feeding-care-extra').textContent =
        shown < labels.length ? ' · 另' + Utils.formatQuantity(labels.length - shown, '项') : '';
      if (expandable === (row.tagName === 'DETAILS')) return;
      var heading = row.querySelector('.feeding-care-heading');
      var replacement = document.createElement(expandable ? 'details' : 'div');
      var replacementHeading = document.createElement(expandable ? 'summary' : 'div');
      replacement.className = row.className;
      replacement.classList.toggle('is-static', !expandable);
      replacement.setAttribute('data-care-entries', '');
      replacementHeading.className = heading.className;
      while (heading.firstChild) replacementHeading.appendChild(heading.firstChild);
      replacement.appendChild(replacementHeading);
      row.replaceWith(replacement);
    });
  };

  function displayEntries(item) {
    return Domain.stockExpiryEntries(item);
  }

  function displayName(entry) {
    return entry.item.name + (entry.flavor && entry.item.flavors.length > 1 ? ' · ' + entry.flavor.name : '');
  }

  function missingWetRemainder(items, today) {
    return items.find(function (item) {
      if (item.category !== 'can' || item.isSample || !(Number(item.quantity) > 0) ||
          !MP.Forecast.unitGrams(item) || Utils.diffDaysFromToday(item.expDate, today) < 0) return false;
      var shared = Domain.hasSharedSeal(item);
      if (shared && item.isOpened && Utils.openShelfDaysRemaining(item.openedDate, item.openDaysLimit, today) < 0) return false;
      function missingFraction(fraction) { return !(fraction > 0 && fraction < 1); }
      if (!item.flavors || !item.flavors.length) {
        return item.isOpened && Utils.openShelfDaysRemaining(item.openedDate, item.openDaysLimit, today) >= 0 &&
          missingFraction(item.openRemainFraction);
      }
      var openedFlavors = item.flavors.filter(function (flavor) { return flavor.quantity > 0 && flavor.openedDate; });
      if (item.isOpened && !openedFlavors.length) return true;
      return openedFlavors.some(function (flavor) {
        return (shared || Utils.openShelfDaysRemaining(flavor.openedDate, item.openDaysLimit, today) >= 0) &&
          missingFraction(flavor.openRemainFraction);
      });
    });
  }

  Stats.toggleTimeline = function () {
    timelineExpanded = !timelineExpanded;
    Stats.renderStatsView();
  };

  function addUnitQuantity(totals, unit, quantity) {
    if (quantity > 0) totals[unit] = Utils.round2((totals[unit] || 0) + quantity);
  }

  function formatUnitQuantities(totals) {
    return Object.keys(totals).map(function (unit) {
      return Utils.formatQuantity(totals[unit], unit);
    }).join(' · ');
  }

  var effectColors = {
    '日常营养': ['#F0DCC5', '#B4855B'], '肠胃': ['#DCE8CE', '#78935E'],
    '美毛': ['#F5E5B8', '#B79548'], '洁齿': ['#D5E7EF', '#6794A9'],
    '泌尿': ['#DFE5F3', '#7D91B8'], '体重管理': ['#EADDF0', '#9D80B0'],
    '排毛': ['#DAEBD7', '#6F9273'], '补水': ['#D8E9F2', '#668FA5'],
    '清新口气': ['#D7ECE2', '#5F927F'],
    '体内驱虫': ['#EADDF0', '#9D80B0'], '体外驱虫': ['#EADDF0', '#9D80B0']
  };
  var effectPalette = ['日常营养', '肠胃', '美毛', '洁齿', '泌尿', '体重管理', '排毛', '补水', '清新口气']
    .map(function (tag) { return effectColors[tag]; });
  var effectOrder = ['日常营养', '排毛', '美毛', '补水', '泌尿', '清新口气', '体内驱虫', '体外驱虫'];
  var effectListObserver = null;

  Stats.syncEffectListHint = function () {
    var list = document.getElementById('effectReserveList');
    var hint = document.getElementById('effectReserveScrollHint');
    hint.hidden = list.hidden || list.children.length <= 5;
    hint.classList.toggle('is-at-end', !hint.hidden && list.clientHeight > 0 &&
      list.scrollTop >= list.scrollHeight - list.clientHeight - 1);
  };

  function sizeEffectList() {
    var list = document.getElementById('effectReserveList');
    var rows = list.querySelectorAll('.effect-product');
    if (list.hidden || rows.length <= 5) { list.style.maxHeight = ''; Stats.syncEffectListHint(); return; }
    var first = rows[0].getBoundingClientRect();
    var fifth = rows[4].getBoundingClientRect();
    if (!first.height || !fifth.height) { Stats.syncEffectListHint(); return; }
    var style = global.getComputedStyle(list);
    var height = fifth.bottom - first.top + parseFloat(style.paddingTop);
    list.style.maxHeight = height + 'px';
    Stats.syncEffectListHint();
  }

  global.addEventListener('resize', sizeEffectList);

  function effectColor(tag) {
    if (Object.hasOwn(effectColors, tag)) return effectColors[tag];
    var hash = 0;
    for (var i = 0; i < tag.length; i++) hash = (Math.imul(hash, 31) + tag.charCodeAt(i)) >>> 0;
    return effectPalette[hash % effectPalette.length];
  }

  function effectStockQuantity(item) {
    var quantity = Number(item.quantity);
    var opened = item.flavors && item.flavors.length
      ? item.flavors.filter(function (flavor) { return Number(flavor.quantity) > 0 && flavor.openedDate; })
      : item.isOpened ? [item] : [];
    var unknown = Boolean(item.isOpened && item.flavors && item.flavors.length && !opened.length);
    opened.forEach(function (entry) {
      var fraction = Number(entry.openRemainFraction);
      if (fraction > 0 && fraction < 1) quantity -= 1 - fraction;
      else unknown = true;
    });
    return { quantity: Math.max(0, quantity), unknown: unknown };
  }

  Stats.effectReserve = function (items) {
    var products = new Map();
    items.forEach(function (item) {
      if (!(Number(item.quantity) > 0)) return;
      var key = Domain.getProductGroupKey(item);
      var product = products.get(key);
      if (!product) {
        product = { item: item, tags: new Set(), units: Object.create(null), unknown: false };
        products.set(key, product);
      }
      (item.effectTags || []).forEach(function (tag) {
        if (typeof tag === 'string' && tag.trim()) product.tags.add(tag.trim());
      });
      var stock = effectStockQuantity(item);
      var unit = item.unit || '件';
      product.units[unit] = (product.units[unit] || 0) + stock.quantity;
      product.unknown = product.unknown || stock.unknown;
    });
    var effects = new Map();
    products.forEach(function (product) {
      product.tags.forEach(function (tag) {
        if (!effects.has(tag)) effects.set(tag, []);
        effects.get(tag).push(product);
      });
    });
    return effects;
  };

  Stats.toggleEffect = function (tag) {
    selectedEffect = selectedEffect === tag ? '' : tag;
    renderEffectReserve(MP.state.items);
    document.getElementById('effectReserveList').scrollTop = 0;
    Stats.syncEffectListHint();
    Array.from(document.querySelectorAll('#effectReserveGrid [data-effect-reserve]')).find(function (button) {
      return button.dataset.effectReserve === tag;
    })?.focus();
  };

  function renderEffectReserve(items) {
    var effects = Stats.effectReserve(items);
    if (!effects.has(selectedEffect)) selectedEffect = '';
    document.getElementById('effectReserveCount').textContent = Utils.formatQuantity(effects.size, '种功效');
    var grid = document.getElementById('effectReserveGrid');
    var orderedEffects = Array.from(effects).sort(function (a, b) {
      var aRank = effectOrder.indexOf(a[0]), bRank = effectOrder.indexOf(b[0]);
      if (aRank < 0) aRank = effectOrder.length;
      if (bRank < 0) bRank = effectOrder.length;
      return aRank - bRank || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    });
    grid.innerHTML = orderedEffects.map(function (entry) {
      var tag = entry[0], count = entry[1].length, colors = effectColor(tag);
      return '<button type="button" class="effect-reserve-choice" data-effect-reserve="' + Utils.escapeHtml(tag) +
        '" aria-expanded="' + String(tag === selectedEffect) + '" aria-controls="effectReserveList" style="--effect-soft:' +
        colors[0] + ';--effect-strong:' + colors[1] + '">' +
        '<span class="effect-paw"><svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">' +
        '<ellipse cx="5.5" cy="12" rx="3.5" ry="4.3"/><ellipse cx="12" cy="5.8" rx="3.5" ry="4.3"/>' +
        '<ellipse cx="20" cy="5.8" rx="3.5" ry="4.3"/><ellipse cx="26.5" cy="12" rx="3.5" ry="4.3"/>' +
        '<path d="M5.2 23.1C5.2 18.4 10.1 14.1 16 14.1s10.8 4.3 10.8 9c0 3.8-3.1 5.3-5.8 4.5-2-.6-3.2-1.1-5-1.1s-3 .5-5 1.1c-2.7.8-5.8-.7-5.8-4.5Z"/></svg>' +
        '<span class="effect-paw-count">' + Utils.formatNumber(count) + '</span></span><span class="effect-name">' +
        Utils.escapeHtml(tag) + '</span></button>';
    }).join('');
    var list = document.getElementById('effectReserveList');
    if (effectListObserver) effectListObserver.disconnect();
    list.hidden = !selectedEffect;
    list.style.maxHeight = '';
    if (!selectedEffect) { list.innerHTML = ''; Stats.syncEffectListHint(); return; }
    list.style.setProperty('--effect-strong', effectColor(selectedEffect)[1]);
    list.innerHTML = effects.get(selectedEffect).map(function (product) {
      var item = product.item;
      return '<button type="button" class="effect-product" data-effect-product="' + Utils.escapeHtml(item.id) + '">' +
        '<span class="effect-product-name">' + (item.brand ? '<span>' + Utils.escapeHtml(item.brand) + '</span> ' : '') +
        '<strong>' + Utils.escapeHtml(item.name) + '</strong>' +
        (product.unknown ? ' <small>开封余量未记录，按整件估算</small>' : '') + '</span>' +
        '<span class="effect-product-quantity">' + Utils.escapeHtml(formatUnitQuantities(product.units)) + '</span>' +
        Utils.uiIcon('chevron-right', 16) + '</button>';
    }).join('');
    sizeEffectList();
    if (global.ResizeObserver) {
      if (!effectListObserver) effectListObserver = new global.ResizeObserver(sizeEffectList);
      effectListObserver.observe(list);
      Array.from(list.querySelectorAll('.effect-product')).slice(0, 5).forEach(function (row) {
        effectListObserver.observe(row);
      });
    }
  }

  Stats.aggregateUniqueProducts = function (items) {
    var map = {};
    var list = [];
    Domain.archiveStatisticsItems(items || MP.state.items).forEach(function (it) {
      var key = Domain.getProductGroupKey(it);
      var palatability = MP.getItemPalatability(it);
      if (palatability === 'mixed') palatability = '';
      var q = Number(it.quantity) || 0;
      var eaten = q <= 0 ? (Number(it.consumedCount) || Number(it.lastQuantity) || 0) : 0;
      if (!map[key]) {
        map[key] = {
          key: key,
          rep: it,
          category: it.category || 'dry',
          group: MP.getCategoryGroup(it.category),
          brand: (it.brand || '未命名品牌').trim(),
          name: (it.name || '未命名').trim(),
          spec: Utils.formatItemSpec(it),
          unit: it.unit || '件',
          palatability: palatability,
          inStockQty: 0,
          eatenQty: 0,
          discardedCount: 0,
          batchCount: 0,
          totalDays: 0,
          daysUnits: 0
        };
        list.push(map[key]);
      }
      var entry = map[key];
      if (Domain.representsStockBatch(it)) {
        entry.batchCount += 1;
      }
      entry.inStockQty = Utils.round2(entry.inStockQty + q);
      entry.eatenQty = Utils.round2(entry.eatenQty + eaten);
      if (Domain.representsStockBatch(it)) entry.discardedCount += Number(it.discardedCount) || 0;
      if (palatability) entry.palatability = palatability;
      if (MP.getItemImages(it).length && !MP.getItemImages(entry.rep).length) entry.rep = it;
      if (q <= 0) {
        var cDays = it.discardedCount ? null : Utils.calcConsumeDays(it.archivedOpenedDate || it.openedDate, it.finishedDate);
        if (cDays !== null && eaten > 0) {
          entry.totalDays += cDays;
          entry.daysUnits += eaten;
        }
      }
    });
    return list;
  };

  Stats.ratingRecords = function (items, includeIndependentArchives) {
    var batches = new Map();
    var originals = new Map(items.filter(function (item) { return !item.sourceBatchId; })
      .map(function (item) { return [item.id, item]; }));
    items.forEach(function (item) {
      if (MP.getCategoryGroup(item.category) === 'supplies') return;
      var original = originals.get(item.sourceBatchId);
      if (original && (!includeIndependentArchives || Domain.canFoldStockArchive(item, original))) return;
      var key = Domain.getProductGroupKey(item);
      var group = batches.get(key) || [];
      group.push(item);
      batches.set(key, group);
    });
    var records = [];
    batches.forEach(function (group) {
      group.forEach(function (item, index) {
        var flavors = item.flavors && item.flavors.length ? item.flavors : [null];
        flavors.forEach(function (flavor) {
          var rating = flavor ? flavor.palatability : item.palatability;
          var badge = MP.getPalatabilityBadgeInfo({ category: item.category, palatability: rating });
          if (!badge) return;
          records.push({
            rep: item, flavor: flavor, palatability: rating, badge: badge,
            group: MP.getCategoryGroup(item.category), category: item.category,
            brand: (item.brand || '未命名品牌').trim(), name: (item.name || '未命名').trim(),
            spec: Utils.formatItemSpec(item), unit: item.unit || '件',
            inStockQty: flavor ? Number(flavor.quantity) || 0 : Number(item.quantity) || 0,
            eatenQty: Number(item.quantity) > 0 ? Number(item.eatenCount) || 0 : Number(item.consumedCount) || Number(item.lastQuantity) || 0,
            batchLabel: group.length > 1 ? '批次 ' + (index + 1) + (item.batchCode ? ' · 购入渠道 ' + item.batchCode : item.expDate ? ' · 到期日期 ' + item.expDate : '') : ''
          });
        });
      });
    });
    return records;
  };

  // Pure calculation helper (testable in Node without DOM) for verifying Food vs Supp vs Med separation!
  Stats.computeOverviewMetrics = function (items, logs) {
    var groupTotals = {
      food: { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 },
      supp: { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 },
      med:  { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 },
      supplies: { batches: 0, cny: 0, jpy: 0, eatenBatches: 0 }
    };
    var catStats = {};
    Object.keys(MP.CATEGORIES).forEach(function (k) {
      catStats[k] = {
        group: MP.CATEGORIES[k].group,
        skus: 0,
        stockByUnit: Object.create(null),
        eatenByUnit: Object.create(null),
        durationByUnit: Object.create(null)
      };
    });

    Domain.archiveStatisticsItems(items).forEach(function (it) {
      var q = Number(it.quantity) || 0;
      var ck = catStats[it.category] ? it.category : 'dry';
      var grp = MP.getCategoryGroup(ck);
      var category = catStats[ck];
      var unit = it.unit || '件';
      if (q > 0) {
        groupTotals[grp].batches += 1;
        if (it.price) {
          if (it.currency === 'JPY') groupTotals[grp].jpy += q * Number(it.price);
          else groupTotals[grp].cny += q * Number(it.price);
        }
        category.skus += 1;
        addUnitQuantity(category.stockByUnit, unit, q);
      } else {
        var used = Domain.archiveConsumedQuantity(it);
        if (!used) return;
        groupTotals[grp].eatenBatches += 1;
        addUnitQuantity(category.eatenByUnit, unit, used);
        var cd = it.discardedCount ? null : Utils.calcConsumeDays(it.archivedOpenedDate || it.openedDate, it.finishedDate);
        if (cd !== null) {
          var duration = category.durationByUnit[unit] || (category.durationByUnit[unit] = { days: 0, quantity: 0 });
          duration.days += cd;
          duration.quantity += used;
        }
      }
    });

    var today = Utils.getTodayStr();
    var cutoffStr = Utils.shiftDaysFromDate(today, -29);
    var foodToday = Utils.getLocalTodayStr();
    var foodCutoff = Utils.shiftDaysFromDate(foodToday, -29);
    var recentLogs = (logs || []).filter(function (lg) {
      if (MP.isFoodCategory(lg.category) && !Domain.getCareType(lg)) return lg.date >= foodCutoff && lg.date <= foodToday;
      return lg.date >= cutoffStr && lg.date <= today;
    });
    var nursingLogs = recentLogs.filter(function (log) { return Domain.getCareType(log) === 'nursing'; });
    var foodLogs = recentLogs.filter(function (log) {
      return MP.getCategoryGroup(log.category) === 'food' && !Domain.getCareType(log);
    });
    var suppLogs = recentLogs.filter(function (log) {
      return MP.getCategoryGroup(log.category) === 'supp' && Domain.getCareType(log) !== 'nursing';
    });
    var medLogs = recentLogs.filter(function (log) {
      return MP.getCategoryGroup(log.category) !== 'supp' && Domain.getCareType(log) === 'medication';
    });

    return {
      groupTotals: groupTotals,
      catStats: catStats,
      recent30: {
        all: recentLogs,
        food: foodLogs,
        supp: suppLogs,
        med: medLogs,
        nursing: nursingLogs
      }
    };
  };

  Stats.missingWeightNotice = function (ids, compact) {
    if (!ids.length) return '';
    return '<span>' + (compact ? '' : '有 ') + Utils.formatQuantity(ids.length, '批') + '湿粮未填净含量，未计入预测</span>' +
      '<button type="button" data-forecast-action="weight" data-batch-id="' + Utils.escapeHtml(ids[0]) + '">去补填</button>';
  };

  function forecastTone(days) {
    var tone = Utils.formatDays(days).tone;
    return { expired: 'urgent', urgent: 'urgent', warning: 'low', fresh: 'enough', unknown: 'unknown' }[tone];
  }

  function packageStatusActions(category, items) {
    var units = Domain.summarizeStockQuantity(items).units;
    var statuses = Domain.summarizeStockDetailStatuses(items);
    var opened = Object.values(units).reduce(function (sum, row) { return sum + row.opened; }, 0);
    var expiring = Object.values(statuses).reduce(function (sum, row) { return sum + row.expiring; }, 0);
    var actions = [];
    if (expiring) actions.push('<button type="button" data-jump-cat="' + category + '" data-package-status="expiring">临期 ' +
      Utils.formatNumber(expiring) + '</button>');
    if (opened) actions.push('<button type="button" data-jump-cat="' + category + '" data-package-status="opened">开封 ' +
      Utils.formatNumber(opened) + '</button>');
    return actions.length ? '<div class="forecast-package-status">' + actions.join(' · ') + '</div>' : '';
  }

  function treatWeightSummary(items) {
    var grams = 0;
    var known = 0;
    var missing = 0;
    items.forEach(function (item) {
      if (item.category !== 'treat' || !(item.quantity > 0)) return;
      var weight = MP.Forecast.unitGrams(item);
      if (!weight) { missing++; return; }
      var opened = item.flavors?.length ? item.flavors.filter(function (flavor) {
        return flavor.quantity > 0 && flavor.openedDate;
      }) : item.isOpened ? [item] : [];
      var used = opened.reduce(function (sum, entry) {
        var fraction = entry.openRemainFraction;
        return sum + (fraction > 0 && fraction < 1 ? 1 - fraction : 0);
      }, 0);
      grams += Math.max(0, item.quantity - used) * weight;
      known++;
    });
    if (!known) return missing ? '未填克重' : '';
    return '共 ' + Utils.formatQuantity(Math.round(grams), '克') + (missing ? ' · 部分未填克重' : '');
  }

  Stats.renderStatsView = function () {
    var st = MP.state;
    var preview = MP.Storage.getPreviewSources();
    var view = document.getElementById('viewStats');
    var unavailable = document.getElementById('statsPreviewUnavailable');
    if (!unavailable) {
      unavailable = document.createElement('p');
      unavailable.id = 'statsPreviewUnavailable';
      unavailable.className = 'ios-card hidden-view';
      unavailable.textContent = '数据来源不一致或无法核对，统计和分析暂不可用。';
      view.querySelector('.feeding-tabs').after(unavailable);
    }
    var blocked = Boolean(preview && preview.mixed);
    unavailable.classList.toggle('hidden-view', !blocked);
    if (blocked) {
      ['statsSubViewStock', 'statsSubViewPal', 'statsSubViewBrand'].forEach(function (id) {
        document.getElementById(id).classList.add('hidden-view');
      });
      return;
    }
    var subTab = st.statsSubTab || 'stock';
    var subBtns = document.querySelectorAll('#statsSubTabSwitch [data-stats-subtab]');
    for (var sIdx = 0; sIdx < subBtns.length; sIdx++) {
      var sk = subBtns[sIdx].getAttribute('data-stats-subtab');
      var active = (sk === subTab);
      subBtns[sIdx].classList.toggle('active', active);
      subBtns[sIdx].setAttribute('aria-pressed', String(active));
    }
    var svStock = document.getElementById('statsSubViewStock');
    var svPal = document.getElementById('statsSubViewPal');
    var svBrand = document.getElementById('statsSubViewBrand');
    if (svStock) svStock.classList.toggle('hidden-view', subTab !== 'stock');
    if (svPal) svPal.classList.toggle('hidden-view', subTab !== 'pal');
    if (svBrand) svBrand.classList.toggle('hidden-view', subTab !== 'brand');

    var metrics = Stats.computeOverviewMetrics(st.items, st.logs);
    var gt = metrics.groupTotals;
    var catStats = metrics.catStats;

    var scopedCny = gt.food.cny + gt.supp.cny + gt.med.cny + gt.supplies.cny;
    var scopedJpy = gt.food.jpy + gt.supp.jpy + gt.med.jpy + gt.supplies.jpy;
    var valueAmounts = [];
    if (scopedCny > 0) valueAmounts.push('<strong>' + Utils.formatMoney(scopedCny, 'CNY') + '</strong>');
    if (scopedJpy > 0) valueAmounts.push('<strong>' + Utils.formatMoney(scopedJpy, 'JPY') + '</strong>');
    document.getElementById('forecastValues').innerHTML = '<span class="forecast-value-label">在库价值</span>' +
      (valueAmounts.length ? valueAmounts.join('<i aria-hidden="true"></i>') : '<strong class="is-empty">暂无金额</strong>');

    var today = Utils.getTodayStr();
    var expiryToday = Utils.getLocalTodayStr();
    var forecasts = MP.Forecast.compute(st.items, st.stockHistory, st.settings.dailyFeedGrams, today, expiryToday);
    var supplyEstimates = Domain.getSupplyUsageEstimates(st.items, st.stockHistory);
    var supplyFastest = supplyEstimates.filter(function (entry) {
      return entry.remainingDays !== null && Number(entry.averageCycleDays) > 0;
    })
      .sort(function (a, b) { return a.remainingDays - b.remainingDays; })[0] || null;
    var urgent = Object.keys(forecasts).filter(function (key) { return forecasts[key].low; })
      .sort(function (a, b) { return forecasts[a].days - forecasts[b].days; })[0];

    var keys = ['can', 'dry', 'freeze', 'treat'];
    ['supp', 'med', 'supplies'].forEach(function (key) {
      if (catStats[key].skus) keys.push(key);
    });
    var catGridHtml = keys.map(function (key) {
      var category = MP.CATEGORIES[key];
      var stock = catStats[key];
      var data = forecasts[key];
      var stockLabel = formatUnitQuantities(stock.stockByUnit) || '无库存';
      var average = Object.keys(stock.durationByUnit).map(function (unit) {
        var duration = stock.durationByUnit[unit];
        return '每' + Utils.escapeHtml(unit) + '约 ' + Utils.formatDays(Math.max(1, Math.round(duration.days / duration.quantity))).text;
      }).join(' · ');
      var showsPackageStatus = key === 'dry' || key === 'freeze';
      var packageStatus = showsPackageStatus ? packageStatusActions(key, st.items.filter(function (item) {
        return item.category === key;
      })) : '';
      var tone = forecastTone(data && data.days);
      var meter = '';
      var prediction = '';
      var remaining = '';
      var rate = '';
      if (key === 'supplies') {
        var supplyLow = supplyFastest && supplyFastest.remainingDays <= 7;
        var supplyBadge = supplyFastest
          ? '<span class="supply-summary-badge supply-summary-badge--' + (supplyLow ? 'warning' : 'ok') + '">' +
            Utils.formatNumber(supplyFastest.remainingDays) + '天</span>'
          : '';
        var supplyMessage = supplyFastest
          ? Utils.escapeHtml(supplyFastest.item.name) + '最先用完' + (supplyEstimates.some(function (entry) { return entry.quantity > 0 && entry.remainingDays === null; }) ? '（仅限可估算商品）' : '')
          : supplyEstimates.some(function (entry) { return entry.openedCount > 1; }) ? '多批次同时开封，暂不估算' : '';
        var sampleNotice = supplyEstimates.some(function (entry) { return entry.sampleCount > 0; })
          ? '<div class="forecast-result">示例库存未计入预测</div>' : '';
        return '<article class="ios-card metric-card forecast-tile forecast-tile--supplies">' +
          '<button type="button" class="forecast-category" data-jump-cat="supplies"><strong>' + Utils.getCategoryIcon('supplies', 20) + '日用品</strong>' +
          '<span class="forecast-headline"><strong class="forecast-quantity">' + Utils.formatQuantity(supplyEstimates.length, '种') + '</strong>' + supplyBadge + '</span></button>' +
          '<div class="forecast-foot"><span class="batch-count">' + Utils.formatQuantity(stock.skus, '批') + '</span></div>' +
          (supplyMessage || sampleNotice ? '<div class="forecast-notices">' +
            (supplyMessage ? '<p class="supply-summary-first">' + supplyMessage + '</p>' : '') + sampleNotice + '</div>' : '') + '</article>';
      }
      if (data) {
        var coverage = data.days === null ? 0 : Math.min(100, data.days / 30 * 100);
        if (data.days !== null && coverage < 100) meter = '<div class="forecast-meter forecast-meter--' + tone + '" aria-hidden="true"><span style="width:' + coverage + '%"></span></div>';
        if (data.days !== null) {
          var daysLabel = Utils.formatDays(data.days).text;
          remaining = '<span class="forecast-days forecast-result--' + tone + '" aria-label="约还能吃 ' + daysLabel + '">' + daysLabel + '</span>';
          rate = '<span class="forecast-rate" title="设置值">每天 ' +
            Utils.formatQuantity(data.dailyGrams, '克') + '</span>';
        } else if (!data.dailyGrams) {
          prediction += '<button type="button" class="forecast-link" data-forecast-action="settings" data-forecast-category="' + key +
            '">设置每日量，查看天数</button>';
        } else {
          if (!data.samples || data.realStock) prediction += '<div class="forecast-result">暂无可换算库存</div>';
        }
        if (data.samples) prediction += '<div class="forecast-result">示例库存未计入预测</div>';
        if (data.missing.length) {
          prediction += key === 'can' ? '<div class="forecast-missing">' + Stats.missingWeightNotice(data.missing) + '</div>'
            : '<div class="forecast-result">有 ' + Utils.formatQuantity(data.missing.length, '批') + '规格无法折算，未计入预测</div>';
        }
        if (data.estimated && showsPackageStatus) {
          var estimateHint = '有开封余量未填写，预测按整件估算';
          var estimateLine = data.days !== null ? '按每天' + Utils.formatQuantity(data.dailyGrams, '克') + ' · ' : '';
          rate = key === 'freeze'
            ? '<span class="forecast-rate forecast-estimate-text">' +
              (data.days !== null ? '<span>每天' + Utils.formatQuantity(data.dailyGrams, '克') + '</span><span aria-hidden="true">·</span>' : '') +
              '<span class="forecast-estimate-summary">整件估算' +
              '<button type="button" class="forecast-estimate-info" data-forecast-action="estimate" title="' + estimateHint +
              '" aria-label="' + estimateHint + '"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M8 7v4M8 4.5v.5" stroke-linecap="round"/></svg></button></span></span>'
            : '<button type="button" class="forecast-rate forecast-estimate-line" data-forecast-action="estimate" title="' + estimateHint +
              '" aria-description="' + estimateHint + '">' + estimateLine + '按整件估算</button>';
        } else if (data.estimated && key === 'can') {
          var missingRemainder = missingWetRemainder(st.items, expiryToday);
          if (missingRemainder) {
            prediction += '<button type="button" class="forecast-remainder-link" data-forecast-action="remainder" data-batch-id="' +
              Utils.escapeHtml(missingRemainder.id) + '">有开封余量未填写，按整件估算 <span aria-hidden="true">→</span></button>';
          }
        } else if (data.estimated) {
          prediction += '<details class="forecast-estimate"><summary>有开封余量未填写，按整件估算</summary><p>这一批未填写开封后的剩余量，预测暂按整件计算。</p></details>';
        }
      } else if (key === 'treat') {
        var weightSummary = treatWeightSummary(st.items);
        if (weightSummary) remaining = '<span class="forecast-rate">' + weightSummary + '</span>';
      }

      var hasDays = Boolean(data && data.days !== null);
      var needsDailyTarget = Boolean(data && !data.dailyGrams);
      var quantityHtml = '<strong class="forecast-quantity">' +
        (key === 'can' ? (data.samples && !data.realStock ? '—' : data.missing.length && !data.grams ? '待补填' : Utils.formatQuantity(data.grams, '克') + (data.missing.length ? '（已换算）' : '')) : Utils.escapeHtml(stockLabel)) + '</strong>';
      var footParts = ['<span class="batch-count">' + Utils.formatQuantity(stock.skus, '批') + '</span>'];
      if (hasDays || needsDailyTarget) footParts.push(quantityHtml);
      if (!hasDays && remaining) footParts.push(remaining);
      if (rate) footParts.push(rate);
      else if (average) footParts.push('<span>' + average + '</span>');
      var forecastHeadline = hasDays ? remaining : needsDailyTarget
        ? '<strong class="forecast-quantity">—</strong>' : quantityHtml;

      return '<article class="ios-card metric-card forecast-tile forecast-tile--' + key +
        (showsPackageStatus ? ' forecast-tile--with-package-status' : '') +
        (tone === 'urgent' ? ' forecast-tile--urgent' : '') + '">' +
        '<button type="button" class="forecast-category" data-jump-cat="' + key + '"><strong>' +
          Utils.getCategoryIcon(key, 20) + category.label + '</strong><span class="forecast-headline">' + forecastHeadline + '</span></button>' +
        meter + '<div class="forecast-foot">' + footParts.map(function (part, index) {
          var ownLine = index > 0 && (key === 'med' || (key === 'freeze' && data.estimated && part === rate));
          return '<span class="forecast-foot-part' + (ownLine ? ' forecast-foot-part--line' : '') + '">' +
            (index && !ownLine ? '<span class="forecast-sep" aria-hidden="true">·</span>' : '') + part + '</span>';
        }).join('') + '</div>' +
        packageStatus + (prediction ? '<div class="forecast-notices">' + prediction + '</div>' : '') + '</article>';
    }).join('');
    if (!gt.supp.batches && !gt.med.batches) {
      catGridHtml += '<div class="empty-state forecast-empty forecast-wide">营养品和药品暂无库存</div>';
    } else if (!catGridHtml) {
      catGridHtml = '<div class="empty-state forecast-empty forecast-wide">当前分类暂无库存</div>';
    }
    document.getElementById('categoryStatsGrid').innerHTML = catGridHtml;
    renderEffectReserve(st.items);

    var activeItems = st.items.filter(function (item) { return item.quantity > 0; });
    var warningDays = Number(st.settings.warnDays) || 60;
    var expiredTasks = activeItems.flatMap(function (item) {
      var entries = displayEntries(item);
      if (Domain.hasSharedSeal(item) && entries.length &&
          entries.every(function (entry) { return entry.evaluation.status === 'expired'; })) {
        return [{ item: item, flavor: null, opened: Boolean(item.isOpened), quantity: item.quantity,
          evaluation: Domain.evaluateItem(item), shared: true }];
      }
      return entries;
    }).map(function (entry) {
      var evaluation = entry.evaluation;
      var expWarning = evaluation.expDays !== null && evaluation.expDays <= warningDays ? evaluation.expDays : null;
      var openWarning = evaluation.openRemaining !== null && evaluation.openRemaining <= Math.min(10, warningDays)
        ? evaluation.openRemaining : null;
      var opening = openWarning !== null && (expWarning === null || openWarning < expWarning);
      entry.openingDeadline = opening;
      entry.days = opening ? openWarning : expWarning;
      entry.kind = entry.days < 0 ? 'expired' : opening ? 'opening' : 'expiring';
      return entry;
    }).filter(function (entry) {
      return entry.evaluation.status === 'expired';
    }).sort(function (a, b) {
      var order = { expired: 0, expiring: 1, opening: 2 };
      return order[a.kind] - order[b.kind] || a.days - b.days;
    });
    document.getElementById('feedingExpiredTasks').classList.toggle('hidden-view', !expiredTasks.length);
    document.getElementById('feedingExpiredCount').textContent = Utils.formatQuantity(expiredTasks.length, '项') + '已过期';
    var expiredTotals = Object.create(null);
    expiredTasks.forEach(function (entry) { addUnitQuantity(expiredTotals, entry.item.unit || '件', Number(entry.quantity) || 0); });
    document.getElementById('feedingExpiredSummary').textContent = expiredTasks.length
      ? [expiredTasks[0].item.brand, expiredTasks[0].item.name].filter(Boolean).join(' ') +
        (expiredTasks.length > 1 ? ' 等' : '') + ' · 共 ' + formatUnitQuantities(expiredTotals)
      : '';
    document.getElementById('feedingExpiredList').innerHTML = expiredTasks.map(function (entry) {
      var name = [entry.item.brand, displayName(entry)].filter(Boolean).join(' ') +
        (entry.shared ? ' · 共用密封整盒' : '');
      var action = 'data-discard-item="' + Utils.escapeHtml(entry.item.id) + '" data-discard-opened="' + String(entry.opened) + '"' +
        (entry.flavor ? ' data-discard-flavor="' + Utils.escapeHtml(entry.flavor.id) + '"' : '');
      return '<button type="button" class="feeding-task-row" ' + action + '>' +
        '<span class="feeding-task-status feeding-task-status--expired">已过期</span>' +
        '<strong title="' + Utils.escapeHtml(name) + '">' + Utils.escapeHtml(name) + '</strong>' +
        '<span class="feeding-task-quantity">' + Utils.escapeHtml(Utils.formatQuantity(entry.quantity, entry.item.unit || '件')) + '</span>' +
        '<span class="feeding-task-days">' + Utils.formatExpiryShort(entry.days, entry.openingDeadline) + '</span>' +
        '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m9 18 6-6-6-6"/></svg></button>';
    }).join('');

    function blockedByExpiredOpen(entry, entries) {
      return !entry.opened && entries.some(function (other) {
        return other.flavor === entry.flavor && other.opened && other.evaluation.status === 'expired';
      });
    }
    var risks = new Map();
    var warningTasks = activeItems.map(function (item) {
      var forecast = forecasts[item.category];
      var stock = MP.Forecast.batchStock(item, expiryToday);
      if (!forecast || !forecast.dailyGrams || !stock || !stock.grams) return null;
      var entries = displayEntries(item);
      var available = entries.filter(function (entry) { return entry.evaluation.status !== 'expired'; });
      var risk = MP.Forecast.expiryRisk(item, forecast.dailyGrams, expiryToday);
      if (risk && risk.atRisk) risks.set(item.id, risk);
      var near = available.filter(function (entry) { return entry.evaluation.status === 'expiring'; })
        .sort(function (a, b) { return a.evaluation.effectiveDays - b.evaluation.effectiveDays; })[0];
      if ((!risk || !risk.atRisk) && !near) return null;
      var feedable = available.filter(function (entry) { return !blockedByExpiredOpen(entry, entries); })
        .sort(function (a, b) { return Number(b.opened) - Number(a.opened); })[0];
      return { item: item, risk: risk && risk.atRisk ? risk : null, near: near, feedable: feedable, stock: stock, rate: forecast.dailyGrams };
    }).filter(Boolean).sort(function (a, b) {
      return Number(Boolean(b.risk)) - Number(Boolean(a.risk)) ||
        (b.risk ? b.risk.leftoverGrams - a.risk.leftoverGrams : 0) ||
        (a.risk ? a.risk.daysRemaining - b.risk.daysRemaining : a.near.evaluation.effectiveDays - b.near.evaluation.effectiveDays);
    });
    var activeFoodAndSupp = st.items.filter(function (it) {
      var group = MP.getCategoryGroup(it.category);
      return (Number(it.quantity) || 0) > 0 && (group === 'food' || group === 'supp');
    }).flatMap(function (item) {
      var entries = displayEntries(item);
      return entries.filter(function (entry) {
        return entry.evaluation.status !== 'expired' && !blockedByExpiredOpen(entry, entries);
      });
    });
    activeFoodAndSupp.sort(function (a, b) {
      var riskA = risks.get(a.item.id);
      var riskB = risks.get(b.item.id);
      return Number(Boolean(riskB)) - Number(Boolean(riskA)) ||
        (riskA && riskB ? riskB.leftoverGrams - riskA.leftoverGrams || riskA.daysRemaining - riskB.daysRemaining : 0) ||
        Number(b.opened) - Number(a.opened) ||
        (a.evaluation.expDays ?? Infinity) - (b.evaluation.expDays ?? Infinity);
    });
    var priorityItems = new Set(activeFoodAndSupp.slice(0, 3).map(function (entry) { return entry.item.id; }));
    document.getElementById('feedingTasks').classList.toggle('hidden-view', !warningTasks.length);
    var attentionCount = warningTasks.length + expiredTasks.length;
    document.getElementById('feedingAttention').classList.toggle('hidden-view', !attentionCount);
    document.getElementById('feedingAttentionCount').textContent = Utils.formatQuantity(attentionCount, '项');
    function fact(value, label, tone) {
      return '<div class="feeding-risk-fact' + (tone ? ' feeding-risk-fact--' + tone : '') + '"><strong>' + value +
        '</strong><span>' + label + '</span></div>';
    }
    document.getElementById('feedingTaskList').innerHTML = warningTasks.map(function (task) {
      var item = task.item;
      var risk = task.risk;
      var days = risk ? risk.daysRemaining : task.near.evaluation.effectiveDays;
      var isOpening = risk ? risk.deadline === 'opened' : task.near.evaluation.openRemaining !== null &&
        task.near.evaluation.openRemaining <= (task.near.evaluation.expDays ?? Infinity);
      var neededDays = Math.ceil(task.stock.grams / task.rate);
      var rateLabel = Utils.formatNumber(task.rate, 2) + ' 克';
      var facts = '<div class="feeding-risk-fact feeding-risk-fact--expiry"><strong>' + Utils.formatExpiryShort(days, isOpening) +
        '</strong><span>' + (isOpening ? '开封保鲜期' : '包装期限') + '</span></div>' +
        fact(Utils.formatNumber(neededDays) + ' 天', '按每天 ' + rateLabel + '吃完') +
        (risk ? fact('≈' + Utils.formatNumber(risk.leftoverGrams, 0) + ' 克', '预计浪费', 'danger')
          : fact(Utils.formatNumber(task.stock.grams, 0) + ' 克', '当前余量'));
      return '<div class="feeding-warning-row feeding-warning-row--' + (risk ? 'risk' : 'expiring') + '">' +
        '<div class="feeding-warning-heading"><span class="feeding-warning-name">' +
          (item.brand ? '<span>' + Utils.escapeHtml(item.brand) + '</span> ' : '') + '<strong>' + Utils.escapeHtml(item.name) + '</strong></span>' +
          '<span class="feeding-task-status feeding-task-status--' + (risk ? 'risk' : 'expiring') + '">' +
        (risk ? '吃不完风险' : '临期') + '</span></div>' +
        '<div class="feeding-risk-facts">' + facts + '</div>' +
        (task.stock.estimated ? '<p class="feeding-warning-note">开封余量未填写，按整件估算</p>' : '') +
        (!task.feedable ? '<p>请先处理已过期开封件。</p>' : '') +
        (task.feedable && !priorityItems.has(item.id) ? '<div class="feeding-warning-action"><button type="button" class="btn-feed btn-feed--compact" data-priority-feed="' + Utils.escapeHtml(item.id) + '"' +
          (task.feedable.flavor ? ' data-priority-flavor="' + Utils.escapeHtml(task.feedable.flavor.id) + '"' : '') +
          '><span class="btn-feed__content">' + MP.UI.feedButtonContent() + '</span></button></div>' : '') + '</div>';
    }).join('');

    // 1C. Priority Feeding Queue (FEFO for food and supplements only.)
    document.getElementById('priorityFeedList').innerHTML = activeFoodAndSupp.slice(0, 3).map(function (entry, index) {
      var item = entry.item;
      var ev = entry.evaluation;
      var opened = entry.opened;
      var atRisk = risks.has(item.id);
      var name = displayName(entry);
      var showOpening = opened && ev.openRemaining !== null && (ev.expDays === null || ev.openRemaining < ev.expDays);
      var reason = (opened ? '已开封 · ' : '未拆封 · ') + (showOpening
        ? Utils.formatExpiryShort(ev.openRemaining, true)
        : ev.expDays === null ? (opened ? '未填写开封保鲜期' : '未填写到期日期') : Utils.formatExpiryShort(ev.expDays, false));
      return '<div class="priority-row' + (opened ? ' priority-row--opened' : '') + (atRisk ? ' priority-row--risk' : '') + '">' +
        '<span class="priority-index">' + Utils.formatNumber(index + 1) + '</span>' +
        '<div class="priority-copy"><div class="priority-name"><span>' + Utils.escapeHtml(item.brand) +
          '</span> <strong>' + Utils.escapeHtml(name) + '</strong></div>' +
          '<div class="priority-reason">' + reason +
          (atRisk ? ' · <span class="priority-risk">吃不完风险</span>' : '') + '</div></div>' +
        '<button type="button" class="btn-feed btn-feed--compact" aria-label="记喂食：' + Utils.escapeHtml(name) +
          '" data-priority-feed="' + Utils.escapeHtml(item.id) + '"' +
          (entry.flavor ? ' data-priority-flavor="' + Utils.escapeHtml(entry.flavor.id) + '"' : '') +
          '><span class="btn-feed__content">' + MP.UI.feedButtonContent() + '</span></button>' +
        '</div>';
    }).join('') || '<div class="priority-empty">暂无在库食品或营养品</div>';

    // 1D. Future Expiry Month Timeline (all stock)
    var scopedActive = st.items.filter(function (it) {
      return (Number(it.quantity) || 0) > 0 && Utils.diffDaysFromToday(it.expDate, expiryToday) !== null &&
        displayEntries(it).some(function (entry) { return entry.evaluation.status !== 'expired'; });
    });
    var nearest = null;
    var nearestDays = Infinity;
    scopedActive.forEach(function (item) {
      var remaining = Utils.diffDaysFromToday(item.expDate, expiryToday);
      if (remaining !== null && remaining >= 0 && remaining < nearestDays) {
        nearest = item;
        nearestDays = remaining;
      }
    });
    var monthBuckets = {};
    scopedActive.forEach(function (it) {
      var ym = it.expDate.slice(0, 7);
      if (!monthBuckets[ym]) {
        monthBuckets[ym] = { ym: ym, items: [], minDays: Infinity };
      }
      monthBuckets[ym].items.push(it);
      var dLeft = Utils.diffDaysFromToday(it.expDate, expiryToday);
      if (dLeft !== null && dLeft < monthBuckets[ym].minDays) {
        monthBuckets[ym].minDays = dLeft;
      }
    });
    var sortedMonths = Object.keys(monthBuckets).sort(function (a, b) {
      return String(a).localeCompare(String(b));
    });
    document.getElementById('expiryTimelineCountBadge').textContent = (nearest
      ? '最近 ' + Utils.formatRelativeYearDate(nearest.expDate, expiryToday) + ' · ' : '') + Utils.formatQuantity(sortedMonths.length, '个月份');
    function timelineTone(days) {
      if (days !== null && days < 0) return 'urgent';
      if (days !== null && days <= 30) return 'low';
      return days === null ? 'neutral' : 'enough';
    }
    function timelineProduct(item) {
      var medTag = MP.getCategoryGroup(item.category) === 'med'
        ? '<span class="feeding-timeline-med-tag">药品</span>' : '';
      return '<span class="feeding-timeline-product"><span class="priority-name"><span>' +
        Utils.escapeHtml(item.brand) + '</span> <strong>' + Utils.escapeHtml(item.name) +
        '</strong></span>' + medTag + '</span>';
    }
    var visibleMonths = timelineExpanded ? sortedMonths : sortedMonths.slice(0, 5);
    var monthsHtml = visibleMonths.map(function (ym) {
      var bucket = monthBuckets[ym];
      bucket.items.sort(function (a, b) { return (a.expDate || '9999').localeCompare(b.expDate || '9999'); });
      var tone = timelineTone(bucket.minDays);
      var ymTitle = Utils.formatMonthLabel(ym);
      var days = Utils.formatExpiryShort(bucket.minDays, false);
      var multiple = bucket.items.length > 1;
      var heading = '<span class="feeding-month-name">' + Utils.escapeHtml(ymTitle) + '</span><span>' + Utils.formatQuantity(bucket.items.length, '批') +
        '</span><span class="forecast-days">' + days + '</span><span class="feeding-month-chevron" aria-hidden="true"></span>' +
        timelineProduct(bucket.items[0]);
      return '<li class="feeding-month forecast-result--' + tone + '">' +
        '<span class="forecast-dot" aria-hidden="true"></span>' +
        (multiple ? '<details><summary>' + heading + '</summary><ul class="feeding-month-products">' +
          bucket.items.slice(1).map(function (item) {
            return '<li>' + timelineProduct(item) + '<time>' + Utils.escapeHtml(Utils.formatListDate(item.expDate, '未填写到期日期')) + '</time></li>';
          }).join('') + '</ul></details>' : '<div class="feeding-month-summary">' + heading + '</div>') +
        '</li>';
    }).join('');
    document.getElementById('expiryMonthTimelineList').innerHTML = monthsHtml
      ? '<ol class="feeding-month-track">' + monthsHtml + '</ol>' +
        (sortedMonths.length > 5 ? '<button type="button" class="feeding-timeline-toggle" data-toggle-timeline aria-expanded="' +
          String(timelineExpanded) + '">' + (timelineExpanded ? '收起' : '展开全部（共 ' + Utils.formatQuantity(sortedMonths.length, '条') + '）') + '</button>' : '')
      : '<div class="priority-empty">暂无标注到期日期的未过期批次</div>';

    // ==================== SUB-VIEW 2: PALATABILITY & TOLERANCE ARCHIVE (Food vs Supp vs Med Separated!) ====================
    var ratingRecords = Stats.ratingRecords(Domain.archiveViewItems(st.items), true);
    var palGroups = ['food', 'supp', 'med'];
    var palGroup = palGroups.includes(st.statsPalGroup) ? st.statsPalGroup : 'food';
    var foodTiers = ['love', 'ok', 'coax', 'meh'];
    if (st.statsTierTab !== 'all' && !foodTiers.includes(st.statsTierTab)) st.statsTierTab = 'all';
    var groupCounts = { food: 0, supp: 0, med: 0 };
    var tierCounts = { love: 0, ok: 0, coax: 0, meh: 0 };
    ratingRecords.forEach(function (prod) {
      var group = palGroups.includes(prod.group) ? prod.group : 'food';
      groupCounts[group] += 1;
      if (group === palGroup && Object.hasOwn(tierCounts, prod.palatability)) tierCounts[prod.palatability] += 1;
    });
    var evaluatedTotal = ratingRecords.length;
    document.getElementById('tierTotalEvaluatedBadge').textContent = '已评 ' + Utils.formatQuantity(evaluatedTotal, '条');
    document.getElementById('tierEvaluatedBreakdown').textContent = '食品 ' + Utils.formatNumber(groupCounts.food) +
      ' · 营养品 ' + Utils.formatNumber(groupCounts.supp) + ' · 药品 ' + Utils.formatNumber(groupCounts.med);

    Array.prototype.forEach.call(document.querySelectorAll('#palGroupSwitch [data-pal-group]'), function (button) {
      var key = button.getAttribute('data-pal-group');
      button.classList.toggle('active', key === palGroup);
      button.classList.toggle('is-empty', !groupCounts[key]);
      button.setAttribute('aria-pressed', String(key === palGroup));
      button.querySelector('[data-pal-group-count]').textContent = Utils.formatNumber(groupCounts[key]);
    });

    // Supplements and medication reuse the four stored rating keys with their own wording.
    var groupCategory = Object.keys(MP.CATEGORIES).find(function (key) { return MP.CATEGORIES[key].group === palGroup; }) || 'dry';
    var tierInfo = {};
    foodTiers.forEach(function (key) {
      var badge = MP.getPalatabilityBadgeInfo({ category: groupCategory, palatability: key });
      tierInfo[key] = { label: badge.label, emoji: badge.emoji || MP.getPalatabilityEmoji(key) };
    });
    var groupLabels = { food: '食品', supp: '营养品', med: '药品' };
    var distribution = document.getElementById('palTierDistribution');
    var ratedTiers = foodTiers.filter(function (key) { return tierCounts[key] > 0; });
    distribution.innerHTML = ratedTiers.map(function (key) {
      return '<span data-tier-segment="' + key + '" style="flex-grow:' + tierCounts[key] + '"></span>';
    }).join('');
    distribution.classList.toggle('hidden-view', !ratedTiers.length);
    distribution.setAttribute('aria-label', groupLabels[palGroup] + '评价分布：' + ratedTiers.map(function (key) {
      return tierInfo[key].label + ' ' + Utils.formatQuantity(tierCounts[key], '条');
    }).join('，'));
    Array.prototype.forEach.call(document.querySelectorAll('#palTierTabBar [data-tier-tab]'), function (button) {
      var key = button.getAttribute('data-tier-tab');
      button.querySelector('[data-tier-emoji]').textContent = tierInfo[key].emoji;
      button.querySelector('[data-tier-label]').textContent = tierInfo[key].label;
      button.querySelector('[data-tier-count]').textContent = tierCounts[key];
      button.classList.toggle('pal-unrated', tierCounts[key] === 0);
      button.classList.toggle('active', key === st.statsTierTab);
      button.setAttribute('aria-pressed', String(key === st.statsTierTab));
    });

    var groupRecords = ratingRecords.filter(function (prod) {
      return (palGroups.includes(prod.group) ? prod.group : 'food') === palGroup;
    });
    var tierMatched = st.statsTierTab === 'all' ? groupRecords : groupRecords.filter(function (prod) {
      return prod.palatability === st.statsTierTab;
    });

    var filterLabel = st.statsTierTab === 'all' ? '' : tierInfo[st.statsTierTab].label;
    document.querySelector('#statsSubViewPal .pal-filter-summary').classList.toggle('hidden-view', st.statsTierTab === 'all');
    document.getElementById('palFilterSummary').textContent = filterLabel
      ? '当前筛选：' + filterLabel + ' · ' + Utils.formatQuantity(tierMatched.length, '条') : '';
    document.getElementById('clearPalFilterBtn').classList.toggle('hidden-view', st.statsTierTab === 'all');

    var tierListEl = document.getElementById('palTierCardsList');
    var tierPagerEl = document.getElementById('tierPaginationBar');
    if (tierMatched.length === 0) {
      if (tierPagerEl) tierPagerEl.classList.add('hidden-view');
      var emptyIcon = filterLabel ? '<span class="palatability-emoji" aria-hidden="true">' + Utils.escapeHtml(tierInfo[st.statsTierTab].emoji) + '</span>'
        : (palGroup === 'food' ? Utils.getPalatabilityIcon('ok') : Utils.getCategoryIcon(palGroup, 20));
      var emptyMessage = filterLabel ? '还没有「' + filterLabel + '」的记录' : '还没有' + groupLabels[palGroup] + '评价记录';
      tierListEl.innerHTML = '<div class="pal-record-empty">' + emptyIcon + '<span>' +
        Utils.escapeHtml(emptyMessage) + '</span></div>';
    } else {
      var tPageSize = Number(st.tierPageSize) || 20;
      var tTotalPages = Math.max(1, Math.ceil(tierMatched.length / tPageSize));
      if (st.tierPage > tTotalPages) st.tierPage = tTotalPages;
      if (st.tierPage < 1) st.tierPage = 1;
      var pagedTierItems = tierMatched.slice((st.tierPage - 1) * tPageSize, st.tierPage * tPageSize);

      if (tierMatched.length > tPageSize) {
        tierPagerEl.classList.remove('hidden-view');
        document.getElementById('tierPageInfoText').textContent =
          '第 ' + Utils.formatNumber(st.tierPage) + ' / ' + Utils.formatQuantity(tTotalPages, '页') + ' (共 ' + Utils.formatQuantity(tierMatched.length, '条') + ')';
        var tpPrev = document.getElementById('prevTierPageBtn');
        var tpNext = document.getElementById('nextTierPageBtn');
        tpPrev.disabled = (st.tierPage <= 1);
        tpPrev.style.opacity = st.tierPage <= 1 ? '0.45' : '1';
        tpNext.disabled = (st.tierPage >= tTotalPages);
        tpNext.style.opacity = st.tierPage >= tTotalPages ? '0.45' : '1';
      } else {
        tierPagerEl.classList.add('hidden-view');
      }

      tierListEl.innerHTML = pagedTierItems.map(function (prod) {
        var palBadge = prod.badge;
        var stockText = prod.inStockQty > 0
          ? '<span class="pal-record-stock">在库 ' + Utils.escapeHtml(Utils.formatQuantity(prod.inStockQty, prod.unit)) + '</span>'
          : '<span>' + (prod.rep.discardedCount ? '已核销/断货' : '暂无库存') + '</span>';
        var title = prod.name + (prod.flavor ? ' · ' + prod.flavor.name : '');
        return '<div class="pal-record-row">' +
            '<span class="pal-record-thumb"><img class="pal-record-cover" ' +
              Utils.photoAttributes(MP.getItemCoverSrc(prod.rep), prod.rep) + ' alt="">' +
              '<span class="palatability-label" role="img" aria-label="' + Utils.escapeHtml(palBadge.label) + '" title="' + Utils.escapeHtml(palBadge.label) + '">' +
              Utils.escapeHtml(palBadge.emoji || MP.getPalatabilityEmoji(palBadge.key)) + '</span></span>' +
            '<div class="pal-record-main">' +
              '<div class="pal-record-title" title="' + Utils.escapeHtml(title + (prod.spec ? ' (' + prod.spec + ')' : '')) + '">' + Utils.escapeHtml(title) + '</div>' +
              '<div class="pal-record-meta"><span>' + Utils.escapeHtml(prod.brand) + '</span>' + stockText +
                (prod.batchLabel ? '<span>' + Utils.escapeHtml(prod.batchLabel) + '</span>' : '') + '</div>' +
            '</div>' +
            '<button type="button" class="pal-record-restock" data-tier-restock="' + Utils.escapeHtml(prod.rep.id) + '">复购</button>' +
          '</div>';
      }).join('');
    }

    // ==================== SUB-VIEW 3A: 30-DAY FEEDING PREFERENCES (Food Strictly Separated from Supp & Med!) ====================
    var r30 = metrics.recent30;
    document.getElementById('recent30CountBadge').textContent =
      Utils.formatQuantity(r30.food.length, '次');

    var prefBox = document.getElementById('recent30PrefBox');
    var foodHtml;
    if (r30.all.length === 0) {
      foodHtml = '<div style="font-size:12.5px;color:var(--text-muted);padding:8px 0;">近期暂无喂食记录，去底部「每日记录」记几笔就能看到主子的饮食分析啦</div>';
    } else {
      if (r30.food.length === 0) {
        foodHtml = '<div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">近 30 天暂无普通食品记录</div>';
      } else {
        var foods = new Map();
        var counts = { dry: 0, can: 0, freeze: 0, treat: 0, other: 0 };
        var feedingAmounts = {};
        var averageDates = new Set(r30.food.filter(function (log) {
          return log.date && log.date < expiryToday;
        }).map(function (log) { return log.date; }));
        var labels = { dry: '猫粮', can: '湿粮', freeze: '冻干', treat: '零食', other: '其他' };
        r30.food.forEach(function (log) {
          var category = Object.hasOwn(counts, log.category) ? log.category : 'other';
          counts[category] += 1;
          var amount = MP.UI.getFeedingAmount(log);
          var totalAmount = feedingAmounts[category] || (feedingAmounts[category] = {
            grams: 0, missing: 0, gramsByDate: new Map(), invalidDates: new Set(), recordDates: new Set()
          });
          if (amount.grams === null) totalAmount.missing++;
          else totalAmount.grams += amount.grams;
          if (log.date) {
            totalAmount.recordDates.add(log.date);
            if (amount.grams === null) totalAmount.invalidDates.add(log.date);
            else totalAmount.gramsByDate.set(log.date,
              (totalAmount.gramsByDate.get(log.date) || 0) + amount.grams);
          }
          var product = Domain.resolveLogProduct(log, true);
          var key = category + ':' + Domain.getProductGroupKey(product);
          if (product === log && log.itemId) key = JSON.stringify([key, log.itemId]);
          var row = foods.get(key);
          if (!row) {
            row = { brand: product.brand, name: product.name, spec: Utils.formatItemSpec(product), category: category, count: 0 };
            foods.set(key, row);
          }
          row.count += 1;
        });
        var total = Object.values(counts).reduce(function (sum, count) { return sum + count; }, 0);
        var countUnit = '次';
        var ratioKeys = ['dry', 'can', 'freeze', 'treat', 'other'].filter(function (key) { return counts[key] > 0; });
        var legend = ratioKeys.map(function (key) {
          var percent = (counts[key] / total * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
          return '<span class="feeding-ratio-' + key + '">' + labels[key] + ' ' +
            Utils.formatQuantity(counts[key], countUnit) + ' · ' + percent + '%</span>';
        }).join('');
        var segments = ratioKeys.map(function (key) {
          return '<span class="feeding-ratio-' + key + '" style="flex-grow:' + counts[key] + '"></span>';
        }).join('');
        var rankedFoods = Array.from(foods.values());
        var groups = ratioKeys.map(function (key) {
          var rows = rankedFoods.filter(function (food) { return food.category === key; })
            .sort(function (a, b) { return b.count - a.count; });
          function renderFood(food) {
            var brand = food.brand && !['未命名', '未命名品牌'].includes(food.brand) ? food.brand : '';
            var full = [brand, food.name, food.spec].filter(Boolean).join(' · ');
            return '<li><details class="feeding-rank-detail"><summary><span class="feeding-rank-line"><span class="feeding-rank-product">' +
              (brand ? '<span class="feeding-rank-brand">' + Utils.escapeHtml(brand) + '</span>' : '') +
              '<span class="feeding-rank-name">' + Utils.escapeHtml(food.name) + '</span>' +
              (food.spec ? '<span class="feeding-rank-spec">' + Utils.escapeHtml(food.spec) + '</span>' : '') +
              '</span><span class="feeding-rank-count"><strong>' + Utils.formatNumber(food.count) +
              '</strong><span>' + Utils.escapeHtml(countUnit) + '</span></span></span></summary>' +
              '<div class="feeding-rank-full">' + Utils.escapeHtml(full) + '</div></details></li>';
          }
          var amount = feedingAmounts[key];
          var categoryAverage = ['dry', 'can', 'freeze'].includes(key);
          var averageSourceDates = categoryAverage ? amount.recordDates : averageDates;
          var averageDayList = Array.from(averageSourceDates).filter(function (date) {
            return !amount.invalidDates.has(date);
          });
          var averageDays = averageDayList.length;
          var averageGrams = averageDayList.reduce(function (sum, date) {
            return sum + (amount.gramsByDate.get(date) || 0);
          }, 0);
          var amountText;
          if (categoryAverage) {
            amountText = Utils.formatNumber(amount.grams, 1) + '克 · 吃' +
              Utils.formatNumber(amount.recordDates.size) + '天' + (averageDays
                ? ' · 日均' + Utils.formatNumber(averageGrams / averageDays, 1) + '克'
                : '');
          } else {
            var averageText = averageDays
              ? Utils.formatNumber(averageGrams / averageDays, 1) + '克'
              : '—';
            amountText = (amount.missing === counts[key] ? '投喂量不完整' :
              Utils.formatNumber(amount.grams, 1) + '克') + ' · 日均' + averageText +
              ' · 按' + Utils.formatNumber(averageDays) + '天计';
          }
          var amountNote = amount.missing && amount.missing !== counts[key]
            ? ' <span>· 部分记录无法准确换算</span>' : '';
          return '<section class="feeding-rank-group feeding-ratio-' + key + '"><h3><span>' +
            Utils.getCategoryIcon(key, 20) + labels[key] + '常喂</span><small class="feeding-amount" title="' +
            (amount.missing ? '有记录无法准确换算克数，未计入' : '近30天累计投喂量') + '"><span>' + amountText + '</span>' + amountNote + '</small></h3>' +
            '<ul class="feeding-rank-list">' + rows.slice(0, 2).map(renderFood).join('') + '</ul>' +
            (rows.length > 2 ? '<details class="feeding-rank-more"><summary><span class="feeding-more-open">查看全部</span><span class="feeding-more-close">收起</span></summary>' +
              '<ul class="feeding-rank-list">' + rows.slice(2).map(renderFood).join('') + '</ul></details>' : '') + '</section>';
        }).join('');
        foodHtml = '<div class="feeding-ratio-bar" aria-hidden="true">' + segments + '</div>' +
          '<div class="feeding-ratio-legend">' + legend + '</div>' + groups;
      }
    }

    function renderCareSummary(logs, label, kind, icon) {
      var counts = new Map();
      logs.forEach(function (log) {
        var product = kind === 'nursing' ? null : Domain.resolveLogProduct(log);
        var names = kind === 'nursing'
          ? (log.careProjects && log.careProjects.length ? log.careProjects : [log.careOther || '护理'])
          : [product.name];
        names.forEach(function (name) {
          var brand = product && product.brand;
          if (!brand || ['未命名', '未命名品牌'].includes(brand)) brand = log.brand;
          if (!brand || ['未命名', '未命名品牌'].includes(brand)) brand = '';
          var fullName = kind === 'med' && brand ? brand + ' ' + name : name;
          var entry = counts.get(name);
          if (!entry) {
            entry = { count: 0, details: new Map() };
            counts.set(name, entry);
          }
          entry.count += 1;
          entry.details.set(fullName, (entry.details.get(fullName) || 0) + 1);
        });
      });
      var entries = Array.from(counts.values()).sort(function (a, b) { return b.count - a.count; });
      var count = entries.reduce(function (sum, entry) { return sum + entry.count; }, 0);
      var details = entries.flatMap(function (entry) { return Array.from(entry.details); });
      var sortedDetails = details.slice().sort(function (a, b) { return b[1] - a[1]; });
      var summary = sortedDetails.map(function (detail) {
        return Utils.escapeHtml(detail[0]) + (details.length > 1 ? ' ' + Utils.formatNumber(detail[1]) : '');
      }).join(' · ') || '暂无记录';
      var measurements = sortedDetails.map(function (detail) {
        return '<span data-care-count="' + Utils.escapeHtml(Utils.formatNumber(detail[1])) + '">' +
          Utils.escapeHtml(detail[0]) + '</span>';
      }).join('');
      var rows = details.map(function (detail) {
        return '<span role="listitem">' + (kind === 'nursing' ? Utils.nursingProjectIcon(detail[0]) : '') + Utils.escapeHtml(detail[0]) +
          (details.length > 1 ? ' <span class="feeding-care-item-count">×' + Utils.formatNumber(detail[1]) + '</span>' : '') + '</span>';
      }).join('');
      var heading = '<span class="feeding-care-icon">' + icon + '</span><span class="feeding-care-main">' +
        '<span class="feeding-care-label">' + label + '</span><span class="feeding-care-summary-line"><span class="feeding-care-preview"><span class="feeding-care-preview-name">' +
        summary + '</span><span class="feeding-care-preview-rest"></span></span><span class="feeding-care-extra"></span>' +
        '</span>' + (count ? '<span class="feeding-care-measure" aria-hidden="true"><span class="feeding-care-measure-text"></span>' + measurements + '</span>' : '') +
        (count ? '<span class="feeding-care-items" role="list">' + rows + '</span>' : '') +
        '</span><span class="feeding-care-meta"><span class="feeding-care-count">' + Utils.formatQuantity(count, '次') + '</span>' +
        '<span class="' + (count ? 'feeding-care-arrow' : 'feeding-care-arrow-space') + '" aria-hidden="true"></span></span>';
      var className = 'feeding-care-row feeding-care-' + kind;
      if (!count) return '<div class="' + className + '"><div class="feeding-care-heading">' + heading + '</div></div>';
      return '<details class="' + className + '" data-care-entries><summary class="feeding-care-heading">' + heading +
        '</summary></details>';
    }

    prefBox.innerHTML = foodHtml;
    var careBox = document.getElementById('recent30CareBox');
    careBox.innerHTML =
      renderCareSummary(r30.med, '用药', 'med', Utils.uiIcon('pill', 16)) +
      renderCareSummary(r30.nursing, '护理', 'nursing', Utils.uiIcon('sparkles', 16)) +
      renderCareSummary(r30.supp, '营养品', 'supp', Utils.uiIcon('bottle', 16));
    if (!careResizeObserver && global.ResizeObserver) {
      careResizeObserver = new global.ResizeObserver(syncRecentExpandability);
      careResizeObserver.observe(careBox);
      careResizeObserver.observe(prefBox);
    }
    if (!careFontsObserved && document.fonts) {
      careFontsObserved = true;
      document.fonts.addEventListener('loadingdone', syncRecentExpandability);
      document.fonts.ready.then(syncRecentExpandability);
    }
    syncRecentExpandability();

    // ==================== SUB-VIEW 3B: BRAND DEEP ARCHIVE (Filterable by Food / Supp / Med) ====================
    var bScope = st.brandScopeFilter || 'all';
    var primaryCurrency = st.brandCurrency || (st.settings.defaultCurrency === 'JPY' ? 'JPY' : 'CNY');
    var currencyItems = Domain.archiveViewItems(st.items).filter(function (item) {
      return item.manualFeedArchive !== true && (item.currency === 'JPY' ? 'JPY' : 'CNY') === primaryCurrency;
    });
    var currencyProducts = Stats.aggregateUniqueProducts(currencyItems);
    var scopeBrands = { all: new Set(), food: new Set(), supp: new Set(), med: new Set(), supplies: new Set() };
    currencyProducts.forEach(function (product) {
      scopeBrands.all.add(product.brand);
      scopeBrands[product.group].add(product.brand);
    });
    var bScopeBtns = document.querySelectorAll('#brandScopeBar [data-brand-scope]');
    for (var bsIdx = 0; bsIdx < bScopeBtns.length; bsIdx++) {
      var scopeKey = bScopeBtns[bsIdx].getAttribute('data-brand-scope');
      var selected = scopeKey === bScope;
      bScopeBtns[bsIdx].classList.toggle('active', selected);
      bScopeBtns[bsIdx].classList.toggle('is-empty', scopeBrands[scopeKey].size === 0);
      bScopeBtns[bsIdx].setAttribute('aria-pressed', String(selected));
      bScopeBtns[bsIdx].querySelector('[data-brand-count]').textContent = Utils.formatNumber(scopeBrands[scopeKey].size);
    }

    var brandGroups = Object.create(null);
    currencyProducts.forEach(function (prod) {
      if (bScope !== 'all' && prod.group !== bScope) return;
      var b = prod.brand;
      if (!brandGroups[b]) {
        brandGroups[b] = { products: [], activeSkus: 0, foodEatenUnits: Object.create(null), careUsedUnits: Object.create(null), spendCny: 0, spendJpy: 0 };
      }
      brandGroups[b].products.push(prod);
      if (prod.inStockQty > 0) brandGroups[b].activeSkus += 1;
      if (prod.group === 'food') {
        addUnitQuantity(brandGroups[b].foodEatenUnits, prod.unit, prod.eatenQty);
      } else {
        addUnitQuantity(brandGroups[b].careUsedUnits, prod.unit, prod.eatenQty);
      }
    });

    var allSpend = { CNY: 0, JPY: 0 };
    currencyItems.forEach(function (it) {
      if (!Domain.representsStockBatch(it)) return;
      var b = (it.brand || '未命名品牌').trim();
      var price = Number(it.price) || 0;
      if (price <= 0) return;
      var totalUnitsInBatch = (Number(it.quantity) || 0) + (Number(it.eatenCount) || (Number(it.quantity) <= 0 ? (Number(it.consumedCount) || Number(it.lastQuantity) || 1) : 0));
      var currency = it.currency === 'JPY' ? 'JPY' : 'CNY';
      var amount = price * totalUnitsInBatch;
      allSpend[currency] += amount;
      if (bScope !== 'all' && MP.getCategoryGroup(it.category) !== bScope) return;
      if (!brandGroups[b]) return;
      brandGroups[b][currency === 'JPY' ? 'spendJpy' : 'spendCny'] += amount;
    });

    var primaryKey = primaryCurrency === 'JPY' ? 'spendJpy' : 'spendCny';
    var sortingStock = st.brandSort === 'stock';
    var brandNames = Object.keys(brandGroups).sort(function (a, b) {
      var first = brandGroups[a], second = brandGroups[b];
      return (sortingStock ? second.activeSkus - first.activeSkus : second[primaryKey] - first[primaryKey]) ||
        (sortingStock ? second[primaryKey] - first[primaryKey] : second.activeSkus - first.activeSkus) ||
        a.localeCompare(b, 'zh-CN');
    });

    document.querySelectorAll('#brandCurrencyBar [data-brand-currency]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-brand-currency') === primaryCurrency));
    });
    document.querySelector('#brandSortBtn span').textContent = sortingStock ? '排序：在库款数' : '排序：累计购入';
    document.getElementById('brandSortBtn').setAttribute('aria-label', sortingStock
      ? '当前按在库款数排序，点击切换至累计购入' : '当前按累计购入排序，点击切换至在库款数');
    document.getElementById('brandCurrencyNote').textContent =
      (bScope === 'all' ? '各品牌购入额占比' : '各品牌本分类购入额占全部购入额的比例') +
      '（' + (primaryCurrency === 'JPY' ? '日元' : '人民币') + '）';
    document.getElementById('brandTotalCountBadge').textContent = '共 ' + Utils.formatQuantity(brandNames.length, '个品牌');
    var brandEl = document.getElementById('brandStatsList');
    var showAllBtn = document.getElementById('brandShowAllBtn');
    showAllBtn.classList.toggle('hidden-view', brandNames.length <= 6);
    showAllBtn.setAttribute('aria-expanded', String(Boolean(st.brandShowAll)));
    showAllBtn.textContent = st.brandShowAll ? '收起' : '显示全部 ' + Utils.formatQuantity(brandNames.length, '个品牌');
    var visibleBrands = st.brandShowAll ? brandNames : brandNames.slice(0, 6);
    function brandTone(brand) {
      var hash = 0;
      Array.from(brand).forEach(function (char) { hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0; });
      return hash % 6;
    }
    function brandAmount(amount, currency) {
      return amount.toLocaleString('en-US', { minimumFractionDigits: currency === 'JPY' ? 0 : 2, maximumFractionDigits: currency === 'JPY' ? 0 : 2 }) +
        (currency === 'JPY' ? '円' : '元');
    }
    if (brandNames.length === 0) {
      brandEl.innerHTML = '<div class="brand-list-empty">' +
        (scopeBrands.all.size ? '这个分类还没有品牌' : '这个币种还没有品牌') + '</div>';
    } else {
      brandEl.innerHTML = visibleBrands.map(function (brand) {
        var group = brandGroups[brand];
        var rows = group.products.map(function (product) {
          var inStock = product.inStockQty > 0;
          var low = inStock && product.inStockQty <= 1;
          return '<li class="brand-product-row">' +
            Utils.getCategoryIcon(product.category, 20) +
            '<span class="brand-product-name" title="' + Utils.escapeHtml(product.name) + '">' + Utils.escapeHtml(product.name) + '</span>' +
            '<span class="brand-product-stock' + (low ? ' is-low' : inStock ? ' has-stock' : '') + '">' +
              (inStock ? '余 ' + Utils.escapeHtml(Utils.formatQuantity(product.inStockQty, product.unit)) : product.discardedCount ? '已核销' : '暂无库存') +
            '</span></li>';
        }).join('');
        var amount = group[primaryKey];
        var percent = allSpend[primaryCurrency] > 0 ? amount / allSpend[primaryCurrency] * 100 : 0;
        var primaryText = amount > 0 ? brandAmount(amount, primaryCurrency) : '暂无金额';
        var percentLabel = percent > 0 && percent < 0.01 ? '小于 0.01' : Utils.formatNumber(percent, 2);
        var open = st.brandOpen === brand;
        var initial = Array.from(brand)[0].toUpperCase();
        return '<div class="brand-list-entry"><button type="button" class="brand-list-summary" data-brand-toggle="' +
          Utils.escapeHtml(brand) + '" aria-expanded="' + String(open) + '">' +
          '<svg class="brand-avatar" data-tone="' + brandTone(brand) + '" aria-hidden="true" viewBox="0 0 36 36" width="34" height="34">' +
          '<path d="M3 15 L5 3 L14 10 H22 L31 3 L33 15 Q40 34 18 34 Q-4 34 3 15Z" fill="color-mix(in srgb, var(--brand-avatar-color) 16%, var(--card-bg))"/>' +
          '<text x="18" y="25" font-size="15" font-weight="600" text-anchor="middle" fill="var(--brand-avatar-color)">' +
          Utils.escapeHtml(initial) + '</text></svg>' +
          '<span class="brand-list-info"><span class="brand-list-name">' + Utils.escapeHtml(brand) + '</span>' +
          '<span class="brand-list-stock">在库 ' + Utils.formatQuantity(group.activeSkus, '款') + '</span></span>' +
          '<span class="brand-list-value"><span class="brand-list-spend" title="' + Utils.escapeHtml(primaryText) + '">' +
          Utils.escapeHtml(primaryText) + '</span><span class="brand-spend-track" role="img" aria-label="占全部品牌' +
          (primaryCurrency === 'JPY' ? '日元' : '人民币') + '累计购入 ' + percentLabel + '%">' +
          (amount > 0 ? '<span style="width:' + percent + '%"></span>' : '') +
          '</span></span><span class="brand-list-arrow" aria-hidden="true"></span></button>' +
          '<div class="brand-products-wrap" aria-hidden="' + String(!open) + '"' + (open ? '' : ' inert') +
          '><div><ul class="brand-products">' + rows + '</ul></div></div></div>';
      }).join('');
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
