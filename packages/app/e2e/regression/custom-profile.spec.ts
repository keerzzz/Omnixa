import { expect, test, type Response } from "@playwright/test"
import type { SessionMessageInfo } from "@omnixa/client/promise"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import type { CustomProfileApplyPayload } from "@omnixa/protocol/groups/custom-profile"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { Composition } from "@omnixa/schema/composition"
import { Agent } from "@omnixa/schema/agent"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { Schema } from "effect"
import {
  expectPath,
  holdRoute,
  pageMessagesFrom,
  project,
  provider,
  SERVER,
  session,
  sessionHref,
  sessionKey,
} from "../utils/app"
import { CustomCompositionFixture } from "../utils/custom-composition"
import { CustomProfileFixture } from "../utils/custom-profile"
import { selectGlobalMode } from "../utils/home-mode"
import { MockNotFound } from "../utils/mock-api"
import { mockWorkspace, openSession } from "../utils/workspace"
import { openSidePanel } from "../utils/side-panel"
import { installSseTransport } from "../utils/sse-transport"
import { SkillAssets } from "../utils/skill-asset"
import { buildFirstPromptPayload, customBuildPrompt, initialComposeDraft } from "../../src/home/custom/draft"

test.describe.configure({ mode: "parallel" })
test.use({ serviceWorkers: "block" })

test("F6 Custom Profile proposal follows the same Session into its new Location", async ({ page }) => {
  const directory = "/profile-proposal/origin"
  const destination = "/profile-proposal/destination"
  const sessionID = "ses_profile_proposal_move"
  const profile = CustomProfileFixture.info("build", { name: "Moved setup" })
  const proposal = CustomProfileFixture.proposal(profile, [], true)
  const reads: string[] = []
  const workspace = await openSession(page, {
    name: "Profile proposal move",
    directory,
    project: { id: "proj_profile_proposal_move" },
    worktrees: [{ projectID: "proj_profile_proposal_move", directory: destination, name: "destination" }],
    sessions: [{ id: sessionID, title: "Movable Profile proposal", mode: "coding" }],
    pageMessages: pageMessagesFrom({ [sessionID]: CustomProfileFixture.history(proposal, "move") }),
    onProfileProposal(input) {
      reads.push(input.directory)
      return { status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(proposal) }
    },
  })
  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  await expect(panel.getByText(directory, { exact: true })).toBeVisible()
  await panel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect.poll(() => reads).toEqual([directory])
  Object.assign(workspace.session, { directory: destination, location: { directory: destination } })
  await workspace.push([
    {
      id: "evt_profile_proposal_move",
      type: "session.moved",
      created: 1700000000100,
      durable: { aggregateID: sessionID, seq: 1, version: 1 },
      data: { sessionID, location: { directory: destination }, projectID: workspace.projectID },
    },
  ])
  await expect(panel.getByText(destination, { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Refresh dependencies", exact: true })).toBeEnabled()
  await panel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect.poll(() => reads).toEqual([directory, destination])
  await expect(panel.getByText(directory, { exact: true })).toHaveCount(0)
})

test("F6 a second dependency CAS failure preserves the first dependency lost-reply recovery across reopen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/profile-proposal/partial-save"
  const sessionID = "ses_profile_partial_dependencies"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const stable = {
    ...SkillAssets.info("a", SkillAssets.body("Stable").content, target),
    ...SkillAssets.body("Stable"),
    relativePath: "Stable.md",
  }
  const conflict = {
    ...SkillAssets.info("b", "An external writer changed these instructions", target),
    ...SkillAssets.body("Conflicting"),
    content: "An external writer changed these instructions",
    relativePath: "Conflicting.md",
  }
  const dependencies = ["Stable", "Conflicting"].map((name) =>
    Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
      kind: "skill",
      scope: "project",
      consumer: "orchestrator",
      candidate: { ...SkillAssets.body(name), triggers: [], tags: [], relativePath: name + ".md" },
      source: { messageID: "msg_skill_profile_" + name + "_assistant", id: "call_skill_profile_" + name },
    }),
  )
  const proposal = CustomProfileFixture.proposal(
    CustomProfileFixture.info("build", { name: "Partially saved setup" }),
    dependencies,
    true,
  )
  const partial = Schema.decodeUnknownSync(CustomProfileProposal.Json)({
    ...Schema.encodeSync(CustomProfileProposal.Output)(proposal),
    pendingDependencies: [{ dependency: dependencies[1], reason: "readback_mismatch" }],
  })
  const state = { stable: false }
  const profileWrites: unknown[] = []
  const api = await SkillAssets.mock(page, {
    inspect(input) {
      const request = Schema.decodeUnknownSync(
        Schema.Struct({ candidate: Schema.Struct({ relativePath: Schema.String }) }),
      )(input.body)
      return { status: 200, json: { ...SkillAssets.facts(request.candidate.relativePath), target } }
    },
    apply(input) {
      const request = input.body
      const name = Schema.decodeUnknownSync(
        Schema.Struct({ candidate: Schema.Struct({ relativePath: Schema.String }) }),
      )(request).candidate.relativePath
      if (name === stable.relativePath) {
        state.stable = true
        return { status: 200, json: stable, disconnect: true }
      }
      return {
        status: 409,
        json: new ConflictError({ resource: conflict.relativePath, message: "Second dependency changed before CAS" }),
      }
    },
    catalog: () => ({ assets: [...(state.stable ? [stable] : []), conflict], invalid: [], target }),
    content: (url) => ({ status: 200, json: url.searchParams.get("path") === stable.relativePath ? stable : conflict }),
  })
  await openSession(page, {
    name: "PartialProfileDependencies",
    directory,
    sessions: [{ id: sessionID, title: "Partial dependency recovery", mode: "coding" }],
    pageMessages: pageMessagesFrom({
      [sessionID]: [
        ...SkillAssets.history("profile_Stable", SkillAssets.body("Stable"), {
          ...SkillAssets.facts(stable.relativePath),
          target,
        }),
        ...SkillAssets.history("profile_Conflicting", SkillAssets.body("Conflicting"), {
          ...SkillAssets.facts(conflict.relativePath),
          target,
        }),
        ...CustomProfileFixture.history(proposal, "partial"),
      ],
    }),
    onProfileProposal: () => ({
      status: 200,
      body: Schema.encodeSync(CustomProfileProposal.Json)(state.stable ? partial : proposal),
    }),
    onProfileApply(input) {
      profileWrites.push(input)
      return { status: 503, body: { message: "A pending setup cannot be saved" } }
    },
  })
  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  await panel
    .getByText("skill: Stable — Stable.md", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Review dependency candidate", exact: true })
    .click()
  const skills = page.locator('[data-component="skill-proposals-panel"]')
  await skills.getByRole("button", { name: "Review save", exact: true }).click()
  await skills.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect(skills.locator('[data-component="skill-save-result"]')).toBeVisible()
  expect(api.calls).toHaveLength(1)
  const stableRead = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === "GET" &&
      url.pathname === "/skill-asset/content" &&
      url.searchParams.get("path") === stable.relativePath &&
      url.searchParams.get("directory") === directory &&
      url.searchParams.get("scope") === target.scope
    )
  })
  await page.reload()
  await openSidePanel(page, "Skill proposals")
  await skills
    .getByRole("navigation", { name: "Proposed skills", exact: true })
    .getByRole("button", { name: "Stable", exact: true })
    .click()
  await expect(skills.locator('[data-component="skill-save-result"]')).toBeVisible()
  const stableResponse = await stableRead
  expect(stableResponse.status()).toBe(200)
  expect(await stableResponse.json()).toEqual(stable)
  expect(api.calls).toHaveLength(1)
  await openSidePanel(page, "Custom Profile proposals")
  await panel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect(panel.getByText("This dependency is not saved yet.", { exact: true })).toHaveCount(0)
  await panel
    .getByText("skill: Conflicting — Conflicting.md", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Review dependency candidate", exact: true })
    .click()
  await skills.getByRole("button", { name: "Review save", exact: true }).click()
  const conflictRead = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === "GET" &&
      url.pathname === "/skill-asset/content" &&
      url.searchParams.get("path") === conflict.relativePath &&
      url.searchParams.get("directory") === directory &&
      url.searchParams.get("scope") === target.scope
    )
  })
  await skills.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect(skills.getByRole("group", { name: "Confirm skill replacement", exact: true })).toContainText(
    conflict.content,
  )
  const conflictResponse = await conflictRead
  expect(conflictResponse.status()).toBe(200)
  expect(await conflictResponse.json()).toEqual(conflict)
  expect(api.calls).toHaveLength(2)
  const storageKey = sessionKey(directory, sessionID, "extension.skill-proposals.responses")
  const decode = Schema.decodeUnknownSync(
    Schema.fromJsonString(
      Schema.Struct({
        writes: Schema.Record(Schema.String, Schema.Unknown),
        profiles: Schema.Record(Schema.String, Schema.Unknown),
      }),
    ),
  )
  const intents = decode(await page.evaluate((key) => localStorage.getItem(key), storageKey))
  expect(
    Object.entries(intents.writes).map(([key, intent]) => ({ source: key.slice(key.lastIndexOf("\n") + 1), intent })),
  ).toEqual([
    {
      source: "msg_skill_profile_Stable_assistant:call_skill_profile_Stable",
      intent: {
        proposal: {
          kind: "ready",
          assetKind: "skill",
          candidate: { ...SkillAssets.body("Stable"), triggers: [], tags: [], relativePath: stable.relativePath },
          facts: SkillAssets.facts(stable.relativePath),
          target,
        },
        directory,
        serverID: SERVER,
        sessionID,
        overwrite: false,
        revision: stable.revision,
      },
    },
  ])
  expect(intents.profiles).toEqual({})
  await page.reload()
  await openSidePanel(page, "Skill proposals")
  await skills
    .getByRole("navigation", { name: "Proposed skills", exact: true })
    .getByRole("button", { name: "Stable", exact: true })
    .click()
  await expect(skills.locator('[data-component="skill-save-result"]')).toBeVisible()
  await skills
    .getByRole("navigation", { name: "Proposed skills", exact: true })
    .getByRole("button", { name: "Conflicting", exact: true })
    .click()
  await expect(skills.getByRole("button", { name: "Review save", exact: true })).toBeEnabled()
  await expect(skills.getByRole("button", { name: "Retry reading saved asset", exact: true })).toHaveCount(0)
  await expect(skills.locator('[data-component="skill-save-result"]')).toHaveCount(0)
  expect(api.reads.filter((url) => url.searchParams.get("path") === conflict.relativePath)).toHaveLength(1)
  const restored = decode(await page.evaluate((key) => localStorage.getItem(key), storageKey))
  expect(restored.writes).toEqual(intents.writes)
  expect(restored.profiles).toEqual({})
  await openSidePanel(page, "Custom Profile proposals")
  await panel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect(
    panel.getByText("skill: Stable — Stable.md", { exact: true }).locator("..").getByRole("status"),
  ).toHaveCount(0)
  await expect(
    panel.getByText("skill: Conflicting — Conflicting.md", { exact: true }).locator("..").getByRole("status"),
  ).toHaveText("The saved dependency does not match its reviewed declaration.")
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toHaveCount(0)
  expect(api.calls).toHaveLength(2)
  expect(profileWrites).toEqual([])
})

test("F6 Custom Profile proposal saves its exact dependency, survives reopen, then previews and adopts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/proposal-closure"
  const sessionID = "ses_profile_proposal_closure"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const skill = { ...SkillAssets.info("a", undefined, target), name: "Review" }
  const dependency = Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
    kind: "skill",
    scope: "project",
    consumer: "orchestrator",
    candidate: { ...SkillAssets.body("Review"), triggers: [], tags: [], relativePath: skill.relativePath },
    source: { messageID: "msg_skill_profile_dependency_assistant", id: "call_skill_profile_dependency" },
  })
  const saved = CustomProfileFixture.info("build", {
    name: "Release setup",
    relativePath: "release-setup.yaml",
    profile: {
      bindings: {
        orchestrator: new Composition.Binding({
          prompts: [],
          commands: [],
          skills: [
            Schema.decodeUnknownSync(Composition.SkillRef)({
              kind: "skill",
              relativePath: skill.relativePath,
              revision: skill.revision,
              target,
            }),
          ],
        }),
      },
    },
  })
  const pending = CustomProfileFixture.proposal(saved, [dependency], true)
  const ready = CustomProfileFixture.proposal(saved, [dependency])
  const profiles: CustomProfile.Info[] = []
  const starts: Composition.StartInput[] = []
  const writes: (typeof CustomProfileApplyPayload.Type)[] = []
  const refreshes: { messageID: string; id: string; sessionID: string }[] = []
  const assets = await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: skill }),
  })
  await openSession(page, {
    name: "ProfileProposalClosure",
    directory,
    sessions: [{ id: sessionID, title: "Profile proposal source", mode: "coding" }],
    profiles,
    pageMessages: pageMessagesFrom({
      [sessionID]: [
        ...SkillAssets.history("profile_dependency", SkillAssets.body("Review"), { ...SkillAssets.facts(), target }),
        ...CustomProfileFixture.history(pending),
      ],
    }),
    onProfileProposal(input) {
      refreshes.push(input)
      expect(input.directory).toBe(directory)
      return {
        status: 200,
        body: Schema.encodeSync(CustomProfileProposal.Json)(assets.calls.length === 1 ? ready : pending),
      }
    },
    onProfileApply(input) {
      writes.push(input.body)
      profiles.push(saved)
      return { ...CustomProfileFixture.infoAnswer(saved), disconnect: true }
    },
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(CustomProfileFixture.plan(saved)),
    onCompositionStart(input) {
      starts.push(input.body)
      return CustomProfileFixture.startAnswer(input.body, directory, CustomProfileFixture.plan(saved), saved)
    },
  })
  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  await expect(panel.getByText("This dependency is not saved yet.", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toHaveCount(0)
  await panel.getByRole("button", { name: "Review dependency candidate", exact: true }).click()
  const skillPanel = page.locator('[data-component="skill-proposals-panel"]')
  await expect(skillPanel).toContainText("Review")
  await skillPanel.getByRole("button", { name: "Review save", exact: true }).click()
  await skillPanel.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect(skillPanel.locator('[data-component="skill-save-result"]')).toContainText(
    "Saved. This version is not yet visible in the current session.",
  )
  expect(assets.calls).toHaveLength(1)
  expect(writes).toEqual([])
  expect(profiles).toEqual([])
  expect(refreshes).toEqual([])
  const dependencyRead = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === "GET" &&
      url.pathname === "/skill-asset/content" &&
      url.searchParams.get("path") === skill.relativePath &&
      url.searchParams.get("directory") === directory &&
      url.searchParams.get("scope") === target.scope
    )
  })
  await page.reload()
  await openSidePanel(page, "Skill proposals")
  await expect(skillPanel.locator('[data-component="skill-save-result"]')).toBeVisible()
  const dependencyResponse = await dependencyRead
  expect(dependencyResponse.status()).toBe(200)
  expect(await dependencyResponse.json()).toEqual(skill)
  expect(assets.calls).toHaveLength(1)
  await openSidePanel(page, "Custom Profile proposals")
  await expect(panel.getByText("This dependency is not saved yet.", { exact: true })).toBeVisible()
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toHaveCount(0)
  await panel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toBeEnabled()
  await panel.getByText("Complete Profile declaration", { exact: true }).click()
  await expect(panel.locator("details pre")).toHaveText(
    JSON.stringify(Schema.encodeSync(Schema.toCodecJson(CustomProfile.Profile))(saved.profile), null, 2),
  )
  expect(refreshes).toHaveLength(1)
  expect(writes).toEqual([])
  expect(profiles).toEqual([])
  await panel.getByRole("button", { name: "Review save", exact: true }).click()
  const confirmation = panel.getByRole("group", { name: "Confirm Custom Profile save", exact: true })
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click()
  expect(writes).toEqual([])
  await panel.getByRole("button", { name: "Review save", exact: true }).click()
  const readback = await holdRoute(
    page,
    (url) =>
      url.origin === SERVER &&
      url.pathname === "/custom-profile/content" &&
      url.searchParams.get("directory") === directory &&
      url.searchParams.get("path") === saved.relativePath,
    { method: "GET" },
  )
  const lostReply = page.waitForEvent("requestfailed", (request) => {
    const url = new URL(request.url())
    return request.method() === "POST" && url.origin === SERVER && url.pathname === "/custom-profile/apply"
  })
  const profileRead = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === "GET" &&
      url.origin === SERVER &&
      url.pathname === "/custom-profile/content" &&
      url.searchParams.get("directory") === directory &&
      url.searchParams.get("path") === saved.relativePath
    )
  })
  try {
    await confirmation.getByRole("button", { name: "Save Custom Profile", exact: true }).click()
    expect((await lostReply).failure()?.errorText).toBeTruthy()
    await readback.arrived
    expect(writes).toHaveLength(1)
    expect(profiles).toEqual([saved])
    await expect(panel.locator('[data-component="profile-save-result"]')).toHaveCount(0)
    await expect(panel.getByRole("button", { name: "Open in Compose", exact: true })).toHaveCount(0)
    await page.reload()
  } finally {
    readback.release()
  }
  await openSidePanel(page, "Custom Profile proposals")
  const profileResponse = await profileRead
  expect(profileResponse.status()).toBe(200)
  expect(await profileResponse.json()).toEqual(Schema.encodeSync(Schema.toCodecJson(CustomProfile.Info))(saved))
  await expect(panel).toContainText("Saved and read back at release-setup.yaml.")
  expect(writes).toHaveLength(1)
  expect(writes[0]?.candidate.profile).toEqual(saved.profile)
  expect(
    refreshes.every(
      (input) =>
        input.sessionID === sessionID &&
        input.messageID === "msg_profile_release_assistant" &&
        input.id === "call_profile_release",
    ),
  ).toBe(true)
  await expect(panel.getByRole("button", { name: "Open in Compose", exact: true })).toBeEnabled()
  expect(writes).toHaveLength(1)
  await panel.getByRole("button", { name: "Open in Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue(saved.relativePath)
  expect(starts).toEqual([])
  await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toBeEnabled()
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect.poll(() => starts.length).toBe(1)
  expect(starts[0]).toMatchObject({
    composition: { source: "profile", profilePath: saved.relativePath, profileRevision: saved.revision },
  })
})

test("MA03 selects an asset root and executor, saves their references, and reads the adopted versions in Chinese", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  const directory = "/custom/agent-adoption"

  const rootAsset = {
    kind: "agent" as const,
    name: "custom-root",
    description: "User root",
    relativePath: "custom-root.md",
    revision: "a".repeat(64),
    config: "mode: all\n",
    source: "User root\n",
    handoffs: [],
    mode: "all" as const,
    hidden: false,
    disabled: false,
  }

  const workerAsset = {
    ...rootAsset,
    name: "custom-worker",
    description: "User executor",
    relativePath: "custom-worker.md",
    revision: "d".repeat(64),
    config: "mode: subagent\n",
    source: "User executor\n",
    mode: "subagent" as const,
  }

  const inventory = [rootAsset, workerAsset]

  const root = new Composition.AssetRoot({
    source: "asset",
    kind: "agent",
    id: Agent.ID.make(rootAsset.name),
    relativePath: rootAsset.relativePath,
    revision: Composition.Revision.make(rootAsset.revision),
  })

  const executor = new Composition.AgentRef({
    kind: "agent",
    relativePath: workerAsset.relativePath,
    revision: Composition.Revision.make(workerAsset.revision),
  })

  const rootInfo = Agent.Info.make({
    ...Agent.Info.empty(root.id),
    originKind: "user",
    originRelativePath: root.relativePath,
    originRevision: root.revision,
  })

  const workerInfo = Agent.Info.make({
    ...Agent.Info.empty(Agent.ID.make(workerAsset.name)),
    mode: "subagent",
    originKind: "user",
    originRelativePath: executor.relativePath,
    originRevision: executor.revision,
  })

  const plan = new Composition.Plan({
    ...CustomCompositionFixture.plan("build"),
    input: new Composition.TemporaryInput({
      source: "temporary",
      root,
      agents: [executor],
      bindings: {},
      presentation: "native",
      requestedCapabilities: [],
    }),
    orchestrator: rootInfo,
    agents: [
      new Composition.AgentInfo({
        id: workerInfo.id,
        name: workerInfo.name,
        description: workerAsset.description,
        relativePath: executor.relativePath,
        revision: executor.revision,
      }),
    ],
  })

  const nextRoot = new Composition.AssetRoot({
    ...root,
    revision: Composition.Revision.make("e".repeat(64)),
  })

  const nextRootInfo = Agent.Info.make({
    ...rootInfo,
    originRevision: nextRoot.revision,
  })

  const nextPlan = new Composition.Plan({
    ...plan,
    digest: Composition.Digest.make("f".repeat(64)),
    input: new Composition.TemporaryInput({
      source: "temporary",
      root: nextRoot,
      agents: [executor],
      bindings: {},
      presentation: "native",
      requestedCapabilities: [],
    }),
    orchestrator: nextRootInfo,
  })

  const writes: (typeof CustomProfileApplyPayload.Type)[] = []
  const starts: Composition.StartInput[] = []
  const plans: Composition.CompositionInput[] = []
  const profiles: CustomProfile.Info[] = []
  await mockWorkspace(page, {
    name: "Custom Agent Adoption",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    seed: { tabs: [], locale: "zh" },
    agentAssets: () => inventory,
    profiles,
    onCompositionPlan(input) {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(
        input.body.source === "temporary" && input.body.root?.revision === nextRoot.revision ? nextPlan : plan,
      )
    },
    onProfileApply(input) {
      writes.push(input.body)

      const saved = new CustomProfile.Info({
        ...CustomProfileFixture.info(),
        name: input.body.candidate.name,
        description: input.body.candidate.description,
        relativePath: input.body.candidate.relativePath,
        profile: input.body.candidate.profile,
      })

      profiles.push(saved)

      return CustomProfileFixture.infoAnswer(saved)
    },
    onCompositionStart(input) {
      starts.push(input.body)
      const selected = input.body.expectedPlanDigest === nextPlan.digest ? nextPlan : plan

      const response = Schema.decodeUnknownSync(Schema.toCodecJson(Composition.StartResponse))(
        CustomCompositionFixture.startAnswer(input.body, directory, selected).body,
      )

      if (response.snapshot.version !== 2) throw new Error("Expected an adopted V2 snapshot")

      return {
        status: 200,
        body: Schema.encodeSync(Schema.toCodecJson(Composition.StartResponse))(
          new Composition.StartResponse({
            ...response,
            snapshot: new Composition.SnapshotV2({
              ...response.snapshot,
              data: {
                ...response.snapshot.data,
                agents: selected.agents ?? [],
                executors: [
                  new Composition.SnapshotExecutorData({
                    id: workerInfo.id,
                    relativePath: executor.relativePath,
                    revision: executor.revision,
                    info: workerInfo,
                  }),
                ],
              },
            }),
          }),
        ),
      }
    },
  })
  await page.goto("/")
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-Hans")

  const customMode = page
    .getByRole("navigation", { name: "模式", exact: true })
    .getByRole("button", { name: "自定义", exact: true })

  await customMode.click()
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Custom Agent Adoption" }).click()
  await page.getByRole("tab", { name: "组合工作页", exact: true }).click()
  const composition = page.getByRole("region", { name: "自定义组合", exact: true })
  const definitions = composition.getByRole("region", { name: "智能体定义", exact: true })
  await definitions
    .locator("li")
    .filter({ hasText: rootAsset.name })
    .getByRole("button", { name: "设为根智能体", exact: true })
    .click()
  await definitions
    .locator("li")
    .filter({ hasText: workerAsset.name })
    .getByRole("button", { name: "添加执行成员", exact: true })
    .click()
  await composition.getByRole("button", { name: "预览组合", exact: true }).click()
  await expect(composition.getByRole("button", { name: "创建会话", exact: true })).toBeEnabled()
  expect(plans).toEqual([plan.input])
  const profile = page.getByRole("region", { name: "自定义配置方案", exact: true })
  await profile.getByRole("textbox", { name: "配置方案名称", exact: true }).fill("Saved Custom Agents")
  await profile.getByRole("textbox", { name: "配置方案路径", exact: true }).fill("custom-agents.yaml")
  await profile.getByRole("button", { name: "保存配置方案", exact: true }).click()
  await expect(profile.getByText("已保存的配置方案已就绪。", { exact: true })).toBeVisible()
  expect(writes).toHaveLength(1)
  expect(writes[0].candidate.profile).toMatchObject({ root, agents: [executor] })
  await page.screenshot({ path: testInfo.outputPath("custom-chinese-wide.png") })
  await composition.getByRole("button", { name: "预览组合", exact: true }).click()
  await composition.getByRole("button", { name: "创建会话", exact: true }).click()
  await expect.poll(() => starts.length).toBe(1)
  const id = starts[0].sessionID

  if (!id) throw new Error("Expected the reserved Session ID")
  await expectPath(page, sessionHref(id))
  await page.locator('summary[aria-label="已采用的组合"]').click()
  const adopted = page.getByRole("region", { name: "已采用的组合", exact: true })
  await expect(adopted.getByText(root.revision, { exact: true })).toBeVisible()
  await expect(
    adopted.getByRole("region", { name: "已采用的智能体", exact: true }).getByText(workerAsset.name, { exact: true }),
  ).toBeVisible()
  await expect(adopted.getByText(executor.revision, { exact: true })).toBeVisible()
  inventory.splice(0, 1, { ...rootAsset, revision: nextRoot.revision })
  await adopted.getByRole("button", { name: "重新加载组合", exact: true }).click()
  await expect(adopted.getByText(root.revision, { exact: true })).toBeVisible()
  await expect(adopted.getByText(nextRoot.revision, { exact: true })).toHaveCount(0)
  expect(starts[0]).toMatchObject({ composition: plan.input, expectedPlanDigest: plan.digest })

  await page.goto("/")
  await customMode.click()

  const selectedProject = page
    .locator('[data-component="home-project-row"]')
    .filter({ hasText: "Custom Agent Adoption" })

  if ((await selectedProject.getAttribute("aria-current")) !== "page") await selectedProject.click()
  await expect(selectedProject).toHaveAttribute("aria-current", "page")
  await definitions.getByRole("button", { name: "刷新定义", exact: true }).click()
  const nextDefinition = definitions.locator("li").filter({ hasText: rootAsset.name })
  await expect(nextDefinition.getByText(nextRoot.revision, { exact: true })).toBeVisible()
  await nextDefinition.getByRole("button", { name: "设为根智能体", exact: true }).click()
  await expect(nextDefinition.getByRole("button", { name: "已选根智能体", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await definitions
    .locator("li")
    .filter({ hasText: workerAsset.name })
    .getByRole("button", { name: "添加执行成员", exact: true })
    .click()
  await composition.getByRole("button", { name: "预览组合", exact: true }).click()
  await expect(composition.getByRole("button", { name: "创建会话", exact: true })).toBeEnabled()
  expect(plans.at(-1)).toEqual(nextPlan.input)
  await composition.getByRole("button", { name: "创建会话", exact: true }).click()
  await expect.poll(() => starts.length).toBe(2)
  const nextID = starts[1].sessionID

  if (!nextID) throw new Error("Expected the second reserved Session ID")
  expect(nextID).not.toBe(id)
  expect(starts[1]).toMatchObject({ composition: nextPlan.input, expectedPlanDigest: nextPlan.digest })
  await expectPath(page, sessionHref(nextID))
  await page.locator('summary[aria-label="已采用的组合"]').click()
  await expect(adopted.getByText(nextRoot.revision, { exact: true })).toBeVisible()
  await expect(adopted.getByText(root.revision, { exact: true })).toHaveCount(0)
  await expect(adopted.getByText(executor.revision, { exact: true })).toBeVisible()

  await page.goto(sessionHref(id))
  await page.locator('summary[aria-label="已采用的组合"]').click()
  await adopted.getByRole("button", { name: "重新加载组合", exact: true }).click()
  await expect(adopted.getByText(root.revision, { exact: true })).toBeVisible()
  await expect(adopted.getByText(nextRoot.revision, { exact: true })).toHaveCount(0)
  await expect(adopted.getByText(executor.revision, { exact: true })).toBeVisible()
  await page.goto("/")
  await customMode.click()
  await expect(composition.getByRole("heading", { name: "自定义组合", exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(profile.getByRole("textbox", { name: "配置方案名称", exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("custom-chinese-narrow.png") })
})

test("B06 saves a captured root without a Session, reselects after reload, and adopts the explicit Profile plan", async ({
  page,
}, testInfo) => {
  const directory = "/profile/adoption"
  const saved = CustomProfileFixture.info()
  const profiles: CustomProfile.Info[] = []
  const writes: (typeof CustomProfileApplyPayload.Type)[] = []
  const plans: Composition.CompositionInput[] = []
  const starts: Composition.StartInput[] = []
  const creates: unknown[] = []
  const prompts: unknown[] = []
  const temporary = CustomCompositionFixture.plan("build")
  const adopted = CustomProfileFixture.plan(saved)
  await mockWorkspace(page, {
    name: "Profile Adoption",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    profiles,
    onProfileApply(input) {
      expect(input.directory).toBe(directory)
      writes.push(input.body)
      profiles.push(saved)

      return CustomProfileFixture.infoAnswer(saved)
    },
    onCompositionPlan(input) {
      expect(input.directory).toBe(directory)
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(input.body.source === "temporary" ? temporary : adopted)
    },
    onCompositionStart(input) {
      expect(input.directory).toBe(directory)
      starts.push(input.body)

      return CustomProfileFixture.startAnswer(input.body, directory, adopted, saved)
    },
    onSessionCreate: (input) => void creates.push(input),
    onPrompt: (input) => void prompts.push(input),
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Adoption" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("textbox", { name: "Profile name", exact: true }).fill(saved.name)
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill(saved.description)
  await profile.getByRole("textbox", { name: "Profile path", exact: true }).fill(saved.relativePath)
  await expect(profile.getByRole("button", { name: "Save profile", exact: true })).toBeDisabled()
  await composition.getByRole("button", { name: "Preview composition", exact: true }).press("Enter")
  await expect(profile.getByRole("button", { name: "Save profile", exact: true })).toBeEnabled()

  const saveRequest = page.waitForRequest(
    (request) => request.method() === "POST" && new URL(request.url()).pathname === "/custom-profile/apply",
  )

  await profile.getByRole("button", { name: "Save profile", exact: true }).press("Enter")
  const request = await saveRequest
  expect(request.postDataJSON()).not.toHaveProperty("sessionID")
  await expect(profile.getByText("Saved profile ready.", { exact: true })).toBeVisible()
  await expect(profile.getByText(saved.revision, { exact: true })).toBeVisible()
  await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toBeEnabled()
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    overwrite: false,
    candidate: {
      name: saved.name,
      description: saved.description,
      relativePath: saved.relativePath,
      profile: {
        name: saved.name,
        description: saved.description,
        root: saved.profile.root,
        agents: [],
        bindings: {},
        requestedCapabilities: [],
      },
    },
  })
  expect(writes[0].baseRevision).toBeUndefined()
  expect(starts).toEqual([])
  expect(creates).toEqual([])
  expect(prompts).toEqual([])
  await expectPath(page, "/mode/custom")
  await page.reload()
  await expect(composition.getByText(directory, { exact: true })).toBeVisible()
  await expect(profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button")).toBeEnabled()
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").press("Enter")
  await page.getByRole("option", { name: `${saved.name} (${saved.relativePath})`, exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(saved.name)
  await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toBeEnabled()
  await page.setViewportSize({ width: 390, height: 844 })
  await profile.getByRole("textbox", { name: "Profile name", exact: true }).focus()
  await profile.getByRole("textbox", { name: "Profile name", exact: true }).press("Tab")
  await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toBeFocused()
  await page.screenshot({ path: testInfo.outputPath("saved-profile-narrow.png") })
  await profile.getByRole("button", { name: "Preview saved profile", exact: true }).press("Enter")
  await expect(composition.getByRole("heading", { name: "Composition preview", exact: true })).toBeVisible()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toBeEnabled()
  expect(plans).toHaveLength(2)
  expect(plans[1]).toEqual({ source: "profile", profilePath: saved.relativePath, profileRevision: saved.revision })
  expect(starts).toEqual([])
  await composition.getByRole("button", { name: "Create session", exact: true }).press("Enter")
  await expect.poll(() => starts.length).toBe(1)
  const id = starts[0].sessionID

  if (!id) throw new Error("Profile start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(id))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  await page.locator('summary[aria-label="Adopted composition"]').click()
  const summary = page.getByRole("region", { name: "Adopted composition", exact: true })
  await expect(summary.getByText(saved.relativePath, { exact: true })).toBeVisible()
  await expect(summary.getByText(saved.revision, { exact: true })).toBeVisible()
  await expect(summary.getByText(CustomCompositionFixture.revision, { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("adopted-profile-narrow.png") })
  expect(starts[0]).toMatchObject({ composition: adopted.input, expectedPlanDigest: adopted.digest })
  expect(creates).toEqual([])
  expect(prompts).toEqual([])
})

test("B06 keeps a save ACK after content readback fails and retries only reading the actual profile", async ({
  page,
}) => {
  const saved = CustomProfileFixture.info()
  const profiles: CustomProfile.Info[] = []
  const writes: (typeof CustomProfileApplyPayload.Type)[] = []
  const state = { unreadable: false }
  await mockWorkspace(page, {
    name: "Profile Readback",
    sessions: [],
    profiles,
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(CustomCompositionFixture.plan("build")),
    onProfileApply(input) {
      writes.push(input.body)
      profiles.push(saved)
      state.unreadable = true

      return CustomProfileFixture.infoAnswer(saved)
    },
    onProfileContent: () =>
      state.unreadable
        ? {
            status: 400,
            body: Schema.encodeSync(Schema.toCodecJson(InvalidRequestError))(
              new InvalidRequestError({ message: "Saved profile temporarily unreadable" }),
            ),
          }
        : CustomProfileFixture.infoAnswer(saved),
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Readback" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await profile.getByRole("textbox", { name: "Profile name", exact: true }).fill(saved.name)
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill(saved.description)
  await profile.getByRole("textbox", { name: "Profile path", exact: true }).fill(saved.relativePath)
  await profile.getByRole("button", { name: "Save profile", exact: true }).click()
  await expect(profile.getByRole("alert")).toContainText("Saved profile temporarily unreadable")
  await expect(profile.getByRole("button", { name: "Save profile", exact: true })).toHaveCount(0)
  await expect(profile.getByRole("button", { name: "Retry reading profile", exact: true })).toBeEnabled()
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill("Edits after the save ACK")
  await profile.getByRole("textbox", { name: "Profile path", exact: true }).fill("next/reviewed.yaml")
  state.unreadable = false
  await profile.getByRole("button", { name: "Retry reading profile", exact: true }).click()
  await expect(profile.getByText(saved.revision, { exact: true })).toBeVisible()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
    "Edits after the save ACK",
  )
  await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue("next/reviewed.yaml")
  await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toBeDisabled()
  expect(writes).toHaveLength(1)
  await expectPath(page, "/mode/custom")
})

for (const scenario of ["match", "root", "member", "mcp", "catalog", "deleted", "invalid"] as const) {
  for (const reopen of scenario === "match" ? [false, true] : [true]) {
    test(
      "B06 checks the complete Profile after a lost save reply: " + scenario + (reopen ? " after reopening" : ""),
      async ({ page }) => {
        const directory = "/profile/lost-reply/" + scenario
        const initial = CustomProfileFixture.info("meta", {
          revision: "b".repeat(64),
          profile: CustomProfile.decodeProfile({
            ...CustomProfileFixture.info("meta").profile,
            agents: [{ kind: "agent", relativePath: "reviewer.md", revision: "c".repeat(64) }],
            workflow: { kind: "workflow", relativePath: "release.yaml", revision: "d".repeat(64) },
            bindings: {
              orchestrator: {
                prompts: [{ kind: "prompt", relativePath: "review.md", revision: "e".repeat(64) }],
                skills: [{ kind: "skill", relativePath: "craft/SKILL.md", revision: "f".repeat(64) }],
                commands: [{ kind: "command", relativePath: "verify.md", revision: "1".repeat(64) }],
              },
            },
            requestedCapabilities: ["asset.info"],
            mcpBindings: [
              {
                serverName: "Docs",
                ref: { relativePath: "docs.yaml", revision: "2".repeat(64) },
                transport: "stdio",
                command: ["docs-mcp"],
                credentialRef: "cred_docs",
              },
            ],
          }),
        })
        const saved = CustomProfileFixture.info("meta", {
          description: "Reviewed complete setup 中文",
          profile: initial.profile,
        })
        const content = CustomProfile.Info.make({
          ...saved,
          profile: CustomProfile.decodeProfile({
            ...saved.profile,
            ...(scenario === "root" ? { root: { source: "builtin", id: "meta", revision: "3".repeat(64) } } : {}),
            ...(scenario === "member"
              ? { agents: [{ kind: "agent", relativePath: "reviewer.md", revision: "3".repeat(64) }] }
              : {}),
            ...(scenario === "mcp"
              ? {
                  mcpBindings: [
                    {
                      serverName: "Docs",
                      ref: { relativePath: "docs.yaml", revision: "3".repeat(64) },
                      transport: "stdio",
                      command: ["docs-mcp"],
                      credentialRef: "cred_other",
                    },
                  ],
                }
              : {}),
          }),
        })
        const state = { written: false, unreadable: reopen }
        const writes: (typeof CustomProfileApplyPayload.Type)[] = []
        const reads: { directory: string; path: string }[] = []
        await mockWorkspace(page, {
          name: "Profile Lost Reply",
          directory,
          sessions: [],
          onProfileList() {
            if (!state.written) return CustomProfileFixture.listAnswer([initial])
            if (scenario === "deleted") return CustomProfileFixture.listAnswer([])
            if (scenario === "invalid")
              return {
                status: 200,
                body: { assets: [], invalid: [{ relativePath: saved.relativePath, errorTag: "bad_yaml" }] },
              }
            return CustomProfileFixture.listAnswer([
              scenario === "catalog"
                ? CustomProfile.Info.make({ ...saved, revision: CustomProfile.Revision.make("4".repeat(64)) })
                : content,
            ])
          },
          onProfileApply(input) {
            writes.push(input.body)
            state.written = true
            return { ...CustomProfileFixture.infoAnswer(saved), disconnect: true }
          },
          onProfileContent(input) {
            reads.push(input)
            if (!state.written) return CustomProfileFixture.infoAnswer(initial)
            if (state.unreadable) return { status: 503, body: "Profile readback unavailable" }
            if (scenario === "deleted")
              return {
                status: 404,
                body: Schema.encodeSync(ApiNotFoundError)(
                  new ApiNotFoundError({ name: "NotFoundError", data: { message: "Profile no longer exists" } }),
                ),
              }
            if (scenario === "invalid")
              return {
                status: 400,
                body: Schema.encodeSync(Schema.toCodecJson(InvalidRequestError))(
                  new InvalidRequestError({ message: "Saved profile is invalid" }),
                ),
              }
            return CustomProfileFixture.infoAnswer(content)
          },
          seed: { tabs: [] },
        })
        await page.goto("/")
        await selectGlobalMode(page, "Custom")
        await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Lost Reply" }).click()
        await page.getByRole("tab", { name: "Compose", exact: true }).click()
        const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
        await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
        await page.getByRole("option", { name: `${initial.name} (${initial.relativePath})`, exact: true }).click()
        await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(initial.name)
        await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill(saved.description)
        await profile.getByRole("button", { name: "Overwrite profile", exact: true }).click()
        if (reopen) {
          await expect(profile.getByRole("button", { name: "Retry reading profile", exact: true })).toBeEnabled()
          await page.reload()
          await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(saved.name)
          await expect(profile.getByRole("button", { name: "Retry reading profile", exact: true })).toBeEnabled()
          state.unreadable = false
          await profile.getByRole("button", { name: "Retry reading profile", exact: true }).click()
        }
        if (scenario === "match") {
          await expect(profile.getByText("Saved profile ready.", { exact: true })).toBeVisible()
          await expect(profile.getByText(saved.revision, { exact: true })).toBeVisible()
          await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toBeEnabled()
        }
        if (scenario !== "match") {
          await expect(profile.getByRole("alert")).toContainText(
            scenario === "deleted"
              ? "was not found"
              : scenario === "invalid"
                ? "Saved profile is invalid"
                : `Profile ${saved.relativePath} changed.`,
          )
          await expect(profile.getByText("Saved profile ready.", { exact: true })).toHaveCount(0)
          await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toHaveCount(0)
        }
        await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(saved.name)
        await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
          saved.description,
        )
        await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue(
          saved.relativePath,
        )
        expect(writes).toHaveLength(1)
        expect(writes[0]).toMatchObject({
          overwrite: true,
          baseRevision: initial.revision,
          candidate: { profile: Schema.encodeSync(Schema.toCodecJson(CustomProfile.Profile))(saved.profile) },
        })
        expect(reads.length).toBeGreaterThanOrEqual(2)
        expect(new Set(reads.map((read) => JSON.stringify(read)))).toEqual(
          new Set([JSON.stringify({ directory, path: saved.relativePath })]),
        )
        await expectPath(page, "/mode/custom")
      },
    )
  }
}

test("B06 preserves edits on CAS conflict and explicitly overwrites the current revision without dropping references", async ({
  page,
}) => {
  const template = CustomProfileFixture.info()

  const references = CustomProfile.decodeProfile({
    ...template.profile,
    agents: [{ kind: "agent", relativePath: "builder.md", revision: "d".repeat(64) }],
    workflow: { kind: "workflow", relativePath: "release.yaml", revision: "e".repeat(64) },
    bindings: {
      orchestrator: {
        prompts: [{ kind: "prompt", relativePath: "review.md", revision: "f".repeat(64) }],
        skills: [{ kind: "skill", relativePath: "craft/SKILL.md", revision: "1".repeat(64) }],
        commands: [{ kind: "command", relativePath: "verify.md", revision: "2".repeat(64) }],
      },
    },
    requestedCapabilities: ["asset.info"],
    mcpBindings: [
      {
        serverName: "Docs",
        ref: { relativePath: "docs.yaml", revision: "3".repeat(64) },
        transport: "stdio",
        command: ["docs-mcp"],
      },
    ],
  })

  const initial = CustomProfileFixture.info("build", { profile: references })

  const latest = CustomProfileFixture.info("build", {
    revision: "4".repeat(64),
    description: "Changed by another editor",
    profile: CustomProfile.decodeProfile({ ...references, requestedCapabilities: ["asset.info", "project.read"] }),
  })

  const updated = CustomProfileFixture.info("build", {
    name: "My reviewed profile",
    description: "Draft edits 中文",
    revision: "5".repeat(64),
    profile: references,
  })

  const profiles = [initial]
  const writes: (typeof CustomProfileApplyPayload.Type)[] = []
  await mockWorkspace(page, {
    name: "Profile Conflict",
    sessions: [],
    profiles,
    onProfileApply(input) {
      writes.push(input.body)

      if (writes.length === 1) {
        profiles[0] = latest

        return {
          status: 409,
          body: Schema.encodeSync(Schema.toCodecJson(ConflictError))(
            new ConflictError({ resource: initial.relativePath, message: "Profile revision changed" }),
          ),
        }
      }

      profiles[0] = updated

      return CustomProfileFixture.infoAnswer(updated)
    },
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Conflict" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `${initial.name} (${initial.relativePath})`, exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(initial.name)
  await profile.getByRole("textbox", { name: "Profile name", exact: true }).fill(updated.name)
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill(updated.description)
  await profile.getByRole("button", { name: "Overwrite profile", exact: true }).click()
  await expect(profile.getByRole("alert")).toContainText("Profile revision changed")
  await expect(profile.getByText(`Current profile revision: ${latest.revision}`, { exact: true })).toBeVisible()
  await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(updated.name)
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
    updated.description,
  )
  expect(writes).toHaveLength(1)
  await profile.getByRole("button", { name: "Overwrite profile", exact: true }).press("Enter")
  await expect(profile.getByText(updated.revision, { exact: true })).toBeVisible()
  expect(writes).toHaveLength(2)
  expect(writes[0].baseRevision).toBe(initial.revision)
  expect(writes[1]).toMatchObject({ overwrite: true, baseRevision: latest.revision })
  expect(writes[1].candidate.profile).toEqual(
    Schema.encodeSync(Schema.toCodecJson(CustomProfile.Profile))(updated.profile),
  )
})

test("B06 overwrites a conflicting legal path alias with the captured Build candidate and the Meta target's CAS revision", async ({
  page,
}) => {
  const initial = CustomProfileFixture.info("meta", { relativePath: "team/saved-build.yaml" })

  const updated = CustomProfileFixture.info("build", {
    name: "Build replacement 中文",
    relativePath: initial.relativePath,
    description: "Alias edit 中文",
    revision: "d".repeat(64),
  })

  const alias = ".omnixa\\custom-profiles\\team\\saved-build.yaml"
  const profiles = [initial]
  const writes: (typeof CustomProfileApplyPayload.Type)[] = []
  const reads: string[] = []
  await mockWorkspace(page, {
    name: "Profile Alias",
    sessions: [],
    profiles,
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(CustomCompositionFixture.plan("build")),
    onProfileContent(input) {
      if (writes.length > 0) reads.push(input.path)

      return CustomProfileFixture.infoAnswer(profiles[0])
    },
    onProfileApply(input) {
      writes.push(input.body)

      if (writes.length === 1)
        return {
          status: 409,
          body: Schema.encodeSync(Schema.toCodecJson(ConflictError))(
            new ConflictError({ resource: initial.relativePath, message: "Profile target already exists" }),
          ),
        }

      profiles[0] = updated

      return CustomProfileFixture.infoAnswer(updated)
    },
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Alias" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await composition.getByRole("button", { name: "Preview composition", exact: true }).click()
  await profile.getByRole("textbox", { name: "Profile name", exact: true }).fill(updated.name)
  await profile.getByRole("textbox", { name: "Profile path", exact: true }).fill(alias)
  await profile.getByRole("textbox", { name: "Profile description", exact: true }).fill(updated.description)
  await profile.getByRole("button", { name: "Save profile", exact: true }).click()
  await expect(profile.getByText(`Current profile revision: ${initial.revision}`, { exact: true })).toBeVisible()
  await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue(alias)
  expect(writes).toHaveLength(1)
  expect(writes[0]).toMatchObject({
    overwrite: false,
    candidate: { relativePath: alias, profile: { root: updated.profile.root } },
  })
  expect(writes[0].baseRevision).toBeUndefined()
  await profile.getByRole("button", { name: "Overwrite profile", exact: true }).press("Enter")
  await expect(profile.getByText(updated.revision, { exact: true })).toBeVisible()
  await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue(initial.relativePath)
  expect(writes).toHaveLength(2)
  expect(writes[1]).toMatchObject({
    overwrite: true,
    baseRevision: initial.revision,
    candidate: {
      relativePath: initial.relativePath,
      description: updated.description,
      profile: { root: updated.profile.root, agents: [] },
    },
  })
  expect(reads).toEqual([alias, initial.relativePath])
})

test("B06 rereads before Profile preview and preserves the editor when the saved revision changed", async ({
  page,
}) => {
  const initial = CustomProfileFixture.info()

  const latest = CustomProfileFixture.info("build", {
    description: "Fresh saved description",
    revision: "d".repeat(64),
  })

  const profiles = [initial]
  const plans: Composition.CompositionInput[] = []
  const starts: unknown[] = []
  await mockWorkspace(page, {
    name: "Profile Drift",
    sessions: [],
    profiles,
    onCompositionPlan(input) {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(CustomProfileFixture.plan(latest))
    },
    onCompositionStart: (input) => {
      starts.push(input.body)

      return CustomProfileFixture.startAnswer(input.body, input.directory, CustomProfileFixture.plan(latest), latest)
    },
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Drift" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `${initial.name} (${initial.relativePath})`, exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
    initial.description,
  )
  profiles[0] = latest
  await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
  await expect(profile.getByRole("alert")).toContainText(`Profile ${initial.relativePath} changed`)
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
    initial.description,
  )
  await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toHaveCount(0)
  expect(plans).toEqual([])
  expect(starts).toEqual([])
  await profile.getByRole("button", { name: "Reload profile", exact: true }).click()
  await expect(profile.getByRole("textbox", { name: "Profile description", exact: true })).toHaveValue(
    latest.description,
  )
  await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toBeEnabled()
  expect(plans).toEqual([{ source: "profile", profilePath: latest.relativePath, profileRevision: latest.revision }])
  expect(starts).toEqual([])
})

test("B06 preserves the Profile creation ACK through failed canonical readback and retries opening the same Session", async ({
  page,
}) => {
  const directory = "/profile/created-readback"
  const saved = CustomProfileFixture.info("meta")
  const value = CustomProfileFixture.plan(saved)
  const state = { unreadable: true }
  const starts: Composition.StartInput[] = []
  const prompts: unknown[] = []
  await mockWorkspace(page, {
    name: "Profile Created Readback",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    profiles: [saved],
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(value),
    onCompositionStart(input) {
      starts.push(input.body)

      return CustomProfileFixture.startAnswer(input.body, directory, value, saved)
    },
    sessionReadError: () =>
      state.unreadable ? new MockNotFound({ message: "Profile session readback unavailable" }) : undefined,
    onPrompt: (input) => void prompts.push(input),
    seed: { tabs: [] },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Created Readback" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `${saved.name} (${saved.relativePath})`, exact: true }).click()
  await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect(composition.getByRole("alert")).toContainText("Profile session readback unavailable")
  await expect(composition.getByRole("button", { name: "Create session", exact: true })).toHaveCount(0)
  await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toBeDisabled()
  await expect(composition.getByRole("button", { name: "Open created session", exact: true })).toBeEnabled()
  expect(starts).toHaveLength(1)
  state.unreadable = false
  await composition.getByRole("button", { name: "Open created session", exact: true }).press("Enter")
  const id = starts[0].sessionID

  if (!id) throw new Error("Profile start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(id))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  expect(starts).toHaveLength(1)
  expect(prompts).toEqual([])
})

test("B06 retries a lost Profile start reply with the exact captured input, digest, and Session identity", async ({
  page,
}) => {
  const directory = "/profile/start-lost-reply"
  const saved = CustomProfileFixture.info()
  const value = CustomProfileFixture.plan(saved)
  const starts: Composition.StartInput[] = []
  const plans: Composition.CompositionInput[] = []

  const workspace = await mockWorkspace(page, {
    name: "Profile Start Lost Reply",
    directory,
    project: { id: "proj_custom_composition" },
    sessions: [],
    profiles: [saved],
    onCompositionPlan(input) {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(value)
    },
    onCompositionStart(input) {
      starts.push(input.body)

      return {
        ...CustomProfileFixture.startAnswer(input.body, directory, value, saved),
        disconnect: starts.length === 1,
      }
    },
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile Start Lost Reply" }).click()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })
  await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `${saved.name} (${saved.relativePath})`, exact: true }).click()
  await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
  await composition.getByRole("button", { name: "Create session", exact: true }).click()
  await expect(composition.getByRole("button", { name: "Retry confirmation", exact: true })).toBeEnabled()
  await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toBeDisabled()
  expect(starts).toHaveLength(1)
  expect(workspace.sessions).toHaveLength(1)
  await composition.getByRole("button", { name: "Retry confirmation", exact: true }).press("Enter")
  const id = starts[0].sessionID

  if (!id) throw new Error("Profile start did not preserve its reserved Session ID")

  await expectPath(page, sessionHref(id))
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  expect(starts).toHaveLength(2)
  expect(starts[1]).toEqual(starts[0])
  expect(starts[0]).toMatchObject({ composition: value.input, expectedPlanDigest: value.digest })
  expect(plans).toHaveLength(1)
  expect(workspace.sessions).toHaveLength(1)
  expect(workspace.sessions[0].id).toBe(id)
})

test("B06 discards an old Location's late Profile read and adopts only the newly selected owner", async ({ page }) => {
  const directory = "/profile/owner-a"
  const nextDirectory = "/profile/owner-b"
  const first = CustomProfileFixture.info("build", { name: "Owner A profile", relativePath: "owner-a.yaml" })

  const second = CustomProfileFixture.info("plan", {
    name: "Owner B profile",
    relativePath: "owner-b.yaml",
    revision: "d".repeat(64),
  })

  const held = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()
  const phase = { preview: false }
  const plans: { directory: string; body: Composition.CompositionInput }[] = []
  const starts: { directory: string; body: Composition.StartInput }[] = []
  await mockWorkspace(page, {
    name: "Profile owner A",
    directory,
    project: { id: "proj_owner_a" },
    projects: [
      project({ id: "proj_owner_a", directory, name: "Profile owner A" }),
      project({ id: "proj_custom_composition", directory: nextDirectory, name: "Profile owner B" }),
    ],
    sessions: [],
    onProfileList: (input) => CustomProfileFixture.listAnswer([input.directory === directory ? first : second]),
    async onProfileContent(input) {
      if (input.directory === directory && phase.preview) {
        phase.preview = false
        held.resolve()
        await release.promise
        finished.resolve()
      }

      return CustomProfileFixture.infoAnswer(input.directory === directory ? first : second)
    },
    onCompositionPlan(input) {
      plans.push(input)

      return CustomCompositionFixture.planAnswer(CustomProfileFixture.plan(second))
    },
    onCompositionStart(input) {
      starts.push(input)

      return CustomProfileFixture.startAnswer(input.body, input.directory, CustomProfileFixture.plan(second), second)
    },
    seed: {
      tabs: [],
      projects: {
        local: [
          { worktree: directory, expanded: true },
          { worktree: nextDirectory, expanded: true },
        ],
      },
    },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  const composition = page.getByRole("region", { name: "Custom composition", exact: true })
  const profile = page.getByRole("region", { name: "Custom profiles", exact: true })

  try {
    await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile owner A" }).click()
    await page.getByRole("tab", { name: "Compose", exact: true }).click()
    await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
    await page.getByRole("option", { name: `${first.name} (${first.relativePath})`, exact: true }).click()
    await expect(profile.getByRole("button", { name: "Preview saved profile", exact: true })).toBeEnabled()
    phase.preview = true
    await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
    await held.promise

    const canceled = page.waitForEvent("requestfailed", {
      predicate: (request) => {
        const url = new URL(request.url())

        return url.pathname === "/custom-profile/content" && url.searchParams.get("directory") === directory
      },
    })

    await page.locator('[data-component="home-project-row"]').filter({ hasText: "Profile owner B" }).click()
    await canceled
    await page.getByRole("tab", { name: "Compose", exact: true }).click()
    await expect(composition.getByText(nextDirectory, { exact: true })).toBeVisible()
    await profile.getByRole("group", { name: "Saved profiles", exact: true }).getByRole("button").click()
    await page.getByRole("option", { name: `${second.name} (${second.relativePath})`, exact: true }).click()
    await expect(profile.getByRole("textbox", { name: "Profile name", exact: true })).toHaveValue(second.name)
    release.resolve()
    await finished.promise
    await expect(profile.getByRole("textbox", { name: "Profile path", exact: true })).toHaveValue(second.relativePath)
    expect(plans).toEqual([])
    expect(starts).toEqual([])
    await profile.getByRole("button", { name: "Preview saved profile", exact: true }).click()
    await expect(composition.getByRole("button", { name: "Create session", exact: true })).toBeEnabled()
    await composition.getByRole("button", { name: "Create session", exact: true }).click()
    await expect.poll(() => starts.length).toBe(1)
    const id = starts[0].body.sessionID

    if (!id) throw new Error("Profile start did not preserve its reserved Session ID")

    await expectPath(page, sessionHref(id))
    expect(plans).toEqual([
      {
        directory: nextDirectory,
        body: { source: "profile", profilePath: second.relativePath, profileRevision: second.revision },
      },
    ])
    expect(starts[0]).toMatchObject({
      directory: nextDirectory,
      body: {
        composition: { source: "profile", profilePath: second.relativePath, profileRevision: second.revision },
        expectedPlanDigest: CustomCompositionFixture.digest,
      },
    })
  } finally {
    release.resolve()
  }
})

test("Slice 1 UI workflow: Send & build with existing asset selection → dependency readback → Profile save → confirmed adopt with plan token → task display", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-closure"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const existingSkill = {
    ...SkillAssets.info("e", "Follow strict README style.\n", target),
    name: "Existing Guidelines",
    relativePath: "existing-guidelines.md",
  }
  const skill = { ...SkillAssets.info("a", undefined, target), name: "Review" }
  const dependency = Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
    kind: "skill",
    scope: "project",
    consumer: "orchestrator",
    candidate: { ...SkillAssets.body("Review"), triggers: [], tags: [], relativePath: skill.relativePath },
    source: { messageID: "msg_skill_slice1_dep_assistant", id: "call_skill_slice1_dep" },
  })
  const saved = CustomProfileFixture.info("build", {
    name: "Docs Auditor",
    relativePath: "docs-auditor.yaml",
    profile: {
      bindings: {
        orchestrator: new Composition.Binding({
          prompts: [],
          commands: [],
          skills: [
            Schema.decodeUnknownSync(Composition.SkillRef)({
              kind: "skill",
              relativePath: existingSkill.relativePath,
              revision: existingSkill.revision,
              target,
            }),
            Schema.decodeUnknownSync(Composition.SkillRef)({
              kind: "skill",
              relativePath: skill.relativePath,
              revision: skill.revision,
              target,
            }),
          ],
        }),
      },
    },
  })
  const pending = CustomProfileFixture.proposal(saved, [dependency], true)
  const ready = CustomProfileFixture.proposal(saved, [dependency])
  const profiles: CustomProfile.Info[] = []
  const savedProfileRequests: (typeof CustomProfileApplyPayload.Type)[] = []
  const createdSessions: Record<string, unknown>[] = []
  const prompts: { sessionID: string; body: Record<string, unknown> }[] = []
  const plans: Composition.CompositionInput[] = []
  const adoptEndpoints: string[] = []
  const adoptBodies: unknown[] = []
  const planToken = "slice1-plan-grant-token"
  let buildSessionID = ""
  let adoptedSessionID = ""

  page.on("request", (request) => {
    if (request.method() !== "POST") return
    const pathname = new URL(request.url()).pathname
    if (pathname.endsWith("/custom-composition/adopt") || pathname.endsWith("/custom-composition/start")) {
      adoptEndpoints.push(pathname)
      adoptBodies.push(request.postDataJSON())
    }
  })

  const assets = await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: skill }),
    catalog: () => ({
      assets: assets.calls.length > 0 ? [existingSkill, skill] : [existingSkill],
      invalid: [],
      target,
    }),
    content: (url) => ({
      status: 200,
      json: url.searchParams.get("path") === existingSkill.relativePath ? existingSkill : skill,
    }),
  })

  const workspace = await mockWorkspace(page, {
    name: "Slice 1 Project",
    directory,
    project: { id: "proj_slice1_closure" },
    sessions: [],
    profiles,
    onSessionCreate(body) {
      createdSessions.push(body)
      if (typeof body.id === "string") buildSessionID = body.id
    },
    onPrompt(input) {
      prompts.push(input)
    },
    pageMessages(sessionId) {
      if (sessionId === buildSessionID) {
        return {
          items: [
            ...SkillAssets.history("slice1_dep", SkillAssets.body("Review"), { ...SkillAssets.facts(), target }),
            ...CustomProfileFixture.history(pending, "slice1"),
          ],
        }
      }
      return { items: [] }
    },
    onProfileProposal() {
      return {
        status: 200,
        body: Schema.encodeSync(CustomProfileProposal.Json)(assets.calls.length === 1 ? ready : pending),
      }
    },
    onProfileApply(input) {
      savedProfileRequests.push(input.body)
      profiles.push(saved)
      return CustomProfileFixture.infoAnswer(saved)
    },
    onProfileList: () => CustomProfileFixture.listAnswer(profiles),
    onProfileContent: () => CustomProfileFixture.infoAnswer(saved),
    onCompositionPlan(input) {
      plans.push(input.body)
      const answer = CustomCompositionFixture.planAnswer(CustomProfileFixture.plan(saved))
      return { status: answer.status, body: Object.assign({}, answer.body, { adoption: { token: planToken } }) }
    },
    onCompositionStart(input) {
      if (input.body.sessionID) adoptedSessionID = input.body.sessionID
      return CustomProfileFixture.startAnswer(input.body, directory, CustomProfileFixture.plan(saved), saved)
    },
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Project" }).click()

  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const sendBuild = use.locator('[data-action="custom-send-build"]')
  await expect(sendBuild).toBeDisabled()

  // Select an existing project skill asset through the production reference picker.
  await use.locator('[data-action="custom-toggle-build-assets"]').click()
  await use
    .locator('[data-slot="custom-build-asset-option"]')
    .filter({ hasText: "Existing Guidelines (existing-guidelines.md)" })
    .click()
  await expect(use.locator('[data-build-asset-chip="existing-guidelines.md"]')).toBeVisible()

  await use
    .getByRole("textbox", { name: "Task instructions", exact: true })
    .fill("Create a reusable docs auditor with Review skill")
  await expect(sendBuild).toBeEnabled()
  await sendBuild.click()

  // 1. Explicit Chat/Meta build session created with local built-in execution source and exact selected asset reference.
  await expect.poll(() => createdSessions.length).toBe(1)
  expect(createdSessions[0]).toMatchObject({ mode: "chat", agent: "meta", location: { directory } })
  expect(createdSessions[0]?.executionSource).toBeUndefined()
  await expect.poll(() => prompts.length).toBe(1)
  expect(prompts[0]?.sessionID).toBe(buildSessionID)
  const buildPromptText = String(prompts[0]?.body.text)
  expect(buildPromptText).toContain("Create a reusable docs auditor with Review skill")
  expect(buildPromptText).toContain("propose_custom_profile dependencies")
  expect(buildPromptText).toContain(`"relativePath": "${existingSkill.relativePath}"`)
  expect(buildPromptText).toContain(`"revision": "${existingSkill.revision}"`)
  expect(buildPromptText).toContain(`"scope": "project"`)
  expect(buildPromptText).toContain(`"root": "${target.root}"`)
  expect(buildPromptText).toContain(`"consumer": "orchestrator"`)
  await expectPath(page, sessionHref(buildSessionID))

  const buildModel = { providerID: "test-provider", id: "test-model" }
  const usage = { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } }
  const skillInput = SkillAssets.body("Review")
  const profileMetadata = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson))(
    Schema.encodeSync(CustomProfileProposal.Json)(pending),
  )
  await workspace.push([
    {
      id: "evt_slice1_step1_started",
      type: "session.step.started",
      created: 1700000000100,
      durable: { aggregateID: buildSessionID, seq: 1, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_dep_assistant",
        agent: "meta",
        model: buildModel,
        started: 1700000000100,
      },
    },
    {
      id: "evt_slice1_skill_input_started",
      type: "session.tool.input.started",
      created: 1700000000101,
      durable: { aggregateID: buildSessionID, seq: 2, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_dep_assistant",
        id: "call_skill_slice1_dep",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_slice1_skill_called",
      type: "session.tool.called",
      created: 1700000000102,
      durable: { aggregateID: buildSessionID, seq: 3, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_dep_assistant",
        id: "call_skill_slice1_dep",
        input: skillInput,
        executed: true,
      },
    },
    {
      id: "evt_slice1_skill_success",
      type: "session.tool.success",
      created: 1700000000103,
      durable: { aggregateID: buildSessionID, seq: 4, version: 2 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_dep_assistant",
        id: "call_skill_slice1_dep",
        metadata: { ...SkillAssets.facts(), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_slice1_step1_ended",
      type: "session.step.ended",
      created: 1700000000104,
      durable: { aggregateID: buildSessionID, seq: 5, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_dep_assistant",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
    {
      id: "evt_slice1_step2_started",
      type: "session.step.started",
      created: 1700000000200,
      durable: { aggregateID: buildSessionID, seq: 6, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_assistant",
        agent: "meta",
        model: buildModel,
        started: 1700000000200,
      },
    },
    {
      id: "evt_slice1_profile_input_started",
      type: "session.tool.input.started",
      created: 1700000000201,
      durable: { aggregateID: buildSessionID, seq: 7, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_assistant",
        id: "call_profile_slice1",
        name: "propose_custom_profile",
      },
    },
    {
      id: "evt_slice1_profile_called",
      type: "session.tool.called",
      created: 1700000000202,
      durable: { aggregateID: buildSessionID, seq: 8, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_assistant",
        id: "call_profile_slice1",
        input: {},
        executed: true,
      },
    },
    {
      id: "evt_slice1_profile_success",
      type: "session.tool.success",
      created: 1700000000203,
      durable: { aggregateID: buildSessionID, seq: 9, version: 2 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_assistant",
        id: "call_profile_slice1",
        metadata: profileMetadata,
        content: [{ type: "text", text: "Setup proposal ready" }],
        executed: true,
      },
    },
    {
      id: "evt_slice1_step2_ended",
      type: "session.step.ended",
      created: 1700000000204,
      durable: { aggregateID: buildSessionID, seq: 10, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_assistant",
        finish: "stop",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
    {
      id: "evt_slice1_build_succeeded",
      type: "session.execution.succeeded",
      created: 1700000000205,
      durable: { aggregateID: buildSessionID, seq: 11, version: 1 },
      data: { sessionID: buildSessionID },
    },
  ])

  // 2. Review dependency candidate in existing Skill proposals panel, then refresh & save Profile preserving both refs.
  await openSidePanel(page, "Custom Profile proposals")
  const profilePanel = page.locator('[data-component="profile-proposals-panel"]')
  await expect(profilePanel.getByText("This dependency is not saved yet.", { exact: true })).toBeVisible()
  await profilePanel.getByRole("button", { name: "Review dependency candidate", exact: true }).click()
  const skillPanel = page.locator('[data-component="skill-proposals-panel"]')
  await skillPanel.getByRole("button", { name: "Review save", exact: true }).click()
  await skillPanel.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect(skillPanel.locator('[data-component="skill-save-result"]')).toBeVisible()
  expect(assets.calls).toHaveLength(1)

  await openSidePanel(page, "Custom Profile proposals")
  await profilePanel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect(profilePanel.getByRole("button", { name: "Review save", exact: true })).toBeEnabled()
  await profilePanel.getByRole("button", { name: "Review save", exact: true }).click()
  await profilePanel
    .getByRole("group", { name: "Confirm Custom Profile save", exact: true })
    .getByRole("button", { name: "Save Custom Profile", exact: true })
    .click()
  await expect(profilePanel.getByRole("button", { name: "Open in Compose", exact: true })).toBeVisible()
  expect(savedProfileRequests).toHaveLength(1)
  expect(savedProfileRequests[0]?.candidate.profile.bindings.orchestrator?.skills).toEqual([
    expect.objectContaining({
      kind: "skill",
      relativePath: existingSkill.relativePath,
      revision: existingSkill.revision,
      target,
    }),
    expect.objectContaining({
      kind: "skill",
      relativePath: skill.relativePath,
      revision: skill.revision,
      target,
    }),
  ])

  // 3. Return to Custom Use Home, explicitly plan & adopt saved Profile via /adopt with the plan's token.
  await selectGlobalMode(page, "Custom")
  await use.getByRole("button", { name: /Docs Auditor/ }).click()
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Audit README drift and verify")
  await use.getByRole("button", { name: "Preview & start task", exact: true }).click()
  await use.getByRole("button", { name: "Start task session", exact: true }).click()

  await expect.poll(() => adoptEndpoints.length).toBe(1)
  expect(adoptEndpoints).toEqual(["/custom-composition/adopt"])
  expect(plans).toEqual([{ source: "profile", profilePath: saved.relativePath, profileRevision: saved.revision }])
  expect(adoptBodies[0]).toMatchObject({
    composition: { source: "profile", profilePath: saved.relativePath, profileRevision: saved.revision },
    expectedPlanDigest: CustomCompositionFixture.digest,
    adoption: { token: planToken },
  })
  await expectPath(page, sessionHref(adoptedSessionID))
  await expect.poll(() => prompts.length).toBe(2)
  expect(prompts[1]?.sessionID).toBe(adoptedSessionID)
  expect(prompts[1]?.body.text).toBe("Audit README drift and verify")
  await workspace.push([
    {
      id: "evt_slice1_task_step_started",
      type: "session.step.started",
      created: 1700000001100,
      durable: { aggregateID: adoptedSessionID, seq: 1, version: 1 },
      data: {
        sessionID: adoptedSessionID,
        assistantMessageID: "msg_slice1_task_assistant",
        agent: "build",
        model: buildModel,
        started: 1700000001100,
      },
    },
    {
      id: "evt_slice1_task_text_started",
      type: "session.text.started",
      created: 1700000001101,
      durable: { aggregateID: adoptedSessionID, seq: 2, version: 1 },
      data: { sessionID: adoptedSessionID, assistantMessageID: "msg_slice1_task_assistant", ordinal: 0 },
    },
    {
      id: "evt_slice1_task_text_ended",
      type: "session.text.ended",
      created: 1700000001102,
      durable: { aggregateID: adoptedSessionID, seq: 3, version: 1 },
      data: {
        sessionID: adoptedSessionID,
        assistantMessageID: "msg_slice1_task_assistant",
        ordinal: 0,
        text: "Audit complete: README matches source.",
      },
    },
    {
      id: "evt_slice1_task_step_ended",
      type: "session.step.ended",
      created: 1700000001103,
      durable: { aggregateID: adoptedSessionID, seq: 4, version: 1 },
      data: {
        sessionID: adoptedSessionID,
        assistantMessageID: "msg_slice1_task_assistant",
        finish: "stop",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
    {
      id: "evt_slice1_task_succeeded",
      type: "session.execution.succeeded",
      created: 1700000001104,
      durable: { aggregateID: adoptedSessionID, seq: 5, version: 1 },
      data: { sessionID: adoptedSessionID },
    },
  ])
  await expect(page.getByText("Audit complete: README matches source.", { exact: true })).toBeVisible()
  expect(buildSessionID).not.toBe(adoptedSessionID)
})

test("Slice 1 recovery: Send & build reuses sessionID and firstInputID across lost create 503 and reload", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-lost-create"
  const ids: string[] = []
  const promptIDs: string[] = []
  const workspace = await mockWorkspace(page, {
    name: "Slice 1 Lost Create",
    directory,
    project: { id: "proj_slice1_lost_create" },
    sessions: [],
    seed: { tabs: [] },
    onSessionCreate(body, attempt) {
      const id = String(body.id)
      ids.push(id)
      if (attempt === 1) {
        workspace.sessions.push(
          session({
            id,
            title: "Build session",
            directory,
            projectID: "proj_slice1_lost_create",
            mode: "chat",
            agent: "meta",
          }),
        )
        return { status: 503, body: { message: "Create receipt lost" } }
      }
      return undefined
    },
    onPrompt(input) {
      promptIDs.push(String(input.body.id))
    },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Lost Create" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Build a documentation assistant")

  const send = use.locator('[data-action="custom-send-build"]')
  await send.click()
  await expect.poll(() => ids.length).toBe(1)
  await expect(send).toBeEnabled()
  await expect(use.getByRole("button", { name: "Retry confirmation", exact: true })).toBeVisible()

  // Reload to verify sessionID + firstInputID + authoring context were persisted and flushed before create.
  await page.reload()
  await expect(use.getByRole("button", { name: "Retry confirmation", exact: true })).toBeVisible()
  await send.click()
  await expect.poll(() => ids.length).toBe(2)
  expect(ids[1]).toBe(ids[0])
  await expect.poll(() => promptIDs.length).toBe(1)
  const createdSessionID = ids[0]
  if (!createdSessionID) throw new Error("Expected reserved build session ID")
  await expectPath(page, sessionHref(createdSessionID))
})

test("Slice 1 recovery: editing an uncertain first build retains the full authoring envelope with a fresh input ID", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-prompt-ack"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const existingSkill = {
    ...SkillAssets.info("e", "Follow strict README style.\n", target),
    name: "Existing Guidelines",
    relativePath: "existing-guidelines.md",
  }
  const sends: { sessionID: string; body: Record<string, unknown> }[] = []
  let first = true

  await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: existingSkill }),
    catalog: () => ({ assets: [existingSkill], invalid: [], target }),
    content: () => ({ status: 200, json: existingSkill }),
  })
  await mockWorkspace(page, {
    name: "Slice 1 Prompt Ack",
    directory,
    project: { id: "proj_slice1_prompt_ack" },
    sessions: [],
    seed: { tabs: [] },
    onPrompt(input) {
      sends.push(input)
    },
  })
  await page.route(/\/api\/session\/[^/?]+\/prompt(?:\?|$)/, async (route) => {
    if (!first || route.request().method() !== "POST") return route.fallback()
    first = false
    const body = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(route.request().postDataJSON())
    sends.push({
      sessionID: new URL(route.request().url()).pathname.split("/")[3] ?? "",
      body,
    })
    return route.fulfill({
      status: 503,
      headers: { "access-control-allow-origin": "*" },
      json: { message: "Prompt acknowledgement unavailable" },
    })
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Prompt Ack" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.locator('[data-action="custom-toggle-build-assets"]').click()
  await use
    .locator('[data-slot="custom-build-asset-option"]')
    .filter({ hasText: "Existing Guidelines (existing-guidelines.md)" })
    .click()
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Build a documentation assistant")
  await use.locator('[data-action="custom-send-build"]').click()

  const retry = use.getByRole("button", { name: "Retry sending task", exact: true })
  await expect(retry).toBeEnabled()
  await expect(use.locator('[data-action="custom-send-build"]')).toBeDisabled()

  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Update the documentation checker")
  await retry.click()

  await expect.poll(() => sends.length).toBe(2)
  expect(sends[1]?.sessionID).toBe(sends[0]?.sessionID)
  expect(sends[1]?.body.id).not.toBe(sends[0]?.body.id)
  const retryText = String(sends[1]?.body.text)
  expect(retryText).toContain("Update the documentation checker")
  expect(retryText).toContain("propose_custom_profile dependencies")
  expect(retryText).toContain(directory)
  expect(retryText).toContain(existingSkill.relativePath)
  expect(retryText).toContain(existingSkill.revision)
})

test("Slice 1 review: blocks silent Profile save when candidate omits a user-selected existing asset", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-omitted-selection"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const existingSkill = {
    ...SkillAssets.info("e", "Follow strict README style.\n", target),
    name: "Existing Guidelines",
    relativePath: "existing-guidelines.md",
  }
  const skill = { ...SkillAssets.info("a", undefined, target), name: "Review" }
  const dependency = Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
    kind: "skill",
    scope: "project",
    consumer: "orchestrator",
    candidate: { ...SkillAssets.body("Review"), triggers: [], tags: [], relativePath: skill.relativePath },
    source: { messageID: "msg_skill_slice1_omit_assistant", id: "call_skill_slice1_omit" },
  })
  // Candidate intentionally omits `existing-guidelines.md` and only carries `Review`.
  const omittedCandidate = CustomProfileFixture.info("build", {
    name: "Docs Auditor",
    relativePath: "docs-auditor.yaml",
    profile: {
      bindings: {
        orchestrator: new Composition.Binding({
          prompts: [],
          commands: [],
          skills: [
            Schema.decodeUnknownSync(Composition.SkillRef)({
              kind: "skill",
              relativePath: skill.relativePath,
              revision: skill.revision,
              target,
            }),
          ],
        }),
      },
    },
  })
  const pending = CustomProfileFixture.proposal(omittedCandidate, [dependency], true)
  const ready = CustomProfileFixture.proposal(omittedCandidate, [dependency])
  const savedProfileRequests: (typeof CustomProfileApplyPayload.Type)[] = []
  let buildSessionID = ""
  let firstPromptID = ""

  const assets = await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: skill }),
    catalog: () => ({
      assets: assets.calls.length > 0 ? [existingSkill, skill] : [existingSkill],
      invalid: [],
      target,
    }),
    content: (url) => ({
      status: 200,
      json: url.searchParams.get("path") === existingSkill.relativePath ? existingSkill : skill,
    }),
  })

  const workspace = await mockWorkspace(page, {
    name: "Slice 1 Omitted Selection",
    directory,
    project: { id: "proj_slice1_omit" },
    sessions: [],
    profiles: [],
    onSessionCreate(body) {
      if (typeof body.id === "string") buildSessionID = body.id
    },
    onPrompt(input) {
      if (typeof input.body.id === "string") firstPromptID = input.body.id
    },
    onProfileProposal() {
      return {
        status: 200,
        body: Schema.encodeSync(CustomProfileProposal.Json)(assets.calls.length === 1 ? ready : pending),
      }
    },
    onProfileApply(input) {
      savedProfileRequests.push(input.body)
      return CustomProfileFixture.infoAnswer(omittedCandidate)
    },
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Omitted Selection" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.locator('[data-action="custom-toggle-build-assets"]').click()
  await use
    .locator('[data-slot="custom-build-asset-option"]')
    .filter({ hasText: "Existing Guidelines (existing-guidelines.md)" })
    .click()
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Build a docs auditor")
  await use.locator('[data-action="custom-send-build"]').click()
  await expect.poll(() => Boolean(buildSessionID && firstPromptID)).toBe(true)
  await expectPath(page, sessionHref(buildSessionID))

  const buildModel = { providerID: "test-provider", id: "test-model" }
  const usage = { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } }
  const profileMetadata = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson))(
    Schema.encodeSync(CustomProfileProposal.Json)(pending),
  )
  await workspace.push([
    {
      id: "evt_omit_delivered",
      type: "session.inbox.delivered",
      created: 1700000002099,
      durable: { aggregateID: buildSessionID, seq: 1, version: 1 },
      data: { sessionID: buildSessionID, inboxID: firstPromptID },
    },
    {
      id: "evt_omit_step1_started",
      type: "session.step.started",
      created: 1700000002100,
      durable: { aggregateID: buildSessionID, seq: 2, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_omit_assistant",
        agent: "meta",
        model: buildModel,
        started: 1700000002100,
      },
    },
    {
      id: "evt_omit_skill_input_started",
      type: "session.tool.input.started",
      created: 1700000002101,
      durable: { aggregateID: buildSessionID, seq: 2, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_omit_assistant",
        id: "call_skill_slice1_omit",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_omit_skill_called",
      type: "session.tool.called",
      created: 1700000002102,
      durable: { aggregateID: buildSessionID, seq: 3, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_omit_assistant",
        id: "call_skill_slice1_omit",
        input: SkillAssets.body("Review"),
        executed: true,
      },
    },
    {
      id: "evt_omit_skill_success",
      type: "session.tool.success",
      created: 1700000002103,
      durable: { aggregateID: buildSessionID, seq: 4, version: 2 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_omit_assistant",
        id: "call_skill_slice1_omit",
        metadata: { ...SkillAssets.facts(), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_omit_step1_ended",
      type: "session.step.ended",
      created: 1700000002104,
      durable: { aggregateID: buildSessionID, seq: 5, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_skill_slice1_omit_assistant",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
    {
      id: "evt_omit_step2_started",
      type: "session.step.started",
      created: 1700000002200,
      durable: { aggregateID: buildSessionID, seq: 6, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_omit_assistant",
        agent: "meta",
        model: buildModel,
        started: 1700000002200,
      },
    },
    {
      id: "evt_omit_profile_input_started",
      type: "session.tool.input.started",
      created: 1700000002201,
      durable: { aggregateID: buildSessionID, seq: 7, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_omit_assistant",
        id: "call_profile_slice1_omit",
        name: "propose_custom_profile",
      },
    },
    {
      id: "evt_omit_profile_called",
      type: "session.tool.called",
      created: 1700000002202,
      durable: { aggregateID: buildSessionID, seq: 8, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_omit_assistant",
        id: "call_profile_slice1_omit",
        input: {},
        executed: true,
      },
    },
    {
      id: "evt_omit_profile_success",
      type: "session.tool.success",
      created: 1700000002203,
      durable: { aggregateID: buildSessionID, seq: 9, version: 2 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_omit_assistant",
        id: "call_profile_slice1_omit",
        metadata: profileMetadata,
        content: [{ type: "text", text: "Setup proposal ready" }],
        executed: true,
      },
    },
    {
      id: "evt_omit_step2_ended",
      type: "session.step.ended",
      created: 1700000002204,
      durable: { aggregateID: buildSessionID, seq: 10, version: 1 },
      data: {
        sessionID: buildSessionID,
        assistantMessageID: "msg_profile_slice1_omit_assistant",
        finish: "stop",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
    {
      id: "evt_omit_succeeded",
      type: "session.execution.succeeded",
      created: 1700000002205,
      durable: { aggregateID: buildSessionID, seq: 11, version: 1 },
      data: { sessionID: buildSessionID },
    },
  ])

  await openSidePanel(page, "Custom Profile proposals")
  const profilePanel = page.locator('[data-component="profile-proposals-panel"]')
  await profilePanel.getByRole("button", { name: "Review dependency candidate", exact: true }).click()
  const skillPanel = page.locator('[data-component="skill-proposals-panel"]')
  await skillPanel.getByRole("button", { name: "Review save", exact: true }).click()
  await skillPanel.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect(skillPanel.locator('[data-component="skill-save-result"]')).toBeVisible()

  await openSidePanel(page, "Custom Profile proposals")
  await profilePanel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()

  const diffAlert = profilePanel.locator('[data-component="profile-selected-asset-diffs"]')
  await expect(diffAlert).toBeVisible()
  await expect(diffAlert).toContainText(existingSkill.relativePath)
  await expect(profilePanel.getByRole("button", { name: "Review save", exact: true })).toBeDisabled()
  expect(savedProfileRequests).toHaveLength(0)
})

test("Slice 1 recovery: reloading before editing an uncertain first build preserves selected assets and respects explicit removal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-reload-edit"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const existingSkill = {
    ...SkillAssets.info("e", "Follow strict README style.\n", target),
    name: "Existing Guidelines",
    relativePath: "existing-guidelines.md",
  }
  const sends: { sessionID: string; body: Record<string, unknown> }[] = []
  let promptAttempts = 0

  await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: existingSkill }),
    catalog: () => ({ assets: [existingSkill], invalid: [], target }),
    content: () => ({ status: 200, json: existingSkill }),
  })
  await mockWorkspace(page, {
    name: "Slice 1 Reload Edit",
    directory,
    project: { id: "proj_slice1_reload_edit" },
    sessions: [],
    seed: { tabs: [] },
    onPrompt(input) {
      sends.push(input)
    },
  })
  await page.route(/\/api\/session\/[^/?]+\/prompt(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    promptAttempts += 1
    if (promptAttempts <= 2) {
      const body = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
        route.request().postDataJSON(),
      )
      sends.push({
        sessionID: new URL(route.request().url()).pathname.split("/")[3] ?? "",
        body,
      })
      return route.fulfill({
        status: 503,
        headers: { "access-control-allow-origin": "*" },
        json: { message: "Prompt acknowledgement unavailable" },
      })
    }
    return route.fallback()
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Reload Edit" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.locator('[data-action="custom-toggle-build-assets"]').click()
  await use
    .locator('[data-slot="custom-build-asset-option"]')
    .filter({ hasText: "Existing Guidelines (existing-guidelines.md)" })
    .click()
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Build a documentation assistant")
  await use.locator('[data-action="custom-send-build"]').click()

  const retry = use.getByRole("button", { name: "Retry sending task", exact: true })
  await expect(retry).toBeEnabled()

  // Reload: chip is restored from persisted recovery state, and editing only the goal retains the selected asset.
  await page.reload()
  await expect(retry).toBeEnabled()
  await expect(use.locator('[data-build-asset-chip="existing-guidelines.md"]')).toBeVisible()
  const goal = use.getByRole("textbox", { name: "Task instructions", exact: true })
  await goal.fill("   ")
  await expect(retry).toBeDisabled()
  await goal.fill("Update the documentation checker")
  await retry.click()

  await expect.poll(() => sends.length).toBe(2)
  expect(sends[1]?.sessionID).toBe(sends[0]?.sessionID)
  expect(sends[1]?.body.id).not.toBe(sends[0]?.body.id)
  const editedAfterReload = String(sends[1]?.body.text)
  expect(editedAfterReload).toContain("Update the documentation checker")
  expect(editedAfterReload).toContain(existingSkill.relativePath)
  expect(editedAfterReload).toContain(existingSkill.revision)

  // Explicitly removing the chip clears it and retries without the removed asset.
  await use.locator('[data-build-asset-chip="existing-guidelines.md"]').getByRole("button").click()
  await expect(use.locator('[data-build-asset-chip="existing-guidelines.md"]')).toHaveCount(0)
  await retry.click()

  await expect.poll(() => sends.length).toBe(3)
  expect(sends[2]?.sessionID).toBe(sends[0]?.sessionID)
  expect(sends[2]?.body.id).not.toBe(sends[1]?.body.id)
  expect(String(sends[2]?.body.text)).not.toContain(existingSkill.relativePath)
})

test("Slice 1 picker: changing owner scope withdraws previous options immediately while loading", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-scope-switch"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const projectOnly = {
    ...SkillAssets.info("e", "Project-scoped guidelines.\n", target),
    name: "Project Only",
    relativePath: "project-only.md",
  }
  const enteredGlobal = Promise.withResolvers<void>()
  const releaseGlobal = Promise.withResolvers<void>()

  await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: projectOnly }),
    catalog: async (url) => {
      if (url.searchParams.get("scope") === "global") {
        enteredGlobal.resolve()
        await releaseGlobal.promise
        return { assets: [], invalid: [], target: { scope: "global", root: "/fixture/global/skills" } }
      }
      return { assets: [projectOnly], invalid: [], target }
    },
    content: () => ({ status: 200, json: projectOnly }),
  })
  await mockWorkspace(page, {
    name: "Slice 1 Scope Switch",
    directory,
    project: { id: "proj_slice1_scope_switch" },
    sessions: [],
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Scope Switch" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await use.locator('[data-action="custom-toggle-build-assets"]').click()
  const option = use.locator('[data-slot="custom-build-asset-option"]').filter({ hasText: "Project Only" })
  await expect(option).toBeVisible()

  await use
    .locator('[data-component="custom-build-asset-picker"]')
    .getByRole("button", { name: "Global", exact: true })
    .click()
  await enteredGlobal.promise
  await expect(option).toHaveCount(0)
  releaseGlobal.resolve()
  await expect(option).toHaveCount(0)
})

test("Slice 1 picker: disabling asset-skills withdraws Skill options without reading Skill inventory", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-skill-ext-off"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const projectSkill = {
    ...SkillAssets.info("e", "Project-scoped guidelines.\n", target),
    name: "Project Only",
    relativePath: "project-only.md",
  }
  let skillListCalls = 0

  await SkillAssets.mock(page, {
    inspect: () => ({ status: 200, json: { ...SkillAssets.facts(), target } }),
    apply: () => ({ status: 200, json: projectSkill }),
    catalog: () => {
      skillListCalls += 1
      return { assets: [projectSkill], invalid: [], target }
    },
    content: () => ({ status: 200, json: projectSkill }),
  })
  await mockWorkspace(page, {
    name: "Slice 1 Ext Off",
    directory,
    project: { id: "proj_slice1_ext_off" },
    sessions: [],
    seed: {
      tabs: [],
      storage: {
        "omnixa.web.gui-extensions.v1": [{ id: "asset-skills", enabled: false }],
      },
    },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Ext Off" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const before = skillListCalls

  await use.locator('[data-action="custom-toggle-build-assets"]').click()
  const picker = use.locator('[data-component="custom-build-asset-picker"]')
  await expect(picker).toBeVisible()
  await expect(picker.getByRole("button", { name: "Skills", exact: true })).toHaveCount(0)
  await expect(
    picker.locator('[data-slot="custom-build-asset-option"]').filter({ hasText: "Project Only" }),
  ).toHaveCount(0)
  expect(skillListCalls - before).toBe(0)
})

test("Slice 1 model rejection: after a definite 400 rejection, switching models sends the newly selected model", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const creates: unknown[] = []

  await mockWorkspace(page, {
    name: "Slice 1 Model Switch",
    directory: "/custom/slice1-model-switch",
    project: { id: "proj_slice1_model_switch" },
    sessions: [],
    seed: { tabs: [] },
    provider: provider({ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }),
    onSessionCreate(body) {
      creates.push(body.model)
      if (typeof body.model === "object" && body.model !== null && "id" in body.model && body.model.id === "beta") {
        return undefined
      }
      return {
        status: 400,
        body: Schema.encodeSync(Schema.toCodecJson(InvalidRequestError))(
          new InvalidRequestError({
            field: "model",
            kind: "meta_model_unavailable",
            message: "Selected model unavailable",
          }),
        ),
      }
    },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Model Switch" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const select = use.getByLabel("Composition model", { exact: true })

  await select.click()
  await page.getByRole("option", { name: /Alpha/ }).click()
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Build a docs assistant")
  const send = use.locator('[data-action="custom-send-build"]')
  await send.click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ id: "alpha" })
  await expect(send).toBeEnabled()
  await expect(select).toBeEnabled()

  await select.click()
  await page.getByRole("option", { name: /Beta/ }).click()
  await expect(select).toContainText("Beta")
  await send.click()

  await expect.poll(() => creates.length).toBe(2)
  expect(creates[1]).toMatchObject({ id: "beta" })
})

test("Slice 1 review: paged long history loads earlier build origin and blocks silent Profile save", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-paged-provenance"
  const sessionID = "ses_slice1_paged_provenance"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const selectedSkill = {
    kind: "skill" as const,
    relativePath: "original-docs.md",
    revision: "a".repeat(64),
    target,
    consumer: "orchestrator",
  }
  const saved = CustomProfileFixture.info("build", { name: "Docs checking", relativePath: "docs-checking.yaml" })
  const ready = CustomProfileFixture.proposal(saved)
  const [originUser, proposalAssistant] = CustomProfileFixture.history(ready, "paged")
  if (originUser?.type !== "user" || proposalAssistant?.type !== "assistant") throw new Error("Expected fixture pair")

  const rows: SessionMessageInfo[] = [
    {
      ...originUser,
      text: customBuildPrompt({
        target: "Build",
        task: "Create a docs assistant",
        directory,
        composition: initialComposeDraft("build"),
        selectedAssets: [selectedSkill],
      }),
      time: { created: 10 },
    },
  ]
  for (let index = 0; index < 45; index += 1) {
    const suffix = String(index).padStart(3, "0")
    const parentID = rows.at(-1)?.id ?? originUser.id
    rows.push({
      ...proposalAssistant,
      id: `msg_paged_assistant_${suffix}`,
      metadata: { parentID },
      time: { created: 11 + index * 3, completed: 12 + index * 3 },
      content: [{ type: "text", text: `Refinement ${index}` }],
    })
    rows.push({
      type: "user",
      id: `msg_paged_user_${suffix}`,
      time: { created: 13 + index * 3 },
      text: `Keep my selected assets; refine the wording, pass ${index}`,
    })
  }
  rows.push({
    ...proposalAssistant,
    time: { created: 11 + 45 * 3, completed: 12 + 45 * 3 },
    metadata: { parentID: rows.at(-1)?.id ?? originUser.id },
  })

  const writes: unknown[] = []
  let pagesLoaded = 0
  const history = pageMessagesFrom({ [sessionID]: rows })
  await openSession(page, {
    name: "Slice 1 Paged Provenance",
    directory,
    sessions: [{ id: sessionID, title: "Paged build history", mode: "chat", agent: "meta" }],
    profiles: [],
    pageMessages(sid, limit, before) {
      pagesLoaded += 1
      return history(sid, limit, before)
    },
    onProfileProposal: () => ({ status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(ready) }),
    onProfileApply(input) {
      writes.push(input.body)
      return CustomProfileFixture.infoAnswer(saved)
    },
  })

  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  await expect(panel.getByRole("heading", { name: saved.name })).toBeVisible()
  const diffAlert = panel.locator('[data-component="profile-selected-asset-diffs"]')
  await expect(diffAlert).toBeVisible()
  await expect(diffAlert).toContainText(selectedSkill.relativePath)
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toBeDisabled()
  expect(pagesLoaded).toBeGreaterThan(1)
  expect(writes).toEqual([])
})

test("Slice 1 review: per-candidate provenance isolates multiple build inputs and explicit empty selections", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-multi-build"
  const sessionID = "ses_slice1_multi_build"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const skillA = {
    kind: "skill" as const,
    relativePath: "original-docs.md",
    revision: "a".repeat(64),
    target,
    consumer: "orchestrator",
  }
  const skillB = {
    kind: "skill" as const,
    relativePath: "later-checklist.md",
    revision: "b".repeat(64),
    target,
    consumer: "orchestrator",
  }

  const buildEntry = (
    label: string,
    name: string,
    relativePath: string,
    ref: AssetPlacement.BuildAssetReference | undefined,
    created: number,
  ) => {
    const info = CustomProfileFixture.info("build", {
      name,
      relativePath,
      profile:
        ref && ref.kind === "skill"
          ? {
              bindings: {
                orchestrator: new Composition.Binding({
                  prompts: [],
                  commands: [],
                  skills: [Schema.decodeUnknownSync(Composition.SkillRef)(ref)],
                }),
              },
            }
          : {},
    })
    const ready = CustomProfileFixture.proposal(info)
    const [u, r] = CustomProfileFixture.history(ready, label)
    if (u?.type !== "user" || r?.type !== "assistant") throw new Error("Expected fixture pair")
    return {
      ready,
      rows: [
        {
          ...u,
          text: customBuildPrompt({
            target: "Build",
            task: `Build ${name}`,
            directory,
            composition: initialComposeDraft("build"),
            selectedAssets: ref ? [ref] : [],
          }),
          time: { created },
        },
        { ...r, agent: "meta", time: { created: created + 1, completed: created + 2 } },
      ] as const,
    }
  }

  const first = buildEntry("first", "First setup", "first.yaml", skillA, 10)
  const second = buildEntry("second", "Second setup", "second.yaml", skillB, 20)
  const empty = buildEntry("empty", "Empty setup", "empty.yaml", undefined, 30)
  const sets = [first, second, empty]

  await openSession(page, {
    name: "Slice 1 Multi Build",
    directory,
    sessions: [{ id: sessionID, title: "Multiple build inputs", mode: "chat", agent: "meta" }],
    pageMessages: pageMessagesFrom({ [sessionID]: sets.flatMap((entry) => [...entry.rows]) }),
    onProfileProposal({ messageID }) {
      const matched = sets.find((entry) => entry.rows[1].id === messageID)
      if (!matched) throw new Error(`Unexpected proposal messageID: ${messageID}`)
      return { status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(matched.ready) }
    },
  })

  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  const review = panel.getByRole("button", { name: "Review save", exact: true })
  const diffs = panel.locator('[data-component="profile-selected-asset-diffs"]')

  // Third candidate had explicit empty selection `[]` and must NOT inherit skillB or skillA.
  await expect(panel.getByRole("heading", { name: "Empty setup" })).toBeVisible()
  await expect(diffs).toHaveCount(0)
  await expect(review).toBeEnabled()

  // Switching back to First setup must evaluate against skillA only, never polluted by skillB.
  await panel.getByRole("button", { name: "First setup", exact: true }).click()
  await expect(panel.getByRole("heading", { name: "First setup" })).toBeVisible()
  await panel.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await expect(diffs).toHaveCount(0)
  await expect(review).toBeEnabled()
})

test("Slice 1 recovery: non-default model and persisted firstInputID survive 503 + reload via Send & build", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-named-model-503"
  const creates: Record<string, unknown>[] = []
  const promptIDs: string[] = []

  await mockWorkspace(page, {
    name: "Slice 1 Named Model 503",
    directory,
    project: { id: "proj_slice1_named_model_503" },
    sessions: [],
    seed: { tabs: [] },
    provider: provider({ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }),
    onSessionCreate(body, attempt) {
      creates.push(body)
      if (attempt === 1) return { status: 503, body: { message: "Acknowledgement unavailable" } }
      return undefined
    },
    onPrompt(input) {
      promptIDs.push(String(input.body.id))
    },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Named Model 503" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const select = use.getByLabel("Composition model", { exact: true })
  const send = use.locator('[data-action="custom-send-build"]')

  await select.click()
  await page.getByRole("option", { name: /Beta/ }).click()
  await expect(select).toContainText("Beta")
  await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Build my documentation assistant")
  await send.click()

  const retry = use.getByRole("button", { name: "Retry confirmation", exact: true })
  await expect(retry).toBeVisible()
  expect(creates[0]?.model).toMatchObject({ providerID: "omnixa", id: "beta" })

  const reserved = await page.evaluate(() => {
    const key = Object.keys(localStorage).find((item) => item.includes("custom.workspace.v1"))
    const raw = key ? JSON.parse(localStorage.getItem(key) ?? "{}") : {}
    return {
      firstInputID: typeof raw?.pendingStart?.firstInputID === "string" ? raw.pendingStart.firstInputID : undefined,
      modelID: typeof raw?.pendingStart?.model?.id === "string" ? raw.pendingStart.model.id : undefined,
    }
  })
  expect(reserved.firstInputID).toBeTruthy()
  expect(reserved.modelID).toBe("beta")

  // Reload without editing: model selector displays Beta (disabled), and clicking Send & build replays the exact pendingStart.
  await page.reload()
  await expect(retry).toBeVisible()
  await expect(select).toContainText("Beta")
  await expect(select.getByRole("button")).toBeDisabled()

  await send.click()
  await expect.poll(() => creates.length).toBe(2)
  await expect.poll(() => promptIDs.length).toBe(1)
  expect(creates[1]).toEqual(creates[0])
  expect(promptIDs[0]).toBe(reserved.firstInputID)
})

test("Slice 1 review: undelivered enqueued build input does not override delivered candidate provenance", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-pending-input"
  const sessionID = "ses_slice1_pending_input"
  const firstID = "msg_slice1_delivered_origin"
  const queuedID = "msg_slice1_enqueued_empty"
  const candidateID = "msg_slice1_candidate_a"
  const toolID = "call_slice1_candidate_a"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const requiredSkill = {
    kind: "skill" as const,
    relativePath: "required-guide.md",
    revision: "e".repeat(64),
    target,
    consumer: "orchestrator",
  }
  const saved = CustomProfileFixture.info("build", { name: "Docs draft", relativePath: "docs-draft.yaml" })
  const ready = CustomProfileFixture.proposal(saved)
  const originPrompt = buildFirstPromptPayload({
    sessionID,
    firstInputID: firstID,
    directory,
    text: customBuildPrompt({
      target: "Build",
      directory,
      task: "Build a docs reviewer using my chosen guide.",
      composition: initialComposeDraft("build"),
      selectedAssets: [requiredSkill],
    }),
    materials: [],
    selectedBuildAssets: [requiredSkill],
  })
  const queuedPrompt = buildFirstPromptPayload({
    sessionID,
    firstInputID: queuedID,
    directory,
    text: customBuildPrompt({
      target: "Build",
      directory,
      task: "Another build without existing assets",
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    materials: [],
    selectedBuildAssets: [],
  })
  const originRow: SessionMessageInfo = {
    type: "user",
    id: firstID,
    text: originPrompt.text,
    metadata: originPrompt.metadata,
    time: { created: 1 },
  }
  const writes: unknown[] = []

  const workspace = await openSession(page, {
    name: "Slice 1 Pending Input",
    directory,
    sessions: [{ id: sessionID, title: "Pending build source", agent: "meta", mode: "chat" }],
    pageMessages: pageMessagesFrom({ [sessionID]: [originRow] }),
    profiles: [],
    onProfileProposal: () => ({ status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(ready) }),
    onProfileApply(input) {
      writes.push(input.body)
      return CustomProfileFixture.infoAnswer(saved)
    },
  })

  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  await expect(panel.getByRole("heading", { name: "Custom Profile proposals" })).toBeVisible()

  const base = 1700000000000
  const model = { providerID: "omnixa", id: "test" }
  const profileMetadata = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson))(
    Schema.encodeSync(CustomProfileProposal.Json)(ready),
  )
  // Build B is enqueued with empty selection before A's tool result finishes; B is NOT delivered yet.
  await workspace.push([
    {
      id: "evt_slice1_r4_enqueue",
      type: "session.inbox.enqueued",
      created: base + 4,
      durable: { aggregateID: sessionID, seq: 1, version: 1 },
      data: {
        sessionID,
        inboxID: queuedID,
        item: {
          type: "user",
          delivery: "steer",
          payload: { text: queuedPrompt.text, metadata: queuedPrompt.metadata },
        },
      },
    },
    {
      id: "evt_slice1_r4_started",
      type: "session.step.started",
      created: base + 5,
      durable: { aggregateID: sessionID, seq: 2, version: 1 },
      data: { sessionID, assistantMessageID: candidateID, started: base + 2, model, agent: "meta" },
    },
    {
      id: "evt_slice1_r4_input",
      type: "session.tool.input.started",
      created: base + 6,
      durable: { aggregateID: sessionID, seq: 3, version: 1 },
      data: { sessionID, assistantMessageID: candidateID, id: toolID, name: "propose_custom_profile" },
    },
    {
      id: "evt_slice1_r4_called",
      type: "session.tool.called",
      created: base + 7,
      durable: { aggregateID: sessionID, seq: 4, version: 1 },
      data: { sessionID, assistantMessageID: candidateID, id: toolID, input: {}, executed: true },
    },
    {
      id: "evt_slice1_r4_success",
      type: "session.tool.success",
      created: base + 8,
      durable: { aggregateID: sessionID, seq: 5, version: 2 },
      data: {
        sessionID,
        assistantMessageID: candidateID,
        id: toolID,
        metadata: profileMetadata,
        content: [{ type: "text", text: "Setup proposal ready" }],
        executed: true,
      },
    },
    {
      id: "evt_slice1_r4_ended",
      type: "session.step.ended",
      created: base + 9,
      durable: { aggregateID: sessionID, seq: 6, version: 1 },
      data: {
        sessionID,
        assistantMessageID: candidateID,
        finish: "stop",
        needsContinuation: false,
        cost: 0,
        tokens: { input: 50, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    },
  ])

  await expect(panel.getByRole("heading", { name: saved.name })).toBeVisible()
  const diffAlert = panel.locator('[data-component="profile-selected-asset-diffs"]')
  await expect(diffAlert).toBeVisible()
  await expect(diffAlert).toContainText(requiredSkill.relativePath)
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toBeDisabled()
  expect(writes).toEqual([])
})

test("Slice 1 review: quoting a build prompt in ordinary chat does not clear structured selected assets", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-chat-quote"
  const sessionID = "ses_slice1_chat_quote"
  const firstID = "msg_slice1_quote_origin"
  const followID = "msg_slice1_quote_follow"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const requiredSkill = {
    kind: "skill" as const,
    relativePath: "required-guide.md",
    revision: "e".repeat(64),
    target,
    consumer: "orchestrator",
  }
  const saved = CustomProfileFixture.info("build", { name: "Docs draft", relativePath: "docs-draft.yaml" })
  const ready = CustomProfileFixture.proposal(saved)
  const originPrompt = buildFirstPromptPayload({
    sessionID,
    firstInputID: firstID,
    directory,
    text: customBuildPrompt({
      target: "Build",
      directory,
      task: "Build a docs reviewer using my chosen guide.",
      composition: initialComposeDraft("build"),
      selectedAssets: [requiredSkill],
    }),
    materials: [],
    selectedBuildAssets: [requiredSkill],
  })
  const quotedExample = customBuildPrompt({
    target: "Build",
    directory,
    task: "Example from another task",
    composition: initialComposeDraft("build"),
    selectedAssets: [],
  })
  const [, proposalAssistant] = CustomProfileFixture.history(ready, "quote")
  if (proposalAssistant?.type !== "assistant") throw new Error("Expected assistant fixture")

  const rows: SessionMessageInfo[] = [
    { type: "user", id: firstID, text: originPrompt.text, metadata: originPrompt.metadata, time: { created: 1 } },
    {
      ...proposalAssistant,
      id: "msg_slice1_quote_ack",
      agent: "meta",
      metadata: { parentID: firstID },
      time: { created: 2, completed: 3 },
      content: [{ type: "text", text: "I will keep that guide." }],
    },
    {
      type: "user",
      id: followID,
      text: `Keep the asset I selected. For wording only, follow this example:\n\n${quotedExample}`,
      time: { created: 4 },
    },
    {
      ...proposalAssistant,
      id: "msg_slice1_quote_candidate",
      agent: "meta",
      metadata: { parentID: followID },
      time: { created: 5, completed: 6 },
    },
  ]
  const writes: unknown[] = []

  await openSession(page, {
    name: "Slice 1 Chat Quote",
    directory,
    sessions: [{ id: sessionID, title: "Review follow-up", mode: "chat", agent: "meta" }],
    pageMessages: pageMessagesFrom({ [sessionID]: rows }),
    profiles: [],
    onProfileProposal: () => ({ status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(ready) }),
    onProfileApply(input) {
      writes.push(input.body)
      return CustomProfileFixture.infoAnswer(saved)
    },
  })

  await openSidePanel(page, "Custom Profile proposals")
  const panel = page.locator('[data-component="profile-proposals-panel"]')
  await expect(panel.getByRole("heading", { name: saved.name })).toBeVisible()
  const diffAlert = panel.locator('[data-component="profile-selected-asset-diffs"]')
  await expect(diffAlert).toBeVisible()
  await expect(diffAlert).toContainText(requiredSkill.relativePath)
  await expect(panel.getByRole("button", { name: "Review save", exact: true })).toBeDisabled()
  expect(writes).toEqual([])
})

test("Slice 1 recovery: target selection locks while a 503 build create is pending and unlocks on definite rejection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice1-lock-target"
  const prompts: Record<string, unknown>[] = []
  let attempt = 0

  await mockWorkspace(page, {
    name: "Slice 1 Target Lock",
    directory,
    project: { id: "proj_slice1_target_lock" },
    sessions: [],
    seed: { tabs: [] },
    onSessionCreate() {
      attempt += 1
      if (attempt === 1) return { status: 503, body: { message: "Create acknowledgement unavailable" } }
      if (attempt === 2) {
        return {
          status: 400,
          body: Schema.encodeSync(Schema.toCodecJson(InvalidRequestError))(
            new InvalidRequestError({ message: "Selected model unavailable" }),
          ),
        }
      }
      return undefined
    },
    onPrompt(input) {
      prompts.push(input.body)
    },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Target Lock" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  const plan = use.getByRole("button", { name: /^Plan\b/ })
  const send = use.locator('[data-action="custom-send-build"]')

  const goal = use.getByRole("textbox", { name: "Task instructions", exact: true })
  await goal.fill("Prepare a reusable documentation assistant.")
  await send.click()

  // After uncertain 503, Plan target card is locked so the UI cannot display Plan while retrying Build.
  const retry = use.getByRole("button", { name: "Retry confirmation", exact: true })
  await expect(retry).toBeEnabled()
  await expect(plan).toBeDisabled()
  await goal.fill("   ")
  await expect(send).toBeDisabled()
  await expect(retry).toBeDisabled()
  await goal.fill("Prepare a reusable documentation assistant.")
  await expect(retry).toBeEnabled()

  // After a definite 400 rejection clears pendingStart, target selection unlocks and switches cleanly to Plan.
  await send.click()
  await expect(plan).toBeEnabled()
  await plan.click()
  await expect(plan).toHaveAttribute("aria-pressed", "true")
  await send.click()

  await expect.poll(() => prompts.length).toBe(1)
  const submittedText = String(prompts[0]?.text)
  expect(submittedText.split("\n")[0]).toContain("for Plan.")
  expect(submittedText).toContain('"id": "plan"')
})

for (const change of ["revision update", "removal"] as const) {
  test(`Slice 1 recovery: external Profile ${change} after 503 reload does not silently replace pending build via Send & build`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1500, height: 1000 })
    const directory = "/custom/slice1-profile-drift"
    const relativePath = "team/drafting.yaml"
    const revA = "a".repeat(64)
    const revB = "c".repeat(64)
    const profileA = CustomProfileFixture.info("build", {
      name: "Docs Team",
      relativePath,
      revision: revA,
      description: "Original build root profile",
    })
    const profileB = CustomProfileFixture.info("plan", {
      name: "Docs Team",
      relativePath,
      revision: revB,
      description: "Externally updated plan root profile",
    })
    let profiles = [profileA]
    const creates: Record<string, unknown>[] = []
    const prompts: Record<string, unknown>[] = []

    await mockWorkspace(page, {
      name: "Slice 1 Profile Drift",
      directory,
      project: { id: "proj_slice1_profile_drift" },
      sessions: [],
      profiles: () => profiles,
      seed: { tabs: [] },
      onSessionCreate(body, attempt) {
        creates.push(body)
        if (attempt === 1) return { status: 503, body: { message: "Create acknowledgement unavailable" } }
        return undefined
      },
      onPrompt(input) {
        prompts.push(input.body)
      },
    })

    await page.goto("/")
    await selectGlobalMode(page, "Custom")
    await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 1 Profile Drift" }).click()
    const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
    const card = use.getByRole("button", { name: /Docs Team/ })
    await card.click()
    await expect(card).toHaveAttribute("aria-pressed", "true")
    await use.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Refine our docs reviewer setup")
    const send = use.locator('[data-action="custom-send-build"]')
    await send.click()

    await expect(use.getByRole("button", { name: "Retry confirmation", exact: true })).toBeVisible()
    const reserved = await page.evaluate(() => {
      const key = Object.keys(localStorage).find((item) => item.includes("custom.workspace.v1"))
      const raw = key ? JSON.parse(localStorage.getItem(key) ?? "{}") : {}
      return {
        firstInputID: typeof raw?.pendingStart?.firstInputID === "string" ? raw.pendingStart.firstInputID : undefined,
        text: typeof raw?.pendingStart?.text === "string" ? raw.pendingStart.text : "",
      }
    })
    expect(reserved.firstInputID).toBeTruthy()
    expect(reserved.text).toContain(revA)
    expect(reserved.text).toContain('"id": "build"')

    profiles = change === "revision update" ? [profileB] : []
    const reread = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        response.request().method() === "GET" &&
        url.origin === SERVER &&
        url.pathname === "/custom-profile/content" &&
        url.searchParams.get("path") === relativePath &&
        url.searchParams.get("directory") === directory
      )
    })
    await page.reload()
    expect((await reread).status()).toBe(change === "revision update" ? 200 : 404)
    await expect(use.getByRole("button", { name: "Retry confirmation", exact: true })).toBeEnabled()
    if (change === "revision update") await expect(card).toBeDisabled()
    if (change === "removal") await expect(card).toHaveCount(0)
    await expect(send).toBeEnabled()
    await send.click()
    await expect.poll(() => creates.length).toBe(2)
    await expect.poll(() => prompts.length).toBe(1)
    expect(creates[1]).toEqual(creates[0])
    expect(prompts[0]?.id).toBe(reserved.firstInputID)
    expect(String(prompts[0]?.text)).toBe(reserved.text)
    expect(String(prompts[0]?.text)).toContain(revA)
    expect(String(prompts[0]?.text)).not.toContain(revB)
    expect(String(prompts[0]?.text)).not.toContain('"id": "plan"')
  })
}

test("Slice 2 workshop: single-page inline review handles first dependency lost-reply recovery, second dependency CAS conflict, and Profile save", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-workshop-inline"
  const sessionID = "ses_slice2_workshop_inline"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const stable = {
    ...SkillAssets.info("a", SkillAssets.body("Stable").content, target),
    ...SkillAssets.body("Stable"),
    relativePath: "Stable.md",
  }
  const conflictCurrent = {
    ...SkillAssets.info("b", "External edit before CAS", target),
    ...SkillAssets.body("Conflicting"),
    content: "External edit before CAS",
    relativePath: "Conflicting.md",
  }
  const conflictSaved = {
    ...SkillAssets.info("c", SkillAssets.body("Conflicting").content, target),
    ...SkillAssets.body("Conflicting"),
    relativePath: "Conflicting.md",
  }
  const dependencies = ["Stable", "Conflicting"].map((name) =>
    Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
      kind: "skill",
      scope: "project",
      consumer: "orchestrator",
      candidate: { ...SkillAssets.body(name), triggers: [], tags: [], relativePath: name + ".md" },
      source: { messageID: "msg_skill_s2_" + name + "_assistant", id: "call_skill_s2_" + name },
    }),
  )
  const savedProfile = CustomProfileFixture.info("build", {
    name: "Workshop Team",
    relativePath: "team/workshop.yaml",
    revision: "d".repeat(64),
  })
  const pendingBoth = CustomProfileFixture.proposal(savedProfile, dependencies, true)
  const pendingSecond = Schema.decodeUnknownSync(CustomProfileProposal.Json)({
    ...Schema.encodeSync(CustomProfileProposal.Output)(pendingBoth),
    pendingDependencies: [{ dependency: dependencies[1], reason: "not_saved" }],
  })
  const readyProfile = CustomProfileFixture.proposal(savedProfile, dependencies, false)

  const state = { stableSaved: false, conflictSaved: false }
  const profileWrites: (typeof CustomProfileApplyPayload.Type)[] = []
  const savedProfiles: CustomProfile.Info[] = []
  const buildUser: SessionMessageInfo = {
    id: "msg_s2_build_user",
    type: "user",
    time: { created: 1700000000001 },
    text: customBuildPrompt({
      target: "Build",
      task: "Build a two-skill workshop team",
      directory,
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
  }

  const api = await SkillAssets.mock(page, {
    inspect(input) {
      const request = Schema.decodeUnknownSync(
        Schema.Struct({ candidate: Schema.Struct({ relativePath: Schema.String }) }),
      )(input.body)
      return { status: 200, json: { ...SkillAssets.facts(request.candidate.relativePath), target } }
    },
    apply(input) {
      const parsed = Schema.decodeUnknownSync(
        Schema.Struct({
          candidate: Schema.Struct({ relativePath: Schema.String }),
          overwrite: Schema.optional(Schema.Boolean),
        }),
      )(input.body)
      if (parsed.candidate.relativePath === stable.relativePath) {
        state.stableSaved = true
        return { status: 200, json: stable, disconnect: true }
      }
      if (!parsed.overwrite) {
        return {
          status: 409,
          json: new ConflictError({ resource: conflictCurrent.relativePath, message: "Changed before CAS" }),
        }
      }
      state.conflictSaved = true
      return { status: 200, json: conflictSaved }
    },
    catalog: () => ({
      assets: [...(state.stableSaved ? [stable] : []), state.conflictSaved ? conflictSaved : conflictCurrent],
      invalid: [],
      target,
    }),
    content: (url) => ({
      status: 200,
      json:
        url.searchParams.get("path") === stable.relativePath
          ? stable
          : state.conflictSaved
            ? conflictSaved
            : conflictCurrent,
    }),
  })

  await openSession(page, {
    name: "Slice 2 Workshop Inline",
    directory,
    sessions: [{ id: sessionID, title: "Workshop Build", mode: "chat", agent: "meta" }],
    profiles: () => savedProfiles,
    pageMessages: pageMessagesFrom({
      [sessionID]: [
        buildUser,
        ...SkillAssets.history("s2_Stable", SkillAssets.body("Stable"), {
          ...SkillAssets.facts(stable.relativePath),
          target,
        }),
        ...SkillAssets.history("s2_Conflicting", SkillAssets.body("Conflicting"), {
          ...SkillAssets.facts(conflictCurrent.relativePath),
          target,
        }),
        ...CustomProfileFixture.history(pendingBoth, "s2_inline"),
      ],
    }),
    onProfileProposal: () => ({
      status: 200,
      body: Schema.encodeSync(CustomProfileProposal.Json)(
        state.conflictSaved ? readyProfile : state.stableSaved ? pendingSecond : pendingBoth,
      ),
    }),
    onProfileApply(input) {
      profileWrites.push(input.body)
      savedProfiles.push(savedProfile)
      return CustomProfileFixture.infoAnswer(savedProfile)
    },
    onProfileList: () => CustomProfileFixture.listAnswer(savedProfiles),
    onProfileContent: () => CustomProfileFixture.infoAnswer(savedProfile),
  })

  await openSidePanel(page, "Agent Workshop")
  const workshop = page.locator('[data-component="custom-workshop-panel"]')
  await expect(workshop).toBeVisible()
  await expect(workshop.getByText("Build a two-skill workshop team", { exact: true })).toBeVisible()

  // Blueprint vs Advanced view toggle shows engineering metadata only in Advanced mode.
  await expect(workshop.locator('[data-component="workshop-asset-advanced"]')).toHaveCount(0)
  await workshop.getByRole("button", { name: "Advanced", exact: true }).click()
  await expect(workshop.locator('[data-component="workshop-asset-advanced"]')).toContainText("propose_skill_asset")
  await workshop.getByRole("button", { name: "Blueprint", exact: true }).click()
  await expect(workshop.locator('[data-component="workshop-asset-advanced"]')).toHaveCount(0)

  // Focus first dependency inline from the embedded Profile review (stays in Agent Workshop).
  const inlineProfile = workshop.locator('[data-component="workshop-inline-profile-review"]')
  const inlineAsset = workshop.locator('[data-component="workshop-inline-asset-review"]')
  await inlineProfile
    .getByText("skill: Stable — Stable.md", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Review dependency candidate", exact: true })
    .click()
  await expect(workshop).toBeVisible()
  await inlineAsset.getByRole("button", { name: "Review save", exact: true }).click()
  await inlineAsset.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect(inlineAsset.locator('[data-component="skill-save-result"]')).toBeVisible()
  expect(api.calls).toHaveLength(1)

  // Reload and reopen Agent Workshop: lost-reply reconciles via read-only GET without duplicate apply.
  const stableRead = page.waitForResponse((response) => {
    const url = new URL(response.url())
    return (
      response.request().method() === "GET" &&
      url.pathname === "/skill-asset/content" &&
      url.searchParams.get("path") === stable.relativePath
    )
  })
  await page.reload()
  await openSidePanel(page, "Agent Workshop")
  await workshop
    .getByRole("group", { name: "Proposed assets", exact: true })
    .getByRole("button", { name: "skill: Stable", exact: true })
    .click()
  await expect(inlineAsset.locator('[data-component="skill-save-result"]')).toBeVisible()
  expect((await stableRead).status()).toBe(200)
  expect(api.calls).toHaveLength(1)

  // Refresh Profile inline, focus second dependency inline, hit 409 CAS conflict, and confirm overwrite inline.
  await inlineProfile.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await inlineProfile
    .getByText("skill: Conflicting — Conflicting.md", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Review dependency candidate", exact: true })
    .click()
  await inlineAsset.getByRole("button", { name: "Review save", exact: true }).click()
  await inlineAsset.getByRole("button", { name: "Save skill", exact: true }).click()
  const overwriteGroup = inlineAsset.getByRole("group", { name: "Confirm skill replacement", exact: true })
  await expect(overwriteGroup).toContainText(conflictCurrent.content)
  await overwriteGroup.getByRole("button", { name: "Replace skill", exact: true }).click()
  await expect(inlineAsset.locator('[data-component="skill-save-result"]')).toBeVisible()
  expect(api.calls).toHaveLength(3)

  // Refresh Profile inline -> Ready -> Save Profile inline on the exact same Workshop page.
  await inlineProfile.getByRole("button", { name: "Refresh dependencies", exact: true }).click()
  await inlineProfile.getByRole("button", { name: "Review save", exact: true }).click()
  await inlineProfile.getByRole("button", { name: "Save Custom Profile", exact: true }).click()
  await expect(inlineProfile.locator('[data-component="profile-save-result"]')).toBeVisible()
  expect(profileWrites).toHaveLength(1)
  expect(profileWrites[0]?.candidate.relativePath).toBe(savedProfile.relativePath)

  // Handoff to Compose from inline Workshop review opens the saved Profile.
  await inlineProfile.getByRole("button", { name: "Open in Compose", exact: true }).click()
  await expectPath(page, "/mode/custom")
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  await expect(compose).toBeVisible()
  await expect(compose.getByLabel("Profile name")).toHaveValue(savedProfile.name)
})

test("Slice 2 workshop: auto-open runs only for newly arriving proposals in explicit build sessions and respects dismissal", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-auto-open"
  const chatID = "ses_slice2_ordinary_chat"
  const historyBuildID = "ses_slice2_history_build"
  const liveBuildID = "ses_slice2_live_build"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const buildModel = { providerID: "test-provider", id: "test-model" }
  const usage = { input: 50, output: 10, reasoning: 0, cache: { read: 0, write: 0 } }

  const makeBuildUser = (id: string, task: string): SessionMessageInfo => ({
    id,
    type: "user",
    time: { created: 1700000000001 },
    text: customBuildPrompt({
      target: "Build",
      task,
      directory,
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
  })

  const workspace = await openSession(page, {
    name: "Slice 2 Auto Open",
    directory,
    sessions: [
      { id: chatID, title: "Ordinary Chat Meta", mode: "chat", agent: "meta" },
      { id: historyBuildID, title: "Historical Build", mode: "chat", agent: "meta" },
      { id: liveBuildID, title: "Live Build", mode: "chat", agent: "meta" },
    ],
    pageMessages: pageMessagesFrom({
      [chatID]: [{ id: "msg_chat_u1", type: "user", time: { created: 1 }, text: "Just chatting in Meta" }],
      [historyBuildID]: [
        makeBuildUser("msg_hist_u1", "Already completed build"),
        ...SkillAssets.history("s2_hist", SkillAssets.body("HistoricalSkill"), {
          ...SkillAssets.facts("HistoricalSkill.md"),
          target,
        }),
      ],
      [liveBuildID]: [makeBuildUser("msg_live_u1", "Live workshop build")],
    }),
  })

  const workshop = page.locator('[data-component="custom-workshop-panel"]')

  // 1. Ordinary Chat/Meta session receiving a live proposal NEVER auto-opens Agent Workshop.
  await workspace.push([
    {
      id: "evt_chat_step_start",
      type: "session.step.started",
      created: 1700000001000,
      durable: { aggregateID: chatID, seq: 1, version: 1 },
      data: {
        sessionID: chatID,
        assistantMessageID: "msg_chat_a1",
        agent: "meta",
        model: buildModel,
        started: 1700000001000,
      },
    },
    {
      id: "evt_chat_tool_start",
      type: "session.tool.input.started",
      created: 1700000001001,
      durable: { aggregateID: chatID, seq: 2, version: 1 },
      data: { sessionID: chatID, assistantMessageID: "msg_chat_a1", id: "call_chat_1", name: "propose_skill_asset" },
    },
    {
      id: "evt_chat_tool_call",
      type: "session.tool.called",
      created: 1700000001002,
      durable: { aggregateID: chatID, seq: 3, version: 1 },
      data: {
        sessionID: chatID,
        assistantMessageID: "msg_chat_a1",
        id: "call_chat_1",
        input: SkillAssets.body("ChatSkill"),
        executed: true,
      },
    },
    {
      id: "evt_chat_tool_ok",
      type: "session.tool.success",
      created: 1700000001003,
      durable: { aggregateID: chatID, seq: 4, version: 2 },
      data: {
        sessionID: chatID,
        assistantMessageID: "msg_chat_a1",
        id: "call_chat_1",
        metadata: { ...SkillAssets.facts("ChatSkill.md"), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_chat_step_end",
      type: "session.step.ended",
      created: 1700000001004,
      durable: { aggregateID: chatID, seq: 5, version: 1 },
      data: {
        sessionID: chatID,
        assistantMessageID: "msg_chat_a1",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
  ])
  await expect(page.getByText("Just chatting in Meta")).toBeVisible()
  await expect(workshop).toHaveCount(0)

  // 2. Historical reopen of an explicit build session with existing proposals NEVER auto-opens Agent Workshop.
  await page.goto(sessionHref(historyBuildID))
  await expect(page.getByText("Already completed build")).toBeVisible()
  await expect(workshop).toHaveCount(0)

  // 3. Explicit build session auto-opens Agent Workshop when a new proposal arrives live.
  await page.goto(sessionHref(liveBuildID))
  await expect(page.getByText("Live workshop build")).toBeVisible()
  await expect(workshop).toHaveCount(0)

  await workspace.push([
    {
      id: "evt_live_step1_start",
      type: "session.step.started",
      created: 1700000002000,
      durable: { aggregateID: liveBuildID, seq: 1, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a1",
        agent: "meta",
        model: buildModel,
        started: 1700000002000,
      },
    },
    {
      id: "evt_live_tool1_start",
      type: "session.tool.input.started",
      created: 1700000002001,
      durable: { aggregateID: liveBuildID, seq: 2, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a1",
        id: "call_live_1",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_live_tool1_call",
      type: "session.tool.called",
      created: 1700000002002,
      durable: { aggregateID: liveBuildID, seq: 3, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a1",
        id: "call_live_1",
        input: SkillAssets.body("FirstLive"),
        executed: true,
      },
    },
    {
      id: "evt_live_tool1_ok",
      type: "session.tool.success",
      created: 1700000002003,
      durable: { aggregateID: liveBuildID, seq: 4, version: 2 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a1",
        id: "call_live_1",
        metadata: { ...SkillAssets.facts("FirstLive.md"), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_live_step1_end",
      type: "session.step.ended",
      created: 1700000002004,
      durable: { aggregateID: liveBuildID, seq: 5, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a1",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
  ])
  await expect(workshop).toBeVisible()
  await expect(
    workshop
      .getByRole("group", { name: "Proposed assets", exact: true })
      .getByRole("button", { name: "skill: FirstLive", exact: true }),
  ).toBeVisible()

  // 4. Closing Agent Workshop records dismissal; a second live proposal does NOT force-reopen it.
  await page
    .locator("#review-panel")
    .getByRole("tab", { name: "Agent Workshop", exact: true })
    .locator("..")
    .getByRole("button", { name: "Close tab", exact: true })
    .click()
  await expect(workshop).toHaveCount(0)

  await workspace.push([
    {
      id: "evt_live_step2_start",
      type: "session.step.started",
      created: 1700000003000,
      durable: { aggregateID: liveBuildID, seq: 6, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a2",
        agent: "meta",
        model: buildModel,
        started: 1700000003000,
      },
    },
    {
      id: "evt_live_tool2_start",
      type: "session.tool.input.started",
      created: 1700000003001,
      durable: { aggregateID: liveBuildID, seq: 7, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a2",
        id: "call_live_2",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_live_tool2_call",
      type: "session.tool.called",
      created: 1700000003002,
      durable: { aggregateID: liveBuildID, seq: 8, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a2",
        id: "call_live_2",
        input: SkillAssets.body("SecondLive"),
        executed: true,
      },
    },
    {
      id: "evt_live_tool2_ok",
      type: "session.tool.success",
      created: 1700000003003,
      durable: { aggregateID: liveBuildID, seq: 9, version: 2 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a2",
        id: "call_live_2",
        metadata: { ...SkillAssets.facts("SecondLive.md"), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_live_step2_end",
      type: "session.step.ended",
      created: 1700000003004,
      durable: { aggregateID: liveBuildID, seq: 10, version: 1 },
      data: {
        sessionID: liveBuildID,
        assistantMessageID: "msg_live_a2",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
  ])
  await expect(workshop).toHaveCount(0)
})

test("Slice 2 pluggability: disabling skill-proposals blocks Workshop writes, and disabling custom-workshop preserves manual Custom flows", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-pluggability"
  const sessionID = "ses_slice2_no_review"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const savedProfile = CustomProfileFixture.info("build", {
    name: "Preserved Team",
    relativePath: "team/preserved.yaml",
  })

  // Part A: skill-proposals disabled -> Agent Workshop opens read-only with explicit unavailability notice & zero write controls.
  await openSession(page, {
    name: "Slice 2 No Review",
    directory,
    sessions: [{ id: sessionID, title: "Build without skill-proposals", mode: "chat", agent: "meta" }],
    pageMessages: pageMessagesFrom({
      [sessionID]: [
        {
          id: "msg_s2_no_rev_u",
          type: "user",
          time: { created: 1 },
          text: customBuildPrompt({
            target: "Build",
            task: "Build safely without proposals extension",
            directory,
            composition: initialComposeDraft("build"),
            selectedAssets: [],
          }),
          metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
        },
        ...SkillAssets.history("s2_no_rev", SkillAssets.body("ReadOnlySkill"), {
          ...SkillAssets.facts("ReadOnlySkill.md"),
          target,
        }),
      ],
    }),
    seed: {
      storage: {
        "omnixa.web.gui-extensions.v1": [{ id: "skill-proposals", enabled: false }],
      },
    },
  })

  await openSidePanel(page, "Agent Workshop")
  const workshop = page.locator('[data-component="custom-workshop-panel"]')
  await expect(workshop).toBeVisible()
  await expect(workshop.locator('[data-component="workshop-review-unavailable"]')).toBeVisible()
  await expect(workshop.locator('[data-component="workshop-inline-asset-review"]')).toHaveCount(0)
  await expect(workshop.getByRole("button", { name: "Review save", exact: true })).toHaveCount(0)

  // Part B: custom-workshop disabled -> Send & build withdraws from Custom Use Home while saved Profiles and manual Compose remain intact.
  await page.evaluate(() => {
    localStorage.setItem("omnixa.web.gui-extensions.v1", JSON.stringify([{ id: "custom-workshop", enabled: false }]))
  })
  await mockWorkspace(page, {
    name: "Slice 2 Workshop Off",
    directory,
    project: { id: "proj_slice2_workshop_off" },
    sessions: [],
    profiles: [savedProfile],
    seed: {
      tabs: [],
      storage: {
        "omnixa.web.gui-extensions.v1": [{ id: "custom-workshop", enabled: false }],
      },
    },
  })
  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Slice 2 Workshop Off" }).click()
  const use = page.getByRole("region", { name: "Start a Custom task", exact: true })
  await expect(use.getByRole("button", { name: /Preserved Team/ })).toBeVisible()
  await expect(use.locator('[data-action="custom-send-build"]')).toHaveCount(0)
  await expect(use.locator('[data-action="custom-toggle-build-assets"]')).toHaveCount(0)
  await expect(use.getByRole("button", { name: "Preview & start task", exact: true })).toBeVisible()
  await expect(use.getByRole("button", { name: "Discuss in Chat", exact: true })).toBeVisible()
  await page.getByRole("tab", { name: "Compose", exact: true }).click()
  await expect(page.getByRole("region", { name: "Custom composition", exact: true })).toBeVisible()
})

test("Slice 2 tuning: Profile-backed sessions detect on-disk revision drift and temporary snapshots save as new without mutating history", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-tuning"
  const profileSessionID = "ses_slice2_profile_session"
  const tempSessionID = "ses_slice2_temp_session"
  const revOld = "a".repeat(64)
  const revNew = "b".repeat(64)
  const profilePath = "team/tunable.yaml"
  const latestProfile = CustomProfileFixture.info("plan", {
    name: "Tunable Team Latest",
    description: "Updated on disk with plan root",
    relativePath: profilePath,
    revision: revNew,
  })

  const makeSnapshot = (sessionID: string, withProfile: boolean) =>
    new Composition.SnapshotV2({
      version: 2,
      sessionID,
      digest: Composition.Digest.make(revOld),
      createdAt: 1700000000000,
      ...(withProfile ? { profilePath, profileRevision: Composition.Revision.make(revOld) } : {}),
      data: new Composition.SnapshotDataV2({
        root: new Composition.BuiltinRoot({
          source: "builtin",
          id: "build",
          revision: Composition.Revision.make(revOld),
        }),
        agents: [],
        executors: [],
        bindings: {},
        instructions: [],
        prompts: [],
        skills: [],
        tools: new Composition.SnapshotToolInfo({
          fingerprints: [],
          catalogDigest: Composition.Digest.make(revOld),
          catalog: [],
        }),
      }),
    })

  await openSession(page, {
    name: "Slice 2 Tuning",
    directory,
    sessions: [
      { id: profileSessionID, title: "Profile-backed run", mode: "custom", agent: "build" },
      { id: tempSessionID, title: "Temporary snapshot run", mode: "custom", agent: "build" },
    ],
    profiles: [latestProfile],
    compositions: {
      [profileSessionID]: makeSnapshot(profileSessionID, true),
      [tempSessionID]: makeSnapshot(tempSessionID, false),
    },
    onProfileContent: () => CustomProfileFixture.infoAnswer(latestProfile),
  })

  // 1. Profile-backed session whose Profile changed on disk displays explicit conflict choices.
  await openSidePanel(page, "Team configuration")
  const panel = page.locator('[data-component="session-composition-panel"]')
  await expect(panel).toBeVisible()
  await panel.locator('[data-action="composition-tune-profile"]').click()
  const conflict = panel.locator('[data-component="composition-tune-conflict"]')
  await expect(conflict).toBeVisible()
  await expect(conflict.locator('[data-action="composition-open-latest-profile"]')).toBeVisible()
  await expect(conflict.locator('[data-action="composition-draft-from-snapshot"]')).toBeVisible()

  // Choosing "Open latest Profile" loads the authoritative on-disk Profile in Compose without mutating history.
  await conflict.locator('[data-action="composition-open-latest-profile"]').click()
  await expectPath(page, "/mode/custom")
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  await expect(compose).toBeVisible()
  await expect(compose.getByLabel("Profile name")).toHaveValue(latestProfile.name)

  // 2. Temporary snapshot session shows MCP transport notice and opens as a new unsaved Compose draft.
  await page.goto(sessionHref(tempSessionID))
  await openSidePanel(page, "Team configuration")
  await expect(panel).toBeVisible()
  await expect(panel.locator('[data-action="composition-tune-profile"]')).toHaveCount(0)
  await expect(panel.getByText(/MCP transport/i)).toBeVisible()
  await panel.locator('[data-action="composition-save-snapshot-as-new"]').click()
  await expectPath(page, "/mode/custom")
  await expect(compose).toBeVisible()
  await expect(compose.getByLabel("Profile name")).toHaveValue("")
})

test("Slice 2 workshop: selecting an unloaded dependency loads it via paging and never falls back to saving another asset", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-unloaded-dep"
  const sessionID = "ses_slice2_unloaded_dep"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const requiredDep = Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
    kind: "skill",
    scope: "project",
    consumer: "orchestrator",
    candidate: { ...SkillAssets.body("Required"), triggers: [], tags: [], relativePath: "Required.md" },
    source: { messageID: "msg_skill_s2req_Required_assistant", id: "call_skill_s2req_Required" },
  })
  const absentDep = Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
    kind: "skill",
    scope: "project",
    consumer: "orchestrator",
    candidate: { ...SkillAssets.body("MissingOnly"), triggers: [], tags: [], relativePath: "MissingOnly.md" },
    source: { messageID: "msg_skill_never_existed", id: "call_skill_never_existed" },
  })
  const proposal = CustomProfileFixture.proposal(
    CustomProfileFixture.info("build", { name: "Paged Dependency Team" }),
    [requiredDep, absentDep],
    true,
  )
  const proposalAssistant = CustomProfileFixture.history(proposal, "s2_dep_paged").at(-1)
  if (!proposalAssistant || proposalAssistant.type !== "assistant") throw new Error("Expected assistant proposal")

  const makeBuild = (id: string, created: number): SessionMessageInfo => ({
    id,
    type: "user",
    time: { created },
    text: customBuildPrompt({
      target: "Build",
      task: "Review exact dependency only",
      directory,
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
  })
  const makeSkill = (key: string, name: string, created: number) =>
    SkillAssets.history(key, SkillAssets.body(name), { ...SkillAssets.facts(`${name}.md`), target }).map(
      (row, index) => ({
        ...row,
        time: { created: created + index, ...(index ? { completed: created + index + 1 } : {}) },
      }),
    )
  const middle: SessionMessageInfo[] = Array.from({ length: 56 }, (_, index) => ({
    id: `msg_s2_mid_${String(index).padStart(3, "0")}`,
    type: "user",
    time: { created: 20 + index },
    text: `Middle turn ${index}`,
  }))
  const rows: SessionMessageInfo[] = [
    makeBuild("msg_s2_dep_seed", 1),
    ...makeSkill("s2req_Required", "Required", 5),
    ...middle,
    ...makeSkill("s2req_Unrelated", "Unrelated", 100),
    makeBuild("msg_s2_dep_latest", 110),
    { ...proposalAssistant, time: { created: 111, completed: 112 } },
  ]
  const basePage = pageMessagesFrom({ [sessionID]: rows })
  const pagesLoaded: string[][] = []
  const writes: string[] = []

  await SkillAssets.mock(page, {
    inspect(input) {
      const request = Schema.decodeUnknownSync(
        Schema.Struct({ candidate: Schema.Struct({ relativePath: Schema.String }) }),
      )(input.body)
      return { status: 200, json: { ...SkillAssets.facts(request.candidate.relativePath), target } }
    },
    apply(call) {
      const body = Schema.decodeUnknownSync(
        Schema.Struct({
          candidate: Schema.Struct({ relativePath: Schema.String, name: Schema.String, content: Schema.String }),
        }),
      )(call.body)
      writes.push(body.candidate.relativePath)
      return {
        status: 200,
        json: {
          ...SkillAssets.info("a", body.candidate.content, target),
          ...SkillAssets.body(body.candidate.name),
          relativePath: body.candidate.relativePath,
        },
      }
    },
  })

  await openSession(page, {
    name: "Slice 2 Unloaded Dep",
    directory,
    sessions: [{ id: sessionID, title: "Paged Dependency Build", mode: "chat", agent: "meta" }],
    pageMessages(id, limit, before) {
      const value = basePage(id, limit, before)
      pagesLoaded.push(value.items.map((item) => item.id))
      return value
    },
    onProfileProposal: () => ({ status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(proposal) }),
  })

  await openSidePanel(page, "Agent Workshop")
  const workshop = page.locator('[data-component="custom-workshop-panel"]')
  const profile = workshop.locator('[data-component="workshop-inline-profile-review"]')
  const inlineAsset = workshop.locator('[data-component="workshop-inline-asset-review"]')
  expect(pagesLoaded.flat()).not.toContain(requiredDep.source.messageID)

  // 1. Selecting an absent dependency shows missing alert and exposes zero write buttons for Unrelated.md.
  await profile
    .getByText("skill: MissingOnly — MissingOnly.md", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Review dependency candidate", exact: true })
    .click()
  await expect(workshop.locator('[data-component="workshop-dependency-missing"]')).toBeVisible()
  await expect(inlineAsset).toHaveCount(0)
  expect(writes).toEqual([])

  // 2. Selecting Required.md resolves the loaded source candidate and saves ONLY Required.md (never Unrelated.md).
  await profile
    .getByText("skill: Required — Required.md", { exact: true })
    .locator("..")
    .getByRole("button", { name: "Review dependency candidate", exact: true })
    .click()
  await expect(
    workshop
      .getByRole("group", { name: "Proposed assets", exact: true })
      .getByRole("button", { name: "skill: Required", exact: true }),
  ).toHaveAttribute("aria-pressed", "true")
  await inlineAsset.getByRole("button", { name: "Review save", exact: true }).click()
  await inlineAsset.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect.poll(() => writes).toEqual(["Required.md"])
})

test("Slice 2 workshop: paging older history, widening after narrow completion, and plain Chat idle never steal focus or preload unused panels", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-focus-and-idle"
  const pagingID = "ses_slice2_paging"
  const narrowID = "ses_slice2_narrow"
  const chatID = "ses_slice2_plain_idle"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const buildModel = { providerID: "test-provider", id: "test-model" }
  const usage = { input: 50, output: 10, reasoning: 0, cache: { read: 0, write: 0 } }
  const loadedModules: string[] = []

  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname
    if (pathname.endsWith("/custom-workshop/panel.tsx") || pathname.endsWith("/skill-proposals/profile-panel.tsx")) {
      loadedModules.push(pathname)
    }
  })

  const makeBuild = (id: string, created: number): SessionMessageInfo => ({
    id,
    type: "user",
    time: { created },
    text: customBuildPrompt({
      target: "Build",
      task: "Check focus and idle boundaries",
      directory,
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
  })
  const middle: SessionMessageInfo[] = Array.from({ length: 56 }, (_, index) => ({
    id: `msg_s2_hist_${String(index).padStart(3, "0")}`,
    type: "user",
    time: { created: 20 + index },
    text: `Earlier turn ${index}`,
  }))
  const pagingRows: SessionMessageInfo[] = [
    makeBuild("msg_s2_hist_start", 1),
    ...SkillAssets.history("s2_archive", SkillAssets.body("ArchiveSkill"), {
      ...SkillAssets.facts("ArchiveSkill.md"),
      target,
    }).map((row, index) => ({ ...row, time: { created: 5 + index, ...(index ? { completed: 6 + index } : {}) } })),
    ...middle,
    makeBuild("msg_s2_hist_latest", 100),
  ]

  const baseMessages = pageMessagesFrom({
    [chatID]: [{ id: "msg_s2_plain_u1", type: "user", time: { created: 1 }, text: "Plain chat only" }],
    [pagingID]: pagingRows,
    [narrowID]: [makeBuild("msg_s2_narrow_u1", 1)],
  })
  const pagingResponses: string[][] = []

  const workspace = await openSession(page, {
    name: "Slice 2 Focus Idle",
    directory,
    sessions: [
      { id: chatID, title: "Plain chat idle", mode: "chat", agent: "meta" },
      { id: pagingID, title: "Historical paging", mode: "chat", agent: "meta" },
      { id: narrowID, title: "Narrow completion", mode: "chat", agent: "meta" },
    ],
    pageMessages(id, limit, before) {
      const result = baseMessages(id, limit, before)
      if (id === pagingID) pagingResponses.push(result.items.map((item) => item.id))
      return result
    },
  })

  // 1. Plain Chat that never opens Agent Workshop never idle-preloads Workshop or Profile panel modules.
  await expect(page.getByText("Plain chat only", { exact: true })).toBeVisible()
  await page.evaluate(() => new Promise((resolve) => requestIdleCallback(() => requestAnimationFrame(resolve))))
  expect(loadedModules).toEqual([])

  // 2. Loading earlier pages containing an old proposal never selects Agent Workshop.
  await page.goto(sessionHref(pagingID))
  const nav = page.getByRole("navigation", { name: "Session inputs" })
  const picker = nav.getByRole("button", { name: /^Session inputs/ })
  await expect(picker).toBeEnabled()
  await picker.click()
  const popup = page.getByRole("dialog", { name: "Session inputs", exact: true })
  const loadEarlier = popup.getByRole("button", { name: "Load earlier inputs", exact: true })
  await expect(loadEarlier).toBeVisible()
  for (let step = 0; step < 12 && !pagingResponses.flat().includes("msg_skill_s2_archive_assistant"); step += 1) {
    const before = pagingResponses.length
    await loadEarlier.click()
    await expect.poll(() => pagingResponses.length).toBeGreaterThan(before)
  }
  await expect(page.getByRole("tab", { name: "Agent Workshop", exact: true, selected: true })).toHaveCount(0)

  // 3. A live completion delivered while narrow never steals focus from Review when widened back to desktop.
  await page.goto(sessionHref(narrowID))
  await openSidePanel(page, "Review")
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole("tablist", { name: "Session view", exact: true })).toBeVisible()
  await workspace.push([
    {
      id: "evt_s2_narrow_step_start",
      type: "session.step.started",
      created: 1700000010000,
      durable: { aggregateID: narrowID, seq: 1, version: 1 },
      data: {
        sessionID: narrowID,
        assistantMessageID: "msg_s2_narrow_a1",
        agent: "meta",
        model: buildModel,
        started: 1700000010000,
      },
    },
    {
      id: "evt_s2_narrow_tool_start",
      type: "session.tool.input.started",
      created: 1700000010001,
      durable: { aggregateID: narrowID, seq: 2, version: 1 },
      data: {
        sessionID: narrowID,
        assistantMessageID: "msg_s2_narrow_a1",
        id: "call_s2_narrow_1",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_s2_narrow_tool_call",
      type: "session.tool.called",
      created: 1700000010002,
      durable: { aggregateID: narrowID, seq: 3, version: 1 },
      data: {
        sessionID: narrowID,
        assistantMessageID: "msg_s2_narrow_a1",
        id: "call_s2_narrow_1",
        input: SkillAssets.body("NarrowLive"),
        executed: true,
      },
    },
    {
      id: "evt_s2_narrow_tool_ok",
      type: "session.tool.success",
      created: 1700000010003,
      durable: { aggregateID: narrowID, seq: 4, version: 2 },
      data: {
        sessionID: narrowID,
        assistantMessageID: "msg_s2_narrow_a1",
        id: "call_s2_narrow_1",
        metadata: { ...SkillAssets.facts("NarrowLive.md"), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_s2_narrow_step_end",
      type: "session.step.ended",
      created: 1700000010004,
      durable: { aggregateID: narrowID, seq: 5, version: 1 },
      data: {
        sessionID: narrowID,
        assistantMessageID: "msg_s2_narrow_a1",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
  ])
  await expect(page.getByRole("button", { name: "Used 1 Assets", exact: true })).toBeVisible()
  await page.setViewportSize({ width: 1500, height: 1000 })
  await expect(page.getByRole("button", { name: "Toggle review", exact: true })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Agent Workshop", exact: true, selected: true })).toHaveCount(0)
})

test("Slice 2 tuning: conflict save-as-new decouples original Profile path, 503 stays retryable without false conflict, and hidden completion unlocks retry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-tuning-edges"
  const sessionID = "ses_slice2_tuning_edges"
  const revOld = "a".repeat(64)
  const revNew = "b".repeat(64)
  const profilePath = "team/tunable.yaml"
  const latestProfile = CustomProfileFixture.info("plan", {
    name: "Latest Team",
    relativePath: profilePath,
    revision: revNew,
  })
  const snapshot = new Composition.SnapshotV2({
    version: 2,
    sessionID,
    digest: Composition.Digest.make(revOld),
    createdAt: 1700000000000,
    profilePath,
    profileRevision: Composition.Revision.make(revOld),
    data: new Composition.SnapshotDataV2({
      root: new Composition.BuiltinRoot({
        source: "builtin",
        id: "build",
        revision: Composition.Revision.make(revOld),
      }),
      agents: [],
      executors: [],
      bindings: {},
      instructions: [],
      prompts: [],
      skills: [],
      tools: new Composition.SnapshotToolInfo({
        fingerprints: [],
        catalogDigest: Composition.Digest.make(revOld),
        catalog: [],
      }),
    }),
  })
  let contentMode: "503" | "latest" = "503"

  await openSession(page, {
    name: "Slice 2 Tuning Edges",
    directory,
    sessions: [{ id: sessionID, title: "Tuning edge checks", mode: "custom", agent: "build" }],
    profiles: [latestProfile],
    compositions: { [sessionID]: snapshot },
    onProfileContent: () =>
      contentMode === "503"
        ? { status: 503, body: { message: "Temporary read unavailable" } }
        : CustomProfileFixture.infoAnswer(latestProfile),
  })

  await openSidePanel(page, "Team configuration")
  const panel = page.locator('[data-component="session-composition-panel"]')
  const tune = panel.locator('[data-action="composition-tune-profile"]')
  await expect(tune).toBeEnabled()

  // 1. Temporary 503 reports an unreadable error without entering the disk-conflict state.
  const firstFail = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/custom-profile/content" && response.status() === 503,
  )
  await tune.click()
  await firstFail
  await expect(panel.getByText("The saved composition profile could not be read.", { exact: true })).toBeVisible()
  await expect(panel.locator('[data-component="composition-tune-conflict"]')).toHaveCount(0)
  await expect(tune).toBeEnabled()

  // 2. Switching away while a failed read completes releases the tuning lock when reopening Team configuration.
  const hold = await holdRoute(page, (url) => url.pathname === "/custom-profile/content", { method: "GET" })
  const hiddenFail = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/custom-profile/content" && response.status() === 503,
  )
  try {
    await tune.click()
    await hold.arrived
    await openSidePanel(page, "Review")
    await expect(tune).toBeHidden()
    hold.release()
    await hiddenFail
    await openSidePanel(page, "Team configuration")
    await expect(tune).toBeEnabled()
  } finally {
    hold.release()
  }

  // 3. Confirmed disk revision mismatch offers "Save as new in Compose", which decouples original path and baseRevision.
  contentMode = "latest"
  await tune.click()
  const conflict = panel.locator('[data-component="composition-tune-conflict"]')
  await expect(conflict).toBeVisible()
  await conflict.locator('[data-action="composition-draft-from-snapshot"]').click()
  await expectPath(page, "/mode/custom")
  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  await expect(compose.getByLabel("Profile path", { exact: true })).toHaveValue("")
  await expect(compose.getByRole("button", { name: "Overwrite profile", exact: true })).toHaveCount(0)
  await expect(compose.getByRole("button", { name: "Delete profile", exact: true })).toHaveCount(0)
})

test("Slice 2 tuning: 404 distinguishes missing Profile file (conflict) from missing Location (retryable error)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-404-distinction"
  const sessionID = "ses_slice2_404_distinction"
  const revOld = "a".repeat(64)
  const profilePath = "team/tunable.yaml"
  const snapshot = new Composition.SnapshotV2({
    version: 2,
    sessionID,
    digest: Composition.Digest.make(revOld),
    createdAt: 1700000000000,
    profilePath,
    profileRevision: Composition.Revision.make(revOld),
    data: new Composition.SnapshotDataV2({
      root: new Composition.BuiltinRoot({
        source: "builtin",
        id: "build",
        revision: Composition.Revision.make(revOld),
      }),
      agents: [],
      executors: [],
      bindings: {},
      instructions: [],
      prompts: [],
      skills: [],
      tools: new Composition.SnapshotToolInfo({
        fingerprints: [],
        catalogDigest: Composition.Digest.make(revOld),
        catalog: [],
      }),
    }),
  })
  let missingSubject: "Location" | "Profile" = "Location"

  await openSession(page, {
    name: "Slice 2 404 Distinction",
    directory,
    sessions: [{ id: sessionID, title: "404 classification", mode: "custom", agent: "build" }],
    compositions: { [sessionID]: snapshot },
    onProfileContent: () => ({
      status: 404,
      body: Schema.encodeSync(ApiNotFoundError)(
        new ApiNotFoundError({
          name: "NotFoundError",
          data: {
            message:
              missingSubject === "Location" ? `Location not found: ${directory}` : `Profile not found: ${profilePath}`,
          },
        }),
      ),
    }),
  })

  await openSidePanel(page, "Team configuration")
  const panel = page.locator('[data-component="session-composition-panel"]')
  const tune = panel.locator('[data-action="composition-tune-profile"]')
  await expect(tune).toBeEnabled()

  // 1. Missing Location 404 reports an unreadable error without entering disk-conflict choices.
  const location404 = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/custom-profile/content" && response.status() === 404,
  )
  await tune.click()
  await location404
  await expect(panel.getByRole("alert").first()).toBeVisible()
  await expect(panel.locator('[data-component="composition-tune-conflict"]')).toHaveCount(0)
  await expect(tune).toBeEnabled()

  // 2. Missing Profile file 404 enters the explicit disk-conflict state.
  missingSubject = "Profile"
  const profile404 = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/custom-profile/content" && response.status() === 404,
  )
  await tune.click()
  await profile404
  await expect(panel.locator('[data-component="composition-tune-conflict"]')).toBeVisible()
})

test("Slice 2 workshop: background completion while viewing another tab never steals focus on revisit, while post-revisit live completion still opens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const directory = "/custom/slice2-visit-identity"
  const buildID = "ses_slice2_visit_build"
  const otherID = "ses_slice2_visit_other"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const buildModel = { providerID: "test-provider", id: "test-model" }
  const usage = { input: 50, output: 10, reasoning: 0, cache: { read: 0, write: 0 } }
  const buildUser: SessionMessageInfo = {
    id: "msg_visit_u1",
    type: "user",
    time: { created: 1 },
    text: customBuildPrompt({
      target: "Build",
      task: "Track visit identity cleanly",
      directory,
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
  }
  const rows: SessionMessageInfo[] = [buildUser]

  const workspace = await openSession(page, {
    name: "Slice 2 Visit Identity",
    directory,
    sessions: [
      { id: buildID, title: "Build revisit", mode: "chat", agent: "meta" },
      { id: otherID, title: "Other tab", mode: "chat", agent: "meta" },
    ],
    pageMessages: pageMessagesFrom({
      [buildID]: rows,
      [otherID]: [{ id: "msg_visit_other", type: "user", time: { created: 1 }, text: "Viewing other session" }],
    }),
  })

  const tabLink = (id: string) => page.locator(`[data-titlebar-tab-link][href="${sessionHref(id)}"]`)
  await openSidePanel(page, "Review")
  await tabLink(otherID).click()
  await expect(page.getByText("Viewing other session", { exact: true })).toBeVisible()

  // Complete a proposal in buildID while otherID is foregrounded.
  const bgPart = SkillAssets.history("s2_visit_bg", SkillAssets.body("BackgroundSkill"), {
    ...SkillAssets.facts("BackgroundSkill.md"),
    target,
  })[1]
  if (!bgPart || bgPart.type !== "assistant") throw new Error("Expected assistant fixture")
  rows.push({
    ...bgPart,
    id: "msg_visit_bg_a1",
    time: { created: 1700000020000, completed: 1700000020005 },
    metadata: { parentID: buildUser.id },
    content: bgPart.content.map((part) => (part.type === "tool" ? { ...part, id: "call_visit_bg_1" } : part)),
  })
  await workspace.push([
    {
      id: "evt_visit_bg_start",
      type: "session.step.started",
      created: 1700000020000,
      durable: { aggregateID: buildID, seq: 1, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_bg_a1",
        agent: "meta",
        model: buildModel,
        started: 1700000020000,
      },
    },
    {
      id: "evt_visit_bg_tool_start",
      type: "session.tool.input.started",
      created: 1700000020001,
      durable: { aggregateID: buildID, seq: 2, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_bg_a1",
        id: "call_visit_bg_1",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_visit_bg_tool_call",
      type: "session.tool.called",
      created: 1700000020002,
      durable: { aggregateID: buildID, seq: 3, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_bg_a1",
        id: "call_visit_bg_1",
        input: SkillAssets.body("BackgroundSkill"),
        executed: true,
      },
    },
    {
      id: "evt_visit_bg_tool_ok",
      type: "session.tool.success",
      created: 1700000020003,
      durable: { aggregateID: buildID, seq: 4, version: 2 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_bg_a1",
        id: "call_visit_bg_1",
        metadata: { ...SkillAssets.facts("BackgroundSkill.md"), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_visit_bg_end",
      type: "session.step.ended",
      created: 1700000020004,
      durable: { aggregateID: buildID, seq: 5, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_bg_a1",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
    // Observe a later event on the foreground tab before starting a new visit to Build.
    {
      id: "evt_visit_other_title",
      type: "session.renamed",
      created: 1700000020005,
      durable: { aggregateID: otherID, seq: 1, version: 1 },
      data: { sessionID: otherID, title: "Other tab updated" },
    },
  ])
  await expect(page.getByRole("heading", { name: "Other tab updated", exact: true })).toBeVisible()

  // Returning to buildID must keep Review selected and never hijack focus to Agent Workshop.
  await tabLink(buildID).click()
  await expect(page.getByRole("button", { name: "Used 1 Assets", exact: true })).toBeVisible()
  await expect(page.getByRole("tab", { name: "Agent Workshop", exact: true, selected: true })).toHaveCount(0)
  await expect(page.locator("#session-side-panel-review-tab")).toHaveAttribute("aria-selected", "true")

  // A new live completion arriving AFTER returning to buildID still auto-opens Agent Workshop.
  await workspace.push([
    {
      id: "evt_visit_fg_start",
      type: "session.step.started",
      created: 1700000021000,
      durable: { aggregateID: buildID, seq: 6, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_fg_a2",
        agent: "meta",
        model: buildModel,
        started: 1700000021000,
      },
    },
    {
      id: "evt_visit_fg_tool_start",
      type: "session.tool.input.started",
      created: 1700000021001,
      durable: { aggregateID: buildID, seq: 7, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_fg_a2",
        id: "call_visit_fg_2",
        name: "propose_skill_asset",
      },
    },
    {
      id: "evt_visit_fg_tool_call",
      type: "session.tool.called",
      created: 1700000021002,
      durable: { aggregateID: buildID, seq: 8, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_fg_a2",
        id: "call_visit_fg_2",
        input: SkillAssets.body("ForegroundSkill"),
        executed: true,
      },
    },
    {
      id: "evt_visit_fg_tool_ok",
      type: "session.tool.success",
      created: 1700000021003,
      durable: { aggregateID: buildID, seq: 9, version: 2 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_fg_a2",
        id: "call_visit_fg_2",
        metadata: { ...SkillAssets.facts("ForegroundSkill.md"), target },
        content: [{ type: "text", text: "Candidate ready" }],
        executed: true,
      },
    },
    {
      id: "evt_visit_fg_end",
      type: "session.step.ended",
      created: 1700000021004,
      durable: { aggregateID: buildID, seq: 10, version: 1 },
      data: {
        sessionID: buildID,
        assistantMessageID: "msg_visit_fg_a2",
        finish: "tool-calls",
        needsContinuation: false,
        cost: 0,
        tokens: usage,
      },
    },
  ])
  await expect(page.locator('[data-component="custom-workshop-panel"]')).toBeVisible()
})

test("Slice 2 workshop: dependency paging 503 during disconnect unlocks retry after reconnect and saves exact asset on retry", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const transport = await installSseTransport(page, { server: SERVER, retry: 20, manualReconnectHandshake: true })
  const directory = "/custom/slice2-paging-reconnect"
  const sessionID = "ses_slice2_paging_reconnect"
  const target = { scope: "project" as const, root: directory + "/.omnixa/skills" }
  const dep = Schema.decodeUnknownSync(CustomProfileProposal.Dependency)({
    kind: "skill",
    scope: "project",
    consumer: "orchestrator",
    candidate: { ...SkillAssets.body("Required"), triggers: [], tags: [], relativePath: "Required.md" },
    source: { messageID: "msg_skill_s2rec_Required_assistant", id: "call_skill_s2rec_Required" },
  })
  const proposal = CustomProfileFixture.proposal(
    CustomProfileFixture.info("build", { name: "Reconnect Paging Team" }),
    [dep],
    true,
  )
  const proposalAssistant = CustomProfileFixture.history(proposal, "s2_rec").at(-1)
  if (!proposalAssistant || proposalAssistant.type !== "assistant") throw new Error("Expected assistant proposal")

  const makeBuild = (id: string, created: number): SessionMessageInfo => ({
    id,
    type: "user",
    time: { created },
    text: customBuildPrompt({
      target: "Build",
      task: "Load dependency across reconnect",
      directory,
      composition: initialComposeDraft("build"),
      selectedAssets: [],
    }),
    metadata: { [AssetPlacement.BUILD_SELECTED_ASSETS_METADATA_KEY]: [] },
  })
  const makeSkill = (key: string, name: string, created: number) =>
    SkillAssets.history(key, SkillAssets.body(name), { ...SkillAssets.facts(`${name}.md`), target }).map(
      (row, index) => ({
        ...row,
        time: { created: created + index, ...(index ? { completed: created + index + 1 } : {}) },
      }),
    )
  const middle: SessionMessageInfo[] = Array.from({ length: 56 }, (_, index) => ({
    id: `msg_s2_rec_${String(index).padStart(3, "0")}`,
    type: "user",
    time: { created: 20 + index },
    text: `Reconnect turn ${index}`,
  }))
  const rows: SessionMessageInfo[] = [
    makeBuild("msg_s2_rec_seed", 1),
    ...makeSkill("s2rec_Required", "Required", 5),
    ...middle,
    ...makeSkill("s2rec_Unrelated", "Unrelated", 100),
    makeBuild("msg_s2_rec_latest", 110),
    { ...proposalAssistant, time: { created: 111, completed: 112 } },
  ]
  const writes: string[] = []

  await SkillAssets.mock(page, {
    inspect(input) {
      const request = Schema.decodeUnknownSync(
        Schema.Struct({ candidate: Schema.Struct({ relativePath: Schema.String }) }),
      )(input.body)
      return { status: 200, json: { ...SkillAssets.facts(request.candidate.relativePath), target } }
    },
    apply(call) {
      const body = Schema.decodeUnknownSync(
        Schema.Struct({
          candidate: Schema.Struct({ relativePath: Schema.String, name: Schema.String, content: Schema.String }),
        }),
      )(call.body)
      writes.push(body.candidate.relativePath)
      return {
        status: 200,
        json: {
          ...SkillAssets.info("a", body.candidate.content, target),
          ...SkillAssets.body(body.candidate.name),
          relativePath: body.candidate.relativePath,
        },
      }
    },
  })

  await openSession(page, {
    name: "Slice 2 Paging Reconnect",
    directory,
    sessions: [{ id: sessionID, title: "Reconnect Dependency Build", mode: "chat", agent: "meta" }],
    pageMessages: pageMessagesFrom({ [sessionID]: rows }),
    onProfileProposal: () => ({ status: 200, body: Schema.encodeSync(CustomProfileProposal.Json)(proposal) }),
  })
  const firstConnection = await transport.waitForConnection()
  await openSidePanel(page, "Agent Workshop")
  const workshop = page.locator('[data-component="custom-workshop-panel"]')
  const missing = workshop.locator('[data-component="workshop-dependency-missing"]')
  const focus = workshop.getByRole("button", { name: "Review dependency candidate", exact: true })
  await expect(focus).toBeEnabled()

  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let faults = 0
  await page.route(
    (url) => url.searchParams.has("cursor") && url.pathname.includes("message"),
    async (route) => {
      if (route.request().method() !== "GET" || faults > 0) return route.fallback()
      faults += 1
      entered.resolve()
      await release.promise
      await route.fulfill({
        status: 503,
        headers: { "access-control-allow-origin": "*", "content-type": "application/json" },
        body: '{"message":"History page unavailable"}',
      })
    },
  )

  try {
    await focus.click()
    await entered.promise
    await expect(missing).toHaveAttribute("role", "status")
    const saw503 = page.waitForResponse(
      (response) => response.status() === 503 && new URL(response.url()).searchParams.has("cursor"),
    )
    await transport.disconnect()
    await transport.waitForConnection({ after: firstConnection.id })
    release.resolve()
    await saw503
    await transport.send({ type: "server.connected", id: "evt_s2_reconnected", data: {} })
    await expect(missing).toHaveAttribute("role", "alert")
    const retry = missing.getByRole("button", { name: "Retry loading dependency", exact: true })
    await expect(retry).toBeVisible()
    await retry.click()
  } finally {
    release.resolve()
  }

  // After retry succeeds, only Required.md is selected and saved.
  const inlineAsset = workshop.locator('[data-component="workshop-inline-asset-review"]')
  await expect(
    workshop
      .getByRole("group", { name: "Proposed assets", exact: true })
      .getByRole("button", { name: "skill: Required", exact: true }),
  ).toHaveAttribute("aria-pressed", "true")
  await inlineAsset.getByRole("button", { name: "Review save", exact: true }).click()
  await inlineAsset.getByRole("button", { name: "Save skill", exact: true }).click()
  await expect.poll(() => writes).toEqual(["Required.md"])
})

for (const hidden of ["inactive tab", "background session"] as const) {
  test(`Slice 2 restoration: a stored workshop in an ${hidden} loads only when selected`, async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 1000 })
    const sessions = ["first", "second"].map((name) => ({
      id: `ses_workshop_restore_${name}`,
      title: name,
      mode: "chat",
    }))
    const [first, second] = sessions
    await openSession(page, {
      name: "Workshop restore",
      sessions,
      pageMessages: pageMessagesFrom(
        Object.fromEntries(
          sessions.map((s) => [
            s.id,
            [{ id: `msg_${s.id}`, type: "user", text: `Chat in ${s.title}`, time: { created: 1 } }],
          ]),
        ),
      ),
    })
    // Identify the module from a real opening; this also works for hashed production bundle names.
    const scripts: Response[] = []
    page.on("response", (response) => {
      if (response.request().resourceType() === "script") scripts.push(response)
    })
    await openSidePanel(page, "Agent Workshop")
    const workshop = page.locator('[data-component="custom-workshop-panel"]')
    await expect(workshop).toBeVisible()
    const chunks = (
      await Promise.all(
        scripts.map(async (response) =>
          (await response.text()).includes("workshop-inline-asset-review") ? response.url() : undefined,
        ),
      )
    ).filter((url): url is string => url !== undefined)
    expect(chunks).toHaveLength(1)
    if (hidden === "inactive tab") await openSidePanel(page, "Review")
    if (hidden === "background session")
      await page.locator(`[data-titlebar-tab-link][href="${sessionHref(second.id)}"]`).click()
    const chat = page.getByText(`Chat in ${hidden === "inactive tab" ? first.title : second.title}`, { exact: true })
    await expect(chat).toBeVisible()
    await expect(workshop).toBeHidden()
    const requests: string[] = []
    page.on("request", (request) => {
      if (chunks.includes(request.url())) requests.push(request.url())
    })
    await page.reload()
    await expect(chat).toBeVisible()
    await expect(page.getByRole("textbox", { name: "Prompt", exact: true })).toBeEditable()
    if (hidden === "inactive tab")
      await expect(page.locator("#session-side-panel-review-tab")).toHaveAttribute("aria-selected", "true")
    await expect(workshop).toBeHidden()
    expect(requests).toEqual([])
    await openSidePanel(page, "Agent Workshop")
    await expect(workshop).toBeVisible()
    expect(requests).toEqual(chunks)
  })
}

test("Slice 2 visit lifetime: repeated navigation releases obsolete sets of message IDs", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1000 })
  const sessions = ["a", "b"].map((name) => ({
    id: `ses_workshop_gc_${name}`,
    title: `Ordinary ${name}`,
    mode: "chat",
  }))
  const rows = (id: string): SessionMessageInfo[] =>
    Array.from({ length: 40 }, (_, i) => ({
      type: "user",
      id: `msg_${id}_${i}`,
      time: { created: i + 1 },
      text: `Note ${i} in ${id}`,
    }))
  await openSession(page, {
    name: "Workshop visit lifetime",
    sessions,
    pageMessages: pageMessagesFrom(Object.fromEntries(sessions.map((s) => [s.id, rows(s.id)]))),
  })
  const visit = async (id: string) => {
    await page.locator(`[data-titlebar-tab-link][href="${sessionHref(id)}"]`).click()
    await expect(page.getByText(`Note 39 in ${id}`, { exact: true })).toBeVisible()
  }
  const cdp = await page.context().newCDPSession(page)
  // Count only sets containing the fixture's first and last IDs, not GC timing or heap size.
  async function retainedSets() {
    const group = "workshop-visit-count"
    await cdp.send("HeapProfiler.collectGarbage")
    try {
      const prototype = await cdp.send("Runtime.evaluate", { expression: "Set.prototype", objectGroup: group })
      if (!prototype.result.objectId) throw new Error("Missing Set prototype")
      const objects = await cdp.send("Runtime.queryObjects", {
        prototypeObjectId: prototype.result.objectId,
        objectGroup: group,
      })
      const count = await cdp.send("Runtime.callFunctionOn", {
        objectId: objects.objects.objectId,
        returnByValue: true,
        arguments: [{ value: sessions.map((s) => [`msg_${s.id}_0`, `msg_${s.id}_39`]) }],
        functionDeclaration: `function(pairs) {
          return this.filter(set => {
            try { return pairs.some(([first,last]) => Set.prototype.has.call(set,first) && Set.prototype.has.call(set,last)) }
            catch { return false } // Proxies may expose Set.prototype without native Set slots.
          }).length
        }`,
      })
      if (typeof count.result.value !== "number") throw new Error("Could not count retained message sets")
      return count.result.value
    } finally {
      await cdp.send("Runtime.releaseObjectGroup", { objectGroup: group })
    }
  }
  try {
    await visit(sessions[1].id)
    await visit(sessions[0].id)
    const warm = await retainedSets()
    for (let i = 0; i < 4; i++) {
      await visit(sessions[1].id)
      await visit(sessions[0].id)
    }
    expect(await retainedSets()).toBeLessThanOrEqual(warm + 1)
  } finally {
    await cdp.detach()
  }
})
