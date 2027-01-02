import { sql } from "drizzle-orm"
import type { Db } from "../../database/client.ts"
import { articles } from "../../database/schema/articles.ts"
import { normalizeSearchText } from "../domain/search-text.ts"

/**
 * 保存済みの全ての記事の検索用のタイトルを計算し、保存済みの値と異なる記事だけを更新する。
 *
 * GitHub Actions から実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const fillSearchTitles = async ({ db }: { db: Db }) => {
  const savedRows = await db
    .select({
      id: articles.id,
      title: articles.title,
      searchTitle: articles.searchTitle,
    })
    .from(articles)
  const outdatedRows = savedRows
    .map(({ id, title, searchTitle }) => ({
      id,
      savedSearchTitle: searchTitle,
      searchTitle: normalizeSearchText({ text: title }),
    }))
    .filter(
      ({ savedSearchTitle, searchTitle }) => savedSearchTitle !== searchTitle,
    )

  if (outdatedRows.length > 0) {
    // 1 件ずつ更新すると、通信の回数が増えてトランザクションが長時間になるため、JSON で渡して 1 つの文で更新する
    const searchTitles = JSON.stringify(
      outdatedRows.map(({ id, searchTitle }) => ({ id, searchTitle })),
    )
    await db.transaction(async (tx) => {
      await tx
        .update(articles)
        .set({
          searchTitle: sql`json_each.value ->> 'searchTitle'`,
          updatedAt: new Date(),
        })
        .from(sql`json_each(${searchTitles})`)
        .where(sql`${articles.id} = json_each.value ->> 'id'`)
    })
  }
  console.log(`${outdatedRows.length} 件の記事に検索用のタイトルを保存しました`)
}
