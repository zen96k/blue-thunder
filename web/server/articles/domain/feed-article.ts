import { Result, TaggedError } from "better-result"
import { parseArticleTitle, type ArticleTitle } from "./article-title.ts"
import {
  parseArticleUrl,
  type ArticleUrl,
  type ArticleUrlError,
} from "./article-url.ts"
import { applyFetchedDetails, type Article } from "./article.ts"
import { normalizeSearchText } from "./search-text.ts"
import type { SourceId } from "./source.ts"

/**
 * フィードの項目。
 * 欠落している値は null とする。
 */
export type FeedItem = {
  url: string | null
  title: string | null
  author: string | null
  publishedAt: Date | null
}

/** 検査を通過した、フィードの記事。 */
export type FeedArticle = {
  url: ArticleUrl
  title: ArticleTitle
  author: string | null
  publishedAt: Date | null
}

/** フィードの項目に URL がない。 */
export class MissingUrl extends TaggedError("MissingUrl") {}
/** フィードの項目にタイトルがない。 */
export class MissingTitle extends TaggedError("MissingTitle") {}
/** フィードの項目を除外する理由。 */
export type ExclusionError = MissingUrl | MissingTitle | ArticleUrlError

/**
 * フィードの項目を記事に変換する。
 * 不備のある項目では、除外の理由を返す。
 */
export const parseFeedItem = ({
  item,
  baseUrl,
}: {
  item: FeedItem
  baseUrl: string
}): Result<FeedArticle, ExclusionError> => {
  if (!item.url) {
    return Result.err(new MissingUrl())
  }
  const title = parseArticleTitle({ text: item.title })
  if (title === null) {
    return Result.err(new MissingTitle())
  }
  const { author, publishedAt } = item
  return parseArticleUrl({ url: item.url, baseUrl }).map((url) => ({
    url,
    title,
    author,
    publishedAt,
  }))
}

/**
 * URL が同じ記事を、最後の記事だけに集約する。
 * 並び順は、URL が最初に出現した位置とする。
 */
export const removeDuplicateArticles = ({
  feedArticles,
}: {
  feedArticles: FeedArticle[]
}) => [
  ...new Map(feedArticles.map((article) => [article.url, article])).values(),
]

/** 保存する記事。新しい記事を含むため、ID を持たない。 */
export type ArticleToSave = Omit<Article, "id">

/**
 * フィードの記事のうち、新しい記事と、保存済みの記事から値が変わった記事だけを、保存する値にして返す。
 * savedArticles には、feedArticles と URL が同じ保存済みの記事を指定する。
 */
export const buildArticlesToSave = ({
  sourceId,
  feedArticles,
  savedArticles,
  fetchedAt,
}: {
  sourceId: SourceId
  feedArticles: FeedArticle[]
  savedArticles: Article[]
  fetchedAt: Date
}): ArticleToSave[] => {
  const savedArticlesByUrl = new Map(
    savedArticles.map((article) => [article.url, article]),
  )
  return feedArticles.flatMap((feedArticle) => {
    const savedArticle = savedArticlesByUrl.get(feedArticle.url)
    if (!savedArticle) {
      return [
        {
          ...feedArticle,
          sourceId,
          isLinkBroken: false,
          searchTitle: normalizeSearchText({ text: feedArticle.title }),
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
          checkedAt: fetchedAt,
        },
      ]
    }
    const { details, hasChangedValue } = applyFetchedDetails({
      article: savedArticle,
      fetched: feedArticle,
    })
    const { id: _id, ...savedValues } = savedArticle
    return hasChangedValue
      ? [{ ...savedValues, ...details, updatedAt: fetchedAt }]
      : []
  })
}
