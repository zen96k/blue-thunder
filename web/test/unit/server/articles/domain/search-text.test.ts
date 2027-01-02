import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import { normalizeSearchText } from "../../../../../server/articles/domain/search-text.ts"

const buildCharacters = ({ first, last }: { first: string; last: string }) =>
  Array.from(
    { length: last.charCodeAt(0) - first.charCodeAt(0) + 1 },
    (_, index) => String.fromCharCode(first.charCodeAt(0) + index),
  )

const HIRAGANA = buildCharacters({ first: "ぁ", last: "ゖ" })
const KATAKANA = [...buildCharacters({ first: "ァ", last: "ヺ" }), "ー"]
const ALPHANUMERICS = [
  ...buildCharacters({ first: "0", last: "9" }),
  ...buildCharacters({ first: "A", last: "Z" }),
  ...buildCharacters({ first: "a", last: "z" }),
]
const KANJI = buildCharacters({ first: "\u4e00", last: "\u9fff" })

// 単独の濁点（゛）や合字（ゟ）などは、変換で文字数が変わり、以下の性質が成立しないため含めない
const searchableText = fc.string({
  unit: fc.oneof(
    fc.constantFrom(...HIRAGANA),
    fc.constantFrom(...KATAKANA),
    fc.constantFrom(...ALPHANUMERICS),
    fc.constantFrom(...KANJI),
  ),
})

// ひらがなはカタカナに、英数字は全角の大文字に変換する
const convertNotation = ({ text }: { text: string }) =>
  text
    .replace(/[ぁ-ゖ]/g, (character) =>
      String.fromCharCode(character.charCodeAt(0) + 0x60),
    )
    .replace(/[0-9A-Za-z]/g, (character) =>
      String.fromCharCode(character.toUpperCase().charCodeAt(0) + 0xfee0),
    )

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
  test.prop({ text: searchableText })(
    "ひらがな・カタカナ・漢字・英数字は、表記を変えても同じ文字列になる",
    ({ text }) => {
      // Act
      const normalizedText = normalizeSearchText({
        text: convertNotation({ text }),
      })

      // Assert
      expect(normalizedText).toBe(normalizeSearchText({ text }))
    },
  )

  test.prop({ text: searchableText })(
    "統一した文字列を再度統一しても、変化しない",
    ({ text }) => {
      // Arrange
      const normalizedText = normalizeSearchText({ text })

      // Act
      const normalizedAgain = normalizeSearchText({ text: normalizedText })

      // Assert
      expect(normalizedAgain).toBe(normalizedText)
    },
  )

  test.prop({
    before: searchableText,
    keyword: searchableText,
    after: searchableText,
  })(
    "タイトルの一部をキーワードにすると、統一した後のタイトルにも同じ位置に含まれる",
    ({ before, keyword, after }) => {
      // Act
      const searchTitle = normalizeSearchText({
        text: before + keyword + after,
      })

      // Assert
      expect(
        searchTitle.slice(before.length, before.length + keyword.length),
      ).toBe(normalizeSearchText({ text: keyword }))
    },
  )
})
