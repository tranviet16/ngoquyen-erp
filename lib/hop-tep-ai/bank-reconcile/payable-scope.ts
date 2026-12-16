/**
 * Phạm vi và công trình của một dòng chi TK 331 khi có thêm người nhận đã gán (`PayableParty`):
 *
 *   1. quy tắc ngoài phạm vi của chủ (nếu là quy tắc khớp đầu tiên) → ngoài phạm vi, kể cả khi người nhận đã gán NCC
 *      (cờ `scopeConflict`);
 *   2. người nhận "không phải NCC" → ngoài phạm vi, nhãn "Người nhận không phải NCC";
 *   3. điện nước theo cách viết → ngoài phạm vi, trừ khi người nhận đã gán NCC;
 *   4. công trình: CHỈ theo quy tắc diễn giải (nội dung chuyển khoản). Mã đối tượng không quyết định công trình: mã của
 *      một NCC trả cho nhiều công trình;
 *   5. không có công trình: người nhận đã gán NCC hoặc cách viết trả NCC → trong phạm vi, chưa rõ công trình;
 *   6. còn lại → chưa xếp loại.
 *
 * Không có `party` (tệp không có người nhận, hay chưa gán gì) cho đúng kết quả của `inferProject`. Hàm thuần.
 */

import { ruleMatches, type RuleSet } from "./description-rules";
import type { PayableParty } from "./reconcile-types";
import { classifyScope, normalizeDesc, UTILITY_LABEL } from "./scope-classify";

export const NOT_SUPPLIER_LABEL = "Người nhận không phải NCC";

export type PartyScope =
  | { kind: "out_of_scope"; label: string; ruleId: number | null; scopeConflict: boolean }
  /** `candidates` rỗng = "Chưa rõ công trình". */
  | { kind: "in_scope"; candidates: number[]; related: number[]; ruleId: number | null; note: string | null }
  | { kind: "unclassified" };

const sorted = (ids: Iterable<number>) => [...new Set(ids)].sort((a, b) => a - b);

export function scopeOf(desc: string, ruleSet: RuleSet, party: PayableParty | undefined): PartyScope {
  const normalized = normalizeDesc(desc);
  const first = ruleSet.rules.find((r) => ruleMatches(r, normalized)) ?? null;
  const supplierMapped = party?.supplierId != null;
  if (first?.outcome === "out_of_scope") {
    return { kind: "out_of_scope", label: first.label ?? "Ngoài phạm vi", ruleId: first.id, scopeConflict: supplierMapped };
  }
  if (party?.notSupplier) return { kind: "out_of_scope", label: NOT_SUPPLIER_LABEL, ruleId: null, scopeConflict: false };
  const scope = classifyScope(desc);
  if (scope === "utility" && !supplierMapped) return { kind: "out_of_scope", label: UTILITY_LABEL, ruleId: null, scopeConflict: false };
  if (first) {
    return {
      kind: "in_scope", ruleId: first.id, note: first.note,
      candidates: sorted(first.projects.filter((p) => !p.related).map((p) => p.projectId)),
      related: sorted(first.projects.filter((p) => p.related).map((p) => p.projectId)),
    };
  }
  if (supplierMapped || scope === "supplier") return { kind: "in_scope", candidates: [], related: [], ruleId: null, note: null };
  return { kind: "unclassified" };
}
