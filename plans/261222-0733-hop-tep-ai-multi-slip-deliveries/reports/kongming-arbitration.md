# Arbitration: one photo, many delivery slips

Written 2026-12-22 by kongming (advisory only) after reading the evidence packet, the three candidates, the draft prompt and the code on `main` at 29808da. `HTA` = `lib/hop-tep-ai`, `UI` = `app/(app)/hop-tep-ai/[itemId]`, C1/C2/C3 = the candidates. Nothing was run: no test, typecheck, database or worker. Every code claim below was read at the cited line. `[UNVERIFIED]` marks what I could not check.

## TL;DR

Use **candidate 1 as the base**, with the phase structure of candidate 2 (reading gate at the end of phase 1, every phase green, reader switched last in its own commit as in candidate 3) and candidate 3's treatment of hand-typed rows (shown, not ticked). Add five things none of them has: resolve recorded slips against **live** ledger rows, write in **global date order** (lines and VAT, not only slips), **persist** which lines did not reach the debt ledger, take the **year of `dd/mm` line dates from the doubted slip date**, and put a **confirmation on "chỉ giữ tóm tắt"** for multi-slip files.

## The thirteen decisions

### 1. Hand-typed rows, same item and day, different quantity: shown, no tick (C3's rule, with a preload so it stays one click)

**Compared rows:** live `supplierDeliveryDaily` rows (`deletedAt: null`) with the slip's supplier, a date and item of one of its written lines, **any project**, whose id is in no handoff's `deliveryIds` (so hand-typed and imported rows; imported rows come from the same hand-kept books and today's check already covers every source, `HTA/delivery-duplicates.ts:4`).

| Key | Rule | Owner does |
|---|---|---|
| `row:<rowId>` | same project **and** quantity equal to a written line of that date and item | tick. This is today's rule and today's key (`delivery-duplicates.ts:64-85`), unchanged |
| `near:<rowId>` | every other compared row (other quantity, or equal quantity in another project) | nothing. Listed without a checkbox under "Sổ đã có — để so sánh", grouped by day and item with both sums ("sổ: 1 dòng, tổng 12 · ảnh này: 4 + 4 = 8") and the row's project |

The server still requires each `near:` key in `acks`, where it means "was displayed", not "was ticked". The page adds the key when it renders the row. A `near:` row that appears under the lock aborts with `DUPLICATES_CHANGED`, as any new key does today (`HTA/delivery-commit.ts:147`).

To keep the common case at one click, `getDeliveryReview` preloads the live non-file-box rows of the default supplier on the dates read from the slips (any item, any project), each card shows them from the start, and the page pre-fills their `near:` keys. A second click is then needed only when the owner changed a slip's supplier or date to a place that has such rows. The preload is an optimisation; if phase 3 cuts it, the rule is still correct and costs one extra click per photo that has such rows (C3's behaviour).

**Contract:** inside it. "Shown for comparison" is delivered before the write, with no added tick. The retained `row:` tick is existing behaviour, not an addition.

**Why not C1 or C2.** Both add a tick the contract does not name, and both ticks would fire on most of this batch (hand-typed rows exist up to 1 December), which trains the owner to tick without reading. C1's "equal day total" is a weak signal here: truckloads of one day are spread over several photos (11 of 28 numbers appear in two photos, and the photos overlap), so the photo's total rarely equals the ledger's. C2's `day:` key costs one tick per item and day. If the owner wants a tick after all, take C1's single shared tick (owner question 1).

### 2. Different printed suppliers or project texts left on one default: keep, one tick per file, enforced by the server

- **Condition** (pure function in the slip-set module, used by page and server): among the slips to be **written**, two or more distinct printed supplier names share one `supplierId`, or two or more distinct printed project texts share one `projectId`. Compare with `normalizeRecordName`; ignore nulls; treat a text that contains the other as the same.
- **One tick for the file** (C1, C2), bound to one sentence that lists the groups, like `totalAck` (`UI/delivery-review.tsx:50, 114`). Per slip (C3) costs three ticks on the 6-slip, 2-site photo by C3's own count.
- **Server:** the payload carries `targetsConfirmed: boolean`. The server recomputes the condition from the **stored** extraction and the payload's ids, and refuses when the condition holds and the flag is false. Reason: this is the one gate against the failure this change creates (debt booked to the wrong party), the function is pure and shared, and an integration test can then hold it. The existing total and tax-code ticks stay page-only.
- **It is an addition to the contract** and the owner must accept it (owner question 2). If declined: keep the printed text beside each select, highlight the groups in amber, no tick, no payload flag.
- **Drop rule:** if in the first week the project half fires on photos that hold one site (handwriting varies), remove the project half and keep the supplier half.

### 3. Zero readable slips: a failed read (C1), with its own message

- `extraction` is written once (`HTA/inbox-store.ts:57-65`). A stored empty result turns a possibly transient failure (the image tool failed, the model returned nothing) into a permanent state that only discard, re-upload, re-classify and re-confirm can leave.
- After a failed read the file returns to `proposed`, where the page already offers everything needed: the error banner, "Đọc lại" while attempts remain, and the confirm card, so the owner can also re-confirm it as another type (`UI/page.tsx:157-165`; `recordConfirmation` only needs `proposed`, no handoff, no extraction, `HTA/inbox-confirm.ts:128`). The three-attempt cap bounds the cost.
- C2's reason for the other choice is wrong: the attempt is spent when the read is claimed (`HTA/detail-read.ts:98, 108`), and only an `infra` verdict refunds it (`HTA/inbox-ingest.ts:82-83`).
- Do not let it surface as the generic "AI trả kết quả không đúng mẫu" (`lib/ai-spool/cli-result.ts:141`). Give the reader an optional message used the way `tooLongMessage` is (`HTA/inbox-ingest.ts:76-79`): "AI không chép được phiếu nào trong tệp — bấm Đọc lại, chụp lại rõ hơn, hoặc nhập tay". The JSON Schema keeps no `minItems`, so the model is not pushed to invent a slip.

### 4. Reading gate at the end of phase 1; reader switched to v3 last, in its own commit

- **Gate at the end of phase 1** (C2). It tests the assumption the whole design rests on before about 2,000 lines are built on it, and it needs only the final prompt text and v3 JSON Schema, which phase 1 produces. C1 runs it after everything; C3 after the page.
- **Reader switch as the last code commit** (C2, C3). Until then the new commit path and page run on wrapped v2 results, every phase is deployable in principle, and going back to v2 reading is a one-commit revert (C3's cheapest rollback).
- **Green after every phase:** phase 2 also makes the minimal edit to `UI/delivery-review.tsx` (send one slip in the new payload, read the new duplicate shape), as C2 and C3 do. C1's red typecheck after phase 2 is not accepted.
- **Gate content:** the real CLI arguments (`buildClaudeArgs`, `scripts/ai-worker/worker-core.mjs:90-98`, prompt on stdin), photos A to E, **three runs each**. Pass only if, in every run: each hand-counted whole slip is copied or `slipsSeen` differs from the copies; no number, date, supplier, site or quantity sits on another slip; every date is right or reported as doubtful; E stays one slip with 11 lines; "nửa ca" arrives as a usable quantity after the code rule of decision 12; each run stays inside 1 USD, 8 turns, 5 minutes.
- Photo A (rotated) has no result yet, and a local hook refused it in an agent session. The gate is not passed without A. Run it the way the worker runs (same account and configuration), not from an agent session `[UNVERIFIED that the worker path reads it]`.
- If the prompt or schema bytes change after the gate, rerun it before the switch commit.

### 5. Finding recorded slips: load all delivery handoffs and filter in code (C1)

- `array_contains` appears nowhere in `lib`, `app`, `test` or `scripts` (grep). The only JSON filters in use are scalar `path … equals` (`delivery-duplicates.ts:93-95`, `detail-read.ts:186`).
- The volume is tiny (one handoff per written file, a few hundred bytes each), and the query runs twice per commit.
- Decision 1 of "What all three miss" needs each recorded slip's `deliveryIds` joined to live rows anyway, which a supplier filter in SQL does not give.
- It also removes today's `take: 20` (`delivery-duplicates.ts:100`) and keeps discarded files in the check, as today (no status filter, `:88-97`).
- Revisit when delivery handoffs pass about 2,000 rows (C1's own threshold).

### 6. Slip-number comparison: "PX-0158" against "0158" is the same

`compareSlipNumbers(a, b): "same" | "different" | "unknown"`, pure, replacing `slipKeyOf`:

1. Fold accents and case (`đ` → `d`). Split into letter runs and digit runs; everything else separates.
2. Drop label words that stand **before the first digit run**: SO, PHIEU, NO, N, MA, QUYEN (so "Số", "Số phiếu", "Phiếu số", "No", "N°", "Mã", "Quyển số").
3. Digits: strip leading zeros inside each run (an all-zero run becomes "0"). Letters: the remaining letter runs joined.
4. Either side without a digit run → `unknown`.
5. Digit runs match when the two lists are equal, or the shorter list is a prefix or a suffix of the longer. Otherwise `different`.
6. Digits match → `same` when the letters are equal or one side has none; otherwise `different`.
7. If the reader doubted a number and the owner left it unchanged (`numberDoubted`, computed on the server from the stored `unsure` and the payload; from C2 and C3), a `different` result is downgraded to `unknown`.

| Pair | Result |
|---|---|
| "Số 0071" / "0071"; "0071" / "71"; "PX-0158" / " px 0158 "; **"PX-0158" / "0158"** | same |
| **"0071/2026" / "0071"**; "Quyển 05 số 0071" / "0071" | same (suffix) |
| "0071/2026" / "0071/2025"; "0071" / "0076"; "PX-0158" / "PN-0158"; "0071A" / "0071B"; "12/05" / "125" | different |
| "không số", empty, null, against anything | unknown |

**Why `same` and not C3's `unclear` for a missing prefix.** `unknown` falls back to the content rule (same date, item, quantity). The contract warns on the same number "whatever the photo, date or project" exactly because two photos of one paper can be read with two dates; a dropped prefix plus a misread date would then pass silently. A wrong `same` costs one tick, a wrong `different` or `unknown` can cost a double entry. The same argument closes C1's known hole ("0071/2026" against "0071").

Do not join digits separated by spaces (C2): "05 0071" (book and number) would become 50071 and stop matching "0071".

Numbers that restart each book or year will warn across years. The contract says so ("whatever the date"); the warning text must show both dates so the owner sees the gap. Not an owner question.

### 7. Unnumbered slips across photos, and pairs inside one photo

**Across photos:** `slip:<no>:<fileId>:<otherNo>`, one tick per recorded slip, when the recorded slip has the same supplier, at least one live row (see "miss 1"), and either

- (a) the numbers compare `same`, any date, any project; or
- (b) the comparison is `unknown` and a live row of that recorded slip has the same date, item and quantity as a written line, **project ignored**.

Rows of a recorded slip never appear as `row:` or `near:`. They are linked through `deliveryIds`, never through the note. When both numbers are known, undoubted and `different`, nothing is reported (the contract).

Project is ignored across photos because each photo has its own default project, so the same paper can be booked under two projects. The cost: the two real machine-hire receipts that differ only by site, if they arrive in two photos, cost one tick. The text names the recorded slip's project and date so that tick is quick.

**Inside one photo:** `pair:<a>:<b>` (a < b, written slips only), one tick per pair, when the two slips have the same supplier and either

- (a) the numbers compare `same`; or
- (b) the comparison is `unknown`, the **project is the same**, and the lines are identical as a set of (date, item, quantity).

Project is required here: the two real machine-hire receipts in the 6-slip photo differ only by site, so once the sites are assigned they do not warn; if the owner leaves both on the default they do, and the text quotes both printed project texts. Rule (b) also catches the reader copying one slip twice while missing another, which keeps `slipsSeen` equal and is invisible to the count check.

Rule (b) in both places goes beyond the contract, which is silent on unnumbered slips (owner question 3).

### 8. Payload: explicit slip numbers plus a skipped list (C1, C3)

`slips: [{ no, supplierId, projectId, date, slipNumber, receiverName, lines, vat }]`, `skipped: number[]`, `countConfirmed`, `targetsConfirmed`, `acks`. `no` is the 1-based position in the stored result, the number the owner sees ("Phiếu 3") and the one stored in the handoff.

- The server checks written ∪ skipped = 1..n with no repeats against the stored extraction. With C2's positional array a page that reorders or filters its cards maps a decision to the wrong slip with nothing to catch it.
- Errors name the slip by `no`, not by its position in the payload (C3). That needs a delivery-specific message function in the new commit-schema module (C1); the shared `payloadErrorMessage` (`HTA/inbox-action-support.ts:64-69`) stays as it is.
- Raise `acks` to 1,000 entries; `near:` keys are per row.

### 9. Quote prices when a slip's supplier changes: load all quotes up front (C1, C2)

- No new server action, no loading state, no window in which the page shows the old supplier's price. The page is owner-only, so sending every active quote exposes nothing new.
- Take C3's point as a rule and a test: on a supplier change, re-run `applyQuotePrice(line, quotesOf(newSupplier))` for every line of that slip. It clears or replaces system-filled prices and keeps printed and typed ones (`HTA/delivery-quote-prefill.ts:50-55`). A stale price would create an automatic quote under the wrong supplier (`lib/vat-tu-ncc/delivery-lines-tx.ts:164`, `auto-quote-sync.ts:78-87`). The tax-code tick resets too.
- The number of quote rows in production is `[UNVERIFIED]`; automatic quotes add one per price change. Phase 3 measures it. Above about 5,000 rows or 500 KB of page data, switch to C3's per-supplier action.

### 10. Root `slipKey` in new handoffs: drop it

- It would let a rolled-back build match only the **first** slip of a file, and only for the same project. That is false comfort, not protection.
- A rolled-back build reads new photos with v2 again (one slip of many), so delivery photos must not be processed during a rollback at all.
- The old build's exact-row check still sees rows written by new handoffs, whatever the handoff holds.
- Keeping it means keeping `slipKeyOf` beside the new comparison, two rules that drift.

Keep root `supplierId`, `projectId`, `date` (the written slip with the lowest `no`); `handoffHref` needs them (`HTA/inbox-queries.ts:67`). Nothing else reads `slipKey`, root `deliveryIds` or root `vatTransactionId` outside `delivery-commit.ts`, `delivery-duplicates.ts`, the page's success text and one revalidate call (grep).

### 11. A project chosen per slip must be active; the confirmed default only undeleted (C1)

- The confirm card refuses a project that is not `active` (`HTA/inbox-confirm.ts:104-105`), and the card's list offers only active projects (`HTA/inbox-queries.ts:218-219`). The per-slip select is a second confirm card and must not accept what the first refuses.
- `assertProjectActive` checks only `deletedAt` despite its name (`lib/vat-tu-ncc/delivery-lines-tx.ts:105-108`). Today a default that was closed after confirmation still commits; keep that, so no waiting file breaks.
- Under the lock, for each distinct project id: not deleted, and (`status = "active"` or it is the confirmed default). C2 and C3 would let a stale tab or a hand-made payload book to a closed project.

### 12. "nửa ca" → 0,5: both, with code as the guarantee

- **Prompt:** for machine-hire receipts write the shift total as a number ("nửa ca" → `0,5`, unit "ca"). The prompt already asks for "tổng số ca", so this is not a new kind of interpretation.
- **Code:** in the slip-set builder, for every slip: a quantity cell that, folded and trimmed, is exactly "nua", "nua ca", "1/2", "1/2 ca" or "½" becomes "0,5" with the warning "SL in «nửa» ở dòng n — đọc là 0,5". Apply it **after** the number style is chosen and write the Vietnamese text directly, and hide the cell from style scoring; otherwise "0,5" counts as unreadable in English style (`lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number.ts:17-20`).
- Anything else ("rưỡi", words) stays unreadable and blocks, as today (`HTA/delivery-draft.ts:349`). `parse-vn-number.ts` is not touched; invoices share it.
- A prompt rule alone cannot be held by a unit test, and the test read already returned the word once.

### 13. A slip number misread with no doubt reported: accepted risk in the flow, checked once after the batch

- A near-number note would fire on the contract's own example. Two truckloads of one day carry neighbouring numbers, which differ in one digit, as a misread does. Restricting it to a non-final digit still misses the commonest confusions in the last digit and still flags real pairs ten numbers apart.
- So: no in-flow surface. The contract stands.
- What the design already does: a doubted number never yields `different` (decision 6, step 7), and each card shows the number beside the position text.
- **Rollout check, outside the flow:** after the waiting photos are written, one read-only query lists file-box rows from different files that share supplier, date, item and quantity. The owner compares those few against the paper. This catches misreads in any digit and warns nobody during review. If it finds a real double entry, bring a note rule to the owner then.

## What all three miss

1. **A recorded slip is a frozen copy; the ledger rows are live.** Rows can be soft-deleted, and their project, date, item and quantity edited, on the daily page (`lib/vat-tu-ncc/delivery-service.ts:119-200, 204-250`); only the supplier cannot change. All three match on the handoff alone and advise "skip the slip" on a `slip:` hit. If the earlier rows were deleted (for example written to the wrong supplier and removed), skipping loses the slip for good, because a skipped slip cannot be reopened. **Rule:** a recorded slip takes part in `slip:` only while at least one of its `deliveryIds` is a live row; the text says "còn k/m dòng trong sổ"; content matching (7b) uses the live rows' current values, not the handoff.
2. **Nothing tells the owner that a line stayed out of the debt ledger.** `createDeliveryLineInTx` returns `ledgerStatus` and the commit drops it (`HTA/delivery-commit.ts:151-158`). A slip dated before the first period of an existing pair gets no period (`lib/vat-tu-ncc/auto-monthly-period.ts:54-55`) and none can be added by hand before the latest one (`period-bounds.ts:174-185`). Sorting cannot fix that case. Also, the success text is lost at once: `router.refresh()` replaces the review with the handed-off view (`UI/delivery-review.tsx:146-147`, `UI/page.tsx:170`). **Rule:** store per slip in the handoff the count of priced lines that returned `awaiting_close`, and show it on the handed-off page ("n dòng chưa vào công nợ — ngày trước kỳ đầu tiên của cặp"). Information only.
3. **Write order must be global, and it includes VAT.** C1 orders slips by earliest line date but keeps printed line order inside a slip, and writes each VAT row after its slip. A statement whose lines are not in date order still writes a later month first (this defect exists today for one slip). A VAT row goes through `LedgerService.create`, which also creates periods (`lib/ledger/ledger-service.ts:202`), so slip 1's December VAT row can precede slip 2's November lines. **Rule:** build one list of writes (every line and every VAT row), sort by date ascending, ties by lines before VAT, then `no`, then line index; hand the ids back to each slip in printed order. Read in code, not run.
4. **A doubted slip date changes the year of `dd/mm` line dates.** `lineDates` takes the year from the slip date, else from today (`HTA/delivery-draft.ts:220`). With the doubted date left empty, a statement's "28/12" read in January becomes next December; the future-date warning does not block. **Rule:** pass the best reading as the year source for line dates even when the date field itself stays empty.
5. **"Không ghi dòng — chỉ giữ tóm tắt" has no confirmation** (`UI/item-actions.tsx:44-54`) and sits directly under the review (`UI/page.tsx:89`). One click turns the file into `summary_only` for good; on a 6-slip page that discards every edit and every slip. **Rule:** for a file with more than one slip, ask once before calling it (an addition, small).
6. **Lesser, for the guide or a small button:** edits live only in the browser, and the page tells the owner to reload after adding a catalogue item (`UI/delivery-review.tsx:291-292`), which now loses six slips of work. A "tải lại danh mục" button that calls `router.refresh()` would bring new `items` while client state survives `[UNVERIFIED for Next 16.2.10; the docs under node_modules could not be read]`. Also: a price typed on one slip does not reach the same item on the other slips, which keep the old quote price.

## Base candidate and what to take from the others

**Base: candidate 1.** It is right on the points that are costly to get wrong: zero slips as a failed read, loading handoffs in code, the active-project rule, the write-order defect, explicit slip numbers, no root `slipKey`, quotes up front, `deliveryIds` linking.

Change in C1: phase order (decision 4); the shared tick for hand-typed rows (decision 1); slip-level ordering (miss 3); `version: 2` in the handoff is not needed, the presence of `slips[]` distinguishes the forms.

Take from **C2:** gate at the end of phase 1; green phases with the minimal page edit in phase 2; `numberSure` stored per slip (as `numberDoubted`); editing or skipping slip *i* clears only the entries and ticks that mention slip *i* (today every edit clears all, `UI/delivery-review.tsx:70-73`); the separate multi-slip integration test file and helper; "Phiếu bỏ qua không ghi được từ tệp này nữa sau khi bấm ghi" beside the skip button.

Take from **C3:** hand-typed rows shown without a tick; `numberDoubted` computed on the server; reader switch as its own revertable commit; `countDoubt` also for a v2 result that classify flagged as several documents; stale quote price cleared on supplier change; handoff slip as a `type`, not an `interface`, so it fits Prisma's JSON input; for a PDF, `position` names the page; a slip opens with no supplier when the default was deleted.

Reject: C2's stored empty result, `array_contains`, positional payload, `day:` ticks, joining spaced digits. C3's per-slip default tick, `loadSlipQuotes`, root `slipKey`, `unclear` for a missing prefix.

## Phase order

| Phase | Content | May start when | Ends when |
|---|---|---|---|
| 1 Reading model and gate | v3 schema and prompt text added beside v2 (reader not switched, reader zod schema becomes the union); stored-result wrapper; per-slip drafts with `datesFromNotes: false`, the half-shift rule, the year rule of miss 4; `compareSlipNumbers`; recorded-slip reader for old and new handoffs; count and default-target rules as pure functions | now | typecheck, lint, unit tests green; **gate passed on A to E, three runs each** |
| 2 Commit, duplicates, handoff | payload schema; coverage, `countConfirmed`, `targetsConfirmed`; duplicate rules of decisions 1 and 7 with live rows; per-slip supplier and project checks; global write order; `notPosted`; handoff JSON; revalidate per supplier; minimal page edit | gate passed (the prompt fields are final) | all checks plus integration green; one-slip regression tests pass with the payload wrapped |
| 3 Review page | slip cards, summary strip, per-slip state as pure functions, preload of comparison rows, all quotes, per-slip clearing of ticks, confirmation on "chỉ giữ tóm tắt" | phase 2 reviewed (it carries the most risk) | checks green; manual pass with 1 and 6 synthetic slips, desktop and phone width |
| 4 After the write, documents | handed-off page lists written and skipped slips and `notPosted`; hint text; user guide, architecture, changelog | phase 3 green | checks green |
| 5 Switch and release | reader → v3 prompt and JSON Schema in one commit; build; deploy; first photo supervised; then the rest; then the read-only check of decision 13 | phase 4 green, and the gate still valid for the exact prompt and schema bytes | the first photo's ledger rows match the paper |

Each new file under `lib/hop-tep-ai/` may need an entry in `test/unit/module-release-entrypoints.test.ts` (the list is at `:219-241`); C1 says so, I did not confirm the rule `[UNVERIFIED]`.

## Questions for the owner (three)

1. **Hand-typed rows of the same item and day with another quantity: show only, or one tick?** Recommended: show only, as the contract says, with both sums printed. Switch to one shared tick per photo if the first supervised photos show a double entry that the display did not stop.
2. **When slips in one photo print different suppliers or sites but are all left on one choice, may the page ask for one confirmation tick per photo?** Recommended: yes. Without it a slip can be booked to the wrong supplier with no signal, because these slips rarely print a tax code.
3. **Slips without a number: may the page ask for a tick when another photo already recorded the same supplier, day, item and quantity (whatever the site), and when two unnumbered slips in one photo are identical and on the same site?** Recommended: yes. Unnumbered forms (cement, bricks, machine hire) have no other protection against being entered twice.

Left out because the contract or the code settles them: numbers that restart each year (the contract warns at any date); skipped slips cannot be reopened (one handoff per file, `HTA/handoff-tx.ts:90`; say it beside the button); holding the 16 photos (already told); which row to keep when both exist (the owner decides per case on the daily page).

## What to avoid

- Building the page before the gate has passed on the rotated photo.
- Treating a `slip:` hit as "skip it" without the live-row state.
- Any tick on hand-typed rows or on defaults that the owner has not accepted.
- Changing `parse-vn-number.ts`, `parseSlipDate` or the shared `payloadErrorMessage`.
- Processing delivery photos while rolled back to the old build.

## Success checks

- A normal 5-slip photo (numbered, clean ledger, one supplier and site): 0 ticks, 1 click.
- The 6-slip, 2-site photo with sites assigned: 0 duplicate ticks.
- November and December slips of a new pair, sent in any order: both months have a period.
- After the batch, the read-only check of decision 13 lists no pair that the paper shows to be one slip.
- No line is out of the debt ledger without a notice on the file's page.

## Assumptions

| Assumption | Confidence | What would change the answer |
|---|---|---|
| A supplier uses one number series, so equal digits with a missing prefix are the same slip | medium | A supplier with two books that share numbers: more `same` ticks, still safe |
| Delivery handoffs stay in the hundreds | high | Past about 2,000: add a supplier filter |
| Active quote rows are a few thousand at most | low `[UNVERIFIED]` | More than about 5,000: per-supplier action |
| The owner alone reviews, so server-side enforcement guards against page bugs and stale tabs, not against misuse | high | Other reviewers: enforce the total and tax-code ticks too |
| Photos overlap enough that a photo's day total rarely equals the ledger's | medium | If totals usually match, C1's `exact by total` tick becomes worth proposing |
| 100 lines over several suppliers still fit in 60 s | medium `[UNVERIFIED]` | Phase 2 test prints the time; pass `timeoutMs` (`HTA/handoff-tx.ts:71`) |
