import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261208030533_execution-source-bindings",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`session_external_execution\` (
          \`execution_id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`binding_id\` text,
          \`generation\` integer,
          \`input_id\` text NOT NULL,
          \`source_id\` text NOT NULL,
          \`contribution_id\` text NOT NULL,
          \`producer\` text,
          \`requested_selection\` text NOT NULL,
          \`resolved_runtime\` text,
          \`phase\` text NOT NULL,
          \`native_id\` text,
          \`native_turn_id\` text,
          \`assistant_message_id\` text,
          \`error_code\` text,
          \`error_message\` text,
          \`recovery_reason\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_session_external_execution_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_handoff_receipt\` (
          \`receipt_id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`binding_id\` text NOT NULL,
          \`generation\` integer NOT NULL,
          \`execution_id\` text NOT NULL,
          \`strategy\` text NOT NULL,
          \`status\` text NOT NULL,
          \`from_message_seq\` integer NOT NULL,
          \`through_message_seq\` integer NOT NULL,
          \`instruction_epoch\` integer NOT NULL,
          \`data\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_settled\` integer,
          CONSTRAINT \`fk_session_handoff_receipt_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_native_binding\` (
          \`binding_id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`generation\` integer NOT NULL,
          \`source_id\` text NOT NULL,
          \`contribution_id\` text NOT NULL,
          \`producer\` text,
          \`location_directory\` text NOT NULL,
          \`location_workspace_id\` text,
          \`connection_key\` text NOT NULL,
          \`credential_id\` text,
          \`native_id\` text NOT NULL,
          \`protocol_identity\` text NOT NULL,
          \`resolved_runtime\` text,
          \`status\` text NOT NULL,
          \`last_execution_id\` text,
          \`last_turn_id\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_session_native_binding_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`session_source_adoption\` (
          \`id\` text PRIMARY KEY,
          \`session_id\` text NOT NULL,
          \`plan_digest\` text NOT NULL,
          \`execution_digest\` text NOT NULL,
          \`location_directory\` text NOT NULL,
          \`location_workspace_id\` text,
          \`selection_key\` text NOT NULL,
          \`source_id\` text NOT NULL,
          \`contribution_id\` text NOT NULL,
          \`producer\` text NOT NULL,
          \`connection_key\` text NOT NULL,
          \`capabilities\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`fk_session_source_adoption_session_id_session_v2_id_fk\` FOREIGN KEY (\`session_id\`) REFERENCES \`session_v2\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`ALTER TABLE \`session_v2\` ADD \`execution_source\` text;`)
      yield* tx.run(
        `CREATE INDEX \`session_external_execution_session_idx\` ON \`session_external_execution\` (\`session_id\`,\`time_created\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_external_execution_input_idx\` ON \`session_external_execution\` (\`session_id\`,\`input_id\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_handoff_receipt_session_binding_idx\` ON \`session_handoff_receipt\` (\`session_id\`,\`binding_id\`,\`generation\`,\`through_message_seq\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_handoff_receipt_execution_idx\` ON \`session_handoff_receipt\` (\`execution_id\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_native_binding_session_idx\` ON \`session_native_binding\` (\`session_id\`,\`generation\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_native_binding_session_source_idx\` ON \`session_native_binding\` (\`session_id\`,\`source_id\`,\`status\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`session_native_binding_active_native_idx\` ON \`session_native_binding\` (\`source_id\`,\`connection_key\`,\`native_id\`) WHERE "session_native_binding"."status" = 'active';`,
      )
      yield* tx.run(
        `CREATE INDEX \`session_source_adoption_session_idx\` ON \`session_source_adoption\` (\`session_id\`,\`time_created\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`session_source_adoption_unique_idx\` ON \`session_source_adoption\` (\`session_id\`,\`execution_digest\`,\`contribution_id\`,\`connection_key\`);`,
      )
    })
  },
}

export default migration
