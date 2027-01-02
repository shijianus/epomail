# Epomail 后量子密码与站内加密邮件 · 开发 CHECKLIST

**版本**：1.4 · 2027-01-02　｜　**用途**：研发执行、测试签收、发布交接　｜　**状态**：隔离标准库与 Staging 已有实证，公开生产未放行

**分链决定**：PQC 后续仅在 `pqc/develop` 独立研发，不整支合入 `release/free` 或普通主线，不升级 Workers 套餐。[当前交付审计](pqc-delivery-audit-2027-01-02.md) · [分链规则](release/EDITION-BRANCHES.md)。

[研发工单 1/13](#work) · [本地核验 11/11](#local) · [验收用例 6/38](#tests) · [放行门禁 0/5](#gates) · [上线签收 0/6](#signoff) · [执行流水与提交](../CHECKLIST.log)

**执行结论**：T1、T01–T04 和 A1 的 D01 本地迁移已完成；T04 已有授权 Staging 同请求的协商组和界面时间对照。T2 仍缺人工无障碍签收；A1 只读兼容，未批准新写或回填；E0 已有[标准库恢复、独立双向互通及浏览器实证](pqc-e0-validation-2027-01-01.md)，真机预算和正式评审未齐，不进入 E1–E6。下方[本地核验](#local)单独计数，不折算成工单、上线或人工签核。

> 勾选只代表该项已有对应证据，不代表已部署。保留原编号与依赖；条目有部分结果但仍缺证据时不打勾。§1–9 是实现契约，不是已交付功能列表。首批执行基线为 `f12e2a9eb926009390d7021dfff973342a181bf0` 及其工作树，独立提交和验证差异见流水。

**原始基线**：`release/2026-10-31` · `7eaf96a976c34d5c41ee2b1cdc143ddaacebf290`（`7eaf96a`）及撰写时工作树。§2 保留原始实现快照，实际进展以 §10–11 和提交流水为准。本文不改变现有公测放行结论。

> **产品决策**：先让用户看懂当前连接的保护范围，再补齐普通附件的静态加密。在支持标准且可互操作的客户端上，试点“一位发件人给一位站内收件人发送签名加密信”。服务端只保存路由所需的元数据和密文。混合收件、密钥变化或设备不支持时停止发送，绝不自动转普通邮件。

[目标与边界](#scope) · [现状与代码入口](#baseline) · [用户流程](#experience) · [传输保护](#transport) · [普通附件](#storage) · [协议与密钥](#crypto) · [投递与读取](#delivery) · [接口](#api) · [数据与迁移](#data) · [任务与成本](#work) · [测试](#tests) · [发布与回滚](#release) · [依据](#references)

<a id="scope"></a>

## 1. 为什么做、做到什么程度

邮件可能保留多年。连接中的数据今天被记录、未来才被读取，是推进混合后量子密钥协商的理由。连接结束后，邮件副本、草稿、附件、搜索索引和通知又有不同的可见范围。产品必须分别回答“这次连接用什么”“存储介质上是什么”“谁持有解密所需的私钥”。

| 交付包 | 谁得到什么 | 可接受的对外表述 | 不能据此声称 |
| --- | --- | --- | --- |
| T：连接说明 | 所有登录用户可查本次请求实际协商组；运维可看聚合覆盖率 | 本次浏览器到 Cloudflare 边缘使用了混合后量子密钥协商 | TLS 证书、回源、SMTP、每封邮件均已后量子化 |
| A：普通附件 | 普通信用户的独立附件可按策略加密入库，版本可轮换 | 指定附件由服务端加密存储 | Worker 看不到内容，或旧对象已全部迁移 |
| E：站内加密信 | 参加试点的双方在自己的客户端签名、加密、解密和验签 | 这封站内信的主题、正文、附件由通信客户端端到端加密 | 匿名通信、隐藏通信关系、设备失陷仍安全、具备前向保密或法律上的不可否认性 |

**优先级**：T 与 A 可独立发布；并行验证 E 的标准库。E 不因 T 的覆盖率高就获得放行资格，也不复用 A 的服务端解密钥匙。E 可因标准库或恢复体验不达标而延期，不影响 T、A。

### 1.1 首版范围及默认决策

- **默认普通邮件，用户主动新建加密信**。不升级旧信、不把已有明文草稿“就地变成”端到端加密、不代替外部收信服务器加密历史副本。外部收进来后再加密只能称为静态保护。
- **E 首版**：仅已启用多因素验证、具有发信权限、受邀且独占已验证邮箱的双方；一个明确的本实例收件邮箱、一个发件邮箱、一封签名密文、两份邮箱记录。支持 UTF-8 纯文本、主题、普通附件、已发送、自收件箱查看、标星、标签、移动、回收和清除。回复以同一加密模式新建，不自动带出历史正文。
- **不纳入 E 首版**：自发自收、别名展开、共享/委派邮箱、群组、多个 To、Cc/Bcc、混合投递、外部互通、HTML/内嵌图、引用转发、定时发送、云草稿、自动多端同步、服务端全文搜索、密钥托管和管理员代解密。普通邮件原有功能不因未加入试点而消失。
- **认证连续性**：保留密码哈希、HS256 会话、TOTP、Passkey 与现有权限模型。邮件签名密钥不兼任登录凭证，Passkey 不充当邮箱解密密钥。后续仅在浏览器、认证器及服务端库实证兼容时评估后量子 WebAuthn；不手工扩展登录协议。
- **不作生产承诺**：没有 Staging 实证前，不宣布生产协商比例、所有存储后端覆盖、外部邮件互通或端到端加密已可用。下文容量、时限和工期均为拟定验收值，不是现有实测值。

### 1.2 保护边界与参与者

| 参与者 | 可以看到 / 做到 | 不应该得到 |
| --- | --- | --- |
| 发件与收件客户端 | 用户解锁后看各自可读的正文、主题、附件；显示验证结果 | 另一方私钥、其他邮箱的本地解锁状态 |
| Worker、邮件库、平台运维 | E 的路由地址、归属、时间、尺寸、状态、公钥版本和密文；执行权限、额度、反滥用和删除 | E 的私钥、口令、可读主题/正文、附件名、预览或验证码 |
| 密文对象存储 | 随机对象名、字节数、密文；按授权取回或清理 | 可读文件名、真实 MIME、收件人地址作为路径 |
| 外部服务商、AI、翻译、推送、Webhook、自动转发 | E 不调用这些内容处理链；允许站内未读计数变化 | E 的密文、明文、标题、地址清单或文件 |
| 账号恢复人员 | 恢复登录、停用遗失公钥，解释密钥恢复限制 | 依靠重置账号密码恢复历史加密信 |

信任前提是客户端代码、浏览器和用户设备可信。中心化公钥目录本身不证明对端身份，首次需带外比对指纹。网页仍由站点分发，恶意或被替换的客户端代码可能读取解锁内容；发布签核、受控依赖、独立构建核对和无第三方脚本是必要条件，不承诺抵御任意终端或客户端分发失陷。收件人主动复制、下载、截图以及通信元数据不在保护承诺内。

<a id="baseline"></a>

## 2. 当前实现与改动落点

以下为源码现状，不等于生产配置。文件链接指向现有实现；**拟新增**的文件与接口下文用代码字体标明。

| 现有入口 | 现状与开发约束 |
| --- | --- |
| [账号密码](../mail-worker/src/utils/crypto-utils.js)、[JWT](../mail-worker/src/utils/jwt-utils.js)、[TOTP](../mail-worker/src/utils/totp-utils.js)、[WebAuthn](../mail-worker/src/utils/webauthn-utils.js) | PBKDF2-HMAC-SHA256 默认 210,000 次，HS256 + D1/KV 会话，TOTP 种子 AES-256-GCM，Passkey 支持 ES256/RS256/PS256。复用登录及敏感操作再验证，不更改已有账号凭据。 |
| [邮件字段加密](../mail-worker/src/utils/email-crypto-utils.js)、[站点模式](../mail-worker/src/service/setting-service.js) | `enc:v1:`、HKDF-SHA256、AES-256-GCM 用于 `subject/content/text/code`。`allMailMode=0` 选择性加密（垃圾、回收或无主件例外），`1` 新写入不加密，`2` 有用户归属的各文件夹加密。读取旧格式不能依赖当前模式。E 不新增模式 3。 |
| [入站](../mail-worker/src/email/email.js)、[原文恢复](../mail-worker/src/service/mail-reliability-service.js) | Worker 解析 MIME；有归属的原始收信恢复副本另行加密，设七天到期。该副本不同于独立附件。E 不走入站解析、不生成明文恢复副本。 |
| [发送和读取](../mail-worker/src/service/email-service.js)、[本地投递](../mail-worker/src/service/mail-local-delivery-service.js) | 普通全站内收件走 `deliverLocalMail`，其他组合可能交供应商；`resumeArchivedLocalDelivery` 可恢复归档。E 独立提交、恢复和查状态，不让普通投递函数解包或转外发。 |
| [附件](../mail-worker/src/service/att-service.js)、[对象服务](../mail-worker/src/service/r2-service.js)、[签名下载](../mail-worker/src/api/r2-api.js)、[对象读取](../mail-worker/src/service/object-serve-service.js) | 独立字节交 KV / R2 / S3 兼容存储；按用户、邮箱、邮件联合归属。A 同时接入暂存/复制、签名签发和 `readObjectForRequest`，覆盖 API 与浏览器直接访问 `/oss/` 的路径；E 不借用普通附件 URL。 |
| [写信](../mail-vue/src/layout/write/index.vue)、[草稿](../mail-vue/src/utils/compose-draft.js)、[请求](../mail-vue/src/request/email.js) | 普通编辑器同步 HTML 和 text，附件随表单提交；`createDraftSession` 深监听写 IndexedDB。E 用独立组件和请求模块，选择模式在挂载普通编辑器之前完成。 |
| [轮询](../mail-vue/src/utils/use-email-polling.js)、[主布局](../mail-vue/src/layout/main/index.vue)、[阅读](../mail-vue/src/views/content/index.vue)、[附件 URL](../mail-vue/src/utils/attachment-urls.js) | 列表命中时可能不再调详情。列表、详情、最新标记与增量都返回相同安全投影；点开 E 后另取密文，不能把明文回填公共列表或签名 URL 缓存。 |
| [归属和库选择](../mail-worker/src/utils/db-accessor.js)、[初始化](../mail-worker/src/init/init.js)、[生命周期](../mail-worker/src/service/mail-lifecycle-service.js) | 兼容单库和 `USER_DB` / `MAIL_DB`；`intDB` 与升级链同时维护。区分数据库 `emailId`、邮件头 `messageId`、邮箱 `accountId` 和登录主体 `userId`。 |

**拟新增模块边界**：`mail-worker/src/api/{transport-api,sealed-api}.js` 只负责认证后的输入输出；`service/{attachment-protection,sealed-directory,sealed-delivery,sealed-lifecycle}-service.js` 分管静态保护、目录、投递、回收。`mail-vue/src/features/sealed/` 包含独立写信、阅读、密钥设置、协议适配器与专用 Web Worker；`mail-vue/src/request/sealed.js` 只接受公开元数据与密文。普通邮箱模块只识别邮件类型与占位状态，不导入私钥处理代码。

<a id="experience"></a>

## 3. 用户故事与界面契约

### 3.1 一次完整收发

1. **启用**：在“设置 → 安全 → 加密邮件”说明与登录密码的区别。用户通过再验证，在本机生成密钥，下载受口令保护的恢复文件，重新选择文件并成功解锁、核对指纹后才发布公钥。未完成备份时不把邮箱公开为可接收。
2. **核对**：双方通过另一个可信渠道比对完整主钥指纹。复制、扫描和手工核对只传公钥指纹，不传恢复文件或解锁口令。指纹固定记录按站点、当前用户、当前邮箱与对方邮箱隔离。
3. **写信**：从“新建加密信”打开干净的纯文本编辑页。锁定发信邮箱，先校验唯一收件人与密钥，再填主题、正文、附件。显示“未自动保存，关闭后内容将丢失”。编辑中更换收件人须清空旧核对结果和待发送密文，重新确认。
4. **发送**：用户确认收件地址、完整指纹核对状态和保护范围。客户端签名并加密，上传密文。只有服务端确认双方邮箱记录已发布后才显示“发送成功”。断网时显示“正在确认结果”，保留原幂等标识，不新发一封。
5. **阅读**：列表显示固定的本地化“加密邮件”，不显示主题摘要。点开后按归属取回密文，在本地解锁、完整解密、验签、核对地址和指纹。所有检查通过才展示内容和下载按钮。已发送副本遵循相同检查。
6. **回复与退出**：回复重新查询收件人的当前公钥；无有效密钥则阻断。切换账号、显式锁定、会话失效或空闲 5 分钟时终止解密 Worker、撤销 Blob URL、释放明文引用；离开未发送编辑器事先提示。用户主动保存到设备的文件不在应用清理范围。

### 3.2 失败状态不是降级选项

| 触发情形 | 用户看到什么 | 后续动作 |
| --- | --- | --- |
| 浏览器不支持或模块初始化失败 | 此设备暂不支持加密邮件 | 不进入编辑器；已有加密信仍显示占位，不改用服务端解密 |
| 外部、混合、多收件人、别名、无有效密钥、策略不允许 | 当前收件人组合不能发送加密信 | 整封阻断，不拆分，不上传正文，不透露陌生邮箱是否注册 |
| 第一次联系、指纹改变或收件人换钥 | 需要核对指纹 / 对方密钥已更新 | 停止提交，展示完整新旧指纹并重新带外确认；禁止自动信任新钥 |
| 收件人尚未核对发件人 | 身份待核对 | 保留密文，先核对再显示；区分签名数学验证和真实身份核对 |
| 签名不符、内容不完整、地址不符或格式未知 | 无法确认这封信的完整性 | 不显示部分内容、不放行附件、不自动改成普通阅读 |
| 缺私钥或忘记口令 | 需要与这封信匹配的恢复文件 | 允许导入、重新解锁；说明重设登录密码不能恢复旧信 |
| 用户决定改写普通邮件 | 普通邮件不具备这封信的端到端保护 | 确认放弃后另开空白普通编辑器，不复制主题、正文、附件和收件人 |
| 写入开关关闭或系统维护 | 暂停新建，已发送邮件仍可读取 | 允许查结果、阅读、导出及撤销；不回放到普通发信接口 |

**无障碍与本地化**：颜色和锁图标只作辅助，必须有文字；错误可由读屏宣布，弹窗可键盘操作和恢复焦点，长指纹可分组换行且复制不带分隔符。验收 320/390/1440 px、深浅色、六语言 `zh / zh-Hant / en / es / fr / nl`。拟用 `security.transport.*`、`sealed.keys.*`、`sealed.compose.*`、`sealed.reader.*`、`sealed.error.*`；不得直接显示后端英文异常。锁图标旁明确区分“连接”“服务端存储”“这封信”。

<a id="transport"></a>

## 4. T：可验证的连接保护

**本地实现**：[设置页](../mail-vue/src/views/setting/index.vue) → 安全 → 连接安全。`TRANSPORT_INFO_ENABLED` 只接受 `true` / `"true"`，缺省关闭；已认证的 `loginUserInfo` 只在开启时附 `transportInfoEnabled: true`，不附任何协商结果。展开、点击刷新、网络切换或浏览器从前进后退缓存恢复后请求 `GET /api/my/transport-security`。版本规范化为 `TLS 1.3`、`TLS 1.2` 或 `null`，观测时间须与 Worker 产生的 UTC ISO 字符串一致。刷新期间保持键盘焦点并阻止重复激活；离线、离页、折叠、卸载或有新请求时取消前一次观察并清空显示，离页期间不响应切网。`TRANSPORT_DISABLED`（404）隐藏卡片。只反映该响应所对应的请求，不通过 UA、在线状态或 TLS 版本推测协商组。由于现有 `security` 是独立文案，实际词条使用 `transport*` 前缀。

**统计口径**：选用下述“连接检查样本”，不在每次收发时写入数据库。仅 `staging` / `production` 非开发模式的已认证成功 GET 计数；模拟环境固定未知且不计数。复用 `MAIL_DB.mail_ingress_stat` 的独立 `transport_check:YYYY-MM-DD:H|C|U` 键（后缀三选一），原子递增，不使用 KV 读改写。授权统计页 `/analysis/echarts` 返回 `transportChecks: {day,H,C,U,coverage,unknownRate}`，按 UTC 当日实时读取，比例是 0–1 或 `null`；读取故障不显示统计，写入故障不妨碍查看连接。每日定时任务按日期清除第 31 天及更早的桶，关闭采样后仍清理。尚未与 Cloudflare 日志交叉核实。

| Worker 实际观测 | `state` | 展示规则 |
| --- | --- | --- |
| `request.cf?.tlsClientKeyExchangeGroup` 为 `X25519MLKEM768` 且版本为 TLS 1.3 | `hybrid` | 已协商混合后量子密钥；显示具体组、范围、观测时间 |
| 白名单内已确认的传统组，如 `X25519`、`P-256`，且 TLS 版本有效 | `classical` | 本次使用传统密钥协商；不等于未使用 HTTPS |
| 缺字段、`UNK`、`NONE`、未知组、版本矛盾、模拟环境、接口不可用 | `unknown` | 无法确认；不给绿色标记，不阻断普通收发，不复用上次成功值 |

- 仅从原始 Worker 请求的 `cf` 元数据取值；在 [入口](../mail-worker/src/index.js) 剥离 `/api` 或重建请求之前保留所需字段，通过请求上下文向 Hono 传递。不得信任客户端头或查询参数。对平台版本名如 `TLSv1.3` 做明确映射，未知值返回 `null`。
- 响应 `data` 固定为 `{scope:"client_edge", state, tlsVersion, group, observedAt}`；时间为 UTC ISO 8601，组名仅返回已识别白名单，`Cache-Control: private, no-store`，PWA、CDN 不缓存。不开真实云环境也可用受控请求上下文测试分类。
- **观测边界**：UTC 日分桶，排除静态资源、健康检查、内部 Cron 和测试。`H` 混合、`C` 传统、`U` 未知；覆盖率 `H/(H+C)`，未知率 `U/(H+C+U)`，分母为零显示“无样本”。连接检查次数不代表全站流量或用户数。
- 指标只含日期和固定组别；不向本功能的遥测写邮箱、IP、会话、UA、完整请求、正文或对象键。拟保留 30 天汇总，过期清除。具备权限时与 Cloudflare `ClientTLSKeyExchangeGroup` 同范围抽样核对；权限不可用则注明未交叉验证。
- **签收**：未知误判混合为 0；真实 Staging 覆盖可用浏览器的协商证据，实际协商比例不是上线硬指标。T 不修改握手参数，不干预第三方 SMTP、供应商 `fetch`、D1 或 R2 连接。

<a id="storage"></a>

## 5. A：普通附件应用层静态加密

### 5.1 写入策略与对象格式

A 是普通邮件的存储能力，不是 E 的前置解密服务。**默认关闭新写开关，先部署能识别新旧对象的读端。** A 启用后，建议有归属的模式 0、2 新附件统一加密，包括内嵌图片、垃圾和回收站附件；模式 0 的附件策略因此比普通字段严格。模式 1 保持当前写入政策；无主件单独登记并沿用既有处置，不能绑定到虚构用户。运营须在开启前确认上述差异与管理员权限说明。

| 环节 | 实现约束 |
| --- | --- |
| 策略 | 暂存时固定 `ownerUserId`、`accountId`、逻辑对象 ID、对象代次、存储后端、保护版本。提交时策略变严则重新处理；变松不把已保护对象重写为明文。读取始终按对象版本，不按当前模式猜测。 |
| 密钥 | 用受维护的 WebCrypto / 成熟信封加密实现。独立、版本化附件主密钥仅在 Worker Secret 管理；每个对象代次用新的随机数据密钥，AES-256-GCM 认证加密，按库要求用独立随机 IV 和完整认证标签。数据密钥由主密钥通过标准密钥包装接口保护，记录 `kid` 和包装结果。不得复用登录、TOTP、正文或 E 的密钥。 |
| 绑定 | 认证附加数据按固定版本绑定不可变的逻辑对象 ID、代次、用户及邮箱；不绑定提交后才生成的自增 `emailId`、可变文件夹或会变化的存储路径。固定规范编码和跨版本 fixture；认证失败不返回任何已解密片段。 |
| 上传 | 先登记暂存代次，再以不含明文文件名的随机物理键写入。对象头统一 `application/octet-stream`，无原始文件名；D1 普通附件元数据仍由服务端可读，不宣称隐藏。回读验证成功后原子切换映射。对象写成功、数据库失败由暂存清理补偿。 |
| 复制 | 同一所有者同一邮箱才可共享不可变对象引用；跨邮箱、站内复制或转移所有权时按目标重新加密，不能复制原包装元数据后改归属。普通外发只在原有授权发送边界读出可读字节。 |
| 下载 | 沿用 `attId + emailId + userId + accountId` 归属及既有允许的管理可见性。受保护对象必须经 Worker 鉴权、取回、完整验证后响应；`/oss-url/batch` 与 `/oss/` 不能返回原始存储直链。私有、不可缓存，显式控制文件名、类型、内联白名单及 `nosniff`。首版不支持部分解密，Range 走完整授权响应或明确拒绝。 |
| 容量 | 使用原有用户大小和额度检查，再按实测 Worker 内存、并发、后端限制取更严上限。全量缓冲仅用于验证过的大小；超出需先实现经评审的标准流式方案或暂停该后端放量，不自制分块协议，不退回明文。计费按用户可见字节，运维另计密文和迁移临时空间。 |

**异常原则**：缺 `kid`、缺包装信息、认证失败、后端不可用或版本不识别时中止、记录脱敏原因并可重试；已知受保护对象找不到元数据时不得探测旧明文路径。入站按原有可靠收信重试/隔离机制处理，不能先确认投递成功再丢附件。新对象与旧对象使用互斥命名空间，旧对象只在明确为旧格式时按旧路径读取。

### 5.2 轮换与存量回填

1. 分后端清点归属、共享引用、明文/已保护数量和总字节，不输出邮件和附件原值。审定备份恢复点及批准范围，默认**不回填**。同时核对[自有存储迁移](../mail-worker/src/service/byo-storage-migration-service.js)、[扫描计量](../mail-worker/src/service/storage-scan-service.js)和延迟删除路径。
2. 新主密钥先分发为可读版本，验证所有实例能读取，再切写入 `kid`。只轮换包装密钥时通过标准库重新包装数据密钥并回读验证；换对象格式、数据密钥或所有者时新写对象代次。
3. 存量按 `att_id` 游标尝试每批 25 个或 16 MiB，先到即停；大于批预算的单对象在已验证范围内独立处理。保存检查点、原代次、成功/跳过/失败数和待清理字节。复制到新键、核对长度和内容一致、条件更新映射，原对象不原地覆盖。归属不明、并发删除或代次变更时不强写。
4. 验证失败立即暂停对应批次；中断可重入。旧代次在恢复窗口内只读，建议 7 天且不得延长用户删除义务；用户永久删除需覆盖所有代次。到期核对零引用后由清理队列删除。旧密钥在活动、暂存、备份恢复窗口内均需可用，退役须独立签核。

<a id="crypto"></a>

## 6. E：协议、客户端密钥及身份核对

### 6.1 固定首版互操作配置 `epm-openpgp-pq-v1`

| 层 | 选择 | 工程边界 |
| --- | --- | --- |
| 密钥与消息 | RFC 9580 + RFC 9980，v6 证书、签名及相应消息格式 | 使用完整 OpenPGP 库处理证书、自签名、子钥绑定、有效期、吊销、包编码和验证，不自拼协议 |
| 加密子钥 | `ML-KEM-768 + X25519`，OpenPGP 算法 ID 35 | 只封装消息会话密钥，不直接加密大文件；不是 TLS 组名，也不是把两个算法手工串联 |
| 签名 | `ML-DSA-65 + Ed25519`，OpenPGP 算法 ID 30 | 必须验证整个复合签名，不能接受仅一个分量成功；不以 JWT 或域名验签取代个人签名 |
| 正文与附件 | v2 SEIPD、AES-256、双方声明且经互通验证的同一种标准 AEAD 模式 | 首选 GCM；若库不支持，停止试点并经评审修订配置，不能私下降级。禁用压缩，采用二进制传输。 |
| 密钥文件 | 库生成的受口令保护的 OpenPGP 私钥导出；RFC 9580 Argon2id S2K + AEAD | 独立于账号密码；资源参数须通过低配设备预算与安全评审。不得上传原始私钥、明文导出或自定义恢复算法。 |

**E0 可行性门禁，先于产品集成**：候选可为支持该配置的维护中 JS 库或本地打包的 WASM 实现，不预设现有依赖已支持。提交依赖版本、上游维护状态、许可、可复现构建、体积、浏览器/Worker 支持矩阵及批准记录。用 RFC 9980 附录 A 适用样例和独立实现双向验证生成、签名、双收件封装、解密、验签、导出/重导入、吊销及错误拒绝。签名等带随机性的输出以标准验证和解出的内容一致为准，不要求密文逐字节相同。

**停止条件**：只能调用裸 ML-KEM/ML-DSA、仅有实验性旧草案格式、无独立互通证据、无法在目标设备可靠备份恢复、无法校验公钥或资源超限时，E 停在隔离验证，不自行组装密码系统、不换成只有传统算法的“兼容模式”。若标准配置需变更，登记新 `profile` 并保持旧信读能力。

### 6.2 密钥生命周期

| 环节 | 可执行规则 |
| --- | --- |
| 归属 | 密钥属于稳定的邮箱实例，不是登录用户下所有地址。目录以 `accountId + mailboxRef` 标识；`mailboxRef` 为每次创建/转移生成的不可复用标识。地址重用不继承旧密钥、指纹、记录或权限。一个实例只允许一个活动证书版本 `epoch`。 |
| 注册 | 先本机备份恢复演练，再用现有强再验证获取一次性、限时、绑定操作/邮箱/预期版本/新指纹的挑战。客户端用新证书为服务端给出的原始挑战字节作标准分离签名；服务端用受维护库验证自签名、绑定、用途、套件、有效期和持有证明，条件消费挑战并发布。用户标识来自会话。 |
| 存储与解锁 | 首版私钥只以受保护恢复文件保存在用户设备；浏览器会话内导入并在专用 Web Worker 内短时解锁，刷新后重新导入。不持久化解锁口令、私钥明文或会话密钥。可在本地仅存公开指纹及核对时间；清浏览器数据后视为未核对。 |
| 换设备 | 在新设备导入同一恢复文件、输入独立口令、核对本人的公钥指纹与邮箱实例，再核对联系人。首版不是逐设备密钥，撤销登录会话不等于让已复制私钥失效。 |
| 正常轮换 | 新证书完成备份自检和再验证；提交时需要原活动钥及新钥的持有证明。原版本变为 `retired`，只用于旧信读取和历史验签，禁止新发送。保留旧恢复文件并提示用户。联系人须重新核对新指纹。 |
| 丢失或怀疑泄露 | 允许通过独立的账号恢复和强再验证先停用，状态 `revoked`，立即阻止发往旧钥的新投递。失钥不能代签；记录为“目录停用”，不冒充已生成 OpenPGP 吊销证书。另行重新注册、新版本重新核对，通知只含事件类型。恢复不了旧私钥时旧信不可解。 |
| 过期与历史 | 按提交时有效期阻止过期钥新用，提前 30 天提醒。历史核对取提交时证书快照与当前状态；已退休不等于签名无效。已撤销/失陷或缺乏可信历史依据时不显示可信标识，首版阻断正文展示并允许导出原始密文。 |
| 账号注销与转让 | 先提示导出自有密文及密钥文件。冻结发送、停止目录解析、撤销会话，按每个邮箱副本清理。仅为对方仍保留的信维持必要的历史公钥验证材料，按批准的保留政策到期清理。不得把历史副本转给同地址新用户。 |

**可信身份的判据**：库验证成功、签名者证书与已核对的历史指纹一致、内层发件/收件/消息标识与当前邮箱及投递记录相符，三者缺一不可。目录返回新钥不能覆盖本地固定记录。人工核对明确展示完整指纹而非短 ID；服务端不能替用户自动点击“已核对”。

### 6.3 内容格式与限制

- 内层是一份符合 RFC 5322 / MIME 的消息：`From`、`To`、`Date`、`Message-ID`、`Subject`、UTF-8 `text/plain` 及可选 `multipart/mixed` 附件。签名覆盖完整规范化内层字节，包括地址、主题、文件名、类型及附件内容。使用成熟 MIME 库处理 CRLF 和编码；不拼装自定义签名串。外层 OpenPGP literal 文件名留空，不复制内层名称。
- 客户端生成一次高熵、不含地址的 `clientMessageId`（UUID），内层使用 `<UUID@sealed.invalid>`，外层以同一 UUID 作唯一性核对。地址只取已确认的规范邮箱地址；无外层明文主题、引用片段或 MIME 头副本。先签名再加密，同时给收件人和发件人自己的加密子钥封装。同一密文可被双方读取，消息不是两个独立的投递事务。
- 拟定限制：主题 UTF-8 最多 512 B，纯文本最多 128 KiB，最多 3 个附件，附件明文合计不超过 5 MiB，最终 OpenPGP 二进制包最多 8 MiB；还须符合更严格的现有用户配额。MIME 编码和协议开销在客户端实际序列化后再判断。禁止嵌套邮件、归档自动展开和远程资源加载。Worker 只能强制密文字节及外层限制，客户端收发两端都检查内层上限。
- 解密后的文件按不可信输入处理，显示前规范化文件名，不自动执行或预览主动内容。首版仅用户明确下载；文本以纯文本渲染，不进 TinyMCE、HTML 渲染、翻译、AI、验证码提取或外链追踪流程。

<a id="delivery"></a>

## 7. E：投递、重试和生命周期

### 7.1 数据流与提交边界

```text
发件端本机                  Worker / MAIL_DB                    私有对象存储
核对双方证书 ─────────────→ 策略、真实邮箱归属、版本检查
生成签名密文 ── prepare ──→ 建立幂等意图、预留额度
同一份密文字节 ─ upload ──→ 校验长度、传输摘要、外层格式 ─────→ 不可变暂存对象
确认发送 ───── commit ───→ 复核策略与两端 epoch；同库批次发布两份邮箱记录
收件端 / 已发送 ─ open ──→ 校验本人的副本及归属 ─────────────→ 读取密文
本机解密、验签、核对身份 ←─ 只返回公开元数据与密文，不缓存正文
```

**重要区别**：Worker 不能检查密文里面的主题、正文和签名是否真实。它只核对会话、策略、收件路由、可见的包结构、大小及所选证书。只有收件端实际解密并验证后才能标记“签名有效、身份已核对”。密文传输摘要只用于上传一致性与重试，不是身份签名。

### 7.2 服务端状态机

| 状态 | 允许的动作和结果 | 失败与恢复 |
| --- | --- | --- |
| `reserving` | 幂等创建意图；按业务操作号向用户库预留发送额度，核对双方存储容量 | 重试同一业务号，不重复扣费；无明确结果则先对账，不发信 |
| `prepared` | 返回上传许可，仅同一用户、邮箱、幂等键、固定摘要可上传 | 未上传可取消；准备及暂存合计 15 分钟到期 |
| `staged` | 私有对象已写入且服务端核验摘要和大小；允许提交、查状态或取消 | 对象写成但回执丢失时按既定对象 ID 回查；不覆盖不同内容 |
| `committed` | 一次事务发布发件人已发送、收件人收件箱、两份引用及提交回执；只能查结果 | 终态；重复请求返回相同发件人记录。额度结算异常进入对账，不重复投递或撤回成功状态 |
| `cancelled` / `expired` / `rejected` | 终态；从未发布到邮箱 | 条件释放预留并清理无引用对象，保留有限期的幂等墓碑；重新发信需重新验证与新意图 |

1. `prepare`、`upload`、`commit` 绑定同一 `Idempotency-Key`。幂等范围是登录主体、发件邮箱实例和键；业务去重另以发件邮箱实例及 `clientMessageId` 唯一。相同键、相同意图重放返回旧状态；不同地址、版本、大小、消息 ID 或摘要返回 409。双击和双标签页并发只产生一对记录。
2. `prepare` 及 `commit` 都查站点许可、用户状态、角色、发送限额、真实账号归属、双方当前有效证书及邮箱实例，不能仅靠域名后缀。E 首版只允许站点模式 0、2 且显式允许；模式 1 有完整审查预期，拒绝新启用和新发 E。切模式、撤销权限或停用邮箱后未提交操作失效，旧信不转明文。
3. `MAIL_DB.batch()` 同一批次验证意图状态、期限、双方邮箱/证书版本及同库策略版本，写入两条 `email`、两份引用和唯一回执。使用数据库约束或受保护的条件插入使校验失败时无可见副作用。**不能**把更新影响 0 行当作自动回滚；不在 D1 手写 `BEGIN/COMMIT`。用业务 ID 和角色关联新行，不用 `MAX(email_id)`。
4. 用户库额度、全局政策与对象存储不在上述事务里。采用“幂等预留 → 发布 → 幂等结算/释放”。跨库禁用操作先关闭邮件库投递许可并递增策略版本，再改全局状态；启用顺序相反。对账号冻结、转让、撤销试点执行同样的邮件库屏障，失败保持禁用。读不到一致策略时拒绝新发。不得虚构跨库原子性。
5. 提交超时时先 `status`。仅保存恢复所需的幂等标识、邮箱实例和到期时间，不存正文或口令。刷新后 `staged` 可由用户确认提交已上传的原包；`prepared` 且本地原字节丢失则先取消旧意图，再新建。结果未知期间禁用“再发一封”。恢复任务绝不调用 `email/send` 或供应商。
6. 定时任务按小批次领取有租约的过期意图、结算待办和无引用对象，失败退避、可重入，超限转人工。删除前再次核对状态、代次和有效引用；发布与过期争抢只能一方获胜。监控超过 1 小时的未决预留和超过 24 小时的对象清理积压。

### 7.3 读取投影与兼容行为

- 普通 `email` 行增加明确类型。E 行保留路由、收发类型、时间、未读、标签、归属和必要状态，`subject/text/content/code` 固定为空。`isOfficial` 不由用户指定。`/email/list`、`/email/get`、`/email/latest`、增量、会话聚合均按当前权限返回 `protection`，不附完整包或真实主题；旧客户端只得占位，不允许旧客户端对 E 执行转发或内容导出。
- 邮箱所有者可用既有状态操作；只支持新建时间、文件夹、标记、允许展示的参与方等元数据查询。内容词查询不匹配 E，界面说明“未搜索加密邮件正文”。关键词建议、预览、管理列表、全盘导出、PAT、规则、Webhook、AI、Telegram、自动转发和通知均按类型过滤，不能以空主题当普通信重试。站内未读数与新邮件标记仍须更新。
- E 的密文只由专用接口在本人当前邮箱副本存在且获准时返回。密文置于独立私有 R2 绑定，随机不可变键；首版无绑定、要求自有存储但未获准或只配置 KV/S3 的租户不开放 E。不得静默跨存储区域。普通 A 的多后端支持不表示 E 已获同等支持。
- 移入回收站不缩减引用；恢复不创建新密文。永久删除只移除自己的副本与额度，另一方可读。最后一份引用删除后才清理对象和待办；处理同一事务内的历史证书保留需求。导出只允许本人的 OpenPGP 原始密文及必要公开证明，不能代用户解密。退订、转移与销号执行同一归属规则。

<a id="api"></a>

## 8. 接口与错误契约（T 本地已接入，E 未开放）

所有路径为对外地址。按 [Worker 入口](../mail-worker/src/index.js) 约定剥离 `/api`，在 [hono/webs.js](../mail-worker/src/hono/webs.js) 导入模块。复用 `userContext`、现有会话与再验证机制；不接受请求体中的 `userId` 作为身份。只允许明确授权的第一方用户会话。未启用的写功能在发放挑战、暂存对象之前拒绝。

复用 [result](../mail-worker/src/model/result.js) 和 [错误处理](../mail-worker/src/hono/hono.js)：成功 JSON 为 `{code:200,message:"success",data}`；失败 HTTP 状态与 `code` 一致，带稳定 `errorCode`；二进制成功除外。API 全部 `private, no-store`；地址、证书、挑战及幂等值不得出现在 URL 或日志。UTC 时间，数字 ID 必须为正安全整数，字段严格白名单，未知内容字段直接拒绝。表中 `accountId` 是本次操作方邮箱，匹配当前登录主体后方可用。

| 方法和路径 | 输入（JSON，另注除外） | 成功 `data` / 约束 |
| --- | --- | --- |
| `GET /api/my/transport-security` | 无 | §4 的单次观测 |
| `POST /api/sealed/capabilities` | `accountId` | `canEnroll, canSend, canRead, profile, maxCipherBytes, policyRevision`；不泄露其他账号能力 |
| `POST /api/sealed/keys/challenge` | `accountId, action, expectedEpoch, newFingerprint?` + 现有再验证凭据 | `challengeId, challengeB64, expiresAt`；5 分钟、一次、绑定操作和会话；首次 epoch=0 |
| `POST /api/sealed/keys/apply` | `accountId, action, expectedEpoch, challengeId, challengeB64, publicCertB64?, newProofB64?, oldProofB64?` | `mailboxRef, epoch, fingerprint, state`；`enroll/rotate/revoke` 按 §6.2 要求验证；撤销不要求遗失钥署名，须绑定独立强再验证 |
| `POST /api/sealed/keys/resolve` | `accountId, to`，仅一个明确地址 | `sender, recipient, policyRevision`；每方含 `canonicalAddress, mailboxRef, epoch, fingerprint, publicCertB64, validUntil`。不支持通配、批量、模糊查询；按主体限流 |
| `POST /api/sealed/prepare` | 下例，需 `Idempotency-Key` 头 | `operationId, state, expiresAt`；若同键已提交则返回原回执 |
| `PUT /api/sealed/payload` | 原始 `application/octet-stream`；头 `Idempotency-Key, X-Sealed-Operation` | `operationId, state:"staged", cipherBytes`；核对当前会话与意图；实际接收计数，超限中止。不得用 JSON Base64 传整个包 |
| `POST /api/sealed/commit` | `accountId, operationId` + 原幂等头 | `state:"committed", emailId, committedAt`；`emailId` 仅发件副本，不暴露对方内部 ID |
| `POST /api/sealed/status` | `accountId` + 原幂等头，允许首个响应丢失 | `operationId, state, expiresAt?, emailId?, committedAt?`；无结果不能推断从未发送 |
| `POST /api/sealed/cancel` | `accountId, operationId` + 原幂等头 | `state`；已提交返回原回执，不把撤销草稿当撤回已投递信 |
| `POST /api/sealed/info` | `accountId, emailId` | `profile, clientMessageId, from, to, senderCert, recipientCert, keyStates, cipherBytes, cipherSha256, committedAt`；只取该信绑定版本，证书含历史指纹及实例 |
| `POST /api/sealed/open` | `accountId, emailId` | 成功返回 `application/octet-stream` 密文，禁止跳转公共 URL；阅读和手动导出走同一归属检查 |

`prepare` 示例仅说明字段，尖括号是占位符。地址为保留示例域；正式值由本机关联的 `resolve` 与加密结果提供。`cipherSha256` 为二进制密文 SHA-256 的 64 字符小写十六进制；公钥、签名和挑战字段用标准 Base64，设解码上限，公钥证书建议不超过 128 KiB。

```json
{
  "accountId": 12,
  "profile": "epm-openpgp-pq-v1",
  "clientMessageId": "<UUID>",
  "senderRef": "<sender-mailbox-ref>",
  "senderEpoch": 3,
  "to": "recipient@example.test",
  "recipientRef": "<recipient-mailbox-ref>",
  "recipientEpoch": 7,
  "policyRevision": "<policy-snapshot-ref>",
  "cipherBytes": 32768,
  "cipherSha256": "<lowercase-hex-64>"
}
```

| HTTP | `errorCode`（拟新增） | 界面处理 |
| --- | --- | --- |
| 400 / 413 | `SEALED_INVALID` / `SEALED_TOO_LARGE` | 修改输入、减小附件；不上传普通接口 |
| 401 / 403 | 复用会话错误 / `SEALED_POLICY_DENIED` | 失效则锁定；提示需重新认证或站点未开放 |
| 404 | `SEALED_UNAVAILABLE` | 未授权、无此副本或对方不可用均不给额外身份信息 |
| 409 | `SEALED_KEY_CHANGED` / `SEALED_POLICY_CHANGED` | 旧操作失效；刷新策略、核对指纹并重新加密 |
| 409 / 410 | `SEALED_IDEMPOTENCY_CONFLICT` / `SEALED_EXPIRED` | 先查状态；不可用新密文覆盖旧意图 |
| 422 | `SEALED_PROFILE_UNSUPPORTED` / `SEALED_CERT_INVALID` | 拒绝未知套件、无效证书或持有证明；不降级 |
| 429 / 503 | `SEALED_RATE_LIMITED` / `SEALED_TEMPORARY` | 遵守 `Retry-After`，退避查询，保留原操作号 |

配额不足沿用既有额度错误。`KEY_NOT_LOCAL`、`PIN_REQUIRED`、`VERIFY_FAILED`、`UNLOCK_FAILED` 等是客户端状态，不将解密细节上报。错误正文、服务端异常日志和前端遥测不得回显地址、包数据、口令、签名或挑战。

<a id="data"></a>

## 9. 数据模型、迁移与旧版本兼容

**本地已有 A1 读端迁移，E 仍为逻辑契约。** 前两行是 `v3_33DB` 的附件结构，实际约束和兼容边界见 [A1 核验](epomail-pqc-attachments.md)。其余行不是已执行 DDL。`*_id` 沿用实体类型，外部公开 ID 用不可预测文本；`*_at` 一律 UTC，`epoch/revision/generation` 为单调递增整数。证书及小型公开元数据可进 D1；密文大对象不进 D1，单行上限为 2,000,000 字节。所有表需有边界检查、唯一约束和实际查询索引。不得把解密私钥或真实密钥材料写入迁移。

| 拟变更位置 | 必要字段、键与约束 | 生命周期 |
| --- | --- | --- |
| `MAIL_DB.attachments` | 加 `storage_format` 非空默认 `legacy`、可空 `object_ref`；受保护格式必须有映射。保持原 `key` 为逻辑键，物理键不对外返回 | 保留旧数据与邮件三重归属；按 `object_ref` 建索引 |
| `MAIL_DB.attachment_object` | `(object_ref,generation)` 主键，`user_id,account_id,backend,physical_key,format,kid,wrapped_dek,iv,plain_bytes,stored_bytes,state,created_at,cleanup_at`；物理键唯一；每引用至多一个活动代次 | 暂存、活动、被替代、待清理；按 `state,cleanup_at` 扫描，按 `kid,state` 统计 |
| `MAIL_DB.email` | `protection` 非空默认 `ordinary`；`sealed_id`、`sealed_role` 可空。E 固定 `sealed_v1`，`(sealed_id,sealed_role)` 在非空时唯一；角色 `sender/recipient` | 两条记录即两份引用；同库按 `sealed_id` 算有效引用，不依赖易漂移的独立计数 |
| `MAIL_DB.sealed_policy` / `sealed_mailbox` | 站点许可与版本；邮箱 `mailbox_ref` 主键，`user_id,account_id,epoch,enabled,policy_revision,closed_at`；一个在用账号归属只有一个当前实例 | 作为提交屏障；不复制登录秘密；转移、销号或冻结先关闭许可 |
| `MAIL_DB.sealed_certificate` | `(mailbox_ref,epoch)` 主键，`profile,fingerprint,public_cert,state,valid_from,valid_until,retired_at,revoked_at`；每实例最多一条 `active` | 公钥不可原地替换，不复用旧 epoch；退役后按历史验证需求保留 |
| `MAIL_DB.sealed_challenge` | `challenge_id` 主键，`mailbox_ref,action,expected_epoch,session_binding,challenge_digest,expected_fingerprint,expires_at,consumed_at`；不存会话令牌。挑战原字节由客户端随证明回传供比对 | 条件消费；过期或已消费按时清理，注册前可创建未启用邮箱实例 |
| `MAIL_DB.sealed_operation` | `operation_id` 主键；`sender_ref,recipient_ref,sender_epoch,recipient_epoch,policy_snapshot_ref,from_address,to_address,client_message_id,idem_digest,intent_digest,profile,cipher_bytes,cipher_sha256,object_key,state,quota_state,expires_at,committed_at`；唯一 `(sender_ref,idem_digest)` 和 `(sender_ref,client_message_id)` | 发布后为两份记录共享的不可变信封元数据，`sealed_id=operation_id`；`policy_snapshot_ref` 对应 API 的 `policyRevision`，同时保存三项期望许可版本以供提交校验。索引 `state,expires_at`、`quota_state,committed_at` |
| `MAIL_DB.sealed_cleanup` | `(operation_id,task_type)` 唯一，`lease_until,attempts,next_retry_at,last_error_code` | 同库登记待结算或对象清理，幂等确认；成功移除，不存原始异常 |
| `USER_DB` 现有额度与会话体系 | 以 `operation_id` 作幂等业务号，必须能区分预留、已结算、已释放。现有实现若不能表达，再新增唯一业务号的额度关联表 | 未完成必须可对账；双方邮箱存储额度按各自可见副本计一次，物理存储只计一个密文对象 |

- **身份与证明字段**：`enroll` 提交新证书及新钥证明，`rotate` 还要原活动钥证明，`revoke` 只停用当前活动版本。每次申请的原挑战字节必须在 `apply` 送回并比对摘要。注册后 `epoch` 只增不减，撤销后重注册取最新版本并递增，不能重置为 1。读取旧信使用绑定版本，不用当前活动证书替换。
- **策略与路由快照**：`policyRevision` 是本次站点与双方许可版本组成的服务端不透明快照标识，变更任一许可都会使旧标识失效。快照只用于并发检查，不赋予权限。`sealed_operation` 需另存投递时不可变的 `from_address, to_address`；地址与版本必须由服务端据邮箱实例复核，不从可变通讯录或后来重用的地址反推。
- **幂等期限**：已提交意图不因 15 分钟暂存超时被清除；无副本后删除对象及路由快照，仅保留最小的不可逆幂等摘要、终态和时间，拟留 7 天。过期/取消意图同样处理；墓碑可用独立表保存并在期限后物理删除。清理、恢复和法定保留冲突由隐私负责人开通前审定。客户端不得在重试窗口外自动重放。

### 9.1 数据库变更顺序

1. 已核对 [init.js](../mail-worker/src/init/init.js) 的原末项为 `v3_32DB`，A1 使用 `v3_33DB`；E 在 G-E0 签收后再取实际空闲版本，不预占编号。同步 Drizzle 实体、`intDB` 原生 `CREATE TABLE`、升级函数及 `dbInit.init` 调用顺序。复用 `addMissingColumns` 和 `PRAGMA table_info`；新表、索引可重入。
2. 先迁移后切流。隔离本地分别验证空库、升级前快照、部分完成的升级、重复两次及并发初始化；核对六个标准角色和管理员仅正确播种一次。单库走既有 fallback，双库明确 `getMailDb` / `getUserDb`，不能在错误库悄悄新建同名表。
3. 用受保护的 `POST /api/init`，凭据由授权环境以 `X-Init-Secret` 注入；URL 兼容入口仅限允许的隔离本地测试，不在命令、日志、仓库写真实秘密。先发布能读新版、禁止新写的兼容版本并验证旧 `enc:v1:`、旧附件与历史混合模式。
4. 读端覆盖全部实例后才开启 A 或 E 新写。迁移不得自动触发历史回填、替用户生成密钥或把普通邮件宣称为 E。禁止通过旧客户端修改 E 的内容字段。新格式首次落盘后，最低回退版本是支持相应格式读取的版本。

<a id="work"></a>

## 10. 研发 CHECKLIST · 13 张工单

**角色**：FE 客户端，BE Worker / 数据，SEC 密码工程与独立复核，QA 自动化与兼容性，OPS 发布运维，PM 产品及隐私协调。下列人日为原始估算。工单按交付物完成勾选，独立的线上签核看[门禁](#gates)，验收编号对照[用例](#tests)。

### 连接保护

- [x] **T1** · BE · 2–3 人日 · T01–T03。入口在重建请求前投影 `cf`，只读接口沿用会话鉴权，匿名计数及过期清理；不新增表或密码库。[实现](../mail-worker/src/service/transport-security-service.js) · [测试](../mail-worker/test/transport-security.spec.js)
- [ ] **T2** · FE + QA · 依赖 T1 · 2–3 人日 · T01–T04、U01。设置卡片、刷新与网络切换、六语言、实际边缘核对。[卡片](../mail-vue/src/views/setting/TransportSecurity.vue) · [浏览器回归](../tests/transport-browser-e2e.mjs)。T04 已有实证，仍缺人工无障碍签收。

### 普通附件

- [ ] **A1** · BE + OPS · 4–6 人日 · A01、A02、D01。[路径和预算](epomail-pqc-attachments.md) · [只读盘点](release/pqc-attachment-inventory.sql) · [读取测试](../mail-worker/test/attachment-protection.spec.js)。`v3_33DB`、密钥版本读取、旧版快照并发升级和本地恢复已验证。缺真实后端预算、获批恢复点、密钥托管与 OPS 签核。无新写或回填。
- [ ] **A2** · BE + FE · 依赖 A1 获批 · 6–9 人日 · A02–A05。接入上传、下载、内联、预览、存储转移及本地复制；受保护对象禁止直链。
- [ ] **A3** · BE + QA · 依赖 A2 · 4–6 人日 · A05–A07、D02。轮换、断点回填、删除、恢复演练及统计；工具默认只读。

### 站内加密信

- [ ] **E0** · SEC + FE · 5–8 人日 · E01、E02、P01。固定配置、独立互通、设备预算、供应链和备份恢复。[隔离核验](pqc-e0-validation-2027-01-01.md)：OpenPGP.js 6.4.0 / Bouncy Castle 1.87 及浏览器已实测；P01、Worker 接入和正式评审待补。**G-E0 阻断**；隔离成果不代签完整产品门禁。
- [ ] **E1** · BE · 依赖 E0 · 5–8 人日 · K01–K04、D01。迁移、目录、强再验证、注册/换钥/撤销、策略屏障、权限测试。
- [ ] **E2** · FE · 依赖 E0，联调依赖 E1 · 6–9 人日 · K01–K05、U01。专用 Web Worker、恢复文件、核对指纹、切换账号锁定、六语言。
- [ ] **E3** · BE · 依赖 E1 · 8–12 人日 · M01–M07、D02。私有对象、意图 API、原子双投递、额度预留、对账和清理。
- [ ] **E4** · FE · 依赖 E2，联调依赖 E3 · 7–10 人日 · M01–M04、R01–R04。独立写信、打包、确认、失败恢复、签名阅读和附件下载。
- [ ] **E5** · BE + FE · 依赖 E3 · 5–8 人日 · R02–R06、M06。列表、轮询、搜索、回收、导出、管理与外部处理隔离。
- [ ] **E6** · QA + SEC · 依赖 E4、E5 · 6–10 人日 · 全部 E/K/M/R、U01、P01。双端真栈、故障恢复、兼容矩阵、隐私复核、独立评审。

### 发布交接

- [ ] **G1** · OPS + PM · 各包独立签收 · 3–5 人日 · G01–G03。分包开关、恢复点、灰度指标、回退演练、客服指引与审批。

合计 **63–97 人日**（T 4–6、A 14–21、E 42–65、G 3–5），为工作量而非日历承诺。可由两名工程师并行、QA 与 SEC 按门禁介入；不含外部独立审查排期、无法使用的库需要等待上游、历史全库迁移运行时及公测既有阻断修复。排期在 E0 和 A1 实测后更新，不将未签核试点列作上线日期。

<a id="local"></a>

### 10.1 本地执行 CHECKLIST · 不替代外部签收

按实际环境逐项核验；本地脚本只使用一次性数据。勾选表示右侧描述的范围验证过，不表示整个上级用例通过。

- [x] **L-T1** · T01/T03：[Worker](../mail-worker/test/transport-security.spec.js) 在原始请求分类，未知不误报、样本按 UTC 计数并过期清理。
- [x] **L-T2** · T02/U01：[连接卡片](../tests/transport-browser-e2e.mjs) 真实本地登录返回未知；受控切网、六语言 × 3 宽度 × 2 主题检查。
- [x] **L-T3** · T02/U01：键盘刷新保留焦点，等待中不重复请求；拒绝无效日期，离页清空、返回重查、折叠不查。
- [x] **L-A1** · A01/A02：[只读盘点](release/pqc-attachment-inventory.sql) 区分逻辑引用与物理代次，显示异常归属、共享、大小及后端缺口，不输出原始标识。
- [x] **L-A2** · A02/A04：[读取测试](../mail-worker/test/attachment-protection.spec.js) 核对本地 KV/R2 与 S3/BYO SDK 隔离替身的空文件、1 MiB 和拒绝路径；拒绝复用其他用途密钥。
- [x] **L-D1** · D01：单库、双库并发冷启动及重复初始化；六角色、唯一管理员及邮箱、无重复授权，附件表仅入邮件库。
- [x] **L-D2** · D01/D02：[历史版本恢复](../tests/pqc-upgrade.mjs) 从 A1 前代码新建隔离快照，复制后完整及部分升级，旧链接和字节保持可读。
- [x] **L-D3** · A04/D02：复制带合成受保护附件的数据库与对象，缺对应密钥版本时拒绝，补齐后重启回读一致；不使用生产恢复点。
- [x] **L-E0** · E0：[清点本机依赖与工具](epomail-pqc-interop.md)。退出 `2` 表示清点完成、互通仍阻断；不是 E01/E02/P01。
- [x] **L-E1** · E0：真实 workerd 验证 v6 30/35 证书与完整复合挑战签名，拒绝错误挑战和指纹；只处理公钥材料，无产品 API。[证据](validation/pqc-e0-workerd-final-2027-01-02.json)
- [x] **L-E2** · P01 桌面部分：Chromium 专用 Web Worker，320 KiB 与接近 8 MiB 包各 30 次；另记 4 倍 CPU 限速结果。物理手机和 Worker 堆峰值未测，不签 P01。[证据](pqc-beta-validation-2027-01-02.md)

**各包下一项外部证据**：QA 取得受保护 Staging 的协商组、UTC 时间与真实设备读屏记录；OPS 核对历史恢复点、实际各后端预算、密钥托管和最低读端制品；SEC/FE 提供获准的两套独立实现及恢复、互通、资源实测。三条线分别签收。

**容量测算**：稳态物理占用 ≈ 每日成功 E 数 × 平均密文字节 × 留存天数 + 未到期暂存 + A 迁移双份窗口；两份邮箱记录不等于两份密文。示例：日均 1,000 封、平均 256 KiB、保留 30 天，约 7.32 GiB 密文，不含对象操作、D1、备份与暂存。OPS 用真实分位数和当地价格核算，另计上传/读取/清理次数及客户端下载带宽，不用示例数据申请配额。

<a id="gates"></a>

### 10.2 交付节点与阻断条件

- [ ] **G-T**：T1、T2 和真实边缘核对通过才可发布只读卡片与聚合指标；否则隐藏或显示未知，不影响收发。
- [ ] **G-A**：A1–A3 通过、目标后端在覆盖清单内才可开该后端新写；历史回填另批。未签收则只保留读兼容。
- [ ] **G-E0**：E0 通过、库、授权、恢复与设备矩阵可复核才可开始产品集成；否则只保留隔离成果，不接真实邮箱。
- [ ] **G-E**：E1–E6、恢复和独立复核通过，政策获签才可做受邀配对试点；暂停新建时仍需保留读、导出、查状态和撤销。
- [ ] **G-P**：G1 和现行候选发布门禁另行通过才可按获批范围扩大；不得绕过公测 NO-GO 或生产审批。

<a id="tests"></a>

## 11. 验收、自动化与复现实验

本表各项须按实际结果签收。T01、T03 见 [Worker 用例](../mail-worker/test/transport-security.spec.js)；T02 和 U01 的部分证据见[隔离浏览器用例](../tests/transport-browser-e2e.mjs)。本地真实会话和 API 只产生 `unknown`；混合、传统、响应矛盾和中途失联由受控夹具验证，不能代替 T04。E0 的标准库、恢复和互通实绩见附页，不折算为完整 E01/E02/P01 签收。E1–E6 获准后再接入 `sealed-directory.spec.js`、`sealed-delivery.spec.js`、`sealed-lifecycle.spec.js`、`tests/sealed-client.test.mjs`、`tests/sealed-fullstack.mjs`、`tests/sealed-browser-e2e.mjs` 和[质量门禁](../.github/workflows/quality-gates.yml)。

**连接保护**

- [x] **T01** 模拟平台上下文分别给 TLS 1.3 混合、传统、缺值、`UNK`、`NONE`、未知组 → 状态逐一正确，缺值不误报；客户端同名头不影响结果。
- [x] **T02** 两次请求切换协商组，刷新、离线、重连 → 不显示上次绿色结果；卡片只描述本次到边缘。
- [x] **T03** 已知与未知样本、零分母、跨 UTC 日期 → 聚合公式、过期清理正确，无身份字段。
- [x] **T04** 授权 Staging 的实际浏览器连接 → [同请求的协商组与时间对照](validation/pqc-live-browser-2027-01-01.json)，真实 `X25519MLKEM768`，界面时间与响应完全相同；未以模拟替代。

**普通附件**

- [ ] **A01** 模式 0/1/2 × 有归属/无归属 × 新旧附件 → 符合 §5；切换模式不破坏已保护附件，不改变旧路由权限。
- [ ] **A02** KV、私有 R2、S3 兼容存储各测空文件、上限、超限、同名和多语言文件名 → 回读字节一致，受保护对象无可读正文和原始对象头；超限无悬挂记录。
- [ ] **A03** 站内跨邮箱、内嵌图、普通外发替身、BYO 存储迁移 → 目标可读且归属正确，源删除后另一合法副本可用，直链不暴露明文。
- [ ] **A04** 缺旧钥、未知版本、对象不完整、认证失败、错误归属 → 不返回明文/部分内容，不以旧路径重试，可靠收件无假成功。
- [ ] **A05** 轮换中断、回填重复执行、并发移动与删除 → 旧代次可恢复、条件更新不复活已删数据、额度合计正确。
- [ ] **A06** 暂存成功但数据库失败、清理任务重复消费 → 无悬挂可下载对象；无引用才清理，重复操作结果一致。
- [ ] **A07** 恢复点重建与旧密钥退役演练 → 恢复样本可读，存在依赖时阻止退役。

**协议互通**

- [x] **E01** 官方样例及两套独立实现 A→B、B→A → 双方可读，复合验签、指纹和内层字节一致，错误包无成功标识。[本轮完整证据](pqc-beta-validation-2027-01-02.md)：RFC 样例、独立双向互通、错误拒绝及 Worker 公开验签通过；本项不代替 P01 或 G-E0。
- [ ] **E02** 客户端缺标准库、旧配置或只有传统组件 → 发送关闭，不出现兼容降级、服务端代解密或伪成功。

**密钥生命周期**

- [ ] **K01** 首次启用，中途取消备份，重新导入后发布 → 未完成不能激活；备份成功后只上传公钥与证明。
- [ ] **K02** 两个页面同时发布同一 epoch；重用或过期挑战 → 仅一次生效，目录最多一条活动版本。
- [ ] **K03** 更换设备、密码重置、导入错误文件、无恢复文件 → 密码重置不能读旧信；正确文件恢复成功；错误不污染当前身份。
- [ ] **K04** 换钥、撤销、过期、地址转让、目录停用 → 新发阻断直到重新核对；退休钥历史可验；撤销按 §6.2；新用户不能继承旧信。
- [ ] **K05** 账号/标签切换、会话撤销、空闲超时、清浏览器存储 → 不跨账号复用解锁状态；旧 Blob URL 不可继续用；清除后重新核对。

**投递与对账**

- [ ] **M01** 双端发送带 3 个附件的 UTF-8 信；双方读取 → 一次提交、两份邮箱引用、一个密文对象；主题/正文/附件一致，双方验签通过。
- [ ] **M02** 外域、混合、无钥、别名、多个收件人、Cc/Bcc、试点外 → 整封拒绝；普通发信及所有供应商调用计数为 0。
- [ ] **M03** `prepare` 后换钥、冻结、撤销或切到模式 1 → 未发布，提示重查；预留可释放，不能继续旧提交。
- [ ] **M04** 双击、并发重试、上传及提交响应分别丢失 → `status` 收敛到相同结果；重复投递、重复计费、重复通知均为 0。
- [ ] **M05** 对象写成后超时，提交时任一数据库语句失败 → 收发两侧均不可见或均已提交；不出现单侧半封信。
- [ ] **M06** 过期与发布竞争、额度结算失败、归档恢复重跑 → 单一终态，无错误回收或外发；对账后预留与实际用量相符。
- [ ] **M07** 恰好 8 MiB、超限、错误摘要和未知套件 → 上限内的有效包按策略接收，超限或不一致拒绝且无残留。

**读取与隔离**

- [ ] **R01** 未核对指纹、内层地址不符、签名不通过或密文截断 → 不展示可读内容、附件、可信状态或局部结果。
- [ ] **R02** 列表命中、详情直达、增量轮询、切文件夹、搜索及建议 → 一致占位，计数正确，明文不进入公共 store、索引和搜索建议。
- [ ] **R03** 编写、放弃、发送、阅读、回复及切换至普通写信 → IndexedDB、持久化 store、Service Worker 缓存及请求捕获中无 E 明文；普通编辑器为空。
- [ ] **R04** 真实浏览器下载附件、身份切换、远程图片及富文本输入 → 仅本地明确下载，不执行主动内容；不自动联网、不暴露文件名到服务端。
- [ ] **R05** 管理列表、规则、AI、翻译、外部通知、转发、PAT、批量导出 → 只产生允许的站内状态；外部请求和可读内容均为 0。
- [ ] **R06** 双方分别回收、恢复、永久删除、账号注销和重复清理 → 一方删除另一方可读；最后引用消失后对象与各代次清理完成。

**迁移与兼容**

- [x] **D01** 单库、双库、空库、历史快照、部分升级、重复初始化 → 列和索引一致，六角色与管理员正确，无重复种子或误入用户库。[A1 本地双版本实测](../tests/pqc-upgrade.mjs)：旧版 `f12e2a9` 生成的 D1/KV 快照、两种单列中断、并发及重放均通过。只签收 A1 的本地迁移，不替代 OPS 对真实备份的 G02 签收；E 引入新表时须重验。
- [ ] **D02** 升级前旧信、迁移期间新信、回退兼容版本和备份恢复 → 所有应可读对象均能读取；既有配额、文件夹及撤销语义不变。[本地回退](epomail-pqc-attachments.md) 已核对 `391eed2` 读取新旧附件；未完成迁移期间新信及跨版本配额、文件夹、撤销验证。

**体验与资源预算**

- [ ] **U01** 六语言、桌面和移动、深浅色、键盘及读屏流程 → 无缺键、硬编码、指纹截断、误导文案和不可达控件。
- [ ] **P01** 目标低配移动设备及桌面，典型信和最大包各至少 30 次 → 记录 P50/P95、内存峰值和模块体积；达到下方预算或收缩试点范围。

**发布与恢复**

- [ ] **G01** 分开关闭 T、A、E 新写，观察已提交、暂存和旧客户端 → 开关互不影响，旧信可读，暂停发信不触发降级或重复发送。
- [ ] **G02** 恢复备份和最低兼容制品，在隔离端导入恢复文件 → 指定恢复点可读、双库和对象引用对齐、孤儿任务可收敛。
- [ ] **G03** 检查日志、跟踪、告警、测试目录和临时账号 → 无隐私数据，全部测试 D1/KV/对象、目录与浏览器上下文清理完成。

### 11.1 验收预算与证据

- **P01 建议预算**：典型信 64 KiB 文本 + 256 KiB 附件；已加载模块、已解锁、不含网络时，单次加密或解密并验签 P95 桌面 ≤1.5 秒、低配移动 ≤4 秒，最大包移动 ≤12 秒。记录冷加载、独立备份解锁耗时和内存；最大包不得崩溃或无响应。普通收件箱不预加载 PQC 包；基线对比首屏 JS 增量 ≤20 KiB gzip，普通邮箱 P95 延迟回归 ≤10%。
- **服务端**：在同一 Worker 限额、相同配置及并发下比对开关前后。逐后端测量 A 最大附件的缓冲峰值和 E 上传限额。不得超出运行时 CPU/内存/请求限制；未覆盖设备和存储后端保持关闭，不能报全量通过。
- **数据证据**：仅用动态合成的无敏感标记邮件，在隔离环境对比请求、D1、对象内容、浏览器持久化及日志，只报告匹配位置与计数，不保留原始载荷。每项记录提交 SHA、运行环境、用例 ID、期望/实得、脱敏证据、清理结果与复核人。缺证据标未执行。
- **测试隔离**：独立本地 Worker / D1 / KV / 私有对象、临时浏览器账户；对外邮件、AI 与通知统一接本地替身，默认禁止外网。`finally` 清理临时账号、令牌、对象、挑战、消息、队列、浏览器存储及测试目录；失败分支同样执行并验证零残留。不得清空日常开发的 `.wrangler/state`。

### 11.2 开发完成后的最小回归命令

从依赖已按锁文件安装的隔离 checkout 根目录执行。[E0 探针](../scripts/pqc-interop-check.mjs)单独运行，退出 `2` 表示已完成清点但仍阻断，`1` 表示清点失败；不将 `2` 转换为互通验收通过。下方 `--test` 检查的是探针行为。Wrangler 的正式配置已有构建钩子，执行时会重建登录页和 Vue；选择全新输出目录，禁止换成实际部署命令。

```sh
node scripts/i18n-symmetry.mjs
node scripts/i18n-audit.mjs
node scripts/i18n-hardcoded.mjs
node scripts/i18n-auth-locale.mjs
pnpm --dir temp_login_ui run typecheck
pnpm --dir temp_login_ui test
pnpm --dir temp_login_ui run build
pnpm --dir mail-vue run build
pnpm --dir mail-worker test
pnpm --dir mail-worker exec wrangler deploy --dry-run --outdir "$(mktemp -d)"
node --test --test-concurrency=1 tests/*.test.mjs tests/helpers/*.test.mjs tests/test-i18n-gates.mjs
node tests/fullstack-smoke.mjs
node tests/privacy-fullstack.mjs
node tests/fullstack-browser-e2e.mjs
node tests/transport-browser-e2e.mjs
```

快速复核本轮增量（须已有登录页和 Vue 产物）：

```sh
node --test tests/pqc-checklist.test.mjs tests/pqc-attachment-inventory.test.mjs tests/pqc-interop.test.mjs
pnpm --dir mail-worker test test/transport-security.spec.js test/attachment-protection.spec.js test/beta-migrations.spec.js test/init-visitor-security.spec.js
node tests/transport-browser-e2e.mjs
```

[清单检查](../tests/pqc-checklist.test.mjs) 核对工单、用例、门禁编号、各区勾选数、仓库链接及依赖顺序。它不判断证据真伪，不会替任何人签收。旧版快照与最低读端演练须另备可信的本地产物，见 [A1 复现命令](epomail-pqc-attachments.md)；不使用日常开发库。

重点复用 [站内投递](../mail-worker/test/mail-local-delivery.spec.js)、[列表](../mail-worker/test/mailbox-read.spec.js)、[生命周期](../mail-worker/test/mail-lifecycle.spec.js)、[额度](../mail-worker/test/mail-quota-consistency.spec.js)、[可靠收信](../mail-worker/test/mail-reliability.spec.js)、[迁移](../mail-worker/test/beta-migrations.spec.js)、[隔离运行器](../tests/helpers/local-stack.mjs)。授权 Staging 的真实握手、真实后端和移动浏览器测试另列，不能用本地模拟抵消。若出现既存失败，应记录基线与差异，不把失败计入通过。

<a id="release"></a>

## 12. 放量、暂停与回滚

### 12.1 开关与首发顺序

下表仅 `TRANSPORT_INFO_ENABLED` 已接入，默认关闭。A1 仅提供读取；A 的两个写入开关以及 E 的两个开关是后续交付契约，当前配置它们不会启用相应功能。

| 开关 | 默认 | 关闭时语义 |
| --- | --- | --- |
| `TRANSPORT_INFO_ENABLED` | `false` | 隐藏卡片，停止新增分桶，不影响 TLS 本身 |
| `ATTACHMENT_ENCRYPT_WRITE` | `false` | 未启用的站点沿原政策；已经要求保护的站点暂停相关写入，不能因关开关回退明文。读兼容常开 |
| `ATTACHMENT_BACKFILL_ENABLED` | `false` | 暂停下一批，不删旧代次，保持检查点 |
| `SEALED_ENROLL_ENABLED` | `false` | 不新增或轮换证书；保留紧急撤销、恢复说明及本人导出 |
| `SEALED_SEND_ENABLED` | `false` | 禁止新建、上传及未完成提交；仍可查状态、取消、读旧信、删除及对账 |

每项另受服务端白名单、站点政策及实际依赖约束。缺配置按关闭处理；已经受保护的内容按数据版本读，不由写入开关决定。新增秘密仅在 `.dev.vars.example` 列占位，开发用忽略的 `.dev.vars`，生产由获授权人员经 Secret 管理注入；任何 Git 跟踪的 `.toml`、CI 输出及文档不得含真值。

1. **本地**：兼容读端、空库与升级验证、单元及双端 E2E、故障模拟、浏览器矩阵、三种存储模式和回退演练完成。对照 [公测运维与验收](public-beta-release-operations.md)。
2. **受保护 Staging**：独立资源与批准的测试账号；先迁移，部署新读端，开 T，分后端开 A，最后仅给配对测试邮箱开放 E。核对连接、恢复文件、旧客户端、引用计费和撤销。所有云端操作须另获授权。
3. **试点**：建议内部配对邮箱至少观察 48 小时且完成 100 次受控往返；再由明确同意的用户组成小范围配对群，观察至少 7 天。样本不足延长观察，不以时间自动晋级。升级需要 PM、SEC、QA、OPS 分别签收。
4. **扩大**：按邮箱实例而非随机逐次请求放量，保持双方可读和策略稳定。执行现有同 SHA 构建、归档、受保护环境验证与审批流程，参照[制品审批](release/PUBLIC-BETA-PROMOTION.md)及[公测证据](release/PUBLIC-BETA-EXECUTION-PLAN.md)。

### 12.2 指标、停止条件与处置

| 指标或事件 | 建议阈值 | 动作与负责人 |
| --- | --- | --- |
| E 明文流入服务端、误外发、错投、静默降级、跨归属读、假验签、已提交数据丢失 | 任一确认事件 | SEC / OPS 立即停相关新写，隔离受影响路径，保全最小脱敏证据，按事件流程处理 |
| 受保护附件验证失败、历史信回退后不可读、重复扣费或投递 | 任一可复现事件 | 暂停对应写入、回填或扩量，冻结旧密钥退役，核对对象与账本 |
| 合规有效的提交失败 | 15 分钟 ≥100 次且非用户错误失败率 >1%，或连续 3 次内部失败 | BE / OPS 暂停扩量，按意图状态分组对账；小流量时逐项复核 |
| 待结算、待清理积压 | 预留 >1 小时或对象任务 >24 小时 | OPS 告警，人工核对引用和任务租约后定向重试，不盲删 |
| T 未知率 | 与相同范围前一日相比增加 ≥10 个百分点且有足够样本 | 检查平台字段和请求上下文，只降级为未知，不据此停发 |

**回退操作**：停止新意图/写入和回填 → 以业务号核对已有提交、冻结有争议对象 → 切回最后一个能读当前格式的 Worker 与前端制品 → 验证旧格式、A 受保护附件、E 双方读取和恢复文件 → 分批恢复。若没有兼容制品，保持只读并前向修复。回退不删列、不删除活动密钥、不把数据批量解密、不重放外发队列。若读端本身存在错误归属，优先隔离该读路径，不能以保可用为由继续暴露数据。

<a id="signoff"></a>

### 12.3 交付签收单

- [ ] PM：确认“仅站内一对一、需要带外核对、没有服务器找回私钥、草稿不自动保存、元数据仍可见”的产品说明及客服口径；确定首批受邀账号政策。
- [ ] SEC：签署 E0 互通报告、客户端交付完整性、私钥恢复演练和停用机制；确认 T/A/E 的宣传边界及第三方依赖许可。
- [ ] BE / OPS：确认单/双库迁移、恢复点、密钥版本标识、私有 R2 区域和额度、各后端大小预算、清理对账、最低兼容制品均可查。
- [ ] FE / QA：提供用例 ID 对应的六语言、无障碍、真实设备、双端收发和锁定证据，标明未覆盖项并保持相应开关关闭。
- [ ] 隐私负责人：核准公钥目录、通信元数据、备份与幂等墓碑的保留和删除窗口，处理需全文审查的站点、销号、数据导出和投诉流程。变更生产告知另行审阅，不以本企划代替政策。
- [ ] 发布负责人：记录完整提交 SHA、制品摘要、版本、开关范围、实测指标、审批人与回退目标。日常流水进入 `CHECKLIST.log`，专项独立审查进入 `REPORTS.md`，不修改 `AGENTS.md`。

### 12.4 首版后的独立议题

只有在 E 试点稳定后才评估：逐设备独立密钥、可验证目录与密钥透明度、加密草稿与本地搜索、更多收件人及 Bcc 隐私、外部 OpenPGP/MIME 互通、兼容的后量子 Passkey。每项需重新评估身份绑定、撤销、元数据泄露、兼容客户端和服务端审查政策。尤其不能把当前的双收件本地容器直接标成可对外互通的加密邮件产品。

<a id="references"></a>

## 13. 规范与开发参考

下列链接用于确定职责和互操作要求；厂商支持表会变化，开工与放量时按所用版本重新核实。单个标准发布不等于某个浏览器、库或部署已经实现。

- NIST：[FIPS 203，ML-KEM](https://csrc.nist.gov/pubs/fips/203/final) · [FIPS 204，ML-DSA](https://csrc.nist.gov/pubs/fips/204/final)。
- IETF：[RFC 9580，OpenPGP](https://www.rfc-editor.org/rfc/rfc9580.html) · [RFC 9980，Post-Quantum Cryptography in OpenPGP](https://www.rfc-editor.org/rfc/rfc9980.html)（表 1、表 2、§7、附录 A）· [RFC 5322，消息格式](https://www.rfc-editor.org/rfc/rfc5322.html) · [RFC 2045，MIME](https://www.rfc-editor.org/rfc/rfc2045.html) · [RFC 3156，外部 OpenPGP/MIME](https://www.rfc-editor.org/rfc/rfc3156.html)。
- Cloudflare：[产品支持边界](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/) · [Worker 实际协商组](https://developers.cloudflare.com/workers/runtime-apis/request/#incomingrequestcfproperties) · [连接状态示例](https://developers.cloudflare.com/workers/examples/post-quantum-tls-notice/) · [请求日志字段](https://developers.cloudflare.com/logs/logpush/logpush-job/datasets/zone/http_requests/#clienttlskeyexchangegroup)。
- 平台约束：[D1 数据保护](https://developers.cloudflare.com/d1/reference/data-security/) · [R2 数据保护](https://developers.cloudflare.com/r2/reference/data-security/) · [D1 限额](https://developers.cloudflare.com/d1/platform/limits/) · [D1 批次语义](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)。
