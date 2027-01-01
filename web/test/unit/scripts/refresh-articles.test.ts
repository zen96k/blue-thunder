import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Db } from "../../../server/database/client.ts"
import { articles } from "../../../server/database/schema/articles.ts"
import { sources } from "../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../support/create-migrated-db.ts"

describe("記事の確認のスクリプト", () => {
  let directory: string
  let databaseUrl: string
  let db: Db

  beforeEach(async () => {
    // スクリプトは独自に接続を作成し、:memory: では内容を共有できないため、一時的なファイルの DB を使用する
    directory = await mkdtemp(join(tmpdir(), "blue-thunder-unit-"))
    databaseUrl = `file:${join(directory, "db.sqlite")}`
    db = await createMigratedDb({ url: databaseUrl })
    // 確認した件数のログでテストの出力が埋まらないようにする
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    db.$client.close()
    await rm(directory, { recursive: true, force: true })
  })

  it("環境変数で指定した DB の記事を確認し、結果を保存する", async () => {
    // Arrange
    vi.stubEnv("NUXT_DATABASE_URL", databaseUrl)
    // シェルに本番の接続情報が設定されていても使用しないよう、トークンも上書きする
    vi.stubEnv("NUXT_DATABASE_AUTH_TOKEN", "")
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }))
    const savedAt = new Date("2026-12-20T00:00:00.000Z")
    const [source] = await db.select().from(sources)
    await db
      .insert(articles)
      .values({
        sourceId: source!.id,
        url: `${new URL(source!.feedUrl).origin}/articles/1`,
        isLinkBroken: false,
        title: "記事 1",
        searchTitle: "記事 1",
        createdAt: savedAt,
        updatedAt: savedAt,
        checkedAt: savedAt,
      })

    // Act: スクリプトは読み込み時に実行される
    await import("../../../scripts/refresh-articles.ts")

    // Assert
    const rows = await db
      .select({ isLinkBroken: articles.isLinkBroken })
      .from(articles)
    expect(rows).toEqual([{ isLinkBroken: true }])
  })
})
