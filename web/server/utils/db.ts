import { createDb } from "../database/client.ts"

let db: ReturnType<typeof createDb> | undefined

/**
 * runtimeConfig の設定で DB に接続し、2回目以降は同一の接続を返す。
 *
 * 環境変数による runtimeConfig の上書きは実行時に読まれるため、読み込み時ではなく初回の呼び出しで接続を作成する。
 */
export const useDb = () => {
  if (!db) {
    const { databaseUrl, databaseAuthToken } = useRuntimeConfig()
    db = createDb({ url: databaseUrl, authToken: databaseAuthToken })
  }
  return db
}
