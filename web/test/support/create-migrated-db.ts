import { migrate } from "drizzle-orm/libsql/migrator"
import { join } from "node:path"
import { createDb } from "../../server/database/client.ts"

// テスト用の DB に接続し、マイグレーションを適用する
export const createMigratedDb = async ({ url }: { url: string }) => {
  const db = createDb({ url, authToken: undefined })
  await migrate(db, {
    migrationsFolder: join(
      import.meta.dirname,
      "../../server/database/migrations",
    ),
  })
  return db
}
