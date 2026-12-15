"use client";

/**
 * Lưu các gán đã tick của bảng cặp qua hai server action có sẵn, mỗi lần ≤ `MAX_MAPPING_ENTRIES` gán (server từ chối
 * cả lần lưu lớn hơn). Người nhận trước rồi tới mã; một lần lưu lỗi thì dừng, các lần trước đó đã lưu.
 */

import { saveBankObjectCodeMappings, saveBankPayeeMappings } from "@/lib/hop-tep-ai/bank-reconcile/bank-reconcile-actions";
import { MAX_MAPPING_ENTRIES } from "@/lib/hop-tep-ai/bank-reconcile/payee-normalize";
import type { codeEntryOf, payeeEntryOf } from "./bank-mapping-saved";

type PayeeEntries = readonly ReturnType<typeof payeeEntryOf>[];
type CodeEntries = readonly ReturnType<typeof codeEntryOf>[];

function batchesOf<T>(items: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += MAX_MAPPING_ENTRIES) out.push(items.slice(i, i + MAX_MAPPING_ENTRIES));
  return out;
}

export interface SaveOutcome {
  savedPayees: number;
  savedCodes: number;
  /** Lỗi của lần lưu dừng giữa chừng; null khi lưu hết. */
  error: string | null;
}

export async function saveMappingBatches(itemId: number, payees: PayeeEntries, codes: CodeEntries): Promise<SaveOutcome> {
  const outcome: SaveOutcome = { savedPayees: 0, savedCodes: 0, error: null };
  for (const batch of batchesOf(payees)) {
    const res = await saveBankPayeeMappings(itemId, batch);
    if (!res.ok) return { ...outcome, error: res.message };
    outcome.savedPayees += batch.length;
  }
  for (const batch of batchesOf(codes)) {
    const res = await saveBankObjectCodeMappings(itemId, batch);
    if (!res.ok) return { ...outcome, error: res.message };
    outcome.savedCodes += batch.length;
  }
  return outcome;
}
