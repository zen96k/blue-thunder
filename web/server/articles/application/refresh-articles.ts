import { asc, eq, sql } from "drizzle-orm"
import type { Db } from "../../database/client.ts"
import { articles } from "../../database/schema/articles.ts"
import { sources } from "../../database/schema/sources.ts"
import { normalizeSearchText } from "../domain/search-text.ts"
import {
  parseArticlePage,
  type ArticlePage,
} from "../infrastructure/parse-article-page.ts"

type Source = typeof sources.$inferSelect
type Article = typeof articles.$inferSelect
type CheckResult =
  | { outcome: "found"; page: ArticlePage }
  | { outcome: "broken" }
  | { outcome: "rateLimited" }
  | { outcome: "failed"; reason: unknown }
type Check = { article: Article; result: CheckResult; checkedAt: Date }

// 取得先に負荷をかけず、通常の応答時間であれば GitHub Actions のジョブの制限時間に収まる件数とする
const MAX_ARTICLE_COUNT = 1_000
const CHECK_INTERVAL_MS = 1_000
const FETCH_TIMEOUT_MS = 10_000
const MAX_REDIRECT_COUNT = 5
const MAX_CONSECUTIVE_FAILURE_COUNT = 5
const REDIRECT_STATUSES = [301, 302, 303, 307, 308]

/**
 * 記事のページを取得し、転送後のステータスコードと本文を返す。
 * 次の場合は例外を送出する。
 * - 通信に失敗した場合と、転送と本文の受信を含めて FETCH_TIMEOUT_MS 以内に完了しない場合
 * - URL または転送先が allowedOrigin と異なる場合
 * - 転送が MAX_REDIRECT_COUNT 回を超えた場合
 */
const fetchArticlePage = async ({
  url,
  allowedOrigin,
}: {
  url: string
  allowedOrigin: string
}) => {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  let requestUrl = URL.parse(url)
  for (
    let redirectCount = 0;
    redirectCount <= MAX_REDIRECT_COUNT;
    redirectCount += 1
  ) {
    if (requestUrl?.origin !== allowedOrigin) {
      throw new Error("取得先と異なるサイトの URL です")
    }
    // 自動の転送では別のサイトにもアクセスするため、転送先を検査してから手動で転送する
    const response = await fetch(requestUrl, { redirect: "manual", signal })
    // 本文を受信しないと接続が解放されないため、本文を使用しない応答でも受信する
    const body = await response.text()
    const location = response.headers.get("location")
    if (!REDIRECT_STATUSES.includes(response.status) || location === null) {
      return { status: response.status, body }
    }
    requestUrl = URL.parse(location, requestUrl)
  }
  throw new Error(`転送が ${MAX_REDIRECT_COUNT} 回を超えました`)
}

/** 記事のページにアクセスし、応答に応じた結果を返す。 */
const checkArticle = async ({
  source,
  article,
}: {
  source: Source
  article: Article
}): Promise<CheckResult> => {
  let response
  try {
    response = await fetchArticlePage({
      url: article.url,
      allowedOrigin: new URL(source.feedUrl).origin,
    })
  } catch (error) {
    return { outcome: "failed", reason: error }
  }
  switch (response.status) {
    case 200:
      return {
        outcome: "found",
        page: parseArticlePage({
          sourceSlug: source.slug,
          html: response.body,
        }),
      }
    case 404:
    case 410:
      return { outcome: "broken" }
    case 429:
      return { outcome: "rateLimited" }
    default:
      return { outcome: "failed", reason: `HTTP ${response.status}` }
  }
}

const hasMissingValue = ({ page }: { page: ArticlePage }) =>
  Object.values(page).includes(null)

/**
 * 1 つの取得先の記事を、確認していない期間が長い順に確認する。
 * アクセスの回数の超過または連続した失敗により確認を中止した場合は、それまでの結果と中止の理由を返す。
 */
const checkArticles = async ({ db, source }: { db: Db; source: Source }) => {
  const targetArticles = await db
    .select()
    .from(articles)
    .where(eq(articles.sourceId, source.id))
    .orderBy(asc(articles.checkedAt), asc(articles.id))
    .limit(MAX_ARTICLE_COUNT)

  const checks: Check[] = []
  let consecutiveFailureCount = 0
  for (const article of targetArticles) {
    const checkedAt = new Date()
    const result = await checkArticle({ source, article })
    checks.push({ article, result, checkedAt })

    if (result.outcome === "rateLimited") {
      return { checks, abortReason: "アクセスの回数の上限を超えました" }
    }
    if (result.outcome === "failed") {
      console.warn(
        `${source.slug}: 確認に失敗しました（${result.reason}）: ${article.url}`,
      )
      consecutiveFailureCount += 1
      if (consecutiveFailureCount === MAX_CONSECUTIVE_FAILURE_COUNT) {
        return {
          checks,
          abortReason: `${MAX_CONSECUTIVE_FAILURE_COUNT} 件連続で確認に失敗しました`,
        }
      }
    } else {
      consecutiveFailureCount = 0
    }
    if (result.outcome === "found" && hasMissingValue({ page: result.page })) {
      console.warn(
        `${source.slug}: ページから取得できない項目があります: ${article.url}`,
      )
    }

    await new Promise((resolve) => setTimeout(resolve, CHECK_INTERVAL_MS))
  }
  return { checks, abortReason: null }
}

/** 日時を、DB に保存する単位である秒に変換する。 */
const getUnixSeconds = ({ date }: { date: Date }) =>
  Math.floor(date.getTime() / 1000)

/** 確認の結果を反映した、記事の保存する値を返す。 */
const buildCheckedArticle = ({ article, result, checkedAt }: Check) => {
  const page = result.outcome === "found" ? result.page : null
  const title = page?.title ?? article.title
  const author = page?.author ?? article.author
  const publishedAt = page?.publishedAt ?? article.publishedAt
  const publishedSeconds = publishedAt && getUnixSeconds({ date: publishedAt })
  const savedPublishedSeconds =
    article.publishedAt && getUnixSeconds({ date: article.publishedAt })
  const isLinkBroken =
    result.outcome === "broken" ||
    (result.outcome !== "found" && article.isLinkBroken)

  const isTitleChanged = title !== article.title
  const hasChangedValue =
    isTitleChanged ||
    author !== article.author ||
    publishedSeconds !== savedPublishedSeconds
  const isUpdated = hasChangedValue || isLinkBroken !== article.isLinkBroken
  return {
    hasChangedValue,
    row: {
      id: article.id,
      isLinkBroken,
      title,
      searchTitle: isTitleChanged
        ? normalizeSearchText({ text: title })
        : article.searchTitle,
      author,
      publishedAt: publishedSeconds,
      updatedAt: getUnixSeconds({
        date: isUpdated ? checkedAt : article.updatedAt,
      }),
      checkedAt: getUnixSeconds({ date: checkedAt }),
    },
  }
}

type CheckedArticle = ReturnType<typeof buildCheckedArticle>

/** 確認した記事を、1 つのトランザクションでまとめて更新する。 */
const saveCheckedArticles = async ({
  db,
  checkedArticles,
}: {
  db: Db
  checkedArticles: CheckedArticle[]
}) => {
  // 1 件ずつ更新すると、通信の回数が増えてトランザクションが長時間になるため、JSON で渡して 1 つの文で更新する
  const rows = JSON.stringify(checkedArticles.map(({ row }) => row))
  await db.transaction(async (tx) => {
    await tx
      .update(articles)
      .set({
        isLinkBroken: sql`json_each.value ->> 'isLinkBroken'`,
        title: sql`json_each.value ->> 'title'`,
        searchTitle: sql`json_each.value ->> 'searchTitle'`,
        author: sql`json_each.value ->> 'author'`,
        publishedAt: sql`json_each.value ->> 'publishedAt'`,
        updatedAt: sql`json_each.value ->> 'updatedAt'`,
        checkedAt: sql`json_each.value ->> 'checkedAt'`,
      })
      .from(sql`json_each(${rows})`)
      .where(sql`${articles.id} = json_each.value ->> 'id'`)
  })
}

/** 確認した件数を、結果別の内訳を付けてログに出力する。 */
const logCheckCounts = ({
  source,
  checks,
  checkedArticles,
}: {
  source: Source
  checks: Check[]
  checkedArticles: CheckedArticle[]
}) => {
  const brokenCount = checks.filter(
    ({ result }) => result.outcome === "broken",
  ).length
  const restoredCount = checks.filter(
    ({ article, result }) => article.isLinkBroken && result.outcome === "found",
  ).length
  const changedCount = checkedArticles.filter(
    ({ hasChangedValue }) => hasChangedValue,
  ).length
  const failedCount = checks.filter(
    ({ result }) =>
      result.outcome === "failed" || result.outcome === "rateLimited",
  ).length
  console.log(
    `${source.slug}: ${checks.length} 件を確認しました（リンク切れ: ${brokenCount} 件、リンク切れの解除: ${restoredCount} 件、値の更新: ${changedCount} 件、確認の失敗: ${failedCount} 件）`,
  )
}

/** ページを取得できた記事が 1 件以上あり、その全てに取得できない項目があるかを判定する。 */
const isPageFormatChanged = ({ checks }: { checks: Check[] }) => {
  const pages = checks.flatMap(({ result }) =>
    result.outcome === "found" ? [result.page] : [],
  )
  return pages.length > 0 && pages.every((page) => hasMissingValue({ page }))
}

/**
 * 全ての取得先の記事のページを確認し、リンク切れの判定と、タイトル・著者・投稿日時を更新する。
 * 失敗した取得先があっても他の取得先の処理を継続し、最後に例外を送出する。
 *
 * GitHub Actions から実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const refreshArticles = async ({ db }: { db: Db }) => {
  const sourceRows = await db.select().from(sources)
  const failedSourceSlugs: string[] = []

  // 取得先ごとに並行して確認し、全ての確認が終了するまで待機する。
  // 1 つの取得先で失敗しても、他の取得先の確認は継続する
  const sourceChecks = await Promise.all(
    sourceRows.map(async (source) => {
      const [checkResult] = await Promise.allSettled([
        checkArticles({ db, source }),
      ])
      return { source, checkResult }
    }),
  )

  // 並行して保存すると、DB のロックのエラーになる場合があるため、取得先ごとに順に保存する
  for (const { source, checkResult } of sourceChecks) {
    // 1 つの取得先で失敗しても、他の取得先の処理は継続する
    try {
      if (checkResult.status === "rejected") {
        throw checkResult.reason
      }
      const { checks, abortReason } = checkResult.value
      const checkedArticles = checks.map(buildCheckedArticle)
      await saveCheckedArticles({ db, checkedArticles })
      logCheckCounts({ source, checks, checkedArticles })

      if (abortReason !== null) {
        throw new Error(`確認を中止しました: ${abortReason}`)
      }
      if (isPageFormatChanged({ checks })) {
        throw new Error(
          "確認した全てのページに取得できない項目があります。ページの形式が変更された可能性があります",
        )
      }
    } catch (error) {
      // 1 回にまとめるとエラーが見出しと同じ行に続くため、2 回に分けて改行する
      console.error(`${source.slug}: 記事の確認に失敗しました`)
      console.error(error)
      failedSourceSlugs.push(source.slug)
    }
  }

  if (failedSourceSlugs.length > 0) {
    throw new Error(
      `記事の確認に失敗した取得先があります: ${failedSourceSlugs.join(", ")}`,
    )
  }
}
