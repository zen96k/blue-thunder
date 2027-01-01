-- ALTER TABLE では列が末尾に追加されるため、関係する列の直後に追加できるようテーブルを再作成する。
-- 既存の記事は、リンク切れではない未確認の記事として扱う
CREATE TABLE `__new_articles` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` integer NOT NULL,
	`url` text NOT NULL,
	`is_link_broken` integer NOT NULL,
	`title` text NOT NULL,
	`search_title` text NOT NULL,
	`author` text,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`checked_at` integer NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_articles` (`id`, `source_id`, `url`, `is_link_broken`, `title`, `search_title`, `author`, `published_at`, `created_at`, `updated_at`, `checked_at`)
SELECT `id`, `source_id`, `url`, 0, `title`, `search_title`, `author`, `published_at`, `created_at`, `updated_at`, `created_at` FROM `articles`;
--> statement-breakpoint
-- 削除された記事の id を再び割り当てないよう、最後に割り当てた番号の記録を引き継ぐ
DELETE FROM `sqlite_sequence` WHERE `name` = '__new_articles';
--> statement-breakpoint
INSERT INTO `sqlite_sequence` (`name`, `seq`)
SELECT '__new_articles', `seq` FROM `sqlite_sequence` WHERE `name` = 'articles';
--> statement-breakpoint
DROP TABLE `articles`;
--> statement-breakpoint
ALTER TABLE `__new_articles` RENAME TO `articles`;
--> statement-breakpoint
CREATE UNIQUE INDEX `articles_url_unique` ON `articles` (`url`);
