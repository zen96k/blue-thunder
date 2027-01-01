import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

// 取得先をデータとして保持し、取得先の追加時にアプリのコードを変更せずに済むようにする
export const sources = sqliteTable("sources", {
  // 取得先の ID
  id: integer().primaryKey({ autoIncrement: true }),
  // URL に使用する識別子（qiita、zenn）
  slug: text().notNull().unique(),
  // 画面に表示する名前
  name: text().notNull(),
  // 記事の取り込みに使用するフィードの URL
  feedUrl: text().notNull(),
  // データを追加した日時
  createdAt: integer({ mode: "timestamp" }).notNull(),
  // データを最後に更新した日時
  updatedAt: integer({ mode: "timestamp" }).notNull(),
})
