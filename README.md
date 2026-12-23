# 🐾 喵喵粮仓 (Meow Pantry)

养猫家庭用的囤货与喂养管家。它是一个纯本地的离线 PWA，可以装到 iPhone 或 Android 的主屏幕，不需要账号，也没有后端：**所有数据只保存在当前设备上**，请定期备份。

线上地址：<https://yoyogipark.github.io/meow-pantry/>

## ✨ 功能

### 粮仓库存
- 管理猫粮、湿粮、冻干、零食、营养品、药品和日用品，按批次记录照片、规格、价格、存放位置和购入渠道。
- 由生产日期和保质期推算到期日，也可直接填写；开封后另算开封保鲜期。
- 支持组合包装、多口味、分顿喂食后的余量，以及复购、丢弃和核销。
- 有详细和极简两种视图，可搜索、筛选和排序。

### 每日记录
- 记录喂食、营养品、用药和护理，可设置下次提醒（仅在应用内显示，不发系统通知）。
- 保存喂食时可同步扣减库存；删除记录会退回相应库存。
- 也能记录未入库的商品和自制食物，不影响库存。

### 喂养分析
- **消耗与到期**：需要处理的批次、接下来先喂什么、粮仓储备和到期时间轴。
- **适口性档案**：按食品、营养品、药品分别统计评价。
- **品牌与偏好**：近 30 天的喂食统计和品牌囤货金额，人民币与日元分开计算，不做汇率换算。

### 猫咪档案
- 基本资料、体重曲线和就医记录（费用、保险、复诊提醒、照片附件），有冰箱贴和护照两种外观。

### 设置
- 备份与恢复、导出 CSV、库存操作历史、每日喂食量、临期预警天数和默认币种。

## 📌 需要知道的规则

- **到期日**：按设备本地日期判断，到期当天仍有效。
- **归属日期**：凌晨 3 点前的即时喂食默认算前一天，可以手动修改。
- **扣库存**：份量无法按规格换算时只记录，不扣库存。
- **消耗预测**：按历史消耗或设置的每日喂食量估算，缺少数据时不作判断；示例库存不计入。
- **照片**：每个商品最多 6 张，新照片会压缩到长边 1024px 以内。就医记录每条最多 20 张照片，附件合计 100 MB；保留原图时可能包含位置信息。
- 功效标签和快捷用量只为方便记录，不是功效说明或用药建议，用药请遵循兽医指导。

## 💾 备份与恢复

- 在设置里点“立即备份”，导出包含照片和附件的完整 ZIP，请另存到电脑或云盘。
- 恢复时可导入 ZIP，也兼容旧版 JSON 备份：
  - **智能合并**：保留本机记录，去重后合并。
  - **全量覆盖**：替换本机数据，覆盖前自动保存一份本地快照，可在设置里撤销。
- 不含照片的轻量 JSON 只能智能合并，不会删除本机已有的照片。
- 清除浏览器的网站数据会删除全部记录。

**如果出现只读保护、保存失败或照片缺失**：先停止操作，不要清除网站数据，也不要反复恢复；在设置里导出当前数据并保留原备份，关闭其他打开着本应用的页面后再重新打开。

## 🗄️ 数据存储

- 主数据、照片和附件存在 IndexedDB，LocalStorage 只保留一份精简副本，主库不可用时用来只读预览。
- 每次保存在一个事务内提交，并检查其他页面是否改过数据，避免互相覆盖。
- 启动时先核对提交和引用并显示数据，照片与附件在后台逐个校验；无法确认数据完整时进入只读保护。

存储格式见 [PROTOCOL2-AUTHORITY.md](PROTOCOL2-AUTHORITY.md)。

## 📂 目录结构

```text
├── index.html                  # 应用主界面与弹窗骨架（其中的版本号由脚本同步，不手改）
├── sw.js                       # 离线缓存服务；全 App 唯一的版本号 APP_VERSION 定义在这里
├── manifest.json               # 主屏幕独立全屏 App 配置
├── icon-192.png / icon-512.png # 桌面图标与启动图标
├── css/                        # 按 index.html 中的顺序加载
│   ├── tokens.css              # 共通变量：颜色、字号、间距、圆角、阴影，含深色模式
│   ├── styles.css              # 基础布局、弹窗、喂养分析与设置页等通用样式
│   ├── profile.css             # 猫咪档案、体重、就医记录与成长护照
│   ├── controls.css            # 按钮、Tab、Chip、分段控件等共通控件
│   ├── pantry.css              # 粮仓库存页
│   ├── stock-form.css          # 录入 / 编辑商品表单
│   └── daily.css               # 每日记录页
├── js/
│   ├── covers.js               # 离线分类插画资源包（零外部图片请求）
│   ├── constants.js            # 存储键名、商品分类元数据与流水枚举
│   ├── utils.js                # 日期校验、数字与金额格式化、规格解析
│   ├── bundle.js               # 由 src/ 打包生成，不手改（npm run build）
│   ├── domain.js               # 核心状态、数据清洗迁移、分顿扣减、归档同步与库存流水
│   ├── authority-budget.js     # 权威提交的容量预算
│   ├── storage.js              # IndexedDB 主库、照片 Blob、精简备用副本、备份与恢复
│   ├── stats.js                # 喂养分析统计
│   ├── modal.js                # 弹窗生命周期、焦点恢复、整页表单与滚动锁定
│   ├── ui.js                   # 页面切换、公共视图协调、商品表单与库存流水
│   ├── ui-pantry.js            # 粮仓库存页
│   ├── ui-daily.js             # 每日记录与历史
│   ├── ui-settings.js          # 设置页、备份提醒与存储状态
│   ├── cat-profile.js          # 猫咪档案与体重的数据规则、日期计算
│   ├── medical-record.js       # 就医记录的数据规则
│   ├── ui-profile.js           # 猫咪档案、体重、就医与护照界面
│   ├── app.js                  # 事件绑定、表单提交与 Service Worker 更新
│   └── *.mjs                   # 按需加载的模块：协议 2 读写、业务数据根、备份压缩包与 SHA-256
├── src/                        # 新代码（TypeScript），逐步替换 js/ 里的旧代码
│   ├── core/                   # 计算规则，不碰页面和存储
│   ├── legacy/                 # 和旧代码之间的接口
│   └── main.ts                 # 打包入口
├── scripts/                    # 版本同步、样式检查、测试运行、局域网预览与 Pages 发布脚本
├── tests/                      # 自动化测试
├── AGENTS.md                   # 协作规则与局域网预览流程
├── TYPOGRAPHY.md               # 字体规范
├── DESIGN-SYSTEM.md            # 各页通用的控件与页面规范
├── docs/design/                # 单个页面的设计细节
├── PROTOCOL2-AUTHORITY.md      # 数据存储协议说明
├── BACKUP-RESTORE.md           # 备份与恢复：数据位置、格式、风险
├── docs/backup-investigation-2026-12.md # 当时的调查与验证记录
├── OPTIMIZATION.md             # 优化清单与进度
├── docs/history.md             # 设计规范的历史统计和迁移记录
└── .nojekyll                   # 禁用 GitHub Pages 的 Jekyll 构建
```

## 🧪 本地开发

项目没有打包步骤，用任意静态服务器打开根目录即可：

```bash
python3 -m http.server 8000
```

要在同一局域网的手机上看，用自带的预览服务（会压缩文件，端口默认 8000）：

```bash
npm run serve:preview -- .
```

测试和打包需要 Node.js 20.19 以上（22 系列需要 22.12 以上）：

```bash
npm ci
```

```bash
npm test
```

改了 `src/` 里的代码，要重新打包并把 `js/bundle.js` 一起提交；`npm test` 会检查类型，以及打包结果是不是最新的：

```bash
npm run build
```

改动样式后另外检查字体、颜色、间距、圆角和变量：

```bash
npm run check:typography
```

### 流程测试和截图对比

这两项在真实 Chrome 里操作页面，需要本机装有 Chrome 和 Node.js 22 以上，不包含在 `npm test` 里。它们只看界面，不调用应用内部函数，用来保证换界面实现后，功能和外观与原来一致。

```bash
npm run test:flows
```

截图对比先在改动之前存一份基准图，改完再比较。基准图和电脑的字体渲染有关，所以不进 Git；需要时切回旧版本重新生成：

```bash
npm run shots:save
```

```bash
npm run shots:compare
```

- 按钮的位置或名字变了，改 `tests/browser/app.cjs`；流程的期望结果在 `tests/browser/flows.cjs`。
- 命令后加 `-- --dir=<目录>` 可以测其他目录里的构建结果，截图加 `-- --only=<名称>` 只处理部分画面。

改界面前先读 [TYPOGRAPHY.md](TYPOGRAPHY.md)、[DESIGN-SYSTEM.md](DESIGN-SYSTEM.md) 和所改页面的 [docs/design/](docs/design/)。

## 🔢 版本升级

全 App 的版本号只有一处定义：`sw.js` 顶部的 `APP_VERSION`。每次发布前执行一次：

```bash
npm run version:pwa
```

版本会自动 +1。需要指定版本时用：

```bash
npm run version:pwa -- 750
```

也可以直接改 `sw.js` 里的 `APP_VERSION`，再执行一次 `npm run version:pwa`；脚本发现它和 `index.html` 不一致时只做同步，不会再 +1。

| 位置 | 版本从哪里来 |
|---|---|
| `sw.js` 的缓存名和 CSS/JS 资源 | 运行时由 `APP_VERSION` 推导 |
| `index.html` 的标题、`application-version` 和 CSS/JS 引用 | 由脚本按 `APP_VERSION` 写入；静态页面读不到变量，不要手改 |

脚本最后会检查资源一致性。只改了 `APP_VERSION` 而忘记同步时，`npm test` 会失败并提示要执行的命令。

`package.json` 的 `version`、数据结构的 `schemaVersion` 和备份的 `version` 与此无关，升级 App 版本时不用改。

## 🚀 发布

合并到 `main` 后，GitHub Actions 会自动运行全部测试，通过后才部署到 GitHub Pages；测试失败时线上保持原来的版本。PR 只跑测试，不部署。

- 只发布 `scripts/pages-assets.json` 列出的文件。新增运行文件时，要同时加进这个清单和 `sw.js` 的 `CORE_ASSETS`。
- 仓库 Settings → Pages 的 Source 必须保持为 **GitHub Actions**，否则部署会报错停止。

发布后确认：

1. 发布前先在手机上备份一次。
2. 部署完成后，把应用完全关掉再打开，确认标题里的版本是新版。
3. 核对库存、照片和记录都正常，再备份一次，新旧两份都保留。

旧版本不一定能读取新版的数据，不要用新版备份去恢复旧版本。
