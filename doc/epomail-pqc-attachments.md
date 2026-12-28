# 普通附件 A1 只读兼容核验（CHECKLIST 附件）

2026-12-29 · 对照[开发 CHECKLIST §5、§9、§10](epomail-pqc-development-plan.md#storage)。首批读端：`391eed2937177d80c6eaaa55b399d5d982548205`；A1 前的恢复基线：`f12e2a9eb926009390d7021dfff973342a181bf0`。本页只记录源码清点和隔离测试，不是生产对象盘点或放量批准。**没有新格式产品写入、迁移回填或云资源访问。** 正式制品 SHA、复核人和回退制品由整合发布时登记。

## 读取与密钥契约

- [x] `f12e2a9` 的末项为 `v3_32DB`。先运行 [init.js](../mail-worker/src/init/init.js) 至 `v3_33DB` 再切流；单库用默认绑定，双库只在 `MAIL_DB` 建附件表和索引。正式初始化只用授权 `POST /api/init` 与 `X-Init-Secret`，不在 URL 传入秘密。旧行通过列默认值识别，不改写对象。缺表、缺列、缺记录、查询失败均不推断为旧对象。
- [x] [Drizzle](../mail-worker/src/entity/att.js) 保留 `att` 作为既有列表和普通写入投影，`attachmentStorage` 才含 `storage_format/object_ref`，`attachmentObject` 保存代次。旧读只允许 `legacy` 且 `object_ref IS NULL`；无主旧件仅按原 `uid=0` 授权读取。旧同键共享引用不变。v2 签名只绑定逻辑键、到期时间与用户，同一用户同键如涉及受保护行且不唯一，拒绝读取。
- [x] [读端](../mail-worker/src/service/attachment-protection-service.js) 只认 `aead_v1`、正整数归属及代次、唯一 `active` 映射。复核 `att_id + email_id + user_id + account_id`、父邮件、当前邮箱、对象归属、格式及大小。`object_ref` 是小写 UUIDv4；物理键为 `attachment-objects/v1/<独立小写 UUIDv4>`，不在 `attachments/`、`static/` 公开路由白名单中。按对象后端读取，不随 `allMailMode` 切换，不试其他后端、旧路径、其他版本或部分解密。
- [x] 独立 Worker Secret `attachment_keyring`：JSON 数组，每项为 `{kid,kekB64}`，1–64 个不重复的版本和密钥；`kid` 为 1–64 个 ASCII 字母、数字、点、下划线或连字符，首位为字母或数字。每个主密钥为独立随机 32 字节，使用标准带填充 Base64；只在 [.dev.vars.example](../mail-worker/.dev.vars.example) 留占位。没有默认密钥，不从 JWT、TOTP、正文等密钥派生。新版本须先分发到所有读取实例；仍有活动、暂存或可恢复代次时不得移除旧版本。未执行密钥注入、轮换、退役或恢复演练。
- [x] `aead_v1` 使用 WebCrypto AES-256-KW `unwrapKey('raw', …)` 解包 40 字节 `wrapped_dek` 为不可导出的 AES-256-GCM 解密钥；12 字节 `iv`，两列均为标准 Base64。AAD 为 `UTF-8(JSON.stringify(["epomail:attachment:v1", object_ref, generation, user_id, account_id]))`，数字按正安全整数编码，不含邮件 ID、文件夹或路径。后端字节为密文接完整 16 字节标签。限长读满并认证通过后才响应；忽略 Range，返回完整 200。响应按 D1 文件名、类型和内联标记套用[安全响应头](../mail-worker/src/utils/object-response.js)，不可缓存，禁止嗅探。失败对下载方表现为不可用，仅记固定类别，不记录对象键、原始异常或内容。

## 实际路径清点

下列代码路径均相对 `mail-worker/src/`。本次仅增加读端兼容和迁移；列出旧路径不表示已接入受保护写入。

| 环节 | 入口与引用关系 | A1 边界 / 后续阻断 |
| --- | --- | --- |
| 入站、暂存和补偿 | `email/email.js` → `att-service.stageInboundAtt` → `r2-service.putObj`；`email-service.completeInboundReceive` 提交附件行。失败走 `cleanupUnreferencedObjects` 及 `object_deletion_queue`。 | 沿用旧对象写入及可靠收信；没有新格式暂存、切换或重试策略。 |
| 写信、内嵌、外发 | `email-service.send`、`att-service.toImageUrlHtml`、`stageInboundAtt`；另有 `addAtt/saveSendAtt/saveArticleAtt`。已有图按 `selectOneByKeys` → `getObj` 取字节，`mail-forward-service.loadForwardSource` 也用 `getObj`。 | 旧路径可读；内部复制/转发/再入库调用遇到保护行中止，不能解密后写回普通对象。没有扩展外发。 |
| 本地复制和恢复 | `mail-local-delivery-service.copyAttachments`、`resumeArchivedLocalDelivery`：旧同存储共享键，不同存储 `getObj` → `putObj` 并登记延迟清理。 | 未支持保护对象跨邮箱再加密、同邮箱共享或所有权转移；不得开启保护写入。 |
| 列表、签名和下载 | `att-service.list/selectByEmailIds/findOwnedKeyOwners/signContentAttachmentUrls`；`api/r2-api.js` 的 `/api/oss-url/*`、`/api/oss-url/batch` 只签逻辑键。`/api/oss/*`、`/oss/*`、`/attachments/*` 共用 `object-serve-service.readObjectForRequest` → `r2-service.toObjResponse`。 | 保留原签名、账号状态和管理可见性；凭证不是物理直链。读取时重新查归属和代次，失效不回退。 |
| 已授权分享 | `telegram-service.getAttachment` 先校验分享授权与四项归属，再调 `toObjResponse`。 | 未新增分享方式；本地回归覆盖旧分享，未核验新格式实际第三方链路。 |
| BYO 与容量 | `r2-service.resolveStorage`、`byo-storage-migration-service`（迁移的是凭据，不是附件字节）；`storage-quota-service` 与 `utils/mail-pipeline.js` 按 `attachments.size` 计量。 | 受保护 S3 读只接受匹配的系统或用户后端，不顺带重写 BYO 凭据。换桶、跨区域迁移及密文物理计量未验证。 |
| 扫描、回收、销号 | `storage-scan-service.scan/listAttachmentKeys/scanOrphans/cleanupOrphans` 与 `r2-service.listObjects`；`mail-lifecycle-service.cascadeDeleteEmails/purgeOwnedMail`、`att-service.removeAttByField/enqueueObjectDeletions/drainObjectDeletionQueue/batchDelete`、定时重试及 `r2-service.delete`。 | 现有扫描、去重与出队按旧逻辑键，不覆盖私有代次。全代次清理、删除前核引用和退役对账均未交付。 |
| 独立对象 | `mail-reliability-service` 的 `put/get/deleteInboundRawObj` 保存恢复原文；`static/` 头像、背景沿用既有静态服务。 | 非 A1 附件，不读写其密钥或变更路由策略。 |

## A1 只读盘点与升级复现

- [x] [盘点 SQL](release/pqc-attachment-inventory.sql) 是一条只读查询。在已获准、已运行 `v3_33DB` 的隔离 `MAIL_DB` 副本上执行。全表聚合有成本，不在用户下载、定时任务或线上初始化中运行。[SQLite 回归](../tests/pqc-attachment-inventory.test.mjs) 用 `PRAGMA query_only=ON` 验证共享、缺映射、重复活动代次、异常归属与未知大小。
- `reference` 每个附件行计一次，`known_plain_bytes` 是已知的逻辑字节，`unknown_sizes` 不按零字节文件处理。`shared_items` 只表示逻辑键或对象引用重复，不能直接用作物理去重数。旧件后端为 `unresolved`，不得根据今天的配置反推。
- `generation` 每个代次计一次，`stored_bytes` 是库内登记值，不是远端实测。`key_versions` 是组内不同版本数量，不输出 `kid`，不可跨组相加或据此批准退役。`referenced` 只指引用同一个 `object_ref`，不等于该代次活动；`unreferenced` 不构成删除许可。
- **不得合并上述两种字节口径**。`review`、`mismatch`、`unknown`、`unresolved`、无主和超限项需分开核对。`mapped` 仅表示归属、活动映射与声明长度等元数据一致，不证明远端对象存在、密钥可用或解密成功。结果不含地址、文件名、对象键、用户 ID 或密钥值。

[跨版本演练](../tests/pqc-upgrade.mjs) 仅接受可信的本地单文件 Worker 试编译产物，不接受现用状态目录或下载的制品。在三份独立源码副本按 [§11.2](epomail-pqc-development-plan.md#tests) 运行 Wrangler `--dry-run`，分别指定全新目录：`PRE_A1_OUT` 取 `f12e2a9eb926009390d7021dfff973342a181bf0`；`A1_READER_OUT` 取 `391eed2937177d80c6eaaa55b399d5d982548205`；`CANDIDATE_OUT` 取当前候选。然后在候选仓库根目录执行：

```sh
node --test tests/pqc-attachment-inventory.test.mjs tests/pqc-checklist.test.mjs
node tests/pqc-upgrade.mjs "$PRE_A1_OUT/index.js" "$CANDIDATE_OUT/index.js" "$A1_READER_OUT/index.js"
```

第三个参数只读恢复副本，不重跑旧迁移。省略时仅检查升级和当前版本的恢复，不能作为兼容读端回退证据。最低读端不能选不识别 `aead_v1` 的 A1 前版本。

两种绑定分别建立临时 Miniflare 实例，禁止外发。旧版生成的 D1/KV 原始快照不原地修改。验证对象由[独立夹具](../mail-worker/test/helpers/protected-attachment.js)临时生成；不是产品写端。退出时关闭实例，`finally` 删除临时目录并断言不存在。此过程不证明生产备份、旧钥退役或云端容量符合要求。

## 后端预算与最低兼容版本

普通写入仍沿用既有额度及 `attachmentMaxSizeMb`（公共存储缺省 25 MiB，0 或 BYO 不代表新格式可无限缓冲）。新读端的 **1 MiB 明文 + 16 B 标签、每 isolate 同时 1 次受保护对象读取** 是保守拒绝阈值，非平台容量或已批准生产预算。到达并发阈值直接拒绝，可重试；该阈值不代表跨实例全局并发。各行的最低读端 **A1** 指含 `v3_33DB`、`aead_v1` 读端及对应 `kid` 的 Worker，尚无签核制品 SHA。若将来有受保护代次，不可回退到仅识别 `legacy` 的版本。

| 后端 | 旧读写 / 复制 / 删除落点 | A1 读取证据 | 生产单件 / 并发上限 | 最低兼容读端 |
| --- | --- | --- | --- | --- |
| KV | `kv-obj-service.getObj/putObj/deleteObj`；旧复制经 `r2-service` | 隔离 Miniflare KV 实际写入测试密文，空文件及 1 MiB 明文完整回读；另有异常流测试 | 未验证 / 未验证 | A1 |
| 私有 R2 | `env.r2.get/put/delete`；同桶旧引用可共享 | 隔离 Miniflare R2 空文件及 1 MiB 明文回读，检查对象头、字节一致、删除后不存在；缺绑定拒绝。未连接云端 | 未验证 / 未验证 | A1 |
| 系统 S3 / B2 | `s3-service.getObj/putObj/deleteObj`；旧跨存储复制写目标 | AWS SDK 构造签名 GET，隔离 HTTP 替身核对桶与物理键，0 B / 1 MiB 回读一致，超限不发请求；未连接真实桶 | 未验证 / 未验证 | A1 |
| 用户 BYO `USER_S3` | 同 S3 服务，按历史所有者解析用户配置 | 隔离用户配置解密后走相同 SDK 用例，匹配失败拒绝；未接真实租户桶或凭据 | 未验证 / 未验证 | A1 |

- [x] Windows、Node 24、Vitest/workerd、本地隔离 D1/KV/R2。复现命令：`pnpm --dir mail-worker test test/attachment-protection.spec.js`；独立候选的 A1 文件 **27/27** 通过。覆盖单/双库并发冷启动与重放、六角色与唯一管理员、合成旧表与两类部分升级、并发 `v3_33DB`、约束、旧件与无主件、模式 0/1/2、同名多语言附件、三路签名下载、独立 WebCrypto 夹具、四后端读边界、错误归属/密钥/版本/代次、长度与标签错误、禁止回退和限流。检查附件主密钥与初始化、定时任务、正文及历史存储密钥的隔离。合成对象、表和测试键均在 `finally` 清理并复查；不使用开发 `.wrangler/state`。
- [x] 首批 `391eed2` 的既有证据：`index.spec.js`、`object-ownership.spec.js`、`privacy-closure.spec.js`、`security-review-adversarial.spec.js`、`security-review-round2.spec.js`：91/91。旧夹具补充明确的 `legacy` 标记及授权行，不把孤立 KV 字节当成可下载附件。
- [x] D01：历史版 `f12e2a9` → 当前候选，单库、双库 **2/2**。空库及完整恢复、只存在 `storage_format`、只存在 `object_ref` 四种状态均经两次并发 `POST /api/init` 再重放一次。比对两表列属性、显式索引、六角色、默认角色、唯一管理员与邮箱、旧角色权限对；检查无跨库建表、无新增代次。额外在隔离副本模拟两组历史权限各缺一行，确认重放能逐行补齐。旧链接在升级前后回读一致。
- [x] D02 的读端部分：恢复含两种格式的 D1/KV 副本后切回 `391eed2`，单库和双库均能用原签名链接读到两份预期内容。切回当前候选并移除相应 `kid`，受保护件返回 404，旧件仍可读；恢复原版本并重启后内容一致。盘点与目录清理通过。未据此签收配额、文件夹、撤销行为或真实恢复点。
- [ ] 未接入真实租户备份、云端对象及共享引用清点、各后端真实边界与并发压力、CPU/峰值内存、成本、密钥托管或最低回退制品签核。A2/A3 的落盘、复制、轮换、恢复及删除仍未交付。D01 为 A1 本地升级证据，A01/A02/A04/D02 未完整签收，G-A 仍关闭。
