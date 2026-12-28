# 局域网预览

用户要求每次改修完成后自动更新局域网预览。应用文件有改动时，在本轮验证通过后、回复完成前执行发布，无需再等用户单独要求。

- 如果本轮还没有更新 PWA 版本，执行 `npm run version:pwa`（自动 +1），让浏览器刷新后能获取新资源。版本号只定义在 `sw.js` 的 `APP_VERSION`，其他地方不手写。
- 局域网服务使用端口 8002，发布目录为 `/private/tmp/meow-pantry-react-preview-8002`。同步前确认它仍是服务目录（`ps -axo command | grep serve-preview`）。使用 `rsync -r --checksum index.html sw.js manifest.json icon-192.png icon-512.png css js <发布目录>/` 同步静态资源。
- 预览服务的脚本是 `scripts/serve-preview.cjs`（gzip 压缩，文件没变时返回 304）。端口 8002 没有服务时（例如电脑重启后），先确认发布目录存在并同步文件，再运行 `nohup npm run -s serve:preview -- <发布目录> 8002 >/dev/null 2>&1 &`。
- 从 `http://127.0.0.1:8002/` 验证新版确实在提供服务，并在完成回复中报告版本。服务无法验证时，说明实际状态。这条流程仅针对局域网预览，Git 提交、推送和合并按当轮用户要求执行。

# 设计规范

**改任何界面之前，先读规范，读了就必须遵守。** 这是硬性规则，不是参考。

| 什么时候 | 读什么 |
| --- | --- |
| 改任何界面 | `TYPOGRAPHY.md`（字体）和 `DESIGN-SYSTEM.md`（各页通用） |
| 粮仓库存、已核销、库存流水、首页备份横幅 | 另读 `docs/design/pantry.md` |
| 录入 / 编辑商品 | 另读 `docs/design/stock-form.md` |
| 每日记录 | 另读 `docs/design/daily.md` |
| 喂养分析 | 另读 `docs/design/stats.md` |
| 猫咪档案、体重、就医 | 另读 `docs/design/profile.md` |
| 设置、备份导入进度 | 另读 `docs/design/settings.md` |
| 功效徽章、功效选择 | 另读 `docs/design/effects.md` |

- 改共通组件时，用到它的每一页的规范都要读。
- 颜色只用 `css/tokens.css` 里会随深浅色切换的变量，不按色值起变量名（`--palette-*`）；字号和字重只用 `--fs-*` / `--fw-*`；按钮和控件样式写在 `css/controls.css`，不写行内样式或死色值。
- 整页表单、弹窗的固定与滚动（底栏、顶部细栏、键盘、弹窗分隔线）用共通组件：`UI.mountFormFloatBack`、`UI.enterPage` / `UI.leavePage`、`UI.bindScrollDivider`、`UI.bindFormKeyboard`、`UI.bindSheetSwipeClose`（`js/modal.js`，`DESIGN-SYSTEM.md` §21、§22）。不要每页单独写一套。
- 规范有变化时，通用规则改 `DESIGN-SYSTEM.md` 或 `TYPOGRAPHY.md`，单页细节改对应的 `docs/design/*.md`。§ 编号不重排，代码注释里引用了它们。

# 改完怎么检查

| 改了什么 | 要跑的检查 |
| --- | --- |
| 只改样式（CSS） | `npm run check:typography`、`node tests/cat-profile.cjs`、截图；不用跑全部测试 |
| JS、HTML 或业务逻辑 | `npm test`（已包含 `check:typography`）；改了样式再加截图 |
| `src/` 里的新代码（TypeScript） | 先 `npm run build` 更新 `js/bundle.js`（打包产物，不手改），再 `npm test`；另跑 `npm run test:flows` 和 `npm run shots:compare` |
| 只改文档 | `npm run check:typography`（会检查 § 引用）；不升版本、不发布 |

- 截图：改了颜色、底色或边框，浅色和深色都要看，包括平时看不到的状态。
- 流程测试、截图对比和 `npm run test:release-runtime:chrome` 都会启动 Chrome。发布测试要单独跑，和别的一起跑会误报。
- 检查没通过或没跑，在回复里直接说明。
