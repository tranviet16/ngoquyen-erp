import Link from "next/link";
import { notFound } from "next/navigation";
import { AiStatusBanner } from "@/components/ai/ai-status-banner";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireModuleAccess } from "@/lib/acl/guards";
import { isAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { detailReaderFor } from "@/lib/hop-tep-ai/detail-read";
import { inboxReadDisabledReason } from "@/lib/hop-tep-ai/inbox-action-support";
import { getOwnerCard, getUploaderItem, type OwnerCardModel } from "@/lib/hop-tep-ai/inbox-queries";
import { HANDOFF_KIND_LABELS, UPLOADER_STATUS_LABELS, XLSX_MIME, type DocType } from "@/lib/hop-tep-ai/inbox-types";
import { formatDateTime } from "@/lib/utils/format";
import { ConfirmCard } from "./confirm-card";
import {
  DetectTemplateButton, KeepSummaryButton, ReopenButton, RereadDeliveryButton, RetryAttachButton, RetryDetailReadButton, SaveRecordButton,
} from "./item-actions";
import { getDeliveryReview } from "@/lib/hop-tep-ai/delivery-review-data";
import { DeliveryReview } from "./delivery-review";
import { DeliveryRecordedSlips } from "./delivery-recorded-slips";
import { getAcceptanceReview } from "@/lib/hop-tep-ai/acceptance-review-data";
import { AcceptanceReview } from "./acceptance-review";
import { getEstimateReview } from "@/lib/hop-tep-ai/estimate-review-data";
import { EstimateReview } from "./estimate-review";
import { getPriceQuoteReview, SUPPLIER_GONE } from "@/lib/hop-tep-ai/price-quote-review-data";
import { PriceQuoteReview } from "./price-quote-review";
import { ProposalFacts } from "./proposal-facts";
import { BankLedgerConfirm } from "./bank-reconcile/bank-ledger-confirm";
import { BankReconcileReport } from "./bank-reconcile/bank-reconcile-report";

/** Loại tệp hồ sơ dự án nhận làm bản scan. */
const SCANNABLE = new Set(["application/pdf", "image/jpeg", "image/png"]);

/**
 * Một tệp của Hộp tệp AI. Chủ: tóm tắt và thẻ xác nhận (tệp có đề xuất), "Lưu vào hồ sơ dự án" (tệp chỉ tóm
 * tắt), link trang đích (tệp đã chuyển). Người tải lên: chỉ tên tệp, thời gian, trạng thái. Người khác: 404.
 * Tệp mở ở tab mới (app chặn nhúng iframe).
 */
export default async function InboxItemPage({ params }: { params: Promise<{ itemId: string }> }) {
  const id = Number((await params).itemId);
  if (!Number.isInteger(id) || id <= 0 || id > 2_147_483_647) notFound();
  const { userId } = await requireModuleAccess("hop-tep-ai", { minLevel: "read", scope: "module" });
  const fileLink = (
    <a href={`/api/hop-tep-ai/${id}/file`} target="_blank" rel="noopener noreferrer" className="text-sm hover:underline">Mở tệp ↗</a>
  );

  if (!(await isAiOwner(userId))) {
    const item = await getUploaderItem(id, userId);
    if (!item) notFound();
    return (
      <div className="space-y-3">
        <BackLink />
        <h1 className="break-words text-xl font-semibold">{item.filename}</h1>
        <p className="text-sm text-muted-foreground">Tải lên lúc {formatDateTime(item.createdAt)} · {fileLink}</p>
        <StatusBadge label={UPLOADER_STATUS_LABELS[item.status]} />
      </div>
    );
  }

  const card = await getOwnerCard(id);
  if (!card) notFound();
  return (
    <div className="space-y-4">
      <BackLink />
      <div>
        <h1 className="break-words text-xl font-semibold">{card.filename}</h1>
        <p className="text-sm text-muted-foreground">
          #{card.id} · {card.uploaderName} tải lên lúc {formatDateTime(card.createdAt)} · {fileLink}
        </p>
        {(card.hintProject || card.note) && (
          <p className="text-sm">
            Người tải gợi ý (có thể sai): {card.hintProject ?? "—"}{card.note && <> · “{card.note}”</>}
          </p>
        )}
      </div>
      <OwnerBody card={card} />
    </div>
  );
}

function BackLink() {
  return <Link href="/hop-tep-ai" className="text-sm text-muted-foreground hover:underline">← Hộp tệp AI</Link>;
}

async function OwnerBody({ card }: { card: OwnerCardModel }) {
  const readReason = inboxReadDisabledReason();
  if (card.status === "extracted") {
    const review = await getDeliveryReview(card.id);
    if (review) {
      return (
        <div className="space-y-3">
          <p className="text-sm">
            {review.set.slips.length > 1
              ? `AI đã đọc chi tiết ${review.set.slips.length} phiếu giao hàng trong tệp — kiểm NCC, công trình và ngày của từng phiếu, gán vật tư cho từng dòng rồi ghi một lần vào sổ phiếu ngày.`
              : "AI đã đọc chi tiết phiếu giao hàng — gán vật tư cho từng dòng, kiểm số liệu rồi ghi vào sổ phiếu ngày."}
          </p>
          <RereadDeliveryButton itemId={card.id} readToken={review.readToken} disabledReason={readReason} />
          {/* Bản đang sửa thuộc về một lần đọc: đọc lại xong thì dựng bản mới. */}
          <DeliveryReview key={review.readToken} model={review} />
          <KeepSummaryButton itemId={card.id} readToken={card.readToken} />
          {card.proposal && <ProposalFacts proposal={card.proposal} />}
        </div>
      );
    }
    const acceptance = await getAcceptanceReview(card.id);
    if (acceptance) {
      return (
        <div className="space-y-3">
          <p className="text-sm">AI đã đọc chi tiết biên bản nghiệm thu — chọn hạng mục cho từng dòng, kiểm giá trị rồi ghi vào tab Nghiệm thu của dự án.</p>
          <AcceptanceReview model={acceptance} />
          <KeepSummaryButton itemId={card.id} readToken={card.readToken} />
          {card.proposal && <ProposalFacts proposal={card.proposal} />}
        </div>
      );
    }
    const estimate = await getEstimateReview(card.id);
    if (estimate) {
      return (
        <div className="space-y-3">
          <p className="text-sm">AI đã đọc chi tiết dự toán — chọn hạng mục và mã cho từng dòng, kiểm số rồi thêm vào tab Dự toán của dự án.</p>
          <EstimateReview model={estimate} />
          <KeepSummaryButton itemId={card.id} readToken={card.readToken} />
          {card.proposal && <ProposalFacts proposal={card.proposal} />}
        </div>
      );
    }
    const quote = await getPriceQuoteReview(card.id);
    if (quote === SUPPLIER_GONE) {
      return (
        <div className="space-y-3">
          <p className="text-sm text-amber-800">
            NCC đã chọn cho báo giá này đã bị xóa khỏi danh mục nên không ghi được vào Báo giá. Giữ tệp dạng chỉ tóm tắt, hoặc
            bấm <span className="font-medium">Bỏ</span> ở danh sách rồi tải tệp lên lại và chọn đúng NCC.
          </p>
          <KeepSummaryButton itemId={card.id} readToken={card.readToken} />
          {card.proposal && <ProposalFacts proposal={card.proposal} />}
        </div>
      );
    }
    if (quote) {
      return (
        <div className="space-y-3">
          <p className="text-sm">
            AI đã đọc chi tiết báo giá — chọn VAT, chọn vật tư (hoặc tạo vật tư mới) cho từng dòng rồi ghi vào trang Báo giá của NCC.
          </p>
          <PriceQuoteReview model={quote} />
          <KeepSummaryButton itemId={card.id} readToken={card.readToken} />
          {card.proposal && <ProposalFacts proposal={card.proposal} />}
        </div>
      );
    }
    // Kết quả đọc chi tiết không dựng được trang duyệt (NCC / dự án đã bị xóa, hoặc kết quả hỏng): không ghi dòng được,
    // nhưng vẫn giữ được bản tóm tắt.
    return (
      <div className="space-y-3">
        <p className="text-sm text-amber-800">
          Không dựng được trang duyệt cho tệp này (NCC hoặc dự án đã chọn không còn, hoặc kết quả đọc không đúng dạng). Giữ tệp
          dạng chỉ tóm tắt, hoặc bấm <span className="font-medium">Bỏ</span> ở danh sách rồi tải lên lại / nhập tay ở module tương ứng.
        </p>
        <KeepSummaryButton itemId={card.id} readToken={card.readToken} />
        {card.proposal && <ProposalFacts proposal={card.proposal} />}
      </div>
    );
  }
  if (card.status === "proposed" && card.proposal?.docType === "bank_ledger" && card.proposal.bankLedger) {
    return <BankLedgerConfirm itemId={card.id} bankLedger={card.proposal.bankLedger} />;
  }
  if (card.status === "proposed" && card.proposal) {
    const confirmedType = typeof card.confirmed?.docType === "string" ? (card.confirmed.docType as DocType) : null;
    const retryDetail = card.stage === "extract" && detailReaderFor(confirmedType);
    return (
      <>
        {card.readError && <AiStatusBanner message={card.readError} />}
        {retryDetail && readReason === null && <RetryDetailReadButton itemId={card.id} />}
        <ConfirmCard card={card} />
      </>
    );
  }
  // Tệp sổ ngân hàng đã mở: trang này chính là nơi đã chuyển, nên không có link "Mở nơi đã chuyển".
  if (card.status === "handed_off" && card.handoffKind === "bank_reconciliation") return <BankReconcileReport itemId={card.id} />;
  if (card.status === "handed_off") {
    const projectId = card.confirmed?.projectId;
    return (
      <div className="space-y-3">
        <p className="text-sm">
          Đã chuyển: <span className="font-medium">{card.handoffKind ? HANDOFF_KIND_LABELS[card.handoffKind] : "—"}</span>
          {card.targetHref && card.handoffKind !== "summary_only" && <> · <Link href={card.targetHref} className="hover:underline">Mở nơi đã chuyển</Link></>}
        </p>
        {card.checkedAt && <p className="text-sm"><StatusBadge label="Đã kiểm tra và duyệt" tone="success" /> <span className="text-muted-foreground">{formatDateTime(card.checkedAt)}</span></p>}
        {card.recordedDelivery && <DeliveryRecordedSlips recorded={card.recordedDelivery} />}
        {card.handoffKind === "deliveries" && card.recordedDelivery !== null && card.recordedDelivery.slips.length > 0 && (
          <p className="text-sm text-muted-foreground">Mỗi dòng đã ghi mang ghi chú “Hộp tệp AI #{card.id}”; sửa hay xóa dòng ở trang phiếu ngày của NCC.</p>
        )}
        {card.handoffKind === "price_quotes" && (
          <p className="text-sm text-muted-foreground">
            Mỗi giá đã ghi mang ghi chú “Hộp tệp AI #{card.id}: …”; sửa hay xóa ở trang Báo giá của NCC. Vật tư mới (mã VTBG-…) ở danh mục vật tư.
          </p>
        )}
        {(card.handoffKind === "acceptances" || card.handoffKind === "estimates") && (
          <div className="space-y-1">
            <p className="text-sm text-muted-foreground">Mỗi dòng đã ghi mang ghi chú “Hộp tệp AI #{card.id}”; sửa hay xóa dòng ở trang của dự án.</p>
            {card.recordHref
              ? <p className="text-sm">Đã lưu vào hồ sơ dự án · <Link href={card.recordHref} className="hover:underline">Mở hồ sơ</Link></p>
              : SCANNABLE.has(card.mimeType) && <SaveRecordButton itemId={card.id} />}
          </div>
        )}
        {card.handoffKind === "contract_scan" && card.scanMissing && (
          <div className="space-y-1">
            <p className="text-sm text-amber-800">Tệp chưa gắn được vào hồ sơ hợp đồng.</p>
            <RetryAttachButton itemId={card.id} />
          </div>
        )}
        {card.handoffKind === "summary_only" && (
          !SCANNABLE.has(card.mimeType)
            ? <p className="text-sm text-muted-foreground">Hồ sơ dự án chỉ nhận PDF, JPG, PNG — tệp này chỉ giữ bản tóm tắt.</p>
            : typeof projectId === "number"
              ? <SaveRecordButton itemId={card.id} />
              : <p className="text-sm text-muted-foreground">Tệp chưa gắn dự án nên không lưu vào hồ sơ dự án được.</p>
        )}
        {card.canReopen && <div><ReopenButton itemId={card.id} /></div>}
        {card.proposal && <ProposalFacts proposal={card.proposal} />}
      </div>
    );
  }
  const statusText = card.status === "uploaded"
    ? (card.readError ?? (card.mimeType === XLSX_MIME ? "Bảng Excel chưa nhận diện mẫu." : "Chưa cho AI đọc — chọn tệp ở tab \"Chờ cho AI đọc\"."))
    : card.status === "extracting"
      ? card.detailReadStuck
        ? "Lần đọc chi tiết này không còn ở máy đọc và chưa có kết quả — cho AI đọc chi tiết lại."
        : "AI đang đọc chi tiết tệp này. Kết quả được nhận ở trang danh sách Hộp tệp AI, thường sau vài phút."
      : UPLOADER_STATUS_LABELS[card.status];
  const canDetect = card.status === "uploaded" && card.mimeType === XLSX_MIME && card.readError === null && card.readAttempts === 0;
  return (
    <div className="space-y-3">
      <p className="text-sm">{statusText}</p>
      {canDetect && <DetectTemplateButton itemId={card.id} />}
      {card.detailReadStuck && readReason === null && <RetryDetailReadButton itemId={card.id} />}
      {card.proposal && <ProposalFacts proposal={card.proposal} />}
    </div>
  );
}
