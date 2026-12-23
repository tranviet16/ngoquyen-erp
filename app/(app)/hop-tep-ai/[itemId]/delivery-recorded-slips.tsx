/**
 * Các phiếu một tệp đã ghi vào sổ phiếu ngày, trên trang của tệp đã chuyển: mỗi phiếu vào NCC, công trình, ngày nào, còn
 * bao nhiêu dòng trong sổ, dòng nào chưa vào công nợ và vì sao; rồi tới các phiếu người duyệt đã bỏ qua, để không phiếu
 * nào bị quên.
 */

import Link from "next/link";
import { formatPlain, isIsoDate, isoToDmy } from "@/lib/hop-tep-ai/delivery-draft";
import type { RecordedDelivery, RecordedSlipState, WaitingReason } from "@/lib/hop-tep-ai/delivery-ledger-state";
import { slipNumberText } from "@/lib/hop-tep-ai/delivery-slip-number";

const WAITING_TEXT: Record<WaitingReason, string> = {
  no_entity: "công trình chưa gán Chủ thể",
  resave: "mở dòng ở trang phiếu ngày rồi lưu lại (nếu vừa xóa kỳ sau thì lưu dòng xong mới thêm lại kỳ đó)",
  later_periods: "cặp này đã có kỳ đối chiếu sau ngày của dòng",
  signed: "có kỳ đối chiếu đã ký ở ngày này hoặc sau đó, cần admin gỡ ký trước",
  in_opening: "ngày của dòng không sau ngày chốt số dư đầu kỳ, coi như đã nằm trong số dư đó",
  no_period: "chưa có kỳ đối chiếu cho ngày của dòng",
};

const pageOf = (slip: RecordedSlipState, tab: "ngay" | "thanh-toan" | "doi-chieu", projectId = slip.project.id) =>
  `/vat-tu-ncc/${slip.supplier.id}/${tab}?projectId=${projectId}`;
/** Phiếu bỏ qua giữ cả ngày in mà hệ thống không hiểu, để còn so với giấy. */
const dateText = (date: string | null) => (date && !isIsoDate(date) ? `ngày in «${date}»` : date && isoToDmy(date));

/** Các câu về số dòng của một phiếu; câu đầu là số dòng còn trong sổ. */
function lineFacts(slip: RecordedSlipState): { text: string; warn: boolean }[] {
  const allPosted = slip.liveLines > 0 && slip.unpricedLines === 0 && slip.waiting.length === 0;
  const inLedger = slip.liveLines === slip.recordedLines
    ? `${slip.recordedLines} dòng trong sổ phiếu ngày`
    : `Còn ${slip.liveLines}/${slip.recordedLines} dòng trong sổ phiếu ngày`;
  return [
    { text: `${inLedger}${allPosted ? ", đã vào công nợ" : ""}.`, warn: slip.liveLines < slip.recordedLines },
    ...(slip.unpricedLines > 0 ? [{ text: `${slip.unpricedLines} dòng chưa có đơn giá — vào công nợ khi có giá.`, warn: true }] : []),
    ...slip.waiting.map(({ reason, count, project }) => ({
      text: `${count} dòng có đơn giá nhưng chưa vào công nợ${project.id !== slip.project.id ? ` (đã chuyển sang ${project.label})` : ""}: ${WAITING_TEXT[reason]}.`,
      warn: true,
    })),
  ];
}

export function DeliveryRecordedSlips({ recorded }: { recorded: RecordedDelivery }) {
  const many = recorded.slips.length + recorded.skipped.length > 1;
  return (
    <div className="space-y-3 text-sm">
      <ul className="divide-y rounded-lg border" aria-label="Phiếu đã ghi">
        {recorded.slips.map((slip) => (
          <li key={slip.no} className="space-y-1 px-3 py-2">
            <p>
              {many && <><span className="font-medium">Phiếu {slip.no}</span>{slip.position && ` · ${slip.position}`} · </>}
              {[many ? slipNumberText(slip.slipNumber) : `Phiếu ${slipNumberText(slip.slipNumber)}`, dateText(slip.date), slip.supplier.name, slip.project.label].filter(Boolean).join(" · ")}
              {" · "}<Link href={pageOf(slip, "ngay")} className="underline">Mở phiếu ngày</Link>
            </p>
            {lineFacts(slip).map((f) => (
              <p key={f.text} className={f.warn ? "text-amber-800 dark:text-amber-300" : "text-muted-foreground"}>{f.text}</p>
            ))}
            {slip.waiting.filter((w) => w.reason === "later_periods").map(({ project }) => (
              <p key={project.id} className="text-muted-foreground">
                Cách đưa vào công nợ: ở <Link href={pageOf(slip, "doi-chieu", project.id)} className="underline">tab Đối chiếu</Link> xóa
                các kỳ nằm sau ngày của dòng, mở dòng này ở <Link href={pageOf(slip, "ngay", project.id)} className="underline">trang phiếu
                ngày</Link> và lưu lại, rồi bấm «Tạo kỳ đối chiếu» để thêm lại kỳ vừa xóa (hướng dẫn Hộp tệp AI, mục 4b).
              </p>
            ))}
            {slip.vat && <VatFact slip={slip} vat={slip.vat} />}
          </li>
        ))}
      </ul>
      {recorded.skipped.length > 0 && (
        <div className="space-y-1">
          <p className="font-medium">Phiếu đã bỏ qua — không có trong sổ</p>
          <ul className="list-disc pl-5">
            {recorded.skipped.map((s) => (
              <li key={s.no}>{[`Phiếu ${s.no}`, s.position, slipNumberText(s.slipNumber), dateText(s.date)].filter(Boolean).join(" · ")}</li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            Phiếu nào chưa từng được ghi thì nhập tay ở trang phiếu ngày của NCC, hoặc bấm Bỏ tệp này ở danh sách rồi tải ảnh lên
            lại (dòng đã ghi vẫn còn trong sổ).
          </p>
        </div>
      )}
    </div>
  );
}

function VatFact({ slip, vat }: { slip: RecordedSlipState; vat: NonNullable<RecordedSlipState["vat"]> }) {
  if (vat === "removed") return <p className="text-amber-800 dark:text-amber-300">Dòng Thuế HĐ ghi cùng phiếu đã bị xóa khỏi công nợ.</p>;
  return (
    <p className="text-muted-foreground">
      Thuế GTGT {formatPlain(Number(vat.amount))} đ{vat.invoiceNo && `, số hóa đơn «${vat.invoiceNo}»`}{" · "}
      <Link href={pageOf(slip, "thanh-toan")} className="underline">Mở tab Thanh toán</Link>
    </p>
  );
}
