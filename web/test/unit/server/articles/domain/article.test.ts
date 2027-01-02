import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import { parseArticleTitle } from "../../../../../server/articles/domain/article-title.ts"
import {
  applyFetchedDetails,
  parseArticleId,
} from "../../../../../server/articles/domain/article.ts"
import { buildArticle } from "../../../../support/build-article.ts"

const NO_DETAILS = { title: null, author: null, publishedAt: null }

describe("parseArticleId", () => {
  it("正の整数を、そのまま ID とする", () => {
    // Act
    const id = parseArticleId({ id: 1 })

    // Assert
    expect(id).toBe(1)
  })

  it("0 であれば、例外を送出する", () => {
    // Act
    const act = () => parseArticleId({ id: 0 })

    // Assert
    expect(act).toThrow("記事の ID が正しくありません: 0")
  })

  it("小数であれば、例外を送出する", () => {
    // Act
    const act = () => parseArticleId({ id: 1.5 })

    // Assert
    expect(act).toThrow("記事の ID が正しくありません: 1.5")
  })
})

describe("applyFetchedDetails", () => {
  it("タイトルが変わったら、検索用のタイトルを再計算する", () => {
    // Arrange
    const article = buildArticle({ searchTitle: "古い値" })
    const fetched = {
      ...NO_DETAILS,
      title: parseArticleTitle({ text: "Ｖｕｅ 入門" }),
    }

    // Act
    const applied = applyFetchedDetails({ article, fetched })

    // Assert
    expect(applied.details.searchTitle).toBe("vue 入門")
  })

  it("著者だけが変わったら、検索用のタイトルを再計算しない", () => {
    // Arrange
    const article = buildArticle({ searchTitle: "古い値" })

    // Act
    const applied = applyFetchedDetails({
      article,
      fetched: { ...NO_DETAILS, author: "bob" },
    })

    // Assert
    expect(applied).toEqual({
      details: {
        title: "記事",
        searchTitle: "古い値",
        author: "bob",
        publishedAt: article.publishedAt,
      },
      hasChangedValue: true,
    })
  })

  it("投稿日時がない記事の投稿日時が 1970 年 1 月 1 日 0 時であれば、値の変更とする", () => {
    // Arrange
    const article = buildArticle({ publishedAt: null })
    const publishedAt = new Date(0)

    // Act
    const applied = applyFetchedDetails({
      article,
      fetched: { ...NO_DETAILS, publishedAt },
    })

    // Assert
    expect(applied.details.publishedAt).toEqual(publishedAt)
    expect(applied.hasChangedValue).toBe(true)
  })

  const text = fc.constantFrom("記事 A", "記事 B", "Ｃ")
  const date = fc.integer({ min: -3_000, max: 3_000 }).map((ms) => new Date(ms))

  test.prop({
    saved: fc.record({
      title: text,
      author: fc.option(text),
      publishedAt: fc.option(date),
    }),
    fetched: fc.record({
      title: fc.option(
        text.map((title) => parseArticleTitle({ text: title })!),
      ),
      author: fc.option(text),
      publishedAt: fc.option(date),
    }),
  })(
    "取得できた項目だけを反映し、保存する値が変わった場合だけ、値の変更とする",
    ({ saved, fetched }) => {
      // Arrange: DB に保存した投稿日時は、秒未満を含まない
      const article = buildArticle({
        ...saved,
        publishedAt:
          saved.publishedAt &&
          new Date(saved.publishedAt.setUTCMilliseconds(0)),
      })

      // Act
      const { details, hasChangedValue } = applyFetchedDetails({
        article,
        fetched,
      })

      // Assert
      expect(details).toMatchObject({
        title: fetched.title ?? article.title,
        author: fetched.author ?? article.author,
        publishedAt: fetched.publishedAt ?? article.publishedAt,
      })
      const publishedAt = details.publishedAt && new Date(details.publishedAt)
      publishedAt?.setUTCMilliseconds(0)
      expect(hasChangedValue).toBe(
        JSON.stringify([details.title, details.author, publishedAt]) !==
          JSON.stringify([article.title, article.author, article.publishedAt]),
      )
    },
  )
})
