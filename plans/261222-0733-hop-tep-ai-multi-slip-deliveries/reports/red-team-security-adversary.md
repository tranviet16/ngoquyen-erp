# Red team: security adversary

Reviewed 2026-12-22 against `main` at 29808da. Roles: Fact Checker, Contract Verifier. `HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`. All slip numbers and quantities below are invented.

Read only: no test, build, database or worker was run. The one thing executed was a literal copy of the `compareSlipNumbers` rule on invented strings, in a script outside the repository (Finding 5).

Authorization itself holds: every delivery action already checks the released module and `requireAiOwner` (`HTA/inbox-service.ts:229-233`, `lib/ai-spool/ai-read-mode.ts:22-27`), and the review data is only loaded for the owner (`UI/page.tsx:42-55, 80-83`). The findings are about money landing in the wrong place, or twice, while every guard reports success.

## Finding 1: A duplicate tick given for one slip silently covers another slip
- **Severity:** High
- **Location:** Phase 2, section "Kiểm trùng" (key table); Phase 3, section "Quy tắc"
- **Flaw:** The keys `row:<rowId>` and `vat:<txId>` do not name the slip they were ticked for. Phase 3 stops clearing all ticks on an edit and clears only those "có nhắc phiếu *i*". The server accepts any key that is in `acks`. So a tick survives an edit that makes a second slip match the same ledger row, and the server never returns that new match.
- **Failure scenario:** A photo has slips 1 and 2, same supplier and site, 4 m³ of sand each. The ledger has one hand-typed row, 4 m³ on 5 December, which is really slip 2. Slip 2 was read as 3 December.
  1. First click: the server returns `row:500` for slip 1 only. The owner ticks it, correctly, as another delivery.
  2. The owner corrects slip 2 to 5 December. The warning mentions only slip 1, so the tick stays.
  3. Second click: `row:500` now matches slip 2 as well, but the key is already in `acks`. Slip 2 is written on top of its own hand-typed row, with no warning.

  The same happens with `vat:<txId>`: a tick for slip 1's tax row also covers slip 2 when its tax is switched on afterwards for the same supplier, site and month. Today this cannot happen, because every edit of date, item, quantity, slip number or tax clears all ticks.
- **Evidence:**
  - `HTA/delivery-commit.ts:122`: `list.some((d) => !acks.has(d.key))`; the key is the only thing compared.
  - `HTA/delivery-duplicates.ts:80, 124`: keys are `row:${row.id}` and `vat:${r.id}`.
  - `UI/delivery-review.tsx:70-73, 84, 94, 98`: every such edit calls `invalidateDuplicates()`, which empties `acks`.
  - `docs/user-guide/hop-tep-ai.md:152` promises the current behaviour: "Sửa phiếu sau khi đã hiện danh sách thì phải kiểm lại."
  - Phase 3: "Sửa, bỏ qua hay khôi phục phiếu *i* chỉ xóa cảnh báo và dấu tick có nhắc phiếu *i*." Phase 2: "`row:<rowId>` … quy tắc và khóa như hiện nay".
- **Suggested fix:** Put the slip in the key: `row:<rowId>:<no>` and `vat:<txId>:<no>`, one entry per slip. A new match is then a new key and stops the write. Add an integration test: tick `row:` for slip 1, move slip 2 onto the same row, expect `committed: false`. The tests at `:271` and `:421` then need the new key form.

## Finding 2: The wrong-supplier tick (A) goes quiet exactly when a slip is skipped or prints no supplier
- **Severity:** High
- **Location:** Phase 1, section "Design" (`sharedTargetWarning`); Phase 2, section "Steps", step 3; Phase 5, section "Steps", step 5
- **Flaw:** The condition is computed from the stored result plus "id trong payload". Skipped slips have no ids in the payload, and the arbitration limits the condition to slips "to be **written**" and ignores empty names. The warning needs two different printed names among the written slips. One foreign slip left on the default supplier therefore never triggers it.
- **Failure scenario:** The second photo holds slip X (already recorded from the first photo) and slip Y from another supplier. The confirm card's default is supplier X. Phase 5 tells the owner to skip slips already recorded, so X is skipped. Only Y is left, still on supplier X. One printed name is left, so `sharedTargetWarning` is null: 0 ticks, one click, and Y's debt is booked to X. The evidence packet says 11 of 28 numbers appear in two photos, so skipping is the normal case. A slip with no printed supplier beside one that has a name is silent for the same reason.

  Nothing else catches it. The tax-code check exists only in the page, although the supplier id now comes from the client, and these slips rarely print a tax code.
- **Evidence:**
  - `HTA/delivery-commit.ts:105-107`: today the supplier comes from the confirmed row, never from the client. The plan removes that guarantee.
  - `UI/delivery-review.tsx:101, 107`: `taxCodeMismatch` is evaluated only in the browser; `HTA/delivery-commit.ts` never calls it.
  - `HTA/proposal-resolve.ts:54-60`: the proposal stores `counterparty.printedName`, the text the default supplier was chosen for.
  - Phase 2: "`sharedTargetWarning` tính lại từ kết quả đã lưu và id trong payload". Phase 5: "bỏ qua các phiếu đó".
- **Suggested fix:**
  - Compute the groups over all slips in the photo, counting a skipped slip under the default target.
  - Also compare each written slip still on the default with `proposal.counterparty.printedName`.
  - Show slips with no printed supplier by name in the sentence instead of ignoring them.
  - Recompute `taxCodeMismatch` per slip on the server; both inputs are already there.
  - Add the "skip X, Y stays on default" case to the [A] tests.
- **If A is declined:** the printed name beside the select is the only signal. The server tax-code check should then stay, because it is not part of A.

## Finding 3: Declining item B removes a protection that exists today
- **Severity:** High (only if the owner declines B)
- **Location:** `plan.md`, section "Phần thêm ngoài hợp đồng, chờ chủ duyệt"; Phase 2, section "Kiểm trùng"
- **Flaw:** The plan says "Bỏ mục nào thì chỉ gỡ đúng phần có nhãn đó." That is false for B. An unlabelled rule says rows from any handoff never become `row:` or `near:`. Today they do. Rule (b), labelled B, is the only replacement for slips without a usable number. Remove (b) and nothing is left.
- **Failure scenario:** The owner declines B to have fewer ticks. Two photos contain the same unnumbered machine-hire receipt, booked to the same site. Today the second write stops with one `row:` warning per line. After the change: (a) does not apply because there is no number, (b) is gone, and `row:` skips the lines because they belong to a handoff. The receipt is booked twice with no warning. The same applies to:
  - a slip number the reader doubted: `different` is lowered to `unknown`, and `unknown` then does nothing, so the unlabelled test "số bị nghi ngờ: có cảnh báo" cannot pass;
  - the guide's recovery path in Phase 4 (discard, upload again, "sẽ được cảnh báo trùng"), which would double every unnumbered slip of the photo.
- **Evidence:**
  - `HTA/delivery-duplicates.ts:4, 68-72`: `row:` covers "**mọi nguồn** (nhập tay, import, hộp tệp)"; the query has no source filter.
  - `test/integration/hop-tep-ai-delivery.integration.test.ts:297-298` asserts that rows written by the file box are returned as `row`.
  - Phase 2: "Dòng thuộc bất kỳ bàn giao nào (theo `deliveryIds`) không bao giờ thành `row:` hay `near:`" (no label).
- **Suggested fix:** State the dependency in `plan.md` and in the question to the owner. If B is declined, file-box rows must still be reported as `row:` whenever the number comparison is `unknown`. Label the cross-photo half of (b) as "keeps today's check" and ask the owner only about the parts that are new: ignoring the site, and `pair:` inside one photo.

## Finding 4: The reader's doubts about a line are stored and then dropped, and a doubted line date is written
- **Severity:** High
- **Location:** Phase 1, section "Quy tắc" ("Ngày nghi ngờ"); Phase 3, sections "Tệp nhiều phiếu" and "Quy tắc"
- **Flaw:** `unsure` is `{ field, line, note }` with five fields, but the plan uses only two: the slip date and the slip number. The date rule ignores `line`: "Có `unsure.field = "date"` thì bản nháp để `date = null`". A doubt about line 5's date of a statement therefore blanks the statement date (wrong target) and leaves line 5 filled in. No phase says that doubts about quantity, unit or item name are shown anywhere.
- **Failure scenario:** A statement prints "15/11" or "16/12", overwritten by hand, on line 5; lines 6 and 7 have empty date cells. The reader returns its best guess plus `unsure: { field: "date", line: 5 }`. The draft gives line 5 the guess, and lines 6 and 7 inherit it. The owner sees an empty statement date, fills it, and writes. Three lines land in the wrong month and in the wrong reconciliation period, with nothing on the page saying the date was doubtful. This breaks the contract line that an uncertain date stays empty and blocks writing. The reading gate does not help, because its condition 3 passes a wrong date as long as it is "đánh dấu nghi ngờ".

  A doubted quantity ("4 or 9") is worse than today. Today such notes go into `warnings`, which the page prints. The v3 prompt moves them to `unsure` and reserves `warnings` for sheets that were not copied.
- **Evidence:**
  - `HTA/delivery-draft.ts:224-238`: a parsed line date becomes `previous` and is copied to the following empty lines.
  - `HTA/delivery-draft.ts:345`: a line is blocked only when its date is not a valid ISO date.
  - `HTA/extract/delivery-extract-prompt.ts:33`: v2 puts "chữ viết tay khó đọc" in `warnings`; `UI/delivery-review.tsx:190-194` renders them.
  - A search for `unsure` in the phase files finds Phase 1 and one line of Phase 2 (slip number). Phase 3 has none.
- **Suggested fix:** Split the date rule by `line`. With `line: null`, blank the slip date. With `line: n`, blank that line's date, do not let it become `previous`, and offer the same "Dùng ngày này" button on the line. Show every other doubt under its own line. Unit tests: a doubted line date blocks the write and is not inherited; a doubted quantity appears in the rendered card.

## Finding 5: Label words count as part of the number, so the same slip compares as "different" and nothing is reported
- **Severity:** Medium
- **Location:** Phase 1, section "So số phiếu (`compareSlipNumbers`)"
- **Flaw:** Label words are dropped only before the first digit run, and only six words are known. Any other label, or a label after a book number, stays as a series letter. Two readings of one paper then have equal digits and different letters, which gives `different`. `different` switches off every check, including the content check of rule (b).
- **Failure scenario:** One photo is read as "Quyển 05 số 0071", the other as "PX-0071". Letters are "SO" against "PX", so the result is `different`. Same site, date, item and quantity: today `row:` stops the write, because it never looks at the number. After the change it is booked twice. The plan's own aim, "nghiêng về `same`", is not met. Running the rule as written gives `different` for all of these:

  | Pair | Result |
  |---|---|
  | "Quyển 05 số 0071" / "PX-0071" | different |
  | "Phiếu xuất kho số 0071" / "PX 0071" | different |
  | "Số phiếu giao 0071" / "PG-0071" | different |
  | "Seri AB 0071" / "AB 0071" | different |

  The table pairs I ran all gave the results the plan states, so its tests would pass and not show this.
- **Evidence:**
  - `HTA/delivery-duplicates.ts:64-85`: today's row check uses supplier, site, date, item and quantity, not the slip number.
  - Phase 1: "bỏ các chữ nhãn đứng trước cụm số đầu tiên (SO, PHIEU, NO, N, MA, QUYEN)". Phase 2: "Hai số đều rõ và `different`: không báo gì."
- **Suggested fix:** Drop label words wherever they stand before a digit run, and add XUAT, NHAP, KHO, GIAO, HANG, SERI, KY, HIEU. "PX-0158" / "PN-0158" can stay `different`, so the settled table does not change. Add the four pairs above to the test table.

## Finding 6: A statement and the slips it lists, in one photo, are written twice without a warning
- **Severity:** Medium
- **Location:** Phase 2, section "Kiểm trùng", row `pair:<a>:<b>`
- **Flaw:** Inside one photo, rule (b) needs the whole line sets to be identical. Across photos it needs only one matching line. A statement with several lines never has the same set as a single slip.
- **Failure scenario:** A staff member photographs an unnumbered reconciliation statement next to two of the delivery slips it lists. The prompt correctly copies three "phiếu". The statement has 11 lines and each slip has one, so no `pair:` appears. All 13 lines are written and two deliveries are counted twice, with 0 ticks. In two separate photos the same papers would have triggered `slip:`. Until now a file could hold only one slip, so this is a new way to double debt.
- **Evidence:**
  - `HTA/extract/delivery-extract-prompt.ts:21`: the same reader handles slips and multi-day statements.
  - `HTA/delivery-commit.ts:116-125`: duplicates are looked up only against rows already in the database. Lines of the same payload are not compared with each other.
  - Phase 2: "tập (ngày, vật tư, số lượng) giống hệt" for `pair:`, against "một dòng sống trùng ngày, vật tư, số lượng" for `slip:`.
- **Suggested fix:** For `pair:` (b), trigger when the smaller slip's set of (date, item, quantity) is contained in the larger one, still with the same supplier, the same site and `unknown` numbers. The identical case stays covered, and the two machine-hire receipts on different sites still do not warn.

## Finding 7: The stated remedy for a slip booked to the wrong supplier does not work
- **Severity:** Medium
- **Location:** Phase 2, section "Risks", row 1; Phase 5, section "Hoàn tác", item 3
- **Flaw:** The plan's main accepted risk is a slip written to the wrong supplier. Its remedy is "Sửa hoặc xóa dòng ở trang phiếu ngày; `deliveryIds` cho biết đúng dòng". The daily page cannot change a row's supplier, and deleting the rows leaves other records behind.
- **Failure scenario:** Slip 3, with VAT, was booked to supplier X instead of Y. Editing fails. The owner deletes the lines. What remains:
  - the VAT row (`thue_hd`) still raises X's debt; it is not in `deliveryIds` and is not on the daily page;
  - the monthly periods created automatically for the pair (X, site) stay open, and later periods for that pair must follow on from them;
  - the slip cannot be sent again from this file, because a file has one handoff. It must be typed by hand for Y.

  The owner follows the documented step, believes X is clean, and signs a reconciliation with a tax amount that belongs to Y.
- **Evidence:**
  - `lib/vat-tu-ncc/delivery-service.ts:120`: `existing.supplierId !== data.supplierId` gives "Forbidden".
  - `lib/vat-tu-ncc/delivery-service.ts:221-248`: deletion removes the row, its own `lay_hang` event and its automatic quote. It does not touch `thue_hd` rows or periods.
  - `lib/vat-tu-ncc/auto-monthly-period.ts:100-103` creates the periods; `lib/vat-tu-ncc/period-bounds.ts:174-185` forces the next one to be contiguous.
  - `HTA/handoff-tx.ts:90`: one handoff per file.
- **Suggested fix:** Correct both sections and the guide (§4b): delete the lines, delete the tax row by `vatTransactionId`, remove the empty automatic periods, then type the slip for the right supplier. On the handed-off page (Phase 4), show the tax row of each slip with a link to the supplier's payment tab.

## Finding 8: One click can hold up to 20 supplier locks longer than manual entry can wait
- **Severity:** Medium
- **Location:** Phase 2, section "Steps", step 6; section "Risks", row 2
- **Flaw:** Every supplier in the photo is locked at the start and held until the last line is written. The plan reacts only when 20 × 5 lines take more than 30 seconds. Manual entry waits for the same lock inside a transaction with no timeout set, so it uses the default of 5 seconds. The proposed remedy, raising `timeoutMs`, makes the other side wait longer.
- **Failure scenario:** The owner writes a photo with 6 suppliers and 60 lines while accounting types daily slips. For as long as the write runs, every add, edit or delete for those 6 suppliers waits, and fails after 5 seconds with a database error. Today one file blocks one supplier. The owner will do this about 17 times in a row for the waiting batch.
- **Evidence:**
  - `lib/vat-tu-ncc/delivery-service.ts:105-107, 124-125, 209-210`: `prisma.$transaction` without options, then `lockSuppliers` inside it.
  - `lib/prisma.ts:129`: the client sets no `transactionOptions`.
  - `lib/vat-tu-ncc/period-close-service.ts:324`: "~10 round trip/phiếu (ghi + audit) — vượt mặc định 5s", the repository's own measure of cost per row.
  - `HTA/handoff-tx.ts:26`: 60 seconds for the file box.
- **Suggested fix:** In the 20 × 5 test, also run a `createDelivery` for one of the locked suppliers and require it to succeed. If it does not, give the three manual-entry transactions a longer timeout; that is a small change, but the plan must list those files. Load the handoffs once before taking the locks, and under the locks read only handoffs newer than that.

## Finding 9: The real-photo test can run without isolation, and nothing says what happens to the photos
- **Severity:** Medium
- **Location:** Phase 1, section "Bước thử ảnh thật"; Phase 5, "Bắt đầu khi"
- **Flaw:** Three gaps in a procedure that handles real supplier papers:
  1. The arguments come from `buildClaudeArgs`, with only the cost and turn limits given. `--safe-mode` and `--restricted` are added only when `useSafeMode` and `useRestricted` are set on the config object. If they are missing, the flags are left out without an error.
  2. The worker also builds a clean environment (`childEnv`). The plan does not mention it. Under the owner's account the CLI would inherit everything in the shell, including an `ANTHROPIC_API_KEY`, which would bill another account.
  3. There is no step to delete the photos and the 15 raw results (names, numbers, amounts). Phase 5 may need the same five photos again, so they will be kept somewhere, and no place is named.
- **Failure scenario:** The script passes `{ maxBudgetUsd: 1, maxTurns: 8 }`. The run can load the owner's global instructions and connectors, and the gate passes on a setup that production does not use. The photos stay on disk. Later someone copies them next to the plan for the Phase 5 re-run and stages everything; the repository is public. This is not far-fetched: the working tree already has an untracked, not ignored folder of about 24 workbooks at its root.
- **Evidence:**
  - `scripts/ai-worker/worker-core.mjs:70-78`: `...(useSafeMode ? ["--safe-mode"] : [])`, and the same for `--restricted`.
  - `scripts/ai-worker/worker-core.mjs:202-221`: the environment allowlist and the variables that turn off global instructions and connectors.
  - `scripts/ai-worker/ai-worker.mjs:43-48, 61-64`: the worker uses `childEnv` and defaults both flags to on.
  - `git status --porcelain` shows the folder as `??`; `.gitignore` has no rule for it.
- **Suggested fix:** Name the full setup in Phase 1: `useSafeMode: true`, `useRestricted: true`, 300 seconds, `childEnv` with its own config folder. Keep the photos and results in one named folder outside the repository and delete it as the last step of Phase 5. In every phase, stage files by path, never `git add -A`.

## Claims checked

54 claims about files, lines, behaviour and tests were checked. 49 hold. 5 fail:

| Claim | Result |
|---|---|
| `plan.md`: "Bỏ mục nào thì chỉ gỡ đúng phần có nhãn đó" | False for B (Finding 3) |
| Phase 2, Risks: a wrong supplier is fixed by "Sửa hoặc xóa dòng ở trang phiếu ngày" | False (Finding 7) |
| Phase 2, callers table: `commitDeliverySlip` is used by "hai file test integration" | One file today: `test/integration/hop-tep-ai-delivery.integration.test.ts` |
| Phase 2, Verification: the list of expectations that change on purpose | Incomplete. The new result and duplicate shapes also break `:215`, `:375`, `:390`, `:473`, `:487`, `:490` (root ids) and `:279`, `:433`, `:462-468` (`lineIndexes`, exact `toEqual`). `:271` and `:421` are listed as only keeping their key |
| Phase 2, step 9: `revalidateDeliveryViews` once per supplier is the whole revalidation | Incomplete. `HTA/inbox-service.ts:240-241` also revalidates `/vat-tu-ncc/<id>` as a layout when a tax row is written. It must run for each supplier with tax, or the payment tab stays stale |

**Contract Verifier.** I listed the callers of every changed export and the readers of the stored handoff and extraction JSON. Outside the files the plan names, nothing in `app`, `lib`, `scripts` or `prisma` reads root `slipKey`, `deliveryIds` or `vatTransactionId`, or parses a delivery extraction. The missed callers are the test lines and the revalidation call in the table above.

**Not checked:** the CLI version installed on the server today (2.1.143 comes from an earlier plan's report), the number of quote rows in production, and actual write times.

## Unresolved questions

1. If the owner declines B, should file-box rows go back to `row:` warnings for slips without a number? Without that, protection is weaker than today.
2. Can a photo contain a statement together with its own slips in practice? If the owner says never, Finding 6 can drop to a note in the guide.

Status: DONE_WITH_CONCERNS
