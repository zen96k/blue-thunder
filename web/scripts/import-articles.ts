import { createDb } from "../server/database/client.ts"
import { importArticles } from "../server/feeds/import-articles.ts"

// GitHub Actions から定期実行する。接続先は Nuxt と同じ環境変数で受け取る
const db = createDb({
  url: process.env.NUXT_DATABASE_URL,
  authToken: process.env.NUXT_DATABASE_AUTH_TOKEN,
})

await importArticles({ db })
