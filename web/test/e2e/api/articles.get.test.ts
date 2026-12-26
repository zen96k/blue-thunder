import { $fetch } from "@nuxt/test-utils/e2e"
import { beforeEach, describe, expect, it } from "vitest"
import {
  buildDatedSeeds,
  buildTitles,
  insertArticles,
} from "../support/articles-db.ts"
import { setupApp } from "../support/setup-app.ts"

type ArticlesResponse = {
  page: number
  total: number
  articles: { title: string }[]
}

const { db } = await setupApp({ browser: false })

describe("記事の API", () => {
  const fetchArticles = async ({ path }: { path: string }) => {
    const response = await $fetch<ArticlesResponse>(path)
    return {
      page: response.page,
      total: response.total,
      titles: response.articles.map((article) => article.title),
    }
  }

  beforeEach(async () => {
    await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })
  })

  it("指定したページの記事 20 件と総数を返す", async () => {
    // Act
    const result = await fetchArticles({ path: "/api/articles?page=2" })

    // Assert
    expect(result).toEqual({
      page: 2,
      total: 45,
      titles: buildTitles({ from: 21, to: 40 }),
    })
  })

  it("最後のページでは、残りの記事と総数を返す", async () => {
    // Act
    const result = await fetchArticles({ path: "/api/articles?page=3" })

    // Assert
    expect(result).toEqual({
      page: 3,
      total: 45,
      titles: buildTitles({ from: 41, to: 45 }),
    })
  })

  it("ページ番号がなければ、1 ページ目を返す", async () => {
    // Act
    const result = await fetchArticles({ path: "/api/articles" })

    // Assert
    expect(result).toEqual({
      page: 1,
      total: 45,
      titles: buildTitles({ from: 1, to: 20 }),
    })
  })

  it("ページ番号が不正であれば、1 ページ目を返す", async () => {
    // Act
    const result = await fetchArticles({ path: "/api/articles?page=abc" })

    // Assert
    expect(result).toEqual({
      page: 1,
      total: 45,
      titles: buildTitles({ from: 1, to: 20 }),
    })
  })

  it("ページ番号が範囲外であれば、1 ページ目を返す", async () => {
    // Act
    const result = await fetchArticles({ path: "/api/articles?page=4" })

    // Assert
    expect(result).toEqual({
      page: 1,
      total: 45,
      titles: buildTitles({ from: 1, to: 20 }),
    })
  })
})
