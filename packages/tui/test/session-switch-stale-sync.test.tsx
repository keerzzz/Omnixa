import { expect, test } from "bun:test"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "./fixture/fixture"

const dirA = "/tmp/omnixa-stale-sync/dir-a"
const dirB = "/tmp/omnixa-stale-sync/dir-b"

function startEditorServer() {
  let opens = 0
  let closes = 0
  const connected = Promise.withResolvers<void>()
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req, srv) {
      if (srv.upgrade(req)) return undefined
      return new Response("upgrade required", { status: 426 })
    },
    websocket: {
      open() {
        opens += 1
        connected.resolve()
      },
      close() {
        closes += 1
      },
      message() {},
    },
  })
  return {
    server,
    port: server.port!,
    connected: connected.promise,
    stats: () => ({ opens, closes }),
  }
}

async function runStaleSwitch(mode: "valid-directory" | "missing-session") {
  await using homeDir = await tmpdir()
  const ideDir = path.join(homeDir.path, ".claude", "ide")
  await mkdir(ideDir, { recursive: true })

  const editorA = startEditorServer()
  const editorB = startEditorServer()
  await Bun.write(
    path.join(ideDir, `${editorA.port}.lock`),
    JSON.stringify({ workspaceFolders: [dirA], transport: "ws" }),
  )
  await Bun.write(
    path.join(ideDir, `${editorB.port}.lock`),
    JSON.stringify({ workspaceFolders: [dirB], transport: "ws" }),
  )

  const barrier = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      const url = new URL(request.url)
      if (url.pathname === "/wait-editor-b") {
        await editorB.connected
        return Response.json(editorB.stats())
      }
      if (url.pathname === "/snapshot") {
        return Response.json({ editorA: editorA.stats(), editorB: editorB.stats() })
      }
      return new Response("not found", { status: 404 })
    },
  })

  try {
    const appFixturePath = path.join(import.meta.dir, "fixture", "app.ts")
    const clientFixturePath = path.join(import.meta.dir, "fixture", "tui-client.ts")
    const childScript = `
      import { createAppFixture } from ${JSON.stringify(appFixturePath)};
      import { json } from ${JSON.stringify(clientFixturePath)};

      const dirA = ${JSON.stringify(dirA)};
      const dirB = ${JSON.stringify(dirB)};
      const mode = ${JSON.stringify(mode)};
      const barrierURL = ${JSON.stringify(`http://127.0.0.1:${barrier.port}`)};

      const sessionA = {
        id: "ses_a",
        title: "Alpha Session",
        projectID: "proj_test",
        location: { directory: dirA },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 1, updated: 1 },
      };

      const sessionB = {
        id: "ses_b",
        title: "Beta Session",
        projectID: "proj_test",
        location: { directory: dirB },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        time: { created: 2, updated: 2 },
      };

      const messagesA = [{ type: "user", id: "msg_a_1", text: "Message from Session A", time: { created: 10 } }];
      const messagesB = [{ type: "user", id: "msg_b_1", text: "Message from Session B", time: { created: 20 } }];

      const aMessagesRequested = Promise.withResolvers();
      const releaseAMessages = Promise.withResolvers();
      const bMessagesResolved = Promise.withResolvers();

      try {
        await using setup = await createAppFixture({
          width: 112,
          height: 34,
          config: {
            animations: false,
            tabs: { mode: "off" },
            keybinds: { "session.list": "ctrl+l" },
          },
          args: { sessionID: sessionA.id },
          fetch: async (url) => {
            if (url.pathname === "/api/location") {
              const requested = url.searchParams.get("location[directory]") ?? dirA;
              return json({
                directory: requested,
                project: { id: "proj_test", directory: requested, canonical: requested },
              });
            }
            if (url.pathname === "/api/execution-source") {
              const requested = url.searchParams.get("location[directory]") ?? dirA;
              return json({ location: { directory: requested }, data: [] });
            }
            const parentID = url.searchParams.get("parentID");
            if (url.pathname === "/api/session" && parentID && parentID !== "null") return json({ data: [], cursor: {} });
            if (url.pathname === "/api/session") return json({ data: [sessionB, sessionA], cursor: {} });
            if (url.pathname === "/api/session/" + sessionA.id) return json({ data: sessionA });
            if (url.pathname === "/api/session/" + sessionB.id) return json({ data: sessionB });
            if (url.pathname === "/api/session/" + sessionA.id + "/inbox") return json({ data: [] });
            if (url.pathname === "/api/session/" + sessionB.id + "/inbox") return json({ data: [] });
            if (url.pathname === "/api/session/" + sessionA.id + "/permission") {
              aMessagesRequested.resolve();
              await releaseAMessages.promise;
              return json({ data: [] });
            }
            if (url.pathname === "/api/session/" + sessionB.id + "/permission") return json({ data: [] });
            if (url.pathname === "/api/session/" + sessionA.id + "/form") return json({ data: [] });
            if (url.pathname === "/api/session/" + sessionB.id + "/form") return json({ data: [] });
            if (url.pathname === "/api/session/" + sessionA.id + "/message") {
              return json({ data: mode === "valid-directory" ? messagesA : [], cursor: {} });
            }
            if (url.pathname === "/api/session/" + sessionB.id + "/message") {
              bMessagesResolved.resolve();
              return json({ data: messagesB, cursor: {} });
            }
            return undefined;
          },
        });

        await aMessagesRequested.promise;
        await setup.waitForVisualIdle({ quietFrames: 2 });

        // Switch from Session A to Session B while Session A's sync is still pending.
        setup.mockInput.pressKey("l", { ctrl: true });
        await setup.waitForFrame((frame) => frame.includes("all projects"));
        setup.mockInput.pressKey("a", { ctrl: true });
        await setup.waitForFrame((frame) => frame.includes("Beta Session"));
        await setup.mockInput.typeText("Beta Session");
        await setup.waitForVisualIdle({ quietFrames: 2 });
        setup.mockInput.pressEnter();

        await bMessagesResolved.promise;
        await setup.waitForFrame((frame) => frame.includes("Message from Session B"));
        await fetch(barrierURL + "/wait-editor-b");
        await setup.waitForVisualIdle({ quietFrames: 3 });

        const beforeRelease = await (await fetch(barrierURL + "/snapshot")).json();
        if (beforeRelease.editorA.opens !== 0 || beforeRelease.editorB.opens !== 1) {
          throw new Error("Unexpected editor state before releasing A: " + JSON.stringify(beforeRelease));
        }

        if (mode === "missing-session") {
          setup.events.emit({
            id: "evt_deleted_a",
            created: 25,
            type: "session.deleted",
            durable: { aggregateID: sessionA.id, seq: 1, version: 2 },
            data: { sessionID: sessionA.id },
          });
          await setup.waitForVisualIdle({ quietFrames: 3 });
        }

        // Release Session A's late-arriving sync response after Session B is active.
        releaseAMessages.resolve();
        await setup.waitForVisualIdle({ quietFrames: 5 });

        const stats = await (await fetch(barrierURL + "/snapshot")).json();
        console.log("STALE_SYNC_RESULT:" + JSON.stringify({ frame: setup.captureCharFrame(), ...stats }));
      } finally {
        releaseAMessages.resolve();
      }
    `

    const child = Bun.spawn([process.execPath, "-e", childScript], {
      cwd: path.join(import.meta.dir, ".."),
      env: {
        ...process.env,
        HOME: homeDir.path,
        USERPROFILE: homeDir.path,
        OMNIXA_EDITOR_SSE_PORT: undefined,
        CLAUDE_CODE_SSE_PORT: undefined,
        HTTP_PROXY: undefined,
        http_proxy: undefined,
        HTTPS_PROXY: undefined,
        https_proxy: undefined,
        ALL_PROXY: undefined,
        all_proxy: undefined,
        NO_PROXY: "127.0.0.1,localhost",
        no_proxy: "127.0.0.1,localhost",
      },
      stdout: "pipe",
      stderr: "pipe",
    })

    const stdout = await new Response(child.stdout).text()
    const stderr = await new Response(child.stderr).text()
    const exitCode = await child.exited
    expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: "" })

    const marker = stdout.split("\n").find((line) => line.startsWith("STALE_SYNC_RESULT:"))
    if (!marker) throw new Error(`Missing STALE_SYNC_RESULT in stdout:\n${stdout}`)
    return parseStaleSyncResult(marker.slice("STALE_SYNC_RESULT:".length))
  } finally {
    await barrier.stop(true)
    await editorA.server.stop(true)
    await editorB.server.stop(true)
  }
}

function parseStats(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("Invalid editor stats payload")
  const opens = "opens" in value ? value.opens : undefined
  const closes = "closes" in value ? value.closes : undefined
  if (typeof opens !== "number" || typeof closes !== "number") throw new Error("Invalid editor stats payload")
  return { opens, closes }
}

function parseStaleSyncResult(raw: string) {
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== "object") throw new Error(`Invalid STALE_SYNC_RESULT payload: ${raw}`)
  const frame = "frame" in parsed ? parsed.frame : undefined
  if (typeof frame !== "string") throw new Error(`Invalid STALE_SYNC_RESULT frame: ${raw}`)
  return {
    frame,
    editorA: parseStats("editorA" in parsed ? parsed.editorA : undefined),
    editorB: parseStats("editorB" in parsed ? parsed.editorB : undefined),
  }
}

test("late sync success for session A does not reconnect editor to dir A after switching to session B", async () => {
  const result = await runStaleSwitch("valid-directory")
  expect(result.frame).toContain("Message from Session B")
  expect(result.editorA.opens).toBe(0)
  expect(result.editorB.opens).toBe(1)
  expect(result.editorB.closes).toBe(0)
}, 20000)

test("late sync success for a deleted session A does not navigate away from session B or show an error toast", async () => {
  const result = await runStaleSwitch("missing-session")
  expect(result.frame).toContain("Message from Session B")
  expect(result.frame).not.toContain("Session not found")
  expect(result.editorA.opens).toBe(0)
  expect(result.editorB.closes).toBe(0)
}, 20000)
