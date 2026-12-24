/* Medical visits and their optional, explicitly linked weight records. */
(function (global) {
  'use strict';
  var MP = global.MeowPantry;
  var Utils = MP.Utils;
  var Medical = MP.Medical = {};
  var types = ['疾病就诊', '健康体检', '疫苗接种', '绝育手术', '其他手术', '复诊', '牙科护理', '其他'];
  var recovery = ['治疗中', '观察中', '已康复', '不适用'];
  // 理赔状态（2026-12 改版）：未申请 / 已申请 / 审核中 / 已到账 / 未通过。
  // 旧数据的值读取和保存时统一换成新值；空值按「未申请」处理。
  var insurance = ['未申请', '已申请', '审核中', '已到账', '未通过'];
  var legacyInsurance = {'已赔付': '已到账', '部分赔付': '已到账', '未获赔付': '未通过', '不适用': '未申请'};
  function insuranceStatus(value) {
    var text = typeof value === 'string' ? value.trim() : '';
    if (Object.hasOwn(legacyInsurance, text)) return legacyInsurance[text];
    return insurance.includes(text) ? text : (text ? text : '未申请');
  }

  function id() { return MP.Storage.attachments.createId(); }
  function optionalNumber(value) {
    if (value == null || (typeof value === 'string' && !value.trim())) return null;
    return typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  }
  function validDate(value) {
    return typeof value === 'string' && Utils.normalizeDateStr(value) === value;
  }
  function validOptionalDate(value) { return !value || validDate(value); }
  function validAmount(value) {
    return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
  }
  function normalized(input) {
    var row = Object.assign({}, input);
    row.insuranceStatus = insuranceStatus(row.insuranceStatus);
    ['weightKg', 'totalCost', 'paidAmount'].forEach(function (key) { row[key] = optionalNumber(row[key]); });
    row.expenses = Array.isArray(row.expenses) ? row.expenses.map(function (entry) {
      return {name: String(entry.name || '').trim(), amount: optionalNumber(entry.amount)};
    }) : [];
    return row;
  }

  Medical.visitTypes = types.slice();
  Medical.recoveryStatuses = recovery.slice();
  Medical.insuranceStatuses = insurance.slice();
  Medical.normalizeInsuranceStatus = insuranceStatus;
  // 自付 = 总费用 − 赔付金额，不单独保存；任一项缺失时为 null
  Medical.selfPaid = function (row) {
    var total = optionalNumber(row && row.totalCost);
    var paid = optionalNumber(row && row.paidAmount);
    if (total === null || paid === null || !Number.isFinite(total) || !Number.isFinite(paid)) return null;
    return Math.max(0, Number((total - paid).toPrecision(15)));
  };
  Medical.validate = function (input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return '就医记录无效。';
    if (input.expenses != null && (!Array.isArray(input.expenses) || input.expenses.some(function (entry) {
      return !entry || typeof entry !== 'object' || Array.isArray(entry) ||
        typeof entry.name !== 'string';
    }))) return '费用明细格式无效。';
    if (['hospital', 'reason', 'examItems', 'examResults', 'diagnosis', 'treatment', 'prescriptions',
      'advice', 'claimNumber', 'notes', 'paidDate'].some(function (key) {
      return input[key] != null && typeof input[key] !== 'string';
    })) return '就医记录文字格式无效。';
    if (input.reminderCompleted != null && typeof input.reminderCompleted !== 'boolean') return '复诊提醒状态无效。';
    var row = normalized(input);
    if (!validDate(row.visitDate) || row.visitDate > Utils.getLocalTodayStr()) return '就诊日期无效或晚于今天。';
    if (!types.includes(row.visitType)) return '请选择就诊类型。';
    if (typeof row.title !== 'string' || !row.title.trim()) return '请填写就诊原因。';
    if (!recovery.includes(row.recoveryStatus)) return '请选择有效的康复状态。';
    if (!insurance.includes(row.insuranceStatus)) return '请选择有效的理赔状态。';
    if (!['JPY', 'CNY'].includes(row.currency)) return '请选择有效的币种。';
    if (!validOptionalDate(row.followUpDate) || (row.followUpDate && row.followUpDate < row.visitDate)) {
      return '复诊日期不能早于就诊日期。';
    }
    if (!validOptionalDate(row.claimDate)) return '理赔申请日期无效。';
    if (!validOptionalDate(row.paidDate)) return '到账日期无效。';
    if (!validAmount(row.totalCost) || !validAmount(row.paidAmount)) return '金额不能为负数或无效。';
    if (row.paidAmount !== null && (row.totalCost === null || row.paidAmount > row.totalCost)) {
      return '实际赔付不能超过就医总费用，填写赔付时请先填写总费用。';
    }
    if (row.expenses.some(function (entry) { return !entry.name || entry.amount === null || !validAmount(entry.amount); })) {
      return '请填写每项费用的名称及有效金额。';
    }
    if (row.weightKg !== null) {
      var weightError = MP.CatProfile.validateWeight({date: row.visitDate, weightKg: row.weightKg});
      if (weightError) return weightError;
    }
    if (row.reminderDays != null && ![0, 1, 3, 7].includes(row.reminderDays)) return '复诊提醒选项无效。';
    if (row.reminderDays != null && !row.followUpDate) return '设置复诊提醒前请选择复诊日期。';
    return '';
  };

  function commit(previousRecords, previousWeights, callback, record) {
    MP.Storage.saveToStorage(false, function (ok) {
      if (!ok) {
        MP.state.medicalRecords = previousRecords;
        MP.state.weightRecords = previousWeights;
        callback(false, '就医记录未能完整保存，原数据保持不变。');
      } else callback(true, '', record);
    }, {requireComplete: true});
  }

  Medical.save = function (input, options, callback) {
    options = options || {};
    if (!MP.Storage.canMutate()) { callback(false, '当前数据不可写入。'); return; }
    var error = Medical.validate(input);
    if (error) { callback(false, error); return; }
    var state = MP.state;
    var cat = (state.cats || []).find(function (entry) { return entry.id === input.catId; });
    if (!cat) { callback(false, '找不到所属猫咪档案。'); return; }
    var previousRecords = global.structuredClone(state.medicalRecords || []);
    var previousWeights = global.structuredClone(state.weightRecords || []);
    var index = input.id ? previousRecords.findIndex(function (entry) { return entry.id === input.id; }) : -1;
    var previous = index < 0 ? null : previousRecords[index];
    if (input.id && (!previous || previous.catId !== input.catId || input.revision !== previous.revision)) {
      callback(false, '就医记录已变化或不存在，请重新读取后再编辑。');
      return;
    }
    var action = options.weightAction || 'keep';
    if (!['keep', 'sync', 'delete'].includes(action)) { callback(false, '体重处理选项无效。'); return; }
    if (Object.hasOwn(options, 'attachmentIds') &&
        (!Array.isArray(options.attachmentIds) || options.attachmentIds.length > 40 ||
         options.attachmentIds.some(function (attachmentId) {
           return typeof attachmentId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(attachmentId);
         }) || new Set(options.attachmentIds).size !== options.attachmentIds.length)) {
      callback(false, '就医附件引用无效或数量超过上限。');
      return;
    }
    var attachmentIds = Object.hasOwn(options, 'attachmentIds') ? options.attachmentIds.slice() :
      previous ? (previous.attachmentIds || []).slice() : [];
    var groups = Object.hasOwn(options, 'attachmentGroups') ? options.attachmentGroups :
      previous && previous.attachmentGroups
        ? previous.attachmentGroups.filter(function (entry) { return attachmentIds.includes(entry.attachmentIds[0]); })
        : undefined;
    if (groups !== undefined && (typeof MP.Storage.validMedicalAttachmentGroups !== 'function' ||
        !MP.Storage.validMedicalAttachmentGroups(groups, attachmentIds))) {
      callback(false, '就医附件分类、数量或大小无效。');
      return;
    }
    var row = Object.assign({}, previous || {}, normalized(input));
    var now = Date.now();
    row.id = previous ? previous.id : id();
    row.catId = cat.id;
    row.revision = id();
    row.createdAt = previous ? previous.createdAt : now;
    row.updatedAt = now;
    row.title = row.title.trim();
    row.attachmentIds = attachmentIds;
    if (groups === undefined) delete row.attachmentGroups;
    else row.attachmentGroups = global.structuredClone(groups);
    if (Array.isArray(row._mpUnrestoredAttachments)) {
      row._mpUnrestoredAttachments = row._mpUnrestoredAttachments.filter(function (entry) {
        return row.attachmentIds.includes(entry.id);
      });
      if (!row._mpUnrestoredAttachments.length) delete row._mpUnrestoredAttachments;
    }
    row.weightRecordId = previous ? (previous.weightRecordId || '') : '';
    row.reminderCompleted = Boolean(row.reminderCompleted);
    if (previous) row.insurancePercentSnapshot = previous.insurancePercentSnapshot;
    else row.insurancePercentSnapshot = typeof cat.insurancePercent === 'number' ? cat.insurancePercent : null;

    var weights = previousWeights.slice();
    var linked = row.weightRecordId ? weights.findIndex(function (entry) {
      return entry.id === row.weightRecordId && entry.catId === row.catId;
    }) : -1;
    if (row.weightRecordId && linked < 0) { callback(false, '关联的体重记录不存在或不属于该猫咪。'); return; }
    if (action === 'sync') {
      if (row.weightKg === null) { callback(false, '请填写就诊体重后再同步。'); return; }
      var existingWeight = linked < 0 ? null : weights[linked];
      var lastRecordedAt = weights.reduce(function (latest, entry) {
        return Math.max(latest, Number(entry.recordedAt) || 0);
      }, 0);
      var weight = Object.assign({}, existingWeight || {}, {
        id: existingWeight ? existingWeight.id : id(),
        catId: row.catId, date: row.visitDate, weightKg: row.weightKg,
        note: existingWeight ? existingWeight.note : '',
        revision: id(), recordedAt: existingWeight ? existingWeight.recordedAt : Math.max(now, lastRecordedAt + 1),
        updatedAt: now
      });
      if (linked < 0) weights.push(weight);
      else weights[linked] = weight;
      row.weightRecordId = weight.id;
    } else if (action === 'delete' && linked >= 0) {
      if (previousRecords.some(function (entry) {
        return entry.id !== row.id && entry.weightRecordId === row.weightRecordId;
      })) { callback(false, '关联体重还被其他就医记录引用，不能删除。'); return; }
      weights.splice(linked, 1);
      row.weightRecordId = '';
    }
    state.medicalRecords = previousRecords.slice();
    if (previous) state.medicalRecords[index] = row;
    else state.medicalRecords.push(row);
    state.weightRecords = weights;
    commit(previousRecords, previousWeights, callback, row);
  };

  Medical.remove = function (recordId, options, callback) {
    if (!MP.Storage.canMutate()) { callback(false, '当前数据不可写入。'); return; }
    var state = MP.state;
    var previousRecords = global.structuredClone(state.medicalRecords || []);
    var previousWeights = global.structuredClone(state.weightRecords || []);
    var row = previousRecords.find(function (entry) { return entry.id === recordId; });
    if (!row) { callback(false, '找不到就医记录。'); return; }
    if (options && options.deleteWeight && row.weightRecordId && !previousWeights.some(function (entry) {
      return entry.id === row.weightRecordId && entry.catId === row.catId;
    })) { callback(false, '关联的体重记录不存在或不属于该猫咪。'); return; }
    if (options && options.deleteWeight && row.weightRecordId && previousRecords.some(function (entry) {
      return entry.id !== row.id && entry.weightRecordId === row.weightRecordId;
    })) { callback(false, '关联体重还被其他就医记录引用，不能删除。'); return; }
    state.medicalRecords = previousRecords.filter(function (entry) { return entry.id !== recordId; });
    if (options && options.deleteWeight && row.weightRecordId) {
      state.weightRecords = previousWeights.filter(function (entry) { return entry.id !== row.weightRecordId; });
    }
    commit(previousRecords, previousWeights, callback);
  };

  Medical.changeStatus = function (recordId, patch, callback) {
    var row = (MP.state.medicalRecords || []).find(function (entry) { return entry.id === recordId; });
    if (!row) { callback(false, '找不到就医记录。'); return; }
    var update = {};
    ['recoveryStatus', 'insuranceStatus', 'reminderCompleted'].forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(patch, key)) update[key] = patch[key];
    });
    Medical.save(Object.assign({}, row, update), {weightAction: 'keep'}, callback);
  };
})(typeof window !== 'undefined' ? window : globalThis);

(function (global) {
  'use strict';
  var MP = global.MeowPantry;
  var MAX_BYTES = 100 * 1024 * 1024;
  var imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];

  function imageFromBlob(blob) {
    return new Promise(function (resolve, reject) {
      var url = global.URL.createObjectURL(blob);
      var image = new global.Image();
      image.onload = function () {
        global.URL.revokeObjectURL(url);
        if (!image.naturalWidth || !image.naturalHeight) {
          reject(new Error('图片无法解码，请改用 JPEG。'));
        } else resolve(image);
      };
      image.onerror = function () {
        global.URL.revokeObjectURL(url);
        reject(new Error('图片无法解码，请改用 JPEG。'));
      };
      image.src = url;
    });
  }

  async function prepareImage(file, original) {
    var image = await imageFromBlob(file);
    if (original) return {blob: file, fileName: file.name};
    var scale = Math.min(1, 2560 / Math.max(image.naturalWidth, image.naturalHeight));
    var canvas = global.document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    var context = canvas.getContext('2d');
    if (!context) throw new Error('图片处理失败，请改用 JPEG。');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.9); });
    if (!blob || !blob.size || blob.type !== 'image/jpeg') throw new Error('图片处理失败，请改用 JPEG。');
    return {blob: blob, fileName: file.name.replace(/\.[^.]*$/, '') + '.jpg'};
  }

  MP.MedicalAttachments = {
    maxBytes: MAX_BYTES,
    prepare: async function (file, kind, original) {
      if (!file || !file.size || file.size > MAX_BYTES) throw new Error('附件为空或超过 100 MB。');
      if (kind !== 'photo') throw new Error('照片类别无效。');
      var type = String(file.type || '').toLowerCase();
      if (!imageTypes.includes(type)) throw new Error('请选择 JPEG、PNG、WebP 或 HEIC 照片。');
      try { return await prepareImage(file, original); }
      catch (error) {
        throw new Error('图片处理失败或无法解码，请改用 JPEG。');
      }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
