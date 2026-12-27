import { expect } from "bun:test"
import { ManagedPackages } from "@omnixa/core/plugin/managed-packages"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Effect, Fiber, Stream } from "effect"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(ManagedPackages.node))

function selection(source: AbortController, activationNonce: string): ManagedPackages.ManagedServerEntry {
  return {
    id: "test.pkg",
    serverID: "test.server",
    version: "1",
    digest: "a".repeat(64),
    entryPath: "server.mjs",
    activationNonce,
    current: () => true,
    isolated: {
      entry: "server.mjs",
      capabilities: [],
      signal: source.signal,
      files: [],
      host: {
        policy: { packages: [] },
        async resources() {
          throw new Error("selection must not launch a process")
        },
      },
    },
  }
}

it.effect("selection retirement is synchronous and a stale supervisor cannot republish its snapshot", () =>
  Effect.gen(function* () {
    const managed = yield* ManagedPackages.Service
    const source = new AbortController()
    const first = selection(source, "first")
    yield* managed.select(first.id, first)
    const previous = managed.list()
    const state = {
      id: first.id,
      serverID: first.serverID,
      digest: first.digest,
      status: "active" as const,
      activationGeneration: "act_first",
    }
    managed.setStatuses([state], previous)
    yield* managed.select(first.id, first)
    expect(managed.list()[0]).toBe(previous[0])
    expect(managed.statuses()).toEqual([state])

    yield* managed.select(first.id, selection(source, "second"))
    const replacement = managed.list()
    expect(previous[0].isolated?.signal.reason).toBe("switch")
    expect(previous[0].current()).toBe(false)
    expect(replacement[0].current()).toBe(true)
    managed.setStatuses([state], previous)
    expect(managed.statuses()).toEqual([])

    yield* managed.select(first.id, undefined)
    expect(replacement[0].isolated?.signal.reason).toBe("disable")
    expect(replacement[0].current()).toBe(false)
    expect(source.signal.aborted).toBe(false)
    managed.setStatuses([state], replacement)
    expect(managed.list()).toEqual([])
    expect(managed.statuses()).toEqual([])
  }),
)

it.effect("an upstream hard withdrawal fences the selected installation and wakes its supervisor", () =>
  Effect.gen(function* () {
    const managed = yield* ManagedPackages.Service
    const source = new AbortController()
    const entry = selection(source, "first")
    yield* managed.select(entry.id, entry)
    const selected = managed.list()[0]
    const changed = yield* managed.changes().pipe(Stream.runHead, Effect.forkChild({ startImmediately: true }))
    source.abort("hard")
    expect(selected.isolated?.signal.reason).toBe("hard")
    expect(selected.current()).toBe(false)
    expect((yield* Fiber.join(changed))._tag).toBe("Some")
  }),
)
