import { KEYWORD_MAX_LENGTH } from "../../../shared/utils/keyword-max-length.ts"
import { PAGE_NUMBER_PATTERN } from "../../../shared/utils/page-number-pattern.ts"
import { PAGE_SIZES } from "../../../shared/utils/page-sizes.ts"
import { normalizeSearchText } from "../domain/search-text.ts"

const DEFAULT_PAGE_SIZE = 20

/**
 * クエリの keyword を、検索に使用する文字列に変換する。
 * 空白以外の文字を含む KEYWORD_MAX_LENGTH 文字以内の文字列でなければ、検索しないことを示す null を返す。
 */
export const resolveKeyword = ({ keyword }: { keyword: unknown }) =>
  typeof keyword === "string" &&
  keyword.trim() !== "" &&
  keyword.length <= KEYWORD_MAX_LENGTH
    ? keyword
    : null

/** キーワードを空白で区切り、検索用のタイトルと比較できる語に変換する。 */
export const buildSearchWords = ({ keyword }: { keyword: string }) =>
  keyword
    .trim()
    .split(/\s+/)
    .map((word) => normalizeSearchText({ text: word }))

/**
 * クエリの page を、実際に返すページ番号に変換する。
 * 数字のみの文字列かつ 1 以上 pageCount 以下でなければ 1 を返す。
 *
 * Number() は 1e1 や前後に空白を含む値も数値に変換するが、URL の表記から想定しにくいページを表示しないよう、数字のみの値に限定する。
 * ?page=1&page=2 のように配列で届く値も、いずれを採用するかを決定せず 1 ページ目として扱う。
 */
export const resolvePage = ({
  page,
  pageCount,
}: {
  page: unknown
  pageCount: number
}) => {
  if (typeof page !== "string" || !PAGE_NUMBER_PATTERN.test(page)) {
    return 1
  }
  const value = Number(page)
  return value >= 1 && value <= pageCount ? value : 1
}

/**
 * クエリの pageSize を 1 ページの件数に変換する。
 * PAGE_SIZES のいずれかと表記が完全に一致しなければ、既定の件数を返す。
 */
export const resolvePageSize = ({ pageSize }: { pageSize: unknown }) =>
  PAGE_SIZES.find((value) => String(value) === pageSize) ?? DEFAULT_PAGE_SIZE
