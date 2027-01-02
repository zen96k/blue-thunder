import {
  parseArticleId,
  type Article,
} from "../../server/articles/domain/article.ts"
import { parseSourceId } from "../../server/articles/domain/source.ts"

const SAVED_AT = new Date("2026-12-20T00:00:00.000Z")

// 保存済みの記事を作成する。
// テストの結果に影響する値だけを指定する
export const buildArticle = (values: Partial<Article> = {}): Article => ({
  id: parseArticleId({ id: 1 }),
  sourceId: parseSourceId({ id: 1 }),
  url: "https://qiita.com/alice/items/1",
  isLinkBroken: false,
  title: "記事",
  searchTitle: "記事",
  author: "alice",
  publishedAt: new Date("2026-12-01T00:00:00.000Z"),
  createdAt: SAVED_AT,
  updatedAt: SAVED_AT,
  checkedAt: SAVED_AT,
  ...values,
})
