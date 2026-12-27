export * as GuiExtension from "./gui-extension.js"

import { Effect, Schema, Struct } from "effect"
import { optional } from "./schema.js"

/** Maximum local GUI archive size before expansion, and maximum total expanded file bytes. */
export const archiveLimit = 104_857_600

const text = (maximum: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum))
/** Longest relative file name accepted on the preview bridge. */
export const pathLimit = 1_024
const path = text(pathLimit)
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))
const commitOid = Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/))

export const windowHostImports = [
  "@omnixa/gui-extensions/sdk",
  "@omnixa/ui/button",
  "@omnixa/ui/dialog",
  "@omnixa/ui/icon",
  "@omnixa/ui/select",
  "@omnixa/ui/switch",
  "@omnixa/ui/tabs",
  "@omnixa/ui/text-field",
  "@omnixa/ui/toast",
  "@omnixa/util/error",
  "effect",
  "solid-js",
  "solid-js/store",
  "solid-js/web",
] as const

export const managedCapabilities = [
  "asset.skill",
  "asset.agent",
  "asset.profile",
  "tool.read:notes/*",
  "window.session.composer.actions",
  "window.session.compose",
  "window.settings",
  "window.panel",
  "window.command",
  "window.style",
  "server.provider",
  "server.integration",
  "server.rpc",
  "server.storage",
  "server.tool",
  "server.hook",
  "server.network.loopback",
  "server.network.external",
] as const

export function isServerImportAllowed(name: string): boolean {
  return (
    name === "@omnixa/plugin" ||
    name === "@omnixa/plugin/effect" ||
    name === "@omnixa/plugin/rpc" ||
    name.startsWith("@omnixa/plugin/promise/") ||
    name.startsWith("@omnixa/plugin/effect/") ||
    name.startsWith("@omnixa/schema/") ||
    name === "effect" ||
    name.startsWith("effect/") ||
    name === "bun:sqlite" ||
    name.startsWith("node:")
  )
}

export const SourceOrigin = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("archive"),
    name: path.pipe(optional),
  }),
  Schema.Struct({
    kind: Schema.Literal("directory"),
    directory: text(16_384),
    builtFromSource: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("git"),
    repository: text(4_096),
    ref: text(1_024),
    commit: commitOid,
    objectFormat: Schema.Literals(["sha1", "sha256"]).pipe(optional),
    builtFromSource: Schema.Boolean,
  }),
]).annotate({ identifier: "GuiExtension.SourceOrigin" })
export type SourceOrigin = typeof SourceOrigin.Type

const identity = {
  id: text(128).check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/)),
  name: text(256),
  version: text(128),
}

/** Existing local GUI archive metadata. A declaration of entrypoints never authorizes their execution. */
export const Manifest = Schema.Struct({
  schema: Schema.Literal("omnixa.gui-extension/1"),
  ...identity,
  renderer: path,
  main: path.pipe(optional),
  style: path.pipe(optional),
  imports: Schema.Struct({
    renderer: Schema.Array(Schema.String),
    main: Schema.Array(Schema.String).pipe(optional),
  }),
}).annotate({ identifier: "GuiExtension.Manifest" })
export interface Manifest extends Schema.Schema.Type<typeof Manifest> {}

/** Local inspection format. The GUI id and Server id are independent, explicit declarations. */
export const LocalPackage = Schema.Struct({
  schema: Schema.Literal("omnixa.local-package/1"),
  ...identity,
  hostVersion: text(128),
  capabilities: Schema.Array(text(256)),
  assets: Schema.Array(Schema.Struct({ kind: Schema.Literals(["skill", "agent", "profile"]), path })),
  renderer: path.pipe(optional),
  style: path.pipe(optional),
  main: path.pipe(optional),
  imports: Schema.Struct({ renderer: Schema.Array(text(256)) }).pipe(optional),
  server: Schema.Struct({
    id: text(256),
    entry: path,
    protocol: Schema.Literal("omnixa.plugin-host/1").pipe(optional),
    imports: Schema.Array(text(256)),
    files: Schema.Array(path).pipe(optional),
  }).pipe(optional),
  management: Schema.Struct({ rpc: text(256), page: text(256).pipe(optional) }).pipe(optional),
}).annotate({ identifier: "GuiExtension.LocalPackage" })
export interface LocalPackage extends Schema.Schema.Type<typeof LocalPackage> {}

/** Static source-entry declaration read from local directories or Git checkouts without running author scripts. */
export const SourcePackage = Schema.Struct({
  ...LocalPackage.fields,
  source: Schema.Struct({
    renderer: path.pipe(optional),
    server: path.pipe(optional),
    style: path.pipe(optional),
  }).pipe(optional),
}).annotate({ identifier: "GuiExtension.SourcePackage" })
export interface SourcePackage extends Schema.Schema.Type<typeof SourcePackage> {}

/** The first document pilot covers plain Skills or a read-only Custom root and its Profile. */
export function documentKind(manifest: LocalPackage) {
  if (
    manifest.main ||
    manifest.renderer ||
    manifest.style ||
    manifest.server ||
    manifest.imports ||
    manifest.management
  )
    return undefined
  const assets = manifest.assets
  const capabilities = manifest.capabilities
  if (
    assets.length &&
    assets.every((asset) => asset.kind === "skill" && /^skills\/[a-zA-Z0-9._-]+\/SKILL\.md$/.test(asset.path)) &&
    capabilities.length === 1 &&
    capabilities[0] === "asset.skill"
  )
    return "skill"
  if (
    assets.length === 2 &&
    assets.some((asset) => asset.kind === "agent" && asset.path.startsWith("agents/")) &&
    assets.some((asset) => asset.kind === "profile" && asset.path.startsWith("custom-profiles/")) &&
    capabilities.length === 3 &&
    ["asset.agent", "asset.profile", "tool.read:notes/*"].every((key) => capabilities.includes(key))
  )
    return "custom"
  return undefined
}

/** A reviewed package may add one renderer limited to Composer actions over managed Agent/Profile assets. */
export function composerKind(manifest: LocalPackage): boolean {
  const composerCapabilities = ["window.session.composer.actions", "window.session.compose"]
  const rendererImports = manifest.imports?.renderer
  if (
    !manifest.renderer ||
    !rendererImports ||
    manifest.capabilities.length !== 5 ||
    composerCapabilities.some((capability) => !manifest.capabilities.includes(capability)) ||
    rendererImports.length !== new Set(rendererImports).size ||
    rendererImports.some(
      (name) =>
        ![
          "@omnixa/gui-extensions/sdk",
          "@omnixa/ui/button",
          "@omnixa/ui/toast",
          "@omnixa/util/error",
          "solid-js",
          "solid-js/web",
        ].includes(name),
    )
  )
    return false
  return (
    documentKind(
      Struct.assign(manifest, {
        renderer: undefined,
        imports: undefined,
        capabilities: manifest.capabilities.filter((capability) => !composerCapabilities.includes(capability)),
      }),
    ) === "custom"
  )
}

/** Validates reviewed executable packages (Composer or managed window/server packages) without granting trust. */
export function executableKind(manifest: LocalPackage): "composer" | "managed" | undefined {
  if (manifest.main) return undefined
  if (composerKind(manifest)) return "composer"
  if (!manifest.renderer && !manifest.server) return undefined
  // Session Composer packages remain constrained to the strict composerKind contract.
  if (
    manifest.capabilities.includes("window.session.compose") ||
    manifest.capabilities.includes("window.session.composer.actions")
  )
    return undefined
  const capabilities = manifest.capabilities
  if (
    !capabilities.length ||
    capabilities.length !== new Set(capabilities).size ||
    capabilities.some((cap) => !(managedCapabilities as readonly string[]).includes(cap))
  )
    return undefined
  if (manifest.renderer) {
    const rendererImports = manifest.imports?.renderer
    if (
      !rendererImports ||
      rendererImports.length !== new Set(rendererImports).size ||
      rendererImports.some((name) => !(windowHostImports as readonly string[]).includes(name))
    )
      return undefined
  }
  if (!manifest.renderer && (manifest.imports || manifest.style)) return undefined
  if (manifest.style && !capabilities.includes("window.style")) return undefined
  if (manifest.server) {
    if (
      manifest.server.protocol &&
      (manifest.renderer ||
        manifest.assets.length ||
        manifest.server.imports.length ||
        capabilities.some((cap) => !cap.startsWith("server.") || cap === "server.network.external"))
    )
      return undefined
    if (
      manifest.server.id.startsWith("omnixa") ||
      manifest.server.imports.length !== new Set(manifest.server.imports).size ||
      manifest.server.imports.some((name) => !isServerImportAllowed(name))
    )
      return undefined
  }
  if (manifest.management) {
    if (!manifest.server || !capabilities.includes("server.rpc")) return undefined
    if (manifest.management.page !== undefined && (!manifest.renderer || !capabilities.includes("window.settings")))
      return undefined
  }
  if (manifest.assets.length > 0) {
    const doc = documentKind(
      Struct.assign(manifest, {
        renderer: undefined,
        style: undefined,
        imports: undefined,
        server: undefined,
        management: undefined,
        capabilities: capabilities.filter((cap) => cap.startsWith("asset.") || cap === "tool.read:notes/*"),
      }),
    )
    if (!doc) return undefined
  }
  return "managed"
}

export function isApprovedDigest(digestValue: string, approved?: string | readonly string[]): boolean {
  if (!approved) return false
  if (typeof approved === "string") return approved === digestValue
  return approved.includes(digestValue)
}

export function isExecutableCapabilities(capabilities: readonly string[]): boolean {
  return capabilities.some((cap) => cap.startsWith("window.") || cap.startsWith("server."))
}

const issue = Schema.Literals([
  "legacy",
  "mainBlocked",
  "executable",
  "unclassifiedFiles",
  "invalidAsset",
  "hostMismatch",
  "versionConflict",
  "unknownInstallation",
])

/** Static inspection of local archive bytes; contains no installation, authorization or readiness receipt. */
export const Preview = Schema.Struct({
  manifest: Schema.Union([Manifest, LocalPackage]),
  installedVersion: text(128).pipe(optional),
  installedDigest: digest.pipe(optional),
  origin: SourceOrigin.pipe(optional),
  sourceDigest: digest.pipe(optional),
  // Original GUI inspectors return only manifest, digest and files. Missing diagnostics grant no authority.
  issues: Schema.Array(issue).pipe(optional),
  unclassified: Schema.Array(path).pipe(optional),
  contentDigest: digest,
  files: Schema.Array(Schema.Struct({ path, byteLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), digest })),
}).annotate({ identifier: "GuiExtension.Preview" })
export interface Preview extends Schema.Schema.Type<typeof Preview> {}

/** Allows pure documents by default and reviewed executable code only for explicitly approved archive digests. */
export function installable(
  preview: Pick<Preview, "manifest" | "contentDigest" | "issues" | "installedVersion">,
  approvedDigest?: string | readonly string[],
): boolean {
  return (
    !preview.installedVersion &&
    preview.manifest.schema === "omnixa.local-package/1" &&
    ((preview.issues?.length === 0 && !!documentKind(preview.manifest)) ||
      (isApprovedDigest(preview.contentDigest, approvedDigest) &&
        !!executableKind(preview.manifest) &&
        preview.issues?.length === 1 &&
        preview.issues[0] === "executable"))
  )
}

/** Explicit minimal capability allowlist for isolated third-party Web Panel extensions (`omnixa.gui-extension/2`). */
export const webPanelCapabilities = [
  "session.context.read",
  "session.intent.propose",
  "panel.storage",
  "management.rpc",
] as const

export const WebPanelCapability = Schema.Literals(webPanelCapabilities).annotate({
  identifier: "GuiExtension.WebPanelCapability",
})
export type WebPanelCapability = typeof WebPanelCapability.Type

export const WebPanelSlot = Schema.Literals(["side_panel", "management_page"]).annotate({
  identifier: "GuiExtension.WebPanelSlot",
})
export type WebPanelSlot = typeof WebPanelSlot.Type

const managementPage = text(256).check(
  Schema.makeFilter<string>(
    (value) =>
      !value.includes("/") && !value.includes("\\") && !value.includes("..") && !/[\u0000-\u001f\u007f]/.test(value),
    { message: "management.page must be a logical page identifier without path separators or control characters" },
  ),
)

const managementMethod = text(128).check(
  Schema.makeFilter<string>((value) => !/[\u0000-\u001f\u007f]/.test(value), {
    message: "management.rpc.methods entries must not contain control characters",
  }),
)

/** Explicit backend binding declared by a `management_page` Web Panel. */
export const WebPanelManagement = Schema.Struct({
  server: Schema.Struct({
    id: text(256).check(
      Schema.makeFilter<string>((value) => !value.startsWith("omnixa"), {
        message: "management.server.id must not use the reserved omnixa namespace",
      }),
    ),
    packageID: text(128).check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/)),
  }),
  page: managementPage,
  rpc: Schema.Struct({
    id: text(256),
    methods: Schema.Array(managementMethod).check(
      Schema.makeFilter<readonly string[]>((items) => items.length > 0 && new Set(items).size === items.length, {
        message: "management.rpc.methods must be non-empty and unique",
      }),
    ),
  }),
}).annotate({ identifier: "GuiExtension.WebPanelManagement" })
export interface WebPanelManagement extends Schema.Schema.Type<typeof WebPanelManagement> {}

const webPanelEntry = path.check(Schema.isPattern(/\.html$/))

const webPanelCapabilitiesField = Schema.Array(WebPanelCapability)
  .check(
    Schema.makeFilter((items) => new Set(items).size === items.length, {
      message: "WebPanel capabilities must not contain duplicates",
    }),
  )
  .pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))

/**
 * Isolated third-party Web Panel manifest (`omnixa.gui-extension/2`).
 * Strictly separated from `omnixa.gui-extension/1` and `omnixa.local-package/1`:
 * fixed `runtime: "web_panel"`, forbids `main` (and excess properties), and capability declarations never auto-grant.
 */
export const WebPanelManifest = Schema.Struct({
  schema: Schema.Literal("omnixa.gui-extension/2"),
  runtime: Schema.Literal("web_panel"),
  ...identity,
  webPanel: Schema.Struct({
    entry: webPanelEntry,
    slot: WebPanelSlot,
    title: text(64),
  }),
  management: WebPanelManagement.pipe(optional),
  capabilities: webPanelCapabilitiesField,
})
  .check(
    Schema.makeFilter<{
      readonly webPanel: { readonly slot: "side_panel" | "management_page" }
      readonly management?: { readonly page?: string } | undefined
      readonly capabilities: readonly string[]
    }>(
      (manifest) =>
        manifest.webPanel.slot === "management_page"
          ? manifest.management?.page !== undefined && manifest.capabilities.includes("management.rpc")
          : manifest.management === undefined,
      {
        message: "management_page requires management and management.rpc; side_panel must not declare management",
      },
    ),
  )
  .annotate({
    identifier: "GuiExtension.WebPanelManifest",
    parseOptions: { onExcessProperty: "error" },
  })
export interface WebPanelManifest extends Schema.Schema.Type<typeof WebPanelManifest> {}

/** Read-only preview of a local `omnixa.gui-extension/2` archive; carries no installation or grant receipt. */
export const WebPanelPreview = Schema.Struct({
  manifest: WebPanelManifest,
  contentDigest: digest,
  files: Schema.Array(
    Schema.Struct({
      path,
      byteLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      digest,
    }),
  ),
}).annotate({ identifier: "GuiExtension.WebPanelPreview" })
export interface WebPanelPreview extends Schema.Schema.Type<typeof WebPanelPreview> {}

/** Canonical sorted deduplicated capability list for persistence and confirmation comparison. */
export function normalizeWebPanelCapabilities(
  capabilities: readonly WebPanelCapability[],
): readonly WebPanelCapability[] {
  return [...new Set(capabilities)].sort()
}

/** `omnixa*` namespace is reserved for official built-in extensions. */
export function isReservedWebPanelId(id: string): boolean {
  return id.startsWith("omnixa")
}
