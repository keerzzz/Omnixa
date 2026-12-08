<p align="center">
  <img src="packages/desktop/icons/prod/dock.png" width="96" height="96" alt="Omnixa Logo" />
</p>

<h1 align="center">Omnixa</h1>

<p align="center">
  <strong>万物皆可智能体 · Everything, Agentized.</strong><br />
  面向工程研发、结构化工作流与自定义智能体编排的开源多智能体工作台，原生覆盖 Desktop、Web、TUI 与 CLI 四端。
</p>

<p align="center">
  <a href="https://github.com/keerzzz/Omnixa/releases"><img src="https://img.shields.io/github/v/release/keerzzz/Omnixa?style=flat-square&label=Release" alt="Latest Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-38BDF8?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux-475569?style=flat-square" alt="Platforms" />
</p>

<p align="center">
  <a href="README.md">English</a> | <strong>简体中文</strong>
</p>

---

## 品牌理念（`Omni × X → a`）

**Omnixa** 源自 **`Omni`**（全域万物：提示词、技能、工具、命令、文档与工作流）**`× X`**（任意组合与跨模式转化枢纽）**`→ a`**（自主、可验证的 Agent 智能体原核）。

Omnixa 不把 AI 局限在单一对话框或单一编码循环中，而是提供一套本地优先的可插拔智能体底座（“电路板架构”）：将可复用能力元件自由装配为专业智能体与多智能体协作网络，兼顾持久化状态恢复、精细权限门控与全链路可观测性。

## 核心特性

- **五种工作模式**
  - **Coding（编程）**：使用 `build` 实施开发，使用 `plan` 探索代码与设计架构。Plan 限制文件编辑，用户明确要求时可在计划目录写入；命令执行遵循当前权限配置。
  - **Chat（资产工坊）**：沉淀、审阅与版本化保存七类标准资产：Prompt、Skill、Command、Agent、Workflow、MCP、Plugin。
  - **Work（任务协同）**：承载结构化任务、工作流、委派图谱与产物审阅。八类内置预设覆盖视频分镜、长视频逐字稿、PRD、ADR、文献综述、科研开题、行政公文与竞品简报。
  - **Custom（自由装配）**：将底座能力与用户资产组装为版本锁定的自定义智能体组合，显式确认后快照采用。
  - **Assistant（个人助手）**：支持个人记忆、笔记、知识库与定时提醒。研究笔记本支持带来源引用的选段问答、简报、问答卡和纯文本音频概览脚本。

  Custom 默认关闭，需在**服务端进程**启动前设置 `OMNIXA_CUSTOM_MODE=true` 才会启用。

- **Meta 元智能体统筹与闭环治理**
  - 在 **`build`**、**`plan`** 之外并列提供 **`meta`** 统筹智能体，按需开启多智能体调度。
  - **任务委派与多模型评审**：支持派生隔离子会话（`Task` / `Subagent`）与右侧栏实时调度拓扑。`Judge` 多模型评审适用于 Work 模式的 Meta 根会话，且要求至少两个不同的实际模型。
  - **可验证目标（Goal）与定时任务（Schedule）**：为会话绑定带机器校验的命令/人工验收条件与步骤预算的 `Goal` 自动推进闭环，或通过 `Schedule` 执行周期唤醒。
  - **跨会话通信与项目记忆**：支持多根会话与子会话间带精确 `replyTo` 溯源的消息投递/触发，以及受权限门控的项目级事实记忆沉淀。

- **统一持久化内核，四端无缝协同**
  - 原生 **桌面客户端**（Electron，支持 macOS Apple Silicon & Intel、Windows x64 & ARM64、Linux AppImage / `.deb` / `.rpm`）、**Web 工作区**、**终端界面（OpenTUI）** 与 **命令行（`omnixa`）** 共享同一本地 SQLite + SSE 会话服务。
  - 基于预写式执行认领（Execution Claim）、持久化收件箱（Queue / Steer）与步骤级状态恢复，进程重启后可安全恢复。

- **多模型自由接入与开放协议**
  - 支持接入 **Anthropic、OpenAI、Google Gemini、DeepSeek、OpenRouter、Ollama** 及任意 OpenAI 兼容网关，支持 `models.dev` 在线模型能力/价格元数据更新与离线快照兜底。
  - 内置 **MCP（Model Context Protocol）**、持久化 **PTY** 终端、**CodeMode** 与浏览器自动化。

## 下载与快速开始

### 1. 桌面端安装包

前往 [**GitHub Releases**](https://github.com/keerzzz/Omnixa/releases) 下载最新全平台安装包：

- **macOS**：`arm64`（Apple Silicon）与 `x64`（Intel）`.dmg` / `.zip`
- **Windows**：`x64` 与 `arm64` 安装程序（`.exe`）
- **Linux**：`.AppImage`、`.deb`、`.rpm`（`x86_64` 与 `arm64`）

### 2. 从源码运行与构建

环境要求：[Bun](https://bun.sh) `1.4.2`（根目录 `packageManager` 固定版本）。桌面开发还需安装 Node.js，以运行 Electron 工具链。

```bash
git clone https://github.com/keerzzz/Omnixa.git
cd Omnixa
bun install

# 启动源码 CLI / TUI
bun run dev .

# 启动 Electron 桌面端开发环境
bun run dev:desktop
```

Web 开发需要在两个终端分别启动后端与前端：

```bash
# 终端 1：源码服务端
bun run --cwd packages/cli dev serve --port 4196

# 终端 2：连接该服务的 Web 工作区
VITE_OMNIXA_SERVER_PORT=4196 bun run dev:web
```

打开 Vite 输出的地址，连接服务端，再在设置中配置模型提供商和默认模型。服务端需要密码时，可在连接表单输入，或使用 `omnixa pair` 生成的配对链接。试用 Custom 时，在服务端命令前加 `OMNIXA_CUSTOM_MODE=true`。

源码 TUI 连接已运行的 installed 服务时，使用 `bun run dev:live [directory]`。该入口发现 elected server，私有注入其凭据，并使用 `dev` TUI 存储频道。详见 [CLI 开发指南](packages/cli/dev/README.md)。

先构建当前平台 CLI，再将二进制安装至 `$HOME/.omnixa/bin`：

```bash
bun run --cwd packages/cli build --single
./install --binary /absolute/path/to/omnixa
"$HOME/.omnixa/bin/omnixa" --version
```

二进制位于 `packages/cli/dist/cli-<platform>-<arch>/bin/omnixa`（Windows 带 `.exe`）。将该文件的绝对路径传给 `--binary`。

在项目目录中执行已保存的 Profile 或采用 Agent。从 JSON 输出事件中读取 `sessionID`，再使用该值换输入复用（替换下例中的 `ses_example`）：

```bash
omnixa run --profile review.yaml --format json "审查当前仓库改动"
omnixa run --adopt-agent reviewer.md --format json "审查当前仓库改动"
omnixa run --session ses_example "审查更新后的改动"
```

Profile 路径相对于 `.omnixa/custom-profiles`，Agent 路径相对于 `.omnixa/agents`。Profile 执行要求服务端已启用 Custom。省略 `-m` 时，两种创建入口沿已配置的默认模型解析；每次执行选择一种创建入口。

首次任务示例：开发者可让 Coding 修复一个失败测试；知识工作者可从笔记本选段生成带出处的简报；个人用户可让 Assistant 准备提醒并确认日程。

桌面端同源打包与启动基准测试说明详见 [packages/desktop/README.md](packages/desktop/README.md)。

## 内置智能体

Web/Desktop 使用输入框选择器或 `Cmd/Ctrl+.` 切换主智能体；TUI 使用 `Shift+Tab` 或 `/agents`：

- **`build`** — 默认开发智能体，具备文件读写与命令执行能力。
- **`plan`** — 分析智能体，限制文件编辑；用户明确要求时可在计划目录写入，命令执行遵循当前权限配置。
- **`meta`** — 元智能体统筹角色，负责复杂任务拆解、子智能体委派、Goal 验收推进、定时调度与跨会话协同。
- **`@general`** — 内置通用子智能体，可在消息中通过 `@general` 调用以执行深度检索与多步调研。

## 架构与文档导航

| 主题                     | 权威入口                                                 |
| :----------------------- | :------------------------------------------------------- |
| 包职责划分与运行时架构   | [ARCHITECTURE.md](ARCHITECTURE.md)                       |
| 工作面设计与交互契约     | [DESIGN.md](DESIGN.md)                                   |
| V2 公共协议规范          | [specs/v2/README.md](specs/v2/README.md)                 |
| 桌面端打包与启动基准测试 | [packages/desktop/README.md](packages/desktop/README.md) |
| 验证命令与交付门禁       | [docs/testing.md](docs/testing.md)                       |
| 贡献指南与提交规范       | [CONTRIBUTING.md](CONTRIBUTING.md)                       |

## 基于 Omnixa 开发

如果你发布了名称中包含 `omnixa` 的社区衍生项目（例如 `omnixa-plugin-*` 或 `omnixa-recipes`），请在项目 README 中注明其为独立社区项目，与 Omnixa 维护团队无官方隶属关系。

## 开源许可

本项目基于 [MIT License](LICENSE) 开源，底层演进自 [OpenCode](https://github.com/anomalyco/opencode)。
