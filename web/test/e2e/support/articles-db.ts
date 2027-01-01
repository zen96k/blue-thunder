import { eq, sql } from "drizzle-orm"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { normalizeSearchText } from "../../../server/articles/normalize-search-text.ts"
import type { Db } from "../../../server/database/client.ts"
import { articles } from "../../../server/database/schema/articles.ts"
import { sources } from "../../../server/database/schema/sources.ts"
import { createMigratedDb } from "../../support/create-migrated-db.ts"

type ArticleSeed = {
  sourceSlug?: "qiita" | "zenn"
  title: string
  isLinkBroken?: boolean
  author?: string | null
  publishedAt?: Date | null
}

const FETCHED_AT = new Date("2026-12-20T00:00:00.000Z")
export const ARTICLE_ORIGIN = "https://example.com"

// テスト専用の一時的な SQLite を作成し、マイグレーションを適用する
export const createArticlesDb = async () => {
  const directory = await mkdtemp(join(tmpdir(), "blue-thunder-e2e-"))
  const databaseUrl = `file:${join(directory, "db.sqlite")}`
  const db = await createMigratedDb({ url: databaseUrl })
  // 既定では、アプリの読み取りとテストの書き込みが重なるとロックのエラーになるため、同時に実行できる WAL モードにする
  await db.run(sql`PRAGMA journal_mode = WAL`)

  const removeDb = async () => {
    db.$client.close()
    await rm(directory, { recursive: true, force: true })
  }

  return { db, databaseUrl, removeDb }
}

export const deleteArticles = async ({ db }: { db: Db }) => {
  await db.delete(articles)
}

// 記事の取得を失敗させるため、記事のテーブルの名前を変更する。
// restoreArticlesTable で元に戻す
export const hideArticlesTable = async ({ db }: { db: Db }) => {
  await db.run(sql`ALTER TABLE articles RENAME TO hidden_articles`)
}

// テストの途中で元に戻した場合にも後処理として呼び出せるよう、名前を変更していなければ何もしない
export const restoreArticlesTable = async ({ db }: { db: Db }) => {
  const hiddenTables = await db.all(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'hidden_articles'`,
  )
  if (hiddenTables.length > 0) {
    await db.run(sql`ALTER TABLE hidden_articles RENAME TO articles`)
  }
}

export const insertArticles = async ({
  db,
  seeds,
}: {
  db: Db
  seeds: ArticleSeed[]
}) => {
  const sourceIds = Object.fromEntries(
    (await db.select().from(sources)).map((source) => [source.slug, source.id]),
  )
  await db
    .insert(articles)
    .values(
      seeds.map((seed, index) => ({
        sourceId: sourceIds[seed.sourceSlug ?? "qiita"]!,
        url: `${ARTICLE_ORIGIN}/articles/${index + 1}`,
        isLinkBroken: seed.isLinkBroken ?? false,
        title: seed.title,
        searchTitle: normalizeSearchText({ text: seed.title }),
        author: seed.author === undefined ? "alice" : seed.author,
        publishedAt:
          seed.publishedAt === undefined
            ? new Date("2026-12-01T00:00:00.000Z")
            : seed.publishedAt,
        createdAt: FETCHED_AT,
        updatedAt: FETCHED_AT,
        checkedAt: FETCHED_AT,
      })),
    )
}

export const restoreBrokenArticle = async ({
  db,
  title,
}: {
  db: Db
  title: string
}) => {
  await db
    .update(articles)
    .set({ isLinkBroken: false })
    .where(eq(articles.title, title))
}

// 投稿日時が 1 日ずつ古くなる記事を count 件作成する。
// タイトルの番号が新しい順の位置と一致する
export const buildDatedSeeds = ({ count }: { count: number }) =>
  Array.from({ length: count }, (_, index) => ({
    title: `記事 ${index + 1}`,
    publishedAt: new Date(Date.UTC(2026, 11, 20 - index)),
  }))

// Qiita と Zenn の記事を、指定した件数ずつ作成する。
// タイトルの番号は、取得先ごとの新しい順の位置と一致する
export const buildSeedsOfEachSource = ({
  qiitaCount,
  zennCount,
}: {
  qiitaCount: number
  zennCount: number
}): ArticleSeed[] => [
  ...buildDatedSeeds({ count: qiitaCount }).map((seed) => ({
    ...seed,
    sourceSlug: "qiita" as const,
    title: `Qiita の${seed.title}`,
  })),
  ...buildDatedSeeds({ count: zennCount }).map((seed) => ({
    ...seed,
    sourceSlug: "zenn" as const,
    title: `Zenn の${seed.title}`,
  })),
]

export const buildTitles = ({ from, to }: { from: number; to: number }) =>
  Array.from({ length: to - from + 1 }, (_, index) => `記事 ${from + index}`)

export const buildSourceTitles = ({
  name,
  from,
  to,
}: {
  name: string
  from: number
  to: number
}) => buildTitles({ from, to }).map((title) => `${name} の${title}`)
