/**
 * Dữ liệu của trang «Rà soát trùng»: các nhóm phiếu có thể là cùng một tờ, các quyết định còn hiệu lực, và các ảnh đã ghi
 * để đánh dấu «Đã kiểm tra và duyệt». Kèm hai lệnh ghi của dấu đó, vì server phải tính lại cùng dữ liệu trước khi đánh dấu.
 *
 * Không phải file "use server"; quyền (chủ) do nơi gọi kiểm.
 */

import "server-only";
import { bypassAudit } from "@/lib/async-context";
import { writeAuditLog } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import type { OtherSlipState } from "./delivery-cross-file-match";
import {
  reviewDuplicates, slipKey, type DuplicateDecision, type DuplicateGroup, type DuplicateReview, type PoolSlip, type SlipId, type SlipRef,
} from "./delivery-duplicate-groups";
import { loadSlipPool } from "./delivery-slip-pool";
import { findHandRows, type HandRowView } from "./duplicate-hand-rows";
import { groupFingerprint } from "./duplicate-review-apply";
import { isEmptyHandoff } from "./duplicate-review-close";
import { INBOX_TABLE } from "./handoff-tx";
import { checkPhoto, type PhotoCheck } from "./photo-check";

/** Một bản chụp của tờ phiếu, đủ để so với các bản khác. */
export interface SlipView extends SlipRef {
  key: string;
  filename: string;
  slipCount: number;
  position: string;
  state: OtherSlipState;
  openable: boolean;
  image: boolean;
  supplier: string | null;
  /** NCC đã duyệt, hoặc NCC mặc định của tệp khi phiếu chưa duyệt. */
  supplierId: number | null;
  printedSupplier: string | null;
  project: string | null;
  /** Công trình đã duyệt; null khi phiếu chưa duyệt. */
  projectId: number | null;
  slipNumber: string | null;
  numberDoubted: boolean;
  /** Ngày ISO, hoặc như in khi hệ thống không hiểu được. */
  date: string | null;
  lines: { date: string; name: string; qty: number }[];
  pricedLines: number;
  withVat: boolean;
}

export interface GroupView {
  key: string;
  fingerprint: string;
  kind: DuplicateGroup["kind"];
  certain: boolean;
  mergeable: boolean;
  by: DuplicateGroup["by"];
  /** Các bản phải xét; bản nên giữ đứng đầu. */
  open: SlipView[];
  settled: SlipView[];
  keepable: string[];
  /** Các cặp (`pairKey`) trong nhóm đã được xác nhận là hai phiếu khác nhau. */
  apart: string[];
  /** Nhóm bảng kê: phiếu lẻ đã tính vào bảng kê mà phiếu đang xét có thể là bản chụp lại (`DuplicateGroup.listedCopy`). */
  listedCopy: SlipView | null;
  asksNext: boolean;
}

export interface DecisionView {
  id: number;
  verdict: DuplicateDecision["verdict"];
  /** Với `listed`: phiếu lẻ, và bảng kê. */
  slip: DecisionSlip;
  other: DecisionSlip;
  decidedAt: string;
  /** Xét lại được. Phiếu đã bỏ qua trong một tệp đã ghi thì không còn số liệu để ghi lại, trong một tệp đã bỏ thì không mở lại được. */
  revocable: boolean;
  /** Có phiếu đã bỏ qua vì quyết định này mà nay không còn bản nào của nó trong sổ. */
  lost: boolean;
}

export interface DecisionSlip extends SlipRef {
  /** null khi mọi dòng của phiếu đã bị xóa khỏi sổ, hoặc tệp đã bỏ hay đã được đọc lại. */
  state: OtherSlipState | null;
  slipNumber: string | null;
  date: string | null;
}

export interface DuplicateReviewModel {
  groups: GroupView[];
  /** Dòng nhập tay hoặc import đúng bằng một phiếu, hoặc bằng tổng vài phiếu, còn chưa quyết định. */
  handRows: HandRowView[];
  /** Mới nhất trước. */
  decisions: DecisionView[];
  /** Tệp đã ghi, mới nhất trước. */
  photos: PhotoCheck[];
  /** Số ảnh phiếu giao hàng chưa ghi: rà soát lúc này thì chưa đủ. */
  waitingFiles: number;
}

/** Số quyết định và số ảnh đã đánh dấu hiện trên trang; ảnh chưa đánh dấu thì hiện hết. */
const MAX_DECISIONS = 200;
const MAX_CHECKED_PHOTOS = 200;

const numberOf = (s: PoolSlip): string | null => (s.recorded ? s.recorded.slipNumber : s.slipNumber);
const dateOf = (s: PoolSlip): string | null => (s.recorded ? s.recorded.date : s.date);

async function namesOf(slips: readonly PoolSlip[]) {
  const ids = (pick: (s: PoolSlip) => number | null) => [...new Set(slips.flatMap((s) => pick(s) ?? []))];
  const [suppliers, projects] = await Promise.all([
    prisma.supplier.findMany({ where: { id: { in: ids((s) => s.supplierId) } }, select: { id: true, name: true } }),
    prisma.project.findMany({ where: { id: { in: ids((s) => s.projectId) } }, select: { id: true, name: true } }),
  ]);
  return { supplier: new Map(suppliers.map((s) => [s.id, s.name])), project: new Map(projects.map((p) => [p.id, p.name])) };
}

async function loadReview() {
  const pool = await loadSlipPool(prisma, { scope: "all" });
  const review = reviewDuplicates(pool.slips, pool.decisions);
  // Tệp đã bỏ thì không còn ở danh sách nào để đánh dấu.
  return { pool, review, photos: pool.files.filter((f) => f.openable).map((f) => checkPhoto(f, review)) };
}

interface ShownDecision {
  decision: DuplicateDecision;
  lost: boolean;
}

/**
 * Các quyết định cần cho chủ thấy: đang có hiệu lực, hoặc đã làm một phiếu bị bỏ qua mà bản được giữ của nó không còn. Loại
 * sau phải hiện, không thì phiếu đã bỏ qua mất chỗ duy nhất để mở lại. Một đầu là phiếu của tệp đã bỏ vẫn có thể còn hiệu lực:
 * nó nối hai phiếu khác.
 */
function shownDecisions(slips: readonly PoolSlip[], decisions: readonly DuplicateDecision[], { keptFor, apart, paperOf }: DuplicateReview["settled"]): ShownDecision[] {
  const byKey = new Map(slips.map((s) => [slipKey(s), s]));
  const slipOf = (id: SlipId) => {
    const slip = byKey.get(slipKey(id));
    return slip?.readToken === id.readToken ? slip : undefined;
  };
  return decisions.flatMap((decision): ShownDecision[] => {
    const ends = [slipOf(decision.slip), slipOf(decision.other)];
    if (decision.verdict === "different") {
      const live = [decision.slip, decision.other].every((s) => paperOf(s).length > 0);
      return live && apart(decision.slip, decision.other) ? [{ decision, lost: false }] : [];
    }
    const covered = (s: PoolSlip | undefined) => s !== undefined && keptFor.has(slipKey(s));
    if (ends.some((s) => s?.state === "skipped" && !covered(s))) return [{ decision, lost: true }];
    return covered(ends[0]) || (decision.verdict === "same" && covered(ends[1])) ? [{ decision, lost: false }] : [];
  });
}

export async function getDuplicateReview(): Promise<DuplicateReviewModel> {
  const { pool, review, photos } = await loadReview();
  const names = await namesOf(review.groups.flatMap((g) => [...g.open, ...g.settled, ...(g.listedCopy ? [g.listedCopy] : [])]));
  const viewOf = (s: PoolSlip): SlipView => ({
    key: slipKey(s), fileId: s.fileId, no: s.no, filename: s.filename, slipCount: s.slipCount, position: s.position, state: s.state,
    openable: s.openable, image: s.image,
    // Phiếu chưa duyệt chỉ có NCC và dự án mặc định của tệp: chữ in trên phiếu nói đúng hơn.
    supplier: (s.recorded ? null : s.printedSupplierName) ?? names.supplier.get(s.supplierId ?? 0) ?? s.printedSupplierName,
    supplierId: s.supplierId, printedSupplier: s.printedSupplierName,
    project: (s.recorded ? null : s.printedProjectText) ?? names.project.get(s.projectId ?? 0) ?? s.printedProjectText,
    projectId: s.recorded ? s.projectId : null,
    slipNumber: numberOf(s), numberDoubted: s.recorded ? s.recorded.numberDoubted : s.numberDoubted, date: dateOf(s),
    lines: (s.recorded ? s.recorded.liveLines : s.lines).map((l) => ({ date: l.date, name: l.name, qty: l.qty })),
    pricedLines: s.pricedLines, withVat: s.withVat,
  });

  const byKey = new Map(pool.slips.map((s) => [slipKey(s), s]));
  const reopenable = new Set(pool.files.filter((f) => f.openable && isEmptyHandoff(f)).map((f) => f.id));
  const shown = shownDecisions(pool.slips, pool.decisions, review.settled);
  const decidedAt = new Map((await prisma.aiSlipDuplicateDecision.findMany({
    where: { id: { in: shown.map((d) => d.decision.id) } }, orderBy: { id: "desc" }, take: MAX_DECISIONS, select: { id: true, decidedAt: true },
  })).map((d) => [d.id, d.decidedAt]));
  const briefOf = (ref: SlipId): DecisionSlip => {
    const s = byKey.get(slipKey(ref));
    if (s?.readToken !== ref.readToken) return { fileId: ref.fileId, no: ref.no, state: null, slipNumber: null, date: null };
    return { fileId: s.fileId, no: s.no, state: s.state, slipNumber: numberOf(s), date: dateOf(s) };
  };
  return {
    handRows: await findHandRows({ slips: pool.slips, review }),
    waitingFiles: new Set(pool.slips.filter((s) => s.state === "waiting").map((s) => s.fileId)).size,
    groups: review.groups.map((g) => ({
      key: g.key, fingerprint: groupFingerprint(g), kind: g.kind, certain: g.certain, mergeable: g.mergeable, by: g.by,
      open: g.open.map(viewOf), settled: g.settled.map(viewOf), keepable: g.keepable, apart: g.apart, listedCopy: g.listedCopy && viewOf(g.listedCopy), asksNext: g.asksNext,
    })),
    decisions: shown.filter(({ decision }) => decidedAt.has(decision.id)).sort((a, b) => b.decision.id - a.decision.id).map(({ decision: d, lost }) => {
      const [slip, other] = [briefOf(d.slip), briefOf(d.other)];
      return {
        id: d.id, verdict: d.verdict, slip, other, decidedAt: decidedAt.get(d.id)!.toISOString(), lost,
        revocable: d.verdict === "different" || [slip, other].every((s) => s.state !== "skipped" || reopenable.has(s.fileId)),
      };
    }),
    photos: [...photos.filter((p) => p.checkedAt === null), ...photos.filter((p) => p.checkedAt !== null).slice(0, MAX_CHECKED_PHOTOS)],
  };
}

export const PHOTO_NOT_READY = "Ảnh còn phiếu chưa xét xong — tải lại trang";

/**
 * Đánh dấu các ảnh. `acknowledged`: chủ đã đọc lý do của ảnh có phiếu không vào sổ; chỉ dùng được cho một ảnh mỗi lần. Ảnh nào
 * không còn đủ điều kiện thì bị bỏ ra và trả về; các ảnh khác vẫn được đánh dấu.
 */
export async function markPhotosChecked(
  ownerId: string, fileIds: readonly number[], { acknowledged }: { acknowledged: boolean },
): Promise<{ checked: number[]; refused: number[] }> {
  const { photos } = await loadReview();
  const byId = new Map(photos.map((p) => [p.fileId, p]));
  const allowed = (id: number) => {
    const status = byId.get(id)?.status;
    return status === "ready" || (status === "attention" && acknowledged && fileIds.length === 1);
  };
  const [checked, refused] = [fileIds.filter(allowed), fileIds.filter((id) => !allowed(id))];
  if (checked.length > 0) {
    await bypassAudit(() => prisma.aiInboxFile.updateMany({
      where: { id: { in: checked }, status: "handed_off", handoffKind: "deliveries", checkedAt: null }, data: { checkedAt: new Date(), checkedById: ownerId },
    }));
    for (const id of checked) await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(id), action: "check", userId: ownerId, after: { reasons: byId.get(id)!.reasons } });
  }
  return { checked, refused };
}

export async function unmarkPhotoChecked(ownerId: string, fileId: number): Promise<void> {
  const result = await bypassAudit(() => prisma.aiInboxFile.updateMany({ where: { id: fileId, checkedAt: { not: null } }, data: { checkedAt: null, checkedById: null } }));
  if (result.count > 0) await writeAuditLog({ tableName: INBOX_TABLE, recordId: String(fileId), action: "uncheck", userId: ownerId });
}
