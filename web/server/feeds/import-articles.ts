import { parseFeed } from "@rowanmanning/feed-parser"
import { sql } from "drizzle-orm"
import type { LibSQLDatabase } from "drizzle-orm/libsql"
import { articles } from "../database/schema/articles.ts"
import { sources } from "../database/schema/sources.ts"

type Source = typeof sources.$inferSelect
type ArticleInsert = typeof articles.$inferInsert
// Feed 型はパッケージの入口から export されていないため、parseFeed の戻り値から取る
type Feed = ReturnType<typeof parseFeed>

// フィードが応答しないときに、GitHub Actions のジョブを止めたままにしないため
const FETCH_TIMEOUT_MS = 30_000

/** クエリの1項目（`key=value`）のキーをデコードし、utm_ で始まる計測用のパラメーターかを判定する。 */
const isTrackingParam = ({ param }: { param: string }) => {
  // %75tm_source のようにエンコードされたキーも見落とさないよう、デコードしてから判定する
  const key = (param.split("=")[0] ?? "").replaceAll("+", " ")
  try {
    return decodeURIComponent(key).startsWith("utm_")
  } catch {
    // 不正な % を含むキーはデコードできないので、そのままの文字列で判定する
    return key.startsWith("utm_")
  }
}

/** URL のクエリから utm_* のパラメーターを除いた文字列を返す。クエリがある場合は、引数の URL オブジェクトの search に除去後の値を代入する。 */
const removeTrackingParams = ({ url }: { url: URL }) => {
  if (url.search === "") {
    return url.toString()
  }
  // URLSearchParams で消すと残りのクエリの表記も書き直され、utm_* の有無で同じ記事が別の URL になるため、文字列のまま除く
  const params = url.search
    .slice(1)
    .split("&")
    .filter((param) => !isTrackingParam({ param }))
  url.search = params.length > 0 ? `?${params.join("&")}` : ""
  return url.toString()
}

/** フィードを取得し、パース結果とリダイレクト後の URL を返す。HTTP のエラーとタイムアウトでは例外を投げる。 */
const fetchFeed = async ({ source }: { source: Source }) => {
  const response = await fetch(source.feedUrl, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  // 項目の相対 URL はリダイレクト後の URL を基準に解決するため、パース結果と一緒に返す
  return { feed: parseFeed(await response.text()), baseUrl: response.url }
}

/** フィードの項目を articles の行に変換する。URL かタイトルのない項目は除き、utm_* を除いた URL が同じ項目は1行にまとめる。 */
const buildArticleRows = ({
  source,
  feed,
  baseUrl,
  fetchedAt,
}: {
  source: Source
  feed: Feed
  baseUrl: string
  fetchedAt: Date
}) => {
  // utm_* を外すと同じ URL になる項目があっても、1 回の INSERT で同じ行を 2 回更新しないよう URL で重複を除く
  const rows = new Map<string, ArticleInsert>()
  for (const item of feed.items) {
    const title = item.title?.trim()
    if (!item.url || !title) {
      continue
    }
    // パーサーが相対 URL を返した場合は、レスポンスの URL を基準に解決する
    const url = removeTrackingParams({ url: new URL(item.url, baseUrl) })
    rows.set(url, {
      sourceId: source.id,
      url,
      title,
      author: item.authors[0]?.name ?? null,
      publishedAt: item.published,
      createdAt: fetchedAt,
      updatedAt: fetchedAt,
      lastFetchedAt: fetchedAt,
    })
  }
  return [...rows.values()]
}

/** 記事の行を URL をキーに追加または更新し、受け取った行数を返す。 */
const saveArticles = async ({
  db,
  rows,
}: {
  db: LibSQLDatabase
  rows: ArticleInsert[]
}) => {
  // 空の配列では INSERT 文を作れないため、DB に触らずに終える
  if (rows.length === 0) {
    return 0
  }

  // excluded.<列名> は SQL で直接書くため、DB 側の snake_case の列名を使う
  await db
    .insert(articles)
    .values(rows)
    .onConflictDoUpdate({
      target: articles.url,
      set: {
        title: sql`excluded.title`,
        // フィードで著者や投稿日時が消えても、前に取れた値を残す
        author: sql`coalesce(excluded.author, ${articles.author})`,
        publishedAt: sql`coalesce(excluded.published_at, ${articles.publishedAt})`,
        lastFetchedAt: sql`excluded.last_fetched_at`,
        // last_fetched_at は毎回進めたいので、setWhere で更新ごと止めずに updated_at だけを条件で切り替える
        updatedAt: sql`case
          when excluded.title is not ${articles.title}
            or (excluded.author is not null and excluded.author is not ${articles.author})
            or (excluded.published_at is not null and excluded.published_at is not ${articles.publishedAt})
          then excluded.last_fetched_at
          else ${articles.updatedAt}
        end`,
      },
    })

  return rows.length
}

/**
 * すべての取得先のフィードを取得し、記事を DB に保存する。失敗した取得先があっても残りを続け、最後に例外を投げる。
 *
 * GitHub Actions からも実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const importArticles = async ({ db }: { db: LibSQLDatabase }) => {
  // 今の人気記事は取得先ごとの最新の last_fetched_at で見分けるため、1 回の取得では全記事に同じ日時を入れる
  // 列は秒単位で保存されるので、比較がずれないよう先に秒に切り捨てる
  const fetchedAt = new Date(Math.floor(Date.now() / 1000) * 1000)
  const failedSources: string[] = []

  for (const source of await db.select().from(sources)) {
    // 1 つの取得先で失敗しても、ほかの取得先は続ける
    try {
      const { feed, baseUrl } = await fetchFeed({ source })
      const rows = buildArticleRows({ source, feed, baseUrl, fetchedAt })
      const count = await saveArticles({ db, rows })
      console.log(`${source.slug}: ${count} 件を保存しました`)
    } catch (error) {
      console.error(`${source.slug}: 取得に失敗しました`, error)
      failedSources.push(source.slug)
    }
  }

  if (failedSources.length > 0) {
    throw new Error(
      `取得に失敗した取得先があります: ${failedSources.join(", ")}`,
    )
  }
}
