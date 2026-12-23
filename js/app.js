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

  App.copyTextSummary = copyTextSummary;
  App.exportCsv = exportCsv;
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

  App.selectLogDate = selectLogDate;
  function selectLogDate(date) {
    MP.state.selectedLogDate = date;
    followToday = date === Utils.getLocalTodayStr();
  }

  App.clearPantryFilters = clearPantryFilters;
  function clearPantryFilters() {
    var st = MP.state;
    st.statusFilter = 'in_stock';
    st.pantryHealthFilter = '';
    st.catFilter = 'all';
    st.snackCanFilter = false;
    st.brandFilter = 'all';
    st.searchQuery = '';
    st.pantryPage = 1;
  }

  App.deleteFeedingLog = handleDeleteFeedingLog;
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

    // 2. Samples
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

    // 3. 库存页的显示偏好（筛选、排序和卡片在 src/legacy/pantry.tsx）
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

    App.selectPantryDisplay = function (display) {
      st.pantryDisplayMode = display;
      st.pantryPageSize = viewPref(st.pantryDisplayMode === 'compact' ? 'compactPantryPageSize' : 'pantryPageSize');
      st.pantryPage = 1;
      if (Storage.canMutate()) saveViewPref('pantryDisplayMode', st.pantryDisplayMode);
      UI.renderPantry();
      UI.showToast((st.pantryDisplayMode === 'compact' ? '已切换为「极简清单」视图' : '已切换为「详细卡片」视图') +
        (!Storage.canMutate() ? '（仅本次）' : ''), '', 'bottom');
    };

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
    bindListPageButtons('pantryPaginationBar', 'pantryList', 'pantryPage', function () { UI.renderPantry(); });
    document.getElementById('pageSizeSelect').addEventListener('change', function () {
      st.pantryPageSize = Number(this.value) || 5;
      saveViewPref(st.pantryDisplayMode === 'compact' ? 'compactPantryPageSize' : 'pantryPageSize', st.pantryPageSize);
      st.pantryPage = 1;
      UI.renderPantry();
    });

    // 4. 商品上的操作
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
    /** 卡片、菜单、左滑按钮和编辑页共用；先收起菜单、关掉弹窗由库存页自己处理。 */
    App.itemAction = function (action, id) {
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
    };
    // 5. Daily Feeding Log Controls & Quick Feed
    document.getElementById('closeFeedModalBtn').addEventListener('click', UI.requestCloseFeedModal);
    document.getElementById('feedModalBackdrop').addEventListener('click', function (ev) {
      if (ev.target === document.getElementById('feedModalBackdrop')) UI.requestCloseFeedModal();
    });
    document.getElementById('feedDateInput').addEventListener('change', UI.syncFeedDateText);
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
      UI.syncFeedDateText();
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

    // 7. 分析页和设置页跳到其他页面的链接（data-forecast-action）、丢弃过期库存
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
          UI.renderPantry();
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

    App.discardExpired = function (id, flavorId, opened) {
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
    };
    bindListPageButtons('tierPaginationBar', 'palTierCardsList', 'tierPage', function () { Stats.renderStatsView(); });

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

    // 9. Photo Lightbox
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
    document.getElementById('quickBackupNowBtn').addEventListener('click', function () {
      UI.switchTab('settings');
    });
    document.getElementById('dismissBackupBannerBtn').addEventListener('click', function () {
      UI.snoozeBackupBanner();
      document.getElementById('unbackedBanner').classList.add('hidden-view');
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

    // 设置页选好备份文件后调用；done 在读完文件后调用。
    App.importBackupFile = function (file, done) {
      if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
        showRestoreProgress('read');
        Storage.validateAndParseArchive(file).then(function (check) {
          hideRestoreProgress();
          if (!Storage.canMutate()) {
            if (check.restoreJobId) Storage.discardRestoreJob(check.restoreJobId).catch(function () {});
            done();
            return;
          }
          showBackupRestoreConfirmation(check, file.name);
          done();
        }).catch(function (error) {
          hideRestoreProgress();
          UI.showToast('ZIP 备份读取失败：' + (error && error.message || '未知错误'));
          done();
        });
        return;
      }
      if (file.size > 64 * 1024 * 1024) {
        UI.showToast('JSON 文件超过 64 MiB 读取预算；请使用完整 ZIP 备份。');
        done();
        return;
      }
      var reader = new FileReader();
      reader.onload = function (loadEv) {
        if (!Storage.canMutate()) { done(); return; }
        var check = Storage.validateAndParseBackup(String(loadEv.target.result || ''));
        showBackupRestoreConfirmation(check, file.name);
        done();
      };
      reader.onerror = function () {
        UI.showToast('读取备份文件失败');
        done();
      };
      reader.readAsText(file, 'UTF-8');
    };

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
    UI.mountPantryView();
    UI.mountStockForm();
    UI.mountDailyView();
    UI.mountStatsView();
    UI.mountSettingsView();
    MP.CatProfileUI.mount();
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
