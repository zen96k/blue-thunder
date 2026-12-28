import { url } from "@nuxt/test-utils/e2e"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { openPage, type Page } from "./support/page.ts"
import { setupApp } from "./support/setup-app.ts"
import { ERROR_MESSAGE, ERROR_PATH } from "./support/throw-error-plugin.ts"

await setupApp({
  browser: true,
  plugins: [join(import.meta.dirname, "support/throw-error-plugin.ts")],
})

describe("エラー画面", () => {
  let page: Page

  const clickHomeLink = async () => {
    await page.getByRole("link", { name: "ホームに戻る" }).click()
    await page.getByRole("heading", { name: "記事一覧" }).waitFor()
  }

  afterEach(async () => {
    await page.close()
  })

  describe("存在しない URL", () => {
    it("ページが見つからない旨を日本語で表示する", async () => {
      // Act
      page = await openPage({ path: "/nothing" })

      // Assert
      expect(await page.getByRole("heading").innerText()).toBe(
        "ページが見つかりません",
      )
      expect(
        await page.getByText("URL が正しいか確認してください").isVisible(),
      ).toBe(true)
    })

    it("ステータスコード 404 を返す", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const response = await page.goto(url("/nothing"))

      // Assert
      expect(response!.status()).toBe(404)
    })

    it("ホーム画面へのリンクを選択すると、ホーム画面を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/nothing" })

      // Act
      await clickHomeLink()

      // Assert
      expect(page.url()).toBe(url("/"))
    })
  })

  describe("予期しないエラー", () => {
    it("エラーが発生した旨を日本語で表示する", async () => {
      // Act
      page = await openPage({ path: ERROR_PATH })

      // Assert
      expect(await page.getByRole("heading").innerText()).toBe(
        "エラーが発生しました",
      )
      expect(
        await page
          .getByText("時間をおいて再度アクセスしてください")
          .isVisible(),
      ).toBe(true)
    })

    it("エラーの詳細を応答に含めない", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const response = await page.goto(url(ERROR_PATH))

      // Assert
      expect(await response!.text()).not.toContain(ERROR_MESSAGE)
    })

    it("ステータスコード 500 を返す", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const response = await page.goto(url(ERROR_PATH))

      // Assert
      expect(response!.status()).toBe(500)
    })

    it("ホーム画面へのリンクを選択すると、ホーム画面を表示する", async () => {
      // Arrange
      page = await openPage({ path: ERROR_PATH })

      // Act
      await clickHomeLink()

      // Assert
      expect(page.url()).toBe(url("/"))
    })
  })
})
