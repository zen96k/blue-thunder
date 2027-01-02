import { z } from "zod"
import { parseArticleTitle } from "../domain/article-title.ts"
import type { FetchedDetails } from "../domain/article.ts"

// ページの形式は予告なく変更される可能性がある。
// 一部が不正でも他の項目を取得できるよう、不正な部分だけを catch で null に置き換える
const titleSchema = z
  .string()
  .transform((text) => parseArticleTitle({ text }))
  .catch(null)
const authorSchema = z.string().transform((text) => text.trim() || null)
const publishedAtSchema = z
  // null や数値を渡すと 1970 年などの日時に変換されるため、文字列に限定する
  .string()
  .pipe(z.coerce.date())
  .nullable()
  .catch(null)

const NO_DETAILS: FetchedDetails = {
  title: null,
  author: null,
  publishedAt: null,
}

/** Qiita の記事のページに埋め込まれた JSON。 */
const qiitaPageSchema = z
  .object({
    article: z.object({
      article: z.object({
        title: titleSchema,
        // JSON-LD の datePublished は、フィードの投稿日時と一致しない場合があるため使用しない
        publishedAt: publishedAtSchema,
        // フィードの著者はユーザー ID のため、表示名ではなくユーザー ID を使用する
        author: z.object({ urlName: authorSchema }).catch({ urlName: null }),
      }),
    }),
  })
  .transform(({ article: { article } }) => ({
    title: article.title,
    author: article.author.urlName,
    publishedAt: article.publishedAt,
  }))
  .catch(NO_DETAILS)

const zennContentSchema = z
  .object({ title: titleSchema, publishedAt: publishedAtSchema })
  .nullish()
  .catch({ title: null, publishedAt: null })

/** Zenn の記事または本のページに埋め込まれた JSON。 */
const zennPageSchema = z
  .object({
    props: z.object({
      pageProps: z.object({
        article: zennContentSchema,
        book: zennContentSchema,
        user: z.object({ name: authorSchema }).catch({ name: null }),
      }),
    }),
  })
  .transform(({ props: { pageProps } }) => {
    const content = pageProps.article ?? pageProps.book
    return {
      title: content?.title ?? null,
      author: pageProps.user.name,
      publishedAt: content?.publishedAt ?? null,
    }
  })
  .catch(NO_DETAILS)

/** 取得先ごとの、JSON を埋め込む要素と、JSON の構造。 */
const PAGE_FORMATS = new Map<
  string,
  { pattern: RegExp; schema: z.ZodType<FetchedDetails> }
>([
  [
    "qiita",
    {
      pattern:
        /<script\b[^>]*\bdata-js-react-on-rails-store="AppStoreWithReactOnRails"[^>]*>(.*?)<\/script>/s,
      schema: qiitaPageSchema,
    },
  ],
  [
    "zenn",
    {
      pattern: /<script\b[^>]*\bid="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s,
      schema: zennPageSchema,
    },
  ],
])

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
  const format = PAGE_FORMATS.get(sourceSlug)
  if (!format) {
    throw new Error("ページの形式に対応していない取得先です")
  }
  return format.schema.parse(
    parseEmbeddedJson({ html, pattern: format.pattern }),
  )
}
