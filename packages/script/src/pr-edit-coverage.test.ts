import { expect, mock, test } from "bun:test"
import { readReceipt, requiredReceipt, verifyEdit } from "./pr-edit-coverage.mjs"

const repo = { owner: "org", repo: "project" }
const pr = {
  number: 179,
  base: { ref: "main", sha: "base" },
  head: { ref: "topic", sha: "head", repo: { id: 42 } },
  updated_at: "2026-11-29T12:20:56Z",
}
const key = "PR #179 main@base"
const title = `Retarget ${key} ${pr.updated_at}`
const full = [
  "typecheck",
  "unit (linux)",
  "unit (windows)",
  "e2e (linux)",
  "e2e (windows)",
  "Lint, Test, and Typecheck",
]
const ref = (workflow: string) => ({
  path: `org/project/.github/workflows/${workflow}@preview`,
  ref: "refs/pull/179/merge",
  sha: "preview",
})
const success = {
  id: 17,
  run_attempt: 2,
  display_title: title,
  created_at: pr.updated_at,
  status: "completed",
  conclusion: "success",
  head_sha: "head",
  head_repository: { id: 42 },
  referenced_workflows: [ref("ci.yml")],
}
const primary = {
  ...success,
  display_title: key,
  created_at: "2026-11-29T13:00:00Z",
  referenced_workflows: [ref("ci-scope.yml")],
}
const changed = { __typename: "BaseRefChangedEvent", createdAt: pr.updated_at, currentRefName: "main" }
const payload = (changes: object, head = pr.head) => ({ repo, payload: { changes, pull_request: { ...pr, head } } })

// Only GitHub's read APIs are replaced; the selector, provenance check and job verdict are production code.
function github(
  input: {
    events?: ({ __typename: string; createdAt?: string; currentRefName?: string } | null)[]
    runs?: (typeof success)[]
    primary?: (typeof success)[]
    parents?: string[]
    jobs?: { name: string; conclusion: string }[]
  } = {},
) {
  const actions = {
    listWorkflowRuns: mock(async () => ({ data: { workflow_runs: input.primary ?? [] } })),
    listJobsForWorkflowRunAttempt: mock(),
  }
  return {
    rest: {
      actions,
      git: {
        getCommit: mock(async () => ({
          data: { parents: (input.parents ?? ["base", "head"]).map((sha) => ({ sha })) },
        })),
      },
    },
    graphql: mock(async () => ({ repository: { pullRequest: { timelineItems: { nodes: input.events ?? [] } } } })),
    paginate: mock(async (endpoint: unknown, _parameters: unknown) => {
      if (endpoint === actions.listWorkflowRuns) return input.runs ?? []
      if (endpoint === actions.listJobsForWorkflowRunAttempt)
        return input.jobs ?? full.map((name) => ({ name: `full / ${name}`, conclusion: "success" }))
      throw new Error("Unexpected GitHub endpoint")
    }),
  }
}

test("ordinary text edits leave native checks alone, including after a full reopen", async () => {
  for (const events of [[], [{ __typename: "ReopenedEvent" }]]) {
    const api = github({ events })
    await verifyEdit(api, payload({ title: {}, body: {} }))
    expect(api.rest.actions.listWorkflowRuns).not.toHaveBeenCalled()
    expect(api.paginate).not.toHaveBeenCalled()
  }
  await expect(requiredReceipt(github({ events: [null] }), payload({ body: {} }))).rejects.toThrow(
    "Unknown PR base history",
  )
})

test("a base change, release edit or unknown change requires this event's full worker", async () => {
  for (const [event, kind] of [
    [payload({ base: {}, title: {} }), "Retarget"],
    [payload({ body: {} }, { ...pr.head, ref: "release-candidate" }), "Edit"],
    [payload({ body: {}, other: {} }), "Edit"],
    [payload({}), "Edit"],
  ] as const) {
    const api = github()
    expect(await requiredReceipt(api, event)).toMatchObject({
      source: { ...repo, head_sha: "head", event: "pull_request" },
      headRepo: 42,
      base: "base",
      exact: true,
      after: pr.updated_at,
      title: `${kind} ${key} ${pr.updated_at}`,
    })
    expect(api.graphql).not.toHaveBeenCalled()
  }
})

test("editing text after a retarget accepts native checks only for a newer run on this tested merge", async () => {
  const event = payload({ body: {} })
  const api = github({ events: [changed], primary: [primary] })
  expect(await requiredReceipt(api, event)).toBeNull()
  expect(api.rest.git.getCommit).toHaveBeenCalledWith({ ...repo, commit_sha: "preview" })
  for (const input of [
    { primary: [] },
    { primary: [{ ...primary, created_at: pr.updated_at }] },
    { primary: [{ ...primary, referenced_workflows: [{ ...ref("ci-scope.yml"), ref: "refs/pull/180/merge" }] }] },
    { primary: [{ ...primary, head_sha: "previous" }] },
    { primary: [{ ...primary, head_repository: { id: 23 } }] },
    { primary: [primary], parents: ["other", "head"] },
    { primary: [{ ...primary, referenced_workflows: [] }] },
  ]) {
    expect(await requiredReceipt(github({ events: [changed], ...input }), event)).toMatchObject({
      exact: false,
      title: `Retarget ${key} `,
      after: changed.createdAt,
    })
  }
})

test("a matching run binds both merge parents, all six job names and the same run attempt", async () => {
  const api = github({ runs: [success] })
  await verifyEdit(api, payload({ base: {} }))
  expect(api.paginate).toHaveBeenCalledWith(api.rest.actions.listJobsForWorkflowRunAttempt, {
    ...repo,
    run_id: 17,
    attempt_number: 2,
    per_page: 100,
  })
  const receipt = await requiredReceipt(api, payload({ base: {} }))
  for (const input of [
    { parents: ["other", "head"] },
    { parents: ["base", "previous"] },
    { parents: ["base", "head", "extra"] },
    { runs: [{ ...success, referenced_workflows: [ref("ci-scope.yml")] }] },
    { runs: [{ ...success, referenced_workflows: [{ ...ref("ci.yml"), ref: "refs/pull/180/merge" }] }] },
  ])
    await expect(readReceipt(github({ runs: [success], ...input }), receipt)).rejects.toThrow(
      "Unexpected merge preview",
    )
  for (const missing of full) {
    const jobs = full.map((name) => ({ name: `full / ${name}`, conclusion: missing === name ? "skipped" : "success" }))
    await expect(readReceipt(github({ runs: [success], jobs }), receipt)).rejects.toThrow(`Missing full / ${missing}`)
  }
})

test("unregistered, pending, superseded and unsuccessful workers are never accepted as successful", async () => {
  const receipt = await requiredReceipt(github({ events: [changed] }), payload({ body: {} }))
  const stale = { ...success, id: 3 }
  for (const runs of [
    [],
    [{ ...success, display_title: "Retarget PR #179 dev@base ..." }],
    [{ ...success, head_sha: "previous" }],
    [{ ...success, head_repository: { id: 7 } }],
  ]) {
    expect(await readReceipt(github({ runs }), receipt)).toBe("missing")
  }
  expect(await readReceipt(github({ runs: [stale, { ...success, status: "in_progress" }] }), receipt)).toBe("pending")
  for (const conclusion of ["failure", "cancelled", "skipped"]) {
    await expect(readReceipt(github({ runs: [stale, { ...success, conclusion }] }), receipt)).rejects.toThrow(
      `17: ${conclusion}`,
    )
  }
  expect(await readReceipt(github({ runs: [success] }), receipt)).toBe("success")
  const direct = await requiredReceipt(github(), payload({ base: {} }))
  expect(
    await readReceipt(github({ runs: [{ ...success, display_title: `Retarget ${key} yesterday` }] }), direct),
  ).toBe("missing")
})
