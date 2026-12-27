import { url } from "@nuxt/test-utils/e2e"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  buildDatedSeeds,
  buildTitles,
  insertArticles,
} from "../support/articles-db.ts"
import {
  listTitles,
  openPage,
  waitForCurrentPage,
  type ColorScheme,
  type Page,
} from "../support/page.ts"
import { setupApp } from "../support/setup-app.ts"

type ThemeLabel = "システム" | "ライト" | "ダーク"

const { db } = await setupApp({ browser: true })

describe("共通のレイアウト", () => {
  let page: Page

  afterEach(async () => {
    await page.close()
  })

  describe("ヘッダー", () => {
    const getAppNameLink = () =>
      page
        .getByRole("banner")
        .getByRole("link", { name: "blue-thunder", exact: true })

    beforeEach(async () => {
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
    })

    it("アプリ名を表示する", async () => {
      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await getAppNameLink().isVisible()).toBe(true)
    })

    it("2 ページ目でアプリ名を選択すると、1 ページ目の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?page=2" })

      // Act
      await getAppNameLink().click()

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 1, to: 20 }),
      )
      expect(page.url()).toBe(url("/"))
    })
  })

  describe("テーマの切り替え", () => {
    const readTheme = async (): Promise<ColorScheme> =>
      (await page.locator("html.dark").count()) === 1 ? "dark" : "light"

    const selectTheme = async ({ label }: { label: ThemeLabel }) => {
      await page.getByRole("banner").getByLabel("テーマ").click()
      await page.getByRole("option", { name: label, exact: true }).click()
    }

    it("選択を保存していない場合に、OS の設定がライトであれば、ライトで表示する", async () => {
      // Act
      page = await openPage({ path: "/", colorScheme: "light" })

      // Assert
      expect(await readTheme()).toBe("light")
    })

    it("選択を保存していない場合に、OS の設定がダークであれば、ダークで表示する", async () => {
      // Act
      page = await openPage({ path: "/", colorScheme: "dark" })

      // Assert
      expect(await readTheme()).toBe("dark")
    })

    it("OS の設定がライトの場合に、ダークを選択すると、ダークで表示する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "light" })

      // Act
      await selectTheme({ label: "ダーク" })

      // Assert
      await expect.poll(readTheme).toBe("dark")
    })

    it("OS の設定がダークの場合に、ライトを選択すると、ライトで表示する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "dark" })

      // Act
      await selectTheme({ label: "ライト" })

      // Assert
      await expect.poll(readTheme).toBe("light")
    })

    it("システムを選択すると、OS の設定に応じたテーマで表示し、設定の変更にも追従する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "light" })
      await selectTheme({ label: "ダーク" })
      await expect.poll(readTheme).toBe("dark")

      // Act
      await selectTheme({ label: "システム" })

      // Assert
      await expect.poll(readTheme).toBe("light")
      await page.emulateMedia({ colorScheme: "dark" })
      await expect.poll(readTheme).toBe("dark")
    })

    it("再読み込みすると、選択したテーマで表示する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "light" })
      await selectTheme({ label: "ダーク" })
      await expect.poll(readTheme).toBe("dark")

      // Act
      await page.reload({ waitUntil: "load" })

      // Assert
      expect(await readTheme()).toBe("dark")
      await page
        .getByRole("banner")
        .getByRole("button", { name: "テーマ ダーク", exact: true })
        .waitFor()
    })
  })
})
