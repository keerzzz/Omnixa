import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261222164311_provider-connections",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`session_inbox_cancelled\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          CONSTRAINT \`fk_session_inbox_cancelled_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`selection_revision\` integer DEFAULT 0 NOT NULL;`)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`model_bindings\` text;`)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`execution_model\` text;`)
    })
  },
}

export default migration
