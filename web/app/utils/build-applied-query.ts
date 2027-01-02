import type { LocationQuery } from "vue-router"
import { PAGE_NUMBER_PATTERN } from "../../shared/utils/page-number-pattern.ts"

/**
 * URL のクエリから、記事の取得で適用されなかったキーワード・取得先・ページ番号・件数の指定を除く。
 * appliedValues には、記事の API の応答の値を指定する。
 */
export const buildAppliedQuery = ({
  query,
  appliedValues,
}: {
  query: LocationQuery
  appliedValues: {
    keyword: string | null
    source: string | null
    page: number
    pageSize: number
  }
}): LocationQuery => {
  const { keyword, source, page, pageSize, ...otherQuery } = query
  // 値のない指定（?keyword や ?source）は null になる。
  // 応答の「検索なし」「絞り込みなし」の null と一致させないよう、文字列に限定する
  const isKeywordApplied =
    typeof keyword === "string" && keyword === appliedValues.keyword
  const isSourceApplied =
    typeof source === "string" && source === appliedValues.source
  // 02 のような表記は API でも有効なため、整数に変換して比較する
  const isPageApplied =
    typeof page === "string" &&
    PAGE_NUMBER_PATTERN.test(page) &&
    Number(page) === appliedValues.page
  const isPageSizeApplied = pageSize === String(appliedValues.pageSize)
  return {
    ...otherQuery,
    ...(isKeywordApplied && { keyword }),
    ...(isSourceApplied && { source }),
    ...(isPageApplied && { page }),
    ...(isPageSizeApplied && { pageSize }),
  }
}
