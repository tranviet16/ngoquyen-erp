/**
 * Tệp và dòng `project_invoice_pdfs`: lưu PDF, giành quyền đọc, chạy đọc AI, đổi trạng thái có điều kiện.
 * Quyền do nơi gọi kiểm (server action / route GET), như `contract-scan-service.ts`.
 *
 * Mọi lần đổi trạng thái ngoài transaction ghi sổ là compare-and-set: `bypassAudit(updateMany({ where:
 * { id, status, … } }))`, theo mẫu `updateRunIfStatus`. `extraction` chỉ được ghi khi còn NULL — không đường
 * code nào ghi lại kết quả AI đã có. AI được gọi khi không có transaction nào đang mở.
 *
 * Không phải file "use server"; chỉ chạy ở server.
 */

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { Prisma } from "@prisma/client";
import { bypassAudit } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { store } from "@/lib/storage";
import { validateMagicBytes } from "@/lib/task/file-signature";
import { storageCall, storedName } from "@/lib/du-an/contract-scan-service";
import { isUniqueViolation } from "../entry-write-guards";
import { invoiceAiApiKey } from "./ai-config";
import { extractInvoice } from "./extract-invoice";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_EXTRACT_ATTEMPTS = 3;
/** Lần đọc kẹt ở `extracting` lâu hơn mốc này thì được giành lại / bỏ. */
export const STALE_EXTRACT_MS = 10 * 60 * 1000;

const LOG_TAG = "[du-an/hoa-don-pdf]";

export const staleBefore = (now: Date) => new Date(now.getTime() - STALE_EXTRACT_MS);

const sha256 = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

/** Kiểm loại, cỡ và chữ ký đầu tệp. Ném Error tiếng Việt nêu tên tệp. */
async function readAcceptablePdf(file: File): Promise<Buffer> {
  const isPdfName = /\.pdf$/i.test(file.name);
  if (file.type !== "application/pdf" && !isPdfName) throw new Error(`«${file.name}»: chỉ nhận tệp PDF`);
  if (file.size < 1) throw new Error(`«${file.name}»: tệp rỗng`);
  if (file.size > MAX_PDF_BYTES) throw new Error(`«${file.name}» lớn hơn 10 MB — tách tệp`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (!validateMagicBytes(buf, "application/pdf")) throw new Error(`«${file.name}»: nội dung không phải PDF`);
  return buf;
}

/** `duplicate`: tệp đã có (chưa bỏ) trong công trình — `id` là dòng đã có, không ghi gì mới. */
export interface SavePdfResult {
  id: number;
  duplicate: boolean;
}

/** Dòng chưa bỏ cùng công trình, cùng nội dung tệp. */
async function findLiveDuplicate(projectId: number, fileSha256: string): Promise<number | null> {
  const row = await prisma.projectInvoicePdf.findFirst({ where: { projectId, fileSha256, status: { not: "discarded" } }, select: { id: true } });
  return row?.id ?? null;
}

/**
 * Lưu một PDF: kiểm tệp, trùng nội dung trong cùng công trình (trả id dòng đã có), `beforeWrite` (kiểm công
 * trình — chạy trước khi ghi tệp), rồi ghi tệp trước, tạo dòng `pending` sau; tạo dòng lỗi thì xóa tệp.
 */
export async function saveInvoicePdf(args: {
  projectId: number; uploaderId: string; file: File; beforeWrite: () => Promise<void>;
}): Promise<SavePdfResult> {
  const { projectId, uploaderId, file } = args;
  const buf = await readAcceptablePdf(file);
  const fileSha256 = sha256(buf);
  const existing = await findLiveDuplicate(projectId, fileSha256);
  if (existing !== null) return { id: existing, duplicate: true };
  await args.beforeWrite();

  const filename = storedName(file.name || "hoa-don.pdf");
  const storedPath = `invoice-pdfs/${projectId}/${randomUUID()}-${filename}`;
  const { size } = await storageCall("ghi tệp", () => store.putFile(storedPath, buf));
  try {
    const row = await prisma.projectInvoicePdf.create({
      data: { projectId, uploaderId, filename, storedPath, sizeBytes: size, fileSha256 },
      select: { id: true },
    });
    return { id: row.id, duplicate: false };
  } catch (err) {
    await store.deleteFile(storedPath).catch((e) => console.error(LOG_TAG, "dọn tệp sau lỗi tạo dòng thất bại", e));
    if (isUniqueViolation(err)) {
      const raced = await findLiveDuplicate(projectId, fileSha256);
      if (raced !== null) return { id: raced, duplicate: true };
    }
    throw err;
  }
}

export async function readStoredPdf(storedPath: string): Promise<Buffer> {
  return storageCall("đọc tệp", async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of store.getStream(storedPath) as AsyncIterable<Buffer>) chunks.push(chunk);
    return Buffer.concat(chunks);
  });
}

/**
 * Giành quyền đọc: còn chưa có kết quả, còn lượt, và đang `pending` hoặc `extracting` đã kẹt quá 10 phút.
 * Trả `true` khi giành được (đã đặt `extracting`, `extractStartedAt = now`, tăng `extractAttempts`).
 * Nơi gọi kiểm trước rằng lần giành quyền cũ không còn việc trong spool (`extractingState`): việc đang chờ
 * máy đọc không bao giờ bị giành lại, dù đã quá 10 phút.
 */
export async function claimExtraction(pdfId: number, now: Date): Promise<boolean> {
  const result = await bypassAudit(() =>
    prisma.projectInvoicePdf.updateMany({
      where: {
        id: pdfId,
        extraction: { equals: Prisma.DbNull },
        extractAttempts: { lt: MAX_EXTRACT_ATTEMPTS },
        OR: [{ status: "pending" }, { status: "extracting", extractStartedAt: { lt: staleBefore(now) } }],
      },
      data: { status: "extracting", extractStartedAt: now, extractAttempts: { increment: 1 }, extractError: null },
    }),
  );
  return result.count === 1;
}

/** Ghi kết quả của lần đọc đã giành ở mốc `claimedAt` — chỉ khi chưa bị lần đọc khác thu hồi. */
export async function finishExtraction(pdfId: number, claimedAt: Date, data: Prisma.ProjectInvoicePdfUpdateManyMutationInput): Promise<boolean> {
  const result = await bypassAudit(() =>
    prisma.projectInvoicePdf.updateMany({
      where: { id: pdfId, status: "extracting", extractStartedAt: claimedAt, extraction: { equals: Prisma.DbNull } },
      data,
    }),
  );
  return result.count === 1;
}

const json = (v: unknown) => (v == null ? Prisma.DbNull : (v as Prisma.InputJsonValue));

export type ExtractRunResult = { ok: true } | { ok: false; message: string };

/**
 * Một lần đọc AI cho dòng đã giành được. Thành công → `extracted` kèm kết quả nguyên văn và thông tin lần gọi;
 * thất bại → về `pending` kèm câu báo cố định. Lần đọc bị thu hồi giữa chừng thì bỏ kết quả (ghi log).
 */
export async function runClaimedExtraction(pdfId: number, storedPath: string, claimedAt: Date): Promise<ExtractRunResult> {
  let message: string;
  let data: Prisma.ProjectInvoicePdfUpdateManyMutationInput;
  try {
    const pdf = await readStoredPdf(storedPath);
    const outcome = await extractInvoice(pdf, invoiceAiApiKey());
    const meta = outcome.meta;
    const metaData = meta
      ? { aiModel: meta.model, aiPromptVersion: meta.promptVersion, aiRequestId: meta.requestId, aiStopReason: meta.stopReason, aiUsage: json(meta.usage) }
      : {};
    if (outcome.ok) {
      data = { ...metaData, status: "extracted", extraction: outcome.extraction as unknown as Prisma.InputJsonValue, extractedAt: new Date(), extractError: null };
      message = "";
    } else {
      data = { ...metaData, status: "pending", extractError: outcome.message };
      message = outcome.message;
    }
  } catch (err) {
    message = err instanceof Error ? err.message : "Lỗi hệ thống khi đọc tệp";
    data = { status: "pending", extractError: message };
  }
  if (!(await finishExtraction(pdfId, claimedAt, data))) {
    console.error(LOG_TAG, `PDF #${pdfId}: lần đọc đã bị thu hồi — bỏ kết quả`);
    return { ok: false, message: "Lần đọc này đã quá hạn và bị thay bằng lần đọc khác — tải lại danh sách" };
  }
  return message ? { ok: false, message } : { ok: true };
}

export type InvoicePdfOpenResult =
  | { kind: "not_found" }
  | { kind: "missing_file"; id: number }
  | { kind: "ok"; id: number; filename: string; sizeBytes: number; stream: Readable };

/** Mở tệp của dòng PDF thuộc đúng công trình (mọi trạng thái); tệp thiếu thì báo riêng. */
export async function openInvoicePdf(projectId: number, pdfId: number): Promise<InvoicePdfOpenResult> {
  const row = await prisma.projectInvoicePdf.findFirst({
    where: { id: pdfId, projectId }, select: { id: true, filename: true, sizeBytes: true, storedPath: true },
  });
  if (!row) return { kind: "not_found" };
  if (!(await storageCall("kiểm tệp", () => store.exists(row.storedPath)))) return { kind: "missing_file", id: row.id };
  const stream = await storageCall("mở tệp", async () => store.getStream(row.storedPath));
  return { kind: "ok", id: row.id, filename: row.filename, sizeBytes: row.sizeBytes, stream };
}
