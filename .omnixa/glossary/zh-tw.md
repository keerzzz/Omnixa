# zh-tw Glossary

## Do Not Translate (Locale Additions)

- `Omnixa` (preserve casing in prose; keep `omnixa` only when it is part of commands, package names, paths, or code)
- `Omnixa CLI`
- `CLI`, `TUI`, `MCP`, `LSP`, `SSH`, `WSL`, `OAuth`, `API`, `URL`, `JSON`, `YAML`, `PDF`, `Shell`, `Token`
- `Model Context Protocol` (prefer the English expansion when introducing `MCP`)
- Built-in agent identifiers when referenced as literals: `Build`, `Plan`, `Meta`

## Preferred Terms

These are preferred terms for Traditional Chinese (Taiwan) docs and UI prose across all packages (`app`, `ui`, `gui-extensions`).

| English                 | Preferred              | Notes                                                             |
| ----------------------- | ---------------------- | ----------------------------------------------------------------- |
| agent / subagent        | 代理程式 / 子代理程式  | Avoid mainland `智慧體` / `智能體` or bare `代理`                 |
| prompt                  | 提示詞                 | Keep `--prompt` unchanged in flags/code; avoid bare `提示`        |
| session                 | 工作階段               | Avoid `會話`                                                      |
| provider                | 供應商                 | Avoid `提供者` / `提供商` / `提供程序`                            |
| token / tokens          | Token                  | No English plural `-s` in Chinese prose; never use `權杖` / `詞元` |
| workspace               | 工作區                 |                                                                   |
| worktree                | 工作樹                 | Never translate `worktree` as `工作區`                            |
| share link / shared URL | 分享連結               | Prefer `分享` for user-facing share actions                       |
| headless (server)       | 無介面                 | Avoid literal `無頭模式`                                          |
| authentication          | 認證                   | Prefer in auth/OAuth contexts                                     |
| cache                   | 快取                   | Avoid `緩存`                                                      |
| keybind / shortcut      | 快捷鍵                 | Keep consistent; avoid mixing `快速鍵`                            |
| workflow                | 工作流程               | Avoid mainland `工作流`                                           |
| tab                     | 分頁                   | Avoid mainland `標籤頁`                                           |
| file / folder           | 檔案 / 資料夾          | Never use mainland `文件` (for File) or `文件夾`                  |
| settings / default      | 設定 / 預設            | Avoid `設置` / `配置` / `默認`                                    |
| server / local          | 伺服器 / 本機          | Avoid `服務器` / `本地`                                           |
| current / open / apply  | 目前 / 開啟 / 套用     | Avoid `當前` / `打開` / `應用` (verb)                             |
| approve / read-only     | 核准 / 唯讀            | Avoid `批准` / `只讀`                                             |
| custom / timeout        | 自訂 / 逾時            | Avoid `自定義` / `超時`                                           |
| template / response     | 範本 / 回應            | Avoid `模板` / `響應`                                             |
| steer / queue           | 調整方向（立即調整） / 排隊 | Avoid colloquial `插話`                                           |
| physical attempt        | 實際請求               | User-facing UI wording; avoid literal `物理嘗試`                  |
| logical step            | 步驟                   | Never translate `step` as `輪次`                                  |

## Guidance

- Always localize for Taiwan Traditional Chinese directly; never rely on raw Simplified-to-Traditional character conversion.
- Preserve technical artifacts exactly: commands, flags, code, inline code, URLs, file paths, model IDs.
- Add a single half-width space between Chinese characters and Latin words/numbers/placeholders.
- Use full-width Traditional Chinese punctuation (`，。：！？（）「」`) and Unicode ellipsis (`…`).

## Avoid

- Avoid OpenCC conversion artifacts: `透過` (for 通過), `物件` (for 對象), `全域性` (for 全域), `許可權` (for 權限), `密蘇裏`, `後臺`, `軟件`, `啓用`.
- Avoid `omnixa` in prose when referring to the product name; use `Omnixa`.
- Avoid legacy brand names (`OpenCode`, `omnixa2`) or legacy default port `:4096`.
