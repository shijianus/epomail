# Free 套餐：503 根因、SQLite 运行方式与 PQC 云端验证

本轮在原 Cloudflare Free 账户、独立临时 Worker / D1 / KV 完成实测；不升级套餐、不降低默认 210,000 次密码契约，不合并 `release/free`，不替换现有生产和 Staging。**已验证可行的免费计算运行方式；完整 PQC 加密邮箱公测仍未放行。**

## 先取得的真实失败证据

- [原有密码实现 60 次](validation/free-cloud-password-verified-plan-2027-01-02.json)：55 次正确、1 次部署传播期 404、4 次 503。最后四次均关联 Cloudflare `outcome=exceededCpu`；CPU 53 / 20 / 10 / 10 ms。由此确认这些 503 是 CPU 终止；不追溯冒称历史所有 503 均已证明同因。
- 同一批普通成功请求 CPU P95 215 ms、最大 220 ms，短时获得 HTTP 200 不代表符合普通 Worker Free 的 10 ms 预算。
- [原生同步接口](validation/free-cloud-native-sync-2027-01-02.json)：210,000 次仍触发 `NotSupportedError`；三次均为 `NATIVE_ITERATION_LIMIT`。旧异步接口失败结论不变，没有把此探针合为产品密码实现。
- [原布局的真实邮箱 API](validation/free-cloud-mailbox-2027-01-02.json)：37/37 正确、日志齐全，但 CPU P95 173 ms、最大 467 ms，不能靠一次成功签收免费资源。
- [普通 Worker 上的 PQC](validation/pqc-free-cloud-verified-plan-2027-01-02.json)：60 个正反例判断正确，56 份执行日志；CPU P95 50 ms、最大 73 ms。日志缺失明确阻断，不用平均值或隔离成功代替放行。

## 已实现的免费运行方式

[独立入口](../mail-worker/src/free-runtime.js) 把原有应用 API 放到 **Free 已支持的 SQLite Durable Object**，普通 Worker 负责静态资源和内部转发。使用同一份应用、会话、权限、密码实现和 D1/KV；没有拆分或改写密码算法，也没有把私钥交给服务器。

- 固定 `mail-api-v1` 对象，避免由请求者制造无限对象；对象中不持久化密码、会话、邮件或派生状态。
- 普通 Worker 仍按 10 ms 预算验收；SQLite 对象按官方默认 30,000 ms 预算单独验收。日志必须同时证明 `stateless`、`durableObject` 及预期对象类，不能把对象 CPU 隐藏成“零 CPU”。
- `/api/my/transport-security` 留在原始边缘请求上观测 TLS，避免把内部转发的连接误报为用户连接。静态资源和源码身份查询也保留原路径。
- 绑定缺失时明确 503，不退回已超预算的普通执行路径。Cron 通过内部绑定转交原调度；本轮未新增云端 Cron。
- [独立配置](../mail-worker/wrangler-free.toml) 使用候选名称及 D1/KV 占位符，没有生产绑定和明文凭据；它不是已经发布的生产配置。

官方依据：[Free 可使用 SQLite Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)、[对象 CPU 与资源限制](https://developers.cloudflare.com/durable-objects/platform/limits/)、[普通 Worker 限制](https://developers.cloudflare.com/workers/platform/limits/)。具体云端是否可用仍以本轮执行日志为准。

## 云端验证与证据

| 项目 | 结果 | 范围 |
| --- | --- | --- |
| SQLite 早期密码探针 | 60/60 内容正确、无 503；部分 trace 缺失，不作为最终资源签收 | [原始探针](validation/free-durable-password-probe-2027-01-02.json) |
| 最终独立密码探针 | 30/30，双层日志齐全；边缘最大 1 ms，对象 P95 131 ms、最大 164 ms | [最终密码](validation/free-durable-password-acceptance-2027-01-02.json) |
| 完整候选 API 包 | 冷启动、重复初始化、六角色/一站长、210,000 次契约、20 次真实登录/注销/邮箱读取、站内幂等投递全部通过；67/67，双层日志齐全，无 5xx | [最终邮箱](validation/free-durable-cloud-mailbox-final-2027-01-02.json) |
| API 包资源 | 边缘 P95 0 ms、最大 1 ms；对象 P95 235 ms、最大 387 ms | 分别满足各自执行预算；0 为平台计量分辨率，不表示绝无计算 |
| 最终 PQC 正反例 | 30/30、双层日志齐全；三种场景各十次；边缘最大 1 ms，对象 P95 61 ms、最大 98 ms | [最终 PQC](validation/pqc-free-durable-acceptance-2027-01-02.json) |

三份最终证据经检查器重算为 [PASS_FREE_RESOURCE_CHECKS](validation/free-plan-resource-acceptance-2027-01-02.json)，`fullProductAcceptance=false`。不是 GO_PUBLIC_BETA。

邮箱包 SHA-256：`09fd9a8e58cb59dc00cac0540e2e8a11cf3aa5cc407a3e291c31ae4c0ef1fb97`。既有密码模块 SHA-256 保持 `4648f96e5677a174acb75bdc27c4c2a2cb342d77b13e3e34bbe45b7cc4e80d2b`。云端包是当前工作树 Free 入口的实际 dry-run 字节，UI 由本地同一入口另行验证；不把 API 包探针写成云端 UI 公测。

初期失败和不完整证据全部保留：`free-cloud-password-baseline/correlated/final/tail-*`、`free-durable-cloud-mailbox/retry/diagnostic-*`、`free-durable-password-cloud/final-*`、`pqc-free-cloud-*`、`pqc-free-durable-cloud/final-*`。包括一次缺入口文件、部署传播期 404/500、日志传输缺失。后续补上 SQLite 就绪检查、部署传播等待、WebSocket ping、非敏感序号关联和串行取样；最终成功不删除此前失败。

PQC 验证仍为固定 OpenPGP.js 6.4.0 配置的公开证书和完整复合挑战签名验证。合法、篡改挑战、错误指纹均覆盖；客户端生成/持有私钥。它不等于 E1–E6 产品接入。

## 本地验证与发布门禁

- 正常入口与新 Free 入口全栈冒烟各 27/27；Free 入口主浏览器 80/80，清理完成。
- 根套件 459/459；后续新增 helper/Free 门禁用例由聚焦套件补验。首次缺 GNU tar / Bash / Chromium 的运行失败保留；使用 Git 自带 GNU 工具、完整 Chromium 和正确 Windows PowerShell 模块目录后根套件通过。
- 原 Worker 定向套件 19 项通过；新运行入口 6/6。首次尝试用伪造状态实例化平台对象失败，改为验证自身委托方法，并由真实本地/云端对象集成测试覆盖构造与绑定。退出 EBUSY 警告保留；准确目录后续只读检查已不存在。
- D01/D02 三版本的单库、双库四组全部通过。接纳原工作区已有的 Wasm 附带模块拷贝及当前兼容标记修正，并补齐 `CompiledWasm` 规则；首次缺规则的失败保留。
- 正式登录/主站构建、新 Free 配置 dry-run、现有 staging dry-run、六语言静态三项通过。没有把新增 CI 配置当作远端 CI 已绿；尚需推送后取得对应新提交的 CI。
- [资源检查器](../scripts/free-plan-gate.mjs) 从原始样本重算；发布证据必须声明 hostingPlan，声明 Free 时还必须通过密码、PQC 和实际邮箱资源检查。资源检查通过只返回 `PASS_FREE_RESOURCE_CHECKS`，永不签发完整产品公测。原公测的邮件收发、隐私、恢复、凭据处置与独立审核门槛继续适用。
- 正式 Free 放行还要求三份云端证据绑定同一干净候选 SHA 与归档 SHA-256。当前工作树探针用于验证资源方案，不能直接充当未冻结版本的发布签收；后续可通过 `--artifact <archive>` 绑定实际候选归档。
- Quality Gates 增加独立 Free 入口的构建、真实本地 D1/KV 和浏览器回归；云端有凭据的探针仍须显式执行，不在公共 CI 中自动操作账户。

## 清理与当前交付边界

每次探针均在 `finally` 撤销 tail、删除自己的 SQLite 对象类、Worker 和创建的 D1/KV；不使用宽泛名称发现后删除生产资源。最终邮箱证据已确认对象类、Worker、数据库及 KV 全部删除。早期一次设置端点短暂回读仍存在，后续[脚本清单复核](validation/free-cloud-cleanup-followup-2027-01-02.json)确认其已删除，保留两次观察。

现有生产 Version 仍为 `4e0cdcc2-0e77-4b1f-89f9-f3b594370609`；既有 Staging 也未换版。[控制面只读回读](validation/free-cloud-existing-deployments-2027-01-02.json)。本轮没有合并免费发布链、升级套餐、启用生产外发或将 PQC 标为完整交付。

[最终只读复核](validation/free-cloud-final-cleanup-2027-01-02.json)：证据中 19 个不同临时 Worker 全部不存在；生产与既有 Staging 的 Deployment / Version 均保持原值。

完整公开公测仍由这些实际缺口阻断：

1. PQC 公钥目录、MFA 激活、指纹核对、备份恢复、轮换/撤销、密文写信与阅读等 E1–E6 尚未接入产品；缺低配真机、恢复/内存预算与独立签收。
2. 新 Free 入口的 SMTP 收信仍沿用原 handler；未证明本次方式在真实 MX、外发、签名 webhook、转发、附件和删除全链路上的免费预算与语义。
3. 单个对象的并发、128 MB 内存、大附件、代表性长稳及 Free 每日请求/GB-s/D1/KV 配额尚未签收。单对象选择限制了 fanout，不代表容量已经证明。
4. 尚需新提交的远端 CI、受保护候选部署和完整公测证据，不能借用旧版本结果。

因此，当前可交付的是**已实测的免费 API 计算方案、503 根因证据、原密码契约兼容实现与可重复验收工具**；完整 PQC 邮箱保持 NO-GO。

## 复现

```powershell
pnpm --dir mail-worker exec wrangler deploy --dry-run --config wrangler-free.toml --outdir .wrangler/free-durable
$env:EPOMAIL_FREE_RUNTIME='true'
node tests/fullstack-smoke.mjs
node tests/fullstack-browser-e2e.mjs
node tests/free-cloud-diagnostics.mjs --account <account-id> --implementation durable --samples 30 --report <password.json>
node tests/pqc-free-cloud.mjs --account <account-id> --runtime durable --samples 30 --report <pqc.json>
node tests/free-cloud-mailbox.mjs --account <account-id> --runtime durable --logins 20 --bundle mail-worker/.wrangler/free-durable --entry free-runtime.js --report <mailbox.json>
node scripts/free-plan-gate.mjs --password <password.json> --pqc <pqc.json> --mailbox <mailbox.json>
```

使用现有 Wrangler 授权或 `CLOUDFLARE_API_TOKEN`，令牌不进入命令参数、Git 或证据。云端探针创建临时资源，明确限制为生成的独立名称；请串行执行以便排查日志缺失。

正式候选验证应在干净检出中运行，并把候选归档及输出证据放在检出目录之外，以免上一份新证据把后续的来源标为 dirty。归档还须能追溯实际部署包；这些探针不自行签发产品发布批准。
