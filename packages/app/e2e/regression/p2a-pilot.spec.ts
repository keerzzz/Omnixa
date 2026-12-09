import { expect, test } from "@playwright/test"
import { Agent } from "@omnixa/schema/agent"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomCompositionFixture } from "../utils/custom-composition"
import { expectPath, session, sessionHref } from "../utils/app"
import { mockWorkspace } from "../utils/workspace"
import { ModeRoute } from "../../src/shell/routes/mode"

/**
 * P2a pilot App regression: the Composer entry reads the saved Profile on the Composer's own target, hands it to the
 * Compose workspace, previews it as that Profile, and only an explicit confirmation starts a Session there.
 *
 * The pilot assembly is enabled for this build with VITE_P2A_PILOT=1; ordinary assembly registers neither the sample
 * nor the host action.
 */

const directory = "/p2a/pilot"
const otherDirectory = "/p2a/other"
const profilePath = "p2a/reviewer.yaml"
const revision = "a".repeat(64)

const profile = CustomProfile.Info.make({
  kind: "custom-profile",
  name: CustomProfile.Name.make("P2a code reviewer"),
  description: CustomProfile.Description.make("Read-only reviewer"),
  relativePath: profilePath,
  revision: CustomProfile.Revision.make(revision),
  profile: CustomProfile.decodeProfile({
    kind: "custom-profile",
    name: "P2a code reviewer",
    description: "Read-only reviewer",
    root: {
      kind: "agent",
      source: "asset",
      id: "p2a-code-reviewer",
      relativePath: "p2a-code-reviewer.md",
      revision: "b".repeat(64),
    },
    agents: [],
    bindings: {},
    presentation: "native",
    requestedCapabilities: [],
  }),
})

const planFor = (input: Composition.CompositionInput) =>
  Composition.Plan.make({
    version: 2,
    digest: Composition.Digest.make("c".repeat(64)),
    valid: true,
    input,
    orchestrator: {
      id: Agent.ID.make("p2a-code-reviewer"),
      name: Agent.Name.make("P2a code reviewer"),
      mode: "primary",
      hidden: false,
      request: { settings: {}, headers: {}, body: {} },
      system: "Review the requested files and report findings. You may read only.",
      permissions: [{ action: "read", resource: "*", effect: "allow" }],
      handoffs: [],
    },
    agents: [],
    commands: [],
    instructions: [],
    skills: [],
    capabilities: [],
    mcp: { requested: [], effective: [], denied: [] },
    diagnostics: [],
  })

test("the Composer entry reads and previews the Profile on the Composer's own target", async ({ page }) => {
  const reads: string[] = []
  const plans: Composition.CompositionInput[] = []
  const starts: string[] = []

  await mockWorkspace(page, {
    name: "P2a pilot",
    directory: otherDirectory,
    project: { id: "proj_p2a_pilot" },
    // Home is focused on another project; the Composer's own target must win.
    sessions: [session({ id: "ses_p2a_pilot", title: "Pilot", directory })],
    profiles: () => [profile],
    onProfileContent: (input) => {
      reads.push(`${input.directory}|${input.path}`)

      return { status: 200, body: profile }
    },
    onCompositionPlan: (input) => {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(planFor(input.body))
    },
    onCompositionStart: (input) => {
      starts.push(input.directory)

      return CustomCompositionFixture.startAnswer(input.body, input.directory, planFor(input.body.composition))
    },
  })

  await page.goto(sessionHref("ses_p2a_pilot"))
  await page.getByRole("button", { name: "Open code reviewer in Compose", exact: true }).click()

  // The read went to this Composer's Location with the path relative to custom-profiles.
  await expect.poll(() => reads).toEqual([`${directory}|${profilePath}`])
  await expectPath(page, ModeRoute.href("custom"))

  // The user previews the saved Profile, and the plan carries that Profile rather than a temporary draft.
  expect(plans).toEqual([])
  await page.getByRole("button", { name: "Preview saved profile", exact: true }).click()
  await expect.poll(() => plans.length).toBe(1)
  expect(plans[0]).toMatchObject({ source: "profile", profilePath, profileRevision: revision })

  // Only the explicit confirmation starts a Session, and it starts in the same target.
  expect(starts).toEqual([])
  await page.getByRole("button", { name: "Create session", exact: true }).click()
  await expect.poll(() => starts).toEqual([directory])
})

test("a failed Profile read keeps the user in the Session and never previews or starts", async ({ page }) => {
  const plans: Composition.CompositionInput[] = []
  const starts: string[] = []

  await mockWorkspace(page, {
    name: "P2a pilot",
    directory: otherDirectory,
    project: { id: "proj_p2a_pilot" },
    sessions: [session({ id: "ses_p2a_pilot", title: "Pilot", directory })],
    profiles: () => [profile],
    // A real API failure carries a tagged error, so the mock forwards it instead of reporting an unmocked route.
    onProfileContent: () => ({
      status: 404,
      body: { _tag: "NotFoundError", name: "NotFoundError", data: { message: "Profile not found" } },
    }),
    onCompositionPlan: (input) => {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(planFor(input.body))
    },
    onCompositionStart: (input) => {
      starts.push(input.directory)

      return CustomCompositionFixture.startAnswer(input.body, input.directory, planFor(input.body.composition))
    },
  })

  await page.goto(sessionHref("ses_p2a_pilot"))
  const open = page.getByRole("button", { name: "Open code reviewer in Compose", exact: true })
  await open.click()

  await expect(page.getByText("The saved composition profile could not be read.", { exact: true })).toBeVisible()
  await expect(page.getByText("Profile not found", { exact: true })).toBeVisible()
  await expect(open).toBeEnabled()
  await expectPath(page, sessionHref("ses_p2a_pilot"))
  expect(plans).toEqual([])
  expect(starts).toEqual([])
})

test("keeping an unsaved draft refuses the handoff and never previews or starts", async ({ page }) => {
  const plans: Composition.CompositionInput[] = []
  const starts: string[] = []

  await mockWorkspace(page, {
    name: "P2a pilot",
    directory: otherDirectory,
    project: { id: "proj_p2a_pilot" },
    sessions: [session({ id: "ses_p2a_pilot", title: "Pilot", directory })],
    profiles: () => [profile],
    onProfileContent: () => ({ status: 200, body: profile }),
    onCompositionPlan: (input) => {
      plans.push(input.body)

      return CustomCompositionFixture.planAnswer(planFor(input.body))
    },
    onCompositionStart: (input) => {
      starts.push(input.directory)

      return CustomCompositionFixture.startAnswer(input.body, input.directory, planFor(input.body.composition))
    },
  })

  // Reach the pilot's own target through its Composer, then make a real unsaved draft there.
  await page.goto(sessionHref("ses_p2a_pilot"))
  await page.getByRole("button", { name: "Open code reviewer in Compose", exact: true }).click()
  await expectPath(page, ModeRoute.href("custom"))

  const compose = page.getByRole("region", { name: "Custom composition", exact: true })
  const description = compose.getByRole("textbox", { name: "Profile description", exact: true })
  const kept = "Keep the pilot draft"

  await expect(compose).toBeVisible()
  await description.fill(kept)
  // The tab reports the unsaved draft, which is what makes the next handoff ask before replacing it.
  await expect(page.getByRole("tab", { name: "Compose Unsaved edits", exact: true })).toBeVisible()

  // Returning to the Session and using the pilot entry again must ask, not overwrite.
  await page.getByRole("link", { name: "P Pilot", exact: true }).click()
  await page.getByRole("button", { name: "Open code reviewer in Compose", exact: true }).click()

  const dialog = page.getByRole("dialog", { name: "Unsaved composition draft", exact: true })

  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Keep editing", exact: true }).click()

  // Keeping the draft refuses the handoff: the user's own text survives, and nothing previews or starts.
  await expect(description).toHaveValue(kept)
  expect(plans).toEqual([])
  expect(starts).toEqual([])

  // Returning through the ordinary Custom entry must not replay the refused handoff either.
  await page.getByRole("link", { name: "P Pilot", exact: true }).click()
  await page.getByRole("button", { name: "Custom", exact: true }).click()

  await expectPath(page, ModeRoute.href("custom"))
  await page.getByRole("tab", { name: "Compose Unsaved edits", exact: true }).click()
  await expect(description).toHaveValue(kept)
  await expect(dialog).toHaveCount(0)
  expect(plans).toEqual([])
  expect(starts).toEqual([])
})
