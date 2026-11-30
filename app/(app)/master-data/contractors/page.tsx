import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { parseTableQuery, buildListArgs, applyDisplayOrderPage } from "@/lib/table/query-params";
import { CONTRACTOR_SPEC } from "@/lib/master-data/contractors/table-spec";
import { ContractorsClient } from "./contractors-client";

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ContractorsPage({ searchParams }: Props) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
  }

  const state = parseTableQuery(params, CONTRACTOR_SPEC);
  // Every sortable column is text, so the list is sorted in memory by the displayed value.
  const args = buildListArgs(state, CONTRACTOR_SPEC);
  const where = { ...args.where, deletedAt: null };

  const [loadedRows, total] = await Promise.all([
    prisma.contractor.findMany({ ...args, where }),
    prisma.contractor.count({ where }),
  ]);
  const rows = applyDisplayOrderPage(loadedRows, state, CONTRACTOR_SPEC);

  return (
    <Suspense>
      <ContractorsClient
        data={rows}
        total={total}
        page={state.page}
        pageSize={state.pageSize}
        searchValue={state.search ?? ""}
      />
    </Suspense>
  );
}
