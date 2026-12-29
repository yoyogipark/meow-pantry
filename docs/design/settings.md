# 设置页

> 从 `DESIGN-SYSTEM.md` 拆出，§ 编号不变；通用规则（颜色、按钮、弹窗、间距、滚动等）仍以 `DESIGN-SYSTEM.md` 和 `TYPOGRAPHY.md` 为准。

页面结构在 `src/ui/settings/SettingsPage.tsx`（React），样式在 `css/settings.css`，较早的一部分还在 `css/styles.css`。

## 7. 页面卡片（设置页为例）

- 卡片：宽度、圆角、描边、阴影按 §14 共通规范；设置页卡片内边距 16。
- 卡片标题行：左侧图标放在 34px 淡橙圆角方块里，右侧是标题（`--fs-title` / 800，`--text-title`）和说明（`--fs-support` 12px，`--head-muted-raw`）。
- 卡片内的小标题和说明写在同一行，不加分隔线。小标题 `--fs-body` 13px / 800，说明 `--fs-support` 12px，按基线对齐。
- 危险入口卡片：描边用 `--danger-border`，标题用 `--danger`，图标底色 `--backup-stale-bg`（深色 `--danger-soft`）。
- 备份卡片里的说明平时写「数据仅保存在本机，请定期备份到电脑或云盘。」；主数据存好了、只是 localStorage 的备用副本放不下时，换成「备用副本放不下了，请定期备份到电脑或云盘。」，不多加一行，页面顶部也不提示。这次打开后保存过才知道放不下，重新打开后先写平时那句。其他原因写不进备用副本，顶部照旧提示。
- 备份状态条三种颜色：该备份了 `--backup-stale-*`（红）、快到期 `--backup-due-*`（黄）、已备份 `--backup-done-*`（绿），深色下分别取 `--tone-expired / soon / fresh-*`。
- **深浅色**：设置页只用会随深浅色切换的变量（卡片 `--page-card-*`、标题 `--text-title`、说明 `--head-muted-raw`、次按钮 `--secondary-bg` + `--text-chip`），不用固定色。改完两种模式都要截图核对。

- **每日喂食量**三格（107×42）整格都能点，点数字旁边的空白也进入输入。

### 5.3 备份导入进度（`css/controls.css`）

- 代码：弹窗在 `src/ui/dialogs/RestoreProgressSheet.tsx`，百分比和说明文字在 `src/core/restore-progress.ts`，导入流程在 `src/legacy/backup-import.ts`。
- 选择 ZIP 备份后立即弹出不可关闭的底部弹窗（圆角 28、米色 `--sheet-cream` 底），完成或失败后自动收起；不放按钮。
- 结构：`accent` 圆角方块图标（§5.2，`inbox`）+ 标题 18px / 800（「正在读取备份」→ 确认后「正在恢复数据」；生成 ZIP 时「正在生成备份」）+ 步骤说明 12px `--text-muted`（「正在校验并暂存文件 12.3 / 22.9 MB」「正在检查照片与附件 30 / 101」「正在写入数据…」；导出：「正在检查照片 30 / 101」「正在打包文件 12.3 / 22.9 MB」），右侧百分比 16px / 800 `--color-primary-text`。
- 进度条：共通 `.progress-track` / `.progress-bar`，高 `--bar-primary-h`，底槽 `--secondary-bg`，填充 `--color-primary`；百分比只增不减。读取：逐个文件校验并写入暂存，按字节 0–95%。恢复：复核暂存的照片与附件 0–85%，写入固定 92% 直到完成。导出：检查照片 0–40%，打包 40–95%，下载交给浏览器后关闭。
- 底部提示「请保持此页面打开，不要切换 App 或锁屏。」（iPhone 切到后台会中断本地数据库写入）。
