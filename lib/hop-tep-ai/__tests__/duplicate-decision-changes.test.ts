/** Lựa chọn của chủ thành các quyết định phải lưu và phải thu hồi (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { reviewDuplicates, slipKey, type DuplicateDecision, type DuplicateGroup, type PoolSlip, type SlipRef } from "../delivery-duplicate-groups";
import { decisionChanges } from "../duplicate-decision-changes";

const slip = (fileId: number, state: PoolSlip["state"] = "waiting", readToken = "t1"): PoolSlip => ({
  no: 1, slipNumber: "0071", numberDoubted: false, date: "2026-12-03", printedSupplierName: null, supplierId: 10, lines: [{ qty: 4, date: "2026-12-03", name: "Cát vàng" }],
  fileId, filename: `anh-${fileId}.jpg`, slipCount: 1, openable: true, state, recorded: null, readToken, position: "", printedProjectText: null,
  projectId: 20, doubtCount: 0, copyOf: null, checked: false, image: true, pricedLines: 0, withVat: false,
});
const at = (fileId: number): SlipRef => ({ fileId, no: 1 });
let nextId = 1;
const decide = (verdict: DuplicateDecision["verdict"], a: number, b: number, token = "t1"): DuplicateDecision =>
  ({ id: nextId++, verdict, slip: { ...at(a), readToken: "t1" }, other: { ...at(b), readToken: token } });

/** Áp lựa chọn cho nhóm gồm các phiếu `open`; trả các quyết định theo id tệp. */
function change(pool: PoolSlip[], open: number[], choice: { keep: number | null; same?: number[]; different?: number[] }, decisions: DuplicateDecision[] = [], kind: DuplicateGroup["kind"] = "paper", asks: { copy: number; next: boolean } | null = null) {
  const slipsOf = (ids: number[]) => ids.map((id) => pool.find((s) => s.fileId === id)!);
  const group = { kind, open: slipsOf(open), listedCopy: asks && slipsOf([asks.copy])[0], asksNext: asks?.next ?? false } as DuplicateGroup;
  const { added, revoked, undecided } = decisionChanges({
    kind: "decide", groupKey: "", fingerprint: "", acks: [], keep: choice.keep === null ? null : at(choice.keep), same: (choice.same ?? []).map(at), different: (choice.different ?? []).map(at),
  }, group, reviewDuplicates(pool, decisions), decisions);
  return { added: added.map((d) => [d.verdict, d.slip.fileId, d.other.fileId]), revoked, undecided: undecided.map(slipKey) };
}

describe("decisionChanges", () => {
  it("mỗi bản thừa một quyết định nối vào bản được giữ; phiếu khác thì tách khỏi mọi bản của tờ đó", () => {
    const pool = [slip(5), slip(9), slip(12)];
    expect(change(pool, [5, 9, 12], { keep: 5, same: [9], different: [12] })).toEqual({ added: [["different", 5, 12], ["different", 9, 12], ["same", 9, 5]], revoked: [], undecided: [] });
    expect(change(pool, [5, 9, 12], { keep: null, different: [5, 9, 12] }).added).toEqual([["different", 5, 9], ["different", 5, 12], ["different", 9, 12]]);
  });

  it("gộp với một tờ đã có quyết định: các bản cũ đi theo, không thu hồi gì", () => {
    // Bản 9 vào sổ trước nên đứng tên cho tờ 5–9; nay cả tờ đó là bản chụp lại của 3.
    const old = decide("same", 9, 5);
    expect(change([slip(3, "recorded"), slip(5), slip(9, "recorded")], [3, 9], { keep: 3, same: [9] }, [old])).toEqual({ added: [["same", 5, 3]], revoked: [], undecided: [] });
  });

  it("hai bản cùng trong sổ mà đã thuộc một tờ: gỡ một bản không cần thêm quyết định", () => {
    expect(change([slip(5, "recorded"), slip(9, "recorded")], [5, 9], { keep: 5, same: [9] }, [decide("same", 9, 5)])).toEqual({ added: [], revoked: [], undecided: [] });
  });

  it("nói lại là khác tờ thì quyết định cùng tờ cũ bị thu hồi, và ngược lại", () => {
    const same = decide("same", 9, 5);
    expect(change([slip(5, "recorded"), slip(9, "recorded")], [5, 9], { keep: null, different: [5, 9] }, [same])).toEqual({ added: [["different", 5, 9]], revoked: [same.id], undecided: [] });
    const apart = decide("different", 5, 9);
    expect(change([slip(5), slip(9), slip(12)], [5, 9, 12], { keep: 5, same: [9, 12] }, [apart]))
      .toEqual({ added: [["same", 9, 5], ["same", 12, 5]], revoked: [apart.id], undecided: [] });
  });

  it("quyết định cũ của lần đọc trước nhường chỗ, vì một phiếu chỉ là đầu của một quyết định cùng tờ", () => {
    const stale = decide("same", 9, 7, "t0");
    expect(change([slip(5), slip(7), slip(9)], [5, 9], { keep: 5, same: [9] }, [stale])).toEqual({ added: [["same", 9, 5]], revoked: [stale.id], undecided: [] });
  });

  it("cặp đã xác nhận khác nhau thì không lưu lại, và không bị để ngỏ lần nữa", () => {
    const apart = decide("different", 9, 12);
    const { added, undecided } = change([slip(5), slip(9), slip(12)], [5, 9, 12], { keep: null, different: [5, 9, 12] }, [apart]);
    expect(added).toEqual([["different", 5, 9], ["different", 5, 12]]);
    expect(undecided).toEqual([]);
    const pool = [slip(3), slip(5), slip(9), slip(12)];
    expect(change(pool, [3, 5, 9, 12], { keep: 3, same: [5], different: [9, 12] }).undecided).toEqual(["9:1", "12:1"]);
    expect(change(pool, [3, 5, 9, 12], { keep: 3, same: [5], different: [9, 12] }, [apart]).undecided).toEqual([]);
  });

  it("phiếu lẻ có trong bảng kê là loại quyết định riêng; đổi ý thì quyết định đó bị thu hồi", () => {
    const pool = [slip(5), slip(9)];
    expect(change(pool, [5, 9], { keep: 5, same: [9] }, [], "statement").added).toEqual([["listed", 9, 5]]);
    const listed = decide("listed", 9, 5);
    expect(change(pool, [5, 9], { keep: null, different: [5, 9] }, [listed], "statement")).toMatchObject({ added: [["different", 5, 9]], revoked: [listed.id] });
  });

  it("phiếu giống một phiếu lẻ đã tính vào bảng kê: nối với phiếu lẻ, hoặc tách khỏi phiếu lẻ đó, không đụng tới bảng kê; còn câu hỏi khác thì để ngỏ", () => {
    const pool = [slip(5), slip(7), slip(9), slip(12)];
    const listed = [decide("listed", 7, 5), decide("listed", 9, 5)];
    const ask = (choice: Parameters<typeof change>[2], next = false) => change(pool, [5, 12], choice, listed, "statement", { copy: 9, next });
    expect(ask({ keep: 5, same: [12] }, true)).toEqual({ added: [["same", 12, 9]], revoked: [], undecided: [] });
    expect(ask({ keep: null, different: [5, 12] })).toEqual({ added: [["different", 9, 12]], revoked: [], undecided: [] });
    expect(ask({ keep: null, different: [5, 12] }, true)).toEqual({ added: [["different", 9, 12]], revoked: [], undecided: ["12:1"] });
  });

  it("chỉ tách một phiếu ra: các phiếu kia để ngỏ vì còn giống nhau", () => {
    const pool = [slip(5), slip(9), slip(12)];
    expect(change(pool, [5, 9, 12], { keep: 5, different: [9, 12] })).toEqual({ added: [["different", 5, 9], ["different", 5, 12]], revoked: [], undecided: ["9:1", "12:1"] });
  });

  it("ảnh ở giữa chuỗi không còn: tách hai đầu thì mọi quyết định nối chúng bị thu hồi; gộp tiếp thì nối thẳng từng bản đang có", () => {
    const chain = [decide("same", 9, 7), decide("same", 7, 5)];
    expect(change([slip(5, "recorded"), slip(9, "recorded")], [5, 9], { keep: null, different: [5, 9] }, chain))
      .toEqual({ added: [["different", 5, 9]], revoked: chain.map((d) => d.id), undecided: [] });
    const toGone = [decide("same", 9, 7), decide("same", 12, 7)];
    expect(change([slip(5), slip(9), slip(12)], [5, 9], { keep: 5, same: [9] }, toGone)).toEqual({ added: [["same", 9, 5], ["same", 12, 5]], revoked: toGone.map((d) => d.id), undecided: [] });
  });
});
