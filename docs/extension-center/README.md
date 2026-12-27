# 扩展中心

扩展中心是 Omnixa 的插件安装、诊断、启停与卸载统一入口，位于「设置 → 扩展中心」。本页是扩展中心的总入口，面向三类读者分别给出路径：

- **安装与管理**：终端用户在桌面应用中从归档、本地目录或 Git 仓库预览、安装、启用、管理、更新、停用与卸载扩展包。
- **开发插件**：外部作者仅使用公开 SDK 与独立仓库开发、测试、打包并交付第三方扩展包，见 [开发者指南](./developer-guide.md)、[Plugin SDK](../../packages/plugin/README.md) 与 [GUI Extensions SDK](../../packages/gui-extensions/README.md)。
- **扩展宿主**：宿主维护者了解跨包所有权、生命周期语义、审批边界与验收追踪，见 [跨包插拔底座规范](../../specs/v2/pluggable-substrate.md)（现行合同）、[V2 扩展中心提案](../../specs/v2/extension-center.md)（提案）与 [本地插件生命周期方案](./local-package-lifecycle.md)。

## 能力支持矩阵

以宿主基线 `0.0.30`（`main` 提交 `7164ce548e`）为准，按来源、包类型、平台与验证状态区分当前边界。

| 维度           | 项目                                                               | 状态                                          | 说明与依据                                                                                                                                                  |
| -------------- | ------------------------------------------------------------------ | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宿主版本与平台 | Desktop `0.0.30`（Linux 打包态已实测；macOS / Windows 待平台复验） | 隔离打包态实测通过（Linux）                   | 宿主版本严格按 `PackageStore` 的 `hostVersion` 核验，不放宽兼容检查复用旧包                                                                                 |
| 安装来源       | 导入归档（`.ocdx` / `.zip`）                                       | 隔离打包态实测通过                            | 静态校验容器、清单、入口、导入白名单与摘要；后缀不授予信任                                                                                                  |
| 安装来源       | 选择本地目录                                                       | 隔离打包态实测通过                            | 按静态清单生成不可变快照，禁止执行作者脚本；支持纯 TypeScript 受控转译与经静态核验的窗口产物；预览后目录改动自动失效；安装后移动/删除原目录不影响已安装版本 |
| 安装来源       | 从 Git 仓库安装（URL + 分支 / Tag / Commit）                       | 隔离打包态回环实测通过；公开 Git 只读拉取通过 | 解析并固定 40/64 位最终提交对象 ID（自动匹配 SHA-1/SHA-256 对象格式并解引用附注标签），禁 hooks/submodules/过滤器；保留只读 TLS CA 路径；分支移动不静默跟随 |
| 包类型         | 声明式包（纯文档 Skill、独立 Custom Agent）                        | 隔离打包态实测通过                            | 走现有资产、发现、组织策略与显式 Adopt 合同，不含可执行入口                                                                                                 |
| 包类型         | 受审查的代码样本（⑤ 只读代码评审、⑥ 双端账号池）                   | 隔离打包态试点通过                            | 仅在开启隔离试点且逐包核准确切 SHA-256 摘要、目标、能力与合成数据范围后允许装载                                                                             |
| 包类型         | 一般来源的第三方可执行代码                                         | 尚未支持                                      | 仍需可验证的运行环境隔离、能力约束与撤销证明；用户点击安装、签名、独立进程或模块表均不足以证明隔离                                                          |
| 其他宿主端     | Web / 远端 Server / TUI 外部受管装载 / 第三方 Electron `main.ts`   | 尚未支持                                      | 正式桌面持续拒绝第三方 Electron 主进程；不支持本机 GUI 代远端安装或授权                                                                                     |
| 分发与更新     | 应用商店 / 远程目录 / 自动静默更新                                 | 尚未支持                                      | 另行规划，不影响首版手工来源与 Git 地址安装                                                                                                                 |

## 概念与边界

扩展中心只聚合各端宿主已有状态，不自建业务数据库，也不替代既有权限裁决：

- **扩展包（Local Package）**：交付、版本登记与启停单位。一个包可仅包含声明式资产、仅包含窗口贡献、仅包含 Server 后台能力，或三者组合。安装默认处于「已安装，未启用」。
- **MCP**：外部工具与资源协议连接，在「设置 → 扩展 → MCP」管理连接与授权，与扩展包安装互相独立。
- **Skill**：可复用的指令文档资产。纯文档 Skill 随包安装后默认不被发现，显式启用后按来源出现一次，受 `integration.use` 对 `skill:<id>` 策略过滤；含脚本的 Skill 按可执行内容单独评估。
- **Custom Agent**：任务采用单位。安装或启用扩展包**不等于**采用其中的 Agent；用户必须在目标项目预览能力与依赖后显式 Adopt，Core 在写入前核验目标 Location、资产修订与执行来源身份。
- **外部 CLI `ExecutionSource`**：外部命令行执行来源的探测与来源证明由独立审查路径管理，不通过扩展包安装自动获得执行授权。

## 安装与管理路径

### 1. 三种安装入口（共用一套安装记录）

在「设置 → 扩展中心」可切换以下三种来源，三者均进入同一条只读预览 → 授权确认 → 不可变登记链：

1. **导入文件**：选择 `.ocdx` 或 `.zip` 归档，只读解析清单、入口、能力、兼容范围与摘要。
2. **选择本地目录**：选择含静态清单（`omnixa.package.json` 或 `manifest.json`）的目录。宿主仅按静态声明打包或受控转译源码，不执行目录中的任何构建脚本；确认安装前若目录内容发生变化，旧预览自动失效。
3. **从 Git 安装**：输入仓库 URL 与分支、Tag 或提交 ID。宿主解析并固定完整 40/64 位 Commit OID，支持取消、失败重试与版本差异预览，禁止静默跟随分支。

预览、取消或被拒绝时，不执行任何作者代码或安装脚本，不写入安装记录、加载配置或业务数据，也不触发任何模型调用。确认安装后，插件落入本机 `PackageStore` 内容寻址存储并显示为「已安装，未启用」。

### 2. 启用、管理与多目标规则

- **显式选目标与分端授权**：Desktop 核验本机窗口管理权，所选本地 Server 核验自身管理权与实际 Location。普通登录、`localhost`、包签名或 UI 复选框都不等于管理授权。
- **打开 `/1` 的「管理」入口**：扩展包清单显式声明 `management.page`、`management.rpc`、`server.id` 与 GUI `id` 的关联（允许各 ID 不同）。只有当前窗口已挂载对应 `pluginOnly` 管理页、且当前目标 Server 上对应插件已激活并具有有效激活代次时，「管理」按钮才开放。普通设置侧栏与搜索列表不暴露 `pluginOnly` 页面。
- **`/2` 隔离管理页**：`omnixa.gui-extension/2` 的 `management_page` 槽位不注册 `SettingsPage`，入口、身份绑定、挂载与受限 RPC 见下文「4. 管理页的 `/1` 与 `/2` 边界」。
- **同窗单版（R1）**：同一窗口内同一 GUI ID 同时只挂载一个版本。两个项目共用同一版本时共享一套窗口贡献、各自独立读写数据；若两项目启用不同版本，切换时会提示切换或重载，取消后留在原状态。
- **版本更新与恢复（R3）**：暂存候选版 B 不影响正在运行的 A。若 B 导入、装配、重放或窗口挂载失败，仅在 A 仍获准、兼容且数据可读时恢复 A；否则明确阻断并展示恢复操作。

### 3. 用户数据归属、停用与卸载的区别

| 位置 / 类型                              | 归属                                     | 停用后                                         | 卸载后                                                                               |
| ---------------------------------------- | ---------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| 本机 `PackageStore` 内容目录             | Desktop / 所选 Server 各自的内容寻址存储 | 保留文件与目标登记                             | 撤回目标登记；仅当无安装、恢复和运行引用时清理专属内容文件                           |
| 宿主机全局凭据（`Credential`）           | Omnixa 宿主全局凭据存储                  | 保留，不受插件停用影响                         | 保留；插件不得静默复制项目账号到全局或覆写活动连接                                   |
| 项目/Location `Integration` 与模型组选择 | 所选 Server 的 Location 配置             | 撤回插件提供的模型与连接候选；原有会话历史保留 | 保留配置历史与已有会话；若原受管模型源失效，普通会话提示重选或恢复                   |
| 插件业务数据（如插件 KV、独立 SQLite）   | 插件按目录/项目归属独立维护              | 保留，重启或恢复不自动发起联网                 | **默认保留**；重装并重新授权同一获准版本后可按原归属恢复，跨目标或同名异源包不可读取 |
| 会话、快照、产物与历史                   | Omnixa Core 会话存储                     | 保留，历史由内置通用视图可读                   | 保留，不级联删除                                                                     |

停用只撤回该目标的新能力（管理页、样式、搜索项、Provider、RPC、钩子、计时器）；已接收的在途请求流按原作用域收尾，新请求不再进入旧实例。

### 4. 管理页的 `/1` 与 `/2` 边界

以下 `/2` 管理面按 [G01-e 修订草案](./g01e-management-surface-contract.md) 实现，待批准；`/1` 现有行为保持不变。

- **`/1` 管理页（Track 1）**：`LocalPackage.management = { rpc, page? }`，`rpc` 必需、`page` 可选。仅声明 `management.rpc` 的 server-only 包（`server` + `server.rpc`，无 `renderer`/`window.settings`）通过清单校验后不注册 `/1` `SettingsPage`，安装和启用仍受 pilot 逐包摘要准入限制；声明 `management.page` 时仍要求 `renderer`、`server`、`window.settings`、`server.rpc` 能力，以及 `/1` 渲染层注册的 `pluginOnly` `SettingsPage`（`id === management.page`）。`/1` 管理页仍从扩展详情进入，由共享 renderer 的 `SettingsPage` 承载；`createSettingsPages()` 过滤 `pluginOnly`，因此不进入普通设置侧栏与搜索。
- **候选实现的运行范围**：普通 `serve --service` 创建按渠道持久化的包库、管理租约与 lease-bound 管理读取/执行授权；Desktop 必须通过构建内嵌信任根与打包产物的实际身份核验才能取得租约，没有内嵌信任的构建不签发管理读取授权，管理页保持 `management_read_unavailable`。pilot 仅对已批准的后端摘要和授权目录生效，普通登录与安装前端均不授予后端权限。
- **`/2` 管理页（Track 2）**：`webPanel.slot = "management_page"`，与 `side_panel` 互斥，`side_panel` 不得声明 `management`。`management_page` 必须声明 `management` 块 `{ server: { id, packageID }, page, rpc: { id, methods } }` 与能力 `management.rpc`。`management.page` 是逻辑页面标识，不是路径、URL 或 `SettingsPage.id`；一个扩展至多登记一个管理页。`/2` 管理页不注册 `SettingsPage`，不进入 `createSettingsPages()`、普通设置侧栏、设置搜索、全局命令面板或侧栏启动器；唯一入口是扩展中心已安装项详情中的「管理」按钮。
- **两条独立身份链**：`/2` 管理页与后端 `/1` LocalPackage 由 `/2` 清单的 `management.server`/`management.rpc` 显式关联，互不替代。`/2` `contentDigest` 不进入 `ManagedGuard.digest`；后端 guard 使用 `packageID`、`digest`（即 `packageDigest`）、`pluginID`、`activationGeneration`，另以 `registrationID` 绑定同代次注册身份。宿主从目标 Location 权威只读绑定视图（`POST /api/local-package-binding`，独立管理读取授权，普通登录不等于管理读取授权）读取 `LocalPackage.Inventory` 与 `ServerPackageState`（含 `registrationID`、`managementRpc`、`methods`），校验活动选择、`ServerPackageState.status === "active"`、摘要、代次、注册身份与方法集合完全一致后才开放入口。
- **入口可用状态与挂载状态分离**：入口可用不依赖页面是否已挂载。宿主在扩展详情专用管理视图内渲染 `<iframe sandbox="allow-scripts">`（无 preload、无 `window.electron`、CSP `connect-src 'none'`），由宿主发起挂载（`WebPanelManagementMount`），加载 `oc://ext-panel/<nonce>/<entry>` 后完成 `handoffPort` 与 `host.ready`。挂载失败或失效时显示错误与重试入口，不自动重挂或重放；换版、停用、撤销、卸载、同版重启、后端包变化、同代次注册变化、目标切换、隐藏/关闭或 nonce 过期均使旧 epoch/旧页面写入在分派前被拒绝（零管理 `Rpc.call`/handler 分派）。
- **受限管理桥**：新增唯一方法 `management.rpc.call`，参数 `{ method, input? }`，成功 `{ output? }`。方法必须在 `/2` `management.rpc.methods` 白名单且在当前权威快照内；请求/响应受 256 KiB、在途 8、30 请求/秒、请求 ID ≤128 限制，输出 ≤256 KiB；30 秒超时，不自动重试；输出须为有界 JSON，出现已知凭据字段名（`authorization`、`password`、`token`、`secret`、`cookie`、`apiKey`、`set-cookie` 等，大小写不敏感）时整次拒绝；错误映射见合同 §6.4。
- **当前限制**：普通 `serve --service` 的管理读取、执行与包生命周期都绑定租约和构建内嵌的精确 buildID/策略；已批准、已启用的记录本身不授权执行，策略外的包和方法继续拒绝。当前可复核的普通服务正向证据只来自隔离 dev 构建与第一方 `closure.ronly` 夹具（S4-2/S4-3，`docs/review/evidence/stage4-sandbox/s43-closure-2026-12-25/`），尚未取得模型池或第三方后台的正式验收。Linux 打包 pilot 证据与普通服务证据分别保留；具名 workspace 目标仍关闭。

## 常见错误与恢复方式

| 错误现象或代码                               | 原因                                                   | 恢复方式                                                                       |
| -------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `host_version_mismatch` / 宿主版本不兼容     | 插件声明的 `hostVersion` 不匹配当前宿主（如 `0.0.30`） | 使用匹配当前宿主重新构建的新版本候选包，不通过跳过检查复用旧包                 |
| `version_content_conflict` / 同版异内容      | 同一 ID 与版本对应的内容摘要与已安装物不同             | 为修改后的内容分配新版本号后重新导入                                           |
| `source_changed_after_preview`               | 本地目录在预览后被改动，或 Git 引用已指向新提交        | 重新执行只读预览，核对最新摘要与差异后再确认                                   |
| `pilot_digest_unapproved` / 可执行代码未获准 | 可执行扩展不在当前获准试点摘要内，或试点未开启         | 纯声明式内容请移除可执行入口；受审查样本需按确切摘要与隔离目标履行审批         |
| `policy_blocked`                             | 组织策略 `integration.use` 拒绝了该插件或 Skill        | 检查当前 Location 的策略配置；停用或卸载不受此阻断影响                         |
| `managed_rpc_stale` / 管理写入已失效         | 管理页提交期间发生了换版、同版重启、停用或重连         | 页面不会自动重放旧写入；重新读取当前目标状态后再手动提交                       |
| 单端安装/卸载未完成                          | Desktop 或所选本地 Server 仅有一端完成                 | 在扩展详情查看逐端回执，重连后重试缺失端（已完成的端会按幂等读回，不重复写入） |

## 延伸阅读

- 插件作者完整实战：[开发者指南](./developer-guide.md)
- 服务端与 Promise/Effect SDK：[packages/plugin/README.md](../../packages/plugin/README.md)
- 窗口扩展与内置扩展边界：[packages/gui-extensions/README.md](../../packages/gui-extensions/README.md)
- 架构与跨包合同：[specs/v2/pluggable-substrate.md](../../specs/v2/pluggable-substrate.md) · [specs/v2/extension-center.md](../../specs/v2/extension-center.md)
- 实施批次与验收证据追踪：[local-package-lifecycle.md](./local-package-lifecycle.md)
