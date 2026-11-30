import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128142847_personal-memory-approved-revision",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`personal_memory\` ADD \`approved_revision\` integer;`)
    })
  },
}

export default migration
