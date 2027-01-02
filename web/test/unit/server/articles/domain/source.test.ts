import { describe, expect, it } from "vitest"
import { parseSourceId } from "../../../../../server/articles/domain/source.ts"

describe("parseSourceId", () => {
  it("正の整数を、そのまま ID とする", () => {
    // Act
    const id = parseSourceId({ id: 1 })

    // Assert
    expect(id).toBe(1)
  })

  it("0 であれば、例外を送出する", () => {
    // Act
    const act = () => parseSourceId({ id: 0 })

    // Assert
    expect(act).toThrow("取得先の ID が正しくありません: 0")
  })

  it("小数であれば、例外を送出する", () => {
    // Act
    const act = () => parseSourceId({ id: 1.5 })

    // Assert
    expect(act).toThrow("取得先の ID が正しくありません: 1.5")
  })
})
