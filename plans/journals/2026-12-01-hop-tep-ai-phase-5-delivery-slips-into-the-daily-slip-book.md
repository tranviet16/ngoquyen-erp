---
title: "Hop tep AI phase 5: delivery slips into the daily slip book"
date: 2026-12-01
summary: "Phase 5 delivery slips: one-transaction commit, shared line write, unit-mismatch gate after review"
---

# Hop tep AI phase 5: delivery slips into the daily slip book

## What happened

Phase 5 of `plans/261201-1051-hop-tep-ai-claude-cli`, on `feat/hop-tep-ai-phieu-giao`, stacked on phase 4. The user asked to run the remaining plan phase by phase with `--auto`.

Delivery slips in the AI file box now go into the supplier's daily slip book:
- Confirming a slip requires a project and a catalogued supplier.
- The CLI worker (opus) copies the header and up to 100 lines as printed strings.
- The owner assigns a catalogue item to each line on a review page. Numbers are parsed in Vietnamese format; money cells are strict.
- Saving writes the whole slip in one `withInboxHandoff` transaction. It takes the supplier lock, checks the project and supplier, the open period (with no admin override) and the items, recomputes the duplicate check against the owner's ticks, and only then writes each line.

The line write was extracted from `createDelivery` into `lib/vat-tu-ncc/delivery-lines-tx.ts`, so manual entry and the inbox share ledger sync and auto quotes. The vat-tu-ncc unit and integration suites stayed green before and after the extraction.

Found while testing: inbox actions treated `MaterialScopeError` (it carries a `code` field) as a Node system error, which hid the "kỳ đã ký" message. Business errors now pass through.

The review found no Critical issue, one High and four Medium:
- **H1:** a printed unit that differs from the catalogue unit only warned, but the line is saved in the catalogue unit and its price becomes an auto quote. The scenario: "250 bao × 90.000" saved as tấn would price later cement slips. A real mismatch now blocks the line until the owner ticks that quantity and price were converted. Equivalent spellings (m³ / m3 / khối) no longer warn.
- **M1:** quantities that can read 1000× apart ("1.500", "12,500") are now flagged, and the parsed number is shown.
- **M2:** the under-lock duplicate recheck is now tested deterministically. A second transaction holds the supplier lock and inserts a duplicate while the commit waits.
- **M3:** a printed tax code that differs from the chosen supplier must now be ticked.
- **M4:** the same slip number now warns on any date.

Also fixed: decimal limits, line-numbered messages, the module-release check, and stale-confirmation detection under the lock.

Checks:
- `tsc`, eslint, unit tests (217 files), `risk:verify`;
- integration: the full suite 45/46 files (326 tests), then the inbox and vat-tu files 13/13 (107 tests) after the fixes;
- `next build` outside OneDrive.

## Next steps

- Phase 6 (acceptance records) and phase 7 (estimates), each on its own stacked branch and PR. Their pure pieces are already drafted and unit-tested.
- Acceptance with real slips, including phone photos, waits on the VIETPC worker.

> Historical work record — not durable authority. Prefer docs/specs/ADRs for current decisions.
