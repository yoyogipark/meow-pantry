/* Meow Pantry App Controller: Event Delegation, Form Validation, Stock Ledger Recording & SW Lifecycle */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var Storage = MP.Storage;
  var Stats = MP.Stats;
  var UI = MP.UI;
  var App = MP.App = {};

  var lastActiveDayStr = Utils.getLocalTodayStr();
  var lastFeedingDayStr = Utils.getFeedingDate();
  var followToday = true;
  var releaseAppInitialized = false;
  var releaseManagedRegistration = false;
  var releaseWaitingWorker = null;
  var releaseRegistration = null;
  var releaseStartupId = null;
  var releaseScopeUrl = null;
  // 比 sw.js 里等网络的时间长一点
  var RELEASE_CHECK_TIMEOUT = 6000;

  function releaseIdFromPath() {
    var match = location.pathname.match(/\/releases\/((?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64})(?:\/|\/index\.html)$/);
    return match ? match[1] : null;
  }

  function releaseScopeForPath() {
    var match = location.pathname.match(/^(.*\/)releases\/(?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}(?:\/|\/index\.html)$/);
    return match ? new URL(match[1], location.origin).href : new URL('./', location.href).href;
  }

  function setLaunchScreen(visible, title, message, retry) {
    var panel = document.getElementById('releaseStartupPanel');
    var appShell = document.querySelector('.app-shell');
    if (appShell) appShell.style.display = visible ? 'none' : '';
    panel.hidden = !visible;
    document.getElementById('releaseStartupTitle').textContent = title;
    document.getElementById('releaseStartupMessage').textContent = message;
    document.getElementById('releaseStartupRetry').hidden = !retry;
  }

  async function boundedText(response) {
    if (!response.body) throw new Error('发布指针响应没有正文');
    var reader = response.body.getReader();
    var chunks = [];
    var length = 0;
    try {
      while (true) {
        var result = await reader.read();
        if (result.done) break;
        length += result.value.byteLength;
        if (length > 4096) {
          await reader.cancel();
          throw new Error('发布指针超过大小限制');
        }
        chunks.push(result.value);
      }
    } finally { reader.releaseLock(); }
    var bytes = new Uint8Array(length);
    var offset = 0;
    chunks.forEach(function (chunk) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    });
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  async function fetchReleasePointer(scopeUrl, allowMissing) {
    var pointerUrl = new URL('release-current.json', scopeUrl);
    // unreachable：没拿到答复（断网、网络卡住、服务器出错），和拿到了但内容不对分开
    function unreachable(message) { return Object.assign(new Error(message), { unreachable: true }); }
    var controller = new AbortController();
    var timer = window.setTimeout(function () { controller.abort(); }, RELEASE_CHECK_TIMEOUT);
    var response;
    var text;
    try {
      response = await fetch(pointerUrl.href, {
        cache: 'no-store', redirect: 'error', credentials: 'same-origin', signal: controller.signal
      });
      if (response.status === 200) text = await boundedText(response);
    } catch (error) {
      if (response && !controller.signal.aborted) throw new Error('发布指针格式无效：' + error.message);
      throw unreachable('网络不通或太慢，无法检查发布指针');
    } finally { window.clearTimeout(timer); }
    if (response.status === 404 && allowMissing) return null;
    // sw.js 在断网或网络太慢时用 504「Offline」代替响应
    if (response.status >= 500) throw unreachable('服务器暂时没有答复（' + response.status + '），无法检查发布指针');
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
      throw new Error('发布指针响应未通过状态或 MIME 检查');
    }
    var pointer;
    try { pointer = JSON.parse(text); }
    catch (error) { throw new Error('发布指针格式无效：' + error.message); }
    var keys = pointer && Object.keys(pointer).sort().join(',');
    if (!pointer || pointer.formatVersion !== 1 ||
        !/^(?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}$/.test(pointer.releaseId || '') ||
        !/^[0-9a-f]{64}$/.test(pointer.manifestSha256 || '') ||
        pointer.worker !== './install-' + pointer.releaseId + '.js' ||
        keys !== 'formatVersion,manifestSha256,releaseId,worker') {
      throw new Error('发布指针身份无效');
    }
    return pointer;
  }

  function messageWorker(worker, type) {
    return new Promise(function (resolve, reject) {
      var channel = new MessageChannel();
      var timeout = window.setTimeout(function () {
        channel.port1.close();
        reject(new Error('候选 Worker 未及时响应'));
      }, 60000);
      channel.port1.onmessage = function (event) {
        window.clearTimeout(timeout);
        channel.port1.close();
        resolve(event.data);
      };
      try { worker.postMessage({ type: type }, [channel.port2]); }
      catch (error) {
        window.clearTimeout(timeout);
        channel.port1.close();
        reject(error);
      }
    });
  }

  function waitForCandidate(registration, workerUrl) {
    function current() {
      if (registration.waiting && registration.waiting.scriptURL === workerUrl) return registration.waiting;
      if (registration.active && registration.active.scriptURL === workerUrl) return registration.active;
      return null;
    }
    var found = current();
    if (found) return Promise.resolve(found);
    var installing = registration.installing;
    if (!installing || installing.scriptURL !== workerUrl) return Promise.reject(new Error('候选 Worker 未进入安装状态'));
    return new Promise(function (resolve, reject) {
      var interval;
      var timeout = window.setTimeout(function () {
        window.clearInterval(interval);
        installing.removeEventListener('statechange', changed);
        reject(new Error('候选发布包安装超时'));
      }, 120000);
      function changed() {
        var candidate = current();
        if (candidate) {
          window.clearTimeout(timeout);
          window.clearInterval(interval);
          installing.removeEventListener('statechange', changed);
          resolve(candidate);
        } else if (installing.state === 'redundant') {
          window.clearTimeout(timeout);
          window.clearInterval(interval);
          installing.removeEventListener('statechange', changed);
          reject(new Error('候选发布包安装失败'));
        }
      }
      installing.addEventListener('statechange', changed);
      interval = window.setInterval(changed, 100);
      changed();
    });
  }

  async function registerReleaseCandidate(pointer, scopeUrl, label) {
    if (!('serviceWorker' in navigator)) throw new Error('浏览器不支持 Service Worker');
    releaseManagedRegistration = true;
    var workerUrl = new URL(pointer.worker, scopeUrl).href;
    var registration = await navigator.serviceWorker.register(workerUrl, {
      scope: scopeUrl, updateViaCache: 'none'
    });
    releaseRegistration = registration;
    var candidate = await waitForCandidate(registration, workerUrl);
    if (candidate === registration.active) return { active: true, worker: candidate };
    var inspected = await messageWorker(candidate, 'CHECK_RELEASE_PACKAGE');
    if (inspected.state !== 'complete' || inspected.releaseId !== pointer.releaseId ||
        inspected.manifestSha256 !== pointer.manifestSha256 || inspected.scope !== scopeUrl) {
      throw new Error('候选 Worker 未能证明目标完整发布包');
    }
    releaseWaitingWorker = candidate;
    var panel = document.getElementById('releaseUpdatePanel');
    document.getElementById('releaseUpdateMessage').textContent =
      (label || '新版本') + ' ' + pointer.releaseId +
      ' 已完整准备。切换前会再次保存本机数据；未关闭的编辑窗口会阻止切换。';
    document.getElementById('releaseUpdateApply').disabled = false;
    document.getElementById('releaseUpdateApply').textContent = '保存并更新';
    document.getElementById('releaseUpdateLater').textContent =
      releaseAppInitialized ? '稍后' : '继续使用当前版本';
    panel.hidden = false;
    return { active: false, worker: candidate };
  }

  async function verifyVersionedStartup(retry) {
    var controller = navigator.serviceWorker && navigator.serviceWorker.controller;
    var expectedUrl = new URL('install-' + releaseStartupId + '.js', releaseScopeUrl).href;
    if (!controller || controller.scriptURL !== expectedUrl) {
      throw new Error('当前页面没有由其发布包绑定的 Worker 控制');
    }
    var checked = await messageWorker(controller, 'CHECK_RELEASE_PACKAGE');
    if (checked.state !== 'complete' || checked.releaseId !== releaseStartupId || checked.scope !== releaseScopeUrl) {
      if (!retry) checked = await messageWorker(controller, 'RECOVER_RELEASE_PACKAGE');
    }
    if (checked.state !== 'complete' || checked.releaseId !== releaseStartupId || checked.scope !== releaseScopeUrl) {
      throw new Error(checked.reason || '完整发布包核验或恢复失败');
    }
    releaseManagedRegistration = true;
    setLaunchScreen(false, '', '', false);
    App.init();
    return true;
  }

  function showStartupFailure(error) {
    setLaunchScreen(true, '无法安全启动', '完整发布包未能通过核验。请联网后重新检查；本机业务数据尚未读取或修改。' +
      (error && error.message ? ' (' + error.message + ')' : ''), true);
  }

  // 普通版本由 sw.js 缓存；切换到版本包后，页面改由 install-*.js 控制，必须先通过核验。
  function controlledByPlainWorker() {
    var controller = navigator.serviceWorker && navigator.serviceWorker.controller;
    return Boolean(controller) && controller.scriptURL === new URL('sw.js', releaseScopeUrl).href;
  }

  async function startStableEntry() {
    releaseScopeUrl = new URL('./', location.href).href;
    if (typeof fetch !== 'function') {
      setLaunchScreen(false, '', '', false);
      App.init();
      return;
    }
    setLaunchScreen(true, '正在检查版本', '正在核验当前发布指针并准备完整包；完成前不会读取本机业务数据。', false);
    try {
      var pointer = await fetchReleasePointer(releaseScopeUrl, true);
      if (!pointer) {
        setLaunchScreen(false, '', '', false);
        App.init();
        return;
      }
      releaseManagedRegistration = true;
      var candidate = await registerReleaseCandidate(pointer, releaseScopeUrl);
      var selectedWorker = new URL(pointer.worker, releaseScopeUrl).href;
      var activeWorker = releaseRegistration && releaseRegistration.active;
      if (candidate.active || activeWorker && activeWorker.scriptURL === selectedWorker) {
        location.replace(releaseScopeUrl);
        return;
      }
      document.getElementById('releaseStartupPanel').hidden = true;
      var appShell = document.querySelector('.app-shell');
      if (appShell) appShell.style.display = 'none';
      document.getElementById('releaseUpdateMessage').textContent =
        '候选发布包已完成安装；选择“保存并更新”切换，或稍后继续使用当前版本。';
    } catch (error) {
      // 本机就有完整的普通版本，问不到有没有新版也照常打开；不支持离线缓存的环境（局域网 http）用不上版本包
      if (error && error.unreachable && (!('serviceWorker' in navigator) || controlledByPlainWorker())) {
        setLaunchScreen(false, '', '', false);
        App.init();
        return;
      }
      console.warn('Release bootstrap blocked', error);
      showStartupFailure(error);
    }
  }

  async function checkReleaseUpdates() {
    if (!releaseStartupId || !releaseScopeUrl || !('serviceWorker' in navigator)) return;
    await checkReleaseHistory();
    try {
      var pointer = await fetchReleasePointer(releaseScopeUrl, true);
      if (!pointer || pointer.releaseId === releaseStartupId) return;
      var candidate = await registerReleaseCandidate(pointer, releaseScopeUrl);
      if (candidate.active) return;
    } catch (error) {
      console.warn('Release update check failed', error);
    }
  }
  App.checkReleaseUpdates = checkReleaseUpdates;

  async function checkReleaseHistory() {
    var panel = document.getElementById('releaseHistoryPanel');
    var list = document.getElementById('releaseHistoryList');
    var status = document.getElementById('releaseHistoryStatus');
    var controller = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!controller) return;
    try {
      var history = await messageWorker(controller, 'LIST_COMPLETE_RELEASES');
      if (history.state !== 'complete' || history.scope !== releaseScopeUrl ||
          history.releaseId !== releaseStartupId || !Array.isArray(history.packages) ||
          !Number.isSafeInteger(history.rejected) || history.rejected < 0) {
        throw new Error(history.reason || '本机历史包目录无法核验');
      }
      list.replaceChildren();
      var packages = history.packages.filter(function (candidate) {
        return candidate && candidate.releaseId !== releaseStartupId &&
          /^(?:workspace-|git-[0-9a-f]{40}-)[0-9a-f]{64}$/.test(candidate.releaseId || '') &&
          /^[0-9a-f]{64}$/.test(candidate.manifestSha256 || '') &&
          candidate.indexedDbVersion === MP.IDB_CONFIG.VERSION &&
          candidate.schemaVersion === MP.SCHEMA_VERSION &&
          candidate.commitProtocolVersion === 1;
      });
      packages.forEach(function (candidate) {
        var item = document.createElement('li');
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'ios-btn-text';
        button.textContent = '恢复完整版本 ' + candidate.releaseId.slice(0, 24) + '…';
        button.addEventListener('click', async function () {
          button.disabled = true;
          status.textContent = '正在复验历史完整包；当前页面和数据保持不变。';
          try {
            var pointer = {
              releaseId: candidate.releaseId,
              manifestSha256: candidate.manifestSha256,
              worker: './install-' + candidate.releaseId + '.js'
            };
            await registerReleaseCandidate(pointer, releaseScopeUrl, '历史版本');
            status.textContent = '历史版本已完整准备。确认更新前会保存本机数据。';
          } catch (error) {
            button.disabled = false;
            status.textContent = '无法准备此历史版本；当前页面和数据保持不变。' +
              (error && error.message ? ' (' + error.message + ')' : '');
          }
        });
        item.appendChild(button);
        list.appendChild(item);
      });
      panel.hidden = packages.length === 0 && history.rejected === 0;
      status.textContent = history.rejected
        ? history.rejected + ' 个损坏或不兼容的缓存包未列入可恢复版本。'
        : packages.length ? '' : '没有其他兼容的完整版本。';
    } catch (error) {
      panel.hidden = false;
      panel.open = true;
      list.replaceChildren();
      status.textContent = '无法安全核验本机历史版本；不会自动删除任何缓存。' +
        (error && error.message ? ' (' + error.message + ')' : '');
      console.warn('Release history check failed', error);
    }
  }

  async function applyReleaseUpdate() {
    var button = document.getElementById('releaseUpdateApply');
    var message = document.getElementById('releaseUpdateMessage');
    if (!releaseWaitingWorker) {
      message.textContent = '没有可验证的候选更新，请稍后重新检查。';
      return;
    }
    if (releaseAppInitialized) {
      if (document.querySelector('.modal-backdrop:not(.hidden-view)')) {
        message.textContent = '请先保存或关闭当前编辑窗口，再进行版本切换。编辑内容仍保留在当前页面。';
        return;
      }
      if (!Storage.canMutate() || Storage.isSessionProtected()) {
        message.textContent = '当前数据处于写入保护状态，暂不切换版本。请先处理页面中的数据保护提示。';
        return;
      }
      button.disabled = true;
      message.textContent = '正在提交当前本机数据，请勿关闭页面。';
      var saveResult;
      try {
        saveResult = await new Promise(function (resolve) {
          Storage.saveToStorage(true, function (ok, outcome) { resolve({ ok: ok, outcome: outcome }); },
            { requireComplete: true });
        });
      } catch (error) {
        saveResult = { ok: false, outcome: error.message };
      }
      if (!saveResult.ok) {
        button.disabled = false;
        message.textContent = '本机数据保存未能确认完成 (' + saveResult.outcome + ')；页面保持不变，请先处理保存提示。';
        return;
      }
    } else {
      button.disabled = true;
    }
    message.textContent = '正在请求候选 Worker 自然切换。';
    try {
      var result = await messageWorker(releaseWaitingWorker, 'ACTIVATE_RELEASE');
      if (result.state !== 'activating') throw new Error(result.reason || '候选 Worker 拒绝切换');
      var controller = navigator.serviceWorker.controller;
      var targetScript = releaseWaitingWorker.scriptURL;
      await new Promise(function (resolve, reject) {
        var timeout = window.setTimeout(function () {
          navigator.serviceWorker.removeEventListener('controllerchange', changed);
          reject(new Error('切换后页面控制权未确认'));
        }, 30000);
        function changed() {
          var next = navigator.serviceWorker.controller;
          if (next && next.scriptURL === targetScript) {
            window.clearTimeout(timeout);
            navigator.serviceWorker.removeEventListener('controllerchange', changed);
            resolve();
          }
        }
        navigator.serviceWorker.addEventListener('controllerchange', changed);
        if (controller && controller.scriptURL === targetScript) changed();
      });
      location.replace(releaseScopeUrl);
    } catch (error) {
      button.disabled = false;
      message.textContent = '版本切换未完成；当前页面和数据保持不变。' +
        (error && error.message ? ' (' + error.message + ')' : '');
    }
  }

  function bindReleaseControls() {
    document.getElementById('releaseStartupRetry').addEventListener('click', function () {
      if (releaseStartupId) {
        verifyVersionedStartup(false).catch(showStartupFailure);
      } else {
        startStableEntry();
      }
    });
    document.getElementById('releaseUpdateApply').addEventListener('click', applyReleaseUpdate);
    document.getElementById('releaseUpdateLater').addEventListener('click', function () {
      var panel = document.getElementById('releaseUpdatePanel');
      if (!releaseAppInitialized) {
        panel.hidden = false;
        document.getElementById('releaseUpdateLater').textContent = '稍后';
        setLaunchScreen(false, '', '', false);
        App.init();
      } else {
        panel.hidden = true;
      }
    });
  }

  App.start = function () {
    bindReleaseControls();
    var match = location.pathname.match(/\/releases\//);
    releaseStartupId = releaseIdFromPath();
    if (match && !releaseStartupId) {
      showStartupFailure(new Error('版本目录路径无效'));
      return;
    }
    releaseScopeUrl = releaseScopeForPath();
    if (releaseStartupId) {
      setLaunchScreen(true, '正在核验完整发布包', '核验完成前不会读取本机业务数据。', false);
      verifyVersionedStartup(false).catch(showStartupFailure);
      return;
    }
    startStableEntry();
  };

  App.selectLogDate = selectLogDate;
  function selectLogDate(date) {
    MP.state.selectedLogDate = date;
    followToday = date === Utils.getFeedingDate();
  }

  App.bindEvents = function () {
    var st = MP.state;

    function blockUnavailableAction(ev) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (Storage.isSessionProtected()) UI.showToast('当前数据尚未完整保存，编辑已暂停。');
      else if (!Storage.isLoading() && !Storage.isPhotoReadOnly()) UI.showToast('正在完整保存，请稍候。');
      else if (Storage.isPhotoReadOnly()) Storage.notifyPhotoReadOnly();
      else UI.showToast('正在读取数据，请稍候。');
    }
    document.addEventListener('click', function (ev) {
      if (Storage.canMutate()) return;
      var target = ev.target.closest('button, a, [role="button"], [data-action]');
      if (!target) return;
      if (Storage.isLoading()) {
        blockUnavailableAction(ev);
        return;
      }
      if (      target.matches('a[download]') ||
      target.matches('#retryFullSaveBtn, #exportPreservedMemoryBtn, #rereadStorageBtn, #inspectStorageSourcesBtn, #retryStorageReadBtn, #retryPhotoReadBtn, #confirmCancelBtn, #closeItemModalBtn, #closeFeedModalBtn, #closeFlavorOpenModalBtn, #closeMealPlanBtn, #closeMealRecordBtn, #closeMealPickerBtn, #navBtnPantry, #navBtnDaily, #navBtnStats, #navBtnProfile, #navBtnSettings, ' +
            '[data-action="preview-img"], [data-action="item-history"], [data-action="archive-history"], ' +
            '[data-action="card-menu"], [data-compact-detail], [data-redeemed-detail], [data-stock-detail], [data-compact-tip], [data-shelf-progress], [data-open-progress], ' +
            '#closeLightboxBtn, #lightboxDots [data-photo-index], #closePantryDetailBtn, #closeHistoryModalBtn, #dailyHistoryBack, ' +
            '#categoryBar [data-cat], #prevPageBtn, #nextPageBtn, #pageSizeBtn, #pageJumpBtn, .list-pagination [data-page-choice], #statsSubTabSwitch [data-stats-subtab], ' +
            '#palGroupSwitch [data-pal-group], #recent30Switch [data-recent], #palTierTabBar [data-tier-tab], ' +
            '#brandScopeBar [data-brand-scope], #brandCurrencyBar [data-brand-currency], #brandSortBtn, #brandShowAllBtn, ' +
            '#dailyWeekDays [data-daily-date], #dailyHistoryFilters [data-daily-history-filter], ' +
            '#dailyHistoryMore, #dailyHistoryList [data-daily-history-date], #dailyHistoryList [data-care-day], #prevHistoryPageBtn, #nextHistoryPageBtn, #historyPageJumpBtn, ' +
            '#historyTypeFilterBar [data-hist-type], #dailyPrevWeek, #dailyNextWeek, #goTodayBtn, #dailyWeekTitle, #jumpToAllDatesBtn, ' +
            '#openStockHistoryBtn, #settingsOpenHistoryBtn, #clearHistoryItemFilterBtn, #clearPantryFiltersBtn, ' +
            '#resetFiltersBtn, #clearPalFilterBtn, #prevTierPageBtn, #nextTierPageBtn, #tierPageJumpBtn, #pantryDisplayToggle [data-display-mode], ' +
            '#exportCsvBtn, #exportLogsCsvBtn, #exportStockHistoryCsvBtn, #copySummaryBtn, [data-status-filter]')) return;
      blockUnavailableAction(ev);
    }, true);
    document.addEventListener('submit', function (ev) {
      if (Storage.canMutate()) return;
      blockUnavailableAction(ev);
    }, true);
    document.addEventListener('change', function (ev) {
      if (Storage.canMutate() ||
          !ev.target.closest('#dailyFeedSettings, #pageSizeSelect, #importJsonInput, #itemForm, #feedForm')) return;
      blockUnavailableAction(ev);
    }, true);

    // 读取和保存出问题时的提示栏
    document.getElementById('retryStorageReadBtn').addEventListener('click', function () {
      if (!Storage.isSessionProtected()) Storage.loadFromStorage(function () { UI.renderAll(); }, { retry: true });
    });
    document.getElementById('retryPhotoReadBtn').addEventListener('click', function () { recheckPhotos(true); });
    document.getElementById('retryFullSaveBtn').addEventListener('click', function () {
      Storage.retryFullSave(function (ok) {
        if (!ok) return;
        UI.renderAll();
        UI.showToast('当前数据已完整保存');
      });
    });
    document.getElementById('exportPreservedMemoryBtn').addEventListener('click', function () {
      UI.showToast('正在打包当前数据，请稍候');
      Storage.exportPreservedMemory().then(function (ok) {
        UI.showToast(ok ? '已导出当前数据，请确认文件已保存' : '未能导出当前完整数据');
      });
    });
    document.getElementById('inspectStorageSourcesBtn').addEventListener('click', function () {
      var sources = document.getElementById('storageConflictSources');
      sources.hidden = !sources.hidden;
      this.setAttribute('aria-expanded', String(!sources.hidden));
      if (sources.hidden) return;
      var explanation = document.getElementById('storageConflictExplanation');
      var summary = document.getElementById('storageDiagnosticSummary');
      var diagnosticLabels = {
        'not-attempted': '尚无本页镜像写入尝试记录',
        written: '最近一次镜像写入成功',
        'web-locks-unavailable': '未使用 Web Locks API，镜像写入被跳过',
        'write-lock-not-held': '未持有写入锁，镜像写入被跳过',
        'protection-skip': '保护检查未通过，镜像写入被跳过',
        'quota-exceeded': '浏览器存储容量不足',
        'security-error': '浏览器安全策略拒绝本地存储访问',
        'serialization-error': '镜像数据序列化失败',
        'other-write-error': '镜像写入失败，具体类型见异常信息'
      };
      var detailLabels = {
        'combined-copy-unreadable': '合并备用副本不可读取',
        'split-copy-unreadable': '分项备用副本不可读取',
        'mirror-identity-mismatch': '备用副本身份与权威数据不匹配',
        'authority-identity-changed': '写入期间权威提交身份发生变化',
        'lock-not-held': '未取得写入锁'
      };
      summary.textContent = '正在读取只读存储诊断…';
      Storage.getStorageDiagnostics().then(function (diagnostic) {
        if (sources.hidden) return;
        var lines = [];
        function byteLabel(bytes) {
          if (!Number.isSafeInteger(bytes) || bytes < 0) return '不可读取';
          return bytes.toLocaleString() + ' B';
        }
        function revisionLabel(value) {
          return Number.isSafeInteger(value) ? String(value) : '不可读取';
        }
        var write = diagnostic.mirrorWrite || {};
        lines.push('最近镜像尝试：' + (diagnosticLabels[write.reason] || '状态未知') +
          (write.scope === 'snapshot-mirror' ? '（恢复快照）' : '（精简副本）'));
        if (write.webLocksAvailable !== null) {
          lines.push('Web Locks API：' + (write.webLocksAvailable ? '可用' : '不可用'));
        }
        if (write.stage) lines.push('失败阶段：' + write.stage);
        if (detailLabels[write.detail]) lines.push('保护细节：' + detailLabels[write.detail]);
        if (write.exceptionName) {
          lines.push('异常：' + write.exceptionName +
            (write.exceptionCode === null ? '' : '（错误码 ' + write.exceptionCode + '）'));
        }
        if (write.stateMirrorWritten) lines.push('精简副本已写入；后续恢复快照步骤未完成。');
        if (write.mirrorBytes !== null) lines.push('本次精简副本序列化大小：' + byteLabel(write.mirrorBytes));
        if (write.snapshotBytes !== null) lines.push('本次恢复快照序列化大小：' + byteLabel(write.snapshotBytes));
        lines.push('revision（IDB 当前只读观察 / 本页已验证 IDB / 内存 / 精简副本）：' +
          revisionLabel(diagnostic.revisions.indexedDBObserved) + ' / ' +
          revisionLabel(diagnostic.revisions.indexedDBValidatedInPage) + ' / ' +
          revisionLabel(diagnostic.revisions.memory) + ' / ' +
          revisionLabel(diagnostic.revisions.mirror));
        lines.push('IDB 只读状态：' + diagnostic.revisions.indexedDBStatus +
          '；精简副本完整性：' + diagnostic.revisions.mirrorIntegrity);
        lines.push('精简副本大小：' + byteLabel(diagnostic.mirror.bytes) +
          '；origin localStorage 估算：' + byteLabel(diagnostic.localStorage.bytes) +
          '（' + (Number.isSafeInteger(diagnostic.localStorage.keyCount)
            ? diagnostic.localStorage.keyCount + ' 个键' : '键数不可读') + '）');
        if (diagnostic.localStorage.readErrorName || diagnostic.mirror.readErrorName) {
          lines.push('localStorage 读取异常：' +
            (diagnostic.localStorage.readErrorName || diagnostic.mirror.readErrorName));
        }
        if (diagnostic.mirror.fieldBytes && diagnostic.mirror.fieldBytes.length) {
          lines.push('精简副本较大字段估算：' + diagnostic.mirror.fieldBytes.map(function (field) {
            return field.label + ' ' + byteLabel(field.bytes);
          }).join('；'));
        }
        var payloads = diagnostic.mirror.payloads;
        if (payloads) {
          lines.push('内嵌 Data URL：' + payloads.count + ' 项；图片 ' +
            byteLabel(payloads.imageBytes) + '，PDF ' + byteLabel(payloads.pdfBytes) +
            '，其他 ' + byteLabel(payloads.otherBytes) +
            (payloads.truncated ? '（扫描达到安全上限，结果不完整）' : ''));
        }
        if (diagnostic.usage) {
          lines.push('业务数据序列化估算：' + byteLabel(diagnostic.usage.businessBytesEstimate) +
            '；照片 ' + byteLabel(diagnostic.usage.photoBytes) + '（' +
            diagnostic.usage.photoCount + ' 项）；附件 ' +
            byteLabel(diagnostic.usage.attachmentBytes) + '（' +
            diagnostic.usage.attachmentCount + ' 项）');
          if (diagnostic.usage.browserUsageEstimate !== null ||
              diagnostic.usage.browserQuotaEstimate !== null) {
            lines.push('浏览器总体用量 / 配额估算：' +
              byteLabel(diagnostic.usage.browserUsageEstimate) + ' / ' +
              byteLabel(diagnostic.usage.browserQuotaEstimate));
          }
        } else if (diagnostic.usageErrorName) {
          lines.push('业务数据容量统计不可用：' + diagnostic.usageErrorName);
        }
        lines.push('采集时间：' + new Date(diagnostic.capturedAt).toLocaleString());
        explanation.textContent = '以下信息为只读诊断；不包含业务内容、照片、附件或原始异常消息。';
        summary.textContent = lines.join('\n');
      }).catch(function (error) {
        if (sources.hidden) return;
        explanation.textContent = '只读诊断暂不可用；未对存储执行写入。';
        var errorName = '';
        try {
          errorName = error && typeof error.name === 'string' ? error.name : '';
        } catch (metadataError) { errorName = 'Error'; }
        summary.textContent = '诊断读取失败' +
          (/^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(errorName) ? '（类型：' + errorName + '）' : '。');
      });
    });
    document.getElementById('rereadStorageBtn').addEventListener('click', function () {
      if (Storage.shouldConfirmReread() && !global.confirm('重新读取存储数据可能丢弃尚未完整保存的最新修改。请先使用「导出当前完整数据」并确认文件已保存。仍要重新读取吗？')) return;
      UI.closeConfirm();
      UI.closeItemModal();
      UI.closeFeedModal();
      UI.closeFlavorOpenModal();
      UI.closeMealPlan();
      Storage.rereadAfterConfirmation(function (ok) {
        UI.renderAll();
        if (!ok) UI.showToast('未读到可替换的完整副本，当前数据仍保留在页面内');
      });
    });

    // 各页共用的表单、横滑和路由
    UI.bindFormKeyboard();
    UI.bindNoteFields();
    UI.bindScrollFades();
    UI.bindHScrolls();
    UI.initPageRoutes();
    document.addEventListener('click', function (ev) {
      document.querySelectorAll('.daily-record-menu[open]').forEach(function (menu) {
        if (!menu.contains(ev.target)) menu.open = false;
      });
    });
  };

  App.registerServiceWorker = function () {
    if (releaseManagedRegistration) return;
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    if (/\/releases\/(?:workspace-[0-9a-f]{64}|git-[0-9a-f]{40}-[0-9a-f]{64})(?:\/|\/index\.html)$/.test(location.pathname)) return;

    function register() {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(function (reg) {
        // Proactively check for updated sw.js when online
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', function () {
          var newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', function () {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              newWorker.postMessage({ type: 'SKIP_WAITING' });
              UI.showToast('检测到新版本已后台静默更新完成', 'sparkles');
            }
          });
        });
      }).catch(function () {});
    }
    // init waits for the release pointer request, so the load event has often fired already.
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register);
  };

  // 因为照片读不出来而暂停保存时，再读一次。asked：用户点了「重新读取」，没成功也要说一声。
  function recheckPhotos(asked) {
    Storage.recheckUnreadablePhotos(function (result) {
      if (result === 'intact') {
        UI.renderAll();
        Utils.reloadFailedPhotos();
        UI.showToast('照片已能正常读取，可以继续保存');
      } else if (asked && result === 'unreadable') UI.showToast('还是读不出来，请过一会儿再试');
    });
  }

  function refreshToday() {
    var today = Utils.getLocalTodayStr();
    var feedingDay = Utils.getFeedingDate();
    if (today === lastActiveDayStr && feedingDay === lastFeedingDayStr) return false;
    // 过了零点日历多一天，但喂食还算前一天：到凌晨 2 点才换过去
    var wasFollowing = followToday;
    if (today !== lastActiveDayStr) window.setTimeout(Storage.sweepUnused, 5000); // 一直开着没关的，每天清一次
    lastActiveDayStr = today;
    lastFeedingDayStr = feedingDay;
    if (wasFollowing) {
      selectLogDate(feedingDay);
      UI.syncDailyWeek(today, true);
    }
    UI.renderAll();
    return true;
  }

  App.init = function () {
    if (releaseAppInitialized) return;
    releaseAppInitialized = true;
    var st = MP.state;
    UI.syncStaticBrandIcons();
    UI.initModalAccessibility();
    UI.mountConfirm();
    UI.mountRestoreProgress();
    UI.mountFlavorOpen();
    UI.mountLeftSheet();
    UI.mountFirstItem();
    UI.mountHistory();
    UI.mountLightbox();
    UI.mountPantryView();
    UI.mountStockForm();
    UI.mountFeedForm();
    UI.mountMealPlan();
    UI.mountDailyView();
    UI.mountStatsView();
    UI.mountSettingsView();
    MP.CatProfileUI.mount();
    UI.mountNavigation();
    App.bindEvents();
    Utils.watchPhotoViews();
    UI.refreshPhotoViews = function () { UI.renderAll(); };
    Storage.loadFromStorage(function () {
      UI.renderAll();
      if (st.activeTab !== 'pantry') UI.switchTab(st.activeTab); // 从上次停的那一页开始
      UI.fillMissedMeals();
      // Unpublished restore staging left by a closed page holds a full copy of photos and attachments.
      if (Storage.sweepOrphanRestoreJobs) Storage.sweepOrphanRestoreJobs().then(function (removed) {
        if (removed) UI.renderSettingsView();
      }).catch(function () { /* The Settings notice still offers a manual clear. */ });
      if (Storage.canMutate()) {
        Storage.requestPersistence();
        // 等画面出来、照片核对得差不多了再清
        window.setTimeout(Storage.sweepUnused, 5000);
      }
      if (Storage.canMutate() && !st.settings.pantryHistoryHintSeen && st.activeTab === 'pantry') {
        UI.showPantryHistoryHint();
        st.settings.pantryHistoryHintSeen = true;
        Storage.saveToStorage(true);
      }
      if (releaseStartupId) checkReleaseUpdates();
    });
    App.registerServiceWorker();
    Storage.watchExternalUpdates();
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        Storage.checkExternalUpdate();
        if (Storage.isPhotoPaused()) recheckPhotos(false);
        if (!refreshToday()) UI.renderAll();
        // 等别处的更新先核对完
        window.setTimeout(UI.fillMissedMeals, 1500);
      }
    });
    window.setInterval(function () {
      if (document.hidden) return;
      refreshToday();
      UI.fillMissedMeals();
    }, 60000);
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', App.start);
    } else {
      App.start();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
