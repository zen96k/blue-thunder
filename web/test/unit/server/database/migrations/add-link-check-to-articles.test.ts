import { sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/libsql/migrator"
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createDb, type Db } from "../../../../../server/database/client.ts"

const MIGRATIONS_FOLDER = join(
  import.meta.dirname,
  "../../../../../server/database/migrations",
)
const TARGET_MIGRATION = "0003_add_link_check_to_articles"

describe("リンク切れの判定と確認の日時を追加するマイグレーション", () => {
  let directory: string
  let db: Db

  // 対象を含む、残りのマイグレーションを適用する
  const migrateArticles = async () => {
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER })
  }

  const insertOldArticle = async ({ id }: { id: number }) => {
    await db.run(sql`
      INSERT INTO articles (id, source_id, url, title, search_title, author, published_at, created_at, updated_at, last_fetched_at)
      VALUES (${id}, 1, ${`https://qiita.com/alice/items/${id}`}, 'Vue 入門', 'vue 入門', NULL, 100, 200, 300, 400)
    `)
  }

  const insertNewArticle = async () =>
    await db.get<{ id: number }>(sql`
      INSERT INTO articles (source_id, url, is_link_broken, title, search_title, created_at, updated_at, checked_at)
      VALUES (1, 'https://qiita.com/alice/items/new', 0, '新しい記事', '新しい記事', 500, 500, 500)
      RETURNING id
    `)

  beforeEach(async () => {
    // 対象より前のマイグレーションだけを適用した DB を作成する
    directory = await mkdtemp(join(tmpdir(), "blue-thunder-unit-"))
    await cp(MIGRATIONS_FOLDER, directory, { recursive: true })
    const journalPath = join(directory, "meta/_journal.json")
    const journal = JSON.parse(await readFile(journalPath, "utf8")) as {
      entries: { tag: string }[]
    }
    const targetIndex = journal.entries.findIndex(
      ({ tag }) => tag === TARGET_MIGRATION,
    )
    await writeFile(
      journalPath,
      JSON.stringify({
        ...journal,
        entries: journal.entries.slice(0, targetIndex),
      }),
    )
    db = createDb({ url: ":memory:", authToken: undefined })
    await migrate(db, { migrationsFolder: directory })
  })

  afterEach(async () => {
    db.$client.close()
    await rm(directory, { recursive: true, force: true })
  })

  it("既存の記事を、リンク切れではない未確認の記事とし、他の値を維持する", async () => {
    // Arrange
    await insertOldArticle({ id: 7 })

    // Act
    await migrateArticles()

    // Assert
    expect(await db.all(sql`SELECT * FROM articles`)).toEqual([
      {
        id: 7,
        source_id: 1,
        url: "https://qiita.com/alice/items/7",
        is_link_broken: 0,
        title: "Vue 入門",
        search_title: "vue 入門",
        author: null,
        published_at: 100,
        created_at: 200,
        updated_at: 300,
        checked_at: 200,
      },
    ])
  })

  it("最後に追加した記事が削除されていても、新しい記事の id を続きの番号とする", async () => {
    // Arrange
    await insertOldArticle({ id: 1 })
    await insertOldArticle({ id: 5 })
    await db.run(sql`DELETE FROM articles WHERE id = 5`)

    // Act
    await migrateArticles()

    // Assert
    expect(await insertNewArticle()).toMatchObject({ id: 6 })
  })

  it("全ての記事が削除されていても、新しい記事の id を続きの番号とする", async () => {
    // Arrange
    await insertOldArticle({ id: 5 })
    await db.run(sql`DELETE FROM articles`)

    // Act
    await migrateArticles()

    // Assert
    expect(await insertNewArticle()).toMatchObject({ id: 6 })
  })
})
