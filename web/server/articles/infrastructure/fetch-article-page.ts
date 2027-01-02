import { Result, TaggedError } from "better-result"

/** 転送に従う回数の上限。 */
export const MAX_REDIRECT_COUNT = 5
const FETCH_TIMEOUT_MS = 10_000
const REDIRECT_STATUSES = [301, 302, 303, 307, 308]

/** URL または転送先が、取得先と異なるサイトである。 */
export class ForeignSite extends TaggedError("ForeignSite") {}
/** 転送が MAX_REDIRECT_COUNT 回を超えた。 */
export class TooManyRedirects extends TaggedError("TooManyRedirects") {}
/** 通信に失敗した、または制限時間内に完了しなかった。 */
export class PageRequestFailed extends TaggedError("PageRequestFailed")<{
  cause: unknown
}> {}
export type PageFetchError = ForeignSite | TooManyRedirects | PageRequestFailed

type PageResponse = { status: number; body: string }

/** 同じサイトの中の転送に従い、転送後の応答を返す。 */
const followRedirects = async ({
  url,
  feedUrl,
}: {
  url: string
  feedUrl: string
}): Promise<Result<PageResponse, ForeignSite | TooManyRedirects>> => {
  const allowedOrigin = new URL(feedUrl).origin
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  let requestUrl = URL.parse(url)
  for (
    let redirectCount = 0;
    redirectCount <= MAX_REDIRECT_COUNT;
    redirectCount += 1
  ) {
    if (requestUrl?.origin !== allowedOrigin) {
      return Result.err(new ForeignSite())
    }
    // 自動の転送では別のサイトにもアクセスするため、転送先を検査してから手動で転送する
    const response = await fetch(requestUrl, { redirect: "manual", signal })
    // 本文を受信しないと接続が解放されないため、本文を使用しない応答でも受信する
    const body = await response.text()
    const location = response.headers.get("location")
    if (!REDIRECT_STATUSES.includes(response.status) || location === null) {
      return Result.ok({ status: response.status, body })
    }
    requestUrl = URL.parse(location, requestUrl)
  }
  return Result.err(new TooManyRedirects())
}

/**
 * 記事のページを取得し、転送後のステータスコードと本文を返す。
 * 転送と本文の受信を含めて、FETCH_TIMEOUT_MS 以内に完了しない場合は失敗とする。
 * feedUrl と異なるサイトにはアクセスしない。
 */
export const fetchArticlePage = async ({
  url,
  feedUrl,
}: {
  url: string
  feedUrl: string
}): Promise<Result<PageResponse, PageFetchError>> =>
  Result.flatten(
    await Result.tryPromise({
      try: async () => await followRedirects({ url, feedUrl }),
      catch: (cause) => new PageRequestFailed({ cause }),
    }),
  )
