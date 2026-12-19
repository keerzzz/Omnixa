import { createHash, randomBytes } from "node:crypto"
import { closeSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { PackageStore } from "@omnixa/plugin/package-store"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { Effect } from "effect"
import { HttpServer } from "effect/http"
import { grantManagementRead } from "../../src/management-read"
import { grantPackages } from "../../src/package-grant"
import { ServerProcess } from "../../src/process"

// Electron owns this fixture by stdin. Scope the grant to this test's archive and temporary project only.
const root = process.cwd()
if (process.env.OMNIXA_TEST_HOME !== root || process.env.HOME !== root) throw new Error("Expected isolated test home")
const directory = path.join(root, "project")
mkdirSync(directory)
const writer = new ZipWriter(new Uint8ArrayWriter())
await writer.add(
  "manifest.json",
  new TextReader(
    JSON.stringify({
      schema: "omnixa.local-package/1",
      id: "acme.backend",
      name: "Fixture backend",
      version: "1",
      hostVersion: "test",
      assets: [],
      capabilities: ["server.rpc"],
      server: { id: "acme.server", entry: "server/index.mjs", imports: [] },
      management: { rpc: "acme.control" },
    }),
  ),
)
await writer.add(
  "server/index.mjs",
  new TextReader(
    `export default {
    id: "acme.server",
    async setup(ctx) {
      let count = 0
      const method = { input: { type: "object", properties: {} }, output: { type: "integer" } }
      const registration = await ctx.rpc.register({
        id: "acme.control", methods: { read: method, increment: method }, events: {},
      }, { read: async () => count, increment: async () => ++count })
      return () => registration.dispose()
    }
  }`,
  ),
)
const bytes = Buffer.from(await writer.close())
writeFileSync(path.join(root, "backend.zip"), bytes)
const digest = createHash("sha256").update(bytes).digest("hex")
const db = new DatabaseSync(":memory:")
const store = new PackageStore(db, "test", digest)
const packages = grantPackages([directory], store)
const management = grantManagementRead(packages.handoff, store)
const password = randomBytes(32).toString("base64url")
try {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const host = yield* ServerProcess.start<never, never>(
          {
            hostname: "127.0.0.1",
            port: 0,
            password,
            app: { version: "test" },
            database: { path: ":memory:" },
            models: { fetch: false },
            config: { directory: root, project: false, content: "{}" },
            fs: { filewatcher: false, fff: false },
          },
          undefined,
          undefined,
          undefined,
          packages,
          management,
        )
        writeFileSync(
          3,
          JSON.stringify({
            ...packages.handoff,
            password,
            server: new URL(HttpServer.formatAddress(host.address)).origin,
            approvedDigest: digest,
            managementRead: management.handoff,
          }),
        )
        closeSync(3)
        yield* Effect.promise(() => Bun.stdin.text())
      }),
    ),
  )
} finally {
  management.revoke()
  packages.revoke()
  db.close()
}
