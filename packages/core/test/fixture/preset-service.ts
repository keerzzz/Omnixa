import fs from "fs/promises"
import path from "path"
import { Context, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { Project } from "@omnixa/core/project"
import { AbsolutePath } from "@omnixa/core/schema"
import { Node } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { initRepo } from "./git"
import { tempGlobalLayer } from "./global"
import { tmpdirScoped } from "./tmpdir"
import { testEffect } from "../lib/effect"

interface PresetServiceTarget<Id, Shape, E> {
  readonly node: Node.LocationGraph<Id, E>
  readonly Service: Context.Service<Id, Shape>
}

interface ReadAfterWriteHooks {
  readonly targetFile: string
  readonly onTargetReadAfterWrite: (
    readIndex: number,
    baseRead: () => ReturnType<FSUtil.Interface["readFile"]>,
  ) => ReturnType<FSUtil.Interface["readFile"]>
}

export const presetTest = testEffect(
  AppNodeBuilder.build(LayerNode.group([FSUtil.node, Project.node, Global.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

export const createPresetRepo = Effect.fnUntraced(function* (subdir?: string) {
  const root = yield* tmpdirScoped()
  const projectDir = path.join(root.path, "repo")
  const dirToCreate = subdir ? path.join(projectDir, subdir) : projectDir
  yield* Effect.promise(async () => {
    await fs.mkdir(dirToCreate, { recursive: true })
    await initRepo(projectDir)
  })
  return projectDir
})

export const openPresetScope = Effect.fnUntraced(function* <Id, Shape, E>(
  directory: string,
  target: PresetServiceTarget<Id, Shape, E>,
) {
  const fsUtil = yield* FSUtil.Service
  const project = yield* Project.Service
  const global = yield* Global.Service
  const services = yield* Layer.build(
    AppNodeBuilder.build(LayerNode.group([Location.node, LocationMutation.node, FileMutation.node, target.node]), [
      Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
      Project.node.replace(Layer.succeed(Project.Service, project)),
      Global.node.replace(Layer.succeed(Global.Service, global)),
      FSUtil.node.replace(Layer.succeed(FSUtil.Service, fsUtil)),
    ]),
  )
  return Context.get(services, target.Service)
})

export const openInstrumentedPresetScope = Effect.fnUntraced(function* <Id, Shape, E>(
  directory: string,
  target: PresetServiceTarget<Id, Shape, E>,
  hooks: ReadAfterWriteHooks,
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
    AppNodeBuilder.build(LayerNode.group([Location.node, LocationMutation.node, FileMutation.node, target.node]), [
      Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
      Project.node.replace(Layer.succeed(Project.Service, project)),
      Global.node.replace(Layer.succeed(Global.Service, global)),
      FSUtil.node.replace(Layer.succeed(FSUtil.Service, fsUtil)),
      FileMutation.node.replace(Layer.succeed(FileMutation.Service, fileMutation)),
    ]),
  )
  return {
    service: Context.get(services, target.Service),
    stats: () => ({ writesToTarget, postWriteReads }),
  }
})
