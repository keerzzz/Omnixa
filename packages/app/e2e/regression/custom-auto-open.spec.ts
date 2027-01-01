import { expect, test } from "@playwright/test"
import type { OmnixaEvent } from "@omnixa/client/promise"
import { Composition } from "@omnixa/schema/composition"
import { CustomCompositionFixture } from "../utils/custom-composition"
import { expectPath, provider, sessionHref } from "../utils/app"
import { mockWorkspace } from "../utils/workspace"
import { selectGlobalMode } from "../utils/home-mode"

/**
 * P2a left one gap: after a successful Start the App did not open the new Session on its own, so the user had to
 * press "Open created session". A normal confirmation must land on the new Session, and it must send Start once.
 */

const directory = "/custom/auto-open"

test("a confirmed adoption opens the new Session by itself and sends Start once", async ({ page }) => {
  const starts: Composition.StartInput[] = []
  const plan = CustomCompositionFixture.plan("plan")

  await mockWorkspace(page, {
    name: "Auto Open Project",
    directory,
    project: { id: "proj_auto_open" },
    sessions: [],
    profiles: [],
    provider: provider({ id: "fast", name: "Fast Model" }),
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(plan),
    onCompositionStart(input) {
      starts.push(input.body)

      return CustomCompositionFixture.startAnswer(input.body, directory, plan, "proj_auto_open")
    },
    onPrompt() {},
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Auto Open Project" }).click()

  const useRegion = page.getByRole("region", { name: "Start a Custom task", exact: true })

  await expect(useRegion).toBeVisible()
  await useRegion.getByRole("button", { name: /Plan/ }).click()
  await useRegion.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Review the plan")
  await useRegion.getByRole("button", { name: "Preview & start task", exact: true }).click()
  await useRegion.getByRole("button", { name: "Start task session", exact: true }).click()

  // The App lands on the created Session without the user pressing "Open created session". The id is the one the
  // server returned, so the assertion follows Start's own response rather than a fixed fixture id.
  const created = starts[0]?.sessionID
  expect(created).toBeTruthy()
  await expectPath(page, sessionHref(created!))
  expect(starts).toHaveLength(1)
})

test("opens the new Session even when its readback is discarded mid-flight", async ({ page }) => {
  const starts: Composition.StartInput[] = []
  const plan = CustomCompositionFixture.plan("plan")
  let beginReadback!: () => void
  let releaseReadback!: () => void
  const readbackStarted = new Promise<void>((resolve) => (beginReadback = resolve))
  const readbackGate = new Promise<void>((resolve) => (releaseReadback = resolve))
  let holdReadback = true

  const workspace = await mockWorkspace(page, {
    name: "Auto Open Compose",
    directory,
    project: { id: "proj_auto_open_compose" },
    sessions: [],
    profiles: [],
    provider: provider({ id: "fast", name: "Fast Model" }),
    onCompositionPlan: () => CustomCompositionFixture.planAnswer(plan),
    onCompositionStart(input) {
      starts.push(input.body)

      return CustomCompositionFixture.startAnswer(input.body, directory, plan, "proj_auto_open_compose")
    },
    // The created Session's own events invalidate the in-flight read; the App must still open it from the Session
    // it already recorded, rather than reporting "could not be loaded" and leaving the user on the Compose tab.
    onSession: async () => {
      if (!holdReadback) return
      holdReadback = false
      beginReadback()
      await readbackGate
    },
    onPrompt() {},
    seed: { tabs: [] },
  })

  await page.goto("/")
  await selectGlobalMode(page, "Custom")
  await page.locator('[data-component="home-project-row"]').filter({ hasText: "Auto Open Compose" }).click()

  const useRegion = page.getByRole("region", { name: "Start a Custom task", exact: true })

  await expect(useRegion).toBeVisible()
  await useRegion.getByRole("button", { name: /Plan/ }).click()
  await useRegion.getByRole("textbox", { name: "Task instructions", exact: true }).fill("Review the compose plan")
  await useRegion.getByRole("button", { name: "Preview & start task", exact: true }).click()
  await useRegion.getByRole("button", { name: "Start task session", exact: true }).click()
  // The readback is now in flight and held open by `onSession`; the barrier is that request starting, not a delay.
  await readbackStarted

  const created = starts[0]?.sessionID
  expect(created).toBeTruthy()

  try {
    await workspace.push([
      {
        id: "evt_auto_open_session_created",
        type: "session.created",
        created: 1,
        durable: { aggregateID: created!, seq: 0, version: 1 },
        data: {
          sessionID: created!,
          projectID: "proj_auto_open_compose",
          location: { directory },
          slug: created!,
          version: "dev",
        },
      } satisfies Extract<OmnixaEvent, { type: "session.created" }>,
      {
        id: "evt_auto_open_project_updated",
        type: "project.updated",
        created: 2,
        data: {
          id: "proj_auto_open_compose",
          canonical: directory,
          name: "Auto Open Compose Updated",
          time: { created: 0, updated: 2, active: 0 },
          sandboxes: [],
        },
      } satisfies Extract<OmnixaEvent, { type: "project.updated" }>,
    ])
    await expect(
      page.locator('[data-component="home-project-row"]').filter({ hasText: "Auto Open Compose Updated" }),
    ).toBeVisible()
  } finally {
    releaseReadback()
  }

  await expectPath(page, sessionHref(created!))
  expect(starts).toHaveLength(1)
})
