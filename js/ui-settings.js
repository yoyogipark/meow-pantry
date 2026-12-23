/* 设置页还没迁移的部分：备份大小估算、就医冲突选择、存储诊断。页面本身在 src/ui/settings/ */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var UI = MP.UI = MP.UI || {};
  var lastStorageDiagnostic = '';
  var backupEstimateCacheKey = '';
  var backupEstimateCacheBytes = null;
  var backupEstimateFailureKey = '';
  var backupEstimateInFlightKey = '';
  var backupEstimateInFlight = null;
  var backupEstimateRenderRequest = 0;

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

  UI.estimateBackupSize = function (preview, writable, onSize) {
    var request = ++backupEstimateRenderRequest;
    if (preview || !writable) return;
    var st = MP.state;

    // The settings view re-renders often; serialize the whole backup only when this cheap key changes.
    var key = backupEstimateKey(st);
    function show(bytes) {
      if (request !== backupEstimateRenderRequest || backupEstimateKey(MP.state) !== key) return;
      onSize(bytes);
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
  };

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
        }, {confirmTone: 'accent', onCancel: cancel, onAlternative: cancel});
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
      document.querySelector('#confirmModalBackdrop .confirm-heading').after(content);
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

  UI.logStorageDiagnostics = function (preview, writable) {
    var health = MP.state.storageHealth;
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
  };

  /*
   * Home-page backup banner (design spec §5). Shown only when the risk is real:
   * never backed up after 5+ saves, last backup older than 7 days with new saves,
   * or 30+ saves waiting. 「稍后」 snoozes it for 3 days on this device.
   */
  var BACKUP_BANNER_SNOOZE_KEY = 'meow-pantry:backup-banner-snooze-until';
  var BACKUP_BANNER_SNOOZE_DAYS = 3;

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
})(typeof window !== 'undefined' ? window : globalThis);
