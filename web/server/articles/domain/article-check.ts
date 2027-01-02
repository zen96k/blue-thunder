import {
  applyFetchedDetails,
  type Article,
  type FetchedDetails,
} from "./article.ts"

/** 記事のページを確認した結果。 */
export type CheckResult =
  | { outcome: "found"; page: FetchedDetails }
  | { outcome: "broken" }
  | { outcome: "rateLimited" }
  | { outcome: "failed"; reason: string }

/** 1 つの記事の確認。 */
export type ArticleCheck = {
  article: Article
  result: CheckResult
  checkedAt: Date
}

/** 確認を中止する理由。 */
export type AbortReason = "rateLimited" | "consecutiveFailures"

/** 確認を中止する、連続した失敗の件数。 */
export const MAX_CONSECUTIVE_FAILURE_COUNT = 5

const NO_DETAILS: FetchedDetails = {
  title: null,
  author: null,
  publishedAt: null,
}

/** ページに取得できない項目があるかを判定する。 */
export const hasMissingValue = ({ page }: { page: FetchedDetails }) =>
  Object.values(page).includes(null)

/**
 * それまでの確認の結果から、確認を中止する理由を返す。
 * 中止しない場合は null を返す。
 */
export const getAbortReason = ({
  results,
}: {
  results: CheckResult[]
}): AbortReason | null => {
  if (results.at(-1)?.outcome === "rateLimited") {
    return "rateLimited"
  }
  const recentResults = results.slice(-MAX_CONSECUTIVE_FAILURE_COUNT)
  return recentResults.length === MAX_CONSECUTIVE_FAILURE_COUNT &&
    recentResults.every(({ outcome }) => outcome === "failed")
    ? "consecutiveFailures"
    : null
}

/** 確認の結果を記事に反映し、ページの値によって記事の値が変わったかどうかと併せて返す。 */
export const applyArticleCheck = ({
  article,
  result,
  checkedAt,
}: ArticleCheck): { article: Article; hasChangedValue: boolean } => {
  const { details, hasChangedValue } = applyFetchedDetails({
    article,
    fetched: result.outcome === "found" ? result.page : NO_DETAILS,
  })
  // リンク切れかどうかを判定できない結果では、以前の判定を維持する
  const isLinkBroken =
    result.outcome === "broken" ||
    (result.outcome !== "found" && article.isLinkBroken)
  const isUpdated = hasChangedValue || isLinkBroken !== article.isLinkBroken
  return {
    article: {
      ...article,
      ...details,
      isLinkBroken,
      updatedAt: isUpdated ? checkedAt : article.updatedAt,
      checkedAt,
    },
    hasChangedValue,
  }
}

/** ページを取得できた記事が 1 件以上あり、その全てに取得できない項目があるかを判定する。 */
export const isPageFormatChanged = ({
  results,
}: {
  results: CheckResult[]
}) => {
  const pages = results.flatMap((result) =>
    result.outcome === "found" ? [result.page] : [],
  )
  return pages.length > 0 && pages.every((page) => hasMissingValue({ page }))
}
