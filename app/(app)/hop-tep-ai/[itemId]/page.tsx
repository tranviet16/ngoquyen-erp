import Link from "next/link";
import { notFound } from "next/navigation";
import { AiStatusBanner } from "@/components/ai/ai-status-banner";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireModuleAccess } from "@/lib/acl/guards";
import { isAiOwner } from "@/lib/ai-spool/ai-read-mode";
import { detailReaderFor } from "@/lib/hop-tep-ai/detail-read";
import { inboxReadDisabledReason } from "@/lib/hop-tep-ai/inbox-action-support";
import { getOwnerCard, getUploaderItem, type OwnerCardModel } from "@/lib/hop-tep-ai/inbox-queries";
import { HANDOFF_KIND_LABELS, UPLOADER_STATUS_LABELS, type DocType } from "@/lib/hop-tep-ai/inbox-types";
import { formatDateTime } from "@/lib/utils/format";
import { ConfirmCard } from "./confirm-card";
import { RetryDetailReadButton, SaveRecordButton } from "./item-actions";
import { ProposalFacts } from "./proposal-facts";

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
        <h1 className="text-xl font-semibold">{item.filename}</h1>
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
        <h1 className="text-xl font-semibold">{card.filename}</h1>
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

function OwnerBody({ card }: { card: OwnerCardModel }) {
  const readReason = inboxReadDisabledReason();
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
  if (card.status === "handed_off") {
    const projectId = card.confirmed?.projectId;
    return (
      <div className="space-y-3">
        <p className="text-sm">
          Đã chuyển: <span className="font-medium">{card.handoffKind ? HANDOFF_KIND_LABELS[card.handoffKind] : "—"}</span>
          {card.targetHref && card.handoffKind !== "summary_only" && <> · <Link href={card.targetHref} className="hover:underline">Mở nơi đã chuyển</Link></>}
        </p>
        {card.handoffKind === "summary_only" && (
          typeof projectId === "number"
            ? <SaveRecordButton itemId={card.id} />
            : <p className="text-sm text-muted-foreground">Tệp chưa gắn dự án nên không lưu vào hồ sơ dự án được.</p>
        )}
        {card.proposal && <ProposalFacts proposal={card.proposal} />}
      </div>
    );
  }
  const statusText = card.status === "uploaded"
    ? (card.readError ?? "Chưa cho AI đọc — chọn tệp ở tab \"Chờ cho AI đọc\".")
    : UPLOADER_STATUS_LABELS[card.status];
  return (
    <div className="space-y-3">
      <p className="text-sm">{statusText}</p>
      {card.proposal && <ProposalFacts proposal={card.proposal} />}
    </div>
  );
}
