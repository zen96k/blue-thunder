import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import {
  buildSearchWords,
  resolvePage,
} from "../../../../../server/articles/application/resolve-list-query.ts"

describe("buildSearchWords", () => {
  it("全角と半角の空白で区切り、表記の違いを統一した語にする", () => {
    // Act
    const words = buildSearchWords({ keyword: "　Ｖｕｅ  データ　入門 " })

    // Assert
    expect(words).toEqual(["vue", "でーた", "入門"])
  })
})

describe("resolvePage", () => {
  test.prop({
    page: fc.integer({ min: -5, max: 30 }),
    pageCount: fc.integer({ min: 1, max: 20 }),
  })(
    "存在するページ番号はそのまま返し、存在しないページ番号は 1 とする",
    ({ page, pageCount }) => {
      // Arrange
      const pageNumbers = Array.from(
        { length: pageCount },
        (_, index) => index + 1,
      )

      // Act
      const appliedPage = resolvePage({ page: String(page), pageCount })

      // Assert
      expect(appliedPage).toBe(pageNumbers.includes(page) ? page : 1)
    },
  )
})
