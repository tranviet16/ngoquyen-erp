"use client";

/**
 * Trạng thái trang duyệt: bản nháp đang sửa (chỉ nằm trong trình duyệt), lựa chọn của người duyệt, mã xác nhận
 * đã tick, và các phép kiểm thuần chạy lại mỗi lần sửa. Kết quả kiểm server trả về (khi ghi bị từ chối) thay
 * cho kết quả ở client đến lần sửa kế tiếp — server là nguồn đúng.
 */

import { useMemo, useState } from "react";
import type { DraftBuild } from "@/lib/du-an/dt-hd-tt/invoice-pdf/draft-from-extraction";
import type { ConfirmedKind, DraftLine, DraftVatRow, InvoiceDraft } from "@/lib/du-an/dt-hd-tt/invoice-pdf/draft-types";
import type { InvoiceExtraction } from "@/lib/du-an/dt-hd-tt/invoice-pdf/extraction-schema";
import { runChecks, unresolvedIssues, type CheckIssue, type ReviewFacts } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-checks";
import { matchSupplierByMst, type SupplierMatch } from "@/lib/du-an/dt-hd-tt/invoice-pdf/supplier-match";

export interface ReviewInputs {
  extraction: InvoiceExtraction;
  build: DraftBuild;
  facts: ReviewFacts;
  match: SupplierMatch;
}

export function useInvoiceReview({ extraction, build, facts, match: aiMatch }: ReviewInputs) {
  const [draft, setDraftState] = useState<InvoiceDraft>(() => structuredClone(build.draft));
  const [supplierId, setSupplierIdState] = useState<number | null>(aiMatch.kind === "exact" ? aiMatch.supplierId : null);
  const [confirmedKind, setKindState] = useState<ConfirmedKind | null>(build.suggestedKind);
  const [retypedGrandTotal, setRetypedState] = useState<number | null>(null);
  const [reviewedConfirmed, setReviewedState] = useState(false);
  const [attachTaxCode, setAttachState] = useState(false);
  const [acks, setAcks] = useState<string[]>([]);
  const [serverIssues, setServerIssues] = useState<CheckIssue[] | null>(null);
  const [dirty, setDirty] = useState(false);

  /** Mọi lần sửa: bỏ kết quả kiểm cũ của server, đánh dấu có thay đổi chưa ghi. */
  const touched = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setServerIssues(null);
    setDirty(true);
  };

  const clientIssues = useMemo(
    () => runChecks({ extraction, build, draft, facts, choice: { supplierId, confirmedKind, retypedGrandTotal, reviewedConfirmed, attachTaxCode } }),
    [extraction, build, draft, facts, supplierId, confirmedKind, retypedGrandTotal, reviewedConfirmed, attachTaxCode],
  );
  const issues = serverIssues ?? clientIssues;
  const unresolved = unresolvedIssues(issues, acks);

  const setDraft = touched<InvoiceDraft>(setDraftState);
  /** Khớp NCC theo MST đang sửa — tính lại khi người duyệt sửa MST đọc sai. */
  const match = useMemo(() => matchSupplierByMst(draft.sellerTaxCode, facts.suppliers), [draft.sellerTaxCode, facts.suppliers]);
  const updateHeader = (patch: Partial<InvoiceDraft>) => {
    setDraft({ ...draft, ...patch });
    if (patch.sellerTaxCode !== undefined) {
      const next = matchSupplierByMst(patch.sellerTaxCode, facts.suppliers);
      if (next.kind === "exact") setSupplierIdState(next.supplierId);
    }
  };
  const updateLine = (index: number, patch: Partial<DraftLine>) => setDraft({ ...draft, lines: draft.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) });
  const removeLine = (index: number) => setDraft({ ...draft, lines: draft.lines.filter((_, i) => i !== index) });
  const addLine = () =>
    setDraft({
      ...draft,
      lines: [...draft.lines, { srcIndex: null, itemName: "", unit: "", qty: null, unitPrice: null, amount: null, vatRate: draft.lines[0]?.vatRate ?? null, vatAmount: null, lineKind: "hang_hoa" }],
    });
  const updateVatRow = (index: number, patch: Partial<DraftVatRow>) =>
    setDraft({ ...draft, vatBreakdown: draft.vatBreakdown.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  const removeVatRow = (index: number) => setDraft({ ...draft, vatBreakdown: draft.vatBreakdown.filter((_, i) => i !== index) });
  const toggleAck = (code: string, on: boolean) => setAcks((a) => (on ? [...new Set([...a, code])] : a.filter((x) => x !== code)));

  return {
    draft, match, supplierId, confirmedKind, retypedGrandTotal, reviewedConfirmed, attachTaxCode, acks, issues, unresolved, dirty,
    updateHeader, updateLine, removeLine, addLine, updateVatRow, removeVatRow, toggleAck, setServerIssues, setDirty,
    setSupplierId: touched<number | null>(setSupplierIdState),
    setConfirmedKind: touched<ConfirmedKind | null>(setKindState),
    setRetypedGrandTotal: touched<number | null>(setRetypedState),
    setReviewedConfirmed: touched<boolean>(setReviewedState),
    setAttachTaxCode: touched<boolean>(setAttachState),
    payload: () => ({ supplierId, confirmedKind, draft, retypedGrandTotal, reviewedConfirmed, attachTaxCode, acks }),
  };
}

export type InvoiceReviewState = ReturnType<typeof useInvoiceReview>;
