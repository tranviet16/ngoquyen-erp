/**
 * Bàn giao bản scan hợp đồng từ Hộp tệp AI vào hồ sơ hợp đồng của dự án đã xác nhận:
 *
 *   - xếp hạng hợp đồng của dự án (`rankContracts`, thuần): đối tác khớp trước (NCC / đội đã xác nhận, rồi tên in
 *     trên giấy), rồi số hợp đồng có trong tên hồ sơ, rồi ngày ký — không tốn lượt AI;
 *   - chọn hợp đồng có sẵn, hoặc tạo hồ sơ mới — cả hai trong `withInboxHandoff` (`handoff = {contractId, projectId}`,
 *     `handoffKind = contract_scan`). Hồ sơ mới dựng qua `contractSchema` + `contractFields(tx, …)` + `tx.create` (có
 *     audit); giá trị tiền KHÔNG lấy từ AI. Hai lần "Tạo hồ sơ mới" song song chỉ tạo một hồ sơ (khóa dòng hộp tệp);
 *   - sau khung: gắn tệp bằng `attachInboxScan` — hỏng thì tệp vẫn đã chuyển, chủ bấm "Gắn tệp lại" (không bao giờ
 *     tạo hồ sơ thứ hai).
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { contractFields } from "@/lib/du-an/contract-fields";
import { contractSchema } from "@/lib/du-an/schemas";
import { HANDOFF_STALE, ITEM_GONE, withInboxHandoff } from "./handoff-tx";
import { itemErrorMessage } from "./inbox-action-support";
import { attachInboxScan, isScannable, NOT_SCANNABLE } from "./inbox-scan-attach";
import { MAX_CONTRACT_OPTIONS, rankContracts, type ContractLite, type ContractSignals } from "./contract-rank";


const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

/** Mọi hồ sơ còn hiệu lực của dự án (cho "Khác…") và tối đa 3 hồ sơ xếp hạng cao nhất. */
export async function contractChoices(projectId: number, s: ContractSignals): Promise<{ ranked: ContractLite[]; all: ContractLite[] }> {
  const rows = await prisma.projectContract.findMany({
    where: { projectId, deletedAt: null },
    select: { id: true, docName: true, docType: true, supplierId: true, contractorId: true, partyKind: true, partyName: true, signedDate: true },
    orderBy: [{ signedDate: { sort: "desc", nulls: "last" } }, { id: "desc" }],
  });
  const all = rows.map((r) => ({ ...r, signedDate: iso(r.signedDate) }));
  return { ranked: rankContracts(all, s).slice(0, MAX_CONTRACT_OPTIONS), all };
}

export type ContractChoice =
  | { mode: "existing"; contractId: number }
  | { mode: "new"; docName: string; signedDate: string | null; partyName: string | null };

export interface ContractHandoffResult {
  projectId: number;
  contractId: number;
  created: boolean;
  /** `null` khi gắn tệp hỏng — tệp đã chuyển, chủ bấm "Gắn tệp lại". */
  scanId: number | null;
  attachError: string | null;
}

/** Khóa đối tác của hồ sơ mới theo đối tác chủ đã xác nhận. */
function partyOf(counterparty: { role: string; id: number | null }) {
  if (counterparty.role === "supplier" && counterparty.id !== null) return { partyKind: "ncc" as const, supplierId: counterparty.id };
  if (counterparty.role === "contractor" && counterparty.id !== null) return { partyKind: "doi_thi_cong" as const, contractorId: counterparty.id };
  if (counterparty.role === "owner") return { partyKind: "cdt" as const };
  return { partyKind: null };
}

export async function handOffContract(args: {
  itemId: number; ownerId: string; projectId: number; counterparty: { role: string; id: number | null };
  choice: ContractChoice; confirmed: Prisma.InputJsonValue;
}): Promise<ContractHandoffResult> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: args.itemId }, select: { status: true, handoff: true, mimeType: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "proposed" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  if (!isScannable(item.mimeType)) throw new Error(NOT_SCANNABLE);
  const projectId = args.projectId;
  // Hồ sơ mới được kiểm schema TRƯỚC khung bàn giao: dữ liệu sai bị từ chối mà không có lệnh ghi (và audit) nào.
  const newData = args.choice.mode === "new"
    ? contractSchema.parse({
      projectId, docName: args.choice.docName, docType: "contract", status: "active",
      ...partyOf(args.counterparty), partyName: args.choice.partyName, signedDate: args.choice.signedDate,
      note: `Từ Hộp tệp AI #${args.itemId}`,
    })
    : null;

  const ids = await withInboxHandoff(
    { itemId: args.itemId, ownerId: args.ownerId, expect: ["proposed"], kind: "contract_scan", confirmed: args.confirmed },
    async (tx) => {
      if (!(await tx.project.findFirst({ where: { id: projectId, deletedAt: null }, select: { id: true } }))) throw new Error("Dự án đã chọn không còn — chọn lại");
      if (args.choice.mode === "existing") {
        const found = await tx.projectContract.findFirst({ where: { id: args.choice.contractId, projectId, deletedAt: null }, select: { id: true } });
        if (!found) throw new Error("Hợp đồng đã chọn không còn trong dự án này — chọn lại");
        return { contractId: found.id, projectId, created: false };
      }
      const fields = await contractFields(tx, newData!, null);
      // Không `select`: dòng audit "create" giữ đủ cột như tạo tay ở tab Hợp đồng.
      const contract = await tx.projectContract.create({ data: { projectId, ...fields } });
      return { contractId: contract.id, projectId, created: true };
    },
  );

  const base = { projectId, contractId: ids.contractId as number, created: ids.created as boolean };
  try {
    const { scanId } = await attachInboxScan(args.itemId, args.ownerId);
    return { ...base, scanId, attachError: null };
  } catch (err) {
    // Tệp đã chuyển; lỗi gắn tệp được ghi log (lỗi hệ thống không lộ ra ngoài) và chủ bấm "Gắn tệp lại".
    return { ...base, scanId: null, attachError: itemErrorMessage(err, "Gắn tệp thất bại — bấm Gắn tệp lại") };
  }
}
