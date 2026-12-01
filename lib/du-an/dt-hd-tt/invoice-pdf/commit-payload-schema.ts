/**
 * Payload "Ghi vào sổ" gửi từ trang duyệt. Nghiêm ngặt (`strict`): trường lạ bị từ chối — dòng không có
 * `projectId` / `supplierId` (server tự gắn từ dòng PDF và NCC đã khóa). Số đã là number (client parse lúc
 * gõ); server kiểm lại toàn bộ bằng `runChecks` và `invoiceLineSchema`.
 *
 * Module thuần, dùng được ở client và server.
 */

import { z } from "zod";
import { CONFIRMED_KINDS, DRAFT_LINE_KINDS, MAX_LINES } from "./draft-types";

const MAX_MONEY = 1e15;
const money = z.number().finite().min(-MAX_MONEY).max(MAX_MONEY);
const srcIndex = z.number().int().min(0).max(10_000).nullable();

const vatRateSchema = z.union([
  z.object({ kind: z.literal("pct"), pct: z.number().finite().min(0).max(100) }).strict(),
  z.object({ kind: z.literal("exempt"), label: z.enum(["KCT", "KKKNT"]) }).strict(),
]);

const draftLineSchema = z.object({
  srcIndex,
  itemName: z.string().trim().max(500),
  unit: z.string().trim().max(50),
  qty: money.nullable(),
  unitPrice: money.nullable(),
  amount: money.nullable(),
  vatRate: vatRateSchema.nullable(),
  vatAmount: money.nullable(),
  lineKind: z.enum(DRAFT_LINE_KINDS),
}).strict();

const draftVatRowSchema = z.object({
  srcIndex,
  rate: vatRateSchema.nullable(),
  taxable: money.nullable(),
  vat: money.nullable(),
}).strict();

export const invoiceDraftSchema = z.object({
  sellerTaxCode: z.string().trim().max(30),
  formNo: z.string().trim().max(10).nullable(),
  symbol: z.string().trim().max(20),
  invoiceNo: z.string().trim().max(100),
  invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  subtotal: money.nullable(),
  vatTotal: money.nullable(),
  grandTotal: money.nullable(),
  lines: z.array(draftLineSchema).max(MAX_LINES),
  vatBreakdown: z.array(draftVatRowSchema).max(20),
}).strict();

export const commitPayloadSchema = z.object({
  supplierId: z.number().int().positive(),
  confirmedKind: z.enum(CONFIRMED_KINDS),
  draft: invoiceDraftSchema,
  retypedGrandTotal: money.nullable(),
  reviewedConfirmed: z.boolean(),
  attachTaxCode: z.boolean(),
  acks: z.array(z.string().max(300)).max(100),
}).strict();

export type CommitPayload = z.infer<typeof commitPayloadSchema>;
