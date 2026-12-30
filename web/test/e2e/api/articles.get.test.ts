import { $fetch } from "@nuxt/test-utils/e2e"
import { describe, expect, it } from "vitest"
import {
  buildDatedSeeds,
  buildSeedsOfEachSource,
  buildSourceTitles,
  buildTitles,
  insertArticles,
} from "../support/articles-db.ts"
import { setupApp } from "../support/setup-app.ts"

type ArticlesResponse = {
  source: string | null
  sources: { slug: string; name: string }[]
  page: number
  pageSize: number
  total: number
  articles: { title: string }[]
}

const { db } = await setupApp({ browser: false })

// 値の検証・並び順・ページの分割は listArticles の単体テストで確認し、ここでは URL の指定が反映されることに限定する
describe("記事の API", () => {
  it("指定したページの記事 20 件と総数を返す", async () => {
    // Arrange
    await insertArticles({ db, seeds: buildDatedSeeds({ count: 45 }) })

    // Act
    const response = await $fetch<ArticlesResponse>("/api/articles?page=2")

    // Assert
    expect(response.page).toBe(2)
    expect(response.total).toBe(45)
    expect(response.articles.map((article) => article.title)).toEqual(
      buildTitles({ from: 21, to: 40 }),
    )
  })

  it("取得先を指定すると、その取得先の記事・総数と、全ての取得先を返す", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: [
        { slug: "qiita", title: "Qiita の記事" },
        { slug: "zenn", title: "Zenn の記事" },
      ],
    })

    // Act
    const response = await $fetch<ArticlesResponse>("/api/articles?source=zenn")

    // Assert
    expect(response.source).toBe("zenn")
    expect(response.sources).toEqual([
      { slug: "qiita", name: "Qiita" },
      { slug: "zenn", name: "Zenn" },
    ])
    expect(response.total).toBe(1)
    expect(response.articles.map((article) => article.title)).toEqual([
      "Zenn の記事",
    ])
  })

  it("件数を指定すると、取得先とページ番号と併せて適用する", async () => {
    // Arrange
    await insertArticles({
      db,
      seeds: buildSeedsOfEachSource({ qiitaCount: 87, zennCount: 43 }),
    })

    // Act
    const response = await $fetch<ArticlesResponse>(
      "/api/articles?source=qiita&page=2&pageSize=50",
    )

    // Assert
    expect(response.page).toBe(2)
    expect(response.pageSize).toBe(50)
    expect(response.total).toBe(87)
    expect(response.articles.map((article) => article.title)).toEqual(
      buildSourceTitles({ name: "Qiita", from: 51, to: 87 }),
    )
  })
})
