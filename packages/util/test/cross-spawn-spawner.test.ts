import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { ChildProcess } from "effect/process"
import { LayerNode } from "../src/effect/layer-node.js"
import { AppProcess } from "../src/process.js"

const layer = LayerNode.compile(AppProcess.node)

describe("CrossSpawnSpawner stdin broken pipe handling", () => {
  test("returns child exit code and stderr when child exits before reading stdin", async () => {
    const payloads = ["short\0payload\0", "x".repeat(128 * 1024)]

    for (const payload of payloads) {
      for (let attempt = 0; attempt < 5; attempt++) {
        const result = await Effect.runPromise(
          Effect.gen(function* () {
            const proc = yield* AppProcess.Service
            return yield* proc.run(
              ChildProcess.make(process.execPath, ["-e", 'process.stderr.write("early-exit"); process.exit(128)']),
              { stdin: payload },
            )
          }).pipe(Effect.provide(layer)),
        )

        expect(result.exitCode).toBe(128)
        expect(result.stderr.toString("utf8")).toBe("early-exit")
      }
    }
  })

  test("preserves normal stdin piping when child reads all input", async () => {
    const expected = "alpha\0beta\0gamma\0"
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const proc = yield* AppProcess.Service
        return yield* proc.run(
          ChildProcess.make(process.execPath, [
            "-e",
            "const text = await new Response(Bun.stdin.stream()).text(); process.stdout.write(text)",
          ]),
          { stdin: expected },
        )
      }).pipe(Effect.provide(layer)),
    )

    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString("utf8")).toBe(expected)
  })
})
