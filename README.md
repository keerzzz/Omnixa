<p align="center">
  <img src="packages/desktop/icons/prod/dock.png" width="96" height="96" alt="Omnixa Logo" />
</p>

<h1 align="center">Omnixa</h1>

<p align="center">
  <strong>Everything, Agentized.</strong><br />
  An open-source multi-agent AI workbench for coding, structured workflows, and custom agent orchestration across Desktop, Web, TUI, and CLI.
</p>

<p align="center">
  <a href="https://github.com/keerzzz/Omnixa/releases"><img src="https://img.shields.io/github/v/release/keerzzz/Omnixa?style=flat-square&label=Release" alt="Latest Release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-38BDF8?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Linux-475569?style=flat-square" alt="Platforms" />
</p>

<p align="center">
  <strong>English</strong> | <a href="README.zh.md">简体中文</a>
</p>

---

## Why Omnixa (`Omni × X → a`)

**Omnixa** stands for **`Omni`** (every tool, prompt, skill, document, and workflow) **`× X`** (composable cross-mode routing and transformation) **`→ a`** (autonomous, verifiable agents).

Instead of locking AI inside a single chat box or a single-purpose coding loop, Omnixa provides a unified local-first runtime ("circuit board") where reusable capabilities snap together into specialized agents and multi-agent teams—with durable state, explicit permissions, and full execution visibility.

## Key Capabilities

- **Five Work Modes**
  - **Coding**: Software engineering with `build` for implementation and `plan` for exploration and architecture analysis. Plan restricts file edits, with plan-directory writes available when explicitly requested; shell commands follow the current permission configuration.
  - **Chat**: Asset studio for drafting, reviewing, and versioning seven standard asset families: Prompt, Skill, Command, Agent, Workflow, MCP, and Plugin.
  - **Work**: Structured tasks, workflows, delegation graphs, and deliverable tracking. Eight built-in presets cover storyboards, long-form video scripts, PRDs, ADRs, literature reviews, research proposals, official documents, and competitor briefs.
  - **Custom**: Compose reusable assets into version-pinned custom agent profiles with explicit snapshot adoption.
  - **Assistant**: Personal memory, notes, a knowledge base, and scheduled reminders. Research notebooks support passage-based Q&A, briefs, flashcards, and text-only audio overview scripts with source references.

  Custom is opt-in and disabled by default. Set `OMNIXA_CUSTOM_MODE=true` on the **server process** before starting it to enable Custom.

- **Meta-Agent Orchestration & Governance**
  - Select **`meta`** alongside **`build`** and **`plan`** to coordinate complex multi-step work.
  - **Task & Subagent Delegation**: Fan out isolated child sessions and inspect live execution trees in the unified right sidebar. Multi-model **`Judge`** reviews require Work mode, a Meta root session, and at least two distinct actual models.
  - **Verifiable Goals & Schedules**: Bind sessions to `Goals` with machine-checked command/human acceptance conditions and step budgets, or automate recurring work via `Schedules`.
  - **Cross-Session Communication & Project Memory**: Exchange traceable messages across active sessions with exact `replyTo` provenance and curate scoped project facts.

- **One Durable Engine Across Four Surfaces**
  - Native **Desktop App** (Electron for macOS Apple Silicon & Intel, Windows x64 & ARM64, Linux AppImage / `.deb` / `.rpm`), **Web Workspace**, **Terminal UI (OpenTUI)**, and **CLI (`omnixa`)** all share one local SQLite + SSE session server.
  - Write-ahead execution claims, durable inbox queuing/steering, and step-level recovery keep work safe across restarts.

- **Model-Agnostic & Standards-Native**
  - Connect **Anthropic, OpenAI, Google Gemini, DeepSeek, OpenRouter, Ollama**, or any OpenAI-compatible provider with live capability & pricing metadata from `models.dev` (plus offline snapshot fallback).
  - Built-in support for **MCP (Model Context Protocol)**, persistent **PTY** terminals, **CodeMode**, and browser automation.

## Download & Quick Start

### 1. Desktop App

Download the latest installer for **macOS** (`.dmg` / `.zip`), **Windows** (`.exe`), or **Linux** (`.AppImage` / `.deb` / `.rpm`) from [**GitHub Releases**](https://github.com/keerzzz/Omnixa/releases).

### 2. Run & Build from Source

Prerequisites: [Bun](https://bun.sh) `1.4.2` (the version pinned by root `packageManager`). Desktop development also requires Node.js for the Electron toolchain.

```bash
git clone https://github.com/keerzzz/Omnixa.git
cd Omnixa
bun install

# Launch the source CLI / TUI
bun run dev .

# Launch the Electron Desktop app in development
bun run dev:desktop
```

For Web development, start the backend and frontend in separate terminals:

```bash
# Terminal 1: source server
bun run --cwd packages/cli dev serve --port 4196

# Terminal 2: Web workspace connected to that server
VITE_OMNIXA_SERVER_PORT=4196 bun run dev:web
```

Open the Vite address, connect to the server, and configure a provider and default model in Settings. If the server requires a password, enter it in the connection form or use a pairing link from `omnixa pair`. To try Custom, prefix the server command with `OMNIXA_CUSTOM_MODE=true`.

To develop the TUI against an already running installed server, use `bun run dev:live [directory]`. It discovers the elected server, supplies its credential privately, and uses the `dev` TUI storage channel. See the [CLI development guide](packages/cli/dev/README.md).

Build a CLI for the current platform, then install its binary into `$HOME/.omnixa/bin`:

```bash
bun run --cwd packages/cli build --single
./install --binary /absolute/path/to/omnixa
"$HOME/.omnixa/bin/omnixa" --version
```

The binary is written under `packages/cli/dist/cli-<platform>-<arch>/bin/omnixa` (with `.exe` on Windows). Use that absolute path with `--binary`.

From the project directory, run a saved Profile or adopt an Agent. Read `sessionID` from the JSON output events, then use it for another input (replace `ses_example` below):

```bash
omnixa run --profile review.yaml --format json "Review the current repository changes"
omnixa run --adopt-agent reviewer.md --format json "Review the current repository changes"
omnixa run --session ses_example "Review the updated changes"
```

Profile paths are relative to `.omnixa/custom-profiles`; Agent paths are relative to `.omnixa/agents`. Profile runs require Custom enabled on the server. Both creation options use the configured model when `-m` is omitted; select one creation option per run.

For a first task, developers can ask Coding to fix one failing test; knowledge workers can select notebook passages and create a sourced brief; personal users can ask Assistant to prepare a reminder and confirm its schedule.

For full packaged Desktop builds, see [packages/desktop/README.md](packages/desktop/README.md).

## Built-in Agents

Switch primary agents from the Composer selector or `Cmd/Ctrl+.` in Web/Desktop, and with `Shift+Tab` or `/agents` in the TUI:

- **`build`** — Default full-capability agent for code editing, shell execution, and implementation.
- **`plan`** — Analysis agent that restricts file edits, allows explicitly requested writes in the plan directory, and follows current shell permission rules.
- **`meta`** — Orchestration coordinator for task decomposition, subagent delegation, verifiable goals, schedules, and cross-session collaboration.
- **`@general`** — Built-in subagent for deep codebase research and multi-step parallel searches.

## Documentation & Architecture

| Topic                                    | Entrypoint                                               |
| :--------------------------------------- | :------------------------------------------------------- |
| Package Ownership & Runtime Architecture | [ARCHITECTURE.md](ARCHITECTURE.md)                       |
| Workspace Surfaces & UX Contracts        | [DESIGN.md](DESIGN.md)                                   |
| V2 Public Specifications                 | [specs/v2/README.md](specs/v2/README.md)                 |
| Desktop Packaging & Startup Benchmarks   | [packages/desktop/README.md](packages/desktop/README.md) |
| Validation & Testing Gates               | [docs/testing.md](docs/testing.md)                       |
| Contributing Guide                       | [CONTRIBUTING.md](CONTRIBUTING.md)                       |

## Building on Omnixa

If you publish a community project with `omnixa` in its name (for example, `omnixa-plugin-*` or `omnixa-recipes`), please note in your README that it is an independent community project and not officially affiliated with the Omnixa maintainers.

## License

Released under the [MIT License](LICENSE). Built upon the open-source foundation of [OpenCode](https://github.com/anomalyco/opencode).
