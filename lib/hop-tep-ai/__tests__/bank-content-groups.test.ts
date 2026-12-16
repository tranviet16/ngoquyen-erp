/**
 * Bảng "Nội dung → Công trình": gom UNC theo quy tắc đã lưu, cụm đề xuất, hay phần nội dung tự rút; mỗi UNC ở đúng một
 * chỗ; quy tắc lập từ một nhóm bắt lại đúng nhóm đó dù lưu theo thứ tự nào. Diễn giải, dự án và số tiền bịa.
 */
import { describe, expect, it } from "vitest";
import {
  contentGroupsOf, contentPhraseOf, contentRuleInputsOf, descTeaserOf, OUT_OF_SCOPE_PICK, projectFamilies, projectPickOf, relatedOf, type ContentGroup,
} from "../bank-reconcile/content-groups";
import { PHRASE_SEEDS, type PhraseSeed } from "../bank-reconcile/content-phrase-seeds";
import { normalizeDesc, ruleMatches, type DescriptionRule } from "../bank-reconcile/description-rules";
import type { ProjectRef, RuleView } from "../bank-reconcile/reconcile-report-types";
import { run, unc } from "./bank-reconcile-fixture";

const ref = (id: number, code: string, deleted = false): ProjectRef => ({ id, code, name: `Dự án ${code}`, status: "active", deleted });
const PROJECTS = Object.fromEntries([ref(1, "VD-G1"), ref(2, "VD - G2"), ref(3, "BS"), ref(4, "SM-A"), ref(5, "SM-B"), ref(6, "XX", true)].map((p) => [p.id, p]));
const seed = (key: string, any: string[], projectCodes: string[], over: Partial<PhraseSeed> = {}): PhraseSeed =>
  ({ key, any, all: [], exclude: [], projectCodes, relatedCodes: [], note: null, ...over });
const SEEDS = [
  seed("vuon-dao", ["vườn đào"], ["VD-G1"], { exclude: ["nhà ăn"], relatedCodes: ["BS"] }),
  seed("nha-an", ["nhà ăn"], ["VD-G2"]),
  seed("sao-mai", ["sao mai"], ["SM-A", "SM-B"], { note: "Không nói rõ gói" }),
  seed("da-xoa", ["xóm mới"], ["XX"]),
  seed("thieu-mot", ["bến tre"], ["BS", "XX"]),
];
const line = (amount: number, desc: string, over = {}) => unc("2026-03-02", amount, "", { desc, ...over });
const ruleView = (id: number, over: Partial<RuleView>): RuleView => ({
  id, position: id * 10, anyPhrases: [], allPhrases: [], excludePhrases: [], outcome: "project", label: null, note: null, projects: [], skipped: false, ...over,
});
const groupsOf = (lines: ReturnType<typeof line>[], rules: RuleView[] = [], over = {}) =>
  contentGroupsOf(run(lines, [], [], { rules, liveProjectIds: new Set([1, 2, 3, 4, 5]), ...over }).rows, rules, PROJECTS, SEEDS);
const brief = (gs: ContentGroup[]) => gs.map((g) => [g.kind, g.anyPhrases[0] ?? "", projectPickOf(g.projectIds), g.count]);

describe("gom UNC theo nội dung", () => {
  const LINES = [
    line(1_000_000, "Trả tiền vật tư - DA Vườn Đào đợt 1"), line(2_000_000, "Trả tiền vật tư - nhà ăn DA Vườn Đào"),
    line(3_000_000, "Trả tiền vật tư - Sao Mai"), line(500_000, "Thanh toán tiền ghế tựa (văn phòng)"),
    line(700_000, "Nộp tiền điện tháng 2 - Vườn Đào"), line(900_000, "Tạm ứng tiền - Vườn Đào"),
  ];

  it("đề xuất công trình theo cụm; phần còn lại thành dòng chưa rõ; điện nước chỉ đếm; cộng lại đủ mọi UNC", () => {
    const { groups, autoOut } = groupsOf(LINES);
    expect(brief(groups)).toEqual([
      ["proposed", "sao mai", "4+5", 1], ["proposed", "nhà ăn", "2", 1], ["proposed", "vườn đào", "1", 2], ["unknown", "ghế tựa", "", 1],
    ]);
    expect(autoOut).toEqual({ count: 1, amount: 700_000 });
    expect(groups.reduce((n, g) => n + g.count, 0) + autoOut.count).toBe(LINES.length);
    expect(groups.reduce((n, g) => n + g.amount, 0) + autoOut.amount).toBe(8_100_000);
    // UNC không theo cách viết trả NCC được đếm riêng để chủ mở xem trước khi nhận đề xuất.
    expect(groups.find((g) => g.key === "seed:vuon-dao")).toMatchObject({ oddWording: 1, relatedIds: [3] });
  });

  it("đã có quy tắc thì nhóm theo quy tắc đã lưu, xếp sau các nhóm còn phải gán", () => {
    const rules = [
      ruleView(8, { anyPhrases: ["ghế tựa"], outcome: "out_of_scope", label: "Chi phí công ty" }),
      ruleView(9, { anyPhrases: ["vườn đào"], projects: [{ projectId: 1, related: false }, { projectId: 2, related: true }] }),
    ];
    const { groups } = groupsOf(LINES, rules);
    expect(brief(groups)).toEqual([["proposed", "sao mai", "4+5", 1], ["saved", "ghế tựa", "", 1], ["saved", "vườn đào", "1", 3]]);
    expect(groups[1].outLabel).toBe("Chi phí công ty");
    expect(groups[2]).toMatchObject({ key: "rule:9", relatedIds: [2], outLabel: null });
  });

  it("UNC đã ghi vào sổ mà quy tắc ngoài phạm vi bắt: thuộc nhóm của quy tắc đó, không đòi công trình nữa", () => {
    const rules = [ruleView(8, { anyPhrases: ["ghế tựa"], outcome: "out_of_scope", label: "Chi phí công ty" })];
    const [row] = run([line(500_000, "Thanh toán tiền ghế tựa")], [], [], { rules, liveProjectIds: new Set([1]) }).rows;
    const written = { ...row, status: "recorded" as const, ruleId: null, candidates: [1] };
    expect(brief(contentGroupsOf([written], rules, PROJECTS, SEEDS).groups)).toEqual([["saved", "ghế tựa", "", 1]]);
  });

  it("người nhận «không phải NCC» tự ra ngoài phạm vi nên không đòi công trình", () => {
    const a = line(1_000_000, "Trả tiền vật tư - Vườn Đào", { payee: "Nguyễn Văn Tèo" });
    const parties = new Map([[a.row, { supplierId: null, payeeMappingId: 7, notSupplier: true }]]);
    expect(groupsOf([a], [], { parties })).toEqual({ groups: [], autoOut: { count: 1, amount: 1_000_000 } });
  });

  it("dự án của cụm đã xóa, hay thiếu một trong các dự án: để trống, không đề xuất phần còn lại", () => {
    const { groups } = groupsOf([line(2_000_000, "Trả tiền vật tư Xóm Mới"), line(1_000_000, "Trả tiền vật tư Bến Tre")]);
    expect(brief(groups)).toEqual([["proposed", "xóm mới", "", 1], ["proposed", "bến tre", "", 1]]);
  });
});

describe("cụm tự rút từ diễn giải", () => {
  it("bỏ phần trả tiền, ngoặc, số hợp đồng và ngày; giữ nguyên số khi là khoản trả NCC", () => {
    expect(contentPhraseOf("Thanh toán tiền theo HĐ bảo dưỡng máy số 12/HĐ-2026 ngày 01/02/2026")).toBe("hđ bảo dưỡng máy");
    expect(contentPhraseOf("Trả tiền vật tư - Gói số 7 Bãi Sậy (đợt 2)")).toBe("gói số 7 bãi sậy");
    expect(contentPhraseOf("Trả tiền vật tư Bãi Sậy .. còn lại")).toBe("bãi sậy");
  });

  it("không bỏ chữ dính liền sau phần trả tiền («vật tư» ≠ «vật tưởng»)", () => {
    expect(contentPhraseOf("Trả tiền vật tưởng niệm")).toBe("vật tưởng niệm");
  });

  it("luôn là một đoạn của diễn giải, 4–60 ký tự; quá ngắn thì rỗng", () => {
    const long = `Thanh toán tiền ${"thuê máy móc thiết bị ".repeat(8)}`;
    for (const d of [long, "Thanh toán tiền rơm 12", "Nộp phạt (biên bản 7)", "Trả tiền vật tư: «Kho Sậy»"]) {
      const p = contentPhraseOf(d);
      expect(normalizeDesc(d)).toContain(p);
      expect(p.length).toBeGreaterThanOrEqual(4);
      expect(p.length).toBeLessThanOrEqual(60);
    }
    expect(contentPhraseOf("TT")).toBe("");
  });

  it("chỉ gồm chữ chung về trả tiền, vật tư, kỳ trả: rỗng, vì quy tắc lập từ đó bắt mọi khoản trả NCC", () => {
    for (const d of [
      "Trả tiền vật tư", "Trả tiền vật tư đợt 2", "Trả tiền vật tư tháng 5", "Trả tiền vật tư T10/2026", "Trả tiền vật tư công trình",
      "Trả tiền vật tư còn lại", "Nộp tiền điện tháng 2", "Thanh toán tiền hàng", "Trả tiền theo hợp đồng số 12/2026", "Trả tiền vật tư xây dựng",
    ]) expect([d, contentPhraseOf(d)]).toEqual([d, ""]);
    expect(contentPhraseOf("Trả tiền vật tư công trình Bãi Sậy đợt 2 tháng 5/2026")).toBe("bãi sậy");
  });
});

describe("quy tắc lập từ các nhóm đã chọn", () => {
  const families = projectFamilies(PROJECTS);

  it("dự án cùng tiền tố mã là cùng họ; tối đa 5 dự án một quy tắc, dự án đã chọn không lặp lại", () => {
    expect(families).toEqual({ 1: [2], 2: [1], 3: [], 4: [5], 5: [4] });
    expect(relatedOf([1], [3, 1], families)).toEqual([2, 3]);
    expect(relatedOf([4, 5], [], families)).toEqual([]);
    expect(relatedOf([1, 2, 3], [], { 1: [10, 11, 12], 2: [], 3: [] })).toEqual([10, 11]);
    // Tiền tố chỉ có số (năm) không làm thành họ.
    expect(projectFamilies({ 1: ref(1, "2026-01"), 2: ref(2, "2026-02") })).toEqual({ 1: [], 2: [] });
  });

  it("giữ đề xuất thì kèm ghi chú và cùng họ của cụm; đổi công trình thì không; «chi phí công ty» ra ngoài phạm vi", () => {
    const { groups } = groupsOf([line(3_000_000, "Trả tiền vật tư Sao Mai"), line(2_000_000, "Trả tiền vật tư Vườn Đào"), line(1_000_000, "Mua ghế tựa")]);
    const [saoMai, vuonDao, ghe] = groups;
    const inputs = (picks: [ContentGroup, string][]) => contentRuleInputsOf(picks.map(([group, pick]) => ({ group, pick })), families).map((x) => x.input);
    expect(inputs([[saoMai, "4+5"], [vuonDao, "1"]])).toEqual([
      { anyPhrases: ["sao mai"], allPhrases: [], excludePhrases: [], outcome: "project", label: null, note: "Không nói rõ gói", projects: [{ projectId: 4, related: false }, { projectId: 5, related: false }] },
      { anyPhrases: ["vườn đào"], allPhrases: [], excludePhrases: ["nhà ăn"], outcome: "project", label: null, note: null, projects: [{ projectId: 1, related: false }, { projectId: 2, related: true }, { projectId: 3, related: true }] },
    ]);
    expect(inputs([[saoMai, "4"]])[0]).toMatchObject({ note: null, projects: [{ projectId: 4, related: false }, { projectId: 5, related: true }] });
    expect(inputs([[vuonDao, "3"]])[0].projects).toEqual([{ projectId: 3, related: false }]);
    expect(inputs([[ghe, OUT_OF_SCOPE_PICK]])[0]).toMatchObject({ outcome: "out_of_scope", label: "Chi phí công ty", projects: [] });
  });

  it("diễn giải có cụm của hai công trình: các đề xuất lưu theo thứ tự đã dùng để xếp nhóm, không theo số tiền", () => {
    const lines = [line(1_000_000, "Trả tiền vật tư Vườn Đào gần Sao Mai"), line(9_000_000, "Trả tiền vật tư Sao Mai")];
    const groups = groupsOf(lines).groups;
    expect(brief(groups)).toEqual([["proposed", "sao mai", "4+5", 1], ["proposed", "vườn đào", "1", 1]]);
    const saved = contentRuleInputsOf(groups.map((group) => ({ group, pick: projectPickOf(group.projectIds) })), families, SEEDS);
    expect(saved.map((s) => s.input.anyPhrases[0])).toEqual(["vườn đào", "sao mai"]);
  });

  it("lưu mọi nhóm cùng lúc: cụm ngắn nằm trong cụm dài không cướp UNC của nhóm kia", () => {
    const lines = [line(1_000_000, "Trả tiền vật tư kho Sậy"), line(2_000_000, "Trả tiền vật tư kho Sậy phía tây"), line(3_000_000, "Trả tiền vật tư kho Sậy Vườn Đào")];
    const before = groupsOf(lines).groups;
    const picks = before.map((group, i) => ({ group, pick: String([3, 4, 5][i]) }));
    for (const order of [picks, [...picks].reverse()]) {
      const saved = contentRuleInputsOf(order, families);
      const rules: RuleView[] = saved.map((s, i) => ({ ...s.input, id: i + 1, position: (i + 1) * 10, skipped: false }));
      const after = groupsOf(lines, rules).groups;
      expect(after.every((g) => g.kind === "saved")).toBe(true);
      saved.forEach((s, i) => expect(after.find((g) => g.key === `rule:${i + 1}`)?.items.map((x) => x.row)).toEqual(s.group.items.map((x) => x.row)));
    }
  });
});

describe("cụm đề xuất có sẵn", () => {
  const asRule = (s: PhraseSeed, i: number): DescriptionRule =>
    ({ id: i + 1, position: i, anyPhrases: [...s.any], allPhrases: [...s.all], excludePhrases: [...s.exclude], outcome: "project", label: null, note: null, projects: [] });

  it("vừa giới hạn của một quy tắc, cụm đã chuẩn hóa", () => {
    for (const s of PHRASE_SEEDS) {
      expect([s.any.length >= 1 && s.any.length <= 5, s.all.length <= 3, s.exclude.length <= 3], s.key).toEqual([true, true, true]);
      for (const p of [...s.any, ...s.all, ...s.exclude]) expect([p, p.length >= 2 && p.length <= 60]).toEqual([normalizeDesc(p), true]);
    }
    expect(new Set(PHRASE_SEEDS.map((s) => s.key)).size).toBe(PHRASE_SEEDS.length);
  });

  it("các cách viết đã gặp: mỗi diễn giải chỉ một cụm bắt", () => {
    const samples = [
      "nhà hiệu bộ trường mn trại chuối", "nhà lớp học trường mn trại chuối", "nhà lớp học trại chuối", "trại chuối", "phá dỡ cây xanh", "cây xanh",
      "cầu tiên thanh", "cầu tiên thanh sông hồng", "cầu tiên thanh việt úc", "cầu tiên thanh việt úc sông hồng", "gt số 18 việt úc", "nhà ktx",
    ];
    for (const d of samples) expect([d, PHRASE_SEEDS.filter((s, i) => ruleMatches(asRule(s, i), d)).length]).toEqual([d, 1]);
    // "tiền thanh toán" không được nhận nhầm thành "tiên thanh".
    expect(PHRASE_SEEDS.some((s, i) => ruleMatches(asRule(s, i), normalizeDesc("Chuyển tiền thanh toán")))).toBe(false);
  });
});

it("diễn giải tiêu biểu: gặp nhiều nhất (gộp khoảng trắng, bỏ ô trống) và số cách viết khác; hòa thì cái gặp trước", () => {
  expect(descTeaserOf(["DA Vườn Đào", "DA Bãi Sậy", " DA  Bãi Sậy ", ""].map((desc) => ({ desc })))).toEqual({ teaser: "DA Bãi Sậy", others: 1 });
  expect(descTeaserOf([{ desc: "b" }, { desc: "a" }])).toEqual({ teaser: "b", others: 1 });
  expect(descTeaserOf([])).toEqual({ teaser: "", others: 0 });
});
