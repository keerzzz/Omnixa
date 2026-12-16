export * as Skill from "./skill.js"

import { makeLocationNode } from "@omnixa/util/effect/app-node"
import type { FSUtil } from "@omnixa/util/fs-util"
import path from "path"
import { Context, Effect, Layer, Types } from "effect"
import { Skill } from "@omnixa/schema/skill"
import { Bus } from "./bus.js"
import { Permission } from "./permission.js"
import { State } from "./state.js"

export const DirectorySource = Skill.DirectorySource
export type DirectorySource = Skill.DirectorySource

export const UrlSource = Skill.UrlSource
export type UrlSource = Skill.UrlSource

export const EmbeddedSource = Skill.EmbeddedSource
export type EmbeddedSource = Skill.EmbeddedSource

export const Source = Skill.Source
export type Source = Skill.Source

export const Info = Skill.Info
export type Info = Skill.Info
export const ID = Skill.ID
export type ID = Skill.ID
export const Name = Skill.Name
export type Name = Skill.Name

export { Event } from "@omnixa/schema/skill"

export const available = (skills: ReadonlyArray<Info>, permissions: Permission.Ruleset) =>
  skills.filter((skill) => Permission.evaluate("skill", skill.id, permissions).effect !== "deny")

export const toModelOutput = (skill: Info, files: ReadonlyArray<string>) => {
  const directory = path.dirname(skill.path)
  return [
    `<skill_content name="${skill.name}">`,
    `# Skill: ${skill.name}`,
    "",
    skill.content.trim(),
    "",
    ...(skill.package
      ? []
      : [
          `Base directory for this skill: ${directory}`,
          "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
          "Note: file list is sampled.",
        ]),
    "",
    "<skill_files>",
    ...files.map((file) => `<file>${file}</file>`),
    "</skill_files>",
    "</skill_content>",
  ].join("\n")
}

export const prepare = Effect.fn("Skill.prepare")(function* (fs: FSUtil.Interface, skill: Info) {
  const directory = path.dirname(skill.path)
  const files =
    !skill.package && path.basename(skill.path) === "SKILL.md"
      ? (yield* fs.scan("**/*", { cwd: directory, absolute: true, include: "file", dot: true }))
          .filter((file) => path.basename(file) !== "SKILL.md")
          .toSorted()
          .slice(0, 10)
      : []
  return {
    directory: skill.package ? "" : directory,
    output: toModelOutput(skill, files),
  }
})

export type Data = {
  skills: Map<ID, Types.DeepMutable<Info>>
}

export type Editor = {
  list: () => readonly Types.DeepMutable<Info>[]
  get: (id: string) => Types.DeepMutable<Info> | undefined
  add: (skill: Info) => void
  update: (id: string, update: (skill: Types.DeepMutable<Info>) => void) => void
  remove: (id: string) => void
}

export interface Interface extends State.Transformable<Editor> {
  readonly selectPackage: (
    id: string,
    digest: string | undefined,
    documents: readonly Info[],
    commit: () => void,
    current: () => boolean,
  ) => Effect.Effect<void, "conflict" | "commit">
  readonly hasPackage: (id: string) => boolean
  readonly activePackages: () => readonly string[]
  readonly get: (id: ID) => Effect.Effect<Info | undefined>
  readonly list: () => Effect.Effect<Info[]>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/Skill") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service

    const packages = new Map<string, { digest: string; documents: readonly Info[]; current: () => boolean }>()
    // Apply documents before the ordinary catalog transforms, including integration.use policy.
    const initial = () => {
      const skills = new Map<ID, Types.DeepMutable<Info>>()
      for (const item of packages.values()) for (const skill of item.documents) skills.set(skill.id, { ...skill })
      return { skills }
    }
    const state = State.create<Data, Editor>({
      name: "skill",
      initial,
      editor: (editor) => ({
        list: () => Array.from(editor.skills.values()),
        get: (id) => editor.skills.get(ID.make(id)),
        add: (skill) => {
          editor.skills.set(skill.id, { ...skill } as Types.DeepMutable<Info>)
        },
        update: (id, update) => {
          const current = editor.skills.get(ID.make(id))
          if (!current) return
          update(current)
          current.id = ID.make(id)
        },
        remove: (id) => {
          editor.skills.delete(ID.make(id))
        },
      }),
      notify: () => bus.publish(Skill.Event.Updated, {}).pipe(Effect.asVoid),
    })

    // Revocation may occur without a configuration reload. Never serve a cached, withdrawn document.
    const catalog = () => {
      for (const [id, item] of packages) {
        if (item.current()) continue
        packages.delete(id)
        state.invalidate()
      }
      return state.get().skills
    }
    return Service.of({
      hasPackage: (id) => packages.has(id),
      activePackages: () => {
        const skills = catalog()
        return Array.from(packages.values()).flatMap((item) =>
          item.documents.every((doc) => skills.get(doc.id)?.package?.digest === item.digest) ? [item.digest] : [],
        )
      },
      selectPackage: (id, digest, documents, commit, current) =>
        Effect.uninterruptible(
          Effect.gen(function* () {
            const live = catalog()
            const previous = packages.get(id)
            if (
              documents.some((doc) => {
                const existing = live.get(doc.id)
                return (
                  (existing && (!previous || existing.package?.digest !== previous.digest)) ||
                  Array.from(packages.entries()).some(
                    ([key, item]) => key !== id && item.documents.some((other) => other.id === doc.id),
                  )
                )
              })
            )
              return yield* Effect.fail("conflict" as const)
            const replace = (next: typeof previous) => {
              if (next) packages.set(id, next)
              else packages.delete(id)
              state.invalidate()
            }
            replace(digest ? { digest, documents, current } : undefined)
            if (documents.some((doc) => state.get().skills.get(doc.id)?.package?.digest !== digest)) {
              replace(previous)
              return yield* Effect.fail("conflict" as const)
            }
            yield* Effect.try({
              try: commit,
              catch: () => {
                replace(previous)
                return "commit" as const
              },
            })
            return yield* state.reload()
          }),
        ),
      transform: state.transform,
      reload: state.reload,
      get: Effect.fn("Skill.get")(function* (id) {
        return catalog().get(id)
      }),
      list: Effect.fn("Skill.list")(function* () {
        return Array.from(catalog().values())
      }),
    })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [Bus.node],
})
