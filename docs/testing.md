# V2 验证与交付门禁

本页是 [CLAUDE](../CLAUDE.md) 的验证索引。工程规则见根 [AGENTS](../AGENTS.md)，测试合同由 owning package 和最近 keeper 持有；不复制默认工作区 Bun 1.3.14 命令、旧 harness 或历史 tally。

## 1. 执行规则

- 个人助手在开发期只验收同一源码版本的 App、CLI、Desktop、Server 和生成 Client。协议变更一次更新现用调用方，不要求新旧程序互通；已存个人资料的读取、迁移完整性和恢复另行验证。
- 根 `test` 是 guard，禁止从根跑产品测试。使用 [script/bun](../script/bun) 对齐根 packageManager，包脚本决定条件、preload、wrapper 和测试 tsconfig。
- 主线任务按轻/重两类共享本机验证槽（`omnixa-agent-verify.scope` 重槽与 `omnixa-agent-verify-light.scope` 轻槽），各工作树共用，同一槽内不重叠执行；只读研究可并行。本机 E2E 使用 `--workers=1 --retries=0`。
- 活跃测试由 owning package 检查；先得到可信且可满足的行为红证，再最小修复并复验。已有等价 keeper 就扩展，不复制生产实现进测试。
- 一个可观察合同一个最强适用 owner。UI 行为沿 App keeper；宿主生命周期沿现有 host/graph component tests；纯领域/安全/编码由 owning module 证明，不重复覆盖。
- 不加 test-only production seams、flags、globals 或 data attributes，不用固定 sleep/timeout 等待并发完成。复用 Deferred、真实事件/状态与 Playwright readiness。
- 改公开 Protocol/Server HttpApi 后正式生成 Client，不手改 generated。执行前保护 WIP；Client `check:generated` 会先生成，不能当只读命令。
- typecheck 不证明运行行为；App 要另验 E2E 类型，Desktop typecheck 不覆盖测试文件。Protocol 没有 test 脚本，使用当前合同检查和相邻 Server 行为测试。

### 本机智能体验证

日常迭代先选能验证当前改动的最小范围：一个用例、一个测试文件或受影响包的类型检查。沿用包脚本的隔离和参数；不要把根 `check`、全仓构建或整套 E2E 当作每轮的本机步骤。

- **先定预算。** 本机验证用系统级限额约束命令及其子进程：限制 CPU、内存和总时长，禁止该任务使用 swap。启动前确认可用内存能覆盖任务上限和桌面预留。`--concurrency=1` 只减少任务并发，不能限制单个进程的内存。
- **按轻重分双槽。** 在支持 cgroup v2 的 Linux systemd 用户会话下，同一用户的各工作树共用两个固定槽位：
  - **重槽（`omnixa-agent-verify.scope`）**：用于 Playwright E2E、`typecheck`、构建、lint 及 `packages/core` 等重测试（典型预算 `MemoryMax=1.5G~2G`）。同一时刻只允许运行一个重任务。
  - **轻槽（`omnixa-agent-verify-light.scope`）**：专用于定向单文件纯单元测试（如 `i18n`、`ui`、`util`、`script` 等，硬限 `MemoryMax=512M`、`CPUQuota=100%`、`RuntimeMaxSec=30s`），可在重槽运行 E2E 时并行执行，但仍须通过启动前可用内存门禁（覆盖任务上限 + `2 GiB` 桌面预留）。
  - 任一目标槽被占用时不在该槽启动第二个任务；超时后终止该 scope 内的进程。只读文档检查可以直接运行。
- **到限即停。** 目标槽被占用、可用内存不足、超时或确认触及内存上限时，记录原因及已完成范围。未完成的范围不记为通过或用例失败。缩小到仍能验证改动的范围，或交由现有 CI 验证。没有可用的同等限额机制时，不降级为无限额的重验证。

下面用现有的 PR 工作流回归文件示范**轻槽**定向单测（重槽任务如 `typecheck` / E2E / `core` 测试则改用 `--unit=omnixa-agent-verify.scope` 并按实测调整 `MemoryMax` 与 `RuntimeMaxSec`）。先确认固定版本的 Bun 和依赖已就绪。CPU 上限（约 1 核）、384 MiB 内存上限、2 GiB 桌面预留和 30 秒总时长仅适用于这个示例；其他任务按实测和机器余量定预算。

```bash
(
  repo=$(git rev-parse --show-toplevel) || exit
  if ! awk '$1 == "MemAvailable:" { available = $2 } END { exit !(available >= (2048 + 384) * 1024) }' /proc/meminfo; then
    printf '%s\n' '验证未启动：可用内存不足以覆盖 384 MiB 测试预算和 2 GiB 桌面预留。' >&2
    exit 1
  fi
  systemd-run --user --scope --collect --unit=omnixa-agent-verify-light.scope \
    -p CPUQuota=100% -p MemoryMax=384M -p MemorySwapMax=0 -p OOMPolicy=kill \
    -p RuntimeMaxSec=30s -p TimeoutStopSec=2s \
    -- "$repo/script/bun" run --cwd="$repo/packages/script" test \
    "$repo/packages/script/src/pr-ci.test.ts" --max-concurrency=1
)
```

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

| 包/边界                                                      | 脚本与注意事项                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Schema、AI、Client、Codegen、Server、GUI extensions、Desktop | 各有 test/typecheck；使用 manifest 中自己的测试预算与条件                 |
| Client                                                       | `generate`；`check:generated` = generate + generated diff，具有写入副作用 |
| Protocol                                                     | `generate`、`check:generated`、typecheck；没有 test 脚本                  |
| App                                                          | `test:e2e:built` 需要匹配当前 production build，不可复用来源不明的端口    |
| Storybook                                                    | 当前无 test/typecheck 脚本；不能编造命令                                  |
| 根 lint                                                      | oxlint + GUI AST rules + SDK docs；不是纯增量命令                         |
| 根 lint:changed                                              | 核对指定基线和实际 GUI 覆盖范围，不代表 Core/Codegen 全量 lint            |

正式生成入口：

```bash
./script/bun run --cwd=packages/client generate
```

```bash
./script/bun run --cwd=packages/protocol check:generated
```

根 `check` 是全量 lint/typecheck 入口；`--concurrency=1` 只限制根 `typecheck` 调度的包任务数。全量 lint、类型检查、跨平台测试和 E2E 沿用 [CI 汇总检查](../.github/workflows/ci.yml) `Lint, Test, and Typecheck`。任务确需在本机跑全量时，先按[本机验证预算](#本机智能体验证)安排资源。禁止直接运行 `tsc`。

[pre-push](../.husky/pre-push) 默认在本机执行根 `typecheck`，推送前把它计入资源安排。资源不足时暂缓推送，不用参数或环境变量绕过检查。若要将这段全量检查移交 CI，先由维护者确认 `main` 必须经 PR 合并，且 CI 汇总检查已设为必需项；工作流定义本身不能证明分支保护已生效。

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

个人助手研究笔记本按成果分别验证：

- 文本问答：在 `packages/server/test/notebook.test.ts` 中让受控 HTTP 接收端先收到普通对照请求，再核对笔记请求的目的地、确切段落和发送次数。
- 简报：让同一接收端等到问答与简报两条请求都抵达才回复；核对各自的 Session/输入、相同选段、不同任务指令、保存前的空列表，以及保存重试的同一 ID。
- 问答卡：`packages/server/test/notebook-flashcards.test.ts` 按与选段相反的顺序返回两张卡，核对每卡段 ID。段号越界、答案空白、空组、非结构化或传输截断时，不得保存任何卡。
- 音频概览脚本：`packages/server/test/notebook-audio-script.test.ts` 核对每句的讲述人、正文和原段 ID；一行无有效出处或响应不完整时整份不可保存。生产 Web 从两份来源生成、保存，然后删掉其中一份并刷新，核对逐行引用及无媒体请求。

选段、翻面、切卡、脚本阅读、重试、显式保存与原文跳转走 App 首页回归。历史数据保留用 Core 迁移副本验证，不对个人实际资料库运行测试。

普通助手的混合引用分别由 [Server 回包测试](../packages/server/test/session-answer-source.test.ts) 和 [App 引用组件测试](../packages/app/component-tests/assistant-citations.spec.ts) 验证。先从个人知识库读取一行，再从回答分别定位知识行和笔记原段。删源、改名复用、同文歧义和迟到响应不得改指其他资料。

[首页回归](../packages/app/e2e/regression/home.spec.ts)从已保存的成果预览并确认转存，核对同名取消、丢回执后重试和刷新打开同一条目。预览版本改变时，首次确认须重新核对；已完成的同意图只返回原回执。[转存 HTTP 用例](../packages/server/test/notebook-promotion.test.ts)另核并发确认、实际库存与 Markdown 镜像。提醒通过[会话插件操作](../packages/app/component-tests/assistant-actions.spec.ts)区分新确认与重试，通过[服务重开](../packages/server/test/schedule-restart.test.ts)验证取消、离线补送和已读回读。

窄屏外壳由首页和[会话标题栏回归](../packages/app/e2e/regression/session-header.spec.ts)分别验证：不占位的左导航、图标与统计数值、键盘查看详情，以及切回宽屏后恢复原偏好。

排查「模型把工具调用写成正文」时，按同一次 Physical Attempt 对齐四项证据：请求实际发布的 `tools`、脱敏响应中 `content` 或 `tool_calls` 及结束原因、Runner 收到的事件、持久 `Tool.Called`。Core 的 [Chat SSE 对照测试](../packages/core/test/session-runner-recorded.test.ts)用同一个本地工具验证两种响应。缺少原始请求或响应时，不能从历史正文判定是哪一层生成了它。

验证本地文件写入的重启恢复，运行 [进程退出测试](../packages/core/test/session-write-restart.test.ts)。它在真实写入前、写入后尚未结算、成功结算后三处退出，再用新进程打开同一 SQLite 库，同时核对文件字节、实际写入次数和原调用结果。

某小节只关闭明确验证的合同；其余未交付范围在本地技术债账本登记，不能用技术债登记把核心功能算完成。

## 4. 真实桌面与环境保护

产品小节在源码/依赖/产物冻结且复审通过后，在隔离环境中验证真实 Electron 桌面与受控模型链；包级检查和受控模型不替代端到端桌面验证，真实模型也不替代可重复的 CAS/故障/取消测试。

先确认隔离 user-data、Home/config、数据库副本、端口、服务注册和当前 PID/产物身份。禁止默认通过 installed client 的 ensure 接管用户服务，不操作现用库或秘密。开启/重启/关闭隔离进程及真实 provider 的预算必须在具体任务授权内。

Linux x64 的个人助手混合引文从 [Desktop 隔离入口](../packages/desktop/scripts/test-assistant-sources-linux.sh)复验。先准备同源 dev 渠道的 `linux-unpacked` 包；从 `packages/desktop` 执行下列单包命令，结果目录必须尚不存在：

```bash
bash scripts/test-assistant-sources-linux.sh "$LINUX_UNPACKED" "$NEW_RESULTS_DIRECTORY"
```

[原生验收脚本](../packages/desktop/scripts/assistant-sources-linux.cjs)通过真实打包服务准备合成材料，从首页进入目标会话。分别在原笔记存在、删除并导入同名资料后，完全退出桌面和内置服务，再用同一临时资料目录重开。不写入预设路由，不拦截应用 API。对照 UI、出处响应、进程身份和未发送草稿；普通 Chat 首页另核零个人资料请求。每次只运行一个 Electron 实例，使用私有网络/PID 和临时 HOME，不使用已安装服务。回执与截图写入本次指定的隔离结果目录。

## 5. 性能与停止条件

遵循 [performance guide](../packages/app/e2e/performance/AGENTS.md)：production build、串行、同 runtime/fixture/硬件、原始样本、可选 profiling。基准只断言场景完成与指标采集，不设机器相关硬阈值，不用几次样本宣称统计显著性。

场景无法完成、指标缺失、功能回退、数据/权限/身份错误或源码产物不匹配为阻断。数值变慢需保留样本、定位瓶颈并由负责人记录是否接受及解除条件；性能预算如需新增，另作有依据的决定。

## 6. 资产与组合验证边界

五模式与候选审阅验证重点：定义/提供者/消费者配套、来源版本/依赖、卸载/取消/迟到响应、候选不执行、确认/CAS 保存不自动安装授权挂载、显式采用/旧组合保护、权限变化逐次、引用删除与持久/live 轨迹身份。Scope 回收不能证明外部副作用撤销，fork/resume 不是确定性重执行。

配置/能力诊断先本地 Schema 与来源检查，真实 provider preflight 显式授权预算，不默认在启动发网络请求。MIT、审批或沙箱不作为绝对隔离证据，不引入机器相关硬阈值。

## 7. 文档-only 与发布

文档-only 检查路径/标题锚点、协议冲突、manifest/源码事实、任务状态与允许文件差异；既有脏文件用修改前后核对隔离本轮变更。禁止为得到 green 执行生成、安装、桌面或产品测试。文档通过不表示功能通过。

最终从已提交源码或明确交付补丁重建同源 Desktop/CLI，核对支持平台、服务/数据版本与更新失败恢复。代码回退不保证升级后的库可回退。提交/推送/PR/发布与用户数据变更仍需独立明确授权。

桌面发版先绑定完整的 `main` 提交 SHA。若版本号领先于最新正式版，先查同版本草稿与构建记录；没有候选产物时，从通过 CI 的 `main` 手动运行 `publish`，显式填写原版本号，生成 `desktop-draft`。不要移动已有标签，也不要为了补发跳一个版本。

发布正文按 `.github/RELEASE_NOTES_TEMPLATE.md` 编写：`## English` 在前，`## 中文` 在后，每条变更一一对应。传入 `release_notes` 时不调用模型。未传入时，受限的纯文本翻译与打包并行；额度不足或返回未翻译正文时，安装包保留在草稿中。用 `release-notes`（同版本、同 SHA，可传审定正文）修复后重跑失败的发布门禁。核对两种语言的语义、安装包、更新元数据和同源摘要，再公开；历史版本修正文案不会重新打包。

普通 PR 修改标题或正文时，由独立的 PR 编辑工作流分类，并运行 PR 规范检查；不创建新的产品 `CI` 检查套件，也不取消正在运行的产品检查。GitHub 按每个工作流最新的检查套件判断必需状态，仅修改或跳过 job 名称不能隔离两次运行。

更换目标分支、编辑发布候选或遇到未知编辑字段时，编辑工作流在普通 `pull_request` 上复用完整产品 CI。必需的 `check-compliance` 从受信工作流版本核对 GitHub 记录的合并父提交和同一次运行的六项实际结果。之后再改正文不能清除目标变更的失败。找不到对应验证时，更新分支或关闭后重新打开原 PR；重新打开会运行全量。上述检查不向分支保护写状态，也不在 `pull_request_target` 中执行候选代码。

合并预览相对目标提交的非空差异完全限于根目录 `README.md`、`README.zh.md` 时，CI 使用仓库固定版本的 Bun 验证两份文档中的仓内链接、图片路径和 Markdown 锚点，不安装工作区依赖，也不请求外部徽章站点。四个具名平台任务显示为跳过；汇总门禁要求文档检查成功。其他改动（包括测试、其他 Markdown、混合改动）、版本候选 `release-candidate`、主干推送和手动运行保留完整检查。路由策略取自目标分支；未部署策略时默认全量。
