-- Hộp tệp AI: rà soát phiếu giao hàng trùng. Chỉ thêm (additive), build cũ bỏ qua:
--   1. bảng quyết định của chủ cho từng cặp phiếu (cùng một tờ, phiếu lẻ đã có trong bảng kê, hay hai tờ khác nhau);
--   2. hai cột "đã kiểm tra và duyệt" trên tệp.
--
-- Rollback (sao lưu trước). Không đụng tới dòng sổ nào; các quyết định đã lưu sẽ mất và phiếu trùng được báo lại:
--   DROP TABLE "ai_slip_duplicate_decisions";
--   ALTER TABLE "ai_inbox_files" DROP COLUMN "checkedAt", DROP COLUMN "checkedById";

-- AlterTable
ALTER TABLE "ai_inbox_files" ADD COLUMN     "checkedAt" TIMESTAMP(3),
ADD COLUMN     "checkedById" TEXT;

-- CreateTable
CREATE TABLE "ai_slip_duplicate_decisions" (
    "id" SERIAL NOT NULL,
    "verdict" TEXT NOT NULL,
    "fileId" INTEGER NOT NULL,
    "readToken" TEXT NOT NULL,
    "slipNo" INTEGER NOT NULL,
    "otherFileId" INTEGER NOT NULL,
    "otherReadToken" TEXT NOT NULL,
    "otherSlipNo" INTEGER NOT NULL,
    "decidedById" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "ai_slip_duplicate_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_slip_duplicate_decisions_fileId_idx" ON "ai_slip_duplicate_decisions"("fileId");

-- CreateIndex
CREATE INDEX "ai_slip_duplicate_decisions_otherFileId_idx" ON "ai_slip_duplicate_decisions"("otherFileId");

-- AddForeignKey
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_checkedById_fkey" FOREIGN KEY ("checkedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "ai_inbox_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_otherFileId_fkey" FOREIGN KEY ("otherFileId") REFERENCES "ai_inbox_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──

ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_verdict_check"
  CHECK ("verdict" IN ('same','listed','different'));
ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_slips_check"
  CHECK ("slipNo" >= 1 AND "otherSlipNo" >= 1 AND ("fileId", "slipNo") <> ("otherFileId", "otherSlipNo"));
ALTER TABLE "ai_slip_duplicate_decisions" ADD CONSTRAINT "ai_slip_duplicate_decisions_revoked_check"
  CHECK (("revokedAt" IS NULL) = ("revokedById" IS NULL));

-- Các quyết định "cùng tờ" nối thành chuỗi, mỗi phiếu là đầu của tối đa một quyết định; phiếu lẻ nằm trong tối đa một bảng
-- kê. Hai lần xác nhận song song không để lại hai quyết định trái nhau.
CREATE UNIQUE INDEX "ai_slip_duplicate_decisions_copy_live_unique"
  ON "ai_slip_duplicate_decisions" ("fileId", "readToken", "slipNo", "verdict")
  WHERE "verdict" <> 'different' AND "revokedAt" IS NULL;
-- Một cặp "khác nhau" chỉ lưu một lần (code luôn đặt phiếu có id tệp và số thứ tự nhỏ hơn ở trước).
CREATE UNIQUE INDEX "ai_slip_duplicate_decisions_different_live_unique"
  ON "ai_slip_duplicate_decisions" ("fileId", "readToken", "slipNo", "otherFileId", "otherReadToken", "otherSlipNo")
  WHERE "verdict" = 'different' AND "revokedAt" IS NULL;
