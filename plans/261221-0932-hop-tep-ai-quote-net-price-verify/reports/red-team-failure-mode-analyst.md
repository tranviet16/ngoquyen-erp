# Red team: Failure Mode Analyst (with Fact Checker and Contract Verifier)

Plan: `plans/261221-0932-hop-tep-ai-quote-net-price-verify/` (plan.md, phase-01..03). Contract: `plans/reports/brainstorm-261221-1625-hop-tep-ai-quote-net-price-verify.md`. Reviewed 2026-12-21 against `main` @ cce3a6b. Nothing was run against any database.

## Finding 1: Two BigInt paths can still throw while rendering and crash the whole app shell
- **Severity:** High
- **Location:** Phase 1, section "Tasks & Steps", step 4 (the `quoteLineWarnings` and `amountBasisPrice` bullets) and section "Design" (`quoteAmountMatches` and `preVatUnitPrice(..., per)` are exported with no guard of their own)
- **Flaw:** The plan places the "usable number" guard (`ok(n) && n >= 0 && n < MAX_CHECK_NUMBER`) only inside `quoteLineCheck`. Two other paths call the BigInt code without that guard:
  - (a) The new gross warning calls `!quoteAmountMatches(qty, price, 0, amount)` "khi A dùng được". The plan states no range guard for G, SL or ĐG on that path, and today's gross branch only filters NaN (`ok()`).
  - (b) `amountBasisPrice` passes `qty` as `per`. `scaled(qty)` is 0 for any 0 < SL < 5e-7, which makes the denominator 0n.

  T21 tests only an oversized **A**.
- **Failure scenario:**
  - The AI copies a Thành tiền cell with 22 or more digits (for example two numbers run together): G = 1e21. `quoteLineWarnings` then runs in `PriceQuoteLineRow` on every render. `scaled(1e21)` calls `(1e21).toFixed(6)`, which returns `"1e+21"`, and `BigInt("1e+21")` throws SyntaxError.
  - Or SL reads as "0,0000001", the line is Lệch, and the button label renders `amountBasisPrice(...)`. `(TWO*num + den) / (TWO*den)` with den = 0n throws RangeError.
  - Either way there is no route `error.tsx`, so `app/global-error.tsx` replaces the whole app. Reloading throws again, because the extraction is stored. That file can never be reviewed. Re-uploading gives the same AI text.
- **Evidence:**
  - Unguarded scaling: `lib/hop-tep-ai/price-quote-draft.ts:187-190` (`n.toFixed(6).split(".")` then `BigInt(int)`).
  - Today's gross guard only filters NaN: `price-quote-draft.ts:123`.
  - The parser accepts these inputs: `lib/du-an/dt-hd-tt/invoice-pdf/parse-vn-number.ts:18` (plain `^\d+(,\d+)?$`) and `:55` (only `Number.isFinite`).
  - Render call site: `app/(app)/hop-tep-ai/[itemId]/price-quote-line-row.tsx:33`.
  - The only error boundary is `app/global-error.tsx`.
  - Verified with node: `(1e21).toFixed(6)` = `"1e+21"`, `BigInt('1e+21')` throws SyntaxError, `(0.0000001).toFixed(6)` = `"0.000000"`, and `1n/0n` throws RangeError.
  - Plan text: "chặn hai bẫy của `scaled()` … làm BigInt ném lỗi và sập trang" (phase-01, step 4). The guard is stated for `quoteLineCheck` only.
- **Suggested fix:**
  - Put the guard inside the leaf functions. `quoteAmountMatches` returns `true` (no warning) or `false` for any argument that is negative, at or above `MAX_CHECK_NUMBER`, or not finite. `preVatUnitPrice` returns null (or the caller skips it) when `scaled(per) === 0n`.
  - Treat SL as usable only when `scaled(qty) > 0`, for example by requiring at most 3 decimals like `quoteLineQuantity`.
  - Add T21-style cases for an oversized G, SL and ĐG on the warning path and for a tiny SL on the Lệch button path.

## Finding 2: The new DB lookup behind success criterion 1 has no test, and one parser test cannot be reached through the DB
- **Severity:** High
- **Location:** Phase 2, section "Tasks & Steps" step 3 and section "Verification"; Phase 3, section "Verification" (integration command)
- **Flaw:** None of the selection rules in `getPriceQuoteReview` has a test:
  - the `deletedAt: null` filter
  - the `startsWith: INBOX_NOTE_PREFIX` filter
  - the `createdAt desc, id desc` order
  - "dòng mới nhất không đọc được → `lastVat: null`, không lùi về dòng cũ hơn"
  - the Date → `yyyy-mm-dd` mapping

  Unit tests cover only `quoteNoteVat` and `vatSuggestion`. Phase 3 runs the existing integration file, which never asserts `lastVat`. The NFD round-trip case in step 1 tests a path the DB never feeds: Prisma `startsWith` becomes a byte-exact `LIKE` on the NFC prefix, so a whole-note-NFD row is filtered out in SQL before `normalize("NFC")` runs.
- **Failure scenario:** The implementer writes `orderBy: { createdAt: "asc" }`, drops `deletedAt`, or falls back to an older row when the newest is unreadable. All unit tests stay green and `tsc` passes. On production, tệp #11/#12/#13 then show no button, or a button built from a deleted (wrong-VAT) row. Success criterion 1 fails, or a deleted wrong rate gets one-clicked into new quotes. Per project history, integration tests are often left unrun, and the only DB check the plan has is the production SQL in Finding 3, which cannot run as written.
- **Evidence:**
  - Producer: `lib/hop-tep-ai/price-quote-review-data.ts:47-58`.
  - The integration file already commits real AI notes for two files, one at 8% and one "chưa gồm VAT": `test/integration/hop-tep-ai-price-quote.integration.test.ts:306` and `:343`. It also seeds plain quotes at `:347-350`, and `reviewOf` is at `:133-137`. No assertion touches `lastVat`.
  - Prefix: `lib/hop-tep-ai/delivery-duplicates.ts:18`.
- **Suggested fix:** Add a `lastVat` block to `hop-tep-ai-price-quote.integration.test.ts`:
  - after the first commit, `reviewOf(second)` returns `{ inboxItemId: first, vat: 8%, effectiveFrom: "2026-11-23" }`;
  - after soft-deleting those rows it falls back to the previous row;
  - with a newer "(sửa tay)" note it returns null;
  - a newer "Tự tạo từ phiếu ngày" row is ignored.

  Make running this file a release gate. Drop the NFD case, or move it to a pure parser test with a comment that the DB filter is NFC-exact.

## Finding 3: The Phase 2 production check cannot run as written and breaks the project's own rule against probing production
- **Severity:** Medium
- **Location:** Phase 2, section "Verification", bullet 2
- **Flaw:**
  - `docker exec ngoquyen-bansao-pg psql` passes no `-U` or `-d`. `docker exec` runs as root and psql falls back to the OS user, so the connection is refused with role "root" (the image reads `POSTGRES_USER` only at init).
  - The SQL nests double quotes inside single quotes and contains Vietnamese, sent through PowerShell 5.1 or Git Bash. The planner's own memory records that inline `-c` with nested quotes "returned nothing", and that PowerShell mangles UTF-8 Vietnamese.
  - The container is the live production DB, and the same memory says "Never probe the bansao/prod containers".
- **Failure scenario:** The check errors out. Or worse, the `LIKE 'Hộp tệp AI #%'` pattern arrives mangled, matches 0 rows, and the implementer concludes there is no suggestion source (or "fixes" the query). Either way the plan's only DB-level confirmation of criterion 1 never happens before deploy.
- **Evidence:**
  - `docker ps`: `ngoquyen-bansao-pg 127.0.0.1:5433->5432` and `ngoquyen-prod-erp 127.0.0.1:3001`.
  - The compose file wires production to it: `.claude/worktrees/funny-wright-97fe43/docker/docker-compose.erp-vietpc.yml:3,30`.
  - `.claude/agent-memory/ak-engineer-kongming/reference_dev-postgres-collation-and-probing.md`: the working recipe pipes SQL via stdin with `-U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}"`, and says "Never probe the bansao/prod containers".
- **Suggested fix:** Replace it with the integration test from Finding 2. If a check on real data is wanted, run it on the dev copy (`ngoquyen-dev-pg`, 5434) with the stdin recipe, or hand the exact command to the owner to run on production.

## Finding 4: `pnpm install` uses a seven-month-old lockfile, so local gates run a different dependency tree from CI and production
- **Severity:** Medium
- **Location:** Phase 1, section "Verification" bullet 1; Phase 3, section "Verification" bullet 1
- **Flaw:** CI and both Dockerfiles install with `npm ci` from `package-lock.json`. `pnpm-lock.yaml` has not been touched since 2026-05-16 and pins `next` 16.2.4, while `package.json` and `package-lock.json` have 16.2.10 (both last changed 2026-12-01).
- **Failure scenario:** `pnpm install` sees the specifier mismatch:
  - Locally, it re-resolves every caret range and rewrites `pnpm-lock.yaml`. That large unrelated diff then lands in the plan's "một PR", and `tsc`, lint and vitest pass on a different Next, Vitest or TypeScript than CI and the image.
  - With `CI=true`, it fails with an outdated-lockfile error and blocks all verification.

  `AGENTS.md` also requires reading `node_modules/next/dist/docs/`, and the wrong Next version would be installed for that.
- **Evidence:**
  - `pnpm-lock.yaml:68-70` (`specifier: 16.2.4`); `package-lock.json:11670-11671` (`"version": "16.2.10"`).
  - `git log -1`: `pnpm-lock.yaml` f02999b 2026-05-16; `package.json` and `package-lock.json` 4914db9 2026-12-01.
  - `.github/workflows/test.yml:28,68,75` (`npm ci`, `npm run test`); `Dockerfile.prod:9-12` and `docker/Dockerfile:6-16` (`npm ci`).
- **Suggested fix:** Verify with `npm ci`, `npx tsc --noEmit`, `npm run lint`, `npm run test` and `npm run test:integration`. Do not commit lockfile changes in this PR.

## Finding 5: Buttons show VAT-inclusive numbers next to a pre-VAT input, which invites typing in a price that gets taxed twice
- **Severity:** Medium
- **Location:** Phase 3, section "Tasks & Steps" step 3 (Lệch buttons); Phase 3, section "Risks" bullet 3
- **Flaw:** In the cell headed "Giá ghi (trước VAT)", the plan puts buttons labelled with as-printed (VAT-inclusive) figures ("Theo thành tiền in ÷ SL: 77.778"). After a click, the input next to them shows a different number (72.016). The only guard against double VAT is T12, and T12 tests the code path, not what a person does in the UI.
- **Failure scenario:**
  1. The owner clicks "Theo thành tiền in ÷ SL: 77.778" and the input shows 72.016.
  2. Reading that as "the click didn't take", the owner types 77.778.
  3. `priceEdit` wins verbatim and is no longer recomputed when VAT changes. It is saved as the pre-VAT price.
  4. Every later delivery slip for that supplier and item is prefilled 8% too high, and VAT is added on top. This is exactly the propagation the contract says to prevent.
- **Evidence:**
  - Plan: "Số trên nút là số như in (chưa trừ VAT) … ô nhập bên cạnh luôn là giá ghi trước VAT" (phase-03 step 3).
  - Header: `price-quote-review.tsx:205`. `priceEdit` wins: `price-quote-draft.ts:213`.
  - Prefill copies `quote.unitPrice` into the slip: `lib/hop-tep-ai/delivery-quote-prefill.ts:53`.
  - Contract: brainstorm lines 22 and 51 ("quên bước này là tính thuế hai lần khi tự điền phiếu ngày").
- **Suggested fix:** Once a rate is chosen, label each button with both numbers ("như in 77.778 → ghi 72.016"). Add a non-blocking warning when `priceEdit` equals ĐG×(1−CK) or A÷SL while `vat.included && rate > 0` ("giá gõ bằng giá như in — đã trừ VAT chưa?").

## Finding 6: The suggestion keeps offering a VAT rate the owner already corrected in place
- **Severity:** Medium
- **Location:** Phase 2, section "Tasks & Steps" step 3 (source row selection) and section "Risks" bullets 1-2
- **Flaw:** The suggestion is read only from the note of the newest AI row, ordered by `createdAt`. The documented way to fix a wrong quote after handoff is to edit or delete it on the supplier's Báo giá page. `updatePriceQuote` rewrites `unitPrice` but keeps `createdAt`, and the note only changes if the user rewrites it. A handed-off file cannot be reviewed again. The Risks section covers only "note edited → no suggestion (không sai giá)", not "prices corrected, note left alone → wrong suggestion persists".
- **Failure scenario:**
  1. Tệp #11 is one-clicked at 8%.
  2. The supplier confirms 10%. The owner corrects the 18 prices in place on the Báo giá page, and the notes still say "đã gồm VAT 8%".
  3. Opening tệp #12 offers "Lần trước với NCC này: 8% (tệp #11, …)". One click repeats the wrong rate, and it spreads to delivery-slip prefill. The source label does not help, because tệp #11 really was saved at 8%.
- **Evidence:**
  - `lib/vat-tu-ncc/price-quote-service.ts:41-57`: the update writes `unitPrice` and `note: data.note`, and `createdAt` is untouched.
  - `docs/user-guide/hop-tep-ai.md:225`: "sửa hay xóa giá ở đó như giá nhập tay".
  - Re-commit is blocked: `lib/hop-tep-ai/price-quote-commit.ts:186` (`status !== "extracted" || handoff !== null` → `HANDOFF_STALE`).
  - Plan: "Sắp theo `createdAt` (quyết định gần nhất của chủ)".
- **Suggested fix:** Recompute `preVatUnitPrice(P, d, N)` from the row's own note ("giá in P, CK d%, … N%") and compare it with the stored `unitPrice`. When they differ, append "(giá đã sửa sau khi ghi — kiểm lại thuế suất)" to the label, or show text instead of a button. Add a test for this.

## Finding 7: The rollout ignores old browser tabs; after a rebuild their submit fails and the in-browser draft is lost
- **Severity:** Medium
- **Location:** plan.md, section "Risks" (rollback line) and Overview ("không đổi payload"); Phase 3, section "Verification" (post-deploy bullet)
- **Flaw:** The plan argues compatibility only through the unchanged `.strict()` payload. In this Next.js version, Server Action IDs change on every build, and `next.config.ts` sets no `deploymentId`. So an old tab's `commitPriceQuote` call is not "old rules accepted by the server". It is "Failed to find Server Action". The review draft (item picks, unit confirmations, acks, VAT choice) lives only in the browser. The submit runs inside `start(async () => …)` without a try/catch, and the only error boundary is `global-error.tsx`.
- **Failure scenario:** Tệp #11/#12/#13 are exactly the files the owner is reviewing now. If the container is rebuilt while one is open with 50+ lines of item choices, clicking "Ghi vào Báo giá" throws, the app shell is replaced by the global error page, and all of that work is lost.
- **Evidence:**
  - `app/(app)/hop-tep-ai/[itemId]/price-quote-review.tsx:7` ("Bản đang sửa chỉ nằm ở trình duyệt") and `:119-123` (no catch around `await commitPriceQuote`).
  - `next.config.ts:39` has `serverActions` and no `deploymentId`.
  - `app/global-error.tsx` is the only boundary.
  - Next.js docs say action IDs change between builds and a stale tab hits "Failed to find Server Action".
- **Suggested fix:** Add a rollout step: deploy only when no quote review is open, or tell the owner to finish or reload open review tabs first. Catching the action error in `submit()` and showing "tải lại trang" is optional hardening.

## Finding 8: The Phase 3 manual dev check cannot produce a review page, so the Lệch-row criterion has no pre-deploy check in the UI
- **Severity:** Medium
- **Location:** Phase 3, section "Verification", bullet 3 (manual on dev)
- **Flaw:**
  - Price-quote detail reads run through the `cli` worker on the owner's Claude seat, watching the **production** spool. `api` mode is "invoices only".
  - Uploading a copy of `báo giá ngô quyền 15.12.xlsx` to a dev app on 5434 queues a job that nothing processes, so no review page appears.
  - The step also says "mở trang duyệt không ghi gì" while starting with an upload, which writes inbox rows and files.
  - It needs a dev supplier that already has an AI-noted quote, and the plan does not say how to set that up.
- **Failure scenario:** The implementer cannot run the step and skips it. Contract criterion 4 ("Giá ghi trống, hiện đủ hai số và hai nút; … đổi thuế suất thì giá đổi theo") and the banner and suggestion UI ship with only pure-function tests. The post-deploy check covers only criterion 1, read-only on production.
- **Evidence:**
  - `docs/operations/ai-worker.md:8-11`: `cli` is the worker plus spool, and `api` is "Fallback, invoices only".
  - `docs/operations/ai-worker.md:29`: production spool path.
  - The integration test drives reads through a spool queue directory: `test/integration/hop-tep-ai-price-quote.integration.test.ts:131` (`queueDir`).
- **Suggested fix:** Seed the dev DB directly:
  - copy tệp #11's `extraction` and `confirmed` JSON into a dev `ai_inbox_files` row with `status = 'extracted'`, plus a second row with one doctored `amountAfterDiscount`;
  - insert one dev `supplier_price_quotes` row with an AI-format note for the supplier;
  - then run the UI steps. Or add a component test for the Lệch cell.

### Verification Results

Tier: Standard. Claims checked: 46. Verified: 38. Failed: 4. Unverified: 4.

**Verified (selection):**
- Draft line map: `QuoteDraftLine` 45-66, `discountOf` 112-115, `arithmetic` 118-127, `scoreLines` 140-150, `SCALE`/`scaled`/`preVatUnitPrice` 182-200, `computedQuotePrice` 203-209, `quotePriceText` 212-216, `quotePriceValue` 219-222, `quoteLineProblems` 233-255, `quoteLineWarnings` 258-271 (net at 269), `quoteTotalWarning` 274-286, line build 347-350, header 6-7, 354 lines.
- Draft test lines 9-10, 64-73, 77-78, 121-137, 139-157, 160-168.
- Commit: server regex `price-quote-commit.ts:73`; `quoteNote` 174-181 (server-only); payload built field by field at `price-quote-review.tsx:107-118` against `.strict()` at `price-quote-commit.ts:76,87`, so `priceBasis` cannot leak.
- Notes: `NOTE_NAME_END` `quote-document-lines.ts:24`; `INBOX_NOTE_PREFIX` `delivery-duplicates.ts:18`; `autoQuoteNote` `auto-quote-sync.ts:29`; the note format is unchanged since c296019 (2026-12-03), so the parser matches tệp #4 notes. Only three writers create `supplier_price_quotes` rows, and only the inbox commit writes the prefix.
- Schema and data file: `createdAt`, `deletedAt` and `@@index([supplierId, itemId, effectiveFrom])` at `schema.prisma:1153-1170`; `review-data` `Promise.all` at 47-51.
- Tests and docs: `quote-document-lines.test.ts` mock at line 8 and `quoteNote` import at line 10; review.tsx and line-row.tsx line ranges; docs §4e at 192-227; changelog `[Unreleased]` at line 5; vitest project `unit`; no typecheck script; the risk manifest covers only routes and actions (no new entries needed).
- Arithmetic: T1, T4-T9, T11, T12, T15, T16 and T22 recomputed by hand. The float trap 1681.0000000000002 was confirmed with node.

**Failed:**
1. Phase 1 step 4: "chặn hai bẫy của `scaled()` … sập trang". The guard does not cover the gross-warning path or the `per = qty` path (Finding 1).
2. Phase 1 Verification: `pnpm install` does not reproduce the CI and production dependency set (stale `pnpm-lock.yaml`: next 16.2.4 against 16.2.10; Finding 4).
3. Phase 2 Verification: the production SQL cannot run as written (no `-U`/`-d`, quoting and encoding problems, production container; Finding 3).
4. Phase 3 Verification: the dev manual upload flow cannot produce a review page (no dev worker, `api` mode is invoices only; Finding 8).

**Unverified:**
- Production contents: the newest AI row for supplier 102 is tệp #4 at 8%.
- Tệp #11 has 18 lines with `vatIncluded = yes`.
- The NQ 204/2025/QH15 end date (external source, decision pending with the user).
- That the bansao container has no `PGUSER` set (the role-"root" failure is inferred).

**Interface consumers:**

| Interface change | Consumers (file:line) | Plan accounts? |
|---|---|---|
| `QuoteDraftLine.priceBasis` (new required field) | Built at `price-quote-draft.ts:347-350`. Spread, so kept: `price-quote-review.tsx:40,59-64,65-68,75-81`. Patched: `price-quote-line-row.tsx:21,27`. Carried unused through the server: `price-quote-commit.ts:141,174,195`. Narrow `Pick` types: `quote-document-lines.ts:26,73,102`, `quote-document-backfill.ts:21,75,99`. Via the builder: `test/helpers/quote-document-world.ts:67`, `price-quote-draft.test.ts:41`, `quote-document-lines.test.ts:28`, `price-quote-commit-schema.test.ts:82`. No `QuoteDraftLine` literals anywhere. | Yes. No consumer breaks. |
| `quoteTotalWarning` → `quoteTotalCheck` | `price-quote-review.tsx:22,101-102`; `price-quote-draft.test.ts:10,77-78`. No scripts or re-exports. | Yes (Phase 3, Phase 1). |
| `preVatUnitPrice` moves module and gains `per` | `price-quote-draft.ts:208` (internal); `price-quote-draft.test.ts:9,123-135`. | Yes (re-export from draft). |
| `PriceQuoteReviewModel.lastVat` | Producer `price-quote-review-data.ts:19-29,58`. Pass-through `app/(app)/hop-tep-ai/[itemId]/page.tsx:20,116`. Consumer `price-quote-review.tsx:26,33`. `test/integration/hop-tep-ai-price-quote.integration.test.ts:73,133-137` (no exact-shape assertion). | Partly: the integration test does not assert `lastVat` (Finding 2). |
| Semantics: `quoteLineWarnings` / `quoteLineProblems` / `quotePriceText` | `price-quote-line-row.tsx:32-34,57,62`; `price-quote-review.tsx:89,112`; draft test lines 76, 93, 109-117, 163-185. | Yes (T10 updates the test at 160-168; the rest stays valid because REAL line 0 is Khớp). |

Status: DONE_WITH_CONCERNS
Summary: The plan's numbers and line references check out, and no interface consumer is left unaccounted for. Two High risks remain: two BigInt throw paths outside the stated guard, and no test of the new DB lookup that criterion 1 depends on. Three of the plan's verification steps cannot run as written.
Concerns/Blockers: Nothing was run against a DB (by design). Production contents behind criterion 1 are unverified.
