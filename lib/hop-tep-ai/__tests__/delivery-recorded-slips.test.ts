import { describe, expect, it } from "vitest";
import { deliveryHandoffOf, recordedSlipsOf } from "../delivery-recorded-slips";

describe("delivery-recorded-slips", () => {
  it("bàn giao cũ (một phiếu mỗi tệp) thành một phiếu số 1", () => {
    expect(recordedSlipsOf({
      kind: "deliveries", supplierId: 3, projectId: 7, date: "2026-11-20", slipKey: "PX-0158", slipNumber: "PX-0158", deliveryIds: [11, 12], vatTransactionId: 5,
    })).toEqual({
      slips: [{ no: 1, position: null, supplierId: 3, projectId: 7, date: "2026-11-20", slipNumber: "PX-0158", numberDoubted: false, statement: false, deliveryIds: [11, 12], vatTransactionId: 5 }],
      held: [], skipped: [],
    });
    // Bàn giao trước khi có dòng thuế: thiếu trường thì coi như không có.
    expect(recordedSlipsOf({ kind: "deliveries", supplierId: 3, projectId: 7, date: "2026-11-20", deliveryIds: [11] }).slips)
      .toMatchObject([{ no: 1, slipNumber: null, vatTransactionId: null }]);
  });

  it("bàn giao nhiều phiếu: giữ nguyên phiếu đã ghi và phiếu bỏ qua", () => {
    const slip = { no: 2, position: "hàng dưới", supplierId: 4, projectId: 7, date: "2026-11-21", slipNumber: null, numberDoubted: true, statement: true, deliveryIds: [13], vatTransactionId: null };
    const skipped = { no: 1, position: "hàng trên", slipNumber: "0071", date: null };
    expect(recordedSlipsOf({ kind: "deliveries", supplierId: 4, projectId: 7, date: "2026-11-21", slips: [slip], skipped: [skipped] }))
      .toEqual({ slips: [slip], held: [], skipped: [skipped] });
  });

  it("phiếu giữ lại mang đủ số liệu đã duyệt; tệp không có phiếu nào trong sổ thì gốc bàn giao không có NCC", () => {
    const held = {
      no: 1, position: null, numberDoubted: false, statement: false, copyOf: { fileId: 9, no: 2 },
      reviewed: {
        no: 1, supplierId: 4, projectId: 7, date: "2026-11-21", slipNumber: "0071", receiverName: null, taxCodeConfirmed: false, vat: null,
        lines: [{ date: "2026-11-21", itemId: 3, qty: 4, unitPrice: null, totalAmount: null, note: null }],
      },
    };
    const saved = deliveryHandoffOf({ slips: [], held: [held], skipped: [] });
    expect(saved).toEqual({ slips: [], held: [held], skipped: [] });
    expect(recordedSlipsOf({ kind: "deliveries", ...saved })).toEqual({ slips: [], held: [held], skipped: [] });
    // Số liệu không còn đúng dạng thì không dùng để ghi được.
    expect(recordedSlipsOf({ slips: [], held: [{ ...held, reviewed: { ...held.reviewed, lines: [] } }], skipped: [] }).held).toEqual([]);
  });

  it("JSON hỏng cho danh sách rỗng, không ném lỗi; phần tử hỏng bị bỏ", () => {
    const empty = { slips: [], held: [], skipped: [] };
    for (const raw of [null, undefined, "x", 3, [], {}, { kind: "deliveries", pending: true }, { supplierId: "3", projectId: 7 }, { slips: "x" }]) {
      expect(recordedSlipsOf(raw)).toEqual(empty);
    }
    expect(recordedSlipsOf({ slips: [{ no: 1 }], skipped: [null] })).toEqual(empty);
  });
});
