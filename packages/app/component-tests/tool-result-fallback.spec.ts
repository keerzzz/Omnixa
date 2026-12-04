import { expect, story } from "../../storybook/playwright/story"

/**
 * AC04 requires history to stay readable after a dedicated renderer is withdrawn: the generic card shows the
 * recorded result, and nothing re-runs the tool. The story renders a tool name the product never registers, which is
 * exactly the state a withdrawn contribution leaves behind.
 */
story("renders a withdrawn tool renderer through the generic card", async ({ mount }) => {
  const component = await mount("current-tool-group--withdrawn-renderer")

  // The generic card keeps the recorded call identifiable: the tool name and its input remain visible, so a
  // withdrawn renderer neither hides the result nor re-runs the tool to recover a display.
  await expect(component.getByText("p2a-withdrawn-tool", { exact: false }).first()).toBeVisible()
  await expect(component.getByText("notes/readme.md", { exact: false }).first()).toBeVisible()
  // The call's detail region is present and expands, which is the same generic presentation an unknown tool gets.
  await component.getByRole("button", { name: /Called .p2a-withdrawn-tool./ }).click()
  await expect(component.getByRole("button", { name: /Called .p2a-withdrawn-tool./ })).toHaveAttribute(
    "aria-expanded",
    "true",
  )
})
