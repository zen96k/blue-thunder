import { parseFeed } from "@rowanmanning/feed-parser"
import type { FeedItem } from "../domain/feed-article.ts"
import type { Source } from "../domain/source.ts"

// フィードが応答しない場合に、GitHub Actions のジョブを停止させたままにしないため
const FETCH_TIMEOUT_MS = 30_000

/**
 * フィードを取得し、項目とリダイレクト後の URL を返す。
 * 取得またはパースに失敗した場合は例外を送出する。
 */
export const fetchFeed = async ({ source }: { source: Source }) => {
  const response = await fetch(source.feedUrl, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`)
  }
  const feed = parseFeed(await response.text())
  const items: FeedItem[] = feed.items.map((item) => ({
    url: item.url,
    title: item.title,
    author: item.authors[0]?.name ?? null,
    publishedAt: item.published,
  }))
  // パーサーが解決できない相対 URL の基準に使用するため、リダイレクト後の URL も返す
  return { items, baseUrl: response.url }
}
