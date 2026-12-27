---
name: omnixa-code-hygiene
description: Omnixa V2 死代码清理、导出收窄与架构门禁工作流。用于查找未使用文件/导出/依赖、收窄模块内部符号或治理 Lint 告警时，遵循仓库第一性原理与单槽验证协议。
---

# Omnixa 代码规整与死代码清理工作流

同一约束仅在权威入口定义一次；执行前先读以下契约：

- 裁决优先级与按需抽象：[CLAUDE.md](../../../CLAUDE.md)
- 代码风格、导入约束与生成边界：[AGENTS.md](../../../AGENTS.md)
- 包职责与单向依赖边界：[ARCHITECTURE.md](../../../ARCHITECTURE.md)
- 本机 cgroup 单槽限额验证协议：[docs/testing.md](../../../docs/testing.md)

## 1. 受保护边界（禁止按静态零引用直接删除）

1. **持久化与历史回放合同**：`packages/schema` 的 wire/storage 定义、`**/sql.ts`、`**/*.sql.ts`、Drizzle `migration/`（严禁删除或重编号）、Session 持久事件与旧库升级兼容项。
2. **公共 SDK 与生成边界**：`packages/plugin`、`packages/plugin-browser`、`packages/client`（生成产物通过 `./script/bun run --cwd=packages/client generate` 同步）、`packages/gui-extensions/src/sdk/**` 及各扩展 `contract.ts`。
3. **打包与框架隐式入口**：`packages/app/vite.js` 别名目标、`import.meta.glob` 目标、`#name` 条件导入的所有运行时变体、`*.stories.*` / `*.fixture.*` / `*.typecheck.*`、以及本地 `docs/technical-debt.md` 与 `specs/v2/` 已认领的待接线能力。

## 2. 扫描与分级裁决顺序

遵循 `复用 → 删除 → 归并 → 重构 → 新增`：

1. **自导出命名空间感知扫描**：仓库大量使用 `export * as NS from "./mod"` 与声明合并（`export interface NS`），扫描时须同时解析 `NS.member` 链、tsconfig `paths`（如 `@/*`）与 barrel 转出，禁止使用盲扫入口导出的通用模式直接删代码。
2. **L1 孤岛模块与纯无引用声明**：核对全仓标识符引用、字符串 tag 字面量、`specs/v2` 与 `5afd079a..HEAD` 净丢失消费者记录均为零后删除；生产零消费且无规格认领的遗留模块连同其孤岛测试一并移除。
3. **L2 模块内部导出收窄**：仅在定义文件内使用且非 `.d.ts` 声明推导所需的顶层符号，去掉 `export` 交由 `noUnusedLocals` 持续守护。
4. **L3 近似重复模块归并**：核对 Service key、流/错误处理差异后归并至底层拥有者包（如 `@omnixa/util`），并补跑相关行为测试。

## 3. 确定性门禁验证

所有类型检查、测试与类型感知 Lint 均在 `omnixa-agent-verify.scope` 限额内串行执行：

1. 架构与格式静态门禁：`bun run test:lint-rules`、`bun run test:effect-simplification-rules`、`bun run lint:effect-patterns`、`bun run lint:effect-simplifications`、`bun script/format.ts --check`、`GOMAXPROCS=2 ./script/bun script/lint-changed.ts main`。`lint:changed` 按新增行检查 GUI 包及 core/server 的原有语义规则与精选 anti-slop/Effect 子集，不重查存量行。
2. 包级类型检查：对受影响包执行 `./script/bun run --cwd=packages/<pkg> typecheck`（`tsgo -b` 大包加 `--singleThreaded`；`app` 另跑 `typecheck:e2e`）。
3. 行为契约复验：归并或删除涉及运行时路径时，运行对应包的定向 keeper 测试。
