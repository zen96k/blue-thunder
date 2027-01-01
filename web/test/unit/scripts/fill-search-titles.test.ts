import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Db } from "../../../server/database/client.ts"
import { articles } from "../../../server/database/schema/articles.ts"
import { sources } from "../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../support/create-migrated-db.ts"

describe("検索用のタイトルを保存するスクリプト", () => {
  let directory: string
  let databaseUrl: string
  let db: Db

  beforeEach(async () => {
    // スクリプトは独自に接続を作成し、:memory: では内容を共有できないため、一時的なファイルの DB を使用する
    directory = await mkdtemp(join(tmpdir(), "blue-thunder-unit-"))
    databaseUrl = `file:${join(directory, "db.sqlite")}`
    db = await createMigratedDb({ url: databaseUrl })
    // 保存した件数のログでテストの出力が埋まらないようにする
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    db.$client.close()
    await rm(directory, { recursive: true, force: true })
  })

  it("環境変数で指定した DB の記事に、検索用のタイトルを保存する", async () => {
    // Arrange
    vi.stubEnv("NUXT_DATABASE_URL", databaseUrl)
    // シェルに本番の接続情報が設定されていても使用しないよう、トークンも上書きする
    vi.stubEnv("NUXT_DATABASE_AUTH_TOKEN", "")
    const fetchedAt = new Date("2026-12-20T00:00:00.000Z")
    const [source] = await db.select().from(sources)
    await db
      .insert(articles)
      .values({
        sourceId: source!.id,
        url: "https://example.com/articles/1",
        isLinkBroken: false,
        title: "Vue 入門",
        searchTitle: "",
        createdAt: fetchedAt,
        updatedAt: fetchedAt,
        checkedAt: fetchedAt,
      })

    // Act: スクリプトは読み込み時に実行される
    await import("../../../scripts/fill-search-titles.ts")

    // Assert
    const rows = await db
      .select({ searchTitle: articles.searchTitle })
      .from(articles)
    expect(rows).toEqual([{ searchTitle: "vue 入門" }])
  })
})
