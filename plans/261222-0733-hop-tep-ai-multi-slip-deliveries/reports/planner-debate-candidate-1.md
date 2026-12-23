# Candidate 1: one photo, many delivery slips

Written 2026-12-22 from the evidence packet and the code. Paths are relative to the repository root. `HTA` means `lib/hop-tep-ai`, `UI` means `app/(app)/hop-tep-ai/[itemId]`. "Slip number" is the number printed on paper; `no` is the slip's 1-based position in the reading result.

What was run: one throwaway script (Zod union and old-tab payload on reduced copies of the schemas, the real note-date pattern, and the slip-number comparison). No test, typecheck, lint, database or worker run was made. Statements marked [UNVERIFIED] were not checked.

## 1. Design in brief

1. The reader returns `slipsSeen` and `slips[]`. Stored v2 results stay as they are and are wrapped as one slip when loaded.
2. Each slip becomes its own draft, built alone by the existing `buildDeliveryDraft`, so nothing can flow from one slip to another.
3. The review page shows one card per slip. Each card has its own supplier, project, date, number, lines and VAT. A slip is either written or explicitly skipped.
4. One click sends every slip. The server checks that written plus skipped slips cover everything the reader copied, then writes all of them in one transaction.
5. The handoff keeps root `supplierId`, `projectId`, `date` for the existing link and adds `slips[]` and `skipped[]`. Duplicate checks read the old and the new form through one function.

There is no migration: `extraction`, `confirmed` and `handoff` are JSON columns (`prisma/schema.prisma:879`). The worker does not change, because the job file carries the prompt and schema (`HTA/detail-read.ts:157-160`, `scripts/ai-worker/worker-core.mjs:94`).

**The assumption it depends on most:** the reader separates the slips and keeps each field with its own slip. The evidence is 14 of 14 whole slips, one run per photo.

**It fails first when** a slip is missed or merged *and* `slipsSeen` is wrong by the same amount, because then the count check sees nothing. Overlapping or rotated photos are the likeliest case, and the rotated photo has no result yet. Phase 5 is therefore a release gate: if any hand-counted whole slip is missing without a count mismatch, the feature is not released.

### Two defects in today's code that this change would expose

- **A half shift is read as a date.** When no line has a printed date, `lineDates` takes a date from the note (`HTA/delivery-draft.ts:197-206, 221, 229`). The pattern matches "1/2" in the note "1/2 ca sáng" (run and confirmed), so a machine-hire line would be dated 1 February. This fallback exists for v1 results only, so v3 slips must turn it off.
- **Write order matters for a new supplier and project pair.** `monthsToCreate` creates no period for a date before the pair's latest one (`lib/vat-tu-ncc/auto-monthly-period.ts:54-55`). If a December slip is written before a November slip, the November slip gets no period and stays out of the debt ledger. A period cannot be added by hand before the latest one either (`lib/vat-tu-ncc/period-bounds.ts:174-185`). Slips must be written oldest first. This was read in the code, not run.

## 2. Answers to the nine questions

### Q1. Schema

Separate v3 schema; v2 stays untouched and is wrapped. In `HTA/extract/delivery-extract-schema.ts` (v2 is at `:34-54`):

```ts
export const MAX_DELIVERY_SLIPS = 20;
export const UNSURE_FIELDS = ["date", "slipNumber", "name", "qty", "unit"] as const;

export const deliverySlipSchema = z.object({
  position: z.string().trim().max(120),
  slipNumber, date, supplierName, supplierTaxCode, projectText, receiverName, // same types as v2
  lines: z.array(deliveryLineSchema).max(MAX_DELIVERY_LINES),
  subtotal, vatRate, vatAmount, totalAmount,                                  // nullable strings, as v2
  unsure: z.array(z.object({
    field: z.enum(UNSURE_FIELDS), line: z.number().int().min(1).nullable(), note: z.string().trim().max(200),
  }).strict()).max(10),
}).strict();

export const deliverySlipsExtractSchema = z.object({
  slipsSeen: z.number().int().min(0).max(200),
  slips: z.array(deliverySlipSchema).max(MAX_DELIVERY_SLIPS),
  warnings: z.array(z.string().trim().max(200)).max(10),
}).strict();

export interface StoredDeliveryExtraction {
  slipsSeen: number | null;            // null = v2, the reader never counted
  slips: (DeliveryExtraction & { position: string; unsure: SlipUnsure[] })[];
  warnings: string[];
  legacy: boolean;
}
export function readStoredDeliveryExtraction(raw: unknown): StoredDeliveryExtraction | null; // v3, then v2, else null
```

- `DELIVERY_READER.jsonSchema` is v3 only. `DELIVERY_READER.schema` is a union of v3 with at least one slip and v2, so a job queued before the deploy is still accepted at `HTA/inbox-ingest.ts:49`. Neither shape is accepted as the other (confirmed on reduced copies). The JSON Schema must be built from v3 alone, because the union produces a top-level `anyOf`.
- **Date and doubt are separate.** `date` always holds the best reading as `YYYY-MM-DD`; doubt goes into `unsure` with `field: "date"`. The enum leaves no place for signature, phone or plate remarks.
- **Prompt** `hop-tep-ai-delivery-v3`, based on the draft, with three changes: the date rule above; "nửa ca" is copied as `0,5`; at most 100 lines for the whole file. A multi-day statement stays one slip.
- **Zero readable slips** is a failed read (`bad_output`): the file returns to `proposed` and the retry button works (`UI/page.tsx:159-163`). The JSON Schema has no `minItems`, so the model is not pushed to invent a slip. Storing an empty result would be worse, because `extraction` is written once and the file could never be read again.

**Draft model**, in a new pure file `HTA/delivery-slip-set.ts` (`delivery-draft.ts` already has 466 lines):

```ts
export interface SlipDraft extends DeliveryDraft {
  no: number; position: string; printedProjectText: string | null;
  suggestedDate: string | null;        // best reading of a doubtful date; `date` is then null
  unsure: SlipUnsure[];
}
export interface DeliverySlipSet {
  slips: SlipDraft[]; slipsSeen: number | null; countWarning: string | null; warnings: string[];
}
export function buildDeliverySlipSet(x: StoredDeliveryExtraction, items, severalDocuments: boolean, today?): DeliverySlipSet;
export function slipCountWarning(c: { slipsSeen: number | null; copied: number; severalDocuments: boolean }): string | null;
```

`buildDeliveryDraft` gains an optional fourth argument `{ datesFromNotes?: boolean }`, default `true`; v3 slips pass `false`. A doubtful date leaves the field empty and shows "AI đọc là 02/12/2026, chưa chắc — Dùng ngày này". `lineCells` (`:252`) also turns "nửa", "nửa ca", "½" and "1/2" in the quantity cell into "0,5" with a warning. The shared `parse-vn-number.ts` is not touched, because invoices use it.

### Q2. Slip states

All slips are settled before one commit; the file never stays half-written. The handoff frame allows one handoff per file (`HTA/handoff-tx.ts:90`), and the owner asked for one click.

- A slip is `write` or `skip`. Skipping can be undone until the write. A skipped slip does not need to be complete.
- The payload lists skipped slips. The server reads the stored extraction and requires written ∪ skipped = 1..n with no repeats. Otherwise it refuses: "Phiếu 3 chưa được ghi cũng chưa được bỏ qua — tải lại trang". The extraction cannot change between that read and the lock, because it is written only while NULL (`HTA/inbox-store.ts:57-65`).
- Skipping every slip is refused; the existing "chỉ giữ tóm tắt" button serves that case.
- One slip that cannot be written (signed period, date before the cutover, deleted item) stops the whole photo. The message names the slip, and the owner fixes or skips it.
- **After the write the owner cannot reopen a skipped slip.** The page lists the skipped slips (position, number, date) so they can be entered by hand. Re-uploading works only after discarding the file (`HTA/inbox-upload.ts:45`); the duplicate check still sees slips of a discarded file, because it does not filter by status (`HTA/delivery-duplicates.ts:88-97`).
- `countConfirmed` is required by the server whenever `slipCountWarning` returns a sentence. The tick sits under the reader's file-level `warnings`, which name what was left out.

### Q3. Supplier and project per slip

Each payload slip carries `supplierId` and `projectId`. `confirmed` keeps its shape and meaning as the gate for the detail read and the source of defaults; it no longer says where the rows went. The handoff says that.

Under the lock, for every distinct id: the supplier exists and is not deleted, and the project is not deleted and is either `active` or the confirmed default. The confirm card already requires an active project (`HTA/inbox-confirm.ts:104`), while `assertProjectActive` checks only `deletedAt` (`lib/vat-tu-ncc/delivery-lines-tx.ts:105-108`). The confirmed project is accepted even if it was closed since, as today.

**Guard against silent defaults.** In a photo with three suppliers, leaving the defaults would book two deliveries to the wrong party. When slips with different printed suppliers all point at one supplier (or different printed project texts at one project), one tick for the whole file asks the owner to confirm. The tick is bound to the sentence, like `totalAck` (`UI/delivery-review.tsx:50, 114`). It lives in the page only, as the existing total and tax-code ticks do.

**Commit payload**, in a new file `HTA/delivery-commit-schema.ts`; line and VAT schemas move there unchanged:

```ts
export const deliverySlipCommitSchema = z.object({
  no: z.number().int().min(1).max(MAX_DELIVERY_SLIPS),
  supplierId: positiveInt("Chọn NCC"), projectId: positiveInt("Chọn dự án"),
  date: isoDate("Chọn ngày của phiếu"), slipNumber, receiverName,
  lines: z.array(lineSchema).min(1, "Phiếu cần ít nhất một dòng").max(MAX_DELIVERY_LINES),
  vat: vatSchema.nullable(),
}).strict();
export const deliveryCommitSchema = z.object({
  slips: z.array(deliverySlipCommitSchema, { error: "Trang này đã cũ — tải lại trang rồi ghi lại" }).min(1).max(MAX_DELIVERY_SLIPS),
  skipped: z.array(z.number().int().min(1).max(MAX_DELIVERY_SLIPS)).max(MAX_DELIVERY_SLIPS),
  countConfirmed: z.boolean(),
  acks: z.array(z.string().max(40)).max(400),
}).strict(); // refine: total lines ≤ 100; every `no` appears once across slips and skipped

export type DeliveryCommitResult =
  | { committed: true; slips: { no: number; supplierId: number; projectId: number; deliveryIds: number[]; vatTransactionId: number | null }[] }
  | { committed: false; duplicates: DeliveryDuplicate[] };
```

Errors name the place: "Phiếu 3, dòng 2: Thiếu số lượng", or "Dòng 2: …" when the file has one slip. This needs its own `deliveryPayloadErrorMessage`, because the shared `payloadErrorMessage` (`HTA/inbox-action-support.ts:64-69`) understands only `lines[i]` and three other document types use it.

**Handoff JSON:**

```jsonc
{ "kind": "deliveries", "version": 2,
  "supplierId": 1, "projectId": 2, "date": "2026-12-01",   // first written slip; keeps handoffHref working
  "slipsSeen": 7,
  "slips": [{ "no": 1, "position": "…", "supplierId": 1, "projectId": 2, "date": "2026-12-01",
              "slipNumber": "0071", "deliveryIds": [10, 11], "vatTransactionId": null }],
  "skipped": [{ "no": 4, "position": "…", "slipNumber": null, "date": null }] }  // taken from the extraction, not the client
```

`HTA/delivery-recorded-slips.ts` (new, pure) exports `recordedSlipsOf(handoff)`. It returns `slips[]`, or turns an old root-form handoff into one slip with `no: 1`. Every old handoff has `slipNumber`, since the field was there from the first version (git history of `delivery-commit.ts`). The number is compared from `slipNumber`, so the stored `slipKey` is no longer needed.

### Q4. Duplicates

`findDeliveryDuplicates(client, { itemId, slips: DuplicateSlipQuery[] })`, where a slip query is `{ no, supplierId, projectId, slipNumber, lines, vatDate }`. Each case has `{ key, kind, at: { no, lineIndexes }[], targetId, exact, … }`.

| Key | When it warns | Ticks |
|---|---|---|
| `slip:<no>:<fileId>:<otherNo>` | Another file recorded a slip of the same supplier and (a) the numbers compare `same`, whatever the date, photo or project; or (b) the comparison is `unknown` because a side has no number, and a line has the same date, item and quantity, project ignored | one per recorded slip |
| `pair:<a>:<b>` (a < b) | Two slips in this payload have the same supplier and (a) the same number; or (b) an `unknown` comparison with the same project and identical dates, items and quantities | one per pair |
| `row:<deliveryId>` | A hand-typed or imported row has the same supplier, item and day as a slip line, at **any** quantity | see below |
| `vat:<transactionId>` | As today: a tax row of the same pair in the same month | one per row |

- Two numbered slips whose numbers differ never warn, even with the same day and quantity.
- Rows written by the AI box are matched to their recorded slip through `deliveryIds`, not by parsing the note. Such rows never appear as `row:`, so one repeated slip costs one tick instead of one per line.
- **Hand-typed rows.** A row is `exact` when it has the same project and its quantity equals a line's, or when the day's hand-typed total equals the photo's total for that item and project. An `exact` row gets its own tick. All other rows are listed together ("Sổ đã có 2 dòng nhập tay, tổng 24; ảnh này 3 phiếu, tổng 20") under **one shared tick** that sends all their keys. Comparing totals catches rows that add several truckloads.
- `pair` rule (b) requires the same project. Two real machine-hire receipts that differ only by site do not warn, but if the owner forgets to change the site on one, they become identical and do.
- The list is computed before the transaction and again under the supplier locks, as today (`HTA/delivery-commit.ts:125, 147`). A row that appears in between has a new key and stops the write.
- Recorded slips are loaded with one query for `handoffKind = 'deliveries'` and filtered in JavaScript. This avoids JSON-array filters and today's `take: 20` limit (`HTA/delivery-duplicates.ts:100`).

**Ticks for a normal 5-slip photo** (numbered, nothing recorded before): **0**. Add 1 if the count differs, and 1 if different printed suppliers share one supplier. A slip already recorded from another photo is normally skipped, which needs no tick.

### Q5. Slip-number comparison

`compareSlipNumbers(a, b): "same" | "different" | "unknown"` in `delivery-recorded-slips.ts` replaces `slipKeyOf`:

1. Fold accents and case, and drop leading labels (Số, Phiếu, Mã, No, N°, №).
2. Split into digit groups and letters. Remove leading zeros inside each group.
3. Digit groups must be equal, in order. Letters must be equal, or missing on one side.
4. If at least one of the two numbers has no digits, the result is `unknown`.

| Pair (checked with the script) | Result |
|---|---|
| "Số 0071" and "0071"; "0071" and "71"; "PX-0158" and " px 0158 "; "PX-0158" and "0158" | same |
| "0071" and "0076"; "PX-0158" and "PN-0158"; "0071A" and "0071B"; "12/05" and "125" | different |
| "không số" or empty, against anything | unknown |

A wrong `same` costs one tick. A wrong `different` can hide a repeat; the known case is "0071/2026" against "0071".

### Q6. Totals, VAT, tax code

All per slip. Each printed slip has its own total, and the number style is chosen per slip because one photo can mix forms. `totalWarning`, `vatProblems` and `taxCodeMismatch` are called once per slip against that slip's supplier. Each VAT amount becomes its own `thue_hd` row at that slip's date and pair. A statement is one slip, so it behaves as today.

### Q7. Limits

- 20 slips per file. The largest photo seen has 6. If the reader stops at 20, `slipsSeen` is higher and the count tick appears.
- 100 lines per file **in total**, the size the existing test already writes in under 60 seconds (`test/integration/hop-tep-ai-delivery.integration.test.ts:303-313`). Above that the page says which slips to skip.
- The transaction stays at 60 seconds (`HTA/handoff-tx.ts:26`). `assertPeriodOpen` runs once per distinct supplier, project and date. A new test writes 20 slips of 5 lines over 2 suppliers and 2 projects. If it takes more than 30 seconds, pass the existing `timeoutMs` option (`:71`).
- `lockSuppliers` takes all supplier ids at once in sorted order (`lib/vat-tu-ncc/period-lock.ts:48-54`), so two overlapping photos cannot deadlock on suppliers.

### Q8. UI shape

- **One slip:** the same form as today, with no card title, skip button or summary strip. The only addition is a small "Đổi" next to the supplier and the project.
- **Several slips:** a summary strip on top with one row per slip (number, position, date, supplier, state: "Đủ" / "Thiếu ngày" / "Bỏ qua") that jumps to the card. The card title reads "Phiếu 3/6 · hàng dưới, bên trái · số 0071 · 02/12/2026".
- **Finding slip 3 of 6:** the position text in the title, plus the existing "Mở tệp ↗" link, which opens the photo in another tab.
- One button: "Ghi 5 phiếu (7 dòng) vào sổ phiếu ngày · bỏ qua 1". Next to it, the first missing item of each unfinished slip.
- **Quotes:** changing a slip's supplier, item or date looks the price up again with `applyQuotePrice`, unchanged. The page receives `quotesBySupplier`. The number of quote rows in production is [UNVERIFIED]; phase 3 measures it.

```ts
export interface DeliveryReviewModel {
  itemId: number; set: DeliverySlipSet; items: CatalogItem[];
  suppliers: { id: number; name: string; taxCode: string | null }[]; projects: { id: number; code: string; name: string }[];
  defaults: { supplierId: number | null; projectId: number | null }; // null when deleted since: the owner picks again
  quotesBySupplier: Record<number, SlipQuote[]>;
}
```

### Q9. Rollout

- **The 16 waiting photos** are still `proposed`, so confirming them after the deploy reads them with v3. The owner should not confirm them earlier.
- **The v2-read photo** opens as one slip. Classify flagged it as holding several documents, so `slipCountWarning` demands the tick and advises discarding and re-uploading for a full read.
- **Open tabs.** An old page sends no `slips` and is refused with "Trang này đã cũ — tải lại trang rồi ghi lại" (confirmed on a reduced copy of the schema). Next.js may instead reject the old action id after a deploy [UNVERIFIED, its docs could not be read here]. Nothing is written in either case.

## 3. Phases

Order: 1 → 2 → 3 → 4 → 5. The phases are sequential, so no file has two owners at once. **Phases 1 to 4 ship in one deploy**, because the old page cannot show a v3 result.

### Phase 1. Reading and drafts

**Modify** `HTA/extract/delivery-extract-schema.ts`, `HTA/extract/delivery-extract-prompt.ts`, `HTA/delivery-draft.ts`. **Create** `HTA/delivery-slip-set.ts`. **Tests:** modify `HTA/__tests__/delivery-draft.test.ts` and `test/unit/module-release-entrypoints.test.ts:251-258` (list of new files); create `HTA/__tests__/delivery-slip-set.test.ts`.

Steps: add the schemas and `readStoredDeliveryExtraction`; write prompt v3 and the reader union; add `datesFromNotes` and the half-shift conversion; build the slip set and count warning.

Tests:
- A stored v2 result opens as one slip with the same draft as before. The v1 shape (`delivery-draft.test.ts:215`) still takes dates from notes.
- The multi-day statement (`:247`) read as v3 gives one slip and the same line dates.
- A v3 slip with the note "1/2 ca sáng" keeps the slip's date.
- Slip 2 without a date stays empty when slips 1 and 3 have dates. A doubtful date gives `date: null` and a `suggestedDate`.
- "nửa", "nửa ca" and "½" give "0,5", also when the slip uses the English number style.
- Two slips with different number styles are each read correctly.
- `slipCountWarning`: 4 of 7 warns, 4 of 4 does not, v2 warns only when classify flagged several documents.
- The reader accepts v2 and v3, and rejects zero slips and an unknown `unsure.field`. The JSON Schema has no top-level `anyOf`.
- Update the version and schema assertions at `:340-370`.

### Phase 2. Recording and duplicates

**Create** `HTA/delivery-commit-schema.ts`, `HTA/delivery-recorded-slips.ts`. **Modify** `HTA/delivery-commit.ts`, `HTA/delivery-duplicates.ts`, `HTA/inbox-service.ts`. **Tests:** modify `HTA/__tests__/delivery-commit-schema.test.ts`, `test/integration/hop-tep-ai-delivery.integration.test.ts`, `test/helpers/hop-tep-ai-world.ts` (second supplier) and `test/unit/module-release-entrypoints.test.ts`; create `HTA/__tests__/delivery-recorded-slips.test.ts` (Q5 pairs, old and new handoff forms).

Steps, in the order the commit runs:
1. Read `extraction`, `proposal` and `confirmed`. Check slip coverage and `countConfirmed`.
2. Check that the supplier module is released, and the debt module if any slip records VAT.
3. Compute duplicates; return them if any is not ticked.
4. In `withInboxHandoff`: lock all suppliers, check suppliers and projects, check open periods, check items, recompute duplicates.
5. Write slips by earliest line date, then `no`. Lines keep their printed order. Each slip's VAT row follows its lines.
6. Return the handoff JSON. The service calls `revalidateDeliveryViews` once per distinct supplier.

The line note stays `Hộp tệp AI #<id> · phiếu <số>`. An unnumbered slip in a file with several gets ` · phiếu thứ <no> trong ảnh`.

Integration tests to add:
- Four slips, 2 suppliers, 2 projects, 3 dates: every row lands on its own supplier, project and date, in one handoff.
- One slip in a signed period: nothing at all is written, and the message names the slip.
- A skipped slip is recorded in `skipped`. A slip missing from both lists is refused. Skipping all is refused. A count mismatch without `countConfirmed` is refused by the server.
- Same supplier and number in another file, with another date and project: one `slip:` tick. An old root-form handoff, inserted as raw JSON, is still matched.
- Different numbers with the same day, item and quantity: no warning. Unnumbered slip repeated from another photo under another project: warns.
- Same number twice in one payload: `pair:`. Two unnumbered slips differing only by project: none; same project: `pair:`.
- Hand-typed row that sums three truckloads: `exact` by total. A row with another quantity: listed, not `exact`.
- November and December slips for a new pair, sent December first: both get a period and a debt entry.
- Two photos with overlapping suppliers written at the same time: both finish, no deadlock. 20 slips × 5 lines within the time limit; 101 lines in total refused.
- A deleted supplier, and a closed project that is not the default, are refused per slip.
- Payload schema (unit): an old-tab payload gets the reload message; a repeated `no` is refused; errors name slip and line.

Existing tests that change on purpose: the payload helpers (`:91`, `:116`); handoff shape (`:231`, `:393`), where `slipKey` goes away and ids move into `slips[]`; `:288-301`, where one `slip:` case replaces one plus two rows; `:346` (new key form). The tests at `:271` and `:421` keep the `row:<id>` key; check them against the any-quantity rule. One-slip results must otherwise stay the same.

### Phase 3. Review page

**Create** `HTA/delivery-slip-state.ts` (pure: edits, price lookup, problems, payload), `UI/delivery-slip-card.tsx`, `UI/delivery-lines-table.tsx`, `UI/delivery-duplicate-list.tsx`. **Modify** `HTA/delivery-review-data.ts`, `UI/delivery-review.tsx` (container, from 353 to under 200 lines), `UI/page.tsx:80-93`. **Tests:** create `HTA/__tests__/delivery-slip-state.test.ts` and `test/unit/delivery-review-slips.test.ts` (static render); extend the integration test.

Tests:
- Changing slip 2's supplier looks up only slip 2's prices, and keeps printed and typed prices. Changing slip 2's date moves only its own following lines.
- A skipped slip does not block. An unskipped slip without a date does.
- The mixed-supplier tick appears for two printed names on one supplier and clears when the sentence changes. Any edit to supplier, project, number, date, item or quantity clears the old duplicate list.
- One slip renders no card title, skip button or strip. Three slips render "Phiếu 1/3" to "Phiếu 3/3".
- `getDeliveryReview` opens a stored v2 result. With a deleted supplier the default is `null`; this replaces the assertion at integration test `:361`.

### Phase 4. After the write, and documents

**Modify** `HTA/inbox-queries.ts` (`recordedDelivery` on `OwnerCardModel`, `:176-242`), `UI/page.tsx:170-180`, `UI/proposal-facts.tsx:37`, `docs/user-guide/hop-tep-ai.md` §4b, `docs/project-changelog.md`, `docs/system-architecture.md`.

The handed-off page lists each written slip with a link to its supplier and project, then the skipped ones. For delivery slips the hint "cân nhắc tách tệp" becomes "AI thấy nhiều phiếu — đọc chi tiết sẽ chép từng phiếu"; other types keep the old text. Tests: an old handoff shows one slip and keeps its link; a new one shows every slip and the skipped list; `handoffHref` is unchanged.

### Phase 5. Real-photo gate

Run the real worker command line with the v3 job on the five hand-checked photos, including the rotated one, three times each, against a development database. Photos and results stay outside the repository.

Release only if every whole slip is copied or the count differs, no field sits on the wrong slip, the statement stays one slip with 11 lines, and each read stays within 1 USD, 8 turns and 5 minutes. Then open the page with 1, 4 and 6 slips at desktop and phone width.

### Verification

Unit tests and lint pass after every phase: `npm run test`, `npm run lint`. `npx tsc --noEmit` passes after phase 1, but after phase 2 it reports errors in `UI/delivery-review.tsx`, because the result and duplicate types changed; phase 3 removes them, and it must pass from then on. Run `npm run test:integration` after every phase, and `npm run build` before the deploy.

### Callers of changed exports

| Export | Callers |
|---|---|
| `buildDeliveryDraft` (new optional argument) | `HTA/delivery-review-data.ts:49` (moves to the slip set); `delivery-draft.test.ts` |
| Other `delivery-draft` helpers | Signatures unchanged, so the acceptance, estimate and price-quote modules need no edit |
| `deliveryExtractSchema`, `DELIVERY_EXTRACT_JSON_SCHEMA` | `extract/delivery-extract-prompt.ts:13`; `delivery-review-data.ts:14`; `delivery-draft.test.ts:9` |
| `DELIVERY_READER` | `HTA/detail-read.ts:30, 69` (no edit) |
| `slipKeyOf` (removed), `findDeliveryDuplicates` | `HTA/delivery-commit.ts:33` only |
| `DeliveryDuplicate` | `delivery-commit.ts:33`; `UI/delivery-review.tsx:31` |
| `INBOX_NOTE_PREFIX` (stays in place) | `acceptance-commit.ts:29`, `estimate-commit.ts:28`, `price-quote-commit.ts:33`, `price-quote-review-data.ts:18`, `quote-document-lines.ts:18`, `delivery-commit.ts:33` |
| `deliveryCommitSchema` (moves), `commitDeliveryItem`, `DeliveryCommitResult` | `HTA/inbox-service.ts:39`; `delivery-commit-schema.test.ts:7` |
| `commitDeliverySlip` (same name) | `UI/delivery-review.tsx:134`; integration test |
| `DeliveryReviewModel`, `getDeliveryReview` | `UI/delivery-review.tsx:33`; `UI/page.tsx:14, 83`; integration test `:40` |
| `OwnerCardModel` (new field) | `UI/confirm-card.tsx:13`; `UI/page.tsx:9` |

## 4. Risks, rollout, rollback

| Risk | Signal | Response |
|---|---|---|
| A slip is missed and the count agrees (low likelihood, high impact) | Phase 5; later, a paper slip that is not in the ledger | Do not release. Change the prompt and repeat the gate |
| A field lands on the wrong slip (low, high) | Phase 5; printed supplier or date on a card does not fit the photo | Same as above. Every card shows what was printed next to what will be written |
| Defaults book a slip to the wrong supplier (medium, high) | The mixed-supplier tick; a later reconciliation difference | The tick. Delete the wrong rows in the daily slip book and enter them again |
| The same delivery is counted twice (medium, high) | Supplier total above their statement | The `slip:` and `row:` checks. Delete the extra rows |
| Too many ticks, so the owner ticks without reading (medium, medium) | More than 2 ticks on an ordinary photo in the first week | Make different-quantity rows information only |
| Reading hits the cost or time limit (medium, low) | `readError` on multi-slip files | Raise the limits in `detail-read.ts` after measuring |
| A large file is slow to write (low, medium) | The 20 × 5 test takes over 30 seconds | Pass `timeoutMs` |
| Duplicate check slows as files accumulate (low, low) | More than about 2,000 delivery handoffs | Add a supplier filter to the query |

**Rollout.** Pass the gate, then deploy phases 1 to 4 together. Confirm one two-slip photo first and compare the ledger with the paper. Then confirm the remaining photos, starting with those not overlapping others. Last, discard and re-upload the v2-read photo.

**Rollback.** Return to the previous release; no data needs changing. While rolled back:
- Files already read with v3 show "Không dựng được trang duyệt" (`UI/page.tsx:141-152`). Their results are kept. The owner should not press "chỉ giữ tóm tắt" or "Bỏ" on them.
- Rows already written stay correct, and the link still opens the first slip's page. The old check does not see slip numbers in new handoffs, but its exact-row check still sees their rows.
- Fixing forward is preferable once several photos have been written.

## 5. Decided against

- **One file per slip (child files).** `storedPath` is unique, and about 60 reads would replace 17.
- **All slips as lines of one slip.** An undated line takes the date of the line above, which breaks "never borrows another slip's date".
- **Writing slips one at a time.** It needs a half-written state, breaks the one-handoff rule and is not one click.
- **One schema with optional `slips`.** Every reader of the result would have to handle both shapes; wrapping handles it once.
- **Converting stored v2 results, or adding a slip-number column.** The first is a production write with no benefit; the second needs a migration.
- **Choosing or suggesting a supplier from the printed name.** Printed trade names usually match nothing in the catalogue, and a wrong choice books debt to the wrong party.
- **Parsing the line note to find the slip.** Notes can be edited; `deliveryIds` are exact.
- **Changing the shared number and date parsers, or adding a slip count to classify.** Invoices use the parsers, and the detail read counts anyway.

## 6. Effort and open questions

Sizes are my estimates from the files read, not measurements. I give no hours, because I have no basis for the implementer's pace.

| Phase | Production files | Changed or new lines | New test cases | Relative size |
|---|---|---|---|---|
| 1 Reading and drafts | 4 | about 300 | about 14 | M |
| 2 Recording and duplicates | 5 | about 450 | about 22 | L |
| 3 Review page | 7 | about 650, half moved | about 12 | L |
| 4 After the write, documents | 3 and 3 documents | about 150 | about 4 | S |
| 5 Real-photo gate | 0 | 0 | 15 reads (up to 15 USD at the limit) | S |

Questions only the owner can answer:

1. Do suppliers restart their slip numbers with each new book or year? If so, the "same number at any date" rule will warn on slips that are not repeats.
2. For hand-typed rows with a different quantity, is one shared tick acceptable, or should they only be shown?
3. Is it acceptable that a skipped slip must later be entered by hand?
4. May the one photo already read with the old prompt be discarded and uploaded again?
5. When the owner writes a slip that already exists as a hand-typed row, which one should stay: the hand-typed row or the slip from the photo?
