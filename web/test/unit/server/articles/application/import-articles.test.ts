import { fc, test } from "@fast-check/vitest"
import { eq, sql } from "drizzle-orm"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { importArticles } from "../../../../../server/articles/application/import-articles.ts"
import type { Db } from "../../../../../server/database/client.ts"
import { articles } from "../../../../../server/database/schema/articles.ts"
import { sources } from "../../../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../../../support/create-migrated-db.ts"

// マイグレーション 0001_seed_sources.sql で登録される取得先のフィード。
// 取得処理が DB の取得先から URL を読み込む処理まで通すため、取得先は DB に追加せずマイグレーションのものを使用する
const QIITA_FEED_URL = "https://qiita.com/popular-items/feed.atom"
const ZENN_FEED_URL = "https://zenn.dev/feed"
const SLUGS_BY_FEED_URL: Record<string, string> = {
  [QIITA_FEED_URL]: "qiita",
  [ZENN_FEED_URL]: "zenn",
}

type Entry = {
  url?: string
  title?: string
  // パーサーは通常の空白をタイトルから除去するため、&#32; のような文字参照をエスケープせずに記述したい場合に使用する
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

const buildTitleXml = ({ entry }: { entry: Entry }) => {
  if (entry.rawTitle !== undefined) {
    return `<title>${entry.rawTitle}</title>`
  }
  return entry.title === undefined
    ? ""
    : `<title>${escapeXml({ text: entry.title })}</title>`
}

// 著者を省略した記事でフィード全体の著者が使用されないよう、フィードには著者を記載しない
const buildAtomFeed = ({
  entries,
}: {
  entries: Entry[]
}) => `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Qiita</title>
  ${entries
    .map(
      (entry) => `<entry>
    ${buildTitleXml({ entry })}
    ${entry.url === undefined ? "" : `<link rel="alternate" type="text/html" href="${escapeXml({ text: entry.url })}"/>`}
    ${(entry.authors ?? []).map((author) => `<author><name>${escapeXml({ text: author })}</name></author>`).join("")}
    ${entry.published ? `<published>${entry.published}</published>` : ""}
  </entry>`,
    )
    .join("\n")}
</feed>`

const buildRssFeed = ({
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
      ${buildTitleXml({ entry })}
      ${entry.url === undefined ? "" : `<link>${escapeXml({ text: entry.url })}</link>`}
      ${(entry.authors ?? []).map((author) => `<dc:creator>${escapeXml({ text: author })}</dc:creator>`).join("")}
      ${entry.published ? `<pubDate>${new Date(entry.published).toUTCString()}</pubDate>` : ""}
    </item>`,
      )
      .join("\n")}
  </channel>
</rss>`

const buildFeedResponse = ({
  url,
  body,
  status = 200,
}: {
  url: string
  body: string
  status?: number
}) => {
  const response = new Response(body, { status })
  // 取得処理は記事の URL を response.url を基準に解決する。
  // new Response() では空文字になるため、取得先の URL を設定する
  Object.defineProperty(response, "url", { value: url })
  return response
}

type FeedStub = {
  body: string
  status?: number
  // リダイレクトされた場合のように、取得先と異なる URL を応答の URL に設定したい場合に使用する
  responseUrl?: string
}

// 最初に呼び出された取得先だけに返す失敗。
// 取得先の順番は確定していないため、失敗させる取得先を固定すると、失敗の後に処理を継続するかを確認できない場合がある
type FirstFailure = "network-error" | { status?: number; body?: string }

type FetchCall = { url: string; signal: AbortSignal | null | undefined }

// 取得先の順番は確定していないため、呼び出された順ではなく URL で応答を振り分ける
// 取得処理は 1 つの取得先の失敗を捕捉して処理を継続するため、想定外の URL の例外だけでは検知できない場合がある。
// 呼び出された URL と信号を返却してテストで確認する
const stubFetch = ({
  feeds,
  firstFailure,
}: {
  feeds: Record<string, FeedStub>
  firstFailure?: FirstFailure
}) => {
  const requests: FetchCall[] = []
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
    return buildFeedResponse({
      url: feed.responseUrl ?? input,
      body: failure?.body ?? feed.body,
      status: failure?.status ?? feed.status,
    })
  })
  return requests
}

// failingSlug に指定した取得先は、記事を含むフィードを返却しつつ HTTP 500 とする。
// 本文が空の場合はパーサーも失敗し、ステータスの判定を除外しても検知できないため
const stubFeeds = ({
  qiita = [],
  zenn = [],
  failingSlug,
  firstFailure,
}: {
  qiita?: Entry[]
  zenn?: Entry[]
  failingSlug?: "qiita" | "zenn"
  firstFailure?: FirstFailure
}) =>
  stubFetch({
    feeds: {
      [QIITA_FEED_URL]: {
        body: buildAtomFeed({ entries: qiita }),
        status: failingSlug === "qiita" ? 500 : 200,
      },
      [ZENN_FEED_URL]: {
        body: buildRssFeed({ entries: zenn }),
        status: failingSlug === "zenn" ? 500 : 200,
      },
    },
    firstFailure,
  })

let db: Db

const listSavedArticles = async ({ db }: { db: Db }) =>
  await db.select().from(articles).orderBy(articles.url)

const listSavedUrls = async ({ db }: { db: Db }) =>
  (await listSavedArticles({ db })).map((article) => article.url)

const listSourceIdsBySlug = async ({ db }: { db: Db }) =>
  Object.fromEntries(
    (await db.select().from(sources)).map((source) => [source.slug, source.id]),
  )

// どのケースも FIRST_FETCHED_AT の時刻に取得し、再度取得するケースの 2 回目だけ SECOND_FETCHED_AT に進める。
// 取得日時は秒単位で保存されるため、1 秒以上ずらした時刻とする
const FIRST_FETCHED_AT = "2026-12-13T00:00:00.000Z"
const SECOND_FETCHED_AT = "2026-12-13T12:00:00.000Z"

const QIITA_ENTRY: Entry = {
  url: "https://qiita.com/alice/items/1",
  title: "記事 1",
  authors: ["alice"],
  published: "2026-12-01T00:00:00.000Z",
}

const ZENN_ENTRY: Entry = {
  url: "https://zenn.dev/bob/articles/1",
  title: "記事 2",
}

// 失敗のケースで、失敗しなかった方の取得先に保存されるはずの URL
const SAVED_URLS: Record<string, string[]> = {
  qiita: ["https://qiita.com/alice/items/1"],
  zenn: ["https://zenn.dev/bob/articles/1"],
}

// index 番目に呼び出された取得先の slug。
// 取得先の順番は確定していないため、期待値は呼び出された順から組み立てる
const getRequestedSlug = ({
  requests,
  index,
}: {
  requests: FetchCall[]
  index: number
}) => {
  const slug = SLUGS_BY_FEED_URL[requests[index]?.url ?? ""]
  if (!slug) {
    throw new Error(`${index} 番目の取得先が呼ばれていません`)
  }
  return slug
}

// 番号が同じであれば、同じ URL を返す
const buildNumberedUrl = ({ number }: { number: number }) =>
  `https://qiita.com/alice/items/${number}`

const feedText = fc.string({
  unit: fc.constantFrom("あ", "ア", "漢", "A", "ａ", "1", "&", "<", '"', "🎉"),
  minLength: 1,
})
const feedDate = fc
  .date({
    min: new Date("1970-01-01T00:00:00.000Z"),
    max: new Date("2099-12-31T00:00:00.000Z"),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString())

const buildFailureMessage = ({ slugs }: { slugs: string[] }) =>
  `取得に失敗した取得先があります: ${slugs.join(", ")}`

describe("importArticles", () => {
  beforeEach(async () => {
    db = await createMigratedDb({ url: ":memory:" })
    // fetch のタイムアウトなどのタイマーは停止せず、取得日時を決定する Date だけを差し替える
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(FIRST_FETCHED_AT) })
    // 取得件数・除外・失敗のログでテストの出力が埋まらないようにする
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    // close() が失敗しても、時計・fetch・ログは次のテストのために復元しておく
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    db.$client.close()
  })

  describe("保存する内容", () => {
    it("Atom と RSS の記事を、取得先・タイトル・著者・投稿日時・取得日時を付与して保存する", async () => {
      // Arrange
      stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [
          {
            ...ZENN_ENTRY,
            authors: ["bob"],
            published: "2026-12-02T00:00:00.000Z",
          },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const fetchedAt = new Date(FIRST_FETCHED_AT)
      const sourceIds = await listSourceIdsBySlug({ db })
      expect(await listSavedArticles({ db })).toEqual([
        {
          id: expect.any(Number),
          sourceId: sourceIds.qiita,
          url: "https://qiita.com/alice/items/1",
          isLinkBroken: false,
          title: "記事 1",
          searchTitle: "記事 1",
          author: "alice",
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
          checkedAt: fetchedAt,
        },
        {
          id: expect.any(Number),
          sourceId: sourceIds.zenn,
          url: "https://zenn.dev/bob/articles/1",
          isLinkBroken: false,
          title: "記事 2",
          searchTitle: "記事 2",
          author: "bob",
          publishedAt: new Date("2026-12-02T00:00:00.000Z"),
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
          checkedAt: fetchedAt,
        },
      ])
    })

    it("著者・投稿日時がない記事は、NULL で保存する", async () => {
      // Arrange
      stubFeeds({ qiita: [{ url: QIITA_ENTRY.url, title: "記事 1" }] })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await listSavedArticles({ db })
      expect(article?.author).toBeNull()
      expect(article?.publishedAt).toBeNull()
    })

    it("著者が複数存在する場合は、先頭の 1 人を保存する", async () => {
      // Arrange
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, authors: ["alice", "bob"] }] })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await listSavedArticles({ db })
      expect(article?.author).toBe("alice")
    })

    it("タイトルの前後に空白がある記事は、空白を除去したタイトルで保存する", async () => {
      // Arrange
      stubFeeds({
        qiita: [{ url: QIITA_ENTRY.url, rawTitle: "&#32;記事 1&#32;" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await listSavedArticles({ db })
      expect(article?.title).toBe("記事 1")
    })

    it("検索用のタイトルを、表記の違いを統一して保存し、タイトルは元の表記のまま保存する", async () => {
      // Arrange
      stubFeeds({
        qiita: [{ url: QIITA_ENTRY.url, title: "ＡＩ でデータを整理する" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      const [article] = await listSavedArticles({ db })
      expect(article?.title).toBe("ＡＩ でデータを整理する")
      expect(article?.searchTitle).toBe("ai ででーたを整理する")
    })

    it("URL が http:// で始まる記事も保存する", async () => {
      // Arrange
      stubFeeds({
        qiita: [{ url: "http://example.com/items/1", title: "記事 1" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([
        "http://example.com/items/1",
      ])
    })
  })

  describe("保存しない記事", () => {
    // 不備のある記事だけが除外されることを確認するため、どのケースも同じフィードに正常な記事を含める

    it("URL がない記事は保存しない", async () => {
      // Arrange
      stubFeeds({ qiita: [{ title: "URL なし" }, QIITA_ENTRY] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
    })

    it("タイトルがない記事は保存しない", async () => {
      // Arrange
      stubFeeds({
        qiita: [{ url: "https://qiita.com/alice/items/2" }, QIITA_ENTRY],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
    })

    it("タイトルが空白だけの記事は保存しない", async () => {
      // Arrange
      stubFeeds({
        qiita: [
          { url: "https://qiita.com/alice/items/2", rawTitle: "&#32;&#32;" },
          QIITA_ENTRY,
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
    })

    it("URL の形式が正しくない記事は保存しない", async () => {
      // Arrange
      stubFeeds({
        qiita: [QIITA_ENTRY, { url: "https://[", title: "不正な記事" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
    })

    it("URL が javascript: で始まる記事は保存しない", async () => {
      // Arrange
      stubFeeds({
        qiita: [
          QIITA_ENTRY,
          { url: "javascript:alert(1)", title: "不正な記事" },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
    })

    it("URL が data: で始まる記事は保存しない", async () => {
      // Arrange
      stubFeeds({
        qiita: [
          QIITA_ENTRY,
          { url: "data:text/html,test", title: "不正な記事" },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
    })
  })

  describe("除外した件数のログ", () => {
    it("除外した件数を、取得先ごとに理由別で出力する", async () => {
      // Arrange
      stubFeeds({
        qiita: [
          QIITA_ENTRY,
          { title: "URL なし" },
          { url: "https://[", title: "形式が不正な記事 1" },
          { url: "https://", title: "形式が不正な記事 2" },
        ],
        zenn: [
          ZENN_ENTRY,
          { url: "https://zenn.dev/bob/articles/2" },
          { url: "javascript:alert(1)", title: "javascript: の記事" },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      // 取得先の順番は確定していないため、並び替えて比較する
      expect(vi.mocked(console.warn).mock.calls.toSorted()).toEqual([
        [
          "qiita: 3 件を除外しました（URL がない: 1 件、URL の形式が正しくない: 2 件）",
        ],
        [
          "zenn: 2 件を除外しました（タイトルがない: 1 件、URL が http://・https:// で始まらない: 1 件）",
        ],
      ])
    })

    it("複数の理由に該当する記事は、先に検査する理由だけで数える", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY, {}, { url: "https://[" }] })

      // Act
      await importArticles({ db })

      // Assert
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        ["qiita: 2 件を除外しました（URL がない: 1 件、タイトルがない: 1 件）"],
      ])
    })

    it("除外した記事がない場合は、出力しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY], zenn: [ZENN_ENTRY] })

      // Act
      await importArticles({ db })

      // Assert
      expect(console.warn).not.toHaveBeenCalled()
    })
  })

  describe("任意の URL", () => {
    test.prop(
      {
        scheme: fc.constantFrom(
          "javascript",
          "data",
          "vbscript",
          "file",
          "ftp",
          "mailto",
          "blob",
        ),
        rest: fc.stringMatching(/^[a-z0-9/]{1,10}$/),
      },
      { numRuns: 30 },
    )(
      "URL のスキームが http・https 以外の記事は、常に除外する",
      async ({ scheme, rest }) => {
        // Arrange
        stubFeeds({
          qiita: [
            QIITA_ENTRY,
            { url: `${scheme}:${rest}`, title: "不正な記事" },
          ],
        })

        // Act
        await importArticles({ db })

        // Assert
        expect(await listSavedUrls({ db })).toEqual([QIITA_ENTRY.url])
      },
      30_000,
    )

    test.prop(
      {
        params: fc.array(
          fc.oneof(
            fc.record({
              isTracking: fc.constant(true),
              text: fc.constantFrom(
                "utm_source=a",
                "utm_",
                "%75tm_medium=b",
                "utm%5Fcampaign=c",
                "utm_%ZZ=d",
              ),
            }),
            fc.record({
              isTracking: fc.constant(false),
              text: fc.constantFrom(
                "",
                "a=1",
                "a=2",
                "q=a%20b",
                "q=a+b",
                "q=utm_source",
                "utm=1",
                "xutm_a=1",
                "UTM_source=1",
                "%ZZ=1",
              ),
            }),
          ),
        ),
      },
      { numRuns: 50 },
    )(
      "計測用のクエリだけを除き、残りのクエリの表記と順序を維持する",
      async ({ params }) => {
        // Arrange
        const buildUrl = ({ texts }: { texts: string[] }) =>
          texts.length === 0
            ? buildNumberedUrl({ number: 1 })
            : `${buildNumberedUrl({ number: 1 })}?${texts.join("&")}`
        stubFeeds({
          qiita: [
            {
              url: buildUrl({ texts: params.map(({ text }) => text) }),
              title: "記事 1",
            },
          ],
        })

        // Act
        await importArticles({ db })

        // Assert
        expect(await listSavedUrls({ db })).toEqual([
          buildUrl({
            texts: params
              .filter(({ isTracking }) => !isTracking)
              .map(({ text }) => text),
          }),
        ])
      },
      30_000,
    )
  })

  describe("URL の整形", () => {
    it("URL から utm_* のクエリだけを除去して保存する", async () => {
      // Arrange
      stubFeeds({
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
      expect(await listSavedUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1",
        // 保持するクエリは書き換えない（URLSearchParams で削除すると q=a+b になる）
        "https://qiita.com/alice/items/2?q=a%20b",
      ])
    })

    it("%75tm_source のようにエンコードされたキーも削除する", async () => {
      // Arrange
      stubFeeds({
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
      expect(await listSavedUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?q=x",
      ])
    })

    it("デコードできないキーは、デコードせずにそのまま utm_ か判定する", async () => {
      // Arrange
      stubFeeds({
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
      expect(await listSavedUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?q%ZZ=2",
      ])
    })

    it("空のクエリ区間は保持する", async () => {
      // Arrange
      stubFeeds({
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
      expect(await listSavedUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?a=1&&b=2",
      ])
    })

    it("末尾が「?」だけの URL は、「?」を保持する", async () => {
      // Arrange
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, url: `${QIITA_ENTRY.url}?` }] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([
        "https://qiita.com/alice/items/1?",
      ])
    })

    it("相対 URL は、リダイレクト後の応答の URL を基準に絶対 URL にする", async () => {
      // Arrange
      stubFetch({
        feeds: {
          [QIITA_FEED_URL]: {
            body: buildAtomFeed({
              entries: [{ url: "items/1", title: "記事 1" }],
            }),
            // 取得先の URL を基準にすると https://qiita.com/popular-items/items/1 になり、取り違えを検知できる
            responseUrl: "https://feeds.example.com/qiita/feed.atom",
          },
          [ZENN_FEED_URL]: { body: buildRssFeed({ entries: [] }) },
        },
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedUrls({ db })).toEqual([
        "https://feeds.example.com/qiita/items/1",
      ])
    })
  })

  describe("同じ記事を再度取得した場合", () => {
    // どのケースも、1 回目の状態を Arrange の最後で確認し、2 回目の後は行全体を 1 回目の行と比較する。
    // 1 回目に保存しなかったり値を取り違えたりしても、2 回目の結果だけを確認すると通過してしまうため

    it("内容が変化しなければ、更新しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [QIITA_ENTRY] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({ updatedAt: new Date(FIRST_FETCHED_AT) })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([firstRow])
    })

    it("タイトルが変更されたら、タイトル・検索用のタイトル・updated_at を更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, title: "記事 1（改訂）" }] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        title: "記事 1",
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          title: "記事 1（改訂）",
          searchTitle: "記事 1(改訂)",
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    it("リンク切れの記事のタイトルが変更されたら、リンク切れの判定と checked_at を維持して更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      await db.update(articles).set({ isLinkBroken: true })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, title: "変更後の記事 1" }] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          isLinkBroken: true,
          title: "変更後の記事 1",
          searchTitle: "変更後の記事 1",
          updatedAt: new Date(SECOND_FETCHED_AT),
          checkedAt: new Date(FIRST_FETCHED_AT),
        },
      ])
    })

    it("著者が変更されたら、著者と updated_at を更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, authors: ["alice2"] }] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        author: "alice",
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          author: "alice2",
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    it("投稿日時が変更されたら、投稿日時と updated_at を更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({
        qiita: [{ ...QIITA_ENTRY, published: "2026-12-03T00:00:00.000Z" }],
      })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        publishedAt: new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          publishedAt: new Date("2026-12-03T00:00:00.000Z"),
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    it("フィードから著者が欠落しても、以前に保存した著者を保持し、updated_at も変更しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, authors: undefined }] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        author: "alice",
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([firstRow])
    })

    it("フィードから投稿日時が欠落しても、以前に保存した投稿日時を保持し、updated_at も変更しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, published: undefined }] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        publishedAt: new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([firstRow])
    })

    it("タイトルが変更され、著者と投稿日時が欠落していたら、以前に保存した著者と投稿日時を保持し、タイトルを更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ url: QIITA_ENTRY.url, title: "変更後の記事 1" }] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        title: "記事 1",
        author: "alice",
        publishedAt: new Date("2026-12-01T00:00:00.000Z"),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          title: "変更後の記事 1",
          searchTitle: "変更後の記事 1",
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    // 著者と投稿日時を同時に追加すると、updated_at の判定からどちらかの条件が欠落しても、もう一方の条件で通過してしまうため、個別に確認する
    it("以前になかった著者が追加されたら、著者と updated_at を更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, authors: undefined }] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [QIITA_ENTRY] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        author: null,
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          author: "alice",
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    it("以前になかった投稿日時が追加されたら、投稿日時と updated_at を更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, published: undefined }] })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [QIITA_ENTRY] })
      const [firstRow] = await listSavedArticles({ db })
      expect(firstRow).toMatchObject({
        publishedAt: null,
        updatedAt: new Date(FIRST_FETCHED_AT),
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })
  })

  describe("保存済みの記事を含むフィードの取得", () => {
    it("内容が同じで、保存した検索用のタイトルだけが古い記事は、更新しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      await db.update(articles).set({ searchTitle: "古い値" })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([firstRow])
    })

    it("著者だけが変更された記事は、保存した検索用のタイトルを維持する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      await db.update(articles).set({ searchTitle: "古い値" })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, authors: ["bob"] }] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        { ...firstRow, author: "bob", updatedAt: new Date(SECOND_FETCHED_AT) },
      ])
    })

    it("投稿日時だけが変更された記事は、保存した検索用のタイトルを維持する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      await db.update(articles).set({ searchTitle: "古い値" })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({
        qiita: [{ ...QIITA_ENTRY, published: "2026-12-03T00:00:00.000Z" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          publishedAt: new Date("2026-12-03T00:00:00.000Z"),
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    it("タイトルが変更された記事は、保存した検索用のタイトルが古くても再計算する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      await db.update(articles).set({ searchTitle: "古い値" })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ qiita: [{ ...QIITA_ENTRY, title: "Ｖｕｅ 入門" }] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        {
          ...firstRow,
          title: "Ｖｕｅ 入門",
          searchTitle: "vue 入門",
          updatedAt: new Date(SECOND_FETCHED_AT),
        },
      ])
    })

    it("投稿日時の差が 1 秒未満で、保存する秒が同じ記事は、更新しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({
        qiita: [{ ...QIITA_ENTRY, published: "2026-12-01T00:00:00.999Z" }],
      })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([firstRow])
    })

    it("新しい記事は追加し、変更された記事は更新し、変更のない記事は維持する", async () => {
      // Arrange
      const unchangedEntry = { ...QIITA_ENTRY, title: "変更のない記事" }
      const changedEntry = {
        ...QIITA_ENTRY,
        url: buildNumberedUrl({ number: 2 }),
        title: "変更前の記事",
      }
      stubFeeds({ qiita: [unchangedEntry, changedEntry] })
      await importArticles({ db })
      const [unchangedRow, changedRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({
        qiita: [
          {
            ...QIITA_ENTRY,
            url: buildNumberedUrl({ number: 3 }),
            title: "新しい記事",
          },
          { ...changedEntry, title: "変更後の記事" },
          unchangedEntry,
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const secondFetchedAt = new Date(SECOND_FETCHED_AT)
      expect(await listSavedArticles({ db })).toEqual([
        unchangedRow,
        {
          ...changedRow,
          title: "変更後の記事",
          searchTitle: "変更後の記事",
          updatedAt: secondFetchedAt,
        },
        {
          ...unchangedRow,
          id: expect.any(Number),
          url: buildNumberedUrl({ number: 3 }),
          title: "新しい記事",
          searchTitle: "新しい記事",
          createdAt: secondFetchedAt,
          updatedAt: secondFetchedAt,
          checkedAt: secondFetchedAt,
        },
      ])
    })

    it("保存のトランザクションを開始する直前に他の処理が変更した記事も、フィードの値に更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      const transaction = db.transaction.bind(db)
      vi.spyOn(db, "transaction").mockImplementationOnce(
        async (...args: Parameters<Db["transaction"]>) => {
          await db.update(articles).set({ title: "他の処理の値" })
          return await transaction(...args)
        },
      )

      // Act
      await importArticles({ db })

      // Assert
      expect((await db.select().from(articles))[0]!.title).toBe(
        QIITA_ENTRY.title,
      )
    })

    it("変更のない記事も、保存した件数に含めて出力する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      vi.mocked(console.log).mockClear()

      // Act
      await importArticles({ db })

      // Assert
      expect(console.log).toHaveBeenCalledWith("qiita: 1 件を保存しました")
    })

    it("変更のない記事を再度取得しても id を維持し、その後に追加した記事の id はより大きくなる", async () => {
      // Arrange: 投稿日時が同じ記事は、id の大きい順に一覧に表示される
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      const [firstRow] = await listSavedArticles({ db })
      await importArticles({ db })
      stubFeeds({
        qiita: [
          { ...QIITA_ENTRY, url: buildNumberedUrl({ number: 2 }) },
          QIITA_ENTRY,
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const [oldRow, newRow] = await listSavedArticles({ db })
      expect(oldRow).toEqual(firstRow)
      expect(newRow?.url).toBe(buildNumberedUrl({ number: 2 }))
      expect(newRow!.id).toBeGreaterThan(firstRow!.id)
    })

    it("他の取得先から保存したリンク切れの記事の著者が変更されたら、取得先とリンク切れの判定を維持して更新する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      await db.update(articles).set({ isLinkBroken: true })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ zenn: [{ ...QIITA_ENTRY, authors: ["bob"] }] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([
        { ...firstRow, author: "bob", updatedAt: new Date(SECOND_FETCHED_AT) },
      ])
    })

    it("他の取得先から保存した記事でも、内容が変化しなければ更新しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      const [firstRow] = await listSavedArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ zenn: [QIITA_ENTRY] })

      // Act
      await importArticles({ db })

      // Assert
      expect(await listSavedArticles({ db })).toEqual([firstRow])
    })

    test.prop(
      {
        saved: fc.record({
          title: feedText,
          author: fc.option(feedText),
          published: fc.option(feedDate),
        }),
        fetched: fc.record({
          title: feedText,
          author: fc.option(feedText),
          published: fc.option(feedDate),
        }),
      },
      { numRuns: 50 },
    )(
      "フィードにある項目は新しい値を、ない項目は以前の値を保存し、同じフィードを再度取得しても変化しない",
      async ({ saved, fetched }) => {
        // Arrange
        const buildEntry = ({
          title,
          author,
          published,
        }: typeof fetched): Entry => ({
          url: QIITA_ENTRY.url,
          title,
          authors: author === null ? [] : [author],
          published: published ?? undefined,
        })
        stubFeeds({ qiita: [buildEntry(saved)] })
        await importArticles({ db })
        stubFeeds({ qiita: [buildEntry(fetched)] })

        // Act
        vi.setSystemTime(new Date(SECOND_FETCHED_AT))
        await importArticles({ db })
        const secondRows = await listSavedArticles({ db })
        vi.setSystemTime(new Date("2026-12-14T00:00:00.000Z"))
        await importArticles({ db })

        // Assert: DB には秒単位で保存される
        const published = fetched.published ?? saved.published
        expect(secondRows).toEqual([
          expect.objectContaining({
            title: fetched.title,
            author: fetched.author ?? saved.author,
            publishedAt:
              published && new Date(published.replace(/\.\d+Z$/, ".000Z")),
          }),
        ])
        expect(await listSavedArticles({ db })).toEqual(secondRows)
      },
      30_000,
    )
  })

  describe("URL の重複", () => {
    it("重複した記事は、最初に出現した位置の順で追加する", async () => {
      // Arrange
      const firstUrl = buildNumberedUrl({ number: 1 })
      const secondUrl = buildNumberedUrl({ number: 2 })
      stubFeeds({
        qiita: [
          { url: firstUrl, title: "A" },
          { url: secondUrl, title: "B" },
          { url: firstUrl, title: "A の後の記事" },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const savedRows = await db.select().from(articles).orderBy(articles.id)
      expect(savedRows.map(({ title }) => title)).toEqual(["A の後の記事", "B"])
    })

    test.prop(
      {
        entries: fc.array(
          fc.record({
            // 重複が多く発生するよう、番号の種類を少なくする
            number: fc.integer({ min: 1, max: 4 }),
            title: fc.integer({ min: 1, max: 99 }).map((id) => `記事 ${id}`),
          }),
          { minLength: 1 },
        ),
      },
      { numRuns: 30 },
    )(
      "どのように重複しても、URL ごとに最後の記事を、最初に出現した順で 1 件ずつ保存する",
      async ({ entries }) => {
        // Arrange
        stubFeeds({
          qiita: entries.map(({ number, title }) => ({
            url: buildNumberedUrl({ number }),
            title,
          })),
        })

        // Act
        await importArticles({ db })

        // Assert
        const savedRows = await db.select().from(articles).orderBy(articles.id)
        expect(savedRows.map(({ url, title }) => ({ url, title }))).toEqual(
          [...new Set(entries.map(({ number }) => number))].map((number) => ({
            url: buildNumberedUrl({ number }),
            title: entries.findLast((entry) => entry.number === number)!.title,
          })),
        )
      },
      30_000,
    )

    it("同じフィードの中で utm_* を除去すると同じ URL になる記事は、後に出現した方を 1 件だけ保存する", async () => {
      // Arrange
      stubFeeds({
        qiita: [
          { url: `${QIITA_ENTRY.url}?utm_source=a`, title: "前の記事" },
          { url: `${QIITA_ENTRY.url}?utm_source=b`, title: "後の記事" },
        ],
      })

      // Act
      await importArticles({ db })

      // Assert
      const savedRows = await listSavedArticles({ db })
      expect(savedRows.map((article) => article.title)).toEqual(["後の記事"])
      // URL の一意制約と UPSERT だけでも行は 1 件になるため、保存した件数として報告した数も確認する
      expect(console.log).toHaveBeenCalledWith("qiita: 1 件を保存しました")
    })

    it("取得先をまたいで URL が重複したら、取得先は先に保存したものを維持し、内容を更新する", async () => {
      // Arrange
      // 取得先の順番は確定していないため、1 回目は Qiita だけ、2 回目は Zenn だけにその URL を追加する
      stubFeeds({
        qiita: [{ url: QIITA_ENTRY.url, title: "Qiita のタイトル" }],
      })
      await importArticles({ db })
      vi.setSystemTime(new Date(SECOND_FETCHED_AT))
      stubFeeds({ zenn: [{ url: QIITA_ENTRY.url, title: "Zenn のタイトル" }] })

      // Act
      await importArticles({ db })

      // Assert
      const sourceIds = await listSourceIdsBySlug({ db })
      const savedRows = await listSavedArticles({ db })
      expect(savedRows).toHaveLength(1)
      expect(savedRows[0]?.sourceId).toBe(sourceIds.qiita)
      expect(savedRows[0]?.title).toBe("Zenn のタイトル")
    })
  })

  describe("取得の失敗", () => {
    // 取得先の順番は確定していないため、先に処理された取得先が失敗しても処理を継続することを、失敗させる取得先を変更した 2 ケースで確認する
    it("Qiita の取得で失敗しても Zenn の記事は保存し、最後に qiita をエラーで通知する", async () => {
      // Arrange
      const requests = stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [ZENN_ENTRY],
        failingSlug: "qiita",
      })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(buildFailureMessage({ slugs: ["qiita"] })),
      )
      expect(requests.map((request) => request.url).toSorted()).toEqual([
        QIITA_FEED_URL,
        ZENN_FEED_URL,
      ])
      expect(await listSavedUrls({ db })).toEqual(SAVED_URLS.zenn)
    })

    it("Zenn の取得で失敗しても Qiita の記事は保存し、最後に zenn をエラーで通知する", async () => {
      // Arrange
      const requests = stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [ZENN_ENTRY],
        failingSlug: "zenn",
      })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(new Error(buildFailureMessage({ slugs: ["zenn"] })))
      expect(requests.map((request) => request.url).toSorted()).toEqual([
        QIITA_FEED_URL,
        ZENN_FEED_URL,
      ])
      expect(await listSavedUrls({ db })).toEqual(SAVED_URLS.qiita)
    })

    it("最初の取得先で fetch 自体が失敗しても、次の取得先は保存し、最後に最初の取得先をエラーで通知する", async () => {
      // Arrange
      const requests = stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [ZENN_ENTRY],
        firstFailure: "network-error",
      })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(
          buildFailureMessage({
            slugs: [getRequestedSlug({ requests, index: 0 })],
          }),
        ),
      )
      expect(requests).toHaveLength(2)
      expect(await listSavedUrls({ db })).toEqual(
        SAVED_URLS[getRequestedSlug({ requests, index: 1 })],
      )
    })

    it("最初の取得先のフィードが破損していても、次の取得先は保存し、最後に最初の取得先をエラーで通知する", async () => {
      // Arrange
      const requests = stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [ZENN_ENTRY],
        firstFailure: { body: "not XML" },
      })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(
          buildFailureMessage({
            slugs: [getRequestedSlug({ requests, index: 0 })],
          }),
        ),
      )
      expect(requests).toHaveLength(2)
      expect(await listSavedUrls({ db })).toEqual(
        SAVED_URLS[getRequestedSlug({ requests, index: 1 })],
      )
    })

    it("最初の取得先の記事がすべて除外されたら、次の取得先は保存し、最後に最初の取得先をエラーで通知する", async () => {
      // Arrange
      const requests = stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [ZENN_ENTRY],
        firstFailure: {
          body: buildAtomFeed({
            entries: [{ title: "URL なし 1" }, { title: "URL なし 2" }],
          }),
        },
      })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(
          buildFailureMessage({
            slugs: [getRequestedSlug({ requests, index: 0 })],
          }),
        ),
      )
      const slug = getRequestedSlug({ requests, index: 0 })
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        [`${slug}: 2 件を除外しました（URL がない: 2 件）`],
      ])
      // 見出しとエラーの間で改行されるよう、別々に出力されることも確認する
      expect(vi.mocked(console.error).mock.calls).toEqual([
        [`${slug}: 取得に失敗しました`],
        [
          expect.objectContaining({
            message: "フィードの項目がすべて除外されました",
          }),
        ],
      ])
      expect(requests).toHaveLength(2)
      expect(await listSavedUrls({ db })).toEqual(
        SAVED_URLS[getRequestedSlug({ requests, index: 1 })],
      )
    })

    it("HTTP 500 が返されたら、見出しに続けてステータスコードを出力する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY], failingSlug: "qiita" })

      // Act
      await importArticles({ db }).catch(() => {})

      // Assert
      expect(vi.mocked(console.error).mock.calls).toEqual([
        ["qiita: 取得に失敗しました"],
        [new Error("HTTP 500")],
      ])
    })

    it("通信に失敗したら、見出しに続けて発生したエラーをそのまま出力する", async () => {
      // Arrange
      const networkError = new TypeError("fetch failed")
      vi.stubGlobal("fetch", async () => {
        throw networkError
      })

      // Act
      await importArticles({ db }).catch(() => {})

      // Assert
      const errorCalls = vi.mocked(console.error).mock.calls
      expect(errorCalls).toEqual([
        ["qiita: 取得に失敗しました"],
        [networkError],
        ["zenn: 取得に失敗しました"],
        [networkError],
      ])
      // toEqual では、内容が同じ別のエラーも一致するため、同じオブジェクトであることも確認する
      expect(errorCalls[1]?.[0]).toBe(networkError)
      expect(errorCalls[3]?.[0]).toBe(networkError)
    })

    it("保存済みの記事の更新に失敗したら、同じフィードの新しい記事も追加しない", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY] })
      await importArticles({ db })
      const savedRows = await listSavedArticles({ db })
      stubFeeds({
        qiita: [
          { url: buildNumberedUrl({ number: 2 }), title: "新しい記事" },
          { ...QIITA_ENTRY, title: "変更後の記事" },
        ],
      })
      // トランザクションの使用漏れを検知できるよう、先に追加した記事を取り消さない RAISE(FAIL) を使用する
      await db.run(sql`
        create trigger fail_update before update on articles
        begin
          select raise(fail, '更新の失敗');
        end
      `)

      // Act
      const act = async () => await importArticles({ db })

      // Assert
      await expect(act).rejects.toThrow(
        buildFailureMessage({ slugs: ["qiita"] }),
      )
      expect(await listSavedArticles({ db })).toEqual(savedRows)
    })

    it("フィードに記事がない取得先は、0 件の成功とする", async () => {
      // Arrange
      stubFeeds({ qiita: [], zenn: [] })

      // Act
      await importArticles({ db })

      // Assert
      expect(vi.mocked(console.log).mock.calls.toSorted()).toEqual([
        ["qiita: 0 件を保存しました"],
        ["zenn: 0 件を保存しました"],
      ])
      expect(console.error).not.toHaveBeenCalled()
    })

    it("DB への保存に失敗しても、除外した件数を出力する", async () => {
      // Arrange
      stubFeeds({ qiita: [QIITA_ENTRY, { title: "URL なし" }] })
      await db.run(sql`drop table articles`)

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(buildFailureMessage({ slugs: ["qiita"] })),
      )
      expect(vi.mocked(console.warn).mock.calls).toEqual([
        ["qiita: 1 件を除外しました（URL がない: 1 件）"],
      ])
    })

    it("最初の取得先の保存が途中で失敗したら、その取得先の記事は 1 件も保存せず、次の取得先は保存し、最後に最初の取得先をエラーで通知する", async () => {
      // Arrange
      const requests = stubFeeds({
        qiita: [QIITA_ENTRY],
        zenn: [ZENN_ENTRY],
        firstFailure: {
          body: buildAtomFeed({
            entries: [
              { url: "https://example.com/items/1", title: "保存できる記事" },
              { url: "https://example.com/items/2", title: "保存できない記事" },
            ],
          }),
        },
      })
      // RAISE(ABORT) では、トランザクションを使用しなくても 1 件目が取り消される。
      // トランザクションの使用漏れを検知できるよう、1 件目を取り消さない RAISE(FAIL) を使用する
      await db.run(sql`
        create trigger fail_second_article before insert on articles
        when new.url = 'https://example.com/items/2'
        begin
          select raise(fail, '保存の失敗');
        end
      `)

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(
          buildFailureMessage({
            slugs: [getRequestedSlug({ requests, index: 0 })],
          }),
        ),
      )
      expect(requests).toHaveLength(2)
      expect(await listSavedUrls({ db })).toEqual(
        SAVED_URLS[getRequestedSlug({ requests, index: 1 })],
      )
    })

    it("最初の取得先がタイムアウトしても、次の取得先は保存し、最後に最初の取得先をエラーで通知する", async () => {
      // Arrange
      // 実際に 30 秒待機しないよう、最初の呼び出しの分だけ中断済みの信号を返却する
      const timeoutSignals: AbortSignal[] = []
      const timeoutSpy = vi
        .spyOn(AbortSignal, "timeout")
        .mockImplementation(() => {
          const controller = new AbortController()
          if (timeoutSignals.length === 0) {
            controller.abort(new DOMException("タイムアウト", "TimeoutError"))
          }
          timeoutSignals.push(controller.signal)
          return controller.signal
        })
      // 失敗は中断済みの信号を受信したことだけで発生させるため、firstFailure は使用しない
      const requests = stubFeeds({ qiita: [QIITA_ENTRY], zenn: [ZENN_ENTRY] })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(
          buildFailureMessage({
            slugs: [getRequestedSlug({ requests, index: 0 })],
          }),
        ),
      )
      expect(timeoutSpy.mock.calls).toEqual([[30_000], [30_000]])
      expect(requests).toHaveLength(2)
      expect(requests[0]?.signal).toBe(timeoutSignals[0])
      expect(requests[1]?.signal).toBe(timeoutSignals[1])
      expect(await listSavedUrls({ db })).toEqual(
        SAVED_URLS[getRequestedSlug({ requests, index: 1 })],
      )
    })

    it("両方の取得先が失敗したら、最後のエラーに両方の取得先を処理した順に列挙する", async () => {
      // Arrange
      // 現在は取得先が Qiita、Zenn の順に処理され、名前順と同一になる。
      // 名前順に並び替える誤りを検知できるよう、Qiita を再登録して末尾に移動し、名前順と異なる順で処理されるようにする
      const [qiitaSource] = await db
        .delete(sources)
        .where(eq(sources.slug, "qiita"))
        .returning()
      if (!qiitaSource) {
        throw new Error("マイグレーションで Qiita の取得先が入っていません")
      }
      const { id: _id, ...qiitaWithoutId } = qiitaSource
      await db.insert(sources).values(qiitaWithoutId)
      const requests = stubFetch({
        feeds: {
          [QIITA_FEED_URL]: {
            body: buildAtomFeed({ entries: [QIITA_ENTRY] }),
            status: 500,
          },
          [ZENN_FEED_URL]: {
            body: buildRssFeed({ entries: [ZENN_ENTRY] }),
            status: 500,
          },
        },
      })

      // Act
      const error = await importArticles({ db }).catch(
        (error: unknown) => error,
      )

      // Assert
      expect(error).toEqual(
        new Error(
          buildFailureMessage({
            slugs: [
              getRequestedSlug({ requests, index: 0 }),
              getRequestedSlug({ requests, index: 1 }),
            ],
          }),
        ),
      )
      // 名前順と異なる順で処理されたことを確認しておかないと、名前順に並び替える誤りがあっても上記の確認を通過してしまう
      expect(requests.map((request) => request.url)).toEqual([
        ZENN_FEED_URL,
        QIITA_FEED_URL,
      ])
      expect(await listSavedUrls({ db })).toEqual([])
    })
  })
})
