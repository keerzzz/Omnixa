# Omnixa V2 产品与交互设计协议

本页约束跨包的用户体验合同与视觉原则。执行规则见 [CLAUDE.md](CLAUDE.md)，包和状态归属见 [ARCHITECTURE.md](ARCHITECTURE.md)，扩展生命周期见 [GUI extensions guide](packages/gui-extensions/AGENTS.md)，验证流程见 [docs/testing.md](docs/testing.md)。V2 跨模块合同见 [specs/v2](specs/v2/README.md)；组件、文案和布局细节由对应包指南与代码测试维护。

源码和 Schema 是当前行为的事实来源，V2 规格说明跨模块合同，GitHub issue 管理进行中的工作。历史评审记录用于追溯决策，不单独表示当前实现状态。

## 交互原则

- 让用户看清当前对象、动作目标和真实状态。状态由其领域 owner 提供；不要从相邻 UI、动画或重复缓存推断完成状态。
- 清楚呈现浏览/筛选对工作位置的影响；一个操作同时改变筛选与位置时，明确说明其双重效果。导航、新建、恢复与执行保持可辨。创建需要明确的模式与来源；缺少必要上下文时要求用户选择，不静默套用默认目录或上次会话。
- 异步操作需呈现等待、成功、失败、取消或冲突，并提供与当前状态相符的后续动作。回执、已投递、已执行和已完成是不同事实。
- 复用现有宿主、领域 owner 和生命周期。隐藏工作面可以保留状态，不应因此发起新请求、写入持久状态或启动执行；扩展的具体清理与取消规则由 [GUI extensions guide](packages/gui-extensions/AGENTS.md) 维护。

## 工作位置与模式

- Home 点击项目会同时设置工作位置并筛选会话；再次点击只清除筛选，保留工作位置。打开或浏览 Session 不改变工作位置。Draft 创建时捕获 server、project 和 mode；Session 按其持久 mode/Location 恢复。后续 Home 筛选不改已创建 Draft 或 Session 的来源。
- 模式 ID 以 [ProductMode Schema](packages/schema/src/product-mode.ts) 为准，当前固定为 Chat、Coding、Work、Assistant、Custom。Custom 是基于组合快照的创建路径，不是第六个模式。
- 选择模式或查看已有工作本身不创建 Session、不修改已有 Session，也不隐式启动执行。

## Session 与执行协作

- Panel 的布局、标签和关闭属于来源工作区；消息、附件、模型、草稿、队列、请求与停止属于目标 Session。所有读写和响应动作保持确切的 server 与 Session 身份。只读子会话将用户带回实际响应与控制 owner。
- 侧聊在用户首次明确发送时创建 Session；重新打开已有会话不自动发送或执行。关闭单个视图不应改变同一目标在其他视图中的草稿或请求。
- Session、Task/Delegation、子智能体会话、Workflow run 与 Goal 按各自 owner 显示来源、状态和结果。进度与完成不得由收件回执代替；展开/收起只改变信息可见性，不改变执行状态。

## 资产与组合

- 生成、校验、预览、保存、采用和执行是独立阶段。保存资产不等于安装、授权、挂载或执行；运行结果应对应实际采用的版本。失效引用要明确定位，不静默换用其他组合。
- Studio 成果先保存到当前笔记本；转入个人知识库必须由用户发起并先预览、再确认。标题冲突不得覆盖，取消不得创建条目，转存后保留笔记本原稿。

## 时间轴与视觉层级

- Session 时间轴保持真实事件顺序，不为视觉分组重排事件。用户与助手正文是阅读主线；工具、系统事件和运行状态作为支持信息，按真实关联分组，并能追溯到对应消息、任务或执行阶段。时间轴沿用现有 Session/EventFeed 事实源，事件流合同见 [Event stream spec](specs/v2/event-stream-architecture.md) 与 [pluggable substrate spec](specs/v2/pluggable-substrate.md)。
- 用内容结构、间距、排版和现有语义 Token 建立层级；Token 与主题映射归 [UI theme owner](packages/ui/src/theme/v2/)。区分内容优先级、执行状态和展开状态，不能让收起、颜色或动画单独承担状态含义。
- 重要状态同时提供静态文字或图形线索。动效只表示真实进行中的工作；等待用户、终态、隐藏工作面和减少动态效果设置下保留静态状态表达。
- 视觉表现服务于高密度工作流中的识别与决策。使用品牌与强调色强化身份和当前焦点，避免与内容无关的装饰层、营销式首屏或填充文案。
- 按 [WCAG 2.2 AA 对比度标准](https://www.w3.org/TR/WCAG22/#contrast-minimum) 检查：普通文本至少 4.5:1，大号文本至少 3:1；用于识别控件或状态的必要图形至少 3:1（[非文本对比度标准](https://www.w3.org/TR/WCAG22/#non-text-contrast)）。同时检查明暗主题、自定义主题回退、键盘操作与可见焦点、减少动态效果。Material 3 / Material 3 Expressive 只作为角色化表达与强调层级的参考，不引入其组件、Token 或平行主题系统。

## 设计验收

视觉变更用生产组件和目标工作面检查，不以独立仿制页面代替。Session/Timeline 改动遵循 [App guide](packages/app/AGENTS.md) 的性能基线要求；实际验证范围按 [docs/testing.md](docs/testing.md) 记录。浏览器视口只证明浏览器布局；涉及原生窗口几何时使用真实 Electron 窗口验收。
