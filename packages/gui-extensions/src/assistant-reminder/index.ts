import { Schema } from "effect"
import { Extension, Store } from "../sdk"
import en from "./i18n/en"

export default Extension.define({
  id: "assistant-reminder",
  stores: {
    confirmations: Store.session(
      Schema.Struct({
        pending: Schema.Record(
          Schema.String,
          Schema.Struct({
            clientIntentID: Schema.String,
            content: Schema.String,
            dueAt: Schema.Number,
            timezone: Schema.String,
          }),
        ),
      }),
      { pending: {} },
    ),
  },
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
