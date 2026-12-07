# Red team (Assumption Destroyer): plan "Hộp tệp AI: đối chiếu chi ngân hàng trả NCC"

Reviewer role: Fact Checker + Contract Verifier. Read-only. No database was touched. I checked the claims with grep/read on the repo. I ran one local Python check on `research/tcvn3_prototype.py`, which is pure string mapping with no I/O.

## Finding 1: Three priority levels with same-level union cannot encode the prototype's if-chain, so the parity gate cannot be guaranteed
- **Severity:** High. It becomes Critical the first time the real file has a description that carries keywords from two branches.
- **Location:** Phase 2, sections "Các bước" step 3 (the "Bộ quy tắc tương đương chuỗi `if`" bullet) and "Tiêu chí hoàn thành" (parity). Phase 3, "Tệp" migration item 2 (`priority BETWEEN 1 AND 3`).
- **Flaw:** The prototype's `classify` is an ordered decision list with six branches. Its order is: hiệu bộ > (nhà lớp học | trường mn trại chuối) > cây xanh > (tiên thanh | gt số 18, then a nested sông hồng/việt úc test that applies only inside that branch and only when exactly one of the two appears) > ktx > trại chuối. The first match wins. The plan maps this onto 3 levels. Within one level it takes the union of matches, and it has no conjunctions: "sông hồng" → TL-SH at level 2 on its own, while tiên thanh, gt 18, cây xanh, ktx and trại chuối all share level 1. The DB CHECK caps priority at 3, so no extra level can be added later without a schema change.
- **Failure scenario:** These cases diverge from the prototype:
  - A description with "cây xanh" and "trại chuối": the prototype gives `DCX`; the port gives {DCX, TC}.
  - "ktx" with "trại chuối", or "ktx" with "tiên thanh": the prototype gives ĐHHP-KTX; the port gives the union.
  - "nhà lớp học" with "sông hồng": the prototype gives MNTC-GD1; the port gives {MNTC-GD1, TL-SH}.
  - "sông hồng" without tiên thanh or gt 18 (for example, a company name in the text): the prototype falls through to ktx, trại chuối or None; the port gives TL-SH.

  A wider candidate set changes the same-project passes and turns off the cross-project pass, which requires `not proj_ok`. Statuses therefore differ. The gate allows only step-6 differences, and the risk table says "Sửa tới 0; không cải tiến thuật toán trong PR này". The implementer is stuck: the rule model cannot express the chain, and changing the algorithm is forbidden. The plan's own tests cover only the hiệu bộ + trường mn case and the gói 18 case (phase-02 line 63), so none of these cases is exercised before the real-file run.
- **Evidence:** `research/reconcile_bank_prototype.py:26-41` (the if-chain, with the nested test at :33-37). phase-02 line 45: "Bộ quy tắc tương đương chuỗi `if` của prototype … "sông hồng" → TL-SH, "việt úc" → TL-VU (mức 2); "tiên thanh", "gt số 18" → TL-VU + TL-SH (mức 1); "cây xanh" … (mức 1); "ktx" … (mức 1); "trại chuối" → TC (mức 1)". phase-02 line 42: "lấy các quy tắc `project` khớp có `priority` cao nhất; hợp các dự án". phase-03 line 27: "`priority BETWEEN 1 AND 3`". phase-02 line 78: "Sửa tới 0".
- **Suggested fix:** Before Phase 2, run the prototype's keyword set over the real file and list every description that matches keywords from two or more branches. If none exist, record that as the evidence behind "tương đương" and add the diverging pairs above as negative tests. If some exist, either widen priority to 1–6 and give the parity rule set one level per branch, or drop the claim of exact equivalence and list those rows as allowed differences alongside step 6.

## Finding 2: The scope classifier and several pass details are not "giữ đúng prototype", so the parity check gets differences that nothing explains
- **Severity:** High
- **Location:** Phase 2, "Các bước" step 1 (normalizeDesc), step 2 (classifyScope), step 5.3 (1:N); "Tiêu chí hoàn thành".
- **Flaw:** The plan adds behaviour the prototype never had, then requires every non-step-6 difference to be zero:
  - The prototype treats a row as an NCC payment only for `trả tiền (vật tư|lđ|cước|thi công|lấy mẫu)` or `tạm ứng tiền theo hđ số 2606`. The plan adds `thanh toan tien vat tu` and widens the second pattern to any `tam ung tien theo hd`.
  - 1:N gets a new cap of 12 rows per supplier. The prototype has no cap and iterates every row of the supplier.
  - `normalizeDesc` strips diacritics before substring matching. The prototype matched on lowercase text with diacritics. After stripping, "tiên thanh" becomes `tien thanh`, which also matches "tiền thanh toán" (`tien thanh toan`), and "GT.số 18" now matches `gt so 18`.
- **Failure scenario:** Three paths each give a status difference that step 6 does not explain:
  - A real row "Thanh toán tiền vật tư …" is out of scope in the prototype and in scope in the port. It shows up as "Chưa ghi nhận" or as a match.
  - Advances "Tạm ứng tiền theo HĐ số …" under any other contract become in-scope NCC payments, which are likely to be reported as unrecorded.
  - A description such as "Trả tiền vật tư … (tiền thanh toán đợt 2) - DA Trại Chuối" gets the level-1 union {TL-VU, TL-SH, TC} instead of TC.

  The gate fails, and fixing it requires removing the plan's own additions.
- **Evidence:** `research/reconcile_bank_prototype.py:23` (`material = re.search(r"trả tiền (vật tư|lđ|cước|thi công|lấy mẫu)|tạm ứng tiền theo hđ số 2606", d)`), `:20` (`d = desc.lower()`, diacritics kept), `:174-183` (1:N, no cap). phase-02 line 35: "Phạm vi (`classifyScope`), giữ đúng prototype". Line 37: "`thanh toan tien vat tu`, `tam ung tien theo hd`". Line 50: "trần 12 dòng mỗi NCC". Line 34: "bỏ dấu, `đ→d` … gộp khoảng trắng và dấu câu". My local check: `normHeader("tiền thanh toán")` = `tien thanh toan`, which contains `tien thanh`.
- **Suggested fix:** Port `classifyScope` byte-for-byte for the parity run, and put the two new patterns behind a flag that is off during parity and listed as a deliberate delta. Drop the 12-row cap, or list it as an allowed difference. Have the rule matcher compare on tokens or word boundaries, not raw substrings of diacritic-stripped text. Add a test where "tiền thanh toán" must not fire a "tiên thanh" rule.

## Finding 3: Detecting the book kind by title prefix sends every "Sổ chi tiết TK …" to `cash`, including the per-account bank books (TK 1121x) the user plans to send
- **Severity:** High
- **Location:** Phase 1, "Các bước" step 1. plan.md decision row "Sổ quỹ tiền mặt". Phase 2 step 5.4 and step 9. Phase 4, the paragraph after "Bố cục báo cáo".
- **Flaw:** The plan assumes `so chi tiet tk` means the cash book. That title is the accounting software's generic detail ledger, printed for any account. The account number follows the title and the plan ignores it. "Sổ chi tiết TK 1121x" has the same layout (Thu/Chi columns) and does contain 33105 counter-account rows. Candidate 1 justified the assumption by saying other accounts' detail books are safe because "TK 331 does not appear in the TK 331 ledger". That does not hold for TK 112x, and the synthesis inherited it.
- **Failure scenario:** The owner uploads "Sổ chi tiết TK 11215" (a per-account bank book).
  - `bookKind = cash`, so the project-cash-payments pass compares `cashVnd` instead of `bankVnd`, and bank transfers recorded on the Chi tiền Dự án page never match.
  - The ERP-only list (section 7) is hidden.
  - The page shows "sổ quỹ tiền mặt chi cho đội nội bộ nên không thuộc đối chiếu NCC" over a file that has real supplier payments.

  The result is false "Chưa ghi nhận" rows and a misleading explanation. The user memory records that the user said, on 2026-12-07, that they would send another file, and the recommended inputs are "Sổ chi tiết TK 1121x" and "Sổ chi tiết công nợ TK 331 theo đối tượng". That is the most likely next upload.
- **Evidence:** phase-01 line 37: "bắt đầu bằng `so chi tiet tk` (→ `cash`)". `reports/debate-evidence-packet.md:18`: "Sổ chi tiết TK" (sổ quỹ tiền mặt). `reports/planner-debate-candidate-1.md:17`: "Sổ chi tiết của tài khoản khác cũng an toàn: TK đối ứng 331 không xuất hiện trong sổ TK 331". phase-04 line 49: "Sổ `cash`, hoặc tệp không có dòng chi 331: hiện 'Tệp này không có khoản chi TK 331 — sổ quỹ …'". User memory `accounting-ledger-exports-tcvn3.md`: "Supplier payments are made by bank transfer from the 1121x sub-accounts … The recommended inputs are Sổ chi tiết TK 1121x".
- **Suggested fix:** Parse the account number from the title row. Classify 111x as `cash` and 112x as `bank` (single account). Refuse any other account with "Chỉ nhận sổ tiền gửi / sổ chi tiết TK 111x, 112x". Add fixtures titled "Sổ chi tiết TK 1111" and "Sổ chi tiết TK 11215". Show the "sổ quỹ" message only when `cash` and zero payables are both true.

## Finding 4: The hard-coded scope whitelist fails silently, and rules can only move rows out of scope
- **Severity:** High
- **Location:** Phase 2, "Tệp" (`scope-classify.ts` "cố định trong code") and step 2 ("còn lại → ngoài phạm vi"). Phase 3 migration item 2 (`outcome IN ('project','out_of_scope')`). Phase 4 section 8 ("Ngoài phạm vi (thu gọn)").
- **Flaw:** The owner wants to find bank payments to suppliers that are not recorded in the ERP. The scope step is a whitelist of 5–7 phrasings tuned on one file. Anything else defaults to "Chi phí công ty / dịch vụ", which is out of scope, so the row is never matched, never reported, and never offered for a rule. The rule table can only push rows out of scope (`out_of_scope`) or pick a project for rows already in scope. There is no "in scope" outcome, so the owner cannot repair a missed phrasing without a code release.
- **Failure scenario:** On a later export, the accountant writes "TT tiền VT …", "Thanh toán tiền hàng …", "CK trả NCC …", or "Trả nợ tiền vật tư". Each of these real unrecorded supplier payments lands in the collapsed "Ngoài phạm vi" total. The report says nothing is missing, and the main success criterion ("chủ thấy 'Chưa ghi nhận' theo công trình") is met in appearance only. The evidence of the keyword split is one file: "Phân loại được bằng từ khóa diễn giải".
- **Evidence:** `reports/debate-evidence-packet.md:24` (30 of 154 rows classified by keyword on one file). phase-02 line 25: "`classifyScope(desc)` … cố định trong code". Line 38: "còn lại → ngoài phạm vi". phase-03 line 27: "`outcome IN ('project','out_of_scope')`". phase-04 line 45: "Ngoài phạm vi (thu gọn)".
- **Suggested fix:** Keep the 331 counter account as the scope signal. Make every 331 row in scope by default, with the whitelist acting only as a label. Exclude rows only through explicit `out_of_scope` rules and the Điện nước pattern. If the whitelist stays, add an `in_scope` outcome, and show the "Chi phí công ty / dịch vụ" rows open by default with an "Đây là trả NCC" rule button.

## Finding 5: The parity harness runs on dev 5434, which lacks the production projects and data behind 94/25/5/9, and its tie-break and cutoff inputs are not specified
- **Severity:** Medium
- **Location:** Phase 2, "Tiêu chí hoàn thành" (parity on "dev 5434, chỉ đọc"). plan.md decision "Khớp khác công trình" ("để giữ kết quả 94/25/5/9") and "Tiêu chí thành công" item 2.
- **Flaw:** The prototype hard-codes production project codes: `ĐHHP-KTX`, `DCX - GT05|DCX`, and a `FAMILIES` set that includes `TC-NDV` and `CDV`. Production codes differ from dev: DCX was renamed, and ĐHHP-KTX, TC-NDV and CDV exist only in production. The dev copy also holds older data; the same day's dev run matched 84 of 106 UNC up to 31/10. The parity rule set must point at `projects.id`, and on dev those projects do not exist. Three inputs are also left out:
  - The prototype takes `CUTOFF` from argv, while the port computes it.
  - The prototype breaks ties on the first ERP row in CSV order (strict `<`), while the port sorts by (date, id).
  - The prototype's ERP-only window is the min/max date of the 331 rows, while the port uses the file's whole period.
- **Failure scenario:** On dev, the KTX rows and the TC family (TC-NDV, CDV) never go through the `related` path, so a bug in the family or cross-project logic passes the gate. Production behaviour differs on exactly the paths that produced the "khác công trình" matches. A different ERP order in the harness CSV flips tie-breaks, and the harness then reports differences that are not real bugs. The plan's "giữ kết quả 94/25/5/9" is never checked by any gate.
- **Evidence:** `research/reconcile_bank_prototype.py:11-12` (CUTOFF from argv), `:22,31,39,41` (hard-coded codes), `:95` (FAMILIES), `:110-119` (first-wins tie-break), `:262-263` (ERP-only window from 331 rows). `reports/debate-evidence-packet.md:55`: "Mã dự án ở production khác bản dev (đổi tên, thêm dự án)". User memory `accounting-ledger-exports-tcvn3.md`: "Production project codes differ from dev: DCX is now 'DCX - GT05', and it adds ĐHHP-KTX, TC-NDV and CDV". phase-02 line 72.
- **Suggested fix:** Run the harness on a read-only CSV export of production, approved by the owner as on 07/12, or on a dev restore of today's production dump. Specify in the plan:
  - pass the same CUTOFF to both implementations;
  - export ERP rows ordered by (date, id);
  - set the ERP-only window explicitly;
  - check that the harness rule set resolves every code the prototype uses, and fail loudly if any code is missing.

## Finding 6: The per-project raw-difference check that the plan relies on to catch round-number false matches will flag almost every project
- **Severity:** Medium
- **Location:** Phase 2 step 10, and risk row "Khớp nhầm số tròn che khoản thiếu thật". Phase 4, "Bố cục báo cáo" item 2.
- **Flaw:** `Σ UNC trong phạm vi − Σ thanh toán ERP trong kỳ` is supposed to equal the "Chưa ghi nhận" total when no false match exists. Several known effects break that equality:
  - ERP payments made in cash by the teams. The evidence lists 9 ERP-only rows, mostly cash.
  - Payments recorded by other Chủ thể from other bank accounts (risk row 3 in Phase 4).
  - UNCs that are `after_cutoff`, or matched only on the Chi tiền Dự án page.
  - UNCs with 2 candidates (TL-VU or TL-SH) or none, which have no single project to add to.
  - Merged TT-only and HĐ-only rows. Σ ERP is not defined as TT, HĐ or max; the prototype uses `max(tt, hd)`.
- **Failure scenario:** Every project with cash payments, or with gói 18 UNCs, gets the warning colour on the first run. The owner learns to ignore it, and the one mitigation for "khớp nhầm số tròn che khoản thiếu thật" stops working.
- **Evidence:** `reports/debate-evidence-packet.md:34`: "9 dòng thanh toán trong ERP … phần lớn là đội trả tiền mặt". `research/reconcile_bank_prototype.py:322` (`max(x["tt"], x["hd"])`). phase-02 line 57 and line 79. phase-04 line 39 and line 78.
- **Suggested fix:** Define the comparison to equal "missing" by construction: in-scope UNCs attributed to a single project, minus matched ERP amounts, minus ERP-only rows of the same Chủ thể. Exclude after-cutoff UNCs, project-cash-page matches and multi-candidate UNCs, or show them in their own column. Then add a test where a deliberate round-number false match produces exactly one highlighted project.

## Finding 7: Dropping non-active projects turns completed or paused projects into "Chưa rõ công trình" and blocks rules for them
- **Severity:** Medium
- **Location:** Phase 2 step 3 ("Dự án không còn hoạt động bị bỏ khỏi tập"). Phase 3 `rule-service.ts` ("mọi dự án đang hoạt động").
- **Flaw:** In this repo, "đang hoạt động" means `status = "active"` and not deleted. Projects can also be `completed` or `paused`. A bank book covers a year (03/01–05/12), so projects can finish within the period, and they still have UNCs and ERP payments in it.
- **Failure scenario:** The owner marks MNTC-GD1 `completed` in November. Every rule pointing to it loses its candidates, and its UNCs become "Chưa rõ công trình". Step 6 then lets round-number UNCs auto-match only when the amount is odd and within 3 days, so they become "Chưa ghi nhận" although ERP has them. The owner cannot add a rule for the project either, because `createRule` rejects it. Success criterion 5 fails for any payment the team records late against a finished project.
- **Evidence:** `lib/hop-tep-ai/candidates.ts:3` ("Đang hoạt động": dự án `status = active` chưa xóa) and `:16` (`ACTIVE_PROJECT = { deletedAt: null, status: "active" }`). `lib/master-data/schemas.ts:48` (`status: z.enum(["active", "completed", "paused"])`). `lib/hop-tep-ai/inbox-queries.ts:211` (owner card loads `status: "active"` only). phase-02 line 43. phase-03 line 51.
- **Suggested fix:** Drop a project only when it is deleted (`deletedAt`). Keep completed and paused projects as candidates, and label them in the report and rule picker.

## Finding 8: Trying TCVN3 first picks the wrong encoding for Unicode files, and the "67 ký tự" table claim is wrong
- **Severity:** Medium
- **Location:** Phase 1, "Yêu cầu" (bảng 67 ký tự), "Các bước" step 1, "Test" (khứ hồi đủ 67 ký tự).
- **Flaw:** Step 1 decodes the title as TCVN3 first and accepts the first variant whose normalized title matches. `decodeTcvn3` changes only Latin-1 letters (á â ã è é ê ì í ò ó ô õ ù ú ý and a few capitals). A Unicode title without those letters passes through unchanged and matches on the TCVN3 attempt. Examples are "SỔ TIỀN GỬI NGÂN HÀNG", "Sổ chi tiết TK" and "SỔ CHI TIẾT TÀI KHOẢN". The header row matches too, because "Ngày | Số CT | Diễn giải | Tài khoản | Thu | Chi" has none of those letters.

  Separately, the prototype's table has 74 entries: 67 lowercase letters plus Ă Â Đ Ê Ô Ơ Ư. If the implementer follows the plan's "67" literally, uppercase Đ in "HĐ", "ĐT.354" and "ĐHHP" stays as `§`.
- **Failure scenario:** A Unicode export with an uppercase title is decoded as TCVN3, and every description is garbled:
  - "Thanh toán" becomes "Thanh toỏn".
  - "tiên thanh" becomes "tiờn thanh".
  - "Tổng phát sinh" becomes "tong phot sinh", so the totals row is not found.

  The file is then refused, or matched wrongly, even though the plan advertises `encoding: "unicode"` support. With a 67-entry table, rows containing "HĐ" fail the `tam ung tien theo hd` scope pattern and count toward `oddCharRows`.
- **Evidence:** I ran the local check against `research/tcvn3_prototype.py:2-5`: the table has 74 entries. `conv("SỔ TIỀN GỬI NGÂN HÀNG")` and `conv("Sổ chi tiết TK")` come back unchanged. `conv("Tổng phát sinh")` = "Tổng phỏt sinh", and `conv("Thanh toán tiền vật tư")` = "Thanh toỏn tiền vật tư". phase-01 line 17: "bảng 67 ký tự 1:1". Line 37: "Thử `normHeader(decodeTcvn3(x))` rồi `normHeader(x)`".
- **Suggested fix:** Pick the encoding by evidence. Choose Unicode when the title or header cells contain any code point from U+1EA0–U+1EF9, U+01A0/01A1/01AF/01B0 or U+0110/0111. Choose TCVN3 when they contain bytes that appear only in TCVN3 (¸ µ ¶ · ¹ ¨ ¾ » ¼ ½ …). Refuse ambiguous files. State 74 entries, and add fixtures with an uppercase Unicode title and with "HĐ".

## Finding 9: The AI-path and confirm-path guards target conditions that cannot occur or are incomplete, and the planned test passes without proving either
- **Severity:** Medium
- **Location:** Phase 3, the `classify-queue.ts` and `inbox-confirm.ts` rows of the "Sửa" table, and the "Test" bullet "Nhận diện".
- **Flaw (classify):** `classifyDocument(mimeType, storedPath)` never sees a proposal. `queueClassifyRead` already rejects any row that is not `uploaded`/`reading` at :78. So "từ chối tệp có `proposal.docType = bank_ledger`" guards a state that cannot reach that function. The real exposure is an undetected bank ledger: `status = uploaded`, still in the "Chờ cho AI đọc" tab, and selectable for "Cho AI đọc". Phase 3 step 5 says pre-existing bank files are in exactly that state. For those files, the only protection is how the new `bank_ledger` variant of `ExcelInspection` is handled at :57-62. If that variant carries `workbook`, the fall-through at :60 sends a 61-row CSV of the bank ledger to the Claude CLI. That breaks "sổ ngân hàng không gửi ra ngoài" and "không lượt AI nào bị dùng". The planned test ("Nhận diện … → proposed …; 'Cho AI đọc' bị từ chối") runs after detection, where :78 rejects anyway, so it passes no matter what the new code does.
- **Flaw (confirm):** `CONFIRMABLE` and `confirmPayloadSchema` derive from `DOC_TYPES`, so `bank_ledger` becomes a valid payload `docType`. The claim that a self-built payload is blocked at :137 holds only for Excel. For a PDF or image item, `{docType: "bank_ledger"}` reaches the `summary_only` handoff at :172 and is stored as `confirmed.docType = "bank_ledger"`.
- **Evidence:** `lib/hop-tep-ai/classify-queue.ts:55-62` and `:78`. `app/(app)/hop-tep-ai/inbox-tabs.tsx:27-28` (`canSelect` accepts `uploaded`) and `:104` ("Cho AI đọc"). `lib/hop-tep-ai/inbox-confirm.ts:29`, `:40`, `:136-137` (`if (isExcel && !EXCEL_DOC_TYPES.includes(...))`) and `:172`. phase-03 line 41, line 42 and line 73.
- **Suggested fix:**
  - Make the `bank_ledger` inspection variant carry only the layout. Make `classifyDocument` throw on it, the same way :58 does for `matched`.
  - Add an integration test that clicks "Cho AI đọc" on an undetected bank-ledger upload and asserts that the spool stays empty.
  - Exclude `bank_ledger` from `CONFIRMABLE` in both `inbox-confirm.ts` and `confirm-card.tsx`. Also exclude it from the classify enum, which the plan already covers.

## Finding 10: Parsing the full workbook has no CPU bound; the 20,000-row cap applies after SheetJS has walked the declared range
- **Severity:** Medium
- **Location:** Phase 1, "Các bước" step 3 ("Trần 20.000 dòng"). Phase 3 `handoff-bank-ledger.ts` ("Ngoài khung: đọc tệp đã lưu → checkXlsxZip → detectBankLedger → parseBankLedger").
- **Flaw:** `parseBankLedger(workbook, layout)` needs a full `XLSX.read`, without `sheetRows`. SheetJS trusts `<dimension ref>`, and `sheet_to_json` loops over every declared row and column. `checkXlsxZip` bounds inflate size, not that loop. The 20,000-row cap counts parsed rows, so it limits nothing if the code calls `sheet_to_json` first. The repo already has a safe pattern for this.
- **Failure scenario:** Any employee with hop-tep-ai `create` access uploads a 16 KB xlsx. It has a valid bank-ledger title and header and declares `A1:XFD1048576`. Detection passes, because it reads 61 rows. The owner clicks "Mở bảng đối chiếu", and the parse blocks the single Node process of the production container for minutes to hours. Earlier measurement: a 16 KB file declaring `A1:XFD10000` took 78.7 s.
- **Evidence:** `lib/hop-tep-ai/excel-to-csv.ts:47-57` (iterates real cells inside a decoded and clamped range). `lib/hop-tep-ai/excel-signature.ts:44,53` (`sheetRows: HEAD_ROWS`, then `sheet_to_json`; safe only because rows are clamped). `lib/hop-tep-ai/zip-guard.ts:105` (bounds inflate only). phase-01 line 42. phase-03 line 48.
- **Suggested fix:** Specify that `parseBankLedger` iterates actual cell keys, as `excel-to-csv` does, or calls `sheet_to_json` with a `range` clamped to 20,000 rows × 11 columns. Add a unit test with a one-cell sheet that declares `A1:XFD1048576` and must finish in under 1 s.

---

## Fact check

Phase 1
- `excel-signature.ts` `readWorkbookHead`, `HEAD_ROWS = 61`: VERIFIED (excel-signature.ts:29, :43)
- `excel-utils.ts:56` `normHeader`: VERIFIED (lib/import/adapters/excel-utils.ts:56)
- "bảng 67 ký tự 1:1": FAILED. The prototype table has 74 entries, 67 lowercase plus 7 uppercase (research/tcvn3_prototype.py:2-3)
- Table includes U+00AD → ư: VERIFIED (tcvn3_prototype.py:2)
- `excel-signature.test.ts` builds workbooks with `aoa_to_sheet`: VERIFIED (excel-signature.test.ts:16)
- `matchTemplates` exists: VERIFIED (excel-signature.ts:187)
- No TCVN3 code in the repo yet; `lib/text/` holds only norm-vt-name.ts: VERIFIED (grep: no "tcvn" under lib/app/scripts)
- Existing import fixtures for the cross-exclusion test exist in `SOP/`: VERIFIED (excel-signature.test.ts:111, :134, :139, :145)
- "Thử TCVN3 rồi Unicode" picks the correct encoding: FAILED for titles without Latin-1 letters (local check; see Finding 8)
- Real file: 154 payable rows, period 03/01–05/12/2026: UNVERIFIED (file is outside the repo)

Phase 2
- Prototype `classify` 18–42, merge 67–84, `cross_ok` 95–101, 1:1 at 141, group branch 122–131, N:1 153–172, 1:N 174–194, project-cash pass 196–214, hints 223–254, date-gap flag 256–259: VERIFIED (reconcile_bank_prototype.py, same lines; the project-cash pass ends at 212)
- `lib/ledger/business-date.ts:37` `toBusinessDateUtc`: VERIFIED. It is idempotent on the UTC-midnight ledger dates.
- `classifyScope` "giữ đúng prototype": FAILED (prototype :23 against phase-02 line 37)
- "Bộ quy tắc tương đương chuỗi `if`": FAILED (prototype :26-41 against 3 union levels; see Finding 1)
- 1:N "trần 12 dòng mỗi NCC" matches the prototype: FAILED (prototype :175-183 has no cap)
- N:1 cap of 16 and combos of 2–4: VERIFIED (prototype :159, :162)
- `normVtName` exists: VERIFIED (lib/text/norm-vt-name.ts; imported at excel-signature.ts:25)
- `LedgerTransaction` has `ledgerType`, `transactionType`, `entityId`, `partyId`, `projectId`, `totalTt`, `totalHd`, `deletedAt`: VERIFIED (prisma/schema.prisma:1176-1214)
- `ProjectCashPayment` has `date?`, `bankVnd`, `cashVnd`, `deletedAt`: VERIFIED (schema.prisma:946-955)

Phase 3
- `handoff-tx.ts:81` `withInboxHandoff` (lock, first write `handed_off`, `Promise.all`-safe): VERIFIED (handoff-tx.ts:81-111)
- `handoff-import.ts:59–92` reads outside the frame, with `checkXlsxZip` at :71: VERIFIED
- `inbox-confirm.ts:132–173` `confirmItem`: VERIFIED (:132-174)
- `excel-detect.ts:33` `inspectExcel`, `:63` `detectExcelTemplate`: VERIFIED
- The `extraction` column exists and has no CHECK that blocks writing it at handoff: VERIFIED (schema.prisma:892; migration 20261201120000 constraints)
- Migration 20261203120000 drops and re-adds `ai_inbox_files_handoff_kind_check`: VERIFIED
- `HANDOFF_KINDS` at :12, `DOC_TYPES` at :18: VERIFIED (inbox-types.ts)
- `classify-schema.ts:16` enum: VERIFIED. "unit test so enum với `main`": FAILED (no such test in classify-schema.test.ts; it must be written, and it can only compare against a hard-coded list)
- `Proposal` at :47, `baseProposal` at :18, `EXCEL_DOC_TYPES` at :14, `EXCEL_AI_DOC_TYPES` at :16: VERIFIED
- `classifyDocument` at :55 rejecting `proposal.docType = bank_ledger`: FAILED. The function has no proposal input, and :78 already rejects non-`uploaded` rows.
- "payload tự dựng cũng bị chặn ở :137": FAILED for non-Excel items (inbox-confirm.ts:136-137)
- `DetectOutcome.result` at :130: VERIFIED
- `handoffHref` at :58 needs a `bank_reconciliation` branch: FAILED. The fallback at inbox-queries.ts:69 already returns `/hop-tep-ai/${itemId}`.
- `inbox-service.ts:138–141` guard pattern: VERIFIED
- `test/risk-manifest-lib-server-actions.ts:54`: VERIFIED (hop-tep-ai inbox entry)
- `test/unit/module-release-entrypoints.test.ts:219–271` list of non-"use server" files: VERIFIED. Its discovery uses `git ls-files` (:90), so new "use server" files are checked only once tracked.
- `test/helpers/hop-tep-ai-world.ts` exists: VERIFIED
- A pre-existing `EXCEL_NO_TEMPLATE` file can be detected again from the list: VERIFIED (inbox-tabs.tsx:27-28, :50; excel-detect.ts:67 checks only status and proposal). The item page hides the button (page.tsx:207 requires `readError === null`).

Phase 4
- page.tsx owner check at :40, `OwnerBody` at :78, `proposed` at :152, `handed_off` at :163, detect button at :207: VERIFIED (the button renders at :211)
- confirm-card.tsx :24 (`CONFIRMABLE`) and :53 (non-Excel options): VERIFIED
- inbox-tabs.tsx :60 (`text: Record<string,string>`): VERIFIED. The key is untyped, so tsc will not flag a missing label.
- `docs/user-guide/hop-tep-ai.md` §4a at :70; last section is 4e at :189, so "4f" fits: VERIFIED
- `docs/system-architecture.md`, `docs/project-changelog.md`, `docs/operations/deploy.md` (bansao-pg backup at :11, :28, :49): VERIFIED
- An index on `(ledgerType, transactionType, date)` exists: FAILED. Only `(ledgerType, entityId, partyId, projectId, date)` exists (schema.prisma:1221), so the plan's "thêm nếu thiếu" will apply.
- `createMaterialTransaction` at material-ledger-service.ts:91: VERIFIED

## Contract consumers

- `ExcelInspection` (excel-detect.ts:27), 2 callers of `inspectExcel`:
  - excel-detect.ts:69 `detectExcelTemplate`. Covered by the plan.
  - classify-queue.ts:57 `classifyDocument`. The plan's guard is keyed on the wrong state (Finding 9).
- `ExcelDetectResult` (excel-detect.ts:47), 1 producer and 1 consumer:
  - Producer: excel-detect.ts:70-82.
  - Consumer: inbox-service.ts:147-148 (`result: r.kind`; `message` is set only for `unreadable`, so the `bank_ledger` result carries no title or kind to the list message).
  - Pinned by integration tests: test/integration/hop-tep-ai-excel.integration.test.ts:112, :118, :191, :212.
- `DetectOutcome` (inbox-service.ts:128), 2 consumers:
  - inbox-service.ts:144.
  - app/(app)/hop-tep-ai/inbox-tabs.tsx:54-61. The label map is untyped, and Phase 4 adds the label.
- `handoffHref` (inbox-queries.ts:58), 2 callers:
  - inbox-queries.ts:140 (`listOwnerItems`).
  - inbox-queries.ts:225 (`getOwnerCard`).

  The fallback at :69 already covers the new kind. A side effect: page.tsx:169 renders a "Mở nơi đã chuyển" link back to the same page for every kind except `summary_only`.
- `confirmItem` (inbox-confirm.ts:132), 1 caller: inbox-service.ts:201 (`confirmInboxItem`). Its payload schema is `confirmPayloadSchema` (inbox-confirm.ts:39, used at inbox-service.ts:197), whose `docType` comes from `CONFIRMABLE` (inbox-confirm.ts:29). That list absorbs `bank_ledger` automatically, and the plan does not handle it. Tests that call it: hop-tep-ai-excel.integration.test.ts:175, hop-tep-ai-handoff.integration.test.ts:195.
- `Proposal` (proposal-resolve.ts:47), optional new field `bankLedger?`, 7 importers:
  - app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx:14
  - app/(app)/hop-tep-ai/[itemId]/proposal-facts.tsx:6
  - lib/hop-tep-ai/excel-detect.ts:24
  - lib/hop-tep-ai/excel-proposal.ts:11
  - lib/hop-tep-ai/inbox-confirm.ts:24
  - lib/hop-tep-ai/inbox-queries.ts:18
  - lib/hop-tep-ai/inbox-service.ts:35

  The field is non-breaking. Because `Proposal extends Record<string, unknown>`, tsc will not catch misuse.
- `DOC_TYPES` / `DocType` (+ `bank_ledger`), 10 sites:
  - classify-schema.ts:16. Plan excludes it.
  - inbox-confirm.ts:29. Not handled.
  - confirm-card.tsx:24. Plan excludes it.
  - inbox-types.ts:36 (`DOC_TYPE_LABELS`).
  - inbox-list.tsx:101.
  - excel-proposal.ts:14, :16, :51.
  - detail-read.ts:68 (`Partial<Record>`; safe).
  - page.tsx:153.
  - inbox-queries.ts:92-96 (`ownerTab` puts a `proposed` bank ledger in "Chờ xác nhận") and :125.
- `HANDOFF_KINDS` / `HandoffKind` (+ `bank_reconciliation`), 6 sites:
  - inbox-types.ts:48 (`HANDOFF_KIND_LABELS`).
  - handoff-tx.ts:67.
  - inbox-list.tsx:54.
  - page.tsx:168-169.
  - inbox-queries.ts:139.
  - The DB CHECK, via the migration modelled on 20261203120000.

Status: DONE_WITH_CONCERNS
Summary: The plan's wiring into Hộp tệp AI largely checks out against the code (handoff frame, extraction column, detect flow, release-contract tests). Its core claims do not: the rule model cannot reproduce the prototype's if-chain, and the port adds unlisted deltas, so the "0 unexplained differences" parity gate is not reliably achievable. Detecting the book kind by title prefix misreads the per-account bank books the user plans to send next.
Concerns/Blockers: Findings 1–4 should be resolved before Phase 2 starts. They decide whether the parity criterion and the main "Chưa ghi nhận" outcome can be met at all.
