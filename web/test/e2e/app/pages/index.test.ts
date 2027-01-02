import { fetch, url } from "@nuxt/test-utils/e2e"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  ARTICLE_ORIGIN,
  buildDatedSeeds,
  buildSeedsOfEachSource,
  buildSourceTitles,
  buildTitles,
  deleteArticles,
  hideArticlesTable,
  insertArticles,
  restoreArticlesTable,
  restoreBrokenArticle,
} from "../../support/articles-db.ts"
import {
  getPagination,
  listTitles,
  openPage,
  waitForCurrentPage,
  type Page,
  type PaginationPosition,
} from "../../support/page.ts"
import { setupApp } from "../../support/setup-app.ts"
import { UNAVAILABLE_API_HEADER } from "../../support/unavailable-api-middleware.ts"

const { db } = await setupApp({
  serverMiddlewares: [
    join(import.meta.dirname, "../../support/unavailable-api-middleware.ts"),
  ],
})

describe("ホーム画面", () => {
  let page: Page

  // 記事の表示項目を、画面に表示される順の文字列の配列で返す
  const listArticleTexts = async () =>
    (await page.getByRole("listitem").innerText())
      .split("\n")
      .filter((text) => text !== "")

  const selectPageNumber = async ({
    pageNumber,
    position = "下",
  }: {
    pageNumber: number
    position?: PaginationPosition
  }) => {
    await getPagination({ page, position })
      .getByText(String(pageNumber), { exact: true })
      .click()
    await waitForCurrentPage({ page, pageNumber })
  }

  const readScrollTop = async () => await page.evaluate("window.scrollY")

  const getSourceSelector = () => page.getByRole("group", { name: "取得先" })

  const getSourceLink = ({ name }: { name: string }) =>
    getSourceSelector().getByRole("link", { name, exact: true })

  // 選択中の取得先の表示は記事の取得後に更新されるため、記事の一覧の切り替わりの待機にも使用する
  const waitForSelectedSource = async ({ name }: { name: string }) => {
    await getSourceSelector()
      .locator('[aria-current="true"]')
      .getByText(name, { exact: true })
      .waitFor()
  }

  const listSelectedSources = async () =>
    await getSourceSelector().locator('[aria-current="true"]').allInnerTexts()

  const selectSource = async ({ name }: { name: string }) => {
    await getSourceLink({ name }).click()
    await waitForSelectedSource({ name })
  }

  const getPageSizeSelect = () =>
    page.getByRole("combobox", { name: "表示件数" })

  // 選択中の件数の表示は記事の取得後に更新されるため、記事の一覧の切り替わりの待機にも使用する
  const waitForSelectedPageSize = async ({ label }: { label: string }) => {
    await getPageSizeSelect().getByText(label, { exact: true }).waitFor()
  }

  const clickPageSize = async ({ label }: { label: string }) => {
    await getPageSizeSelect().click()
    await page.getByRole("option", { name: label, exact: true }).click()
  }

  const selectPageSize = async ({ label }: { label: string }) => {
    await clickPageSize({ label })
    await waitForSelectedPageSize({ label })
  }

  const getTotalCount = () => page.getByText(/全[\d,]+件/)

  // 全体の件数の表示は記事の取得後に更新されるため、記事の一覧の切り替わりの待機にも使用する
  const waitForTotalCount = async ({ label }: { label: string }) => {
    await page.getByText(label, { exact: true }).waitFor()
  }

  // ページ番号は現在のページの前後だけが表示されるため、右端の「最後のページ」のリンク先からページ数を取得する
  const readPageCount = async () => {
    const href = await getPagination({ page, position: "上" })
      .getByRole("link")
      .last()
      .getAttribute("href")
    return Number(new URL(href!, url("/")).searchParams.get("page"))
  }

  const getKeywordInput = () =>
    page.getByRole("searchbox", { name: "タイトルのキーワード" })

  const getSearchButton = () =>
    page.getByRole("button", { name: "検索", exact: true })

  const searchWithEnter = async ({ keyword }: { keyword: string }) => {
    await getKeywordInput().fill(keyword)
    await getKeywordInput().press("Enter")
  }

  // 検索では件数や取得先の表示が変化しない場合があるため、記事の一覧の切り替わりを待機する
  const waitForTitles = async ({ titles }: { titles: string[] }) => {
    await expect.poll(async () => await listTitles({ page })).toEqual(titles)
  }

  const isKeywordInputFocused = async () =>
    await getKeywordInput().evaluate(
      (element) => element === document.activeElement,
    )

  const getProgressBar = () =>
    page.getByRole("progressbar", { name: "記事を取得中" })

  // 記事の API の応答を保留し、保留を解除する関数を返す
  const holdArticles = async () => {
    const { promise: released, resolve: release } =
      Promise.withResolvers<null>()
    await page.route("**/api/articles**", async (route) => {
      await released
      await route.continue()
    })
    return () => release(null)
  }

  // 操作できない要素への click() は操作可能になるまで待機するため、要素の中央の座標をクリックする
  const clickBlocked = async ({
    locator,
  }: {
    locator: ReturnType<Page["locator"]>
  }) => {
    await locator.scrollIntoViewIfNeeded()
    const box = await locator.boundingBox()
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
  }

  const readPageWidth = async () =>
    await page.evaluate("document.documentElement.scrollWidth")

  // 文字列の行ごとに、両端が画面の内側にあり、省略などで切り取られていなければ true を返す
  const listLineFits = async ({ text }: { text: string }) =>
    await page.getByText(text, { exact: true }).evaluate((element) => {
      const range = document.createRange()
      range.selectNodeContents(element)
      return [...range.getClientRects()].map(({ left, right, top, height }) =>
        [left + 1, right - 1].every(
          (x) => document.elementFromPoint(x, top + height / 2) === element,
        ),
      )
    })

  const readSourceColor = async ({ sourceName }: { sourceName: string }) =>
    await page
      .getByRole("listitem")
      .getByText(sourceName, { exact: true })
      .evaluate((element) => getComputedStyle(element).color)

  afterEach(async () => {
    await page.close()
  })

  it("ページのタイトルにアプリ名を設定する", async () => {
    // Act
    page = await openPage({ path: "/" })

    // Assert
    expect(await page.title()).toBe("blue-thunder")
  })

  it("ページの言語を日本語に設定する", async () => {
    // Act
    page = await openPage({ path: "/" })

    // Assert
    expect(await page.locator("html").getAttribute("lang")).toBe("ja")
  })

  it("1 ページ目に、記事を投稿日時の新しい順に 20 件表示する", async () => {
    // Arrange: 保存した順と表示順が一致しないよう、古い記事から保存する
    await insertArticles({
      db,
      seeds: buildDatedSeeds({ count: 21 }).reverse(),
    })

    // Act
    page = await openPage({ path: "/" })

    // Assert
    await waitForCurrentPage({ page, pageNumber: 1 })
    expect(await listTitles({ page })).toEqual(buildTitles({ from: 1, to: 20 }))
  })

  it("記事ごとに取得先とタイトルを表示する", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [
        {
          sourceSlug: "qiita",
          title: "Qiita の記事",
          publishedAt: new Date("2026-12-02T00:00:00.000Z"),
        },
        {
          sourceSlug: "zenn",
          title: "Zenn の記事",
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
        },
      ],
    })

    // Act
    page = await openPage({ path: "/" })

    // Assert
    const items = page.getByRole("listitem")
    expect(await items.count()).toBe(2)
    expect(await items.nth(0).getByText("Qiita", { exact: true }).count()).toBe(
      1,
    )
    expect(await items.nth(1).getByText("Zenn", { exact: true }).count()).toBe(
      1,
    )
    expect(await listTitles({ page })).toEqual(["Qiita の記事", "Zenn の記事"])
  })

  it("取得先ごとに異なる色で表示する", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [
        { sourceSlug: "qiita", title: "記事 1" },
        { sourceSlug: "zenn", title: "記事 2" },
      ],
    })

    // Act
    page = await openPage({ path: "/" })

    // Assert
    const qiitaColor = await readSourceColor({ sourceName: "Qiita" })
    const zennColor = await readSourceColor({ sourceName: "Zenn" })
    expect(qiitaColor).not.toBe(zennColor)
  })

  it("著者と投稿日時がある記事は、両方を表示する", async () => {
    // Arrange
    await insertArticles({ db, seeds: [{ title: "記事 1", author: "bob" }] })

    // Act
    page = await openPage({ path: "/" })

    // Assert
    const item = page.getByRole("listitem")
    expect(await item.getByText("bob", { exact: true }).count()).toBe(1)
    expect(await item.getByRole("time").count()).toBe(1)
  })

  it("投稿日時を、ブラウザのタイムゾーンの日本語の表記で表示する", async () => {
    // Arrange: サーバーのタイムゾーンでの表記と区別できるよう、UTC・日本時間とは日付も異なる日時とタイムゾーンを指定する
    await insertArticles({
      db,
      seeds: [
        { title: "記事 1", publishedAt: new Date("2026-12-01T00:30:00.000Z") },
      ],
    })

    // Act
    page = await openPage({ path: "/", timezoneId: "America/New_York" })

    // Assert
    expect(await page.getByRole("time").innerText()).toBe(
      "2026年11月30日 19:30",
    )
  })

  it("著者がない記事は、著者を表示しない", async () => {
    // Arrange
    await insertArticles({ db, seeds: [{ title: "記事 1", author: null }] })

    // Act
    page = await openPage({ path: "/" })

    // Assert
    const item = page.getByRole("listitem")
    const publishedAtText = await item.getByRole("time").innerText()
    expect(await listArticleTexts()).toEqual([
      "Qiita",
      publishedAtText,
      "記事 1",
    ])
  })

  it("投稿日時がない記事は、投稿日時を表示しない", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [{ title: "記事 1", publishedAt: null }],
    })

    // Act
    page = await openPage({ path: "/" })

    // Assert
    expect(await listArticleTexts()).toEqual(["Qiita", "alice", "記事 1"])
  })

  it("記事がなければ、その旨を表示し、ページ番号を表示しない", async () => {
    // Act
    page = await openPage({ path: "/" })

    // Assert
    expect(await page.getByText("記事がありません").isVisible()).toBe(true)
    expect(await page.getByRole("navigation").count()).toBe(0)
  })

  it("タイトルを選択すると、記事の URL を別のタブで開く", async () => {
    // Arrange
    await insertArticles({ db, seeds: [{ title: "記事 1" }] })
    page = await openPage({ path: "/" })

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

  describe("記事を取得できない場合", () => {
    const getRetryButton = () =>
      page.getByRole("button", { name: "再試行", exact: true })

    const getHomeLink = () =>
      page.getByRole("link", { name: "ホームに戻る", exact: true })

    const isErrorVisible = async () =>
      await page.getByText("記事を取得できませんでした").isVisible()

    beforeEach(async () => {
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
      await hideArticlesTable({ db })
    })

    afterEach(async () => {
      await restoreArticlesTable({ db })
    })

    it("エラーの旨、再試行の案内、再試行のボタンを表示する", async () => {
      // Act
      page = await openPage({ path: "/", statuses: [500] })

      // Assert
      expect(await isErrorVisible()).toBe(true)
      expect(
        await page.getByText("時間をおいて再試行してください").isVisible(),
      ).toBe(true)
      expect(await getRetryButton().isVisible()).toBe(true)
    })

    it("記事の API が 503 を返しても、画面は 500 を返す", async () => {
      // Arrange: DB の障害による 500 と区別するため、DB は正常な状態に戻す
      await restoreArticlesTable({ db })
      page = await openPage({ path: "/" })
      const headers = { [UNAVAILABLE_API_HEADER]: "true" }
      await page.setExtraHTTPHeaders(headers)
      const apiResponse = await fetch("/api/articles", { headers })

      // Act
      const response = await page.goto(url("/"))

      // Assert
      expect(apiResponse.status).toBe(503)
      expect(response!.status()).toBe(500)
      expect(await isErrorVisible()).toBe(true)
    })

    it("取得できる状態で再試行すると、URL のページ番号の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?page=2", statuses: [500] })
      await restoreArticlesTable({ db })

      // Act
      await getRetryButton().click()

      // Assert
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 21, to: 40 }),
      )
      expect(await isErrorVisible()).toBe(false)
    })

    it("取得先の選択を表示しない", async () => {
      // Act
      page = await openPage({ path: "/?source=qiita", statuses: [500] })

      // Assert
      expect(await isErrorVisible()).toBe(true)
      expect(await getSourceSelector().count()).toBe(0)
    })

    it("URL に不正な指定があっても、URL を変更しない", async () => {
      // Act
      page = await openPage({
        path: "/?source=unknown&page=abc",
        statuses: [500],
      })

      // Assert
      expect(await isErrorVisible()).toBe(true)
      expect(page.url()).toBe(url("/?source=unknown&page=abc"))
    })

    it("URL に不正な指定がある場合に、取得できる状態で再試行すると、履歴を追加せずに URL から除き、記事を表示する", async () => {
      // Arrange
      page = await openPage({
        path: "/?source=qiita&page=abc",
        statuses: [500],
      })
      await restoreArticlesTable({ db })
      const historyLength = await page.evaluate("history.length")

      // Act
      await getRetryButton().click()

      // Assert
      await page.waitForURL(url("/?source=qiita"))
      await waitForSelectedSource({ name: "Qiita" })
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 1, to: 20 }),
      )
      expect(await page.evaluate("history.length")).toBe(historyLength)
    })

    it("URL に取得先もページ番号もなければ、「ホームに戻る」を表示しない", async () => {
      // Act
      page = await openPage({ path: "/", statuses: [500] })

      // Assert
      expect(await getRetryButton().isVisible()).toBe(true)
      expect(await getHomeLink().count()).toBe(0)
    })

    it("URL に取得先があれば、「ホームに戻る」を「再試行」の左側に表示する", async () => {
      // Act
      page = await openPage({ path: "/?source=qiita", statuses: [500] })

      // Assert
      const homeBox = await getHomeLink().boundingBox()
      const retryBox = await getRetryButton().boundingBox()
      expect(homeBox!.x + homeBox!.width).toBeLessThanOrEqual(retryBox!.x)
    })

    it("URL にページ番号があれば、「ホームに戻る」を表示する", async () => {
      // Act
      page = await openPage({ path: "/?page=2", statuses: [500] })

      // Assert
      expect(await getHomeLink().isVisible()).toBe(true)
    })

    it("URL に件数だけがあれば、「ホームに戻る」を表示し、表示件数の選択を表示せず、URL を変更しない", async () => {
      // Act
      page = await openPage({ path: "/?pageSize=50", statuses: [500] })

      // Assert
      expect(await isErrorVisible()).toBe(true)
      expect(await getHomeLink().isVisible()).toBe(true)
      expect(await getRetryButton().isVisible()).toBe(true)
      expect(await getPageSizeSelect().count()).toBe(0)
      expect(page.url()).toBe(url("/?pageSize=50"))
    })

    it("URL にキーワードだけがあれば、「ホームに戻る」と「再試行」を表示し、検索の入力欄を表示せず、URL を変更しない", async () => {
      // Act
      page = await openPage({ path: "/?keyword=vue", statuses: [500] })

      // Assert
      expect(await isErrorVisible()).toBe(true)
      expect(await getHomeLink().isVisible()).toBe(true)
      expect(await getRetryButton().isVisible()).toBe(true)
      expect(await getKeywordInput().count()).toBe(0)
      expect(page.url()).toBe(url("/?keyword=vue"))
    })

    it("検索に失敗した後、取得できる状態で再試行すると、検索結果とキーワードを表示する", async () => {
      // Arrange
      await restoreArticlesTable({ db })
      await deleteArticles({ db })
      await insertArticles({
        db,
        seeds: [{ title: "Vue 入門" }, { title: "React 入門" }],
      })
      page = await openPage({ path: "/", apiStatuses: [500, 200] })
      await hideArticlesTable({ db })
      await searchWithEnter({ keyword: "vue" })
      await page.getByText("記事を取得できませんでした").waitFor()
      await restoreArticlesTable({ db })

      // Act
      await getRetryButton().click()

      // Assert
      await waitForTitles({ titles: ["Vue 入門"] })
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue"))
    })

    it("URL にキーワードがある場合に、取得できる状態で「ホームに戻る」を選択すると、検索を解除する", async () => {
      // Arrange
      page = await openPage({ path: "/?keyword=vue", statuses: [500] })
      await restoreArticlesTable({ db })

      // Act
      await getHomeLink().click()

      // Assert
      await waitForTitles({ titles: buildTitles({ from: 1, to: 20 }) })
      expect(await getKeywordInput().inputValue()).toBe("")
      expect(page.url()).toBe(url("/"))
    })

    it("一覧の表示後に、選択した取得先の記事を取得できなければ、一覧と全体の件数の代わりにエラーと「ホームに戻る」を表示し、URL の取得先を維持する", async () => {
      // Arrange
      await restoreArticlesTable({ db })
      page = await openPage({ path: "/", apiStatuses: [500] })
      await waitForCurrentPage({ page, pageNumber: 1 })
      await hideArticlesTable({ db })

      // Act
      await getSourceLink({ name: "Zenn" }).click()

      // Assert
      await page.getByText("記事を取得できませんでした").waitFor()
      expect(await page.getByRole("listitem").count()).toBe(0)
      expect(await getTotalCount().count()).toBe(0)
      expect(await getHomeLink().isVisible()).toBe(true)
      expect(page.url()).toBe(url("/?source=zenn"))
    })

    it("取得できる状態で「ホームに戻る」を選択すると、画面を再読み込みせずに、全ての取得先の 1 ページ目を 20 件ずつ表示する", async () => {
      // Arrange: 再読み込みで失われる値を設定する
      page = await openPage({
        path: "/?source=zenn&page=2&pageSize=50",
        statuses: [500],
      })
      await page.evaluate("window.isSameDocument = true")
      await restoreArticlesTable({ db })

      // Act
      await getHomeLink().click()

      // Assert
      await waitForSelectedSource({ name: "全て" })
      await waitForSelectedPageSize({ label: "20件" })
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 1, to: 20 }),
      )
      expect(page.url()).toBe(url("/"))
      expect(await page.evaluate("window.isSameDocument")).toBe(true)
    })

    it("再試行の取得が完了するまで、エラーの表示を継続し、「再試行」を無効にする", async () => {
      // Arrange
      page = await openPage({ path: "/", statuses: [500] })
      await restoreArticlesTable({ db })
      const release = await holdArticles()

      // Act
      await getRetryButton().click()
      await getProgressBar().waitFor()

      // Assert
      await page
        .getByRole("button", { name: "再試行", exact: true, disabled: true })
        .waitFor()
      expect(await isErrorVisible()).toBe(true)
      release()
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await isErrorVisible()).toBe(false)
    })

    it("再試行しても取得できなければ、自動で再送せず、エラーの表示を継続する", async () => {
      // Arrange
      page = await openPage({ path: "/", statuses: [500], apiStatuses: [500] })
      const requestUrls: string[] = []
      page.on("request", (request) => {
        if (request.url().startsWith(url("/api/articles"))) {
          requestUrls.push(request.url())
        }
      })

      // Act
      await Promise.all([
        page.waitForResponse((response) =>
          response.url().startsWith(url("/api/articles")),
        ),
        getRetryButton().click(),
      ])

      // Assert: 再送する場合は完了するまでボタンが無効のままのため、有効に戻るまで待機してから数える
      await page
        .getByRole("button", { name: "再試行", exact: true, disabled: false })
        .waitFor()
      expect(requestUrls).toHaveLength(1)
      expect(await isErrorVisible()).toBe(true)
    })

    it("再試行の取得中は、進捗バーを表示して「ホームに戻る」を受け付けず、失敗すると再度選択できる状態に戻す", async () => {
      // Arrange
      page = await openPage({
        path: "/?source=zenn",
        statuses: [500],
        apiStatuses: [500],
      })
      const release = await holdArticles()

      // Act, Assert: 取得中
      await getRetryButton().click()
      await getProgressBar().waitFor()
      await clickBlocked({ locator: getHomeLink() })
      expect(page.url()).toBe(url("/?source=zenn"))

      // Act, Assert: 取得の失敗後
      release()
      await getProgressBar().waitFor({ state: "detached" })
      expect(page.url()).toBe(url("/?source=zenn"))
      expect(await isErrorVisible()).toBe(true)
      await Promise.all([
        page.waitForResponse((response) =>
          response.url().startsWith(url("/api/articles")),
        ),
        getRetryButton().click(),
      ])
    })
  })

  describe("記事の取得中", () => {
    beforeEach(async () => {
      await insertArticles({
        db,
        seeds: buildSeedsOfEachSource({ qiitaCount: 87, zennCount: 43 }),
      })
    })

    it("件数の選択を受け付けず、完了後に選択すると、切り替えた取得先の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const release = await holdArticles()

      // Act, Assert: 取得中
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()
      await clickBlocked({ locator: getPageSizeSelect() })
      expect(await page.getByRole("option").count()).toBe(0)

      // Act, Assert: 完了後
      release()
      await waitForSelectedSource({ name: "Zenn" })
      await selectPageSize({ label: "50件" })
      expect(page.url()).toBe(url("/?source=zenn&pageSize=50"))
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Zenn", from: 1, to: 43 }),
      )
    })

    it("ページの選択をマウスでもキーボードでも受け付けず、完了後に選択すると、切り替えた取得先の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })
      const release = await holdArticles()
      const pageLink = getPagination({ page, position: "上" })
        .getByRole("link")
        .filter({ hasText: "2" })

      // Act, Assert: 取得中
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()
      await clickBlocked({ locator: pageLink })
      await pageLink.focus()
      await page.keyboard.press("Enter")
      expect(page.url()).toBe(url("/?source=zenn"))

      // Act, Assert: 完了後
      release()
      await waitForSelectedSource({ name: "Zenn" })
      expect(page.url()).toBe(url("/?source=zenn"))
      await selectPageNumber({ pageNumber: 2 })
      expect(page.url()).toBe(url("/?source=zenn&page=2"))
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Zenn", from: 21, to: 40 }),
      )
    })

    it("記事のタイトルを選択しても、別のタブを開かない", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const release = await holdArticles()
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()

      // Act
      await clickBlocked({
        locator: page.getByRole("listitem").getByRole("link").first(),
      })

      // Assert: 遅れて開くタブも検出できるよう、取得の完了後にも数える
      expect(page.context().pages()).toHaveLength(1)
      release()
      await waitForSelectedSource({ name: "Zenn" })
      expect(page.context().pages()).toHaveLength(1)
    })

    it("件数の選択肢を開いたままブラウザの戻る操作をしても、件数の選択を受け付けない", async () => {
      // Arrange: 戻る操作で選択肢が閉じても同じ位置をクリックできるよう、先に座標を取得する
      page = await openPage({ path: "/?source=qiita" })
      await selectSource({ name: "Zenn" })
      const release = await holdArticles()
      await getPageSizeSelect().click()
      const box = await page
        .getByRole("option", { name: "50件", exact: true })
        .boundingBox()

      // Act
      await page.goBack()
      await getProgressBar().waitFor()
      await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)

      // Assert: 遅れて発生する遷移も検出できるよう、取得の完了後に確認する
      release()
      await waitForSelectedSource({ name: "Qiita" })
      await waitForSelectedPageSize({ label: "20件" })
      expect(page.url()).toBe(url("/?source=qiita"))
    })

    it("ヘッダーのアプリ名を選択すると、全ての取得先の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })
      const release = await holdArticles()
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()

      // Act
      await page
        .getByRole("banner")
        .getByRole("link", { name: "blue-thunder", exact: true })
        .click()

      // Assert
      await page.waitForURL(url("/"))
      release()
      await waitForSelectedSource({ name: "全て" })
      const titles = await listTitles({ page })
      expect(titles).toContain("Qiita の記事 1")
      expect(titles).toContain("Zenn の記事 1")
      expect(page.url()).toBe(url("/"))
    })

    it("ブラウザの戻る操作をすると、取得先を変更する前の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })
      const release = await holdArticles()
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()

      // Act: 切り替え後の取得の完了を検出しないよう、戻る操作による取得が始まるまで待機する
      await Promise.all([
        page.waitForRequest(url("/api/articles?source=qiita")),
        page.goBack(),
      ])

      // Assert: 取得中も変更前の取得先を表示するため、進捗バーが非表示になるまで待機してから確認する
      release()
      await getProgressBar().waitFor({ state: "detached" })
      expect(page.url()).toBe(url("/?source=qiita"))
      expect(await listSelectedSources()).toEqual(["Qiita"])
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 20 }),
      )
    })

    it("取得先を選択すると、完了するまで進捗バーを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const release = await holdArticles()
      expect(await getProgressBar().count()).toBe(0)

      // Act
      await getSourceLink({ name: "Zenn" }).click()

      // Assert
      await getProgressBar().waitFor()
      release()
      await getProgressBar().waitFor({ state: "detached" })
    })

    it("件数を選択すると、完了するまで進捗バーを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const release = await holdArticles()

      // Act
      await clickPageSize({ label: "50件" })

      // Assert
      await getProgressBar().waitFor()
      release()
      await getProgressBar().waitFor({ state: "detached" })
    })

    it("下のページ番号を選択すると、完了するまで、スクロールした位置のまま画面の上端に進捗バーを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const release = await holdArticles()
      const pageLink = getPagination({ page, position: "下" }).getByText("2", {
        exact: true,
      })
      await pageLink.scrollIntoViewIfNeeded()
      const scrollTop = await readScrollTop()
      expect(scrollTop).toBeGreaterThan(0)

      // Act
      await pageLink.click()

      // Assert
      await getProgressBar().waitFor()
      expect(await readScrollTop()).toBe(scrollTop)
      expect((await getProgressBar().boundingBox())!.y).toBe(0)
      release()
      await getProgressBar().waitFor({ state: "detached" })
    })
  })

  describe("取得先の選択", () => {
    beforeEach(async () => {
      await insertArticles({
        db,
        seeds: buildSeedsOfEachSource({ qiitaCount: 25, zennCount: 20 }),
      })
    })

    it("「全て」と全ての取得先を、登録順に表示する", async () => {
      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(
        await getSourceSelector().getByRole("link").allInnerTexts(),
      ).toEqual(["全て", "Qiita", "Zenn"])
    })

    it("URL に取得先がなければ、「全て」を選択した状態にし、全ての取得先の記事を表示する", async () => {
      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await listSelectedSources()).toEqual(["全て"])
      const titles = await listTitles({ page })
      expect(titles).toContain("Qiita の記事 1")
      expect(titles).toContain("Zenn の記事 1")
    })

    it("選択中のボタンを、他のボタンと異なる背景色で表示する", async () => {
      // Arrange
      const readBackgroundColor = async ({ name }: { name: string }) =>
        await getSourceLink({ name }).evaluate(
          (element) => getComputedStyle(element).backgroundColor,
        )

      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await readBackgroundColor({ name: "全て" })).not.toBe(
        await readBackgroundColor({ name: "Qiita" }),
      )
    })

    it("取得先を選択すると、その取得先の記事のみを表示し、URL に取得先を含める", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await selectSource({ name: "Zenn" })

      // Assert
      expect(await listSelectedSources()).toEqual(["Zenn"])
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Zenn", from: 1, to: 20 }),
      )
      expect(page.url()).toBe(url("/?source=zenn"))
    })

    it("「全て」を選択すると、全ての取得先の記事を表示し、URL から取得先を除く", async () => {
      // Arrange
      page = await openPage({ path: "/?source=zenn" })

      // Act
      await selectSource({ name: "全て" })

      // Assert
      expect(await listTitles({ page })).toContain("Qiita の記事 1")
      expect(page.url()).toBe(url("/"))
    })

    it("2 ページ目で取得先を変更すると、1 ページ目を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?page=2" })

      // Act
      await selectSource({ name: "Qiita" })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 20 }),
      )
      expect(page.url()).toBe(url("/?source=qiita"))
    })

    it("1 ページ目で取得先を変更すると、画面の先頭に移動する", async () => {
      // Arrange: 取得先の選択が画面に表示される範囲で、先頭以外の位置までスクロールする
      page = await openPage({ path: "/" })
      await getSourceSelector().evaluate((element) => {
        element.scrollIntoView({ block: "start" })
      })
      expect(await readScrollTop()).toBeGreaterThan(0)

      // Act
      await selectSource({ name: "Zenn" })

      // Assert
      await expect.poll(readScrollTop).toBe(0)
    })

    it("ページを切り替えても、選択中の取得先を維持する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })

      // Act
      await selectPageNumber({ pageNumber: 2 })

      // Assert
      expect(await listSelectedSources()).toEqual(["Qiita"])
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 21, to: 25 }),
      )
      expect(page.url()).toBe(url("/?source=qiita&page=2"))
    })

    it("絞り込み後の件数に応じたページ数を表示する", async () => {
      // Arrange: 全ての取得先では 45 件で 3 ページになる
      page = await openPage({ path: "/" })
      const getPageThree = () =>
        getPagination({ page, position: "下" }).getByText("3", { exact: true })
      expect(await getPageThree().count()).toBe(1)

      // Act
      await selectSource({ name: "Qiita" })

      // Assert
      const pagination = getPagination({ page, position: "下" })
      expect(await pagination.getByText("2", { exact: true }).count()).toBe(1)
      expect(await getPageThree().count()).toBe(0)
    })

    it("ブラウザの戻る操作で、取得先を変更する前の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })
      await selectSource({ name: "Zenn" })

      // Act
      await page.goBack()

      // Assert
      await waitForSelectedSource({ name: "Qiita" })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 20 }),
      )
    })

    it("取得が完了するまで、選択中の取得先・ページ番号・一覧を前の表示のまま維持する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita&page=2" })
      const release = await holdArticles()

      // Act
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()

      // Assert
      expect(await listSelectedSources()).toEqual(["Qiita"])
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 21, to: 25 }),
      )
      release()
      await waitForSelectedSource({ name: "Zenn" })
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Zenn", from: 1, to: 20 }),
      )
    })

    it("選択した取得先に記事がなければ、その旨と取得先の選択を表示する", async () => {
      // Arrange
      await deleteArticles({ db })
      await insertArticles({
        db,
        seeds: [{ sourceSlug: "qiita", title: "記事 1" }],
      })

      // Act
      page = await openPage({ path: "/?source=zenn" })

      // Assert
      expect(await page.getByText("記事がありません").isVisible()).toBe(true)
      expect(await listSelectedSources()).toEqual(["Zenn"])
    })
  })

  describe("表示件数の選択", () => {
    beforeEach(async () => {
      await insertArticles({
        db,
        seeds: buildSeedsOfEachSource({ qiitaCount: 87, zennCount: 43 }),
      })
    })

    it("URL に件数がなければ、「20件」を選択した状態にし、20 件ずつ表示する", async () => {
      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await getPageSizeSelect().innerText()).toBe("20件")
      expect(await listTitles({ page })).toHaveLength(20)
      expect(await readPageCount()).toBe(7)
    })

    it("「20件」「50件」「100件」だけを選択肢とし、表示中の件数を選択した状態にする", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await getPageSizeSelect().click()

      // Assert
      await page.getByRole("option").first().waitFor()
      expect(await page.getByRole("option").allInnerTexts()).toEqual([
        "20件",
        "50件",
        "100件",
      ])
      expect(
        await page.getByRole("option", { selected: true }).allInnerTexts(),
      ).toEqual(["20件"])
    })

    it("件数を続けて変更すると、その都度、件数・ページ数・URL を変更する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act, Assert: 50 件
      await selectPageSize({ label: "50件" })
      expect(await listTitles({ page })).toHaveLength(50)
      expect(await readPageCount()).toBe(3)
      expect(page.url()).toBe(url("/?pageSize=50"))

      // Act, Assert: 100 件
      await selectPageSize({ label: "100件" })
      expect(await listTitles({ page })).toHaveLength(100)
      expect(await readPageCount()).toBe(2)
      expect(page.url()).toBe(url("/?pageSize=100"))
    })

    it("2 ページ目で件数を変更すると、取得先を維持し、1 ページ目を表示する", async () => {
      // Arrange: ページ番号が誤って残った場合に検知できるよう、50 件ずつでも存在するページを指定する
      page = await openPage({ path: "/?source=qiita&page=2&pageSize=20" })

      // Act
      await selectPageSize({ label: "50件" })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listSelectedSources()).toEqual(["Qiita"])
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 50 }),
      )
      expect(page.url()).toBe(url("/?source=qiita&pageSize=50"))
    })

    it("3 ページ目で選択中の件数を再度選択すると、取得先を維持し、1 ページ目を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita&page=3&pageSize=20" })

      // Act
      await clickPageSize({ label: "20件" })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listSelectedSources()).toEqual(["Qiita"])
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 20 }),
      )
      expect(page.url()).toBe(url("/?source=qiita&pageSize=20"))
    })

    it("URL に件数がない状態で「20件」を選択すると、URL に件数を含め、ページを切り替えても維持する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act, Assert: 件数の選択
      await clickPageSize({ label: "20件" })
      await page.waitForURL(url("/?pageSize=20"))

      // Act, Assert: ページの切り替え
      await selectPageNumber({ pageNumber: 2 })
      expect(page.url()).toBe(url("/?page=2&pageSize=20"))
    })

    it("URL に件数がなければ、ページや取得先を切り替えても、URL に件数を追加しない", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act, Assert: ページの切り替え
      await selectPageNumber({ pageNumber: 2 })
      expect(page.url()).toBe(url("/?page=2"))

      // Act, Assert: 取得先の切り替え
      await selectSource({ name: "Zenn" })
      expect(page.url()).toBe(url("/?source=zenn"))
    })

    it("ページや取得先を切り替えても、選択した件数を維持する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita&pageSize=50" })

      // Act, Assert: ページの切り替え
      await selectPageNumber({ pageNumber: 2 })
      expect(await getPageSizeSelect().innerText()).toBe("50件")
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 51, to: 87 }),
      )
      expect(page.url()).toBe(url("/?source=qiita&page=2&pageSize=50"))

      // Act, Assert: 取得先の切り替え
      await selectSource({ name: "Zenn" })
      expect(await getPageSizeSelect().innerText()).toBe("50件")
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Zenn", from: 1, to: 43 }),
      )
      expect(page.url()).toBe(url("/?source=zenn&pageSize=50"))
    })

    it("1 ページ目で件数を変更すると、画面の先頭に移動する", async () => {
      // Arrange: 表示件数の選択が画面に表示される範囲で、先頭以外の位置までスクロールする
      page = await openPage({ path: "/" })
      await getPageSizeSelect().evaluate((element) => {
        element.scrollIntoView({ block: "start" })
      })
      expect(await readScrollTop()).toBeGreaterThan(0)

      // Act
      await selectPageSize({ label: "50件" })

      // Assert
      await expect.poll(readScrollTop).toBe(0)
    })

    it("URL の取得先・ページ番号・件数を全て適用した記事を表示する", async () => {
      // Act
      page = await openPage({ path: "/?source=qiita&page=2&pageSize=50" })

      // Assert
      await waitForSelectedSource({ name: "Qiita" })
      await waitForSelectedPageSize({ label: "50件" })
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 51, to: 87 }),
      )
    })

    it("ブラウザの戻る操作で、件数を変更する前の件数とページを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita&page=3&pageSize=20" })
      await selectPageSize({ label: "50件" })

      // Act
      await page.goBack()

      // Assert
      await waitForSelectedPageSize({ label: "20件" })
      await waitForCurrentPage({ page, pageNumber: 3 })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 41, to: 60 }),
      )
      expect(page.url()).toBe(url("/?source=qiita&page=3&pageSize=20"))
    })

    it("取得が完了するまで、選択中の件数・ページ番号・一覧を前の表示のまま維持する", async () => {
      // Arrange
      page = await openPage({ path: "/?page=3" })
      const previousTitles = await listTitles({ page })
      const release = await holdArticles()

      // Act
      await clickPageSize({ label: "50件" })
      await getProgressBar().waitFor()

      // Assert
      await waitForSelectedPageSize({ label: "20件" })
      await waitForCurrentPage({ page, pageNumber: 3 })
      expect(await listTitles({ page })).toEqual(previousTitles)
      release()
      await waitForSelectedPageSize({ label: "50件" })
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toHaveLength(50)
    })

    it("記事がなくても件数を選択でき、取得先を切り替えても維持する", async () => {
      // Arrange
      await deleteArticles({ db })
      page = await openPage({ path: "/" })

      // Act, Assert: 件数の選択
      await selectPageSize({ label: "50件" })
      expect(await page.getByText("記事がありません").isVisible()).toBe(true)
      expect(page.url()).toBe(url("/?pageSize=50"))

      // Act, Assert: 取得先の切り替え
      await selectSource({ name: "Zenn" })
      expect(await page.getByText("記事がありません").isVisible()).toBe(true)
      expect(await getPageSizeSelect().innerText()).toBe("50件")
      expect(page.url()).toBe(url("/?source=zenn&pageSize=50"))
    })
  })

  describe("全体の件数", () => {
    const buildSeeds = () => [
      ...buildSeedsOfEachSource({ qiitaCount: 15, zennCount: 15 }),
      ...buildSeedsOfEachSource({ qiitaCount: 10, zennCount: 5 }).map(
        (seed) => ({ ...seed, title: `Vue 入門：${seed.title}` }),
      ),
    ]

    beforeEach(async () => {
      await insertArticles({ db, seeds: buildSeeds() })
    })

    it("検索も絞り込みもしていなければ、全ての記事の件数を表示する", async () => {
      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await getTotalCount().innerText()).toBe("全45件")
    })

    it("検索や取得先の選択をすると、条件に一致する記事の件数を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act, Assert: 検索
      await searchWithEnter({ keyword: "vue" })
      await waitForTotalCount({ label: "全15件" })

      // Act, Assert: 取得先の選択
      await selectSource({ name: "Qiita" })
      expect(await getTotalCount().innerText()).toBe("全10件")
    })

    it("ページや表示件数を切り替えても、件数は変わらない", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act, Assert: ページの切り替え
      await selectPageNumber({ pageNumber: 2 })
      expect(await getTotalCount().innerText()).toBe("全45件")

      // Act, Assert: 表示件数の切り替え
      await selectPageSize({ label: "50件" })
      expect(await getTotalCount().innerText()).toBe("全45件")
    })

    it("取得が完了するまで前の件数と一覧を維持し、完了後に件数と一覧を一緒に切り替える", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const previousTitles = await listTitles({ page })
      const release = await holdArticles()

      // Act
      await getSourceLink({ name: "Zenn" }).click()
      await getProgressBar().waitFor()

      // Assert
      await waitForTotalCount({ label: "全45件" })
      expect(await listTitles({ page })).toEqual(previousTitles)
      release()
      await waitForTotalCount({ label: "全20件" })
      const titles = await listTitles({ page })
      expect(titles).toHaveLength(20)
      expect(titles.every((title) => title.includes("Zenn"))).toBe(true)
    })

    it("条件に一致する記事がなければ、0 件と表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await searchWithEnter({ keyword: "react" })

      // Assert
      await page.getByText("記事がありません").waitFor()
      expect(await getTotalCount().innerText()).toBe("全0件")
    })

    it("リンク切れの記事を、件数に含めない", async () => {
      // Arrange
      await deleteArticles({ db })
      await insertArticles({
        db,
        seeds: [
          ...buildSeeds(),
          { title: "リンク切れの記事", isLinkBroken: true },
        ],
      })

      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await getTotalCount().innerText()).toBe("全45件")
    })
  })

  describe("検索・取得先・表示件数・全体の件数の配置", () => {
    const readBoxes = async () => {
      const heading = await page
        .getByRole("heading", { name: "記事一覧" })
        .boundingBox()
      const search = await page.getByRole("search").boundingBox()
      const source = await getSourceSelector().boundingBox()
      const pageSize = await getPageSizeSelect().boundingBox()
      const totalCount = await getTotalCount().boundingBox()
      const list = await page
        .getByRole("list")
        .filter({ has: page.getByRole("listitem") })
        .boundingBox()
      return {
        heading: heading!,
        search: search!,
        source: source!,
        pageSize: pageSize!,
        totalCount: totalCount!,
        list: list!,
      }
    }

    type Box = Awaited<ReturnType<typeof readBoxes>>["heading"]

    const expectAbove = ({ upper, lower }: { upper: Box; lower: Box }) => {
      expect(upper.y + upper.height).toBeLessThanOrEqual(lower.y)
    }

    // 同じ行に、重ならずに並んでいることを確認する
    const expectLeftOf = ({ left, right }: { left: Box; right: Box }) => {
      expect(left.x + left.width).toBeLessThanOrEqual(right.x)
      expect(left.y).toBeLessThan(right.y + right.height)
      expect(right.y).toBeLessThan(left.y + left.height)
    }

    const expectRightAligned = ({ box, list }: { box: Box; list: Box }) => {
      expect(box.x + box.width).toBeCloseTo(list.x + list.width, 0)
    }

    const expectSingleRow = async () => {
      const { heading, search, source, pageSize, totalCount, list } =
        await readBoxes()
      expectAbove({ upper: heading, lower: search })
      expectLeftOf({ left: search, right: source })
      expectLeftOf({ left: source, right: pageSize })
      expectLeftOf({ left: pageSize, right: totalCount })
      expect(search.x).toBeCloseTo(list.x, 0)
      expectRightAligned({ box: totalCount, list })
    }

    const expectTwoRows = async () => {
      const { heading, search, source, pageSize, totalCount, list } =
        await readBoxes()
      expectAbove({ upper: heading, lower: search })
      expect(search.x).toBeCloseTo(list.x, 0)
      expect(search.width).toBeCloseTo(list.width, 0)
      expectAbove({ upper: search, lower: source })
      expectLeftOf({ left: source, right: pageSize })
      expectRightAligned({ box: totalCount, list })
    }

    beforeEach(async () => {
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
    })

    it("幅 1100px の画面では、見出しの下の行に、検索・取得先・表示件数・全体の件数をこの順に並べる", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 1100, height: 800 })

      // Assert
      await expectSingleRow()
      expect(await readPageWidth()).toBe(1100)
    })

    it("幅 640px の画面では、見出しの下の行に、検索・取得先・表示件数・全体の件数をこの順に並べる", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 640, height: 800 })

      // Assert
      await expectSingleRow()
      expect(await readPageWidth()).toBe(640)
    })

    it("幅 390px の画面では、検索を画面の幅で表示し、その下の行の右端に取得先・表示件数・全体の件数を並べる", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 390, height: 844 })

      // Assert
      await expectTwoRows()
      const { pageSize, totalCount } = await readBoxes()
      expectLeftOf({ left: pageSize, right: totalCount })
      expect(await readPageWidth()).toBe(390)
    })

    it("幅 320px の画面では、検索を画面の幅で表示し、その下の行に取得先と表示件数を並べ、件数を選択できる", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      await page.setViewportSize({ width: 320, height: 568 })

      // Act
      await selectPageSize({ label: "50件" })

      // Assert
      await expectTwoRows()
      expect(await readPageWidth()).toBe(320)
      expect(await listTitles({ page })).toHaveLength(45)
    })

    it("幅 320px の画面で全体の件数が 4 桁であれば、3 桁ごとにカンマで区切り、表示件数の次の行の右端に折り返す", async () => {
      // Arrange
      await deleteArticles({ db })
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 1234 }) })
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 320, height: 568 })

      // Assert
      expect(await getTotalCount().innerText()).toBe("全1,234件")
      await expectTwoRows()
      const { pageSize, totalCount, list } = await readBoxes()
      expectAbove({ upper: pageSize, lower: totalCount })
      expectRightAligned({ box: pageSize, list })
      expect(await readPageWidth()).toBe(320)
    })
  })

  describe("タイトルの検索", () => {
    const buildSeriesTitles = ({
      series,
      from,
      to,
    }: {
      series: string
      from: number
      to: number
    }) =>
      Array.from(
        { length: to - from + 1 },
        (_, index) => `${series} ${from + index}`,
      )

    // 投稿日時が newestAt から 1 日ずつ古くなる記事を、count 件作成する。
    // タイトルの番号が新しい順の位置と一致する
    const buildSeriesSeeds = ({
      sourceSlug,
      series,
      count,
      newestAt,
    }: {
      sourceSlug: "qiita" | "zenn"
      series: string
      count: number
      newestAt: Date
    }) =>
      buildSeriesTitles({ series, from: 1, to: count }).map((title, index) => ({
        sourceSlug,
        title,
        publishedAt: new Date(newestAt.getTime() - index * 24 * 60 * 60 * 1000),
      }))

    // 検索しない場合の 1 ページ目に「Vue 入門」が表示されないよう、「Vue 入門」を他の記事より古い記事とする
    beforeEach(async () => {
      const newArticlesAt = new Date("2026-12-20T00:00:00.000Z")
      const oldArticlesAt = new Date("2026-10-31T00:00:00.000Z")
      await insertArticles({
        db,
        seeds: [
          ...buildSeriesSeeds({
            sourceSlug: "qiita",
            series: "Qiita の記事",
            count: 42,
            newestAt: newArticlesAt,
          }),
          ...buildSeriesSeeds({
            sourceSlug: "zenn",
            series: "Zenn の記事",
            count: 18,
            newestAt: newArticlesAt,
          }),
          ...buildSeriesSeeds({
            sourceSlug: "qiita",
            series: "Qiita の Vue 入門",
            count: 45,
            newestAt: oldArticlesAt,
          }),
          ...buildSeriesSeeds({
            sourceSlug: "zenn",
            series: "Zenn の Vue 入門",
            count: 25,
            newestAt: oldArticlesAt,
          }),
        ],
      })
    })

    it("URL にキーワードがなければ、空の入力欄と「検索」ボタンを表示する", async () => {
      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await getKeywordInput().inputValue()).toBe("")
      expect(await getKeywordInput().getAttribute("placeholder")).toBe(
        "タイトルを検索",
      )
      expect(await getSearchButton().isVisible()).toBe(true)
    })

    it("Enter キーで検索すると、取得先と件数を維持し、キーワードを含む記事の 1 ページ目を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita&page=2&pageSize=20" })

      // Act
      await searchWithEnter({ keyword: "vue" })

      // Assert
      await waitForTitles({
        titles: buildSeriesTitles({
          series: "Qiita の Vue 入門",
          from: 1,
          to: 20,
        }),
      })
      expect(await readPageCount()).toBe(3)
      expect(await isKeywordInputFocused()).toBe(false)
      expect(page.url()).toBe(url("/?keyword=vue&source=qiita&pageSize=20"))
    })

    it("「検索」ボタンで検索すると、前後の空白を除いたキーワードを含む、全ての取得先の記事を表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      await getKeywordInput().fill(" vue ")

      // Act
      await getSearchButton().click()

      // Assert: 投稿日時が同じ記事は、後から保存した Zenn の記事を先に表示する
      await waitForTitles({
        titles: Array.from({ length: 10 }, (_, index) => [
          `Zenn の Vue 入門 ${index + 1}`,
          `Qiita の Vue 入門 ${index + 1}`,
        ]).flat(),
      })
      expect(await readPageCount()).toBe(4)
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue"))
    })

    it("全角の空白で区切った複数のキーワードで検索すると、全てのキーワードを含む記事だけを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await searchWithEnter({ keyword: "入門　qiita" })

      // Assert
      await waitForTitles({
        titles: buildSeriesTitles({
          series: "Qiita の Vue 入門",
          from: 1,
          to: 20,
        }),
      })
      expect(await readPageCount()).toBe(3)
    })

    it("英字の大文字と小文字、全角と半角、ひらがなとカタカナを区別せずに検索し、タイトルと入力欄は元の表記のまま表示する", async () => {
      // Arrange
      await deleteArticles({ db })
      await insertArticles({
        db,
        seeds: [
          { title: "ＡＩ でデータを整理する" },
          { title: "AI の基礎" },
          { title: "ﾃﾞｰﾀ取得の入門" },
        ],
      })
      page = await openPage({ path: "/" })

      // Act, Assert: 英字の大文字と小文字、全角と半角
      await searchWithEnter({ keyword: "ai" })
      await waitForTitles({ titles: ["AI の基礎", "ＡＩ でデータを整理する"] })
      expect(await getKeywordInput().inputValue()).toBe("ai")

      // Act, Assert: ひらがなとカタカナ
      await searchWithEnter({ keyword: "でーた" })
      await waitForTitles({
        titles: ["ﾃﾞｰﾀ取得の入門", "ＡＩ でデータを整理する"],
      })
      expect(await getKeywordInput().inputValue()).toBe("でーた")
    })

    it("記号を、その文字として検索する", async () => {
      // Arrange
      await deleteArticles({ db })
      await insertArticles({
        db,
        seeds: [
          { title: "達成率 100% の記事" },
          { title: "達成率 1000 件の記事" },
          { title: "C++ 入門" },
          { title: "C 入門" },
          { title: "snake_case" },
          { title: "snake-case" },
        ],
      })
      page = await openPage({ path: "/" })

      // Act, Assert: %
      await searchWithEnter({ keyword: "１００％" })
      await waitForTitles({ titles: ["達成率 100% の記事"] })

      // Act, Assert: +
      await searchWithEnter({ keyword: "C++" })
      await waitForTitles({ titles: ["C++ 入門"] })

      // Act, Assert: _
      await searchWithEnter({ keyword: "e_c" })
      await waitForTitles({ titles: ["snake_case"] })
    })

    it("入力欄を空白だけにして検索すると、取得先と件数を維持し、検索を解除した 1 ページ目を表示する", async () => {
      // Arrange
      page = await openPage({
        path: "/?keyword=vue&source=qiita&page=2&pageSize=20",
      })

      // Act
      await searchWithEnter({ keyword: "  " })

      // Assert
      await waitForTitles({
        titles: buildSeriesTitles({ series: "Qiita の記事", from: 1, to: 20 }),
      })
      expect(await readPageCount()).toBe(5)
      expect(await getKeywordInput().inputValue()).toBe("")
      expect(page.url()).toBe(url("/?source=qiita&pageSize=20"))
    })

    it("2 ページ目で同じキーワードを再度検索すると 1 ページ目を表示し、同じ条件で再度検索すると入力欄の空白だけを除く", async () => {
      // Arrange
      page = await openPage({ path: "/?keyword=vue&page=2" })

      // Act, Assert: 2 ページ目での検索
      await getKeywordInput().press("Enter")
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(page.url()).toBe(url("/?keyword=vue"))

      // Act, Assert: 同じ条件での検索
      const titles = await listTitles({ page })
      await searchWithEnter({ keyword: "vue " })
      await expect
        .poll(async () => await getKeywordInput().inputValue())
        .toBe("vue")
      expect(await isKeywordInputFocused()).toBe(false)
      expect(await listTitles({ page })).toEqual(titles)
      expect(page.url()).toBe(url("/?keyword=vue"))
    })

    it("ページ・件数・取得先を切り替えても、キーワードを維持する", async () => {
      // Arrange
      page = await openPage({ path: "/?keyword=vue&source=qiita" })

      // Act, Assert: ページの切り替え
      await selectPageNumber({ pageNumber: 2 })
      expect(await listTitles({ page })).toEqual(
        buildSeriesTitles({ series: "Qiita の Vue 入門", from: 21, to: 40 }),
      )
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue&source=qiita&page=2"))

      // Act, Assert: 件数の切り替え
      await selectPageSize({ label: "50件" })
      expect(await listTitles({ page })).toEqual(
        buildSeriesTitles({ series: "Qiita の Vue 入門", from: 1, to: 45 }),
      )
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue&source=qiita&pageSize=50"))

      // Act, Assert: 取得先の切り替え
      await selectSource({ name: "Zenn" })
      expect(await listTitles({ page })).toEqual(
        buildSeriesTitles({ series: "Zenn の Vue 入門", from: 1, to: 25 }),
      )
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue&source=zenn&pageSize=50"))
    })

    it("検索中に、入力しただけで検索せずに取得先を切り替えると、検索中のキーワードを維持し、入力欄にも表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?keyword=vue" })
      await getKeywordInput().fill("記事")

      // Act
      await selectSource({ name: "Zenn" })

      // Assert
      expect(await listTitles({ page })).toEqual(
        buildSeriesTitles({ series: "Zenn の Vue 入門", from: 1, to: 20 }),
      )
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue&source=zenn"))
    })

    it("検索していない状態で、入力しただけで検索せずに取得先を切り替えると、検索せず、入力欄を空にする", async () => {
      // Arrange: 検索された場合と区別できるよう、該当する記事がないキーワードを入力する
      page = await openPage({ path: "/" })
      await getKeywordInput().fill("react")

      // Act
      await selectSource({ name: "Zenn" })

      // Assert
      expect(await listTitles({ page })).toEqual([
        ...buildSeriesTitles({ series: "Zenn の記事", from: 1, to: 18 }),
        ...buildSeriesTitles({ series: "Zenn の Vue 入門", from: 1, to: 2 }),
      ])
      expect(await getKeywordInput().inputValue()).toBe("")
      expect(page.url()).toBe(url("/?source=zenn"))
    })

    it("URL のキーワード・取得先・ページ番号を適用した記事を表示し、再読み込みしても維持する", async () => {
      // Arrange
      const titles = buildSeriesTitles({
        series: "Zenn の Vue 入門",
        from: 21,
        to: 25,
      })

      // Act, Assert: 表示
      page = await openPage({ path: "/?keyword=vue&source=zenn&page=2" })
      expect(await listTitles({ page })).toEqual(titles)
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue&source=zenn&page=2"))

      // Act, Assert: 再読み込み
      const response = await page.reload()
      expect(response!.status()).toBe(200)
      expect(await listTitles({ page })).toEqual(titles)
      expect(await getKeywordInput().inputValue()).toBe("vue")
      expect(page.url()).toBe(url("/?keyword=vue&source=zenn&page=2"))
    })

    it("ブラウザの戻る・進む操作で、検索の前と後の記事とキーワードを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      const allTitles = await listTitles({ page })
      await searchWithEnter({ keyword: "vue" })
      await expect
        .poll(async () => await listTitles({ page }))
        .not.toEqual(allTitles)
      const foundTitles = await listTitles({ page })

      // Act, Assert: 戻る操作
      await page.goBack()
      await waitForTitles({ titles: allTitles })
      expect(await getKeywordInput().inputValue()).toBe("")

      // Act, Assert: 進む操作
      await page.goForward()
      await waitForTitles({ titles: foundTitles })
      expect(await getKeywordInput().inputValue()).toBe("vue")
    })

    it("該当する記事がなければ、その旨を表示してページ選択を表示せず、続けて検索できる", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })

      // Act, Assert: 該当する記事がない検索
      await searchWithEnter({ keyword: "react" })
      await page.getByText("記事がありません").waitFor()
      expect(await page.getByRole("navigation").count()).toBe(0)
      expect(await getKeywordInput().inputValue()).toBe("react")
      expect(await getSourceSelector().isVisible()).toBe(true)
      expect(await getPageSizeSelect().isVisible()).toBe(true)

      // Act, Assert: 該当する記事がある検索
      await searchWithEnter({ keyword: "vue" })
      await waitForTitles({
        titles: buildSeriesTitles({
          series: "Qiita の Vue 入門",
          from: 1,
          to: 20,
        }),
      })
    })

    it("スクロールした位置で検索すると、画面の先頭に移動する", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita" })
      await getKeywordInput().fill("vue")
      await page.evaluate("window.scrollTo({ top: 300 })")
      expect(await readScrollTop()).toBeGreaterThan(0)

      // Act: 入力欄の位置までスクロールしないよう、locator ではなく page から入力する
      await page.keyboard.press("Enter")

      // Assert
      await waitForTitles({
        titles: buildSeriesTitles({
          series: "Qiita の Vue 入門",
          from: 1,
          to: 20,
        }),
      })
      await expect.poll(readScrollTop).toBe(0)
    })

    it("取得が完了するまで、前の一覧を維持して進捗バーを表示し、入力と検索を受け付けない", async () => {
      // Arrange
      page = await openPage({ path: "/?source=qiita&page=2" })
      const previousTitles = await listTitles({ page })
      const release = await holdArticles()
      await searchWithEnter({ keyword: "vue" })
      await getProgressBar().waitFor()

      // Act
      await clickBlocked({ locator: getKeywordInput() })
      await page.keyboard.type("react")
      await clickBlocked({ locator: getSearchButton() })

      // Assert
      expect(await getProgressBar().isVisible()).toBe(true)
      expect(await listTitles({ page })).toEqual(previousTitles)
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(await getKeywordInput().inputValue()).toBe("vue")
      release()
      await waitForTitles({
        titles: buildSeriesTitles({
          series: "Qiita の Vue 入門",
          from: 1,
          to: 20,
        }),
      })
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(page.url()).toBe(url("/?keyword=vue&source=qiita"))
    })

    it("入力欄には 50 文字まで入力できる", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await getKeywordInput().pressSequentially("a".repeat(51))

      // Assert
      expect(await getKeywordInput().inputValue()).toBe("a".repeat(50))
    })

    describe("URL の不正なキーワード", () => {
      const expectNotSearched = async () => {
        await waitForSelectedSource({ name: "Qiita" })
        await waitForSelectedPageSize({ label: "50件" })
        await waitForCurrentPage({ page, pageNumber: 1 })
        expect(await listTitles({ page })).toEqual([
          ...buildSeriesTitles({ series: "Qiita の記事", from: 1, to: 42 }),
          ...buildSeriesTitles({ series: "Qiita の Vue 入門", from: 1, to: 8 }),
        ])
        expect(await getKeywordInput().inputValue()).toBe("")
        expect(page.url()).toBe(url("/?source=qiita&pageSize=50"))
      }

      it("キーワードが空白だけであれば、検索せず、URL からキーワードを除く", async () => {
        // Act
        page = await openPage({
          path: "/?keyword=%20&source=qiita&pageSize=50",
          statuses: [302, 200],
        })

        // Assert
        await expectNotSearched()
      })

      it("キーワードに値の指定がなければ、検索せず、URL からキーワードを除く", async () => {
        // Act
        page = await openPage({
          path: "/?keyword&source=qiita&pageSize=50",
          statuses: [302, 200],
        })

        // Assert
        await expectNotSearched()
      })

      it("キーワードが複数指定されていれば、検索せず、URL からキーワードを除く", async () => {
        // Act
        page = await openPage({
          path: "/?keyword=vue&keyword=nuxt&source=qiita&pageSize=50",
          statuses: [302, 200],
        })

        // Assert
        await expectNotSearched()
      })

      it("キーワードが 51 文字であれば、検索せず、URL からキーワードを除く", async () => {
        // Act
        page = await openPage({
          path: `/?keyword=${"a".repeat(51)}&source=qiita&pageSize=50`,
          statuses: [302, 200],
        })

        // Assert
        await expectNotSearched()
      })

      it("ページ番号が検索後の範囲外であれば、キーワードを維持し、URL からページ番号を除く", async () => {
        // Act: 検索しない場合は 5 ページ目が存在する
        page = await openPage({
          path: "/?keyword=vue&page=5",
          statuses: [302, 200],
        })

        // Assert
        await waitForCurrentPage({ page, pageNumber: 1 })
        expect((await listTitles({ page }))[0]).toBe("Zenn の Vue 入門 1")
        expect(await getKeywordInput().inputValue()).toBe("vue")
        expect(page.url()).toBe(url("/?keyword=vue"))
      })
    })
  })

  describe("リンク切れの記事", () => {
    const BROKEN_TITLES = ["Qiita の記事 3", "Zenn の記事 5"]

    const buildSeeds = () =>
      buildSeedsOfEachSource({ qiitaCount: 21, zennCount: 21 })

    const insertPartlyBrokenArticles = async () => {
      await insertArticles({
        db,
        seeds: buildSeeds().map((seed) => ({
          ...seed,
          isLinkBroken: BROKEN_TITLES.includes(seed.title),
        })),
      })
    }

    it("リンク切れの記事を除き、残りの記事を投稿日時の新しい順に 20 件ずつ表示する", async () => {
      // Arrange: 投稿日時が同じ記事は、後に保存した Zenn の記事を先に表示する
      await insertPartlyBrokenArticles()
      const titles = Array.from({ length: 21 }, (_, index) => [
        `Zenn の記事 ${index + 1}`,
        `Qiita の記事 ${index + 1}`,
      ])
        .flat()
        .filter((title) => !BROKEN_TITLES.includes(title))

      // Act, Assert: 1 ページ目
      page = await openPage({ path: "/" })
      expect(await listTitles({ page })).toEqual(titles.slice(0, 20))
      expect(await readPageCount()).toBe(2)

      // Act, Assert: 2 ページ目
      await selectPageNumber({ pageNumber: 2 })
      expect(await listTitles({ page })).toEqual(titles.slice(20))
    })

    it("取得先で絞り込んだ場合も、リンク切れの記事を除いた件数でページに分ける", async () => {
      // Arrange
      await insertPartlyBrokenArticles()

      // Act
      page = await openPage({ path: "/?source=qiita" })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 21 }).filter(
          (title) => !BROKEN_TITLES.includes(title),
        ),
      )
      expect(
        await getPagination({ page, position: "下" })
          .getByText("2", { exact: true })
          .count(),
      ).toBe(0)
    })

    it("検索した場合も、リンク切れの記事を除く", async () => {
      // Arrange: リンク切れの「Qiita の記事 3」も、キーワードを含む
      await insertPartlyBrokenArticles()
      page = await openPage({ path: "/" })

      // Act
      await searchWithEnter({ keyword: "qiita 3" })

      // Assert
      await waitForTitles({ titles: ["Qiita の記事 13"] })
    })

    it("リンク切れの判定が解除されると、投稿日時の順の位置に再び表示する", async () => {
      // Arrange
      await insertPartlyBrokenArticles()
      page = await openPage({ path: "/?source=qiita" })
      expect(await listTitles({ page })).not.toContain("Qiita の記事 3")
      await restoreBrokenArticle({ db, title: "Qiita の記事 3" })

      // Act
      const response = await page.reload()

      // Assert
      expect(response!.status()).toBe(200)
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 20 }),
      )
      expect(await readPageCount()).toBe(2)
    })

    it("ページ番号がリンク切れの記事を除いた後の範囲外であれば、1 ページ目を表示し、URL からページ番号を除く", async () => {
      // Arrange: リンク切れの記事を含めると、42 件で 3 ページ目が存在する
      await insertPartlyBrokenArticles()

      // Act
      page = await openPage({ path: "/?page=3", statuses: [302, 200] })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect((await listTitles({ page }))[0]).toBe("Zenn の記事 1")
      expect(page.url()).toBe(url("/"))
    })

    it("全ての記事がリンク切れであれば、記事がない旨を表示し、ページ選択を表示しない", async () => {
      // Arrange
      await insertArticles({
        db,
        seeds: buildSeeds().map((seed) => ({ ...seed, isLinkBroken: true })),
      })

      // Act
      page = await openPage({ path: "/" })

      // Assert
      expect(await page.getByText("記事がありません").isVisible()).toBe(true)
      expect(await page.getByRole("navigation").count()).toBe(0)
    })
  })

  describe("URL の不正な指定", () => {
    beforeEach(async () => {
      await insertArticles({
        db,
        seeds: buildSeedsOfEachSource({ qiitaCount: 25, zennCount: 20 }),
      })
    })

    it("取得先が不正であれば、「全て」を選択した状態にし、URL から取得先を除く", async () => {
      // Act
      page = await openPage({ path: "/?source=unknown", statuses: [302, 200] })

      // Assert
      expect(await listSelectedSources()).toEqual(["全て"])
      expect(page.url()).toBe(url("/"))
    })

    it("取得先に値の指定がなければ、URL から取得先を除く", async () => {
      // Act
      page = await openPage({ path: "/?source", statuses: [302, 200] })

      // Assert
      expect(page.url()).toBe(url("/"))
    })

    it("ページ番号だけが不正であれば、取得先を維持し、URL からページ番号を除く", async () => {
      // Act
      page = await openPage({
        path: "/?source=qiita&page=abc",
        statuses: [302, 200],
      })

      // Assert
      expect(await listSelectedSources()).toEqual(["Qiita"])
      expect(page.url()).toBe(url("/?source=qiita"))
    })

    it("取得先だけが不正であれば、ページ番号を維持し、URL から取得先を除く", async () => {
      // Act
      page = await openPage({
        path: "/?source=unknown&page=2",
        statuses: [302, 200],
      })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(page.url()).toBe(url("/?page=2"))
    })

    it("ページ番号が絞り込み後の範囲外であれば、URL からページ番号を除く", async () => {
      // Act: 全ての取得先では 3 ページ目が存在する
      page = await openPage({
        path: "/?source=qiita&page=3",
        statuses: [302, 200],
      })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(page.url()).toBe(url("/?source=qiita"))
    })

    it("件数だけが不正であれば、取得先とページ番号を維持し、URL から件数を除く", async () => {
      // Act
      page = await openPage({
        path: "/?source=qiita&page=2&pageSize=30",
        statuses: [302, 200],
      })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(await getPageSizeSelect().innerText()).toBe("20件")
      expect(page.url()).toBe(url("/?source=qiita&page=2"))
    })

    it("ページ番号が件数に応じた範囲外であれば、件数を維持し、URL からページ番号を除く", async () => {
      // Act: 20 件ずつの場合は 2 ページ目が存在する
      page = await openPage({
        path: "/?source=qiita&page=2&pageSize=50",
        statuses: [302, 200],
      })

      // Assert
      expect(await getPageSizeSelect().innerText()).toBe("50件")
      expect(await listTitles({ page })).toEqual(
        buildSourceTitles({ name: "Qiita", from: 1, to: 25 }),
      )
      expect(page.url()).toBe(url("/?source=qiita&pageSize=50"))
    })

    it("全ての指定が不正であれば、全ての指定を URL から除く", async () => {
      // Act
      page = await openPage({
        path: "/?source=unknown&page=0&pageSize=abc",
        statuses: [302, 200],
      })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 1 })
      expect(await listSelectedSources()).toEqual(["全て"])
      expect(await getPageSizeSelect().innerText()).toBe("20件")
      expect(page.url()).toBe(url("/"))
    })

    it("記事がない場合も、不正な指定だけを URL から除く", async () => {
      // Arrange
      await deleteArticles({ db })

      // Act: このアプリで使用しない指定も維持することを確認するため、utm_source を付ける
      page = await openPage({
        path: "/?source=zenn&page=0&pageSize=30&utm_source=test",
        statuses: [302, 200],
      })

      // Assert
      expect(await listSelectedSources()).toEqual(["Zenn"])
      expect(await getPageSizeSelect().innerText()).toBe("20件")
      expect(page.url()).toBe(url("/?utm_source=test&source=zenn"))
    })

    it("有効な指定だけであれば、URL を変更しない", async () => {
      // Act: 02 は 2 ページ目として有効とする
      page = await openPage({ path: "/?source=qiita&page=02&pageSize=20" })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 2 })
      expect(page.url()).toBe(url("/?source=qiita&page=02&pageSize=20"))
    })
  })

  describe("スマートフォンの幅", () => {
    it("件数の選択肢を、ページ選択のアイコンより前面に表示する", async () => {
      // Arrange: 選択肢が「次のページ」のアイコンに重なるよう、2 ページ分の記事と 360px の幅にする。
      // 選択肢を開いている間はページ選択を役割で検索できないため、先に位置を取得する
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 40 }) })
      page = await openPage({ path: "/" })
      await page.setViewportSize({ width: 360, height: 844 })
      const box = await getPagination({ page, position: "上" })
        .getByRole("link", { name: "次のページ" })
        .boundingBox()
      const center = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }

      // Act
      await getPageSizeSelect().click()

      // Assert: 選択肢を開いている間は背後の要素が elementFromPoint の対象外になるため、対象に戻してから最前面の要素を確認する。
      // 選択肢は開いた直後には位置が確定していないため、前面に表示されるまで繰り返し確認する
      await page.addStyleTag({
        content: "body { pointer-events: auto !important }",
      })
      const isListboxOnTop = async () =>
        await page.evaluate(
          ({ x, y }) =>
            document.elementFromPoint(x, y)?.closest('[role="listbox"]') !=
            null,
          center,
        )
      await expect.poll(isListboxOnTop).toBe(true)
    })

    it("ページ番号が 3 桁の場合に、横方向にスクロールせずに表示する", async () => {
      // Arrange
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 2500 }) })
      page = await openPage({ path: "/?page=113" })

      // Act
      await page.setViewportSize({ width: 320, height: 568 })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 113 })
      expect(await readPageWidth()).toBe(320)
    })

    it("タイトルに空白のない長い文字列があれば、折り返し、横方向にスクロールせずに全体を表示する", async () => {
      // Arrange
      const title =
        "useAsyncDataWithTypeScriptGenericsAndRuntimeConfigValidation"
      await insertArticles({ db, seeds: [{ title }] })
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 320, height: 568 })

      // Assert
      const lineFits = await listLineFits({ text: title })
      expect(lineFits.length).toBeGreaterThan(1)
      expect(lineFits).not.toContain(false)
      expect(await readPageWidth()).toBe(320)
    })

    it("著者名が空白のない長い文字列であれば、折り返し、横方向にスクロールせずに全体を表示する", async () => {
      // Arrange
      const author =
        "frontend_engineer_who_loves_typescript_and_vue_and_nuxt_2026"
      await insertArticles({ db, seeds: [{ title: "記事", author }] })
      page = await openPage({ path: "/" })

      // Act
      await page.setViewportSize({ width: 320, height: 568 })

      // Assert
      const lineFits = await listLineFits({ text: author })
      expect(lineFits.length).toBeGreaterThan(1)
      expect(lineFits).not.toContain(false)
      expect(await readPageWidth()).toBe(320)
    })
  })

  describe("ページの切り替え", () => {
    beforeEach(async () => {
      await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
    })

    it("一覧の上と下にページ番号を表示し、同じページ番号を選択した状態にする", async () => {
      // Act
      page = await openPage({ path: "/?page=2" })

      // Assert
      await waitForCurrentPage({ page, pageNumber: 2 })
      const topBox = await getPagination({ page, position: "上" }).boundingBox()
      const listBox = await page
        .getByRole("list")
        .filter({ has: page.getByRole("listitem") })
        .boundingBox()
      const bottomBox = await getPagination({
        page,
        position: "下",
      }).boundingBox()
      expect(topBox!.y + topBox!.height).toBeLessThanOrEqual(listBox!.y)
      expect(listBox!.y + listBox!.height).toBeLessThanOrEqual(bottomBox!.y)
    })

    it("上のページ番号を選択すると、そのページの記事を表示し、URL にページ番号を含める", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await selectPageNumber({ pageNumber: 2, position: "上" })

      // Assert
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 21, to: 40 }),
      )
      expect(new URL(page.url()).searchParams.get("page")).toBe("2")
    })

    it("下のページ番号を選択すると、そのページの記事を表示し、URL にページ番号を含める", async () => {
      // Arrange
      page = await openPage({ path: "/" })

      // Act
      await selectPageNumber({ pageNumber: 2, position: "下" })

      // Assert
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 21, to: 40 }),
      )
      expect(new URL(page.url()).searchParams.get("page")).toBe("2")
    })

    it("下のページ番号を選択すると、画面の先頭に移動する", async () => {
      // Arrange
      page = await openPage({ path: "/" })
      await getPagination({ page, position: "下" }).scrollIntoViewIfNeeded()
      expect(await readScrollTop()).toBeGreaterThan(0)

      // Act
      await selectPageNumber({ pageNumber: 2, position: "下" })

      // Assert
      await expect.poll(readScrollTop).toBe(0)
    })

    it("ブラウザの戻る操作で、ページ番号を選択する前のページを表示する", async () => {
      // Arrange
      page = await openPage({ path: "/?page=3" })
      await selectPageNumber({ pageNumber: 2 })

      // Act
      await page.goBack()

      // Assert
      await waitForCurrentPage({ page, pageNumber: 3 })
      expect(await listTitles({ page })).toEqual(
        buildTitles({ from: 41, to: 45 }),
      )
    })
  })
})

// 共有先のサービスは JavaScript を実行せずに読み取る場合があるため、ブラウザを使用せず、サーバーが返す HTML を確認する
describe("ホーム画面の OGP", () => {
  const fetchHtml = async ({ path }: { path: string }) => {
    const response = await fetch(path, { redirect: "manual" })
    expect(response.status).toBe(200)
    return await response.text()
  }

  const listPreviewTags = ({ html }: { html: string }) =>
    html.match(/<meta (?:property="og:|name="twitter:)[^>]*>/g)

  it("タイトルにアプリ名を設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain('<meta property="og:title" content="blue-thunder">')
  })

  it("説明を設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain(
      '<meta property="og:description" content="それは儚い夏の夢">',
    )
  })

  it("種類を website に設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain('<meta property="og:type" content="website">')
  })

  it("URL に、本番のホーム画面の URL を設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain(
      '<meta property="og:url" content="https://blue-thunder.zen96k.vercel.app">',
    )
  })

  it("画像を絶対 URL で設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain(
      '<meta property="og:image" content="https://blue-thunder.zen96k.vercel.app/og-image.png">',
    )
  })

  it("画像の代替テキストに、画像と同じ内容を設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain(
      '<meta property="og:image:alt" content="blue-thunder それは儚い夏の夢">',
    )
  })

  it("X のカードの種類を、画像を大きく表示する種類に設定する", async () => {
    // Act
    const html = await fetchHtml({ path: "/" })

    // Assert
    expect(html).toContain(
      '<meta name="twitter:card" content="summary_large_image">',
    )
  })

  it("設定した幅と高さの PNG 画像を返す", async () => {
    // Arrange
    const html = await fetchHtml({ path: "/" })

    // Act
    const response = await fetch("/og-image.png")

    // Assert: PNG の幅はオフセット 16、高さはオフセット 20 から、4 バイトずつ記録されている
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toBe("image/png")
    const image = Buffer.from(await response.arrayBuffer())
    expect(image.readUInt32BE(16)).toBe(1200)
    expect(image.readUInt32BE(20)).toBe(630)
    expect(html).toContain('<meta property="og:image:width" content="1200">')
    expect(html).toContain('<meta property="og:image:height" content="630">')
  })

  it("URL に取得先とページ番号があっても、同じ内容を設定する", async () => {
    // Arrange
    await insertArticles({ db, seeds: buildDatedSeeds({ count: 21 }) })
    const homeHtml = await fetchHtml({ path: "/" })

    // Act: 転送先のホーム画面の HTML を誤って確認しないよう、転送には追従しない
    const response = await fetch("/?source=qiita&page=2", {
      redirect: "manual",
    })

    // Assert
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(listPreviewTags({ html })).toHaveLength(9)
    expect(listPreviewTags({ html })).toEqual(
      listPreviewTags({ html: homeHtml }),
    )
  })
})
