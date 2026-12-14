/**
 * Bảng gán của chủ cho sổ ngân hàng: người nhận ("Ông bà") → NCC hoặc "không phải NCC" (`bank_payee_mappings`), mã
 * đối tượng → công trình hoặc "không mang công trình" (`bank_object_code_mappings`).
 *
 *   - Chỉ gán đã lưu có hiệu lực trong bộ khớp; người nhận trùng tên NCC chỉ được chọn sẵn ở ô gán.
 *   - Lưu nhiều dòng một lần (≤ 100) trong một transaction giữ khóa advisory `hop-tep-ai:bank-mappings`: hai lần lưu
 *     song song chạy lần lượt, và mỗi người nhận / mã có tối đa một gán còn sống (thêm unique một phần ở DB).
 *   - Gán đã có thì `update` tại chỗ, chưa có thì `create` — mỗi lệnh một dòng, không thu hẹp `select`, để audit ghi
 *     đủ giá trị cũ → mới. Xóa là xóa mềm. Không bao giờ đụng sổ công nợ.
 *   - NCC / công trình đích phải chưa xóa mềm (công trình mọi trạng thái).
 *
 * Không phải file "use server"; quyền (chủ) do server action kiểm.
 */

import "server-only";
import { z } from "zod";
import { withUserContext } from "@/lib/async-context";
import { prisma } from "@/lib/prisma";
import { BANK_LEDGER_LIMITS } from "./bank-reconcile-types";
import { objectCodeOf, payeeKeyOf } from "./payee-normalize";
import type { CodeMappingView, PayeeMappingView } from "./reconcile-report-types";

const MAPPING_TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 } as const;
export const MAX_MAPPING_ENTRIES = 100;
const NOTE_CHARS = 200;
const GONE = "Gán không còn — tải lại trang";

const lockMappings = (tx: Pick<typeof prisma, "$executeRaw">) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"hop-tep-ai:bank-mappings"}))`;

const dbId = z.number().int().positive().max(2_147_483_647);
/** Ghi chú: bỏ trống = không đổi ghi chú cũ (gán mới: không có); chuỗi rỗng = xóa ghi chú. */
const noteField = z.string().max(NOTE_CHARS, `Ghi chú tối đa ${NOTE_CHARS} ký tự`).optional();
const noteOf = (s: string | undefined): string | null | undefined => (s === undefined ? undefined : s.trim() === "" ? null : s.trim());

const payeeEntrySchema = z.object({
  payee: z.string().max(400),
  outcome: z.enum(["supplier", "not_supplier"]),
  supplierId: dbId.nullable().optional(),
  note: noteField,
});

const codeEntrySchema = z.object({
  code: z.string().max(200),
  outcome: z.enum(["project", "no_project"]),
  projectId: dbId.nullable().optional(),
  note: noteField,
});

const entriesOf = <T extends z.ZodTypeAny>(schema: T, raw: unknown): z.infer<T>[] => {
  const parsed = z.array(schema).min(1, "Chưa chọn dòng nào").max(MAX_MAPPING_ENTRIES, `Lưu tối đa ${MAX_MAPPING_ENTRIES} dòng một lần`).safeParse(raw);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "Dữ liệu gán không hợp lệ");
  return parsed.data;
};

interface PayeeEntry {
  key: string;
  label: string;
  outcome: "supplier" | "not_supplier";
  supplierId: number | null;
  note: string | null | undefined;
}

interface CodeEntry {
  code: string;
  outcome: "project" | "no_project";
  projectId: number | null;
  note: string | null | undefined;
}

/** Gộp dòng trùng khóa; hai dòng cùng khóa mà khác đích thì từ chối. */
function dedupe<T extends { note: string | null | undefined }>(entries: readonly T[], keyOf: (e: T) => string, target: (e: T) => string, label: (e: T) => string): T[] {
  const out = new Map<string, T>();
  for (const e of entries) {
    const prev = out.get(keyOf(e));
    if (prev && (target(prev) !== target(e) || prev.note !== e.note)) throw new Error(`«${label(e)}» có hai cách gán khác nhau trong cùng lần lưu`);
    out.set(keyOf(e), e);
  }
  return [...out.values()];
}

export function parsePayeeEntries(raw: unknown): PayeeEntry[] {
  const entries = entriesOf(payeeEntrySchema, raw).map((e): PayeeEntry => {
    const label = e.payee.normalize("NFC").replace(/\s+/g, " ").trim();
    const key = payeeKeyOf(label);
    if (key === "") throw new Error("Người nhận trống");
    if (key.length > BANK_LEDGER_LIMITS.payeeChars || label.length > BANK_LEDGER_LIMITS.payeeChars) {
      throw new Error(`Người nhận tối đa ${BANK_LEDGER_LIMITS.payeeChars} ký tự`);
    }
    const supplierId = e.outcome === "supplier" ? (e.supplierId ?? null) : null;
    if (e.outcome === "supplier" && supplierId === null) throw new Error(`Chọn NCC cho «${label}»`);
    return { key, label, outcome: e.outcome, supplierId, note: noteOf(e.note) };
  });
  return dedupe(entries, (e) => e.key, (e) => `${e.outcome}:${e.supplierId}`, (e) => e.label);
}

export function parseCodeEntries(raw: unknown): CodeEntry[] {
  const entries = entriesOf(codeEntrySchema, raw).map((e): CodeEntry => {
    const code = objectCodeOf(e.code);
    if (code === "") throw new Error("Mã đối tượng trống");
    if (code.length > BANK_LEDGER_LIMITS.objectCodeChars) throw new Error(`Mã đối tượng tối đa ${BANK_LEDGER_LIMITS.objectCodeChars} ký tự`);
    const projectId = e.outcome === "project" ? (e.projectId ?? null) : null;
    if (e.outcome === "project" && projectId === null) throw new Error(`Chọn công trình cho mã «${code}»`);
    return { code, outcome: e.outcome, projectId, note: noteOf(e.note) };
  });
  return dedupe(entries, (e) => e.code, (e) => `${e.outcome}:${e.projectId}`, (e) => e.code);
}

const uniqueIds = (ids: readonly (number | null)[]): number[] => [...new Set(ids.filter((x): x is number => x !== null))];

/** Gán còn sống. Tên NCC / công trình do báo cáo tra theo id (kể cả bản đã xóa mềm). */
export async function loadMappings(): Promise<{ payees: PayeeMappingView[]; codes: CodeMappingView[] }> {
  const [payees, codes] = await Promise.all([
    prisma.bankPayeeMapping.findMany({
      where: { deletedAt: null }, orderBy: { id: "asc" },
      select: { id: true, payeeKey: true, payeeLabel: true, outcome: true, supplierId: true, note: true, updatedAt: true },
    }),
    prisma.bankObjectCodeMapping.findMany({
      where: { deletedAt: null }, orderBy: { id: "asc" },
      select: { id: true, code: true, outcome: true, projectId: true, note: true, updatedAt: true },
    }),
  ]);
  return {
    payees: payees.map((m) => ({
      id: m.id, payeeKey: m.payeeKey, payeeLabel: m.payeeLabel, outcome: m.outcome === "supplier" ? "supplier" : "not_supplier",
      supplierId: m.outcome === "supplier" ? m.supplierId : null, note: m.note, updatedAt: m.updatedAt.toISOString(),
    })),
    codes: codes.map((m) => ({
      id: m.id, code: m.code, outcome: m.outcome === "project" ? "project" : "no_project",
      projectId: m.outcome === "project" ? m.projectId : null, note: m.note, updatedAt: m.updatedAt.toISOString(),
    })),
  };
}

/** Lưu gán người nhận (tạo mới hoặc sửa tại chỗ). Trả số gán đã ghi (dòng không đổi gì không tính). */
export async function savePayeeMappings(raw: unknown, ownerId: string): Promise<{ saved: number }> {
  const entries = parsePayeeEntries(raw);
  return withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockMappings(tx);
      const supplierIds = uniqueIds(entries.map((e) => e.supplierId));
      const live = supplierIds.length === 0 ? [] : await tx.supplier.findMany({ where: { id: { in: supplierIds }, deletedAt: null }, select: { id: true } });
      if (live.length !== supplierIds.length) throw new Error("NCC đã chọn không còn trong danh mục — tải lại trang");
      const existing = await tx.bankPayeeMapping.findMany({
        where: { deletedAt: null, payeeKey: { in: entries.map((e) => e.key) } },
        select: { id: true, payeeKey: true, outcome: true, supplierId: true, note: true },
      });
      const byKey = new Map(existing.map((m) => [m.payeeKey, m]));
      let saved = 0;
      for (const e of entries) {
        const cur = byKey.get(e.key);
        const note = e.note === undefined ? (cur?.note ?? null) : e.note;
        if (cur) {
          if (cur.outcome === e.outcome && cur.supplierId === e.supplierId && cur.note === note) continue;
          await tx.bankPayeeMapping.update({ where: { id: cur.id }, data: { outcome: e.outcome, supplierId: e.supplierId, note } });
        } else {
          await tx.bankPayeeMapping.create({
            data: { payeeKey: e.key, payeeLabel: e.label, outcome: e.outcome, supplierId: e.supplierId, note, createdById: ownerId },
          });
        }
        saved++;
      }
      return { saved };
    }, MAPPING_TX_OPTIONS),
  );
}

/** Lưu gán mã đối tượng (tạo mới hoặc sửa tại chỗ). Trả số gán đã ghi. */
export async function saveObjectCodeMappings(raw: unknown, ownerId: string): Promise<{ saved: number }> {
  const entries = parseCodeEntries(raw);
  return withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockMappings(tx);
      const projectIds = uniqueIds(entries.map((e) => e.projectId));
      const live = projectIds.length === 0 ? [] : await tx.project.findMany({ where: { id: { in: projectIds }, deletedAt: null }, select: { id: true } });
      if (live.length !== projectIds.length) throw new Error("Công trình đã chọn không còn — tải lại trang");
      const existing = await tx.bankObjectCodeMapping.findMany({
        where: { deletedAt: null, code: { in: entries.map((e) => e.code) } },
        select: { id: true, code: true, outcome: true, projectId: true, note: true },
      });
      const byCode = new Map(existing.map((m) => [m.code, m]));
      let saved = 0;
      for (const e of entries) {
        const cur = byCode.get(e.code);
        const note = e.note === undefined ? (cur?.note ?? null) : e.note;
        if (cur) {
          if (cur.outcome === e.outcome && cur.projectId === e.projectId && cur.note === note) continue;
          await tx.bankObjectCodeMapping.update({ where: { id: cur.id }, data: { outcome: e.outcome, projectId: e.projectId, note } });
        } else {
          await tx.bankObjectCodeMapping.create({ data: { code: e.code, outcome: e.outcome, projectId: e.projectId, note, createdById: ownerId } });
        }
        saved++;
      }
      return { saved };
    }, MAPPING_TX_OPTIONS),
  );
}

/** Xóa mềm một gán người nhận. */
export async function deletePayeeMapping(id: number, ownerId: string): Promise<void> {
  await withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockMappings(tx);
      const m = await tx.bankPayeeMapping.findUnique({ where: { id }, select: { deletedAt: true } });
      if (!m || m.deletedAt !== null) throw new Error(GONE);
      await tx.bankPayeeMapping.update({ where: { id }, data: { deletedAt: new Date() } });
    }, MAPPING_TX_OPTIONS),
  );
}

/** Xóa mềm một gán mã đối tượng. */
export async function deleteObjectCodeMapping(id: number, ownerId: string): Promise<void> {
  await withUserContext(ownerId, () =>
    prisma.$transaction(async (tx) => {
      await lockMappings(tx);
      const m = await tx.bankObjectCodeMapping.findUnique({ where: { id }, select: { deletedAt: true } });
      if (!m || m.deletedAt !== null) throw new Error(GONE);
      await tx.bankObjectCodeMapping.update({ where: { id }, data: { deletedAt: new Date() } });
    }, MAPPING_TX_OPTIONS),
  );
}

export const mappingIdOf = (value: unknown): number => {
  if (!dbId.safeParse(value).success) throw new Error(GONE);
  return value as number;
};
