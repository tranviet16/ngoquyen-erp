/** Lựa chọn trên thẻ nhóm phiếu trùng: lệnh gửi server, câu nói trước phần mềm sẽ làm gì, chỗ khác nhau (số liệu tổng hợp). */
import { describe, expect, it } from "vitest";
import { allDifferentVerdict, choiceKeeping, differencesFrom, effectsOf, matchedLines, outcomeText, printedNameBeside, samePaperVerdict, splitsKept, suggestedChoice } from "../duplicate-review-choice";
import { duplicateVerdictSchema } from "../duplicate-review-schema";
import type { GroupView, SlipView } from "../duplicate-review-data";

const DAY = "2026-12-03";
const slip = (fileId: number, state: SlipView["state"], over: Partial<SlipView> = {}): SlipView => ({
  key: `${fileId}:1`, fileId, no: 1, filename: `anh-${fileId}.jpg`, slipCount: 1, position: "", state, openable: true, image: true,
  supplier: "Bãi cát Sông Lam", supplierId: 10, printedSupplier: "Bãi cát Sông Lam", project: "Trường mầm non", projectId: state === "waiting" ? null : 20,
  slipNumber: "0071", numberDoubted: false, date: DAY,
  lines: [{ date: DAY, name: "Cát vàng", qty: 4 }], pricedLines: 0, withVat: false, ...over,
});
const group = (open: SlipView[], over: Partial<GroupView> = {}): GroupView => ({
  key: open.map((s) => s.key).sort().join("|"), fingerprint: "f1", kind: "paper", certain: false, mergeable: true, by: "number", open, settled: [], apart: [], listedCopy: null, asksNext: false,
  keepable: open.filter((s) => s.state === open[0].state).map((s) => s.key), ...over,
});
const at = (fileId: number) => ({ fileId, no: 1 });

describe("lệnh gửi server", () => {
  const g = group([slip(5, "recorded"), slip(9, "waiting"), slip(12, "held")]);

  it("gợi ý sẵn giữ bản đứng đầu; bản nào là phiếu khác thì tách ra", () => {
    const verdict = samePaperVerdict(g, { ...suggestedChoice(g), different: ["12:1"] }, []);
    expect(verdict).toEqual({ kind: "decide", groupKey: "12:1|5:1|9:1", fingerprint: "f1", keep: at(5), same: [at(9)], different: [at(12)], acks: [] });
    expect(duplicateVerdictSchema.parse(verdict)).toEqual(verdict);
  });

  it("bản từng được xác nhận là phiếu khác thì đánh dấu sẵn, và đổi theo bản được giữ", () => {
    const pair = group([slip(5, "recorded"), slip(9, "recorded"), slip(12, "waiting")], { apart: ["5:1|9:1"] });
    expect(suggestedChoice(pair)).toEqual({ keep: "5:1", different: ["9:1"] });
    expect(choiceKeeping(pair, "9:1", ["9:1"])).toEqual({ keep: "9:1", different: ["5:1"] });
    expect(choiceKeeping(pair, "9:1", ["12:1"])).toEqual({ keep: "9:1", different: ["12:1", "5:1"] });
  });

  it("đều là phiếu khác: không giữ bản nào làm gốc, mang theo điều đã tick", () => {
    const verdict = allDifferentVerdict(g, ["9|row:1:3"]);
    expect(verdict).toMatchObject({ keep: null, same: [], different: [at(5), at(9), at(12)], acks: ["9|row:1:3"] });
    expect(duplicateVerdictSchema.safeParse(verdict).success).toBe(true);
  });
});

describe("nói trước phần mềm sẽ làm gì", () => {
  const effects = (g: GroupView, different: string[] = []) => effectsOf(g, samePaperVerdict(g, { ...suggestedChoice(g), different }, []));

  it("hai bản cùng trong sổ: gỡ bản thừa kèm công nợ, nêu thứ chỉ bản đó có", () => {
    const extra = slip(9, "recorded", { pricedLines: 2, withVat: true, lines: [{ date: DAY, name: "Cát vàng", qty: 4 }, { date: DAY, name: "Gạch đặc", qty: 100 }] });
    const { steps, losses, removes } = effects(group([slip(5, "recorded", { pricedLines: 1 }), extra]));
    expect(removes).toBe(true);
    expect(steps).toEqual(["Giữ phiếu 1 của tệp #5 trong sổ.", "Gỡ phiếu 1 của tệp #9 khỏi sổ: 2 dòng và dòng thuế GTGT, kèm công nợ của chúng."]);
    expect(losses).toEqual([
      "Phiếu 1 của tệp #9 có 1 dòng mà phiếu 1 của tệp #5 không có.", "Phiếu 1 của tệp #9 có đơn giá ở 2 dòng, phiếu 1 của tệp #5 chỉ có ở 1 dòng.",
      "Phiếu 1 của tệp #9 có thuế GTGT, phiếu 1 của tệp #5 thì không.",
    ]);
  });

  it("bản đang chờ và bản giữ lại thì chỉ không ghi; phiếu giữ lại mà là phiếu khác thì được ghi", () => {
    const g = group([slip(5, "recorded"), slip(9, "waiting"), slip(12, "held")]);
    expect(effects(g)).toEqual({
      steps: ["Giữ phiếu 1 của tệp #5 trong sổ.", "Không ghi phiếu 1 của tệp #9 khi duyệt tệp đó.", "Không ghi phiếu 1 của tệp #12."], losses: [], removes: false,
    });
    expect(effects(g, ["12:1"]).steps).toContain("Ghi phiếu 1 của tệp #12 vào sổ với số liệu trên thẻ.");
    expect(effectsOf(g, allDifferentVerdict(g, [])).steps).toEqual(["Ghi phiếu 1 của tệp #12 vào sổ với số liệu trên thẻ."]);
  });

  it("bản được giữ là phiếu giữ lại thì nó được ghi vào sổ", () => {
    expect(effects(group([slip(9, "held"), slip(12, "waiting")])).steps[0]).toBe("Ghi phiếu 1 của tệp #9 vào sổ với số liệu trên thẻ.");
  });

  it("mọi bản đều đang chờ duyệt: tệp ghi trước thì phiếu vào sổ từ tệp đó", () => {
    expect(effects(group([slip(9, "waiting"), slip(12, "waiting")]))).toEqual({
      steps: ["Tệp nào được ghi trước thì phiếu vào sổ từ tệp đó; các bản còn lại tự bỏ qua."], losses: [], removes: false,
    });
    const statement = group([slip(5, "waiting"), slip(9, "waiting")], { kind: "statement", keepable: ["5:1"] });
    expect(effects(statement).steps).toEqual(["Khi bảng kê vào sổ cùng các dòng này thì không ghi phiếu 1 của tệp #9 nữa."]);
  });

  describe("bảng kê và phiếu lẻ", () => {
    const lines = [4, 6, 8].map((qty) => ({ date: DAY, name: "Cát vàng", qty }));
    const losses = (statement: Partial<SlipView>, single: Partial<SlipView>, over: Partial<GroupView> = {}) =>
      effects(group([slip(5, "recorded", { lines, ...statement }), slip(9, "recorded", single)], { kind: "statement", keepable: ["5:1"], ...over })).losses;

    it("bảng kê đương nhiên có nhiều dòng hơn: không báo là thiếu dòng", () => {
      expect(losses({}, {})).toEqual([]);
    });

    it("phiếu lẻ có giá mà bảng kê còn dòng chưa có giá: nêu ra, vì gỡ phiếu lẻ có thể làm mất công nợ", () => {
      expect(losses({ pricedLines: 1 }, { pricedLines: 1 })).toEqual(["Phiếu 1 của tệp #9 có đơn giá ở 1 dòng; bảng kê (phiếu 1 của tệp #5) còn 2/3 dòng chưa có đơn giá."]);
      expect(losses({ pricedLines: 3 }, { pricedLines: 1 })).toEqual([]);
    });

    it("cùng số với phiếu đã tính vào bảng kê nhưng dòng thì bảng kê không có: nêu ra trước khi gỡ", () => {
      const misread = { lines: [{ date: DAY, name: "Cát vàng", qty: 14 }] };
      expect(losses({}, misread, { listedCopy: slip(7, "skipped") })).toEqual(["Phiếu 1 của tệp #9 có 1 dòng mà phiếu 1 của tệp #5 không có."]);
    });
  });

  it("còn giống một phiếu lẻ khác của bảng kê: «Không phải trùng» chưa ghi phiếu giữ lại vào sổ mà hỏi tiếp", () => {
    const asks = (asksNext: boolean) => {
      const g = group([slip(5, "recorded"), slip(9, "held")], { kind: "statement", keepable: ["5:1"], listedCopy: slip(7, "skipped"), asksNext });
      return effectsOf(g, allDifferentVerdict(g, [])).steps;
    };
    expect(asks(true)).toEqual(["Phiếu 1 của tệp #9 còn giống bảng kê ở chỗ khác nên được hỏi tiếp."]);
    expect(asks(false)).toEqual(["Ghi phiếu 1 của tệp #9 vào sổ với số liệu trên thẻ."]);
  });

  it("tách bản được giữ ra: các bản kia được xét tiếp, không nói là sẽ ghi hay bỏ ngay", () => {
    const g = group([slip(5, "recorded"), slip(9, "held"), slip(12, "held")]);
    const verdict = samePaperVerdict(g, { keep: "5:1", different: ["9:1", "12:1"] }, []);
    expect(splitsKept(g, verdict)).toBe(true);
    expect(effectsOf(g, verdict)).toEqual({
      steps: [
        "Phiếu 1 của tệp #5 là một tờ riêng.",
        "Phiếu 1 của tệp #9, phiếu 1 của tệp #12: còn giống nhau thì xét tiếp ở thẻ riêng; phiếu giữ lại không giống phiếu nào nữa thì được ghi vào sổ.",
      ], losses: [], removes: false,
    });
    expect(splitsKept(g, samePaperVerdict(g, { keep: "5:1", different: ["9:1"] }, []))).toBe(false);
  });
});

describe("chỗ khác nhau giữa hai bản", () => {
  it("mỗi dòng khớp một lần: hai dòng giống hệt nhau mà bản kia có một thì một dòng là khác", () => {
    const twice = slip(9, "waiting", { lines: [{ date: DAY, name: "Cát", qty: 4 }, { date: DAY, name: "Cát", qty: 4 }] });
    expect(matchedLines(twice, slip(5, "recorded"))).toEqual([true, false]);
  });

  it("bản không đọc được ngày: dòng so theo số lượng, không nói là dòng chỉ bản đó có", () => {
    const kept = slip(5, "recorded", { lines: [4, 6].map((qty) => ({ date: DAY, name: "Cát vàng", qty })) });
    const undated = (qtys: number[], date = "") => slip(9, "waiting", { date: null, lines: qtys.map((qty) => ({ date, name: "Cát vàng", qty })) });
    expect(matchedLines(undated([6, 4]), kept)).toEqual([true, true]);
    expect(matchedLines(kept, undated([6, 4], "31/13"))).toEqual([true, true]);
    expect(matchedLines(undated([4, 4]), kept)).toEqual([true, false]);
    // Dòng có ngày được khớp trước, dòng thiếu ngày không giành mất chỗ của nó.
    const mixed = slip(9, "waiting", { lines: [{ date: "", name: "Cát vàng", qty: 4 }, { date: DAY, name: "Cát vàng", qty: 4 }] });
    expect(matchedLines(mixed, slip(5, "recorded"))).toEqual([false, true]);
    // Cả hai bên đều đọc được ngày mà khác nhau thì vẫn là khác.
    expect(matchedLines(undated([4], "2026-12-04"), kept)).toEqual([false]);
    expect(differencesFrom(kept, undated([6, 4]))).toMatchObject({ date: true, lines: [false, false] });
  });

  it("chỉ tô chỗ thật sự khác: cách viết số và tên NCC gần giống thì không", () => {
    const kept = slip(5, "recorded");
    expect(differencesFrom(kept, slip(9, "waiting", { slipNumber: "Số 71", printedSupplier: "Bãi cát Sông Lam — cơ sở 2" })))
      .toEqual({ number: false, date: false, supplier: false, project: false, lines: [false] });
    expect(differencesFrom(kept, slip(9, "held", { slipNumber: "0077", date: "2026-12-04", supplierId: 11, projectId: 21, lines: [{ date: DAY, name: "Cát", qty: 9 }] })))
      .toEqual({ number: true, date: true, supplier: true, project: true, lines: [true] });
    expect(differencesFrom(kept, kept)).toMatchObject({ number: false, lines: [false] });
    // Hai phiếu đều không có số thì số không phải chỗ khác nhau; chỉ một bên có số thì có.
    const unnumbered = slip(9, "waiting", { slipNumber: null });
    expect(differencesFrom(slip(5, "recorded", { slipNumber: null }), unnumbered).number).toBe(false);
    expect(differencesFrom(kept, unnumbered).number).toBe(true);
  });

  it("NCC: so tên in với tên in, không so tên danh mục với tên thương hiệu; hai bản đã duyệt thì so NCC đã chọn", () => {
    const supplierDiffers = (a: SlipView, b: SlipView) => differencesFrom(a, b).supplier;
    const kept = slip(5, "recorded", { supplier: "Công ty Hòa Bình", printedSupplier: "BÃI CÁT SÔNG LAM" });
    expect(supplierDiffers(kept, slip(9, "waiting"))).toBe(false);
    expect(supplierDiffers(kept, slip(9, "waiting", { supplier: "Gạch Đồng Tâm Việt", printedSupplier: "Gạch Đồng Tâm Việt" }))).toBe(true);
    // Hai lần đọc cùng một tên không giống nhau, nhưng người duyệt đã chọn cùng NCC.
    expect(supplierDiffers(kept, slip(9, "held", { printedSupplier: "BÃI CÁT SÔNG LAN" }))).toBe(false);
    expect(supplierDiffers(kept, slip(9, "held", { supplierId: 11 }))).toBe(true);
    // Có bản không in tên thì so NCC của tệp.
    expect(supplierDiffers(kept, slip(9, "waiting", { supplier: "Công ty Hòa Bình", printedSupplier: null }))).toBe(false);
    expect(supplierDiffers(kept, slip(9, "waiting", { supplierId: 11, printedSupplier: null }))).toBe(true);
  });

  it("tên in chỉ được nêu thêm khi khác tên đang hiện", () => {
    expect(printedNameBeside(slip(5, "recorded", { supplier: "Công ty Hòa Bình" }))).toBe("Bãi cát Sông Lam");
    expect(printedNameBeside(slip(5, "recorded", { printedSupplier: "BÃI CÁT, SÔNG LAM" }))).toBeNull();
    expect(printedNameBeside(slip(5, "recorded", { printedSupplier: null }))).toBeNull();
  });
});

describe("câu báo sau khi bấm", () => {
  const none = { removed: [], recorded: [], unrecorded: [], undecided: [], notes: [], closed: [] };

  it("nêu đủ việc đã làm; không có gì đổi trong sổ thì chỉ nói đã lưu", () => {
    expect(outcomeText(none)).toEqual({ ok: true, lines: ["Đã lưu."] });
    expect(outcomeText({ ...none, removed: [at(9)], closed: [12], undecided: [at(5), at(7)] })).toEqual({
      ok: true,
      lines: ["Đã gỡ phiếu 1 của tệp #9 khỏi sổ.", "Đã đóng tệp #12: mọi phiếu của tệp đã có trong sổ từ ảnh khác.", "Phiếu 1 của tệp #5, phiếu 1 của tệp #7 còn giống nhau: xét tiếp ở thẻ riêng."],
    });
  });

  it("phiếu chưa ghi được thì không báo là xong", () => {
    const result = outcomeText({ ...none, unrecorded: [{ slip: at(9), warnings: [], message: "Kỳ 2026-12 đã ký." }] });
    expect(result.ok).toBe(false);
    expect(result.lines[0]).toBe("Chưa ghi được phiếu 1 của tệp #9: Kỳ 2026-12 đã ký. Phiếu vẫn được giữ lại.");
    expect(outcomeText({ ...none, unrecorded: [{ slip: at(9), warnings: [{ key: "k", text: "Câu" }], message: null }] }).lines)
      .toEqual(["Chưa ghi được phiếu 1 của tệp #9: còn điều phải xác nhận, xem ở thẻ của phiếu này. Phiếu vẫn được giữ lại."]);
  });
});
