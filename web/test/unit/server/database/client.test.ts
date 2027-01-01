import { afterEach, describe, expect, it, vi } from "vitest"
import { createDb } from "../../../../server/database/client.ts"

describe("createDb", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("接続先が設定されていなければ、設定がない旨の例外を送出する", () => {
    // Arrange
    const url = undefined

    // Act
    const act = () => createDb({ url, authToken: undefined })

    // Assert
    expect(act).toThrow("NUXT_DATABASE_URL が設定されていません")
  })

  it("トークンが空文字であれば、送信しない", async () => {
    // Arrange: 実際には通信せず、送信するトークンを記録してエラーを返す
    const authorizations: (string | null)[] = []
    vi.stubGlobal("fetch", async (request: Request) => {
      authorizations.push(request.headers.get("authorization"))
      return new Response(null, { status: 500 })
    })
    const db = createDb({ url: "https://example.com", authToken: "" })

    // Act
    const act = async () => await db.run("select 1")

    // Assert
    await expect(act).rejects.toThrow()
    expect(new Set(authorizations)).toEqual(new Set([null]))
    db.$client.close()
  })
})
