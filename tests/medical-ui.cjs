const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');

const dom = new JSDOM('<section id="viewProfile"><div id="profileContent"></div></section>');
const document = dom.window.document;
const root = document.querySelector('#profileContent');
let nextId = 0;
let failSave = false;
let confirmations = [];
let confirmMessages = [];
let messages = [];
const cat = {id: 'cat-fictional', name: '虚构小猫', allergies: '虚构过敏', insurancePercent: null};
const context = {
  document, FormData: dom.window.FormData, structuredClone, console,
  confirm: message => { confirmMessages.push(message); return confirmations.length ? confirmations.shift() : true; },
  MeowPantry: {
    Utils: {
      escapeHtml: value => String(value).replace(/[&<>"']/g, ch =>
        ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch])),
      getLocalTodayStr: () => '2024-06-15',
      normalizeDateStr: value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '',
      uiIcon: () => ''
    },
    state: {cats: [cat], medicalRecords: [], weightRecords: [], settings: {defaultCurrency: 'CNY'}},
    Storage: {
      canMutate: () => true,
      validMedicalAttachmentGroups: () => true,
      getUnrestoredMedicalAttachments: async () => [],
      attachments: {createId: () => 'fictional-' + (++nextId)},
      saveToStorage(_silent, callback) { callback(!failSave); }
    },
    UI: {
      showToast: message => messages.push(message),
      catStockIcon: expression => '<svg class="cat-stock-icon" viewBox="0 0 32 24">' +
        '<path class="cat-stock-face"/><g class="cat-stock-expression" data-expression="' +
        expression + '"></g></svg>'
    }
  }
};
context.globalThis = context;
for (const file of ['js/cat-profile.js', 'js/medical-record.js', 'js/ui-profile.js']) {
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
}
const MP = context.MeowPantry;
MP.CatProfileUI.bindEvents();
MP.CatProfileUI.render();
const click = action => {
  const element = root.querySelector(`[data-action="${action}"]`);
  assert.ok(element, `missing ${action}`);
  element.click();
};
const clickProfileEditFromMenu = () => {
  if (!root.querySelector('.profile-theme-menu')) click('profile-menu');
  click('profile-edit');
};
const field = name => root.querySelector(`#medicalForm [name="${name}"]`);
const submit = () => root.querySelector('#medicalForm').dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true}));
const change = element => element.dispatchEvent(new dom.window.Event('change', {bubbles: true}));

assert.equal(root.querySelectorAll('.cp-stat').length, 3,
  'home medical statistics keep their three categories even before a visit exists');
assert.equal(root.querySelector('.cp-recent'), null,
  'the empty home card does not show a history shortcut');
assert.equal(root.querySelector('.cp-empty span').textContent, '还没有就医记录');
assert.ok(root.querySelector('.cp-empty [data-action="medical-add"]'),
  'the empty state provides a direct record entry');
click('medical-add');
assert.equal(root.querySelectorAll('#medicalForm > details').length, 5);
assert.deepEqual([...root.querySelectorAll('#medicalForm > details > summary .medical-group-title .disclosure-copy > span:first-child')].map(e => e.textContent),
  ['基本信息', '检查与治疗', '费用与理赔', '照片与单据', '复诊与康复']);
assert.deepEqual([...root.querySelectorAll('#medicalForm [required]')].map(e => e.name),
  ['visitDate', 'visitType', 'title']);
assert.ok([...root.querySelectorAll('#medicalForm > details')].every(e =>
  e.classList.contains('profile-editor-disclosure') &&
  e.querySelector(':scope > summary .profile-editor-summary-arrow')));
assert.deepEqual([...root.querySelectorAll('#medicalForm > details')].map(e => e.open), [true, false, false, false, false],
  'only the basic info section starts expanded');
assert.deepEqual([...root.querySelectorAll('[data-medical-count]')].map(e => e.textContent), ['未填写', '未填写', '未填写']);
assert.deepEqual([...field('visitType').options].map(option => option.textContent),
  ['请选择', '疾病就诊', '健康体检', '疫苗接种', '手术', '复诊', '其他']);
assert.equal(field('visitType').querySelector('option:nth-child(5)').value, '其他手术', 'surgery keeps a stored legacy value');
assert.equal(root.querySelector('#medicalForm details details'), null, 'insurance fields are not nested in a separate card');
assert.equal(field('hospital').closest('.medical-grid'), null, 'hospital has its own row');
assert.equal(field('reason').closest('.medical-grid'), null, 'reason has its own row');
assert.deepEqual([...root.querySelectorAll('#medicalForm .medical-grid')].slice(2).map(e =>
  [...e.querySelectorAll('input, select, textarea')].map(control => control.name)),
  [['currency', 'totalCost'], ['insuranceStatus', 'claimDate'], ['paidAmount', 'claimNumber'],
    ['recoveryStatus', 'followUpDate'], ['reminderDays', 'reminderCompleted']]);
root.querySelector('#medicalForm > details').open = false;
assert.equal(root.querySelector('#medicalForm').checkValidity(), false);
assert.equal(root.querySelector('#medicalForm > details').open, true, 'invalid required fields open their collapsed section');
assert.equal(root.querySelector('#medical-error-visitType').hidden, false);
assert.match(root.querySelector('#medical-error-visitType').textContent, /就诊类型/);
assert.equal(root.querySelector('#medical-error-title').hidden, false);
assert.equal(root.querySelector('[data-medical-optional="examItems"]').hidden, true);
root.querySelector('[data-action="medical-reveal"][data-field="examItems"]').click();
assert.equal(root.querySelector('[data-medical-optional="examItems"]').hidden, false);
assert.equal(root.querySelector('[data-action="medical-reveal"][data-field="examItems"]').hidden, true);
field('examItems').value = '虚构检查项目';
field('examItems').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(root.querySelector('[data-medical-count]').textContent, '已填 1 项');
assert.ok([...root.querySelectorAll('#medicalForm input[type="date"]')].every(e =>
  e.closest('.profile-date-control') && !e.hasAttribute('max')));
field('visitDate').value = '2024-06-14';
change(field('visitDate'));
assert.equal(field('visitDate').closest('.profile-date-control').querySelector('.ios-date-display').textContent, '2024-06-14');
field('visitDate').value = '2024-06-15';
change(field('visitDate'));
assert.equal(field('currency').value, 'CNY');
assert.equal(field('insuranceStatus').value, '不适用');
assert.match(root.querySelector('.medical-claim-title').textContent, /不适用/);
assert.ok(root.querySelector('[name="insuranceStatus"]').closest('details'), 'the claim section is a collapsed disclosure');
assert.match(root.textContent, /虚构过敏/);
assert.doesNotMatch(root.textContent, /附件功能即将开放/);
assert.match(root.textContent, /仅在 App 内显示，不发送系统通知/);
field('visitType').value = '疾病就诊';
change(field('visitType'));
assert.equal(root.querySelector('#medical-error-visitType').hidden, true);
field('title').value = '虚构检查 <测试>';
field('hospital').value = '虚构医院';
field('reason').value = '第一行\n第二行';
field('prescriptions').value = '早上用药\n晚上用药';
field('weightKg').value = '4.2';
field('totalCost').value = '100';
field('totalCost').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
field('followUpDate').value = '2024-06-16';
field('reminderDays').value = '3';
change(field('reminderDays'));
click('medical-expense-add');
assert.equal(field('totalCost').readOnly, true);
assert.equal(field('totalCost').value, '', 'an empty expense amount is not treated as zero');
field('expenseName').value = '虚构检查费';
field('expenseAmount').value = '50';
field('expenseAmount').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(field('totalCost').value, '50');
assert.equal(root.querySelector('#medicalExpenseWarning').hidden, true);
click('medical-expense-add');
const expenseAmounts = root.querySelectorAll('[name="expenseAmount"]');
expenseAmounts[1].value = '25';
expenseAmounts[1].dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(field('totalCost').value, '75');
root.querySelectorAll('[data-action="medical-expense-remove"]')[1].click();
assert.equal(field('totalCost').value, '50');
field('expenseAmount').value = '100';
field('expenseAmount').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(root.querySelector('#medicalExpenseWarning').hidden, true);
root.querySelector('[data-action="medical-expense-remove"]').click();
assert.equal(field('totalCost').readOnly, false);
assert.equal(field('totalCost').value, '');
click('medical-expense-add');
field('expenseName').value = '虚构检查费';
field('expenseAmount').value = '';
field('expenseAmount').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
assert.equal(root.querySelector('#medicalExpenseWarning').hidden, true, 'unknown amounts are not treated as zero');
field('expenseAmount').value = '100';
field('expenseAmount').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
root.querySelectorAll('#medicalForm > details')[1].open = true;
MP.CatProfileUI.render();
assert.equal(field('title').value, '虚构检查 <测试>', 're-render preserves the unsaved draft');
assert.equal(field('expenseAmount').value, '100', 're-render preserves expense items');
assert.equal(root.querySelectorAll('#medicalForm > details')[1].open, true, 're-render preserves expanded sections');
failSave = true;
confirmations = [true];
submit();
assert.equal(field('title').value, '虚构检查 <测试>', 'failed save leaves the draft intact');
assert.equal(MP.state.medicalRecords.length, 0);
assert.equal(MP.state.weightRecords.length, 0);
failSave = false;
cat.insurancePercent = 40;
confirmations = [true];
submit();
assert.equal(MP.state.medicalRecords.length, 1);
let saved = MP.state.medicalRecords[0];
assert.equal(saved.currency, 'CNY');
assert.equal(saved.insuranceStatus, '不适用');
assert.equal(saved.reminderDays, 3);
assert.equal(saved.paidAmount, null);
assert.equal(saved.examItems, '虚构检查项目');
assert.equal(saved.reason, '第一行\n第二行');
assert.equal(saved.prescriptions, '早上用药\n晚上用药');
assert.equal(saved.expenses[0].amount, 100);
assert.equal(saved.insurancePercentSnapshot, 40);
assert.ok(saved.weightRecordId);
assert.equal(MP.state.weightRecords[0].weightKg, 4.2);
assert.match(root.textContent, /虚构检查 <测试>/);
assert.equal(root.querySelector('测试'), null);
assert.doesNotMatch(root.textContent, /检查结果/);
assert.match(root.textContent, /1 天后复诊/);
assert.doesNotMatch(root.textContent, /费用明细合计与总费用不一致/);
assert.match(root.textContent, /预计赔付CNY 40（实际以保险审核为准）/);
saved.totalCost = 120;
click('medical-edit');
assert.equal(field('totalCost').value, '120', 'opening an older mismatched record does not rewrite it');
assert.equal(field('totalCost').readOnly, true);
assert.equal(root.querySelector('#medicalExpenseWarning').hidden, false);
click('medical-back-detail');
saved.totalCost = 100;
MP.CatProfileUI.render();
cat.insurancePercent = 80;

// The detail page now shows statuses as read-only tags; the change handler stays reachable through this probe.
const setStatus = (fieldName, value) => {
  const probe = root.ownerDocument.createElement('select');
  probe.dataset.medicalStatus = fieldName;
  probe.dataset.id = MP.state.medicalRecords[0].id;
  probe.innerHTML = '<option value="' + value + '" selected>' + value + '</option>';
  root.appendChild(probe);
  change(probe);
  probe.remove();
};
assert.equal(root.querySelector('[data-medical-status]'), null, 'the detail page has no status dropdowns');
confirmMessages = [];
confirmations = [false];
const originalWeightRevision = MP.state.weightRecords[0].revision;
setStatus('recoveryStatus', '治疗中');
assert.equal(MP.state.medicalRecords[0].recoveryStatus, '治疗中');
assert.match(confirmMessages[0], /同步关联的体重/);
assert.equal(MP.state.weightRecords[0].revision, originalWeightRevision);
assert.match(root.textContent, /40%/);
assert.doesNotMatch(root.textContent, /80%/);
assert.match(root.textContent, /预计赔付CNY 40（实际以保险审核为准）/);
setStatus('insuranceStatus', '审核中');
assert.match(root.querySelector('.medical-status-tag--pending').textContent, /审核中|治疗中/);
assert.equal(MP.state.medicalRecords[0].insuranceStatus, '审核中');
click('medical-edit');
assert.equal(field('hospital').value, '虚构医院');
assert.equal(field('reason').value, '第一行\n第二行');
assert.equal(field('prescriptions').value, '早上用药\n晚上用药');
assert.equal(field('examItems').value, '虚构检查项目');
assert.equal(root.querySelector('[data-medical-optional="examItems"]').hidden, false);
assert.equal(root.querySelector('[data-action="medical-reveal"][data-field="examItems"]').hidden, true);
assert.ok(root.querySelector('#medicalHospitals option[value="虚构医院"]'));
field('notes').value = '只修改备注';
confirmMessages = [];
confirmations = [false];
submit();
assert.match(confirmMessages[0], /同步关联的体重/, 'unchanged weight and date still require a decision');
assert.equal(MP.state.medicalRecords[0].notes, '只修改备注');
click('medical-edit');
field('weightKg').value = '4.3';
confirmations = [false];
submit();
assert.equal(MP.state.medicalRecords[0].weightKg, 4.3);
assert.equal(MP.state.weightRecords[0].weightKg, 4.2, 'declining synchronization preserves the linked weight');
click('medical-edit');
field('weightKg').value = '';
field('followUpDate').value = '';
confirmations = [false];
submit();
assert.equal(MP.state.medicalRecords[0].reminderDays, null);
assert.equal(MP.state.weightRecords.length, 1, 'declining deletion retains the linked weight');
confirmMessages = [];
confirmations = [true];
setStatus('recoveryStatus', '观察中');
assert.match(confirmMessages[0], /删除关联的体重/);
assert.equal(MP.state.weightRecords.length, 0, 'status changes also offer to delete a linked weight');
setStatus('recoveryStatus', '治疗中');

click('medical-edit');
field('title').value = '不应覆盖其他编辑';
MP.state.medicalRecords[0].revision = 'different-revision';
submit();
assert.equal(field('title').value, '不应覆盖其他编辑');
assert.match(messages.at(-1), /变化或不存在/);
confirmations = [false];
root.querySelector('.form-page-bar [data-action="medical-back-detail"]').click();
assert.equal(field('title').value, '不应覆盖其他编辑', 'declining discard preserves the draft');
confirmations = [true];
click('medical-back-detail');
click('medical-back-history');
cat.insurancePercent = null;
click('medical-add');
field('visitType').value = '健康体检';
field('title').value = '第二次虚构检查';
field('currency').value = 'JPY';
field('totalCost').value = '200';
field('followUpDate').value = '2024-06-14';
field('visitDate').value = '2024-06-13';
submit();
assert.match(root.textContent, /复诊已逾期 1 天/);
click('medical-back-history');
click('medical-home');
assert.equal(root.querySelectorAll('.medical-reminder').length, 0, 'no push-style reminder when reminders are disabled');
MP.state.medicalRecords.find(r => r.currency === 'CNY').paidAmount = 30;
click('medical-history');
assert.equal(root.querySelectorAll('.subpage-header').length, 1);
assert.equal(root.querySelector('.subpage-header h3').textContent, '就医历史');
assert.ok(root.querySelector('.medical-month-head').textContent.includes('共 '), 'unfiltered months show the total count');
assert.equal(root.querySelector('.medical-month-head').textContent.includes('筛选结果'), false);
const stat = (kind, currency) => root.querySelector(`.medical-stat--${kind} [data-currency="${currency}"]`)?.textContent ?? null;
const statNote = () => root.querySelector('.medical-stat-note')?.textContent ?? '';
assert.equal(stat('total', 'CNY'), '100CNY');
assert.equal(stat('self', 'CNY'), '70CNY');
MP.state.medicalRecords.find(r => r.currency === 'CNY').paidAmount = null;
assert.equal(stat('total', 'JPY'), '200JPY');
assert.match(root.textContent, /复诊已逾期 1 天/);
let timeline = [...root.querySelectorAll('.medical-timeline button')];
assert.match(timeline.find(item => item.textContent.includes('虚构检查 <测试>')).textContent, /虚构医院 · CNY 100/);
assert.match(timeline.find(item => item.textContent.includes('第二次虚构检查')).textContent, /JPY 200/);
const chooseFilter = (key, value) => root.querySelector(`[data-action="medical-filter-choice"][data-filter="${key}"][data-value="${value}"]`).click();
click('medical-filter-toggle');
chooseFilter('status', '治疗中');
assert.equal(stat('total', 'CNY'), '100CNY');
assert.equal(stat('total', 'JPY'), null);
chooseFilter('status', '');
chooseFilter('year', '2024');
assert.match(root.textContent, /筛选结果 2 条/);
chooseFilter('type', '健康体检');
assert.equal(stat('total', 'CNY'), null);
assert.equal(stat('total', 'JPY'), '200JPY');
let filter = root.querySelector('[data-medical-filter="keyword"]');
filter.value = '虚';
filter.dispatchEvent(new dom.window.InputEvent('input', {bubbles: true, isComposing: true}));
assert.equal(root.querySelector('[data-medical-filter="keyword"]'), filter, 'IME composition does not replace the input');
filter.value = '虚构';
filter.dispatchEvent(new dom.window.CompositionEvent('compositionend', {bubbles: true}));
filter = root.querySelector('[data-medical-filter="keyword"]');
assert.equal(filter.value, '虚构');
filter.value = '找不到';
change(filter);
assert.match(root.textContent, /没有符合条件/);
filter = root.querySelector('[data-medical-filter="keyword"]');
filter.value = '';
change(filter);
click('medical-detail');
click('medical-complete');
assert.equal(MP.state.medicalRecords.find(r => r.title === '第二次虚构检查').reminderCompleted, true);
confirmMessages = [];
click('medical-delete');
assert.match(confirmMessages[0], /关联体重可选择同时删除或保留/);
assert.match(confirmMessages[0], /附件仅解除引用，不保证释放空间/);
assert.match(confirmMessages[0], /导出备份.*不可撤销/);
assert.equal(MP.state.medicalRecords.length, 1);
function addFixture(title, currency, totalCost, insuranceStatus, paidAmount) {
  MP.Medical.save({
    catId: cat.id, title, currency, totalCost, insuranceStatus, paidAmount,
    visitDate: '2024-06-01', visitType: '其他', recoveryStatus: '不适用',
    expenses: [], reminderDays: null, reminderCompleted: false
  }, {weightAction: 'keep'}, (ok, error) => assert.equal(ok, true, error));
}
addFixture('虚构无保险', 'CNY', 30, '不适用', null);
addFixture('虚构待申请', 'CNY', 500, '未申请', null);
addFixture('虚构已赔付', 'CNY', 1000, '部分赔付', 250);
cat.insurancePercent = 50;
addFixture('虚构未知费用', 'CNY', null, '不适用', null);
cat.insurancePercent = null;
addFixture('虚构未知日元费用', 'JPY', null, '不适用', null);
MP.CatProfileUI.render();
chooseFilter('type', '');
assert.equal(stat('total', 'CNY'), '1630CNY');
assert.equal(stat('self', 'CNY'), '780CNY');
assert.equal(stat('total', 'JPY'), null, 'a currency without any known amount is hidden');
assert.equal(stat('self', 'JPY'), null);
assert.equal(statNote(), '2 条费用未知，未计入统计；2 条理赔待确认，未计入自付');
cat.insurancePercent = 0;
addFixture('虚构零费用', 'JPY', 0, '不适用', null);
cat.insurancePercent = null;
MP.CatProfileUI.render();
assert.equal(stat('total', 'JPY'), '0JPY', 'a zero amount is data and stays visible');
assert.equal(stat('self', 'JPY'), '0JPY');
assert.match(statNote(), /^2 条费用未知，未计入统计/);
timeline = [...root.querySelectorAll('.medical-timeline button')];
assert.equal(timeline.find(item => item.textContent.includes('虚构未知费用')).querySelector('.medical-record-meta'), null);
assert.match(timeline.find(item => item.textContent.includes('虚构零费用')).textContent, /JPY 0/);
timeline.find(item => item.textContent.includes('虚构未知费用')).click();
assert.match(root.textContent, /保险比例快照50%/);
assert.doesNotMatch(root.textContent, /预计赔付/);
click('medical-back-history');
timeline = [...root.querySelectorAll('.medical-timeline button')];
timeline.find(item => item.textContent.includes('虚构零费用')).click();
assert.match(root.textContent, /预计赔付JPY 0（实际以保险审核为准）/);
assert.equal([...root.querySelectorAll('.medical-details dd')].some(e => e.textContent.trim() === '—'), false,
  'detail rows without a value are hidden instead of showing a dash');
assert.equal([...root.querySelectorAll('.medical-details dt')].some(e => ['赔付金额', '理赔编号', '申请日期'].includes(e.textContent)), false);
click('medical-back-history');
let deletionRecord;
MP.Medical.save({
  catId: cat.id, title: '虚构关联体重', currency: 'CNY', totalCost: null, paidAmount: null,
  visitDate: '2024-06-01', visitType: '其他', recoveryStatus: '不适用', insuranceStatus: '不适用',
  weightKg: 4.1, expenses: [], reminderDays: null, reminderCompleted: false
}, {weightAction: 'sync'}, (ok, error, row) => { assert.equal(ok, true, error); deletionRecord = row; });
MP.CatProfileUI.render();
root.querySelector('[data-action="medical-detail"][data-id="' + deletionRecord.id + '"]').click();
confirmMessages = [];
confirmations = [true, false];
click('medical-delete');
assert.equal(confirmMessages.length, 2);
assert.match(confirmMessages[1], /删除关联的体重/);
assert.equal(MP.state.weightRecords.length, 1, 'declining linked-weight deletion preserves it');
assert.ok(!MP.state.medicalRecords.some(row => row.id === deletionRecord.id));
click('medical-home');
const recentLine = root.querySelector('.cp-recent');
assert.ok(recentLine.querySelector('.cp-recent-text') && recentLine.matches('[data-action="medical-detail"]'),
  'the latest visit note opens that record');
assert.ok(root.querySelector('.cp-medical-foot [data-action="medical-history"]'), 'the card links to the full history');
const latestVisit = MP.state.medicalRecords.slice().sort((a, b) =>
  String(b.visitDate || '').localeCompare(String(a.visitDate || '')) ||
  String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
assert.equal(recentLine.querySelector('.cp-recent-text strong').textContent, latestVisit.title,
  'the recent visit bar shows the latest visit project');
assert.equal(recentLine.querySelector('.cp-recent-text time').dateTime, latestVisit.visitDate);
assert.equal(root.querySelectorAll('.cp-medical > p').length, 0, 'no separate latest-visit paragraph');
assert.ok([...root.querySelectorAll('.cp-stats strong')].every(e => e.classList.contains('is-zero') === (e.textContent === '0')),
  'zero counts use the muted style');
{
  const useTheme = name => {
    click('profile-menu');
    root.querySelector(`[data-action="profile-theme"][data-theme="${name}"]`).click();
  };
  useTheme('passport');
  const card = root.querySelector('.cp-card--passport.cp-medical');
  assert.ok(card && card.querySelectorAll('.cp-holes span').length === 6 && card.querySelector('.cp-margin'),
    'the notebook card has binder holes and a margin rule');
  const note = card.querySelector('.cp-note');
  assert.equal(note.dataset.action, 'medical-detail', 'the sticky note opens the latest record');
  assert.equal(note.dataset.id, latestVisit.id);
  assert.equal(note.querySelector('strong').textContent, latestVisit.title);
  assert.equal(note.querySelector('time').dateTime, latestVisit.visitDate);
  assert.equal(card.querySelectorAll('.cp-stats .cp-stat').length, 3);
  assert.ok([...card.querySelectorAll('.cp-stat')].every(tab =>
    tab.classList.contains('is-empty') === (tab.querySelector('strong').textContent === '0')),
  'zero-count tabs use the small muted tab');
  assert.equal(card.querySelector('.cp-medical-foot [data-action="medical-history"]').textContent.trim(), '就医历史');
  note.click();
  assert.ok(root.querySelector('.medical-detail-head'), 'the note opens the record detail');
  click('medical-back-history');
  const newest = root.querySelector('.medical-record-card--note');
  assert.ok(newest && newest.querySelector('.medical-note-tape'), 'only the newest record is a sticky note');
  assert.equal(root.querySelectorAll('.medical-record-card--note').length, 1);
  assert.equal(root.querySelectorAll('.medical-paper .cp-holes span').length, 10);
  assert.equal(root.querySelectorAll('.medical-timeline-item > .cp-paw-dot').length,
    root.querySelectorAll('.medical-timeline-item').length, 'each record sits on the paw timeline');
  assert.ok(root.querySelector('.medical-type-pill[class*="medical-type-pill--"]'), 'type pills carry a tone class');
  assert.ok(root.querySelector('[data-medical-filter="keyword"]') && root.querySelector('.medical-filter-button'),
    'search and filter stay available');
  click('medical-home');
  useTheme('fridge');
  click('medical-history');
  assert.ok(root.querySelector('.medical-paper .medical-record-card--note'), 'the fridge theme shares the passport medical history');
  click('medical-home');
}
MP.state.weightRecords.push({id: 'fictional-weight', catId: cat.id, date: '2024-06-01', weightKg: 4});
clickProfileEditFromMenu();
let deletionMessage = '';
context.confirm = message => { deletionMessage = message; return false; };
click('profile-delete');
assert.match(deletionMessage, /2 条体重记录、7 条就医记录/);
assert.equal(MP.state.cats.length, 1);
click('profile-back');
const medicalApi = MP.Medical;
delete MP.Medical;
click('medical-add');
field('visitType').value = '其他';
field('title').value = '未连接的草稿';
submit();
assert.equal(field('title').value, '未连接的草稿');
assert.match(messages.at(-1), /暂不可用/);

async function attachmentStatusChecks() {
  context.confirm = () => true;
  click('medical-back-history');
  const detail = root.querySelector('[data-action="medical-detail"]');
  assert.ok(detail, root.textContent);
  const record = MP.state.medicalRecords.find(row => row.id === detail.dataset.id);
  record.attachmentIds = ['missing-test-attachment'];
  MP.Storage.getUnrestoredMedicalAttachments = async () => [{recordId: record.id}];
  detail.click();
  await Promise.resolve();
  assert.match(root.querySelector('[data-medical-attachment-status]').textContent, /附件未恢复：1 个/);
  MP.Storage.getUnrestoredMedicalAttachments = async () => { throw new Error('test corruption'); };
  MP.CatProfileUI.render();
  await Promise.resolve();
  assert.match(root.querySelector('[data-medical-attachment-status]').textContent, /无法核验/);
  let finish;
  MP.Storage.getUnrestoredMedicalAttachments = () => new Promise(resolve => { finish = resolve; });
  MP.CatProfileUI.render();
  click('medical-back-history');
  finish([{recordId: record.id}]);
  await Promise.resolve();
  assert.equal(root.querySelector('[data-medical-attachment-status]'), null, 'late results do not update a different view');
  record.visitType = '绝育手术';
  MP.CatProfileUI.render();
  const legacyCard = () => [...root.querySelectorAll('.medical-timeline button')].find(item => item.dataset.id === record.id);
  assert.equal(legacyCard().querySelector('.medical-type-pill').textContent, '手术', 'legacy surgery types display as surgery');
  click('medical-filter-reset');
  assert.equal(root.querySelector('.medical-filter-badge'), null, 'reset clears every panel filter');
  root.querySelector('[data-action="medical-filter-choice"][data-filter="type"][data-value="手术"]').click();
  assert.ok(legacyCard(), 'legacy surgery types match the surgery filter');
  assert.equal(root.querySelector('.medical-filter-badge').textContent, '1');
  assert.equal(root.querySelector('.medical-filter-tag').textContent, '手术');
  root.querySelector('.medical-filter-tag').click();
  assert.equal(root.querySelector('.medical-filter-tag'), null, 'removing a tag clears that filter');
  legacyCard().click();
  click('medical-edit');
  assert.equal(field('visitType').value, '绝育手术', 'editing keeps the stored legacy value');
  assert.equal(field('visitType').selectedOptions[0].textContent, '手术');
  click('medical-back-detail');
  click('medical-back-history');

  // Hidden "not applicable" tag, single dash when nothing is known, and the vaccination detail layout.
  MP.Medical = medicalApi;
  MP.Medical.save({catId: cat.id, title: '虚构疫苗', visitDate: '2024-06-02', visitType: '疫苗接种', currency: 'CNY',
    totalCost: null, insuranceStatus: '不适用', recoveryStatus: '不适用', expenses: [], reminderDays: null,
    reminderCompleted: false}, {weightAction: 'keep'}, (ok, error) => assert.equal(ok, true, error));
  MP.CatProfileUI.render();
  const vaccineCard = [...root.querySelectorAll('.medical-timeline button')].find(item => item.textContent.includes('虚构疫苗'));
  assert.equal(vaccineCard.querySelector('.medical-status-pill'), null, 'the not-applicable claim tag is not listed');
  const unknownFilter = root.querySelector('[data-medical-filter="keyword"]');
  unknownFilter.value = '虚构疫苗';
  change(unknownFilter);
  assert.equal(root.querySelectorAll('.medical-stat--total [data-currency]').length, 0);
  assert.equal(root.querySelector('.medical-stat--total .medical-stat-value').textContent, '—', 'one dash when nothing is known');
  assert.match(root.querySelector('.medical-month-head').textContent, /筛选结果 1 条/);
  [...root.querySelectorAll('.medical-timeline button')].find(item => item.textContent.includes('虚构疫苗')).click();
  assert.equal(root.querySelector('.medical-status-tag'), null, 'vaccinations with no status hide both status tags');
  assert.ok(root.querySelector('.medical-detail-page .form-hang-tag') && root.querySelector('.medical-detail-actions.fm-bar'),
    'detail uses the form title and the bottom action bar');
  assert.equal(root.querySelector('.medical-detail-card .medical-detail-actions'), null, 'no buttons inside the cards');
  assert.deepEqual([...root.querySelectorAll('.medical-detail-group > .medical-group-title')].map(e => e.textContent), ['照片与单据'],
    'groups without content are not rendered');
  click('medical-edit');
  assert.ok(field('recoveryStatus') && field('insuranceStatus'), 'the statuses stay editable');
  const claimWarning = () => root.querySelector('#medicalClaimDateWarning').hidden;
  assert.equal(claimWarning(), true);
  field('claimDate').value = '2024-06-01';
  change(field('claimDate'));
  assert.equal(claimWarning(), false, 'a claim date before the visit date shows an advisory');
  submit();
  assert.ok(MP.state.medicalRecords.some(row => row.title === '虚构疫苗' && row.claimDate === '2024-06-01'),
    'the advisory does not block saving');
  console.log('medical UI tests passed');
}
attachmentStatusChecks().catch(error => { console.error(error); process.exitCode = 1; });
