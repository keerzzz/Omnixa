export * as GuiExtension from "./gui-extension.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/** Maximum local GUI archive size before expansion, and maximum total expanded file bytes. */
export const archiveLimit = 104_857_600

const text = (maximum: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(maximum))
const path = text(1_024)
const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

/** Existing local GUI archive metadata. A declaration of entrypoints never authorizes their execution. */
export const Manifest = Schema.Struct({
  schema: Schema.Literal("omnixa.gui-extension/1"),
  id: text(128).check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/)),
  name: text(256),
  version: text(128),
  renderer: path,
  main: path.pipe(optional),
  style: path.pipe(optional),
  imports: Schema.Struct({
    renderer: Schema.Array(Schema.String),
    main: Schema.Array(Schema.String).pipe(optional),
  }),
}).annotate({ identifier: "GuiExtension.Manifest" })
export interface Manifest extends Schema.Schema.Type<typeof Manifest> {}

/** Static inspection of local archive bytes; contains no installation, authorization or readiness receipt. */
export const Preview = Schema.Struct({
  manifest: Manifest,
  contentDigest: digest,
  files: Schema.Array(Schema.Struct({ path, byteLength: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), digest })),
}).annotate({ identifier: "GuiExtension.Preview" })
export interface Preview extends Schema.Schema.Type<typeof Preview> {}
