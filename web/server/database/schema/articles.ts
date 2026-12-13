import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"
import { sources } from "./sources.ts"

export const articles = sqliteTable("articles", {
  id: integer().primaryKey({ autoIncrement: true }),
  sourceId: integer()
    .notNull()
    .references(() => sources.id),
  url: text().notNull().unique(), // utm_* のパラメータだけを外して保存し、重複判定に使う
  title: text().notNull(),
  // 著者（author）と投稿日時（publishedAt）は、フィードによっては記事ごとに入っていないことがあるため、NULL でも保存できるようにする
  author: text(),
  publishedAt: integer({ mode: "timestamp" }),
  createdAt: integer({ mode: "timestamp" }).notNull(), // 初めて取得した日時
  updatedAt: integer({ mode: "timestamp" }).notNull(), // タイトルなどが変わった日時
  lastFetchedAt: integer({ mode: "timestamp" }).notNull(), // 最後に取得した日時。今の人気記事の判定に使う
})
