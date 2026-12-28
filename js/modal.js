/* Meow Pantry shared modal lifecycle, focus management, and keyboard accessibility */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var UI = MP.UI = MP.UI || {};
  var modalReturnFocus = new WeakMap();
  var modalAccessibilityReady = false;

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
    // 上一步留下的提示条不带进新弹窗，免得盖住里面的内容
    if (UI.hideToast) UI.hideToast();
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
          leftSheetBackdrop: UI.closeLeftSheet,
          firstItemBackdrop: UI.closeFirstItem,
          guideBackdrop: function () { UI.closeGuide(); },
          tripBackdrop: function () { UI.requestCloseTrip(); },
          itemModalBackdrop: UI.requestCloseItemModal,
          feedModalBackdrop: UI.requestCloseFeedModal,
          mealPlanBackdrop: function () { UI.requestCloseMealPlan(); },
          mealRecordBackdrop: function () { UI.requestCloseMealRecord(); },
          mealPickerBackdrop: function () { UI.closeMealPicker(); },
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
      if (coarse && field.closest('#itemModalBackdrop, #viewProfile, #mealPlanBackdrop')) document.body.classList.add('has-keyboard');
      if (field.closest('#itemModalBackdrop, #viewProfile, #feedModalBackdrop, #mealPlanBackdrop, #mealRecordBackdrop, .weight-sheet')) {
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
          document.activeElement.closest('#itemModalBackdrop, #viewProfile, #mealPlanBackdrop')) document.body.classList.add('has-keyboard');
      });
    }
  };

  /* 底部弹窗下滑关闭：在抓手 / 标题区按下后向下拖过 90px（且竖向为主）就触发 onClose */
  /* Scroll-row edge fades (DESIGN-SYSTEM.md §16): no scroll listener, no scrollLeft maths. Two 1px sentinels sit at the ends of the
     row; an IntersectionObserver rooted at the row (threshold 1) says whether each end is fully visible, and the row gets
     .fade-left / .fade-right accordingly. Re-render (innerHTML) drops the sentinels, so a MutationObserver puts them back. */
  var scrollFades = new WeakMap();
  // 首尾哨兵是否露出来，决定 host 的左右渐隐。整行被隐藏时（切到别的页面）两个哨兵都会报「看不见」：
  // 这时保持原样，否则切回来的一瞬间左边会闪一下渐隐；重新显示时再量一次。
  function watchRowEnds(scroller, host, startOf, endOf, threshold) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!scroller.clientWidth || (entry.rootBounds && entry.rootBounds.width === 0)) return;
        var visible = entry.isIntersecting && entry.intersectionRatio >= 0.99;
        host.classList.toggle(entry.target === startOf ? 'fade-left' : 'fade-right', !visible);
      });
    }, { root: scroller, threshold: threshold });
    function measure() {
      io.disconnect();
      io.observe(startOf);
      io.observe(endOf);
    }
    if (typeof ResizeObserver !== 'undefined') {
      var hidden = false;
      new ResizeObserver(function () {
        var shown = scroller.clientWidth > 0;
        if (shown && hidden) measure();
        hidden = !shown;
      }).observe(scroller);
    }
    return measure;
  }

  UI.bindScrollFade = function (row) {
    if (!row || scrollFades.has(row) || typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
    var start = document.createElement('span');
    var end = document.createElement('span');
    [[start, 'start'], [end, 'end']].forEach(function (pair) {
      pair[0].className = 'scroll-sentinel';
      pair[0].setAttribute('data-sentinel', pair[1]);
      pair[0].setAttribute('aria-hidden', 'true');
    });
    var measure = watchRowEnds(row, row, start, end, [0.99, 1]);
    var mo;
    function attach() {
      if (mo) mo.disconnect();
      if (row.firstChild !== start) row.insertBefore(start, row.firstChild);
      if (row.lastChild !== end) row.appendChild(end);
      measure();
      if (mo) mo.observe(row, { childList: true });
    }
    mo = new MutationObserver(function () {
      if (row.firstChild !== start || row.lastChild !== end) attach();
    });
    attach();
    scrollFades.set(row, { mo: mo, start: start, end: end });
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
    var measure = watchRowEnds(track, outer, nodes.sentinelStart, nodes.sentinelEnd, [0.99]);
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
      measure();
      mo.observe(track, { childList: true });
    }
    mo = new MutationObserver(function () { if (!intact()) attach(); });
    attach();
    hscrolls.set(outer, { mo: mo, nodes: nodes, track: track });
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
})(typeof window !== 'undefined' ? window : globalThis);
