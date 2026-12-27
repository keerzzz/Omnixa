import { describe, expect, test } from "bun:test"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { Effect, Layer } from "effect"

import { cleanStages, stageCli } from "./cli-stages"

describe("stageCli", () => {
  test.each([
    { name: "missing cache", source: "binary-new\n", cached: null },
    { name: "matching cache", source: "binary-new\n", cached: "binary-new\n" },
    { name: "same-length stale cache", source: "binary-new\n", cached: "binary-old\n" },
    { name: "truncated cache", source: "binary-new\n", cached: "bin" },
    { name: "missing bundled source", source: null, cached: "binary-old\n" },
  ])("uses the current bundled bytes with $name", async (input) => {
    const root = mkdtempSync(path.join(tmpdir(), "omnixa-cli-stage-"))
    const source = path.join(root, "bundled")
    const destination = path.join(root, "cli", "0.0.31", "omnixa-cli")

    try {
      if (input.source !== null) {
        writeFileSync(source, input.source)
        utimesSync(source, 1, 1)
      }

      if (input.cached !== null) {
        mkdirSync(path.dirname(destination), { recursive: true })
        writeFileSync(destination, input.cached)

        if (process.platform !== "win32") chmodSync(destination, 0o755)
        utimesSync(destination, 1, 1)
      }

      const before = input.cached === null ? undefined : statSync(destination)

      const staged = Effect.runPromise(
        stageCli(source, destination).pipe(Effect.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer))),
      )

      if (input.source === null) {
        await expect(staged).rejects.toThrow()
        expect(readFileSync(destination, "utf8")).toBe(input.cached)

        return
      }

      expect(await staged).toBe(destination)
      expect(readFileSync(destination, "utf8")).toBe(input.source)
      expect(readdirSync(path.dirname(destination))).toEqual(["omnixa-cli"])

      if (input.source === input.cached) {
        if (!before) throw new Error("Expected the cached executable before staging")
        expect(statSync(destination).ino).toBe(before.ino)
        expect(statSync(destination).mtimeMs).toBe(before.mtimeMs)
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe("cleanStages", () => {
  test.each([
    { name: "upgrade", staged: ["2.0.18", "2.0.19", "2.0.20"], current: "2.0.20" },
    { name: "downgrade", staged: ["2.0.18", "2.0.19", "2.0.20"], current: "2.0.18" },
    { name: "prerelease", staged: ["2.0.20", "2.1.0-beta.1", "local"], current: "2.1.0-beta.1" },
    { name: "only current", staged: ["2.0.20"], current: "2.0.20" },
  ])("keeps only the current staged CLI after $name", async (input) => {
    const root = mkdtempSync(path.join(tmpdir(), "omnixa-cli-stages-"))

    try {
      input.staged.forEach((version) => {
        mkdirSync(path.join(root, version))
        writeFileSync(path.join(root, version, "omnixa-cli"), version)
      })
      writeFileSync(path.join(root, "unrelated"), "")

      await Effect.runPromise(
        cleanStages(path.join(root, input.current, "omnixa-cli")).pipe(
          Effect.provide(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
        ),
      )

      expect(readdirSync(root).sort()).toEqual([input.current, "unrelated"])
      expect(readdirSync(path.join(root, input.current))).toEqual(["omnixa-cli"])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
