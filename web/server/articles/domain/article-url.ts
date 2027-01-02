import { Result, TaggedError } from "better-result"
import type { Brand } from "./brand.ts"

/** 計測用のクエリを除いた、http または https の記事の URL。 */
export type ArticleUrl = Brand<string, "ArticleUrl">

/** URL の形式が正しくない。 */
export class MalformedUrl extends TaggedError("MalformedUrl") {}
/** URL が http・https 以外のスキームである。 */
export class UnsupportedProtocol extends TaggedError("UnsupportedProtocol") {}
export type ArticleUrlError = MalformedUrl | UnsupportedProtocol

/** クエリの1項目（`key=value`）のキーをデコードし、utm_ で始まる計測用のパラメーターかを判定する。 */
const isTrackingParam = ({ param }: { param: string }) => {
  // %75tm_source のようにエンコードされたキーも漏れなく検出するよう、デコード後に判定する
  const key = param.replace(/=.*/, "").replaceAll("+", " ")
  try {
    return decodeURIComponent(key).startsWith("utm_")
  } catch {
    // 不正な % を含むキーはデコードできないため、そのままの文字列で判定する
    return key.startsWith("utm_")
  }
}

/** URL のクエリから utm_* のパラメーターを除外した文字列を返す。 */
const removeTrackingParams = ({ url }: { url: URL }) => {
  // search に代入すると末尾の「?」も除去され、保存する URL が変化するため、クエリがない場合は代入せずに返す
  if (url.search === "") {
    return url.toString()
  }
  // URLSearchParams で削除すると残りのクエリの表記も変更され、utm_* の有無によって同一の記事が別の URL になるため、文字列のまま除外する
  const params = url.search
    .slice(1)
    .split("&")
    .filter((param) => !isTrackingParam({ param }))
  const cleanedUrl = new URL(url)
  cleanedUrl.search = params.length > 0 ? `?${params.join("&")}` : ""
  return cleanedUrl.toString()
}

/**
 * 文字列を記事の URL に変換する。
 * 相対 URL は baseUrl を基準に解決する。
 */
export const parseArticleUrl = ({
  url,
  baseUrl,
}: {
  url: string
  baseUrl: string
}): Result<ArticleUrl, ArticleUrlError> => {
  const parsedUrl = URL.parse(url, baseUrl)
  if (!parsedUrl) {
    return Result.err(new MalformedUrl())
  }
  // 一覧のリンク先に使用するため、クリックするとスクリプトが実行される javascript: などの URL は許可しない
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return Result.err(new UnsupportedProtocol())
  }
  return Result.ok(removeTrackingParams({ url: parsedUrl }) as ArticleUrl)
}
