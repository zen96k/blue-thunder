import type { Brand } from "./brand.ts"

/** 前後に空白がなく、空ではない記事のタイトル。 */
export type ArticleTitle = Brand<string, "ArticleTitle">

/**
 * 文字列を記事のタイトルに変換する。
 * 空の文字列と空白だけの文字列は null とする。
 */
export const parseArticleTitle = ({ text }: { text: string | null }) =>
  (text?.trim() || null) as ArticleTitle | null
