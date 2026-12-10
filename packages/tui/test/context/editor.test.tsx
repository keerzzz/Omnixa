/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { afterEach, expect, test } from "bun:test"
import { Option, Schema } from "effect"
import { createEffect } from "solid-js"
import { EditorContextProvider, useEditorContext } from "../../src/context/editor"
import { TestTuiContexts } from "../fixture/tui-environment"

const HANDSHAKE_TIMEOUT_MS = 5_000

const RpcFrameSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.Number),
    method: Schema.optional(Schema.String),
  }),
)

const decodeRpcFrame = Schema.decodeUnknownOption(RpcFrameSchema)

const cleanups: Array<() => Promise<void> | void> = []

function registerCleanup(cleanup: () => Promise<void> | void) {
  cleanups.push(cleanup)
}

async function runCleanups() {
  let firstError: unknown
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop()
    if (!cleanup) continue
    try {
      await cleanup()
    } catch (error) {
      firstError ??= error
    }
  }
  if (firstError !== undefined) throw firstError
}

afterEach(runCleanups)

function restoreEnv(name: string, previous: string | undefined) {
  if (previous === undefined) {
    delete process.env[name]
    return
  }
  process.env[name] = previous
}

async function awaitWithin<T>(promise: Promise<T>, label: string, timeoutMs = HANDSHAKE_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`))
    }, timeoutMs)
  })
  try {
    return await Promise.race([promise, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function runHandshakeCase(authToken?: string) {
  const previousClaudePort = process.env.CLAUDE_CODE_SSE_PORT
  const previousOmnixaPort = process.env.OMNIXA_EDITOR_SSE_PORT
  registerCleanup(() => {
    restoreEnv("CLAUDE_CODE_SSE_PORT", previousClaudePort)
    restoreEnv("OMNIXA_EDITOR_SSE_PORT", previousOmnixaPort)
  })
  delete process.env.CLAUDE_CODE_SSE_PORT
  delete process.env.OMNIXA_EDITOR_SSE_PORT

  const handshakeHeader = Promise.withResolvers<string | null>()
  const initializedNotification = Promise.withResolvers<void>()
  const serverConnected = Promise.withResolvers<void>()

  try {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, instance) {
        handshakeHeader.resolve(request.headers.get("x-claude-code-ide-authorization"))
        if (instance.upgrade(request)) return undefined
        return new Response("Upgrade required", { status: 426 })
      },
      websocket: {
        message(socket, payload) {
          const frame = decodeRpcFrame(String(payload))
          if (Option.isNone(frame)) return
          if (frame.value.method === "initialize" && typeof frame.value.id === "number") {
            socket.send(
              JSON.stringify({
                jsonrpc: "2.0",
                id: frame.value.id,
                result: {
                  protocolVersion: "2025-11-25",
                  serverInfo: { name: "test-editor", version: "1.0.0" },
                },
              }),
            )
            return
          }
          if (frame.value.method === "notifications/initialized") {
            initializedNotification.resolve()
          }
        },
      },
    })
    registerCleanup(() => server.stop(true))

    let editor: ReturnType<typeof useEditorContext> | undefined

    function Probe() {
      const context = useEditorContext()
      editor = context
      createEffect(() => {
        if (context.connected() && context.server()?.serverInfo?.name === "test-editor") {
          serverConnected.resolve()
        }
      })
      return <box />
    }

    const setup = await testRender(
      () => (
        <TestTuiContexts>
          <EditorContextProvider
            integration={{
              connection: () => ({
                url: `ws://127.0.0.1:${server.port}`,
                authToken,
                source: "test",
              }),
            }}
          >
            <Probe />
          </EditorContextProvider>
        </TestTuiContexts>
      ),
      { width: 80, height: 24 },
    )
    registerCleanup(() => setup.renderer.destroy())

    const header = await awaitWithin(handshakeHeader.promise, "editor websocket handshake")
    await awaitWithin(initializedNotification.promise, "editor initialized notification")
    await awaitWithin(serverConnected.promise, "editor context connected state")
    return {
      header,
      connected: editor?.connected() ?? false,
      serverName: editor?.server()?.serverInfo?.name,
    }
  } finally {
    await runCleanups()
  }
}

test("editor socket handshake omits auth header when authToken is absent", async () => {
  const result = await runHandshakeCase()
  expect(result).toEqual({
    header: null,
    connected: true,
    serverName: "test-editor",
  })
})

test("editor socket handshake sends authorization header when authToken is present", async () => {
  const result = await runHandshakeCase("secret-token")
  expect(result).toEqual({
    header: "secret-token",
    connected: true,
    serverName: "test-editor",
  })
})
