import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261129020114_notebook-ask-target",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`notebook_research_run\` ADD \`ask_target\` text;`)
    })
  },
}

export default migration
