-- Hộp tệp AI: thêm loại bàn giao 'price_quotes' (báo giá NCC đọc từ hộp tệp, ghi vào supplier_price_quotes). Chỉ nới
-- CHECK (additive): build cũ không bao giờ ghi giá trị mới. Cùng tên ràng buộc, bỏ rồi dựng lại.
-- Rollback (chỉ khi chưa có dòng nào mang 'price_quotes'): dựng lại CHECK cũ không có 'price_quotes'.

ALTER TABLE "ai_inbox_files" DROP CONSTRAINT "ai_inbox_files_handoff_kind_check";
ALTER TABLE "ai_inbox_files" ADD CONSTRAINT "ai_inbox_files_handoff_kind_check"
  CHECK ("handoffKind" IS NULL OR "handoffKind" IN (
    'invoice_pdf','import_run','contract_scan','project_record','deliveries','acceptances','estimates','price_quotes','summary_only'
  ));
