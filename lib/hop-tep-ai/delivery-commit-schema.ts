/**
 * Dữ liệu ghi một tệp phiếu giao hàng, gửi từ trang duyệt: mọi phiếu của ảnh, mỗi phiếu có NCC, công trình, ngày, dòng
 * và thuế riêng. Phiếu nào không ghi phải nêu trong `skipped`; server đối chiếu với kết quả đọc đã lưu để không phiếu
 * nào bị bỏ sót mà không ai biết.
 *
 * Module thuần, dùng được ở client và server.
 */

import { z } from "zod";
import { MAX_DELIVERY_LINES, MAX_DELIVERY_SLIPS } from "./extract/delivery-extract-schema";
import { isIsoDate } from "./delivery-draft";

/** Giới hạn trên theo cột: SL Decimal(18, 4) < 1e14, tiền Decimal(18, 2) < 1e16 (chừa biên). */
const MAX_QTY = 1e13;
const MAX_MONEY = 1e15;
/** Khóa cảnh báo trùng: mỗi dòng sổ đang hiện để so sánh cũng góp một khóa. */
const MAX_ACKS = 1000;

export const DELIVERY_PAYLOAD_INVALID = "Dữ liệu phiếu không hợp lệ — tải lại trang";

/** Số có tối đa `digits` chữ số thập phân (cột Decimal làm tròn phần dư, nên chặn trước). */
const maxDecimals = (digits: number) => (n: number) => Math.abs(n * 10 ** digits - Math.round(n * 10 ** digits)) < 1e-6;

/** Ngày `YYYY-MM-DD` có thật. */
const isoDate = (message: string) => z.string({ error: message }).refine(isIsoDate, message);

const recordId = (message: string) => z.number({ error: message }).int(message).positive(message);

const lineSchema = z.object({
  /** Ngày ghi dòng (bảng kê nhiều ngày: mỗi dòng một ngày). */
  date: isoDate("Chọn ngày của dòng"),
  itemId: z.number({ error: "Chưa gán vật tư" }).int().positive("Chưa gán vật tư"),
  qty: z.number({ error: "Thiếu số lượng" }).positive("Số lượng phải > 0").lt(MAX_QTY, "Số lượng quá lớn")
    .refine(maxDecimals(4), "Số lượng tối đa 4 chữ số thập phân"),
  unitPrice: z.number().nonnegative("Đơn giá phải ≥ 0").lt(MAX_MONEY, "Đơn giá quá lớn").refine(maxDecimals(2), "Đơn giá tối đa 2 chữ số thập phân").nullable(),
  totalAmount: z.number().nonnegative("Thành tiền phải ≥ 0").lt(MAX_MONEY, "Thành tiền quá lớn").refine(maxDecimals(2), "Thành tiền tối đa 2 chữ số thập phân").nullable(),
  note: z.string().trim().max(200, "Ghi chú tối đa 200 ký tự").nullable(),
}).strict().refine((l) => l.totalAmount === null || l.unitPrice !== null, { message: "Dòng có thành tiền phải có đơn giá" });

/** Thuế GTGT ghi thành một dòng Thuế HĐ của sổ công nợ vật tư (ngày của chứng từ). */
const vatSchema = z.object({
  amount: z.number({ error: "Thiếu số thuế GTGT" }).positive("Số thuế GTGT phải > 0").lt(MAX_MONEY, "Số thuế GTGT quá lớn")
    .refine(maxDecimals(2), "Số thuế GTGT tối đa 2 chữ số thập phân"),
  invoiceNo: z.string({ error: "Nhập số hóa đơn cho thuế GTGT" }).trim().min(1, "Nhập số hóa đơn cho thuế GTGT")
    .max(60, "Số hóa đơn tối đa 60 ký tự"),
}).strict();

/** Số thứ tự phiếu (từ 1) trong kết quả đọc. */
const slipNo = z.number().int().min(1).max(MAX_DELIVERY_SLIPS);

export const deliveryCommitSlipSchema = z.object({
  no: slipNo,
  supplierId: recordId("Chọn NCC"),
  projectId: recordId("Chọn công trình"),
  /** Ngày của chứng từ: ngày của dòng thuế. */
  date: isoDate("Chọn ngày của phiếu"),
  slipNumber: z.string().trim().max(60, "Số phiếu tối đa 60 ký tự").nullable(),
  /** Người nhận hàng — ghi vào cột CB vật tư. */
  receiverName: z.string().trim().max(120, "Người nhận tối đa 120 ký tự").nullable(),
  /** Người duyệt đã xác nhận phiếu đúng của NCC đã chọn dù MST in khác MST của NCC. */
  taxCodeConfirmed: z.boolean(),
  lines: z.array(lineSchema).min(1, "Phiếu cần ít nhất một dòng").max(MAX_DELIVERY_LINES, `Phiếu tối đa ${MAX_DELIVERY_LINES} dòng`),
  /** Thuế GTGT người duyệt chọn ghi vào công nợ NCC; null khi không ghi. */
  vat: vatSchema.nullable(),
}).strict();

export const deliveryCommitSchema = z.object({
  /** Dấu của lần đọc mà trang đang duyệt (`readTokenOf`): tệp đã đọc lại thì không ghi số liệu của lần đọc cũ. */
  readToken: z.string().max(40),
  slips: z.array(deliveryCommitSlipSchema).max(MAX_DELIVERY_SLIPS),
  /** Phiếu người duyệt bỏ qua. */
  skipped: z.array(slipNo).max(MAX_DELIVERY_SLIPS),
  /**
   * Trong `slips`, những phiếu trang đã báo sẽ được giữ lại vì chắc chắn trùng phiếu đã ghi. Server tự quyết định; danh sách
   * này để không ghi vào sổ một phiếu mà người duyệt nghĩ là được giữ lại.
   */
  held: z.array(slipNo).max(MAX_DELIVERY_SLIPS).default([]),
  /**
   * Trong `skipped`, những phiếu trang tự bỏ qua vì đã xác nhận là bản chụp lại của phiếu trong sổ. Quyết định đó vừa bị thu
   * hồi hay phiếu kia vừa bị xóa thì server từ chối, để không bỏ mất một lần giao.
   */
  copies: z.array(slipNo).max(MAX_DELIVERY_SLIPS).default([]),
  /** Đã xác nhận câu báo số phiếu thấy khác số phiếu chép. */
  countConfirmed: z.boolean(),
  /** Đã xác nhận câu báo nhiều NCC / công trình in khác nhau dùng chung một lựa chọn. */
  targetsConfirmed: z.boolean(),
  /** Khóa cảnh báo trùng người duyệt đã tick hoặc đã được thấy (`delivery-duplicate-match.ts`). */
  acks: z.array(z.string().max(60)).max(MAX_ACKS),
}).strict().superRefine((payload, ctx) => {
  const refuse = (message: string) => ctx.addIssue({ code: "custom", path: [], message });
  const seen = new Set<number>();
  for (const no of [...payload.slips.map((s) => s.no), ...payload.skipped]) {
    if (seen.has(no)) refuse(`Phiếu ${no} được nêu hai lần — tải lại trang`);
    seen.add(no);
  }
  const lineCount = payload.slips.reduce((sum, s) => sum + s.lines.length, 0);
  if (lineCount > MAX_DELIVERY_LINES) refuse(`Cả tệp có ${lineCount} dòng, tối đa ${MAX_DELIVERY_LINES} — bỏ qua bớt phiếu rồi nhập tay phần còn lại`);
});
export type DeliveryCommitPayload = z.infer<typeof deliveryCommitSchema>;
export type DeliveryCommitSlip = z.infer<typeof deliveryCommitSlipSchema>;

interface PayloadIssue {
  code?: string;
  path: readonly PropertyKey[];
  message: string;
}

/** Số thứ tự phiếu ở vị trí `index` của payload chưa kiểm; phiếu bị bỏ qua làm vị trí lệch với số thứ tự. */
function slipNoAt(slips: readonly unknown[], index: number): number {
  const no = (slips[index] as { no?: unknown } | null | undefined)?.no;
  return typeof no === "number" && Number.isInteger(no) && no > 0 ? no : index + 1;
}

/**
 * Câu báo của lỗi kiểm dữ liệu đầu tiên: "Phiếu 3, dòng 2: Thiếu số lượng". Tệp một phiếu chỉ nêu dòng. Payload sai
 * dạng hẳn (trang mở từ bản cũ) trả câu chung thay vì câu kỹ thuật của bộ kiểm.
 */
export function deliveryPayloadErrorMessage(error: { issues: readonly PayloadIssue[] }, payload: unknown): string {
  const issue = error.issues[0];
  if (!issue || issue.code === "unrecognized_keys") return DELIVERY_PAYLOAD_INVALID;
  const [field, slipIndex, slipField, lineIndex] = issue.path;
  if (field !== "slips" || typeof slipIndex !== "number") return issue.code === "custom" ? issue.message : DELIVERY_PAYLOAD_INVALID;
  const { slips, skipped } = payload as { slips: unknown[]; skipped?: unknown };
  const manySlips = slips.length + (Array.isArray(skipped) ? skipped.length : 0) > 1;
  const at = [
    ...(manySlips ? [`phiếu ${slipNoAt(slips, slipIndex)}`] : []),
    ...(slipField === "lines" && typeof lineIndex === "number" ? [`dòng ${lineIndex + 1}`] : []),
  ].join(", ");
  return at === "" ? issue.message : `${at[0].toUpperCase()}${at.slice(1)}: ${issue.message}`;
}
