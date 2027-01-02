import type { Brand } from "./brand.ts"

/** 検索で区別しない表記の違いを統一した文字列。 */
export type SearchText = Brand<string, "SearchText">

/**
 * 検索で区別しない表記の違い（全角と半角、英字の大文字と小文字、ひらがなとカタカナ）を統一した文字列を返す。
 * 記事のタイトルとキーワードの両方に適用し、比較できるようにする。
 */
export const normalizeSearchText = ({ text }: { text: string }) =>
  text
    // 半角のカタカナも対象に含めるため、ひらがなへの変換より先に適用する
    .normalize("NFKC")
    .toLowerCase()
    // ァ〜ヶ と ヽ・ヾ は、文字コードから 0x60 を引くと対応するひらがなになる
    .replace(/[ァ-ヶヽヾ]/g, (character) =>
      String.fromCharCode(character.charCodeAt(0) - 0x60),
    ) as SearchText
