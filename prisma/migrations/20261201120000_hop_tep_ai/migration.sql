-- Hộp tệp AI: bảng ai_inbox_files (một dòng = một tệp nhân viên tải lên) và module "hop-tep-ai" ở trạng thái
-- "development" (chỉ admin vào được cho tới khi bật "ready"). Chỉ thêm (additive): build cũ bỏ qua bảng mới.
-- Rollback (chỉ khi bảng rỗng; dòng đã bàn giao là dữ liệu thường của module đích):
--   DELETE FROM "module_availability" WHERE "moduleKey" = 'hop-tep-ai';
--   DROP TABLE "ai_inbox_files";

-- CreateTable
CREATE TABLE "ai_inbox_files" (
    "id" SERIAL NOT NULL,
    "uploaderId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "storedPath" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "fileSha256" CHAR(64) NOT NULL,
    "note" TEXT,
    "hintProjectId" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'uploaded',
    "stage" TEXT NOT NULL DEFAULT 'classify',
    "readAttempts" INTEGER NOT NULL DEFAULT 0,
    "readStartedAt" TIMESTAMP(3),
    "readError" TEXT,
    "aiModel" TEXT,
    "aiPromptVersion" TEXT,
    "aiRequestId" TEXT,
    "aiStopReason" TEXT,
    "aiUsage" JSONB,
    "proposal" JSONB,
    "confirmed" JSONB,
    "extraction" JSONB,
    "handoff" JSONB,
    "handoffKind" TEXT,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "discardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_inbox_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_inbox_files_storedPath_key" ON "ai_inbox_files"("storedPath");

-- CreateIndex
CREATE INDEX "ai_inbox_files_status_createdAt_idx" ON "ai_inbox_files"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ai_inbox_files_uploaderId_createdAt_idx" ON "ai_inbox_files"("uploaderId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_inbox_files_fileSha256_idx" ON "ai_inbox_files"("fileSha256");

-- AddForeignKey
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_uploaderId_fkey" FOREIGN KEY ("uploaderId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_hintProjectId_fkey" FOREIGN KEY ("hintProjectId") REFERENCES "projects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──

ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_status_check"
  CHECK ("status" IN ('uploaded','reading','proposed','extracting','extracted','handed_off','discarded'));
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_stage_check"
  CHECK ("stage" IN ('classify','extract'));
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_mime_check"
  CHECK ("mimeType" IN ('application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
-- Tối đa 20 MB.
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_size_check"
  CHECK ("sizeBytes" BETWEEN 1 AND 20971520);
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_sha_check"
  CHECK ("fileSha256" ~ '^[0-9a-f]{64}$');
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_attempts_check"
  CHECK ("readAttempts" BETWEEN 0 AND 3);
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_note_check"
  CHECK ("note" IS NULL OR char_length("note") <= 200);
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_handoff_kind_check"
  CHECK ("handoffKind" IS NULL OR "handoffKind" IN (
    'invoice_pdf','import_run','contract_scan','project_record','deliveries','acceptances','estimates','summary_only'
  ));

-- Trạng thái nào thì phải có dữ liệu đó.
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_proposed_check"
  CHECK ("status" <> 'proposed' OR "proposal" IS NOT NULL);
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_extracted_check"
  CHECK ("status" <> 'extracted' OR "extraction" IS NOT NULL);
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_handed_off_check"
  CHECK ("status" <> 'handed_off' OR ("handoffKind" IS NOT NULL AND "confirmedAt" IS NOT NULL));
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_discarded_check"
  CHECK ("status" <> 'discarded' OR "discardedAt" IS NOT NULL);

-- Một người không tải cùng một tệp hai lần (trừ dòng đã bỏ). Trùng với tệp của người khác thì được, chủ thấy ghi chú.
CREATE UNIQUE INDEX "ai_inbox_files_uploader_sha_live_unique"
  ON "ai_inbox_files" ("uploaderId", "fileSha256")
  WHERE "status" <> 'discarded';

-- Module mới đóng (development) cho tới khi admin bật ở trang phát hành module.
INSERT INTO "module_availability" ("moduleKey", "status") VALUES ('hop-tep-ai', 'development');
