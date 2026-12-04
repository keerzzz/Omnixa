# 执行来源差异复审

候选工作树为 `/home/keer/.codex/worktrees/pluggable-final/omnixa`，基线为 `89921c9e4155b21595d2174e9967dd0bd53509ca`。本记录汇总独立只读复审 Hegel 的发现；下面的动态 SDK 场景尚未执行，不能当作已经复现的漏洞回执。

## fact：当前 owner 和实际接线

- `packages/core/src/plugin/module.ts` 对 NPM 插件的安装树计算摘要。builtin Producer 由 `packages/core/src/plugin.ts` 使用宿主版本与插件 ID 构造。
- `packages/core/src/plugin/provider/sdk-factory.ts` 接受 `file://`，或通过 Npm.add 取得包后直接 importModule。Dynamic 与 SAP provider 均使用它。`packages/core/src/provider.ts` 的 loadPackage 也有静态内置表之外的导入路径。
- AISDK 的回调已统一为 PluginHooks 捕获；工具捕获包含注册者 Producer。现有 `validateCapturedTools(..., true)` 检查这份 Producer 的完整性，没有获得随后装载的 SDK 字节证明。
- `packages/core/src/agent-asset.ts` 与 `agent/asset-bridge.ts` 保存资产文件修订并桥接为 user Agent，当前没有由安装 owner 提供的受管安装归属。

| 创建路径                                                | 当前准入位置                                          |
| ------------------------------------------------------- | ----------------------------------------------------- |
| Adopt、旧 Start、Upgrade、Task／Schedule 的新 Custom 根 | Session.startCustom；传入 adoption 时执行受管确认校验 |
| 普通创建中的 Work 资产／Workflow                        | SessionWorkSnapshot.prepare 的独立冻结                |
| 已有 Work 会话新选 Workflow                             | WorkflowExecution 的独立冻结                          |
| Custom 子会话及 fork                                    | 继承原冻结快照                                        |

旧 Start 成功符合其兼容合同。只有 owner 能证明资产属于受管安装后，才能将其降级走其他创建入口判为受管准入绕过；不能从路径名或调用方参数推定这项身份。

## hypothesis：仍缺的两条来源关系

1. 已知 loader 的来源，不能推出 loader 随后从树外取得的 SDK 字节也已知。
2. 调用方选择 Adopt，不能替代安装／资产 owner 对受管来源的分类。

## inference：待运行的最小场景

在隔离环境中，将一个可用模型配置为尚未装载的 `aisdk:file://` SDK。先以该模型和合法 Agent 预览；保持路径、模型和 Agent 不变，只替换 SDK 文件；再用原确认 Adopt，随后沿真实模型解析链装载 SDK。当前执行摘要没有该 SDK 的字节身份，因此预计不能识别这次替换。须用实际结果确认该推演，并核对拒绝时 Session／快照／inbox／消息和模型调用是否均无新增。

现有 AssetHttpFixture 替换了 SessionRunnerModel。它能证明 HTTP 采用准入，但不能独自证明真实 SDK 装载受控；新增来源 keeper 必须保留实际 ModelResolver／AISDK／loader 链。

已检查仓库的生产模型目录与 provider 注册：`test/test-model` 没有生产注册，只有各测试夹具通过 `useOfflineCatalog` 加入 `Model.Info`；`packages/ai/src/testing.ts` 的 TestLLM 仅替换 LLMClient，不提供可由 App 选择的 ModelResolver model。当前真实 Server pilot fixture 同样替换 SessionRunnerModel。按“不可引入自造 Model.Info／provider setting、不可替换 SessionRunnerModel”的约束，现阶段没有可以自然跑通所要求 App→loopback Server→实际 SDK 导入链的测试模型入口。故本次没有以测试专用 provider 伪装生产模型，也没有发送任何 prompt。要取得所需红证，需先提供正式支持的无网络 dummy provider/model；在此之前该 E2E 为具体验证环境缺口。

## recommendation：后续实施与验收

- 安装／资产 owner 关联安装内容身份、目标、路径及修订；分类不从资产正文或请求参数取得。
- 在 startCustom 和两个 Work 冻结落点消费该分类。新的受管采用须持有效确认，合法继承继续沿原快照；普通 legacy Start 与历史回读保留原合同。
- 对实际 SDK 的安装 generation 建立字节证明，并把它纳入冻结执行身份；在 import／download 前消费同一证明。宿主静态内置表与树外动态来源必须区分。缺证明的受管路径继续拒绝，不能以 loader 的 Producer 或宿主版本替代。
- 以同路径换字节、首次动态下载、缓存过的旧 generation、原生外部 provider 和匹配内容正例验证。调用动态装载之前拒绝，才可保证预览或取消阶段入口执行为零。

该项尚未关闭。它阻断相应受管执行与安装放行，不阻断 UI 接线、正式构建、历史展示和独立宿主生命周期的实施。
