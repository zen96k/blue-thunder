import { drizzle } from "drizzle-orm/libsql"

/**
 * libSQL（Turso）に接続する Drizzle の DB を作成する。url が空のときは例外を投げる。
 *
 * Nuxt の中（server/utils/db.ts）と GitHub Actions のスクリプトの両方から使うため、Nuxt の機能に依存させない。
 */
export const createDb = ({
  url,
  authToken,
}: {
  url: string | undefined
  authToken: string | undefined
}) => {
  // 設定を忘れたことにすぐ気づけるよう、接続を作る前に分かりやすいエラーで止める
  if (!url) {
    throw new Error("NUXT_DATABASE_URL が設定されていません")
  }
  return drizzle({
    connection: { url, authToken: authToken || undefined },
    // drizzle.config.ts と同じく、TypeScript の camelCase を DB の snake_case に対応させる
    casing: "snake_case",
  })
}
