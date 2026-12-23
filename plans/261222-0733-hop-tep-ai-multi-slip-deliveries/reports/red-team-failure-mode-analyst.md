# Red team: Failure Mode Analyst

Plan: one photo, many delivery slips. Reviewed 2026-12-22 against `main` at 29808da. Everything below was read in code; nothing was run. Items I could not confirm are marked [UNVERIFIED].

`HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`, `VTN` = `lib/vat-tu-ncc`.

## Finding 1: Declining item B removes a duplicate check that runs today
- **Severity:** High
- **Location:** Phase 2, section "Design", the "Kiểm trùng" table and its first bullet; plan.md, section "Phần thêm ngoài hợp đồng, chờ chủ duyệt"
- **Flaw:** The plan presents B as an extra tick beyond the contract that can be removed cleanly. It is really the replacement for an existing check.
  - Today `row:<id>` covers rows from every source, including rows the file box wrote.
  - The plan removes those rows from both `row:` and `near:`. Only rule (b), labelled B, then looks at the content of a recorded slip.
  - The doubted-number rule has the same dependency. It turns `different` into `unknown`, and `unknown` does something only through (b).
- **Failure scenario:**
  1. The owner reads B as "one more tick" and declines it. The implementer removes the labelled parts, as the plan says.
  2. Photo 1 records an unnumbered cement slip.
  3. Photo 2 shows the same slip, read identically, on the same project. No `slip:`, no `row:`, no `near:`. The debt is booked twice.
  4. Today's build would stop at step 3 and ask for a tick.
  5. The Phase 4 recovery path ("Bỏ tệp rồi tải ảnh lên lại … sẽ được cảnh báo trùng") fails the same way for every unnumbered slip.

  A smaller hole remains even if B is accepted. Rule (b) needs exactly the same date, item and quantity as the live row. If the two photos were read with different quantities, or the owner corrected the first row in the ledger, nothing is shown at all. A hand-typed row in the same situation is shown as `near:`.
- **Evidence:**
  - `HTA/delivery-duplicates.ts:4`: "dòng phiếu ngày có sẵn ở **mọi nguồn** (nhập tay, import, hộp tệp)". The query at `:68-72` has no source filter.
  - `test/integration/hop-tep-ai-delivery.integration.test.ts:297-298` asserts two `row` hits whose source is another file-box item.
  - Plan, Phase 2: "Dòng thuộc bất kỳ bàn giao nào (theo `deliveryIds`) không bao giờ thành `row:` hay `near:`", while the `row:` line says "quy tắc và khóa như hiện nay".
  - plan.md: "Bỏ mục nào thì chỉ gỡ đúng phần có nhãn đó."
  - The Phase 2 test "số bị nghi ngờ: có cảnh báo" carries no [B] label but passes only through rule (b).
  - Evidence packet: three forms in the batch are normally unnumbered, and at least two such slips look repeated across photos.
- **Suggested fix:**
  - Tell the owner that declining B gives less protection than today.
  - Define the fallback now: without B, live rows of a recorded slip whose number compares `unknown` stay in `row:` under today's rule (same project).
  - In both cases, show other live file-box rows with the same supplier, day and item as `near:` when the comparison is `unknown`. This adds no tick.

## Finding 2: "Oldest photo first" does not protect the monthly periods, and no recovery is described
- **Severity:** High
- **Location:** Phase 5, section "Steps", step 5; Phase 4, steps 2 and 4; plan.md, section "Success Criteria", item 6
- **Flaw:** Sorting by date works inside one transaction. Across photos the plan relies on "ảnh có ngày cũ trước". A photo with several suppliers and dates has no single date, so no order of photos is right for every supplier and project pair. When a line is left out of the debt ledger, the page only says so.
- **Failure scenario:** Supplier S2 at project X has no period and no opening balance yet.
  1. Photo P holds S1's slip of 5/11 and S2's slip of 3/12. Photo Q holds S2's slip of 20/11.
  2. The owner follows the rule and writes P first, because 5/11 is older than 20/11. S2 × X gets its first period, 27/11 to 26/12.
  3. The owner writes Q. The day is before the latest period, so no period is created. The priced line returns `awaiting_close` and stays out of the debt ledger.
  4. The page says "kỳ đối chiếu của ngày đó chưa có". Creating that period by hand is refused, because a new period must follow the latest one. The owner has no next step.
- **Evidence:**
  - `VTN/auto-monthly-period.ts:54-58`: an earlier day returns `[]`; with no marker, the first period starts at the standard month of that day.
  - `VTN/period-bounds.ts:174-185` refuses a new period that does not directly follow the latest one.
  - `VTN/delivery-lines-tx.ts:58-91` returns `awaiting_close`.
  - plan.md: "Phiếu tháng 11 và tháng 12 của một cặp mới, gửi theo thứ tự nào cũng đều có kỳ và vào công nợ." Phase 2's own test says the opposite once December is already written: "`notPosted` bằng 1".
  - Evidence packet: the 4-slip photo has 3 suppliers on 3 dates.
- **Suggested fix:**
  - Limit the success criterion to slips in one photo.
  - Before the batch, run one read-only query listing the pairs in the waiting photos that have no period. Order the work by pair, not by photo.
  - Write the recovery into the page text and the guide. From the code it looks like this: on the Đối chiếu tab delete the later unsigned period (`VTN/reconciliation-service.ts:146-170` allows it), save the older slip again so its month is created (`VTN/delivery-service.ts:196-197`), then let the later month be created again. Prove it with an integration test first [UNVERIFIED].

## Finding 3: Doubts about quantity, item, unit and line dates never reach the owner
- **Severity:** High
- **Location:** Phase 1, section "Design", "Ngày nghi ngờ"; Phase 3, section "Quy tắc"
- **Flaw:** The v3 prompt moves reading doubts out of `warnings` and into `unsure`. The plan then uses only two of them: the slip date and the slip number.
  1. No phase says that a doubt about `name`, `qty` or `unit` is displayed. `SlipDraft.unsure` is carried to the page and never mentioned in Phase 3. The slip-number doubt changes the server's comparison but is not shown either.
  2. The date rule ignores `line`. The schema allows `{ field: "date", line: 3 }`, but the rule says any `unsure.field = "date"` empties the slip date. On a multi-day statement the correct document date is emptied, and line 3, the doubtful one, keeps its date and is written.
- **Failure scenario:**
  - A handwritten "4 m³" may be "9 m³". The AI reports `{ field: "qty", line: 1 }`. The page shows a clean 4 and a card marked "Đủ". The owner presses the button and the wrong quantity is booked. With v2 the same doubt arrives in `warnings` and is shown in amber.
  - On a statement, the AI doubts "17/11" on line 3. The owner confirms the document date and sees no sign that line 3 was the problem. The line is written to the wrong day.
- **Evidence:**
  - Phase 1: "`unsure: { field: enum UNSURE_FIELDS, line: số dòng từ 1 | null, … }`" and "Có `unsure.field = "date"` thì bản nháp để `date = null`".
  - A search of Phase 3 for `unsure`, `nghi ngờ` and `chưa chắc` finds only the slip-date rule (line 55). Its unit tests cover no other doubt.
  - `HTA/extract/delivery-extract-prompt.ts:33` asks v2 to put unclear handwriting in `warnings`; `UI/delivery-review.tsx:190-194` displays them.
  - plan.md, contract: "ngày không chắc thì để trống và chặn ghi".
- **Suggested fix:**
  - With `line = null`, empty the slip date. With `line = n`, empty that line's date and keep the reading as a suggestion on that line, so `lineProblems` blocks it.
  - Show every other doubt under its own cell ("AI đọc chưa chắc: …"). No tick.
  - Add one unit test per field, plus one for a doubted line date on a statement.

## Finding 4: The one check after the batch cannot see a slip skipped everywhere, or one slip booked under two suppliers
- **Severity:** Medium
- **Location:** Phase 5, section "Steps", steps 5 and 7; Phase 1, "So số phiếu"
- **Flaw:** Step 7 lists only rows from different files with the same supplier, day, item and quantity. Two failures that this change makes possible fall outside it.
  - **Lost slip.** Step 5 tells the owner to skip any slip marked "đã ghi từ tệp …". Phase 1 accepts false `same` results because they "tốn một tick", but under this instruction a false `same` costs the slip. A skipped slip can never be recorded from that file.
  - **Double booking across suppliers.** Each photo has its own default supplier, `slip:` requires the same supplier, and so does step 7.
- **Failure scenario:**
  - Truckload "0071A" follows the recorded "0071". The rule returns `same`, because one side has no letters. The owner follows step 5 and skips it. The truckload is recorded nowhere, and no list mentions it.
  - Photo 1 records a slip with no printed supplier name under the photo's default S1. Tick A ignores missing names. Photo 2 records the same slip under S2. Both suppliers carry the debt, and neither the review nor step 7 reports it.
- **Evidence:**
  - Phase 1: "khớp số và (chữ bằng nhau hoặc một bên không có chữ) → `same`" and "Nhận nhầm `same` tốn một tick".
  - Phase 5: "bỏ qua các phiếu đó", and "dòng từ các tệp khác nhau có **cùng NCC**, ngày, vật tư và số lượng".
  - `HTA/handoff-tx.ts:90`: one handoff per file.
  - `kongming-arbitration.md`, decision 2: "ignore nulls".
  - Evidence packet: 11 of 28 numbers appear in two photos, and one photo has 3 suppliers.
- **Suggested fix:**
  - Change step 5 to: compare the two dates and the lines, then skip only if it is the same paper.
  - Extend step 7 with two read-only lists: (a) slips from different files with the same number, or the same day, item and quantity, under **different** suppliers; (b) every skipped slip with no recorded slip of the same number in another file. The stored `extraction` and `handoff` already hold what these need.

## Finding 5: A commit call that fails instead of being refused destroys the whole review
- **Severity:** Medium
- **Location:** Phase 3, section "Steps", step 3, and section "Risks", row 2; Phase 2, `deliveryCommitSchema` comment and test "Payload của tab cũ"
- **Flaw:** The page awaits the server action inside a transition with no `catch`. A refusal comes back as `{ ok: false }` and is safe. A lost connection, a restarting container or an old action id throws instead. The only error boundary is `app/global-error.tsx`, which replaces the page, and the edits live only in component state. The plan rewrites this page for six slips and names only "tải lại trang" as the way work is lost.

  The guard meant for old tabs does not help. After a rebuild, an old tab calls an action id that no longer exists, so "Trang này đã cũ" is never reached. The planned test calls the function directly and passes anyway.
- **Failure scenario:** The owner corrects six slips for ten minutes over Tailscale and presses the button while the connection drops. The page becomes "Hệ thống gặp sự cố" and all six slips are gone. The owner also cannot tell whether the photo was written.
- **Evidence:**
  - `UI/delivery-review.tsx:133-148`: no `try/catch` around `await commitDeliverySlip`.
  - `app/global-error.tsx` is the only `error.tsx` or `global-error.tsx` under `app/`.
  - `next.config.ts` sets no `deploymentId`. The production log after an earlier release had three "Failed to find Server Action" lines from old tabs (`plans/261201-1051-hop-tep-ai-claude-cli/reports/trien-khai-production-hop-tep-ai.md:68`).
  - That a rejected transition reaches the boundary is React behaviour I know but did not run here [UNVERIFIED].
- **Suggested fix:**
  - Catch the error in the submit function, keep the state, and show: "Chưa nhận được kết quả — bản sửa còn nguyên, bấm ghi lại". A retry is safe, because a photo already written answers `HANDOFF_STALE`.
  - Add a "Tải lại danh mục" button that calls `router.refresh()`. `model.items` is read from props (`UI/delivery-review.tsx:63-67`), so new items appear and the edits stay. Kongming proposed this and the plan dropped it without a reason. The replacement advice, "thêm vật tư mới … **trước** khi mở trang duyệt", is hard to follow because the printed item names first appear on that page.
  - Keep the "close open tabs" step in Phase 5. That is the real protection at deploy time.

## Finding 6: Undo for a slip booked to the wrong supplier is described wrongly and leaves a period behind
- **Severity:** Medium
- **Location:** Phase 2, section "Risks", row 1; Phase 5, "Hoàn tác" item 3
- **Flaw:** The plan's answer to its main new risk is "Sửa hoặc xóa dòng ở trang phiếu ngày". The supplier of a daily row cannot be edited, so only the wrong-project half of that is true. For a wrong supplier the owner must delete each row, delete the VAT row in another tab, and type the slip again. The automatic period created for the wrong pair also stays.
- **Failure scenario:**
  1. A slip of 3/12 is booked to S2 × X instead of S1 × X. S2 × X gets the period 27/11 to 26/12.
  2. The owner deletes the rows. The empty unsigned period remains on S2's reconciliation list.
  3. Later a real slip of S2 × X dated 20/11 is written. It gets no period and stays out of the debt ledger, as in Finding 2.
- **Evidence:**
  - `VTN/delivery-service.ts:119-120`: `existing.supplierId !== data.supplierId` throws "Forbidden".
  - `VTN/delivery-service.ts:204-250`: the delete removes the ledger event and the automatic quote, and never touches `supplierReconciliation`.
  - `HTA/delivery-commit.ts:180`: the VAT row is a separate ledger row.
  - `HTA/handoff-tx.ts:90`: the file cannot be committed again.
- **Suggested fix:**
  - Correct the Risks row and the guide. Wrong project: edit the row. Wrong supplier: delete the rows and the VAT row, delete the period noted "Tự tạo khi có phát sinh trong tháng" if it has no other rows, then type the slip again or use Bỏ and re-upload.
  - List `vatTransactionId` on the handed-off page, so the owner knows a tax row exists.
  - Add an integration test: write to the wrong supplier, undo, then write an older slip for that pair.

## Finding 7: `notPosted` is a frozen count, and it leaves out most lines that are not in the debt ledger
- **Severity:** Medium
- **Location:** Phase 2, section "Steps", step 8, and `RecordedSlip.notPosted`; Phase 4, step 2
- **Flaw:** Phase 2 states that "bàn giao thì đứng yên" while the ledger is live, then stores a ledger state in the handoff.
  - **It goes stale.** Closing the period later posts the rows, but the page keeps saying they are not in the ledger. The row count and the "đã ghi" status stay too after rows are deleted.
  - **It counts only priced lines.** Slips usually have no price. A line with no quote also stays out of the debt ledger, and the page says nothing about it. The goal of Phase 4 is to show "dòng nào chưa vào công nợ".
- **Failure scenario:** The accountant closes November and the lines are posted. In January the owner opens the file, still reads "2 dòng chưa vào công nợ", and types them in again. The debt is counted twice.
- **Evidence:**
  - Phase 2: "`notPosted` của phiếu = số dòng có đơn giá mà `ledgerStatus` là `awaiting_close`".
  - `VTN/period-close-service.ts:282-309` posts the rows and does not touch `ai_inbox_files`.
  - `VTN/delivery-lines-tx.ts:70-91`: a line with no price never gets an event.
  - Evidence packet: "Slips usually have no prices".
- **Suggested fix:** Do not store `notPosted`. When the page loads, read the rows in `deliveryIds` and show three live counts: rows still in the ledger, rows without a price, and priced rows without a live ledger event. The relation already exists (`VTN/auto-monthly-period.ts:111`).

## Finding 8: Rollback instructions miss reads in flight and lead to a permanent one-slip result
- **Severity:** Medium
- **Location:** Phase 5, "Hoàn tác, nhẹ trước nặng sau", items 1 and 2
- **Flaw:**
  - **Item 2 (previous image)** protects files already read, but not files being read. The old build checks a v3 result against the v2 schema, marks it as a failed read, keeps the attempt charged and deletes the result.
  - The page then tells the owner to press "Đọc lại". The old build reads with v2 and stores one slip. `extraction` is written only once, so after the fix is released again the file still holds one slip.
  - **Item 1 (revert the switch)** has a loop. The Phase 1 message for a v2 result advises "bỏ tệp rồi tải lại để đọc đủ", but the reader is v2 again, so each re-upload gives the same single slip.
- **Failure scenario:** The first photos show a problem while three more are being read, and the owner asks for the previous image. The page collects results every 5 seconds, so all three turn into "AI trả kết quả không đúng mẫu — bấm Đọc lại". The owner presses it three times. After the next release these three photos silently offer one slip each, unless classify flagged them.
- **Evidence:**
  - `HTA/inbox-ingest.ts:49-50, 97-99, 113`: parse failure, failed read, `removeDoneJob`.
  - `HTA/detail-read.ts:98, 108`: the attempt is charged when the read is claimed.
  - `HTA/inbox-store.ts:57-65`: `extraction` is written only while NULL.
  - `lib/ai-spool/cli-result.ts:141`: the message text. `HTA/inbox-service.ts:350`: 5-second polling.
  - Plan, item 2: lists only "không duyệt ảnh phiếu nào, không bấm "chỉ giữ tóm tắt" hay "Bỏ"".
- **Suggested fix:**
  - Before replacing the image, wait until no delivery file is `extracting`.
  - Add "không xác nhận phiếu mới, không bấm Đọc lại" to item 2.
  - Prefer item 1 over item 2, since the union schema still accepts v3 results.
  - Give the re-upload advice only when the active reader is v3. Otherwise say to type the missing slips by hand.

## Finding 9: VAT on a project without a Chủ thể rejects the whole photo late, without naming the slip
- **Severity:** Medium
- **Location:** Phase 2, section "Steps", steps 6 and 8
- **Flaw:** Step 6 checks suppliers, projects, periods and items before writing. It does not check that a project used for VAT has a Chủ thể. That error appears only when the VAT row is written, after earlier lines were already written in the same transaction. Projects are now chosen per slip, so it is easier to hit.
- **Failure scenario:** Slip 4 of 6 has VAT and its project has no Chủ thể. The whole photo is refused with "Công trình chưa gán Chủ thể…" and nothing says which slip. The rolled-back lines leave audit entries for rows that never existed. Without VAT the same project is accepted, but its lines stay out of the debt ledger and the page gives the wrong reason ("kỳ đối chiếu của ngày đó chưa có").
- **Evidence:**
  - `HTA/delivery-commit.ts:168` resolves the entity after the line loop.
  - `VTN/pair-scope.ts:62` throws `missing_entity`.
  - `HTA/inbox-confirm.ts:103-107` accepts a project whose `entityId` is null.
  - `VTN/auto-monthly-period.ts:96-98` creates no period when the entity is missing.
  - `lib/prisma.ts:29-30`: audit rows survive a rollback.
- **Suggested fix:** In step 6, check the entity of every project whose slip records VAT, and refuse with "Phiếu 4: công trình chưa gán Chủ thể". On the handed-off page, give the missing entity as the reason when that is the cause.

## Claims checked

61 claims checked: file and line references, function behaviour, callers and existing tests. 5 failed.

| # | Claim | Result |
|---|---|---|
| 1 | Phase 2: `row:` keeps "quy tắc và khóa như hiện nay" | False. Today's rule includes rows the file box wrote (Finding 1) |
| 2 | Phase 2: an old tab gets "Trang này đã cũ" | Not reachable after a rebuild (Finding 5) |
| 3 | Phase 2: a slip in the wrong supplier can be fixed with "Sửa … dòng" | False. The supplier cannot be edited (Finding 6) |
| 4 | plan.md: November and December slips of a new pair get periods in any order | True inside one photo only (Finding 2) |
| 5 | Phase 2: the list of test expectations that change on purpose | Incomplete. `DeliveryCommitResult` loses its root `supplierId`, `projectId` and `vatTransactionId`, so `hop-tep-ai-delivery.integration.test.ts:215, 375, 390, 473, 487` also change, and `:490` reads the root of the handoff. Phase 3 names only `:361`, but `:175-180`, `:194-200` and `:366-370` also read the old review model |

**Callers and readers.** Besides the tests in row 5, the plan's caller table is complete. The app reads the delivery handoff JSON only in `HTA/delivery-duplicates.ts`, `HTA/delivery-commit.ts` and `HTA/inbox-queries.ts:67`. The other handoff readers ignore the delivery fields.

**Checked and found sound (by reading):**
- **Two photos reviewed at once, same supplier.** The second commit waits for the supplier lock, then checks duplicates again and sees the first handoff.
- **Deadlock.** Each commit locks its own file row first, then suppliers in ascending order.
- **Reads queued with v2 before the switch.** The union schema accepts them.
- **60-second limit.** An existing test already writes 100 lines under 60 seconds. The planned 20 × 5 test covers the new shape.

## If an item waiting for the owner is declined

- **A declined:** a slip can go to the wrong supplier with no signal, and Finding 6 becomes more likely. Nothing else breaks.
- **B declined:** protection falls below today's level (Finding 1).
- **C declined:** one click still turns a photo into a summary for good. That is today's behaviour, but it now discards several slips.
