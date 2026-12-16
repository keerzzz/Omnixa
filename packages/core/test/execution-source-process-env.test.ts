import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { buildExecutionSourceEnv, PARENT_SESSION_ENV_KEYS } from "../src/execution-source/process-env"
import { withEnv } from "./fixture/env"

describe("execution-source process environment hygiene", () => {
  test("strips only the confirmed parent-session markers and preserves non-session config and user env", () => {
    const baseEnv: Record<string, string | undefined> = {
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/home/fixture-user",
      HTTP_PROXY: "http://proxy.fixture.invalid:8080",
      HTTPS_PROXY: "http://proxy.fixture.invalid:8443",
      ANTHROPIC_BASE_URL: "https://api.anthropic.com",
      CLAUDE_CONFIG_DIR: "/tmp/user-claude-config",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CODEX_HOME: "/tmp/user-codex-home",
      CODEX_SANDBOX: "workspace-write",
      OMNIXA_USER_FLAG: "keep",
      CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: "parent-claude-ses",
      CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/parent.sock",
      CLAUDE_CODE_MESSAGING_TOKEN: "parent-token",
      CODEX_THREAD_ID: "parent-codex-thread",
      CODEX_SESSION_ID: "parent-codex-ses",
      CODEX_TOOL_CALL_ID: "parent-codex-call",
      UNDEFINED_KEY: undefined,
    }
    const baseSnapshot = { ...baseEnv }

    const result = buildExecutionSourceEnv({ baseEnv, platform: "linux" })

    for (const key of PARENT_SESSION_ENV_KEYS) {
      expect(Object.hasOwn(result, key)).toBe(false)
    }
    expect(result).toEqual({
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/home/fixture-user",
      HTTP_PROXY: "http://proxy.fixture.invalid:8080",
      HTTPS_PROXY: "http://proxy.fixture.invalid:8443",
      ANTHROPIC_BASE_URL: "https://api.anthropic.com",
      CLAUDE_CONFIG_DIR: "/tmp/user-claude-config",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CODEX_HOME: "/tmp/user-codex-home",
      CODEX_SANDBOX: "workspace-write",
      OMNIXA_USER_FLAG: "keep",
    })
    expect(baseEnv).toEqual(baseSnapshot)
  })

  test("applies explicit overrides after stripping, preserves empty strings, and deletes explicit undefined", () => {
    const baseEnv = {
      CLAUDECODE: "1",
      NO_COLOR: "0",
      KEEP_EMPTY_TARGET: "old",
      REMOVE_VIA_OVERRIDE: "drop-me",
      REMOVE_VIA_LIST: "drop-list",
      PRESERVE: "ok",
    }
    const overrides = {
      CLAUDECODE: "explicit-override",
      NO_COLOR: "1",
      KEEP_EMPTY_TARGET: "",
      REMOVE_VIA_OVERRIDE: undefined,
      ADDED_EMPTY: "",
    }
    const remove = ["REMOVE_VIA_LIST"]

    const result = buildExecutionSourceEnv({
      baseEnv,
      overrides,
      remove,
      platform: "linux",
    })

    expect(result).toEqual({
      CLAUDECODE: "explicit-override",
      NO_COLOR: "1",
      KEEP_EMPTY_TARGET: "",
      ADDED_EMPTY: "",
      PRESERVE: "ok",
    })
    expect(Object.hasOwn(result, "REMOVE_VIA_OVERRIDE")).toBe(false)
    expect(Object.hasOwn(result, "REMOVE_VIA_LIST")).toBe(false)
    expect(baseEnv.NO_COLOR).toBe("0")
    expect(overrides.NO_COLOR).toBe("1")
  })

  test("handles Windows case-insensitive stripping, deletion, and override deduplication without duplicate Path/PATH keys", () => {
    const baseEnv = {
      Path: "C:\\Windows\\System32",
      PATH: "C:\\Tools",
      claudecode: "1",
      Claude_Code_Session_Id: "parent-ses",
      codex_thread_id: "parent-thread",
      Anthropic_Auth_Token: "conflict-token",
      No_Color: "0",
      Mixed_Drop: "old",
      User_Setting: "keep",
    }

    const result = buildExecutionSourceEnv({
      baseEnv,
      remove: ["ANTHROPIC_AUTH_TOKEN"],
      overrides: {
        PATH: "C:\\Custom\\Bin",
        NO_COLOR: "1",
        MIXED_DROP: undefined,
        EMPTY_WIN: "",
      },
      platform: "win32",
    })

    expect(Object.keys(result).filter((k) => k.toLowerCase() === "path")).toEqual(["PATH"])
    expect(result.PATH).toBe("C:\\Custom\\Bin")
    expect(Object.keys(result).filter((k) => k.toLowerCase() === "no_color")).toEqual(["NO_COLOR"])
    expect(result.NO_COLOR).toBe("1")
    expect(result.EMPTY_WIN).toBe("")
    expect(result.User_Setting).toBe("keep")
    for (const removed of [
      "claudecode",
      "claude_code_session_id",
      "codex_thread_id",
      "anthropic_auth_token",
      "mixed_drop",
    ]) {
      expect(Object.keys(result).some((k) => k.toLowerCase() === removed)).toBe(false)
    }
  })

  test("preserves POSIX case-sensitive key matching", () => {
    const baseEnv = {
      Path: "/custom/path",
      PATH: "/usr/bin",
      claudecode: "lowercase-user-var",
      CLAUDECODE: "1",
      no_color: "0",
      NO_COLOR: "0",
    }

    const result = buildExecutionSourceEnv({
      baseEnv,
      overrides: {
        PATH: "/override/bin",
        NO_COLOR: undefined,
      },
      platform: "linux",
    })

    expect(result).toEqual({
      Path: "/custom/path",
      PATH: "/override/bin",
      claudecode: "lowercase-user-var",
      no_color: "0",
    })
    expect(Object.hasOwn(result, "CLAUDECODE")).toBe(false)
    expect(Object.hasOwn(result, "NO_COLOR")).toBe(false)
  })

  test("creates fresh isolated snapshots from current process.env without mutating process.env or caching across calls", async () => {
    await Effect.runPromise(
      withEnv(
        {
          CLAUDECODE: "1",
          OMNIXA_SNAPSHOT_TEST: "v1",
        },
        () =>
          Effect.sync(() => {
            const first = buildExecutionSourceEnv()
            expect(first.OMNIXA_SNAPSHOT_TEST).toBe("v1")
            expect(Object.hasOwn(first, "CLAUDECODE")).toBe(false)

            first.OMNIXA_SNAPSHOT_TEST = "mutated-locally"
            first.INJECTED_MUTATION = "bad"
            expect(process.env.OMNIXA_SNAPSHOT_TEST).toBe("v1")
            expect(process.env.CLAUDECODE).toBe("1")
            expect(process.env.INJECTED_MUTATION).toBeUndefined()

            process.env.OMNIXA_SNAPSHOT_TEST = "v2"
            const second = buildExecutionSourceEnv()
            expect(second.OMNIXA_SNAPSHOT_TEST).toBe("v2")
            expect(Object.hasOwn(second, "INJECTED_MUTATION")).toBe(false)
            expect(Object.hasOwn(second, "CLAUDECODE")).toBe(false)
          }),
      ),
    )
  })
})
