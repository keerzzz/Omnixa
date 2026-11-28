import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128143207_notebook-kb-promotion",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`notebook_kb_promotion\` (
          \`id\` text PRIMARY KEY,
          \`notebook_id\` text NOT NULL,
          \`intent_id\` text NOT NULL,
          \`digest\` text NOT NULL,
          \`kb_note_id\` text NOT NULL,
          \`title\` text NOT NULL,
          \`scope\` text NOT NULL,
          \`provenance\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`fk_notebook_kb_promotion_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(
        `CREATE UNIQUE INDEX \`notebook_kb_promotion_intent_unique\` ON \`notebook_kb_promotion\` (\`notebook_id\`,\`intent_id\`);`,
      )
    })
  },
}

export default migration
