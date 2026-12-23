# Candidate 3: one photo, many delivery slips

Paths are relative to the repo root. `HT/` means `lib/hop-tep-ai/`, `UI/` means `app/(app)/hop-tep-ai/[itemId]/`. Line numbers were read on 2026-12-22.

## 1. Design in brief

One file stays one inbox row, one detail read and one handoff. Inside it, everything that is per document today becomes per slip.

- **Read.** A v3 result holds `slipsSeen`, `slips[]` and `warnings`. Stored v2 results are wrapped as one slip when they are opened. The database value is never rewritten.
- **Draft.** Each slip goes through the existing `buildDeliveryDraft` on its own, so dates, number style, totals and VAT cannot leak between slips.
- **Review.** A photo shows one card per slip. A file with one slip shows today's page.
- **Commit.** One payload, one transaction, one click. The server refuses a payload that does not account for every slip in the stored result: each one is either written or listed as skipped. The original complaint was a slip that vanished silently, so this rule is enforced on the server and not only on the page.
- **Rollout.** The reader switches to v3 in the last code phase. Until then the new review and commit code runs on v2 results, and going back to v2 reading is a one-commit revert.

**The assumption it depends on most:** the model counts slips independently of copying them, so a missed slip shows up as `slipsSeen ≠ slips.length`. It fails first when a slip is neither counted nor copied. The numbers then agree and no software check can notice. Dense photos, overlapping slips and rotated photos are the likely places. The evidence is 14 whole slips in 3 photos, one run each, and the rotated photo has no result. Phase 4 therefore gates the switch on a reading test, and the page always prints "AI thấy N phiếu, chép được M" on a multi-slip photo.

**Second assumption:** the default supplier and project fit most slips. It already fails in the photo with 3 suppliers, so section 2.3 adds one check for it.

**Found while reading the code (not in the packet):** when no line has a printed date, `lineDates` searches the line *notes* for `dd/mm` (`HT/delivery-draft.ts:197-206`, `:221-231`). I ran that regex: the note "1/2 ca sáng" becomes 1 February and "đá 4/6" becomes 4 June. The v3 prompt moves trips, work content and second units into `note`, so reusing the function unchanged would write some slips on a wrong date. Section 2.1 switches the fallback off for v3.

## 2. Answers to the nine questions

### 2.1 Schema

A separate v3 schema. The CLI receives only v3. The zod schema used for ingest and review accepts v3 or v2.

```ts
// HT/extract/delivery-extract-schema.ts: v2 stays as is (it still parses stored v1 and v2 results)
export const MAX_SLIPS = 20;
export const slipUnsureSchema = z.object({
  field: z.enum(["date", "slipNumber", "name", "qty", "unit"]),
  line: z.number().int().positive().nullable(),        // 1-based; null = slip header
  note: z.string().max(160),
}).strict();
export const deliverySlipSchema = z.object({
  position: z.string().max(80),
  slipNumber: text(60), date: text(40), supplierName: text(200), supplierTaxCode: text(20),
  projectText: text(200), receiverName: text(120),
  lines: z.array(deliveryLineSchema).max(MAX_DELIVERY_LINES),
  subtotal: laterText(40), vatRate: laterText(40), vatAmount: laterText(40), totalAmount: text(40),
  unsure: z.array(slipUnsureSchema).max(8),
}).strict();
export const deliveryPhotoSchema = z.object({
  slipsSeen: z.number().int().nonnegative().max(99),
  slips: z.array(deliverySlipSchema).max(MAX_SLIPS),
  warnings: z.array(z.string().max(200)).max(10),
}).strict();
export const storedDeliverySchema = z.union([deliveryPhotoSchema, deliveryExtractSchema]);
export const DELIVERY_PHOTO_JSON_SCHEMA = z.toJSONSchema(deliveryPhotoSchema, { target: "draft-7" });

// HT/delivery-slips.ts (new, pure)
export interface DeliveryRead { slipsSeen: number | null; slips: DeliverySlipRead[]; warnings: string[]; fromNotes: boolean }
export function parseStoredDelivery(stored: unknown): DeliveryRead | null;   // v2: one slip, slipsSeen null, fromNotes true
```

- **Why a union for ingest.** `inbox-ingest.ts:49-50` validates with `reader.schema`, and each queued job carries its own JSON schema (`detail-read.ts:157-160`). A v2 job queued before the deploy and finished after it would otherwise count as `bad_output` and use up an attempt. I ran both shapes through zod: the union accepts v2 and v3 and rejects a mixture, the v3 JSON Schema has a plain `object` root, and it is 2,318 characters against 1,693 for v2.
- **Doubt is structured.** `date` holds the best reading, and an `unsure` entry with `field: "date"` holds the doubt. The enum stops notes about signatures, phone numbers and plates.
- **Doubtful date.** `parseStoredDelivery` keeps both values. The draft leaves `date` empty and carries `dateGuess: { iso, note }`. The page shows the doubt and a button "Dùng ngày dd/mm/yyyy". `delivery-vat-section.tsx:55-59` already uses this pattern for the invoice number. An empty date already blocks (`delivery-draft.ts:345`).
- **No note dates for v3.** `buildDeliveryDraft(x, items, today, { datesFromNotes = true } = {})`; v3 passes `false`. The default keeps v1 and v2 results unchanged.
- **"nửa".** `delivery-slips.ts` turns a quantity cell that is exactly "nửa", "½" or "1/2" into "0,5" before building the draft, and adds the warning "SL in «nửa» ở dòng 1 — đọc là 0,5". This is done in code because a unit test can hold it; a prompt rule cannot be held that way.
- **Zero readable slips.** `slips: []` is a valid read, so no attempt is lost. The page shows the count, the warnings, "AI không chép được phiếu nào — bỏ tệp rồi chụp lại, hoặc nhập tay", and the existing `KeepSummaryButton`.

### 2.2 Slip states

- Every slip that is not skipped must be ready before the single commit. `withInboxHandoff` allows one handoff per file (`handoff-tx.ts:90`), and partial writing would need a new status or a handoff that changes later.
- A slip is `ready`, `blocked` (its problems are listed) or `skipped`. Skipping can be undone until the write. If every slip is skipped the write button is blocked, and "Không ghi dòng — chỉ giữ tóm tắt" remains the way out.
- After the write, skipped slips are kept in `handoff.skipped[]`. The file's page lists them with position and number.
- To come back to a skipped slip, the owner types it by hand, or discards the file and uploads it again. Uploading alone is not enough: `inbox-upload.ts:44-47` returns the existing row for the same uploader and content unless that row is discarded. Discarding a written file keeps its ledger rows (`inbox-store.ts:108`), and its handoff still takes part in the duplicate check, because that query has no status filter (`delivery-duplicates.ts:88-97`). The guide will say this.

### 2.3 Supplier and project per slip

- The payload carries `supplierId` and `projectId` for each slip. They are checked in the transaction, under the locks: supplier not deleted, `assertProjectActive`, `assertPeriodOpen` for each distinct (supplier, project, date). `lockSuppliers` already sorts several ids (`period-lock.ts:48-54`).
- `confirmed` is not changed. It now means "document type plus the defaults chosen on the card". The handoff is the record of what was written. `deliveryTargetOf` (`delivery-commit.ts:87`) keeps its code and supplies the defaults.
- If the default supplier was deleted, the slip opens with no supplier and the owner picks another. Today that file has to be discarded.
- Changing a slip's supplier must not keep the old supplier's quote price. The page first calls `applyQuotePrice(line, [])`, which removes prefilled prices (`delivery-quote-prefill.ts:50-55`). It then loads the new supplier's quotes through a new action, `loadSlipQuotes(supplierId)`. Writing is blocked while they load. A stale price would also create an automatic quote for the wrong supplier (`delivery-lines-tx.ts:164`).
- **Check for a wrong default.** Today a printed tax code that differs from the supplier's needs a tick, but these slips rarely print a tax code. When the slips in one photo print different supplier names or different project texts, each slip still left at the default needs one tick on this sentence: "Phiếu in «…» / «…»; sẽ ghi cho … — …. Đúng." The tick is bound to the sentence, like `totalAck` (`delivery-review.tsx:49-50`). A slip whose supplier or project the owner changed by hand needs no tick for that part. This is the only gate the contract does not name. I include it because the change creates the risk: a debt booked to the wrong supplier. It is one pure function and can be removed alone (open question 1).

### 2.4 Duplicates

```ts
// HT/delivery-duplicates.ts
export interface DuplicateSlip {
  index: number; supplierId: number; projectId: number; slipNumber: string | null;
  numberDoubted: boolean;           // the AI doubted the number and the owner left it unchanged; computed on the server
  lines: readonly { itemId: number; qty: number; date: Date }[]; vatDate: Date | null;
}
export interface DeliveryDuplicate {
  key: string; kind: "slip" | "pair" | "row" | "vat" | "near";
  places: { slip: number; lines: number[] }[];        // replaces lineIndexes
  targetId: number; projectId: number | null; itemId: number | null; qty: string | null;
  date: string | null; amount: string | null; source: string;
}
export function findDeliveryDuplicates(client, fileId: number, slips: readonly DuplicateSlip[]): Promise<DeliveryDuplicate[]>;
```

| Key | Rule | Owner does |
|---|---|---|
| `slip:<file>:<n>` | Another file's handoff holds slip `n` with the same supplier and the same number, for any date and project. An old handoff counts as slip 0. | tick, or skip the slip |
| `pair:<i>-<j>` | Two slips in this payload with the same supplier and number. Also two slips whose numbers do not clearly differ and that share supplier, project, date, item and quantity on a line. One key per later slip `j`. | tick or skip |
| `row:<id>` | An existing ledger row with the same supplier, date, item and quantity, in the same project. If this slip has no usable number, in any project. | tick or skip |
| `near:<id>` | A row that did not come from the file box, same supplier, project, date and item, different quantity. | nothing; see below |
| `vat:<id>` | Unchanged rule, applied per slip. | tick |

- **Folding.** `row:` hits that belong to a slip already reported by `slip:` are dropped, using that handoff slip's `deliveryIds`. One repeated paper costs one tick, not one plus its line count.
- **Different numbers.** A `row:` hit is dropped when the row came from the file box, its slip number is known from the handoff, and the two numbers clearly differ. A doubted number never causes a drop. The number comes from the handoff and not from the line note, so an edited note cannot break it.
- **Old handoffs.** The query selects handoffs whose root `supplierId` matches, or whose `slips` contains `[{ supplierId }]`. Numbers are then compared in code from the stored raw `slipNumber`. Old `slipKey` values used a weaker rule, so comparing keys in SQL would miss "SỐ 0071" against "0071". `array_contains` exists in the generated Prisma types but nothing in this repo uses it yet **[UNVERIFIED at run time]**; the first integration test in phase 2 covers it, with a parameterised raw query as the fallback.
- **Hand-typed rows with another quantity.** The contract says they are *shown*, so they need no tick. The first click returns them in the list without a checkbox, the page adds their keys to `acks`, and the next click writes. The text gives the ledger quantity and the sum of the matching lines in this photo, because some of those rows add several truckloads together.
- **Under the lock.** The list is computed again. Any key without an ack aborts with `DUPLICATES_CHANGED`, as today (`delivery-commit.ts:147`).

**Ticks for a normal 5-slip photo** (one supplier, one site, different numbers): none, and one click. Each slip already recorded from another photo adds one tick or one skip. A count mismatch adds one tick. Hand-typed rows with another quantity add one extra click for the whole photo. In the 6-slip, 2-site photo, 3 slips get a new project and 3 need the wrong-default tick; no pair warning remains once the sites are right.

### 2.5 Slip number normalisation

New pure module `HT/slip-number.ts`: `slipNumberParts(raw): { letters: string; digits: string } | null` and `compareSlipNumbers(a, b): "same" | "different" | "unclear"`.

Fold accents and case, remove a leading label ("Số", "Số phiếu", "Phiếu số", "Phiếu", "No", "N°") when no letter follows it, then split into letters and digit groups. Leading zeros are removed inside each group, and groups stay separate. I ran the rule on these pairs:

| Pair | Result | Effect |
|---|---|---|
| "Số 0071" / "0071", "0071" / "71", "PX-0158" / " px-0158 " | same | `slip:` or `pair:` warning |
| "0071" / "0076", "PX-0158" / "PN-0158", "12/2026" / "122026" | different | no warning, also hides `row:` |
| "PX-0158" / "0158", no number | unclear | treated as unnumbered, so the `row:` rule still applies |

`slipKeyOf` (`delivery-duplicates.ts:51`) stays unchanged. It is used only for the root `slipKey`, so an older build can still match the first slip.

### 2.6 Totals, VAT and tax code

All per slip, because each slip is its own document. `totalWarning`, `vatProblems`, `taxCodeMismatch` and the choice of number style already work on one document's data. A slip's VAT row uses that slip's date, supplier and project. A wrapped v2 result behaves as today.

### 2.7 Limits

- 20 slips per file; the largest seen is 6 copied and 7 counted. 100 lines per slip in the reader.
- 100 lines per file at commit. This keeps the size that the existing test runs within the 60 s transaction (`hop-tep-ai-delivery.integration.test.ts:303-313`). How long that test really takes is **[UNVERIFIED]**; phase 2 records it, with 100 lines over 20 slips and 3 suppliers.
- Read budget unchanged: 1 USD, 8 turns, 5 minutes. The test reads took 24 to 42 s each. Cost under the worker's CLI is **[UNVERIFIED]**; phase 4 measures it.

### 2.8 UI shape

- **One slip:** today's layout, button text and problem sentence. No overview, no slip header, no skip button. The only addition is a small "Đổi" next to supplier and project.
- **Several slips:** an overview table comes first (number, position in the photo, slip number, date, supplier, project, state), each row linking to its card. The cards follow in the AI's order. A card header reads "Phiếu 3/6 · hàng dưới, ở giữa · số …" with "Mở tệp ↗" and "Bỏ qua phiếu này". The write button reads "Ghi 5 phiếu (9 dòng) vào sổ phiếu ngày".
- **Finding slip 3 of 6:** the AI's `position` text plus the file opened in a second tab.
- **Count mismatch:** one tick, with the AI's `warnings` listed directly under it, because the prompt asks for every uncopied slip to be named there.
- **Editing one slip** clears duplicate hits and ticks for that slip only. Today any edit clears them all (`delivery-review.tsx:70-73`), which would be costly with six slips.

### 2.9 Rollout

- **16 waiting photos** are still `proposed`. Nothing was read with v2, so they need no conversion. The owner confirms each one and v3 reads it.
- **The v2-read photo** holds one slip of two. `countDoubt` also fires when classify said "several documents" and the result has at most one slip, so this file needs the count tick and says to discard and upload again. The same rule gives v3 a second, independent signal.
- **Open tabs.** An old page sends the old payload. The Next docs say new deployments typically generate new action ids, so the call fails (`server-actions.md:174`, seen in search output). If the id still resolves, the new schema rejects the payload. I ran it: the first issue is the missing `slips` key, which carries "Trang đã cũ — tải lại trang rồi duyệt lại". Nothing is written either way.

## 3. Payload, result and handoff

```ts
// HT/delivery-commit-schema.ts (new, pure; lineSchema and vatSchema move here unchanged)
const slipSchema = z.object({
  index: z.number().int().nonnegative(), supplierId: id, projectId: id,
  date: isoDate("Chọn ngày của phiếu"), slipNumber: …, receiverName: …, lines: […], vat: vatSchema.nullable(),
}).strict();
export const deliveryCommitSchema = z.object({
  slips: z.array(slipSchema, { error: OLD_PAGE }).min(1, "Chọn ít nhất một phiếu để ghi").max(MAX_SLIPS),
  skipped: z.array(z.number().int().nonnegative()).max(MAX_SLIPS),
  countChecked: z.boolean(),
  acks: z.array(z.string().max(40)).max(MAX_DELIVERY_LINES * 4),
}).strict();   // superRefine: indexes unique across slips and skipped; at most 100 lines in total

export type DeliveryCommitResult =
  | { committed: true; slips: HandoffSlip[]; skipped: HandoffSkippedSlip[] }
  | { committed: false; duplicates: DeliveryDuplicate[] };

// HT/delivery-handoff.ts (new, pure). `type`, not `interface`, so it is assignable to Prisma's InputJsonValue
export type HandoffSlip = { index: number; supplierId: number; projectId: number; date: string;
  slipNumber: string | null; deliveryIds: number[]; vatTransactionId: number | null };
export type HandoffSkippedSlip = { index: number; slipNumber: string | null; position: string };
export function handoffSlips(handoff: unknown): { slips: HandoffSlip[]; skipped: HandoffSkippedSlip[] };  // old handoff: one slip
```

Stored handoff: `{ kind, supplierId, projectId, date, slipKey, slipNumber, vatTransactionId, deliveryIds, slips, skipped }`. The root fields are the first written slip, except `deliveryIds`, which lists every row. `handoffHref` (`inbox-queries.ts:67`) works unchanged.

**Server order:** file state → stored result parses → every index is in `slips` or `skipped` → count tick present when `countDoubt` is set → modules open → duplicate check → transaction (locks, suppliers, projects, periods, items, duplicates again, rows and VAT slip by slip). In a multi-slip file, errors start with "Phiếu 3: …" using the photo index, not the payload position.

### Callers of changed exports

| Export | Callers |
|---|---|
| `deliveryCommitSchema`, `DeliveryCommitPayload` (moved) | `inbox-service.ts:39,234`; `delivery-commit.ts:101`; `__tests__/delivery-commit-schema.test.ts:7` |
| `DeliveryCommitResult`, `commitDeliveryItem` | `inbox-service.ts:39,229,236-242` |
| `commitDeliverySlip` (payload and result shape) | `delivery-review.tsx:25,134`; `test/integration/hop-tep-ai-delivery.integration.test.ts` through its helpers `payload` (:91) and `multiDayPayload` (:116) |
| `findDeliveryDuplicates`, `DuplicateQuery` (replaced), `DeliveryDuplicate` | `delivery-commit.ts:33,84,116-147`; `delivery-review.tsx:31,59,339` |
| `getDeliveryReview`, `DeliveryReviewModel` | `page.tsx:14,83`; `delivery-review.tsx:33,41`; integration test :40,175,194,361,366 |
| `buildDeliveryDraft` (optional 4th argument) | `delivery-review-data.ts:12,49`; `delivery-draft.test.ts` (no edit needed) |
| `DELIVERY_READER.schema` / `.jsonSchema` / `.prompt` | `detail-read.ts:30,69,157-160`; `inbox-ingest.ts:49` |
| `DELIVERY_PROMPT_VERSION`, `buildDeliveryPrompt`, `DELIVERY_EXTRACT_JSON_SCHEMA` | `extract/delivery-extract-prompt.ts:13,41-43`; `delivery-draft.test.ts:8,10,340-370`; integration test :46,167 |
| `DeliveryVatState` (moves to `HT/delivery-slip-state.ts` as `SlipVatState`) | `delivery-vat-section.tsx:13-27`; `delivery-review.tsx:34,53,96` |
| `OwnerCardModel` (one added field) | `page.tsx:9`; `confirm-card.tsx:13` |

`INBOX_NOTE_PREFIX`, `slipKeyOf`, `deliveryTargetOf`, `payloadErrorMessage` and the shared helpers in `delivery-draft.ts` do not change, so their importers in other modules are untouched.

## 4. Phases

Sequential, one branch, released together after phase 5. Each phase leaves the checks green. Between phases 2 and 3 the page has no count tick yet, so only the one v2 file flagged in 2.9 cannot be written; that state is never deployed. Every phase ends with `npx tsc --noEmit`, `npm run lint` and `npm run test`; phases 2 to 4 add `npm run test:integration`. That suite needs a temporary local Postgres and refuses ports 5433 and 5434 (integration test :16-18).

### Phase 1: schema, slips, slip numbers (pure code; blocked by nothing)

- **Create:** `HT/delivery-slips.ts` (`parseStoredDelivery`, `buildSlipDrafts`, `countDoubt`, `defaultPlaceQuestion`), `HT/slip-number.ts`, `HT/__tests__/delivery-slips.test.ts`, `HT/__tests__/slip-number.test.ts`.
- **Modify:** `HT/extract/delivery-extract-schema.ts` (add v3), `HT/delivery-draft.ts` (the `datesFromNotes` option only), `HT/extract/delivery-extract-prompt.ts` (`schema: storedDeliverySchema`; prompt and `jsonSchema` stay v2).
- **Types:** `DeliverySlipDraft extends DeliveryDraft { index; position; printedProjectText; dateGuess; unsure }`.
- **Tests:**
  - v2 đã lưu: một phiếu, bản nháp bằng đúng `buildDeliveryDraft(v2)`
  - v1 đã lưu: ngày trong ghi chú vẫn điền ngày dòng
  - v3: ghi chú «1/2 ca», «đá 4/6» không thành ngày
  - v3: bảng kê 11 dòng nhiều ngày ra đúng ngày như v2, vẫn là một phiếu
  - ngày có nghi ngờ để trống, giữ gợi ý; phiếu 2 không có ngày không lấy ngày phiếu 1
  - kiểu số chọn riêng từng phiếu; «nửa» thành 0,5 kèm cảnh báo
  - `countDoubt`: 4/4 không hỏi, 7/4 hỏi, v2 kèm cờ nhiều tài liệu hỏi, v2 thường không hỏi
  - 0 phiếu hợp lệ; 21 phiếu và `field` lạ bị từ chối; every row of the table in 2.5
- **Done when** `delivery-draft.test.ts` passes with no edit.

### Phase 2: duplicates, commit, handoff (blocked by 1)

- **Create:** `HT/delivery-commit-schema.ts`, `HT/delivery-handoff.ts`, `HT/__tests__/delivery-handoff.test.ts`.
- **Modify:** `HT/delivery-commit.ts`, `HT/delivery-duplicates.ts`, `HT/inbox-service.ts` (revalidate every written supplier), `UI/delivery-review.tsx` (send one slip in the new payload, read `places`), `HT/__tests__/delivery-commit-schema.test.ts`, the integration test, `test/helpers/hop-tep-ai-world.ts` (a second supplier).
- **Steps:** move the schema and add the checks; write `handoffSlips`; rewrite the duplicate search as one row query, one handoff query and one VAT query, with the rules in code; loop the transaction over slips; adapt the one-slip page so it keeps working.
- **Integration tests, existing:** keep all of them. Only the helpers, the key `slip:<id>:0`, the result shape and the deleted-supplier message change.
- **Integration tests, new:**
  - 4 phiếu, 3 NCC, 3 ngày: mỗi dòng đúng NCC, công trình, ngày, số phiếu
  - thiếu một chỉ số phiếu trong payload: từ chối, không ghi gì
  - `slipsSeen` lệch mà chưa tick: từ chối; tick rồi ghi được
  - bỏ qua một phiếu: không ghi, có trong `handoff.skipped`
  - kỳ đã ký của phiếu 3 chặn cả ảnh, câu lỗi nêu phiếu 3
  - cùng số ở ảnh khác, khác ngày và khác công trình: một cảnh báo `slip:`, không kèm `row:`
  - bàn giao cũ (JSON gốc, «SỐ 0071») khớp «0071»
  - khác số, cùng ngày, cùng SL: không cảnh báo; số bị AI nghi ngờ thì vẫn cảnh báo `row:`
  - phiếu không số ở công trình khác: cảnh báo `row:`
  - hai phiếu cùng số trong một ảnh: `pair:`; hai phiếu ca máy khác công trình: không cảnh báo
  - dòng nhập tay khác SL: trả `near:`, lần bấm sau ghi được
  - payload trang cũ bị từ chối với câu "Trang đã cũ"
  - 100 dòng / 20 phiếu / 3 NCC trong giới hạn; dòng trùng ghi chen dưới khóa của NCC thứ hai bị phát hiện

### Phase 3: review page (blocked by 2)

- **Create:** `HT/delivery-slip-state.ts` (pure: initial state, edits, problems, payload, clearing one slip's hits), `HT/__tests__/delivery-slip-state.test.ts`, `UI/delivery-slip-card.tsx`, `UI/delivery-slip-lines-table.tsx`, `UI/delivery-slip-overview.tsx`, `UI/delivery-duplicates-panel.tsx`, `UI/delivery-handoff-slips.tsx`.
- **Modify:** `HT/delivery-review-data.ts`, `HT/inbox-service.ts` (`loadSlipQuotes`, with the same owner guard as the other actions), `HT/inbox-queries.ts` (`deliverySlips` on the card), `UI/delivery-review.tsx` (state and submit only, under 200 lines), `UI/delivery-vat-section.tsx`, `UI/page.tsx`, `UI/confirm-card.tsx` (one sentence: the choices are defaults for every slip in the photo).
- **Model:** `{ itemId; slipsSeen; countDoubt; warnings; slips: DeliverySlipDraft[]; defaults: { supplierId: number | null; projectId: number | null }; suppliers; projects; items; quotes: SlipQuote[] }`, where `quotes` belongs to the default supplier.
- **Written-file page:** each recorded slip with its number, date, supplier and link, then the skipped ones.
- **Unit tests:**
  - một phiếu: vấn đề và payload giống trang cũ
  - đổi NCC gỡ ngay giá báo giá cũ, giữ giá in và giá gõ tay
  - đổi NCC phải tick lại MST và câu nơi ghi
  - sửa phiếu 2 chỉ xóa cảnh báo của phiếu 2; bỏ qua rồi khôi phục giữ bản sửa
  - bỏ qua hết thì không ghi được; đang tải báo giá thì chưa ghi được
- **Integration tests:** review của v2 đã lưu, v3 bốn phiếu và 0 phiếu; NCC mặc định đã xóa vẫn mở được; nhân viên gọi `loadSlipQuotes` bị từ chối.
- **By hand** on a local database with synthetic slips: one slip, six slips, zero slips, and a phone-width screen.

### Phase 4: v3 prompt, reading gate, switch (blocked by 3)

- **Modify:** `HT/extract/delivery-extract-prompt.ts` (prompt, `DELIVERY_PHOTO_JSON_SCHEMA`, version `hop-tep-ai-delivery-v3`), `UI/proposal-facts.tsx:37` ("cân nhắc tách tệp" is wrong advice for delivery slips now; other types keep it), the prompt tests in `delivery-draft.test.ts:340-370`.
- **Prompt changes from the draft:** `unsure` as objects, limited to the five fields; a doubtful date gives its best reading plus an `unsure` entry; `warnings` names every slip counted but not copied; at most 20 slips and 100 lines; for a PDF, `position` names the page.
- **Reading gate, before the switch is committed.** Run the final prompt through the CLI with `buildClaudeArgs` (`scripts/ai-worker/worker-core.mjs:90-98`) on photos A to E plus five more waiting photos, two runs each. Images and results stay outside the repository. Pass conditions:
  - every whole slip is copied and nothing is invented;
  - no slip is missing from both the count and the copies;
  - every date is right or marked doubtful;
  - the statement stays one slip with 11 lines;
  - each run stays under 1 USD, 8 turns and 5 minutes.
- **Tests:** JSON Schema gốc là object, không có `anyOf`; prompt v3 có đủ quy tắc; việc v2 xếp trước, kết quả về sau khi đổi máy đọc vẫn nhận được.

### Phase 5: documents and release (blocked by 4)

- **Modify:** `docs/user-guide/hop-tep-ai.md` (§4 table row and §4b), `docs/system-architecture.md:322`, `docs/project-changelog.md`.
- **Release:** manual backup, build, `up -d --no-build` (`docs/operations/deploy.md`). There is no migration. The owner confirms one multi-slip photo first and compares every row with the paper, then the rest.

## 5. Risks, rollout and rollback

| Risk | L × I | Signal | Response |
|---|---|---|---|
| A slip is neither counted nor copied | M × H | The owner counts more slips than the header prints | Discard and re-read; add the photo to the gate set; revert the reader switch if it happens twice in the 16 photos |
| Slip booked to the default supplier or site by mistake | M × H | A row's supplier or project differs from the paper; monthly reconciliation is off | The tick in 2.3; correct the row on the daily slip page |
| Date read wrong with no doubt marked | M × H | Wrong date in the first supervised photos | Date shown in the overview and existing year warning; tighten the prompt and rerun the gate |
| Slip number misread without doubt, so a true repeat is not warned | L × H | Two rows with the same date, item and quantity and close numbers | Delete one row. The contract says different numbers do not warn, so this risk is accepted |
| Too many ticks, so the owner ticks without reading | M × M | Every photo needs more than about 3 ticks | Drop the 2.3 tick for project text first, because handwriting varies most there |
| Reload loses edits on six slips, for example after adding an item | M × M | The owner reports lost work | Guide says to add items first; a draft store would be a separate request |
| One over-long field fails the whole photo | L × M | `readError` on a multi-slip photo | Three attempts exist; raise the limit that failed |
| Transaction too slow with many suppliers | L × M | `commit_failed` audit rows mentioning a timeout | Lower the per-file line cap |

**Rollback, cheapest first**

1. Revert the phase 4 switch and redeploy. New reads are v2; stored v3 files stay reviewable.
2. Go back to the previous image. Unwritten v3 files show "Không dựng được trang duyệt" (`page.tsx:141-152`) and cannot be written. Written multi-slip files keep working links through the root fields. The old duplicate check then sees only the first slip of each multi-slip file, so no slips should be approved until the new image is back.
3. Written rows are ordinary ledger rows, corrected on the daily slip page. Never restore a dump for this.

## 6. Decided against

- **Child files, one per slip:** `storedPath` is unique, and it would cost about 60 reads and 60 confirmations.
- **One flat line list with a slip column:** `lineDates` fills an undated line from the line above, which would carry one slip's date into the next.
- **Writing slips one at a time:** it breaks "one click" and the one-handoff rule, and it leaves half-written files.
- **Converting stored v2 results:** it changes production data for no gain; wrapping on read is enough.
- **One schema with optional `slips`:** the CLI could then return either shape, and an empty header would look valid.
- **Showing the photo inside the page:** not in the contract, and every load would add a `view` audit row (`file/route.ts:49`).
- **Picking the supplier automatically from the printed name:** the contract says the card's choice is the default, and printed trade names usually match nothing.
- **A tick for hand-typed rows with another quantity:** the contract says "shown".
- **Applying one item choice to every slip:** useful for machine hire, but not requested.

## 7. Effort

This assumes a coding agent does phases 1 to 4 and writes the documents. The figures are the agent's working time, derived from the amount of code and tests. They leave out command run time, because the integration suite and the image build were not timed.

| Phase | Size | Agent time |
|---|---|---|
| 1 | about 450 lines, 2 new test files | 5 min |
| 2 | about 900 lines, 14 new integration cases | 10 to 15 min |
| 3 | about 900 lines, 7 new files | 10 to 15 min |
| 4 | about 150 lines, plus 20 photo reads at 24 to 42 s each (8 to 14 min) | 15 to 20 min |
| 5 | about 80 lines of documents | 5 min, plus build and backup |

The owner's own time (supervising the first photo, then approving the rest) is not estimated. Phase 2 carries the most risk and deserves its own review before phase 3.

## 8. Questions only the owner can answer

1. In a photo with several suppliers or sites, is one confirmation tick acceptable for each slip left at the default? Without it, a slip can be booked to the wrong supplier with no warning.
2. For hand-typed rows with a different quantity, is it enough to show them and ask for a second click, or should each need a tick?
3. Should rows imported from Excel be shown in that comparison as well? This plan includes them, because they also came from hand-kept books.
4. Do photos ever show two carbon copies of the same slip? If so, they appear as two slips, and an unnumbered pair is caught only when supplier, site, date, item and quantity all match.
