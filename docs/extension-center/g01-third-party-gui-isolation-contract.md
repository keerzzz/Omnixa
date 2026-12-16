# G01：第三方 GUI 扩展隔离轨道与信任合同设计

**状态：修订设计提案（按 2026-12-16 审批裁决修订；尚未批准为现行合同，不构成生产代码实施、正式包门禁放行或远程操作授权）。**

本文档在 [跨包插拔底座规范](../../specs/v2/pluggable-substrate.md)（已合入）与 [V2 扩展中心合同](../../specs/v2/extension-center.md)（提案）的边界内，针对第三方可执行 GUI 扩展定义独立隔离轨道的 **Schema、不可变存储、字节身份校验、分层原生确认、候选隔离容器、限时受控资源协议与受限宿主消息桥**，并明确 G01-a / G01-b / G01-c 的前置验证门禁。

---

## 1. 基线核查与现存缺口

基于本地 `main`（`6f3043b020`）核对 Desktop、Schema 与 App 源码。当前仓库已有两条并存的扩展基础：

- **开发态 `.ocdx` 管理器（`omnixa.gui-extension/1`）**：仅用于开发构建与静态预览，正式构建由 [ipc-handlers/extensions.ts](../../packages/desktop/src/main/ipc-handlers/extensions.ts#L34-L44) 的 `app.isPackaged` 拦截。
- **本地受管包生命周期（`omnixa.local-package/1`）**：已实现只读预览、本地包仓库与主进程原生确认（[package-confirmation.ts](../../packages/desktop/src/main/extension/package-confirmation.ts#L51)、[package-dialog.ts](../../packages/desktop/src/main/extension/package-dialog.ts)），但其窗口代码明确提示“无独立沙箱”，仅适用于受审查试点，不适用于一般来源第三方 GUI。

针对一般第三方 GUI 隔离轨道（G01），现网仍存在 **5 个必须由本设计闭环的缺口**：

| 维度                   | 现网实现                                                                                                                                                                                                                                                                                                                                                | 合同缺口与风险                                                                                                                                                                               |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安装与启用（B01）      | [manager.ts](../../packages/desktop/src/main/extension/manager.ts#L144-L166) 的开发态 `install()` 仅消费 `/1`、直接写入 `enabled: true` 并按 `id` 删旧覆写；[host.ts](../../packages/desktop/src/main/extension/host.ts#L679-L685) 安装后立即激活；[host.remove](../../packages/desktop/src/main/extension/host.ts#L686-L697) 同步清空 `state` 命名空间 | 安装、授权、启用耦合；同 ID 覆盖无法做到候选版 B 失败保留已获准版 A；旧 `remove` 清理用户数据的行为**不可复用**于新轨道                                                                      |
| 内容身份持久化         | [schema.ts](../../packages/desktop/src/main/storage/schema.ts#L33-L49) 的 `extension` / `extension_file` 表仅存 `id / enabled / manifest / revision / data`                                                                                                                                                                                             | 未持久化归档 `content_digest`、逐文件 `sha256`、显式能力授权及激活/回退指针；读取与运行前未按已授权摘要校验真实字节                                                                          |
| 静态资源隔离           | [assets.ts](../../packages/desktop/src/main/extension/assets.ts#L30-L45) 通过固定路径 `oc://extensions/<id>/<path>` 提供文件，响应头带 `Access-Control-Allow-Origin: *`，无 CSP、无 `nosniff`                                                                                                                                                           | 全部扩展共享同一 origin（`oc://extensions`）且路径可预测；缺乏挂载级令牌与每次请求实时复核授权和字节完整性的机制                                                                             |
| 子框架导航与隔离边界   | [security.ts](../../packages/desktop/src/main/windows/security.ts#L69-L80) 的 `wireNavigationPolicy` 使用 `will-navigate` 与 `setWindowOpenHandler`；`wireRendererHeaders`（[security.ts](../../packages/desktop/src/main/windows/security.ts#L82-L95)）仅对主框架注入 sidecar 凭据                                                                     | Electron 官方文档明确 `will-navigate` **仅覆盖主框架**，子框架导航需另行控制（如 `will-frame-navigate`）；CSP `connect-src` 也不覆盖文档自导航，容器隔离属性必须由真实 Electron 夹具实测验证 |
| 主进程代码与正式包门禁 | [module.ts](../../packages/desktop/src/main/extension/module.ts#L24-L46) 允许 `main` 导入 `electron` 与全部 Node 内置模块并在主进程同进程执行；`app.isPackaged` 统一拦截                                                                                                                                                                                | 清单无法限制同进程代码；**正式包必须继续永久拦截第三方 Electron `main`**                                                                                                                     |

---

## 2. 双轨目标架构与已锁定裁决

遵循 [pluggable-substrate.md](../../specs/v2/pluggable-substrate.md) 第 1–3 节，GUI 扩展维持两条互不混用的轨道：

```text
Omnixa App / Desktop
│
├── 轨道 1：官方内置 GUI 扩展（保持不变）
│   ├── 现有 @omnixa/gui-extensions SDK
│   ├── 共享 Solid Renderer + 已审查主进程 IPC
│   └── 随 Omnixa 正式构建签名发布
│
├── 轨道 2：第三方隔离 Web Panel 扩展（G01 目标，仅限 omnixa.gui-extension/2，禁止 main）
│   ├── 不可变安装物：按 (extension_id, content_digest) 原子落库 + 逐文件 SHA-256 校验
│   ├── 三层主进程原生确认：安装管理确认 → 精确内容能力授权 → 独立启用确认
│   ├── 隔离渲染容器（候选）：无同源 sandboxed <iframe> 或独立非持久 partition WebContentsView（由 G01-b 真实 Electron 夹具裁决）
│   ├── 限时受控资源：按挂载签发动态前缀，每次请求实时复核启用态、授权态与字节摘要
│   └── 受限宿主消息桥：绑定挂载身份与代际（mountID + epoch），零凭据暴露
│
└── 权威业务链路（唯一写通道，不变）
    └── Client → Protocol → Server → Core
```

### 已锁定的四项设计裁决（2026-12-16 审批定型）

| 决策项                             | 锁定方案                                                                                                                                                                                                                                                                                                                                           |
| :--------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **本机管理授权交互**               | 采用**主进程控制的原生确认**（如复用 [package-confirmation.ts](../../packages/desktop/src/main/extension/package-confirmation.ts) 的“仅由主进程拼装权威文案、绝不信任渲染端传入文案”模式；若采用独立确认窗口，必须独立受信、禁止任何第三方内容与通用管理桥进入）。确认严格绑定本次操作、精确字节摘要与本机目标。本条定型设计方案，不执行权限变更。 |
| **`panel.storage` 升级与数据保留** | 默认按 `(extension_id, content_digest)` 隔离；候选版 B **不能自动读取**旧版 A 的数据。用户可显式选择**复制允许的数据到 B**，或让 B 使用空命名空间；**两者均保留 A**。配额同时计入保留数据与迁移占用，迁移超限时明确失败，不自动删除 A。同名 ID 不证明发布者连续性；绝不运行任意迁移脚本。                                                          |
| **安装来源范围**                   | G01-a 新轨道**仅接收本地归档字节（`Uint8Array`）**；明确拒绝 URL，不新增下载器或自动更新器。旧开发态 `download(url)` 行为的清理单独评估，不为本阶段顺带扩大范围。                                                                                                                                                                                  |
| **清单 Schema 版本**               | 锁定独立 **`omnixa.gui-extension/2`**，固定 `runtime: "web_panel"`，**禁止 `main` 字段**；彻底清除 `legacy_dev` 混用与二选一表述。旧 `omnixa.gui-extension/1` 仅保留既有开发态/只读检查语义，**绝不能根据旧 `extension.enabled` 自动生成新轨道授权**。                                                                                             |

### 不可违背的架构红线

1. **第三方 Electron `main` 永久阻断**：G01 不开放任何第三方主进程代码，正式包继续永久拒绝第三方 `main`。
2. **单一业务写入与事件流**：第三方 Web Panel 不得持有 sidecar/Server 凭据、不得直连业务写入 API、不得自建第二条 SSE 流；一切业务读取与建议经宿主消息桥转发至权威链路。
3. **停用、撤销、回退与卸载均保留用户数据**：上述操作只撤回执行与访问，绝不级联删除 `panel.storage`、Session、用户资产、`WorkArtifact`、`WorkReview`、`Schedule` 或在途后端运行；清空面板数据必须是独立、可预览且经用户显式确认的操作。
4. **管理授权不可冒充**：普通登录、`localhost`、包哈希/签名、UI 复选框、渲染端传入的 `authorized: true` 或另一端成功，均不构成安装管理授权（对齐 `extension-center.md` B03）。

---

## 3. Schema 合同（`packages/schema`）

在 [gui-extension.ts](../../packages/schema/src/gui-extension.ts) 中新增独立的 `omnixa.gui-extension/2` 契约，与旧 `omnixa.gui-extension/1` 及 `omnixa.local-package/1` 严格区分。**清单中的能力声明仅为静态申请，绝不自动授予权限。**

### 3.1 Manifest（`omnixa.gui-extension/2`）

| 字段               | 类型 / 约束                                                                  | 说明                                                                          |
| :----------------- | :--------------------------------------------------------------------------- | :---------------------------------------------------------------------------- |
| `schema`           | `Schema.Literal("omnixa.gui-extension/2")`                                   | 锁定新轨道版本，拒绝与 `/1` 混用                                              |
| `runtime`          | `Schema.Literal("web_panel")`                                                | 固定为隔离 Web Panel 轨道                                                     |
| `id`               | `^[a-z0-9][a-z0-9._-]*$`（1..128），不可命中保留前缀 `omnixa*` 或内置扩展 ID | 扩展逻辑标识（同名 ID 不证明发布者连续性）                                    |
| `name` / `version` | 非空受限字符串（1..256 / 1..128）                                            | 展示名与作者版本（不作为唯一内容身份）                                        |
| `webPanel.entry`   | 归档内相对路径，受 `archivePath` 校验且必须以 `.html` 结尾                   | 面板入口 HTML，必须存在于归档文件表中                                         |
| `webPanel.slot`    | `Schema.Literal("side_panel")`                                               | 首发仅开放侧边面板槽位，不开放标题栏/菜单栏/原生窗口劫持                      |
| `webPanel.title`   | 非空受限字符串（1..64）                                                      | 宿主渲染的标签标题，不信任面板自改标题栏                                      |
| `capabilities`     | `WebPanelCapability` 去重数组，默认 `[]`                                     | 申请的最小能力集合，禁止未知字符串                                            |
| `main`             | **禁止存在**（Schema 中显式拒绝 `main` 键出现）                              | 任何包含 `main` 字段的 `/2` 归档在预览与安装入口一律报 `invalidManifest` 拒绝 |

### 3.2 最小能力白名单（`WebPanelCapability`）

首发仅定义 **3 项** 显式能力，全部默认关闭，按精确 `(extension_id, content_digest)` 单独审批：

| 能力标识                 | 对应消息桥方法                         | 允许范围                                                                               | 明确禁止                                                                               |
| :----------------------- | :------------------------------------- | :------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------- |
| `session.context.read`   | `session.context.read`                 | 按有界 DTO 读取当前挂载会话的用户授权范围内最少只读数据（详见 §6.3）                   | 禁止跨会话读取、禁止读取凭据/环境变量/私有推理；**不宣称“脱敏”能保证用户文本不含秘密** |
| `session.intent.propose` | `session.intent.propose`               | 向宿主提交绑定当前挂载目标的动作建议，须由用户在宿主界面显式确认后方可执行             | 禁止自动提交 Prompt、静默执行工具、绕过权限审批或跨目标执行                            |
| `panel.storage`          | `panel.storage.get` / `set` / `delete` | 读写主进程派生的专属命名空间 `(extension_id, content_digest)` 下的受配额 JSON/标量键值 | 禁止访问其他摘要或扩展的数据、禁止接触宿主 `state`/`draft` 表、禁止自动读取旧版数据    |

> **基础呈现协议（无需额外能力）**：`host.ready`、`host.resize` 及宿主单向推送的 `theme`（语义 token 投影）与 `locale`，不携带业务数据。网络外联默认受限于容器与协议拦截策略，首发不开放任何外网能力声明（外联阻断须由 G01-b 真实 Electron 夹具验证，不单凭 CSP 字符串宣称“完全离线”）。

---

## 4. Desktop 不可变存储、分层确认与回退状态机（G01-a）

### 4.1 持久化模型与 `panel.storage` Owner

Desktop SQLite 通过 Drizzle 增量迁移新增独立表组，**不修改旧 `extension` / `extension_file` 表的开发态语义**；`panel.storage` 由 Desktop 主进程 SQLite 独占持有（可复用既有 SQLite 底层实现，但消息桥只能通过主进程派生的 `(extension_id, content_digest)` 命名空间读写，严禁暴露任意键前缀）：

```sql
-- 1. 不可变安装物：仅存 omnixa.gui-extension/2 (runtime='web_panel')；同 (id, content_digest) 只读不覆写
web_panel_artifact (
  extension_id    TEXT NOT NULL,
  content_digest  TEXT NOT NULL, -- 从冻结归档字节实算的 SHA-256（64 位小写 hex）
  version         TEXT NOT NULL,
  manifest_json   TEXT NOT NULL,
  installed_at    INTEGER NOT NULL,
  PRIMARY KEY (extension_id, content_digest)
)

-- 2. 安装物文件明细：与 manifest、入口、归档摘要在同一次解析的同一事务内原子写入
web_panel_artifact_file (
  extension_id    TEXT NOT NULL,
  content_digest  TEXT NOT NULL,
  path            TEXT NOT NULL,
  sha256          TEXT NOT NULL,
  byte_length     INTEGER NOT NULL,
  data            BLOB NOT NULL,
  PRIMARY KEY (extension_id, content_digest, path)
)

-- 3. 精确内容能力授权：按 (extension_id, content_digest) 独立记录与撤销
web_panel_grant (
  extension_id              TEXT NOT NULL,
  content_digest            TEXT NOT NULL,
  granted_capabilities_json TEXT NOT NULL, -- 规范化排序后的能力白名单 JSON
  granted_at                INTEGER NOT NULL,
  revoked_at                INTEGER,       -- 非空即失效；撤销 B 仅写 B 行，不影响 A
  PRIMARY KEY (extension_id, content_digest)
)

-- 4. 激活指针：管理当前激活摘要、上一已获准回退摘要与全局递增代际
web_panel_activation (
  extension_id     TEXT PRIMARY KEY,
  active_digest    TEXT,          -- 当前启用或停用前的摘要
  previous_digest  TEXT,          -- 升级切换前最近一个已获准的摘要
  enabled          INTEGER NOT NULL DEFAULT 0,
  revision         INTEGER NOT NULL DEFAULT 0 -- 每次启用/切换/回退/停用及当前激活摘要撤销时严格单调递增（仅撤销候选 B 的 grant 不改变运行 A 的激活代际），驱逐旧异步与旧端口
)

-- 5. 面板用户数据（按摘要隔离，停用/撤销/回退/卸载均保留，仅由独立确认清空）
web_panel_storage (
  extension_id    TEXT NOT NULL,
  content_digest  TEXT NOT NULL,
  key             TEXT NOT NULL,
  value_json      TEXT NOT NULL,
  byte_length     INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  PRIMARY KEY (extension_id, content_digest, key)
)
```

**配额与迁移规则**：

- 每个 `extension_id` 跨所有保留摘要（包括旧版 A 与已迁移新版 B）共享受控总配额（例如单扩展总计 `2 MiB`、单摘要上限 `1 MiB`、单键上限 `64 KiB`），配额明确计入保留数据与迁移占用。
- 用户选择从已安装且曾获准的摘要 A 向新摘要 B 迁移数据时，仅允许宿主执行**受控键值白名单浅拷贝**（不执行任何扩展脚本）；若目标占用超配额，迁移事务**明确失败并回滚**，绝不自动删除 A 的数据。
- **清空数据（`WebPanelPurgeData`）**为独立操作：先向用户展示待清空的 `(extension_id, content_digest)`、键数与字节数预览，再经主进程原生确认后方可执行删除。

### 4.2 分层原生确认与 6 步分离流程（落实 B01）

所有安装、授权、启用、迁移与清空操作均采用 **主进程控制的原生确认**，严格禁止渲染端传入通用 `authorized: true` 或自定义确认文案；窗口销毁、用户取消、归档内容变化或本机目标变化时，确认立即作废：

1. **只读预览（`WebPanelPreview`）**：
   - 仅接收本地归档字节（`Uint8Array`），拒绝 URL。
   - 主进程在单次解析中冻结字节副本，复用 [archive.ts](../../packages/desktop/src/main/extension/archive.ts) 边界/路径校验，重算归档 `contentDigest` 与逐文件 `sha256`，校验 `schema === "omnixa.gui-extension/2"`、`runtime === "web_panel"`、无 `main` 字段、入口 HTML 存在。
   - **零数据库写入、零代码执行**；返回 `Preview` 供扩展中心展示（主进程在后续步骤中绝不信任渲染端回传的摘要或文件清单）。
2. **本次安装管理确认（`WebPanelInstall` 前置门）**：
   - 主进程对本次传入的原始归档字节重新执行完整解析与 `contentDigest` 计算，弹出主进程原生确认对话框，展示操作名（“安装并保持停用 / 暂存候选版”）、扩展 ID、版本、`contentDigest`、声明能力与本机目标。
   - 确认取消或主窗口已销毁时直接中止，**零写库**。
3. **登记不可变候选、保持未启用**：
   - 在同一 SQLite 事务内原子写入本次解析产出的 `web_panel_artifact` 与 `web_panel_artifact_file`（同一 `(id, content_digest)` 重试幂等返回，绝不覆写不同内容）。
   - 若该 `id` 尚无 `web_panel_activation` 行，插入 `enabled = 0, active_digest = NULL, revision = 1`；若已有正在运行的已获准版 A，**完全不改动 `active_digest` 与 `enabled`**。本阶段不新增发布者签名体系。
4. **精确内容的能力授权（`WebPanelAuthorize`）**：
   - 由主进程原生确认界面显式展示本次操作（“授权扩展能力”）、`(extension_id, content_digest)` 与逐项申请能力清单；确认后写入 `web_panel_grant`（`revoked_at = NULL`）。
   - 任何 `content_digest` 变化或能力集合扩大均须重新显式授权，绝不沿用旧版本授权或旧 `/1` 的 `enabled` 状态。
5. **独立启用确认（`WebPanelEnable` 前置门）**：
   - 能力授权与启用确认可在同一原生界面中分项呈现，但必须明确标示各自操作与范围（例如“授权上述能力并启用此版本”vs“仅授权，暂不启用”），并共同绑定精确 `(extension_id, content_digest, granted_capabilities)` 与本机目标。
6. **串行启用、原子提交与防竞态 A/B 回退**：
   - 复用同扩展串行生命周期队列与严格单调递增的 `revision`（`enabled = 1` 表示启用意图，挂载成功才对外呈现运行就绪）：
     - **准备与前置校验（不签发资源）**：读取并捕获旧激活代际 `r0` 与旧摘要 `A`；准备阶段仅核验目标 `B` 存在于 `web_panel_artifact`、`web_panel_grant` 有效且覆盖全部声明能力、确认目标未变，并实时重算入口文件 `sha256` 与 `web_panel_artifact_file.sha256` 一致，**不向 `B` 签发可用资源或业务端口**。任一校验失败即中止，保持当前版 `A` 原样运行。
     - **原子提交激活指针（`r0 → r1`）**：准备完成后，在同扩展串行提交边界内复核 `current.revision === r0`、`B` 授权仍有效且确认目标未变；原子保存回退摘要 `previous_digest = A`，将 `active_digest` 切为 `B`、`enabled` 置 `1`，并把 `revision` 递增为 `r1`。
     - **提交后签发挂载与实时门禁**：仅在 `r1` 提交成功后，为 `B` 创建绑定 `r1` 的 `PanelMount`、资源令牌与隔离容器；入口及子资源加载继续严格执行 §5.2 的实时门禁，**绝不新增临时绕过通道**。
     - **异步回执与防覆盖后续撤销**：`B` 挂载成功或失败的异步回调，只能在串行队列内处理仍满足 `active_digest === B && revision === r1 && enabled === 1` 的本次激活（成功路径还须复核 `B` 授权仍有效）；旧操作绝不得继续用 `r0` 作为提交后的回退代际。若期间用户已执行停用、撤销或新切换（导致 `revision > r1`），迟到的成功或失败回调只销毁自身临时挂载与资源令牌，**绝不写回激活状态或重新启用**。
     - **初始化失败回退与阻断（`r1 → r2`）**：`B` 初始化失败时，仅当当前状态仍为本次 `B / r1`（`active_digest === B && revision === r1 && enabled === 1`）时进入回退：若捕获的旧版 `A` 仍存在有效授权（`revoked_at IS NULL`）且字节校验通过，则原子切回 `active_digest = A`、`enabled = 1` 并生成新代际 `r2`，随后以 `r2` 为 `A` 重新挂载；若不存在可恢复的 `A`（如首次启用失败或 `A` 已被撤销/不再完整），则原子写入 `enabled = 0` 并递增 `revision` 进入显式阻断状态并上报诊断，**绝不静默启用第三版本**。
     - **按摘要精确撤销**：撤销候选 `B`（`WebPanelRevoke(id, digestB)`）仅置 `web_panel_grant(id, digestB).revoked_at = now`，不改变运行中 `A` 的激活代际且**绝不误停当前运行的 `A`**；仅当被撤销摘要等于 `active_digest` 且 `enabled === 1` 时，才递增 `revision`、置 `enabled = 0` 并立即销毁运行中的面板挂载与资源令牌。
     - **停用与卸载保留数据**：`WebPanelDisable` 仅置 `enabled = 0` 并递增 `revision`，保留安装物与 `web_panel_storage`；`WebPanelRemove(id, digest?)` 先撤回对应运行实例并清理不再被引用的 `web_panel_artifact*` 与 `web_panel_grant`，**保留 `web_panel_storage` 供原获准版本重装或显式迁移恢复**。
     - **重启恢复**：应用重启冷启动时，仅依据持久化的 `web_panel_activation` 与有效 `web_panel_grant` 重建待挂载状态；**绝不恢复**上次进程的 `sessionNonce`、`MessagePort` 或历史安装确认。

---

## 5. 候选隔离容器与限时受控资源协议（G01-b）

### 5.1 候选容器与真实 Electron 先验夹具

根据 2026-12-16 审批裁决与浏览器标准依据，**将无同源 sandboxed `<iframe>` 定位为候选容器（而非既定默认容器）**，由 G01-b 首步的**真实 Electron 隔离夹具**实测裁决容器选型：

| 候选方案                                             | 关键隔离机制与已知约束                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 选型门禁                                                                                                                          |
| :--------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- |
| **候选 A：无同源 sandboxed `<iframe>`**              | `sandbox="allow-scripts"`（禁止 `allow-same-origin`、`allow-top-navigation`、`allow-popups`、`allow-downloads`）。注意：① 不可访问宿主 DOM，但按 WHATWG HTML §7.2.1.3.1，跨源子框架仍可取得受限 `WindowProxy`（`window.parent`）并调用 `postMessage`，宿主必须拒绝一切普通 `window.onmessage` 业务调用；② 按 W3C CSP Level 3 §6.1.2，`connect-src 'none'` 仅约束脚本连接接口，不单独阻断文档自导航；③ 按 Electron `webContents` 文档，[security.ts](../../packages/desktop/src/main/windows/security.ts#L69) 的 `will-navigate` 仅覆盖主框架，必须另行拦截子框架导航（`will-frame-navigate`）与弹窗/下载 | **须先经真实 Electron 夹具全部实证通过方可定为默认容器**                                                                          |
| **候选 B：独立非持久 `partition` `WebContentsView`** | 复用 [embeds.ts](../../packages/desktop/src/main/extension/embeds.ts) 布局与所有权回收机制，配合独立内存 `partition: "ext-panel:<mountID>"`、`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、`webSecurity: true`、`preload: undefined`，并在该 `WebContents` 上绑定 `will-navigate`、`will-frame-navigate`、`setWindowOpenHandler` 与下载拦截                                                                                                                                                                                                                                       | 若候选 A 在仓库锁定 Electron 版本下无法完整证明所有隔离属性，**直接切换候选 B，绝不通过放宽 `sandbox` 或 `webSecurity` 绕过验证** |

**G01-b 真实 Electron 隔离夹具必须同时证明**：

1. 正向可用性：受控入口 HTML、同包 JS / ES module、CSS、图片与字体可正常加载（验证 `opaque origin`、自定义协议、CSP `'self'` 与资源 CORS 的实际组合行为，不凭静态推导假设，且**绝不将 `Origin: null` 作为面板身份**）。
2. 负向隔离性：外联网络请求（`fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `sendBeacon` / 外部图片与脚本）、子框架自导航、顶层跳转、弹窗（`window.open` / `target="_blank"`）、文件下载、跨面板存储/DOM 访问、以及 preload 与宿主管理 IPC 访问均被实际阻断。
3. 隐藏/非激活强制约束：面板隐藏或标签切离（`!active`）时，由**宿主直接卸载容器、冻结挂载或拒绝桥调用**，绝不依赖第三方脚本自觉停止轮询。

### 5.2 限时动态资源前缀协议（独立于旧 `oc://extensions/<id>/`）

1. **挂载级随机前缀**：
   - 主进程仅在激活指针已原子提交为目标摘要与新代际 `r1`（见 §4.2 第 6 步）且校验通过后，为该挂载创建绑定 `r1` 的 `PanelMount`（见 §6.1），生成 256-bit 加密随机 `sessionNonce` 并签发唯一入口 URL：`oc://ext-panel/<sessionNonce>/<entryPath>`。
   - `sessionNonce` 设有限期（默认 60 分钟，允许活跃合法挂载续期或重建），有效期内用于同一挂载加载其归档内静态子资源（不宣称“一次性 URL”）。
2. **每次请求实时复核**：
   - 查主进程内存表 `panelMountsByNonce.get(nonce)`：缺失、已过期、所属窗口已关闭或面板已隐藏/销毁 → 立即 `404`。
   - 核对实时激活与授权：`web_panel_activation.enabled === 1`、`active_digest === mount.contentDigest`、`revision === mount.revision`、`web_panel_grant.revoked_at IS NULL`；任一不符立即删除内存项并返回 `403` / `404`。
   - 按 `archivePath` 校验请求路径，读取 `web_panel_artifact_file` 并在输出前校验 `sha256(data) === row.sha256`（至少覆盖 HTML/JS/CSS 与全部可执行文本；大媒体遵循入库校验 + 摘要一致性保证），不匹配则 fail-closed 返回 `500` 并撤销该挂载。
3. **强制安全响应头**（字符串配置按 Electron 夹具实际行为定型，并接受夹具行为验收）：
   - 严格 `Content-Security-Policy`（起始基线：`default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors oc://renderer`；开发态仅放行精确 `ELECTRON_RENDERER_URL` origin，禁止 `*`；若 `opaque origin` 下 `'self'` 对自定义协议子资源加载存在兼容边界，按 G01-b 夹具实测锁定精确的 `oc://ext-panel/<sessionNonce>/` 源，不放宽到其他扩展或外网）。
   - `X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Cache-Control: no-store`。
   - **严禁设置 `Access-Control-Allow-Origin: *`**。

---

## 6. 受限宿主消息桥（身份、代际与有界协议）

### 6.1 宿主持有的挂载记录（`PanelMount`）

宿主主进程（与窗口宿主协同）为每一次可见挂载维护权威记录，**业务目标完全由宿主捕获，绝不采用面板自报的任意 `sessionID` / `serverID` / `location`**：

```ts
type PanelMount = {
  readonly mountID: string // 每次挂载唯一随机 ID
  readonly nonce: string // 绑定资源前缀令牌
  readonly extensionID: string
  readonly contentDigest: string // 精确授权字节摘要
  readonly revision: number // 对齐 web_panel_activation.revision
  readonly windowID: number // 宿主 BrowserWindow ID
  readonly frameToken?: string // 绑定的获准文档/子框架标识
  readonly target: {
    readonly serverID: string
    readonly serverAttempt: number // 断线重连后递增，使旧代际立即失效
    readonly locationDirectory: string
    readonly locationWorkspaceID?: string
    readonly sessionID?: string
  }
  readonly epoch: number // 每次目标切换、重连、隐藏重挂或权限变化严格递增
  readonly grantedCapabilities: readonly WebPanelCapability[]
  readonly expiresAt: number
}
```

### 6.2 端口移交与导航撤销规则

- **单次绑定移交**：宿主为当前 `(mountID, epoch)` 创建专属 `MessageChannel`，仅在确认加载完成的文档为本次批准的 `oc://ext-panel/<nonce>/<entryPath>` 时移交 `port2`；移交标记为已消费，**严禁在任意后续 `load` 事件上自动重新授予端口**。
- **导航/变更即撤销**：一旦检测到子框架发起导航（`will-frame-navigate`）、目标切换（`sessionID` / `location` / `serverAttempt` 变化）、面板隐藏、窗口关闭、令牌过期、停用或撤销，宿主立即执行：`port1.close()` + 递增或注销 `mount` + 删除 `nonce` 映射。
- **拒绝普通窗口消息**：宿主渲染端全局忽略一切来自普通 `window.onmessage` 的扩展业务请求，所有合法通信只经已登记且未关闭的 `port1` 入口。

### 6.3 协议帧形状、错误码与白名单方法映射

所有帧均通过 Effect `Schema` 严格解码，强制携带 `mountID` 与 `epoch`（并辅以每个 `epoch` 切换即销毁重签端口的双重隔离），超过配额（单帧 `<= 256 KiB`、在途未决 `<= 8`、速率 `<= 30 req/s`）立即拒绝：

```ts
// Panel → Host 请求帧
type BridgeRequest = {
  readonly mountID: string
  readonly epoch: number
  readonly id: string
  readonly method: BridgeMethod
  readonly params?: unknown
}

// Host → Panel 响应帧
type BridgeResponse =
  | {
      readonly mountID: string
      readonly epoch: number
      readonly id: string
      readonly ok: true
      readonly result: unknown
    }
  | {
      readonly mountID: string
      readonly epoch: number
      readonly id: string
      readonly ok: false
      readonly error: {
        readonly code: "unauthorized" | "invalid_input" | "payload_too_large" | "rate_limited" | "unavailable"
        readonly message: string
      }
    }

// Host → Panel 单向推送事件帧
type BridgeEvent = {
  readonly mountID: string
  readonly epoch: number
  readonly event: "theme" | "locale" | "session.context" | "revoked"
  readonly payload: unknown
}
```

**有限白名单方法、能力映射与有界 DTO**：

| `method`                               | 所需 capability          | 输入 / 输出约束                                                                                                                                                                                                                                                                          | 异步与代际校验规则                                                                                                                                               |
| :------------------------------------- | :----------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `host.ready`                           | 无                       | 输入 `{}`；输出 `{ theme, locale, capabilities }`                                                                                                                                                                                                                                        | 核对 `mountID + epoch` 匹配；重复调用幂等                                                                                                                        |
| `host.resize`                          | 无                       | 输入 `{ height: number }`（有限范围 `0..10000`）；输出 `{ ok: true }`                                                                                                                                                                                                                    | 核对 `mountID + epoch` 匹配，仅影响当前面板容器高度                                                                                                              |
| `session.context.read`                 | `session.context.read`   | 输入 `{ maxMessages?: number }`（上限 `20`）；输出**有界 DTO**：`{ sessionID, title, directory, messages: Array<{ id, role, text }> }`（`role` 仅限 `"user"` 或 `"assistant"`，单条 `text <= 4,000` 字符，总字符 `<= 32,000`，仅含当前挂载会话且不含工具原始密文、私有推理、凭据或 env） | 启动与返回时**双向核对**捕获的 `(mountID, epoch, serverAttempt, sessionID)` 与授权态；任一变化即丢弃结果并返回 `unavailable`                                     |
| `session.intent.propose`               | `session.intent.propose` | 输入 `{ kind: "prefill_prompt", text: string }`（`text <= 8,000` 字符，G01-b 首发仅开放需用户显式点击确认的输入框预填建议）；输出 `{ proposalID, status: "pending_user_confirmation" }`                                                                                                  | 提案持久化/暂存绑定捕获的 `(mountID, epoch, target)`；**用户点击确认前复核目标与挂载代际仍一致**，切换 Session、断线重连或撤销后该提案自动失效，绝不可跨目标执行 |
| `panel.storage.get` / `set` / `delete` | `panel.storage`          | `key`（1..128 字符），`value` 经 JSON 编码 `<= 64 KiB`，单摘要总占用 `<= 1 MiB`                                                                                                                                                                                                          | 主进程强制派生 `(extensionID, contentDigest)` 作用域；操作前后核对授权与 `epoch`                                                                                 |

**禁止跨越消息桥的数据**：sidecar 密码、Basic Auth / Bearer Token、OAuth 凭据、API Key、宿主 `process.env`、任意文件系统路径、原始 `ExtensionCall` / 管理 RPC、其他会话或跨项目数据。

---

## 7. 分阶段实施路线与验收门禁

三个阶段严格隔离，每阶段需独立派发与独立验收，不混入同一 PR：

| 阶段      | 交付范围                                                                                                                                                                | 正式包门禁状态                                                                        | 必须通过的验证证据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :-------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **G01-a** | `omnixa.gui-extension/2` Schema + Desktop 5 表迁移 + 本地字节导入 + 分层原生确认 + 不可变安装/授权/启用/按摘要撤销/防竞态回退 + `panel.storage` 隔离与显式迁移/独立清空 | **保持关闭**（`app.isPackaged` 继续拒绝）                                             | 纯 Schema / SQLite / 状态机自动化测试覆盖：① 预览与取消确认前零写库；② 拒绝 URL 与含 `main` 的 `/2` 归档；③ 篡改单字节或扩权未重审 fail-closed；④ 安装后 `enabled=0` 且不覆写版 A；⑤ 首次启用 B、A→B 成功、B 初始化失败仅在仍为 `B / r1` 时切回 A 并生成新代际 `r2`、B 初始化期间停用/撤销后的迟到成功与迟到失败均不重新启用，撤销候选 B 不误停 A 且不改变 A 代际，A 失权时回退进入阻断；⑥ 停用/撤销/卸载/重装/回退均保留 `panel.storage`，显式迁移超配额失败且不删 A，独立清空前预览并确认；⑦ 重启仅恢复持久激活指针，不恢复 `nonce`/端口/确认。已有 `manager`/`lifecycle`/`storage` 测试仅作复用起点，不替代新合同测试 |
| **G01-b** | **先**完成真实 Electron 隔离夹具裁决容器（候选 A vs 候选 B），**再**实现 `oc://ext-panel/<nonce>/` 资源协议 + `PanelMount` + 端口绑定移交 + `MessageChannel` 白名单桥   | **保持关闭**（仅开发态 / 测试态验证）                                                 | 拆分为两类确定性测试（均不依赖真实模型、Server 凭据或外网）：① **纯状态机与协议测试**（真实 `MessagePort`/原始帧覆盖旧 `epoch`、伪造 `mountID`、未知方法、非法参数、`payload_too_large`、限流、撤销、迟到响应与失效提案，断言零越界业务调用与零失效写入）；② **真实 Electron 浏览器隔离夹具测试**（实测 `r1` 提交后的资源加载门禁与挂载回执、外联阻断、子框架导航与弹窗/下载拦截、导航即撤端口且后续 `load` 不重授、跨扩展隔离、非激活/隐藏面板由宿主卸载或拒绝、preload/管理 IPC 不可达）。**仅测 CSP/响应头/路由字符串不构成通过证据**                                                                                 |
| **G01-c** | 基于 G01-a/b 全部确定性证据的独立安全复核与正式包分级门禁评审                                                                                                           | **仅单独评估是否放行“无 `main` 隔离 Web Panel”；第三方 Electron `main` 永久保持拦截** | ① 完整威胁模型与实机隔离复核记录；② 明确的人类授权签发正式包门禁变更；③ 端到端全路径回归（导入、分层确认、授权、启用、升级迁移、撤销回退与重启恢复）全通过                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

---

## 8. 规范与浏览器行为依据

- **仓库现行合同与提案**：[pluggable-substrate.md](../../specs/v2/pluggable-substrate.md)、[extension-center.md](../../specs/v2/extension-center.md)、[docs/extension-center/README.md](./README.md)、[local-package-lifecycle.md](./local-package-lifecycle.md)。
- **Desktop 关键参照实现**：[archive.ts](../../packages/desktop/src/main/extension/archive.ts)、[manager.ts](../../packages/desktop/src/main/extension/manager.ts)、[host.ts](../../packages/desktop/src/main/extension/host.ts)、[assets.ts](../../packages/desktop/src/main/extension/assets.ts)、[embeds.ts](../../packages/desktop/src/main/extension/embeds.ts)、[package-confirmation.ts](../../packages/desktop/src/main/extension/package-confirmation.ts)、[security.ts](../../packages/desktop/src/main/windows/security.ts)。
- **外部浏览器与运行时规范依据**（用于界定静态设计不可省略的运行时边界；最终结论以 G01-b 仓库锁定版本的真实 Electron 夹具实测为准）：
  - Electron `webContents` API（`https://www.electronjs.org/docs/latest/api/web-contents`）：区分子框架导航事件 `will-frame-navigate` 与仅主框架触发的 `will-navigate`。
  - W3C CSP Level 3 §6.1.2（`https://www.w3.org/TR/CSP3/`）：`connect-src` 约束脚本连接接口，不构成对所有文档导航的总禁令。
  - WHATWG HTML §7.2.1.3.1（`https://html.spec.whatwg.org/multipage/nav-history-apis.html`）：跨源子框架仍可访问受限 `WindowProxy` 的 `parent` 与 `postMessage`。

> **留待后续独立确认的跨端边界**：本设计锁定 Desktop 侧 G01 第三方隔离 Web Panel 方案；远端 Server 安装管理凭据、发布者签名体系与一般来源 Server 代码隔离仍按 [extension-center.md §10](../../specs/v2/extension-center.md#L187-L198) 留待后续专项评估，不在 G01 范围内。
