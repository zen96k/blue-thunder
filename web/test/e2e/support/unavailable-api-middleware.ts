import { createError, defineEventHandler, getRequestHeader } from "h3"

export const UNAVAILABLE_API_HEADER = "x-test-unavailable-api"

// 500 以外のエラーを再現するため、UNAVAILABLE_API_HEADER を付けた要求では、記事の API が 503 を返すようにする。
// 画面への要求に付けたヘッダーは、サーバーでの描画時に呼び出す API にも引き継がれる
export default defineEventHandler((event) => {
  if (
    event.path.startsWith("/api/articles") &&
    getRequestHeader(event, UNAVAILABLE_API_HEADER)
  ) {
    throw createError({ statusCode: 503 })
  }
})
