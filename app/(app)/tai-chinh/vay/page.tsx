import { prisma } from "@/lib/prisma";
import { parseTableQuery, buildListArgs, applyDisplayOrderPage, type ComputedSorts } from "@/lib/table/query-params";
import { LOAN_SPEC } from "@/lib/tai-chinh/loans/table-spec";
import { serializeDecimals } from "@/lib/serialize";
import { LoanListClient } from "@/components/tai-chinh/loan-list-client";

export const dynamic = "force-dynamic";

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** "Kỳ chưa trả" is computed from the loaded payments, so it sorts in memory on the shown count. */
const LOAN_COMPUTED_SORTS: ComputedSorts<{ payments: { status: string }[] }> = {
  _pending: {
    kind: "number",
    value: (loan) => loan.payments.filter((payment) => payment.status === "pending").length,
  },
};

export default async function VayPage({ searchParams }: Props) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
  }

  const state = parseTableQuery(params, LOAN_SPEC);
  // Text/select/computed sorts load every matching loan and sort by the displayed value in
  // memory; money, rate and date sorts page in the database (all NOT NULL columns).
  const args = buildListArgs(state, LOAN_SPEC, LOAN_COMPUTED_SORTS);
  const where = { ...args.where, deletedAt: null };

  const include = { payments: { where: { deletedAt: null }, orderBy: { dueDate: "asc" as const } } };
  const [loadedLoans, total] = await Promise.all([
    prisma.loanContract.findMany({ ...args, where, include }),
    prisma.loanContract.count({ where }),
  ]);
  const loans = applyDisplayOrderPage(loadedLoans, state, LOAN_SPEC, LOAN_COMPUTED_SORTS);

  return (
    <LoanListClient
      loans={serializeDecimals(loans)}
      total={total}
      page={state.page}
      pageSize={state.pageSize}
      searchValue={state.search ?? ""}
    />
  );
}
