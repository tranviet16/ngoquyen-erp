import { Suspense } from "react";
import { prisma } from "@/lib/prisma";
import { parseTableQuery, buildListArgs, applyDisplayOrderPage } from "@/lib/table/query-params";
import { PROJECT_COMPUTED_SORTS, PROJECT_SPEC } from "@/lib/master-data/projects/table-spec";
import { serializeDecimal } from "@/lib/utils/serialize-decimal";
import { ProjectsClient } from "./projects-client";

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function ProjectsPage({ searchParams }: Props) {
  const sp = await searchParams;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
  }

  const state = parseTableQuery(params, PROJECT_SPEC);
  // Text/select columns and the live-category count sort in memory by the displayed value.
  const args = buildListArgs(state, PROJECT_SPEC, PROJECT_COMPUTED_SORTS);
  const where = { ...args.where, deletedAt: null };

  const [loadedRows, total, entities] = await Promise.all([
    prisma.project.findMany({
      ...args,
      where,
      include: {
        _count: { select: { categories: { where: { deletedAt: null } } } },
        entity: { select: { name: true } },
      },
    }),
    prisma.project.count({ where }),
    // Danh sách Chủ thể cho cột "Chủ thể" (sửa nhanh).
    prisma.entity.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  const rows = applyDisplayOrderPage(loadedRows, state, PROJECT_SPEC, PROJECT_COMPUTED_SORTS);

  return (
    <Suspense>
      <ProjectsClient
        // serializeDecimal đổi cả kiểu Decimal → number, để giá trị hợp đồng điền sẵn vào form Sửa.
        data={serializeDecimal(rows)}
        entities={entities}
        total={total}
        page={state.page}
        pageSize={state.pageSize}
        searchValue={state.search ?? ""}
      />
    </Suspense>
  );
}
