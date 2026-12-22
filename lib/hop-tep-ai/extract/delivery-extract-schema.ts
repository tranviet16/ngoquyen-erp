/**
 * Kết quả đọc chi tiết phiếu giao hàng / phiếu nhập vật tư / bảng kê, biên bản đối chiếu công nợ nhiều ngày
 * (structured output của Claude Code CLI). Mọi giá trị được chép **như in** dưới dạng chuỗi có giới hạn độ dài — số
 * và ngày do `delivery-draft.ts` parse nghiêm ngặt, không bao giờ tin số AI tự tính. Kết quả là dữ liệu do tài liệu
 * điều khiển, không thành truy vấn hay HTML.
 *
 * Hai dạng kết quả:
 *   - một phiếu mỗi tệp (`deliveryExtractSchema`, bản đọc v1 / v2) — vẫn phải mở được vì đã lưu trong DB;
 *   - danh sách phiếu (`deliverySlipsSchema`, bản đọc v3) — một ảnh chụp nhiều phiếu.
 * Mọi nơi dùng kết quả đã lưu đi qua `readStoredDelivery`, luôn trả danh sách phiếu.
 *
 * Module thuần (dùng được ở client và server).
 */

import { z } from "zod";

/** Số dòng tối đa của một phiếu (phiếu dài hơn: xử lý tay). */
export const MAX_DELIVERY_LINES = 100;

const text = (max: number) => z.string().max(max).nullable();
/**
 * Trường có từ bản đọc v2 (ngày từng dòng, thuế GTGT): kết quả v1 đã lưu không có, và CLI có thể bỏ trường không bắt
 * buộc — thiếu coi như null. Trang duyệt parse lại kết quả đã lưu mỗi lần mở, nên trường mới luôn phải không bắt buộc.
 */
const laterText = (max: number) => text(max).optional();

export const deliveryLineSchema = z.object({
  /** Tên vật tư như in (gồm quy cách nếu in cùng ô). */
  name: z.string().max(200),
  unit: text(30),
  qty: text(40),
  unitPrice: text(40),
  amount: text(40),
  note: text(200),
  /** Ô ngày của chính dòng như in (bảng kê nhiều ngày); null khi ô trống hoặc gộp với dòng trên. */
  date: laterText(40),
}).strict();

export const deliveryExtractSchema = z.object({
  slipNumber: text(60),
  /** Ngày trên phiếu: YYYY-MM-DD nếu đọc chắc, không thì chép như in. */
  date: text(40),
  supplierName: text(200),
  supplierTaxCode: text(20),
  /** Chữ công trình / địa điểm giao như in. */
  projectText: text(200),
  /** Người nhận hàng ký trên phiếu. */
  receiverName: text(120),
  lines: z.array(deliveryLineSchema).max(MAX_DELIVERY_LINES),
  /** Tổng tiền hàng trước thuế như in ("Tổng", "Cộng tiền hàng chưa thuế"). */
  subtotal: laterText(40),
  /** Thuế suất GTGT như in ("8%"). */
  vatRate: laterText(40),
  /** Tiền thuế GTGT như in. */
  vatAmount: laterText(40),
  /** Tổng cộng in ở cuối tài liệu (đã gồm thuế nếu có). */
  totalAmount: text(40),
  warnings: z.array(z.string().max(200)).max(5),
}).strict();

export type DeliveryExtraction = z.infer<typeof deliveryExtractSchema>;
export type DeliveryExtractLine = z.infer<typeof deliveryLineSchema>;

/** JSON Schema gửi cho CLI (`--json-schema`). */
export const DELIVERY_EXTRACT_JSON_SCHEMA = z.toJSONSchema(deliveryExtractSchema, { target: "draft-7" }) as Record<string, unknown>;

/** Số phiếu tối đa chép từ một tệp (nhiều hơn: chụp lại thành nhiều ảnh). */
export const MAX_DELIVERY_SLIPS = 20;

/** Những ô AI được báo "đọc không chắc": đúng các ô sẽ ghi vào sổ, không gồm chữ ký, điện thoại, biển số. */
export const UNSURE_FIELDS = ["date", "slipNumber", "name", "qty", "unit"] as const;
export type UnsureField = (typeof UNSURE_FIELDS)[number];

const unsureSchema = z.object({
  field: z.enum(UNSURE_FIELDS),
  /** Số thứ tự dòng (từ 1); null khi là ô ở đầu phiếu. */
  line: z.number().int().min(1).max(MAX_DELIVERY_LINES).nullable(),
  /** Vì sao không chắc ("có thể là 1 hoặc 7"). */
  note: z.string().max(160),
}).strict();

/** Một phiếu trong ảnh. */
export const deliverySlipSchema = z.object({
  /** Chỗ của phiếu trong ảnh ("hàng trên, bên trái"), hoặc số trang của PDF. */
  position: z.string().max(120),
  slipNumber: text(60),
  /** Cách đọc tốt nhất của ngày phiếu; còn nghi ngờ thì nêu trong `unsure`, không bỏ trống. */
  date: text(40),
  supplierName: text(200),
  supplierTaxCode: text(20),
  projectText: text(200),
  receiverName: text(120),
  lines: z.array(deliveryLineSchema).max(MAX_DELIVERY_LINES),
  subtotal: text(40),
  vatRate: text(40),
  vatAmount: text(40),
  totalAmount: text(40),
  unsure: z.array(unsureSchema).max(8),
}).strict();
export type StoredSlip = z.infer<typeof deliverySlipSchema>;

export const deliverySlipsSchema = z.object({
  /** Số tờ phiếu nhìn thấy, tính cả tờ bị che hay bị cắt không chép được. */
  slipsSeen: z.number().int().min(0).max(200),
  slips: z.array(deliverySlipSchema).max(MAX_DELIVERY_SLIPS),
  warnings: z.array(z.string().max(200)).max(10),
}).strict();
export type DeliverySlipsExtraction = z.infer<typeof deliverySlipsSchema>;

/**
 * JSON Schema của bản đọc nhiều phiếu. Cố ý không có `minItems`: ép có ít nhất một phiếu thì AI có thể bịa phiếu khi
 * ảnh không đọc được.
 */
export const DELIVERY_SLIPS_JSON_SCHEMA = z.toJSONSchema(deliverySlipsSchema, { target: "draft-7" }) as Record<string, unknown>;

/** Kết quả chép được ít nhất một phiếu. Không phiếu nào là lần đọc lỗi: `extraction` chỉ ghi được một lần. */
const readableSlipsSchema = deliverySlipsSchema.refine((x) => x.slips.length > 0, "Không chép được phiếu nào");

/** Kết quả máy đọc được nhận: cả hai dạng, để việc xếp trước lúc đổi bản đọc vẫn được nhận sau đó. */
export const deliveryReaderSchema = z.union([readableSlipsSchema, deliveryExtractSchema]);

/** Kết quả nhiều phiếu mà không chép được phiếu nào. */
export function isEmptyDeliveryResult(output: unknown): boolean {
  return typeof output === "object" && output !== null && Array.isArray((output as { slips?: unknown }).slips)
    && (output as { slips: unknown[] }).slips.length === 0;
}

/** Kết quả đã lưu, luôn ở dạng danh sách phiếu. */
export interface StoredDelivery {
  /** Số tờ AI thấy trong ảnh; null với kết quả một phiếu (bản đọc cũ không đếm). */
  slipsSeen: number | null;
  slips: StoredSlip[];
  warnings: string[];
  /** Kết quả của bản đọc một phiếu mỗi tệp. */
  legacy: boolean;
}

/** Đọc `extraction` đã lưu; kết quả một phiếu được bọc thành danh sách một phiếu. `null` khi không đúng dạng nào. */
export function readStoredDelivery(raw: unknown): StoredDelivery | null {
  const many = readableSlipsSchema.safeParse(raw);
  if (many.success) return { ...many.data, legacy: false };
  const single = deliveryExtractSchema.safeParse(raw);
  if (!single.success) return null;
  const { warnings, subtotal = null, vatRate = null, vatAmount = null, ...rest } = single.data;
  return { slipsSeen: null, slips: [{ ...rest, position: "", subtotal, vatRate, vatAmount, unsure: [] }], warnings, legacy: true };
}
