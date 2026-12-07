/**
 * Tải bản Excel của trang "Đối chiếu chi NCC" (tệp sổ ngân hàng đã mở). Chỉ chủ AI; người khác, và tệp chưa mở bảng
 * đối chiếu, nhận 404. Số liệu lấy từ đúng `getBankReconcileReport` của trang. Mỗi lượt tải ghi một dòng audit
 * "export". Thứ tự: parse id → guard module → kiểm chủ → dựng báo cáo → dựng workbook → audit → trả tệp.
 */
import { moduleRequestStatus, requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { isAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { writeAuditLog } from "@/lib/audit";
import { workbookToBuffer } from "@/lib/export/excel-exporter";
import { getBankReconcileReport } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-data";
import { buildReconcileWorkbook, exportFilename } from "@/lib/hop-tep-ai/bank-reconcile/reconcile-export-sheets";
import { XLSX_MIME } from "@/lib/hop-tep-ai/inbox-types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Params {
  params: Promise<{ itemId: string }>;
}

const MODULE_MESSAGE: Record<number, string> = { 401: "Unauthorized", 403: "Forbidden", 503: "Module đang phát triển" };
const NOT_FOUND = () => new Response("Không tìm thấy báo cáo", { status: 404 });

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const itemId = Number((await params).itemId);
  if (!Number.isInteger(itemId) || itemId <= 0 || itemId > 2_147_483_647) return new Response("Bad request", { status: 400 });

  let userId: string;
  try {
    ({ userId } = await requireReleasedModuleRequest("hop-tep-ai", { minLevel: "read", scope: "module" }));
  } catch (err) {
    const status = moduleRequestStatus(err);
    if (status === 500) throw err;
    return new Response(MODULE_MESSAGE[status] ?? "Forbidden", { status });
  }

  try {
    if (!(await isAiOwner(userId))) return NOT_FOUND();
    const computedAt = new Date();
    const load = await getBankReconcileReport(itemId, computedAt);
    if (!load.ok) return NOT_FOUND();
    const body = workbookToBuffer(buildReconcileWorkbook(load.report, computedAt));

    await writeAuditLog({ tableName: "AiInboxFile", recordId: String(itemId), action: "export", userId });

    const filename = exportFilename(load.report);
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": XLSX_MIME,
        "Content-Length": String(body.length),
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    console.error("[hop-tep-ai] xuất Excel đối chiếu chi NCC thất bại", err);
    return new Response("Lỗi hệ thống", { status: 500 });
  }
}
