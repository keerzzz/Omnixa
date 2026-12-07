# zh-cn Glossary

## Do Not Translate (Locale Additions)

- `Omnixa` (preserve casing in prose; keep `omnixa` only when it is part of commands, package names, paths, or code)
- `Omnixa CLI`
- `CLI`, `TUI`, `MCP`, `LSP`, `SSH`, `WSL`, `OAuth`, `API`, `URL`, `JSON`, `YAML`, `PDF`, `Shell`, `Token`
- `Model Context Protocol` (prefer the English expansion when introducing `MCP`)
- Built-in agent identifiers when referenced as literals: `Build`, `Plan`, `Meta`

## Preferred Terms

These are preferred terms for docs and UI prose across all packages (`app`, `ui`, `gui-extensions`, `README.zh.md`).

| English                 | Preferred          | Notes                                                     |
| ----------------------- | ------------------ | --------------------------------------------------------- |
| agent / subagent        | 智能体 / 子智能体  | Do not mix with `代理` or `助手` for agent concepts       |
| prompt                  | 提示词             | Keep `--prompt` unchanged in flags/code; avoid bare `提示` |
| session                 | 会话               |                                                           |
| provider                | 提供商             | Avoid `供应商` / `提供者` / `提供程序`                    |
| token / tokens          | Token              | No English plural `-s` in Chinese prose; avoid `词元`     |
| workspace               | 工作区             |                                                           |
| worktree                | 工作树             | Never translate `worktree` as `工作区`                    |
| share link / shared URL | 分享链接           | Prefer `分享` for user-facing share actions               |
| headless (server)       | 无界面             | Avoid literal `无头模式`                                  |
| authentication          | 认证               | Prefer in auth/OAuth contexts; distinct from 校验         |
| cache                   | 缓存               |                                                           |
| keybind / shortcut      | 快捷键             |                                                           |
| workflow                | 工作流             |                                                           |
| tab                     | 标签页             | Avoid bare `标签` (conflicts with Tag)                    |
| steer / queue           | 纠偏（立即纠偏） / 排队 | Avoid colloquial `插话` or vague `引导`                   |
| playbook                | 预设方案           | Avoid mixing `Playbook` and `预设` on the same screen     |
| physical attempt        | 实际请求           | User-facing UI wording; avoid literal `物理尝试`          |
| logical step            | 步骤               | Never translate `step` as `轮次` (reserved for `turn`)    |
| apply (deliverable)     | 应用               | Avoid backend jargon `写盘` / `落盘`                      |
| artifact                | 产物 / 交付物      | Use `交付物` in Work review flows                         |

## Guidance

- Prefer natural, concise phrasing over literal translation.
- Keep the tone direct and friendly (prefer `你` over `您` in UI copy).
- Preserve technical artifacts exactly: commands, flags, code, inline code, URLs, file paths, model IDs.
- Keep enum-like values in English when they are literals (for example, `default`, `json`), and do not leak internal state codes into user-facing labels.
- Add a single half-width space between Chinese characters and Latin words/numbers/placeholders (for example, `显示 MCP 提案`, `版本 {{version}}`).
- Use full-width Chinese punctuation (`，。：！？（）“”`) and Unicode ellipsis (`…`), with no extra space after full-width punctuation.

## Avoid

- Avoid `omnixa` in prose when referring to the product name; use `Omnixa`.
- Avoid legacy brand names (`OpenCode`, `omnixa2`) or legacy default port `:4096` (V2 uses `:4196`).
- Avoid mixing alternative terms for the same concept across modules once a preferred term is established.
