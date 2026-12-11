/* Daily feeding and its history view. All portion conversions are display-only. */
(function (global) {
  'use strict';
  var MP = global.MeowPantry;
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var UI = MP.UI;
  var PAGE_SIZE = 20;
  var detailResizeObserver = null;
  var categories = ['dry', 'can', 'freeze'];
  var slots = Utils.mealSlotOptions().map(function (slot) { return slot.id; }).filter(function (id) { return id !== 'care'; }).concat('other');
  var recordTypes = { food: ['喂食', '次'], medication: ['用药', '次'], nursing: ['护理', '次'] };
  var weekEnd = Utils.getLocalTodayStr();
  var showingHistory = false;
  var historyFilter = 'all';
  var historyLimit = PAGE_SIZE;
  var historyScroll = 0;
  var esc = Utils.escapeHtml;
  var quantity = Utils.formatQuantity;
  var bell = '<svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8m-8 12a2 2 0 0 0 4 0"/></svg>';
  var MED_REMINDER_WINDOW_DAYS = 7;
  var stethoscope = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M5 3v1m6-1v1M4 4H3v5a5 5 0 0 0 10 0V4h-1M8 14v2a5 5 0 0 0 10 0v-2"/><circle cx="18" cy="11" r="3"/></svg>';
  var checkIcon = '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4 10-10"/></svg>';

  function careInfo(log, product) {
    var subtype = String(log.subtype || product.subtype || '').trim();
    var group = MP.getCategoryGroup(log.category);
    if (Domain.getCareType(log) === 'nursing') return { type: '护理', verb: '护理', icon: 'clipboard-copy' };
    if (group === 'supp') return { type: '营养品', verb: '补充', subtype: subtype };
    if (group === 'med' || log.mealSlot === 'care') {
      var type = /驱虫|外驱|内驱/.test(subtype) ? '驱虫' : '用药';
      return { type: type, verb: type, subtype: subtype, icon: 'stethoscope' };
    }
    return null;
  }

  function reminderStatus(days) {
    return days < 0 ? '已逾期 ' + -days + ' 天' : days === 0 ? '今天' : '还有 ' + days + ' 天';
  }

  function reminderTone(days) {
    return days < 0 ? 'danger' : days <= MED_REMINDER_WINDOW_DAYS ? 'warning' : '';
  }

  function compactReminderStatus(days) {
    return days < 0 ? '逾期' + -days + '天' : days === 0 ? '今天' : days + '天后';
  }

  function compactReminderDate(date, today) {
    if (!Utils.normalizeDateStr(date)) return '—';
    return date.slice(0, 4) === today.slice(0, 4)
      ? Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10))
      : Number(date.slice(0, 4)) + '/' + Number(date.slice(5, 7)) + '/' + Number(date.slice(8, 10));
  }

  function reminderInterval(days) {
    if (!(days > 0)) return '';
    return days + '天后';
  }

  function detailReminder(log, care, today) {
    var due = Utils.formatRelativeYearDate(log.nextDueDate, today);
    if (!due || !care) return '';
    var days = Utils.diffDaysFromToday(log.nextDueDate, today);
    var tone = reminderTone(days);
    var suffix = tone ? reminderStatus(days) : reminderInterval(log.reminderDays);
    return '<p class="daily-support daily-reminder" data-reminder-tone="' + tone + '">' + bell +
      '下次' + esc(care.verb) + ' ' + esc(due) + (suffix ? ' · ' + esc(suffix) : '') + '</p>';
  }

  function dailyPhotoAttributes(log) {
    var item = displayLogProduct(log, true);
    return Utils.photoAttributes(MP.getItemCoverSrc(item), item);
  }

  function displayLogProduct(log, forRanking) {
    var preview = MP.Storage.getPreviewSources();
    if (!preview || !preview.mixed) return Domain.resolveLogProduct(log, forRanking);
    if (Domain.getCareType(log) === 'nursing') {
      return { brand: '', category: log.category, name: Domain.nursingLabel(log) };
    }
    return {
      brand: log.brand, category: log.category, subtype: log.subtype || '',
      name: log.name + (!forRanking && log.flavorName ? ' · ' + log.flavorName : ''),
      spec: log.productSpec, unit: log.productUnit, unit_net_weight_g: log.productUnitWeightGrams
    };
  }

  UI.renderMedReminderBanner = function () {
    var preview = MP.Storage.getPreviewSources();
    if (preview && preview.mixed) {
      el('dailyMedReminders').classList.add('hidden-view');
      el('dailyMedReminderDot').classList.add('hidden-view');
      return;
    }
    var today = Utils.getTodayStr();
    var latest = new Map();
    MP.state.logs.forEach(function (log) {
      var product = displayLogProduct(log);
      var care = careInfo(log, product);
      if (!care) return;
      var identity = care.type === '护理' ? (log.careProjects || []).slice().sort() : [product.brand, product.name, log.category];
      var key = JSON.stringify([care.type].concat(identity).map(function (value) {
        return String(value || '').trim().toLowerCase();
      }));
      var previous = latest.get(key);
      var time = clock(log);
      if (!previous || log.date > previous.log.date ||
          (log.date === previous.log.date && time !== null && previous.time !== null && time > previous.time)) {
        latest.set(key, { log: log, product: product, time: time });
      }
    });
    var due = Array.from(latest.values()).filter(function (entry) {
      entry.days = Utils.diffDaysFromToday(entry.log.nextDueDate, today);
      return !entry.log.reminderDone && entry.days !== null && entry.days <= MED_REMINDER_WINDOW_DAYS;
    }).sort(function (a, b) { return a.days - b.days; });

    var dueNursing = due.filter(function (entry) { return Domain.getCareType(entry.log) === 'nursing'; });
    var box = el('dailyMedReminders');
    var wasExpanded = Boolean(box.querySelector('details[open]'));
    el('dailyMedReminderDot').classList.toggle('hidden-view', !due.length);
    el('navBtnDaily').setAttribute('aria-label', due.length ? '每日记录，有' + (dueNursing.length ? '待办提醒' : '用药提醒') : '每日记录');
    box.classList.toggle('hidden-view', !due.length);
    if (!due.length) { box.replaceChildren(); return; }

    function renderEntry(entry) {
      var log = entry.log;
      var product = entry.product;
      var nursing = Domain.getCareType(log) === 'nursing';
      var projects = nursing ? (log.careProjects?.length ? log.careProjects : [log.careOther || '其他']) : [];
      var name = nursing && projects.length > 1 ? projects.map(function (project) {
        return Utils.nursingProjectIcon(project) + esc(project);
      }).join(' · ') : esc(product.name);
      var state = entry.days < 0 ? 'overdue' : entry.days === 0 ? 'today' : 'future';
      return '<div class="med-reminder-card" data-reminder-tone="' + reminderTone(entry.days) + '" data-reminder-state="' + state + '">' +
        '<span class="med-reminder-icon">' + (nursing ? Utils.nursingProjectIcon(projects.length === 1 ? projects[0] : '其他') : stethoscope) + '</span><div class="med-reminder-copy">' +
        '<div class="med-reminder-title"><span class="med-reminder-name"><span>' + esc(knownBrand(product)) +
        '</span> <strong>' + name + '</strong></span><span class="med-reminder-status">' +
        esc(reminderStatus(entry.days)) + '</span></div><p>上次 ' +
        esc(compactReminderDate(log.date, today)) + ' · 计划 ' +
        esc(compactReminderDate(log.nextDueDate, today)) + '</p></div>' +
        '<button class="med-reminder-action" type="button" data-record-reminder="' + esc(log.id) +
        '"><span>' + checkIcon + '记录</span></button></div>';
    }

    var first = due[0];
    var urgent = due.filter(function (entry) { return entry.days <= 0; });
    var summaryEntries = urgent.slice(0, 2);
    var summary = summaryEntries.map(function (entry) {
      return entry.product.name + ' ' + compactReminderStatus(entry.days);
    }).join(' · ');
    var remaining = due.length - summaryEntries.length;
    if (remaining) summary += (summary ? ' · ' : '') + '另' + remaining + '项';
    var overdue = due.filter(function (entry) { return entry.days < 0; }).length;
    var overdueLabel = overdue ? '<span class="daily-care-overdue">' + overdue + '项逾期</span>' : '';
    box.innerHTML = '<details class="med-reminder-group" data-reminder-tone="' + reminderTone(first.days) +
      '"' + (wasExpanded ? ' open' : '') + '><summary class="daily-care-reminder-summary"><span class="med-reminder-icon">' +
      bell + '</span><div class="med-reminder-copy"><div class="daily-care-reminder-heading"><strong>' + due.length + ' 项' + (dueNursing.length === due.length ? '护理' : dueNursing.length ? '待办' : '用药') + '提醒</strong>' + overdueLabel + '</div><p title="' +
      esc(summary) + '">' + esc(summary) + '</p></div><span class="daily-care-reminder-arrow" aria-hidden="true"><span></span></span></summary>' +
      '<div class="med-reminder-list">' + due.map(renderEntry).join('') + '</div></details>';
  };

  function el(id) { return document.getElementById(id); }

  function dateLabel(date) {
    return Utils.formatSentenceDate(date) + ' ' + Utils.getWeekdayName(date);
  }

  function isFood(log) { return MP.getCategoryGroup(log.category) === 'food' && !Domain.getCareType(log); }

  function weekTitle(start, end) {
    var from = start.slice(0, 7);
    var to = end.slice(0, 7);
    var firstDay = Number(start.slice(-2));
    var lastDay = Number(end.slice(-2));
    var firstYear = start.slice(0, 4);
    var lastYear = end.slice(0, 4);
    var firstMonth = Number(start.slice(5, 7));
    var lastMonth = Number(end.slice(5, 7));
    if (from === to) return firstYear + '年' + firstMonth + '月 · ' + firstDay + '–' + lastDay + '日';
    if (firstYear === lastYear) return firstYear + '年 · ' + firstMonth + '/' + firstDay + '–' + lastMonth + '/' + lastDay;
    return firstYear + '/' + firstMonth + '/' + firstDay + '–' + lastYear + '/' + lastMonth + '/' + lastDay;
  }

  UI.syncDailyWeek = function (date, reset) {
    var first = Utils.shiftDaysFromDate(weekEnd, -6);
    if (reset || date < first || date > weekEnd) weekEnd = date;
  };

  UI.shiftDailyWeek = function (offset) {
    var today = Utils.getLocalTodayStr();
    if (offset > 0 && weekEnd >= today) return MP.state.selectedLogDate;
    weekEnd = Utils.shiftDaysFromDate(weekEnd, offset);
    if (weekEnd > today) weekEnd = today;
    var shifted = Utils.shiftDaysFromDate(MP.state.selectedLogDate, offset);
    var start = Utils.shiftDaysFromDate(weekEnd, -6);
    return shifted < start ? start : shifted > weekEnd ? weekEnd : shifted;
  };

  function renderWeek(logsByDate, selected, today) {
    var first = Utils.shiftDaysFromDate(weekEnd, -6);
    el('dailyWeekTitleText').textContent = weekTitle(first, weekEnd);
    el('dailyNextWeek').disabled = weekEnd >= today;
    el('dailyPastWeek').classList.toggle('hidden-view', first <= today && today <= weekEnd);
    el('dailyPastDate').textContent = dateLabel(selected);
    el('dailyWeekDays').innerHTML = Array.from({ length: 7 }, function (_, index) {
      var date = Utils.shiftDaysFromDate(first, index);
      var count = (logsByDate.get(date) || []).length;
      var label = dateLabel(date) + '，' + quantity(count, '条记录');
      var background = date === selected
        ? '<path d="M32 77C46 83 48 65 43 55" fill="none" stroke="currentColor" stroke-width="3.8" stroke-linecap="round"/>' +
          '<path d="M7 25L6 7Q6 3 10 6L18 15Q22 13 26 15L34 6Q38 3 38 8L37 25Q43 35 35 44Q43 57 43 68Q44 82 30 82H14Q0 82 1 68Q1 57 9 44Q1 35 7 25Z" fill="currentColor"/>' +
          '<path d="M9 10L10 20L15 16ZM35 10L34 20L29 16Z" fill="#E9BBA5"/>'
        : '<rect class="daily-date-unselected" x="-1.3" y="19" width="46.6" height="63" rx="23.3"/>';
      return '<button type="button" data-daily-date="' + date + '" aria-label="' + esc(label) + '"' +
        (date === selected ? ' aria-current="date"' : '') + '><svg class="daily-date-background" aria-hidden="true" viewBox="0 0 48 88" preserveAspectRatio="xMinYMid meet" xmlns="http://www.w3.org/2000/svg">' +
        background + '</svg><span>' + Utils.getWeekdayName(date).slice(-1) + '</span><strong>' +
        Number(date.slice(-2)) + '</strong><i class="' + (count ? 'has-record' : '') + '" aria-hidden="true"></i></button>';
    }).join('');
  }

  UI.syncDailyQuickFeedFade = function () {
    var track = el('dailyQuickFeedTrack');
    if (!track || !track.clientWidth) return;
    track.parentElement.classList.toggle('has-more', track.scrollWidth - track.clientWidth - track.scrollLeft > 1);
  };

  function renderQuickFeed(items) {
    var candidates = items.filter(function (item) {
      return MP.getCategoryGroup(item.category) !== 'supplies' &&
        Domain.stockExpiryEntries(item).some(function (entry) { return entry.evaluation.status !== 'expired'; });
    });
    function score(item) {
      return (item.isOpened ? (item.openRemainFraction > 0 ? 100 : 60) : 0) + (MP.isFoodCategory(item.category) ? 20 : 0);
    }
    candidates.sort(function (a, b) {
      return score(b) - score(a) || Domain.evaluateItem(a).effectiveDays - Domain.evaluateItem(b).effectiveDays;
    });
    var priorTrack = el('dailyQuickFeedTrack');
    var scrollLeft = priorTrack ? priorTrack.scrollLeft : 0;
    el('dailyQuickFeedBox').innerHTML = candidates.length ? '<p class="daily-support">快捷投喂</p>' +
      '<div class="daily-quick-feed-strip"><div id="dailyQuickFeedTrack" class="filter-chips no-scrollbar">' +
      candidates.slice(0, 5).map(function (item) {
        var sameName = candidates.filter(function (candidate) { return candidate.name === item.name; });
        var suffix = sameName.length > 1
          ? ' · 批次 ' + (sameName.indexOf(item) + 1) + (item.batchCode ? ' · 购入渠道 ' + item.batchCode : item.expDate ? ' · 到期日期 ' + item.expDate : item.location ? ' · ' + item.location : '')
          : '';
        if (Domain.stockExpiryEntries(item).some(function (entry) { return entry.evaluation.status === 'expired'; })) {
          suffix += ' · 含已过期开封件';
        }
        return '<button type="button" class="pill-chip" data-quick-feed-item="' + esc(item.id) + '">' + esc(item.name + suffix) + '</button>';
      }).join('') + '</div></div>' : '';
    el('dailyQuickFeedBox').classList.toggle('hidden-view', !candidates.length);
    var track = el('dailyQuickFeedTrack');
    if (track) {
      track.scrollLeft = scrollLeft;
      track.addEventListener('scroll', UI.syncDailyQuickFeedFade, { passive: true });
      UI.syncDailyQuickFeedFade();
    }
  }

  function parseWeight(text) {
    var value = /^(约\s*)?(\d+(?:\.\d+)?)\s*(kg|千克|g|克)$/i.exec(text);
    if (!value) return null;
    return { grams: Number(value[2]) * (/^(kg|千克)$/i.test(value[3]) ? 1000 : 1), estimated: Boolean(value[1]) };
  }

  function displayAmount(log, allFood) {
    var amount = String(log.amount || '').trim();
    var primary = amount;
    var piece = /^(\d+(?:\.\d+)?)\s*([支包袋盒杯罐瓶粒件份])$/.exec(amount);
    if (piece) primary = quantity(Number(piece[1]), piece[2]);
    var weight = parseWeight(amount);
    if (weight) return { primary: (weight.estimated ? '约' : '') + quantity(weight.grams, '克'), grams: isFood(log) ? weight.grams : null, estimated: weight.estimated };
    if (!isFood(log)) return { primary: primary, grams: null };

    if (!allFood && !categories.includes(log.category)) return { primary: amount, grams: null };

    var product = displayLogProduct(log, true);
    var hint = /\s*[（(]([^（）()]+)[）)]$/.exec(amount);
    var portion = hint ? amount.slice(0, hint.index).trim() : amount;
    if (/^(?:半|\d+(?:\.\d+)?|\d+\s*\/\s*\d+)$/.test(portion)) return { primary: amount, grams: null };
    var packageItem = { unit: log.productUnit || product.unit,
      feedUsageUnit: log.productFeedUsageUnit, feedUsagePerItem: log.productFeedUsagePerItem };
    var specifiedUnit = /(支|包|袋|盒|杯|罐|瓶|粒|件|份)$/.exec(portion);
    if (!packageItem.unit && specifiedUnit) packageItem.unit = specifiedUnit[1];
    var parsed = UI.parseFeedPortion(portion, packageItem);
    var fraction = parsed.valid ? parsed.fraction : parsed.finish ? (log.deductedFrac || log.deductedUnit) : 0;
    var unitWeight = Number(log.productUnitWeightGrams || product.unit_net_weight_g);
    var grams = fraction > 0 && unitWeight > 0 ? fraction * unitWeight : null;
    var approximate = false;
    if (grams === null && hint) {
      var recordedEstimate = parseWeight(hint[1]);
      if (recordedEstimate) { grams = recordedEstimate.grams; approximate = recordedEstimate.estimated; }
    }
    if (grams === null) return { primary: amount, grams: null };
    var estimated = '约' + quantity(grams, '克');
    return log.category === 'can' && specifiedUnit
      ? { primary: portion.replace(/\s+/g, ''), secondary: estimated, grams: grams, estimated: approximate }
      : { primary: estimated, grams: grams, estimated: approximate };
  }
  UI.getFeedingAmount = function (log) { return displayAmount(log, true); };

  function clock(log) {
    var raw = typeof log.time === 'string' ? log.time : '';
    if (!raw && typeof log.timestamp === 'string' && log.timestamp.slice(0, 10) === log.date) raw = log.timestamp.slice(11);
    var value = /^(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(raw);
    if (!value || Number(value[1]) > 23 || Number(value[2]) > 59 || Number(value[3] || 0) > 59) return null;
    return Number(value[1]) * 3600 + Number(value[2]) * 60 + Number(value[3] || 0);
  }

  function recordedTime(log) {
    var match = /^log_(\d{13})_\d{1,4}$/.exec(typeof log.id === 'string' ? log.id : '');
    if (!match) return null;
    var date = new Date(Number(match[1]));
    if (!Number.isFinite(date.getTime())) return null;
    return {
      label: String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0'),
      sortTime: Utils.getNowDateTimeStr(date).replace(' ', 'T') + ':' +
        String(date.getSeconds()).padStart(2, '0')
    };
  }

  function orderedLogs(logs) {
    // Stored newest first. Reverse a copy so equal keys keep entry order.
    return logs.slice().reverse().sort(function (a, b) {
      var care = Number(!isFood(a)) - Number(!isFood(b));
      if (care) return care;
      var aTime = clock(a);
      var bTime = clock(b);
      if (aTime !== null && bTime !== null) return aTime - bTime;
      if (aTime !== null || bTime !== null) return aTime !== null ? -1 : 1;
      var aMeal = slots.indexOf(Utils.normalizeMealSlot(a.mealSlot));
      var bMeal = slots.indexOf(Utils.normalizeMealSlot(b.mealSlot));
      return (aMeal < 0 ? slots.length : aMeal) - (bMeal < 0 ? slots.length : bMeal);
    });
  }

  function renderTotals(rows, isToday) {
    var settings = MP.state.settings.dailyFeedGrams || {};
    var box = el('dailyTotals');
    var shownCategories = categories.concat(rows.some(function (row) { return isFood(row.log) && row.log.category === 'treat'; }) ? ['treat'] : []);
    var totals = { dry: 0, freeze: 0, can: 0, treat: 0 };
    var unknown = 0;
    rows.forEach(function (row) {
      if (!isFood(row.log) || !shownCategories.includes(row.log.category)) return;
      var amount = UI.getFeedingAmount(row.log);
      if (amount.grams === null) unknown++;
      else totals[row.log.category] += amount.grams;
    });
    box.innerHTML = '<div class="daily-heading"><h3 class="daily-card-title">' + (isToday ? '今日合计' : '当日合计') +
      '</h3><span class="daily-support daily-total-meta">' + (isToday ? '对比每日喂食量' : Utils.formatFeedingDate(MP.state.selectedLogDate)) + '</span></div><div class="daily-total-grid">' +
      shownCategories.map(function (key) {
        var target = isToday ? Number(settings[key]) : 0;
        var eaten = totals[key];
        var value = '<strong data-consumed-grams>' + Utils.formatNumber(eaten, 0) + '</strong><span class="daily-total-unit">克</span>';
        var label = '<span class="daily-support">' + MP.CATEGORIES[key].label + '</span>';
        if (!isToday) return '<div class="daily-total-cell">' + label + '<div class="daily-total-values">' +
          value + '</div></div>';
        if (key === 'treat') return '<div class="daily-total-cell">' + label + '<div class="daily-total-values">' +
          value + '</div><div class="daily-total-track" aria-hidden="true"></div></div>';
        if (!(target > 0)) return '<button type="button" class="daily-total-unset" data-forecast-action="settings" data-forecast-category="' + key + '">' +
          label + '<span class="daily-total-values">' + value + '<span class="daily-target">未设目标</span></span>' +
          '<span class="daily-total-track" aria-hidden="true"></span></button>';
        var over = eaten > target;
        return '<div class="daily-total-cell"' + (over ? ' title="超' + quantity(eaten - target, '克') + '"' : '') +
          '>' + label + '<div class="daily-total-values">' + value +
          '<span class="daily-target">/' + quantity(target, '克') + '</span>' +
          (over ? '<span class="daily-total-over">· 超' + quantity(eaten - target, '克') + '</span>' : '') +
          '</div>' +
          '<div class="daily-total-track" aria-hidden="true"><span class="' + (over ? 'is-over' : '') + '" style="width:' +
          Math.min(100, eaten / target * 100) + '%"></span></div></div>';
      }).join('') + '</div>' + (unknown ? '<p class="daily-support">' + quantity(unknown, '条') + '份量无法换算，未计入合计</p>' : '') +
      (isToday && !categories.some(function (key) { return Number(settings[key]) > 0; })
        ? '<button type="button" class="ios-btn-text" data-forecast-action="settings" data-forecast-category="dry">设置每日喂食量，查看每日对比 ›</button>' : '');
  }

  function knownBrand(product) {
    var brand = String(product.brand || '').trim();
    return brand === '未命名' || brand === '未命名品牌' ? '' : brand;
  }

  function recordType(log) {
    var care = Domain.getCareType(log);
    if (log.careProjects?.length || log.careOther || care === 'nursing') return 'nursing';
    return care === 'medication' ? 'medication' : 'food';
  }

  function recordCounts(counts) {
    return Object.keys(recordTypes).filter(function (type) { return counts[type]; }).map(function (type) {
      var label = recordTypes[type];
      return label[0] + ' ' + quantity(counts[type], label[1]);
    }).join(' · ');
  }

  function renderDetails(rows, isToday) {
    var detailOrder = slots.concat('medication', 'nursing');
    var counts = { food: 0, medication: 0, nursing: 0 };
    rows.forEach(function (row) {
      var type = recordType(row.log);
      counts[type]++;
    });
    el('dailyTotalCountBadge').textContent = recordCounts(counts);
    var empty = rows.length ? '' : '<div class="empty-state daily-empty">' +
      '<span>' + (isToday ? '今天还没有记录' : '这天没有记录') +
      '</span><button type="button" class="ios-btn-text" data-daily-add>记一条</button></div>';
    var records = rows.map(function (row) {
      var recorded = recordedTime(row.log);
      var actual = isFood(row.log) ? Utils.normalizeFeedingDateTime(row.log.fedAt) : '';
      var legacyClock = clock(row.log);
      var legacyDate = Utils.normalizeDateStr(row.log.date);
      var legacyTime = legacyClock !== null && legacyDate ? legacyDate + 'T' +
        String(Math.floor(legacyClock / 3600)).padStart(2, '0') + ':' +
        String(Math.floor(legacyClock % 3600 / 60)).padStart(2, '0') + ':' +
        String(legacyClock % 60).padStart(2, '0') : '';
      return {
        log: row.log, amount: row.amount, recorded: recorded, actual: actual,
        sortTime: actual ? actual + ':00' : recorded ? recorded.sortTime : legacyTime
      };
    }).sort(function (a, b) {
      function key(row) {
        var type = recordType(row.log);
        if (type !== 'food') return detailOrder.indexOf(type);
        var slot = Utils.normalizeMealSlot(row.log.mealSlot);
        return detailOrder.indexOf(slots.includes(slot) ? slot : 'other');
      }
      var order;
      if (a.sortTime && b.sortTime) {
        order = a.sortTime < b.sortTime ? -1 : a.sortTime > b.sortTime ? 1 : 0;
      } else if (a.sortTime || b.sortTime) {
        return a.sortTime ? -1 : 1;
      } else {
        order = key(a) - key(b);
      }
      if (order) return order;
      var aId = String(a.log.id || '');
      var bId = String(b.log.id || '');
      if (aId !== bId) return aId < bId ? -1 : 1;
      var aContent = JSON.stringify(a.log);
      var bContent = JSON.stringify(b.log);
      return aContent < bContent ? -1 : aContent > bContent ? 1 : 0;
    }).map(function (row) {
      if (recordType(row.log) !== 'nursing') return renderDetailRow(row);
      var projects = row.log.careProjects?.filter(Boolean) || [];
      if (!projects.length) projects = [row.log.careOther || '护理'];
      return projects.map(function (project) { return renderDetailRow(row, project); }).join('');
    }).join('');
    el('dailyFeedTimeline').innerHTML = empty + (records ? '<div class="daily-record-card"><ul class="daily-records">' + records + '</ul></div>' : '');
    if (detailResizeObserver) detailResizeObserver.disconnect();
    if (global.ResizeObserver) {
      if (!detailResizeObserver) detailResizeObserver = new global.ResizeObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.contentRect.width > 0) adjustRecordTime(entry.target.closest('.daily-record'));
        });
      });
      el('dailyFeedTimeline').querySelectorAll('.has-record-time').forEach(function (amount) {
        detailResizeObserver.observe(amount.closest('.daily-record').querySelector('.daily-record-copy'));
      });
    }
    UI.syncDailyRecordTimes();
  }

  function adjustRecordTime(record) {
    if (!record) return;
    var time = record.querySelector('.daily-record-time');
    var copy = record.querySelector('.daily-record-copy');
    if (!time || !copy || !copy.getBoundingClientRect().width) return;
    record.classList.remove('daily-record--time-wrapped');
    var timeRect = time.getBoundingClientRect();
    var copyRect = copy.getBoundingClientRect();
    function overlaps(rect) {
      return rect.width > 0 && rect.height > 0 &&
        Math.max(rect.left, copyRect.left) < timeRect.right &&
        Math.min(rect.right, copyRect.right) > timeRect.left &&
        rect.top < timeRect.bottom && rect.bottom > timeRect.top;
    }
    var walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    var range = document.createRange();
    var hit = false;
    while (walker.nextNode()) {
      if (!walker.currentNode.textContent.trim()) continue;
      range.selectNodeContents(walker.currentNode);
      if (typeof range.getClientRects === 'function' && Array.from(range.getClientRects()).some(overlaps)) {
        hit = true;
        break;
      }
    }
    if (!hit) hit = Array.from(copy.querySelectorAll('svg, img')).some(function (element) {
      return overlaps(element.getBoundingClientRect());
    });
    record.classList.toggle('daily-record--time-wrapped', hit);
  }

  UI.syncDailyRecordTimes = function () {
    el('dailyFeedTimeline').querySelectorAll('.daily-record').forEach(adjustRecordTime);
  };
  global.addEventListener('resize', UI.syncDailyRecordTimes);

  function renderDetailRow(row, nursingProject) {
    var log = row.log;
    var product = displayLogProduct(log);
    var nursing = recordType(log) === 'nursing';
    var brand = knownBrand(product);
    var thumb = nursing ? '<span class="daily-nursing-icon">' + Utils.nursingProjectIcon(nursingProject) + '</span>' :
      '<img class="daily-record-thumb" ' + dailyPhotoAttributes(log) + ' alt="" loading="lazy">';
    var nameText = nursing ? nursingProject : product.name;
    var name = '<p class="daily-card-title daily-record-name" title="' + esc([nameText, log.note].filter(Boolean).join(' · ')) + '">' +
      (nursing ? thumb : '') + esc(nameText) + '</p>';
    var slot = Utils.mealSlotOptions().find(function (option) { return option.id === Utils.normalizeMealSlot(log.mealSlot); });
    var type = recordType(log);
    var metaLabel = type === 'food' ? (slot?.label || '其他') : recordTypes[type][0];
    var metaIcon = type === 'food' ? (slot?.icon || 'utensils') : 'stethoscope';
    var medicationOutcome = type === 'medication'
      ? '<span class="daily-medication-outcome">' + Utils.formatMedicationOutcome(log.medicationOutcome || '', product.category) + '</span>'
      : '';
    var reminder = nursing ? nursingDetailReminder(log) : detailReminder(log, careInfo(log, product), Utils.getTodayStr());
    var copy = name + (nursing ? '' : '<p class="daily-support daily-record-meta">' + Utils.uiIcon(metaIcon, 14) +
      '<span>' + esc([metaLabel, brand].filter(Boolean).join(' · ')) + medicationOutcome + '</span></p>');
    copy += reminder;
    var amountText = nursing ? (String(log.amount || '').trim() || '1次') : row.amount.primary;
    var amountParts = /^((?:约)?(?:\d[\d,]*(?:\.\d+)?(?:\/\d+)?|半))(\s*[a-zA-Z\u4e00-\u9fff].*)$/.exec(amountText);
    var amountLabel = amountParts ? esc(amountParts[1]) + '<span class="daily-record-unit">' + esc(amountParts[2]) + '</span>' : esc(amountText);
    var timeLabel = row.actual ? '喂食 ' + row.actual.slice(11) : row.recorded ? '记录 ' + row.recorded.label : '';
    var nextDay = row.actual && row.actual.slice(0, 10) === Utils.shiftDaysFromDate(log.date, 1);
    var amount = '<div class="daily-record-amount' + (timeLabel ? ' has-record-time' : '') + '"><strong>' + amountLabel +
      (row.amount.secondary ? '<span class="daily-record-conversion">' + esc(row.amount.secondary) + '</span>' : '') + '</strong>' +
      (timeLabel ? '<span class="daily-record-time" title="' + (row.actual ? '实际喂食时间：' + row.actual.replace('T', ' ') :
        '由记录 ID 推算的创建时间；实际喂食时间未知') + '">' +
        (nextDay ? '<span class="daily-record-next-day">次日</span> ' : '') + timeLabel + '</span>' : '') + '</div>';
    var id = esc(log.id);
    return '<li class="daily-record' + (nursing ? ' daily-record--nursing' : '') + '">' +
      '<span class="daily-record-timeline" aria-hidden="true">' + Utils.uiIcon('paw-print', 14) + '</span>' +
      '<div class="daily-record-content">' + (nursing ? '' : thumb) +
      '<div class="daily-record-copy">' + copy + '</div>' + amount +
      '<details class="daily-record-menu"><summary class="daily-record-more" aria-label="更多操作">' + Utils.uiIcon('more-vertical', 20) + '</summary><div class="daily-record-menu-items">' +
      '<button type="button" data-edit-log="' + id + '">编辑</button><button type="button" data-del-log="' + id + '">删除</button></div></details></div></li>';
  }

  function nursingDetailReminder(log) {
    var today = Utils.getTodayStr();
    var due = Utils.formatRelativeYearDate(log.nextDueDate, today);
    var days = Utils.diffDaysFromToday(log.nextDueDate, today);
    if (!due || days === null) return '';
    var relative = days === 0 ? '今天' : days > 0 ? days + '天后' : '已逾期 ' + -days + ' 天';
    return '<p class="daily-support daily-reminder" data-reminder-tone="' + reminderTone(days) + '">' + bell +
      '<span>下次 ' + esc(due) + ' · ' + esc(relative) + '</span></p>';
  }

  function groupedLogs() {
    var map = new Map();
    MP.state.logs.forEach(function (log) {
      if (!map.has(log.date)) map.set(log.date, []);
      map.get(log.date).push(log);
    });
    return map;
  }

  function careSummary(logs, type) {
    var entries = new Map();
    orderedLogs(logs).forEach(function (log) {
      if (recordType(log) !== type) return;
      var names = type === 'nursing'
        ? (log.careProjects?.length ? log.careProjects : [log.careOther || '护理'])
        : [displayLogProduct(log).name];
      Array.from(new Set(names)).forEach(function (name) {
        var key = type === 'nursing' ? name : log.itemId ? 'id:' + log.itemId : JSON.stringify([log.brand || '', name]);
        var entry = entries.get(key);
        if (entry) entry.count++;
        else entries.set(key, { name: name, count: 1 });
      });
    });
    return Array.from(entries.values(), function (entry) {
      return entry.name + (entry.count > 1 ? ' ×' + entry.count : '');
    }).join(' · ');
  }

  function historySummary(logs, date, today) {
    var foods = logs.filter(isFood);
    var foodNames = new Map();
    foods.forEach(function (log) {
      var product = displayLogProduct(log);
      var key = log.itemId ? 'id:' + log.itemId : JSON.stringify([log.brand || '', log.name || '']);
      if (!foodNames.has(key)) foodNames.set(key, product.name);
    });
    var preview = MP.Storage.getPreviewSources();
    var mixed = Boolean(preview && preview.mixed);
    var totals = categories.concat('treat').map(function (category) {
      var matches = foods.filter(function (log) { return log.category === category; });
      if (!matches.length) return '';
      var amounts = matches.map(UI.getFeedingAmount);
      var known = amounts.filter(function (amount) { return amount.grams !== null; });
      var grams = known.reduce(function (sum, amount) { return sum + amount.grams; }, 0);
      var text = MP.CATEGORIES[category].label;
      if (known.length) text += ' ' + (known.some(function (amount) { return amount.estimated; }) ? '约' : '') + quantity(grams, '克');
      if (known.length !== amounts.length) text += '（部分份量无法换算）';
      var target = Number(MP.state.settings.dailyFeedGrams?.[category]);
      if (date === today && known.length === amounts.length && !amounts.some(function (amount) { return amount.estimated; }) &&
          target > 0 && grams > target) text += ' · 超' + quantity(grams - target, '克');
      return text;
    }).filter(Boolean);
    var care = careSummary(logs, 'nursing');
    var medication = careSummary(logs, 'medication');
    var html = '';
    if (foods.length) {
      html += '<span class="daily-history-totals">' + esc(mixed ? '数据来源不一致，合计暂不可用' :
        totals.concat(quantity(foods.length, '次')).join(' · ')) + '</span>';
      var names = Array.from(foodNames.values());
      html += '<span class="daily-history-foods"><span class="daily-history-food-name" title="' + esc(names[0]) + '">' + esc(names[0]) +
        '</span>' + (names.length > 1 ? '<span class="daily-history-food-count"> 等' + names.length + '种</span>' : '') + '</span>';
      if (care || medication) html += '<span class="daily-history-tags">' +
        (care ? '<span class="daily-history-tag">' + esc(care) + '</span>' : '') +
        (medication ? '<span class="daily-history-tag">' + esc(medication) + '</span>' : '') + '</span>';
    } else {
      html += '<span class="daily-history-projects">' + esc([care, medication].filter(Boolean).join(' · ')) + '</span>';
    }
    return html + (date === today ? '<span class="daily-history-today">今天</span>' : '');
  }

  function renderHistory(logsByDate, today) {
    var days = [];
    var availableTypes = new Set();
    Array.from(logsByDate.keys()).sort().reverse().forEach(function (date) {
      var matches = logsByDate.get(date).filter(function (log) {
        var type = recordType(log);
        availableTypes.add(type);
        if (historyFilter !== 'all' && historyFilter !== type) return false;
        return true;
      });
      if (matches.length) days.push({ date: date, logs: matches });
    });
    el('dailyHistoryCount').textContent = quantity(days.length, '天') + '有' + (recordTypes[historyFilter]?.[0] || '') + '记录';
    el('dailyHistoryFilters').querySelectorAll('button').forEach(function (button) {
      var active = button.dataset.dailyHistoryFilter === historyFilter;
      button.classList.toggle('active', active);
      button.classList.toggle('is-empty', button.dataset.dailyHistoryFilter !== 'all' && !availableTypes.has(button.dataset.dailyHistoryFilter));
      button.setAttribute('aria-pressed', String(active));
    });
    var monthCounts = new Map();
    days.forEach(function (day) {
      var month = day.date.slice(0, 7);
      monthCounts.set(month, (monthCounts.get(month) || 0) + 1);
    });
    var visibleMonths = new Map();
    days.slice(0, historyLimit).forEach(function (day) {
      var ym = day.date.slice(0, 7);
      if (!visibleMonths.has(ym)) visibleMonths.set(ym, []);
      visibleMonths.get(ym).push(day);
    });
    el('dailyHistoryList').innerHTML = Array.from(visibleMonths, function (entry) {
      return '<section><div class="daily-heading daily-detail-heading"><h3 class="daily-card-title">' +
        esc(Utils.formatMonthLabel(entry[0])) + '</h3><span class="daily-support">' + quantity(monthCounts.get(entry[0]), '天') +
        '</span></div><div class="daily-history-days">' + entry[1].map(function (day) {
          return '<button type="button" class="ios-card daily-history-day" data-daily-history-date="' + esc(day.date) + '">' +
            '<span class="daily-history-date"><strong>' + Number(day.date.slice(-2)) + '</strong><span>' + Utils.getWeekdayName(day.date) + '</span></span>' +
            '<span class="daily-history-copy">' + historySummary(day.logs, day.date, today) + '</span>' +
            '<span class="daily-support" aria-hidden="true">›</span></button>';
        }).join('') + '</div></section>';
    }).join('') || '<p class="empty-state">没有' + (recordTypes[historyFilter]?.[0] || '每日') + '记录</p>';
    el('dailyHistoryMore').classList.toggle('hidden-view', days.length <= historyLimit);
    el('dailyHistoryEnd').classList.toggle('hidden-view', !days.length || days.length > historyLimit);
  }

  UI.openDailyHistory = function () {
    showingHistory = true;
    UI.renderDailyView();
    window.scrollTo(0, historyScroll);
  };

  UI.closeDailyHistory = function () {
    historyScroll = window.scrollY || 0;
    showingHistory = false;
    UI.renderDailyView();
    window.scrollTo(0, 0);
  };

  UI.filterDailyHistory = function (filter) {
    if (filter === historyFilter) return;
    historyFilter = filter;
    historyLimit = PAGE_SIZE;
    historyScroll = 0;
    UI.renderDailyView();
    window.scrollTo(0, 0);
  };

  UI.loadMoreDailyHistory = function () {
    historyLimit += PAGE_SIZE;
    UI.renderDailyView();
  };

  UI.renderDailyView = function () {
    var today = Utils.getLocalTodayStr();
    var selected = MP.state.selectedLogDate || today;
    var logs = groupedLogs();
    el('dailyHome').classList.toggle('hidden-view', showingHistory);
    el('dailyHistory').classList.toggle('hidden-view', !showingHistory);
    var currentPreview = MP.Storage.getPreviewSources();
    var missingLogs = Boolean(currentPreview && currentPreview.logs === '无法核对');
    el('dailyWeekDays').classList.toggle('hidden-view', missingLogs);
    if (missingLogs) {
      el('dailyTotals').textContent = '每日记录无法核对。';
      el('dailyQuickFeedBox').replaceChildren();
      el('dailyTotalCountBadge').textContent = '无法核对';
      el('dailyFeedTimeline').textContent = '每日记录无法核对。';
      el('dailyHistoryCount').textContent = '每日记录无法核对。';
      el('dailyHistoryList').textContent = '每日记录无法核对。';
      el('dailyHistoryMore').classList.add('hidden-view');
      el('dailyHistoryEnd').textContent = '每日记录无法核对。';
      return;
    }
    if (showingHistory) { renderHistory(logs, today); return; }
    UI.syncDailyWeek(selected);
    el('dailyDateLabel').textContent = dateLabel(selected);
    renderWeek(logs, selected, today);
    var preview = MP.Storage.getPreviewSources();
    var mixed = Boolean(preview && preview.mixed);
    if (mixed) el('dailyQuickFeedBox').replaceChildren();
    else renderQuickFeed(MP.state.items);
    var rows = (logs.get(selected) || []).slice().reverse().map(function (log) { return { log: log, amount: displayAmount(log) }; });
    if (mixed) el('dailyTotals').textContent = '数据来源不一致或无法核对，统计暂不可用。';
    else renderTotals(rows, selected === today);
    renderDetails(rows, selected === today);
  };
})(typeof window !== 'undefined' ? window : globalThis);
