# 公测制品放行与标签发布

| 标签示例 | GitHub Release 的发布内容 | 发布条件 |
| --- | --- | --- |
| `v1.3.0-rc.1`、历史格式 `v1.3.0-freeze` | 源码候选，标记为 prerelease | 同一 SHA 在允许的发布分支通过三项 push CI |
| `v1.3.0-beta.1` 及其他预发布后缀 | 已验收的 Worker、前端资源归档和 SHA-256，标记为 prerelease | 同分支、同 SHA 的 CI 和受保护的公测验收成功 |
| `v1.3.0` | 同一已验收归档和 SHA-256，标记为 Latest | 与 beta 相同 |

## 冻结归档复现

Quality Gates 从同一提交检出两份绝对路径不同的干净工作树，在各自的依赖目录和 Wrangler 输出目录独立构建，逐字节比较完整归档后再验证并上传。两端 Vite 清单、受 Git 跟踪的公共文件及 PWA 输出共同界定发布资产。Wrangler 执行记录和临时构建清单留在构建目录内。仓库内源码路径、归档文件顺序、权限和时间统一规范化。门禁仍须验收实际发布分支 CI 产生的归档。

在相同版本的 Node、pnpm、GNU tar 和 gzip 环境中，使用项目锁文件安装依赖。在干净 checkout 的仓库根运行以下命令，两个指定的输出目录须为新的仓库外路径。

```sh
sha=$(git rev-parse HEAD)
raw=$(mktemp -d)
release=$(mktemp -d)
(cd mail-worker && EPOMAIL_FREEZE_MANIFEST=1 pnpm exec wrangler deploy --dry-run --outdir "$raw")
node scripts/package-candidate.mjs "$raw" "$release/frozen" "$sha"
(cd "$release/frozen" && sha256sum -c epomail-candidate.tar.gz.sha256)
```

Free SQLite 候选使用独立入口与配置，不复用普通版归档。Quality Gates 为其执行两次独立构建、完整归档逐字节比较、解包部署 dry-run，以及解包后冷启动、隐私和浏览器回归。独立制品名为 `epomail-free-candidate-<SHA>`，其文件名仍是 `epomail-candidate.tar.gz`，下载时须分目录保存。

```sh
sha=$(git rev-parse HEAD)
raw=$(mktemp -d)
release=$(mktemp -d)
(cd mail-worker && EPOMAIL_FREEZE_MANIFEST=1 pnpm exec wrangler deploy --dry-run --config wrangler-free.toml --outdir "$raw")
node scripts/package-candidate.mjs "$raw" "$release/frozen" "$sha" --runtime durable
(cd "$release/frozen" && sha256sum -c epomail-candidate.tar.gz.sha256)
mkdir "$release/extracted"
tar -xzf "$release/frozen/epomail-candidate.tar.gz" -C "$release/extracted"
EPOMAIL_CANDIDATE_DIR="$release/extracted" node tests/fullstack-smoke.mjs
```

本地归档回归从归档 `wrangler.toml` 读取真实入口、SQLite 类绑定和迁移，关闭再次打包；显式运行时或入口覆盖与归档不符则直接拒绝。负载作业分别下载普通与 Free 制品进行本地长稳和恢复，扩展运行还执行各自的两次容量检查。该本地负载不能证明云端 128 MB、账户每日请求/GB-s、D1/KV 配额、真实 MX/外发或真机预算。

Free 归档保留 `wrangler-free.toml` 的隔离占位资源和关闭外发设置。解包 dry-run 仅证明可部署性；实际云端候选还须分配独立资源、设置受保护访问、注入临时机密并完成同归档探针及产品证据。现有普通 promotion 不接受 `pqc/*`，此归档不会自动上线或取得公测资格。

## 配置

在 GitHub 建立 `public-beta-promotion` Environment，设置必需审核人并禁止自行审批，限定部署源为受保护的 `master`、`main` 或指定的 `release/*` 分支。分支、版本标签和工作流修改应受仓库的保护规则约束。把工作流加入默认分支后，可在 Actions 中选择实际候选分支发起手工验收。

- Environment variable `EPOMAIL_TRUSTED_STAGING_ORIGIN` 为审核确认的隔离 Staging HTTPS origin。
- Environment secrets `CF_ACCESS_CLIENT_ID`、`CF_ACCESS_CLIENT_SECRET` 为限用于该 Staging 的短期只读探针凭据。
- Environment variable `EPOMAIL_STAGING_ACCOUNT_ID` 指定 Staging 所在的 Cloudflare 账户。Environment secret `EPOMAIL_STAGING_DEPLOYMENTS_TOKEN` 供核验步骤读取该账户的 Worker 部署元数据。按账户和 Worker 限制读取范围。工作流从候选仓库配置读取 Staging Worker 名称。
- Environment secret `EPOMAIL_PUBLIC_BETA_EVIDENCE` 保存本次 `mail-public-beta` 的完整 JSON 证据清单。审核人核对各项原始证据、执行人与复核人、候选 SHA、构建摘要、Staging 部署及版本 ID 后更新此值。真实收发信、Webhook、恢复、性能、调度和启用的外部登录均依照[公测执行计划](PUBLIC-BETA-EXECUTION-PLAN.md)验收。

证据模板通过 `node scripts/public-beta-gate.mjs --template --scope mail-public-beta` 生成。检查器从候选 Git 提交中的 `.epomail-edition.json` 读取版本类别；清单必须匹配该 `edition`，并声明 `executionRuntime`（`stateless` 或 `durable`）。声明 Workers Free 时，三份云端资源证据的运行时必须与此一致；缺失运行时、把对象日志当作边缘日志、残留对象日志或负 CPU 值均阻断。资源通过仍不代表产品验收。

邮箱云端探针的 `--artifact` 会校验归档的 `SOURCE_SHA`、入口配置、实际 Worker 和 Wasm 字节；工作树必须干净。其 `artifactBinding` 与实际执行包摘要一起进入证据，Free 产品门禁要求这些字段匹配。仅计算任意压缩包的 SHA-256 无法构成实际运行制品的绑定。归档校验先于云端临时资源操作；校验通过不代表真实邮件链路、容量或产品验收已完成。

`pqc` 候选额外要求 `pqc:e0` 至 `pqc:e6`、`pqc:device-recovery` 和 `pqc:independent-review` 九项 Staging 证据，绑定同一提交、归档、版本及部署，并由不同于执行人的复核人签收。已有普通邮箱证据无法替代这些项，内部试用也不自动豁免。此门禁补强不改变现有发布分支限制：`pqc/*` 仍不进入普通版 promotion。

## 发布顺序

1. 在选定发布分支上，让同一 SHA 的 Quality Gates、Security Audit 和 Offline Secret Scanning Gate 最近一次 push 检查全部通过。Quality Gates 分别预检仓库和解包后的 Staging 配置。用该次运行的 `epomail-candidate.tar.gz` 与 SHA-256 部署到隔离 Staging 并验收。
2. 在该分支手动运行 **Verify public beta promotion**。GitHub 必须报告触发引用受保护。填写完整候选 SHA 和审核过的 JSON 文件的 SHA-256。Environment secret 必须与该文件逐字节相同，包括结尾换行。独立审核人核对原始外部测试记录后批准。工作流锁定 Quality Gates 的运行 ID 和重试序号，核对审核人、归档、`SOURCE_SHA` 和证据摘要。它在 Staging HTTP 检查前后读取 Cloudflare 的活动部署，要求 Deployment ID 与证据一致，候选 Version ID 承担全部流量。Staging 观察时间须落在该部署创建和验收之间。
3. 归档验收包前再次检查三项 push CI。如果 Quality Gates 已重跑，请针对新的运行重新发起晋级。成功后在同一提交创建 beta 或正式标签。Release 工作流取回已批准的归档，再次核对晋级运行、同分支三项检查，以及远端标签最终指向的提交。源码 RC 同样要求一条发布分支提供全部三项结果。验收包保留 14 天，过期后须重新取得制品并完成验收。维护者应检查 release 标签保护规则，禁止在最后一次核对和发布之间移动或删除标签。

GitHub Release、Cloudflare 正式部署与放量各有独立记录。部署与回滚按项目发布手册执行。
