import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128122050_personal-memory-revision",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`personal_memory\` ADD \`revision\` integer DEFAULT 1 NOT NULL;`)
    })
  },
}

export default migration
