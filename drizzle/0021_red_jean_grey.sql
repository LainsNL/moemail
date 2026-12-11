CREATE TABLE `attachment_chunk` (
	`id` text PRIMARY KEY NOT NULL,
	`attachment_id` text NOT NULL,
	`chunk_index` integer NOT NULL,
	`content` text NOT NULL,
	FOREIGN KEY (`attachment_id`) REFERENCES `attachment`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attachment_chunk_attachment_idx_unique` ON `attachment_chunk` (`attachment_id`,`chunk_index`);