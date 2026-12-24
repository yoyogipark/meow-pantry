const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

let nextId = 0;
let saves = 0;
let saving = true;
const context = {
  structuredClone, Date, Math, Number, String, Array, Object, Set, Error,
  MeowPantry: {
    Utils: {
      getLocalTodayStr: () => '2026-12-10',
      normalizeDateStr(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '';
        const date = new Date(value + 'T12:00:00');
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
      }
    },
    state: {cats: [{id: 'cat-1', name: '虚构猫', insurancePercent: 70}], weightRecords: [], medicalRecords: []},
    Storage: {
      canMutate: () => true,
      attachments: {createId: () => 'id-' + ++nextId},
      saveToStorage(_silent, callback) { saves++; callback(saving); }
    }
  }
};
context.globalThis = context;
vm.createContext(context);
for (const file of ['js/cat-profile.js', 'js/medical-record.js']) {
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
}
const {Medical, CatProfile, state} = context.MeowPantry;
const input = {
  catId: 'cat-1', visitDate: '2026-12-01', visitType: '疾病就诊', title: '虚构就诊',
  currency: 'JPY', recoveryStatus: '治疗中', insuranceStatus: '审核中',
  totalCost: '1000', paidAmount: '', weightKg: '4.2', expenses: [{name: '检查', amount: '500'}],
  followUpDate: '2026-12-08', reminderDays: 3
};
const save = (row, action = 'keep') => {
  let result;
  Medical.save(row, {weightAction: action}, (...args) => { result = args; });
  return result;
};
context.MeowPantry.Storage.canMutate = () => false;
assert.equal(save(input)[0], false);
assert.equal(saves, 0, 'read-only protection prevents mutation');
context.MeowPantry.Storage.canMutate = () => true;
for (const ids of [['same', 'same'], ['bad/id'], Array(41).fill('id')]) {
  const before = saves;
  let result;
  Medical.save(input, {attachmentIds: ids}, (...args) => { result = args; });
  assert.match(result[1], /附件引用无效或数量超过上限/);
  assert.equal(saves, before);
}
for (const [patch, message] of [
  [{visitDate: '2026-12-11'}, /日期/], [{visitType: ''}, /类型/], [{title: ''}, /就诊原因/],
  [{followUpDate: '2026-11-30'}, /复诊/], [{totalCost: '-1'}, /金额/],
  [{paidAmount: '1001'}, /赔付/], [{totalCost: '', paidAmount: '1'}, /总费用/],
  [{expenses: [null]}, /明细/], [{expenses: [{name: '', amount: '1'}]}, /费用/],
  [{weightKg: '100'}, /体重/], [{reminderDays: 2}, /提醒/]
]) {
  const before = saves;
  assert.match(save({...input, ...patch})[1], message);
  assert.equal(saves, before, 'invalid input never writes');
}
const [created, , record] = save(input, 'sync');
assert.equal(created, true);
assert.equal(state.medicalRecords.length, 1);
assert.equal(state.weightRecords.length, 1);
assert.equal(record.weightRecordId, state.weightRecords[0].id);
assert.equal(record.insurancePercentSnapshot, 70);
assert.equal(record.attachmentIds.length, 0);
const noCost = {...input, totalCost: ' ', paidAmount: '', weightKg: '', expenses: [], title: '不记录费用'};
const [, , noCostRecord] = save(noCost);
assert.equal(noCostRecord.totalCost, null, 'blank cost is not recorded as zero');
assert.equal(save({...input, totalCost: false})[0], false);
Medical.remove(noCostRecord.id, {deleteWeight: false}, () => {});

state.cats[0].insurancePercent = 30;
const [edited, , updated] = save({...record, visitDate: '2026-12-02', weightKg: '4.3'}, 'sync');
assert.equal(edited, true);
assert.equal(state.weightRecords[0].date, '2026-12-02');
assert.equal(state.weightRecords[0].weightKg, 4.3);
assert.equal(updated.insurancePercentSnapshot, 70);
assert.equal(save({...record, title: '过期编辑'})[0], false);
assert.equal(save({...updated, catId: 'other-cat'})[0], false);

const original = JSON.stringify([state.medicalRecords, state.weightRecords]);
saving = false;
assert.equal(save({...updated, weightKg: '4.4'}, 'sync')[0], false);
assert.equal(JSON.stringify([state.medicalRecords, state.weightRecords]), original);
saving = true;
let result;
CatProfile.deleteWeight(updated.weightRecordId, (...args) => { result = args; });
assert.equal(result[0], true);
assert.equal(state.medicalRecords[0].weightRecordId, '');
assert.equal(state.weightRecords.length, 0);

const [resynced, , linked] = save(state.medicalRecords[0], 'sync');
assert.equal(resynced, true);
Medical.changeStatus(linked.id, {recoveryStatus: '已康复', reminderCompleted: true}, (...args) => { result = args; });
assert.equal(result[0], true);
assert.equal(state.medicalRecords[0].recoveryStatus, '已康复');
assert.equal(state.medicalRecords[0].reminderCompleted, true);
saving = false;
const beforeDelete = JSON.stringify([state.cats, state.weightRecords, state.medicalRecords]);
CatProfile.deleteProfile('cat-1', (...args) => { result = args; });
assert.equal(result[0], false);
assert.equal(JSON.stringify([state.cats, state.weightRecords, state.medicalRecords]), beforeDelete);
saving = true;
Medical.remove(linked.id, {deleteWeight: true}, (...args) => { result = args; });
assert.equal(result[0], true);
assert.equal(state.medicalRecords.length, 0);
assert.equal(state.weightRecords.length, 0);
const [, , linkedAgain] = save(input, 'sync');
CatProfile.deleteProfile('cat-1', (...args) => { result = args; });
assert.equal(result[0], true);
assert.ok(linkedAgain.weightRecordId);
assert.equal(state.cats.length, 0);
assert.equal(state.medicalRecords.length, 0);
assert.equal(state.weightRecords.length, 0);
console.log('Medical validation, revisions, atomic weight linkage and rollback pass');
