"use client";

/**
 * Nút của chủ trên trang một tệp: "Lưu vào hồ sơ dự án", "Nhận diện mẫu Excel", "Cho AI đọc chi tiết lại", "Đọc lại",
 * "Mở lại", "Không ghi dòng — chỉ giữ tóm tắt".
 */

import { useState, useTransition } from "react";
import { unstable_isUnrecognizedActionError as isOutdatedPage, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { orFailure } from "@/lib/hop-tep-ai/delivery-review-submit";
import {
  detectExcelTemplates, keepAsSummary, reopenSummaryItem, requestDetailRead, rereadDelivery, retryAttachScan, saveToProjectRecords,
} from "@/lib/hop-tep-ai/inbox-service";

// Các nút này nằm cùng trang với bản đang sửa. Bấm lại an toàn: việc đã xong thì server từ chối lần thứ hai.
const LOST = "Chưa nhận được kết quả, bản đang sửa trên trang còn nguyên — thử bấm lại.";

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, okText: string) =>
    start(async () => {
      const res = await orFailure(fn, isOutdatedPage, LOST);
      setMessage(res.ok ? { ok: true, text: okText } : { ok: false, text: res.message });
      if (res.ok) router.refresh();
    });
  return { pending, message, run };
}

function Message({ message }: { message: { ok: boolean; text: string } | null }) {
  if (!message) return null;
  return <span role="status" className={message.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>{message.text}</span>;
}

export function SaveRecordButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" onClick={() => run(() => saveToProjectRecords(itemId), "Đã lưu vào hồ sơ dự án.")} disabled={pending}>
        Lưu vào hồ sơ dự án
      </Button>
      <Message message={message} />
    </span>
  );
}

/** Tệp đã đọc chi tiết: không ghi dòng nào, chỉ giữ tóm tắt (sau đó "Lưu vào hồ sơ dự án" được). */
export function KeepSummaryButton({ itemId, readToken }: { itemId: number; readToken: string }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => run(() => keepAsSummary(itemId, readToken), "Đã chuyển thành chỉ tóm tắt — có thể lưu vào hồ sơ dự án.")} disabled={pending}>
        Không ghi dòng — chỉ giữ tóm tắt
      </Button>
      <Message message={message} />
    </span>
  );
}

/** Gắn bản scan vào hồ sơ hợp đồng đã chuyển (lần trước gắn hỏng). Không bao giờ tạo hồ sơ mới. */
export function RetryAttachButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" onClick={() => run(() => retryAttachScan(itemId), "Đã gắn tệp vào hồ sơ hợp đồng.")} disabled={pending}>
        Gắn tệp lại
      </Button>
      <Message message={message} />
    </span>
  );
}

export function DetectTemplateButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button
        type="button"
        onClick={() => run(async () => {
          const res = await detectExcelTemplates([itemId]);
          if (!res.ok) return res;
          const r = res.results[0];
          return r?.result === "error" || r?.result === "bank_ledger_unreadable"
            ? { ok: false as const, message: r.message ?? "Không nhận diện được tệp" }
            : { ok: true as const };
        }, "Đã nhận diện — tải lại trang để xem kết quả.")}
        disabled={pending}
      >
        Nhận diện mẫu Excel
      </Button>
      <Message message={message} />
    </span>
  );
}

export function RetryDetailReadButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => run(() => requestDetailRead(itemId), "Đã xếp cho máy đọc chi tiết.")} disabled={pending}>
        Cho AI đọc chi tiết lại
      </Button>
      <Message message={message} />
    </span>
  );
}

const REREAD_CONFIRM = "Cho AI đọc lại cả tệp này?\n\n"
  + "Kết quả đang hiện và những chỗ bạn vừa sửa trên trang mất ngay khi bấm, kể cả khi lần đọc mới không được "
  + "(khi đó trang có nút để cho đọc tiếp). NCC và dự án đã xác nhận cho tệp giữ nguyên.";

/** Phiếu giao hàng chưa ghi sổ: cho AI đọc lại cả tệp. Kết quả đang hiện bị thay nên hỏi lại trước. */
export function RereadDeliveryButton({ itemId, readToken, disabledReason }: { itemId: number; readToken: string; disabledReason: string | null }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button
        type="button" variant="outline" disabled={pending || disabledReason !== null}
        onClick={() => { if (window.confirm(REREAD_CONFIRM)) run(() => rereadDelivery(itemId, readToken), "Đã xếp cho máy đọc lại."); }}
      >
        Đọc lại
      </Button>
      <span className="text-sm text-muted-foreground">{disabledReason ?? "Ảnh còn phiếu chưa có ở dưới, hoặc AI chép sai nhiều."}</span>
      <Message message={message} />
    </span>
  );
}

/** Tệp chỉ giữ tóm tắt mà chưa lưu vào hồ sơ dự án: đưa về bước xác nhận để chọn lại loại tài liệu. */
export function ReopenButton({ itemId }: { itemId: number }) {
  const { pending, message, run } = useAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => run(() => reopenSummaryItem(itemId), "Đã mở lại — chọn loại tài liệu rồi xác nhận.")} disabled={pending}>
        Mở lại
      </Button>
      <span className="text-sm text-muted-foreground">Chọn lại loại tài liệu, ví dụ phiếu giao hàng để AI chép từng dòng.</span>
      <Message message={message} />
    </span>
  );
}
