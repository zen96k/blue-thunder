import { drizzle } from "drizzle-orm/libsql"

let db: ReturnType<typeof drizzle> | undefined

// 環境変数による runtimeConfig の上書きは実行時に読まれるため、読み込み時ではなく初回の呼び出しで接続を作る
export function useDb() {
  if (!db) {
    const { databaseUrl, databaseAuthToken } = useRuntimeConfig()
    if (!databaseUrl) {
      throw new Error("NUXT_DATABASE_URL が設定されていません")
    }
    db = drizzle({
      // drizzle.config.ts と同じく、TypeScript の camelCase を DB の snake_case に対応させる
      casing: "snake_case",
      connection: {
        url: databaseUrl,
        authToken: databaseAuthToken || undefined,
      },
    })
  }
  return db
}
