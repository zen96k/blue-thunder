import { listArticles } from "../articles/application/list-articles.ts"

/**
 * クエリの keyword をタイトルに含み、source で指定した取得先の記事のうち、page で指定したページの一覧を返す。
 * keyword が未指定・不正の場合は検索せず、source が未指定・不正の場合は全ての取得先を対象とし、page が未指定・不正・範囲外の場合は 1 ページ目を返す。
 * 1 ページの件数は pageSize で指定し、未指定・不正の場合は 20 件とする。
 */
export default defineEventHandler(async (event) => {
  // 値の検証は listArticles に委ね、不正な値でもエラーにしない
  const { keyword, source, page, pageSize } = getQuery(event)
  return await listArticles({ db: useDb(), keyword, source, page, pageSize })
})
