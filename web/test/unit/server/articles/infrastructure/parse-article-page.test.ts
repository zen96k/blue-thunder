import { fc, test } from "@fast-check/vitest"
import { describe, expect, it } from "vitest"
import { parseArticlePage } from "../../../../../server/articles/infrastructure/parse-article-page.ts"

const buildQiitaHtml = ({ pageData }: { pageData: unknown }) =>
  `<html><script type="application/json">{"other":1}</script>
<script type="application/json" data-js-react-on-rails-store="AppStoreWithReactOnRails">${JSON.stringify(pageData)}</script>
<script>window.other = 2</script></html>`

const buildZennHtml = ({ pageProps }: { pageProps: unknown }) =>
  `<html><script>window.other = 1</script>
<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>
<script>window.other = 2</script></html>`

// 実際のページと同じく、HTML のタグと区別できるよう「<」をエスケープして埋め込む
const escapePage = ({ html, pageData }: { html: string; pageData: unknown }) =>
  html.replace(JSON.stringify(pageData), () =>
    JSON.stringify(pageData).replaceAll("<", "\\u003c"),
  )

const pageText = fc.string({ unit: "grapheme" })
const pageDate = fc.date({ noInvalidDate: true })

const EMPTY_PAGE = { title: null, author: null, publishedAt: null }

describe("parseArticlePage", () => {
  it("Qiita の記事から、タイトル・ユーザー ID・投稿日時を取得する", () => {
    // Arrange
    const html = buildQiitaHtml({
      pageData: {
        article: {
          article: {
            title: "記事 1",
            publishedAt: "2026-12-01T09:00:00+09:00",
            author: { urlName: "alice", name: "アリス" },
          },
        },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "qiita", html })

    // Assert
    expect(page).toEqual({
      title: "記事 1",
      author: "alice",
      publishedAt: new Date("2026-12-01T00:00:00.000Z"),
    })
  })

  it("Zenn の記事から、タイトル・表示名・投稿日時を取得する", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: {
        article: {
          title: "記事 2",
          publishedAt: "2026-12-02T09:00:00.123+09:00",
        },
        user: { username: "bob", name: "ボブ" },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual({
      title: "記事 2",
      author: "ボブ",
      publishedAt: new Date("2026-12-02T00:00:00.123Z"),
    })
  })

  it("Zenn の本から、タイトル・表示名・投稿日時を取得する", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: {
        book: { title: "本 1", publishedAt: "2026-12-03T00:00:00.000Z" },
        user: { name: "ボブ" },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual({
      title: "本 1",
      author: "ボブ",
      publishedAt: new Date("2026-12-03T00:00:00.000Z"),
    })
  })

  it("タイトルと著者の前後の空白を除く", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: { article: { title: " 記事 2 " }, user: { name: " ボブ " } },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual({ title: "記事 2", author: "ボブ", publishedAt: null })
  })

  it("空の文字列・空白だけの文字列・日時として正しくない文字列は、null とする", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: {
        article: { title: "", publishedAt: "不明" },
        user: { name: " " },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual(EMPTY_PAGE)
  })

  it("文字列でない値は、null とする", () => {
    // Arrange
    const html = buildQiitaHtml({
      pageData: {
        article: {
          article: { title: 1, publishedAt: null, author: { urlName: {} } },
        },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "qiita", html })

    // Assert
    expect(page).toEqual(EMPTY_PAGE)
  })

  it("Qiita のページの一部の項目が不正でも、他の項目は取得する", () => {
    // Arrange
    const html = buildQiitaHtml({
      pageData: {
        article: {
          article: {
            title: 1,
            publishedAt: "2026-12-01T00:00:00.000Z",
            author: null,
          },
        },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "qiita", html })

    // Assert
    expect(page).toEqual({
      title: null,
      author: null,
      publishedAt: new Date("2026-12-01T00:00:00.000Z"),
    })
  })

  it("Zenn のページに著者の情報がなくても、他の項目は取得する", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: {
        article: { title: "記事 2", publishedAt: "2026-12-02T00:00:00.000Z" },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual({
      title: "記事 2",
      author: null,
      publishedAt: new Date("2026-12-02T00:00:00.000Z"),
    })
  })

  it("Zenn のページの記事の情報が不正でも、著者は取得する", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: { article: "不正な値", user: { name: "ボブ" } },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual({ title: null, author: "ボブ", publishedAt: null })
  })

  it("Zenn のページの記事の情報が null であれば、本の情報を取得する", () => {
    // Arrange
    const html = buildZennHtml({
      pageProps: {
        article: null,
        book: { title: "本 1", publishedAt: "2026-12-03T00:00:00.000Z" },
        user: { name: "ボブ" },
      },
    })

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual({
      title: "本 1",
      author: "ボブ",
      publishedAt: new Date("2026-12-03T00:00:00.000Z"),
    })
  })

  it("Qiita のページに埋め込まれたデータの構造が異なれば、全ての項目を null とする", () => {
    // Arrange
    const html = buildQiitaHtml({ pageData: {} })

    // Act
    const page = parseArticlePage({ sourceSlug: "qiita", html })

    // Assert
    expect(page).toEqual(EMPTY_PAGE)
  })

  it("Qiita のページにデータが埋め込まれていなければ、全ての項目を null とする", () => {
    // Act
    const page = parseArticlePage({
      sourceSlug: "qiita",
      html: "<html></html>",
    })

    // Assert
    expect(page).toEqual(EMPTY_PAGE)
  })

  it("Zenn のページに埋め込まれたデータの形式が正しくなければ、全ての項目を null とする", () => {
    // Arrange
    const html = '<script id="__NEXT_DATA__" type="application/json">{</script>'

    // Act
    const page = parseArticlePage({ sourceSlug: "zenn", html })

    // Assert
    expect(page).toEqual(EMPTY_PAGE)
  })

  it("対応していない取得先であれば、例外を送出する", () => {
    // Act
    const act = () => parseArticlePage({ sourceSlug: "unknown", html: "" })

    // Assert
    expect(act).toThrow("ページの形式に対応していない取得先です")
  })
  test.prop({ title: pageText, author: pageText, publishedAt: pageDate })(
    "Qiita のページに埋め込まれた値を、前後の空白を除いてそのまま取得する",
    ({ title, author, publishedAt }) => {
      // Arrange
      const pageData = {
        article: {
          article: {
            title,
            publishedAt: publishedAt.toISOString(),
            author: { urlName: author },
          },
        },
      }
      const html = escapePage({ html: buildQiitaHtml({ pageData }), pageData })

      // Act
      const page = parseArticlePage({ sourceSlug: "qiita", html })

      // Assert
      expect(page).toEqual({
        title: title.trim() || null,
        author: author.trim() || null,
        publishedAt,
      })
    },
  )

  test.prop({ title: pageText, author: pageText, publishedAt: pageDate })(
    "Zenn のページに埋め込まれた値を、前後の空白を除いてそのまま取得する",
    ({ title, author, publishedAt }) => {
      // Arrange
      const pageProps = {
        article: { title, publishedAt: publishedAt.toISOString() },
        user: { name: author },
      }
      const html = escapePage({
        html: buildZennHtml({ pageProps }),
        pageData: pageProps,
      })

      // Act
      const page = parseArticlePage({ sourceSlug: "zenn", html })

      // Assert
      expect(page).toEqual({
        title: title.trim() || null,
        author: author.trim() || null,
        publishedAt,
      })
    },
  )

  // 階層の途中の値が異なる場合も確認できるよう、各階層を任意の値に置き換える
  const pageValue = fc.jsonValue().filter((value) => typeof value !== "string")
  const buildBrokenObject = <T>(shape: {
    [Key in keyof T]: fc.Arbitrary<T[Key]>
  }) => fc.oneof(pageValue, fc.record(shape, { requiredKeys: [] }))

  test.prop({
    pageData: buildBrokenObject({
      article: buildBrokenObject({
        article: buildBrokenObject({
          title: pageValue,
          publishedAt: pageValue,
          author: buildBrokenObject({ urlName: pageValue }),
        }),
      }),
    }),
  })(
    "Qiita のページのどの項目にも有効な値がなければ、構造や値の型によらず、例外とせず全ての項目を null とする",
    ({ pageData }) => {
      // Arrange
      const html = escapePage({ html: buildQiitaHtml({ pageData }), pageData })

      // Act
      const page = parseArticlePage({ sourceSlug: "qiita", html })

      // Assert
      expect(page).toEqual(EMPTY_PAGE)
    },
  )

  test.prop({
    pageProps: buildBrokenObject({
      article: buildBrokenObject({ title: pageValue, publishedAt: pageValue }),
      book: buildBrokenObject({ title: pageValue, publishedAt: pageValue }),
      user: buildBrokenObject({ name: pageValue }),
    }),
  })(
    "Zenn のページのどの項目にも有効な値がなければ、構造や値の型によらず、例外とせず全ての項目を null とする",
    ({ pageProps }) => {
      // Arrange
      const html = escapePage({
        html: buildZennHtml({ pageProps }),
        pageData: pageProps,
      })

      // Act
      const page = parseArticlePage({ sourceSlug: "zenn", html })

      // Assert
      expect(page).toEqual(EMPTY_PAGE)
    },
  )
})
