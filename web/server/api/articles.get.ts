import { listArticles } from "../articles/list-articles.ts"

/** クエリの page で指定したページの記事一覧を返す。page が未指定・不正・範囲外のときは 1 ページ目を返す。 */
export default defineEventHandler(async (event) => {
  // ページ番号の検証は listArticles に任せ、不正な値でもエラーにせず 1 ページ目を返す
  return await listArticles({ db: useDb(), page: getQuery(event).page })
})
