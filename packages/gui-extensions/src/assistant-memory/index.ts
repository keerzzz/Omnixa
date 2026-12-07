import { Schema } from "effect"
import { Extension, Store } from "../sdk"
import en from "./i18n/en"

export default Extension.define({
  id: "assistant-memory",
  stores: {
    drafts: Store.session(
      Schema.Struct({
        activeKey: Schema.optional(Schema.String),
        items: Schema.Record(
          Schema.String,
          Schema.Struct({
            content: Schema.String,
            sensitivity: Schema.Literals(["low", "medium", "high"]),
            sourceMessageID: Schema.optional(Schema.String),
          }),
        ),
        saved: Schema.Record(Schema.String, Schema.Boolean),
      }),
      { items: {}, saved: {} },
    ),
  },
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
