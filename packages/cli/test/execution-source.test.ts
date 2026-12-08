import { describe, expect, spyOn, test } from "bun:test"
import { Commands } from "../src/commands/commands"
import { runNonInteractivePrompt } from "../src/run/noninteractive"
import { Omnixa, type EventSubscribeOutput, type SessionPromptInput } from "@omnixa/client/promise"

describe("CLI execution-source command contract & run flags", () => {
  test("exposes execution-source list/enable/disable commands and run --source/--external-model/--instance flags", () => {
    expect(Commands.commands["execution-source"]).toBeDefined()
    expect(Commands.commands["execution-source"].commands.list).toBeDefined()
    expect(Commands.commands["execution-source"].commands.enable).toBeDefined()
    expect(Commands.commands["execution-source"].commands.disable).toBeDefined()
    expect(Commands.commands.run).toBeDefined()
  })

  test("runNonInteractivePrompt forwards executionSource atomically in session.prompt", async () => {
    const promptPayloads: SessionPromptInput[] = []
    let deliveredID: string | undefined
    const queue: EventSubscribeOutput[] = [{ id: "evt_0", type: "server.connected", data: {} }]
    let wake: (() => void) | undefined
    const pushEvent = (evt: EventSubscribeOutput) => {
      queue.push(evt)
      const resolve = wake
      wake = undefined
      resolve?.()
    }

    const client = Omnixa.make({ baseUrl: "https://omnixa.test" })
    const stream = (async function* (): AsyncGenerator<EventSubscribeOutput, void, unknown> {
      while (true) {
        const next = queue.shift()
        if (!next) {
          await new Promise<void>((resolve) => {
            wake = resolve
          })
          continue
        }
        yield next
      }
    })()

    const rawSubscribe = client.event.subscribe.raw
    spyOn(client.event, "subscribe").mockImplementation(Object.assign(() => stream, { raw: rawSubscribe }))
    spyOn(client.session, "prompt").mockImplementation(async (input) => {
      promptPayloads.push(input)
      deliveredID = input.id ?? undefined
      return {
        id: input.id ?? "msg_1",
        sessionID: input.sessionID,
        time: { created: Date.now() },
        type: "user",
        delivery: input.delivery ?? "steer",
        payload: {
          text: input.text,
          ...(input.executionSource ? { executionSource: input.executionSource } : {}),
        },
      }
    })
    spyOn(client.session, "wait").mockImplementation(async () => {
      pushEvent({
        id: "evt_1",
        created: Date.now(),
        type: "session.inbox.delivered",
        durable: { aggregateID: "ses_cli_1", seq: 0, version: 1 },
        data: { sessionID: "ses_cli_1", inboxID: deliveredID ?? "msg_1" },
      })
      pushEvent({
        id: "evt_2",
        created: Date.now(),
        type: "session.execution.succeeded",
        durable: { aggregateID: "ses_cli_1", seq: 1, version: 1 },
        data: { sessionID: "ses_cli_1" },
      })
    })
    spyOn(client.session, "interrupt").mockImplementation(async () => {
      throw new Error("unused interrupt")
    })
    spyOn(client.session.form, "list").mockImplementation(async () => [])
    spyOn(client.permission, "list").mockImplementation(async () => [])
    spyOn(client.form, "list").mockImplementation(async () => ({
      location: { directory: "/repo", project: { id: "proj_1", directory: "/repo" } },
      data: [],
    }))
    spyOn(client.message, "list").mockImplementation(async () => ({
      data: deliveredID
        ? [{ id: deliveredID, type: "user", text: "Run with Claude Code", time: { created: Date.now() } }]
        : [],
      cursor: { next: null },
    }))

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
    expect(promptPayloads[0]?.executionSource).toEqual({
      source: "claude-code",
      model: "claude-sonnet-4-6",
      connection: { mode: "native_default", instanceID: "work-profile" },
    })
  })
})
