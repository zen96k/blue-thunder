import { expect, it } from "vitest"

// 検査に失敗した PR をマージできないことの確認用。main にはマージしない
it("検査を失敗させる", () => {
  expect(1).toBe(2)
})
