/**
 * Nhận diện mẫu import của một tệp Excel trong Hộp tệp AI — chỉ khi chủ thao tác, không bao giờ lúc nhân viên tải
 * lên. Thứ tự: `zip-guard` (chặn zip bomb trước khi SheetJS chạm vào tệp) → đọc tên sheet và tối đa 61 dòng đầu
 * mỗi sheet → so chữ ký các mẫu. Không tốn lượt AI.
 *
 *   - khớp ≥ 1 mẫu: `proposed` với đề xuất `import_excel` (nhiều mẫu thì chủ chọn);
 *   - zip không qua: `proposed` với `unreadable` kèm lý do (tab "Chưa rõ");
 *   - không khớp: giữ `uploaded`, ghi chú `EXCEL_NO_TEMPLATE` — chủ có thể cho AI đọc bản tóm tắt CSV.
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { Prisma } from "@prisma/client";
import type * as XLSX from "xlsx";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { readWorkbookHead, matchTemplates } from "./excel-signature";
import { excelTemplateProposal, excelUnreadableProposal } from "./excel-proposal";
import { INBOX_TABLE } from "./handoff-tx";
import { EXCEL_NO_TEMPLATE, XLSX_MIME } from "./inbox-types";
import { readInboxFile } from "./inbox-upload";
import type { ExcelTemplateMatch, Proposal } from "./proposal-resolve";
import { checkXlsxZip } from "./zip-guard";

export type ExcelInspection =
  | { kind: "matched"; matches: ExcelTemplateMatch[] }
  | { kind: "no_template"; workbook: XLSX.WorkBook }
  | { kind: "unreadable"; reason: string };

/** Kiểm zip rồi so chữ ký. Ném chỉ khi không đọc được tệp từ kho lưu. */
export async function inspectExcel(storedPath: string): Promise<ExcelInspection> {
  const buf = await readInboxFile(storedPath);
  const zip = checkXlsxZip(buf);
  if (!zip.ok) return { kind: "unreadable", reason: zip.reason };
  let head;
  try {
    head = readWorkbookHead(buf);
  } catch {
    return { kind: "unreadable", reason: "Không đọc được nội dung workbook Excel" };
  }
  const matches = matchTemplates(head);
  return matches.length > 0 ? { kind: "matched", matches } : { kind: "no_template", workbook: head.workbook };
}

export type ExcelDetectResult =
  | { kind: "matched"; adapters: string[] }
  | { kind: "no_template" }
  | { kind: "unreadable"; reason: string };

/** Ghi đề xuất khi dòng vẫn ở `uploaded`, chưa có đề xuất, giai đoạn phân loại. */
async function writeProposal(itemId: number, proposal: Proposal): Promise<boolean> {
  const result = await bypassAudit(() =>
    prisma.aiInboxFile.updateMany({
      where: { id: itemId, status: "uploaded", stage: "classify", proposal: { equals: Prisma.DbNull }, mimeType: XLSX_MIME },
      data: { status: "proposed", proposal: proposal as Prisma.InputJsonValue, readError: null },
    }),
  );
  return result.count === 1;
}

export async function detectExcelTemplate(itemId: number, ownerId: string): Promise<ExcelDetectResult> {
  const item = await prisma.aiInboxFile.findUnique({ where: { id: itemId }, select: { status: true, mimeType: true, storedPath: true, proposal: true } });
  if (!item || item.status === "discarded") throw new Error("Tệp không còn trong Hộp tệp AI");
  if (item.mimeType !== XLSX_MIME) throw new Error("Chỉ nhận diện mẫu cho tệp Excel");
  if (item.status !== "uploaded" || item.proposal !== null) throw new Error("Tệp này đã được nhận diện");

  const inspection = await inspectExcel(item.storedPath);
  let result: ExcelDetectResult;
  if (inspection.kind === "matched") {
    if (!(await writeProposal(itemId, excelTemplateProposal(inspection.matches)))) throw new Error("Tệp vừa đổi trạng thái — tải lại trang");
    result = { kind: "matched", adapters: inspection.matches.map((m) => m.adapter) };
  } else if (inspection.kind === "unreadable") {
    if (!(await writeProposal(itemId, excelUnreadableProposal(inspection.reason)))) throw new Error("Tệp vừa đổi trạng thái — tải lại trang");
    result = { kind: "unreadable", reason: inspection.reason };
  } else {
    await bypassAudit(() =>
      prisma.aiInboxFile.updateMany({ where: { id: itemId, status: "uploaded", proposal: { equals: Prisma.DbNull } }, data: { readError: EXCEL_NO_TEMPLATE } }),
    );
    result = { kind: "no_template" };
  }
  await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(itemId), action: "excel_detect", userId: ownerId, after: result });
  return result;
}
