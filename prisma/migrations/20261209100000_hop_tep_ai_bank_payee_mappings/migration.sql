-- Hộp tệp AI: gán người nhận và mã đối tượng của sổ ngân hàng cho báo cáo "Đối chiếu chi NCC". Chỉ thêm (additive):
--   1. bảng gán người nhận ("Ông bà", đã chuẩn hóa) → NCC hoặc "không phải NCC";
--   2. bảng gán mã đối tượng (sau TK 331, đã chuẩn hóa) → công trình hoặc "không mang công trình".
-- Không bảng cũ nào tham chiếu tới hai bảng mới; build cũ bỏ qua chúng.
--
-- Rollback (sao lưu trước):
--   DROP TABLE "bank_object_code_mappings";
--   DROP TABLE "bank_payee_mappings";

-- CreateTable
CREATE TABLE "bank_payee_mappings" (
    "id" SERIAL NOT NULL,
    "payeeKey" TEXT NOT NULL,
    "payeeLabel" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "supplierId" INTEGER,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "bank_payee_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_object_code_mappings" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "projectId" INTEGER,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "bank_object_code_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_payee_mappings_supplierId_idx" ON "bank_payee_mappings"("supplierId");

-- CreateIndex
CREATE INDEX "bank_object_code_mappings_projectId_idx" ON "bank_object_code_mappings"("projectId");

-- AddForeignKey
ALTER TABLE "bank_payee_mappings" ADD CONSTRAINT "bank_payee_mappings_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_object_code_mappings" ADD CONSTRAINT "bank_object_code_mappings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──

ALTER TABLE "bank_payee_mappings" ADD CONSTRAINT "bank_payee_mappings_outcome_check"
  CHECK ("outcome" IN ('supplier','not_supplier'));
ALTER TABLE "bank_payee_mappings" ADD CONSTRAINT "bank_payee_mappings_supplier_check"
  CHECK (("outcome" = 'supplier') = ("supplierId" IS NOT NULL));
ALTER TABLE "bank_payee_mappings" ADD CONSTRAINT "bank_payee_mappings_key_check"
  CHECK (char_length("payeeKey") BETWEEN 1 AND 120 AND char_length("payeeLabel") BETWEEN 1 AND 120);
ALTER TABLE "bank_payee_mappings" ADD CONSTRAINT "bank_payee_mappings_note_check"
  CHECK ("note" IS NULL OR char_length("note") <= 200);

ALTER TABLE "bank_object_code_mappings" ADD CONSTRAINT "bank_object_code_mappings_outcome_check"
  CHECK ("outcome" IN ('project','no_project'));
ALTER TABLE "bank_object_code_mappings" ADD CONSTRAINT "bank_object_code_mappings_project_check"
  CHECK (("outcome" = 'project') = ("projectId" IS NOT NULL));
ALTER TABLE "bank_object_code_mappings" ADD CONSTRAINT "bank_object_code_mappings_code_check"
  CHECK (char_length("code") BETWEEN 1 AND 60);
ALTER TABLE "bank_object_code_mappings" ADD CONSTRAINT "bank_object_code_mappings_note_check"
  CHECK ("note" IS NULL OR char_length("note") <= 200);

-- Một gán còn sống cho mỗi người nhận / mỗi mã.
CREATE UNIQUE INDEX "bank_payee_mappings_key_live_unique" ON "bank_payee_mappings" ("payeeKey") WHERE "deletedAt" IS NULL;
CREATE UNIQUE INDEX "bank_object_code_mappings_code_live_unique" ON "bank_object_code_mappings" ("code") WHERE "deletedAt" IS NULL;
