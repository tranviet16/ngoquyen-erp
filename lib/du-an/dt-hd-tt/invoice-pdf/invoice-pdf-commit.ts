/**
 * Ghi một hóa đơn PDF đã duyệt vào Sổ hóa đơn, hoàn tác, và bỏ — đều trong transaction có khóa công trình
 * (`lockProjectDtHdTt`) và `SELECT … FOR UPDATE` dòng PDF. Không bước nào gọi AI: mọi thứ dựng lại từ
 * `extraction` đã lưu.
 *
 * Ghi sổ: mọi phép kiểm chạy TRƯỚC lần ghi đầu (audit ghi ngoài transaction, nên từ chối sau khi đã ghi sẽ để
 * lại audit mồ côi). Lần ghi đầu là cập nhật dòng PDF thành `committed` — vi phạm unique (đã ghi ở nơi khác)
 * xảy ra ở đây khi chưa có audit nào. Các dòng sổ dùng chung một mốc `now` cho `createdAt` / `updatedAt` /
 * `committedAt`, để hoàn tác nhận ra dòng đã bị sửa sau khi ghi. Lỗi sau lần ghi đầu → dòng audit bù
 * `commit_failed`.
 *
 * Không phải file "use server"; quyền do server action kiểm. Chỉ chạy ở server.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import { requireActiveAdmin } from "@/lib/admin/require-active-admin";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { assertActiveSupplier, assertProjectActive, withUniqueMessage } from "../entry-write-guards";
import { lineData } from "../invoice-line-data";
import { assertInvoiceCategories, assertNoLegacyInvoiceTransactions, syncDerivedTransactions } from "../invoice-transaction-sync";
import { lockProjectDtHdTt } from "../project-lock";
import type { CommitPayload } from "./commit-payload-schema";
import { diffAgainstExtraction, draftFromExtraction } from "./draft-from-extraction";
import { toLedgerLineInputs } from "./draft-to-ledger-lines";
import { invoiceExtractionSchema, type InvoiceExtraction } from "./extraction-schema";
import { canonicalInvoiceKey, canonicalTaxCode, taxCodeDigits } from "./invoice-key";
import { runChecks, unresolvedIssues, type CheckIssue } from "./invoice-pdf-checks";
import { loadReviewFacts } from "./invoice-pdf-queries";

const TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;
const COMMIT_AUDIT_SELECT = {
  id: true, status: true, supplierId: true, sellerTaxCode: true, invoiceSymbol: true, invoiceNoKey: true, confirmedKind: true,
  taxCodeAttachedSupplierId: true, committedAt: true, committedById: true,
} as const;
const DUPLICATE_MESSAGE = "Hóa đơn này (cùng MST, ký hiệu, số) vừa được ghi ở nơi khác — tải lại trang";

export const PDF_STATUS_MESSAGE: Record<string, string> = {
  pending: "PDF chưa đọc xong — bấm Đọc trước",
  extracting: "PDF đang được đọc — chờ đọc xong",
  committed: "Hóa đơn này đã được ghi vào sổ",
  discarded: "PDF này đã bị bỏ",
};

/** Bị từ chối bởi phép kiểm đọc lại dưới khóa (chưa ghi gì). */
class CheckRejection extends Error {
  constructor(readonly issues: CheckIssue[]) {
    super("Hóa đơn chưa qua các phép kiểm");
  }
}

async function lockPdfRow(tx: Pick<typeof prisma, "$queryRaw">, pdfId: number, projectId: number) {
  const rows = await tx.$queryRaw<{ id: number; status: string; projectId: number; committedAt: Date | null; extractStartedAt: Date | null }[]>`
    SELECT id, status, "projectId", "committedAt", "extractStartedAt" FROM project_invoice_pdfs WHERE id = ${pdfId} FOR UPDATE`;
  const row = rows[0];
  if (!row || row.projectId !== projectId) throw new Error("PDF hóa đơn không còn trong công trình này — tải lại trang.");
  return row;
}

export interface CommitRequest {
  pdfId: number;
  projectId: number;
  userId: string;
  payload: CommitPayload;
}

export type CommitOutcome = { committed: true; lineIds: number[] } | { committed: false; issues: CheckIssue[] };

type FactsClient = Parameters<typeof loadReviewFacts>[0];

/** Kiểm toàn bộ (thuần + DB) với dữ liệu đọc từ `client`; trả các mục kiểm và dữ liệu cần để ghi. */
async function evaluate(client: FactsClient, req: CommitRequest, extraction: InvoiceExtraction) {
  const { payload } = req;
  const build = draftFromExtraction(extraction);
  const draft = payload.draft;
  const key = canonicalInvoiceKey({ sellerTaxCode: draft.sellerTaxCode, symbol: draft.symbol, invoiceNo: draft.invoiceNo });
  const facts = await loadReviewFacts(client, {
    pdfId: req.pdfId, projectId: req.projectId, userId: req.userId, key, sellerTaxCode: draft.sellerTaxCode,
    supplierId: payload.supplierId, confirmedKind: payload.confirmedKind, referenced: extraction.referencedInvoice,
  });
  const issues = runChecks({ extraction, build, draft, choice: payload, facts });
  const lines = toLedgerLineInputs(draft, {
    projectId: req.projectId, supplierId: payload.supplierId, confirmedKind: payload.confirmedKind, referenced: extraction.referencedInvoice,
  });
  // `invoiceLineSchema` chỉ chạy ở server: lỗi của một dòng thành mục chặn K5.
  const rows = lines.flatMap((line, i) => {
    try {
      return [lineData(line)];
    } catch (err) {
      const msg = err instanceof Error && "issues" in err ? (err as { issues: { message: string }[] }).issues.map((x) => x.message).join("; ") : "dữ liệu không hợp lệ";
      issues.push({ code: "K5", level: "block", message: `Dòng ${i + 1}: ${msg}` });
      return [];
    }
  });
  return { issues, key, rows, overrides: diffAgainstExtraction(draft, build.draft) };
}

/** Ghi hóa đơn đã duyệt. Từ chối (chưa ghi gì) → `{ committed: false, issues }`. */
export async function commitReviewedInvoice(req: CommitRequest): Promise<CommitOutcome> {
  const row = await prisma.projectInvoicePdf.findUnique({ where: { id: req.pdfId }, select: { status: true, extraction: true } });
  if (!row) throw new Error("PDF hóa đơn không còn trong công trình này — tải lại trang.");
  if (row.status !== "extracted") throw new Error(PDF_STATUS_MESSAGE[row.status] ?? "PDF chưa sẵn sàng để ghi");
  const extraction = invoiceExtractionSchema.parse(row.extraction);

  const pre = await evaluate(prisma, req, extraction);
  if (unresolvedIssues(pre.issues, req.payload.acks).length > 0) return { committed: false, issues: pre.issues };
  if (req.payload.attachTaxCode) await requireActiveAdmin();

  let firstWriteDone = false;
  try {
    const lineIds = await prisma.$transaction(async (tx) => {
      await lockProjectDtHdTt(tx, [req.projectId]);
      const locked = await lockPdfRow(tx, req.pdfId, req.projectId);
      if (locked.status !== "extracted") throw new Error(PDF_STATUS_MESSAGE[locked.status] ?? "PDF chưa sẵn sàng để ghi");
      await assertProjectActive(tx, req.projectId);
      await assertNoLegacyInvoiceTransactions(tx, req.projectId);
      await assertInvoiceCategories(tx, req.projectId);
      await assertActiveSupplier(tx, req.payload.supplierId);
      // NO KEY UPDATE: chặn sửa / xóa NCC xen giữa, nhưng không chặn dòng sổ nơi khác đang trỏ khóa ngoại tới NCC.
      await tx.$queryRaw`SELECT id FROM suppliers WHERE id = ${req.payload.supplierId} FOR NO KEY UPDATE`;
      const mst = canonicalTaxCode(req.payload.draft.sellerTaxCode);
      if (req.payload.attachTaxCode && mst) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`supplier-mst:${mst}`}))`;

      // Kiểm lại với dữ liệu đọc dưới khóa và các mã xác nhận đã gửi.
      const checked = await evaluate(tx, req, extraction);
      if (unresolvedIssues(checked.issues, req.payload.acks).length > 0 || !checked.key) throw new CheckRejection(checked.issues);

      // ── Chỉ từ đây mới ghi ──
      const now = new Date();
      await withUniqueMessage(
        () => tx.projectInvoicePdf.update({
          where: { id: req.pdfId },
          data: {
            status: "committed", supplierId: req.payload.supplierId, ...checked.key!, confirmedKind: req.payload.confirmedKind,
            reviewOverrides: checked.overrides as unknown as Prisma.InputJsonValue,
            taxCodeAttachedSupplierId: req.payload.attachTaxCode ? req.payload.supplierId : null,
            committedAt: now, committedById: req.userId,
          },
          // Dòng audit "update" ghi phần này (không kèm kết quả AI dài).
          select: COMMIT_AUDIT_SELECT,
        }),
        DUPLICATE_MESSAGE,
      );
      firstWriteDone = true;
      if (req.payload.attachTaxCode) {
        // Lưu MST đúng số chữ số như in (12 chữ số CCCD không bị đệm thành 13); khớp NCC luôn so qua normalizeMst.
        // Không `select`: dòng audit "update" của NCC ghi rõ MST vừa gắn.
        await tx.supplier.update({ where: { id: req.payload.supplierId }, data: { taxCode: taxCodeDigits(req.payload.draft.sellerTaxCode) } });
      }
      const ids: number[] = [];
      for (const r of checked.rows) {
        // Không `select`: dòng audit "create" giữ đủ cột như nhập tay.
        const created = await tx.projectInvoiceLine.create({
          data: { projectId: req.projectId, supplierId: req.payload.supplierId, ...r.fields, sourcePdfId: req.pdfId, createdAt: now, updatedAt: now },
        });
        ids.push(created.id);
      }
      await syncDerivedTransactions(tx, req.projectId, ids);
      return ids;
    }, TX_OPTIONS);
    return { committed: true, lineIds };
  } catch (err) {
    if (err instanceof CheckRejection) return { committed: false, issues: err.issues };
    if (firstWriteDone) {
      const reason = err instanceof Error ? err.message.slice(0, 300) : "lỗi không rõ";
      await writeAuditLog({ tableName: "ProjectInvoicePdf", recordId: String(req.pdfId), action: "commit_failed", userId: req.userId, after: { reason } })
        .catch((e) => console.error("[du-an/hoa-don-pdf] ghi audit bù commit_failed thất bại", e));
    }
    throw err;
  }
}

/** Hoàn tác ngay sau khi ghi: xóa mềm các dòng vừa ghi, trả PDF về `extracted`. MST đã gắn vào NCC được giữ. */
export async function undoCommittedInvoice(pdfId: number, projectId: number): Promise<{ removed: number }> {
  return prisma.$transaction(async (tx) => {
    await lockProjectDtHdTt(tx, [projectId]);
    const locked = await lockPdfRow(tx, pdfId, projectId);
    if (locked.status !== "committed" || !locked.committedAt) throw new Error("Hóa đơn này chưa được ghi vào sổ — không có gì để hoàn tác");
    const lines = await tx.projectInvoiceLine.findMany({ where: { sourcePdfId: pdfId, deletedAt: null }, select: { id: true, updatedAt: true } });
    if (lines.some((l) => l.updatedAt > locked.committedAt!)) {
      throw new Error("Có dòng đã sửa sau khi ghi — sửa tiếp trên sổ hoặc xóa tay từng dòng");
    }
    const now = new Date();
    // Không `select`: dòng audit "update" giữ đủ cột của dòng bị xóa mềm, như xóa tay.
    for (const l of lines) await tx.projectInvoiceLine.update({ where: { id: l.id }, data: { deletedAt: now } });
    await syncDerivedTransactions(tx, projectId, lines.map((l) => l.id));
    // Xóa các trường của lần ghi (lần ghi lại tính lại từ đầu); lịch sử nằm ở audit.
    await tx.projectInvoicePdf.update({
      where: { id: pdfId },
      data: {
        status: "extracted", committedAt: null, committedById: null, sellerTaxCode: null, invoiceSymbol: null, invoiceNoKey: null,
        confirmedKind: null, reviewOverrides: Prisma.DbNull, taxCodeAttachedSupplierId: null,
      },
      select: COMMIT_AUDIT_SELECT,
    });
    return { removed: lines.length };
  }, TX_OPTIONS);
}

/**
 * Bỏ PDF chưa ghi. Tệp được giữ lại. Dòng `extracting` chỉ bỏ được khi nơi gọi đã giải phóng đúng lần giành
 * quyền đó (`releaseExtractingForDiscard`: kẹt, hoặc đã rút việc khỏi hàng đợi máy đọc) và truyền mốc của nó;
 * mốc khác dưới khóa (đã có lần đọc mới) → từ chối.
 */
export async function discardPdf(pdfId: number, projectId: number, releasedClaimAt: Date | null = null): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockProjectDtHdTt(tx, [projectId]);
    const locked = await lockPdfRow(tx, pdfId, projectId);
    const now = new Date();
    const releasedExtracting = locked.status === "extracting" && releasedClaimAt !== null && locked.extractStartedAt?.getTime() === releasedClaimAt.getTime();
    if (!(locked.status === "pending" || locked.status === "extracted" || releasedExtracting)) {
      throw new Error(locked.status === "extracting" ? "PDF vừa đổi trạng thái — tải lại danh sách" : PDF_STATUS_MESSAGE[locked.status]);
    }
    await tx.projectInvoicePdf.update({ where: { id: pdfId }, data: { status: "discarded", discardedAt: now }, select: { ...COMMIT_AUDIT_SELECT, discardedAt: true } });
  }, TX_OPTIONS);
}
