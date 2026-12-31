import { parseFeed } from "@rowanmanning/feed-parser"
import { sql } from "drizzle-orm"
import type { Db } from "../database/client.ts"
import { articles } from "../database/schema/articles.ts"
import { sources } from "../database/schema/sources.ts"
import { normalizeSearchText } from "./normalize-search-text.ts"

type Source = typeof sources.$inferSelect
type ArticleInsert = typeof articles.$inferInsert
// Feed 型はパッケージの入口から export されていないため、parseFeed の戻り値から取得する
type Feed = ReturnType<typeof parseFeed>

// フィードが応答しない場合に、GitHub Actions のジョブを停止させたままにしないため
const FETCH_TIMEOUT_MS = 30_000

/** クエリの1項目（`key=value`）のキーをデコードし、utm_ で始まる計測用のパラメーターかを判定する。 */
const isTrackingParam = ({ param }: { param: string }) => {
  // %75tm_source のようにエンコードされたキーも漏れなく検出するよう、デコード後に判定する
  const key = param.replace(/=.*/, "").replaceAll("+", " ")
  try {
    return decodeURIComponent(key).startsWith("utm_")
  } catch {
    // 不正な % を含むキーはデコードできないため、そのままの文字列で判定する
    return key.startsWith("utm_")
  }
}

/** URL のクエリから utm_* のパラメーターを除外した文字列を返す。 */
const removeTrackingParams = ({ url }: { url: URL }) => {
  // search に代入すると末尾の「?」も除去され、保存する URL が変化するため、クエリがない場合は代入せずに返す
  if (url.search === "") {
    return url.toString()
  }
  // URLSearchParams で削除すると残りのクエリの表記も変更され、utm_* の有無によって同一の記事が別の URL になるため、文字列のまま除外する
  const params = url.search
    .slice(1)
    .split("&")
    .filter((param) => !isTrackingParam({ param }))
  const cleanedUrl = new URL(url)
  cleanedUrl.search = params.length > 0 ? `?${params.join("&")}` : ""
  return cleanedUrl.toString()
}

/**
 * フィードを取得し、パース結果とリダイレクト後の URL を返す。
 * 取得またはパースに失敗した場合は例外を送出する。
 */
const fetchFeed = async ({ source }: { source: Source }) => {
  const response = await fetch(source.feedUrl, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  // パーサーが解決できない相対 URL の基準に使用するため、リダイレクト後の URL も返す
  return { feed: parseFeed(await response.text()), baseUrl: response.url }
}

/**
 * フィードの 1 項目を articles の行に変換する。
 * 不備のある項目では、行の代わりに除外の理由を返す。
 */
const buildArticleRow = ({
  source,
  item,
  baseUrl,
  fetchedAt,
}: {
  source: Source
  item: Feed["items"][number]
  baseUrl: string
  fetchedAt: Date
}): { row: ArticleInsert } | { exclusionReason: string } => {
  if (!item.url) {
    return { exclusionReason: "URL がない" }
  }
  const title = item.title?.trim()
  if (!title) {
    return { exclusionReason: "タイトルがない" }
  }
  // パーサーが相対 URL を返した場合は、レスポンスの URL を基準に解決する
  const url = URL.parse(item.url, baseUrl)
  if (!url) {
    return { exclusionReason: "URL の形式が正しくない" }
  }
  // 一覧のリンク先に使用するため、クリックするとスクリプトが実行される javascript: などの URL は保存しない
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { exclusionReason: "URL が http://・https:// で始まらない" }
  }
  return {
    row: {
      sourceId: source.id,
      url: removeTrackingParams({ url }),
      title,
      searchTitle: normalizeSearchText({ text: title }),
      author: item.authors[0]?.name ?? null,
      publishedAt: item.published,
      createdAt: fetchedAt,
      updatedAt: fetchedAt,
      lastFetchedAt: fetchedAt,
    },
  }
}

/**
 * フィードの項目を articles の行に変換し、除外した項目の理由と併せて返す。
 * utm_* の除去後の URL が同一の項目は、後の項目を採用して 1 行に集約する。
 */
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
  // utm_* を除外すると同一の URL になる項目があっても、1 回の INSERT で同一の行を 2 回更新しないよう URL で重複を排除する
  const rows = new Map<string, ArticleInsert>()
  const exclusionReasons: string[] = []
  for (const item of feed.items) {
    const result = buildArticleRow({ source, item, baseUrl, fetchedAt })
    if ("row" in result) {
      rows.set(result.row.url, result.row)
    } else {
      exclusionReasons.push(result.exclusionReason)
    }
  }
  return { rows: [...rows.values()], exclusionReasons }
}

/**
 * 除外した項目の件数を、理由別の内訳を付けてログに出力する。
 * 除外した項目がない場合は出力しない。
 */
const logExclusions = ({
  source,
  exclusionReasons,
}: {
  source: Source
  exclusionReasons: string[]
}) => {
  if (exclusionReasons.length === 0) {
    return
  }
  const details = [...Map.groupBy(exclusionReasons, (reason) => reason)]
    .map(([reason, group]) => `${reason}: ${group.length} 件`)
    .join("、")
  console.warn(
    `${source.slug}: ${exclusionReasons.length} 件を除外しました（${details}）`,
  )
}

/** 記事の行を URL をキーに追加または更新する。 */
const saveArticles = async ({
  db,
  rows,
}: {
  db: Db
  rows: ArticleInsert[]
}) => {
  // 空の配列では INSERT 文を作成できないため、DB を操作せずに終了する
  if (rows.length === 0) {
    return
  }

  await db.transaction(async (tx) => {
    // excluded.<列名> は SQL に直接記述するため、DB 側の snake_case の列名を使用する
    await tx
      .insert(articles)
      .values(rows)
      .onConflictDoUpdate({
        target: articles.url,
        set: {
          title: sql`excluded.title`,
          searchTitle: sql`excluded.search_title`,
          // フィードから著者や投稿日時が欠落しても、以前に取得した値を保持する
          author: sql`coalesce(excluded.author, ${articles.author})`,
          publishedAt: sql`coalesce(excluded.published_at, ${articles.publishedAt})`,
          lastFetchedAt: sql`excluded.last_fetched_at`,
          // last_fetched_at は毎回進める必要があるため、setWhere で更新全体を抑止せず、updated_at のみを条件で切り替える
          updatedAt: sql`case
            when excluded.title is not ${articles.title}
              or (excluded.author is not null and excluded.author is not ${articles.author})
              or (excluded.published_at is not null and excluded.published_at is not ${articles.publishedAt})
            then excluded.last_fetched_at
            else ${articles.updatedAt}
          end`,
        },
      })
  })
}

/**
 * 1 つの取得先のフィードを取得し、記事を DB に保存する。
 * フィードの項目がすべて除外された場合は例外を送出する。
 */
const importSource = async ({
  db,
  source,
  fetchedAt,
}: {
  db: Db
  source: Source
  fetchedAt: Date
}) => {
  const { feed, baseUrl } = await fetchFeed({ source })
  const { rows, exclusionReasons } = buildArticleRows({
    source,
    feed,
    baseUrl,
    fetchedAt,
  })
  // 保存に失敗しても除外した件数を確認できるよう、保存より前に出力する
  logExclusions({ source, exclusionReasons })
  // 全項目の除外はフィードの形式の変更などが疑われるため、0 件の成功とせずに失敗として通知する
  if (feed.items.length > 0 && rows.length === 0) {
    throw new Error("フィードの項目がすべて除外されました")
  }
  await saveArticles({ db, rows })
  console.log(`${source.slug}: ${rows.length} 件を保存しました`)
}

/**
 * すべての取得先のフィードを取得し、記事を DB に保存する。
 * 失敗した取得先があっても残りの処理を継続し、最後に例外を送出する。
 *
 * GitHub Actions からも実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const importArticles = async ({ db }: { db: Db }) => {
  // 同じ回に取得した記事を last_fetched_at で判別できるよう、1 回の取得では全記事に同一の日時を設定する
  const fetchedAt = new Date()
  const failedSourceSlugs: string[] = []

  for (const source of await db.select().from(sources)) {
    // 1 つの取得先で失敗しても、他の取得先の処理は継続する
    try {
      await importSource({ db, source, fetchedAt })
    } catch (error) {
      // 1 回にまとめるとエラーが見出しと同じ行に続くため、2 回に分けて改行する
      console.error(`${source.slug}: 取得に失敗しました`)
      console.error(error)
      failedSourceSlugs.push(source.slug)
    }
  }

  if (failedSourceSlugs.length > 0) {
    throw new Error(
      `取得に失敗した取得先があります: ${failedSourceSlugs.join(", ")}`,
    )
  }
}
