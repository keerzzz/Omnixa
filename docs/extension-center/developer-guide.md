# Omnixa 第三方插件开发者指南

返回总入口：[扩展中心文档](./README.md) · [Plugin SDK](../../packages/plugin/README.md) · [GUI Extensions SDK](../../packages/gui-extensions/README.md)

本指南说明如何在**独立仓库**（不依赖同级宿主源码树、不修改宿主 `packages/`、不导入 Core 私有模块）开发、测试、打包并交付一个 Omnixa V2 第三方插件，使其通过「设置 → 扩展中心」的**归档、本地目录或 Git 仓库**三种来源安装，并直接融入 Omnixa 原生提供商、多连接模型组与生命周期管理。

## 1. 公开依赖与干净环境安装

外部插件只允许依赖公开 SDK：

- 后台能力：`@omnixa/plugin`（Promise 或 `@omnixa/plugin/effect`）、`@omnixa/schema` 与 `effect`（`peerDependencies`）
- 窗口管理页与界面贡献：`@omnixa/gui-extensions/sdk`、`solid-js`、`@omnixa/ui`（运行时由宿主按白名单注入同一实例，请勿把 `effect` 或 `solid-js` 重复打进包内）

本地离线开发或尚未发布到公共 npm registry 时，可从对应宿主版本仓库执行以下脚本，生成可直接搬迁到任意目录的 8 包公开 SDK 集合（含 `@omnixa/schema`、`@omnixa/protocol`、`@omnixa/util`、`@omnixa/ai`、`@omnixa/client`、`@omnixa/plugin`、`@omnixa/gui-extensions`、`@omnixa/ui`、`sdk-manifest.json` 及 `install-sdk.mjs`，包内不含任何打包机绝对路径）：

```bash
./script/bun run script/pack-plugin-sdk.ts /path/to/sdk-tarballs
```

在独立插件仓库中（可位于任意目录，无须同级宿主源码树），校验并安装搬迁后的公开 SDK，不要添加指向宿主工作树的相对路径或软链：

```bash
node /path/to/relocated-sdk-tarballs/install-sdk.mjs .
# 或在 package.json 写入相对 overrides 后离线安装：
node /path/to/relocated-sdk-tarballs/install-sdk.mjs . --configure-overrides
```

## 2. 项目结构与静态清单约定

一个同时包含后台服务能力与管理页的第三方插件，典型目录如下：

```text
my-plugin/
├── omnixa.package.json      # 静态源码清单（供本地目录与 Git 源码直装读取）
├── package.json             # 依赖声明与作者测试脚本（宿主安装时不执行）
├── managed-server.ts        # 受管后台入口（默认离线）
├── renderer/
│   └── index.cjs            # 预构建且受 Git 跟踪的窗口 CJS 产物
├── gui/
│   ├── renderer.tsx         # 窗口管理页源码
│   └── style.css            # 可选样式文件
├── src/                     # 纯 TypeScript 业务模块
└── test/                    # 作者侧单元测试
```

### `omnixa.package.json` 静态约定

宿主从本地目录或 Git 仓库安装时，**只读取静态描述并做受控 TypeScript 转译，绝不执行作者的 `package.json` scripts、构建配置、打包插件或 Python 脚本**。在仓库根目录放置 `omnixa.package.json`（或归档内的 `manifest.json`），使用 `schema: "omnixa.local-package/1"`：

```json
{
  "schema": "omnixa.local-package/1",
  "id": "my-provider-pool",
  "name": "My Provider Pool",
  "version": "0.1.0",
  "hostVersion": "0.0.28",
  "assets": [],
  "capabilities": [
    "window.settings",
    "window.style",
    "server.provider",
    "server.integration",
    "server.rpc",
    "server.storage",
    "server.hook",
    "server.network.loopback"
  ],
  "renderer": "renderer/index.cjs",
  "imports": {
    "renderer": ["solid-js", "solid-js/web", "@omnixa/gui-extensions/sdk"]
  },
  "management": {
    "page": "my-provider-pool.page",
    "rpc": "my-provider-pool.rpc"
  },
  "server": {
    "id": "my-provider-pool.server",
    "entry": "server/managed-server.js",
    "imports": [
      "@omnixa/plugin",
      "@omnixa/schema/integration",
      "@omnixa/schema/model",
      "@omnixa/schema/provider",
      "effect"
    ]
  },
  "source": {
    "server": "managed-server.ts",
    "renderer": "renderer/index.cjs",
    "style": "gui/style.css"
  }
}
```

关键约束：

- **显式入口，不做猜测**：不要依赖根目录 `server.ts` 文件名碰巧匹配；如果源码仓库同时保留面向旧终端脚本的 `server.ts` 与面向扩展中心的 `managed-server.ts`，务必通过 `source.server: "managed-server.ts"` 显式指向受管入口。
- **窗口产物可跟踪**：若窗口界面依赖 JSX/TSX 专有编译流水线，请将构建出的 `renderer/index.cjs` 纳入 Git 跟踪（不要放在被 `.gitignore` 忽略的 `dist/`），确保本地目录与干净 Git 检出预览一致。
- **静态导入审计**：宿主在预览和打包/转译后会扫描所有 `import`、`export ... from`、`require` 以及字面量 `import("...")` 的裸包名，凡未在 `imports.renderer`（窗口）或 `server.imports`（服务端）声明、或不在宿主允许列表中的导入都会被拒绝。
- **`/1` 窗口管理页的 ID 显式关联**：GUI `id`、`server.id`、`management.page`、`management.rpc` 允许各不相同，宿主按清单显式校验注册归属；代码中 `Rpc.define({ id })` 必须与 `management.rpc` 一致，`SettingsPage` 的 `id` 必须与 `management.page` 一致。注意 `server.id` 与 GUI `id` 避免使用宿主保留内置前缀 `omnixa`。
- **管理声明解耦（按 G01-e 修订草案实现，待批准）**：`LocalPackage.management = { rpc, page? }`，`rpc` 必需、`page` 可选。仅声明 `management.rpc` 的 server-only 包（`server` + `server.rpc`，无 `renderer`/`window.settings`）通过清单校验后不注册 `/1` `SettingsPage`，安装和启用仍受 pilot 逐包摘要准入限制；声明 `management.page` 时仍要求 `renderer`、`server`、`window.settings`、`server.rpc` 能力与 `/1` 渲染层注册的 `pluginOnly` `SettingsPage`（`id === management.page`）。`/2` 管理页的清单与绑定见第 4 节。

## 3. 编写受管后台入口（原生连接与路由）

第三方提供商或账号池插件**无需自建独立本地 HTTP 网关或新增宿主专属 HTTP API**。只需在 `managed-server.ts` 通过 `@omnixa/plugin` 贡献能力，把连接调度、重试、会话保持与记录交给 Omnixa 原生 `Integration / Connection`、`ModelGroup`、`ModelResolver` 和 `SessionRunner`。

```ts
import { Plugin, Rpc } from "@omnixa/plugin"
import { Integration } from "@omnixa/schema/integration"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { Schema } from "effect"

const PoolRpc = Rpc.define({
  id: "my-provider-pool.rpc",
  methods: {
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Struct({ enabled: Schema.Boolean, accounts: Schema.Number })),
    },
  },
  events: {},
})

export default Plugin.define({
  id: "my-provider-pool.server",
  async setup(ctx) {
    // 1. 保持默认离线（R5）：setup 期间绝不自动登录、续期、拉目录、查余额或发起模型请求
    let serviceEnabled = false
    const providerID = Provider.ID.make("my-pool")
    const modelID = Model.ID.make("demo-model")

    // 2. 注册受管 RPC，宿主自动注入 R2 目标与激活代次校验
    const rpcReg = await ctx.rpc.register(PoolRpc, {
      status: async () => ({
        enabled: serviceEnabled,
        accounts: 0,
      }),
    })

    // 3. 在服务显式开启后，按账号连接提供原生提供商目录
    const providerReg = await ctx.provider.transform((editor) => {
      if (!serviceEnabled) return
      const conn = editor.scope?.connection ?? editor.connection("my-pool")
      const suffix = conn?.type === "credential" ? conn.id : "default"
      const info: Provider.Info = {
        ...Provider.Info.empty(providerID),
        name: "My Pool",
        integrationID: Integration.ID.make("my-pool"),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai-compatible",
        settings: {
          baseURL: `http://127.0.0.1:4100/${suffix}/v1`,
          apiKey: "plugin-managed",
        },
      }
      const model: Model.Info = {
        ...Model.Info.default(providerID, modelID),
        name: "Demo Model",
        package: "@omnixa/ai/providers/openai-compatible",
        settings: {
          baseURL: `http://127.0.0.1:4100/${suffix}/v1`,
          apiKey: "plugin-managed",
        },
      }
      editor.add({ info, models: [model] })
    })

    // 4. 按需提供账号级额度（供原生 ModelGroup 额度策略选择）
    const quotaReg = await ctx.session.hook("model.quota", (input) => {
      if (input.model.providerID !== providerID || !input.connection) return
      input.quota = {
        status: "known",
        source: "my-pool",
        connection: input.connection,
        observedAt: Date.now(),
        windows: [
          {
            id: "account",
            unit: "requests",
            scope: "account",
            usedRatio: 0.2,
            total: 100,
            remaining: 80,
          },
        ],
      }
    })

    // 5. 协议适配（仅修改请求/解析流，绝不在 http.response 内自行重发模型请求）
    const reqReg = await ctx.session.hook("http.request", async (input) => {
      if (input.model.providerID !== providerID || !input.connection) return
      const resolved = await ctx.integration.connection.resolve(input.connection)
      if (resolved?.type === "oauth") {
        input.request.headers.set("authorization", `Bearer ${resolved.access}`)
      } else if (resolved?.type === "key") {
        input.request.headers.set("authorization", `Bearer ${resolved.key}`)
      }
    })

    // 6. 返回清理函数：停用或卸载时按序撤回所有注册、计时器与资源
    return async () => {
      serviceEnabled = false
      await reqReg.dispose()
      await quotaReg.dispose()
      await providerReg.dispose()
      await rpcReg.dispose()
    }
  },
})
```

### 后台开发关键准则

- **默认离线（R5）**：预览、安装、首次启用、再次启用、冷启动、开关管理页、恢复旧资料和重装期间，登录、续期、查目录、查余额、模型推理五类外部请求尝试必须全部为零。空账号状态下管理页也必须可正常打开。
- **不与原生调度争权**：不要在插件内部暗中替换目标账号或再造一套模型调度器；用户通过在原生模型组中显式配置连接列表（`connections`）选择账号。
- **传输链与重试纪律（R6）**：`ctx.session.hook("http.response")` 仅用于读取/转换响应流（例如将上游 HTTP 200 SSE 业务错误码映射为规范流错误，或仅在显式 `[DONE]` 且缺失 `finish_reason` 时补齐结束块），**不得在响应钩子中重发模型请求**。可续期的 401 认证失败交给 OAuth `refresh` 回调与宿主输出前受控重试；明确的 403 权限拒绝应立即终止，不视作可重试。
- **数据归属与隔离**：插件自建的 KV、SQLite 等业务数据按目录/目标独立保存，不得静默把项目账号复制到宿主全局 `Credential`、不得覆盖现有活动连接或默认模型，且卸载时默认保留业务数据。删除账号后不应复用旧账号 ID 以免旧模型组引用误路由至新账号。

## 4. 编写受管窗口管理页

`/1` 窗口入口通过 `@omnixa/gui-extensions/sdk` 注册 `SettingsPage`（宿主对第三方包强制标记 `pluginOnly: true`，不进入普通设置侧栏与搜索列表）和可选 `Style`：

```tsx
import { Extension, SettingsPage, Style, type Setup } from "@omnixa/gui-extensions/sdk"

const definition = Extension.define({
  id: "my-provider-pool",
})

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(Style, ".my-pool-page { padding: 8px; }")
  ctx.add(SettingsPage, {
    id: "my-provider-pool.page",
    title: "My Provider Pool",
    pluginOnly: true,
    render: (input) => (
      <div class="my-pool-page">
        Target: {input.directory ?? "none"} ({input.server ?? "offline"})
      </div>
    ),
  })
}

export default setup
```

窗口侧注意事项：

- 仅使用清单 `imports.renderer` 中声明且在宿主 `windowHostImports` 白名单内的公开模块。
- 使用 `@omnixa/theme` 语义 Token，不要硬编码原色或借用无关语义 Token。
- 管理页只做本目标本地数据展示与用户显式触发的操作；切目标、停用或关闭页面时通过 `onCleanup` / `ctx.signal` 取消未完成读取，丢弃迟到响应。
- 严禁假设存在 Electron `main.ts` 或直接访问宿主本地文件系统。

### `/2` 隔离管理页（按 G01-e 修订草案实现，待批准）

`omnixa.gui-extension/2` 的 `management_page` 槽位提供隔离管理页，与 `/1` 的 `pluginOnly` `SettingsPage` 是两条独立路径：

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
    "server": { "id": "acme.pool.server", "packageID": "acme.pool" },
    "page": "acme.pool.page",
    "rpc": { "id": "acme.pool.rpc", "methods": ["listAccounts", "refreshBalance"] }
  },
  "capabilities": ["panel.storage", "management.rpc"]
}
```

- **候选实现的运行范围**：普通 `serve --service` 创建按渠道持久化的包库、管理租约与 lease-bound 管理读取/执行授权；Desktop 必须通过构建内嵌信任根与打包产物的实际身份核验才能取得租约，没有内嵌信任的构建不签发管理读取授权，管理页保持 `management_read_unavailable`。pilot 仅对已批准的后端摘要和授权目录生效，普通登录与安装前端均不授予后端权限。
- **槽位与清单**：`webPanel.slot = "management_page"` 与 `side_panel` 互斥，`side_panel` 不得声明 `management`。`management_page` 必须声明 `management` 块 `{ server: { id, packageID }, page, rpc: { id, methods } }` 与能力 `management.rpc`。`management.page` 是逻辑页面标识，不是路径、URL 或 `SettingsPage.id`；一个扩展至多登记一个管理页。`management.server`/`management.rpc` 显式指向后端 `/1` LocalPackage 的 `id`/`server.id`/`management.rpc`，宿主不以 `/2` `id` 与后端 `id` 相等推断绑定。
- **入口与呈现**：`/2` 管理页不注册 `SettingsPage`，不进入 `createSettingsPages()`、普通设置侧栏、设置搜索、全局命令面板或侧栏启动器；唯一入口是扩展中心已安装项详情中的「管理」按钮。宿主在扩展详情专用管理视图内渲染 `<iframe sandbox="allow-scripts">`（无 preload、无 `window.electron`、CSP `connect-src 'none'`），由宿主发起挂载（`WebPanelManagementMount`），加载 `oc://ext-panel/<nonce>/<entry>` 后完成 `handoffPort` 与 `host.ready`。
- **入口可用状态与挂载状态分离**：入口可用不依赖页面是否已挂载；宿主从目标 Location 权威只读绑定视图（`POST /api/local-package-binding`，独立管理读取授权，普通登录不等于管理读取授权）读取 `LocalPackage.Inventory` 与 `ServerPackageState`（含 `registrationID`、`managementRpc`、`methods`），校验活动选择、`ServerPackageState.status === "active"`、摘要、代次、注册身份与方法集合完全一致后才开放入口。挂载失败或失效时显示错误与重试入口，不自动重挂或重放；换版、停用、撤销、卸载、同版重启、后端包变化、同代次注册变化、目标切换、隐藏/关闭或 nonce 过期均使旧 epoch/旧页面写入在分派前被拒绝（零管理 `Rpc.call`/handler 分派）。
- **受限管理桥**：唯一管理桥方法为 `management.rpc.call`，参数 `{ method, input? }`，成功 `{ output? }`。方法必须在 `/2` `management.rpc.methods` 白名单且在当前权威快照内；请求/响应受 256 KiB、在途 8、30 请求/秒、请求 ID ≤128 限制，输出 ≤256 KiB；30 秒超时，不自动重试；输出须为有界 JSON，出现已知凭据字段名（`authorization`、`password`、`token`、`secret`、`cookie`、`apiKey`、`set-cookie` 等，大小写不敏感）时整次拒绝；错误映射见 G01-e 合同 §6.4。每方法输入/输出 Schema 仍由 Core 的 `Rpc.define` 拥有，`/2` 清单只声明方法白名单。
- **身份链与 `ManagedGuard`**：`/2` `contentDigest` 不进入 `ManagedGuard.digest`；后端 guard 使用 `packageID`、`digest`（即 `packageDigest`）、`pluginID`、`activationGeneration`，另以 `registrationID` 绑定同代次注册身份。`management.rpc.id` 是 RPC ID，不是 `pluginID`；`target.serverID` 是应用侧连接 ID，不是 `pluginID`。
- **当前限制**：普通 `serve --service` 的管理读取、执行与包生命周期都绑定租约和构建内嵌的精确 buildID/策略；仅有批准和启用记录不会加载后端，策略外的包和方法继续拒绝。隔离 dev 构建与第一方 `closure.ronly` 夹具已在普通服务上验证管理页只读、写方法拒绝、停用/撤回/卸载/重装、双目标与冷重启恢复（S4-2/S4-3，`docs/review/evidence/stage4-sandbox/s43-closure-2026-12-25/`）；模型池与第三方后台的正式验收仍未取得。Linux 打包 pilot 证据与普通服务证据分别保留；具名 workspace 目标仍关闭。

## 5. 纯声明式包（Skill / Custom Agent）

若插件仅交付纯文档 Skill 或独立 Custom Agent，不需要 `server` 或 `renderer` 入口，将清单标记为声明式内容（`capabilities` 仅含 `asset.skill` 或 `asset.agent`、`asset.profile`、`tool.read:notes/*` 等声明式能力），打包对应资产文件即可。声明式包不会触发可执行试点门禁，安装后默认未启用；启用 Custom Agent 后仍须由用户在目标项目通过预览显式 Adopt 才可创建会话。

## 6. 测试、打包与三种来源验证

### 外部仓库本地验证清单

1. **类型与单测**：在不含同级宿主目录与软链的干净目录，安装搬迁后的 8 包 SDK 运行类型检查与单元测试，覆盖 R5 默认离线（五类外部请求为零且具备合成正例计数）、业务状态、账号隔离和协议适配。
2. **制作 `.ocdx` 归档**：将 `manifest.json`、编译后的 `renderer.cjs`（若有）、`style.css`、服务端 `.js` 与资产文件按确定性路径打成 `.ocdx`（标准 ZIP 容器），记录整包 SHA-256 摘要。
3. **验证三种来源**：
   - **归档导入**：在扩展中心选择 `.ocdx` 预览并核对清单、入口、能力与 `hostVersion`。
   - **本地目录**：在扩展中心选择插件源码目录，确认不运行任何作者脚本且能生成一致的受管包。
   - **Git 仓库**：推送到受控本地回环或独立 Git 仓库，填写 URL 与分支/Tag/Commit，验证固定提交 OID 与差异展示。
4. **版本升级与故障样本分离**：内容一旦变化，必须递增 `version` 并生成新的整包摘要（禁止同版异内容覆盖）。面向测试的故障样本（如导入失败、setup 失败、transform 重放失败、renderer 装配失败）须与用户候选包分开存放和命名。

## 7. 版本兼容与审批说明

- **严格 `hostVersion`**：`PackageStore` 按当前宿主版本核验兼容性；宿主升级或插件改动后须同源重建并发布新版本，不放宽兼容检查。
- **审批边界**：声明式包按常规资产与策略规则运行；第三方可执行代码目前仅支持经逐包核准摘要的隔离试点，一般来源第三方可执行代码需在可验证的运行隔离方案获批并实测后开放。
