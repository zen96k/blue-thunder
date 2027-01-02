import { Result } from "better-result"
import type { Db } from "../../database/client.ts"
import {
  buildArticlesToSave,
  parseFeedItem,
  removeDuplicateArticles,
  type ExclusionError,
  type FeedArticle,
} from "../domain/feed-article.ts"
import type { Source } from "../domain/source.ts"
import {
  listArticlesByUrls,
  saveArticles,
} from "../infrastructure/article-repository.ts"
import { fetchFeed } from "../infrastructure/fetch-feed.ts"
import { listSources } from "../infrastructure/source-repository.ts"

/** 除外の理由を、ログに出力する文言に変換する。 */
const formatExclusionReason = ({ error }: { error: ExclusionError }) =>
  error.match({
    MissingUrl: () => "URL がない",
    MissingTitle: () => "タイトルがない",
    MalformedUrl: () => "URL の形式が正しくない",
    UnsupportedProtocol: () => "URL が http://・https:// で始まらない",
  })

/**
 * 除外した項目の件数を、理由別の内訳を付けてログに出力する。
 * 除外した項目がない場合は出力しない。
 */
const logExclusions = ({
  source,
  exclusionErrors,
}: {
  source: Source
  exclusionErrors: ExclusionError[]
}) => {
  if (exclusionErrors.length === 0) {
    return
  }
  const details = [
    ...Map.groupBy(exclusionErrors, (error) =>
      formatExclusionReason({ error }),
    ),
  ]
    .map(([reason, group]) => `${reason}: ${group.length} 件`)
    .join("、")
  console.warn(
    `${source.slug}: ${exclusionErrors.length} 件を除外しました（${details}）`,
  )
}

/** フィードの記事のうち、新しい記事と値が変わった記事を保存する。 */
const saveFeedArticles = async ({
  db,
  source,
  feedArticles,
  fetchedAt,
}: {
  db: Db
  source: Source
  feedArticles: FeedArticle[]
  fetchedAt: Date
}) => {
  // 保存済みの記事を読み取ってから保存するまでに、他の処理が記事を変更しないよう、同じトランザクションで実行する
  await db.transaction(async (tx) => {
    const savedArticles = await listArticlesByUrls({
      tx,
      urls: feedArticles.map(({ url }) => url),
    })
    await saveArticles({
      tx,
      articlesToSave: buildArticlesToSave({
        sourceId: source.id,
        feedArticles,
        savedArticles,
        fetchedAt,
      }),
    })
  })
}

/**
 * 1 つの取得先のフィードを取得し、記事を DB に保存する。
 * フィードの項目がすべて除外された場合は例外を送出する。
 */
const importSource = async ({
  db,
  source,
  fetchedAt,
}: {
  db: Db
  source: Source
  fetchedAt: Date
}) => {
  const { items, baseUrl } = await fetchFeed({ source })
  const [parsedArticles, exclusionErrors] = Result.partition(
    items.map((item) => parseFeedItem({ item, baseUrl })),
  )
  const feedArticles = removeDuplicateArticles({ feedArticles: parsedArticles })
  // 保存に失敗しても除外した件数を確認できるよう、保存より前に出力する
  logExclusions({ source, exclusionErrors })
  // 全項目の除外はフィードの形式の変更などが疑われるため、0 件の成功とせずに失敗として通知する
  if (items.length > 0 && feedArticles.length === 0) {
    throw new Error("フィードの項目がすべて除外されました")
  }
  // 取り込む記事がない場合に、他の処理の書き込みを待機させないよう、トランザクションを開始しない
  if (feedArticles.length > 0) {
    await saveFeedArticles({ db, source, feedArticles, fetchedAt })
  }
  console.log(`${source.slug}: ${feedArticles.length} 件を保存しました`)
}

/**
 * すべての取得先のフィードを取得し、記事を DB に保存する。
 * 失敗した取得先があっても残りの処理を継続し、最後に例外を送出する。
 *
 * GitHub Actions からも実行するため、Nuxt の useDb() ではなく DB の接続を引数で受け取る。
 */
export const importArticles = async ({ db }: { db: Db }) => {
  const fetchedAt = new Date()
  const failedSourceSlugs: string[] = []

  for (const source of await listSources({ db })) {
    // 1 つの取得先で失敗しても、他の取得先の処理は継続する
    try {
      await importSource({ db, source, fetchedAt })
    } catch (error) {
      // 1 回にまとめるとエラーが見出しと同じ行に続くため、2 回に分けて改行する
      console.error(`${source.slug}: 取得に失敗しました`)
      console.error(error)
      failedSourceSlugs.push(source.slug)
    }
  }

  if (failedSourceSlugs.length > 0) {
    throw new Error(
      `取得に失敗した取得先があります: ${failedSourceSlugs.join(", ")}`,
    )
  }
}
