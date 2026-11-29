import { setTimeout } from "node:timers/promises"

// Runs on the trusted workflow revision. The ordinary pull_request worker owns all candidate execution.
export async function verifyEdit(github, context) {
  const receipt = await requiredReceipt(github, context)
  if (!receipt) return

  // The edit and its worker registration are separate deliveries. The job bounds the wait for a running suite.
  const deadline = Date.now() + 3 * 60_000
  for (;;) {
    const result = await readReceipt(github, receipt)
    if (result === "success") return
    if (result === "missing" && Date.now() >= deadline) {
      throw new Error("No product CI for this target and head. Update the branch or reopen the PR to run full CI.")
    }
    await setTimeout(result === "missing" ? 10_000 : 60_000)
  }
}

export async function requiredReceipt(github, context) {
  const pr = context.payload.pull_request
  const changes = Object.keys(context.payload.changes ?? {})
  const key = `PR #${pr.number} ${pr.base.ref}@${pr.base.sha}`
  const source = { ...context.repo, event: "pull_request", head_sha: pr.head.sha }
  const target = { source, number: pr.number, headRepo: pr.head.repo.id, base: pr.base.sha }
  const simple = changes.length > 0 && changes.every((key) => key === "title" || key === "body")
  if (!simple || pr.head.ref === "release-candidate") {
    const kind = changes.includes("base") ? "Retarget" : "Edit"
    return { ...target, title: `${kind} ${key} ${pr.updated_at}`, after: pr.updated_at, exact: true }
  }

  // A subsequent text edit cannot turn a failed retarget green. Reopening starts fresh native full CI.
  const timeline = await github.graphql(
    `query($owner:String!, $repo:String!, $number:Int!) {
       repository(owner:$owner, name:$repo) { pullRequest(number:$number) {
         timelineItems(last:1, itemTypes:[BASE_REF_CHANGED_EVENT, REOPENED_EVENT]) {
           nodes { __typename ... on BaseRefChangedEvent { createdAt currentRefName } }
         }
       } }
     }`,
    { ...context.repo, number: pr.number },
  )
  const events = timeline.repository.pullRequest.timelineItems.nodes
  if (!events.length || events[0]?.__typename === "ReopenedEvent") return null
  if (events[0]?.__typename !== "BaseRefChangedEvent") throw new Error("Unknown PR base history")

  if (events[0].currentRefName !== pr.base.ref) throw new Error("The PR target changed after this edit")
  const after = events[0].createdAt
  const primary = await github.rest.actions.listWorkflowRuns({ ...source, workflow_id: "ci.yml", per_page: 1 })
  const run = primary.data.workflow_runs[0]
  if (run && run.created_at > after && (await testedMerge(github, target, run, "ci-scope.yml"))) return null
  return { ...target, title: `Retarget ${key} `, after, exact: false }
}

export async function readReceipt(github, receipt) {
  const actions = github.rest.actions
  const runs = await github.paginate(actions.listWorkflowRuns, {
    ...receipt.source,
    workflow_id: "pr-edit-ci.yml",
    created: `>=${receipt.after}`,
    per_page: 100,
  })
  // Even if responses span pages, a newer failed attempt must win over an older green one.
  const run = runs
    .filter(
      (item) =>
        item.created_at >= receipt.after &&
        item.head_repository?.id === receipt.headRepo &&
        item.head_sha === receipt.source.head_sha &&
        (receipt.exact ? item.display_title === receipt.title : item.display_title.startsWith(receipt.title)),
    )
    .sort((a, b) => b.id - a.id)[0]
  if (!run) return "missing"
  if (run.status !== "completed") return "pending"
  if (run.conclusion !== "success") throw new Error(`Product validation ${run.id}: ${run.conclusion}`)
  if (!(await testedMerge(github, receipt, run, "ci.yml")))
    throw new Error(`Unexpected merge preview in product validation ${run.id}`)
  const jobs = await github.paginate(actions.listJobsForWorkflowRunAttempt, {
    owner: receipt.source.owner,
    repo: receipt.source.repo,
    run_id: run.id,
    attempt_number: run.run_attempt,
    per_page: 100,
  })
  const passed = new Set(jobs.filter((job) => job.conclusion === "success").map((job) => job.name))
  for (const name of [
    "typecheck",
    "unit (linux)",
    "unit (windows)",
    "e2e (linux)",
    "e2e (windows)",
    "Lint, Test, and Typecheck",
  ]) {
    if (!passed.has(`full / ${name}`)) throw new Error(`Missing full / ${name} in product validation ${run.id}`)
  }
  return "success"
}

// A display title locates a run; GitHub's local reusable-workflow ref and the merge parents establish what it tested.
async function testedMerge(github, target, run, workflow) {
  if (run.head_sha !== target.source.head_sha || run.head_repository?.id !== target.headRepo) return false
  const { owner, repo } = target.source
  const ref = run.referenced_workflows?.find(
    (item) =>
      item.ref === `refs/pull/${target.number}/merge` &&
      item.path.startsWith(`${owner}/${repo}/.github/workflows/${workflow}@`),
  )
  if (!ref?.sha) return false
  const merge = await github.rest.git.getCommit({ owner, repo, commit_sha: ref.sha })
  const parents = merge.data.parents
  return parents.length === 2 && parents[0].sha === target.base && parents[1].sha === target.source.head_sha
}
