/* Meow Pantry Dual Storage Engine (Singleton IndexedDB + LocalStorage + Timestamp Sync + Validated Backup/Restore) */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Domain = MP.Domain;
  var Storage = MP.Storage = {};

  var dbInstance = null;
  var dbOpeningCallbacks = null;
  var photoReadOnly = false;
  var loading = true;
  var trustedMemory = false;
  var memoryRevision = 0;
  var fullRevision = 0;
  var indexedFullRevision = 0;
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
  function withWriteLock(run, rejected) {
    var locks = global.navigator && global.navigator.locks;
    if (!locks || typeof locks.request !== 'function') { run(false, function () {}); return; }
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

  function memoryContent(source) {
    var st = source || MP.state;
    var settings = Object.assign({}, st.settings);
    delete settings.lastSavedAt;
    delete settings.lsSlimMode;
    return JSON.stringify([st.items, st.logs, st.stockHistory, settings]);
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

  function contentProblem(items, logs, history, settings, allowIdless) {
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
      if (!complete) { tx.abort(); return; }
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
              reject(new Error('照片缺失或内容已损坏。'));
            } else resolve(blob);
          };
          tx.onabort = function () { reject(new Error('照片读取失败。')); };
        } catch (error) { reject(error); }
      });
    });
  };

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

  async function validatePhotos(items) {
    var sources = new Set(items.flatMap(MP.getItemImages));
    for (var src of sources) await validatedPhotoData(src);
  }

  function reportPhotoError(message) {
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
    var projected = local.settings.schemaVersion === MP.SCHEMA_VERSION && local.settings.lsSlimMode === true
      ? sourceFingerprint(Object.assign({}, local, { settings: Object.assign({}, local.settings, { lsSlimMode: false }) }))
      : localFingerprint;
    // The full marker authenticates a deterministic projection of the current commit.
    // The previous observed mirror is recorded atomically for interrupted mirror writes.
    return (local.commitId === marker.commitId && projected === marker.fingerprint) ||
      (marker.mirrorCommitId !== null && local.commitId === marker.mirrorCommitId &&
        localFingerprint === marker.mirrorFingerprint);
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
    if (local.state.status === 'unsafe' || local.split.status === 'unsafe' ||
        !localMirrorsMatch(marker, local.state, local.split)) return false;
    try {
      var value = Object.assign({}, source, {
        settings: Object.assign({}, source.settings, { lsSlimMode: true }),
        commitId: marker.commitId
      });
      global.localStorage.setItem(MP.STORAGE_KEYS.LOCAL_STATE, JSON.stringify(value));
      rememberSource('local', Storage.inspectDataSource('state', valueRecord(value, true)));
      return true;
    } catch (error) { return false; }
  }

  // A readonly transaction fences the synchronous mirror write against every overlapping
  // IndexedDB writer, including pages that cannot acquire Web Locks.
  function syncMirrors(db, locked, source, marker, snapshot, callback) {
    if (!locked) { callback(false); return; }
    try {
      var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
      var store = tx.objectStore(MP.IDB_CONFIG.STORE);
      var keys = MP.STORAGE_KEYS;
      var commit = store.get(keys.IDB_COMMIT);
      var snap = snapshot && store.get(keys.PRE_RESTORE_SNAPSHOT);
      var mirrored = false;
      (snap || commit).onsuccess = function () {
        var current = readCommitMarker(commit.result);
        var effectiveMarker = marker || current.value;
        if (current.status !== 'valid' || effectiveMarker.commitId !== current.value.commitId ||
            effectiveMarker.fingerprint !== current.value.fingerprint) { finish(false); return; }
        if (source) mirrored = writeReferenceMirror(source, effectiveMarker, true);
        if (snap && snap.result === JSON.stringify(snapshot.value) && localSnapshotStillMatches(snapshot.previous)) {
          try {
            global.localStorage.setItem(keys.PRE_RESTORE_SNAPSHOT, JSON.stringify(snapshotReferenceMirror(snapshot.value)));
          } catch (error) { /* IndexedDB already holds the complete snapshot. */ }
        }
        finish(mirrored);
      };
      tx.onabort = function () { finish(false); };
      function finish(ok) {
        if (!callback) return;
        var done = callback;
        callback = null;
        done(ok);
      }
    } catch (error) { callback(false); }
  }

  Storage.getSaveState = function () {
    return { outcome: saveOutcome, memoryRevision: memoryRevision, fullRevision: fullRevision,
      slimRevision: slimRevision, protected: sessionProtected, retrying: retrying };
  };
  Storage.isSessionProtected = function () { return sessionProtected; };

  function renderSaveProtection() {
    var document = global.document;
    if (!document) return;
    var actions = document.getElementById('sessionSaveProtection');
    if (!actions) return;
    actions.classList.toggle('hidden-view', !sessionProtected && !externalState && !newerSnapshot);
    document.getElementById('retryFullSaveBtn').hidden = !sessionProtected || Boolean(externalState) || recoveryRequiresConfirmation;
    document.getElementById('exportPreservedMemoryBtn').hidden = !sessionProtected;
    document.getElementById('rereadStorageBtn').textContent = sessionProtected ? '重新读取存储数据' : '读取最新数据';
    var viewSources = document.getElementById('inspectStorageSourcesBtn');
    if (viewSources) {
      viewSources.hidden = externalState !== 'conflict';
      if (viewSources.hidden) {
        viewSources.setAttribute('aria-expanded', 'false');
        document.getElementById('storageConflictSources').hidden = true;
      }
    }
    document.getElementById('retryFullSaveBtn').disabled = loading || retrying || savesInFlight > 0 || MP.state.storageHealth.writeConflict;
    document.getElementById('exportPreservedMemoryBtn').disabled = loading;
    document.getElementById('rereadStorageBtn').disabled = loading || retrying || savesInFlight > 0;
    document.getElementById('sessionSaveProtectionText').textContent = !sessionProtected ? '' :
      (saveOutcome === 'blocked' ? '安全检查未通过，本次修改未写入。' : '本次保存失败。') +
      ' 当前数据仍保留在页面内，请先保全数据，暂勿关闭或刷新页面。';
  }

  Storage.canMutate = function () { return !writeBlockMessage(true); };
  var snapshotUnsafe = false;
  var previewSources = null;
  var photoWarning = '数据可能不完整，已进入只读保护。本版本暂不支持在此状态下继续编辑，请勿清除浏览器数据。';

  Storage.isPhotoReadOnly = function () { return photoReadOnly; };
  Storage.isLoading = function () { return loading; };
  Storage.notifyPhotoReadOnly = function () {
    if (MP.UI && MP.UI.showToast) MP.UI.showToast('当前处于只读保护，操作未保存。');
  };

  function writeBlockMessage(silent, duringRestore) {
    if (pendingRestore && !duringRestore) return '正在恢复备份，请稍候。';
    if (externalState && !sessionProtected) return '存储数据已变化，请重新读取。';
    if (!photoReadOnly && !loading && !sessionProtected && !fullCommitPending) return '';
    if (fullCommitPending && !sessionProtected) return '正在完整保存，请稍候。';
    if (sessionProtected) {
      var protectedMessage = '当前数据尚未完整保存，编辑已暂停。';
      if (!silent && MP.UI && MP.UI.showToast) MP.UI.showToast(protectedMessage);
      return protectedMessage;
    }
    var message = photoReadOnly ? '当前处于只读保护，操作未保存。' : '正在读取数据，请稍候。';
    if (!silent && MP.UI && MP.UI.showToast) MP.UI.showToast(message);
    return message;
  }

  Storage.recordCompactSwipeHint = function (onComplete) {
    function finish(ok) { if (typeof onComplete === 'function') onComplete(ok); }
    if (writeBlockMessage(true)) { finish(false); return false; }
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
    photoReadOnly = true;
    showStorageWriteWarning(photoWarning + (hasOldPhotos
      ? ' 预览的照片可能是旧版本，未保存成功的新照片无法从这里找回。' : ' 暂时无法核对原有照片。') +
      (newerLegacyData ? ' 另有时间戳较新的旧版数据，当前预览可能不完整。' : '') +
      (reason ? ' ' + reason : ''));
  }

  function protectData(reason) {
    photoReadOnly = true;
    showStorageWriteWarning(photoWarning + ' ' + reason);
  }

  var databaseOpenMessage = '';

  Storage.openIDB = function (callback) {
    if (dbInstance) {
      callback(dbInstance);
      return;
    }
    if (dbOpeningCallbacks) {
      dbOpeningCallbacks.push(callback);
      return;
    }
    try {
      if (!global.indexedDB) {
        MP.state.storageHealth.idbAvailable = false;
        callback(null);
        return;
      }
      dbOpeningCallbacks = [callback];
      var req = global.indexedDB.open(MP.IDB_CONFIG.NAME, MP.IDB_CONFIG.VERSION);
      var abandoned = false;
      databaseOpenMessage = '';
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains(MP.IDB_CONFIG.STORE)) {
          db.createObjectStore(MP.IDB_CONFIG.STORE);
        }
        if (!db.objectStoreNames.contains(MP.IDB_CONFIG.PHOTOS)) db.createObjectStore(MP.IDB_CONFIG.PHOTOS);
      };
      req.onsuccess = function (ev) {
        if (abandoned) { ev.target.result.close(); return; }
        dbInstance = ev.target.result;
        MP.state.storageHealth.idbAvailable = true;
        dbInstance.onversionchange = function () {
          dbInstance.close();
          dbInstance = null;
          protectData('存储版本已变更，请关闭本页并重新打开应用。');
          renderSaveProtection();
        };
        dbInstance.onclose = function () {
          dbInstance = null;
        };
        var cbs = dbOpeningCallbacks || [];
        dbOpeningCallbacks = null;
        for (var i = 0; i < cbs.length; i++) cbs[i](dbInstance);
      };
      req.onerror = function () {
        if (abandoned) return;
        if (req.error && req.error.name === 'VersionError') {
          databaseOpenMessage = '本机存储版本较新，请更新应用并重新打开。';
        }
        MP.state.storageHealth.idbAvailable = false;
        var cbs = dbOpeningCallbacks || [];
        dbOpeningCallbacks = null;
        for (var i = 0; i < cbs.length; i++) cbs[i](null);
      };
      req.onblocked = function () {
        abandoned = true;
        MP.state.storageHealth.idbAvailable = false;
        databaseOpenMessage = '照片仓库升级受阻，请关闭其他旧页面和主屏幕应用，再重新打开。';
        var cbs = dbOpeningCallbacks || [];
        dbOpeningCallbacks = null;
        for (var i = 0; i < cbs.length; i++) cbs[i](null);
      };
    } catch (err) {
      MP.state.storageHealth.idbAvailable = false;
      dbOpeningCallbacks = null;
      callback(null);
    }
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
    warning.textContent = message || '';
    warning.classList.toggle('hidden-view', !message);
  }

  var committedRevision = 0;

  function inspectLocalMainSources() {
    var records = [MP.STORAGE_KEYS.ITEMS, MP.STORAGE_KEYS.SETTINGS,
      MP.STORAGE_KEYS.LOGS, MP.STORAGE_KEYS.STOCK_HISTORY].map(function (key, index) {
      return readLocalValue(key, index === 1 ? 'object' : 'array');
    });
    return {
      split: Storage.inspectDataSource('split', records),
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
    var requireComplete = Boolean(options && options.requireComplete);
    if (requireComplete) fullCommitPending = true;
    saveMain(isSilentInit, function (ok, outcome, revision) {
      if (requireComplete) fullCommitPending = false;
      if (typeof onComplete === 'function') onComplete(ok, outcome, revision);
    }, false, null, options && options.snapshot, options && options.recoveryPoint);
  };

  Storage.recordSaveRollback = function (revision) {
    if (sessionProtected && revision === memoryRevision) memoryRevision++;
  };

  Storage.retryFullSave = function (onComplete) {
    if (recoveryRequiresConfirmation || MP.state.storageHealth.writeConflict || !sessionProtected || retrying || savesInFlight || loading || !trustedMemory) {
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

  function saveMain(silent, onComplete, retry, heldLock, snapshotPlan, expectedRecoveryPoint, backupMetadata) {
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
    var itemsPayload = JSON.stringify(preparedItems);
    var logsPayload = JSON.stringify(st.logs);
    var histPayload = JSON.stringify(st.stockHistory);
    var saveSettings = Object.assign({}, st.settings, backupMetadata, { lsSlimMode: false });
    var settingsPayload = JSON.stringify(saveSettings);
    var nextCommitId = newCommitId();
    var nextSource = {
      items: safeJsonParse(itemsPayload), settings: safeJsonParse(settingsPayload),
      logs: safeJsonParse(logsPayload), stockHistory: safeJsonParse(histPayload)
    };
    var nextFingerprint = sourceFingerprint(nextSource);
    savedContent = memoryContent(nextSource);
    var committedMarker;
    var newerCommit;

    function finish(outcome) {
      releaseLock();
      var ok = ['idb-with-reference', 'idb-full'].includes(outcome);
      savesInFlight--;
      if (ok && nowTs === memoryRevision) {
        var currentItems = new Set(st.items);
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
      if (ok) committedRevision = Math.max(committedRevision, nowTs);
      if (nowTs === memoryRevision) {
        saveOutcome = outcome;
        var needsProtection = !ok && trustedMemory && validMemory &&
          (sessionProtected || outcome !== 'blocked' || content !== lastFullContent);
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
        rememberIndexedCommit(safeJsonParse(itemsPayload), safeJsonParse(settingsPayload),
          safeJsonParse(logsPayload), safeJsonParse(histPayload));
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
          var store = tx.objectStore(MP.IDB_CONFIG.STORE);
          var requests = [MP.STORAGE_KEYS.ITEMS, MP.STORAGE_KEYS.SETTINGS, MP.STORAGE_KEYS.LOGS,
            MP.STORAGE_KEYS.STOCK_HISTORY].map(function (key) { return store.get(key); });
          var markerRequest = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
          tx.oncomplete = function () { finishWrite(true, status, db); };
          tx.onabort = function () { finishWrite(false, status); };
          var expectedSnapshot = snapshotPlan || expectedRecoveryPoint;
          var snapRequest = expectedSnapshot && store.get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
          (snapRequest || markerRequest).onsuccess = function () {
            if (expectedSnapshot && (expectedSnapshot.commit !== committedCommitId ||
                !snapshotStillMatches(snapRequest, expectedSnapshot.indexed, expectedSnapshot.local))) {
              status = 'stale';
              showStorageWriteWarning('主数据或保护快照已更新，请重新确认操作。');
              tx.abort();
              return;
            }
            var baseline = checkMainBaseline(requests, markerRequest);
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
                if (snapshotPlan) store.put(JSON.stringify(snapshotPlan.value), MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
                store.put(itemsPayload, MP.STORAGE_KEYS.ITEMS);
                store.put(settingsPayload, MP.STORAGE_KEYS.SETTINGS);
                store.put(logsPayload, MP.STORAGE_KEYS.LOGS);
                store.put(histPayload, MP.STORAGE_KEYS.STOCK_HISTORY);
                store.put(JSON.stringify(committedMarker), MP.STORAGE_KEYS.IDB_COMMIT);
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
    var referenceOnly = record.value.referenceOnly === true &&
      record.value.settings && record.value.settings.schemaVersion === MP.SCHEMA_VERSION &&
      record.value.settings.lsSlimMode === true;
    var report = Storage.inspectDataSource(referenceOnly ? 'state' : 'snapshot', record);
    var wrongCarrier = referenceOnly ? !local : local && record.value.settings &&
      record.value.settings.schemaVersion === MP.SCHEMA_VERSION;
    var problem = report.status === 'complete' && !referenceOnly &&
      contentProblem(record.value.items, record.value.logs, record.value.stockHistory, record.value.settings);
    if (wrongCarrier || problem || report.status !== 'complete') {
      return { status: 'invalid', problem: report.reason, value: record.value, raw: record.raw };
    }
    return record;
  }

  function schemaState(settings) {
    if (!Object.prototype.hasOwnProperty.call(settings, 'schemaVersion')) return 'unversioned';
    var version = settings.schemaVersion;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version <= 0) return 'invalid';
    if (version === 3 || version === 4) return 'historical';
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
      }
    }
    var state = records[1].status === 'valid' ? schemaState(records[1].value) : 'unavailable';
    var reason = '';
    if (records.some(function (record) { return record.status === 'error'; })) reason = 'read';
    else if (records.some(function (record) { return record.status === 'invalid'; })) {
      reason = records.some(function (record) { return record.problem === 'parse'; }) ? 'parse' : 'structure';
    } else if (records.some(function (record) { return record.status !== 'valid'; })) reason = 'partial';
    else if (!supportedSchema(state)) reason = 'version';
    else if ([0, 2, 3].some(function (index) { return hasInvalidRows(records[index].value); })) reason = 'rows';
    else if (hasDamagedPhotos(records[0].value)) reason = 'photos';
    else if (state === 'current' && kind === 'split' && records[1].value.lsSlimMode === true) reason = 'slim';
    else if (state === 'current' && (kind === 'split' || kind === 'snapshot' ||
        (kind === 'state' && value.commitId)) &&
        records[0].value.some(function (row) { return !Array.isArray(row.photoIds); })) reason = 'photos';
    else if ((kind === 'snapshot' || kind === 'backup') && records[1].value.lsSlimMode === true) reason = 'slim';
    if (reason === '' && (kind === 'backup' || state !== 'current') &&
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
    }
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

  function checkIdbRequests(requests, revision) {
    var records;
    try {
      records = requests.map(function (request, index) {
        return readStoredValue(request.result, index === 1 ? 'object' : 'array');
      });
    } catch (error) {
      return 'unreadable';
    }
    return sourceWriteStatus([Storage.inspectDataSource('split', records)], revision, ['idb']);
  }

  function checkMainBaseline(requests, markerRequest) {
    var status = checkIdbRequests(requests, committedRevision);
    var records = requests.map(function (request, index) {
      return readStoredValue(request.result, index === 1 ? 'object' : 'array');
    });
    var source = sourceFromRecords(records);
    var fingerprint = sourceFingerprint(source);
    var marker = readCommitMarker(markerRequest.result);
    var local = inspectLocalMainSources();
    var localStatus = sourceWriteStatus([local.split, local.state], committedRevision, ['split', 'local']);
    var coherent = marker.status === 'valid' && marker.value.fingerprint === fingerprint &&
      localStatus !== 'unreadable' && localMirrorsMatch(marker.value, local.state, local.split);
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
      var store = tx.objectStore(MP.IDB_CONFIG.STORE);
      var requests = [MP.STORAGE_KEYS.ITEMS, MP.STORAGE_KEYS.SETTINGS, MP.STORAGE_KEYS.LOGS,
        MP.STORAGE_KEYS.STOCK_HISTORY].map(function (key) { return store.get(key); });
      var marker = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
      var snapshot = inspectSnapshot && store.get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
      if (insideTransaction) marker.onsuccess = function () {
        try {
          var result = checkMainBaseline(requests, marker);
          insideTransaction(result.status, result.newerCommit);
        } catch (error) { /* Auxiliary storage is optional. */ }
      };
      tx.oncomplete = function () {
        var result = checkMainBaseline(requests, marker);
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

  function flushExternalCheck() {
    if (!deferredExternalCheck || loading || savesInFlight || pendingRestore) return;
    deferredExternalCheck = false;
    global.setTimeout(Storage.checkExternalUpdate, 0);
  }

  Storage.checkExternalUpdate = function () {
    if (loading || savesInFlight || pendingRestore) { deferredExternalCheck = true; return; }
    if (photoReadOnly || MP.state.storageHealth.writeConflict) return;
    var base = committedCommitId;
    Storage.openIDB(function (db) {
      if (!db) return;
      verifyIdbMain(db, function (status, newerCommit, snapshotChanged) {
        if (loading || savesInFlight || pendingRestore || base !== committedCommitId) {
          deferredExternalCheck = true;
          flushExternalCheck();
          return;
        }
        if (status !== 'ok') markStorageConflict(newerCommit);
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
    sessionProtected = Boolean(dirty && trustedMemory);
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
        storageChannel.onmessage = Storage.checkExternalUpdate;
      } catch (error) { /* Commit checks also run without notifications. */ }
    }
    global.addEventListener('storage', function (event) {
      var keys = MP.STORAGE_KEYS;
      if (event.key === null || [keys.LOCAL_STATE, keys.ITEMS, keys.SETTINGS, keys.LOGS, keys.STOCK_HISTORY,
        keys.PRE_RESTORE_SNAPSHOT].includes(event.key)) Storage.checkExternalUpdate();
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

  function checkStoredPhotoKeys(db, items, snapshot, callback) {
    try {
      var tx = db.transaction(MP.IDB_CONFIG.PHOTOS, 'readonly');
      var store = tx.objectStore(MP.IDB_CONFIG.PHOTOS);
      var mainComplete = false;
      var snapshotComplete = false;
      checkPhotoKeys(store, photoIds(items), function (complete) { mainComplete = complete; });
      checkPhotoKeys(store, photoIds(snapshot ? snapshot.items : []), function (complete) { snapshotComplete = complete; });
      tx.oncomplete = function () { callback(mainComplete, snapshotComplete); };
      tx.onabort = function () { callback(false, false); };
    } catch (error) { callback(false, false); }
  }

  function snapshotReferenceMirror(snapshot) {
    return Object.assign({}, snapshot, {
      referenceOnly: true,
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
    var migrateMain = source.settings.schemaVersion !== MP.SCHEMA_VERSION;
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
        settings: Object.assign({}, source.settings, { schemaVersion: MP.SCHEMA_VERSION, lsSlimMode: false })
      });
    } catch (error) { callback(false, source, selectedSnapshot, error.message); return; }
    if (migrateSnapshot) {
      var snapshotBlobs = new Map();
      try {
        nextSnapshot = Object.assign({}, selectedSnapshot, {
          items: preparePhotos(selectedSnapshot.items, snapshotBlobs, new Map(seen)),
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

    var keys = [MP.STORAGE_KEYS.ITEMS, MP.STORAGE_KEYS.SETTINGS, MP.STORAGE_KEYS.LOGS, MP.STORAGE_KEYS.STOCK_HISTORY,
      MP.STORAGE_KEYS.IDB_COMMIT, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT];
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
        var store = tx.objectStore(MP.IDB_CONFIG.STORE);
        var requests = keys.map(function (key) { return store.get(key); });
        tx.onabort = fail;
        requests[requests.length - 1].onsuccess = function () {
          var localKeys = keys.slice(0, 4).concat(MP.STORAGE_KEYS.LOCAL_STATE, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
          var unchangedLocal = localKeys.every(function (key, index) {
            var current = readLocalValue(key, index === 1 || index >= 4 ? 'object' : 'array');
            if (index === 5 && !migrateSnapshot) return true;
            var previous = index === 5 ? localSnapshot : localRecords[index];
            return current.status !== 'error' && previous.status !== 'error' && current.raw === previous.raw;
          });
          if (!unchangedLocal || requests.some(function (request, index) {
            if (index === 5 && !migrateSnapshot) return false;
            return request.result !== (index === 5 ? indexedSnapshot.raw : rawMain[index]);
          })) { tx.abort(); return; }
          try {
            writePhotos(tx, blobs, next.items.concat(migrateSnapshot ? nextSnapshot.items : []), [], function () {
              if (migrateMain) {
                [next.items, next.settings, next.logs, next.stockHistory, marker].forEach(function (value, index) {
                  store.put(JSON.stringify(value), keys[index]);
                });
              }
              if (migrateSnapshot) store.put(JSON.stringify(nextSnapshot), MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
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
    if (previewSources || !photoReadOnly) return previewSources;
    var source = '本页内存数据（未重新核对）';
    return { items: source, logs: source, stockHistory: source, settings: source, mixed: true };
  };

  Storage.loadFromStorage = function (done, options) {
    loadMain(done, options, false);
  };

  function loadMain(done, options, confirmedReread) {
    if ((loading && confirmedReread) || (sessionProtected && !confirmedReread) || retrying || savesInFlight || pendingRestore) {
      if (typeof done === 'function') done(false);
      return;
    }
    var priorPreview = previewSources;
    loading = true;
    if (!confirmedReread) indexedFullRevision = 0;
    if (!confirmedReread) trustedMemory = false;
    committedCommitId = null;
    committedFingerprint = null;
    legacyLocalFingerprint = null;
    legacySplitFingerprint = null;
    photoReadOnly = false;
    previewSources = null;
    renderSaveProtection();
    var st = MP.state;
    var lsItems = null;
    var lsSettings = null;
    var lsLogs = null;
    var lsHist = null;
    var lsSnap = null;
    var slimState = null;
    var newerLegacyData = false;
    var hasLocalData = false;
    var referenceMirrorPresent = false;
    var referenceMirrorMissing = false;
    var localRecords = [
      readLocalValue(MP.STORAGE_KEYS.ITEMS, 'array'),
      readLocalValue(MP.STORAGE_KEYS.SETTINGS, 'object'),
      readLocalValue(MP.STORAGE_KEYS.LOGS, 'array'),
      readLocalValue(MP.STORAGE_KEYS.STOCK_HISTORY, 'array'),
      readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object')
    ];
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

    function finalizeLoad(chosenItems, chosenLogs, chosenHist, chosenSettings, snapObj) {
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
          referenceMirrorMissing ? 'IndexedDB 主库完整，本地精简备用副本尚未更新。' : '');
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
      if (Array.isArray(chosenItems)) {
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
        if (!photoReadOnly && !(options && options.retry) && (migratedWeight || migratedSpec)) Storage.saveToStorage(true);
      } else if (!photoReadOnly) {
        // Brand-new user first visit: initialize sample items & logs without touching any existing records
        st.items = Domain.buildSampleItems();
        st.logs = Domain.buildSampleLogs();
        st.stockHistory = [];
        if (!(options && options.retry)) Storage.saveToStorage(true);
      } else {
        st.items = [];
        st.logs = Array.isArray(chosenLogs) ? chosenLogs.map(Domain.sanitizeLog).filter(Boolean) : [];
        st.stockHistory = Array.isArray(chosenHist)
          ? chosenHist.map(Domain.sanitizeStockHistoryEntry).filter(Boolean) : [];
        Storage.applyLoadedSettings(chosenSettings);
      }
      if (trustedMemory && !savesInFlight) lastFullContent = memoryContent();
      if (typeof done === 'function') done(true);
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

    function loadUncertain(reason, idbItems, idbLogs, idbHist, idbSettings, snapshot) {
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

    Storage.openIDB(function (db) {
      if (!db) {
        snapshotUnsafe = true;
        loadUncertain(databaseOpenMessage || '无法打开主存储，无法确认是否有原数据。', null, null, null, null, lsSnap);
        return;
      }
      function readSnapshot(callback) {
        try {
          var snapshotTx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
          var snapshotRequest = snapshotTx.objectStore(MP.IDB_CONFIG.STORE).get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
          snapshotTx.oncomplete = function () {
            var result;
            try {
              result = checkSnapshotRecord(readStoredValue(snapshotRequest.result, 'object'));
            } catch (error) {
              result = { status: 'error', value: null };
            }
            callback(result);
          };
          snapshotTx.onabort = function () { callback({ status: 'error', value: null }); };
        } catch (error) {
          callback({ status: 'error', value: null });
        }
      }
      readSnapshot(function (idbSnapshot) {
        snapshotUnsafe = ['invalid', 'error'].includes(localSnapshot.status) ||
          ['invalid', 'error'].includes(idbSnapshot.status) ||
          Boolean(idbSnapshot.value && idbSnapshot.value.referenceOnly) ||
          Boolean(idbSnapshot.status === 'absent' && lsSnap && lsSnap.referenceOnly);
        var idbSnap = newestRestoreSnapshot(idbSnapshot.value, lsSnap);
      try {
        var tx = db.transaction(MP.IDB_CONFIG.STORE, 'readonly');
        var store = tx.objectStore(MP.IDB_CONFIG.STORE);
        var reqItems = store.get(MP.STORAGE_KEYS.ITEMS);
        var reqSet = store.get(MP.STORAGE_KEYS.SETTINGS);
        var reqLogs = store.get(MP.STORAGE_KEYS.LOGS);
        var reqHist = store.get(MP.STORAGE_KEYS.STOCK_HISTORY);
        var reqCommit = store.get(MP.STORAGE_KEYS.IDB_COMMIT);

        reqCommit.onsuccess = function () {
          var requests = [reqItems, reqSet, reqLogs, reqHist];
          var records = requests.map(function (request, index) {
            try {
              return readStoredValue(request.result, index === 1 ? 'object' : 'array');
            } catch (error) {
              return { status: 'error', problem: 'read', value: null };
            }
          });
          var parsed = records.map(function (record) { return record.value; });
          var idbReport = Storage.inspectDataSource('split', records);
          rememberSource('idb', idbReport);
          var markerReport;
          try { markerReport = readCommitMarker(reqCommit.result); }
          catch (error) { markerReport = { status: 'invalid', value: null }; }
          if (idbReport.status === 'unsafe') {
            var reasons = {
              read: '主存储读取失败，无法确认原数据。',
              parse: '主存储数据解析失败，无法确认原数据。',
              structure: '主存储数据结构无效，无法确认原数据。'
            };
            loadUncertain(reasons[idbReport.reason] || '主存储数据不完整，无法确认原数据。',
              parsed[0], parsed[2], parsed[3], parsed[1], idbSnap);
            return;
          }
          if (markerReport.status === 'invalid' ||
              (markerReport.status === 'valid' && idbReport.status !== 'complete')) {
            loadUncertain('主数据提交标识无法核对，无法确认原数据。',
              parsed[0], parsed[2], parsed[3], parsed[1], idbSnap);
            return;
          }
          var anyIdbData = idbReport.status !== 'absent';
          if (!anyIdbData && !Array.isArray(lsItems) &&
              (hasLocalData || !localReadComplete || idbSnapshot.status !== 'absent')) {
            loadUncertain('存在残留数据或无法读取本地数据，无法确认是否有原数据。', null, null, null, null, idbSnap);
            return;
          }
          var idbItems = parsed[0];
          var idbSet = parsed[1];
          var idbLogs = parsed[2];
          var idbHist = parsed[3];

          if (localProblem && !(idbSet && idbSet.schemaVersion === MP.SCHEMA_VERSION &&
              markerReport.status === 'valid')) {
            loadUncertain('本地主数据读取失败或损坏，无法确认原数据。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          var idbSource = { items: idbItems, logs: idbLogs, stockHistory: idbHist, settings: idbSet };
          indexedFullRevision = idbSet && idbSet.lsSlimMode !== true ? sourceTimestamp(idbSource) : 0;
          var idbFingerprint = idbReport.status === 'complete' ? sourceFingerprint(idbSource) : null;
          if (idbSet && idbSet.schemaVersion === MP.SCHEMA_VERSION && markerReport.status !== 'valid') {
            loadUncertain('新版主数据缺少有效提交标识，无法确认原数据。', idbItems, idbLogs, idbHist, idbSet, idbSnap);
            return;
          }
          function accept(items, logs, history, settings) {
            if (photoReadOnly || !Array.isArray(items)) {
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
            var rawMain = requests.concat(reqCommit).map(function (request) { return request.result; });
            migratePhotoStorage(db, source, idbSnapshot, localSnapshot, rawMain, markerReport,
              localRecords, localStateReport, function (ok, next, snapshot, message) {
                if (!ok) {
                  loadUncertain(message, idbItems, idbLogs, idbHist, idbSet, idbSnap);
                  return;
                }
                checkStoredPhotoKeys(db, next.items, snapshot, function (mainComplete, snapshotComplete) {
                  var mirror = readLocalValue(MP.STORAGE_KEYS.LOCAL_STATE, 'object').value;
                  referenceMirrorPresent = Boolean(mirror && mirror.commitId === committedCommitId &&
                    mirror.settings && mirror.settings.schemaVersion === MP.SCHEMA_VERSION &&
                    mirror.settings.lsSlimMode === true);
                  referenceMirrorMissing = !referenceMirrorPresent;
                  st.storageHealth.lsAvailable = referenceMirrorPresent;
                  if (!mainComplete) protectData('主数据引用的照片缺失，已暂停写入。请保留原数据。');
                  if (!snapshotComplete) snapshotUnsafe = true;
                  finalizeLoad(next.items, next.logs, next.stockHistory, next.settings, snapshotUnsafe ? null : snapshot);
                  if (message && !photoReadOnly && !snapshotUnsafe) showStorageWriteWarning(message);
                });
              });
          }
          if (idbSet && idbSet.schemaVersion === MP.SCHEMA_VERSION && markerReport.status === 'valid') {
            var liveLocal = inspectLocalMainSources();
            if (liveLocal.state.status === 'unsafe' || liveLocal.split.status === 'unsafe' ||
                markerReport.value.fingerprint !== idbFingerprint ||
                !localMirrorsMatch(markerReport.value, liveLocal.state, liveLocal.split)) {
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
            if (markerReport.value.fingerprint !== idbFingerprint ||
                !localMirrorsMatch(markerReport.value, localStateReport, localSplitReport)) {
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
          loadUncertain('主存储读取失败，无法确认原数据。', null, null, null, null, idbSnap);
        };
      } catch (err) {
        loadUncertain('主存储读取失败，无法确认原数据。', null, null, null, null, idbSnap);
      }
      });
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
  function verifySnapshotSafety(callback) {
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
        var request = tx.objectStore(MP.IDB_CONFIG.STORE).get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
        tx.oncomplete = function () {
          var result;
          try { result = checkSnapshotRecord(readStoredValue(request.result, 'object')); }
          catch (error) { result = { status: 'error', value: null }; }
          snapshotUnsafe = result.status === 'error' || result.status === 'invalid' ||
            Boolean(result.value && result.value.referenceOnly) ||
            Boolean(result.status === 'absent' && local.value && local.value.referenceOnly);
          var snapshot = newestRestoreSnapshot(result.value, local.value);
          if (snapshotUnsafe || !snapshot) { callback(!snapshotUnsafe, result.value, local.value); return; }
          validatePhotos(snapshot.items).then(function () {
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
    if (writeBlockMessage(false)) {
      if (typeof callback === 'function') callback(false);
      return;
    }
    withWriteLock(function (locked, release) {
      function done() {
        release();
        if (typeof callback === 'function') callback.apply(null, arguments);
      }
      savePreRestoreSnapshot(done, locked, options && options.defer);
    }, function () { if (typeof callback === 'function') callback(false); });
  };

  function rememberSnapshot(snapshot) {
    MP.state.storageHealth.hasPreRestoreSnapshot = true;
    MP.state.storageHealth.preRestoreSnapshotTime = snapshot.savedAt;
    snapshotBaseline = stableJson(snapshot);
    announceCommit();
  }

  var snapshotBaseline;

  Storage.captureConfirmation = function () {
    return { commit: committedCommitId, revision: memoryRevision, content: memoryContent(), snapshot: snapshotBaseline };
  };

  Storage.confirmationStillCurrent = function (confirmation) {
    return confirmation.commit === committedCommitId && confirmation.revision === memoryRevision &&
      confirmation.content === memoryContent() && confirmation.snapshot === snapshotBaseline;
  };

  function savePreRestoreSnapshot(callback, locked, defer) {
    if (writeBlockMessage(false)) {
      if (typeof callback === 'function') callback(false);
      return;
    }
    verifySnapshotSafety(function (safe, indexedSnapshot, localSnapshot) {
      if (!safe || writeBlockMessage(false)) {
        if (!safe) showStorageWriteWarning('快照不可读取或已损坏，已阻止覆盖快照。');
        if (typeof callback === 'function') callback(false);
        return;
      }
    if (stableJson(indexedSnapshot) !== snapshotBaseline && snapshotBaseline !== undefined) {
      newerSnapshot = true;
      renderSaveProtection();
      showStorageWriteWarning('其他页面已更新保护快照，请重新读取后再确认。');
      callback(false);
      return;
    }
    verifyMainForWrite(async function (safe) {
      if (!safe) {
        if (typeof callback === 'function') callback(false);
        return;
      }
    var st = MP.state;
    var snapObj = {
      savedAt: Utils.getNowDateTimeStr(),
      savedAtMs: Math.max(Date.now(), snapshotTime(indexedSnapshot) + 1, snapshotTime(localSnapshot) + 1),
      settings: Object.assign({}, st.settings, { schemaVersion: MP.SCHEMA_VERSION, lsSlimMode: false }),
      items: st.items.slice(),
      logs: st.logs.slice(),
      stockHistory: st.stockHistory.slice()
    };
    var snapshotRevision = memoryRevision;
    var blobs = new Map();
    try {
      await validatePhotos(snapObj.items);
      snapObj.items = preparePhotos(snapObj.items, blobs, new Map(), true);
    }
    catch (error) {
      reportPhotoError('当前照片缺失或无法解码，已取消保存保护快照。');
      if (typeof callback === 'function') callback(false);
      return;
    }
    if (snapshotRevision !== memoryRevision || savesInFlight) {
      if (typeof callback === 'function') callback(false);
      return;
    }
    if (defer) {
      snapObj = JSON.parse(JSON.stringify(snapObj));
      callback(true, { value: snapObj, blobs: blobs, indexed: indexedSnapshot, local: localSnapshot, commit: committedCommitId });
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
      } : null);
    }

    Storage.openIDB(function (db) {
      if (!db || writeBlockMessage(true)) {
        finish(false);
        return;
      }
      try {
        var tx = photoTransaction(db, 'readwrite');
        var store = tx.objectStore(MP.IDB_CONFIG.STORE);
        var requests = [MP.STORAGE_KEYS.ITEMS, MP.STORAGE_KEYS.SETTINGS, MP.STORAGE_KEYS.LOGS,
          MP.STORAGE_KEYS.STOCK_HISTORY].map(function (key) { return store.get(key); });
        var markerRequest = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
        var snapshotRequest = store.get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
        snapshotRequest.onsuccess = function () {
          var baseline = checkMainBaseline(requests, markerRequest);
          if (snapshotRevision !== memoryRevision ||
              !permitMainWrite(baseline.status, false, baseline.newerCommit) ||
              !snapshotStillMatches(snapshotRequest, indexedSnapshot, localSnapshot)) {
            tx.abort();
            return;
          }
          try {
            writePhotos(tx, blobs, snapObj.items, [], function () {
              store.put(rawSnap, MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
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
    });
    });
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
        settings: settings.settings,
        expectedSnapshot: { indexed: indexedSnapshot, local: localSnapshot }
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

  function rememberBackup(result, rawText) {
    backupReceipts.set(result, { raw: rawText, fingerprint: stableJson(result) });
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
    var report = Storage.inspectDataSource('backup', { status: 'valid', value: parsed });
    var canRestore = report.status === 'complete';
    var restoreError = canRestore ? '' : report.reason === 'photos'
      ? '备份照片无效或只含本机照片引用，不能恢复。'
      : '备份数据不完整、版本不受支持或版本标记冲突，不能恢复。原始文件未更改。';

    var rawItems = null;
    var rawLogs = [];
    var rawHist = [];
    var rawSettings = null;

    if (Array.isArray(parsed)) {
      // Legacy v1 array backup
      rawItems = parsed;
    } else if (Array.isArray(parsed.items)) {
      // v2 / v3 structured backup
      rawItems = parsed.items;
      rawLogs = Array.isArray(parsed.logs) ? parsed.logs : [];
      rawHist = Array.isArray(parsed.stockHistory) ? parsed.stockHistory : [];
      rawSettings = (parsed.settings && typeof parsed.settings === 'object') ? parsed.settings : null;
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
    var problem = canRestore && contentProblem(rawItems, rawLogs, rawHist, rawSettings, canAssignIds);
    if (canRestore && (problem || (unstableIds && !canAssignIds))) {
      canRestore = false;
      restoreError = problem || '存在缺失或重复的记录 ID，无法安全恢复。';
    }
    if ((!supportedSchema(report.versionState) && report.versionState !== 'unavailable') ||
        (report.status === 'unsafe' && report.reason !== 'partial') || problem) {
      return rememberBackup({
        ok: true, canRestore: false, error: restoreError,
        version: Array.isArray(parsed) ? 1 : parsed.version,
        unstableIds: unstableIds, missingIdCount: 0,
        items: rawItems, logs: parsed.logs, stockHistory: parsed.stockHistory, settings: rawSettings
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
      canRestore: canRestore,
      error: restoreError,
      version: Array.isArray(parsed) ? 1 : parsed.version,
      unstableIds: unstableIds,
      missingIdCount: canAssignIds ? wantsIds : 0,
      missingDeductionTargets: missingDeductionTargets,
      detachedArchives: detachedArchives,
      items: validItems,
      logs: Array.isArray(parsed) || Array.isArray(parsed.logs) ? validLogs : undefined,
      stockHistory: Array.isArray(parsed) || Array.isArray(parsed.stockHistory) ? validHist : undefined,
      settings: rawSettings
    }, rawText);
  };

  function hasDeduction(log) {
    return Boolean(log.deductedUnit || log.deductedFrac || log.flavorChange || log.portionChange);
  }

  function stockSignature(item) {
    return JSON.stringify([item.quantity, item.unit, item.unit_net_weight_g, item.unit_spec_value || null, item.unit_spec_unit || '', item.feedUsageUnit || '', item.feedUsagePerItem || null, item.isOpened, item.openedDate, item.openRemainFraction,
      item.eatenCount, item.consumedCount, item.discardedCount || 0, item.finishedDate, item.purchasePackaging || null,
      item.portionRevision || '', item.medicationUsageEvents || [], (item.flavors || []).map(function (flavor) {
        return [flavor.id, flavor.perPack, flavor.quantity, flavor.openedDate, flavor.openRemainFraction, flavor.revision];
      }).sort()]);
  }

  function itemNonStockContent(item) {
    var fields = Object.assign({}, item);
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

  async function equalMergePhotos(left, right) {
    var a = MP.getItemImages(left);
    var b = MP.getItemImages(right);
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      var localBlob = a[i].startsWith(MP.PHOTO_REF_PREFIX)
        ? await Storage.readPhoto(a[i].slice(MP.PHOTO_REF_PREFIX.length)) : photoBlob(a[i]);
      var incomingBlob = photoBlob(b[i]);
      if (localBlob.size !== incomingBlob.size) return false;
      var bytes = new Uint8Array(await localBlob.arrayBuffer());
      var incoming = new Uint8Array(await incomingBlob.arrayBuffer());
      if (bytes.some(function (byte, index) { return byte !== incoming[index]; })) return false;
    }
    return true;
  }

  async function planSmartMerge(backup) {
    if (backup.unstableIds) {
      return { error: '智能合并已取消：备份包含缺少 ID 或 ID 重复的记录，无法安全去重。本地数据未更改。' };
    }
    var st = MP.state;
    if ([st.items, st.logs, st.stockHistory].some(function (rows) {
      var ids = inspectIdentities(rows);
      return ids.duplicate || ids.missing.length;
    })) return { error: '智能合并已取消：本地存在缺失或重复的记录 ID。' };
    var items = st.items.filter(function (item) { return !item.isSample; });
    var logs = st.logs.filter(function (log) { return !log.isSample; });
    var history = st.stockHistory.filter(function (entry) { return !entry.isSample; });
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
            !equalSharedMedicationEvents(local, item) || !(await equalMergePhotos(local, item))) {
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
    logs.sort(function (a, b) { return b.date.localeCompare(a.date); });
    history.sort(function (a, b) { return b.timestamp.localeCompare(a.timestamp); });
    return {
      items: Domain.reconcileBatches(items, true), logs: logs, stockHistory: history,
      dailyFeedGrams: backup.settings && backup.settings.dailyFeedGrams
    };
  }

  function commitBackupState(plan, done, locked) {
    var blocked = writeBlockMessage(false);
    if (blocked) {
      done(false, blocked);
      return;
    }
    if (plan.error) { done(false, plan.error); return; }
    if (Storage.inspectDataSource('state', valueRecord({
      items: plan.items, logs: plan.logs, stockHistory: plan.stockHistory,
      settings: plan.settings || MP.state.settings
    }, true)).status !== 'complete') {
      done(false, '恢复计划不完整或版本不受支持，未写入数据。');
      return;
    }
    if (savesInFlight) { done(false, '正在保存当前数据，请稍后再恢复。'); return; }
    var st = MP.state;
    pendingRestore = true;
    var blobs = new Map();
    var preparedItems;
    try { preparedItems = preparePhotos(plan.items, blobs, new Map()); }
    catch (error) {
      pendingRestore = false;
      flushExternalCheck();
      done(false, error.message);
      return;
    }
    function finish(ok) {
      pendingRestore = false;
      flushExternalCheck();
      done(ok, ok ? '' : '无法完整保存恢复结果，本地数据未更改。');
    }
    if (plan.validateExistingPhotos) {
      validatePhotos(plan.items.filter(function (item) { return Array.isArray(item.photoIds); })).then(write, function () {
        pendingRestore = false;
        flushExternalCheck();
        done(false, '本地照片缺失或无法解码，已取消合并。');
      });
    } else write();

    function write() {
      verifyMainForWrite(function (safe, db) {
        if (!safe) { finish(false); return; }
        var changed = JSON.stringify([plan.items, plan.logs, plan.stockHistory]) !==
          JSON.stringify([st.items, st.logs, st.stockHistory]);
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
        var mergeSettings = Object.assign({}, st.settings, {
          dailyFeedGrams: mergedFeedGrams,
          unsavedChangesCount: (Number(st.settings.unsavedChangesCount) || 0) + (changed ? 1 : 0)
        });
        var settings = Object.assign({}, plan.settings || mergeSettings, {
          lastSavedAt: Math.max(Date.now(), memoryRevision + 1, committedRevision + 1, (st.settings.lastSavedAt || 0) + 1),
          schemaVersion: MP.SCHEMA_VERSION, lsSlimMode: false
        });
        var itemsPayload = JSON.stringify(preparedItems);
        var logsPayload = JSON.stringify(plan.logs);
        var histPayload = JSON.stringify(plan.stockHistory);
        var settingsPayload = JSON.stringify(settings);
        var nextCommitId = newCommitId();
        var nextSource = {
          items: safeJsonParse(itemsPayload), logs: safeJsonParse(logsPayload),
          stockHistory: safeJsonParse(histPayload), settings: safeJsonParse(settingsPayload)
        };
        var nextFingerprint = sourceFingerprint(nextSource);
        var committedMarker;
        var tx;
        try {
          tx = photoTransaction(db, 'readwrite');
          tx.onabort = function () { finish(false); };
          tx.oncomplete = function () {
            st.items = preparedItems;
            st.logs = plan.logs;
            st.stockHistory = plan.stockHistory;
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
          var store = tx.objectStore(MP.IDB_CONFIG.STORE);
          var requests = [MP.STORAGE_KEYS.ITEMS, MP.STORAGE_KEYS.SETTINGS, MP.STORAGE_KEYS.LOGS,
            MP.STORAGE_KEYS.STOCK_HISTORY].map(function (key) { return store.get(key); });
          var markerRequest = store.get(MP.STORAGE_KEYS.IDB_COMMIT);
          var expectedSnapshot = plan.snapshot || plan.expectedSnapshot;
          var snapshotRequest = expectedSnapshot && store.get(MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
          (snapshotRequest || markerRequest).onsuccess = function () {
            if (snapshotRequest && !snapshotStillMatches(snapshotRequest,
                expectedSnapshot.indexed, expectedSnapshot.local)) { tx.abort(); return; }
            var baseline = checkMainBaseline(requests, markerRequest);
            if (!permitMainWrite(baseline.status, true, baseline.newerCommit)) { tx.abort(); return; }
            try {
              committedMarker = buildCommitMarker(nextCommitId,
                baseline.marker ? baseline.marker.commitId : null, nextFingerprint,
                baseline.marker, legacyLocalFingerprint, legacySplitFingerprint);
              rememberPriorMirror(committedMarker, baseline.local.state);
              if (plan.snapshot) plan.snapshot.blobs.forEach(function (blob, id) { blobs.set(id, blob); });
              writePhotos(tx, blobs, plan.snapshot ? preparedItems.concat(plan.snapshot.value.items) : preparedItems,
                baseline.source.items || [], function () {
                if (plan.snapshot) store.put(JSON.stringify(plan.snapshot.value), MP.STORAGE_KEYS.PRE_RESTORE_SNAPSHOT);
                store.put(itemsPayload, MP.STORAGE_KEYS.ITEMS);
                store.put(logsPayload, MP.STORAGE_KEYS.LOGS);
                store.put(histPayload, MP.STORAGE_KEYS.STOCK_HISTORY);
                store.put(settingsPayload, MP.STORAGE_KEYS.SETTINGS);
                store.put(JSON.stringify(committedMarker), MP.STORAGE_KEYS.IDB_COMMIT);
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

  Storage.applyBackupData = function (validated, useSmartMerge, onDone, confirmation) {
    if (writeBlockMessage(false)) {
      if (typeof onDone === 'function') onDone(false, '当前数据正在加载或受保护，未应用备份。');
      return;
    }
    withWriteLock(function (locked, release) {
      function done() {
        release();
        if (typeof onDone === 'function') onDone.apply(null, arguments);
      }
      applyBackupData(validated, useSmartMerge, done, locked, confirmation);
    }, function () { if (typeof onDone === 'function') onDone(false, '无法取得跨页面写入锁，请重试。'); });
  };

  async function applyBackupData(validated, useSmartMerge, onDone, locked, confirmation) {
    var blocked = writeBlockMessage(false);
    if (blocked) {
      if (typeof onDone === 'function') onDone(false, blocked);
      return;
    }
    var receipt = backupReceipts.get(validated);
    var safe = false;
    try {
      safe = Boolean(receipt && validated.canRestore && receipt.fingerprint === stableJson(validated) &&
        Storage.inspectDataSource('backup', { status: 'valid', value: JSON.parse(receipt.raw) }).status === 'complete');
    } catch (error) {
      safe = false;
    }
    if (!safe) {
      var errorMessage = validated && validated.error || '备份未完成安全校验或校验结果已改变，不能恢复。请重新选择备份。';
      if (typeof onDone === 'function') onDone(false, errorMessage);
      else if (MP.UI && MP.UI.showToast) MP.UI.showToast(errorMessage);
      return;
    }
    try {
      var rawBackup = JSON.parse(receipt.raw);
      await validatePhotos(Array.isArray(rawBackup) ? rawBackup : rawBackup.items);
      if (receipt.fingerprint !== stableJson(validated)) throw new Error('备份校验结果已改变。');
    } catch (error) {
      onDone(false, '备份照片缺失、照片无法解码或校验结果已改变，已取消导入。');
      return;
    }
    var st = MP.state;
    var incomingItems = validated.items;
    var incomingLogs = validated.logs;
    var incomingHist = validated.stockHistory;

    verifyMainForWrite(function (safe) {
    if (!safe) {
      if (typeof onDone === 'function') onDone(false, '主数据无法核对，未恢复备份。');
      return;
    }
    if (confirmation && !Storage.confirmationStillCurrent(confirmation)) {
      onDone(false, '主数据已变化，请重新确认恢复。');
      return;
    }
    if (useSmartMerge) {
      var mergeBase = Storage.captureConfirmation();
      planSmartMerge(validated).then(function (plan) {
        if (!Storage.confirmationStillCurrent(mergeBase)) {
          onDone(false, '数据已变化，请重新确认合并。');
          return;
        }
        plan.validateExistingPhotos = true;
        commitBackupState(plan, onDone, locked);
      }, function () { onDone(false, '无法核对商品照片，已取消合并。'); });
    } else {
      var beforeSnapshotRevision = memoryRevision;
      // Save automatic pre-restore snapshot before full overwrite so user never loses local data accidentally!
      savePreRestoreSnapshot(function (ok, snapshot) {
        if (!ok) {
          if (typeof onDone === 'function') onDone(false);
          return;
        }
        if (memoryRevision !== beforeSnapshotRevision) {
          if (typeof onDone === 'function') onDone(false, '保存保护快照期间数据发生了变更，请重新发起恢复。');
          return;
        }
        var settings = { settings: Object.assign({}, st.settings) };
        Storage.applyLoadedSettings(validated.settings, settings);
        settings.settings.lastBackupDate = Utils.getTodayStr();
        settings.settings.unsavedChangesCount = 0;
        if (validated.missingIdCount) {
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
          reserveIdentities({ items: incomingItems, logs: incomingLogs, stockHistory: incomingHist });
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
          settings: settings.settings,
          snapshot: snapshot
        }, onDone, locked);
      }, locked, true);
    }
    });
  }

  function buildBackupMetadata(date, preserveMemory) {
    if (loading || (preserveMemory ? !trustedMemory : photoReadOnly)) throw new Error('只读预览不能生成完整备份。');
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
      stockHistory: st.stockHistory.slice()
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

  Storage.buildBackupObject = function (date) {
    return completeBackup(buildBackupMetadata(date, false));
  };

  Storage.estimateBackup = function () {
    var backup = buildBackupMetadata(null, false);
    var photos = backup.items.flatMap(MP.getItemImages);
    var imageBytes = photos.reduce(function (total, src) {
      if (!src.startsWith(MP.PHOTO_REF_PREFIX)) return total + src.length;
      return total + 4 * Math.ceil(Number(src.split(':')[2]) / 3) + 32;
    }, 0);
    var metadata = backupPhotoRows(backup, function () { return []; });
    return { count: photos.length, photoBytes: imageBytes,
      backupBytes: new global.Blob([JSON.stringify(metadata, null, 2)]).size + imageBytes };
  };

  Storage.exportPreservedMemory = async function () {
    if (!sessionProtected || !trustedMemory || loading) return false;
    try {
      var backup = await completeBackup(buildBackupMetadata(new Date(), true));
      if (Storage.inspectDataSource('backup', valueRecord(backup, true)).status !== 'complete') return false;
      return Storage.triggerFileDownload('meow-pantry-preserved-' +
        backup.exportedAt.replace(/[:.]/g, '-') + '.json', JSON.stringify(backup, null, 2), 'application/json;charset=utf-8');
    } catch (error) {
      reportPhotoError('照片缺失或无法解码，已取消导出完整备份。');
      return false;
    }
  };

  Storage.triggerFileDownload = function (filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType });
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
      setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
    }
  };

  Storage.exportJsonBackup = function (onAfter) {
    if (writeBlockMessage(false)) {
      if (typeof onAfter === 'function') onAfter(false);
      return;
    }
    function fail() {
      if (typeof onAfter === 'function') onAfter(false);
    }
    withWriteLock(function (_locked, release) {
      verifyMainForWrite(function (safe) {
        release();
        if (safe) prepareDownload();
        else fail();
      });
    }, fail);

    async function prepareDownload() {
    var st = MP.state;
    var now = new Date();
    var localTime = Utils.getNowDateTimeStr(now);
    var name = 'meow-pantry-backup-' + localTime.replace(/[-:]/g, '').replace(' ', '-') +
      String(now.getSeconds()).padStart(2, '0');
    var exportRevision = memoryRevision;
    var exportCommit = committedCommitId;
    var exportContent = memoryContent();
    try {
      if (st.settings.lastJsonExportAt &&
          Math.floor(Date.parse(st.settings.lastJsonExportAt) / 1000) === Math.floor(now.getTime() / 1000)) {
        name += '-' + global.crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
      }
      var backupObj = await Storage.buildBackupObject(now);
      backupObj.settings.lastBackupDate = localTime.slice(0, 10);
      backupObj.settings.unsavedChangesCount = 0;
      if (!Storage.triggerFileDownload(name + '.json', JSON.stringify(backupObj, null, 2), 'application/json;charset=utf-8')) {
        fail();
        return;
      }
    } catch (error) {
      reportPhotoError('照片缺失或无法解码，已取消导出完整备份。');
      fail();
      return;
    }

    // The handoff can invoke application callbacks. Reacquire and verify before
    // marking the exported revision as backed up.
    withWriteLock(function (locked, release) {
      if (exportRevision !== memoryRevision || exportCommit !== committedCommitId || exportContent !== memoryContent()) {
        release();
        return;
      }
      if (!Storage.canMutate()) { release(); return; }
      saveMain(true, function (saved) {
        if (saved && MP.UI && MP.UI.renderSettingsView) MP.UI.renderSettingsView();
      }, false, { locked: locked, release: release }, null, null, {
        lastJsonExportAt: now.toISOString(),
        lastBackupDate: localTime.slice(0, 10),
        unsavedChangesCount: 0
      });
    }, function () {});
    if (typeof onAfter === 'function') onAfter(true);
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
