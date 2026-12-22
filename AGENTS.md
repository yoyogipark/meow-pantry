# 局域网预览

用户要求每次改修完成后自动更新局域网预览。应用文件有改动时，在本轮验证通过后、回复完成前执行发布，无需再等用户单独要求。

- 如果本轮还没有更新 PWA 版本，执行 `npm run version:pwa`（自动 +1），让浏览器刷新后能获取新资源。版本号只定义在 `sw.js` 的 `APP_VERSION`，其他地方不手写。
- 局域网服务使用端口 8000。目前的发布目录为 `/private/tmp/meow-pantry-publish.9bMfxV`。同步前确认它仍是服务目录。使用 `rsync -r --checksum index.html sw.js manifest.json icon-192.png icon-512.png css js <发布目录>/` 同步静态资源。
- 预览服务的脚本是 `scripts/serve-preview.cjs`（gzip 压缩，文件没变时返回 304）。端口 8000 没有服务时（例如电脑重启后），先确认发布目录存在并同步文件，再运行 `nohup npm run -s serve:preview -- <发布目录> >/dev/null 2>&1 &`。
- 从 `http://127.0.0.1:8000/` 验证新版确实在提供服务，并在完成回复中报告版本。服务无法验证时，说明实际状态。这条流程仅针对局域网预览，Git 提交、推送和合并按当轮用户要求执行。

# 设计规范

**改任何界面之前，先读 `TYPOGRAPHY.md`（字体规范）和 `DESIGN-SYSTEM.md`（控件与页面规范），两份都必须遵守。** 这是硬性规则，不是参考。

- 修改或新增按钮、Tab、Chip、分段控件、Toast、横幅、表单页面、弹窗等界面控件前，先读这两份文件，并按其中的类名和颜色变量实现：颜色只用 `css/tokens.css` 里的变量，字号和字重只用 `--fs-*` / `--fw-*`（`TYPOGRAPHY.md`），按钮和控件样式写在 `css/controls.css`，不写行内样式或死色值。
- 整页表单、弹窗的固定与滚动（底栏、顶部细栏、键盘、弹窗分隔线）用共通组件：`UI.mountFormFloatBack`、`UI.enterPage` / `UI.leavePage`、`UI.bindScrollDivider`、`UI.bindFormKeyboard`、`UI.bindSheetSwipeClose`（`js/modal.js`）和 `css/controls.css` 第 26–27 组（`DESIGN-SYSTEM.md` §21、§22）。不要每页单独写一套。
- 样式改完运行 `npm run check:typography`；它不通过就不算完成。
- 规范有变化时同步更新 `TYPOGRAPHY.md` 和 `DESIGN-SYSTEM.md`。
