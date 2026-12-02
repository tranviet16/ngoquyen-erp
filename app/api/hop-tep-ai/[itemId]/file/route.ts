/**
 * Mở tệp của Hộp tệp AI (thẻ xác nhận mở ở tab mới — app chặn nhúng iframe). Chỉ chủ doanh nghiệp hoặc người
 * tải lên mở được; người khác nhận 404. Mỗi lượt ghi một dòng audit "view". Thứ tự: parse id → guard module →
 * tra dòng (quyền xem theo chủ / người tải) → kiểm tệp tồn tại → audit → stream.
 *
 * PDF / ảnh mở `inline` với CSP chặt (như PDF hóa đơn của PR #46); Excel tải về (`attachment`).
 */
import { Readable } from "node:stream";
import { moduleRequestStatus, requireReleasedModuleRequest } from "@/lib/acl/released-module-request";
import { isAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { writeAuditLog } from "@/lib/audit";
import { openInboxFile } from "@/lib/hop-tep-ai/inbox-upload";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface Params {
  params: Promise<{ itemId: string }>;
}

function encodeRfc5987(filename: string): string {
  return encodeURIComponent(filename).replace(/['()]/g, escape).replace(/\*/g, "%2A");
}

const MODULE_MESSAGE: Record<number, string> = { 401: "Unauthorized", 403: "Forbidden", 503: "Module đang phát triển" };
const INLINE_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);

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
    const file = await openInboxFile(itemId, { userId, isOwner: await isAiOwner(userId) });
    if (file.kind === "not_found") return new Response("Không tìm thấy tệp", { status: 404 });
    if (file.kind === "missing_file") {
      console.error(`[hop-tep-ai] dòng #${file.id} còn nhưng tệp không có trên kho lưu`);
      return new Response("Không tìm thấy tệp trên ổ lưu trữ", { status: 404 });
    }

    await writeAuditLog({ tableName: "AiInboxFile", recordId: String(file.id), action: "view", userId });

    const safeAscii = file.filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "_");
    const disposition = INLINE_TYPES.has(file.mimeType) ? "inline" : "attachment";
    return new Response(Readable.toWeb(file.stream) as ReadableStream<Uint8Array>, {
      headers: {
        "Content-Type": file.mimeType,
        "Content-Length": String(file.sizeBytes),
        "Content-Disposition": `${disposition}; filename="${safeAscii}"; filename*=UTF-8''${encodeRfc5987(file.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; img-src 'self'; object-src 'self'; frame-ancestors 'none'",
      },
    });
  } catch (err) {
    console.error("[hop-tep-ai] mở tệp thất bại", err);
    return new Response("Lỗi hệ thống", { status: 500 });
  }
}
