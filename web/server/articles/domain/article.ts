import type { ArticleTitle } from "./article-title.ts"
import type { Brand } from "./brand.ts"
import { normalizeSearchText } from "./search-text.ts"
import type { SourceId } from "./source.ts"

/** 記事の ID。 */
export type ArticleId = Brand<number, "ArticleId">

/**
 * 保存済みの記事。
 * 以前の規則で保存した値を含む場合があるため、URL・タイトル・検索用のタイトルは検査済みの型としない。
 */
export type Article = {
  id: ArticleId
  sourceId: SourceId
  url: string
  isLinkBroken: boolean
  title: string
  searchTitle: string
  author: string | null
  publishedAt: Date | null
  createdAt: Date
  updatedAt: Date
  checkedAt: Date
}

/**
 * フィードまたは記事のページから取得した値。
 * 取得できない項目は null とする。
 */
export type FetchedDetails = {
  title: ArticleTitle | null
  author: string | null
  publishedAt: Date | null
}

/**
 * 数値を記事の ID に変換する。
 * 正の整数でない場合は例外を送出する。
 */
export const parseArticleId = ({ id }: { id: number }) => {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`記事の ID が正しくありません: ${id}`)
  }
  return id as ArticleId
}

/** 日時を、DB に保存する単位である秒に変換する。 */
export const getUnixSeconds = ({ date }: { date: Date }) =>
  Math.floor(date.getTime() / 1000)

/** 2 つの日時が、秒未満を切り捨てると同じ日時になるかを判定する。 */
const isSameSecond = ({
  left,
  right,
}: {
  left: Date | null
  right: Date | null
}) =>
  left === null || right === null
    ? left === right
    : getUnixSeconds({ date: left }) === getUnixSeconds({ date: right })

/** 取得できた項目だけを保存済みの記事に反映し、値が変わったかどうかと併せて返す。 */
export const applyFetchedDetails = ({
  article,
  fetched,
}: {
  article: Article
  fetched: FetchedDetails
}) => {
  const title = fetched.title ?? article.title
  const author = fetched.author ?? article.author
  const publishedAt = fetched.publishedAt ?? article.publishedAt
  const isTitleChanged = title !== article.title
  return {
    details: {
      title,
      searchTitle: isTitleChanged
        ? normalizeSearchText({ text: title })
        : article.searchTitle,
      author,
      publishedAt,
    },
    hasChangedValue:
      isTitleChanged ||
      author !== article.author ||
      // DB には秒単位で保存するため、投稿日時は秒単位で比較する
      !isSameSecond({ left: publishedAt, right: article.publishedAt }),
  }
}
