# Red team (Failure Mode Analyst): bank-ledger reconciliation plan

Scope: `plan.md` and phases 1–4 of `plans/261207-0237-hop-tep-ai-doi-chieu-chi-ngan-hang/`. I only read the repo and
connected to no database. Two throwaway node probes in the session scratchpad applied the prototype's TCVN3 table
(`research/tcvn3_prototype.py`) to synthetic strings. No repo file was changed.

## Finding 1: The leftover-character check flags correctly decoded Vietnamese, so no real file can be handed off
- **Severity:** Critical
- **Location:** Phase 1, "Các bước" step 7 and "Tiêu chí hoàn thành" (`oddCharRows = 0`); Phase 3, "Tạo mới" `handoff-bank-ledger.ts` ("`oddCharRows > 0` quá 5% dòng thì ném lỗi")
- **Flaw:** Step 7 counts a row as garbled if, after decoding, its description "còn ký tự trong bảng TCVN3 hoặc dải U+00A0–U+00FF". TCVN3 source code points include á â ã è é ê í ì ó ò ô õ ù ú ý, and those letters are also correct Unicode output, all inside U+00A0–U+00FF. Correct text is therefore flagged. The table is also wrong: the plan specifies "bảng 67 ký tự 1:1" and tests "khứ hồi đủ 67 ký tự", but the prototype maps 74 characters (67 lowercase plus ĂÂĐÊÔƠƯ from `¡¢§£¤¥¦`).
- **Failure scenario:** On the real file (1,146 rows), descriptions such as "Thanh toán…", "…tháng 5" or "…Cầu Tiên Thanh" are all flagged, far above 5%. `handOffBankLedger` throws on every real bank ledger and the item stays `proposed`, so the feature is unusable. The Phase 1 gate (`oddCharRows = 0` on the real file) cannot pass. Dropping only the U+00A0–U+00FF clause does not help, because the "still in the table" clause still matches á/â/ê/ô. With a 67-entry port, `§` (Đ) stays undecoded in "ĐT.354" and "GĐ 1", and the broken metric cannot tell that apart from good text.
- **Evidence:** `research/tcvn3_prototype.py:2-3` (both strings are 74 characters long; U+00AD is at index 56). In the probe, `decode(encode(s))` reproduces `s` exactly, yet the plan's rule flags 3 of 5 synthetic descriptions: "toán", "tháng" and "Tiên" (offending characters á, à, ê).
- **Suggested fix:** Count as garbled only characters in U+0080–U+00FF that are not Vietnamese letters, i.e. the symbol subset ¡¢£¤¥¦§¨©ª«¬­®°±²³´µ¶·¸¹º»¼½¾¿ÆÇÐÑ×ØÞßäåæçëîïñö÷øûüþ. Port all 74 entries. Add a test that correctly decoded text with á/ê/ô gives 0, and one that an unmapped .VnTimeH code gives more than 0.

## Finding 2: Encoding and `bookKind` detection mis-read Unicode and per-account "Sổ chi tiết TK" exports
- **Severity:** High
- **Location:** Phase 1, "Các bước" step 1 and "Test › Nhận diện"; Phase 2, steps 5.4 and 9; Phase 4, the paragraph on `cash` books
- **Flaw:** (a) Step 1 tries TCVN3 first and keeps the first decoding whose title matches. "Sổ chi tiết TK" and all six required headers ("Ngày", "Số CT", "Diễn giải", "Tài khoản", "Thu", "Chi") come out of `decodeTcvn3` unchanged, because their accented letters are U+1Exx and outside the table. A Unicode export of that ledger is therefore labelled `tcvn3`, and its descriptions are garbled ("Tiên"→"Tiờn", "cây"→"cõy", "Phòng"→"Phũng"). The tests cover a Unicode bank book only, which is safe because the "â" in "Ngân" changes. (b) Every title starting with "so chi tiet tk" becomes `cash`. That title is the accounting software's generic per-account ledger: 111x cash, 1121x bank sub-accounts, and 331 payables.
- **Failure scenario:** The owner was told that the better inputs are "Sổ chi tiết TK 1121x" and the TK 331 detail ledger. Suppose they upload "Sổ chi tiết TK 1121A". It becomes `cash`, so pass 4 compares `cashVnd` instead of `bankVnd`. Transfers recorded only on Chi tiền Dự án then fail to match and appear as false "Chưa ghi nhận", and the reverse section is silently hidden. A TK 331 ledger with the same layout has 112x in the counter column, gives 0 payables, and the page says "sổ quỹ tiền mặt chi cho đội nội bộ". That explanation is wrong and nothing warns the owner. A Unicode copy of any of these files, for example after a font conversion, also has its rules fail to match without warning.
- **Evidence:** Plan Phase 1 step 1: "bắt đầu bằng `so chi tiet tk` (→ `cash`)". `reports/debate-evidence-packet.md:18,26` (cash book = "Sổ chi tiết TK"). User memory `accounting-ledger-exports-tcvn3.md`: "The recommended inputs are Sổ chi tiết TK 1121x and Sổ chi tiết công nợ TK 331 theo đối tượng"; supplier payments go out from the 1121x sub-accounts. Probe output: "Sổ chi tiết TK 1121A", "Ngày", "Tài khoản" → UNCHANGED; "Sổ tiền gửi Ngân hàng" → CHANGED.
- **Suggested fix:** Parse the account number from the title: 111x → `cash`; 112x → bank sub-account (match `bankVnd`; keep the reverse section off and say it covers one account only); anything else → `null`. Choose the encoding on a sample that the decode actually changes, such as the descriptions of the data rows. Add Unicode fixtures for "Sổ chi tiết TK 1111" and "Sổ chi tiết TK 1121A".

## Finding 3: The guard that keeps the bank ledger away from the AI checks a state that cannot occur, and its test passes without it
- **Severity:** High
- **Location:** Phase 3, the "Sửa" table row for `classify-queue.ts`; Phase 3 Test "Nhận diện … 'Cho AI đọc' bị từ chối"; Phase 3 step 5 (files uploaded before the release)
- **Flaw:** The plan rejects files where `proposal.docType = bank_ledger` inside `classifyDocument`. That function receives only `(mimeType, storedPath)`, and it runs only for rows that are `uploaded` or `reading` with `proposal IS NULL`. The check can never fire. The planned test runs after detection, when the item is already `proposed`, and the existing status check rejects it. The test passes with no new code.
- **Failure scenario:** A bank file uploaded before the release sits in `uploaded` with `EXCEL_NO_TEMPLATE`. The list labels it "Không khớp mẫu — cho AI đọc bản tóm tắt được" and lets it be ticked. The owner presses "Cho AI đọc" instead of "Nhận diện mẫu Excel". `inspectExcel` returns the new `bank_ledger` result. If that result carries `workbook` (convenient for `detectExcelTemplate`), tsc stays quiet and `workbookToCsv` writes the first rows of every company bank transaction to the spool for Claude CLI. That breaks the decision in plan.md:25 that the bank ledger never leaves the system, and it uses an AI read attempt.
- **Evidence:** `lib/hop-tep-ai/classify-queue.ts:55` (signature), `:57-60` (`inspectExcel` → `workbookToCsv(inspection.workbook)`), `:78` (rejects rows not `uploaded`/`reading`). `lib/hop-tep-ai/inbox-store.ts:47` (claim requires `proposal: DbNull`). `app/(app)/hop-tep-ai/inbox-tabs.tsx:27-28` (any `uploaded` row is selectable). `app/(app)/hop-tep-ai/inbox-list.tsx:49` (label).
- **Suggested fix:** In `classifyDocument`, add `if (inspection.kind === "bank_ledger") throw …` before the claim. Test it on a bank fixture still in `uploaded`, both never detected and with `EXCEL_NO_TEMPLATE`, and assert that no spool job exists and `readAttempts` is unchanged.

## Finding 4: Completed, paused or soft-deleted projects drop out, which creates false "missing" rows and false reverse rows for a whole year
- **Severity:** High
- **Location:** Phase 2 step 3 ("Dự án không còn hoạt động bị bỏ khỏi tập"); Phase 3 `rule-service.ts` ("mọi dự án đang hoạt động"); Phase 3 `reconcile-data.ts` ("dự án, NCC, Chủ thể")
- **Flaw:** In this codebase "đang hoạt động" means `status = 'active'` and not deleted. Projects also move to `completed` or `paused`, and soft-deleting a project or supplier does not check for live ledger rows. A bank file covers about a year (03/01–05/12), so projects finished during that year are certain to appear.
- **Failure scenario:** TL-SH is marked `completed` in October. Its rules lose all candidates, so its UNCs fall to "Chưa rõ công trình". Under step 6, round-number amounts cannot auto-match, so ERP-recorded payments show as "Chưa ghi nhận". The matching ERP rows stay unused and also show in "ERP có, sổ ngân hàng không có", a second false alarm. The owner cannot fix this with a rule, because rule creation rejects non-active projects. A ledger row whose supplier was soft-deleted renders without a name and links to a deleted supplier.
- **Evidence:** `lib/hop-tep-ai/candidates.ts:3,16` (`ACTIVE_PROJECT = { deletedAt: null, status: "active" }`). `lib/master-data/project-service.ts:156` (status `active|completed|paused`), `:137-140` (soft delete with no check). `lib/master-data/supplier-service.ts:58-61` (same). `lib/hop-tep-ai/inbox-queries.ts:211` (the owner card loads active projects only and is likely to be reused for the rule picker).
- **Suggested fix:** Use "not soft-deleted, any status" for inference, rule candidates and the project picker, and show the status as a badge. Load names including soft-deleted rows. Warn only for soft-deleted projects.

## Finding 5: A handed-off bank file is frozen with no re-read path, failed gates have no way out, and discarded rows keep their handoff kind
- **Severity:** Medium
- **Location:** plan.md decision "Lưu dòng đã đọc"; Phase 1 risk table rows 1 and 3 (parser fixes); Phase 3 `handoff-bank-ledger.ts`, `reconcile-data.ts` (`{ error }`), migration item 4 (rollback), and the "có tệp sổ ngân hàng mới hơn" flag
- **Flaw:** The handoff can run only once, and the parsed rows are stored at that moment. The Phase 1 risk table itself plans post-release parser changes (missing .VnTimeH characters, new column variants), but files already handed off keep the old parse. A file that fails a gate has no override.
- **Failure scenario:** (a) A table fix ships, but existing reports still show garbled descriptions that never match rules. The only remedy, discard and re-upload, is not documented. (b) Any future `bankLedgerExtractionSchema` change turns every old report into `{ error }` for good. (c) A single row the parser drops, such as a negative correction ("ghi âm") or a 31/02 date (Phase 1 step 3), makes the total check fail. The file then sits in "Chờ xác nhận" forever. (d) Discard changes only `status` and `discardedAt`, so `handoffKind = bank_reconciliation` stays. A query keyed on that kind shows the "newer file" banner for a discarded upload. The migration's rollback condition ("chỉ khi chưa có dòng nào mang `bank_reconciliation`") can never be met after the production acceptance test, because those rows cannot be removed by discarding.
- **Evidence:** `lib/hop-tep-ai/handoff-tx.ts:90` (rejects when `handoff !== null`). `lib/hop-tep-ai/inbox-store.ts:125-130` (discard data: `status`, `discardedAt` only). `prisma/migrations/20261201120000_hop_tep_ai/migration.sql:90-91` (`handed_off` requires `handoffKind`).
- **Suggested fix:** Add an owner action "Đọc lại tệp" that re-parses the stored file and replaces `extraction` under the row lock, with a version bump and a check that the kind is `bank_reconciliation`. On a total mismatch, list the offending rows and treat negative amounts as signed. Filter the banner on `status = 'handed_off'` and on `bookKind`. Write the rollback data step explicitly.

## Finding 6: A living report stored in a one-shot inbox breaks with monthly files and long history
- **Severity:** Medium
- **Location:** Phase 3 `reconcile-data.ts` (banner = "`periodTo` lớn hơn"); Phase 2 step 9 (reverse window `[đầu kỳ, cuối kỳ]`) and step 5.2 (N:1 up to ±35 days); Phase 4 user guide "cách xuất sổ"
- **Flaw:** Each file is reconciled on its own, but matches cross month boundaries: the ERP window is ±40 days and N:1 reaches ±35 days. The banner compares only `periodTo`. The owner list keeps only the 200 most recent handoffs.
- **Failure scenario:** The owner uploads monthly exports. A UNC on 30/01 matches an ERP row dated 02/02 in January's report. February's report does not contain that UNC, so the 02/02 row appears under "ERP có, NH không có". Every month boundary creates false reverse rows, and N:1 groups split across months turn both halves into "Chưa ghi nhận". Every month except the latest shows "có tệp sổ ngân hàng mới hơn", although none is superseded, and a cash book with a later end date sets the banner on the bank report. After 200 newer handoffs the report disappears from "Đã chuyển", although success criterion 5 expects the owner to keep coming back to it.
- **Evidence:** `lib/hop-tep-ai/inbox-queries.ts:23` (`HISTORY_LIMIT = 200`), `:113` (`take: HISTORY_LIMIT`). The plan's own windows: Phase 3 "[đầu kỳ − 40 ngày, cuối kỳ + 40 ngày]", Phase 2 step 5.2 "±35 ngày".
- **Suggested fix:** The user guide should tell the owner to export year-to-date, with each re-export replacing the previous one. Show the banner only when another live file of the same `bookKind` covers this file's period. Leave ERP rows near the period edges out of the reverse section, or label them. Pin `bank_reconciliation` items in the list or give them a filter.

## Finding 7: The cutoff is a single global maximum date, so one typo or one fast team wipes out the "Sau ngày dữ liệu ERP" section
- **Severity:** Medium
- **Location:** Phase 2 step 5.5; Phase 3 `reconcile-data.ts` ("ngày cắt = ngày thanh toán vật tư mới nhất")
- **Flaw:** The prototype took the cutoff as a manual argument. The port derives it from the latest `thanh_toan` date, and nothing stops future-dated entries.
- **Failure scenario:** One team enters a payment as 15/12 instead of 15/11, or keeps its entries up to date while others lag. The cutoff jumps to the end of the bank file. The five late-November UNCs of the slower teams move from "Sau ngày dữ liệu ERP" to "Chưa ghi nhận", the false alarm Phase 4 section 5 exists to prevent. The plan also does not say whether the maximum is taken inside the ±40-day window or across all rows.
- **Evidence:** `research/reconcile_bank_prototype.py:3,11-12` (manual cutoff). `lib/cong-no-vt/schemas.ts:29` (`date: z.string().min(1, …)`, no upper bound).
- **Suggested fix:** Set the cutoff to min(today, latest date), compute it per project (or per Chủ thể), show it per project group, and fix the query window in the spec.

## Finding 8: The link table with a composite key is not audited, and rule creation is not atomic
- **Severity:** Medium
- **Location:** Phase 3, migration item 3 (`bank_description_rule_projects`, key `(ruleId, projectId)`); Phase 3 `rule-service.ts` ("Ghi bằng create/update từng dòng để có audit tự động"); Phase 3 Test "dòng audit có"
- **Flaw:** The audit extension names rows by their `id` column, or by key columns listed in `NON_ID_PRIMARY_KEYS`. The link table has no `id`, and `lib/audit-record-id.ts` is not in the plan's file list. Nested `create` bypasses the audit extension altogether. The plan also does not say that a rule and its links are written in one transaction.
- **Failure scenario:** Link inserts are silently left unaudited, or `audit-record-id.test.ts` fails late in CI. If `createRule` fails after inserting the rule row, a `project` rule with no projects remains. At priority 3 it wins the highest-priority selection in Phase 2 step 3, overrides correct lower-priority rules, and turns every UNC it matches into "Chưa rõ" with a warning.
- **Evidence:** `lib/audit-record-id.ts:14-21`; `lib/__tests__/audit-record-id.test.ts:24-34`; `lib/prisma.ts:16` (nested writes bypass the extension), `:179` (no audit row when the record id is null).
- **Suggested fix:** Register `BankDescriptionRuleProject: ["ruleId", "projectId"]`, or give the table an `id`. Write the rule and its links in one `$transaction` with individual `create` calls. When reading, ignore `project` rules that have no links.

## Finding 9: The parity check cannot see the reverse list, and the spec already deviates from the prototype without saying so
- **Severity:** Medium
- **Location:** Phase 2 step 2 ("giữ đúng prototype"), step 9, and the parity check in "Tiêu chí hoàn thành"; plan.md:31 ("giữ kết quả 94/25/5/9")
- **Flaw:** (a) Step 2 uses `tam ung tien theo hd`, while the prototype matches only `tạm ứng tiền theo hđ số 2606`. (b) The prototype takes the reverse window from the TK 331 rows only, whereas the plan uses the whole-file period (Phase 1: "kỳ 03/01–05/12/2026"). (c) The parity check compares UNC statuses only. (d) Parity runs on the dev copy, whose project codes differ from production, yet the "equivalent rule set" names ĐHHP-KTX, TC-NDV, CDV and "DCX - GT05".
- **Failure scenario:** Any other "Tạm ứng tiền theo HĐ…" payment, for example an advance to a lawyer, moves into scope, appears as "Chưa ghi nhận", and creates a parity difference that step 6 does not allow. That leads either to an endless "fix to 0" loop or to the difference being waved through. The reverse list moves away from "9" with no check catching it. On dev, the rules for codes that do not exist lose their candidates, producing unexplained differences.
- **Evidence:** `research/reconcile_bank_prototype.py:23` (2606-only regex), `:262-263` (`bank_start`/`bank_end` from the 331 rows, `erp_only`). `reports/debate-evidence-packet.md:55` (dev codes differ from production).
- **Suggested fix:** Keep the prototype regex verbatim, or record the broadening as a second intentional difference. Define `periodFrom`/`periodTo` explicitly and add the reverse list to the parity diff. Run parity with a dev code map and list the expected differences in advance.

## Finding 10: Full-workbook parsing and repeated recomputation block the only Node process; the audit stores the parsed rows
- **Severity:** Medium
- **Location:** Phase 1 step 3 ("Trần 20.000 dòng"); Phase 3 risk table ("Đọc tệp nằm ngoài khung"); Phase 3 `reconcile-data.ts`; Phase 4 completion criterion (under 2 seconds)
- **Flaw:** Parsing needs a second full `XLSX.read`, because detection reads only 61 rows. The plan does not bound that read. The 20,000-row cap is checked only after the walk, so it does not limit the read. Moving the parse outside the 60-second transaction does not take it off the event loop. The extraction update has no `select`, so its audit `afterJson` is the whole row, and audit rows are committed even when the transaction rolls back.
- **Failure scenario:** An export declaring a large range or heavy formatting makes `sheet_to_json` walk the declared range synchronously during "Mở bảng đối chiếu", and production stalls for every user (a double-click doubles the cost). Every page open and every rule save (`revalidatePath`) reruns the 1:N and N:1 combinations; for a 20,000-row file with about 2,700 payables, the 2-second target, measured on one 1,146-row file, has no bound. Each attempt writes the payables JSON (about 40 KB here, megabytes at the cap) into `audit_logs`.
- **Evidence:** `lib/hop-tep-ai/excel-signature.ts:43-44` (`sheetRows: HEAD_ROWS`). `lib/hop-tep-ai/zip-guard.ts:18-21` (allows 50 MB unpacked). `lib/hop-tep-ai/excel-to-csv.ts:47-57` (existing cell-walk clamp pattern). `lib/hop-tep-ai/handoff-tx.ts:26`. `lib/prisma.ts:25-31` (audit on a separate connection survives rollback).
- **Suggested fix:** Read with `sheetRows: cap + 1`, or walk cells as `excel-to-csv` does, and refuse before walking when `!ref` exceeds the cap. Pass `select: HANDOFF_AUDIT_SELECT` on the extraction update. Measure page time on a synthetic 20,000-row file.

## Fact check

| Claim (phase) | Result |
|---|---|
| `lib/hop-tep-ai` ≈ 6,150 lines (packet) | VERIFIED (`wc`: 6,147) |
| `createMaterialTransaction` at `material-ledger-service.ts:91`, opens its own transaction (plan.md) | VERIFIED :91; transaction only in the `overrideLocked` branch (:99-100); default branch `service.create` (:95) UNVERIFIED |
| Backup procedure and port map in `deploy.md` (plan.md, P4) | VERIFIED `docs/operations/deploy.md:21-30,49` |
| `readWorkbookHead`, `HEAD_ROWS = 61` (P1) | VERIFIED `excel-signature.ts:29,43-44` |
| `normHeader` at `excel-utils.ts:56` (P1, P2) | VERIFIED |
| `matchTemplates` exists (P1) | VERIFIED `excel-signature.ts:187` |
| `excel-signature.test.ts` builds fixtures with `aoa_to_sheet` (P1) | VERIFIED |
| `normVtName` exists (P2) | VERIFIED `lib/text/norm-vt-name.ts` |
| "Bảng 67 ký tự" (P1) | FAILED: prototype has 74 (`tcvn3_prototype.py:2-3`) |
| `U+00AD → ư` (P1) | VERIFIED (index 56) |
| `oddCharRows` detects leftovers (P1) | FAILED (probe: flags 3 of 5 correct rows) |
| Prototype `classify` 18–42, merge 67–84, `cross_ok` 95–101, group branch 122–131, 1:1 at 141, N:1 153–172, 1:N 174–194, cash page 196–214, hints 223–254, date flag 256–259 (P2) | VERIFIED (cash page ends at :212) |
| `toBusinessDateUtc` at `business-date.ts:37` (P2) | VERIFIED |
| `classifyScope` keeps the prototype (P2) | FAILED: `tạm ứng` broadened (`reconcile_bank_prototype.py:23`) |
| `withInboxHandoff` at `handoff-tx.ts:81` (P3) | VERIFIED |
| `handoff-import.ts:59–92`, `checkXlsxZip` at :71 (P3) | VERIFIED |
| `confirmItem` at `inbox-confirm.ts:132–173` (P3) | VERIFIED (ends at 174) |
| `inspectExcel` :33 and `detectExcelTemplate` :63 (P3) | VERIFIED |
| CHECK-widening pattern in `20261203120000` (P3) | VERIFIED `migration.sql:5-9` |
| `HANDOFF_KINDS` :12, `DOC_TYPES` :18 (P3) | VERIFIED |
| `classify-schema.ts:16` enum (P3) | VERIFIED |
| `Proposal` at `proposal-resolve.ts:47` (P3) | VERIFIED |
| `baseProposal` :18, `EXCEL_DOC_TYPES` :14, `EXCEL_AI_DOC_TYPES` :16 (P3) | VERIFIED |
| `classifyDocument` at :55 rejects `proposal.docType = bank_ledger` (P3) | Line VERIFIED; check FAILED: the function has no proposal input and only sees `proposal IS NULL` rows |
| `bank_ledger` blocked at `inbox-confirm.ts:137` (P3) | VERIFIED for Excel only; a non-Excel payload with `bank_ledger` passes `:29,40` → `summary_only` at :172 |
| `DetectOutcome.result` at `inbox-service.ts:130`; guard pattern at :138–141 (P3) | VERIFIED |
| `handoffHref` at `inbox-queries.ts:58` needs a change (P3) | VERIFIED location; change redundant: the default at :69 already returns `/hop-tep-ai/{id}` |
| `risk-manifest-lib-server-actions.ts:54`; `module-release-entrypoints.test.ts:219–271` (P3) | VERIFIED |
| `test/helpers/hop-tep-ai-world.ts` (P3) | VERIFIED |
| "Ghi create/update từng dòng → audit tự động" for the link table (P3) | FAILED: needs `audit-record-id.ts:14-21` registration |
| `EXCEL_NO_TEMPLATE` files can be detected again (P3 step 5) | VERIFIED from the list (`inbox-tabs.tsx:27-28,50`, `excel-detect.ts:67`); not from the item page (`page.tsx:207` requires `readError === null`) |
| `page.tsx` :40 / :78 / :152 / :163 / :207 (P4) | VERIFIED |
| `confirm-card.tsx` :24 / :53; `inbox-tabs.tsx` :60 (P4) | VERIFIED |
| User guide §4a table; `system-architecture.md`; `project-changelog.md` (P4) | VERIFIED (`hop-tep-ai.md:70-79`) |
| Index `(ledgerType, transactionType, date)` missing (P4) | VERIFIED: only `(ledgerType, entityId, partyId, projectId, date)` exists |

## Contract consumers

**`DocType` gains `bank_ledger` (12 consumers):**
1. `lib/hop-tep-ai/classify-schema.ts:16` — AI enum; the plan excludes it.
2. `lib/hop-tep-ai/inbox-confirm.ts:29,40` — CONFIRMABLE / zod enum widen automatically. **The plan has no rejection based on the payload.**
3. `lib/hop-tep-ai/excel-proposal.ts:14,16,51` — covered.
4. `app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx:24,51-53` — covered in Phase 4; the PDF option list widens.
5. `confirm-card.tsx:102,104` — labels only.
6. `app/(app)/hop-tep-ai/[itemId]/proposal-facts.tsx:24` — label.
7. `app/(app)/hop-tep-ai/inbox-list.tsx:101` — label.
8. `lib/hop-tep-ai/inbox-queries.ts:92-97,125` — `ownerTab`: a proposed `bank_ledger` file goes to `to_confirm`.
9. `lib/hop-tep-ai/detail-read.ts:78` — partial map, returns null; safe.
10. `lib/hop-tep-ai/proposal-resolve.ts:49,141` — AI subset; safe.
11. `app/(app)/hop-tep-ai/[itemId]/page.tsx:153` — `confirmedType`.
12. `lib/hop-tep-ai/classify-prompt.ts:53-60` — hand-written guide; not derived, unaffected.

**`HandoffKind` gains `bank_reconciliation` (11 consumers):**
1. Migration CHECK `20261201120000:80-83` / `20261203120000:5-9` — covered.
2. `handoff-tx.ts:139` — type.
3. `inbox-queries.ts:58-70` — redundant change.
4. `inbox-queries.ts:139,224` — casts.
5. `inbox-list.tsx:54` — label.
6. `page.tsx:168-169` — label, plus a "Mở nơi đã chuyển" link pointing to the same page.
7. `handoff-record.ts:28,40` — whitelist excludes the kind; safe.
8. `inbox-scan-attach.ts:46` — whitelist; safe.
9. `quote-document-backfill.ts:154` — filters `price_quotes` only.
10. `delivery-duplicates.ts:91` — filters `deliveries` only.
11. `inbox-store.ts:125-130` — **discard keeps `handoffKind`** (Finding 5).

**Excel inspection / detect result gains `bank_ledger` (6 consumers):**
1. `classify-queue.ts:57-60` — **wrong guard** (Finding 3).
2. `excel-detect.ts:63-83` — covered.
3. `inbox-service.ts:130,148` — covered.
4. `inbox-tabs.tsx:60` — covered in Phase 4.
5. `item-actions.tsx:76-79` — treats any result other than `error` as success; safe.
6. `excel-detect.ts:83` — audit `after: result`.

**Readers of the `extraction` column (10)**, all gated on `status = extracted` or another handoff kind, so none read bank rows:
- `acceptance-review-data.ts:37`, `delivery-review-data.ts:30`, `estimate-review-data.ts:26`, `price-quote-review-data.ts:41`
- `estimate-commit.ts:119`, `price-quote-commit.ts:184`, `quote-document-backfill.ts:155`
- `inbox-confirm.ts:124`, `detail-read.ts:94`, `inbox-store.ts:60`

**Counters and notifications:** tab counts at `inbox-tabs.tsx:37-41`; `notifyOwnerOfUpload` runs only on upload (`inbox-service.ts:80`). Neither is affected.

## Unresolved questions
- Are 331 payments to đội thi công recorded in the labour ledger (`ledgerType = labor`)? The loader reads `material` only, so they would always show as "Chưa ghi nhận". I could not check without the database.
- Does production already contain the bank file in the inbox, as `uploaded`, `proposed`/`other`, or `summary_only`? Phase 3 step 5 depends on it.
- Is the "newer file" banner meant to mean "superseded" (same or covering period) or simply "later"?

Status: DONE_WITH_CONCERNS
Summary: 1 Critical, 3 High, 6 Medium. The leftover-character check refuses every real file. Detection misclassifies per-account and Unicode ledgers. The guard against sending the bank ledger to the AI keys on a state that cannot occur. Completed projects create false "missing" rows.
Concerns/Blockers: Plan review only. No database was used and nothing was run except two scratchpad probes; the user-memory evidence (recommended 1121x/331 inputs) is not in the repo.
