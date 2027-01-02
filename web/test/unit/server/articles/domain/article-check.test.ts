import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import {
  applyArticleCheck,
  getAbortReason,
  isPageFormatChanged,
  type CheckResult,
} from "../../../../../server/articles/domain/article-check.ts"
import { parseArticleTitle } from "../../../../../server/articles/domain/article-title.ts"
import { buildArticle } from "../../../../support/build-article.ts"

const CHECKED_AT = new Date("2027-01-01T00:00:00.000Z")
const COMPLETE_PAGE = {
  title: parseArticleTitle({ text: "記事" }),
  author: "alice",
  publishedAt: new Date("2026-12-01T00:00:00.000Z"),
}
const FOUND: CheckResult = { outcome: "found", page: COMPLETE_PAGE }
const INCOMPLETE: CheckResult = {
  outcome: "found",
  page: { ...COMPLETE_PAGE, author: null },
}
const BROKEN: CheckResult = { outcome: "broken" }
const RATE_LIMITED: CheckResult = { outcome: "rateLimited" }
const FAILED: CheckResult = { outcome: "failed", reason: "HTTP 500" }

describe("getAbortReason", () => {
  it("確認の結果がなければ、中止しない", () => {
    // Act
    const abortReason = getAbortReason({ results: [] })

    // Assert
    expect(abortReason).toBeNull()
  })

  it("失敗が 4 件連続しても、中止しない", () => {
    // Act
    const abortReason = getAbortReason({
      results: [FOUND, FAILED, FAILED, FAILED, FAILED],
    })

    // Assert
    expect(abortReason).toBeNull()
  })

  it("失敗が 5 件連続したら、連続した失敗を理由に中止する", () => {
    // Act
    const abortReason = getAbortReason({
      results: [FOUND, FAILED, FAILED, FAILED, FAILED, FAILED],
    })

    // Assert
    expect(abortReason).toBe("consecutiveFailures")
  })

  it("直前の結果がアクセスの回数の超過であれば、失敗が連続していなくても中止する", () => {
    // Act
    const abortReason = getAbortReason({ results: [FOUND, RATE_LIMITED] })

    // Assert
    expect(abortReason).toBe("rateLimited")
  })
})

describe("applyArticleCheck", () => {
  test.prop({
    isLinkBroken: fc.boolean(),
    result: fc.constantFrom(RATE_LIMITED, FAILED),
  })(
    "リンク切れかどうかを判定できない結果では、確認日時だけを変更する",
    ({ isLinkBroken, result }) => {
      // Arrange
      const article = buildArticle({ isLinkBroken })

      // Act
      const applied = applyArticleCheck({
        article,
        result,
        checkedAt: CHECKED_AT,
      })

      // Assert
      expect(applied).toEqual({
        article: { ...article, checkedAt: CHECKED_AT },
        hasChangedValue: false,
      })
    },
  )

  it("リンク切れの判定だけが変わったら、更新日時を変更し、値の変更とはしない", () => {
    // Arrange
    const article = buildArticle()

    // Act
    const applied = applyArticleCheck({
      article,
      result: BROKEN,
      checkedAt: CHECKED_AT,
    })

    // Assert
    expect(applied).toEqual({
      article: {
        ...article,
        isLinkBroken: true,
        updatedAt: CHECKED_AT,
        checkedAt: CHECKED_AT,
      },
      hasChangedValue: false,
    })
  })
})

describe("isPageFormatChanged", () => {
  it("取得できたページがなければ、変更されていないとみなす", () => {
    // Act
    const isChanged = isPageFormatChanged({ results: [BROKEN, FAILED] })

    // Assert
    expect(isChanged).toBe(false)
  })

  it("取得できた全てのページに取得できない項目があれば、変更されたとみなす", () => {
    // Act
    const isChanged = isPageFormatChanged({
      results: [INCOMPLETE, BROKEN, INCOMPLETE],
    })

    // Assert
    expect(isChanged).toBe(true)
  })

  it("全ての項目を取得できたページが 1 件でもあれば、変更されていないとみなす", () => {
    // Act
    const isChanged = isPageFormatChanged({ results: [INCOMPLETE, FOUND] })

    // Assert
    expect(isChanged).toBe(false)
  })
})
