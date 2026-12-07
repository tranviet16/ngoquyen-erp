/**
 * Bàn giao tệp sổ ngân hàng của Hộp tệp AI sang "Đối chiếu chi NCC": đọc cả sheet đầu của tệp đã lưu (ngoài
 * transaction), kiểm tổng phát sinh và số dư, rồi lưu bản đọc vào `extraction` trong khung bàn giao chung. Không ghi
 * dòng nghiệp vụ nào; báo cáo dựng lại mỗi lần mở từ bản đọc này và dữ liệu ERP lúc đó.
 *
 * Bản đọc chứa dòng tiền công ty: lệnh ghi `extraction` dùng `select: HANDOFF_AUDIT_SELECT` để ảnh sau của audit
 * không chép nó; ảnh trước là trạng thái đã commit (chưa có bản đọc). Đọc lại tệp (bộ đọc được sửa) thay bản đọc bằng
 * lệnh ghi hàng loạt kèm audit `reread` viết tay, để ảnh trước không chép bản đọc cũ.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { HANDOFF_AUDIT_SELECT, HANDOFF_STALE, HANDOFF_TX_OPTIONS, INBOX_TABLE, ITEM_GONE, lockInboxRow, withInboxHandoff } from "../handoff-tx";
import { XLSX_MIME } from "../inbox-types";
import { readInboxFile } from "../inbox-upload";
import type { Proposal } from "../proposal-resolve";
import { checkXlsxZip } from "../zip-guard";
import { LEDGER_TOO_LARGE, ledgerCheckFailures, readBankLedgerBuffer } from "./bank-ledger-parse";
import { BANK_LEDGER_LIMITS, BANK_LEDGER_PARSER_VERSION, bankLedgerExtractionSchema, type BankBookKind, type BankLedgerRead } from "./bank-reconcile-types";

export const BANK_HANDOFF_KIND = "bank_reconciliation" as const;

/** Tối đa 5% dòng còn ký tự lạ sau giải mã: nhiều hơn là chọn sai mã chữ, không đối chiếu trên chữ hỏng. */
const RESIDUE_MAX_SHARE = 0.05;
const SKIPPED_IN_MESSAGE = 10;

/** Tóm tắt bản đọc lưu trong `handoff` — đọc được (vd. cờ "tệp mới hơn") mà không mở `extraction`. */
export interface BankLedgerHandoff {
  [key: string]: string | number | null;
  bookKind: BankBookKind;
  periodFrom: string | null;
  periodTo: string | null;
  payableCount: number;
  parserVersion: number;
}

export function handoffSummary(read: BankLedgerRead): BankLedgerHandoff {
  return { bookKind: read.bookKind, periodFrom: read.periodFrom, periodTo: read.periodTo, payableCount: read.payables.length, parserVersion: read.version };
}

/**
 * Đọc và kiểm tệp sổ đã lưu. Ném Error tiếng Việt (chưa ghi gì) khi: không còn là sổ kế toán, thiếu cột, vượt trần,
 * tổng phát sinh / số dư lệch (kèm số khai báo, số đọc được và tối đa 10 dòng bị bỏ qua), quá nhiều dòng còn ký tự
 * lạ, hoặc bản đọc vượt 2 MB.
 */
export async function readStoredBankLedger(storedPath: string): Promise<BankLedgerRead> {
  const buf = await readInboxFile(storedPath);
  const zip = checkXlsxZip(buf);
  if (!zip.ok) throw new Error(zip.reason);
  const { read } = readBankLedgerBuffer(buf);
  const failures = ledgerCheckFailures(read);
  if (failures.length > 0) {
    const skipped = read.skipped.slice(0, SKIPPED_IN_MESSAGE).map((s) => `dòng ${s.row}: ${s.reason}`);
    const more = read.skippedCount > skipped.length ? ` (và ${read.skippedCount - skipped.length} dòng khác)` : "";
    throw new Error([...failures, ...(skipped.length > 0 ? [`Dòng bị bỏ qua — ${skipped.join("; ")}${more}`] : [])].join(". "));
  }
  if (read.residueRows > RESIDUE_MAX_SHARE * Math.max(read.rowCount, 1)) {
    throw new Error(`${read.residueRows}/${read.rowCount} dòng còn ký tự lạ sau giải mã — tệp có thể dùng mã chữ khác, xuất lại từ phần mềm kế toán`);
  }
  const parsed = bankLedgerExtractionSchema.safeParse(read);
  if (!parsed.success) throw new Error("Bản đọc của sổ không hợp lệ — xuất lại từ phần mềm kế toán");
  if (Buffer.byteLength(JSON.stringify(parsed.data), "utf8") > BANK_LEDGER_LIMITS.extractionBytes) throw new Error(LEDGER_TOO_LARGE);
  return parsed.data;
}

/** Mở bảng đối chiếu: tệp `proposed` với đề xuất `bank_ledger` → `handed_off`, bản đọc lưu một lần. */
export async function handOffBankLedger(itemId: number, ownerId: string): Promise<BankLedgerHandoff> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoff: true, proposal: true, mimeType: true, storedPath: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "proposed" || item.handoff !== null) throw new Error(HANDOFF_STALE);
  const proposal = item.proposal as unknown as Proposal | null;
  if (proposal?.docType !== "bank_ledger" || item.mimeType !== XLSX_MIME) throw new Error("Tệp này chưa được nhận diện là sổ ngân hàng");

  const read = await readStoredBankLedger(item.storedPath);
  const summary = handoffSummary(read);
  return withInboxHandoff(
    { itemId, ownerId, expect: ["proposed"], kind: BANK_HANDOFF_KIND, confirmed: { docType: "bank_ledger" } },
    async (tx) => {
      await tx.aiInboxFile.update({ where: { id: itemId }, data: { extraction: read as unknown as Prisma.InputJsonValue }, select: HANDOFF_AUDIT_SELECT });
      return summary;
    },
  );
}

/** Đọc lại tệp đã mở bảng đối chiếu (bộ đọc được sửa, hoặc bản đọc cũ không còn hợp schema). */
export async function rereadBankLedger(itemId: number, ownerId: string): Promise<BankLedgerHandoff> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, handoffKind: true, storedPath: true } });
  if (!item || item.status === "discarded") throw new Error(ITEM_GONE);
  if (item.status !== "handed_off" || item.handoffKind !== BANK_HANDOFF_KIND) throw new Error("Chỉ đọc lại được tệp sổ ngân hàng đã mở bảng đối chiếu");

  const read = await readStoredBankLedger(item.storedPath);
  const summary = handoffSummary(read);
  const before = await prisma.$transaction(async (tx) => {
    const row = await lockInboxRow(tx, itemId);
    if (!row) throw new Error(ITEM_GONE);
    if (row.status !== "handed_off" || row.handoffKind !== BANK_HANDOFF_KIND) throw new Error(HANDOFF_STALE);
    const old = (row.handoff ?? {}) as Prisma.JsonObject;
    const result = await bypassAudit(() =>
      tx.aiInboxFile.updateMany({
        where: { id: itemId, status: "handed_off", handoffKind: BANK_HANDOFF_KIND },
        data: { extraction: read as unknown as Prisma.InputJsonValue, handoff: { ...old, ...summary, kind: BANK_HANDOFF_KIND } },
      }),
    );
    if (result.count !== 1) throw new Error(HANDOFF_STALE);
    return old;
  }, HANDOFF_TX_OPTIONS);
  await writeAuditLog({
    tableName: INBOX_TABLE, recordId: String(itemId), action: "reread", userId: ownerId,
    before: { handoff: before }, after: { handoff: { ...before, ...summary, kind: BANK_HANDOFF_KIND } },
  });
  return summary;
}

/** Bản đọc hiện tại có cần đọc lại không (khác phiên bản bộ đọc). */
export const isStaleRead = (read: Pick<BankLedgerRead, "version">) => read.version !== BANK_LEDGER_PARSER_VERSION;
