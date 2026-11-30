import { Effect } from "effect"
import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261128132106_notebook-research",
  up(tx) {
    return Effect.gen(function* () {
      yield* tx.run(`
        CREATE TABLE \`notebook_research_run\` (
          \`id\` text PRIMARY KEY,
          \`notebook_id\` text NOT NULL,
          \`intent_id\` text NOT NULL,
          \`kind\` text NOT NULL,
          \`studio_format\` text,
          \`digest\` text NOT NULL,
          \`prompt\` text NOT NULL,
          \`session_id\` text NOT NULL,
          \`input_id\` text NOT NULL,
          \`selected_refs\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_notebook_research_run_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(`
        CREATE TABLE \`notebook_studio_artifact\` (
          \`id\` text PRIMARY KEY,
          \`notebook_id\` text NOT NULL,
          \`run_id\` text NOT NULL,
          \`format\` text NOT NULL,
          \`title\` text NOT NULL,
          \`content\` text NOT NULL,
          \`citations\` text NOT NULL,
          \`time_created\` integer NOT NULL,
          CONSTRAINT \`fk_notebook_studio_artifact_notebook_id_notebook_id_fk\` FOREIGN KEY (\`notebook_id\`) REFERENCES \`notebook\`(\`id\`) ON DELETE CASCADE,
          CONSTRAINT \`fk_notebook_studio_artifact_run_id_notebook_research_run_id_fk\` FOREIGN KEY (\`run_id\`) REFERENCES \`notebook_research_run\`(\`id\`) ON DELETE CASCADE
        );
      `)
      yield* tx.run(
        `CREATE UNIQUE INDEX \`notebook_research_intent_unique\` ON \`notebook_research_run\` (\`notebook_id\`,\`intent_id\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`notebook_research_session_unique\` ON \`notebook_research_run\` (\`session_id\`);`,
      )
      yield* tx.run(
        `CREATE UNIQUE INDEX \`notebook_studio_artifact_run_unique\` ON \`notebook_studio_artifact\` (\`run_id\`);`,
      )
      yield* tx.run(
        `CREATE INDEX \`notebook_studio_artifact_notebook_idx\` ON \`notebook_studio_artifact\` (\`notebook_id\`);`,
      )
    })
  },
}

export default migration
