import { expect, sourceURL, story } from "../../storybook/playwright/story"

const fixture = sourceURL(new URL("./popover.fixture.tsx", import.meta.url))

story.beforeEach(async ({ mount, page }) => {
  await mount("components-popover--basic", { args: { defaultOpen: false } })
  await page.evaluate(async (moduleURL) => {
    const { mountPopoverFixture } = await import(moduleURL)
    mountPopoverFixture()
  }, fixture)
})

const cases = [
  {
    name: "default trigger",
    triggerLabel: "Default popover trigger",
    expectedTag: "DIV",
    title: "Default popover",
    actionName: "Default action",
  },
  {
    name: "triggerAs={Button}",
    triggerLabel: "Button popover trigger",
    expectedTag: "BUTTON",
    title: "Button popover",
    actionName: "Button action",
  },
] as const

for (const item of cases) {
  story(`opens, closes, and manages focus for ${item.name}`, async ({ page }) => {
    const root = page.getByTestId("popover-fixture")
    const trigger = root.locator(`[data-slot="popover-trigger"][aria-label="${item.triggerLabel}"]`)
    const outside = root.getByRole("button", { name: "Outside target", exact: true })
    const content = page.locator('[data-component="popover-content"]')

    await expect(trigger).toBeVisible()
    expect(await trigger.evaluate((element) => element.tagName)).toBe(item.expectedTag)
    await expect(content).toHaveCount(0)

    // Open via trigger click and focus inside popover content
    await trigger.click()
    await expect(content).toBeVisible()
    await expect(content.locator('[data-slot="popover-title"]')).toHaveText(item.title)
    const action = content.getByRole("button", { name: item.actionName, exact: true })
    await action.focus()
    await expect(action).toBeFocused()

    // Escape dismisses and returns focus to the trigger
    await page.keyboard.press("Escape")
    await expect(content).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Close button dismisses and returns focus to the trigger
    await trigger.click()
    await expect(content).toBeVisible()
    await content.locator('[data-slot="popover-close-button"]').click()
    await expect(content).toHaveCount(0)
    await expect(trigger).toBeFocused()

    // Outside click dismisses without stealing focus back from the outside target
    await trigger.click()
    await expect(content).toBeVisible()
    await outside.click()
    await expect(content).toHaveCount(0)
    await expect(outside).toBeFocused()
  })
}
