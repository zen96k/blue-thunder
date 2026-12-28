import { describe, expect, it } from "vitest"
import { createDb } from "../../../../server/database/client.ts"

describe("createDb", () => {
  it("接続先が設定されていなければ、設定がない旨の例外を送出する", () => {
    // Arrange
    const url = undefined

    // Act
    const act = () => createDb({ url, authToken: undefined })

    // Assert
    expect(act).toThrow("NUXT_DATABASE_URL が設定されていません")
  })
})
