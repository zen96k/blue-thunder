import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

// 取得先をデータで持ち、取得先を増やすときにアプリのコードを変えずに済むようにする
export const sources = sqliteTable("sources", {
  id: integer().primaryKey({ autoIncrement: true }),
  slug: text().notNull().unique(), // URL に使う識別子（qiita、zenn）
  name: text().notNull(), // 画面に出す名前
  feedUrl: text().notNull(),
  createdAt: integer({ mode: "timestamp" }).notNull(),
  updatedAt: integer({ mode: "timestamp" }).notNull(),
})
