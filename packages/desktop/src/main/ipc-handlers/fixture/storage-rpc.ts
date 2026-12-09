import { mock } from "bun:test"
import { EventEmitter } from "node:events"
import path from "node:path"
import { MessageChannel } from "node:worker_threads"
import type { MessagePortMain, WebContents } from "electron"
import { NodePath } from "@effect/platform-node"
import { Layer, ManagedRuntime } from "effect"
import { RpcMessage, RpcServer } from "effect/rpc"
import { sql } from "drizzle-orm"
import { StorageRpcs } from "../../../shared/ipc-rpc/storage"
import { IpcPortHandoff, IpcServerProtocolLive } from "../../ipc-transport"
import { openDatabase } from "../../storage/database"

const mode = process.argv[2]
const root = process.argv[3]
if (!root) throw new Error("Expected an isolated storage directory")
const events = new EventEmitter()
const win = new EventEmitter()
// Bun cannot load Electron's native main process. Keep this native-only seam in a subprocess so
// it cannot change module bindings for any other Desktop keeper. No storage or RPC owner is mocked.
mock.module("electron", () => ({
  app: { getPath: () => root, on: events.on.bind(events), off: events.off.bind(events) },
  BrowserWindow: { getAllWindows: () => (mode === "before-quit" || mode === "session-end" ? [win] : []) },
  ipcMain: {},
  protocol: {},
}))
const { DesktopStorage } = await import("../../storage")
const { storageHandlers } = await import("../storage")
const live = RpcServer.layer(StorageRpcs, { disableFatalDefects: true }).pipe(
  Layer.provide(storageHandlers),
  Layer.provideMerge(IpcServerProtocolLive),
  Layer.provideMerge(DesktopStorage.layer.pipe(Layer.provide(NodePath.layer))),
)
const runtime = ManagedRuntime.make(live)
const storage = await runtime.runPromise(DesktopStorage.Service)
const handoff = await runtime.runPromise(IpcPortHandoff)
const reader = openDatabase(path.join(root, "drafts.sqlite"))
const rows = () => reader.db.all(sql`SELECT name, key, value FROM state ORDER BY name, key`)
if (mode === "before-quit" || mode === "session-end") {
  storage.state.set("closure", "intent", "complete-intent")
  storage.drafts.set("closure", "complete-draft")
  storage.db.run(
    sql`CREATE TRIGGER storage_failure BEFORE INSERT ON state BEGIN SELECT RAISE(ABORT, 'fixture storage write failed'); END`,
  )
  const flush = () => (mode === "before-quit" ? events.emit("before-quit") : win.emit("session-end"))
  flush()
  const observed = { rows: rows(), drafts: reader.db.all(sql`SELECT key, value FROM document ORDER BY key`) }
  storage.db.run(sql`DROP TRIGGER storage_failure`)
  flush()
  console.log("STORAGE_RESULT " + JSON.stringify({ ...observed, retriedRows: rows() }))
  await runtime.dispose()
  reader.close()
  process.exit(0)
}
if (mode === "remove") {
  storage.state.set("closure", "intent", "complete-intent")
  storage.state.flush()
}
if (mode === "failure" || mode === "read-failure")
  storage.db.run(
    sql`CREATE TRIGGER storage_failure BEFORE INSERT ON state BEGIN SELECT RAISE(ABORT, 'fixture storage write failed'); END`,
  )
const channel = new MessageChannel()
const sender = Object.assign(new EventEmitter(), {
  id: 1,
  isDestroyed: () => false,
})
// The native-only stand-in must satisfy the identity and lifecycle members used by the transport.
if (!isTransportSender(sender)) throw new Error("Invalid isolated IPC sender")
const port: MessagePortMain = Object.assign(new EventEmitter(), {
  postMessage: (message: unknown) => channel.port1.postMessage(message),
  start() {
    channel.port1.on("message", (data: unknown) =>
      port.emit("message", { data, ports: [] } satisfies Electron.MessageEvent),
    )
    channel.port1.on("close", () => port.emit("close"))
    channel.port1.start()
  },
  close: channel.port1.close.bind(channel.port1),
})
handoff.bind(sender, port)
const request = (input: RpcMessage.RequestEncoded) =>
  new Promise<RpcMessage.ResponseExitEncoded["exit"]>((resolve) => {
    const receive = (message: RpcMessage.FromServerEncoded) => {
      if (message._tag !== "Exit" || Number(message.requestId) !== Number(input.id)) return
      channel.port2.off("message", receive)
      resolve(message.exit)
    }
    channel.port2.on("message", receive)
    channel.port2.postMessage(input)
  })
// SAFETY: these are the same plain encoded Requests the renderer posts over its MessagePort.
const update = (id: number) =>
  request({
    _tag: "Request",
    id,
    tag: "StorageUpdate",
    payload: {
      name: "closure",
      insert: mode === "remove" ? {} : { intent: "complete-intent" },
      remove: mode === "remove" ? ["intent"] : [],
    },
    headers: [],
  })
const exit = await update(0)
if (mode === "read-failure") {
  const read = await request({ _tag: "Request", id: 1, tag: "StorageItems", payload: { name: "closure" }, headers: [] })
  const observed = { update: exit, read, rows: rows(), queued: storage.state.get("closure", "intent") }
  storage.db.run(sql`DROP TRIGGER storage_failure`)
  console.log("STORAGE_RESULT " + JSON.stringify(observed))
  channel.port2.close()
  await runtime.dispose()
  reader.close()
  process.exit(0)
}
const observed = { exit, rows: rows() }
const result =
  mode !== "failure"
    ? observed
    : await (async () => {
        const queued = storage.state.get("closure", "intent")
        storage.db.run(sql`DROP TRIGGER storage_failure`)
        const retry = await update(1)
        return { ...observed, queued, retry, retriedRows: rows() }
      })()
console.log("STORAGE_RESULT " + JSON.stringify(result))
channel.port2.close()
await runtime.dispose()
reader.close()

function isTransportSender(input: unknown): input is WebContents {
  return (
    input instanceof EventEmitter &&
    "id" in input &&
    typeof input.id === "number" &&
    "isDestroyed" in input &&
    typeof input.isDestroyed === "function"
  )
}
