CREATE TABLE IF NOT EXISTS `logins` (
	`id` text PRIMARY KEY,
	`origin` text NOT NULL,
	`username` text NOT NULL,
	`password` blob NOT NULL,
	`title` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_used_at` integer,
	`times_used` integer DEFAULT 0 NOT NULL,
	`source` text NOT NULL,
	CONSTRAINT `logins_origin_username_unique` UNIQUE(`origin`,`username`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `never_save` (
	`origin` text PRIMARY KEY,
	`added_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `passkeys` (
	`id` text PRIMARY KEY,
	`rp_id` text NOT NULL,
	`rp_name` text,
	`user_handle` text NOT NULL,
	`user_name` text NOT NULL,
	`user_display_name` text,
	`algorithm` integer NOT NULL,
	`private_key` blob NOT NULL,
	`sign_count` integer DEFAULT 0 NOT NULL,
	`backup_eligible` integer DEFAULT true NOT NULL,
	`backup_state` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `passkeys_rp_id` ON `passkeys` (`rp_id`);