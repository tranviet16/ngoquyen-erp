# Project Changelog

All notable changes to ngoquyyen-erp are documented below. Format follows [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Changed
- The Thanh toán tab of a supplier now only records transfers; invoices and provisional tax are entered and edited in the Hóa đơn tab. Tax items no longer get or prefill quotes (slip form, bulk fill, period close, AI slip review), tax rows with no TT amount are hidden on the reconciliation page, and «Hóa đơn còn phải lấy» on the contract page compares amounts before VAT on both sides (`lib/vat-tu-ncc/tax-item.ts`, `lib/du-an/contract-detail/ledger-figures.ts`).
- The project's Hợp Đồng tab shows "—" instead of 0 in "Công nợ còn lại (TT)" when the supplier or crew has no row in the debt ledger for that project, so "no ledger yet" is no longer read as "fully paid"; 0 now means the ledger has rows that balance. The contract page replaces its Công nợ block with a sentence saying so (`lib/du-an/contract-detail/list-figures.ts`, `contract-debt-section.tsx`).
- The project Dashboard now shows supplier debt from the material debt ledger in its own row, "Theo sổ Công nợ vật tư": material taken (TT), debt to suppliers (TT and HĐ) and daily slips not yet posted, equal to the totals row of the Công Nợ NCC tab (`components/du-an/project-ledger-cards.tsx`, `lib/du-an/project-ledger/dashboard-cards.ts`). It appears for every project with a supplier in the ledger, including projects that use the DT-HĐ-TT book, and replaces the notice that explained why the other cards were 0. The existing cards keep their sources and are never added to it. No migration.
- The slip card of the AI file box now announces a matching hand-entered row before the slip is filled in. While an item cell is blank its printed name is compared with the row's item, and while a date is blank the date the AI read but doubted is used; the card says the comparison is provisional, and a filled cell is always compared as filled. A row equal to a slip with a single trip is announced early too, not only when saving. In the strip at the top this notice now comes before "skipped in another file". The check when saving is unchanged (`summedRows` in `delivery-review-submit.ts`). No migration.
- The AI file box now notices a hand-entered or imported delivery row that sums several slips. A row whose quantity equals one slip with several trips, or the total of several slips of the same supplier, project, day and item, is announced on the slip card and must be ticked before saving (`sum:` in `delivery-duplicate-match.ts`; the arithmetic is in `delivery-summed-rows.ts`). Slips in other photos count too, whether waiting, held, recorded or skipped; each paper counts once however often it was photographed, and debt statements are left out. For every slip that can be part of the row, the shortest sums containing it are named. «Rà soát trùng» gets a section «Có thể đã nhập tay vào sổ» listing such rows while one of their slips is undecided (`duplicate-hand-rows.ts`). Notices only: no slip is skipped and no row is removed automatically. The same page no longer marks the supplier as different just because the catalogue name differs from the printed one (it shows both), no longer reports lines as missing when one copy has no readable date, and long file names wrap instead of making the page scroll sideways. No migration.
- The AI file box now handles repeated delivery slips from start to finish. **While recording**, a slip that is certainly a second photo of a recorded one (same supplier, identical number the AI does not doubt, same dates and quantities, neither side a statement; `lib/hop-tep-ai/delivery-certain-copy.ts`) is held instead of written, without a tick, and its reviewed data is kept in the file's handoff (`held`); the server decides, the page only announces it. **«Rà soát trùng»** (`/hop-tep-ai/ra-soat-trung`, owner only) groups the copies of each paper across waiting, recorded, held and skipped slips (`delivery-duplicate-groups.ts`), says how many times and where it was photographed and why it is suspected, and shows the photos side by side with the differing readings marked. Certain groups are preselected and confirmed in one go; the others are decided card by card. «Cùng một phiếu» keeps one copy: an extra copy already in the ledger is removed with its debt and VAT rows in the same transaction (refused, with the reason, in a signed period or when its rows were moved to another supplier or project), and waiting files whose slips are all copies close themselves. «Không phải trùng» records a held slip at once with its reviewed data, after the same checks as a normal save, and the pair is not reported again. Decisions live in the new table `ai_slip_duplicate_decisions` with the reading marks of both files, so re-reading a file voids them; whichever copy reaches the ledger first is the kept one, a slip is only dropped while another copy is in the ledger, and every decision that can be undone has «Xét lại». Each ledger row of a statement stands in for one single slip only, and a reviewed slip is compared by its reviewed quantities, not by what the AI read. Hand-typed and imported ledger rows are never removed. **«Đã kiểm tra và duyệt»** marks one photo or all complete photos (`photo-check.ts`, new columns `checkedAt` / `checkedById` on `ai_inbox_files`); a photo with an undecided slip cannot be marked, and a later ledger change shows beside the mark. Migration `20261225180000_hop_tep_ai_slip_duplicate_decisions` only adds; the reading prompt and schema are unchanged. User guide: `docs/user-guide/hop-tep-ai.md` §4b.
- The AI file box now says early when a delivery slip may also be in another file, which happens when the same paper is photographed twice in different groups. The file list shows one line per waiting file, for example "Có thể trùng: phiếu 3, 4 đã ghi ở #12; phiếu 1 đang chờ ở #15", and the slip card on the review page names the other file and slip, whether it was recorded, skipped or is still waiting, and why it matches. It compares the AI readings with each other (`lib/hop-tep-ai/delivery-cross-file-match.ts`, loaded by `delivery-cross-file.ts`), so it also covers two files that are both waiting, slips skipped in the other file, and slips whose date was corrected when recorded, which the check against the ledger cannot see. Slips match on number plus supplier or content; without a clear number, the supplier and every line (date, quantity, similar item name) must match. It is a notice only: nothing is skipped automatically, no tick is added, and the duplicate check at save time is unchanged. The 300 most recent recorded files are compared.
- A file in the AI file box can now be corrected after an old or wrong reading. **"Đọc lại"** on the delivery-slip review page sends a photo that is read but not yet recorded back to the AI reader (`lib/hop-tep-ai/delivery-reread.ts`), so a photo read when the reader copied one slip per file gets all its slips; the confirmed supplier and project stay, the attempt count restarts, the replaced result is kept in the audit log, and it is put back if the job cannot be queued. A file already in the ledger cannot be re-read. The review page now carries the mark of the reading it shows (`readTokenOf`, the time the reading started): saving, "Tải lại danh mục", "Đọc lại" and "chỉ giữ tóm tắt" are refused when the file has been re-read since, and saving checks again under the row lock, so a page left open cannot record the old figures. **"Mở lại"** returns a file closed as "Chỉ tóm tắt" to the confirmation card (`lib/hop-tep-ai/inbox-reopen.ts`) so another document type can be chosen; it is offered only when nothing came of the file (no project record, no detail reading) and does not use the AI. A detail reading that has been stuck for ten minutes can now be retried from the file's page. No migration; the reading prompt and schema are unchanged.
- Reviewing delivery slips in the AI file box takes fewer steps and guards against two wrong debt entries. Picking a catalogue item for one line now fills every still-empty line with the same printed name and the same supplier in the photo (`lib/hop-tep-ai/delivery-photo-edits.ts`); correcting that line moves the lines that follow it, and lines the reviewer chose or the system prefilled are never overwritten. An item is prefilled by name only when the supplier has a quote for it, or has no quote for a similarly named item; otherwise the cell stays empty with one-click choices labelled with or without a quote (`delivery-item-suggest.ts`), because a line recorded under the unquoted item has no price and never reaches the debt ledger. Lines without a price carry a warning and are counted beside the save button. A slip that prints the exact name of another catalogue supplier must be ticked, on the page and on the server, with one button that switches all such slips; changing the supplier also re-evaluates prefilled items. A slip already recorded from another file under the same number is announced when the page opens; the tick at save time is unchanged. The page lists every remaining task per slip. «1×2» now matches «1x2» in item names, and punctuation no longer makes two printed supplier or project names different. A date the AI is unsure of still has to be confirmed slip by slip. No migration, no change to what the AI reads.
- One photo of several delivery slips now records every slip. The AI file box's detail reading for delivery slips returns a list (prompt v3: slips seen, up to 20 slips with their position in the photo, and the fields the AI is unsure of) instead of one slip per file; results already stored in the old shape still open. The review page shows one card per slip with its own supplier, project, date, lines and VAT, a summary strip, "Bỏ qua phiếu này", and a single button that writes the whole file in one transaction. The supplier and project confirmed for the file are defaults that can be changed per slip, also for a single slip. A date the AI is unsure of is left blank with its reading beside it ("Dùng ngày này"); a different number of slips seen and copied, or slips printed with different suppliers sharing one choice, must be ticked. The server refuses a save that neither writes nor skips a slip it read. Lines are written in date order so automatic monthly periods start from the oldest month. Duplicate checks now also cover slips recorded from other files with the same number in any project, unnumbered slips and debt statements by content, two slips inside one photo, and VAT recorded twice in one photo; ledger rows for the same supplier, day and item with another quantity are shown for comparison without a tick; ticks belong to one slip, and editing a slip only resets its own. Losing the connection while saving keeps the edits. The page of a recorded file lists each slip with links, the lines still in the ledger, lines without a price, priced lines not yet in the debt ledger with the reason, and the skipped slips. Known gap: a one-day statement recorded before its single slips, which then arrive one photo at a time, raises no warning. No migration. User guide: `docs/user-guide/hop-tep-ai.md` §4b.
- The AI file box's supplier quote review checks every line before filling its price. Each line now shows its price after discount as printed (new column "Giá sau CK (như in)") and a written status: Khớp, Khớp ĐG — %CK chưa đối chiếu, Không đối chiếu được, or Lệch. Qty × price × (1 − discount) is compared with the printed amount after discount (or, when only an amount is printed, with qty × price and then with qty × price × (1 − discount), so a "Thành tiền" column that already subtracts the discount still matches) in exact integer arithmetic (`lib/hop-tep-ai/price-quote-verify.ts`), within max(1, qty × 0.5) đồng. Only lines that are not Lệch get a price filled in. A Lệch line stays blank and blocks saving ("số in lệch — chọn giá") until the reviewer picks "Theo ĐG × CK" or the price derived from the printed amount ÷ qty (both buttons show the as-printed figure and, once a VAT rate is chosen, the pre-VAT price to be saved), or types a price, which still wins. The per-line "after discount differs" warning is gone, and the total comparison is a status line (match, differs, or which lines could not be summed). When a quote says "VAT included" without a rate, a banner asks for the rate and offers the rate chosen on the supplier's latest AI-box quote as a one-click button, trusted only when that price row is in the file's handoff, has not been edited since it was saved (`updatedAt` equals `createdAt`) and its stored price still equals the price recomputed from its note. An edited row, a price that differs from its note, or 8 % on an effective date after 31/12/2026 (`VAT_8_REDUCTION_ENDS`) shows text only; no AI-box row, a row missing from the handoff, or "VAT not included" last time shows nothing. The note parser ignores notes over 400 characters, so a long hand-typed note cannot stall the server. Nothing is pre-selected. Stored prices remain pre-VAT; no migration, no change to the save payload, the note format or the extraction.
- Manually entering a supplier payment that repeats one already written from the bank ledger now asks for confirmation. The rule (same supplier in any project, equal TT or HĐ total including VAT, within 10 days, compared only with live bank-linked rows; `lib/cong-no-vt/bank-payment-repeat.ts`) is shared with the report's "nghi trùng" flag and enforced on the server for every manual write of the material ledger: create, cell edit, full update, admin total edit and bulk paste. The refusal (`bank_repeat`) lists the existing rows; the client asks and resends exactly those row ids, and nothing (row or audit) is written before that. Editing the bank row itself, or a row that already repeated it, does not ask. The supplier's Thanh toán tab now shows "Sổ ngân hàng — lô #N" as the source of these rows instead of "Nhập tay". No migration; closing a payment round is not checked.
- The bank reconciliation takes a payment's project from its transfer description only, and its supplier from the object code and payee. The single (object code × payee) pair table is replaced by two tables in "Gán công trình và NCC". **Nội dung → Công trình** groups the file's payments by a phrase of their description — phrases already saved as rules, known project phrases (`content-phrase-seeds.ts`), then the remaining text after "trả tiền vật tư…" under "Chưa rõ công trình" (`content-groups.ts`); the owner ticks groups, previews, and saves them as description rules in one go. A phrase that does not say which of two projects it means keeps both, and the project is picked per row when writing to the ledger. A description made only of general payment words ("Trả tiền vật tư đợt 2") cannot become a rule, because it would catch every later supplier payment. **Mã đối tượng → NCC** has one supplier choice per code whose payees are all spellings of one company, and one per payee as soon as a second company uses the code (`code-supplier-rows.ts`; `object-code-classify.ts` is removed), saved as the existing payee mappings. Suggestions are prefilled, never ticked. `previewBankRules` / `createBankRules` take a list of rules (≤ 50): the preview uses the save order and reports the payments caught by each rule, the token covers the whole list, and one failing rule saves none. Object code → project mappings are no longer read, written or shown, because one supplier code pays several projects; `bank_object_code_mappings` stays in the database, unused, so the previous version can still run after a rollback (no migration). User guide: `docs/user-guide/hop-tep-ai.md` §4f.

### Added
- A supplier × project pair has a new **Hóa đơn** tab next to Vật tư ngày, where supplier invoices raise the invoice debt (HĐ) from one dialog: number, date, net, VAT rate; VAT, total and posting date are filled in and can be edited. VAT goes into the actual debt (TT) only when ticked, which is off by default because it is still entered as the item «Thuế GTGT» in Vật tư ngày. The server asks before saving when the number already exists, the invoice is dated up to the cutover, the month already has tax in TT, or the row would open the pair's first period (`invoice_confirm`; `lib/cong-no-vt/supplier-invoice-{actions,writer,rules,taxes}.ts`). An invoice without VAT in TT opens no reconciliation period. No migration; existing rows are not converted.
- The bank reconciliation's "Gán người nhận và mã đối tượng" area is now one table of the file's (object code × payee) pairs instead of two separate lists, built on the two existing mapping kinds and save actions (no migration; the matcher, `resolveParties`, the bank payment key and `mapping-service` are unchanged). The project cell assigns the code and the supplier cell assigns the payee, so a change on one row applies to every row with the same code or payee ("áp cho N dòng"); saved targets show as text. Rows filter by project (each project / "Theo diễn giải" / "Chưa có"), supplier (each / "Không phải NCC" / "Chưa gán" — payee without a supplier), text over code, payee and UNC descriptions, and "Chỉ dòng còn phải gán" (on by default), and sort by code class → project → supplier → amount or by the code, payee, UNC and amount headers (`lib/hop-tep-ai/bank-reconcile/mapping-pair-view.ts`, pairs from `pairsOf`). Filters and sort use the saved mapping or else the suggestion, never the cell being edited, so rows do not jump or vanish while picking. A full-width "Diễn giải" line under each pair shows its most frequent transfer description and expands to its UNCs (date, voucher, amount, full description); a link filters to every payee of the code and expands them, and the expanded row points to description rules when one code's descriptions name several projects. Unmapped payees get a supplier suggestion by name similarity (`name-similarity.ts`: accent-free tokens, common abbreviations such as TM / XD / VLXD expanded, legal phrases dropped as phrases, IDF weights over the live supplier catalogue, common trade and place phrases such as "thương mại", "xây dựng" or "Hải Phòng" down-weighted and never enough on their own; tiers Trùng tên / Khớp cao (same words and, where both names carry diacritics, the same marked spelling regardless of tone placement — "Hưng" against "Hùng" drops to Khớp vừa) / Khớp vừa, otherwise up to three quick picks; never "Không phải NCC"). Unmapped codes get a class (`object-code-classify.ts`): an abbreviation of the code's main payee name is "Mã của NCC" (prefilled "Không mang công trình"), an abbreviation of one live project's name is "Mã công trình" (prefilled with that project unless it has siblings sharing the code part before "-", which are offered as quick picks with a phase warning), anything else is "Chưa rõ"; project codes are never matched as substrings. Suggestions only prefill and are never ticked: two buttons tick the Trùng tên / Khớp cao suggestions and the supplier-level codes among the rows currently shown, "Bỏ chọn tất cả" clears every tick, and only "Lưu các gán đã chọn" saves (payees then codes, at most 100 per call as the server allows, stopping at the first failure with the counts saved so far). Suggestions never reach the matcher, `resolveParties` or the Excel export; the thresholds are a starting point to be tuned on real files outside the repository. User guide: `docs/user-guide/hop-tep-ai.md` §4f.
- The AI file box reconciles bank payments to suppliers with the material debt ledger, by project, without AI. "Nhận diện mẫu" recognises a "Sổ tiền gửi Ngân hàng" or "Sổ chi tiết TK" export of the accounting software (TCVN3 or Unicode) as a new document type `bank_ledger`, which only comes from the file signature: it is not in the AI classification enum, such files are never sent to the AI worker (even when columns are missing), and they cannot be confirmed as another type. "Mở bảng đối chiếu" reads the whole file, checks declared totals and balances, and stores only the TK 331 payment rows (≤ 2,000, ≤ 2 MB, kept out of the audit log) as the file's reading, handing it off as `bank_reconciliation`; "Đọc lại tệp" refreshes it after a reader upgrade and discarding the file clears it. The file's page then shows a live report rebuilt on every visit from the ERP's material payments and the Chi tiền Dự án page: missing payments grouped by project with near-amount hints, unclassified TK 331 rows, payments only on the cash page, rows after the ERP's latest payment, recorded payments with their match reason (flagged ones first), ERP payments the bank book lacks (combined bank book only) and out-of-scope totals. Projects are inferred from descriptions by owner-managed ordered rules (new tables `bank_description_rules`, `bank_description_rule_projects`, migration `20261207120000_hop_tep_ai_bank_reconciliation`, which also widens the `handoffKind` CHECK); a rule is saved only after a preview across every open bank file, checked again on save. Owner only; nothing is written to the debt ledger or the cash page.
- Missing slip prices can be filled from supplier quotes. The Vật tư ngày tab of a supplier × project pair has a "Điền giá theo báo giá" button (edit access, like editing a slip price by hand; `lib/vat-tu-ncc/delivery-quote-fill.ts`, actions in `delivery-actions.ts`): a preview lists the live slips with no unit price (optionally within a date range) that will get the quote price in effect on the slip date, the total, and the slips skipped with the reason (signed period or before the cutover, slip unit different from the catalogue unit, no quote for that date); applying sends back the previewed (slip, unit price) pairs, recomputes the list under the supplier lock and writes nothing — returning the fresh preview — when a slip or price differs; otherwise it copies the exact quote Decimal, sets the total to qty × price and sends each slip through the manual priced-update path (single-row audited update, auto-quote sync — no new quote since the price equals the quote in effect — and `syncDeliveryLedger`, which creates the unsigned monthly period and the `lay_hang` event). Existing prices are never overwritten; a second run fills nothing; the filled slips are listed after applying. The AI file box's delivery-slip review now prefills the unit price of a line with neither a price nor an amount (a line with an amount still needs a typed price) with the supplier's quote for the line's item and date, labelled "giá theo báo giá", editable, re-resolved when the item or date changes; the commit writes what the owner saw. User guides: `docs/user-guide/can-bo-vat-tu.md` §3.7, `docs/user-guide/hop-tep-ai.md` §4b.
- Supplier quotes are now purchase orders of a supplier × project pair, compared with what was actually delivered. Confirming a supplier quote in the AI file box now requires the ordering project (`inbox-confirm.ts`, confirm card hint); saving it also writes a `supplier_quote_documents` row for the pair (quote date = effective date, printed quote number, unique `inboxFileId`) and one `supplier_quote_lines` row per saved line (`lineIndex`, item, `priceQuoteId`, printed name and unit, printed quantity parsed with the review page's number style — unreadable → NULL) in the same transaction; the handoff also stores `projectId`, `documentId` and `lineIndexes`. Migration `20261203170000_supplier_quote_documents` is additive. `scripts/backfill-supplier-quote-documents.ts` (dry run by default, `--apply` to write, only `DATABASE_URL` needed) rebuilds documents for quotes saved earlier: it matches each handed-off quote to exactly one extraction line by the printed name in its note (150-character cut included), takes the date from the quotes' effective date, writes the document, lines and their audit rows in one transaction, and refuses the whole file on a missing project, a missing / deleted / foreign quote, a name matching zero or several lines, two quotes on one line, or mixed dates. The new supplier tab **Báo giá ↔ Thực nhập** (`/vat-tu-ncc/[NCC]/bao-gia-thuc-nhap?projectId=`, read access) lists each quote of the pair with quoted, delivered (same item, same unit by `unitKey`, on or after the quote date), remaining and over quantities and a status (Chưa nhập / Còn thiếu / Đủ / Nhập vượt / Không đọc được SL); deliveries in another unit or at another project are shown but not counted (a quote unit that differs from the catalogue unit is stated on the line), an item quoted twice is flagged without allocation, and a second table lists the pair's deliveries of items in no quote. Pairs with only a quote now count as active, so the project appears in the pair picker. "Đổi ngày báo giá" (edit access) moves a quote document and its linked price quotes to a new date in one supplier-locked transaction with single-row audited updates, after a preview of how many quote rows move and how many of the supplier's slips at any project would resolve to this quote versus to another quote (or none); other live quotes of the same supplier and item dated between the old and the new date (both included; auto-quotes from slips marked) must be ticked, and a list that changes under the lock returns the fresh preview instead of applying; slip prices are not rewritten. User guides: `docs/user-guide/can-bo-vat-tu.md` §3.6, `docs/user-guide/hop-tep-ai.md` §4e.
- The AI file box records supplier price quotes on the supplier's Báo giá page. Classification (prompt v3) has a new type `price_quote` for quotations from a material supplier (crew quotes stay "other"), also allowed for Excel workbooks that match no import template. Confirming a quote requires a catalogued supplier; the project is optional. The CLI worker (`opus`, prompt `hop-tep-ai-price-quote-v1`, up to 300 lines as printed strings, `lib/hop-tep-ai/extract/price-quote-*`) reads PDFs, photos and — only for this reader (`DetailReader.readsExcel`) — whole Excel workbooks sent as CSV after the zip check (10 sheets × 320 rows × 40 columns, 400 KB; a cut is stated in the prompt, recorded once in the `ai_read_request` audit and warned on the review page; the prompt tells the reader to stop at 300 lines and say so). The CSV is built from the sheet's real cells rather than the declared `<dimension>` range, and only a non-empty cell beyond the caps counts as a cut — a few-KB file declaring A1:XFD10000 previously made `sheet_to_json` run for tens of seconds. The review page (`[itemId]/price-quote-review.tsx`, pure `price-quote-draft.ts`) converts English-style numbers, asks whether printed prices include VAT (rate 0 / 5 / 8 / 10 %), and computes the stored price before VAT and after discount — printed price × (1 − %CK) ÷ (1 + VAT%), whole đồng, half up, in big-integer arithmetic — because daily slips hold pre-VAT prices and are auto-filled from quotes. Each line is ticked to record. Catalogue items with a similar name (`normVtName`) are offered as candidates: exactly one with the same unit (`unitKey`, shared with delivery slips) is pre-selected, other similar items leave the line unchosen for the owner, and only lines with no similar item default to "Tạo vật tư mới" with the printed name and unit (a header tick creates new items for every unchosen line). An existing item whose unit differs from the printed unit needs a "price converted" tick, checked again on the server; arithmetic and total mismatches only warn; a supplier deleted after confirmation shows a message instead of the form. Saving requires the vat-tu-ncc module to be released (and master-data released with an active admin owner when items are created) and runs in one `withInboxHandoff` transaction (`handoffKind = price_quotes`, migration `20261203120000_hop_tep_ai_price_quotes` widens the CHECK): supplier lock, active supplier and items, a recomputed same-day check (an active quote for the same supplier, item and effective date must be ticked, `quote:<id>`; a quote that appears under the lock rolls back and returns the fresh list), new items with codes `VTBG-0001`… computed in the transaction, then `supplier_price_quotes` rows through `priceQuoteSchema` with the note "Hộp tệp AI #id: <printed name> — giá in …, CK …%, …". Two lines creating the same item or pointing at the same item are rejected. User guide: `docs/user-guide/hop-tep-ai.md` §4e.
- The AI file box adds estimate lines to a project's Dự toán tab. After the owner confirms the project, the CLI worker (`opus`, PDF ≤ 10 pages or a scan) copies up to 300 lines as printed strings, grouped under their printed group, with split material / labour / machine price columns copied as separate lines tagged VL / NC / MTC, and flags longer tables as truncated (`lib/hop-tep-ai/extract/estimate-*`). A truncated estimate, a PDF over 10 pages, or a read that times out or hits the cost cap points to the team's DT-HĐ-TT workbook import instead (`DetailReader.tooLongMessage`). Classification no longer treats supplier or crew quotations as estimates (classify prompt v2). The review page (`[itemId]/estimate-review.tsx`, `estimate-draft.ts`) pre-selects a project category from the printed group, or from the cost kind when the project has exactly one category of that kind, proposes the printed code, shows the parsed quantity, warns on "1.500"-style quantities, blocks lines whose qty × price differs from the printed amount by more than the printed rounding until the numbers are fixed or the printed amount cleared, enforces the column limits, and lets the owner add or remove lines. When the project already has estimate rows the owner must tick that the lines are added, not replacing anything; every (category, code) pair repeated in the batch or already present must be ticked too, because Định mức, Dự toán điều chỉnh and Cân đối VT join actuals and change orders to estimate rows on that key. Saving requires the du-an module to be released, refuses truncated estimates, and runs the whole estimate in one `withInboxHandoff` transaction (`handoffKind = estimates`): each line through `estimateSchema` with the confirmed project, a per-project advisory lock, active project and categories that belong to it, both confirmations recomputed under the lock (a change rolls back and returns to the page for ticking), then `ProjectEstimate` rows built by the new shared `estimateCreateData` (`lib/du-an/estimate-create-data.ts`; `createEstimate` uses it with behaviour unchanged; totalVnd is always qty × price computed by the server). Lines carry "Hộp tệp AI #id". No project record is created automatically; "Lưu vào hồ sơ dự án" works after the save.
- The AI file box writes acceptance records into a project's Nghiệm thu tab. After the owner confirms the project, the CLI worker (`opus`, PDF ≤ 10 pages or a scan) copies the batch, date, inspector and up to 100 lines as printed strings (`lib/hop-tep-ai/extract/acceptance-*`). The review page (`[itemId]/acceptance-review.tsx`, `acceptance-draft.ts`) warns that the CĐT amount feeds the contract's CĐT figures. For a record confirmed with a crew (đội), the printed value is pre-filled as the internal amount and the CĐT amount must be typed. The page pre-selects a project category only when exactly one code or name matches, parses money strictly (2 decimals), maps the printed verdict to pass / fail / partial ("chưa đạt", "ko đạt" are fail), requires both amounts, and lets the owner add or remove lines. Saving requires the du-an module to be released and runs the whole record in one `withInboxHandoff` transaction (`handoffKind = acceptances`): each line through `acceptanceSchema` with the confirmed project (a real date), a per-project advisory lock, active project and categories that belong to it, a recomputed duplicate check (same project, normalised check item and CĐT amount in any category, from any source) against the owner's ticks, then `ProjectAcceptance` rows built by the new shared `acceptanceCreateData` (`lib/du-an/acceptance-create-data.ts`; `createAcceptance` uses it with behaviour unchanged, covered by a new regression test). Lines carry "Hộp tệp AI #id". No project record is created automatically; "Lưu vào hồ sơ dự án" now also works after an acceptance (record type `acceptance`) or estimate save and keeps the handoff kind. Any detail-read file can instead be kept as summary only ("Không ghi dòng — chỉ giữ tóm tắt") and then saved to project records.
- The AI file box writes delivery slips into a supplier's daily slip book. Confirming a delivery slip now requires a project and a catalogued supplier; the CLI worker (`opus`, PDFs ≤ 10 pages or photos) then copies the header and up to 100 lines as printed strings (`lib/hop-tep-ai/extract/`). The owner's review page (`[itemId]/delivery-review.tsx`) parses Vietnamese numbers with strict money cells, pre-selects a catalogue item only when exactly one name matches, shows the parsed quantity, and warns on qty × price and printed total mismatches, quantities that read 1000× apart ("1.500", "12,500") and dates in the future or over a year old. Unassigned lines block saving and the AI never creates items; a printed unit that differs from the catalogue unit (after treating spellings such as "m³"/"m3"/"khối" as one) blocks the line until the owner ticks that quantity and price were converted, because lines are saved in the catalogue unit and the price becomes an auto quote; a printed tax code that differs from the chosen supplier's must also be ticked. Saving requires the vat-tu-ncc module to be released and runs the whole slip in one `withInboxHandoff` transaction (`handoffKind = deliveries`): supplier lock, active project and supplier, `assertPeriodOpen` (no admin override), active items (unit taken from the catalogue), then a recomputed duplicate check against the owner's ticks — rows with the same supplier, project, date, item and quantity from any source, and other inbox items that saved the same slip number for the same supplier and project on any date — and only then each line through the new shared `createDeliveryLineInTx` (`lib/vat-tu-ncc/delivery-lines-tx.ts`, extracted from `createDelivery` with behaviour unchanged, so ledger sync and auto quotes match manual entry). Each line's note reads "Hộp tệp AI #id · phiếu <số>"; the receiver goes to "CB vật tư". Inbox actions now pass material-debt business errors (such as a signed period) through instead of hiding them as system errors.
- The AI file box hands contract scans to project contracts. After the owner confirms the project, the card ranks that project's contracts by the confirmed supplier or crew (then the printed party name), the contract number in the record name and the signing date (`lib/hop-tep-ai/contract-rank.ts`, no AI attempt), and offers the top 3, any other contract of the project, or a new record prefilled with the number, signing date and party (amounts are never taken from the AI). Choosing or creating runs inside `withInboxHandoff` (`handoffKind = contract_scan`, `contractSchema` + `contractFields(tx, …)`), so concurrent "create new" clicks create one record; the scan is then attached by the shared, retry-safe `attachInboxScan` (also used by "Lưu vào hồ sơ dự án"), and a failed attach leaves a "Gắn tệp lại" button that never creates a second record. PDF, JPG and PNG only.
- The AI file box now handles Excel workbooks. On the owner's "Nhận diện mẫu" (never at upload), an .xlsx file first passes a zip check that really inflates every entry with a hard cap at its declared size (≤ 50 MB unpacked, ≤ 500 entries, compression ratio ≤ 100, local headers must match the central directory with no hidden data, no ZIP64, must contain `xl/workbook.xml`) — so a file that lies about its sizes is stopped before SheetJS sees it. SheetJS then reads the first 61 rows per sheet once and compares them with signatures of the 7 single-file import templates (`lib/hop-tep-ai/excel-signature.ts`; every real workbook under `SOP/`, plus the real `.xls` / `.csv` samples converted to `.xlsx`, matches exactly its own template or none; the supplier-debt ledger is never proposed as the labour template, even without its "Nhập Liệu" sheet; labour headers are compared verbatim as the parser does). A match costs no AI attempt: the owner confirms the template — fixed-project templates show the file's "Công trình:" line and require an explicit tick, templates that create projects or entities say so — and the handoff re-checks the zip, then creates an `ImportRun` preview with the original bytes under the inbox row lock (330 s, longer than the preview's own transaction; concurrent confirmations create one run; a run left by a failed handoff is deleted unless an inbox row references it). Workbooks that match nothing can be sent to the AI as a bounded CSV summary (10 sheets × 60 rows × 30 columns, 200 KB) and can only become "other"; Excel files cannot be saved to project records (scans accept PDF/JPG/PNG only). Broken or suspicious files go to "Chưa rõ" with the reason. The two fixed-project adapters export their `PROJECT_CODE`, and `cong-no-nhan-cong` exports its header lists.
- Added the AI file box ("Hộp tệp AI", `/hop-tep-ai`, new module key `hop-tep-ai`, axis `open`, levels read/create, released as `development`). Staff with `create` upload PDF, JPG, PNG or XLSX files (≤ 20 MB, magic-byte checked, deduplicated per uploader; Excel is stored but never opened) with an optional project hint (only projects they can view) and a note; they only ever see their own files' name, time and status. The owner (`AI_OWNER_USER_ID`, `cli` mode only) sends up to 20 files at a time to the Claude Code CLI worker for classification (`sonnet`, PDFs cut to their first 5 pages), then confirms each file on a card: document type, project (always a question unless the uploader's hint equals the AI's choice and the uploader can view it), entity (derived from the project, warning when the paper differs), supplier (MST then name) or crew. Invoices hand off to the existing "Nhập từ PDF" flow and are queued for reading; other types keep a summary and can be saved to the project's records (a `ProjectContract` of type `other` with the file attached as its scan, retry-safe). Every handoff runs through one locked transaction (`withInboxHandoff`); concurrent confirmations hand off once. New table `ai_inbox_files` (migration `20261201120000_hop_tep_ai`, additive, CHECKs per status), P0 route `GET /api/hop-tep-ai/[itemId]/file` (owner or uploader only, audited), notification type `hop_tep_ai_upload` (one per upload batch). The shared spool steps moved to `lib/ai-spool/queue-job.ts` and `ingest-loop.ts`; `contractFields` moved to `lib/du-an/contract-fields.ts` (behaviour unchanged). User guide: `docs/user-guide/hop-tep-ai.md`.
- "Nhập từ PDF" can now read invoices through a Claude Code CLI worker on VIETPC that uses the owner's Team/Enterprise seat (no API key). New env `AI_READ_MODE=off|cli|api` (default `off`; empty or unknown values fall back to `off` and never stop the ERP from starting), `AI_OWNER_USER_ID` (the one active admin allowed to trigger AI reads; other users only upload) and `AI_SPOOL_DIR` (compose mounts `AI_SPOOL_HOST_DIR` at `/data/ai-spool`, outside the uploads folder and outside backups). In `cli` mode the owner's **Đọc** queues a job in the spool folder (`.tmp` → claim → rename, compensated on failure; PDFs over 10 pages refused before an attempt is counted, counted with the new dependency `pdf-lib@1.17.1`); the worker (`scripts/ai-worker/`: Task Scheduler every minute, no overlap, pinned `claude.exe` with fixed isolation flags, DPAPI-stored token, 30 s heartbeat) publishes results that the owner's page ingests every 5 seconds under an advisory lock with compare-and-set. Results are classified from structured CLI fields only, by one shared `cli-signals.json` (parity-tested between worker and app): logout or seat limit refunds the attempt and shows "AI tạm dừng" (pause 30 min, doubling, at most 5 h); document failures keep the attempt. A queued job is never called stuck or re-claimed (also in `api` mode); "Bỏ" withdraws it. Audit rows `extract` (with attempts before/after), `ai_refund`, `ai_result`. Uploads no longer need an API key and work in every mode. Runbook: `docs/operations/ai-worker.md`; `scripts/backup-erp-vietpc.ps1` copies uploads with robocopy `/XJ`.
- Added "Nhập từ PDF" to each project's Sổ hóa đơn (`/du-an/[id]/dt-hd-tt/hoa-don/nhap-pdf`): upload input-invoice PDFs (one invoice per file, ≤ 10 MB), let Claude (`claude-opus-5-5`) read each once (one request per read, at most 3 reads, refusal fallback on), review the draft in a new tab beside the PDF, and commit it to the ledger through the manual-entry write path with audit. The AI only transcribes; numbers are parsed by code and checks K1–K20 block on arithmetic, currency, identity, duplicates and a retyped grand total, or require value-bound confirmations. Duplicate protection is company-wide on a canonical key (seller MST, 6-char symbol, number without leading zeros), committed rows only. Undo right after commit soft-deletes the lines; discard keeps the file. Admins alone may save the invoice MST onto a supplier without one. New table `project_invoice_pdfs`, column `project_invoice_lines.sourcePdfId` (migration `20261201100000_du_an_hoa_don_pdf`, additive), route `GET /api/du-an/[id]/hoa-don-pdf/[pdfId]` (read, audited "view"), optional env `ANTHROPIC_API_KEY` (missing → upload disabled, ERP starts normally), dependencies `@anthropic-ai/sdk@1.9.0` and `server-only@0.0.1`. The Sổ hóa đơn grid gets a "Nguồn" column (`PDF #id`). `scripts/backup-erp-vietpc.ps1` gains `-UploadsDir` to copy the uploads folder (add/update only, verified) after the dump. User guide: Đối chiếu DT-HĐ-TT §4.3 "Nhập hóa đơn từ PDF"; ops: deploy.md "Input invoices from PDF".
- Project tabs Công Nợ NCC and Giao Dịch now read the material debt ledger directly for every project (`lib/du-an/project-ledger/`). Công Nợ NCC shows one row per supplier (all Chủ thể combined, lifetime) built from `queryDetailReport` and summed server-side with `sumReportRows`, so it equals `/cong-no-vt/chi-tiet` "Toàn bộ" filtered by the project; it adds suppliers that only have unposted daily slips, a pending-slip count (no amounts), and a `?ncc=` supplier-id filter. Giao Dịch gets a `?nguon=` switch between a read-only ledger grid (`so-cong-no`, opening balances in a separate band) and the unchanged Sổ dự án (`so-du-an`); the default is the ledger when the viewer can read its rows and it has rows. Nothing is written to `project_transactions` and the two sources are never summed. Access follows the Hợp đồng tab: project readers see per-supplier totals; ledger rows, opening-balance detail and row counts need `cong-no-vt` read. A ledger read error leaves Sổ dự án (create / edit / delete) working. Cân Đối VT, Định Mức and the Dashboard explain why they are empty for projects without estimates or project transactions. The old `lib/du-an/supplier-debt-service.ts` (which summed `project_transactions` by party name) is removed. For projects on the team book, Công Nợ NCC HĐ figures now come from the debt ledger instead of the invoice book. Tie-out: `npx tsx scripts/verify-project-ledger-tie-out.ts`. User guides: kế toán "Công nợ vật tư trong trang Dự án", Đối chiếu DT-HĐ-TT §4.3 and §9.
- Added supplier kind (`suppliers.kind`: `vat_tu` | `nhan_cong`, default `vat_tu`, CHECK `suppliers_kind_check`; migration `20261126090000_supplier_kind` only adds the column). Admins set it in the supplier form and the inline grid (audited). The kind is a label only: changing it moves no ledger row, and debt of a labour-kind supplier stays in the material ledger with its signed periods and cut-over lock. The four material-debt reports (`/cong-no-vt/tong-hop`, `tong-hop-cong-trinh`, `bao-cao-thang`, `chi-tiet`) and their three Excel exports take a `loai` filter (Tất cả / Vật tư / Nhân công); without it nothing changes, vat_tu + nhan_cong totals equal the unfiltered total (opening balances and soft-deleted suppliers included), and a kind with no supplier returns an empty table, never everything. Payment-round lines of category `nhan_cong` now behave like `vat_tu`: debt auto-fill reads the material ledger (it used to read the labour ledger with a supplier id, which is keyed by crew id), a project is required, the entity follows the project, and closing the round posts one `thanh_toan` to the material ledger (idempotent, period-locked). Supplier suggestions are filtered by kind in both directions (admin bypass unchanged) and now include suppliers that have only an opening balance at the pair. A round only becomes approved when every line that will post has a project. User guides: admin §4.2, kế toán §3.3 and §3.5–3.8.
- Added project contract catalog and detail screen (`/du-an/[id]/hop-dong/[contractId]`): economic contracts bind to a coded partner (supplier, contractor, or the project owner via `partyKind`/`supplierId`/`contractorId`) and carry two values (`valueVnd` = theo DT, new `valueTtVnd` = theo TT). The detail screen reads deliveries, invoices, payments, debt and the unfulfilled part of the contract from the source ledgers (material/labor debt ledgers, acceptances, 3-way cashflows, and the new CĐT invoice book `/du-an/[id]/hop-dong/hoa-don-cdt`), never re-entered. Ledger row lists need `cong-no-vt` / `cong-no-nc` read; project readers see totals only. Contract scans (`project_contract_attachments`, PDF/JPG/PNG ≤ 25 MB, soft delete, admin purge, audited download) are stored under `UPLOAD_DIR`. Migration `20261118120000_du_an_danh_muc_hop_dong` is additive; import rollback is blocked while a run's contract has a partner, a TT value or any scan. Server action body limit raised to `26mb` and `proxyClientMaxBodySize` to `27mb`, so a file of exactly 25 MiB plus multipart overhead is no longer rejected (also applies to task attachments). Tie-out: `npx tsx scripts/verify-contract-detail-tie-out.ts`. User guide: `docs/user-guide/hop-dong-du-an.md`.
- Added ledger date normalization: all `ledger_transactions` and import sources (`payment_service`, `excel_import`) now write business dates (ngày nghiệp vụ) at Asia/Bangkok midnight UTC; migration `20261006110000_normalize_ledger_dates_to_business_day` backfills existing rows. Query windows use exclusive upper bound (`date < to + 1 ngày`) to prevent boundary leakage.
- Added transaction classification constants and SQL fragments (`lib/ledger/transaction-classification.ts`): `lay_hang`/`thue_hd` (debt increase), `thanh_toan` (debt decrease), `dieu_chinh` (signed-period escape hatch). All queries use `typeInSql()`, `increaseSql()`, `decreaseSql()` fragments instead of hardcoded literals — adding a type requires one change.
- Added `thue_hd` (invoice tax, cột TT) transaction type: recorded via "Thanh toán" tab, requires invoice number, increases debt in the TT column (HĐ defaults to 0), shown as its own block "D. Thuế hoá đơn" in supplier reconciliation and locked inside signed periods. Manual edit/delete of auto-generated ledger rows (from payment rounds or daily slips) is now rejected server-side, and `patchMaterialTransaction` no longer accepts a client-controllable `authorized` flag.
- Added shared report-period selector component (`report-period-selector.tsx`) with 7 presets (Toàn bộ / Năm / Quý / Tháng / Tuần ISO / Kỳ chuẩn 27→26 / Tuỳ chọn) for `/cong-no-vt/bao-cao-thang`, `/cong-no-vt/chi-tiet`, `/cong-no-vt/tong-hop`; legacy `?year=&month=` URLs still resolve. Preset "Tuần ISO" respects weeks-in-year (53 weeks in certain years only); bounding rules prevent day-of-month misalignment.
- Added `/cong-no-vt/tong-hop` (Tổng hợp NCC × Chủ thể): matrix report grouping suppliers per entity with 6-column structure (LH TT / Trả TT / Nợ TT / LH HĐ / Trả HĐ / Nợ HĐ) + "TỔNG CÔNG TY" totals row. Excel export uses 2-level header merges (entity | column group). Read access: `cong-no-vt` module read permission.
- Improved supplier quotes (`/vat-tu-ncc/[supplierId]/bao-gia`): table shows previous price, difference and a Tăng/Giảm/Mới/Giữ nguyên badge, and rows can be edited. Creating a daily slip auto-fills the unit price from the quote effective on the slip date (`resolveQuote` in `lib/vat-tu-ncc/quote-resolver.ts`); editing a slip only shows a suggestion and never overwrites the saved price. No fallback to previous slip prices. The quote item list includes machine shifts (`type = "machine"`, e.g. "Ca (máy xúc)") alongside materials.
- Added "Thanh toán" tab (`/vat-tu-ncc/[supplierId]/thanh-toan`) for recording payments and invoice taxes; tab appears only when `cong-no-vt` module is released and user has read access. Server-side guard prevents unauthenticated writes.
- Added flexible period bounds (`lib/vat-tu-ncc/period-bounds.ts`): `validatePeriodBounds()` checks from ≤ to, no overlap with signed periods, from > opening-balance date, and **new period must start day-after latest marker (contiguous)** — enables close-over-idempotent and multi-supplier chaining without gaps. `suggestNextPeriod()` recommends from = day after the latest marker (or after the opening-balance date), or the earliest unposted slip when the supplier has no marker yet; to = the next 26th. Signing a period is rejected while any slip in it has no ledger event.
- Added supplier-scoped advisory locks (`lib/vat-tu-ncc/period-lock.ts`): `lockSuppliers(tx, [ids])` acquires `pg_advisory_xact_lock(hashtext('vat-tu-ncc:' || id))` per supplier in transaction, sorted ascending to prevent deadlock on multi-supplier writes. All paths (slip CRUD, ledger, opening-balance, period-close, sign/unsign, payment sync) hold lock before checking/writing.
- Added opening-balance lock: once a supplier has a signed period, its opening balance (`ledgerType="material"`) becomes read-only (no edit allowed). Carry-over from prior period is immutable once stitched.
- Added product-wide three-state table sorting (`default → ascending → descending → default`) across DataTable, DataGrid, raw HTML, grouped/tree, matrix, and nested report families. Sorting follows displayed semantic values, keeps server pagination global, preserves group/subtotal/footer and matrix-axis structure, and uses accessible keyboard/touch headers where the renderer supports native table semantics.
- Dự Toán / DT Điều Chỉnh tabs now render as 2-level grouped tables (HM → VL/NC/Máy/CPC) with section/HM subtotals and % share (shared pure helper parses `HM<n>-<section>` category codes; non-conforming codes degrade to one level); Dự Toán keeps CRUD dialogs plus quick inline edit for SL/Đơn giá; Phát Sinh gained a per-category totals tree (incl. "Chưa gán hạng mục" bucket and approved-only totals) above its grid.
- Cân Đối VT reconciliation aids: expandable estimate rows listing member transactions, a "tên khác DT" badge (token-based name-mismatch detection via shared `normVtName`, now extracted to `lib/text/`), and a "Gán vào DT…" action that bulk-reassigns an "ngoài DT" transaction cluster to a chosen estimate row with a note trace.
- Substitute-material groups (`ProjectMaterialGroup` + `ProjectEstimate.materialGroupId`, per-project): multi-select grouping UI in Định Mức, group-level norm flags (member flags muted), quantity comparison only when member units match — otherwise money-only; group labels surface in Cân Đối VT's "Thi công vs DT" mode. Views `vw_project_norm`/`vw_project_estimate_adjusted` untouched — rollups are TS post-processing.
- Added the "Dự toán — Tổng hợp VT" import adapter (`du-toan-tong-hop-vt`): reads the official BOQ workbook's "Tổng hợp VT" sheet (Khối lượng × Giá T.B — switched from Giá gốc on 2026-08-20 per user decision), updates MNTC-GD1 estimates in place by normalized name+unit matching (invoice links and overrides preserved), inserts file-only items, keeps system-only rows with a KEEP report, and reconciles per-block totals against the sheet's own "TỔNG" rows (±2%, amount-only "%" rows counted toward the gate but not imported). Idempotent — re-running the same file is safe. Applied to MNTC-GD1: dự toán total 8.373 tỷ theo Giá T.B (khớp bảng cân đối gốc), 333+26 rows updated/inserted / 3 kept.
- Rebuilt the "Cân Đối VT" project tab as a 3-mode screen (Lấy hóa đơn / Thi công vs DT / TT vs HĐ): collapsed category groups with progress bars, 4 summary StatCards, a "Top 10 cần đi lấy hóa đơn" worklist with jump-to-row, per-row bucket badges (chưa lấy/thiếu/đủ/vượt/ngoài DT, ε = max(1.000đ, 0,5%)), diacritic-insensitive search, bucket filters, and an .xlsx export (`/api/du-an/[id]/can-doi/export`, project-scope guard) whose totals match the screen. % denominators use dự toán + phát sinh đã duyệt.
- Added `ProjectTransaction.qtyHd` (invoice quantity, nullable — NULL reads as qty) with backfill for invoice-carrying rows; giao-dich form/grid gained an optional "SL HĐ" field; invoice amounts now compute as SL HĐ × ĐG HĐ; the cân-đối service aggregates quantities per stream (FILTER on amountHd/amountTt) instead of the conflated view quantity.
- Added a "Bảng cân đối vật tư" import adapter (`bang-can-doi-vat-tu`) that parses HM-block estimate/invoice workbooks into project estimates and invoice-valued transactions (`amountHd` filled, `amountTt = 0`), with a blocking ±0.5% subtotal reconciliation gate against the sheet's own "Cộng/Tổng" rows and rollback support; imported project "Mầm Non Trại Chuối GĐ1" (`MNTC-GD1`).
- Added the "Cân Đối VT" project tab comparing Dự toán ↔ Hóa đơn đã lấy ↔ Thực tế per item with category subtotals, invoice-only rows ("ngoài DT"), unit-mismatch badges, and a per-row manual override for the derived "Còn phải lấy HĐ" column (`ProjectEstimate.remainingInvoiceOverrideVnd`).
- Added the `chi_phi_chung` project transaction type (label "Chi phí chung") for amount-only overhead lines.
- Project dashboard now shows "Hóa đơn đã lấy" (ΣamountHd) beside "Thực tế (đã nhập)" (ΣamountTt); `getProjectDashboard` renamed `transactionTotal` → `transactionTotalTt` and added `transactionTotalHd`.
- Documented data-entry conventions in `docs/du-an/can-doi-vat-tu-convention.md` (Tt=0 semantics, same-row actual entry, re-import runbook, du-an ↔ vat-tu-ncc boundary).
- Added the canonical `read < comment < create < edit` record-permission hierarchy across project, debt, materials, payment and task workflows, including active-admin bypass, immutable payment department scope, transactional bulk approval/refresh, and server-derived create/edit/delete UI capabilities.
- Added global module release control backed by `ModuleAvailability`, with all 18 registered modules backfilled to `ready` and `dashboard` plus `admin.permissions` permanently protected from being moved to development.
- Added an admin release-status panel under `/admin/permissions/modules` and an accessible synthetic blurred shell for entitled users opening a module marked `development`; the shell never loads or renders business data.
- Added fail-closed release checks across page guards, project visibility, bespoke APIs and server actions. Entitlement is resolved before rollout so unauthorized users remain hidden/Forbidden while entitled users are redirected to the development screen.
- Added project-scoped authorization to all project pages and Server Actions, including record-to-project verification, project-bound mutations and runtime allowlists that prevent cross-project IDOR and admin patch field injection.
- Added database triggers that prevent core availability rows from being deleted, plus real integration fault injection proving availability changes roll back when audit persistence fails.
- Added atomic audit records for release-status changes in the same database transaction as each availability update.
- Added an admin-only account creation dialog on the Người dùng page with server-side role/department validation, 12-character initial passwords, username/email duplicate protection, inactive-admin denial, and exact-ID compensation when provisioning fails.
- Deployed private HTTPS hosting through Tailscale Serve, self-hosted GlitchTip error tracking, and Uptime Kuma availability monitoring with DPAPI-protected credentials and 30-day observability retention.
- Added strict CSP nonces, HSTS, browser isolation/security headers, versioned ZAP classifications, and repeatable active/passive DAST evidence with zero final warnings.
- Added validated GlitchTip backups and local monitoring runbooks covering ownership, secret access, retention, and alert severity.
- Applied all 45 migrations to the local production database, added reproducible DPAPI bootstrap-admin provisioning, verified authenticated dashboard access, and completed a disposable restore drill matching 60 tables, 4 views and the admin row.
- Removed hard-coded production seed passwords, corrected Better Auth admin provisioning, added a tested load-target production guard, and added a pinned Gitleaks scan with zero final findings.
- Added a Công nợ Nhân công import adapter that parses labor ledger transaction/opening-balance sheets and registers it in the import adapter list.
- Added controlled finance payable/receivable sync snapshots with admin override preservation, SL-DT receivable sync, payable exclusions, and clearer Excel export formatting.

### Fixed
- Page-level `sticky` elements now stick under the topbar (DT-TT jump bar, the import review "Lưu & tính lại" bars, and headers of tables that have no scroll box of their own). The app shell grew with its content, so the window scrolled while `<main>` (which declared `overflow-auto`) never did, yet still captured every sticky element inside it. The shell is now one screen tall and `<main>` is the page's scroll box (`components/layout/app-main.tsx`): page padding moved to an inner wrapper so bars sit flush under the topbar, `<main>` returns to the top when the pathname changes (not for `#anchor` links or same-page query changes), and print lets the shell grow to the full page. Wide content still scrolls sideways inside `<main>`, whose horizontal scrollbar is now at the bottom of the screen.
- Editing an acceptance on the project's Nghiệm thu tab (quick grid edit or the edit dialog) no longer erases its acceptance date, fix request or note; those fields have no input there and are now carried over.
- Fixed task attachment uploads in containers. The image runs as uid 1001 and could not create `/app/uploads`, so every upload failed with `EACCES`. Both compose files now mount `D:\docker-data\ngoquyyen-erp\uploads` at `/data/uploads` and set `UPLOAD_DIR`. Files over 10MB were also truncated, because `proxy.ts` matches every path and Next buffers proxied bodies up to `experimental.proxyClientMaxBodySize`; that limit is now `26mb`. A download whose file is missing from storage now returns 404 before streaming. Production steps: [task-attachment-storage.md](operations/task-attachment-storage.md).
- Fixed the shared `DateInput` dropping a typed `dd/mm/yyyy` date when the field lost focus without Enter: react-hook-form's `field.onBlur` replaced the commit handler, so clicking "Lưu" or tabbing away silently kept the previous value (often today). It affected 16 date fields (daily slips, reconciliation, project contracts, acceptance, schedule, change orders, project transactions, 3-way cash flow, project master data). Typed dates now commit on blur, then the caller's `onBlur` still runs.
- Prevented the shared Glide DataGrid selection callback from causing a React maximum-update-depth loop when callers recreate rows or columns; sorting and filtering now clear index-based selection before changing the visible row order.
- Added `http://localhost:3001` and `http://127.0.0.1:3001` to the ERP 3001 container's trusted origins so loopback logins no longer fail with "Invalid origin"; tailnet origins are unchanged and the port remains bound to loopback only.
- Active administrators now bypass the module development rollout gate across page/layout guards, actions and APIs, generic ACL checks, role-based write checks, and project visibility. Inactive administrators remain denied.
- Restored direct tailnet ERP access on `http://100.116.178.88:3001`, added `http://admin-pc:3001` as a trusted alternative, and retained the Tailscale HTTPS endpoint as a fallback without exposing the Docker port beyond loopback; protocol-aware CSP and transport headers keep HTTP assets usable while preserving HTTPS-only upgrade/HSTS protections.
- Prevented breadcrumbs from prefetching nonexistent grouping routes (`/admin`, `/thanh-toan`, `/van-hanh`), eliminating the post-deploy browser-console 404 while preserving accessible current-page semantics.
- Restored labor-specific Excel header mapping after the upstream merge so both `Đội Thi Công` transaction rows and legacy supplier headers remain importable; added fail-closed risk-manifest coverage for role administration, finance payable/receivable sync, and the SL-DT lot catalog.
- Synced Finance overview Phải thu/Phải trả totals from the consolidated tab source and added row/all-row delete handling for PR lines.
- Aggregated duplicate Công nợ Nhân công opening-balance rows during import so repeated entity/contractor/project tuples no longer drop source amounts.
- Reworked browser PDF printing with page size/orientation controls and print CSS that prevents wide tables from being cropped.
- Simplified payable/receivable view to always show latest synced data and shortened duplicated SL-DT lot labels.
- Changed payable sync exclusions to be selected at sync time instead of auto-applying persisted exclusion rules.
- Added SOP-pattern auto labeling for finance journal entries, with a manual button for selected or unlabeled rows in the transaction ledger.
- Added SL-DT per-report visibility controls and hierarchy sort orders; revenue-only import rows now enter the lot catalog while appearing only in revenue reports.
- Hid placeholder `?` SL-DT hierarchy labels, reordered grouped reports as major category → minor category → lot, and strengthened visual separation between hierarchy levels.
- Added SL-DT lot catalog management with effective-from periods, blocked deletion for lots with dependent data, and grouped XD/payment-plan views by major/minor category.
- Added report creation actions to the SL-DT Chỉ tiêu table so production and revenue month reports are opened from the current target-entry period.
- Replaced the project-only topbar search fallback with a global search page scoped by module access.
- Added user account activation status with admin deactivate/reactivate controls and inactive-user app access blocking.
- Updated ERP shell copy, removed the unused duty badge, made topbar search navigate to matching modules, and added explicit department edit/activate controls.
- Passed `TRUSTED_ORIGINS` into the Docker-managed ERP 3001 service so Tailscale/IP login origins are trusted by Better Auth.
- Added `scripts/ensure-erp-port-3001.ps1` to keep the local production server reachable on `127.0.0.1:3001`.
- Registered `NgoQuyen ERP 3001 Watchdog` Scheduled Task to check every minute and restart the ERP server when port 3001 is down.
- Added Docker-based ERP service for port 3001 with `restart: unless-stopped`, matching the boot behavior of existing Docker-managed services.
- Fixed `docker/Dockerfile` so Prisma schema/config are available before `npm ci` runs `postinstall`.
- Added `.dockerignore` to keep Docker build context small and exclude local dotenv/log/build artifacts.

### Notes
- Module release-status implementation is verified and deployed from merged SHA `04bdc97bb653`: unit `676/676`, integration `35/35`, E2E `16/16`, TypeScript, lint, Prisma, risk-manifest, production build, independent review and all GitHub checks pass with zero known findings. Production has 48/48 migrations, 18/18 module rows ready and successful smoke on IP HTTP, hostname HTTP and Tailscale HTTPS.
- `NgoQuyen ERP 3001 Watchdog` Scheduled Task is now disabled. Docker container `ngoquyen-erp-3001` is the active supervisor for port 3001.

### Planned
- Plan B: Task Swimlane — swimlane view for tasks with role-based column filtering
- Plan C: Performance MVP — performance dashboard with role/director-based access

---

## [2026-11-24] — Dự án xây dựng: giao diện mới cho Đối chiếu DT-HĐ-TT

Hướng dẫn: [doi-chieu-dt-hd-tt.md](user-guide/doi-chieu-dt-hd-tt.md), [ke-toan.md](user-guide/ke-toan.md) mục 7, [chi-huy-cong-truong.md](user-guide/chi-huy-cong-truong.md) mục 4.

### Added
- Trang **Tổng quan** là trang mở đầu của tab Đối chiếu DT-HĐ-TT, dành cho chỉ huy / lãnh đạo:
  - chín số chính đọc thẳng từ ô báo cáo, mỗi số ghi cơ sở VAT: Phần III dòng Gxd (sau thuế); HĐ-TT Σ E, Σ T, Σ U, Σ I, Σ V, Σ Y (gồm VAT);
  - hai số "thực tế" (Phần III và HĐ-TT Σ T) mang nhãn khác nhau vì cộng các dòng khác nhau; Σ U ghi rõ "bù trừ giữa các NCC" và mở HĐ-TT lọc các NCC có U > 0;
  - khối "Đầu mối vượt dự toán" (Phần II A, B có chênh âm), kèm số đầu mối chưa chốt thực tế;
  - "Việc cần làm": mỗi việc được đếm bằng đúng bộ lọc của màn sửa, và mở màn đó đã lọc sẵn;
  - dòng "Kiểm tổng: n/n khớp" gom dòng đối soát của ba báo cáo; lối tắt Mở / Xuất Excel.
- Màn hình riêng cho ba báo cáo; bản in và Excel giữ nguyên:
  - DT-HĐ mở ra một dòng tóm tắt mỗi đầu mối, mở theo đầu mối rồi theo nhóm, công tắc "Hiện dòng hóa đơn", chip Còn thiếu / Vượt / Chưa có HĐ / Thiếu hệ số, chọn một đầu mối, ô tìm không dấu. Phần B tách "Chưa gán" (link mở đúng khóa ở Ánh xạ) và "Ngoài DT".
  - HĐ-TT đủ 13 cột tiền trong bốn nhóm, tên cột dễ đọc, công thức trong tooltip. Đầu bảng, cột NCC và dòng tổng đứng yên khi cuộn; NCC xếp theo đầu mối; huy hiệu "H", "tạm = HĐ", "tách"; số E / G mở sổ Hóa đơn / Chi thực tế của NCC. Chip Còn phải lấy HĐ / Còn phải lấy về / Có việc cần làm.
  - DT-TT có thanh nhảy Phần I · II · III, nhóm Phần I thu gọn được, và link từ "chưa chốt", thực tế nhập chưa gắn đầu mối, dự toán chưa có loại tới đúng màn sửa.
- Người có quyền sửa nhập H / S / X / Z ngay trên HĐ-TT (nút "Nhập H / S / X / Z"): Enter lưu rồi xuống dòng, Tab sang ô kế, Esc bỏ nháp. Lưu lỗi thì giữ nguyên chữ đã gõ và báo ngay dưới ô. Người chỉ có quyền đọc không thấy ô nhập.
- Quy tắc S trên HĐ-TT: S chỉ nhập được ở NCC thứ hai trở đi của đầu mối nhiều NCC đã chốt thực tế; chỗ khác ô S bị khóa, rê chuột thấy lý do. Khi Σ T lệch vì một S đang lưu ngoài quy tắc, dòng kiểm ghi "do S ở dòng …" kèm link sang trang Đầu mối để sửa.
- Bộ lọc của ba sổ, trang Đầu mối, Ánh xạ, Dự toán ("chưa có loại VL / NC / MTC") và ba báo cáo được ghi lên đường dẫn: giữ nguyên khi tải lại, bấm Back, sau "Thêm dòng", và gửi link cho người khác được. Đổi bộ lọc trên lưới thì bỏ chọn các dòng đang chọn.
- Ô chọn có tìm, gõ không dấu được, cho NCC, Đầu mối, Mã nhóm và Dòng DT. Enter khi danh sách đang mở chỉ chọn mục, không gửi form.
- Form thêm dòng của ba sổ còn hai hàng và thu gọn được (nhớ theo từng sổ trên trình duyệt); lưới cao theo cửa sổ; sau "Thêm dòng" con trỏ về ô đầu của dòng hàng.
- Ánh xạ: mở một khóa thì hiện tối đa 20 dòng nguồn (số HĐ mở sổ Hóa đơn lọc đúng NCC và số HĐ); nút "Lưu và sang dòng kế" (Ctrl+Enter) lưu Xác nhận rồi mở khóa kế tiếp trong danh sách đang lọc; thêm bộ lọc trạng thái "Chưa có hệ số".
- Số tên "chưa gán" hiện cạnh mục Ánh xạ trên thanh mục.

### Changed
- Thanh tab của công trình: 14 tab gom thành 7 nhóm trên hai hàng, có nhóm / tab đang mở, không cuộn ngang. Đường dẫn các tab không đổi. Công trình dùng sổ có ghi chú "Hóa đơn ở các tab này lấy từ sổ Hóa đơn" ở nhóm Vật tư & công nợ.
- Thanh mục của Đối chiếu DT-HĐ-TT chia bốn cụm: Tổng quan · Báo cáo · Nhập sổ · Thiết lập. Mở tab này vào Tổng quan thay vì DT-HĐ.
- Dashboard của công trình dùng sổ: thẻ "Thực tế" thành "Thực tế (sổ DT-HĐ-TT)".
  - Số là thực tế Phần III dòng Gxd, bằng đúng số trên Tổng quan; dòng phụ ghi Gxd và chênh DT − TT; bấm thẻ mở Tổng quan.
  - Viền đỏ khi chênh âm; vàng khi thực tế chưa đủ (chưa có đầu mối, còn thực tế nhập chưa gắn đầu mối, hoặc có đầu mối chưa chốt); xanh trong các trường hợp còn lại.
  - Công trình không dùng sổ, hoặc khi không đọc được sổ, giữ thẻ "Thực tế (đã nhập)" như cũ. Các thẻ khác không đổi.
- Bảng NCC ở trang Đầu mối đọc H / S / X kiểu tiền Việt Nam như HĐ-TT: "1.500" là 1 500 (trước đây là 1,5), "1.500.000" được nhận.
- "Chưa gán" được đếm theo một định nghĩa ở mọi nơi (số trên mục Ánh xạ, Tổng quan, Ánh xạ, Phần B của DT-HĐ): tên gán vào một Dòng DT không còn trong dự toán, không có Mã nhóm, cũng là chưa gán.

### Fixed
- Dashboard của công trình dùng sổ không còn hiện "Thực tế" 0 đ màu xanh.
- Link "n dòng chưa gán — mở Ánh xạ" ở sổ Hóa đơn và Thực tế nhập mở đúng tab của sổ đó.

### Notes
- Không đổi: công thức và số của ba báo cáo, bản in A4 và file Excel (luôn là báo cáo đầy đủ, không theo bộ lọc trên màn hình), quyền, đường dẫn và cơ sở dữ liệu.
- Lưu H / S / X / Z dùng thao tác lưu sẵn có. Quy tắc S chỉ chặn trên màn HĐ-TT, nên số S cũ (vd. từ lần import) vẫn sửa được ở trang Đầu mối.
- Cột "Ánh xạ" của sổ vẫn chỉ ghi "chưa gán" cho dòng chưa có ánh xạ. Tên gán vào Dòng DT đã bị xóa hiện là chưa gán ở Ánh xạ và Tổng quan, nhưng không ở sổ.

---

## [2026-11-06] — Công nợ vật tư theo công trình (chờ chạy thử và go-live)

Kế hoạch: `plans/261105-0848-cong-no-vat-tu-theo-cong-trinh/`. Go-live theo `reports/go-live-runbook.md` của kế hoạch; chưa deploy.

### Added
- Phạm vi đối chiếu **NCC × công trình**: biên kỳ, chốt, ký, gỡ ký, khoá kỳ, snapshot, khoá số dư ban đầu và đồng bộ đợt thanh toán đều theo cặp. Ký A×X không khoá A×Y.
- Guard mốc chuyển đổi toàn cục (`lib/vat-tu-ncc/pair-scope.ts`): sau khi có run `vat-tu-chuyen-doi` được ghi, mọi ghi vật tư có ngày ≤ mốc bị chặn ở mọi cặp, kể cả `dieu_chinh`. Run đã ghi mà thiếu mốc thì chặn hết (fail closed).
- Marker "Kỳ chuyển đổi (khóa)": kỳ gắn `importRunId`, ký ngay khi import, không gỡ ký / sửa / xoá được qua UI.
- Đường vào theo công trình: `/vat-tu-ncc/cong-trinh` và `/vat-tu-ncc/cong-trinh/[projectId]`. Liên kết sang trang NCC `?projectId=`; các tab giữ công trình; tab theo cặp thiếu tham số thì hiện bộ chọn công trình. Cột nợ chỉ hiện với quyền đọc `cong-no-vt`.
- `/cong-no-vt/tong-hop-cong-trinh`: pivot NCC → công trình / Công trình → NCC, lọc Chủ thể. Có chế độ kỳ (Đầu kỳ / PS tăng / PS giảm / Cuối kỳ) và chế độ lũy kế (Số dư chuyển sang / LH lũy kế / Đã trả lũy kế / Còn nợ). Xuất Excel `cong-no-cong-trinh` cho quyền đọc `cong-no-vt`.
- Cột "Chủ thể" sửa nhanh ở Dữ liệu nền tảng > Dự Án.
- Import có review (`/admin/import`): tải cả thư mục (.xlsx/.csv, ≤ 200 file, ≤ 20 MB), lưu nguồn ở `import_runs.sourceFile`, review của adapter chạy thử rồi rollback, `reviewVersion`, xác nhận `ack`. Ghi đúng phiên bản đã xem trong một transaction. Hoàn tác giữ run ở trạng thái `rolled_back`.
- Parser chuyển đổi Excel thuần (`lib/import/adapters/vat-tu-chuyen-doi/`): file tổng, CSV "Tổng công nợ", 23 file theo dõi, ngày bẩn và khử trùng phiếu. Adapter ghi / đối soát (phase 7) đang triển khai.
- Script go-live `scripts/vat-tu-cutover-inventory.sql` (kiểm kê chỉ đọc, sinh danh sách đề xuất) và `scripts/vat-tu-cutover-cleanup.sql`. Script dọn chạy trong một transaction: điều kiện độc lập, kiểm mồ côi, `DELETE … RETURNING` ra CSV, ghi `audit_logs`, mặc định ROLLBACK.

### Changed
- Migration `20261106090000_vat_tu_pair_scope_and_import_review` (chỉ sửa tiến):
  - `supplier_reconciliations.projectId` NOT NULL, unique theo `(supplierId, projectId, periodFrom, periodTo)`;
  - 3 CHECK bắt buộc công trình ở sổ vật tư, số dư vật tư và phiếu ngày, kiểm ngay cả dòng xoá mềm;
  - 4 cột review ở `import_runs`;
  - migration dừng nếu còn kỳ đối chiếu cũ.
- Chủ thể của mọi ghi vật tư suy từ `Project.entityId`. Không đổi được Chủ thể của công trình đã có dữ liệu vật tư.
- Dòng đợt thanh toán `vat_tu` bắt buộc công trình. Duyệt / làm mới / đóng đợt từ chối dòng cũ thiếu công trình; từ chối dòng vẫn được.
- Nhập liệu và Số dư ban đầu của Công nợ vật tư bắt buộc chọn công trình cho dòng mới.
- Tab Công nợ của Dự án giữ nguồn `project_transactions`, thêm liên kết sang trang công trình.

### Removed
- Adapter import `cong-no-vat-tu`, `gach-nam-huong`, `quang-minh`: ghi sổ / phiếu vật tư không có công trình và không chống trùng. Run cũ vẫn hoàn tác được.

### Fixed
- Lưới phiếu ngày hiện đúng thông điệp khoá kỳ / mốc chuyển đổi ở production. Server action trả `{ ok, message }` thay vì ném lỗi, vì production ẩn thông điệp lỗi ném ra.
- `listDeliveries` lọc đồng thời `dateFrom` và `dateTo` không còn ghi đè nhau.

### Notes
- Unit test, `tsc` và lint xanh theo báo cáo từng phase. Integration và e2e của các phase 1–6 chưa chạy (Docker tắt lúc làm); phải xanh trước go-live (runbook bước 1).

---

## [2026-05-21] — State Obligations Tracking (Nghĩa vụ với Nhà nước)

### Added

**New Module: State Obligations**
- Dedicated ledger for tracking Vietnamese tax and social insurance obligations
- 8 seeded standard obligation types: GTGT, TNDN, TNCN, Môn bài, BHXH, BHYT, BHTN, KPCĐ
- Full CRUD lifecycle: catalog (danh-muc), ledger (so-theo-doi), period reporting (bao-cao)

**Schema Models**
- `StateObligationType` — Obligation catalog (name, code, category, opening balance, soft-delete)
- `StateObligationTxn` — Obligation transaction ledger (type FK, date, kind phai_tra|da_nop, amount, cash account, journal entry FK)
- Migration: `prisma/migrations/20260521000000_state_obligations`

**Service Layer (lib/tai-chinh/)**
- `state-obligation-service.ts` — Server actions (CRUD with JournalEntry sync)
- `state-obligation-internal.ts` — JournalEntry sync helpers; internal transaction logic
- `state-obligation-report.ts` — Period aggregation (opening + phát sinh + đã nộp + cuối kỳ per type)

**UI Layer (app/(app)/tai-chinh/nghia-vu-nha-nuoc/)**
- `/danh-muc` — Obligation type catalog (edit opening balances, soft-delete, sort)
- `/so-theo-doi` — Ledger grid (create/edit/delete transactions per type and kind)
- `/bao-cao` — Period report (read-only aggregates with year/month filter)
- Integrated nav into Tài chính dashboard with link to report page

**JournalEntry Integration**
- `da_nop` (paid) transactions auto-create derived "chi" JournalEntry (refModule="state_obligation")
- JournalEntry entries are read-only in Nhật ký giao dịch; edits must go through StateObligationTxn UI
- `phai_tra` (accrual) transactions are ledger-only; no JournalEntry created

**Testing**
- 14 unit tests: CRUD operation coverage, JournalEntry sync, period aggregation
- Mocked Prisma fixtures; covers all path branches
- All tests PASS

**Seed Script**
- `prisma/seed-state-obligations.ts` — Idempotent seeder for 8 standard obligations
- Preserves user-entered opening balances on re-run (only updates code, category, sortOrder)
- npm script: `db:seed:obligations`

**ACL**
- Module key: `tai-chinh` (admin-only)
- All sub-pages inherit parent layout guard
- No granular submodule keys

### Technical Details

**JournalEntry Sync Decision:**
- StateObligationTxn is single source of truth (SSOT)
- Read-only JournalEntry entries derived from da_nop txns prevent double-entry confusion
- Cascade delete on StateObligationTxn → JournalEntry ensures consistency
- Journal-service rejects edits to refModule="state_obligation" entries (access check + user message)

**Period Report Formula:**
```
opening_balance (from StateObligationType.openingBalance as-of openingDate)
+ sum(txn.amount where txn.kind="phai_tra" AND txn.date <= period_end) [period accrual increase]
- sum(txn.amount where txn.kind="da_nop" AND txn.date <= period_end) [period payment decrease]
= closing_balance
```

### Build Status

- `next build` — PASS
- `tsc --noEmit` — PASS (clean)
- `npm run test` — All state-obligation tests PASS (included in 339 unit test count)
- `npm run test:integration` — All integration tests PASS
- No type errors; fully TypeScript-compatible

---

## [2026-05-17] — Công Nợ Lũy Kế: Cumulative Report Refactor

### Changed

**Công nợ (Debt) Reporting**
- "Công nợ chi tiết" detail report restructured into pure cumulative "Công nợ lũy kế"
  - 8 columns: Đầu kỳ / Phát sinh / Đã trả / Cuối kỳ (each for TT thực tế and HĐ hóa đơn)
  - Grouping: Chủ thể × NCC × Công trình with subtotals
  - `dieu_chinh` transactions now included (positive → phát sinh, negative → đã trả)
  - year/month filter acts as cutoff point ("tính đến hết tháng X"), not in-month window
  - Accessed via parent page tab, not standalone sidebar item

**ACL Module Registry (lib/acl/modules.ts)**
- REMOVED: `cong-no-vt.chi-tiet` and `cong-no-nc.chi-tiet` submodule keys
- Parent modules `cong-no-vt` and `cong-no-nc` remain; detail report functionality folded into parent ACL scope

**Navigation (components/layout/app-sidebar.tsx)**
- REMOVED: 2 sidebar items for detail reports (Công nợ VT Chi tiết, Công nợ NC Chi tiết)
- Detail report now accessible via tab in parent Công nợ VT/NC pages

**Service Layer**
- `lib/cong-no-vt/balance-report-service.ts` rewritten as cumulative report (FULL OUTER JOIN + aggregation)
- `lib/cong-no-nc/balance-report-service.ts` delegates to VT service
- `ViewMode` type removed; single report format

---

## [2026-05-16] — Comprehensive Automated Test Suite

### Added

**Test Infrastructure (Vitest + Playwright)**
- `vitest.config.mts` — Multi-project config with `unit`, `integration` (forks + serial), `load` (on-demand)
- `playwright.config.ts` — E2E config, testDir `e2e/`, port 3333, base URL http://localhost:3333
- `test/helpers/test-db.ts` — Test database lifecycle: `truncateAll()` with `*_test` DB guard
- `test/helpers/` — Shared fixtures, mocks (prisma, session), utilities

**Unit & Integration Tests (339 total)**
- ~30 named `lib/` services covered: payment-service, acl resolver, import engine, balance-service, dept-access, etc.
- Hot spots: Payment round creation + approval, ACL 2-axis effective checks, import dry-run + apply cycles, ledger transaction aggregation
- All 339 tests PASS; coverage 30.93% (1303/4212 lines of lib/)

**E2E Tests (Playwright, 6 specs)**
- `e2e/login.spec.ts` — Authentication workflow
- `e2e/import-export.spec.ts` — Bulk import + export cycle with CSV validation
- `e2e/kanban-task.spec.ts` — Task swimlane interactions (drag-drop, filter)
- `e2e/payment-round.spec.ts` — Payment round creation, approval, entity cascade
- `e2e/sl-dt-cell-edit.spec.ts` — Inline cell editing on báo cáo SL/DT
- `e2e/global-setup.ts` — DB seeding + test fixtures

**Security Tests (4 E2E + 1 integration)**
- `e2e/security/authz-matrix.spec.ts` — Syntactic 2-axis ACL checks per role (admin, leader, viewer)
- `e2e/security/auth-bypass.spec.ts` — Unauthenticated route access attempts
- `e2e/security/idor.spec.ts` — Cross-user resource access validation
- `e2e/security/notifications-stream.spec.ts` — SSE real-time stream user isolation
- `test/security/acl-enforcement.test.ts` — 50+ programmatic ACL enforcement checks
- Manual checklist: `plans/260516-comprehensive-test-suite/SECURITY-MANUAL-REVIEW.md` (config audit, crypto review)

**Performance Tests**
- `test/performance/query-count.helper.ts` — pg.Pool wrapper counting real queries through extended Prisma client
- `test/performance/n-plus-one.test.ts` — N+1 detector for critical paths (dashboard, ledgerSummary, aggregateMonth, taskBoard)
- Results: **No N+1 found**; query counts constant w.r.t. row volume
- `test/performance/seed-perf-data.ts` — Seed script for perf test data
- `test/performance/load/` — Autocannon-based load tests (on-demand; manual via `npm run test:load`)
- `test/performance/load/baseline.json` — p95 thresholds (requires live-server calibration)

**GitHub Actions CI (`.github/workflows/test.yml`)**
- 3 jobs: `unit` (blocking), `e2e` (blocking), `perf` (informational)
- Postgres 16 service containers for all jobs
- Coverage reporting (informational; 60% threshold not yet met per plan)
- Playwright browser caching by resolved version
- Test artifacts: coverage HTML, E2E reports, failure videos

**npm Scripts**
- `npm run test` — Unit tests (Vitest unit project, ~3s)
- `npm run test:watch` — Unit tests in watch mode
- `npm run test:coverage` — Unit + coverage report
- `npm run test:integration` — Integration + security + perf tests (~30s)
- `npm run test:perf` — Alias for integration perf tests
- `npm run test:load` — On-demand load suite (manual; requires live server)
- `npm run test:e2e` — Playwright E2E tests (requires `next dev` on :3333)

### Changed

**Test Database Environment**
- New `.env.test` specifies `DATABASE_URL=postgresql://test:test@localhost:5432/ngoquyyen_erp_test`
- Test DB name ends in `_test`; all cleanup guards require this pattern

**CI Configuration**
- Coverage is informational only (continues on error); blocking gates are `npm run test` + `npm run test:integration` + `npm run test:e2e`
- Load tests deferred from PR pipeline to on-demand/nightly runs (slow; require live server)

### Fixed

- **N+1 Query Safety:** Query counter harness verifies no N+1 in dashboard, ledger, aggregation, task board
- **Security Regression Prevention:** Authorization matrix + IDOR + auth bypass specs prevent ACL regressions

### Technical Details

**Coverage Shortfall (Known):**
- Achieved 30.93% of lib/ (1303/4212 lines); 60% project threshold deferred
- Gap (~1224 lines) dominated by out-of-scope services: `lib/tai-chinh/*` (9 services, ~1300 lines), `lib/export/report-service.ts` (423), `lib/storage/*`, `lib/vat-tu-ncc/*`, `lib/utils/*`, task/comment/attachment services
- Per plan.md Phase 3 step 13, scope was NOT expanded; follow-up plan required to reach 60%

**Load Baseline (On-Demand):**
- `baseline.json` p95 thresholds are conservative initial guesses
- Requires live-server run (`RUN_LOAD=1` + running app on :3333) to calibrate actual numbers

**CI Verification (Pending):**
- `.github/workflows/test.yml` authored and validated; pushing to remote requires explicit user authorization for PR verification

### Dependencies

- Vitest 4.1.5, Playwright 1.x
- PostgreSQL 16 (for service container)
- pg 8.20 with extended Prisma client for query counting

### Build Status

- `next build` — PASS
- `tsc --noEmit` — PASS (clean)
- `npm run test` — 339 tests PASS
- `npm run test:integration` — All integration + security + perf tests PASS
- `npm run test:e2e` — 6 E2E + 4 security specs PASS
- CI jobs ready for authorization + PR verification

---

## [2026-05-15] — Payment Round Refactor: EntityId FK + Cascade UI + 4-Category Pivot

### Added

**Schema Changes**
- `PaymentRoundItem.entityId: Int FK` — References Entity (chu thể) instead of enum projectScope
- Foreign key constraint ensures entity validity; indexes on (roundId, entityId) for query performance

**API Cascade Endpoints**
- `GET /api/thanh-toan/cascade-suppliers` — Query: ledgerType + entityId + optional projectId → returns distinct suppliers from ledger_transactions
  - Handles all ledger types (material, labor); labor short-circuits to `[]` (uses Contractor, not Supplier)
  - Falls back to all active suppliers when ledgerType=all
- Modified `GET /api/cong-no/cascade-projects` — ACL accepts cong-no-vt, cong-no-nc, **thanh-toan.ke-hoach** (submodule keys deprecated as of 2026-05-17)
  - Filters projects by entityIds (optional, multi-select) + ledgerType

**Cascade UI**
- Form flow: Select Entity (chu thể) → Projects (filtered by ledgerType + entity) → Suppliers (filtered by ledgerType + entity + project)
- Payment summary now pivots on 4 categories × N entities (was 4 × 2 projectScope enum)

### Changed

**Service Layer**
- `lib/payment/payment-service.ts` — `autoFillBalances()` now requires entityId parameter
  - Threads entityId to balance-service calls: `getOutstandingDebt()` and `getCumulativePaid()`
  - Prevents cross-entity balance bleed (latent bug fix)
- Category mapping unchanged: vat_tu/nhan_cong have ledger backing; dich_vu/khac default to 0

**Data Model**
- `PaymentRoundItem` columns stable; only backing FK changed (projectScope enum → entityId Int)
- Existing payment rounds unaffected; data migration handles old records

### Fixed

- **Cross-Entity Bleed:** autoFillBalances now explicitly filters by entityId when querying ledger tables
- **ACL Granularity:** cascade-projects endpoint now respects payment module access independently from debt modules

### Migration

- No breaking schema change to client-facing APIs
- Existing payment rounds with project-scoped logic continue to work
- New cascade endpoints support entity-filtered supplier selection

---

## [2026-05-10] — Plan A: Vận hành Module + ACL Refactor

### Added

**Core ACL System**
- New `lib/acl/` module with granular access control:
  - `modules.ts` — Module key registry and per-module config (level sets, axis types)
  - `effective.ts` — 2-axis access resolver (`canAccess`, `getViewableProjectIds`)
  - `guards.ts` — Route guard function `requireModuleAccess` for segment protection
  - `module-access.ts` — Module-level (Trục 1) axis logic
  - `project-access.ts` — Project-level (Trục 2) axis logic for `du-an` module
  - `role-defaults.ts` — AppRole fallback defaults when explicit permission row missing
  - `module-labels.ts` — Display labels for modules and levels
  - `_user.ts` — User context extraction utilities

**Data Models**
- `ModulePermission(userId, moduleKey, level)` — Per-user per-module access grants with Postgres CHECK constraint
- `ProjectPermission(userId, projectId, level)` — Per-user per-project explicit overrides for `du-an` axis
- `ProjectGrantAll(userId, level)` — Super-grant for user across all projects; overridable by ProjectPermission rows (D3)

**Vận hành Module (Operations)**
- New route hierarchy under `/van-hanh`:
  - `/van-hanh/cong-viec` — Task management (moved from `/cong-viec`)
  - `/van-hanh/phieu-phoi-hop` — Coordination forms (moved from `/phieu-phoi-hop`)
  - `/van-hanh/hieu-suat` — Performance dashboard (placeholder; real impl in Plan C)
- Sidebar refactored as server component with ACL filtering per nav item
- 19 new layout.tsx guards protecting module routes across `(app)` segment hierarchy

**Admin Interface**
- `/admin/permissions/modules` — Excel-like matrix editor for granting/revoking module access per user
  - Bulk-editable grid with per-module level dropdowns
  - Batched transaction support for atomic updates
- `/admin/permissions/projects` — Dual-panel interface for `du-an` module permissions:
  - Per-project explicit grants (ProjectPermission)
  - Super-grant (ProjectGrantAll) with override visual indicators

**Testing & Validation**
- 40/40 vitest cases for ACL effective resolver
- 32/32 golden ACL fixture tests (3 roles × 3 axes × level boundaries)
- Route guard audit: all 28 segments verified protected
- Postgres CHECK constraints on module/project permission levels

### Changed

**Route Migration**
- `/cong-viec` → `/van-hanh/cong-viec` (307 redirect during cutover)
- `/phieu-phoi-hop` → `/van-hanh/phieu-phoi-hop` (307 redirect during cutover)
- Redirects will be upgraded to 308 (permanent) after stabilization

**Sidebar Structure**
- "Cộng tác" renamed to "Vận hành" with 3 sub-items under new group
- Navigation items filtered server-side per `canAccess` checks
- No client-side ACL filtering; all visibility server-determined

**Prisma Schema**
- Added 3 new models: `ModulePermission`, `ProjectPermission`, `ProjectGrantAll`
- Migration includes Postgres CHECK constraints for level validation
- Composite PK constraints on `(userId, moduleKey)` and `(userId, projectId)` with shadow DB handling workaround

### Fixed

- **Code Review:** 7 issues resolved (1 critical, 4 high, 2 medium):
  - Critical: Composite PK audit bypass → explicit `bypassAudit + writeAuditLog` pattern per D2
  - High: Missing default fallback cases (added AppRole fallback path in all axes)
  - High: Role-axis scope guard weaknesses (strengthened type-level scope validation)
  - High: ProjectGrantAll override semantics (clarified D3 resolver with explicit priority)
  - High: Type narrowing gaps in `canAccess` options (discriminated union with exhaustiveness check)
  - Medium: Sidebar query count → added per-request `cache()` layer (target ≤3 queries)
  - Medium: Golden fixture coverage (expanded from 15 → 32 test cases)

### Deprecated

- Direct role checks for module visibility (use `requireModuleAccess` instead)
- Client-side permission filtering in components (all visibility server-determined)

### Removed

- `"none"` level from ACCESS_LEVELS enum (revoke = delete row, not level="none")

### Security

- Admin role (`user.role === "admin"`) short-circuits all ACL checks (D1), preventing admin lockout
- Postgres CHECK constraints enforce valid level values at DB layer
- Audit logging via explicit `writeAuditLog` (Prisma middleware doesn't cover composite-key tables per decision D2)
- Route guards (`requireModuleAccess`) mandatory on all module entry points
- Per-request `cache()` in loaders prevents permission check leakage across requests

### Technical Details

**Key Decisions:**
- **D1 — Admin Short-Circuit:** Users with `role = "admin"` bypass all module checks automatically
- **D2 — Revoke = Delete:** No `level = "none"` rows; revoke = delete with explicit audit log
- **D3 — Explicit Override:** `ProjectPermission` rows override `ProjectGrantAll` even when level is lower
- **D4 — Per-Module Level Set:** Module-specific valid level dropdown options (admin-only → `{admin}`; project-based → `{read, comment, edit}`)
- **D5 — Bulk = Matrix:** Admin UI uses Excel-like matrix for bulk updates, not "apply same level to selection"
- **D6 — Scale Assumption:** ≤20 users assumed over 1–2 years; no pagination/virtualization

**Schema Migration Workaround:**
- Prisma migration for composite PK `(userId, moduleKey)` hit internal shadow DB ordering bug
- Resolved via `prisma migrate resolve --rolled-back` + manual SQL reapply (per Prisma docs)
- Affects Phase 1 schema add + Phase 5 notification backfill migration

**Audit Middleware Limitation:**
- Prisma `$extends` client covers existing tables but NOT composite-key tables
- Decision: Manual `bypassAudit + writeAuditLog` calls in permission action handlers

### Dependencies Unblocked

- **Plan B (Task Swimlane):** Now unblocked; ready for parallel execution
  - Depends on `canAccess("van-hanh.cong-viec", task)` resolver + new route structure
  - No code conflicts; ACL helpers are foundational + non-interfering
- **Plan C (Performance MVP):** Now unblocked; ready for parallel execution
  - Depends on `canAccess("van-hanh.hieu-suat", scope)` + role-based axis
  - No code conflicts; leverages existing AppRole role/director flags

### Build Status

- `next build` — PASS
- `tsc --noEmit` — PASS (clean)
- `npm run test` — 40/40 ACL resolver tests + 32/32 golden fixtures PASS
- All existing dept-access tests still PASS
- No breaking changes to public APIs (ACL is additive layer)

### Migration Notes

**For Upgrading:**
1. Run `prisma migrate deploy` (includes ModulePermission, ProjectPermission, ProjectGrantAll schema + CHECK constraints)
2. Run seed script to populate default `ModulePermission` rows per AppRole defaults (Phase 5 scripts)
3. Old routes (`/cong-viec`, `/phieu-phoi-hop`) will auto-redirect; test in staging before prod
4. Audit DB for hard-coded URLs in task/coordination form text columns; backfill if needed
5. Verify sidebar visibility per user matches expected module grants

**For Development:**
- All module access now requires explicit `requireModuleAccess(moduleKey, opts)` guard
- Route guard call signature requires explicit scope (no defaults)
- Refer to `docs/code-standards.md` for route guard pattern + examples

---

## [2026-05-06] — Supplier Debt (Cộng Nợ) Enhancement

### Added
- Multi-axis debt breakdown: 8-column matrix per supplier showing dept-level debt split
- Supplier filter in debt detail view
- Server-side data aggregation for performance

### Changed
- Debt detail view now filters by selected entity (chu thể)
- Sticky table header on vertical scroll

---

## [2026-05-03] — Import System Refactor

### Added
- Expanded import adapters across 5 missed tabs in SOP file
- Auto-create serial lot records (`serial_lien_tuc`) during import apply
- New views for materialized import data (`du_an_xay_dung_view`, etc.)

### Fixed
- Composite PK handling in du-an-xay-dung adapter
- Missing column mappings in coordination form adapter

---

## Earlier Releases

See git history for releases prior to 2026-05-03.
