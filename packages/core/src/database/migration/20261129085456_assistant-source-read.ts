import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261129085456_assistant-source-read",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`assistant_source_read\` (
          \`session_id\` text NOT NULL,
          \`message_id\` text NOT NULL,
          \`call_id\` text NOT NULL,
          \`note_id\` text NOT NULL,
          \`line\` integer NOT NULL,
          \`body_hash\` text NOT NULL,
          \`line_hash\` text NOT NULL,
          \`notebook\` text,
          CONSTRAINT \`assistant_source_read_pk\` PRIMARY KEY(\`session_id\`, \`message_id\`, \`call_id\`),
          CONSTRAINT \`fk_assistant_source_read_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_assistant_source_read_message_id_session_message_id_fk\` FOREIGN KEY (\`message_id\`) REFERENCES \`session_message\`(\`id\`) ON DELETE CASCADE
        );
      `)
    })
  },
}

export default migration
