-- Nhập hóa đơn đầu vào từ PDF: bảng project_invoice_pdfs (một dòng = một tệp PDF chứa đúng một hóa đơn) và
-- cột project_invoice_lines."sourcePdfId". Chỉ thêm (additive): build cũ bỏ qua bảng mới và cột nullable.
-- Rollback (chỉ an toàn khi chưa có dòng nào 'committed'):
--   ALTER TABLE "project_invoice_lines" DROP CONSTRAINT "project_invoice_lines_source_exclusive_check";
--   ALTER TABLE "project_invoice_lines" DROP CONSTRAINT "project_invoice_lines_sourcePdfId_fkey";
--   DROP INDEX "project_invoice_lines_sourcePdfId_idx";
--   ALTER TABLE "project_invoice_lines" DROP COLUMN "sourcePdfId";
--   DROP TABLE "project_invoice_pdfs";

-- AlterTable
ALTER TABLE "project_invoice_lines" ADD COLUMN     "sourcePdfId" INTEGER;

-- CreateTable
CREATE TABLE "project_invoice_pdfs" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "uploaderId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "storedPath" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "fileSha256" CHAR(64) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "extractAttempts" INTEGER NOT NULL DEFAULT 0,
    "extractStartedAt" TIMESTAMP(3),
    "extractedAt" TIMESTAMP(3),
    "extractError" TEXT,
    "aiModel" TEXT,
    "aiPromptVersion" TEXT,
    "aiRequestId" TEXT,
    "aiStopReason" TEXT,
    "aiUsage" JSONB,
    "extraction" JSONB,
    "supplierId" INTEGER,
    "sellerTaxCode" TEXT,
    "invoiceSymbol" TEXT,
    "invoiceNoKey" TEXT,
    "confirmedKind" TEXT,
    "reviewOverrides" JSONB,
    "taxCodeAttachedSupplierId" INTEGER,
    "committedAt" TIMESTAMP(3),
    "committedById" TEXT,
    "discardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "project_invoice_pdfs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_invoice_pdfs_storedPath_key" ON "project_invoice_pdfs"("storedPath");

-- CreateIndex
CREATE INDEX "project_invoice_pdfs_projectId_status_createdAt_idx" ON "project_invoice_pdfs"("projectId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "project_invoice_pdfs_uploaderId_idx" ON "project_invoice_pdfs"("uploaderId");

-- CreateIndex
CREATE INDEX "project_invoice_pdfs_supplierId_idx" ON "project_invoice_pdfs"("supplierId");

-- CreateIndex
CREATE INDEX "project_invoice_lines_sourcePdfId_idx" ON "project_invoice_lines"("sourcePdfId");

-- AddForeignKey
ALTER TABLE "project_invoice_lines" ADD CONSTRAINT "project_invoice_lines_sourcePdfId_fkey" FOREIGN KEY ("sourcePdfId") REFERENCES "project_invoice_pdfs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_committedById_fkey" FOREIGN KEY ("committedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──

-- Trạng thái và cỡ tệp (tối đa 10 MB).
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_status_check"
  CHECK ("status" IN ('pending','extracting','extracted','committed','discarded'));
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_size_check"
  CHECK ("sizeBytes" BETWEEN 1 AND 10485760);
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_sha_check"
  CHECK ("fileSha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_attempts_check"
  CHECK ("extractAttempts" BETWEEN 0 AND 3);
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_kind_check"
  CHECK ("confirmedKind" IS NULL OR "confirmedKind" IN ('goc','dieu_chinh_tang','dieu_chinh_giam','thay_the'));

-- Đã đọc xong / đã ghi thì phải có kết quả AI.
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_extraction_check"
  CHECK ("status" NOT IN ('extracted','committed') OR "extraction" IS NOT NULL);
-- Đã ghi thì đủ khóa chuẩn, NCC, loại hóa đơn và mốc ghi.
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_committed_check" CHECK (
  "status" <> 'committed' OR (
    "supplierId" IS NOT NULL
    AND "sellerTaxCode" IS NOT NULL
    AND "invoiceSymbol" IS NOT NULL
    AND "invoiceNoKey" IS NOT NULL
    AND "confirmedKind" IS NOT NULL
    AND "committedAt" IS NOT NULL
  )
);
-- Đã bỏ thì không thể còn mốc ghi (chặn "Bỏ" đè lên PDF đã ghi ở mức DB).
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_discarded_check"
  CHECK ("status" <> 'discarded' OR "committedAt" IS NULL);

-- Hình dạng khóa chuẩn. Pattern ký hiệu đối chiếu lại với hóa đơn thật khi nghiệm thu.
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_tax_code_shape_check"
  CHECK ("sellerTaxCode" IS NULL OR "sellerTaxCode" ~ '^([0-9]{10}|[0-9]{13})$');
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_symbol_shape_check"
  CHECK ("invoiceSymbol" IS NULL OR "invoiceSymbol" ~ '^[CK][0-9]{2}[A-Z][A-Z0-9]{2}$');
ALTER TABLE "project_invoice_pdfs" ADD CONSTRAINT "project_invoice_pdfs_invoice_no_shape_check"
  CHECK ("invoiceNoKey" IS NULL OR "invoiceNoKey" ~ '^[1-9][0-9]{0,7}$');

-- Một hóa đơn (MST, ký hiệu, số) chỉ được ghi một lần trong toàn công ty.
CREATE UNIQUE INDEX "project_invoice_pdfs_invoice_committed_unique"
  ON "project_invoice_pdfs" ("sellerTaxCode", "invoiceSymbol", "invoiceNoKey")
  WHERE "status" = 'committed';
-- Cùng một tệp không tải lên hai lần trong một công trình (trừ dòng đã bỏ).
CREATE UNIQUE INDEX "project_invoice_pdfs_project_sha_live_unique"
  ON "project_invoice_pdfs" ("projectId", "fileSha256")
  WHERE "status" <> 'discarded';

-- Dòng sổ đến từ import workbook hoặc từ PDF, không thể cả hai.
ALTER TABLE "project_invoice_lines" ADD CONSTRAINT "project_invoice_lines_source_exclusive_check"
  CHECK (NOT ("importRunId" IS NOT NULL AND "sourcePdfId" IS NOT NULL));
