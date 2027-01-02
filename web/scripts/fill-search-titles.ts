import { fillSearchTitles } from "../server/articles/application/fill-search-titles.ts"
import { createDb } from "../server/database/client.ts"

// GitHub Actions から手動で実行する。
// 接続先は Nuxt と同一の環境変数から取得する
const db = createDb({
  url: process.env.NUXT_DATABASE_URL,
  authToken: process.env.NUXT_DATABASE_AUTH_TOKEN,
})

await fillSearchTitles({ db })
