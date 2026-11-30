import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Database } from "@omnixa/core/database/database"
import { Bus } from "@omnixa/core/bus"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { PersonalMemory } from "@omnixa/core/session/personal-memory"
import { testEffect } from "./lib/effect"

const it = testEffect(
  PersonalMemory.layer.pipe(
    Layer.provideMerge(
      AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node]), [Bus.node.replace(Bus.configured())]),
    ),
  ),
)

const makeInput = (overrides: Partial<Parameters<PersonalMemory.Interface["propose"]>[0]> = {}) => ({
  content: "User prefers concise answers",
  source: "explicit" as const,
  trustLevel: "high" as const,
  sensitivityLevel: "low" as const,
  ...overrides,
})

describe("PersonalMemory", () => {
  it.effect("propose creates a pending entry (confirm-first: never auto-confirmed)", () =>
    Effect.gen(function* () {
      const memories = yield* PersonalMemory.Service
      const created = yield* memories.propose(makeInput())

      expect(created.status).toBe("pending")
      expect(created.content).toBe("User prefers concise answers")
      expect(created.source).toBe("explicit")
      expect(created.sourceSessionID).toBeUndefined()

      expect(yield* memories.listConfirmed()).toHaveLength(0)
      expect(yield* memories.listPending()).toHaveLength(1)
    }),
  )

  it.effect("confirm promotes a pending entry to confirmed (injectable set)", () =>
    Effect.gen(function* () {
      const memories = yield* PersonalMemory.Service
      const created = yield* memories.propose(makeInput({ source: "derived", trustLevel: "medium" }))

      // Derived entries stay pending until confirmed.
      expect((yield* memories.listPending())[0]?.status).toBe("pending")
      expect(yield* memories.listConfirmed()).toHaveLength(0)

      const confirmed = yield* memories.confirm(created.id)
      expect(confirmed?.status).toBe("confirmed")
      expect(confirmed?.confirmedAt).toBeDefined()
      expect(yield* memories.listPending()).toHaveLength(0)
      expect(yield* memories.listConfirmed()).toHaveLength(1)
    }),
  )

  it.effect("reject moves a pending entry to rejected (terminal, audit keeps the row)", () =>
    Effect.gen(function* () {
      const memories = yield* PersonalMemory.Service
      const created = yield* memories.propose(makeInput())

      const rejected = yield* memories.reject(created.id)
      expect(rejected?.status).toBe("rejected")
      // A rejected entry can never be confirmed.
      expect(yield* memories.confirm(created.id)).toBeUndefined()
      expect(yield* memories.list()).toHaveLength(1)
    }),
  )

  it.effect("edit updates content on pending or confirmed entries", () =>
    Effect.gen(function* () {
      const memories = yield* PersonalMemory.Service
      const created = yield* memories.propose(makeInput())

      const edited = yield* memories.edit({ id: created.id, content: "User prefers Chinese answers" })
      expect(edited?.content).toBe("User prefers Chinese answers")

      yield* memories.confirm(created.id)
      const editedConfirmed = yield* memories.edit({ id: created.id, trustLevel: "low" })
      expect(editedConfirmed?.trustLevel).toBe("low")
    }),
  )

  it.effect("remove soft-deletes a confirmed entry (audit trail preserved)", () =>
    Effect.gen(function* () {
      const memories = yield* PersonalMemory.Service
      const created = yield* memories.propose(makeInput())
      yield* memories.confirm(created.id)

      const removed = yield* memories.remove(created.id)
      expect(removed?.status).toBe("deleted")
      // Deleted entries leave the injectable set.
      expect(yield* memories.listConfirmed()).toHaveLength(0)
      // But the row stays for audit.
      expect(yield* memories.list()).toHaveLength(1)
    }),
  )

  it.effect("confirm, reject, edit, and remove reject stale expectedRevision without promoting or mutating", () =>
    Effect.gen(function* () {
      const memories = yield* PersonalMemory.Service
      const v1 = yield* memories.propose(makeInput({ content: "v1 preference", sensitivityLevel: "low" }))
      expect(v1.revision).toBe(1)

      const v2 = yield* memories.edit({
        id: v1.id,
        content: "v2 sensitive preference",
        sensitivityLevel: "high",
        expectedRevision: v1.revision,
      })
      expect(v2?.status).toBe("pending")
      expect(v2?.revision).toBe(2)

      const staleConfirm = yield* memories.confirm(v1.id, { expectedRevision: v1.revision }).pipe(Effect.flip)
      expect(staleConfirm._tag).toBe("RevisionConflictError")
      expect(yield* memories.listConfirmed()).toHaveLength(0)
      expect((yield* memories.listPending())[0]?.content).toBe("v2 sensitive preference")

      const staleEdit = yield* memories
        .edit({ id: v1.id, content: "stale overwrite", expectedRevision: v1.revision })
        .pipe(Effect.flip)
      expect(staleEdit._tag).toBe("RevisionConflictError")

      const confirmed = yield* memories.confirm(v1.id, { expectedRevision: v2!.revision })
      expect(confirmed?.status).toBe("confirmed")
      expect(confirmed?.revision).toBe(3)
      expect(yield* memories.listConfirmed()).toHaveLength(1)

      const staleRemove = yield* memories.remove(v1.id, { expectedRevision: v2!.revision }).pipe(Effect.flip)
      expect(staleRemove._tag).toBe("RevisionConflictError")
      expect(yield* memories.listConfirmed()).toHaveLength(1)

      const removed = yield* memories.remove(v1.id, { expectedRevision: confirmed!.revision })
      expect(removed?.status).toBe("deleted")
      expect(removed?.revision).toBe(4)

      const second = yield* memories.propose(makeInput({ content: "second pending" }))
      yield* memories.edit({ id: second.id, content: "second v2", expectedRevision: second.revision })
      const staleReject = yield* memories.reject(second.id, { expectedRevision: second.revision }).pipe(Effect.flip)
      expect(staleReject._tag).toBe("RevisionConflictError")
    }),
  )

  it.effect(
    "editing content or sensitivityLevel on a confirmed entry invalidates injection until re-confirmed (AC04)",
    () =>
      Effect.gen(function* () {
        const memories = yield* PersonalMemory.Service
        const created = yield* memories.propose(
          makeInput({ content: "User prefers dark mode", sensitivityLevel: "low" }),
        )
        const confirmed = yield* memories.confirm(created.id, { expectedRevision: created.revision })
        expect(confirmed?.status).toBe("confirmed")
        expect(yield* memories.listInjectable()).toHaveLength(1)

        const edited = yield* memories.edit({
          id: created.id,
          content: "User prefers light mode",
          expectedRevision: confirmed!.revision,
        })
        expect(edited?.status).toBe("confirmed")
        expect(yield* memories.listInjectable()).toHaveLength(0)

        const reconfirmed = yield* memories.confirm(created.id, { expectedRevision: edited!.revision })
        expect(reconfirmed?.status).toBe("confirmed")
        expect((yield* memories.listInjectable()).map((m) => m.content)).toEqual(["User prefers light mode"])
      }),
  )
})
