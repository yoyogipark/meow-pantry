// 显示偏好延迟合并保存；备注框只在需要时量高度。
const assert = require('node:assert/strict');
const { setup, boot, readDb } = require('./photo-protection.cjs');

const settle = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await settle(20);
  }
  assert.fail(message);
}

(async () => {
  const env = await setup();
  env.local.clear();
  const w = await boot(env, true);
  const { Storage: storage, state } = w.MeowPantry;
  const el = id => w.document.getElementById(id);
  const mode = name => w.document.querySelector('[data-display-mode="' + name + '"]').click();
  await waitFor(() => storage.canMutate(), 'the page accepts edits');
  await settle(1000);

  const outcomes = [];
  const save = storage.saveToStorage;
  storage.saveToStorage = function (silent, done, options) {
    return save.call(this, silent, (ok, ...rest) => { outcomes.push(ok); if (done) done(ok, ...rest); }, options);
  };
  mode('compact');
  assert.equal(state.pantryDisplayMode, 'compact');
  assert.equal(state.settings.pantryDisplayMode, 'card', 'saved settings stay clean while a preference is waiting');
  el('pageSizeSelect').value = '50';
  el('pageSizeSelect').dispatchEvent(new w.Event('change', { bubbles: true }));
  mode('card');
  mode('compact');
  assert.equal(state.pantryPageSize, 50, 'a waiting page size is used when switching back');
  assert.equal(outcomes.length, 0);
  await waitFor(() => outcomes.length, 'preferences are saved after a short wait');
  assert.deepEqual(outcomes, [true], 'quick switches are saved once');
  assert.equal(state.settings.pantryDisplayMode, 'compact');
  assert.equal(state.settings.compactPantryPageSize, 50);

  mode('card');
  mode('compact');
  await settle(1000);
  assert.equal(outcomes.length, 1, 'switching back to the saved view writes nothing');
  mode('card');
  w.dispatchEvent(new w.Event('pagehide'));
  assert.equal(state.settings.pantryDisplayMode, 'card', 'leaving the page saves at once');
  await waitFor(() => outcomes.length === 2, 'the save on leaving completes');
  assert.equal(outcomes[1], true);

  mode('compact');
  assert.equal(await new Promise(resolve => storage.saveToStorage(false, resolve)), true);
  assert.equal(state.settings.pantryDisplayMode, 'compact', 'another save carries the waiting preference');
  await settle(1000);
  assert.equal(outcomes.length, 3, 'and no separate save follows');

  let measured = 0;
  Object.defineProperty(w.HTMLTextAreaElement.prototype, 'scrollHeight', {
    configurable: true, get() { measured++; return 40 + this.value.length; }
  });
  const ui = w.MeowPantry.UI;
  ui.openAddModal();
  assert.equal(measured, 0, 'an empty note is not measured');
  const input = el('fieldNotes');
  const field = input.closest('[data-note-field]');
  input.value = '新的备注';
  ui.syncNoteFields(el('itemForm'));
  ui.syncNoteFields(el('itemForm'));
  assert.equal(measured, 1, 'an unchanged note is measured once');
  assert.equal(input.style.height, '44px');
  assert.equal(field.classList.contains('is-filled'), true);
  input.value = '更长的新备注';
  ui.syncNoteFields(el('itemForm'));
  assert.equal(input.style.height, '46px', 'a changed note is measured again');
  w.dispatchEvent(new w.Event('resize'));
  measured = 0;
  ui.syncNoteFields(el('itemForm'));
  assert.equal(measured, 1, 'a new window width is measured again');
  el('itemModalBackdrop').classList.add('hidden-view');
  input.value = '隐藏时改的备注';
  measured = 0;
  ui.syncNoteField(field, false);
  assert.equal(measured, 0, 'a hidden note is not measured');
  ui.showModal('itemModalBackdrop');
  assert.equal(input.style.height, '47px', 'it is measured when the form is shown');

  // 悬浮返回：页面隐藏时量到的矩形全是 0，不能当成吊牌已滚出。
  let notify;
  w.IntersectionObserver = class { constructor(callback) { notify = callback; } observe() {} disconnect() {} };
  const button = w.document.createElement('button');
  const floating = ui.mountFormFloatBack({ button, tag: w.document.createElement('div') });
  const report = (isIntersecting, height, bottom) =>
    notify([{ isIntersecting, rootBounds: { top: 0 }, boundingClientRect: { height, bottom } }]);
  report(false, 0, 0);
  assert.equal(button.classList.contains('is-visible'), false, 'a hidden page does not show the floating back button');
  report(false, 70, -10);
  assert.equal(button.classList.contains('is-visible'), true, 'it appears once the tag has scrolled away');
  report(true, 70, 60);
  assert.equal(button.classList.contains('is-visible'), false);
  floating.disconnect();

  assert.ok(await readDb(env.db));
  w.close();
  env.db.close();
  console.log('Display preferences are saved once after painting and notes are measured only when needed');
})().catch(error => { console.error(error); process.exit(1); });
