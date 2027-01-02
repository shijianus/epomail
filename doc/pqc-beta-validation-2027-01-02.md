# PQC 与公测候选整体验证（2027-01-02）

本轮遵从用户最新决定：**不升级 Workers 套餐，保持生产版本，完成其余可验证工作**。站点供应商密钥按用户明确要求更新；没有变更套餐、降低密码工作因子或打开外发。提交与最终检查结果见 [CHECKLIST](../CHECKLIST.log) 和 [REPORTS](../REPORTS.md#pqc-beta-20270102)。

## 生产事实与公网邮件

生产实际活动版本为 `4e0cdcc2-0e77-4b1f-89f9-f3b594370609`，源码标识 `45e75d6974fa2a18b64f87a3e355ee4d3f733a89`，Deployment `a6dfcdb9-6771-4bd5-8603-b3a97b63303f`。上一候选在 2027-01-01 17:03 UTC 已回退；旧报告顶部只记更新、遗漏随后回退。本轮依据控制面与运行时双重回读修正，未再次发布生产。

- 新 Resend 凭据验证 HTTP 200，两域均 `verified`；条件更新仅替换两域对应值，其他域配置保留，失效设置缓存清除。没有将密钥写进 Git、截图或报告。[配置证据](validation/provider-update-2027-01-02.json)
- 从独立 Resend 投递到两域本轮新建邮箱，HTTP 200；真实 MX → 现有生产 email handler → D1/KV → 附件下载摘要均通过，收信约 7.420 / 7.952 秒。`mail_receive_claim` 均为 `COMPLETE`。[验收 JSON](validation/production-mx-2027-01-02.json)
- 生产双域真实密码登录、站内跨域去重、附件、匿名拒绝、桌面/手机布局共 11 项通过。截图在主题实际出现后获取；浏览器使用真实 API 签发会话，不冒充浏览器表单登录。
- `finally` 撤销会话、物理删除两个临时用户及邮件/附件/对象/队列，恢复前后活动版本一致。测试成功不替代代表性长稳。
- **站点公网外发和真实签名回调仍未签收**。本次是独立供应商到 MX 的入站验证；生产外发及转发开关保持关闭。

此前临时运维脚本将新密钥验证写到了旧日期的未跟踪 JSON。已把实际事件另存正确日期，并把旧路径明确标注为跳转说明；不将其伪装成 1 月 1 日原始证据。

## 登录稳定性：实际停止条件

| 路径 | 实测 | 决策 |
| --- | --- | --- |
| 本地 workerd 原生 `node:crypto` | 210,000 次结果正确 | 不能据此承诺云端支持 |
| 云端同参数原生接口 | 30 次失败；追加 3 次诊断均为 `NotSupportedError`，仍受 100,000 次限制 | 否决原生替换，不合入该方案 |
| 云端既有 Wasm 模块 | 30 次中 25 次正确、5 次 503；独立临时 Worker，无应用流量 | Free 套餐不满足无 5xx 门槛，生产不切流 |

证据：[原生首轮](validation/native-password-cloud-2027-01-02.json)、[诊断](validation/native-password-cloud-diagnostic-2027-01-02.json)、[Wasm](validation/wasm-password-cloud-2027-01-02.json)。三个临时 Worker 均在 `finally` 删除，无数据库或对象创建。Cloudflare 无 I/O 期间时钟不推进，`runtimeWallMs=0` 不代表计算免费或零 CPU；网络 P95 不能当 CPU。

候选保留原有 210,000 次默认值与 1,000–840,000 存量验证范围，继承已有生产 Wasm，而非新造密码算法。补齐：

1. 完整可读 WAT（从既有二进制无损还原）和固定 `wabt@1.0.39` 的逐字节重建测试。二进制 SHA-256 `4648f96e5677a174acb75bdc27c4c2a2cb342d77b13e3e34bbe45b7cc4e80d2b`，8,096 字节，与历史生产完全一致。WAT 不等于原始高级语言源码或独立密码评审。
2. 独立调用实例、输入拷贝、完整实例内存清理；模块不可用即拒绝，不再悄悄退回高 CPU 路径。
3. 包装器只接纳与 Git 跟踪源码完全相同的单一编译模块；拒绝篡改和重复模块，将实际模块字节纳入发布归档。
4. 登录、注册、MFA、Passkey、OAuth 授权对 HTML/损坏 JSON/限流/网络错误给出六语言提示；相关请求设 30 秒截止。HTTP 失败不能凭 `{code:200}` 建立会话。

当前 Free 资源限制仍未关闭。按用户决定不变更付费套餐，不部署此候选，也不以提示文案修复冒充 503 已解决。

## PQC E0 新增实证

所有密钥和消息均为动态合成材料；OpenPGP.js 6.4.0 固定配置不变。生产 UI/Worker 仍不导入 PQC 模块。

| 验证 | 结果及边界 |
| --- | --- |
| 官方样例及固定配置拒绝测试 | 根套件包含原有 12 项，保留完整复合验签与错误包拒绝 |
| OpenPGP.js ↔ Bouncy Castle 1.87 | 3 项重跑通过，两方向各 128 KiB，双方恢复、解密、复合验签、字节一致；临时文件已清理 |
| 真实 workerd 公开验签 | v6 算法 30/35 证书、完整挑战签名、错误挑战和指纹拒绝，3 项通过；无私钥/口令发送给 Worker，无产品 API |
| 桌面专用 Web Worker | 320 KiB 与 8,323,072 B 各 30 次加密/解密验签；全部回读一致，最大密文 8,329,591 B，未超过 8 MiB |
| 4 倍 CPU 限速桌面 | 相同两种载荷各 30 次；单独归档，不充当物理移动设备 |

桌面典型包加密/解密验签 P95 为 54.4/25.6 ms，最大包 126.5/107.9 ms。限速典型包 86.6/38.1 ms，最大包 660.8/862.9 ms。浏览器堆峰值未能测量；恢复和生成合计另记，不能拆成单独解锁耗时。

证据：[独立互通](validation/pqc-independent-2027-01-02.json)、[workerd](validation/pqc-e0-workerd-final-2027-01-02.json)、[桌面](validation/pqc-e0-desktop-budget-retry-2027-01-02.json)、[限速](validation/pqc-e0-throttled-budget-2027-01-02.json)。首轮默认 headless-shell 因 ICU 启动失败，保留[失败 JSON](validation/pqc-e0-desktop-budget-2027-01-02.json)；指定完整独立 Chromium 后通过，没有删除网络隔离断言。

开发清单据此关闭 **E01**，本地证据增加 L-E1/L-E2。**G-E0 仍关闭**：低配真机、可靠恢复、峰值内存、许可/供应链及独立评审未齐。E1–E6 不因桌面跑分自动获准接入真实邮箱。A1 审批/真实后端预算、A2/A3 生命周期也未交付。

## 复现

```powershell
pnpm install --frozen-lockfile
node --test tests/pbkdf2-cooperative.test.mjs
pnpm --dir mail-worker exec vitest run test/pbkdf2-accelerator.spec.js
pnpm run test:pqc:worker
$env:EPOMAIL_PQC_BUDGET='true'
$env:EPOMAIL_PQC_BROWSER_REPORT='C:\outside-checkout\pqc-desktop.json'
pnpm run test:pqc:browser
$env:EPOMAIL_PQC_CPU_SLOWDOWN='4'
$env:EPOMAIL_PQC_BROWSER_REPORT='C:\outside-checkout\pqc-throttled.json'
pnpm run test:pqc:browser
```

浏览器可用 `EPOMAIL_CHROMIUM_PATH` 指向完整独立 Chromium。CI 增加 workerd 公开验签；30 次性能测量须显式设置 `EPOMAIL_PQC_BUDGET=true`。本地真栈、构建、六语言和回归最终结果在关联提交的流水中归档；所有公开放量仍受独立发布门禁约束。
