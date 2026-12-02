/**
 * Nhân viên tải tệp lên Hộp tệp AI: kiểm loại (PDF, JPG, PNG, XLSX), cỡ (≤ 20 MB) và chữ ký đầu tệp; chống
 * trùng theo từng người tải (cùng nội dung, chưa bỏ → báo lại tệp đã có). Excel chỉ được lưu — không mở hay
 * parse lúc tải (tránh zip bomb); phase 3 mới đọc.
 *
 * Ghi tệp trước, tạo dòng sau; tạo dòng lỗi thì xóa tệp vừa ghi. Không phải file "use server".
 */

import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { prisma } from "@/lib/prisma";
import { store } from "@/lib/storage";
import { validateMagicBytes } from "@/lib/task/file-signature";
import { storageCall, storedName } from "@/lib/du-an/contract-scan-service";
import { isUniqueViolation } from "@/lib/du-an/dt-hd-tt/entry-write-guards";
import { INBOX_MIME_TYPES, MAX_INBOX_BYTES, MAX_NOTE_CHARS, XLSX_MIME, type InboxMimeType } from "./inbox-types";

const LOG_TAG = "[hop-tep-ai]";
const EXT_MIME: Record<string, InboxMimeType> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", xlsx: XLSX_MIME,
};

const isInboxMime = (t: string): t is InboxMimeType => (INBOX_MIME_TYPES as readonly string[]).includes(t);

/** MIME khai báo nếu thuộc danh sách nhận, không thì suy từ đuôi tệp. Nội dung vẫn được kiểm chữ ký. */
export function inboxMimeOf(name: string, declared: string): InboxMimeType | null {
  if (isInboxMime(declared)) return declared;
  return EXT_MIME[name.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

/** Ghi chú của người tải: gộp khoảng trắng, bỏ ký tự điều khiển, tối đa 200 ký tự. */
export function cleanNote(note: string | null | undefined): string | null {
  const flat = (note ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return flat ? [...flat].slice(0, MAX_NOTE_CHARS).join("") : null;
}

export interface SaveInboxResult {
  id: number;
  /** Tệp cùng nội dung của chính người tải đã có (chưa bỏ) — `id` là dòng đã có, không ghi gì mới. */
  duplicate: boolean;
}

async function findOwnLiveDuplicate(uploaderId: string, fileSha256: string): Promise<number | null> {
  const row = await prisma.aiInboxFile.findFirst({ where: { uploaderId, fileSha256, status: { not: "discarded" } }, select: { id: true } });
  return row?.id ?? null;
}

export async function saveInboxFile(args: {
  uploaderId: string; file: File; note: string | null; hintProjectId: number | null;
}): Promise<SaveInboxResult> {
  const { uploaderId, file } = args;
  const mimeType = inboxMimeOf(file.name, file.type);
  if (!mimeType) throw new Error(`«${file.name}»: chỉ nhận PDF, JPG, PNG hoặc Excel (.xlsx)`);
  if (file.size < 1) throw new Error(`«${file.name}»: tệp rỗng`);
  if (file.size > MAX_INBOX_BYTES) throw new Error(`«${file.name}» lớn hơn 20 MB — tách tệp`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (!validateMagicBytes(buf, mimeType)) throw new Error(`«${file.name}»: nội dung không đúng định dạng`);

  const fileSha256 = createHash("sha256").update(buf).digest("hex");
  const existing = await findOwnLiveDuplicate(uploaderId, fileSha256);
  if (existing !== null) return { id: existing, duplicate: true };

  const filename = storedName(file.name || "tep");
  const storedPath = `ai-inbox/${randomUUID()}-${filename}`;
  const { size } = await storageCall("ghi tệp", () => store.putFile(storedPath, buf));
  try {
    const row = await prisma.aiInboxFile.create({
      data: { uploaderId, filename, storedPath, mimeType, sizeBytes: size, fileSha256, note: cleanNote(args.note), hintProjectId: args.hintProjectId },
      select: { id: true },
    });
    return { id: row.id, duplicate: false };
  } catch (err) {
    await store.deleteFile(storedPath).catch((e) => console.error(LOG_TAG, "dọn tệp sau lỗi tạo dòng thất bại", e));
    if (isUniqueViolation(err)) {
      const raced = await findOwnLiveDuplicate(uploaderId, fileSha256);
      if (raced !== null) return { id: raced, duplicate: true };
    }
    throw err;
  }
}

export type InboxFileOpenResult =
  | { kind: "not_found" }
  | { kind: "missing_file"; id: number }
  | { kind: "ok"; id: number; filename: string; mimeType: string; sizeBytes: number; stream: Readable };

/**
 * Mở tệp cho route xem: chỉ chủ hoặc người tải lên; người khác nhận `not_found` (không lộ là tệp có tồn tại).
 * Tệp đã bỏ cũng `not_found`.
 */
export async function openInboxFile(itemId: number, viewer: { userId: string; isOwner: boolean }): Promise<InboxFileOpenResult> {
  const row = await prisma.aiInboxFile.findUnique({
    where: { id: itemId }, select: { id: true, uploaderId: true, status: true, filename: true, mimeType: true, sizeBytes: true, storedPath: true },
  });
  if (!row || row.status === "discarded" || (!viewer.isOwner && row.uploaderId !== viewer.userId)) return { kind: "not_found" };
  if (!(await storageCall("kiểm tệp", () => store.exists(row.storedPath)))) return { kind: "missing_file", id: row.id };
  const stream = await storageCall("mở tệp", async () => store.getStream(row.storedPath));
  return { kind: "ok", id: row.id, filename: row.filename, mimeType: row.mimeType, sizeBytes: row.sizeBytes, stream };
}

/** Đọc nguyên tệp đã lưu (để xếp việc cho máy đọc). */
export async function readInboxFile(storedPath: string): Promise<Buffer> {
  return storageCall("đọc tệp", async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of store.getStream(storedPath) as AsyncIterable<Buffer>) chunks.push(chunk);
    return Buffer.concat(chunks);
  });
}
