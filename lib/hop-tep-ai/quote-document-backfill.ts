/**
 * Bù chứng từ báo giá (`supplier_quote_documents` + `supplier_quote_lines`) cho báo giá NCC đã ghi từ Hộp tệp AI
 * trước khi có hai bảng này. Mỗi tệp `price_quotes` đã bàn giao mà chưa có chứng từ:
 *   1. lựa chọn đã xác nhận phải có NCC và công trình; bàn giao phải có `supplierId` khớp NCC đó và `quoteIds`;
 *   2. dựng lại các dòng của kết quả đọc bằng đúng bộ đọc của trang duyệt (`buildPriceQuoteDraft`);
 *   3. mỗi id trong `quoteIds`: dòng giá phải còn (chưa xóa), cùng NCC; ngày chứng từ = `effectiveFrom` của các dòng
 *      giá (khác nhau thì từ chối) — nên chạy trước hay sau khi đổi ngày báo giá đều đúng;
 *   4. dòng của kết quả đọc: theo `lineIndexes` của bàn giao nếu có (bàn giao mới), không thì ghép tên in trong ghi
 *      chú "Hộp tệp AI #<id>: <tên in> — giá in …" với đúng một dòng (`matchQuoteNotesToLines`).
 * Có lỗi ở bất kỳ bước nào thì từ chối cả tệp (in lý do, không ghi gì). Ghi: chứng từ, các dòng và audit `create` của
 * từng bản ghi trong cùng một transaction. Chạy lại không ghi thêm (tệp đã có chứng từ bị bỏ qua; chỉ mục duy nhất
 * `inboxFileId` chặn ghi đôi khi chạy song song).
 *
 * Nhận client Prisma KHÔNG có extension audit (script chạy ngoài Next, chỉ cần `DATABASE_URL`), nên tự ghi audit.
 * Không "server-only" để script tsx nạp được. Chạy bằng scripts/backfill-supplier-quote-documents.ts.
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { priceQuoteExtractSchema } from "./extract/price-quote-extract-schema";
import { buildPriceQuoteDraft, type QuoteDraftLine } from "./price-quote-draft";
import {
  matchQuoteNotesToLines, priceQuoteProjectOf, priceQuoteSupplierOf, quoteDocumentLine, type QuoteDocumentLineData,
} from "./quote-document-lines";

/** Ghi chú của chứng từ bù, để phân biệt với chứng từ ghi lúc duyệt báo giá. */
export const BACKFILL_DOCUMENT_NOTE = "Bù chứng từ cho báo giá ghi trước khi lưu số lượng đặt";

const id = z.number().int().positive();
/** Hình bàn giao báo giá đã ghi (`ai_inbox_files.handoff` khi `handoffKind` = "price_quotes"). */
export const handoffSchema = z.object({
  kind: z.literal("price_quotes"),
  supplierId: id,
  quoteIds: z.array(id).min(1),
  /** Chỉ có ở bàn giao ghi sau khi có chứng từ báo giá. */
  lineIndexes: z.array(z.number().int().nonnegative()).optional(),
});

export type BackfillRowReport =
  | { inboxFileId: number; status: "refused"; reason: string }
  | {
      inboxFileId: number;
      status: "would_create" | "created";
      supplierId: number;
      projectId: number;
      quoteDate: string;
      quoteNumber: string | null;
      lines: number;
      /** Số dòng đọc được số lượng / không đọc được (null). */
      quantities: number;
      nulls: number;
      documentId: number | null;
    };

interface Plan {
  supplierId: number;
  projectId: number;
  quoteDate: Date;
  quoteNumber: string | null;
  lines: QuoteDocumentLineData[];
}

class Refused extends Error {}

function refuse(reason: string): never {
  throw new Refused(reason);
}

type BackfillDb = Pick<PrismaClient, "aiInboxFile" | "supplierPriceQuote" | "project" | "$transaction">;

/** Dòng của kết quả đọc cho từng dòng giá: theo `lineIndexes` đã lưu, không thì ghép tên in trong ghi chú. */
function lineIndexesOf(
  inboxFileId: number,
  handoff: z.infer<typeof handoffSchema>,
  quotes: readonly { id: number; note: string | null }[],
  printed: readonly QuoteDraftLine[],
): number[] {
  if (handoff.lineIndexes) {
    const idx = handoff.lineIndexes;
    if (idx.length !== handoff.quoteIds.length) refuse("lineIndexes và quoteIds của bàn giao khác số phần tử");
    if (idx.some((i) => i >= printed.length)) refuse("lineIndexes trỏ ra ngoài kết quả đọc");
    if (new Set(idx).size !== idx.length) refuse("lineIndexes có dòng lặp");
    return idx;
  }
  const match = matchQuoteNotesToLines(inboxFileId, quotes, printed);
  return match.ok ? match.lineIndexes : refuse(match.reason);
}

async function planRow(db: BackfillDb, row: { id: number; confirmed: Prisma.JsonValue; extraction: Prisma.JsonValue; handoff: Prisma.JsonValue }): Promise<Plan> {
  const supplierId = priceQuoteSupplierOf(row.confirmed) ?? refuse("lựa chọn đã xác nhận không có NCC");
  const projectId = priceQuoteProjectOf(row.confirmed) ?? refuse("lựa chọn đã xác nhận không có công trình");
  const handoff = handoffSchema.safeParse(row.handoff);
  if (!handoff.success) refuse("bàn giao không đúng dạng (thiếu supplierId / quoteIds)");
  const h = handoff.data;
  if (h.supplierId !== supplierId) refuse(`NCC của bàn giao (#${h.supplierId}) khác NCC đã xác nhận (#${supplierId})`);
  if (new Set(h.quoteIds).size !== h.quoteIds.length) refuse("quoteIds của bàn giao có id lặp");
  const extracted = priceQuoteExtractSchema.safeParse(row.extraction);
  if (!extracted.success) refuse("kết quả đọc không đúng dạng báo giá");
  const x = extracted.data;
  const printed = buildPriceQuoteDraft(x, []).lines;

  const project = await db.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) refuse(`công trình #${projectId} không tồn tại`);
  const rows = await db.supplierPriceQuote.findMany({ where: { id: { in: h.quoteIds } } });
  const byId = new Map(rows.map((q) => [q.id, q]));
  const quotes = h.quoteIds.map((qid) => {
    const q = byId.get(qid) ?? refuse(`báo giá #${qid} không còn`);
    if (q.deletedAt) refuse(`báo giá #${qid} đã bị xóa`);
    if (q.supplierId !== supplierId) refuse(`báo giá #${qid} thuộc NCC #${q.supplierId}, khác NCC đã xác nhận (#${supplierId})`);
    return q;
  });
  const dates = new Set(quotes.map((q) => q.effectiveFrom.getTime()));
  if (dates.size !== 1) refuse("các dòng giá có ngày hiệu lực khác nhau");

  const lineIndexes = lineIndexesOf(row.id, h, quotes, printed);
  return {
    supplierId,
    projectId,
    quoteDate: quotes[0].effectiveFrom,
    quoteNumber: (x.quoteNumber ?? "").trim() || null,
    lines: quotes.map((q, i) => quoteDocumentLine(printed[lineIndexes[i]], q.itemId, q.id)),
  };
}

const auditJson = (row: unknown) => JSON.parse(JSON.stringify(row)) as Prisma.InputJsonValue;

/** Ghi chứng từ, các dòng và audit trong một transaction; trả id chứng từ. */
async function writePlan(db: BackfillDb, inboxFileId: number, plan: Plan): Promise<number> {
  return db.$transaction(async (tx) => {
    const document = await tx.supplierQuoteDocument.create({
      data: {
        supplierId: plan.supplierId, projectId: plan.projectId, quoteDate: plan.quoteDate, quoteNumber: plan.quoteNumber,
        inboxFileId, note: BACKFILL_DOCUMENT_NOTE,
      },
    });
    const audits: Prisma.AuditLogCreateManyInput[] = [
      { userId: null, tableName: "SupplierQuoteDocument", recordId: String(document.id), action: "create", afterJson: auditJson(document) },
    ];
    for (const line of plan.lines) {
      const created = await tx.supplierQuoteLine.create({ data: { documentId: document.id, ...line } });
      audits.push({ userId: null, tableName: "SupplierQuoteLine", recordId: String(created.id), action: "create", afterJson: auditJson(created) });
    }
    await tx.auditLog.createMany({ data: audits });
    return document.id;
  });
}

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/**
 * Bù chứng từ cho mọi tệp `price_quotes` đã bàn giao chưa có chứng từ. `apply` false: chỉ kiểm và báo (không ghi).
 */
export async function backfillQuoteDocuments(db: BackfillDb, opts: { apply: boolean }): Promise<BackfillRowReport[]> {
  const rows = await db.aiInboxFile.findMany({
    where: { handoffKind: "price_quotes", status: "handed_off", quoteDocument: { is: null } },
    select: { id: true, confirmed: true, extraction: true, handoff: true },
    orderBy: { id: "asc" },
  });
  const reports: BackfillRowReport[] = [];
  for (const row of rows) {
    let plan: Plan;
    try {
      plan = await planRow(db, row);
    } catch (err) {
      if (!(err instanceof Refused)) throw err;
      reports.push({ inboxFileId: row.id, status: "refused", reason: err.message });
      continue;
    }
    let documentId: number | null = null;
    if (opts.apply) {
      try {
        documentId = await writePlan(db, row.id, plan);
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        reports.push({ inboxFileId: row.id, status: "refused", reason: "tệp vừa có chứng từ (chạy song song?) — không ghi thêm" });
        continue;
      }
    }
    const nulls = plan.lines.filter((l) => l.quantity === null).length;
    reports.push({
      inboxFileId: row.id, status: opts.apply ? "created" : "would_create", supplierId: plan.supplierId, projectId: plan.projectId,
      quoteDate: plan.quoteDate.toISOString().slice(0, 10), quoteNumber: plan.quoteNumber, lines: plan.lines.length,
      quantities: plan.lines.length - nulls, nulls, documentId,
    });
  }
  return reports;
}

/** Một dòng tóm tắt cho mỗi tệp (không in chuỗi kết nối hay dữ liệu khác). */
export function formatBackfillReport(r: BackfillRowReport): string {
  if (r.status === "refused") return `Hộp tệp AI #${r.inboxFileId}: TỪ CHỐI — ${r.reason}`;
  const verb = r.status === "created" ? `ĐÃ GHI chứng từ #${r.documentId}` : "SẼ GHI (chạy thử)";
  return `Hộp tệp AI #${r.inboxFileId}: ${verb} — NCC #${r.supplierId} × công trình #${r.projectId}, ngày ${r.quoteDate}`
    + `${r.quoteNumber ? `, số ${r.quoteNumber}` : ""}; ${r.lines} dòng, ${r.quantities} dòng có số lượng, ${r.nulls} dòng không đọc được số lượng`;
}
