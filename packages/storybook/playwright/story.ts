import { expect, test } from "@playwright/test"
import type { Locator, Request, Response } from "@playwright/test"

export { expect }

/**
 * The dev server URL of a source module, in the form Vite rewrites imports to. A different spelling, such as
 * `/@fs//Users/...`, loads a second instance of the module, whose contexts the rest of the page never provides.
 */
export const sourceURL = (url: URL) => `/@fs${url.pathname}`

export const story = test.extend<{
  mount: (
    id: string,
    options?: { args?: Record<string, string | boolean>; globals?: Record<string, string> },
  ) => Promise<Locator>
}>({
  mount: async ({ page }, use) => {
    await use(async (id, options) => {
      const query = new URLSearchParams({ id, viewMode: "story" })
      if (options?.args) {
        query.set(
          "args",
          Object.entries(options.args)
            .map(([key, value]) => `${key}:${value}`)
            .join(";"),
        )
      }
      if (options?.globals) {
        query.set(
          "globals",
          Object.entries(options.globals)
            .map(([key, value]) => `${key}:${value}`)
            .join(";"),
        )
      }
      const failures = new Map<Request, string>()

      const failed = (request: Request, reason = request.failure()?.errorText ?? "failed") => {
        // Chromium can report ERR_ABORTED for the same script after its HTTP error.
        if (request.resourceType() !== "script" || failures.has(request)) return
        const path = new URL(request.url()).pathname.replace(/^\/@fs\/.*?\/(packages|node_modules)\//, "/$1/")
        failures.set(request, `${path} ${reason}`)
      }

      const received = (response: Response) => {
        if (response.status() >= 400) failed(response.request(), `HTTP ${response.status()}`)
      }

      page.on("requestfailed", failed)
      page.on("response", received)
      try {
        await page.goto(`/iframe.html?${query}`)
        // Vite also puts the preview module's load error inside #storybook-root.
        const root = page.locator("body.sb-show-main #storybook-root")
        const error = page.locator("body:not(.sb-show-main) #storybook-root > p").filter({
          hasText: "Failed to load the Storybook preview file",
        })

        await expect(root.or(error)).toBeVisible({ timeout: 30_000 })

        if (await error.isVisible()) {
          throw new Error([`Storybook preview failed for ${id}`, ...failures.values()].join("\n"))
        }

        return root
      } finally {
        page.off("requestfailed", failed)
        page.off("response", received)
      }
    })
  },
})
