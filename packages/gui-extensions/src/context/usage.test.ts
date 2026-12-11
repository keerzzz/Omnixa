import { expect, test } from "bun:test"
import type { SessionAttemptInfo, SessionMessageAssistant, SessionMessageInfo } from "@omnixa/client/promise"
import { createStore } from "solid-js/store"
import { breakdownMatchesCurrent, collectChildSessionIDs, sessionContextUsage, sessionWindowMetrics } from "./usage"

const assistant: SessionMessageAssistant = {
  id: "msg_usage",
  type: "assistant",
  agent: "build",
  model: { providerID: "initial", id: "first" },
  content: [],
  tokens: { input: 300, output: 50, reasoning: 20, cache: { read: 200, write: 30 } },
  time: { created: 1_000 },
}

const singleWindow = {
  scope: "single-iteration" as const,
  inputMeasured: true,
  outputMeasured: true,
}

const initial: SessionAttemptInfo = {
  ordinal: 0,
  attemptID: "attempt_initial",
  agent: "build",
  selection: { type: "group", groupID: "balanced" },
  model: assistant.model,
  apiModelID: "first",
  quote: { status: "unknown" },
  goalRefs: [],
  transition: "initial",
  started: 1_000,
  observations: [],
  terminal: {
    status: "failed",
    ended: 1_200,
    outputStarted: true,
    usage: { input: 200, output: 20, reasoning: 10, cache: { read: 100, write: 20 } },
    window: singleWindow,
  },
}

const fallback: SessionAttemptInfo = {
  ...initial,
  ordinal: 1,
  attemptID: "attempt_fallback",
  model: { providerID: "fallback", id: "second" },
  apiModelID: "second",
  transition: "fallback",
  started: 1_300,
  terminal: {
    status: "completed",
    ended: 1_800,
    outputStarted: true,
    usage: { input: 100, output: 30, reasoning: 10, cache: { read: 100, write: 10 } },
    window: singleWindow,
  },
}

test("reports the latest physical model and proven single-iteration window without summing retry receipts", () => {
  const result = sessionContextUsage([{ ...assistant, attempts: [initial, fallback] }])

  expect(result?.windowInput).toBe(210)
  expect(result?.total).toBe(250)
  expect(result?.billedTotal).toBe(250)
  expect(result?.tokens).toEqual(fallback.terminal?.usage)
  expect(result?.model).toEqual(fallback.model)
  expect(assistant.tokens?.input).toBe(300)

  const metrics = sessionWindowMetrics(result, 1000)
  expect(metrics.percent).toBe(25)
  expect(metrics.remaining).toBe(750)
  expect(metrics.canCompactAt80).toBe(false)
})

test("keeps legacy/unproven window occupancy unknown while preserving recorded billed total", () => {
  const unproven: SessionAttemptInfo = {
    ...fallback,
    terminal: { ...fallback.terminal!, window: undefined },
  }

  const result = sessionContextUsage([{ ...assistant, attempts: [unproven] }])

  expect(result?.billedTotal).toBe(250)
  expect(result?.windowInput).toBeUndefined()
  expect(result?.total).toBeUndefined()
  const metrics = sessionWindowMetrics(result, 1000)
  expect(metrics.percent).toBeNull()
  expect(metrics.remaining).toBeUndefined()
  expect(metrics.canCompactAt80).toBe(false)
})

test("does not treat multi-iteration billed totals above L as overflow or trigger 80% compact", () => {
  const multiInputOnly: SessionAttemptInfo = {
    ...fallback,
    terminal: {
      ...fallback.terminal!,
      usage: { input: 900, output: 300, reasoning: 50, cache: { read: 500, write: 0 } },
      window: {
        scope: "multi-iteration",
        inputMeasured: true,
        outputMeasured: true,
        finalInputTokens: 400,
      },
    },
  }

  const inputOnlyResult = sessionContextUsage([{ ...assistant, attempts: [multiInputOnly] }])
  expect(inputOnlyResult?.billedTotal).toBe(1750)
  expect(inputOnlyResult?.lastEffectiveInput).toBe(400)
  expect(inputOnlyResult?.total).toBeUndefined()
  const inputOnlyMetrics = sessionWindowMetrics(inputOnlyResult, 1000)
  expect(inputOnlyMetrics.percent).toBeNull()
  expect(inputOnlyMetrics.remaining).toBeUndefined()
  expect(inputOnlyMetrics.canCompactAt80).toBe(false)

  const multiComplete: SessionAttemptInfo = {
    ...fallback,
    terminal: {
      ...fallback.terminal!,
      usage: { input: 900, output: 300, reasoning: 50, cache: { read: 500, write: 0 } },
      window: {
        scope: "multi-iteration",
        inputMeasured: true,
        outputMeasured: true,
        finalInputTokens: 760,
        finalOutputTokens: 40,
      },
    },
  }

  const completeResult = sessionContextUsage([{ ...assistant, attempts: [multiComplete] }])
  expect(completeResult?.total).toBe(800)
  const completeMetrics = sessionWindowMetrics(completeResult, 1000)
  expect(completeMetrics.percent).toBe(80)
  expect(completeMetrics.remaining).toBe(200)
  expect(completeMetrics.canCompactAt80).toBe(true)

  const justBelow80 = sessionWindowMetrics(
    sessionContextUsage([
      {
        ...assistant,
        attempts: [
          {
            ...multiComplete,
            terminal: {
              ...multiComplete.terminal!,
              window: { ...multiComplete.terminal!.window!, finalInputTokens: 759, finalOutputTokens: 40 },
            },
          },
        ],
      },
    ]),
    1000,
  )

  // Unrounded 799/1000 = 0.799 < 0.8 even though rounded percent is 80%.
  expect(justBelow80.percent).toBe(80)
  expect(justBelow80.canCompactAt80).toBe(false)
})

test.each([
  { name: "running physical request", attempts: [{ ...fallback, terminal: undefined }] },
  {
    name: "missing physical usage",
    attempts: [{ ...fallback, terminal: { ...fallback.terminal!, usage: undefined } }],
  },
  { name: "empty physical receipts", attempts: [] },
])("keeps $name unknown instead of reusing accumulated Step tokens", ({ attempts }) => {
  const result = sessionContextUsage([{ ...assistant, attempts: [...attempts] }])

  expect(result?.tokens).toBeUndefined()
  expect(result?.total).toBeUndefined()
  expect(result?.billedTotal).toBeUndefined()
})

test("preserves legacy usage as billed-only and ignores a legacy request before it reports usage", () => {
  const messages: SessionMessageInfo[] = [assistant, { ...assistant, id: "msg_running", tokens: undefined }]

  expect(sessionContextUsage(messages)?.billedTotal).toBe(600)
  expect(sessionContextUsage(messages)?.total).toBeUndefined()
  expect(sessionContextUsage(messages)?.message.id).toBe(assistant.id)
  expect(sessionContextUsage([])).toBeUndefined()
})

test("reads nested receipt updates before logical completion and after a new fallback", () => {
  const [state, setState] = createStore<{ messages: SessionMessageAssistant[] }>({
    messages: [{ ...assistant, tokens: undefined, attempts: [{ ...initial, terminal: undefined }] }],
  })

  const current = () => sessionContextUsage(state.messages)

  expect(current()?.total).toBeUndefined()
  setState("messages", 0, "attempts", 0, "terminal", initial.terminal)
  expect(current()?.total).toBe(350)

  setState("messages", 0, "attempts", (attempts) => [...(attempts ?? []), { ...fallback, terminal: undefined }])
  expect(current()?.total).toBeUndefined()
  expect(current()?.model).toEqual(fallback.model)

  setState("messages", 0, "attempts", 1, "terminal", fallback.terminal)
  expect(current()?.total).toBe(250)
  setState("messages", 0, "tokens", assistant.tokens)
  expect(current()?.total).toBe(250)
})

test("rejects stale breakdown when a newer assistant, attempt, or model becomes current", () => {
  const attemptA: SessionAttemptInfo = {
    ...fallback,
    attemptID: "att_a",
    ordinal: 0,
    model: { providerID: "prov", id: "model-a" },
  }

  const reqA: SessionMessageAssistant = {
    ...assistant,
    id: "msg_a",
    attempts: [attemptA],
  }

  const reqBRunning: SessionMessageAssistant = {
    ...assistant,
    id: "msg_b",
    tokens: undefined,
    attempts: [
      {
        ...fallback,
        attemptID: "att_b",
        ordinal: 0,
        model: { providerID: "prov", id: "model-a" },
        terminal: undefined,
      },
    ],
  }

  const breakdownA = {
    assistantMessageID: "msg_a",
    attemptID: "att_a",
    ordinal: 0,
    model: { providerID: "prov", id: "model-a" },
  }

  expect(breakdownMatchesCurrent(sessionContextUsage([reqA]), breakdownA)).toBe(true)
  expect(breakdownMatchesCurrent(sessionContextUsage([reqA, reqBRunning]), breakdownA)).toBe(false)
  expect(
    breakdownMatchesCurrent(
      sessionContextUsage([
        {
          ...reqA,
          attempts: [
            attemptA,
            { ...fallback, attemptID: "att_a_retry", ordinal: 1, model: { providerID: "prov", id: "model-a" } },
          ],
        },
      ]),
      breakdownA,
    ),
  ).toBe(false)
  expect(
    breakdownMatchesCurrent(
      sessionContextUsage([
        {
          ...reqA,
          attempts: [{ ...attemptA, model: { providerID: "prov", id: "model-other" } }],
        },
      ]),
      breakdownA,
    ),
  ).toBe(false)

  // After revert removes the latest assistant message (leaving only earlier user input or empty history),
  // a stale server breakdown must NEVER match or authorize 80% compaction.
  expect(breakdownMatchesCurrent(undefined, breakdownA)).toBe(false)
})

test("collectChildSessionIDs excludes parents and active siblings when viewing a leaf child session", () => {
  const infos = new Map<string, { parentID?: string }>([
    ["ses_root", {}],
    ["ses_worker_a", { parentID: "ses_root" }],
    ["ses_worker_b", { parentID: "ses_root" }],
    ["ses_grandchild", { parentID: "ses_worker_a" }],
  ])

  const data = {
    session: {
      get: (id: string) => infos.get(id),
      family: () => ["ses_root", "ses_worker_a", "ses_worker_b", "ses_grandchild"],
      meta: {
        get: () => ({
          sessions: [
            { sessionID: "ses_root" },
            { sessionID: "ses_worker_a", parentID: "ses_root" },
            { sessionID: "ses_worker_b", parentID: "ses_root" },
          ],
        }),
      },
    },
  }

  // Leaf worker B has no descendants; sibling worker A must NOT be counted as B's child.
  expect([...collectChildSessionIDs(data, "ses_worker_b")]).toEqual([])
  // Worker A sees only its own child (grandchild), never root or sibling B.
  expect([...collectChildSessionIDs(data, "ses_worker_a")]).toEqual(["ses_grandchild"])
  // Root sees all non-root descendants.
  expect([...collectChildSessionIDs(data, "ses_root")].toSorted()).toEqual([
    "ses_grandchild",
    "ses_worker_a",
    "ses_worker_b",
  ])
})

test("ignores copied historical fork receipts until the forked session records its own physical attempt", () => {
  const historicalFromParent: SessionMessageAssistant = {
    ...assistant,
    id: "msg_fork_copied_parent",
    origin: { kind: "historical" },
    attempts: [
      {
        ...fallback,
        attemptID: "att_parent_82pct",
        terminal: {
          ...fallback.terminal!,
          usage: { input: 4000, output: 97, reasoning: 0, cache: { read: 0, write: 0 } },
          window: singleWindow,
        },
      },
    ],
  }

  // Fork has only inherited historical messages -> no proven current-session window, no 80% compact.
  const forkBeforeOwnAttempt = sessionContextUsage([historicalFromParent])
  expect(forkBeforeOwnAttempt).toBeUndefined()
  expect(sessionWindowMetrics(forkBeforeOwnAttempt, 5000).canCompactAt80).toBe(false)

  // Once the fork executes its own physical attempt reaching >= 80%, compact becomes eligible.
  const forkOwnAttempt: SessionMessageAssistant = {
    ...assistant,
    id: "msg_fork_own",
    attempts: [
      {
        ...fallback,
        attemptID: "att_fork_own_82pct",
        terminal: {
          ...fallback.terminal!,
          usage: { input: 4000, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
          window: singleWindow,
        },
      },
    ],
  }

  const forkAfterOwnAttempt = sessionContextUsage([historicalFromParent, forkOwnAttempt])
  expect(forkAfterOwnAttempt?.total).toBe(4100)
  expect(sessionWindowMetrics(forkAfterOwnAttempt, 5000).canCompactAt80).toBe(true)
})
