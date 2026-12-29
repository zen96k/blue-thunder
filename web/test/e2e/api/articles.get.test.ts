import { $fetch } from "@nuxt/test-utils/e2e"
import { describe, expect, it } from "vitest"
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
})
