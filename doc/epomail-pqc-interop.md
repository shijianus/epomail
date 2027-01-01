# E0 本地 OpenPGP 互操作核验 · CHECKLIST 附件（2026-12-28）

## 2027-01-01 后续实证

原清点的工具环境已发生变化：正式 OpenPGP.js 6.4.0 与独立 Bouncy Castle 1.87 已实际完成 v6、算法 30/35、AES-256-GCM 双向互通及双方恢复解密；另有 RFC 9980 公开签名样例和真实 Chromium 专用 Web Worker 实测。完整实现、命令、依赖摘要与限制见 [E0 标准库验证记录](pqc-e0-validation-2027-01-01.md)。下文“未找到目标 JS 实现”是当时的历史事实，不是本轮结论。

**G-E0 仍阻断**：低配真机和最大包预算、生产 Worker 验证接入及正式供应链/许可评审尚未完成。独立互通通过并不等于 E1–E6 已交付，不启用真实邮箱加密信。

## 2026-12-28/29 原始清点记录

**G-E0：阻断（BLOCKED），暂缓 E。** 本机可核实的 GnuPG 2.4.8 未列出公钥算法 **35、30**；项目未找到目标 JS/WASM 实现，也没有第二套已验证的独立实现。止于能力检查，未生成密钥、未执行恢复或互通。**5/5 是探针测试，不是 E01、E02 或 P01 签收。** 不进入 E1–E6 产品集成及上线，不影响 T/A 的独立决策。

依据：[企划 §6.1](epomail-pqc-development-plan.md#crypto)、[§10 E0 / G-E0](epomail-pqc-development-plan.md#work)、[§11 验收](epomail-pqc-development-plan.md#tests)。配置固定为 `epm-openpgp-pq-v1`，标准和编号按企划核对，未联网取得规范或样例。首次执行基线为 `f12e2a9eb926009390d7021dfff973342a181bf0`（`f12e2a9`）。2026-12-29 在 `391eed2937177d80c6eaaa55b399d5d982548205`（`391eed2`）及工作树重跑：四处项目依赖清点仍为空，GnuPG 2.4.8 仍缺 35、30，退出 `2`。对应 [L-E0](epomail-pqc-development-plan.md#local) 只签收清点。SEC / FE 独立复核及批准：未取得。

## 条件、命令和实得

Windows x64 `10.0.26300`，Git Bash / Git `2.52.0.windows.1`，Node `v24.14.0`（OpenSSL `3.5.5`），四个项目的 pnpm v9 锁文件及本地 `.pnpm` 目录均在。仓库根目录、离线执行，不安装包，不启动产品或访问邮箱、云服务及个人密钥环。

```sh
git rev-parse HEAD
git --version
node -p '[process.version, process.versions.openssl, require("node:fs").statSync("C:/Program Files/Git/usr/bin/gpg.exe").size]'
git ls-files -- mail-vue mail-worker temp_login_ui scripts doc tests | rg -i 'open[-_]?pgp|rfc[-_]?9980|sequoia|pgpainless|\.wasm$' || true
git grep -ilE 'open[-_]?pgp|sequoia-openpgp|pgpainless|rfc[[:space:]]*9980' -- mail-vue/src mail-worker/src temp_login_ui/src || true
for n in gpg gpgv gpg2 sq sqop sop rsop rnp rnpkeys gosop gopgp pgpainless-cli rpgp openpgp pgp; do
  if p=$(command -v "$n"); then printf '%s %s\n' "$n" "$p"; else printf '%s -\n' "$n"; fi
done
rg '^(gnupg|libgcrypt|libgpg-error) ' '/c/Program Files/Git/etc/package-versions.txt'
node --check scripts/pqc-interop-check.mjs
node --check tests/pqc-interop.test.mjs
node scripts/pqc-interop-check.mjs; printf 'inventory exit=%s\n' "$?"
node --test tests/pqc-interop.test.mjs
```

- [探针](../scripts/pqc-interop-check.mjs)只依赖 Node 内置模块。两项语法检查退出 `0`；探针退出 **`2`**，JSON 为 `scope=local-inventory-only`、`gate=BLOCKED`、`missingPublicKeyIds=[35,30]`。退出 `1` 表示参数、探测或清理错误，仍阻断。即使今后列齐编号或发现新库，清点本身也不返回放行。
- 项目根、`mail-vue`、`mail-worker`、`temp_login_ui` 的 `package.json` 声明、`pnpm-lock.yaml` 的 `packages` 记录、`node_modules/.pnpm` 名称三列，四处均为 `[]`。按 OpenPGP、Sequoia、GnuPG、GPGME、PGPainless、rPGP、RNP、Proton crypto 等名称筛查，不加载第三方代码；缺安装目录会报 `null`，不能按“已检查且无匹配”处理。另查仓库文件名和产品源码，未定位到 OpenPGP 绑定、目标 WASM 或 RFC 9980 附录 A 样例。`@noble/hashes 1.8.0`、`postal-mime 2.4.4` 和 `blake3-wasm 2.1.5` 不是完整 OpenPGP 实现。
- 上列 PATH 探测仅发现 `/usr/bin/gpg` 和 `/usr/bin/gpgv`；后者同属 GnuPG 2.4.8，只做验证，不是独立对端。探针仅运行固定安装位置的 `gpg`，不执行 PATH 中的未知程序。本次命中 `C:/Program Files/Git/usr/bin/gpg.exe`（1,106,266 B，**不是**客户端模块体积）。版本输出 `GnuPG 2.4.8`、`libgcrypt 1.11.2-unknown`、`GNU GPL-3.0-or-later`；Git 随附包清单为 `gnupg 2.4.8-1`、`libgcrypt 1.11.2-1`、`libgpg-error 1.56-1`。未排除别名、私有构建或其他安装位置；不据此判断其他版本或上游整体能力。
- GnuPG 的工作目录和 `HOME` 为新建临时目录，`GNUPGHOME=.`；两条命令共用 `--no-options --homedir . --batch --no-tty --no-autostart --no-default-keyring --disable-dirmngr`，分别追加 `--version`、`--with-colons --list-config 'pubkey pubkeyname ciphername compressname'`。两次退出 `0`，关键输出如下。`aeadname` 单项查询另得 `unknown configuration item`，不能据此推断 GCM 能力。

```text
cfg:pubkey:1;16;17;18;19;22
cfg:pubkeyname:RSA;ELG;DSA;ECDH;ECDSA;EDDSA
cfg:ciphername:IDEA;3DES;CAST5;BLOWFISH;AES;AES192;AES256;TWOFISH;CAMELLIA128;CAMELLIA192;CAMELLIA256
cfg:compressname:Uncompressed;ZIP;ZLIB;BZIP2
```

## 能力矩阵

“支持”仅指该行限定范围内的实测事实；“不支持”限本次构建或环境；没有完整证据一律“未验证”。

| 检查项 | 结果 | 证据或缺口 |
| --- | --- | --- |
| 完整 OpenPGP 客户端库及独立参考端 | 不支持 | 当前环境不能组成两端；同一引擎的两个进程不算独立实现。 |
| RFC 9580 / 9980 v6 证书、签名、消息；自签名、子钥绑定、用途、有效期、吊销 | 未验证 | 无可运行的目标配置；未执行生成、验证或吊销。 |
| 加密子钥 `ML-KEM-768 + X25519`（35） | 不支持 | 本机 GnuPG 公钥算法表缺 35。 |
| 复合签名 `ML-DSA-65 + Ed25519`（30） | 不支持 | 该表缺 30；`EDDSA` 不是复合签名。 |
| 仅枚举 AES-256、无压缩选项 | 支持 | `AES256`、`Uncompressed` 出现在配置里，不等于消息格式可用。 |
| v2 SEIPD、双方声明 AES-256-GCM、禁压缩、二进制 | 未验证 | 未验证套件声明、实际包及双方解密；不改用其他 AEAD。 |
| **前置恢复**：Argon2id S2K + AEAD 受保护私钥导出、隔离新端重导入、解锁、完整指纹与旧信一致，错误文件/口令拒绝 | 未验证 | 缺目标密钥实现，未创建 A/B 密钥或恢复文件；传统私钥回环不计。 |
| E01：RFC 9980 附录 A 适用样例、独立实现 A→B / B→A | 未验证 | 双向均 0 次；未验证先签后加密、同一密文双收件、双方解密、完整复合验签、指纹及内层字节一致、错误拒绝。 |
| E02：缺库、旧配置或只有传统能力 | 未验证（产品） | 本探针拒绝放行，未运行产品发送、降级或服务端行为测试。 |
| 浏览器桌面 / 低配移动、专用 Web Worker、服务端 Worker 公钥验证 | 未验证 | 无目标模块或设备运行证据，未用 Node 代替。 |
| P01：典型信和最大包每设备每档 ≥30 次 | 未验证 | 各 0 次；无 P50/P95、内存峰值、冷加载、解锁及模块体积数据，不填零值代替。 |
| 供应链及审批 | 未验证 | 工具版本及许可见上；目标库及传递依赖版本、维护状态、许可评审、可复现构建、交付体积和批准记录均缺。 |

## 测试、清理和停止条件

[自动化测试](../tests/pqc-interop.test.mjs) 退出 `0`：**5 通过、0 失败、0 跳过**。覆盖依赖精确筛查、编号全值匹配、缺失/损坏/重复输出、子进程隔离与成功/失败清理、实际 CLI 阻断。仅动态生成临时包元数据、模拟命令输出及清理标记；`finally` 删除并复核临时目录。实测 `epomail-e0-*`、`epm-e0-*` 残留 0；未创建账号、消息、恢复文件、D1/KV/对象或浏览器状态。

**维持停止**：只有裸算法、传统套件或旧草案；任一必需能力不支持或未验证；无法核验证书、跨端恢复不可靠、缺独立互通证据、资源超限或审批缺失，均不得启用。不得手拼协议、替换配置、自动降级或服务端代解密。复核须先有获准的完整实现和独立参考实现，先通过隔离恢复，再提供适用官方样例、双向互通与拒绝、真实设备预算和供应链签核证据；仅重新运行探针不能解除阻断。
