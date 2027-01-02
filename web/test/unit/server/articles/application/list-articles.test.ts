import { fc, test } from "@fast-check/vitest"
import { eq } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { listArticles } from "../../../../../server/articles/application/list-articles.ts"
import { normalizeSearchText } from "../../../../../server/articles/domain/search-text.ts"
import type { Db } from "../../../../../server/database/client.ts"
import { articles } from "../../../../../server/database/schema/articles.ts"
import { sources } from "../../../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../../../support/create-migrated-db.ts"

let db: Db

type ArticleSeed = {
  sourceSlug?: string
  isLinkBroken?: boolean
  title?: string
  searchTitle?: string
  author?: string | null
  publishedAt?: string | null
}

const FETCHED_AT = new Date("2026-12-20T00:00:00.000Z")

// 取得先はマイグレーション 0001_seed_sources.sql で登録されるものを使用し、slug から id を取得する
const insertArticles = async ({ seeds }: { seeds: ArticleSeed[] }) => {
  const sourceIds = Object.fromEntries(
    (await db.select().from(sources)).map((source) => [source.slug, source.id]),
  )
  const rows = seeds.map(({ title, ...seed }, index) => ({
    sourceId: sourceIds[seed.sourceSlug ?? "qiita"]!,
    url: `https://example.com/articles/${index + 1}`,
    isLinkBroken: seed.isLinkBroken ?? false,
    title: title ?? `記事 ${index + 1}`,
    searchTitle:
      seed.searchTitle ??
      normalizeSearchText({ text: title ?? `記事 ${index + 1}` }),
    author: seed.author === undefined ? "alice" : seed.author,
    publishedAt:
      seed.publishedAt === undefined
        ? new Date("2026-12-01T00:00:00.000Z")
        : seed.publishedAt === null
          ? null
          : new Date(seed.publishedAt),
    createdAt: FETCHED_AT,
    updatedAt: FETCHED_AT,
    checkedAt: FETCHED_AT,
  }))
  if (rows.length > 0) {
    await db.insert(articles).values(rows)
  }
}

// 投稿日時が 1 日ずつ古くなる記事を count 件作成する。
// タイトルの番号が新しい順の位置と一致する
const buildDatedSeeds = ({ count }: { count: number }) =>
  Array.from({ length: count }, (_, index) => ({
    title: `記事 ${index + 1}`,
    publishedAt: new Date(
      Date.UTC(2026, 11, 20) - index * 24 * 60 * 60 * 1000,
    ).toISOString(),
  }))

const listTitles = async ({ page }: { page: unknown }) =>
  (await listArticles({ db, page })).articles.map((article) => article.title)

describe("listArticles", () => {
  beforeEach(async () => {
    db = await createMigratedDb({ url: ":memory:" })
  })

  afterEach(() => {
    db.$client.close()
  })

  describe("ページ分割", () => {
    it("1 ページ目に新しい順で 20 件を返す", async () => {
      // Arrange
      await insertArticles({ seeds: buildDatedSeeds({ count: 21 }) })

      // Act
      const result = await listArticles({ db, page: "1" })

      // Assert
      expect(result.page).toBe(1)
      expect(result.pageSize).toBe(20)
      expect(result.articles.map((article) => article.title)).toEqual(
        Array.from({ length: 20 }, (_, index) => `記事 ${index + 1}`),
      )
    })

    it("21 件目は 2 ページ目に返す", async () => {
      // Arrange
      await insertArticles({ seeds: buildDatedSeeds({ count: 21 }) })

      // Act
      const result = await listArticles({ db, page: "2" })

      // Assert
      expect(result.page).toBe(2)
      expect(result.articles.map((article) => article.title)).toEqual([
        "記事 21",
      ])
    })

    it("どのページでも、全記事の件数を返す", async () => {
      // Arrange
      await insertArticles({ seeds: buildDatedSeeds({ count: 21 }) })

      // Act
      const result = await listArticles({ db, page: "2" })

      // Assert
      expect(result.total).toBe(21)
    })

    it("全ページを通じて、各記事を正確に 1 回ずつ返す", async () => {
      // Arrange: 投稿日時が同じ記事と投稿日時がない記事をページの境界にまたがるように追加する
      await insertArticles({
        seeds: [
          ...Array.from({ length: 25 }, () => ({
            publishedAt: "2026-12-01T00:00:00.000Z",
          })),
          ...Array.from({ length: 20 }, () => ({ publishedAt: null })),
        ],
      })

      // Act
      const ids = [
        ...(await listArticles({ db, page: "1" })).articles,
        ...(await listArticles({ db, page: "2" })).articles,
        ...(await listArticles({ db, page: "3" })).articles,
      ].map((article) => article.id)

      // Assert
      expect(ids).toHaveLength(45)
      expect(new Set(ids).size).toBe(45)
    })

    test.prop(
      {
        seeds: fc.array(
          fc.record({
            isLinkBroken: fc.boolean(),
            // 投稿日時が同じ記事と投稿日時がない記事が多く含まれるよう、少数の値から選択する
            publishedAt: fc.constantFrom(
              "2026-12-01T00:00:00.000Z",
              "2026-12-02T00:00:00.000Z",
              "2026-12-03T00:00:00.000Z",
              null,
            ),
          }),
          // 既定の最大 10 件では 2 ページ目を確認できないため、件数を指定する
          { minLength: 21, maxLength: 70, size: "max" },
        ),
      },
      { numRuns: 30 },
    )(
      "全ページをつなげると、リンク切れを除く全ての記事が、投稿日時の新しい順、保存の新しい順に並ぶ",
      async ({ seeds }) => {
        // Arrange
        await insertArticles({ seeds })

        // Act
        const pages = [
          await listArticles({ db, page: "1" }),
          await listArticles({ db, page: "2" }),
          await listArticles({ db, page: "3" }),
          await listArticles({ db, page: "4" }),
        ]

        // Assert: ISO 8601 の日時は、文字列の順と日時の順が一致する
        const sortedTitles = seeds
          .map((seed, index) => ({ ...seed, number: index + 1 }))
          .filter(({ isLinkBroken }) => !isLinkBroken)
          .toSorted(
            (left, right) =>
              (right.publishedAt ?? "").localeCompare(left.publishedAt ?? "") ||
              right.number - left.number,
          )
          .map(({ number }) => `記事 ${number}`)
        // 存在しないページ番号は 1 ページ目になるため、要求したページだけをつなげる
        const titles = pages
          .filter(({ page }, index) => page === index + 1)
          .flatMap(({ articles }) => articles.map(({ title }) => title))
        expect(titles).toEqual(sortedTitles)
      },
      30_000,
    )
  })

  describe("並び順", () => {
    it("投稿日時が新しい順に返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "古い", publishedAt: "2026-12-01T00:00:00.000Z" },
          { title: "新しい", publishedAt: "2026-12-03T00:00:00.000Z" },
          { title: "中間", publishedAt: "2026-12-02T00:00:00.000Z" },
        ],
      })

      // Act
      const titles = await listTitles({ page: "1" })

      // Assert
      expect(titles).toEqual(["新しい", "中間", "古い"])
    })

    it("投稿日時がない記事は、投稿日時がある記事の後に返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "日時なし", publishedAt: null },
          { title: "古い", publishedAt: "2020-01-01T00:00:00.000Z" },
        ],
      })

      // Act
      const titles = await listTitles({ page: "1" })

      // Assert
      expect(titles).toEqual(["古い", "日時なし"])
    })

    it("投稿日時が同じ記事は、後から保存した記事を先に返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "先に保存", publishedAt: "2026-12-01T00:00:00.000Z" },
          { title: "後に保存", publishedAt: "2026-12-01T00:00:00.000Z" },
        ],
      })

      // Act
      const titles = await listTitles({ page: "1" })

      // Assert
      expect(titles).toEqual(["後に保存", "先に保存"])
    })

    it("投稿日時がない記事同士は、後から保存した記事を先に返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "先に保存", publishedAt: null },
          { title: "後に保存", publishedAt: null },
        ],
      })

      // Act
      const titles = await listTitles({ page: "1" })

      // Assert
      expect(titles).toEqual(["後に保存", "先に保存"])
    })
  })

  describe("ページ番号の扱い", () => {
    beforeEach(async () => {
      await insertArticles({ seeds: buildDatedSeeds({ count: 21 }) })
    })

    it("ページ番号がなければ、1 ページ目を返す", async () => {
      // Act
      const result = await listArticles({ db, page: undefined })

      // Assert
      expect(result.page).toBe(1)
      expect(result.articles[0]?.title).toBe("記事 1")
    })

    it("数字でないページ番号は、1 ページ目として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "abc" })

      // Assert
      expect(result.page).toBe(1)
    })

    it("空文字のページ番号は、1 ページ目として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "" })

      // Assert
      expect(result.page).toBe(1)
    })

    it("0 ページは、1 ページ目として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "0" })

      // Assert
      expect(result.page).toBe(1)
    })

    it("負のページ番号は、1 ページ目として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "-1" })

      // Assert
      expect(result.page).toBe(1)
    })

    it("小数のページ番号は、1 ページ目として扱う", async () => {
      // Act: 数値に変換すると、存在する 2 ページ目になる
      const result = await listArticles({ db, page: "2.0" })

      // Assert
      expect(result.page).toBe(1)
    })

    it("指数表記のページ番号は、数値に変換できても 1 ページ目として扱う", async () => {
      // Act: Number("2e0") は 2 になる
      const result = await listArticles({ db, page: "2e0" })

      // Assert
      expect(result.page).toBe(1)
    })

    it("ページ番号が複数指定されたら、1 ページ目として扱う", async () => {
      // Act: ?page=2&page=2 のクエリは配列になる
      const result = await listArticles({ db, page: ["2", "2"] })

      // Assert
      expect(result.page).toBe(1)
    })

    it("最後のページを超えるページ番号は、1 ページ目として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "3" })

      // Assert
      expect(result.page).toBe(1)
      expect(result.articles[0]?.title).toBe("記事 1")
    })

    it("安全に扱える整数を超えるページ番号は、1 ページ目として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "99999999999999999999" })

      // Assert
      expect(result.page).toBe(1)
    })
  })

  describe("不正な指定", () => {
    const queryValue = fc.oneof(
      fc.string(),
      fc.integer({ min: -3, max: 30 }).map(String),
      fc.array(fc.string()),
      fc.constant(undefined),
    )

    test.prop(
      {
        keyword: queryValue,
        source: queryValue,
        page: queryValue,
        pageSize: queryValue,
      },
      { numRuns: 30 },
    )(
      "どのような値を指定しても、例外とせず、存在するページと選択肢にある件数を返す",
      async ({ keyword, source, page, pageSize }) => {
        // Arrange
        await insertArticles({ seeds: buildDatedSeeds({ count: 21 }) })

        // Act
        const result = await listArticles({
          db,
          keyword,
          source,
          page,
          pageSize,
        })

        // Assert
        expect([20, 50, 100]).toContain(result.pageSize)
        expect(result.total).toBeLessThanOrEqual(21)
        const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize))
        const pageNumbers = Array.from(
          { length: pageCount },
          (_, index) => index + 1,
        )
        expect(pageNumbers).toContain(result.page)
      },
      30_000,
    )
  })

  describe("件数の扱い", () => {
    beforeEach(async () => {
      await insertArticles({ seeds: buildDatedSeeds({ count: 130 }) })
    })

    it("20 件を指定すると、20 件を返す", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "20" })

      // Assert
      expect(result.pageSize).toBe(20)
      expect(result.articles).toHaveLength(20)
    })

    it("50 件を指定すると、50 件を返す", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "50" })

      // Assert
      expect(result.pageSize).toBe(50)
      expect(result.articles).toHaveLength(50)
    })

    it("100 件を指定すると、100 件を返す", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "100" })

      // Assert
      expect(result.pageSize).toBe(100)
      expect(result.articles).toHaveLength(100)
    })

    it("全ページを通じて、新しい順で重複と欠落なく返す", async () => {
      // Act
      const pageResults = [
        await listArticles({ db, page: "1", pageSize: "50" }),
        await listArticles({ db, page: "2", pageSize: "50" }),
        await listArticles({ db, page: "3", pageSize: "50" }),
      ]

      // Assert
      expect(pageResults.map((result) => result.articles.length)).toEqual([
        50, 50, 30,
      ])
      expect(
        pageResults.flatMap((result) =>
          result.articles.map((article) => article.title),
        ),
      ).toEqual(Array.from({ length: 130 }, (_, index) => `記事 ${index + 1}`))
    })

    it("件数に応じた最後のページを超えるページ番号は、件数を適用した 1 ページ目として扱う", async () => {
      // Act: 20 件ずつの場合は 4 ページ目が存在する
      const result = await listArticles({ db, page: "4", pageSize: "50" })

      // Assert
      expect(result.page).toBe(1)
      expect(result.pageSize).toBe(50)
      expect(result.articles[0]?.title).toBe("記事 1")
    })

    it("ページ番号が不正でも、有効な件数は適用する", async () => {
      // Act
      const result = await listArticles({ db, page: "0", pageSize: "50" })

      // Assert
      expect(result.page).toBe(1)
      expect(result.pageSize).toBe(50)
      expect(result.articles).toHaveLength(50)
    })

    it("件数が不正でも、有効なページ番号は適用する", async () => {
      // Act
      const result = await listArticles({ db, page: "2", pageSize: "30" })

      // Assert
      expect(result.page).toBe(2)
      expect(result.pageSize).toBe(20)
      expect(result.articles[0]?.title).toBe("記事 21")
    })

    it("件数がなければ、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: undefined })

      // Assert
      expect(result.pageSize).toBe(20)
      expect(result.articles).toHaveLength(20)
    })

    it("0 件の指定は、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "0" })

      // Assert
      expect(result.pageSize).toBe(20)
    })

    it("負の件数は、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "-20" })

      // Assert
      expect(result.pageSize).toBe(20)
    })

    it("選択肢にない件数は、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "30" })

      // Assert
      expect(result.pageSize).toBe(20)
      expect(result.articles).toHaveLength(20)
    })

    it("数字でない件数は、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "abc" })

      // Assert
      expect(result.pageSize).toBe(20)
    })

    it("先頭に 0 が付いた件数は、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "050" })

      // Assert
      expect(result.pageSize).toBe(20)
    })

    it("小数の表記の件数は、20 件として扱う", async () => {
      // Act: 既定の件数と区別できるよう、50 件を指定する
      const result = await listArticles({ db, page: "1", pageSize: "50.0" })

      // Assert
      expect(result.pageSize).toBe(20)
    })

    it("空文字の件数は、20 件として扱う", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "" })

      // Assert
      expect(result.pageSize).toBe(20)
    })

    it("件数が複数指定されたら、20 件として扱う", async () => {
      // Act: ?pageSize=50&pageSize=50 のクエリは配列になる
      const result = await listArticles({
        db,
        page: "1",
        pageSize: ["50", "50"],
      })

      // Assert
      expect(result.pageSize).toBe(20)
    })
  })

  describe("取得先による絞り込み", () => {
    beforeEach(async () => {
      // Qiita が 21 件、Zenn が 1 件。
      // Zenn の記事は最も新しい
      await insertArticles({
        seeds: [
          ...buildDatedSeeds({ count: 21 }),
          {
            sourceSlug: "zenn",
            title: "Zenn の記事",
            publishedAt: "2026-12-21T00:00:00.000Z",
          },
        ],
      })
    })

    it("取得先を指定しなければ、全ての取得先の記事と件数を返す", async () => {
      // Act
      const result = await listArticles({ db, source: undefined, page: "1" })

      // Assert
      expect(result.source).toBeNull()
      expect(result.total).toBe(22)
      expect(result.articles[0]?.title).toBe("Zenn の記事")
      expect(result.articles[1]?.title).toBe("記事 1")
    })

    it("取得先を指定すると、その取得先の記事と件数のみを返す", async () => {
      // Act
      const result = await listArticles({ db, source: "zenn", page: "1" })

      // Assert
      expect(result.source).toBe("zenn")
      expect(result.total).toBe(1)
      expect(result.articles.map((article) => article.title)).toEqual([
        "Zenn の記事",
      ])
    })

    it("絞り込んだ記事を、新しい順でページに分割する", async () => {
      // Act
      const result = await listArticles({ db, source: "qiita", page: "2" })

      // Assert
      expect(result.page).toBe(2)
      expect(result.total).toBe(21)
      expect(result.articles.map((article) => article.title)).toEqual([
        "記事 21",
      ])
    })

    it("絞り込み後の最後のページを超えるページ番号は、1 ページ目として扱う", async () => {
      // Act: 絞り込まない場合は 2 ページ目が存在する
      const result = await listArticles({ db, source: "zenn", page: "2" })

      // Assert
      expect(result.source).toBe("zenn")
      expect(result.page).toBe(1)
    })

    it("絞り込んでも、全ての取得先を登録順に返す", async () => {
      // Arrange: 登録順と slug の名前順が異なる状態にする
      await db
        .update(sources)
        .set({ slug: "z-first" })
        .where(eq(sources.slug, "qiita"))
      await db
        .update(sources)
        .set({ slug: "a-second" })
        .where(eq(sources.slug, "zenn"))

      // Act
      const result = await listArticles({ db, source: "a-second", page: "1" })

      // Assert
      expect(result.sources).toEqual([
        { slug: "z-first", name: "Qiita" },
        { slug: "a-second", name: "Zenn" },
      ])
    })

    it("登録されていない取得先は、絞り込まない", async () => {
      // Act
      const result = await listArticles({ db, source: "unknown", page: "1" })

      // Assert
      expect(result.source).toBeNull()
      expect(result.total).toBe(22)
    })

    it("大文字と小文字が異なる取得先は、絞り込まない", async () => {
      // Act
      const result = await listArticles({ db, source: "Qiita", page: "1" })

      // Assert
      expect(result.source).toBeNull()
      expect(result.total).toBe(22)
    })

    it("空文字の取得先は、絞り込まない", async () => {
      // Act
      const result = await listArticles({ db, source: "", page: "1" })

      // Assert
      expect(result.source).toBeNull()
      expect(result.total).toBe(22)
    })

    it("取得先が複数指定されたら、絞り込まない", async () => {
      // Act: ?source=qiita&source=qiita のクエリは配列になる
      const result = await listArticles({
        db,
        source: ["qiita", "qiita"],
        page: "1",
      })

      // Assert
      expect(result.source).toBeNull()
      expect(result.total).toBe(22)
    })

    it("取得先が不正でも、有効なページ番号は適用する", async () => {
      // Act
      const result = await listArticles({ db, source: "unknown", page: "2" })

      // Assert
      expect(result.source).toBeNull()
      expect(result.page).toBe(2)
    })
  })

  describe("キーワードによる検索", () => {
    const searchTitles = async ({ keyword }: { keyword: unknown }) =>
      (await listArticles({ db, keyword, page: "1" })).articles.map(
        (article) => article.title,
      )

    it("キーワードを指定しなければ、検索しない", async () => {
      // Arrange
      await insertArticles({ seeds: [{ title: "Vue 入門" }] })

      // Act
      const result = await listArticles({ db, page: "1" })

      // Assert
      expect(result.keyword).toBeNull()
      expect(result.total).toBe(1)
    })

    it("タイトルにキーワードを含む記事と件数のみを、指定されたとおりのキーワードと併せて返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [{ title: "Vue 入門" }, { title: "React 入門" }],
      })

      // Act
      const result = await listArticles({ db, keyword: " ｖｕｅ ", page: "1" })

      // Assert
      expect(result.keyword).toBe(" ｖｕｅ ")
      expect(result.total).toBe(1)
      expect(result.articles.map((article) => article.title)).toEqual([
        "Vue 入門",
      ])
    })

    it("空白で区切った全てのキーワードを含む記事を、順番を問わずに返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "Vue と Nuxt" },
          { title: "Vue 入門" },
          { title: "Nuxt 入門" },
        ],
      })

      // Act: 全角の空白・タブ・連続する空白も区切りとする
      const titles = await searchTitles({ keyword: "nuxt　\t vue" })

      // Assert
      expect(titles).toEqual(["Vue と Nuxt"])
    })

    it("検索用のタイトルと比較する", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "ＡＩ でデータを整理する" },
          { title: "ﾃﾞｰﾀ取得の入門" },
          { title: "記事" },
        ],
      })

      // Act
      const titles = await searchTitles({ keyword: "でーた" })

      // Assert
      expect(titles).toEqual(["ﾃﾞｰﾀ取得の入門", "ＡＩ でデータを整理する"])
    })

    it("検索用のタイトルが空文字の記事は返さない", async () => {
      // Arrange
      await insertArticles({ seeds: [{ title: "Vue 入門", searchTitle: "" }] })

      // Act
      const titles = await searchTitles({ keyword: "vue" })

      // Assert
      expect(titles).toEqual([])
    })

    it("「%」を、その文字として検索する", async () => {
      // Arrange
      await insertArticles({
        seeds: [{ title: "達成率 100%" }, { title: "達成率 1000 件" }],
      })

      // Act
      const titles = await searchTitles({ keyword: "100%" })

      // Assert
      expect(titles).toEqual(["達成率 100%"])
    })

    it("「_」を、その文字として検索する", async () => {
      // Arrange
      await insertArticles({
        seeds: [{ title: "snake_case" }, { title: "snake-case" }],
      })

      // Act
      const titles = await searchTitles({ keyword: "e_c" })

      // Assert
      expect(titles).toEqual(["snake_case"])
    })

    it("「\\」を、その文字として検索する", async () => {
      // Arrange
      await insertArticles({
        seeds: [{ title: "C:\\temp" }, { title: "C:temp" }],
      })

      // Act
      const titles = await searchTitles({ keyword: ":\\t" })

      // Assert
      expect(titles).toEqual(["C:\\temp"])
    })

    it("取得先と併せて指定すると、両方に該当する記事を、新しい順でページに分割する", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          ...buildDatedSeeds({ count: 21 }),
          { title: "Vue 入門", publishedAt: "2026-12-21T00:00:00.000Z" },
          {
            sourceSlug: "zenn",
            title: "記事 22",
            publishedAt: "2026-12-21T00:00:00.000Z",
          },
        ],
      })

      // Act
      const result = await listArticles({
        db,
        keyword: "記事",
        source: "qiita",
        page: "2",
      })

      // Assert
      expect(result.total).toBe(21)
      expect(result.page).toBe(2)
      expect(result.articles.map((article) => article.title)).toEqual([
        "記事 21",
      ])
    })

    it("検索後の最後のページを超えるページ番号は、1 ページ目として扱う", async () => {
      // Arrange: 検索しない場合は 2 ページ目が存在する
      await insertArticles({
        seeds: [...buildDatedSeeds({ count: 21 }), { title: "Vue 入門" }],
      })

      // Act
      const result = await listArticles({ db, keyword: "vue", page: "2" })

      // Assert
      expect(result.keyword).toBe("vue")
      expect(result.page).toBe(1)
      expect(result.total).toBe(1)
    })

    it("空文字のキーワードは、検索しない", async () => {
      // Arrange
      await insertArticles({ seeds: [{ title: "Vue 入門" }] })

      // Act
      const result = await listArticles({ db, keyword: "", page: "1" })

      // Assert
      expect(result.keyword).toBeNull()
      expect(result.total).toBe(1)
    })

    it("空白だけのキーワードは、検索しない", async () => {
      // Arrange
      await insertArticles({ seeds: [{ title: "Vue 入門" }] })

      // Act
      const result = await listArticles({ db, keyword: " 　", page: "1" })

      // Assert
      expect(result.keyword).toBeNull()
      expect(result.total).toBe(1)
    })

    it("50 文字のキーワードは、検索する", async () => {
      // Arrange
      const keyword = "a".repeat(50)
      await insertArticles({ seeds: [{ title: keyword }, { title: "記事" }] })

      // Act
      const result = await listArticles({ db, keyword, page: "1" })

      // Assert
      expect(result.keyword).toBe(keyword)
      expect(result.total).toBe(1)
    })

    it("51 文字のキーワードは、検索しない", async () => {
      // Arrange
      const keyword = "a".repeat(51)
      await insertArticles({ seeds: [{ title: keyword }, { title: "記事" }] })

      // Act
      const result = await listArticles({ db, keyword, page: "1" })

      // Assert
      expect(result.keyword).toBeNull()
      expect(result.total).toBe(2)
    })

    it("絵文字は、ブラウザの入力欄と同じく 2 文字として数える", async () => {
      // Arrange
      await insertArticles({ seeds: [{ title: "記事" }] })

      // Act
      const result = await listArticles({
        db,
        keyword: "🎉".repeat(26),
        page: "1",
      })

      // Assert
      expect(result.keyword).toBeNull()
      expect(result.total).toBe(1)
    })

    it("キーワードが複数指定されたら、検索しない", async () => {
      // Arrange
      await insertArticles({
        seeds: [{ title: "Vue 入門" }, { title: "記事" }],
      })

      // Act: ?keyword=vue&keyword=vue のクエリは配列になる
      const result = await listArticles({
        db,
        keyword: ["vue", "vue"],
        page: "1",
      })

      // Assert
      expect(result.keyword).toBeNull()
      expect(result.total).toBe(2)
    })
  })

  describe("リンク切れの記事", () => {
    it("リンク切れの記事を除いてページに分割し、件数にも含めない", async () => {
      // Arrange
      await insertArticles({
        seeds: buildDatedSeeds({ count: 22 }).map((seed, index) => ({
          ...seed,
          isLinkBroken: index === 0,
        })),
      })

      // Act
      const result = await listArticles({ db, page: "2" })

      // Assert
      expect(result.total).toBe(21)
      expect(result.articles.map((article) => article.title)).toEqual([
        "記事 22",
      ])
    })

    it("取得先とキーワードを指定した場合も、リンク切れの記事を除く", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { title: "Vue 入門", isLinkBroken: true },
          { title: "Vue 応用" },
        ],
      })

      // Act
      const result = await listArticles({
        db,
        keyword: "vue",
        source: "qiita",
        page: "1",
      })

      // Assert
      expect(result.total).toBe(1)
      expect(result.articles.map((article) => article.title)).toEqual([
        "Vue 応用",
      ])
    })

    it("全ての記事がリンク切れであれば、件数 0・空の一覧を返す", async () => {
      // Arrange
      await insertArticles({ seeds: [{ isLinkBroken: true }] })

      // Act
      const result = await listArticles({ db, page: "1" })

      // Assert
      expect(result.total).toBe(0)
      expect(result.articles).toEqual([])
    })
  })

  describe("返す項目", () => {
    it("記事の id・URL・タイトル・著者・投稿日時・取得先の名前を返す", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          {
            sourceSlug: "zenn",
            title: "Zenn の記事",
            author: "bob",
            publishedAt: "2026-12-05T03:04:05.000Z",
          },
        ],
      })

      // Act
      const result = await listArticles({ db, page: "1" })

      // Assert
      expect(result.articles).toEqual([
        {
          id: expect.any(Number),
          url: "https://example.com/articles/1",
          title: "Zenn の記事",
          author: "bob",
          publishedAt: "2026-12-05T03:04:05.000Z",
          sourceName: "Zenn",
        },
      ])
    })

    it("著者・投稿日時がない記事は、null で返す", async () => {
      // Arrange
      await insertArticles({ seeds: [{ author: null, publishedAt: null }] })

      // Act
      const [article] = (await listArticles({ db, page: "1" })).articles

      // Assert
      expect(article?.author).toBeNull()
      expect(article?.publishedAt).toBeNull()
    })
  })

  describe("記事がないとき", () => {
    it("取得先の一覧・件数 0・1 ページ目・空の一覧を返す", async () => {
      // Act
      const result = await listArticles({ db, page: "2" })

      // Assert
      expect(result).toEqual({
        keyword: null,
        source: null,
        sources: [
          { slug: "qiita", name: "Qiita" },
          { slug: "zenn", name: "Zenn" },
        ],
        page: 1,
        pageSize: 20,
        total: 0,
        articles: [],
      })
    })

    it("件数を指定すると、件数を適用したまま空の一覧を返す", async () => {
      // Act
      const result = await listArticles({ db, page: "1", pageSize: "50" })

      // Assert
      expect(result.page).toBe(1)
      expect(result.pageSize).toBe(50)
      expect(result.total).toBe(0)
      expect(result.articles).toEqual([])
    })

    it("絞り込んだ取得先に記事がなければ、取得先を適用したまま空の一覧を返す", async () => {
      // Arrange
      await insertArticles({ seeds: [{ sourceSlug: "qiita" }] })

      // Act
      const result = await listArticles({ db, source: "zenn", page: "1" })

      // Assert
      expect(result.source).toBe("zenn")
      expect(result.page).toBe(1)
      expect(result.total).toBe(0)
      expect(result.articles).toEqual([])
    })
  })
})
