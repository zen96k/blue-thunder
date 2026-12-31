import { describe, expect, it } from "vitest"
import { normalizeSearchText } from "../../../../server/articles/normalize-search-text.ts"

describe("normalizeSearchText", () => {
  it("全角の英字・数字・記号を、半角に統一する", () => {
    // Act
    const text = normalizeSearchText({ text: "ａｉ１００％" })

    // Assert
    expect(text).toBe("ai100%")
  })

  it("英字の大文字を、小文字に統一する", () => {
    // Act
    const text = normalizeSearchText({ text: "Vue ＶＵＥ" })

    // Assert
    expect(text).toBe("vue vue")
  })

  it("カタカナを、ひらがなに統一し、長音はそのまま維持する", () => {
    // Act
    const text = normalizeSearchText({ text: "データ ァヶヴヽヾ" })

    // Assert
    expect(text).toBe("でーた ぁゖゔゝゞ")
  })

  it("半角のカタカナを、濁点と結合してひらがなに統一する", () => {
    // Act
    const text = normalizeSearchText({ text: "ﾃﾞｰﾀ" })

    // Assert
    expect(text).toBe("でーた")
  })

  it("丸で囲んだ数字を、通常の数字に統一する", () => {
    // Act
    const text = normalizeSearchText({ text: "①" })

    // Assert
    expect(text).toBe("1")
  })

  it("濁点の有無は統一しない", () => {
    // Act
    const text = normalizeSearchText({ text: "ハバパ" })

    // Assert
    expect(text).toBe("はばぱ")
  })

  it("漢字は変換しない", () => {
    // Act
    const text = normalizeSearchText({ text: "入門" })

    // Assert
    expect(text).toBe("入門")
  })
})
