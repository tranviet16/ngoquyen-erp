/**
 * Bàn giao một hóa đơn từ Hộp tệp AI sang luồng duyệt của PR #46 ("Nhập từ PDF" của Sổ hóa đơn):
 *
 *   1. ngoài khung: dựng `File` từ tệp đã lưu (`stored-file.ts`; PDF ≤ 10 MB, ≤ 10 trang) và gọi `saveInvoicePdf`
 *      (không đổi) vào dự án chủ đã xác nhận. Hàm đó chống trùng theo nội dung trong công trình, nên gọi lại /
 *      gọi song song đều trỏ về cùng một dòng PDF;
 *   2. `withInboxHandoff` (`proposed` → `handed_off`, `handoff = {invoicePdfId}`), kiểm PDF còn thuộc dự án;
 *   3. sau khung: xếp việc đọc cho máy đọc CHỈ khi PDF còn `pending` (PDF trùng đã đọc / đang đọc thì không).
 *
 * Xếp việc đọc hỏng không hủy bàn giao: chủ bấm "Đọc" ở trang Nhập từ PDF. Không phải file "use server".
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { withUserContext } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { countPdfPages } from "@/lib/ai-spool/pdf-pages";
import { invoiceReadMode } from "@/lib/du-an/dt-hd-tt/invoice-pdf/ai-config";
import { MAX_CLI_PDF_PAGES, queueInvoiceRead } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-cli-queue";
import { assertProjectReadyForInvoices } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-queries";
import { MAX_PDF_BYTES, saveInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-store";
import { ITEM_GONE, withInboxHandoff } from "./handoff-tx";
import { storedFileAsFile } from "./stored-file";

export interface InvoiceHandoffResult {
  invoicePdfId: number;
  projectId: number;
  /** Đã xếp việc đọc cho máy đọc. */
  queued: boolean;
  /** Ghi chú cho chủ (PDF đã có, chưa xếp được việc đọc…). */
  message: string | null;
}

/**
 * Bỏ PDF do lần bàn giao không thành vừa tạo — chỉ khi chưa ai dùng tới: còn `pending`, chưa đọc lượt nào, và
 * không dòng hộp tệp nào trỏ tới (lần xác nhận song song khác có thể đã nối vào chính PDF này qua chống trùng).
 * Một câu lệnh compare-and-set; ghi audit `discard`. Lỗi chỉ ghi log.
 */
async function discardOrphanInvoicePdf(pdfId: number, ownerId: string): Promise<void> {
  try {
    const n = await prisma.$executeRaw`
      UPDATE project_invoice_pdfs SET status = 'discarded', "discardedAt" = now(), "updatedAt" = now()
      WHERE id = ${pdfId} AND status = 'pending' AND "extractAttempts" = 0
        AND NOT EXISTS (SELECT 1 FROM ai_inbox_files WHERE (handoff->>'invoicePdfId')::int = ${pdfId})`;
    if (n === 1) {
      await writeAuditLog({ tableName: "ProjectInvoicePdf", recordId: String(pdfId), action: "discard", userId: ownerId, after: { reason: "inbox_handoff_failed" } });
    }
  } catch (err) {
    console.error("[hop-tep-ai] bỏ PDF mồ côi thất bại", err instanceof Error ? err.message : err);
  }
}

export async function handOffInvoice(args: {
  itemId: number; ownerId: string; projectId: number; confirmed: Prisma.InputJsonValue;
}): Promise<InvoiceHandoffResult> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: args.itemId },
    select: { status: true, handoff: true, uploaderId: true, storedPath: true, filename: true, mimeType: true, sizeBytes: true },
  });
  if (!item || item.status !== "proposed" || item.handoff !== null) throw new Error(ITEM_GONE);
  if (item.mimeType !== "application/pdf") throw new Error("Chỉ chuyển được hóa đơn dạng PDF sang Sổ hóa đơn");
  const file = await storedFileAsFile(item, { maxBytes: MAX_PDF_BYTES, tooLargeMessage: "PDF lớn hơn 10 MB — Sổ hóa đơn không nhận, nhập tay" });
  if ((await countPdfPages(Buffer.from(await file.arrayBuffer()))) > MAX_CLI_PDF_PAGES) {
    throw new Error(`PDF quá ${MAX_CLI_PDF_PAGES} trang — tách hóa đơn hoặc nhập tay`);
  }

  // Người tải PDF giữ nguyên là nhân viên đã gửi tệp; audit ghi người thực hiện là chủ.
  const saved = await withUserContext(args.ownerId, () => saveInvoicePdf({
    projectId: args.projectId, uploaderId: item.uploaderId, file,
    beforeWrite: () => assertProjectReadyForInvoices(prisma, args.projectId),
  }));

  try {
    await withInboxHandoff(
      { itemId: args.itemId, ownerId: args.ownerId, expect: ["proposed"], kind: "invoice_pdf", confirmed: args.confirmed },
      async (tx) => {
        const pdf = await tx.projectInvoicePdf.findUnique({ where: { id: saved.id }, select: { projectId: true, status: true } });
        if (!pdf || pdf.projectId !== args.projectId || pdf.status === "discarded") throw new Error("PDF hóa đơn vừa bị bỏ ở Sổ hóa đơn — thử lại");
        return { invoicePdfId: saved.id, projectId: args.projectId, duplicate: saved.duplicate };
      },
    );
  } catch (err) {
    // PDF vừa tạo cho lần bàn giao không thành thì không được nằm lại ở Sổ hóa đơn như một PDF mồ côi.
    if (!saved.duplicate) await discardOrphanInvoicePdf(saved.id, args.ownerId);
    throw err;
  }

  const base = { invoicePdfId: saved.id, projectId: args.projectId };
  const pdf = await prisma.projectInvoicePdf.findUnique({ where: { id: saved.id }, select: { id: true, status: true, storedPath: true, extractAttempts: true } });
  if (!pdf || pdf.status !== "pending") {
    return { ...base, queued: false, message: "PDF này đã có ở Sổ hóa đơn (đã đọc hoặc đang đọc) — không đọc lại" };
  }
  if (invoiceReadMode().mode !== "cli") {
    return { ...base, queued: false, message: "Đã chuyển sang Sổ hóa đơn — bấm Đọc ở trang Nhập từ PDF" };
  }
  try {
    await queueInvoiceRead(pdf, args.ownerId);
    return { ...base, queued: true, message: null };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "lỗi không rõ";
    return { ...base, queued: false, message: `Đã chuyển sang Sổ hóa đơn, nhưng chưa xếp được việc đọc: ${reason}` };
  }
}
