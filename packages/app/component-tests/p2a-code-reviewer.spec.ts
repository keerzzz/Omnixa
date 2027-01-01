import type { Context, ServerRef, Sessions } from "@omnixa/gui-extensions/sdk"
import { expect, sourceURL, story } from "../../storybook/playwright/story"

const fixture = sourceURL(new URL("./extension-host.fixture.tsx", import.meta.url))

const sdk = sourceURL(new URL("../../gui-extensions/src/sdk/index.ts", import.meta.url))

const renderer = sourceURL(new URL("../../gui-extensions/src/p2a-code-reviewer/renderer.tsx", import.meta.url))

story.beforeEach(async ({ mount }) => {
  // Any story loads the app; the fixture mounts the real host beside it.
  await mount("ui-line-comment--editor")
})

/**
 * The pilot entry forwards its exact source and captured Location through the SDK, and becomes available again
 * after a rejected request. The callback records the real renderer's dispatch at the HostApi boundary.
 */
for (const scenario of [
  { kind: "main", recovery: false },
  { kind: "side", recovery: false },
  { kind: "main", recovery: true },
] as const) {
  story(
    scenario.recovery
      ? "restores the main Composer entry after a rejected Compose request"
      : `offers one Composer entry in the ${scenario.kind} composer and asks only for the pilot Profile`,
    async ({ page }) => {
      const errors: string[] = []
      page.on("pageerror", (error) => void errors.push(String(error)))

      const result = await page.evaluate(
        async ({ fixture, sdk, renderer, kind, recovery }) => {
          const { mountExtensions, until } = await import(fixture)
          const { Extension } = await import(sdk)
          const setup = (await import(renderer)).default
          const requested: Parameters<Sessions["compose"]>[0][] = []
          const first = recovery ? Promise.withResolvers<void>() : undefined

          const server: ServerRef = {
            id: "sidecar",
            name: "sidecar",
            url: "http://127.0.0.1:1",
            get client(): never {
              throw new Error("P2a entry tests do not call the Server")
            },
            get data(): never {
              throw new Error("P2a entry tests do not read Server data")
            },
            local: true,
            builtin: true,
            compatible: true,
            connected: true,
            attempt: 0,
          }

          const session = {
            key: `sidecar\nses_${kind}`,
            id: `ses_${kind}`,
            server,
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
            compose: async (input: Parameters<Sessions["compose"]>[0]) => {
              requested.push(input)

              if (first && requested.length === 1) await first.promise
            },
            composerActions: { session, draftAgent: "p2a-code-reviewer" },
          })

          host.release()
          await until(() => host.status("p2a-code-reviewer") === "active")

          const entry = host.container.querySelector('[data-action="p2a-open-profile"]')

          if (!(entry instanceof HTMLButtonElement)) throw new Error("The pilot entry is missing")

          entry.click()
          await until(() => requested.length === 1 && (first ? entry.disabled : !entry.disabled))

          // A pending request disables the actual button, so another click cannot dispatch again.
          if (first) entry.click()

          const pendingRequests = first ? requested.length : undefined

          if (first) {
            first.reject(new Error("Fixture saved Profile changed"))
            await until(() => !entry.disabled)
            entry.click()
            await until(() => requested.length === 2 && !entry.disabled)
          }

          const label = entry.textContent?.trim() ?? ""
          host.unmount()

          return {
            requested: requested.map((input) => ({
              source: {
                key: input.source.key,
                id: input.source.id,
                server: input.source.server.id,
                sameSource: input.source === session,
                sameServer: input.source.server === server,
              },
              location: { ...input.location },
              copiedLocation: input.location !== session.location,
              asset: { ...input.asset },
            })),
            pendingRequests,
            label,
          }
        },
        { fixture, sdk, renderer, kind: scenario.kind, recovery: scenario.recovery },
      )

      // Server capabilities stay in the browser; the serialized projection proves source identity and copied Location.
      expect(result.requested).toEqual(
        Array.from({ length: scenario.recovery ? 2 : 1 }, () => ({
          source: {
            key: `sidecar\nses_${scenario.kind}`,
            id: `ses_${scenario.kind}`,
            server: "sidecar",
            sameSource: true,
            sameServer: true,
          },
          location: { directory: `/repo/${scenario.kind}` },
          copiedLocation: true,
          asset: { kind: "profile", relativePath: "p2a/reviewer.yaml" },
        })),
      )
      expect(result.pendingRequests).toBe(scenario.recovery ? 1 : undefined)
      expect(errors, errors.join("\n")).toEqual([])
      // The host resolves the contribution's own i18n, so the entry shows its label rather than a key.
      expect(result.label).toBe("Open reviewer")
    },
  )
}

story("offers no entry for an inactive Composer", async ({ page }) => {
  const result = await page.evaluate(
    async ({ fixture, sdk, renderer }) => {
      const { mountExtensions, until } = await import(fixture)
      const { Extension } = await import(sdk)
      const setup = (await import(renderer)).default

      const server: ServerRef = {
        id: "sidecar",
        name: "sidecar",
        url: "http://127.0.0.1:1",
        get client(): never {
          throw new Error("P2a entry tests do not call the Server")
        },
        get data(): never {
          throw new Error("P2a entry tests do not read Server data")
        },
        local: true,
        builtin: true,
        compatible: true,
        connected: true,
        attempt: 0,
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
          session: {
            key: "sidecar\nses_main",
            id: "ses_main",
            server,
            location: { directory: "/repo/main" },
          },
          active: false,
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

  // The real renderer's availability condition hides the entry when this Composer is inactive.
  expect(result).toBe(0)
})
