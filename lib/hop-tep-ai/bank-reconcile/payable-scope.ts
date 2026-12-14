/**
 * Phạm vi và công trình của một dòng chi TK 331 khi có thêm người nhận / mã đối tượng đã gán (`PayableParty`):
 *
 *   1. quy tắc ngoài phạm vi của chủ (nếu là quy tắc khớp đầu tiên) → ngoài phạm vi, kể cả khi người nhận đã gán NCC
 *      (cờ `scopeConflict`);
 *   2. người nhận "không phải NCC" → ngoài phạm vi, nhãn "Người nhận không phải NCC";
 *   3. điện nước theo cách viết → ngoài phạm vi, trừ khi người nhận đã gán NCC;
 *   4. công trình: mã gán công trình và / hoặc quy tắc công trình; mã chỉ một trong các công trình chính của quy tắc thì
 *      ứng viên vẫn là mọi công trình của quy tắc (gán chỉ thêm thông tin, không thu hẹp phép khớp, để không dòng nào rời
 *      "Đã ghi sổ" vì có gán); mã và quy tắc khác nhau thì ứng viên là hợp hai bên (cờ `projectConflict`); mã "không mang
 *      công trình" hay chưa gán thì theo quy tắc;
 *   5. không có công trình: người nhận đã gán NCC hoặc cách viết trả NCC → trong phạm vi, chưa rõ công trình;
 *   6. còn lại → chưa xếp loại.
 *
 * Không có `party` (tệp không có người nhận, hay chưa gán gì) cho đúng kết quả của `inferProject`. Hàm thuần.
 */

import { ruleMatches, type DescriptionRule, type RuleSet } from "./description-rules";
import type { PayableParty } from "./reconcile-types";
import { classifyScope, normalizeDesc, UTILITY_LABEL } from "./scope-classify";

export const NOT_SUPPLIER_LABEL = "Người nhận không phải NCC";

/** Công trình của dòng lấy từ đâu: mã đối tượng đã gán, quy tắc diễn giải, hay cả hai. */
export type ProjectSource = "code" | "rule" | "both";

export type PartyScope =
  | { kind: "out_of_scope"; label: string; ruleId: number | null; scopeConflict: boolean }
  /** `candidates` rỗng = "Chưa rõ công trình". */
  | {
    kind: "in_scope"; candidates: number[]; related: number[]; ruleId: number | null; note: string | null;
    projectSource: ProjectSource | null; projectConflict: boolean;
  }
  | { kind: "unclassified" };

const sorted = (ids: Iterable<number>) => [...new Set(ids)].sort((a, b) => a - b);

function projectScope(rule: DescriptionRule | null, codeProject: number | null): PartyScope {
  const ruleMain = rule ? sorted(rule.projects.filter((p) => !p.related).map((p) => p.projectId)) : [];
  const ruleRelated = rule ? sorted(rule.projects.filter((p) => p.related).map((p) => p.projectId)) : [];
  const base = { kind: "in_scope" as const, ruleId: rule?.id ?? null, note: rule?.note ?? null };
  if (codeProject === null) return { ...base, candidates: ruleMain, related: ruleRelated, projectSource: "rule", projectConflict: false };
  if (!rule) return { ...base, candidates: [codeProject], related: [], projectSource: "code", projectConflict: false };
  if (ruleMain.includes(codeProject)) {
    // Mã đồng ý với quy tắc: khớp như quy tắc. Thu hẹp về công trình của mã sẽ đẩy các công trình chính kia xuống
    // "cùng họ" (chỉ ±3 ngày), làm dòng đã khớp ở đó thành "Chưa ghi nhận" — rồi bị ghi lần nữa.
    return { ...base, candidates: ruleMain, related: ruleRelated, projectSource: "both", projectConflict: false };
  }
  const candidates = sorted([codeProject, ...ruleMain]);
  return { ...base, candidates, related: ruleRelated.filter((id) => !candidates.includes(id)), projectSource: "both", projectConflict: true };
}

export function scopeOf(desc: string, ruleSet: RuleSet, party: PayableParty | undefined, liveProjectIds: ReadonlySet<number>): PartyScope {
  const normalized = normalizeDesc(desc);
  const first = ruleSet.rules.find((r) => ruleMatches(r, normalized)) ?? null;
  const supplierMapped = party?.supplierId != null;
  if (first?.outcome === "out_of_scope") {
    return { kind: "out_of_scope", label: first.label ?? "Ngoài phạm vi", ruleId: first.id, scopeConflict: supplierMapped };
  }
  if (party?.notSupplier) return { kind: "out_of_scope", label: NOT_SUPPLIER_LABEL, ruleId: null, scopeConflict: false };
  const scope = classifyScope(desc);
  if (scope === "utility" && !supplierMapped) return { kind: "out_of_scope", label: UTILITY_LABEL, ruleId: null, scopeConflict: false };
  // Gán trỏ tới dự án đã xóa mềm không còn là công trình (như quy tắc bỏ dự án đã xóa).
  const codeProject = party?.codeProjectId != null && liveProjectIds.has(party.codeProjectId) ? party.codeProjectId : null;
  if (first || codeProject !== null) return projectScope(first, codeProject);
  if (supplierMapped || scope === "supplier") {
    return { kind: "in_scope", candidates: [], related: [], ruleId: null, note: null, projectSource: null, projectConflict: false };
  }
  return { kind: "unclassified" };
}
