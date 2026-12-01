/**
 * Gắn tệp của Hộp tệp AI làm bản scan của một hồ sơ hợp đồng dự án đã được bàn giao (`handoff.contractId`). Dùng
 * chung cho "Lưu vào hồ sơ dự án" (văn bản khác) và bàn giao hợp đồng; chạy NGOÀI khung bàn giao, thử lại được:
 *
 *   - dưới khóa dòng hộp tệp `FOR UPDATE`: hai lần gắn song song không gắn hai bản;
 *   - đã có `handoff.scanId` → trả luôn; lần trước đã gắn mà chưa kịp ghi lại (chủ gắn sau lúc xác nhận, cùng tên,
 *     cùng cỡ) → dùng bản đó;
 *   - hồ sơ phải còn, đúng dự án, chưa xóa; tệp phải là PDF / JPG / PNG;
 *   - "văn bản khác" xong thì `handoffKind = project_record`; hợp đồng, nghiệm thu, dự toán giữ loại bàn giao của mình.
 *
 * Không bao giờ tạo hồ sơ. Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { withUserContext } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { MAX_SCAN_BYTES, saveContractScan, SCAN_MIME_TYPES, storedName } from "@/lib/du-an/contract-scan-service";
import { auditHandoffFailed, HANDOFF_AUDIT_SELECT, HANDOFF_TX_OPTIONS, ITEM_GONE, lockInboxRow } from "./handoff-tx";
import { storedFileAsFile } from "./stored-file";

export const NOT_SCANNABLE = "Hồ sơ dự án chỉ nhận PDF, JPG, PNG — tệp này chỉ giữ bản tóm tắt";

/** Loại bàn giao có hồ sơ để gắn tệp. */
const ATTACHABLE = new Set(["summary_only", "project_record", "contract_scan", "acceptances", "estimates"]);

type JsonObject = Record<string, Prisma.JsonValue>;
export const asObject = (v: Prisma.JsonValue | null): JsonObject => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObject) : {});
export const positiveInt = (v: Prisma.JsonValue | undefined): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

export const isScannable = (mimeType: string) => (SCAN_MIME_TYPES as readonly string[]).includes(mimeType);

export interface AttachResult {
  projectId: number;
  contractId: number;
  scanId: number;
}

export async function attachInboxScan(itemId: number, ownerId: string): Promise<AttachResult> {
  // Bản scan được tạo trên kết nối riêng (audit "create" đã ghi); transaction hỏng sau đó thì ghi audit bù.
  let scanCreated = false;
  try {
    return await withUserContext(ownerId, () => prisma.$transaction(async (tx) => {
      const row = await lockInboxRow(tx, itemId);
      if (!row) throw new Error(ITEM_GONE);
      if (row.status !== "handed_off" || !ATTACHABLE.has(row.handoffKind ?? "")) throw new Error("Tệp này không có hồ sơ để gắn");
      if (!isScannable(row.mimeType)) throw new Error(NOT_SCANNABLE);
      const handoff = asObject(row.handoff);
      const contractId = positiveInt(handoff.contractId);
      const projectId = positiveInt(handoff.projectId);
      if (contractId === null || projectId === null) throw new Error("Tệp chưa có hồ sơ để gắn — lưu vào hồ sơ trước");
      const done = positiveInt(handoff.scanId);
      if (done !== null) return { projectId, contractId, scanId: done };
      if (!(await tx.projectContract.findFirst({ where: { id: contractId, projectId, deletedAt: null }, select: { id: true } }))) {
        throw new Error("Hồ sơ hợp đồng đã bị xóa — không gắn tệp được");
      }

      // Chỉ nhận lại bản scan do CHÍNH lần bàn giao này gắn (chủ gắn, sau lúc xác nhận, cùng tên và cỡ) — hồ sơ có
      // sẵn có thể đã có một bản scan khác trùng tên và cỡ do người khác tải lên tay.
      const earlier = row.confirmedAt === null ? null : await tx.projectContractAttachment.findFirst({
        where: {
          contractId, filename: storedName(row.filename), sizeBytes: row.sizeBytes, deletedAt: null,
          uploaderId: ownerId, createdAt: { gte: row.confirmedAt },
        },
        select: { id: true },
      });
      let scanId = earlier?.id;
      if (scanId === undefined) {
        scanId = await saveContractScan({
          projectId, contractId, uploaderId: ownerId,
          file: await storedFileAsFile(row, { maxBytes: MAX_SCAN_BYTES, tooLargeMessage: "Tệp lớn hơn 25 MB — không gắn vào hồ sơ được" }),
        });
        scanCreated = true;
      }
      const kind = row.handoffKind === "summary_only" ? "project_record" : row.handoffKind;
      await tx.aiInboxFile.update({ where: { id: itemId }, data: { handoffKind: kind, handoff: { ...handoff, scanId } }, select: HANDOFF_AUDIT_SELECT });
      return { projectId, contractId, scanId };
    }, HANDOFF_TX_OPTIONS));
  } catch (err) {
    if (scanCreated) await auditHandoffFailed(itemId, ownerId, err);
    throw err;
  }
}
