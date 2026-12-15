/**
 * Bảng gán theo cặp (mã đối tượng × người nhận): gom cặp từ các dòng chi, dựng dòng hiển thị theo gán đã lưu và lựa
 * chọn hiện tại, lọc (công trình, NCC, chữ kể cả diễn giải, "chỉ dòng còn phải gán"), diễn giải tiêu biểu và sắp
 * (mặc định, theo cột). Tên, diễn giải và số tiền bịa.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAIR_FILTER, descTeaserOf, filterOptionsOf, filterPairs, itemMatches, pairRowsOf, shownTeaserOf, sortPairs,
  type PairRow, type ProjectPick, type SupplierPick,
} from "../bank-reconcile/mapping-pair-view";
import { pairsOf, type PairSummary } from "../bank-reconcile/payee-normalize";
import { unc } from "./bank-reconcile-fixture";

describe("cặp mã × người nhận", () => {
  it("gộp cách viết, giữ nhãn người nhận đầu tiên của tệp, bỏ dòng không mã lẫn không người nhận", () => {
    const rows = [
      unc("2026-03-02", 1_000_000, "", { payee: "Cong ty A", objectCode: "dt01" }),
      unc("2026-03-03", 2_000_000, "", { payee: "cong ty a ", objectCode: "DT01" }),
      unc("2026-03-04", 2_500_000, "", { payee: "Cong ty A", objectCode: null }),
      unc("2026-03-05", 4_000_000, "", { payee: null, objectCode: "DT02" }),
      unc("2026-03-06", 5_000_000, "", { payee: "CONG TY A", objectCode: "DT02" }),
      unc("2026-03-07", 6_000_000),
      unc("2026-03-01", 500_000, "kho Bãi Sậy", { payee: "Cong ty A", objectCode: "DT01" }),
    ];
    const pairs = pairsOf(rows);
    expect(pairs.map((p) => [p.code, p.payeeKey, p.payeeLabel, p.count, p.amount])).toEqual([
      ["DT02", "cong ty a", "Cong ty A", 1, 5_000_000],
      ["DT02", null, null, 1, 4_000_000],
      ["DT01", "cong ty a", "Cong ty A", 3, 3_500_000],
      [null, "cong ty a", "Cong ty A", 1, 2_500_000],
    ]);
    // Mỗi cặp mang đủ UNC của nó (theo ngày), để chủ đọc diễn giải; tổng tiền các UNC bằng tổng của cặp.
    const dt01 = pairs[2];
    expect(dt01.items.map((it) => [it.date, it.amount, it.desc])).toEqual([
      ["2026-03-01", 500_000, "Trả tiền vật tư NCC #1 kho Bãi Sậy"],
      ["2026-03-02", 1_000_000, "Trả tiền vật tư NCC #1"],
      ["2026-03-03", 2_000_000, "Trả tiền vật tư NCC #1"],
    ]);
    for (const p of pairs) expect([p.items.length, p.items.reduce((s, it) => s + it.amount, 0)]).toEqual([p.count, p.amount]);
  });
});

const pair = (code: string | null, payeeKey: string | null, amount: number, descs: string[] = []): PairSummary => ({
  code, payeeKey, payeeLabel: payeeKey === null ? null : payeeKey.toUpperCase(), count: 1, amount,
  items: descs.map((desc, i) => ({ row: i + 1, date: `2026-03-0${i + 1}`, voucher: `UNC${i + 1}`, amount, desc })),
});

const PAIRS = [
  pair("CTY.HKC", "hk", 5_000_000),
  pair("SAOMAI", "a", 3_000_000),
  pair("SAOMAI", "b", 1_000_000),
  pair(null, "c", 2_000_000),
  pair("DT.X", null, 4_000_000, [
    "Trả tiền vật tư - DA Vườn Đào (GĐ 1)", "Trả tiền vật tư - DA Bãi Sậy", "Trả tiền vật tư -  DA Vườn Đào (GĐ 1) ", "",
  ]),
  pair("SAVED", "saved", 500_000),
];
const CODE_PICKS: Record<string, ProjectPick> = { "CTY.HKC": "by_description", SAOMAI: 7, "DT.X": null };
const PAYEE_PICKS: Record<string, SupplierPick> = { hk: 100, a: 101, b: null, c: "not_supplier" };

const ROWS = pairRowsOf(PAIRS, {
  savedCodes: new Map([["SAVED", 7]]),
  savedPayees: new Map([["saved", 100]]),
  codeClasses: new Map([["CTY.HKC", "supplier"], ["SAOMAI", "project"], ["DT.X", "unclear"]]),
  codePick: (code) => CODE_PICKS[code] ?? null,
  payeePick: (key) => PAYEE_PICKS[key] ?? null,
  projectName: (id) => `P${id}`,
  supplierName: (id) => `S${id}`,
});
const codesOf = (rows: PairRow[]) => rows.map((r) => `${r.code ?? "—"}/${r.payeeKey ?? "—"}`);
const all = { ...DEFAULT_PAIR_FILTER, pendingOnly: false };

describe("dòng hiển thị của bảng cặp", () => {
  it("đích lấy theo gán đã lưu, chưa lưu thì theo lựa chọn; cặp không mã là «Theo diễn giải»", () => {
    expect(ROWS.map((r) => [r.projectLabel, r.supplierLabel, r.codeClass, r.pending])).toEqual([
      ["Theo diễn giải", "S100", "supplier", true],
      ["P7", "S101", "project", true],
      ["P7", "Chưa gán", "project", true],
      ["Theo diễn giải", "Không phải NCC", null, true],
      ["Chưa có", "Chưa gán", "unclear", true],
      ["P7", "S100", null, false],
    ]);
  });

  it("lọc theo công trình, NCC, chữ và «chỉ dòng còn phải gán»", () => {
    expect(codesOf(filterPairs(ROWS, { ...all, project: 7 }))).toEqual(["SAOMAI/a", "SAOMAI/b", "SAVED/saved"]);
    expect(codesOf(filterPairs(ROWS, { ...DEFAULT_PAIR_FILTER, project: 7 }))).toEqual(["SAOMAI/a", "SAOMAI/b"]);
    expect(codesOf(filterPairs(ROWS, { ...all, project: "by_description" }))).toEqual(["CTY.HKC/hk", "—/c"]);
    expect(codesOf(filterPairs(ROWS, { ...all, project: null }))).toEqual(["DT.X/—"]);
    expect(codesOf(filterPairs(ROWS, { ...all, supplier: 100 }))).toEqual(["CTY.HKC/hk", "SAVED/saved"]);
    // "Chưa gán": cặp có người nhận mà chưa có NCC — cặp không có người nhận không vào.
    expect(codesOf(filterPairs(ROWS, { ...all, supplier: null }))).toEqual(["SAOMAI/b"]);
    expect(codesOf(filterPairs(ROWS, { ...all, text: "Sáo" }))).toEqual(["SAOMAI/a", "SAOMAI/b"]);
    expect(codesOf(filterPairs(ROWS, { ...all, text: "hk" }))).toEqual(["CTY.HKC/hk"]);
    expect(filterPairs(ROWS, DEFAULT_PAIR_FILTER)).toHaveLength(5);
  });

  it("tìm chữ cả trong diễn giải các UNC của cặp, không phân biệt dấu", () => {
    expect(codesOf(filterPairs(ROWS, { ...all, text: "bai say" }))).toEqual(["DT.X/—"]);
    expect(codesOf(filterPairs(ROWS, { ...all, text: "Vườn  ĐÀO" }))).toEqual(["DT.X/—"]);
    expect(filterPairs(ROWS, { ...all, text: "Hồ Gươm" })).toEqual([]);
  });

  it("diễn giải tiêu biểu: gặp nhiều nhất (gộp khoảng trắng, bỏ ô trống) và số cách viết khác", () => {
    const dtx = ROWS.find((r) => r.code === "DT.X")!;
    expect([dtx.descTeaser, dtx.descOthers]).toEqual(["Trả tiền vật tư - DA Vườn Đào (GĐ 1)", 1]);
    expect(descTeaserOf([])).toEqual({ teaser: "", others: 0 });
    // Hòa thì lấy cách viết gặp trước.
    expect(descTeaserOf(pair("X", null, 1, ["b", "a"]).items)).toEqual({ teaser: "b", others: 1 });
  });

  it("đang tìm chữ thì ô diễn giải hiện UNC có chứa chữ đó, và đánh dấu đúng UNC", () => {
    const dtx = ROWS.find((r) => r.code === "DT.X")!;
    expect(shownTeaserOf(dtx, "")).toBe("Trả tiền vật tư - DA Vườn Đào (GĐ 1)");
    expect(shownTeaserOf(dtx, "bai say")).toBe("Trả tiền vật tư - DA Bãi Sậy");
    expect(shownTeaserOf(dtx, "vuon dao")).toBe("Trả tiền vật tư - DA Vườn Đào (GĐ 1)");
    expect(dtx.items.map((it) => itemMatches(it, "bai say"))).toEqual([false, true, false, false]);
    expect(dtx.items.some((it) => itemMatches(it, ""))).toBe(false);
  });

  it("lựa chọn của ô lọc: chỉ công trình / NCC có trong các dòng", () => {
    expect(filterOptionsOf(ROWS)).toEqual({
      projects: [{ id: 7, label: "P7" }],
      suppliers: [{ id: 100, label: "S100" }, { id: 101, label: "S101" }],
    });
  });

  it("sắp mặc định: lớp mã → công trình → NCC → tiền giảm dần", () => {
    expect(codesOf(sortPairs(ROWS, { mode: "default" }))).toEqual(["CTY.HKC/hk", "SAOMAI/a", "SAOMAI/b", "DT.X/—", "SAVED/saved", "—/c"]);
  });

  it("sắp theo cột: tăng / giảm; hòa thì theo thứ tự mặc định", () => {
    expect(codesOf(sortPairs(ROWS, { mode: "asc", col: "amount" }))).toEqual(["SAVED/saved", "SAOMAI/b", "—/c", "SAOMAI/a", "DT.X/—", "CTY.HKC/hk"]);
    expect(codesOf(sortPairs(ROWS, { mode: "desc", col: "amount" }))).toEqual(["CTY.HKC/hk", "DT.X/—", "SAOMAI/a", "—/c", "SAOMAI/b", "SAVED/saved"]);
    expect(codesOf(sortPairs(ROWS, { mode: "asc", col: "code" }))).toEqual(["—/c", "CTY.HKC/hk", "DT.X/—", "SAOMAI/a", "SAOMAI/b", "SAVED/saved"]);
    expect(codesOf(sortPairs(ROWS, { mode: "asc", col: "khong-co" }))).toEqual(codesOf(sortPairs(ROWS, { mode: "default" })));
  });
});
