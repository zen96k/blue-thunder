import { migrate } from "drizzle-orm/libsql/migrator"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createDb } from "../../../server/database/client.ts"
import { articles } from "../../../server/database/schema/articles.ts"

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>フィード</title>
    <item>
      <title>記事 1</title>
      <link>https://example.com/articles/1</link>
    </item>
  </channel>
</rss>`

describe("記事の取り込みのスクリプト", () => {
  let directory: string
  let databaseUrl: string
  let db: ReturnType<typeof createDb>

  beforeEach(async () => {
    // スクリプトは独自に接続を作成し、:memory: では内容を共有できないため、一時的なファイルの DB を使用する
    directory = await mkdtemp(join(tmpdir(), "blue-thunder-unit-"))
    databaseUrl = `file:${join(directory, "db.sqlite")}`
    db = createDb({ url: databaseUrl, authToken: undefined })
    await migrate(db, {
      migrationsFolder: join(
        import.meta.dirname,
        "../../../server/database/migrations",
      ),
    })
    // 保存した件数のログでテストの出力が埋まらないようにする
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    db.$client.close()
    await rm(directory, { recursive: true, force: true })
  })

  it("環境変数で指定した DB に、取得した記事を保存する", async () => {
    // Arrange
    vi.stubEnv("NUXT_DATABASE_URL", databaseUrl)
    // シェルに本番の接続情報が設定されていても使用しないよう、トークンも上書きする
    vi.stubEnv("NUXT_DATABASE_AUTH_TOKEN", "")
    vi.stubGlobal("fetch", async (input: string) => {
      const response = new Response(FEED)
      // 取得処理は記事の URL を response.url を基準に解決する。
      // new Response() では空文字になるため、取得先の URL を設定する
      Object.defineProperty(response, "url", { value: input })
      return response
    })

    // Act: スクリプトは読み込み時に実行される
    await import("../../../scripts/import-articles.ts")

    // Assert: 全ての取得先に同一のフィードを返すため、URL が重複する記事は 1 件に集約される
    const rows = await db
      .select({ url: articles.url, title: articles.title })
      .from(articles)
    expect(rows).toEqual([
      { url: "https://example.com/articles/1", title: "記事 1" },
    ])
  })
})
