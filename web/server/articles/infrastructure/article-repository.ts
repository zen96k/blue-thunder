import { asc, eq, inArray, sql } from "drizzle-orm"
import type { Db } from "../../database/client.ts"
import { articles } from "../../database/schema/articles.ts"
import {
  getUnixSeconds,
  parseArticleId,
  type Article,
  type ArticleId,
} from "../domain/article.ts"
import type { ArticleToSave } from "../domain/feed-article.ts"
import type { SearchText } from "../domain/search-text.ts"
import { parseSourceId, type SourceId } from "../domain/source.ts"

/** トランザクションの中で使用する DB の接続。 */
type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0]

/** DB の行を記事に変換する。 */
const buildArticle = ({
  row,
}: {
  row: typeof articles.$inferSelect
}): Article => ({
  ...row,
  id: parseArticleId({ id: row.id }),
  sourceId: parseSourceId({ id: row.sourceId }),
})

/** 取得先の記事を、確認していない期間が長い順に、limit 件まで返す。 */
export const listArticlesToCheck = async ({
  db,
  sourceId,
  limit,
}: {
  db: Db
  sourceId: SourceId
  limit: number
}) => {
  const rows = await db
    .select()
    .from(articles)
    .where(eq(articles.sourceId, sourceId))
    .orderBy(asc(articles.checkedAt), asc(articles.id))
    .limit(limit)
  return rows.map((row) => buildArticle({ row }))
}

/** 全ての記事の、タイトルと検索用のタイトルを返す。 */
export const listArticleTitles = async ({ db }: { db: Db }) => {
  const rows = await db
    .select({
      id: articles.id,
      title: articles.title,
      searchTitle: articles.searchTitle,
    })
    .from(articles)
  return rows.map((row) => ({ ...row, id: parseArticleId({ id: row.id }) }))
}

/** URL が一致する記事を返す。 */
export const listArticlesByUrls = async ({
  tx,
  urls,
}: {
  tx: Transaction
  urls: string[]
}) => {
  const rows = await tx
    .select()
    .from(articles)
    .where(inArray(articles.url, urls))
  return rows.map((row) => buildArticle({ row }))
}

/**
 * 記事を URL をキーに追加または更新する。
 * 既存の記事では、フィードから取得する値と更新日時だけを更新する。
 */
export const saveArticles = async ({
  tx,
  articlesToSave,
}: {
  tx: Transaction
  articlesToSave: ArticleToSave[]
}) => {
  // 空の配列では INSERT 文を作成できないため、DB を操作せずに終了する
  if (articlesToSave.length === 0) {
    return
  }
  // excluded.<列名> は SQL に直接記述するため、DB 側の snake_case の列名を使用する
  await tx
    .insert(articles)
    .values(articlesToSave)
    .onConflictDoUpdate({
      target: articles.url,
      set: {
        title: sql`excluded.title`,
        searchTitle: sql`excluded.search_title`,
        author: sql`excluded.author`,
        publishedAt: sql`excluded.published_at`,
        updatedAt: sql`excluded.updated_at`,
      },
    })
}

/** 確認した記事を、1 つのトランザクションでまとめて更新する。 */
export const updateCheckedArticles = async ({
  db,
  checkedArticles,
}: {
  db: Db
  checkedArticles: Article[]
}) => {
  // 1 件ずつ更新すると、通信の回数が増えてトランザクションが長時間になるため、JSON で渡して 1 つの文で更新する
  const rows = JSON.stringify(
    checkedArticles.map((article) => ({
      id: article.id,
      isLinkBroken: article.isLinkBroken,
      title: article.title,
      searchTitle: article.searchTitle,
      author: article.author,
      publishedAt:
        article.publishedAt && getUnixSeconds({ date: article.publishedAt }),
      updatedAt: getUnixSeconds({ date: article.updatedAt }),
      checkedAt: getUnixSeconds({ date: article.checkedAt }),
    })),
  )
  await db.transaction(async (tx) => {
    await tx
      .update(articles)
      .set({
        isLinkBroken: sql`json_each.value ->> 'isLinkBroken'`,
        title: sql`json_each.value ->> 'title'`,
        searchTitle: sql`json_each.value ->> 'searchTitle'`,
        author: sql`json_each.value ->> 'author'`,
        publishedAt: sql`json_each.value ->> 'publishedAt'`,
        updatedAt: sql`json_each.value ->> 'updatedAt'`,
        checkedAt: sql`json_each.value ->> 'checkedAt'`,
      })
      .from(sql`json_each(${rows})`)
      .where(sql`${articles.id} = json_each.value ->> 'id'`)
  })
}

/** 記事の検索用のタイトルを、1 つのトランザクションでまとめて更新する。 */
export const updateSearchTitles = async ({
  db,
  searchTitles,
  updatedAt,
}: {
  db: Db
  searchTitles: { id: ArticleId; searchTitle: SearchText }[]
  updatedAt: Date
}) => {
  if (searchTitles.length === 0) {
    return
  }
  // 1 件ずつ更新すると、通信の回数が増えてトランザクションが長時間になるため、JSON で渡して 1 つの文で更新する
  const rows = JSON.stringify(searchTitles)
  await db.transaction(async (tx) => {
    await tx
      .update(articles)
      .set({ searchTitle: sql`json_each.value ->> 'searchTitle'`, updatedAt })
      .from(sql`json_each(${rows})`)
      .where(sql`${articles.id} = json_each.value ->> 'id'`)
  })
}
