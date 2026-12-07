import { Schema } from "effect"
import { Extension, Store } from "../sdk"
import en from "./i18n/en"

export default Extension.define({
  id: "assistant-kb",
  stores: {
    drafts: Store.session(
      Schema.Struct({
        activeKey: Schema.optional(Schema.String),
        items: Schema.Record(
          Schema.String,
          Schema.Struct({
            title: Schema.String,
            content: Schema.String,
          }),
        ),
        saved: Schema.Record(Schema.String, Schema.Boolean),
      }),
      { items: {}, saved: {} },
    ),
  },
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
