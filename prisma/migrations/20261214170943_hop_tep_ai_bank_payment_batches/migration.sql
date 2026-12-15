-- Hộp tệp AI: ghi thanh toán NCC từ báo cáo đối chiếu sổ ngân hàng. Chỉ thêm (additive):
--   1. bảng lô ghi (người ghi, tệp nguồn, người tải, băm tệp, ghi phụ đã gây ra, hoàn tác);
--   2. bảng liên kết UNC (khóa độc lập tệp) ↔ dòng sổ công nợ vật tư đã ghi, kèm ảnh chụp lúc ghi.
-- Không thêm cột vào ledger_transactions; không bảng cũ nào tham chiếu tới hai bảng mới; build cũ bỏ qua chúng.
--
-- Rollback (sao lưu trước). Chỉ chạy khi không còn liên kết sống (đã hoàn tác mọi lô), hoặc chấp nhận để lại các dòng
-- sổ đã ghi mà không còn biết nguồn. Rollback không xóa dòng ledger_transactions nào:
--   DROP TABLE "bank_payment_links";
--   DROP TABLE "bank_payment_batches";

-- CreateTable
CREATE TABLE "bank_payment_batches" (
    "id" SERIAL NOT NULL,
    "inboxFileId" INTEGER NOT NULL,
    "fileSha256" CHAR(64) NOT NULL,
    "uploaderId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "totalAmount" DECIMAL(18,2) NOT NULL,
    "adminOverride" BOOLEAN NOT NULL DEFAULT false,
    "sideEffects" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undoneAt" TIMESTAMP(3),
    "undoneById" TEXT,

    CONSTRAINT "bank_payment_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_payment_links" (
    "id" SERIAL NOT NULL,
    "batchId" INTEGER NOT NULL,
    "bankKey" TEXT NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "bankDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "excelRow" INTEGER NOT NULL,
    "payeeKey" TEXT NOT NULL,
    "objectCode" TEXT,
    "payeeMappingId" INTEGER NOT NULL,
    "supplierId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "ledgerTransactionId" INTEGER NOT NULL,
    "releasedAt" TIMESTAMP(3),
    "releaseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_payment_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_payment_batches_inboxFileId_idx" ON "bank_payment_batches"("inboxFileId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_payment_links_ledgerTransactionId_key" ON "bank_payment_links"("ledgerTransactionId");

-- CreateIndex
CREATE INDEX "bank_payment_links_batchId_idx" ON "bank_payment_links"("batchId");

-- CreateIndex
CREATE INDEX "bank_payment_links_payeeMappingId_idx" ON "bank_payment_links"("payeeMappingId");

-- AddForeignKey
ALTER TABLE "bank_payment_batches" ADD CONSTRAINT "bank_payment_batches_inboxFileId_fkey" FOREIGN KEY ("inboxFileId") REFERENCES "ai_inbox_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "bank_payment_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_payeeMappingId_fkey" FOREIGN KEY ("payeeMappingId") REFERENCES "bank_payee_mappings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_ledgerTransactionId_fkey" FOREIGN KEY ("ledgerTransactionId") REFERENCES "ledger_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──

-- Trần lô ở code là 25 dòng; DB cho tới 50 để nâng sau khi đo mà không cần migration.
ALTER TABLE "bank_payment_batches" ADD CONSTRAINT "bank_payment_batches_row_count_check"
  CHECK ("rowCount" BETWEEN 1 AND 50);
ALTER TABLE "bank_payment_batches" ADD CONSTRAINT "bank_payment_batches_total_check"
  CHECK ("totalAmount" > 0);
ALTER TABLE "bank_payment_batches" ADD CONSTRAINT "bank_payment_batches_undone_check"
  CHECK (("undoneAt" IS NULL) = ("undoneById" IS NULL));

ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_side_check"
  CHECK ("side" IN ('tt','hd','both'));
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_release_reason_check"
  CHECK ("releaseReason" IS NULL OR "releaseReason" IN ('undo','ledger_deleted'));
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_released_check"
  CHECK (("releasedAt" IS NULL) = ("releaseReason" IS NULL));
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_amount_check"
  CHECK ("amount" > 0);
ALTER TABLE "bank_payment_links" ADD CONSTRAINT "bank_payment_links_key_check"
  CHECK (char_length("bankKey") BETWEEN 1 AND 120 AND char_length("payeeKey") BETWEEN 1 AND 120
    AND ("objectCode" IS NULL OR char_length("objectCode") BETWEEN 1 AND 60) AND "keyVersion" >= 1 AND "excelRow" >= 1);

-- Một UNC có tối đa một liên kết còn sống: hai lần ghi cùng UNC (song song, hay từ hai tệp) không tạo hai dòng sổ.
CREATE UNIQUE INDEX "bank_payment_links_key_live_unique" ON "bank_payment_links" ("bankKey") WHERE "releasedAt" IS NULL;
