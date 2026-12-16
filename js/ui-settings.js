/* Meow Pantry settings, backup reminder, and storage health renderer */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var UI = MP.UI = MP.UI || {};
  var medicalStatusRequest = 0;
  var lastStorageDiagnostic = '';
  var backupEstimateCacheKey = '';
  var backupEstimateCacheBytes = null;
  var backupEstimateFailureKey = '';
  var backupEstimateInFlightKey = '';
  var backupEstimateInFlight = null;
  var backupEstimateRenderRequest = 0;

  function formatSnapshotTime(value) {
    var raw = String(value || '');
    var dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (dateOnly) return dateOnly[1] + '/' + dateOnly[2] + '/' + dateOnly[3];
    var match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(raw);
    if (match) return match[1] + '/' + match[2] + '/' + match[3] + ' ' + match[4] + ':' + match[5];
    var date = new Date(raw.replace(' ', 'T'));
    if (!Number.isFinite(date.getTime())) return '';
    var formatted = Utils.getNowDateTimeStr(date);
    return formatted.replace(/-/g, '/');
  }

  function collectBackupAttachmentIds(value, ids, visited) {
    if (!value || typeof value !== 'object' || visited.has(value)) return;
    visited.add(value);
    if (Array.isArray(value)) {
      value.forEach(function (entry) { collectBackupAttachmentIds(entry, ids, visited); });
      return;
    }
    if (Object.prototype.hasOwnProperty.call(value, 'attachmentIds')) {
      if (!Array.isArray(value.attachmentIds)) throw new Error('附件引用无法核对。');
      value.attachmentIds.forEach(function (id) {
        if (typeof id !== 'string' || !id) throw new Error('附件引用无法核对。');
        ids.add(id);
      });
    }
    Object.keys(value).forEach(function (key) {
      if (key !== 'attachmentIds') collectBackupAttachmentIds(value[key], ids, visited);
    });
  }

  function buildBackupEstimateInput(st) {
    var settings = JSON.parse(JSON.stringify(st.settings || {}));
    var avatar = settings.profileAvatar || '';
    settings.schemaVersion = MP.BACKUP_SCHEMA_VERSION;
    delete settings.lastJsonExportAt;
    delete settings.lsSlimMode;
    delete settings.profileAvatar;
    if (avatar) settings.profileAvatarFile = 'files/photos/profile-avatar.bin';

    var sourceItems = st.items || [];
    var photoPaths = new Map();
    var photoSources = [];
    var photoFiles = [];
    var sequence = 0;
    var items = JSON.parse(JSON.stringify(sourceItems)).map(function (item, itemIndex) {
      MP.getItemImages(sourceItems[itemIndex]).forEach(function (source, index) {
        var path = photoPaths.get(source);
        if (!path) {
          path = 'files/photos/photo_' + String(++sequence).padStart(6, '0') + '.bin';
          photoPaths.set(source, path);
          photoSources.push(source);
        }
        photoFiles.push({itemId: item.id, index: index, path: path});
      });
      delete item.images;
      delete item.photoIds;
      delete item.imageData;
      delete item.image;
      return item;
    });

    var medicalRecords = JSON.parse(JSON.stringify(st.medicalRecords || []));
    medicalRecords.forEach(function (record) { delete record._mpUnrestoredAttachments; });
    var backup = {
      app: '喵喵粮仓',
      version: MP.BACKUP_VERSION,
      schemaVersion: MP.BACKUP_SCHEMA_VERSION,
      exportedAt: '2000-01-01T00:00:00.000Z',
      settings: settings,
      items: items,
      logs: JSON.parse(JSON.stringify(st.logs || [])),
      stockHistory: JSON.parse(JSON.stringify(st.stockHistory || [])),
      cats: JSON.parse(JSON.stringify(st.cats || [])),
      weightRecords: JSON.parse(JSON.stringify(st.weightRecords || [])),
      medicalRecords: medicalRecords,
      photoFiles: photoFiles,
      backupType: 'complete-zip',
      backupFormatVersion: 2
    };
    var attachmentIds = new Set();
    collectBackupAttachmentIds(backup, attachmentIds, new Set());
    if (avatar) photoSources.push(avatar);
    return {
      stateText: JSON.stringify(backup),
      photoSources: photoSources,
      avatarSource: avatar,
      attachmentIds: Array.from(attachmentIds)
    };
  }

  function estimatePhotoBytes(source) {
    if (source.indexOf(MP.PHOTO_REF_PREFIX) === 0) {
      return MP.Storage.readPhoto(source.slice(MP.PHOTO_REF_PREFIX.length)).then(function (blob) {
        if (!blob || !Number.isSafeInteger(blob.size) || blob.size < 0) throw new Error('照片大小无法核对。');
        return blob.size;
      });
    }
    var match = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=\s]+)$/i.exec(source);
    if (!match) return Promise.reject(new Error('照片格式无法估算。'));
    return Promise.resolve(global.atob(match[1]).length);
  }

  function estimateBackupBytes(input) {
    // photoSources already ends with the avatar (buildBackupEstimateInput), so it is counted once here.
    var assets = input.photoSources.map(estimatePhotoBytes);
    input.attachmentIds.forEach(function (id) {
      // Size only: reading metadata avoids re-hashing every attachment each time the estimate refreshes.
      assets.push(MP.Storage.attachments.readMeta(id).then(function (row) {
        if (!row || !Number.isSafeInteger(row.byteSize) || row.byteSize < 0) {
          throw new Error('附件大小无法核对。');
        }
        return row.byteSize;
      }));
    });
    return Promise.all(assets).then(function (sizes) {
      var fileCount = sizes.length + 1;
      return new global.Blob([input.stateText]).size +
        sizes.reduce(function (total, size) { return total + size; }, 0) +
        fileCount * 128 + 22;
    });
  }

  // Every save moves the data stamp (commit and revision); the counts and photo references also catch in-memory
  // changes that have not been saved yet. Inline Base64 photos are keyed by prefix and length, not copied whole.
  function backupEstimateKey(st) {
    function sourceKey(source) {
      return source.length > 96 ? source.slice(0, 48) + '#' + source.length : source;
    }
    var photos = [];
    (st.items || []).forEach(function (item) {
      MP.getItemImages(item).forEach(function (source) { photos.push(sourceKey(source)); });
    });
    return [
      MP.Storage.dataStamp(),
      (st.items || []).length, (st.logs || []).length, (st.stockHistory || []).length,
      (st.cats || []).length, (st.weightRecords || []).length, (st.medicalRecords || []).length,
      sourceKey(st.settings && st.settings.profileAvatar || ''),
      photos.join(',')
    ].join('|');
  }

  function renderBackupFileEstimate(st, preview, writable) {
    var estimate = document.getElementById('backupFileEstimate');
    if (!estimate) return;
    var request = ++backupEstimateRenderRequest;
    estimate.classList.add('hidden-view');
    if (preview || !writable) return;

    // The settings view re-renders often; serialize the whole backup only when this cheap key changes.
    var key = backupEstimateKey(st);
    function show(bytes) {
      if (request !== backupEstimateRenderRequest || backupEstimateKey(MP.state) !== key) return;
      var megabytes = bytes / (1024 * 1024);
      estimate.textContent = megabytes < 1
        ? '备份文件约 ' + Math.round(bytes / 1024) + ' KB'
        : '备份文件约 ' + megabytes.toFixed(1) + ' MB';
      estimate.classList.remove('hidden-view');
    }
    if (backupEstimateCacheKey === key && backupEstimateCacheBytes !== null) {
      show(backupEstimateCacheBytes);
      return;
    }
    if (backupEstimateFailureKey === key) return;
    var pending = backupEstimateInFlightKey === key ? backupEstimateInFlight : null;
    if (!pending) {
      var input;
      try { input = buildBackupEstimateInput(st); }
      catch (error) {
        backupEstimateFailureKey = key;
        if (global.console && typeof global.console.warn === 'function') {
          global.console.warn('[Meow Pantry] backup size estimate unavailable', error);
        }
        return;
      }
      backupEstimateInFlightKey = key;
      backupEstimateInFlight = estimateBackupBytes(input);
      pending = backupEstimateInFlight;
    }
    pending.then(function (bytes) {
      backupEstimateCacheKey = key;
      backupEstimateCacheBytes = bytes;
      backupEstimateFailureKey = '';
      show(bytes);
    }).catch(function (error) {
      backupEstimateFailureKey = key;
      if (global.console && typeof global.console.warn === 'function') {
        global.console.warn('[Meow Pantry] backup size estimate unavailable', error);
      }
    }).finally(function () {
      if (backupEstimateInFlightKey === key) {
        backupEstimateInFlightKey = '';
        backupEstimateInFlight = null;
      }
    });
  }

  // Restore entry used by the restore sheet (app.js). A smart merge first asks the user to pick a version for
  // every medical record that differs, then applies with those explicit choices; Storage.applyBackupData itself
  // never opens any UI.
  UI.applyBackupWithMedicalChoices = function (validated, merge, done, confirmation) {
    function applyBackupData() {
      return MP.Storage.applyBackupData.apply(MP.Storage, arguments);
    }
    if (!merge) return applyBackupData(validated, merge, done, confirmation);
    var inspection = MP.Storage.inspectMedicalMerge(validated, confirmation);
    if (inspection.error) {
      if (typeof done === 'function') done(false, inspection.error);
      return;
    }
    if (!inspection.conflicts.length) {
      return applyBackupData(validated, merge, done, confirmation);
    }
    var choices = [];
    var index = 0;
    var content;
    function removeContent() {
      if (content) content.remove();
      content = null;
    }
    function cancel() {
      removeContent();
      if (typeof done === 'function') done(false, '');
    }
    function next() {
      if (!MP.Storage.confirmationStillCurrent(confirmation)) {
        if (typeof done === 'function') done(false, '本地数据已变化，请重新选择并确认备份。');
        return;
      }
      if (index === inspection.conflicts.length) {
        applyBackupData(validated, true, done, confirmation, {
          token: inspection.token, choices: choices
        });
        return;
      }
      var conflict = inspection.conflicts[index];
      UI.openConfirm('就医记录冲突（' + (index + 1) + '/' + inspection.conflicts.length + '）',
        '同一记录的本地和备份内容不同。请核对两版后明确选择；取消不会更改业务数据。', '确认选择',
        function () {
          var selected = content.querySelector('input:checked');
          if (!selected) return;
          choices.push({id: conflict.id, choice: selected.value});
          removeContent();
          index++;
          next();
        }, {onCancel: cancel, onAlternative: cancel});
      content = document.createElement('section');
      content.setAttribute('aria-label', '就医记录两版比较');
      content.className = 'merge-compare';
      var localAttachmentDetails;
      var choiceRadios = [];
      ['local', 'incoming'].forEach(function (side) {
        var label = document.createElement('label');
        label.className = 'merge-compare-option';
        var radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'medicalMergeChoice';
        radio.value = side;
        radio.disabled = Boolean(conflict.incomingAttachments);
        choiceRadios.push(radio);
        radio.addEventListener('change', function () {
          document.getElementById('confirmOkBtn').disabled = false;
        });
        var heading = document.createElement('strong');
        heading.textContent = side === 'local' ? ' 选择本地版本' : ' 选择备份版本';
        var value = document.createElement('pre');
        value.className = 'merge-compare-json';
        value.textContent = JSON.stringify(conflict[side], null, 2);
        label.append(radio, heading, value);
        if (conflict.incomingAttachments) {
          var attachments = document.createElement('pre');
          attachments.className = 'merge-compare-json merge-compare-json--flush';
          if (side === 'incoming') {
            attachments.textContent = 'ZIP 附件清单（冲突时引用 ID 可能重分配）：\n' +
              JSON.stringify(conflict.incomingAttachments, null, 2);
          } else {
            attachments.textContent = '正在核验本地附件……';
            localAttachmentDetails = attachments;
          }
          label.appendChild(attachments);
        }
        content.appendChild(label);
      });
      var message = document.getElementById('confirmMessage');
      message.parentNode.insertBefore(content, message.nextSibling);
      document.getElementById('confirmOkBtn').disabled = true;
      if (conflict.incomingAttachments) {
        Promise.all((conflict.local.attachmentIds || []).map(function (id) {
          return MP.Storage.attachments.read(id).then(function (row) {
            return {id: id, fileName: row.fileName, mimeType: row.mimeType,
              byteSize: row.byteSize, sha256: row.sha256};
          }, function (error) {
            return {id: id, error: error && error.code === 'not-found' ? '附件缺失' : '附件损坏或无法核验'};
          });
        })).then(function (rows) {
          localAttachmentDetails.textContent = '本地附件核验结果：\n' + JSON.stringify(rows, null, 2);
          choiceRadios.forEach(function (radio) { radio.disabled = false; });
        });
      }
      global.setTimeout(function () { document.getElementById('confirmCancelBtn').focus(); }, 0);
    }
    next();
  };

  function logEnvironmentDiagnostics(preview, health, writable) {
    var diagnostic = {
      secureContext: global.isSecureContext === true,
      webCryptoSha256: Boolean(global.crypto && global.crypto.subtle &&
        typeof global.crypto.subtle.digest === 'function'),
      indexedDB: Boolean(global.indexedDB) && Boolean(health.idbAvailable),
      webLocks: Boolean(global.navigator && global.navigator.locks &&
        typeof global.navigator.locks.request === 'function'),
      authorityReadStatus: health.authorityReadStatus || 'not-available',
      writable: Boolean(writable),
      preview: Boolean(preview)
    };
    var signature = JSON.stringify(diagnostic);
    if (signature === lastStorageDiagnostic) return;
    lastStorageDiagnostic = signature;
    if (global.console && typeof global.console.info === 'function') {
      global.console.info('[Meow Pantry] storage diagnostics', diagnostic);
    }
  }

  /*
   * Home-page backup banner (design spec §5). Shown only when the risk is real:
   * never backed up after 5+ saves, last backup older than 7 days with new saves,
   * or 30+ saves waiting. 「稍后」 snoozes it for 3 days on this device.
   */
  var BACKUP_BANNER_SNOOZE_KEY = 'meow-pantry:backup-banner-snooze-until';
  var BACKUP_BANNER_SNOOZE_DAYS = 3;

  function backupBannerMessage(pending, neverBackedUp, ageDays) {
    if (!(pending > 0)) return '';
    if (neverBackedUp) return pending >= 5 ? '还没有备份过，已有 ' + Utils.formatNumber(pending) + ' 次保存' : '';
    if (ageDays !== null && ageDays > 7) return '已 ' + Utils.formatNumber(ageDays) + ' 天没有备份';
    if (pending >= 30) return '有 ' + Utils.formatNumber(pending) + ' 次保存还没备份';
    return '';
  }

  UI.isBackupBannerSnoozed = function () {
    try {
      return Number(global.localStorage.getItem(BACKUP_BANNER_SNOOZE_KEY)) > Date.now();
    } catch (error) {
      return false;
    }
  };

  UI.snoozeBackupBanner = function () {
    try {
      global.localStorage.setItem(BACKUP_BANNER_SNOOZE_KEY, String(Date.now() + BACKUP_BANNER_SNOOZE_DAYS * 86400000));
    } catch (error) { /* private mode: the banner simply stays hidden for this page */ }
  };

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
        undoTimeTxt.textContent = formatSnapshotTime(st.storageHealth.preRestoreSnapshotTime);
      }
    }

    var unsaved = Number(st.settings.unsavedChangesCount) || 0;
    var lastBk = st.settings.lastBackupDate || '';
    var badgeCount = Math.max(0, Math.floor(unsaved));
    var pendingMedicalCheck = !preview && (st.medicalRecords || []).some(function (row) {
      return Array.isArray(row._mpUnrestoredAttachments) && row._mpUnrestoredAttachments.length;
    });
    var needBackup = !preview && (badgeCount > 0 || pendingMedicalCheck);
    var backupDates = [st.settings.lastCompleteBackupAt, st.settings.lastJsonExportAt]
      .map(function (value) { return new Date(value || NaN); })
      .filter(function (date) { return Number.isFinite(date.getTime()); })
      .sort(function (a, b) { return b.getTime() - a.getTime(); });
    var latestBackup = backupDates[0] || null;
    var backupDate = latestBackup ? formatSnapshotTime(Utils.getNowDateTimeStr(latestBackup)) : '';
    var legacyBackupDate = /^\d{4}-\d{2}-\d{2}$/.test(lastBk) ? lastBk.replace(/-/g, '/') : '';
    var latestBackupLabel = backupDate || legacyBackupDate;
    var backupTimeLabel = latestBackupLabel ? '上次 ' + latestBackupLabel : '尚未备份';
    var writable = MP.Storage.canMutate();
    var statusCard = document.getElementById('backupStatusCard');
    var statusTitle = document.getElementById('backupStatusTitle');
    var statusTime = document.getElementById('backupStatusTime');
    var statusIssue = document.getElementById('backupStatusIssue');
    var latestStatus = document.getElementById('backupLatestStatus');
    var latestStatusText = document.getElementById('backupLatestStatusText');
    var latestStatusTime = document.getElementById('backupLatestStatusTime');
    var zipBackupBtn = document.getElementById('settingsZipBackupBtn');
    var writeWarning = document.getElementById('storageWriteWarning');
    var visibleWriteWarning = writeWarning && !writeWarning.classList.contains('hidden-view') &&
      !writeWarning.classList.contains('storage-write-warning--transient')
      ? writeWarning.textContent.trim() : '';
    var issueText = preview
      ? '数据无法完整核对，当前已启用只读保护。'
      : !writable ? '当前为只读保护，无法安全写入本机数据。'
        : pendingMedicalCheck ? '正在核验就医照片；若照片缺失，请从完整 ZIP 备份恢复。'
          : visibleWriteWarning;
    var backupIsCurrent = !needBackup && !preview && writable;
    var showLatest = backupIsCurrent && Boolean(latestBackupLabel) && !issueText;
    if (latestStatus) latestStatus.classList.toggle('hidden-view', !showLatest);
    if (latestStatusText) latestStatusText.textContent = showLatest ? '已备份' : '';
    if (latestStatusTime) latestStatusTime.textContent = showLatest ? latestBackupLabel : '';
    if (zipBackupBtn) zipBackupBtn.classList.toggle('is-quiet', showLatest);
    var backupStamp = latestBackup || (legacyBackupDate ? new Date(lastBk + 'T00:00:00') : null);
    var backupAgeDays = backupStamp && Number.isFinite(backupStamp.getTime())
      ? Math.floor((Date.now() - backupStamp.getTime()) / 86400000) : null;
    var neverBackedUp = !preview && !pendingMedicalCheck && !latestBackupLabel;
    var staleBackup = !preview && !pendingMedicalCheck && badgeCount > 0 && backupAgeDays !== null && backupAgeDays > 7;
    if (statusCard) {
      statusCard.classList.toggle('needs-backup', needBackup);
      statusCard.classList.toggle('is-warning', !showLatest);
      statusCard.classList.toggle('is-ready', false);
      statusCard.classList.toggle('is-stale', neverBackedUp || staleBackup);
      statusCard.classList.toggle('hidden-view', showLatest);
    }
    if (statusTitle) statusTitle.textContent = preview ? '数据状态无法核对'
      : badgeCount ? Utils.formatNumber(badgeCount) + ' 次保存待备份'
        : pendingMedicalCheck ? '就医照片待恢复'
          : latestBackupLabel ? '备份已是最新' : '暂无待备份保存';
    if (neverBackedUp && !showLatest) {
      if (statusTitle) statusTitle.textContent = '还没有备份过';
      backupTimeLabel = '请先备份一次';
    } else if (staleBackup && !showLatest) {
      if (statusTitle) statusTitle.textContent = '已 ' + backupAgeDays + ' 天未备份';
      backupTimeLabel = Utils.formatNumber(badgeCount) + ' 次保存未备份';
    }
    if (statusTime) {
      statusTime.textContent = backupTimeLabel;
      statusTime.title = latestBackupLabel
        ? (backupDate ? '上次备份时间：' + backupDate : '上次备份日期：' + legacyBackupDate) : '';
    }
    if (statusIssue) {
      statusIssue.textContent = issueText;
      statusIssue.classList.toggle('hidden-view', !issueText);
    }
    renderBackupFileEstimate(st, Boolean(preview), writable);
    if (pendingMedicalCheck && typeof MP.Storage.getUnrestoredMedicalAttachments === 'function') {
      var medicalRequest = ++medicalStatusRequest;
      var confirmation = MP.Storage.captureConfirmation();
      MP.Storage.getUnrestoredMedicalAttachments().then(function (missing) {
        if (medicalRequest !== medicalStatusRequest || !MP.Storage.confirmationStillCurrent(confirmation)) return;
        if (statusIssue) {
          statusIssue.textContent = missing.length
            ? missing.length + ' 张就医照片未恢复。请导入包含照片的完整 ZIP。'
            : !writable ? '当前为只读保护，无法安全写入本机数据。' : visibleWriteWarning;
          statusIssue.classList.toggle('hidden-view', !statusIssue.textContent);
        }
        if (!missing.length && statusTitle) {
          statusTitle.textContent = badgeCount ? Utils.formatNumber(badgeCount) + ' 次保存待备份'
            : latestBackupLabel ? '备份已是最新' : '暂无待备份保存';
          if (!badgeCount && latestBackupLabel && writable && !preview && !visibleWriteWarning) {
            if (statusCard) {
              statusCard.classList.remove('needs-backup');
              statusCard.classList.add('hidden-view');
            }
            if (latestStatusText) latestStatusText.textContent = '已备份';
            if (latestStatusTime) latestStatusTime.textContent = latestBackupLabel;
            if (zipBackupBtn) zipBackupBtn.classList.add('is-quiet');
            if (latestStatus) latestStatus.classList.remove('hidden-view');
          }
          if (!badgeCount && dotEl) dotEl.classList.add('hidden-view');
        }
      }).catch(function () {
        if (medicalRequest === medicalStatusRequest && MP.Storage.confirmationStillCurrent(confirmation) && statusIssue) {
          statusIssue.textContent = '无法核验就医照片完整性，建议先从完整 ZIP 备份恢复。';
          statusIssue.classList.remove('hidden-view');
        }
      });
    } else medicalStatusRequest++;

    var pendingExport = UI.pendingBackupExport;
    if (pendingExport && !MP.Storage.backupExportTokenCurrent(pendingExport.token)) {
      // Data changed after the export: that file no longer matches, so it cannot be confirmed any more.
      pendingExport = UI.pendingBackupExport = null;
    }
    var pendingNotice = document.getElementById('pendingBackupNotice');
    var pendingText = document.getElementById('pendingBackupText');
    if (pendingNotice && pendingText) {
      var showPending = Boolean(pendingExport) && writable && !preview;
      pendingNotice.classList.toggle('hidden-view', !showPending);
      pendingText.textContent = showPending
        ? formatSnapshotTime(Utils.getNowDateTimeStr(new Date(pendingExport.token.generatedAt))) +
          ' 生成的 ' + pendingExport.name + '。确认文件已保存到电脑或云盘后再点确认。'
        : '';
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

    if (needBackup || neverBackedUp) {
      if (dotEl) {
        dotEl.textContent = '';
        dotEl.setAttribute('aria-label', '有尚未备份的本地更改');
        dotEl.title = '有尚未备份的本地更改';
        dotEl.classList.remove('hidden-view');
      }
      if (topBanner) {
        var bannerText = backupBannerMessage(badgeCount, neverBackedUp, backupAgeDays);
        var showBanner = Boolean(bannerText) && !preview && writable && !UI.isBackupBannerSnoozed();
        topBanner.classList.toggle('hidden-view', !showBanner);
        if (topBannerTxt) topBannerTxt.textContent = showBanner ? bannerText : '';
      }
    } else {
      if (dotEl) dotEl.classList.add('hidden-view');
      if (topBanner) topBanner.classList.add('hidden-view');
    }

    var health = st.storageHealth;
    logEnvironmentDiagnostics(preview, health, writable);
  };
})(typeof window !== 'undefined' ? window : globalThis);
