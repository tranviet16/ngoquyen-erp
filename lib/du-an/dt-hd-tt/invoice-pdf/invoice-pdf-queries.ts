/**
 * Truy vấn của "Nhập hóa đơn từ PDF": kiểm công trình ở chế độ chỉ đọc, danh sách PDF, và dữ liệu DB cho các
 * phép kiểm (`ReviewFacts`). Hàm nhận `client` (prisma hoặc `tx`) để lúc ghi sổ đọc lại dưới khóa.
 * Quyền do nơi gọi kiểm. Không phải file "use server"; chỉ chạy ở server.
 */

import "server-only";
import { canAccessEntitlement } from "@/lib/acl/effective";
import { prisma } from "@/lib/prisma";
import { assertProjectActive } from "../entry-write-guards";
import { assertInvoiceCategories, assertNoLegacyInvoiceTransactions } from "../invoice-transaction-sync";
import type { ConfirmedKind } from "./draft-types";
import type { ReferencedInvoice } from "./extraction-schema";
import type { ReviewFacts } from "./invoice-db-checks";
import { canonicalInvoiceKey, canonicalInvoiceNo, type InvoiceKey } from "./invoice-key";
import { extractingState } from "./invoice-pdf-cli-queue";
import { todayInVietnam } from "./parse-vn-number";

type Db = Pick<typeof prisma, "project" | "projectTransaction" | "projectCategory" | "projectInvoicePdf" | "projectInvoiceLine" | "supplier" | "user" | "$queryRaw">;

/**
 * Công trình nhận được hóa đơn: còn hoạt động, không còn giao dịch HĐ cũ chưa được thay, có hạng mục VL / NC /
 * MTC. Chạy không khóa — trước khi tốn tiền gọi AI; lúc ghi sổ kiểm lại dưới khóa.
 */
export async function assertProjectReadyForInvoices(client: Db, projectId: number): Promise<void> {
  await assertProjectActive(client, projectId);
  await assertNoLegacyInvoiceTransactions(client, projectId);
  await assertInvoiceCategories(client, projectId);
}

/** Câu báo khi công trình chưa nhận được hóa đơn; `null` khi được. */
export async function projectReadinessMessage(projectId: number): Promise<string | null> {
  try {
    await assertProjectReadyForInvoices(prisma, projectId);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Công trình chưa nhận được hóa đơn";
  }
}

/** Người dùng là admin đang hoạt động (đọc DB, không tin phiên). */
export async function isActiveAdmin(client: Pick<Db, "user">, userId: string): Promise<boolean> {
  const user = await client.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } });
  return user?.role === "admin" && user.isActive;
}

/** Số dòng sổ còn hiệu lực cùng NCC, cùng số HĐ (so dạng chuẩn: chỉ chữ số, bỏ số 0 đầu), ngoài PDF này. */
async function countSameNumberLines(client: Db, supplierId: number, noKey: string, exceptPdfId: number): Promise<number> {
  const rows = await client.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM project_invoice_lines
    WHERE "deletedAt" IS NULL AND "supplierId" = ${supplierId}
      AND ("sourcePdfId" IS NULL OR "sourcePdfId" <> ${exceptPdfId})
      AND regexp_replace(regexp_replace("invoiceNo", '\\D', '', 'g'), '^0+', '') = ${noKey}`;
  return Number(rows[0]?.n ?? 0);
}

/** Hóa đơn gốc (của hóa đơn thay thế) còn trong sổ: PDF đã ghi cùng khóa, hoặc dòng sổ cùng NCC, cùng số. */
async function originalInBook(client: Db, sellerTaxCode: string, ref: ReferencedInvoice | null, supplierId: number | null, pdfId: number): Promise<boolean> {
  if (!ref) return false;
  const key = canonicalInvoiceKey({ sellerTaxCode, symbol: ref.symbol, invoiceNo: ref.number });
  if (key) {
    const committed = await client.projectInvoicePdf.findFirst({ where: { status: "committed", ...key, id: { not: pdfId } }, select: { id: true } });
    if (committed) return true;
  }
  const noKey = canonicalInvoiceNo(ref.number);
  return supplierId !== null && noKey !== null && (await countSameNumberLines(client, supplierId, noKey, pdfId)) > 0;
}

export interface FactsRequest {
  pdfId: number;
  projectId: number;
  userId: string;
  /** Khóa chuẩn của bản người duyệt (null khi chưa đủ — K4 chặn). */
  key: InvoiceKey | null;
  /** MST như in (cho hóa đơn gốc của hóa đơn thay thế). */
  sellerTaxCode: string;
  supplierId: number | null;
  confirmedKind: ConfirmedKind | null;
  referenced: ReferencedInvoice | null;
}

/** Dữ liệu DB cho K10–K15, K19 (xem `invoice-db-checks.ts`). */
export async function loadReviewFacts(client: Db, req: FactsRequest): Promise<ReviewFacts> {
  const [suppliers, isAdmin, duplicate, bookLines] = await Promise.all([
    client.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true, taxCode: true }, orderBy: { name: "asc" } }),
    isActiveAdmin(client, req.userId),
    req.key
      ? client.projectInvoicePdf.findFirst({ where: { status: "committed", ...req.key, id: { not: req.pdfId } }, select: { id: true, projectId: true } })
      : null,
    client.projectInvoiceLine.count({ where: { projectId: req.projectId, deletedAt: null } }),
  ]);
  const sameNumberLineCount =
    req.key && req.supplierId !== null ? await countSameNumberLines(client, req.supplierId, req.key.invoiceNoKey, req.pdfId) : 0;
  const sameNumberOtherSymbolCount = req.key
    ? await client.projectInvoicePdf.count({
        where: {
          status: "committed", sellerTaxCode: req.key.sellerTaxCode, invoiceNoKey: req.key.invoiceNoKey,
          invoiceSymbol: { not: req.key.invoiceSymbol }, id: { not: req.pdfId },
        },
      })
    : 0;
  const canReadDuplicate = duplicate
    ? await canAccessEntitlement(req.userId, "du-an", { minLevel: "read", scope: { kind: "project", projectId: duplicate.projectId } })
    : false;
  const committedDuplicate: ReviewFacts["committedDuplicate"] = !duplicate
    ? null
    : canReadDuplicate
      ? { canRead: true, pdfId: duplicate.id, projectId: duplicate.projectId }
      : { canRead: false };
  return {
    today: todayInVietnam(),
    suppliers,
    isAdmin,
    committedDuplicate,
    sameNumberLineCount,
    sameNumberOtherSymbolCount,
    replacedOriginalInBook:
      req.confirmedKind === "thay_the" ? await originalInBook(client, req.sellerTaxCode, req.referenced, req.supplierId, req.pdfId) : null,
    projectHasBookLines: bookLines > 0,
  };
}

export interface InvoicePdfListRow {
  id: number;
  filename: string;
  status: string;
  /** Đang đọc nhưng đã kẹt: không còn việc trong spool và quá 10 phút (bỏ / đọc lại được). */
  stale: boolean;
  /** Còn việc trong spool — đang chờ máy đọc. */
  waitingWorker: boolean;
  extractAttempts: number;
  extractError: string | null;
  createdAt: string;
  committedAt: string | null;
  invoiceNo: string | null;
  sellerName: string | null;
  grandTotalText: string | null;
}

/** Danh sách PDF của công trình, mới nhất trước. Chỉ lấy ba trường hiện ra từ kết quả AI, không cả JSON. */
export async function listInvoicePdfRows(projectId: number, now = new Date()): Promise<InvoicePdfListRow[]> {
  const rows = await prisma.$queryRaw<{
    id: number; filename: string; status: string; extractAttempts: number; extractError: string | null; extractStartedAt: Date | null;
    createdAt: Date; committedAt: Date | null; invoiceNo: string | null; sellerName: string | null; grandTotalText: string | null;
  }[]>`
    SELECT id, filename, status, "extractAttempts", "extractError", "extractStartedAt", "createdAt", "committedAt",
           extraction->>'number' AS "invoiceNo", extraction->>'sellerName' AS "sellerName", extraction->>'grandTotalText' AS "grandTotalText"
    FROM project_invoice_pdfs WHERE "projectId" = ${projectId} ORDER BY id DESC`;
  return Promise.all(rows.map(async (r) => {
    const state = r.status === "extracting" ? await extractingState(r.id, r.extractStartedAt, now) : null;
    return {
      id: r.id, filename: r.filename, status: r.status, extractAttempts: r.extractAttempts, extractError: r.extractError,
      stale: state === "stale", waitingWorker: state === "waiting_worker",
      createdAt: r.createdAt.toISOString(), committedAt: r.committedAt?.toISOString() ?? null,
      invoiceNo: r.invoiceNo, sellerName: r.sellerName, grandTotalText: r.grandTotalText,
    };
  }));
}

/** Số PDF đang chờ (chưa ghi, chưa bỏ) — cho link "Nhập từ PDF (n chờ duyệt)". */
export async function countPendingInvoicePdfs(projectId: number): Promise<number> {
  return prisma.projectInvoicePdf.count({ where: { projectId, status: { in: ["pending", "extracting", "extracted"] } } });
}
