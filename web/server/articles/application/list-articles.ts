import type { Db } from "../../database/client.ts"
import {
  countListedArticles,
  listArticlePage,
  listSourceOptions,
} from "../infrastructure/article-list-queries.ts"
import {
  buildSearchWords,
  resolveKeyword,
  resolvePage,
  resolvePageSize,
} from "./list-params.ts"

/**
 * リンク切れの記事を除き、記事を投稿日時の新しい順（投稿日時のない記事は末尾）に 1 ページ分返す。
 * keyword を指定すると、空白で区切った全ての語をタイトルに含む記事に限定する。
 * keyword が不正の場合は限定せず、応答の keyword を null とする。
 * source に取得先の slug を指定すると、その取得先の記事に限定する。
 * 登録された slug と完全に一致しない場合は限定せず、応答の source を null とする。
 * pageSize が未指定または不正の場合は既定の件数を適用し、応答の pageSize には実際に適用した件数を格納する。
 * ページ番号が不正または範囲外の場合は 1 ページ目を返し、応答の page には実際に返したページ番号を格納する。
 */
export const listArticles = async ({
  db,
  keyword,
  source,
  page,
  pageSize,
}: {
  db: Db
  keyword?: unknown
  source?: unknown
  page: unknown
  pageSize?: unknown
}) => {
  const sourceOptions = await listSourceOptions({ db })
  const appliedSource = sourceOptions.find(({ slug }) => slug === source)
  const appliedKeyword = resolveKeyword({ keyword })
  const filter = {
    words:
      appliedKeyword === null
        ? []
        : buildSearchWords({ keyword: appliedKeyword }),
    sourceId: appliedSource?.id ?? null,
  }

  const total = await countListedArticles({ db, filter })
  const appliedPageSize = resolvePageSize({ pageSize })
  // 記事が 0 件でも 1 ページ目は存在するものとし、範囲外の判定で 1 ページ目に戻せるようにする
  const pageCount = Math.max(1, Math.ceil(total / appliedPageSize))
  const appliedPage = resolvePage({ page, pageCount })
  const listedArticles = await listArticlePage({
    db,
    filter,
    page: appliedPage,
    pageSize: appliedPageSize,
  })

  return {
    keyword: appliedKeyword,
    source: appliedSource?.slug ?? null,
    sources: sourceOptions.map(({ slug, name }) => ({ slug, name })),
    page: appliedPage,
    pageSize: appliedPageSize,
    total,
    articles: listedArticles.map((article) => ({
      ...article,
      publishedAt: article.publishedAt?.toISOString() ?? null,
    })),
  }
}
