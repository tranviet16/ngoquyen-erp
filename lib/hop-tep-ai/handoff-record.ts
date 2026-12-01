/**
 * "Lưu vào hồ sơ dự án" cho tệp đã chuyển dạng "chỉ tóm tắt" — bước riêng, chủ chủ động bấm:
 *
 *   1. một transaction (khóa dòng hộp tệp `FOR UPDATE`): tạo `ProjectContract` loại `other` ở dự án đã xác nhận và
 *      ghi `handoff.contractId`. Đã có `contractId` thì không tạo lại;
 *   2. gắn tệp làm bản scan bằng `saveContractScan`, dưới khóa dòng (hai lần bấm song song không gắn hai bản).
 *      Bước này thử lại được theo `contractId` đã lưu; lần trước đã gắn mà chưa kịp ghi lại (cùng tên, cùng cỡ)
 *      thì dùng bản đó. Xong thì `handoffKind = project_record`.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { withUserContext } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { contractFields } from "@/lib/du-an/contract-fields";
import { MAX_SCAN_BYTES, saveContractScan, SCAN_MIME_TYPES, storedName } from "@/lib/du-an/contract-scan-service";
import { contractSchema } from "@/lib/du-an/schemas";
import { auditHandoffFailed, HANDOFF_AUDIT_SELECT, HANDOFF_STALE, HANDOFF_TX_OPTIONS, ITEM_GONE, lockInboxRow, type LockedInboxRow } from "./handoff-tx";
import { storedFileAsFile } from "./stored-file";

export const NOT_SCANNABLE = "Hồ sơ dự án chỉ nhận PDF, JPG, PNG — tệp này chỉ giữ bản tóm tắt";

export interface RecordHandoffResult {
  projectId: number;
  contractId: number;
  scanId: number;
}

type JsonObject = Record<string, Prisma.JsonValue>;
const asObject = (v: Prisma.JsonValue | null): JsonObject => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObject) : {});
const positiveInt = (v: Prisma.JsonValue | undefined): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

function recordableRow(row: LockedInboxRow | null): { row: LockedInboxRow; handoff: JsonObject; projectId: number } {
  if (!row) throw new Error(ITEM_GONE);
  if (row.status !== "handed_off" || (row.handoffKind !== "summary_only" && row.handoffKind !== "project_record")) {
    throw new Error("Chỉ lưu vào hồ sơ được tệp đã xác nhận là văn bản khác");
  }
  // Kiểm trước khi tạo hồ sơ: bản scan chỉ nhận PDF / JPG / PNG — tệp Excel không lưu được, chỉ giữ tóm tắt.
  if (!(SCAN_MIME_TYPES as readonly string[]).includes(row.mimeType)) throw new Error(NOT_SCANNABLE);
  const projectId = positiveInt(asObject(row.confirmed).projectId);
  if (projectId === null) throw new Error("Tệp chưa gắn dự án — không lưu vào hồ sơ dự án được");
  return { row, handoff: asObject(row.handoff), projectId };
}

/** Tên hồ sơ: tên tệp bỏ đuôi (tối đa 200 ký tự). */
const docNameOf = (filename: string) => [...filename.replace(/\.[^.]{1,10}$/, "")].slice(0, 200).join("") || "Tài liệu";

/** Bước 1: tạo hồ sơ (một lần) và ghi `handoff.contractId`. */
async function ensureContract(itemId: number, ownerId: string): Promise<{ projectId: number; contractId: number; scanId: number | null }> {
  let firstWriteDone = false;
  try {
    return await prisma.$transaction(async (tx) => {
      const { row, handoff, projectId } = recordableRow(await lockInboxRow(tx, itemId));
      const existing = positiveInt(handoff.contractId);
      if (existing !== null) return { projectId, contractId: existing, scanId: positiveInt(handoff.scanId) };
      if (!(await tx.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } }))) {
        throw new Error("Dự án đã chọn không còn — không lưu vào hồ sơ dự án được");
      }

      const data = contractSchema.parse({ projectId, docName: docNameOf(row.filename), docType: "other", status: "active", note: `Từ Hộp tệp AI #${itemId}` });
      const fields = await contractFields(tx, data, null);
      // Không `select`: dòng audit "create" giữ đủ cột như tạo tay ở tab Hợp đồng.
      const contract = await tx.projectContract.create({ data: { projectId, ...fields } });
      firstWriteDone = true;
      await tx.aiInboxFile.update({ where: { id: itemId }, data: { handoff: { ...handoff, contractId: contract.id, projectId } }, select: HANDOFF_AUDIT_SELECT });
      return { projectId, contractId: contract.id, scanId: null };
    }, HANDOFF_TX_OPTIONS);
  } catch (err) {
    if (firstWriteDone) await auditHandoffFailed(itemId, ownerId, err);
    throw err;
  }
}

/** Bước 2: gắn tệp làm bản scan của hồ sơ (thử lại được), rồi đổi `handoffKind = project_record`. */
async function attachScan(itemId: number, ownerId: string, projectId: number, contractId: number): Promise<number> {
  // Bản scan được tạo trên kết nối riêng (audit "create" đã ghi); transaction hỏng sau đó thì ghi audit bù.
  let scanCreated = false;
  try {
    return await prisma.$transaction(async (tx) => {
      const { row, handoff } = recordableRow(await lockInboxRow(tx, itemId));
      if (positiveInt(handoff.contractId) !== contractId) throw new Error(HANDOFF_STALE);
      const done = positiveInt(handoff.scanId);
      if (done !== null) return done;

      const earlier = await tx.projectContractAttachment.findFirst({
        where: { contractId, filename: storedName(row.filename), sizeBytes: row.sizeBytes, deletedAt: null }, select: { id: true },
      });
      let scanId = earlier?.id;
      if (scanId === undefined) {
        scanId = await saveContractScan({
          projectId, contractId, uploaderId: ownerId,
          file: await storedFileAsFile(row, { maxBytes: MAX_SCAN_BYTES, tooLargeMessage: "Tệp lớn hơn 25 MB — không gắn vào hồ sơ được" }),
        });
        scanCreated = true;
      }
      await tx.aiInboxFile.update({ where: { id: itemId }, data: { handoffKind: "project_record", handoff: { ...handoff, scanId } }, select: HANDOFF_AUDIT_SELECT });
      return scanId;
    }, HANDOFF_TX_OPTIONS);
  } catch (err) {
    if (scanCreated) await auditHandoffFailed(itemId, ownerId, err);
    throw err;
  }
}

export async function saveItemToProjectRecords(itemId: number, ownerId: string): Promise<RecordHandoffResult> {
  return withUserContext(ownerId, async () => {
    const { projectId, contractId, scanId } = await ensureContract(itemId, ownerId);
    return { projectId, contractId, scanId: scanId ?? (await attachScan(itemId, ownerId, projectId, contractId)) };
  });
}
