/**
 * "Lưu vào hồ sơ dự án" cho tệp đã chuyển dạng "chỉ tóm tắt", hoặc biên bản nghiệm thu / dự toán đã ghi dòng — bước
 * riêng, chủ chủ động bấm:
 *
 *   1. một transaction (khóa dòng hộp tệp `FOR UPDATE`): tạo `ProjectContract` (loại `acceptance` với nghiệm thu,
 *      `other` với loại khác) ở dự án đã xác nhận và ghi `handoff.contractId`. Đã có `contractId` thì không tạo lại;
 *   2. gắn tệp làm bản scan bằng `attachInboxScan` (dùng chung với bàn giao hợp đồng; thử lại được). Xong thì
 *      "chỉ tóm tắt" thành `handoffKind = project_record`; nghiệm thu / dự toán giữ loại của mình.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { withUserContext } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { contractFields } from "@/lib/du-an/contract-fields";
import { contractSchema } from "@/lib/du-an/schemas";
import { auditHandoffFailed, HANDOFF_AUDIT_SELECT, HANDOFF_TX_OPTIONS, ITEM_GONE, lockInboxRow } from "./handoff-tx";
import { asObject, attachInboxScan, isScannable, NOT_SCANNABLE, positiveInt, type AttachResult } from "./inbox-scan-attach";

export { NOT_SCANNABLE };
export type RecordHandoffResult = AttachResult;

/**
 * Loại bàn giao lưu thêm được vào hồ sơ dự án: văn bản khác (chỉ tóm tắt), và biên bản nghiệm thu / dự toán đã ghi
 * dòng (chủ chủ động bấm; không tự tạo hồ sơ khi ghi dòng). Nghiệm thu thành hồ sơ loại `acceptance`, còn lại `other`.
 */
const RECORDABLE_KINDS = new Set(["summary_only", "project_record", "acceptances", "estimates"]);

/** Tên hồ sơ: tên tệp bỏ đuôi (tối đa 200 ký tự). */
export const docNameOf = (filename: string) => [...filename.replace(/\.[^.]{1,10}$/, "")].slice(0, 200).join("") || "Tài liệu";

/** Bước 1: tạo hồ sơ (một lần) và ghi `handoff.contractId`. */
async function ensureContract(itemId: number, ownerId: string): Promise<void> {
  let firstWriteDone = false;
  try {
    await prisma.$transaction(async (tx) => {
      const row = await lockInboxRow(tx, itemId);
      if (!row) throw new Error(ITEM_GONE);
      if (row.status !== "handed_off" || !RECORDABLE_KINDS.has(row.handoffKind ?? "")) {
        throw new Error("Chỉ lưu vào hồ sơ được văn bản khác, biên bản nghiệm thu hoặc dự toán đã ghi");
      }
      // Kiểm trước khi tạo hồ sơ: bản scan chỉ nhận PDF / JPG / PNG — tệp Excel không lưu được, chỉ giữ tóm tắt.
      if (!isScannable(row.mimeType)) throw new Error(NOT_SCANNABLE);
      const projectId = positiveInt(asObject(row.confirmed).projectId);
      if (projectId === null) throw new Error("Tệp chưa gắn dự án — không lưu vào hồ sơ dự án được");
      const handoff = asObject(row.handoff);
      if (positiveInt(handoff.contractId) !== null) return;
      if (!(await tx.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } }))) {
        throw new Error("Dự án đã chọn không còn — không lưu vào hồ sơ dự án được");
      }

      const docType = row.handoffKind === "acceptances" ? "acceptance" : "other";
      const data = contractSchema.parse({ projectId, docName: docNameOf(row.filename), docType, status: "active", note: `Từ Hộp tệp AI #${itemId}` });
      const fields = await contractFields(tx, data, null);
      // Không `select`: dòng audit "create" giữ đủ cột như tạo tay ở tab Hợp đồng.
      const contract = await tx.projectContract.create({ data: { projectId, ...fields } });
      firstWriteDone = true;
      await tx.aiInboxFile.update({ where: { id: itemId }, data: { handoff: { ...handoff, contractId: contract.id, projectId } }, select: HANDOFF_AUDIT_SELECT });
    }, HANDOFF_TX_OPTIONS);
  } catch (err) {
    if (firstWriteDone) await auditHandoffFailed(itemId, ownerId, err);
    throw err;
  }
}

export async function saveItemToProjectRecords(itemId: number, ownerId: string): Promise<RecordHandoffResult> {
  await withUserContext(ownerId, () => ensureContract(itemId, ownerId));
  return attachInboxScan(itemId, ownerId);
}
