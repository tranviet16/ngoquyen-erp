/**
 * Áp quyết định của chủ về một nhóm phiếu trùng. Hai bước:
 *   1. `settleGroup`, một transaction cho cả nhóm: khóa mọi tệp của nhóm theo id, khóa các NCC, dựng lại nhóm và từ chối khi
 *      nó đã khác lúc mở trang; lưu quyết định từng cặp; gỡ khỏi sổ mọi bản thừa đã ghi. Kỳ đã ký thì cả bước này không đổi gì;
 *   2. mỗi phiếu giữ lại hóa ra phải vào sổ (là phiếu khác, hoặc là bản được giữ mà chưa có trong sổ) được ghi trong một
 *      transaction riêng. Không ghi được thì phiếu vẫn là phiếu giữ lại và vẫn nằm trong danh sách chờ xét, nên không mất.
 *
 * Không khóa chết với lúc ghi một tệp: cả hai đường khóa dòng tệp trước, rồi mới khóa NCC.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { createHash } from "node:crypto";
import { bypassAudit, withUserContext } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { lockSuppliers } from "@/lib/vat-tu-ncc/period-lock";
import { loadFileDecisions } from "./delivery-duplicate-decisions";
import { filesOfGroupKey, reviewDuplicates, slipKey, type DuplicateGroup, type SlipRef } from "./delivery-duplicate-groups";
import { deliveryHandoffOf, recordedSlipsOf, type HandedOffSlips } from "./delivery-recorded-slips";
import { loadSlipPool } from "./delivery-slip-pool";
import { decisionChanges, type DecisionChanges } from "./duplicate-decision-changes";
import type { CertainGroupRef, DecideVerdict, DuplicateVerdict } from "./duplicate-review-schema";
import { prepareHeldSlip, removeExtraCopy, type RecordWarning } from "./duplicate-slip-ledger";
import { auditHandoffFailed, HANDOFF_AUDIT_SELECT, HANDOFF_TX_OPTIONS, INBOX_TABLE, ITEM_GONE, lockInboxRow, type InboxTx } from "./handoff-tx";

export const GROUP_CHANGED = "Nhóm phiếu này vừa thay đổi — tải lại trang rồi xem lại";
export const CHOICE_INVALID = "Lựa chọn cho nhóm phiếu không hợp lệ — tải lại trang";

/**
 * Dấu của nhóm: đổi khi một phiếu được đọc lại, ghi, gỡ, sửa dòng trong sổ, khi nhóm thêm bớt phiếu, khi một cặp vừa được xác
 * nhận là khác nhau, hay khi câu hỏi với bảng kê đổi sang phiếu lẻ khác.
 */
export function groupFingerprint(group: Pick<DuplicateGroup, "open" | "kind" | "apart" | "listedCopy">): string {
  const slips = [...group.open].sort((a, b) => slipKey(a).localeCompare(slipKey(b)))
    .map((s) => [slipKey(s), s.readToken, s.state, s.supplierId, s.projectId, s.recorded, s.pricedLines, s.withVat]);
  return createHash("sha256").update(JSON.stringify([group.kind, slips, [...group.apart].sort(), group.listedCopy && slipKey(group.listedCopy)])).digest("hex");
}

/** Phiếu giữ lại chưa ghi được: các trường hợp trùng khác phải tick, hoặc lý do bị từ chối. */
export interface UnrecordedSlip {
  slip: SlipRef;
  warnings: RecordWarning[];
  message: string | null;
}

export interface VerdictOutcome {
  /** Bản thừa vừa gỡ khỏi sổ. */
  removed: SlipRef[];
  /** Phiếu giữ lại vừa ghi vào sổ. */
  recorded: SlipRef[];
  unrecorded: UnrecordedSlip[];
  /** Các phiếu còn phải xét thêm một lần nữa (`DecisionChanges.undecided`). */
  undecided: SlipRef[];
  notes: string[];
  /** NCC có dòng sổ thay đổi. */
  supplierIds: number[];
}

type FileHandoffs = Map<number, HandedOffSlips>;

/** Lưu bàn giao mới của một tệp đã khóa. Nội dung tệp đã đổi nên dấu "đã kiểm tra" không còn đúng. */
async function saveHandoff(tx: InboxTx, fileId: number, slips: HandedOffSlips): Promise<void> {
  await tx.aiInboxFile.update({
    where: { id: fileId }, data: { handoff: { kind: "deliveries", ...deliveryHandoffOf(slips) }, checkedAt: null, checkedById: null },
    select: HANDOFF_AUDIT_SELECT,
  });
}

async function lockFiles(tx: InboxTx, fileIds: readonly number[]): Promise<FileHandoffs> {
  const handoffs: FileHandoffs = new Map();
  for (const id of [...new Set(fileIds)].sort((a, b) => a - b)) {
    const row = await lockInboxRow(tx, id);
    if (!row) throw new Error(ITEM_GONE);
    handoffs.set(id, recordedSlipsOf(row.handoff));
  }
  return handoffs;
}

const suppliersOf = (handoffs: FileHandoffs, nosOf: (fileId: number) => ReadonlySet<number>): number[] =>
  [...handoffs].flatMap(([fileId, { slips, held }]) => [
    ...slips.filter((s) => nosOf(fileId).has(s.no)).map((s) => s.supplierId), ...held.filter((h) => nosOf(fileId).has(h.no)).map((h) => h.reviewed.supplierId),
  ]);

/**
 * Kiểm lựa chọn chia đúng mọi phiếu của nhóm, mỗi phiếu một chỗ. Giữ một phiếu mà không có bản thừa nào là tách phiếu đó ra:
 * chỉ có nghĩa khi còn từ hai phiếu kia trở lên, để ngỏ chúng có là cùng một tờ hay không.
 */
function assertChoice(group: DuplicateGroup, { keep, same, different }: DecideVerdict): void {
  const open = new Set(group.open.map(slipKey));
  const chosen = [...(keep ? [keep] : []), ...same, ...different].map(slipKey);
  const divided = chosen.length === open.size && new Set(chosen).size === open.size && chosen.every((key) => open.has(key));
  const splits = group.kind === "paper" && different.length > 1;
  const kept = keep === null ? same.length === 0 : (same.length > 0 || splits) && group.mergeable && group.keepable.includes(slipKey(keep));
  if (!divided || !kept) throw new Error(CHOICE_INVALID);
}

async function saveDecisions(tx: InboxTx, ownerId: string, { added, revoked }: DecisionChanges): Promise<void> {
  await bypassAudit(async () => {
    if (revoked.length > 0) {
      await tx.aiSlipDuplicateDecision.updateMany({ where: { id: { in: revoked }, revokedAt: null }, data: { revokedAt: new Date(), revokedById: ownerId } });
    }
    if (added.length > 0) {
      await tx.aiSlipDuplicateDecision.createMany({
        data: added.map(({ verdict, slip, other }) => ({
          verdict, fileId: slip.fileId, readToken: slip.readToken, slipNo: slip.no,
          otherFileId: other.fileId, otherReadToken: other.readToken, otherSlipNo: other.no, decidedById: ownerId,
        })),
      });
    }
  });
}

interface SettledGroup {
  removed: SlipRef[];
  toRecord: SlipRef[];
  undecided: SlipRef[];
  supplierIds: number[];
}

const refOf = ({ fileId, no }: SlipRef): SlipRef => ({ fileId, no });

/** Bước 1. `choose` nhận nhóm vừa dựng lại dưới khóa và trả lựa chọn cho nó. */
async function settleGroup(ownerId: string, ref: CertainGroupRef, choose: (group: DuplicateGroup) => DuplicateVerdict): Promise<SettledGroup> {
  const fileIds = filesOfGroupKey(ref.groupKey);
  if (fileIds.length === 0) throw new Error(CHOICE_INVALID);
  let changing: number[] = [];
  let summary: { verdict: DuplicateVerdict; removed: SlipRef[] } | null = null;
  try {
    return await withUserContext(ownerId, () => prisma.$transaction(async (tx) => {
      const handoffs = await lockFiles(tx, fileIds);
      const nosOf = (fileId: number) => new Set(ref.groupKey.split("|").filter((k) => k.startsWith(`${fileId}:`)).map((k) => Number(k.split(":")[1])));
      await lockSuppliers(tx, suppliersOf(handoffs, nosOf));
      // Chỉ cần các tệp của nhóm và các tệp có quyết định: phiếu nối các phiếu của nhóm với nhau đều nằm trong đó.
      const pool = await loadSlipPool(tx, { scope: "decided", fileIds });
      const review = reviewDuplicates(pool.slips, pool.decisions);
      const group = review.groups.find((g) => g.key === ref.groupKey);
      if (!group || groupFingerprint(group) !== ref.fingerprint) throw new Error(GROUP_CHANGED);
      const verdict = choose(group);

      if (verdict.kind === "skip") {
        const [only] = group.open;
        const file = handoffs.get(only.fileId)!;
        const held = file.held.find((h) => h.no === only.no);
        if (group.open.length !== 1 || slipKey(only) !== slipKey(verdict.slip) || !held) throw new Error(CHOICE_INVALID);
        changing = [only.fileId];
        await saveHandoff(tx, only.fileId, {
          ...file, held: file.held.filter((h) => h !== held),
          skipped: [...file.skipped, { no: held.no, position: held.position ?? "", slipNumber: held.reviewed.slipNumber, date: held.reviewed.date }],
        });
        summary = { verdict, removed: [] };
        return { removed: [], toRecord: [], undecided: [], supplierIds: [] };
      }

      assertChoice(group, verdict);
      const changes = decisionChanges(verdict, group, review, pool.decisions);
      await saveDecisions(tx, ownerId, changes);

      const stateOf = new Map(group.open.map((s) => [slipKey(s), s]));
      const extras = verdict.same.filter((s) => stateOf.get(slipKey(s))!.state === "recorded");
      changing = [...new Set(extras.map((s) => s.fileId))];
      const supplierIds = new Set<number>();
      for (const extra of extras) {
        const file = handoffs.get(extra.fileId)!;
        const slip = file.slips.find((s) => s.no === extra.no)!;
        const held = await removeExtraCopy(tx, { id: extra.fileId, slipCount: stateOf.get(slipKey(extra))!.slipCount }, slip, refOf(verdict.keep!));
        handoffs.set(extra.fileId, { ...file, slips: file.slips.filter((s) => s !== slip), held: [...file.held, held] });
        supplierIds.add(slip.supplierId);
      }
      for (const fileId of changing) await saveHandoff(tx, fileId, handoffs.get(fileId)!);

      const open = new Set(changes.undecided.map(slipKey));
      const mustRecord = [...(verdict.keep ? [verdict.keep] : []), ...verdict.different.filter((s) => !open.has(slipKey(s)))];
      summary = { verdict, removed: extras.map(refOf) };
      return {
        removed: extras.map(refOf), toRecord: mustRecord.filter((s) => stateOf.get(slipKey(s))!.state === "held").map(refOf),
        undecided: changes.undecided.map(refOf), supplierIds: [...supplierIds],
      };
    }, HANDOFF_TX_OPTIONS)).then(async (settled) => {
      await auditVerdict(ownerId, fileIds, summary);
      return settled;
    });
  } catch (err) {
    // Audit của các dòng đã gỡ nằm lại ở kết nối riêng dù transaction đã lùi: ghi thêm rằng lần này không thành.
    for (const fileId of changing) await auditHandoffFailed(fileId, ownerId, err);
    throw err;
  }
}

/** Dấu vết ai đã quyết định gì. Quyết định đã lưu xong nên lỗi ghi audit không được làm hỏng kết quả. */
async function auditVerdict(ownerId: string, fileIds: readonly number[], summary: { verdict: DuplicateVerdict; removed: SlipRef[] } | null): Promise<void> {
  if (summary === null) return;
  const { verdict, removed } = summary;
  const after = verdict.kind === "skip"
    ? { kind: "skip", slip: verdict.slip }
    : { kind: "decide", keep: verdict.keep, same: verdict.same, different: verdict.different, removed: removed.map((s) => ({ ...s })) };
  for (const fileId of fileIds) {
    await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(fileId), action: "duplicate_review", userId: ownerId, after })
      .catch((e) => console.error("[hop-tep-ai] ghi audit duplicate_review thất bại", e));
  }
}

type HeldWrite = { warnings: RecordWarning[] } | { warnings: null; notes: string[]; supplierId: number };

/** Bước 2: ghi một phiếu giữ lại vào sổ với đúng số liệu đã duyệt. Còn trường hợp trùng khác chưa tick thì không ghi. */
async function recordHeldSlip(ownerId: string, ref: SlipRef, acks: ReadonlySet<string>): Promise<HeldWrite> {
  let writing = false;
  try {
    return await withUserContext(ownerId, () => prisma.$transaction(async (tx): Promise<HeldWrite> => {
      const file = (await lockFiles(tx, [ref.fileId])).get(ref.fileId)!;
      const held = file.held.find((h) => h.no === ref.no);
      if (!held) throw new Error(GROUP_CHANGED);
      await lockSuppliers(tx, [held.reviewed.supplierId]);
      const decisions = await loadFileDecisions(tx, ref.fileId);
      // Bản khác của tờ này vừa vào sổ. Bản khác cũng đang giữ lại thì không sao: bản nào vào sổ trước là bản được giữ.
      if (decisions.copies.has(ref.no)) throw new Error(GROUP_CHANGED);
      const prepared = await prepareHeldSlip(tx, { id: ref.fileId, slipCount: file.slips.length + file.held.length + file.skipped.length }, held, decisions.separate);
      const unacked = prepared.warnings.filter((w) => !acks.has(w.key));
      if (unacked.length > 0) return { warnings: prepared.warnings };
      writing = true;
      const recorded = await prepared.write();
      await saveHandoff(tx, ref.fileId, { ...file, slips: [...file.slips, recorded], held: file.held.filter((h) => h !== held) });
      return { warnings: null, notes: prepared.notes, supplierId: held.reviewed.supplierId };
    }, HANDOFF_TX_OPTIONS));
  } catch (err) {
    if (writing) await auditHandoffFailed(ref.fileId, ownerId, err);
    throw err;
  }
}

/** `messageOf`: đổi lỗi thành câu báo cho người dùng (lỗi hệ thống được che đi). */
export async function applyDuplicateVerdict(ownerId: string, verdict: DuplicateVerdict, messageOf: (err: unknown) => string): Promise<VerdictOutcome> {
  const settled = await settleGroup(ownerId, verdict, () => verdict);
  const outcome: VerdictOutcome = { removed: settled.removed, recorded: [], unrecorded: [], undecided: settled.undecided, notes: [], supplierIds: settled.supplierIds };
  const acks = new Set(verdict.kind === "decide" ? verdict.acks : []);
  for (const slip of settled.toRecord) {
    try {
      const result = await recordHeldSlip(ownerId, slip, acks);
      if (result.warnings !== null) {
        outcome.unrecorded.push({ slip, warnings: result.warnings, message: null });
        continue;
      }
      outcome.recorded.push(slip);
      outcome.notes.push(...result.notes);
      outcome.supplierIds.push(result.supplierId);
    } catch (err) {
      outcome.unrecorded.push({ slip, warnings: [], message: messageOf(err) });
    }
  }
  return { ...outcome, supplierIds: [...new Set(outcome.supplierIds)] };
}

/** Xác nhận một nhóm chắc chắn theo gợi ý: giữ bản đứng đầu, mọi bản khác là bản thừa. Mức này không đụng tới sổ. */
export async function confirmCertainGroup(ownerId: string, ref: CertainGroupRef): Promise<void> {
  await settleGroup(ownerId, ref, (group) => {
    if (!group.certain) throw new Error(GROUP_CHANGED);
    const [keep, ...same] = group.open.map(refOf);
    return { kind: "decide", ...ref, keep, same, different: [], acks: [] };
  });
}
