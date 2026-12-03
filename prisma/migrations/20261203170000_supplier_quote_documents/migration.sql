-- Báo giá NCC theo cặp NCC × công trình: mỗi báo giá đã ghi là một đơn đặt hàng, các dòng giữ số lượng đặt để so với
-- thực nhập (tab "Báo giá ↔ Thực nhập"). Chỉ thêm (additive): hai bảng mới, build cũ bỏ qua. Báo giá đã ghi trước bản
-- này được bù bằng scripts/backfill-supplier-quote-documents.ts (chạy sau migrate).
-- Rollback (dữ liệu hai bảng mất, giá đã ghi ở supplier_price_quotes giữ nguyên):
--   DROP TABLE "supplier_quote_lines";
--   DROP TABLE "supplier_quote_documents";

-- CreateTable
CREATE TABLE "supplier_quote_documents" (
    "id" SERIAL NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "quoteDate" TIMESTAMP(3) NOT NULL,
    "quoteNumber" TEXT,
    "inboxFileId" INTEGER,
    "note" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_quote_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_quote_lines" (
    "id" SERIAL NOT NULL,
    "documentId" INTEGER NOT NULL,
    "lineIndex" INTEGER NOT NULL,
    "itemId" INTEGER NOT NULL,
    "priceQuoteId" INTEGER,
    "printedName" TEXT NOT NULL,
    "quantity" DECIMAL(18,3),
    "unit" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_quote_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "supplier_quote_documents_inboxFileId_key" ON "supplier_quote_documents"("inboxFileId");

-- CreateIndex
CREATE INDEX "supplier_quote_documents_supplierId_projectId_idx" ON "supplier_quote_documents"("supplierId", "projectId");

-- CreateIndex
CREATE INDEX "supplier_quote_lines_itemId_idx" ON "supplier_quote_lines"("itemId");

-- CreateIndex
CREATE INDEX "supplier_quote_lines_priceQuoteId_idx" ON "supplier_quote_lines"("priceQuoteId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_quote_lines_documentId_lineIndex_key" ON "supplier_quote_lines"("documentId", "lineIndex");

-- AddForeignKey
ALTER TABLE "supplier_quote_documents" ADD CONSTRAINT "supplier_quote_documents_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote_documents" ADD CONSTRAINT "supplier_quote_documents_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote_documents" ADD CONSTRAINT "supplier_quote_documents_inboxFileId_fkey" FOREIGN KEY ("inboxFileId") REFERENCES "ai_inbox_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote_lines" ADD CONSTRAINT "supplier_quote_lines_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "supplier_quote_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote_lines" ADD CONSTRAINT "supplier_quote_lines_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_quote_lines" ADD CONSTRAINT "supplier_quote_lines_priceQuoteId_fkey" FOREIGN KEY ("priceQuoteId") REFERENCES "supplier_price_quotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──

ALTER TABLE "supplier_quote_lines" ADD CONSTRAINT "supplier_quote_lines_line_index_check"
  CHECK ("lineIndex" >= 0);
-- Số lượng đặt không âm; NULL = số in không đọc được.
ALTER TABLE "supplier_quote_lines" ADD CONSTRAINT "supplier_quote_lines_quantity_check"
  CHECK ("quantity" IS NULL OR "quantity" >= 0);
