import { asc, eq, sql } from "drizzle-orm"
import type { Db } from "../../database/client.ts"
import { articles } from "../../database/schema/articles.ts"
import {
  getUnixSeconds,
  parseArticleId,
  type Article,
  type ArticleId,
} from "../domain/article.ts"
import type { FeedArticle } from "../domain/feed-article.ts"
import { normalizeSearchText, type SearchText } from "../domain/search-text.ts"
import { parseSourceId, type SourceId } from "../domain/source.ts"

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

/**
 * フィードの記事を URL をキーに追加または更新する。
 * 既存の記事は、タイトル・著者・投稿日時のいずれかが異なる場合だけ更新する。
 */
export const saveFeedArticles = async ({
  db,
  sourceId,
  feedArticles,
  fetchedAt,
}: {
  db: Db
  sourceId: SourceId
  feedArticles: FeedArticle[]
  fetchedAt: Date
}) => {
  // 空の配列では INSERT 文を作成できないため、DB を操作せずに終了する
  if (feedArticles.length === 0) {
    return
  }

  await db.transaction(async (tx) => {
    // excluded.<列名> は SQL に直接記述するため、DB 側の snake_case の列名を使用する
    await tx
      .insert(articles)
      .values(
        feedArticles.map((article) => ({
          ...article,
          sourceId,
          isLinkBroken: false,
          searchTitle: normalizeSearchText({ text: article.title }),
          createdAt: fetchedAt,
          updatedAt: fetchedAt,
          checkedAt: fetchedAt,
        })),
      )
      .onConflictDoUpdate({
        target: articles.url,
        set: {
          title: sql`excluded.title`,
          searchTitle: sql`excluded.search_title`,
          // フィードから著者や投稿日時が欠落しても、以前に取得した値を保持する
          author: sql`coalesce(excluded.author, ${articles.author})`,
          publishedAt: sql`coalesce(excluded.published_at, ${articles.publishedAt})`,
          updatedAt: sql`excluded.updated_at`,
        },
        setWhere: sql`excluded.title is not ${articles.title}
          or (excluded.author is not null and excluded.author is not ${articles.author})
          or (excluded.published_at is not null and excluded.published_at is not ${articles.publishedAt})`,
      })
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
