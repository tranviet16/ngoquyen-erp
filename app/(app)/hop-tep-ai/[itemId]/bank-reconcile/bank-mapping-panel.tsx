"use client";

/**
 * Khu "Gán người nhận và mã đối tượng" của trang đối chiếu (chỉ chủ, chỉ khi tệp có cột người nhận): một bảng theo cặp
 * mã đối tượng × người nhận (mã → công trình hoặc "Không mang công trình", người nhận → NCC hoặc "Không phải NCC"),
 * lưu nhiều gán một lần; rồi "Xem các gán đã lưu" để sửa / xóa.
 *
 * Gợi ý theo tên NCC và theo lớp mã chỉ được ĐIỀN SẴN kèm nhãn mức khớp, để chưa tick: gán chỉ có hiệu lực khi chủ
 * tick rồi bấm lưu. Không bao giờ gợi ý "Không phải NCC".
 */

import type { SearchableOption } from "@/components/ui/searchable-select";
import type { ProjectPick, SupplierPick } from "@/lib/hop-tep-ai/bank-reconcile/mapping-pair-view";
import type { SupplierSuggestion } from "@/lib/hop-tep-ai/bank-reconcile/name-similarity";
import type { CodeClass } from "@/lib/hop-tep-ai/bank-reconcile/object-code-classify";
import type { PairSummary } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import { BankMappingPairs, type SavedTarget } from "./bank-mapping-pairs";
import { BankMappingSaved, NO_PROJECT, NOT_SUPPLIER, type SavedCodeView, type SavedPayeeView } from "./bank-mapping-saved";

export function BankMappingPanel({
  itemId, pairs, payeeSuggestions, codeClasses, savedPayeeTargets, savedCodeTargets, savedPayees, savedCodes, suppliers, projects,
}: {
  itemId: number;
  /** Các cặp mã × người nhận của tệp. */
  pairs: PairSummary[];
  /** Gợi ý NCC theo khóa người nhận (chỉ người nhận chưa gán). */
  payeeSuggestions: Record<string, SupplierSuggestion>;
  /** Lớp mã theo mã (chỉ mã chưa gán). */
  codeClasses: Record<string, CodeClass>;
  /** Gán đã lưu của người nhận / mã có trong tệp, theo khóa người nhận / mã. */
  savedPayeeTargets: Record<string, SavedTarget<SupplierPick>>;
  savedCodeTargets: Record<string, SavedTarget<ProjectPick>>;
  /** Mọi gán còn sống (dùng chung mọi tệp), cho "Xem các gán đã lưu". */
  savedPayees: SavedPayeeView[];
  savedCodes: SavedCodeView[];
  /** NCC chưa xóa mềm: value = id. */
  suppliers: readonly SearchableOption[];
  /** Công trình chưa xóa mềm, mọi trạng thái: value = id. */
  projects: readonly SearchableOption[];
}) {
  const payeeOptions: SearchableOption[] = [{ value: NOT_SUPPLIER, label: "— Không phải NCC —" }, ...suppliers];
  const codeOptions: SearchableOption[] = [{ value: NO_PROJECT, label: "— Không mang công trình —" }, ...projects];
  return (
    <div className="space-y-4 text-sm">
      <p className="text-muted-foreground">
        Chỉ gán đã lưu có hiệu lực, và dùng chung cho mọi tệp sổ ngân hàng. UNC đã gán NCC được khớp ưu tiên với dòng sổ
        của chính NCC đó; mã đối tượng đã gán công trình đứng trước quy tắc diễn giải. Ô công trình gán cho cả MÃ, ô NCC
        gán cho cả NGƯỜI NHẬN: đổi ở một dòng thì mọi dòng cùng mã / cùng người nhận đổi theo. Gợi ý chỉ điền sẵn, chưa
        tick — kiểm rồi tick và lưu.
      </p>
      <BankMappingPairs
        itemId={itemId} pairs={pairs} payeeSuggestions={payeeSuggestions} codeClasses={codeClasses}
        savedPayees={savedPayeeTargets} savedCodes={savedCodeTargets} payeeOptions={payeeOptions} codeOptions={codeOptions}
      />
      <BankMappingSaved itemId={itemId} payees={savedPayees} codes={savedCodes} payeeOptions={payeeOptions} codeOptions={codeOptions} />
    </div>
  );
}
