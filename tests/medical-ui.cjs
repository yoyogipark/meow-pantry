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
// The shared money / date formatters come from the real utils.js (same functions the app uses).
const realUtils = (() => {
  const sandbox = {console};
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('js/utils.js', 'utf8'), sandbox, {filename: 'js/utils.js'});
  return sandbox.MeowPantry.Utils;
})();
const context = {
  document, FormData: dom.window.FormData, structuredClone, console,
  confirm: message => { confirmMessages.push(message); return confirmations.length ? confirmations.shift() : true; },
  MeowPantry: {
    Utils: {
      escapeHtml: value => String(value).replace(/[&<>"']/g, ch =>
        ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch])),
      getLocalTodayStr: () => '2024-06-15',
      normalizeDateStr: value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : '',
      uiIcon: () => '',
      iconTile: () => '',
      deleteRow: realUtils.deleteRow,
      noteField: realUtils.noteField,
      noteView: realUtils.noteView,
      parseAmount: realUtils.parseAmount,
      formatCurrency: realUtils.formatCurrency,
      currencySymbol: realUtils.currencySymbol,
      formatDateWeekday: realUtils.formatDateWeekday,
      getWeekdayName: realUtils.getWeekdayName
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
  e.querySelector(':scope > summary .medical-group-arrow') &&
  e.querySelector(':scope > summary .medical-group-summary')));
assert.deepEqual([...root.querySelectorAll('#medicalForm > details')].map(e => e.open), [true, true, true, true, true],
  'a new record opens basic info and every section that is still empty');
assert.deepEqual([...root.querySelectorAll('[data-medical-count]')].map(e => e.textContent), ['已填 1 项', '未填写', '未填写', '未填写'],
  'every section, including basic info, shows its filled count');
assert.equal(root.querySelectorAll('#medicalForm > details .medical-group-count').length, 5);
assert.deepEqual([...field('visitType').options].map(option => option.textContent),
  ['请选择', '疾病就诊', '健康体检', '疫苗接种', '手术', '复诊', '其他']);
assert.ok(field('visitType').options[0].disabled && field('visitType').options[0].hidden,
  '请选择 is only a placeholder, not a choice in the list');
assert.ok([...root.querySelectorAll('#medicalForm select')].every(select =>
  select.parentElement.matches('.medical-select') && select.parentElement.querySelector('svg')),
  'every dropdown carries the up/down selector icon');
assert.equal(field('weightKg').getAttribute('inputmode'), 'decimal');
assert.equal(field('totalCost').getAttribute('inputmode'), 'decimal');
assert.equal(field('paidAmount').getAttribute('inputmode'), 'decimal');
assert.equal(field('weightKg').closest('.medical-field').querySelector('span').textContent, '体重', 'the unit sits inside the box');
assert.equal(field('weightKg').closest('.medical-affix').textContent, 'kg');
assert.equal(field('totalCost').closest('.medical-affix').querySelector('[data-currency-symbol]').textContent, 'CN¥');
assert.equal(field('diagnosis').placeholder, '例如：趾间炎');
assert.equal(field('treatment').placeholder, '例如：消毒、戴伊丽莎白圈');
assert.equal(field('prescriptions').placeholder, '药名、用量、天数');
assert.equal(field('reason').placeholder, '例如：左前脚第二趾，舔了两天');
assert.ok([...root.querySelectorAll('#medicalForm textarea')].every(e => e.rows === 1), 'long text starts one line high');
assert.equal(field('visitType').querySelector('option:nth-child(5)').value, '其他手术', 'surgery keeps a stored legacy value');
assert.equal(root.querySelector('#medicalForm details details'), null, 'insurance fields are not nested in a separate card');
for (const name of ['hospital', 'title', 'reason', 'treatment', 'prescriptions', 'claimNumber', 'notes']) {
  assert.equal(field(name).closest('.medical-grid'), null, name + ' has its own row');
}
assert.deepEqual([...root.querySelectorAll('#medicalForm .medical-grid')].map(e =>
  [...e.querySelectorAll('input, select, textarea')].map(control => control.name)),
  [['visitDate', 'visitType'], ['diagnosis', 'weightKg'], ['currency', 'totalCost'], ['insuranceStatus', 'claimDate'],
    ['paidAmount', 'paidDate'], ['recoveryStatus', 'followUpDate'], ['reminderDays', 'reminderCompleted']]);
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
assert.equal(field('insuranceStatus').value, '未申请');
assert.deepEqual([...field('insuranceStatus').options].map(option => option.value), ['未申请', '已申请', '审核中', '已到账', '未通过']);
const visible = element => !element.closest('[hidden]');
assert.equal(visible(field('claimDate')), false, '未申请 folds the claim fields away');
assert.equal(visible(field('claimNumber')), false);
assert.equal(visible(field('paidAmount')), false);
assert.equal(visible(root.querySelector('[data-claim-hint]')), true);
assert.match(root.querySelector('[data-claim-hint]').textContent, /选「已到账」后会出现赔付金额和到账日期/);
field('insuranceStatus').value = '审核中';
change(field('insuranceStatus'));
assert.equal(visible(field('claimDate')) && visible(field('claimNumber')), true);
assert.equal(visible(field('paidAmount')), false);
field('insuranceStatus').value = '已到账';
change(field('insuranceStatus'));
assert.equal(visible(field('paidAmount')) && visible(field('paidDate')), true, '已到账 adds the paid amount and date row');
assert.equal(visible(root.querySelector('[data-claim-hint]')), false);
field('insuranceStatus').value = '未申请';
change(field('insuranceStatus'));
assert.equal(visible(field('reminderDays')), false, 'reminder controls wait for a follow-up date');
assert.equal(visible(field('reminderCompleted')), false);
assert.match(root.querySelector('[data-followup-hint]').textContent, /填了复诊日期后，可以设置提醒/);
assert.ok(root.querySelector('[name="insuranceStatus"]').closest('details'), 'the claim section is a collapsible card');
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
field('totalCost').value = '7315';
field('totalCost').dispatchEvent(new dom.window.FocusEvent('focusout', {bubbles: true}));
assert.equal(field('totalCost').value, '7,315', 'the total gains thousands separators on blur');
field('totalCost').dispatchEvent(new dom.window.FocusEvent('focusin', {bubbles: true}));
assert.equal(field('totalCost').value, '7315', 'focusing strips separators for editing');
field('totalCost').value = '100';
field('totalCost').dispatchEvent(new dom.window.Event('input', {bubbles: true}));
field('followUpDate').value = '2024-06-16';
change(field('followUpDate'));
assert.equal(visible(field('reminderDays')) && visible(field('reminderCompleted')), true, 'a follow-up date reveals the reminder controls');
assert.equal(visible(root.querySelector('[data-followup-hint]')), false);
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
assert.equal(saved.insuranceStatus, '未申请');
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
assert.match(root.querySelector('[data-medical-card="followup"]').textContent, /复诊 · 还有 1 天/);
assert.match(root.querySelector('[data-medical-card="followup"]').textContent, /提前 3 天提醒/);
assert.doesNotMatch(root.textContent, /费用明细合计与总费用不一致/);
assert.equal(root.querySelector('.medical-detail-page .form-hang-tag #profileFormTitle').textContent, '就医详情',
  'the detail page uses the shared hang tag');
assert.equal(root.querySelector('.medical-detail-page .form-hang-tag .daily-support').textContent, '虚构小猫的就医记录');
assert.doesNotMatch(root.querySelector('.medical-detail-page .form-hang-tag').textContent, /虚构检查|2024-06-15/,
  'reason and date stay in the head card only');
assert.equal(root.querySelector('.medical-hero-date').textContent, '2024-06-15 · 周六');
assert.equal(root.textContent.split('2024-06-15').length - 1, 1, 'the visit date appears once on the page');
assert.deepEqual([...root.querySelectorAll('.medical-hero-stat')].map(e => e.textContent), ['当天体重4.2kg', '总费用CN¥100']);
assert.equal(root.querySelector('.medical-hero-clinic').textContent, '虚构医院');
assert.equal(root.querySelector('.medical-hero-desc').textContent, '第一行\n第二行');
assert.deepEqual([...root.querySelectorAll('[data-medical-card="exam"] .medical-row dt')].map(e => e.textContent), ['检查', '处方'],
  'only filled rows are shown and weight is not repeated');
assert.equal(root.querySelector('[data-medical-card="fee"] .medical-claim-pill').textContent, '未申请');
assert.equal(root.querySelector('[data-medical-card="fee"] .medical-claim-none').textContent, '未申请理赔');
assert.equal(root.querySelector('.medical-claim-steps'), null, '未申请 shows no progress');
assert.deepEqual([...root.querySelectorAll('.medical-expense-list li')].map(e => e.textContent), ['虚构检查费CN¥100']);
assert.equal(root.querySelector('.medical-expense-total').textContent, '合计CN¥100');
assert.equal(root.querySelector('[data-action="medical-delete"]'), null, 'the detail page no longer deletes');
assert.equal(root.querySelector('.medical-detail-actions'), null, 'no bottom action bar on the detail page');
assert.equal(root.querySelector('.form-hang-tag .page-hero-action[data-action="medical-edit"]').getAttribute('aria-label'), '编辑就医记录');
assert.equal(root.querySelector('.form-float-back'), null, 'detail keeps only the in-page back pill');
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
assert.equal(confirmMessages.length, 0, 'status changes without a weight change do not ask about weight sync');
assert.equal(MP.state.weightRecords[0].revision, originalWeightRevision);
setStatus('insuranceStatus', '审核中');
assert.equal(root.querySelector('.medical-claim-pill').textContent, '审核中');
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
assert.equal(confirmMessages.length, 0, 'unchanged weight saves without a sync prompt');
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
assert.equal(confirmMessages.length, 0, 'status change with unchanged weight does not prompt');
assert.equal(MP.state.weightRecords.length, 1, 'status change leaves the linked weight alone');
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
assert.match(root.textContent, /复诊 · 已逾期 1 天/);
click('medical-back-history');
click('medical-home');
assert.equal(root.querySelectorAll('.medical-reminder').length, 0, 'no push-style reminder when reminders are disabled');
Object.assign(MP.state.medicalRecords.find(r => r.currency === 'CNY'), {paidAmount: 30, insuranceStatus: '已到账'});
click('medical-history');
assert.equal(root.querySelectorAll('.subpage-header').length, 1);
assert.equal(root.querySelector('.subpage-header h3').textContent, '就医历史');
assert.ok(root.querySelector('.medical-month-head').textContent.includes('共 '), 'unfiltered months show the total count');
assert.equal(root.querySelector('.medical-month-head').textContent.includes('筛选结果'), false);
const stat = (kind, currency) => root.querySelector(`.medical-stat--${kind} [data-currency="${currency}"]`)?.textContent ?? null;
const statNote = () => root.querySelector('.medical-stat-note')?.textContent ?? '';
assert.equal(stat('total', 'CNY'), '100CNY');
assert.equal(stat('self', 'CNY'), '70CNY');
Object.assign(MP.state.medicalRecords.find(r => r.currency === 'CNY'), {paidAmount: null, insuranceStatus: '审核中'});
assert.equal(stat('total', 'JPY'), '200JPY');
// 列表标签：有未完成复诊 → 待复诊 MM-DD（同年）；否则康复状态；「不适用」不显示
assert.match(root.textContent, /待复诊 06-14/);
assert.equal(root.querySelector('.medical-timeline button').textContent.includes('治疗中'), true, 'recovery status shows when there is no pending follow-up');
let timeline = [...root.querySelectorAll('.medical-timeline button')];
assert.match(timeline.find(item => item.textContent.includes('虚构检查 <测试>')).textContent, /虚构医院 · CN¥100/);
assert.match(timeline.find(item => item.textContent.includes('第二次虚构检查')).textContent, /¥200/);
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
assert.match(root.querySelector('[data-medical-card="followup"]').textContent, /已复诊 06-14/);
assert.ok(root.querySelector('.medical-followup.is-done'), 'a completed follow-up greys the calendar block');
confirmMessages = [];
click('medical-edit');
assert.match(root.querySelector('.delete-row').textContent, /删除这条就医记录照片和单据会一起删除/,
  'deletion moved to the editor, above the save button');
assert.equal(root.querySelector('.delete-row').nextElementSibling, root.querySelector('.medical-save-bar'));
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
assert.equal(stat('self', 'CNY'), '1280CNY');
assert.equal(stat('total', 'JPY'), null, 'a currency without any known amount is hidden');
assert.equal(stat('self', 'JPY'), null);
assert.equal(statNote(), '2 条费用未知，未计入统计；1 条理赔待确认，未计入自付');
cat.insurancePercent = 0;
addFixture('虚构零费用', 'JPY', 0, '不适用', null);
cat.insurancePercent = null;
MP.CatProfileUI.render();
assert.equal(stat('total', 'JPY'), '0JPY', 'a zero amount is data and stays visible');
assert.equal(stat('self', 'JPY'), '0JPY');
assert.match(statNote(), /^2 条费用未知，未计入统计/);
timeline = [...root.querySelectorAll('.medical-timeline button')];
assert.equal(timeline.find(item => item.textContent.includes('虚构未知费用')).querySelector('.medical-record-meta'), null);
assert.match(timeline.find(item => item.textContent.includes('虚构零费用')).textContent, /¥0/);
timeline.find(item => item.textContent.includes('虚构未知费用')).click();
assert.equal(root.querySelector('[data-medical-card="fee"]'), null, 'no total, no items and no claim: the fee card is hidden');
assert.equal(root.querySelector('[data-medical-card="exam"]'), null, 'an empty exam card is hidden');
assert.equal(root.querySelector('.medical-hero-stats'), null, 'no weight and no total: no stat boxes');
click('medical-back-history');
timeline = [...root.querySelectorAll('.medical-timeline button')];
timeline.find(item => item.textContent.includes('虚构零费用')).click();
assert.deepEqual([...root.querySelectorAll('.medical-hero-stat')].map(e => e.textContent), ['总费用¥0'], 'a zero total is data and stays visible');
assert.equal([...root.querySelectorAll('.medical-row dd')].some(e => e.textContent.trim() === '—'), false,
  'detail rows without a value are hidden instead of showing a dash');
assert.equal([...root.querySelectorAll('.medical-row dt')].some(e => ['赔付金额', '理赔编号', '申请日期'].includes(e.textContent)), false);
click('medical-back-history');
let deletionRecord;
MP.Medical.save({
  catId: cat.id, title: '虚构关联体重', currency: 'CNY', totalCost: null, paidAmount: null,
  visitDate: '2024-06-01', visitType: '其他', recoveryStatus: '不适用', insuranceStatus: '不适用',
  weightKg: 4.1, expenses: [], reminderDays: null, reminderCompleted: false
}, {weightAction: 'sync'}, (ok, error, row) => { assert.equal(ok, true, error); deletionRecord = row; });
MP.CatProfileUI.render();
root.querySelector('[data-action="medical-detail"][data-id="' + deletionRecord.id + '"]').click();
click('medical-edit');
confirmMessages = [];
confirmations = [true, false];
const weightsBeforeDelete = MP.state.weightRecords.length;
click('medical-delete');
assert.equal(confirmMessages.length, 2);
assert.match(confirmMessages[1], /删除关联的体重/);
assert.equal(MP.state.weightRecords.length, weightsBeforeDelete, 'declining linked-weight deletion preserves it');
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
  assert.ok(root.querySelector('.medical-hero'), 'the note opens the record detail');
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
assert.match(deletionMessage, /3 条体重记录、7 条就医记录/);
assert.equal(MP.state.cats.length, 1);
// with the app's dialog available, deleting a profile or a weight record never falls back to the browser's own box
{
  const opened = [];
  deletionMessage = '';
  MP.UI.openConfirm = (title, message, okLabel, onConfirm) => opened.push({title, message, okLabel, onConfirm});
  click('profile-delete');
  root.insertAdjacentHTML('beforeend', '<button data-action="weight-delete" data-id="fictional-weight"></button>');
  click('weight-delete');
  delete MP.UI.openConfirm;
  assert.equal(deletionMessage, '');
  assert.equal(opened[0].title, '删除「' + cat.name + '」的档案？');
  assert.match(opened[0].message, /3 条体重记录、7 条就医记录会一起删除/);
  assert.equal(opened[1].title, '删除这条体重记录？');
  assert.match(opened[1].message, /^2024-06-01 · 4/);
  assert.equal(MP.state.cats.length, 1, 'nothing is deleted before confirming');
  assert.ok(MP.state.weightRecords.some(row => row.id === 'fictional-weight'));
  root.querySelector('[data-action="weight-delete"][data-id="fictional-weight"]').remove();
}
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
  assert.equal(root.querySelector('.medical-claim-pill'), null, 'vaccinations with no claim show no claim tag');
  assert.ok(root.querySelector('.medical-detail-page .medical-hero') && root.querySelector('.form-hang-tag [data-action="medical-edit"]'),
    'detail uses the head card and the header edit button');
  assert.deepEqual([...root.querySelectorAll('.medical-detail-group .medical-group-title')].map(e => e.textContent), ['复诊'],
    'cards without content are not rendered; follow-up folds into one line');
  assert.match(root.querySelector('.medical-followup-compact').textContent, /复诊不需要复诊/);
  // 「+」opens the editor, expands the follow-up card and scrolls to it
  let scrolled = null;
  dom.window.HTMLElement.prototype.scrollIntoView = function () { scrolled = this; };
  root.querySelector('.medical-followup-add').click();
  const followupGroup = root.querySelector('[data-medical-group="followup"]');
  assert.ok(followupGroup && followupGroup.open, 'the follow-up card opens');
  assert.equal(scrolled, followupGroup, 'and scrolls into view');
  assert.equal(root.querySelector('[data-medical-group="fee"]').open, true, 'empty cards still open');
  delete dom.window.HTMLElement.prototype.scrollIntoView;
  assert.equal(root.querySelector('#profileFormTitle').nextElementSibling.textContent, '2024-06-02',
    'the editor subtitle names the record being edited');
  assert.ok(field('recoveryStatus') && field('insuranceStatus'), 'the statuses stay editable');
  field('insuranceStatus').value = '已申请';
  change(field('insuranceStatus'));
  const claimWarning = () => root.querySelector('#medicalClaimDateWarning').hidden;
  assert.equal(claimWarning(), true);
  field('claimDate').value = '2024-06-01';
  change(field('claimDate'));
  assert.equal(claimWarning(), false, 'a claim date before the visit date shows an advisory');
  submit();
  assert.ok(MP.state.medicalRecords.some(row => row.title === '虚构疫苗' && row.claimDate === '2024-06-01'),
    'the advisory does not block saving');

  // The five claim states on the detail page (+ legacy values), rendered from the same record.
  const vaccine = MP.state.medicalRecords.find(row => row.title === '虚构疫苗');
  assert.ok(root.querySelector('.medical-hero'), 'saving returns to the detail page');
  const showClaim = patch => {
    for (const key of ['insuranceStatus', 'paidAmount', 'paidDate', 'claimNumber']) delete vaccine[key];
    Object.assign(vaccine, {currency: 'JPY', totalCost: 7315, claimDate: '2024-06-05'}, patch);
    MP.CatProfileUI.render();
    return {
      pill: root.querySelector('.medical-claim-pill'),
      steps: [...root.querySelectorAll('.medical-claim-step')].map(e => e.className.replace('medical-claim-step is-', '')),
      labels: [...root.querySelectorAll('.medical-step-label')].map(e => e.textContent),
      list: root.querySelector('.medical-claim-steps'),
      result: root.querySelector('.medical-claim-result')
    };
  };
  let claim = showClaim({insuranceStatus: '未申请'});
  assert.equal(claim.pill.textContent, '未申请');
  assert.equal(claim.list, null);
  assert.equal(root.querySelector('.medical-claim-none').textContent, '未申请理赔');
  assert.equal(root.querySelector('.medical-hero-stat strong').textContent, '¥7,315', 'JPY shows ¥ with thousands separators');
  claim = showClaim({insuranceStatus: '已申请'});
  assert.equal(claim.pill.className, 'pill pill--m pill--accent medical-claim-pill');
  assert.deepEqual(claim.steps, ['current', 'todo', 'todo']);
  assert.ok(root.querySelector('.is-current .medical-step-paw'), 'the current step carries the paw');
  assert.equal(root.querySelector('.medical-claim-step .medical-step-date').textContent, '2024-06-05');
  claim = showClaim({insuranceStatus: '审核中', claimNumber: 'FICT-1'});
  assert.deepEqual(claim.steps, ['done', 'current', 'todo']);
  assert.ok(root.querySelector('.is-done .medical-step-dot svg'), 'completed steps show a check');
  assert.equal(claim.result.textContent, '理赔编号 FICT-1');
  claim = showClaim({insuranceStatus: '已到账', paidAmount: 5120, paidDate: '2024-06-20', claimNumber: 'FICT-1'});
  assert.equal(claim.pill.className, 'pill pill--m pill--ok medical-claim-pill');
  assert.deepEqual(claim.steps, ['done', 'done', 'done']);
  assert.deepEqual(claim.labels, ['已申请', '审核中', '到账']);
  assert.ok(claim.list.classList.contains('is-success'), 'paid claims switch the progress to the success colour');
  assert.equal(claim.result.querySelector('span').textContent, '赔付 ¥5,120 · 自付 ¥2,195');
  assert.equal(claim.result.querySelector('small').textContent, '理赔编号 FICT-1');
  assert.match(root.querySelector('.medical-claim-steps').textContent, /2024-06-20/, 'the paid date sits under the last step');
  claim = showClaim({insuranceStatus: '未通过'});
  assert.equal(claim.pill.className, 'pill pill--m pill--danger medical-claim-pill');
  assert.deepEqual(claim.steps, ['done', 'done', 'failed']);
  assert.deepEqual(claim.labels, ['已申请', '审核中', '未通过']);
  assert.ok(claim.list.classList.contains('is-danger'));
  // Old data: no paidDate, empty or legacy statuses
  claim = showClaim({insuranceStatus: ''});
  assert.equal(claim.pill.textContent, '未申请', 'an empty claim status reads as 未申请');
  claim = showClaim({});
  assert.equal(claim.pill.textContent, '未申请', 'a missing claim status reads as 未申请');
  claim = showClaim({insuranceStatus: '部分赔付', paidAmount: 1000});
  assert.equal(claim.pill.textContent, '已到账');
  assert.equal(claim.result.querySelector('span').textContent, '赔付 ¥1,000 · 自付 ¥6,315');
  claim = showClaim({insuranceStatus: '未获赔付'});
  assert.equal(claim.pill.textContent, '未通过');
  claim = showClaim({insuranceStatus: '不适用'});
  assert.equal(claim.pill.textContent, '未申请');
  click('medical-edit');
  assert.equal(field('insuranceStatus').value, '未申请', 'legacy 不适用 opens as 未申请 in the editor');
  // No change: back returns directly. A change asks first.
  context.confirm = message => { confirmMessages.push(message); return confirmations.length ? confirmations.shift() : true; };
  confirmMessages = [];
  click('medical-back-detail');
  assert.equal(confirmMessages.length, 0, 'leaving an unchanged editor does not ask');
  assert.ok(root.querySelector('.medical-hero'));
  click('medical-edit');
  field('notes').value = '改了一点';
  confirmations = [false];
  click('medical-back-detail');
  assert.deepEqual(confirmMessages, ['刚才改的内容不会保存']);
  assert.equal(field('notes').value, '改了一点', 'continuing keeps the draft');
  confirmations = [true];
  click('medical-back-detail');
  assert.ok(root.querySelector('.medical-hero'));
  // Saving the legacy record stores the new value
  click('medical-edit');
  submit();
  assert.equal(MP.state.medicalRecords.find(row => row.id === vaccine.id).insuranceStatus, '未申请');
  assert.equal(MP.Medical.validate(Object.assign({}, vaccine, {insuranceStatus: '已到账', paidDate: 'not-a-date'})), '到账日期无效。');

  // 「+」opens the 添加复诊 sheet (same markup as index.html); saving swaps in the calendar block without a full re-render.
  const sheetHtml = /<div id="followUpSheetBackdrop"[\s\S]*?\n  <\/div>\n/.exec(fs.readFileSync('index.html', 'utf8'))[0];
  document.body.insertAdjacentHTML('beforeend', sheetHtml);
  const sheet = document.getElementById('followUpSheetBackdrop');
  MP.UI.showModal = id => document.getElementById(id).classList.remove('hidden-view');
  MP.UI.hideModal = id => document.getElementById(id).classList.add('hidden-view');
  const sheetRecord = MP.state.medicalRecords.find(row => row.title === '虚构疫苗');
  Object.assign(sheetRecord, {followUpDate: '', reminderDays: null, reminderCompleted: false});
  MP.CatProfileUI.render();
  const heroBefore = root.querySelector('.medical-hero');
  let swipeClose = null;
  MP.UI.bindSheetSwipeClose = (node, onClose) => { assert.ok(node.querySelector('.sheet-swipe-zone')); swipeClose = onClose; };
  root.querySelector('.medical-followup-add').click();
  swipeClose();
  assert.equal(sheet.classList.contains('hidden-view'), true, 'pulling the sheet down closes it');
  root.querySelector('.medical-followup-add').click();
  assert.equal(sheet.classList.contains('hidden-view'), false, 'the + opens the bottom sheet');
  assert.ok(root.querySelector('.medical-hero'), 'and stays on the detail page');
  assert.equal(document.getElementById('followUpSheetTitle').textContent, '添加复诊');
  assert.equal(document.getElementById('followUpSheetSubtitle').textContent, '虚构疫苗 · 2024-06-02');
  assert.deepEqual([...sheet.querySelectorAll('[data-follow-up-offset]')].map(e => e.textContent), ['3天后', '1周后', '2周后']);
  assert.ok(sheet.querySelector('[data-follow-up-offset]').classList.contains('pill-chip'), 'same chip as the open-date sheet');
  assert.equal(document.getElementById('followUpSheetDate').value, '2024-06-22', 'defaults to one week later');
  assert.equal(sheet.querySelector('[data-follow-up-offset="7"]').getAttribute('aria-pressed'), 'true');
  assert.equal(document.getElementById('followUpSheetRemind').checked, true);
  document.getElementById('followUpSheetDate').value = '2024-06-01';
  document.getElementById('followUpSheetDate').dispatchEvent(new dom.window.Event('change'));
  assert.equal(document.getElementById('followUpSheetSave').disabled, true, 'a date before the visit cannot be saved');
  sheet.querySelector('[data-follow-up-offset="3"]').click();
  assert.equal(document.getElementById('followUpSheetDate').value, '2024-06-18');
  assert.equal(document.getElementById('followUpSheetSave').disabled, false);
  document.getElementById('followUpSheetCancel').click();
  assert.equal(sheet.classList.contains('hidden-view'), true, 'cancel closes without saving');
  assert.equal(MP.state.medicalRecords.find(row => row.id === sheetRecord.id).followUpDate, '');
  root.querySelector('.medical-followup-add').click();
  sheet.querySelector('[data-follow-up-offset="3"]').click();
  document.getElementById('followUpSheetSave').click();
  const updated = MP.state.medicalRecords.find(row => row.id === sheetRecord.id);
  assert.equal(updated.followUpDate, '2024-06-18');
  assert.equal(updated.reminderDays, 1, '前一天提醒 = one day before');
  assert.equal(sheet.classList.contains('hidden-view'), true, 'saving closes the sheet');
  assert.equal(root.querySelector('.medical-hero'), heroBefore, 'only the follow-up card was replaced');
  assert.match(root.querySelector('[data-medical-card="followup"]').textContent, /6月18复诊 · 还有 3 天周二 · 前一天提醒/);
  assert.equal(root.querySelector('.medical-followup-compact'), null);
  console.log('medical UI tests passed');
}
attachmentStatusChecks().catch(error => { console.error(error); process.exitCode = 1; });
