CREATE TABLE `web_panel_activation` (
	`extension_id` text PRIMARY KEY,
	`active_digest` text,
	`previous_digest` text,
	`enabled` integer DEFAULT 0 NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `web_panel_artifact` (
	`extension_id` text NOT NULL,
	`content_digest` text NOT NULL,
	`version` text NOT NULL,
	`manifest_json` text NOT NULL,
	`installed_at` integer NOT NULL,
	CONSTRAINT `web_panel_artifact_pk` PRIMARY KEY(`extension_id`, `content_digest`)
);
--> statement-breakpoint
CREATE TABLE `web_panel_artifact_file` (
	`extension_id` text NOT NULL,
	`content_digest` text NOT NULL,
	`path` text NOT NULL,
	`sha256` text NOT NULL,
	`byte_length` integer NOT NULL,
	`data` blob NOT NULL,
	CONSTRAINT `web_panel_artifact_file_pk` PRIMARY KEY(`extension_id`, `content_digest`, `path`)
);
--> statement-breakpoint
CREATE TABLE `web_panel_grant` (
	`extension_id` text NOT NULL,
	`content_digest` text NOT NULL,
	`granted_capabilities_json` text NOT NULL,
	`granted_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT `web_panel_grant_pk` PRIMARY KEY(`extension_id`, `content_digest`)
);
--> statement-breakpoint
CREATE TABLE `web_panel_storage` (
	`extension_id` text NOT NULL,
	`content_digest` text NOT NULL,
	`key` text NOT NULL,
	`value_json` text NOT NULL,
	`byte_length` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `web_panel_storage_pk` PRIMARY KEY(`extension_id`, `content_digest`, `key`)
);
