import type { Prisma } from "@prisma/client";

/** Compute vat + total from amount + vatPct (0.1 = 10%). */
export function computeTotals(amount: Prisma.Decimal, vatPct: Prisma.Decimal) {
  const vat = amount.times(vatPct);
  const total = amount.plus(vat);
  return { vat, total };
}
