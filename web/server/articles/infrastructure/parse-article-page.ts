import { parseArticleTitle } from "../domain/article-title.ts"
import type { FetchedDetails } from "../domain/article.ts"

// ページの形式は予告なく変更される可能性があるため、全ての階層を省略可能とし、値の型は使用時に検査する
type QiitaPageData = {
  article?: {
    article?: {
      title?: unknown
      publishedAt?: unknown
      author?: { urlName?: unknown }
    }
  }
} | null
type ZennPageContent = { title?: unknown; publishedAt?: unknown }
type ZennPageData = {
  props?: {
    pageProps?: {
      article?: ZennPageContent
      book?: ZennPageContent
      user?: { name?: unknown }
    }
  }
} | null

const QIITA_DATA_PATTERN =
  /<script\b[^>]*\bdata-js-react-on-rails-store="AppStoreWithReactOnRails"[^>]*>(.*?)<\/script>/s
const ZENN_DATA_PATTERN =
  /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s

/**
 * HTML に埋め込まれた JSON を読み取る。
 * JSON がない場合と、JSON の形式が正しくない場合は null を返す。
 */
const parseEmbeddedJson = ({
  html,
  pattern,
}: {
  html: string
  pattern: RegExp
}): unknown => {
  try {
    return JSON.parse(pattern.exec(html)?.[1] ?? "null")
  } catch {
    return null
  }
}

/** 前後の空白を除いた文字列を返す。文字列でない値と、空の文字列は null とする。 */
const parseText = ({ text }: { text: unknown }) =>
  typeof text === "string" ? text.trim() || null : null

/** 記事のタイトルを返す。文字列でない値と、空の文字列は null とする。 */
const parseTitle = ({ text }: { text: unknown }) =>
  parseArticleTitle({ text: typeof text === "string" ? text : null })

/** 日時の文字列を Date に変換する。日時として正しくない値は null とする。 */
const parseDate = ({ text }: { text: unknown }) => {
  // null や数値を渡すと 1970 年などの日時に変換されるため、文字列に限定する
  const date = new Date(typeof text === "string" ? text : Number.NaN)
  return Number.isNaN(date.getTime()) ? null : date
}

/** Qiita の記事のページから値を取得する。 */
const parseQiitaPage = ({ html }: { html: string }): FetchedDetails => {
  const pageData = parseEmbeddedJson({
    html,
    pattern: QIITA_DATA_PATTERN,
  }) as QiitaPageData
  const article = pageData?.article?.article
  return {
    title: parseTitle({ text: article?.title }),
    // フィードの著者はユーザー ID のため、表示名ではなくユーザー ID を使用する
    author: parseText({ text: article?.author?.urlName }),
    // JSON-LD の datePublished は、フィードの投稿日時と一致しない場合があるため使用しない
    publishedAt: parseDate({ text: article?.publishedAt }),
  }
}

/** Zenn の記事または本のページから値を取得する。 */
const parseZennPage = ({ html }: { html: string }): FetchedDetails => {
  const pageData = parseEmbeddedJson({
    html,
    pattern: ZENN_DATA_PATTERN,
  }) as ZennPageData
  const pageProps = pageData?.props?.pageProps
  const content = pageProps?.article ?? pageProps?.book
  return {
    title: parseTitle({ text: content?.title }),
    author: parseText({ text: pageProps?.user?.name }),
    publishedAt: parseDate({ text: content?.publishedAt }),
  }
}

const PAGE_PARSERS = new Map([
  ["qiita", parseQiitaPage],
  ["zenn", parseZennPage],
])

/**
 * 記事のページの HTML から、タイトル・著者・投稿日時を取得する。
 * ページの形式に対応していない取得先の場合は例外を送出する。
 */
export const parseArticlePage = ({
  sourceSlug,
  html,
}: {
  sourceSlug: string
  html: string
}) => {
  const parsePage = PAGE_PARSERS.get(sourceSlug)
  if (!parsePage) {
    throw new Error("ページの形式に対応していない取得先です")
  }
  return parsePage({ html })
}
