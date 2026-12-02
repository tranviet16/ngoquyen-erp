/**
 * Bàn giao một bảng Excel khớp mẫu sang màn preview của `/admin/import`: `previewImport` với BYTE GỐC của tệp
 * tạo một `ImportRun` ở trạng thái `preview` (chưa ghi dòng nghiệp vụ nào); chủ duyệt và ghi ở màn import như
 * import tay. Cần đủ quyền của màn import: admin đang hoạt động và module `admin.import` đã phát hành.
 *
 * Tệp được kiểm zip lại ngay trước `previewImport` (adapter đọc CẢ workbook, không giới hạn dòng). `previewImport`
 * chạy BÊN TRONG khung `withInboxHandoff` (khóa dòng hộp tệp), nên hai lần xác nhận song song chỉ tạo một run;
 * khung được cho thời hạn dài hơn transaction riêng của bước xem trước. Run tạo ra cho lần bàn giao không thành
 * (kể cả khi bước xem trước hỏng sau khi đã tạo run) bị xóa lại — run `preview` không có dòng nghiệp vụ.
 *
 * Không phải file "use server"; quyền chủ do server action kiểm.
 */

import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { requireActiveAdmin } from "@/lib/admin/require-active-admin";
import { ModuleRequestError, requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { deleteImportRun } from "@/lib/import/import-engine";
import { previewImport } from "@/lib/import/import-preview";
import { prisma } from "@/lib/prisma";
import { ITEM_GONE, withInboxHandoff } from "./handoff-tx";
import { MAX_INBOX_BYTES, XLSX_MIME } from "./inbox-types";
import { storedFileAsFile } from "./stored-file";
import { checkXlsxZip } from "./zip-guard";

/** Transaction xem trước của engine import tối đa 300 giây; khung bàn giao phải dài hơn. */
const IMPORT_HANDOFF_TIMEOUT_MS = 330_000;

async function requireImportScreen(): Promise<void> {
  try {
    await requireReleasedModuleRequest("admin.import");
  } catch (err) {
    if (err instanceof ModuleRequestError) throw new Error("Màn Quản trị – Import chưa mở cho tài khoản này — bật module đó trước");
    throw err;
  }
  await requireActiveAdmin();
}

/**
 * Xóa các run `preview` / `failed` của tệp này mà lần bàn giao hỏng đã tạo (lỗi chỉ ghi log). Không đụng run đã
 * được một dòng hộp tệp trỏ tới: lần xác nhận song song thắng đã commit trước khi lần thua bị từ chối.
 */
async function deleteOrphanRuns(fileHash: string, ownerId: string, since: Date): Promise<void> {
  const runs = await prisma.importRun.findMany({
    where: { fileHash, createdBy: ownerId, createdAt: { gte: since }, status: { in: ["preview", "failed"] } },
    select: { id: true },
  }).catch(() => []);
  if (runs.length === 0) return;
  const referenced = await prisma.$queryRaw<{ id: number }[]>`
    SELECT (handoff->>'importRunId')::int AS id FROM ai_inbox_files WHERE handoff->>'importRunId' IS NOT NULL`.catch(() => null);
  if (referenced === null) return;
  const inUse = new Set(referenced.map((r) => r.id));
  for (const run of runs.filter((r) => !inUse.has(r.id))) {
    await deleteImportRun(run.id).catch((e) => console.error("[hop-tep-ai] xóa run import mồ côi thất bại", run.id, e instanceof Error ? e.message : e));
  }
}

export async function handOffImport(args: {
  itemId: number; ownerId: string; adapter: string; confirmed: Prisma.InputJsonValue;
}): Promise<{ importRunId: number }> {
  await requireImportScreen();
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: args.itemId },
    select: { status: true, handoff: true, storedPath: true, filename: true, mimeType: true, sizeBytes: true },
  });
  if (!item || item.status !== "proposed" || item.handoff !== null) throw new Error(ITEM_GONE);
  if (item.mimeType !== XLSX_MIME) throw new Error("Chỉ chuyển được tệp Excel sang màn import");
  const file = await storedFileAsFile(item, { maxBytes: MAX_INBOX_BYTES, tooLargeMessage: "Tệp lớn hơn 20 MB" });
  const bytes = Buffer.from(await file.arrayBuffer());
  const zip = checkXlsxZip(bytes);
  if (!zip.ok) throw new Error(zip.reason);

  const startedAt = new Date();
  try {
    return await withInboxHandoff(
      { itemId: args.itemId, ownerId: args.ownerId, expect: ["proposed"], kind: "import_run", confirmed: args.confirmed, timeoutMs: IMPORT_HANDOFF_TIMEOUT_MS },
      async () => {
        try {
          const preview = await previewImport(bytes, args.adapter, item.filename, args.ownerId);
          return { importRunId: preview.runId, adapter: args.adapter };
        } catch (err) {
          // ImportError / BundleError là lớp con của Error: đổi sang Error thường để câu báo tới được người dùng.
          throw new Error(err instanceof Error ? `Không xem trước được: ${err.message}` : "Không xem trước được tệp Excel");
        }
      },
    );
  } catch (err) {
    await deleteOrphanRuns(createHash("sha256").update(bytes).digest("hex"), args.ownerId, startedAt);
    throw err;
  }
}
