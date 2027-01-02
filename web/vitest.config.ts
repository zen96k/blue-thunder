import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // e2e テストで実行されるコード（ビルドしたアプリ）は計測に反映されないため、単体テストの対象であるサーバー側と app/utils/ に限定する
    coverage: {
      include: ["app/utils/**/*.ts", "server/**/*.ts", "scripts/**/*.ts"],
      exclude: [
        // Nuxt の機能に依存し、e2e テストで確認する
        "server/api/**",
        "server/utils/**",
        // 列と外部キーの宣言のみで、処理を含まない
        "server/database/schema/**",
      ],
      reporter: ["text"],
      thresholds: { 100: true },
    },
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        test: {
          name: "e2e",
          include: ["test/e2e/**/*.test.ts"],
          environment: "node",
          // ブラウザの操作は既定の 5 秒を超える場合があるため延長する
          testTimeout: 30_000,
        },
      },
    ],
  },
})
