import { describe, expect, it } from "vitest";
import { compareSlipNumbers, type SlipNumberMatch } from "../delivery-slip-number";

const CASES: Record<SlipNumberMatch, [string | null, string | null][]> = {
  same: [
    ["Số 0071", "0071"], ["0071", "71"], ["PX-0158", " px 0158 "], ["PX-0158", "0158"],
    ["0071/2026", "0071"], ["Quyển 05 số 0071", "0071"], ["Quyển 05 số 0071", "Số 0071 quyển 05"],
    ["Quyển 05 số 0071", "Q05-0071"], ["Quyển số 05, số phiếu 0071", "Quyển 05 số 0071"], ["Quyển 05 số 0071", "PX-0071"],
    ["Phiếu xuất kho số 0071", "PXK 0071"], ["Số phiếu giao 0071", "PG-0071"], ["Seri AB 0071", "AB 0071"],
    ["Quyển 05 số 0071/2026", "0071"], ["Quyển 05 số 0071/2026", "0071/2026"],
  ],
  unknown: [
    ["PX-0158", "PN-0158"], ["No 0071234", "No 0071 234"],
    ["Quyển 05 số 0071", "0071/2026"], ["Quyển 05 số 0071", "PX 0071/26"],
    ["không số", "0071"], ["", "0071"], [null, "0071"], [null, null], ["không số", "không số"],
  ],
  different: [
    ["0071/2026", "0071/2025"], ["0071", "0076"], ["0071A", "0071B"], ["12/05", "125"], ["12/BBĐC-2026", "0071"],
    ["5-71", "5-72"], ["0071/2026", "0072/2026"], ["Quyển 05 số 0071/2026", "0072/2026"], ["Quyển 05 số 0071/2026", "Quyển 05 số 0072"],
  ],
};

describe("delivery-slip-number", () => {
  for (const [expected, pairs] of Object.entries(CASES)) {
    it.each(pairs)(`%j / %j → ${expected}, cả hai chiều`, (a, b) => {
      expect(compareSlipNumbers(a, b)).toBe(expected);
      expect(compareSlipNumbers(b, a)).toBe(expected);
    });
  }
});
