# 剩余实施与验证记录

本记录跟踪整合候选，不能替代冻结补丁的最终验收。工作树为 `/home/keer/.codex/worktrees/pluggable-final/omnixa`，分支 `pluggable-final`，基线 `89921c9e4155b21595d2174e9967dd0bd53509ca`。

任务依据是主工作区的 `docs/review/2026-12-03-pluggable-extension-completion-prompt.md`、`docs/review/2026-12-01-pluggable-extension-rollout-plan.md` 与相邻批准记录。原工作树只读；发布、提交与远程操作不在本候选实施范围。

## 2026-12-04 定向进展

| 路径                   | 外部可执行证据                                                                                                    | 当前结论                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 安装树字节身份         | Core 插件模块与执行来源两份用例共 18 pass，0 fail                                                                 | scoped NPM 包覆盖同级传递依赖；同路径已导入 generation 被改写后拒绝再次装载；树外精确父目录链接也拒绝         |
| 执行体与 hook 来源     | 同上，含 execute-only 更新、hook 更换／撤回、旧闭包及异上下文调用                                                 | 工具定义不变时，执行者更换仍改变新快照身份；旧闭包保持原调用者服务与 hook 集合                                |
| 新受管采用及旧生命周期 | Server 四份用例共 40 pass，0 fail，928 assertions                                                                 | 确认绑定最终模型组快照；原 Session 的精确确认重试读已提交回执；无确认／伪造重试及 legacy Start 冒充采用均拒绝 |
| 既有 Start 兼容        | 上述 Server 生命周期与样本同时覆盖                                                                                | 旧 Start 保留原合同，测试不再自动替请求补确认                                                                 |
| 原生包静态预览         | Desktop manager 用例 9 pass，0 fail                                                                               | 可读回包与文件摘要；调用方随后改写缓冲区不影响预览；原安装版本与文件记录不变，包入口不执行                    |
| 原生预览交接           | Schema Manifest／Preview、Desktop RPC／Host／Bridge 与设置页已接线；Desktop manager 9 pass／0 fail，40 assertions | 文件选择不会提交预览；显式提交只送字节到原生检查器，安装与启用授权尚待完成                                    |
| 预览交互与窗口状态     | App host keeper 的 2 项定向用例通过，rc 0                                                                         | 打包端无开发态启用控件；选文件零调用，提交后预览失败可重试并展示原生返回的摘要；原依赖阻断状态继续显示        |

Server 四份用例为 `custom-agent-adoption.test.ts`、`custom-composition.test.ts`、`custom-agent-sample.test.ts` 与 `p2a-pilot-server.test.ts`。本轮早先的失败运行保留，不以随后通过的结果覆盖失败历史。更改后的最终候选仍需按同一补丁身份重跑门禁。

预览交互红证通过暂时移除设置页中的预览组件取得：keeper 在查找可访问表单时失败；恢复同一组件后两项定向用例通过。日志为 `/tmp/omnixa-closure-preview-ui-red.log` 和 `/tmp/omnixa-closure-preview-ui.log`。原生用例在 canonical Schema／IPC 接线后的复验为 9 pass，日志 `/tmp/omnixa-closure-preview-native.log`；命令中另一候选路径没有匹配测试文件，实际只运行 manager keeper，不能记为两份套件。正式 Electron 的后续结果见下文。

Core `typecheck:source` 在 4 GiB、150% CPU、禁 swap 的 scope 内以 137 退出，日志 `/tmp/omnixa-closure-core-source-types.log`；该检查未通过，拆分 source/tests 尚未证明降低峰值。当前没有可据此放行的完整类型门禁。

后续 Core source 在 5 GiB 预算仍以 137 退出，日志 `/tmp/omnixa-closure-core-source-5g.log`；Desktop `typecheck` 在 3 GiB 预算以 137 退出，日志 `/tmp/omnixa-closure-desktop-types.log`。App 类型检查发现并修正按钮 variant 与未使用变量后，复跑 rc 0，日志 `/tmp/omnixa-closure-app-types.log`。独立复核者未完成未知来源与原生 IPC 的源码复审，不能把其回执列为通过。

新增加的工具／hook 两个单变量负例先复现了错误的 200；新 Adopt 现要求冻结工具的 Producer 非空。修复后 Server 四份套件共 **42 pass／0 fail，942 assertions，rc 0**，日志 `/tmp/omnixa-closure-server-sources.log`；两例均验证拒绝时状态不变、零模型请求，并验证同一组合的旧 Start 仍成功。历史捕获的校验保持兼容。此证据补完未知执行来源的拒绝，不代替安装 owner 的受管来源分类。

开始同源构建前，已记录 7,751 个源码／脚本输入，摘要 `1d0b14b079f11e6cffc6ad901599130c03faf1de9f184e7b58401970c786e6a7`，清单在 `/home/keer/.codex/visualizations/2026/12/01/01a230d6-1c7e-73c1-9ca3-0a8a3a537cff/closure-build-Mg4ydT/build-input.json`。首次 CLI/App 联合构建在 3 GiB 预算触及上限（cgroup max=171）后按本机协议停止，rc 143；随后同一输入以 4 GiB 重试通过，Desktop build 和 Linux dir package 也均 rc 0。该阶段的打包 CLI SHA-256 为 `8bf59839a75bbc5708d354644fc6280c67ce704f50ddc2dc03a287b6e878ee0f`，与 CLI 构建输出一致。此后有新的 P4 源码改动，最终候选需要重新构建。

### 正式 Electron 的静态预览

上述产物在独立 HOME、user-data、网络及 PID namespace 中实际启动，`app.isPackaged` 为 true，版本为 `0.0.0-dev-closure-1d0b14b0`。真实设置入口选择包、显式提交预览后，包和文件摘要正确，预览前后 extension／extension_file 表均为空，预览阶段业务写请求为零，pageErrors 为空。产物目录中的 `native-preview-2/receipt.json`、截图及 `native-preview-source/receipt.json` 保留两次成功证据，两次 rc 均为 0。首次启动脚本把续行写成字面量 `+`，以 1 退出；失败日志仍保留。

可复跑源码为 `packages/desktop/scripts/test-extension-preview-linux.sh` 与 `extension-preview-linux.cjs`。后者在隔离目录内生成入口一旦执行就抛错的包，走真实原生检查器，并读回同一隔离 Desktop 数据库；没有安装或执行包入口。它证明正式静态预览，不关闭受管安装／管理授权验收。

### P4：read／patch 的窗口级展示生命周期

改变呈现前，生产 App 的 cold session from Home 基线三次采样均完成（rc 0）；原始 BENCHMARK 行在 `/tmp/omnixa-closure-tools-baseline.log`，产物目录的 `tools-baseline` 保留结构化样本，`tools-baseline-app` 保留当时生产 bundle。

新增 `ToolRenderer` 贡献复用既有窗口宿主和 Contribution 错误隔离；内置 tool-results 分别贡献 read 与 patch，保留其原专用呈现。撤回时按原 part 展示 GenericTool，替换／恢复不改写消息。真实宿主 keeper 先证明两个专用消费者正常，再复现撤回后仍显示专用卡的失败。修复分组旁路后，同一 keeper 又发现 GenericTool 未呈现记录输出，以及新增另一贡献会重建旧渲染器的问题；分别补齐纯文本输出与按已有 entry identity 保留包装组件。

最后两项定向用例通过（rc 0）：窗口 A 的 read／patch 撤回、记录输出、替换、恢复与准确清理，以及窗口 B 不受 A 变化影响；原未知工具回退 keeper 同时通过。日志依次为 `/tmp/omnixa-closure-result-renderers-red.log`、`-green.log`、`-output.log`、`-stable.log`。相关类型检查与改后生产性能对照尚待完成，整项 P4 尚未关闭。

Server 测试命令已改为复用 Core 现有 HOME／XDG／凭据清理 wrapper；原因是此前日志观察到兼容发现访问真实 HOME 的 skill 根。该隔离改动尚待通过所属 Server 回归。Core 无效的额外 source/tests 类型脚本已移除，继续使用原 canonical typecheck。

## 复审发现与修正

### P4：Work／Assistant Notebook 工作台

提取前，原有 Home keeper 的 Work 与 Notebook 两个真实消费者已运行通过（`home-consumers-before.log`，2 passed）。两者现通过窗口级 `HomeWorkbench` 选择展示，原 Home 仍持有实际 Server／Location、路由和领域数据。Notebook 的入口随贡献撤回；恢复后继续读取原数据。

组件 keeper 先在暂时移除 Work 官方注册时因找不到 `A work` 失败；恢复同一注册后，Work＋Notebook 的撤回、替换、恢复、准确清理及第二窗口隔离，与 read＋patch keeper 共 **2 passed，rc 0**。日志 `/tmp/omnixa-closure-home-lifecycle-red.log` 和 `/tmp/omnixa-closure-home-lifecycle-green.log`。红证临时改动已恢复。

原 Work／Notebook Home E2E 在提取后复跑 **2 passed，rc 0**，日志 `/tmp/omnixa-closure-home-consumers-after.log`，包括 Notebook 的材料作用域、粘贴保存及历史引用回查。该证据覆盖接线后的原消费者行为；正式同源产物中的工作台生命周期与最终性能仍待完成。

### P4：Home 会话列表／Session 项目导航

两个原消费者提取前先运行通过（`/tmp/omnixa-closure-navigation-consumers-before.log`，**2 passed，rc 0**）。原 HomeWorkbench 机制合并为 `WorkspaceView`，现在复用同一窗口选择和错误边界承载 Work、Notebook、Home 会话列表、Session 项目导航。官方 session-navigation 注册后两项；原 window.sidebar 显式覆盖仍保留，缺少覆盖时不再无条件恢复内置导航。

临时移除官方 session-navigation 注册后，原 Home keeper 找不到会话行；原 Session header keeper 等不到侧栏列表请求，两例均失败（`/tmp/omnixa-closure-navigation-consumers-red.log`，rc 1）。恢复注册后同两例 **2 passed，rc 0**（`/tmp/omnixa-closure-navigation-consumers-after.log`）。Session keeper 还执行跨项目、窄屏／宽屏和导航状态检查；该轮选择 ltr 路径。临时反证改动已恢复。

四个视图的撤回、替换、恢复、准确 cleanup 和第二窗口隔离，连同 read／patch keeper **2 passed，rc 0**（`/tmp/omnixa-closure-navigation-components.log`）。GUI、App、app:e2e 的 canonical 类型检查均 **rc 0**，日志为 `/tmp/omnixa-closure-navigation-{gui,app,e2e}-types.log`。SDK 文档检查先发现 ToolRenderer 的三处缺注释和两个过期源码块；同步后 165 个声明、744 个成员、200 个参数、15 个源码块均通过。GUI AST 检查及 1202 份测试文件的未等待断言检查也均 rc 0；AST 有一处原有 unused-suppression 提示。最终正式产物、资产目录／选择和整个 P4 仍待完成。

### 执行来源复审的新增闭环

| 层             | 观察与依据                                                                                                                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| fact           | 工具 read views 曾可用 `Reflect.set` 替换捕获中的执行函数和 Producer；旧快照随后返回替换后的结果。普通模型 A 的预览也曾接受顶层模型 B，返回 200。进一步的三个负例复现了 AISDK 换代不改变工具身份、旧快照采用新 AISDK 回调，以及真实 `read → FileAccess → Permission` 采用新的权限 hook。 |
| hypothesis     | 注册记录仍可被读取者修改；实际选择的普通模型没有进入最终执行摘要；AISDK 使用平行注册表和跨代缓存；Permission 保留了层构造时的 live hooks 服务。                                                                                                                                          |
| inference      | 固化注册记录、把最终模型纳入受管执行快照后，对应 keeper 转绿。AISDK 改用同一 PluginHooks 注册表，SDK／language 缓存按捕获代际分区；窄执行 context 将捕获传至已持有的 Location 服务，不重建 PluginHost。真实 read 用例同时证明旧 hook 被保留且新增显式 deny 立即生效。                    |
| recommendation | 保存实际注册顺序及 Producer；模型解析、请求准备、迟到 HTTP 回调、实际 attempt 和工具执行使用同一捕获。Pending 权限请求只保存 hook 捕获，`always` 重评仍读取当前规则及 saved approvals。                                                                                                  |

本轮外部证据：

- `/tmp/omnixa-closure-tool-read-mutation-red.log` 中三个 read-view 负例失败；修复后 `/tmp/omnixa-closure-tool-read-mutation-green.log` 为 **63 pass／0 fail，305 assertions**。
- `/tmp/omnixa-closure-model-override-red.log` 复现普通模型替换仍返回 200。随后扩展回归的两次失败分别暴露 Session 默认 variant 的规范化和试点预览遗漏模型；保留在 `model-override-green`／`model-override-regression` 日志。最终 `/tmp/omnixa-closure-bound-model-server.log` 为 **45 pass／0 fail，988 assertions，rc 0**，包括五份采用、生命周期和 A/B 样本套件。
- `/tmp/omnixa-closure-transitive-hooks-red-2.log` 为三个预期行为失败：新旧 AISDK catalog 相同、旧执行返回新实现、旧 read 错误获得新授权。此前 `transitive-hooks-red.log` 的夹具 Location／工具注册错误已修正，不把那次夹具失败用作行为红证。
- `/tmp/omnixa-closure-transitive-hooks-regression.log` 为 **155 pass／0 fail，631 assertions，rc 0**，覆盖执行来源、真实 read、AISDK、Permission、model request 与 Tool registry。包含 SDK 初始化 Deferred 屏障和 `always` pending 重评 keeper。
- `/tmp/omnixa-closure-captured-request-hooks.log` 为 **44 pass／0 fail，197 assertions，rc 0**；请求准备和延迟 HTTP 回调保留旧 hook，Provider factory／dynamic／GitLab 既有路径继续通过。

缓存目前按整个 hook 代际分区：非 AISDK hook 变更也会生成新的 SDK 缓存分区。这是简单实现的已知成本，尚未单独测量。Dynamic Provider 在运行中另行装载 SDK 的代码字节，仍不能由 loader 自身的 builtin Producer 证明；AC03 的完整来源分类尚未关闭。

Core canonical `typecheck` 首先在 5 GiB scope 下以 **137** 退出，日志 `/tmp/omnixa-closure-core-types-low-parallelism.log`。随后 6 GiB scope 得以完整运行，并暴露两个真实测试类型错误：AISDK 夹具执行器的 InitError 未映射为 Tool.Error，以及插件模块用例的 Effect.die 分支没有 return，无法收窄联合类型。两处修正后，canonical 类型检查 **rc 0**，日志 `/tmp/omnixa-closure-core-types-fixed.log` 与相邻 `.exit`。

第二次独立差异复审还找到三条执行路径，均已修正：

- 首次受管采用的 executorPreference.model 必须等于冻结 executor 的模型或冻结 root 的回退模型；只存储选中的 agent，让正常解析继续使用已冻结的模型。`executor-preference-red.log` 曾得到 200；最终 Server 两份套件为 **40 pass／0 fail，934 assertions，rc 0**，日志 `/tmp/omnixa-closure-executor-preference-regression.log`，包含实际 resolveExecutor 的 source／模型断言。
- 原生 WebSocket transport 的迟到 handshake／send／receive 改用捕获的 hooks。三条真实 lazy SessionModelTransport keeper 在替换 handshake 后曾失败（`lazy-ws-generation-red.log`），修复后保留原回调。它们尚不等价于完整 native-compaction WebSocket 联调。
- 手动 compaction 的模型解析和显式 compaction-agent 解析均携带选中 tools 的 hook 捕获。真实 SessionCompaction／Model／AISDK 用例曾观察 replacement，修复后观察 captured，日志 `/tmp/omnixa-closure-compaction-model-red.log`。

最新 Core 八份回归合计 **177 pass／0 fail，823 assertions，rc 0**，日志 `/tmp/omnixa-closure-review-type-fixes-core.log`，覆盖上述 hooks、权限、AISDK、工具与 compaction。App 和 app:e2e 的 canonical 类型检查亦均 **rc 0**，日志 `/tmp/omnixa-closure-home-app-types-fixed.log`、`/tmp/omnixa-closure-home-e2e-types-fixed.log`。后续源码变更仍须匹配其各自验证范围。

后续将延迟 WebSocket keeper 扩为 primary／compaction 两种请求，各自覆盖 accepted、rejected 和 HTTP fallback。临时将三处捕获回调改回 live hook 后，compaction 三例均得到 replacement-hook 并失败；恢复后 model-request＋execution-compaction 两份套件为 **24 pass／0 fail，178 assertions，rc 0**。日志 `/tmp/omnixa-closure-compaction-ws-red.log`、`/tmp/omnixa-closure-compaction-ws-green.log`。这些用例使用生产 SessionModelTransport 状态机和受控 connector，不声称实际外网 WebSocket 或完整 Runner 手动 compaction 的验收。

独立只读执行来源复审现保存在 [execution-source-review.md](./execution-source-review.md)。它定位 SDK 字节证明和安装 owner 分类的接缝；其中动态 SDK 换字节场景仍为待执行推演，不作为已验证漏洞或已完成修复。

| 层             | 观察与依据                                                                                                                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| fact           | 新增 Server 负例复现：已有 Session 接受缺失／伪造确认；legacy Start 可被回读为 Adopt；预览模型组 A、提交模型组 B 仍返回 200。插件安装树的精确父目录符号链接也曾错误加载成功。                         |
| hypothesis     | 重试分支先于确认校验返回；首次采用在校验后再绑定模型组；目录逃逸判断漏掉精确 `..`。                                                                                                                   |
| inference      | 定向改变对应路径后负例转为拒绝；相同确认和未改变内容的正例继续成功。扩大回归另外发现插件 Host 在调用方上下文重建服务的问题，恢复为插件层捕获原服务后，冷 Location 的 builtin 预览与样本执行重新通过。 |
| recommendation | 保留这些 keeper；确认回执和执行数据分开。受管安装分类继续由安装／资产 owner 实现，不能把路由名称当作信任分类。                                                                                        |

## 代码族插拔边界与宿主缺口

下表区分已有接缝、当前打包方式和未闭环的宿主管理能力。“已有插件 API”不自动代表第三方安装、授权或隔离已实现。

| 代码族                               | 当前事实                                                                                                                                                                                                                                                                                                                             | 尚未实现或刻意保留的边界                                                                                                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GUI renderer                         | `gui-extensions/src/sdk/registries.ts` 提供 Slot、Panel、Command、MenuItem、SettingsPage、LinkHandler、TitlebarItem、ToolRenderer 和 WorkspaceView 等贡献点；`renderer.ts` 静态组合发行的内置模块。P4 已将 Work／Notebook、工具结果、Home 会话／Session 导航和 Prompt／Skill 资产消费者接到 owner。                                  | Web 与打包 App 没有外部 renderer 包的登记、授权、启用、撤销和升级生命周期；P2a 样本由构建开关装入。Home 模式枚举、根路由、Shell、设置根页仍是 App 合同，不由扩展任意增删。                      |
| Core Agent／Workflow／Tool／Provider | Session 资产快照、Tool producer、PluginHooks、Provider 插件和持久 WorkflowRun 各有明确 owner；Agent/Profile 需要显式 Plan／Adopt。PluginModule 可从配置装入 Server/TUI 插件。受管采用现已把环境默认模型解析与本地文件 SDK 源码摘要（`sdkSources`）纳入 `SnapshotDataV2` 执行摘要与冻结校验，同时保持旧 `Plan → Start` 输入摘要兼容。 | 同进程插件仍使用宿主权限；运行时 Session、权限裁决、持久事件和数据 owner 不能由外部插件替换。非 `file://` 动态 NPM 包的安装期宿主受管分类仍保持拒绝（不以路由或内置 loader 名称冒充安装证明）。 |
| Protocol／Server／Client             | Schema→Protocol→Server→Core 是当前公共调用链，Client API 由 HttpApi 生成；业务数据继续归领域 owner。                                                                                                                                                                                                                                 | 没有面向扩展包的 HTTP 路由／Schema 热注册。加公共能力需修改正式合同并生成 Client；不能靠 UI 扩展绕过服务端校验。Server 插件更新入口未提供独立管理主体与目标证明。                               |
| Desktop package lifecycle            | 打包 Desktop 可选择本地归档并调用原生静态检查器预览；当前开发态 archive manager 才有安装／启用代码。                                                                                                                                                                                                                                 | 生产安装物登记、安装授权、启用、A/B 候选、失败恢复和管理主体验证未闭环；静态预览不执行扩展入口。                                                                                                |
| CLI／TUI plugin                      | CLI `plugin add/list/check/update/remove` 与 TUI 的配置及目录发现可装入本机插件；TUI 在宿主进程中运行。                                                                                                                                                                                                                              | 该路径与 GUI Extension Center 分离。`add` 安装后写配置，`remove` 只移除配置；缺独立预览、暂存/启用分离、目标授权、卸载和恢复回执。远端 Server 通用 API 登录不构成插件管理授权。                 |
| Web、远端 Server、一般来源可执行包   | 当前 Web 只组合随构建发行的 renderer；远端 Server 按自身运行时配置加载插件；Desktop 静态预览只检查字节与归档结构。                                                                                                                                                                                                                   | 没有各宿主独立管理权／目标身份回执，也没有 OS 或运行时隔离证据。一般来源代码保持关闭；签名、内容摘要和同进程 permission list 均不足以证明隔离。                                                 |

推论：当前欠缺主要集中在“跨宿主受管发行与可验证信任”，而不是缺少一个覆盖所有包的通用插件接口。先完成各 owner 的授权、目标、固定内容身份和撤回生命周期；不要把 Session 权限／持久化内核改成可任意替换的扩展面。

## 2026-12-04 最终整合候选收口与同源构建记录

- **A1（`AC09`）收口与回归**：修复 `Session.startAgentAdoption` 在 `Location` 层外调用 `Plugin.awaitActivation`／`CompositionResolver` 导致的 `500`、修复 `handlers/session.ts` 的 `CompositionResolveError` 映射，以及 `NewSessionView` 中 `<Select current>` 空串吞占位文案与 `on(...)` 自触发清空 `agentAdoption` 环路，补齐 `zh.ts` 23 条 `newSession.agent.*` 词条。验证结果：Server `test/agent-adoption.test.ts` **3 pass／0 fail，39 assertions，rc 0**（覆盖撤回官方 `build` 且 `default=plan` 时未采用会话走 `plan`、显式采用会话继续运行保存 Agent、流式中断与恢复、缺失 `read` 工具明确报 `DependencyMissingError` 不回退 `plan`、删盘后冷重开 SQLite 库回读与继续执行，日志 `/tmp/omnixa-closure-a1-agent-adoption-green.log`）；App E2E `Home Coding adopts a saved Agent only after preview confirmation` **1 passed，rc 0**（含未确认前提交零创建拦截断言，日志 `/tmp/omnixa-closure-e2e-a1-and-p1-final.log`）。
- **A2（`AC10`）收口与回归**：`work-orchestrator` 与 `meta` 双协调者运行同一冻结 Workflow revision，`meta-agent-integration.test.ts`＋`session-work-adoption.test.ts` 定向 **3 pass／0 fail，38 assertions，rc 0**，`session-work-adoption.test.ts` 全量 **2 pass／0 fail，13 assertions，rc 0**，`tool-task.test.ts` `MC08 W2 \(` 双协调者参数化 **2 pass／0 fail，78 assertions，rc 0**（日志 `/tmp/omnixa-closure-a2-integration-green.log`、`/tmp/omnixa-closure-session-work-adoption-green.log`、`/tmp/omnixa-closure-post-lint-reverify.log`）。
- **AC03 默认模型冻结、本地 SDK 字节绑定与旧兼容**：修复 `core/src/session/session.ts` 的 `yield*` 运算符优先级缺陷，将环境默认模型与 `file://` 动态 SDK 源码摘要只写入受管 `SnapshotDataV2`（不污染旧 `Plan.input` 与 `Plan.digest`）。Server `custom-agent-adoption.test.ts`＋`custom-composition.test.ts` **40 pass／0 fail，948 assertions，rc 0**（`/tmp/omnixa-closure-ac03-both-final.log`）；`custom-agent-sdk-adoption.test.ts`＋`custom-agent-sample.test.ts`＋`p2a-pilot-server.test.ts`＋`p2a-pilot-assets.test.ts` **9 pass／0 fail，87 assertions，rc 0**（`/tmp/omnixa-closure-ac03-sdk-and-samples.log`）；Core 插件溯源／权限／压缩守卫 4 份套件 **25 pass／0 fail，172 assertions，rc 0**（`/tmp/omnixa-closure-core-plugin-keepers.log`）；Desktop 扩展生命周期 2 份套件 **28 pass／0 fail，115 assertions，rc 0**（`/tmp/omnixa-closure-desktop-extension-keepers.log`）。
- **代码生成、静态门禁与各包类型检查**：重新生成 `packages/protocol` OpenAPI 并通过 `check:generated`（rc 0），`packages/client` 生成前后摘要零漂移（`07fc0e5523bcf49ee6cec414d6ffe08e905c08d8eacc2e13da5d1362d100905e`）；同步 `packages/gui-extensions/README.md` 两处 `#builtins` 代码块并清理残留 `tool-results/*.d.ts`，`sdk-docs.ts`（165 declarations / 744 members / 200 parameters / 15 blocks，0 problems）、`check-unawaited-assertions.ts`、GUI `ast-grep`、`gui-extensions` `oxlint --deny-warnings`（0 warnings / 0 errors）及全分支 `lint:changed`（151 changed files, 18,150 added lines）全部 **rc 0**（`/tmp/omnixa-closure-lint-changed-final.log`）。包级 `typecheck`：`schema`、`protocol`、`client`、`gui-extensions`、`session-ui`、`app`、`app:typecheck:e2e`、`desktop` 全部 **rc 0**；`core` 与 `server` 的全包 `tsgo` 因峰值需 5.5–6.0 GiB，在本机保留 2 GiB 桌面余量后的 `MemoryMax=4400M` scope 内触顶停止（rc 137），按 `docs/testing.md` 交 CI 汇总检查。
- **P1／P2a／P4 组件、定向 E2E 与性能对照**：App 单测 `handoff.test.ts`＋`selection.test.ts` 共 **78 pass／0 fail，rc 0**；5 份组件测试共 **36 passed，rc 0**（`composer-toolbar-contributions` 4、`extension-graph` 1、`p2a-code-reviewer` 3、`tool-result-fallback` 1、`extension-host` 全量 27，覆盖 6 类 `WorkspaceView` 含 `prompt-assets`／`skill-assets`、`read`＋`patch` 工具卡与打包态 Extension Center 预览，日志 `/tmp/omnixa-closure-app-components-green.log`、`/tmp/omnixa-closure-extension-host-part2.log`）；定向 E2E：`custom-auto-open.spec.ts`＋`p2a-pilot.spec.ts` **5 passed，rc 0**（`/tmp/omnixa-closure-e2e-batch1.log`），`home.spec.ts` `WK01`／`WK03`／`WK04` **3 passed，rc 0**（`/tmp/omnixa-closure-e2e-batch2.log`），`composer.spec.ts` P1 定向 **3 passed，rc 0**（`/tmp/omnixa-closure-e2e-a1-and-p1-final.log`）。生产版 `app` 冷进入基准 `entry: cold session from Home`（单核 `CPUQuota=100%` 下 3 轮）：**3 passed，rc 0**，`wrongDestinationSamples=0`、`unknownSamples=0`、`sourceSamples=0`，`firstDestinationObservedMs` 为 `3993.80 / 2739.30 / 3175.80 ms`，`stableObservedMs` 为 `4152.80 / 3214.20 / 3494.30 ms`（`/tmp/omnixa-closure-tools-after.log`）。
- **最终同源产物构建与桌面复验交接**：冻结 `packages/`＋`script/` 输入摘要 `fa44d8c9e1c65e76968ad4f2d897a36d2968cc137d86c6c3f4d86891318233d6`（候选版本 `0.0.0-dev-closure-fa44d8c9`），单目标构建 `packages/cli/dist/cli-linux-x64-baseline/bin/omnixa`（rc 0）与 `packages/desktop/dist/linux-unpacked`（rc 0），两者内嵌 CLI SHA-256 同为 `d7b3488ac3feefbf3421104efed67b52ac4db7bc5a475d8bc1688fa7c0f8e897`，`resources/app.asar` SHA-256 为 `7a123b3959cffeeaf68c05f0858e7977ff046d1357fee9c47422edd8663d78be`。在隔离 `HOME`／`XDG_*` 目录预置已启用第三方历史扩展 `legacy-main-ext`（含哨兵写入入口）与禁用扩展 `legacy-disabled-ext` 后拉起实机打包版 `ai.omnixa.desktop.dev`（`xvfb-run`）：`app.isPackaged=true`，`launchToUncoveredMs=6256.96`，`sentinelTriggered=false`，`oc://extensions/legacy-main-ext/renderer.js` 返回 `404`，设置页展示只读库存与阻断诊断且管理开关／重载按钮数量为 `0`，预览阶段业务写请求为 `0`，数据库行前后一致（回执 `/tmp/omnixa-packaged-legacy-verify-osm9BD/results/receipt.json`）。
- **审批阻断修复与回归（P1 × 2）**：
  1. **A1 分叉继承冻结装配**：`Session.fork` 在源 Coding 会话持有冻结装配且非子代理分叉时复用同一事务持久化继承快照（`snapshot.sessionID` 绑定新会话，保留原 `adoptionReceipt.sessionID` 以继续校验 `sdkSources` 来源并拒绝将分叉会话冒充原采用确认重试），`SessionComposition.references` 同步回溯 Coding 冻结根来源；`packages/server/test/agent-adoption.test.ts` 先复现红证后 **4 pass／0 fail，61 assertions，rc 0**，既有 `custom-agent-adoption.test.ts`＋`custom-composition.test.ts` **40 pass／0 fail**。
  2. **B03／AC08 主进程装载边界打包态门禁**：`createManager` 在 `loadMain`、`listInstalled`、`source` 及 `extensionAsset` 统一执行打包态拦截（覆盖 `start` 与按需 `demand` 激活），设置页渲染历史第三方库存的只读 `Blocked` 状态与诊断文案；`packages/desktop/src/main/extension/manager.test.ts`＋`lifecycle.test.ts` 先复现红证后 **29 pass／0 fail，128 assertions，rc 0**，App 组件测试 `packaged extension center` **1 passed，rc 0**，全分支 `lint:changed -- main`（153 files，18,713 added lines）与 `app`、`app:typecheck:e2e`、`desktop` 类型检查均 **rc 0**。

## 逐项剩余工作

| 任务／验收              | 当前状态                   | 边界结论与待审批／阻断说明                                                                                                                                                                         |
| ----------------------- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B01／AC01／AC05         | 部分已验证／受管安装阻断   | 原生归档静态预览（零入口执行、零写库）、组件／单测及同源 `linux-unpacked` 实机预览均已验证；打包态确认安装、独立启用、多版本暂存与 A/B 冷恢复因缺宿主授权机制保持阻断                              |
| B02／AC03               | 受控范围已验证／外部源阻断 | 受管采用确认、Location 绑定、默认模型冻结、`file://` SDK 字节绑定、精确重试与旧 Start 兼容已全绿验证；非本地受管安装包的宿主来源分类因缺包安装管理权保持拒绝                                       |
| B03／AC02／AC08         | 拒绝门禁已验证／授权阻断   | Desktop 打包态隐藏并拒绝管理变更 IPC、主进程装载边界统一拦截历史第三方库存（覆盖启动与按需激活并保留只读诊断）已在单测、组件与打包版 Electron 实机验证；跨端独立管理授权与目标身份证明保持拒绝     |
| B04／P2b                | 按证据不适用               | 声明式资产包不构成第二个可执行装载场景；跳过通用 loader，保留两份独立样本与各自回归                                                                                                                |
| AC04／P4 工具结果       | 已验证                     | `read`／`patch` 窗口级撤回、替换、恢复、双窗口隔离及 `GenericTool` 历史输出兜底已在组件测试与同源构建中验证                                                                                        |
| AC06                    | 阻断                       | 依赖 P3 受管可移植包导出／导入与接收端重授权基础设施，当前尚未具备两端受管安装授权前提，保持未开放                                                                                                 |
| AC07                    | 已验证                     | 空库存／禁用依赖与历史阻断库存均不阻塞启动、无关模式零业务写请求、打包版 Electron 冷启动实测及同源生产构建 `entry: cold session from Home` 性能对照均已完成                                        |
| AC09／A1                | 已验证                     | 普通 Coding 路径经预览确认显式采用保存 Agent、分叉继承冻结装配与回执区分、撤回官方 `build` 且默认改 `plan`、流式中断／恢复、缺工具阻断不回退 `plan` 及冷库重开已在 Server 与 App 实机验证          |
| AC10／A2                | 已验证（Core tsgo 待 CI）  | `meta` 与 `work-orchestrator` 双协调者运行同一冻结 Workflow revision、权限继承、审阅门禁、前台取消、资产删盘存活、`workflow_retry` 与幂等回读已全部通过；Core `tsgo` 待 CI 复核                    |
| P4 首页、导航、资产选择 | 已验证                     | 6 类 `WorkspaceView`（含 Work、Notebook、Home 会话、Session 导航、`prompt-assets`、`skill-assets`）撤回／替换／恢复／双窗口隔离及 Home/Work E2E 已全部通过                                         |
| P5 各宿主               | 阻断（保持关闭）           | Web、远端 Server、TUI 外部扩展装入及一般来源可执行代码均缺独立管理主体、目标身份与 OS／运行时隔离批准，严格保持 fail-closed                                                                        |
| 最终门禁与交付          | 本地门禁完成，待 CI 汇总   | Protocol／Client 生成零漂移、增量 Lint 零违例、8 项包级类型检查及同源 CLI＋App＋Desktop 构建与实机旧库复验均通过；`core`／`server` 全包 `tsgo` 超本机预留后预算，交 CI `Lint, Test, and Typecheck` |

完成判据按原计划逐项验证，不将这些定向通过扩大为全部任务完成。

## 2026-12-25 S4-2/S4-3 隔离候选证据

本节是 2026 年 12 月 25 日的历史记录，结论仅适用于 `extension-isolation-closure` 分支当时的提交 `ff6ddf694cc5b09b2500943bc99fdd9b356c588f`。该批次未完成全部目标。本地归档位于 `docs/review/evidence/stage4-sandbox/s43-closure-2026-12-25/`，逐项覆盖矩阵见归档内的 `coverage-matrix.md`。

- **构建**：candidate2 由 `s43-frozen-2` 同源构建；buildID `32aa3ce4f6dea5ecd61541695834c56007b733b35bb7147d997b9ae6a74f661e.7afc9730-b377-465c-8fcd-abb1ae2b69e3`，keyID `isolated-b952590c-96e0-445f-8974-10ceb210934e`，app.asar `8727ecfc…`，omnixa-cli `57a18f9c…`，manifest `c8f914cb…`。当前工作树 `packages/` 与 `s43-frozen-2/packages` 一致；8078 个 buildInputs 与 154 个 frozen manifest 文件全部匹配。
- **UI（第一方夹具）**：`s43-final2`–`s43-final5` 17 个阶段、1952 条断言通过；覆盖登记、取消、安装、启用、停用、撤回、卸载、重装、A/B 更新切换恢复、单端中断恢复、双目标、冷重启与管理页只读（`read` 2 次，`increment`/`other` 拒绝且 handler 计数 0）。驱动 `s43-driver` 的哈希与所有 final receipt 匹配；调试失败与修复记录见归档 `ui/debug-failure-summary.json`。
- **格式**：deb（1129 断言）、rpm（1129）、AppImage AppRun（1142）、AppImage FUSE（1151，修复 `premount.py` 后）通过；FUSE 首次 `premount.py` 因 mount 已消失退出 1，作为失败记录保留。三个安装包与四个通过 receipt 均绑定同一 buildID 与 86 个文件。
- **模型池**：`model-pool-out-7` 通过公开 SDK 0.0.31 搬迁、干净消费者类型检查/单测（176 pass、1726 assertions）、静态页构建、isolated 构建、package、浏览器测试（12 expected），并生成 A/B、四类故障与同版本冲突包。`backendIsolationAcceptance=false`；未取得模型池 M1–M6、R1–R6、AC06/AC07 的正式产品验收，也没有模型池真实打包 Desktop 旅程。
- **S01**：`s01-run-5` 的 environment 1、carrier 9、faults 2、session 1 个 case 通过，是 S01-a Linux x64 校准载体证据；S01-b/S01-c 与第三方正式准入未完成，仅 stdio，无受限 socket。
- **门禁**：全仓 typecheck 24/24 通过（5m40.408s）；`gates-lint-rest-5` 与 gui ast-grep 通过；最终工作树全量 lint/format 未干净通过：3 个 `Reflect` error（`isolated-child.ts`、`isolated-contributions.ts`、`plugin-host-protocol.ts`）、1 个 `no-import-alias` error（`management-lease.ts`）、65 个 Prettier 文件。`lint-and-format-fixes.patch` 已生成但未应用，应用会改变 candidate2 源码闭包并需要重建与复跑证据。完整 `bun run check` 未通过。
- **范围限制**：仅 Linux x64、隔离 dev 构建、第一方 `closure.ronly` 夹具与内嵌精确策略；不是模型池、第三方后台或生产信任根。未提交、未推送、未创建 PR；`docs/architecture-proposals/`、`docs/prototypes/`、`tools/` 未触碰。

## 2026-12-27 普通服务与模型池的打包验收

Build 21 使用提交 `989741c06946740ff68a06035146fcc3a4b5f47a` 的 Linux x64 开发构建（0.0.31）。在离线虚拟机中，先启动同源 CLI 的 `serve --service`，再由桌面端连接该实例。逐项核对 85 个绑定文件、CLI、桌面程序和 `app.asar`，管理清单 SHA-256 为 `038448ddfb94a5d258ee0e61d2e4a0f7b0b8ca97d5bfbf563dc3322dde564780`。

- 模型池通过 25 个场景、4,231 条断言，覆盖双项目、版本切换、会话路由、导出与重新导入、停用、故障恢复及卸载。第一方扩展通过 17 个场景、1,970 条断言。
- 两组合成旧库迁移、偏好切换、离线操作、迟到响应和服务重启共通过 6 个场景、1,596 条断言。账号探针覆盖 16 个离线样本，分别校准登录、续期、目录、余额和推理的失败路径。模型池使用合成账号及受控上游，结论限于构建策略列出的包和方法。
- deb、rpm、AppImage AppRun 和 AppImage FUSE 分别通过 1,129、1,129、1,142、1,151 条断言，FUSE 挂载已释放。Electron 隔离测试 3 项通过。Web 实测覆盖历史搜索、草稿恢复、发送后重载及唯一投递。
- 本地汇总 `rca21/acceptance21-final.json` 保留了 11 次失败尝试。首次存储用例在剪贴板操作超时后原样复测通过。低磁盘空间下出现管理页异常和重启窗口崩溃，改用进程私有内存盘存放测试 CLI 副本，并在重启用例中将缓存放入内存盘后复测通过。业务数据仍落盘，断言和超时未改，重启用例连续两次通过且未重放写入。构建日志保留 Vite 的 `PLUGIN_TIMINGS` 提示。
