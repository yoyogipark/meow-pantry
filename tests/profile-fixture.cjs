// 只加载档案和就医需要的脚本，其余用替身。给 cat-profile.cjs 和 medical-ui.cjs 用。
const fs = require('node:fs');
const { JSDOM, VirtualConsole } = require('jsdom');

const read = file => fs.readFileSync(file, 'utf8');

/** app 是 MeowPantry 的替身；返回 window。confirm() 决定确认弹窗选哪个按钮。 */
module.exports = function openProfile(app) {
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => { throw error; });
  virtualConsole.sendTo(console, { omitJSDOMErrors: true });
  const { window } = new JSDOM('<section id="viewProfile"></section><div id="followUpSheetBackdrop" class="hidden-view"></div><div id="medicalPhotoBackdrop" class="hidden-view"></div>', { url: 'https://test.example', runScripts: 'outside-only', virtualConsole });
  window.structuredClone = structuredClone;
  window.confirm = () => true;
  window.MeowPantry = app;
  const nothing = () => {};
  app.UI = {
    enterPage: nothing, leavePage: nothing, mountFormFloatBack: () => null, bindScrollDivider: nothing, bindSheetSwipeClose: nothing, syncNoteFields: nothing,
    showModal: id => window.document.getElementById(id).classList.remove('hidden-view'), hideModal: id => window.document.getElementById(id).classList.add('hidden-view'),
    // confirm() 为 true 表示用户选了「删除」或「放弃修改」
    openConfirm(title, message, _okLabel, onConfirm, options = {}) {
      const agreed = window.confirm(title + '\n' + message);
      const [yes, no] = options.unsaved ? [options.onAlternative, onConfirm] : [onConfirm, options.onAlternative];
      if (agreed) yes(); else no?.();
    },
    ...app.UI
  };
  const { openConfirm } = app.UI;
  for (const file of ['js/bundle.js', 'js/cat-profile.js', 'js/medical-record.js']) window.eval(read(file));
  app.UI.openConfirm = openConfirm; // 打包文件会换成真正的弹窗，这里仍用替身
  app.CatProfileUI.mount();
  app.CatProfileUI.render();
  return window;
};
