import { createPage, url } from "@nuxt/test-utils/e2e"

export type Page = Awaited<ReturnType<typeof createPage>>
export type ColorScheme = "light" | "dark"
export type PaginationPosition = "上" | "下"

// 外部のサイトの状態に結果が左右されないよう、テスト対象のサーバー以外への通信は空のページで応答する
export const openPage = async ({
  path,
  colorScheme = "light",
  timezoneId,
}: {
  path: string
  colorScheme?: ColorScheme
  timezoneId?: string
}) => {
  const page = await createPage(undefined, { colorScheme, timezoneId })
  const { origin } = new URL(url("/"))
  await page.context().route(
    (requestUrl) => requestUrl.origin !== origin,
    async (route) => {
      await route.fulfill({ contentType: "text/html", body: "" })
    },
  )
  await page.goto(url(path), { waitUntil: "hydration" })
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
