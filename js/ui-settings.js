/* Meow Pantry settings, backup reminder, and storage health renderer */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var UI = MP.UI = MP.UI || {};
  var backupUsageRequest = 0;

  function sizeLabel(bytes) {
    return bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
  }

  UI.renderSettingsView = function () {
    var preview = MP.Storage.getPreviewSources();
    var forecastSettings = MP.state.settings.dailyFeedGrams;
    document.querySelectorAll('[data-daily-feed]').forEach(function (input) {
      var savedGrams = forecastSettings[input.dataset.dailyFeed] ?? 0;
      if (input !== document.activeElement && input.value !== String(savedGrams)) input.value = savedGrams;
      input.nextElementSibling.textContent = preview && preview.settings === '无法核对' ? '无法核对' : savedGrams;
    });
    var missing = preview && preview.mixed ? [] : MP.Forecast.compute(MP.state.items, [], {}, Utils.getTodayStr(), Utils.getLocalTodayStr()).can.missing;
    var weightAlert = document.getElementById('settingsWeightAlert');
    weightAlert.innerHTML = MP.Stats.missingWeightNotice(missing, true);
    weightAlert.classList.toggle('hidden-view', !missing.length);
    var st = MP.state;
    if (preview) {
      document.getElementById('backupPhotoSize').textContent = '数据无法完整核对，无法估算完整备份。';
    } else {
      var estimate = MP.Storage.estimateBackup();
      document.getElementById('backupPhotoSize').textContent = '照片（含归档）：' + estimate.count + ' 张，约 ' +
        sizeLabel(estimate.photoBytes) + '\n预计 JSON 备份：约 ' +
        sizeLabel(estimate.backupBytes);
      var usageRequest = ++backupUsageRequest;
      MP.Storage.getStorageUsage().then(function (usage) {
        if (usageRequest !== backupUsageRequest || !global.document) return;
        var details = global.document.getElementById('backupUsageDetails');
        if (!details) return;
        var quotaText = usage.browserUsageEstimate === null || usage.browserQuotaEstimate === null
          ? '浏览器容量估算不可用'
          : '浏览器估算已用 ' + sizeLabel(usage.browserUsageEstimate) + ' / ' + sizeLabel(usage.browserQuotaEstimate);
        details.textContent =
          '业务数据（序列化估算）：' + sizeLabel(usage.businessBytesEstimate) +
          '；照片（精确）：' + sizeLabel(usage.photoBytes) +
          '；附件（精确）：' + sizeLabel(usage.attachmentBytes) +
          '；可清理的未发布暂存：' + sizeLabel(usage.pendingCleanupBytes) + '（不会自动删除）' +
          '；' + quotaText;
      }).catch(function (error) {
        if (usageRequest !== backupUsageRequest || !global.document) return;
        var details = global.document.getElementById('backupUsageDetails');
        if (details) details.textContent = '存储统计失败：' + (error && error.message || '未知错误');
      });
    }
    var btns = document.querySelectorAll('#warnDaysGroup [data-warn-days]');
    for (var i = 0; i < btns.length; i++) {
      var d = parseInt(btns[i].getAttribute('data-warn-days'), 10);
      btns[i].setAttribute('aria-pressed', (!preview || preview.settings !== '无法核对') && d === st.settings.warnDays);
    }
    var curBtns = document.querySelectorAll('#defaultCurrencyGroup [data-def-currency]');
    for (var j = 0; j < curBtns.length; j++) {
      var ck = curBtns[j].getAttribute('data-def-currency');
      var isCurrencySelected = (!preview || preview.settings !== '无法核对') && ck === (st.settings.defaultCurrency || 'CNY');
      curBtns[j].setAttribute('aria-pressed', isCurrencySelected);
    }

    var undoWrap = document.getElementById('undoOverwriteWrap');
    var undoTimeTxt = document.getElementById('undoSnapshotTimeText');
    if (undoWrap) {
      undoWrap.classList.toggle('hidden-view', !st.storageHealth.hasPreRestoreSnapshot);
      if (undoTimeTxt && st.storageHealth.preRestoreSnapshotTime) {
        undoTimeTxt.textContent = st.storageHealth.preRestoreSnapshotTime;
      }
    }

    var unsaved = Number(st.settings.unsavedChangesCount) || 0;
    var lastBk = st.settings.lastBackupDate || '';
    var lastExport = new Date(st.settings.lastJsonExportAt || NaN);
    var badgeCount = Math.max(0, Math.floor(unsaved));
    var needBackup = !preview && badgeCount > 0;
    var confirmedComplete = new Date(st.settings.lastCompleteBackupAt || '');
    var hasConfirmedComplete = Number.isFinite(confirmedComplete.getTime());
    var backupDate = Number.isFinite(confirmedComplete.getTime())
      ? Utils.formatDateObj(confirmedComplete)
      : Number.isFinite(lastExport.getTime()) ? Utils.formatDateObj(lastExport) : lastBk;
    var backupTime = Number.isFinite(confirmedComplete.getTime())
      ? Utils.getNowDateTimeStr(confirmedComplete).slice(11, 16)
      : Number.isFinite(lastExport.getTime()) ? Utils.getNowDateTimeStr(lastExport).slice(11, 16) : '';
    var statusCard = document.getElementById('backupStatusCard');
    if (statusCard) {
      statusCard.classList.toggle('needs-backup', needBackup);
      document.getElementById('backupStatusTitle').textContent = preview ? '备份状态无法核对' : needBackup
        ? Utils.formatNumber(badgeCount) + '次保存未备份'
        : hasConfirmedComplete ? '已确认保存完整备份'
          : backupDate ? '存在历史备份记录' : '尚无已确认保存的完整备份';
      var timeLabel = document.getElementById('backupStatusTime');
      timeLabel.textContent = preview ? '数据可能不完整' : backupDate
        ? (Number.isFinite(confirmedComplete.getTime()) ? '最近完整备份确认：' : '历史完整备份日期：') +
          Utils.formatListDate(backupDate, backupDate).replace(/-/g, '/') + (backupTime ? ' ' + backupTime : '')
        : '尚未确认保存完整备份';
      timeLabel.title = backupDate ? '上次备份时间：' + backupDate + (backupTime ? ' ' + backupTime : '（时间未记录）') : '';
      var lightTime = new Date(st.settings.lastLightweightBackupAt || '');
      document.getElementById('backupLightStatusTime').textContent = Number.isFinite(lightTime.getTime())
        ? '最近轻量备份确认：' + Utils.getNowDateTimeStr(lightTime)
        : '尚未确认保存轻量备份';
    }

    MP.Storage.getPreparedRestoreJobs().then(function (jobs) {
      if (!global.document) return;
      var notice = global.document.getElementById('restoreJobsNotice');
      var text = global.document.getElementById('restoreJobsText');
      if (!notice || !text) return;
      notice.classList.toggle('hidden-view', !jobs.length);
      var ready = jobs.filter(function (job) { return job.state === 'ready'; }).length;
      var validating = jobs.length - ready;
      text.textContent = jobs.length
        ? jobs.length + ' 个未发布恢复任务仍在暂存（' + ready + ' 个已校验、' + validating +
          ' 个未完成）；当前权威数据未改变，可清除暂存后重新选择备份文件。'
        : '';
    }).catch(function (error) {
      if (!global.document) return;
      var notice = global.document.getElementById('restoreJobsNotice');
      var text = global.document.getElementById('restoreJobsText');
      if (!notice || !text) return;
      notice.classList.remove('hidden-view');
      text.textContent = '恢复任务状态读取失败：' + (error && error.message || '未知错误');
    });

    var dotEl = document.getElementById('backupNoticeDot');
    var topBanner = document.getElementById('unbackedBanner');
    var topBannerTxt = document.getElementById('unbackedBannerText');

    if (needBackup) {
      if (dotEl) {
        dotEl.textContent = '';
        dotEl.setAttribute('aria-label', '有尚未备份的本地更改');
        dotEl.title = '有尚未备份的本地更改';
        dotEl.classList.remove('hidden-view');
      }
      if (topBanner) {
        if (badgeCount >= 5 && st.backupBannerDismissedCount !== badgeCount) {
          topBanner.classList.remove('hidden-view');
          if (topBannerTxt) {
            topBannerTxt.textContent = Utils.formatNumber(badgeCount) + ' 次本地保存尚未备份';
          }
        } else {
          topBanner.classList.add('hidden-view');
        }
      }
    } else {
      if (dotEl) dotEl.classList.add('hidden-view');
      if (topBanner) topBanner.classList.add('hidden-view');
    }

    var health = st.storageHealth;
    var storageStatus = document.getElementById('storageStatusText');
    var dualEngineHealthy = health.idbAvailable && health.lsAvailable;
    storageStatus.classList.toggle('is-healthy', dualEngineHealthy && !preview);
    storageStatus.textContent = preview ? '本地存储 · 只读保护' : dualEngineHealthy
      ? '本地存储 · 主库及精简副本正常'
      : health.lsAvailable ? '本地存储 · LocalStorage'
        : health.idbAvailable ? '本地存储 · IndexedDB' : '本地存储 · 仅当前会话';
  };
})(typeof window !== 'undefined' ? window : globalThis);
