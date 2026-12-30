import type { NuxtApp } from "nuxt/app"

export const ERROR_PATH = "/?throw-error"
export const ERROR_MESSAGE = "テスト用の内部のメッセージ"

// 予期しないエラーを再現するため、ERROR_PATH を開くと、サーバーでの描画時に例外を送出する。
// エラー画面の描画は妨げないよう、エラーの発生後は送出しない
// NOTE: テストからも定数を読み込む。
// nuxt/app はアプリの外では実行時に読み込めないため、defineNuxtPlugin は使用しない
export default (nuxtApp: NuxtApp) => {
  const { ssrContext } = nuxtApp
  if (ssrContext && !ssrContext.error && ssrContext.url === ERROR_PATH) {
    throw new Error(ERROR_MESSAGE)
  }
}
