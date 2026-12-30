import { setup } from "@nuxt/test-utils/e2e"
import { join } from "node:path"
import { afterAll, beforeEach } from "vitest"
import { createArticlesDb, deleteArticles } from "./articles-db.ts"

// アプリをビルドし、テスト専用の DB に接続して起動する。
// DB の記事は各テストの前に全て削除する。
// plugins には、テストのためにアプリに追加する Nuxt のプラグインのパスを指定する
export const setupApp = async ({
  browser,
  plugins = [],
}: {
  browser: boolean
  plugins?: string[]
}) => {
  const { db, databaseUrl, removeDb } = await createArticlesDb()

  // afterAll は登録と逆の順に実行される。
  // サーバーの停止後に DB を削除するため、setup より先に登録する
  afterAll(async () => {
    await removeDb()
  })

  await setup({
    rootDir: join(import.meta.dirname, "../../.."),
    browser,
    nuxtConfig: { plugins },
    // シェルや web/.env に本番の接続情報が設定されていても使用しないよう、トークンも上書きする
    env: { NUXT_DATABASE_URL: databaseUrl, NUXT_DATABASE_AUTH_TOKEN: "" },
  })

  beforeEach(async () => {
    await deleteArticles({ db })
  })

  return { db }
}
