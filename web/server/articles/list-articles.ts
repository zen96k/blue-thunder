import { desc, eq, sql } from "drizzle-orm"
import type { LibSQLDatabase } from "drizzle-orm/libsql"
import { articles } from "../database/schema/articles.ts"
import { sources } from "../database/schema/sources.ts"

const PAGE_SIZE = 20

/**
 * クエリの page をページ番号に変換する。数字のみの文字列かつ 1 以上の安全な整数でなければ 1 を返す。
 *
 * Number() は 1e1 や前後に空白を含む値も数値に変換するが、URL の表記から想定しにくいページを表示しないよう、数字のみの値に限定する。?page=1&page=2 のように配列で届く値も、いずれを採用するかを決定せず 1 ページ目として扱う。
 */
const parsePage = ({ page }: { page: unknown }) => {
  if (typeof page !== "string" || !/^\d+$/.test(page)) {
    return 1
  }
  const value = Number(page)
  return Number.isSafeInteger(value) && value >= 1 ? value : 1
}

/**
 * 記事を公開日時の新しい順（公開日時のない記事は末尾）に 1 ページ分返す。
 * ページ番号が不正または範囲外の場合は 1 ページ目を返し、応答の page には実際に返したページ番号を格納する。
 */
export const listArticles = async ({
  db,
  page,
}: {
  db: LibSQLDatabase
  page: unknown
}) => {
  const total = await db.$count(articles)
  // 記事が 0 件でも 1 ページ目は存在するものとし、範囲外の判定で 1 ページ目に戻せるようにする
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))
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
    // SQLite の降順では NULL が末尾に配置されるが、DB による差異に依存しないよう明示する。投稿日時が同一の記事の順序がページをまたいで入れ替わらないよう、最後に id で順序を固定する
    .orderBy(
      sql`${articles.publishedAt} is null`,
      desc(articles.publishedAt),
      desc(articles.id),
    )
    .limit(PAGE_SIZE)
    .offset((effectivePage - 1) * PAGE_SIZE)

  return {
    page: effectivePage,
    pageSize: PAGE_SIZE,
    total,
    articles: rows.map((row) => ({
      ...row,
      publishedAt: row.publishedAt?.toISOString() ?? null,
    })),
  }
}
