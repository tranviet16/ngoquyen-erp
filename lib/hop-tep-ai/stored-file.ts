/**
 * Helper DUY NHẤT dựng `File` từ tệp đã lưu của Hộp tệp AI, để bàn giao sang luồng tải lên của module đích
 * (hóa đơn PDF, bản scan hồ sơ…) mà không đổi các luồng đó. Trước khi đọc: `lstat` phải là tệp thường (không
 * liên kết), cỡ đúng như dòng DB ghi và không quá giới hạn của đích; sau khi đọc: chữ ký đầu tệp khớp MIME.
 *
 * Không phải file "use server"; chỉ chạy ở server.
 */

import "server-only";
import { store } from "@/lib/storage";
import { validateMagicBytes } from "@/lib/task/file-signature";
import { storageCall } from "@/lib/du-an/contract-scan-service";

export const STORED_FILE_CHANGED = "Tệp đã lưu không còn đúng như lúc tải lên — liên hệ quản trị";

export interface StoredInboxFile {
  storedPath: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
}

/** Đọc tệp đã lưu thành `File`. `maxBytes`: giới hạn của luồng đích (ném câu tiếng Việt nêu giới hạn). */
export async function storedFileAsFile(row: StoredInboxFile, opts: { maxBytes: number; tooLargeMessage: string }): Promise<File> {
  if (row.sizeBytes > opts.maxBytes) throw new Error(opts.tooLargeMessage);
  let stat: { size: number } | null;
  try {
    stat = await storageCall("kiểm tệp", () => store.statPlain(row.storedPath));
  } catch {
    throw new Error(STORED_FILE_CHANGED);
  }
  if (!stat) throw new Error("Không tìm thấy tệp trên ổ lưu trữ — liên hệ quản trị");
  if (stat.size !== row.sizeBytes) throw new Error(STORED_FILE_CHANGED);

  const buf = await storageCall("đọc tệp", async () => {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of store.getStream(row.storedPath) as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (total > row.sizeBytes) throw new Error("stored file grew while reading");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  });
  if (buf.length !== row.sizeBytes || !validateMagicBytes(buf, row.mimeType)) throw new Error(STORED_FILE_CHANGED);
  return new File([new Uint8Array(buf)], row.filename, { type: row.mimeType });
}
