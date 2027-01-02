import { describe, expect, it } from "vitest"
import { parseArticleTitle } from "../../../../../server/articles/domain/article-title.ts"

describe("parseArticleTitle", () => {
  it("前後の空白を除き、途中の空白は維持する", () => {
    // Act
    const title = parseArticleTitle({ text: " Vue 入門\n" })

    // Assert
    expect(title).toBe("Vue 入門")
  })

  it("空白だけの文字列は、null とする", () => {
    // Act
    const title = parseArticleTitle({ text: " 　\n" })

    // Assert
    expect(title).toBeNull()
  })

  it("値がなければ、null とする", () => {
    // Act
    const title = parseArticleTitle({ text: null })

    // Assert
    expect(title).toBeNull()
  })
})
