/**
 * Mô hình trang duyệt một PDF hóa đơn: bản nháp dựng lại từ `extraction` đã lưu (không gọi AI), khớp NCC theo
 * MST tính lại mỗi lần mở trang (MST admin vừa thêm được nhận ngay), dữ liệu DB cho các phép kiểm, và kết quả
 * kiểm công trình ở chế độ chỉ đọc. Quyền do nơi gọi kiểm. Chỉ chạy ở server.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { isInvoiceAiConfigured } from "./ai-config";
import { draftFromExtraction, type DraftBuild } from "./draft-from-extraction";
import { invoiceExtractionSchema, type InvoiceExtraction } from "./extraction-schema";
import type { ReviewFacts } from "./invoice-db-checks";
import { canonicalInvoiceKey } from "./invoice-key";
import { loadReviewFacts, projectReadinessMessage } from "./invoice-pdf-queries";
import { staleBefore } from "./invoice-pdf-store";
import { matchSupplierByMst, type SupplierMatch } from "./supplier-match";

export interface InvoicePdfReviewModel {
  pdf: {
    id: number;
    projectId: number;
    filename: string;
    status: string;
    stale: boolean;
    extractAttempts: number;
    extractError: string | null;
    committedAt: string | null;
    aiModel: string | null;
    committedSupplierId: number | null;
    /** NCC được gắn MST ở lần ghi gần nhất (để hộp hoàn tác nhắc admin gỡ nếu gắn nhầm). */
    attachedSupplierName: string | null;
    liveLineCount: number;
  };
  extraction: InvoiceExtraction | null;
  build: DraftBuild | null;
  facts: ReviewFacts | null;
  match: SupplierMatch | null;
  readiness: string | null;
  aiConfigured: boolean;
}

export async function buildReviewModel(pdfId: number, userId: string): Promise<InvoicePdfReviewModel | null> {
  const row = await prisma.projectInvoicePdf.findUnique({
    where: { id: pdfId },
    select: {
      id: true, projectId: true, filename: true, status: true, extractStartedAt: true, extractAttempts: true, extractError: true,
      committedAt: true, aiModel: true, extraction: true, supplierId: true, taxCodeAttachedSupplierId: true,
    },
  });
  if (!row) return null;
  const parsed = row.extraction === null ? null : invoiceExtractionSchema.safeParse(row.extraction);
  const extraction = parsed?.success ? parsed.data : null;
  const build = extraction ? draftFromExtraction(extraction) : null;
  const [attached, liveLineCount, readiness] = await Promise.all([
    row.taxCodeAttachedSupplierId === null ? null : prisma.supplier.findUnique({ where: { id: row.taxCodeAttachedSupplierId }, select: { name: true } }),
    prisma.projectInvoiceLine.count({ where: { sourcePdfId: row.id, deletedAt: null } }),
    projectReadinessMessage(row.projectId),
  ]);

  let facts: ReviewFacts | null = null;
  let match: SupplierMatch | null = null;
  if (build && extraction) {
    const draft = build.draft;
    const key = canonicalInvoiceKey({ sellerTaxCode: draft.sellerTaxCode, symbol: draft.symbol, invoiceNo: draft.invoiceNo });
    const suppliers = await prisma.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxCode: true } });
    match = matchSupplierByMst(draft.sellerTaxCode, suppliers);
    facts = await loadReviewFacts(prisma, {
      pdfId: row.id, projectId: row.projectId, userId, key, sellerTaxCode: draft.sellerTaxCode,
      supplierId: match.kind === "exact" ? match.supplierId : null, confirmedKind: build.suggestedKind, referenced: extraction.referencedInvoice,
    });
  }

  return {
    pdf: {
      id: row.id, projectId: row.projectId, filename: row.filename, status: row.status,
      stale: row.status === "extracting" && (row.extractStartedAt?.getTime() ?? 0) < staleBefore(new Date()).getTime(),
      extractAttempts: row.extractAttempts, extractError: row.extractError, committedAt: row.committedAt?.toISOString() ?? null,
      aiModel: row.aiModel, committedSupplierId: row.status === "committed" ? row.supplierId : null,
      attachedSupplierName: attached?.name ?? null, liveLineCount,
    },
    extraction, build, facts, match, readiness, aiConfigured: isInvoiceAiConfigured(),
  };
}
