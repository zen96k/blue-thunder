import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { sources } from "./sources.ts"

export const articles = sqliteTable("articles", {
  // 記事の ID
  id: integer().primaryKey({ autoIncrement: true }),
  // 記事の取得先の ID
  sourceId: integer()
    .notNull()
    .references(() => sources.id),
  // 記事のページの URL。
  // utm_* のパラメータのみを除外して保存し、重複判定に使用する
  url: text().notNull().unique(),
  // リンク切れかどうか。
  // リンク切れの記事は、復帰した場合に再び表示できるよう、削除せずに一覧から除外する
  isLinkBroken: integer({ mode: "boolean" }).notNull(),
  // 画面に表示するタイトル
  title: text().notNull(),
  // 表記の違いを統一した、検索用のタイトル
  searchTitle: text().notNull(),
  // 著者の名前または ID。
  // フィードによっては記事ごとに含まれていない場合があるため、NULL でも保存可能にする
  author: text(),
  // 投稿日時。
  // 著者と同じ理由で、NULL でも保存可能にする
  publishedAt: integer({ mode: "timestamp" }),
  // データを追加した日時
  createdAt: integer({ mode: "timestamp" }).notNull(),
  // データを最後に更新した日時。
  // checkedAt は確認のたびに変わるため、checkedAt だけの変更では更新しない
  updatedAt: integer({ mode: "timestamp" }).notNull(),
  // 記事のページの確認を最後に試みた日時。
  // 未確認の場合は createdAt と同じ値とする
  checkedAt: integer({ mode: "timestamp" }).notNull(),
})
