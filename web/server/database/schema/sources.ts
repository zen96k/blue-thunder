import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

// 取得先をデータとして保持し、取得先の追加時にアプリのコードを変更せずに済むようにする
export const sources = sqliteTable("sources", {
  id: integer().primaryKey({ autoIncrement: true }),
  // URL に使用する識別子（qiita、zenn）
  slug: text().notNull().unique(),
  // 画面に表示する名前
  name: text().notNull(),
  feedUrl: text().notNull(),
  createdAt: integer({ mode: "timestamp" }).notNull(),
  updatedAt: integer({ mode: "timestamp" }).notNull(),
})
