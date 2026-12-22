# Evidence packet: one photo, many delivery slips

Shared input for three independent candidate plans. Everything here was read in code or observed on real files on 2026-12-22. The repository is public, so no supplier names, people's names or amounts appear here, and none may appear in plans, tests or fixtures.

## Outcome the owner asked for

> "nhiều hình có nhiều phiếu mà sao chỉ đọc và ghi nhận 1 phiếu vậy. Nếu có nhiều phiếu thì cần ghi nhận đủ theo đúng ngày cho tôi chứ"

Every slip in a photo is recorded, each on its own date. The owner then asked for a plan for the direction presented in the brainstorm (one file, many slips).

**Contract presented to the owner**

- The AI reports how many slips it sees. If that differs from the slips it copied, the owner must confirm before writing.
- Each slip uses its own date. An unreadable date stays empty and blocks writing. A slip never borrows another slip's date.
- The supplier and project chosen on the confirm card are defaults. Both can be changed per slip. A slip can be skipped.
- Same supplier and same slip number warns, whatever the photo, date or project.
- Two slips with different numbers do not warn, even with the same day and quantity.
- If the ledger already has hand-typed rows of the same item on that day, those rows are shown for comparison.
- Machine-hire receipts are recorded like any other delivery (the ledger already holds over 100 such rows).
- The whole photo is written with one click.

**Non-goals:** cropping images in software; creating suppliers or items; several documents per file for invoices or price quotes; a database migration.

**Constraints:** stored v2 extractions and old handoffs must keep working; a file with one slip must stay as easy as today; no production writes; Vietnamese UI text; files over 200 lines should be split where there is a real boundary.

## Root cause

`lib/hop-tep-ai/extract/delivery-extract-schema.ts` holds one header (number, date, supplier, project, receiver, totals) plus `lines[]`. The prompt describes one slip or one multi-day statement and lists "nhiều phiếu trong một tệp" only as something to put in `warnings`. The confirm card, the review page, the commit payload and the handoff each hold one supplier, one project and one slip number per file.

## How the flow works today

| Step | File | Facts a plan must respect |
|---|---|---|
| Classify | `lib/hop-tep-ai/classify-schema.ts:34`, `proposal-resolve.ts` | `containsSeveralDocuments` is a boolean, shown only as a hint in `app/(app)/hop-tep-ai/[itemId]/proposal-facts.tsx`. No slip count exists. |
| Confirm | `lib/hop-tep-ai/inbox-confirm.ts` | `delivery_slip` needs one project and one catalogue supplier; `checkedConfirmation` validates both and stores them in `confirmed`. Then `queueDetailRead`. |
| Detail read | `lib/hop-tep-ai/detail-read.ts` | `DetailReader` = schema, jsonSchema, prompt, promptVersion. Model `opus`, 1 USD, 8 turns, 5 minutes, 3 attempts. `extraction` is written only while NULL. An `extracted` file cannot be read again; discard and re-upload gives a fresh read. |
| Result check | `lib/hop-tep-ai/inbox-ingest.ts` | The reader's zod schema validates the result; a mismatch counts as a failed read. |
| Draft | `lib/hop-tep-ai/delivery-draft.ts` | `buildDeliveryDraft(extraction, items, today)`; `lineDates` fills a line's date from its own cell, then the line above, then the slip date; number style (VN or EN) is chosen per document; `lineProblems`, `totalWarning`, `vatProblems`. Many other modules import helpers from this file. |
| Review data | `lib/hop-tep-ai/delivery-review-data.ts` | Loads items, the one supplier, the one project, and that supplier's quotes. A failed parse returns `null`, and the page then falls through to "Không dựng được trang duyệt". |
| Review page | `app/(app)/hop-tep-ai/[itemId]/delivery-review.tsx` (337 lines), `delivery-vat-section.tsx` | Client state for one slip; edits live only in the browser. |
| Quote prices | `lib/hop-tep-ai/delivery-quote-prefill.ts` | Slips usually have no prices; empty price cells are filled from the supplier's quote on the line's date. |
| Commit | `lib/hop-tep-ai/delivery-commit.ts`, `inbox-service.ts` `commitDeliverySlip` | Supplier and project come from `confirmed`. One transaction (60 s): lock supplier, project active, supplier exists, `assertPeriodOpen` per date, items exist, duplicates recomputed under lock, then lines, then optional VAT row. Returned `supplierId` drives `revalidateDeliveryViews`. |
| Handoff frame | `lib/hop-tep-ai/handoff-tx.ts` | Row lock, one handoff per file, first write sets `handed_off` plus `confirmed`; ids are written at the end. |
| Duplicates | `lib/hop-tep-ai/delivery-duplicates.ts` | `row:<id>` (same supplier, project, date, item, qty); `slip:<id>` (another file with the same supplier AND project AND `slipKey`); `vat:<id>`. `slipKeyOf` only trims and uppercases. |
| After | `inbox-queries.ts` `handoffHref`, `page.tsx` | The link for `deliveries` needs root `handoff.supplierId` and `handoff.projectId`. |

`lockSuppliers` (`lib/vat-tu-ncc/period-lock.ts`) already accepts several ids and sorts them. The line note `Hộp tệp AI #<id> · phiếu <số>` is not parsed anywhere for deliveries; the prefix is used to show the source of a duplicate row.

**Tests to extend:** `lib/hop-tep-ai/__tests__/delivery-draft.test.ts`, `delivery-commit-schema.test.ts`, `delivery-quote-prefill.test.ts`, `test/integration/hop-tep-ai-delivery.integration.test.ts` (helpers in `test/helpers/hop-tep-ai-world`). The guide is `docs/user-guide/hop-tep-ai.md` §4b.

## What the real files look like

- 26 photos came in one batch. Classify flagged 17 as holding several slips, about 60 slips by its summaries. One of the 17 has been read with the v2 prompt (it copied one slip of two); the other 16 are still `proposed`. None of the 17 has been written to the ledger.
- Four photos were opened and counted by hand: 2, 4, 6, and 4 whole slips plus 1 cut off at the bottom edge and a stack showing in a corner.
- **Mixed suppliers:** the 4-slip photo has 3 suppliers, on 3 dates.
- **Mixed projects:** the 6-slip photo is one supplier, 2 sites, 4 dates. Two of its slips share supplier, date, machine and quantity (1 shift) and differ only by site.
- **The same paper slip in two photos:** of 28 four-digit numbers seen by classify, 11 appear in two photos.
- **No slip number:** three of the forms in the batch (cement, bricks, machine hire) are normally unnumbered, and at least two such slips look repeated across photos.
- **Real repeats:** two truckloads on one day, same item and quantity, different numbers.
- **Quantities:** "1 chuyến / 4 m³" in separate columns; "a tonnes = b bags"; "n pallets × m = k pieces"; machine hire as "nửa ca" or "1 ca", split into morning and afternoon.
- **Project text** is often written in the customer field. Printed supplier names are often a trade name that matches nothing in the catalogue.
- **Photos can be rotated 90°.**
- **Hand-typed rows exist up to 1 December** for some of these suppliers, and some of them add several truckloads into one row, so an exact-quantity check cannot catch them.

## Reading test with the draft v3 prompt

Method: a fresh `opus` agent per photo, given only the draft prompt ([delivery-prompt-v3-draft.md](../research/delivery-prompt-v3-draft.md)) and the image, not told how many slips to expect. This is close to the worker (same model alias, same image tool) but it is not the worker's CLI with `--json-schema`, so cost, turns and schema handling are not measured.

| Photo | Whole slips (counted by hand) | Slips copied | `slipsSeen` | Numbers, dates, quantities against hand reading | Time |
|---|---|---|---|---|---|
| B: 4 slips, 3 suppliers | 4 | 4 | 4 | match, except one overwritten date that the hand reading could not settle either (02 or 03); the reader gave one value and marked it unsure | 36 s |
| C: 6 machine-hire receipts, 2 sites, no numbers | 6 | 6 | 6 | dates and sites match; one quantity copied as the word "nửa" instead of 0,5 | 42 s |
| D: 4 whole, 1 cut off at the bottom, a stack in a corner | 4 | 4 | 7 | all match; the cut slips were counted, explained in `warnings`, and nothing was invented | 40 s |
| E: multi-day statement (regression case) | 1 | 1 | 1 | 11 of 11 lines, not split by day; subtotal, VAT and total copied; payments only in `warnings` | 24 s |
| A: 2 slips, photo rotated 90° | 2 | not tested | | a local read-guard hook refused the image, so this case has no result | |

So all 14 whole slips in B, C and D were copied, and 13 of the 14 dates are confirmed against the hand reading. This is one run per photo, not an error rate.

**Findings that change the design**

1. **An unsure date is handled by accident.** The draft prompt says to copy the date as printed when unsure. `parseSlipDate` then returns `invalid` for "1 tháng 12 năm 2026" and "3/12/26", but accepts "Ngày 4 tháng 12 năm 2026". So one unsure date is left blank and another is filled in with no signal. The best reading and the doubt should be two separate fields.
2. **`unsure` is noisy.** The reader returned up to 5 notes per slip, mostly about signatures, phone numbers and plate numbers. It should be limited to what gets written: date, slip number, item, quantity, unit.
3. **"nửa ca" does not parse** (`parseNumberText("nửa")` is NaN). The same form prints 0,5 in the morning box.
4. **`slipsSeen` counts strips of paper in the corner of the photo.** A mismatch is therefore common and must be cheap to confirm, while still naming what was left out.
5. **`slipKeyOf` treats "Số 0071" and "0071" as different** (checked by running it).
6. **The item cell can be only a model number** ("55" for a machine), so no catalogue suggestion appears and the owner assigns the item.
7. Quantity "8.000" already triggers the existing 1000-times warning.

## Earlier counsel (kongming, brainstorm)

- Recommended one file with many slips; reject "all lines in one slip" (undated lines inherit the previous slip's date) and child files (`storedPath` is unique, about 60 reads).
- Slip key by supplier plus normalised digits, any date, no project. Fold a slip's `row:` hits under its `slip:` hit.
- Drop a `row:` hit when both sides have numbers that differ.
- Unnumbered slips: compare supplier, date, item, quantity without project.
- Two slips in one file with the same supplier and number need a tick.
- Keep the root `supplierId`, `projectId`, `date` in the handoff for the link, and add `slips[]`.
- Suggested blocking confirmation of multi-slip photos until release; the controller judged it unnecessary, because only the owner can confirm and the owner has been told.

## Questions the candidates must answer

1. **Schema:** a separate v3 schema with v2 wrapped as one slip, or one schema that accepts both? What happens with zero readable slips?
2. **Slip states:** must every slip be ready before one commit, or can slips be written one at a time while the file stays open? What happens to a skipped slip, and can the owner come back to it?
3. **Supplier and project per slip:** where are they validated and stored? What does `confirmed` mean afterwards?
4. **Duplicates:** exact rules and exact keys, including old handoffs, unnumbered slips, two slips inside one payload, and hand-typed rows with a different quantity. How many ticks does a normal 5-slip photo cost?
5. **Slip number normalisation:** how to treat leading zeros, prefixes and letters without joining two different numbers.
6. **Totals, VAT and tax code:** per slip or per file?
7. **Limits:** slips per file, lines per file, transaction time.
8. **UI shape:** how one slip stays as simple as today, and how the owner finds slip 3 of 6 in the photo.
9. **Rollout:** the 16 waiting photos, the one v2-read photo, and open browser tabs at deploy time.
