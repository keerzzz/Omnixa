# G01-e：第三方隔离扩展管理面合同（修订草案）

**状态：候选实现按修订草案落地，待 lead 批准；本文不构成正式包放行、生产准入或远程操作授权。**

本文定义 `omnixa.gui-extension/2` 隔离管理页、后端管理 RPC 及两条身份链的绑定。第 1 节与第 4.1 节的“现状”均指基线 `7ea0614f7f`；第 2–9 节记录目标合同与审批边界；第 10 节记录候选实现、可复核证据及缺口。

“零管理分派”分两层：宿主在发起 RPC 前发现绑定失效时，不发管理请求；若发出后才在 Core 复核时发现失效，`Rpc.call` 可返回 `rpc.stale_target`，handler 调用次数必须为零。只读绑定查询不计作管理调用。已经分派的操作不能承诺回滚，过期响应不得送回旧页或自动重放。

---

## 1. 实施前的基线证据（`7ea0614f7f`）

| 维度                   | 现状                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | 依据                                                                                                                                                                                                                                                                                                                                                                       |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/2` 清单与槽位        | 固定 `runtime: "web_panel"`，仅含 `webPanel.{entry,slot,title}` 与 `capabilities`；严格拒绝 `main` 与未知字段；`WebPanelSlot` 当前仅为 `"side_panel"`；能力当前仅 `session.context.read`、`session.intent.propose`、`panel.storage`                                                                                                                                                                                                                                                                                                                                       | [gui-extension.ts](../../packages/schema/src/gui-extension.ts) `WebPanelManifest`、`WebPanelSlot`、`webPanelCapabilities`                                                                                                                                                                                                                                                  |
| `/2` 桥与配额          | 方法为 `host.ready`、`host.resize`、`session.context.read`、`session.intent.propose`、`panel.storage.{get,set,delete}`；单帧 ≤256 KiB、最大在途 8、≤30 请求/秒、请求 ID ≤128 字符                                                                                                                                                                                                                                                                                                                                                                                         | [web-panel-bridge.ts](../../packages/desktop/src/main/extension/web-panel-bridge.ts) `WEB_PANEL_BRIDGE_LIMITS`、`BridgeMethod`                                                                                                                                                                                                                                             |
| `/2` 挂载与端口        | `PanelMount` 持有 `mountID`、`epoch`、`extensionID`、`contentDigest`、`revision`、`windowID`、`target`、`grantedCapabilities` 等；入口 URL 为 `oc://ext-panel/<nonce>/<entryPath>`；`handoffPort` 校验子框架文档 URL 与框架身份后单次转交 `MessagePort`                                                                                                                                                                                                                                                                                                                   | [web-panel-protocol.ts](../../packages/desktop/src/main/extension/web-panel-protocol.ts)、[web-panel-service.ts](../../packages/desktop/src/main/extension/web-panel-service.ts)、[web-panel-frame.tsx](../../packages/app/src/runtime/extension/web-panel-frame.tsx)                                                                                                      |
| `/1` 管理面            | `GuiExtension.LocalPackage.management = { page, rpc }`（可选，当前两项均必填）；`LocalPackage.Management = { page, rpc }`；`executableKind` 要求 `management` 同时具备 `renderer`、`server`、`window.settings`、`server.rpc`，因此 server-only 包当前无法声明 `management.rpc`（解耦方案见第 3.3.6 节）；`LocalPackageRuntime.apply` 把 `managementRpc`/`managementPage` 传入 `managedPackages.select`                                                                                                                                                                    | [gui-extension.ts](../../packages/schema/src/gui-extension.ts) `LocalPackage`、`executableKind`；[local-package.ts](../../packages/schema/src/local-package.ts)；[core/src/plugin/local-package.ts](../../packages/core/src/plugin/local-package.ts)                                                                                                                       |
| 普通设置隔离           | `createSettingsPages()` 过滤 `pluginOnly`；`/1` 的 `PackageControls` 通过 `host.items(SettingsPage).find(item => item.extension === id && item.value.id === declaredPage && item.value.pluginOnly)` 查找管理页；`host.tsx` 的 `mounted()` 对 `/1` 管理页同样要求 `pluginOnly` 的 `SettingsPage` 存在                                                                                                                                                                                                                                                                      | [settings-pages.ts](../../packages/app/src/runtime/extension/settings-pages.ts)、[package-controls.tsx](../../packages/app/src/runtime/extension/package-controls.tsx)、[host.tsx](../../packages/app/src/runtime/extension/host.tsx)                                                                                                                                      |
| 受管后台注册           | `LocalPackageRuntime.apply` 以 `{ id: packageID, version, digest: LocalPackage 归档摘要, serverID: localManifest.server.id, entryPath, activationNonce, managementRpc?, managementPage?, current }` 调用 `managedPackages.select`；`PluginSupervisor` 以 `entry.id` 为 packageID、`entry.digest` 为 digest、`entry.serverID` 为 pluginID、`activeInfo.generation` 为 activationGeneration，并调用 `rpc.hasManagedRegistration(entry.managementRpc, { packageID: entry.id, digest: entry.digest, pluginID: entry.serverID, activationGeneration: activeInfo.generation })` | [core/src/plugin/local-package.ts](../../packages/core/src/plugin/local-package.ts)、[managed-packages.ts](../../packages/core/src/plugin/managed-packages.ts)、[supervisor.ts](../../packages/core/src/plugin/supervisor.ts)                                                                                                                                              |
| Server 包状态          | `ServerPackageState = { id, serverID, digest, status, activationGeneration?, error? }`，`status` 为 `active`/`failed`/`policy_blocked`；`LocalPackage.Inventory` 暴露可选 `serverPackages`；Server `handleLocalPackage` 仅在非空时返回 `serverPackages`                                                                                                                                                                                                                                                                                                                   | [local-package.ts](../../packages/schema/src/local-package.ts) `ServerPackageState`、`Inventory`；[server/src/handlers/local-package.ts](../../packages/server/src/handlers/local-package.ts)                                                                                                                                                                              |
| Core RPC 身份          | `ManagedGuard = { packageID, digest, pluginID?, activationGeneration }`；`Rpc.call` 在分派前核对 `owner.managedPackage.{id,digest,current()}`、`owner.pluginID`、`owner.activationGeneration`、`owner.active()`；插件激活通过 `rpcOwner` 注册 `Rpc.registerOwned`                                                                                                                                                                                                                                                                                                         | [core/src/rpc.ts](../../packages/core/src/rpc.ts)、[core/src/plugin.ts](../../packages/core/src/plugin.ts)                                                                                                                                                                                                                                                                 |
| App 侧 `/1` guard 映射 | `managedGuardFor(bound)` 从 `/1` `LocalPackage.Window` 条目生成 `{ packageID: entry.id, digest: entry.digest, pluginID: entry.serverID, activationGeneration }`；这是 `/1` 路径，不是 `/2` 映射                                                                                                                                                                                                                                                                                                                                                                           | [managed-window.ts](../../packages/app/src/runtime/extension/managed-window.ts)                                                                                                                                                                                                                                                                                            |
| 受管 RPC 注册身份      | `Rpc.registerOwned` 为每个注册项建立 entry；同一 `rpcID` 可保存多个注册项，`dispose` 仅移除对应 entry；`Rpc.call` 与 `hasManagedRegistration` 均取 `registrations.get(rpcID)?.at(-1)`；没有 `registrationID`，也没有同代次不可变约束，因此同 owner 同代次 dispose/re-register 不会被现有校验识别为变化                                                                                                                                                                                                                                                                    | [core/src/rpc.ts](../../packages/core/src/rpc.ts) `registerInternal`、`verifyEntry`、`call`、`hasManagedRegistration`                                                                                                                                                                                                                                                      |
| 受管 RPC 方法集合      | `Rpc.hasManagedRegistration(rpcID, guard)` 只取 `registrations.get(rpcID)?.at(-1)` 并调用 `verifyEntry`，不暴露方法集合或注册身份；`Rpc.call` 用 `Object.hasOwn(entry.definition.methods, name)` 与 `Object.hasOwn(entry.handlers, name)` 检查方法，再按 `Rpc.Definition` 的 Effect Schema 解析输入与编码输出                                                                                                                                                                                                                                                             | [core/src/rpc.ts](../../packages/core/src/rpc.ts) `hasManagedRegistration`、`call`、`verifyEntry`                                                                                                                                                                                                                                                                          |
| 目标 Location 权威读取 | `server.localPackage`（`POST /api/local-package`）返回 `LocalPackage.Inventory`，但要求 `PackageAuthority` 的独立管理授权与 `x-omnixa-package-proof`，且拒绝具名 workspace（`workspaceID` 非空）；Desktop `packageChannel()`/`ExtensionPackageConnection` 仅在 `OMNIXA_PACKAGE_PILOT` 设置时存在，绑定 pilot sidecar。Desktop 主进程尚无对任意目标 Server 的通用 inventory/受管方法快照查询                                                                                                                                                                               | [server.ts](../../packages/protocol/src/groups/server.ts)、[handlers/local-package.ts](../../packages/server/src/handlers/local-package.ts)、[package-grant.ts](../../packages/server/src/package-grant.ts)、[package-sidecar.ts](../../packages/desktop/src/main/service/package-sidecar.ts)、[extensions.ts](../../packages/desktop/src/main/ipc-handlers/extensions.ts) |
| 现有 RPC HTTP 合同     | `POST /api/rpc/:rpcID/:method`，请求体含 `input?` 与 `managed?`；Server `RpcHandler` 调 Core `Rpc.call`；当前无独立管理执行 HTTP 路由（拟新增的只读绑定视图查询端点不属于管理执行路由，见第 3.3.5 节）                                                                                                                                                                                                                                                                                                                                                                    | [protocol/src/groups/rpc.ts](../../packages/protocol/src/groups/rpc.ts)、[server/src/handlers/rpc.ts](../../packages/server/src/handlers/rpc.ts)                                                                                                                                                                                                                           |
| 权威端点持有           | Desktop 主进程独占 `resolveAttemptBoundServerEndpoint` 凭据；渲染层与隔离 iframe 不持有 sidecar/Server 凭据                                                                                                                                                                                                                                                                                                                                                                                                                                                               | [server-endpoint.ts](../../packages/desktop/src/main/extension/server-endpoint.ts)、[web-panel-service.ts](../../packages/desktop/src/main/extension/web-panel-service.ts)                                                                                                                                                                                                 |

**相对基线的新增范围（实施状态见第 10 节）：**

- `/2` 清单的 `management_page` 槽位、`management` 块（`management.server.{id,packageID}`、`management.page`、`management.rpc.{id,methods}`）与 `management.rpc` 能力；`/1` 后端 `LocalPackage.management = { rpc, page? }` 的解耦见第 3.3.6 节；`management.page` 可选仅影响 `/1` 页面绑定，`/2` 清单的 `management.page` 仍必填。
- 宿主独立的 Management Surface 登记表（键 `(extensionID, management.page)`）、`/2` 扩展详情「管理」入口与专用管理视图容器。
- Desktop 主进程对目标 Location 的权威只读绑定视图查询：一次返回一致的后端身份（`packageID`/`packageDigest`/`pluginID`/`activationGeneration`）、`rpcID`、`registrationID` 与当前方法快照；具名 workspace 目标首批保持关闭/拒绝（见第 9 节）。
- Core 的受管 RPC 注册身份与方法集合查询（如 `Rpc.managedRegistration(rpcID, guard)` 返回 `{ registrationID, rpcID, methods }`）；宿主侧（Core/`PluginSupervisor`）在激活时为管理 RPC 注册签发唯一 `registrationID`（不得复用），`PluginSupervisor` 激活时把快照写入 `ServerPackageState`/激活状态并绑定 `packageID`/`packageDigest`/`pluginID`/`activationGeneration`/`rpcID`/`registrationID`/`methods`，同代次注册变化置为 `failed`（`management_registration_changed`）；`Rpc.call` 复核当前注册项 `registrationID` 与快照/绑定一致。若改动 `LocalPackage.ServerPackageState` 或 Protocol，必须从 `packages/client` 执行正式生成。
- 桥方法 `management.rpc.call` 及其方法白名单、宿主超时、错误映射、输出 DTO 校验与已知凭据字段的确定性拒绝。
- `WebPanelInstalledSummarySchema.slot` 扩展为包含 `management_page`；`/2` 管理页挂载的绑定门禁；管理绑定查询 IPC。

## 2. 已确认的产品边界

1. **入口与隔离**：`/1` 管理页仅从扩展详情进入，继续使用 `pluginOnly` `SettingsPage`；`/2` 管理页同样仅从扩展详情进入，但**不注册 `SettingsPage`**，改由宿主独立的 Management Surface 登记表登记。普通设置侧栏、设置搜索、全局命令面板与侧栏启动器不得出现 `/2` 管理页。
2. **隔离容器**：`/2` 管理页运行在 G01 隔离容器中：`sandbox="allow-scripts"`、无 preload、无 `window.electron`、CSP `connect-src 'none'`、无宿主凭据、不得直连业务 API、不得自建第二条 SSE。
3. **权威写入链**：管理写入只走现有权威链路 `Client → Protocol → Server → Core`；特权确认文案由 Desktop 主进程权威拼装。
4. **数据保留**：停用、撤销、卸载与回退默认保留用户数据、全局凭据与会话历史；不级联删除业务记录。
5. **两条身份链分离**：前端 `/2` 绑定与后端 `/1` LocalPackage 绑定是两条独立身份链。前端 `contentDigest` 只用于前端安装物、挂载、授权与 `panel.storage`，**不得进入 `ManagedGuard.digest`**；后端 `packageDigest` 只用于受管后台身份与 `ManagedGuard`。后端 guard 使用后端 LocalPackage 身份（`packageID`/`digest`/`pluginID`/`activationGeneration`），`ManagedGuard.digest` 字段名不变；管理调用另以 `registrationID` 绑定同代次注册身份（见第 4 节）。

## 3. 槽位、清单与两条身份链

### 3.1 单槽位互斥

`omnixa.gui-extension/2` 的一个清单声明**恰好一个** `webPanel`，其 `webPanel.slot` 扩展为互斥枚举：

```text
WebPanelSlot = "side_panel" | "management_page"
```

- `side_panel`：保持现有行为，不出现管理入口，不得声明 `management`。
- `management_page`：仅作为管理页；必须声明 `management`；不得同时声明 `side_panel`，也不得在同一清单内声明多个槽位。未来需要“侧栏 + 管理页”组合时，必须另立多面板合同，不在 G01-e 中隐式扩展。
- 两种槽位共享同一静态入口 `webPanel.entry`（归档内相对路径，`.html`，必须存在且摘要匹配）；不存在第二个管理入口文件字段。

### 3.2 `management` 块与字段语义

当且仅当 `webPanel.slot === "management_page"` 时，清单必须声明 `management`；`side_panel` 清单不得声明 `management`。清单继续严格拒绝 `main` 与未知字段。

```json
{
  "schema": "omnixa.gui-extension/2",
  "runtime": "web_panel",
  "id": "acme.pool.panel",
  "name": "Acme Pool",
  "version": "1.0.0",
  "webPanel": {
    "entry": "panel/index.html",
    "slot": "management_page",
    "title": "Acme Pool"
  },
  "management": {
    "server": {
      "id": "acme.pool.server",
      "packageID": "acme.pool"
    },
    "page": "acme.pool.page",
    "rpc": {
      "id": "acme.pool.rpc",
      "methods": ["listAccounts", "addAccount", "refreshBalance"]
    }
  },
  "capabilities": ["panel.storage", "management.rpc"]
}
```

示例中 `/2` `id` 与后端 `packageID`、`server.id` 故意不同，用于说明显式关联；三者也可以偶然相同，但相同不构成绑定依据。

| 字段                          | 语义                                                                                                                                                           | 约束与校验                                                                                                                                                         |
| :---------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `management.server.id`        | 后端受管 Server 插件身份（`/1` `server.id`、`ServerPackageState.serverID`、`ManagedGuard.pluginID`）；**不是**应用侧 Server 连接 ID（`target.serverID`）       | 非空、≤256 字符；不得以 `omnixa` 开头；必须等于目标 Location 活动后端包的 `serverID` 与活动受管插件身份                                                            |
| `management.server.packageID` | 后端 LocalPackage 包身份（`/1` `LocalPackage.Release.id`、`ServerPackageState.id`、`ManagedGuard.packageID`）                                                  | 非空、≤128 字符、`^[a-z0-9][a-z0-9._-]*$`；必须等于目标 Location 活动后端包的 `id`                                                                                 |
| `management.page`             | 宿主管理面的**逻辑页面标识**，用于 Management Surface 登记表键 `(extensionID, management.page)`；**不是**文件路径、URL、静态资源路径，也不是 `SettingsPage.id` | 非空、≤256 字符；不得包含 `/`、`\`、`..` 或控制字符；一个扩展至多登记一个管理页，登记表键唯一；不参与静态文件查找                                                  |
| `webPanel.entry`              | 管理页唯一的静态 HTML 入口                                                                                                                                     | 归档内相对路径、`.html`、必须存在；由 `oc://ext-panel/<nonce>/` 限时提供                                                                                           |
| `management.rpc.id`           | 管理 RPC 的逻辑 ID，即 HTTP 路径参数 `rpcID` 与 Core 注册的 RPC ID                                                                                             | 非空、≤256 字符；必须等于目标 Location 后端 LocalPackage 的 `management.rpc`，并等于活动注册 RPC 定义的 ID；**不是** `pluginID`                                    |
| `management.rpc.methods`      | 允许通过桥转发的**方法白名单**，也是方法集合契约                                                                                                               | 非空、无重复、每个 ≤128 字符、无控制字符；必须与活动注册 RPC 定义的方法集合**完全相等**（顺序无关）；只声明方法名，不复制 Schema；不在白名单的方法在宿主分派前拒绝 |
| `capabilities`                | 显式能力声明；`management.rpc` 是 G01-e 唯一新增能力                                                                                                           | `management_page` 必须声明 `management.rpc`；声明不等于授权，须原生确认并精确绑定 `(extensionID, contentDigest)`；其他既有能力按 G01 既有规则声明、授权与使用      |

### 3.3 两条独立身份链与显式关联

#### 3.3.1 前端 `/2` 绑定

- 字段：`extensionID`（`/2` 清单 `id`）、`contentDigest`（`/2` 不可变归档 SHA-256）、`revision`（`web_panel_activation.revision`）、`mountID`/`epoch`（`PanelMount`）、`grantedCapabilities`（精确绑定 `(extensionID, contentDigest)` 的授权能力）。
- 用途：`oc://ext-panel/<nonce>/<entry>` 资源提供、挂载与端口转交、授权检查、`panel.storage` 命名空间、Management Surface 键 `(extensionID, management.page)`。
- 来源：已安装 `/2` 归档、`web_panel_artifact`、`web_panel_activation`、`web_panel_grant`、`PanelMount`。

#### 3.3.2 后端 `/1` LocalPackage 绑定

- 字段：`packageID`（后端 LocalPackage `id`）、`pluginID`（后端 `server.id`，即 `ServerPackageState.serverID`）、`packageDigest`（后端 LocalPackage 归档 SHA-256，即 `ServerPackageState.digest`）、`activationGeneration`（`ServerPackageState.activationGeneration` 与 `Plugin.activeManaged(pluginID).generation`）。
- 用途：Core `ManagedGuard`、`Rpc.call`、`Rpc.hasManagedRegistration`、`ServerPackageState`、受管 RPC 方法快照、`ManagedGuard` 中的 `location.directory` 目标绑定。
- 来源：目标 Location 的活动 `LocalPackage.Selection` 与 `ServerPackageState`、Core 活动受管插件注册。

| 维度     | 前端 `/2` 绑定                                                                       | 后端 `/1` LocalPackage 绑定                                            |
| :------- | :----------------------------------------------------------------------------------- | :--------------------------------------------------------------------- |
| 身份来源 | 已安装 `/2` 不可变归档与 `/2` 激活/授权记录                                          | 目标 Location 的活动 `LocalPackage.Selection` 与 Core 活动受管插件注册 |
| 关键字段 | `extensionID`、`contentDigest`、`revision`、`mountID`/`epoch`、`grantedCapabilities` | `packageID`、`pluginID`、`packageDigest`、`activationGeneration`       |
| 摘要含义 | `/2` 归档 SHA-256，证明前端安装物                                                    | `/1` LocalPackage 归档 SHA-256，证明后端包与受管注册                   |
| 失效条件 | 前端换版、停用、撤销、卸载、隐藏、nonce 过期                                         | 后端包停用、卸载、换版、激活代次变化、受管注册注销                     |

两条链的摘要来自不同归档，可能数值不同；**不得要求二者相等，也不得互相替代**。

#### 3.3.3 显式关联与 `/1`、README 中“ID 可不同”的关系

- `/2` 清单必须显式声明 `management.server: { id, packageID }`（或经批准的等价字段）。宿主**不得**仅凭 `/2` `id` 与 `ServerPackageState.id` 相等来推断绑定；缺少 `management.server`、字段不匹配或指向其他包时，管理入口关闭。
- `/1` 的 LocalPackage 归档同时包含 GUI 与 Server 声明：一个包 `id`，以及独立的 `server.id`、`management.page`、`management.rpc`；[扩展中心 README](./README.md) 与 [开发者指南](./developer-guide.md) 明确这些 ID 允许不同，由宿主按清单显式校验归属。`/2` 前端归档与后端 `/1` 包是两份独立归档，`/2` `id` 与后端 `id`、`server.id` 均无天然相等关系，因此 `/2` 必须新增 `management.server` 显式指向后端 `packageID` 与 `server.id`。
- 对应关系：`management.server.packageID` 对应 `/1` 包 `id`；`management.server.id` 对应 `/1` `server.id`；`management.rpc.id` 对应 `/1` `management.rpc`（解耦后 `management.rpc` 必需、`management.page` 可选，见第 3.3.6 节）。`/2` `management.page` 是 `/2` Management Surface 自己的逻辑 ID，**不必**等于 `/1` `management.page`，也不得注册为 `SettingsPage.id`；后端 `/1` `management.page`（若存在）只绑定 `/1` 渲染层的 `pluginOnly` 页面。
- `target.serverID`（`PanelMountTarget.serverID`，应用侧 Server 连接 ID，用于解析 attempt-bound 端点）与 `management.server.id`/`pluginID`（后端插件身份，用于 `ManagedGuard.pluginID`）是不同命名空间，不得混用。

#### 3.3.4 宿主对目标 Location 的绑定校验

宿主以**自己捕获并校验的目标** `(target.serverID [连接 ID], target.serverAttempt, target.locationDirectory, target.locationWorkspaceID?)` 为准；目标由宿主 UI 从已连接的 Server/Location 状态取得，iframe 不得指定或覆盖，Desktop 主进程按 attempt-bound 端点复核目标参数。宿主对目标 Location 读取权威绑定信息，并同时满足以下全部条件才认为绑定就绪：

1. 读取针对 attempt-bound 端点 `(target.serverID, target.serverAttempt)`，响应 Location 与 `target.locationDirectory` 一致；端点 attempt 变化或响应 Location 不匹配即失败。
2. 目标 Location 的 `LocalPackage.Inventory.packages` 中存在活动选择：`selected.id === management.server.packageID` 且 `enabled === true`；该选择的 `selected.digest` 记为 `packageDigest`。
3. 该选择的 `selected.management?.rpc === management.rpc.id`（后端声明 `management.rpc` 与前端声明一致；不要求 `selected.management?.page`，仅声明 `management.rpc` 的 server-only 包同样满足本条件，见第 3.3.6 节）；`/2` 清单的 `management.page` 是 `/2` Management Surface 逻辑 ID，不要求等于后端 `/1` `management.page`。
4. 目标 Location 的 `LocalPackage.Inventory.serverPackages` 中存在条目：`id === management.server.packageID`、`serverID === management.server.id`、`digest === packageDigest`、`status === "active"`、`activationGeneration` 非空。
5. `packageDigest` 是后端 LocalPackage 归档摘要，必须与活动选择的 `selected.digest` 及 `ServerPackageState.digest` 一致；不得用 `/2` `contentDigest` 参与该比较。
6. 权威方法快照存在，绑定 `(packageID, packageDigest, pluginID, activationGeneration, rpcID, registrationID, methods)`，其 `rpcID === management.rpc.id`、`registrationID` 与当前注册项一致，且方法集合与 `/2` `management.rpc.methods` 完全相等（见第 4 节）；同一 `activationGeneration` 内的注册项 `registrationID` 不可变。
7. `/2` 扩展已安装、已启用、当前 `active_digest` 与 `revision` 有效、授权未撤销且包含 `management.rpc`；`management.page` 已在 Management Surface 登记表中唯一登记。

任一条件不满足：管理入口关闭并给出明确原因；已有挂载失效并卸载；桥调用在分派前拒绝，零管理 `Rpc.call`/handler 分派。绑定校验本身的权威只读查询（第 3.3.5 节）仍需一次 Server 只读请求，不计为管理调用。不得用另一个 Server、另一个包、另一代次或 `/2` 自身 `id` 相等来回退。

#### 3.3.5 宿主如何发现/读取目标 Location 的 inventory

- 现状：`LocalPackage.Inventory` 已包含 `serverPackages`，`server.localPackage` 可返回 inventory，但要求 `PackageAuthority` 授权与 proof，且只处理隐式本地 Location；Desktop 主进程的 `packageChannel()`/`ExtensionPackageConnection` 仅在 `OMNIXA_PACKAGE_PILOT` 下可用并绑定 pilot sidecar。**不存在**对任意目标 Server 的通用 Desktop 主进程查询。
- 合同要求：由 Desktop 主进程（而非渲染层或 iframe）通过 `resolveAttemptBoundServerEndpoint` 解析目标端点，以**独立于普通登录的宿主管理读取授权**向目标 Server 发起**一次只读绑定视图查询**，返回一致的后端身份（`packageID`/`packageDigest`/`pluginID`/`activationGeneration`）、`rpcID`、`registrationID` 与当前方法快照，以及后端 `management.rpc` 与 `ServerPackageState`，由主进程核对后仅回传入口状态和展示所需信息。该只读查询是绑定校验所需的 Server 请求，不属于管理 `Rpc.call`，不扩大写入 `PackageAuthority`。绑定校验采用独立只读绑定视图查询（见第 9 节默认方案）；承载该视图的端点形态待 lead 确认（扩展 `server.localPackage` 或新增只读端点），若新增公开 Protocol 或 Server `HttpApi`，必须从 `packages/client` 执行 `bun run generate`，禁止手改生成文件。
- 查询必须只读；渲染层只能选择目标，主进程按窗口和连接代次解析权威端点，iframe 不得指定目标或后端身份；读取后与调用前均须重新核对端点 attempt、Location、`ServerPackageState`、激活代次、`registrationID` 与方法快照。普通 Server 登录不得被视为管理读取授权。
- 具名 workspace 目标：当前 `handleLocalPackage` 拒绝 `workspaceID` 非空，`Location.PublicInfo` 也省略 `workspaceID`。首批仅支持隐式本地 Location；在权威查询支持 `target.locationWorkspaceID` 之前，具名 workspace 目标上的管理入口保持关闭/拒绝（见第 9 节默认方案）。

#### 3.3.6 后端管理 RPC 声明与 `/1` 页面解耦

**基线与变更**：基线要求 `management.page` 与 `management.rpc` 同时存在，且依赖 `renderer`、`server`、`window.settings` 和 `server.rpc`。候选实现允许 server-only 后端只声明 RPC；这仅解耦清单约束，不改变后端能否安装或执行的准入规则。

**候选结构**：

```text
LocalPackage.management = { rpc: string, page?: string }   // rpc 必需；page 可选，仅用于 /1 页面
```

- `management.rpc` 是后端 RPC ID 必需项；仅声明 `management.rpc` 的 server-only 包只需 `server` 与 `server.rpc` 能力，不要求 `renderer`、`window.settings`。
- 声明 `management.page` 时，继续要求 `renderer`、`server`、`window.settings`、`server.rpc` 能力，以及 `/1` 渲染层注册匹配的 `pluginOnly` `SettingsPage` 绑定（`id === management.page`）；旧 `/1` 包（`page` + `rpc`）完全兼容。
- `documentKind` 与 `composerKind` 不受影响；`LocalPackage.Window.management` 与 `Release.management` 的 `page` 字段变为可选；`LocalPackageRuntime.apply` 始终传递 `managementRpc`，仅在存在时传递 `managementPage`；`PluginSupervisor` 对 `managementRpc` 的注册身份/方法快照校验不因缺少 `management.page` 而放宽。
- `LocalPackage.Inventory.packages[].selected.management.rpc` 仍作为后端 `management.rpc` 的权威声明来源；`/2` 绑定只要求 `management.rpc` 存在且一致，不要求 `/1` `management.page`。

**兼容修改范围与 owner**（需同批落地与测试）：

| 范围                                            | 修改内容                                                                                                                                                                                                                                                                                              | Owner                                           |
| :---------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------- |
| `packages/schema/src/gui-extension.ts`          | `LocalPackage.management` 改为 `{ rpc, page? }`；`executableKind` 拆分“仅 rpc 的 server-only 包”与“含 page 的 `/1` 包”校验；`documentKind`/`composerKind` 不变                                                                                                                                        | schema                                          |
| `packages/schema/src/local-package.ts`          | `Management`、`Release.management`、`Window.management` 的 `page` 改为可选；`ServerPackageState` 扩展字段（如 `registrationID`、`managementRpc`、`methods`）随 E1 一并设计                                                                                                                            | schema                                          |
| `packages/plugin/src/package-source.ts`         | 构建清单时保留可选 `page`，仅在声明时输出 `page`；`rpc` 始终保留                                                                                                                                                                                                                                      | plugin                                          |
| `packages/plugin/src/package-archive.ts`        | `management` 校验拆分：`rpc` 仅要求 `server` + `server.rpc`；`page` 存在时继续要求 `renderer` + `server` + `window.settings` + `server.rpc` 能力（`SettingsPage` 注册绑定仍由 `/1` 渲染层与 `PackageControls`/`host.tsx` 校验）                                                                       | plugin                                          |
| `packages/plugin/src/package-store.ts`          | `management` 透传保持原样（`page?` 随 Schema 变化自动兼容）                                                                                                                                                                                                                                           | plugin                                          |
| `packages/core/src/plugin/local-package.ts`     | `managementRpc` 总是传入 `managedPackages.select`；`managementPage` 仅在存在时传入                                                                                                                                                                                                                    | core                                            |
| `packages/core/src/plugin/managed-packages.ts`  | `ManagedServerEntry` 保持 `managementRpc?`、`managementPage?`；明确 `managementRpc` 与 `managementPage` 相互独立                                                                                                                                                                                      | core                                            |
| `packages/core/src/plugin/supervisor.ts`        | 激活时对 `managementRpc` 校验注册身份与方法快照；无 `managementPage` 的 server-only 包同样校验；同代次注册变化置 `failed`（见第 4 节）                                                                                                                                                                | core                                            |
| `packages/server/src/handlers/local-package.ts` | inventory 的 `selected.management.rpc` 原样返回；`management.page` 可选；只读绑定视图查询按第 3.3.5 节接入                                                                                                                                                                                            | server                                          |
| `packages/client` 生成                          | 若修改公开 `Protocol`/`HttpApi`/`Schema`（含 `LocalPackage.Management`、`ServerPackageState`、只读绑定视图查询），从 `packages/client` 执行 `bun run generate`，禁止手改生成文件                                                                                                                      | client                                          |
| 测试（schema/plugin/core/server/desktop/app）   | 覆盖：server-only 仅 `management.rpc` 可安装/激活；`management.page` 仍要求 renderer/window.settings 与 `pluginOnly` 页面；旧 `/1` 包（page+rpc）完全兼容；inventory 返回 `selected.management.rpc`；`managementPage` 缺省时 `LocalPackageRuntime`/`PluginSupervisor` 行为；`/2` 绑定不要求 `/1` page | schema / plugin / core / server / desktop / app |

**验收要求**：已获后端准入的 server-only 包声明 `management.rpc` 后可通过预览/安装/启用，`/2` 管理页（若存在）按第 3.3.4 节绑定；无 `management.page` 时不注册 `/1` `SettingsPage`，`/1` 管理入口不开放；`/1` 旧包行为不变。`/2` 管理面的 `/1` 页面绑定仍由 `management.page` 决定，缺失时视为未声明 `/1` 页面，而不是回退到其他页面。

## 4. 权威方法快照与绑定

### 4.1 实施前的缺口（`7ea0614f7f`）

- Core `Rpc.hasManagedRegistration(rpcID, guard)` 只取 `registrations.get(rpcID)?.at(-1)` 并调用 `verifyEntry`，返回布尔值，不暴露活动 RPC 定义的方法集合（[core/src/rpc.ts](../../packages/core/src/rpc.ts)）。
- 基线 Core 允许同 owner 同代次对同一 `rpcID` dispose 后重新注册，或再次 `registerOwned` 同一 `rpcID`；`registrations` 为数组，`Rpc.call` 只取末项，`verifyEntry` 不携带注册身份，因此无法识别同一 `activationGeneration` 内注册项变化。实现期须按第 4.2 节约束同代次注册不可变并签发 `registrationID`。
- `PluginSupervisor` 激活时仅通过 `hasManagedRegistration(entry.managementRpc, guard)` 校验后端声明的 `managementRpc` 是否存在并由当前激活注册；它不校验方法集合，也无法看到 `/2` 清单的 `management.rpc.methods`。
- `Rpc.call` 是最终权威：检查 `entry.definition.methods[name]` 与 `entry.handlers[name]` 存在，按 `Rpc.Definition` 的 Effect Schema 解析输入、编码输出，并在分派前再次 `verifyEntry`。

### 4.2 权威快照来源与绑定

本合同的权威方法快照来源与绑定定义为：

1. **注册身份**：管理 RPC 注册在同一 `activationGeneration` 内不可变。宿主侧（Core/`PluginSupervisor`）在激活时为管理 RPC 注册签发唯一 `registrationID`（不得复用，不得由插件自选）；每个受管 RPC 注册项持有 `(rpcID, registrationID)`。同一代次内 dispose/注销或重新注册同一 `rpcID`（即使方法集相同）属于合同违规，`PluginSupervisor` 将受管状态置为 `failed`（原因如 `management_registration_changed`）、管理入口关闭、已有挂载失效、管理调用零 handler 分派；恢复只能通过新激活代次（停用再启用/重启等）。`activationGeneration` 不得单独当作注册版本。
2. **Core 查询**：`Rpc.managedRegistration(rpcID, guard)` 只返回已绑定、仍与当前栈顶注册项及方法集合一致的 `{ registrationID, rpcID, methods }`；不匹配返回 `undefined`。覆盖或注销时同步标记失效，即使在下一次监督器刷新前恢复旧注册也不能恢复同代次权限。
3. **激活时快照**：`PluginSupervisor` 在激活时调用 `Rpc.recordManagedRegistration(rpcID, guard)` 原子校验并绑定当前注册，把快照写入 `ServerPackageState` 扩展字段或激活状态，绑定 `packageID = entry.id`、`packageDigest = entry.digest`、`pluginID = entry.serverID`、`activationGeneration = activeInfo.generation`、`rpcID = entry.managementRpc`、`registrationID` 与 `methods`。Core 同时记录该激活绑定（`(packageID, digest, pluginID, activationGeneration, rpcID, registrationID)`），不改变 `ManagedGuard` 既有字段。若 `entry.managementRpc` 存在但查询不可用、未注册、无法取得方法集合或 `registrationID` 缺失，受管状态置为 `failed` 并给出明确原因（例如 `management_methods_unavailable`），不得继续报告 `active`。`PluginSupervisor` 在激活后及受管状态刷新时重新核对当前注册项 `registrationID` 与方法快照，发现 dispose/re-register/方法集变化即按 `management_registration_changed` 置为 `failed`。
4. **目标 Server 暴露**：通过第 3.3.5 节的只读绑定视图查询把快照连同 `ServerPackageState`、后端 `management.rpc` 一起返回给 Desktop 主进程；快照必须与 `ServerPackageState`、`ManagedGuard` 使用同一个 `activationGeneration` 和同一 `(packageID, packageDigest, pluginID, rpcID, registrationID)`。
5. **分派前复核**：`Rpc.call` 在初始校验与分派前复核都按 `(packageID, digest, pluginID, activationGeneration, rpcID)` 定位该激活的注册绑定，并核对当前注册项 `registrationID` 与激活绑定/快照一致；不一致返回 `rpc.stale_target`，不调用 handler。`activationGeneration` 不得单独作为注册版本。
6. **宿主比较**：Desktop 主进程把快照方法集合与已安装 `/2` 清单的 `management.rpc.methods` 比较，要求**完全相等**（集合相等、无重复、非空），核对 `snapshot.rpcID === management.rpc.id` 与 `snapshot.registrationID` 存在且非空；任何差异都不得放行管理入口或桥调用。`/2` 绑定不要求后端 `/1` 存在 `management.page`；`/2` 清单自身仍必须声明 `management.page` 作为 Management Surface 键。

候选实现在 `ServerPackageState` 上增加可选 `registrationID`、`managementRpc` 和 `methods`。绑定视图仅对当前仍有效的注册返回权威快照。

### 4.3 快照缺失、过期或不一致时的行为

| 情况                                                                                                                                      | Server/Core                                                                                                                                                                                                                                  | 宿主绑定状态与入口                                              | 已有挂载                     | 桥调用                                                 |
| :---------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------- | :--------------------------- | :----------------------------------------------------- |
| 快照可用且与 `management.rpc.methods` 完全相等                                                                                            | `ServerPackageState` 可保持 `active`；`Rpc.call` 继续做最终方法与 Schema 校验                                                                                                                                                                | 绑定 `ready`；管理入口按第 5 节开放                             | 允许挂载/复用                | 允许，按第 6 节校验后转发                              |
| 快照缺失（查询不可用、未注册、未返回或 `registrationID` 缺失）                                                                            | 若 `entry.managementRpc` 已声明但无法取得快照，`PluginSupervisor` 将受管状态置为 `failed` 并带明确原因（与现有 `managementRpc` 未注册时的处理一致；若采用包级 `ServerPackageState.status = "failed"`，需在实施时说明其对同包其他能力的影响） | 绑定 `failed`/`unavailable`，显示明确原因；入口关闭             | 立即失效并卸载；关闭桥与端口 | 分派前拒绝，零管理 `Rpc.call`/handler 分派             |
| 快照过期（`packageID`/`packageDigest`/`pluginID`/`activationGeneration`/`rpcID`/`registrationID` 与当前活动绑定不一致，或注册已 dispose） | `Rpc.call` 在 `verifyEntry` 失败或 `registrationID` 复核不一致时返回 `rpc.stale_target`                                                                                                                                                      | 绑定失效；入口关闭                                              | 立即失效并卸载               | 分派前拒绝，零管理 `Rpc.call`/handler 分派；不自动重放 |
| 同代次 dispose/re-register/方法集变化（同一 `activationGeneration` 内管理 RPC 注销、重新注册同一 `rpcID` 或方法集合变化，即使方法集相同） | 合同违规；`PluginSupervisor` 将受管状态置为 `failed`（原因 `management_registration_changed`）；`Rpc.call` 复核当前注册项 `registrationID` 与快照/绑定不一致时返回 `rpc.stale_target`；恢复只能通过新激活代次                                | 绑定 `failed`，原因 `management_registration_changed`；入口关闭 | 立即失效并卸载               | 分派前拒绝，零管理 `Rpc.call`/handler 分派；不自动重放 |
| 快照与 `management.rpc.methods` 不一致（多、少、重复或空）                                                                                | 若为同代次注册变化则按 `management_registration_changed` 置 `failed`；仅 `/2` 清单与稳定快照不一致时，Server 可保持 `active` 供其他能力使用，`Rpc.call` 仍是最终方法与 Schema 校验                                                           | 绑定 `failed`，原因 `management_methods_mismatch`；入口关闭     | 立即失效并卸载               | 分派前拒绝，零管理 `Rpc.call`/handler 分派             |
| `management.rpc.methods` 清单本身非法（空、重复、超长）                                                                                   | 不适用；清单在预览/安装阶段即被拒绝                                                                                                                                                                                                          | 无有效 `/2` 安装物；入口关闭                                    | 无                           | 零管理分派                                             |

- 宿主在任何 `management.rpc.call` 的宿主分派前、Server 调用前、响应返回后都要重新核对快照、`registrationID` 与绑定；快照、注册身份或激活代次变化后不得返回迟到结果。
- `PluginSupervisor` 激活时用 `recordManagedRegistration` 原子校验并记录快照，后续用 `managedRegistration` 复核。`activationGeneration` 不得单独当作注册版本。

### 4.4 每方法 Schema 的归属

- **每方法 Schema 的权威所有者**是 Core 中注册的 `Rpc.Definition.methods[name].input` / `.output`（Effect Schema 或受支持的 Standard Schema/JSON Schema）。`/2` 清单只声明方法白名单，不复制、不覆盖 Schema。每个管理 RPC 方法的 `output` Schema 同时就是该方法的公开输出 DTO。
- 宿主转发前只做有界 JSON 结构检查与方法白名单/快照/`registrationID` 检查；Core 在分派前按注册 Schema 解析输入并编码输出；Server/Core 在 `Rpc.call` 中保留最终的方法存在性与 Schema 校验，不因宿主预检而省略。
- Core 编码和校验输出 DTO；宿主主进程执行错误映射、有界 JSON 和已知凭据字段检查，规则见第 6.4 节。

## 5. 管理页登记、打开与挂载顺序

### 5.1 `/1` 与 `/2` 的登记方式

- **`/1` 保持不变**：`/1` 管理页由共享宿主 Solid 的 `renderer` 产物注册为 `pluginOnly` `SettingsPage`；`PackageControls` 通过 `host.items(SettingsPage).find(item => item.extension === id && item.value.id === declaredPage && item.value.pluginOnly)` 查找页面；`createSettingsPages()` 过滤 `pluginOnly`，因此不进入普通设置侧栏与搜索。`/1` 的打开条件（`/1` 窗口已挂载、扩展已启用、目标 Server 的 `serverPackages` 条目 `status === "active"` 且有 `activationGeneration`、`pluginOnly` 管理页已注册）保持现状，不在 G01-e 中改变。
- **`/2` 不注册 `SettingsPage`**：`/2` 管理页是隔离 Web Panel，不向 `SettingsPage` 注册表贡献页面，不进入 `createSettingsPages()`、设置侧栏、设置搜索或全局命令面板；`side_panel` 槽位也不会把它放入侧栏启动器（侧栏只接受 `slot === "side_panel"` 的已启用面板）。
- **`/2` 独立 Management Surface 登记表**：宿主维护独立的登记表，键为 `(extensionID, management.page)`，记录已安装 `/2` 管理页的不可变元数据（`extensionID`、`contentDigest`、`management.page`、`management.server`、`management.rpc`）及其当前目标绑定状态。该登记表仅由扩展详情的专用管理视图消费，不是 `SettingsPage` 注册表，也不参与普通设置发现。
- `management.page` 只是该登记表的逻辑键，不是路径、URL 或文件；宿主不据此查找静态资源。管理页资源仍由 `webPanel.entry` 决定，并通过 `oc://ext-panel/<nonce>/<entry>` 提供。
- `/2` 管理页在扩展中心仍可有生命周期操作（安装、授权、启用、停用、撤销、卸载）；这些操作沿用 G01 既有 `/2` 生命周期与原生确认，不因管理面而放宽。只有“打开管理视图”走本节的专用入口与登记表。

### 5.2 入口可用状态与挂载状态分离

- **入口可用状态（availability）**：宿主对“当前窗口 + 当前扩展 + 当前目标”的纯判定，包含：`/2` 管理页已安装/已启用/当前摘要与 `revision` 有效、`management.rpc` 已授权且未撤销、目标已捕获、后端绑定就绪（第 3.3.4 节）且权威方法快照与 `management.rpc.methods` 完全相等。它**不依赖**管理页是否已经挂载。
- **挂载状态（mount）**：是否存在匹配的 `PanelMount`、iframe 是否加载、端口是否已转交、`host.ready` 是否完成。它是入口可用后的执行结果，不是入口可用的前置条件。
- 因此不存在“要先挂载才开放入口、要开放入口才挂载”的循环依赖：宿主是挂载的发起者；入口可用后由宿主发起 `WebPanelManagementMount`；挂载失败只影响挂载状态与错误提示，不会反过来把入口条件改成“页面已挂载”。
- 若入口条件失效，宿主关闭入口；若已有挂载，按第 7 节失效语义卸载/关闭。若挂载已失效但入口条件重新满足，需要用户再次点击「管理」重新发起挂载，不自动重放或静默重挂。

### 5.3 打开与挂载顺序

扩展详情「管理」入口的打开与挂载按以下顺序执行：

1. **入口与目标捕获**：用户在扩展中心已安装扩展详情点击「管理」。宿主捕获当前目标 `(target.serverID [连接 ID], target.serverAttempt, target.locationDirectory, target.locationWorkspaceID?)`；目标来自宿主状态（当前窗口选择的 Server/Location 或详情内的显式目标选择器），不来自 iframe 或未校验的渲染层输入。
2. **前端校验**：宿主校验 `/2` 管理页已安装、已启用、`active_digest` 与 `revision` 有效、`grantedCapabilities` 包含 `management.rpc` 且授权未撤销、清单 `slot === "management_page"`、`management` 块完整、`management.page` 已在 Management Surface 登记表唯一登记。
3. **后端绑定校验**：宿主按第 3.3.4 节向目标 Location 做一次权威只读绑定视图查询与校验，包括 `ServerPackageState.status === "active"`、`packageID`/`pluginID`/`packageDigest`/`activationGeneration` 匹配、后端 `management.rpc` 与前端一致、`registrationID` 与当前注册项一致、权威方法快照存在且与 `management.rpc.methods` 完全相等、端点 attempt 与 Location 匹配。任一项失败：入口关闭并显示明确原因；卸载旧容器；不发起挂载；零管理 `Rpc.call`/handler 分派（该次只读绑定查询本身不计为管理调用）。
4. **发起挂载**：若当前窗口不存在同一 `extensionID`、`contentDigest`、`revision` 与目标匹配的 live mount，由宿主渲染层经 IPC 调用 `WebPanelManagementMount`（目标为第 1 步捕获的目标）；Desktop 主进程在创建 mount 前再次校验 `/2` 激活/授权与管理绑定（`management_page` 挂载必须以绑定就绪为门禁），通过后创建 `PanelMount`，返回 `mountID`、`epoch`、`entryUrl = oc://ext-panel/<nonce>/<entryPath>`、`revision`、`grantedCapabilities`。
5. **加载隔离容器**：宿主在扩展详情专用管理视图内渲染 `<iframe sandbox="allow-scripts">`，`src` 为 `entryUrl`，无 preload、无 `window.electron`、CSP `connect-src 'none'`。若当前已有匹配 live mount，可直接复用；若已有但目标/版本/代次不匹配，先卸载旧挂载、清空旧数据，再按本流程挂载新目标。
6. **端口转交**：iframe 加载 `oc://ext-panel/<nonce>/<entry>` 后，渲染层调用 `handoffPort(mountID, epoch)`；Desktop 主进程校验窗口、子框架文档 URL、框架身份与 `(mountID, epoch)` 后单次转交 `MessagePort`；渲染层把端口转交给 iframe（`omnixa:panel:init`）。
7. **`host.ready` 与管理视图就绪**：端口转交后管理桥建立；iframe 通过 `MessagePort` 发送 `host.ready`，宿主返回主题、语言与已授权能力，完成握手，此后 iframe 可发送 `management.rpc.call`。此时绑定仍须保持就绪；任何后续绑定/代次/目标变化按第 7 节失效。
8. **失败处理**：挂载、端口转交或 `host.ready` 失败时，宿主立即卸载容器、关闭桥与端口、清理 nonce，并显示错误/重试入口；零管理 `Rpc.call`/handler 分派；不自动重放。

### 5.4 宿主入口与呈现约束

1. **唯一入口**：扩展中心已安装项详情中的「管理」按钮。`/2` 管理页不出现于普通设置侧栏、设置搜索、全局命令面板或侧栏启动器；也不提供其他隐式入口。
2. **专用管理视图**：宿主在扩展详情内以专用管理视图渲染隔离 `<iframe>`；关闭详情或切换目标即卸载容器。该视图不是 `SettingsPage`，不经过 `createSettingsPages()`。
3. **宿主自持确认**：安装、授权、启用、迁移、清空等特权操作仍由主进程原生确认对话框拼装文案；管理页不能自建、覆盖或伪造确认文案，也不能通过 `management.rpc` 触发宿主特权操作。`management.rpc` 能力本身须在原生确认中展示并绑定 `(extensionID, contentDigest)`；撤销该能力后入口关闭、挂载失效。
4. **单窗单版（R1）**：同一窗口同一扩展 ID 只挂载一个版本；目标切换先卸载旧页面、清空显示数据，再向新目标请求挂载。
5. **隐藏、关闭与撤回**：管理页隐藏、窗口关闭、nonce 过期、扩展停用/撤销/卸载、Server 激活代次变化、后端包变化或目标重连时，宿主立即卸载容器、关闭 `MessagePort` 并删除 nonce 映射；入口按当前状态重新判定。

## 6. 受限 `management.rpc` 桥合同

### 6.1 桥方法与帧

在现有 `MessageChannel` 白名单桥中仅新增一个方法：

- `management.rpc.call`：请求参数 `{ method: string, input?: unknown }`，成功响应 `{ output?: unknown }`。
- 请求与响应仍受既有桥限制：单帧 ≤256 KiB、最大在途 8、≤30 请求/秒、请求 ID ≤128 字符；`input`/`output` 必须为 JSON 值（无函数、无 `Uint8Array` 流、无流式事件）。输出额外限制 ≤256 KiB。
- 宿主对单次 `management.rpc.call` 设置有限超时（候选实现为 30 秒，与 S01 单 RPC 超时对齐）；超时返回 `unavailable`，不自动重试。
- 不新增管理执行 HTTP 路由；宿主主进程复用现有生成客户端调用 `POST /api/rpc/:rpcID/:method`，携带 `input` 与 `managed` guard。拟新增的只读绑定视图查询（第 3.3.5 节）是独立只读端点，不属于管理执行路由；若新增或修改公开 Protocol/HttpApi 字段，必须从 `packages/client` 执行正式生成，禁止手改生成文件。
- `method` 必须在 `/2` `management.rpc.methods` 白名单内，并在当前权威方法快照内；不在任一集合中时，宿主在调用 Server 前拒绝（`unauthorized`/`invalid_input`），零管理 `Rpc.call`/handler 分派。

### 6.2 精确绑定元组

每次 `management.rpc.call` 在宿主分派前、服务端调用前、响应返回后分别校验以下元组，任一项不匹配即拒绝且**不产生管理 `Rpc.call`/handler 分派**（响应返回后的不匹配则丢弃迟到结果并关闭桥）：

```text
(mountID, epoch,
 extensionID, contentDigest, revision,
 target.serverID [连接 ID], target.serverAttempt,
 target.locationDirectory, target.locationWorkspaceID?,
 packageID, pluginID, packageDigest, activationGeneration,
 rpcID, registrationID, management.page, method,
 grantedCapabilities 包含 management.rpc,
 权威方法快照与 management.rpc.methods 完全相等且包含 method)
```

- `mountID`/`epoch` 来自当前 `PanelMount`；`extensionID`/`contentDigest`/`revision` 来自已校验的 `/2` 不可变安装物与激活记录；`target` 来自挂载目标（宿主捕获，非 iframe 指定）。
- `packageID`/`pluginID`/`packageDigest`/`activationGeneration` 来自目标 Location 的权威绑定读取（活动 `LocalPackage.Selection`、`ServerPackageState`、方法快照），不是 `/2` 清单的 `id`/`contentDigest`，也不是 `target.serverID`。
- `rpcID` 即 `management.rpc.id`，来自已校验的 `/2` 清单并与后端 `management.rpc`、活动注册一致；`registrationID` 来自激活时快照与当前注册项，同一 `activationGeneration` 内不可变；`management.page`、`management.rpc.methods` 来自已校验的 `/2` 清单；`method` 来自本次调用。
- 该元组同时包含前端挂载身份与后端包身份；缺少任一侧、或两侧混用（例如用 `contentDigest` 填 `packageDigest`、用 `management.rpc.id` 填 `pluginID`、用 `target.serverID` 填 `pluginID`）都必须拒绝。

### 6.3 责任链与 `ManagedGuard` 映射

| 层                         | 责任                                                                                                                                                                                                                                                                      | 禁止                                                                                                                                                 |
| :------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| 隔离 iframe                | 通过 `MessagePort` 发送 `management.rpc.call`；只持有 `mountID`/`epoch` 与不透明挂载信息                                                                                                                                                                                  | 持有凭据、读取 `window.electron`、直连 HTTP/SSE、自建第二条事件流、指定 `serverID`/`pluginID`/`packageID`/`packageDigest`/`activationGeneration`     |
| Desktop 主进程桥           | 校验帧、配额、挂载/epoch/目标/能力；读取并校验目标 Location 权威绑定、`registrationID` 与方法快照；调用 `web-panel-service`                                                                                                                                               | 把 iframe 参数当作目标身份；在能力、绑定、`registrationID` 或快照缺失时转发                                                                          |
| `web-panel-service`        | 用 `resolveAttemptBoundServerEndpoint` 解析 attempt-bound 目标端点；以主进程独占凭据调用权威 Server；调用后复核挂载/epoch/目标/代次/`registrationID`/绑定                                                                                                                 | 把 sidecar/Server 凭据或原始 HTTP 响应头回传渲染层/iframe；在代次、注册身份或目标变化后重放或返回迟到结果                                            |
| Client → Protocol → Server | 既有生成客户端 `rpc.call`；Server `RpcHandler` 调 Core `Rpc.call`                                                                                                                                                                                                         | 新开第二条管理执行 HTTP 路由；绕过 `managed` guard                                                                                                   |
| Core `Rpc.call`            | 按 `ManagedGuard` 复核 `owner.managedPackage.{id,digest,current()}`、`owner.pluginID`、`owner.activationGeneration`、`owner.active()`，并核对当前注册项 `registrationID` 与快照/绑定一致；检查方法与 handler；按 RPC 定义 Effect Schema 解析输入/编码输出；分派前再次复核 | 以 `management.rpc.id` 替代 `pluginID`；以 iframe 自报身份替代 Server 活动状态；以 `activationGeneration` 单独作为注册版本；省略最终方法/Schema 校验 |
| 受管 Server 插件           | 以 `Rpc.define({ id, methods })` 注册；每个方法的输入/输出 Schema 由该定义拥有                                                                                                                                                                                            | 注册未在 `management.rpc.methods` 声明的方法；在方法内直接访问宿主凭据或全局文件系统                                                                 |

`ManagedGuard` 字段映射固定为：

```text
packageID            = 后端 packageID（目标 Location 活动 LocalPackage 的 id；ServerPackageState.id）
digest               = 后端 packageDigest（LocalPackage 归档 SHA-256；ServerPackageState.digest）
pluginID             = 后端 pluginID（server.id；ServerPackageState.serverID）
activationGeneration = 后端 activationGeneration（ServerPackageState.activationGeneration；与活动注册代次一致）
rpcID                = management.rpc.id
registrationID       = 激活时签发并绑定到当前注册项的唯一注册身份（同代次不可变）
method               = management.rpc.call 的 method
location.directory   = target.locationDirectory
```

- 前端 `contentDigest` **不得**进入 `ManagedGuard.digest`；`ManagedGuard.digest` 只能是后端 `packageDigest`。
- `management.rpc.id` 是 RPC ID（HTTP 路径参数与 Core 注册 ID），**不是** `ManagedGuard.pluginID`；`pluginID` 始终是后端 `server.id`。
- `target.serverID`（应用侧 Server 连接 ID）只用于端点解析与目标绑定，不是 `pluginID`。
- `registrationID` 是同一 `activationGeneration` 内注册项的身份与版本绑定，不替代 `activationGeneration`，也不进入 `ManagedGuard` 既有字段；它由宿主签发并在快照、绑定元组、`Rpc.call` 复核与桥校验中一致使用。
- `/1` `managed-window.ts` 的 `managedGuardFor(bound)` 继续作为 `/1` 的映射实现；`/2` 管理桥必须按上表从目标 Location 的活动后端包取值，不能从 `/2` 清单或 `/2` `contentDigest` 取值。

### 6.4 错误映射与输出 DTO 校验

- **每方法 Schema**：权威所有者是 Core 中注册的 `Rpc.Definition.methods[name].input` / `.output`（Effect Schema）。每个管理 RPC 方法的 `output` Schema 即公开输出 DTO；`/2` 清单只声明方法白名单，不复制、不覆盖 Schema；宿主转发前只做有界 JSON 结构检查，Core 在分派前按注册 Schema 校验输入并编码输出；Server/Core 在 `Rpc.call` 中保留最终方法存在性与 Schema 校验。方法白名单与权威快照不一致时按第 4.3 节关闭管理入口。
- **错误映射**（不泄露堆栈、文件路径、凭据、原始响应体）：

| Core/Server/宿主结果                           | 桥返回 `error.code`                  | 消息约束                                             |
| :--------------------------------------------- | :----------------------------------- | :--------------------------------------------------- |
| `rpc.invalid_input`                            | `invalid_input`                      | ≤512 字符，去除控制字符与内部路径                    |
| `rpc.method_not_found`                         | `invalid_input`（或 `unavailable`）  | 仅返回方法名与固定说明，不返回定义体                 |
| `rpc.stale_target` / `rpc.unavailable`         | `unavailable`                        | 固定说明，不包含代次、包摘要或端点凭据               |
| `rpc.invalid_output` / `rpc.internal`          | `unavailable`                        | 通用说明；详细原因仅写宿主日志（不含凭据）           |
| 输出未声明 DTO、含未声明/禁用字段或非有界 JSON | `invalid_output`（或 `unavailable`） | 固定说明，不返回部分内容；不泄露字段值或结构细节     |
| 输出含已知凭据字段名                           | `invalid_output`（或 `unavailable`） | 固定说明，不返回部分内容；仅写宿主日志（不含值）     |
| 输入/输出超过大小限制                          | `payload_too_large`                  | 固定说明                                             |
| 超时、子进程退出、桥关闭                       | `unavailable`                        | 固定说明，不自动重试                                 |
| 未授权/能力缺失/方法不在白名单或快照           | `unauthorized`                       | 固定说明，零管理 `Rpc.call`/handler 分派             |
| 绑定未就绪/快照缺失/过期/不一致/同代次注册变化 | `unavailable`                        | 明确但不泄露内部细节；零管理 `Rpc.call`/handler 分派 |
| 其他内部错误                                   | `unavailable`                        | 通用消息；详细原因仅写宿主日志（不含凭据）           |

- **输出 DTO 与有界 JSON**：管理 RPC 方法必须声明公开输出 DTO（即 `Rpc.Definition.methods[name].output`）；Core 按该 Schema 校验并编码输出，未通过即 `rpc.invalid_output`。宿主只接受有界 JSON（≤256 KiB），拒绝未声明/禁用字段、非 JSON 值、流式事件与超限输出，不返回部分内容。
- **源端秘密约束**：插件源端不得把自身账号密钥或宿主凭据放入返回值；宿主只接受符合 DTO 的公开数据，输出不包含 HTTP 原始响应头、内部文件路径或堆栈。
- **已知凭据字段的确定性拒绝**：输出对象（含嵌套对象与数组元素）出现已知凭据字段名（`authorization`、`password`、`token`、`secret`、`cookie`、`apiKey`、`set-cookie` 等，大小写不敏感）时，宿主确定性拒绝整次响应（`invalid_output`/`unavailable`），不返回部分内容，也不尝试就地脱敏后继续返回。
- **扫描的边界**：敏感字段名扫描仅作辅助防御，不能承诺通用去密。宿主不掌握插件所有秘密值，无法识别任意 JSON 中的秘密；因此合同以“公开输出 DTO + 源端不返回秘密 + 有界 JSON + 已知凭据字段确定性拒绝”为约束，不声称可识别任意 JSON 中的秘密。

## 7. 失效语义（R2）

| 事件                                                                                 | 挂载/桥行为                                   | 旧页面写入                                                  |
| :----------------------------------------------------------------------------------- | :-------------------------------------------- | :---------------------------------------------------------- |
| 换版（`/2` `contentDigest` 或 `revision` 变化）                                      | 旧 `epoch` 失效；旧容器卸载、桥关闭           | 分派前拒绝，零管理 `Rpc.call`/handler 分派                  |
| 同版重启（后端 `activationGeneration` 变化）                                         | 旧 `epoch` 与旧代次失效；旧容器卸载或拒绝调用 | 分派前拒绝，`rpc.stale_target` 语义，零管理分派，不自动重放 |
| 后端包变化（`packageID`/`pluginID`/`packageDigest` 变化）                            | 绑定失效；旧容器卸载、桥关闭                  | 零管理分派                                                  |
| 后端包停用/卸载或 `status` 变为 `failed`/`policy_blocked`                            | 绑定失效；旧容器卸载、桥关闭                  | 零管理分派                                                  |
| 权威方法快照缺失/过期/与 `management.rpc.methods` 不一致，或 `registrationID` 不匹配 | 绑定 `failed`；入口关闭；旧容器卸载、桥关闭   | 零管理分派                                                  |
| 同代次 dispose/re-register/方法集变化（`management_registration_changed`）           | 绑定 `failed`；入口关闭；旧容器卸载、桥关闭   | 零管理分派；恢复需新激活代次                                |
| 停用（`/2` 扩展停用）                                                                | 卸载容器、关闭桥与端口                        | 零管理分派                                                  |
| 撤销授权（含撤销 `management.rpc`）                                                  | 卸载容器、关闭桥与端口                        | 零管理分派                                                  |
| 卸载                                                                                 | 卸载容器、关闭桥与端口；保留用户数据与历史    | 零管理分派                                                  |
| Server 重连（`target.serverAttempt` 变化）                                           | 旧目标绑定失效；卸载旧挂载                    | 零管理分派                                                  |
| 目标切换                                                                             | 先卸载旧页面，再向新目标请求挂载              | 旧 `epoch` 零管理分派                                       |
| 隐藏 / 关闭窗口 / nonce 过期                                                         | 卸载容器、nonce 404、端口关闭                 | 零管理分派                                                  |
| 管理入口条件失效（前端/后端/快照/注册身份任一不满足）                                | 入口关闭；已有挂载卸载、桥关闭                | 零管理分派                                                  |
| 服务端调用在途时代次/目标/绑定/注册身份变化                                          | 宿主丢弃迟到结果并关闭桥                      | 不重放、不返回迟到结果                                      |

## 8. 验收门禁（批准后实施）

1. **Schema/清单**：`management_page` 与 `side_panel` 互斥；`management` 仅在 `management_page` 允许；`management.server.{id,packageID}` 必填且显式；`management.page` 仅作逻辑 ID；`management.rpc.id` 与 `management.rpc.methods` 非空唯一；`management_page` 必须声明 `management.rpc` 能力；`main` 与未知字段继续拒绝；现有 `/2` `side_panel` 归档、挂载与桥行为不变；`/1` `pluginOnly` 行为不变。
   - 后端解耦（第 3.3.6 节）：`LocalPackage.management = { rpc, page? }`；仅声明 `management.rpc` 的 server-only 包（`server` + `server.rpc`）可安装/启用；声明 `management.page` 时继续要求 `renderer`、`server`、`window.settings`、`server.rpc` 与 `/1` `SettingsPage` 绑定；旧 `/1` 包（page+rpc）完全兼容；`LocalPackage.Inventory` 返回 `selected.management.rpc`。
2. **两条身份链正向**：扩展详情可打开隔离管理页；入口在挂载前即可用，由宿主发起 `WebPanelManagementMount`；iframe 加载 `oc://ext-panel/<nonce>/<entry>`、完成 `handoffPort` 与 `host.ready`；授权 `management.rpc` 后经桥完成一次有界 RPC 调用并读到结果；发往 Server/Core 的 `managed` guard 中 `packageID`/`digest`/`pluginID`/`activationGeneration` 均来自目标 Location 活动后端包，其中 `digest === packageDigest`（后端 LocalPackage 摘要），不是前端 `contentDigest` 的替代值；`rpcID === management.rpc.id` 且不等于 `pluginID`。测试应使用前后端摘要不同的夹具证明两条身份链独立。
3. **绑定负向**：仅 `/2` `id` 与后端 `ServerPackageState.id` 相等但缺少或不匹配 `management.server`、`management.rpc.id` 与后端不一致、后端 `status` 非 `active`、`serverID`/`digest`/`activationGeneration` 不匹配、目标端点 attempt 不匹配、具名 workspace 未获支持时，入口关闭、零挂载、零管理 `Rpc.call`/handler 分派；不同 Server 或不同包不得回退。
4. **方法快照负向**：快照缺失、过期、`rpcID` 不匹配、`registrationID` 缺失或不匹配、或与 `management.rpc.methods` 不一致（多/少/重复）时，绑定 `failed` 或明确原因、入口关闭、已有挂载失效、桥调用零管理 `Rpc.call`/handler 分派；`PluginSupervisor` 在 `managementRpc` 声明但方法快照不可用时将受管状态置为 `failed`；`Rpc.call` 仍拒绝未知方法与非法 Schema。
   - **同代次注册变化回归**：同一 `activationGeneration` 内 dispose、re-register 同一 `rpcID`、或方法集变化（含方法集相同但 `registrationID` 变化）均 fail-closed：`PluginSupervisor` 置 `failed`（`management_registration_changed`）、入口关闭、已有挂载失效、零 handler 分派；`Rpc.call` 复核 `registrationID` 不一致返回 `rpc.stale_target`；新激活代次（停用再启用/重启等）可更新并重新绑定。
5. **桥与配额负向**：未授权、跨目标、伪造 `mountID`/`epoch`、未声明方法、未知方法、超限帧、超速率、超时、桥关闭均零管理 `Rpc.call`/handler 分派或零重放；错误与输出不含凭据、路径、堆栈、原始响应头；输出不符合公开 DTO、含未声明/禁用字段或已知凭据字段名时确定性拒绝且不返回部分内容；敏感字段名扫描仅作辅助，不承诺通用去密。
6. **失效与隔离**：换版、同版重启、后端包变化、同代次注册变化、停用、撤销、卸载、重连、目标切换、隐藏/关闭/nonce 过期后旧页面写入在服务端分派前为 0；隔离 iframe 无凭据、无 `window.electron`、无外联、无第二条 SSE；`/2` 管理页不出现在普通设置侧栏、搜索、命令面板或侧栏启动器；宿主原生确认文案不可由渲染端覆盖。
7. **回归**：G01-a/b/c/d 与 `/1` `pluginOnly` 普通设置隔离测试保持通过；`ManagedGuard` 与 `hasManagedRegistration` 既有测试保持通过；现有 `/2` 挂载、端口转交、`panel.storage`、`session.context.read`、`session.intent.propose` 行为保持通过；`/1` 旧包（page+rpc）与仅 `management.rpc` 的 server-only 包均保持通过。

## 9. 首批范围与默认方案（待批准）

以下为候选实现采用的默认方案，**待 lead 批准**。

1. **目标 Location 范围**：首批仅支持隐式本地 Location。具名 workspace 目标在权威查询支持 `target.locationWorkspaceID` 之前保持关闭/拒绝；不得以回退到其他 Location 或隐式本地来放行。
2. **只读绑定视图查询与授权**：采用**独立只读绑定视图查询**，一次返回一致的后端身份（`packageID`/`packageDigest`/`pluginID`/`activationGeneration`）、`rpcID`、`registrationID` 与当前方法快照，以及后端 `management.rpc` 与 `ServerPackageState`。宿主管理读取授权独立于普通登录，不扩大写入 `PackageAuthority`；普通 Server 登录不得被视为管理读取授权。该只读查询本身是一次 Server 读取请求，不计为管理 `Rpc.call`。
3. **管理执行路由与客户端生成**：管理执行仍走现有 `Rpc.call` 路由（`POST /api/rpc/:rpcID/:method`）；不新增管理执行 HTTP 路由。若新增或修改公开只读查询涉及 Protocol/HttpApi，从 `packages/client` 执行 `bun run generate` 正式生成客户端，禁止手改生成文件。
4. **同代次方法快照闭合**：方法快照与注册身份按第 4 节 E1 方案闭合：同一 `activationGeneration` 内管理 RPC 注册不可变，`registrationID` 由宿主签发且不复用；同代次 dispose/re-register/方法集变化 fail-closed（`management_registration_changed` / `rpc.stale_target`），恢复需新激活代次。
5. **跨文档同步**：批准实施 `/2` Management Surface 时，同批更新 [扩展中心 README](./README.md) 与 [开发者指南](./developer-guide.md) 的 `/1` 与 `/2` 区分（管理入口可用条件、宿主发起挂载顺序、`SettingsPage` 仅用于 `/1`、`/2` 管理页不进入普通设置侧栏/搜索），避免文档与实现分叉。

**跨文档一致性（当前状态）**：

- [S01 合同](./s01-third-party-server-isolation-contract.md) 已同步修订为“后端 LocalPackage 身份 + 前端 `/2` 身份双链独立、由宿主绑定”；本修订不改变 S01 的 `ManagedGuard` 字段名（`packageID`/`digest`/`pluginID`/`activationGeneration`），`/2` 管理页的 guard 必须由宿主从目标 Location 的活动后端包填充。本修订新增的 `registrationID` 是快照与分派复核的注册身份，不替代 `ManagedGuard` 既有字段。
- [扩展中心 README](./README.md) 和 [开发者指南](./developer-guide.md) 已区分 `/1` 的 `pluginOnly` 与 `/2` 的独立管理页，并标明后端准入限制。

**仍需 lead 确认**：

- 只读绑定视图查询的最终接口形态（扩展 `server.localPackage` 还是新增独立只读端点/Protocol 路由）与宿主管理读取授权的具体机制。
- `LocalPackage.ServerPackageState` 是直接扩展 `registrationID`/`managementRpc`/`methods` 字段，还是由独立只读激活状态查询承载；两种形态都须满足第 4 节的绑定要求，且涉及公开 Protocol/HttpApi 时从 `packages/client` 生成。
- 是否接受“包级 `ServerPackageState.status = "failed"` 会影响同包其他能力”的取舍，或在实施时给出更细粒度的失败范围。
- 第 3.3.6 节 server-only 后端解耦与第 6.4 节输出 DTO 策略是否纳入 `/2` 首批实施，或分阶段批准。

## 10. 实施状态与取舍（按修订草案实施，未获 lead 正式批准）

下列记录仅适用于本批候选，不代表正式签发或发布。

### 10.1 已落地的实现

- **Schema/清单**：`GuiExtension.LocalPackage.management = { rpc, page? }`，`rpc` 必需、`page` 可选；`executableKind` 解耦 server-only 包（`server` + `server.rpc` 可仅声明 `management.rpc`）；声明 `management.page` 时仍要求 `renderer`、`server`、`window.settings`、`server.rpc` 与 `/1` `pluginOnly` `SettingsPage`。`/2` 新增 `WebPanelSlot = "side_panel" | "management_page"`、`management.rpc` 能力、`WebPanelManagement` 块（`server.{id,packageID}`、`page`、`rpc.{id,methods}`）及清单校验：`management_page` 必须声明 `management` 与 `management.rpc`，`side_panel` 不得声明 `management`；`management.page` 为逻辑 ID（拒绝路径分隔符与控制字符），`methods` 非空唯一。
- **注册身份与快照**：Core 新增宿主签发 `registrationID = reg_<uuid>`、`Rpc.managedRegistration`/`recordManagedRegistration` 与 `Rpc.changes`；`Rpc.call` 在初始与分派前按 `ManagedGuard` 校验当前注册项与宿主捕获绑定，不一致返回 `rpc.stale_target` 且不调用 handler。`PluginSupervisor` 激活时记录方法快照与 `registrationID`，同一 `activationGeneration` 内注册身份或方法集变化将受管状态置为 `failed`（`management_registration_changed: <rpcID>`），新代次可重新绑定。`LocalPackage.ServerPackageState` 新增可选 `registrationID`/`managementRpc`/`methods`。
- **只读绑定视图**：新增 `POST /api/local-package-binding`（`server.localPackageBinding`，payload `LocalPackage.BindingRequest`，success 复用 `LocalPackage.Inventory`），由独立 `ManagementRead` 服务与 `managementReadProof`（HMAC-SHA256）保护；普通 Basic 登录不视为管理读取授权；端点拒绝 query、`x-omnixa-directory` 与 `origin`，并校验目录白名单、真实路径、非根目录、Location 实际目录/项目目录/canonical 与 `workspaceID`。生成客户端已从 `packages/client` 执行 `bun run generate` 并验证连续生成幂等。
- **Pilot 凭据传递**：`grantManagementRead` 的 handoff 仅经 fd3 私有管道进入 Desktop 主进程；`openPackageChannel` 校验 `instance` 与目录后存入 `SidecarCredentials`，`resolveAttemptBoundServerEndpoint` 仅在 sidecar 同源分支返回主进程私有 `managementRead`；`connection()`/`ready()` 不暴露 key。
- **Management Surface 登记**：不新增数据库表/迁移，由不可变 `webPanelArtifact` 行派生 `managementSurfaces()`/`managementSurface(extensionId, contentDigest)`；install/authorize/enable 校验同一扩展至多一个 `management.page` 且不得在 `side_panel` 与 `management_page` 间跨版本切换。
- **宿主挂载与调用**：`PanelMount` 增加可选 `management` 绑定元组；`management_page` 挂载必须携带与清单、激活、授权及权威绑定一致的 `management`，拒绝 session 目标；`side_panel` 不得携带 `management`；`WebPanelMount` 拒绝 `management_page`，`updateTarget`/`setHidden` 拒绝管理挂载。新增 `WebPanelManagementStatus`/`WebPanelManagementMount` IPC 与 SDK `managementStatus`/`managementMount`。入口与挂载前读取一次权威绑定并核对：`instance`、Location 目录、活动选择、后端 `management.rpc`、`ServerPackageState.status === "active"`、`serverID`/`digest`/`activationGeneration`/`registrationID`/`managementRpc`/`methods` 集合完全相等、`active` 包含 `packageDigest`；任一不匹配返回稳定原因码并关闭入口，不发起挂载或管理调用。
- **受限管理桥**：新增唯一桥方法 `management.rpc.call`（`{ method, input? }` → `{ output? }`），校验 `mount.management`、`management.rpc` 能力、`management.rpc.methods` 白名单、有界 JSON 输入；宿主在调用前、Server 调用前、响应返回后复核挂载/epoch/目标/绑定元组；`Rpc.call` 使用后端 `ManagedGuard`（`packageID`/`digest`/`pluginID`/`activationGeneration`，其中 `digest` 取后端 `packageDigest`），`location.directory = target.locationDirectory`；30 秒 `AbortController` 超时、不重试、桥关闭时中止在途调用；输出 ≤256 KiB 有界 JSON，已知凭据字段名（大小写与 `-`/`_` 归一）整次拒绝且不返回部分内容；错误映射遵循 §6.4（`rpc.invalid_input` → `invalid_input` 固定说明，`rpc.method_not_found` → `invalid_input` 固定说明，`rpc.stale_target`/`rpc.unavailable`/`rpc.invalid_output`/`rpc.internal` → `unavailable` 固定说明）。
- **App 管理视图**：仅扩展详情中当前 `management_page` 且已启用、有活动摘要、未阻断的已安装项显示「管理」入口与目标选择器（Server 连接、attempt、目录）；点击先调用 `managementStatus`，不可用显示原因且不挂载；可用后进入扩展详情内的专用管理视图，`<iframe sandbox="allow-scripts">`、单次端口转交、失效/错误/重试/关闭卸载；不注册 `SettingsPage`，不进入 `createSettingsPages()`、普通设置侧栏、搜索、命令面板或侧栏启动器。新增文案全部走 i18n（`en`/`zh`/`zht`，未改现有英文文案；中文/繁体为新增翻译，尚待独立语言复核）。

### 10.2 实施取舍

1. **`registrationID` 传递方式**：未扩展 `Rpc.call` 参数或 `RpcInput`；改为 Core 进程内绑定表 `recordManagedRegistration`，`Rpc.call` 复核当前 entry 的 `registrationID`。代价是绑定状态为 Core 进程内状态，需 `PluginSupervisor` 激活时记录并在新代次刷新。
2. **只读绑定端点响应**：复用 `LocalPackage.Inventory`，未新增独立 `Binding` schema；绑定端点始终返回 `serverPackages` 数组，写端点保留可选语义。 读取时按注册表复核活动快照，失配的项目返回 `failed`，移除快照并从 `active` 排除。
3. **Management Surface 登记**：由不可变 artifact 行派生，不新增表/迁移；目标绑定状态不持久化，每次实时查询权威视图。
4. **管理读取授权**：`grantManagementRead` 要求显式的目录清单和 `PackageStore`；与同次启动的写授权共用实例和目录，使用独立随机密钥。只读请求限定在批准目录及其子目录，要求绝对真实路径且非文件系统根目录。
5. **包级失败范围**：`ServerPackageState.status = "failed"` 仍按包级影响同包其他能力（与既有 `ManagedPackages` 语义一致）；同代次注册变化的原因通过 `error` 前缀 `management_registration_changed` 传递。
6. **输出 DTO 校验**：Core 按注册定义编码输出。管理 RPC 的 Effect Schema 和 JSON Schema 编解码器对额外字段启用报错；Standard Schema 按其自身验证器处理，须由声明者定义严格的公开 DTO。宿主检查 UTF-8 字节上限、有界 JSON 和已知凭据字段，整次拒绝异常结果，不重复实现每个方法的 Schema。
7. **管理挂载生命周期**：`managementStatus` 不可用时按目标卸载该扩展已有管理挂载；`mountManagement` 对同一窗口同扩展目标/版本/绑定完全一致时复用，否则先卸载旧挂载再创建；不自动重挂/重放。 端点变化时立即复核已有挂载；端口只转交一次，握手或有效期超时即撤回。迟到的成功与错误响应都需通过绑定复核。

### 10.3 当前阻断与缺口

- **普通 `serve --service` 生产路径**：按渠道持久化 `PackageStore`，并创建管理租约及 lease-bound 的 `ManagementRead` 与独立执行授权；Desktop 只有通过构建内嵌信任根、打包产物身份、活连接与租约核验才能取得这些授权，已批准、已启用的记录本身不授权执行。没有内嵌信任的构建不签发管理读取授权，管理入口按 `management_read_unavailable` 关闭。S4-2/S4-3 已在隔离 dev 构建与第一方 `closure.ronly` 夹具上验证登记、安装、启用、停用、撤回、卸载、重装、A/B 更新恢复、双目标、冷重启与管理页只读（`docs/review/evidence/stage4-sandbox/s43-closure-2026-12-25/`）；模型池与第三方后台未取得正式验收。重启激活的离线对照另见 S4-1a（`docs/review/evidence/stage4-sandbox/s4-1a-r1/`）。
- **具名 workspace**：首批保持关闭（`workspace_not_supported`），权威只读查询尚未支持 `target.locationWorkspaceID`。
- **真实打包管理页**：v17 在受控 Linux VM 中用获准的 `closure.backend` 测试包完成一次 pilot 安装、启用、管理页授权和读写（Desktop/Server 两端包元数据、选择和待定记录的查询结果一致；管理页 `content_digest`、`management.rpc` 授权与 activation revision 1→2 已核对）。s43 在隔离 dev 构建上用第一方 `closure.ronly` 夹具在普通 `serve --service` 上验证管理页只读与写方法拒绝、撤回、卸载、重装、双目标与冷重启恢复；模型池、第三方后台和具名 workspace 未取得正式验收。
- **语言复核**：新增 `zh`/`zht` 管理面文案未经独立语言/术语复核。

### 10.4 验证范围

- 真实 CLI 的 `serve --stdio` 测试检查 fd3 同实例、独立读写密钥与目录约束。Server 测试验证交叉授权拒绝以及注册失效后的实时快照。
- 开发态和合成打包态 Electron 通过真实 Desktop Service、MessagePort、生成客户端、HTTP Server 和 Core 调用测试专用后端，覆盖管理读写、未授权方法、同版重启、旧页失效、旧资源 404 与重新打开无重放。后端摘要仅在测试夹具内准入。
- App 的 `extension-host.spec.ts` 在浏览器中覆盖目标变化、迟到响应、端口失败和重试、两个管理页并存与清理，使用模拟 IPC。
- 实际打包应用的 pilot 与普通模式对照及其证据边界见 [G01-c 审计 §4](./g01c-threat-model-and-audit.md#4-证据边界)。
