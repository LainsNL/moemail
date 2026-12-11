ALTER TABLE `email_share` ADD `enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `email_share` ADD `allow_send` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `email_share` ADD `allow_delete` integer DEFAULT false NOT NULL;