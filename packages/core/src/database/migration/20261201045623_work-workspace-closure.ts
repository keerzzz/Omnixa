import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261201045623_work-workspace-closure",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`session_work_snapshot\` (
          \`session_id\` text PRIMARY KEY,
          \`digest\` text NOT NULL,
          \`data\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`fk_session_work_snapshot_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`work_artifact_intent\` (
          \`session_id\` text NOT NULL,
          \`client_intent_id\` text NOT NULL,
          \`request_digest\` text NOT NULL,
          \`artifact_id\` text NOT NULL,
          \`record\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`work_artifact_intent_pk\` PRIMARY KEY(\`session_id\`, \`client_intent_id\`),
          CONSTRAINT \`fk_work_artifact_intent_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`work_artifact\` (
          \`session_id\` text PRIMARY KEY,
          \`id\` text NOT NULL,
          \`message_id\` text NOT NULL,
          \`content_digest\` text NOT NULL,
          \`file_digest\` text NOT NULL,
          \`kind\` text NOT NULL,
          \`title\` text NOT NULL,
          \`media_type\` text NOT NULL,
          \`relative_path\` text NOT NULL,
          \`status\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_work_artifact_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`preset_category_id\` text;`)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`work_contract\` text;`)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`work_review\` text;`)
    })
  },
}

export default migration
