import { refreshArticles } from "../server/articles/application/refresh-articles.ts"
import { createDb } from "../server/database/client.ts"

// GitHub Actions から定期実行する。
// 接続先は Nuxt と同一の環境変数から取得する
const db = createDb({
  url: process.env.NUXT_DATABASE_URL,
  authToken: process.env.NUXT_DATABASE_AUTH_TOKEN,
})

await refreshArticles({ db })
