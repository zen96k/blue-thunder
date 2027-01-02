import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import { buildAppliedQuery } from "../../../../app/utils/build-applied-query.ts"

// 検索・絞り込みをせず、1 ページ目を既定の件数で表示した場合の値
const DEFAULT_VALUES = { keyword: null, source: null, page: 1, pageSize: 20 }

describe("buildAppliedQuery", () => {
  it("全ての指定が適用されていれば、全て維持する", () => {
    // Arrange
    const query = { keyword: "Vue", source: "zenn", page: "2", pageSize: "50" }

    // Act
    const appliedQuery = buildAppliedQuery({
      query,
      appliedValues: { keyword: "Vue", source: "zenn", page: 2, pageSize: 50 },
    })

    // Assert
    expect(appliedQuery).toEqual(query)
  })

  it("適用されなかった指定だけを除く", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { keyword: "Vue", source: "unknown", page: "99", pageSize: "50" },
      appliedValues: { keyword: "Vue", source: null, page: 1, pageSize: 50 },
    })

    // Assert
    expect(Object.entries(appliedQuery)).toEqual([
      ["keyword", "Vue"],
      ["pageSize", "50"],
    ])
  })

  it("全ての指定が適用されていなければ、全て除く", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { keyword: " ", source: "unknown", page: "99", pageSize: "30" },
      appliedValues: DEFAULT_VALUES,
    })

    // Assert
    expect(Object.keys(appliedQuery)).toEqual([])
  })

  it("値のない指定は、検索も絞り込みもしていない場合でも除く", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { keyword: null, source: null, page: null, pageSize: null },
      appliedValues: DEFAULT_VALUES,
    })

    // Assert
    expect(Object.keys(appliedQuery)).toEqual([])
  })

  it("複数の値の指定は、適用された値を含んでいても除く", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: {
        keyword: ["Vue", "Vue"],
        source: ["zenn", "zenn"],
        page: ["2", "2"],
        pageSize: ["50", "50"],
      },
      appliedValues: { keyword: "Vue", source: "zenn", page: 2, pageSize: 50 },
    })

    // Assert
    expect(Object.keys(appliedQuery)).toEqual([])
  })

  it("先頭に 0 が付いたページ番号は、適用されたページと同じ番号であれば、表記を変えずに維持する", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { page: "02" },
      appliedValues: { ...DEFAULT_VALUES, page: 2 },
    })

    // Assert
    expect(appliedQuery).toEqual({ page: "02" })
  })

  it("数字以外を含むページ番号は、数値に変換すると適用されたページと一致しても除く", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { page: "1e0" },
      appliedValues: DEFAULT_VALUES,
    })

    // Assert
    expect(Object.keys(appliedQuery)).toEqual([])
  })

  it("先頭に 0 が付いた件数は、数値に変換すると適用された件数と一致しても除く", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { pageSize: "020" },
      appliedValues: DEFAULT_VALUES,
    })

    // Assert
    expect(Object.keys(appliedQuery)).toEqual([])
  })

  it("記事の取得に使用しない指定は、維持する", () => {
    // Act
    const appliedQuery = buildAppliedQuery({
      query: { utm_source: "x", tag: ["a", "b"], flag: null, page: "99" },
      appliedValues: DEFAULT_VALUES,
    })

    // Assert
    expect(Object.entries(appliedQuery)).toEqual([
      ["utm_source", "x"],
      ["tag", ["a", "b"]],
      ["flag", null],
    ])
  })

  describe("任意の指定", () => {
    // 適用された値と一致する場合としない場合の両方が発生するよう、値の候補を限定する
    const queryValue = fc.constantFrom(
      "Vue",
      "zenn",
      "1",
      "01",
      "2",
      "20",
      "50",
      "",
      null,
      ["1", "20"],
    )
    const query = fc.record(
      {
        keyword: queryValue,
        source: queryValue,
        page: queryValue,
        pageSize: queryValue,
        other: queryValue,
      },
      { requiredKeys: [] },
    )
    const appliedValues = fc.record({
      keyword: fc.constantFrom("Vue", null),
      source: fc.constantFrom("zenn", null),
      page: fc.constantFrom(1, 2),
      pageSize: fc.constantFrom(20, 50),
    })

    test.prop({ query, appliedValues })(
      "適用されなかった指定を除いた後に再度除いても、変化しない",
      ({ query, appliedValues }) => {
        // Arrange
        const appliedQuery = buildAppliedQuery({ query, appliedValues })

        // Act
        const appliedQueryAgain = buildAppliedQuery({
          query: appliedQuery,
          appliedValues,
        })

        // Assert
        expect(Object.entries(appliedQueryAgain)).toEqual(
          Object.entries(appliedQuery),
        )
      },
    )

    test.prop({ query, appliedValues })(
      "指定を追加せず、残した指定の値を変更しない",
      ({ query, appliedValues }) => {
        // Arrange
        const originalQuery = structuredClone(query)

        // Act
        const appliedQuery = buildAppliedQuery({ query, appliedValues })

        // Assert
        expect(originalQuery).toMatchObject(appliedQuery)
      },
    )
  })
})
