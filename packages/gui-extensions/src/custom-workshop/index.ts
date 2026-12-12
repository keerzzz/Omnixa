import { Schema } from "effect"
import { Extension, Store } from "../sdk"
import { ProposalReview } from "../skill-proposals/contract"
import en from "./i18n/en"

export default Extension.define({
  id: "custom-workshop",
  uses: { review: ProposalReview },
  stores: {
    ui: Store.session(
      Schema.Struct({
        viewMode: Schema.Literals(["blueprint", "advanced"]),
        dismissed: Schema.Boolean,
      }),
      { viewMode: "blueprint", dismissed: false },
    ),
  },
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
