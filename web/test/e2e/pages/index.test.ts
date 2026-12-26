import { createPage, url } from "@nuxt/test-utils/e2e"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  ARTICLE_ORIGIN,
  buildDatedSeeds,
  buildTitles,
  insertArticles,
} from "../support/articles-db.ts"
import { setupApp } from "../support/setup-app.ts"

type Page = Awaited<ReturnType<typeof createPage>>

const { db } = await setupApp({ browser: true })

describe("トップ画面", () => {
  let page: Page

  // 外部のサイトの状態に結果が左右されないよう、テスト対象のサーバー以外への通信は空のページで応答する
  const openPage = async ({ path }: { path: string }) => {
    page = await createPage()
    const { origin } = new URL(url("/"))
    await page.context().route(
      (requestUrl) => requestUrl.origin !== origin,
      async (route) => {
        await route.fulfill({ contentType: "text/html", body: "" })
      },
    )
    await page.goto(url(path), { waitUntil: "hydration" })
  }

  const listTitles = async () =>
    await page.getByRole("listitem").getByRole("link").allInnerTexts()

  // 記事の表示項目を、画面に表示される順の文字列の配列で返す
  const listItemTexts = async () =>
    (await page.getByRole("listitem").innerText())
      .split("\n")
      .filter((text) => text !== "")

  // ページ番号の表示は記事の取得後に更新されるため、記事の一覧の切り替わりの待機にも使用する
  const waitForCurrentPage = async ({ pageNumber }: { pageNumber: number }) => {
    await page
      .getByRole("navigation")
      .locator('[aria-current="page"]')
      .getByText(String(pageNumber), { exact: true })
      .waitFor()
  }

  const clickPageNumber = async ({ pageNumber }: { pageNumber: number }) => {
    await page
      .getByRole("navigation")
      .getByText(String(pageNumber), { exact: true })
      .click()
    await waitForCurrentPage({ pageNumber })
  }

  afterEach(async () => {
    await page.close()
  })

  it("ページのタイトルにアプリ名を設定する", async () => {
    // Act
    await openPage({ path: "/" })

    // Assert
    expect(await page.title()).toBe("blue-thunder")
  })

  it("ページの言語を日本語に設定する", async () => {
    // Act
    await openPage({ path: "/" })

    // Assert
    expect(await page.locator("html").getAttribute("lang")).toBe("ja")
  })

  it("記事を投稿日時の新しい順に 20 件表示する", async () => {
    // Arrange: 保存した順と表示順が一致しないよう、古い記事から保存する
    await insertArticles({
      db,
      seeds: buildDatedSeeds({ count: 21 }).reverse(),
    })

    // Act
    await openPage({ path: "/" })

    // Assert
    expect(await listTitles()).toEqual(buildTitles({ from: 1, to: 20 }))
  })

  it("投稿日時がない記事を最後に表示する", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [
        { title: "日時なし", publishedAt: null },
        { title: "古い", publishedAt: new Date("2020-01-01T00:00:00.000Z") },
        { title: "新しい", publishedAt: new Date("2026-12-01T00:00:00.000Z") },
      ],
    })

    // Act
    await openPage({ path: "/" })

    // Assert
    expect(await listTitles()).toEqual(["新しい", "古い", "日時なし"])
  })

  it("全ページを通じて、各記事を正確に 1 回ずつ表示する", async () => {
    // Arrange: 投稿日時が同じ記事と投稿日時がない記事をページの境界にまたがるように追加する
    const seeds = Array.from({ length: 45 }, (_, index) => ({
      title: `記事 ${index + 1}`,
      publishedAt: index < 25 ? new Date("2026-12-01T00:00:00.000Z") : null,
    }))
    await insertArticles({ db, seeds })

    // Act
    const titles: string[] = []
    await openPage({ path: "/" })
    titles.push(...(await listTitles()))
    await clickPageNumber({ pageNumber: 2 })
    titles.push(...(await listTitles()))
    await clickPageNumber({ pageNumber: 3 })
    titles.push(...(await listTitles()))

    // Assert
    expect(titles.toSorted()).toEqual(
      seeds.map((seed) => seed.title).toSorted(),
    )
  })

  it("記事ごとに取得先とタイトルを表示する", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [
        {
          slug: "qiita",
          title: "Qiita の記事",
          publishedAt: new Date("2026-12-02T00:00:00.000Z"),
        },
        {
          slug: "zenn",
          title: "Zenn の記事",
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      ],
    })

    // Act
    await openPage({ path: "/" })

    // Assert
    const items = page.getByRole("listitem")
    expect(await items.count()).toBe(2)
    expect(await items.nth(0).getByText("Qiita", { exact: true }).count()).toBe(
      1,
    )
    expect(await items.nth(1).getByText("Zenn", { exact: true }).count()).toBe(
      1,
    )
    expect(await listTitles()).toEqual(["Qiita の記事", "Zenn の記事"])
  })

  it("著者と投稿日時がある記事は、両方を表示する", async () => {
    // Arrange
    await insertArticles({ db, seeds: [{ title: "記事 1", author: "bob" }] })

    // Act
    await openPage({ path: "/" })

    // Assert
    const item = page.getByRole("listitem")
    expect(await item.getByText("bob", { exact: true }).count()).toBe(1)
    expect(await item.getByRole("time").count()).toBe(1)
  })

  it("著者がない記事は、著者を表示しない", async () => {
    // Arrange
    await insertArticles({ db, seeds: [{ title: "記事 1", author: null }] })

    // Act
    await openPage({ path: "/" })

    // Assert
    const item = page.getByRole("listitem")
    const publishedAt = await item.getByRole("time").innerText()
    expect(await listItemTexts()).toEqual(["Qiita", publishedAt, "記事 1"])
  })

  it("投稿日時がない記事は、投稿日時を表示しない", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [{ title: "記事 1", publishedAt: null }],
    })

    // Act
    await openPage({ path: "/" })

    // Assert
    expect(await listItemTexts()).toEqual(["Qiita", "alice", "記事 1"])
  })

  it("記事がなければ、その旨を表示し、ページ番号を表示しない", async () => {
    // Act
    await openPage({ path: "/" })

    // Assert
    expect(await page.getByText("記事がありません").isVisible()).toBe(true)
    expect(await page.getByRole("navigation").count()).toBe(0)
  })

  it("タイトルを選択すると、記事の URL を別のタブで開く", async () => {
    // Arrange
    await insertArticles({ db, seeds: [{ title: "記事 1" }] })
    await openPage({ path: "/" })

    // Act
    const [popup] = await Promise.all([
      page.waitForEvent("popup"),
      page.getByRole("link", { name: "記事 1" }).click(),
    ])
    await popup.waitForURL(/^https:/)

    // Assert
    expect(popup.url()).toBe(`${ARTICLE_ORIGIN}/articles/1`)
    expect(page.url()).toBe(url("/"))
  })

  describe("ページの切り替え", () => {
    beforeEach(async () => {
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
    })

    it("ページ番号を選択すると、そのページの記事を表示し、URL にページ番号を含める", async () => {
      // Arrange
      await openPage({ path: "/" })

      // Act
      await clickPageNumber({ pageNumber: 2 })

      // Assert
      expect(await listTitles()).toEqual(buildTitles({ from: 21, to: 40 }))
      expect(new URL(page.url()).searchParams.get("page")).toBe("2")
    })

    it("再読み込みすると、URL のページ番号の記事を表示する", async () => {
      // Arrange
      await openPage({ path: "/" })
      await clickPageNumber({ pageNumber: 2 })

      // Act
      await page.reload()

      // Assert
      await waitForCurrentPage({ pageNumber: 2 })
      expect(await listTitles()).toEqual(buildTitles({ from: 21, to: 40 }))
    })

    it("ブラウザの戻る操作で、ページ番号を選択する前のページを表示する", async () => {
      // Arrange
      await openPage({ path: "/?page=3" })
      await clickPageNumber({ pageNumber: 2 })

      // Act
      await page.goBack()

      // Assert
      await waitForCurrentPage({ pageNumber: 3 })
      expect(await listTitles()).toEqual(buildTitles({ from: 41, to: 45 }))
    })

    it("URL にページ番号がなければ、1 ページ目を表示する", async () => {
      // Act
      await openPage({ path: "/" })

      // Assert
      await waitForCurrentPage({ pageNumber: 1 })
      expect(await listTitles()).toEqual(buildTitles({ from: 1, to: 20 }))
    })

    it("URL のページ番号が数字でなければ、1 ページ目を表示する", async () => {
      // Act
      await openPage({ path: "/?page=abc" })

      // Assert
      await waitForCurrentPage({ pageNumber: 1 })
      expect(await listTitles()).toEqual(buildTitles({ from: 1, to: 20 }))
    })

    it("URL のページ番号が範囲外であれば、1 ページ目を表示する", async () => {
      // Act
      await openPage({ path: "/?page=4" })

      // Assert
      await waitForCurrentPage({ pageNumber: 1 })
      expect(await listTitles()).toEqual(buildTitles({ from: 1, to: 20 }))
    })
  })
})
