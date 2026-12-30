# V2 验证与交付门禁

本页是 [CLAUDE](../CLAUDE.md) 的验证索引。工程规则见根 [AGENTS](../AGENTS.md)，测试合同由 owning package 和最近 keeper 持有；不复制默认工作区 Bun 1.3.14 命令、旧 harness 或历史 tally。

## 1. 执行规则

- 开发期只验收同一源码版本的 App、CLI、Desktop、Server 和生成 Client。协议变更一次更新现用调用方，不要求新旧程序互通；已存资料的读取、迁移完整性和恢复另行验证。
- 根 `test` 是 guard，禁止从根跑产品测试。使用 [script/bun](../script/bun) 对齐根 packageManager，包脚本决定条件、preload、wrapper 和测试 tsconfig。
- 主线重验证任务（测试、lint、类型检查、构建与大型索引）避免跨工作树重叠争抢资源；只读研究可并行。本机 E2E 使用 `--workers=1 --retries=0`。
- 活跃测试由 owning package 检查；先得到可信且可满足的行为红证，再最小修复并复验。已有等价 keeper 就扩展，不复制生产实现进测试。
- 一个可观察合同一个最强适用 owner。UI 行为沿 App keeper；宿主生命周期沿现有 host/graph component tests；纯领域/安全/编码由 owning module 证明，不重复覆盖。
- 不加 test-only production seams、flags、globals 或 data attributes，不用固定 sleep/timeout 等待并发完成。复用 Deferred、真实事件/状态与 Playwright readiness。
- 改公开 Protocol/Server HttpApi 后正式生成 Client，不手改 generated。执行前保护 WIP；Client `check:generated` 会先生成，不能当只读命令。
- typecheck 不证明运行行为；App 要另验 E2E 类型，Desktop typecheck 覆盖主项目与测试项目。Protocol 的 `test` 脚本覆盖包内协议与 OpenAPI 规则回归，连同 `check:generated` 和相邻 Server 行为测试一起验证协议合同。

### 本机智能体验证

日常迭代先选能验证当前改动的最小范围：一个用例、一个测试文件或受影响包的类型检查。沿用包脚本的隔离和参数；不要把根 `check`、全仓构建或整套 E2E 当作每轮的本机步骤。

- **按范围执行。** 测试、lint、类型检查、构建等重任务避免跨工作树重叠争抢资源；单包定向用例优先于全仓重跑。只读文档检查可以直接运行。
- **如实记录。** 出现失败、超时或环境阻塞时，记录原因、完整命令及已完成范围；未完成的范围不记为通过，交由现有 CI 完整验证。

## 2. 已核对命令入口

2026-10-29 按 manifest 核对；后续先确认脚本仍存在。以下是后续任务命令，不代表本次运行。每个命令单独执行。

Core 走包 wrapper，不能裸 `bun test` 绕过隔离：

```bash
./script/bun run --cwd=packages/core test --timeout 30000
```

```bash
./script/bun run --cwd=packages/core typecheck
```

App 的单元、browser 与 E2E 类型各有独立入口：

```bash
./script/bun run --cwd=packages/app test:unit --timeout 30000
```

```bash
./script/bun run --cwd=packages/app test:browser --timeout 30000
```

```bash
./script/bun run --cwd=packages/app typecheck
```

```bash
./script/bun run --cwd=packages/app typecheck:e2e
```

其它拥有脚本的包用同一 launcher 的 `run --cwd=packages/<name> test/typecheck`，定向用例按其真实脚本传参；不把示例扩成每片全仓重跑。

| 包/边界                                                      | 脚本与注意事项                                                                                                        |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Schema、AI、Client、Codegen、Server、GUI extensions、Desktop | 各有 test/typecheck；使用 manifest 中自己的测试预算与条件                                                             |
| Client                                                       | `generate`；`check:generated` = generate + generated diff，具有写入副作用                                             |
| Protocol                                                     | `test`、`generate`、`check:generated`、typecheck                                                                      |
| App                                                          | `test:e2e:built` 需要匹配当前 production build，不可复用来源不明的端口                                                |
| Storybook                                                    | 当前无 test/typecheck 脚本；不能编造命令                                                                              |
| 根 lint                                                      | oxlint + GUI AST rules + SDK docs；不是纯增量命令                                                                     |
| 根 lint:changed                                              | 按指定基线检查新增行：原有语义规则、GUI 包与 core/server 的精选 anti-slop/Effect 子集、Markdown 命令；不代表全仓 lint |

正式生成入口：

```bash
./script/bun run --cwd=packages/client generate
```

```bash
./script/bun run --cwd=packages/protocol check:generated
```

根 `check` 是全量 lint/typecheck 入口；`--concurrency=1` 只限制根 `typecheck` 调度的包任务数。全量 lint、类型检查、跨平台测试和 E2E 沿用 [CI 汇总检查](../.github/workflows/ci.yml) `Lint, Test, and Typecheck`。禁止直接运行 `tsc`。

[pre-push](../.husky/pre-push) 始终先执行根 `lint:changed`，默认再执行根 `typecheck`，不用参数或环境变量绕过检查；`OMNIXA_SKIP_TYPECHECK=1` 只跳过全量 `typecheck`，不跳过 `lint:changed`。`lint:changed` 只按新增行检查原有语义规则与精选 anti-slop/Effect 子集（GUI 包及 core/server），失败时打印违规位置并以非零退出；`typecheck` 仍是全量检查。若要将这段全量检查移交 CI，先由维护者确认 `main` 必须经 PR 合并，且 CI 汇总检查已设为必需项；工作流定义本身不能证明分支保护已生效。

## 3. 每个小节的证据

每条命令记录 cwd、完整命令、退出码、实际用例/skip、源码与依赖身份；失败与后续成功分别保留。help/usage 的 exit0、生成零漂移、hash 数量、单包 green 均不能代替产品语义证明。

在 [PR 模板的验证小节](../.github/pull_request_template.md#how-did-you-verify-your-code-works) 分开写本地验证的命令、范围和结果，以及 CI 运行链接或待运行状态。记录因资源限制未完成的范围；只有实际完成了与改动相关的本地验证才勾选 `I have tested my changes locally`。

| 影响面            | 必须观察的合同                                                                      |
| ----------------- | ----------------------------------------------------------------------------------- |
| Session/权限/工具 | 准入与可见事实、取消/重试/恢复、权限快照与实际执行、普通 Coding 不回退              |
| API/生成          | 请求与响应编码、错误/授权、optional/nullable、当前与 retained 合同和消费者          |
| 资产              | 提案/审阅/取消/CAS/保存/发现/消费/编辑导入/引用删除；声明保存不等于运行安装         |
| 路由/Panel        | server/project/Session/Draft 身份、迟到响应、前进后退/重载、storage 加载与宽度恢复  |
| 数据/存储         | 新库和旧库副本升级、实体/关系/快照/输入结果、重复启动和失败保留；不重编号 migration |
| 服务/发布         | 同源 bundled CLI、认证/IPC/PTY、冷启动/复用/接管和产物可重建                        |

窄屏外壳由首页和[会话标题栏回归](../packages/app/e2e/regression/session-header.spec.ts)分别验证：不占位的左导航、图标与统计数值、键盘查看详情，以及切回宽屏后恢复原偏好。

排查「模型把工具调用写成正文」时，按同一次 Physical Attempt 对齐四项证据：请求实际发布的 `tools`、脱敏响应中 `content` 或 `tool_calls` 及结束原因、Runner 收到的事件、持久 `Tool.Called`。Core 的 [Chat SSE 对照测试](../packages/core/test/session-runner-recorded.test.ts)用同一个本地工具验证两种响应。缺少原始请求或响应时，不能从历史正文判定是哪一层生成了它。

验证本地文件写入的重启恢复，运行 [进程退出测试](../packages/core/test/session-write-restart.test.ts)。它在真实写入前、写入后尚未结算、成功结算后三处退出，再用新进程打开同一 SQLite 库，同时核对文件字节、实际写入次数和原调用结果。

某小节只关闭明确验证的合同；其余未交付范围在本地技术债账本登记，不能用技术债登记把核心功能算完成。

## 4. 真实桌面与环境保护

产品小节在源码/依赖/产物冻结且复审通过后，在隔离环境中验证真实 Electron 桌面与受控模型链；包级检查和受控模型不替代端到端桌面验证，真实模型也不替代可重复的 CAS/故障/取消测试。

先确认隔离 user-data、Home/config、数据库副本、端口、服务注册和当前 PID/产物身份。禁止默认通过 installed client 的 ensure 接管用户服务，不操作现用库或秘密。开启/重启/关闭隔离进程及真实 provider 的预算必须在具体任务授权内。

## 5. 性能与停止条件

遵循 [performance guide](../packages/app/e2e/performance/AGENTS.md)：production build、串行、同 runtime/fixture/硬件、原始样本、可选 profiling。基准只断言场景完成与指标采集，不设机器相关硬阈值，不用几次样本宣称统计显著性。

场景无法完成、指标缺失、功能回退、数据/权限/身份错误或源码产物不匹配为阻断。数值变慢需保留样本、定位瓶颈并由负责人记录是否接受及解除条件；性能预算如需新增，另作有依据的决定。

## 6. 资产与组合验证边界

五模式与候选审阅验证重点：定义/提供者/消费者配套、来源版本/依赖、卸载/取消/迟到响应、候选不执行、确认/CAS 保存不自动安装授权挂载、显式采用/旧组合保护、权限变化逐次、引用删除与持久/live 轨迹身份。Scope 回收不能证明外部副作用撤销，fork/resume 不是确定性重执行。

配置/能力诊断先本地 Schema 与来源检查，真实 provider preflight 显式授权预算，不默认在启动发网络请求。MIT、审批或沙箱不作为绝对隔离证据，不引入机器相关硬阈值。

## 7. 文档-only 与发布

文档-only 检查路径/标题锚点、协议冲突、manifest/源码事实、任务状态与允许文件差异；既有脏文件用修改前后核对隔离本轮变更。禁止为得到 green 执行生成、安装、桌面或产品测试。文档通过不表示功能通过。

最终从已提交源码或明确交付补丁重建同源 Desktop/CLI，核对支持平台、服务/数据版本与更新失败恢复。代码回退不保证升级后的库可回退。提交/推送/PR/发布与用户数据变更仍需独立明确授权。

桌面发版按人工发布批次执行：普通 PR 合并到 `main` 只运行 CI，不创建版本 PR，也不发布。所有待发布 PR 合并且 `main` CI 通过后，将仓库变量 `OMNIXA_DESKTOP_AUTOMATION` 设为 `draft` 或 `publish`，维护者在 `main` 手动运行 `publish`（默认 `release_mode=prepare`、`bump=auto`）；一次批次聚合自最新正式版以来的桌面相关变更，按 PR 的 `release:*` 标签取最强 bump（默认 patch），只创建一个 `release-candidate` 版本 PR。该 PR 通过必需检查并合并后，才以固定 `main` SHA 构建草稿、校验同批次安装包与更新元数据，并按自动化档位发布。没有桌面相关变更时跳过批次；`bump=major|minor|patch` 或显式 `version` 可覆盖批次版本，但不得低于或等于最新正式版。若版本号已领先于最新正式版，只有来源为已合并的受管版本 PR、必需检查通过且版本提交只改声明的版本文件时，才在手动 `prepare` 中恢复同版本草稿或正式发布；无法证明来源时失败，不移动标签，也不跳版本。没有候选产物时，从通过 CI 的 `main` 手动运行 `desktop-draft`，显式填写原版本号。不要移动已有标签，也不要为了补发跳一个版本。

发布正文按 `.github/RELEASE_NOTES_TEMPLATE.md` 编写：`## English` 在前，`## 中文` 在后，每条变更一一对应。传入 `release_notes` 时不调用模型。未传入时，受限的纯文本翻译与打包并行；额度不足或返回未翻译正文时，安装包保留在草稿中。用 `release-notes`（同版本、同 SHA，可传审定正文）修复后重跑失败的发布门禁。核对两种语言的语义、安装包、更新元数据和同源摘要，再公开；历史版本修正文案不会重新打包。

### 桌面发布完整性与恢复

- [publish](../.github/workflows/publish.yml) 的版本检查只查询标签和发布记录。为识别待恢复的私有草稿，版本任务沿用仓库的 `contents: write` 权限。构建任务只向本次运行的 Actions artifacts 上传文件。Windows、macOS、Linux 各自的 x64 和 arm64 都成功后，`finalize-desktop-draft` 才校验六份源清单、合并四份 `latest*.yml`，核对每个渠道的文件名、版本、大小和安装包 SHA-512。任一构建失败或取消、源清单缺失或本地校验失败时，不新建草稿、不上传 Release 附件。排除 Runner 等故障后重跑同一批次，**不要手动公开残缺草稿**。
- 本地校验通过后才创建或复用同版本、同源码的草稿。当前批次应有 24 个附件：12 个安装包、6 个独立 `.blockmap`、2 个 macOS `.app.tar.gz` 和 4 份更新清单。上传中断可能留下空草稿或部分附件。重跑最终任务只补传缺失、未完成或大小、SHA-256 不一致的文件，再核对全部附件。遇到重复或多余的附件，先人工核对其来源。
- 仅当草稿 ID、标签、源码、双语正文和同批次附件均通过校验时，才允许受管发布。若 `notes` 失败，单独重跑 `finalize-desktop-draft` 只会校验草稿。补好正文后，需让 `notes` 重跑成功，或在同一 `main` SHA 上按上文的 `prepare` 恢复流程复用已审定的正文。`draft` 档位始终不会自动公开。
- 受管发布后立即匿名下载 `latest.yml`、`latest-mac.yml`、`latest-linux.yml`、`latest-linux-arm64.yml`，核对公开清单摘要、版本、平台和所引用安装包的记录。独立的 [release-integrity](../.github/workflows/release-integrity.yml) 在收到正式版 `release.published` 事件时执行同样的只读检查。也可在 `main` 手动输入不带 `v` 的版本号复查。检查失败会在 Actions 报错，**不自动撤回或改写已公开版本**。先核查发布事件、原始运行与同源产物，修复线上附件须另行授权。公开检查不重新下载整套安装包，不能替代发布前的同批次校验。
- Actions 无法拦截具有发布权限的账号直接在 GitHub 页面或 API 公开草稿。仓库管理员应限制有发布权限的人员及应用，并订阅失败通知。事件检查不能替代受管发布流程内的检查，尤其是使用 `GITHUB_TOKEN` 导致后续工作流没有触发时。

### PR 检查

普通 PR 修改标题或正文时，由独立的 PR 编辑工作流分类，并运行 PR 规范检查；不创建新的产品 `CI` 检查套件，也不取消正在运行的产品检查。GitHub 按每个工作流最新的检查套件判断必需状态，仅修改或跳过 job 名称不能隔离两次运行。

更换目标分支、编辑发布候选或遇到未知编辑字段时，编辑工作流在普通 `pull_request` 上复用完整产品 CI。必需的 `check-compliance` 从受信工作流版本核对 GitHub 记录的合并父提交和同一次运行的六项实际结果。之后再改正文不能清除目标变更的失败。找不到对应验证时，更新分支或关闭后重新打开原 PR；重新打开会运行全量。上述检查不向分支保护写状态，也不在 `pull_request_target` 中执行候选代码。

合并预览相对目标提交的非空差异完全限于根目录 `README.md`、`README.zh.md` 时，CI 使用仓库固定版本的 Bun 验证两份文档中的仓内链接、图片路径和 Markdown 锚点，不安装工作区依赖，也不请求外部徽章站点。四个具名平台任务显示为跳过；汇总门禁要求文档检查成功。其他改动（包括测试、其他 Markdown、混合改动）、版本候选 `release-candidate`、主干推送和手动运行保留完整检查。路由策略取自目标分支；未部署策略时默认全量。
