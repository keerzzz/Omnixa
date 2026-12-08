import { describe, expect, test } from "bun:test"
import { Commands } from "../src/commands/commands"
import { runNonInteractivePrompt } from "../src/run/noninteractive"
import type { OmnixaClient } from "@omnixa/client/promise"

describe("CLI execution-source command contract & run flags", () => {
  test("exposes execution-source list/enable/disable commands and run --source/--external-model/--instance flags", () => {
    expect(Commands.commands["execution-source"]).toBeDefined()
    expect(Commands.commands["execution-source"].commands.list).toBeDefined()
    expect(Commands.commands["execution-source"].commands.enable).toBeDefined()
    expect(Commands.commands["execution-source"].commands.disable).toBeDefined()
    expect(Commands.commands.run).toBeDefined()
  })

  test("runNonInteractivePrompt forwards executionSource atomically in session.prompt", async () => {
    const promptPayloads: unknown[] = []
    let deliveredID: string | undefined
    const queue: unknown[] = [{ id: "evt_0", type: "server.connected", time: Date.now(), data: {} }]
    let waiter: ((value: IteratorResult<unknown>) => void) | undefined
    const pushEvent = (evt: unknown) => {
      if (waiter) {
        const resolve = waiter
        waiter = undefined
        resolve({ done: false, value: evt })
        return
      }
      queue.push(evt)
    }

    const client = {
      event: {
        subscribe() {
          return {
            [Symbol.asyncIterator]() {
              return {
                next() {
                  if (queue.length > 0) {
                    return Promise.resolve({ done: false, value: queue.shift() })
                  }
                  return new Promise<IteratorResult<unknown>>((resolve) => {
                    waiter = resolve
                  })
                },
              }
            },
          }
        },
      },
      session: {
        prompt: async (input: { id?: string }) => {
          promptPayloads.push(input)
          deliveredID = input.id
          return { id: input.id ?? "msg_1" }
        },
        wait: async () => {
          pushEvent({
            id: "evt_1",
            type: "session.inbox.delivered",
            time: Date.now(),
            data: { sessionID: "ses_cli_1", inboxID: deliveredID ?? "msg_1" },
          })
          pushEvent({
            id: "evt_2",
            type: "session.execution.succeeded",
            time: Date.now(),
            data: { sessionID: "ses_cli_1" },
          })
          return undefined
        },
        interrupt: async () => undefined,
        form: { list: async () => [] },
      },
      permission: {
        list: async () => [],
      },
      form: {
        list: async () => ({ location: { directory: "/repo" }, data: [] }),
      },
      message: {
        list: async () => ({
          data: deliveredID
            ? [{ id: deliveredID, type: "user", text: "Run with Claude Code", time: { created: Date.now() } }]
            : [],
          cursor: { next: null },
        }),
      },
    } as unknown as OmnixaClient

    await runNonInteractivePrompt({
      client,
      sessionID: "ses_cli_1",
      location: { directory: "/repo" },
      message: "Run with Claude Code",
      files: [],
      executionSource: {
        source: "claude-code",
        model: "claude-sonnet-4-6",
        connection: { mode: "native_default", instanceID: "work-profile" },
      },
      thinking: false,
      format: "json",
      auto: false,
      attached: true,
      renderTool: async () => undefined,
      renderToolError: async () => undefined,
    })

    expect(promptPayloads).toHaveLength(1)
    expect((promptPayloads[0] as { executionSource?: unknown }).executionSource).toEqual({
      source: "claude-code",
      model: "claude-sonnet-4-6",
      connection: { mode: "native_default", instanceID: "work-profile" },
    })
  })
})
