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

  function copyTextSummary() {
    var preview = Storage.getPreviewSources();
    if (preview && preview.items === '无法核对') {
      UI.showToast('商品无法核对，不能复制摘要。');
      return;
    }
    var active = MP.state.items.filter(function (it) { return (Number(it.quantity) || 0) > 0; });
    var lines = ['【喵喵粮仓盘点】截至 ' + Utils.getTodayStr() + '（共 ' + Utils.formatQuantity(active.length, '批') + '在库）'];
    if (preview) lines.unshift('数据不完整，仅供预览，不是备份；商品来源：' + preview.items);
    active.sort(function (a, b) { return Domain.evaluateItem(a).effectiveDays - Domain.evaluateItem(b).effectiveDays; });
    active.forEach(function (it) {
      var ev = Domain.evaluateItem(it);
      var cat = (MP.CATEGORIES[it.category] || MP.CATEGORIES.dry).label;
      var dayTxt = ev.expDays !== null ? Utils.formatExpiryCountdown(ev.expDays) : '';
      lines.push('• [' + cat + '] ' + it.brand + ' ' + it.name + ' × ' + Utils.formatQuantity(it.quantity, it.unit) + ' ｜ 到期日期 ' + Utils.formatListDate(it.expDate) + (dayTxt ? ' (' + dayTxt + ')' : ''));
    });
    var text = lines.join('\n');

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        UI.showToast('盘点清单已复制到剪贴板');
      }).catch(function () {
        fallbackCopy(text);
      });
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      UI.showToast('盘点清单已复制到剪贴板');
    } catch (e) {
      UI.showToast('复制失败，请使用导出功能');
    }
    document.body.removeChild(ta);
  }

  function exportCsv(exporter, successMessage) {
    if (!Storage.isPhotoReadOnly()) {
      exporter();
      UI.showToast(successMessage);
      return;
    }
    try {
      UI.showToast(exporter()
        ? '已发起 CSV 导出，数据可能不完整，CSV 不是备份。'
        : '未能发起 CSV 导出，请重试。');
    } catch (error) {
      console.warn('无法发起 CSV 导出', error);
      UI.showToast('未能发起 CSV 导出，请重试。');
    }
  }

  var lastActiveDayStr = Utils.getLocalTodayStr();
  var lastExpiryDayStr = Utils.getLocalTodayStr();
  var followToday = true;
  var releaseAppInitialized = false;
  var releaseManagedRegistration = false;
  var releaseWaitingWorker = null;
  var releaseRegistration = null;
  var releaseStartupId = null;
  var releaseScopeUrl = null;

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
    var response = await fetch(pointerUrl.href, {
      cache: 'no-store', redirect: 'error', credentials: 'same-origin'
    });
    if (response.status === 404 && allowMissing) return null;
    // sw.js 在断网时用 504「Offline」代替响应；服务器自己返回的 504 没有这个标记。
    if (response.status === 504 && response.statusText === 'Offline') {
      var offline = new Error('当前没有网络，无法检查发布指针');
      offline.offline = true;
      throw offline;
    }
    if (response.status !== 200 || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
      throw new Error('发布指针响应未通过状态或 MIME 检查');
    }
    var pointer;
    try { pointer = JSON.parse(await boundedText(response)); }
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
      if (error && error.offline && controlledByPlainWorker()) {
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

  function selectLogDate(date) {
    MP.state.selectedLogDate = date;
    followToday = date === Utils.getLocalTodayStr();
  }

  function clearPantryFilters() {
    var st = MP.state;
    st.statusFilter = 'in_stock';
    st.pantryHealthFilter = '';
    st.catFilter = 'all';
    st.snackCanFilter = false;
    st.brandFilter = 'all';
    st.searchQuery = '';
    st.pantryPage = 1;
    document.getElementById('searchInput').value = '';
  }

  function handleDeleteFeedingLog(logId) {
    var st = MP.state;
    var targetLog = st.logs.find(function (lg) { return lg.id === logId; });
    if (!targetLog) return;
    var product = Domain.resolveLogProduct(targetLog);
    var canRevert = targetLog.itemId && (targetLog.flavorChange || Number(targetLog.deductedUnit) > 0 || Number(targetLog.deductedFrac) > 0);
    var units = Number(targetLog.deductedUnit) || 0;
    var unit = targetLog.productUnit || Domain.resolveLogProduct(targetLog, true).unit || '件';
    var restore = units > 0 ? '库存 +' + Utils.formatNumber(units) + ' ' + unit : '恢复开封余量';
    if (units > 0 && (targetLog.portionChange || targetLog.flavorChange || targetLog.deductedFrac > 0)) {
      restore += '，开封余量一并恢复';
    }
    var coverItem = st.items.find(function (item) { return item.id === targetLog.itemId; }) || { category: targetLog.category };
    var options = {
      label: canRevert ? '同时退回库存' : '',
      defaultChecked: Boolean(canRevert),
      deleteLog: {
        category: targetLog.category,
        item: coverItem,
        cover: MP.CATEGORIES[targetLog.category] ? MP.getItemCoverSrc(coverItem) : '',
        name: [product.brand, product.name].filter(Boolean).join(' '),
        meta: [Utils.formatListDate(targetLog.date), product.subtype || targetLog.subtype || MP.CATEGORIES[targetLog.category]?.label].filter(Boolean).join(' · '),
        amount: String(targetLog.amount || '').replace(/^(\d+(?:[./]\d+)?)\s*(?=[^\d\s])/, '$1 '),
        restore: restore
      }
    };
    UI.openConfirm('删除这条记录？', '', '删除', function (doRevert) {
      var existsIdx = st.logs.findIndex(function (lg) { return lg.id === logId; });
      if (existsIdx === -1) return;
      var freshLog = st.logs[existsIdx];
      if (doRevert && !Domain.revertConsumedFromLog(freshLog)) {
        UI.showToast(freshLog.flavorId
          ? '无法安全退回该口味库存，请先核对该口味后续流水。记录已保留。'
          : '无法安全退回库存，记录已保留。取消勾选退回库存后可仅删除记录。');
        return;
      }
      st.logs = st.logs.filter(function (lg) { return lg.id !== logId; });
      Storage.saveToStorage(false, function (ok) {
        if (ok) UI.showToast(doRevert ? '已删除记录并退回对应库存余量' : '已删除该条每日记录');
      });
      UI.renderAll();
    }, options);
  }

  function showFeedSavedToast(logId, undoOpeningOnly) {
    var saved = MP.state.logs.find(function (entry) { return entry.id === logId; });
    if (!saved) return;
    var product = Domain.resolveLogProduct(saved);
    var name = product.name || saved.name || '喂食';
    UI.showToast('已记录 ' + name + ' ' + (saved.amount || ''), '', 'bottom', {
      label: '撤销',
      onClick: function () {
        if (!Storage.canMutate()) return;
        var st = MP.state;
        var log = st.logs.find(function (entry) { return entry.id === logId; });
        if (!log) {
          UI.showToast('喂食记录已不存在，无法撤销');
          return;
        }
        var hasDeduction = Boolean(log.flavorChange || log.portionChange || Number(log.deductedUnit) > 0 || Number(log.deductedFrac) > 0);
        if (hasDeduction && !Domain.revertConsumedFromLog(log)) {
          UI.showToast('库存已发生其他变化，无法安全撤销；喂食记录已保留', '', 'bottom');
          return;
        }
        if (!hasDeduction && undoOpeningOnly && !undoOpeningOnly()) {
          UI.showToast('库存已发生其他变化，无法安全撤销；喂食记录已保留', '', 'bottom');
          return;
        }
        st.logs = st.logs.filter(function (entry) { return entry.id !== logId; });
        Storage.saveToStorage(false, function (ok) {
          if (ok) UI.showToast('已撤销', '', 'bottom');
        });
        UI.renderAll();
      }
    });
  }

  function redemptionMealAmount(item, quantity, fraction) {
    var unit = item.unit || '件';
    if (fraction >= 1 || quantity < 1) return quantity + unit;
    var remainder = Utils.formatRemainFractionText(fraction, unit).replace(/^余/, '剩余');
    var portion = Utils.computePortionGramLabel(remainder, fraction, Utils.itemPortionSpec(item));
    return quantity > 1 ? (quantity - 1) + unit + ' + ' + portion : portion;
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
      target.matches('#retryFullSaveBtn, #exportPreservedMemoryBtn, #rereadStorageBtn, #inspectStorageSourcesBtn, #retryStorageReadBtn, #confirmCancelBtn, #closeItemModalBtn, #closeFeedModalBtn, #closeFlavorOpenModalBtn, #navBtnPantry, #navBtnDaily, #navBtnStats, #navBtnProfile, #navBtnSettings, ' +
            '[data-action="preview-img"], [data-action="item-history"], [data-action="archive-history"], ' +
            '[data-action="card-menu"], [data-compact-detail], [data-redeemed-detail], [data-stock-detail], [data-compact-tip], [data-shelf-progress], [data-open-progress], ' +
            '#closeLightboxBtn, #lightboxDots [data-photo-index], #closePantryDetailBtn, #closeHistoryModalBtn, #dailyHistoryBack, ' +
            '#categoryBar [data-cat], #prevPageBtn, #nextPageBtn, #pageSizeBtn, #pageJumpBtn, .list-pagination [data-page-choice], #statsSubTabSwitch [data-stats-subtab], ' +
            '#palGroupSwitch [data-pal-group], #palTierTabBar [data-tier-tab], ' +
            '#brandScopeBar [data-brand-scope], #brandCurrencyBar [data-brand-currency], #brandSortBtn, #brandShowAllBtn, ' +
            '#dailyWeekDays [data-daily-date], #dailyHistoryFilters [data-daily-history-filter], ' +
            '#dailyHistoryMore, #dailyHistoryList [data-daily-history-date], #prevHistoryPageBtn, #nextHistoryPageBtn, #historyPageJumpBtn, ' +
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

    // 1. Unified 4 Bottom Navigation Tabs: 粮仓库存 / 每日记录 / 喂养分析 / 猫咪档案
    document.getElementById('navBtnPantry').addEventListener('click', function () { UI.switchTab('pantry'); });
    document.getElementById('navBtnDaily').addEventListener('click', function () { UI.switchTab('daily'); });
    document.getElementById('navBtnStats').addEventListener('click', function () { UI.switchTab('stats'); });
    document.getElementById('navBtnProfile').addEventListener('click', function () { UI.switchTab('profile'); });
    document.getElementById('navBtnSettings').addEventListener('click', function () { UI.switchTab('settings'); });
    document.getElementById('retryStorageReadBtn').addEventListener('click', function () {
      if (!Storage.isSessionProtected()) Storage.loadFromStorage(function () { UI.renderAll(); }, { retry: true });
    });
    document.getElementById('retryFullSaveBtn').addEventListener('click', function () {
      Storage.retryFullSave(function (ok) {
        if (!ok) return;
        UI.renderAll();
        UI.showToast('当前数据已完整保存');
      });
    });
    document.getElementById('exportPreservedMemoryBtn').addEventListener('click', function () {
      Storage.exportPreservedMemory().then(function (ok) {
        UI.showToast(ok ? '已发起 JSON 导出，请确认文件已保存' : '未能导出当前完整数据');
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
      Storage.rereadAfterConfirmation(function (ok) {
        UI.renderAll();
        if (!ok) UI.showToast('未读到可替换的完整副本，当前数据仍保留在页面内');
      });
    });

    // 2. Stock entry
    document.getElementById('openAddModalBtn').addEventListener('click', UI.openAddModal);
    document.getElementById('emptyAddBtn').addEventListener('click', UI.openAddModal);
    document.getElementById('closeItemModalBtn').addEventListener('click', UI.requestCloseItemModal);
    ['input', 'change'].forEach(function (type) {
      document.getElementById('itemForm').addEventListener(type, function () { UI.markItemFormDirty(); UI.syncMoreSummary(); });
    });
    document.getElementById('itemForm').addEventListener('click', function (ev) {
      if (ev.target.closest('.stock-form-body button')) { UI.markItemFormDirty(); UI.syncMoreSummary(); }
    });

    document.getElementById('clearSamplesBtn').addEventListener('click', function () {
      var sampleIds = Domain.getSampleItemIds(st.items);
      st.items = st.items.filter(function (it) { return !sampleIds.has(it.id); });
      st.logs = st.logs.filter(function (lg) { return !lg.isSample && !sampleIds.has(lg.itemId); });
      st.stockHistory = st.stockHistory.filter(function (h) { return !h.isSample && !sampleIds.has(h.itemId); });
      Storage.saveToStorage(false, function (ok) {
        if (ok) UI.showToast('示例体验数据已清空');
      });
      UI.renderAll();
    });

    // 3. Pantry status cards, category pills, search and sort
    var statusCards = document.querySelectorAll('[data-status-filter]');
    for (var i = 0; i < statusCards.length; i++) {
      statusCards[i].addEventListener('click', function () {
        var status = this.dataset.statusFilter;
        st.statusFilter = st.statusFilter === status ? 'all' : status;
        if (st.statusFilter === 'empty') st.archiveSortBy = 'finished_desc';
        st.pantryHealthFilter = '';
        st.pantryPage = 1;
        if (Storage.canMutate() && !st.settings.pantryStatusHintSeen) {
          st.settings.pantryStatusHintSeen = true;
          Storage.saveToStorage(true);
        }
        UI.renderAll({ resetMissingCategory: true });
      });
    }

    function resetPantryFilters() {
      clearPantryFilters();
      UI.renderAll();
    }
    document.getElementById('clearPantryFiltersBtn').addEventListener('click', resetPantryFilters);

    document.getElementById('categoryBar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-cat]');
      if (!btn) return;
      st.catFilter = btn.getAttribute('data-cat');
      st.pantryPage = 1;
      UI.renderAll();
    });

    document.getElementById('searchInput').addEventListener('input', function () {
      st.searchQuery = this.value || '';
      st.pantryPage = 1;
      UI.renderPantryList();
    });
    document.getElementById('brandFilterSelect').addEventListener('change', function () {
      st.brandFilter = this.value;
      st.pantryPage = 1;
      UI.renderPantryList();
    });
    document.getElementById('sortSelect').addEventListener('change', function () {
      if (st.statusFilter === 'empty') st.archiveSortBy = this.value;
      else if (st.catFilter === 'supplies') st.supplySortBy = this.value;
      else st.sortBy = this.value;
      st.pantryPage = 1;
      UI.renderPantryList();
    });
    document.getElementById('resetFiltersBtn').addEventListener('click', resetPantryFilters);

    // 视图和每页数量只是显示偏好，但保存要重写全部记录并占住照片仓库：等画面更新完再存，连续切换只存一次。
    // 等待期间不动 st.settings，否则别的页面这时保存会被误判成本页有未保存的修改。
    var pendingViewPrefs = null;
    var viewPrefTimer = 0;
    function viewPref(key) {
      return pendingViewPrefs && Object.hasOwn(pendingViewPrefs, key) ? pendingViewPrefs[key] : st.settings[key];
    }
    function saveViewPref(key, value) {
      pendingViewPrefs = Object.assign({}, pendingViewPrefs);
      pendingViewPrefs[key] = value;
      clearTimeout(viewPrefTimer);
      viewPrefTimer = setTimeout(flushViewPrefs, 800);
    }
    Storage.takePendingViewPrefs = function () {
      clearTimeout(viewPrefTimer);
      var prefs = pendingViewPrefs;
      pendingViewPrefs = null;
      return prefs;
    };
    function flushViewPrefs() {
      if (!pendingViewPrefs) return;
      var changed = Object.keys(pendingViewPrefs).some(function (key) { return st.settings[key] !== pendingViewPrefs[key]; });
      if (changed && Storage.canMutate()) Storage.saveToStorage(true);
      else Storage.takePendingViewPrefs();
    }
    document.addEventListener('visibilitychange', function () { if (document.hidden) flushViewPrefs(); });
    window.addEventListener('pagehide', flushViewPrefs);

    document.getElementById('pantryDisplayToggle').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-display-mode]');
      if (!btn) return;
      st.pantryDisplayMode = btn.getAttribute('data-display-mode');
      st.pantryPageSize = viewPref(st.pantryDisplayMode === 'compact' ? 'compactPantryPageSize' : 'pantryPageSize');
      st.pantryPage = 1;
      if (Storage.canMutate()) saveViewPref('pantryDisplayMode', st.pantryDisplayMode);
      UI.renderPantryList();
      UI.showToast((st.pantryDisplayMode === 'compact' ? '已切换为「极简清单」视图' : '已切换为「详细卡片」视图') +
        (!Storage.canMutate() ? '（仅本次）' : ''), '', 'bottom');
    });

    function bindListPageButtons(pagerId, listId, pageKey, render) {
      var pager = document.getElementById(pagerId);
      function goToPage(page) {
        st[pageKey] = page;
        render();
        var list = document.getElementById(listId);
        // 弹窗里的内容自己滚动：滚回开头，弹窗标题行留在原位
        var scroller = list.closest('[data-page-scroll]');
        if (scroller) { scroller.scrollTop = 0; return; }
        var reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        list.scrollIntoView?.({
          block: 'start',
          behavior: reduceMotion ? 'instant' : 'smooth'
        });
      }
      pager.querySelectorAll('.list-pagination-buttons button').forEach(function (button, index) {
        button.addEventListener('click', function () { goToPage(st[pageKey] + (index === 0 ? -1 : 1)); });
      });
      pager.querySelector('.list-pagination-jump select').addEventListener('change', function () { goToPage(Number(this.value) || 1); });
      pager.querySelectorAll('.list-pagination-size, .list-pagination-jump').forEach(bindPagePopover);
    }
    // 分页的数字格小浮窗：选项来自同一格里隐藏的 select，选中后触发它的 change
    var openPagePopover = null;
    function closePagePopover() {
      if (!openPagePopover) return;
      openPagePopover.querySelector('.page-popover').classList.add('hidden-view');
      openPagePopover.querySelector('.list-pagination-trigger').setAttribute('aria-expanded', 'false');
      openPagePopover = null;
    }
    function bindPagePopover(host) {
      var trigger = host.querySelector('.list-pagination-trigger');
      var select = host.querySelector('select');
      var popover = host.querySelector('.page-popover');
      trigger.addEventListener('click', function () {
        var wasOpen = openPagePopover === host;
        closePagePopover();
        if (wasOpen) return;
        var values = Array.from(select.options, function (option) { return option.value; });
        // 25 页（5 排）以内全部显示；更多时数字格内部滚动，底部固定头尾两个按钮
        var isLong = values.length > 25;
        popover.innerHTML = '<div class="page-popover-grid">' + values.map(function (value) {
          return '<button type="button" data-page-choice="' + value + '"' + (value === select.value ? ' aria-current="true"' : '') + '>' + value + '</button>';
        }).join('') + '</div>' + (isLong ? '<div class="page-popover-ends"><button type="button" data-page-choice="' + values[0] + '">第一页</button>' +
          '<button type="button" data-page-choice="' + values[values.length - 1] + '">最后一页</button></div>' : '');
        popover.classList.toggle('is-long', isLong);
        popover.classList.toggle('is-few', values.length < 5);
        popover.classList.remove('hidden-view', 'is-below');
        // 上方放不下（分页条靠近屏幕或弹窗顶部）时改为向下弹出
        var sheet = host.closest('[data-page-scroll]') || host.closest('.modal-sheet');
        var isBelow = popover.getBoundingClientRect().top < (sheet ? sheet.getBoundingClientRect().top : 0);
        popover.classList.toggle('is-below', isBelow);
        if (isBelow) popover.scrollIntoView?.({ block: 'nearest' });
        trigger.setAttribute('aria-expanded', 'true');
        openPagePopover = host;
        var grid = popover.querySelector('.page-popover-grid');
        var current = grid.querySelector('[aria-current]');
        if (isLong && current) grid.scrollTop = current.offsetTop - grid.offsetTop - (grid.clientHeight - current.offsetHeight) / 2;
      });
      popover.addEventListener('click', function (ev) {
        var choice = ev.target.closest('[data-page-choice]');
        if (!choice) return;
        var previous = select.value;
        closePagePopover();
        trigger.focus({ preventScroll: true });
        if (choice.dataset.pageChoice === previous) return;
        select.value = choice.dataset.pageChoice;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        if (!Storage.canMutate() && select.id === 'pageSizeSelect') select.value = previous;
      });
    }
    document.addEventListener('click', function (ev) {
      if (openPagePopover && !openPagePopover.contains(ev.target)) closePagePopover();
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !openPagePopover) return;
      ev.stopPropagation(); // 只关浮窗，不连带关掉外层弹窗
      var trigger = openPagePopover.querySelector('.list-pagination-trigger');
      closePagePopover();
      trigger.focus({ preventScroll: true });
    }, true);
    bindListPageButtons('pantryPaginationBar', 'pantryList', 'pantryPage', UI.renderPantryList);
    document.getElementById('pageSizeSelect').addEventListener('change', function () {
      st.pantryPageSize = Number(this.value) || 5;
      saveViewPref(st.pantryDisplayMode === 'compact' ? 'compactPantryPageSize' : 'pantryPageSize', st.pantryPageSize);
      st.pantryPage = 1;
      UI.renderPantryList();
    });

    // 4. Pantry Card Delegated Actions (Preview, History, Feed & Restock allowed in Read-Only; Destructive edits require Edit Mode)
    var shelfTipTimer;
    var currentShelfTip;
    var shelfPressTimer;
    var compactTipTimer;
    var currentCompactButton;
    var pantryList = document.getElementById('pantryList');
    var pantryDetailBody = document.getElementById('pantryDetailBody');
    var pantryDetailBackdrop = document.getElementById('pantryDetailBackdrop');
    var pantryDetailSheet = pantryDetailBackdrop.querySelector('.pantry-detail-sheet');
    var pantryDetailScroll = 0;
    var detailDrag = null;
    var openCompactRow = null;
    var compactGesture = null;
    var suppressCompactClick = false;
    var compactHintChecked = false;
    function setCompactRowOpen(row, open) {
      if (openCompactRow && openCompactRow !== row) setCompactRowOpen(openCompactRow, false);
      if (!row) return;
      row.classList.toggle('is-open', open);
      row.querySelector('.compact-row-main').style.transform = '';
      var action = row.querySelector('.compact-swipe-action');
      if (action) {
        if (!open && document.activeElement === action) row.querySelector('.compact-row-main').focus();
        action.tabIndex = open ? 0 : -1;
        action.setAttribute('aria-hidden', String(!open));
        action.toggleAttribute('inert', !open);
      }
      openCompactRow = open ? row : null;
    }
    UI.maybeShowCompactSwipeHint = function () {
      if (Storage.isPhotoReadOnly()) return;
      if (compactHintChecked) return;
      var row = pantryList.querySelector('.compact-stock-card:has(.compact-swipe-action)');
      if (!row) return;
      compactHintChecked = true;
      Storage.recordCompactSwipeHint(function (recorded) {
        if (!recorded || !row.isConnected) return;
        if (global.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        row.classList.add('compact-swipe-hint');
        row.addEventListener('animationend', function () { row.classList.remove('compact-swipe-hint'); }, { once: true });
      });
    };
    UI.closePantryDetail = function () {
      if (pantryDetailBackdrop.classList.contains('hidden-view')) return;
      UI.hideModal('pantryDetailBackdrop');
      pantryDetailBody.innerHTML = '';
      document.body.classList.remove('pantry-detail-open');
      document.body.style.removeProperty('--pantry-detail-scroll');
      global.scrollTo(0, pantryDetailScroll);
    };
    document.getElementById('closePantryDetailBtn').addEventListener('click', UI.closePantryDetail);
    document.getElementById('pantryDetailBackdrop').addEventListener('click', function (ev) {
      if (ev.target === this) UI.closePantryDetail();
    });
    [pantryDetailSheet.querySelector('.pantry-detail-grip-area'), pantryDetailSheet.querySelector('.pantry-detail-header')].forEach(function (handle) {
      handle.addEventListener('pointerdown', function (ev) {
        if (!ev.isPrimary || ev.button !== 0 || ev.target.closest('button')) return;
        detailDrag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, active: false };
      });
      handle.addEventListener('pointermove', function (ev) {
        if (!detailDrag || ev.pointerId !== detailDrag.id) return;
        var dx = ev.clientX - detailDrag.x;
        var dy = ev.clientY - detailDrag.y;
        if (!detailDrag.active) {
          if (dy <= 8 || dy <= Math.abs(dx)) return;
          detailDrag.active = true;
          handle.setPointerCapture?.(ev.pointerId);
        }
        ev.preventDefault();
        pantryDetailSheet.style.transform = 'translateY(' + Math.max(0, dy) + 'px)';
      });
      function finishDetailDrag(ev) {
        if (!detailDrag || ev.pointerId !== detailDrag.id) return;
        var shouldClose = ev.type !== 'pointercancel' && detailDrag.active && ev.clientY - detailDrag.y > 80;
        detailDrag = null;
        pantryDetailSheet.style.transform = '';
        if (shouldClose) UI.closePantryDetail();
      }
      handle.addEventListener('pointerup', finishDetailDrag);
      handle.addEventListener('pointercancel', finishDetailDrag);
    });
    pantryList.addEventListener('pointerdown', function (ev) {
      var row = ev.target.closest('.compact-stock-card');
      if (!row || !row.querySelector('.compact-swipe-action') || !ev.isPrimary || ev.button !== 0 ||
          !ev.target.closest('.compact-row-main')) return;
      compactGesture = { row: row, id: ev.pointerId, x: ev.clientX, y: ev.clientY, wasOpen: row.classList.contains('is-open'), horizontal: false };
    });
    pantryList.addEventListener('pointermove', function (ev) {
      var gesture = compactGesture;
      if (!gesture || gesture.id !== ev.pointerId) return;
      var dx = ev.clientX - gesture.x;
      var dy = ev.clientY - gesture.y;
      if (!gesture.horizontal) {
        if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { compactGesture = null; return; }
        if (Math.abs(dx) <= 8 || Math.abs(dx) <= Math.abs(dy) * 1.25) return;
        gesture.horizontal = true;
        if (openCompactRow && openCompactRow !== gesture.row) setCompactRowOpen(openCompactRow, false);
        gesture.row.classList.remove('compact-swipe-hint');
        gesture.row.classList.add('is-dragging');
        gesture.row.setPointerCapture?.(ev.pointerId);
      }
      ev.preventDefault();
      var offset = Math.max(-88, Math.min(0, (gesture.wasOpen ? -88 : 0) + dx));
      gesture.row.querySelector('.compact-row-main').style.transform = 'translateX(' + offset + 'px)';
    });
    function finishCompactGesture(ev) {
      var gesture = compactGesture;
      if (!gesture || gesture.id !== ev.pointerId) return;
      compactGesture = null;
      if (!gesture.horizontal) return;
      var dx = ev.clientX - gesture.x;
      gesture.row.classList.remove('is-dragging');
      var open = ev.type === 'pointercancel' ? gesture.wasOpen
        : gesture.wasOpen ? dx <= 88 / 3 : dx < -88 / 3;
      setCompactRowOpen(gesture.row, open);
      suppressCompactClick = true;
      global.setTimeout(function () { suppressCompactClick = false; }, 350);
    }
    pantryList.addEventListener('pointerup', finishCompactGesture);
    pantryList.addEventListener('pointercancel', finishCompactGesture);
    pantryList.addEventListener('keydown', function (ev) {
      var row = ev.target.closest('.compact-stock-card');
      if (!row || !row.querySelector('.compact-swipe-action')) return;
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight' || ev.key === 'Escape') {
        ev.preventDefault();
        setCompactRowOpen(row, ev.key === 'ArrowLeft');
      }
    });
    function closeCompactTip() {
      clearTimeout(compactTipTimer);
      if (!currentCompactButton) return;
      currentCompactButton.setAttribute('aria-expanded', 'false');
      currentCompactButton.nextElementSibling.hidden = true;
      currentCompactButton = null;
    }
    function showShelfTip(progress) {
      if (currentShelfTip) currentShelfTip.classList.add('hidden-view');
      var tip = progress.closest('.detail-card-shelf, .detail-card-open-progress').querySelector('.detail-card-shelf-tip');
      tip.textContent = progress.getAttribute('aria-label');
      tip.classList.remove('hidden-view');
      currentShelfTip = tip;
      clearTimeout(shelfTipTimer);
      shelfTipTimer = setTimeout(function () { tip.classList.add('hidden-view'); }, 2000);
    }
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (event) {
      pantryList.addEventListener(event, function () { clearTimeout(shelfPressTimer); });
    });
    pantryList.addEventListener('pointerdown', function (ev) {
      var progress = ev.target.closest('[data-shelf-progress], [data-open-progress]');
      if (progress && ev.isPrimary && ev.button === 0) {
        clearTimeout(shelfPressTimer);
        shelfPressTimer = setTimeout(function () { if (progress.isConnected) showShelfTip(progress); }, 450);
      }
    });
    function handleShelfTip(ev) {
      var progress = ev.target.closest('[data-shelf-progress], [data-open-progress]');
      if (!progress) return false;
      ev.preventDefault();
      showShelfTip(progress);
      return true;
    }
    pantryList.addEventListener('contextmenu', handleShelfTip);
    function closeCardMenus(except) {
      document.querySelectorAll('#pantryList .card-overflow-menu:not(.hidden-view), #pantryDetailBody .card-overflow-menu:not(.hidden-view)').forEach(function (menu) {
        if (menu === except) return;
        menu.classList.add('hidden-view');
        menu.previousElementSibling?.setAttribute('aria-expanded', 'false');
      });
    }
    function recordItemOpened(target, date) {
      if (!Storage.canMutate()) return false;
      if (!target || target.isOpened || target.flavors) return false;
      var unit = target.unit || '件';
      var quantity = Number(target.quantity) || 0;
      target.isOpened = true;
      target.openedDate = date || Utils.getTodayStr();
      if (target.category !== 'supplies' && target.openDaysLimit === undefined) {
        target.openDaysLimit = (MP.CATEGORIES[target.category] || MP.CATEGORIES.dry).defaultOpenDays;
      }
      Domain.appendStockHistory({
        date: target.openedDate, action: 'open', itemId: target.id, category: target.category,
        openingDate: target.openedDate,
        brand: target.brand, name: target.name, unit: unit, deltaText: '拆封 1' + unit,
        beforeQty: quantity, afterQty: quantity,
        note: target.category === 'supplies' ? '记录日用品开始使用日期'
          : target.openDaysLimit > 0 ? '开启拆封保鲜倒计时（建议 ' + target.openDaysLimit + ' 天内吃完）' : '已记录开封日期'
      });
      return true;
    }
    function recordFlavorOpened(item, flavor, date) {
      if (!Storage.canMutate()) return false;
      var openedDate = Utils.normalizeDateStr(date) || Utils.getTodayStr();
      if (!item || !flavor || !Domain.openFlavor(item, flavor, openedDate)) return false;
      Storage.saveToStorage(false, function (ok) { if (ok) toastOpened(openedDate); });
      if (!document.getElementById('feedModalBackdrop').classList.contains('hidden-view') &&
          document.getElementById('feedItemId').value === item.id) {
        UI.updateFeedFlavor(item);
      }
      UI.renderAll();
      return true;
    }
    function toastOpened(date, placement) {
      UI.showToast(date === Utils.getTodayStr() ? '已记录今天开封' :
        '已记录开封日期：' + Utils.formatCnDateText(date), '', placement);
    }
    function setPantryDetailMode(redeemed) {
      document.getElementById('pantryDetailTitle').textContent = redeemed ? '核销记录' : '批次详情';
      document.getElementById('pantryDetailTag').classList.toggle('hidden-view', !redeemed);
      document.getElementById('closePantryDetailBtn').setAttribute('aria-label', redeemed ? '关闭核销记录' : '关闭批次详情');
      pantryDetailSheet.classList.toggle('is-redeemed', redeemed);
    }
    function openRedeemedDetail(key) {
      var detail = typeof UI.renderRedeemedDetail === 'function' ? UI.renderRedeemedDetail(key) : '';
      if (!detail) { UI.showToast('该核销记录已不存在，请刷新列表'); return; }
      showPantryDetail(detail, true);
    }
    function showPantryDetail(detail, redeemed) {
      setPantryDetailMode(redeemed);
      pantryDetailBody.innerHTML = detail;
      // 弹窗已经打开（核销记录 → 同款在库）：只换内容，保留原来的列表滚动位置和焦点返回处
      if (!pantryDetailBackdrop.classList.contains('hidden-view')) {
        pantryDetailSheet.scrollTop = 0;
        document.getElementById('closePantryDetailBtn').focus({ preventScroll: true });
        return;
      }
      pantryDetailScroll = global.scrollY || 0;
      document.body.style.setProperty('--pantry-detail-scroll', -pantryDetailScroll + 'px');
      document.body.classList.add('pantry-detail-open');
      UI.showModal('pantryDetailBackdrop', 'closePantryDetailBtn');
    }
    function openPantryDetail(id) {
      var detail = UI.renderPantryDetail(id);
      if (!detail) { UI.showToast('该批次已不存在，请刷新列表'); return; }
      showPantryDetail(detail, false);
    }

    function handlePantryAction(ev) {
      var stockLink = ev.target.closest('[data-stock-detail]');
      if (stockLink) { openPantryDetail(stockLink.dataset.stockDetail); return; }
      var redeemedRow = ev.target.closest('[data-redeemed-detail]');
      if (redeemedRow) {
        if (suppressCompactClick) { suppressCompactClick = false; return; }
        var tappedOpenRow = openCompactRow && openCompactRow.contains(redeemedRow);
        if (openCompactRow) setCompactRowOpen(openCompactRow, false);
        if (tappedOpenRow) return;
        openRedeemedDetail(redeemedRow.dataset.redeemedDetail);
        return;
      }
      var compactDetail = ev.target.closest('[data-compact-detail]');
      if (compactDetail) {
        if (suppressCompactClick) { suppressCompactClick = false; return; }
        var row = compactDetail.closest('.compact-stock-card');
        if (row.classList.contains('is-open')) { setCompactRowOpen(row, false); return; }
        if (openCompactRow) setCompactRowOpen(openCompactRow, false);
        openPantryDetail(compactDetail.dataset.compactDetail);
        return;
      }
      if (handleShelfTip(ev)) return;
      var compactButton = ev.target.closest('[data-compact-tip]');
      if (compactButton) {
        var openingTip = compactButton.getAttribute('aria-expanded') !== 'true';
        closeCompactTip();
        closeCardMenus();
        if (openingTip) {
          compactButton.setAttribute('aria-expanded', 'true');
          compactButton.nextElementSibling.hidden = false;
          currentCompactButton = compactButton;
          if (compactButton.dataset.compactTip === 'palatability') {
            compactTipTimer = setTimeout(closeCompactTip, 2000);
          }
        }
        return;
      }
      var btn = ev.target.closest('[data-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-action');
      if (action === 'card-menu') {
        var menu = btn.nextElementSibling;
        var opening = menu.classList.contains('hidden-view');
        closeCardMenus(opening ? menu : null);
        menu.classList.toggle('hidden-view', !opening);
        btn.setAttribute('aria-expanded', String(opening));
        return;
      }
      closeCardMenus();
      if (btn.closest('#pantryDetailBody') && action !== 'log-feed') UI.closePantryDetail();
      if (btn.closest('.compact-swipe-action') && openCompactRow) setCompactRowOpen(openCompactRow, false);
      var id = btn.getAttribute('data-id');
      if (action === 'item-history' || action === 'archive-history') {
        UI.openStockHistoryModal(id, action === 'archive-history');
        return;
      }

      var target = st.items.find(function (x) { return x.id === id; });
      if (!target) return;

      if (target.flavors && action === 'toggle-open') {
        UI.openFlavorOpenModal(target);
        return;
      }
      if (target.flavors && ['consume-one', 'mark-empty'].indexOf(action) !== -1) {
        UI.openFeedModal(target.id);
        UI.showToast('选择口味并填写份量，保存时可同步扣减库存');
        return;
      }

      if (action === 'preview-img') {
        UI.openLightbox(target);
      } else if (action === 'log-feed') {
        UI.openFeedModal(target.id, undefined, false, true);
      } else if (action === 'restock-new' || action === 'restore-stock') {
        UI.openRestockModal(target);
      } else if (action === 'edit') {
        UI.openEditModal(id);
      } else if (action === 'toggle-open') {
        var openToday = Utils.getTodayStr();
        UI.openConfirm('确认记录开封？', '', '确认开封', function (checked, quantity, mealQuantity, selectedDate) {
          if (!st.items.includes(target) || target.isOpened) return;
          if (recordItemOpened(target, selectedDate)) {
            var openedDate = target.openedDate;
            Storage.saveToStorage(false, function (ok) {
              if (ok) toastOpened(openedDate, target.category === 'supplies' ? 'bottom' : '');
            });
            UI.renderAll();
          }
        }, { confirmTone: 'accent', openDateItem: target, openDate: openToday });
      } else if (action === 'consume-one' || action === 'mark-empty') {
        var curQ = Number(target.quantity) || 0;
        if (curQ <= 0) return;
        if (target.category === 'supplies' && !target.isOpened) {
          UI.showToast('请先记录开封日期');
          return;
        }
        var unit = target.unit || '件';
        var fraction = target.isOpened && Number(target.openRemainFraction) > 0 ? Number(target.openRemainFraction) : 1;
        var feedingDate = MP.isFoodCategory(target.category) ? Utils.getFeedingDate() : Utils.getTodayStr();
        var mealUnit = target.category !== 'supplies' && Domain.isSingleServingUnit(target)
          ? redemptionMealAmount(target, Math.min(1, curQ), fraction) : '';
        UI.openConfirm('确认库存核销？', target.category === 'supplies'
          ? '核销后将减少库存并更新日用品使用周期。'
          : '核销后将减少库存并更新归档。' + (mealUnit ? '勾选后会补记到 ' + Utils.formatCnDateText(feedingDate).replace(/^\d+年/, '') +
            ' 的每日记录（一件记 ' + mealUnit + '）。' : ''), '确认核销', function (alsoLogMeal, quantity, mealQuantity, medicationUsageMode) {
          if (target.category === 'supplies') alsoLogMeal = false;
          if (!st.items.includes(target) || Number(target.quantity) !== curQ) {
            UI.showToast('库存已变化，请重新核销');
            return;
          }
          var today = Utils.getTodayStr();
          var medicationPendingIdsBefore = target.category === 'med' ? (target.medicationUsageEvents || [])
            .filter(function (event) { return event.pending; }).map(function (event) { return event.id; }) : undefined;
          var usedCount = Domain.recordConsumedUnits(target, quantity, today, '', null, medicationUsageMode);
          if (!usedCount) return;
          if (alsoLogMeal) {
            var confirmed = Math.min(usedCount, mealQuantity);
            var amount = redemptionMealAmount(target, confirmed, fraction);
            Domain.appendFeedingLog({
              date: feedingDate,
              mealSlot: target.category === 'med' ? 'care' : Utils.getCurrentMealSlot(),
              itemId: target.id, category: target.category, subtype: target.subtype,
              brand: target.brand, name: target.name, amount: amount,
              medicationUsageMode: medicationUsageMode,
              medicationPendingIdsBefore: medicationPendingIdsBefore,
              note: '库存核销 ' + usedCount + unit + '，仅补记确认喂食的份量',
              deductedUnit: confirmed, deductedFrac: fraction, consumeHistoryId: st.stockHistory[0].id
            });
          }
          Storage.saveToStorage(false, function (ok) {
            if (ok) UI.showToast(alsoLogMeal ? '已核销库存并补记喂食，归属 ' + feedingDate + '，可在每日记录中修改日期' : '已核销库存', '', target.category === 'supplies' ? 'bottom' : '');
          });
          UI.renderAll();
        }, {
          label: mealUnit ? '记入每日记录' : '',
          confirmTone: 'accent',
          defaultChecked: false,
          medicationUsageMode: target.category === 'med',
          redemption: { quantity: curQ, unit: unit, all: action === 'mark-empty' }
        });
      } else if (action === 'delete') {
        var linkedDeductions = st.logs.some(function (log) {
          return log.itemId === id && (log.portionChange || log.flavorChange || Number(log.deductedUnit) > 0 || Number(log.deductedFrac) > 0);
        });
        UI.openConfirm('删除这条批次记录？', '将移除「' + target.brand + ' ' + target.name + '」，删除后不可撤销。' +
          (linkedDeductions ? ' 关联的喂食记录会保留，但原扣减将无法自动退回。' : '') +
          (target.sourceBatchId && st.items.some(function (item) { return item.id === target.sourceBatchId; })
            ? ' 只删除选中的历史归档，原批次仍保留。' : ''), '确认删除', function () {
          if (!st.items.includes(target)) return;
          var oldQty = Number(target.quantity) || 0;
          // Detach any linked finished archive so historical eaten records aren't orphaned
          st.items.forEach(function (x) {
            if (x.sourceBatchId === id) x.sourceBatchId = '';
          });
          st.items = st.items.filter(function (x) { return x.id !== id; });
          Domain.appendStockHistory({
            action: 'delete',
            itemId: id,
            isSample: target.isSample,
            category: target.category,
            brand: target.brand,
            name: target.name,
            unit: target.unit || '件',
            deltaText: oldQty > 0 ? ('-' + oldQty + (target.unit || '件')) : '删除归档',
            beforeQty: oldQty,
            afterQty: 0,
            note: '手动删除批次记录'
          });
          if (!document.getElementById('itemModalBackdrop').classList.contains('hidden-view') &&
              document.getElementById('fieldId').value === id) UI.closeItemModal();
          Storage.saveToStorage(false, function (ok) {
            if (ok) UI.showToast('批次记录已删除');
          });
          UI.renderAll();
        });
      }
    }
    pantryList.addEventListener('click', handlePantryAction);
    pantryDetailBody.addEventListener('click', handlePantryAction);
    document.getElementById('deleteItemFromEditBtn')?.addEventListener('click', handlePantryAction);
    document.addEventListener('click', function (ev) {
      if (!ev.target.closest('.card-overflow')) closeCardMenus();
      if (!ev.target.closest('.compact-tip-wrap')) closeCompactTip();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape') return;
      var menuTrigger = pantryList.querySelector('[data-action="card-menu"][aria-expanded="true"]');
      if (menuTrigger) {
        ev.preventDefault();
        closeCardMenus();
        menuTrigger.focus();
      }
      closeCompactTip();
    });

    // 5. Daily Feeding Log Controls & Quick Feed
    document.getElementById('openQuickFeedBtn').addEventListener('click', function () {
      UI.openFeedModal('', st.dailyDateSelected ? st.selectedLogDate : undefined, false, false, true);
    });
    document.getElementById('dailyQuickFeedBox').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-quick-feed-item]');
      if (!btn) return;
      UI.openFeedModal(btn.getAttribute('data-quick-feed-item'), st.dailyDateSelected ? st.selectedLogDate : undefined, false, false, true);
    });
    document.getElementById('closeFeedModalBtn').addEventListener('click', UI.requestCloseFeedModal);
    document.getElementById('feedModalBackdrop').addEventListener('click', function (ev) {
      if (ev.target === document.getElementById('feedModalBackdrop')) UI.requestCloseFeedModal();
    });
    ['input', 'change'].forEach(function (type) {
      document.getElementById('feedForm').addEventListener(type, function (ev) { if (ev.isTrusted) UI.markFeedFormDirty(); });
    });
    document.getElementById('feedForm').addEventListener('click', function (ev) {
      if (ev.isTrusted && ev.target.closest('button:not(#feedExpiredSwap)')) UI.markFeedFormDirty();
      setTimeout(UI.syncFeedExpiredBar, 0);
    });
    document.getElementById('feedForm').addEventListener('change', function () { setTimeout(UI.syncFeedExpiredBar, 0); });
    document.getElementById('feedExpiredSwap').addEventListener('click', function () {
      var picker = document.getElementById('feedStockPicker');
      picker.open = true;
      picker.scrollIntoView({ block: 'center' });
    });
    UI.bindSheetSwipeClose(document.querySelector('.feed-form-sheet'), UI.requestCloseFeedModal);
    UI.bindScrollDivider(document.querySelector('#feedForm .feed-form-fields'), document.querySelector('.feed-form-header'));
    UI.bindFormKeyboard();
    UI.bindNoteFields();
    UI.bindScrollFades();
    UI.bindHScrolls();
    UI.initPageRoutes();
    UI.mountFormFloatBack({
      button: document.getElementById('itemFloatBack'), tag: document.querySelector('#itemModalBackdrop .form-hang-tag'), root: document.querySelector('#itemModalBackdrop .stock-form-sheet'),
      onBack: function () { UI.requestCloseItemModal(); }
    });

    ['dailyPrevWeek', 'dailyNextWeek'].forEach(function (id, index) {
      document.getElementById(id).addEventListener('click', function () {
        st.dailyDateSelected = true;
        selectLogDate(UI.shiftDailyWeek(index ? 7 : -7));
        UI.renderDailyView();
      });
    });
    document.getElementById('goTodayBtn').addEventListener('click', function () {
      st.dailyDateSelected = true;
      var today = Utils.getLocalTodayStr();
      selectLogDate(today);
      UI.syncDailyWeek(today, true);
      UI.renderDailyView();
      document.querySelector('#dailyWeekDays [aria-current="date"]').focus();
    });
    document.getElementById('dailyWeekDays').addEventListener('click', function (ev) {
      var day = ev.target.closest('[data-daily-date]');
      if (!day) return;
      st.dailyDateSelected = true;
      selectLogDate(day.dataset.dailyDate);
      UI.renderDailyView();
      document.querySelector('#dailyWeekDays [aria-current="date"]').focus();
    });

    document.getElementById('dailyFeedTimeline').addEventListener('click', function (ev) {
      var addBtn = ev.target.closest('[data-daily-add]');
      if (addBtn) { UI.openFeedModal('', st.dailyDateSelected ? st.selectedLogDate : undefined, false, false, true); return; }
      var action = ev.target.closest('[data-edit-log], [data-del-log]');
      if (action) {
        var menu = action.closest('details');
        menu.open = false;
        menu.querySelector('summary').focus();
      }
      var editBtn = ev.target.closest('[data-edit-log]');
      if (editBtn) {
        UI.openEditFeedModal(editBtn.getAttribute('data-edit-log'));
        return;
      }
      var delBtn = ev.target.closest('[data-del-log]');
      if (delBtn) handleDeleteFeedingLog(delBtn.getAttribute('data-del-log'));
    });

    window.addEventListener('resize', UI.syncDailyQuickFeedFade);
    document.getElementById('dailyWeekTitle').addEventListener('click', UI.openDailyHistory);
    document.getElementById('jumpToAllDatesBtn').addEventListener('click', UI.openDailyHistory);
    document.getElementById('dailyHistoryBack').addEventListener('click', UI.closeDailyHistory);
    document.getElementById('dailyHistoryMore').addEventListener('click', UI.loadMoreDailyHistory);
    document.getElementById('dailyHistoryFilters').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-daily-history-filter]');
      if (btn) UI.filterDailyHistory(btn.dataset.dailyHistoryFilter);
    });
    document.getElementById('dailyHistoryList').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-daily-history-date]');
      if (!btn) return;
      st.dailyDateSelected = true;
      selectLogDate(btn.dataset.dailyHistoryDate);
      UI.syncDailyWeek(st.selectedLogDate);
      UI.closeDailyHistory();
      document.querySelector('#dailyWeekDays [aria-current="date"]').focus();
    });
    document.addEventListener('click', function (ev) {
      document.querySelectorAll('.daily-record-menu[open]').forEach(function (menu) {
        if (!menu.contains(ev.target)) menu.open = false;
      });
    });

    // 6. Feed Form Interactions & Split-Can Stock Deduction
    function selectedFeedItem() {
      var id = document.getElementById('feedItemId').value;
      return st.items.find(function (item) { return item.id === id; });
    }

    function feedLogTime(log) {
      var value = Utils.normalizeFeedingDateTime(log && log.fedAt || '');
      return value ? new Date(value).getTime() : NaN;
    }

    function sameFeedProduct(log, itemId, category, brand, name) {
      if (!log || MP.getCategoryGroup(log.category) !== 'food' || Domain.getCareType(log)) return false;
      if (itemId && log.itemId) return itemId === log.itemId;
      return log.category === category && String(log.brand || '').trim() === brand && String(log.name || '').trim() === name;
    }

    function feedRiskReasons(data) {
      var reasons = [];
      var newTime = feedLogTime({ fedAt: data.fedAt });
      if (data.fedAt && data.fedAt > Utils.getNowDateTimeStr().replace(' ', 'T')) {
        reasons.push({ title: '喂食时间还没到', label: '喂食时间', value: data.fedAt.replace('T', ' '), note: '晚于现在' });
      }
      if (data.editLogId || data.isMedication) return reasons;
      var previous = st.logs.find(function (log) { return MP.getCategoryGroup(log.category) === 'food' && !Domain.getCareType(log); });
      if (previous && sameFeedProduct(previous, data.itemId, data.category, data.brand, data.name) &&
          previous.amount === data.amount && Number.isFinite(newTime)) {
        var previousTime = feedLogTime(previous);
        var minutes = Math.abs(newTime - previousTime) / 60000;
        if (Number.isFinite(previousTime) && minutes <= MP.FEED_DUPLICATE_WINDOW_MINUTES) {
          reasons.push({ title: '好像已经记过了', label: '和上一条相同', value: data.amount, note: MP.FEED_DUPLICATE_WINDOW_MINUTES + '分钟以内' });
        }
      }
      var item = selectedFeedItem();
      var probe = {
        category: data.category, itemId: data.itemId, brand: data.brand, name: data.name, amount: data.amount,
        productUnit: item?.unit, productUnitWeightGrams: item?.unit_net_weight_g,
        productFeedUsageUnit: item && UI.feedUsageUnit(item), productFeedUsagePerItem: item?.feedUsagePerItem
      };
      var grams = UI.getFeedingAmount(probe).grams;
      var recent = st.logs.filter(function (log) {
        return sameFeedProduct(log, data.itemId, data.category, data.brand, data.name) && UI.getFeedingAmount(log).grams !== null;
      }).slice(0, MP.FEED_RECENT_PORTION_SAMPLE_SIZE);
      if (grams !== null && recent.length) {
        var average = recent.reduce(function (sum, log) { return sum + UI.getFeedingAmount(log).grams; }, 0) / recent.length;
        var limit = average * MP.FEED_RECENT_PORTION_LIMIT_MULTIPLIER;
        if (grams > limit) reasons.push({ title: '这次比平时多很多', label: '这次份量',
          value: Utils.formatQuantity(grams, '克'), note: '平时约 ' + Utils.formatQuantity(Math.round(average * 10) / 10, '克') });
      }
      var target = Number(st.settings.dailyFeedGrams && st.settings.dailyFeedGrams[data.category]);
      if (grams !== null && target > 0 && data.date === Utils.getFeedingDate()) {
        var current = st.logs.reduce(function (sum, log) {
          if (log.date !== data.date || log.category !== data.category || Domain.getCareType(log)) return sum;
          var value = UI.getFeedingAmount(log).grams;
          return sum + (value === null ? 0 : value);
        }, 0);
        if (current + grams > target) {
          reasons.push({ title: '会超过每日目标', label: '当天' + MP.CATEGORIES[data.category].label + '总量',
            value: Utils.formatQuantity(current + grams, '克'), note: '目标 ' + Utils.formatQuantity(target, '克') });
        }
      }
      return reasons;
    }

    var feedPalatabilityField = document.getElementById('feedFlavorPal');
    feedPalatabilityField.addEventListener('change', function () {
      feedPalatabilityField.dataset.manual = '1';
      UI.syncFeedPalatabilityChoices();
    });
    document.getElementById('feedPalatabilityChoices').addEventListener('click', function (ev) {
      var choice = ev.target.closest('[data-feed-palatability]');
      if (!choice) return;
      feedPalatabilityField.value = feedPalatabilityField.value === choice.dataset.feedPalatability ? '' : choice.dataset.feedPalatability;
      feedPalatabilityField.dispatchEvent(new Event('change'));
    });
    document.getElementById('feedFlavorSelect').addEventListener('change', function () {
      var item = selectedFeedItem();
      var defaulted = UI.updateFeedFlavor(item);
      UI.syncFeedSplitCanUI(item, defaulted);
    });
    document.getElementById('feedReopenLink').addEventListener('click', function () {
      var item = selectedFeedItem();
      var stock = UI.getFeedFlavor(item) || item;
      UI.showToast(stock && Number(stock.openRemainFraction) > 0
        ? '请填写超过当前开封余量的份量，再记录新开封'
        : '请先在库存中填写当前开封余量，再记录新开封');
    });
    var stockSelect = document.getElementById('feedStockSelect');
    stockSelect.addEventListener('change', function () { UI.applyFeedBatchChange(this.value); });
    var stockPicker = document.getElementById('feedStockPicker');
    var stockTrigger = document.getElementById('feedStockPickerTrigger');
    document.getElementById('feedStockSearch').addEventListener('input', UI.filterFeedStockChoices);
    stockPicker.addEventListener('toggle', function () {
      if (!stockPicker.open) return;
      var results = document.getElementById('feedStockResults');
      var selected = results.querySelector('[aria-pressed="true"]:not([hidden])');
      if (selected) results.scrollTop = Math.max(0, selected.offsetTop - (results.clientHeight - selected.offsetHeight) / 2);
    });
    stockPicker.addEventListener('click', function (ev) {
      if (stockSelect.disabled) { ev.preventDefault(); return; }
      var option = ev.target.closest('[data-feed-stock-id]');
      if (!option) return;
      stockSelect.value = option.dataset.feedStockId;
      stockSelect.dispatchEvent(new Event('change'));
      stockPicker.open = false;
      if (ev.detail === 0) {
        (stockSelect.value && stockSelect.value !== '__unstocked__' ? stockTrigger :
          document.getElementById(stockSelect.value === '__unstocked__' ? 'feedNameInput' : 'feedBrandInput')).focus();
      }
    });
    stockPicker.addEventListener('keydown', function (ev) {
      if (!stockPicker.open || ev.key !== 'Escape') return;
      ev.stopPropagation();
      stockPicker.open = false;
      stockTrigger.focus();
    });
    document.getElementById('feedReturnToStock').addEventListener('click', UI.returnToFeedStock);
    document.getElementById('feedCategorySelect').addEventListener('change', UI.syncMedReminderVisibility);
    document.getElementById('feedMealSlot').addEventListener('change', UI.syncMedReminderVisibility);
    var mealPicker = document.getElementById('feedMealPicker');
    mealPicker.addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-meal-slot]');
      if (!button) return;
      var field = document.getElementById('feedMealSlot');
      var nextSlot = button.dataset.mealSlot;
      var typeChanged = (field.value === 'care') !== (nextSlot === 'care');
      if (typeChanged && stockSelect.disabled) {
        UI.showToast('这条记录已关联库存，无法切换记录类型');
        return;
      }
      document.getElementById('feedForm').dataset.mealSlotManual = 'true';
      if (typeChanged) document.getElementById('feedNextReminderDays').value = '0';
      field.value = nextSlot;
      var category = document.getElementById('feedCategorySelect');
      if (typeChanged && !selectedFeedItem()) {
        category.value = nextSlot === 'care'
          ? (document.getElementById('feedForm').dataset.careType === 'supplement' ? 'supp' : 'med') : 'dry';
      }
      field.dispatchEvent(new Event('change'));
      mealPicker.open = false;
      if (ev.detail === 0) mealPicker.querySelector('summary').focus();
    });
    mealPicker.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' || !mealPicker.open) return;
      ev.stopPropagation();
      mealPicker.open = false;
      mealPicker.querySelector('summary').focus();
    });
    document.getElementById('feedForm').addEventListener('click', function (ev) {
      if (!mealPicker.contains(ev.target)) mealPicker.open = false;
      if (!stockPicker.contains(ev.target)) stockPicker.open = false;
    });


    UI.renderFeedKindMenuIcons();
    document.getElementById('feedBackfillToday').addEventListener('click', UI.returnFeedToToday);
    var typeTrigger = document.getElementById('feedTypeTrigger');
    var typeMenu = document.getElementById('feedTypeMenu');
    function setTypeMenu(open) {
      typeMenu.classList.toggle('hidden-view', !open);
      typeTrigger.setAttribute('aria-expanded', String(open));
    }
    typeTrigger.addEventListener('click', function () { setTypeMenu(typeMenu.classList.contains('hidden-view')); });
    typeMenu.addEventListener('click', function (ev) {
      var item = ev.target.closest('[data-feed-kind]');
      if (!item) return;
      setTypeMenu(false);
      UI.selectFeedKind(item.dataset.feedKind);
    });
    document.addEventListener('click', function (ev) {
      if (!typeMenu.classList.contains('hidden-view') && !ev.target.closest('.feed-type-switch')) setTypeMenu(false);
    });
    document.getElementById('feedTypeMenu').addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.stopPropagation(); setTypeMenu(false); typeTrigger.focus(); }
    });
    document.getElementById('feedCareTypeGroup').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-feed-care-type]');
      if (button) UI.changeFeedCareType(button.dataset.feedCareType);
    });
    document.getElementById('feedNursingProjects').addEventListener('change', function (ev) {
      UI.syncNursingOther();
      UI.syncNursingProjects(ev.target.matches('[data-nursing-project]'));
      UI.syncFeedReminderInterval();
    });
    document.getElementById('feedNursingOther').addEventListener('input', function () { UI.syncNursingProjects(); });
    var outcome = document.getElementById('feedMedicationOutcome');
    document.getElementById('feedMedicationOutcomeChoices').addEventListener('click', function (ev) {
      var choice = ev.target.closest('[data-outcome]');
      if (!choice) return;
      outcome.value = outcome.value === choice.dataset.outcome ? '' : choice.dataset.outcome;
      UI.syncMedicationOutcome();
    });
    outcome.addEventListener('change', UI.syncMedicationOutcome);
    var customReminderDate = document.getElementById('feedCustomReminderDate');
    function openCustomReminderDate() {
      customReminderDate.focus();
      try { customReminderDate.showPicker?.(); } catch { /* The date field remains available for direct entry. */ }
    }
    document.getElementById('feedNextReminderDays').addEventListener('change', function (ev) {
      UI.syncFeedReminderInterval();
      if (ev.isTrusted && this.value === 'custom' && !customReminderDate.disabled) openCustomReminderDate();
    });
    document.getElementById('feedNursingReminderChoices').addEventListener('click', function (ev) {
      var choice = ev.target.closest('[data-nursing-reminder]');
      if (!choice) return;
      document.getElementById('feedForm').dataset.nursingReminderManual = 'true';
      document.getElementById('feedNextReminderDays').value = choice.dataset.nursingReminder;
      UI.syncFeedReminderInterval();
      if (choice.dataset.nursingReminder === 'custom') openCustomReminderDate();
    });
    document.getElementById('feedMedicationReminderChoices').addEventListener('click', function (ev) {
      var choice = ev.target.closest('[data-medication-reminder]');
      if (!choice) return;
      document.getElementById('feedNextReminderDays').value = choice.dataset.medicationReminder;
      UI.syncFeedReminderInterval();
      if (choice.dataset.medicationReminder === 'custom') openCustomReminderDate();
    });
    var customReminderDays = document.getElementById('feedCustomReminderDays');
    customReminderDays.addEventListener('change', UI.syncFeedReminderInterval);
    customReminderDate.addEventListener('change', function () {
      var days = Utils.diffDaysBetween(document.getElementById('feedDateInput').value, this.value);
      customReminderDays.value = days > 0 ? days : '';
      UI.syncFeedReminderInterval();
    });
    var feedAmount = document.getElementById('feedAmountInput');
    feedAmount.addEventListener('invalid', function () {
      UI.showFeedAmountError(feedAmount.validity.valueMissing ? '请填写投喂份量或选择下方快捷份量' : feedAmount.validationMessage);
    });
    var deductionSwitch = document.getElementById('feedDeductStock');
    function refreshFeedPortion(amountChanged) {
      UI.syncFeedSplitCanUI(selectedFeedItem(), amountChanged === true);
    }

    deductionSwitch.addEventListener('change', function () {
      if (this.checked) delete this.dataset.userOff;
      else this.dataset.userOff = 'true';
      if (!this.checked && document.getElementById('feedAutoOpenBox').dataset.rollover === 'true') {
        document.getElementById('feedAutoOpen').checked = false;
      }
      refreshFeedPortion();
    });
    document.getElementById('feedAutoOpen').addEventListener('change', function () {
      if (!this.checked) {
        var target = selectedFeedItem();
        var portion = target && UI.parseFeedPortion(UI.currentFeedAmount(target), target, UI.getFeedFlavor(target));
        if (document.getElementById('feedAutoOpenBox').dataset.rollover === 'true' ||
            (!document.getElementById('feedForm').classList.contains('feed-care-mode') &&
             (!portion || !Number.isSafeInteger(portion.fraction)))) deductionSwitch.checked = false;
        else if (deductionSwitch.disabled && portion && Number.isSafeInteger(portion.fraction) &&
                 UI.isCurrentFeedEntry()) deductionSwitch.checked = true;
      }
      refreshFeedPortion();
    });
    feedAmount.addEventListener('input', function () {
      delete feedAmount.dataset.doseChoice;
      delete feedAmount.dataset.automaticPortion;
      var gramTarget = selectedFeedItem();
      if (gramTarget && UI.feedUnitSwitchable(gramTarget) && UI.feedUnitMode(gramTarget) === 'g') {
        var clamped = UI.sanitizeFeedGrams(gramTarget);
        if (clamped) UI.showToast(clamped);
      }
      refreshFeedPortion(feedAmount.value !== feedAmount.dataset.lastDeductionAmount);
    });
    document.getElementById('feedDateInput').addEventListener('change', function () {
      var form = document.getElementById('feedForm');
      form.dataset.dateManual = 'true';
      if (!document.getElementById('feedLogEditId').value && form.dataset.actualTimeManual !== 'true' &&
          this.value !== Utils.getLocalTodayStr()) document.getElementById('feedActualTime').value = '';
      if (!UI.isCurrentFeedEntry()) deductionSwitch.checked = false;
      UI.syncFeedDate();
      UI.syncAllDateDisplays();
      UI.syncFeedReminderInterval();
      UI.syncFeedAutoOpen(selectedFeedItem());
      refreshFeedPortion();
    });
    document.getElementById('feedActualTime').addEventListener('change', function () {
      var form = document.getElementById('feedForm');
      form.dataset.actualTimeManual = 'true';
      var editing = Boolean(document.getElementById('feedLogEditId').value);
      var slot = Utils.getMealSlotFromDateTime(this.value);
      if (!editing && form.dataset.mealSlotManual !== 'true' && slot &&
          document.getElementById('feedMealSlot').value !== 'care') {
        document.getElementById('feedMealSlot').value = slot;
        UI.syncMedReminderVisibility();
      } else {
        UI.syncFeedDate();
      }
      UI.syncFeedReminderInterval();
      refreshFeedPortion();
    });
    document.getElementById('feedAttributionChange').addEventListener('click', function () {
      document.getElementById('feedAttribution').classList.add('is-choosing');
      document.getElementById('feedAttributionChoices').classList.remove('hidden-view');
    });
    document.getElementById('feedAttributionChoices').addEventListener('click', function (ev) {
      var choice = ev.target.closest('[data-feed-attribution]');
      if (!choice) return;
      document.getElementById('feedDateInput').value = choice.dataset.feedAttribution;
      document.getElementById('feedForm').dataset.dateManual = 'true';
      this.classList.add('hidden-view');
      document.getElementById('feedAttribution').classList.remove('is-choosing');
      UI.syncFeedDate();
      UI.syncFeedReminderInterval();
      UI.syncFeedAutoOpen(selectedFeedItem());
      refreshFeedPortion();
    });

    document.getElementById('feedPortionChips').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-portion]');
      if (!btn || btn.disabled) return;
      delete feedAmount.dataset.automaticPortion;
      feedAmount.dataset.doseChoice = btn.id || btn.dataset.portion;
      var item = selectedFeedItem();
      var flavor = UI.getFeedFlavor(item);
      var portion = btn.dataset.portion;
      var previousAmount = feedAmount.value;
      var careMode = document.getElementById('feedForm').classList.contains('feed-care-mode');
      var gramMode = item && UI.feedUnitSwitchable(item) && UI.feedUnitMode(item) === 'g';
      var packageFraction = btn.dataset.frac === '0.34' ? 1 / 3 : Number(btn.dataset.frac);
      if (gramMode) {
        // 克模式输入框只放整数克；「上次」是按罐记的，按每件净含量换算。
        feedAmount.value = /^\d+g$/.test(portion) ? portion.slice(0, -1) : UI.feedGramsText(portion, item);
        var limit = UI.sanitizeFeedGrams(item);
        if (limit) UI.showToast(limit);
      } else if (btn.hasAttribute('data-package-portion') && item && (careMode || item.category === 'can')) {
        feedAmount.value = UI.portionLabel(portion, packageFraction, item, flavor);
      } else {
        feedAmount.value = portion;
      }
      refreshFeedPortion(feedAmount.value !== previousAmount);
      UI.fitFeedAmount();
    });

    document.getElementById('feedAmountUnitSwitch').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-feed-unit]');
      var item = selectedFeedItem();
      if (!btn || !item || !UI.switchFeedUnit(item, btn.dataset.feedUnit)) return;
      var limit = btn.dataset.feedUnit === 'g' ? UI.sanitizeFeedGrams(item) : '';
      if (limit) UI.showToast(limit);
      refreshFeedPortion(true);
      UI.fitFeedAmount();
    });

    function closeSavedFeed() {
      UI.closeFeedModal();
      UI.closePantryDetail();
    }
    document.getElementById('feedForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (document.getElementById('feedModalBackdrop').classList.contains('hidden-view')) return;
      if (this.dataset.submitting === 'true' || this.dataset.confirming === 'true') return;
      var submittingForm = this;
      function releaseFeedSubmit() {
        delete submittingForm.dataset.submitting;
        document.getElementById('saveFeedBtn').disabled = false;
      }
      var editLogId = document.getElementById('feedLogEditId').value;
      var fDate = document.getElementById('feedDateInput').value || Utils.getTodayStr();
      var fSlot = Utils.normalizeMealSlot(document.getElementById('feedMealSlot').value);
      var fItemId = document.getElementById('feedItemId').value;
      var fCat = document.getElementById('feedCategorySelect').value;
      var fBrand = document.getElementById('feedBrandInput').value.trim();
      var fName = document.getElementById('feedNameInput').value.trim();
      var fAmount = document.getElementById('feedAmountInput').value.trim();
      var fNote = document.getElementById('feedNoteInput').value.trim();
      var isNursing = fSlot === 'care' && document.getElementById('feedForm').dataset.careType === 'nursing';
      var isSupplement = fSlot === 'care' && document.getElementById('feedForm').dataset.careType === 'supplement';
      var isMedication = fSlot === 'care' && !isNursing;
      var actualTimeInput = document.getElementById('feedActualTime').value;
      var fedAt = !isNursing && !isMedication ? Utils.normalizeFeedingDateTime(actualTimeInput) : '';
      if (!isNursing && !isMedication && actualTimeInput && !fedAt) {
        UI.showToast('请选择有效的实际喂食时间，或留空');
        return;
      }
      var medicationOutcome = isMedication ? document.getElementById('feedMedicationOutcome').value : undefined;
      var medicationUsageMode = fCat === 'med' && !isNursing && !isSupplement
        ? document.getElementById('feedMedicationUsageMode').value : '';
      var reminderValue = document.getElementById('feedNextReminderDays').value;
      var remDays = reminderValue === 'custom'
        ? Number(document.getElementById('feedCustomReminderDays').value)
        : parseInt(reminderValue, 10) || 0;
      if (reminderValue === 'custom' && (!Number.isInteger(remDays) || remDays < 1 || remDays > 3650)) {
        UI.showToast('请输入 1 到 3650 天的提醒间隔');
        return;
      }
      var sourceId = document.getElementById('feedForm').dataset.reminderSourceId;
      var reminderSource = sourceId && st.logs.find(function (log) {
        return log.id === sourceId && log.category === fCat &&
          (fItemId ? fItemId === log.itemId : fBrand === log.brand && fName === log.name);
      });
      var editingSupplementReminder = fCat === 'supp' && editLogId && st.logs.some(function (log) {
        return log.id === editLogId && log.category === fCat && log.nextDueDate;
      });
      var nextDue = (remDays > 0 && (fCat === 'med' || fSlot === 'care' || (fCat === 'supp' && reminderSource) || editingSupplementReminder))
        ? Utils.addShelfLife(fDate, remDays, 'days')
        : '';
      var deduct = deductionSwitch.checked;
      var autoOpenBox = document.getElementById('feedAutoOpenBox');
      var openingToggle = document.getElementById('feedAutoOpen');
      var canOpen = !autoOpenBox.classList.contains('hidden-view') && !openingToggle.disabled;
      var autoOpenRequested = canOpen && openingToggle.checked;
      var isRollover = autoOpenBox.dataset.rollover === 'true';
      var sealedOnly = canOpen && !isRollover && !openingToggle.checked;
      if (!Utils.normalizeDateStr(fDate)) {
        UI.showToast('请选择有效的喂食日期');
        return;
      }

      if (isNursing) {
        var other = document.getElementById('feedNursingOther').value.trim();
        var projects = Array.from(document.querySelectorAll('[data-nursing-project]:checked'), function (choice) {
          return choice.value === '其他' ? other : choice.value;
        }).filter(Boolean);
        var previous = editLogId && st.logs.find(function (log) { return log.id === editLogId; });
        if (!projects.length && !(previous && Domain.getCareType(previous) === 'nursing' && !previous.careProjects?.length)) {
          UI.showToast('请选择至少一个护理项目');
          return;
        }
        if (previous?.deductedUnit || previous?.deductedFrac || previous?.portionChange || previous?.flavorChange) return;
        if (this.dataset.submitting === 'true') return;
        this.dataset.submitting = 'true';
        document.getElementById('saveFeedBtn').disabled = true;
        var nursingLog = { date: fDate, mealSlot: 'care', careType: 'nursing', category: 'med',
          careProjects: projects, careOther: document.querySelector('[data-nursing-project][value="其他"]').checked ? other : '',
          itemId: '', brand: '', name: '', amount: '', note: fNote, reminderDays: remDays, nextDueDate: nextDue };
        if (previous) {
          Object.assign(previous, nursingLog, { medicationOutcome: undefined, subtype: undefined, flavorPalatability: undefined, unstocked: undefined,
            productSpec: undefined, productUnit: undefined, productUnitWeightGrams: undefined });
        } else {
          Domain.appendFeedingLog(nursingLog);
        }
        selectLogDate(fDate);
        Storage.saveToStorage(false, function (ok) { if (ok) UI.showToast('护理记录已保存'); });
        closeSavedFeed();
        UI.renderAll();
        return;
      }

      var isUnstocked = !isMedication && document.getElementById('feedForm').dataset.unstocked === 'true';
      if ((!isMedication && !isUnstocked && !fBrand) || !fName || !fAmount) {
        UI.showToast(isMedication ? '请填写' + (isSupplement ? '营养品' : '药品') + '名称和用量' : isUnstocked ? '请填写食物名称和投喂份量' : '请填写品牌、品名和投喂份量');
        return;
      }
      if (!isMedication) {
        var normalizedAmount = feedAmount.dataset.requireExplicitUnit && feedAmount.dataset.automaticPortion
          ? { error: '请选择或输入投喂单位' }
          : UI.normalizeFeedAmount(fAmount, selectedFeedItem(), fCat, !feedAmount.dataset.requireExplicitUnit);
        if (normalizedAmount.error) {
          UI.showFeedAmountError(normalizedAmount.error);
          feedAmount.focus();
          return;
        }
        fAmount = normalizedAmount.value;
      }
      if (fCat === 'med' && !isNursing && !editLogId && !medicationUsageMode) {
        UI.showToast('请选择用药方式');
        document.getElementById('feedMedicationUsageMode').focus();
        return;
      }

      var riskData = { editLogId: editLogId, fedAt: fedAt, date: fDate, itemId: fItemId, category: fCat,
        brand: fBrand, name: fName, amount: fAmount, isMedication: isMedication };
      var riskFingerprint = JSON.stringify(riskData);
      var risks = feedRiskReasons(riskData);
      if (risks.length && this.dataset.riskConfirmed !== riskFingerprint) {
        var form = this;
        form.dataset.confirming = 'true';
        document.getElementById('saveFeedBtn').disabled = true;
        function releaseRiskConfirmation() {
          delete form.dataset.confirming;
          document.getElementById('saveFeedBtn').disabled = false;
        }
        UI.openConfirm(risks.length > 1 ? '有 ' + risks.length + ' 处请再确认' : risks[0].title, '确认没填错，再保存。', '仍然保存', function () {
          releaseRiskConfirmation();
          form.dataset.riskConfirmed = riskFingerprint;
          form.requestSubmit();
        }, { facts: risks, alternativeLabel: '返回修改', onAlternative: releaseRiskConfirmation,
          onCancel: releaseRiskConfirmation, confirmTone: 'accent' });
        return;
      }
      delete this.dataset.riskConfirmed;
      if (this.dataset.submitting === 'true') return;
      this.dataset.submitting = 'true';
      document.getElementById('saveFeedBtn').disabled = true;

      if (editLogId) {
        var preservesDeduction = false;
        for (var k = 0; k < st.logs.length; k++) {
          if (st.logs[k].id === editLogId) {
            var previousLog = st.logs[k];
            preservesDeduction = previousLog.amount !== fAmount && Boolean(previousLog.portionChange ||
              previousLog.flavorChange || previousLog.deductedUnit || previousLog.deductedFrac);
            st.logs[k].date = fDate;
            if (!isMedication) {
              if (fedAt) st.logs[k].fedAt = fedAt;
              else delete st.logs[k].fedAt;
            }
            st.logs[k].mealSlot = fSlot;
            st.logs[k].careType = isMedication ? 'medication' : undefined;
            delete st.logs[k].careProjects;
            delete st.logs[k].careOther;
            if (!previousLog.flavorId && !previousLog.deductedUnit && !previousLog.deductedFrac && previousLog.itemId !== fItemId) {
              previousLog.itemId = fItemId;
              delete previousLog.productSpec;
              delete previousLog.productUnit;
              delete previousLog.productUnitWeightGrams;
              delete previousLog.productFeedUsageUnit;
              delete previousLog.productFeedUsagePerItem;
              var product = Domain.resolveLogProduct(previousLog, true);
              previousLog.productSpec = product.spec;
              previousLog.productUnit = product.unit;
              previousLog.productUnitWeightGrams = product.unit_net_weight_g;
            }
            if (st.logs[k].category !== fCat) delete st.logs[k].subtype;
            st.logs[k].category = fCat;
            if (isUnstocked && !fItemId) st.logs[k].unstocked = true;
            else delete st.logs[k].unstocked;
            st.logs[k].brand = fBrand;
            st.logs[k].name = fName;
            st.logs[k].amount = fAmount;
            st.logs[k].note = fNote;
            st.logs[k].flavorPalatability = isMedication ? undefined : feedPalatabilityField.value || undefined;
            st.logs[k].medicationOutcome = Domain.normalizeMedicationOutcome(medicationOutcome);
            st.logs[k].medicationUsageMode = medicationUsageMode || undefined;
            Domain.updateMedicationUsageMode(previousLog.itemId, previousLog.consumeHistoryId || previousLog.portionChange?.revision, medicationUsageMode);
            st.logs[k].reminderDays = remDays;
            st.logs[k].nextDueDate = nextDue;
            break;
          }
        }
        selectLogDate(fDate);
        Storage.saveToStorage(false, function (ok) {
          if (ok) UI.showToast(preservesDeduction ? '份量已修改，原库存扣减仍保留' : '每日记录修改已保存');
        });
        closeSavedFeed();
        UI.renderAll();
        return;
      }

      var splitToastSuffix = '';
      var actualDeductedUnit = 0;
      var actualDeductedFrac = 0;
      var flavor = null;
      var flavorChange = null;
      var portionChange = null;
      var flavorPalatability = isMedication ? '' : feedPalatabilityField.value;
      var pendingFinishPlan = null;
      var beforeAutoOpen = null;
      var beforeFlavorOpen = null;
      var didAutoOpen = false;
      var openingOnlyUndo = null;

      var form = document.getElementById('feedForm');
      var manualFlavor = !fItemId && form.dataset.manualProduct === 'true'
        ? document.getElementById('feedManualFlavor').value.trim() : '';
      var stItem;
      if (!fItemId && !isUnstocked && form.dataset.dailyEntry === 'true' && form.dataset.manualProduct === 'true') {
        var stockBrand = fBrand || '未命名品牌';
        var matches = st.items.filter(function (item) {
          return item.category === fCat && item.brand === stockBrand && item.name === fName;
        });
        stItem = matches.find(function (item) { return item.quantity > 0; }) || matches[0];
        if (!stItem) {
          stItem = Domain.sanitizeItem({
            id: 'item_' + Date.now() + '_' + Math.floor(Math.random() * 1000000),
            category: fCat, brand: stockBrand, name: fName, quantity: 0,
            manualFeedArchive: true, openDaysLimit: null
          });
          st.items.unshift(stItem);
        }
        fItemId = stItem.id;
      } else if (fItemId) {
        stItem = st.items.find(function (x) { return x.id === fItemId; });
        if (!stItem) {
          UI.showToast('库存批次已不存在，请重新选择');
          releaseFeedSubmit();
          return;
        }
        if (stItem.flavors) {
          flavor = UI.getFeedFlavor(stItem);
          if (!flavor) {
            UI.showToast('请选择实际喂食的口味');
            releaseFeedSubmit();
            return;
          }
        }
        var portion = UI.parseFeedPortion(fAmount, stItem, flavor);
        if (isMedication && flavor && !portion.valid && !(deduct && portion.finish)) {
          UI.showToast('请输入有效份量，例如「1' + stItem.unit + '」或「半' + stItem.unit + '」。');
          releaseFeedSubmit();
          return;
        }
        if (deduct) {
          var plan = isMedication && MP.isFoodCategory(stItem.category)
            ? { error: '所选批次是食品。' }
            : Domain.planFeedingPortion(stItem, flavor, portion, { sealedOnly: sealedOnly });
          if (plan.error) {
            releaseFeedSubmit();
            if (isMedication) {
              UI.openConfirm('本次无法扣减库存', plan.error + ' 可以继续保存' + (isSupplement ? '营养品' : '用药') + '记录。', '仅记录' + (isSupplement ? '营养品' : '用药'), function () {
                deductionSwitch.checked = false;
                document.getElementById('feedForm').requestSubmit();
              }, { confirmTone: 'accent' });
            } else {
              UI.showToast(plan.error);
            }
            return;
          }
          if (plan.rollover && canOpen && !autoOpenRequested) {
            UI.showToast('请先打开开封开关，再扣减库存');
            releaseFeedSubmit();
            return;
          }
          if (plan.rollover) {
            didAutoOpen = true;
          } else if (autoOpenRequested && !flavor && !stItem.isOpened) {
            beforeAutoOpen = { revision: stItem.portionRevision || '', opened: false, openedDate: '', fraction: 0 };
            didAutoOpen = recordItemOpened(stItem, fDate);
          } else if (autoOpenRequested && flavor) {
            beforeFlavorOpen = {
              revision: flavor.revision, openedDate: flavor.openedDate, fraction: flavor.openRemainFraction,
              sharedOpenedDate: stItem.isOpened ? stItem.openedDate : ''
            };
            didAutoOpen = Domain.openFlavor(stItem, flavor, fDate);
            if (!didAutoOpen) {
              UI.showToast('无法记录开封，请先检查库存状态');
              releaseFeedSubmit();
              return;
            }
          }
          if (flavor) {
            flavorChange = Domain.feedFlavor(stItem, flavor, portion.fraction, portion.finish, fDate, false, sealedOnly, plan);
            if (!flavorChange) { releaseFeedSubmit(); return; }
            if (beforeFlavorOpen) flavorChange.before = beforeFlavorOpen;
          } else if (!plan.after && !plan.rollover) {
            pendingFinishPlan = { item: stItem, plan: plan, amount: fAmount, date: fDate };
          } else {
            portionChange = Domain.feedBatchPortion(stItem, plan, fDate, fAmount, medicationUsageMode);
            if (portionChange && beforeAutoOpen) portionChange.before = beforeAutoOpen;
          }
          var change = flavorChange || portionChange;
          if (change) {
            actualDeductedUnit = change.units;
            actualDeductedFrac = change.fraction;
            splitToastSuffix = plan.after ? '（已更新开封余量）' : '（已核销 ' + change.units + stItem.unit + '）';
          }
        } else if (autoOpenRequested) {
          if (isRollover) {
            UI.showToast('请先开启库存扣减，用完旧余量后才能开新件');
            releaseFeedSubmit();
            return;
          }
          var historyIdsBeforeOpen = new Set(st.stockHistory.map(function (entry) { return entry.id; }));
          var itemOpenBefore = { isOpened: stItem.isOpened, openedDate: stItem.openedDate,
            openRemainFraction: stItem.openRemainFraction, portionRevision: stItem.portionRevision };
          var flavorOpenBefore = flavor ? { openedDate: flavor.openedDate, openRemainFraction: flavor.openRemainFraction,
            revision: flavor.revision } : null;
          didAutoOpen = flavor ? Domain.openFlavor(stItem, flavor, fDate) : recordItemOpened(stItem, fDate);
          if (!didAutoOpen) {
            UI.showToast('无法记录开封，请先检查库存状态');
            releaseFeedSubmit();
            return;
          }
          openingOnlyUndo = function () {
            var current = st.items.find(function (item) { return item.id === stItem.id; });
            if (!current) return false;
            current.isOpened = itemOpenBefore.isOpened;
            current.openedDate = itemOpenBefore.openedDate;
            current.openRemainFraction = itemOpenBefore.openRemainFraction;
            current.portionRevision = itemOpenBefore.portionRevision;
            if (flavorOpenBefore) {
              var currentFlavor = current.flavors && current.flavors.find(function (entry) { return entry.id === flavor.id; });
              if (!currentFlavor) return false;
              currentFlavor.openedDate = flavorOpenBefore.openedDate;
              currentFlavor.openRemainFraction = flavorOpenBefore.openRemainFraction;
              currentFlavor.revision = flavorOpenBefore.revision;
            }
            st.stockHistory = st.stockHistory.filter(function (entry) {
              return historyIdsBeforeOpen.has(entry.id) || entry.itemId !== current.id;
            });
            return true;
          };
        }
      }

      var savedFeedLog = Domain.appendFeedingLog({
        date: fDate,
        fedAt: fedAt || undefined,
        mealSlot: fSlot,
        itemId: fItemId,
        unstocked: isUnstocked,
        category: fCat,
        subtype: reminderSource?.subtype || (stItem && stItem.category === fCat ? stItem.subtype : undefined),
        brand: fBrand,
        name: fName,
        amount: fAmount,
        note: fNote,
        reminderDays: remDays,
        nextDueDate: nextDue,
        deductedUnit: actualDeductedUnit,
        deductedFrac: actualDeductedFrac,
        flavorId: flavor && flavor.id,
        flavorName: flavor ? flavor.name : manualFlavor,
        flavorPalatability: flavorPalatability,
        medicationOutcome: medicationOutcome,
        medicationUsageMode: medicationUsageMode,
        careType: isMedication ? 'medication' : undefined,
        flavorChange: flavorChange,
        portionChange: portionChange,
        consumeHistoryId: actualDeductedUnit > 0 ? st.stockHistory[0].id : undefined
      });

      selectLogDate(fDate);
      Storage.saveToStorage(false, function (ok) {
        if (!ok) return;
        if (pendingFinishPlan && savedFeedLog.portionChange) return;
        showFeedSavedToast(savedFeedLog.id, openingOnlyUndo);
      });
      closeSavedFeed();
      UI.renderAll();
      if (pendingFinishPlan) {
        var finishItem = pendingFinishPlan.item;
        var finishUnit = finishItem.unit || (finishItem.category === 'med' ? '支' : '袋');
        var finishTitle = pendingFinishPlan.plan.sealedUnits > 1
          ? '这 ' + pendingFinishPlan.plan.sealedUnits + finishUnit + '已用完，是否核销？'
          : '这' + finishUnit + '已用完，是否核销？';
        UI.openConfirm(finishTitle, '核销后将减少库存并更新归档。', '确认核销', function () {
          if (!st.items.includes(finishItem) || Number(finishItem.quantity) <= 0) return;
          var finishChange = Domain.feedBatchPortion(finishItem, pendingFinishPlan.plan, pendingFinishPlan.date, pendingFinishPlan.amount, medicationUsageMode);
          if (!finishChange) return;
          if (beforeAutoOpen) finishChange.before = beforeAutoOpen;
          savedFeedLog.deductedUnit = finishChange.units;
          savedFeedLog.deductedFrac = finishChange.fraction;
          savedFeedLog.portionChange = finishChange;
          savedFeedLog.consumeHistoryId = finishChange.units > 0 ? st.stockHistory[0].id : undefined;
          Storage.saveToStorage(false, function (ok) { if (ok) showFeedSavedToast(savedFeedLog.id, openingOnlyUndo); });
          UI.renderAll();
        }, { confirmTone: 'accent', alternativeLabel: '暂不' });
      }
    });

    // 7. Stats View Interactions & Drill-Down Filtering to Pantry
    document.getElementById('statsSubTabSwitch').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-stats-subtab]');
      if (!btn) return;
      st.statsSubTab = btn.getAttribute('data-stats-subtab');
      Stats.renderStatsView();
    });

    global.addEventListener('resize', function () {
      Stats.syncCareExpandability();
      Stats.syncFeedingRankExpandability();
    });
    document.getElementById('effectReserveGrid').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-effect-reserve]');
      if (button) Stats.toggleEffect(button.dataset.effectReserve);
    });
    document.getElementById('effectReserveList').addEventListener('click', function (ev) {
      if (ev.target.closest('[data-effect-all]')) { Stats.toggleEffectList(); return; }
      var button = ev.target.closest('[data-effect-product]');
      if (button) openPantryDetail(button.dataset.effectProduct);
    });
    document.getElementById('expiryMonthTimelineList').addEventListener('click', function (ev) {
      if (ev.target.closest('[data-toggle-timeline]')) Stats.toggleTimeline();
    });

    document.addEventListener('click', function (ev) {
      var action = ev.target.closest('[data-forecast-action]');
      if (!action) return;
      var type = action.getAttribute('data-forecast-action');
      var category = action.getAttribute('data-forecast-category');
      if (type === 'estimate') {
        UI.showToast(action.title);
      } else if (type === 'settings') {
        UI.switchTab('settings');
        var input = document.querySelector('[data-daily-feed="' + category + '"]');
        input.scrollIntoView?.({ block: 'center' });
        input.focus();
      } else if (type === 'weight') {
        var item = st.items.find(function (row) { return row.id === action.dataset.batchId; });
        if (!item) return;
        UI.switchTab('pantry');
        UI.openEditModal(item.id, 'fieldNetWeight');
      } else if (type === 'remainder') {
        var target = st.items.find(function (row) { return row.id === action.dataset.batchId; });
        if (!target) { UI.showToast('未找到对应的库存批次'); return; }
        clearPantryFilters();
        st.catFilter = 'can';
        st.searchQuery = target.name;
        UI.renderAll();
        UI.switchTab('pantry');
        var list = document.getElementById('pantryList');
        var targetButton;
        for (var pageIndex = 0; pageIndex <= st.items.length; pageIndex++) {
          // 详细卡片认「历史记录」按钮，极简行认整行按钮
          targetButton = Array.from(list.querySelectorAll('[data-action="item-history"], [data-compact-detail]')).find(function (button) {
            return (button.dataset.compactDetail || button.dataset.id) === target.id;
          });
          if (targetButton || document.getElementById('nextPageBtn').disabled) break;
          st.pantryPage += 1;
          UI.renderPantryList();
        }
        if (targetButton) targetButton.closest('article, .compact-stock-card')?.scrollIntoView?.({ block: 'center' });
        else UI.showToast('未找到对应的库存批次');
      } else if (type === 'restock') {
        clearPantryFilters();
        st.catFilter = category;
        UI.switchTab('pantry');
        UI.renderAll();
      }
    });

    function saveDailyFeedInput(input) {
      if (!input || !Storage.canMutate()) return;
      var category = input.dataset.dailyFeed;
      var grams = Number(input.value);
      if (!/^[0-9]+$/.test(input.value) || !Number.isSafeInteger(grams)) {
        input.value = st.settings.dailyFeedGrams[category] ?? 0;
        return;
      }
      input.value = grams;
      if (grams === st.settings.dailyFeedGrams[category]) return;
      st.settings.dailyFeedGrams[category] = grams;
      Storage.saveToStorage();
      UI.renderAll();
    }

    document.getElementById('dailyFeedSettings').addEventListener('change', function (ev) {
      saveDailyFeedInput(ev.target.closest('[data-daily-feed]'));
    });

    document.getElementById('categoryStatsGrid').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-jump-cat]');
      if (!btn) return;
      var catKey = btn.getAttribute('data-jump-cat');
      clearPantryFilters();
      st.catFilter = catKey;
      if (btn.dataset.packageStatus === 'expiring') {
        st.statusFilter = 'expiring';
        st.pantryHealthFilter = 'expiring_packages';
      } else if (btn.dataset.packageStatus === 'opened') {
        st.pantryHealthFilter = 'opened';
      }
      UI.renderAll();
      UI.switchTab('pantry');
      UI.showToast('已筛选分类：' + (MP.CATEGORIES[catKey] ? MP.CATEGORIES[catKey].label : catKey));
    });

    document.getElementById('snackCanFilterBtn').addEventListener('click', function () {
      st.snackCanFilter = !st.snackCanFilter;
      st.pantryPage = 1;
      UI.renderAll();
    });

    function openExpiredDiscard(btn) {
      var id = btn.dataset.discardItem;
      var flavorId = btn.dataset.discardFlavor || '';
      var opened = btn.dataset.discardOpened === 'true';
      var item = st.items.find(function (entry) { return entry.id === id; });
      if (!item) { UI.showToast('库存批次已不存在，请刷新后重试'); return; }
      var shared = Domain.hasSharedSeal(item);
      var flavor = flavorId ? Domain.findFlavor(item, flavorId) : null;
      var entries = Domain.stockExpiryEntries(item);
      var entry = shared ? entries.find(function (row) { return row.evaluation.status === 'expired'; })
        : entries.find(function (row) {
          return row.flavor === flavor && row.opened === opened && row.evaluation.status === 'expired';
        });
      if (!entry || (shared && entries.some(function (row) { return row.evaluation.status !== 'expired'; }))) {
        UI.showToast('库存或效期已变化，请刷新后重试');
        return;
      }
      var max = shared ? Number(item.quantity) : entry.quantity;
      var unit = item.unit || '件';
      var cardName = (item.brand ? item.brand + ' ' : '') + item.name + (flavor ? ' · ' + flavor.name : '');
      var cardFacts = [opened ? '已开封' : '未开封'];
      if (opened && !shared) {
        var remainder = Utils.formatRemainFractionText(flavor ? flavor.openRemainFraction : item.openRemainFraction, unit, true);
        cardFacts.push(remainder ? '开封' + remainder : '开封余量未记录');
      }
      var description = (item.brand ? item.brand + ' · ' : '') + item.name + (flavor ? ' · ' + flavor.name : '') + (opened ? '（已开封）' : '（未开封）') +
        (cardFacts[1] ? '，' + cardFacts[1] : '');
      if (shared) {
        description += '。共用密封包装将整盒丢弃，包含：' + (item.flavors
          ? item.flavors.filter(function (row) { return row.quantity > 0; }).map(function (row) {
            return row.name + ' ' + Utils.formatQuantity(row.quantity, unit);
          }).join('、') : Utils.formatQuantity(max, unit));
      }
      var snapshot = JSON.stringify(item);
      UI.openConfirm('丢弃过期库存？', description + '。此操作扣减库存并记录丢弃，不记录喂食，也不计入消耗预测。',
        '确认丢弃', function (_checked, quantity) {
          var current = st.items.find(function (row) { return row.id === id; });
          if (!current || JSON.stringify(current) !== snapshot) {
            UI.showToast('库存已变化，请重新选择要丢弃的库存');
            UI.renderAll();
            return;
          }
          var result = Domain.discardExpiredStock(current, flavorId, opened, quantity);
          if (result.error) { UI.showToast(result.error); UI.renderAll(); return; }
          UI.renderAll();
          Storage.saveToStorage(false, function (ok) {
            UI.showToast(ok ? '已丢弃 ' + Utils.formatQuantity(result.quantity, unit) : '丢弃记录未能保存，请导出备份');
          });
        }, { discard: { quantity: max, unit: unit, fixed: shared || opened,
          card: { category: item.category, item: item, cover: MP.getItemCoverSrc(item), name: cardName, meta: cardFacts.join(' · ') },
          whole: shared || Boolean(flavor) || (Number.isInteger(max) && Boolean(item.purchasePackaging || Domain.isPackageUnit(unit))) } });
    }
    document.getElementById('feedingExpiredList').addEventListener('click', function (ev) {
      var discard = ev.target.closest('[data-discard-item]');
      if (discard) { openExpiredDiscard(discard); return; }
    });

    document.getElementById('palGroupSwitch').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-pal-group]');
      if (!btn || btn.getAttribute('data-pal-group') === st.statsPalGroup) return;
      st.statsPalGroup = btn.getAttribute('data-pal-group');
      st.statsTierTab = 'all';
      st.tierPage = 1;
      Stats.renderStatsView();
    });
    document.getElementById('palTierTabBar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-tier-tab]');
      if (!btn) return;
      var tier = btn.getAttribute('data-tier-tab');
      st.statsTierTab = st.statsTierTab === tier ? 'all' : tier;
      st.tierPage = 1;
      Stats.renderStatsView();
    });
    document.getElementById('clearPalFilterBtn').addEventListener('click', function () {
      st.statsTierTab = 'all';
      st.tierPage = 1;
      Stats.renderStatsView();
      document.querySelector('#palTierTabBar [data-tier-tab]').focus();
    });
    bindListPageButtons('tierPaginationBar', 'palTierCardsList', 'tierPage', Stats.renderStatsView);

    document.getElementById('recent30PrefBox').addEventListener('click', function (ev) {
      var summary = ev.target.closest('.feeding-rank-detail > summary');
      if (!summary || summary.parentElement.open) return;
      var truncated = Array.from(summary.querySelectorAll('.feeding-rank-brand, .feeding-rank-name, .feeding-rank-spec'))
        .some(function (text) { return text.scrollWidth > text.clientWidth; });
      if (!truncated) ev.preventDefault();
    });
    document.getElementById('recent30PrefBox').addEventListener('toggle', function (ev) {
      if (ev.target.matches('.feeding-rank-more')) Stats.syncFeedingRankExpandability();
    }, true);

    document.getElementById('brandScopeBar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-brand-scope]');
      if (!btn) return;
      st.brandScopeFilter = btn.getAttribute('data-brand-scope');
      st.brandShowAll = false;
      st.brandOpen = '';
      Stats.renderStatsView();
    });
    document.getElementById('brandCurrencyBar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-brand-currency]');
      if (!btn || btn.getAttribute('aria-pressed') === 'true') return;
      st.brandCurrency = btn.getAttribute('data-brand-currency');
      st.brandShowAll = false;
      st.brandOpen = '';
      Stats.renderStatsView();
    });
    document.getElementById('brandSortBtn').addEventListener('click', function () {
      st.brandSort = st.brandSort === 'spend' ? 'stock' : 'spend';
      st.brandShowAll = false;
      st.brandOpen = '';
      Stats.renderStatsView();
    });
    document.getElementById('brandShowAllBtn').addEventListener('click', function () {
      st.brandShowAll = !st.brandShowAll;
      if (!st.brandShowAll) st.brandOpen = '';
      Stats.renderStatsView();
    });
    document.getElementById('brandStatsList').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-brand-toggle]');
      if (!btn) return;
      var brand = btn.getAttribute('data-brand-toggle');
      st.brandOpen = st.brandOpen === brand ? '' : brand;
      this.querySelectorAll('[data-brand-toggle]').forEach(function (toggle) {
        var open = toggle.getAttribute('data-brand-toggle') === st.brandOpen;
        var panel = toggle.nextElementSibling;
        toggle.setAttribute('aria-expanded', String(open));
        panel.setAttribute('aria-hidden', String(!open));
        panel.toggleAttribute('inert', !open);
      });
    });

    document.getElementById('palTierCardsList').addEventListener('click', function (ev) {
      var toggle = ev.target.closest('[data-pal-toggle]');
      if (toggle) {
        var open = toggle.getAttribute('aria-expanded') !== 'true';
        var key = toggle.getAttribute('data-pal-toggle');
        st.palExpandedGroups = st.palExpandedGroups || new Set();
        if (open) st.palExpandedGroups.add(key); else st.palExpandedGroups.delete(key);
        toggle.setAttribute('aria-expanded', String(open));
        toggle.closest('.pal-record-group').querySelector('.pal-batch-list').hidden = !open;
        return;
      }
      var btn = ev.target.closest('[data-tier-restock]');
      if (!btn) return;
      var target = st.items.find(function (x) { return x.id === btn.getAttribute('data-tier-restock'); });
      if (target) UI.openRestockModal(target, { blankDates: btn.hasAttribute('data-tier-multi') });
    });

    function handlePriorityFeed(ev) {
      var expired = ev.target.closest('[data-discard-item]');
      if (expired) {
        openExpiredDiscard(expired);
        return;
      }
      var btn = ev.target.closest('[data-priority-feed]');
      if (!btn) return;
      UI.openFeedModal(btn.getAttribute('data-priority-feed'));
      if (btn.dataset.priorityFlavor) {
        var select = document.getElementById('feedFlavorSelect');
        select.value = btn.dataset.priorityFlavor;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    document.getElementById('priorityFeedList').addEventListener('click', handlePriorityFeed);
    document.getElementById('feedingTaskList').addEventListener('click', handlePriorityFeed);


    document.getElementById('dailyMedReminders').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-record-reminder]');
      var log = button && st.logs.find(function (entry) { return entry.id === button.dataset.recordReminder; });
      if (log) UI.openFeedFromReminder(log);
    });
    // 8. Stock Operation History Modal Controls
    var historyButton = document.getElementById('openStockHistoryBtn');
    var historyPressTimer;
    var historyLongPressed = false;
    historyButton.addEventListener('pointerdown', function (ev) {
      historyLongPressed = false;
      if (ev.pointerType === 'mouse') return;
      historyPressTimer = window.setTimeout(function () {
        historyLongPressed = true;
        showPantryHistoryHint();
      }, 500);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (name) {
      historyButton.addEventListener(name, function () { window.clearTimeout(historyPressTimer); });
    });
    historyButton.addEventListener('contextmenu', function (ev) {
      if (ev.pointerType === 'touch' || historyLongPressed) ev.preventDefault();
    });
    historyButton.addEventListener('click', function (ev) {
      if (historyLongPressed && ev.detail > 0) {
        historyLongPressed = false;
        return;
      }
      UI.openStockHistoryModal('');
    });
    document.getElementById('settingsOpenHistoryBtn').addEventListener('click', function () {
      UI.openStockHistoryModal('');
    });
    document.getElementById('closeHistoryModalBtn').addEventListener('click', UI.closeStockHistoryModal);
    UI.bindSheetSwipeClose(document.querySelector('.history-sheet'), UI.closeStockHistoryModal);
    UI.bindScrollDivider(document.querySelector('.history-scroll'), document.querySelector('.history-top'));
    document.getElementById('historyModalBackdrop').addEventListener('click', function (ev) {
      if (ev.target === document.getElementById('historyModalBackdrop')) UI.closeStockHistoryModal();
    });
    document.getElementById('clearHistoryItemFilterBtn').addEventListener('click', function () {
      st.historyItemFilter = '';
      st.historyProductFilter = '';
      st.historyPage = 1;
      UI.renderStockHistoryModal();
    });
    document.getElementById('historyTypeFilterBar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-hist-type]');
      if (!btn) return;
      st.historyTypeFilter = btn.getAttribute('data-hist-type');
      st.historyPage = 1;
      UI.renderStockHistoryModal();
    });
    document.getElementById('historySearchInput').addEventListener('input', function () {
      st.historySearchQuery = this.value || '';
      st.historyPage = 1;
      UI.renderStockHistoryModal();
    });
    bindListPageButtons('historyPaginationBar', 'stockHistoryList', 'historyPage', UI.renderStockHistoryModal);
    document.getElementById('exportStockHistoryCsvBtn').addEventListener('click', function () {
      exportCsv(Storage.exportStockHistoryCsv, '已导出库存变动流水 CSV');
    });

    // 9. Item Add / Edit Form Controls & Validation
    document.getElementById('modalCatSelector').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-form-cat]');
      if (!btn) return;
      var newCat = btn.getAttribute('data-form-cat');
      var isEditing = Boolean(document.getElementById('fieldId').value);
      UI.syncModalCategoryUI(newCat, !isEditing);
      UI.scrollModalCategoryIntoView();
      UI.syncNetWeight();
      UI.renderQuickBrandChips();
      UI.suggestProductionDate();
      if (!isEditing) UI.autoComputeExpDate();
      UI.syncModalUnitPriceHint();
      UI.syncStockRequiredProgress();
      if (isEditing && !document.getElementById('fieldIsOpened').checked) {
        var cInfo = MP.CATEGORIES[newCat] || MP.CATEGORIES.dry;
        document.getElementById('fieldOpenLimit').value = String(cInfo.defaultOpenDays);
      }
    });
    document.getElementById('modalCatSelector').addEventListener('scroll', UI.syncModalCategoryFade);

    document.getElementById('quickBrandChips').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-pick-brand]');
      if (btn) {
        document.getElementById('fieldBrand').value = btn.getAttribute('data-pick-brand');
        UI.syncNetWeight();
        UI.suggestProductionDate();
        UI.syncModalUnitPriceHint();
        UI.renderQuickBrandChips();
        UI.syncStockRequiredProgress();
      }
    });
    ['quickLocationChips', 'locationSuggestion'].forEach(function (id) {
      document.getElementById(id).addEventListener('click', function (ev) {
        var btn = ev.target.closest('[data-pick-location]');
        if (!btn) return;
        var location = document.getElementById('fieldLocation');
        location.value = btn.dataset.pickLocation;
        location.focus();
        UI.syncLocationSuggestion();
      });
    });
    document.getElementById('fieldLocation').addEventListener('input', UI.syncLocationSuggestion);
    document.getElementById('fieldBatch').addEventListener('input', UI.renderQuickChannelChips);
    document.getElementById('quickBatchChips').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-pick-channel]');
      if (!btn) return;
      var field = document.getElementById('fieldBatch');
      field.value = btn.dataset.pickChannel;
      field.focus();
      UI.renderQuickChannelChips();
    });
    document.getElementById('stockDateMissing').addEventListener('click', function () {
      document.getElementById('stockFormDates').scrollIntoView({ block: 'center' });
      var field = document.getElementById('stockDateMode').dataset.mode === 'expiry' ? 'fieldExpDate' : 'fieldProdDate';
      document.getElementById(field).focus({ preventScroll: true });
    });
    document.getElementById('itemForm').addEventListener('click', function (ev) {
      var step = ev.target.closest('[data-qty-step]');
      if (!step) return;
      var qty = document.getElementById('fieldQty');
      if (qty.readOnly || qty.disabled) return;
      var next = Math.max(0, Utils.round2((Number(qty.value) || 0) + Number(step.dataset.qtyStep)));
      qty.value = String(next);
      qty.dispatchEvent(new Event('input', { bubbles: true }));
      qty.dispatchEvent(new Event('change', { bubbles: true }));
    });
    document.getElementById('stockFormMissingGo')?.addEventListener('click', function () {
      var target = document.getElementById(document.getElementById('stockFormMissing').dataset.target || '');
      if (!target) return;
      var more = target.closest('details');
      if (more) more.open = true;
      (target.closest('.ios-date-wrap, .stock-form-combo, .stock-form-suffix') || target).scrollIntoView({ block: 'center', behavior: global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      if (typeof target.focus === 'function') target.focus({ preventScroll: true });
    });
    document.getElementById('pickPhotoBtn').addEventListener('click', function () {
      document.getElementById('fieldPhotoInput').click();
    });
    document.getElementById('priceCurrencyUnit').addEventListener('change', function () {
      UI.syncModalCurrencyUI(this.value);
    });
    document.getElementById('palatabilityGroup').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-pal]');
      if (btn) UI.syncModalPalatabilityUI(btn.getAttribute('data-pal'));
    });

    var itemViewport = global.visualViewport;
    if (itemViewport) {
      var itemBackdrop = document.getElementById('itemModalBackdrop');
      function syncItemKeyboardSpace() {
        var keyboard = itemViewport.scale === 1 &&
          itemViewport.height < document.documentElement.clientHeight - 100;
        var offset = keyboard ? Math.max(0, document.documentElement.clientHeight - itemViewport.height - itemViewport.offsetTop) : 0;
        itemBackdrop.style.setProperty('--stock-form-keyboard-offset', offset + 'px');
        if (keyboard) itemBackdrop.style.setProperty('--stock-form-viewport-height', itemViewport.height + 'px');
        else itemBackdrop.style.removeProperty('--stock-form-viewport-height');
        var field = document.activeElement;
        if (keyboard && field?.closest('#itemForm .stock-form-body') && !itemBackdrop.classList.contains('hidden-view')) {
          field.scrollIntoView?.({ block: 'nearest' });
        }
      }
      itemViewport.addEventListener('resize', syncItemKeyboardSpace);
      itemViewport.addEventListener('scroll', syncItemKeyboardSpace);
    }

    document.getElementById('fieldMixedFlavors').addEventListener('change', UI.syncPurchasePackaging);
    document.getElementById('stockPackSealMode').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-pack-seal]');
      if (!button || button.disabled) return;
      document.getElementById('fieldPackSeal').value = button.dataset.packSeal;
      UI.syncPurchasePackaging();
      UI.syncModalUnitPriceHint();
    });
    document.getElementById('flavorRows').addEventListener('input', UI.syncFlavorForm);
    document.getElementById('flavorRows').addEventListener('focusout', function (ev) {
      if (ev.target.matches('[data-flavor-name]') && ev.target.value.trim()) {
        UI.setFlavorNameEditing(ev.target.closest('.flavor-row'), false);
      }
    });
    document.getElementById('flavorRows').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.isComposing && ev.target.matches('[data-flavor-name], [data-flavor-count]')) {
        ev.preventDefault();
        ev.target.blur();
      }
    });
    document.getElementById('flavorRows').addEventListener('click', function (ev) {
      var button = ev.target.closest('button');
      if (!button || button.disabled) return;
      var row = button.closest('.flavor-row');
      if (button.hasAttribute('data-remove-flavor')) {
        row.remove();
        UI.syncFlavorForm();
      } else if (button.hasAttribute('data-flavor-name-display')) {
        UI.setFlavorNameEditing(row, true);
        row.querySelector('[data-flavor-name]').focus();
      } else if (button.dataset.flavorStep) {
        UI.changeFlavorCount(row, Number(button.dataset.flavorStep));
      } else if (button.hasAttribute('data-flavor-open')) {
        var panel = row.querySelector('[data-flavor-open-panel]');
        button.setAttribute('aria-expanded', String(!panel.classList.toggle('hidden-view')));
      }
    });
    document.getElementById('flavorQuickActions').addEventListener('click', function (ev) {
      var button = ev.target.closest('button');
      if (!button) return;
      if (button.dataset.flavorDistribute) {
        UI.distributeFlavors();
      } else if (button.dataset.suggestFlavor) {
        if (button.classList.contains('hidden-view')) return;
        UI.addFlavorRow({ name: button.dataset.suggestFlavor });
        UI.syncFlavorForm();
      } else if (button.id === 'addFlavorBtn') {
        UI.addFlavorRow().querySelector('[data-flavor-name]').focus();
        UI.syncFlavorForm();
      }
    });
    document.getElementById('fieldSubtype').addEventListener('change', UI.updateItemSubtype);
    document.getElementById('fieldSubtypeCustom').addEventListener('input', UI.updateItemSubtype);
    UI.initEffectPicker();
    document.getElementById('fieldUnit').addEventListener('change', UI.markItemUnitManual);
    document.getElementById('fieldUnit').addEventListener('change', UI.syncItemUsageConfig);
    document.getElementById('fieldUsagePerItem').addEventListener('input', UI.syncItemUsageConfig);
    document.getElementById('fieldUsageUnit').addEventListener('change', function () {
      if (this.dataset.syncedUnit && this.dataset.syncedUnit !== this.value && document.getElementById('fieldUsagePerItem').value) {
        document.getElementById('fieldUsagePerItem').value = '';
        UI.showToast('投喂单位已更改，请重新填写换算数量');
      }
      UI.syncItemUsageConfig();
    });
    ['fieldPackagingEnabled', 'fieldPackOuterUnit', 'fieldUnit'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', UI.syncModalUnitPriceHint);
    });
    ['fieldPackCount', 'fieldPackSize'].forEach(function (id) {
      document.getElementById(id).addEventListener('input', function () {
        UI.recomputePackRemaining();
        UI.syncModalUnitPriceHint();
      });
    });
    ['fieldPackCount', 'fieldPackSize', 'fieldPackOuterUnit', 'fieldUnit'].forEach(function (id) {
      document.getElementById(id).addEventListener('blur', UI.touchPackaging);
      document.getElementById(id).addEventListener('change', UI.touchPackaging);
    });
    document.getElementById('fieldQty').addEventListener('change', function () {
      var max = Number(this.max);
      if (this.max !== '' && Number.isFinite(max) && Number(this.value) > max) {
        this.value = String(max);
        UI.showToast('剩余数量不能超过总数 ' + max);
      } else if (this.max !== '' && Number(this.value) < 0) {
        this.value = '0';
      }
      UI.syncModalUnitPriceHint();
    });
    document.getElementById('fieldPrice').addEventListener('input', UI.syncModalUnitPriceHint);
    document.getElementById('fieldSpec').addEventListener('input', function () {
      if (document.getElementById('fieldId').value) UI.syncNetWeight();
      UI.syncModalUnitPriceHint();
    });
    document.getElementById('stockWeightPresetOptions').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-preset-grams], [data-spec-unit]');
      if (!button) return;
      if (button.dataset.specUnit) {
        document.getElementById('fieldNetWeightUnit').value = button.dataset.specUnit;
        document.getElementById('fieldNetWeightUnit').dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      var weight = document.getElementById('fieldNetWeight');
      weight.value = button.dataset.presetGrams;
      weight.dispatchEvent(new Event('input', { bubbles: true }));
    });
    document.getElementById('fieldNetWeight').addEventListener('input', function (ev) {
      ev.target.dataset.manualWeight = '1';
      UI.syncModalUnitPriceHint();
    });
    document.getElementById('fieldNetWeightUnit').addEventListener('change', function () {
      if (['supp', 'med'].includes(st.formCat) && document.getElementById('fieldNetWeight').value) {
        document.getElementById('fieldNetWeight').value = '';
        document.getElementById('fieldNetWeight').dataset.manualWeight = '1';
        UI.showToast('规格单位已更改，请重新填写净含量');
      }
      delete this.dataset.legacyUnit;
      this.dataset.manualSpecUnit = '1';
      UI.syncNetWeight();
      UI.refreshNetWeightPresets();
      UI.syncModalUnitPriceHint();
      UI.syncStockRequiredProgress();
    });
    document.getElementById('stockUsageMode').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-stock-usage]');
      if (!button) return;
      UI.setFormUsage(button.dataset.stockUsage);
      UI.refreshNetWeightPresets();
    });
    document.getElementById('stockDateMode').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-stock-date]');
      if (button) UI.selectStockDateMode(button.dataset.stockDate);
    });
    document.getElementById('fieldProdDate').addEventListener('click', UI.confirmProductionDate);
    function acceptSupplyDateOrder(changedField) {
      if (st.formCat !== 'supplies') return true;
      var production = document.getElementById('fieldProdDate').value;
      var expiry = document.getElementById('fieldExpDate').value;
      if (production && expiry && expiry < production) {
        changedField.value = changedField.dataset.lastValid || '';
        UI.syncAllDateDisplays();
        UI.showToast('到期日期不能早于生产日期');
        return false;
      }
      changedField.dataset.lastValid = changedField.value;
      return true;
    }
    document.getElementById('fieldProdDate').addEventListener('change', function () {
      delete this.dataset.computed;
      document.getElementById('dateCalcHint').textContent = '';
      if (!acceptSupplyDateOrder(this)) return;
      if (document.getElementById('fieldId').value) delete document.getElementById('fieldExpDate').dataset.manual;
      UI.confirmProductionDate();
      UI.selectStockDateMode('production');
      UI.autoComputeExpDate();
      UI.syncOpenedFieldsVisibility();
      UI.syncStockRequiredProgress();
    });
    document.getElementById('fieldExpDate').addEventListener('change', function () {
      document.getElementById('dateCalcHint').textContent = '';
      if (!acceptSupplyDateOrder(this)) return;
      delete this.dataset.computed;
      if (this.value) this.dataset.manual = '1';
      else delete this.dataset.manual;
      UI.selectStockDateMode('expiry');
      UI.autoComputeExpDate();
      UI.renderStockDateEstimate();
      UI.syncAllDateDisplays();
      UI.syncStockRequiredProgress();
    });
    ['input', 'change'].forEach(function (name) {
      document.getElementById('fieldOpenedDate').addEventListener(name, UI.syncOpenedFieldsVisibility);
    });
    document.getElementById('fieldOpenLimit').addEventListener('input', function () {
      this.dataset.custom = '1';
      UI.syncOpenedFieldsVisibility();
    });
    document.getElementById('fieldFinishedDate').addEventListener('change', UI.syncAllDateDisplays);
    document.getElementById('fieldQty').addEventListener('input', UI.syncModalUnitPriceHint);
    document.getElementById('feedDateInput').addEventListener('change', UI.syncAllDateDisplays);
    function updateStockShelfLife() {
      document.getElementById('fieldShelfValue').dataset.custom = '1';
      UI.autoComputeExpDate();
      UI.renderStockDateEstimate();
      UI.syncStockRequiredProgress();
    }
    document.getElementById('fieldShelfValue').addEventListener('input', updateStockShelfLife);
    document.getElementById('fieldShelfUnit').addEventListener('change', updateStockShelfLife);
    document.getElementById('fieldIsOpened').addEventListener('change', function () {
      var opened = document.getElementById('fieldOpenedDate');
      if (this.checked && !opened.value) opened.value = Utils.getTodayStr();
      UI.syncOpenedFieldsVisibility();
    });

    document.getElementById('shelfPresetsBar').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-preset-months]');
      if (!btn) return;
      document.getElementById('fieldShelfValue').value = btn.getAttribute('data-preset-months');
      document.getElementById('fieldShelfUnit').value = 'months';
      if (!document.getElementById('fieldId').value || document.getElementById('fieldProdDate').value) {
        updateStockShelfLife();
      } else if (document.getElementById('fieldExpDate').value) {
        var backProd = Utils.calculateProductionDate(
          document.getElementById('fieldExpDate').value,
          btn.getAttribute('data-preset-months'),
          'months'
        );
        if (backProd) {
          document.getElementById('fieldProdDate').value = backProd;
          UI.confirmProductionDate();
          document.getElementById('dateCalcHint').textContent = '已反推生产日期';
          UI.renderStockDateEstimate();
          UI.syncOpenedFieldsVisibility();
        }
      }
    });

    document.getElementById('calcProdFromExpBtn').addEventListener('click', function () {
      var exp = document.getElementById('fieldExpDate').value;
      var val = document.getElementById('fieldShelfValue').value;
      var unit = document.getElementById('fieldShelfUnit').value;
      if (!exp || !val) {
        UI.showToast('请先填写「到期日期」和「保质期」');
        return;
      }
      var prod = Utils.calculateProductionDate(exp, val, unit);
      if (prod) {
        document.getElementById('fieldProdDate').value = prod;
        UI.confirmProductionDate();
        document.getElementById('dateCalcHint').textContent = '已根据到期日期反推出生产日期';
        UI.syncOpenedFieldsVisibility();
        UI.showToast('已自动反推生产日期：' + prod);
      }
    });

    document.getElementById('cloneBatchFromEditBtn').addEventListener('click', function () {
      var curId = document.getElementById('fieldId').value;
      var item = st.items.find(function (x) { return x.id === curId; });
      if (item) UI.openRestockModal(item);
    });

    document.getElementById('itemForm').addEventListener('change', function (ev) {
      if (!['fieldBrand', 'fieldName', 'fieldSpec', 'fieldUnit', 'fieldSubtype'].includes(ev.target.id)) return;
      UI.syncNetWeight();
      UI.suggestProductionDate();
      UI.syncModalUnitPriceHint();
    });

    document.getElementById('itemModalBackdrop').addEventListener('click', function (ev) {
      document.querySelectorAll('#stockFlavorRatings details[open]').forEach(function (picker) {
        if (!picker.contains(ev.target)) picker.open = false;
      });
    });
    var itemForm = document.getElementById('itemForm');
    itemForm.addEventListener('input', function (ev) {
      if (ev.target.classList.contains('is-invalid')) {
        ev.target.classList.remove('is-invalid');
        ev.target.removeAttribute('aria-invalid');
      }
      UI.syncStockRequiredProgress();
      if (ev.target.id === 'fieldBrand') UI.renderQuickBrandChips();
    });
    itemForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      saveItemForm();
    });

    var packShrinkConfirmed = false;
    function saveItemForm(confirmedLocation, unitConfirmed, unitSnapshotReady) {
      if (!Storage.canMutate()) return;
      if (st.photoUploadPending) {
        UI.showToast('照片正在压缩，请完成后再保存');
        return;
      }
      var id = document.getElementById('fieldId').value;
      var isRestockMode = document.getElementById('fieldIsRestockMode').value === '1';
      var brand = document.getElementById('fieldBrand').value.trim();
      var name = document.getElementById('fieldName').value.trim();
      var prodDate = Utils.normalizeDateStr(document.getElementById('fieldProdDate').value);
      var expDate = Utils.normalizeDateStr(document.getElementById('fieldExpDate').value);
      function showFieldError(fieldId, message) {
        var field = typeof fieldId === 'string' ? document.getElementById(fieldId) : fieldId;
        itemForm.classList.add('validation-attempted');
        var more = field.closest('details');
        if (more) more.open = true;
        field.classList.add('is-invalid');
        field.setAttribute('aria-invalid', 'true');
        field.focus({ preventScroll: true });
        field.scrollIntoView?.({ block: 'center' });
        UI.showToast(message);
      }

      var netWeightInput = document.getElementById('fieldNetWeight');
      var netWeight = Number(netWeightInput.value);
      if (!brand) { showFieldError('fieldBrand', '请填写品牌'); return; }
      if (!name) { showFieldError('fieldName', '请填写品名'); return; }
      var subtypeConfig = MP.FOOD_SUBTYPES[st.formCat];
      var subtype = subtypeConfig ? document.getElementById('fieldSubtype').value : '';
      if (subtype === '__custom__') {
        subtype = document.getElementById('fieldSubtypeCustom').value.trim();
        if (!subtype) { showFieldError('fieldSubtypeCustom', '请填写自定义类型'); return; }
      }
      if (!id && subtypeConfig && !subtypeConfig.optional && !subtype) {
        showFieldError('fieldSubtype', '请选择' + subtypeConfig.label);
        return;
      }
      if (!id && !isRestockMode && subtypeConfig && !subtypeConfig.custom && subtype && !subtypeConfig.options.includes(subtype)) {
        showFieldError('fieldSubtype', '请选择' + subtypeConfig.label); return;
      }
      var usageUnit = st.formCat === 'supplies' ? '' : document.getElementById('fieldUsageUnit').value;
      var usageInput = document.getElementById('fieldUsagePerItem');
      var usagePerItem = usageInput.value === '' ? null : Number(usageInput.value);
      if (usagePerItem !== null && (!usageUnit || !Number.isFinite(usagePerItem) || usagePerItem <= 0)) {
        showFieldError('fieldUsagePerItem', '请选择投喂单位并填写大于 0 的换算数量'); return;
      }
      if (!netWeightInput.disabled && (netWeightInput.required || netWeightInput.value || netWeightInput.validity.badInput) &&
          (!Number.isFinite(netWeight) || netWeight <= 0)) {
        showFieldError('fieldNetWeight', st.formCat === 'supplies' ? '请填写大于 0 的每份规格' : '请填写大于 0 的单件净含量');
        return;
      }
      if (st.formCat === 'supplies' && !MP.SUPPLY_SPEC_UNITS.includes(document.getElementById('fieldNetWeightUnit').value)) {
        showFieldError('fieldNetWeightUnit', '请选择容量单位');
        return;
      }
      var packaging = UI.readPurchasePackaging();
      if (document.getElementById('fieldPackagingEnabled').checked && !packaging) {
        var countField = document.getElementById('fieldPackCount');
        var sizeField = document.getElementById('fieldPackSize');
        var invalidCount = !Number.isSafeInteger(Number(countField.value)) || Number(countField.value) < 1;
        var invalidSize = !Number.isSafeInteger(Number(sizeField.value)) || Number(sizeField.value) < 1;
        showFieldError(invalidCount ? countField.id : invalidSize ? sizeField.id : 'packSealIndependentBtn',
          '请核对购买数量、每包装件数、内包装单位和密封方式');
        return;
      }
      var purchasedQty = packaging ? packaging.count * packaging.size : 0;
      var packOriginal = id && st.items.find(function (item) { return item.id === id; });
      var packShrink = packOriginal && packaging && UI.packTotalEditable(packOriginal)
        ? UI.packConsumed(packOriginal) - purchasedQty : 0;
      if (packShrink > 0 && !packShrinkConfirmed) {
        UI.openConfirm('新总数少于已消耗数量',
          '已消耗 ' + Utils.formatNumber(UI.packConsumed(packOriginal)) + ' ' + packOriginal.unit + '，新总数只有 ' +
          purchasedQty + ' ' + packOriginal.unit + '，剩余将记为 0。确认保存吗？', '确认保存', function () {
            packShrinkConfirmed = true;
            try { saveItemForm(confirmedLocation, unitConfirmed, unitSnapshotReady); } finally { packShrinkConfirmed = false; }
          }, { confirmTone: 'accent' });
        return;
      }
      var newQty = packaging && !id
        ? purchasedQty
        : Math.max(0, Utils.round2(Number(document.getElementById('fieldQty').value) || 0));
      if (!id && !(newQty > 0)) {
        showFieldError('fieldQty', '请填写大于 0 的入库数量');
        return;
      }
      if (st.formCat !== 'supplies' && !prodDate && !expDate) {
        var dateField = document.getElementById('stockDateMode').dataset.mode === 'expiry' ? 'fieldExpDate' : 'fieldProdDate';
        showFieldError(dateField, '填写生产日期或到期日期其一');
        return;
      }
      if (st.formCat !== 'supplies' && !expDate) {
        showFieldError(id ? 'fieldExpDate' : 'fieldShelfValue', id ? '请填写有效的到期日期' : '填写保质期以推算到期日期');
        return;
      }
      if (prodDate && expDate && expDate < prodDate) {
        showFieldError('fieldExpDate', '到期日期不能早于生产日期');
        return;
      }
      var original = id && st.items.find(function (item) { return item.id === id; });
      if (original && original.quantity <= 0 && newQty > 0) {
        UI.showToast('请使用复购新建批次，历史归档的库存数量保持为 0。');
        return;
      }
      var selectedUnit = document.getElementById('fieldUnit').value;
      if (usagePerItem !== null && usageUnit === selectedUnit && usagePerItem !== 1) {
        showFieldError('fieldUsagePerItem', '投喂单位与库存单位相同时，每件数量应为 1'); return;
      }
      var isVolumeSpec = ['supp', 'med'].includes(st.formCat) && document.getElementById('fieldNetWeightUnit').value === '毫升';
      var isMilligramSpec = st.formCat === 'med' && document.getElementById('fieldNetWeightUnit').value === '毫克';
      var netWeightGrams = isMilligramSpec ? netWeight / 1000 : netWeight;
      if (usagePerItem !== null && usageUnit === 'g' && !isVolumeSpec && netWeight > 0 && Math.abs(usagePerItem - netWeightGrams) > 1e-9) {
        showFieldError('fieldUsagePerItem', '克数换算须与单件净含量一致'); return;
      }
      var unitChanged = Boolean(original && selectedUnit !== original.unit);
      if (unitChanged) {
        var unitError = Domain.stockUnitCorrectionError(original, selectedUnit);
        if (unitError) { showFieldError('fieldUnit', unitError); return; }
      }
      if (original && original.flavors) {
        newQty = original.quantity;
        packaging = original.purchasePackaging;
      }
      var flavors = original && original.flavors;
      if (packaging && document.getElementById('fieldMixedFlavors').checked) {
        var invalidFlavorCount = UI.invalidFlavorCount();
        if (invalidFlavorCount) {
          showFieldError(invalidFlavorCount, '请输入有效的整数件数');
          return;
        }
      }
      var adjustments = flavors ? UI.readFlavorAdjustments() : [];
      if (adjustments.some(function (draft) {
        var flavor = Domain.findFlavor(original, draft.id);
        return !flavor || original.sourceBatchId || !Number.isSafeInteger(draft.whole) || draft.whole < 0 ||
          !Number.isFinite(draft.percent) || draft.percent < 0 || draft.percent > 100 ||
          (draft.percent > 0 && !flavor.openedDate) ||
          draft.whole + Number(draft.percent > 0) > flavor.perPack * packaging.count;
      })) {
        showFieldError('flavorSummary', '请核对口味件数和开封余量，不能超过原始配比。');
        return;
      }
      if (!id && packaging && document.getElementById('fieldMixedFlavors').checked) {
        flavors = Domain.validateFlavors(UI.readFlavorRows(packaging), packaging, newQty, false);
        if (!flavors) {
          UI.syncFlavorForm();
          showFieldError('flavorSummary', document.getElementById('flavorSummary').textContent);
          return;
        }
      }
      var enteredPrice = Number(document.getElementById('fieldPrice').value) || 0;
      var openingToggle = document.getElementById('fieldIsOpened');
      var openingInput = document.getElementById('fieldOpenedDate');
      var isOpened = original && original.flavors ? original.isOpened : newQty > 0 && !openingToggle.disabled && openingToggle.checked;
      var openedInForm = Utils.normalizeDateStr(openingInput.value);
      if (newQty > 0 && !isOpened) openedInForm = '';
      if (!openingInput.disabled) {
        var openingError = UI.openingDateError(openedInForm);
        if (openingError) {
          UI.syncOpenedFieldsVisibility();
          showFieldError(openingInput, openingError);
          return;
        }
      }
      var finishedInForm = Utils.normalizeDateStr(document.getElementById('fieldFinishedDate').value);
      if (newQty <= 0 && openedInForm && finishedInForm && finishedInForm < openedInForm) {
        UI.showToast('核销日期不能早于开封日期');
        return;
      }

      var invalid = Array.from(itemForm.elements).find(function (field) {
        return field.willValidate && !field.validity.valid && !field.closest('.hidden-view, details:not([open])');
      });
      if (invalid) { showFieldError(invalid, '请检查此字段的格式或数值范围'); return; }

      var priceInput = document.getElementById('fieldPrice');
      var priceBasis = UI.itemPriceQuantity(packaging, newQty);
      var unitPrice = original && enteredPrice === Number(priceInput.dataset.initialTotal) &&
        priceBasis === Number(priceInput.dataset.initialBasis) ? original.price : enteredPrice / priceBasis;
      var locationInput = document.getElementById('fieldLocation');
      var location = locationInput.value.trim();
      var similar = confirmedLocation === location ? '' : UI.findSimilarLocation(location);
      if (similar) {
        UI.openConfirm('是同一个地方吗？', '合并后，筛选时不会分成两个位置。', '合并', function () {
          locationInput.value = similar;
          saveItemForm(similar, unitConfirmed, unitSnapshotReady);
        }, { confirmTone: 'accent', facts: [{ label: '你填的', value: location }, { label: '已有的', value: similar, accent: true }], alternativeLabel: '保持独立', onAlternative: function () { saveItemForm(location, unitConfirmed, unitSnapshotReady); } });
        return;
      }
      var unitFormToken = st.photoUploadToken;
      var unitRevision = Storage.getSaveState().memoryRevision;
      function unitFormStillCurrent() {
        return Storage.canMutate() && st.photoUploadToken === unitFormToken &&
          Storage.getSaveState().memoryRevision === unitRevision &&
          document.getElementById('fieldId').value === id &&
          document.getElementById('fieldUnit').value === selectedUnit &&
          !document.getElementById('itemModalBackdrop').classList.contains('hidden-view');
      }
      var originalPhotos = original ? MP.getItemImages(original) : [];
      var editedPhotos = st.formImages.slice();
      var photoChanged = JSON.stringify(originalPhotos) !== JSON.stringify(editedPhotos);
      var protectedBatchPhotos = Domain.isArchiveUndoBatch(original, st.items, st.logs, st.stockHistory);
      if (protectedBatchPhotos && photoChanged) {
        UI.showToast('这组照片用于撤销核销，请从对应的历史归档编辑照片。');
        return;
      }
      if (original && original.quantity > 0 && newQty <= 0 && photoChanged) {
        UI.showToast('请先保存当前批次的照片，再归零库存。');
        return;
      }
      if (original && original.quantity <= 0 && photoChanged) {
        var archiveLabel = [original.name, original.finishedDate, original.batchCode].filter(Boolean).join(' · ');
        UI.openConfirm('确认修改历史归档照片？', '本次只保存「' + archiveLabel + '」的照片。其他资料可单独保存。',
          '确认修改照片', function () {
            if (!unitFormStillCurrent() || JSON.stringify(st.formImages) !== JSON.stringify(editedPhotos)) return;
            var index = st.items.indexOf(original);
            if (index < 0) return;
            var updated = Object.assign({}, original, { images: editedPhotos });
            delete updated.photoIds;
            delete updated.imageData;
            delete updated.image;
            Domain.preserveArchiveIdentityOnEdit(original, updated);
            st.items[index] = updated;
            Storage.saveToStorage(false, function (saved) {
              if (saved) UI.showToast('历史归档照片已保存');
            });
            UI.closeItemModal();
            UI.renderAll();
          }, { confirmTone: 'accent' });
        return;
      }
      if (unitChanged && !unitConfirmed) {
        UI.openConfirm('确认更正内包装单位？',
          '仅更正单位，数量 ' + Utils.formatNumber(Number(original.quantity) || 0) + ' 不变，历史记录里的单位也会一起更新。',
          '确认保存', function () {
            if (unitFormStillCurrent()) saveItemForm(confirmedLocation, true, false);
          }, { confirmTone: 'accent' });
        return;
      }
      if (unitChanged && !unitSnapshotReady) {
        Storage.savePreRestoreSnapshot(function (ok, snapshot) {
          if (!unitFormStillCurrent()) return;
          if (ok) saveItemForm(confirmedLocation, true, snapshot || true);
          else UI.showToast('无法保存操作前快照，单位更正已取消。');
        }, { defer: true });
        return;
      }
      if (original?.flavors) flavors = UI.readEditedFlavorRatings(flavors);
      var openLimit = document.getElementById('fieldOpenLimit').value;
      var record = Domain.sanitizeItem({
        id: id || ('item_' + Date.now() + '_' + Math.floor(Math.random() * 1000)),
        category: st.formCat,
        unit_net_weight_g: st.formCat === 'supplies' || isVolumeSpec ? null : netWeightGrams,
        unit_spec_value: st.formCat === 'supplies' || isVolumeSpec || isMilligramSpec ? netWeight : null,
        unit_spec_unit: st.formCat === 'supplies' || isVolumeSpec || isMilligramSpec ? document.getElementById('fieldNetWeightUnit').value : '',
        subtype: subtype,
        usage: st.formCat === 'can' ? UI.formUsage() : undefined,
        feedUsageUnit: usageUnit,
        feedUsagePerItem: usagePerItem,
        brand: brand,
        name: name,
        spec: document.getElementById('fieldSpec').value.trim(),
        legacySpecInNotes: document.getElementById('fieldSpec').dataset.noteMigrated === 'true',
        effectTags: UI.getFormEffectTags(),
        quantity: newQty,
        unit: selectedUnit,
        purchasePackaging: packaging,
        flavors: flavors,
        price: unitPrice,
        currency: st.formCurrency || 'CNY',
        prodDate: prodDate,
        shelfLifeValue: document.getElementById('fieldShelfValue').value
          ? Number(document.getElementById('fieldShelfValue').value) * (document.getElementById('fieldShelfUnit').value === 'years' ? 12 : 1) : '',
        shelfLifeUnit: document.getElementById('fieldShelfUnit').value === 'years' ? 'months' : document.getElementById('fieldShelfUnit').value,
        expDate: expDate,
        isOpened: isOpened,
        openedDate: flavors && original && newQty > 0 ? original.openedDate : openedInForm,
        archivedOpenedDate: newQty <= 0 ? openedInForm : '',
        finishedDate: newQty <= 0 ? (finishedInForm || Utils.getTodayStr()) : '',
        openDaysLimit: openLimit === '' ? null : Number(openLimit),
        palatability: flavors || st.formCat === 'supplies' ? undefined : st.formPal,
        location: location,
        batchCode: document.getElementById('fieldBatch').value.trim(),
        notes: document.getElementById('fieldNotes').value.trim(),
        images: st.formImages.slice(),
        medicationUsageEvents: original && st.formCat === 'med' ? original.medicationUsageEvents : undefined,
        isSample: false
      });

      var rollbackState = unitChanged ? {
        items: JSON.parse(JSON.stringify(st.items)),
        logs: JSON.parse(JSON.stringify(st.logs)),
        stockHistory: JSON.parse(JSON.stringify(st.stockHistory)),
        settings: JSON.parse(JSON.stringify(st.settings)),
        statusFilter: st.statusFilter
      } : null;

      if (id) {
        var prevIt = st.items.find(function (x) { return x.id === id; });
        if (prevIt) {
          var editableOptionalFields = new Set(['photoIds', 'imageData', 'image', 'flavors', 'purchasePackaging',
            'subtype', 'usage', 'unit_spec_value', 'unit_spec_unit', 'palatability', 'medicationUsageEvents', 'portionRevision']);
          Object.keys(prevIt).forEach(function (key) {
            if (!Object.hasOwn(record, key) && !editableOptionalFields.has(key)) {
              Object.defineProperty(record, key, { value: prevIt[key], enumerable: true, writable: true, configurable: true });
            }
          });
          if (prevIt.purchasePackaging && record.purchasePackaging) {
            Object.keys(prevIt.purchasePackaging).forEach(function (key) {
              if (!['count', 'outerUnit', 'size', 'seal'].includes(key)) record.purchasePackaging[key] = prevIt.purchasePackaging[key];
            });
          }
          var prevQty = Utils.round2(Number(prevIt.quantity) || 0);
          if (prevIt.eatenCount) record.eatenCount = prevIt.eatenCount;
          if (prevIt.discardedCount) record.discardedCount = prevIt.discardedCount;
          if (prevIt.openRemainFraction && record.isOpened) record.openRemainFraction = prevIt.openRemainFraction;
          if (prevQty === newQty && prevIt.isOpened === record.isOpened && prevIt.openedDate === record.openedDate) {
            record.portionRevision = prevIt.portionRevision;
          }
          if (prevIt.consumedCount) record.consumedCount = prevIt.consumedCount;
          if (prevIt.lastQuantity) record.lastQuantity = prevIt.lastQuantity;
          if (prevIt.sourceBatchId) record.sourceBatchId = prevIt.sourceBatchId;
          if (!record.finishedDate && prevIt.finishedDate && newQty <= 0) record.finishedDate = prevIt.finishedDate;
          if (!record.archivedOpenedDate && prevIt.archivedOpenedDate &&
              (prevIt.eatenCount > 0 || prevIt.archivedOpenedDate !== prevIt.openedDate)) {
            record.archivedOpenedDate = prevIt.archivedOpenedDate;
          }

          // A manual close keeps both the batch and its first archive.
          if (prevQty > 0 && newQty <= 0) {
            var totalBatchUsed = Utils.round2((Number(prevIt.eatenCount) || 0) + prevQty);
            record.eatenCount = totalBatchUsed;
            record.consumedCount = totalBatchUsed;
            record.lastQuantity = totalBatchUsed;
            var archiveSource = Object.assign({}, record, { images: MP.getItemImages(prevIt) });
            Domain.createStockArchive(archiveSource, Domain.isFirstStockArchive(prevIt),
              record.finishedDate, record.archivedOpenedDate);
            record.images = archiveSource.images.slice();
            Domain.syncLinkedArchiveForActiveItem(record, prevIt);
          }

          for (var uIdx = 0; uIdx < st.items.length; uIdx++) {
            if (st.items[uIdx].id === id) {
              Domain.preserveArchiveIdentityOnEdit(prevIt, record);
              st.items[uIdx] = record;
              break;
            }
          }
          // Sync linked empty_<id> shadow archive metadata whenever active batch is edited!
          if (newQty > 0) {
            Domain.syncLinkedArchiveForActiveItem(record, prevIt);
          }

          if (prevQty !== newQty) {
            var diffQ = Utils.round2(newQty - prevQty);
            Domain.appendStockHistory({
              action: 'adjust',
              itemId: record.id,
              category: record.category,
              brand: record.brand,
              name: record.name,
              unit: record.unit,
              deltaText: (diffQ > 0 ? '+' : '') + diffQ + record.unit,
              beforeQty: prevQty,
              afterQty: newQty,
              note: '编辑批次修改库存数量'
            });
          }
          if (newQty > 0 && (prevIt.isOpened !== record.isOpened ||
              (record.isOpened && prevIt.openedDate !== record.openedDate))) {
            Domain.appendStockHistory({
              action: prevIt.isOpened === record.isOpened ? 'adjust' : (record.isOpened ? 'open' : 'unopen'),
              openingDate: record.isOpened ? record.openedDate : '',
              supplyEvent: record.category === 'supplies' ? 'opening_changed' : undefined,
              itemId: record.id,
              category: record.category,
              brand: record.brand,
              name: record.name,
              unit: record.unit,
              beforeQty: newQty,
              afterQty: newQty,
              deltaText: '开封状态变更',
              note: (prevIt.isOpened ? ('已开封 ' + (prevIt.openedDate || '日期未填')) : '未开封') +
                ' → ' + (record.isOpened ? ('已开封 ' + (record.openedDate || '日期未填')) : '未开封')
            });
          }
          if (record.category === 'supplies' && prevQty <= 0 && newQty <= 0 &&
              (prevIt.archivedOpenedDate !== record.archivedOpenedDate || prevIt.finishedDate !== record.finishedDate)) {
            Domain.appendStockHistory({
              action: 'adjust', itemId: record.sourceBatchId || record.id, category: record.category,
              supplyEvent: 'history_dates_changed',
              brand: record.brand, name: record.name, unit: record.unit,
              deltaText: '历史批次日期变更', note: '历史批次日期已修改，原使用周期不再用于估算'
            });
          }
        }
        if (adjustments.length) {
          var reason = document.getElementById('adjustFlavorReason').value.trim();
          // Restore stock first so an intermediate zero does not archive a batch that will still contain stock.
          adjustments.sort(function (a, b) {
            function delta(draft) {
              return draft.whole + Number(draft.percent > 0) - Domain.findFlavor(record, draft.id).quantity;
            }
            return delta(b) - delta(a);
          }).forEach(function (draft) {
            Domain.adjustFlavorStock(record, Domain.findFlavor(record, draft.id), draft.whole, draft.percent, reason);
          });
        }
      } else {
        record.lastQuantity = newQty;
        st.items.unshift(record);
        Domain.appendStockHistory({
          action: isRestockMode ? 'restock' : 'create',
          openingDate: record.isOpened ? record.openedDate : '',
          itemId: record.id,
          category: record.category,
          brand: record.brand,
          name: record.name,
          unit: record.unit,
          deltaText: '+' + newQty + record.unit,
          beforeQty: 0,
          afterQty: newQty,
          note: (isRestockMode ? '同款复购新建批次' : '新录入库存批次') +
            (record.expDate ? (' · 到期 ' + record.expDate) : '') +
            (record.isOpened ? (' · 入库时已开封 ' + (record.openedDate || '日期未填')) : '')
        });
        if (record.quantity > 0 && st.statusFilter === 'empty') {
          st.statusFilter = 'in_stock';
        }
      }

      if (unitChanged) Domain.syncStockUnitCorrection(record, original.unit);

      var beforeSaveRevision = Storage.getSaveState().memoryRevision;
      Storage.saveToStorage(false, function (ok, outcome, revision) {
        if (!ok && rollbackState && (revision || beforeSaveRevision) === Storage.getSaveState().memoryRevision) {
          st.items = rollbackState.items;
          st.logs = rollbackState.logs;
          st.stockHistory = rollbackState.stockHistory;
          st.settings = rollbackState.settings;
          st.statusFilter = rollbackState.statusFilter;
          Storage.recordSaveRollback(revision);
          UI.renderAll();
          UI.showToast('保存失败，单位及历史记录已恢复原状。');
          return;
        }
        if (ok) {
          UI.showToast(id ? '修改已保存' : (isRestockMode ? '同款新批次已复购入库' : '新批次已入库'));
          if (unitChanged) UI.closeItemModal();
        }
      }, { requireComplete: unitChanged, snapshot: unitSnapshotReady === true ? null : unitSnapshotReady });
      if (!unitChanged) UI.closeItemModal();
      UI.renderAll();
    }

    // 10. Photo Upload & Lightbox
    document.getElementById('fieldPhotoInput').addEventListener('change', function (ev) {
      var files = Array.from(ev.target.files || []);
      ev.target.value = '';
      if (!files.length) return;
      if (st.photoUploadPending) {
        UI.showToast('照片正在压缩，请稍候再添加');
        return;
      }
      if (files.length + st.formImages.length > MP.MAX_ITEM_IMAGES) {
        UI.showToast('最多 6 张照片，本次未添加；还可添加 ' + (MP.MAX_ITEM_IMAGES - st.formImages.length) + ' 张');
        return;
      }
      var token = ++st.photoUploadToken;
      var results = [];
      var totalKb = 0;
      st.photoUploadPending = true;
      UI.syncModalPhotoUI();
      function compressNext(index) {
        Utils.compressImageFile(files[index], function (res) {
          if (token !== st.photoUploadToken) return;
          if (!Storage.canMutate()) {
            st.photoUploadPending = false;
            UI.syncModalPhotoUI();
            return;
          }
          if (!res || !res.dataUrl) {
            st.photoUploadPending = false;
            UI.syncModalPhotoUI();
            UI.showToast('第 ' + (index + 1) + ' 张照片读取或压缩失败，本次未添加，请重试');
            return;
          }
          results.push(res.dataUrl);
          totalKb += res.kb;
          if (index + 1 < files.length) {
            compressNext(index + 1);
            return;
          }
          st.formImages = st.formImages.concat(results);
          st.photoUploadPending = false;
          UI.syncModalPhotoUI();
          UI.showToast('已添加 ' + results.length + ' 张照片，共约 ' + totalKb + ' KB');
        });
      }
      compressNext(0);
    });

    document.getElementById('formPhotoThumbs').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-photo-cover], [data-photo-remove]');
      if (!button || st.photoUploadPending) return;
      var removing = button.hasAttribute('data-photo-remove');
      var index = Number(button.getAttribute(removing ? 'data-photo-remove' : 'data-photo-cover'));
      if (removing) {
        st.formImages.splice(index, 1);
      } else {
        st.formImages.unshift(st.formImages.splice(index, 1)[0]);
      }
      UI.syncModalPhotoUI();
      var focus = document.querySelector('#formPhotoThumbs [data-photo-cover="' +
        (removing ? Math.min(index, st.formImages.length - 1) : 0) + '"]') || document.getElementById('pickPhotoBtn');
      focus.focus();
    });

    var lightboxGallery = document.getElementById('lightboxGallery');
    lightboxGallery.addEventListener('scroll', function () {
      if (lightboxGallery.clientWidth) UI.syncLightboxPosition(Math.round(lightboxGallery.scrollLeft / lightboxGallery.clientWidth));
    }, { passive: true });
    document.getElementById('lightboxDots').addEventListener('click', function (ev) {
      var button = ev.target.closest('[data-photo-index]');
      if (!button) return;
      lightboxGallery.scrollTo({ left: Number(button.dataset.photoIndex) * lightboxGallery.clientWidth, behavior: 'smooth' });
    });
    lightboxGallery.addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      var index = Math.round(lightboxGallery.scrollLeft / lightboxGallery.clientWidth) + (ev.key === 'ArrowRight' ? 1 : -1);
      index = Math.max(0, Math.min(lightboxGallery.children.length - 1, index));
      lightboxGallery.scrollTo({ left: index * lightboxGallery.clientWidth, behavior: 'smooth' });
    });

    document.getElementById('closeLightboxBtn').addEventListener('click', UI.closeLightbox);
    document.getElementById('photoPreviewBackdrop').addEventListener('click', function (ev) {
      if (ev.target === document.getElementById('photoPreviewBackdrop')) UI.closeLightbox();
    });

    // 11. Settings, Backup, Restore, Pre-Restore Undo & Confirm Modal
    document.getElementById('warnDaysGroup').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-warn-days]');
      if (!btn) return;
      if (!Storage.canMutate()) { Storage.notifyWriteBlocked(); return; }
      var days = parseInt(btn.getAttribute('data-warn-days'), 10) || 60;
      st.settings.warnDays = days;
      Storage.saveToStorage(false, function (ok) {
        if (ok) UI.showToast('临期预警已设为 ' + Utils.formatQuantity(days, '天'));
      });
      UI.renderAll();
    });

    document.getElementById('warnImpactLine').addEventListener('click', function () {
      st.statusFilter = 'expiring';
      st.pantryHealthFilter = '';
      st.pantryPage = 1;
      UI.switchTab('pantry');
      UI.renderAll({ resetMissingCategory: true });
    });

    document.getElementById('defaultCurrencyGroup').addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-def-currency]');
      if (!btn) return;
      if (!Storage.canMutate()) { Storage.notifyWriteBlocked(); return; }
      var currency = btn.getAttribute('data-def-currency') === 'JPY' ? 'JPY' : 'CNY';
      st.settings.defaultCurrency = currency;
      Storage.saveToStorage(false, function (ok) {
        if (ok) UI.showToast('默认币种已设为' + (currency === 'JPY' ? '日元' : '人民币'));
      });
      UI.renderAll();
    });

    function recordBackupConfirmation(token, name) {
      Storage.confirmBackupExport(token, function (saved, error) {
        if (UI.pendingBackupExport && UI.pendingBackupExport.token === token) UI.pendingBackupExport = null;
        UI.renderSettingsView();
        if (saved) UI.showToast('已记录你确认保存' + name);
        else UI.showToast(error || '未能记录备份确认，完整备份提醒仍保留');
      });
    }

    function confirmBackupExport(handedOff, token, name) {
      if (!handedOff) {
        UI.showToast(typeof token === 'string' && token
          ? token : '未能发起' + name + '导出，请重试');
        return;
      }
      // A newer export replaces any earlier one that is still waiting for confirmation.
      UI.pendingBackupExport = null;
      function later() {
        // Kept for this page only: the Settings backup card offers to confirm it while the data is unchanged.
        UI.pendingBackupExport = {token: token, name: name};
        UI.renderSettingsView();
      }
      UI.openConfirm(
        '备份文件存好了吗？',
        '到浏览器的下载列表里看一眼。没找到就选「稍后确认」，之后在备份卡片里补。',
        '已经存好',
        function () { recordBackupConfirmation(token, name); },
        {alternativeLabel: '稍后确认', backupConfirm: true, onAlternative: later, onCancel: later,
          facts: token.filename ? [
            {label: '文件名', value: token.filename, long: true},
            {label: '文件大小', value: Utils.formatFileSize(token.size)}
          ] : []}
      );
    }

    document.getElementById('confirmPendingBackupBtn').addEventListener('click', function () {
      var pending = UI.pendingBackupExport;
      if (!pending) return;
      recordBackupConfirmation(pending.token, pending.name);
    });

    function prepareBackupExport() {
      var activeFeedInput = document.activeElement.closest('[data-daily-feed]');
      if (activeFeedInput) {
        saveDailyFeedInput(activeFeedInput);
        if (global.navigator.standalone || global.matchMedia?.('(display-mode: standalone)').matches) {
          activeFeedInput.blur();
        }
      }
    }

    document.getElementById('quickBackupNowBtn').addEventListener('click', function () {
      UI.switchTab('settings');
    });
    document.getElementById('settingsZipBackupBtn').addEventListener('click', function () {
      prepareBackupExport();
      showRestoreProgress('export');
      Storage.exportZipBackup(function (handedOff, token) {
        hideRestoreProgress();
        confirmBackupExport(handedOff, token, 'ZIP 完整备份');
      });
    });
    document.getElementById('dismissBackupBannerBtn').addEventListener('click', function () {
      UI.snoozeBackupBanner();
      document.getElementById('unbackedBanner').classList.add('hidden-view');
    });
    document.getElementById('discardRestoreJobsBtn').addEventListener('click', function () {
      Storage.getPreparedRestoreJobs().then(function (jobs) {
        if (!jobs.length) return;
        UI.openConfirm('清除未确认的恢复暂存？',
          '将删除 ' + jobs.length + ' 个尚未发布的恢复任务及其暂存文件；当前权威业务数据不会改变。',
          '清除暂存',
          function () {
            Promise.all(jobs.map(function (job) { return Storage.discardRestoreJob(job.jobId); }))
              .then(function () {
                UI.renderSettingsView();
                UI.showToast('已清除未发布的恢复暂存');
              }).catch(function (error) {
                UI.showToast('暂存清理失败：' + (error && error.message || '未知错误'));
              });
          });
      }).catch(function (error) {
        UI.showToast('无法读取恢复任务：' + (error && error.message || '未知错误'));
      });
    });

    document.getElementById('exportCsvBtn').addEventListener('click', function () {
      exportCsv(Storage.exportItemsCsv, '已导出库存盘点表 CSV');
    });
    document.getElementById('exportLogsCsvBtn').addEventListener('click', function () {
      exportCsv(Storage.exportLogsCsv, '已导出每日记录 CSV');
    });
    document.getElementById('copySummaryBtn').addEventListener('click', copyTextSummary);

    document.getElementById('openBackupRestoreBtn').addEventListener('click', function () {
      document.getElementById('importJsonInput').click();
    });
    // ZIP import progress sheet: 'read' verifies each file and stages it as it goes; 'apply' re-checks the staged
    // photos and attachments, then commits.
    var restoreProgress = { kind: '', percent: 0, frame: 0, latest: null };
    function formatMegabytes(bytes) { return (bytes / 1000000).toFixed(1); }
    function renderRestoreProgress() {
      restoreProgress.frame = 0;
      var p = restoreProgress.latest;
      if (!p) return;
      var ratio = p.total > 0 ? Math.min(1, p.done / p.total) : 0;
      var percent = restoreProgress.kind === 'read' ? ratio * 95
        : restoreProgress.kind === 'export' ? (p.phase === 'export-check' ? ratio * 40 : 40 + ratio * 55)
        : (p.phase === 'photos' ? ratio * 85 : 92);
      var step = p.phase === 'read' ? '正在校验并暂存文件 ' + formatMegabytes(p.done) + ' / ' + formatMegabytes(p.total) + ' MB'
        : p.phase === 'photos' ? '正在检查照片与附件 ' + p.done + ' / ' + p.total
        : p.phase === 'export-check' ? '正在检查照片 ' + p.done + ' / ' + p.total
        : p.phase === 'export-pack' ? '正在打包文件 ' + formatMegabytes(p.done) + ' / ' + formatMegabytes(p.total) + ' MB'
        : '正在写入数据…';
      restoreProgress.percent = Math.max(restoreProgress.percent, Math.round(percent));
      document.getElementById('restoreProgressBar').style.width = restoreProgress.percent + '%';
      document.getElementById('restoreProgressTrack').setAttribute('aria-valuenow', String(restoreProgress.percent));
      document.getElementById('restoreProgressPercent').textContent = restoreProgress.percent + '%';
      document.getElementById('restoreProgressStep').textContent = step;
    }
    function showRestoreProgress(kind) {
      restoreProgress.kind = kind;
      restoreProgress.percent = 0;
      restoreProgress.latest = null;
      document.getElementById('restoreProgressTitle').textContent = kind === 'read' ? '正在读取备份'
        : kind === 'export' ? '正在生成备份' : '正在恢复数据';
      document.getElementById('restoreProgressStep').textContent = '准备中…';
      document.getElementById('restoreProgressBar').style.width = '0%';
      document.getElementById('restoreProgressTrack').setAttribute('aria-valuenow', '0');
      document.getElementById('restoreProgressPercent').textContent = '0%';
      Storage.setRestoreProgressListener(function (progress) {
        restoreProgress.latest = progress;
        if (!restoreProgress.frame) restoreProgress.frame = global.requestAnimationFrame(renderRestoreProgress);
      });
      UI.showModal('restoreProgressBackdrop');
    }
    function hideRestoreProgress() {
      Storage.setRestoreProgressListener(null);
      if (restoreProgress.frame) global.cancelAnimationFrame(restoreProgress.frame);
      restoreProgress.frame = 0;
      restoreProgress.kind = '';
      UI.hideModal('restoreProgressBackdrop');
    }
    UI.showRestoreProgress = showRestoreProgress;
    UI.hideRestoreProgress = hideRestoreProgress;

    function showBackupRestoreConfirmation(check, filename) {
      if (!check.ok || (!check.canRestore && !check.canMerge)) {
        UI.showToast(check.error || '备份文件校验未通过');
        return;
      }
      var isLightweight = Boolean(check.isLightweight);
      var confirmation = Storage.captureConfirmation();
      var message = '校验通过：包含 ' + Utils.formatQuantity(check.items.length, '条') + '批次记录、' +
        Utils.formatQuantity(check.logs.length, '条') + '每日记录与 ' +
        Utils.formatQuantity(check.stockHistory.length, '条') + '库存流水。';
      if (isLightweight) {
        var omissions = check.omittedContent || {};
        message += ' 这是轻量备份，照片 ' + (omissions.photos || []).reduce(function (sum, entry) {
          return sum + entry.count;
        }, 0) + ' 张、附件 ' + (omissions.attachments || []).length +
          ' 个未包含；只能智能合并，现有本地照片及附件不会因缺件而删除。';
      } else if (check.archiveType === 'complete-zip') {
        message += ' 完整 ZIP 的全部资源哈希已验证，将暂存 ' +
          Utils.formatQuantity(check.archivePhotoRefs.length, '张照片') +
          ' 及 ' + Utils.formatQuantity(check.archiveAttachments || 0, '个附件') + '；权威数据尚未改变。';
      }
      if (check.missingDeductionTargets) {
        message += ' 有 ' + Utils.formatQuantity(check.missingDeductionTargets, '条') +
          '扣减记录在备份中缺少原批次，历史会保留，缺少原批次时无法自动退库。';
      }
      if (check.detachedArchives) {
        message += ' 有 ' + Utils.formatQuantity(check.detachedArchives, '条') + '归档在备份中缺少原批次。';
      }
      if (check.missingIdCount) {
        message += ' 全量导入确认后将为 ' + check.missingIdCount + ' 条旧商品补充唯一 ID。';
      }
      message += isLightweight ? ' 继续前请确认本机缺少的附件内容均可从本地复用。' :
        '请选择导入方式（覆盖或合并前都会保存单一恢复前快照）：';
      function discardStaging() {
        if (check.restoreJobId) Storage.discardRestoreJob(check.restoreJobId).catch(function (error) {
          UI.showToast('未能清除恢复暂存：' + error.message);
        });
      }
      UI.openConfirm(
        isLightweight ? '导入轻量 JSON 智能合并' : '导入备份恢复：' + filename,
        message,
        '确认' + (isLightweight ? '智能合并' : '导入'),
        function (useSmartMerge) {
          var showsProgress = check.archiveType === 'complete-zip';
          if (showsProgress) showRestoreProgress('apply');
          UI.applyBackupWithMedicalChoices(check, isLightweight ? true : useSmartMerge, function (ok, error) {
            if (showsProgress) hideRestoreProgress();
            if (!ok) {
              // The checked backup is gone with this sheet; a retry starts from the file again.
              discardStaging();
              if (error) UI.openConfirm('无法恢复备份', error, '知道了', function () {}, { confirmTone: 'accent' });
              return;
            }
            UI.renderAll();
            UI.switchTab('pantry');
            UI.showToast(useSmartMerge || isLightweight ? '已智能合并备份数据' :
              ('已恢复 ' + Utils.formatQuantity(check.items.length, '条') + '记录（需要可点设置页撤回）'));
          }, confirmation);
        },
        isLightweight ? {
          onCancel: discardStaging,
          onAlternative: discardStaging,
          alternativeLabel: '取消',
          confirmTone: 'accent'
        } : {
          restoreMode: true,
          confirmTone: 'accent',
          onCancel: discardStaging,
          onAlternative: discardStaging
        }
      );
    }

    document.getElementById('importJsonInput').addEventListener('change', function (ev) {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
        showRestoreProgress('read');
        Storage.validateAndParseArchive(file).then(function (check) {
          hideRestoreProgress();
          if (!Storage.canMutate()) {
            if (check.restoreJobId) Storage.discardRestoreJob(check.restoreJobId).catch(function () {});
            ev.target.value = '';
            return;
          }
          showBackupRestoreConfirmation(check, file.name);
          ev.target.value = '';
        }).catch(function (error) {
          hideRestoreProgress();
          UI.showToast('ZIP 备份读取失败：' + (error && error.message || '未知错误'));
          ev.target.value = '';
        });
        return;
      }
      if (file.size > 64 * 1024 * 1024) {
        UI.showToast('JSON 文件超过 64 MiB 读取预算；请使用完整 ZIP 备份。');
        ev.target.value = '';
        return;
      }
      var reader = new FileReader();
      reader.onload = function (loadEv) {
        if (!Storage.canMutate()) { ev.target.value = ''; return; }
        var check = Storage.validateAndParseBackup(String(loadEv.target.result || ''));
        showBackupRestoreConfirmation(check, file.name);
        ev.target.value = '';
      };
      reader.onerror = function () {
        UI.showToast('读取备份文件失败');
        ev.target.value = '';
      };
      reader.readAsText(file, 'UTF-8');
    });

    document.getElementById('undoOverwriteBtn').addEventListener('click', function () {
      var confirmation = Storage.captureConfirmation();
      var snapshotTime = document.getElementById('undoSnapshotTimeText').textContent || '最近一次';
      UI.openConfirm(
        '撤销上次操作？',
        '将用 ' + snapshotTime + ' 的快照覆盖当前数据，此时间之后新增或修改的内容会丢失。',
        '确认撤销',
        function () {
          Storage.restorePreRestoreSnapshot(function (ok, writeFailed) {
            if (ok) {
              UI.renderAll();
              UI.showToast('已撤销上次操作并恢复快照');
            } else if (!writeFailed) {
              UI.showToast('未找到可用的本地快照');
            }
          }, confirmation);
        },
        {alternativeLabel: '取消'}
      );
    });

    // Busy state for the clear-all row (DESIGN-SYSTEM.md §3.3): spinner, 「清空中…」, no second click.
    function setClearAllBusy(busy) {
      var button = document.getElementById('clearAllDataBtn');
      var title = button.querySelector('.settings-danger-copy strong');
      var hint = button.querySelector('.settings-danger-copy small');
      var chevron = button.querySelector('.settings-danger-chevron');
      var spinner = button.querySelector('.ios-btn-spinner');
      if (busy) {
        button.dataset.idleTitle = title.textContent;
        button.dataset.idleHint = hint.textContent;
        title.textContent = '清空中…';
        hint.textContent = '正在保存恢复快照并清空，请勿关闭页面';
        if (!spinner) {
          spinner = document.createElement('span');
          spinner.className = 'ios-btn-spinner';
          spinner.setAttribute('aria-hidden', 'true');
          chevron.after(spinner);
        }
        chevron.classList.add('hidden-view');
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
      } else {
        if (button.dataset.idleTitle) title.textContent = button.dataset.idleTitle;
        if (button.dataset.idleHint) hint.textContent = button.dataset.idleHint;
        if (spinner) spinner.remove();
        chevron.classList.remove('hidden-view');
        button.disabled = false;
        button.removeAttribute('aria-busy');
      }
    }

    document.getElementById('clearAllDataBtn').addEventListener('click', function () {
      var confirmation = Storage.captureConfirmation();
      UI.openConfirm('清空全部本地数据？',
        '将清空库存、每日记录、流水，以及猫咪档案、体重和就医记录；提醒天数、币种、每日喂食量等偏好设置会保留。' +
        '清空前会自动保留一份本地恢复快照，可在设置页撤销；也建议先导出完整备份。', '确认清空', function () {
        if (!Storage.confirmationStillCurrent(confirmation)) {
          UI.showToast('数据已变化，请重新确认清空。');
          return;
        }
        setClearAllBusy(true);
        Storage.savePreRestoreSnapshot(function (ok, snapshot, error) {
          if (!ok || !Storage.canMutate()) {
            setClearAllBusy(false);
            UI.showToast(error || '恢复快照未能保存，已取消清空。');
            return;
          }
          st.items = [];
          st.logs = [];
          st.stockHistory = [];
          // Cat profiles and their weight and medical records are local data too; the snapshot keeps them for undo.
          st.cats = [];
          st.weightRecords = [];
          st.medicalRecords = [];
          // Backup records describe the cleared data, so they go too (the undo snapshot restores them).
          // Preferences such as warning days, currency and daily feed amounts are kept.
          st.settings.lastBackupDate = '';
          st.settings.lastCompleteBackupAt = '';
          st.settings.lastJsonExportAt = '';
          st.settings.lastLightweightBackupAt = '';
          st.settings.unsavedChangesCount = 0;
          UI.pendingBackupExport = null;
          // Silent: an empty data set is not a change waiting for a backup; this flow reports its own result.
          Storage.saveToStorage(true, function (saved) {
            setClearAllBusy(false);
            UI.renderAll();
            // A failed save puts storage into session protection, which shows its own warning and keeps this draft.
            if (saved) UI.showToast('本地数据已清空（如需找回可在设置页点撤销上次操作）');
          }, { requireComplete: true, recoveryPoint: snapshot });
          UI.renderAll();
        });
      });
    });

    document.getElementById('confirmCancelBtn').addEventListener('click', UI.chooseConfirmAlternative);
    document.getElementById('confirmModalBackdrop').addEventListener('click', function (ev) {
      if (ev.target === document.getElementById('confirmModalBackdrop')) UI.closeConfirm();
    });
    document.getElementById('confirmStockQuantity').addEventListener('change', UI.syncRedemptionPortion);
    document.getElementById('confirmExtraCheckbox').addEventListener('change', UI.syncRedemptionPortion);
    document.getElementById('confirmOkBtn').addEventListener('click', UI.consumePendingConfirm);
    function syncOpeningPicker(root) {
      var item = st.items.find(function (entry) { return entry.id === root.dataset.itemId; });
      var result = UI.syncOpenDatePicker(root, item);
      if (root.id === 'flavorOpenDatePicker') {
        document.getElementById('confirmFlavorOpenBtn').disabled = Boolean(result.error) ||
          !document.querySelector('#flavorOpenOptions input[name="menuOpenFlavor"]:checked');
      }
    }
    [document.getElementById('confirmOpenDateWrap'), document.getElementById('flavorOpenDatePicker')].forEach(function (root) {
      var dateInput = root.querySelector('[data-open-date-input]');
      dateInput.addEventListener('change', function () { syncOpeningPicker(root); });
      // The whole field row opens the native picker, not only the date text.
      root.querySelector('.open-date-field').addEventListener('click', function (ev) {
        if (ev.target === dateInput || typeof dateInput.showPicker !== 'function') return;
        try { dateInput.showPicker(); } catch (error) { dateInput.focus(); }
      });
      root.querySelector('.open-date-presets').addEventListener('click', function (ev) {
        var button = ev.target.closest('[data-open-date-offset]');
        if (!button) return;
        root.querySelector('[data-open-date-input]').value = Utils.shiftDaysFromToday(Number(button.dataset.openDateOffset));
        syncOpeningPicker(root);
      });
    });
    document.getElementById('flavorOpenOptions').addEventListener('change', function () {
      syncOpeningPicker(document.getElementById('flavorOpenDatePicker'));
    });
    document.getElementById('closeFlavorOpenModalBtn').addEventListener('click', UI.closeFlavorOpenModal);
    UI.bindSheetSwipeClose(document.querySelector('.flavor-open-sheet'), UI.closeFlavorOpenModal);
    // 确认弹窗下拉关闭等于取消，和点弹窗外面一样
    UI.bindSheetSwipeClose(document.querySelector('#confirmModalBackdrop .modal-sheet'), UI.closeConfirm);
    document.getElementById('flavorOpenModalBackdrop').addEventListener('click', function (ev) {
      if (ev.target === this) UI.closeFlavorOpenModal();
    });
    document.getElementById('confirmFlavorOpenBtn').addEventListener('click', function () {
      var modal = document.getElementById('flavorOpenModalBackdrop');
      var item = st.items.find(function (entry) { return entry.id === modal.dataset.itemId; });
      var choice = document.querySelector('#flavorOpenOptions input[name="menuOpenFlavor"]:checked');
      var flavor = item && choice ? Domain.findFlavor(item, choice.value) : null;
      if (!item || !flavor) return;
      var result = UI.syncOpenDatePicker(document.getElementById('flavorOpenDatePicker'), item);
      if (result.error) return;
      if (recordFlavorOpened(item, flavor, result.date)) UI.closeFlavorOpenModal();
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

  function refreshToday() {
    var today = Utils.getLocalTodayStr();
    var expiryToday = Utils.getLocalTodayStr();
    if (today === lastActiveDayStr && expiryToday === lastExpiryDayStr) return false;
    var changedDay = today !== lastActiveDayStr;
    lastActiveDayStr = today;
    lastExpiryDayStr = expiryToday;
    if (changedDay && followToday) {
      selectLogDate(today);
      UI.syncDailyWeek(today, true);
    }
    UI.renderAll();
    return true;
  }

  var historyHintTimer;
  function showPantryHistoryHint() {
    var hint = document.getElementById('pantryHistoryHint');
    hint.classList.add('is-visible');
    window.clearTimeout(historyHintTimer);
    historyHintTimer = window.setTimeout(function () { hint.classList.remove('is-visible'); }, 2500);
  }

  App.init = function () {
    if (releaseAppInitialized) return;
    releaseAppInitialized = true;
    var st = MP.state;
    UI.syncStaticBrandIcons();
    UI.renderNursingProjectChoices();
    document.querySelectorAll('[data-category-icon]').forEach(function (node) {
      node.innerHTML = Utils.getCategoryIcon(node.dataset.categoryIcon, 20);
    });
    // Static「开封」icons follow MP.ICON_OPEN.
    document.querySelectorAll('[data-icon-open] use').forEach(function (node) {
      node.setAttribute('href', '#ui-' + MP.ICON_OPEN);
    });
    UI.initModalAccessibility();
    if (MP.CatProfileUI) MP.CatProfileUI.bindEvents();
    App.bindEvents();
    Utils.watchPhotoViews();
    UI.refreshPhotoViews = function () { UI.renderAll(); };
    Storage.loadFromStorage(function () {
      UI.renderAll();
      // Unpublished restore staging left by a closed page holds a full copy of photos and attachments.
      if (Storage.sweepOrphanRestoreJobs) Storage.sweepOrphanRestoreJobs().then(function (removed) {
        if (removed) UI.renderSettingsView();
      }).catch(function () { /* The Settings notice still offers a manual clear. */ });
      if (Storage.canMutate() && !st.settings.pantryHistoryHintSeen && st.activeTab === 'pantry') {
        showPantryHistoryHint();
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
        if (!refreshToday()) UI.renderAll();
      }
    });
    window.setInterval(function () {
      if (!document.hidden) refreshToday();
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
