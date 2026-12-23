/* Meow Pantry shared modal lifecycle, focus management, and keyboard accessibility */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var UI = MP.UI = MP.UI || {};
  var modalReturnFocus = new WeakMap();
  var modalAccessibilityReady = false;
  var pendingConfirmFn = null;
  var pendingAlternativeFn = null;
  var pendingCancelFn = null;

  function getVisibleModals() {
    return Array.prototype.filter.call(document.querySelectorAll('.modal-backdrop[role="dialog"]'), function (modal) {
      return !modal.classList.contains('hidden-view');
    });
  }

  function getFocusableElements(modal) {
    return Array.prototype.filter.call(modal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]):not([hidden]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ), function (el) {
      return !el.closest('.hidden-view');
    });
  }

  UI.showModal = function (modalId, preferredFocusId) {
    var modal = document.getElementById(modalId);
    if (!modal) return;
    modalReturnFocus.set(modal, document.activeElement);
    modal.classList.remove('hidden-view');
    document.body.classList.add('modal-open');
    modal.querySelectorAll('[data-note-field]').forEach(function (field) { UI.syncNoteField(field, false); });
    var preferred = preferredFocusId ? document.getElementById(preferredFocusId) : null;
    var focusable = getFocusableElements(modal);
    var target = preferred && !preferred.disabled ? preferred : focusable[0];
    if (target) global.setTimeout(function () { target.focus(); }, 0);
  };
  UI.hideModal = function (modalId) {
    var modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.add('hidden-view');
    if (!getVisibleModals().length) document.body.classList.remove('modal-open');
    var returnTarget = modalReturnFocus.get(modal);
    modalReturnFocus.delete(modal);
    if (returnTarget && typeof returnTarget.focus === 'function' && document.contains(returnTarget)) {
      global.setTimeout(function () { returnTarget.focus(); }, 0);
    }
  };

  UI.initModalAccessibility = function () {
    if (modalAccessibilityReady) return;
    modalAccessibilityReady = true;
    document.addEventListener('keydown', function (event) {
      var visible = getVisibleModals();
      var modal = visible[visible.length - 1];
      if (!modal) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        var closers = {
          pantryDetailBackdrop: UI.closePantryDetail,
          confirmModalBackdrop: UI.closeConfirm,
          flavorOpenModalBackdrop: UI.closeFlavorOpenModal,
          itemModalBackdrop: UI.requestCloseItemModal,
          feedModalBackdrop: UI.requestCloseFeedModal,
          historyModalBackdrop: UI.closeStockHistoryModal,
          photoPreviewBackdrop: UI.closeLightbox,
          medicalPhotoBackdrop: function () { MP.CatProfileUI.closeMedicalPhoto(); },
          followUpSheetBackdrop: function () { MP.CatProfileUI.closeFollowUpSheet(); }
        };
        if (closers[modal.id]) closers[modal.id]();
        return;
      }
      if (event.key !== 'Tab') return;
      var focusable = getFocusableElements(modal);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  };

  UI.syncRedemptionPortion = function () {
    var stock = document.getElementById('confirmStockQuantity');
    var input = document.getElementById('confirmMealQuantity');
    var multiple = Number(stock.value) > 1;
    var visible = multiple && document.getElementById('confirmExtraCheckbox').checked;
    document.getElementById('confirmMealQuantityWrap').classList.toggle('hidden-view', !visible);
    input.max = multiple ? stock.value : '';
    input.value = '';
  };

  /* ===== 滚动与固定（DESIGN-SYSTEM.md §22）：整页表单 / 弹窗共用，不要每页单独写 ===== */
  var KEYBOARD_FIELD = 'input:not([type]), input[type="text"], input[type="search"], input[type="number"], input[type="tel"], input[type="email"], input[type="url"], input[type="password"], textarea';

  /* 悬浮返回按钮：吊牌卡完全离开视口后（IntersectionObserver）淡入，回到视口内淡出；不显示标题。opts: button, tag, root(滚动容器，缺省为视口), onBack */
  UI.mountFormFloatBack = function (opts) {
    var button = opts.button, tag = opts.tag;
    if (!button || !tag || !global.IntersectionObserver) return null;
    function show(visible) {
      button.classList.toggle('is-visible', visible);
      button.tabIndex = visible ? 0 : -1;
      button.setAttribute('aria-hidden', String(!visible));
    }
    var tagGone = false, anchorVisible = false, scrolledDown = false;
    function update() { show(tagGone && !anchorVisible && !scrolledDown); }
    /* 往下滚时收起、往上滑时再出现：悬浮钮不压住正在读的卡片标题和输入框 */
    var scroller = opts.root || global;
    var lastTop = null;
    function onScroll() {
      var top = opts.root ? opts.root.scrollTop : (global.scrollY || 0);
      if (lastTop !== null && Math.abs(top - lastTop) > 4) {
        scrolledDown = top > lastTop;
        update();
      }
      if (lastTop === null || Math.abs(top - lastTop) > 4) lastTop = top;
    }
    scroller.addEventListener('scroll', onScroll, { passive: true });
    var observer = new global.IntersectionObserver(function (entries) {
      var entry = entries[entries.length - 1];
      var top = entry.rootBounds ? entry.rootBounds.top : 0;
      // 页面还没显示时量到的高度是 0，不算「吊牌已滚出」，否则一打开就先闪出圆形返回
      var rect = entry.boundingClientRect;
      tagGone = !entry.isIntersecting && rect.height > 0 && rect.bottom <= top + 1;
      update();
    }, { root: opts.root || null, threshold: 0 });
    observer.observe(tag);
    /* 页内「‹ 返回」还看得见时，悬浮返回不显示：避免两个 ‹ 叠在左上角 */
    if (opts.anchor) {
      var anchorObserver = new global.IntersectionObserver(function (entries) {
        anchorVisible = entries[entries.length - 1].isIntersecting;
        update();
      }, { root: opts.root || null, threshold: 0 });
      anchorObserver.observe(opts.anchor);
      var disconnectTag = observer.disconnect.bind(observer);
      observer.disconnect = function () { disconnectTag(); anchorObserver.disconnect(); };
    }
    var disconnectBase = observer.disconnect.bind(observer);
    observer.disconnect = function () { disconnectBase(); scroller.removeEventListener('scroll', onScroll); };
    button.addEventListener('click', function () { if (opts.onBack) opts.onBack(); });
    return observer;
  };

  /* ===== 页面路由：整页表单是独立视图。进入时记住上一页滚动位置并 pushState，上一页整体隐藏；
     系统返回 / 左滑触发 onBack（有未保存内容先确认），「‹ 返回」走同一套逻辑；回到上一页时恢复滚动位置 ===== */
  var pageEntry = null;
  var ignorePopUntil = 0;
  function finishPage(entry, alreadyPopped) {
    if (pageEntry !== entry) return;
    pageEntry = null;
    document.body.classList.remove('form-page-open');
    delete document.body.dataset.pageRoute;
    if (!alreadyPopped && global.history && global.history.back) {
      ignorePopUntil = Date.now() + 600;
      global.history.back();
    }
    var restore = function () { global.scrollTo(0, entry.scrollY); };
    if (global.requestAnimationFrame) global.requestAnimationFrame(restore); else restore();
  }
  UI.enterPage = function (id, onBack) {
    if (pageEntry) {
      pageEntry.id = id;
      pageEntry.onBack = onBack;
      if (pageEntry.popped) { pageEntry.popped = false; global.history.pushState({ mpPage: id }, ''); }
      return;
    }
    pageEntry = { id: id, onBack: onBack, scrollY: global.scrollY || 0, popped: false };
    global.history.pushState({ mpPage: id }, '');
    document.body.classList.add('form-page-open');
    document.body.dataset.pageRoute = id;
    global.scrollTo(0, 0);
  };
  UI.leavePage = function () {
    if (pageEntry) finishPage(pageEntry, pageEntry.popped);
  };
  UI.initPageRoutes = function () {
    global.addEventListener('popstate', function () {
      if (Date.now() < ignorePopUntil) { ignorePopUntil = 0; return; }
      var entry = pageEntry;
      if (!entry) return;
      entry.popped = true;
      entry.onBack({
        stay: function () {
          if (pageEntry !== entry) return;
          entry.popped = false;
          global.history.pushState({ mpPage: entry.id }, '');
        }
      });
    });
  };

  /* 弹窗：内容滚动后标题行下方出现 1px 分隔线 */
  UI.bindScrollDivider = function (scroller, header) {
    if (!scroller || !header) return;
    header.classList.add('has-scroll-divider');
    var sync = function () { header.classList.toggle('is-scrolled', scroller.scrollTop > 2); };
    scroller.addEventListener('scroll', sync, { passive: true });
    sync();
  };

  /* 键盘：文本框聚焦时（触屏设备）隐藏页面底栏，收起后恢复；弹出后把当前输入框滚到可见位置 */
  /* 备注（共通式样，DESIGN-SYSTEM.md §10）：空 → 虚线添加行；编辑中 → 橙边框 + 字数；已填 → 米色框 + 铅笔 */
  /* 量高度会强制整页排版，一次打开表单会调用很多次：看不见的框不量，内容、状态和窗口宽度都没变的也不重量 */
  var measuredNotes = new WeakMap();
  var noteLayoutEpoch = 0;
  if (global.addEventListener) global.addEventListener('resize', function () { noteLayoutEpoch++; });
  UI.syncNoteField = function (field, editing) {
    var input = field.querySelector('textarea');
    var value = input.value;
    var max = Number(input.dataset.noteMax) || (input.maxLength > 0 ? input.maxLength : 0);
    field.classList.toggle('is-editing', Boolean(editing));
    field.classList.toggle('is-empty', !editing && !value.trim());
    field.classList.toggle('is-filled', !editing && Boolean(value.trim()));
    var count = field.querySelector('[data-note-count]');
    var countText = max ? value.length + '/' + max : value.length + ' 字';
    if (count.textContent !== countText) count.textContent = countText;
    // 空的备注只显示「添加」行；隐藏的弹窗由 UI.showModal 显示后再量。
    if ((!editing && !value.trim()) || field.closest('.hidden-view')) return;
    var key = noteLayoutEpoch + (editing ? '|1|' : '|0|') + value;
    if (measuredNotes.get(input) === key) return;
    input.style.height = 'auto';
    var height = input.scrollHeight;
    if (!height) { measuredNotes.delete(input); return; }
    input.style.height = height + 'px';
    measuredNotes.set(input, key);
  };

  // Re-measure every note that is not being edited, e.g. after a form is rendered or becomes visible.
  UI.syncNoteFields = function (root) {
    root.querySelectorAll('[data-note-field]:not(.is-editing)').forEach(function (field) { UI.syncNoteField(field, false); });
  };

  // Delegated, so forms rendered later need no wiring of their own.
  UI.bindNoteFields = function () {
    function fieldOf(target) {
      return target.matches && target.matches('[data-note-field] textarea') ? target.closest('[data-note-field]') : null;
    }
    document.addEventListener('click', function (ev) {
      var button = ev.target.closest && ev.target.closest('[data-note-add], [data-note-edit], [data-note-done]');
      if (!button) return;
      var field = button.closest('[data-note-field]');
      var input = field.querySelector('textarea');
      if (button.hasAttribute('data-note-done')) { input.blur(); UI.syncNoteField(field, false); return; }
      UI.syncNoteField(field, true);
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
    ['focusin', 'input'].forEach(function (type) {
      document.addEventListener(type, function (ev) {
        var field = fieldOf(ev.target);
        if (field) UI.syncNoteField(field, true);
      });
    });
    document.addEventListener('focusout', function (ev) {
      var field = fieldOf(ev.target);
      if (field) setTimeout(function () { if (document.activeElement !== ev.target) UI.syncNoteField(field, false); }, 0);
    });
    document.addEventListener('toggle', function (ev) {
      if (ev.target.open && ev.target.querySelectorAll) UI.syncNoteFields(ev.target);
    }, true);
  };

  UI.bindFormKeyboard = function () {
    var coarse = Boolean(global.matchMedia && global.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in global;
    var timer = 0;
    document.addEventListener('focusin', function (ev) {
      var field = ev.target;
      if (!field.matches || !field.matches(KEYBOARD_FIELD)) return;
      clearTimeout(timer);
      if (coarse && field.closest('#itemModalBackdrop, #viewProfile')) document.body.classList.add('has-keyboard');
      if (field.closest('#itemModalBackdrop, #viewProfile, #feedModalBackdrop, .weight-sheet')) {
        setTimeout(function () {
          if (document.activeElement === field && field.scrollIntoView) field.scrollIntoView({ block: 'center' });
        }, 300);
      }
    });
    document.addEventListener('focusout', function () {
      timer = setTimeout(function () {
        var active = document.activeElement;
        if (!(active && active.matches && active.matches(KEYBOARD_FIELD))) document.body.classList.remove('has-keyboard');
      }, 100);
    });
    var viewport = global.visualViewport;
    if (viewport) {
      viewport.addEventListener('resize', function () {
        if (viewport.height > global.innerHeight * 0.85) document.body.classList.remove('has-keyboard');
        else if (coarse && document.activeElement && document.activeElement.matches && document.activeElement.matches(KEYBOARD_FIELD) &&
          document.activeElement.closest('#itemModalBackdrop, #viewProfile')) document.body.classList.add('has-keyboard');
      });
    }
  };

  /* 底部弹窗下滑关闭：在抓手 / 标题区按下后向下拖过 90px（且竖向为主）就触发 onClose */
  /* Scroll-row edge fades (DESIGN-SYSTEM.md §16): no scroll listener, no scrollLeft maths. Two 1px sentinels sit at the ends of the
     row; an IntersectionObserver rooted at the row (threshold 1) says whether each end is fully visible, and the row gets
     .fade-left / .fade-right accordingly. Re-render (innerHTML) drops the sentinels, so a MutationObserver puts them back. */
  var scrollFades = new WeakMap();
  UI.bindScrollFade = function (row) {
    if (!row || scrollFades.has(row) || typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
    var start = document.createElement('span');
    var end = document.createElement('span');
    [[start, 'start'], [end, 'end']].forEach(function (pair) {
      pair[0].className = 'scroll-sentinel';
      pair[0].setAttribute('data-sentinel', pair[1]);
      pair[0].setAttribute('aria-hidden', 'true');
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var visible = entry.isIntersecting && entry.intersectionRatio >= 0.99;
        row.classList.toggle(entry.target === start ? 'fade-left' : 'fade-right', !visible);
      });
    }, { root: row, threshold: [0.99, 1] });
    var mo;
    function attach() {
      if (mo) mo.disconnect();
      if (row.firstChild !== start) row.insertBefore(start, row.firstChild);
      if (row.lastChild !== end) row.appendChild(end);
      io.disconnect();
      io.observe(start);
      io.observe(end);
      if (mo) mo.observe(row, { childList: true });
    }
    mo = new MutationObserver(function () {
      if (row.firstChild !== start || row.lastChild !== end) attach();
    });
    attach();
    scrollFades.set(row, { io: io, mo: mo, start: start, end: end });
  };
  UI.bindScrollFades = function () {
    document.querySelectorAll('.filter-chips, #dailyQuickFeedTrack, #feedPortionChips').forEach(UI.bindScrollFade);
  };

  /* .hscroll 三层横向滚动组件（controls.css 16b）：track 内容首尾放占位元素（宽 --hscroll-inset）和 1px 哨兵；
     IntersectionObserver（root 为 track，threshold 0.99，rootMargin 0）判断两端是否可见，给外层 .hscroll 加减 .fade-left / .fade-right。
     innerHTML 重绘会清掉首尾元素，MutationObserver 补回。没有 scroll 监听，不算 scrollLeft。 */
  var hscrolls = new WeakMap();
  UI.bindHScroll = function (outer) {
    var track = outer && outer.querySelector('.hscroll-track');
    if (!track || hscrolls.has(outer) || typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
    function make(className, attr, value) {
      var node = document.createElement('span');
      node.className = className;
      node.setAttribute(attr, value);
      node.setAttribute('aria-hidden', 'true');
      return node;
    }
    var nodes = {
      sentinelStart: make('hscroll-sentinel', 'data-sentinel', 'start'),
      spacerStart: make('hscroll-spacer', 'data-spacer', 'start'),
      spacerEnd: make('hscroll-spacer', 'data-spacer', 'end'),
      sentinelEnd: make('hscroll-sentinel', 'data-sentinel', 'end')
    };
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        var visible = entry.isIntersecting && entry.intersectionRatio >= 0.99;
        outer.classList.toggle(entry.target === nodes.sentinelStart ? 'fade-left' : 'fade-right', !visible);
      });
    }, { root: track, rootMargin: '0px', threshold: [0.99] });
    var mo;
    function intact() {
      return track.firstChild === nodes.sentinelStart && track.firstChild.nextSibling === nodes.spacerStart &&
        track.lastChild === nodes.sentinelEnd && track.lastChild.previousSibling === nodes.spacerEnd;
    }
    function attach() {
      mo.disconnect();
      [nodes.sentinelStart, nodes.spacerStart].reverse().forEach(function (node) { track.insertBefore(node, track.firstChild); });
      track.appendChild(nodes.spacerEnd);
      track.appendChild(nodes.sentinelEnd);
      io.disconnect();
      io.observe(nodes.sentinelStart);
      io.observe(nodes.sentinelEnd);
      mo.observe(track, { childList: true });
    }
    mo = new MutationObserver(function () { if (!intact()) attach(); });
    attach();
    hscrolls.set(outer, { io: io, mo: mo, nodes: nodes, track: track });
  };
  UI.bindHScrolls = function () {
    document.querySelectorAll('.hscroll').forEach(UI.bindHScroll);
  };

  UI.bindSheetSwipeClose = function (sheet, onClose) {
    if (!sheet) return;
    var startX = 0, startY = 0, tracking = false;
    sheet.addEventListener('touchstart', function (ev) {
      var zone = ev.target.closest('.sheet-swipe-zone');
      tracking = Boolean(zone) && !ev.target.closest('button, a, input, select, textarea, summary') && sheet.scrollTop <= 0;
      if (tracking) { startX = ev.touches[0].clientX; startY = ev.touches[0].clientY; }
    }, { passive: true });
    sheet.addEventListener('touchend', function (ev) {
      if (!tracking) return;
      tracking = false;
      var touch = ev.changedTouches[0];
      var dy = touch.clientY - startY, dx = touch.clientX - startX;
      if (dy > 90 && dy > Math.abs(dx) * 1.5) onClose();
    }, { passive: true });
  };

  UI.openConfirm = function (title, message, okLabel, onConfirm, extraOpt) {
    extraOpt = extraOpt || {};
    var deleteLog = extraOpt.deleteLog;
    var discardOpt = extraOpt.discard;
    var backupConfirm = Boolean(extraOpt.backupConfirm);
    var accentConfirm = backupConfirm || extraOpt.confirmTone === 'accent';
    var openDateItem = extraOpt.openDateItem;
    var confirmBackdrop = document.getElementById('confirmModalBackdrop');
    confirmBackdrop.classList.toggle('confirm-delete-log', Boolean(deleteLog));
    confirmBackdrop.classList.toggle('confirm-open-action', extraOpt.confirmTone === 'accent');
    confirmBackdrop.classList.toggle('confirm-backup', backupConfirm);
    confirmBackdrop.classList.toggle('confirm-unsaved', Boolean(extraOpt.unsaved));
    confirmBackdrop.classList.toggle('confirm-discard', Boolean(discardOpt));
    var subtitle = confirmBackdrop.querySelector('.delete-log-subtitle');
    subtitle.textContent = discardOpt ? '只扣库存，不记录喂食，丢掉后不能撤回' : deleteLog ? '删除后无法恢复' : '';
    // Product row shared by 删除喂食记录 and 丢弃过期库存: photo (or the category's drawing), name, one line of facts.
    var record = deleteLog || (discardOpt && discardOpt.card);
    confirmBackdrop.querySelector('.delete-log-record').classList.toggle('hidden-view', !record);
    if (record) {
      document.getElementById('deleteLogCategoryIcon').innerHTML = record.cover
        ? '<img ' + MP.Utils.photoAttributes(record.cover, record.item) + ' alt="">' : MP.Utils.getCategoryIcon(record.category);
      document.getElementById('deleteLogName').textContent = record.name;
      document.getElementById('deleteLogMeta').textContent = record.meta;
      document.getElementById('deleteLogAmount').innerHTML = deleteLog
        ? MP.Utils.escapeHtml(deleteLog.amount) : '<span class="pill pill--m pill--danger">已过期</span>';
    }
    document.getElementById('deleteLogRestoreAmount').textContent = deleteLog ? deleteLog.restore : '';
    // Read-only facts the question is about: [{label, value, note, accent, long}], one row each; long puts the value on its own line (DESIGN-SYSTEM.md §5.0).
    var facts = extraOpt.facts || [];
    var factList = document.getElementById('confirmFacts');
    factList.innerHTML = facts.map(function (fact) {
      return '<div class="sheet-card-row confirm-fact' + (fact.long ? ' is-long' : '') + '"><span>' + MP.Utils.escapeHtml(fact.label) + '</span><strong' +
        (fact.accent ? ' class="is-accent"' : '') + '>' + MP.Utils.escapeHtml(fact.value) +
        (fact.note ? '<small>' + MP.Utils.escapeHtml(fact.note) + '</small>' : '') + '</strong></div>';
    }).join('');
    factList.classList.toggle('hidden-view', !facts.length);
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmMessage').textContent = message;
    document.getElementById('confirmOkBtn').textContent = okLabel || '确定';
    document.getElementById('confirmOkBtn').disabled = false;
    document.getElementById('confirmOkBtn').classList.toggle('ios-btn-primary', accentConfirm);
    document.getElementById('confirmOkBtn').classList.toggle('ios-btn-danger-solid', !accentConfirm);
    var extraWrap = document.getElementById('confirmExtraOptionWrap');
    var extraChk = document.getElementById('confirmExtraCheckbox');
    var extraLbl = document.getElementById('confirmExtraLabel');
    if (extraOpt && extraOpt.label) {
      extraWrap.classList.remove('hidden-view');
      extraChk.checked = Boolean(extraOpt.defaultChecked);
      extraLbl.innerHTML = MP.Utils.iconLabel(extraOpt.icon, extraOpt.label);
    } else {
      extraWrap.classList.add('hidden-view');
      extraChk.checked = false;
    }
    var stock = document.getElementById('confirmStockQuantity');
    var redemption = extraOpt && extraOpt.redemption;
    stock.options.length = 0;
    if (redemption) {
      if (redemption.quantity > 1 && !redemption.all) stock.add(new Option('1' + redemption.unit, '1'));
      stock.add(new Option('全部 ' + redemption.quantity + redemption.unit, redemption.quantity));
    }
    document.getElementById('confirmStockQuantityWrap').classList.toggle('hidden-view', !redemption || stock.options.length < 2);
    document.getElementById('confirmMealQuantityLabel').textContent = redemption
      ? '实际' + (extraOpt.medicationUsageMode ? '用' : '吃') + '了几' + redemption.unit : '';
    document.getElementById('confirmMedicationUsageModeWrap').classList.toggle('hidden-view', !extraOpt.medicationUsageMode);
    document.getElementById('confirmMedicationUsageMode').value = '';
    var discard = extraOpt && extraOpt.discard;
    var discardWrap = document.getElementById('confirmDiscardQuantityWrap');
    var discardInput = document.getElementById('confirmDiscardQuantity');
    discardWrap.classList.toggle('hidden-view', !discard);
    if (discard) {
      document.getElementById('confirmDiscardQuantityLabel').textContent = '丢弃数量';
      discardInput.value = String(discard.quantity);
      discardInput.max = String(discard.quantity);
      discardInput.min = discard.whole ? '1' : '0.01';
      discardInput.step = discard.whole ? '1' : '0.01';
      discardInput.readOnly = Boolean(discard.fixed);
      document.getElementById('confirmDiscardMax').textContent = '最多 ' + MP.Utils.formatQuantity(discard.quantity, discard.unit);
      document.getElementById('confirmDiscardUnit').textContent = discard.unit || '';
      UI.syncDiscardStepper();
    }
    var restoreWrap = document.getElementById('confirmRestoreModeWrap');
    restoreWrap.classList.toggle('hidden-view', !(extraOpt && extraOpt.restoreMode));
    if (extraOpt && extraOpt.restoreMode) restoreWrap.querySelector('[value="merge"]').checked = true;
    var openDateWrap = document.getElementById('confirmOpenDateWrap');
    confirmBackdrop.classList.toggle('confirm-open-date', Boolean(openDateItem));
    if (openDateItem) {
      var openCategory = MP.CATEGORIES[openDateItem.category];
      subtitle.textContent = [[openDateItem.name, MP.Utils.formatInventoryItemSpec(openDateItem)].filter(Boolean).join(' '),
        openCategory && openCategory.label].filter(Boolean).join(' · ');
      openDateWrap.classList.remove('hidden-view');
      UI.prepareOpenDatePicker(openDateWrap, extraOpt.openDateItem, extraOpt.openDate || MP.Utils.getTodayStr());
    } else {
      openDateWrap.classList.add('hidden-view');
      openDateWrap.dataset.itemId = '';
    }
    UI.syncRedemptionPortion();
    var optionRow = document.getElementById('confirmOptionRow');
    optionRow.classList.toggle('hidden-view', !optionRow.querySelector(':scope > :not(.hidden-view)'));
    var card = document.getElementById('confirmCard');
    card.classList.toggle('hidden-view', !card.querySelector(':scope > :not(.hidden-view)'));
    pendingConfirmFn = onConfirm;
    pendingAlternativeFn = extraOpt && extraOpt.onAlternative;
    pendingCancelFn = extraOpt && extraOpt.onCancel;
    document.getElementById('confirmCancelBtn').textContent = (extraOpt && extraOpt.alternativeLabel) || '取消';
    UI.showModal('confirmModalBackdrop', (discard || (extraOpt && extraOpt.restoreMode)) ? 'confirmCancelBtn' : 'confirmOkBtn');
  };

  UI.syncDiscardStepper = function () {
    var input = document.getElementById('confirmDiscardQuantity');
    var value = Number(input.value);
    var min = Number(input.min) || 0;
    var max = Number(input.max);
    var buttons = document.querySelectorAll('#confirmDiscardQuantityWrap [data-discard-step]');
    buttons[0].disabled = input.readOnly || !(value > min);
    buttons[1].disabled = input.readOnly || !(value < max);
  };

  document.addEventListener('click', function (ev) {
    var button = ev.target.closest && ev.target.closest('[data-discard-step]');
    if (!button || button.disabled) return;
    var input = document.getElementById('confirmDiscardQuantity');
    var step = Number(input.step) || 1;
    var next = Number(input.value) + Number(button.dataset.discardStep) * step;
    next = Math.min(Number(input.max), Math.max(Number(input.min), Math.round(next * 100) / 100));
    input.value = String(next);
    UI.syncDiscardStepper();
  });
  document.addEventListener('input', function (ev) {
    if (ev.target && ev.target.id === 'confirmDiscardQuantity') UI.syncDiscardStepper();
  });

  UI.closeConfirm = function () {
    var onCancel = pendingCancelFn;
    pendingConfirmFn = null;
    pendingAlternativeFn = null;
    pendingCancelFn = null;
    UI.hideModal('confirmModalBackdrop');
    if (onCancel) onCancel();
  };

  UI.chooseConfirmAlternative = function () {
    if (MP.Storage && !MP.Storage.canMutate()) {
      UI.closeConfirm();
      return;
    }
    var alternative = pendingAlternativeFn;
    pendingCancelFn = null;
    UI.closeConfirm();
    if (alternative) alternative();
  };

  UI.consumePendingConfirm = function () {
    var fn = pendingConfirmFn;
    if (!fn || (MP.Storage && !MP.Storage.canMutate())) return;
    var checked = document.getElementById('confirmExtraCheckbox').checked;
    var quantity = Number(document.getElementById('confirmStockQuantity').value);
    var modeWrap = document.getElementById('confirmMedicationUsageModeWrap');
    var mode = document.getElementById('confirmMedicationUsageMode');
    if (!modeWrap.classList.contains('hidden-view') && !mode.value) {
      UI.showToast('请选择用药方式');
      mode.focus();
      return;
    }
    var discardWrap = document.getElementById('confirmDiscardQuantityWrap');
    if (!discardWrap.classList.contains('hidden-view')) {
      var discardInput = document.getElementById('confirmDiscardQuantity');
      quantity = Number(discardInput.value);
      if (!discardInput.checkValidity() || !Number.isFinite(quantity) || quantity <= 0) {
        UI.showToast('请填写有效的丢弃数量');
        discardInput.focus();
        return;
      }
    }
    var restoreWrap = document.getElementById('confirmRestoreModeWrap');
    if (!restoreWrap.classList.contains('hidden-view')) {
      checked = restoreWrap.querySelector('[name="confirmRestoreMode"]:checked').value === 'merge';
    }
    var mealInput = document.getElementById('confirmMealQuantity');
    var mealQuantity = checked && quantity > 1 ? Number(mealInput.value) : quantity;
    var openDateWrap = document.getElementById('confirmOpenDateWrap');
    var openDate = '';
    if (!openDateWrap.classList.contains('hidden-view')) {
      var item = MP.state.items.find(function (entry) { return entry.id === openDateWrap.dataset.itemId; });
      var result = UI.syncOpenDatePicker(openDateWrap, item);
      if (result.error) {
        openDateWrap.querySelector('[data-open-date-input]').focus();
        return;
      }
      openDate = result.date;
    }
    if (!discardWrap.classList.contains('hidden-view')) mealQuantity = quantity;
    if (checked && !document.getElementById('confirmExtraOptionWrap').classList.contains('hidden-view') &&
        quantity > 1 && (!Number.isInteger(mealQuantity) || mealQuantity < 1 || mealQuantity > quantity)) {
      UI.showToast('请填写实际补记件数，不能超过核销数量');
      mealInput.focus();
      return;
    }
    pendingCancelFn = null;
    UI.closeConfirm();
    if (openDate) fn(checked, quantity, mealQuantity, openDate);
    else if (!modeWrap.classList.contains('hidden-view')) fn(checked, quantity, mealQuantity, mode.value);
    else fn(checked, quantity, mealQuantity);
  };
})(typeof window !== 'undefined' ? window : globalThis);
