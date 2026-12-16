import path from "path"
import { $ } from "bun"
import { Context, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { Environment } from "@omnixa/core/environment/index"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { Project } from "@omnixa/core/project"
import { AbsolutePath } from "@omnixa/core/schema"
import { Node } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { transformEnvironmentFiles } from "./environment"
import { initRepo } from "./git"
import { tempGlobalLayer } from "./global"
import { tmpdirScoped } from "./tmpdir"
import { testEffect } from "../lib/effect"

interface AssetServiceTarget<RegistryId, RegistryShape, RegistryE, ServiceId, ServiceShape, ServiceE> {
  readonly registry: {
    readonly node: Node.LocationGraph<RegistryId, RegistryE>
    readonly Service: Context.Service<RegistryId, RegistryShape>
  }
  readonly service: {
    readonly node: Node.LocationGraph<ServiceId, ServiceE>
    readonly Service: Context.Service<ServiceId, ServiceShape>
    readonly layer: Layer.Layer<
      ServiceId,
      never,
      FSUtil.Service | LocationMutation.Service | RegistryId | FileMutation.Service
    >
  }
}

interface AssetLocationGraph<RegistryShape, ServiceShape> {
  readonly fs: FSUtil.Interface
  readonly location: Location.Interface
  readonly mutation: LocationMutation.Interface
  readonly registry: RegistryShape
  readonly service: ServiceShape
  readonly files: FileMutation.Interface
}

export const assetTest = testEffect(
  AppNodeBuilder.build(LayerNode.group([FSUtil.node, Project.node, Global.node]), [
    Global.node.replace(tempGlobalLayer),
  ]),
)

export const openAssetLocation = Effect.fnUntraced(function* <
  RegistryId,
  RegistryShape,
  RegistryE,
  ServiceId,
  ServiceShape,
  ServiceE,
>(
  directory: string,
  target: AssetServiceTarget<RegistryId, RegistryShape, RegistryE, ServiceId, ServiceShape, ServiceE>,
  options: {
    readonly global?: Global.Interface
    readonly replacements?: LayerNode.Replacements
  } = {},
) {
  const fs = yield* FSUtil.Service
  const project = yield* Project.Service
  const global = options.global ?? (yield* Global.Service)
  const services = yield* Layer.build(
    AppNodeBuilder.build(
      LayerNode.group([
        Location.node,
        LocationMutation.node,
        target.registry.node,
        target.service.node,
        FileMutation.node,
      ]),
      [
        Location.node.replace(Location.boundNode({ directory: AbsolutePath.make(directory) })),
        Project.node.replace(Layer.succeed(Project.Service, project)),
        Global.node.replace(Layer.succeed(Global.Service, global)),
        FSUtil.node.replace(Layer.succeed(FSUtil.Service, fs)),
        Environment.node.replace(transformEnvironmentFiles()),
        ...(options.replacements ?? []),
      ],
    ),
  )
  return {
    fs,
    location: Context.get(services, Location.Service),
    mutation: Context.get(services, LocationMutation.Service),
    registry: Context.get(services, target.registry.Service),
    service: Context.get(services, target.service.Service),
    files: Context.get(services, FileMutation.Service),
  }
})

export const createAssetCheckouts = Effect.fnUntraced(function* (remoteUrl: string) {
  const tmp = yield* tmpdirScoped()
  const fs = yield* FSUtil.Service
  const main = path.join(tmp.path, "main")
  const clone = path.join(tmp.path, "clone")
  const linked = path.join(tmp.path, "linked")
  yield* fs.makeDirectory(main)
  yield* Effect.promise(async () => {
    await initRepo(main)
    await $`git remote add origin ${remoteUrl}`.cwd(main).quiet()
    await $`git clone --no-hardlinks ${main} ${clone}`.quiet()
    await $`git remote set-url origin ${remoteUrl}`.cwd(clone).quiet()
    await $`git worktree add ${linked} -b linked`.cwd(main).quiet()
  })
  return { main, clone, linked }
})

export const createFaultAssetService = Effect.fnUntraced(function* <
  RegistryId,
  RegistryShape,
  RegistryE,
  ServiceId,
  ServiceShape,
  ServiceE,
>(
  target: AssetServiceTarget<RegistryId, RegistryShape, RegistryE, ServiceId, ServiceShape, ServiceE>,
  graph: AssetLocationGraph<RegistryShape, ServiceShape>,
  input: {
    readonly files?: Partial<FileMutation.Interface>
    readonly fs?: Partial<FSUtil.Interface>
    readonly registry?: Partial<RegistryShape>
  },
) {
  return yield* target.service.Service.pipe(
    Effect.provide(Layer.fresh(target.service.layer)),
    Effect.provideService(FSUtil.Service, { ...graph.fs, ...input.fs }),
    Effect.provideService(LocationMutation.Service, graph.mutation),
    Effect.provideService(target.registry.Service, { ...graph.registry, ...input.registry }),
    Effect.provideService(FileMutation.Service, { ...graph.files, ...input.files }),
  )
})
