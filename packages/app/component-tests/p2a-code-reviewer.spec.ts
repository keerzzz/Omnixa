import type { Context } from "@omnixa/gui-extensions/sdk"
import { expect, sourceURL, story } from "../../storybook/playwright/story"

const fixture = sourceURL(new URL("./extension-host.fixture.tsx", import.meta.url))
const sdk = sourceURL(new URL("../../gui-extensions/src/sdk/index.ts", import.meta.url))
const renderer = sourceURL(new URL("../../gui-extensions/src/p2a-code-reviewer/renderer.tsx", import.meta.url))

story.beforeEach(async ({ mount }) => {
  // Any story loads the app; the fixture mounts the real host beside it.
  await mount("ui-line-comment--editor")
})

/**
 * The pilot entry offers one Composer action and asks the app to open the pilot Profile. It never names a target,
 * sends Start, or calls a tool, so these cases can only observe what the extension asks the app to do.
 */
for (const kind of ["main", "side"] as const) {
  story(`offers one Composer entry in the ${kind} composer and asks only for the pilot Profile`, async ({ page }) => {
    const result = await page.evaluate(
      async ({ fixture, sdk, renderer, kind }) => {
        const { mountExtensions, until } = await import(fixture)
        const { Extension } = await import(sdk)
        const setup = (await import(renderer)).default
        const requested: string[] = []
        const session = {
          key: `sidecar\nses_${kind}`,
          id: `ses_${kind}`,
          server: { id: "sidecar", name: "sidecar", url: "http://127.0.0.1:1" },
          location: { directory: `/repo/${kind}` },
        }
        const definition = Extension.define({ id: "p2a-code-reviewer", i18n: { en: { action: "Open reviewer" } } })
        const host = mountExtensions({
          definitions: [
            {
              ...definition,
              renderer: () =>
                Promise.resolve({
                  default: (ctx: Context) => setup(ctx),
                }),
            },
          ],
          composerActions: {
            session,
            draftAgent: "p2a-code-reviewer",
            openProfileInCompose: async (path: string) => {
              requested.push(path)

              return true
            },
          },
        })

        host.release()
        await until(() => host.status("p2a-code-reviewer") === "active")

        const entry = host.container.querySelector('[data-action="p2a-open-profile"]')

        if (!(entry instanceof HTMLElement)) throw new Error("The pilot entry is missing")

        entry.click()
        await new Promise((resolve) => setTimeout(resolve, 100))

        const label = entry.textContent?.trim() ?? ""
        host.unmount()

        return { requested, label }
      },
      { fixture, sdk, renderer, kind },
    )

    // The entry asks for the path relative to custom-profiles, not a path on disk.
    expect(result.requested).toEqual(["p2a/reviewer.yaml"])
    // The host resolves the contribution's own i18n, so the entry shows its label rather than a key.
    expect(result.label).toBe("Open reviewer")
  })
}

story("offers no entry where the host does not provide the pilot action", async ({ page }) => {
  const result = await page.evaluate(
    async ({ fixture, sdk, renderer }) => {
      const { mountExtensions, until } = await import(fixture)
      const { Extension } = await import(sdk)
      const setup = (await import(renderer)).default
      const definition = Extension.define({ id: "p2a-code-reviewer", i18n: { en: { action: "Open reviewer" } } })
      const host = mountExtensions({
        definitions: [
          {
            ...definition,
            renderer: () =>
              Promise.resolve({
                default: (ctx: Context) => setup(ctx),
              }),
          },
        ],
        composerActions: {
          session: {
            key: "sidecar\nses_main",
            id: "ses_main",
            server: { id: "sidecar", name: "sidecar", url: "http://127.0.0.1:1" },
            location: { directory: "/repo/main" },
          },
        },
      })

      host.release()
      await until(() => host.status("p2a-code-reviewer") === "active")

      const count = host.container.querySelectorAll('[data-action="p2a-open-profile"]').length

      host.unmount()

      return count
    },
    { fixture, sdk, renderer },
  )

  // Outside the pilot the action is absent, so the contribution offers nothing rather than a dead control.
  expect(result).toBe(0)
})
