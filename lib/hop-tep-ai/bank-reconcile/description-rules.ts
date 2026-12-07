/**
 * Quy tắc suy công trình từ diễn giải của dòng chi ngân hàng, do chủ quản lý (bảng `bank_description_rules`).
 * Danh sách CÓ THỨ TỰ, quy tắc đầu tiên khớp thắng — đúng chuỗi `if` của lần đối chiếu một lần. Một quy tắc khớp
 * khi diễn giải chứa ít nhất một cụm "bất kỳ", mọi cụm "bắt buộc thêm", và không cụm "loại trừ" nào.
 *
 * So sánh GIỮ DẤU (chỉ NFC, chữ thường, gộp khoảng trắng): bỏ dấu làm "tiên thanh" khớp cả "tiền thanh toán".
 * Dự án đã xóa mềm bị bỏ khỏi quy tắc; dự án tạm dừng / đã xong vẫn hợp lệ. Quy tắc công trình không còn dự án
 * chính nào thì bị bỏ qua (kèm cảnh báo), không bao giờ thành "mọi công trình".
 *
 * Hàm thuần.
 */

import { classifyScope, normalizeDesc, UTILITY_LABEL } from "./scope-classify";

export { normalizeDesc };

export type RuleOutcome = "project" | "out_of_scope";

export interface DescriptionRule {
  id: number;
  position: number;
  anyPhrases: string[];
  allPhrases: string[];
  excludePhrases: string[];
  outcome: RuleOutcome;
  /** Nhãn nhóm ngoài phạm vi (với `out_of_scope`). */
  label: string | null;
  /** Ghi chú hiện cạnh các dòng quy tắc bắt (vd. "ERP gộp hạ tầng vào Trại Chuối"). */
  note: string | null;
  /** `related`: dự án "cùng họ" — chỉ khớp sang khi cần, không phải công trình chính. */
  projects: { projectId: number; related: boolean }[];
}

/** `desc` đã qua `normalizeDesc`; cụm từ của quy tắc đã chuẩn hóa cùng cách lúc lưu. */
export function ruleMatches(rule: Pick<DescriptionRule, "anyPhrases" | "allPhrases" | "excludePhrases">, desc: string): boolean {
  return rule.anyPhrases.some((p) => desc.includes(normalizeDesc(p)))
    && rule.allPhrases.every((p) => desc.includes(normalizeDesc(p)))
    && !rule.excludePhrases.some((p) => desc.includes(normalizeDesc(p)));
}

export interface RuleSet {
  /** Quy tắc dùng được, theo thứ tự (dự án đã lọc theo dự án còn sống). */
  rules: DescriptionRule[];
  /** Quy tắc công trình bị bỏ qua vì không còn dự án chính nào. */
  skippedRuleIds: number[];
}

export function prepareRules(rules: readonly DescriptionRule[], liveProjectIds: ReadonlySet<number>): RuleSet {
  const ordered = [...rules].sort((a, b) => a.position - b.position || a.id - b.id);
  const out: DescriptionRule[] = [];
  const skippedRuleIds: number[] = [];
  for (const rule of ordered) {
    if (rule.outcome === "out_of_scope") {
      out.push({ ...rule, projects: [] });
      continue;
    }
    const projects = rule.projects.filter((p) => liveProjectIds.has(p.projectId));
    if (!projects.some((p) => !p.related)) {
      skippedRuleIds.push(rule.id);
      continue;
    }
    out.push({ ...rule, projects });
  }
  return { rules: out, skippedRuleIds };
}

export type PayableScope =
  | { kind: "out_of_scope"; label: string; ruleId: number | null }
  /** `candidates` rỗng = "Chưa rõ công trình". */
  | { kind: "in_scope"; candidates: number[]; related: number[]; ruleId: number | null; note: string | null }
  | { kind: "unclassified" };

/**
 * Phạm vi và công trình của một dòng: quy tắc ngoài phạm vi (nếu là quy tắc khớp đầu tiên) → điện nước → quy tắc
 * công trình → cách viết trả NCC (chưa rõ công trình) → chưa xếp loại.
 */
export function inferProject(desc: string, ruleSet: RuleSet): PayableScope {
  const d = normalizeDesc(desc);
  const first = ruleSet.rules.find((r) => ruleMatches(r, d)) ?? null;
  if (first?.outcome === "out_of_scope") return { kind: "out_of_scope", label: first.label ?? "Ngoài phạm vi", ruleId: first.id };
  const scope = classifyScope(desc);
  if (scope === "utility") return { kind: "out_of_scope", label: UTILITY_LABEL, ruleId: null };
  if (first) {
    return {
      kind: "in_scope",
      candidates: first.projects.filter((p) => !p.related).map((p) => p.projectId).sort((a, b) => a - b),
      related: first.projects.filter((p) => p.related).map((p) => p.projectId).sort((a, b) => a - b),
      ruleId: first.id,
      note: first.note,
    };
  }
  if (scope === "supplier") return { kind: "in_scope", candidates: [], related: [], ruleId: null, note: null };
  return { kind: "unclassified" };
}
