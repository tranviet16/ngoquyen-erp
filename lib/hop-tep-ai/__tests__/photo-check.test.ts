/** Khi nào một ảnh được đánh dấu «Đã kiểm tra và duyệt» (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import type { DuplicateGroup, PoolSlip } from "../delivery-duplicate-groups";
import { checkPhoto } from "../photo-check";

type PhotoFile = Parameters<typeof checkPhoto>[0];
type Review = Parameters<typeof checkPhoto>[1];

const slip = (fileId: number, no: number, state: PoolSlip["state"]) => ({ fileId, no, state }) as PoolSlip;
const ledgerSlip = (no: number) => ({ no }) as PhotoFile["slips"][number];
const heldSlip = (no: number) => ({ no }) as PhotoFile["held"][number];
const skippedSlip = (no: number) => ({ no, position: "", slipNumber: null, date: null });
const file = (over: Partial<PhotoFile> = {}): PhotoFile =>
  ({ id: 5, filename: "anh-5.jpg", slipCount: 2, slips: [ledgerSlip(1), ledgerSlip(2)], held: [], skipped: [], lost: [], checkedAt: null, ...over });
const review = (over: { open?: PoolSlip[]; keptFor?: [string, PoolSlip][]; relatives?: [string, PoolSlip[]][] } = {}): Review => ({
  groups: over.open ? [{ open: over.open } as DuplicateGroup] : [],
  settled: { keptFor: new Map(over.keptFor) }, relatives: new Map(over.relatives),
});

describe("checkPhoto", () => {
  it("mọi phiếu còn trong sổ và không vướng nhóm trùng nào thì đánh dấu được", () => {
    expect(checkPhoto(file(), review())).toEqual({ fileId: 5, filename: "anh-5.jpg", slipCount: 2, recorded: 2, status: "ready", reasons: [], checkedAt: null });
  });

  it("còn nhóm trùng chưa xét thì chưa đánh dấu được; nhóm của ảnh khác thì không liên quan", () => {
    expect(checkPhoto(file(), review({ open: [slip(5, 2, "recorded"), slip(9, 1, "waiting")] })))
      .toMatchObject({ status: "blocked", reasons: ["Phiếu 2 đang chờ rà soát trùng"] });
    expect(checkPhoto(file(), review({ open: [slip(7, 1, "recorded"), slip(9, 1, "waiting")] }))).toMatchObject({ status: "ready" });
  });

  it("phiếu giữ lại đã xác nhận trùng với phiếu trong sổ thì được; phiếu gốc chưa vào sổ thì chưa", () => {
    const held = file({ slips: [ledgerSlip(1)], held: [heldSlip(2)] });
    expect(checkPhoto(held, review({ keptFor: [["5:2", slip(9, 1, "recorded")]] })))
      .toMatchObject({ status: "ready", recorded: 1, reasons: ["Phiếu 2 trùng với phiếu 1 của tệp #9"] });
    expect(checkPhoto(held, review({ keptFor: [["5:2", slip(9, 1, "waiting")]] })))
      .toMatchObject({ status: "blocked", reasons: ["Phiếu 2 trùng với phiếu 1 của tệp #9, phiếu đó chưa vào sổ"] });
  });

  it("phiếu bỏ qua lúc ghi: có bản giống nó trong sổ thì được, không có thì chủ phải đọc lý do", () => {
    const skipped = file({ slips: [ledgerSlip(1)], skipped: [skippedSlip(2)] });
    expect(checkPhoto(skipped, review({ relatives: [["5:2", [slip(9, 1, "recorded")]]] })))
      .toMatchObject({ status: "ready", reasons: ["Phiếu 2 đã bỏ qua lúc ghi; giống phiếu 1 của tệp #9, phiếu đó có trong sổ"] });
    expect(checkPhoto(skipped, review({ relatives: [["5:2", [slip(9, 1, "waiting")]]] })))
      .toMatchObject({ status: "attention", reasons: ["Phiếu 2 đã bỏ qua lúc ghi, không thấy bản nào khác trong sổ"] });
  });

  it("phiếu đã ghi mà mọi dòng đã bị xóa khỏi sổ được nêu, và không tính là đang có trong sổ", () => {
    expect(checkPhoto(file({ lost: [2] }), review()))
      .toMatchObject({ status: "attention", recorded: 1, reasons: ["Phiếu 2 đã ghi nhưng không còn dòng nào trong sổ, không thấy bản nào khác trong sổ"] });
  });

  it("ảnh đã đánh dấu vẫn được tính lại: có gì mới thì nêu ngay cạnh dấu", () => {
    const at = new Date("2026-12-25T10:00:00Z");
    expect(checkPhoto(file({ checkedAt: at }), review({ open: [slip(5, 1, "recorded")] }))).toMatchObject({ status: "blocked", checkedAt: at.toISOString() });
  });
});
