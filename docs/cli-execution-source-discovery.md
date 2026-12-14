# CLI 执行来源检索与模型目录方案

**状态：技术审查有条件通过。** 下文方案以 2026-12-13 的实现为基线，交付情况见文末的[实施状态](#实施状态2026-12-14)。本文批准的是分阶段实施方案；代码改动、真实 CLI/模型调用、服务替换、提交和远程操作仍按各自授权与仓库门禁执行。

## 设计结论（实施前）

输入框中的第三方 CLI 模型目录来自适配器的 `inspect()`，不是本机 CLI 实时目录。Claude Code 和 Codex 适配器目前只检查命令是否在 PATH 中，却返回写在源码里的模型数组；其余已安装 Agent 不会自动成为卡片，因为 Core 只注册 Omnixa、Claude Code 和 Codex 三个来源。

建议把设置页改为**对当前连接的 Omnixa Server 执行显式检索**，并在首期支持 Claude Code、Codex、Google Antigravity CLI（`agy`）和 OpenCode。检索只调用各来源已实现的版本、账户/配置及模型目录接口，不发起模型推理，不自动启用来源。模型目录按 CLI 当前配置返回；OpenCode 还要按 Session 的项目目录读取。Composer 继续按来源分组，显示 CLI 品牌与模型身份。

本文按 Google 官方命令参考把 `agy` 解释为 Google Antigravity CLI。

按 **Z.ai ZCode Desktop** 理解的桌面端放在后续评估阶段。它有独立 CLI 和自有 app-server 协议，但 Desktop 安装不等于 Server 可调用的 `zcode` 命令，也不等于共享了 Desktop 的登录态和模型目录。

审查意见为**有条件通过**。方案的根因判断与分阶段方向符合当前 V2 所有权：Schema/Protocol 定义公开合同，Core 持有发现与执行状态，Server 负责受 Location 约束的调用，App 只呈现结果。具体审批条件列在文末。

## 实施前的问题与证据

| 观察到的问题                             | 当前实现                                                                                                                                                                                                                                                                                    | 结论                                                                                                 |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 只显示 Claude Code、Codex 两个第三方来源 | Core 默认只注册 Omnixa、Claude Code、Codex；没有扫描任意 Agent 的通用来源                                                                                                                                                                                                                   | 其他程序已安装不等于有可执行适配器，因此不会生成卡片                                                 |
| Claude 与 Codex 模型过时                 | [内建适配器](../packages/core/src/execution-source/builtins.ts)在 `inspect()` 返回固定模型数组；当前数组包含 `claude-sonnet-4-6`、`claude-opus-4-6`、`claude-haiku-4-5` 和 `gpt-5.3-codex`、`gpt-5.2-codex`                                                                                 | 当前选择器没有对齐 PATH 中实际 CLI 的模型目录；上游新增、改名或移除模型不会自动反映                  |
| 设置页“刷新”不能刷新 CLI 模型            | [设置页](../packages/app/src/settings/providers/extensions.tsx)的刷新动作只重新同步现有 catalog 和偏好设置                                                                                                                                                                                  | 需要新的显式发现操作，不能把 GET 列表刷新称作重新检测                                                |
| 上下文看起来没传过去                     | [交接器](../packages/core/src/execution-source/handoff.ts)会传递共享对话文本，但会摘要工具结果，排除私有推理，并受 32,000 字符预算和附件能力约束。[外部执行分支](../packages/core/src/session/runner/llm.ts)还跳过了正常路径的初始指令准备，没有向 `tryDrainExternal` 传 `instructionsText` | CLI 具备接收上下文的能力；当前指令缺口是 Omnixa 接线问题，历史交接则是有明确能力与预算边界的有损转换 |
| 没有逐字流式输出                         | Claude 与 Codex adapter 已有文本增量回调，但 [外部执行器](../packages/core/src/execution-source/external-runner.ts)没有把回调接入 `execute()`；完成后才发布一条完整的 `ExternalMessageRecorded`。Claude SDK 还没有启用并读取部分消息事件                                                    | 这是 Omnixa 外部执行事件链缺口，不代表 CLI 只能一次性返回                                            |

仓库已有模型描述字段 `id`、`name`、`modelProvider`、默认标记和 effort 选项；`CatalogEntry` 已包含来源、能力、实例、CLI/协议版本。Codex app-server adapter 也已有 `model/list` 解析代码，但当前卡片目录未使用它。Claude SDK 类型提供 `supportedModels()`，当前内建目录同样没有调用它。

Composer 已按执行来源分组；模型行已有来源图标与模型名，当前选择标签也有来源图标及来源/模型短名。改版的工作重点是把完整模型 ID 和底层 provider 放到次级信息中，并补齐新来源的品牌映射，而不是重新发明分组方式。

设置页自动读取的 registry list 受“不得启动原生进程”约束。因此不能直接在 Composer 的 GET 查询中启动 `agy`、`opencode` 或其他 CLI 来列目录。

## 目标产品行为

1. 设置页按当前 Server 显示“检索此 Server 上已支持的 CLI”。远程 Server 的检索、配置读取和执行全部发生在 Server 所在机器，不读取连接客户端机器的 PATH、文件或桌面登录态。
2. 检索只遍历 Omnixa 已支持的适配器与固定命令，不枚举任意 PATH 程序，不执行未知 Agent。发现和检索结果不会自动启用来源。
3. 每个来源显示安装/命令状态、CLI 与协议版本、账户或配置状态、已发现模型数、上次成功时间及失败原因。凭据原文不进入 API 响应或日志。
4. 明确标记模型列表的事实层级：**CLI/本地配置报告的目录**不等于**账号对每个模型的权限已验证**。设置检索不发送生成请求。实际运行后，以运行回报的 provider/model 记录作为本次解析结果。
5. 成功检索后，输入框只显示该来源当前目录提供的模型和明确的默认选项；检索失败时显示最后一次成功目录并标成过期，或在无历史目录时显示无可用目录。绝不退回一份看似实时的硬编码目录。
6. 检索和启用是两个动作。来源被发现且目录成功后，用户仍通过现有开关决定它是否出现在 Composer。

### 设置页和输入框

设置页主按钮命名建议为“检索已支持的 CLI”或“重新检索当前 Server”，让用户知道目标是 Server 主机。每个来源的状态至少包括：未检索、检索中、已发现、未安装、需要登录/配置、目录读取失败、使用过期目录。检索不要求用户先进入登录流程；若 CLI 本身尚未认证，只显示其可读状态和恢复提示。

输入框模型菜单按执行来源分组。每个模型行左侧固定显示**CLI 品牌图标**，旁边以模型显示名作为主文本；次行显示完整 model ID 和底层 provider（若 CLI 提供）。例如 Antigravity CLI 返回 Claude 模型时，来源图标仍是 Antigravity，副信息显示 Anthropic。模型名称不能只靠图标判断。

输入框当前选择标签显示“CLI 品牌 · 模型名”，鼠标提示或次级文本给出 provider 和 model ID。默认选项写成“跟随 `<CLI>` 默认模型”，不以默认项替代其他模型。若来源支持自定义模型 ID，自定义项也必须保留来源品牌，并明确标成自定义。未知品牌有通用图标和来源全名回退。

## 模型发现和目录契约

复用 `ExecutionSource.ModelDescriptor`，不再在 App 中维护第三方模型常量。最小字段为原始 `id`、显示名 `name`、底层 `modelProvider`、`isDefault`、`supportedEfforts` 和 `defaultEffort`。源 CLI 提供什么 ID 就保留什么 ID；不把展示别名写回执行请求。

现有 `CatalogEntry` 每个来源只有一份 `models[]`，但选择器可按不同连接实例运行。目录快照必须带来源贡献、连接实例/配置身份和 `Location.Ref`；Composer 按当前选择的来源、连接和 Location 取目录。不能把不同账户或不同项目的模型列表合并进同一个来源级 `models[]`。

现有 `CatalogEntry` 没有发现时间、目录新鲜度和最近错误。建议目录快照增加发现状态：`not_checked`、`ready`、`stale`、`failed`，附 `checkedAt`、来源版本与面向用户的诊断。Core 的 `ExecutionSourceRegistry` 持有最后一次成功目录；缓存键包含来源贡献、连接实例/配置身份及 `Location.Ref`。OpenCode 目录必须按项目 cwd/项目配置区分，不能做全 Server 单例缓存。成功刷新替换快照；失败保留上次成功数据并置 `stale`，没有旧数据则置 `failed` 且返回空目录。

显式发现建议通过新的 Location-scoped `POST /api/execution-source/:sourceID/discover` 完成，由 Server 把当前 Server 与 `Location.Ref` 交给注册适配器并更新 Core 目录快照。设置页显示检索目标；OpenCode 需要项目 cwd，无项目 Location 时先要求选工作区，不能静默使用 Server 进程 cwd。`GET /api/execution-source` 只返回缓存和轻量状态，不启动子进程。发现响应无论成功或失败都返回可展示的目录状态；HTTP 错误留给连接失败、无权访问或非法请求等传输问题。调用必须走已注册适配器的固定可执行文件和参数，不能接受客户端提供的任意命令行，并设置超时、取消、输出上限和错误脱敏。

目前 Protocol 已有 Location-scoped list、enabled toggle 和实例管理，没有发现操作。若新增公开操作，按项目合同先改 Schema/Protocol/Server，再从 `packages/client` 运行正式生成，不手改生成文件。

目录快照使用独立、版本化的存储键，或提供明确的兼容迁移。当前 `execution_source:settings:v1` 只定义 `disabled` 与 `instances`；解码失败会回退默认值，直接扩展旧结构可能导致旧设置被静默丢弃。检索成功后发布现有 `execution_source.catalog.changed`，并验证旧设置仍可读、快照在 Server 重启后仍可读。

### 首期适配器

| 来源                     | 目录来源                                                                                                                                                                 | 执行/流式协议                                                                                                         | 需在 UI 中说清的限制                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code              | 用 PATH 解析到的本机 `claude` 版本。Agent SDK 的 `supportedModels()` 能返回模型目录；要和用户安装的 CLI 对齐，SDK 必须显式指向该可执行文件，不能默认使用 SDK 自带 binary | 继续使用锁定版本 Claude Agent SDK（当前仓库为 0.3.220）；启用 `includePartialMessages` 并解析 `stream_event` 文本增量 | SDK 报出的目录不作为账号逐模型 entitlement 证明；不执行推理验证。实施前验证 `supportedModels()` 与 PATH 中实际 CLI 的绑定方式及无 prompt 检索是否不触发生成                              |
| Codex                    | 使用 app-server `model/list` 返回的 model ID、显示名、effort 与默认项；移除静态模型数组                                                                                  | 继续使用 Codex app-server 和 `item/agentMessage/delta`                                                                | OpenAI 文档指出某些配置返回 bundled catalog；标成 CLI catalog，实际访问权限由真实运行结果确认                                                                                            |
| Antigravity CLI（`agy`） | 使用官方 `agy models` 按当前登录账户列出的模型目录；实施前固定支持版本并验证其输出格式。官方 CLI Reference 没承诺 `agy models --json`，不可臆造该 flag                   | 首选官方 `agy acp` 的 stdio/JSON-RPC 会话协议，使用其模型与流式更新能力                                               | 目录查询可能需要当前 CLI 账户/网络；检索只读目录，不发起模型生成。发现失败时不显示旧静态列表                                                                                             |
| OpenCode                 | 在当前 Location 的项目 cwd 下运行官方 `opencode models --standalone`，读取该项目启用且当前配置可见的目录；私有 Server 避免复用或启动共享后台服务                         | 首选官方 `opencode acp`，按项目 cwd 建立会话并消费标准更新                                                            | provider 配置与凭据可能因项目不同；设置页无项目 Location 时提示选择工作区。普通 prompt 的 ACP 增量已按固定源码核对；v2.5.1 本机 wire 实测中 slash command 提前结束，因此保持 unsupported |

四个 adapter 的 `inspect()` 保持轻量，不承载 CLI 子进程查询。新增长期支持版本范围和无副作用目录读取方式；协议启动失败、CLI 升级或未知输出格式都变成显式诊断。

## 上下文与流式修复

### 上下文交接

外部执行分支应复用 Session 正常路径的 instruction preparation，在任何外部 CLI 执行前读取并传递 Omnixa 指令基线和当前指令更新。保持 `InstructionState.prepare` 的初始指令阻塞语义；初始指令未完成时，当前输入继续待处理，不发往 CLI。把合并后的指令经现有 `ExecutionRunInput.instructionsText` 送入各 adapter 的原生 system/developer 指令入口。

当前 `SessionExternalRunner.tryDrainExternal` 已接收 `instructionsText`，且 Claude/Codex adapter 已分别将它送到 system/developer 指令字段；缺口在 `SessionRunner` 的外部分支先于 `prepareContext` 执行，调用时没有准备或传入指令。修复应复用现有 `prepareContext`/`InstructionState.prepare` 所属流程，并保留初始指令未完成时不投递输入的语义。

共享消息交接继续沿 `HandoffPlan`：对话文本和系统更新按序传递，工具调用只给结果摘要、不重放历史工具；目标 CLI 不接收其他 CLI 的私有推理状态。超过 32,000 字符的历史和不支持的附件继续按当前预算/能力边界省略。每次交接 receipt 将 included message IDs、交接策略、被省略内容和原因呈现在执行详情中，使用户能判断目标 CLI 实际收到什么。

### 流式显示

把 adapter 的 `onText(delta)` 接到 Session 实时事件链。Claude/Codex adapter 已有增量回调，但 `tryDrainExternal` 当前未传 `onText`；此外，执行结束后才分配 `assistantMessageID`。现有 `session.text.started/delta/ended` 按 ID 更新已存在的消息，缺少消息时会忽略更新，不会创建占位消息。

执行前必须分配稳定的 `assistantMessageID`，持久化创建带执行来源和请求模型身份的 assistant 占位消息，再用同一 ID 发布实时增量。结算事件必须更新该消息，保存最终完整文本、resolved provider/model、usage、完成/错误状态及时间，不能造成重复插入。当前 `ExternalMessageRecorded` 投影调用 `insertMessage`，语义是插入而非更新；因此它不能在同 ID 占位消息存在时直接复用作结算。实施时需明确最窄的持久创建与结算事件/投影合同，再决定是否扩展 Schema。

失败、unknown、用户取消、Server 关闭和崩溃恢复都要结束或恢复占位状态。临时 delta 不参与事件回放，最终完整消息必须有持久事实支撑；unknown 沿用现有不盲目重发规则。最终结算以完整文本为准，确保已显示的增量与消息历史一致。

Claude adapter 额外开启 `includePartialMessages` 并解析 SDK `stream_event` 文本增量。Codex 使用已实现的 `item/agentMessage/delta`。OpenCode 与 Antigravity 通过 ACP `session/update` 映射到相同 Omnixa 增量路径。没有增量能力的来源仍在结束时显示最终结果，并在能力目录里标为 unsupported/unverified。

## OpenCode 上游流式实现核对

本方案按 OpenCode 固定源码版本 `d58ab5d78c49caef4aa27b64f48f6cb85b2e1510` 核对普通 ACP prompt 路径。Session runner 将文本增量作为临时事件按约 100ms 合并发送，文本段结束时先 flush 尾批，再发布完整文本事件。ACP turn 先订阅 Session 事件并启动消费者，再提交 prompt、消费到终态；translator 将文本增量映射为带 message ID 的 `agent_message_chunk`，connection 通过 `session/update` 通知 ACP 客户端。

源码链接固定到该提交：[文本事件发布](https://github.com/anomalyco/opencode/blob/d58ab5d78c49caef4aa27b64f48f6cb85b2e1510/packages/core/src/session/runner/publish-stream-event.ts)、[事件定义](https://github.com/anomalyco/opencode/blob/d58ab5d78c49caef4aa27b64f48f6cb85b2e1510/packages/schema/src/session-event.ts)、[ACP turn](https://github.com/anomalyco/opencode/blob/d58ab5d78c49caef4aa27b64f48f6cb85b2e1510/packages/cli/src/acp/turn.ts)、[ACP 翻译](https://github.com/anomalyco/opencode/blob/d58ab5d78c49caef4aa27b64f48f6cb85b2e1510/packages/cli/src/acp/translate.ts)、[ACP 通知](https://github.com/anomalyco/opencode/blob/d58ab5d78c49caef4aa27b64f48f6cb85b2e1510/packages/cli/src/acp/connection.ts)。

`session/prompt` 响应和 `session/update` 通知是 ACP 上两类独立消息。客户端若只等待 prompt 的最终响应、不消费通知，就会表现为结束后一次性显示。Omnixa 的 ACP adapter 通过 `onUpdate` 和 `textChunk()` 收集通知；外部 Session runner 在 prompt 前启动消费者，将增量写入同一 assistant 消息，并在终态 drain 尾批后结算。普通 prompt 的 wire 复验覆盖该路径。

slash command 需要单独看待。上述固定提交的 command 分支会在提交 command 后提前返回，不等待已启动的事件消费者。OpenCode 的 [issue #53914](https://github.com/anomalyco/opencode/issues/53914) 和 [issue #63096](https://github.com/anomalyco/opencode/issues/63096) 记录了较早版本的 ACP 结束时序问题。[PR #63097](https://github.com/anomalyco/opencode/pull/63097) 提议让长任务注册命令跨多个执行周期保持流式，并处理 Markdown/template 命令的启动竞态；方案使用固定 500ms 的启动 grace，超过该窗口才开始执行的 prompt 仍可能静默结束，更完整的显式 command outcome 与 inbox ID 方案见较早的 [PR #49208](https://github.com/anomalyco/opencode/pull/49208)；该 PR 于 2026-10-15 被自动清理关闭，属于设计证据，不代表已合入发行版。[PR #68373](https://github.com/anomalyco/opencode/pull/68373) 处理 slash command 启动后的首轮输出，并明确后续执行周期仍未覆盖；2026-12-08 的复现记录报告 v2.4.5 仍有首轮输出问题。截至 2026-12-14，最新正式版为 [v2.5.1](https://github.com/anomalyco/opencode/releases/tag/v2.5.1)，两个 PR 仍未合并；除上述固定源码与历史资料外，本机已对 v2.5.1 做独立 ACP wire 实测：普通 prompt 连续两轮均按序收到三段文本并正常结束，首段到达后取消也正常返回 cancelled。相同 fixture 对注册 slash command 与项目 Markdown/template 命令各连续执行两轮，并将本地模型请求延迟约 800ms；四次调用均在约 830ms 先收到无文本 end_turn，约 870ms 才到达本地模型服务，说明命令结果可能在实际生成前已经被 ACP 提前结算。带 slash command 的取消也在模型请求前提前 end_turn。因此 v2.5.1 的长任务 slash command 已实测不满足支持要求，继续标记 unsupported；普通 prompt 流式与取消通过不改变此结论。OpenCode 发布门仍须分别覆盖普通 prompt、长任务注册命令、项目 Markdown/template 命令的启动竞态（包括晚于上游提议的 500ms grace 才启动）、连续执行周期、最终 drain 和取消；slash command 只有在修复版本通过这些检查后才可重新评估。

## ZCode：后续有条件评估

官方仓库当前有独立 `zcode` CLI，支持 headless prompt、resume、附件和 `stream-json`。CLI 单独构建/安装；官网 Desktop 安装说明没有承诺将 standalone `zcode` 加入 PATH。ZCode CLI 的 `app-server` 是 ZCode 自有 stdio NDJSON 协议，不是 ACP；当前 CLI Reference 没有文档化的模型列表命令。Desktop 的 provider/model registry 由 Host 同步到 workspace，独立 CLI 的配置、登录态与模型目录不一定等同 Desktop。

因此后续评估按两条路径分开：

1. **用户另行安装官方 CLI：** 实测 PATH 命令、provider/model 配置、凭据身份和模型发现接口；没有官方可读目录接口前，不承诺动态目录对齐。
2. **只有 Desktop 安装：** 先验证目标 Server 与 Desktop 是否同机同 OS 用户，应用 bundle 是否提供可独立调用且版本稳定的 Agent runtime，以及 Host 凭据和模型 registry 是否有受支持访问口。若需要直接对接自有 app-server，明确它不是稳定 ACP 契约并估算每版本维护成本；远端 Server 要另做 Desktop↔Server bridge。

仅发现 ZCode Desktop 应用只代表“安装过应用”，不能将它显示成可启用执行来源。通过产品与协议评估后再决定是否立项。

## 实施顺序与验收门

### 阶段一：修正共享执行闭环

- 补齐 `SessionRunner` 到外部 Runner 的初始指令准备和传递。
- 将 `onText` 贯通 `ExternalRunner` 到 Session 临时流事件和 Composer/Timeline 视图；修复 Claude partial event。
- 复用 handoff receipt 展示消息/附件省略详情。

**验收：** Claude 与 Codex 的慢速输出能逐段显示，取消与异常能结束占位状态，最终仅有一条持久 assistant 消息；新 Session 首次外部调用能收到 Omnixa 指令；跨 CLI 返回共享历史，超预算/附件缺失能显示明确 receipt。

### 阶段二：模型目录发现基建

- 增加目录状态/时间戳的 Schema 和 Core registry 快照 owner。
- 增加显式 discovery Protocol/Server 操作、错误语义与 Client 生成。
- 将设置页刷新改成“重新检索”，保留独立启用开关；区分 catalog refresh 与轻量 GET。

**验收：** 页面连接和 Composer catalog GET 不启动 CLI；只点击检索时才运行支持的查询；成功更新模型快照，失败保留最后成功版本并标过期；重启 Server 后能读取上次快照；不记录或返回凭据。

### 阶段三：四个首期 CLI 适配器与模型选择器

- 先以动态目录替换 Claude/Codex 常量，再加入 agy、OpenCode 的注册、版本识别、目录读取和执行协议。
- 目录刷新先检测 Server 主机上的实际 CLI/SDK 版本，再调用目录接口；目录接口及其输出必须通过当前解析/Schema 校验。模型目录读取与运行支持版本分开：目录快照记录检测版本，未经验证的执行版本仍由运行适配器拒绝，不自动升级 CLI 或放宽执行协议。
- 模型选择器显示来源品牌、模型名、完整 ID/provider；模型选择仍存来源身份和精确模型 ID。
- OpenCode 目录按项目 Location 取值；Codex/agy 的发现状态区分 CLI 报告目录与实际运行可达性。

**验收：** 与每个本机 CLI 的模型枚举逐项比对，新增/删除/改名在刷新后同步；不同 OpenCode 项目显示各自目录；默认选项、effort 和模型 provider 映射正确；同名模型能通过来源品牌区分；不存在被硬编码旧列表静默兜底的路径。OpenCode 必须分别通过普通 prompt、长任务注册命令与 Markdown/template 命令的 ACP wire 测试；未通过的命令能力标为 unsupported，不能由普通 prompt 的流式结果推定支持。

### 阶段四：端到端发布验收

- 在 Omnixa Server 所在机器分别安装/缺失/认证过期/升级四种 CLI，完成发现、启用、选模型、首次运行、恢复已有来源、跨来源 handoff 与取消。
- 验证本机 Server 和远程 Server 的发现目标；远程连接时仅检索远程 Server 主机。
- 对每个 adapter 记录支持的 resume、context、附件、permission、cancel、stream、usage 能力；UI 只开放已验证能力。

**发布门：** 四个来源的模型目录、运行时 resolved provider/model、输入上下文、流式文本和最终 durable 消息形成同一条可追溯链。任何只有静态目录、未接指令、执行无流式回执或模型来源标识不清的适配器不进入“可启用”列表。

## 计划审查对应的测试与合同

| 验证层                | 现有 keeper / 合同                                                                                                                                                                                                                               | 本计划需要补足的断言                                                                                                                                                                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema / Session 事件 | `packages/schema/src/session-event.ts`、`packages/schema/test/event-manifest.test.ts`                                                                                                                                                            | 若新增占位/结算事件，验证事件持久性、版本清单、回放与兼容边界；delta 仍保持临时事件                                                                                                                                                                                                                       |
| Core adapter 协议     | `packages/core/test/claude-main-session.test.ts`、`packages/core/test/codex-main-session.test.ts`、`packages/core/test/acp-client.test.ts`、`packages/core/test/cli-acp-adapter.test.ts`                                                         | Claude 验证 `includePartialMessages`/`stream_event` 和最终帧去重；Codex 验证 model/list 与 delta；为执行来源 ACP adapter 增加订阅先于 prompt、首段 delta 不丢、等待终态 drain，以及长任务注册命令和 Markdown/template 命令的启动竞态（包含晚于 500ms grace 的延迟）、连续执行周期与取消 wire 测试         |
| Core 执行与生命周期   | `packages/core/test/execution-source-lifecycle.test.ts`、`packages/core/test/session-execution-source-closure.test.ts`、`packages/core/test/session-execution-source-scenarios.test.ts`、`packages/core/test/session-runner-tool-events.test.ts` | 验证按来源/连接/Location 的目录隔离、旧设置兼容、指令交接、同 ID 占位/增量/结算，以及失败、unknown、取消、关闭和恢复路径                                                                                                                                                                                  |
| Protocol / Client     | `packages/protocol/src/groups/execution-source.ts` 及 Protocol 包合同测试；`packages/client` 生成流程                                                                                                                                            | 验证 Location 目标、发现请求与结果 Schema、OpenAPI 合同；公开 API 改动后运行 `bun run generate`，不编辑生成文件                                                                                                                                                                                           |
| Server                | `packages/server/test/execution-source.test.ts`                                                                                                                                                                                                  | 验证只有显式发现才启动受支持 CLI，GET 不启动进程，发现目标为请求 Location，目录重启持久化与错误脱敏                                                                                                                                                                                                       |
| App / Timeline        | `packages/app/e2e/regression/settings.spec.ts`、`packages/app/src/composer/execution-source.test.ts`、`packages/app/e2e/regression/timeline-stream.spec.ts`                                                                                      | 验证检索状态/目标/过期目录、模型品牌与完整 ID、增量即时呈现、终态结算无重复消息、取消与错误收尾。OpenCode ACP 额外测试普通文本、长任务注册命令、已加载项目 Markdown/template 命令的启动竞态（包含晚于 500ms grace 的延迟）、连续执行周期、最终 drain 和取消；改 Timeline 前记录并比较 production 性能基线 |

上述文件是测试归属和扩展位置，不表示这些新行为已有测试覆盖。实施批次按 `docs/testing.md` 的本机验证协议运行对应包检查；本次计划审查只读核对了代码与测试，不执行测试。

## 主要依据

### 仓库协议、架构与审查方法

- [CLAUDE.md 执行协议](../CLAUDE.md)、[V2 Session 语义](../specs/v2/session.md)、[V2 Event Stream 架构](../specs/v2/event-stream-architecture.md)。
- [V2 扩展中心职责与合同](../specs/v2/extension-center.md)、[Catalog/配置/插件生命周期](../specs/v2/catalog-config-plugin-lifecycle.md)、[本机测试与验证规则](./testing.md)。
- [根目录 AGENTS.md](../AGENTS.md)、[Core 工具目录规则](../packages/core/src/tool/AGENTS.md)、[Schema](../packages/schema/AGENTS.md)、[App](../packages/app/AGENTS.md)、[Session UI](../packages/session-ui/AGENTS.md)、[E2E](../packages/app/e2e/AGENTS.md) 的规则。
- 本次采用 `spec-to-code-compliance` 技能做合同与代码对照；它是审查方法，不替代仓库合同。

### 仓库当前实现

- [执行来源注册](../packages/core/src/plugin/execution-source.ts)、[内建适配器](../packages/core/src/execution-source/builtins.ts)、[来源 Registry](../packages/core/src/execution-source/registry.ts)。
- [执行来源 Schema](../packages/schema/src/execution-source.ts)、[Protocol endpoints](../packages/protocol/src/groups/execution-source.ts)、[Server handlers](../packages/server/src/handlers/execution-source.ts)。
- [SessionRunner 外部 dispatch](../packages/core/src/session/runner/llm.ts)、[handoff 生成](../packages/core/src/execution-source/handoff.ts)、[外部执行与结算](../packages/core/src/execution-source/external-runner.ts)。
- [Claude SDK adapter](../packages/core/src/tool/claude-code-sdk.ts)、[Codex app-server adapter](../packages/core/src/tool/codex-app-server.ts)、[ACP client adapter](../packages/core/src/tool/acp.ts)。
- [设置来源页](../packages/app/src/settings/providers/extensions.tsx)、[Composer 来源与模型列表](../packages/app/src/composer/execution-source-control.tsx)、[Composer 选择标签](../packages/app/src/composer/composer.tsx)、[品牌图标映射](../packages/app/src/providers/models/execution-source-icon.tsx)。

### 官方 CLI/协议资料

- Google Antigravity：[CLI Reference](https://antigravity.google/docs/cli/reference/)、[Models](https://antigravity.google/docs/models/)、[ACP](https://antigravity.google/docs/cli/acp/)。
- Claude Code：[Agent SDK for TypeScript](https://code.claude.com/docs/en/agent-sdk/typescript)。
- OpenAI Codex：[App Server](https://learn.chatgpt.com/docs/app-server)、[Codex app-server 与 ChatGPT 登录说明](https://developers.openai.com/siwc/token-sharing-open-source/codex-app-server)。
- OpenCode：[CLI commands](https://opencode.ai/docs/cli/commands/)、[Models](https://opencode.ai/docs/models/)、[ACP](https://opencode.ai/docs/cli/acp/)。
- OpenCode ACP 已知缺陷与修复进展：[issue #53914](https://github.com/anomalyco/opencode/issues/53914)、[issue #63096](https://github.com/anomalyco/opencode/issues/63096)、[PR #63097](https://github.com/anomalyco/opencode/pull/63097)、[PR #68373](https://github.com/anomalyco/opencode/pull/68373)、[issue #54371](https://github.com/anomalyco/opencode/issues/54371)、[PR #49208](https://github.com/anomalyco/opencode/pull/49208)、[releases](https://github.com/anomalyco/opencode/releases)。
- ZCode：[官方仓库](https://github.com/zai-org/ZCode)、[CLI 使用指南](https://github.com/zai-org/ZCode/tree/main/apps/zcode-cli/docs/usage)、[Desktop↔CLI 协议](https://github.com/zai-org/ZCode/blob/main/docs/zcode-protocol.md)、[安装说明](https://zcode.z.ai/en/docs/install)。

## 审批结论与实施前门槛

本计划**有条件通过**，可按阶段进入实施。开始改动前，首个设计批次必须在 Schema/Protocol/Core 之间明确目录快照身份与持久化合同；开始流式改动前，必须确定外部 assistant 消息的持久创建、最终更新和异常恢复语义。OpenCode v2.5.1 的 slash command 能力已由本机 wire 测试确认不满足长任务生命周期要求，必须标记 unsupported。重新启用前，修复版本必须通过普通 prompt、长任务注册命令和项目 Markdown/template 命令的启动竞态（包含晚于 500ms grace 的延迟）、连续执行周期、最终 drain 与取消 wire 测试；不能由普通 prompt 流式成功推定 slash command 支持。其余阶段依赖按表验收，不允许用静态模型数组、无指令上下文、只在结束时显示结果或模型来源不明的实现关闭发布门。

## 实施状态（2026-12-14）

首期实现已落地：Claude Code、Codex、Antigravity CLI 与 OpenCode 的目录检索由显式 Server 操作触发；按 Location 和连接身份保存快照，刷新失败保留最后成功目录并标记 stale；Composer、设置页与 TUI 使用目录快照选择模型。外部执行复用 Session 指令准备，持久化单一 assistant 消息的增量与终态，并在 Server 重启后将未决执行恢复为 unknown，避免自动重放。Protocol 与 Client 生成结果已更新。

插件扩展路径已补齐：Effect 与 Promise 来源贡献都可选实现 `discover`；Promise 桥接会转发 `AbortSignal`，并将未知异常归一为 `read_failed`，已知目录错误保留其合同值。Registry 将来源替换/卸载与目录快照提交串行化；已撤销来源的迟到结果不会覆盖目录快照。Claude 目录检索先探测当前可执行文件的版本，再将同一可执行文件交给 Agent SDK；旧版初始化响应缺少 CLI 版本字段时采用该探测值，有版本不匹配时拒绝发布目录。

### 四个 CLI 的真实验证

在隔离项目、Server 数据库和 Chromium 会话中，从设置页检索目录，在 Composer 选择模型并发送一条普通文本提示。四条链路都收到了预期回复，每次只生成一条用户消息和一条助手消息，执行状态为 `completed`。重启隔离 Server 后，消息、原生绑定和运行身份保持一致。下表的目录规模只代表测试时的 CLI 配置。

| CLI                    | 目录和选择                                                          | 运行回报                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code 2.1.300    | SDK 列出 5 个选项，选择 `sonnet`                                    | 通过 DeepSeek 的 Anthropic 兼容接口解析为 `deepseek-v4-flash`。SDK 隔离设置下的默认登录曾失败，验证使用显式配置，未放宽配置隔离。 |
| Codex 0.162.1          | 隔离配置的 `model/list` 返回 `deepseek-v4-flash`                    | 通过 DeepSeek Responses 接口运行，回报 `deepseek` 和 `deepseek-v4-flash`。                                                        |
| Antigravity CLI 1.5.30 | `agy models` 列出 20 个模型，手动启用并选择 `gemini-4-hydrogen-low` | Google 服务完成请求。ACP 分别通知模型和思考级别时，仅当组合 ID 出现在本次原生会话公布的目录中才还原完整 ID。                      |
| OpenCode 2.5.1         | 项目目录列出 `deepseek-1/deepseek-v4-flash`                         | 直连 DeepSeek，保留 CLI 报告的配置名 `deepseek-1` 和完整模型 ID。                                                                 |

Claude 受管连接使用指定供应商。原生连接按已知官方地址识别 Anthropic 或 DeepSeek，未知网关保留未确定状态，不保存地址。登录失败时，CLI 的 `<synthetic>` 错误帧不能覆盖已知模型。

### 升级与能力边界

- 每次显式检索读取 Server 上安装的 CLI 版本，再读取该 CLI 的目录。刷新失败时保留上一次成功的目录和版本并标记过期。检索不会安装、升级或启用 CLI，也不会发起推理。目录可见不保证模型调用权限。
- Claude 的 CLI 版本变化会触发新原生会话和可见历史交接。Codex 版本不符时禁止恢复旧线程，并在发送提示前拒绝不兼容版本。ACP 的目录读取和执行兼容性分别判断，普通提示只在已验证的 `agy` 1.5.30 与 OpenCode 2.5.1 上开放。
- Claude、Codex 和 OpenCode 另用真实 CLI 和可控流式响应验证了项目指令与首段文本。浏览器显示首段后才释放尾段。OpenCode 还覆盖用户取消、Server 关闭和进程崩溃恢复，未决请求不会自动重放。受控响应与真实推理分开验证。
- OpenCode 2.5.1 的注册命令和项目 Markdown/template 命令各连续两次在模型请求到达前返回无文本的 `end_turn`。两种 ACP 来源都不支持斜杠命令、原生恢复、附件和只读模式。agy 的取消和用量仍未验证。Server 重启后能读回记录，仅证明 Omnixa 持久化成功。
- 测试覆盖本机 Server、隔离 Server 以及远程目标选择的浏览器夹具，未在两台物理机器之间部署。CLI 继承 Server 的网络环境。本机 `agy models` 在未设置代理环境变量时返回 EOF，配置出口后恢复。Omnixa 不读取或改写桌面代理设置。

### 复验入口

按 [本机智能体验证](testing.md#本机智能体验证) 执行 Core 的 `execution-source`、`session-execution-source`、`acp-client`、Claude/Codex 主会话和 `session-runner` 测试，配合 Server 的 `test/execution-source.test.ts`、Schema 事件清单、Protocol 和 Client 的生成一致性检查。插件测试覆盖注册、替换、卸载和迟到结果，Server 测试覆盖目录跨重启读取、按项目隔离和诊断脱敏。

App 使用 `test:e2e:built regression/settings.spec.ts regression/timeline-stream.spec.ts --grep 'CLI discovery|Execution Sources|external handoff|settles one external assistant' --workers=1 --retries=0` 复验设置、模型选择、交接详情和四种流式终态。设置页示例使用测试数据，见[改动前](images/cli-discovery-before.webp)和[改动后](images/cli-discovery-after.webp)。
