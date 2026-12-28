# 协议 2 权威读取契约

IndexedDB 物理版本为 v6（`MP.IDB_CONFIG.VERSION`），业务 schema 为 6（`MP.SCHEMA_VERSION`）。协议 2 权威格式用于迁移和正式业务提交。标记顶层的 `schemaVersion` 固定为 6；`operationalSettings.schemaVersion` 在读取时接受 5 或 6，以兼容旧提交。JSON 备份另有自己的版本（`MP.BACKUP_SCHEMA_VERSION`，目前为 4）。

| kv 键 | 正式表示 |
| --- | --- |
| `mp2/authority-floor` | 严格的 IndexedDB 数值 `2`。首次发布后保持单向。 |
| `meow_pantry_internal_commit` | 协议 2 标记须为 JSON 文本，指向唯一有效根。 |
| `mp2/migration/p1-evidence` | 独立 JSON 文本，记录首次发布提交 ID 和协议 1 来源证明。 |
| `mp2/root/<sha256>`、`mp2/segment/<sha256>` | 既有的内容寻址紧凑字节表示。单独存在时不构成发布证据。 |
| `mp2/page-cleanup` | 旧页清理的记账，和提交在同一个事务里更新。不是权威数据，丢了或对不上只会让清理重新计时。 |
| `mp2/photo-cleanup` | 没用的商品照片第一次被发现的时间，丢了只会重新计时。 |

标记包含 `protocolVersion: 2`、`schemaVersion: 6`、`commitId`、`parentCommitId`、正整数 `revision`、`rootId`、`rootDigest`、`migrationEvidenceDigest`、`operationalSettings`、`mirror` 和 `markerDigest`。根的格式、格式版本及规范编码版本由冻结根格式校验。标记及证据的附加字段受完整摘要保护。标记中的 `operationalSettings` 包含 `lastSavedAt`、`lastBackupDate`、`lastJsonExportAt`、`lastCompleteBackupAt`、`lastLightweightBackupAt`、`unsavedChangesCount`、`schemaVersion` 和 `lsSlimMode`；八项均不进入业务根摘要，并从已核验标记交付。`lastCompleteBackupAt` 和 `lastLightweightBackupAt` 是后加的，读取时允许缺少。

`mirror` 包含本提交预期投影证明 `expected`、上一观察证明 `previousObserved`（可为空）和 `legacyProof`。投影证明使用 `commitId` 和 `projectionDigest`。旧证明包含 `protocolVersion: 1`、`commitId` 和原指纹。协议 2 提交更新本地参考镜像，但镜像不是权威来源，不能替代协议 2 根。

证据包含 `formatVersion: 1`、`firstCommitId`、原始协议 1 标记文本 `sourceMarker`、按四模块命名的 SHA-256 `sourceKeyDigests` 和 `evidenceDigest`。读者用标记的 `migrationEvidenceDigest` 绑定证据，核对来源标记与旧证明。首次提交的父 ID 必须为来源提交 ID，后续协议 2 提交不得直接声明该协议 1 提交为父级。来源键摘要作为受证据摘要保护的迁移留档；本阶段不从旧固定键重建数据。迁移阶段必须定义和验证来源键字节编码及提交实践。

摘要使用 canonicalVersion 1。标记域为 UTF-8 `meow-pantry/mp2/marker/v1` 后接单字节 `0x00`，然后是去掉自身 `markerDigest` 的完整规范载荷。证据使用同一算法和 `migration-evidence` 域，载荷去掉自身 `evidenceDigest`。首次发布必须在一个原子事务内写入协议下限、证据及权威标记和必要根依赖。

协议 2 读取使用有界预算：最多 8 MiB 不可变图字节、100,000 条业务记录、1 MiB 单个大型值、1,024 个引用及 8 层深度；标记和证据分别受 64 KiB 限制，协议下限沿用 16 字节应用预算。每批只读事务完成后验证，最终核对同时比较原始下限、标记和证据。只有完整结果及当前读取代次才能通过 `Storage.getVerifiedAuthority()` 作为独立只读快照获取。它不会进入协议 1 的业务内存和保存入口。证据、下限或更新协议的标记可以阻断旧写入，即使另外两项损坏或不可读。协议 2 异常不装配旧镜像。

页面恢复或收到跨页面通知时，会重新运行有界协议 2 权威读取。提交 ID 改变且页面没有未保存修改时，页面重新读取当前权威；存在草稿时则保留草稿并阻止写入，直到用户确认重读。相同提交 ID 却出现不同标记、证据或根身份视为身份冲突，进入只读保护，不把重新计算出的摘要当作授权。

## 分页与旧页清理

记录、流水这类数组从最旧的一头开始分页。新记录加在最前面，所以旧的页内容不变，一次保存只写最前面变动的几页。分页方式不影响读取，旧数据照样能读。

被新提交取代的页由 `Storage.sweepOldPages()` 删除，只碰 `mp2/root/` 和 `mp2/segment/`，不碰附件和恢复快照。打开后 5 秒、以及保存后到了时间就清一次，每批最多 500 个键。防止误删靠这几条：

- **宽限**：`mp2/page-cleanup` 记下开始计时的时间 `markedAt`、从那时起用过的所有页 `keep` 和最新提交的页 `current`。满 10 分钟才删，而且只删 `keep` 以外的；计时以后才淘汰的页留到下一轮。
- **围栏**：每一批都在自己的读写事务里核对 `commitId` 和当前标记一致，不一致就停。不会记账的旧版本页面保存过以后，下一次保存会重新计时。
- **写入**：每次提交都在事务里检查自己用到的每一页，缺了就补写，所以内容相同的旧页被删掉也没关系。
- **读取**：读到一半发现缺页时重新核对标记。标记换了就按 `baseline-changed` 重读，没换才算损坏。

没用的商品照片由 `Storage.sweepUnusedPhotos()` 删除，规则见 [BACKUP-RESTORE.md](BACKUP-RESTORE.md) 的「删除后的孤儿数据」。

iPhone Safari、主屏幕 PWA、Service Worker 混合版本和实际内存容量仍需实机验收。

## 协议 2 业务提交与附件原子性

协议 2 业务提交在同一个 IndexedDB `readwrite` 事务内发布不可变根、提交标记、照片和新暂存附件。业务对象中的 `attachmentIds` 必须引用已存在且通过摘要核验的附件，或由 `Storage.attachments.stage()` 暂存的附件；缺失、损坏或不匹配的引用会使提交失败。

暂存附件只保存在当前页面内存中，摘要、大小和 MIME 通过校验后才可提交。新附件 Blob/元数据和引用它的业务根共同提交；事务中止时两者均不持久化，暂存记录保留以供安全重试。成功提交后移除对应暂存记录。相同附件 ID 不可覆盖为不同内容；未引用的已发布附件不会自动删除。`Storage.attachments.discardStage(id)` 只丢弃尚未提交的页面暂存，不删除已发布附件。


## 启动与读取模块的接口

接口版本 `1` 独立于磁盘版本。权威模块必须导出 `authorityInterfaceVersion`、`createAuthorityReader` 和 `isVerifiedAuthority`。读取器必须声明同版本的正式权威接口，并在成功结果中携带已核验的标记和迁移证据。权威模块只认可自身验证流程完成的结果。启动交付还核对业务模块（商品、每日记录、库存流水、设置，以及存在时的猫咪档案、体重和就医记录）、提交与根身份、证据绑定和当前代次。旧读取器、缺失能力或不完整成功结果进入 `module-incompatible`。导入或读取异常进入保护状态，正常结束启动回调。该接口不能约束未采用它的同 v5 旧应用。

经典启动脚本和分批读取器共用有界 UTF-8 计量。即使下限和证据缺失，启动预判及事务围栏也在解析文本标记前检查预算。诊断不为超限文本重新分配 UTF-8 副本。

首次观察到空库时，样例只存在于私有候选。初始化写事务核对原固定键、标记、下限、迁移证据、恢复点及本地来源，然后提交样例、照片和协议 1 标记。提交完成后，在同一短只读事务内核对持久化身份与代次并同步交付。发现变化时，丢弃候选并至多重新判定一次。普通重读可展示已验证的空工作区，不写入样例。交付围栏只覆盖同步交付时点，后续写入仍核对新的事务基线。
