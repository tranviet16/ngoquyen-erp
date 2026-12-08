-- Hộp tệp AI: đối chiếu chi ngân hàng trả NCC (TK 331) với sổ công nợ. Chỉ thêm (additive):
--   1. nới CHECK loại bàn giao với 'bank_reconciliation' (tệp sổ ngân hàng giữ bản đọc trong "extraction");
--   2. bảng quy tắc suy công trình từ diễn giải do chủ quản lý, và bảng dự án của từng quy tắc.
-- Build cũ không bao giờ ghi giá trị mới và bỏ qua hai bảng mới.
--
-- Rollback (sao lưu trước):
--   DROP TABLE "bank_description_rule_projects";
--   DROP TABLE "bank_description_rules";
--   Muốn dựng lại CHECK cũ thì trước hết đưa các tệp đã bàn giao kiểu mới ra khỏi giá trị mới:
--   UPDATE "ai_inbox_files" SET "status" = 'discarded', "discardedAt" = now(), "handoffKind" = 'summary_only',
--     "extraction" = NULL WHERE "handoffKind" = 'bank_reconciliation';
--   rồi dựng lại CHECK như migration 20261203120000_hop_tep_ai_price_quotes.

ALTER TABLE "ai_inbox_files" DROP CONSTRAINT "ai_inbox_files_handoff_kind_check";
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_handoff_kind_check"
  CHECK ("handoffKind" IS NULL OR "handoffKind" IN (
    'invoice_pdf','import_run','contract_scan','project_record','deliveries','acceptances','estimates','price_quotes',
    'bank_reconciliation','summary_only'
  ));

-- CreateTable
CREATE TABLE "bank_description_rules" (
    "id" SERIAL NOT NULL,
    "position" INTEGER NOT NULL,
    "anyPhrases" JSONB NOT NULL,
    "allPhrases" JSONB NOT NULL DEFAULT '[]',
    "excludePhrases" JSONB NOT NULL DEFAULT '[]',
    "outcome" TEXT NOT NULL,
    "label" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "bank_description_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_description_rule_projects" (
    "ruleId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "related" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "bank_description_rule_projects_pkey" PRIMARY KEY ("ruleId","projectId")
);

-- CreateIndex
CREATE INDEX "bank_description_rule_projects_projectId_idx" ON "bank_description_rule_projects"("projectId");

-- AddForeignKey
ALTER TABLE "bank_description_rule_projects" ADD CONSTRAINT "bank_description_rule_projects_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "bank_description_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_description_rule_projects" ADD CONSTRAINT "bank_description_rule_projects_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Ràng buộc viết tay (Prisma không biểu diễn được) ──
-- Độ dài từng cụm (2–60 ký tự; ≥ 4 với quy tắc ngoài phạm vi) kiểm ở tầng dịch vụ.

ALTER TABLE "bank_description_rules" ADD CONSTRAINT "bank_description_rules_outcome_check"
  CHECK ("outcome" IN ('project','out_of_scope'));
ALTER TABLE "bank_description_rules" ADD CONSTRAINT "bank_description_rules_phrases_check"
  CHECK (
    jsonb_typeof("anyPhrases") = 'array' AND jsonb_array_length("anyPhrases") BETWEEN 1 AND 5
    AND jsonb_typeof("allPhrases") = 'array' AND jsonb_array_length("allPhrases") <= 3
    AND jsonb_typeof("excludePhrases") = 'array' AND jsonb_array_length("excludePhrases") <= 3
  );
ALTER TABLE "bank_description_rules" ADD CONSTRAINT "bank_description_rules_label_check"
  CHECK ("label" IS NULL OR char_length("label") <= 60);
ALTER TABLE "bank_description_rules" ADD CONSTRAINT "bank_description_rules_note_check"
  CHECK ("note" IS NULL OR char_length("note") <= 200);

-- Đọc quy tắc đang hoạt động theo thứ tự.
CREATE INDEX "bank_description_rules_position_live_idx" ON "bank_description_rules" ("position", "id") WHERE "deletedAt" IS NULL;
