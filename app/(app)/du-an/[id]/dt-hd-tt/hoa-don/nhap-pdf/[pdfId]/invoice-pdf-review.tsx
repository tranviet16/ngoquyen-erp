"use client";

/**
 * Trang duyệt một PDF hóa đơn (mở ở tab mới, đặt cạnh PDF gốc). Theo trạng thái:
 *  - chưa đọc xong / đã bỏ: câu báo + link về danh sách;
 *  - đã ghi: số dòng đã ghi, link tới sổ đã lọc, "Hoàn tác" (quyền sửa);
 *  - chờ duyệt: bản nháp sửa được, bảng kiểm chạy lại mỗi lần sửa, "Ghi vào sổ" / "Bỏ PDF này".
 * Bản đang sửa chỉ nằm trong trình duyệt — rời trang khi chưa ghi thì được nhắc; kết quả AI gốc vẫn còn.
 */

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { commitInvoicePdf, discardInvoicePdf, undoInvoicePdf } from "@/lib/du-an/dt-hd-tt/invoice-pdf-service";
import type { InvoicePdfReviewModel } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-review-model";
import { invoicePdfFileHref, invoicePdfListHref } from "@/lib/du-an/dt-hd-tt/invoice-pdf/invoice-pdf-links";
import { hoaDonQuery, screenHref } from "@/lib/du-an/dt-hd-tt/screen-links";
import { InvoicePdfCheckPanel } from "./invoice-pdf-check-panel";
import { InvoicePdfReviewHeader } from "./invoice-pdf-review-header";
import { InvoicePdfReviewLines } from "./invoice-pdf-review-lines";
import { useInvoiceReview, type ReviewInputs } from "./use-invoice-review";

interface Props {
  projectId: number;
  model: InvoicePdfReviewModel;
  canCreate: boolean;
  canEdit: boolean;
}

function Notice({ projectId, children }: { projectId: number; children: ReactNode }) {
  return (
    <div className="space-y-2 rounded-lg border p-4 text-sm">
      {children}
      <Link href={invoicePdfListHref(projectId)} className="inline-block hover:underline">← Về danh sách PDF</Link>
    </div>
  );
}

export function InvoicePdfReview({ projectId, model, canCreate, canEdit }: Props) {
  const router = useRouter();
  const { pdf, extraction, build, facts, match } = model;
  const [busy, setBusy] = useState(false);
  const fileLink = <a href={invoicePdfFileHref(projectId, pdf.id)} target="_blank" rel="noopener" className="underline-offset-2 hover:underline">Mở PDF gốc</a>;

  async function undo() {
    const attached = pdf.attachedSupplierName ? `\nMST đã gắn vào NCC "${pdf.attachedSupplierName}" được GIỮ LẠI — nếu gắn nhầm, admin gỡ ở Dữ liệu nền tảng.` : "";
    if (!window.confirm(`Hoàn tác: xóa ${pdf.liveLineCount} dòng vừa ghi khỏi Sổ hóa đơn và đưa PDF về "Chờ duyệt"?${attached}`)) return;
    setBusy(true);
    const res = await undoInvoicePdf(pdf.id, projectId);
    setBusy(false);
    if (!res.ok) { toast.error(res.message); return; }
    toast.success(`Đã hoàn tác ${res.removed} dòng`);
    router.refresh();
  }

  if (pdf.status === "committed") {
    return (
      <Notice projectId={projectId}>
        <p>Hóa đơn đã ghi {pdf.liveLineCount} dòng vào Sổ hóa đơn{pdf.committedAt ? ` lúc ${new Date(pdf.committedAt).toLocaleString("vi-VN", { timeZone: "Asia/Bangkok" })}` : ""}. {fileLink}</p>
        {extraction?.number && (
          <Link href={screenHref(projectId, "hoa-don", { query: hoaDonQuery({ invoiceNo: extraction.number, supplierId: pdf.committedSupplierId ?? undefined }) })} className="block hover:underline">
            Xem các dòng trong Sổ hóa đơn
          </Link>
        )}
        {canEdit && <Button variant="outline" disabled={busy} onClick={undo}>Hoàn tác</Button>}
      </Notice>
    );
  }
  if (pdf.status === "discarded") return <Notice projectId={projectId}><p>PDF này đã bị bỏ — không ghi gì vào sổ. {fileLink}</p></Notice>;
  if (pdf.status !== "extracted" || !extraction || !build || !facts || !match) {
    return (
      <Notice projectId={projectId}>
        <p>PDF chưa đọc xong{pdf.extractError ? `: ${pdf.extractError}` : ""}. Bấm Đọc ở danh sách. {fileLink}</p>
      </Notice>
    );
  }
  return <ReviewEditor projectId={projectId} model={model} inputs={{ extraction, build, facts, match }} canCreate={canCreate} fileLink={fileLink} />;
}

function ReviewEditor({ projectId, model, inputs, canCreate, fileLink }: { projectId: number; model: InvoicePdfReviewModel; inputs: ReviewInputs; canCreate: boolean; fileLink: ReactNode }) {
  const router = useRouter();
  const state = useInvoiceReview(inputs);
  const [saving, setSaving] = useState(false);
  const { pdf, readiness } = model;
  const disabled = !canCreate || saving;

  useEffect(() => {
    if (!state.dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state.dirty]);

  async function commit() {
    setSaving(true);
    try {
      const res = await commitInvoicePdf(pdf.id, projectId, state.payload());
      if (!res.ok) { toast.error(res.message); return; }
      if (!res.committed) {
        state.setServerIssues(res.issues);
        toast.error("Chưa ghi — xem bảng kiểm bên dưới");
        return;
      }
      state.setDirty(false);
      toast.success(`Đã ghi ${res.lineIds.length} dòng vào Sổ hóa đơn`);
      router.push(screenHref(projectId, "hoa-don", { query: hoaDonQuery({ invoiceNo: state.draft.invoiceNo, supplierId: state.supplierId ?? undefined }) }));
    } finally {
      setSaving(false);
    }
  }

  async function discard() {
    if (!window.confirm(`Bỏ PDF #${pdf.id}? Không ghi gì vào sổ; tệp vẫn được giữ.`)) return;
    setSaving(true);
    const res = await discardInvoicePdf(pdf.id, projectId);
    setSaving(false);
    if (!res.ok) { toast.error(res.message); return; }
    state.setDirty(false);
    router.push(invoicePdfListHref(projectId));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Duyệt PDF #{pdf.id}</h2>
        <span className="text-sm text-muted-foreground">{pdf.filename}{pdf.aiModel ? ` · AI: ${pdf.aiModel}` : ""}</span>
        <span className="text-sm">{fileLink}</span>
        <div className="ml-auto flex gap-2">
          {canCreate && <Button variant="ghost" disabled={saving} onClick={discard}>Bỏ PDF này</Button>}
          {canCreate && (
            <Button disabled={disabled || state.unresolved.length > 0 || readiness !== null} onClick={commit}>
              {saving ? "Đang ghi…" : "Ghi vào sổ"}
            </Button>
          )}
        </div>
      </div>
      {readiness && <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-sm dark:bg-red-500/10">{readiness}</div>}
      <InvoicePdfReviewHeader state={state} ai={inputs.build.draft} extraction={inputs.extraction} facts={inputs.facts} disabled={disabled} />
      <InvoicePdfReviewLines state={state} ai={inputs.build.draft} disabled={disabled} />
      <InvoicePdfCheckPanel
        projectId={projectId} issues={state.issues} acks={state.acks} onAck={state.toggleAck} facts={inputs.facts}
        supplierId={state.supplierId} invoiceNo={state.draft.invoiceNo} disabled={disabled}
      />
    </div>
  );
}
