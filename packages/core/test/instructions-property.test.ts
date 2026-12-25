import { describe, expect, test } from "bun:test"
import { Cause, Effect, Exit, Option, Schema } from "effect"
import FastCheck from "fast-check"
import { Instructions } from "@omnixa/core/instructions/index"

type SourceState =
  | { readonly type: "value"; readonly value: string }
  | { readonly type: "removed" }
  | { readonly type: "unavailable" }

type Step = {
  readonly keys: ReadonlyArray<string>
  readonly states: ReadonlyArray<SourceState>
}

const keysPool = ["test/a", "test/b", "test/c", "test/d"]
const values = ["alpha", "beta", "gamma", "hidden"]

const valueArb = FastCheck.constantFrom(...values)
const stateArb: FastCheck.Arbitrary<SourceState> = FastCheck.oneof(
  { weight: 5, arbitrary: FastCheck.record({ type: FastCheck.constant("value"), value: valueArb }) },
  { weight: 2, arbitrary: FastCheck.record({ type: FastCheck.constant("removed") }) },
  { weight: 2, arbitrary: FastCheck.record({ type: FastCheck.constant("unavailable") }) },
)

const stepArb: FastCheck.Arbitrary<Step> = FastCheck.shuffledSubarray(keysPool, {
  minLength: 1,
  maxLength: keysPool.length,
}).chain((keys) =>
  FastCheck.record({
    keys: FastCheck.constant(keys),
    states: FastCheck.array(stateArb, { minLength: keys.length, maxLength: keys.length }),
  }),
)

const supportsRemoved = (key: string) => key.endsWith("a") || key.endsWith("c")
const renderInitial = (key: string, value: string) => (value === "hidden" ? undefined : `init:${key}:${value}`)
const renderChanged = (key: string, previous: string, current: string) =>
  current === "hidden" ? undefined : `change:${key}:${previous}->${current}`
const renderRemoved = (key: string, previous: string) =>
  previous === "hidden" ? undefined : `remove:${key}:${previous}`

const makeList = (step: Step) =>
  Instructions.combine(
    step.keys.map((key, index) => {
      const state = step.states[index]
      return Instructions.make({
        key: Instructions.Key.make(key),
        codec: Schema.toCodecJson(Schema.String),
        read: Effect.succeed(
          state.type === "value"
            ? state.value
            : state.type === "removed"
              ? Instructions.removed
              : Instructions.unavailable,
        ),
        render: {
          initial: (value: string) => renderInitial(key, value),
          changed: (previous: string, current: string) => renderChanged(key, previous, current),
          removed: supportsRemoved(key) ? (previous: string) => renderRemoved(key, previous) : undefined,
        },
      })
    }),
  )

type HashBook = Map<string, string>

function recordHash(book: HashBook, value: string, hash: string) {
  const existing = book.get(value)
  if (existing !== undefined) {
    expect(hash).toBe(existing)
    return
  }
  for (const [knownValue, knownHash] of book) {
    if (knownValue !== value) expect(hash).not.toBe(knownHash)
  }
  book.set(value, hash)
}

function expectedDeltaFor(step: Step, previous: ReadonlyMap<string, string> | undefined) {
  const expected = new Map<string, string>()
  step.keys.forEach((key, index) => {
    const state = step.states[index]
    if (state.type === "unavailable") return
    if (state.type === "removed") {
      if (previous?.has(key)) expected.set(key, "removed")
      return
    }
    if (!previous?.has(key) || previous.get(key) !== state.value) expected.set(key, state.value)
  })
  return expected
}

function nextState(
  previous: ReadonlyMap<string, string> | undefined,
  delta: Instructions.Delta,
  blobs: Readonly<Record<string, Schema.Json>>,
) {
  const next = new Map(previous ?? [])
  for (const [key, entry] of Object.entries(delta)) {
    if (entry === "removed") {
      next.delete(key)
      continue
    }
    const blob = blobs[entry]
    expect(typeof blob).toBe("string")
    if (typeof blob === "string") next.set(key, blob)
  }
  return next
}

function expectedHashes(state: ReadonlyMap<string, string>, book: HashBook) {
  const hashes: Record<string, Instructions.Hash> = {}
  for (const [key, value] of state) {
    const hash = book.get(value)
    if (hash === undefined) throw new Error(`Missing recorded hash for ${value}`)
    hashes[key] = Instructions.Hash.make(hash)
  }
  return hashes
}

function expectedInitialParts(step: Step, state: ReadonlyMap<string, string>) {
  return step.keys.flatMap((key) => {
    const value = state.get(key)
    if (value === undefined) return []
    const text = renderInitial(key, value)
    return text === undefined ? [] : [{ key: Instructions.Key.make(key), text }]
  })
}

function expectedUpdate(
  step: Step,
  previous: ReadonlyMap<string, string> | undefined,
  delta: ReadonlyMap<string, string>,
) {
  const parts: string[] = []
  for (const key of step.keys) {
    const change = delta.get(key)
    if (change === undefined) continue
    const before = previous?.get(key)
    if (change === "removed") {
      if (before === undefined) continue
      const text = supportsRemoved(key) ? renderRemoved(key, before) : undefined
      if (text !== undefined) parts.push(text)
      continue
    }
    const text = before === undefined ? renderInitial(key, change) : renderChanged(key, before, change)
    if (text !== undefined) parts.push(text)
  }
  return parts.join("\n\n")
}

describe("Instructions properties", () => {
  test("matches a key/value reference model across reads, removals, unavailability and composition order", () =>
    FastCheck.assert(
      FastCheck.property(FastCheck.array(stepArb, { minLength: 1, maxLength: 8 }), (steps) => {
        const book: HashBook = new Map()
        let state: Map<string, string> | undefined
        let hashes: Instructions.Values | undefined
        let dereferenced: Record<string, Schema.Json> | undefined

        for (const step of steps) {
          const list = makeList(step)
          const observed = Effect.runSync(Instructions.read(list))
          const unavailableKeys = step.keys.filter((_, index) => step.states[index].type === "unavailable")

          if (state === undefined && unavailableKeys.length > 0) {
            const exit = Effect.runSyncExit(Instructions.diff(observed))
            expect(Exit.isFailure(exit)).toBe(true)
            if (Exit.isFailure(exit)) {
              expect(Cause.squash(exit.cause)).toEqual(
                new Instructions.InitializationBlocked({
                  keys: unavailableKeys.map((key) => Instructions.Key.make(key)),
                }),
              )
            }
            continue
          }

          const admitted = Effect.runSync(Instructions.diff(observed, hashes))
          const expected = expectedDeltaFor(step, state)
          expect(Object.keys(admitted.delta).sort()).toEqual([...expected.keys()].sort())

          for (const [key, expectedEntry] of expected) {
            const entry = admitted.delta[key]
            if (expectedEntry === "removed") {
              expect(entry).toBe("removed")
              continue
            }
            expect(typeof entry).toBe("string")
            if (typeof entry === "string" && entry !== "removed") {
              expect(admitted.blobs[entry]).toBe(expectedEntry)
              recordHash(book, expectedEntry, entry)
            }
          }
          expect(new Set(Object.values(admitted.blobs))).toEqual(
            new Set([...expected.values()].filter((value) => value !== "removed")),
          )

          const next = nextState(state, admitted.delta, admitted.blobs)
          const nextHashes = Instructions.applyHashDelta(hashes ?? {}, admitted.delta)
          expect(nextHashes).toEqual(expectedHashes(next, book))

          const nextDereferenced: Record<string, Schema.Json> = Object.fromEntries(next)
          const parts = expectedInitialParts(step, next)
          expect(Instructions.renderInitialParts(list, nextDereferenced)).toEqual(parts)
          expect(Instructions.renderInitial(list, nextDereferenced)).toBe(parts.map((part) => part.text).join("\n\n"))

          const deltaOptions: Record<string, Option.Option<Schema.Json>> = {}
          for (const [key, entry] of Object.entries(admitted.delta)) {
            if (entry === "removed") deltaOptions[key] = Option.none()
            else deltaOptions[key] = Option.some(admitted.blobs[entry])
          }
          expect(Instructions.renderUpdate(list, dereferenced ?? {}, deltaOptions)).toBe(
            expectedUpdate(step, state, expected),
          )

          expect(Effect.runSync(Instructions.diff(observed, nextHashes))).toEqual({ delta: {}, blobs: {} })

          state = next
          hashes = nextHashes
          dereferenced = nextDereferenced
        }
      }),
      { numRuns: 200 },
    ))
})
