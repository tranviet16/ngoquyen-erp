/**
 * Dữ liệu trang Hộp tệp AI. Nhân viên chỉ thấy tên tệp, thời gian và trạng thái của tệp mình tải — không thấy
 * đề xuất, tóm tắt hay trích dẫn. Chủ thấy mọi tệp, kèm đề xuất và ghi chú "trùng nội dung với #n" khi tệp của
 * người khác có cùng nội dung. Tab "Đã chuyển" chỉ hiện loại bàn giao và link tới trang đích, không tra trạng
 * thái sống trên bảng đích.
 *
 * Không phải file "use server"; quyền do nơi gọi kiểm.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { SPOOL_ROOT } from "@/lib/ai-spool/spool-paths";
import { hasPendingJobs } from "@/lib/ai-spool/spool-store";
import { canReopenItem } from "./inbox-reopen";
import { readingState, readTokenOf } from "./inbox-store";
import { loadCrossFileNotices } from "./delivery-cross-file";
import { crossFileSummary } from "./delivery-cross-file-match";
import { loadFileDecisions } from "./delivery-duplicate-decisions";
import { loadRecordedDelivery, type RecordedDelivery } from "./delivery-ledger-state";
import { detailReadDocTypes } from "./detail-read";
import { MAX_READ_ATTEMPTS, XLSX_MIME, type DocType, type HandoffKind, type InboxStatus } from "./inbox-types";
import type { Proposal } from "./proposal-resolve";

/** Danh sách tệp của một nhân viên (mới nhất trước). */
const LIST_LIMIT = 500;
/** Số tệp đã chuyển gần nhất chủ thấy ở tab "Đã chuyển". */
const HISTORY_LIMIT = 200;

export interface UploaderItemView {
  id: number;
  filename: string;
  createdAt: string;
  status: InboxStatus;
}

export type OwnerTab = "to_read" | "to_confirm" | "handed_off" | "unclear";

export interface OwnerItemView extends UploaderItemView {
  tab: OwnerTab;
  uploaderName: string;
  note: string | null;
  hintProject: string | null;
  isExcel: boolean;
  readAttempts: number;
  readError: string | null;
  /** Còn việc trong spool chờ máy đọc. */
  waitingWorker: boolean;
  /** Đang đọc mà không còn việc trong spool đã quá 10 phút — cho đọc lại được. */
  stale: boolean;
  docType: DocType | null;
  handoffKind: HandoffKind | null;
  targetHref: string | null;
  /** Tệp chưa bỏ của người khác có cùng nội dung. */
  duplicateOf: number[];
  /** Câu báo phiếu giao hàng chờ duyệt có thể có cả ở tệp khác (đã ghi, đã bỏ qua, đang chờ); null khi không có. */
  repeatedSlips: string | null;
  /** Số lô ghi từ sổ ngân hàng chưa hoàn tác của tệp — nhắc khi bỏ tệp. */
  liveBankBatches: number;
  /** Ảnh phiếu giao hàng chủ đã đánh dấu "Đã kiểm tra và duyệt". */
  checked: boolean;
}

export interface OwnerListing {
  items: OwnerItemView[];
  /** Số nhóm phiếu giao hàng đang chờ rà soát trùng. */
  openDuplicateGroups: number;
}

type JsonObject = Record<string, Prisma.JsonValue>;
const asObject = (v: Prisma.JsonValue | null): JsonObject => (v && typeof v === "object" && !Array.isArray(v) ? (v as JsonObject) : {});
const num = (v: Prisma.JsonValue | undefined): number | null => (typeof v === "number" && Number.isInteger(v) && v > 0 ? v : null);

/** Link tới trang đích của tệp đã chuyển. Id lấy từ `handoff` (đã ghi trong khung bàn giao), không từ AI. */
export function handoffHref(itemId: number, kind: string | null, handoff: Prisma.JsonValue | null): string | null {
  const h = asObject(handoff);
  const projectId = num(h.projectId);
  if (kind === "invoice_pdf" && projectId && num(h.invoicePdfId)) return `/du-an/${projectId}/dt-hd-tt/hoa-don/nhap-pdf/${num(h.invoicePdfId)}`;
  if (kind === "project_record" && projectId && num(h.contractId)) return `/du-an/${projectId}/hop-dong/${num(h.contractId)}`;
  if (kind === "import_run" && num(h.importRunId)) return `/admin/import/${num(h.importRunId)}`;
  if (kind === "contract_scan" && projectId && num(h.contractId)) return `/du-an/${projectId}/hop-dong/${num(h.contractId)}`;
  if (kind === "deliveries" && projectId && num(h.supplierId)) return `/vat-tu-ncc/${num(h.supplierId)}/ngay?projectId=${projectId}`;
  if (kind === "acceptances" && projectId) return `/du-an/${projectId}/nghiem-thu`;
  if (kind === "estimates" && projectId) return `/du-an/${projectId}/du-toan`;
  if (kind === "price_quotes" && num(h.supplierId)) return `/vat-tu-ncc/${num(h.supplierId)}/bao-gia`;
  return kind ? `/hop-tep-ai/${itemId}` : null;
}

/** Hồ sơ dự án đã lưu thêm cho tệp nghiệm thu / dự toán (đã gắn bản scan); null khi chưa lưu. */
export function savedRecordHref(kind: string | null, handoff: Prisma.JsonValue | null): string | null {
  if (kind !== "acceptances" && kind !== "estimates") return null;
  const h = asObject(handoff);
  const projectId = num(h.projectId);
  const contractId = num(h.contractId);
  return projectId && contractId && num(h.scanId) ? `/du-an/${projectId}/hop-dong/${contractId}` : null;
}

export async function listUploaderItems(userId: string): Promise<UploaderItemView[]> {
  // Kể cả tệp đã bỏ (hiện "Đã bỏ"), để người tải không thấy tệp tự biến mất.
  const rows = await prisma.aiInboxFile.findMany({
    where: { uploaderId: userId },
    select: { id: true, filename: true, createdAt: true, status: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: LIST_LIMIT,
  });
  return rows.map((r) => ({ id: r.id, filename: r.filename, createdAt: r.createdAt.toISOString(), status: r.status as InboxStatus }));
}

function ownerTab(status: InboxStatus, docType: DocType | null, readAttempts: number): OwnerTab {
  if (status === "handed_off") return "handed_off";
  if (status === "proposed" && docType === "unreadable") return "unclear";
  if (status === "uploaded" && readAttempts >= MAX_READ_ATTEMPTS) return "unclear";
  return status === "uploaded" || status === "reading" ? "to_read" : "to_confirm";
}

const OWNER_SELECT = {
  id: true, filename: true, createdAt: true, status: true, mimeType: true, note: true, readAttempts: true, readError: true,
  readStartedAt: true, proposal: true, handoff: true, handoffKind: true, fileSha256: true, uploaderId: true, checkedAt: true,
  uploader: { select: { name: true } }, hintProject: { select: { code: true, name: true } },
} as const;
const ORDER = [{ createdAt: "desc" as const }, { id: "desc" as const }];

/**
 * Mọi tệp chưa xong (không giới hạn — không tệp chờ nào được rơi khỏi danh sách) cùng lịch sử đã chuyển gần
 * nhất (`HISTORY_LIMIT`). Ghi chú trùng nội dung tra trên mọi tệp chưa bỏ, không chỉ các dòng đang hiện.
 */
export async function listOwnerItems(now = new Date()): Promise<OwnerListing> {
  const [pending, history, crossFile] = await Promise.all([
    prisma.aiInboxFile.findMany({ where: { status: { notIn: ["discarded", "handed_off"] } }, select: OWNER_SELECT, orderBy: ORDER }),
    prisma.aiInboxFile.findMany({ where: { status: "handed_off" }, select: OWNER_SELECT, orderBy: ORDER, take: HISTORY_LIMIT }),
    loadCrossFileNotices(),
  ]);
  const rows = [...pending, ...history];
  const shas = [...new Set(rows.map((r) => r.fileSha256))];
  const sameContent = shas.length === 0 ? [] : await prisma.aiInboxFile.findMany({
    where: { fileSha256: { in: shas }, status: { not: "discarded" } }, select: { id: true, uploaderId: true, fileSha256: true },
  });
  const bySha = new Map<string, { id: number; uploaderId: string }[]>();
  for (const r of sameContent) bySha.set(r.fileSha256, [...(bySha.get(r.fileSha256) ?? []), { id: r.id, uploaderId: r.uploaderId }]);
  const batches = history.length === 0 ? [] : await prisma.bankPaymentBatch.findMany({
    where: { inboxFileId: { in: history.map((r) => r.id) }, undoneAt: null }, select: { inboxFileId: true },
  });
  const batchCount = new Map<number, number>();
  for (const b of batches) batchCount.set(b.inboxFileId, (batchCount.get(b.inboxFileId) ?? 0) + 1);

  const items = await Promise.all(rows.map(async (r): Promise<OwnerItemView> => {
    const status = r.status as InboxStatus;
    const docType = (asObject(r.proposal).docType as DocType | undefined) ?? null;
    const state = status === "reading" || status === "extracting" ? await readingState(r.id, r.readStartedAt, now) : null;
    const repeated = crossFile.hintsByFile.get(r.id);
    return {
      id: r.id, filename: r.filename, createdAt: r.createdAt.toISOString(), status,
      tab: ownerTab(status, docType, r.readAttempts),
      uploaderName: r.uploader.name,
      note: r.note,
      hintProject: r.hintProject ? `${r.hintProject.code} — ${r.hintProject.name}` : null,
      isExcel: r.mimeType === XLSX_MIME,
      readAttempts: r.readAttempts,
      readError: r.readError,
      waitingWorker: state === "waiting_worker",
      stale: state === "stale",
      docType,
      handoffKind: (r.handoffKind as HandoffKind | null) ?? null,
      targetHref: status === "handed_off" ? handoffHref(r.id, r.handoffKind, r.handoff) : null,
      duplicateOf: (bySha.get(r.fileSha256) ?? []).filter((o) => o.id !== r.id && o.uploaderId !== r.uploaderId).map((o) => o.id),
      repeatedSlips: repeated ? crossFileSummary(repeated.hints, repeated.slipCount) : null,
      liveBankBatches: batchCount.get(r.id) ?? 0,
      checked: r.checkedAt !== null,
    };
  }));
  return { items, openDuplicateGroups: crossFile.openGroups };
}

/**
 * Còn việc hóa đơn trong spool (vd. hóa đơn vừa chuyển từ hộp tệp đang được đọc): trang của chủ tiếp tục tự nhận
 * kết quả. Chỉ tra spool, không tra trạng thái trên bảng đích. Spool lỗi → coi như còn việc.
 */
export async function hasPendingInvoiceJobs(): Promise<boolean> {
  if (!SPOOL_ROOT) return false;
  try {
    return await hasPendingJobs("invoice");
  } catch {
    return true;
  }
}

/** Một tệp của chính người tải (trang chi tiết của nhân viên) — chỉ các cột nhân viên được thấy. */
export async function getUploaderItem(itemId: number, userId: string): Promise<UploaderItemView | null> {
  const r = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, uploaderId: userId, status: { not: "discarded" } },
    select: { id: true, filename: true, createdAt: true, status: true },
  });
  return r ? { id: r.id, filename: r.filename, createdAt: r.createdAt.toISOString(), status: r.status as InboxStatus } : null;
}

export interface OwnerCardModel {
  id: number;
  filename: string;
  mimeType: string;
  createdAt: string;
  uploaderName: string;
  note: string | null;
  hintProject: string | null;
  status: InboxStatus;
  stage: string;
  readAttempts: number;
  readError: string | null;
  /** Dấu của lần đọc trang này đang hiện (`readTokenOf`). */
  readToken: string;
  /** Đang ở bước đọc chi tiết mà việc đọc không còn ở máy đọc quá 10 phút: cho đọc lại được. */
  detailReadStuck: boolean;
  proposal: Proposal | null;
  confirmed: JsonObject | null;
  handoffKind: HandoffKind | null;
  targetHref: string | null;
  /** Đã chuyển vào một hồ sơ hợp đồng mà chưa gắn được tệp — chủ bấm "Gắn tệp lại". */
  scanMissing: boolean;
  /** Nghiệm thu / dự toán đã lưu thêm vào hồ sơ dự án: link hồ sơ; null khi chưa lưu. */
  recordHref: string | null;
  /** Tệp chỉ giữ tóm tắt còn đưa về bước xác nhận được. */
  canReopen: boolean;
  /** Các phiếu giao hàng tệp đã ghi và tình trạng của chúng trong sổ; null với tệp khác. */
  recordedDelivery: RecordedDelivery | null;
  /** Lúc chủ đánh dấu ảnh phiếu giao hàng "Đã kiểm tra và duyệt"; null khi chưa. */
  checkedAt: string | null;
  /** Dự án đang hoạt động (cho "Khác…" và tên của lựa chọn), kèm chủ thể. */
  projects: { id: number; code: string; name: string; entityName: string | null; entityId: number | null }[];
  /** NCC và đội đang hoạt động (chủ sửa được vai trò đối tác AI đọc). */
  suppliers: { id: number; name: string }[];
  contractors: { id: number; name: string }[];
  entityNames: Record<number, string>;
  /** Loại tài liệu có bước đọc chi tiết (nhãn nút xác nhận). */
  detailReadTypes: DocType[];
}

export async function getOwnerCard(itemId: number): Promise<OwnerCardModel | null> {
  const r = await prisma.aiInboxFile.findFirst({
    where: { id: itemId, status: { not: "discarded" } },
    select: {
      id: true, filename: true, mimeType: true, createdAt: true, note: true, status: true, stage: true, readAttempts: true, readError: true,
      readStartedAt: true, proposal: true, confirmed: true, handoff: true, handoffKind: true, checkedAt: true,
      uploader: { select: { name: true } }, hintProject: { select: { code: true, name: true } },
    },
  });
  if (!r) return null;
  const proposal = (r.proposal as unknown as Proposal | null) ?? null;
  const [projects, entities, suppliers, contractors, recordedDelivery, canReopen, detailReadStuck] = await Promise.all([
    prisma.project.findMany({
      where: { deletedAt: null, status: "active" },
      select: { id: true, code: true, name: true, entityId: true, entity: { select: { name: true } } },
      orderBy: [{ code: "asc" }, { id: "asc" }],
    }),
    prisma.entity.findMany({ where: { deletedAt: null }, select: { id: true, name: true } }),
    prisma.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.contractor.findMany({ where: { deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    r.status === "handed_off" && r.handoffKind === "deliveries"
      ? loadFileDecisions(prisma, itemId).then(({ keptFor }) => loadRecordedDelivery(r.handoff, keptFor)) : null,
    r.handoffKind === "summary_only" ? canReopenItem(itemId) : false,
    r.status === "extracting" ? readingState(itemId, r.readStartedAt, new Date()).then((state) => state === "stale") : false,
  ]);
  return {
    id: r.id, filename: r.filename, mimeType: r.mimeType, createdAt: r.createdAt.toISOString(), uploaderName: r.uploader.name,
    note: r.note, hintProject: r.hintProject ? `${r.hintProject.code} — ${r.hintProject.name}` : null,
    status: r.status as InboxStatus, stage: r.stage, readAttempts: r.readAttempts, readError: r.readError,
    readToken: readTokenOf(r.readStartedAt), detailReadStuck, proposal, confirmed: r.confirmed ? asObject(r.confirmed) : null,
    handoffKind: (r.handoffKind as HandoffKind | null) ?? null,
    targetHref: r.status === "handed_off" ? handoffHref(r.id, r.handoffKind, r.handoff) : null,
    scanMissing: r.status === "handed_off" && num(asObject(r.handoff).contractId) !== null && num(asObject(r.handoff).scanId) === null,
    recordHref: r.status === "handed_off" ? savedRecordHref(r.handoffKind, r.handoff) : null,
    recordedDelivery,
    checkedAt: r.checkedAt?.toISOString() ?? null,
    canReopen,
    projects: projects.map((p) => ({ id: p.id, code: p.code, name: p.name, entityId: p.entityId, entityName: p.entity?.name ?? null })),
    suppliers,
    contractors,
    entityNames: Object.fromEntries(entities.map((e) => [e.id, e.name])),
    detailReadTypes: detailReadDocTypes(),
  };
}
