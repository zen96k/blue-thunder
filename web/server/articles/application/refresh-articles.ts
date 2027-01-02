import type { Db } from "../../database/client.ts"
import {
  applyArticleCheck,
  getAbortReason,
  hasMissingValue,
  isPageFormatChanged,
  MAX_CONSECUTIVE_FAILURE_COUNT,
  type AbortReason,
  type ArticleCheck,
  type CheckResult,
} from "../domain/article-check.ts"
import type { Article } from "../domain/article.ts"
import type { Source } from "../domain/source.ts"
import {
  listArticlesToCheck,
  updateCheckedArticles,
} from "../infrastructure/article-repository.ts"
import {
  fetchArticlePage,
  MAX_REDIRECT_COUNT,
  type PageFetchError,
} from "../infrastructure/fetch-article-page.ts"
import { parseArticlePage } from "../infrastructure/parse-article-page.ts"
import { listSources } from "../infrastructure/source-repository.ts"

// 取得先に負荷をかけず、通常の応答時間であれば GitHub Actions のジョブの制限時間に収まる件数とする
const MAX_ARTICLE_COUNT = 1_000
const CHECK_INTERVAL_MS = 1_000

const ABORT_MESSAGES: Record<AbortReason, string> = {
  rateLimited: "アクセスの回数の上限を超えました",
  consecutiveFailures: `${MAX_CONSECUTIVE_FAILURE_COUNT} 件連続で確認に失敗しました`,
}

/** ページの取得に失敗した理由を、ログに出力する文言に変換する。 */
const formatPageFetchError = ({ error }: { error: PageFetchError }) =>
  error.match({
    ForeignSite: () => "取得先と異なるサイトの URL です",
    TooManyRedirects: () => `転送が ${MAX_REDIRECT_COUNT} 回を超えました`,
    PageRequestFailed: ({ cause }) => String(cause),
  })

/** 記事のページにアクセスし、応答に応じた結果を返す。 */
const checkArticle = async ({
  source,
  article,
}: {
  source: Source
  article: Article
}): Promise<CheckResult> => {
  const response = await fetchArticlePage({
    url: article.url,
    feedUrl: source.feedUrl,
  })
  if (response.isErr()) {
    return {
      outcome: "failed",
      reason: formatPageFetchError({ error: response.error }),
    }
  }
  const { status, body } = response.value
  switch (status) {
    case 200:
      return {
        outcome: "found",
        page: parseArticlePage({ sourceSlug: source.slug, html: body }),
      }
    case 404:
    case 410:
      return { outcome: "broken" }
    case 429:
      return { outcome: "rateLimited" }
    default:
      return { outcome: "failed", reason: `HTTP ${status}` }
  }
}

/** 確認の失敗と、ページから取得できない項目がある場合に、警告を出力する。 */
const logCheckWarning = ({
  source,
  article,
  result,
}: {
  source: Source
  article: Article
  result: CheckResult
}) => {
  if (result.outcome === "failed") {
    console.warn(
      `${source.slug}: 確認に失敗しました（${result.reason}）: ${article.url}`,
    )
  }
  if (result.outcome === "found" && hasMissingValue({ page: result.page })) {
    console.warn(
      `${source.slug}: ページから取得できない項目があります: ${article.url}`,
    )
  }
}

/**
 * 1 つの取得先の記事を、確認していない期間が長い順に確認する。
 * アクセスの回数の超過または連続した失敗により確認を中止した場合は、それまでの結果と中止の理由を返す。
 */
const checkArticles = async ({ db, source }: { db: Db; source: Source }) => {
  const articles = await listArticlesToCheck({
    db,
    sourceId: source.id,
    limit: MAX_ARTICLE_COUNT,
  })

  const checks: ArticleCheck[] = []
  for (const article of articles) {
    const checkedAt = new Date()
    const result = await checkArticle({ source, article })
    checks.push({ article, result, checkedAt })
    logCheckWarning({ source, article, result })

    const abortReason = getAbortReason({
      results: checks.map((check) => check.result),
    })
    if (abortReason !== null) {
      return { checks, abortReason }
    }

    await new Promise((resolve) => setTimeout(resolve, CHECK_INTERVAL_MS))
  }
  return { checks, abortReason: null }
}

/** 確認した件数を、結果別の内訳を付けてログに出力する。 */
const logCheckCounts = ({
  source,
  checks,
  changedCount,
}: {
  source: Source
  checks: ArticleCheck[]
  changedCount: number
}) => {
  const brokenCount = checks.filter(
    ({ result }) => result.outcome === "broken",
  ).length
  const restoredCount = checks.filter(
    ({ article, result }) => article.isLinkBroken && result.outcome === "found",
  ).length
  const failedCount = checks.filter(
    ({ result }) =>
      result.outcome === "failed" || result.outcome === "rateLimited",
  ).length
  console.log(
    `${source.slug}: ${checks.length} 件を確認しました（リンク切れ: ${brokenCount} 件、リンク切れの解除: ${restoredCount} 件、値の更新: ${changedCount} 件、確認の失敗: ${failedCount} 件）`,
  )
}

/**
 * 1 つの取得先の確認の結果を保存する。
 * 確認を中止した場合と、ページの形式が変更された可能性がある場合は、保存した後に例外を送出する。
 */
const saveChecks = async ({
  db,
  source,
  checks,
  abortReason,
}: {
  db: Db
  source: Source
  checks: ArticleCheck[]
  abortReason: AbortReason | null
}) => {
  const appliedChecks = checks.map(applyArticleCheck)
  await updateCheckedArticles({
    db,
    checkedArticles: appliedChecks.map(({ article }) => article),
  })
  logCheckCounts({
    source,
    checks,
    changedCount: appliedChecks.filter(({ hasChangedValue }) => hasChangedValue)
      .length,
  })

  if (abortReason !== null) {
    throw new Error(`確認を中止しました: ${ABORT_MESSAGES[abortReason]}`)
  }
  if (isPageFormatChanged({ results: checks.map(({ result }) => result) })) {
    throw new Error(
      "確認した全てのページに取得できない項目があります。ページの形式が変更された可能性があります",
    )
  }
}

/**
 * 全ての取得先の記事のページを確認し、リンク切れの判定と、タイトル・著者・投稿日時を更新する。
 * 失敗した取得先があっても他の取得先の処理を継続し、最後に例外を送出する。
 *
 * GitHub Actions から実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const refreshArticles = async ({ db }: { db: Db }) => {
  const sources = await listSources({ db })
  const failedSourceSlugs: string[] = []

  // 取得先ごとに並行して確認し、全ての確認が終了するまで待機する。
  // 1 つの取得先で失敗しても、他の取得先の確認は継続する
  const sourceChecks = await Promise.all(
    sources.map(async (source) => {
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
      await saveChecks({ db, source, ...checkResult.value })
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
