/**
 * Dựng báo cáo "Đối chiếu chi NCC" của một tệp sổ ngân hàng đã mở: bản đọc lưu trong `extraction` + ngữ cảnh chung
 * (`loadReconcileContext`: dữ liệu ERP lúc này, quy tắc diễn giải, gán người nhận / mã, mốc chuyển đổi) → bộ khớp
 * thuần → view model kèm tên. Chỉ đọc; dựng lại mỗi lần mở, nên thêm thanh toán trong ERP, sửa quy tắc hay lưu gán
 * thì lần mở sau thấy ngay.
 *
 * Không phải file "use server"; quyền (chủ) do trang / route gọi kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { bankLedgerExtractionSchema, type BankLedgerRead } from "./bank-reconcile-types";
import { prepareRules } from "./description-rules";
import { BANK_HANDOFF_KIND, isStaleRead } from "./handoff-bank-ledger";
import { suggestSupplier } from "./name-similarity";
import { classifyCodes } from "./object-code-classify";
import { codesOf, pairsOf, payeesOf } from "./payee-normalize";
import { loadReconcileContext, type ReconcileBase } from "./reconcile-context";
import { reconcile } from "./reconcile-match";
import { loadEntityNames, loadSupplierNames, rulesUpdatedAt } from "./reconcile-erp-source";
import type { BankReconcileLoad, MappingPanelData, RuleView } from "./reconcile-report-types";

export const STALE_READ_MESSAGE = "Bản đọc của tệp đã cũ so với bộ đọc hiện tại — bấm «Đọc lại tệp»";

/** Bản đọc hợp lệ của tệp, hoặc lý do không dùng được. */
export function storedRead(extraction: unknown): { ok: true; read: BankLedgerRead } | { ok: false; error: string; canReread: boolean } {
  const parsed = bankLedgerExtractionSchema.safeParse(extraction);
  if (!parsed.success || isStaleRead(parsed.data)) return { ok: false, error: STALE_READ_MESSAGE, canReread: true };
  return { ok: true, read: parsed.data };
}

interface HandoffPeriod {
  bookKind?: unknown;
  periodFrom?: unknown;
  periodTo?: unknown;
}

/** Tệp sổ cùng loại, đã mở, phủ kỳ dài hơn (bắt đầu không muộn hơn, kết thúc sau). Đọc `handoff`, không đọc bản đọc. */
async function newerFileOf(itemId: number, read: BankLedgerRead): Promise<{ id: number; filename: string } | null> {
  if (read.periodFrom === null || read.periodTo === null) return null;
  const others = await prisma.aiInboxFile.findMany({
    where: { status: "handed_off", handoffKind: BANK_HANDOFF_KIND, id: { not: itemId } },
    select: { id: true, filename: true, handoff: true },
    orderBy: { id: "desc" },
  });
  const hit = others.find((o) => {
    const h = (o.handoff ?? {}) as HandoffPeriod;
    return h.bookKind === read.bookKind && typeof h.periodFrom === "string" && typeof h.periodTo === "string"
      && h.periodFrom <= read.periodFrom! && h.periodTo > read.periodTo!;
  });
  return hit ? { id: hit.id, filename: hit.filename } : null;
}

/** NCC chưa xóa mềm, để chọn ở ô gán. */
async function liveSuppliers(): Promise<{ id: number; name: string }[]> {
  const rows = await prisma.supplier.findMany({ where: { deletedAt: null }, select: { id: true, name: true } });
  return rows.sort((a, b) => a.name.localeCompare(b.name, "vi") || a.id - b.id);
}

/**
 * Người nhận / mã của tệp chưa có gán, các cặp mã × người nhận, gợi ý điền sẵn (NCC theo tên cho người nhận chưa
 * gán, lớp mã cho mã chưa gán — chỉ so với NCC và dự án còn sống) và các gán đã lưu.
 */
function mappingPanelOf(
  read: BankLedgerRead, mappings: ReconcileBase["mappings"], suppliers: { id: number; name: string }[], projects: ReconcileBase["projects"],
): MappingPanelData {
  const mappedKeys = new Set(mappings.payees.map((m) => m.payeeKey));
  const mappedCodes = new Set(mappings.codes.map((m) => m.code));
  const unmappedPayees = payeesOf(read.payables).filter((p) => !mappedKeys.has(p.key));
  const unmappedCodes = codesOf(read.payables).filter((c) => !mappedCodes.has(c.code));
  const suggestions = new Map(unmappedPayees.map((p) => [p.key, suggestSupplier(p.label, suppliers)]));
  const classes = classifyCodes(read.payables, Object.values(projects.refs));
  return {
    unmappedPayees: unmappedPayees.map((p) => {
      const s = suggestions.get(p.key);
      return { ...p, exactSupplierId: s?.tier === "exact" ? s.supplierId : null };
    }),
    unmappedCodes,
    pairs: pairsOf(read.payables),
    payeeSuggestions: Object.fromEntries(suggestions),
    codeClasses: Object.fromEntries(unmappedCodes.map((c) => [c.code, classes[c.code]])),
    payees: mappings.payees,
    codes: mappings.codes,
    supplierOptions: suppliers,
  };
}

export async function getBankReconcileReport(itemId: number, now = new Date()): Promise<BankReconcileLoad> {
  const item = await prisma.aiInboxFile.findUnique({
    where: { id: itemId }, select: { id: true, filename: true, status: true, handoffKind: true, extraction: true },
  });
  if (!item || item.status !== "handed_off" || item.handoffKind !== BANK_HANDOFF_KIND) {
    return { ok: false, error: "Tệp chưa mở bảng đối chiếu chi NCC", canReread: false };
  }
  const stored = storedRead(item.extraction);
  if (!stored.ok) return stored;
  const read = stored.read;

  const [ctx, entities, updatedAt, newerFile, suppliers] = await Promise.all([
    loadReconcileContext(read, now), loadEntityNames(), rulesUpdatedAt(), newerFileOf(itemId, read),
    read.hasPayee ? liveSuppliers() : Promise.resolve(null),
  ]);
  const { rules, projects, cutoff, latestByProject, slice, mappings, cutover } = ctx;
  const result = reconcile(ctx.input);
  const skipped = new Set(prepareRules(rules, projects.liveIds).skippedRuleIds);
  const ruleViews: RuleView[] = rules.map((r) => ({ ...r, skipped: skipped.has(r.id) }));

  const supplierIds = [
    ...slice.erpPayments.map((x) => x.supplierId),
    ...result.rows.flatMap((r) => r.hints.flatMap((h) => ("supplierId" in h ? [h.supplierId] : []))),
    ...result.rows.flatMap((r) => (r.supplierId === null ? [] : [r.supplierId])),
    ...mappings.payees.flatMap((m) => (m.supplierId === null ? [] : [m.supplierId])),
  ];
  return {
    ok: true,
    report: {
      item: { id: item.id, filename: item.filename },
      ledger: {
        bookKind: read.bookKind, wholeBook: read.wholeBook, hasPayee: read.hasPayee,
        encoding: read.encoding, title: read.title, periodFrom: read.periodFrom, periodTo: read.periodTo,
        rowCount: read.rowCount, payableCount: read.payables.length, refundCount: read.refundCount, reversalCount: read.reversalCount,
        skippedCount: read.skippedCount,
        totals: read.totals, accountSummary: read.accountSummary,
      },
      cutoff, latestByProject, reverseEnabled: read.wholeBook, cutover: cutover.date, cutoverError: cutover.error,
      mapping: suppliers === null ? null : mappingPanelOf(read, mappings, suppliers, projects), result,
      projects: projects.refs, suppliers: await loadSupplierNames(supplierIds), entities,
      rules: ruleViews, rulesUpdatedAt: updatedAt, newerFile,
    },
  };
}
