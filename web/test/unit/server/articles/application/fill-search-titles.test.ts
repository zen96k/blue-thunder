import { sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fillSearchTitles } from "../../../../../server/articles/application/fill-search-titles.ts"
import type { Db } from "../../../../../server/database/client.ts"
import { articles } from "../../../../../server/database/schema/articles.ts"
import { sources } from "../../../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../../../support/create-migrated-db.ts"

const FETCHED_AT = new Date("2026-12-20T00:00:00.000Z")
const FILLED_AT = new Date("2026-12-21T00:00:00.000Z")

let db: Db

const insertArticles = async ({
  seeds,
}: {
  seeds: { title: string; searchTitle: string }[]
}) => {
  const [source] = await db.select().from(sources)
  await db
    .insert(articles)
    .values(
      seeds.map(({ title, searchTitle }, index) => ({
        sourceId: source!.id,
        url: `https://example.com/articles/${index + 1}`,
        title,
        searchTitle,
        isLinkBroken: false,
        createdAt: FETCHED_AT,
        updatedAt: FETCHED_AT,
        checkedAt: FETCHED_AT,
      })),
    )
}

const listSavedArticles = async () =>
  await db.select().from(articles).orderBy(articles.id)

describe("fillSearchTitles", () => {
  beforeEach(async () => {
    db = await createMigratedDb({ url: ":memory:" })
    vi.useFakeTimers({ toFake: ["Date"], now: FILLED_AT })
    vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    db.$client.close()
  })

  it("検索用のタイトルが空文字または計算した値と異なる記事だけの検索用のタイトルと updated_at を更新し、更新した件数を出力する", async () => {
    // Arrange
    await insertArticles({
      seeds: [
        { title: "Vue 入門", searchTitle: "" },
        { title: "データの基礎", searchTitle: "データの基礎" },
        { title: "Nuxt 入門", searchTitle: "nuxt 入門" },
      ],
    })
    const savedRows = await listSavedArticles()

    // Act
    await fillSearchTitles({ db })

    // Assert: 検索用のタイトルと updated_at 以外の値は変更しない
    expect(await listSavedArticles()).toEqual([
      { ...savedRows[0], searchTitle: "vue 入門", updatedAt: FILLED_AT },
      { ...savedRows[1], searchTitle: "でーたの基礎", updatedAt: FILLED_AT },
      savedRows[2],
    ])
    expect(vi.mocked(console.log).mock.calls).toEqual([
      ["2 件の記事に検索用のタイトルを保存しました"],
    ])
  })

  it("引用符・バックスラッシュ・絵文字を含むタイトルも、そのまま保存する", async () => {
    // Arrange
    const title = `"a" 'b' \\n 🎉`
    await insertArticles({ seeds: [{ title, searchTitle: "" }] })

    // Act
    await fillSearchTitles({ db })

    // Assert
    const [article] = await listSavedArticles()
    expect(article?.searchTitle).toBe(title)
  })

  it("全ての記事に保存済みであれば、更新せず、0 件と出力する", async () => {
    // Arrange: 更新すると失敗するようにする
    await insertArticles({
      seeds: [{ title: "Vue 入門", searchTitle: "vue 入門" }],
    })
    await db.run(sql`
      create trigger fail_update before update on articles
      begin
        select raise(abort, '更新の失敗');
      end
    `)

    // Act
    await fillSearchTitles({ db })

    // Assert
    expect(vi.mocked(console.log).mock.calls).toEqual([
      ["0 件の記事に検索用のタイトルを保存しました"],
    ])
  })

  it("更新が途中で失敗したら、1 件も更新せず、例外を送出する", async () => {
    // Arrange
    await insertArticles({
      seeds: [
        { title: "Vue 入門", searchTitle: "" },
        { title: "Nuxt 入門", searchTitle: "" },
      ],
    })
    // RAISE(ABORT) では、トランザクションを使用しなくても 1 件目が取り消される。
    // トランザクションの使用漏れを検知できるよう、1 件目を取り消さない RAISE(FAIL) を使用する
    await db.run(sql`
      create trigger fail_second_article before update on articles
      when new.title = 'Nuxt 入門'
      begin
        select raise(fail, '更新の失敗');
      end
    `)

    // Act
    const act = async () => await fillSearchTitles({ db })

    // Assert
    await expect(act).rejects.toThrow()
    expect(
      (await listSavedArticles()).map((article) => article.searchTitle),
    ).toEqual(["", ""])
    expect(console.log).not.toHaveBeenCalled()
  })
})
