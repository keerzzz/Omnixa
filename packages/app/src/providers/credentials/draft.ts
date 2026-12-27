import { Schema } from "effect"
import { ModelSource } from "@omnixa/schema/model-source"
import { Persistence } from "@/runtime/persistence/schema"

const Overrides = Persistence.struct({
  family: Persistence.optional(Schema.String),
  tools: Persistence.optional(Schema.Literals(["auto", "supported", "unsupported"])),
  input: Persistence.optional(Schema.String),
  output: Persistence.optional(Schema.String),
  context: Persistence.optional(Schema.String),
  inputLimit: Persistence.optional(Schema.String),
  outputLimit: Persistence.optional(Schema.String),
  compatibility: Persistence.optional(Schema.String),
  cost: Persistence.optional(Schema.String),
  quoteValidFrom: Persistence.optional(Schema.String),
  quoteValidUntil: Persistence.optional(Schema.String),
  quoteReset: Persistence.optional(Schema.Boolean),
  thinkingMode: Persistence.optional(Schema.Literals(["auto", "preserve", "custom", "hidden"])),
  thinkingLevels: Persistence.optional(Persistence.array(Schema.String)),
  thinkingValues: Persistence.optional(Persistence.record(Schema.String)),
  customLevelProtocols: Persistence.optional(
    Persistence.record(Schema.Literals(["chat", "responses", "messages", "google"])),
  ),
  preservedVariantCount: Persistence.optional(Schema.Number),
})

// Keys, header values, cached source identities and submission requests never enter this draft.
export const ProviderDraft = Persistence.struct({
  value: Persistence.optional(
    Persistence.struct({
      providerID: Schema.String,
      name: Schema.String,
      baseURL: Schema.String,
      protocol: Persistence.optional(Schema.Literals(["chat", "responses", "messages", "google"])),
      credentialAction: Schema.Literals(["keep", "use", "create"]),
      credentialID: Schema.String,
      credentialLabel: Persistence.optional(Schema.String),
      editingConnection: Persistence.optional(Schema.toEncoded(ModelSource.ConnectionRef)),
      envNames: Persistence.optional(Schema.String),
      existingProviderID: Persistence.optional(Schema.String),
      newConnection: Persistence.optional(Schema.Boolean),
      targetPath: Persistence.optional(Schema.String),
      expectedDigest: Persistence.optional(Schema.NullOr(Schema.String)),
      models: Persistence.array(
        Persistence.struct({
          id: Schema.String,
          name: Schema.String,
          configID: Persistence.optional(Schema.String),
          overrides: Persistence.optional(Overrides),
          // A partially entered price must survive closing the window without becoming a zero price.
          priceRows: Persistence.optional(
            Persistence.array(
              Persistence.struct({
                tierSize: Schema.String,
                input: Schema.String,
                output: Schema.String,
                cacheRead: Schema.String,
                cacheWrite: Schema.String,
              }),
            ),
          ),
        }),
      ),
      headers: Persistence.array(
        Persistence.struct({
          key: Schema.String,
          configKey: Persistence.optional(Schema.String),
          redacted: Persistence.optional(Schema.Boolean),
        }),
      ),
      discovery: Persistence.optional(
        Persistence.struct({
          enabled: Schema.Boolean,
          autoSync: Schema.Boolean,
          listURL: Schema.String,
          listProtocol: Schema.Literals(["auto", "openai", "anthropic", "google"]),
        }),
      ),
    }),
  ),
})
