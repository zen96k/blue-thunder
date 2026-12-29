import { expect, it } from "vitest"

// 検査に成功した PR をマージできることの確認用。main にはマージしない
it("検査を成功させる", () => {
  expect(1).toBe(1)
})
