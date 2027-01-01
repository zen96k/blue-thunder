import { fetch, setup } from "@nuxt/test-utils/e2e"
import { once } from "node:events"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"

// 本番の DB（Turso）への接続にはトークンが必要だが、他の E2E テストで使用するローカルの SQLite には不要なため、付け忘れを検知できない。
// DB の代わりに、届いたトークンを記録して常に 500 を返すサーバーを起動する
const authorizations: (string | undefined)[] = []
const databaseServer = createServer((request, response) => {
  authorizations.push(request.headers.authorization)
  response.writeHead(500).end()
}).listen(0, "127.0.0.1")
await once(databaseServer, "listening")
const { port } = databaseServer.address() as AddressInfo

afterAll(() => {
  databaseServer.close()
})

await setup({
  rootDir: join(import.meta.dirname, "../../../.."),
  env: {
    NUXT_DATABASE_URL: `http://127.0.0.1:${port}`,
    NUXT_DATABASE_AUTH_TOKEN: "test-token",
  },
})

describe("DB へのアクセス", () => {
  it("記事を取得するときに、環境変数で指定したトークンを付ける", async () => {
    // Act
    const response = await fetch("/api/articles")

    // Assert: DB の代わりのサーバーが 500 を返すため、API も 500 を返す
    expect(response.status).toBe(500)
    expect(authorizations[0]).toBe("Bearer test-token")
  })
})
