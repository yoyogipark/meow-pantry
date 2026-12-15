/* Cat Profile Records and Calendar Calculations */
(function (global) {
  'use strict';
  var MP = global.MeowPantry = global.MeowPantry || {};
  var Utils = MP.Utils;
  var Core = MP.CatProfile = {};

  function dateParts(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var date = new Date(year, month - 1, day, 12);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    return {year: year, month: month, day: day};
  }

  function ordinal(parts) {
    return Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000;
  }

  function leapYear(year) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  }

  function birthdayInYear(birthDate, year) {
    var parts = dateParts(birthDate);
    if (!parts) return '';
    var day = parts.month === 2 && parts.day === 29 && !leapYear(year) ? 28 : parts.day;
    return String(year).padStart(4, '0') + '-' + String(parts.month).padStart(2, '0') + '-' +
      String(day).padStart(2, '0');
  }

  function validDate(value) {
    return !value || Boolean(dateParts(value));
  }

  function makeRevision() {
    return MP.Storage.attachments.createId();
  }

  function profileError(profile) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return '档案资料无效。';
    if (typeof profile.name !== 'string' || !profile.name.trim()) return '请填写猫咪名字。';
    var today = Utils.getLocalTodayStr();
    ['birthDate', 'arrivalDate', 'sterilizationDate'].forEach(function (key) {
      if (profile[key] && (!validDate(profile[key]) || profile[key] > today)) {
        throw new Error('日期无效或晚于今天。');
      }
    });
    if (profile.birthDate && profile.arrivalDate && profile.arrivalDate < profile.birthDate) {
      return '到家日期不能早于出生日期。';
    }
    if (profile.sterilized && profile.sterilizationDate &&
        profile.birthDate && profile.sterilizationDate < profile.birthDate) {
      return '绝育日期不能早于出生日期。';
    }
    if (profile.insurancePercent !== '' && profile.insurancePercent != null &&
        (!Number.isFinite(Number(profile.insurancePercent)) ||
         Number(profile.insurancePercent) < 0 || Number(profile.insurancePercent) > 100)) {
      return '保险赔付比例需为 0–100%。';
    }
    ['insuranceStartDate', 'insuranceEndDate'].forEach(function (key) {
      if (profile[key] && !validDate(profile[key])) throw new Error('保险日期无效。');
    });
    if (profile.insuranceStartDate && profile.insuranceEndDate && profile.insuranceEndDate < profile.insuranceStartDate) {
      return '保险结束日不能早于开始日。';
    }
    if (profile.insuranceAttachmentIds != null && (!Array.isArray(profile.insuranceAttachmentIds) ||
        profile.insuranceAttachmentIds.some(function (id) {
          return typeof id !== 'string' || !Array.isArray(profile.attachmentIds) || !profile.attachmentIds.includes(id);
        }))) {
      return '保险照片引用无效。';
    }
    if (profile.sex && !['female', 'male', 'unknown'].includes(profile.sex)) return '性别选项无效。';
    return '';
  }

  Core.validateProfile = function (profile) {
    try { return profileError(profile); }
    catch (error) { return error.message; }
  };

  Core.validateWeight = function (input) {
    if (!input || typeof input !== 'object') return '体重记录无效。';
    var weight = Number(input.weightKg);
    if (input.weightKg === '' || !Number.isFinite(weight) ||
        weight < 0.1 || weight > 30 || Math.abs(weight * 100 - Math.round(weight * 100)) > 1e-8) {
      return '体重需为 0.1–30kg，最多两位小数。';
    }
    var parts = dateParts(input.date);
    if (!parts) return '请选择有效的测量日期。';
    if (input.date > Utils.getLocalTodayStr()) return '测量日期不能晚于今天。';
    if (input.note != null && typeof input.note !== 'string') return '备注格式无效。';
    return '';
  };

  Core.sortWeights = function (records) {
    return (records || []).slice().sort(function (left, right) {
      return right.date.localeCompare(left.date) ||
        (Number(right.recordedAt) || 0) - (Number(left.recordedAt) || 0) ||
        left.id.localeCompare(right.id);
    });
  };

  Core.latestWeight = function (records, catId) {
    return Core.sortWeights((records || []).filter(function (row) { return row.catId === catId; }))[0] || null;
  };

  Core.ageAt = function (birthDate, today) {
    var birth = dateParts(birthDate);
    var currentDate = today || Utils.getLocalTodayStr();
    var current = dateParts(currentDate);
    if (!birth || !current || birthDate > currentDate) return null;
    var thisYearBirthday = dateParts(birthdayInYear(birthDate, current.year));
    var hadBirthday = currentDate >= birthdayInYear(birthDate, current.year);
    var years = current.year - birth.year;
    if (!hadBirthday) years--;
    var lastBirthday = dateParts(birthdayInYear(birthDate, hadBirthday ? current.year : current.year - 1));
    var months = (current.year - lastBirthday.year) * 12 + current.month - lastBirthday.month;
    if (current.day < birth.day) months--;
    return {years: years, months: Math.max(0, months)};
  };

  Core.birthdayCountdown = function (birthDate, today) {
    var current = today || Utils.getLocalTodayStr();
    var parts = dateParts(current);
    if (!dateParts(birthDate) || !parts || birthDate > current) return null;
    var next = birthdayInYear(birthDate, parts.year);
    if (next < current) next = birthdayInYear(birthDate, parts.year + 1);
    return {date: next, days: ordinal(dateParts(next)) - ordinal(parts)};
  };

  Core.daysSince = function (date, today) {
    var start = dateParts(date);
    var end = dateParts(today || Utils.getLocalTodayStr());
    return start && end && date <= (today || Utils.getLocalTodayStr())
      ? ordinal(end) - ordinal(start) : null;
  };

  Core.birthdayStamps = function (birthDate, today) {
    var age = Core.ageAt(birthDate, today);
    var birth = dateParts(birthDate);
    var current = dateParts(today || Utils.getLocalTodayStr());
    if (!age || !birth || !current) return [];
    var stamps = [];
    for (var year = birth.year + 1; year <= current.year; year++) {
      var date = birthdayInYear(birthDate, year);
      if (date <= (today || Utils.getLocalTodayStr())) {
        stamps.push({age: year - birth.year, date: date, rotation: year % 2 ? -4 : 3});
      }
    }
    return stamps;
  };

  Core.saveProfile = function (input, callback) {
    if (!MP.Storage.canMutate()) { callback(false, '当前数据不可写入。'); return; }
    var error = Core.validateProfile(input);
    if (error) { callback(false, error); return; }
    var state = MP.state;
    var previous = global.structuredClone(state.cats || []);
    var existingIndex = input.id ? previous.findIndex(function (cat) { return cat.id === input.id; }) : -1;
    var existing = existingIndex >= 0 ? previous[existingIndex] : null;
    var profile = Object.assign({}, existing || {}, input, {
      id: existing ? existing.id : input.id || makeRevision(),
      name: input.name.trim(),
      revision: makeRevision(),
      updatedAt: Date.now(),
      attachmentIds: Array.isArray(input.attachmentIds) ? Array.from(new Set(input.attachmentIds)) : []
    });
    if (input.insurancePercent === '' || input.insurancePercent == null) delete profile.insurancePercent;
    else profile.insurancePercent = Number(input.insurancePercent);
    if (existing) state.cats[existingIndex] = profile;
    else state.cats.push(profile);
    MP.Storage.saveToStorage(false, function (ok) {
      if (!ok) {
        state.cats = previous;
        callback(false, '档案未能完整保存，原档案保持不变。');
        return;
      }
      callback(true, '', profile);
    });
  };

  Core.deleteProfile = function (catId, callback) {
    if (!MP.Storage.canMutate()) { callback(false, '当前数据不可写入。'); return; }
    var state = MP.state;
    if (!(state.cats || []).some(function (cat) { return cat.id === catId; })) {
      callback(false, '找不到要删除的猫咪档案。');
      return;
    }
    var cats = global.structuredClone(state.cats || []);
    var weights = global.structuredClone(state.weightRecords || []);
    var medical = global.structuredClone(state.medicalRecords || []);
    state.cats = cats.filter(function (cat) { return cat.id !== catId; });
    state.weightRecords = weights.filter(function (row) { return row.catId !== catId; });
    state.medicalRecords = medical.filter(function (row) { return row.catId !== catId; });
    MP.Storage.saveToStorage(false, function (ok) {
      if (!ok) {
        state.cats = cats;
        state.weightRecords = weights;
        state.medicalRecords = medical;
        callback(false, '档案未能完整删除，原档案、体重和就医记录保持不变。');
        return;
      }
      callback(true);
    }, {requireComplete: true});
  };

  Core.saveWeight = function (input, callback) {
    if (!MP.Storage.canMutate()) { callback(false, '当前数据不可写入。'); return; }
    var error = Core.validateWeight(input);
    if (error) { callback(false, error); return; }
    var state = MP.state;
    if (!(state.cats || []).some(function (cat) { return cat.id === input.catId; })) {
      callback(false, '找不到这条体重记录所属的猫咪档案。');
      return;
    }
    var previous = global.structuredClone(state.weightRecords || []);
    var index = input.id ? previous.findIndex(function (row) { return row.id === input.id; }) : -1;
    var existing = index >= 0 ? previous[index] : null;
    var lastRecordedAt = previous.reduce(function (latest, row) {
      return Math.max(latest, Number(row.recordedAt) || 0);
    }, 0);
    var record = Object.assign({}, existing || {}, input, {
      id: existing ? existing.id : input.id || makeRevision(),
      weightKg: Number(input.weightKg),
      note: String(input.note || '').trim(),
      revision: makeRevision(),
      recordedAt: existing ? existing.recordedAt : Math.max(Date.now(), lastRecordedAt + 1),
      updatedAt: Date.now()
    });
    if (existing) state.weightRecords[index] = record;
    else state.weightRecords.push(record);
    MP.Storage.saveToStorage(false, function (ok) {
      if (!ok) {
        state.weightRecords = previous;
        callback(false, '体重记录未能完整保存，原记录保持不变。');
        return;
      }
      callback(true, '', record);
    });
  };

  Core.deleteWeight = function (recordId, callback) {
    if (!MP.Storage.canMutate()) { callback(false, '当前数据不可写入。'); return; }
    var state = MP.state;
    var previous = global.structuredClone(state.weightRecords || []);
    var previousMedical = global.structuredClone(state.medicalRecords || []);
    state.weightRecords = previous.filter(function (row) { return row.id !== recordId; });
    state.medicalRecords = previousMedical.map(function (row) {
      if (row.weightRecordId !== recordId) return row;
      return Object.assign({}, row, {weightRecordId: '', revision: makeRevision(), updatedAt: Date.now()});
    });
    MP.Storage.saveToStorage(false, function (ok) {
      if (!ok) {
        state.weightRecords = previous;
        state.medicalRecords = previousMedical;
        callback(false, '体重记录未能完整删除，原记录保持不变。');
        return;
      }
      callback(true);
    }, {requireComplete: true});
  };
})(typeof window !== 'undefined' ? window : globalThis);
