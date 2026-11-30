import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128125159_notebook-core",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`notebook_note\` (
          \`id\` text PRIMARY KEY,
          \`notebook_id\` text NOT NULL,
          \`title\` text NOT NULL,
          \`content\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_notebook_note_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`notebook_segment\` (
          \`id\` text PRIMARY KEY,
          \`version_id\` text NOT NULL,
          \`notebook_id\` text NOT NULL,
          \`source_id\` text NOT NULL,
          \`ordinal\` integer NOT NULL,
          \`text\` text NOT NULL,
          CONSTRAINT \`fk_notebook_segment_version_id_notebook_source_version_id_fk\` FOREIGN KEY (\`version_id\`) REFERENCES \`notebook_source_version\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_notebook_segment_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_notebook_segment_source_id_notebook_source_id_fk\` FOREIGN KEY (\`source_id\`) REFERENCES \`notebook_source\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`notebook_source\` (
          \`id\` text PRIMARY KEY,
          \`notebook_id\` text NOT NULL,
          \`title\` text NOT NULL,
          \`current_version_id\` text NOT NULL,
          \`current_version\` integer DEFAULT 1 NOT NULL,
          \`deleted_at\` integer,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_notebook_source_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`notebook_source_version\` (
          \`id\` text PRIMARY KEY,
          \`source_id\` text NOT NULL,
          \`notebook_id\` text NOT NULL,
          \`version\` integer NOT NULL,
          \`content\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`fk_notebook_source_version_source_id_notebook_source_id_fk\` FOREIGN KEY (\`source_id\`) REFERENCES \`notebook_source\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_notebook_source_version_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`notebook\` (
          \`id\` text PRIMARY KEY,
          \`title\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `)
      yield* tx.run(`CREATE INDEX \`notebook_note_notebook_idx\` ON \`notebook_note\` (\`notebook_id\`);`)
      yield* tx.run(
        `CREATE INDEX \`notebook_segment_version_idx\` ON \`notebook_segment\` (\`version_id\`,\`ordinal\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`notebook_source_notebook_idx\` ON \`notebook_source\` (\`notebook_id\`,\`deleted_at\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`notebook_source_version_source_idx\` ON \`notebook_source_version\` (\`source_id\`,\`version\`);`,
      )
    })
  },
}

export default migration
