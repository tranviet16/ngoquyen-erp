import { describe, expect, it } from "vitest";
import { formatVND } from "@/lib/utils/format";
import { buildLedgerCards } from "../dashboard-cards";
import { buildSupplierBalances, type SupplierReportRow } from "../supplier-balances";

const row = (over: Partial<SupplierReportRow>): SupplierReportRow =>
  ({
    entityId: 1, partyId: 10, partyName: "NCC A", projectId: 1,
    openingTt: "100", phatSinhTt: "1000", daTraTt: "300", cuoiKyTt: "800",
    openingHd: "0", phatSinhHd: "900", daTraHd: "900", cuoiKyHd: "0",
    ...over,
  }) as unknown as SupplierReportRow;

const cardsOf = (...args: Parameters<typeof buildSupplierBalances>) => {
  const balances = buildSupplierBalances(...args);
  const cards = buildLedgerCards(balances);
  return { balances, by: Object.fromEntries((cards ?? []).map((c) => [c.id, c])), cards };
};

describe("buildLedgerCards", () => {
  it("không có NCC nào trong sổ → không vẽ hàng thẻ", () => {
    expect(cardsOf([], [], new Map(), null).cards).toBeNull();
  });

  it("số trên thẻ là hàng tổng của tab Công Nợ NCC, gồm cả số dư đầu kỳ", () => {
    const { balances, by } = cardsOf(
      [row({}), row({ partyId: 11, partyName: "NCC B", openingTt: "0", phatSinhTt: "50", daTraTt: "0", cuoiKyTt: "50" })],
      [], new Map(), null,
    );
    expect(Number(balances.totals.cuoiKyTt)).toBe(850);
    expect(by["phat-sinh-tt"].value).toBe(formatVND(1050));
    expect(by["phat-sinh-tt"].sub).toContain("2 NCC");
    expect(by["con-no-tt"]).toMatchObject({ value: formatVND(850), sub: `Đã trả: ${formatVND(300)}`, tone: "warning" });
    expect(by["con-no-hd"]).toMatchObject({ value: formatVND(0), tone: "default" });
    expect(by["phieu-chua-chot"]).toMatchObject({ value: "0", tone: "default" });
  });

  it("trả vượt: giữ số âm và nói rõ, không tô như còn nợ", () => {
    const { by } = cardsOf([row({ daTraTt: "1500", cuoiKyTt: "-400" })], [], new Map(), null);
    expect(by["con-no-tt"].value).toBe(formatVND(-400));
    expect(by["con-no-tt"].sub).toContain("đã trả vượt");
    expect(by["con-no-tt"].tone).toBe("default");
  });

  it("công trình chỉ có phiếu chưa chốt vẫn có hàng thẻ và cảnh báo phiếu", () => {
    const { by } = cardsOf([], [{ supplierId: 7, count: 3, unpricedCount: 2 }], new Map([[7, "NCC C"]]), null);
    expect(by["con-no-tt"].value).toBe(formatVND(0));
    expect(by["phieu-chua-chot"]).toMatchObject({ value: "3", tone: "warning" });
    expect(by["phieu-chua-chot"].sub).toContain("2 phiếu chưa có giá");
  });
});
