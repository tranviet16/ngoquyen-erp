"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DataTable, type ColumnDef } from "@/components/data-table";
import { StatusBadge } from "@/components/ui/status-badge";
import { CrudDialog, DeleteConfirmDialog } from "@/components/master-data/crud-dialog";
import { ProjectForm } from "@/components/master-data/project-form";
import { toast } from "sonner";
import {
  createProjectAction,
  softDeleteProject,
  patchProjectAction,
} from "@/lib/master-data/project-service";
import { projectFormDefaults, saveProjectEdit, type EditableProject } from "@/components/master-data/project-edit-button";
import { type ProjectInput } from "@/lib/master-data/schemas";
import { PROJECT_SPEC, type ProjectRow } from "@/lib/master-data/projects/table-spec";
import { formatNumber } from "@/lib/utils/format";
import {
  toNamedOption,
  useOptionsWithCreated,
  useQuickCreate,
} from "@/components/master-data/quick-create/quick-create-provider";

type EntityOption = { id: number; name: string };
type ProjectListRow = ProjectRow & EditableProject & { entityId: number | null };

/**
 * Cột "Chủ thể" (sửa nhanh bằng select). Chủ thể là nguồn suy Chủ thể cho công nợ vật tư; server
 * từ chối đổi khi công trình đã có dữ liệu vật tư (gán lần đầu luôn được).
 */
function entityColumn(
  entities: EntityOption[],
  onCreateOption?: ColumnDef<Record<string, unknown>>["onCreateOption"],
): ColumnDef<Record<string, unknown>> {
  const names = new Map(entities.map((e) => [e.id, e.name]));
  return {
    key: "entityId",
    // Sorted on the server by the entity name the cell shows (PROJECT_SPEC "entity.name").
    sortKey: "entity.name",
    header: "Chủ thể",
    className: "w-[200px]",
    editable: true,
    editKind: "select",
    editOptions: entities.map((e) => ({ id: String(e.id), name: e.name })),
    onCreateOption,
    parseEdit: (raw) => (raw === "" ? null : Number(raw)),
    render: (row) => {
      const id = typeof row.entityId === "number" ? row.entityId : null;
      // Màu hổ phách: công trình chưa có Chủ thể thì công nợ vật tư không ghi sổ được — cần gán.
      if (id == null) return <span className="text-amber-700 dark:text-amber-400">Chưa gán</span>;
      return names.get(id) ?? `#${id}`;
    },
  };
}

const PROJECT_COLUMNS: ColumnDef<Record<string, unknown>>[] = [
  {
    key: "code",
    header: "Mã DA",
    kind: "text",
    className: "w-[100px] font-mono",
    sortable: true,
    filterable: true,
    editable: true,
    editKind: "text",
  },
  {
    key: "name",
    header: "Tên dự án",
    kind: "text",
    sortable: true,
    filterable: true,
    editable: true,
    editKind: "text",
  },
  { key: "ownerInvestor", header: "Chủ đầu tư" },
  {
    key: "status",
    header: "Trạng thái",
    kind: "select",
    className: "w-[160px]",
    sortable: true,
    filterable: true,
    editable: true,
    editKind: "select",
    editOptions: [
      { id: "active", name: "Đang thi công" },
      { id: "completed", name: "Hoàn thành" },
      { id: "paused", name: "Tạm dừng" },
    ],
    filterOptions: [
      { id: "active", name: "Đang thi công" },
      { id: "completed", name: "Hoàn thành" },
      { id: "paused", name: "Tạm dừng" },
    ],
    render: (row) => <StatusBadge status={row.status as string} />,
  },
  {
    key: "_count",
    kind: "number",
    sortKey: "categories._count",
    filterable: false,
    header: "Hạng mục",
    className: "w-[100px]",
    align: "right",
    render: (row) => {
      const cnt = row._count as { categories: number };
      return formatNumber(cnt?.categories ?? 0);
    },
  },
];

interface ProjectsClientProps {
  data: ProjectListRow[];
  entities: EntityOption[];
  total: number;
  page: number;
  pageSize: number;
  searchValue: string;
}

export function ProjectsClient({ data, entities: baseEntities, total, page, pageSize, searchValue }: ProjectsClientProps) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<ProjectListRow | null>(null);
  const [, startTransition] = useTransition();
  const entities = useOptionsWithCreated("entity", baseEntities, toNamedOption);
  const { enabled: canQuickCreate, request: requestQuickCreate } = useQuickCreate();
  // Chèn "Chủ thể" sau "Chủ đầu tư".
  const columns = useMemo(() => {
    const at = PROJECT_COLUMNS.findIndex((c) => c.key === "ownerInvestor") + 1;
    const createEntity = canQuickCreate
      ? () => requestQuickCreate("entity").then((r) => (r ? { id: String(r.id), name: r.name } : null))
      : undefined;
    return [...PROJECT_COLUMNS.slice(0, at), entityColumn(entities, createEntity), ...PROJECT_COLUMNS.slice(at)];
  }, [entities, canQuickCreate, requestQuickCreate]);

  // Lỗi (vd. trùng mã) hiện trên toast và giữ hộp thoại mở để sửa tiếp.
  async function handleCreate(input: ProjectInput) {
    const result = await createProjectAction(input);
    if (!result.ok) {
      toast.error(result.message);
      return;
    }
    setCreateOpen(false);
    startTransition(() => router.refresh());
  }

  async function handleEdit(input: ProjectInput) {
    if (!editTarget) return;
    if (!(await saveProjectEdit(editTarget.id, input))) return;
    setEditTarget(null);
    startTransition(() => router.refresh());
  }

  async function handleDelete(id: number) {
    await softDeleteProject(id);
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dự án</h1>
          <p className="text-sm text-muted-foreground mt-1">Danh sách dự án xây dựng</p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="gap-1.5">
          <Plus className="size-4" aria-hidden="true" />
          Thêm dự án
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={data as unknown as Record<string, unknown>[]}
        total={total}
        page={page}
        pageSize={pageSize}
        searchValue={searchValue}
        searchPlaceholder="Tìm theo mã hoặc tên..."
        resourceSpec={PROJECT_SPEC}
        onCellEdit={async (row, key, value) => {
          const project = row as unknown as ProjectListRow;
          const patchValue = key === "entityId" ? (typeof value === "number" ? value : null) : value;
          // Kết quả mang lý do từ chối (trùng mã, đã có dữ liệu vật tư…) để ô hiện đúng trên toast.
          const result = await patchProjectAction(project.id, { [key]: patchValue });
          if (!result.ok) throw new Error(result.message);
        }}
        onRowClick={(row) => router.push(`/master-data/projects/${(row as unknown as ProjectRow).id}`)}
        actionColumn={(row) => {
          const project = row as unknown as ProjectRow;
          return (
            <div className="flex gap-1">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setEditTarget(row as unknown as ProjectListRow)}
              >
                Sửa
              </Button>
              <DeleteConfirmDialog
                itemName={project.name}
                onConfirm={() => handleDelete(project.id)}
                trigger={
                  <Button variant="outline" size="sm" className="text-destructive hover:text-destructive">
                    Xóa
                  </Button>
                }
              />
            </div>
          );
        }}
      />

      <CrudDialog title="Thêm dự án" open={createOpen} onOpenChange={setCreateOpen}>
        <ProjectForm requireEntity onSubmit={handleCreate} />
      </CrudDialog>

      <CrudDialog
        title="Sửa dự án"
        open={!!editTarget}
        onOpenChange={(o) => !o && setEditTarget(null)}
      >
        {editTarget && (
          <ProjectForm defaultValues={projectFormDefaults(editTarget)} onSubmit={handleEdit} />
        )}
      </CrudDialog>
    </div>
  );
}
