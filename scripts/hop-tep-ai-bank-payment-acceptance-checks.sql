-- =============================================================================
-- KIỂM SAU NGHIỆM THU: GHI THANH TOÁN NCC TỪ SỔ NGÂN HÀNG — CHỈ ĐỌC
--
-- Chạy sau khi chủ đã ghi (và thử hoàn tác) các lô từ báo cáo đối chiếu sổ ngân hàng của Hộp tệp AI,
-- để kiểm sổ công nợ vật tư, liên kết UNC và audit khớp nhau. Không ghi gì: cả phiên ở chế độ chỉ đọc.
--
-- Mốc phát hành (UTC) tách dòng có từ trước với dòng mới; mặc định là lần phát hành tính năng
-- (15/12/2026 08:53 giờ Bangkok). Đổi bằng  -v moc_phat_hanh='YYYY-MM-DD HH:MI:SS'.
--
-- Chạy (PowerShell, psql chạy TRONG container Postgres, không cần mật khẩu):
--   docker cp scripts/hop-tep-ai-bank-payment-acceptance-checks.sql ngoquyen-bansao-pg:/tmp/kiem-ghi-ngan-hang.sql
--   docker exec ngoquyen-bansao-pg sh -c 'psql -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -f /tmp/kiem-ghi-ngan-hang.sql; rm -f /tmp/kiem-ghi-ngan-hang.sql'
--
-- Kết quả mong đợi ghi ở đầu từng mục. Repo công khai: khi chép kết quả vào biên bản chỉ ghi số đếm,
-- không ghi số tiền, tên NCC hay người nhận.
-- =============================================================================

SET default_transaction_read_only = on;
\pset footer off
\if :{?moc_phat_hanh}
\else
  \set moc_phat_hanh '2026-12-15 01:53:00'
\endif

-- 1. Dòng của các lô còn sống = liên kết còn sống = liên kết trỏ dòng thanh_toan vật tư còn sống.
--    Mong đợi: ba cột đầu bằng nhau; live_links_on_deleted_rows là dòng đã xóa tay chờ nhả ở lần ghi sau
--    (được phép, nhưng nên biết); live_links_in_undone_batches = 0.
SELECT (SELECT coalesce(sum("rowCount"), 0) FROM bank_payment_batches WHERE "undoneAt" IS NULL) AS live_batch_rows,
       (SELECT count(*) FROM bank_payment_links WHERE "releasedAt" IS NULL) AS live_links,
       (SELECT count(*) FROM bank_payment_links l JOIN ledger_transactions t ON t.id = l."ledgerTransactionId"
         WHERE l."releasedAt" IS NULL AND t."deletedAt" IS NULL
           AND t."ledgerType" = 'material' AND t."transactionType" = 'thanh_toan') AS live_links_on_live_rows,
       (SELECT count(*) FROM bank_payment_links l JOIN ledger_transactions t ON t.id = l."ledgerTransactionId"
         WHERE l."releasedAt" IS NULL AND t."deletedAt" IS NOT NULL) AS live_links_on_deleted_rows,
       (SELECT count(*) FROM bank_payment_links l JOIN bank_payment_batches b ON b.id = l."batchId"
         WHERE l."releasedAt" IS NULL AND b."undoneAt" IS NOT NULL) AS live_links_in_undone_batches;

-- 2. Không có hai liên kết còn sống cùng khóa UNC; mỗi lô có đúng rowCount liên kết.
--    Mong đợi: cả hai = 0.
SELECT (SELECT count(*) FROM (SELECT "bankKey" FROM bank_payment_links WHERE "releasedAt" IS NULL
                              GROUP BY 1 HAVING count(*) > 1) d) AS duplicate_live_keys,
       (SELECT count(*) FROM bank_payment_batches b
         WHERE b."rowCount" <> (SELECT count(*) FROM bank_payment_links l WHERE l."batchId" = b.id)) AS batches_with_wrong_link_count;

-- 3. Không dòng ghi từ ngân hàng nào đề ngày tới hết mốc chuyển đổi; trạng thái các dòng đó.
--    Mong đợi: rows_on_or_before_cutover = 0. Dòng đã duyệt / đã trả là việc của kế toán, chỉ để biết.
WITH cut AS (
  SELECT ("reviewJson" -> 'expected' ->> 'cutoverDate')::date AS d FROM import_runs
   WHERE adapter = 'vat-tu-chuyen-doi' AND status = 'committed'
   ORDER BY "committedAt" DESC NULLS LAST, id DESC LIMIT 1)
SELECT (SELECT d FROM cut) AS cutover,
       count(*) FILTER (WHERE t.date::date <= (SELECT d FROM cut)) AS rows_on_or_before_cutover,
       count(*) FILTER (WHERE t.status = 'pending') AS rows_pending,
       count(*) FILTER (WHERE t.status <> 'pending') AS rows_approved_or_paid
  FROM bank_payment_links l JOIN ledger_transactions t ON t.id = l."ledgerTransactionId"
 WHERE l."releasedAt" IS NULL;

-- 4. Audit từ mốc phát hành theo bảng và hành động.
--    Mong đợi: mỗi dòng sổ, liên kết, lô có audit tương ứng (kể cả hoàn tác), cộng audit của ghi phụ
--    (kỳ tháng, phiếu chờ, đông cứng lại). Mỗi dòng write_rolled_back phải giải thích được (lần ghi lỗi).
SELECT "tableName", action, count(*) FROM audit_logs
 WHERE "createdAt" >= :'moc_phat_hanh'
   AND ("tableName" IN ('BankPaymentBatch', 'BankPaymentLink', 'bank_payment_batches', 'LedgerTransaction',
                        'SupplierReconciliation', 'BankPayeeMapping', 'BankObjectCodeMapping')
        OR action = 'write_rolled_back')
 GROUP BY 1, 2 ORDER BY 1, 2;

-- 5. Kỳ đã ký được đông cứng lại từ mốc phát hành, theo cặp NCC × công trình.
--    Mong đợi: một lần mỗi cặp cho mỗi lô có ghi đè (và mỗi lần hoàn tác lô đó); không cặp nào ngoài các lô đó.
SELECT r."supplierId", r."projectId", count(*) AS refreezes
  FROM audit_logs a JOIN supplier_reconciliations r ON r.id::text = a."recordId"
 WHERE a."createdAt" >= :'moc_phat_hanh' AND a."tableName" = 'SupplierReconciliation'
   AND a."afterJson" ->> 'event' = 'refrozen_after_admin_edit'
 GROUP BY 1, 2 ORDER BY 1, 2;
SELECT count(*) FILTER (WHERE "adminOverride") AS override_batches,
       count(*) FILTER (WHERE "adminOverride" AND "undoneAt" IS NOT NULL) AS override_batches_undone
  FROM bank_payment_batches;

-- 6. «Ngày dữ liệu ERP»: thanh toán vật tư mới nhất không ghi từ ngân hàng, bây giờ và chỉ xét dòng có từ trước mốc.
--    Mong đợi: hai ngày bằng nhau; nếu khác thì manual_payments_since_release > 0 giải thích (đội nhập tay).
SELECT (max(t.date) FILTER (WHERE l.id IS NULL))::date AS erp_cutoff_now,
       (max(t.date) FILTER (WHERE l.id IS NULL AND t."createdAt" < :'moc_phat_hanh'))::date AS erp_cutoff_rows_before_release,
       count(*) FILTER (WHERE l.id IS NULL AND t."createdAt" >= :'moc_phat_hanh') AS manual_payments_since_release
  FROM ledger_transactions t
  LEFT JOIN bank_payment_links l ON l."ledgerTransactionId" = t.id AND l."releasedAt" IS NULL
 WHERE t."ledgerType" = 'material' AND t."transactionType" = 'thanh_toan' AND t."deletedAt" IS NULL;
