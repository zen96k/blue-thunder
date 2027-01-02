import type { Db } from "../../database/client.ts"
import { normalizeSearchText } from "../domain/search-text.ts"
import {
  listArticleTitles,
  updateSearchTitles,
} from "../infrastructure/article-repository.ts"

/**
 * 保存済みの全ての記事の検索用のタイトルを計算し、保存済みの値と異なる記事だけを更新する。
 *
 * GitHub Actions から実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const fillSearchTitles = async ({ db }: { db: Db }) => {
  const savedTitles = await listArticleTitles({ db })
  const searchTitles = savedTitles.flatMap(
    ({ id, title, searchTitle: savedSearchTitle }) => {
      const searchTitle = normalizeSearchText({ text: title })
      return searchTitle === savedSearchTitle ? [] : [{ id, searchTitle }]
    },
  )
  await updateSearchTitles({ db, searchTitles, updatedAt: new Date() })
  console.log(`${searchTitles.length} 件の記事に検索用のタイトルを保存しました`)
}
