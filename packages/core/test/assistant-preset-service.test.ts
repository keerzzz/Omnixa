import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { AssistantPresetService } from "@omnixa/core/assistant-preset-service"
import { AssistantPresetRegistry } from "@omnixa/core/session/assistant-preset"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { createPresetRepo, openInstrumentedPresetScope, openPresetScope, presetTest } from "./fixture/preset-service"

const it = presetTest

const openScope = (directory: string) => openPresetScope(directory, AssistantPresetService)

function candidateFrom(base: AssistantPreset.Preset, guidance: string): AssistantPreset.Candidate {
  return {
    id: base.id,
    title: base.title,
    description: base.description,
    icon: base.icon,
    guidance,
    recommendedAgent: base.recommendedAgent,
    capabilities: base.capabilities,
    linkedAssets: base.linkedAssets,
  }
}

describe("AssistantPresetService invalid id recovery", () => {
  it.live("recovers logical id from raw frontmatter when YAML parsing fails without an identity index", () =>
    Effect.gen(function* () {
      const projectDir = yield* createPresetRepo(path.join(".omnixa", "assistant-presets"))
      const presetDir = path.join(projectDir, ".omnixa", "assistant-presets")
      const relativePath = "unindexed-parse-broken.md"
      const customFile = path.join(presetDir, relativePath)
      const ledger = path.join(presetDir, "_identities.json")

      yield* Effect.promise(() =>
        fs.writeFile(customFile, "---\nid: general-assistant\nbroken: [unclosed\n---\nBroken YAML frontmatter.\n"),
      )

      expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

      const service = yield* openScope(projectDir)
      const listed = yield* service.list()
      expect(listed.presets.some((item) => item.id === "general-assistant")).toBe(false)
      expect(listed.invalid).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: "location",
            relativePath,
            id: "general-assistant",
            errorTag: "parse_error",
          }),
        ]),
      )

      const getErr = yield* service.get("general-assistant").pipe(Effect.flip)
      expect(getErr._tag).toBe("AssistantPresetService.BrokenOverride")
      const contentErr = yield* service.content({ id: "general-assistant" }).pipe(Effect.flip)
      expect(contentErr._tag).toBe("AssistantPresetService.BrokenOverride")
      const adoptErr = yield* service.resolveForAdoption("general-assistant").pipe(Effect.flip)
      expect(adoptErr._tag).toBe("AssistantPresetService.BrokenOverride")

      yield* Effect.promise(() => fs.unlink(customFile))
      const recovered = yield* service.get("general-assistant")
      expect(recovered.origin).toBe("builtin")
    }),
  )

  it.live(
    "recovers logical id from parsed data.id when schema validation fails and raw frontmatter regex cannot match without an identity index",
    () =>
      Effect.gen(function* () {
        const projectDir = yield* createPresetRepo(path.join(".omnixa", "assistant-presets"))
        const presetDir = path.join(projectDir, ".omnixa", "assistant-presets")
        const relativePath = "unindexed-schema-broken.md"
        const customFile = path.join(presetDir, relativePath)
        const ledger = path.join(presetDir, "_identities.json")

        yield* Effect.promise(() =>
          fs.writeFile(customFile, "---\nid: >-\n  general-assistant\ntitle: 123\n---\nBroken schema frontmatter.\n"),
        )

        expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

        const service = yield* openScope(projectDir)
        const listed = yield* service.list()
        expect(listed.presets.some((item) => item.id === "general-assistant")).toBe(false)
        expect(listed.invalid).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              scope: "location",
              relativePath,
              id: "general-assistant",
              errorTag: "bad_frontmatter",
            }),
          ]),
        )

        const getErr = yield* service.get("general-assistant").pipe(Effect.flip)
        expect(getErr._tag).toBe("AssistantPresetService.BrokenOverride")
        const contentErr = yield* service.content({ id: "general-assistant" }).pipe(Effect.flip)
        expect(contentErr._tag).toBe("AssistantPresetService.BrokenOverride")
        const adoptErr = yield* service.resolveForAdoption("general-assistant").pipe(Effect.flip)
        expect(adoptErr._tag).toBe("AssistantPresetService.BrokenOverride")

        yield* Effect.promise(() => fs.unlink(customFile))
        const recovered = yield* service.get("general-assistant")
        expect(recovered.origin).toBe("builtin")
      }),
  )
})

describe("AssistantPresetService readback and rollback snapshot comparison", () => {
  for (const mode of ["create", "overwrite"] as const) {
    it.live(
      `rolls back ${mode === "create" ? "by removing the new file" : "to previous bytes"} when post-write readback bytes differ from written snapshot`,
      () =>
        Effect.gen(function* () {
          const projectDir = yield* createPresetRepo()
          const initialService = yield* openScope(projectDir)
          const base = yield* initialService.content({ id: "general-assistant" })
          const targetFile = path.join(projectDir, ".omnixa", "assistant-presets", "custom-assistant.md")
          const saved =
            mode === "overwrite"
              ? yield* initialService.apply({
                  scope: "location",
                  relativePath: "custom-assistant.md",
                  overwrite: false,
                  candidate: candidateFrom(base, "Initial assistant guidance."),
                })
              : undefined
          const previousBytes = saved ? yield* Effect.promise(() => fs.readFile(targetFile)) : undefined

          const faulty = yield* openInstrumentedPresetScope(projectDir, AssistantPresetService, {
            targetFile,
            onTargetReadAfterWrite: (readIndex, baseRead) =>
              readIndex === 1 ? Effect.succeed(new TextEncoder().encode("corrupted readback")) : baseRead(),
          })

          const err = yield* faulty.service
            .apply({
              scope: "location",
              relativePath: "custom-assistant.md",
              ...(saved ? { baseRevision: saved.revision, overwrite: true } : { overwrite: false }),
              candidate: candidateFrom(base, "Updated assistant guidance."),
            })
            .pipe(Effect.flip)

          expect(err._tag).toBe("AssistantPresetService.ReadbackMismatch")
          expect(faulty.stats()).toEqual({ writesToTarget: mode === "create" ? 1 : 2, postWriteReads: 3 })
          if (previousBytes) {
            expect(yield* Effect.promise(() => fs.readFile(targetFile))).toEqual(previousBytes)
            return
          }
          expect(yield* Effect.promise(() => Bun.file(targetFile).exists())).toBe(false)
        }),
    )
  }

  it.live("aborts rollback with ConcurrentModification when target bytes changed before rollback", () =>
    Effect.gen(function* () {
      const projectDir = yield* createPresetRepo()
      const initialService = yield* openScope(projectDir)
      const base = yield* initialService.content({ id: "general-assistant" })
      const saved = yield* initialService.apply({
        scope: "location",
        relativePath: "custom-assistant.md",
        overwrite: false,
        candidate: candidateFrom(base, "Initial assistant guidance."),
      })
      const targetFile = path.join(projectDir, ".omnixa", "assistant-presets", "custom-assistant.md")
      const externalContent = "---\nid: general-assistant\n---\nExternal concurrent edit.\n"

      const faulty = yield* openInstrumentedPresetScope(projectDir, AssistantPresetService, {
        targetFile,
        onTargetReadAfterWrite: (readIndex, baseRead) =>
          readIndex === 1
            ? Effect.promise(() => fs.writeFile(targetFile, externalContent)).pipe(Effect.andThen(baseRead()))
            : baseRead(),
      })

      const err = yield* faulty.service
        .apply({
          scope: "location",
          relativePath: "custom-assistant.md",
          baseRevision: saved.revision,
          overwrite: true,
          candidate: candidateFrom(base, "Updated assistant guidance."),
        })
        .pipe(Effect.flip)

      expect(err._tag).toBe("AssistantPresetService.ConcurrentModification")
      expect(faulty.stats()).toEqual({ writesToTarget: 1, postWriteReads: 2 })
      expect(yield* Effect.promise(() => fs.readFile(targetFile, "utf8"))).toBe(externalContent)
    }),
  )

  it.live("surfaces RollbackFailed when restored bytes do not match previous snapshot", () =>
    Effect.gen(function* () {
      const projectDir = yield* createPresetRepo()
      const initialService = yield* openScope(projectDir)
      const base = yield* initialService.content({ id: "general-assistant" })
      const saved = yield* initialService.apply({
        scope: "location",
        relativePath: "custom-assistant.md",
        overwrite: false,
        candidate: candidateFrom(base, "Initial assistant guidance."),
      })
      const targetFile = path.join(projectDir, ".omnixa", "assistant-presets", "custom-assistant.md")

      const faulty = yield* openInstrumentedPresetScope(projectDir, AssistantPresetService, {
        targetFile,
        onTargetReadAfterWrite: (readIndex, baseRead) =>
          readIndex === 1 || readIndex === 3
            ? Effect.succeed(new TextEncoder().encode("corrupted snapshot"))
            : baseRead(),
      })

      const err = yield* faulty.service
        .apply({
          scope: "location",
          relativePath: "custom-assistant.md",
          baseRevision: saved.revision,
          overwrite: true,
          candidate: candidateFrom(base, "Updated assistant guidance."),
        })
        .pipe(Effect.flip)

      expect(err._tag).toBe("AssistantPresetService.RollbackFailed")
      expect(faulty.stats()).toEqual({ writesToTarget: 2, postWriteReads: 3 })
    }),
  )
})

describe("AssistantPresetService preferences and catalog immutability", () => {
  it.live(
    "preserves list order, builtin immutability, content stripping, and location explicit false overrides over global preferences",
    () =>
      Effect.gen(function* () {
        const projectDir = yield* createPresetRepo()

        const builtinGeneral = AssistantPresetRegistry.list().find((item) => item.id === "general-assistant")
        expect(builtinGeneral?.pinned).toBe(true)
        expect(builtinGeneral?.enabled).toBe(true)
        expect(builtinGeneral?.content).toBeUndefined()

        const service = yield* openScope(projectDir)
        const baselineOrder = (yield* service.list()).presets.map((item) => item.id)

        yield* service.setPreferences({ id: "general-assistant", scope: "global", pinned: true, enabled: true })
        yield* service.setPreferences({ id: "research-companion", scope: "global", pinned: true, enabled: false })
        yield* service.setPreferences({ id: "general-assistant", scope: "location", pinned: false, enabled: false })
        yield* service.setPreferences({ id: "research-companion", scope: "location", pinned: false })

        const listed = yield* service.list()
        expect(listed.presets.map((item) => item.id)).toEqual(baselineOrder)

        const general = listed.presets.find((item) => item.id === "general-assistant")
        expect(general?.pinned).toBe(false)
        expect(general?.enabled).toBe(false)
        expect(general?.content).toBeUndefined()

        const research = listed.presets.find((item) => item.id === "research-companion")
        expect(research?.pinned).toBe(false)
        expect(research?.enabled).toBe(false)
        expect(research?.content).toBeUndefined()

        const fetched = yield* service.get("general-assistant")
        expect(fetched.pinned).toBe(false)
        expect(fetched.enabled).toBe(false)
        expect(fetched.content).toBeUndefined()

        const full = yield* service.content({ id: "general-assistant" })
        expect(full.pinned).toBe(false)
        expect(full.enabled).toBe(false)
        expect(full.content).toBe(full.guidance)

        const adoptErr = yield* service.resolveForAdoption("general-assistant").pipe(Effect.flip)
        expect(adoptErr._tag).toBe("AssistantPresetService.Disabled")

        expect(builtinGeneral?.pinned).toBe(true)
        expect(builtinGeneral?.enabled).toBe(true)
        expect(builtinGeneral?.content).toBeUndefined()
      }),
  )
})
