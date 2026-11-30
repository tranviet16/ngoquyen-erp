import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { parseTableQuery, buildListArgs, applyDisplayOrderPage } from "@/lib/table/query-params";
import { ENTITY_SPEC } from "@/lib/master-data/entities/table-spec";
import { EntitiesClient } from "./entities-client";

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function EntitiesPage({ searchParams }: Props) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
  }

  const state = parseTableQuery(params, ENTITY_SPEC);
  // Text/select sorts run in memory by the displayed value; the default (createdAt) stays in the DB.
  const args = buildListArgs(state, ENTITY_SPEC);
  const where = { ...args.where, deletedAt: null };

  const [loadedRows, total] = await Promise.all([
    prisma.entity.findMany({ ...args, where }),
    prisma.entity.count({ where }),
  ]);
  const rows = applyDisplayOrderPage(loadedRows, state, ENTITY_SPEC);

  return (
    <Suspense>
      <EntitiesClient
        data={rows}
        total={total}
        page={state.page}
        pageSize={state.pageSize}
        searchValue={state.search ?? ""}
      />
    </Suspense>
  );
}
