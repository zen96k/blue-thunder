import { createPage, url } from "@nuxt/test-utils/e2e"
import { expect } from "vitest"

export type Page = Awaited<ReturnType<typeof createPage>>
export type ColorScheme = "light" | "dark"
export type PaginationPosition = "上" | "下"

type PageResponse = NonNullable<Awaited<ReturnType<Page["goto"]>>>

// 転送があれば、転送元の応答から順にステータスコードを返す
const listStatuses = async ({ response }: { response: PageResponse }) => {
  const statuses = [response.status()]
  let request = response.request().redirectedFrom()
  while (request) {
    const redirectResponse = await request.response()
    statuses.unshift(redirectResponse!.status())
    request = request.redirectedFrom()
  }
  return statuses
}

// 画面を開き、ステータスコードを確認する。
// statuses には画面の応答の期待値を、転送があれば転送元から順に指定する。
// apiStatuses には、画面を開いた後にブラウザから呼び出す記事の API の期待値を、呼び出す順に指定する。
// 指定した数を超える呼び出しには、最後の期待値を適用する。
// 外部のサイトの状態に結果が左右されないよう、テスト対象のサーバー以外への通信は空のページで応答する
export const openPage = async ({
  path,
  colorScheme = "light",
  timezoneId,
  statuses = [200],
  apiStatuses = [200],
}: {
  path: string
  colorScheme?: ColorScheme
  timezoneId?: string
  statuses?: number[]
  apiStatuses?: number[]
}) => {
  const page = await createPage(undefined, { colorScheme, timezoneId })
  const { origin } = new URL(url("/"))
  await page.context().route(
    (requestUrl) => requestUrl.origin !== origin,
    async (route) => {
      await route.fulfill({ contentType: "text/html", body: "" })
    },
  )
  // 不一致でも呼び出し元が page を受け取って閉じられるよう、テストを中断しない expect.soft を使用する
  let apiCallCount = 0
  page.on("response", (response) => {
    if (response.url().startsWith(url("/api/articles"))) {
      const apiStatus = apiStatuses[apiCallCount] ?? apiStatuses.at(-1)
      apiCallCount += 1
      expect.soft(response.status(), response.url()).toBe(apiStatus)
    }
  })
  const response = await page.goto(url(path), { waitUntil: "hydration" })
  expect
    .soft(await listStatuses({ response: response! }), path)
    .toEqual(statuses)
  return page
}

export const listTitles = async ({ page }: { page: Page }) =>
  await page.getByRole("listitem").getByRole("link").allInnerTexts()

export const getPagination = ({
  page,
  position,
}: {
  page: Page
  position: PaginationPosition
}) => page.getByRole("navigation", { name: `ページ選択（${position}）` })

// ページ番号の表示は記事の取得後に更新されるため、記事の一覧の切り替わりの待機にも使用する
export const waitForCurrentPage = async ({
  page,
  pageNumber,
}: {
  page: Page
  pageNumber: number
}) => {
  for (const position of ["上", "下"] as const) {
    await getPagination({ page, position })
      .locator('[aria-current="page"]')
      .getByText(String(pageNumber), { exact: true })
      .waitFor()
  }
}
