import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20270101100024_session-input-ownership",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`ALTER TABLE \`session_external_execution\` ADD \`input_enqueued_seq\` integer;`)
      yield* tx.run(`ALTER TABLE \`session_input_result\` ADD \`enqueued_seq\` integer;`)
    })
  },
}

export default migration
