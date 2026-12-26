// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  devtools: { enabled: true },
  app: { head: { title: "blue-thunder", htmlAttrs: { lang: "ja" } } },
  runtimeConfig: {
    // 接続先は NUXT_DATABASE_URL・NUXT_DATABASE_AUTH_TOKEN で指定する（開発時は web/.env）。
    // 設定を失念した際にローカルの SQLite を暗黙に使用しないよう、既定値は保持しない
    databaseUrl: "",
    databaseAuthToken: "",
  },
  modules: ["@nuxt/eslint", "@nuxt/ui"],
  css: ["~/assets/css/main.css"],
  typescript: {
    // drizzle.config.ts・vitest.config.ts・scripts/・test/ は Nuxt の既定の型チェック対象に含まれないため追加する
    // drizzle.config.ts と scripts/ は process を、test/ は node:path などを使用するが、TypeScript 6 では Node.js の型が自動では読み込まれないため types に追加する
    nodeTsConfig: {
      include: [
        "../drizzle.config.ts",
        "../vitest.config.ts",
        "../scripts/**/*",
        "../test/**/*",
      ],
      compilerOptions: { types: ["node"] },
    },
  },
})
