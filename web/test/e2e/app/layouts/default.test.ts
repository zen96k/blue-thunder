import { url } from "@nuxt/test-utils/e2e"
import { afterEach, describe, expect, it } from "vitest"
import {
  buildDatedSeeds,
  buildTitles,
  insertArticles,
} from "../../support/articles-db.ts"
import {
  listTitles,
  openPage,
  waitForCurrentPage,
  type ColorScheme,
  type Page,
} from "../../support/page.ts"
import { setupApp } from "../../support/setup-app.ts"

type ThemeLabel = "システム" | "ライト" | "ダーク"

const { db } = await setupApp()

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

    it("2 ページ目でアプリ名を選択すると、1 ページ目の記事を表示する", async () => {
      // Arrange
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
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

    it("画面の下端までスクロールすると、ヘッダーを表示しない", async () => {
      // Arrange
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 20 }) })
      page = await openPage({ path: "/" })

      // Act
      await page.getByRole("contentinfo").scrollIntoViewIfNeeded()

      // Assert
      const box = await page.getByRole("banner").boundingBox()
      expect(box!.y + box!.height).toBeLessThanOrEqual(0)
    })
  })

  describe("フッター", () => {
    const getFooter = () => page.getByRole("contentinfo")

    // リンクを選択し、別のタブで開いたページの URL を返す
    const openFooterLink = async ({ name }: { name: string }) => {
      const [popup] = await Promise.all([
        page.waitForEvent("popup"),
        getFooter().getByRole("link", { name, exact: true }).click(),
      ])
      await popup.waitForURL(/^https:/)
      return popup.url()
    }

    // 画面の上端からフッターの下端までの距離を返す
    const readFooterBottom = async () => {
      const box = await getFooter().boundingBox()
      return box!.y + box!.height
    }

    it("Qiita を選択すると、Qiita を別のタブで開く", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const openedUrl = await openFooterLink({ name: "Qiita" })

      // Assert
      expect(openedUrl).toBe("https://qiita.com/")
      expect(page.url()).toBe(url("/"))
    })

    it("Zenn を選択すると、Zenn を別のタブで開く", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const openedUrl = await openFooterLink({ name: "Zenn" })

      // Assert
      expect(openedUrl).toBe("https://zenn.dev/")
      expect(page.url()).toBe(url("/"))
    })

    it("GitHub を選択すると、このアプリのリポジトリを別のタブで開く", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      const openedUrl = await openFooterLink({ name: "GitHub" })

      // Assert
      expect(openedUrl).toBe("https://github.com/zen96k/blue-thunder")
      expect(page.url()).toBe(url("/"))
    })

    it("記事がない場合に、パソコンの画面で、スクロールせずに画面の下端に表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 1440, height: 900 })

      // Assert
      await expect.poll(readFooterBottom).toBe(900)
    })

    it("記事がない場合に、スマートフォンの画面で、スクロールせずに画面の下端に表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 390, height: 844 })

      // Assert
      await expect.poll(readFooterBottom).toBe(844)
    })
  })

  describe("テーマの切り替え", () => {
    const readTheme = async (): Promise<ColorScheme> =>
      (await page.locator("html.dark").count()) === 1 ? "dark" : "light"

    const clickTheme = async ({ label }: { label: ThemeLabel }) => {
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
      await clickTheme({ label: "ダーク" })

      // Assert
      await expect.poll(readTheme).toBe("dark")
    })

    it("OS の設定がダークの場合に、ライトを選択すると、ライトで表示する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "dark" })

      // Act
      await clickTheme({ label: "ライト" })

      // Assert
      await expect.poll(readTheme).toBe("light")
    })

    it("システムを選択すると、OS の設定に応じたテーマで表示し、設定の変更にも追従する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "light" })
      await clickTheme({ label: "ダーク" })
      await expect.poll(readTheme).toBe("dark")

      // Act
      await clickTheme({ label: "システム" })

      // Assert
      await expect.poll(readTheme).toBe("light")
      await page.emulateMedia({ colorScheme: "dark" })
      await expect.poll(readTheme).toBe("dark")
    })

    it("再読み込みすると、選択したテーマで表示する", async () => {
      // Arrange
      page = await openPage({ path: "/", colorScheme: "light" })
      await clickTheme({ label: "ダーク" })
      await expect.poll(readTheme).toBe("dark")

      // Act
      const response = await page.reload({ waitUntil: "load" })

      // Assert
      expect(response!.status()).toBe(200)
      expect(await readTheme()).toBe("dark")
      await page
        .getByRole("banner")
        .getByRole("button", { name: "テーマ ダーク", exact: true })
        .waitFor()
    })
  })
})
