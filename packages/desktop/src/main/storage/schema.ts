import { blob, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core"

// Prompt drafts and history. `key` is `${storage}:${key}` as the renderer draft store writes it.
export const document = sqliteTable("document", {
  key: text().primaryKey(),
  value: text().notNull(),
})

// Images and text chunks referenced from documents by content hash. `touched_at` is the last time
// a blob was uploaded or a written document referenced it; collection leaves recent blobs alone.
export const blobs = sqliteTable("blob", {
  id: text().primaryKey(),
  data: blob({ mode: "buffer" }).notNull(),
  touched_at: integer().notNull().default(0),
})

// Everything the renderer persists through `platform.storage(name)`. `name` is the storage
// namespace the app chooses (still spelled like the `.dat` file it used to be) and `key` the
// entry within it, so the app's relocation and alias logic keeps working unchanged.
export const state = sqliteTable(
  "state",
  {
    name: text().notNull(),
    key: text().notNull(),
    value: text().notNull(),
    updated_at: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.name, table.key] })],
)

// GUI extensions. Installed archives carry their manifest and a revision that changes on every
// install or reload; built-ins get a row only once their enable state changes.
export const extension = sqliteTable("extension", {
  id: text().primaryKey(),
  enabled: integer({ mode: "boolean" }).notNull().default(true),
  manifest: text(),
  revision: text(),
})

// Every file of an installed archive, keyed by its archive path.
export const extensionFile = sqliteTable(
  "extension_file",
  {
    extension_id: text().notNull(),
    path: text().notNull(),
    data: blob({ mode: "buffer" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.extension_id, table.path] })],
)

// Isolated third-party Web Panel immutable artifacts (`omnixa.gui-extension/2`).
export const webPanelArtifact = sqliteTable(
  "web_panel_artifact",
  {
    extension_id: text().notNull(),
    content_digest: text().notNull(),
    version: text().notNull(),
    manifest_json: text().notNull(),
    installed_at: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.extension_id, table.content_digest] })],
)

// Immutable file blobs belonging to a Web Panel artifact, verified by per-file sha256.
export const webPanelArtifactFile = sqliteTable(
  "web_panel_artifact_file",
  {
    extension_id: text().notNull(),
    content_digest: text().notNull(),
    path: text().notNull(),
    sha256: text().notNull(),
    byte_length: integer().notNull(),
    data: blob({ mode: "buffer" }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.extension_id, table.content_digest, table.path] })],
)

// Exact content-bound capability grants for Web Panel artifacts; revoked per (extension_id, content_digest).
export const webPanelGrant = sqliteTable(
  "web_panel_grant",
  {
    extension_id: text().notNull(),
    content_digest: text().notNull(),
    granted_capabilities_json: text().notNull(),
    granted_at: integer().notNull(),
    revoked_at: integer(),
  },
  (table) => [primaryKey({ columns: [table.extension_id, table.content_digest] })],
)

// Active digest pointer, rollback digest, and monotonic revision per Web Panel extension id.
export const webPanelActivation = sqliteTable("web_panel_activation", {
  extension_id: text().primaryKey(),
  active_digest: text(),
  previous_digest: text(),
  enabled: integer().notNull().default(0),
  revision: integer().notNull().default(0),
})

// Digest-isolated panel user data; retained across disable/revoke/rollback/uninstall until explicitly purged.
export const webPanelStorage = sqliteTable(
  "web_panel_storage",
  {
    extension_id: text().notNull(),
    content_digest: text().notNull(),
    key: text().notNull(),
    value_json: text().notNull(),
    byte_length: integer().notNull(),
    updated_at: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.extension_id, table.content_digest, table.key] })],
)
