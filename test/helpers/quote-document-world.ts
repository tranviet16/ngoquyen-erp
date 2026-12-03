/**
 * Dữ liệu dựng sẵn cho test tích hợp báo giá NCC ↔ thực nhập (số liệu tổng hợp, gọi sau `truncateAll()`): NCC, công
 * trình, và một tệp Hộp tệp AI đã bàn giao báo giá `price_quotes` có hình dạng như bản ghi production trước khi có
 * chứng từ báo giá — 52 dòng đọc được, 52 vật tư VTBG-…, 52 dòng giá có ghi chú "Hộp tệp AI #<id>: <tên in> — …",
 * bàn giao `{ supplierId, effectiveFrom, quoteIds, createdItemIds }` (không có `lineIndexes`), chưa có chứng từ.
 */
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { quoteNote } from "@/lib/hop-tep-ai/price-quote-commit";
import { buildPriceQuoteDraft } from "@/lib/hop-tep-ai/price-quote-draft";
import type { PriceQuoteExtraction } from "@/lib/hop-tep-ai/extract/price-quote-extract-schema";

export const QUOTE_USER = "quote-admin";
export const QUOTE_DATE = "2026-11-23";
export const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

export interface QuoteWorld {
  supplierId: number;
  otherSupplierId: number;
  projectId: number;
  otherProjectId: number;
}

export async function seedQuoteWorld(): Promise<QuoteWorld> {
  await prisma.user.create({ data: { id: QUOTE_USER, name: "Kế toán", email: `${QUOTE_USER}@test.local`, role: "admin", isDirector: true } });
  const entity = await prisma.entity.create({ data: { name: "Công ty CP Xây dựng Ngô Quyền", type: "company" } });
  const supplier = await prisma.supplier.create({ data: { name: "Vật tư Sao Mai" } });
  const other = await prisma.supplier.create({ data: { name: "Gạch Nam Hương" } });
  const project = await prisma.project.create({ data: { code: "KTX", name: "Ký túc xá", status: "active", entityId: entity.id } });
  const otherProject = await prisma.project.create({ data: { code: "TC", name: "Trại Chuối", status: "active", entityId: entity.id } });
  return { supplierId: supplier.id, otherSupplierId: other.id, projectId: project.id, otherProjectId: otherProject.id };
}

/** Tên in của dòng i (dòng 8 dài hơn 150 ký tự — ghi chú cắt còn 150). */
export function quoteLineName(i: number): string {
  return i === 7 ? `${"Ống thép mạ kẽm DN50 ".repeat(9)}(${i + 1})` : `Vật tư báo giá số ${i + 1}`;
}

/** Kết quả đọc 52 dòng kiểu Anh như báo giá Excel thật; dòng 52 không in số lượng. */
export function quoteExtraction(lineCount = 52): PriceQuoteExtraction {
  return {
    quoteDate: "Ngày 23 tháng 11 năm 2026", quoteNumber: null, supplierName: "Vật tư Sao Mai", supplierTaxCode: null,
    vatIncluded: "yes", vatRate: null, total: null, warnings: [],
    lines: Array.from({ length: lineCount }, (_, i) => ({
      name: quoteLineName(i), unit: i % 5 === 0 ? "Cái" : "m", quantity: i === lineCount - 1 ? null : String([360, 580, 60][i % 3]),
      unitPrice: "95,148", amount: null, discountPercent: "18.0", amountAfterDiscount: null, note: null,
    })),
  };
}

export interface SeededHandoff {
  inboxFileId: number;
  itemIds: number[];
  quoteIds: number[];
}

/**
 * Tệp đã bàn giao báo giá cho cặp (NCC, công trình) như trước khi có chứng từ: vật tư VTBG-…, dòng giá có ghi chú,
 * bàn giao không có `lineIndexes`. `noteOf` cho phép sửa ghi chú của một dòng (test từ chối).
 */
export async function seedPriceQuoteHandoff(
  w: QuoteWorld,
  opts: { tag: string; codeOffset?: number; lineCount?: number; noteOf?: (i: number, note: string) => string } = { tag: "a" },
): Promise<SeededHandoff> {
  const x = quoteExtraction(opts.lineCount);
  const printed = buildPriceQuoteDraft(x, []).lines;
  const row = await prisma.aiInboxFile.create({
    data: {
      uploaderId: QUOTE_USER, filename: `bao-gia-${opts.tag}.xlsx`, storedPath: `inbox/${opts.tag}.xlsx`,
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", sizeBytes: 1000,
      fileSha256: createHash("sha256").update(opts.tag).digest("hex"), status: "extracted", stage: "extract",
      confirmed: { docType: "price_quote", projectId: w.projectId, entityId: null, counterparty: { role: "supplier", id: w.supplierId, aiRole: "supplier" }, entityWarning: false },
      confirmedById: QUOTE_USER, confirmedAt: new Date(), extraction: x as unknown as Prisma.InputJsonValue,
    },
  });
  const itemIds: number[] = [];
  const quoteIds: number[] = [];
  for (const [i, line] of printed.entries()) {
    const item = await prisma.item.create({
      data: { code: `VTBG-${String((opts.codeOffset ?? 0) + i + 1).padStart(4, "0")}`, name: line.printedName.slice(0, 200), unit: line.printedUnit || "m", type: "material" },
    });
    const note = quoteNote(row.id, line, { included: true, rate: 8 });
    const quote = await prisma.supplierPriceQuote.create({
      data: { supplierId: w.supplierId, itemId: item.id, unitPrice: 72_242, effectiveFrom: day(QUOTE_DATE), note: opts.noteOf ? opts.noteOf(i, note) : note },
    });
    itemIds.push(item.id);
    quoteIds.push(quote.id);
  }
  await prisma.aiInboxFile.update({
    where: { id: row.id },
    data: {
      status: "handed_off", handoffKind: "price_quotes",
      handoff: { kind: "price_quotes", supplierId: w.supplierId, effectiveFrom: QUOTE_DATE, quoteIds, createdItemIds: itemIds },
    },
  });
  return { inboxFileId: row.id, itemIds, quoteIds };
}
