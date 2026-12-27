import { app, BrowserWindow, dialog } from "electron"
import { Effect, Struct } from "effect"
import {
  buildDirectoryArchive,
  fetchGitArchive,
  SourceError,
  verifyDirectorySnapshot,
} from "@omnixa/plugin/package-source"
import { ExtensionRpcs } from "../../shared/ipc-rpc"
import { VERSION } from "../constants"
import { ExtensionError, extensionFailure } from "../extension/error"
import type { ExtensionHost } from "../extension/host"
import { Extensions } from "../extension"
import { BackgroundService } from "../service/background-service"
import { IpcPortHandoff } from "../ipc-transport"
import { isRendererUrl } from "../windows/scheme"
import { sender, type RpcContext } from "./context"

export const extensionHandlers = ExtensionRpcs.toLayer(
  Effect.gen(function* () {
    const handoff = yield* IpcPortHandoff
    const extensions = yield* Extensions.Service
    const background = yield* BackgroundService.Service

    // Ipcs scope state and events by the calling app window.
    const caller = (context: RpcContext) => {
      const contents = sender(handoff, context)
      const win = BrowserWindow.fromWebContents(contents)

      if (!win || win.isDestroyed() || win.webContents !== contents || !isRendererUrl(contents.getURL()))
        throw new Error("extension.caller.invalid")

      return win.id
    }

    // The manager (enable, reload, install archives) is a development tool until installed extensions have a trust
    // model; packaged builds refuse it so no renderer can install and run main-process code.
    const manage = <A>(run: (host: ExtensionHost) => A | Promise<A>) =>
      Effect.tryPromise({
        try: () => {
          if (app.isPackaged) throw new ExtensionError("unavailable")

          return extensions.host().then(run)
        },
        catch: extensionFailure,
      })

    const documents = async (context: RpcContext) => {
      caller(context)
      const { packageDialog } = await import("../extension/package-dialog")

      return packageDialog(
        await extensions.host(),
        () => ({ window: caller(context), port: context.client.id }),
        (...args) => extensions.webPanels.revokePackage(...args),
      )
    }

    const sourceFailure: typeof extensionFailure = (error) => {
      if (error instanceof SourceError)
        return extensionFailure(new ExtensionError(error.code, { message: error.message }))

      return extensionFailure(error)
    }

    const failed = () => extensionFailure(new ExtensionError("failed"))

    return ExtensionRpcs.of({
      ExtensionPackageConnection: (_, context) =>
        Effect.tryPromise({
          try: async () => {
            caller(context)

            if (process.env.OMNIXA_PACKAGE_PILOT === undefined) {
              const { ordinaryConnection } = await import("../extension/package-dialog")
              const result = await ordinaryConnection()
              caller(context)

              return result
            }

            const { packageChannel } = await import("../service/package-sidecar")

            return packageChannel()?.connection() ?? null
          },
          catch: failed,
        }),
      ExtensionPackageTarget: (input, context) =>
        Effect.tryPromise({
          try: async () => {
            caller(context)

            if (process.env.OMNIXA_PACKAGE_PILOT !== undefined) throw new ExtensionError("unavailable")
            const { ordinaryTarget } = await import("../extension/package-dialog")

            return ordinaryTarget(
              input,
              () => ({ window: caller(context), port: context.client.id }),
              () => Effect.runPromise(background.reconnect.pipe(Effect.asVoid)),
              (...args) => extensions.webPanels.revokePackage(...args),
            )
          },
          catch: failed,
        }),
      ExtensionPackageStorageList: (input, context) =>
        Effect.tryPromise({
          try: async () => {
            if (process.env.OMNIXA_PACKAGE_PILOT !== undefined) throw new ExtensionError("unavailable")
            const manager = await documents(context)

            return manager.storageList(input)
          },
          catch: failed,
        }),
      ExtensionPackageStorageChange: (input, context) =>
        Effect.tryPromise({
          try: async () => {
            if (process.env.OMNIXA_PACKAGE_PILOT !== undefined) throw new ExtensionError("unavailable")
            const manager = await documents(context)

            return manager.changeStorage(input)
          },
          catch: failed,
        }),
      ExtensionPackageManage: ({ operation, ...target }, context) =>
        Effect.tryPromise({
          try: async () => {
            if (operation.action === "install" && operation.sourceDirectory) {
              const unchanged = await verifyDirectorySnapshot(
                operation.sourceDirectory.directory,
                operation.sourceDirectory.sourceDigest,
              )

              if (!unchanged) throw new ExtensionError("contentChanged")
            }

            const dialogManager = await documents(context)

            return dialogManager.run({ ...target, ...operation })
          },
          catch: (error) => (error instanceof ExtensionError ? extensionFailure(error) : failed()),
        }),
      ExtensionPackageWindowConfirm: (input, context) =>
        Effect.tryPromise({
          try: async () => {
            const dialogManager = await documents(context)

            return dialogManager.confirmWindow(input)
          },
          catch: (error) => (error instanceof ExtensionError ? extensionFailure(error) : failed()),
        }),
      ExtensionPackageExport: (input, context) =>
        Effect.tryPromise({
          try: async () => {
            const dialog = await documents(context)

            return dialog.save(input)
          },
          catch: failed,
        }),
      ExtensionCall: (request, context) =>
        Effect.tryPromise({
          try: (signal) => extensions.host().then((host) => host.call(request, { window: caller(context), signal })),
          catch: extensionFailure,
        }),
      ExtensionSubscribe: ({ ipc }, context) => Effect.sync(() => extensions.subscribe(ipc, caller(context))),
      ExtensionEmbed: ({ id, layout }, context) =>
        Effect.sync(() => extensions.loaded()?.embed(caller(context), id, layout)),
      ExtensionCapture: ({ id }, context) =>
        Effect.promise(async () => (await extensions.loaded()?.capture(caller(context), id)) ?? null),
      ExtensionMenubarItem: ({ id }, context) =>
        Effect.sync(() => extensions.loaded()?.runMenubarItem(caller(context), id)),
      ExtensionMenubarItems: () => Effect.sync(() => extensions.loaded()?.listMenubarItems() ?? []),
      ExtensionConfigure: ({ servers }, context) => Effect.sync(() => extensions.configure(caller(context), servers)),
      ExtensionList: () => Effect.promise(() => extensions.host().then((host) => host.list())),
      ExtensionPreview: ({ source }, context) =>
        Effect.tryPromise({
          try: () => {
            caller(context)

            return extensions.host().then((host) => host.preview(source))
          },
          catch: extensionFailure,
        }),
      ExtensionPreviewDirectory: ({ directory }, context) =>
        Effect.tryPromise({
          try: async (signal) => {
            const winId = caller(context)
            let selected = directory

            if (!selected) {
              const win = BrowserWindow.fromId(winId)

              if (!win) throw new ExtensionError("unavailable")
              const picked = await dialog.showOpenDialog(win, { properties: ["openDirectory"] })

              if (picked.canceled || !picked.filePaths[0]) return null
              selected = picked.filePaths[0]
            }

            const built = await buildDirectoryArchive(selected, { signal, hostVersion: VERSION })
            const host = await extensions.host()
            const checked = await host.preview(built.bytes)

            return {
              preview: Struct.assign(checked, { origin: built.preview.origin, sourceDigest: built.sourceDigest }),
              source: new Uint8Array(built.bytes),
            }
          },
          catch: sourceFailure,
        }),
      ExtensionPreviewGit: ({ repository, ref }, context) =>
        Effect.tryPromise({
          try: async (signal) => {
            caller(context)
            const built = await fetchGitArchive(repository, ref, { signal, hostVersion: VERSION })
            const host = await extensions.host()
            const checked = await host.preview(built.bytes)

            return {
              preview: Struct.assign(checked, { origin: built.preview.origin, sourceDigest: built.sourceDigest }),
              source: new Uint8Array(built.bytes),
            }
          },
          catch: sourceFailure,
        }),
      ExtensionEnable: ({ id }) => manage((host) => host.enable(id)),
      ExtensionDisable: ({ id }) => manage((host) => host.disable(id)),
      ExtensionReload: ({ id }) => manage((host) => host.reload(id)),
      ExtensionInstall: ({ source }) => manage((host) => host.install(source)),
      ExtensionRemove: ({ id }) => manage((host) => host.remove(id)),
      ExtensionSource: ({ id }) => manage((host) => host.source(id)),
      // Isolated Web Panel (omnixa.gui-extension/2) handlers: admitted in packaged builds after native confirmation;
      // legacy `/1` manager and any Electron `main` path remain blocked by their own hosts.
      WebPanelPreview: ({ source }, context) =>
        Effect.tryPromise({
          try: () => {
            caller(context)

            return extensions.webPanels.preview(source)
          },
          catch: extensionFailure,
        }),
      WebPanelList: (_, context) =>
        Effect.sync(() => {
          caller(context)

          return extensions.webPanels.list()
        }),
      WebPanelInstall: ({ directory, source }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.install(caller(context), directory, source),
          catch: extensionFailure,
        }),
      WebPanelAuthorize: ({ directory, extensionId, contentDigest }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.authorize(caller(context), directory, extensionId, contentDigest),
          catch: extensionFailure,
        }),
      WebPanelEnable: ({ directory, extensionId, contentDigest, authorize }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.enable(caller(context), directory, extensionId, contentDigest, authorize),
          catch: extensionFailure,
        }),
      WebPanelDisable: ({ extensionId }, context) =>
        Effect.tryPromise({
          try: () => {
            caller(context)

            return extensions.webPanels.disable(extensionId)
          },
          catch: extensionFailure,
        }),
      WebPanelRevoke: ({ extensionId, contentDigest }, context) =>
        Effect.tryPromise({
          try: () => {
            caller(context)

            return extensions.webPanels.revoke(extensionId, contentDigest)
          },
          catch: extensionFailure,
        }),
      WebPanelRemove: ({ extensionId, contentDigest }, context) =>
        Effect.tryPromise({
          try: () => {
            caller(context)

            return extensions.webPanels.remove(extensionId, contentDigest)
          },
          catch: extensionFailure,
        }),
      WebPanelMigrateStorage: ({ directory, extensionId, fromDigest, toDigest }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.migrateStorage(caller(context), directory, extensionId, fromDigest, toDigest),
          catch: extensionFailure,
        }),
      WebPanelPurgePreview: ({ extensionId, contentDigest }, context) =>
        Effect.try({
          try: () => {
            caller(context)

            return extensions.webPanels.previewPurgeStorage(extensionId, contentDigest)
          },
          catch: extensionFailure,
        }),
      WebPanelPurgeStorage: ({ directory, extensionId, contentDigest }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.purgeStorage(caller(context), directory, extensionId, contentDigest),
          catch: extensionFailure,
        }),
      WebPanelMount: ({ extensionId, target }, context) =>
        Effect.try({
          try: () => extensions.webPanels.mount(caller(context), extensionId, target),
          catch: extensionFailure,
        }),
      WebPanelManagementStatus: ({ extensionId, target }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.managementStatus(caller(context), extensionId, target),
          catch: extensionFailure,
        }),
      WebPanelManagementMount: ({ extensionId, target }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.mountManagement(caller(context), extensionId, target),
          catch: extensionFailure,
        }),
      WebPanelUpdateTarget: ({ mountID, target }, context) =>
        Effect.try({
          try: () => extensions.webPanels.updateTarget(caller(context), mountID, target),
          catch: extensionFailure,
        }),
      WebPanelSetHidden: ({ mountID, hidden }, context) =>
        Effect.try({
          try: () => extensions.webPanels.setHidden(caller(context), mountID, hidden),
          catch: extensionFailure,
        }),
      WebPanelReportMountFailure: ({ extensionId, contentDigest, revision, reason }, context) =>
        Effect.tryPromise({
          try: () =>
            extensions.webPanels.reportMountFailure(caller(context), "", extensionId, contentDigest, revision, reason),
          catch: extensionFailure,
        }),
      WebPanelUnmount: ({ mountID }, context) =>
        Effect.try({
          try: () => extensions.webPanels.unmount(caller(context), mountID),
          catch: extensionFailure,
        }),
      WebPanelHandoffPort: ({ mountID, epoch }, context) =>
        Effect.try({
          try: () => extensions.webPanels.handoffPort(caller(context), mountID, epoch),
          catch: extensionFailure,
        }),
      WebPanelConfirmProposal: ({ mountID, epoch, proposalID }, context) =>
        Effect.tryPromise({
          try: () => extensions.webPanels.confirmProposal(caller(context), mountID, epoch, proposalID),
          catch: extensionFailure,
        }),
      WebPanelNotifyHost: (input, context) =>
        Effect.sync(() => {
          caller(context)
          extensions.webPanels.notifyHost(input)
        }),
    })
  }),
)
