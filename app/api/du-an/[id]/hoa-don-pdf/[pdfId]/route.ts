/**
 * Mở PDF hóa đơn đầu vào (trang duyệt mở ở tab mới — app chặn nhúng iframe). Ai đọc được công trình thì mở
 * được; mỗi lượt ghi một dòng audit "view". Thứ tự: parse id → guard đọc công trình theo id trên URL → tra dòng
 * PDF thuộc đúng công trình (khác công trình → 404) → kiểm tệp tồn tại → audit → stream.
 *
 * `inline` với CSP chặt (không sandbox: trình xem PDF của Chromium sẽ trắng trang), như bản scan hợp đồng.
 */
import { Readable } from "node:stream";
import { moduleRequestStatus, requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { writeAuditLog } from "@/lib/audit";
import { openInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Params {
  params: Promise<{ id: string; pdfId: string }>;
}

function encodeRfc5987(filename: string): string {
  return encodeURIComponent(filename).replace(/['()]/g, escape).replace(/\*/g, "%2A");
}

const MODULE_MESSAGE: Record<number, string> = { 401: "Unauthorized", 403: "Forbidden", 503: "Module đang phát triển" };

export async function GET(_req: Request, { params }: Params): Promise<Response> {
  const raw = await params;
  const [projectId, pdfId] = [raw.id, raw.pdfId].map(Number);
  if (![projectId, pdfId].every((n) => Number.isInteger(n) && n > 0)) {
    return new Response("Bad request", { status: 400 });
  }

  let userId: string;
  try {
    ({ userId } = await requireReleasedModuleRequest("du-an", { minLevel: "read", scope: { kind: "project", projectId } }));
  } catch (err) {
    const status = moduleRequestStatus(err);
    if (status === 500) throw err;
    return new Response(MODULE_MESSAGE[status] ?? "Forbidden", { status });
  }

  try {
    const pdf = await openInvoicePdf(projectId, pdfId);
    if (pdf.kind === "not_found") return new Response("Không tìm thấy PDF hóa đơn", { status: 404 });
    if (pdf.kind === "missing_file") {
      console.error(`[du-an/hoa-don-pdf] dòng #${pdf.id} còn nhưng tệp không có trên kho lưu`);
      return new Response("Không tìm thấy tệp trên ổ lưu trữ", { status: 404 });
    }

    await writeAuditLog({ tableName: "ProjectInvoicePdf", recordId: String(pdf.id), action: "view", userId });

    const safeAscii = pdf.filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "_");
    return new Response(Readable.toWeb(pdf.stream) as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(pdf.sizeBytes),
        "Content-Disposition": `inline; filename="${safeAscii}"; filename*=UTF-8''${encodeRfc5987(pdf.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; object-src 'self'; frame-ancestors 'none'",
      },
    });
  } catch (err) {
    console.error("[du-an/hoa-don-pdf] mở PDF thất bại", err);
    return new Response("Lỗi hệ thống", { status: 500 });
  }
}
