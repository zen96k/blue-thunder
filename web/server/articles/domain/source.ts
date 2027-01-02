import type { Brand } from "./brand.ts"

/** 取得先の ID。 */
export type SourceId = Brand<number, "SourceId">

/** 記事の取得先。 */
export type Source = { id: SourceId; slug: string; feedUrl: string }

/**
 * 数値を取得先の ID に変換する。
 * 正の整数でない場合は例外を送出する。
 */
export const parseSourceId = ({ id }: { id: number }) => {
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`取得先の ID が正しくありません: ${id}`)
  }
  return id as SourceId
}
