import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import {
  MalformedUrl,
  parseArticleUrl,
  UnsupportedProtocol,
} from "../../../../../server/articles/domain/article-url.ts"

const BASE_URL = "https://qiita.com/popular-items/feed.atom"

describe("parseArticleUrl", () => {
  it("相対 URL を、基準の URL で解決する", () => {
    // Act
    const url = parseArticleUrl({ url: "/alice/items/1", baseUrl: BASE_URL })

    // Assert
    expect(url.unwrap()).toBe("https://qiita.com/alice/items/1")
  })

  it("形式が正しくない URL では、MalformedUrl を返す", () => {
    // Act
    const url = parseArticleUrl({ url: "https://[", baseUrl: BASE_URL })

    // Assert
    expect(url.isErr() && url.error).toBeInstanceOf(MalformedUrl)
  })

  it("javascript: の URL では、UnsupportedProtocol を返す", () => {
    // Act
    const url = parseArticleUrl({
      url: "javascript:alert(1)",
      baseUrl: BASE_URL,
    })

    // Assert
    expect(url.isErr() && url.error).toBeInstanceOf(UnsupportedProtocol)
  })

  test.prop({ url: fc.webUrl({ withQueryParameters: true }) })(
    "変換した URL を再度変換しても、変化しない",
    ({ url }) => {
      // Arrange
      const articleUrl = parseArticleUrl({ url, baseUrl: BASE_URL }).unwrap()

      // Act
      const articleUrlAgain = parseArticleUrl({
        url: articleUrl,
        baseUrl: BASE_URL,
      })

      // Assert
      expect(articleUrlAgain.unwrap()).toBe(articleUrl)
    },
  )

  test.prop({
    url: fc.webUrl(),
    params: fc.array(fc.stringMatching(/^[a-z]{1,5}=[a-z0-9]{0,5}$/)),
    trackingParam: fc.stringMatching(/^utm_[a-z]{1,5}=[a-z0-9]{0,5}$/),
    position: fc.nat(),
  })(
    "計測用のクエリをどの位置に追加しても、追加しない URL と同じ値に変換する",
    ({ url, params, trackingParam, position }) => {
      // Arrange
      const index = position % (params.length + 1)
      const trackedParams = params.toSpliced(index, 0, trackingParam)
      const originalUrl =
        params.length === 0 ? url : `${url}?${params.join("&")}`

      // Act
      const articleUrl = parseArticleUrl({
        url: `${url}?${trackedParams.join("&")}`,
        baseUrl: BASE_URL,
      })

      // Assert
      expect(articleUrl.unwrap()).toBe(
        parseArticleUrl({ url: originalUrl, baseUrl: BASE_URL }).unwrap(),
      )
    },
  )
})
