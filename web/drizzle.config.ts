import { defineConfig } from "drizzle-kit"

// 本番にマイグレーションを適用する際に設定を失念し、ローカルの SQLite に暗黙のうちに適用されることを防止する
if (!process.env.NUXT_DATABASE_URL) {
  throw new Error("NUXT_DATABASE_URL が設定されていません")
}

// 接続先は nuxt.config.ts の runtimeConfig と同一の環境変数で切り替える
export default defineConfig({
  dialect: "turso",
  schema: "./server/database/schema",
  out: "./server/database/migrations",
  // DB の列名は snake_case にする。
  // server/database/client.ts の drizzle() にも同一の指定が必要である
  casing: "snake_case",
  dbCredentials: {
    url: process.env.NUXT_DATABASE_URL,
    authToken: process.env.NUXT_DATABASE_AUTH_TOKEN,
  },
})
