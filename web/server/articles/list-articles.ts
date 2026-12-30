import { asc, desc, eq, sql } from "drizzle-orm"
import type { LibSQLDatabase } from "drizzle-orm/libsql"
import { PAGE_NUMBER_PATTERN } from "../../shared/utils/page-number-pattern.ts"
import { PAGE_SIZES } from "../../shared/utils/page-sizes.ts"
import { articles } from "../database/schema/articles.ts"
import { sources } from "../database/schema/sources.ts"

const DEFAULT_PAGE_SIZE = 20

/**
 * クエリの page をページ番号に変換する。
 * 数字のみの文字列かつ 1 以上の安全な整数でなければ 1 を返す。
 *
 * Number() は 1e1 や前後に空白を含む値も数値に変換するが、URL の表記から想定しにくいページを表示しないよう、数字のみの値に限定する。
 * ?page=1&page=2 のように配列で届く値も、いずれを採用するかを決定せず 1 ページ目として扱う。
 */
const parsePage = ({ page }: { page: unknown }) => {
  if (typeof page !== "string" || !PAGE_NUMBER_PATTERN.test(page)) {
    return 1
  }
  const value = Number(page)
  return Number.isSafeInteger(value) && value >= 1 ? value : 1
}

/**
 * クエリの pageSize を 1 ページの件数に変換する。
 * PAGE_SIZES のいずれかと表記が完全に一致しなければ、既定の件数を返す。
 */
const parsePageSize = ({ pageSize }: { pageSize: unknown }) =>
  PAGE_SIZES.find((value) => String(value) === pageSize) ?? DEFAULT_PAGE_SIZE

/**
 * 記事を公開日時の新しい順（公開日時のない記事は末尾）に 1 ページ分返す。
 * source に取得先の slug を指定すると、その取得先の記事に限定する。
 * 登録された slug と完全に一致しない場合は限定せず、応答の source を null とする。
 * pageSize が未指定または不正の場合は既定の件数を適用し、応答の pageSize には実際に適用した件数を格納する。
 * ページ番号が不正または範囲外の場合は 1 ページ目を返し、応答の page には実際に返したページ番号を格納する。
 */
export const listArticles = async ({
  db,
  source,
  page,
  pageSize,
}: {
  db: LibSQLDatabase
  source?: unknown
  page: unknown
  pageSize?: unknown
}) => {
  const sourceRows = await db
    .select({ id: sources.id, slug: sources.slug, name: sources.name })
    .from(sources)
    .orderBy(asc(sources.id))
  const appliedSource = sourceRows.find((row) => row.slug === source)
  const condition = appliedSource && eq(articles.sourceId, appliedSource.id)

  const total = await db.$count(articles, condition)
  const effectivePageSize = parsePageSize({ pageSize })
  // 記事が 0 件でも 1 ページ目は存在するものとし、範囲外の判定で 1 ページ目に戻せるようにする
  const pageCount = Math.max(1, Math.ceil(total / effectivePageSize))
  const requestedPage = parsePage({ page })
  const effectivePage = requestedPage > pageCount ? 1 : requestedPage

  const rows = await db
    .select({
      id: articles.id,
      url: articles.url,
      title: articles.title,
      author: articles.author,
      publishedAt: articles.publishedAt,
      sourceName: sources.name,
    })
    .from(articles)
    .innerJoin(sources, eq(articles.sourceId, sources.id))
    .where(condition)
    // SQLite の降順では NULL が末尾に配置されるが、DB による差異に依存しないよう明示する。
    // 投稿日時が同一の記事の順序がページをまたいで入れ替わらないよう、最後に id で順序を固定する
    .orderBy(
      sql`${articles.publishedAt} is null`,
      desc(articles.publishedAt),
      desc(articles.id),
    )
    .limit(effectivePageSize)
    .offset((effectivePage - 1) * effectivePageSize)

  return {
    source: appliedSource?.slug ?? null,
    sources: sourceRows.map(({ slug, name }) => ({ slug, name })),
    page: effectivePage,
    pageSize: effectivePageSize,
    total,
    articles: rows.map((row) => ({
      ...row,
      publishedAt: row.publishedAt?.toISOString() ?? null,
    })),
  }
}
