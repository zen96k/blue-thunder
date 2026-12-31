import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { sources } from "./sources.ts"

export const articles = sqliteTable("articles", {
  id: integer().primaryKey({ autoIncrement: true }),
  sourceId: integer()
    .notNull()
    .references(() => sources.id),
  // utm_* のパラメータのみを除外して保存し、重複判定に使用する
  url: text().notNull().unique(),
  title: text().notNull(),
  // 表記の違いを統一したタイトル
  searchTitle: text().notNull(),
  // 著者（author）と投稿日時（publishedAt）は、フィードによっては記事ごとに含まれていない場合があるため、NULL でも保存可能にする
  author: text(),
  publishedAt: integer({ mode: "timestamp" }),
  // 初めて取得した日時
  createdAt: integer({ mode: "timestamp" }).notNull(),
  // タイトルなどが変更された日時
  updatedAt: integer({ mode: "timestamp" }).notNull(),
  // 最後に取得した日時。
  // 現在の人気記事の判定に使用する
  lastFetchedAt: integer({ mode: "timestamp" }).notNull(),
})
