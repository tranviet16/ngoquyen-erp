/**
 * Quy tắc suy công trình từ diễn giải (bảng `bank_description_rules`), do chủ quản lý từ trang đối chiếu.
 *
 *   - Thêm quy tắc (một hay nhiều quy tắc một lần) phải qua bước xem trước: server chạy các quy tắc mới (đặt cuối danh
 *     sách, đúng thứ tự gửi lên) trên MỌI tệp sổ ngân hàng đang mở, trả số dòng bị bắt và trạng thái trước → sau, cùng
 *     một mã băm (`previewToken`). Lúc lưu, server tính lại; mã khác (dữ liệu ERP hay quy tắc đổi giữa chừng) thì từ
 *     chối "Số liệu đã đổi — xem trước lại".
 *   - Các quy tắc của một lần lưu và các dòng dự án ghi trong một transaction, mỗi dòng một lệnh `create` (có audit, không ghi lồng nhau).
 *   - Dự án: chưa xóa mềm, mọi trạng thái (tạm dừng / đã xong vẫn chọn được).
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { withUserContext } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { normalizeDesc, type DescriptionRule } from "./description-rules";
import { BANK_HANDOFF_KIND } from "./handoff-bank-ledger";
import { reconcile } from "./reconcile-match";
import { loadReconcileBase, loadReconcileContext } from "./reconcile-context";
import { storedRead } from "./reconcile-data";
import type { PayableStatus } from "./reconcile-types";

const RULE_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;
/** Số quy tắc tối đa của một lần xem trước / lưu. */
const MAX_RULES_PER_SAVE = 50;
const POSITION_STEP = 10;
const CHANGED = "Số liệu đã đổi — xem trước lại";

/**
 * Thêm, đổi chỗ và xóa quy tắc lấy cùng một khóa advisory trong transaction, nên chạy lần lượt: lần lưu kiểm lại thứ
 * tự quy tắc sau khi có khóa, không bị một lần đổi khác chen vào giữa lúc kiểm và lúc ghi (kể cả khi bảng còn rỗng).
 */
const lockRules = (tx: Pick<typeof prisma, "$executeRaw">) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"hop-tep-ai:bank-description-rules"}))`;

/** Thứ tự quy tắc đang hiệu lực, dạng so sánh được. */
const orderKey = (rules: readonly { id: number; position: number }[]) => rules.map((r) => `${r.id}:${r.position}`).join(",");

const phraseList = (max: number) => z.array(z.string().max(200)).max(max);
export const ruleInputSchema = z.object({
  anyPhrases: phraseList(5),
  allPhrases: phraseList(3),
  excludePhrases: phraseList(3),
  outcome: z.enum(["project", "out_of_scope"]),
  label: z.string().max(200).nullable(),
  note: z.string().max(400).nullable(),
  projects: z.array(z.object({ projectId: z.number().int().positive(), related: z.boolean() }).strict()).max(5),
}).strict();

export type NormalizedRule = Omit<DescriptionRule, "id" | "position">;

function phrases(list: string[], field: string, min: number): string[] {
  const out = [...new Set(list.map(normalizeDesc).filter((p) => p.length > 0))];
  for (const p of out) {
    if (p.length < min || p.length > 60) throw new Error(`Cụm «${p.slice(0, 60)}» ở ${field} phải dài ${min}–60 ký tự`);
  }
  return out;
}

/** Kiểm và chuẩn hóa quy tắc chủ nhập. Ném Error tiếng Việt. */
export async function normalizeRuleInput(raw: unknown): Promise<NormalizedRule> {
  const parsed = ruleInputSchema.safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ? `Quy tắc không hợp lệ: ${parsed.error.issues[0].message}` : "Quy tắc không hợp lệ");
  const input = parsed.data;
  const outOfScope = input.outcome === "out_of_scope";
  // Quy tắc ngoài phạm vi bắt dòng khỏi đối chiếu: cụm ngắn dễ bắt nhầm cả khoản trả NCC.
  const anyPhrases = phrases(input.anyPhrases, "«chứa một trong»", outOfScope ? 4 : 2);
  const allPhrases = phrases(input.allPhrases, "«chứa thêm»", outOfScope ? 4 : 2);
  const excludePhrases = phrases(input.excludePhrases, "«không chứa»", 2);
  if (anyPhrases.length === 0) throw new Error("Cần ít nhất một cụm «chứa một trong»");
  const label = input.label?.trim() || null;
  const note = input.note?.trim() || null;
  if (note && note.length > 200) throw new Error("Ghi chú tối đa 200 ký tự");

  if (outOfScope) {
    if (input.projects.length > 0) throw new Error("Quy tắc ngoài phạm vi không chọn dự án");
    if (!label) throw new Error("Quy tắc ngoài phạm vi cần nhãn nhóm (vd. «Chi phí công ty»)");
    if (label.length > 60) throw new Error("Nhãn nhóm tối đa 60 ký tự");
    return { anyPhrases, allPhrases, excludePhrases, outcome: "out_of_scope", label, note, projects: [] };
  }
  const ids = input.projects.map((p) => p.projectId);
  if (ids.length === 0) throw new Error("Chọn ít nhất một dự án");
  if (new Set(ids).size !== ids.length) throw new Error("Mỗi dự án chỉ chọn một lần");
  if (!input.projects.some((p) => !p.related)) throw new Error("Cần ít nhất một dự án chính (không phải «cùng họ»)");
  const live = await prisma.project.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true } });
  const missing = ids.filter((id) => !live.some((p) => p.id === id));
  if (missing.length > 0) throw new Error(`Dự án #${missing.join(", #")} đã xóa hoặc không tồn tại`);
  const projects = [...input.projects].sort((a, b) => a.projectId - b.projectId);
  return { anyPhrases, allPhrases, excludePhrases, outcome: "project", label: null, note, projects };
}

export interface RulePreviewFile {
  itemId: number;
  filename: string;
  /** Bản đọc cũ: không tính được, cần "Đọc lại tệp". */
  stale: boolean;
  caught: number;
  amount: number;
  /** Số dòng mỗi quy tắc bắt, theo thứ tự gửi lên. */
  caughtByRule: number[];
  /** Trạng thái của các dòng quy tắc bắt, trước → sau. */
  transitions: { from: PayableStatus; to: PayableStatus; count: number; amount: number }[];
  /** Dòng khác đổi trạng thái theo (dòng ERP được dùng khác đi). */
  otherChanged: number;
}

export interface RulePreview {
  /** Các quy tắc đã chuẩn hóa, theo thứ tự gửi lên. */
  rules: NormalizedRule[];
  files: RulePreviewFile[];
  previewToken: string;
}

export async function previewRules(raw: unknown, now = new Date()): Promise<RulePreview> {
  return (await computePreview(raw, now)).preview;
}

async function normalizeRuleInputs(raw: unknown): Promise<NormalizedRule[]> {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("Chưa có quy tắc nào để xem trước");
  if (raw.length > MAX_RULES_PER_SAVE) throw new Error(`Tối đa ${MAX_RULES_PER_SAVE} quy tắc một lần`);
  const out: NormalizedRule[] = [];
  for (const r of raw) out.push(await normalizeRuleInput(r));
  return out;
}

/** Xem trước, kèm thứ tự quy tắc mà lần xem trước đã dùng (lần lưu so lại sau khi có khóa). */
async function computePreview(raw: unknown, now: Date): Promise<{ preview: RulePreview; order: string }> {
  const added = await normalizeRuleInputs(raw);
  const [files, base] = await Promise.all([
    prisma.aiInboxFile.findMany({ where: { status: "handed_off", handoffKind: BANK_HANDOFF_KIND }, select: { id: true, filename: true, extraction: true }, orderBy: { id: "asc" } }),
    loadReconcileBase(now),
  ]);
  const rules = base.rules;
  // Id tạm âm và TĂNG dần: cùng vị trí thì bộ khớp xét theo id, nên thứ tự xem trước đúng bằng thứ tự lúc lưu.
  const candidates: DescriptionRule[] = added.map((r, i) => ({ ...r, id: i - added.length, position: Number.MAX_SAFE_INTEGER }));
  const out: RulePreviewFile[] = [];
  for (const f of files) {
    const stored = storedRead(f.extraction);
    if (!stored.ok) {
      out.push({ itemId: f.id, filename: f.filename, stale: true, caught: 0, amount: 0, caughtByRule: added.map(() => 0), transitions: [], otherChanged: 0 });
      continue;
    }
    const { input } = await loadReconcileContext(stored.read, now, base);
    const before = new Map(reconcile(input).rows.map((r) => [r.payable.row, r.status]));
    const transitions = new Map<string, RulePreviewFile["transitions"][number]>();
    let caught = 0;
    let amount = 0;
    let otherChanged = 0;
    const caughtByRule = added.map(() => 0);
    for (const r of reconcile({ ...input, rules: [...rules, ...candidates] }).rows) {
      const from = before.get(r.payable.row)!;
      if (r.ruleId === null || r.ruleId >= 0) {
        if (from !== r.status) otherChanged++;
        continue;
      }
      caught++;
      caughtByRule[r.ruleId + added.length]++;
      amount += r.payable.amount;
      const key = `${from}>${r.status}`;
      const t = transitions.get(key) ?? { from, to: r.status, count: 0, amount: 0 };
      t.count++;
      t.amount += r.payable.amount;
      transitions.set(key, t);
    }
    out.push({ itemId: f.id, filename: f.filename, stale: false, caught, amount, caughtByRule, transitions: [...transitions.values()], otherChanged });
  }
  const previewToken = createHash("sha256").update(JSON.stringify({ added, files: out, rules: rules.map((r) => [r.id, r.position]) })).digest("hex");
  return { preview: { rules: added, files: out, previewToken }, order: orderKey(rules) };
}

/** Lưu các quy tắc đã xem trước vào cuối danh sách, đúng thứ tự gửi lên; một transaction cho cả lần lưu. */
export async function createRules(raw: unknown, previewToken: unknown, ownerId: string): Promise<{ ids: number[] }> {
  if (typeof previewToken !== "string" || !/^[0-9a-f]{64}$/.test(previewToken)) throw new Error("Xem trước quy tắc trước khi lưu");
  const { preview, order } = await computePreview(raw, new Date());
  if (preview.previewToken !== previewToken) throw new Error(CHANGED);
  return withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockRules(tx);
      const live = await tx.bankDescriptionRule.findMany({ where: { deletedAt: null }, select: { id: true, position: true }, orderBy: [{ position: "asc" }, { id: "asc" }] });
      if (orderKey(live) !== order) throw new Error(CHANGED);
      const last = await tx.bankDescriptionRule.aggregate({ where: { deletedAt: null }, _max: { position: true } });
      const ids: number[] = [];
      for (const [i, rule] of preview.rules.entries()) {
        const created = await tx.bankDescriptionRule.create({
          data: {
            position: (last._max.position ?? 0) + (i + 1) * POSITION_STEP, anyPhrases: rule.anyPhrases, allPhrases: rule.allPhrases,
            excludePhrases: rule.excludePhrases, outcome: rule.outcome, label: rule.label, note: rule.note, createdById: ownerId,
          },
          select: { id: true },
        });
        for (const p of rule.projects) {
          await tx.bankDescriptionRuleProject.create({ data: { ruleId: created.id, projectId: p.projectId, related: p.related } });
        }
        ids.push(created.id);
      }
      return { ids };
    }, RULE_TX_OPTIONS),
  );
}

/** Đổi chỗ với quy tắc kề trên / dưới; đánh số lại vị trí (10, 20, …) để thứ tự không còn hòa. */
export async function moveRule(ruleId: number, direction: "up" | "down", ownerId: string): Promise<void> {
  await withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockRules(tx);
      const live = await tx.$queryRaw<{ id: number; position: number }[]>`
        SELECT id, position FROM bank_description_rules WHERE "deletedAt" IS NULL ORDER BY position, id FOR UPDATE`;
      const i = live.findIndex((r) => r.id === ruleId);
      if (i < 0) throw new Error("Quy tắc không còn — tải lại trang");
      const j = direction === "up" ? i - 1 : i + 1;
      if (j < 0 || j >= live.length) return;
      const order = [...live];
      [order[i], order[j]] = [order[j], order[i]];
      for (const [k, r] of order.entries()) {
        const position = (k + 1) * POSITION_STEP;
        if (r.position !== position) await tx.bankDescriptionRule.update({ where: { id: r.id }, data: { position }, select: { id: true } });
      }
    }, RULE_TX_OPTIONS),
  );
}

/** Xóa mềm một quy tắc. */
export async function deleteRule(ruleId: number, ownerId: string): Promise<void> {
  await withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockRules(tx);
      const rule = await tx.bankDescriptionRule.findUnique({ where: { id: ruleId }, select: { deletedAt: true } });
      if (!rule || rule.deletedAt !== null) throw new Error("Quy tắc không còn — tải lại trang");
      await tx.bankDescriptionRule.update({ where: { id: ruleId }, data: { deletedAt: new Date() }, select: { id: true } });
    }, RULE_TX_OPTIONS),
  );
}

export const ruleIdOf = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 2_147_483_647) throw new Error("Quy tắc không còn — tải lại trang");
  return value;
};
