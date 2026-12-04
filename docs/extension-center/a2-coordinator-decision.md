# A2 第二协调者选择

状态：按用户授权完成方案选择、实现落地与核心/服务端执行验证；`core`/`server` 全包 `tsgo` 因超过本机 2 GiB 桌面预留后的 4.4 GiB cgroup 内存硬上限交由 CI 汇总检查闭环。

## fact

- Work 普通 Agent policy 允许 `meta` 与 `work-orchestrator`；`WorkPreset.RecommendedAgent` 也显式列出这两者。
- `work-orchestrator` 当前承担预设驱动的文档起草，不提供动态 Task/Subagent 委派。
- 正式 Workflow 目前锁定 `meta`：`SessionWorkSnapshot.prepare` 拒绝其它协调者；`WorkflowExecution` 要求父 Session 与调用者都是 `meta`，并校验 `MetaAgentService` 所有权。持久 WorkflowRun 才拥有 DAG 调度、分支、重试和恢复；步骤执行仍由各子 Session 的通用 Runner 完成。
- A2 验收要求同一正式 Work Workflow 由两个真实协调者完成，同时保持任务归属、权限、审阅、持久事实、中断／恢复和旧绑定。

## hypothesis

让 `work-orchestrator` 运行同一冻结 Workflow DAG，能提供与 Meta 的可观察差异，同时不需要开放动态子 Agent 委派：Meta 仍可自适应分解任务；`work-orchestrator` 只能提交显式采用的 Workflow 修订，由持久 WorkflowRun 按定义的步骤和分支执行。若成立，两条路径应对同一 workflow revision 生成等价的步骤归属、权限裁决与审阅门禁，同时在启动来源和允许的协调行为上不同。

## inference

当前实现事实证明 A2 不能只替换名称：它会在 Session 准入、冻结采用、Workflow 入口及 owner 校验处拒绝 `work-orchestrator`。因此执行此方案需要窄幅扩展 workflow-bound Work 合同。该扩展不得改变旧 Session 的 `meta` 身份、已绑定 Workflow 修订、Task 归属或权限快照，也不得把一般 user Agent 加入 Work 普通目录。

## recommendation

选择现有内置 `work-orchestrator` 作为第二协调者，策略定义如下：

| 协调者              | 允许的协调行为                                                                         | 明确边界                                                                               |
| ------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `meta`              | 自适应拆解、使用现有 Task／Subagent 协议，并通过正式 Workflow Task 启动已采用 Workflow | 沿用当前权限与持久 owner 校验                                                          |
| `work-orchestrator` | 只运行本次 Work Session 明确采用并冻结的 Workflow；按冻结 DAG 派发步骤并汇总结果       | 不创建动态 Task/Subagent，不改写步骤、分支、Agent 引用或权限；缺依赖时按类型化错误停止 |

这组选项复用已经存在的两个 Work 根 Agent 和 WorkflowRun，不新增第三个协调者、任意脚本或通用策略注册表。比较简单实现与通用架构后，先保留 Meta 入口与一个受限的 `work-orchestrator` Workflow 入口，测试后再决定是否抽取公共协调策略接口；技术债是第三种协调者接入前需要重新评估两条 owner 路径是否应归并。

本选择与现有“workflow-bound Work 必须使用 Meta”的合同及其测试有明确冲突。影响面限于新建且显式采用 Workflow 的 Work Session：需在合同／冻结快照中记录所选协调者，并按所选内置 Agent 绑定相应入口。旧 Session、旧工作流重试及既有 `meta` 路径保持原行为。应在 AC10 行为测试通过后，更新 Work 合同与对应的 A2 评审记录；不得把本决策记录当作实施或验证回执。

## A2 验收

用同一受控 Workflow revision 分别创建 `meta` 与 `work-orchestrator` 两个 Work Session。验证两者均产生正式 WorkflowRun 与真实步骤子 Session；比较步骤归属、权限结果、审阅阻断、持久回执及冷重启恢复。另验证协调行为差异、拒绝动态 Task/Subagent、拒绝换版或改写步骤、缺依赖诊断、切换 Agent 被阻断，以及既有 Meta 绑定重试仍返回原结果。定向测试须覆盖这些行为后，才决定是否提取策略抽象。

## 实施与验证记录

- 合同将 `coordinator` 记录在冻结 Work Contract 中；旧快照缺省仍解析为 `meta`。Core 仅允许 `meta` 与 `work-orchestrator` 作为 Workflow-bound Work 协调者，并锁定 Session Agent，避免执行中切换身份。
- `work-orchestrator` 的 Task 入口只接受当前 Work Session 冻结的 Workflow 与既有 run retry；动态 Task/Subagent 调用返回工具错误。WorkflowRun 继续验证根 Session、控制器所有权、冻结修订和子 Session 归属。
- A2 集成 keeper 已覆盖两个协调者运行相同 Workflow revision、创建正式 WorkflowRun 与步骤子 Session、读取工具按冻结拒绝策略过滤、动态 Task 拒绝、Agent 切换锁定，以及 WorkArtifact 在审阅批准前阻止写入、批准后允许写入。
- 执行证据：
  - `packages/core/test/meta-agent-integration.test.ts` 与 `packages/core/test/session-work-adoption.test.ts` 定向运行（`A2 runs the same frozen Work Workflow|WK15 bound Work workflow|freezes work-orchestrator`）：**3 pass，0 fail，38 assertions，rc 0**（`/tmp/omnixa-closure-a2-integration-green.log`）；`session-work-adoption.test.ts` 全文件运行：**2 pass，0 fail，13 assertions，rc 0**（`/tmp/omnixa-closure-session-work-adoption-green.log`），覆盖步骤子 Agent 缺失阻断（`SessionWork.AdoptionError` `workflow_unknown_agent`）与绑定修订漂移阻断（`Session.WorkWorkflowError`）。
  - `packages/core/test/tool-task.test.ts` 参数化双协调者 `["meta", "work-orchestrator"]` 运行 `MC08 W2 \(`：**2 pass，0 fail，78 assertions，rc 0**（`/tmp/omnixa-closure-tool-task-a2-green.log` 及增量 Lint 清理后复验 `/tmp/omnixa-closure-post-lint-reverify.log`），覆盖前台取消、已完成步骤正文保留、子会话权限继承、磁盘删除 Agent/Workflow 资产后持久快照存活、`reconcilePending`、`workflow_retry` 重试谱系与相同工具调用 ID 幂等回读。
  - `packages/protocol` OpenAPI 生成校验（`check:generated`）与 `packages/client` 代码生成前后摘要校验均 **rc 0**（零漂移）；整分支 `lint:changed`（151 个改动文件）**rc 0**。
- 剩余门禁说明：`core`/`server` 全包 `tsgo` 峰值需约 5.5–6.0 GiB，在本机保留 2 GiB 桌面余量后的 `MemoryMax=4400M` 无 swap scope 内按 `docs/testing.md` 到限即停，交由 CI `Lint, Test, and Typecheck` 汇总验证；是否进一步抽取第三种协调者公共策略抽象留待后续确有第三协调者需求时再议。
