import { describe, expect, test } from "bun:test"
import { Cause, Effect, Exit, Option, Schema } from "effect"
import FastCheck from "fast-check"
import { SystemContext } from "@omnixa/core/system-context/index"

type SourceState = { readonly type: "value"; readonly value: string } | { readonly type: "unavailable" }

type Step = {
  readonly presentCount: number
  readonly states: ReadonlyArray<SourceState>
  readonly snapshotMode: "current" | "compatible" | "incompatible"
}

const keysPool = ["test/a", "test/b", "test/c"]
const valueArb = FastCheck.constantFrom("alpha", "beta", "gamma", "delta")
const stateArb: FastCheck.Arbitrary<SourceState> = FastCheck.oneof(
  { weight: 5, arbitrary: FastCheck.record({ type: FastCheck.constant("value"), value: valueArb }) },
  { weight: 2, arbitrary: FastCheck.record({ type: FastCheck.constant("unavailable") }) },
)
const stepArb: FastCheck.Arbitrary<Step> = FastCheck.integer({ min: 1, max: keysPool.length }).chain((presentCount) =>
  FastCheck.record({
    presentCount: FastCheck.constant(presentCount),
    states: FastCheck.array(stateArb, { minLength: presentCount, maxLength: presentCount }),
    snapshotMode: FastCheck.constantFrom("current", "compatible", "incompatible"),
  }),
)

const supportsRemoval = (key: string) => key === "test/a" || key === "test/c"
const renderBaseline = (key: string, value: string) => `baseline:${key}:${value}`
const renderUpdate = (key: string, previous: string, current: string) => `update:${key}:${previous}->${current}`
const renderRemoved = (key: string, previous: string) => `removed:${key}:${previous}`

type Context = { readonly keys: ReadonlyArray<string>; readonly states: ReadonlyArray<SourceState> }
type Snapshot = SystemContext.Snapshot
type MutableSnapshot = Record<string, { readonly value: Schema.Json; readonly removed?: string }>
type SnapshotValue = MutableSnapshot[string]

const contextOf = (step: Step): Context => ({
  keys: keysPool.slice(0, step.presentCount),
  states: step.states,
})

function makeContext(context: Context) {
  return SystemContext.combine(
    context.keys.map((key, index) => {
      const state = context.states[index]
      return SystemContext.make({
        key: SystemContext.Key.make(key),
        codec: Schema.toCodecJson(Schema.String),
        load: Effect.succeed(state.type === "value" ? state.value : SystemContext.unavailable),
        baseline: (value: string) => renderBaseline(key, value),
        update: (previous: string, current: string) => renderUpdate(key, previous, current),
        removed: supportsRemoval(key) ? (previous: string) => renderRemoved(key, previous) : undefined,
      })
    }),
  )
}

function entrySnapshot(key: string, value: string): SnapshotValue {
  return { value, ...(supportsRemoval(key) ? { removed: renderRemoved(key, value) } : {}) }
}

function currentSnapshot(context: Context): Snapshot {
  const snapshot: MutableSnapshot = {}
  context.keys.forEach((key, index) => {
    const state = context.states[index]
    if (state.type === "value") snapshot[key] = entrySnapshot(key, state.value)
  })
  return snapshot
}

function incompatibleSnapshot(context: Context): Snapshot {
  const snapshot: MutableSnapshot = {}
  context.keys.forEach((key, index) => {
    if (context.states[index].type === "value") snapshot[key] = { value: 42 }
  })
  return snapshot
}

function snapshotForStep(step: Step, previous: Snapshot): Snapshot {
  if (step.snapshotMode === "current") return previous
  if (step.snapshotMode === "compatible") return currentSnapshot(contextOf(step))
  return incompatibleSnapshot(contextOf(step))
}

function oracleGeneration(context: Context) {
  const available = context.keys.flatMap((key, index) => {
    const state = context.states[index]
    return state.type === "value" ? [{ key, value: state.value }] : []
  })
  return {
    baseline: available.map(({ key, value }) => renderBaseline(key, value)).join("\n\n"),
    snapshot: Object.fromEntries(available.map(({ key, value }) => [key, entrySnapshot(key, value)])),
  }
}

function oracleReconcile(context: Context, previous: Snapshot) {
  const currentKeys = new Set(context.keys)
  for (let index = 0; index < context.keys.length; index++) {
    const stored = previous[context.keys[index]]
    if (context.states[index].type === "unavailable" || stored === undefined) continue
    if (typeof stored.value !== "string") return { _tag: "ReplacementReady" as const }
  }
  for (const key of Object.keys(previous)) {
    if (!currentKeys.has(key) && previous[key].removed === undefined) return { _tag: "ReplacementReady" as const }
  }

  const snapshot: MutableSnapshot = {}
  const parts: string[] = []
  context.keys.forEach((key, index) => {
    const state = context.states[index]
    const stored = previous[key]
    if (state.type === "unavailable") {
      if (stored !== undefined) snapshot[key] = stored
      return
    }
    if (stored === undefined) {
      parts.push(renderBaseline(key, state.value))
      snapshot[key] = entrySnapshot(key, state.value)
      return
    }
    if (typeof stored.value === "string" && stored.value === state.value) {
      snapshot[key] = stored
      return
    }
    if (typeof stored.value === "string") parts.push(renderUpdate(key, stored.value, state.value))
    snapshot[key] = entrySnapshot(key, state.value)
  })
  for (const key of Object.keys(previous)) {
    if (currentKeys.has(key)) continue
    const removed = previous[key].removed
    if (removed !== undefined) parts.push(removed)
  }
  if (parts.length === 0) return { _tag: "Unchanged" as const }
  return { _tag: "Updated" as const, text: parts.join("\n\n"), snapshot }
}

function oracleReplace(context: Context, previous: Snapshot) {
  const blocked = context.keys.some(
    (key, index) => context.states[index].type === "unavailable" && previous[key] !== undefined,
  )
  if (blocked) return { _tag: "ReplacementBlocked" as const }
  return { _tag: "ReplacementReady" as const, generation: oracleGeneration(context) }
}

describe("SystemContext properties", () => {
  test("initialize, reconcile and replace agree with a snapshot reference model across unavailability and key removal", () =>
    FastCheck.assert(
      FastCheck.property(FastCheck.array(stepArb, { minLength: 1, maxLength: 6 }), (steps) => {
        const first = contextOf(steps[0])
        const initialExit = Effect.runSyncExit(SystemContext.initialize(makeContext(first)))
        const unavailableKeys = first.keys.filter((_, index) => first.states[index].type === "unavailable")
        if (unavailableKeys.length > 0) {
          expect(Exit.isFailure(initialExit)).toBe(true)
          if (Exit.isFailure(initialExit)) {
            const error = Cause.findErrorOption(initialExit.cause)
            expect(Option.isSome(error)).toBe(true)
            if (Option.isSome(error)) expect(error.value.keys.map(String)).toEqual(unavailableKeys)
          }
        } else {
          expect(Exit.isSuccess(initialExit)).toBe(true)
          if (Exit.isSuccess(initialExit)) expect(initialExit.value).toEqual(oracleGeneration(first))
        }

        let previous: Snapshot = currentSnapshot(first)
        for (const step of steps) {
          const context = contextOf(step)
          const snapshot = snapshotForStep(step, previous)
          const actualReconcile = Effect.runSync(SystemContext.reconcile(makeContext(context), snapshot))
          const actualReplace = Effect.runSync(SystemContext.replace(makeContext(context), snapshot))
          const expectedReconcile = oracleReconcile(context, snapshot)
          const expectedReplace = oracleReplace(context, snapshot)

          if (expectedReconcile._tag === "ReplacementReady") {
            expect(actualReconcile).toEqual(expectedReplace)
            expect(actualReplace).toEqual(expectedReplace)
            if (actualReconcile._tag === "ReplacementReady") previous = actualReconcile.generation.snapshot
            continue
          }
          expect(actualReconcile).toEqual(expectedReconcile)
          expect(actualReplace).toEqual(expectedReplace)
          if (actualReconcile._tag === "Updated") previous = actualReconcile.snapshot
          else if (actualReconcile._tag === "Unchanged") previous = snapshot
        }
      }),
      { numRuns: 200 },
    ))
})
