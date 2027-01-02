# E0 标准库、恢复、独立互通与浏览器实证

2027-01-01。执行记录与完整提交见 [CHECKLIST](../CHECKLIST.log)。这是 `epm-openpgp-pq-v1` 的隔离可行性成果；未接入真实邮箱、公钥目录、密钥注册或加密信投递。**G-E0 / G-E 保持关闭**，不能把这里的 PASS 解释为端到端邮件已上线。

## 已完成的实际实现

- [固定配置适配器](../scripts/lib/pqc-profile.mjs)：使用完整 OpenPGP.js **6.4.0**，根项目精确版本与锁文件固定，仅为开发依赖；生产 Worker、主站和登录应用不导入它。不是裸算法或自定义协议。
- v6 主钥 `ML-DSA-65 + Ed25519`（30）、一个 v6 `ML-KEM-768 + X25519`（35）加密子钥；库验证主钥、自签名、子钥绑定、用途、有效期及撤销。
- 实际消息为两个 v6 PKESK 与一个 v2 SEIPD，AES-256-GCM、二进制签名和 literal、无压缩、无外层文件名。双方必须在已验证的直接自签名中声明适用套件；不满足时拒绝，不另选传统算法。
- 每个私钥包实际使用 Argon2id S2K 和 AEAD。先导出保护备份，再在新适配器中重导入，核对完整指纹后使用。内存句柄不可跨适配器复用，锁定后不能签名或解密。终止浏览器 Web Worker；不声称 JavaScript 的垃圾回收能保证物理内存清零。
- 私钥不写数据库、KV、日志或前端持久化。本轮参考端的临时文件仅包含随机合成测试材料，`finally` 物理删除整个专用目录并复查。

## 真实验证矩阵

| 检查 | 实绩 | 适用边界 |
| --- | --- | --- |
| Node 固定配置回归 | 12/12，无跳过 | 备份、重导入、双方同密文解密、挑战签名、指纹/错误口令/损坏截断/附加包/传统钥/撤销过期/未签名/压缩/锁定/长度边界拒绝 |
| RFC 9980 A.3.2 / A.3.4 | 官方公钥指纹及 v6 算法 30 分离签名通过 | [公开样例](../tests/fixtures/pqc/rfc9980-a3-public.json)仅含公开证书、签名和 `Testing\n`；不含私钥或会话密钥。RFC 样例的 AEAD 偏好不同，未因此放宽产品 GCM 配置 |
| 独立 OpenPGP.js → Bouncy Castle | 128 KiB，双方身份恢复后均解密、复合验签及逐字节一致 | 完整独立 OpenPGP 实现，非同引擎两个进程 |
| 独立 Bouncy Castle → OpenPGP.js | 128 KiB，双方身份恢复后均解密、复合验签及逐字节一致 | Bouncy Castle 独立生成 30/35 证书；JS 固定配置检查其证书和消息 |
| Chromium 专用 Web Worker | 保护备份生成/恢复、Node ↔ 浏览器 4 KiB / 128 KiB、挑战验签及锁定通过 | 相同 OpenPGP.js 的跨运行时实测，另行标注，不充当独立引擎 |
| Worker 产品公钥验证 | 未接入 | 需 G-E0 后再完成 E1 的认证、挑战与状态机 |
| 低配移动真机、最大包 ≥30 次、独立评审 | 未执行 | P01 与正式供应链/许可审查不由本地 Chromium 代签 |

证据：[独立互通 JSON](validation/pqc-e0-independent-2027-01-01.json)、[浏览器 JSON](validation/pqc-e0-browser-2027-01-01.json)。本轮失败的本地测试和发布验收轮次在报告保留，不删除失败后只留下 PASS。

## 依赖与资源边界

OpenPGP.js 6.4.0 来自 npm，锁文件包含发布完整性，许可为 LGPL-3.0+。Bouncy Castle 1.87 来自 Maven Central 官方坐标 `org.bouncycastle`，许可为 MIT 风格的 Bouncy Castle License。三份二进制 JAR 的 SHA-256 固定在 [参考端依赖清单](../scripts/lib/pqc-reference.mjs)；不提交二进制、不从滚动分支构建、不下载未知程序。正式产品分发的许可、维护与供应链批准仍待独立评审。

主适配器本轮恢复预算为 Argon2id `passes=3, parallelism=1, memoryExponent=16`（64 MiB），不是批准的手机配置。证书、备份、消息分别限定 64 KiB、128 KiB、8 MiB；这些是拒绝上限，不是生产容量结论。参考端备份使用其标准库默认参数，双向恢复由库处理，不自行更改密码格式。

## 可复现入口

```powershell
pnpm install --frozen-lockfile
pnpm run test:pqc
pnpm run test:pqc:browser
node scripts/pqc-reference-setup.mjs C:\absolute\outside-checkout\pqc-reference --download
node tests/pqc-profile-reference.mjs C:\absolute\outside-checkout\pqc-reference
```

参考端需要现有 Java 21 JDK。下载步骤显式执行，互通测试本身离线。Windows 的 GNU tar / Bash 相关原有测试需使用 Git for Windows 工具路径；浏览器可通过 `EPOMAIL_CHROMIUM_PATH` 指定独立测试 Chromium，不使用用户的浏览器配置。CI 将 Node、独立参考端和浏览器验证纳入 Quality Gates，并单独归档 E0 结果。

## 发布推进与仍未完成的产品工作

上一候选 `3b0d3518606b69228f51675d6c21457b916109ab` 的三项 push CI 已成功，正式候选归档 SHA-256 为 `11b37fa9cc99c6fca82f9388fad1704f6905272d94744d184391b9cbf801f8c7`。已将原始 CI 制品部署隔离 Staging，核对运行时 SHA、100% 活动 Version / Deployment、真实 HTTPS 登录、站内去重投递、附件摘要、维护任务及清理。后续候选按最终记录回读，不把旧候选证据移植为新版本 PASS。

新增可复用的 [真实 Staging 验收](../tests/staging-live-acceptance.mjs) 和 [浏览器连接验收](../tests/staging-transport-browser.mjs)。凭据通过 `EPOMAIL_STAGING_CREDENTIAL_DIR` 指向仓库外受限目录；结果路径分别用 `EPOMAIL_STAGING_REPORT`、`EPOMAIL_STAGING_BROWSER_REPORT` 指定。参数是完整源码 SHA、Version ID，以及 API 脚本所需 Deployment ID。脚本先核对活动版本和真实 D1/KV 绑定，再操作专用 Staging。永久删除通过应用生命周期和真实删除 outbox，包含通过 `mail_local_delivery` 关联的收件副本；不会直接删除一个仍有引用的 KV 对象来强行通过测试。

初始化是运维迁移，单独记录时长和 120 秒请求预算；普通用户 API 保留 30 秒网络请求截止，不把迁移时长算成用户 API 性能达标。初始化和实际 Cron 的首次失败均记录；迁移完成后的真实 Cron 及功能重跑另存证据。

Staging 的版本预览域名原为开启，可能未覆盖主域名的 Access 策略。本轮实际关闭并回读 `previews_enabled=false`，在生产/预发布配置显式写入 `preview_urls=false`；Staging 配置检查拒绝缺省、true 或字符串 false。未修改 Access 原有应用或用户策略。

仍需完成 A2/A3 的普通附件全生命周期、E1–E6 的端到端产品、真实外部 MX/发信/回执、历史凭据账户侧处置、真机预算、恢复演练及人工签收。用户明确授权后，已将同 SHA CI 原始制品实际部署生产；具体版本、双域验收、503/供应商 401 与回退点见[最终交付记录](../REPORTS.md#pqc-production-delivery-20270101)。公开公测放量仍受相应门禁阻断，不能将维护部署记为完整 E 产品签收。
