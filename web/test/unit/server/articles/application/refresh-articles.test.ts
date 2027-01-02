import { fc, test } from "@fast-check/vitest"
import { eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { refreshArticles } from "../../../../../server/articles/application/refresh-articles.ts"
import type { Db } from "../../../../../server/database/client.ts"
import { articles } from "../../../../../server/database/schema/articles.ts"
import { sources } from "../../../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../../../support/create-migrated-db.ts"

const SAVED_AT = new Date("2026-12-20T00:00:00.000Z")
const CHECKED_AT = new Date("2027-01-01T00:00:00.000Z")
const PUBLISHED_AT = "2026-12-01T00:00:00.000Z"

type SourceSlug = "qiita" | "zenn"
type ArticleSeed = Partial<typeof articles.$inferInsert> & {
  sourceSlug?: SourceSlug
}
type PageStub = {
  status?: number
  body?: string
  location?: string
  error?: Error
  // ステータスコードを受信した後の、本文の受信の失敗
  bodyError?: Error
}

let db: Db

const buildUrl = ({
  sourceSlug = "qiita",
  number,
}: {
  sourceSlug?: SourceSlug
  number: number
}) =>
  sourceSlug === "qiita"
    ? `https://qiita.com/alice/items/${number}`
    : `https://zenn.dev/bob/articles/${number}`

// 記事を保存する。
// URL の番号は、seeds の順に 1 から付ける
const insertArticles = async ({ seeds }: { seeds: ArticleSeed[] }) => {
  const sourceIds = Object.fromEntries(
    (await db.select().from(sources)).map((source) => [source.slug, source.id]),
  )
  await db
    .insert(articles)
    .values(
      seeds.map(({ sourceSlug = "qiita", ...seed }, index) => ({
        sourceId: sourceIds[sourceSlug]!,
        url: buildUrl({ sourceSlug, number: index + 1 }),
        isLinkBroken: false,
        title: "記事",
        searchTitle: "記事",
        author: "alice",
        publishedAt: new Date(PUBLISHED_AT),
        createdAt: SAVED_AT,
        updatedAt: SAVED_AT,
        checkedAt: SAVED_AT,
        ...seed,
      })),
    )
}

const buildQiitaBody = ({
  title = "記事",
  author = "alice",
  publishedAt = PUBLISHED_AT,
}: {
  title?: string | null
  author?: string | null
  publishedAt?: string | null
} = {}) =>
  `<script type="application/json" data-js-react-on-rails-store="AppStoreWithReactOnRails">${JSON.stringify({ article: { article: { title, publishedAt, author: { urlName: author } } } })}</script>`

const ZENN_BODY = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { article: { title: "記事", publishedAt: PUBLISHED_AT }, user: { name: "alice" } } } })}</script>`

// URL に応じた応答を返し、アクセスした URL を記録する。
// pages に指定のない URL は、保存した値と同じ内容のページを返す
const stubFetch = ({
  pages = {},
}: { pages?: Record<string, PageStub> } = {}) => {
  const requestedUrls: string[] = []
  vi.stubGlobal("fetch", async (input: URL, init: RequestInit) => {
    requestedUrls.push(input.href)
    expect(init.redirect).toBe("manual")
    init.signal!.throwIfAborted()
    const page = pages[input.href] ?? {}
    if (page.error) {
      throw page.error
    }
    const { bodyError } = page
    const failingBody =
      bodyError &&
      new ReadableStream({ start: (controller) => controller.error(bodyError) })
    return new Response(
      failingBody ??
        page.body ??
        (input.hostname === "qiita.com" ? buildQiitaBody() : ZENN_BODY),
      {
        status: page.status ?? 200,
        headers: page.location === undefined ? {} : { location: page.location },
      },
    )
  })
  return requestedUrls
}

// 同じ応答を、番号が from から to までの記事に設定する
const buildPages = ({
  from,
  to,
  page,
}: {
  from: number
  to: number
  page: PageStub
}) =>
  Object.fromEntries(
    Array.from({ length: to - from + 1 }, (_, index) => [
      buildUrl({ number: from + index }),
      page,
    ]),
  )

const listSavedArticles = async () =>
  await db.select().from(articles).orderBy(articles.id)

const listCheckedIds = async () =>
  (await listSavedArticles())
    .filter(({ checkedAt }) => checkedAt.getTime() !== SAVED_AT.getTime())
    .map(({ id }) => id)

const pageText = fc.string({
  unit: fc.constantFrom("あ", "ア", "漢", "A", "ａ", "1", "&", '"', "🎉"),
  minLength: 1,
})
const pageDate = fc.date({
  min: new Date("1970-01-01T00:00:00.000Z"),
  max: new Date("2099-12-31T00:00:00.000Z"),
  noInvalidDate: true,
})

const truncateToSecond = ({ date }: { date: Date }) =>
  new Date(date.toISOString().replace(/\.\d+Z$/, ".000Z"))

const buildFailureMessage = ({ slugs }: { slugs: string[] }) =>
  `記事の確認に失敗した取得先があります: ${slugs.join(", ")}`

describe("refreshArticles", () => {
  let waitTimes: (number | undefined)[]

  beforeEach(async () => {
    db = await createMigratedDb({ url: ":memory:" })
    vi.useFakeTimers({ toFake: ["Date"], now: CHECKED_AT })
    // 実際に待機しないよう、待機の時間だけを記録して直ちに処理を継続する
    waitTimes = []
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      callback: () => void,
      ms?: number,
    ) => {
      waitTimes.push(ms)
      queueMicrotask(callback)
    }) as typeof setTimeout)
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    db.$client.close()
  })

  describe("リンク切れの判定", () => {
    it("404 を返した記事をリンク切れと判定し、タイトル・著者・投稿日時を維持する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      const [savedRow] = await listSavedArticles()
      stubFetch({ pages: { [buildUrl({ number: 1 })]: { status: 404 } } })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        {
          ...savedRow,
          isLinkBroken: true,
          updatedAt: CHECKED_AT,
          checkedAt: CHECKED_AT,
        },
      ])
    })

    it("410 を返した記事をリンク切れと判定する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({ pages: { [buildUrl({ number: 1 })]: { status: 410 } } })

      // Act
      await refreshArticles({ db })

      // Assert
      expect((await listSavedArticles())[0]?.isLinkBroken).toBe(true)
    })

    it("リンク切れの記事が 200 を返したら、判定を解除する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ isLinkBroken: true }] })
      const [savedRow] = await listSavedArticles()
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        {
          ...savedRow,
          isLinkBroken: false,
          updatedAt: CHECKED_AT,
          checkedAt: CHECKED_AT,
        },
      ])
    })

    it("リンク切れの記事が再び 404 を返したら、checked_at だけを更新する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ isLinkBroken: true }] })
      const [savedRow] = await listSavedArticles()
      stubFetch({ pages: { [buildUrl({ number: 1 })]: { status: 404 } } })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        { ...savedRow, checkedAt: CHECKED_AT },
      ])
    })

    it("403 を返したら、リンク切れの記事もリンク切れではない記事も判定を維持し、checked_at だけを更新する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ isLinkBroken: true }, {}] })
      const savedRows = await listSavedArticles()
      stubFetch({
        pages: buildPages({ from: 1, to: 2, page: { status: 403 } }),
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual(
        savedRows.map((row) => ({ ...row, checkedAt: CHECKED_AT })),
      )
    })
  })

  describe("リンク切れの判定の繰り返し", () => {
    test.prop(
      {
        initialIsLinkBroken: fc.boolean(),
        statuses: fc.array(fc.constantFrom(200, 404, 410, 403, 500), {
          maxLength: 6,
        }),
      },
      { numRuns: 30 },
    )(
      "確認を繰り返すと、最後に 200・404・410 のいずれかを返した時点の判定になる",
      async ({ initialIsLinkBroken, statuses }) => {
        // Arrange
        await insertArticles({ seeds: [{ isLinkBroken: initialIsLinkBroken }] })

        // Act
        for (const status of statuses) {
          stubFetch({ pages: { [buildUrl({ number: 1 })]: { status } } })
          await refreshArticles({ db })
        }

        // Assert
        const lastStatus = statuses.findLast((status) =>
          [200, 404, 410].includes(status),
        )
        expect((await listSavedArticles())[0]?.isLinkBroken).toBe(
          lastStatus === undefined ? initialIsLinkBroken : lastStatus !== 200,
        )
      },
      30_000,
    )
  })

  describe("記事の情報の更新", () => {
    it("タイトルが同じ記事は、著者が変わっても、保存した検索用のタイトルを維持する", async () => {
      // Arrange
      await insertArticles({
        seeds: [{ author: "bob", searchTitle: "古い値" }],
      })
      const [savedRow] = await listSavedArticles()
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        {
          ...savedRow,
          author: "alice",
          updatedAt: CHECKED_AT,
          checkedAt: CHECKED_AT,
        },
      ])
    })

    test.prop(
      {
        saved: fc.record({
          title: pageText,
          author: fc.option(pageText),
          publishedAt: fc.option(pageDate),
        }),
        fetched: fc.record({
          title: fc.option(pageText),
          author: fc.option(pageText),
          publishedAt: fc.option(pageDate),
        }),
      },
      { numRuns: 50 },
    )(
      "ページから取得できた項目は新しい値を、取得できない項目は以前の値を保存し、再度確認しても変化しない",
      async ({ saved, fetched }) => {
        // Arrange: 全ての記事に取得できない項目があると失敗するため、2 件目は全ての項目を取得できるようにする
        await insertArticles({ seeds: [saved, {}] })
        stubFetch({
          pages: {
            [buildUrl({ number: 1 })]: {
              body: buildQiitaBody({
                title: fetched.title,
                author: fetched.author,
                publishedAt: fetched.publishedAt?.toISOString() ?? null,
              }),
            },
          },
        })

        // Act
        await refreshArticles({ db })
        const [firstRow] = await listSavedArticles()
        vi.setSystemTime(new Date("2027-01-02T00:00:00.000Z"))
        await refreshArticles({ db })

        // Assert
        const publishedAt = fetched.publishedAt ?? saved.publishedAt
        expect(firstRow).toMatchObject({
          title: fetched.title ?? saved.title,
          author: fetched.author ?? saved.author,
          publishedAt: publishedAt && truncateToSecond({ date: publishedAt }),
        })
        expect((await listSavedArticles())[0]).toEqual({
          ...firstRow,
          checkedAt: new Date("2027-01-02T00:00:00.000Z"),
        })
      },
      30_000,
    )

    it("ページの値が保存した値と同じであれば、checked_at だけを更新する", async () => {
      // Arrange: 保存した日時は秒単位のため、ミリ秒の差は異なる値として扱わない
      await insertArticles({ seeds: [{}] })
      const [savedRow] = await listSavedArticles()
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            body: buildQiitaBody({ publishedAt: "2026-12-01T00:00:00.999Z" }),
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        { ...savedRow, checkedAt: CHECKED_AT },
      ])
    })

    it("タイトルが異なれば、タイトル・検索用のタイトル・updated_at を更新する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      const [savedRow] = await listSavedArticles()
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            body: buildQiitaBody({ title: `"Vue" 入門 🎉` }),
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        {
          ...savedRow,
          title: `"Vue" 入門 🎉`,
          searchTitle: `"vue" 入門 🎉`,
          updatedAt: CHECKED_AT,
          checkedAt: CHECKED_AT,
        },
      ])
    })

    it("著者が異なれば、著者と updated_at を更新する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ author: "bob" }] })
      const [savedRow] = await listSavedArticles()
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        {
          ...savedRow,
          author: "alice",
          updatedAt: CHECKED_AT,
          checkedAt: CHECKED_AT,
        },
      ])
    })

    it("投稿日時が異なれば、投稿日時と updated_at を更新する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ publishedAt: SAVED_AT }] })
      const [savedRow] = await listSavedArticles()
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listSavedArticles()).toEqual([
        {
          ...savedRow,
          publishedAt: new Date(PUBLISHED_AT),
          updatedAt: CHECKED_AT,
          checkedAt: CHECKED_AT,
        },
      ])
    })

    it("取得できない項目は保存した値を維持し、取得できた項目だけを更新し、記事の URL を出力する", async () => {
      // Arrange: 全ての記事に取得できない項目があると失敗するため、2 件目は全ての項目を取得できるようにする
      await insertArticles({ seeds: [{}, {}] })
      const savedRows = await listSavedArticles()
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            body: buildQiitaBody({
              title: "変更後",
              author: null,
              publishedAt: null,
            }),
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect((await listSavedArticles())[0]).toEqual({
        ...savedRows[0],
        title: "変更後",
        searchTitle: "変更後",
        updatedAt: CHECKED_AT,
        checkedAt: CHECKED_AT,
      })
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: ページから取得できない項目があります: https://qiita.com/alice/items/1",
        ],
      ])
    })

    it("保存した著者と投稿日時がなく、ページからも取得できなければ、NULL を維持する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ author: null, publishedAt: null }, {}] })
      const savedRows = await listSavedArticles()
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            body: buildQiitaBody({ author: null, publishedAt: null }),
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect((await listSavedArticles())[0]).toEqual({
        ...savedRows[0],
        checkedAt: CHECKED_AT,
      })
    })
  })

  describe("確認の対象", () => {
    it("checked_at の古い順に確認し、同じ日時の場合は id の小さい順に確認する", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          { checkedAt: new Date("2026-12-22T00:00:00.000Z") },
          { checkedAt: new Date("2026-12-21T00:00:00.000Z") },
          { checkedAt: new Date("2026-12-21T00:00:00.000Z") },
        ],
      })
      const requestedUrls = stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toEqual(
        [2, 3, 1].map((number) => buildUrl({ number })),
      )
    })

    it("取得先ごとに 1,000 件まで確認し、1 件ごとに 1 秒待機する", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          ...Array.from({ length: 1_001 }, () => ({})),
          { sourceSlug: "zenn" as const },
        ],
      })
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert: 1,001 件目だけを確認しない
      const checkedIds = await listCheckedIds()
      expect(checkedIds).toHaveLength(1_001)
      expect(checkedIds).not.toContain(1_001)
      expect(waitTimes).toEqual(Array.from({ length: 1_001 }, () => 1_000))
    })

    it("checked_at には、記事ごとに確認を開始した日時を保存する", async () => {
      // Arrange: 確認の開始と終了を区別できるよう、ページの取得に 5 秒、記事ごとの待機に 1 秒を要したものとして時計を進める
      await insertArticles({ seeds: [{}, {}] })
      vi.stubGlobal("fetch", async () => {
        vi.setSystemTime(Date.now() + 5_000)
        return new Response(buildQiitaBody())
      })
      vi.mocked(globalThis.setTimeout).mockImplementation(((
        callback: () => void,
        ms: number,
      ) => {
        vi.setSystemTime(Date.now() + ms)
        queueMicrotask(callback)
      }) as typeof setTimeout)

      // Act
      await refreshArticles({ db })

      // Assert
      expect(
        (await listSavedArticles()).map(({ checkedAt }) => checkedAt),
      ).toEqual([CHECKED_AT, new Date("2027-01-01T00:00:06.000Z")])
    })

    it("記事がなければ、0 件と出力して正常に終了する", async () => {
      // Arrange
      const requestedUrls = stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toEqual([])
      expect(vi.mocked(console.log).mock.calls).toEqual([
        [
          "qiita: 0 件を確認しました（リンク切れ: 0 件、リンク切れの解除: 0 件、値の更新: 0 件、確認の失敗: 0 件）",
        ],
        [
          "zenn: 0 件を確認しました（リンク切れ: 0 件、リンク切れの解除: 0 件、値の更新: 0 件、確認の失敗: 0 件）",
        ],
      ])
    })
  })

  describe("転送", () => {
    it("同じサイトへの 5 回の転送に従い、最後の応答で判定し、URL は変更しない", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      const requestedUrls = stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { status: 301, location: "/r/1" },
          "https://qiita.com/r/1": { status: 302, location: "/r/2" },
          "https://qiita.com/r/2": { status: 303, location: "/r/3" },
          "https://qiita.com/r/3": { status: 307, location: "/r/4" },
          "https://qiita.com/r/4": { status: 308, location: "/r/5" },
          "https://qiita.com/r/5": { status: 404 },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toHaveLength(6)
      expect((await listSavedArticles())[0]).toMatchObject({
        url: buildUrl({ number: 1 }),
        isLinkBroken: true,
      })
    })

    it("「/」で始まらない転送先は、直前の転送先の URL を基準に解決する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      const requestedUrls = stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { status: 302, location: "/r/a/1" },
          "https://qiita.com/r/a/1": { status: 302, location: "2" },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toEqual([
        buildUrl({ number: 1 }),
        "https://qiita.com/r/a/1",
        "https://qiita.com/r/a/2",
      ])
    })

    it("転送先の URL の形式が正しくなければ、取得先と異なるサイトとして確認の失敗とする", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      const requestedUrls = stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { status: 302, location: "https://[" },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toHaveLength(1)
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（取得先と異なるサイトの URL です）: https://qiita.com/alice/items/1",
        ],
      ])
    })

    it("転送が 5 回を超えたら、確認の失敗とする", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      const requestedUrls = stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            status: 302,
            location: buildUrl({ number: 1 }),
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toHaveLength(6)
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（転送が 5 回を超えました）: https://qiita.com/alice/items/1",
        ],
      ])
    })

    it("6 回目の転送先が別のサイトでも、転送の回数の超過として扱う", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { status: 302, location: "/r/1" },
          "https://qiita.com/r/1": { status: 302, location: "/r/2" },
          "https://qiita.com/r/2": { status: 302, location: "/r/3" },
          "https://qiita.com/r/3": { status: 302, location: "/r/4" },
          "https://qiita.com/r/4": { status: 302, location: "/r/5" },
          "https://qiita.com/r/5": {
            status: 302,
            location: "https://example.com/",
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（転送が 5 回を超えました）: https://qiita.com/alice/items/1",
        ],
      ])
    })

    it("別のサイトに転送されたら、アクセスせずに確認の失敗とし、次の記事に進む", async () => {
      // Arrange
      await insertArticles({ seeds: [{}, {}] })
      const [savedRow] = await listSavedArticles()
      const requestedUrls = stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            status: 302,
            location: "https://example.com/",
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toEqual(
        [1, 2].map((number) => buildUrl({ number })),
      )
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（取得先と異なるサイトの URL です）: https://qiita.com/alice/items/1",
        ],
      ])
      expect((await listSavedArticles())[0]).toEqual({
        ...savedRow,
        checkedAt: CHECKED_AT,
      })
    })

    it("保存した URL が別のサイトであれば、アクセスせずに確認の失敗とし、checked_at を更新する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ url: "http://qiita.com/items/1" }] })
      const [savedRow] = await listSavedArticles()
      const requestedUrls = stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(requestedUrls).toEqual([])
      expect(await listSavedArticles()).toEqual([
        { ...savedRow, checkedAt: CHECKED_AT },
      ])
    })

    it("転送先の指定がない転送の応答は、確認の失敗とする", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({ pages: { [buildUrl({ number: 1 })]: { status: 302 } } })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（HTTP 302）: https://qiita.com/alice/items/1",
        ],
      ])
    })
  })

  describe("確認の失敗", () => {
    it("通信に失敗したら、エラーの種類と内容を記事の URL と併せて出力する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { error: new TypeError("fetch failed") },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（TypeError: fetch failed）: https://qiita.com/alice/items/1",
        ],
      ])
    })

    it("404 を返しても、本文の受信に失敗したら、リンク切れと判定せずに確認の失敗とする", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: {
            status: 404,
            bodyError: new TypeError("terminated"),
          },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect((await listSavedArticles())[0]!.isLinkBroken).toBe(false)
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（TypeError: terminated）: https://qiita.com/alice/items/1",
        ],
      ])
    })

    it("取得先のフィードの URL が不正であれば、記事ごとの確認の失敗として扱う", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      await db
        .update(sources)
        .set({ feedUrl: "不正な URL" })
        .where(eq(sources.slug, "qiita"))
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [
          "qiita: 確認に失敗しました（TypeError: Invalid URL）: https://qiita.com/alice/items/1",
        ],
      ])
      expect(await listCheckedIds()).toEqual([1])
    })

    it("429 を返したら、中止の理由を出力し、確認の失敗に数え、記事ごとの警告は出力しない", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({ pages: { [buildUrl({ number: 1 })]: { status: 429 } } })

      // Act
      await refreshArticles({ db }).catch(() => {})

      // Assert
      expect(vi.mocked(console.error).mock.calls).toEqual([
        ["qiita: 記事の確認に失敗しました"],
        [new Error("確認を中止しました: アクセスの回数の上限を超えました")],
      ])
      expect(vi.mocked(console.log)).toHaveBeenCalledWith(
        "qiita: 1 件を確認しました（リンク切れ: 0 件、リンク切れの解除: 0 件、値の更新: 0 件、確認の失敗: 1 件）",
      )
      expect(console.warn).not.toHaveBeenCalled()
    })

    it("失敗が 5 件連続したら、5 件目の警告も出力してから中止する", async () => {
      // Arrange
      await insertArticles({ seeds: Array.from({ length: 6 }, () => ({})) })
      stubFetch({
        pages: buildPages({ from: 1, to: 6, page: { status: 500 } }),
      })

      // Act
      await refreshArticles({ db }).catch(() => {})

      // Assert
      expect(vi.mocked(console.warn).mock.calls).toEqual(
        [1, 2, 3, 4, 5].map((number) => [
          `qiita: 確認に失敗しました（HTTP 500）: ${buildUrl({ number })}`,
        ]),
      )
    })

    it("200 を返した全ての記事に取得できない項目があれば、ページの形式の変更の可能性を出力する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { body: buildQiitaBody({ author: null }) },
        },
      })

      // Act
      await refreshArticles({ db }).catch(() => {})

      // Assert
      expect(vi.mocked(console.error).mock.calls).toEqual([
        ["qiita: 記事の確認に失敗しました"],
        [
          new Error(
            "確認した全てのページに取得できない項目があります。ページの形式が変更された可能性があります",
          ),
        ],
      ])
    })

    it("ページの形式に対応していない取得先があれば、対応していないことを出力する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}] })
      await db
        .update(sources)
        .set({ slug: "unknown" })
        .where(eq(sources.slug, "qiita"))
      stubFetch()

      // Act
      await refreshArticles({ db }).catch(() => {})

      // Assert
      expect(vi.mocked(console.error).mock.calls).toEqual([
        ["unknown: 記事の確認に失敗しました"],
        [new Error("ページの形式に対応していない取得先です")],
      ])
    })

    it("ページの形式に対応していない取得先でも、確認する記事がなければ正常に終了する", async () => {
      // Arrange
      await db
        .update(sources)
        .set({ slug: "unknown" })
        .where(eq(sources.slug, "qiita"))
      stubFetch()

      // Act
      await refreshArticles({ db })

      // Assert
      expect(console.error).not.toHaveBeenCalled()
    })

    it("両方の取得先が失敗したら、最後のエラーに両方の取得先を登録順に列挙する", async () => {
      // Arrange: 名前順に並び替える誤りを検知できるよう、登録順と名前順が異なる slug に変更する
      await insertArticles({ seeds: [{}, { sourceSlug: "zenn" }] })
      await db
        .update(sources)
        .set({ slug: "z-first" })
        .where(eq(sources.slug, "qiita"))
      await db
        .update(sources)
        .set({ slug: "a-second" })
        .where(eq(sources.slug, "zenn"))
      stubFetch()

      // Act
      const act = async () => await refreshArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["z-first", "a-second"] }),
      )
    })

    test.prop(
      {
        // 連続した失敗が多く発生するよう、失敗の割合を高くする
        outcomes: fc.string({
          unit: fc.oneof(
            { weight: 8, arbitrary: fc.constant("f") },
            { weight: 1, arbitrary: fc.constantFrom("o", "b") },
            { weight: 1, arbitrary: fc.constant("r") },
          ),
          maxLength: 15,
          size: "max",
        }),
      },
      { numRuns: 50 },
    )(
      "最初の 429 または 5 件連続の失敗で中止し、どちらもなければ全ての記事を確認する",
      async ({ outcomes }) => {
        // Arrange: o は 200、b は 404、f は 500、r は 429 を表す
        const statuses: Record<string, number> = {
          o: 200,
          b: 404,
          f: 500,
          r: 429,
        }
        if (outcomes.length > 0) {
          await insertArticles({ seeds: [...outcomes].map(() => ({})) })
        }
        const requestedUrls = stubFetch({
          pages: Object.fromEntries(
            [...outcomes].map((outcome, index) => [
              buildUrl({ number: index + 1 }),
              { status: statuses[outcome]! },
            ]),
          ),
        })

        // Act
        const isSucceeded = await refreshArticles({ db }).then(
          () => true,
          () => false,
        )

        // Assert
        const abort = /r|f{5}/.exec(outcomes)
        expect(isSucceeded).toBe(abort === null)
        const checkedCount =
          abort === null ? outcomes.length : abort.index + abort[0].length
        expect(requestedUrls).toEqual(
          Array.from({ length: checkedCount }, (_, index) =>
            buildUrl({ number: index + 1 }),
          ),
        )
      },
      30_000,
    )

    it("通信に失敗しても、残りの記事の確認を継続する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}, {}] })
      const [savedRow] = await listSavedArticles()
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { error: new TypeError("fetch failed") },
          [buildUrl({ number: 2 })]: { status: 404 },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      const rows = await listSavedArticles()
      expect(rows[0]).toEqual({ ...savedRow, checkedAt: CHECKED_AT })
      expect(rows[1]?.isLinkBroken).toBe(true)
    })

    it("10 秒以内に完了しなければ、判定を維持して残りの記事の確認を継続する", async () => {
      // Arrange: 実際に 10 秒待機しないよう、最初の呼び出しの分だけ中断済みの信号を返す
      await insertArticles({ seeds: [{}, {}] })
      const [savedRow] = await listSavedArticles()
      const timeoutSpy = vi
        .spyOn(AbortSignal, "timeout")
        .mockReturnValue(new AbortController().signal)
        .mockReturnValueOnce(
          AbortSignal.abort(new DOMException("タイムアウト", "TimeoutError")),
        )
      stubFetch({ pages: { [buildUrl({ number: 2 })]: { status: 404 } } })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(timeoutSpy.mock.calls).toEqual([[10_000], [10_000]])
      const rows = await listSavedArticles()
      expect(rows[0]).toEqual({ ...savedRow, checkedAt: CHECKED_AT })
      expect(rows[1]?.isLinkBroken).toBe(true)
    })

    it("種類の異なる失敗が 5 件連続したら、それまでの結果を保存して中止し、もう一方の取得先は継続し、最後にエラーで通知する", async () => {
      // Arrange
      await insertArticles({
        seeds: [
          ...Array.from({ length: 7 }, () => ({})),
          { sourceSlug: "zenn" as const },
        ],
      })
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { status: 404 },
          [buildUrl({ number: 2 })]: { status: 403 },
          [buildUrl({ number: 3 })]: { status: 500 },
          [buildUrl({ number: 4 })]: { error: new TypeError("fetch failed") },
          [buildUrl({ number: 5 })]: {
            status: 302,
            location: "https://example.com/",
          },
          [buildUrl({ number: 6 })]: { status: 503 },
        },
      })

      // Act
      const act = async () => await refreshArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["qiita"] }),
      )
      expect(await listCheckedIds()).toEqual([1, 2, 3, 4, 5, 6, 8])
      expect((await listSavedArticles())[0]?.isLinkBroken).toBe(true)
      expect(vi.mocked(console.error).mock.calls).toEqual([
        ["qiita: 記事の確認に失敗しました"],
        [new Error("確認を中止しました: 5 件連続で確認に失敗しました")],
      ])
    })

    it("確認に失敗した場合も、次の記事の確認まで 1 秒待機する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}, {}] })
      stubFetch({
        pages: buildPages({ from: 1, to: 2, page: { status: 500 } }),
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(waitTimes).toEqual([1_000, 1_000])
    })

    it("失敗が 4 件連続した後に 404 を返したら、連続の件数を数え直す", async () => {
      // Arrange
      await insertArticles({ seeds: Array.from({ length: 9 }, () => ({})) })
      stubFetch({
        pages: {
          ...buildPages({ from: 1, to: 9, page: { status: 500 } }),
          [buildUrl({ number: 5 })]: { status: 404 },
        },
      })

      // Act
      await refreshArticles({ db })

      // Assert
      expect(await listCheckedIds()).toHaveLength(9)
    })

    it("429 を返したら、それまでの結果を保存して直ちに中止し、もう一方の取得先は継続し、最後にエラーで通知する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}, {}, {}, { sourceSlug: "zenn" }] })
      const savedRows = await listSavedArticles()
      stubFetch({ pages: { [buildUrl({ number: 2 })]: { status: 429 } } })

      // Act
      const act = async () => await refreshArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["qiita"] }),
      )
      expect(await listCheckedIds()).toEqual([1, 2, 4])
      expect((await listSavedArticles())[1]).toEqual({
        ...savedRows[1],
        checkedAt: CHECKED_AT,
      })
    })

    it("200 を返した全ての記事に取得できない項目があれば、結果を保存し、最後にエラーで通知する", async () => {
      // Arrange
      await insertArticles({ seeds: [{ isLinkBroken: true }, {}] })
      stubFetch({
        pages: {
          [buildUrl({ number: 1 })]: { body: buildQiitaBody({ author: "" }) },
          [buildUrl({ number: 2 })]: { status: 404 },
        },
      })

      // Act
      const act = async () => await refreshArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["qiita"] }),
      )
      expect(
        (await listSavedArticles()).map(({ isLinkBroken }) => isLinkBroken),
      ).toEqual([false, true])
    })

    it("保存が途中で失敗したら、その取得先の結果を 1 件も保存せず、もう一方の取得先は保存し、最後にエラーで通知する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}, {}, { sourceSlug: "zenn" }] })
      stubFetch()
      // RAISE(ABORT) では、トランザクションを使用しなくても 1 件目が取り消される。
      // トランザクションの使用漏れを検知できるよう、1 件目を取り消さない RAISE(FAIL) を使用する
      await db.run(sql`
        create trigger fail_second_article before update on articles
        when new.id = 2
        begin
          select raise(fail, '更新の失敗');
        end
      `)

      // Act
      const act = async () => await refreshArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["qiita"] }),
      )
      expect(await listCheckedIds()).toEqual([3])
    })

    it("ページの形式に対応していない取得先があれば、他の取得先は保存し、最後にエラーで通知する", async () => {
      // Arrange
      await insertArticles({ seeds: [{}, { sourceSlug: "zenn" }] })
      await db
        .update(sources)
        .set({ slug: "unknown" })
        .where(eq(sources.slug, "qiita"))
      stubFetch()

      // Act
      const act = async () => await refreshArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["unknown"] }),
      )
      expect(await listCheckedIds()).toEqual([2])
    })
  })

  it("確認した件数を、結果別の内訳を付けて取得先ごとに出力する", async () => {
    // Arrange
    await insertArticles({
      seeds: [
        {},
        { isLinkBroken: true },
        { title: "変更前", searchTitle: "変更前" },
        {},
        {},
        { sourceSlug: "zenn" },
      ],
    })
    stubFetch({
      pages: {
        [buildUrl({ number: 1 })]: { status: 404 },
        [buildUrl({ number: 4 })]: { status: 500 },
      },
    })

    // Act
    await refreshArticles({ db })

    // Assert: 取得先の処理の順は指定していないため、出力の順は問わない
    expect(vi.mocked(console.log).mock.calls.flat().toSorted()).toEqual([
      "qiita: 5 件を確認しました（リンク切れ: 1 件、リンク切れの解除: 1 件、値の更新: 1 件、確認の失敗: 1 件）",
      "zenn: 1 件を確認しました（リンク切れ: 0 件、リンク切れの解除: 0 件、値の更新: 0 件、確認の失敗: 0 件）",
    ])
  })
})
