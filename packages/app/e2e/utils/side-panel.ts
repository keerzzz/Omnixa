import { expect, type Locator, type Page } from "@playwright/test"

export async function selectMobileOption(menu: Locator, title: string) {
  // Corvu exposes the drawer before motion starts. Options can move between pointerdown and pointerup.
  await expect(menu).toBeInViewport({ ratio: 1 })
  await expect(menu).not.toHaveAttribute("data-transitioning")
  await menu.getByRole("button", { name: title, exact: true }).click()
}

export async function openSidePanel(page: Page, title: string) {
  if ((page.viewportSize()?.width ?? (await page.evaluate(() => window.innerWidth))) < 768) {
    const more = page
      .getByRole("tablist", { name: "Session view", exact: true })
      .getByRole("tab", { name: "More...", exact: true })

    await more.click()
    const drawer = page.getByRole("dialog", { name: "More options", exact: true })
    await selectMobileOption(drawer, title)
    await expect(drawer).toBeHidden()
    // The drawer restores focus after it closes. An earlier Enter can reopen it.
    await expect(more).toBeFocused()

    return
  }

  const toggle = page.getByRole("button", { name: "Toggle review", exact: true })
  await expect(toggle).toBeVisible()

  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()

  await expect(toggle).toHaveAttribute("aria-expanded", "true")

  // Review's visible and accessible title includes its current change count.
  const tab =
    title === "Review"
      ? page.locator("#session-side-panel-review-tab")
      : page.locator("#review-panel").getByRole("tab", { name: title, exact: true })

  if (await tab.count()) {
    await tab.click()
    await expect(tab).toHaveAttribute("aria-selected", "true")

    return
  }

  await page.locator("#review-panel").getByRole("button", { name: "Add tab", exact: true }).click()
  const launcher = page.locator('#review-panel [data-component="session-panel-launcher"]')

  await expect(launcher).toBeVisible()
  await launcher.getByRole("button", { name: title, exact: true }).click()
  await expect(page.locator("#review-panel").getByRole("tab", { name: "New tab", exact: true })).toHaveCount(0)
  await expect(tab).toHaveAttribute("aria-selected", "true")
}

export async function attachSession(page: Page, input: { server: string; sessionID: string; title: string }) {
  await openSidePanel(page, "Task delegation")

  const panel = page.locator("#session-side-panel-collaborations-tabpanel")
  const back = panel.getByRole("button", { name: "Back to collaborations", exact: true })

  if (await back.count()) await back.click()

  const attach = panel
    .getByRole("region", { name: "Task delegation", exact: true })
    .locator('[data-slot="session-content-sources"]')
    .getByRole("button", { name: "Attach session", exact: true })

  await expect(attach).toBeEnabled()
  await attach.click()

  const picker = page.getByRole("dialog", { name: "Open sessions", exact: true })
  const candidate = picker.getByRole("button", { name: input.title, exact: true })

  await expect(candidate).toHaveCount(1)
  await expect(candidate).toHaveText(input.title)
  await expect(candidate).toHaveAttribute("data-key", `${input.server}\n${input.sessionID}`)
  await expect(candidate).toBeEnabled()
  await candidate.click()
  await expect(picker).toHaveCount(0)
  await expect(
    page
      .getByRole("region", { name: "Session views", exact: true })
      .locator('[data-slot="session-content-heading"]')
      .getByRole("heading", { name: input.title, exact: true }),
  ).toBeVisible()
}

export async function openCollaborationSection(
  page: Page,
  section: "Dispatch" | "Automation" | "Communications" | "Assets",
) {
  await openSidePanel(page, "Task delegation")

  const tab = page.getByRole("tablist", { name: "Delegation sections", exact: true }).getByRole("tab", {
    name: section,
    exact: true,
  })

  if (await tab.count()) {
    await tab.click()
    await expect(tab).toHaveAttribute("aria-selected", "true")

    return
  }

  const back = page.getByRole("button", { name: "Back to collaborations", exact: true })

  if (await back.count()) await back.click()

  await expect(tab).toBeVisible()
  await tab.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
}

export async function openAdvanced(page: Page) {
  await openCollaborationSection(page, "Assets")

  const advanced = page.getByRole("region", { name: "Advanced management", exact: true })

  await expect(advanced).toBeVisible()
}
