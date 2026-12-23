# 每日记录页

> 从 `DESIGN-SYSTEM.md` 拆出，§ 编号不变；通用规则（颜色、按钮、弹窗、间距、滚动等）仍以 `DESIGN-SYSTEM.md` 和 `TYPOGRAPHY.md` 为准。

页面结构在 `src/ui/daily/`（React），显示内容由 `src/legacy/daily-*.ts` 整理，样式仍在 `css/`。记录弹窗（喂食、用药、营养品、护理）的界面在 `src/ui/feed/`，规则（份量换算、开封和扣库存的联动、保存）在 `src/legacy/feed-*.ts`；输入框的写法和录入商品一样，见 `docs/design/stock-form.md` §10。

## 12. 每日记录页（方案 D，`css/daily.css`）

- 页面底色 `--page-bg`（含滚动到底的空白）；底色上不加点点、渐变或纹理。左右边距和吊牌按 §13 共通规范，与其他页一致。
- 整页只有一块点点托盘：日历（`.calendar-tray`）。托盘圆角 24、1px `--tray-border`、点点 16px 间距（`--tray-dot` 在 `--tray-bg` 上），左上角蓝胶带，不加阴影，里面不再套白卡。
- 日期胶囊 40×52、圆角 20、白底 1px `--pill-border`；有记录在数字下加 5px 橙点。选中日期是 46×66 的猫咪形状，填充 `--cat-orange`。
- 护理提醒卡在托盘下方 10px：`--remind-bg` 底、圆角按 §14（24）。快捷投喂 chip 高 32、圆角 16、1.5px `--chip-border`，单行横滑，按 §16 横滑行规则显示。
- 今日合计、当日明细等白卡：圆角 24、内边距 14、1px `--card-border`、阴影 `--card-shadow`，卡片间距 14。明细记录行 `--row-bg`、圆角 16。
- 颜色变量定义在 `css/tokens.css` 的 `#viewDaily` 块；同值的全局变量直接引用（如 `--tray-*` → `--note-*`、`--chip-bg` → `--search-bg`）。
- 本页按设计稿使用的中间字号，作为新的标准变量加入 `--fs-*`：`--fs-label-sm` 11.5px（逾期标签、单位、明细第二行）、`--fs-label` 12.5px（chip、合计类别名）、`--fs-title-lg` 17px（卡片标题、选中日期数字）、`--fs-stat` 21px（合计数字）、`--fs-tag-title` 24px（吊牌标题）。`TYPOGRAPHY.md` §1 禁用中间值的规则对这五个变量例外。
- 本页辅助文字用 `--muted`、跳转链接用 `--orange-text`（设计稿取值，比 §11 的 `--text-muted` / `--text-link` 浅）。
- **历史页颜色**：日期块按记录类型用 `--history-food-bg / -med-bg / -nursing-bg`，今天用 `--history-today-bg`；状态胶囊用 `--history-ok-bg / -low-bg / -over-bg`。
- **记录弹窗颜色**（喂食 / 用药 / 营养品 / 护理共用）：弹窗底 `--sheet-cream`、卡片 `--page-card-bg`、输入框 `--record-bg`、描边 `--card-border-warm`；「自动记开封」用 `--feed-open-*`，「同步扣减库存」用 `--feed-deduct-*`。
