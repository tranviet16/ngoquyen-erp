/**
 * Ghi mọi phiếu giao hàng của một tệp (phiếu thường, bảng kê, biên bản đối chiếu nhiều ngày) đã duyệt vào sổ phiếu ngày
 * của NCC trong **một transaction** (`withInboxHandoff`, loại `deliveries`): ghi hết hoặc không ghi gì. Mỗi phiếu mang
 * NCC, công trình và ngày của nó; NCC và dự án chủ xác nhận lúc phân loại chỉ là mặc định.
 *
 * Phiếu chắc chắn là bản chụp lại của một phiếu đã ghi ở tệp khác (`delivery-certain-copy.ts`) thì **không ghi**: nó được
 * giữ lại trong bàn giao cùng dữ liệu đã duyệt, chờ chủ xem ở «Rà soát trùng», và không cần tick gì. Phiếu chủ đã xác nhận là
 * bản chụp lại của một phiếu đang có trong sổ thì bị từ chối; tệp chỉ gồm những phiếu như vậy thì đóng được mà không ghi gì.
 *
 * Trước transaction, server đối chiếu payload với **kết quả đọc đã lưu** (`delivery-commit-checks.ts`): mọi phiếu AI chép
 * được phải được ghi hoặc được bỏ qua, và mọi câu phải xác nhận được tính lại ở server. Payload phải mang dấu của đúng lần
 * đọc đang lưu (kiểm lại dưới khóa dòng). Trong transaction, theo thứ tự:
 *   1. các quyết định về phiếu trùng của tệp không đổi từ lúc kiểm trước;
 *   2. khóa mọi NCC (`lockSuppliers`, tự sắp theo id nên hai tệp chồng NCC không khóa chết nhau);
 *   3. mọi kiểm tra của đường nhập tay cho từng phiếu: NCC, công trình, Chủ thể khi ghi thuế, kỳ chưa ký, vật tư;
 *   4. không bản nào khác của phiếu sắp ghi vừa vào sổ; tính lại phiếu giữ lại và cảnh báo trùng dưới khóa, so với các khóa đã tick;
 *   5. ghi (`delivery-slip-writer.ts`).
 * Lỗi ở bất kỳ bước nào làm rollback tất cả.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { isModuleReleased } from "@/lib/acl/module-availability";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff, type InboxTx } from "./handoff-tx";
import { READ_REPLACED, readTokenOf } from "./inbox-store";
import {
  assertConfirmations, assertEverySlipHandled, assertSlipsWritable, deliveryTargetOf, proposalHasSeveralDocuments, slipLabeler,
} from "./delivery-commit-checks";
import type { DeliveryCommitPayload } from "./delivery-commit-schema";
import { assertCopiesUnrecorded, assertDecisionsUnchanged, DECISIONS_CHANGED, loadFileDecisions } from "./delivery-duplicate-decisions";
import { loadSharePool } from "./delivery-cross-file";
import type { DeliveryDuplicate } from "./delivery-duplicate-match";
import { findDeliveryDuplicates } from "./delivery-duplicates";
import { deliveryHandoffOf, type HandedOffSlips, type HeldSlip } from "./delivery-recorded-slips";
import type { SharePool } from "./delivery-summed-rows";
import { duplicateQueriesOf, positionOf, skippedSlipOf, writeSlips } from "./delivery-slip-writer";
import { readStoredDelivery } from "./extract/delivery-extract-schema";

export const DUPLICATES_CHANGED = "Cảnh báo trùng vừa thay đổi — kiểm tra lại và tick xác nhận";
export const COPY_LOST = "Phiếu đã ghi mà phiếu này trùng vừa bị xóa hoặc sửa — bấm «Tải lại danh mục» rồi duyệt phiếu này";
export const NOTHING_TO_WRITE = "Cần ít nhất một phiếu để ghi — bỏ qua hết thì chọn chỉ giữ tóm tắt";
export const DELIVERY_MODULE_CLOSED = "Module Vật tư – NCC chưa mở — bật module đó trước khi ghi phiếu";
export const VAT_MODULE_CLOSED = "Module Công nợ vật tư chưa mở — bỏ chọn ghi thuế GTGT, hoặc bật module đó trước khi ghi";

export type DeliveryCommitResult =
  | ({ committed: true } & HandedOffSlips)
  | { committed: false; duplicates: DeliveryDuplicate[] };

export async function commitDeliveryItem(itemId: number, ownerId: string, payload: DeliveryCommitPayload): Promise<DeliveryCommitResult> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId }, select: { status: true, handoff: true, confirmed: true, extraction: true, proposal: true, readStartedAt: true },
  });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "extracted" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  if (readTokenOf(item.readStartedAt) !== payload.readToken) throw new Error(READ_REPLACED);
  const target = deliveryTargetOf(item.confirmed);
  if (!target) throw new Error("Phiếu chưa được xác nhận với một NCC và một dự án — bỏ tệp rồi tải lại");
  const stored = readStoredDelivery(item.extraction);
  if (!stored) throw new Error("Kết quả đọc của tệp không đúng dạng phiếu giao hàng — bỏ tệp rồi tải lại");

  const manySlips = stored.slips.length > 1;
  const labelled = slipLabeler(manySlips);
  assertEverySlipHandled(payload, stored);
  const decisions = await loadFileDecisions(prisma, itemId);
  if (payload.copies.some((no) => !decisions.copies.has(no))) throw new Error(DECISIONS_CHANGED);
  if (payload.slips.length === 0 && !payload.skipped.every((no) => decisions.copies.has(no))) throw new Error(NOTHING_TO_WRITE);
  for (const { no } of payload.slips) {
    const kept = decisions.copies.get(no);
    if (kept) await labelled(no, () => { throw new Error(`Đã xác nhận là bản chụp lại của phiếu ở tệp #${kept.fileId} — tải lại trang`); });
  }

  const queries = duplicateQueriesOf(payload.slips, stored);
  // Nạp một lần và ngoài transaction: trong đó tệp này đã rời danh sách chờ, phiếu của nó không còn nối được với bản chụp ở ảnh khác.
  let pool: Promise<SharePool> | null = null;
  const loadPool = () => (pool ??= loadSharePool(prisma));
  const findDuplicates = (client: typeof prisma | InboxTx) => findDeliveryDuplicates(client, { fileId: itemId, slips: queries, separate: decisions.separate, loadPool });
  const acks = new Set(payload.acks);
  const unacked = (list: DeliveryDuplicate[]) => list.some((d) => !acks.has(d.key));
  // Kiểm trước (ngoài transaction) để biết phiếu nào được giữ lại và để người duyệt thấy danh sách trùng mà không mở khung bàn giao.
  const before = await findDuplicates(prisma);
  const { copies } = before;
  const lostCopy = payload.held.find((no) => !copies.has(no));
  if (lostCopy !== undefined) await labelled(lostCopy, () => { throw new Error(COPY_LOST); });
  await assertConfirmations(payload, stored, { target, severalDocuments: proposalHasSeveralDocuments(item.proposal), labelled, held: copies });

  const toWrite = payload.slips.filter((s) => !copies.has(s.no));
  const recordsVat = toWrite.some((s) => s.vat !== null);
  // Phiếu ghi vào sổ của module Vật tư – NCC: module đó phải đã mở (như bàn giao import kiểm màn import).
  if (!(await isModuleReleased("vat-tu-ncc"))) throw new Error(DELIVERY_MODULE_CLOSED);
  // Dòng thuế ghi vào sổ Công nợ vật tư: module đó cũng phải đã mở. Kiểm lại trong transaction trước khi ghi.
  if (recordsVat && !(await isModuleReleased("cong-no-vt"))) throw new Error(VAT_MODULE_CLOSED);
  if (unacked(before.duplicates)) return { committed: false, duplicates: before.duplicates };

  const { slips, held, skipped } = await withInboxHandoff(
    { itemId, ownerId, expect: ["extracted"], kind: "deliveries", confirmed: item.confirmed as Prisma.InputJsonValue },
    async (tx, row) => {
      // Đọc lại chen vào sau bước kiểm trước: `stored` ở trên là của lần đọc cũ.
      if (readTokenOf(row.readStartedAt) !== payload.readToken) throw new Error(READ_REPLACED);
      // Mặc định đọc trước khung phải khớp lựa chọn trên dòng đã khóa (lựa chọn không đổi sau khi đọc chi tiết).
      const locked = deliveryTargetOf(row.confirmed);
      if (locked?.supplierId !== target.supplierId || locked.projectId !== target.projectId) throw new Error(HANDOFF_STALE);
      await assertDecisionsUnchanged(tx, itemId, decisions.fingerprint);
      await lockSuppliers(tx, payload.slips.map((s) => s.supplierId));
      await assertCopiesUnrecorded(tx, decisions, toWrite.map((s) => s.no));
      const facts = await assertSlipsWritable(tx, toWrite, { confirmedProjectId: target.projectId, labelled });
      const check = await findDuplicates(tx);
      if (unacked(check.duplicates) || payload.slips.some((s) => check.copies.has(s.no) !== copies.has(s.no))) throw new Error(DUPLICATES_CHANGED);
      if (recordsVat && !(await isModuleReleased("cong-no-vt"))) throw new Error(VAT_MODULE_CLOSED);

      return deliveryHandoffOf({
        slips: await writeSlips(tx, { itemId, manySlips, facts, labelled }, toWrite, { stored, queries, statements: check.statements }),
        held: payload.slips.flatMap((s): HeldSlip[] => {
          const copyOf = check.copies.get(s.no);
          return copyOf ? [{
            no: s.no, position: positionOf(stored, s.no), numberDoubted: false, statement: false, copyOf: { fileId: copyOf.fileId, no: copyOf.no }, reviewed: s,
          }] : [];
        }),
        skipped: payload.skipped.map((no) => skippedSlipOf(stored, no)),
      });
    },
  );
  return { committed: true, slips, held, skipped };
}
