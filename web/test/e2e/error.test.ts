import { url } from "@nuxt/test-utils/e2e"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { openPage, type Page } from "./support/page.ts"
import { setupApp } from "./support/setup-app.ts"
import { ERROR_MESSAGE, ERROR_PATH } from "./support/throw-error-plugin.ts"

await setupApp({
  plugins: [join(import.meta.dirname, "support/throw-error-plugin.ts")],
})

describe("エラー画面", () => {
  let page: Page

  const clickHomeLink = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(url("/")),
      page.getByRole("link", { name: "ホームに戻る" }).click(),
    ])
    expect(response.status()).toBe(200)
    await page.getByRole("heading", { name: "記事一覧" }).waitFor()
  }

  // 本文の表示項目を、画面に表示される順の文字列の配列で返す
  const listMainTexts = async () =>
    (await page.getByRole("main").innerText())
      .split("\n")
      .filter((text) => text !== "")

  afterEach(async () => {
    await page.close()
  })

  describe("存在しない URL", () => {
    it("ページが見つからない旨・案内・ホーム画面へのリンクだけを日本語で表示する", async () => {
      // Act
      page = await openPage({ path: "/nothing", statuses: [404] })

      // Assert
      expect(await page.getByRole("heading").innerText()).toBe(
        "ページが見つかりません",
      )
      expect(await listMainTexts()).toEqual([
        "ページが見つかりません",
        "URL が正しいか確認してください",
        "ホームに戻る",
      ])
    })

    // エラー画面は app.vue を経由せず、共通のレイアウトと言語を個別に指定しているため確認する
    it("共通のヘッダーとフッターを表示し、テーマの選択欄を日本語で表示する", async () => {
      // Act
      page = await openPage({ path: "/nothing", statuses: [404] })

      // Assert
      const header = page.getByRole("banner")
      await header
        .getByRole("button", { name: "テーマ システム", exact: true })
        .waitFor()
      expect(
        await header
          .getByRole("link", { name: "blue-thunder", exact: true })
          .isVisible(),
      ).toBe(true)
      expect(await page.getByRole("contentinfo").isVisible()).toBe(true)
    })

    it("ステータスコード 404 を返す", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const response = await page.goto(url("/nothing"))

      // Assert
      expect(response!.status()).toBe(404)
    })

    it("OGP を設定しない", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const response = await page.goto(url("/nothing"))

      // Assert
      expect(response!.status()).toBe(404)
      expect(await response!.text()).not.toContain('property="og:')
    })

    it("ホーム画面へのリンクを選択すると、ホーム画面を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/nothing", statuses: [404] })

      // Act
      await clickHomeLink()

      // Assert
      expect(page.url()).toBe(url("/"))
    })
  })

  describe("予期しないエラー", () => {
    it("エラーが発生した旨・案内・ホーム画面へのリンクだけを日本語で表示する", async () => {
      // Act
      page = await openPage({ path: ERROR_PATH, statuses: [500] })

      // Assert
      expect(await page.getByRole("heading").innerText()).toBe(
        "エラーが発生しました",
      )
      expect(await listMainTexts()).toEqual([
        "エラーが発生しました",
        "時間をおいて再度アクセスしてください",
        "ホームに戻る",
      ])
    })

    it("エラーの詳細を応答に含めない", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const response = await page.goto(url(ERROR_PATH))

      // Assert
      expect(response!.status()).toBe(500)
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

    it("ホーム画面へのリンクを選択すると、画面を再読み込みしてホーム画面を表示する", async () => {
      // Arrange: 再読み込みで失われる値を設定する
      page = await openPage({ path: ERROR_PATH, statuses: [500] })
      await page.evaluate("window.isNotReloaded = true")

      // Act
      await clickHomeLink()

      // Assert
      expect(page.url()).toBe(url("/"))
      expect(await page.evaluate("window.isNotReloaded")).toBeUndefined()
    })
  })
})
