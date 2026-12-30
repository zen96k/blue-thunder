import { drizzle } from "drizzle-orm/libsql"

/**
 * libSQL（Turso）に接続する Drizzle の DB を作成する。
 * url が空の場合は例外を送出する。
 *
 * Nuxt の中（server/utils/db.ts）と GitHub Actions のスクリプトの両方から使用するため、Nuxt の機能に依存させない。
 */
export const createDb = ({
  url,
  authToken,
}: {
  url: string | undefined
  authToken: string | undefined
}) => {
  // 設定の失念に即座に気付けるよう、接続を作成する前に明確なエラーで停止する
  if (!url) {
    throw new Error("NUXT_DATABASE_URL が設定されていません")
  }
  return drizzle({
    connection: {
      url,
      // 空文字のまま渡すと、リモートの接続で空の Bearer トークンが送信されるため、未設定として扱う
      authToken: authToken || undefined,
    },
    // drizzle.config.ts と同様に、TypeScript の camelCase を DB の snake_case に対応させる
    casing: "snake_case",
  })
}

/** createDb で作成した DB の接続の型。 */
export type Db = ReturnType<typeof createDb>
