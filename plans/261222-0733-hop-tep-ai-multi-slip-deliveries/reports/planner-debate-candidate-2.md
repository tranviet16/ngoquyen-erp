# Candidate 2: one photo, many delivery slips

Written 2026-12-22, independently. Line numbers refer to `main` at 29808da. "Probe" means a read-only script run today against the repository code. `[UNVERIFIED]` marks what I could not check.

## 1. Design in brief

One file keeps one extraction, one review page, one transaction and one handoff. Inside each of them, "the slip" becomes a list.

1. A new v3 reading schema returns `slips[]`, the number of slips seen, and a separate doubt field for the date and for the slip number. Stored v1/v2 results are wrapped as one slip when read.
2. The review page shows one card per slip. Each card has its own supplier, project, date, lines, totals and VAT. A card is either ready or skipped.
3. One click sends one decision per slip, in reading order. The server rejects a payload whose slip count differs from the stored reading, so no slip can disappear without a decision.
4. Duplicate checks compare slips, not files. Raw slip numbers are stored and compared at check time, so the comparison rule can change later without touching data.

**The assumption it depends on most:** in one reading, the AI attaches each number, date, supplier and quantity to the right sheet. `slipsSeen` catches a missing slip, but nothing catches two slips whose cells were swapped, because the counts agree.

**Where it fails first:** a rotated photo, or one with five or more small overlapping sheets. The 90° photo (A) has no result yet, and B, C and D were read once each. Phase 1 therefore ends with a reading gate, before any write path or UI is built.

**A trap found on the way (probe).** `lineDates` takes a date from the line note when no line has a printed date (`delivery-draft.ts:197-206`, `:219-231`). A slip dated 03/12 with the note "sáng 1/2 ca" gets the line date **2026-02-01**. The v3 prompt moves trip counts and shift details into the note, so this would hit machine-hire receipts. The fallback must be off for v3 slips and stay on for stored v1/v2 results.

## 2. Answers to the nine questions

### Q1. Schema

Use a separate v3 schema. The v2 schema stays frozen for stored data. In `lib/hop-tep-ai/extract/delivery-extract-schema.ts`:

```ts
export const MAX_DELIVERY_SLIPS = 20;
export const deliverySlipSchema = z.object({
  position: text(80),
  slipNumber: text(60), slipNumberDoubt: text(120),
  /** Best reading: YYYY-MM-DD when day, month and year can be formed, otherwise as printed. */
  date: text(40), dateDoubt: text(120),
  supplierName: text(200), supplierTaxCode: text(20), projectText: text(200), receiverName: text(120),
  lines: z.array(deliveryLineSchema).max(MAX_DELIVERY_LINES),
  subtotal: text(40), vatRate: text(40), vatAmount: text(40), totalAmount: text(40),
  unsure: z.array(z.string().max(120)).max(3),          // item name, quantity, unit only
}).strict();
export const deliverySlipsSchema = z.object({           // v3
  slipsSeen: z.number().int().min(0).max(1000),
  slips: z.array(deliverySlipSchema).max(MAX_DELIVERY_SLIPS),
  notCopied: z.array(z.string().max(160)).max(10),      // where the sheet is and why it was not copied
  warnings: z.array(z.string().max(200)).max(5),
}).strict();
export const deliveryReaderSchema = z.union([deliverySlipsSchema, deliveryExtractSchema]);
export type DeliverySlipRead = z.infer<typeof deliverySlipSchema>;
export interface DeliveryDocument {
  slipsSeen: number | null;                             // null: v1/v2 result
  slips: DeliverySlipRead[]; notCopied: string[]; warnings: string[];
  datesFromNotes: boolean;                              // true only for v1/v2
}
export function readStoredDelivery(stored: unknown): DeliveryDocument | null;
```

- `DELIVERY_EXTRACT_JSON_SCHEMA` is generated from v3 only, so the model cannot choose the old shape. `DELIVERY_READER.schema` is the union, so a job queued with the v2 prompt before the deploy is still accepted (`inbox-ingest.ts:49` validates with the reader's schema; without the union it would be `bad_output` and cost an attempt).
- Both schemas are strict and have different required root keys (`slips` against `lines`), so a result cannot match both.
- The worker needs no deploy: prompt and schema travel in the job (`detail-read.ts:157-160`). The schema is a command-line argument (`worker-core.mjs:94`, `shell: false`). The proposed schema is about 2,400 characters against 1,693 for v2 (probe), far below the Windows limit of 32,767.
- **Zero readable slips** (`slips: []`) is a valid result, not a failed read, so it does not use up the three attempts. The page says "AI không chép được phiếu nào", lists `notCopied`, and offers only "Giữ dạng tóm tắt".

Prompt v3 is the tested draft with six changes: `date` is the best reading and its doubt goes to `dateDoubt`; a two-digit year is written with four digits; a doubtful number goes to `slipNumberDoubt`; `unsure` covers only item name, quantity and unit; sheets not copied go to `notCopied`; "nửa ca" is written "0,5". Because the text changes, the earlier reading test does not cover it; the gate in phase 1 does.

### Q2. Slip states

- Every slip must be **ready or skipped** before the single commit. Writing slip by slip would break "one click" and the one-handoff-per-file rule (`handoff-tx.ts:90`).
- A skip can be undone until the commit. If every slip is skipped, the write button is off and "Giữ dạng tóm tắt" remains.
- After the commit, skipped slips are listed in `handoff.skipped` and shown on the item page with number, date and position.
- The owner can come back in two ways: type the slip by hand in Vật tư ngày, or press **Bỏ** on the file and upload the photo again. A discarded file no longer blocks the same content (`inbox-upload.ts:44-47`), and written rows stay (`inbox-store.ts:107-112`). The slips already written then show as duplicates, because the handoff query does not filter on status (`delivery-duplicates.ts:88-97`).
- The page says this next to the skip button: "Phiếu bỏ qua không ghi được từ tệp này nữa sau khi bấm ghi."

### Q3. Supplier and project per slip

- They are sent per slip in the payload and validated inside the transaction, with the same rules as today: supplier not deleted, `assertProjectActive`, `assertPeriodOpen` for each (supplier, project, date).
- Today the comment says these ids never come from the client (`delivery-commit.ts:14`). That changes. It is safe because the action is owner-only (`inbox-service.ts:232-233`) and every id is checked under the lock.
- `confirmed` keeps its shape and is not rewritten. It now means "defaults for each slip". The truth after writing is `handoff.slips[]`. `deliveryTargetOf` is renamed `deliveryDefaultsOf`.
- If the default supplier has been deleted, the card starts with no supplier and blocks with "chọn NCC". Today the whole file is stuck (`delivery-commit.ts:139`).
- **Guard against an unnoticed default.** If two slips print different suppliers, or different projects, but are still assigned to the same one, a single tick for the file is required. It quotes the slips concerned, and the tick is bound to that exact text, as the totals warning already does (`delivery-review.tsx:49-50`, `:114`). It never appears for one slip, and disappears once the assignments differ.

### Q4. Duplicates

**Stored handoff** (JSON, no migration):

```jsonc
{ "kind": "deliveries",
  "supplierId": 1, "projectId": 2, "date": "2026-12-03",   // first written slip: link only (inbox-queries.ts:67)
  "slips": [{ "index": 0, "supplierId": 1, "projectId": 2, "date": "2026-12-03", "slipNumber": "0071",
              "numberSure": true, "deliveryIds": [10, 11], "vatTransactionId": null }],
  "skipped": [{ "index": 2, "label": "số 0072 · 03/12/2026 · hàng dưới, bên trái" }] }
```

`handoffSlips(handoff)` in the new `lib/hop-tep-ai/delivery-handoff.ts` reads both shapes. An old handoff becomes one slip with `index: 0`, from its root `supplierId`, `projectId`, `date`, `slipNumber`, `deliveryIds`. Every old handoff has the raw `slipNumber`; it was there in the first version (760fb4e).

`numberSure` is false when the reading gave a `slipNumberDoubt` and the owner left the number unchanged.

**Rules and keys**

| Key | Raised when | Notes |
|---|---|---|
| `slip:<i>:<fileId>:<j>` | Payload slip `i` and slip `j` of another file have the same supplier and the same number | Any date, any project |
| `pair:<i>:<j>` | Two slips in this payload have the same supplier and number; or at least one number is missing or unsure, and they share supplier, **project**, and one line with the same date, item and quantity | Project is included here because two sheets in one photo for two sites are two deliveries |
| `day:<supplierId>:<date>:<itemId>:<count>-<maxRowId>` | The ledger has comparable rows for that supplier, date and item | One tick per item and day, not per row or per slip |
| `vat:<ledgerRowId>` | Unchanged (`delivery-duplicates.ts:111-127`), checked for each slip that records VAT | |

Rows that enter a `day` group:

- **Typed or imported rows: always**, any quantity, any project. The panel shows both totals ("sổ: 12 m3 · ảnh này: 4 + 4 + 4 = 12 m3"), which exposes several truckloads typed as one row.
- **Rows from another inbox file:** only when the quantity is equal and at least one of the two numbers is missing or unsure. Any project.
- **Left out:** rows whose slip number is known, sure and different (the contract's "no warning" case), and rows that belong to a slip already listed under `slip:`.

A row is linked to its slip through `deliveryIds` in the handoff, never by reading the note.

**How it is queried.** One query for handoffs (`handoffKind: "deliveries"`, with the supplier either at the root or inside `slips` via Prisma `array_contains`), one for rows (`supplierId in, date in, itemId in`), then exact matching in code. `array_contains` on a nested path is not used anywhere in this repository yet [UNVERIFIED]; a phase 2 integration test proves it, and the fallback is `$queryRaw` with `@>`.

**Ticks for a normal 5-slip photo**

| Situation | Ticks |
|---|---|
| Clean ledger, all slips read | 0 |
| `slipsSeen` differs from the slips copied | 1 for the file |
| Printed supplier or project differs but the assignment is the same | 1 for the file |
| Slip already written from another photo | normally 0: the panel offers "Bỏ qua phiếu này"; 1 to write it anyway |
| Item and day already typed by hand | 1 per item and day |

Editing or skipping slip `i` clears only the entries and ticks that mention slip `i`. Today every edit clears all of them (`delivery-review.tsx:70-73`), which would be tiring with six slips.

**Known limit, from the contract:** if one digit is misread with no doubt reported, the two photos of that slip carry "different numbers" and nothing warns. The doubt field is the only defence, and this is the main residual path to a double entry.

### Q5. Slip number comparison

New pure file `lib/hop-tep-ai/delivery-slip-number.ts`, replacing `slipKeyOf`:

```ts
export interface SlipNumberParts { letters: string; digits: string }
export function slipNumberParts(raw: string | null | undefined): SlipNumberParts | null; // null: no digit at all
export function sameSlipNumber(a: string | null, b: string | null): boolean;
```

Steps: remove accents and uppercase; drop a leading label ("Số", "Số phiếu", "No", "N°", "#") when a digit follows; join digits separated only by spaces; keep any other separator between digits as `-`; drop leading zeros in each group. Two numbers are the same when the digits are equal **and** the letters are equal or missing on one side.

| Pair (probe) | Same? |
|---|---|
| "Số 0071" / "0071", "No: 0071" / "71", "0 0 7 1" / "0071" | yes |
| "PX-0158" / "px 0158", "PX-0158" / "0158" | yes |
| "A0071" / "B0071", "0071" / "0076", "1-23" / "12-3", "12/2026" / "12/2025" | no |

Joining "71" with "0071" is deliberate: a wrong join costs one tick, a wrong split costs a double entry.

### Q6. Totals, VAT and tax code

All per slip. `buildDeliveryDraft` already works on one document, so it runs once per slip, including the choice of number style, `totalWarning`, `vatProblems` and the tax code tick. A multi-day statement is one slip and behaves as it does now. Each slip with VAT creates its own `thue_hd` row.

### Q7. Limits

- 20 slips per file. The prompt says that sheets beyond 20 still count in `slipsSeen`, so the mismatch tick appears.
- 100 lines **per write**, over all slips. This keeps the load that the existing test covers (100 lines in under 60 s, `hop-tep-ai-delivery.integration.test.ts:303-313`). Above 100, the page asks the owner to skip slips.
- Transaction timeout stays 60 s (`handoff-tx.ts:26`). A new test writes 20 slips, 100 lines and 3 suppliers and prints the time.

### Q8. UI shape

- **One slip:** same layout as today, with no "phiếu 1/1" heading. Supplier and project stay as text, with a small "Đổi" button that turns them into selects.
- **Several slips:** stacked cards headed "Phiếu 3/6 · hàng dưới, bên trái · số 0071", with status ("Sẵn sàng", "Cần: …", "Bỏ qua"), "Mở ảnh ↗" (existing file route) and "Bỏ qua phiếu này". Printed supplier and project text stand next to the selects. One footer shows "Ghi 5 phiếu (12 dòng)" and what is still missing, by slip number.
- **Doubtful date:** the date stays empty, which blocks writing as the contract requires. Below it: "AI đọc 01/12/2026 nhưng chưa chắc: …" and a button "Dùng 01/12/2026". The VAT invoice number already uses this pattern (`delivery-vat-section.tsx:55-58`).
- **Quote prices when the supplier changes:** the page loads active quotes for all suppliers, each with `supplierId`, and the existing `applyQuotePrice` gets the filtered list. No new server action and no loading state. The number of quote rows in production is [UNVERIFIED].

### Q9. Rollout: see section 5

### Commit payload and result

New pure file `lib/hop-tep-ai/delivery-commit-schema.ts` (`lineSchema` and `vatSchema` move there unchanged):

```ts
const writeSlip = z.object({ decision: z.literal("write"), supplierId, projectId, date, slipNumber, receiverName,
  lines: z.array(lineSchema).min(1).max(MAX_DELIVERY_LINES), vat: vatSchema.nullable() }).strict();
const skipSlip = z.object({ decision: z.literal("skip") }).strict();
export const deliveryCommitSchema = z.object({
  /** Same order and length as the stored reading. */
  slips: z.array(z.discriminatedUnion("decision", [writeSlip, skipSlip]), { error: "Trang này đã cũ — tải lại trang" })
    .min(1).max(MAX_DELIVERY_SLIPS),
  slipCountConfirmed: z.boolean(),
  acks: z.array(z.string().max(80)).max(MAX_DELIVERY_LINES * 4),
}).strict();   // plus: at least one "write", total lines ≤ MAX_DELIVERY_LINES

export type DeliveryCommitResult =
  | { committed: true; slips: HandoffSlip[] }
  | { committed: false; duplicates: DeliveryDuplicate[] };
```

An old tab's payload fails with "Trang này đã cũ — tải lại trang", and a line error keeps its path `slips, 1, lines, 1, qty` (both probed). `payloadErrorMessage` turns that path into "Phiếu 2, dòng 2: …".

## 3. Changed exports and every caller

| Export | Change | Callers |
|---|---|---|
| `DELIVERY_EXTRACT_JSON_SCHEMA` | v3 content | `delivery-extract-prompt.ts:41`; `delivery-draft.test.ts:349` |
| `DELIVERY_READER.schema` | union | `detail-read.ts:69`; used at `inbox-ingest.ts:49` |
| `DELIVERY_PROMPT_VERSION`, `buildDeliveryPrompt` | v3 | `delivery-draft.test.ts:361-369`; integration test `:167` |
| `deliveryExtractSchema`, `DeliveryExtraction` | unchanged (frozen v2) | `delivery-review-data.ts:34` moves to `readStoredDelivery` |
| `buildDeliveryDraft` | optional 4th argument `{ datesFromNotes?: boolean }`, default `true` | `delivery-review-data.ts:49` (moves to `buildDeliveryFileDraft`); `delivery-draft.test.ts` (unchanged) |
| `deliveryTargetOf` → `deliveryDefaultsOf` | renamed | `delivery-review-data.ts:33`; `delivery-commit.ts:105,134` |
| `deliveryCommitSchema` | new shape, moved file | `inbox-service.ts:234`; `delivery-commit-schema.test.ts` |
| `commitDeliveryItem`, `DeliveryCommitResult` | new payload and result | `inbox-service.ts:39,229,236-241`; `delivery-review.tsx:134-146` |
| `findDeliveryDuplicates`, `DuplicateQuery`, `DeliveryDuplicate` | slip list in, new kinds out | `delivery-commit.ts:84,116,125,147`; `delivery-review.tsx:31,59,339` |
| `slipKeyOf` | removed | `delivery-commit.ts:115` |
| `getDeliveryReview`, `DeliveryReviewModel` | new model | `page.tsx:83`; `delivery-review.tsx:33,41`; integration test `:175,194,361,366` |
| `payloadErrorMessage` | understands `slips[i].lines[j]` | `inbox-service.ts:235,257,278,300` (the other three keep their output) |
| `OwnerCardModel` | adds `deliveries` | built in `getOwnerCard`; read in `page.tsx`, `confirm-card.tsx` |

`INBOX_NOTE_PREFIX`, `parseSlipDate`, `slipDateWarning`, `applyQuotePrice`, `lineProblems` and the other shared helpers do not change.

## 4. Phases

Order: 1 → 2 → 3 → 4. Each phase leaves types, lint and tests green, but **the release happens only after phase 4**: the reader switches to v3 there. No two phases run in parallel, because 2 and 3 both edit `delivery-review.tsx`.

Checks after each phase: `npx tsc --noEmit`, `npm run lint`, `npm run test`; from phase 2 also `npm run test:integration` (temporary Postgres only; the test refuses ports 5433 and 5434).

### Phase 1. Reading model and the reading gate

**Create:** `lib/hop-tep-ai/delivery-file-draft.ts`, `delivery-slip-number.ts`, `delivery-handoff.ts`, and tests `__tests__/delivery-file-draft.test.ts`, `delivery-slip-number.test.ts`, `delivery-handoff.test.ts`.
**Modify:** `extract/delivery-extract-schema.ts`, `extract/delivery-extract-prompt.ts` (add v3 beside v2, reader not switched), `delivery-draft.ts` (the 4th argument only).

Steps:
1. Add the v3 schemas, `deliveryReaderSchema` and `readStoredDelivery`.
2. Add `buildDeliveryFileDraft(doc, items, today)`, returning `{ slipsSeen, notCopied, warnings, slips: SlipDraft[] }`. `SlipDraft` is `DeliveryDraft` plus `index`, `position`, `printedProjectText`, `doubtfulDate`, `dateDoubt`, `slipNumberDoubt`, `unsure`. A date with a doubt goes to `doubtfulDate`, and `date` stays null.
3. Add slip number comparison and the handoff reader.
4. **Reading gate.** Run the final prompt and schema through the real CLI arguments (`buildClaudeArgs`, prompt on stdin) on photos A to E, from a throwaway script outside the repository. Record only counts, cost, turns and time.

**The gate passes when**, in all five photos, every whole slip is copied, no number, date, supplier or quantity sits on the wrong slip, photo E stays one slip with 11 lines, and each run stays under 1 USD, 8 turns and 5 minutes. **If it fails:** adjust the prompt and repeat. If rotated photos still fail, stop and ask the owner before phase 2.

Unit tests:
- "kết quả v1 / v2 đã lưu thành một phiếu, slipsSeen null, giữ cách lấy ngày từ ghi chú"
- "phiếu v3 có ghi chú 1/2 ca vẫn lấy ngày của phiếu" (the trap above)
- "phiếu không đọc được ngày để trống, không lấy ngày của phiếu bên cạnh"; "ngày chưa chắc nằm ở doubtfulDate, ô ngày trống"
- "bảng kê nhiều ngày trong v3 là một phiếu, ngày điền xuống theo nhóm"
- "không chép được phiếu nào vẫn hợp lệ"; "hai phiếu khác kiểu số được đọc riêng"
- every slip number pair in the Q5 table; "bàn giao cũ đọc thành một phiếu"; "bàn giao mới trả đủ phiếu và phiếu bỏ qua"

### Phase 2. Write path, duplicates, handoff

**Create:** `lib/hop-tep-ai/delivery-commit-schema.ts`, `test/helpers/delivery-slip-world.ts` (helpers moved out of the existing integration test), `test/integration/hop-tep-ai-delivery-multi-slip.integration.test.ts`.
**Modify:** `delivery-commit.ts`, `delivery-duplicates.ts`, `delivery-review-data.ts` (rename only), `inbox-service.ts`, `inbox-action-support.ts`, `delivery-review.tsx` (sends one `write` slip and shows the new kinds), `delivery-commit-schema.test.ts`, `hop-tep-ai-delivery.integration.test.ts`.

Steps:
1. Before the transaction: load `extraction`, call `readStoredDelivery`, check that the slip count matches, and require `slipCountConfirmed` when `slipsSeen` differs. The stored reading cannot change afterwards (`inbox-store.ts:57-65`).
2. Module checks as today, then the duplicate check outside the transaction.
3. In the handoff transaction: `lockSuppliers` for all supplier ids (it sorts them, `period-lock.ts:48-54`), projects, suppliers, periods for each distinct (supplier, project, date) including VAT dates, items, duplicates again under the lock, then each slip's lines and VAT row.
4. Write the handoff JSON of Q4. Skipped labels come from the stored reading, not from the client.
5. `inbox-service.ts`: call `revalidateDeliveryViews` for each distinct supplier, plus the layout path for those with VAT.

Integration tests, multi-slip:
- "ảnh 4 phiếu, 3 NCC, 3 ngày: mỗi phiếu vào đúng NCC, công trình, ngày trong một lần ghi"
- "một phiếu rơi vào kỳ đã ký: không phiếu nào được ghi"
- "phiếu bỏ qua không ghi, có trong bàn giao"; "thiếu quyết định cho một phiếu: bị từ chối"
- "số tờ thấy khác số tờ chép: chưa xác nhận thì từ chối"
- "cùng số ở tệp khác, khác ngày và công trình: cảnh báo; tìm được cả phiếu thứ hai của tệp cũ" (proves `array_contains`)
- "bàn giao cũ vẫn bị so trùng số phiếu"
- "khác số, cùng ngày, vật tư và số lượng: không cảnh báo"; "số chưa chắc: có cảnh báo"
- "hai phiếu không số cùng nội dung: khác công trình không cảnh báo, cùng công trình phải tick"
- "ba chuyến 4 m3 so với một dòng nhập tay 12 m3: một dấu tick, hiện hai tổng"
- "hai tệp cùng NCC ghi song song: tệp sau thấy trùng"
- "20 phiếu, 100 dòng, 3 NCC dưới 60 giây"; "101 dòng bị từ chối"

Regression tests to keep, with the payload wrapped as one slip: one-slip write, signed period, parallel writes, row inserted while waiting for the lock, multi-day statement with VAT, `vat:` tick, module closed. These expectations change on purpose: `row:<id>` becomes a `day:` group; `slip:<id>` gets the new key and no longer lists the same slip's rows as well; the handoff keeps its slip fields under `slips[0]`; line errors begin "Phiếu 1, dòng 1:"; a deleted supplier asks for another supplier instead of discarding the file.

### Phase 3. Review page

**Create:** `lib/hop-tep-ai/delivery-slip-edit.ts` (pure state and rules), `app/(app)/hop-tep-ai/[itemId]/delivery-slip-card.tsx`, `delivery-slip-lines.tsx`, `delivery-duplicates-panel.tsx`, `__tests__/delivery-slip-edit.test.ts`, `test/unit/delivery-slip-card.test.ts` (static render, as in `bank-mapping-action-bar.test.ts`).
**Modify:** `delivery-review.tsx` (337 lines today; becomes the container), `delivery-review-data.ts`, `page.tsx`, `inbox-queries.ts`, `confirm-card.tsx`, `proposal-facts.tsx`, `hop-tep-ai-delivery.integration.test.ts` (new model shape).

```ts
export interface DeliveryReviewModel {
  itemId: number; file: DeliveryFileDraft; items: CatalogItem[];
  suppliers: { id: number; name: string; taxCode: string | null }[];
  projects: { id: number; code: string; name: string }[];   // active ones, plus the confirmed one if not deleted
  defaults: { supplierId: number | null; projectId: number | null };
  quotes: (SlipQuote & { supplierId: number })[];
}
export interface SlipEdit {
  index: number; skipped: boolean; supplierId: number | null; projectId: number | null;
  date: string; slipNumber: string; receiver: string; lines: DraftLine[];
  supplierChecked: boolean; totalAck: string | null; vatOpen: boolean; vat: DeliveryVatState;
}
```

Steps:
1. Move the rules at `delivery-review.tsx:74-118` into pure functions: `initialSlips`, `changeSupplier`, `changeDate`, `updateLine`, `slipProblems`, `fileProblems`, `commitPayloadOf`, `forgetSlip`, `samePrintedTargetWarning`.
2. Build the card, the lines table and the duplicates panel. Changing the supplier clears the tax code tick and looks prices up again.
3. After the handoff, the item page lists one link per (supplier, project) pair and the skipped slips.
4. `proposal-facts.tsx:37` stops advising to split the file when the document is a delivery slip. The confirm card says the chosen supplier and project are defaults that can be changed per slip.

Unit tests:
- "một phiếu: không có tiêu đề phiếu, không có câu hỏi thêm so với trước"
- "đổi NCC của một phiếu: tra lại giá, bỏ dấu tick MST, phiếu khác giữ nguyên"
- "phiếu bỏ qua không chặn ghi"; "bỏ qua hết thì không ghi được"; "payload giữ đúng thứ tự khi có phiếu bỏ qua ở giữa"
- "hai phiếu in khác bên giao mà cùng NCC: một dấu tick; đổi NCC thì hết"
- "số tờ lệch: nêu các tờ chưa chép, cần một dấu tick"; "sửa phiếu 2 chỉ xóa dấu tick có phiếu 2"

### Phase 4. Switch the reader, documentation, release

**Modify:** `extract/delivery-extract-prompt.ts` (reader → v3 prompt, v3 JSON schema, union schema), `delivery-draft.test.ts` (prompt and schema assertions), `docs/user-guide/hop-tep-ai.md` (line 115 and §4b), `docs/system-architecture.md` (Hộp tệp AI section), `docs/project-changelog.md`.

Tests: "việc xếp trước khi đổi bản đọc trả kết quả v2 vẫn được nhận"; "schema gửi máy đọc chỉ có dạng nhiều phiếu"; and the full flow confirm → v3 result → review → commit with 3 slips. Then `npm run build` and a manual check on a local database with synthetic images.

### Effort

Size is new and changed lines, tests included. Time assumes an AI agent writes the code; it counts writing only (about four times the final text, for reading and rework) and leaves out test, build and review time, which I have not measured.

| Phase | Size | Agent writing time | Other time |
|---|---|---|---|
| 1 | about 450 lines | about 3 min | 5 reads, 24 to 42 s each in the earlier test, plus a person comparing them with the photos |
| 2 | about 750 lines | about 5 min | integration runs |
| 3 | about 800 lines | about 6 min | a person checking the page on a real screen |
| 4 | about 120 lines | about 2 min | deploy, then the owner's first photo |

## 5. Rollout and rollback

1. Before the release, the owner does not confirm any of the 16 waiting photos. Confirming one earlier reads it with v2, and an `extracted` file cannot be read again.
2. Deploy the ERP only. No worker deploy, no migration.
3. First photo: one of the hand-counted ones. Compare the ledger rows with the photo before confirming the rest.
4. The other 15 follow the normal flow. For the second photo of a pair, expect "đã ghi từ mục …" and skip those slips.
5. The photo already read with v2 (one slip of two): press **Bỏ**, upload again, confirm.
6. Tabs open during the deploy: either the old action id no longer exists (the Next.js docs say new builds usually create new ids) or the strict schema answers "Trang này đã cũ — tải lại trang". Nothing is written, but unsaved edits are lost.

**Rollback:** deploy the previous build. No data is reversed.
- Files already written keep a working link, because the root `supplierId` and `projectId` remain.
- The old build finds no root `slipKey` in new handoffs, so it loses the same-number warning for them. It still warns on equal rows.
- Files read with v3 but not yet written show "Không dựng được trang duyệt". They stay `extracted` and open again after the fix. The owner must not press "Giữ dạng tóm tắt" on them meanwhile.
- Rows written to a wrong slip are corrected in Vật tư ngày. `handoff.slips[].deliveryIds` gives the exact rows.

## 6. Risks

| Risk | Likelihood × impact | Signal | Response |
|---|---|---|---|
| Cells swapped between slips | Medium × High | Gate finds a value on the wrong slip; later, the owner corrects a date or number on a card | Gate blocks phase 2; afterwards, prompt fix and a new version |
| Slip number misread with no doubt reported | Medium × High | Two inbox rows with equal supplier, date, item and quantity, and numbers one digit apart | Read-only check after the 16 photos; if found, ask the owner to relax the "different numbers" rule |
| Owner leaves the default supplier or project | Medium × High | The printed-target tick appears; rows moved by hand later | Tick in Q3; if it is ticked without looking, start mixed photos with an empty supplier |
| `slipsSeen` mismatch too frequent, so it gets ticked blindly | High × Medium | Most photos need that tick | Prompt counts only sheets with readable slip text; repeat the gate |
| Too many `day` ticks because of old typed rows | Medium × Low | Several ticks per photo for dates up to 1 December | Expected for this batch; no change unless it continues with new photos |
| Long write with several suppliers | Low × Medium | Printed time in the 20-slip test above 30 s | Lower the line limit per write |
| Quote list makes the page heavy | Low × Low | Page data above about 1 MB | Load quotes only for the suppliers in use, through a guarded action |
| Read over 1 USD or 8 turns with many slips | Low × Medium | `readError` for budget or turns | Gate measures it; raise the limit only with a measured number |

## 7. Decided against

- **One schema with optional `slips`:** the model could return either shape, and every reader would need to handle both.
- **One child file per slip:** `storedPath` is unique (`schema.prisma:883`), and it means about 60 paid reads.
- **Writing slips one at a time:** breaks one click and the one-handoff rule.
- **Storing a normalised slip key:** fixes today's rule into the data. Raw numbers are already stored.
- **Reading the slip number from the row note:** people can edit notes; `deliveryIds` is exact.
- **Switching the supplier automatically from the printed name:** the contract says the confirmed one is the default, and printed names often match nothing.
- **Filling in a doubtful date with only a warning:** the contract wants it empty and blocking.
- **Teaching `parseSlipDate` or `parseNumberText` new forms:** other document types share them. The prompt handles both cases, and an unreadable cell still blocks.
- **Showing the photo inside the page:** outside the contract, and each view writes an audit row (`file/route.ts:49`). Position text and "Mở ảnh ↗" are enough to start.

## 8. Questions only the owner can answer

1. For typed rows with a different quantity on the same day, is one tick per item and day right, or should they only be displayed? This plan uses the tick, because it is the only guard against truckloads already typed as one sum.
2. Is one extra tick acceptable when slips print different suppliers or projects but are assigned to the same one?
3. Two unnumbered receipts in one photo with the same supplier, project, date, item and quantity: is a tick right, or are these normally two real shifts?
4. Can the owner hold the 16 waiting photos until the release, or are some urgent enough to type by hand now?

Not verified: `array_contains` on the nested handoff path, the number of quote rows in production, the write time for several suppliers, reading of rotated photos, and v3 cost and turns through the worker's CLI.
