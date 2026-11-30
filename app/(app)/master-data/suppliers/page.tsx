import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { parseTableQuery, buildListArgs, applyDisplayOrderPage } from "@/lib/table/query-params";
import { SUPPLIER_SPEC } from "@/lib/master-data/suppliers/table-spec";
import { SuppliersClient } from "./suppliers-client";

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function SuppliersPage({ searchParams }: Props) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
  }

  const state = parseTableQuery(params, SUPPLIER_SPEC);
  // Every sortable column is text/select, so the list is sorted in memory by the displayed value.
  const args = buildListArgs(state, SUPPLIER_SPEC);
  const where = { ...args.where, deletedAt: null };

  const [loadedRows, total] = await Promise.all([
    prisma.supplier.findMany({ ...args, where }),
    prisma.supplier.count({ where }),
  ]);
  const rows = applyDisplayOrderPage(loadedRows, state, SUPPLIER_SPEC);

  return (
    <Suspense>
      <SuppliersClient
        data={rows}
        total={total}
        page={state.page}
        pageSize={state.pageSize}
        searchValue={state.search ?? ""}
      />
    </Suspense>
  );
}
