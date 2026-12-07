import { Schema } from "effect"
import { Extension, Store } from "../sdk"
import en from "./i18n/en"

export default Extension.define({
  id: "assistant-reminder",
  stores: {
    confirmations: Store.session(
      Schema.Struct({
        activeKey: Schema.optional(Schema.String),
        pending: Schema.Record(
          Schema.String,
          Schema.Struct({
            clientIntentID: Schema.String,
            content: Schema.String,
            dueAt: Schema.Number,
            timezone: Schema.String,
          }),
        ),
        drafts: Schema.optional(
          Schema.Record(
            Schema.String,
            Schema.Struct({
              content: Schema.String,
              dueAt: Schema.Number,
              timezone: Schema.String,
            }),
          ),
        ),
        saved: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
      }),
      { pending: {}, drafts: {}, saved: {} },
    ),
  },
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
