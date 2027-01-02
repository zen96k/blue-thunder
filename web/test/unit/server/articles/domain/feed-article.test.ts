import { describe, expect, it } from "vitest"
import {
  MissingTitle,
  MissingUrl,
  parseFeedItem,
  removeDuplicateArticles,
} from "../../../../../server/articles/domain/feed-article.ts"

const BASE_URL = "https://qiita.com/popular-items/feed.atom"
const FEED_ITEM = {
  url: "https://qiita.com/alice/items/1?utm_source=feed",
  title: " 記事 1 ",
  author: "alice",
  publishedAt: new Date("2026-12-01T00:00:00.000Z"),
}

describe("parseFeedItem", () => {
  it("URL とタイトルを整形し、著者と投稿日時はそのまま返す", () => {
    // Act
    const feedArticle = parseFeedItem({ item: FEED_ITEM, baseUrl: BASE_URL })

    // Assert
    expect(feedArticle.unwrap()).toEqual({
      ...FEED_ITEM,
      url: "https://qiita.com/alice/items/1",
      title: "記事 1",
    })
  })

  it("URL もタイトルもなければ、先に検査する URL の不備を返す", () => {
    // Act
    const feedArticle = parseFeedItem({
      item: { ...FEED_ITEM, url: null, title: null },
      baseUrl: BASE_URL,
    })

    // Assert
    expect(feedArticle.isErr() && feedArticle.error).toBeInstanceOf(MissingUrl)
  })

  it("タイトルがなく URL の形式も正しくなければ、先に検査するタイトルの不備を返す", () => {
    // Act
    const feedArticle = parseFeedItem({
      item: { ...FEED_ITEM, url: "https://[", title: null },
      baseUrl: BASE_URL,
    })

    // Assert
    expect(feedArticle.isErr() && feedArticle.error).toBeInstanceOf(
      MissingTitle,
    )
  })
})

describe("removeDuplicateArticles", () => {
  it("URL が同じ記事を、最初に出現した位置で、最後の記事に集約する", () => {
    // Arrange
    const buildFeedArticle = ({ url, title }: { url: string; title: string }) =>
      parseFeedItem({
        item: { ...FEED_ITEM, url, title },
        baseUrl: BASE_URL,
      }).unwrap()
    const first = buildFeedArticle({ url: "/1", title: "前の記事" })
    const other = buildFeedArticle({ url: "/2", title: "別の記事" })
    const last = buildFeedArticle({ url: "/1", title: "後の記事" })

    // Act
    const feedArticles = removeDuplicateArticles({
      feedArticles: [first, other, last],
    })

    // Assert
    expect(feedArticles).toEqual([last, other])
  })
})
