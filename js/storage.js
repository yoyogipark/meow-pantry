/* Meow Pantry Dual Storage Engine (Singleton IndexedDB + LocalStorage + Timestamp Sync + Validated Backup/Restore) */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var Storage = MP.Storage = {};
  var MAX_BACKUP_STATE_BYTES = 64 * 1024 * 1024;
  var PHOTO_DECODE_CONCURRENCY = 4;

  var dbInstance = null;
  var dbOpeningCallbacks = null;
  var photoReadOnly = false;
  var loading = true;
  var trustedMemory = false;
  var memoryRevision = 0;
  var fullRevision = 0;
  var indexedFullRevision = 0;
  var referenceMirrorPresent = false;
  var referenceMirrorMissing = false;
  var storageWarningTimer = null;
  var mirrorDiagnostic = {
    status: 'not-attempted',
    reason: 'not-attempted',
    detail: '',
    scope: '',
    stage: '',
    webLocksAvailable: null,
    exceptionName: '',
    exceptionCode: null,
    stateMirrorWritten: false,
    mirrorBytes: null,
    snapshotBytes: null,
    capturedAt: 0
  };
  var committedCommitId = null;
  var committedFingerprint = null;
  var legacyLocalFingerprint = null;
  var legacySplitFingerprint = null;
  var slimRevision = 0;
  var saveOutcome = '';
  var sessionProtected = false;
  var retrying = false;
  var savesInFlight = 0;
  var fullCommitPending = false;
  var pendingRestore = false;
  var recoveryRequiresConfirmation = false;
  var lastFullContent = null;
  var diskBaseline = {};
  var storageChannel = null;

  function rememberSource(name, report) {
    diskBaseline[name] = report.status === 'complete' ? {
      revision: report.records[1].value.lastSavedAt,
      content: stableJson(report.records.map(function (record) { return record.value; }))
    } : null;
  }

  function announceCommit() {
    if (storageChannel) {
      try { storageChannel.postMessage('committed'); } catch (error) { /* Advisory only. */ }
    }
  }


  // Every cooperating page uses this lock for both main and snapshot writes.
  // http 地址（局域网预览）没有 Web Locks：至少让本页的写入排队，否则连着保存两次，
  // 后一次会拿着旧的提交记录去核对，被误判成别的页面改过数据。
  var pageWriteBusy = false;
  var pageWriteQueue = [];
  function withPageQueue(run, rejected) {
    function start() {
      var released = false;
      function release() {
        if (released) return;
        released = true;
        pageWriteBusy = false;
        if (pageWriteQueue.length) pageWriteQueue.shift()();
      }
      pageWriteBusy = true;
      try { run(false, release); }
      catch (error) { release(); rejected(); }
    }
    if (!pageWriteBusy) { start(); return; }
    // 最多等 10 秒；切到后台的时间不算，那时前一次写入可能也停着。
    var waited = 0;
    var timer = global.setInterval(function () {
      if ((global.document && global.document.hidden) || ++waited < 10) return;
      global.clearInterval(timer);
      pageWriteQueue.splice(pageWriteQueue.indexOf(next), 1);
      rejected();
    }, 1000);
    function next() {
      global.clearInterval(timer);
      start();
    }
    pageWriteQueue.push(next);
  }

  // 写到一半切到后台或锁屏，iPhone 会中断写入：系统报 UnknownError，或者只是中止、不说原因。
  // 数据没坏，回到前台再写一次就好。中止要写入期间确实离开过页面才算；空间不足、内容不对这些照旧马上报失败。
  var INTERRUPTED_RETRY_DELAYS = [300, 1500];
  var pageAway = false;
  var pageAwayCount = 0;
  if (global.document) {
    global.document.addEventListener('visibilitychange', function () {
      pageAway = global.document.hidden;
      if (pageAway) pageAwayCount++;
    });
  }
  function writeInterrupted(error, awayCount) {
    if (!error) return false;
    return error.name === 'UnknownError' ||
      ((error.aborted || error.name === 'AbortError') && (pageAway || awayCount !== pageAwayCount));
  }
  // 等页面回到前台再继续；一直在后台时最多等 20 秒，不长时间占着写入锁。
  function afterInterruption(delay, run) {
    var started = Date.now();
    global.setTimeout(function check() {
      if (global.document && global.document.hidden && Date.now() - started < 20000) { global.setTimeout(check, 500); return; }
      run();
    }, delay);
  }

  function withWriteLock(run, rejected) {
    var locks = global.navigator && global.navigator.locks;
    if (!locks || typeof locks.request !== 'function') { withPageQueue(run, rejected); return; }
    var started = false;
    var cancelled = false;
    if (typeof global.AbortController !== 'function') { rejected(); return; }
    var controller = new global.AbortController();
    var timer = global.setTimeout(cancel, 10000);
    function cancel() {
      if (started || cancelled) return;
      cancelled = true;
      global.clearTimeout(timer);
      controller.abort();
      rejected();
    }
    try {
      Promise.resolve(locks.request('meow-pantry-storage', { mode: 'exclusive', signal: controller.signal }, function (lock) {
        if (cancelled) return;
        if (!lock) { cancel(); return; }
        started = true;
        global.clearTimeout(timer);
        return new Promise(function (release) {
          try { run(true, release); }
          catch (error) { release(); rejected(); }
        });
      })).catch(cancel);
    } catch (error) { cancel(); }
  }

  function hasWebLocks() {
    return Boolean(global.navigator && global.navigator.locks &&
      typeof global.navigator.locks.request === 'function');
  }

  function utf8ByteLength(value) {
    var text = String(value);
    var bytes = 0;
    for (var index = 0; index < text.length; index++) {
      var code = text.charCodeAt(index);
      if (code < 0x80) bytes++;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xD800 && code <= 0xDBFF &&
          index + 1 < text.length && text.charCodeAt(index + 1) >= 0xDC00 &&
          text.charCodeAt(index + 1) <= 0xDFFF) {
        bytes += 4;
        index++;
      } else bytes += 3;
    }
    return bytes;
  }

  function safeExceptionName(error) {
    var name;
    try { name = error && typeof error.name === 'string' ? error.name : 'Error'; }
    catch (ignored) { return 'Error'; }
    return /^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(name) ? name : 'Error';
  }

  function safeExceptionCode(error) {
    var code;
    try { code = error && Number(error.code); }
    catch (ignored) { return null; }
    return Number.isSafeInteger(code) && code >= 0 ? code : null;
  }

  function mirrorErrorReason(error, stage) {
    var name = safeExceptionName(error);
    var code = safeExceptionCode(error);
    if (stage.indexOf('serialize') !== -1) return 'serialization-error';
    if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
        code === 22 || code === 1014) return 'quota-exceeded';
    if (name === 'SecurityError' || code === 18) return 'security-error';
    return 'other-write-error';
  }

  function recordMirrorDiagnostic(status, reason, options) {
    var details = options || {};
    mirrorDiagnostic = {
      status: status,
      reason: reason,
      detail: details.detail || '',
      scope: details.scope || 'state-mirror',
      stage: details.stage || '',
      webLocksAvailable: hasWebLocks(),
      exceptionName: details.error ? safeExceptionName(details.error) : '',
      exceptionCode: details.error ? safeExceptionCode(details.error) : null,
      stateMirrorWritten: details.stateMirrorWritten === true,
      mirrorBytes: Number.isSafeInteger(details.mirrorBytes) && details.mirrorBytes >= 0
        ? details.mirrorBytes : null,
      snapshotBytes: Number.isSafeInteger(details.snapshotBytes) && details.snapshotBytes >= 0
        ? details.snapshotBytes : null,
      capturedAt: Date.now()
    };
    renderSaveProtection();
  }

  function recordMirrorError(error, scope, stage, options) {
    var details = Object.assign({}, options || {}, {
      scope: scope,
      stage: stage,
      error: error
    });
    recordMirrorDiagnostic('failed', mirrorErrorReason(error, stage), details);
  }

  var webLocksLogged = false;
  // A missing Web Locks API only skips the optional backup copy; the primary IndexedDB write is unaffected.
  // It is a browser capability, not something a user can act on, so it is logged instead of shown.
  function isSilentMirrorReason() {
    return mirrorDiagnostic.reason === 'web-locks-unavailable';
  }

  function recordMirrorLockSkip(scope) {
    var available = hasWebLocks();
    if (!available && !webLocksLogged && global.console && typeof global.console.info === 'function') {
      webLocksLogged = true;
      global.console.info('Web Locks API unavailable: optional backup copy is skipped; primary IndexedDB storage is unaffected.');
    }
    recordMirrorDiagnostic('skipped', available ? 'write-lock-not-held' : 'web-locks-unavailable', {
      scope: scope,
      stage: 'write-lock',
      detail: available ? 'lock-not-held' : 'web-lock-api-unavailable'
    });
  }

  function memoryContent(source) {
    var st = source || MP.state;
    var settings = Object.assign({}, st.settings);
    delete settings.lastSavedAt;
    delete settings.lsSlimMode;
    return JSON.stringify([st.items, st.logs, st.stockHistory, st.cats || [], st.weightRecords || [],
      st.medicalRecords || [], settings]);
  }

  function sourceFingerprint(source) {
    if (!source || !Array.isArray(source.items) || !source.settings ||
        !Array.isArray(source.logs) || !Array.isArray(source.stockHistory)) return null;
    var raw = stableJson([source.items, source.settings, source.logs, source.stockHistory]);
    var hashes = [2166136261, 0x9E3779B9, 0x85EBCA6B, 0xC2B2AE35];
    var multipliers = [16777619, 2246822519, 3266489917, 668265263];
    for (var index = 0; index < raw.length; index++) {
      var code = raw.charCodeAt(index);
      for (var hashIndex = 0; hashIndex < hashes.length; hashIndex++) {
        hashes[hashIndex] = Math.imul(hashes[hashIndex] ^ code, multipliers[hashIndex]) >>> 0;
      }
    }
    return hashes.map(function (hash) { return ('00000000' + hash.toString(16)).slice(-8); }).join('');
  }

  function stripItemPhotos(item) {
    if (MP.getItemImages(item).length) delete item.images;
    delete item.imageData;
    delete item.image;
    return item;
  }

  function photoAliasConflict(row) {
    if (Array.isArray(row.images) && row.images.length === 0) return false;
    var primary = MP.getItemImages(row);
    var aliases = [row.imageData, row.image].filter(function (value) { return value != null && value !== ''; });
    if (Array.isArray(row.images)) {
      if (!primary.length && aliases.length) return true;
    } else if (aliases.length < 2) return false;
    if (!aliases.length) return false;
    function bytes(value) {
      if (typeof value !== 'string') throw new Error('Invalid legacy photo');
      var match = /^data:image\/[a-z0-9.+-]+;base64,([a-z0-9+/=\s]+)$/i.exec(value);
      if (!match) throw new Error('Unknown legacy photo encoding');
      return global.atob(match[1]);
    }
    try {
      return aliases.some(function (alias) {
        return !primary.some(function (src) { return src === alias || bytes(src) === bytes(alias); });
      });
    } catch (error) { return true; }
  }

  function inspectIdentities(rows) {
    var ids = new Set();
    var missing = [];
    var duplicate = false;
    rows.forEach(function (row, index) {
      if (!row || typeof row !== 'object') return;
      var id = typeof row.id === 'string' ? row.id.trim() : '';
      if (!id) missing.push(index);
      else if (ids.has(id)) duplicate = true;
      else ids.add(id);
    });
    return { ids: ids, missing: missing, duplicate: duplicate };
  }

  function isLosslessMedicalJSON(value, active) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (!value || typeof value !== 'object') return false;
    active = active || new Set();
    if (active.has(value)) return false;
    active.add(value);
    var valid;
    if (Array.isArray(value)) {
      valid = Object.keys(value).length === value.length && Array.from(value).every(function (entry) {
        return isLosslessMedicalJSON(entry, active);
      });
    } else {
      valid = Object.prototype.toString.call(value) === '[object Object]' &&
        Reflect.ownKeys(value).length === Object.keys(value).length &&
        Object.keys(value).every(function (key) {
          var descriptor = Object.getOwnPropertyDescriptor(value, key);
          return key !== '__proto__' && descriptor && Object.hasOwn(descriptor, 'value') &&
            isLosslessMedicalJSON(descriptor.value, active);
        });
    }
    active.delete(value);
    return valid;
  }

  function contentProblem(items, logs, history, settings, allowIdless, cats, weightRecords, medicalRecords) {
    cats = cats || [];
    weightRecords = weightRecords || [];
    medicalRecords = medicalRecords || [];
    var groups = [items, logs, history];
    for (var rows of groups) {
      var identities = inspectIdentities(rows);
      if (identities.duplicate || (!allowIdless && identities.missing.length)) return '存在缺失或重复的记录 ID。';
      if (rows.some(function (row) {
        return (row.id != null && (typeof row.id !== 'string' || row.id !== row.id.trim())) ||
          ['name', 'brand', 'unit', 'spec', 'note', 'notes', 'amount', 'deltaText', 'careOther', 'timestamp'].some(function (key) {
            return row[key] != null && typeof row[key] !== 'string';
          }) ||
          (row.category != null && row.category !== '' && !Object.hasOwn(MP.CATEGORIES, row.category)) ||
          ['isSample', 'isOpened', 'reminderDone', 'unstocked'].some(function (key) {
            return row[key] != null && typeof row[key] !== 'boolean';
          });
      })) return '存在无法无损转换的分类、ID 或示例标记。';
    }
    if (items.some(photoAliasConflict)) return '同一商品的旧照片字段包含不同内容，原照片已保留。';
    function invalidNumber(value) {
      return value != null && value !== '' && (typeof value !== 'number' && typeof value !== 'string' ||
        !Number.isFinite(Number(value)) || Number(value) < 0);
    }
    function invalidDate(value) {
      return value != null && value !== '' && !Utils.normalizeDateStr(value);
    }
    if (items.some(function (row) {
      return ['price', 'unit_net_weight_g', 'eatenCount', 'consumedCount', 'lastQuantity', 'discardedCount'].some(function (key) {
        return invalidNumber(row[key]);
      }) || ['prodDate', 'expDate', 'openedDate', 'archivedOpenedDate', 'finishedDate', 'lastEatenDate'].some(function (key) {
        return invalidDate(row[key]);
      }) || (row.currency && !['CNY', 'JPY'].includes(row.currency)) ||
        (row.effectTags != null && (!Array.isArray(row.effectTags) || row.effectTags.some(function (tag) {
          return typeof tag !== 'string' || !tag.trim();
        }))) || (row.quantity != null && row.quantity !== '' &&
        (!Number.isFinite(Number(row.quantity)) || Number(row.quantity) < 0 || typeof row.quantity === 'boolean')) ||
        (row.purchasePackaging && !Domain.validatePackaging(row.purchasePackaging,
          row.unit || MP.CATEGORIES[row.category || 'dry'].defaultUnit)) ||
        (row.flavors && !Domain.validateFlavors(row.flavors, row.purchasePackaging, Number(row.quantity),
          Boolean(row.sourceBatchId) && Number(row.quantity) === 0)) ||
        (row.medicationUsageEvents != null && (row.category !== 'med' ||
          !Domain.validMedicationUsageEvents(row.medicationUsageEvents))) ||
        (row.palatability && !Object.hasOwn(MP.PALATABILITY, row.palatability)) ||
        (row.sourceBatchId != null && typeof row.sourceBatchId !== 'string');
    })) return '存在无法无损转换的批次数据。';
    if (logs.some(function (row) {
      return invalidDate(row.date) || invalidDate(row.nextDueDate) ||
        invalidNumber(row.deductedUnit) || invalidNumber(row.deductedFrac) ||
        (row.itemId != null && typeof row.itemId !== 'string') ||
        (row.medicationUsageMode != null && !['', 'single', 'continuous'].includes(row.medicationUsageMode)) ||
        (row.medicationOutcome != null && row.medicationOutcome !== '' && !Domain.normalizeMedicationOutcome(row.medicationOutcome)) ||
        (row.careProjects != null && (!Array.isArray(row.careProjects) ||
          row.careProjects.some(function (project) { return typeof project !== 'string' || !project.trim(); })));
    })) return '存在无法无损转换的每日记录。';
    if (history.some(function (row) {
      return (row.action && !Object.hasOwn(MP.STOCK_ACTION_META, row.action)) ||
        invalidDate(row.date) || invalidNumber(row.beforeQty) || invalidNumber(row.afterQty) ||
        (row.itemId != null && typeof row.itemId !== 'string');
    })) return '存在无法无损转换的库存流水。';
    var catIdentities = inspectIdentities(cats);
    var weightIdentities = inspectIdentities(weightRecords);
    if (catIdentities.duplicate || catIdentities.missing.length ||
        weightIdentities.duplicate || weightIdentities.missing.length) return '存在缺失或重复的档案或体重记录 ID。';
    var catsById = new Set(cats.map(function (cat) { return cat.id; }));
    var today = Utils.getLocalTodayStr();
    if (cats.some(function (cat) {
      if (!cat || typeof cat !== 'object' || Array.isArray(cat) || typeof cat.name !== 'string' || !cat.name.trim() ||
          (cat.sex != null && cat.sex !== '' && !['female', 'male', 'unknown'].includes(cat.sex)) ||
          (cat.coatColor != null && typeof cat.coatColor !== 'string') ||
          (cat.breed != null && typeof cat.breed !== 'string') ||
          (cat.chipNumber != null && typeof cat.chipNumber !== 'string') ||
          (cat.allergies != null && typeof cat.allergies !== 'string') ||
          (cat.insuranceCompany != null && typeof cat.insuranceCompany !== 'string') ||
          (cat.insuranceContractNumber != null && typeof cat.insuranceContractNumber !== 'string') ||
          (cat.notes != null && typeof cat.notes !== 'string') ||
          (cat.sterilized != null && typeof cat.sterilized !== 'boolean') ||
          (cat.insurancePercent != null && (typeof cat.insurancePercent !== 'number' ||
            !Number.isFinite(cat.insurancePercent) || cat.insurancePercent < 0 || cat.insurancePercent > 100)) ||
          (cat.photoAttachmentId != null && typeof cat.photoAttachmentId !== 'string') ||
          (cat.photoAttachmentId && (!validAttachmentId(cat.photoAttachmentId) ||
            !Array.isArray(cat.attachmentIds) || !cat.attachmentIds.includes(cat.photoAttachmentId))) ||
          (cat.attachmentIds != null && (!Array.isArray(cat.attachmentIds) ||
            cat.attachmentIds.some(function (id) { return !validAttachmentId(id); }))) ||
          ['birthDate', 'arrivalDate', 'sterilizationDate'].some(function (key) {
            return cat[key] != null && cat[key] !== '' && Utils.normalizeDateStr(cat[key]) !== cat[key];
          })) return true;
      return (cat.birthDate && cat.birthDate > today) ||
        (cat.arrivalDate && cat.arrivalDate > today) ||
        (cat.sterilizationDate && (cat.sterilizationDate > today ||
          (cat.birthDate && cat.sterilizationDate < cat.birthDate))) ||
        (cat.birthDate && cat.arrivalDate && cat.arrivalDate < cat.birthDate);
    })) return '存在无效的猫咪档案或日期关系。';
    if (weightRecords.some(function (record) {
      var weight = record && record.weightKg;
      return !record || typeof record !== 'object' || Array.isArray(record) ||
        typeof record.catId !== 'string' || !catsById.has(record.catId) ||
        typeof record.date !== 'string' || Utils.normalizeDateStr(record.date) !== record.date ||
        record.date > today || typeof weight !== 'number' || !Number.isFinite(weight) ||
        weight < 0.1 || weight > 30 || Math.abs(weight * 100 - Math.round(weight * 100)) > 1e-8 ||
        (record.note != null && typeof record.note !== 'string');
    })) return '存在无效的体重记录或孤立的猫咪引用。';
    var medicalIdentities = inspectIdentities(medicalRecords);
    if (medicalIdentities.duplicate || medicalIdentities.missing.length) return '存在缺失或重复的就医记录 ID。';
    var weightsById = new Map(weightRecords.map(function (row) { return [row.id, row]; }));
    if (medicalRecords.some(function (record) {
      if (!record || typeof record !== 'object' || Array.isArray(record) ||
          typeof record.id !== 'string' || record.id !== record.id.trim() ||
          typeof record.catId !== 'string' || !catsById.has(record.catId) ||
          !isLosslessMedicalJSON(record)) return true;
      var linkedWeight = record.weightRecordId && weightsById.get(record.weightRecordId);
      try { medicalOmissionEntries(record); }
      catch (error) { return true; }
      return (record.weightRecordId != null && typeof record.weightRecordId !== 'string') ||
        (record.weightRecordId && (!linkedWeight || linkedWeight.catId !== record.catId)) ||
        (record.attachmentIds != null && (!Array.isArray(record.attachmentIds) ||
          record.attachmentIds.some(function (id) { return !validAttachmentId(id); }) ||
          new Set(record.attachmentIds).size !== record.attachmentIds.length)) ||
        !validMedicalAttachmentGroups(record.attachmentGroups, record.attachmentIds || []) ||
        (Object.hasOwn(record, 'visitType') && !['疾病就诊', '健康体检', '疫苗接种', '绝育手术', '其他手术', '复诊', '牙科护理', '其他'].includes(record.visitType)) ||
        (Object.hasOwn(record, 'recoveryStatus') && !['治疗中', '观察中', '已康复', '不适用'].includes(record.recoveryStatus)) ||
        (Object.hasOwn(record, 'insuranceStatus') && !['', '未申请', '已申请', '审核中', '已到账', '未通过', '已赔付', '部分赔付', '未获赔付', '不适用'].includes(record.insuranceStatus)) ||
        (Object.hasOwn(record, 'currency') && !['JPY', 'CNY'].includes(record.currency)) ||
        (record.reminderDays != null && ![0, 1, 3, 7].includes(record.reminderDays)) ||
        (Object.hasOwn(record, 'reminderCompleted') && typeof record.reminderCompleted !== 'boolean') ||
        ['totalCost', 'paidAmount', 'weightKg', 'insurancePercentSnapshot'].some(function (key) {
          var value = record[key];
          return value != null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
            (key === 'insurancePercentSnapshot' && value > 100));
        }) ||
        ['visitDate', 'claimDate', 'paidDate', 'followUpDate'].some(function (key) {
          return record[key] != null && record[key] !== '' && Utils.normalizeDateStr(record[key]) !== record[key];
        });
    })) return '存在无效的就医记录或孤立的猫咪、体重引用。';
    if (settings && settings.dailyFeedGrams != null && (typeof settings.dailyFeedGrams !== 'object' ||
        Array.isArray(settings.dailyFeedGrams) || ['dry', 'freeze', 'can'].some(function (key) {
          return invalidNumber(settings.dailyFeedGrams[key]);
        }))) return '存在无法无损转换的每日投喂设置。';
    if (settings && ['__proto__', 'constructor', 'prototype'].some(function (key) { return Object.hasOwn(settings, key); })) {
      return '存在无法安全透传的设置字段。';
    }
    if (settings && (settings.warnDays != null && (typeof settings.warnDays !== 'number' ||
        !Number.isFinite(settings.warnDays) || settings.warnDays <= 0) ||
        ['pantryPageSize', 'compactPantryPageSize'].some(function (key) {
          return settings[key] != null && ![5, 10, 20, 50].includes(settings[key]);
        }) || settings.pantryDisplayMode != null && !['card', 'compact'].includes(settings.pantryDisplayMode))) {
      return '存在无法无损转换的显示或提醒设置。';
    }
    if (settings && settings.defaultCurrency && !['CNY', 'JPY'].includes(settings.defaultCurrency)) return '存在未知的币种设置。';
    if (settings && settings.profileTheme != null && !['fridge', 'passport'].includes(settings.profileTheme)) {
      return '存在未知的档案主题设置。';
    }
    return '';
  }

  function photoTransaction(db, mode) {
    return db.transaction([MP.IDB_CONFIG.STORE, MP.IDB_CONFIG.PHOTOS], mode);
  }

  function photoBlob(src) {
    var match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=\s]+)$/i.exec(src);
    if (!match) throw new Error('照片格式无效，无法保存原图。');
    var binary = global.atob(match[2]);
    if (!binary.length) throw new Error('照片内容为空。');
    var bytes = Uint8Array.from(binary, function (character) { return character.charCodeAt(0); });
    return new global.Blob([bytes], { type: match[1] });
  }

  var stagedPhotoRows = new WeakMap();

  function preparePhotos(items, blobs, seen, allowReferenceTokens, allowStagedReuse) {
    return items.map(function (item) {
      if (photoAliasConflict(item)) throw new Error('同一商品的旧照片字段包含不同内容，未覆盖原照片。');
      if (Array.isArray(item.photoIds)) return item;
      var photos = MP.getItemImages(item);
      var staged = allowStagedReuse && stagedPhotoRows.get(item);
      if (staged && staged.photos.length === photos.length &&
          staged.photos.every(function (src, index) { return src === photos[index]; })) {
        staged.blobs.forEach(function (blob, id) { blobs.set(id, blob); });
        return stripItemPhotos(Object.assign({}, item, { photoIds: staged.photoIds }));
      }
      var rowBlobs = new Map();
      var photoIds = photos.map(function (src) {
        if (src.startsWith(MP.PHOTO_REF_PREFIX)) {
          var id = src.slice(MP.PHOTO_REF_PREFIX.length);
          if (!allowReferenceTokens || !MP.isPhotoId(id)) throw new Error('照片引用无效。');
          return id;
        }
        if (seen.has(src)) {
          var sharedId = seen.get(src);
          if (blobs.has(sharedId)) rowBlobs.set(sharedId, blobs.get(sharedId));
          return sharedId;
        }
        var blob = photoBlob(src);
        var newId = newCommitId() + ':' + blob.size;
        blobs.set(newId, blob);
        rowBlobs.set(newId, blob);
        seen.set(src, newId);
        return newId;
      });
      var row = stripItemPhotos(Object.assign({}, item, { photoIds: photoIds }));
      delete row.images;
      if (allowStagedReuse && photos.length) stagedPhotoRows.set(item, { photos: photos, blobs: rowBlobs, photoIds: photoIds });
      return row;
    });
  }

  function photoIds(items) {
    return new Set(items.flatMap(function (item) { return item.photoIds || []; }));
  }

  // Key lookups deliberately avoid cloning the image values into memory.
  function checkPhotoKeys(store, ids, callback) {
    if (!ids.size) { callback(true); return; }
    var remaining = ids.size;
    var complete = true;
    ids.forEach(function (id) {
      var request = store.getKey(id);
      request.onsuccess = function () {
        if (request.result === undefined) complete = false;
        if (--remaining === 0) callback(complete);
      };
    });
  }

  function writePhotos(tx, blobs, items, previousItems, write) {
    var store = tx.objectStore(MP.IDB_CONFIG.PHOTOS);
    var previous = new Map(previousItems.map(function (item) { return [item.id, item.photoIds || []]; }));
    var changed = new Set();
    items.forEach(function (item) {
      var before = previous.get(item.id) || [];
      var after = item.photoIds || [];
      if (before.length !== after.length || before.some(function (id, index) { return id !== after[index]; })) {
        after.forEach(function (id) { changed.add(id); });
      }
    });
    var existingIds = photoIds(previousItems);
    blobs.forEach(function (blob, id) {
      if (!existingIds.has(id)) store.add(blob, id);
    });
    changed.forEach(function (id) {
      if (blobs.has(id) && !existingIds.has(id)) changed.delete(id);
    });
    checkPhotoKeys(store, changed, function (complete) {
      if (!complete) {
        tx.abort();
        return;
      }
      try { write(); } catch (error) { tx.abort(); }
    });
  }

  Storage.readPhoto = function (id) {
    return new Promise(function (resolve, reject) {
      Storage.openIDB(function (db) {
        try {
          if (!db || !MP.isPhotoId(id)) throw new Error('照片仓库无法读取。');
          var tx = db.transaction(MP.IDB_CONFIG.PHOTOS, 'readonly');
          var request = tx.objectStore(MP.IDB_CONFIG.PHOTOS).get(id);
          tx.oncomplete = function () {
            var blob = request.result;
            if (!blob || blob.size !== Number(id.split(':')[1]) ||
                !/^image\//i.test(blob.type) || typeof blob.slice !== 'function') {
              reject(attachmentError('photo-damaged', '照片缺失或内容已损坏。'));
            } else resolve(blob);
          };
          tx.onabort = function () { reject(new Error('照片读取失败。')); };
        } catch (error) { reject(error); }
      });
    });
  };

  function attachmentError(code, message, cause) {
    var error = new Error(message);
    error.code = code;
    if (cause) error.cause = cause;
    return error;
  }

  function validAttachmentId(id) {
    return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  }

  function validMedicalAttachmentGroups(groups, attachmentIds) {
    if (groups === undefined) return true;
    if (!Array.isArray(groups) || !Array.isArray(attachmentIds)) return false;
    var counts = {photo: 0, report: 0, receipt: 0};
    var ids = new Set();
    var bytes = 0;
    for (var entry of groups) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry) ||
          Object.keys(entry).length !== 3 || !Object.hasOwn(counts, entry.kind) ||
          !Array.isArray(entry.attachmentIds) || entry.attachmentIds.length !== 1 ||
          !validAttachmentId(entry.attachmentIds[0]) ||
          !attachmentIds.includes(entry.attachmentIds[0]) || ids.has(entry.attachmentIds[0]) ||
          !Number.isSafeInteger(entry.byteSize) || entry.byteSize <= 0) return false;
      counts[entry.kind]++;
      ids.add(entry.attachmentIds[0]);
      bytes += entry.byteSize;
    }
    return counts.photo <= 20 && counts.report <= 10 && counts.receipt <= 10 && bytes <= 100 * 1024 * 1024;
  }
  Storage.validMedicalAttachmentGroups = validMedicalAttachmentGroups;

  function validAttachmentDigest(sha256) {
    return typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256);
  }

  function attachmentId() {
    var crypto = global.crypto;
    if (!crypto || typeof crypto.getRandomValues !== 'function') {
      throw attachmentError('crypto-unavailable', '无法生成安全的附件 ID。');
    }
    var bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, function (byte) { return byte.toString(16).padStart(2, '0'); }).join('');
  }

  var nativeBlob = global.Blob && global.Blob.prototype;
  var stagedAttachmentRecords = new Map();
  // Restore progress listener (UI progress sheet). Phases: read (verify and stage each file), then photos (re-check
  // staged photos and attachments) and commit (apply). ZIP export reuses it: export-check (photos decode), then
  // export-pack (hash and pack every file).
  var restoreProgressListener = null;
  Storage.setRestoreProgressListener = function (listener) {
    restoreProgressListener = typeof listener === 'function' ? listener : null;
  };
  function reportRestoreProgress(phase, done, total) {
    if (!restoreProgressListener) return;
    try { restoreProgressListener({ phase: phase, done: done, total: total }); }
    catch (error) { /* A progress view must never break the restore. */ }
  }
  var sha256ModulePromise;

  function loadSha256Module() {
    if (!sha256ModulePromise) {
      sha256ModulePromise = typeof global.loadSha256Module === 'function'
        ? global.loadSha256Module() : import('./sha256.mjs');
    }
    return sha256ModulePromise;
  }

  function normalizeAttachmentBlob(input) {
    var blob;
    try {
      var type = Object.getOwnPropertyDescriptor(nativeBlob, 'type').get.call(input);
      // The native slice checks Blob identity across realms and ignores instance overrides.
      blob = nativeBlob.slice.call(input, 0, undefined, type);
    } catch (error) {
      throw attachmentError('invalid-attachment', '附件内容为空或格式无效。', error);
    }
    if (!blob.size) {
      throw attachmentError('invalid-attachment', '附件内容为空或格式无效。');
    }
    return blob;
  }

  async function digestAttachmentBlob(blob) {
    try {
      var module = await loadSha256Module();
      return await module.digestBlobHex(blob, { subtle: global.crypto && global.crypto.subtle || null });
    } catch (error) {
      throw attachmentError('hash-failed', '无法读取附件并计算 SHA-256。', error);
    }
  }

  async function checkAttachment(input, newRecord) {
    if (!input || typeof input !== 'object') {
      throw attachmentError('invalid-attachment', '附件元数据无效。');
    }
    var row = Object.assign({}, input, { blob: normalizeAttachmentBlob(input.blob) });
    if (newRecord && row.byteSize === undefined) row.byteSize = row.blob.size;
    var needsDigest = newRecord && row.sha256 === undefined;
    if (!validAttachmentId(row.id) || typeof row.fileName !== 'string' || !row.fileName.trim() ||
        typeof row.mimeType !== 'string' || !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(row.mimeType) ||
        row.blob.type !== row.mimeType ||
        !Number.isSafeInteger(row.byteSize) || row.byteSize <= 0 || row.blob.size !== row.byteSize ||
        (!needsDigest && !validAttachmentDigest(row.sha256)) ||
        !(row.createdByJobId === null || validAttachmentId(row.createdByJobId))) {
      throw attachmentError('invalid-attachment', '附件元数据与文件内容不符。');
    }
    var digest = await digestAttachmentBlob(row.blob);
    if (needsDigest) row.sha256 = digest;
    else if (row.sha256 !== digest) {
      throw attachmentError('digest-mismatch', '附件 SHA-256 校验失败。');
    }
    return row;
  }

  function verifyAttachment(row) {
    return checkAttachment(row, false);
  }

  function attachmentReference(row) {
    return Object.freeze({
      id: row.id,
      fileName: row.fileName,
      mimeType: row.mimeType,
      byteSize: row.byteSize,
      sha256: row.sha256
    });
  }

  function collectAttachmentIds(source, supplemental) {
    var ids = new Set();
    var visited = new Set();
    function visit(value) {
      if (!value || typeof value !== 'object' || visited.has(value)) return;
      visited.add(value);
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (Object.prototype.hasOwnProperty.call(value, 'attachmentIds')) {
        if (!Array.isArray(value.attachmentIds) ||
            value.attachmentIds.some(function (id) { return !validAttachmentId(id); })) {
          throw attachmentError('invalid-reference', '业务记录中的附件引用无效。');
        }
        value.attachmentIds.forEach(function (id) { ids.add(id); });
      }
      Object.keys(value).forEach(function (key) {
        if (key !== 'attachmentIds') visit(value[key]);
      });
    }
    visit(source);
    visit(supplemental);
    return ids;
  }

  var medicalOmissionField = '_mpUnrestoredAttachments';
  var medicalOmissionPrefix = 'mp2/medical-omission/';

  // Only a validated lightweight import issues these; the committed root binds their digests.
  function medicalOmissionEvidenceText(recordId, attachmentId) {
    return JSON.stringify({kind: 'medical-omission-v1', recordId: recordId, attachmentId: attachmentId});
  }

  function medicalOmissionEntries(record) {
    var entries = record && record[medicalOmissionField];
    if (entries === undefined) return [];
    if (!Array.isArray(entries) || !Array.isArray(record.attachmentIds) ||
        entries.some(function (entry) {
          return !entry || typeof entry !== 'object' || Array.isArray(entry) ||
            Object.keys(entry).length !== 2 || !Object.hasOwn(entry, 'id') ||
            !Object.hasOwn(entry, 'evidence') || !validAttachmentId(entry.id) ||
            !validAttachmentDigest(entry.evidence) || !record.attachmentIds.includes(entry.id);
        }) || new Set(entries.map(function (entry) { return entry.id; })).size !== entries.length) {
      throw attachmentError('invalid-reference', '就医附件未恢复凭据无效。');
    }
    return entries;
  }

  async function readMedicalOmissionEvidence(digest, pending, expectedText) {
    var bytes = pending && pending.get(digest);
    if (!bytes) {
      bytes = await new Promise(function (resolve, reject) {
        Storage.openIDB(function (db) {
          if (!db) { reject(new Error('无法读取就医附件来源凭据。')); return; }
          try {
            var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
            var request = tx.objectStore(MP.IDB_CONFIG.STORE).get(medicalOmissionPrefix + digest);
            tx.oncomplete = function () { resolve(request.result); };
            tx.onabort = function () { reject(tx.error || new Error('就医附件来源读取失败。')); };
          } catch (error) { reject(error); }
        });
      });
    }
    if (Object.prototype.toString.call(bytes) !== '[object Uint8Array]' ||
        Object.prototype.toString.call(bytes.buffer) !== '[object ArrayBuffer]' ||
        bytes.byteOffset !== 0 || bytes.buffer.byteLength !== bytes.byteLength ||
        !bytes.byteLength || bytes.byteLength !== new global.Blob([expectedText]).size) {
      throw attachmentError('invalid-reference', '就医附件来源凭据缺失或无效。');
    }
    var blob = new global.Blob([bytes], {type: 'application/json'});
    if (await digestAttachmentBlob(blob) !== digest) {
      throw attachmentError('digest-mismatch', '就医附件来源凭据校验失败。');
    }
    return {text: await blob.text(), bytes: bytes};
  }

  async function verifyMedicalAttachmentRecord(record, pending, evidenceCache) {
    var entries = medicalOmissionEntries(record);
    for (var entry of entries) {
      var expected = medicalOmissionEvidenceText(record.id, entry.id);
      if (!evidenceCache.has(entry.evidence)) {
        evidenceCache.set(entry.evidence, readMedicalOmissionEvidence(entry.evidence, pending, expected));
      }
      var source = await evidenceCache.get(entry.evidence);
      if (source.text !== expected) {
        throw attachmentError('invalid-reference', '就医附件与轻量备份来源不一致。');
      }
    }
    return new Map(entries.map(function (entry) { return [entry.id, entry.evidence]; }));
  }

  async function resolveProtocol2Attachments(source, supplemental, pendingEvidence) {
    var ids = collectAttachmentIds(Object.assign({}, source, {medicalRecords: []}),
      supplemental && Object.assign({}, supplemental, {medicalRecords: []}));
    var rows = [];
    // One pass per attachment for this commit, shared by profile and medical references.
    var verified = new Map();
    var direct = [];
    ids.forEach(function (id) {
      var staged = stagedAttachmentRecords.get(id);
      if (staged) rows.push(staged);
      else direct.push(id);
    });
    var directResults = await readAttachmentsForCheck(direct, verified);
    direct.forEach(function (id) {
      var result = directResults.get(id);
      if (result.error) throw result.error;
    });
    var evidenceCache = new Map();
    var missingIds = new Set();
    var medicalChecks = [];
    for (var state of [source, supplemental].filter(Boolean)) {
      for (var record of state.medicalRecords || []) {
        var omissions = await verifyMedicalAttachmentRecord(record, pendingEvidence, evidenceCache);
        var sizes = new Map((record.attachmentGroups || []).map(function (entry) {
          return [entry.attachmentIds[0], entry.byteSize];
        }));
        for (var id of record.attachmentIds || []) {
          var staged = stagedAttachmentRecords.get(id);
          if (staged) {
            if (sizes.has(id) && sizes.get(id) !== staged.byteSize) {
              throw attachmentError('invalid-reference', '就医附件大小与记录不一致。');
            }
            if (!rows.includes(staged)) rows.push(staged);
            continue;
          }
          medicalChecks.push({id: id, hasSize: sizes.has(id), size: sizes.get(id), omitted: omissions.has(id)});
        }
      }
    }
    // The state and its recovery snapshot usually reference the same files: each is read (and hashed) once.
    var results = await readAttachmentsForCheck(medicalChecks.map(function (check) { return check.id; }), verified);
    medicalChecks.forEach(function (check) {
      if (applyAttachmentCheck(check, results.get(check.id))) missingIds.add(check.id);
    });
    rows.missingIds = Array.from(missingIds);
    rows.evidenceBytes = new Map();
    for (var entry of evidenceCache) {
      rows.evidenceBytes.set(entry[0], (await entry[1]).bytes);
    }
    return rows;
  }

  // Reads each attachment once (a full SHA-256 check), a few at a time, and records the outcome per ID.
  // `checked` (optional, Map id → byteSize) carries IDs already verified earlier in the same operation.
  var ATTACHMENT_CHECK_CONCURRENCY = 4;
  async function readAttachmentsForCheck(ids, checked) {
    var results = new Map();
    var pending = Array.from(new Set(ids)).filter(function (id) {
      if (checked && checked.has(id)) {
        results.set(id, {byteSize: checked.get(id)});
        return false;
      }
      return true;
    });
    async function worker() {
      while (pending.length) {
        var id = pending.shift();
        try {
          var row = await Storage.attachments.read(id);
          results.set(id, {byteSize: row.byteSize});
          if (checked) checked.set(id, row.byteSize);
        } catch (error) {
          results.set(id, {error: error});
        }
      }
    }
    var workers = [];
    for (var index = 0; index < Math.min(ATTACHMENT_CHECK_CONCURRENCY, pending.length); index++) workers.push(worker());
    await Promise.all(workers);
    return results;
  }

  // Returns true when the attachment is missing but declared omitted by a lightweight backup; throws otherwise.
  function applyAttachmentCheck(check, result) {
    if (result.error) {
      if (!result.error || result.error.code !== 'not-found' || !check.omitted) throw result.error;
      return true;
    }
    if (check.hasSize && check.size !== result.byteSize) {
      throw attachmentError('invalid-reference', '就医附件大小与记录不一致。');
    }
    return false;
  }

  async function verifyMedicalAttachments(records, checked) {
    var evidenceCache = new Map();
    var checks = [];
    for (var record of records || []) {
      var omissions = await verifyMedicalAttachmentRecord(record, null, evidenceCache);
      var sizes = new Map((record.attachmentGroups || []).map(function (entry) {
        return [entry.attachmentIds[0], entry.byteSize];
      }));
      for (var id of record.attachmentIds || []) {
        checks.push({id: id, hasSize: sizes.has(id), size: sizes.get(id), omitted: omissions.has(id)});
      }
    }
    var results = await readAttachmentsForCheck(checks.map(function (check) { return check.id; }), checked);
    checks.forEach(function (check) { applyAttachmentCheck(check, results.get(check.id)); });
  }

  Storage.getUnrestoredMedicalAttachments = async function () {
    var records = global.structuredClone(MP.state.medicalRecords || []);
    var evidenceCache = new Map();
    var missing = [];
    for (var record of records) {
      var omissions = await verifyMedicalAttachmentRecord(record, null, evidenceCache);
      for (var id of omissions.keys()) {
        try { await Storage.attachments.read(id); }
        catch (error) {
          if (!error || error.code !== 'not-found') throw error;
          missing.push({recordId: record.id, title: record.title || '', attachmentId: id});
        }
      }
    }
    return missing;
  };

  async function pendingProtocol2Attachments(rows) {
    var pending = [];
    await Promise.all(rows.map(async function (row) {
      try {
        var existing = await Storage.attachments.read(row.id);
        if (['fileName', 'mimeType', 'byteSize', 'sha256', 'createdByJobId']
          .some(function (key) { return existing[key] !== row[key]; })) {
          throw attachmentError('id-conflict', '附件 ID 已对应其他内容或元数据。');
        }
      } catch (error) {
        if (error && error.code === 'not-found') pending.push(row);
        else throw error;
      }
    }));
    return pending;
  }

  function attachmentTransaction(mode, run) {
    return new Promise(function (resolve, reject) {
      Storage.openIDB(function (db) {
        if (!db) {
          reject(attachmentError('store-unavailable', '附件仓库无法打开。'));
          return;
        }
        var tx;
        var result;
        var failure;
        function rejectTransaction(error) {
          reject(error && error.code === 'id-conflict' ? error :
            attachmentError(error && error.name === 'QuotaExceededError' ? 'quota-exceeded' : 'transaction-failed',
              mode === 'readonly' ? '附件读取失败。' : '附件写入失败。', error));
        }
        function abort(error) {
          failure = error;
          tx.abort();
        }
        try {
          tx = db.transaction(MP.IDB_CONFIG.ATTACHMENTS, mode);
          tx.oncomplete = function () { resolve(result); };
          tx.onabort = function () { rejectTransaction(failure || tx.error); };
          run(tx.objectStore(MP.IDB_CONFIG.ATTACHMENTS), function (value) { result = value; }, abort);
        } catch (error) {
          if (tx) abort(error);
          else rejectTransaction(error);
        }
      });
    });
  }

  // Internal repository. Callers supply a Blob that has already passed file-type validation.
  Storage.attachments = {
    createId: attachmentId,
    sha256: async function (blob) {
      return digestAttachmentBlob(normalizeAttachmentBlob(blob));
    },
    verify: verifyAttachment,
    stage: async function (input) {
      if (!protocol2Writable || !Storage.canMutate()) {
        throw attachmentError('write-protected', '当前业务数据不可写入，附件暂存已拒绝。');
      }
      if (!input || typeof input !== 'object') {
        throw attachmentError('invalid-attachment', '附件元数据无效。');
      }
      var row = await checkAttachment({
        id: input.id === undefined ? attachmentId() : input.id,
        fileName: input.fileName,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        sha256: input.sha256,
        blob: input.blob,
        createdByJobId: input.createdByJobId === undefined ? null : input.createdByJobId
      }, true);
      if (!protocol2Writable || !Storage.canMutate()) {
        throw attachmentError('write-protected', '附件核验期间业务写入权限已失效。');
      }
      var staged = stagedAttachmentRecords.get(row.id);
      if (staged) {
        if (['fileName', 'mimeType', 'byteSize', 'sha256', 'createdByJobId']
          .some(function (key) { return staged[key] !== row[key]; })) {
          throw attachmentError('id-conflict', '附件 ID 已对应其他暂存内容或元数据。');
        }
        return attachmentReference(staged);
      }
      try {
        var existing = await Storage.attachments.read(row.id);
        if (['fileName', 'mimeType', 'byteSize', 'sha256', 'createdByJobId']
          .some(function (key) { return existing[key] !== row[key]; })) {
          throw attachmentError('id-conflict', '附件 ID 已对应其他内容或元数据。');
        }
        return attachmentReference(existing);
      } catch (error) {
        if (!error || error.code !== 'not-found') throw error;
      }
      stagedAttachmentRecords.set(row.id, row);
      return attachmentReference(row);
    },
    discardStage: function (id) {
      if (!validAttachmentId(id)) throw attachmentError('invalid-attachment', '附件 ID 无效。');
      return stagedAttachmentRecords.delete(id);
    },
    add: async function (input) {
      if (!input || typeof input !== 'object') {
        throw attachmentError('invalid-attachment', '附件元数据无效。');
      }
      var row = {
        id: input.id === undefined ? attachmentId() : input.id,
        fileName: input.fileName,
        mimeType: input.mimeType,
        byteSize: input.byteSize,
        sha256: input.sha256,
        blob: input.blob,
        createdByJobId: input.createdByJobId === undefined ? null : input.createdByJobId
      };
      return addVerifiedAttachment(await checkAttachment(row, true));
    },
    read: async function (id) {
      if (!validAttachmentId(id)) throw attachmentError('invalid-attachment', '附件 ID 无效。');
      var row = await attachmentTransaction('readonly', function (store, done) {
        var request = store.get(id);
        request.onsuccess = function () { done(request.result); };
      });
      if (row === undefined) throw attachmentError('not-found', '附件不存在。');
      return verifyAttachment(row);
    },
    // Metadata only (no SHA-256 pass over the content): for size estimates and listings, never for trust.
    readMeta: async function (id) {
      if (!validAttachmentId(id)) throw attachmentError('invalid-attachment', '附件 ID 无效。');
      var row = await attachmentTransaction('readonly', function (store, done) {
        var request = store.get(id);
        request.onsuccess = function () { done(request.result); };
      });
      if (row === undefined) throw attachmentError('not-found', '附件不存在。');
      if (!row.blob || !Number.isSafeInteger(row.byteSize) || row.byteSize <= 0 || row.blob.size !== row.byteSize) {
        throw attachmentError('invalid-attachment', '附件元数据与文件内容不符。');
      }
      return attachmentReference(row);
    },
    findCandidateIds: async function (sha256, byteSize) {
      if (!validAttachmentDigest(sha256) || !Number.isSafeInteger(byteSize) || byteSize <= 0) {
        throw attachmentError('invalid-attachment', '附件摘要或字节大小无效。');
      }
      return attachmentTransaction('readonly', function (store, done) {
        var request = store.index('byDigest').getAllKeys([sha256, byteSize]);
        request.onsuccess = function () { done(request.result); };
      });
    }
  };

  async function addVerifiedAttachment(row) {
    var stored = await attachmentTransaction('readwrite', function (store, done, abort) {
      var lookup = store.get(row.id);
      lookup.onsuccess = function () {
        var existing = lookup.result;
        if (existing === undefined) {
          try { store.add(row); } catch (error) { abort(error); }
          return;
        }
        var same = existing && ['id', 'fileName', 'mimeType', 'byteSize', 'sha256', 'createdByJobId']
          .every(function (key) { return existing[key] === row[key]; });
        if (!same) {
          abort(attachmentError('id-conflict', '附件 ID 已对应其他内容或元数据。'));
          return;
        }
        done(existing);
      };
    });
    return stored === undefined ? row : verifyAttachment(stored);
  }

  async function photoDataUrl(blob) {
    var bytes = new Uint8Array(await blob.arrayBuffer());
    var binary = '';
    for (var offset = 0; offset < bytes.length; offset += 8192) {
      binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 8192));
    }
    return 'data:' + blob.type + ';base64,' + global.btoa(binary);
  }

  async function validatedPhotoData(src) {
    var blob = src.startsWith(MP.PHOTO_REF_PREFIX)
      ? await Storage.readPhoto(src.slice(MP.PHOTO_REF_PREFIX.length)) : photoBlob(src);
    var data = src.startsWith(MP.PHOTO_REF_PREFIX) ? await photoDataUrl(blob) : src;
    await decodePhoto(data);
    return data;
  }

  function decodePhoto(src) {
    var image = new global.Image();
    if (typeof image.decode === 'function') {
      image.src = src;
      return image.decode();
    }
    return new Promise(function (resolve, reject) {
      image.onload = resolve;
      image.onerror = reject;
      image.src = src;
    });
  }

  async function decodePhotoBlob(blob) {
    // Decode straight from the Blob; only an environment without object URLs pays for a Base64 copy.
    if (!global.URL || typeof global.URL.createObjectURL !== 'function') {
      var data = await photoDataUrl(blob);
      try { await decodePhoto(data); }
      catch (error) { throw await Storage.photoDecodeError(blob, error); }
      return;
    }
    var url = global.URL.createObjectURL(blob);
    try { await decodePhoto(url); }
    catch (error) { throw await Storage.photoDecodeError(blob, error); }
    finally { global.URL.revokeObjectURL(url); }
  }

  // 照片打不开时分清原因：内容读得出来，才是图片本身的问题；读不出来的可能只是暂时的。
  Storage.photoDecodeError = async function (blob, error) {
    var readable = false;
    try { readable = (await blob.arrayBuffer()).byteLength === blob.size; }
    catch (readError) { /* 内容没读出来 */ }
    return attachmentError(readable ? 'photo-undecodable' : 'photo-unreadable', (error && error.message) || '照片无法打开。', error);
  };

  // Every referenced photo must exist and decode. Stored photos decode from their Blob (no Base64 copy), a few at
  // a time. `checked` (optional) collects sources already verified during one operation, such as a restore, so
  // the same photo is not decoded again by a later step of that operation.
  function newIntegrityChecks() {
    return {photos: new Set(), attachments: new Map()};
  }

  async function validatePhotos(items, checked) {
    var pending = Array.from(new Set(items.flatMap(MP.getItemImages))).filter(function (src) {
      return !checked || !checked.has(src);
    });
    async function worker() {
      while (pending.length) {
        var src = pending.shift();
        if (src.startsWith(MP.PHOTO_REF_PREFIX)) {
          await decodePhotoBlob(await Storage.readPhoto(src.slice(MP.PHOTO_REF_PREFIX.length)));
        } else {
          photoBlob(src);
          await decodePhoto(src);
        }
        if (checked) checked.add(src);
      }
    }
    var workers = [];
    for (var index = 0; index < Math.min(PHOTO_DECODE_CONCURRENCY, pending.length); index++) workers.push(worker());
    await Promise.all(workers);
  }

  function storedKeys(storeName) {
    return new Promise(function (resolve, reject) {
      try {
        var tx = dbInstance.transaction(storeName, 'readonly');
        var request = tx.objectStore(storeName).getAllKeys();
        tx.oncomplete = function () { resolve(new Set(request.result)); };
        tx.onabort = function () { reject(tx.error || new Error('无法核对照片与附件。')); };
      } catch (error) { reject(error); }
    });
  }

  function storedPhotoSources(items) {
    return Array.from(new Set((items || []).flatMap(MP.getItemImages))).filter(function (src) {
      return src.startsWith(MP.PHOTO_REF_PREFIX);
    });
  }

  // Startup gate: every referenced photo and attachment must exist. Decoding and hashing the contents takes seconds
  // on a phone, so verifyStartupContent does that after the first render. Inline legacy photos are still decoded here.
  async function checkStartupReferences(items, records) {
    var inline = (items || []).filter(function (item) {
      return MP.getItemImages(item).some(function (src) { return !src.startsWith(MP.PHOTO_REF_PREFIX); });
    });
    if (inline.length) await validatePhotos(inline);
    var sources = storedPhotoSources(items);
    if (sources.length) {
      var photoKeys = await storedKeys(MP.IDB_CONFIG.PHOTOS);
      if (sources.some(function (src) { return !photoKeys.has(src.slice(MP.PHOTO_REF_PREFIX.length)); })) {
        throw new Error('照片缺失。');
      }
    }
    var evidenceCache = new Map();
    var attachmentKeys = null;
    for (var record of records || []) {
      var omissions = await verifyMedicalAttachmentRecord(record, null, evidenceCache);
      for (var id of record.attachmentIds || []) {
        if (!attachmentKeys) attachmentKeys = await storedKeys(MP.IDB_CONFIG.ATTACHMENTS);
        if (!attachmentKeys.has(id) && !omissions.has(id)) throw attachmentError('not-found', '附件不存在。');
      }
    }
  }

  var STARTUP_CONTENT_CHECK_DELAY = 1500;
  // 暂时读不出来的文件：约 30 秒内逐次放慢重试。能读出内容却打不开的照片再试两次，缺失或内容不符的再试一次。
  var UNREADABLE_RETRY_DELAYS = [1000, 2000, 4000, 8000, 15000];
  var UNDECODABLE_RETRY_DELAYS = [1000, 3000];
  var DAMAGED_RETRY_DELAYS = [1000];
  var contentCheckRunning = false;
  // 有照片或附件一直读不出来而暂停保存时的状态：{checks, names, busy}；其他时候是 null。
  var photoPause = null;

  // 'damaged'：缺失或内容不符；'undecodable'：内容能读出来，但不是能打开的图片；'unreadable'：这一次没读出来，不代表坏了。
  function readProblem(error) {
    var code = error && error.code;
    if (code === 'photo-undecodable') return 'undecodable';
    return ['photo-damaged', 'not-found', 'digest-mismatch', 'invalid-attachment', 'invalid-reference'].includes(code)
      ? 'damaged' : 'unreadable';
  }

  // 显示照片时用：第 attempt 次（从 0 数）失败后隔多久再读；0 表示不用再试。
  Storage.photoRetryDelay = function (error, attempt) {
    var problem = readProblem(error);
    return (problem === 'unreadable' ? UNREADABLE_RETRY_DELAYS :
      problem === 'undecodable' ? UNDECODABLE_RETRY_DELAYS : [])[attempt] || 0;
  };

  // Resolves once the page is visible and no save or restore is running; false when a newer load replaced this one.
  async function startupCheckMayRun(generation, delay) {
    await new Promise(function (resolve) { global.setTimeout(resolve, delay || 0); });
    while (generation === startupReadGeneration &&
        (loading || savesInFlight || pendingRestore || retrying || (global.document && global.document.hidden))) {
      await new Promise(function (resolve) { global.setTimeout(resolve, 500); });
    }
    return generation === startupReadGeneration && !photoReadOnly;
  }

  function shortNames(names) {
    return names.slice(0, 3).join('、') + (names.length > 3 ? '等 ' + names.length + ' 处' : '');
  }

  function damageMessage(names) {
    return '照片或就医附件已损坏，已暂停写入' + (names.length ? '：' + shortNames(names) : '') + '。请保留原数据。';
  }

  // Every photo and medical record still to be verified, with the name shown to the user.
  function contentFiles(items, records, checks) {
    var files = new Map();
    (items || []).forEach(function (item) {
      storedPhotoSources([item]).forEach(function (src) {
        if (checks.photos.has(src)) return;
        var name = '「' + [item.brand, item.name].filter(Boolean).join(' ') + '」的照片';
        if (files.has(src)) { files.get(src).names.push(name); return; }
        files.set(src, {names: [name], check: async function () {
          await decodePhotoBlob(await Storage.readPhoto(src.slice(MP.PHOTO_REF_PREFIX.length)));
          checks.photos.add(src);
        }});
      });
    });
    (records || []).forEach(function (record) {
      files.set('medical:' + record.id, {
        names: ['就医记录「' + [record.visitDate, record.title].filter(Boolean).join(' ') + '」的附件'],
        check: function () { return verifyMedicalAttachments([record], checks.attachments); }
      });
    });
    return files;
  }

  // Full decode and SHA-256, one file at a time so the page stays responsive. Damage is confirmed on the spot and ends
  // the check; files that cannot be read right now are left for the next round. Resolves to null when mayRun says stop.
  async function inspectContent(getItems, getRecords, checks, mayRun, retryDelays) {
    var waiting = null;
    for (var round = 0; round <= retryDelays.length; round++) {
      if (round && !await mayRun(retryDelays[round - 1])) return null;
      var failed = new Map();
      for (var key of Array.from(contentFiles(getItems(), getRecords(), checks).keys())) {
        if (waiting && !waiting.has(key)) continue;
        var delay = 0;
        for (var attempt = 0; ; attempt++) {
          if (!await mayRun(delay)) return null;
          // An edit or restore may have dropped this file since the list was made.
          var file = contentFiles(getItems(), getRecords(), checks).get(key);
          if (!file) break;
          var problem;
          try { await file.check(); break; }
          catch (error) { problem = readProblem(error); }
          if (problem === 'unreadable') { failed.set(key, file.names); break; }
          delay = (problem === 'undecodable' ? UNDECODABLE_RETRY_DELAYS : DAMAGED_RETRY_DELAYS)[attempt];
          if (!delay) return {status: 'damaged', names: file.names};
        }
      }
      if (!failed.size) return {status: 'intact', names: []};
      waiting = failed;
    }
    return {status: 'unreadable', names: Array.from(new Set(Array.from(waiting.values()).flat()))};
  }

  // Writing stops at once; then every damaged file is found so the notice can say what to look at.
  async function protectDamagedContent(generation, checks) {
    MP.state.storageHealth.authorityReadStatus = 'integrity-error';
    protectData(damageMessage([]));
    renderSaveProtection();
    var names = new Set();
    for (var file of contentFiles(MP.state.items, MP.state.medicalRecords, checks).values()) {
      try { await file.check(); }
      catch (error) { if (readProblem(error) !== 'unreadable') file.names.forEach(function (name) { names.add(name); }); }
    }
    if (generation === startupReadGeneration && names.size) protectData(damageMessage(Array.from(names)));
  }

  function renderPhotoPause() {
    var document = global.document;
    var notice = document && document.getElementById('photoReadNotice');
    if (!notice) return;
    notice.classList.toggle('hidden-view', !photoPause);
    if (!photoPause) return;
    document.getElementById('photoReadNoticeText').textContent =
      shortNames(photoPause.names) + '。已有数据都还在，请先不要清除浏览器数据。';
    var button = document.getElementById('retryPhotoReadBtn');
    button.disabled = photoPause.busy;
    button.textContent = photoPause.busy ? '正在读取…' : '重新读取';
  }

  function clearPhotoPause() {
    if (!photoPause) return;
    photoPause = null;
    renderPhotoPause();
  }

  // 数据本身已经核对过，只是有文件一直读不出来：暂停保存，页面照常显示，等能读出来再继续。
  function pauseForUnreadable(names, checks) {
    showStorageWriteWarning('');
    photoReadOnly = true;
    photoPause = {checks: checks, names: names, busy: false};
    MP.state.storageHealth.authorityReadStatus = 'content-unreadable';
    renderPhotoPause();
    renderSaveProtection();
    if (!MP.UI) return;
    if (MP.state.activeTab === 'settings' && MP.UI.renderSettingsView) MP.UI.renderSettingsView();
    else if (MP.UI.refreshBackupReminders) MP.UI.refreshBackupReminders();
  }

  Storage.isPhotoPaused = function () { return Boolean(photoPause); };

  // 「重新读取」和切回应用时用。done 收到 'intact'（已恢复保存）、'unreadable' 或 'damaged'；没有开始或中途换了数据时不调用。
  Storage.recheckUnreadablePhotos = async function (done) {
    var pause = photoPause;
    if (!pause || pause.busy || loading || retrying || savesInFlight || pendingRestore) return;
    pause.busy = true;
    renderPhotoPause();
    var result = await inspectContent(function () { return MP.state.items; }, function () { return MP.state.medicalRecords; },
      pause.checks, async function (delay) {
        await new Promise(function (resolve) { global.setTimeout(resolve, delay || 0); });
        return photoPause === pause;
      }, UNREADABLE_RETRY_DELAYS.slice(0, 2));
    if (!result || photoPause !== pause) return;
    pause.busy = false;
    if (result.status === 'damaged') {
      protectDamagedContent(startupReadGeneration, pause.checks);
      done('damaged');
      return;
    }
    if (result.status === 'unreadable') pause.names = result.names;
    renderPhotoPause();
    if (result.status === 'unreadable') { done('unreadable'); return; }
    // 暂停期间别的页面可能保存过，所以重新读一遍数据，而不是直接恢复保存。
    Storage.loadFromStorage(function () { done(Storage.canMutate() ? 'intact' : 'unreadable'); }, { retry: true });
  };

  // Second half of the startup check. Damage found here leads to the same read-only protection as damage found before
  // the first render; files that stay unreadable only pause saving.
  async function verifyStartupContent(generation, snapshot) {
    var checks = newIntegrityChecks();
    function mayRun(delay) { return startupCheckMayRun(generation, delay); }

    if (!await mayRun(STARTUP_CONTENT_CHECK_DELAY)) return;
    contentCheckRunning = true;
    var main;
    try {
      main = await inspectContent(function () { return MP.state.items; }, function () { return MP.state.medicalRecords; },
        checks, mayRun, UNREADABLE_RETRY_DELAYS);
      if (!main || !await mayRun()) return;
    } finally { contentCheckRunning = false; }
    if (main.status === 'damaged') { await protectDamagedContent(generation, checks); return; }
    if (main.status === 'unreadable') { pauseForUnreadable(main.names, checks); return; }
    if (!snapshot) return;
    var saved = await inspectContent(function () { return snapshot.items; }, function () { return snapshot.medicalRecords; },
      checks, mayRun, UNREADABLE_RETRY_DELAYS);
    if (!saved || saved.status === 'intact' || !await mayRun()) return;
    // A later save may have replaced this recovery point; only the one that was checked can be reported.
    if (snapshotBaseline !== stableJson(snapshot)) return;
    snapshotUnsafe = true;
    MP.state.storageHealth.hasPreRestoreSnapshot = false;
    MP.state.storageHealth.preRestoreSnapshotTime = '';
    showStorageWriteWarning('快照不可读取或已损坏，恢复及覆盖快照的操作已暂停。');
  }

  function reportPhotoError(message) {
    // 启动检查还在重试时先不提示，由它给出结论。
    if (!message && contentCheckRunning) return;
    showStorageWriteWarning(message || '照片读取或解码失败，原有照片引用已保留。');
  }
  Storage.reportPhotoError = reportPhotoError;

  function legacyMirrorMatches(indexed, local, indexedFingerprint, localFingerprint) {
    if (!indexedFingerprint || !localFingerprint) return false;
    if (local.settings.lsSlimMode !== true) return indexedFingerprint === localFingerprint;
    if (indexed.settings.lsSlimMode === true) return false;
    var projected = Object.assign({}, indexed, {
      items: indexed.items.map(function (item) { return stripItemPhotos(Object.assign({}, item)); }),
      settings: Object.assign({}, indexed.settings, { lsSlimMode: true })
    });
    return sourceFingerprint(projected) === localFingerprint;
  }

  function legacySourcesChanged(indexedFingerprint, sources) {
    var localFingerprint = sources.state.status === 'complete'
      ? sourceFingerprint(sources.state.input.value) : null;
    var splitFingerprint = sources.split.status === 'complete'
      ? sourceFingerprint(sourceFromRecords(sources.split.records)) : null;
    return Boolean(committedCommitId) || indexedFingerprint !== committedFingerprint ||
      localFingerprint !== legacyLocalFingerprint || splitFingerprint !== legacySplitFingerprint ||
      (sources.state.status === 'complete' && typeof sources.state.input.value.commitId === 'string');
  }

  function sourceFromRecords(records) {
    return { items: records[0].value, settings: records[1].value,
      logs: records[2].value, stockHistory: records[3].value };
  }

  // Protocol 1 fixed-key access. Callers own transaction scope, baseline checks and completion.
  var mainKeys = {
    items: MP.STORAGE_KEYS.ITEMS,
    settings: MP.STORAGE_KEYS.SETTINGS,
    logs: MP.STORAGE_KEYS.LOGS,
    stockHistory: MP.STORAGE_KEYS.STOCK_HISTORY
  };
  var mainFields = Object.keys(mainKeys);
  var authorityFloorKey = 'mp2/authority-floor';
  var migrationEvidenceKey = 'mp2/migration/p1-evidence';
  // 每次提交都会淘汰几页旧内容。淘汰满这么久才删，让别的页面有时间读完。
  var pageCleanupKey = 'mp2/page-cleanup';
  var PAGE_CLEANUP_GRACE = 10 * 60 * 1000;
  var PAGE_CLEANUP_BATCH = 500;
  var pageCleanupRunning = false;
  // 没用的商品照片，和手机相册的「最近删除」一样留 30 天。
  var photoCleanupKey = 'mp2/photo-cleanup';
  var PHOTO_CLEANUP_GRACE = 30 * 24 * 60 * 60 * 1000;
  var protocol1Fenced = false;
  var protocol2Writable = false;
  var protocol2MigrationPending = false;
  var protocol2Marker = null;
  var protocol2MarkerText = '';
  var protocol2Evidence = null;
  var protocol2EvidenceText = '';
  var protocol2Data = null;
  var protocol2Authority = null;
  var authorityReadController;
  var authorityReadResult;
  var startupReadGeneration = 0;

  function validPageCleanup(record) {
    return Boolean(record && record.version === 1 && typeof record.commitId === 'string' &&
      Number.isFinite(record.markedAt) && Array.isArray(record.keep) && Array.isArray(record.current));
  }

  // 删掉早就没有提交在用的旧页。只碰 mp2/root/ 和 mp2/segment/，不碰照片、附件和恢复快照。
  // 分批删；每一批都在同一个事务里重新核对当前提交，别的页面（包括旧版本）刚保存过就停手，下次再说。
  Storage.sweepOldPages = function () {
    if (pageCleanupRunning || !protocol2Writable || !dbInstance) return Promise.resolve(0);
    pageCleanupRunning = true;
    var db = dbInstance;
    var ranges = ['mp2/root/', 'mp2/segment/'];
    var removed = 0;

    function batch(index, after) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readwrite');
        var store = tx.objectStore(MP.IDB_CONFIG.STORE);
        var marker = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
        var cleanup = store.get(pageCleanupKey);
        var next = null;
        var deleting = 0;
        cleanup.onsuccess = function () {
          var record = cleanup.result;
          if (!validPageCleanup(record) || (record.swept && record.keep.length === record.current.length)) return;
          var committed = readCommitId(marker.result);
          if (!committed || committed !== record.commitId) return;
          var age = Date.now() - record.markedAt;
          if (age < 0) {
            store.put(Object.assign({}, record, {markedAt: Date.now()}), pageCleanupKey);
            return;
          }
          if (age < PAGE_CLEANUP_GRACE) return;
          if (index === ranges.length) {
            store.put(Object.assign({}, record, {markedAt: Date.now(), swept: true, keep: record.current}), pageCleanupKey);
            return;
          }
          var prefix = ranges[index];
          var keep = new Set(record.keep.map(function (key) { return 'mp2/' + key; }));
          var keys = store.getAllKeys(global.IDBKeyRange.bound(after || prefix, prefix + '\uffff', Boolean(after)), PAGE_CLEANUP_BATCH);
          keys.onsuccess = function () {
            keys.result.forEach(function (key) {
              if (keep.has(key)) return;
              store.delete(key);
              deleting++;
            });
            next = keys.result.length === PAGE_CLEANUP_BATCH ? [index, keys.result[keys.result.length - 1]] : [index + 1, null];
          };
        };
        tx.oncomplete = function () { removed += deleting; resolve(next); };
        tx.onabort = function () { reject(tx.error || new Error('Page cleanup aborted')); };
      });
    }
    function run(position) {
      return batch(position[0], position[1]).then(function (next) { return next ? run(next) : removed; });
    }
    return Promise.resolve([0, null]).then(run).catch(function (error) {
      // 没删成不影响数据，下次保存或打开时再清
      console.warn('[Meow Pantry] 旧数据页没有清理完', error);
      return removed;
    }).then(function (count) {
      pageCleanupRunning = false;
      return count;
    });
  };

  // 删掉没用满 30 天的商品照片；不碰猫咪档案和就医照片（在 attachments 里）。
  // 当前数据、页面里还没存的、恢复快照（含精简副本）里，只要还写着这张照片的 ID 就算在用。
  // 第一次发现没用时记下时间，中途又用上就取消；全部在一个事务里核对和删除，核对不了就不删。
  Storage.sweepUnusedPhotos = function () {
    if (!protocol2Writable || !dbInstance || !protocol2Data || !Storage.canMutate()) return Promise.resolve(0);
    var db = dbInstance;
    var used = new Set();
    function collect(text) {
      for (var match of text.matchAll(/"([0-9a-z-]+:[1-9][0-9]*)"/g)) used.add(match[1]);
    }
    return new Promise(function (resolve, reject) {
      collect(JSON.stringify(protocol2Data));
      collect(JSON.stringify(MP.state.items));
      [MP.STORAGE_KEYS.LOCAL_STATE, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT].forEach(function (key) {
        collect(global.localStorage.getItem(key) || '');
      });
      var markerText = protocol2MarkerText;
      var removed = 0;
      var tx = db.transaction([MP.IDB_CONFIG.STORE, MP.IDB_CONFIG.PHOTOS], 'readwrite');
      var store = tx.objectStore(MP.IDB_CONFIG.STORE);
      var photos = tx.objectStore(MP.IDB_CONFIG.PHOTOS);
      var marker = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
      var snapshot = requestSnapshot(tx, store);
      var cleanup = store.get(photoCleanupKey);
      var keys = photos.getAllKeys();
      keys.onsuccess = function () {
        // 别的页面刚保存过，或者快照读不懂：不知道哪些还在用，这次不动
        if (marker.result !== markerText || !['undefined', 'string'].includes(typeof snapshot.result)) return;
        collect(snapshot.result || '');
        var record = cleanup.result;
        var before = record && record.version === 1 && record.unused && typeof record.unused === 'object' ? record.unused : {};
        var unused = {};
        var now = Date.now();
        keys.result.forEach(function (id) {
          if (!MP.isPhotoId(id) || used.has(id)) return;
          var since = Number.isFinite(before[id]) && before[id] <= now ? before[id] : now;
          if (now - since < PHOTO_CLEANUP_GRACE) { unused[id] = since; return; }
          photos.delete(id);
          removed++;
        });
        if (JSON.stringify(unused) !== JSON.stringify(before)) store.put({version: 1, unused: unused}, photoCleanupKey);
      };
      tx.oncomplete = function () { resolve(removed); };
      tx.onabort = function () { reject(tx.error || new Error('Photo cleanup aborted')); };
    }).catch(function (error) {
      console.warn('[Meow Pantry] 没用的照片没有清理完', error);
      return 0;
    });
  };

  Storage.sweepUnused = function () {
    return Storage.sweepOldPages().then(Storage.sweepUnusedPhotos);
  };

  function readCommitId(markerText) {
    try { return JSON.parse(markerText).commitId; }
    catch (error) { return ''; }
  }

  // 请浏览器不要在空间紧张时清掉数据。不支持或没同意都照常使用。
  Storage.requestPersistence = async function () {
    var manager = global.navigator && global.navigator.storage;
    if (!manager || typeof manager.persist !== 'function') return false;
    try { return (typeof manager.persisted === 'function' && await manager.persisted()) || await manager.persist(); }
    catch (error) { return false; }
  };

  function invalidateAuthorityRead() {
    if (authorityReadController) authorityReadController.abort();
    authorityReadController = null;
    authorityReadResult = null;
  }

  Storage.getVerifiedAuthority = function () {
    return authorityReadResult ? global.structuredClone(authorityReadResult) : null;
  };

  function completeProtocol2Result(result) {
    var authority = result.authority;
    var marker = authority && authority.marker;
    var evidence = authority && authority.evidence;
    var state = result.state;
    return marker && marker.protocolVersion === 2 && marker.schemaVersion === 6 &&
      marker.commitId === result.commitId && marker.rootId === result.rootId && marker.rootDigest === result.rootDigest &&
      /^[a-f0-9]{64}$/.test(marker.markerDigest) && evidence &&
      typeof evidence.firstCommitId === 'string' && evidence.firstCommitId &&
      /^[a-f0-9]{64}$/.test(evidence.digest) && evidence.digest === marker.migrationEvidenceDigest &&
      evidence.record && evidence.record.evidenceDigest === marker.migrationEvidenceDigest &&
      typeof result.authority.markerText === 'string' && typeof result.authority.evidenceText === 'string' &&
      marker.operationalSettings && state && Array.isArray(state.items) && Array.isArray(state.logs) &&
      Array.isArray(state.stockHistory) && state.settings && typeof state.settings === 'object' &&
      !Array.isArray(state.settings) &&
      ((state.cats === undefined && state.weightRecords === undefined) ||
        (Array.isArray(state.cats) && Array.isArray(state.weightRecords))) &&
      (state.medicalRecords === undefined ||
        (Array.isArray(state.medicalRecords) && Array.isArray(state.cats) && Array.isArray(state.weightRecords))) &&
      typeof result.isCurrent === 'function';
  }

  async function loadProtocol2(db, signal) {
    try {
      if (!budgetDependency()) return { status: 'dependency-unavailable' };
      var module = await import('./protocol2-authority.mjs');
      if (signal.aborted || dbInstance !== db) return { status: 'cancelled' };
      if (module.authorityInterfaceVersion !== 1 || typeof module.createAuthorityReader !== 'function' ||
          typeof module.isVerifiedAuthority !== 'function') return { status: 'module-incompatible' };
      var reader = module.createAuthorityReader(db, {
        store: MP.IDB_CONFIG.STORE,
        markerKey: MP.STORAGE_KEYS.IDB_COMMIT,
        subtle: (global.crypto && global.crypto.subtle) || null
      });
      if (!reader || typeof reader.read !== 'function') return { status: 'module-incompatible' };
      var result = await reader.read({ signal: signal });
      if (signal.aborted || dbInstance !== db) return { status: 'cancelled' };
      if (!budgetDependency()) return { status: 'dependency-unavailable' };
      if (!result || !['complete', 'module-incompatible', 'database-error', 'integrity-error',
        'budget-exceeded', 'structure-limit', 'crypto-unavailable', 'baseline-changed', 'cancelled', 'stale',
        'dependency-unavailable',
        'lease-acquire-error', 'lease-invalidated', 'lease-release-error'].includes(result.status)) {
        return { status: 'module-incompatible' };
      }
      if (result.status === 'complete' && (!completeProtocol2Result(result) ||
          !module.isVerifiedAuthority(result))) return { status: 'module-incompatible' };
      return result;
    } catch (error) {
      return { status: signal.aborted ? 'cancelled' : 'database-error' };
    }
  }

      function writeProtocol2Entries(store, entries, finish, abort) {
        var pending = entries.length;
        if (!pending) { finish(); return; }
        entries.forEach(function (entry) {
          var key = 'mp2/' + entry[0];
          var bytes = entry[1];
          var request = store.get(key);
          request.onsuccess = function () {
            var existing = request.result;
            if (existing === undefined) {
              try { store.add(bytes, key); }
              catch (error) { abort(error); return; }
            } else {
              var isByteArray = Object.prototype.toString.call(existing) === '[object Uint8Array]';
              var mismatch = !isByteArray || existing.byteLength !== bytes.byteLength ||
                existing.some(function (byte, index) { return byte !== bytes[index]; });
              if (mismatch) {
                abort(new Error('Immutable protocol 2 key contains different bytes: ' + key));
                return;
              }
            }
            if (--pending === 0) finish();
          };
          request.onerror = function () { abort(request.error || new Error('Could not inspect immutable protocol 2 key')); };
        });
      }

      // keep：从 markedAt 起用过的所有页；current：最新提交用的页。
      // 上一次提交不是由会记账的版本写的（commitId 接不上）就重新开始计时，不会误删它用到的页。
      function nextPageCleanup(record, baseCommitId, publication) {
        var current = publication.rootEntries.map(function (entry) { return entry[0]; });
        var commitId = publication.marker.commitId;
        if (!validPageCleanup(record) || record.commitId !== baseCommitId) {
          return {version: 1, commitId: commitId, markedAt: Date.now(), swept: false, keep: current, current: current};
        }
        return {version: 1, commitId: commitId, markedAt: record.markedAt, swept: record.swept,
          keep: Array.from(new Set(record.keep.concat(current))), current: current};
      }

      function writeProtocol2Attachments(tx, rows, finish, abort) {
        var pending = rows.length;
        if (!pending) { finish(); return; }
        var store;
        try { store = tx.objectStore(MP.IDB_CONFIG.ATTACHMENTS); }
        catch (error) { abort(error); return; }
        rows.forEach(function (row) {
          var lookup;
          try { lookup = store.get(row.id); }
          catch (error) { abort(error); return; }
          lookup.onsuccess = function () {
            if (lookup.result !== undefined) {
              abort(attachmentError('id-conflict', '附件 ID 已被其他提交占用。'));
              return;
            }
            var request;
            try { request = store.add(row); }
            catch (error) { abort(error); return; }
            request.onsuccess = function () {
              if (--pending === 0) finish();
            };
            request.onerror = function () {
              abort(request.error || attachmentError('transaction-failed', '附件写入失败。'));
            };
          };
          lookup.onerror = function () {
            abort(lookup.error || attachmentError('transaction-failed', '附件身份核验失败。'));
          };
        });
      }

      function finalizeRestoreJob(tx, jobId, expectedDigest, commitId, finish, abort) {
        var jobs;
        var parts;
        try {
          jobs = tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS);
          parts = tx.objectStore(MP.IDB_CONFIG.RESTORE_PARTS);
        } catch (error) { abort(error); return; }
        var lookup;
        try { lookup = jobs.get(jobId); }
        catch (error) { abort(error); return; }
        lookup.onsuccess = function () {
          var job = lookup.result;
          if (!job || job.state !== 'ready' || job.planDigest !== expectedDigest) {
            abort(new Error('Restore plan ownership or identity changed'));
            return;
          }
          var range;
          try {
            range = global.IDBKeyRange.bound([jobId, 0], [jobId, Number.MAX_SAFE_INTEGER]);
          } catch (error) { abort(error); return; }
          var cursorRequest;
          try { cursorRequest = parts.openCursor(range); }
          catch (error) { abort(error); return; }
          cursorRequest.onsuccess = function () {
            var cursor = cursorRequest.result;
            if (cursor) {
              try {
                cursor.delete();
                cursor.continue();
              } catch (error) { abort(error); }
              return;
            }
            job.state = 'committed';
            job.completedAt = new Date().toISOString();
            job.commitId = commitId;
            try {
              var update = jobs.put(job);
              update.onerror = function () { abort(update.error || new Error('Restore job receipt write failed')); };
              update.onsuccess = finish;
            } catch (error) { abort(error); }
          };
          cursorRequest.onerror = function () {
            abort(cursorRequest.error || new Error('Restore staging cleanup failed'));
          };
        };
        lookup.onerror = function () { abort(lookup.error || new Error('Restore job lookup failed')); };
      }

      function makeProtocol2Mirror(source, commitId) {
        return {
          items: source.items.map(function (item) {
            var row = Object.assign({}, item);
            delete row.photoIds;
            delete row.images;
            delete row.imageData;
            delete row.image;
            return row;
          }),
          logs: source.logs,
          stockHistory: source.stockHistory,
          cats: source.cats || [],
          weightRecords: source.weightRecords || [],
          medicalRecords: source.medicalRecords || [],
          settings: Object.assign({}, source.settings, {lsSlimMode: true}),
          commitId: commitId
        };
      }

      function protocol2ContentData(source) {
        var settings = Object.fromEntries(Object.entries(source.settings));
        ['lastSavedAt', 'lastBackupDate', 'lastJsonExportAt', 'lastCompleteBackupAt',
          'lastLightweightBackupAt', 'unsavedChangesCount', 'schemaVersion', 'lsSlimMode']
          .forEach(function (key) { delete settings[key]; });
        return {items: source.items, settings: settings, logs: source.logs, stockHistory: source.stockHistory,
          cats: source.cats || [], weightRecords: source.weightRecords || [],
          medicalRecords: source.medicalRecords || []};
      }

      function loadProtocol2Writer() {
        return typeof global.loadProtocol2Writer === 'function'
          ? global.loadProtocol2Writer() : import('./protocol2-writer.mjs');
      }

      function writeProtocol2SourceWithAttachments(source, blobs, previousItems, options, attachmentRows, callback) {
        var modulePromise;
        try { modulePromise = loadProtocol2Writer(); }
        catch (error) { callback(false, 'failed', error); return; }
        modulePromise.then(function (writer) {
          if (!protocol2Writable || writer.protocol2WriterVersion !== 1 ||
              typeof writer.createProtocol2Commit !== 'function') {
            callback(false, 'blocked', new Error('Verified protocol 2 writer is unavailable'));
            return;
          }
          function write(locked, release) {
            pendingProtocol2Attachments(attachmentRows).then(function (rows) {
              writeLocked(locked, release, rows, 0, null);
            }, function (error) {
              release();
              callback(false, 'failed', error);
            });
          }
          // previous：上一次被中断的写入。attempt 从 0 数。
          function writeLocked(locked, release, attachmentRowsToWrite, attempt, previous) {
            // 从已经离开页面时开始写的，也算离开过
            var awayCount = pageAway ? -1 : pageAwayCount;
            var baseMarker = protocol2Marker;
            var baseMarkerText = protocol2MarkerText;
            var baseEvidence = protocol2Evidence;
            var baseEvidenceText = protocol2EvidenceText;
            writer.createProtocol2Commit(source, {marker: baseMarker}, baseEvidence, {
              previousProjection: baseMarker.mirror.expected
            }).then(function (publication) {
              var tx;
              var settled = false;
              var cleanupDue = false;
              var abortReason = null;
              var conflictReason = null;
              function finish(ok, outcome, error) {
                if (settled) return;
                settled = true;
                var delay = !ok && outcome === 'failed' && !(options && options.restoreJobId) && dbInstance &&
                  writeInterrupted(error, awayCount) && INTERRUPTED_RETRY_DELAYS[attempt];
                if (delay) {
                  // 不放开写入锁：后面排队的保存更新，不能让它先写、再被这次的旧内容盖掉
                  afterInterruption(delay, function () {
                    writeLocked(locked, release, attachmentRowsToWrite, attempt + 1, publication);
                  });
                  return;
                }
                release();
                callback(ok, outcome, error, publication);
              }
              function abort(error, conflict) {
                abortReason = abortReason || error;
                if (conflict) conflictReason = conflictReason || error;
                // 中止时其他还没完成的请求也会跟着报错，这里报最初的原因
                try { tx.abort(); }
                catch (abortError) { finish(false, conflictReason ? 'conflict' : 'failed', abortReason || abortError); }
              }
              try {
                var storeNames = [MP.IDB_CONFIG.STORE, MP.IDB_CONFIG.PHOTOS];
                if (attachmentRowsToWrite.length || (attachmentRows.missingIds || []).length) {
                  storeNames.push(MP.IDB_CONFIG.ATTACHMENTS);
                }
                if (options && options.restoreJobId) {
                  storeNames.push(MP.IDB_CONFIG.RESTORE_JOBS, MP.IDB_CONFIG.RESTORE_PARTS);
                }
                tx = dbInstance.transaction(storeNames, 'readwrite');
                var store = tx.objectStore(MP.IDB_CONFIG.STORE);
                var currentMarker = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
                var currentFloor = store.get(authorityFloorKey);
                var currentEvidence = store.get(migrationEvidenceKey);
                var currentRestoreJob = options && options.restoreJobId
                  ? tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS).get(options.restoreJobId) : null;
                var currentSnapshot = options && options.expectedSnapshot
                  ? requestSnapshot(tx, store) : null;
                var missingRequests = (attachmentRows.missingIds || []).map(function (id) {
                  return tx.objectStore(MP.IDB_CONFIG.ATTACHMENTS).getKey(id);
                });
                var evidenceRequests = Array.from(attachmentRows.evidenceBytes || [], function (entry) {
                  return {digest: entry[0], bytes: entry[1], request: store.get(medicalOmissionPrefix + entry[0])};
                });
                var remaining = 3 + (currentRestoreJob ? 1 : 0) + (currentSnapshot ? 1 : 0) +
                  missingRequests.length + evidenceRequests.length;
                var checked = false;
                function check() {
                  if (settled || checked || --remaining) return;
                  checked = true;
                  if (previous && currentFloor.result === 2 && currentMarker.result === previous.markerText) {
                    // 上一次其实写成了，只是没收到结果：按成功处理，不再写一遍
                    publication = previous;
                    return;
                  }
                  if (currentFloor.result !== 2 || currentMarker.result !== baseMarkerText ||
                      currentEvidence.result !== baseEvidenceText) {
                    abort(new Error('Protocol 2 authority changed during write'), true);
                    return;
                  }
                  if (currentRestoreJob && (!currentRestoreJob.result ||
                      currentRestoreJob.result.state !== 'ready' ||
                      currentRestoreJob.result.planDigest !== options.restoreJobDigest)) {
                    abort(new Error('Restore plan changed before atomic publication'), true);
                    return;
                  }
                  if (currentSnapshot && (options.expectedSnapshot.commit !== baseMarker.commitId ||
                      !snapshotStillMatches(currentSnapshot, options.expectedSnapshot.indexed,
                        options.expectedSnapshot.local))) {
                    abort(new Error('Recovery snapshot changed before atomic publication'), true);
                    return;
                  }
                  if (missingRequests.some(function (request) { return request.result !== undefined; }) ||
                      evidenceRequests.some(function (entry) {
                        var actual = entry.request.result;
                        if (actual === undefined) {
                          return !(options && options.medicalOmissionEvidence &&
                            options.medicalOmissionEvidence.has(entry.digest));
                        }
                        return Object.prototype.toString.call(actual) !== '[object Uint8Array]' ||
                          actual.byteLength !== entry.bytes.byteLength ||
                          actual.some(function (byte, index) { return byte !== entry.bytes[index]; });
                      })) {
                    abort(new Error('Medical attachment or omission evidence changed before publication'), true);
                    return;
                  }
                  var evidenceEntries = options && options.medicalOmissionEvidence
                    ? Array.from(options.medicalOmissionEvidence, function (entry) {
                      return ['medical-omission/' + entry[0], entry[1]];
                    }) : [];
                  writeProtocol2Entries(store, publication.rootEntries.concat(evidenceEntries), function () {
                    writeProtocol2Attachments(tx, attachmentRowsToWrite, function () {
                      try {
                        var allPhotos = source.items.concat(options && options.snapshot ? options.snapshot.items : []);
                        if (options && options.snapshotBlobs) {
                          options.snapshotBlobs.forEach(function (blob, id) { blobs.set(id, blob); });
                        }
                        writePhotos(tx, blobs, allPhotos, previousItems || [], function () {
                          if (options && options.snapshot) writeSnapshot(tx, JSON.stringify(options.snapshot));
                          function publish() {
                            var cleanup = store.get(pageCleanupKey);
                            cleanup.onsuccess = function () {
                              try {
                                var record = nextPageCleanup(cleanup.result, baseMarker.commitId, publication);
                                cleanupDue = Date.now() - record.markedAt >= PAGE_CLEANUP_GRACE;
                                store.put(record, pageCleanupKey);
                                store.put(publication.markerText, MP.STORAGE_KEYS.IDB_COMMIT);
                              } catch (error) { abort(error); }
                            };
                            cleanup.onerror = function () { abort(cleanup.error || new Error('Could not read the page cleanup record')); };
                          }
                          if (options && options.restoreJobId) {
                            finalizeRestoreJob(tx, options.restoreJobId, options.restoreJobDigest,
                              publication.marker.commitId, publish, abort);
                          } else publish();
                        });
                      } catch (error) { abort(error); }
                    }, abort);
                  }, abort);
                }
                [currentMarker, currentFloor, currentEvidence, currentRestoreJob, currentSnapshot]
                  .filter(Boolean).concat(missingRequests, evidenceRequests.map(function (entry) { return entry.request; }))
                  .forEach(function (request) {
                  request.onsuccess = check;
                  request.onerror = function () { abort(request.error || new Error('Could not verify protocol 2 write baseline')); };
                });
                tx.oncomplete = function () {
                  protocol2Marker = publication.marker;
                  protocol2MarkerText = publication.markerText;
                  protocol2Evidence = publication.evidence;
                  protocol2EvidenceText = publication.evidenceText;
                  protocol2Data = source;
                  attachmentRows.forEach(function (row) {
                    if (stagedAttachmentRecords.get(row.id) === row) stagedAttachmentRecords.delete(row.id);
                  });
                  var mirrored = false;
                  var stateMirrorWritten = false;
                  var mirrorBytes = null;
                  var snapshotBytes = null;
                  if (locked) {
                    var mirrorStage = 'serialize';
                    try {
                      var mirrorRaw = JSON.stringify(
                        publication.mirror || makeProtocol2Mirror(source, publication.marker.commitId));
                      mirrorBytes = utf8ByteLength(mirrorRaw);
                      mirrorStage = 'set-item';
                      global.localStorage.setItem(MP.STORAGE_KEYS.LOCAL_STATE, mirrorRaw);
                      stateMirrorWritten = true;
                      if (options && options.snapshot) {
                        mirrorStage = 'snapshot-serialize';
                        var snapshotRaw = JSON.stringify(snapshotReferenceMirror(options.snapshot));
                        snapshotBytes = utf8ByteLength(snapshotRaw);
                        mirrorStage = 'snapshot-set-item';
                        global.localStorage.setItem(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, snapshotRaw);
                      }
                      mirrored = true;
                      recordMirrorDiagnostic('written', 'written', {
                        stage: 'set-item',
                        stateMirrorWritten: true,
                        mirrorBytes: mirrorBytes,
                        snapshotBytes: snapshotBytes
                      });
                    } catch (error) {
                      recordMirrorError(error, mirrorStage.indexOf('snapshot-') === 0
                        ? 'snapshot-mirror' : 'state-mirror', mirrorStage, {
                        stateMirrorWritten: stateMirrorWritten,
                        mirrorBytes: mirrorBytes,
                        snapshotBytes: snapshotBytes
                      });
                    }
                  } else {
                    recordMirrorLockSkip('state-mirror');
                  }
                  authorityReadResult = {
                    status: 'protocol2-ready',
                    commitId: publication.marker.commitId,
                    rootId: publication.marker.rootId,
                    rootDigest: publication.marker.rootDigest,
                    data: protocol2ContentData(source),
                    operationalSettings: publication.marker.operationalSettings
                  };
                  committedCommitId = publication.marker.commitId;
                  committedFingerprint = publication.marker.rootDigest;
                  committedRevision = publication.marker.operationalSettings.lastSavedAt;
                  indexedFullRevision = committedRevision;
                  referenceMirrorPresent = mirrored;
                  referenceMirrorMissing = !mirrored;
                  MP.state.storageHealth.lsAvailable = mirrored;
                  lastFullContent = memoryContent(source);
                  finish(true, mirrored ? 'idb-with-reference' : 'idb-full');
                  if (cleanupDue) Storage.sweepOldPages();
                };
                tx.onabort = function () {
                  finish(false, conflictReason ? 'conflict' : 'failed',
                    abortReason || tx.error || Object.assign(new Error('Protocol 2 write transaction aborted'), { aborted: true }));
                };
              } catch (error) {
                if (tx) abort(error);
                else finish(false, 'failed', error);
              }
            }, function (error) {
              release();
              callback(false, 'failed', error);
            });
          }
          if (options && options.heldLock) write(options.heldLock.locked, options.heldLock.release);
          else withWriteLock(write, function () { callback(false, 'blocked', new Error('Could not acquire the protocol 2 write lock')); });
        }, function (error) { callback(false, 'failed', error); });
      }

      function writeProtocol2Source(source, blobs, previousItems, options, callback) {
        if (!Array.isArray(source.medicalRecords) ||
            contentProblem(source.items, source.logs, source.stockHistory, source.settings, false,
              source.cats, source.weightRecords, source.medicalRecords)) {
          callback(false, 'blocked', new Error('Invalid medical data or references'));
          return;
        }
        resolveProtocol2Attachments(source, options && options.snapshot,
          options && options.medicalOmissionEvidence).then(function (rows) {
          writeProtocol2SourceWithAttachments(source, blobs, previousItems, options, rows, callback);
        }, function (error) {
          callback(false, 'failed', error);
        });
      }

      function migrateProtocol1To2(db, callback) {
        var writerModule;
        try { writerModule = loadProtocol2Writer(); }
        catch (error) { callback(false, error); return; }
        writerModule.then(function (writer) {
          if (writer.protocol2WriterVersion !== 1 || typeof writer.createProtocol2Publication !== 'function') {
            callback(false, new Error('Protocol 2 writer module is incompatible'));
            return;
          }
          var raw = {};
          var source, sourceMarkerText, local;
          try {
            var readTx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
            var store = readTx.objectStore(MP.IDB_CONFIG.STORE);
            var fields = mainFields.map(function (field) { return store.get(mainKeys[field]); });
            var marker = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
            var floor = store.getKey(authorityFloorKey);
            var evidence = store.getKey(migrationEvidenceKey);
            var remaining = fields.length + 3;
            var failed = false;
            function prepare() {
              if (failed || --remaining) return;
              try {
                if (floor.result !== undefined || evidence.result !== undefined || typeof marker.result !== 'string') {
                  throw new Error('Protocol 1 source is no longer the active authority');
                }
                fields.forEach(function (request, index) {
                  if (typeof request.result !== 'string') throw new Error('Protocol 1 source key is missing or invalid');
                  raw[mainFields[index]] = request.result;
                });
                source = mainFromPayload(raw);
                sourceMarkerText = marker.result;
                var legacySchema6WithoutProfiles = source.settings.schemaVersion === MP.SCHEMA_VERSION &&
                  source.cats === undefined && source.weightRecords === undefined;
                var validationSource = legacySchema6WithoutProfiles
                  ? Object.assign({}, source, {settings: Object.assign({}, source.settings, {
                    schemaVersion: MP.SCHEMA_VERSION - 1
                  })})
                  : source;
                var report = Storage.inspectDataSource('state', valueRecord(validationSource, true));
                var markerReport = readCommitMarker(sourceMarkerText);
                local = inspectLocalMainSources();
                if (report.status !== 'complete' || markerReport.status !== 'valid' ||
                    sourceFingerprint(source) !== markerReport.value.fingerprint ||
                    !mainMatchesMarker(markerReport.value, sourceFingerprint(source), local) ||
                    contentProblem(source.items, source.logs, source.stockHistory, source.settings)) {
                  throw new Error('Protocol 1 source failed complete authority verification');
                }
                writer.createProtocol2Publication(source, sourceMarkerText, raw).then(function (publication) {
                  publish(publication, markerReport.value);
                }, fail);
              } catch (error) { fail(error); }
            }
            function fail(error) {
              if (!failed) {
                failed = true;
                callback(false, error);
              }
            }
            fields.concat(marker, floor, evidence).forEach(function (request) {
              request.onsuccess = prepare;
              request.onerror = function () { fail(request.error || new Error('Could not read protocol 1 source')); };
            });
            readTx.onabort = function () { fail(readTx.error || new Error('Protocol 1 source read aborted')); };
          } catch (error) { callback(false, error); }

          function publish(publication, sourceMarker) {
            withWriteLock(function (locked, release) {
              var tx;
              var failed = false;
              var abortReason = null;
              var abortReported = false;
              function reportAbort(error) {
                if (abortReported) return;
                abortReported = true;
                release();
                callback(false, error);
              }
              function abort(error) {
                if (failed) return;
                failed = true;
                abortReason = error;
                try { tx.abort(); } catch (abortError) { reportAbort(error || abortError); }
              }
              try {
                tx = db.transaction(MP.IDB_CONFIG.STORE, 'readwrite');
                var store = tx.objectStore(MP.IDB_CONFIG.STORE);
                var current = mainFields.map(function (field) { return store.get(mainKeys[field]); });
                var currentMarker = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
                var currentFloor = store.getKey(authorityFloorKey);
                var currentEvidence = store.getKey(migrationEvidenceKey);
                var remaining = current.length + 3;
                var checked = false;
                function check() {
                  if (failed || checked || --remaining) return;
                  checked = true;
                  if (currentFloor.result !== undefined || currentEvidence.result !== undefined) {
                    abort(new Error('Protocol 1 source is no longer the active authority'));
                    return;
                  }
                  if (currentMarker.result !== sourceMarkerText ||
                      current.some(function (request, index) { return request.result !== raw[mainFields[index]]; })) {
                    abort(new Error('Protocol 1 source changed during migration'));
                    return;
                  }
                  writeProtocol2Entries(store, publication.rootEntries, function () {
                    try {
                      store.put(2, authorityFloorKey);
                      store.put(publication.evidenceText, migrationEvidenceKey);
                      store.put(publication.markerText, MP.STORAGE_KEYS.IDB_COMMIT);
                    } catch (error) { abort(error); }
                  }, abort);
                }
                current.concat(currentMarker, currentFloor, currentEvidence).forEach(function (request) {
                  request.onsuccess = check;
                  request.onerror = function () { abort(request.error || new Error('Could not recheck protocol 1 source')); };
                });
                tx.oncomplete = function () {
                  release();
                  protocol1Fenced = true;
                  callback(true);
                };
                tx.onabort = function () {
                  reportAbort(abortReason || tx.error || new Error('Atomic protocol 2 migration aborted'));
                };
              } catch (error) {
                if (tx) abort(error);
                else { release(); callback(false, error); }
              }
            }, function () { callback(false, new Error('Could not acquire the migration write lock')); });
          }
        }, function (error) { callback(false, error); });
  }

  function requestAuthorityFloor(store) {
    // Existence is sufficient to block legacy writes, even for a malformed value.
    // Do not clone the stored value into a protocol 1 transaction.
    function observe(key) {
      var request = store.getKey(key);
      request.addEventListener('success', function () {
        if (request.result !== undefined) protocol1Fenced = true;
      });
      return request;
    }
    observe(migrationEvidenceKey);
    return observe(authorityFloorKey);
  }

  function observeProtocolFence(floor, marker) {
    if (floor.result !== undefined || marker.status === 'unsupported-protocol') {
      protocol1Fenced = true;
    }
    return protocol1Fenced;
  }

  function budgetDependency() {
    try {
      var budget = global.MeowAuthorityBudget;
      return budget && budget.version === 1 && typeof budget.checkedSize === 'function' &&
        typeof budget.isCompatible === 'function' && budget.isCompatible() === true ? budget : null;
    } catch (error) { return null; }
  }

  function inspectProtocolMarker(floor, request) {
    var budget = budgetDependency();
    var unavailable = { status: 'fenced', reason: 'dependency-unavailable', value: null };
    if (!budget) return unavailable;
    if (observeProtocolFence(floor, { status: 'unchecked' })) return { status: 'fenced', value: null };
    // A marker of unknown protocol receives the same budget before parsing.
    if (typeof request.result === 'string') {
      try {
        if (budget.checkedSize(request.result, budget.markerBytes).bytes > budget.markerBytes) {
          protocol1Fenced = true;
          return { status: 'fenced', value: null };
        }
      } catch (error) { return unavailable; }
    }
    var marker = readCommitMarker(request.result);
    return observeProtocolFence(floor, marker) ? { status: 'fenced', value: null } : marker;
  }

  function requestMainFields(store) {
    return mainFields.map(function (field) { return store.get(mainKeys[field]); });
  }

  function requestMain(tx) {
    var store = tx.objectStore(MP.IDB_CONFIG.STORE);
    return {
      fields: requestMainFields(store),
      floor: requestAuthorityFloor(store),
      marker: requestMainMarker(store)
    };
  }

  function requestMainMarker(store) {
    return store.get(MP.STORAGE_KEYS.IDB_COMMIT);
  }

  function requestSnapshot(tx, store) {
    return (store || tx.objectStore(MP.IDB_CONFIG.STORE)).get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
  }

  function inspectSnapshotRequest(request) {
    try { return checkSnapshotRecord(readStoredValue(request.result, 'object')); }
    catch (error) { return { status: 'error', value: null }; }
  }

  function inspectMain(read) {
    var marker;
    try { marker = inspectProtocolMarker(read.floor, read.marker); }
    catch (error) { marker = { status: 'invalid', value: null }; }
    if (marker.status === 'fenced') return { marker: marker };
    var records = read.fields.map(function (request, index) {
      try { return readStoredValue(request.result, index === 1 ? 'object' : 'array'); }
      catch (error) { return { status: 'error', problem: 'read', value: null }; }
    });
    return { report: Storage.inspectDataSource('split', records), source: sourceFromRecords(records), marker: marker };
  }

  // Preserve exact stored values for the legacy photo migration's compare-before-write.
  function rawMainValues(read) {
    return read.fields.concat(read.floor, read.marker).map(function (request) { return request.result; });
  }

  function serializeMain(source) {
    return Object.fromEntries(Object.keys(source).map(function (field) {
      return [field, JSON.stringify(source[field])];
    }));
  }

  function mainFromPayload(payload) {
    return Object.fromEntries(mainFields.map(function (field) {
      return [field, safeJsonParse(payload[field])];
    }));
  }

  function writeMain(tx, payload, marker) {
    var store = tx.objectStore(MP.IDB_CONFIG.STORE);
    Object.keys(payload).forEach(function (field) {
      store.put(payload[field], mainKeys[field]);
    });
    store.put(JSON.stringify(marker), MP.STORAGE_KEYS.IDB_COMMIT);
  }

  function writeSnapshot(tx, payload) {
    tx.objectStore(MP.IDB_CONFIG.STORE).put(payload, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
  }

  function newCommitId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'mp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) +
      '-' + (++newCommitId.sequence).toString(36);
  }
  newCommitId.sequence = 0;

  function readCommitMarker(raw) {
    if (raw === undefined) return { status: 'absent', value: null };
    var record = readStoredValue(raw, 'object');
    if (record.status !== 'valid') return { status: 'invalid', value: null };
    var marker = record.value;
    if (typeof marker.protocolVersion === 'number' && marker.protocolVersion > 1) {
      return { status: 'unsupported-protocol', value: null };
    }
    var digest = /^[0-9a-f]{32}$/;
    if (marker.protocolVersion !== 1 || typeof marker.commitId !== 'string' || !marker.commitId ||
        !(marker.parentCommitId === null || typeof marker.parentCommitId === 'string') ||
        !digest.test(marker.fingerprint) ||
        !(marker.mirrorCommitId === null || typeof marker.mirrorCommitId === 'string') ||
        !(marker.mirrorFingerprint === null || digest.test(marker.mirrorFingerprint)) ||
        (marker.mirrorCommitId === null) !== (marker.mirrorFingerprint === null) ||
        !(marker.legacyLocalFingerprint === null || digest.test(marker.legacyLocalFingerprint)) ||
        !(marker.legacySplitFingerprint === null || digest.test(marker.legacySplitFingerprint))) {
      return { status: 'invalid', value: null };
    }
    return { status: 'valid', value: marker };
  }

  function buildCommitMarker(commitId, parentCommitId, fingerprint, previous, legacyLocal, legacySplit) {
    return {
      protocolVersion: 1,
      commitId: commitId,
      parentCommitId: parentCommitId,
      fingerprint: fingerprint,
      mirrorCommitId: previous ? previous.mirrorCommitId : null,
      mirrorFingerprint: previous ? previous.mirrorFingerprint : null,
      legacyLocalFingerprint: previous ? previous.legacyLocalFingerprint : legacyLocal,
      legacySplitFingerprint: previous ? previous.legacySplitFingerprint : legacySplit
    };
  }

  function localMirrorsMatch(marker, localStateReport, localSplitReport) {
    if (localSplitReport.status === 'complete' &&
        marker.legacySplitFingerprint !== sourceFingerprint(sourceFromRecords(localSplitReport.records))) return false;
    if (localStateReport.status !== 'complete') return true;
    var local = localStateReport.input.value;
    var localFingerprint = sourceFingerprint(local);
    if (typeof local.commitId !== 'string' || !local.commitId) {
      return Boolean(marker.legacyLocalFingerprint &&
        localFingerprint === marker.legacyLocalFingerprint);
    }
    var projectedSchema = local.settings.schemaVersion === MP.SCHEMA_VERSION ||
      local.settings.schemaVersion === MP.SCHEMA_VERSION - 1;
    var projected = projectedSchema && local.settings.lsSlimMode === true
      ? sourceFingerprint(Object.assign({}, local, { settings: Object.assign({}, local.settings, { lsSlimMode: false }) }))
      : localFingerprint;
    // The full marker authenticates a deterministic projection of the current commit.
    // The previous observed mirror is recorded atomically for interrupted mirror writes.
    return (local.commitId === marker.commitId && projected === marker.fingerprint) ||
      (marker.mirrorCommitId !== null && local.commitId === marker.mirrorCommitId &&
        localFingerprint === marker.mirrorFingerprint);
  }

  function mainMatchesMarker(marker, fingerprint, local) {
    return marker.fingerprint === fingerprint && localMirrorsMatch(marker, local.state, local.split);
  }

  function rememberPriorMirror(marker, report) {
    if (report.status !== 'complete') return;
    var local = report.input.value;
    if (typeof local.commitId === 'string' && local.commitId) {
      marker.mirrorCommitId = local.commitId;
      marker.mirrorFingerprint = sourceFingerprint(local);
    }
  }

  function writeReferenceMirror(source, marker, locked) {
    if (!locked) return false;
    var local = inspectLocalMainSources();
    if (local.state.status === 'unsafe' || local.split.status === 'unsafe') {
      recordMirrorDiagnostic('skipped', 'protection-skip', {
        stage: 'preflight',
        detail: local.state.status === 'unsafe' ? 'combined-copy-unreadable' : 'split-copy-unreadable'
      });
      return false;
    }
    if (!localMirrorsMatch(marker, local.state, local.split)) {
      recordMirrorDiagnostic('skipped', 'protection-skip', {
        stage: 'preflight',
        detail: 'mirror-identity-mismatch'
      });
      return false;
    }
    try {
      var value = Object.assign({}, source, {
        settings: Object.assign({}, source.settings, { lsSlimMode: true }),
        commitId: marker.commitId
      });
      var raw = JSON.stringify(value);
      var mirrorBytes = utf8ByteLength(raw);
      global.localStorage.setItem(MP.STORAGE_KEYS.LOCAL_STATE, raw);
      rememberSource('local', Storage.inspectDataSource('state', valueRecord(value, true)));
      recordMirrorDiagnostic('written', 'written', {
        stage: 'set-item',
        stateMirrorWritten: true,
        mirrorBytes: mirrorBytes
      });
      return true;
    } catch (error) {
      recordMirrorError(error, 'state-mirror', 'set-item');
      return false;
    }
  }

  // A readonly transaction fences the synchronous mirror write against every overlapping
  // IndexedDB writer, including pages that cannot acquire Web Locks.
  function syncMirrors(db, locked, source, marker, snapshot, callback) {
    if (!locked) {
      if (source) recordMirrorLockSkip('state-mirror');
      callback(false);
      return;
    }
    try {
      var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
      var authorityStore = tx.objectStore(MP.IDB_CONFIG.STORE);
      var commit = requestMainMarker(authorityStore);
      var floor = requestAuthorityFloor(authorityStore);
      var snap = snapshot && requestSnapshot(tx, authorityStore);
      var mirrored = false;
      (snap || floor).onsuccess = function () {
        var current = inspectProtocolMarker(floor, commit);
        var effectiveMarker = marker || current.value;
        if (current.status !== 'valid' || effectiveMarker.commitId !== current.value.commitId ||
            effectiveMarker.fingerprint !== current.value.fingerprint) {
          if (source) {
            recordMirrorDiagnostic('skipped', 'protection-skip', {
              stage: 'idb-fence',
              detail: 'authority-identity-changed'
            });
          }
          finish(false);
          return;
        }
        if (source) mirrored = writeReferenceMirror(source, effectiveMarker, true);
        if (snap && snap.result === JSON.stringify(snapshot.value) && localSnapshotStillMatches(snapshot.previous)) {
          try {
            global.localStorage.setItem(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, JSON.stringify(snapshotReferenceMirror(snapshot.value)));
          } catch (error) { /* IndexedDB already holds the complete snapshot. */ }
        }
        finish(mirrored);
      };
      tx.onabort = function () {
        if (source) recordMirrorError(tx.error, 'idb-fence', 'idb-fence');
        finish(false);
      };
      function finish(ok) {
        if (!callback) return;
        var done = callback;
        callback = null;
        done(ok);
      }
    } catch (error) {
      if (source) recordMirrorError(error, 'idb-fence', 'idb-fence');
      callback(false);
    }
  }

  Storage.getSaveState = function () {
    return { outcome: saveOutcome, memoryRevision: memoryRevision, fullRevision: fullRevision,
      slimRevision: slimRevision, protected: sessionProtected, retrying: retrying };
  };
  Storage.isSessionProtected = function () { return sessionProtected; };

  function canExportPreservedMemory() {
    // A protected draft remains exportable even when we can no longer trust
    // the page's authority baseline for saving or retrying.
    return sessionProtected && !loading;
  }

  function canRetryFullSave() {
    return sessionProtected && !recoveryRequiresConfirmation && !externalState &&
      !MP.state.storageHealth.writeConflict && !retrying && savesInFlight === 0 &&
      !loading && trustedMemory;
  }

  function renderSaveProtection() {
    var document = global.document;
    if (!document) return;
    var actions = document.getElementById('sessionSaveProtection');
    if (!actions) return;
    var hasMirrorDiagnostic = (mirrorDiagnostic.status === 'failed' || mirrorDiagnostic.status === 'skipped') &&
      !isSilentMirrorReason();
    actions.classList.toggle('hidden-view',
      !sessionProtected && !externalState && !newerSnapshot && !hasMirrorDiagnostic);
    // A stale backup copy alone is a low-severity notice; real protection states keep the full layout.
    actions.classList.toggle('save-protection--compact', !sessionProtected && !externalState && !newerSnapshot);
    document.getElementById('retryFullSaveBtn').hidden = !sessionProtected || Boolean(externalState) ||
      recoveryRequiresConfirmation || !trustedMemory;
    document.getElementById('exportPreservedMemoryBtn').hidden = !sessionProtected;
    document.getElementById('rereadStorageBtn').textContent = sessionProtected ? '重新读取存储数据' : '读取最新数据';
    document.getElementById('rereadStorageBtn').hidden =
      !sessionProtected && !externalState && !newerSnapshot;
    var viewSources = document.getElementById('inspectStorageSourcesBtn');
    if (viewSources) {
      viewSources.hidden = externalState !== 'conflict' && !hasMirrorDiagnostic;
      if (viewSources.hidden) {
        viewSources.setAttribute('aria-expanded', 'false');
        document.getElementById('storageConflictSources').hidden = true;
      }
    }
    document.getElementById('retryFullSaveBtn').disabled = !canRetryFullSave();
    document.getElementById('exportPreservedMemoryBtn').disabled = !canExportPreservedMemory();
    document.getElementById('rereadStorageBtn').disabled = loading || retrying || savesInFlight > 0;
    var mirrorNotice = '';
    if (hasMirrorDiagnostic) {
      if (mirrorDiagnostic.reason === 'write-lock-not-held') {
        mirrorNotice = '另一页面正在保存，备用副本稍后更新，主数据不受影响。';
      } else if (mirrorDiagnostic.reason === 'protection-skip') {
        mirrorNotice = '备用副本暂未更新，主数据不受影响。';
      } else if (mirrorDiagnostic.reason === 'quota-exceeded') {
        mirrorNotice = '存储空间不足，备用副本未更新，建议导出备份。';
      } else if (mirrorDiagnostic.reason === 'security-error') {
        mirrorNotice = '浏览器限制写入备用副本，建议导出备份。';
      } else if (mirrorDiagnostic.reason === 'serialization-error') {
        mirrorNotice = '备用副本生成失败，建议导出备份。';
      } else {
        mirrorNotice = '备用副本更新失败，建议导出备份。';
      }
      if (mirrorDiagnostic.scope === 'snapshot-mirror') {
        mirrorNotice = mirrorDiagnostic.stateMirrorWritten
          ? '恢复快照更新失败，建议导出备份。'
          : '恢复快照更新失败，建议导出备份。';
      }
    }
    document.getElementById('sessionSaveProtectionText').textContent = sessionProtected
      ? (saveOutcome === 'blocked' ? '安全检查未通过，本次修改未写入。' : '本次保存失败。') +
        ' 当前数据仍保留在页面内，请先保全数据，暂勿关闭或刷新页面。'
      : mirrorNotice;
  }

  Storage.canMutate = function () { return !writeBlockMessage(true); };
  Storage.notifyWriteBlocked = function () { writeBlockMessage(false); };
  var snapshotUnsafe = false;
  var previewSources = null;
  var photoWarning = '数据可能不完整，已进入只读保护。本版本暂不支持在此状态下继续编辑，请勿清除浏览器数据。';

  Storage.isPhotoReadOnly = function () { return photoReadOnly || (protocol1Fenced && !protocol2Writable); };
  Storage.isLoading = function () { return loading; };
  Storage.isMigrationPending = function () { return protocol2MigrationPending; };
  Storage.notifyPhotoReadOnly = function () {
    if (MP.UI && MP.UI.showToast) MP.UI.showToast(readOnlyMessage());
  };
  function readOnlyMessage() {
    return photoPause ? '有照片暂时读不出来，已暂停保存' : '当前处于只读保护，操作未保存。';
  }

  function writeBlockMessage(silent, duringRestore) {
    if (!budgetDependency()) return '权威数据预算依赖不可用，已暂停读取和写入。';
    if (protocol2MigrationPending) return '正在迁移权威存储，请稍候。';
    if (protocol1Fenced && !protocol2Writable) return '当前权威协议禁止旧格式写入。';
    if (pendingRestore && !duringRestore) return '正在恢复备份，请稍候。';
    if (externalState && !sessionProtected) return '存储数据已变化，请重新读取。';
    if (!photoReadOnly && !loading && !sessionProtected && !fullCommitPending) return '';
    if (fullCommitPending && !sessionProtected) return '正在完整保存，请稍候。';
    if (sessionProtected) {
      var protectedMessage = '当前数据尚未完整保存，编辑已暂停。';
      if (!silent && MP.UI && MP.UI.showToast) MP.UI.showToast(protectedMessage);
      return protectedMessage;
    }
    var message = photoReadOnly ? readOnlyMessage() : '正在读取数据，请稍候。';
    if (!silent && MP.UI && MP.UI.showToast) MP.UI.showToast(message);
    return message;
  }

  Storage.recordCompactSwipeHint = function (onComplete) {
    function finish(ok) { if (typeof onComplete === 'function') onComplete(ok); }
    if (writeBlockMessage(true)) { finish(false); return false; }
    if (protocol2Writable) {
      try {
        if (global.localStorage.getItem('meow_pantry_compact_swipe_hint_seen')) {
          finish(false);
          return false;
        }
        global.localStorage.setItem('meow_pantry_compact_swipe_hint_seen', '1');
        finish(true);
        return true;
      } catch (error) {
        if (MP.UI && MP.UI.showToast) MP.UI.showToast('无法记住滑动提示状态，其他功能不受影响。');
        finish(false);
        return false;
      }
    }
    var status = localWriteStatus(committedRevision);
    if (!permitMainWrite(status)) { finish(false); return false; }
    withWriteLock(function (locked, release) {
      if (!locked) { release(); finish(false); return; }
      Storage.openIDB(function (db) {
        if (!db) { permitMainWrite('unreadable'); release(); finish(false); return; }
        var wrote = false;
        verifyIdbMain(db, function () { release(); finish(wrote); }, function (status) {
          if (!permitMainWrite(status) || global.localStorage.getItem('meow_pantry_compact_swipe_hint_seen')) return;
          global.localStorage.setItem('meow_pantry_compact_swipe_hint_seen', '1');
          wrote = true;
        });
      });
    }, function () { finish(false); });
    return true;
  };

  function protectPhotos(hasOldPhotos, newerLegacyData, reason) {
    clearPhotoPause();
    photoReadOnly = true;
    showStorageWriteWarning(photoWarning + (hasOldPhotos
      ? ' 预览的照片可能是旧版本，未保存成功的新照片无法从这里找回。' : ' 暂时无法核对原有照片。') +
      (newerLegacyData ? ' 另有时间戳较新的旧版数据，当前预览可能不完整。' : '') +
      (reason ? ' ' + reason : ''));
  }

  function protectData(reason) {
    clearPhotoPause();
    photoReadOnly = true;
    showStorageWriteWarning(photoWarning + ' ' + reason);
  }

  var databaseOpenMessage = '';
  var databaseOpenStatus = 'idle';

  Storage.getDatabaseOpenStatus = function () { return databaseOpenStatus; };

  function verifyDatabaseStructure(db, upgrade) {
    var config = MP.IDB_CONFIG;
    var layout = [
      [config.STORE, null], [config.PHOTOS, null],
      [config.ATTACHMENTS, 'id', 'byDigest', ['sha256', 'byteSize']],
      [config.RESTORE_JOBS, 'jobId', 'byState', 'state'],
      [config.RESTORE_PARTS, ['jobId', 'partNo']]
    ];
    if (db.objectStoreNames.length !== layout.length) return false;
    var tx = upgrade || db.transaction(layout.map(function (entry) { return entry[0]; }), 'readonly');
    return layout.every(function (entry) {
      if (!db.objectStoreNames.contains(entry[0])) return false;
      var store = tx.objectStore(entry[0]);
      if (store.autoIncrement || JSON.stringify(store.keyPath) !== JSON.stringify(entry[1]) ||
          store.indexNames.length !== (entry[2] ? 1 : 0)) return false;
      if (!entry[2]) return true;
      if (!store.indexNames.contains(entry[2])) return false;
      var index = store.index(entry[2]);
      return !index.unique && !index.multiEntry &&
        JSON.stringify(index.keyPath) === JSON.stringify(entry[3]);
    });
  }

  Storage.openIDB = function (callback) {
    if (dbInstance) { callback(dbInstance); return; }
    if (['blocked', 'incompatible', 'version-changed', 'invalid-structure'].includes(databaseOpenStatus)) {
      callback(null);
      return;
    }
    if (dbOpeningCallbacks) {
      dbOpeningCallbacks.push(callback);
      return;
    }

    function deliver(connection, pending) {
      var callbacks = dbOpeningCallbacks || [];
      dbOpeningCallbacks = pending ? [] : null;
      callbacks.forEach(function (done) { done(connection); });
    }

    function fail(status, message) {
      databaseOpenStatus = status;
      databaseOpenMessage = message;
      MP.state.storageHealth.idbAvailable = false;
    }

    if (!global.indexedDB) {
      fail('failed', '无法打开主存储，无法确认是否有原数据。');
      callback(null);
      return;
    }

    dbOpeningCallbacks = [callback];
    databaseOpenStatus = 'opening';
    databaseOpenMessage = '';
    var req;
    try {
      req = global.indexedDB.open(MP.IDB_CONFIG.NAME, MP.IDB_CONFIG.VERSION);
    } catch (error) {
      fail('failed', '无法打开主存储，无法确认是否有原数据。');
      deliver(null);
      return;
    }

    var blocked = false;
    var invalidStructure = false;
    req.onupgradeneeded = function (ev) {
      var db = req.result;
      try {
        // The v6 upgrade is a version barrier. Only historical upgrades may create stores.
        if (ev.oldVersion < 4) {
          var config = MP.IDB_CONFIG;
          if (!db.objectStoreNames.contains(config.STORE)) db.createObjectStore(config.STORE);
          if (!db.objectStoreNames.contains(config.PHOTOS)) db.createObjectStore(config.PHOTOS);
          if (!db.objectStoreNames.contains(config.ATTACHMENTS)) {
            db.createObjectStore(config.ATTACHMENTS, { keyPath: 'id' })
              .createIndex('byDigest', ['sha256', 'byteSize'], { unique: false });
          }
          if (!db.objectStoreNames.contains(config.RESTORE_JOBS)) {
            db.createObjectStore(config.RESTORE_JOBS, { keyPath: 'jobId' }).createIndex('byState', 'state');
          }
          if (!db.objectStoreNames.contains(config.RESTORE_PARTS)) {
            db.createObjectStore(config.RESTORE_PARTS, { keyPath: ['jobId', 'partNo'] });
          }
        }
        if (!verifyDatabaseStructure(db, req.transaction)) {
          invalidStructure = true;
          req.transaction.abort();
        }
      } catch (error) {
        // An upgrade request can already have been aborted while creating a store.
        try { req.transaction.abort(); } catch (abortError) { /* Already closed. */ }
      }
    };
    req.onsuccess = function () {
      var opened = req.result;
      if (blocked) {
        opened.close();
        databaseOpenStatus = 'closed';
        deliver(null);
        return;
      }
      var valid;
      try {
        valid = verifyDatabaseStructure(opened);
      } catch (error) {
        opened.close();
        fail('failed', '主存储读取失败，无法确认原数据。');
        deliver(null);
        return;
      }
      if (!valid) {
        opened.close();
        fail('invalid-structure', '主存储结构无法核对，已暂停读取和写入。请保留原数据。');
        deliver(null);
        return;
      }
      dbInstance = opened;
      databaseOpenStatus = 'ready';
      MP.state.storageHealth.idbAvailable = true;
      opened.onversionchange = function () {
        opened.close();
        if (dbInstance !== opened) return;
        dbInstance = null;
        invalidateAuthorityRead();
        fail('version-changed', '存储版本已变更，请关闭本页并重新打开应用。');
        protectData(databaseOpenMessage);
        renderSaveProtection();
      };
      opened.onclose = function () {
        if (dbInstance !== opened) return;
        dbInstance = null;
        invalidateAuthorityRead();
        fail('closed', '主存储连接已关闭，请重新核对数据。');
      };
      deliver(opened);
    };
    req.onerror = function () {
      if (invalidStructure) {
        fail('invalid-structure', '主存储结构无法核对，已暂停读取和写入。请保留原数据。');
      } else if (req.error && req.error.name === 'VersionError') {
        fail('incompatible', '本机存储版本较新，请更新应用并重新打开。');
      } else if (req.error && req.error.name === 'AbortError') {
        fail('aborted', '主存储升级已中止，请重新打开应用。');
      } else {
        fail('failed', '主存储打开或升级未完成，请重新打开应用。');
      }
      deliver(null);
    };
    req.onblocked = function () {
      blocked = true;
      fail('blocked', '主存储升级受阻，请关闭其他旧页面和主屏幕应用，再重新打开。');
      // An IDB open request cannot be cancelled. Keep it single-flight until it settles.
      deliver(null, true);
    };
  };

  Storage.applyLoadedSettings = function (pSet, target) {
    if (!pSet || typeof pSet !== 'object') return;
    var st = target || MP.state;
    var knownSettings = Domain.createDefaultSettings();
    Object.keys(pSet).forEach(function (key) {
      if (!Object.hasOwn(knownSettings, key) && !['__proto__', 'constructor', 'prototype', 'lsSlimMode', 'lastJsonExportAt', 'stockDetailsExpanded', 'stockQuantityDetailsOpen', 'profileName', 'profileAvatar'].includes(key)) {
        Object.defineProperty(st.settings, key, { value: pSet[key], enumerable: true, writable: true, configurable: true });
      }
    });
    if (typeof pSet.profileName === 'string') st.settings.profileName = pSet.profileName.trim().slice(0, 24);
    if (typeof pSet.profileAvatar === 'string' && (pSet.profileAvatar === '' ||
        /^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(pSet.profileAvatar))) {
      st.settings.profileAvatar = pSet.profileAvatar;
    }
    if (pSet.profileTheme === 'fridge' || pSet.profileTheme === 'passport') {
      st.settings.profileTheme = pSet.profileTheme;
    }
    if (typeof pSet.warnDays === 'number' && pSet.warnDays > 0) st.settings.warnDays = pSet.warnDays;
    if (pSet.defaultCurrency === 'JPY' || pSet.defaultCurrency === 'CNY') {
      st.settings.defaultCurrency = pSet.defaultCurrency;
    }
    if (pSet.dailyFeedGrams && typeof pSet.dailyFeedGrams === 'object') {
      var storedFeedGrams = pSet.dailyFeedGrams;
      st.settings.dailyFeedGrams = Object.assign({}, storedFeedGrams);
      ['dry', 'freeze', 'can'].forEach(function (category) {
        var storedGrams = storedFeedGrams[category];
        var grams = storedGrams == null || storedGrams === '' ? NaN : Number(storedGrams);
        st.settings.dailyFeedGrams[category] = Number.isFinite(grams) && grams >= 0 ? grams : null;
      });
    }
    if (typeof pSet.pantryPageSize === 'number') {
      st.settings.pantryPageSize = [5, 10, 20, 50].includes(pSet.pantryPageSize) ? pSet.pantryPageSize : 5;
    }
    if (typeof pSet.compactPantryPageSize === 'number') {
      st.settings.compactPantryPageSize = [5, 10, 20, 50].includes(pSet.compactPantryPageSize) ? pSet.compactPantryPageSize : 20;
    }
    if (pSet.pantryDisplayMode === 'compact' || pSet.pantryDisplayMode === 'card') {
      st.pantryDisplayMode = pSet.pantryDisplayMode;
      st.settings.pantryDisplayMode = pSet.pantryDisplayMode;
    }
    st.pantryPageSize = st.pantryDisplayMode === 'compact'
      ? st.settings.compactPantryPageSize : st.settings.pantryPageSize;
    ['pantryStatusHintSeen', 'pantryHistoryHintSeen'].forEach(function (key) {
      if (pSet[key] === true) st.settings[key] = true;
    });
    if (typeof pSet.lastBackupDate === 'string') {
      st.settings.lastBackupDate = pSet.lastBackupDate;
    }
    if (typeof pSet.lastCompleteBackupAt === 'string') {
      st.settings.lastCompleteBackupAt = pSet.lastCompleteBackupAt;
    }
    if (typeof pSet.lastLightweightBackupAt === 'string') {
      st.settings.lastLightweightBackupAt = pSet.lastLightweightBackupAt;
    }
    if (typeof pSet.unsavedChangesCount === 'number' && pSet.unsavedChangesCount >= 0) {
      st.settings.unsavedChangesCount = pSet.unsavedChangesCount;
    }
    if (typeof pSet.lastSavedAt === 'number' && pSet.lastSavedAt > 0) {
      st.settings.lastSavedAt = pSet.lastSavedAt;
    }
    st.settings.schemaVersion = MP.SCHEMA_VERSION;

  };

  function showStorageWriteWarning(message) {
    var warning = global.document && global.document.getElementById('storageWriteWarning');
    if (!warning) return;
    if (photoReadOnly && (!message || message.indexOf(photoWarning) !== 0)) return;
    if (storageWarningTimer) {
      global.clearTimeout(storageWarningTimer);
      storageWarningTimer = null;
    }
    var text = message || '';
    var mirrorWarning = /^(?:已完整保存至 IndexedDB|已迁移 IndexedDB 照片|IndexedDB 主库完整)，本地精简备用副本(?:更新失败|尚未更新)。$/.test(text);
    if (mirrorWarning && isSilentMirrorReason()) return;
    if (mirrorWarning && !warning.classList.contains('hidden-view') &&
        !warning.classList.contains('storage-write-warning--transient')) {
      if (MP.state && MP.state.activeTab === 'settings' && MP.UI && MP.UI.renderSettingsView) {
        MP.UI.renderSettingsView();
      }
      return;
    }
    warning.textContent = text;
    warning.classList.toggle('hidden-view', !text);
    warning.classList.toggle('storage-write-warning--transient', mirrorWarning);
    warning.setAttribute('role', mirrorWarning ? 'status' : 'alert');
    if (!mirrorWarning && MP.state && MP.state.activeTab === 'settings' &&
        MP.UI && MP.UI.renderSettingsView) {
      MP.UI.renderSettingsView();
    }
    if (mirrorWarning) {
      warning.setAttribute('aria-live', 'polite');
      storageWarningTimer = global.setTimeout(function () {
        if (warning.classList.contains('storage-write-warning--transient') && warning.textContent === text) {
          warning.textContent = '';
          warning.classList.add('hidden-view');
          warning.classList.remove('storage-write-warning--transient');
          warning.setAttribute('role', 'alert');
          warning.removeAttribute('aria-live');
        }
        storageWarningTimer = null;
      }, 4000);
      if (MP.state && MP.state.activeTab === 'settings' && MP.UI && MP.UI.renderSettingsView) {
        MP.UI.renderSettingsView();
      }
    } else {
      warning.removeAttribute('aria-live');
    }
  }

  var committedRevision = 0;

  // Historical split localStorage keys are compatibility inputs only.
  function readLegacyLocalSplit() {
    return mainFields.map(function (field, index) {
      return readLocalValue(mainKeys[field], index === 1 ? 'object' : 'array');
    });
  }

  function inspectLocalMainSources() {
    return {
      split: Storage.inspectDataSource('split', readLegacyLocalSplit()),
      state: Storage.inspectDataSource('state', readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object'))
    };
  }

  function localWriteStatus(revision) {
    var sources = inspectLocalMainSources();
    return sourceWriteStatus([
      sources.split,
      sources.state
    ], revision, ['split', 'local']);
  }

  Storage.saveToStorage = function (isSilentInit, onComplete, options) {
    if (writeBlockMessage(isSilentInit)) {
      if (typeof onComplete === 'function') onComplete(false, 'blocked');
      return;
    }
    // 等待中的显示偏好随这次保存一起写入；带快照或恢复点的保存内容已经核对过，不再改动。
    if (!options && Storage.takePendingViewPrefs) Object.assign(MP.state.settings, Storage.takePendingViewPrefs());
    var requireComplete = Boolean(options && options.requireComplete);
    if (requireComplete) fullCommitPending = true;
    saveMain(isSilentInit, function (ok, outcome, revision) {
      if (requireComplete) fullCommitPending = false;
      if (typeof onComplete === 'function') onComplete(ok, outcome, revision);
    }, false, null, options && options.snapshot, options && options.recoveryPoint);
    // 待备份次数在上面已经加好，首页横幅和齿轮红点跟着更新。
    if (MP.UI && MP.UI.refreshBackupReminders) MP.UI.refreshBackupReminders();
  };

  Storage.recordSaveRollback = function (revision) {
    if (sessionProtected && revision === memoryRevision) memoryRevision++;
  };

  Storage.retryFullSave = function (onComplete) {
    if (!canRetryFullSave()) {
      if (typeof onComplete === 'function') onComplete(false, 'blocked');
      return;
    }
    retrying = true;
    renderSaveProtection();
    saveMain(true, function (ok, outcome, revision) {
      retrying = false;
      renderSaveProtection();
      if (typeof onComplete === 'function') onComplete(ok, outcome, revision);
    }, true);
  };

  // After a confirmed commit, adopt stored photo IDs for rows whose photos did not change during the save.
  function adoptCommittedPhotoIds(currentRows, inputItems, preparedItems, inputPhotos) {
    var currentItems = new Set(currentRows);
    inputItems.forEach(function (row, index) {
      var prepared = preparedItems[index];
      if (prepared === row || !currentItems.has(row) ||
          stableJson(MP.getItemImages(row)) !== stableJson(inputPhotos.get(row))) return;
      stagedPhotoRows.delete(row);
      row.photoIds = prepared.photoIds;
      delete row.images;
      delete row.imageData;
      delete row.image;
    });
  }

  function saveMain(silent, onComplete, retry, heldLock, snapshotPlan, expectedRecoveryPoint, backupMetadata) {
    if (protocol2Writable) {
      saveProtocol2Main(silent, onComplete, retry, heldLock, snapshotPlan, backupMetadata,
        expectedRecoveryPoint);
      return;
    }
    var st = MP.state;
    var savedContent = null;
    var validMemory = Storage.inspectDataSource('state', valueRecord(st, true)).status === 'complete' &&
      st.settings.lsSlimMode !== true;
    var nowTs = retry ? memoryRevision : Math.max(Date.now(), memoryRevision + 1,
      committedRevision + 1, (st.settings.lastSavedAt || 0) + 1);
    var content = validMemory ? memoryContent() : null;
    memoryRevision = nowTs;
    savesInFlight++;
    var releaseLock = function () {};
    var canWriteLocal = false;
    if (!validMemory || localWriteStatus(committedRevision) === 'unreadable') {
      if (heldLock) releaseLock = heldLock.release;
      permitMainWrite('unreadable');
      finish('blocked');
      return;
    }
    if (!silent) st.settings.unsavedChangesCount = (Number(st.settings.unsavedChangesCount) || 0) + 1;
    st.settings.lastSavedAt = nowTs;
    st.settings.schemaVersion = MP.SCHEMA_VERSION;
    var inputItems = st.items.slice();
    var inputPhotos = new Map(inputItems.filter(function (item) { return !Array.isArray(item.photoIds); })
      .map(function (item) { return [item, MP.getItemImages(item)]; }));
    var blobs = new Map();
    var preparedItems;
    try { preparedItems = preparePhotos(inputItems, blobs, new Map(), true, true); }
    catch (error) {
      reportPhotoError(error.message);
      if (heldLock) releaseLock = heldLock.release;
      finish('failed');
      return;
    }
    var saveSettings = Object.assign({}, st.settings, backupMetadata, { lsSlimMode: false });
    var payload = serializeMain({ items: preparedItems, settings: saveSettings, logs: st.logs, stockHistory: st.stockHistory });
    var nextCommitId = newCommitId();
    var nextSource = mainFromPayload(payload);
    var nextFingerprint = sourceFingerprint(nextSource);
    savedContent = memoryContent(nextSource);
    var committedMarker;
    var newerCommit;

    function finish(outcome) {
      releaseLock();
      var ok = ['idb-with-reference', 'idb-full'].includes(outcome);
      savesInFlight--;
      if (ok && nowTs === memoryRevision) {
        adoptCommittedPhotoIds(st.items, inputItems, preparedItems, inputPhotos);
        if (backupMetadata) {
          var withoutBackupMetadata = Object.assign({}, nextSource, { settings: Object.assign({}, nextSource.settings) });
          Object.keys(backupMetadata).forEach(function (key) {
            if (st.settings[key] === undefined) delete withoutBackupMetadata.settings[key];
            else withoutBackupMetadata.settings[key] = st.settings[key];
          });
          if (memoryContent() === memoryContent(withoutBackupMetadata) || memoryContent() === content) {
            Object.assign(st.settings, backupMetadata);
          }
        }
        if (blobs.size && MP.UI && MP.UI.refreshPhotoViews) MP.UI.refreshPhotoViews();
      }
      if (ok && nowTs >= fullRevision) {
        fullRevision = nowTs;
        lastFullContent = savedContent;
      }
      if (ok) sessionProtected = trustedMemory && memoryContent() !== lastFullContent;
      if (ok) committedRevision = Math.max(committedRevision, nowTs);
      if (nowTs === memoryRevision) {
        saveOutcome = outcome;
        var needsProtection = !ok && trustedMemory && validMemory &&
          (sessionProtected || outcome !== 'blocked' || content !== lastFullContent);
        if (ok) needsProtection = trustedMemory && memoryContent() !== lastFullContent;
        if (needsProtection && !sessionProtected && st.photoUploadPending) {
          st.photoUploadToken++;
          st.photoUploadPending = false;
          if (MP.UI && MP.UI.syncModalPhotoUI) MP.UI.syncModalPhotoUI();
        }
        sessionProtected = needsProtection;
        recoveryRequiresConfirmation = !ok && Boolean(snapshotPlan || expectedRecoveryPoint);
        if (ok && retry) photoReadOnly = false;
        if (ok && !photoReadOnly) {
          showStorageWriteWarning(outcome === 'idb-full' ? '已完整保存至 IndexedDB，本地精简备用副本更新失败。' :
            snapshotUnsafe ? '快照不可读取或已损坏，恢复及覆盖快照的操作已暂停。' : '');
        }
      }
      if (ok) announceCommit();
      flushExternalCheck();
      renderSaveProtection();
      if (typeof onComplete === 'function') onComplete(ok, outcome, nowTs);
    }

    function finishWrite(idbComplete, status, db) {
      if (status !== 'ok') {
        if (status !== 'stale' && nowTs === memoryRevision) permitMainWrite(status, false, newerCommit);
        finish('blocked');
        return;
      }
      if (idbComplete) {
        indexedFullRevision = Math.max(indexedFullRevision, nowTs);
        committedCommitId = nextCommitId;
        committedFingerprint = nextFingerprint;
        rememberIndexedCommit(nextSource.items, nextSource.settings, nextSource.logs, nextSource.stockHistory);
      }
      if (!idbComplete) { finish('failed'); return; }
      syncMirrors(db, canWriteLocal, nextSource, committedMarker, snapshotPlan && {
        value: snapshotPlan.value, previous: snapshotPlan.local
      }, function (mirrored) {
        st.storageHealth.lsAvailable = mirrored;
        if (mirrored) slimRevision = nowTs;
        if (snapshotPlan) rememberSnapshot(snapshotPlan.value);
        finish(mirrored ? 'idb-with-reference' : 'idb-full');
      });
    }

    function write(locked, release) {
      canWriteLocal = locked;
      releaseLock = release;
      var preflight = localWriteStatus(committedRevision);
      if (preflight === 'unreadable' || st.storageHealth.writeConflict) {
        finishWrite(false, preflight === 'ok' ? 'conflict' : preflight);
        return;
      }

      Storage.openIDB(function (db) {
        if (!db) { finishWrite(false, 'unreadable'); return; }
        var tx;
        var status = 'unreadable';
        try {
          tx = photoTransaction(db, 'readwrite');
          var read = requestMain(tx);
          tx.oncomplete = function () { finishWrite(true, status, db); };
          tx.onabort = function () { finishWrite(false, status); };
          var expectedSnapshot = snapshotPlan || expectedRecoveryPoint;
          var snapRequest = expectedSnapshot && requestSnapshot(tx);
          (snapRequest || read.marker).onsuccess = function () {
            if (expectedSnapshot && (expectedSnapshot.commit !== committedCommitId ||
                !snapshotStillMatches(snapRequest, expectedSnapshot.indexed, expectedSnapshot.local))) {
              status = 'stale';
              showStorageWriteWarning('主数据或保护快照已更新，请重新确认操作。');
              tx.abort();
              return;
            }
            var baseline = checkMainBaseline(read);
            var previousMarker = baseline.marker;
            var currentSource = baseline.source;
            var localSources = baseline.local;
            status = baseline.status;
            newerCommit = baseline.newerCommit;
            if (status !== 'ok' || loading || (photoReadOnly && !retry) || nowTs < committedRevision) {
              if (status === 'ok') status = 'stale';
              tx.abort();
              return;
            }
            try {
              committedMarker = buildCommitMarker(nextCommitId,
                previousMarker ? previousMarker.commitId : null, nextFingerprint,
                previousMarker, legacyLocalFingerprint, legacySplitFingerprint);
              rememberPriorMirror(committedMarker, localSources.state);
              if (snapshotPlan) snapshotPlan.blobs.forEach(function (blob, id) { blobs.set(id, blob); });
              writePhotos(tx, blobs, snapshotPlan ? preparedItems.concat(snapshotPlan.value.items) : preparedItems,
                currentSource.items || [], function () {
                if (snapshotPlan) writeSnapshot(tx, JSON.stringify(snapshotPlan.value));
                writeMain(tx, payload, committedMarker);
              });
            } catch (error) { tx.abort(); }
          };
        } catch (error) {
          if (tx) {
            tx.onabort = function () { finishWrite(false, 'unreadable'); };
            tx.abort();
          } else {
            verifyIdbMain(db, function (verifiedStatus) { finishWrite(false, verifiedStatus); });
          }
        }
      });
    }
    if (heldLock) write(heldLock.locked, heldLock.release);
    else withWriteLock(write, function () {
      showStorageWriteWarning('无法取得跨页面写入锁，本次保存已暂停。请重试。');
      finish('blocked');
    });
  }

  function saveProtocol2Main(silent, onComplete, retry, heldLock, snapshotPlan, backupMetadata,
      expectedRecoveryPoint) {
    var st = MP.state;
    var validMemory = Array.isArray(st.medicalRecords) &&
      Storage.inspectDataSource('state', valueRecord(st, true)).status === 'complete';
    if (validMemory) {
      var existingMedicalIds = new Set((protocol2Data && protocol2Data.medicalRecords || []).map(function (row) {
        return row.id;
      }));
      validMemory = st.medicalRecords.every(function (row) {
        return existingMedicalIds.has(row.id) || (Array.isArray(row.attachmentIds) &&
          !Object.hasOwn(row, medicalOmissionField) && row.attachmentIds.every(function (id) {
            return stagedAttachmentRecords.has(id);
          }));
      });
    }
    if (!protocol2Writable || !validMemory || loading) {
      recoveryRequiresConfirmation = Boolean(snapshotPlan || expectedRecoveryPoint);
      if (typeof onComplete === 'function') onComplete(false, 'blocked');
      return;
    }
    var previousContent = memoryContent();
    var nowTs = retry ? memoryRevision : Math.max(Date.now(), memoryRevision + 1,
      committedRevision + 1, (st.settings.lastSavedAt || 0) + 1);
    memoryRevision = nowTs;
    savesInFlight++;
    if (!silent) st.settings.unsavedChangesCount = (Number(st.settings.unsavedChangesCount) || 0) + 1;
    st.settings.lastSavedAt = nowTs;
    st.settings.schemaVersion = MP.SCHEMA_VERSION;
    st.settings.lsSlimMode = false;
    if (backupMetadata) Object.assign(st.settings, backupMetadata);
    var inputItems = st.items.slice();
    var inputPhotos = new Map(inputItems.map(function (item) { return [item, MP.getItemImages(item)]; }));
    var blobs = new Map();
    var preparedItems;
    try { preparedItems = preparePhotos(inputItems, blobs, new Map(), true, true); }
    catch (error) {
      savesInFlight--;
      recoveryRequiresConfirmation = Boolean(snapshotPlan || expectedRecoveryPoint);
      if (typeof onComplete === 'function') onComplete(false, 'failed');
      reportPhotoError(error.message);
      renderSaveProtection();
      return;
    }
    var source = global.structuredClone({
      items: preparedItems,
      logs: st.logs,
      stockHistory: st.stockHistory,
      cats: st.cats,
      weightRecords: st.weightRecords,
      medicalRecords: st.medicalRecords,
      settings: Object.assign({}, st.settings, {lsSlimMode: false})
    });
    var snapshotValue = snapshotPlan && snapshotPlan.value;
    var options = {
      snapshot: snapshotValue,
      snapshotBlobs: snapshotPlan && snapshotPlan.blobs,
      expectedSnapshot: snapshotPlan || expectedRecoveryPoint,
      heldLock: heldLock
    };
    writeProtocol2Source(source, blobs, protocol2Data && protocol2Data.items, options,
      function (ok, outcome, error) {
        savesInFlight--;
        if (ok && nowTs === memoryRevision) {
          adoptCommittedPhotoIds(st.items, inputItems, preparedItems, inputPhotos);
        }
        if (ok) {
          recoveryRequiresConfirmation = false;
          committedRevision = nowTs;
          fullRevision = nowTs;
          indexedFullRevision = nowTs;
          if (outcome === 'idb-with-reference') slimRevision = nowTs;
          lastFullContent = memoryContent(source);
          // 后面还有一次保存在排队：新改的内容由它写入，成不成也由它决定，这里先不报失败。
          if (!savesInFlight) sessionProtected = trustedMemory && memoryContent() !== lastFullContent;
          saveOutcome = outcome;
          if (retry) photoReadOnly = false;
          if (snapshotPlan) rememberSnapshot(snapshotPlan.value);
          if (blobs.size && MP.UI && MP.UI.refreshPhotoViews) MP.UI.refreshPhotoViews();
          announceCommit();
          showStorageWriteWarning(outcome === 'idb-full'
            ? '已完整保存至 IndexedDB，本地精简备用副本更新失败。' : '');
        } else if (nowTs === memoryRevision) {
          recoveryRequiresConfirmation = Boolean(snapshotPlan || expectedRecoveryPoint);
          saveOutcome = outcome;
          sessionProtected = trustedMemory && (sessionProtected || previousContent !== lastFullContent);
          if (outcome === 'conflict') {
            protocol2Writable = false;
            photoReadOnly = true;
            st.storageHealth.writeConflict = true;
          }
          if (error) showStorageWriteWarning('这次没有存上，之前存好的数据没受影响。' +
            (['UnknownError', 'AbortError'].includes(error.name) || error.aborted ? '写入被系统中断了，请点「重试完整保存」。' : error.message ? ' ' + error.message : ''));
        }
        flushExternalCheck();
        renderSaveProtection();
        if (typeof onComplete === 'function') onComplete(ok, outcome, nowTs);
      });
  }

  function safeJsonParse(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function snapshotTime(snapshot) {
    return snapshot ? Number(snapshot.savedAtMs) ||
      Date.parse(String(snapshot.savedAt || '').replace(' ', 'T')) || 0 : 0;
  }

  function localSnapshotStillMatches(expected) {
    var local = checkSnapshotRecord(readLocalValue(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, 'object'), true);
    return (local.status === 'valid' || local.status === 'absent') &&
      stableJson(local.value) === stableJson(expected);
  }

  function snapshotStillMatches(request, indexed, local) {
    var current = checkSnapshotRecord(readStoredValue(request.result, 'object'));
    return (current.status === 'valid' || current.status === 'absent') &&
      stableJson(current.value) === stableJson(indexed) && localSnapshotStillMatches(local);
  }

  function newestRestoreSnapshot(indexed, local) {
    if (!indexed || indexed.referenceOnly || !Array.isArray(indexed.items)) indexed = null;
    if (!local || local.referenceOnly || !Array.isArray(local.items)) local = null;
    if (!indexed || !local) return indexed || local;
    return snapshotTime(local) > snapshotTime(indexed) ? local : indexed;
  }

  function readStoredValue(raw, shape) {
    if (raw === undefined) return { status: 'absent', value: null };
    var value;
    try {
      if (typeof raw !== 'string') throw new TypeError('Invalid stored value');
      value = JSON.parse(raw);
    } catch (error) {
      return { status: 'invalid', problem: 'parse', value: null, raw: raw };
    }
    if (shape === 'array' ? !Array.isArray(value) :
        (!value || typeof value !== 'object' || Array.isArray(value))) {
      return { status: 'invalid', problem: 'structure', value: null, raw: raw };
    }
    return { status: 'valid', value: value, raw: raw };
  }

  function readLocalValue(key, shape) {
    try {
      var raw = global.localStorage.getItem(key);
      return raw === null ? { status: 'absent', value: null } : readStoredValue(raw, shape);
    } catch (error) {
      return { status: 'error', problem: 'read', value: null };
    }
  }

  function checkSnapshotRecord(record, local) {
    if (record.status !== 'valid') return record;
    var referenceSettings = record.value.settings;
    var referenceSchema = referenceSettings && ['current', 'historical'].includes(schemaState(referenceSettings));
    var referenceOnly = record.value.referenceOnly === true && referenceSchema && referenceSettings.lsSlimMode === true;
    var report = Storage.inspectDataSource(referenceOnly ? 'state' : 'snapshot', record);
    var wrongCarrier = referenceOnly ? !local : local && record.value.settings &&
      record.value.settings.schemaVersion === MP.SCHEMA_VERSION;
    var problem = report.status === 'complete' && !referenceOnly &&
      contentProblem(record.value.items, record.value.logs, record.value.stockHistory, record.value.settings,
        false, record.value.cats, record.value.weightRecords, record.value.medicalRecords);
    if (wrongCarrier || problem || report.status !== 'complete') {
      return { status: 'invalid', problem: report.reason, value: record.value, raw: record.raw };
    }
    return record;
  }

  function schemaState(settings) {
    if (!Object.prototype.hasOwnProperty.call(settings, 'schemaVersion')) return 'unversioned';
    var version = settings.schemaVersion;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version <= 0) return 'invalid';
    if (version === 3 || version === 4 || version === 5) return 'historical';
    if (version === MP.SCHEMA_VERSION) return 'current';
    return version > MP.SCHEMA_VERSION ? 'future' : 'unsupported';
  }

  function supportedSchema(state) {
    return ['unversioned', 'historical', 'current'].includes(state);
  }

  function valueRecord(value, object) {
    var valid = object ? value && typeof value === 'object' && !Array.isArray(value) : Array.isArray(value);
    return { status: valid ? 'valid' : 'invalid', problem: valid ? '' : 'structure', value: value };
  }

  Storage.inspectDataSource = function (kind, input) {
    var names = ['items', 'settings', 'logs', 'stockHistory'];
    var records;
    var value;
    var legacyArray = false;
    if (kind === 'split') {
      records = input;
    } else {
      if (input.status !== 'valid') {
        return { status: input.status === 'absent' ? 'absent' : 'unsafe',
          reason: input.problem || input.status, versionState: 'unavailable', input: input };
      }
      value = input.value;
      legacyArray = kind === 'backup' && Array.isArray(value);
      if (legacyArray) {
        records = [valueRecord(value), valueRecord({}, true), valueRecord([]), valueRecord([])];
      } else {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          return { status: 'unsafe', reason: 'structure', versionState: 'unavailable', input: input };
        }
        records = names.map(function (name, index) {
          return Object.prototype.hasOwnProperty.call(value, name) ? valueRecord(value[name], index === 1)
            : { status: 'absent', value: null };
        });
        var hasCats = Object.prototype.hasOwnProperty.call(value, 'cats');
        var hasWeights = Object.prototype.hasOwnProperty.call(value, 'weightRecords');
        var hasMedical = Object.prototype.hasOwnProperty.call(value, 'medicalRecords');
        if (hasCats !== hasWeights || (kind === 'state' && value.settings &&
            value.settings.schemaVersion === MP.SCHEMA_VERSION && !hasCats) || (hasMedical && !hasCats)) {
          return { status: 'unsafe', reason: 'partial', versionState: 'current', input: input };
        }
        if (hasCats) {
          records.push(valueRecord(value.cats), valueRecord(value.weightRecords));
        }
        if (hasMedical) records.push(valueRecord(value.medicalRecords));
      }
    }
    var state = records[1].status === 'valid' ? schemaState(records[1].value) : 'unavailable';
    var reason = '';
    if (records.some(function (record) { return record.status === 'error'; })) reason = 'read';
    else if (records.some(function (record) { return record.status === 'invalid'; })) {
      reason = records.some(function (record) { return record.problem === 'parse'; }) ? 'parse' : 'structure';
    } else if (records.some(function (record) { return record.status !== 'valid'; })) reason = 'partial';
    else if (!supportedSchema(state)) reason = 'version';
    else if ([0, 2, 3, 4, 5, 6].some(function (index) {
      return records[index] && records[index].status === 'valid' && hasInvalidRows(records[index].value);
    })) reason = 'rows';
    else if (hasDamagedPhotos(records[0].value)) reason = 'photos';
    else if (state === 'current' && kind === 'split' && records[1].value.lsSlimMode === true) reason = 'slim';
    else if (state === 'current' && (kind === 'split' || kind === 'snapshot' ||
        (kind === 'state' && value.commitId)) &&
        records[0].value.some(function (row) { return !Array.isArray(row.photoIds); })) reason = 'photos';
    else if ((kind === 'snapshot' || kind === 'backup') && records[1].value.lsSlimMode === true) reason = 'slim';
    var compatibleProtocol1PhotoState = ['split', 'state', 'snapshot'].includes(kind) && state === 'historical' &&
      records[1].value.schemaVersion === MP.SCHEMA_VERSION - 1;
    if (reason === '' && (kind === 'backup' || (state !== 'current' && !compatibleProtocol1PhotoState)) &&
        records[0].value.some(function (row) {
          return row.photoIds !== undefined || MP.getItemImages(row).some(function (src) {
            return src.startsWith(MP.PHOTO_REF_PREFIX);
          });
        })) reason = 'photos';
    if (kind === 'backup' && !legacyArray) {
      if (state === 'current') reason = 'version';
      if (Object.prototype.hasOwnProperty.call(value, 'version') &&
          ![1, 2, 3, 4].includes(value.version)) reason = 'container-version';
      if (Object.prototype.hasOwnProperty.call(value, 'schemaVersion')) {
        var outer = schemaState(value);
        if (!supportedSchema(outer) || outer === 'current') reason = 'version';
        else if (state !== 'unversioned' && state !== 'unavailable' &&
            value.schemaVersion !== records[1].value.schemaVersion) reason = 'version-conflict';
      }
      if (!reason && records.length > 4 &&
          contentProblem([], [], [], records[1].value, false, records[4].value, records[5].value,
            records[6] && records[6].value)) reason = 'profile';
    }
    if (!reason && records[6] &&
        contentProblem(records[0].value, records[2].value, records[3].value, records[1].value,
          false, records[4].value, records[5].value, records[6].value)) reason = 'medical';
    return {
      status: kind === 'split' && records.every(function (record) { return record.status === 'absent'; })
        ? 'absent' : reason ? 'unsafe' : 'complete',
      reason: reason,
      versionState: state,
      records: records,
      input: input,
      legacyArray: legacyArray
    };
  };

  function rememberIndexedCommit(items, settings, logs, stockHistory) {
    rememberSource('idb', Storage.inspectDataSource('state', valueRecord({
      items: items, settings: settings, logs: logs, stockHistory: stockHistory
    }, true)));
  }

  function sourceWriteStatus(reports, revision, names) {
    if (reports.some(function (report) { return report.status === 'unsafe'; })) return 'unreadable';
    return reports.some(function (report, index) {
      if (report.status !== 'complete') return false;
      var timestamp = report.records[1].value.lastSavedAt;
      if (timestamp > revision) return true;
      var baseline = diskBaseline[names[index]];
      return baseline && timestamp === baseline.revision &&
        stableJson(report.records.map(function (record) { return record.value; })) !== baseline.content;
    }) ? 'conflict' : 'ok';
  }

  function hasDamagedPhotos(items) {
    function invalidReference(image) {
      return image != null && image !== '' && (typeof image !== 'string' || image.length <= 20);
    }
    return items.some(function (item) {
      if (!item || typeof item !== 'object') return false;
      if (item.photoIds !== undefined) return !Array.isArray(item.photoIds) ||
        item.photoIds.length > MP.MAX_ITEM_IMAGES || item.photoIds.some(function (id) { return !MP.isPhotoId(id); }) ||
        ['images', 'imageData', 'image'].some(function (key) { return item[key] !== undefined; });
      if (Object.prototype.hasOwnProperty.call(item, 'images') &&
          (!Array.isArray(item.images) || item.images.length > MP.MAX_ITEM_IMAGES)) return true;
      return Array.isArray(item.images) ? item.images.some(function (src) {
        return typeof src !== 'string' || src.length <= 20;
      }) : invalidReference(item.imageData || item.image);
    });
  }

  function hasInvalidRows(rows) {
    return rows.some(function (row) { return !row || typeof row !== 'object' || Array.isArray(row); });
  }

  function checkMainBaseline(read) {
    var main = inspectMain(read);
    if (main.marker.status === 'fenced') return { status: 'unreadable', newerCommit: false };
    var status = sourceWriteStatus([main.report], committedRevision, ['idb']);
    var source = main.source;
    var fingerprint = sourceFingerprint(source);
    var marker = main.marker;
    var local = inspectLocalMainSources();
    var localStatus = sourceWriteStatus([local.split, local.state], committedRevision, ['split', 'local']);
    var coherent = marker.status === 'valid' && localStatus !== 'unreadable' &&
      mainMatchesMarker(marker.value, fingerprint, local);
    var newerCommit = coherent && marker.value.commitId !== committedCommitId &&
      (marker.value.parentCommitId === committedCommitId ||
       (committedCommitId !== null && marker.value.mirrorCommitId === committedCommitId));
    if (status === 'unreadable' || localStatus === 'unreadable' || marker.status === 'invalid') status = 'unreadable';
    else if (status !== 'ok' || localStatus !== 'ok' ||
        (marker.status === 'valid' ? !coherent || marker.value.commitId !== committedCommitId
          : legacySourcesChanged(fingerprint, local))) status = 'conflict';
    return { status: status, newerCommit: newerCommit, marker: marker.value, local: local, source: source };
  }

  function verifyIdbMain(db, callback, insideTransaction, inspectSnapshot) {
    try {
      var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
      var read = requestMain(tx);
      var snapshot = inspectSnapshot && requestSnapshot(tx);
      if (insideTransaction) read.marker.onsuccess = function () {
        try {
          var result = checkMainBaseline(read);
          insideTransaction(result.status, result.newerCommit);
        } catch (error) { /* Auxiliary storage is optional. */ }
      };
      tx.oncomplete = function () {
        var result = checkMainBaseline(read);
        var snapshotChanged = snapshot && stableJson(readStoredValue(snapshot.result, 'object').value) !== snapshotBaseline;
        callback(result.status, result.newerCommit, snapshotChanged);
      };
      tx.onabort = function () { callback('unreadable'); };
    } catch (error) {
      callback('unreadable');
    }
  }

  function permitMainWrite(status, duringRestore, newerCommit) {
    if (status === 'unreadable') {
      protectData('本地保存未完成：主数据无法读取、版本不受支持或数据不完整，当前修改未写入。请勿清除浏览器数据。');
      return false;
    }
    if (status === 'conflict' || MP.state.storageHealth.writeConflict) {
      markStorageConflict(newerCommit);
      return false;
    }
    return !writeBlockMessage(false, duringRestore);
  }

  function verifyMainForWrite(callback, duringRestore) {
    if (Storage.inspectDataSource('state', valueRecord(MP.state, true)).status !== 'complete') {
      permitMainWrite('unreadable');
      callback(false);
      return;
    }
    if (protocol2Writable) {
      Storage.openIDB(function (db) {
        if (!db) {
          permitMainWrite('unreadable', duringRestore);
          callback(false);
          return;
        }
        if (writeBlockMessage(true, duringRestore)) {
          callback(false);
          return;
        }
        callback(true, db);
      });
      return;
    }
    if (!writeBlockMessage(true, duringRestore) && localWriteStatus(committedRevision) === 'unreadable') {
      permitMainWrite('unreadable', duringRestore);
      callback(false);
      return;
    }
    if (writeBlockMessage(true, duringRestore)) { callback(false); return; }
    Storage.openIDB(function (db) {
      if (!db) {
        permitMainWrite('unreadable');
        callback(false);
        return;
      }
      verifyIdbMain(db, function (status, newerCommit) {
        if (!permitMainWrite(status, duringRestore, newerCommit) || !permitMainWrite(localWriteStatus(committedRevision), duringRestore)) {
          callback(false);
          return;
        }
        callback(true, db);
      });
    });
  }

  var externalState = '';
  var newerSnapshot = false;
  var deferredExternalCheck = false;
  var authorityNotice = {};
  var externalAuthorityCheckGeneration = 0;
  var externalAuthorityCheckController = null;

  function observeExternalAuthorityChange() {
    authorityNotice = {};
    Storage.checkExternalUpdate();
  }

  function flushExternalCheck() {
    if (!deferredExternalCheck || loading || savesInFlight || pendingRestore) return;
    deferredExternalCheck = false;
    global.setTimeout(Storage.checkExternalUpdate, 0);
  }

  Storage.checkExternalUpdate = function () {
    if (loading || savesInFlight || pendingRestore) { deferredExternalCheck = true; return; }
    if (photoReadOnly || MP.state.storageHealth.writeConflict) return;
    if (protocol2Writable) {
      var generation = ++externalAuthorityCheckGeneration;
      if (externalAuthorityCheckController) externalAuthorityCheckController.abort();
      var controller;
      try { controller = new global.AbortController(); }
      catch (error) {
        protocol2Writable = false;
        photoReadOnly = true;
        authorityReadResult = null;
        MP.state.storageHealth.authorityReadStatus = 'reader-unavailable';
        markStorageConflict(false);
        showStorageWriteWarning('无法核对协议 2 外部更新，已暂停写入以保护当前数据。' +
          (error && error.message ? ' ' + error.message : ''));
        return;
      }
      externalAuthorityCheckController = controller;
      var baseMarkerText = protocol2MarkerText;
      var baseEvidenceText = protocol2EvidenceText;
      var baseCommitId = committedCommitId;
      function currentCheck() {
        return generation === externalAuthorityCheckGeneration &&
          externalAuthorityCheckController === controller && !controller.signal.aborted;
      }
      function finishCheck() {
        if (externalAuthorityCheckController === controller) externalAuthorityCheckController = null;
      }
      function failProtocol2Check(status, detail) {
        if (!currentCheck()) return;
        finishCheck();
        protocol2Writable = false;
        photoReadOnly = true;
        authorityReadResult = null;
        MP.state.storageHealth.authorityReadStatus = status;
        markStorageConflict(false);
        showStorageWriteWarning('无法核对协议 2 外部更新（' + status + '），已暂停写入以保护当前数据。' +
          (detail ? ' ' + detail : ''));
      }
      function failSnapshotCheck() {
        snapshotUnsafe = true;
        showStorageWriteWarning('无法核对其他页面的恢复快照，已暂停恢复点操作。');
        renderSaveProtection();
      }
      Storage.openIDB(function (db) {
        if (!currentCheck()) return;
        if (!db) { failProtocol2Check('database-unavailable'); return; }
        loadProtocol2(db, controller.signal).then(function (result) {
          if (!currentCheck()) return;
          if (db !== dbInstance || baseMarkerText !== protocol2MarkerText ||
              baseEvidenceText !== protocol2EvidenceText || baseCommitId !== committedCommitId) {
            finishCheck();
            deferredExternalCheck = true;
            flushExternalCheck();
            return;
          }
          if (!completeProtocol2Result(result) || !result.isCurrent()) {
            failProtocol2Check(result && result.status || 'integrity-error');
            return;
          }
          var authority = result.authority;
          if (result.commitId !== baseCommitId) {
            finishCheck();
            var dirty = sessionProtected || (trustedMemory && memoryContent() !== lastFullContent);
            if (dirty) markStorageConflict(true);
            else loadMain(null, { retry: true }, false);
            return;
          }
          if (authority.markerText !== baseMarkerText || authority.evidenceText !== baseEvidenceText ||
              result.rootId !== protocol2Marker.rootId || result.rootDigest !== protocol2Marker.rootDigest) {
            failProtocol2Check('authority-changed-without-new-commit');
            return;
          }
          var tx;
          try {
            tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
            var store = tx.objectStore(MP.IDB_CONFIG.STORE);
            var snapshotRequest = requestSnapshot(tx, store);
            var markerRequest = requestMainMarker(store);
            var floorRequest = requestAuthorityFloor(store);
            var evidenceRequest = store.get(migrationEvidenceKey);
            tx.oncomplete = function () {
              if (!currentCheck()) return;
              if (floorRequest.result !== 2 || markerRequest.result !== baseMarkerText ||
                  evidenceRequest.result !== baseEvidenceText) {
                finishCheck();
                deferredExternalCheck = true;
                flushExternalCheck();
                return;
              }
              finishCheck();
              var snapshot = inspectSnapshotRequest(snapshotRequest);
              if (snapshot.status === 'invalid' || snapshot.status === 'error') {
                failSnapshotCheck();
                return;
              }
              if (!snapshotUnsafe && snapshotBaseline !== undefined &&
                  stableJson(snapshot.value) !== snapshotBaseline) {
                newerSnapshot = true;
                showStorageWriteWarning('其他页面已更新保护快照，请读取最新数据后再确认快照操作。');
                renderSaveProtection();
              }
            };
            tx.onabort = function () {
              if (!currentCheck()) return;
              finishCheck();
              failSnapshotCheck();
            };
          } catch (error) {
            finishCheck();
            failSnapshotCheck();
          }
        }).catch(function (error) {
          failProtocol2Check('reader-error', error && error.message);
        });
      });
      return;
    }
    if (protocol1Fenced) {
      loadMain(null, { retry: true }, false);
      return;
    }
    var base = committedCommitId;
    Storage.openIDB(function (db) {
      if (!db) return;
      verifyIdbMain(db, function (status, newerCommit, snapshotChanged) {
        if (loading || savesInFlight || pendingRestore || base !== committedCommitId) {
          deferredExternalCheck = true;
          flushExternalCheck();
          return;
        }
        if (protocol1Fenced) loadMain(null, { retry: true }, false);
        else if (status !== 'ok') markStorageConflict(newerCommit);
        else if (!snapshotUnsafe && snapshotChanged) {
          newerSnapshot = true;
          showStorageWriteWarning('其他页面已更新保护快照，请读取最新数据后再确认快照操作。');
          renderSaveProtection();
        }
      }, null, true);
    });
  };

  function markStorageConflict(newerCommit) {
    var dirty = sessionProtected || (trustedMemory && memoryContent() !== lastFullContent);
    externalState = !newerCommit ? 'conflict' : dirty ? 'dirty' : 'updated';
    MP.state.storageHealth.writeConflict = true;
    sessionProtected = dirty;
    saveOutcome = 'blocked';
    showStorageWriteWarning(externalState === 'updated' ? '其他页面已更新数据，请读取最新数据。' :
      externalState === 'dirty' ? '其他页面已更新数据。当前页面存在未保存修改。' :
        '检测到存储数据冲突，请查看数据来源。');
    renderSaveProtection();
  }

  Storage.watchExternalUpdates = function () {
    if (typeof global.BroadcastChannel === 'function') {
      try {
        storageChannel = new global.BroadcastChannel('meow-pantry-storage');
        storageChannel.onmessage = function (event) {
          if (event.data === 'committed') observeExternalAuthorityChange();
          else Storage.checkExternalUpdate();
        };
      } catch (error) { /* Commit checks also run without notifications. */ }
    }
    global.addEventListener('storage', function (event) {
      var keys = MP.STORAGE_KEYS;
      if (event.key === null || [keys.LOCAL_STATE, keys.ITEMS, keys.SETTINGS, keys.LOGS, keys.STOCK_HISTORY,
        keys.PRE_RESTORE_SNAPSHOT].includes(event.key)) observeExternalAuthorityChange();
    });
    global.addEventListener('pageshow', Storage.checkExternalUpdate);
  };

  function sourceTimestamp(source) {
    var time = source.settings && source.settings.lastSavedAt;
    return typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : 0;
  }

  function stableJson(value) {
    if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
    if (value && typeof value === 'object') {
      return '{' + Object.keys(value).sort().filter(function (key) {
        return value[key] !== undefined;
      }).map(function (key) {
        return JSON.stringify(key) + ':' + stableJson(value[key]);
      }).join(',') + '}';
    }
    return JSON.stringify(value);
  }

  function clearContentConflict(left, right, slim) {
    function byId(rows, normalize) {
      if (!Array.isArray(rows) || rows.some(function (row) {
        return !row || typeof row.id !== 'string' || !row.id;
      })) return null;
      return rows.map(function (row) {
        return normalize(row);
      }).sort(function (a, b) { return a.id.localeCompare(b.id); });
    }
    var leftItems = left.items;
    if (slim && Array.isArray(leftItems) && Array.isArray(right.items)) {
      var rightById = new Map(right.items.filter(function (row) { return row && row.id; }).map(function (row) {
        return [row.id, row];
      }));
      leftItems = leftItems.map(function (row) {
        if (!row || Array.isArray(row.images) || row.imageData || row.image || !rightById.has(row.id)) return row;
        return Object.assign({}, row, { images: MP.getItemImages(rightById.get(row.id)) });
      });
    }
    var comparableLeft = Object.assign({}, left, { items: leftItems });
    var kinds = [
      ['items', function (row) {
        var normalized = Object.assign({}, row);
        if (photoAliasConflict(row)) return normalized;
        normalized.images = MP.getItemImages(row);
        delete normalized.imageData;
        delete normalized.image;
        return normalized;
      }],
      ['logs', function (row) { return row; }],
      ['stockHistory', function (row) { return row; }]
    ];
    var uncertain = false;
    var conflict = kinds.some(function (kind) {
      var a = byId(comparableLeft[kind[0]], kind[1]);
      var b = byId(right[kind[0]], kind[1]);
      if (!a || !b) { uncertain = true; return false; }
      return stableJson(a) !== stableJson(b);
    });
    if (!conflict && left.settings && right.settings) {
      conflict = Array.from(new Set(Object.keys(left.settings).concat(Object.keys(right.settings)))).some(function (key) {
        return !['lastSavedAt', 'lsSlimMode', 'schemaVersion', 'pantryHistoryHintSeen', 'pantryStatusHintSeen'].includes(key) &&
          stableJson(left.settings[key]) !== stableJson(right.settings[key]);
      });
    }
    return conflict ? 'conflict' : uncertain ? 'unknown' : 'equal';
  }

  function checkStoredPhotoKeys(db, items, snapshot, commitId, fingerprint, callback) {
    try {
      var tx = photoTransaction(db, 'readonly');
      var authorityStore = tx.objectStore(MP.IDB_CONFIG.STORE);
      var floor = requestAuthorityFloor(authorityStore);
      var commit = requestMainMarker(authorityStore);
      var store = tx.objectStore(MP.IDB_CONFIG.PHOTOS);
      var mainComplete = false;
      var snapshotComplete = false;
      checkPhotoKeys(store, photoIds(items), function (complete) { mainComplete = complete; });
      checkPhotoKeys(store, photoIds(snapshot ? snapshot.items : []), function (complete) { snapshotComplete = complete; });
      tx.oncomplete = function () {
        var marker = inspectProtocolMarker(floor, commit);
        var stable = commitId === null ? marker.status === 'absent' :
          marker.status === 'valid' && marker.value.commitId === commitId && marker.value.fingerprint === fingerprint;
        callback(mainComplete, snapshotComplete, marker.status === 'fenced', !stable, marker.reason);
      };
      tx.onabort = function () { callback(false, false); };
    } catch (error) { callback(false, false); }
  }

  function snapshotReferenceMirror(snapshot) {
    return Object.assign({}, snapshot, {
      referenceOnly: true,
      cats: Array.isArray(snapshot.cats) ? snapshot.cats : [],
      weightRecords: Array.isArray(snapshot.weightRecords) ? snapshot.weightRecords : [],
      items: snapshot.items.map(function (item) {
        var metadata = Object.assign({}, item);
        delete metadata.photoIds;
        return metadata;
      }),
      settings: Object.assign({}, snapshot.settings, { lsSlimMode: true })
    });
  }

  async function migratePhotoStorage(db, source, indexedSnapshot, localSnapshot, rawMain, markerReport,
      localRecords, localStateReport, callback) {
    var normalizedProtocol1Photos = source.settings.schemaVersion === MP.SCHEMA_VERSION - 1 &&
      source.items.every(function (item) {
        return Array.isArray(item.photoIds) &&
          !['images', 'imageData', 'image'].some(function (key) {
            return Object.prototype.hasOwnProperty.call(item, key);
          });
      });
    var migrateMain = source.settings.schemaVersion !== MP.SCHEMA_VERSION && !normalizedProtocol1Photos;
    var selectedSnapshot = newestRestoreSnapshot(
      indexedSnapshot.status === 'valid' ? indexedSnapshot.value : null,
      localSnapshot.status === 'valid' ? localSnapshot.value : null);
    var migrateSnapshot = selectedSnapshot && !snapshotUnsafe &&
      (selectedSnapshot !== indexedSnapshot.value || selectedSnapshot.settings.schemaVersion !== MP.SCHEMA_VERSION);
    if (!migrateMain && !migrateSnapshot) { callback(true, source, selectedSnapshot, ''); return; }

    var blobs = new Map();
    var seen = new Map();
    var next = source;
    var nextSnapshot = selectedSnapshot;
    try {
      if (migrateMain) next = Object.assign({}, source, {
        items: preparePhotos(source.items, blobs, seen),
        settings: Object.assign({}, source.settings, {
          schemaVersion: Math.max(1, MP.SCHEMA_VERSION - 1), lsSlimMode: false
        })
      });
    } catch (error) { callback(false, source, selectedSnapshot, error.message); return; }
    if (migrateSnapshot) {
      var snapshotBlobs = new Map();
      try {
        nextSnapshot = Object.assign({}, selectedSnapshot, {
          items: preparePhotos(selectedSnapshot.items, snapshotBlobs, new Map(seen)),
          cats: Array.isArray(selectedSnapshot.cats) ? selectedSnapshot.cats : [],
          weightRecords: Array.isArray(selectedSnapshot.weightRecords) ? selectedSnapshot.weightRecords : [],
          settings: Object.assign({}, selectedSnapshot.settings, { schemaVersion: MP.SCHEMA_VERSION, lsSlimMode: false })
        });
        for (var src of new Set(selectedSnapshot.items.flatMap(MP.getItemImages))) {
          await decodePhoto(src);
        }
        snapshotBlobs.forEach(function (blob, id) { blobs.set(id, blob); });
      } catch (error) {
        snapshotUnsafe = true;
        migrateSnapshot = false;
        nextSnapshot = null;
      }
    }
    if (!migrateMain && !migrateSnapshot) { callback(true, source, nextSnapshot, ''); return; }

    var previousMarker = markerReport.value;
    var marker = migrateMain && buildCommitMarker(newCommitId(), previousMarker ? previousMarker.commitId : null,
      sourceFingerprint(next), previousMarker, legacyLocalFingerprint, legacySplitFingerprint);
    if (marker) rememberPriorMirror(marker, localStateReport);

    withWriteLock(function (locked, release) {
      function fail() {
        release();
        callback(false, source, selectedSnapshot, '照片迁移未完成，原数据已保留。请重新打开应用重试。');
      }
      var tx;
      try {
        tx = photoTransaction(db, 'readwrite');
        var read = requestMain(tx);
        var snapshotRequest = requestSnapshot(tx);
        tx.onabort = fail;
        snapshotRequest.onsuccess = function () {
          var localKeys = mainFields.map(function (field) { return mainKeys[field]; })
            .concat(MP.STORAGE_KEYS.LOCAL_STATE, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
          var unchangedLocal = localKeys.every(function (key, index) {
            var current = readLocalValue(key, index === 1 || index >= 4 ? 'object' : 'array');
            if (index === 5 && !migrateSnapshot) return true;
            var previous = index === 5 ? localSnapshot : localRecords[index];
            return current.status !== 'error' && previous.status !== 'error' && current.raw === previous.raw;
          });
          if (inspectProtocolMarker(read.floor, read.marker).status === 'fenced' ||
              !unchangedLocal || rawMainValues(read).some(function (value, index) { return value !== rawMain[index]; }) ||
              (migrateSnapshot && snapshotRequest.result !== indexedSnapshot.raw)) { tx.abort(); return; }
          try {
            writePhotos(tx, blobs, next.items.concat(migrateSnapshot ? nextSnapshot.items : []), [], function () {
              if (migrateMain) writeMain(tx, serializeMain({
                items: next.items, settings: next.settings, logs: next.logs, stockHistory: next.stockHistory
              }), marker);
              if (migrateSnapshot) writeSnapshot(tx, JSON.stringify(nextSnapshot));
            });
          } catch (error) { tx.abort(); }
        };
        tx.oncomplete = function () {
          if (migrateMain) {
            committedCommitId = marker.commitId;
            committedFingerprint = marker.fingerprint;
            indexedFullRevision = sourceTimestamp(next);
            rememberIndexedCommit(next.items, next.settings, next.logs, next.stockHistory);
          }
          syncMirrors(db, locked, migrateMain ? next : null, marker, migrateSnapshot && {
            value: nextSnapshot, previous: localSnapshot.value
          }, function (mirrored) {
            if (migrateMain) {
              MP.state.storageHealth.lsAvailable = mirrored;
              announceCommit();
            }
            release();
            callback(true, next, nextSnapshot, migrateMain && !mirrored
              ? '已迁移 IndexedDB 照片，本地精简备用副本更新失败。' : '');
          });
        };
      } catch (error) { if (tx) tx.abort(); else fail(); }
    }, function () { callback(false, source, selectedSnapshot, '无法取得迁移写入锁，请重新打开应用。'); });
  }

  Storage.getPreviewSources = function () {
    if (protocol1Fenced && !protocol2Writable) {
      return { items: '无法核对', logs: '无法核对', stockHistory: '无法核对', settings: '无法核对', mixed: true };
    }
    if (previewSources || !photoReadOnly || photoPause) return previewSources;
    var source = '本页内存数据（未重新核对）';
    return { items: source, logs: source, stockHistory: source, settings: source, mixed: true };
  };

  Storage.loadFromStorage = function (done, options) {
    loadMain(done, options, false);
  };

  function loadMain(done, options, confirmedReread, recheckingInvalidatedCandidate) {
    if ((loading && confirmedReread) || (sessionProtected && !confirmedReread) || retrying || savesInFlight || pendingRestore) {
      if (typeof done === 'function') done(false);
      return;
    }
    var callback = done;
    var settled = false;
    done = function (ok) {
      if (settled) return;
      settled = true;
      if (typeof callback === 'function') callback(ok);
    };
    var readGeneration = ++startupReadGeneration;
    var startupNotice = authorityNotice;
    var startupConnection = null;
    invalidateAuthorityRead();
    var priorPreview = previewSources;
    loading = true;
    if (!confirmedReread) indexedFullRevision = 0;
    if (!confirmedReread) trustedMemory = false;
    committedCommitId = null;
    committedFingerprint = null;
    protocol2Writable = false;
    protocol2Marker = null;
    protocol2MarkerText = '';
    protocol2Evidence = null;
    protocol2EvidenceText = '';
    protocol2Data = null;
    protocol2Authority = null;
    legacyLocalFingerprint = null;
    legacySplitFingerprint = null;
    photoReadOnly = false;
    clearPhotoPause();
    previewSources = null;
    renderSaveProtection();
    var st = MP.state;
    delete st.storageHealth.authorityReadStatus;
    if (!budgetDependency()) {
      finishFencedRead({ status: 'dependency-unavailable' });
      return;
    }
    var lsItems = null;
    var lsSettings = null;
    var lsLogs = null;
    var lsHist = null;
    var lsSnap = null;
    var slimState = null;
    var newerLegacyData = false;
    var hasLocalData = false;
    var localRecords = readLegacyLocalSplit().concat(readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object'));
    var localSnapshot = checkSnapshotRecord(readLocalValue(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, 'object'), true);
    var localReadComplete = localRecords.every(function (record) { return record.status !== 'error'; });
    var localSplitReport = Storage.inspectDataSource('split', localRecords.slice(0, 4));
    var localStateReport = Storage.inspectDataSource('state', localRecords[4]);
    rememberSource('split', localSplitReport);
    rememberSource('local', localStateReport);
    var localProblem = [localSplitReport, localStateReport].some(function (report) {
      return report.status === 'unsafe';
    });
    hasLocalData = localRecords.some(function (record) { return record.status !== 'absent'; }) ||
      localSnapshot.status !== 'absent';
    lsItems = localRecords[0].value;
    lsSettings = localRecords[1].value;
    lsLogs = localRecords[2].value;
    lsHist = localRecords[3].value;
    var localState = localRecords[4].value;
    var validLocalState = localStateReport.status === 'complete';
    if (localState && localState.settings && typeof localState.settings === 'object' &&
        !Array.isArray(localState.settings) && localState.settings.lsSlimMode === true) {
      slimState = localState;
      newerLegacyData = Number(lsSettings && lsSettings.lastSavedAt) > Number(localState.settings.lastSavedAt);
    }
    if (localState && (!localState.settings ||
        Number(localState.settings.lastSavedAt || 0) >= ((lsSettings && lsSettings.lastSavedAt) || 0))) {
      lsItems = Array.isArray(localState.items) ? localState.items : null;
      lsLogs = Array.isArray(localState.logs) ? localState.logs : null;
      lsHist = Array.isArray(localState.stockHistory) ? localState.stockHistory : null;
      lsSettings = localState.settings && typeof localState.settings === 'object' &&
        !Array.isArray(localState.settings) ? localState.settings : null;
    }
    lsSnap = localSnapshot.value;
    st.storageHealth.lsAvailable = localReadComplete;

    function recheckObservedStartupChange() {
      // This startup is handling the observed notice. Do not enqueue it again.
      deferredExternalCheck = false;
      if (recheckingInvalidatedCandidate) {
        finishFencedRead({ status: 'baseline-changed' });
        return;
      }
      loading = false;
      // A new read generation must not make the invalidated candidate usable as a preview.
      loadMain(done, { retry: true }, confirmedReread, true);
    }

    function canDeliverStartup(hasCandidate) {
      if (settled) return false;
      if (readGeneration !== startupReadGeneration) {
        done(false);
        return false;
      }
      if (hasCandidate && startupConnection && startupConnection !== dbInstance) {
        finishFencedRead({ status: 'cancelled' });
        return false;
      }
      // Edit permission and snapshot freshness are independent, even for previews.
      if (hasCandidate && startupNotice !== authorityNotice) {
        recheckObservedStartupChange();
        return false;
      }
      return true;
    }

    function finalizeLoad(chosenItems, chosenLogs, chosenHist, chosenSettings, snapObj, initialized, preserveExact,
      chosenCats, chosenWeightRecords, chosenMedicalRecords) {
      if (!canDeliverStartup(true)) return;
      if (recheckingInvalidatedCandidate && photoReadOnly) {
        finishFencedRead({ status: 'recheck-failed' });
        return;
      }
      loading = false;
      if (confirmedReread) {
        if (photoReadOnly || !Array.isArray(chosenItems)) {
          photoReadOnly = true;
          previewSources = priorPreview;
          renderSaveProtection();
          if (typeof done === 'function') done(false);
          return;
        }
        sessionProtected = false;
        renderSaveProtection();
      }
      if (photoReadOnly && !previewSources) {
        previewSources = {
          items: Array.isArray(chosenItems) ? '本地旧版副本' : '无法核对',
          logs: Array.isArray(chosenLogs) ? '本地旧版副本' : '无法核对',
          stockHistory: Array.isArray(chosenHist) ? '本地旧版副本' : '无法核对',
          settings: chosenSettings ? '本地旧版副本' : '无法核对',
          mixed: !Array.isArray(chosenItems) || !Array.isArray(chosenLogs) ||
            !Array.isArray(chosenHist) || !chosenSettings
        };
      }
      var sourceBanner = global.document.getElementById('storagePreviewSources');
      var sourceText = global.document.getElementById('storagePreviewSourcesText');
      if (sourceBanner && sourceText) {
        sourceBanner.classList.toggle('hidden-view', !photoReadOnly);
        sourceText.textContent = previewSources
          ? '只读预览：商品来自' + previewSources.items + '；记录来自' + previewSources.logs +
            '；流水来自' + previewSources.stockHistory + '；设置来自' + previewSources.settings + '。数据可能不完整。'
          : '';
      }
      if (!photoReadOnly) {
        showStorageWriteWarning(snapshotUnsafe ? '快照不可读取或已损坏，恢复及覆盖快照的操作已暂停。' :
          // Without Web Locks (e.g. the http LAN preview) the optional mirror is skipped by design; not worth a banner.
          referenceMirrorMissing && hasWebLocks() ? 'IndexedDB 主库完整，本地精简备用副本尚未更新。' : '');
      }
      externalState = '';
      recoveryRequiresConfirmation = false;
      newerSnapshot = false;
      flushExternalCheck();
      st.storageHealth.writeConflict = false;
      renderSaveProtection();
      committedRevision = (chosenSettings && Number(chosenSettings.lastSavedAt)) || 0;
      trustedMemory = !photoReadOnly;
      memoryRevision = committedRevision;
      fullRevision = trustedMemory ? committedRevision : indexedFullRevision;
      slimRevision = referenceMirrorPresent ? committedRevision :
        validLocalState && slimState ? sourceTimestamp(slimState) : 0;
      saveOutcome = trustedMemory && Array.isArray(chosenItems)
        ? (referenceMirrorPresent ? 'idb-with-reference' : 'idb-full') : '';
      snapshotBaseline = stableJson(snapObj || null);
      if (snapObj && Array.isArray(snapObj.items)) {
        st.storageHealth.hasPreRestoreSnapshot = true;
        st.storageHealth.preRestoreSnapshotTime = snapObj.savedAt || '';
      } else {
        st.storageHealth.hasPreRestoreSnapshot = false;
        st.storageHealth.preRestoreSnapshotTime = '';
      }
      st.settings = Domain.createDefaultSettings();
      st.cats = Array.isArray(chosenCats) ? global.structuredClone(chosenCats) : [];
      st.weightRecords = Array.isArray(chosenWeightRecords) ? global.structuredClone(chosenWeightRecords) : [];
      st.medicalRecords = Array.isArray(chosenMedicalRecords) ? global.structuredClone(chosenMedicalRecords) : [];
      var protocol2SpecMigration = false;
      if (Array.isArray(chosenItems)) {
        if (preserveExact) {
          st.items = global.structuredClone(chosenItems);
          st.items.forEach(function (item) {
            if (!item || item.category === 'supplies' || !String(item.spec || '').trim() ||
                item.legacySpecInNotes) return;
            var legacyNote = '包装补充：' + item.spec;
            item.notes = String(item.notes || '');
            if (!item.notes.includes(legacyNote)) item.notes += (item.notes ? '；' : '') + legacyNote;
            item.legacySpecInNotes = true;
            protocol2SpecMigration = true;
          });
          st.items.forEach(function (item) {
            if (!item || (item.category !== 'dry' && item.category !== 'freeze') ||
                Number(item.unit_net_weight_g) > 0) return;
            var legacyWeight = Utils.legacyUnitWeight(item.spec, item.unit || MP.CATEGORIES[item.category].defaultUnit);
            if (legacyWeight > 0) {
              item.unit_net_weight_g = legacyWeight;
              protocol2SpecMigration = true;
            }
          });
          st.logs = global.structuredClone(chosenLogs);
          st.stockHistory = global.structuredClone(chosenHist);
          Storage.applyLoadedSettings(chosenSettings);
          Object.keys(chosenSettings).forEach(function (key) {
            Object.defineProperty(st.settings, key, {
              value: chosenSettings[key], enumerable: true, writable: true, configurable: true
            });
          });
        } else {
          st.items = Domain.reconcileBatches(chosenItems, true);
          var hasAnySample = st.items.some(function (x) { return Boolean(x.isSample); });
          var rawLogs = Array.isArray(chosenLogs) ? chosenLogs : (!photoReadOnly && hasAnySample ? Domain.buildSampleLogs() : []);
          st.logs = rawLogs.map(Domain.sanitizeLog).filter(Boolean);
          var rawHist = Array.isArray(chosenHist) ? chosenHist : [];
          st.stockHistory = rawHist.map(Domain.sanitizeStockHistoryEntry).filter(Boolean);
          Storage.applyLoadedSettings(chosenSettings);
          var exportedAt = chosenSettings && chosenSettings.lastJsonExportAt;
          st.settings.lastJsonExportAt = typeof exportedAt === 'string' && Number.isFinite(Date.parse(exportedAt))
            ? exportedAt : '';
          var migratedWeight = chosenItems.some(function (item) {
            return item && (item.category === 'dry' || item.category === 'freeze') &&
              !(Number(item.unit_net_weight_g) > 0) &&
              Utils.legacyUnitWeight(item.spec, item.unit || MP.CATEGORIES[item.category].defaultUnit) > 0;
          });
          var migratedSpec = chosenItems.some(function (item) {
            return item && item.category !== 'supplies' && String(item.spec || '').trim() && !item.legacySpecInNotes;
          });
          if (!initialized && !photoReadOnly && !(options && options.retry) && (migratedWeight || migratedSpec)) Storage.saveToStorage(true);
        }
      } else {
        st.items = [];
        st.logs = Array.isArray(chosenLogs) ? chosenLogs.map(Domain.sanitizeLog).filter(Boolean) : [];
        st.stockHistory = Array.isArray(chosenHist)
          ? chosenHist.map(Domain.sanitizeStockHistoryEntry).filter(Boolean) : [];
        Storage.applyLoadedSettings(chosenSettings);
      }
      if (trustedMemory && !savesInFlight) lastFullContent = memoryContent();
      if (protocol2SpecMigration && protocol2Writable) Storage.saveToStorage(true);
      if (typeof done === 'function') done(true);
      return true;
    }

    function loadProtectedSlim(idbItems, idbSettings, snapshot) {
      if (!slimState) return false;
      var slimTime = Number(slimState.settings.lastSavedAt) || 0;
      var idbTime = (idbSettings && typeof idbSettings.lastSavedAt === 'number') ? idbSettings.lastSavedAt : 0;
      if (Array.isArray(idbItems) && idbTime >= slimTime) return false;
      var hasIdbItems = Array.isArray(idbItems);
      protectPhotos(hasIdbItems, newerLegacyData);
      previewSources = { items: '本地精简副本', logs: '本地精简副本', stockHistory: '本地精简副本',
        settings: '本地精简副本', mixed: false };
      finalizeLoad(slimState.items, slimState.logs, slimState.stockHistory, slimState.settings, snapshot);
      return true;
    }

    function finishFencedRead(result) {
      if (!canDeliverStartup(Boolean(result && result.status === 'complete'))) return;
      loading = false;
      trustedMemory = false;
      snapshotUnsafe = true;
      st.storageHealth.hasPreRestoreSnapshot = false;
      st.storageHealth.preRestoreSnapshotTime = '';
      var status = result ? result.status : 'integrity-error';
      if (recheckingInvalidatedCandidate && status !== 'complete' && startupNotice !== authorityNotice) {
        deferredExternalCheck = false;
        status = 'baseline-changed';
      }
      if (status === 'complete') {
        // Keep exact verified content away from protocol 1 normalization and memory saves.
        authorityReadResult = {
          status: 'protocol2-readonly', commitId: result.commitId, rootId: result.rootId,
          rootDigest: result.rootDigest, data: result.state,
          operationalSettings: result.authority.marker.operationalSettings
        };
      }
      st.storageHealth.authorityReadStatus = status === 'complete' ? 'protocol2-readonly' : status;
      protectData(status === 'complete' ? '协议 2 数据已完整核验，当前仅允许读取。' :
        status === 'budget-exceeded' || status === 'structure-limit' ? '协议 2 数据超过读取预算，已保留原数据。' :
        status === 'module-incompatible' ? '协议 2 读取模块不兼容，已暂停读取和写入。' :
        status === 'dependency-unavailable' ? '权威数据预算依赖不可用，已暂停读取和写入。' :
        status === 'baseline-changed' ? '启动期间存储已变化，请读取最新数据。' :
        status === 'recheck-failed' ? '启动期间存储已变化，无法核对最新数据，已暂停读取副本与写入。' :
        status === 'cancelled' ? '主存储读取已取消，请重新核对数据。' :
        '无法确认协议 2 权威数据，已暂停读取副本与写入。');
      renderSaveProtection();
      if (typeof done === 'function') done(false);
      flushExternalCheck();
    }

    function acceptProtocol2Authority(result) {
      if (!completeProtocol2Result(result) || !result.isCurrent()) {
        finishFencedRead({status: 'module-incompatible'});
        return;
      }
      protocol2MigrationPending = false;
      var op = result.authority.marker.operationalSettings;
      var hasProfileModules = Array.isArray(result.state.cats) && Array.isArray(result.state.weightRecords);
      var isLegacySchema = op.schemaVersion === 5 && result.state.cats === undefined &&
        result.state.weightRecords === undefined;
      var isCurrentSchema = op.schemaVersion === MP.SCHEMA_VERSION && hasProfileModules;
      if (!isLegacySchema && !isCurrentSchema) {
        finishFencedRead({status: 'integrity-error'});
        return;
      }
      var data = {
        items: result.state.items,
        logs: result.state.logs,
        stockHistory: result.state.stockHistory,
        cats: hasProfileModules ? result.state.cats : [],
        weightRecords: hasProfileModules ? result.state.weightRecords : [],
        medicalRecords: result.state.medicalRecords === undefined ? [] : result.state.medicalRecords,
        settings: Object.fromEntries(Object.entries(result.state.settings).concat(Object.entries(op)))
      };
      var protocol2DataReport = Storage.inspectDataSource('state', valueRecord(data, true));
      var protocol2Problem = contentProblem(data.items, data.logs, data.stockHistory, data.settings,
        false, data.cats, data.weightRecords, data.medicalRecords);
      if (protocol2DataReport.status !== 'complete' || protocol2Problem) {
        finishFencedRead({status: 'integrity-error'});
        return;
      }
      data.settings.schemaVersion = MP.SCHEMA_VERSION;
      data.settings.lsSlimMode = false;
      // The one-time schema upgrade writes a new commit, so it still waits for the full content check.
      (isLegacySchema
        ? Promise.all([validatePhotos(data.items), verifyMedicalAttachments(data.medicalRecords)])
        : checkStartupReferences(data.items, data.medicalRecords)).then(function () {
        if (!canDeliverStartup(true) || !result.isCurrent()) return;
        protocol1Fenced = true;
        protocol2Writable = true;
        protocol2Marker = result.authority.marker;
        protocol2MarkerText = result.authority.markerText;
        protocol2Evidence = result.authority.evidence.record;
        protocol2EvidenceText = result.authority.evidenceText;
        protocol2Data = data;
        protocol2Authority = result.authority;
        authorityReadResult = {
          status: 'protocol2-ready',
          commitId: result.commitId,
          rootId: result.rootId,
          rootDigest: result.rootDigest,
          data: result.state,
          operationalSettings: op
        };
        committedCommitId = result.commitId;
        committedFingerprint = result.rootDigest;
        committedRevision = op.lastSavedAt;
        indexedFullRevision = op.lastSavedAt;
        function finishAuthorityLoad(status) {
          var existingMirror = readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object');
          referenceMirrorPresent = Boolean(existingMirror.status === 'valid' &&
            existingMirror.value.commitId === protocol2Marker.commitId && existingMirror.value.settings &&
            existingMirror.value.settings.lsSlimMode === true);
          referenceMirrorMissing = !referenceMirrorPresent;
          st.storageHealth.lsAvailable = referenceMirrorPresent;
          snapshotUnsafe = false;
          var snapshotTx;
          function finalize(snapshot) {
            var delivered = finalizeLoad(data.items, data.logs, data.stockHistory, data.settings, snapshot, true, true,
              data.cats, data.weightRecords, data.medicalRecords);
            st.storageHealth.authorityReadStatus = status;
            if (delivered) {
              verifyStartupContent(readGeneration, snapshot).catch(function (error) {
                console.warn('Startup content check stopped', error);
              });
            }
          }
          try {
            snapshotTx = dbInstance.transaction(MP.IDB_CONFIG.STORE, 'readonly');
            var snapshotRequest = requestSnapshot(snapshotTx);
            snapshotTx.oncomplete = function () {
              var snapshot = inspectSnapshotRequest(snapshotRequest);
              snapshotUnsafe = ['invalid', 'error'].includes(snapshot.status) ||
                ['invalid', 'error'].includes(localSnapshot.status);
              var indexedSnapshot = snapshot.status === 'valid' ? snapshot.value : null;
              var saved = newestRestoreSnapshot(indexedSnapshot,
                localSnapshot.status === 'valid' ? localSnapshot.value : null);
              if (!saved) { finalize(null); return; }
              checkStartupReferences(saved.items, saved.medicalRecords).then(function () {
                if (canDeliverStartup(true)) finalize(saved);
              }, function () {
                snapshotUnsafe = true;
                finalize(null);
              });
            };
            snapshotTx.onabort = function () {
              snapshotUnsafe = true;
              finalize(null);
            };
          } catch (error) {
            snapshotUnsafe = true;
            finalize(null);
          }
        }
        if (isLegacySchema) {
          protocol2MigrationPending = true;
          writeProtocol2Source(data, new Map(), data.items, {}, function (ok, outcome, error) {
            protocol2MigrationPending = false;
            if (ok) {
              protocol2Authority = null;
              finishAuthorityLoad('protocol2-ready');
              return;
            }
            protocol2Writable = false;
            photoReadOnly = true;
            authorityReadResult = {
              status: 'protocol2-readonly', commitId: result.commitId, rootId: result.rootId,
              rootDigest: result.rootDigest, data: result.state, operationalSettings: op
            };
            showStorageWriteWarning('业务数据升级未完成，原权威提交保持有效并以只读方式打开。' +
              (error && error.message ? ' ' + error.message : ''));
            finishAuthorityLoad('protocol2-readonly');
          });
          return;
        }
        finishAuthorityLoad('protocol2-ready');
      }, function () { finishFencedRead({status: 'integrity-error'}); });
    }

    function openFencedAuthority(db) {
      if (settled) return;
      if (readGeneration !== startupReadGeneration) { if (typeof done === 'function') done(false); return; }
      if (authorityReadController) authorityReadController.abort();
      var controller = new global.AbortController();
      authorityReadController = controller;
      function report(result) {
        if (authorityReadController !== controller) {
          // A closed connection invalidated this attempt. A newer attempt owns its own state.
          if (readGeneration !== startupReadGeneration || (!authorityReadController && loading)) {
            finishFencedRead({ status: 'cancelled' });
          }
          return;
        }
        authorityReadController = null;
        if (db !== dbInstance || controller.signal.aborted) result = { status: 'cancelled' };
        if (result.status === 'complete') {
          try { if (!result.isCurrent()) result = { status: 'cancelled' }; }
          catch (error) { result = { status: 'module-incompatible' }; }
        }
        if (result.status === 'complete') acceptProtocol2Authority(result);
        else finishFencedRead(result);
      }
      loadProtocol2(db, controller.signal).then(report, function () { report({ status: 'database-error' }); });
    }

    function loadUncertain(reason, idbItems, idbLogs, idbHist, idbSettings, snapshot) {
      if (!budgetDependency()) { finishFencedRead({ status: 'dependency-unavailable' }); return; }
      if (protocol1Fenced) { finishFencedRead(); return; }
      if (!canDeliverStartup(true)) return;
      if (recheckingInvalidatedCandidate) {
        finishFencedRead({ status: 'recheck-failed' });
        return;
      }
      var local = slimState || { items: lsItems, logs: lsLogs, stockHistory: lsHist, settings: lsSettings };
      var indexed = { items: idbItems, logs: idbLogs, stockHistory: idbHist, settings: idbSettings };
      var localName = slimState ? '本地精简副本' : '本地副本';
      var preferIndexed = sourceTimestamp(indexed) > sourceTimestamp(local) ||
        (!Array.isArray(local.items) && Array.isArray(indexed.items));
      var primary = preferIndexed ? indexed : local;
      var secondary = preferIndexed ? local : indexed;
      var primaryName = preferIndexed ? 'IndexedDB' : localName;
      var secondaryName = preferIndexed ? localName : 'IndexedDB';
      var sources = {};
      function choose(part) {
        if (Array.isArray(primary[part])) { sources[part] = primaryName; return primary[part]; }
        if (Array.isArray(secondary[part])) { sources[part] = secondaryName; return secondary[part]; }
        sources[part] = '无法核对';
        return null;
      }
      var items = choose('items');
      var logs = choose('logs');
      var history = choose('stockHistory');
      var selectedSettings = primary.settings || secondary.settings;
      sources.settings = primary.settings ? primaryName : secondary.settings ? secondaryName : '无法核对';
      sources.mixed = [sources.items, sources.logs, sources.stockHistory, sources.settings].some(function (name) {
        return name !== primaryName;
      });
      previewSources = sources;
      if (slimState && !preferIndexed) protectPhotos(Array.isArray(idbItems), newerLegacyData, reason);
      else protectData(reason);
      finalizeLoad(items, logs, history, selectedSettings, snapshot);
    }

    function initializeBlankAuthority(db) {
      function active() {
        return !settled && readGeneration === startupReadGeneration && dbInstance === db;
      }

      function stillBlankLocally() {
        return readLegacyLocalSplit().every(function (record) { return record.status === 'absent'; }) &&
          readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object').status === 'absent' &&
          readLocalValue(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, 'object').status === 'absent';
      }

      function unavailable() {
        if (readGeneration !== startupReadGeneration) { if (typeof done === 'function') done(false); return; }
        finishFencedRead({ status: budgetDependency() ? 'database-error' : 'dependency-unavailable' });
      }

      function changed() {
        if (!active() || !budgetDependency()) { unavailable(); return; }
        if (protocol1Fenced) { openFencedAuthority(db); return; }
        recheckObservedStartupChange();
      }

      withWriteLock(function (locked, release) {
        if (!active() || !budgetDependency()) { release(); unavailable(); return; }
        var retryOnly = Boolean(options && options.retry);
        var blobs = new Map();
        var source, payload, marker, tx;
        var stale = false;
        try {
          if (!retryOnly) {
            // Samples stay private until the same write transaction has committed their authority.
            source = {
              items: preparePhotos(Domain.buildSampleItems(), blobs, new Map()),
              logs: Domain.buildSampleLogs(), stockHistory: [],
              settings: Object.assign(Domain.createDefaultSettings(), {
                schemaVersion: Math.max(1, MP.SCHEMA_VERSION - 1),
                // 新用户还没说过每天喂多少：不替他假设一个数
                dailyFeedGrams: { dry: null, freeze: null, can: null },
                lastSavedAt: Date.now(), lsSlimMode: false
              })
            };
            payload = serializeMain(source);
            marker = buildCommitMarker(newCommitId(), null, sourceFingerprint(mainFromPayload(payload)), null, null, null);
          }
          tx = retryOnly ? db.transaction(MP.IDB_CONFIG.STORE, 'readonly') : photoTransaction(db, 'readwrite');
        } catch (error) { release(); unavailable(); return; }
        var store = tx.objectStore(MP.IDB_CONFIG.STORE);
        requestAuthorityFloor(store);
        var keys = mainFields.map(function (field) { return mainKeys[field]; })
          .concat(MP.STORAGE_KEYS.IDB_COMMIT, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
        var requests = keys.map(function (key) { return store.getKey(key); });
        requests[requests.length - 1].onsuccess = function () {
          if (!active() || !budgetDependency() || startupNotice !== authorityNotice ||
              protocol1Fenced || !stillBlankLocally() ||
              requests.some(function (request) { return request.result !== undefined; })) {
            stale = true;
            tx.abort();
            return;
          }
          if (retryOnly) return;
          try {
            writePhotos(tx, blobs, source.items, [], function () {
              if (!active() || !budgetDependency() || startupNotice !== authorityNotice) {
                stale = true;
                tx.abort();
                return;
              }
              try { writeMain(tx, payload, marker); }
              catch (error) { tx.abort(); }
            });
          } catch (error) { tx.abort(); }
        };
        tx.onabort = function () {
          release();
          if (stale) changed(); else unavailable();
        };
        tx.oncomplete = function () {
          if (!active() || !budgetDependency()) { release(); unavailable(); return; }
          if (retryOnly) {
            try {
              // A successfully completed reread shows an empty workspace without writes.
              finalizeLoad([], [], [], Domain.createDefaultSettings(), null, true);
            } finally { release(); }
            return;
          }
          if (startupNotice !== authorityNotice) { release(); changed(); return; }
          announceCommit();
          syncMirrors(db, locked, source, marker, null, function (mirrored) {
            if (!active()) { release(); unavailable(); return; }
            if (startupNotice !== authorityNotice) { release(); changed(); return; }
            try {
              var fence = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
              var current = requestMain(fence);
              var snapshotKey = fence.objectStore(MP.IDB_CONFIG.STORE).getKey(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
              fence.oncomplete = function () {
                // Keep the lock until synchronous handoff for cooperating writers.
                // Without their lock, reject observed changes; the transaction
                // and notifications cannot reveal a commit we have yet to observe.
                try {
                  if (!active()) { unavailable(); return; }
                  if (startupNotice !== authorityNotice) { changed(); return; }
                  var observed = inspectProtocolMarker(current.floor, current.marker);
                  if (observed.reason) { finishFencedRead({ status: observed.reason }); return; }
                  if (observed.status !== 'valid' ||
                      snapshotKey.result !== undefined || current.marker.result !== JSON.stringify(marker) ||
                      current.fields.some(function (request, index) {
                        return request.result !== payload[mainFields[index]];
                      })) { changed(); return; }
                  committedCommitId = marker.commitId;
                  committedFingerprint = marker.fingerprint;
                  indexedFullRevision = sourceTimestamp(source);
                  referenceMirrorPresent = mirrored;
                  referenceMirrorMissing = !mirrored;
                  st.storageHealth.lsAvailable = mirrored;
                  rememberIndexedCommit(source.items, source.settings, source.logs, source.stockHistory);
                  protocol2MigrationPending = true;
                  finalizeLoad(source.items, source.logs, source.stockHistory, source.settings, null, true);
                  global.setTimeout(function () {
                    if (protocol1Fenced || db !== dbInstance) return;
                    migrateProtocol1To2(db, function (migrated, error) {
                      if (migrated) {
                        protocol2MigrationPending = false;
                        Storage.loadFromStorage();
                        return;
                      }
                      if (error && /no longer the active authority|changed during migration/.test(error.message || '')) {
                        protocol2MigrationPending = false;
                        Storage.loadFromStorage();
                        return;
                      }
                      protectData('首次数据初始化后的协议 2 迁移未完成，旧权威数据保持有效。' +
                        (error && error.message ? ' ' + error.message : ''));
                      renderSaveProtection();
                    });
                  }, 0);
                } finally { release(); }
              };
              fence.onabort = function () { release(); unavailable(); };
            } catch (error) { release(); unavailable(); }
          });
        };
      }, unavailable);
    }

    Storage.openIDB(function (db) {
      if (!canDeliverStartup(false)) return;
      startupConnection = db ? dbInstance : null;
      if (!db) {
        snapshotUnsafe = true;
        loadUncertain(databaseOpenMessage || '无法打开主存储，无法确认是否有原数据。', null, null, null, null, lsSnap);
        return;
      }
      try {
        var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
        var authorityStore = tx.objectStore(MP.IDB_CONFIG.STORE);
        var read = { floor: requestAuthorityFloor(authorityStore), marker: requestMainMarker(authorityStore) };
        var snapshotRequest, preflight;
        read.marker.onsuccess = function () {
          preflight = inspectProtocolMarker(read.floor, read.marker);
          if (preflight.status !== 'fenced') {
            read.fields = requestMainFields(authorityStore);
            snapshotRequest = requestSnapshot(tx, authorityStore);
            // Preserve the existing independent error status for an unreadable snapshot.
            snapshotRequest.onerror = function (event) { event.preventDefault(); };
          }
        };
        tx.oncomplete = function () {
          if (readGeneration !== startupReadGeneration) { if (typeof done === 'function') done(false); return; }
          if (preflight.reason) { finishFencedRead({ status: preflight.reason }); return; }
          if (!read.fields || protocol1Fenced) { openFencedAuthority(db); return; }
          var idbSnapshot = inspectSnapshotRequest(snapshotRequest);
          snapshotUnsafe = ['invalid', 'error'].includes(localSnapshot.status) ||
            ['invalid', 'error'].includes(idbSnapshot.status) ||
            Boolean(idbSnapshot.value && idbSnapshot.value.referenceOnly) ||
            Boolean(idbSnapshot.status === 'absent' && lsSnap && lsSnap.referenceOnly);
          var idbSnap = newestRestoreSnapshot(idbSnapshot.value, lsSnap);
          var main = inspectMain(read);
          var markerReport = main.marker;
          if (markerReport.reason) { finishFencedRead({ status: markerReport.reason }); return; }
          if (markerReport.status === 'fenced') { openFencedAuthority(db); return; }
          var idbReport = main.report;
          var idbSource = main.source;
          rememberSource('idb', idbReport);
          // After invalidation, a legacy source alone cannot prove the current authority.
          if (recheckingInvalidatedCandidate && (idbReport.status !== 'complete' || markerReport.status !== 'valid')) {
            finishFencedRead({ status: 'recheck-failed' });
            return;
          }
          if (idbReport.status === 'unsafe') {
            var reasons = {
              read: '主存储读取失败，无法确认原数据。',
              parse: '主存储数据解析失败，无法确认原数据。',
              structure: '主存储数据结构无效，无法确认原数据。'
            };
            loadUncertain(reasons[idbReport.reason] || '主存储数据不完整，无法确认原数据。',
              idbSource.items, idbSource.logs, idbSource.stockHistory, idbSource.settings, idbSnap);
            return;
          }
          if (markerReport.status === 'invalid' ||
              (markerReport.status === 'valid' && idbReport.status !== 'complete')) {
            loadUncertain('主数据提交标识无法核对，无法确认原数据。',
              idbSource.items, idbSource.logs, idbSource.stockHistory, idbSource.settings, idbSnap);
            return;
          }
          var anyIdbData = idbReport.status !== 'absent';
          if (!anyIdbData && !Array.isArray(lsItems) &&
              (hasLocalData || !localReadComplete || idbSnapshot.status !== 'absent')) {
            loadUncertain('存在残留数据或无法读取本地数据，无法确认是否有原数据。', null, null, null, null, idbSnap);
            return;
          }
          var idbItems = idbSource.items;
          var idbSet = idbSource.settings;
          var idbLogs = idbSource.logs;
          var idbHist = idbSource.stockHistory;

          if (localProblem && !(idbSet && idbSet.schemaVersion === MP.SCHEMA_VERSION &&
              markerReport.status === 'valid')) {
            loadUncertain('本地主数据读取失败或损坏，无法确认原数据。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          indexedFullRevision = idbSet && idbSet.lsSlimMode !== true ? sourceTimestamp(idbSource) : 0;
          var idbFingerprint = idbReport.status === 'complete' ? sourceFingerprint(idbSource) : null;
          if (idbSet && idbSet.schemaVersion === MP.SCHEMA_VERSION && markerReport.status !== 'valid') {
            loadUncertain('新版主数据缺少有效提交标识，无法确认原数据。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          function accept(items, logs, history, settings) {
            if (!Array.isArray(items) && !photoReadOnly) {
              initializeBlankAuthority(db);
              return;
            }
            if (photoReadOnly) {
              finalizeLoad(items, logs, history, settings, idbSnap);
              return;
            }
            var problem = contentProblem(items, logs, history, settings);
            if (problem) {
              protectData(problem);
              finalizeLoad(items, logs, history, settings, idbSnap);
              return;
            }
            var source = { items: items, logs: logs, stockHistory: history, settings: settings };
            var rawMain = rawMainValues(read);
            migratePhotoStorage(db, source, idbSnapshot, localSnapshot, rawMain, markerReport,
              localRecords, localStateReport, function (ok, next, snapshot, message) {
                if (readGeneration !== startupReadGeneration) { if (typeof done === 'function') done(false); return; }
                if (protocol1Fenced) { openFencedAuthority(db); return; }
                if (!ok) {
                  loadUncertain(message, idbItems, idbLogs, idbHist, idbSet, idbSnap);
                  return;
                }
                checkStoredPhotoKeys(db, next.items, snapshot, committedCommitId, committedFingerprint,
                  function (mainComplete, snapshotComplete, fenced, changed, reason) {
                  if (!canDeliverStartup(false)) return;
                  if (reason) { finishFencedRead({ status: reason }); return; }
                  if (fenced || protocol1Fenced) { openFencedAuthority(db); return; }
                  if (changed) {
                    loadUncertain('启动期间主存储的提交身份已变化，请重新核对数据。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
                    return;
                  }
                  if (markerReport.status === 'valid' ||
                      next.settings.schemaVersion === MP.SCHEMA_VERSION - 1) {
                    protocol2MigrationPending = true;
                    migrateProtocol1To2(db, function (migrated, error) {
                      if (!canDeliverStartup(false)) return;
                      if (!migrated) {
                        if (error && /no longer the active authority/.test(error.message || '')) {
                          protocol2MigrationPending = false;
                          openFencedAuthority(db);
                          return;
                        }
                        if (error && /changed during migration/.test(error.message || '')) {
                          protocol2MigrationPending = false;
                          loadMain(done, { retry: true }, false, true);
                          return;
                        }
                        protectData('协议 1 到协议 2 迁移未完成，旧数据保持原样且当前操作已暂停。' +
                          (error && error.message ? ' ' + error.message : ''));
                        finalizeLoad(next.items, next.logs, next.stockHistory, next.settings, snapshotUnsafe ? null : snapshot);
                        return;
                      }
                      protocol2MigrationPending = false;
                      openFencedAuthority(db);
                    });
                    return;
                  }
                  var mirror = readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object').value;
                  referenceMirrorPresent = Boolean(mirror && mirror.commitId === committedCommitId &&
                    mirror.settings && mirror.settings.schemaVersion === MP.SCHEMA_VERSION &&
                    mirror.settings.lsSlimMode === true);
                  referenceMirrorMissing = !referenceMirrorPresent;
                  st.storageHealth.lsAvailable = referenceMirrorPresent;
                  if (!mainComplete) protectData('主数据引用的照片缺失，已暂停写入。请保留原数据。');
                  if (!snapshotComplete) snapshotUnsafe = true;
                  var delivered = finalizeLoad(next.items, next.logs, next.stockHistory, next.settings, snapshotUnsafe ? null : snapshot);
                  if (delivered && readGeneration === startupReadGeneration && message && !photoReadOnly && !snapshotUnsafe) {
                    showStorageWriteWarning(message);
                  }
                });
              });
          }
          if (idbSet && idbSet.schemaVersion === MP.SCHEMA_VERSION &&
              markerReport.status === 'valid' && markerReport.value.protocolVersion === 2) {
            var liveLocal = inspectLocalMainSources();
            if (liveLocal.state.status === 'unsafe' || liveLocal.split.status === 'unsafe' ||
                !mainMatchesMarker(markerReport.value, idbFingerprint, liveLocal)) {
              loadUncertain('IndexedDB 与本地副本无法证明属于同一提交链，已保护两侧数据。',
                idbItems, idbLogs, idbHist, idbSet, idbSnap);
              return;
            }
            rememberSource('local', liveLocal.state);
            rememberSource('split', liveLocal.split);
            committedCommitId = markerReport.value.commitId;
            committedFingerprint = markerReport.value.fingerprint;
            legacyLocalFingerprint = markerReport.value.legacyLocalFingerprint;
            legacySplitFingerprint = markerReport.value.legacySplitFingerprint;
            accept(idbItems, idbLogs, idbHist, idbSet);
            return;
          }
          var sameTime = sourceTimestamp(idbSource) > 0 &&
            sourceTimestamp(idbSource) === sourceTimestamp(localState || {});
          var comparison = validLocalState && Array.isArray(idbItems)
            ? clearContentConflict(localState, idbSource, Boolean(slimState)) : 'unknown';
          if (sameTime && (!idbSet || idbSet.schemaVersion !== MP.SCHEMA_VERSION) && comparison === 'conflict') {
            loadUncertain('相同时间的主数据存在冲突，无法确认原数据。',
              idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          if (markerReport.status === 'valid') {
            if (!mainMatchesMarker(markerReport.value, idbFingerprint, { state: localStateReport, split: localSplitReport })) {
              loadUncertain('IndexedDB 与本地副本无法证明属于同一提交链，已保护两侧数据。',
                idbItems, idbLogs, idbHist, idbSet, idbSnap);
              return;
            }
            committedCommitId = markerReport.value.commitId;
            committedFingerprint = markerReport.value.fingerprint;
            legacyLocalFingerprint = markerReport.value.legacyLocalFingerprint;
            legacySplitFingerprint = markerReport.value.legacySplitFingerprint;
          } else {
            var localStateFingerprint = validLocalState ? sourceFingerprint(localState) : null;
            var localSplitFingerprint = localSplitReport.status === 'complete'
              ? sourceFingerprint(sourceFromRecords(localSplitReport.records)) : null;
            var hasCommittedLocalId = validLocalState && typeof localState.commitId === 'string';
            var matchingMirror = sameTime &&
              legacyMirrorMatches(idbSource, localState, idbFingerprint, localStateFingerprint);
            // The previous writer updated IndexedDB and the combined mirror, leaving split keys behind.
            var olderSplit = matchingMirror && localSplitFingerprint &&
              sourceTimestamp(sourceFromRecords(localSplitReport.records)) < sourceTimestamp(idbSource);
            var fullLocalFingerprint = slimState ? null : localStateFingerprint;
            var legacyConflict = hasCommittedLocalId ||
              (!olderSplit && idbFingerprint && localSplitFingerprint && idbFingerprint !== localSplitFingerprint) ||
              (idbFingerprint && fullLocalFingerprint && idbFingerprint !== fullLocalFingerprint) ||
              (!olderSplit && fullLocalFingerprint && localSplitFingerprint &&
                fullLocalFingerprint !== localSplitFingerprint);
            if (legacyConflict) {
              loadUncertain('缺少提交标识且本地主数据内容不一致，无法确认提交来源。',
                idbItems, idbLogs, idbHist, idbSet, idbSnap);
              return;
            }
            committedFingerprint = idbFingerprint;
            legacyLocalFingerprint = localStateFingerprint;
            legacySplitFingerprint = localSplitFingerprint;
          }
          if (validLocalState && localState.settings.lsSlimMode !== true && localState.settings.lsSlimMode !== false &&
              !(sameTime && comparison === 'equal')) {
            loadUncertain('本地副本完整性无法核对，无法确认原数据。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          if (validLocalState && localState.settings.schemaVersion === MP.SCHEMA_VERSION) {
            loadUncertain('本地精简备用副本只能用于只读预览。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          if (loadProtectedSlim(idbItems, idbSet, idbSnap)) return;
          if (Array.isArray(idbItems)) {
            accept(idbItems, idbLogs || lsLogs, idbHist || lsHist, idbSet || lsSettings);
          } else {
            if (Array.isArray(lsItems) && lsSettings && lsSettings.lsSlimMode === true) protectPhotos(false);
            accept(lsItems, lsLogs, lsHist, lsSettings);
          }
        };

        tx.onabort = function () {
          if (protocol1Fenced) finishFencedRead({ status: 'database-error' });
          else loadUncertain('主存储读取失败，无法确认原数据。', null, null, null, null, lsSnap);
        };
      } catch (err) {
        loadUncertain('主存储读取失败，无法确认原数据。', null, null, null, null, lsSnap);
      }
    });
  }

  Storage.shouldConfirmReread = function () {
    return sessionProtected || (trustedMemory && memoryContent() !== lastFullContent);
  };

  Storage.rereadAfterConfirmation = function (done) {
    if (loading || retrying || savesInFlight || (!sessionProtected && !photoReadOnly && !externalState && !newerSnapshot)) return;
    loadMain(done, { retry: true }, Storage.shouldConfirmReread());
  };

  // ==================== SAFETY SNAPSHOT BEFORE FULL OVERWRITE RESTORE ====================
  // `checks` ({photos: Set, attachments: Map}, optional) is shared by the steps of one operation.
  function verifySnapshotSafety(callback, checks) {
    var local = checkSnapshotRecord(readLocalValue(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, 'object'), true);
    if (local.status === 'error' || local.status === 'invalid') {
      snapshotUnsafe = true;
      callback(false);
      return;
    }
    Storage.openIDB(function (db) {
      if (!db) { snapshotUnsafe = true; callback(false); return; }
      try {
        var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
        var request = requestSnapshot(tx);
        tx.oncomplete = function () {
          var result = inspectSnapshotRequest(request);
          snapshotUnsafe = result.status === 'error' || result.status === 'invalid' ||
            Boolean(result.value && result.value.referenceOnly) ||
            Boolean(result.status === 'absent' && local.value && local.value.referenceOnly);
          var snapshot = newestRestoreSnapshot(result.value, local.value);
          if (snapshotUnsafe || !snapshot) { callback(!snapshotUnsafe, result.value, local.value); return; }
          Promise.all([validatePhotos(snapshot.items, checks && checks.photos),
            verifyMedicalAttachments(snapshot.medicalRecords, checks && checks.attachments)]).then(function () {
            callback(true, result.value, local.value);
          }, function () {
            snapshotUnsafe = true;
            callback(false);
          });
        };
        tx.onabort = function () { snapshotUnsafe = true; callback(false); };
      } catch (error) {
        snapshotUnsafe = true;
        callback(false);
      }
    });
  }

  Storage.savePreRestoreSnapshot = function (callback, options) {
    var blocked = writeBlockMessage(false);
    if (blocked) {
      if (typeof callback === 'function') callback(false, null, blocked);
      return;
    }
    withWriteLock(function (locked, release) {
      function done() {
        release();
        if (typeof callback === 'function') callback.apply(null, arguments);
      }
      savePreRestoreSnapshot(done, locked, options && options.defer, false);
    }, function () {
      if (typeof callback === 'function') callback(false, null, '无法取得跨页面写入锁。');
    });
  };

  function rememberSnapshot(snapshot) {
    MP.state.storageHealth.hasPreRestoreSnapshot = true;
    MP.state.storageHealth.preRestoreSnapshotTime = snapshot.savedAt;
    snapshotBaseline = stableJson(snapshot);
    announceCommit();
  }

  var snapshotBaseline;

  // A cheap identity of the current data: it changes whenever a save starts or a commit lands.
  Storage.dataStamp = function () {
    return String(committedCommitId) + ':' + String(memoryRevision);
  };

  Storage.captureConfirmation = function () {
    return { commit: committedCommitId, revision: memoryRevision, content: memoryContent(), snapshot: snapshotBaseline };
  };

  Storage.confirmationStillCurrent = function (confirmation) {
    return confirmation.commit === committedCommitId && confirmation.revision === memoryRevision &&
      confirmation.content === memoryContent() && confirmation.snapshot === snapshotBaseline;
  };

  function savePreRestoreSnapshot(callback, locked, defer, duringRestore, checks) {
    // The existing snapshot and the current data mostly share photos and attachments: check each one once.
    checks = checks || newIntegrityChecks();
    var blocked = writeBlockMessage(false, duringRestore);
    if (blocked) {
      if (typeof callback === 'function') callback(false, null, blocked);
      return;
    }
    verifySnapshotSafety(function (safe, indexedSnapshot, localSnapshot) {
      if (!safe || writeBlockMessage(false, duringRestore)) {
        if (!safe) showStorageWriteWarning('快照不可读取或已损坏，已阻止覆盖快照。');
        if (typeof callback === 'function') callback(false, null,
          safe ? writeBlockMessage(false, duringRestore) : '快照不可读取或已损坏，已阻止覆盖快照。');
        return;
      }
    if (stableJson(indexedSnapshot) !== snapshotBaseline && snapshotBaseline !== undefined) {
      newerSnapshot = true;
      renderSaveProtection();
      showStorageWriteWarning('其他页面已更新保护快照，请重新读取后再确认。');
      callback(false, null, '其他页面已更新保护快照，请重新读取后再确认。');
      return;
    }
    verifyMainForWrite(async function (safe) {
      if (!safe) {
        if (typeof callback === 'function') callback(false, null, '主数据无法核对，已取消保存保护快照。');
        return;
      }
    var st = MP.state;
    if (!Array.isArray(st.medicalRecords) ||
        Storage.inspectDataSource('state', valueRecord(st, true)).status !== 'complete') {
      if (typeof callback === 'function') callback(false, null, '当前业务数据不完整，已取消保存保护快照。');
      return;
    }
    var snapObj = {
      savedAt: Utils.getNowDateTimeStr(),
      savedAtMs: Math.max(Date.now(), snapshotTime(indexedSnapshot) + 1, snapshotTime(localSnapshot) + 1),
      settings: Object.assign({}, st.settings, { schemaVersion: MP.SCHEMA_VERSION, lsSlimMode: false }),
      items: st.items.slice(),
      logs: st.logs.slice(),
      stockHistory: st.stockHistory.slice(),
      cats: (st.cats || []).slice(),
      weightRecords: (st.weightRecords || []).slice(),
      medicalRecords: (st.medicalRecords || []).slice()
    };
    var snapshotRevision = memoryRevision;
    var snapshotContent = memoryContent();
    var blobs = new Map();
    try {
      await Promise.all([validatePhotos(snapObj.items, checks.photos),
        verifyMedicalAttachments(snapObj.medicalRecords, checks.attachments)]);
      snapObj.items = preparePhotos(snapObj.items, blobs, new Map(), true);
    }
    catch (error) {
      reportPhotoError('当前照片或就医附件缺失或无法校验，已取消保存保护快照。');
      if (typeof callback === 'function') callback(false, null, '当前照片或就医附件缺失或无法校验，已取消保存保护快照。');
      return;
    }
    var snapshotContentChanged = snapshotContent !== memoryContent();
    if (snapshotRevision !== memoryRevision || snapshotContentChanged || savesInFlight) {
      if (typeof callback === 'function') callback(false, null,
        savesInFlight ? '仍有数据写入进行，已取消保存保护快照。' :
          '保存保护快照期间数据发生变更，已取消快照保存。');
      return;
    }
    if (defer) {
      snapObj = JSON.parse(JSON.stringify(snapObj));
      callback(true, { value: snapObj, blobs: blobs, indexed: indexedSnapshot, local: localSnapshot, commit: committedCommitId });
      return;
    }
    if (protocol2Writable) {
      saveProtocol2Main(true, function (ok, outcome, error) {
        if (typeof callback === 'function') callback(ok, ok ? {
          commit: committedCommitId, indexed: snapObj,
          local: readLocalValue(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, 'object').value
        } : null, ok ? null : (error && error.message) || '协议 2 保护快照提交失败：' + outcome);
      }, false, {locked: locked, release: function () {}}, {
        value: snapObj, blobs: blobs, indexed: indexedSnapshot, local: localSnapshot, commit: committedCommitId
      });
      return;
    }
    var rawSnap = JSON.stringify(snapObj);
    var snapshotCommit = committedCommitId;
    function finish(ok) {
      if (ok) {
        rememberSnapshot(snapObj);
      } else {
        showStorageWriteWarning('保护快照保存失败，已取消覆盖操作。');
      }
      if (typeof callback === 'function') callback(ok, ok ? {
        commit: snapshotCommit, indexed: snapObj,
        local: readLocalValue(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT, 'object').value
      } : null, ok ? null : '保护快照保存失败，已取消覆盖操作。');
    }

    Storage.openIDB(function (db) {
      if (!db || writeBlockMessage(true, duringRestore)) {
        finish(false);
        return;
      }
      try {
        var tx = photoTransaction(db, 'readwrite');
        var read = requestMain(tx);
        var snapshotRequest = requestSnapshot(tx);
        snapshotRequest.onsuccess = function () {
          var baseline = checkMainBaseline(read);
          if (snapshotRevision !== memoryRevision ||
              !permitMainWrite(baseline.status, false, baseline.newerCommit) ||
              !snapshotStillMatches(snapshotRequest, indexedSnapshot, localSnapshot)) {
            tx.abort();
            return;
          }
          try {
            writePhotos(tx, blobs, snapObj.items, [], function () {
              writeSnapshot(tx, rawSnap);
            });
          }
          catch (error) { tx.abort(); }
        };
        tx.oncomplete = function () {
          syncMirrors(db, locked, null, snapshotCommit && { commitId: snapshotCommit, fingerprint: committedFingerprint },
            { value: snapObj, previous: localSnapshot }, function () { finish(true); });
        };
        tx.onabort = function () {
          finish(false);
        };
      } catch (err) {
        finish(false);
      }
      });
    }, duringRestore);
    }, checks);
  }

  Storage.restorePreRestoreSnapshot = function (callback, confirmation) {
    if (writeBlockMessage(false)) {
      if (typeof callback === 'function') callback(false, true);
      return;
    }
    confirmation = confirmation || Storage.captureConfirmation();
    withWriteLock(function (locked, release) {
      function done() {
        release();
        if (typeof callback === 'function') callback.apply(null, arguments);
      }
      restorePreRestoreSnapshot(done, locked, confirmation);
    }, function () { if (typeof callback === 'function') callback(false, true); });
  };

  function restorePreRestoreSnapshot(callback, locked, confirmation) {
    if (writeBlockMessage(false)) {
      if (typeof callback === 'function') callback(false, true);
      return;
    }
    verifySnapshotSafety(function (safe, indexedSnapshot, localSnapshot) {
      if (!safe || writeBlockMessage(false)) {
        if (!safe) showStorageWriteWarning('快照不可读取或已损坏，已阻止恢复。');
        if (typeof callback === 'function') callback(false, true);
        return;
      }
    if (confirmation && (!Storage.confirmationStillCurrent(confirmation) ||
        stableJson(newestRestoreSnapshot(indexedSnapshot, localSnapshot)) !== confirmation.snapshot)) {
      showStorageWriteWarning('主数据或保护快照已更新，请重新读取后再确认恢复。');
      callback(false, true);
      return;
    }
    function applySnap(snap) {
      if (!snap || !Array.isArray(snap.items)) {
        if (typeof callback === 'function') callback(false);
        return;
      }
      var settings = { settings: Object.assign({}, MP.state.settings) };
      Storage.applyLoadedSettings(snap.settings, settings);
      settings.settings.unsavedChangesCount = (Number(settings.settings.unsavedChangesCount) || 0) + 1;
      commitBackupState({
        items: Domain.reconcileBatches(snap.items, true),
        logs: Array.isArray(snap.logs) ? snap.logs.map(Domain.sanitizeLog).filter(Boolean) : [],
        stockHistory: Array.isArray(snap.stockHistory)
          ? snap.stockHistory.map(Domain.sanitizeStockHistoryEntry).filter(Boolean) : [],
        cats: Array.isArray(snap.cats) ? snap.cats : MP.state.cats,
        weightRecords: Array.isArray(snap.weightRecords) ? snap.weightRecords : MP.state.weightRecords,
        medicalRecords: Array.isArray(snap.medicalRecords) ? snap.medicalRecords : MP.state.medicalRecords,
        settings: settings.settings,
        expectedSnapshot: { indexed: indexedSnapshot, local: localSnapshot, commit: committedCommitId }
      }, function (ok) {
        if (typeof callback === 'function') callback(ok, !ok);
      }, locked);
    }

    verifyMainForWrite(function (safe) {
      if (!safe) {
        if (typeof callback === 'function') callback(false, true);
        return;
      }
      applySnap(newestRestoreSnapshot(indexedSnapshot, localSnapshot));
    });
    });
  }

  // ==================== BACKUP VALIDATION, IMPORT & EXPORT ====================
  var backupReceipts = new WeakMap();
  var medicalMergePlans = new WeakMap();

  function medicalBusinessContent(row) {
    var copy = {...row};
    delete copy[medicalOmissionField];
    return stableJson(copy);
  }

  function medicalConflicts(validated) {
    if (!validated.medicalRecordsPresent) return [];
    var local = new Map((MP.state.medicalRecords || []).map(function (row) { return [row.id, row]; }));
    return validated.medicalRecords.filter(function (row) {
      var previous = local.get(row.id);
      return previous && (medicalBusinessContent(previous) !== medicalBusinessContent(row) ||
        (validated.archiveType === 'complete-zip' && row.attachmentIds && row.attachmentIds.length));
    }).map(function (row) {
      return {id: row.id, local: local.get(row.id), incoming: row};
    });
  }

  Storage.inspectMedicalMerge = function (validated, confirmation) {
    try {
      var receipt = backupReceipts.get(validated);
      if (!Storage.canMutate() || !confirmation || !Storage.confirmationStillCurrent(confirmation) ||
          !receipt || !validated.canMerge || receipt.fingerprint !== stableJson(validated)) {
        return {error: '备份或本地数据已变化，请重新选择并确认备份。'};
      }
      var conflicts = medicalConflicts(validated);
      var token = {};
      medicalMergePlans.set(token, {
        backup: validated, fingerprint: receipt.fingerprint, confirmation: stableJson(confirmation),
        conflicts: stableJson(conflicts)
      });
      var previews = global.structuredClone(conflicts);
      if (validated.archiveType === 'complete-zip' && receipt.archiveFiles instanceof Map) {
        var attachmentMetadata = new Map();
        receipt.archiveFiles.forEach(function (file) {
          if (file.metadata && file.metadata.role === 'attachment') {
            attachmentMetadata.set(file.metadata.id, {
              id: file.metadata.id, fileName: file.metadata.fileName, mimeType: file.mimeType,
              byteSize: file.size, sha256: file.sha256
            });
          }
        });
        previews.forEach(function (conflict) {
          conflict.incomingAttachments = (conflict.incoming.attachmentIds || []).map(function (id) {
            return attachmentMetadata.get(id) || {id: id, error: '清单缺失'};
          });
        });
      }
      return {token: token, conflicts: previews};
    } catch (error) {
      return {error: '无法核对就医冲突，请重新选择备份。'};
    }
  };

  function checkedMedicalChoices(validated, confirmation, decision) {
    var conflicts = medicalConflicts(validated);
    if (!decision && !conflicts.length) return new Map();
    var plan = decision && medicalMergePlans.get(decision.token);
    if (!plan || plan.backup !== validated || !confirmation ||
        plan.confirmation !== stableJson(confirmation) || !Storage.confirmationStillCurrent(confirmation) ||
        plan.fingerprint !== stableJson(validated) || plan.conflicts !== stableJson(conflicts) ||
        !Array.isArray(decision.choices) || decision.choices.length !== conflicts.length) return null;
    var choices = new Map();
    for (var entry of decision.choices) {
      if (!entry || typeof entry.id !== 'string' || !['local', 'incoming'].includes(entry.choice) ||
          choices.has(entry.id)) return null;
      choices.set(entry.id, entry.choice);
    }
    if (conflicts.some(function (conflict) { return !choices.has(conflict.id); })) return null;
    return choices;
  }

  function restoreTransaction(mode, run) {
    return new Promise(function (resolve, reject) {
      Storage.openIDB(function (db) {
        if (!db) {
          reject(new Error('恢复暂存仓库不可用。'));
          return;
        }
        var tx;
        var result;
        var failure;
        try {
          tx = db.transaction([MP.IDB_CONFIG.RESTORE_JOBS, MP.IDB_CONFIG.RESTORE_PARTS], mode);
          tx.oncomplete = function () { resolve(result); };
          tx.onabort = function () { reject(failure || tx.error || new Error('恢复暂存事务失败。')); };
          run(tx, function (value) { result = value; }, function (error) {
            failure = error;
            try { tx.abort(); } catch (abortError) { reject(error || abortError); }
          });
        } catch (error) {
          if (tx) {
            failure = error;
            try { tx.abort(); } catch (abortError) { reject(error || abortError); }
          } else reject(error);
        }
      });
    });
  }

  function restorePartsRange(jobId) {
    if (!global.IDBKeyRange || typeof global.IDBKeyRange.bound !== 'function') {
      throw new Error('浏览器不支持恢复任务的安全范围查询。');
    }
    return global.IDBKeyRange.bound([jobId, 0], [jobId, Number.MAX_SAFE_INTEGER]);
  }

  function removeRestoreParts(store, jobId, done, abort) {
    var cursorRequest;
    try { cursorRequest = store.openCursor(restorePartsRange(jobId)); }
    catch (error) { abort(error); return; }
    cursorRequest.onsuccess = function () {
      var cursor = cursorRequest.result;
      if (!cursor) { done(); return; }
      try {
        cursor.delete();
        cursor.continue();
      } catch (error) { abort(error); }
    };
    cursorRequest.onerror = function () {
      abort(cursorRequest.error || new Error('恢复暂存数据清理失败。'));
    };
  }

  // Verified ZIP files are written to restore staging as they are read, so the page never holds the whole archive:
  // at most one batch (RESTORE_STAGE_BATCH_FILES files or RESTORE_STAGE_BATCH_BYTES) plus the file being checked.
  var RESTORE_STAGE_BATCH_FILES = 32;
  var RESTORE_STAGE_BATCH_BYTES = 8 * 1024 * 1024;
  function createRestoreStager(jobId) {
    var pending = [];
    var pendingBytes = 0;
    var partNo = 0;
    function flush() {
      if (!pending.length) return Promise.resolve();
      var batch = pending;
      pending = [];
      pendingBytes = 0;
      return restoreTransaction('readwrite', function (tx, setResult, abort) {
        var lookup = tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS).get(jobId);
        lookup.onsuccess = function () {
          if (!lookup.result || lookup.result.state !== 'validating') {
            abort(new Error('恢复暂存任务已失去所有权。'));
            return;
          }
          var store = tx.objectStore(MP.IDB_CONFIG.RESTORE_PARTS);
          try {
            batch.forEach(function (row) { store.add(row); });
            setResult(true);
          } catch (error) { abort(error); }
        };
        lookup.onerror = function () { abort(lookup.error || new Error('恢复任务所有权读取失败。')); };
      });
    }
    return {
      add: function (path, file) {
        pending.push({
          jobId: jobId,
          partNo: partNo++,
          path: path,
          blob: file.blob,
          mimeType: file.mimeType,
          byteSize: file.size,
          sha256: file.sha256,
          metadata: file.metadata
        });
        pendingBytes += file.size;
        return pending.length >= RESTORE_STAGE_BATCH_FILES || pendingBytes >= RESTORE_STAGE_BATCH_BYTES
          ? flush() : Promise.resolve();
      },
      flush: flush,
      count: function () { return partNo; }
    };
  }

  function stagingError(error) {
    var quota = error && (error.name === 'QuotaExceededError' ||
      (error.inner && error.inner.name === 'QuotaExceededError'));
    var translated = new Error(quota ? '本机存储空间不足，无法暂存备份文件。请清理空间后重试。'
      : '备份文件暂存失败：' + (error && error.message || '未知错误'));
    translated.cause = error;
    return translated;
  }

  // Reads the staged copy of a prepared job. The Blobs come back from IndexedDB, so their bytes stay on disk
  // until each one is read; the caller re-verifies every file it uses (verifyBackupFile).
  function readStagedArchive(jobId, planDigest) {
    return restoreTransaction('readonly', function (tx, setResult, abort) {
      var lookup = tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS).get(jobId);
      var parts;
      try { parts = tx.objectStore(MP.IDB_CONFIG.RESTORE_PARTS).getAll(restorePartsRange(jobId)); }
      catch (error) { abort(error); return; }
      parts.onsuccess = function () {
        var job = lookup.result;
        if (!job || job.state !== 'ready' || job.planDigest !== planDigest ||
            parts.result.length !== job.partCount) {
          abort(new Error('恢复暂存任务已失效或不完整，请重新选择备份文件。'));
          return;
        }
        var files = new Map();
        parts.result.forEach(function (part) {
          files.set(part.path, {
            blob: part.blob, size: part.byteSize, sha256: part.sha256,
            mimeType: part.mimeType, metadata: part.metadata
          });
        });
        setResult(files);
      };
      parts.onerror = function () { abort(parts.error || new Error('恢复暂存数据读取失败。')); };
    });
  }

  async function digestBackupPlan(manifest) {
    var bytes = new global.TextEncoder().encode(stableJson(manifest));
    var module = await loadSha256Module();
    return module.digestHex(bytes, { subtle: global.crypto && global.crypto.subtle || null });
  }

  // backup-archive.mjs reports technical English messages; the user sees a Chinese explanation of the kind of
  // problem, and the original text stays in the console for diagnosis.
  function archiveError(error, action) {
    var detail = String(error && error.message || '');
    if (global.console && typeof global.console.warn === 'function') {
      global.console.warn('[Meow Pantry] backup archive ' + action + ' failed', error);
    }
    var message;
    if (error && (error.name === 'NotReadableError' || error.name === 'NotFoundError')) {
      message = '无法读取所选文件，请重新选择备份文件。';
    } else if (/size limit|too large|ZIP format limits|Too many|expands beyond/i.test(detail)) {
      message = '备份文件超出支持的大小或文件数量上限。';
    } else if (action === 'create') {
      message = 'ZIP 备份打包失败，请重试。';
    } else if (/integrity|CRC|size mismatch|size-mismatched/i.test(detail)) {
      message = '备份文件内容校验失败，文件可能已损坏或没有下载完整。';
    } else if (/manifest|format or file list|declared file|undeclared|state file is missing/i.test(detail)) {
      message = '备份清单缺失或与文件内容不一致，可能不是本应用生成的完整备份。';
    } else {
      message = '这不是本应用生成的 ZIP 备份，或文件已损坏、没有下载完整。';
    }
    var translated = new Error(message);
    translated.cause = error;
    return translated;
  }

  // The ZIP reader is a separate module; without a service worker (LAN http preview) Safari can serve a stale
  // HTTP-cached copy next to a newer storage.js. The import URL therefore carries the reader revision, so a new
  // revision is always fetched fresh. Keep the literal in step with BACKUP_ARCHIVE_REVISION and with the
  // Service Worker precache entry (tests/pwa-consistency.cjs checks both). The revision check below remains as a
  // last guard: an old reader stores photo slices that iOS Safari persists as the whole ZIP.
  var BACKUP_ARCHIVE_REVISION = 3;
  async function loadBackupArchiveModule() {
    if (typeof global.loadBackupArchiveModule === 'function') return global.loadBackupArchiveModule();
    var module = await import('./backup-archive.mjs?rev=3');
    if (module.BACKUP_ARCHIVE_REVISION === BACKUP_ARCHIVE_REVISION) return module;
    // A page keeps the module it already loaded, so refresh the cached file and ask for a reload.
    try { await global.fetch('./js/backup-archive.mjs?rev=3', { cache: 'reload' }); }
    catch (error) { /* The message below still stops the import. */ }
    throw new Error('导入模块已更新，请刷新页面后重新导入（未写入任何数据）。');
  }

  function beginRestoreJob(jobId) {
    return restoreTransaction('readwrite', function (tx, setResult, abort) {
      try {
        tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS).add({
          jobId: jobId,
          state: 'validating',
          createdAt: new Date().toISOString(),
          partCount: 0
        });
        setResult(true);
      } catch (error) { abort(error); }
    });
  }

  function completeRestoreJob(jobId, manifest, planDigest, partCount) {
    return restoreTransaction('readwrite', function (tx, setResult, abort) {
      var jobs = tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS);
      var lookup = jobs.get(jobId);
      lookup.onsuccess = function () {
        var job = lookup.result;
        if (!job || job.state !== 'validating') {
          abort(new Error('恢复任务所有权已变化。'));
          return;
        }
        job.state = 'ready';
        job.manifest = manifest;
        job.planDigest = planDigest;
        job.partCount = partCount;
        job.preparedAt = new Date().toISOString();
        try {
          jobs.put(job);
          setResult(job);
        } catch (error) { abort(error); }
      };
      lookup.onerror = function () { abort(lookup.error || new Error('恢复任务状态读取失败。')); };
    });
  }

  // The page that stages a restore holds a Web Lock named after its job until the job is published or discarded,
  // so a later page can tell a live job (lock held) from one left behind by a closed or crashed page.
  var restoreJobOwners = new Map();
  function restoreJobLockName(jobId) { return 'meow-pantry-restore-job:' + jobId; }

  function holdRestoreJobLock(jobId) {
    if (!hasWebLocks()) return Promise.resolve();
    return new Promise(function (acquired, failed) {
      try {
        Promise.resolve(global.navigator.locks.request(restoreJobLockName(jobId), { mode: 'exclusive' }, function () {
          return new Promise(function (release) {
            restoreJobOwners.set(jobId, release);
            acquired();
          });
        })).catch(failed);
      } catch (error) { failed(error); }
    });
  }

  function releaseRestoreJobLock(jobId) {
    var release = restoreJobOwners.get(jobId);
    restoreJobOwners.delete(jobId);
    if (release) release();
  }

  Storage.discardRestoreJob = function (jobId) {
    if (!validAttachmentId(jobId)) return Promise.reject(new Error('恢复任务 ID 无效。'));
    return discardRestoreJobRecord(jobId).then(function (removed) {
      releaseRestoreJobLock(jobId);
      return removed;
    });
  };

  // Removes unpublished jobs whose owning page is gone. Without Web Locks a live owner cannot be told apart,
  // so nothing is removed automatically and the manual clear in Settings remains the way out.
  Storage.sweepOrphanRestoreJobs = function () {
    if (!hasWebLocks()) return Promise.resolve(0);
    return Storage.getPreparedRestoreJobs().then(function (jobs) {
      return Promise.all(jobs.map(function (job) {
        if (restoreJobOwners.has(job.jobId)) return false;
        return Promise.resolve(global.navigator.locks.request(restoreJobLockName(job.jobId),
          { mode: 'exclusive', ifAvailable: true }, function (lock) {
            return lock ? discardRestoreJobRecord(job.jobId) : false;
          }));
      }));
    }).then(function (results) {
      return results.filter(Boolean).length;
    });
  };

  function discardRestoreJobRecord(jobId) {
    return restoreTransaction('readwrite', function (tx, setResult, abort) {
      var jobs = tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS);
      var lookup = jobs.get(jobId);
      lookup.onsuccess = function () {
        var job = lookup.result;
        if (!job) { setResult(false); return; }
        if (job.state === 'committed') {
          abort(new Error('已发布的恢复任务不能清理。'));
          return;
        }
        removeRestoreParts(tx.objectStore(MP.IDB_CONFIG.RESTORE_PARTS), jobId, function () {
          try {
            jobs.delete(jobId);
            setResult(true);
          } catch (error) { abort(error); }
        }, abort);
      };
      lookup.onerror = function () { abort(lookup.error || new Error('恢复任务查找失败。')); };
    });
  }

  Storage.getPreparedRestoreJobs = function () {
    return restoreTransaction('readonly', function (tx, setResult, abort) {
      var request;
      try { request = tx.objectStore(MP.IDB_CONFIG.RESTORE_JOBS).getAll(); }
      catch (error) { abort(error); return; }
      request.onsuccess = function () {
        setResult(request.result.filter(function (job) {
          return job.state === 'ready' || job.state === 'validating';
        }).map(function (job) {
          return {
            jobId: job.jobId,
            state: job.state,
            createdAt: job.createdAt,
            preparedAt: job.preparedAt,
            partCount: job.partCount,
            planDigest: job.planDigest
          };
        }));
      };
      request.onerror = function () { abort(request.error || new Error('恢复任务列表读取失败。')); };
    });
  };

  function rememberBackup(result, rawText, extras) {
    backupReceipts.set(result, Object.assign({ raw: rawText, fingerprint: stableJson(result) }, extras || {}));
    return result;
  }

  Storage.validateAndParseBackup = function (rawText) {
    if (!rawText || typeof rawText !== 'string') {
      return { ok: false, error: '备份文件内容为空' };
    }
    var parsed = safeJsonParse(rawText.replace(/^\uFEFF/, '').trim());
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, error: 'JSON 格式解析失败，请确认选择的是 .json 备份文件' };
    }
    if (!Array.isArray(parsed) && Array.isArray(parsed.medicalRecords)) {
      parsed.medicalRecords = parsed.medicalRecords.map(function (row) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
        var clean = {...row};
        delete clean[medicalOmissionField];
        return clean;
      });
    }
    var report = Storage.inspectDataSource('backup', { status: 'valid', value: parsed });
    var lightweight = parsed.backupType === 'lightweight' && parsed.backupFormatVersion === 1;
    if (parsed.backupType === 'lightweight' && !lightweight) {
      return {ok: false, error: '轻量备份格式版本不受支持，已拒绝导入。'};
    }
    if (lightweight) {
      try {
        var omissions = parsed.omittedContent && parsed.omittedContent.attachments;
        var referenced = collectAttachmentIds(parsed);
        if (!Array.isArray(omissions) || omissions.some(function (id) { return !validAttachmentId(id); }) ||
            new Set(omissions).size !== omissions.length || omissions.length !== referenced.size ||
            omissions.some(function (id) { return !referenced.has(id); })) {
          return {ok: false, error: '轻量备份的附件缺失声明与业务引用不一致，已拒绝导入。'};
        }
      } catch (error) {
        return {ok: false, error: '轻量备份的附件引用或缺失声明无效，已拒绝导入。'};
      }
    }
    // The confirmation sheet shows how many photos and attachments a lightweight backup leaves out.
    var omittedContent = lightweight ? {
      photos: (Array.isArray(parsed.omittedContent.photos) ? parsed.omittedContent.photos : [])
        .filter(function (entry) { return entry && Number.isSafeInteger(entry.count) && entry.count > 0; })
        .map(function (entry) { return { itemId: entry.itemId, count: entry.count }; }),
      attachments: parsed.omittedContent.attachments.slice()
    } : undefined;
    var canRestore = report.status === 'complete';
    var restoreError = lightweight && canRestore ? '轻量备份不包含照片或附件文件，只能用于智能合并。' : canRestore ? '' : report.reason === 'photos'
      ? '备份照片无效或只含本机照片引用，不能恢复。'
      : '备份数据不完整、版本不受支持或版本标记冲突，不能恢复。原始文件未更改。';

    var rawItems = null;
    var rawLogs = [];
    var rawHist = [];
    var rawSettings = null;
    var rawCats;
    var rawWeightRecords;
    var rawMedicalRecords;
    var medicalRecordsPresent = false;
    var profileModulesPresent = false;

    if (Array.isArray(parsed)) {
      // Legacy v1 array backup
      rawItems = parsed;
    } else if (Array.isArray(parsed.items)) {
      // v2 / v3 structured backup
      rawItems = parsed.items;
      rawLogs = Array.isArray(parsed.logs) ? parsed.logs : [];
      rawHist = Array.isArray(parsed.stockHistory) ? parsed.stockHistory : [];
      rawSettings = (parsed.settings && typeof parsed.settings === 'object') ? parsed.settings : null;
      profileModulesPresent = Object.prototype.hasOwnProperty.call(parsed, 'cats') &&
        Object.prototype.hasOwnProperty.call(parsed, 'weightRecords');
      rawCats = profileModulesPresent ? parsed.cats : undefined;
      rawWeightRecords = profileModulesPresent ? parsed.weightRecords : undefined;
      medicalRecordsPresent = Object.prototype.hasOwnProperty.call(parsed, 'medicalRecords');
      rawMedicalRecords = medicalRecordsPresent ? parsed.medicalRecords : undefined;
    } else {
      return { ok: false, error: '未检测到有效的粮仓 items 数据结构，无法导入' };
    }

    var batchIds = new Map();
    for (var item of rawItems) {
      if (!item || typeof item !== 'object') continue;
      if (item.images !== undefined && (!Array.isArray(item.images) || item.images.length > MP.MAX_ITEM_IMAGES ||
          item.images.some(function (src) { return typeof src !== 'string' || src.length <= 20; }))) {
        return { ok: false, error: '备份中的商品照片无效，每个商品最多 6 张照片' };
      }
      if (item.effectTags !== undefined && (!Array.isArray(item.effectTags) ||
          item.effectTags.some(function (tag) { return typeof tag !== 'string' || !tag.trim(); }))) {
        return { ok: false, error: '备份中存在无效的功效标签' };
      }
      if (item.medicationUsageEvents !== undefined &&
          (item.category !== 'med' || !Domain.validMedicationUsageEvents(item.medicationUsageEvents))) {
        return { ok: false, error: '备份中存在无效的用药核销记录' };
      }
      if (item.feedUsageUnit && !MP.FEED_USAGE_UNITS.includes(item.feedUsageUnit)) {
        return { ok: false, error: '备份中存在无效的投喂单位' };
      }
      if (item.feedUsagePerItem != null && (!item.feedUsageUnit || !Number.isFinite(Number(item.feedUsagePerItem)) || Number(item.feedUsagePerItem) <= 0)) {
        return { ok: false, error: '备份中存在无效的投喂单位换算' };
      }
      if (item.feedUsagePerItem != null && ((item.feedUsageUnit === item.unit && Number(item.feedUsagePerItem) !== 1) ||
          (item.feedUsageUnit === 'g' && Number(item.unit_net_weight_g) > 0 &&
           Math.abs(Number(item.feedUsagePerItem) - Number(item.unit_net_weight_g)) > 1e-9))) {
        return { ok: false, error: '备份中的投喂单位换算与库存规格不一致' };
      }
      if (item.purchasePackaging && !Domain.validatePackaging(item.purchasePackaging, String(item.unit || '').trim())) {
        return { ok: false, error: '备份中存在无效的购买包装，请检查数量、单位和密封方式' };
      }
      if (item.flavors && !Domain.validateFlavors(item.flavors, item.purchasePackaging, Number(item.quantity), false)) {
        return { ok: false, error: '备份中存在无效的口味配比或剩余库存' };
      }
      if (item.id && !batchIds.has(item.id)) batchIds.set(item.id, item);
    }
    for (var log of rawLogs) {
      if (!log || typeof log !== 'object') continue;
      if (log.medicationUsageMode !== undefined && log.medicationUsageMode !== null &&
          (log.category !== 'med' || !['single', 'continuous'].includes(log.medicationUsageMode))) {
        return { ok: false, error: '备份中存在无效的用药方式' };
      }
      if (log.medicationPendingIdsBefore !== undefined &&
          (!Array.isArray(log.medicationPendingIdsBefore) ||
            log.medicationPendingIdsBefore.some(function (id) { return typeof id !== 'string' || !id; }) ||
            new Set(log.medicationPendingIdsBefore).size !== log.medicationPendingIdsBefore.length)) {
        return { ok: false, error: '备份中存在无效的用药扣减凭据' };
      }
      if (log.portionChange && !Domain.validatePortionReceipt(log)) {
        return { ok: false, error: '备份中存在无效的分顿扣减凭据' };
      }
      if (!log.flavorId) continue;
      var batch = batchIds.get(log.itemId);
      if (!Domain.validateFlavorLog(log) || (batch && !Domain.findFlavor(batch, log.flavorId))) {
        return { ok: false, error: '备份中存在无效的喂食口味或库存回退关联' };
      }
    }

    var identities = [rawItems, rawLogs, rawHist].map(inspectIdentities);
    var unstableIds = identities.some(function (info) { return info.duplicate || info.missing.length; });
    var wantsIds = identities[0].missing.length;
    var v1 = Array.isArray(parsed) || parsed.version === 1;
    var hasReferences = rawItems.some(function (row) {
      return row && (row.sourceBatchId || row.itemId || row.flavorId || row.medicationUsageEvents && row.medicationUsageEvents.length);
    }) || rawLogs.length > 0 || rawHist.length > 0;
    var idlessSignatures = new Set();
    var v1IdentityFields = new Set(['id', 'category', 'name', 'brand', 'spec', 'quantity', 'unit', 'price', 'currency',
      'prodDate', 'expDate', 'openedDate', 'finishedDate', 'openDaysLimit', 'isOpened', 'openRemainFraction',
      'imageData', 'image', 'images', 'location', 'batchCode', 'notes', 'isSample', 'unit_net_weight_g']);
    var identityAmbiguous = wantsIds > 0 && rawItems.some(function (row) {
      if (!row || typeof row !== 'object' ||
          Object.keys(row).some(function (key) { return !v1IdentityFields.has(key); })) return true;
      var candidate = Domain.sanitizeItem(Object.assign({}, row, { id: 'identity-check' }));
      var signature = stableJson(candidate);
      if (idlessSignatures.has(signature)) return true;
      idlessSignatures.add(signature);
      return false;
    });
    var canAssignIds = v1 && wantsIds > 0 && !hasReferences && !identities[0].duplicate && !identityAmbiguous;
    var problem = canRestore && contentProblem(rawItems, rawLogs, rawHist, rawSettings, canAssignIds,
      rawCats, rawWeightRecords, rawMedicalRecords);
    if (canRestore && (problem || (unstableIds && !canAssignIds))) {
      canRestore = false;
      restoreError = problem || '存在缺失或重复的记录 ID，无法安全恢复。';
    }
    if ((!supportedSchema(report.versionState) && report.versionState !== 'unavailable') ||
        (report.status === 'unsafe' && report.reason !== 'partial') || problem) {
      return rememberBackup({
        ok: true, canRestore: false, error: restoreError,
        canMerge: false, isLightweight: lightweight, omittedContent: omittedContent,
        version: Array.isArray(parsed) ? 1 : parsed.version,
        unstableIds: unstableIds, missingIdCount: 0,
        items: rawItems, logs: parsed.logs, stockHistory: parsed.stockHistory, settings: rawSettings,
        cats: rawCats, weightRecords: rawWeightRecords, profileModulesPresent: profileModulesPresent,
        medicalRecords: rawMedicalRecords, medicalRecordsPresent: medicalRecordsPresent
      }, rawText);
    }

    // Known fields may be inspected as a preview; only a complete source can be restored.
    var validItems = Domain.reconcileBatches(rawItems.filter(function (row) {
      return row && typeof row.id === 'string' && row.id.trim();
    }), true);
    if (wantsIds) validItems = rawItems.map(function (item) {
      return item && typeof item.id === 'string' && item.id.trim() ? Domain.sanitizeItem(item) : item;
    });
    var validLogs = rawLogs.map(Domain.sanitizeLog).filter(Boolean);
    var validHist = rawHist.map(Domain.sanitizeStockHistoryEntry).filter(Boolean);
    var validById = new Map(validItems.map(function (item) { return [item.id, item]; }));
    var missingDeductionTargets = validLogs.filter(function (log) {
      return hasDeduction(log) && !validById.has(log.itemId);
    }).length;
    var detachedArchives = validItems.filter(function (item) {
      return item.sourceBatchId && !validById.has(item.sourceBatchId);
    }).length;
    if (validLogs.some(function (log) {
      var item = validById.get(log.itemId);
      return item && log.portionChange && item.flavors;
    })) return { ok: false, error: '备份中的分顿扣减凭据指向了混合口味批次' };

    return rememberBackup({
      ok: true,
      canRestore: canRestore && !lightweight,
      canMerge: canRestore,
      isLightweight: lightweight,
      omittedContent: omittedContent,
      error: restoreError,
      version: Array.isArray(parsed) ? 1 : parsed.version,
      unstableIds: unstableIds,
      missingIdCount: canAssignIds ? wantsIds : 0,
      missingDeductionTargets: missingDeductionTargets,
      detachedArchives: detachedArchives,
      items: validItems,
      logs: Array.isArray(parsed) || Array.isArray(parsed.logs) ? validLogs : undefined,
      stockHistory: Array.isArray(parsed) || Array.isArray(parsed.stockHistory) ? validHist : undefined,
      settings: rawSettings,
      cats: rawCats,
      weightRecords: rawWeightRecords,
      profileModulesPresent: profileModulesPresent,
      medicalRecords: rawMedicalRecords,
      medicalRecordsPresent: medicalRecordsPresent
    }, rawText);
  };

  Storage.validateAndParseArchive = async function (file) {
    var jobId;
    var jobCreated = false;
    try {
      if (!protocol2Writable || !Storage.canMutate()) {
        throw new Error('当前数据不是可写的协议 2 权威状态，拒绝暂存 ZIP 恢复。');
      }
      jobId = Storage.attachments.createId();
      await holdRestoreJobLock(jobId);
      await beginRestoreJob(jobId);
      jobCreated = true;
      var archiveModule = await loadBackupArchiveModule();
      var stager = createRestoreStager(jobId);
      var stagingFailure = null;
      var stateBlob = null;
      var archive;
      try {
        archive = await archiveModule.readBackupZip(file, {
          onProgress: function (progress) { reportRestoreProgress('read', progress.done, progress.total); },
          onFile: async function (path, verified) {
            if (path === 'data/state.json') stateBlob = verified.blob;
            try { await stager.add(path, verified); }
            catch (error) {
              stagingFailure = error;
              throw error;
            }
          }
        });
        await stager.flush();
      } catch (error) {
        if (stagingFailure) throw stagingError(stagingFailure);
        if (archive) throw stagingError(error);
        throw archiveError(error, 'read');
      }
      var stateFile = archive.files.get('data/state.json');
      if (!stateFile || !stateBlob || stateFile.mimeType !== 'application/json' ||
          stateFile.size > MAX_BACKUP_STATE_BYTES) {
        throw new Error('备份缺少有效的业务数据文件或其大小超出预算。');
      }
      var stateText = await stateBlob.text();
      stateBlob = null;
      var archiveState = safeJsonParse(stateText);
      if (!archiveState || archiveState.backupType !== 'complete-zip' ||
          ![1, 2].includes(archiveState.backupFormatVersion) || !Array.isArray(archiveState.photoFiles)) {
        throw new Error('ZIP 业务数据格式或版本不受支持。');
      }
      var photoRecords = archive.manifest.files.filter(function (entry) { return entry.role === 'photo'; });
      var attachmentRecords = archive.manifest.files.filter(function (entry) { return entry.role === 'attachment'; });
      var stateRecords = archive.manifest.files.filter(function (entry) { return entry.role === 'state'; });
      var avatarRecords = archive.manifest.files.filter(function (entry) { return entry.role === 'profile-avatar'; });
      if (archive.manifest.files.some(function (entry) {
        return entry.role !== 'state' && entry.role !== 'photo' &&
          entry.role !== 'attachment' && entry.role !== 'profile-avatar';
      })) throw new Error('ZIP 清单包含未知资源类型。');
      if (stateRecords.length !== 1 || stateRecords[0].path !== 'data/state.json' ||
          avatarRecords.length > 1 ||
          (archiveState.profileAvatarFile && (avatarRecords.length !== 1 ||
            avatarRecords[0].path !== archiveState.profileAvatarFile ||
            avatarRecords[0].path !== 'files/photos/profile-avatar.bin' ||
            avatarRecords[0].mimeType !== 'image/jpeg' || avatarRecords[0].size > 5 * 1024 * 1024)) ||
          (!archiveState.profileAvatarFile && avatarRecords.length)) {
        throw new Error('ZIP 数据、头像文件或清单身份不一致。');
      }

      if (!Array.isArray(archiveState.items)) throw new Error('ZIP 业务数据缺少商品列表。');
      var itemIds = new Set(archiveState.items.map(function (item) { return item && item.id; }).filter(Boolean));
      var manifestByPath = new Map(archive.manifest.files.map(function (record) { return [record.path, record]; }));
      var photoPaths = new Set();
      var photoSlots = new Set();
      var photosByItem = new Map();
      archiveState.photoFiles.forEach(function (reference) {
        if (!reference || typeof reference.itemId !== 'string' || !itemIds.has(reference.itemId) ||
            !Number.isSafeInteger(reference.index) || reference.index < 0 ||
            typeof reference.path !== 'string' ||
            photoSlots.has(reference.itemId + '\u0000' + reference.index)) {
          throw new Error('ZIP 中存在无效或重复的照片位置引用。');
        }
        var entry = manifestByPath.get(reference.path);
        if (!entry || entry.role !== 'photo' || !/^image\//i.test(entry.mimeType)) {
          throw new Error('ZIP 照片引用与可信清单不一致。');
        }
        photoSlots.add(reference.itemId + '\u0000' + reference.index);
        photoPaths.add(reference.path);
        var list = photosByItem.get(reference.itemId) || [];
        list.push(reference);
        photosByItem.set(reference.itemId, list);
      });
      if (photoPaths.size !== photoRecords.length ||
          photoRecords.some(function (entry) { return !photoPaths.has(entry.path); })) {
        throw new Error('ZIP 中存在未引用或缺失的照片文件。');
      }
      photosByItem.forEach(function (references) {
        references.sort(function (left, right) { return left.index - right.index; });
        if (references.length > MP.MAX_ITEM_IMAGES ||
            references.some(function (entry, index) { return entry.index !== index; })) {
          throw new Error('ZIP 中商品照片的数量或顺序无效。');
        }
      });

      var expectedAttachments = collectAttachmentIds(archiveState);
      var attachmentIds = new Set();
      attachmentRecords.forEach(function (entry) {
        var archiveFile = archive.files.get(entry.path);
        if (!validAttachmentId(entry.id) || attachmentIds.has(entry.id) ||
            entry.path !== 'files/attachments/' + entry.id + '.bin' ||
            typeof entry.fileName !== 'string' || !entry.fileName.trim() ||
            !entry.mimeType || !archiveFile || archiveFile.mimeType !== entry.mimeType ||
            !archiveFile.metadata || archiveFile.metadata.mimeType !== entry.mimeType) {
          throw new Error('ZIP 附件清单身份或元数据无效。');
        }
        attachmentIds.add(entry.id);
      });
      if (attachmentIds.size !== expectedAttachments.size ||
          Array.from(expectedAttachments).some(function (id) { return !attachmentIds.has(id); })) {
        throw new Error('ZIP 附件文件与业务引用不完整。');
      }

      var businessState = Object.assign({}, archiveState);
      delete businessState.backupType;
      delete businessState.backupFormatVersion;
      delete businessState.photoFiles;
      delete businessState.profileAvatarFile;
      var validated = Storage.validateAndParseBackup(JSON.stringify(businessState));
      if (!validated.ok || !validated.canRestore) {
        throw new Error(validated.error || 'ZIP 中的业务数据未通过完整性核验。');
      }
      validated.archiveType = 'complete-zip';
      validated.archivePhotoRefs = archiveState.photoFiles;
      validated.archiveAvatarPath = archiveState.profileAvatarFile || '';
      validated.archiveAttachments = attachmentRecords.length;
      validated.restoreJobId = jobId;
      validated.restoreJobDigest = await digestBackupPlan(archive.manifest);
      if (stager.count() !== archive.files.size) throw new Error('暂存文件数量与备份清单不一致。');
      await completeRestoreJob(jobId, archive.manifest, validated.restoreJobDigest, stager.count());
      var receipt = backupReceipts.get(validated);
      receipt.archiveFiles = archive.files;
      receipt.restoreJobId = jobId;
      receipt.restoreJobDigest = validated.restoreJobDigest;
      receipt.fingerprint = stableJson(validated);
      return validated;
    } catch (error) {
      if (jobCreated) {
        try { await Storage.discardRestoreJob(jobId); }
        catch (cleanupError) {
          // Let a later page sweep the job instead of keeping it owned by this page forever.
          releaseRestoreJobLock(jobId);
          return {ok: false, error: 'ZIP 备份验证失败，且所属暂存任务清理失败：' + cleanupError.message};
        }
      } else if (jobId) releaseRestoreJobLock(jobId);
      return {ok: false, error: 'ZIP 备份校验失败：' + (error && error.message || '未知错误')};
    }
  };

  function hasDeduction(log) {
    return Boolean(log.deductedUnit || log.deductedFrac || log.flavorChange || log.portionChange);
  }

  function stockSignature(item) {
    var normalized = Domain.sanitizeItem(item);
    var fields = normalized ? addMissingDefaults(item, normalized) : item;
    return JSON.stringify([fields.quantity, fields.unit, fields.unit_net_weight_g, fields.unit_spec_value || null, fields.unit_spec_unit || '', fields.feedUsageUnit || '', fields.feedUsagePerItem || null, fields.isOpened, fields.openedDate, fields.openRemainFraction,
      fields.eatenCount, fields.consumedCount, fields.discardedCount || 0, fields.finishedDate, fields.purchasePackaging || null,
      fields.portionRevision || '', fields.medicationUsageEvents || [], (fields.flavors || []).map(function (flavor) {
        return [flavor.id, flavor.perPack, flavor.quantity, flavor.openedDate, flavor.openRemainFraction, flavor.revision];
      }).sort()]);
  }

  function addMissingDefaults(value, defaults) {
    if (Array.isArray(value) && Array.isArray(defaults)) {
      return value.map(function (entry, index) { return addMissingDefaults(entry, defaults[index]); });
    }
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        !defaults || typeof defaults !== 'object' || Array.isArray(defaults)) return value;
    var result = Object.assign({}, value);
    Object.keys(defaults).forEach(function (key) {
      result[key] = Object.prototype.hasOwnProperty.call(value, key)
        ? addMissingDefaults(value[key], defaults[key]) : defaults[key];
    });
    return result;
  }

  function itemNonStockContent(item) {
    var normalized = Domain.sanitizeItem(item);
    var fields = normalized ? addMissingDefaults(item, normalized) : Object.assign({}, item);
    ['images', 'photoIds', 'quantity', 'isOpened', 'openedDate', 'archivedOpenedDate', 'openRemainFraction',
      'eatenCount', 'consumedCount', 'discardedCount', 'lastQuantity', 'lastEatenDate', 'finishedDate',
      'portionRevision', 'medicationUsageEvents'].forEach(function (key) { delete fields[key]; });
    if (fields.flavors) fields.flavors = fields.flavors.map(function (flavor) {
      var entry = Object.assign({}, flavor);
      ['quantity', 'openedDate', 'openRemainFraction', 'revision'].forEach(function (key) { delete entry[key]; });
      return entry;
    });
    return stableJson(fields);
  }

  function equalSharedMedicationEvents(left, right) {
    var byId = new Map((left.medicationUsageEvents || []).map(function (event) { return [event.id, event]; }));
    return (right.medicationUsageEvents || []).every(function (event) {
      var previous = byId.get(event.id);
      return previous && stableJson(Object.assign({}, previous, { pending: false })) ===
        stableJson(Object.assign({}, event, { pending: false }));
    });
  }

  async function equalMergePhotos(left, right, incomingPhotos) {
    var a = MP.getItemImages(left);
    var b = MP.getItemImages(right);
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      var localBlob = a[i].startsWith(MP.PHOTO_REF_PREFIX)
        ? await Storage.readPhoto(a[i].slice(MP.PHOTO_REF_PREFIX.length)) : photoBlob(a[i]);
      var incomingId = b[i].startsWith(MP.PHOTO_REF_PREFIX) ? b[i].slice(MP.PHOTO_REF_PREFIX.length) : '';
      var incomingBlob = incomingId && incomingPhotos && incomingPhotos.get(incomingId)
        ? incomingPhotos.get(incomingId) : b[i].startsWith(MP.PHOTO_REF_PREFIX)
          ? await Storage.readPhoto(incomingId) : photoBlob(b[i]);
      if (localBlob.size !== incomingBlob.size) return false;
      var bytes = new Uint8Array(await localBlob.arrayBuffer());
      var incoming = new Uint8Array(await incomingBlob.arrayBuffer());
      if (bytes.some(function (byte, index) { return byte !== incoming[index]; })) return false;
    }
    return true;
  }

  async function planSmartMerge(backup, incomingPhotos, medicalChoices) {
    if (backup.unstableIds) {
      return { error: '智能合并已取消：备份包含缺少 ID 或 ID 重复的记录，无法安全去重。本地数据未更改。' };
    }
    var st = MP.state;
    if ([st.items, st.logs, st.stockHistory, st.cats || [], st.weightRecords || [], st.medicalRecords || []].some(function (rows) {
      var ids = inspectIdentities(rows);
      return ids.duplicate || ids.missing.length;
    })) return { error: '智能合并已取消：本地存在缺失或重复的记录 ID。' };
    var items = st.items.filter(function (item) { return !item.isSample; });
    var logs = st.logs.filter(function (log) { return !log.isSample; });
    var history = st.stockHistory.filter(function (entry) { return !entry.isSample; });
    var cats = (st.cats || []).slice();
    var weightRecords = (st.weightRecords || []).slice();
    var medicalRecords = (st.medicalRecords || []).slice();
    var incomingItems = backup.items.filter(function (item) { return !item.isSample; });
    var incomingLogs = backup.logs.filter(function (log) { return !log.isSample; });
    var incomingHistory = backup.stockHistory.filter(function (entry) { return !entry.isSample; });
    var batchId = function (item) { return item.sourceBatchId || item.id; };
    var localBatches = new Set(items.map(batchId));
    var importedBatches = new Set(incomingItems.map(batchId));
    var localItems = new Map(items.map(function (item) { return [item.id, item]; }));
    var localLogs = new Map(logs.map(function (log) { return [log.id, log]; }));
    var localHistory = new Map(history.map(function (entry) { return [entry.id, entry]; }));
    var incomingEvidence = new Set(incomingHistory.map(function (entry) { return entry.id; })
      .concat(incomingLogs.filter(hasDeduction).map(function (log) { return log.id; })));
    var localEvidence = new Set(history.concat(logs.filter(hasDeduction)).filter(function (record) {
      return !incomingEvidence.has(record.id);
    }).map(function (record) { return record.itemId; }));
    var touchedLocally = new Set(history.concat(logs).map(function (record) { return record.itemId; }));
    var conflict = function (id) {
      var item = localItems.get(id) || incomingItems.find(function (entry) { return entry.id === id; });
      return { error: '智能合并已取消：' + (item ? '「' + item.name + '」' : '批次 ' + (id || '未知')) +
        '的库存与流水无法安全合并，本地数据未更改。' };
    };

    // Shared batches keep the local snapshot only when incoming stock evidence is already known.
    for (var item of incomingItems) {
      var id = batchId(item);
      if (!localBatches.has(id)) {
        if (touchedLocally.has(id) || localItems.has(item.id)) return conflict(id);
        items.push(item);
      } else {
        var local = localItems.get(item.id);
        if (!local) return { error: '智能合并已取消：批次「' + item.id + '」的归档没有可核对的对应记录。' };
        if (itemNonStockContent(local) !== itemNonStockContent(item) ||
            !equalSharedMedicationEvents(local, item) ||
            (!backup.isLightweight && !(await equalMergePhotos(local, item, incomingPhotos)))) {
          return { error: '智能合并已取消：批次「' + item.id + '」的商品内容或照片不同。' };
        }
        if (stockSignature(local) !== stockSignature(item) &&
            (backup.version === undefined || backup.version < 2 || !localEvidence.has(id))) return conflict(id);
      }
    }
    for (var log of incomingLogs) {
      var oldLog = localLogs.get(log.id);
      if (oldLog) {
        if (stableJson(oldLog) !== stableJson(log)) return { error: '智能合并已取消：记录「' + log.id + '」的内容或扣减凭据不同。' };
      } else {
        if (hasDeduction(log) && (!log.itemId || localBatches.has(log.itemId) ||
            (!importedBatches.has(log.itemId) && touchedLocally.has(log.itemId)))) return conflict(log.itemId);
        logs.push(log);
        localLogs.set(log.id, log);
      }
    }
    for (var entry of incomingHistory) {
      var oldEntry = localHistory.get(entry.id);
      if (oldEntry) {
        if (stableJson(oldEntry) !== stableJson(entry)) return { error: '智能合并已取消：流水「' + entry.id + '」的内容不同。' };
      } else {
        if (localBatches.has(entry.itemId) || (!importedBatches.has(entry.itemId) &&
            touchedLocally.has(entry.itemId))) return conflict(entry.itemId);
        history.push(entry);
        localHistory.set(entry.id, entry);
      }
    }
    if (backup.profileModulesPresent) {
      var localCats = new Map(cats.map(function (cat) { return [cat.id, cat]; }));
      var incomingCats = backup.cats || [];
      if (cats.length && incomingCats.some(function (cat) { return !localCats.has(cat.id); })) {
        return {error: '智能合并已取消：猫咪 ID 不同，不能自动合并不同档案。'};
      }
      for (var cat of incomingCats) {
        var oldCat = localCats.get(cat.id);
        if (oldCat && stableJson(oldCat) !== stableJson(cat)) {
          return {error: '智能合并已取消：猫咪档案「' + cat.id + '」存在内容冲突。'};
        }
        if (!oldCat) {
          cats.push(cat);
          localCats.set(cat.id, cat);
        }
      }
      if (backup.medicalRecordsPresent) {
        var localMedical = new Map(medicalRecords.map(function (record, index) { return [record.id, index]; }));
        for (var medical of backup.medicalRecords) {
          var medicalIndex = localMedical.get(medical.id);
          if (medicalIndex === undefined) {
            medicalRecords.push(medical);
            localMedical.set(medical.id, medicalRecords.length - 1);
          } else {
            var choice = medicalChoices.get(medical.id);
            if (choice === 'incoming') medicalRecords[medicalIndex] = medical;
            else if (choice !== 'local' && medicalBusinessContent(medicalRecords[medicalIndex]) !== medicalBusinessContent(medical)) {
              return {error: '智能合并已取消：就医记录「' + medical.id + '」存在未确认的内容冲突。'};
            }
          }
        }
      }
      var localWeights = new Map(weightRecords.map(function (record) { return [record.id, record]; }));
      for (var weight of backup.weightRecords || []) {
        var oldWeight = localWeights.get(weight.id);
        if (oldWeight && stableJson(oldWeight) !== stableJson(weight)) {
          return {error: '智能合并已取消：体重记录「' + weight.id + '」存在内容冲突。'};
        }
        if (!oldWeight) {
          weightRecords.push(weight);
          localWeights.set(weight.id, weight);
        }
      }
    }
    logs.sort(function (a, b) { return b.date.localeCompare(a.date); });
    history.sort(function (a, b) { return b.timestamp.localeCompare(a.timestamp); });
    return {
      items: Domain.reconcileBatches(items, true), logs: logs, stockHistory: history,
      cats: cats, weightRecords: weightRecords, medicalRecords: medicalRecords,
      dailyFeedGrams: backup.settings && backup.settings.dailyFeedGrams,
      pastFeedGrams: backup.settings && backup.settings.pastFeedGrams,
      mealPlans: backup.settings && backup.settings.mealPlans
    };
  }

  async function prepareMedicalOmissionEvidence(plan, working, validated, receipt) {
    if (!validated.isLightweight || !validated.medicalRecordsPresent) return;
    var imported = new Set(working.medicalRecords || []);
    var rawBackup = safeJsonParse(receipt.raw.replace(/^\uFEFF/, '').trim());
    var declared = new Set(rawBackup.omittedContent.attachments);
    var pending = new Map();
    var prepared = [];
    for (var record of plan.medicalRecords) {
      if (!imported.has(record)) { prepared.push(record); continue; }
      var missing = [];
      for (var id of record.attachmentIds || []) {
        if (stagedAttachmentRecords.has(id)) continue;
        try { await Storage.attachments.read(id); }
        catch (error) {
          if (!error || error.code !== 'not-found' || !declared.has(id)) throw error;
          missing.push(id);
        }
      }
      if (!missing.length) { prepared.push(record); continue; }
      var entries = [];
      for (var missingId of missing) {
        var blob = new global.Blob([medicalOmissionEvidenceText(record.id, missingId)], {type: 'application/json'});
        var evidence = await digestAttachmentBlob(blob);
        pending.set(evidence, new global.Uint8Array(await blob.arrayBuffer()));
        entries.push({id: missingId, evidence: evidence});
      }
      var copy = {...record};
      copy[medicalOmissionField] = entries;
      prepared.push(copy);
    }
    plan.medicalRecords = prepared;
    if (pending.size) plan.medicalOmissionEvidence = pending;
  }

  function commitBackupState(plan, done, locked) {
    var blocked = writeBlockMessage(false, true);
    if (blocked) {
      done(false, blocked);
      return;
    }
    if (plan.error) { done(false, plan.error); return; }
    var st = MP.state;
    if (!Object.prototype.hasOwnProperty.call(plan, 'cats')) plan.cats = st.cats || [];
    if (!Object.prototype.hasOwnProperty.call(plan, 'weightRecords')) plan.weightRecords = st.weightRecords || [];
    if (!Object.prototype.hasOwnProperty.call(plan, 'medicalRecords')) plan.medicalRecords = st.medicalRecords || [];
    if (Storage.inspectDataSource('state', valueRecord({
      items: plan.items, logs: plan.logs, stockHistory: plan.stockHistory,
      cats: plan.cats, weightRecords: plan.weightRecords, medicalRecords: plan.medicalRecords,
      settings: plan.settings || MP.state.settings
    }, true)).status !== 'complete') {
      done(false, '恢复计划不完整或版本不受支持，未写入数据。');
      return;
    }
    if (savesInFlight) { done(false, '正在保存当前数据，请稍后再恢复。'); return; }
    pendingRestore = true;
    var blobs = new Map();
    var preparedItems;
    try {
      if (plan.importedPhotos instanceof Map) {
        plan.importedPhotos.forEach(function (blob, id) { blobs.set(id, blob); });
      }
      preparedItems = preparePhotos(plan.items, blobs, new Map());
    }
    catch (error) {
      pendingRestore = false;
      flushExternalCheck();
      done(false, error.message);
      return;
    }
    // A successful restore can still carry a warning about files the browser did not keep.
    function finish(ok, warning) {
      pendingRestore = false;
      flushExternalCheck();
      done(ok, ok ? warning || '' : '无法完整保存恢复结果，本地数据未更改。');
    }
    if (plan.validateExistingPhotos) {
      var importedPhotoIds = new Set(plan.importedPhotos instanceof Map ? plan.importedPhotos.keys() : []);
      var existingPhotoItems = plan.items.filter(function (item) {
        return Array.isArray(item.photoIds) && item.photoIds.some(function (id) { return !importedPhotoIds.has(id); });
      }).map(function (item) {
        return Object.assign({}, item, {
          photoIds: item.photoIds.filter(function (id) { return !importedPhotoIds.has(id); })
        });
      });
      validatePhotos(existingPhotoItems, plan.photoChecks).then(write, function () {
        pendingRestore = false;
        flushExternalCheck();
        done(false, '本地照片缺失或无法解码，已取消合并。');
      });
    } else write();

    function write() {
      verifyMainForWrite(function (safe, db) {
        if (!safe) { finish(false); return; }
        var changed = JSON.stringify([plan.items, plan.logs, plan.stockHistory, plan.cats, plan.weightRecords, plan.medicalRecords]) !==
          JSON.stringify([st.items, st.logs, st.stockHistory, st.cats || [], st.weightRecords || [], st.medicalRecords || []]);
        var dailyFeedGrams = plan.dailyFeedGrams;
        var mergedFeedGrams = st.settings.dailyFeedGrams;
        if (dailyFeedGrams && typeof dailyFeedGrams === 'object' && !Array.isArray(dailyFeedGrams)) {
          var mergedSettings = { settings: Object.assign({}, st.settings) };
          Storage.applyLoadedSettings({
            dailyFeedGrams: Object.assign({}, st.settings.dailyFeedGrams, dailyFeedGrams)
          }, mergedSettings);
          mergedFeedGrams = mergedSettings.settings.dailyFeedGrams;
          changed = changed || JSON.stringify(mergedFeedGrams) !== JSON.stringify(st.settings.dailyFeedGrams);
        }
        // 以前的每日喂食量保留本机的，本机没有才用备份里的；合并后目标变了，本机以前的日子仍按原来的。
        var mergedPast = plan.settings || (st.settings.pastFeedGrams || []).length ? st.settings.pastFeedGrams : plan.pastFeedGrams;
        if (JSON.stringify(mergedFeedGrams) !== JSON.stringify(st.settings.dailyFeedGrams)) {
          mergedPast = Domain.keepPastFeedGrams({ pastFeedGrams: mergedPast, dailyFeedGrams: st.settings.dailyFeedGrams }, st.logs);
        }
        changed = changed || JSON.stringify(mergedPast || []) !== JSON.stringify(st.settings.pastFeedGrams || []);
        // 喂食餐单整份带入，不逐顿合并；本机已经有餐单就保留本机的。
        var mergedMealPlans = !st.settings.mealPlans && plan.mealPlans ? { mealPlans: plan.mealPlans } : null;
        changed = changed || Boolean(mergedMealPlans);
        var mergeSettings = Object.assign({}, st.settings, mergedMealPlans, mergedPast && { pastFeedGrams: mergedPast }, {
          dailyFeedGrams: mergedFeedGrams,
          unsavedChangesCount: (Number(st.settings.unsavedChangesCount) || 0) + (changed ? 1 : 0)
        });
        var settings = Object.assign({}, plan.settings || mergeSettings, {
          lastSavedAt: Math.max(Date.now(), memoryRevision + 1, committedRevision + 1, (st.settings.lastSavedAt || 0) + 1),
          schemaVersion: MP.SCHEMA_VERSION, lsSlimMode: false
        });
        var payload = serializeMain({ items: preparedItems, logs: plan.logs, stockHistory: plan.stockHistory, settings: settings });
        var nextCommitId = newCommitId();
        var nextSource = mainFromPayload(payload);
        nextSource.cats = plan.cats;
        nextSource.weightRecords = plan.weightRecords;
        nextSource.medicalRecords = plan.medicalRecords;
        var nextFingerprint = sourceFingerprint(nextSource);
        var committedMarker;
        if (protocol2Writable) {
          var usedAttachments = plan.restoreJobId ? collectAttachmentIds(nextSource) : new Set();
          var importedAttachments = Array.from(stagedAttachmentRecords.values()).filter(function (row) {
            return row.createdByJobId === plan.restoreJobId && usedAttachments.has(row.id);
          });
          writeProtocol2Source(nextSource, blobs, protocol2Data && protocol2Data.items, {
            snapshot: plan.snapshot && plan.snapshot.value,
            snapshotBlobs: plan.snapshot && plan.snapshot.blobs,
            expectedSnapshot: plan.snapshot || plan.expectedSnapshot,
            restoreJobId: plan.restoreJobId,
            restoreJobDigest: plan.restoreJobDigest,
            medicalOmissionEvidence: plan.medicalOmissionEvidence,
            heldLock: {locked: locked, release: function () {}}
          }, function (ok, outcome) {
            if (!ok) { finish(false); return; }
            st.items = preparedItems;
            st.logs = plan.logs;
            st.stockHistory = plan.stockHistory;
            st.cats = plan.cats;
            st.weightRecords = plan.weightRecords;
            st.medicalRecords = plan.medicalRecords;
            st.settings = settings;
            committedRevision = settings.lastSavedAt;
            memoryRevision = committedRevision;
            fullRevision = committedRevision;
            indexedFullRevision = committedRevision;
            if (outcome === 'idb-with-reference') slimRevision = committedRevision;
            Storage.applyLoadedSettings(settings);
            lastFullContent = memoryContent();
            st.storageHealth.writeConflict = false;
            saveOutcome = outcome;
            showStorageWriteWarning(outcome === 'idb-full'
              ? '已完整保存至 IndexedDB，本地精简备用副本更新失败。' : '');
            if (plan.snapshot) rememberSnapshot(plan.snapshot.value);
            confirmImportedFiles(plan.importedPhotos || [], importedAttachments).then(function (lost) {
              finish(true, lost ? '数据已导入，但有 ' + lost + ' 个照片或附件没有存好。请保留备份文件，重新导入一次。' : '');
            });
          });
          return;
        }
        var tx;
        try {
          tx = photoTransaction(db, 'readwrite');
          tx.onabort = function () { finish(false); };
          tx.oncomplete = function () {
            st.items = preparedItems;
            st.logs = plan.logs;
            st.stockHistory = plan.stockHistory;
            st.cats = plan.cats;
            st.weightRecords = plan.weightRecords;
            st.medicalRecords = plan.medicalRecords;
            st.settings = settings;
            committedRevision = settings.lastSavedAt;
            memoryRevision = committedRevision;
            fullRevision = committedRevision;
            indexedFullRevision = committedRevision;

            committedCommitId = nextCommitId;
            committedFingerprint = nextFingerprint;
            rememberIndexedCommit(preparedItems, JSON.parse(JSON.stringify(settings)), plan.logs, plan.stockHistory);
            announceCommit();
            st.storageHealth.writeConflict = false;
            Storage.applyLoadedSettings(settings);
            lastFullContent = memoryContent();
            syncMirrors(db, locked, nextSource, committedMarker, plan.snapshot && {
              value: plan.snapshot.value, previous: plan.snapshot.local
            }, function (mirrored) {
              st.storageHealth.lsAvailable = mirrored;
              saveOutcome = mirrored ? 'idb-with-reference' : 'idb-full';
              if (mirrored) slimRevision = committedRevision;
              if (plan.snapshot) rememberSnapshot(plan.snapshot.value);
              showStorageWriteWarning(mirrored ? '' : '已完整保存至 IndexedDB，本地精简备用副本更新失败。');
              finish(true);
            });
          };
          var read = requestMain(tx);
          var expectedSnapshot = plan.snapshot || plan.expectedSnapshot;
          var snapshotRequest = expectedSnapshot && requestSnapshot(tx);
          (snapshotRequest || read.marker).onsuccess = function () {
            if (snapshotRequest && !snapshotStillMatches(snapshotRequest,
                expectedSnapshot.indexed, expectedSnapshot.local)) { tx.abort(); return; }
            var baseline = checkMainBaseline(read);
            if (!permitMainWrite(baseline.status, true, baseline.newerCommit)) { tx.abort(); return; }
            try {
              committedMarker = buildCommitMarker(nextCommitId,
                baseline.marker ? baseline.marker.commitId : null, nextFingerprint,
                baseline.marker, legacyLocalFingerprint, legacySplitFingerprint);
              rememberPriorMirror(committedMarker, baseline.local.state);
              if (plan.snapshot) plan.snapshot.blobs.forEach(function (blob, id) { blobs.set(id, blob); });
              writePhotos(tx, blobs, plan.snapshot ? preparedItems.concat(plan.snapshot.value.items) : preparedItems,
                baseline.source.items || [], function () {
                if (plan.snapshot) writeSnapshot(tx, JSON.stringify(plan.snapshot.value));
                writeMain(tx, payload, committedMarker);
              });
            } catch (error) { tx.abort(); }
          };
        } catch (error) {
          if (tx) tx.abort();
          else finish(false);
        }
      }, true);
    }
  }

  function rewriteAttachmentReferences(value, idMap) {
    if (Array.isArray(value)) return value.map(function (entry) {
      return rewriteAttachmentReferences(entry, idMap);
    });
    if (!value || typeof value !== 'object') return value;
    var copy = {};
    Object.keys(value).forEach(function (key) {
      if (key === 'attachmentIds' && Array.isArray(value[key])) {
        copy[key] = value[key].map(function (id) { return idMap.get(id) || id; });
      } else copy[key] = rewriteAttachmentReferences(value[key], idMap);
    });
    return copy;
  }

  function clearStagedAttachmentsForJob(jobId) {
    stagedAttachmentRecords.forEach(function (row, id) {
      if (row.createdByJobId === jobId) stagedAttachmentRecords.delete(id);
    });
  }

  // A staged blob is backed by its restoreParts record. Publishing deletes that record in the same transaction, and
  // iOS WebKit can then delete the file behind the photo or attachment just written from it (the record stays, its
  // content is gone). So everything taken out of staging is copied into memory and stored from that copy.
  async function standaloneBlob(file) {
    return new global.Blob([await file.blob.arrayBuffer()], { type: file.mimeType });
  }

  // A committed write is not proof on iOS: read every imported photo and attachment back. Unreadable ones are written
  // once more from the copy still in memory. Resolves to the number that still cannot be read.
  async function confirmImportedFiles(photos, attachments) {
    async function samePhoto(id, blob) {
      try {
        var stored = new Uint8Array(await (await Storage.readPhoto(id)).arrayBuffer());
        var expected = new Uint8Array(await blob.arrayBuffer());
        return stored.length === expected.length && stored.every(function (byte, index) { return byte === expected[index]; });
      } catch (error) { return false; }
    }
    async function sameAttachment(row) {
      try { return (await Storage.attachments.read(row.id)).sha256 === row.sha256; }
      catch (error) { return false; }
    }
    function rewrite(storeName, put) {
      return new Promise(function (resolve) {
        Storage.openIDB(function (db) {
          try {
            var tx = db.transaction(storeName, 'readwrite');
            tx.oncomplete = resolve;
            tx.onabort = resolve;
            put(tx.objectStore(storeName));
          } catch (error) { resolve(); }
        });
      });
    }
    var lost = 0;
    for (var entry of photos) {
      var id = entry[0];
      var blob = entry[1];
      if (await samePhoto(id, blob)) continue;
      await rewrite(MP.IDB_CONFIG.PHOTOS, function (store) { store.put(blob, id); });
      if (!await samePhoto(id, blob)) lost++;
    }
    for (var row of attachments) {
      if (await sameAttachment(row)) continue;
      await rewrite(MP.IDB_CONFIG.ATTACHMENTS, function (store) { store.put(row); });
      if (!await sameAttachment(row)) lost++;
    }
    return lost;
  }

  async function prepareArchiveImport(validated, receipt) {
    var photoBlobs = new Map();
    var items = JSON.parse(JSON.stringify(validated.items));
    var logs = JSON.parse(JSON.stringify(validated.logs || []));
    var stockHistory = JSON.parse(JSON.stringify(validated.stockHistory || []));
    var cats = JSON.parse(JSON.stringify(validated.cats || []));
    var weightRecords = JSON.parse(JSON.stringify(validated.weightRecords || []));
    var medicalRecords = JSON.parse(JSON.stringify(validated.medicalRecords || []));
    var settings = JSON.parse(JSON.stringify(validated.settings || {}));
    // Contents come from restore staging (written while the ZIP was read); the receipt keeps only the verified
    // plan. Every staged copy must match that plan, and each one is re-hashed before it is used.
    var staged = await readStagedArchive(validated.restoreJobId, validated.restoreJobDigest);
    if (staged.size !== receipt.archiveFiles.size) throw new Error('暂存文件与已验证计划不一致。');
    receipt.archiveFiles.forEach(function (planned, path) {
      var copy = staged.get(path);
      if (!copy || copy.size !== planned.size || copy.sha256 !== planned.sha256 ||
          copy.mimeType !== planned.mimeType || !copy.blob) {
        throw new Error('暂存文件与已验证计划不一致。');
      }
    });
    var archiveModule = await loadBackupArchiveModule();
    var totalChecks = 0;
    var doneChecks = 0;
    async function verifiedStagedFile(path) {
      var copy = staged.get(path);
      try { await archiveModule.verifyBackupFile(copy.blob, copy); }
      catch (error) { throw new Error('暂存的备份文件已损坏或不完整，请重新选择备份文件。'); }
      return copy;
    }
    function checked() {
      doneChecks += 1;
      reportRestoreProgress('photos', doneChecks, totalChecks);
    }
    if (validated.archiveAvatarPath) {
      var avatarFile = staged.get(validated.archiveAvatarPath);
      if (avatarFile) avatarFile = await verifiedStagedFile(validated.archiveAvatarPath);
      if (!avatarFile || avatarFile.mimeType !== 'image/jpeg' || avatarFile.size > 5 * 1024 * 1024) {
        throw new Error('头像文件缺失或超出大小限制。');
      }
      var avatarBlob = await standaloneBlob(avatarFile);
      settings.profileAvatar = await photoDataUrl(avatarBlob);
      await decodePhoto(settings.profileAvatar);
    }
    var itemsById = new Map(items.map(function (item) { return [item.id, item]; }));
    var photoLists = new Map();
    var photoIdsByDigest = new Map();
    var photoPaths = new Map();
    for (var reference of validated.archivePhotoRefs || []) {
      var file = staged.get(reference.path);
      var item = itemsById.get(reference.itemId);
      if (!file || !item || !/^image\//i.test(file.mimeType) || file.size <= 0) {
        throw new Error('暂存照片与已验证计划不一致。');
      }
      var list = photoLists.get(reference.itemId) || [];
      var digestKey = file.mimeType + ':' + file.sha256;
      var photoId = photoIdsByDigest.get(digestKey);
      if (!photoId) {
        photoId = newCommitId() + ':' + file.size;
        photoIdsByDigest.set(digestKey, photoId);
        photoPaths.set(photoId, reference.path);
      }
      list[reference.index] = photoId;
      photoLists.set(reference.itemId, list);
    }
    var attachmentFiles = Array.from(staged.entries()).filter(function (entry) {
      return entry[1].metadata && entry[1].metadata.role === 'attachment';
    });
    // Every unique photo must still match its hash and decode; a few at a time (any failure rejects the import).
    var pendingPhotos = Array.from(photoPaths.entries());
    totalChecks = pendingPhotos.length + attachmentFiles.length;
    reportRestoreProgress('photos', 0, totalChecks);
    async function decodeWorker() {
      while (pendingPhotos.length) {
        var next = pendingPhotos.shift();
        photoBlobs.set(next[0], await standaloneBlob(await verifiedStagedFile(next[1])));
        await decodePhotoBlob(photoBlobs.get(next[0]));
        checked();
      }
    }
    var workers = [];
    for (var worker = 0; worker < Math.min(PHOTO_DECODE_CONCURRENCY, pendingPhotos.length); worker++) workers.push(decodeWorker());
    await Promise.all(workers);
    photoLists.forEach(function (blobs, itemId) {
      var ids = blobs.map(function (id) {
        if (!id || !photoBlobs.has(id)) throw new Error('ZIP 照片数据缺失。');
        return id;
      });
      var item = itemsById.get(itemId);
      item.photoIds = ids;
      delete item.images;
      delete item.imageData;
      delete item.image;
    });

    var idMap = new Map();
    for (var entry of attachmentFiles) {
      var file = await verifiedStagedFile(entry[0]);
      checked();
      var metadata = file.metadata;
      var originalId = metadata.id;
      var blob = await standaloneBlob(file);
      if (!validAttachmentId(originalId) || !file.fileName && !metadata.fileName ||
          file.size <= 0 || blob.size !== file.size || blob.type !== file.mimeType ||
          !validAttachmentDigest(file.sha256)) {
        throw new Error('附件暂存内容或身份不完整。');
      }
      var fileName = metadata.fileName;
      var targetId = originalId;
      var existing = null;
      try { existing = await Storage.attachments.read(originalId); }
      catch (error) {
        if (!error || error.code !== 'not-found') throw error;
      }
      function sameAttachment(row) {
        return row && row.sha256 === file.sha256 && row.byteSize === file.size &&
          row.mimeType === file.mimeType && row.fileName === fileName;
      }
      if (existing && sameAttachment(existing)) {
        idMap.set(originalId, originalId);
        continue;
      }
      if (existing) targetId = Storage.attachments.createId();
      else {
        var candidates = await Storage.attachments.findCandidateIds(file.sha256, file.size);
        for (var candidateId of candidates) {
          var candidate = await Storage.attachments.read(candidateId);
          if (sameAttachment(candidate)) {
            targetId = candidateId;
            existing = candidate;
            break;
          }
        }
      }
      idMap.set(originalId, targetId);
      if (existing && sameAttachment(existing)) continue;
      var row = {
        id: targetId,
        fileName: fileName,
        mimeType: file.mimeType,
        byteSize: file.size,
        sha256: file.sha256,
        blob: blob,
        createdByJobId: validated.restoreJobId
      };
      if (stagedAttachmentRecords.has(targetId)) {
        throw new Error('附件暂存 ID 已被其他任务占用。');
      }
      stagedAttachmentRecords.set(targetId, row);
    }

    return {
      items: rewriteAttachmentReferences(items, idMap),
      logs: rewriteAttachmentReferences(logs, idMap),
      stockHistory: rewriteAttachmentReferences(stockHistory, idMap),
      cats: rewriteAttachmentReferences(cats, idMap),
      weightRecords: rewriteAttachmentReferences(weightRecords, idMap),
      medicalRecords: rewriteAttachmentReferences(medicalRecords, idMap),
      settings: rewriteAttachmentReferences(settings, idMap),
      photos: photoBlobs
    };
  }

  Storage.applyBackupData = function (validated, useSmartMerge, onDone, confirmation, medicalDecision) {
    if (writeBlockMessage(false)) {
      if (typeof onDone === 'function') onDone(false, '当前数据正在加载或受保护，未应用备份。');
      return;
    }
    pendingRestore = true;
    withWriteLock(function (locked, release) {
      function done() {
        pendingRestore = false;
        release();
        if (typeof onDone === 'function') onDone.apply(null, arguments);
      }
      applyBackupData(validated, useSmartMerge, done, locked, confirmation, medicalDecision);
    }, function () {
      pendingRestore = false;
      if (typeof onDone === 'function') onDone(false, '无法取得跨页面写入锁，请重试。');
    });
  };

  async function applyBackupData(validated, useSmartMerge, onDone, locked, confirmation, medicalDecision) {
    var restoreJobId = validated && validated.restoreJobId;
    function complete(ok, error) {
      if (restoreJobId) clearStagedAttachmentsForJob(restoreJobId);
      // A published job is finished; a failed one stays owned so the page can retry or discard it.
      if (ok && restoreJobId) releaseRestoreJobLock(restoreJobId);
      if (typeof onDone === 'function') onDone(ok, error);
      else if (!ok && error && MP.UI && MP.UI.showToast) MP.UI.showToast(error);
    }
    var blocked = writeBlockMessage(false, true);
    if (blocked) {
      complete(false, blocked);
      return;
    }
    var receipt = backupReceipts.get(validated);
    var safe = false;
    try {
      safe = Boolean(receipt && (validated.canRestore || (useSmartMerge && validated.canMerge)) &&
        receipt.fingerprint === stableJson(validated) &&
        Storage.inspectDataSource('backup', { status: 'valid', value: JSON.parse(receipt.raw) }).status === 'complete');
    } catch (error) {
      safe = false;
    }
    if (validated && validated.isLightweight && !useSmartMerge) {
      complete(false, '轻量 JSON 备份不包含照片或附件文件，不能用于覆盖恢复。');
      return;
    }
    if (validated && validated.archiveType === 'complete-zip' &&
        (!receipt || receipt.restoreJobId !== restoreJobId || !(receipt.archiveFiles instanceof Map))) {
      complete(false, 'ZIP 暂存任务已失效，请重新选择备份文件。');
      return;
    }
    if (validated && validated.archiveType === 'complete-zip' && !protocol2Writable) {
      complete(false, '当前状态不允许执行协议 2 ZIP 恢复。');
      return;
    }
    if (!safe) {
      var errorMessage = validated && validated.error || '备份未完成安全校验或校验结果已改变，不能恢复。请重新选择备份。';
      complete(false, errorMessage);
      return;
    }
    // Photos and attachments checked by one step of this restore are not checked again by the next.
    var integrityChecks = newIntegrityChecks();
    try {
      var rawBackup = JSON.parse(receipt.raw);
      await validatePhotos(Array.isArray(rawBackup) ? rawBackup : rawBackup.items, integrityChecks.photos);
      if (receipt.fingerprint !== stableJson(validated)) throw new Error('备份校验结果已改变。');
    } catch (error) {
      complete(false, '备份照片缺失、照片无法解码或校验结果已改变，已取消导入。');
      return;
    }
    var working = validated;
    var archiveAssets = null;
    if (validated.archiveType === 'complete-zip') {
      try {
        archiveAssets = await prepareArchiveImport(validated, receipt);
        working = Object.assign({}, validated, archiveAssets);
        reportRestoreProgress('commit', 0, 1);
      } catch (error) {
        complete(false, 'ZIP 附件或照片无法安全准备：' + (error && error.message || '未知错误'));
        return;
      }
    }
    var st = MP.state;
    var incomingItems = working.items;
    var incomingLogs = working.logs;
    var incomingHist = working.stockHistory;
    var incomingCats = working.profileModulesPresent ? (working.cats || []) : (st.cats || []);
    var incomingWeightRecords = working.profileModulesPresent
      ? (working.weightRecords || []) : (st.weightRecords || []);
    var incomingMedicalRecords = working.medicalRecordsPresent
      ? working.medicalRecords : (st.medicalRecords || []);

    verifyMainForWrite(function (safe) {
    if (!safe) {
      complete(false, '主数据无法核对，未恢复备份。');
      return;
    }
    if (confirmation && !Storage.confirmationStillCurrent(confirmation)) {
      complete(false, '主数据已变化，请重新确认恢复。');
      return;
    }
    if (useSmartMerge) {
      var medicalChoices = checkedMedicalChoices(validated, confirmation, medicalDecision);
      if (!medicalChoices) {
        complete(false, '智能合并已取消：就医记录存在冲突或选择已失效，请重新确认每条记录。');
        return;
      }
      var medicalChoicesStamp = stableJson(Array.from(medicalChoices));
      var mergeSnapshotContent = memoryContent();
      savePreRestoreSnapshot(function (snapshotOk, snapshot, snapshotError) {
        if (!snapshotOk) {
          complete(false, snapshotError || '合并前保护快照保存失败，已取消恢复。');
          return;
        }
        if (memoryContent() !== mergeSnapshotContent) {
          complete(false, '保存合并保护快照期间数据发生了变更，请重新发起恢复。');
          return;
        }
        var mergeBase = Storage.captureConfirmation();
        planSmartMerge(working, archiveAssets && archiveAssets.photos, medicalChoices).then(async function (plan) {
          if (!Storage.confirmationStillCurrent(mergeBase)) {
            complete(false, '数据已变化，请重新确认合并。');
            return;
          }
          var recheckedChoices = checkedMedicalChoices(validated, confirmation, medicalDecision);
          if (receipt.fingerprint !== stableJson(validated) || !recheckedChoices ||
              stableJson(Array.from(recheckedChoices)) !== medicalChoicesStamp) {
            complete(false, '备份或就医冲突选择已变化，请重新确认合并。');
            return;
          }
          plan.validateExistingPhotos = true;
          plan.photoChecks = integrityChecks.photos;
          plan.snapshot = snapshot;
          if (plan.error) { complete(false, plan.error); return; }
          try { await prepareMedicalOmissionEvidence(plan, working, validated, receipt); }
          catch (error) {
            complete(false, '就医附件缺失状态无法安全核验：' + (error && error.message || '未知错误'));
            return;
          }
          recheckedChoices = checkedMedicalChoices(validated, confirmation, medicalDecision);
          if (!Storage.confirmationStillCurrent(mergeBase) || receipt.fingerprint !== stableJson(validated) ||
              !recheckedChoices || stableJson(Array.from(recheckedChoices)) !== medicalChoicesStamp) {
            complete(false, '数据或就医冲突选择已变化，请重新确认合并。');
            return;
          }
          if (archiveAssets) {
            var usedPhotoIds = new Set(plan.items.flatMap(function (item) { return item.photoIds || []; }));
            plan.importedPhotos = new Map(Array.from(archiveAssets.photos.entries())
              .filter(function (entry) { return usedPhotoIds.has(entry[0]); }));
            plan.restoreJobId = validated.restoreJobId;
            plan.restoreJobDigest = validated.restoreJobDigest;
          }
          commitBackupState(plan, complete, locked);
        }, function () { complete(false, '无法核对商品照片，已取消合并。'); });
      }, locked, true, true, integrityChecks);
    } else {
      var beforeSnapshotContent = memoryContent();
      // Save automatic pre-restore snapshot before full overwrite so user never loses local data accidentally!
      savePreRestoreSnapshot(function (ok, snapshot, snapshotError) {
        if (!ok) {
          complete(false, snapshotError || '保护快照保存失败，已取消备份导入。');
          return;
        }
        if (memoryContent() !== beforeSnapshotContent) {
          complete(false, '保存保护快照期间数据发生了变更，请重新发起恢复。');
          return;
        }
        var settings = { settings: Object.assign({}, st.settings) };
        Storage.applyLoadedSettings(working.settings, settings);
        // The restored data is exactly what the file captured, so "last backup" is the file's export time.
        // The file's own backup fields describe the backup before it, and the local ones describe replaced data.
        // lastJsonExportAt is cleared rather than set: an undo does not reload it, so a value written here would
        // outlive the undo, while lastCompleteBackupAt is restored with the snapshot.
        var exportedAt = rawBackup && !Array.isArray(rawBackup) && typeof rawBackup.exportedAt === 'string' &&
          Number.isFinite(Date.parse(rawBackup.exportedAt)) ? new Date(rawBackup.exportedAt) : null;
        settings.settings.lastCompleteBackupAt = exportedAt ? exportedAt.toISOString() : '';
        settings.settings.lastJsonExportAt = '';
        settings.settings.lastBackupDate = exportedAt
          ? Utils.getNowDateTimeStr(exportedAt).slice(0, 10) : Utils.getTodayStr();
        settings.settings.unsavedChangesCount = 0;
        if (working.missingIdCount) {
          var usedIds = new Set();
          function reserveIdentities(source) {
            if (!source || source.referenceOnly) return;
            [source.items, source.logs, source.stockHistory].forEach(function (rows) {
              rows.forEach(function (row) {
                ['id', 'itemId', 'sourceBatchId'].forEach(function (key) {
                  if (typeof row[key] === 'string' && row[key].trim()) usedIds.add(row[key].trim());
                });
              });
            });
          }
          reserveIdentities(st);
          reserveIdentities({ items: incomingItems, logs: incomingLogs, stockHistory: incomingHist,
            cats: incomingCats, weightRecords: incomingWeightRecords });
          if (snapshot) {
            reserveIdentities(snapshot.value);
            reserveIdentities(snapshot.indexed);
            reserveIdentities(snapshot.local);
          }
          var prefix = 'item_migrated_' + newCommitId() + '-';
          var sequence = 0;
          incomingItems = incomingItems.map(function (row) {
            if (typeof row.id === 'string' && row.id.trim()) return row;
            var id;
            do { id = prefix + (++sequence); } while (usedIds.has(id));
            usedIds.add(id);
            return Object.assign({}, row, { id: id });
          });
        }
        commitBackupState({
          items: Domain.reconcileBatches(incomingItems, true),
          logs: incomingLogs,
          stockHistory: incomingHist.slice(),
          cats: incomingCats,
          weightRecords: incomingWeightRecords,
          medicalRecords: incomingMedicalRecords,
          settings: settings.settings,
          snapshot: snapshot,
          importedPhotos: archiveAssets && archiveAssets.photos,
          restoreJobId: archiveAssets && validated.restoreJobId,
          restoreJobDigest: archiveAssets && validated.restoreJobDigest
        }, complete, locked);
      }, locked, true, true, integrityChecks);
    }
    }, true);
  }

  function buildBackupMetadata(date, preserveMemory) {
    if (preserveMemory ? !canExportPreservedMemory() : (protocol1Fenced && !protocol2Writable) || loading || photoReadOnly) {
      throw new Error('只读预览不能生成完整备份。');
    }
    if (Storage.inspectDataSource('state', valueRecord(MP.state, true)).status !== 'complete') {
      if (!preserveMemory) permitMainWrite('unreadable');
      throw new Error('数据不完整或版本不受支持，不能生成完整备份。');
    }
    var st = MP.state;
    var settings = Object.assign({}, st.settings, { schemaVersion: MP.BACKUP_SCHEMA_VERSION });
    delete settings.lastJsonExportAt;
    delete settings.lsSlimMode;
    return {
      app: '喵喵粮仓',
      version: MP.BACKUP_VERSION,
      schemaVersion: MP.BACKUP_SCHEMA_VERSION,
      exportedAt: (date || new Date()).toISOString(),
      settings: settings,
      items: st.items.slice(),
      logs: st.logs.slice(),
      stockHistory: st.stockHistory.slice(),
      cats: (st.cats || []).slice(),
      weightRecords: (st.weightRecords || []).slice(),
      medicalRecords: (st.medicalRecords || []).map(function (row) {
        var copy = {...row};
        delete copy[medicalOmissionField];
        return copy;
      })
    };
  }

  function backupPhotoRows(backup, getImages) {
    backup.items = backup.items.map(function (item) {
      var row = Object.assign({}, item, { images: getImages(item) });
      delete row.photoIds;
      delete row.imageData;
      delete row.image;
      return row;
    });
    return backup;
  }

  async function completeBackup(backup) {
    // Capture the rows before yielding so an export cannot mix two edits.
    backup = JSON.parse(JSON.stringify(backup));
    var photos = new Map();
    for (var src of new Set(backup.items.flatMap(MP.getItemImages))) {
      photos.set(src, await validatedPhotoData(src));
    }
    return backupPhotoRows(backup, function (item) {
      return MP.getItemImages(item).map(function (src) { return photos.get(src); });
    });
  }

  Storage.buildBackupObject = function (date, sourceBackup) {
    return completeBackup(sourceBackup || buildBackupMetadata(date, false));
  };

  async function buildCompleteZipBackup(date, sourceBackup) {
    var backup = JSON.parse(JSON.stringify(sourceBackup || buildBackupMetadata(date, false)));
    var payloads = [];
    var photoRefs = [];
    var photoPaths = new Map();
    var sequence = 0;
    var backupItems = [];
    for (var item of backup.items) {
      var sources = MP.getItemImages(item);
      var row = Object.assign({}, item);
      delete row.images;
      delete row.photoIds;
      delete row.imageData;
      delete row.image;
      for (var index = 0; index < sources.length; index++) {
        var src = sources[index];
        var path = photoPaths.get(src);
        if (!path) {
          var blob = src.startsWith(MP.PHOTO_REF_PREFIX)
            ? await Storage.readPhoto(src.slice(MP.PHOTO_REF_PREFIX.length)) : photoBlob(src);
          path = 'files/photos/photo_' + String(++sequence).padStart(6, '0') + '.bin';
          photoPaths.set(src, path);
          payloads.push({path: path, blob: blob, mimeType: blob.type, role: 'photo'});
        }
        photoRefs.push({itemId: item.id, index: index, path: path});
      }
      backupItems.push(row);
    }
    // Import decodes every photo and rejects the whole archive on one failure, so never write a ZIP that
    // could not be restored: check the same thing here before the file is offered for download.
    var pendingPhotos = payloads.map(function (payload) { return payload.blob; });
    var photoCount = pendingPhotos.length;
    var decodedPhotos = 0;
    reportRestoreProgress('export-check', 0, photoCount);
    async function decodeWorker() {
      while (pendingPhotos.length) {
        await decodePhotoBlob(pendingPhotos.shift());
        decodedPhotos += 1;
        reportRestoreProgress('export-check', decodedPhotos, photoCount);
      }
    }
    var workers = [];
    for (var worker = 0; worker < Math.min(PHOTO_DECODE_CONCURRENCY, pendingPhotos.length); worker++) {
      workers.push(decodeWorker());
    }
    try { await Promise.all(workers); }
    catch (error) {
      reportPhotoError('照片缺失或无法解码，已取消导出完整备份。');
      throw new Error('有照片无法解码，已取消生成 ZIP 完整备份；请更换损坏的照片后重试。');
    }
    backup.items = backupItems;
    backup.photoFiles = photoRefs;
    backup.backupType = 'complete-zip';
    backup.backupFormatVersion = 2;

    if (backup.settings.profileAvatar) {
      var avatar = photoBlob(backup.settings.profileAvatar);
      if (avatar.type !== 'image/jpeg' || avatar.size > 5 * 1024 * 1024) {
        throw new Error('头像文件格式或大小超出 ZIP 备份预算。');
      }
      try { await decodePhoto(backup.settings.profileAvatar); }
      catch (error) { throw new Error('头像无法解码，已取消生成 ZIP 完整备份；请重新设置头像。'); }
      backup.profileAvatarFile = 'files/photos/profile-avatar.bin';
      payloads.push({
        path: backup.profileAvatarFile,
        blob: avatar,
        mimeType: avatar.type,
        role: 'profile-avatar'
      });
      delete backup.settings.profileAvatar;
    }

    var attachmentIds = collectAttachmentIds(backup);
    for (var id of attachmentIds) {
      var attachment;
      try { attachment = await Storage.attachments.read(id); }
      catch (error) {
        if (error && error.code === 'not-found') {
          throw new Error('附件未恢复或缺失，无法生成完整 ZIP 备份。');
        }
        throw error;
      }
      payloads.push({
        path: 'files/attachments/' + id + '.bin',
        blob: attachment.blob,
        mimeType: attachment.mimeType,
        role: 'attachment',
        id: attachment.id,
        fileName: attachment.fileName
      });
    }
    var stateBlob = new global.Blob([JSON.stringify(backup)], {type: 'application/json'});
    if (stateBlob.size > MAX_BACKUP_STATE_BYTES) {
      throw new Error('备份业务数据文件超过64MiB导入预算。');
    }
    payloads.push({
      path: 'data/state.json',
      blob: stateBlob,
      mimeType: 'application/json',
      role: 'state'
    });
    var archiveModule = await loadBackupArchiveModule();
    try {
      return await archiveModule.createBackupZip(payloads, {
        exportedAt: backup.exportedAt,
        schemaVersion: backup.schemaVersion,
        onProgress: function (progress) { reportRestoreProgress('export-pack', progress.done, progress.total); }
      });
    } catch (error) { throw archiveError(error, 'create'); }
  }

  function buildLightweightBackupObject(date, sourceBackup) {
    var backup = JSON.parse(JSON.stringify(sourceBackup || buildBackupMetadata(date, false)));
    var photoRefs = [];
    backup.items = backup.items.map(function (item) {
      var row = Object.assign({}, item);
      var refs = MP.getItemImages(item);
      if (refs.length) photoRefs.push({
        itemId: item.id,
        count: refs.length,
        photoIds: Array.isArray(item.photoIds) ? item.photoIds.slice() : []
      });
      delete row.images;
      delete row.photoIds;
      delete row.imageData;
      delete row.image;
      return row;
    });
    var omittedAvatar = Boolean(backup.settings.profileAvatar);
    delete backup.settings.profileAvatar;
    backup.backupType = 'lightweight';
    backup.backupFormatVersion = 1;
    backup.omittedContent = {
      photos: photoRefs,
      attachments: Array.from(collectAttachmentIds(backup)),
      profileAvatar: omittedAvatar
    };
    return backup;
  }

  Storage.getStorageUsage = async function () {
    var st = MP.state;
    var usage = await new Promise(function (resolve, reject) {
      Storage.openIDB(function (db) {
        if (!db) {
          reject(new Error('无法读取 IndexedDB 容量统计。'));
          return;
        }
        var tx;
        var result = {photoBytes: 0, photoCount: 0, attachmentBytes: 0, attachmentCount: 0,
          stagedBytes: 0, stagedPartCount: 0};
        var remaining = 3;
        function finishOne() {
          if (--remaining === 0) resolve(result);
        }
        try {
          tx = db.transaction([MP.IDB_CONFIG.PHOTOS, MP.IDB_CONFIG.ATTACHMENTS,
            MP.IDB_CONFIG.RESTORE_PARTS], 'readonly');
          tx.onabort = function () { reject(tx.error || new Error('容量统计事务失败。')); };
          tx.onerror = function () { reject(tx.error || new Error('容量统计读取失败。')); };
          var photos = tx.objectStore(MP.IDB_CONFIG.PHOTOS).openCursor();
          photos.onsuccess = function () {
            var cursor = photos.result;
            if (!cursor) { finishOne(); return; }
            if (!cursor.value || !Number.isSafeInteger(cursor.value.size) || cursor.value.size < 0) {
              tx.abort();
              return;
            }
            result.photoBytes += cursor.value.size;
            result.photoCount++;
            cursor.continue();
          };
          photos.onerror = function () { tx.abort(); };
          var attachments = tx.objectStore(MP.IDB_CONFIG.ATTACHMENTS).openCursor();
          attachments.onsuccess = function () {
            var cursor = attachments.result;
            if (!cursor) { finishOne(); return; }
            var row = cursor.value;
            if (!row || !row.blob || !Number.isSafeInteger(row.blob.size) || row.blob.size < 0 ||
                row.byteSize !== row.blob.size) {
              tx.abort();
              return;
            }
            result.attachmentBytes += row.blob.size;
            result.attachmentCount++;
            cursor.continue();
          };
          attachments.onerror = function () { tx.abort(); };
          var staged = tx.objectStore(MP.IDB_CONFIG.RESTORE_PARTS).openCursor();
          staged.onsuccess = function () {
            var cursor = staged.result;
            if (!cursor) { finishOne(); return; }
            var row = cursor.value;
            if (!row || !row.blob || !Number.isSafeInteger(row.blob.size) || row.blob.size < 0) {
              tx.abort();
              return;
            }
            result.stagedBytes += row.blob.size;
            result.stagedPartCount++;
            cursor.continue();
          };
          staged.onerror = function () { tx.abort(); };
        } catch (error) {
          if (tx) {
            try { tx.abort(); } catch (abortError) { reject(error || abortError); }
          } else reject(error);
        }
      });
    });
    var business = {
      items: st.items.map(function (item) {
        var row = Object.assign({}, item);
        delete row.images;
        delete row.imageData;
        delete row.image;
        return row;
      }),
      logs: st.logs,
      stockHistory: st.stockHistory,
      cats: st.cats || [],
      weightRecords: st.weightRecords || [],
      medicalRecords: st.medicalRecords || [],
      settings: st.settings
    };
    var quota = null;
    if (global.navigator && global.navigator.storage &&
        typeof global.navigator.storage.estimate === 'function') {
      quota = await global.navigator.storage.estimate();
    }
    return Object.assign(usage, {
      businessBytesEstimate: new global.Blob([JSON.stringify(business)]).size,
      pendingCleanupBytes: usage.stagedBytes,
      pendingCleanupCount: usage.stagedPartCount,
      cleanupStatus: 'staged-only',
      browserUsageEstimate: quota && Number.isFinite(quota.usage) ? quota.usage : null,
      browserQuotaEstimate: quota && Number.isFinite(quota.quota) ? quota.quota : null
    });
  };

  Storage.getStorageDiagnostics = async function () {
    var maxPayloadNodes = 50000;
    var mirror = {
      status: 'unavailable',
      integrity: 'unavailable',
      revision: null,
      bytes: null,
      fieldBytes: [],
      payloads: {count: 0, imageBytes: 0, pdfBytes: 0, otherBytes: 0, truncated: false},
      readErrorName: ''
    };
    var localUsage = {status: 'unavailable', bytes: null, keyCount: null, readErrorName: ''};
    var primary = {status: dbInstance ? 'reading' : 'not-open', revision: null, markerPresent: null};

    function safeRevision(value) {
      return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }

    function labelForField(field) {
      var labels = {
        items: '库存记录',
        logs: '喂养与护理记录',
        stockHistory: '库存历史',
        cats: '猫咪档案',
        weightRecords: '体重记录',
        medicalRecords: '就医记录',
        settings: '设置与档案照片',
        imageData: '旧版图片字段',
        images: '图片字段',
        image: '图片字段',
        profileAvatar: '档案照片',
        attachments: '附件字段',
        pdfData: 'PDF字段',
        data: '数据字段'
      };
      return labels[field] || '其他业务字段';
    }

    function inspectDataUrls(root) {
      var totals = {count: 0, imageBytes: 0, pdfBytes: 0, otherBytes: 0, truncated: false};
      var stack = [{value: root, top: ''}];
      var visited = 0;
      while (stack.length) {
        if (++visited > maxPayloadNodes) {
          totals.truncated = true;
          break;
        }
        var current = stack.pop();
        var value = current.value;
        if (typeof value === 'string') {
          var match = /^data:(image\/[a-z0-9.+-]+|application\/pdf|application\/octet-stream);base64,/i.exec(value);
          if (!match) continue;
          var encoded = value.slice(match[0].length).replace(/\s/g, '');
          var padding = encoded.endsWith('==') ? 2 : (encoded.endsWith('=') ? 1 : 0);
          var bytes = Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
          totals.count++;
          if (match[1].toLowerCase().indexOf('image/') === 0) totals.imageBytes += bytes;
          else if (match[1].toLowerCase() === 'application/pdf') totals.pdfBytes += bytes;
          else totals.otherBytes += bytes;
          continue;
        }
        if (!value || typeof value !== 'object') continue;
        Object.keys(value).forEach(function (key) {
          stack.push({value: value[key], top: current.top || key});
        });
      }
      return totals;
    }

    function readLocalUsage(storage) {
      try {
        if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') {
          return {status: 'unsupported', bytes: null, keyCount: null, readErrorName: ''};
        }
        var bytes = 0;
        var keyCount = storage.length;
        for (var index = 0; index < keyCount; index++) {
          var key = storage.key(index);
          var value = key === null ? null : storage.getItem(key);
          if (key !== null) bytes += utf8ByteLength(key);
          if (value !== null) bytes += utf8ByteLength(value);
        }
        return {status: 'available', bytes: bytes, keyCount: keyCount, readErrorName: ''};
      } catch (error) {
        return {status: 'read-error', bytes: null, keyCount: null,
          readErrorName: safeExceptionName(error)};
      }
    }

    try {
      var localStorage = global.localStorage;
      localUsage = readLocalUsage(localStorage);
      var raw = localStorage.getItem(MP.STORAGE_KEYS.LOCAL_STATE);
      if (raw === null) {
        mirror.status = 'absent';
      } else {
        mirror.bytes = utf8ByteLength(raw);
        var parsed = readStoredValue(raw, 'object');
        mirror.status = parsed.status;
        if (parsed.status === 'valid') {
          var value = parsed.value;
          var integrity = Storage.inspectDataSource('state', parsed);
          mirror.integrity = integrity.status;
          mirror.revision = safeRevision(value.settings && value.settings.lastSavedAt);
          mirror.payloads = inspectDataUrls(value);
          var serializedFields = [];
          Object.keys(value).forEach(function (field) {
            try {
              serializedFields.push({
                label: labelForField(field),
                bytes: utf8ByteLength(JSON.stringify(value[field]))
              });
            } catch (error) {
              serializedFields.push({label: labelForField(field), bytes: null});
            }
          });
          mirror.fieldBytes = serializedFields.filter(function (field) {
            return field.bytes !== null;
          }).sort(function (left, right) { return right.bytes - left.bytes; }).slice(0, 10);
        } else {
          mirror.integrity = parsed.problem || parsed.status;
        }
      }
    } catch (error) {
      mirror.status = 'read-error';
      mirror.readErrorName = safeExceptionName(error);
      localUsage = {status: 'read-error', bytes: null, keyCount: null,
        readErrorName: safeExceptionName(error)};
    }

    if (dbInstance) {
      await new Promise(function (resolve) {
        var tx;
        var settingsRequest;
        var markerRequest;
        try {
          tx = dbInstance.transaction(MP.IDB_CONFIG.STORE, 'readonly');
          settingsRequest = tx.objectStore(MP.IDB_CONFIG.STORE).get(MP.STORAGE_KEYS.SETTINGS);
          markerRequest = tx.objectStore(MP.IDB_CONFIG.STORE).get(MP.STORAGE_KEYS.IDB_COMMIT);
          tx.oncomplete = function () {
            var settings = settingsRequest.result;
            primary = {
              status: settings && typeof settings === 'object' ? 'available' : 'settings-absent',
              revision: safeRevision(settings && settings.lastSavedAt),
              markerPresent: markerRequest.result !== undefined
            };
            resolve();
          };
          tx.onerror = tx.onabort = function () {
            primary = {status: 'read-error', revision: null, markerPresent: null,
              errorName: safeExceptionName(tx.error)};
            resolve();
          };
        } catch (error) {
          primary = {status: 'read-error', revision: null, markerPresent: null,
            errorName: safeExceptionName(error)};
          resolve();
        }
      });
    }

    var usage = null;
    var usageErrorName = '';
    try {
      usage = await Storage.getStorageUsage();
    } catch (error) {
      usageErrorName = safeExceptionName(error);
    }

    return {
      capturedAt: Date.now(),
      revisions: {
        indexedDBObserved: primary.revision,
        indexedDBStatus: primary.status,
        indexedDBMarkerPresent: primary.markerPresent,
        indexedDBValidatedInPage: safeRevision(indexedFullRevision),
        memory: safeRevision(memoryRevision),
        mirror: mirror.revision,
        mirrorIntegrity: mirror.integrity
      },
      mirrorWrite: Object.assign({}, mirrorDiagnostic),
      mirror: mirror,
      localStorage: localUsage,
      usage: usage,
      usageErrorName: usageErrorName
    };
  };

  // 没存成功时，把页面里的数据导出来。和平时的备份一样是 ZIP；ZIP 打包不了（比如附件读不出来）才退回 JSON，
  // 两种都能从「导入备份」读回。
  Storage.exportPreservedMemory = async function () {
    if (!canExportPreservedMemory()) return false;
    var now = new Date();
    try {
      var metadata = JSON.parse(JSON.stringify(buildBackupMetadata(now, true)));
      try {
        var archive = await buildCompleteZipBackup(now, metadata);
        return Storage.triggerFileDownload('meow-pantry-preserved-' + backupFileStamp(now) + '.zip', archive.blob, 'application/zip');
      } catch (zipError) { /* 下面用 JSON 再试一次 */ }
      var backup = await completeBackup(metadata);
      if (Storage.inspectDataSource('backup', valueRecord(backup, true)).status !== 'complete') return false;
      return Storage.triggerFileDownload('meow-pantry-preserved-' +
        backup.exportedAt.replace(/[:.]/g, '-') + '.json', JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
    } catch (error) {
      reportPhotoError('照片缺失或无法解码，已取消导出完整备份。');
      return false;
    }
  };

  Storage.triggerFileDownload = function (filename, content, mimeType) {
    var blob = content && typeof content.slice === 'function' && Number.isSafeInteger(content.size)
      ? content.slice(0, content.size, mimeType) : new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var clickEvent;
    a.href = url;
    a.download = filename;
    a.addEventListener('click', function (event) { clickEvent = event; }, { once: true });
    try {
      document.body.appendChild(a);
      a.click();
      return Boolean(clickEvent && !clickEvent.defaultPrevented);
    } finally {
      a.remove();
      // Large ZIP files can take a while to start saving (notably on iOS), so keep the URL alive for a minute.
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
  };

  // Local time for backup file names: 20261222-224031
  function backupFileStamp(now) {
    return Utils.getNowDateTimeStr(now).replace(/[-:]/g, '').replace(' ', '-') + String(now.getSeconds()).padStart(2, '0');
  }

  function backupExportToken(kind, generatedAt, revision, commit, content, filename, size) {
    return {kind: kind, generatedAt: generatedAt, revision: revision, commit: commit, content: content, filename: filename, size: size};
  }

  // Cheap check for the settings view: is this export still about the data as it is now? (confirmBackupExport
  // re-checks the full content before recording anything.)
  Storage.backupExportTokenCurrent = function (token) {
    return Boolean(token && token.revision === memoryRevision && token.commit === committedCommitId);
  };

  Storage.confirmBackupExport = function (token, callback) {
    if (!token || !['complete', 'lightweight'].includes(token.kind) ||
        typeof token.generatedAt !== 'string' || !Number.isFinite(Date.parse(token.generatedAt))) {
      if (typeof callback === 'function') callback(false, '备份导出确认凭据无效。');
      return;
    }
    withWriteLock(async function (locked, release) {
      if (!Storage.canMutate() || token.revision !== memoryRevision ||
          token.commit !== committedCommitId || token.content !== memoryContent()) {
        release();
        if (typeof callback === 'function') callback(false, '数据已在导出后发生变化，备份提醒未清除。');
        return;
      }
      if (token.kind === 'complete') {
        try {
          if ((await Storage.getUnrestoredMedicalAttachments()).length) {
            release();
            if (typeof callback === 'function') callback(false, '就医附件未恢复，不能确认完整备份。');
            return;
          }
        } catch (error) {
          release();
          if (typeof callback === 'function') callback(false, '就医附件无法完整核验，不能确认完整备份。');
          return;
        }
        if (!Storage.canMutate() || token.revision !== memoryRevision ||
            token.commit !== committedCommitId || token.content !== memoryContent()) {
          release();
          if (typeof callback === 'function') callback(false, '数据已在导出后发生变化，备份提醒未清除。');
          return;
        }
      }
      var patch = token.kind === 'complete' ? {
        lastCompleteBackupAt: token.generatedAt,
        lastBackupDate: token.generatedAt.slice(0, 10),
        lastJsonExportAt: token.generatedAt,
        unsavedChangesCount: 0
      } : {
        lastLightweightBackupAt: token.generatedAt
      };
      saveMain(true, function (saved) {
        if (saved && MP.UI && MP.UI.renderSettingsView) MP.UI.renderSettingsView();
        if (typeof callback === 'function') callback(Boolean(saved),
          saved ? '' : '备份记录保存失败；原始业务数据保持不变。');
      }, false, {locked: locked, release: release}, null, null, patch);
    }, function () {
      if (typeof callback === 'function') callback(false, '无法取得写入锁，未记录备份确认。');
    });
  };

  Storage.exportLightweightJsonBackup = function (onAfter) {
    if (writeBlockMessage(false)) {
      if (typeof onAfter === 'function') onAfter(false);
      return;
    }
    withWriteLock(function (_locked, release) {
      verifyMainForWrite(function (safe) {
        if (!safe) {
          release();
          if (typeof onAfter === 'function') onAfter(false);
          return;
        }
        var now = new Date();
        var revision = memoryRevision;
        var commit = committedCommitId;
        var content = memoryContent();
        var filename = 'meow-pantry-light-' + backupFileStamp(now) + '.json';
        var output;
        try {
          output = buildLightweightBackupObject(now, JSON.parse(JSON.stringify(buildBackupMetadata(now, false))));
          if (!Storage.triggerFileDownload(filename, JSON.stringify(output, null, 2),
              'application/json;charset=utf-8')) {
            release();
            if (typeof onAfter === 'function') onAfter(false);
            return;
          }
        } catch (error) {
          release();
          if (typeof onAfter === 'function') onAfter(false, error.message);
          return;
        }
        release();
        if (typeof onAfter === 'function') onAfter(true,
          backupExportToken('lightweight', now.toISOString(), revision, commit, content, filename));
      }, true);
    }, function () { if (typeof onAfter === 'function') onAfter(false); });
  };

  Storage.exportZipBackup = function (onAfter) {
    if (writeBlockMessage(false)) {
      if (typeof onAfter === 'function') onAfter(false);
      return;
    }
    withWriteLock(function (_locked, release) {
      verifyMainForWrite(function (safe) {
        if (!safe) {
          release();
          if (typeof onAfter === 'function') onAfter(false);
          return;
        }
        var now = new Date();
        var revision = memoryRevision;
        var commit = committedCommitId;
        var content = memoryContent();
        var filename = 'meow-pantry-complete-' + backupFileStamp(now) + '.zip';
        var sourceBackup;
        try { sourceBackup = JSON.parse(JSON.stringify(buildBackupMetadata(now, false))); }
        catch (error) {
          release();
          if (typeof onAfter === 'function') onAfter(false, error.message);
          return;
        }
        release();
        buildCompleteZipBackup(now, sourceBackup).then(function (archive) {
          if (!Storage.triggerFileDownload(filename, archive.blob, 'application/zip')) {
            if (typeof onAfter === 'function') onAfter(false);
            return;
          }
          if (typeof onAfter === 'function') onAfter(true,
            backupExportToken('complete', now.toISOString(), revision, commit, content, filename, archive.blob.size));
        }, function (error) {
          if (typeof onAfter === 'function') onAfter(false, error && error.message || 'ZIP 备份生成失败。');
        });
      });
    }, function () { if (typeof onAfter === 'function') onAfter(false); });
  };

  Storage.exportJsonBackup = function (onAfter) {
    if (writeBlockMessage(false)) {
      if (typeof onAfter === 'function') onAfter(false);
      return;
    }
    var now = new Date();
    function fail() {
      if (typeof onAfter === 'function') onAfter(false);
    }
    withWriteLock(function (_locked, release) {
      verifyMainForWrite(function (safe) {
        var captured;
        if (safe) {
          try {
            captured = {
              backup: JSON.parse(JSON.stringify(buildBackupMetadata(now, false))),
              revision: memoryRevision,
              commit: committedCommitId,
              content: memoryContent()
            };
          } catch (error) {
            safe = false;
          }
        }
        release();
        if (safe) prepareDownload(captured);
        else if (typeof onAfter === 'function') onAfter(false);
      });
    }, fail);

    async function prepareDownload(captured) {
      var localTime = Utils.getNowDateTimeStr(now);
      var name = 'meow-pantry-backup-' + backupFileStamp(now);
      if (collectAttachmentIds(captured.backup).size) {
        if (typeof onAfter === 'function') {
          onAfter(false, '当前数据包含附件；此兼容 JSON 格式不含附件文件，请使用完整 ZIP 备份。');
        }
        return;
      }
      try {
        if (MP.state.settings.lastJsonExportAt &&
            Math.floor(Date.parse(MP.state.settings.lastJsonExportAt) / 1000) === Math.floor(now.getTime() / 1000)) {
          name += '-' + global.crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
        }
        var backupObj = await Storage.buildBackupObject(now, captured.backup);
        backupObj.settings.lastBackupDate = localTime.slice(0, 10);
        backupObj.settings.unsavedChangesCount = 0;
        if (!Storage.triggerFileDownload(name + '.json', JSON.stringify(backupObj, null, 2),
            'application/json;charset=utf-8')) {
          if (typeof onAfter === 'function') onAfter(false);
          return;
        }
      } catch (error) {
        reportPhotoError('照片缺失或无法解码，已取消导出完整备份。');
        if (typeof onAfter === 'function') onAfter(false, error.message);
        return;
      }
      if (typeof onAfter === 'function') onAfter(true,
        backupExportToken('complete', now.toISOString(), captured.revision, captured.commit, captured.content, name + '.json'));
    }
  };

  function rowsToCsv(rows) {
    return '\uFEFF' + rows.map(function (r) {
      return r.map(function (cell) {
        var s = String(cell === null || cell === undefined ? '' : cell).replace(/"/g, '""');
        return '"' + s + '"';
      }).join(',');
    }).join('\r\n');
  }

  function exportCsvRows(name, rows, part) {
    if (loading) {
      writeBlockMessage(false);
      return false;
    }
    if (photoReadOnly) {
      if (!previewSources || previewSources[part] === '无法核对') {
        if (MP.UI && MP.UI.showToast) MP.UI.showToast('该分区无法核对，不能导出。');
        return false;
      }
      rows.unshift(['数据不完整，仅供预览，不是备份', '来源：' + previewSources[part]]);
      name = '不完整_' + name;
    }
    return Storage.triggerFileDownload(name, rowsToCsv(rows), 'text/csv;charset=utf-8');
  }

  Storage.exportItemsCsv = function () {
    var headers = ['属性分组', '分类', '品牌', '品名/口味', '规格', '在库数量', '累计已核销', '单位', '币种', '单价', '生产日期', '保质期', '到期日期', '剩余天数', '是否开封', '开封日期', '拆封余量', '适口性/耐受度', '存放位置', '购入渠道', '备注', '各口味库存'];
    var rows = [headers];
    MP.state.items.forEach(function (it) {
      if (it.sourceBatchId && (Number(it.quantity) || 0) <= 0) return; // avoid duplicating shadow row already counted on active batch's eatenCount
      var ev = Domain.evaluateItem(it);
      var catInfo = MP.CATEGORIES[it.category] || MP.CATEGORIES.dry;
      var grpInfo = MP.CATEGORY_GROUPS[catInfo.group] || MP.CATEGORY_GROUPS.food;
      var shelfStr = it.shelfLifeValue ? (it.shelfLifeValue + (it.shelfLifeUnit === 'days' ? '天' : '个月')) : '';
      var palObj = MP.getPalatabilityBadgeInfo(it);
      var palStr = it.flavors && it.flavors.length ? it.flavors.map(function (flavor) {
        var badge = MP.getPalatabilityBadgeInfo({ category: it.category, palatability: flavor.palatability });
        return flavor.name + '：' + (badge ? badge.label : '未测');
      }).join('；') : palObj ? palObj.label : '';
      var openedFlavors = (it.flavors || []).filter(function (flavor) {
        return flavor.quantity > 0 && flavor.openedDate;
      });
      var eatenQty = (Number(it.quantity) || 0) > 0 ? (Number(it.eatenCount) || 0) : (Number(it.consumedCount) || Number(it.lastQuantity) || 1);
      rows.push([
        grpInfo.label,
        catInfo.label,
        it.brand || '',
        it.name || '',
        Utils.formatItemSpec(it),
        String(it.quantity),
        String(eatenQty),
        it.unit || '',
        it.currency === 'JPY' ? '日元(JPY)' : '人民币(CNY)',
        it.price ? String(it.price) : '',
        it.prodDate || '',
        shelfStr,
        it.expDate || '',
        ev.expDays !== null ? String(ev.expDays) : '',
        Domain.isStockOpened(it) ? '已开封' : '未开封',
        openedFlavors.length ? openedFlavors.map(function (flavor) { return flavor.name + '：' + flavor.openedDate; }).join('；')
          : it.openedDate || it.archivedOpenedDate || '',
        openedFlavors.length ? openedFlavors.filter(function (flavor) { return flavor.openRemainFraction > 0; })
          .map(function (flavor) { return flavor.name + '：' + Utils.formatRemainFractionText(flavor.openRemainFraction, it.unit); }).join('；')
          : it.openRemainFraction ? Utils.formatRemainFractionText(it.openRemainFraction, it.unit) : '',
        palStr,
        it.location || '',
        it.batchCode || '',
        it.notes || '',
        (it.flavors || []).map(function (flavor) {
          return flavor.name + '：' + Utils.formatQuantity(flavor.quantity, it.unit || '件');
        }).join('；')
      ]);
    });
    return exportCsvRows('猫咪粮仓盘点表_' + Utils.getTodayStr() + '.csv', rows, 'items');
  };

  Storage.exportLogsCsv = function () {
    var headers = ['归属日期', '星期', '记录时段', '属性分组', '分类', '品牌', '品名/口味', '份量/用量', '下次提醒日', '备注', '实际喂食时间'];
    var rows = [headers];
    var sorted = MP.state.logs.slice().sort(function (a, b) {
      return String(b.date || '').localeCompare(String(a.date || ''));
    });
    sorted.forEach(function (lg) {
      var product = previewSources && previewSources.mixed ? { brand: lg.brand, name: lg.name } : Domain.resolveLogProduct(lg);
      var catInfo = MP.CATEGORIES[lg.category] || MP.CATEGORIES.dry;
      var grpInfo = MP.CATEGORY_GROUPS[catInfo.group] || MP.CATEGORY_GROUPS.food;
      rows.push([
        lg.date || '',
        Utils.getWeekdayName(lg.date || ''),
        Utils.formatMealSlot(lg.mealSlot),
        grpInfo.label,
        catInfo.label,
        product.brand || '',
        product.name || '',
        lg.amount || '',
        lg.nextDueDate || '',
        lg.note || '',
        MP.isFoodCategory(lg.category) && !Domain.getCareType(lg) ? Utils.normalizeFeedingDateTime(lg.fedAt).replace('T', ' ') : ''
      ]);
    });
    return exportCsvRows('猫咪每日记录_' + Utils.getTodayStr() + '.csv', rows, 'logs');
  };

  Storage.exportStockHistoryCsv = function () {
    var headers = ['变动时间', '操作类型', '分类', '品牌', '品名', '数量变化', '变动前余量', '变动后余量', '单位', '说明备注'];
    var rows = [headers];
    MP.state.stockHistory.forEach(function (h) {
      var actMeta = MP.STOCK_ACTION_META[h.action] || MP.STOCK_ACTION_META.adjust;
      var catInfo = MP.CATEGORIES[h.category] || MP.CATEGORIES.dry;
      rows.push([
        h.timestamp || h.date || '',
        actMeta.label,
        catInfo.label,
        h.brand || '',
        h.name || '',
        h.deltaText || '',
        String(h.beforeQty),
        String(h.afterQty),
        h.unit || '',
        Utils.formatStockHistoryNote(h.action, h.note)
      ]);
    });
    return exportCsvRows('猫咪粮仓库存变动流水_' + Utils.getTodayStr() + '.csv', rows, 'stockHistory');
  };
})(typeof window !== 'undefined' ? window : globalThis);
