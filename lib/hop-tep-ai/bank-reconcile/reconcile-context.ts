/**
 * Một hàm nạp ngữ cảnh cho bộ khớp chi ngân hàng: báo cáo, xem trước quy tắc (và sau này kế hoạch ghi) dựng
 * `ReconcileInput` qua cùng một đường, nên cùng một tệp luôn cho cùng trạng thái từng dòng ở mọi nơi.
 *
 *   - Phần chung mọi tệp (`ReconcileBase`): quy tắc, dự án, ngày cắt, gán người nhận / mã, mốc chuyển đổi. Xem trước
 *     quy tắc nạp phần này MỘT lần cho mọi tệp.
 *   - Phần riêng một tệp: lát ERP theo kỳ của bản đọc, người nhận / mã của từng dòng theo gán đã lưu, khóa từng UNC
 *     và các liên kết ghi từ sổ ngân hàng (chỉ liên kết còn đúng như lúc ghi mới cho "Đã ghi sổ (lô #N)").
 *   - Mốc chuyển đổi lỗi (`cutover_invalid`) không chặn báo cáo: mốc coi như không có, kèm câu báo.
 *
 * Chỉ đọc. Không phải file "use server"; quyền do trang / action gọi kiểm.
 */

import "server-only";
import { prisma } from "@/lib/prisma";
import { getMaterialCutoverDate, MaterialScopeError } from "@/lib/vat-tu-ncc/pair-scope";
import { bankKeysOf } from "./bank-payment-key";
import { bankLinkInputOf, type LiveLink } from "./bank-payment-link-check";
import { loadLiveLinks } from "./bank-payment-links";
import type { BankLedgerRead } from "./bank-reconcile-types";
import type { DescriptionRule } from "./description-rules";
import { loadMappings } from "./mapping-service";
import { resolveParties } from "./payee-normalize";
import { loadActiveRules, loadCutoff, loadErpSlice, loadProjects, reconcileInputOf, type ErpSlice } from "./reconcile-erp-source";
import type { CodeMappingView, PayeeMappingView, ProjectRef } from "./reconcile-report-types";
import type { ReconcileInput } from "./reconcile-types";

export interface ReconcileBase {
  rules: DescriptionRule[];
  projects: { refs: Record<number, ProjectRef>; liveIds: Set<number> };
  cutoff: string | null;
  latestByProject: Record<number, string>;
  mappings: { payees: PayeeMappingView[]; codes: CodeMappingView[] };
  cutover: { date: string | null; error: string | null };
}

export interface ReconcileContext extends ReconcileBase {
  input: ReconcileInput;
  slice: ErpSlice;
  /** Liên kết sống có khóa trong tệp hoặc dòng sổ trong lát ERP. */
  links: LiveLink[];
}

async function loadCutover(): Promise<ReconcileBase["cutover"]> {
  try {
    const date = await getMaterialCutoverDate(prisma);
    return { date: date === null ? null : date.toISOString().slice(0, 10), error: null };
  } catch (err) {
    if (err instanceof MaterialScopeError && err.code === "cutover_invalid") return { date: null, error: err.message };
    throw err;
  }
}

/** Phần ngữ cảnh dùng chung mọi tệp. */
export async function loadReconcileBase(now = new Date()): Promise<ReconcileBase> {
  const [rules, projects, { cutoff, latestByProject }, mappings, cutover] = await Promise.all([
    loadActiveRules(), loadProjects(), loadCutoff(now), loadMappings(), loadCutover(),
  ]);
  return { rules, projects, cutoff, latestByProject, mappings, cutover };
}

/** Ngữ cảnh đủ để chạy bộ khớp trên một bản đọc. `base` đã nạp thì dùng lại (xem trước quy tắc trên nhiều tệp). */
export async function loadReconcileContext(read: BankLedgerRead, now = new Date(), base?: ReconcileBase): Promise<ReconcileContext> {
  const [b, slice] = await Promise.all([base ?? loadReconcileBase(now), loadErpSlice(read)]);
  const parties = resolveParties(read.payables, b.mappings);
  const keys = bankKeysOf(read.payables);
  const sliceIds = new Set(slice.erpPayments.map((x) => x.id));
  const links = await loadLiveLinks([...keys.values()], [...sliceIds]);
  const bankLinks = bankLinkInputOf(read.payables, keys, links, sliceIds);
  return { ...b, slice, links, input: { ...reconcileInputOf(read, slice, b.cutoff, b.projects.liveIds, parties, bankLinks), rules: b.rules } };
}
