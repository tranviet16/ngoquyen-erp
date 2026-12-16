/**
 * Chặn ghi tay một khoản thanh toán lặp lại khoản đã ghi từ sổ ngân hàng khi người nhập chưa xác nhận (luật ở
 * `bank-payment-repeat.ts`). Đội nhập tay sau ngày chuyển tiền nhiều ngày tới vài tuần, nên khoản đã ghi theo lô từ sổ
 * ngân hàng dễ bị nhập thêm lần nữa, làm nợ NCC giảm hai lần.
 *
 * Phải gọi dưới khoá NCC, trong transaction sẽ ghi, và TRƯỚC khi ghi: ghi lô ngân hàng giữ cùng khoá nên không chen
 * giữa được, và audit tự động không quay lui theo transaction nên không được ghi rồi mới từ chối.
 */

import "server-only";
import type { Prisma } from "@prisma/client";
import type { prisma } from "@/lib/prisma";
import { toBusinessDateUtc } from "@/lib/ledger/business-date";
import {
  BANK_REPEAT_WINDOW_DAYS, BankPaymentRepeatError, MAX_LISTED_REPEATS, describeBankRepeats, newBankRepeats,
  type BankPaymentRow, type BankRepeat, type ManualPaymentWrite, type PaymentFacts,
} from "./bank-payment-repeat";

const DAY_MS = 86_400_000;

export type BankRepeatClient = Pick<typeof prisma, "bankPaymentLink" | "project">;

type Money = Prisma.Decimal | number | string;
const vnd = (x: Money): number => Math.round(Number(x));
const dayOf = (date: Date): number => toBusinessDateUtc(date).getTime() / DAY_MS;

/** Số liệu để so của một dòng sổ vật tư (đang có hoặc sắp ghi); không phải `thanh_toan` thì null. */
export function paymentFactsOf(row: {
  transactionType: string; partyId: number; date: Date; totalTt: Money; totalHd: Money;
}): PaymentFacts | null {
  if (row.transactionType !== "thanh_toan") return null;
  return { supplierId: row.partyId, day: dayOf(row.date), tt: vnd(row.totalTt), hd: vnd(row.totalHd) };
}

/**
 * Dòng sổ còn sống ghi từ sổ ngân hàng, của các NCC và quanh các ngày sắp ghi, theo số liệu SAU lần ghi này. Dòng ngân hàng
 * nằm trong chính lần ghi (`ownIds`) được lấy theo id, không theo chỗ cũ của nó: nếu không, dời ngày xa hay đổi NCC sẽ
 * làm nó bị coi là dòng nhập tay.
 */
async function loadBankPaymentRows(
  client: BankRepeatClient, writes: readonly ManualPaymentWrite[],
): Promise<{ bankRows: BankPaymentRow[]; ownIds: Set<number> }> {
  const afters = writes.flatMap((w) => w.after ?? []);
  const days = afters.map((a) => a.day);
  const edits = new Map(writes.flatMap((w) => (w.id === null ? [] : [[w.id, w] as const])));
  const links = await client.bankPaymentLink.findMany({
    where: {
      releasedAt: null,
      OR: [
        { ledgerTransactionId: { in: [...edits.keys()] } },
        {
          ledgerTransaction: {
            ledgerType: "material", transactionType: "thanh_toan", deletedAt: null,
            partyId: { in: [...new Set(afters.map((a) => a.supplierId))] },
            date: {
              gte: new Date((Math.min(...days) - BANK_REPEAT_WINDOW_DAYS) * DAY_MS),
              lt: new Date((Math.max(...days) + BANK_REPEAT_WINDOW_DAYS + 1) * DAY_MS),
            },
          },
        },
      ],
    },
    select: {
      batchId: true,
      ledgerTransaction: {
        select: { id: true, transactionType: true, partyId: true, projectId: true, date: true, totalTt: true, totalHd: true },
      },
    },
    orderBy: { ledgerTransactionId: "asc" },
  });
  const ownIds = new Set(links.flatMap((l) => (edits.has(l.ledgerTransaction.id) ? [l.ledgerTransaction.id] : [])));
  if (links.length === 0) return { bankRows: [], ownIds };
  const projects = await client.project.findMany({
    where: { id: { in: [...new Set(links.flatMap((l) => l.ledgerTransaction.projectId ?? []))] } },
    select: { id: true, code: true },
  });
  const codeOf = new Map(projects.map((p) => [p.id, p.code]));
  const bankRows = links.flatMap(({ batchId, ledgerTransaction: t }) => {
    const edit = edits.get(t.id);
    const facts = edit ? edit.after : paymentFactsOf(t);
    return facts ? [{ ...facts, ledgerId: t.id, batchId, projectCode: t.projectId === null ? null : codeOf.get(t.projectId) ?? null }] : [];
  });
  return { bankRows, ownIds };
}

/**
 * Ném `BankPaymentRepeatError` khi có khoản ngân hàng bị lặp mà chưa nằm trong `confirmed` (id dòng sổ người nhập đã
 * xem và xác nhận). Lỗi chỉ mang đúng các khoản nêu trong câu hỏi; phần chưa liệt kê hết và khoản ngân hàng ghi thêm sau
 * lúc xác nhận bị hỏi ở lần ghi lại. Sửa chính dòng ngân hàng thì không hỏi.
 */
export async function assertNoBankRepeat(
  client: BankRepeatClient, writes: readonly ManualPaymentWrite[], confirmed: readonly number[] = [],
): Promise<void> {
  if (writes.every((w) => w.after === null)) return;
  const { bankRows, ownIds } = await loadBankPaymentRows(client, writes);
  const seen = new Set(confirmed);
  const repeats = new Map<number, BankRepeat>();
  writes.forEach((write, i) => {
    if (write.id !== null && ownIds.has(write.id)) return;
    for (const bank of newBankRepeats(write, bankRows)) {
      if (seen.has(bank.ledgerId)) continue;
      const repeat = repeats.get(bank.ledgerId);
      if (repeat) repeat.rowNos.push(i + 1);
      else repeats.set(bank.ledgerId, { bank, rowNos: [i + 1] });
    }
  });
  if (repeats.size === 0) return;
  const listed = [...repeats.values()].slice(0, MAX_LISTED_REPEATS);
  throw new BankPaymentRepeatError(
    describeBankRepeats(listed, writes.length === 1 ? writes[0].after : null, repeats.size - listed.length),
    listed.map((r) => r.bank.ledgerId),
  );
}
