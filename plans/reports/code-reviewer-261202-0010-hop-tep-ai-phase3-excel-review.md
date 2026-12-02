# Code review — Hộp tệp AI phase 3 (Excel theo mẫu import)

- Branch `feat/hop-tep-ai-excel`, uncommitted on top of 078825b. Spec: `plans/261201-1051-hop-tep-ai-claude-cli/phase-03-excel-theo-mau-import.md`.
- Scope: 31 files, about 1,216 added lines (`git diff HEAD --stat`).
- Commands run: `npx tsc --noEmit -p .` (exit 0); `npx eslint` on the changed lib, app and test files (exit 0); `npx vitest run --project unit lib/hop-tep-ai lib/import test/unit/module-release-entrypoints.test.ts` (359 passed; the release-entrypoint test timed out once while `tsc` ran in parallel and passed 57/57 on rerun).
- Not run, as the brief required: integration tests, `next build`, `risk:verify`. A container `ngoquyen-hop-tep-ai-test-pg` (port 5438) was up, which suggests the author ran the integration tests; I have no evidence of their result.
- Probes: scripts under the session scratchpad (`zipbomb/`) build crafted `.xlsx` files and run the real `checkXlsxZip`, `readWorkbookHead` and `matchTemplates` against SheetJS 0.20.3, both the CJS and the ESM build. No repository file was changed.

## Critical

### C1. The zip guard trusts the central directory; an 8 MB upload stalls the whole app for more than 2.5 minutes per read

- Where: `lib/hop-tep-ai/zip-guard.ts:59-78`, `lib/hop-tep-ai/excel-signature.ts:118-120`, `lib/hop-tep-ai/excel-detect.ts:133-145`, `lib/hop-tep-ai/classify-queue.ts:55-62`, `lib/hop-tep-ai/handoff-import.ts:219-229`.
- The guard checks only the sizes declared in the central directory. SheetJS inflates every zip entry eagerly and reads the deflate stream until its end, whatever size was declared. `bookSheets` and `sheetRows` do not reduce this cost, because they act after the whole archive is inflated.
- Measured: one entry declared with ratio 1 (declared uncompressed size equal to the compressed size, so the guard passes) and a deflate stream that really inflates to 2,048 MB. The file is 2 MB and the guard returns `ok`. `XLSX.read({bookSheets: true})` took 5.2–6.2 s and `XLSX.read({sheetRows: 61})` took 6.7–8.0 s, both synchronous. A 120 MB variant took 0.6 s and a 360 MB variant 1.1 s. An 8 MB file that inflates to 8,192 MB also passed the guard; its `bookSheets` read alone took 154 s (RSS 109 MB), and the following `sheetRows` read was still running when the probe was killed at 280 s. Cost grows faster than linearly.
- At the 20 MB upload limit (deflate reaches about 1,000:1, so about 20 GB), a single read takes many minutes, and `readWorkbookHead` reads twice. One "Nhận diện mẫu" click on a batch of 20 such files blocks the single Node process for tens of minutes. "Cho AI đọc" re-runs `inspectExcel` for every Excel file. If the same archive also contains a workbook that matches a template, the confirm step runs `previewImport`, which reads it a third time.
- Memory stayed bounded at the declared size (RSS about 85–115 MB). That holds only because SheetJS's pure-JS inflate writes into a typed array sized from the declared size and silently drops bytes beyond it. This is undocumented library behaviour, not a property of the guard.
- Why Critical: this guard is the mitigation the spec requires for red-team finding F10, and it does not hold. The impact is a full stall of the production ERP process, on the machine that also runs production Postgres.
- Who can trigger it: any staff member with `hop-tep-ai` `create` uploads the file. The owner triggers the cost with an ordinary click. A CPU stall freezes every user's requests, and `mem_limit` would not help.
- `handOffImport` does not call `checkXlsxZip` at all. It relies on the detection having run earlier on the same stored bytes.
- Suggested fix:
  - Make the guard truthful. For each entry, read the local header and require its sizes to match the central directory. Then inflate with `zlib.inflateRawSync(data, { maxOutputLength: declared + 1 })`, or a streaming inflate that aborts once it passes the declared size. Reject any entry whose real output exceeds its declared size. The cost is then bounded by the 50 MB declared total.
  - Call the guard again in `handOffImport` before `previewImport`.
  - Drop the separate `bookSheets` read: it re-inflates the whole archive and gates nothing.
  - Better still for availability, run the SheetJS reads (detection and the inbox preview) in a `worker_threads` worker with `resourceLimits` and a wall-clock timeout.
  - Add a unit test with a lying entry that fails today.

## High

### H1. An Excel file confirmed as "Văn bản khác" with a project offers "Lưu vào hồ sơ dự án", which creates a `ProjectContract` and then always fails

- Where: `app/(app)/hop-tep-ai/[itemId]/page.tsx:90`, `lib/hop-tep-ai/handoff-record.ts:33-41` and `86-91`, `lib/du-an/contract-scan-service.ts:18` and `66-71`. The user guide promises the flow at `docs/user-guide/hop-tep-ai.md:89`.
- This path is new in phase 3. Before it, Excel never left `uploaded`. Now an Excel file reaches `summary_only` in three ways: the AI reads the CSV summary and answers `other`, the owner picks `other` for a matched workbook, or the owner confirms an `unreadable` one.
- Failure scenario:
  1. The owner confirms such a file as "Văn bản khác" with a project, then clicks "Lưu vào hồ sơ dự án".
  2. `ensureContract` commits a `ProjectContract` of type `other` in that project and stores `handoff.contractId`.
  3. `attachScan` calls `saveContractScan`, which throws "chỉ nhận PDF, JPG, PNG" because the file is `.xlsx`.
  4. Every retry fails the same way. The stray, scan-less record stays in the project's Hợp đồng tab.
- Suggested fix (product call):
  - Either reject non-scan MIME types in `recordableRow` before anything is created, and hide the button for them in `page.tsx`;
  - or confirm Excel "other" without a project (summary only).
  - Fix the user-guide sentence either way, and add an integration test.

## Medium

### M1. The labour template matches a supplier ledger whose "Nhập Liệu" sheet is missing

- Where: `lib/hop-tep-ai/excel-signature.ts:200-203`.
- The supplier exclusion (title containing "nhà cung cấp", or a "Tên Vật Tư" column) is applied only on the "Nhập Liệu" branch. The fallback on the "Số Dư Ban Đầu" branch requires only "Chủ Thể" and "Số Dư TT" in row 5.
- Reproduced: I removed the "Nhập Liệu" sheet from the real `SOP/Quản Lý Công Nợ Vật Tư.xlsx`. Its opening-balance header is `Chủ Thể | Nhà Cung Cấp | Dự Án / Công Trình | Số Dư TT …`, and the trimmed file matches `["cong-no-nhan-cong"]`.
- A workbook with the tx sheet renamed (for example "Giao dịch T11") behaves the same way.
- Consequence: the labour adapter's `PARTY_HEADERS` include "Nhà Cung Cấp", so its parse reads supplier names as contractors. The import would create `Contractor` rows and labour opening balances from a supplier ledger.
- The changelog sentence "the supplier-debt ledger is never proposed as the labour template" is therefore not true.
- Suggested fix: apply the same exclusion on the open-balance branch. Treat a party column headed "Nhà Cung Cấp"/"NCC" as supplier unless a labour-specific header ("Đội Thi Công", "Nhân Công") is present. Add this file variant to `excel-signature.test.ts`.

### M2. The fixed-project guard cannot be reached from the UI and ignores the project signals that do exist

- Where: `lib/hop-tep-ai/inbox-confirm.ts:58-63`, `app/(app)/hop-tep-ai/[itemId]/confirm-card.tsx:78`.
- The card always sends `projectId: null` for `import_excel`, so the "Mẫu này chỉ nhập cho một công trình cố định" block fires only for a hand-crafted request.
- The signals that could disagree with MNTC-GD1 are never compared:
  - the uploader's `hintProjectId`;
  - the "Công trình: …" line inside the workbook (row 4 of the cân đối layout, row 2 of "Tổng hợp VT").
- Failure scenario: staff upload a cân đối vật tư workbook of another project, with a hint for that project. It matches `bang-can-doi-vat-tu`, and after one confirmation the preview targets MNTC-GD1. Only the owner's reading of the preview stands between the file and a wrong-project import.
- Suggested fix:
  - Block (or at least warn on the card) when `hintProjectId` is set and differs from the fixed project.
  - Show the "Công trình:" text read from the file next to the fixed project's code and name. The spec asks for the name.

### M3. `previewImport` runs inside the 60-second handoff transaction

- Where: `lib/hop-tep-ai/handoff-import.ts:224-237`, `lib/hop-tep-ai/handoff-tx.ts:26`, `lib/import/import-preview.ts:116-143`.
- What happens while the preview runs:
  - The inbox row stays locked `FOR UPDATE`, and its connection sits idle in transaction.
  - `previewImport` uses the global client: it creates the `ImportRun`, then opens its own review transaction with a 300 s timeout (`LONG_TX_OPTIONS`).
- Failure scenarios:
  - **Slow preview.** Any preview longer than 60 s (a large `du-an-dt-hd-tt` workbook, or many `resolveContractor` lookups) always fails at the final `tx.aiInboxFile.update`, after all the work is done. The run is then deleted and the owner can never hand that file off through the inbox. It also contradicts the frame's own rule in `handoff-tx.ts:13-14`: heavy steps run outside the frame.
  - **Orphan run.** If `previewImport` throws after `importRun.create` (for example `updateRunIfStatus` returns false, or a DB error occurs), `createdRunId` is still `null`. The orphan preview run, carrying up to 20 MB of `sourceFile`, is not deleted.
- Suggested fix:
  - Keep the lock, but give the import handoff a timeout aligned with `LONG_TX_OPTIONS`;
  - or restructure as claim (`handed_off`, `pending`) → preview outside → attach the run id, with a compensating revert.
  - Have `previewImport` report the run id as soon as the run is created, so the cleanup can find it.
  - Note: I could not inspect the Prisma 7 runtime (`node_modules` reads are blocked here). The claim that the transaction callback is awaited before the timeout error surfaces, which the orphan cleanup depends on, is reasoned, not verified.

### M4. The riskiest paths have no tests

- Missing tests:
  - a lying-size archive through SheetJS (C1);
  - `previewImport` throwing → item stays `proposed`, no run left;
  - the orphan-run deletion when the frame fails after `fn`;
  - the `admin.import`/`requireActiveAdmin` guard inside `handOffImport`;
  - Excel "other" → save to records (H1);
  - the labour exclusion on the open-balance branch (M1).
- The two fixed-project templates are tested only on synthetic workbooks. The real samples are `.xls` and `.csv` in `SOP/`. I converted both to `.xlsx` in a probe and each matched exactly its own template, so the unit test can do the same conversion in-test.

## Low

- **L1. Misleading message for the import guard.** `lib/hop-tep-ai/inbox-action-support.ts:38` maps every `ModuleRequestError` to the inbox's messages. When `admin.import` is not released for the owner, the confirm step reports "Bạn không có quyền dùng Hộp tệp AI" instead of naming the import screen.
- **L2. Wrong status label for Excel files.** `app/(app)/hop-tep-ai/inbox-list.tsx:47` shows "Chờ nhận diện mẫu" for any uploaded Excel file whose `readError` is not `EXCEL_NO_TEMPLATE`. After a failed or refunded CSV read, the label hides the real state.
- **L3. The item page offers no way to detect a template.** `app/(app)/hop-tep-ai/[itemId]/page.tsx:98` tells the owner to use "Cho AI đọc" for an uploaded Excel file and has no detect button. The spec lists "Chủ mở mục" as an entry point.
- **L4. One stuck-row case.** An Excel row stuck in a stale `reading` state that matches a template after a rule change can be neither detected (requires `uploaded`) nor re-read (refused as matched). It can only be discarded.
- **L5. Signature looser than the adapter.** The labour signature normalises case and accents, but `parseTxSheet` matches headers exactly. An all-caps header row passes detection and then yields an empty preview.
- **L6. Two minor readings.** `du-an-xay-dung` reads the project code from only the first 61 rows of the settings sheet. A batch detection performs up to 40 synchronous SheetJS reads in one server action.

## Checked and found sound

- **Detection is owner-only.** `detectExcelTemplates` checks the module release and `requireAiOwner`, and the integration test covers staff being refused. Nothing parses Excel at upload.
- **A matched template never costs an AI attempt.** `classifyDocument` re-inspects before `claimClassifyRead`, and a written proposal blocks the claim through `proposal IS NULL`.
- **Excel AI results are restricted.** `restrictExcelAiProposal` is applied at ingest by MIME type. `proposal.excel.matches` is written only by detection. The chosen adapter must be one of the matches. Non-Excel files cannot use `import_excel`, and Excel files can use only `import_excel` or `other`.
- **Concurrency.** Two concurrent confirmations serialise on `FOR UPDATE`; the second sees `handed_off` and gets `HANDOFF_STALE` with no run. This is covered by the integration test.
- **Handoff guards.** `requireReleasedModuleRequest("admin.import")` and `requireActiveAdmin()` run before the file is read. `storedFileAsFile` checks size and magic bytes.
- **Phase 2 behaviour is unchanged.** The PDF and image classify paths are intact; the MIME-to-filename check moved but still precedes the claim. Removing the Excel exclusion from the claim is safe because every queue path re-inspects first. `handoffHref` gained `import_run`. The worker accepts `tai-lieu.csv` (`FILE_NAME_RE`).
- **Signatures on real files.** Over 40 real workbooks on disk (`SOP/`, `Quản Lý Công Nợ/`, including converted `.xls`/`.csv`), every file matched exactly its own template or none, and no pair of templates matched the same file.
- **Bounded parsing on honest files.** For a dense 20 MB sheet that the guard accepts, `sheetRows: 61` costs 0.3–0.9 s, and a full read costs about 1.9 s and +143 MB.
- **CSV summary.** It respects 10 × 60 × 30 and 200 KB and escapes sheet names and cells.
- **Release-entrypoint test.** It lists all six new non-"use server" modules.

## Unresolved questions

1. Were `test/integration/hop-tep-ai-excel.integration.test.ts` and the updated inbox integration test run green on the 5438 container? This review did not run them.
2. Is the `bang-can-doi-vat-tu` layout used by projects other than MNTC-GD1? The answer decides whether M2 should block or only warn.
3. Should Excel "Văn bản khác" be savable to project records (widen the scan whitelist) or stay summary-only? This decides the H1 fix.
4. Does the owner accept `mem_limit` in production? It does not help with C1, which is a CPU problem, not a memory one.

## Resolution (implementer, 2026-12-02 00:45)

The Critical, High and all four Medium findings are fixed, with tests. Verification after the fixes:

- `tsc` and eslint are clean.
- Unit: 213 files, 2,336 tests.
- Integration on a throwaway Postgres (127.0.0.1:5438, `migrate deploy`):
  - the three hop-tep-ai files: 40/40;
  - the import engine: 16/16.
- `risk:verify` passes, and `next build` passes outside OneDrive (see the phase notes for the final rebuild).

- **C1** fixed. `zip-guard.ts` now really inflates every entry with `inflateRawSync({ maxOutputLength: declared + 1 })` and rejects any entry whose real size differs from its declared size, so the bypass archive stops after at most "declared + 1" bytes. It also:
  - stores methods 0 and 8 only;
  - requires each local header to match its central-directory entry;
  - requires entries to sit back to back from offset 0 to the central directory, so there is no hidden data;
  - keeps the total under 50 MB of real output.

  CPU is therefore bounded by 50 MB of inflation. The separate `bookSheets` read is removed: one `sheetRows: 61` read remains. `handOffImport` re-runs the check on the exact bytes before `previewImport`.

  Tests:
  - a real deflate archive lying about its size (2 MB real, 150 KB declared, declared ratio under 100);
  - hidden data between the last entry and the central directory;
  - more than 50 MB of random data;
  - real SheetJS output and all real `SOP/` workbooks still pass.

  Running SheetJS in a worker thread was not added: with the inflation bounded, it is no longer needed for safety.
- **H1** fixed. `handoff-record.ts` rejects any file that is not PDF, JPG or PNG before creating the contract ("Hồ sơ dự án chỉ nhận PDF, JPG, PNG"). The item page hides "Lưu vào hồ sơ dự án" for such files, and the user guide is corrected. An integration test checks that no contract is created.
- **M1** fixed. When a file has only the opening-balance sheet, it needs a crew or labour party header ("Nhà Cung Cấp" / "NCC" are excluded), and the first five rows must not mention "nhà cung cấp". A test takes the real `Quản Lý Công Nợ Vật Tư.xlsx`, removes its "Nhập Liệu" sheet, and expects no match.
- **M2** fixed. Fixed-project templates now:
  - show the file's "Công trình:" line;
  - warn when the uploader's hint project differs;
  - require an explicit tick ("Tệp này đúng là của công trình MNTC-GD1"), sent as `fixedProjectConfirmed` and enforced on the server.

  A test checks that confirming without the tick is refused.
- **M3** fixed. The import handoff frame runs for 330 s, longer than the preview's own 300 s transaction. After any failure, preview or failed runs of the same file hash, created by the owner since the attempt started, are deleted, unless an inbox row references them. That exception protects the winner of a concurrent confirm, and the concurrent test still expects exactly one run. A test simulates `previewImport` failing after it created the run: no run is left, the item stays `proposed`, and a `commit_failed` audit row is written.
- **M4:** tests were added for the lying archive, the orphan run, Excel saved to records, the supplier exclusion without "Nhập Liệu", and the real `.xls` and `.csv` samples converted to `.xlsx`. The `admin.import` guard has no failing test, because the owner is always an active admin and admins bypass the release gate.
- **L1** fixed: an unreleased `admin.import` now gives "Màn Quản trị – Import chưa mở…".
- **L2** fixed: an Excel file with a failed summary read stays labelled "Không khớp mẫu…".
- **L3** fixed: the item page has a "Nhận diện mẫu Excel" button.
- **L5** fixed: the labour rule compares headers verbatim, as the parser does, using the exported `PARTY_HEADERS` and `ITEM_HEADERS`.
- **L4 and L6** are left as noted:
  - the rare stuck-Excel case can be discarded;
  - the project code is read from the first 61 rows only;
  - a batch of 20 detections runs one bounded read per file.
- **Questions:**
  1. Yes; see the verification above.
  2. Whether the cân đối template is used outside MNTC-GD1 is now covered by the explicit tick rather than a silent block.
  3. Excel files stay summary-only: the scan store accepts PDF, JPG and PNG only.
