# 录入 / 编辑商品

> 从 `DESIGN-SYSTEM.md` 拆出，§ 编号不变；通用规则（颜色、按钮、弹窗、间距、滚动等）仍以 `DESIGN-SYSTEM.md` 和 `TYPOGRAPHY.md` 为准。

## 10. 录入 / 编辑商品弹窗（`css/stock-form.css`）

- 颜色变量只在弹窗内生效，定义在 `css/tokens.css` 的 `.stock-form-sheet` 块：`--sheet-bg`、`--field-bg`、`--field-border`（这两个另在 `:root` 有同值的全局定义，供弹窗外的共通输入框使用，见 §5.1）、`--beige`、`--orange`、`--orange-tint` 等，以及 7 个类别色 `--cat-*-ink / --cat-*-bg`。
- 外壳：铺满视口，没有拖动条（§21）；分组卡片白底、圆角 20、内边距 `0 13px 13px`、卡片间距 10。
- 输入框、选择框、只读格一律高 42、圆角 14、米色底；并排两列一律等宽（只有「数量与价格」关闭组合包装时的三列例外：1.15 / 1 / .85）。
- 类别 4+3 网格，选中淡橙底加橙描边；编辑模式不显示类别和必填进度。
- **顶部**：整页表单，左上「‹ 返回库存」胶囊是唯一关闭入口，标题是吊牌卡（§21）。
  - 编辑：左边商品名和「编辑商品 · 品牌 · 类别 · 规格」，单行省略；右边是库存小猫头。
  - 小猫头**就是库存卡底部那组组件**（`UI.itemCatStockBar(item)`，内部调用库存卡用的 `catStockBar`），样式、颜色、文字（在库 / 开封 / 已用）与库存卡完全相同，不复制一份新的；只用来显示，不可点（`pointer-events: none`），不加底色、描边。数量为 0 也显示，按组件本身的方式变淡。名字再长也只截断商品名，小猫头不缩小、不换行。
  - 不用商品照片（下面「包装实拍」已有）。原来那排三个大色块（在库 / 开封中 / 已用完）已删除，不要再加回来。
  - 录入 / 复购：标题 + 副标题 + 小猫插画，下面是必填进度条和类别选择。
- **湿粮「用途」开关**（`#stockUsageMode`，主食 | 零食）：只在类别为湿粮时出现，放在「商品信息」卡片标题行右侧（此时不再显示「类别：湿粮」文字，页面高度不变）；样式与「日期与保鲜」的「填生产日期 / 填到期日期」同一套（`#stockDateMode` 的规则同时写给 `#stockUsageMode`）。默认主食；切换只换「常用规格」（主食 40 / 50 / 85 / 100 克，零食 30 / 50 / 70 克，`MP.STOCK_WEIGHT_PRESETS.can_main / can_snack`），已填内容不清空，不影响必填进度。商品字段 `usage`（`main` | `snack`，仅湿粮，旧数据迁移为 `main`）；派生判断 `Utils.countsAsMeal(item)`：零食罐只计库存，不计入口粮预测（`Forecast.compute`、临期风险）和每日合计的湿粮口粮（归到「零食」合计，`Domain.logCountsAsMeal`）。包装类型下拉和零食大类的商品形态下拉保持原样。
- 照片：0 张是一行虚线条，1–6 张换成 50px 缩略图一排，第一张是封面。
- 包装单位：有形态规则（`MP.ITEM_FORM_RULES`）时按形态；没有时按类别（`MP.ITEM_FORM_CATEGORY_UNITS`，猫粮只有 袋 / 罐 / 包 / 盒）；都没有才用全部默认单位。编辑旧商品时不在列表里的单位标「（历史）」保留。
- 组合包装打开：「购买数量 · 外包装」「每盒件数 · 内包装」是数字加 70px 单位按钮的组合框；入库数量是橙色只读格。
- 日期：右上角小号分段「填生产日期 / 填到期日期」；另一项是只读格，到期日按五档上色，剩余天数写在标签右边。
- 必填没填完：底栏上方「还差 N 项 … 去填写 ›」，主按钮半透明；不再显示「日期尚未填写」红字。
- **备注（全 App 共通，`css/controls.css`）**：
  - 填写 `.note-field`（动态表单用 `Utils.noteField({name, value, max, placeholder})`，事件统一由 `UI.bindNoteFields` 处理）：空 = 靠左的虚线「+ 添加备注」一行；编辑 = 白底橙描边，右上「完成」、右下字数；已填 = 米色框加铅笔。用于录商品、记喂食 / 用药 / 护理、体重、就医、猫咪资料，都放在白卡里面。
  - 显示 `Utils.noteView(文字)` → `.note-view`：14px 气泡图标 + 12px `--text-muted` 文字，不加边框。用于就医详情、每日记录（最多两行）、体重历史（一行，写不下用省略号）。没有备注就不占位置。
  - 库存卡片和商品详情用 `Utils.noteView(文字, true)` → `.note-view--card`：1.5px 虚线框（`--note-dash`、圆角 14）+ 同一行的「备注」小标签 + 13px 文字，第二行从最左边排；有备注时卡片底部不再画分隔虚线。

### 10.1 QuickPickRow（`css/stock-form.css`）

品牌、常用规格、常用保质期、存放位置、购入渠道**全部**用这一个组件（`.quick-pick` > `.quick-pick-row` > `.quick-pick-chip`），不要另写快捷选项样式。

- 显示：一进页面就显示，不依赖输入框焦点；放在对应输入框（或字段）正下方，上距 8；没有选项时整行（`.quick-pick`）加 `hidden-view`。
- 布局：单行横滑，高 32、gap 8、不换行、`scroll-snap-type: x proximity`、隐藏滚动条。左边和输入框左缘对齐（左外边距 / 内边距 / `scroll-padding-left` 都为 0）；右边延伸到卡片边缘（右外边距为负的卡片内边距 13，右内边距同值）。滚动和左右渐隐用共通的 `.hscroll` 三层组件（§16，`UI.bindHScroll`）。
- 选项（`.quick-pick-chip`）：高 30、`padding 0 12`、圆角 `--radius-pill`、1px `--ghost-border`、`--search-bg` 底、`--fs-label` / 700、`--text-chip` 字；选中（`aria-pressed="true"` 或 `.active`，如等于输入框当前值）`--color-primary-soft` 底、`--color-primary` 描边、`--text-tab-count-active` 字。
- 顺序：按最近录入在前，最多 12 个（品牌、存放位置、购入渠道由 `UI.renderQuickPickRow` 渲染）。
- 常用保质期的选项按分类给：猫粮 12 / 18 / 21 / 24 个月，湿粮 18 / 24 / 36 个月（默认仍是 24），其他 12 / 24 / 36 个月。
- 常用规格、常用保质期：左边的标签文字（`.quick-pick-label`，`flex:none`）是这一行的第一个元素，选项容器 `.quick-pick-options` 是 `display: contents`。
- 存放位置和购入渠道上下排列，各占一整行，各带一行 QuickPickRow，结构和品牌字段一致。
