"use client";

import { Fragment, useMemo, useState, useTransition, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  approveItemAction,
  bulkApproveAsRequestedAction,
  closeRoundAction,
  deleteItemAction,
  rejectItemAction,
  rejectRoundAction,
  submitRoundAction,
  upsertItemAction,
  refreshAllItemBalancesAction,
} from "../../actions";
import type { RoundStatus } from "@/lib/payment/payment-service";
import {
  postsToMaterialLedger,
  supplierKindForCategory,
  type PaymentCategory,
} from "@/lib/payment/payment-category";
import type { SupplierKind } from "@/lib/master-data/supplier-kind";
import { CATEGORY_LABEL } from "../round-list-client";
import { SortableTableHead } from "@/components/sortable-table/sortable-table-head";
import { useSortableRows } from "@/components/sortable-table/use-sortable-rows";
import { BUSINESS_TIME_ZONE } from "@/lib/ledger/business-date";

const STATUS_LABEL: Record<RoundStatus, string> = {
  draft: "Nháp",
  submitted: "Đã gửi",
  approved: "Đã duyệt",
  rejected: "Từ chối",
  closed: "Đã đóng",
};

function fmt(n: unknown) {
  if (n === null || n === undefined) return "—";
  return Number(n as never).toLocaleString("vi-VN");
}

interface Entity {
  id: number;
  name: string;
}
interface Supplier {
  id: number;
  name: string;
}
interface Project {
  id: number;
  code: string;
  name: string;
  /** Chủ thể sở hữu công trình — dòng vật tư / nhân công lấy Chủ thể theo đây. */
  entityId?: number | null;
}
type Decimalish = string | number | { toString(): string };

interface Item {
  id: number;
  supplierId: number;
  entityId: number;
  entity: { id: number; name: string };
  projectId: number | null;
  category: string;
  congNo: Decimalish;
  luyKe: Decimalish;
  soDeNghi: Decimalish;
  soDuyet: Decimalish | null;
  approvedAt: Date | null;
  balancesRefreshedAt: Date | null;
  note: string | null;
  supplier: { id: number; name: string };
  project: { id: number; code: string; name: string } | null;
  approvedBy: { id: string; name: string } | null;
}
interface Round {
  id: number;
  departmentId: number | null;
  month: string;
  sequence: number;
  status: string;
  note: string | null;
  createdBy: { id: string; name: string } | null;
  approvedBy: { id: string; name: string } | null;
  items: Item[];
}

interface Props {
  round: Round;
  entities: Entity[];
  suppliers: Supplier[];
  projects: Project[];
  isAdmin: boolean;
  canCreateItem: boolean;
  canEdit: boolean;
  canApprove: boolean;
  canClose: boolean;
}

// ── Cascade helpers ──────────────────────────────────────────────────────────

/**
 * Sổ để gợi ý công trình / NCC: dòng vật tư và nhân công đều đọc sổ vật tư (công nợ NCC, kể cả NCC
 * loại nhân công, nằm ở đó; sổ "labor" thuộc tổ đội). Dịch vụ / khác không có sổ: mọi lựa chọn.
 */
function categoryToLedgerType(c: PaymentCategory): "material" | "all" {
  return postsToMaterialLedger(c) ? "material" : "all";
}

/**
 * Dòng vật tư / nhân công thuộc công nợ vật tư theo cặp NCC × công trình: bắt buộc công trình,
 * Chủ thể luôn = Chủ thể của công trình (server cũng thay lại khi lưu). Trả null khi chưa chọn
 * công trình hoặc công trình chưa gán Chủ thể.
 */
function projectEntityId(projects: Project[], projectId: number | null): number | null {
  if (projectId == null) return null;
  return projects.find((p) => p.id === projectId)?.entityId ?? null;
}

/** Thông báo chặn lưu dòng vật tư / nhân công (null = hợp lệ). */
function materialScopeError(projects: Project[], projectId: number | null): string | null {
  if (projectId == null) return "Dòng vật tư / nhân công bắt buộc chọn công trình";
  if (projectEntityId(projects, projectId) == null) {
    return "Công trình chưa gán Chủ thể — gán ở Master data > Dự án";
  }
  return null;
}

function MaterialScopeHint({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="mt-1 text-xs text-destructive">{message}</p>;
}

async function fetchCascadeProjects(
  entityId: number,
  ledgerType: "material" | "all",
  signal: AbortSignal
): Promise<Project[]> {
  const lt = ledgerType === "all" ? "material" : ledgerType;
  const res = await fetch(
    `/api/cong-no/cascade-projects?entityIds=${entityId}&ledgerType=${lt}`,
    { signal }
  );
  if (!res.ok) return [];
  const data = await res.json() as { projects?: Project[] };
  return data.projects ?? [];
}

async function fetchCascadeSuppliers(
  entityId: number,
  projectId: number | null,
  ledgerType: "material" | "all",
  supplierKind: SupplierKind | null,
  departmentId: number | null,
  signal: AbortSignal
): Promise<Supplier[]> {
  const params = new URLSearchParams({
    ledgerType,
    entityId: String(entityId),
    departmentId: String(departmentId ?? ""),
  });
  if (projectId !== null) params.set("projectId", String(projectId));
  // Dòng vật tư chỉ gợi ý NCC loại vật tư, dòng nhân công chỉ NCC loại nhân công.
  if (supplierKind) params.set("supplierKind", supplierKind);
  const res = await fetch(`/api/thanh-toan/cascade-suppliers?${params}`, { signal });
  if (!res.ok) return [];
  const data = await res.json() as { suppliers?: Supplier[] };
  return data.suppliers ?? [];
}

// ── Main client component ────────────────────────────────────────────────────

export function RoundDetailClient({
  round,
  entities,
  suppliers,
  projects,
  isAdmin,
  canCreateItem,
  canEdit,
  canApprove,
  canClose,
}: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const sortColumns = useMemo(() => ({
    category: { accessor: (item: Item) => CATEGORY_LABEL[item.category as PaymentCategory], kind: "text" as const },
    entity: { accessor: (item: Item) => item.entity.name, kind: "text" as const },
    project: { accessor: (item: Item) => item.project ? `${item.project.code} - ${item.project.name}` : null, kind: "text" as const },
    supplier: { accessor: (item: Item) => item.supplier.name, kind: "text" as const },
    debt: { accessor: (item: Item) => item.congNo.toString(), kind: "currency" as const },
    cumulative: { accessor: (item: Item) => item.luyKe.toString(), kind: "currency" as const },
    refreshed: { accessor: (item: Item) => item.balancesRefreshedAt, kind: "date" as const },
    requested: { accessor: (item: Item) => item.soDeNghi.toString(), kind: "currency" as const },
    approved: { accessor: (item: Item) => item.soDuyet?.toString(), kind: "currency" as const },
    note: { accessor: (item: Item) => item.note, kind: "text" as const },
  }), []);
  const itemSort = useSortableRows(round.items, sortColumns);

  const canSubmit = canEdit && round.items.length > 0;

  // Table: Loại | STT | Chủ thể | Công trình | NCC | Công nợ | Luỹ kế | Cập nhật | Số đề nghị | Số duyệt | Ghi chú | Actions
  const COL_COUNT = 12;

  function onSubmitRound() {
    if (!confirm("Gửi đợt này lên duyệt?")) return;
    startTransition(async () => {
      try {
        await submitRoundAction(round.id);
        toast.success("Đã gửi");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function onBulkApprove() {
    const remaining = round.items.filter((i) => !i.approvedAt).length;
    if (!confirm(`Duyệt tất cả ${remaining} dòng theo đề xuất?`)) return;
    startTransition(async () => {
      try {
        await bulkApproveAsRequestedAction(round.id);
        toast.success("Đã duyệt toàn bộ");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function onRejectRound() {
    const reason = prompt("Lý do từ chối:");
    if (!reason) return;
    startTransition(async () => {
      try {
        await rejectRoundAction(round.id, reason);
        toast.success("Đã từ chối đợt");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function onClose() {
    if (!confirm("Đóng đợt? Sau khi đóng không sửa được nữa.")) return;
    startTransition(async () => {
      try {
        await closeRoundAction(round.id);
        toast.success("Đã đóng đợt");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function onRefreshAllBalances() {
    if (!confirm("Cập nhật lại congNo/luyKe của tất cả items theo ledger hiện tại?")) return;
    startTransition(async () => {
      try {
        await refreshAllItemBalancesAction(round.id);
        toast.success("Đã cập nhật số dư");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">
          Đợt #{round.sequence} — Tháng {round.month}
        </h1>
        <StatusBadge status={round.status} label={STATUS_LABEL[round.status as RoundStatus]} />
      </div>

      <div className="grid grid-cols-1 gap-2 rounded-md border bg-card p-3 text-sm md:grid-cols-3">
        <div>
          <span className="text-muted-foreground">Người lập:</span>{" "}
          <strong>{round.createdBy?.name ?? "—"}</strong>
        </div>
        <div>
          <span className="text-muted-foreground">Người duyệt:</span>{" "}
          <strong>{round.approvedBy?.name ?? "—"}</strong>
        </div>
        <div>
          <span className="text-muted-foreground">Ghi chú:</span> {round.note ?? "—"}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {canSubmit && (
          <Button onClick={onSubmitRound} disabled={pending}>
            Gửi duyệt
          </Button>
        )}
        {canApprove && (
          <Fragment>
            <Button onClick={onBulkApprove} disabled={pending}>
              Duyệt tất cả = đề xuất
            </Button>
            <Button variant="outline" onClick={onRejectRound} disabled={pending}>
              Từ chối đợt
            </Button>
          </Fragment>
        )}
        {canClose && (
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Đóng đợt
          </Button>
        )}
        {canEdit && (
          <Button variant="outline" onClick={onRefreshAllBalances} disabled={pending}>
            Cập nhật số dư
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="min-w-[900px] w-full text-sm">
          <thead className="bg-muted/50 text-xs uppercase">
            <tr>
              <SortableTableHead column="category" label="Loại" sort={itemSort.sort} onToggle={itemSort.toggleSort} className="sticky left-0 bg-muted/50" />
              <th className="px-2 py-2 text-left">STT</th>
              <SortableTableHead column="entity" label="Chủ thể" sort={itemSort.sort} onToggle={itemSort.toggleSort} />
              <SortableTableHead column="project" label="Công trình" sort={itemSort.sort} onToggle={itemSort.toggleSort} />
              <SortableTableHead column="supplier" label="NCC" sort={itemSort.sort} onToggle={itemSort.toggleSort} />
              <SortableTableHead column="debt" label="Công nợ" sort={itemSort.sort} onToggle={itemSort.toggleSort} align="right" />
              <SortableTableHead column="cumulative" label="Luỹ kế" sort={itemSort.sort} onToggle={itemSort.toggleSort} align="right" />
              <SortableTableHead column="refreshed" label="Cập nhật SĐ" sort={itemSort.sort} onToggle={itemSort.toggleSort} />
              <SortableTableHead column="requested" label="Số đề nghị" sort={itemSort.sort} onToggle={itemSort.toggleSort} align="right" />
              <SortableTableHead column="approved" label="Số duyệt" sort={itemSort.sort} onToggle={itemSort.toggleSort} align="right" />
              <SortableTableHead column="note" label="Ghi chú" sort={itemSort.sort} onToggle={itemSort.toggleSort} />
              <th className="px-2 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {itemSort.sortedRows.map((item, idx) => (
              <ItemRow
                key={item.id}
                idx={idx + 1}
                item={item}
                roundId={round.id}
                departmentId={round.departmentId}
                roundStatus={round.status}
                entities={entities}
                suppliers={suppliers}
                projects={projects}
                canEdit={canEdit}
                canApprove={canApprove}
                isAdmin={isAdmin}
              />
            ))}
            {round.items.length === 0 && (
              <tr>
                <td colSpan={COL_COUNT} className="px-2 py-4 text-center text-muted-foreground">
                  Chưa có dòng nào.
                </td>
              </tr>
            )}
            {canCreateItem && (
              <NewItemRow
                roundId={round.id}
                departmentId={round.departmentId}
                entities={entities}
                suppliers={suppliers}
                projects={projects}
                nextIdx={round.items.length + 1}
                isAdmin={isAdmin}
              />
            )}
          </tbody>
          <tfoot className="bg-muted/30 text-sm font-medium">
            <tr>
              <td colSpan={8} className="px-2 py-2 text-right">
                Tổng
              </td>
              <td className="px-2 py-2 text-right">
                {fmt(round.items.reduce((s, i) => s + Number(i.soDeNghi), 0))}
              </td>
              <td className="px-2 py-2 text-right">
                {fmt(round.items.reduce((s, i) => s + Number(i.soDuyet ?? 0), 0))}
              </td>
              <td colSpan={2}></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

// ── ItemRow ──────────────────────────────────────────────────────────────────

function ItemRow({
  idx,
  item,
  roundId,
  departmentId,
  roundStatus,
  entities,
  suppliers,
  projects,
  canEdit,
  canApprove,
  isAdmin,
}: {
  idx: number;
  item: Item;
  roundId: number;
  departmentId: number | null;
  roundStatus: string;
  entities: Entity[];
  suppliers: Supplier[];
  projects: Project[];
  canEdit: boolean;
  canApprove: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [entityId, setEntityId] = useState(item.entityId);
  const [projectId, setProjectId] = useState<number | null>(item.projectId);
  const [supplierId, setSupplierId] = useState(item.supplierId);
  const [category, setCategory] = useState<PaymentCategory>(item.category as PaymentCategory);
  const [congNoInput, setCongNoInput] = useState(Number(item.congNo));
  const [luyKeInput, setLuyKeInput] = useState(Number(item.luyKe));
  const [soDeNghi, setSoDeNghi] = useState(Number(item.soDeNghi));
  const [note, setNote] = useState(item.note ?? "");
  const [override, setOverride] = useState(false);
  const [bypassCascade, setBypassCascade] = useState(false);
  const [soDuyetInput, setSoDuyetInput] = useState<number>(
    item.soDuyet !== null ? Number(item.soDuyet) : Number(item.soDeNghi)
  );

  // Cascade state — dòng vật tư / nhân công chọn công trình trước (mọi công trình), Chủ thể suy theo công trình.
  const [availableProjects, setAvailableProjects] = useState<Project[]>(
    postsToMaterialLedger(item.category) ? projects : item.project ? [item.project] : []
  );
  const [availableSuppliers, setAvailableSuppliers] = useState<Supplier[]>([item.supplier]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [loadingSuppliers, setLoadingSuppliers] = useState(false);
  const [suppliersFetched, setSuppliersFetched] = useState(false);
  const abortProjects = useRef<AbortController | null>(null);
  const abortSuppliers = useRef<AbortController | null>(null);

  // Cleanup pending fetches on unmount
  useEffect(() => () => {
    abortProjects.current?.abort();
    abortSuppliers.current?.abort();
  }, []);

  const ledgerType = categoryToLedgerType(category);

  function doFetchProjects(eid: number, lt: "material" | "all") {
    if (lt === "all") {
      // dich_vu/khac: no cascade — use full projects prop
      setAvailableProjects(projects);
      return;
    }
    abortProjects.current?.abort();
    const ctrl = new AbortController();
    abortProjects.current = ctrl;
    setLoadingProjects(true);
    fetchCascadeProjects(eid, lt, ctrl.signal)
      .then((ps) => { setAvailableProjects(ps); })
      .catch(() => { /* aborted — ignore */ })
      .finally(() => { setLoadingProjects(false); });
  }

  function doFetchSuppliers(eid: number, pid: number | null, cat: PaymentCategory) {
    const lt = categoryToLedgerType(cat);
    if (bypassCascade || lt === "all") {
      setAvailableSuppliers(suppliers);
      setSuppliersFetched(true);
      return;
    }
    abortSuppliers.current?.abort();
    const ctrl = new AbortController();
    abortSuppliers.current = ctrl;
    setLoadingSuppliers(true);
    setSuppliersFetched(false);
    fetchCascadeSuppliers(eid, pid, lt, supplierKindForCategory(cat), departmentId, ctrl.signal)
      .then((ss) => { setAvailableSuppliers(ss); setSuppliersFetched(true); })
      .catch(() => { /* aborted — ignore */ })
      .finally(() => { setLoadingSuppliers(false); });
  }

  function handleEntityChange(eid: number) {
    setEntityId(eid);
    setProjectId(null);
    setSupplierId(0);
    setSuppliersFetched(false);
    doFetchProjects(eid, ledgerType);
  }

  function handleProjectChange(pid: number | null) {
    setProjectId(pid);
    setSupplierId(0);
    if (postsToMaterialLedger(category)) {
      const eid = projectEntityId(projects, pid);
      if (eid == null) {
        setAvailableSuppliers([]);
        setSuppliersFetched(false);
        return;
      }
      setEntityId(eid);
      doFetchSuppliers(eid, pid, category);
      return;
    }
    doFetchSuppliers(entityId, pid, category);
  }

  function handleCategoryChange(cat: PaymentCategory) {
    // Đổi sang loại có lọc NCC khác (vật tư ↔ nhân công): NCC đang chọn có thể không thuộc danh sách
    // mới — bỏ chọn để người dùng chọn lại, trừ khi đang "bỏ cascade" (danh sách là mọi NCC).
    const nextKind = supplierKindForCategory(cat);
    if (!bypassCascade && nextKind && nextKind !== supplierKindForCategory(category)) {
      setSupplierId(0);
    }
    setCategory(cat);
    if (postsToMaterialLedger(cat)) {
      setAvailableProjects(projects);
      const eid = projectEntityId(projects, projectId);
      if (eid != null) {
        setEntityId(eid);
        doFetchSuppliers(eid, projectId, cat);
      }
      return;
    }
    if (entityId && projectId !== undefined) {
      doFetchSuppliers(entityId, projectId, cat);
    }
  }

  function handleBypassChange(checked: boolean) {
    setBypassCascade(checked);
    if (checked) {
      abortSuppliers.current?.abort();
      setAvailableSuppliers(suppliers);
      setSuppliersFetched(true);
    } else {
      doFetchSuppliers(entityId, projectId, category);
    }
  }

  // pristine baseline — refresh re-syncs only if user hasn't edited
  const pristine = useRef({
    entityId: item.entityId,
    supplierId: item.supplierId,
    projectId: item.projectId,
    category: item.category,
    congNo: Number(item.congNo),
    luyKe: Number(item.luyKe),
    soDeNghi: Number(item.soDeNghi),
    note: item.note ?? "",
  });
  useEffect(() => {
    const p = pristine.current;
    const matches =
      entityId === p.entityId &&
      supplierId === p.supplierId &&
      projectId === p.projectId &&
      category === p.category &&
      congNoInput === p.congNo &&
      luyKeInput === p.luyKe &&
      soDeNghi === p.soDeNghi &&
      note === p.note;
    if (matches) {
      setEntityId(item.entityId);
      setSupplierId(item.supplierId);
      setProjectId(item.projectId);
      setCategory(item.category as PaymentCategory);
      setCongNoInput(Number(item.congNo));
      setLuyKeInput(Number(item.luyKe));
      setSoDeNghi(Number(item.soDeNghi));
      setNote(item.note ?? "");
      pristine.current = {
        entityId: item.entityId,
        supplierId: item.supplierId,
        projectId: item.projectId,
        category: item.category,
        congNo: Number(item.congNo),
        luyKe: Number(item.luyKe),
        soDeNghi: Number(item.soDeNghi),
        note: item.note ?? "",
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    item.id,
    item.entityId,
    item.supplierId,
    item.projectId,
    item.category,
    item.congNo,
    item.luyKe,
    item.soDeNghi,
    item.note,
  ]);

  const scopeError = postsToMaterialLedger(category) ? materialScopeError(projects, projectId) : null;

  function save() {
    if (scopeError) { toast.error(scopeError); return; }
    if (!supplierId) { toast.error("Chọn NCC"); return; }
    const savedEntityId = postsToMaterialLedger(category) ? (projectEntityId(projects, projectId) ?? entityId) : entityId;
    startTransition(async () => {
      try {
        await upsertItemAction({
          id: item.id,
          roundId,
          entityId: savedEntityId,
          supplierId,
          projectId,
          category,
          congNo: override ? congNoInput : null,
          luyKe: override ? luyKeInput : null,
          soDeNghi,
          note: note || undefined,
          override: override ? true : undefined,
        });
        toast.success("Đã lưu");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function remove() {
    if (!confirm("Xoá dòng này?")) return;
    startTransition(async () => {
      try {
        await deleteItemAction(item.id, roundId);
        toast.success("Đã xoá");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function approve(useRequested: boolean) {
    startTransition(async () => {
      try {
        await approveItemAction({
          itemId: item.id,
          roundId,
          soDuyet: useRequested ? undefined : soDuyetInput,
        });
        toast.success("Đã duyệt");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  function reject() {
    if (!confirm("Từ chối dòng này (số duyệt = 0)?")) return;
    startTransition(async () => {
      try {
        await rejectItemAction({ itemId: item.id, roundId });
        toast.success("Đã từ chối");
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  const approved = item.approvedAt !== null;
  const showApproveActions = canApprove && !approved;
  const showEmptySupplierHelp = suppliersFetched && !loadingSuppliers && availableSuppliers.length === 0 && !bypassCascade;

  return (
    <tr className="border-t align-top">
      <td className="sticky left-0 bg-background px-2 py-2">
        {canEdit ? (
          <select
            className="h-8 w-28 rounded border bg-background px-1 text-sm"
            value={category}
            onChange={(e) => handleCategoryChange(e.target.value as PaymentCategory)}
          >
            <option value="vat_tu">Vật tư</option>
            <option value="nhan_cong">Nhân công</option>
            <option value="dich_vu">Dịch vụ</option>
            <option value="khac">Khác</option>
          </select>
        ) : (
          CATEGORY_LABEL[item.category as PaymentCategory] ?? item.category
        )}
      </td>
      <td className="px-2 py-2">{idx}</td>
      <td className="px-2 py-2">
        {canEdit ? (
          <select
            className="h-8 w-36 rounded border bg-background px-1 text-sm disabled:opacity-70"
            value={entityId}
            onChange={(e) => handleEntityChange(Number(e.target.value))}
            disabled={postsToMaterialLedger(category)}
            title={postsToMaterialLedger(category) ? "Dòng vật tư / nhân công: Chủ thể theo công trình" : undefined}
          >
            {entities.map((en) => (
              <option key={en.id} value={en.id}>{en.name}</option>
            ))}
          </select>
        ) : (
          item.entity.name
        )}
      </td>
      <td className="px-2 py-2">
        {canEdit ? (
          <>
            <select
              className="h-8 w-44 rounded border bg-background px-1 text-sm"
              value={projectId ?? ""}
              onChange={(e) => handleProjectChange(e.target.value ? Number(e.target.value) : null)}
              disabled={loadingProjects || (!postsToMaterialLedger(category) && !entityId)}
            >
              <option value="">{loadingProjects ? "Đang tải..." : "—"}</option>
              {availableProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
              ))}
            </select>
            <MaterialScopeHint message={scopeError} />
          </>
        ) : item.project ? (
          `${item.project.code} — ${item.project.name}`
        ) : (
          "—"
        )}
      </td>
      <td className="px-2 py-2">
        {canEdit ? (
          <div className="space-y-1">
            <select
              className="h-8 w-40 rounded border bg-background px-1 text-sm"
              value={supplierId || ""}
              onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : 0)}
              disabled={loadingSuppliers || (!bypassCascade && !projectId)}
            >
              <option value="">{loadingSuppliers ? "Đang tải..." : "— Chọn NCC —"}</option>
              {availableSuppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            {showEmptySupplierHelp && (
              <div className="space-y-0.5">
                <p className="text-xs text-muted-foreground">
                  Không có NCC khớp — kiểm tra Chủ thể/Công trình
                </p>
              </div>
            )}
            {isAdmin && (
              <label className="flex items-center gap-1 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={bypassCascade}
                  onChange={(e) => handleBypassChange(e.target.checked)}
                  className="h-3 w-3"
                />
                Bỏ cascade (full NCC)
              </label>
            )}
          </div>
        ) : (
          item.supplier.name
        )}
      </td>
      <td className="px-2 py-2 text-right">
        {canEdit && override ? (
          <Input
            type="number"
            step="0.01"
            className="h-8 w-28 text-right"
            value={congNoInput}
            onChange={(e) => setCongNoInput(Number(e.target.value))}
          />
        ) : (
          fmt(item.congNo)
        )}
      </td>
      <td className="px-2 py-2 text-right">
        {canEdit && override ? (
          <Input
            type="number"
            step="0.01"
            className="h-8 w-28 text-right"
            value={luyKeInput}
            onChange={(e) => setLuyKeInput(Number(e.target.value))}
          />
        ) : (
          fmt(item.luyKe)
        )}
      </td>
      <td className="px-2 py-2 text-xs text-muted-foreground whitespace-nowrap">
        {item.balancesRefreshedAt
          ? new Date(item.balancesRefreshedAt).toLocaleString("vi-VN", { timeZone: BUSINESS_TIME_ZONE })
          : "—"}
      </td>
      <td className="px-2 py-2 text-right">
        {canEdit ? (
          <Input
            type="number"
            step="0.01"
            className="h-8 w-28 text-right"
            value={soDeNghi}
            onChange={(e) => setSoDeNghi(Number(e.target.value))}
          />
        ) : (
          fmt(item.soDeNghi)
        )}
      </td>
      <td className="px-2 py-2 text-right">
        {showApproveActions ? (
          <Input
            type="number"
            step="0.01"
            className="h-8 w-28 text-right"
            value={soDuyetInput}
            onChange={(e) => setSoDuyetInput(Number(e.target.value))}
          />
        ) : (
          fmt(item.soDuyet)
        )}
      </td>
      <td className="px-2 py-2">
        {canEdit ? (
          <Input
            className="h-8 w-36"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        ) : (
          item.note ?? "—"
        )}
        {approved && item.approvedBy && (
          <div className="text-xs text-muted-foreground">Duyệt bởi {item.approvedBy.name}</div>
        )}
      </td>
      <td className="px-2 py-2 space-y-1 whitespace-nowrap">
        {canEdit && (
          <div className="flex flex-wrap gap-1">
            {isAdmin && (
              <label className="flex items-center gap-1 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={override}
                  onChange={(e) => setOverride(e.target.checked)}
                  className="h-3 w-3"
                />
                Override
              </label>
            )}
            <Button size="sm" onClick={save} disabled={pending}>
              Lưu
            </Button>
            <Button size="sm" variant="outline" onClick={remove} disabled={pending}>
              Xoá
            </Button>
          </div>
        )}
        {showApproveActions && (
          <div className="flex flex-wrap gap-1">
            <Button size="sm" onClick={() => approve(true)} disabled={pending}>
              Duyệt = đề xuất
            </Button>
            <Button size="sm" variant="outline" onClick={() => approve(false)} disabled={pending}>
              Duyệt
            </Button>
            <Button size="sm" variant="outline" onClick={reject} disabled={pending}>
              Từ chối
            </Button>
          </div>
        )}
        {!canEdit && approved && (
          <StatusBadge status="approved" label="Đã duyệt" />
        )}
        {!canEdit && !approved && roundStatus !== "submitted" && roundStatus !== "draft" && (
          <span className="text-xs text-muted-foreground">—</span>
        )}
      </td>
    </tr>
  );
}

// ── NewItemRow ───────────────────────────────────────────────────────────────

function NewItemRow({
  roundId,
  departmentId,
  entities,
  suppliers,
  projects,
  nextIdx,
  isAdmin,
}: {
  roundId: number;
  departmentId: number | null;
  entities: Entity[];
  suppliers: Supplier[];
  projects: Project[];
  nextIdx: number;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [entityId, setEntityId] = useState<number | null>(null);
  const [projectId, setProjectId] = useState<number | null>(null);
  const [supplierId, setSupplierId] = useState<number | null>(null);
  const [category, setCategory] = useState<PaymentCategory>("vat_tu");
  const [soDeNghi, setSoDeNghi] = useState(0);
  const [note, setNote] = useState("");
  const [override, setOverride] = useState(false);
  const [bypassCascade, setBypassCascade] = useState(false);
  const [congNoInput, setCongNoInput] = useState(0);
  const [luyKeInput, setLuyKeInput] = useState(0);

  // Mặc định loại vat_tu: dòng vật tư / nhân công chọn công trình trước (mọi công trình), Chủ thể suy theo công trình.
  const [availableProjects, setAvailableProjects] = useState<Project[]>(projects);
  const [availableSuppliers, setAvailableSuppliers] = useState<Supplier[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(false);
  const [loadingSuppliers, setLoadingSuppliers] = useState(false);
  const [suppliersFetched, setSuppliersFetched] = useState(false);
  const abortProjects = useRef<AbortController | null>(null);
  const abortSuppliers = useRef<AbortController | null>(null);

  // Cleanup pending fetches on unmount
  useEffect(() => () => {
    abortProjects.current?.abort();
    abortSuppliers.current?.abort();
  }, []);

  const ledgerType = categoryToLedgerType(category);

  function doFetchProjects(eid: number, lt: "material" | "all") {
    if (lt === "all") {
      // dich_vu/khac: no cascade — use full projects prop
      setAvailableProjects(projects);
      return;
    }
    abortProjects.current?.abort();
    const ctrl = new AbortController();
    abortProjects.current = ctrl;
    setLoadingProjects(true);
    fetchCascadeProjects(eid, lt, ctrl.signal)
      .then((ps) => { setAvailableProjects(ps); })
      .catch(() => { /* aborted */ })
      .finally(() => { setLoadingProjects(false); });
  }

  function doFetchSuppliers(eid: number, pid: number | null, cat: PaymentCategory) {
    const lt = categoryToLedgerType(cat);
    if (bypassCascade || lt === "all") {
      setAvailableSuppliers(suppliers);
      setSuppliersFetched(true);
      return;
    }
    abortSuppliers.current?.abort();
    const ctrl = new AbortController();
    abortSuppliers.current = ctrl;
    setLoadingSuppliers(true);
    setSuppliersFetched(false);
    fetchCascadeSuppliers(eid, pid, lt, supplierKindForCategory(cat), departmentId, ctrl.signal)
      .then((ss) => { setAvailableSuppliers(ss); setSuppliersFetched(true); })
      .catch(() => { /* aborted */ })
      .finally(() => { setLoadingSuppliers(false); });
  }

  function handleEntityChange(eid: number | null) {
    setEntityId(eid);
    setProjectId(null);
    setSupplierId(null);
    setAvailableProjects([]);
    setAvailableSuppliers([]);
    setSuppliersFetched(false);
    if (eid) doFetchProjects(eid, ledgerType);
  }

  function handleProjectChange(pid: number | null) {
    setProjectId(pid);
    setSupplierId(null);
    setAvailableSuppliers([]);
    setSuppliersFetched(false);
    if (postsToMaterialLedger(category)) {
      const eid = projectEntityId(projects, pid);
      setEntityId(eid);
      if (eid != null) doFetchSuppliers(eid, pid, category);
      return;
    }
    if (entityId) doFetchSuppliers(entityId, pid, category);
  }

  function handleCategoryChange(cat: PaymentCategory) {
    setCategory(cat);
    setSupplierId(null);
    setSuppliersFetched(false);
    if (postsToMaterialLedger(cat)) {
      setAvailableProjects(projects);
      const eid = projectEntityId(projects, projectId);
      setEntityId(eid);
      if (eid != null) doFetchSuppliers(eid, projectId, cat);
      return;
    }
    if (entityId && projectId !== undefined) {
      doFetchSuppliers(entityId, projectId, cat);
    }
  }

  function handleBypassChange(checked: boolean) {
    setBypassCascade(checked);
    if (checked) {
      abortSuppliers.current?.abort();
      setAvailableSuppliers(suppliers);
      setSuppliersFetched(true);
    } else {
      if (entityId) {
        doFetchSuppliers(entityId, projectId, category);
      }
    }
  }

  const scopeError = postsToMaterialLedger(category) ? materialScopeError(projects, projectId) : null;

  function add() {
    if (scopeError) { toast.error(scopeError); return; }
    if (!entityId) { toast.error("Chọn Chủ thể"); return; }
    if (!supplierId) { toast.error("Chọn NCC"); return; }
    startTransition(async () => {
      try {
        await upsertItemAction({
          roundId,
          entityId,
          supplierId,
          projectId,
          category,
          congNo: override ? congNoInput : null,
          luyKe: override ? luyKeInput : null,
          soDeNghi,
          note: note || undefined,
          override: override ? true : undefined,
        });
        toast.success("Đã thêm");
        setEntityId(null);
        setProjectId(null);
        setSupplierId(null);
        setAvailableProjects(projects);
        setAvailableSuppliers([]);
        setSuppliersFetched(false);
        setCategory("vat_tu");
        setSoDeNghi(0);
        setNote("");
        setOverride(false);
        setBypassCascade(false);
        setCongNoInput(0);
        setLuyKeInput(0);
        router.refresh();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Lỗi");
      }
    });
  }

  const showEmptySupplierHelp = suppliersFetched && !loadingSuppliers && availableSuppliers.length === 0 && !bypassCascade;

  return (
    <tr className="border-t bg-muted/20 align-top">
      <td className="sticky left-0 bg-muted/20 px-2 py-2">
        <select
          className="h-8 w-28 rounded border bg-background px-1 text-sm"
          value={category}
          onChange={(e) => handleCategoryChange(e.target.value as PaymentCategory)}
        >
          <option value="vat_tu">Vật tư</option>
          <option value="nhan_cong">Nhân công</option>
          <option value="dich_vu">Dịch vụ</option>
          <option value="khac">Khác</option>
        </select>
      </td>
      <td className="px-2 py-2">{nextIdx}</td>
      <td className="px-2 py-2">
        <select
          className="h-8 w-36 rounded border bg-background px-1 text-sm disabled:opacity-70"
          value={entityId ?? ""}
          onChange={(e) => handleEntityChange(e.target.value ? Number(e.target.value) : null)}
          disabled={postsToMaterialLedger(category)}
          title={postsToMaterialLedger(category) ? "Dòng vật tư / nhân công: Chủ thể theo công trình" : undefined}
        >
          <option value="">{postsToMaterialLedger(category) ? "— Theo công trình —" : "— Chọn Chủ thể —"}</option>
          {entities.map((en) => (
            <option key={en.id} value={en.id}>{en.name}</option>
          ))}
        </select>
      </td>
      <td className="px-2 py-2">
        <select
          className="h-8 w-44 rounded border bg-background px-1 text-sm"
          value={projectId ?? ""}
          onChange={(e) => handleProjectChange(e.target.value ? Number(e.target.value) : null)}
          disabled={loadingProjects || (!postsToMaterialLedger(category) && !entityId)}
        >
          <option value="">{loadingProjects ? "Đang tải..." : "—"}</option>
          {availableProjects.map((p) => (
            <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
          ))}
        </select>
        {projectId != null && <MaterialScopeHint message={scopeError} />}
      </td>
      <td className="px-2 py-2">
        <div className="space-y-1">
          <select
            className="h-8 w-40 rounded border bg-background px-1 text-sm"
            value={supplierId ?? ""}
            onChange={(e) => setSupplierId(e.target.value ? Number(e.target.value) : null)}
            disabled={loadingSuppliers || (!bypassCascade && !projectId)}
          >
            <option value="">{loadingSuppliers ? "Đang tải..." : "— Chọn NCC —"}</option>
            {availableSuppliers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
          {showEmptySupplierHelp && (
            <div className="space-y-0.5">
              <p className="text-xs text-muted-foreground">
                Không có NCC khớp — kiểm tra Chủ thể/Công trình
              </p>
            </div>
          )}
          {isAdmin && (
            <label className="flex items-center gap-1 text-xs cursor-pointer select-none">
              <input
                type="checkbox"
                checked={bypassCascade}
                onChange={(e) => handleBypassChange(e.target.checked)}
                className="h-3 w-3"
              />
              Bỏ cascade (full NCC)
            </label>
          )}
        </div>
      </td>
      <td className="px-2 py-2 text-right">
        {override ? (
          <Input
            type="number"
            step="0.01"
            className="h-8 w-28 text-right"
            value={congNoInput}
            onChange={(e) => setCongNoInput(Number(e.target.value))}
          />
        ) : (
          <span className="text-xs text-muted-foreground italic">Tự tính khi lưu</span>
        )}
      </td>
      <td className="px-2 py-2 text-right">
        {override ? (
          <Input
            type="number"
            step="0.01"
            className="h-8 w-28 text-right"
            value={luyKeInput}
            onChange={(e) => setLuyKeInput(Number(e.target.value))}
          />
        ) : (
          <span className="text-xs text-muted-foreground italic">Tự tính khi lưu</span>
        )}
      </td>
      <td className="px-2 py-2 text-xs text-muted-foreground">—</td>
      <td className="px-2 py-2 text-right">
        <Input
          type="number"
          step="0.01"
          className="h-8 w-28 text-right"
          value={soDeNghi}
          onChange={(e) => setSoDeNghi(Number(e.target.value))}
        />
      </td>
      <td className="px-2 py-2 text-right">—</td>
      <td className="px-2 py-2">
        <Input
          className="h-8 w-36"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </td>
      <td className="px-2 py-2 space-y-1">
        {isAdmin && (
          <label className="flex items-center gap-1 text-xs cursor-pointer select-none">
            <input
              type="checkbox"
              checked={override}
              onChange={(e) => setOverride(e.target.checked)}
              className="h-3 w-3"
            />
            Override
          </label>
        )}
        <Button size="sm" onClick={add} disabled={pending}>
          Thêm
        </Button>
      </td>
    </tr>
  );
}
