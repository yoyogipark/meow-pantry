# 功效（徽章、胶囊、录入页选择区）

> 从 `DESIGN-SYSTEM.md` 拆出，§ 编号不变；通用规则（颜色、按钮、弹窗、间距、滚动等）仍以 `DESIGN-SYSTEM.md` 和 `TYPOGRAPHY.md` 为准。

### 20.8 功效（EffectBadge / EffectChip / 录入页原地选择区）

- **配置**：所有功效的名称、分组、颜色（`col` / `bg`）和图标路径（`fill` 与额外描边 `extra`）都放在 `MP.EFFECT_ICONS`（`js/constants.js`），页面只通过 `Utils.effectInfo / effectBadge / effectChip` 引用。旧标签「肠胃」按别名显示为「肠胃益生」的图标，存的文字不变。没有图标配置的标签（含用户自定义）用标签图标和自定义色。
- **尺寸和颜色 token**：`--eb-*`（徽章）、`--ec-*`（胶囊）、`--effect-field-bg` 等在 `css/tokens.css`；每个功效自己的颜色经 `--eff-col` / `--eff-bg` 传入。
- **EffectBadge**（`.effect-badge`，`css/controls.css`）：46px（弹层 `--sm` 34px），圆形、2.5px 白描边、阴影；内圈 inset 3px 的 1px 虚线、opacity .4；图标 22px（弹层 16px），fill 层 `fill-opacity .22`、stroke 层线宽 1.8；右下角数量角标。选中：底色换 `col`、图标和内圈变白（fill-opacity .35）、外加 2px 主色圈；弹层里的选中是 1.5px `col` 圈加右上 16px 橙色勾。徽章按位置循环旋转 -6° / 4° / -3° / 6° / -4°。名称 10.5px / 700，选中 800 + 橙棕色。
- **EffectChip**（`.effect-chip`）：高 26、圆角 `--radius-pill`、`padding 0 8px 0 2px`，底 `bg`、字 `col` `--fs-label-sm` / 800，左侧 22px `col` 实心圆放白色 13px 图标。
- **功效储备**（喂养分析）：5 列徽章网格（gap `12px 4px`，上边距 14），按款数从多到少，只显示有数据的功效，默认都不选中；标题行右侧写「N 种 · 点徽章看商品」（11px、`--text-tab-idle`），网格下方没有提示文字；点徽章选中并展开商品列表，再点同一个取消并收起，同一时间只选一个。白卡列表（1px 边框、圆角 14）标题行是 18px 实心小徽章 + 功效名 + 「· 共 N 款」，超过 5 款时右侧出现「全部 ›」展开，商品行用虚线分隔。
- **录入商品 › 功效**：原地展开，没有弹窗。收起时第 1 行高 36：「功效」13px / 800 +「已选 N」胶囊（高 18、`--color-primary-soft` 底、`--text-tab-count-active` 字、11px / 800）+ 右侧 28px chevron；点整行展开 / 收起（`#openEffectPickerBtn`，`aria-expanded`；展开时 chevron 转 180°）。没有已选、又没展开时换成和「添加备注」一样的虚线框（`.is-empty`，高 44，「＋ 添加功效」）；选了或展开后是实线。已选数量 > 0 时已选标签先看能否放进第一行：`ResizeObserver` 计算「功效 + 已选N + 全部标签」是否放得进（容器右侧留 36px 给 chevron，chevron 绝对定位在右上），放得下就接在「已选N」后面（单行，gap 6，高 36）；放不下（`.is-multi`）标签全部换到第 2 行（`flex-wrap`，gap 5，上距 4，不截断、不横滑），用紧凑版 EffectChip（`.effect-chip--compact`：高 24、圆角 12、20px 实心圆 + 12px 白图标、名称 11px / 800）。展开时隐藏第 2 行（网格里的打勾已表示选中）。展开区用 `grid-template-rows: 0fr → 1fr`（150ms，同品牌列表的展开动画），收起时 `inert`。**展开容器的直接子元素（`.effect-expand > *`）不能写上下 padding**（`0fr` 收不掉 padding，会在收起后露出一截内容），上下留白一律用内部元素的 margin。
- **展开区**（`#effectPickerPanel`）从上到下：分组 Tab（横向滚动，全部 / 基础 / 消化 / 皮毛 / 脏器 / 口眼 / 驱虫免疫 / 关节情绪；选中 `--text-title` 底、白字）→ 6 列徽章网格（34px，可多选；选中 1.5px 功效色描边 + 右上 16px 橙勾）→ 网格最后依次是自定义徽章（可删除）和「＋ 新建」→ 底部一行（高 36、上距 10、`padding-top 6`、顶部 1px dashed `--ghost-border`）：左「已选 N 个」12px `--text-muted`，右文字按钮「收起」`--fs-label` / 800 `--text-tab-count-active`；网格自身下方不留空白，底行下面只留展开区自己的 12px 内边距。没有搜索框和「常用」行。
- **新建自定义**：只有点了「＋ 新建」才显示；一行高 44（`--record-bg` 底、圆角 12、内边距 `0 6 0 8`、gap 6，距网格 10），没有标题和外框。依次是：输入框（高 32、圆角 10、白底、1px `--ghost-border`、`--fs-label`、占位「功效名称，≤6字」、最多 6 个字）、6 个 16px 色点（gap 4，选中外加 2px 白 + 1.5px 同色描边）、橙色「添加」（高 32、胶囊、无阴影、`--fs-label` / 800）。添加成功或点别处时收起，新标签直接是已选中。
- **分组 Tab**：容器高 32、gap 6、横向滚动不换行、下距 10；每个 Tab 高 28、`padding 0 12`、圆角 14、12px、`flex:none`，不被父级拉伸；未选中 `--effect-field-bg` 底 + `--text-muted` 字，选中 `--text-title` 底、白字、800。
- **自定义功效**的名称随商品保存；它的颜色只存在本机（`localStorage` 的 `meow-pantry:effect-customs`），不进备份，换设备后恢复成默认色。
