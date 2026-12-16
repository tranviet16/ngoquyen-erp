/** Unit: hỏi người nhập khi máy chủ trả `bank_repeat`, rồi ghi lại kèm các dòng sổ đã xác nhận. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BankRepeatCancelled, createBankRepeatConfirm } from "@/components/ledger-grid/bank-repeat-confirm";

const refusal = (ids: number[]) => ({ ok: false, message: `trùng ${ids.join(",")}`, code: "bank_repeat", bankLedgerIds: ids });
const ask = vi.fn<(message: string) => Promise<boolean>>();

beforeEach(() => ask.mockReset());

describe("createBankRepeatConfirm", () => {
  it("không bị từ chối vì trùng: trả nguyên kết quả, không hỏi", async () => {
    const locked = { ok: false, message: "kỳ đã ký", code: "signed_period" };
    for (const result of [{ ok: true, id: 1 }, locked, [{ id: 1 }], undefined, null]) {
      expect(await createBankRepeatConfirm(ask)(async () => result)).toBe(result);
    }
    expect(ask).not.toHaveBeenCalled();
  });

  it("đồng ý: ghi lại kèm đúng các dòng sổ đã xem", async () => {
    ask.mockResolvedValue(true);
    const write = vi.fn().mockResolvedValueOnce(refusal([50, 51])).mockResolvedValueOnce({ ok: true });
    expect(await createBankRepeatConfirm(ask)(write)).toEqual({ ok: true });
    expect(write.mock.calls).toEqual([[[]], [[50, 51]]]);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][0]).toContain("trùng 50,51");
  });

  it("không đồng ý: không ghi lần hai", async () => {
    ask.mockResolvedValue(false);
    const write = vi.fn().mockResolvedValue(refusal([50]));
    await expect(createBankRepeatConfirm(ask)(write)).rejects.toBeInstanceOf(BankRepeatCancelled);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("còn khoản chưa hỏi (nhiều hơn một câu, hay ngân hàng vừa ghi thêm): hỏi tiếp và cộng dồn", async () => {
    ask.mockResolvedValue(true);
    const write = vi.fn().mockResolvedValueOnce(refusal([50])).mockResolvedValueOnce(refusal([52])).mockResolvedValueOnce({ ok: true });
    await createBankRepeatConfirm(ask)(write);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith([50, 52]);
  });

  it("hỏi chuyện khoá kỳ rồi ghi lại bằng cùng hàm: gửi kèm các khoản đã đồng ý, không hỏi lại", async () => {
    ask.mockResolvedValue(true);
    const run = createBankRepeatConfirm(ask);
    await run(vi.fn().mockResolvedValueOnce(refusal([50])).mockResolvedValueOnce({ ok: false, message: "kỳ đã ký", code: "signed_period" }));
    const second = vi.fn().mockResolvedValue({ ok: true });
    await run(second);
    expect(second.mock.calls).toEqual([[[50]]]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
