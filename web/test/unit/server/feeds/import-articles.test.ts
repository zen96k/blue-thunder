import { eq } from "drizzle-orm"
import { migrate } from "drizzle-orm/libsql/migrator"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createDb } from "../../../../server/database/client.ts"
import { articles } from "../../../../server/database/schema/articles.ts"
import { sources } from "../../../../server/database/schema/sources.ts"
import { importArticles } from "../../../../server/feeds/import-articles.ts"

// マイグレーション 0001_seed_sources.sql で入る取得先のフィード。取得処理が DB の取得先から URL を読むところまで通すため、取得先は DB に入れずマイグレーションのものを使う
const QIITA_FEED_URL = "https://qiita.com/popular-items/feed.atom"
const ZENN_FEED_URL = "https://zenn.dev/feed"
const SLUGS: Record<string, string> = {
  [QIITA_FEED_URL]: "qiita",
  [ZENN_FEED_URL]: "zenn",
}

type Entry = {
  url?: string
  title?: string
  // パーサーは普通の空白をタイトルから落とすため、&#32; のような文字参照をエスケープせずに書きたいときに使う
  rawTitle?: string
  authors?: string[]
  published?: string
}

const escapeXml = ({ text }: { text: string }) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

const titleXml = ({ entry }: { entry: Entry }) => {
  if (entry.rawTitle !== undefined) {
    return `<title>${entry.rawTitle}</title>`
  }
  return entry.title === undefined
    ? ""
    : `<title>${escapeXml({ text: entry.title })}</title>`
}

// 著者を省いた記事でフィード全体の著者が使われないよう、フィードには著者を入れない
const atomFeed = ({
  entries,
}: {
  entries: Entry[]
}) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Qiita</title>
  ${entries
    .map(
      (entry) => `<entry>
    ${titleXml({ entry })}
    ${entry.url === undefined ? "" : `<link rel="alternate" type="text/html" href="${escapeXml({ text: entry.url })}"/>`}
    ${(entry.authors ?? []).map((author) => `<author><name>${escapeXml({ text: author })}</name></author>`).join("")}
    ${entry.published ? `<published>${entry.published}</published>` : ""}
  </entry>`,
    )
    .join("\n")}
</feed>`

const rssFeed = ({
  entries,
}: {
  entries: Entry[]
}) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>Zenn</title>
    ${entries
      .map(
        (entry) => `<item>
      ${titleXml({ entry })}
      ${entry.url === undefined ? "" : `<link>${escapeXml({ text: entry.url })}</link>`}
      ${(entry.authors ?? []).map((author) => `<dc:creator>${escapeXml({ text: author })}</dc:creator>`).join("")}
      ${entry.published ? `<pubDate>${new Date(entry.published).toUTCString()}</pubDate>` : ""}
    </item>`,
      )
      .join("\n")}
  </channel>
</rss>`

const feedResponse = ({
  url,
  body,
  status = 200,
}: {
  url: string
  body: string
  status?: number
}) => {
  const response = new Response(body, { status })
  // 取得処理は記事の URL を response.url を基準に解決する。new Response() では空文字になるため、取得先の URL を入れる
  Object.defineProperty(response, "url", { value: url })
  return response
}

type FeedStub = {
  body: string
  status?: number
  // リダイレクトされたときのように、取得先と違う URL を応答の URL にしたいときに使う
  responseUrl?: string
}

// 最初に呼ばれた取得先だけに返す失敗。取得先の順番は決まっていないため、失敗させる取得先を固定すると、失敗のあとに続けるかを確かめられないことがある
type FirstFailure = "network-error" | { status?: number; body?: string }

type Request = { url: string; signal: AbortSignal | null | undefined }

// 取得先の順番は決まっていないため、呼ばれた順ではなく URL で応答を振り分ける
// 取得処理は 1 つの取得先の失敗を捕まえて続けるため、想定外の URL の例外だけでは気づけないことがある。呼ばれた URL と信号を返してテストで確認する
const stubFetch = ({
  feeds,
  firstFailure,
}: {
  feeds: Record<string, FeedStub>
  firstFailure?: FirstFailure
}) => {
  const requests: Request[] = []
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    requests.push({ url: input, signal: init?.signal })
    if (init?.signal?.aborted) {
      throw init.signal.reason
    }
    const feed = feeds[input]
    if (!feed) {
      throw new Error(`想定していない URL を取得しようとしました: ${input}`)
    }
    const failure = requests.length === 1 ? firstFailure : undefined
    if (failure === "network-error") {
      throw new TypeError("fetch failed")
    }
    return feedResponse({
      url: feed.responseUrl ?? input,
      body: failure?.body ?? feed.body,
      status: failure?.status ?? feed.status,
    })
  })
  return requests
}

// failing に指定した取得先は、記事の入ったフィードを返しつつ HTTP 500 にする。本文が空だとパーサーも失敗し、ステータスの判定を外しても気づけないため
const stubFeeds = ({
  qiita = [],
  zenn = [],
  failing,
  firstFailure,
}: {
  qiita?: Entry[]
  zenn?: Entry[]
  failing?: "qiita" | "zenn"
  firstFailure?: FirstFailure
}) =>
  stubFetch({
    feeds: {
      [QIITA_FEED_URL]: {
        body: atomFeed({ entries: qiita }),
        status: failing === "qiita" ? 500 : 200,
      },
      [ZENN_FEED_URL]: {
        body: rssFeed({ entries: zenn }),
        status: failing === "zenn" ? 500 : 200,
      },
    },
    firstFailure,
  })

let db: ReturnType<typeof createDb>

// 取得日時は Date.now() から決まり秒単位で保存されるため、取得ごとに 1 秒以上ずらした時刻にする
const prepareFetch = ({
  time,
  qiita = [],
  zenn = [],
}: {
  time: string
  qiita?: Entry[]
  zenn?: Entry[]
}) => {
  vi.setSystemTime(new Date(time))
  stubFeeds({ qiita, zenn })
}

const selectArticles = async ({ db }: { db: ReturnType<typeof createDb> }) =>
  await db.select().from(articles).orderBy(articles.url)

const selectUrls = async ({ db }: { db: ReturnType<typeof createDb> }) =>
  (await selectArticles({ db })).map((article) => article.url)

const selectSourceIds = async ({ db }: { db: ReturnType<typeof createDb> }) =>
  Object.fromEntries(
    (await db.select().from(sources)).map((source) => [source.slug, source.id]),
  )

// 同じ記事をもう一度取得するケースの 1 回目と 2 回目の取得日時
const FIRST_FETCH = "2026-12-13T00:00:00.000Z"
const SECOND_FETCH = "2026-12-13T12:00:00.000Z"

const ARTICLE: Entry = {
  url: "https://qiita.com/alice/items/1",
  title: "記事 1",
  authors: ["alice"],
  published: "2026-12-01T00:00:00.000Z",
}

const ZENN_ARTICLE: Entry = {
  url: "https://zenn.dev/bob/articles/1",
  title: "記事 2",
}

// 失敗のケースで、失敗しなかった方の取得先に保存されるはずの URL
const SAVED_URLS: Record<string, string[]> = {
  qiita: ["https://qiita.com/alice/items/1"],
  zenn: ["https://zenn.dev/bob/articles/1"],
}

// index 番目に呼ばれた取得先の slug。取得先の順番は決まっていないため、期待する値は呼ばれた順から組み立てる
const slugOf = ({
  requests,
  index,
}: {
  requests: Request[]
  index: number
}) => {
  const slug = SLUGS[requests[index]?.url ?? ""]
  if (!slug) {
    throw new Error(`${index} 番目の取得先が呼ばれていません`)
  }
  return slug
}

const failureMessage = ({ slugs }: { slugs: string[] }) =>
  `取得に失敗した取得先があります: ${slugs.join(", ")}`

describe("importArticles", () => {
  beforeEach(async () => {
    db = createDb({ url: ":memory:", authToken: undefined })
    await migrate(db, {
      migrationsFolder: join(
        import.meta.dirname,
        "../../../../server/database/migrations",
      ),
    })
    // fetch のタイムアウトなどのタイマーは止めず、取得日時を決める Date だけを差し替える
    vi.useFakeTimers({ toFake: ["Date"] })
    // 取得件数や失敗のログでテストの出力が埋まらないようにする
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    // close() が失敗しても、時計・fetch・ログは次のテストのために戻しておく
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    db.$client.close()
  })

  describe("保存する内容", () => {
    it("Atom と RSS の記事を、取得先・タイトル・著者・投稿日時・取得日時を付けて保存する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [ARTICLE],
        zenn: [
          {
            ...ZENN_ARTICLE,
            authors: ["bob"],
            published: "2026-12-02T00:00:00.000Z",
          },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const fetchedAt = new Date("2026-12-13T00:00:00.000Z")
      const sourceIds = await selectSourceIds({ db })
      expect(await selectArticles({ db })).toEqual([
        {
          id: expect.any(Number),
          sourceId: sourceIds.qiita,
          url: "https://qiita.com/alice/items/1",
          title: "記事 1",
          author: "alice",
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
          lastFetchedAt: fetchedAt,
        },
        {
          id: expect.any(Number),
          sourceId: sourceIds.zenn,
          url: "https://zenn.dev/bob/articles/1",
          title: "記事 2",
          author: "bob",
          publishedAt: new Date("2026-12-02T00:00:00.000Z"),
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
          lastFetchedAt: fetchedAt,
        },
      ])
    })

    it("著者・投稿日時がない記事は、NULL で保存する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [{ url: ARTICLE.url, title: "記事 1" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await selectArticles({ db })
      expect(article?.author).toBeNull()
      expect(article?.publishedAt).toBeNull()
    })

    it("著者が複数いたら、先頭の 1 人を保存する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [{ ...ARTICLE, authors: ["alice", "bob"] }],
      })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await selectArticles({ db })
      expect(article?.author).toBe("alice")
    })

    it("タイトルの前後に空白がある記事は、空白を除いたタイトルで保存する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [{ url: ARTICLE.url, rawTitle: "&#32;記事 1&#32;" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await selectArticles({ db })
      expect(article?.title).toBe("記事 1")
    })
  })

  describe("保存しない記事", () => {
    it("URL がない記事は保存しない", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [{ title: "URL なし" }, ARTICLE],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([ARTICLE.url])
    })

    it("タイトルがない記事は保存しない", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [{ url: "https://qiita.com/alice/items/2" }, ARTICLE],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([ARTICLE.url])
    })

    it("タイトルが空白だけの記事は保存しない", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [
          { url: "https://qiita.com/alice/items/2", rawTitle: "&#32;&#32;" },
          ARTICLE,
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([ARTICLE.url])
    })
  })

  describe("URL の整え方", () => {
    it("URL から utm_* のクエリだけを除いて保存する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [
          {
            url: "https://qiita.com/alice/items/1?utm_source=feed&utm_campaign=popular",
            title: "記事 1",
          },
          {
            url: "https://qiita.com/alice/items/2?q=a%20b&utm_medium=rss",
            title: "記事 2",
          },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1",
        // 残すクエリは書き直さない（URLSearchParams で消すと q=a+b になる）
        "https://qiita.com/alice/items/2?q=a%20b",
      ])
    })

    it("%75tm_source のようにエンコードされたキーも消す", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [
          {
            url: "https://qiita.com/alice/items/1?%75tm_source=feed&q=x",
            title: "記事 1",
          },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?q=x",
      ])
    })

    it("デコードできないキーは、デコードせずにそのまま utm_ か判定する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [
          {
            url: "https://qiita.com/alice/items/1?utm_%ZZ=1&q%ZZ=2",
            title: "記事 1",
          },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?q%ZZ=2",
      ])
    })

    it("空のクエリ区間は残す", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [
          {
            url: "https://qiita.com/alice/items/1?a=1&&utm_source=x&b=2",
            title: "記事 1",
          },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?a=1&&b=2",
      ])
    })

    it("相対 URL は、リダイレクト後の応答の URL を基準に絶対 URL にする", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      stubFetch({
        feeds: {
          [QIITA_FEED_URL]: {
            body: atomFeed({ entries: [{ url: "items/1", title: "記事 1" }] }),
            // 取得先の URL を基準にすると https://qiita.com/popular-items/items/1 になり、取り違えに気づける
            responseUrl: "https://feeds.example.com/qiita/feed.atom",
          },
          [ZENN_FEED_URL]: { body: rssFeed({ entries: [] }) },
        },
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectUrls({ db })).toEqual([
        "https://feeds.example.com/qiita/items/1",
      ])
    })
  })

  describe("同じ記事をもう一度取得したとき", () => {
    // どのケースも、1 回目の状態を Arrange の最後で確かめ、2 回目のあとは行全体を 1 回目の行と比べる。
    // 1 回目に保存しなかったり値を取り違えたりしても、2 回目の結果だけを見ると通ってしまうため

    it("内容が変わらなければ、last_fetched_at だけを進める", async () => {
      // Arrange
      prepareFetch({ time: FIRST_FETCH, qiita: [ARTICLE] })
      await importArticles({ db })
      prepareFetch({ time: SECOND_FETCH, qiita: [ARTICLE] })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        updatedAt: new Date(FIRST_FETCH),
        lastFetchedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectArticles({ db })).toEqual([
        { ...first, lastFetchedAt: new Date(SECOND_FETCH) },
      ])
    })

    it("タイトルが変わったら、タイトルと updated_at を更新する", async () => {
      // Arrange
      prepareFetch({ time: FIRST_FETCH, qiita: [ARTICLE] })
      await importArticles({ db })
      prepareFetch({
        time: SECOND_FETCH,
        qiita: [{ ...ARTICLE, title: "記事 1（改訂）" }],
      })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        title: "記事 1",
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectArticles({ db })).toEqual([
        {
          ...first,
          title: "記事 1（改訂）",
          updatedAt: new Date(SECOND_FETCH),
          lastFetchedAt: new Date(SECOND_FETCH),
        },
      ])
    })

    it("著者が変わったら、著者と updated_at を更新する", async () => {
      // Arrange
      prepareFetch({ time: FIRST_FETCH, qiita: [ARTICLE] })
      await importArticles({ db })
      prepareFetch({
        time: SECOND_FETCH,
        qiita: [{ ...ARTICLE, authors: ["alice2"] }],
      })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        author: "alice",
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectArticles({ db })).toEqual([
        {
          ...first,
          author: "alice2",
          updatedAt: new Date(SECOND_FETCH),
          lastFetchedAt: new Date(SECOND_FETCH),
        },
      ])
    })

    it("投稿日時が変わったら、投稿日時と updated_at を更新する", async () => {
      // Arrange
      prepareFetch({ time: FIRST_FETCH, qiita: [ARTICLE] })
      await importArticles({ db })
      prepareFetch({
        time: SECOND_FETCH,
        qiita: [{ ...ARTICLE, published: "2026-12-03T00:00:00.000Z" }],
      })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        publishedAt: new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectArticles({ db })).toEqual([
        {
          ...first,
          publishedAt: new Date("2026-12-03T00:00:00.000Z"),
          updatedAt: new Date(SECOND_FETCH),
          lastFetchedAt: new Date(SECOND_FETCH),
        },
      ])
    })

    it("フィードから著者が消えても、前に保存した著者を残し、updated_at も変えない", async () => {
      // Arrange
      prepareFetch({ time: FIRST_FETCH, qiita: [ARTICLE] })
      await importArticles({ db })
      prepareFetch({
        time: SECOND_FETCH,
        qiita: [{ ...ARTICLE, authors: undefined }],
      })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        author: "alice",
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      // 著者のない記事を読み飛ばしただけでは last_fetched_at が進まないため、行全体の比較で 2 回目の取得が反映されたことも見る
      expect(await selectArticles({ db })).toEqual([
        { ...first, lastFetchedAt: new Date(SECOND_FETCH) },
      ])
    })

    it("フィードから投稿日時が消えても、前に保存した投稿日時を残し、updated_at も変えない", async () => {
      // Arrange
      prepareFetch({ time: FIRST_FETCH, qiita: [ARTICLE] })
      await importArticles({ db })
      prepareFetch({
        time: SECOND_FETCH,
        qiita: [{ ...ARTICLE, published: undefined }],
      })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        publishedAt: new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      // 投稿日時のない記事を読み飛ばしただけでは last_fetched_at が進まないため、行全体の比較で 2 回目の取得が反映されたことも見る
      expect(await selectArticles({ db })).toEqual([
        { ...first, lastFetchedAt: new Date(SECOND_FETCH) },
      ])
    })

    // 著者と投稿日時を同時に入れると、updated_at の判定からどちらかの条件が消えても、もう一方の条件で通ってしまうため、別々に確かめる
    it("前になかった著者が入ったら、著者と updated_at を更新する", async () => {
      // Arrange
      prepareFetch({
        time: FIRST_FETCH,
        qiita: [{ ...ARTICLE, authors: undefined }],
      })
      await importArticles({ db })
      prepareFetch({ time: SECOND_FETCH, qiita: [ARTICLE] })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        author: null,
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectArticles({ db })).toEqual([
        {
          ...first,
          author: "alice",
          updatedAt: new Date(SECOND_FETCH),
          lastFetchedAt: new Date(SECOND_FETCH),
        },
      ])
    })

    it("前になかった投稿日時が入ったら、投稿日時と updated_at を更新する", async () => {
      // Arrange
      prepareFetch({
        time: FIRST_FETCH,
        qiita: [{ ...ARTICLE, published: undefined }],
      })
      await importArticles({ db })
      prepareFetch({ time: SECOND_FETCH, qiita: [ARTICLE] })
      const [first] = await selectArticles({ db })
      expect(first).toMatchObject({
        publishedAt: null,
        updatedAt: new Date(FIRST_FETCH),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await selectArticles({ db })).toEqual([
        {
          ...first,
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
          updatedAt: new Date(SECOND_FETCH),
          lastFetchedAt: new Date(SECOND_FETCH),
        },
      ])
    })
  })

  describe("URL の重複", () => {
    it("同じフィードの中で utm_* を消すと同じ URL になる記事は、後に出た方を 1 件だけ保存する", async () => {
      // Arrange
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [
          { url: `${ARTICLE.url}?utm_source=a`, title: "前の記事" },
          { url: `${ARTICLE.url}?utm_source=b`, title: "後の記事" },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const saved = await selectArticles({ db })
      expect(saved.map((article) => article.title)).toEqual(["後の記事"])
      // URL の一意制約と UPSERT だけでも行は 1 件になるため、保存した件数として報告した数も見る
      expect(console.log).toHaveBeenCalledWith("qiita: 1 件を保存しました")
    })

    it("取得先をまたいで URL がぶつかったら、取得先は先に保存したまま、内容を更新する", async () => {
      // Arrange
      // 取得先の順番は決まっていないため、1 回目は Qiita だけ、2 回目は Zenn だけにその URL を入れる
      prepareFetch({
        time: "2026-12-13T00:00:00.000Z",
        qiita: [{ url: ARTICLE.url, title: "Qiita のタイトル" }],
      })
      await importArticles({ db })
      prepareFetch({
        time: "2026-12-13T12:00:00.000Z",
        zenn: [{ url: ARTICLE.url, title: "Zenn のタイトル" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      const sourceIds = await selectSourceIds({ db })
      const saved = await selectArticles({ db })
      expect(saved).toHaveLength(1)
      expect(saved[0]?.sourceId).toBe(sourceIds.qiita)
      expect(saved[0]?.title).toBe("Zenn のタイトル")
    })
  })

  describe("取得の失敗", () => {
    // 取得先の順番は決まっていないため、先に処理された取得先が失敗しても続けることを、失敗させる取得先を変えた 2 ケースで確認する
    it("Qiita の取得で失敗しても Zenn の記事は保存し、最後に qiita をエラーで知らせる", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      const requests = stubFeeds({
        qiita: [ARTICLE],
        zenn: [ZENN_ARTICLE],
        failing: "qiita",
      })

      // Act & Assert
      // 実行を Act に分けると、そこで await せずに Promise を持っておくことになり、await を省略しない決まりから外れるため、ここだけ 1 文にまとめる
      await expect(importArticles({ db })).rejects.toThrow(
        failureMessage({ slugs: ["qiita"] }),
      )

      // Assert
      expect(requests.map((request) => request.url).toSorted()).toEqual([
        QIITA_FEED_URL,
        ZENN_FEED_URL,
      ])
      expect(await selectUrls({ db })).toEqual(SAVED_URLS.zenn)
    })

    it("Zenn の取得で失敗しても Qiita の記事は保存し、最後に zenn をエラーで知らせる", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      const requests = stubFeeds({
        qiita: [ARTICLE],
        zenn: [ZENN_ARTICLE],
        failing: "zenn",
      })

      // Act & Assert
      await expect(importArticles({ db })).rejects.toThrow(
        failureMessage({ slugs: ["zenn"] }),
      )

      // Assert
      expect(requests.map((request) => request.url).toSorted()).toEqual([
        QIITA_FEED_URL,
        ZENN_FEED_URL,
      ])
      expect(await selectUrls({ db })).toEqual(SAVED_URLS.qiita)
    })

    it("最初の取得先で fetch 自体が失敗しても、次の取得先は保存し、最後に最初の取得先をエラーで知らせる", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      const requests = stubFeeds({
        qiita: [ARTICLE],
        zenn: [ZENN_ARTICLE],
        firstFailure: "network-error",
      })

      // Act & Assert
      // どちらが最初に呼ばれるかは実行するまで分からないため、期待するメッセージは失敗したあとに呼ばれた順から組み立てる
      await expect(importArticles({ db })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof Error &&
          error.message ===
            failureMessage({ slugs: [slugOf({ requests, index: 0 })] }),
      )

      // Assert
      expect(requests).toHaveLength(2)
      expect(await selectUrls({ db })).toEqual(
        SAVED_URLS[slugOf({ requests, index: 1 })],
      )
    })

    it("最初の取得先のフィードが壊れていても、次の取得先は保存し、最後に最初の取得先をエラーで知らせる", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      const requests = stubFeeds({
        qiita: [ARTICLE],
        zenn: [ZENN_ARTICLE],
        firstFailure: { body: "not XML" },
      })

      // Act & Assert
      await expect(importArticles({ db })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof Error &&
          error.message ===
            failureMessage({ slugs: [slugOf({ requests, index: 0 })] }),
      )

      // Assert
      expect(requests).toHaveLength(2)
      expect(await selectUrls({ db })).toEqual(
        SAVED_URLS[slugOf({ requests, index: 1 })],
      )
    })

    it("最初の取得先に不正な URL の記事があったら、その取得先は先に読んだ記事も含めて保存せず、次の取得先は保存する", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      const requests = stubFeeds({
        qiita: [ARTICLE],
        zenn: [ZENN_ARTICLE],
        firstFailure: {
          body: atomFeed({
            entries: [
              { url: "https://example.com/valid", title: "正常な記事" },
              { url: "https://[", title: "不正な URL の記事" },
            ],
          }),
        },
      })

      // Act & Assert
      await expect(importArticles({ db })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof Error &&
          error.message ===
            failureMessage({ slugs: [slugOf({ requests, index: 0 })] }),
      )

      // Assert
      // 不正な URL 以外の理由（パーサーの失敗など）で落ちても上のエラーは同じになるため、取得先ごとのログに渡った元の例外で失敗した場所を見分ける
      expect(console.error).toHaveBeenCalledWith(
        `${slugOf({ requests, index: 0 })}: 取得に失敗しました`,
        expect.objectContaining({ code: "ERR_INVALID_URL" }),
      )
      expect(requests).toHaveLength(2)
      expect(await selectUrls({ db })).toEqual(
        SAVED_URLS[slugOf({ requests, index: 1 })],
      )
    })

    it("最初の取得先がタイムアウトしても、次の取得先は保存し、最後に最初の取得先をエラーで知らせる", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      // 実際に 30 秒待たないよう、最初の呼び出しの分だけ中断済みの信号を返す
      const timeoutSignals: AbortSignal[] = []
      const timeout = vi
        .spyOn(AbortSignal, "timeout")
        .mockImplementation(() => {
          const controller = new AbortController()
          if (timeoutSignals.length === 0) {
            controller.abort(new DOMException("タイムアウト", "TimeoutError"))
          }
          timeoutSignals.push(controller.signal)
          return controller.signal
        })
      // 失敗は中断済みの信号を受け取ったことだけで起こすため、firstFailure は使わない
      const requests = stubFeeds({ qiita: [ARTICLE], zenn: [ZENN_ARTICLE] })

      // Act & Assert
      await expect(importArticles({ db })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof Error &&
          error.message ===
            failureMessage({ slugs: [slugOf({ requests, index: 0 })] }),
      )

      // Assert
      expect(timeout.mock.calls).toEqual([[30_000], [30_000]])
      expect(requests).toHaveLength(2)
      expect(requests[0]?.signal).toBe(timeoutSignals[0])
      expect(requests[1]?.signal).toBe(timeoutSignals[1])
      expect(await selectUrls({ db })).toEqual(
        SAVED_URLS[slugOf({ requests, index: 1 })],
      )
    })

    it("両方の取得先が失敗したら、最後のエラーに両方の取得先を処理した順に並べる", async () => {
      // Arrange
      vi.setSystemTime(new Date("2026-12-13T00:00:00.000Z"))
      // 今は取得先が Qiita、Zenn の順に処理され、名前順と同じになる。名前順に並べ替える誤りに気づけるよう、
      // Qiita を入れ直して後ろに回し、名前順と違う順で処理されるようにする
      const [qiita] = await db
        .delete(sources)
        .where(eq(sources.slug, "qiita"))
        .returning()
      if (!qiita) {
        throw new Error("マイグレーションで Qiita の取得先が入っていません")
      }
      const { id: _id, ...qiitaWithoutId } = qiita
      await db.insert(sources).values(qiitaWithoutId)
      const requests = stubFetch({
        feeds: {
          [QIITA_FEED_URL]: {
            body: atomFeed({ entries: [ARTICLE] }),
            status: 500,
          },
          [ZENN_FEED_URL]: {
            body: rssFeed({ entries: [ZENN_ARTICLE] }),
            status: 500,
          },
        },
      })

      // Act & Assert
      await expect(importArticles({ db })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof Error &&
          error.message ===
            failureMessage({
              slugs: [
                slugOf({ requests, index: 0 }),
                slugOf({ requests, index: 1 }),
              ],
            }),
      )

      // Assert
      // 名前順と違う順で処理されたことを確かめておかないと、名前順に並べ替える誤りがあっても上の確認が通ってしまう
      expect(requests.map((request) => request.url)).toEqual([
        ZENN_FEED_URL,
        QIITA_FEED_URL,
      ])
      expect(await selectUrls({ db })).toEqual([])
    })
  })
})
