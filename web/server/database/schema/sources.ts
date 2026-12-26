import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

// 取得先をデータとして保持し、取得先の追加時にアプリのコードを変更せずに済むようにする
export const sources = sqliteTable("sources", {
  id: integer().primaryKey({ autoIncrement: true }),
  slug: text().notNull().unique(), // URL に使用する識別子（qiita、zenn）
  name: text().notNull(), // 画面に表示する名前
  feedUrl: text().notNull(),
  createdAt: integer({ mode: "timestamp" }).notNull(),
  updatedAt: integer({ mode: "timestamp" }).notNull(),
})
