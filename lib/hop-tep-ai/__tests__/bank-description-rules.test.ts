import { describe, expect, it } from "vitest";

import {
  inferProject, normalizeDesc, prepareRules, ruleMatches, type DescriptionRule,
} from "../bank-reconcile/description-rules";
import { classifyScope } from "../bank-reconcile/scope-classify";

// Dự án tổng hợp: hai giai đoạn của một trường (cùng họ), khu hạ tầng, hai bên của một gói thầu chung.
const SCHOOL_1 = 4;
const SCHOOL_2 = 17;
const HUB = 1;
const HUB_SIDE = 22;
const PKG_A = 15;
const PKG_B = 16;
const PKG_SHARED = 2;
const LIVE = new Set([SCHOOL_1, SCHOOL_2, HUB, HUB_SIDE, PKG_A, PKG_B, PKG_SHARED]);

let nextId = 1;
function rule(anyPhrases: string[], main: number[], opts: Partial<DescriptionRule> & { related?: number[] } = {}): DescriptionRule {
  const id = nextId++;
  return {
    id, position: id * 10, anyPhrases, allPhrases: [], excludePhrases: [], outcome: "project", label: null, note: null,
    ...opts,
    projects: [...main.map((projectId) => ({ projectId, related: false })), ...(opts.related ?? []).map((projectId) => ({ projectId, related: true }))],
  };
}

// Chuỗi quy tắc giống thứ tự `if` của lần đối chiếu một lần.
const RULES: DescriptionRule[] = [
  rule(["hiệu bộ"], [SCHOOL_2], { related: [SCHOOL_1] }),
  rule(["nhà lớp học", "trường mn trại chuối"], [SCHOOL_1], { related: [SCHOOL_2] }),
  rule(["tiên thanh", "gt số 18"], [PKG_B], { allPhrases: ["sông hồng"], excludePhrases: ["việt úc"], related: [PKG_A, PKG_SHARED] }),
  rule(["tiên thanh", "gt số 18"], [PKG_A], { allPhrases: ["việt úc"], excludePhrases: ["sông hồng"], related: [PKG_B, PKG_SHARED] }),
  rule(["tiên thanh", "gt số 18"], [PKG_A, PKG_B], { related: [PKG_SHARED], note: "Gói 18 — chưa nêu bên nào" }),
  rule(["trại chuối"], [HUB], { allPhrases: ["hạ tầng"], related: [HUB_SIDE], note: "ERP gộp hạ tầng vào khu chính" }),
  rule(["trại chuối"], [HUB], { related: [HUB_SIDE] }),
];
const SET = prepareRules(RULES, LIVE);
const infer = (desc: string, set = SET) => inferProject(desc, set);

describe("chuẩn hóa diễn giải", () => {
  it("NFC, chữ thường, gộp khoảng trắng nhưng giữ dấu", () => {
    expect(normalizeDesc("  Trả   tiền\tVẬT TƯ ")).toBe("trả tiền vật tư");
    expect(normalizeDesc("tiền")).toBe("tiền");
  });

  it("'tiền thanh toán' không khớp cụm 'tiên thanh'", () => {
    expect(ruleMatches({ anyPhrases: ["tiên thanh"], allPhrases: [], excludePhrases: [] }, normalizeDesc("Trả tiền thanh toán HĐ số 5"))).toBe(false);
    expect(ruleMatches({ anyPhrases: ["tiên thanh"], allPhrases: [], excludePhrases: [] }, normalizeDesc("Trả tiền vật tư Tiên Thanh"))).toBe(true);
  });

  it("cụm bất kỳ / bắt buộc thêm / loại trừ", () => {
    const r = { anyPhrases: ["gói a", "gói b"], allPhrases: ["đợt 2"], excludePhrases: ["hủy"] };
    expect(ruleMatches(r, "trả tiền gói b đợt 2")).toBe(true);
    expect(ruleMatches(r, "trả tiền gói b đợt 1")).toBe(false);
    expect(ruleMatches(r, "trả tiền gói b đợt 2 hủy")).toBe(false);
    expect(ruleMatches(r, "trả tiền gói c đợt 2")).toBe(false);
  });

  it("cụm của quy tắc được chuẩn hóa cùng cách lúc so", () => {
    expect(ruleMatches({ anyPhrases: ["  Hiệu   BỘ "], allPhrases: [], excludePhrases: [] }, normalizeDesc("nhà hiệu bộ"))).toBe(true);
  });
});

describe("phạm vi theo cách viết", () => {
  it.each([
    ["Nộp tiền điện tháng 3", "utility"],
    ["Cọc tiền nước công trường", "utility"],
    ["Trả tiền vật tư NCC #1", "supplier"],
    ["Trả tiền LĐ đội #2", "supplier"],
    ["Trả tiền lấy mẫu thí nghiệm", "supplier"],
    ["Trả tiền dịch vụ tư vấn", "unclassified"],
  ] as const)("%s → %s", (desc, scope) => expect(classifyScope(desc)).toBe(scope));
});

describe("suy công trình theo quy tắc có thứ tự", () => {
  it("quy tắc đầu tiên khớp thắng: 'hiệu bộ' kèm 'trường mn trại chuối' ra giai đoạn 2", () => {
    expect(infer("Trả tiền vật tư nhà hiệu bộ trường MN Trại Chuối")).toMatchObject({ kind: "in_scope", candidates: [SCHOOL_2], related: [SCHOOL_1] });
  });

  it("'trường mn trại chuối' ra giai đoạn 1, không rơi xuống quy tắc 'trại chuối'", () => {
    expect(infer("Trả tiền vật tư trường MN Trại Chuối")).toMatchObject({ candidates: [SCHOOL_1], related: [SCHOOL_2], ruleId: 2 });
  });

  it("gói chung không nêu bên nào cho hai ứng viên và ghi chú", () => {
    expect(infer("Trả tiền vật tư GT số 18")).toMatchObject({ candidates: [PKG_A, PKG_B].sort((a, b) => a - b), related: [PKG_SHARED], note: "Gói 18 — chưa nêu bên nào" });
  });

  it("bắt buộc thêm và loại trừ chọn đúng bên của gói chung", () => {
    expect(infer("Trả tiền vật tư Tiên Thanh Sông Hồng")).toMatchObject({ candidates: [PKG_B] });
    expect(infer("Trả tiền vật tư Tiên Thanh Việt Úc")).toMatchObject({ candidates: [PKG_A] });
    expect(infer("Trả tiền vật tư Tiên Thanh Sông Hồng Việt Úc")).toMatchObject({ candidates: [PKG_A, PKG_B].sort((a, b) => a - b) });
  });

  it("'hạ tầng' mang ghi chú của quy tắc hẹp hơn", () => {
    expect(infer("Trả tiền thi công hạ tầng Trại Chuối")).toMatchObject({ candidates: [HUB], note: "ERP gộp hạ tầng vào khu chính", ruleId: 6 });
    expect(infer("Trả tiền thi công Trại Chuối")).toMatchObject({ candidates: [HUB], note: null, ruleId: 7 });
  });

  it("thứ tự theo vị trí, không theo thứ tự mảng đầu vào", () => {
    const shuffled = prepareRules([...RULES].reverse(), LIVE);
    expect(shuffled.rules.map((r) => r.id)).toEqual(SET.rules.map((r) => r.id));
    expect(infer("Trả tiền vật tư nhà hiệu bộ trường MN Trại Chuối", shuffled)).toMatchObject({ candidates: [SCHOOL_2] });
  });

  it("cách viết trả NCC mà không quy tắc nào khớp → chưa rõ công trình", () => {
    expect(infer("Trả tiền vật tư NCC #3")).toEqual({ kind: "in_scope", candidates: [], related: [], ruleId: null, note: null });
  });
});

describe("dự án của quy tắc", () => {
  it("dự án tạm dừng / đã xong vẫn là ứng viên (chỉ cần chưa xóa mềm)", () => {
    // Tầng dữ liệu đưa mọi dự án chưa xóa mềm vào tập còn sống, bất kể trạng thái.
    const set = prepareRules([rule(["kho cũ"], [99])], new Set([99]));
    expect(set.skippedRuleIds).toEqual([]);
    expect(infer("Trả tiền vật tư kho cũ", set)).toMatchObject({ candidates: [99] });
  });

  it("dự án xóa mềm bị bỏ; quy tắc không còn dự án chính bị bỏ qua kèm cảnh báo, không thành 'mọi công trình'", () => {
    const gone = rule(["kho mới"], [98], { related: [HUB] });
    const set = prepareRules([gone], LIVE);
    expect(set.skippedRuleIds).toEqual([gone.id]);
    expect(infer("Trả tiền vật tư kho mới", set)).toEqual({ kind: "in_scope", candidates: [], related: [], ruleId: null, note: null });
  });

  it("dự án cùng họ đã xóa mềm bị bỏ, quy tắc vẫn dùng được", () => {
    const set = prepareRules([rule(["kho"], [HUB], { related: [98] })], LIVE);
    expect(infer("Trả tiền vật tư kho", set)).toMatchObject({ candidates: [HUB], related: [] });
  });
});

describe("gộp phạm vi và công trình", () => {
  const OUT = rule(["phí quản lý tài khoản"], [], { outcome: "out_of_scope", label: "Chi phí công ty" });

  it("điện nước thắng quy tắc công trình", () => {
    expect(infer("Nộp tiền điện công trường Trại Chuối")).toEqual({ kind: "out_of_scope", label: "Điện nước", ruleId: null });
  });

  it("quy tắc ngoài phạm vi khớp đầu tiên thắng mọi thứ, kể cả cách viết trả NCC và điện nước", () => {
    const set = prepareRules([{ ...OUT, position: 0 }, ...RULES], LIVE);
    expect(infer("Trả tiền vật tư phí quản lý tài khoản Trại Chuối", set)).toEqual({ kind: "out_of_scope", label: "Chi phí công ty", ruleId: OUT.id });
    expect(infer("Nộp tiền điện phí quản lý tài khoản", set)).toMatchObject({ kind: "out_of_scope", label: "Chi phí công ty" });
  });

  it("quy tắc công trình đứng trước quy tắc ngoài phạm vi thì thắng", () => {
    const set = prepareRules([...RULES, { ...OUT, position: 1000 }], LIVE);
    expect(infer("Trả tiền vật tư phí quản lý tài khoản Trại Chuối", set)).toMatchObject({ kind: "in_scope", candidates: [HUB] });
  });

  it("cách viết lạ nhưng có quy tắc công trình → vào phạm vi", () => {
    expect(infer("Thanh toán dịch vụ trường MN Trại Chuối")).toMatchObject({ kind: "in_scope", candidates: [SCHOOL_1], ruleId: 2 });
  });

  it("cách viết lạ, không quy tắc → chưa xếp loại", () => {
    expect(infer("Thanh toán dịch vụ tư vấn")).toEqual({ kind: "unclassified" });
  });

  it("quy tắc ngoài phạm vi không có nhãn dùng nhãn mặc định", () => {
    const set = prepareRules([{ ...OUT, label: null }], LIVE);
    expect(infer("phí quản lý tài khoản", set)).toEqual({ kind: "out_of_scope", label: "Ngoài phạm vi", ruleId: OUT.id });
  });
});
