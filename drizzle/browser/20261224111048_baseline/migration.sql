CREATE TABLE IF NOT EXISTS `downloads` (
	`id` text PRIMARY KEY,
	`url` text NOT NULL,
	`filename` text NOT NULL,
	`path` text,
	`state` text NOT NULL,
	`total_bytes` integer NOT NULL,
	`received_bytes` integer NOT NULL,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `folders` (
	`id` text PRIMARY KEY,
	`space_id` text NOT NULL,
	`name` text NOT NULL,
	`parent_id` text,
	`pinned` integer DEFAULT true NOT NULL,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_folders_space_id_spaces_id_fk` FOREIGN KEY (`space_id`) REFERENCES `spaces`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_folders_parent_id_folders_id_fk` FOREIGN KEY (`parent_id`) REFERENCES `folders`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `history` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`tab_id` text,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`visited_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `preferences` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `pending_space_cleanup` (
	`space_id` text PRIMARY KEY
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `spaces` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`position` integer NOT NULL,
	`theme` text
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `tabs` (
	`id` text PRIMARY KEY,
	`space_id` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL,
	`favicon` text,
	`pinned` integer DEFAULT false NOT NULL,
	`favorite` integer DEFAULT false NOT NULL,
	`folder_id` text,
	`position` integer NOT NULL,
	`created_at` integer NOT NULL,
	`last_active_at` integer NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_tabs_space_id_spaces_id_fk` FOREIGN KEY (`space_id`) REFERENCES `spaces`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `history_visited_at` ON `history` ("visited_at" desc);