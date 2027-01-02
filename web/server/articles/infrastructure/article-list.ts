import { and, asc, desc, eq, sql } from "drizzle-orm"
import type { Db } from "../../database/client.ts"
import { articles } from "../../database/schema/articles.ts"
import { sources } from "../../database/schema/sources.ts"
import type { SearchText } from "../domain/search-text.ts"

/**
 * 一覧に表示する記事の条件。
 * words は、タイトルに含む必要がある全ての語とする。
 * sourceId が null の場合は、取得先を限定しない。
 */
type ArticleFilter = { words: SearchText[]; sourceId: number | null }

/**
 * 条件に一致する記事に限定する SQL の条件を返す。
 * リンク切れの記事は常に除く。
 */
const buildCondition = ({ words, sourceId }: ArticleFilter) =>
  and(
    eq(articles.isLinkBroken, false),
    ...words.map(
      // LIKE では「%」や「_」が任意の文字を表すため、文字のとおりに検索する instr を使用する
      (word) => sql`instr(${articles.searchTitle}, ${word}) > 0`,
    ),
    sourceId === null ? undefined : eq(articles.sourceId, sourceId),
  )

/** 画面の選択肢に表示する取得先を、登録順に返す。 */
export const listSourceOptions = async ({ db }: { db: Db }) =>
  await db
    .select({ id: sources.id, slug: sources.slug, name: sources.name })
    .from(sources)
    .orderBy(asc(sources.id))

/** 条件に一致する記事の件数を返す。 */
export const countListedArticles = async ({
  db,
  filter,
}: {
  db: Db
  filter: ArticleFilter
}) => await db.$count(articles, buildCondition(filter))

/** 条件に一致する記事を、投稿日時の新しい順（投稿日時のない記事は末尾）に 1 ページ分返す。 */
export const listArticlePage = async ({
  db,
  filter,
  page,
  pageSize,
}: {
  db: Db
  filter: ArticleFilter
  page: number
  pageSize: number
}) =>
  await db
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
    .where(buildCondition(filter))
    // SQLite の降順では NULL が末尾に配置されるが、DB による差異に依存しないよう明示する。
    // 投稿日時が同一の記事の順序がページをまたいで入れ替わらないよう、最後に id で順序を固定する
    .orderBy(
      sql`${articles.publishedAt} is null`,
      desc(articles.publishedAt),
      desc(articles.id),
    )
    .limit(pageSize)
    .offset((page - 1) * pageSize)
