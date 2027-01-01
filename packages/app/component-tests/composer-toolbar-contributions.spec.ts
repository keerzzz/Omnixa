import type { ComposerTarget, ServerRef, SlotMap } from "@omnixa/gui-extensions/sdk"
import { expect, sourceURL, story } from "../../storybook/playwright/story"

const fixture = sourceURL(new URL("./extension-host.fixture.tsx", import.meta.url))

const sdk = sourceURL(new URL("../../gui-extensions/src/sdk/index.ts", import.meta.url))

story.beforeEach(async ({ mount }) => {
  // Any story loads the app; the fixture mounts the real host beside it.
  await mount("ui-line-comment--editor")
})

const positions = [
  {
    at: "session.composer.attach",
    entry: '[data-contribution="composer-attachments"]',
    module: sourceURL(new URL("../../gui-extensions/src/composer-attachments/renderer.tsx", import.meta.url)),
  },
  {
    at: "session.composer.model",
    entry: '[data-action="composer-model"]',
    module: sourceURL(new URL("../../gui-extensions/src/composer-model/renderer.tsx", import.meta.url)),
  },
] as const

/**
 * Drives the product entry point for one Composer toolbar position. Withdrawing the contribution removes the entry
 * rather than swapping in the host control, and the draft, the attachments, and the model survive either way.
 */
for (const kind of ["draft", "session"] as const) {
  for (const position of positions) {
    story(`${position.at}: withdraws for a ${kind} and restores without losing the draft`, async ({ page }) => {
      const errors: string[] = []

      page.on("pageerror", (error) => void errors.push(String(error)))

      const result = await page.evaluate(
        async ({ fixture, at, entry, kind, module, sdk }) => {
          const { mountExtensions, until } = await import(fixture)
          const { Extension, Slot } = await import(sdk)
          const setup = (await import(module)).default

          const server: ServerRef = {
            id: "sidecar",
            name: "Fixture Server",
            url: "http://127.0.0.1:1",
            get client(): never {
              throw new Error("Composer slot tests do not call the Server")
            },
            get data(): never {
              throw new Error("Composer slot tests do not read Server data")
            },
            local: true,
            builtin: true,
            compatible: true,
            connected: false,
            attempt: 0,
          }

          // Capture the placement without serializing Server capabilities, and verify the registered Server object.
          const identify = (target: ComposerTarget) =>
            target.kind === "draft"
              ? structuredClone(target)
              : {
                  kind: target.kind,
                  session: {
                    key: target.session.key,
                    id: target.session.id,
                    server: target.session.server.id,
                    sameServer: target.session.server === server,
                    location: structuredClone(target.session.location),
                  },
                }

          // Every target the Composer forwards into the slot, read from an extension's own render input.
          const forwarded: ReturnType<typeof identify>[] = []

          const recordSlot = (ctx: { add: typeof Slot.add }) => {
            ctx.add(Slot, {
              at,
              render(input: SlotMap[typeof at]) {
                forwarded.push(identify(input.composer.target))

                return null
              },
            })
          }

          const composerTarget: ComposerTarget =
            kind === "draft"
              ? { kind: "draft", draftID: "draft-1", server: server.id }
              : {
                  kind: "session",
                  session: {
                    key: `${server.id}\nses_1`,
                    id: "ses_1",
                    server,
                    location: { directory: "/repo" },
                  },
                }

          const expectedTarget = identify(composerTarget)

          // A recording extension beside the real one. Its render receives the same slot input the real contribution
          // gets, so the target it sees is the target the Composer forwarded, not the one the fixture passed in.
          const recorder = Extension.define({ id: "recorder", i18n: { en: {} } })

          const host = mountExtensions({
            definitions: [
              { id: "fixture", renderer: () => Promise.resolve({ default: setup }) },
              { ...recorder, renderer: () => Promise.resolve({ default: recordSlot }) },
            ],
            composer: {
              draft: "keep me",
              attachments: ["notes.md", "diagram.png"],
              model: "Claude Sonnet 4",
              target: composerTarget,
            },
          })

          host.release()
          await until(() => host.status("fixture") === "active")

          // The attachment entry lives inside the add menu, so reaching it means opening that menu, as a user does.
          const openMenu = async () => {
            if (at !== "session.composer.attach") return

            if (document.querySelector(entry)) return

            const trigger = host.container.querySelector('[data-action="composer-attach"]')

            if (!(trigger instanceof HTMLElement))
              throw new Error(
                `The add menu trigger is missing; container holds ${host.container.innerHTML.slice(0, 400)}`,
              )

            for (const type of ["pointerdown", "pointerup", "click"])
              trigger.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "mouse" }))

            await until(() => document.querySelector(entry) !== null)
          }

          const present = () => document.querySelector(entry) !== null

          const attachmentTitles = () =>
            [
              ...host.container.querySelectorAll(
                '[data-component="composer-attachments"] [data-slot="attachment-card-title"]',
              ),
            ].map((item) => item.textContent?.trim())

          const readDraft = () => ({
            draft: host.container.querySelector('[data-component="composer-editor"]')?.textContent,
            attachments: attachmentTitles(),
            model: host.container.querySelector("[data-fixture-composer-model-value]")?.textContent,
          })

          await openMenu()
          await until(() => forwarded.length > 0)

          const before = present()
          const firstForwarded = forwarded[0]

          host.disable(["fixture", "recorder"])
          await until(() => host.status("fixture") === "disabled" && host.status("recorder") === "disabled")

          const withdrawn = present()

          const withdrawnStatusFallback =
            at === "session.composer.model"
              ? (() => {
                  const status = host.container.querySelector('[data-slot="composer-source-status"]')

                  return status !== null && status.tagName !== "BUTTON" && status.querySelector("button") === null
                })()
              : true

          // The draft, the attachments, and the model belong to the Composer and survive the withdrawal.
          const retained = readDraft()

          // While the entry is gone, a selected attachment is still readable and removable. Removing it must reach
          // the real editor: the card disappears, the other one stays, and the draft and model are untouched.
          const remove = host.container.querySelector('[aria-label="Remove attachment"]')

          if (remove instanceof HTMLElement) remove.click()

          await until(() => !attachmentTitles().includes("notes.md"))

          const afterRemove = readDraft()

          // The add button is the menu the entry lives in, not the contribution; it stays either way. What must not
          // appear is the built-in attachment item standing in for the withdrawn contribution.
          const fallback =
            at === "session.composer.attach" &&
            Array.from(document.querySelectorAll('[role="menuitem"]')).some(
              (item) => item.textContent?.trim() === "Attachments" && !item.hasAttribute("data-contribution"),
            )

          const forwardedBeforeRestore = forwarded.length

          host.disable([])
          await until(() => host.status("fixture") === "active")
          await openMenu()
          await until(() => forwarded.length > forwardedBeforeRestore)

          const restored = present()

          const restoredStatusFallbackGone =
            at === "session.composer.model"
              ? host.container.querySelector('[data-slot="composer-source-status"]') === null
              : true

          const restoredForwarded = forwarded[forwardedBeforeRestore]

          const afterRestore = readDraft()

          const element = document.querySelector(entry)
          const restoredEnabled = element instanceof HTMLElement && !element.hasAttribute("disabled")

          host.unmount()

          return {
            before,
            withdrawn,
            withdrawnStatusFallback,
            retained,
            afterRemove,
            fallback,
            restored,
            restoredStatusFallbackGone,
            afterRestore,
            restoredEnabled,
            firstForwarded,
            restoredForwarded,
            expectedTarget,
          }
        },
        { fixture, at: position.at, entry: position.entry, kind, module: position.module, sdk },
      )

      // The extension saw the Composer's real target, on first mount and again after re-enabling. A Session case
      // checks the Session ID, the Server object, and saved Location, so routing to another target fails here.
      expect(result.firstForwarded).toEqual(result.expectedTarget)
      expect(result.restoredForwarded, "re-enabling must forward a new slot target").toEqual(result.expectedTarget)

      expect(errors, errors.join("\n")).toEqual([])
      expect(result.before).toBe(true)
      expect(result.withdrawn).toBe(false)
      expect(result.withdrawnStatusFallback).toBe(true)
      expect(result.restoredStatusFallbackGone).toBe(true)
      // The Composer kept its own draft, attachments, and model across the withdrawal.
      expect(result.retained).toEqual({
        draft: "keep me",
        attachments: ["notes.md", "diagram.png"],
        model: "omnixa:fixture-model",
      })

      // Removing one attachment reached the real editor while the entry was withdrawn: only that card disappeared,
      // and the draft and the model stayed as they were.
      const remainingDraft = {
        attachments: ["diagram.png"],
        draft: "keep me",
        model: "omnixa:fixture-model",
      }

      expect(result.afterRemove).toEqual(remainingDraft)
      expect(result.fallback).toBe(false)
      expect(result.restored).toBe(true)
      // Re-enabling the entry does not restore what the user removed.
      expect(result.afterRestore).toEqual(remainingDraft)
      // The restored entry is a working control the user can press, not just a rendered element.
      expect(result.restoredEnabled).toBe(true)
    })
  }
}
