# Red team review: assumptions that break the plan

Written 2026-12-22 against `main` at 29808da. Perspective: Assumption Destroyer, with fact checking and contract verification. `HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`. All slip numbers below are the invented ones the plan already uses.

What was run: one pure script in the scratchpad that implements the comparison rule of Phase 1 word for word and calls the existing `buildDeliveryDraft`. No test, typecheck, database, or AI read was run.

Nine findings: five High, four Medium. None blocks the design. Findings 1, 2, 4 and 7 remove protection the owner has today.

---

## Finding 1: A numbered statement is booked on top of slips already recorded, with no warning

- **Severity:** High
- **Location:** Phase 2, section "Design", duplicate table and the two bullets under it
- **Flaw:** The plan assumes a document number always identifies one delivery, so two clear, different numbers mean two deliveries. That holds for two slips. It does not hold between a slip and a multi-day statement, which goes through the same path and lists deliveries that already have their own slips. A statement number and a slip number always compare as `different`. The plan then reports nothing, and also bars the recorded rows from the exact-row check that catches this today.
- **Failure scenario:** The owner records November slips from photos. At month end the supplier's statement arrives with a printed number such as "12/BBĐC-2026". Every line matches a recorded row on supplier, project, date, item and quantity. Today each line needs a tick. After this plan the statement is written with zero warnings and the month's debt doubles. The reverse order (statement first, slip photos later) fails the same way. **Condition:** the statement prints a number and at least one of its deliveries was recorded from a photo. A statement without a number is covered only by the part labelled B (Finding 2).
- **Evidence:**
  - Plan, Phase 2: "Hai số đều rõ và `different`: không báo gì" and "Dòng thuộc bất kỳ bàn giao nào (theo `deliveryIds`) không bao giờ thành `row:` hay `near:`".
  - `HTA/delivery-duplicates.ts:4-5` and `:64-85`: today's `row:` check covers every source, file box included, and never looks at the slip number.
  - `docs/user-guide/hop-tep-ai.md:125` and `:146-148`: the page serves statements too, and duplicates are checked at every source.
  - `HTA/extract/delivery-extract-prompt.ts:21, 28`: statements are read by this same reader, with `slipNumber` defined as "số / ký hiệu của phiếu".
  - Rule run in the scratchpad: "12/BBĐC-2026" against "0071" gives `different`; "BBĐC 11/2026" against "0158" gives `different`.
  - This contradicts plan.md, Success Criteria: "biên bản nhiều ngày … chạy như trước".
  - Limit of the evidence: the real statement seen so far has no number (`HTA/__tests__/delivery-draft.test.ts:49-57`), so this has not happened yet.
- **Suggested fix:** Apply "different numbers, no warning" only when both sides are single-day slips. When either side covers two or more dates (the recorded side is known from its live rows, the current side from its lines), use the content match (date, item, quantity) whatever the numbers say, and offer "bỏ dòng" as well as "bỏ qua phiếu". The owner's contract speaks of two slips, so this stays inside it. Add both orders to the Phase 2 integration tests.

## Finding 2: Declining item B removes protection that exists today, and the plan says it does not

- **Severity:** High
- **Location:** plan.md, section "Phần thêm ngoài hợp đồng, chờ chủ duyệt"; Phase 2, sections "Design" and "Verification"
- **Flaw:** The plan tells the owner that each optional item can be dropped by removing only the labelled text. B is not separable. Two unlabelled rules depend on it:
  1. Recorded rows are never `row:` or `near:`. Without B, a slip with no number has no duplicate check at all against other photos.
  2. A doubted number turns `different` into `unknown`. Without B, `unknown` triggers nothing, so `numberDoubted` has no effect.
- **Failure scenario:** The owner reads B as an extra tick for slips without numbers and declines it. The same unnumbered cement or machine-hire slip then appears in a second photo and is written twice with no warning. Today the identical row in the same project asks for a tick. The guide text in Phase 4 also becomes false: it promises that re-uploading a file to recover a skipped slip will warn about the rows already written, which is no longer true for unnumbered slips. **Condition:** B is declined and any unnumbered or doubted slip appears in two photos.
- **Evidence:**
  - plan.md: "Bỏ mục nào thì chỉ gỡ đúng phần có nhãn đó."
  - Phase 2, the unlabelled bullet on `deliveryIds`, and the unlabelled test "số bị nghi ngờ: có cảnh báo", which can only pass through rule (b).
  - `HTA/delivery-duplicates.ts:64-85`: today's check that would be lost.
  - `reports/debate-evidence-packet.md:58`: three forms are normally unnumbered and at least two such slips already look repeated across photos.
  - Phase 4, step 4: "dòng đã ghi vẫn còn và sẽ được cảnh báo trùng".
- **Suggested fix:** Write the fallback now: if B is declined, recorded rows stay in the `row:` check whenever the comparison is `unknown`, which is today's behaviour. Label the doubted-number rule and its test as part of B. Tell the owner that B also covers doubted numbers, and that declining it means keeping today's tick per row, not having no tick.

## Finding 3: The real-photo gate passes on the original defect, and does not measure the two values the design depends on

- **Severity:** High
- **Location:** Phase 1, section "Bước thử ảnh thật", conditions 1 to 3
- **Flaw:** The gate is meant to prove that the AI separates slips correctly. As written:
  1. Condition 1 accepts a missing slip as long as `slipsSeen` differs from the copies.
  2. Condition 2 only forbids a value sitting on **another** slip. A misread slip number or quantity on the right slip breaks no condition. Only dates must be right or doubted.
  3. Four of the five photos were already read with the draft prompt, and the v3 corrections come from those results. A failure then means "edit the prompt and rerun the same five". Nothing tests a photo the prompt was not tuned on.
- **Failure scenario:** A run on photo B copies one slip of four with `slipsSeen: 4`. That is the owner's original complaint, and it passes. Separately, a run reads "0158" as "0153" with no doubt; it passes too. After release the second photo of that slip compares as `different` and is written twice. The plan accepts this as residual risk without knowing whether it happens in 1 read of 100 or 1 of 10, although the 15 gate runs would show it for free. An `extracted` file cannot be read again, so each missed slip costs a discard or hand typing. **Condition:** the reader misses slips but counts them, or misreads digits without reporting doubt.
- **Evidence:**
  - Plan, Phase 1: "mọi phiếu nguyên vẹn được chép, **hoặc** `slipsSeen` khác số phiếu chép" and "không số phiếu, ngày, NCC, công trình hay số lượng nào nằm nhầm sang phiếu khác".
  - `reports/debate-evidence-packet.md:57`: 11 of 28 numbers appear in two photos, so number accuracy carries the duplicate check. Lines 67-75: photos B to E were read with the draft prompt.
  - `HTA/inbox-store.ts:57-65` and `HTA/detail-read.ts:151-152`: the result is written once and an `extracted` file refuses another read.
  - `scripts/ai-worker/worker-core.mjs:208-222`: the worker also runs with `childEnv`, which turns off CLAUDE.md files and memory. The plan copies only `buildClaudeArgs`, so the test run would not have the worker's environment.
- **Suggested fix:** Require every whole slip to be copied in every run; use the count rule only for cut or covered slips. Add two conditions: every slip number and quantity is right or doubted, and the number of undoubted misreads is written to `reading-gate.md`. Any undoubted misread of a slip number goes to the owner before Phase 2. Add at least two of the other waiting multi-slip photos, counted by hand and not used while editing the prompt. Build the child environment with `childEnv`.

## Finding 4: The AI's doubts about quantity, item and unit never reach the owner, and a doubted line date is written silently

- **Severity:** High
- **Location:** Phase 1, sections "Design" and "Quy tắc" (Ngày nghi ngờ); Phase 3, section "Design", "Quy tắc"
- **Flaw:** v3 collects doubts in five fields, and moves them out of `warnings`. Phase 3 displays only the date doubt. No step, rule or test in Phase 3 shows doubts about `name`, `qty`, `unit` or `slipNumber`. In addition, `unsure` has a `line` field but the date rule ignores it: any `unsure.field = "date"` empties the **slip** date.
- **Failure scenario:**
  - A handwritten quantity could be 12 or 17. The AI copies 17 and reports the doubt. The card shows 17 with no mark, and 17 is written. Today the same doubt appears in the yellow list above the lines.
  - On a statement, the AI doubts the date cell of line 3 (11/11 or 17/11). The plan empties the statement's own date, which was clear, and leaves line 3 at 17/11. Lines 4 and 5 have empty date cells and inherit it, so three lines are written on a doubted date and nothing blocks. This breaks "ngày không chắc thì để trống và chặn ghi".
  - **Condition:** any handwritten slip with a doubted value other than the slip date.
- **Evidence:**
  - Phase 1: `unsure: { field: enum UNSURE_FIELDS, line: số dòng từ 1 | null, … }`; "Có `unsure.field = "date"` thì bản nháp để `date = null`"; and `warnings` now "nêu từng tờ đếm trong `slipsSeen` mà không chép".
  - Phase 3 contains the words `unsure` and `numberDoubt` nowhere (grep); only the date rule is there.
  - `HTA/extract/delivery-extract-prompt.ts:33`: v2 puts "chữ viết tay khó đọc" in `warnings`. `UI/delivery-review.tsx:190-194`: the page shows that list.
  - `HTA/delivery-draft.ts:236-237`: an empty date cell takes the date of the line above. Script result: lines dated 15/11, empty, 17/11, empty, empty, 23/11 give 17/11 on lines 3, 4 and 5, all with `followsSlipDate: false`.
- **Suggested fix:** Show every `unsure` note: next to the cell when `line` is set, under the slip header otherwise. For a date doubt with a line number, empty that line's date and stop it filling down, so `lineProblems` blocks it and the lines below; leave the slip date alone. Say that `warnings` are shown even when the slip count matches. Add a unit test for each.

## Finding 5: A one-slip result with a count mismatch is refused by the server, and the page has nowhere to confirm it

- **Severity:** High
- **Location:** Phase 3, section "Design" ("Tệp một phiếu" against "Tệp nhiều phiếu"); Phase 2, "Steps" item 3
- **Flaw:** The server refuses when `slipCountWarning` is set and `countConfirmed` is false. The warning also fires for results with one copied slip. The tick is specified only under "Tệp nhiều phiếu", while the one-slip layout is fixed as today's page plus "duy nhất một nút nhỏ «Đổi»". Page and server disagree on the same stored result.
- **Failure scenario:** A photo holds one slip with strips of other paper in the corner. The AI returns `slipsSeen: 3` and one slip. The page looks like today's page with no tick, the write is refused every time, and discarding and reading again gives the same result. The same happens to a v2 result that classify flagged, and to a flagged photo where v3 sees and copies one slip. **Condition:** one slip copied, and either `slipsSeen` is not 1 or the classify flag is true.
- **Evidence:**
  - Phase 1: the warning applies when "`slipsSeen` khác số phiếu chép, hoặc khi phân loại nói nhiều chứng từ mà kết quả chỉ có một phiếu (gồm kết quả v2)".
  - Phase 2, step 3: "khác null mà chưa `countConfirmed` thì từ chối".
  - Phase 3, one-slip test: "danh sách việc còn thiếu và payload giống trang cũ".
  - `UI/delivery-review.tsx:105-117`: today's list of blocking problems has no count check to reuse.
  - `reports/debate-evidence-packet.md:82`: the AI counts strips of paper in the corner, and a mismatch is "therefore common".
- **Suggested fix:** Attach the count sentence and its tick to the file, whatever the number of slips, and add a one-slip render test with `slipsSeen: 3`. Close the same gap for the line limit: the schema allows 100 lines per slip and the server refuses more than 100 per file, but no page rule says so before the click.

## Finding 6: The number rule answers "different" for the same book and number written two ways

- **Severity:** Medium
- **Location:** Phase 1, section "So số phiếu"
- **Flaw:** The plan says the rule leans to `same` because a wrong `different` can write twice. It does not lean that way when a slip has a book number. Label words are dropped only **before** the first digit run, so the "số" in "Quyển 05 số 0071" survives as a letter prefix. Digit runs are compared in order, so writing the number before the book also fails. The prompt gives no fixed form for book plus number, so two reads may differ.
- **Failure scenario:** Two photos show one slip printed with a book box and a number box. One read returns "Quyển 05 số 0071", the other "Số 0071 quyển 05". The result is `different`, no doubt is reported because both reads are correct, and the slip is written twice. **Condition:** the form prints a book number, or a full title such as "Phiếu xuất kho", and the two reads format it differently.
- **Evidence:** All 12 pairs I took from the plan's table behave as stated. These pairs, run through the same rule, do not:

  | Pair | Result |
  |---|---|
  | "Quyển 05 số 0071" / "Số 0071 quyển 05" | different |
  | "Quyển 05 số 0071" / "Q05-0071" | different |
  | "Quyển số 05, số phiếu 0071" / "Quyển 05 số 0071" | different |
  | "Phiếu xuất kho số 0071" / "PXK 0071" | different |
  | "No 0071234" / "No 0071 234" | different |

  Today's `slipKeyOf` (`HTA/delivery-duplicates.ts:51-54`) misses these too, but the `row:` check catches them when the date and project agree. Phase 2 removes that second net. `research/delivery-prompt-v3-draft.md:22` defines `slipNumber` only as "số / ký hiệu của phiếu".
- **Suggested fix:** Drop label words anywhere in the string, not only before the first digits. Compare digit runs without order when both sides have two or more. When the digits match and only the letters differ, return `unknown` instead of `different`, so content decides. This changes one row of the plan's table ("PX-0158" / "PN-0158") and costs a tick only when date, item and quantity also match; keep a single trailing letter ("0071A" / "0071B") as `different`. Tell the prompt to write book and number in one fixed form. Add the pairs above to the test table.

## Finding 7: A tick given for one slip also silences the same warning on another slip

- **Severity:** Medium
- **Location:** Phase 2, section "Design" (keys `row:<rowId>` and `vat:<txId>`); Phase 3, "Quy tắc" (sửa phiếu *i* chỉ xóa …)
- **Flaw:** `slip:` and `pair:` keys carry the slip number, but `row:` and `vat:` keep today's keys, which name only the ledger row. Today that is safe because every edit clears all ticks. Phase 3 keeps the ticks that do not mention the edited slip. A tick on `row:55` for slip 1 then also accepts slip 2 against row 55.
- **Failure scenario:** The ledger has one hand-typed row of 12 m³. Slip 1 matches it and the owner ticks "another delivery". The owner then corrects slip 2 from 17 to 12, or restores slip 2 after skipping it. Slip 2 now matches row 55 as well. The server finds `row:55` already in `acks` and writes both, without ever showing that slip 2 matches. The same happens with `vat:` when VAT is switched on for a second slip in the same month. **Condition:** a slip is edited, restored, or given VAT after the duplicate list was shown.
- **Evidence:**
  - Phase 2: "`row:<rowId>` … (quy tắc và khóa như hiện nay)". Phase 3: "chỉ xóa cảnh báo và dấu tick có nhắc phiếu *i*".
  - `HTA/delivery-commit.ts:121-122`: acceptance compares the key only. `HTA/delivery-duplicates.ts:80, 124`: the keys hold only the row id.
  - `UI/delivery-review.tsx:70-73`: today every edit clears all ticks. `docs/user-guide/hop-tep-ai.md:152` promises that to the owner.
- **Suggested fix:** Put the slip in the key: `row:<no>:<rowId>` and `vat:<no>:<txId>`. One hand-typed row matching two slips then asks twice, which is right, because at most one of them can be the row's delivery. Add a test that ticks slip 1, edits slip 2 into the same row, and expects a new warning.

## Finding 8: "Oldest photo first" does not give the right order when one photo has several suppliers

- **Severity:** Medium
- **Location:** plan.md, Success Criteria ("gửi theo thứ tự nào cũng đều có kỳ và vào công nợ"); Phase 4, step 4; Phase 5, step 5
- **Flaw:** The global sort fixes the order inside one photo. Across photos the plan relies on the owner opening the photo with the oldest date first. Periods belong to a supplier and project pair, and one photo holds several pairs, so a photo-level order may be wrong for some pairs and in some cases no order is right for all of them.
- **Failure scenario:** Photo 1 has pair P on 5 December and pair Q on 10 November. Photo 2 has pair P on 20 November. Photo 1 has the oldest date, so the guide says to write it first. That creates P's first period from 27 November. P's 20 November lines in photo 2 can then never get an automatic period and stay out of the debt ledger. If photo 2 also holds Q on 3 December, no order works: photo 1 first strands P, photo 2 first strands Q. The owner learns this only after the write, on the handed-off page. **Condition:** a pair with no period yet, and its slips on both sides of 26/27 November in different photos.
- **Evidence:**
  - `lib/vat-tu-ncc/auto-monthly-period.ts:54-56`: a date before the latest period returns no period. `lib/vat-tu-ncc/period-bounds.ts:174-185`: a new period must follow the latest one.
  - `reports/debate-evidence-packet.md:55`: one photo has 3 suppliers on 3 dates.
  - Phase 2's own test expects the bad outcome: "Cặp đã có kỳ từ tháng 12, ghi phiếu tháng 11 có giá: ghi được, `notPosted` bằng 1". That contradicts the success criterion as worded.
- **Suggested fix:** Warn before the write. Under step 5 of the server order, compute which priced lines would get no period and return them as shown-only information ("phiếu 2: 3 dòng sẽ không vào công nợ — ghi ảnh có ngày cũ hơn của cặp này trước"). Reword the success criterion to "trong một ảnh", and word the guide per pair, not per photo.

## Finding 9: The list of test expectations that change is incomplete

- **Severity:** Medium
- **Location:** Phase 2, section "Verification" ("Kỳ vọng đổi có chủ đích"); Phase 3, "Integration"
- **Flaw:** Phase 2 names `:231`, `:288-301`, `:346`, `:349` and `:393` as the only intended changes and says every other case is kept. The new result type drops `supplierId`, `projectId`, `deliveryIds` and `vatTransactionId` from its root, and the handoff drops `vatTransactionId`. More assertions read those fields. Phase 3 names only `:361`, but the new model also removes `draft`, `supplier`, `project` and `quotes`.
- **Failure scenario:** The implementer sees failures the plan says should not happen. Either root fields are put back to satisfy the tests, which leaves two shapes for one fact, or the assertions are deleted and the checks that the VAT row id is returned and stored are lost. **Condition:** Phase 2 is built as written.
- **Evidence:** in `test/integration/hop-tep-ai-delivery.integration.test.ts`:

  | Lines | Reads | Phase that breaks it |
  |---|---|---|
  | 215, 375 | `supplierId`, `projectId` in the commit result | 2 |
  | 390, 473, 487 | `vatTransactionId` in the commit result | 2 |
  | 490 | `vatTransactionId` in the handoff root | 2 |
  | 176-180, 195-200, 367-370 | `draft`, `quotes`, `supplier`, `project` in the review model | 3 |

  Current result type: `HTA/delivery-commit.ts:82-84`. The Phase 2 caller table also leaves out the readers of `getDeliveryReview`: `UI/page.tsx:83` and lines 175, 194, 361 and 366 of the same test file.
- **Suggested fix:** Add these lines to the two lists with their replacements, for example `slips: [{ supplierId, projectId, vatTransactionId }]`, and add `getDeliveryReview` and `DeliveryReviewModel` to the caller table.

---

## Claims checked

42 claims checked against the code; 5 failed and 1 could not be confirmed.

**Failed**

| Claim | Where | Finding |
|---|---|---|
| Multi-day statements work as before | plan.md, Success Criteria | 1 |
| An optional item can be dropped by removing only its labelled text (B) | plan.md, "Phần thêm ngoài hợp đồng" | 2 |
| The number rule leans to `same` | Phase 1, "So số phiếu" | 6 |
| November and December slips of a new pair reach the debt ledger in any order | plan.md, Success Criteria (true inside one photo only) | 8 |
| The listed test expectations are the ones that change | Phase 2 and 3, "Verification" | 9 |

**Not confirmed:** the production reader runs CLI 2.1.334. The repository only has 2.1.333 in `scripts/ai-worker/worker-config.example.json:4`. The host version, 2.1.143, is right.

**Held up,** among others: the write-once extraction, the notes-to-date trap and its year rule, the period and lock rules, the VAT row creating periods, `slipKeyOf` having one caller, `payloadErrorMessage` serving three other document types, the keep-summary button acting without asking, quote price replacement, the rollback text on the page, and `delivery-draft.test.ts` needing no change in Phase 1.

**Contract check:** nothing outside the files the plan names reads the delivery handoff's `slipKey`, `deliveryIds` or `vatTransactionId`. `handoffHref` needs only the root `supplierId` and `projectId`, which the plan keeps. The missed readers are the ones in Finding 9.

**If the owner declines an item:** A and C can be removed cleanly. B cannot (Finding 2).

## Unresolved questions

1. Do any of this company's suppliers print a number on their statements? This decides how soon Finding 1 matters.
2. Do any of the waiting slips print a book number beside the slip number? This decides how soon Finding 6 matters.
