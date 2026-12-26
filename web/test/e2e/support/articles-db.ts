import { migrate } from "drizzle-orm/libsql/migrator"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createDb } from "../../../server/database/client.ts"
import { articles } from "../../../server/database/schema/articles.ts"
import { sources } from "../../../server/database/schema/sources.ts"

type Db = ReturnType<typeof createDb>

type ArticleSeed = {
  slug?: "qiita" | "zenn"
  title: string
  author?: string | null
  publishedAt?: Date | null
}

const FETCHED_AT = new Date("2026-12-20T00:00:00.000Z")
export const ARTICLE_ORIGIN = "https://example.com"

// テスト専用の一時的な SQLite を作成し、マイグレーションを適用する
export const createArticlesDb = async () => {
  const directory = await mkdtemp(join(tmpdir(), "blue-thunder-e2e-"))
  const databaseUrl = `file:${join(directory, "db.sqlite")}`
  const db = createDb({ url: databaseUrl, authToken: undefined })
  await migrate(db, {
    migrationsFolder: join(
      import.meta.dirname,
      "../../../server/database/migrations",
    ),
  })

  const removeDb = async () => {
    db.$client.close()
    await rm(directory, { recursive: true, force: true })
  }

  return { db, databaseUrl, removeDb }
}

export const deleteArticles = async ({ db }: { db: Db }) => {
  await db.delete(articles)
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
        sourceId: sourceIds[seed.slug ?? "qiita"]!,
        url: `${ARTICLE_ORIGIN}/articles/${index + 1}`,
        title: seed.title,
        author: seed.author === undefined ? "alice" : seed.author,
        publishedAt:
          seed.publishedAt === undefined
            ? new Date("2026-12-01T00:00:00.000Z")
            : seed.publishedAt,
        createdAt: FETCHED_AT,
        updatedAt: FETCHED_AT,
        lastFetchedAt: FETCHED_AT,
      })),
    )
}

// 投稿日時が 1 日ずつ古くなる記事を count 件作成する。タイトルの番号が新しい順の位置と一致する
export const buildDatedSeeds = ({ count }: { count: number }) =>
  Array.from({ length: count }, (_, index) => ({
    title: `記事 ${index + 1}`,
    publishedAt: new Date(Date.UTC(2026, 11, 20 - index)),
  }))

export const buildTitles = ({ from, to }: { from: number; to: number }) =>
  Array.from({ length: to - from + 1 }, (_, index) => `記事 ${from + index}`)
