import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Context, Effect, Layer, Schema } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { Project } from "@omnixa/core/project"
import { AbsolutePath } from "@omnixa/core/schema"
import { WorkPresetRegistry } from "@omnixa/core/session/work-preset"
import { WorkPresetService } from "@omnixa/core/work-preset-service"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { initRepo } from "./fixture/git"
import { tempGlobalLayer } from "./fixture/global"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([FSUtil.node, Project.node, Global.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

const openScope = Effect.fnUntraced(function* (directory: string) {
  const fs = yield* FSUtil.Service
  const project = yield* Project.Service
  const global = yield* Global.Service
  const services = yield* Layer.build(
    AppNodeBuilder.build(
      LayerNode.group([Location.node, LocationMutation.node, FileMutation.node, WorkPresetService.node]),
      [
        Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
        Project.node.replace(Layer.succeed(Project.Service, project)),
        Global.node.replace(Layer.succeed(Global.Service, global)),
        FSUtil.node.replace(Layer.succeed(FSUtil.Service, fs)),
      ],
    ),
  )
  return Context.get(services, WorkPresetService.Service)
})

const openInstrumentedScope = Effect.fnUntraced(function* (
  directory: string,
  hooks: {
    readonly targetFile: string
    readonly onTargetReadAfterWrite: (
      readIndex: number,
      baseRead: () => ReturnType<FSUtil.Interface["readFile"]>,
    ) => ReturnType<FSUtil.Interface["readFile"]>
  },
) {
  const baseFs = yield* FSUtil.Service
  const project = yield* Project.Service
  const global = yield* Global.Service
  const baseServices = yield* Layer.build(
    AppNodeBuilder.build(LayerNode.group([Location.node, LocationMutation.node, FileMutation.node]), [
      Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
      Project.node.replace(Layer.succeed(Project.Service, project)),
      Global.node.replace(Layer.succeed(Global.Service, global)),
      FSUtil.node.replace(Layer.succeed(FSUtil.Service, baseFs)),
    ]),
  )
  const baseFiles = Context.get(baseServices, FileMutation.Service)
  const targetPath = path.resolve(hooks.targetFile)
  let writesToTarget = 0
  let postWriteReads = 0

  const fsUtil: FSUtil.Interface = {
    ...baseFs,
    readFile: (filePath) => {
      if (writesToTarget > 0 && path.resolve(filePath) === targetPath) {
        postWriteReads += 1
        return hooks.onTargetReadAfterWrite(postWriteReads, () => baseFs.readFile(filePath))
      }
      return baseFs.readFile(filePath)
    },
  }

  const fileMutation: FileMutation.Interface = {
    ...baseFiles,
    writeAtomic: (input) =>
      baseFiles.writeAtomic(input).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            if (path.resolve(input.target.absolute) === targetPath) writesToTarget += 1
          }),
        ),
      ),
  }

  const services = yield* Layer.build(
    AppNodeBuilder.build(
      LayerNode.group([Location.node, LocationMutation.node, FileMutation.node, WorkPresetService.node]),
      [
        Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
        Project.node.replace(Layer.succeed(Project.Service, project)),
        Global.node.replace(Layer.succeed(Global.Service, global)),
        FSUtil.node.replace(Layer.succeed(FSUtil.Service, fsUtil)),
        FileMutation.node.replace(Layer.succeed(FileMutation.Service, fileMutation)),
      ],
    ),
  )
  return {
    service: Context.get(services, WorkPresetService.Service),
    stats: () => ({ writesToTarget, postWriteReads }),
  }
})

function presetMarkdown(options: {
  readonly id: string
  readonly title: string
  readonly guidance: string
  readonly requireReview?: boolean
}) {
  return [
    "---",
    `id: ${options.id}`,
    `title: ${options.title}`,
    "category: it-development",
    "description: Override description",
    "guided: true",
    "outputType: markdown",
    "artifact:",
    `  title: ${options.title}`,
    `  filename: ${options.id}.md`,
    `requireReview: ${options.requireReview ?? false}`,
    "---",
    options.guidance,
    "",
  ].join("\n")
}

describe("WorkPresetService (AC02)", () => {
  it.live("lists and previews a hand-authored Playbook without persisting identities", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const directory = path.join(root.path, ".omnixa", "work-presets")
      const relativePath = "team-prd.md"
      const ledger = path.join(directory, "_identities.json")
      yield* Effect.promise(async () => {
        await initRepo(root.path)
        await fs.mkdir(directory, { recursive: true })
        await fs.writeFile(
          path.join(directory, relativePath),
          presetMarkdown({ id: "write-prd", title: "Team PRD", guidance: "HAND_AUTHORED" }),
        )
      })

      const service = yield* openScope(root.path)
      expect((yield* service.list()).presets).toContainEqual(
        expect.objectContaining({ id: "write-prd", relativePath, origin: "location" }),
      )
      expect((yield* service.content({ scope: "location", relativePath })).guidance).toBe("HAND_AUTHORED")
      expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

      const existingLedger = '{"another-prd.md":"arch-adr"}\n'
      yield* Effect.promise(() => fs.writeFile(ledger, existingLedger))
      expect((yield* service.content({ id: "write-prd" })).guidance).toBe("HAND_AUTHORED")
      expect(yield* Effect.promise(() => fs.readFile(ledger, "utf8"))).toBe(existingLedger)
    }),
  )

  it.live("resolves 3-scope overrides with location > project > global > builtin precedence", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      const locationDir = path.join(projectDir, "sub")
      yield* Effect.promise(async () => {
        await fs.mkdir(locationDir, { recursive: true })
        await initRepo(projectDir)
      })

      const global = yield* Global.Service
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(global.config, "work-presets"), { recursive: true })
        await fs.writeFile(
          path.join(global.config, "work-presets", "write-prd.md"),
          presetMarkdown({ id: "write-prd", title: "Global PRD", guidance: "GLOBAL_GUIDANCE" }),
        )
        await fs.mkdir(path.join(projectDir, ".omnixa", "work-presets"), { recursive: true })
        await fs.writeFile(
          path.join(projectDir, ".omnixa", "work-presets", "write-prd.md"),
          presetMarkdown({ id: "write-prd", title: "Project PRD", guidance: "PROJECT_GUIDANCE" }),
        )
        await fs.writeFile(
          path.join(projectDir, ".omnixa", "work-presets", "project-only.md"),
          presetMarkdown({ id: "project-only", title: "Project Only", guidance: "PROJECT_ONLY_GUIDANCE" }),
        )
        await fs.mkdir(path.join(locationDir, ".omnixa", "work-presets"), { recursive: true })
        await fs.writeFile(
          path.join(locationDir, ".omnixa", "work-presets", "write-prd.md"),
          presetMarkdown({
            id: "write-prd",
            title: "Location PRD",
            guidance: "LOCATION_GUIDANCE",
            requireReview: true,
          }),
        )
      })

      const service = yield* openScope(locationDir)
      const listed = yield* service.list()
      expect(listed.invalid).toEqual([])
      const prd = listed.presets.find((item) => item.id === "write-prd")
      expect(prd?.origin).toBe("location")
      expect(prd?.title).toBe("Location PRD")
      expect(prd?.requireReview).toBe(true)
      expect(listed.presets.find((item) => item.id === "project-only")?.origin).toBe("project")

      const full = yield* service.content({ id: "write-prd" })
      expect(full.content).toContain("LOCATION_GUIDANCE")
      expect(full.origin).toBe("location")
    }),
  )

  it.live("fails closed on corrupted higher-priority overrides instead of falling back to builtin", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      yield* Effect.promise(async () => {
        await fs.mkdir(projectDir, { recursive: true })
        await initRepo(projectDir)
      })

      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(projectDir, ".omnixa", "work-presets"), { recursive: true })
        await fs.writeFile(
          path.join(projectDir, ".omnixa", "work-presets", "arch-adr.md"),
          "---\nid: arch-adr\ntitle: Broken Override\n---\n   \n",
        )
      })

      const service = yield* openScope(projectDir)
      const listed = yield* service.list()
      expect(listed.presets.some((item) => item.id === "arch-adr")).toBe(false)
      expect(listed.invalid).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: "location",
            relativePath: "arch-adr.md",
            errorTag: "bad_frontmatter",
          }),
        ]),
      )

      const err = yield* service.get("arch-adr").pipe(Effect.flip)
      expect(err._tag).toBe("WorkPresetService.BrokenOverride")
      const adoptErr = yield* service.resolveForAdoption("arch-adr").pipe(Effect.flip)
      expect(adoptErr._tag).toBe("WorkPresetService.BrokenOverride")
    }),
  )

  it.live("enforces CAS baseRevision, overwrite guard, path traversal rejection, and 6-kind linkedAssets", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      yield* Effect.promise(async () => {
        await fs.mkdir(projectDir, { recursive: true })
        await initRepo(projectDir)
      })
      const service = yield* openScope(projectDir)

      const candidate = Schema.decodeUnknownSync(WorkPreset.Candidate)({
        id: "custom-playbook",
        title: "Custom Playbook",
        category: "it-development",
        description: "Test playbook",
        guided: false,
        guidance: "CUSTOM_GUIDANCE_V1",
        questions: [],
        outputType: "markdown",
        artifact: { title: "Output", filename: "output.md" },
        recommendedAgent: "work-orchestrator",
        requireReview: false,
        linkedAssets: [],
      })

      const created = yield* service.apply({
        scope: "location",
        candidate,
        overwrite: false,
      })
      expect(created.origin).toBe("location")

      // Overwrite without flag or baseRevision must fail.
      const overwriteErr = yield* service
        .apply({
          scope: "location",
          candidate: { ...candidate, guidance: "CUSTOM_GUIDANCE_V2" },
          overwrite: false,
        })
        .pipe(Effect.flip)
      expect(overwriteErr._tag).toBe("WorkPresetService.OverwriteRequired")

      // Mismatched baseRevision must fail with StaleRevisionError.
      const staleErr = yield* service
        .apply({
          scope: "location",
          candidate: { ...candidate, guidance: "CUSTOM_GUIDANCE_V2" },
          baseRevision: WorkPreset.Revision.make("0".repeat(64)),
          overwrite: true,
        })
        .pipe(Effect.flip)
      expect(staleErr._tag).toBe("WorkPresetService.StaleRevision")

      // Matching baseRevision succeeds.
      const updated = yield* service.apply({
        scope: "location",
        candidate: { ...candidate, guidance: "CUSTOM_GUIDANCE_V2" },
        baseRevision: created.revision,
        overwrite: false,
      })
      expect(updated.revision).not.toBe(created.revision)

      // Path traversal must fail.
      const traversalErr = yield* service
        .apply({
          scope: "location",
          relativePath: "../escape.md",
          candidate,
          overwrite: true,
        })
        .pipe(Effect.flip)
      expect(traversalErr._tag).toBe("WorkPresetService.InvalidCandidate")

      // Non-6-kind linkedAssets (e.g. plugin / custom-profile) must be rejected.
      const badCandidate: WorkPreset.Candidate = JSON.parse(
        JSON.stringify({
          ...candidate,
          linkedAssets: [{ kind: "plugin", relativePath: "bad.json", revision: "a".repeat(64) }],
        }),
      )
      const badLinkedErr = yield* service
        .apply({
          scope: "location",
          candidate: badCandidate,
          overwrite: true,
        })
        .pipe(Effect.flip)
      expect(badLinkedErr._tag).toBe("WorkPresetService.InvalidCandidate")

      // Preferences disable/enable and pin persistence.
      const disabled = yield* service.setPreferences({ id: "custom-playbook", pinned: true, enabled: false })
      expect(disabled.pinned).toBe(true)
      expect(disabled.enabled).toBe(false)
      const disabledErr = yield* service.resolveForAdoption("custom-playbook").pipe(Effect.flip)
      expect(disabledErr._tag).toBe("WorkPresetService.Disabled")
    }),
  )

  it.live(
    "blocks lower-scope fallback when a higher-scope preset saved under a custom filename becomes unparseable",
    () =>
      Effect.gen(function* () {
        const root = yield* tmpdirScoped()
        const projectDir = path.join(root.path, "repo")
        yield* Effect.promise(async () => {
          await fs.mkdir(projectDir, { recursive: true })
          await initRepo(projectDir)
        })

        const firstService = yield* openScope(projectDir)
        const base = yield* firstService.content({ id: "write-prd" })
        expect(base.origin).toBe("builtin")

        const saved = yield* firstService.apply({
          scope: "location",
          relativePath: "wk11-custom-adr-name.md",
          overwrite: false,
          candidate: {
            id: base.id,
            title: base.title,
            category: base.category,
            description: base.description,
            guided: base.guided,
            guidance: "Review catalog overlay at a custom filename.",
            questions: base.questions,
            outputType: base.outputType,
            artifact: base.artifact,
            recommendedAgent: base.recommendedAgent,
            requireReview: true,
            linkedAssets: base.linkedAssets,
          },
        })
        expect(saved.origin).toBe("location")
        expect(saved.requireReview).toBe(true)

        // Corrupt YAML frontmatter under the custom filename and cold-reopen the service.
        const customFile = path.join(projectDir, ".omnixa", "work-presets", "wk11-custom-adr-name.md")
        yield* Effect.promise(() =>
          fs.writeFile(customFile, "---\nid: [unclosed\n---\nBroken content that hides logical id.\n"),
        )

        const reopened = yield* openScope(projectDir)
        const listed = yield* reopened.list()
        expect(listed.presets.some((item) => item.id === "write-prd")).toBe(false)
        expect(listed.invalid).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              scope: "location",
              relativePath: "wk11-custom-adr-name.md",
              id: "write-prd",
              errorTag: "parse_error",
            }),
          ]),
        )

        const getErr = yield* reopened.get("write-prd").pipe(Effect.flip)
        expect(getErr._tag).toBe("WorkPresetService.BrokenOverride")
        const contentErr = yield* reopened.content({ id: "write-prd" }).pipe(Effect.flip)
        expect(contentErr._tag).toBe("WorkPresetService.BrokenOverride")
        const adoptErr = yield* reopened.resolveForAdoption("write-prd").pipe(Effect.flip)
        expect(adoptErr._tag).toBe("WorkPresetService.BrokenOverride")

        // Removing the broken override restores builtin access.
        yield* Effect.promise(() => fs.unlink(customFile))
        const recovered = yield* reopened.get("write-prd")
        expect(recovered.origin).toBe("builtin")
      }),
  )

  it.live("recovers logical id from raw frontmatter when YAML parsing fails without an identity index", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      const presetDir = path.join(projectDir, ".omnixa", "work-presets")
      const relativePath = "unindexed-parse-broken.md"
      const customFile = path.join(presetDir, relativePath)
      const ledger = path.join(presetDir, "_identities.json")

      yield* Effect.promise(async () => {
        await fs.mkdir(presetDir, { recursive: true })
        await initRepo(projectDir)
        await fs.writeFile(customFile, "---\nid: write-prd\nbroken: [unclosed\n---\nBroken YAML frontmatter.\n")
      })

      expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

      const service = yield* openScope(projectDir)
      const listed = yield* service.list()
      expect(listed.presets.some((item) => item.id === "write-prd")).toBe(false)
      expect(listed.invalid).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            scope: "location",
            relativePath,
            id: "write-prd",
            errorTag: "parse_error",
          }),
        ]),
      )

      const getErr = yield* service.get("write-prd").pipe(Effect.flip)
      expect(getErr._tag).toBe("WorkPresetService.BrokenOverride")
      const contentErr = yield* service.content({ id: "write-prd" }).pipe(Effect.flip)
      expect(contentErr._tag).toBe("WorkPresetService.BrokenOverride")
      const adoptErr = yield* service.resolveForAdoption("write-prd").pipe(Effect.flip)
      expect(adoptErr._tag).toBe("WorkPresetService.BrokenOverride")

      yield* Effect.promise(() => fs.unlink(customFile))
      const recovered = yield* service.get("write-prd")
      expect(recovered.origin).toBe("builtin")
    }),
  )

  it.live(
    "recovers logical id from parsed data.id when schema validation fails and raw frontmatter regex cannot match without an identity index",
    () =>
      Effect.gen(function* () {
        const root = yield* tmpdirScoped()
        const projectDir = path.join(root.path, "repo")
        const presetDir = path.join(projectDir, ".omnixa", "work-presets")
        const relativePath = "unindexed-schema-broken.md"
        const customFile = path.join(presetDir, relativePath)
        const ledger = path.join(presetDir, "_identities.json")

        yield* Effect.promise(async () => {
          await fs.mkdir(presetDir, { recursive: true })
          await initRepo(projectDir)
          await fs.writeFile(customFile, "---\nid: >-\n  write-prd\ntitle: 123\n---\nBroken schema frontmatter.\n")
        })

        expect(yield* Effect.promise(() => Bun.file(ledger).exists())).toBe(false)

        const service = yield* openScope(projectDir)
        const listed = yield* service.list()
        expect(listed.presets.some((item) => item.id === "write-prd")).toBe(false)
        expect(listed.invalid).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              scope: "location",
              relativePath,
              id: "write-prd",
              errorTag: "bad_frontmatter",
            }),
          ]),
        )

        const getErr = yield* service.get("write-prd").pipe(Effect.flip)
        expect(getErr._tag).toBe("WorkPresetService.BrokenOverride")
        const contentErr = yield* service.content({ id: "write-prd" }).pipe(Effect.flip)
        expect(contentErr._tag).toBe("WorkPresetService.BrokenOverride")
        const adoptErr = yield* service.resolveForAdoption("write-prd").pipe(Effect.flip)
        expect(adoptErr._tag).toBe("WorkPresetService.BrokenOverride")

        yield* Effect.promise(() => fs.unlink(customFile))
        const recovered = yield* service.get("write-prd")
        expect(recovered.origin).toBe("builtin")
      }),
  )

  for (const mode of ["create", "overwrite"] as const) {
    it.live(
      `rolls back ${mode === "create" ? "by removing the new file" : "to previous bytes"} when post-write readback bytes differ from written snapshot`,
      () =>
        Effect.gen(function* () {
          const root = yield* tmpdirScoped()
          const projectDir = path.join(root.path, "repo")
          yield* Effect.promise(async () => {
            await fs.mkdir(projectDir, { recursive: true })
            await initRepo(projectDir)
          })

          const initialService = yield* openScope(projectDir)
          const base = yield* initialService.content({ id: "write-prd" })
          const targetFile = path.join(projectDir, ".omnixa", "work-presets", "custom-work.md")
          const saved =
            mode === "overwrite"
              ? yield* initialService.apply({
                  scope: "location",
                  relativePath: "custom-work.md",
                  overwrite: false,
                  candidate: {
                    id: base.id,
                    title: base.title,
                    category: base.category,
                    description: base.description,
                    guided: base.guided,
                    guidance: "Initial work guidance.",
                    questions: base.questions,
                    outputType: base.outputType,
                    artifact: base.artifact,
                    recommendedAgent: base.recommendedAgent,
                    requireReview: false,
                    linkedAssets: base.linkedAssets,
                  },
                })
              : undefined
          const previousBytes = saved ? yield* Effect.promise(() => fs.readFile(targetFile)) : undefined

          const faulty = yield* openInstrumentedScope(projectDir, {
            targetFile,
            onTargetReadAfterWrite: (readIndex, baseRead) =>
              readIndex === 1 ? Effect.succeed(new TextEncoder().encode("corrupted readback")) : baseRead(),
          })

          const err = yield* faulty.service
            .apply({
              scope: "location",
              relativePath: "custom-work.md",
              ...(saved ? { baseRevision: saved.revision, overwrite: true } : { overwrite: false }),
              candidate: {
                id: base.id,
                title: base.title,
                category: base.category,
                description: base.description,
                guided: base.guided,
                guidance: "Updated work guidance.",
                questions: base.questions,
                outputType: base.outputType,
                artifact: base.artifact,
                recommendedAgent: base.recommendedAgent,
                requireReview: true,
                linkedAssets: base.linkedAssets,
              },
            })
            .pipe(Effect.flip)

          expect(err._tag).toBe("WorkPresetService.ReadbackMismatch")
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
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      yield* Effect.promise(async () => {
        await fs.mkdir(projectDir, { recursive: true })
        await initRepo(projectDir)
      })

      const initialService = yield* openScope(projectDir)
      const base = yield* initialService.content({ id: "write-prd" })
      const saved = yield* initialService.apply({
        scope: "location",
        relativePath: "custom-work.md",
        overwrite: false,
        candidate: {
          id: base.id,
          title: base.title,
          category: base.category,
          description: base.description,
          guided: base.guided,
          guidance: "Initial work guidance.",
          questions: base.questions,
          outputType: base.outputType,
          artifact: base.artifact,
          recommendedAgent: base.recommendedAgent,
          requireReview: false,
          linkedAssets: base.linkedAssets,
        },
      })
      const targetFile = path.join(projectDir, ".omnixa", "work-presets", "custom-work.md")
      const externalContent = "---\nid: write-prd\n---\nExternal concurrent edit.\n"

      const faulty = yield* openInstrumentedScope(projectDir, {
        targetFile,
        onTargetReadAfterWrite: (readIndex, baseRead) =>
          readIndex === 1
            ? Effect.promise(() => fs.writeFile(targetFile, externalContent)).pipe(Effect.andThen(baseRead()))
            : baseRead(),
      })

      const err = yield* faulty.service
        .apply({
          scope: "location",
          relativePath: "custom-work.md",
          baseRevision: saved.revision,
          overwrite: true,
          candidate: {
            id: base.id,
            title: base.title,
            category: base.category,
            description: base.description,
            guided: base.guided,
            guidance: "Updated work guidance.",
            questions: base.questions,
            outputType: base.outputType,
            artifact: base.artifact,
            recommendedAgent: base.recommendedAgent,
            requireReview: true,
            linkedAssets: base.linkedAssets,
          },
        })
        .pipe(Effect.flip)

      expect(err._tag).toBe("WorkPresetService.ConcurrentModification")
      expect(faulty.stats()).toEqual({ writesToTarget: 1, postWriteReads: 2 })
      expect(yield* Effect.promise(() => fs.readFile(targetFile, "utf8"))).toBe(externalContent)
    }),
  )

  it.live("surfaces RollbackFailed when restored bytes do not match previous snapshot", () =>
    Effect.gen(function* () {
      const root = yield* tmpdirScoped()
      const projectDir = path.join(root.path, "repo")
      yield* Effect.promise(async () => {
        await fs.mkdir(projectDir, { recursive: true })
        await initRepo(projectDir)
      })

      const initialService = yield* openScope(projectDir)
      const base = yield* initialService.content({ id: "write-prd" })
      const saved = yield* initialService.apply({
        scope: "location",
        relativePath: "custom-work.md",
        overwrite: false,
        candidate: {
          id: base.id,
          title: base.title,
          category: base.category,
          description: base.description,
          guided: base.guided,
          guidance: "Initial work guidance.",
          questions: base.questions,
          outputType: base.outputType,
          artifact: base.artifact,
          recommendedAgent: base.recommendedAgent,
          requireReview: false,
          linkedAssets: base.linkedAssets,
        },
      })
      const targetFile = path.join(projectDir, ".omnixa", "work-presets", "custom-work.md")

      const faulty = yield* openInstrumentedScope(projectDir, {
        targetFile,
        onTargetReadAfterWrite: (readIndex, baseRead) =>
          readIndex === 1 || readIndex === 3
            ? Effect.succeed(new TextEncoder().encode("corrupted snapshot"))
            : baseRead(),
      })

      const err = yield* faulty.service
        .apply({
          scope: "location",
          relativePath: "custom-work.md",
          baseRevision: saved.revision,
          overwrite: true,
          candidate: {
            id: base.id,
            title: base.title,
            category: base.category,
            description: base.description,
            guided: base.guided,
            guidance: "Updated work guidance.",
            questions: base.questions,
            outputType: base.outputType,
            artifact: base.artifact,
            recommendedAgent: base.recommendedAgent,
            requireReview: true,
            linkedAssets: base.linkedAssets,
          },
        })
        .pipe(Effect.flip)

      expect(err._tag).toBe("WorkPresetService.RollbackFailed")
      expect(faulty.stats()).toEqual({ writesToTarget: 2, postWriteReads: 3 })
    }),
  )

  it.live(
    "preserves list order, builtin immutability, content stripping, and location explicit false overrides over global preferences",
    () =>
      Effect.gen(function* () {
        const root = yield* tmpdirScoped()
        const projectDir = path.join(root.path, "repo")
        yield* Effect.promise(async () => {
          await fs.mkdir(projectDir, { recursive: true })
          await initRepo(projectDir)
        })

        const builtinPrd = WorkPresetRegistry.list().find((item) => item.id === "write-prd")
        expect(builtinPrd?.pinned).toBe(false)
        expect(builtinPrd?.enabled).toBe(true)
        expect(builtinPrd?.content).toBeUndefined()

        const service = yield* openScope(projectDir)
        const baselineOrder = (yield* service.list()).presets.map((item) => item.id)

        yield* service.setPreferences({ id: "write-prd", scope: "global", pinned: true, enabled: true })
        yield* service.setPreferences({ id: "arch-adr", scope: "global", pinned: true, enabled: false })
        yield* service.setPreferences({ id: "write-prd", scope: "location", pinned: false, enabled: false })
        yield* service.setPreferences({ id: "arch-adr", scope: "location", pinned: false })

        const listed = yield* service.list()
        expect(listed.presets.map((item) => item.id)).toEqual(baselineOrder)

        const prd = listed.presets.find((item) => item.id === "write-prd")
        expect(prd?.pinned).toBe(false)
        expect(prd?.enabled).toBe(false)
        expect(prd?.content).toBeUndefined()

        const adr = listed.presets.find((item) => item.id === "arch-adr")
        expect(adr?.pinned).toBe(false)
        expect(adr?.enabled).toBe(false)
        expect(adr?.content).toBeUndefined()

        const fetched = yield* service.get("write-prd")
        expect(fetched.pinned).toBe(false)
        expect(fetched.enabled).toBe(false)
        expect(fetched.content).toBeUndefined()

        const full = yield* service.content({ id: "write-prd" })
        expect(full.pinned).toBe(false)
        expect(full.enabled).toBe(false)
        expect(full.content).toBe(full.guidance)

        const adoptErr = yield* service.resolveForAdoption("write-prd").pipe(Effect.flip)
        expect(adoptErr._tag).toBe("WorkPresetService.Disabled")

        expect(builtinPrd?.pinned).toBe(false)
        expect(builtinPrd?.enabled).toBe(true)
        expect(builtinPrd?.content).toBeUndefined()
      }),
  )
})
