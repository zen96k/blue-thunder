// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  devtools: { enabled: true },
  runtimeConfig: {
    // 接続先は NUXT_DATABASE_URL・NUXT_DATABASE_AUTH_TOKEN で指定する（開発時は web/.env）。
    // 設定を忘れたときにローカルの SQLite を黙って使わないよう、既定値は持たない
    databaseUrl: "",
    databaseAuthToken: "",
  },
  modules: ["@nuxt/eslint", "@nuxt/ui"],
  css: ["~/assets/css/main.css"],
  typescript: {
    // drizzle.config.ts・scripts/・test/unit/ は Nuxt の既定の型チェック対象に入らないため足す
    // drizzle.config.ts と scripts/ は process を、test/unit/ は node:path を使うが、TypeScript 6 では Node.js の型が自動では読み込まれないため types に入れる
    nodeTsConfig: {
      include: ["../drizzle.config.ts", "../scripts/**/*", "../test/unit/**/*"],
      compilerOptions: { types: ["node"] },
    },
  },
})
